import { generateRunId } from "@framekin/matching";
import {
  computeAndPersistMatches,
  MATCH_PAIR_CONCURRENCY,
} from "@framekin/matching/pipeline";
import { randomUUID } from "node:crypto";

import {
  ensureFlyWorkerPoolRunning,
  flyPoolConfigured,
  stopFlyWorkerPool,
} from "../deploy/fly-machines";
import { log, logError } from "../logging";
import { reapStuckDeletingVideos } from "../videos/delete-reaper";
import {
  acquireAnalysisRunLease,
  bindRunLease,
  claimStaleAnalysisRun,
  countActiveAnalysisRunLeases,
  countActiveUploadHolds,
  countProcessingAnalysisRuns,
  createAnalysisRun,
  getAnalysisRunMeta,
  getStaleAnalysisRunIds,
  LeaseLostError,
  listClaimableAnalysisRunIds,
} from "./analysis-runs";
import { runAnalyzeMatch, withLeaseHeartbeat } from "./analyze-run";

export const ANALYSIS_STALE_AFTER_MS = 5 * 60_000;
export const MAX_ACTIVE_ANALYSIS_RUNS = 1;
export const MAX_RUN_ATTEMPTS = 5;
export const WORKER_POLL_MS = 3_000;
const LOCAL_IDLE_SHUTDOWN_MS = 0;
const FLY_IDLE_SHUTDOWN_MS = 10 * 60_000;

export function workerIdleShutdownMs(): number {
  return flyPoolConfigured() ? FLY_IDLE_SHUTDOWN_MS : LOCAL_IDLE_SHUTDOWN_MS;
}

type WorkerJob =
  | { kind: "run"; runId: string; ownerToken: string }
  | { kind: "rematch"; runId: string; ownerToken: string; dense: boolean };

/** Serial job chain — DB lease is the ownership authority across machines. */
let jobChain: Promise<void> = Promise.resolve();
let activeJobCount = 0;
let lastWorkAt = Date.now();

function markWorkActivity(): void {
  lastWorkAt = Date.now();
}

function isWorkerBusy(): boolean {
  return activeJobCount > 0;
}

async function fleetCapacityRemaining(): Promise<number> {
  const localFree = MAX_ACTIVE_ANALYSIS_RUNS - activeJobCount;
  if (localFree <= 0) {
    return 0;
  }
  const activeLeases = await countActiveAnalysisRunLeases();
  return Math.max(
    0,
    Math.min(localFree, MAX_ACTIVE_ANALYSIS_RUNS - activeLeases),
  );
}

async function executeJob(job: WorkerJob): Promise<void> {
  if (job.kind === "run") {
    await runAnalyzeMatch({ runId: job.runId, ownerToken: job.ownerToken });
    return;
  }

  const lease = bindRunLease(job.runId, job.ownerToken);
  try {
    await withLeaseHeartbeat(lease, async () => {
      await lease.heartbeat();
      return computeAndPersistMatches({
        full: true,
        dense: job.dense,
        pairConcurrency: MATCH_PAIR_CONCURRENCY,
        onProgress: () => lease.heartbeat(),
      });
    });
    const finalized = await lease.finalize("complete");
    if (!finalized) {
      log("run", "rematch skip finalize — lease lost", { runId: job.runId });
    }
  } catch (error) {
    if (error instanceof LeaseLostError) {
      log("run", "rematch aborting — lease lost", { runId: job.runId });
      return;
    }
    try {
      await lease.finalize(
        "failed",
        error instanceof Error ? error.message : "rematch failed",
      );
    } catch {
      // ignore finalize failure
    }
    throw error;
  }
}

function scheduleJob(job: WorkerJob): void {
  markWorkActivity();
  activeJobCount += 1;
  jobChain = jobChain
    .then(() => executeJob(job))
    .catch((error) => {
      logError("run", `${job.kind} job failed`, error, { runId: job.runId });
    })
    .finally(() => {
      activeJobCount -= 1;
      // Idle clock starts after the job finishes, not when it was claimed —
      // otherwise a multi-hour match makes idleMs already expired on COMPLETE.
      markWorkActivity();
    });
}

/** Wake Fly worker machines when the API (or a worker) enqueues work. */
export function wakeAnalysisWorkers(): void {
  void ensureFlyWorkerPoolRunning();
}

/**
 * API boot: start workers only if the queue already has work (idle machines
 * stay stopped until the next upload/rematch).
 */
export async function wakeWorkersIfWorkPending(): Promise<void> {
  if (!flyPoolConfigured()) {
    return;
  }
  const [claimable, processing] = await Promise.all([
    listClaimableAnalysisRunIds(1),
    countProcessingAnalysisRuns(),
  ]);
  if (claimable.length === 0 && processing === 0) {
    return;
  }
  await ensureFlyWorkerPoolRunning();
}

/**
 * Mark the run ready for a worker process. Does not claim or analyze in-process —
 * the worker loop polls the DB queue.
 */
export async function scheduleAnalyzeMatch(runId: string): Promise<void> {
  log("run", "queued for worker", { runId });
  wakeAnalysisWorkers();
}

/**
 * API-side: create an unleased rematch run for the worker to claim.
 */
export async function scheduleRematch(options: {
  dense?: boolean;
}): Promise<{ runId: string; queued: boolean; dense: boolean }> {
  const runId = generateRunId();
  const dense = Boolean(options.dense);
  await createAnalysisRun(runId, { kind: "rematch", dense, hold: false });
  log("run", "rematch queued for worker", { runId, dense });
  wakeAnalysisWorkers();
  return { runId, queued: true, dense };
}

async function claimAndEnqueue(runId: string): Promise<boolean> {
  const meta = await getAnalysisRunMeta(runId);
  if (!meta) {
    return false;
  }

  const ownerToken = randomUUID();
  const acquired = await acquireAnalysisRunLease(runId, ownerToken);
  if (!acquired) {
    return false;
  }

  if (meta.kind === "rematch") {
    log("run", "worker claimed rematch", { runId, dense: meta.dense });
    scheduleJob({
      kind: "rematch",
      runId,
      ownerToken,
      dense: meta.dense,
    });
  } else {
    log("run", "worker claimed analyze run", { runId });
    scheduleJob({ kind: "run", runId, ownerToken });
  }
  return true;
}

/** Recover runs whose DB lease expired (worker-only). */
export async function resumeStaleAnalysisRuns(): Promise<string[]> {
  const capacity = await fleetCapacityRemaining();
  if (capacity <= 0) {
    return [];
  }

  const staleBefore = new Date(Date.now() - ANALYSIS_STALE_AFTER_MS);
  const staleRunIds = await getStaleAnalysisRunIds(staleBefore);
  const resumedRunIds: string[] = [];

  for (const runId of staleRunIds) {
    if (resumedRunIds.length >= capacity || isWorkerBusy()) {
      break;
    }
    const ownerToken = randomUUID();
    const claimed = await claimStaleAnalysisRun(runId, ownerToken, {
      staleBefore,
      maxAttempts: MAX_RUN_ATTEMPTS,
    });
    if (!claimed.claimed) {
      continue;
    }
    const meta = await getAnalysisRunMeta(runId);
    log("run", "recovering stale run", {
      runId,
      kind: meta?.kind ?? "analyze",
      attemptCount: claimed.attemptCount,
      staleAfterMs: ANALYSIS_STALE_AFTER_MS,
    });
    resumedRunIds.push(runId);
    if (meta?.kind === "rematch") {
      scheduleJob({
        kind: "rematch",
        runId,
        ownerToken,
        dense: meta.dense,
      });
    } else {
      scheduleJob({ kind: "run", runId, ownerToken });
    }
  }

  return resumedRunIds;
}

/**
 * Pull unleased / expired-lease runs into the local worker chain.
 */
export async function claimQueuedAnalysisRuns(): Promise<string[]> {
  const capacity = await fleetCapacityRemaining();
  if (capacity <= 0) {
    return [];
  }

  const candidates = await listClaimableAnalysisRunIds(capacity * 2);
  const claimed: string[] = [];
  for (const runId of candidates) {
    if (claimed.length >= capacity) {
      break;
    }
    if (await claimAndEnqueue(runId)) {
      claimed.push(runId);
    }
  }
  return claimed;
}

async function maybeShutdownWhenIdle(): Promise<void> {
  const idleShutdownMs = workerIdleShutdownMs();
  if (idleShutdownMs <= 0) {
    return;
  }
  if (isWorkerBusy()) {
    return;
  }
  if (Date.now() - lastWorkAt < idleShutdownMs) {
    return;
  }

  const claimable = await listClaimableAnalysisRunIds(1);
  if (claimable.length > 0) {
    markWorkActivity();
    return;
  }

  const [activeLeases, uploadHolds, processingRuns] = await Promise.all([
    countActiveAnalysisRunLeases(),
    countActiveUploadHolds(),
    countProcessingAnalysisRuns(),
  ]);
  // Prefer processing-run count over lease-only: a long match chunk can briefly
  // expire the lease without meaning the fleet is idle.
  if (activeLeases > 0 || uploadHolds > 0 || processingRuns > 0) {
    return;
  }

  log("run", "idle shutdown", { idleMs: idleShutdownMs });
  await stopFlyWorkerPool();
  process.exit(0);
}

/** Long-running worker loop — claim queue + recover stale leases. */
export function startAnalysisWorkerLoop(): void {
  log("run", "worker loop starting", {
    maxActive: MAX_ACTIVE_ANALYSIS_RUNS,
    pollMs: WORKER_POLL_MS,
    staleAfterMs: ANALYSIS_STALE_AFTER_MS,
    idleShutdownMs: workerIdleShutdownMs(),
  });

  const tick = async () => {
    try {
      const reaped = await reapStuckDeletingVideos();
      if (reaped > 0) {
        await scheduleRematch({ dense: true });
      }
      const resumed = await resumeStaleAnalysisRuns();
      const claimed = await claimQueuedAnalysisRuns();
      if (reaped > 0 || resumed.length > 0 || claimed.length > 0) {
        markWorkActivity();
        log("run", "worker tick", {
          reaped,
          resumed: resumed.length,
          claimed: claimed.length,
          active: activeJobCount,
        });
      }
      await maybeShutdownWhenIdle();
    } catch (error) {
      logError("run", "worker tick failed", error);
    }
  };

  void tick();
  const timer = setInterval(() => {
    void tick();
  }, WORKER_POLL_MS);
  timer.unref?.();
}
