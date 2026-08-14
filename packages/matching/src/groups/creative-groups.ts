import type { RatioBucket } from "../shared/types";
import type {
  CreativeGroup,
  GroupMember,
  GroupVideo,
  MatchEdge,
  PotentialSimilar,
} from "./types";

import { buildMatchedClusters, memberEdgeStats } from "./clustering";
import { POTENTIAL_SIMILAR_MIN } from "./types";

/**
 * Build creative groups from matched edges (connected components).
 * High visualScore but unmatched edges attach as potentiallySimilar when the
 * other side is not already in a multi-member matched group.
 */
export function buildCreativeGroups(
  videos: GroupVideo[],
  edges: MatchEdge[],
): CreativeGroup[] {
  const { clusters, matchedEdges } = buildMatchedClusters(videos, edges);
  const byId = new Map(videos.map((v) => [v.id, v]));

  const multiMemberIds = new Set(
    clusters.filter((ids) => ids.length > 1).flatMap((ids) => ids),
  );

  const groups: CreativeGroup[] = [];

  for (const memberIds of clusters) {
    const memberIdSet = new Set(memberIds);
    const sortedIds = memberIds.toSorted();
    const groupId = `g_${sortedIds[0]}`;
    const { maxByMember, minEdge: groupConfidence } = memberEdgeStats(
      memberIdSet,
      matchedEdges,
    );

    const members: GroupMember[] = sortedIds
      .map((id) => {
        const video = byId.get(id);
        if (!video) {
          throw new Error(`group member ${id} is missing from video index`);
        }
        return {
          ...video,
          confidence:
            memberIds.length === 1 ? null : (maxByMember.get(id) ?? null),
        };
      })
      .toSorted((a, b) => {
        const bucketCmp = a.ratioBucket.localeCompare(b.ratioBucket);
        if (bucketCmp !== 0) {
          return bucketCmp;
        }
        return a.filename.localeCompare(b.filename);
      });

    const buckets = [
      ...new Set(members.map((m) => m.ratioBucket)),
    ] as RatioBucket[];

    const potentiallySimilar: PotentialSimilar[] = [];
    const seenSimilar = new Set<string>();

    for (const edge of edges) {
      if (edge.matched) {
        continue;
      }
      if (edge.visualScore + Number.EPSILON < POTENTIAL_SIMILAR_MIN) {
        continue;
      }
      const aIn = memberIdSet.has(edge.videoAId);
      const bIn = memberIdSet.has(edge.videoBId);
      if (aIn === bIn) {
        continue;
      }

      const inId = aIn ? edge.videoAId : edge.videoBId;
      const outId = aIn ? edge.videoBId : edge.videoAId;
      if (multiMemberIds.has(outId)) {
        continue;
      }
      const outVideo = byId.get(outId);
      const inVideo = byId.get(inId);
      if (!outVideo || !inVideo) {
        continue;
      }
      if (seenSimilar.has(outId)) {
        const existing = potentiallySimilar.find((s) => s.videoId === outId);
        if (existing && edge.visualScore > existing.visualScore) {
          existing.visualScore = edge.visualScore;
          existing.relatedVideoId = inVideo.id;
          existing.relatedFilename = inVideo.filename;
        }
        continue;
      }
      seenSimilar.add(outId);
      potentiallySimilar.push({
        videoId: outVideo.id,
        filename: outVideo.filename,
        ratioBucket: outVideo.ratioBucket,
        status: outVideo.status,
        visualScore: edge.visualScore,
        relatedVideoId: inVideo.id,
        relatedFilename: inVideo.filename,
      });
    }

    groups.push({
      groupId,
      members,
      groupConfidence,
      buckets,
      potentiallySimilar: potentiallySimilar.toSorted(
        (a, b) => b.visualScore - a.visualScore,
      ),
    });
  }

  return groups.toSorted((a, b) => {
    const aMulti = a.members.length > 1 ? 1 : 0;
    const bMulti = b.members.length > 1 ? 1 : 0;
    if (aMulti !== bMulti) {
      return bMulti - aMulti;
    }
    const aConf = a.groupConfidence ?? -1;
    const bConf = b.groupConfidence ?? -1;
    if (aConf !== bConf) {
      return bConf - aConf;
    }
    return b.members.length - a.members.length;
  });
}

/** Non-ready / Other-bucket videos for a separate UI shelf. */
export function listNonReadyVideos(videos: GroupVideo[]): GroupVideo[] {
  return videos
    .filter((v) => v.status !== "ready" || v.ratioBucket === "Other")
    .toSorted((a, b) => a.filename.localeCompare(b.filename));
}
