import type { MatchEdgeWrite } from "../db/matches";
import type { VideoRow } from "../db/video-row";
import type { CandidateMeta, PairOutcome } from "../run/types";
import type { RatioBucket } from "../shared/types";

import { getObjectBytes } from "@framekin/shared/r2";

import { listFrameLocations, upsertMatchEdges } from "../db/matches";
import { meanCropEmbedFromJpegs } from "../fingerprint/crop-embed";
import { log } from "../logging";
import {
  mapWithConcurrency,
  R2_FRAME_DOWNLOAD_CONCURRENCY,
} from "../shared/concurrency";
import { FINGERPRINT_VERSION } from "../shared/types";
import { alignAndScore } from "./align";
import {
  CROP_EMBED_MAX_SAMPLES,
  MATCH_GATES,
  meanAlignedCropSsim,
  pairConfidence,
  passesPairPrefilter,
  passesSsimGate,
} from "./pairs";

type FrameBuffers = Map<string, Map<number, Buffer>>;

function canonicalBucket(bucket: RatioBucket | null): RatioBucket {
  if (!bucket || bucket === "Other") {
    throw new Error("expected canonical ratio bucket after eligibility");
  }
  return bucket;
}

export async function batchLoadFrameBuffersFromR2(
  videoIds: string[],
): Promise<FrameBuffers> {
  if (videoIds.length === 0) {
    return new Map();
  }

  const frames = await listFrameLocations(videoIds);

  log("match", "batch download frames from R2", {
    videos: videoIds.length,
    frameObjects: frames.length,
    concurrency: R2_FRAME_DOWNLOAD_CONCURRENCY,
  });

  const loaded = await mapWithConcurrency(
    frames,
    R2_FRAME_DOWNLOAD_CONCURRENCY,
    async (frame) => ({
      videoId: frame.videoId,
      sampleIndex: frame.sampleIndex,
      bytes: await getObjectBytes(frame.blobPathname),
    }),
  );

  const byVideo = new Map<string, Map<number, Buffer>>();
  for (const row of loaded) {
    if (!row.bytes) {
      continue;
    }
    let map = byVideo.get(row.videoId);
    if (!map) {
      map = new Map();
      byVideo.set(row.videoId, map);
    }
    map.set(row.sampleIndex, row.bytes);
  }

  return byVideo;
}

async function meanCropEmbedForAlignedFrames(
  framesA: Map<number, Buffer>,
  framesB: Map<number, Buffer>,
  alignedPairs: Array<{ indexA: number; indexB: number }>,
) {
  const jpegPairs: Array<[Buffer, Buffer]> = [];
  const step = Math.max(
    1,
    Math.floor(alignedPairs.length / CROP_EMBED_MAX_SAMPLES),
  );
  for (
    let i = 0;
    i < alignedPairs.length && jpegPairs.length < CROP_EMBED_MAX_SAMPLES;
    i += step
  ) {
    const pair = alignedPairs[i];
    const bufA = framesA.get(pair.indexA);
    const bufB = framesB.get(pair.indexB);
    if (!bufA || !bufB) {
      continue;
    }
    jpegPairs.push([bufA, bufB]);
  }
  return meanCropEmbedFromJpegs(jpegPairs);
}

export async function evaluatePair(
  videoA: VideoRow,
  videoB: VideoRow,
  framesByVideo: FrameBuffers,
): Promise<PairOutcome> {
  if (!videoA.fingerprint || !videoB.fingerprint) {
    return { kind: "skipped" };
  }

  const bucketA = canonicalBucket(videoA.ratioBucket);
  const bucketB = canonicalBucket(videoB.ratioBucket);
  const pairLabel = `${videoA.filename}(${bucketA}) × ${videoB.filename}(${bucketB})`;

  log("match", "evaluate pair", {
    pair: pairLabel,
    videoAId: videoA.id,
    videoBId: videoB.id,
    samplesA: videoA.fingerprint.length,
    samplesB: videoB.fingerprint.length,
  });

  if (
    !passesPairPrefilter(
      videoA.fingerprint,
      videoB.fingerprint,
      bucketA,
      bucketB,
    )
  ) {
    log("match", "reject prefilter", { pair: pairLabel });
    return { kind: "rejected", reason: "prefilter", visualScore: 0 };
  }

  const framesA = framesByVideo.get(videoA.id) ?? new Map<number, Buffer>();
  const framesB = framesByVideo.get(videoB.id) ?? new Map<number, Buffer>();
  if (framesA.size === 0 || framesB.size === 0) {
    log("match", "skip incomplete frames", {
      pair: pairLabel,
      framesA: framesA.size,
      framesB: framesB.size,
    });
    return { kind: "incomplete_frames" };
  }

  const alignment = alignAndScore(
    videoA.fingerprint,
    videoB.fingerprint,
    bucketA,
    bucketB,
  );

  // Crop-embed early-reject only after temporal alignment so probes compare
  // corresponding content, not identical sample indexes on unequal timelines.
  if (alignment.alignedPairs.length >= MATCH_GATES.cropEmbedMinSamples) {
    const embed = await meanCropEmbedForAlignedFrames(
      framesA,
      framesB,
      alignment.alignedPairs,
    );
    if (
      embed.n >= MATCH_GATES.cropEmbedMinSamples &&
      embed.mean + Number.EPSILON < MATCH_GATES.cropEmbedEarlyReject
    ) {
      log("match", "reject crop-embed", {
        pair: pairLabel,
        mean: Number(embed.mean.toFixed(3)),
        n: embed.n,
      });
      return { kind: "rejected", reason: "embed", visualScore: 0 };
    }
  }

  const visualScore = alignment.visualScore;
  let gatesPass = alignment.visualHardGatesPass;
  let meanSsim: number | null = null;

  if (!gatesPass) {
    log("match", "reject hash gates", {
      pair: pairLabel,
      reasons: alignment.gateFailures,
      visualScore: Number(visualScore.toFixed(3)),
      maxFrameScore: Number(alignment.maxFrameScore.toFixed(3)),
      coverage: `${alignment.matchedOverlapSamples}/${alignment.overlapSamples}`,
      bestOffset: alignment.bestOffset,
    });
  } else {
    meanSsim = await meanAlignedCropSsim(
      framesA,
      framesB,
      videoA.fingerprint,
      videoB.fingerprint,
      alignment,
      bucketA,
      bucketB,
    );
    gatesPass = meanSsim !== null && passesSsimGate(meanSsim);
    if (!gatesPass) {
      log("match", "reject ssim", {
        pair: pairLabel,
        visualScore: Number(visualScore.toFixed(3)),
        meanSsim: meanSsim !== null ? Number(meanSsim.toFixed(3)) : null,
      });
    }
  }

  const confidence = pairConfidence({
    visualHardGatesPass: gatesPass,
    visualScore,
    bothHaveUsableAudio: false,
  });

  if (confidence !== null) {
    return { kind: "matched", confidence, visualScore, pairLabel, meanSsim };
  }

  const reason = alignment.visualHardGatesPass ? "ssim" : "gates";
  return {
    kind: "rejected",
    reason,
    visualScore,
    ...(reason === "gates" ? { gateFailures: alignment.gateFailures } : {}),
  };
}

function pairOutcomeToEdgeWrite(
  videoA: VideoRow,
  videoB: VideoRow,
  outcome: PairOutcome,
): MatchEdgeWrite | null {
  if (outcome.kind === "skipped") {
    return null;
  }
  // incomplete_frames must clear any prior positive edge so rematch cannot
  // leave an unverifiable match after R2 frame loss.
  if (outcome.kind === "incomplete_frames") {
    return {
      videoAId: videoA.id,
      videoBId: videoB.id,
      fingerprintVersion: FINGERPRINT_VERSION,
      visualScore: 0,
      confidence: null,
    };
  }
  return {
    videoAId: videoA.id,
    videoBId: videoB.id,
    fingerprintVersion: FINGERPRINT_VERSION,
    visualScore: outcome.visualScore,
    confidence: outcome.kind === "matched" ? outcome.confidence : null,
  };
}

function logMatchedPair(
  outcome: Extract<PairOutcome, { kind: "matched" }>,
): void {
  log("match", "MATCHED", {
    pair: outcome.pairLabel,
    visualScore: Number(outcome.visualScore.toFixed(3)),
    confidence: Number(outcome.confidence.toFixed(3)),
    meanSsim:
      outcome.meanSsim !== null ? Number(outcome.meanSsim.toFixed(3)) : null,
  });
}

export async function scoreAndPersistPairChunk(input: {
  chunk: Array<[CandidateMeta, CandidateMeta]>;
  byId: Map<string, VideoRow>;
  pairConcurrency: number;
}): Promise<{ outcomes: PairOutcome[]; edgeWrites: MatchEdgeWrite[] }> {
  const uniqueVideoIds = [
    ...new Set(input.chunk.flatMap(([left, right]) => [left.id, right.id])),
  ];
  const frameBuffersByVideo = await batchLoadFrameBuffersFromR2(uniqueVideoIds);

  const outcomes = await mapWithConcurrency(
    input.chunk,
    input.pairConcurrency,
    async ([left, right]) => {
      const videoA = input.byId.get(left.id);
      const videoB = input.byId.get(right.id);
      if (!videoA || !videoB) {
        return { kind: "skipped" } satisfies PairOutcome;
      }
      return evaluatePair(videoA, videoB, frameBuffersByVideo);
    },
  );

  const edgeWrites: MatchEdgeWrite[] = [];
  for (const [index, outcome] of outcomes.entries()) {
    const pair = input.chunk[index];
    if (!pair) {
      continue;
    }
    const videoA = input.byId.get(pair[0].id);
    const videoB = input.byId.get(pair[1].id);
    if (!videoA || !videoB) {
      continue;
    }
    const write = pairOutcomeToEdgeWrite(videoA, videoB, outcome);
    if (!write) {
      continue;
    }
    edgeWrites.push(write);
    if (outcome.kind === "matched") {
      logMatchedPair(outcome);
    }
  }

  await upsertMatchEdges(edgeWrites);
  return { outcomes, edgeWrites };
}
