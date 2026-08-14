import type { FrameFingerprint, RatioBucket } from "../shared/types";

import {
  alignedInformativePairs,
  compareFramePair,
  MATCH_GATES,
  trimmedMean,
} from "./pairs";

export type GateFailureReason =
  | "coverage"
  | "minDistinctMatches"
  | "minVisualScore";

export type AlignedSamplePair = { indexA: number; indexB: number };

export type AlignmentResult = {
  visualScore: number;
  visualHardGatesPass: boolean;
  matchedOverlapSamples: number;
  overlapSamples: number;
  /**
   * Sample-index offset of B relative to A for the best index-slide alignment.
   * Prefer {@link alignedPairs} when pairing frames (tMs alignment may not be
   * a constant index offset).
   */
  bestOffset: number;
  /** Informative sample pairs under the winning alignment. */
  alignedPairs: AlignedSamplePair[];
  /** Strongest per-frame score at the winning alignment (0 when no overlap). */
  maxFrameScore: number;
  /** Empty when gates pass; otherwise every failing gate. */
  gateFailures: GateFailureReason[];
};

const emptyAlignment = (): AlignmentResult => ({
  visualScore: 0,
  visualHardGatesPass: false,
  matchedOverlapSamples: 0,
  overlapSamples: 0,
  bestOffset: 0,
  alignedPairs: [],
  maxFrameScore: 0,
  gateFailures: ["coverage", "minDistinctMatches", "minVisualScore"],
});

type AlignmentCandidate = {
  visualScore: number;
  matchedOverlapSamples: number;
  overlapSamples: number;
  bestOffset: number;
  alignedPairs: AlignedSamplePair[];
  maxFrameScore: number;
};

function framesMatch(score: number): boolean {
  return score + Number.EPSILON >= 1 - MATCH_GATES.hashMatchThreshold;
}

function scoreAlignmentCandidate(
  samplesA: FrameFingerprint[],
  samplesB: FrameFingerprint[],
  bucketA: RatioBucket,
  bucketB: RatioBucket,
  pairs: AlignedSamplePair[],
  bestOffset: number,
  minOverlap: number,
): AlignmentCandidate | null {
  const scores: number[] = [];
  const usedPairs: AlignedSamplePair[] = [];
  for (const pair of pairs) {
    const a = samplesA[pair.indexA];
    const b = samplesB[pair.indexB];
    if (!a?.informative || !b?.informative) {
      continue;
    }
    scores.push(compareFramePair(a, b, bucketA, bucketB));
    usedPairs.push(pair);
  }
  if (scores.length < minOverlap) {
    return null;
  }
  const matched = scores.filter((score) => framesMatch(score)).length;
  return {
    visualScore: trimmedMean(scores),
    matchedOverlapSamples: matched,
    overlapSamples: scores.length,
    bestOffset,
    alignedPairs: usedPairs,
    maxFrameScore: scores.reduce((m, s) => (s > m ? s : m), 0),
  };
}

function isBetterAlignment(
  next: AlignmentCandidate,
  best: AlignmentCandidate,
): boolean {
  return (
    next.visualScore > best.visualScore ||
    (next.visualScore === best.visualScore &&
      next.matchedOverlapSamples > best.matchedOverlapSamples)
  );
}

/** Median positive step between consecutive sample timestamps. */
function medianSampleStepMs(samples: FrameFingerprint[]): number {
  const steps: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const step = samples[i].tMs - samples[i - 1].tMs;
    if (step > 0) {
      steps.push(step);
    }
  }
  if (steps.length === 0) {
    return 1000;
  }
  steps.sort((a, b) => a - b);
  return steps[Math.floor(steps.length / 2)] ?? 1000;
}

function nearestInformativeIndex(
  samples: FrameFingerprint[],
  tMs: number,
  maxDeltaMs: number,
): number | null {
  let bestIndex: number | null = null;
  let bestDelta = Infinity;
  for (let i = 0; i < samples.length; i++) {
    if (!samples[i].informative) {
      continue;
    }
    const delta = Math.abs(samples[i].tMs - tMs);
    if (delta <= maxDeltaMs && delta < bestDelta) {
      bestDelta = delta;
      bestIndex = i;
    }
  }
  return bestIndex;
}

/**
 * Candidate absolute time offsets (A.tMs − B.tMs) from sparse informative anchors.
 * Handles re-sampled trims where array-index sliding is not a subsequence.
 */
function candidateTimeOffsetsMs(
  samplesA: FrameFingerprint[],
  samplesB: FrameFingerprint[],
): number[] {
  const anchorsA: Array<{ index: number; tMs: number }> = [];
  const anchorsB: Array<{ index: number; tMs: number }> = [];
  for (const [index, sample] of samplesA.entries()) {
    if (sample.informative) {
      anchorsA.push({ index, tMs: sample.tMs });
    }
  }
  for (const [index, sample] of samplesB.entries()) {
    if (sample.informative) {
      anchorsB.push({ index, tMs: sample.tMs });
    }
  }
  if (anchorsA.length === 0 || anchorsB.length === 0) {
    return [];
  }

  const stepA = Math.max(1, Math.floor(anchorsA.length / 8));
  const stepB = Math.max(1, Math.floor(anchorsB.length / 8));
  const offsets = new Set<number>();
  for (let ai = 0; ai < anchorsA.length; ai += stepA) {
    for (let bi = 0; bi < anchorsB.length; bi += stepB) {
      offsets.add(anchorsA[ai].tMs - anchorsB[bi].tMs);
    }
  }
  return [...offsets];
}

function pairsForTimeOffset(
  samplesA: FrameFingerprint[],
  samplesB: FrameFingerprint[],
  timeOffsetMs: number,
  maxDeltaMs: number,
): AlignedSamplePair[] {
  const pairs: AlignedSamplePair[] = [];
  const usedA = new Set<number>();
  for (let indexB = 0; indexB < samplesB.length; indexB++) {
    if (!samplesB[indexB].informative) {
      continue;
    }
    const indexA = nearestInformativeIndex(
      samplesA,
      samplesB[indexB].tMs + timeOffsetMs,
      maxDeltaMs,
    );
    if (indexA === null || usedA.has(indexA)) {
      continue;
    }
    usedA.add(indexA);
    pairs.push({ indexA, indexB });
  }
  return pairs;
}

export function alignAndScore(
  samplesA: FrameFingerprint[],
  samplesB: FrameFingerprint[],
  bucketA: RatioBucket,
  bucketB: RatioBucket,
): AlignmentResult {
  if (samplesA.length === 0 || samplesB.length === 0) {
    return emptyAlignment();
  }

  // Informative-only minOverlap — SAMPLE_COUNT includes flat pads trims drop.
  const informativeA = samplesA.reduce(
    (count, sample) => count + (sample.informative ? 1 : 0),
    0,
  );
  const informativeB = samplesB.reduce(
    (count, sample) => count + (sample.informative ? 1 : 0),
    0,
  );
  const minOverlap = Math.max(
    MATCH_GATES.minDistinctMatches,
    Math.ceil(0.5 * Math.min(informativeA, informativeB)),
  );

  let best: AlignmentCandidate = {
    visualScore: 0,
    matchedOverlapSamples: 0,
    overlapSamples: 0,
    bestOffset: 0,
    alignedPairs: [],
    maxFrameScore: 0,
  };

  // 1) Classic sample-index sliding window (equal-rate subsequences / pads).
  for (
    let offset = -(samplesB.length - 1);
    offset < samplesA.length;
    offset++
  ) {
    const pairs = alignedInformativePairs(samplesA, samplesB, offset);
    const candidate = scoreAlignmentCandidate(
      samplesA,
      samplesB,
      bucketA,
      bucketB,
      pairs,
      offset,
      minOverlap,
    );
    if (candidate && isBetterAlignment(candidate, best)) {
      best = candidate;
    }
  }

  // 2) tMs-anchored alignment for re-sampled trims / unequal durations.
  const maxDeltaMs =
    0.75 * Math.max(medianSampleStepMs(samplesA), medianSampleStepMs(samplesB));
  for (const timeOffsetMs of candidateTimeOffsetsMs(samplesA, samplesB)) {
    const pairs = pairsForTimeOffset(
      samplesA,
      samplesB,
      timeOffsetMs,
      maxDeltaMs,
    );
    const bestOffset = pairs.length > 0 ? pairs[0].indexA - pairs[0].indexB : 0;
    const candidate = scoreAlignmentCandidate(
      samplesA,
      samplesB,
      bucketA,
      bucketB,
      pairs,
      bestOffset,
      minOverlap,
    );
    if (candidate && isBetterAlignment(candidate, best)) {
      best = candidate;
    }
  }

  const coverage =
    best.overlapSamples === 0
      ? 0
      : best.matchedOverlapSamples / best.overlapSamples;

  const gateFailures: GateFailureReason[] = [];
  if (coverage < MATCH_GATES.overlapCoverageThreshold) {
    gateFailures.push("coverage");
  }
  if (best.matchedOverlapSamples < MATCH_GATES.minDistinctMatches) {
    gateFailures.push("minDistinctMatches");
  }
  if (best.visualScore + Number.EPSILON < MATCH_GATES.minVisualScore) {
    gateFailures.push("minVisualScore");
  }

  return {
    visualScore: best.visualScore,
    visualHardGatesPass: gateFailures.length === 0,
    matchedOverlapSamples: best.matchedOverlapSamples,
    overlapSamples: best.overlapSamples,
    bestOffset: best.bestOffset,
    alignedPairs: best.alignedPairs,
    maxFrameScore: best.maxFrameScore,
    gateFailures,
  };
}
