import type { ImageRegion } from "../fingerprint/phash";
import type {
  DualHash,
  FrameFingerprint,
  RatioBucket,
  RatioBucketVideo,
} from "../shared/types";
import type { AlignedSamplePair } from "./align";

import sharp from "sharp";

import {
  centerCropRegion,
  fullFrameRegion,
  middleBandRegion,
  portraitStripRegions,
  thirdRegions,
} from "../fingerprint/phash";
import { regionSsim } from "../fingerprint/ssim";

const CANONICAL_BUCKETS = new Set<RatioBucket>(["9:16", "1:1", "4:5", "16:9"]);

/**
 * Locked visual hard-gate values. Do not loosen these to pass a fixture set —
 * fix geometry/hashing and bump FINGERPRINT_VERSION instead.
 * @see docs/matching-confidence.md (“no gaming”)
 */
export const MATCH_GATES = {
  /** Frame pair “matches” when score ≥ 1 − this (i.e. ≥ 0.8). */
  hashMatchThreshold: 0.2,
  /** Matched frames / informative overlap must be ≥ this. */
  overlapCoverageThreshold: 0.6,
  minDistinctMatches: 2,
  /** visualScore after trimmed mean must be ≥ this. */
  minVisualScore: 0.75,
  /** Keep strongest this fraction of frame scores for visualScore. */
  trimKeepRatio: 0.8,
  /**
   * Cheap center-hash prefilter: if no informative sample pair exceeds this
   * center similarity, skip full temporal alignment (unrelated creatives).
   * Must stay well below minVisualScore — never a match decision.
   */
  centerPrefilterMin: 0.55,
  /**
   * Mean SSIM on aligned center crops after hash gates. Unrelated videos that
   * collide on pHash score very low here (~&lt;0.20); same-creative reframes
   * stay higher on cover-aligned 64×64 centers.
   */
  minSsim: 0.35,
  /**
   * Mean crop-embed (NCC + edge XOR) below this → early-stop as negative
   * (skip hash align + SSIM). Positives are never short-circuited.
   * Conservative: experiment unrelated sat ≥ ~0.50.
   */
  cropEmbedEarlyReject: 0.4,
  /** Minimum sample pairs scored before early-reject may fire. */
  cropEmbedMinSamples: 4,
} as const;

/** Max crop-embed probes per pair (subset of SAMPLE_COUNT=24). */
export const CROP_EMBED_MAX_SAMPLES = 6;

const MAX_HAMMING_PER_CHAR = 4;

export function hammingDistance(a: string, b: string): number {
  const len = Math.min(a.length, b.length);
  let distance = Math.abs(a.length - b.length) * MAX_HAMMING_PER_CHAR;
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) {
      distance += 1;
    }
  }
  return distance;
}

function popcount4(n: number): number {
  let count = 0;
  for (let i = 0; i < 4; i++) {
    if ((n >> i) & 1) count++;
  }
  return count;
}

export function hashSimilarity(a: string, b: string): number {
  if (a === b) {
    return 1;
  }
  const len = Math.max(a.length, b.length);
  let totalBits = 0;
  let diffBits = 0;
  for (let i = 0; i < len; i++) {
    const ca = Number.parseInt(a[i] ?? "0", 16);
    const cb = Number.parseInt(b[i] ?? "0", 16);
    const xor = (Number.isNaN(ca) ? 0 : ca) ^ (Number.isNaN(cb) ? 0 : cb);
    diffBits += popcount4(xor);
    totalBits += 4;
  }
  return totalBits === 0 ? 1 : 1 - diffBits / totalBits;
}

/**
 * Per-crop similarity: mean of DCT pHash and Haar wHash.
 * Both algorithms must agree — `max` let one lucky hash inflate unrelated pairs
 * into the 0.65–0.72 “potentially similar” band.
 */
export function dualHashSimilarity(a: DualHash, b: DualHash): number {
  return (hashSimilarity(a.dct, b.dct) + hashSimilarity(a.whash, b.whash)) / 2;
}

/** Null when either crop is unsharp; use {@link dualHashSimilarity} for soft fallback. */
export function sharpCropSimilarity(a: DualHash, b: DualHash): number | null {
  if (a.sharp === false || b.sharp === false) {
    return null;
  }
  return dualHashSimilarity(a, b);
}

function isBlurPadPair(bucketA: RatioBucket, bucketB: RatioBucket): boolean {
  const pair = new Set([bucketA, bucketB]);
  return pair.has("1:1") && (pair.has("9:16") || pair.has("4:5"));
}

/** Landscape ↔ portrait/square: shared content is a vertical strip, not a center box. */
function isWideTallCropPair(
  bucketA: RatioBucket,
  bucketB: RatioBucket,
): boolean {
  const wide = bucketA === "16:9" || bucketB === "16:9";
  const tall =
    bucketA === "9:16" ||
    bucketA === "4:5" ||
    bucketA === "1:1" ||
    bucketB === "9:16" ||
    bucketB === "4:5" ||
    bucketB === "1:1";
  return wide && tall && bucketA !== bucketB;
}

/**
 * Which multi-crop view drove content scoring for a frame pair.
 */
export type CropRef =
  | { kind: "full" }
  | { kind: "center" }
  | { kind: "middleBand" }
  | { kind: "region"; index: 0 | 1 | 2 }
  | { kind: "verticalStrip"; index: number };

type ContentCropCandidate = {
  cropA: CropRef;
  cropB: CropRef;
  hashA: DualHash;
  hashB: DualHash;
};

function dualHashForCrop(
  frame: FrameFingerprint,
  ref: CropRef,
): DualHash | null {
  switch (ref.kind) {
    case "full":
      return frame.fullFrame;
    case "center":
      return frame.centerCrop;
    case "middleBand":
      return frame.middleBand;
    case "region":
      return frame.regions[ref.index] ?? null;
    case "verticalStrip":
      return frame.verticalStrips[ref.index] ?? null;
    default: {
      const _exhaustive: never = ref;
      return _exhaustive;
    }
  }
}

/**
 * Single crop-candidate enumerator for hash content scoring and SSIM.
 * Tall middleBand is omitted on wide↔tall: on portrait frames it is a
 * *horizontal* strip, so pairing it with wide vertical strips only adds
 * false-positive chances.
 */
function enumerateContentCropCandidates(
  a: FrameFingerprint,
  b: FrameFingerprint,
  bucketA: RatioBucket,
  bucketB: RatioBucket,
): ContentCropCandidate[] {
  if (isWideTallCropPair(bucketA, bucketB)) {
    const wideIsA = bucketA === "16:9";
    const wide = wideIsA ? a : b;
    const tall = wideIsA ? b : a;
    const tallViews: CropRef[] = [{ kind: "full" }, { kind: "center" }];
    const wideStrips: CropRef[] = [
      { kind: "middleBand" },
      { kind: "region", index: 0 },
      { kind: "region", index: 1 },
      { kind: "region", index: 2 },
      ...wide.verticalStrips.map((_, index) => ({
        kind: "verticalStrip" as const,
        index,
      })),
    ];
    const candidates: ContentCropCandidate[] = [];

    const pushPair = (wideRef: CropRef, tallRef: CropRef) => {
      const hashWide = dualHashForCrop(wide, wideRef);
      const hashTall = dualHashForCrop(tall, tallRef);
      if (!hashWide || !hashTall) {
        return;
      }
      if (wideIsA) {
        candidates.push({
          cropA: wideRef,
          cropB: tallRef,
          hashA: hashWide,
          hashB: hashTall,
        });
      } else {
        candidates.push({
          cropA: tallRef,
          cropB: wideRef,
          hashA: hashTall,
          hashB: hashWide,
        });
      }
    };

    pushPair({ kind: "center" }, { kind: "center" });
    for (const tallRef of tallViews) {
      for (const wideRef of wideStrips) {
        pushPair(wideRef, tallRef);
      }
    }
    return candidates;
  }

  // Blur-pad and same-orientation: content = max(center, middleBand).
  return [
    {
      cropA: { kind: "center" },
      cropB: { kind: "center" },
      hashA: a.centerCrop,
      hashB: b.centerCrop,
    },
    {
      cropA: { kind: "middleBand" },
      cropB: { kind: "middleBand" },
      hashA: a.middleBand,
      hashB: b.middleBand,
    },
  ];
}

function bestContentCrop(candidates: ContentCropCandidate[]): {
  cropA: CropRef;
  cropB: CropRef;
  sim: number;
} | null {
  let bestSharp: { cropA: CropRef; cropB: CropRef; sim: number } | null = null;
  let bestSoft: { cropA: CropRef; cropB: CropRef; sim: number } | null = null;
  for (const candidate of candidates) {
    const sharpSim = sharpCropSimilarity(candidate.hashA, candidate.hashB);
    if (sharpSim !== null) {
      if (bestSharp === null || sharpSim > bestSharp.sim) {
        bestSharp = {
          cropA: candidate.cropA,
          cropB: candidate.cropB,
          sim: sharpSim,
        };
      }
      continue;
    }
    // Prefer sharp pairs; soft hashes only when no sharp pair exists (e.g. low-res).
    const softSim = dualHashSimilarity(candidate.hashA, candidate.hashB);
    if (bestSoft === null || softSim > bestSoft.sim) {
      bestSoft = {
        cropA: candidate.cropA,
        cropB: candidate.cropB,
        sim: softSim,
      };
    }
  }
  return bestSharp ?? bestSoft;
}

/**
 * Best similarity between tall-frame views and wide-frame vertical strips.
 * Center-box×center-box fails when a 4:5/9:16 is a side or mid crop of 16:9
 * landscape — the shared pixels live in a vertical strip of the wide frame.
 */
export function wideTallContentScore(
  wide: FrameFingerprint,
  tall: FrameFingerprint,
): number {
  return (
    bestContentCrop(enumerateContentCropCandidates(wide, tall, "16:9", "9:16"))
      ?.sim ?? 0
  );
}

export function compareFramePair(
  a: FrameFingerprint,
  b: FrameFingerprint,
  bucketA: RatioBucket,
  bucketB: RatioBucket,
): number {
  const fullScore = sharpCropSimilarity(a.fullFrame, b.fullFrame) ?? 0;
  const contentScore =
    bestContentCrop(enumerateContentCropCandidates(a, b, bucketA, bucketB))
      ?.sim ?? 0;

  if (isBlurPadPair(bucketA, bucketB) || isWideTallCropPair(bucketA, bucketB)) {
    // Blur bars / strip search carry the signal; full-frame weakly regularizes.
    return contentScore * 0.9 + fullScore * 0.1;
  }

  // Same-orientation crop/reframe (e.g. 9:16↔4:5): center + middle band,
  // plus mid/edge region terms that are not part of the content-crop max.
  const midRegion = sharpCropSimilarity(a.regions[1], b.regions[1]) ?? 0;
  const edge0 = sharpCropSimilarity(a.regions[0], b.regions[0]);
  const edge2 = sharpCropSimilarity(a.regions[2], b.regions[2]);
  const edgeRegions =
    edge0 === null && edge2 === null
      ? 0
      : ((edge0 ?? 0) + (edge2 ?? 0)) /
        (Number(edge0 !== null) + Number(edge2 !== null) || 1);
  return (
    contentScore * 0.65 + midRegion * 0.2 + fullScore * 0.1 + edgeRegions * 0.05
  );
}

/** Average of the strongest `MATCH_GATES.trimKeepRatio` fraction of scores. */
export function trimmedMean(scores: number[]): number {
  if (scores.length === 0) {
    return 0;
  }
  const keep = Math.max(
    1,
    Math.ceil(scores.length * MATCH_GATES.trimKeepRatio),
  );
  const sorted = scores.toSorted((a, b) => b - a);
  const top = sorted.slice(0, keep);
  return top.reduce((sum, score) => sum + score, 0) / top.length;
}

/**
 * Order-independent max center/middle-band similarity across informative samples.
 * Used only to drop hopeless pairs before full temporal alignment.
 * Scores from this helper are NOT confidence and must not be compared across
 * fingerprint versions.
 */
export function maxCenterHashSimilarity(
  samplesA: FrameFingerprint[],
  samplesB: FrameFingerprint[],
): number {
  let best = 0;
  for (const a of samplesA) {
    if (!a.informative) {
      continue;
    }
    for (const b of samplesB) {
      if (!b.informative) {
        continue;
      }
      const center = dualHashSimilarity(a.centerCrop, b.centerCrop);
      const middle = dualHashSimilarity(a.middleBand, b.middleBand);
      const sim = Math.max(center, middle);
      if (sim > best) {
        best = sim;
      }
    }
  }
  return best;
}

/** Max strip-aware content score over informative sample pairs (wide↔tall). */
export function maxWideTallContentSimilarity(
  samplesWide: FrameFingerprint[],
  samplesTall: FrameFingerprint[],
): number {
  let best = 0;
  for (const w of samplesWide) {
    if (!w.informative) {
      continue;
    }
    for (const t of samplesTall) {
      if (!t.informative) {
        continue;
      }
      const sim = wideTallContentScore(w, t);
      if (sim > best) {
        best = sim;
      }
    }
  }
  return best;
}

export function passesCenterPrefilter(
  samplesA: FrameFingerprint[],
  samplesB: FrameFingerprint[],
): boolean {
  return (
    maxCenterHashSimilarity(samplesA, samplesB) + Number.EPSILON >=
    MATCH_GATES.centerPrefilterMin
  );
}

/**
 * Bucket-aware prefilter. Wide↔tall uses strip search — center-only would
 * reject true landscape crops that miss the wide frame’s center box.
 */
export function passesPairPrefilter(
  samplesA: FrameFingerprint[],
  samplesB: FrameFingerprint[],
  bucketA: RatioBucket,
  bucketB: RatioBucket,
): boolean {
  if (isWideTallCropPair(bucketA, bucketB)) {
    const wideIsA = bucketA === "16:9";
    const score = maxWideTallContentSimilarity(
      wideIsA ? samplesA : samplesB,
      wideIsA ? samplesB : samplesA,
    );
    return score + Number.EPSILON >= MATCH_GATES.centerPrefilterMin;
  }
  return passesCenterPrefilter(samplesA, samplesB);
}

/** Ready canonical-bucket videos may match, including same-bucket pairs. */
export function isEligiblePair(
  a: RatioBucketVideo,
  b: RatioBucketVideo,
): boolean {
  if (a.status !== "ready" || b.status !== "ready") {
    return false;
  }
  if (!a.ratioBucket || !b.ratioBucket) {
    return false;
  }
  if (!CANONICAL_BUCKETS.has(a.ratioBucket)) {
    return false;
  }
  if (!CANONICAL_BUCKETS.has(b.ratioBucket)) {
    return false;
  }
  return true;
}

export function pairConfidence(input: {
  visualHardGatesPass: boolean;
  visualScore: number;
  audioAgreementScore?: number;
  bothHaveUsableAudio?: boolean;
}): number | null {
  if (!input.visualHardGatesPass) {
    return null;
  }
  const audioBonus =
    input.bothHaveUsableAudio && input.audioAgreementScore !== undefined
      ? input.audioAgreementScore
      : 0;
  return Math.min(input.visualScore + audioBonus, 1);
}

/**
 * Informative sample index pairs under a fixed offset (A index = offset + B index).
 */
export function alignedInformativePairs(
  samplesA: FrameFingerprint[],
  samplesB: FrameFingerprint[],
  offset: number,
): Array<{ indexA: number; indexB: number }> {
  const pairs: Array<{ indexA: number; indexB: number }> = [];
  for (let j = 0; j < samplesB.length; j++) {
    const i = offset + j;
    if (i < 0 || i >= samplesA.length) {
      continue;
    }
    if (!samplesA[i].informative || !samplesB[j].informative) {
      continue;
    }
    pairs.push({ indexA: i, indexB: j });
  }
  return pairs;
}

/** True when mean SSIM meets MATCH_GATES.minSsim (non-finite → fail closed). */
export function passesSsimGate(meanSsim: number): boolean {
  if (!Number.isFinite(meanSsim)) {
    return false;
  }
  return meanSsim + Number.EPSILON >= MATCH_GATES.minSsim;
}

/** Pixel rect for a {@link CropRef} given the frame’s JPEG dimensions. */
export function regionForCropRef(
  width: number,
  height: number,
  ref: CropRef,
): ImageRegion | null {
  switch (ref.kind) {
    case "full":
      return fullFrameRegion(width, height);
    case "center":
      return centerCropRegion(width, height);
    case "middleBand":
      return middleBandRegion(width, height);
    case "region": {
      const thirds = thirdRegions(width, height);
      return thirds[ref.index] ?? null;
    }
    case "verticalStrip": {
      const strips = portraitStripRegions(width, height, 5);
      return strips[ref.index] ?? null;
    }
    default: {
      const _exhaustive: never = ref;
      return _exhaustive;
    }
  }
}

/**
 * Same crop pair {@link compareFramePair} would pick for its content signal.
 * Used so SSIM verifies the winning strip/center, not geometric centers alone.
 */
export function selectWinningContentCrops(
  a: FrameFingerprint,
  b: FrameFingerprint,
  bucketA: RatioBucket,
  bucketB: RatioBucket,
): { cropA: CropRef; cropB: CropRef } {
  const won = bestContentCrop(
    enumerateContentCropCandidates(a, b, bucketA, bucketB),
  );
  return won
    ? { cropA: won.cropA, cropB: won.cropB }
    : { cropA: { kind: "center" }, cropB: { kind: "center" } };
}

/**
 * Mean SSIM over temporally aligned informative frames, using the same
 * winning crop/strip geometry as hash content scoring (not geometric centers).
 */
export async function meanAlignedCropSsim(
  framesA: Map<number, Buffer>,
  framesB: Map<number, Buffer>,
  samplesA: FrameFingerprint[],
  samplesB: FrameFingerprint[],
  alignment: { alignedPairs: AlignedSamplePair[]; bestOffset: number },
  bucketA: RatioBucket,
  bucketB: RatioBucket,
): Promise<number | null> {
  const pairs =
    alignment.alignedPairs.length > 0
      ? alignment.alignedPairs
      : alignedInformativePairs(samplesA, samplesB, alignment.bestOffset);
  const scores: number[] = [];

  for (const { indexA, indexB } of pairs) {
    const bufA = framesA.get(indexA);
    const bufB = framesB.get(indexB);
    if (!bufA || !bufB) {
      continue;
    }

    const { cropA, cropB } = selectWinningContentCrops(
      samplesA[indexA],
      samplesB[indexB],
      bucketA,
      bucketB,
    );

    const [metaA, metaB] = await Promise.all([
      sharp(bufA).metadata(),
      sharp(bufB).metadata(),
    ]);

    const regionA = regionForCropRef(
      metaA.width ?? 0,
      metaA.height ?? 0,
      cropA,
    );
    const regionB = regionForCropRef(
      metaB.width ?? 0,
      metaB.height ?? 0,
      cropB,
    );
    if (!regionA || !regionB) {
      continue;
    }

    scores.push(await regionSsim(bufA, bufB, regionA, regionB));
  }

  if (scores.length === 0) {
    return null;
  }
  return scores.reduce((sum, s) => sum + s, 0) / scores.length;
}
