import { getPrisma } from "@framekin/shared/db";

const DEFAULT_LEASE_MS = 5 * 60_000;
const DEFAULT_HOLD_MS = 10 * 60_000;
const DEFAULT_MAX_ATTEMPTS = 5;

export type AnalysisRunKind = "analyze" | "rematch";

/** Blocks workers from claiming while the API is still inserting videos. */
export const ANALYSIS_RUN_HOLD_TOKEN = "pending-claim";
/** Delays reclaim after match infra failure until leaseExpiresAt. */
export const ANALYSIS_RUN_RETRY_TOKEN = "pending-retry";

export class LeaseLostError extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super(`lost analysis run lease for ${runId}`);
    this.name = "LeaseLostError";
    this.runId = runId;
  }
}

export type RunLease = {
  runId: string;
  ownerToken: string;
  /** Extend the lease; throws {@link LeaseLostError} if ownership was lost. */
  heartbeat(leaseMs?: number): Promise<void>;
  /** Drop the lease so another worker can resume unfinished work. */
  release(): Promise<void>;
  /**
   * Drop the lease after an infra failure, bump attemptCount, and delay
   * reclaim by setting leaseExpiresAt = now + backoffMs (no worker sleep).
   */
  releaseForRetry(
    backoffMs: number,
    maxAttempts?: number,
  ): Promise<"requeued" | "exhausted" | "lost">;
  finalize(status: "complete" | "failed", error?: string): Promise<boolean>;
};

function staleRunWhere(staleBefore: Date) {
  return {
    status: "processing" as const,
    AND: [
      { NOT: { ownerToken: ANALYSIS_RUN_HOLD_TOKEN } },
      {
        OR: [
          { leaseExpiresAt: { lt: staleBefore } },
          { leaseExpiresAt: null, startedAt: { lt: staleBefore } },
          { leaseExpiresAt: null, startedAt: null },
        ],
      },
    ],
  };
}

function claimableRunWhere(now: Date = new Date()) {
  return {
    status: "processing" as const,
    OR: [
      { ownerToken: null },
      {
        AND: [
          { leaseExpiresAt: { lt: now } },
          { NOT: { ownerToken: ANALYSIS_RUN_HOLD_TOKEN } },
        ],
      },
    ],
  };
}

async function extendLease(
  runId: string,
  ownerToken: string,
  leaseMs: number,
): Promise<boolean> {
  const prisma = getPrisma();
  const now = new Date();
  const result = await prisma.analysisRun.updateMany({
    where: {
      id: runId,
      status: "processing",
      ownerToken,
    },
    data: {
      startedAt: now,
      leaseExpiresAt: new Date(now.getTime() + leaseMs),
    },
  });
  return result.count === 1;
}

async function clearLease(runId: string, ownerToken: string): Promise<boolean> {
  const prisma = getPrisma();
  const result = await prisma.analysisRun.updateMany({
    where: {
      id: runId,
      status: "processing",
      ownerToken,
    },
    data: {
      ownerToken: null,
      leaseExpiresAt: null,
    },
  });
  return result.count === 1;
}

/**
 * Finalize a processing run.
 * - `ownerToken` string: only if this owner holds it (or it is already unowned)
 * - `ownerToken` null: force finalize any processing row (exhaustion paths)
 */
export async function finalizeAnalysisRun(
  runId: string,
  status: "complete" | "failed",
  ownerToken: string | null,
  error?: string,
): Promise<boolean> {
  const prisma = getPrisma();
  const result = await prisma.analysisRun.updateMany({
    where: {
      id: runId,
      status: "processing",
      ...(ownerToken !== null
        ? {
            OR: [{ ownerToken }, { ownerToken: null }],
          }
        : {}),
    },
    data: {
      status,
      completedAt: new Date(),
      error: error ?? null,
      ownerToken: null,
      leaseExpiresAt: null,
    },
  });
  return result.count === 1;
}

/** Bind a leased-run handle for hold or worker ownership. */
export function bindRunLease(runId: string, ownerToken: string): RunLease {
  return {
    runId,
    ownerToken,
    async heartbeat(leaseMs: number = DEFAULT_LEASE_MS): Promise<void> {
      const ok = await extendLease(runId, ownerToken, leaseMs);
      if (!ok) {
        throw new LeaseLostError(runId);
      }
    },
    async release(): Promise<void> {
      await clearLease(runId, ownerToken);
    },
    async releaseForRetry(
      backoffMs: number,
      maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
    ): Promise<"requeued" | "exhausted" | "lost"> {
      const prisma = getPrisma();
      const now = new Date();

      const exhausted = await prisma.analysisRun.updateMany({
        where: {
          id: runId,
          status: "processing",
          ownerToken,
          attemptCount: { gte: maxAttempts - 1 },
        },
        data: {
          status: "failed",
          completedAt: now,
          error: `exceeded max match recovery attempts (${maxAttempts})`,
          ownerToken: null,
          leaseExpiresAt: null,
          attemptCount: { increment: 1 },
        },
      });
      if (exhausted.count === 1) {
        return "exhausted";
      }

      const requeued = await prisma.analysisRun.updateMany({
        where: {
          id: runId,
          status: "processing",
          ownerToken,
          attemptCount: { lt: maxAttempts - 1 },
        },
        data: {
          ownerToken: ANALYSIS_RUN_RETRY_TOKEN,
          leaseExpiresAt: new Date(now.getTime() + Math.max(0, backoffMs)),
          attemptCount: { increment: 1 },
          error: `match infra failure — queued for retry`,
        },
      });
      if (requeued.count === 1) {
        return "requeued";
      }
      return "lost";
    },
    finalize(status, error): Promise<boolean> {
      return finalizeAnalysisRun(runId, status, ownerToken, error);
    },
  };
}

export async function createAnalysisRun(
  runId: string,
  options: {
    kind?: AnalysisRunKind;
    dense?: boolean;
    /** Hold the run so workers cannot claim until `releaseAnalysisRunToQueue`. */
    hold?: boolean;
    holdMs?: number;
  } = {},
): Promise<void> {
  const prisma = getPrisma();
  const now = new Date();
  const kind = options.kind ?? "analyze";
  const dense = Boolean(options.dense);
  const hold = options.hold !== false && kind === "analyze";
  const holdMs = options.holdMs ?? DEFAULT_HOLD_MS;
  // Create-only: if the run already exists, leave it untouched.
  try {
    await prisma.analysisRun.create({
      data: {
        id: runId,
        status: "processing",
        kind,
        dense,
        startedAt: now,
        ownerToken: hold ? ANALYSIS_RUN_HOLD_TOKEN : null,
        leaseExpiresAt: hold ? new Date(now.getTime() + holdMs) : null,
        attemptCount: 0,
      },
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return;
    }
    throw error;
  }
}

/** Clear the API hold so workers may claim the run. */
export async function releaseAnalysisRunToQueue(runId: string): Promise<void> {
  const prisma = getPrisma();
  await prisma.analysisRun.updateMany({
    where: {
      id: runId,
      status: "processing",
      ownerToken: ANALYSIS_RUN_HOLD_TOKEN,
    },
    data: {
      ownerToken: null,
      leaseExpiresAt: null,
    },
  });
}

export async function getVideoIdsForRun(runId: string): Promise<string[]> {
  const prisma = getPrisma();
  const videos = await prisma.video.findMany({
    where: { uploadRunId: runId },
    select: { id: true },
  });
  return videos.map((video) => video.id);
}

export async function getAnalysisRunMeta(runId: string): Promise<{
  kind: AnalysisRunKind;
  dense: boolean;
} | null> {
  const prisma = getPrisma();
  const run = await prisma.analysisRun.findUnique({
    where: { id: runId },
    select: { kind: true, dense: true },
  });
  if (!run) {
    return null;
  }
  const kind: AnalysisRunKind = run.kind === "rematch" ? "rematch" : "analyze";
  return { kind, dense: run.dense };
}

/**
 * Runs waiting for a worker (never leased, or lease expired).
 */
export async function listClaimableAnalysisRunIds(
  limit = 16,
): Promise<string[]> {
  const prisma = getPrisma();
  const runs = await prisma.analysisRun.findMany({
    where: claimableRunWhere(),
    orderBy: { createdAt: "asc" },
    take: Math.max(1, limit),
    select: { id: true },
  });
  return runs.map((run) => run.id);
}

/** Runs with a live worker lease (another machine may still be processing). */
export async function countActiveAnalysisRunLeases(
  now: Date = new Date(),
): Promise<number> {
  const prisma = getPrisma();
  return prisma.analysisRun.count({
    where: {
      status: "processing",
      ownerToken: {
        not: null,
        notIn: [ANALYSIS_RUN_HOLD_TOKEN, ANALYSIS_RUN_RETRY_TOKEN],
      },
      leaseExpiresAt: { gt: now },
    },
  });
}

/**
 * Any in-flight run, including briefly expired leases while a worker is still
 * scoring. Idle shutdown must not stop the pool while these exist.
 */
export async function countProcessingAnalysisRuns(): Promise<number> {
  const prisma = getPrisma();
  return prisma.analysisRun.count({
    where: { status: "processing" },
  });
}

export async function countActiveUploadHolds(
  now: Date = new Date(),
): Promise<number> {
  const prisma = getPrisma();
  return prisma.analysisRun.count({
    where: {
      status: "processing",
      ownerToken: ANALYSIS_RUN_HOLD_TOKEN,
      OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { gt: now } }],
    },
  });
}

/**
 * Find processing runs whose activity lease has expired. `leaseExpiresAt` is
 * refreshed by the runner while work is active, so this also catches runs
 * whose process disappeared without finalizing the row.
 */
export async function getStaleAnalysisRunIds(
  staleBefore: Date = new Date(),
): Promise<string[]> {
  const prisma = getPrisma();
  const runs = await prisma.analysisRun.findMany({
    where: staleRunWhere(staleBefore),
    select: { id: true },
  });
  return runs.map((run) => run.id);
}

async function failIfAttemptsExhausted(
  runId: string,
  attemptCount: number,
  maxAttempts: number,
): Promise<boolean> {
  if (attemptCount < maxAttempts) {
    return false;
  }
  const prisma = getPrisma();
  await prisma.video.updateMany({
    where: { uploadRunId: runId, status: "processing" },
    data: {
      status: "failed",
      error: `analysis abandoned after ${maxAttempts} run recovery attempts`,
    },
  });
  await finalizeAnalysisRun(
    runId,
    "failed",
    null,
    `exceeded max recovery attempts (${maxAttempts})`,
  );
  return true;
}

/**
 * Atomically claim a stale run for recovery with an owner fencing token.
 * Increments attemptCount (the sole reclaim counter).
 */
export async function claimStaleAnalysisRun(
  runId: string,
  ownerToken: string,
  options: {
    staleBefore?: Date;
    leaseMs?: number;
    maxAttempts?: number;
  } = {},
): Promise<{ claimed: boolean; attemptCount: number }> {
  const prisma = getPrisma();
  const staleBefore = options.staleBefore ?? new Date();
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const now = new Date();

  const existing = await prisma.analysisRun.findUnique({
    where: { id: runId },
    select: { attemptCount: true, status: true },
  });
  if (!existing || existing.status !== "processing") {
    return { claimed: false, attemptCount: existing?.attemptCount ?? 0 };
  }
  if (
    await failIfAttemptsExhausted(runId, existing.attemptCount, maxAttempts)
  ) {
    return { claimed: false, attemptCount: existing.attemptCount };
  }

  const result = await prisma.analysisRun.updateMany({
    where: {
      id: runId,
      ...staleRunWhere(staleBefore),
    },
    data: {
      startedAt: now,
      leaseExpiresAt: new Date(now.getTime() + leaseMs),
      ownerToken,
      attemptCount: { increment: 1 },
      error: null,
    },
  });

  if (result.count !== 1) {
    return { claimed: false, attemptCount: existing.attemptCount };
  }

  return { claimed: true, attemptCount: existing.attemptCount + 1 };
}

/**
 * Claim a queued run. Does not increment attemptCount — first claim and
 * delayed match-retry reclaim (leaseExpiresAt in the past) share this path;
 * attemptCount was already bumped by {@link RunLease.releaseForRetry}.
 */
export async function acquireAnalysisRunLease(
  runId: string,
  ownerToken: string,
  leaseMs: number = DEFAULT_LEASE_MS,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
): Promise<boolean> {
  const prisma = getPrisma();
  const existing = await prisma.analysisRun.findUnique({
    where: { id: runId },
    select: { attemptCount: true, status: true, ownerToken: true },
  });
  if (!existing || existing.status !== "processing") {
    return false;
  }
  if (existing.ownerToken === ANALYSIS_RUN_HOLD_TOKEN) {
    return false;
  }
  if (
    await failIfAttemptsExhausted(runId, existing.attemptCount, maxAttempts)
  ) {
    return false;
  }

  const now = new Date();
  const result = await prisma.analysisRun.updateMany({
    where: {
      id: runId,
      ...claimableRunWhere(now),
    },
    data: {
      ownerToken,
      startedAt: now,
      leaseExpiresAt: new Date(now.getTime() + leaseMs),
    },
  });
  return result.count === 1;
}

/**
 * Finalize a single run once none of its videos are still `processing`.
 * Leaves the run alone if work is still in flight (e.g. infra retry pending).
 */
export async function finalizeAnalysisRunIfSettled(
  runId: string,
  ownerToken: string,
): Promise<boolean> {
  const prisma = getPrisma();
  const run = await prisma.analysisRun.findUnique({
    where: { id: runId },
    select: {
      id: true,
      status: true,
      kind: true,
      ownerToken: true,
      videos: {
        select: { status: true },
      },
    },
  });
  if (!run || run.status !== "processing") {
    return false;
  }
  if (run.ownerToken !== null && run.ownerToken !== ownerToken) {
    return false;
  }
  if (run.kind === "rematch") {
    return false;
  }
  if (run.videos.length === 0) {
    return finalizeAnalysisRun(
      run.id,
      "failed",
      ownerToken,
      "run has no videos",
    );
  }
  const stillProcessing = run.videos.some(
    (video) => video.status === "processing",
  );
  if (stillProcessing) {
    return false;
  }
  const allFailed = run.videos.every((video) => video.status === "failed");
  return finalizeAnalysisRun(
    run.id,
    allFailed ? "failed" : "complete",
    ownerToken,
    allFailed ? "all videos failed analysis" : undefined,
  );
}
