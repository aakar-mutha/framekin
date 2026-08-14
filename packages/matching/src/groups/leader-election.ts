import type { RatioBucket } from "../shared/types";
import type { GroupLeaderElection, LeaderVideo, MatchEdge } from "./types";

import { buildMatchedClusters, memberEdgeStats } from "./clustering";
import { DERIVED_LEADER_BUCKETS, SOURCE_LEADER_BUCKETS } from "./types";

function betterLeaderCandidate(
  a: { id: string; confidence: number },
  b: { id: string; confidence: number },
): boolean {
  if (a.confidence !== b.confidence) {
    return a.confidence > b.confidence;
  }
  return a.id < b.id;
}

/** Prefer best 16:9/9:16 per component; else best 1:1/4:5. */
export function electGroupLeaders(
  videos: LeaderVideo[],
  edges: MatchEdge[],
): GroupLeaderElection {
  const { byId, clusters, matchedEdges } = buildMatchedClusters(videos, edges);
  const leaders = new Set<string>();
  const multiMemberIds = new Set<string>();
  let groupCount = 0;

  for (const memberIds of clusters) {
    if (memberIds.length < 2) {
      continue;
    }
    groupCount += 1;
    const memberIdSet = new Set(memberIds);
    for (const id of memberIds) {
      multiMemberIds.add(id);
    }

    const { maxByMember } = memberEdgeStats(memberIdSet, matchedEdges);
    const bestBySourceBucket = new Map<
      RatioBucket,
      { id: string; confidence: number }
    >();
    let bestDerived: { id: string; confidence: number } | null = null;

    for (const id of memberIds) {
      const video = byId.get(id);
      if (!video) {
        continue;
      }
      const candidate = { id, confidence: maxByMember.get(id) ?? 0 };
      if (SOURCE_LEADER_BUCKETS.has(video.ratioBucket)) {
        const prev = bestBySourceBucket.get(video.ratioBucket);
        if (!prev || betterLeaderCandidate(candidate, prev)) {
          bestBySourceBucket.set(video.ratioBucket, candidate);
        }
        continue;
      }
      if (DERIVED_LEADER_BUCKETS.has(video.ratioBucket)) {
        if (!bestDerived || betterLeaderCandidate(candidate, bestDerived)) {
          bestDerived = candidate;
        }
      }
    }

    if (bestBySourceBucket.size > 0) {
      for (const chosen of bestBySourceBucket.values()) {
        leaders.add(chosen.id);
      }
    } else if (bestDerived) {
      leaders.add(bestDerived.id);
    }
  }

  return {
    leaders,
    multiMemberIds,
    groupCount,
    leaderCount: leaders.size,
  };
}

function partitionLeaderPairs<T extends { id: string }>(
  pairs: Array<[T, T]>,
  election: GroupLeaderElection,
  seedIds?: ReadonlySet<string>,
): {
  kept: Array<[T, T]>;
  skipped: Array<[T, T]>;
  skippedNonLeader: number;
} {
  const kept: Array<[T, T]> = [];
  const skipped: Array<[T, T]> = [];
  let skippedNonLeader = 0;

  for (const pair of pairs) {
    const [left, right] = pair;
    if (seedIds?.has(left.id) && seedIds.has(right.id)) {
      kept.push(pair);
      continue;
    }
    const leftNonLeader =
      election.multiMemberIds.has(left.id) && !election.leaders.has(left.id);
    const rightNonLeader =
      election.multiMemberIds.has(right.id) && !election.leaders.has(right.id);
    if (leftNonLeader || rightNonLeader) {
      skippedNonLeader += 1;
      skipped.push(pair);
      continue;
    }
    kept.push(pair);
  }

  return { kept, skipped, skippedNonLeader };
}

/**
 * Leader-collapse scoring policy: filter to leaders, then restore one fallback
 * pair for any seed that would otherwise have zero candidates.
 */
export function selectPairsForScoring<T extends { id: string }>(
  pairs: Array<[T, T]>,
  election: GroupLeaderElection,
  options: {
    seedIds?: ReadonlySet<string>;
    mode?: "leader" | "dense";
  } = {},
): {
  pairs: Array<[T, T]>;
  skippedNonLeader: number;
  fallbackPairs: number;
} {
  if (options.mode === "dense" || election.multiMemberIds.size === 0) {
    return { pairs, skippedNonLeader: 0, fallbackPairs: 0 };
  }

  const seedIds = options.seedIds;
  const { kept, skipped, skippedNonLeader } = partitionLeaderPairs(
    pairs,
    election,
    seedIds,
  );

  if (!seedIds || seedIds.size === 0 || skipped.length === 0) {
    return { pairs: kept, skippedNonLeader, fallbackPairs: 0 };
  }

  const seedsWithKept = new Set<string>();
  for (const [left, right] of kept) {
    if (seedIds.has(left.id)) seedsWithKept.add(left.id);
    if (seedIds.has(right.id)) seedsWithKept.add(right.id);
  }

  const fallbackKeys = new Set(
    kept.map(([a, b]) => [a.id, b.id].toSorted().join(":")),
  );
  let fallbackPairs = 0;
  for (const seedId of seedIds) {
    if (seedsWithKept.has(seedId)) {
      continue;
    }
    const fallback = skipped.find(
      ([left, right]) => left.id === seedId || right.id === seedId,
    );
    if (!fallback) {
      continue;
    }
    const key = [fallback[0].id, fallback[1].id].toSorted().join(":");
    if (fallbackKeys.has(key)) {
      continue;
    }
    fallbackKeys.add(key);
    kept.push(fallback);
    fallbackPairs += 1;
  }

  return { pairs: kept, skippedNonLeader, fallbackPairs };
}
