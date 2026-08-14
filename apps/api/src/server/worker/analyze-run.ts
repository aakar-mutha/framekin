import type { RunLease } from "./analysis-runs";

import {
  FINGERPRINT_VERSION,
  invalidateMatchEdgesForVideo,
  isInfraError,
  isTerminalMediaError,
  mapWithConcurrency,
  persistAnalysisResult,
} from "@framekin/matching";
import {
  computeAndPersistMatches,
  MATCH_PAIR_CONCURRENCY,
} from "@framekin/matching/pipeline";

import { analyzeStoredVideo } from "../../media";
import { log, logBanner, logError } from "../logging";
import { getVideoById, markVideoFailed } from "../videos/queries";
import {
  bindRunLease,
  finalizeAnalysisRunIfSettled,
  getVideoIdsForRun,
  LeaseLostError,
} from "./analysis-runs";

export const ANALYZE_CONCURRENCY = 1;
export const MAX_VIDEO_INFRA_ATTEMPTS = 3;
const LEASE_HEARTBEAT_MS = 30_000;

function matchRetryBackoffMs(attemptHint: number): number {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, attemptHint));
}

/** Keep the DB lease alive during long CPU-bound phases (pair scoring, etc.). */
export async function withLeaseHeartbeat<T>(
  lease: RunLease,
  work: () => Promise<T>,
): Promise<T> {
  const timer = setInterval(() => {
    void lease.heartbeat().catch(() => {});
  }, LEASE_HEARTBEAT_MS);
  timer.unref?.();
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}

async function analyzeVideo(
  lease: RunLease,
  index: number,
  total: number,
  videoId: string,
): Promise<"ok" | "skip" | "fail" | "retry"> {
  const video = await getVideoById(videoId);
  if (!video) {
    log("analyze", "video missing", {
      runId: lease.runId,
      videoId,
      index,
      total,
    });
    return "fail";
  }

  if (video.status === "deleting") {
    log("analyze", "SKIP — video is being deleted", { videoId });
    return "skip";
  }

  logBanner(
    "analyze",
    `video ${index + 1}/${total}: ${video.filename} (${videoId})`,
  );

  log("analyze", "row state", {
    runId: lease.runId,
    videoId,
    filename: video.filename,
    status: video.status,
    bucket: video.ratioBucket,
    fingerprintVersion: video.fingerprintVersion,
    width: video.width,
    height: video.height,
    durationMs: video.durationMs,
    blobPathname: video.blobPathname,
    contentHash: video.contentHash.slice(0, 12),
  });

  if (
    video.fingerprintVersion === FINGERPRINT_VERSION &&
    video.status !== "processing"
  ) {
    log("analyze", "SKIP — already analyzed at current fingerprint version", {
      videoId,
      status: video.status,
      fingerprintVersion: video.fingerprintVersion,
    });
    return "skip";
  }

  const started = Date.now();
  log("analyze", "analyze video", { videoId });

  try {
    if (
      video.fingerprintVersion &&
      video.fingerprintVersion !== FINGERPRINT_VERSION
    ) {
      await invalidateMatchEdgesForVideo(videoId);
    }

    const result = await withLeaseHeartbeat(lease, () =>
      analyzeStoredVideo({
        videoId,
        contentHash: video.contentHash,
        blobPathname: video.blobPathname,
        blobUrl: video.blobUrl ?? "",
        width: video.width,
        height: video.height,
        rotation: video.rotation,
        sarNum: video.sarNum,
        sarDen: video.sarDen,
        durationMs: video.durationMs,
      }),
    );

    await lease.heartbeat();

    const latest = await getVideoById(videoId);
    if (!latest || latest.status === "deleting") {
      log("analyze", "SKIP persist — video deleted during analyze", {
        videoId,
      });
      return "skip";
    }

    log("analyze", "persist result", {
      videoId,
      status: result.status,
      bucket: result.ratioBucket,
      samples: result.samples?.length ?? 0,
      frames: result.frames?.length ?? 0,
      error: result.error ?? null,
    });

    await persistAnalysisResult(videoId, result);

    log("analyze", "DONE", {
      videoId,
      filename: video.filename,
      status: result.status,
      bucket: result.ratioBucket,
      aspect: result.aspectRatioLabel,
      width: result.width,
      height: result.height,
      durationMs: result.durationMs,
      samples: result.samples?.length ?? 0,
      informativeSamples:
        result.samples?.filter((s) => s.informative).length ?? 0,
      ms: Date.now() - started,
    });
    return "ok";
  } catch (error) {
    if (error instanceof LeaseLostError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : "analysis failed";
    if (isTerminalMediaError(error)) {
      await lease.heartbeat();
      await markVideoFailed(videoId, message);
      logError("analyze", "FAILED (terminal media)", error, {
        videoId,
        filename: video.filename,
        ms: Date.now() - started,
      });
      return "fail";
    }

    logError(
      "analyze",
      "FAILED (infra) — will retry if attempts remain",
      error,
      {
        videoId,
        filename: video.filename,
        ms: Date.now() - started,
        infra: isInfraError(error),
      },
    );
    return "retry";
  }
}

async function runMatchPhase(
  lease: RunLease,
  videoIds: string[],
): Promise<Awaited<ReturnType<typeof computeAndPersistMatches>>> {
  return withLeaseHeartbeat(lease, async () => {
    await lease.heartbeat();
    return computeAndPersistMatches({
      videoIds,
      pairConcurrency: MATCH_PAIR_CONCURRENCY,
      onProgress: () => lease.heartbeat(),
    });
  });
}

/** One leased run: preprocess → match → finalize. */
export async function runAnalyzeMatch(input: {
  runId: string;
  ownerToken: string;
}): Promise<void> {
  const lease = bindRunLease(input.runId, input.ownerToken);
  const started = Date.now();
  await lease.heartbeat();
  logBanner("run", `START runId=${input.runId}`);

  try {
    const videoIds = await getVideoIdsForRun(input.runId);
    log("run", "videos in this upload run", {
      runId: input.runId,
      count: videoIds.length,
      videoIds,
    });

    if (videoIds.length === 0) {
      log("run", "no videos — finalize empty run", { runId: input.runId });
      await finalizeAnalysisRunIfSettled(input.runId, input.ownerToken);
      return;
    }

    log("run", "parallel preprocess", {
      runId: input.runId,
      count: videoIds.length,
      concurrency: ANALYZE_CONCURRENCY,
    });

    let retryCount = 0;
    const analyzeOutcomes = await mapWithConcurrency(
      videoIds,
      ANALYZE_CONCURRENCY,
      async (videoId, index) => {
        let outcome: "ok" | "skip" | "fail" | "retry" | "defer" = "retry";
        for (let attempt = 1; attempt <= MAX_VIDEO_INFRA_ATTEMPTS; attempt++) {
          if (attempt > 1) {
            await lease.heartbeat();
          }
          outcome = await analyzeVideo(lease, index, videoIds.length, videoId);
          if (outcome !== "retry") {
            break;
          }
          retryCount += 1;
          log("analyze", "retrying video after infra failure", {
            videoId,
            attempt,
            maxAttempts: MAX_VIDEO_INFRA_ATTEMPTS,
          });
        }
        if (outcome === "retry") {
          log("analyze", "infra retries exhausted — defer to run recovery", {
            videoId,
            maxAttempts: MAX_VIDEO_INFRA_ATTEMPTS,
          });
          return "defer" as const;
        }
        return outcome;
      },
    );

    const outcomes = { ok: 0, skip: 0, fail: 0, defer: 0 };
    for (const outcome of analyzeOutcomes) {
      outcomes[outcome] += 1;
    }

    logBanner("run", `ANALYZE SUMMARY runId=${input.runId}`);
    log("run", "analyze outcomes", {
      runId: input.runId,
      ...outcomes,
      infraRetries: retryCount,
    });

    if (outcomes.defer > 0) {
      const backoffMs = matchRetryBackoffMs(retryCount);
      const released = await lease.releaseForRetry(backoffMs);
      log("run", "infra exhaustion — lease recovery", {
        runId: input.runId,
        released,
        backoffMs,
      });
      return;
    }

    logBanner("run", `MATCH start runId=${input.runId}`);
    let matchStats: Awaited<ReturnType<typeof computeAndPersistMatches>>;
    try {
      matchStats = await runMatchPhase(lease, videoIds);
    } catch (error) {
      if (error instanceof LeaseLostError) {
        throw error;
      }
      logError("run", "match phase infra failure", error, {
        runId: input.runId,
      });
      const backoffMs = matchRetryBackoffMs(1);
      const released = await lease.releaseForRetry(backoffMs);
      log("run", "match failed — lease recovery", {
        runId: input.runId,
        released,
        backoffMs,
      });
      return;
    }
    log("run", "match stats", { runId: input.runId, ...matchStats });

    await lease.heartbeat();
    await finalizeAnalysisRunIfSettled(input.runId, input.ownerToken);
    // If videos remain `processing`, drop the lease so another worker resumes.
    await lease.release();

    logBanner(
      "run",
      `COMPLETE runId=${input.runId} (${Date.now() - started}ms)`,
    );
  } catch (error) {
    if (error instanceof LeaseLostError) {
      log("run", "aborting — lease lost to another worker", {
        runId: input.runId,
      });
      return;
    }
    logError("run", "unhandled failure — finalizing run", error, {
      runId: input.runId,
    });
    try {
      const finalized = await lease.finalize(
        "failed",
        error instanceof Error ? error.message : "analyze/match failed",
      );
      if (!finalized) {
        log("run", "skip finalize — no longer lease owner", {
          runId: input.runId,
        });
      }
    } catch (finalizeError) {
      logError("run", "finalize after failure also failed", finalizeError, {
        runId: input.runId,
      });
    }
  }
}
