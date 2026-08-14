import type { VideoRow } from "../db/video-row";
import type { GroupLeaderElection, MatchEdge } from "../groups";
import type {
  CandidateMeta,
  ComputeMatchesOptions,
  MatchPipelineStats,
} from "./types";

import { getPgPool } from "@framekin/shared/db";

import { resolveBandCandidatePairs } from "../candidates/band-pairs";
import { reconcileMatchEdgesForVersion } from "../db/matches";
import { electGroupLeaders, selectPairsForScoring } from "../groups";
import { log } from "../logging";
import { loadMatchedEdgesForScope, loadMatchScope } from "../scope/load";
import { scoreAndPersistPairChunk } from "../score/evaluate";
import { FINGERPRINT_VERSION } from "../shared/types";
import {
  emptyMatchStats,
  foldPairOutcome,
  MATCH_PAIR_CONCURRENCY,
  MAX_FRAME_CACHE_VIDEOS,
} from "./types";

export type { ComputeMatchesOptions, MatchPipelineStats } from "./types";
export { MATCH_PAIR_CONCURRENCY } from "./types";

const MATCH_ADVISORY_LOCK_KEY = 4_821_937_001;

const EMPTY_ELECTION: GroupLeaderElection = {
  leaders: new Set(),
  multiMemberIds: new Set(),
  groupCount: 0,
  leaderCount: 0,
};

function applyLeaderCollapse(input: {
  pairs: Array<[CandidateMeta, CandidateMeta]>;
  videos: VideoRow[];
  matchedEdges: MatchEdge[];
  dense: boolean;
  seedIds?: ReadonlySet<string>;
}): {
  pairs: Array<[CandidateMeta, CandidateMeta]>;
  skippedNonLeader: number;
  fallbackPairs: number;
  election: GroupLeaderElection;
} {
  if (input.dense) {
    return {
      pairs: input.pairs,
      skippedNonLeader: 0,
      fallbackPairs: 0,
      election: EMPTY_ELECTION,
    };
  }

  const election = electGroupLeaders(
    input.videos.map((video) => ({
      id: video.id,
      ratioBucket: video.ratioBucket ?? "Other",
      status: video.status,
    })),
    input.matchedEdges,
  );
  const filtered = selectPairsForScoring(input.pairs, election, {
    seedIds: input.seedIds,
    mode: "leader",
  });
  return {
    pairs: filtered.pairs,
    skippedNonLeader: filtered.skippedNonLeader,
    fallbackPairs: filtered.fallbackPairs,
    election,
  };
}

/** Session advisory lock on a dedicated pool client (not Prisma's pooled queries). */
async function withMatchLock<T>(fn: () => Promise<T>): Promise<T> {
  const client = await getPgPool().connect();
  try {
    const tried = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock($1) AS locked",
      [MATCH_ADVISORY_LOCK_KEY],
    );
    if (!tried.rows[0]?.locked) {
      await client.query("SELECT pg_advisory_lock($1)", [
        MATCH_ADVISORY_LOCK_KEY,
      ]);
    }
    try {
      return await fn();
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [
        MATCH_ADVISORY_LOCK_KEY,
      ]);
    }
  } finally {
    client.release();
  }
}

export async function computeAndPersistMatches(
  options: ComputeMatchesOptions = {},
): Promise<MatchPipelineStats> {
  return withMatchLock(() => computeAndPersistMatchesLocked(options));
}

async function computeAndPersistMatchesLocked(
  options: ComputeMatchesOptions,
): Promise<MatchPipelineStats> {
  const scope = await loadMatchScope(options);
  const { videos, isFullLibrary } = scope;
  const byId = new Map(videos.map((video) => [video.id, video]));

  const stats = emptyMatchStats(
    videos.length,
    options.videoIds?.length ?? videos.length,
  );

  const dense = Boolean(options.dense);
  const bucketCounts: Record<string, number> = {};
  for (const video of videos) {
    const key = video.ratioBucket ?? "null";
    bucketCounts[key] = (bucketCounts[key] ?? 0) + 1;
  }

  log("match", "library", {
    ready: videos.length,
    fingerprintVersion: FINGERPRINT_VERSION,
    buckets: bucketCounts,
    seedVideoIds: options.videoIds ?? null,
    full: isFullLibrary,
    dense,
  });

  const [resolved, matchedEdges] = await Promise.all([
    resolveBandCandidatePairs(videos, options, scope.bandHits),
    loadMatchedEdgesForScope(scope, dense),
  ]);

  stats.bandKeys = resolved.bandKeys;
  stats.skippedIneligibleSameBucket = resolved.skippedIneligibleSameBucket;
  stats.truncatedHotBuckets = resolved.truncatedHotBuckets;
  stats.truncatedCandidatePairs = resolved.truncatedCandidatePairs;

  const scoredPairs = applyLeaderCollapse({
    pairs: resolved.pairs,
    videos,
    matchedEdges,
    dense,
    seedIds:
      !isFullLibrary && options.videoIds && options.videoIds.length > 0
        ? new Set(resolved.seedIds)
        : undefined,
  });
  stats.skippedNonLeader = scoredPairs.skippedNonLeader;
  stats.fallbackPairs = scoredPairs.fallbackPairs;
  stats.candidatePairs = scoredPairs.pairs.length;
  stats.leaderGroups = scoredPairs.election.groupCount;
  stats.leaders = scoredPairs.election.leaderCount;

  log("match", "candidates", {
    bandKeys: stats.bandKeys,
    pairsBeforeLeaders: resolved.pairs.length,
    pairs: stats.candidatePairs,
    skippedNonLeader: stats.skippedNonLeader,
    fallbackPairs: stats.fallbackPairs,
    leaderGroups: stats.leaderGroups,
    leaders: stats.leaders,
    truncatedHotBuckets: stats.truncatedHotBuckets,
    truncatedCandidatePairs: stats.truncatedCandidatePairs,
    skippedSameBucket: stats.skippedIneligibleSameBucket,
    dense,
    note:
      stats.candidatePairs === 0
        ? "Need ready videos in ≥2 different ratio buckets that share LSH bands"
        : undefined,
  });

  if (scoredPairs.pairs.length > 0) {
    log("match", "pair list", {
      pairs: scoredPairs.pairs.map(([a, b]) => {
        const va = byId.get(a.id);
        const vb = byId.get(b.id);
        return `${va?.filename ?? a.id}(${a.ratioBucket}) × ${vb?.filename ?? b.id}(${b.ratioBucket})`;
      }),
    });
  }

  const pairConcurrency = Math.max(
    1,
    options.pairConcurrency ?? MATCH_PAIR_CONCURRENCY,
  );
  const chunkSize = Math.max(1, Math.floor(MAX_FRAME_CACHE_VIDEOS / 2));
  const writtenPairs: Array<{ videoAId: string; videoBId: string }> = [];

  for (let offset = 0; offset < scoredPairs.pairs.length; offset += chunkSize) {
    const chunk = scoredPairs.pairs.slice(offset, offset + chunkSize);
    await options.onProgress?.();

    log("match", "score canonical pairs chunk", {
      offset,
      pairs: chunk.length,
      pairConcurrency,
      frameCacheVideos: new Set(
        chunk.flatMap(([left, right]) => [left.id, right.id]),
      ).size,
    });

    const { outcomes, edgeWrites } = await scoreAndPersistPairChunk({
      chunk,
      byId,
      pairConcurrency,
    });
    for (const outcome of outcomes) {
      foldPairOutcome(stats, outcome);
    }
    for (const write of edgeWrites) {
      writtenPairs.push({
        videoAId: write.videoAId,
        videoBId: write.videoBId,
      });
    }
  }
  await options.onProgress?.();

  if (dense && isFullLibrary) {
    const removed = await reconcileMatchEdgesForVersion({
      fingerprintVersion: FINGERPRINT_VERSION,
      keptPairs: writtenPairs,
    });
    log("match", "reconciled stale edges", {
      removed,
      kept: writtenPairs.length,
    });
  }

  log("match", "summary", { ...stats });
  return stats;
}
