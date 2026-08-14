import type { VideoApiItem } from "../videos/helpers";

import {
  canonicalBlobPath,
  generateRunId,
  generateVideoId,
  InvalidStagingPathError,
  isStagingBlobPath,
  mapWithConcurrency,
  toVideoListItem,
} from "@framekin/matching";
import {
  copyObject,
  deleteObject,
  hashObjectSha256,
  headObject,
  objectUrl,
} from "@framekin/shared/r2";

import { log } from "../logging";
import { toVideoApiItem } from "../videos/helpers";
import { claimVideoInsert, getVideoById } from "../videos/queries";
import {
  ANALYSIS_RUN_HOLD_TOKEN,
  bindRunLease,
  createAnalysisRun,
  releaseAnalysisRunToQueue,
} from "../worker/analysis-runs";
import { scheduleAnalyzeMatch } from "../worker/run-scheduler";

export const UPLOAD_CLAIM_CONCURRENCY = 3;
/** Hold budget: base window plus ~1 min per file so large batches outlive claim. */
const HOLD_MS_PER_FILE = 60_000;
const HOLD_MS_BASE = 10 * 60_000;

export type UploadClaimResult = {
  videoId: string;
  runId: string;
  isNew: boolean;
  contentHash: string;
  blobPathname: string;
};

/** Claim a staged R2 object by content hash (pathname-only; no in-memory bytes). */
export async function claimUploadedVideo(input: {
  filename: string;
  tempPathname: string;
  blobUrl?: string;
  runId?: string;
}): Promise<UploadClaimResult> {
  const tempPathname = input.tempPathname;
  if (!isStagingBlobPath(tempPathname)) {
    throw new InvalidStagingPathError(tempPathname);
  }

  const contentHash = await hashObjectSha256(tempPathname);
  if (!contentHash) {
    throw new Error(`object not found: ${tempPathname}`);
  }

  const runId = input.runId ?? generateRunId();
  if (!input.runId) {
    await createAnalysisRun(runId);
  }

  const finalPathname = canonicalBlobPath(contentHash);

  // Promote to the content-addressed path BEFORE inserting the DB row so a
  // failed promotion cannot leave a processing row pointed at a temp object.
  let createdCanonical = false;
  try {
    const alreadyCanonical = await headObject(finalPathname);
    if (!alreadyCanonical) {
      await copyObject(tempPathname, finalPathname);
      createdCanonical = true;
    }
  } catch (error) {
    log("claim", "canonical promotion failed — staging retained", {
      tempPathname,
      finalPathname,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }

  const videoId = generateVideoId();
  let claim: { inserted: boolean; existingId?: string };
  try {
    claim = await claimVideoInsert({
      id: videoId,
      uploadRunId: runId,
      filename: input.filename,
      contentHash,
      blobPathname: finalPathname,
      blobUrl: objectUrl(finalPathname),
    });
  } catch (error) {
    await deleteObject(tempPathname);
    if (createdCanonical) {
      await deleteObject(finalPathname);
    }
    throw error;
  }

  if (!claim.inserted && claim.existingId) {
    await deleteObject(tempPathname);
    // Race loser: another claim already owns this hash. Leave the shared
    // canonical object in place even if we created it.
    return {
      videoId: claim.existingId,
      runId,
      isNew: false,
      contentHash,
      blobPathname: finalPathname,
    };
  }

  if (!claim.inserted) {
    await deleteObject(tempPathname);
    if (createdCanonical) {
      await deleteObject(finalPathname);
    }
    throw new Error(
      `failed to claim video for hash ${contentHash.slice(0, 12)}`,
    );
  }

  await deleteObject(tempPathname);

  return {
    videoId,
    runId,
    isNew: true,
    contentHash,
    blobPathname: finalPathname,
  };
}

export type ClaimAndScheduleFile = {
  pathname: string;
  filename: string;
  blobUrl?: string;
};

export type ClaimAndScheduleResult = {
  runId: string;
  videos: VideoApiItem[];
};

/** Claim a batch of staged objects and schedule analyze/match when needed. */
export async function claimAndSchedule(
  files: ClaimAndScheduleFile[],
  options: { claimConcurrency?: number } = {},
): Promise<ClaimAndScheduleResult> {
  for (const file of files) {
    if (!isStagingBlobPath(file.pathname)) {
      throw new InvalidStagingPathError(file.pathname);
    }
  }

  const runId = generateRunId();
  const holdMs = HOLD_MS_BASE + files.length * HOLD_MS_PER_FILE;
  await createAnalysisRun(runId, { hold: true, holdMs });
  const hold = bindRunLease(runId, ANALYSIS_RUN_HOLD_TOKEN);
  const claimConcurrency = options.claimConcurrency ?? UPLOAD_CLAIM_CONCURRENCY;
  const consumedPathnames = new Set<string>();

  try {
    const claims = await mapWithConcurrency(files, claimConcurrency, (file) =>
      claimUploadedVideo({
        filename: file.filename,
        tempPathname: file.pathname,
        blobUrl: file.blobUrl ?? objectUrl(file.pathname),
        runId,
      }).then(async (claim) => {
        consumedPathnames.add(file.pathname);
        await hold.heartbeat(holdMs);
        return claim;
      }),
    );

    await hold.heartbeat(holdMs);

    const videos = await mapWithConcurrency(
      claims,
      claimConcurrency,
      async (claim): Promise<VideoApiItem> => {
        const video = await getVideoById(claim.videoId);
        if (!video) {
          throw new Error(`Failed to load uploaded video ${claim.videoId}`);
        }
        return toVideoApiItem(toVideoListItem(video));
      },
    );

    if (claims.some((claim) => claim.isNew)) {
      log("claim", "schedule analyze/match", { runId, claimed: videos.length });
      await releaseAnalysisRunToQueue(runId);
      await scheduleAnalyzeMatch(runId);
    } else {
      log("claim", "all claims were duplicates — finalize run", { runId });
      await hold.finalize("complete");
    }

    return { runId, videos };
  } catch (error) {
    const leftover = files.filter(
      (file) => !consumedPathnames.has(file.pathname),
    );
    await Promise.all(leftover.map((file) => deleteObject(file.pathname)));

    const partialNew = consumedPathnames.size > 0;
    if (partialNew) {
      // Partial success: schedule analyze for claimed videos, then rethrow so
      // the HTTP layer still returns an error for the failed remainder.
      log("claim", "partial claim failure — scheduling remaining work", {
        runId,
        consumed: consumedPathnames.size,
        leftover: leftover.length,
      });
      await releaseAnalysisRunToQueue(runId);
      await scheduleAnalyzeMatch(runId);
    } else {
      await hold.finalize(
        "failed",
        error instanceof Error ? error.message : "claim failed",
      );
    }
    throw error;
  }
}
