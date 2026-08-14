import type { VideoRow } from "../db/video-row";
import type { MatchEdge } from "../groups";
import type { GateFailureReason } from "../score/align";
import type { RatioBucket, VideoStatus } from "../shared/types";

export type ComputeMatchesOptions = {
  videoIds?: string[];
  full?: boolean;
  dense?: boolean;
  pairConcurrency?: number;
  onProgress?: () => Promise<void> | void;
};

export type MatchPipelineStats = {
  libraryReady: number;
  seedIds: number;
  bandKeys: number;
  candidatePairs: number;
  skippedNonLeader: number;
  fallbackPairs: number;
  leaderGroups: number;
  leaders: number;
  matched: number;
  rejectedPrefilter: number;
  rejectedEmbed: number;
  rejectedGates: number;
  gateFailCoverage: number;
  gateFailMinDistinct: number;
  gateFailMinVisual: number;
  rejectedSsim: number;
  skippedIneligibleSameBucket: number;
  skippedIncompleteFrames: number;
  truncatedHotBuckets: number;
  truncatedCandidatePairs: boolean;
};

export type CandidateMeta = {
  id: string;
  status: VideoStatus;
  ratioBucket: RatioBucket | null;
};

export type PairOutcome =
  | { kind: "skipped" }
  | { kind: "incomplete_frames" }
  | {
      kind: "matched";
      confidence: number;
      visualScore: number;
      pairLabel: string;
      meanSsim: number | null;
    }
  | {
      kind: "rejected";
      reason: "prefilter" | "embed" | "gates" | "ssim";
      visualScore: number;
      gateFailures?: GateFailureReason[];
    };

export type BandHit = { videoId: string; bandKey: string };

export type MatchScope = {
  videos: VideoRow[];
  isFullLibrary: boolean;
  seedIds: string[];
  bandHits: BandHit[] | null;
  matchedEdges: MatchEdge[] | null;
};

export const MATCH_PAIR_CONCURRENCY = 1;
export const MAX_VIDEOS_PER_BAND = 64;
export const MAX_CANDIDATE_PAIRS = 5_000;
export const MAX_FRAME_CACHE_VIDEOS = 48;

export function emptyMatchStats(
  libraryReady: number,
  seedIds: number,
): MatchPipelineStats {
  return {
    libraryReady,
    seedIds,
    bandKeys: 0,
    candidatePairs: 0,
    skippedNonLeader: 0,
    fallbackPairs: 0,
    leaderGroups: 0,
    leaders: 0,
    matched: 0,
    rejectedPrefilter: 0,
    rejectedEmbed: 0,
    rejectedGates: 0,
    gateFailCoverage: 0,
    gateFailMinDistinct: 0,
    gateFailMinVisual: 0,
    rejectedSsim: 0,
    skippedIneligibleSameBucket: 0,
    skippedIncompleteFrames: 0,
    truncatedHotBuckets: 0,
    truncatedCandidatePairs: false,
  };
}

export function foldPairOutcome(
  stats: MatchPipelineStats,
  outcome: PairOutcome,
): void {
  switch (outcome.kind) {
    case "matched":
      stats.matched += 1;
      break;
    case "skipped":
      break;
    case "incomplete_frames":
      stats.skippedIncompleteFrames += 1;
      break;
    case "rejected":
      switch (outcome.reason) {
        case "prefilter":
          stats.rejectedPrefilter += 1;
          break;
        case "embed":
          stats.rejectedEmbed += 1;
          break;
        case "gates":
          stats.rejectedGates += 1;
          if (outcome.gateFailures?.includes("coverage")) {
            stats.gateFailCoverage += 1;
          }
          if (outcome.gateFailures?.includes("minDistinctMatches")) {
            stats.gateFailMinDistinct += 1;
          }
          if (outcome.gateFailures?.includes("minVisualScore")) {
            stats.gateFailMinVisual += 1;
          }
          break;
        case "ssim":
          stats.rejectedSsim += 1;
          break;
        default: {
          const exhaustive: never = outcome.reason;
          throw new Error(
            `Unhandled pair rejection: ${JSON.stringify(exhaustive)}`,
          );
        }
      }
      break;
    default: {
      const exhaustive: never = outcome;
      throw new Error(`Unhandled pair outcome: ${JSON.stringify(exhaustive)}`);
    }
  }
}
