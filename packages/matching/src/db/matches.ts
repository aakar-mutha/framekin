import type { CreativeGroupsResponse, GroupVideo, MatchEdge } from "../groups";
import type { MatchItem } from "../shared/types";
import type { VideoRow } from "./video-row";

import { getPrisma } from "@framekin/shared/db";

import {
  buildCreativeGroups,
  listNonReadyVideos,
  toCreativeGroupsResponse,
} from "../groups";
import { orderPairIds } from "../ingest/ids";
import {
  FINGERPRINT_VERSION,
  SAMPLE_COUNT,
  parseRatioBucket,
  parseVideoStatus,
} from "../shared/types";
import { parseFingerprint, toVideoRow } from "./video-row";

type ReadyVideoRecord = {
  fingerprint: unknown;
  frames: Array<{ sampleIndex: number }>;
};

function isReadyForMatching(video: ReadyVideoRecord): boolean {
  const samples = parseFingerprint(video.fingerprint);
  if (!samples || samples.length < SAMPLE_COUNT) {
    return false;
  }
  if (video.frames.length < SAMPLE_COUNT) {
    return false;
  }
  const indexes = new Set(video.frames.map((frame) => frame.sampleIndex));
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    if (!indexes.has(i)) {
      return false;
    }
  }
  return true;
}

const readyVideoInclude = {
  frames: { select: { sampleIndex: true } },
} as const;

const matchEdgeSelect = {
  videoAId: true,
  videoBId: true,
  visualScore: true,
  confidence: true,
  matched: true,
} as const;

async function getVideoById(videoId: string): Promise<VideoRow | null> {
  const prisma = getPrisma();
  const video = await prisma.video.findUnique({ where: { id: videoId } });
  return video ? toVideoRow(video) : null;
}

export async function getReadyVideosForMatching(): Promise<VideoRow[]> {
  const prisma = getPrisma();
  const videos = await prisma.video.findMany({
    where: {
      status: "ready",
      fingerprintVersion: FINGERPRINT_VERSION,
    },
    include: readyVideoInclude,
  });

  return videos.filter(isReadyForMatching).map((video) => toVideoRow(video));
}

export async function getReadyVideosByIds(
  videoIds: string[],
): Promise<VideoRow[]> {
  if (videoIds.length === 0) {
    return [];
  }
  const prisma = getPrisma();
  const videos = await prisma.video.findMany({
    where: {
      id: { in: videoIds },
      status: "ready",
      fingerprintVersion: FINGERPRINT_VERSION,
    },
    include: readyVideoInclude,
  });

  return videos.filter(isReadyForMatching).map((video) => toVideoRow(video));
}

export async function getMatchesForVideo(
  videoId: string,
): Promise<MatchItem[] | null> {
  const video = await getVideoById(videoId);
  if (!video) {
    return null;
  }

  if (
    video.status !== "ready" ||
    !video.ratioBucket ||
    video.ratioBucket === "Other"
  ) {
    return [];
  }

  const prisma = getPrisma();
  const matches = await prisma.videoMatch.findMany({
    where: {
      matched: true,
      fingerprintVersion: FINGERPRINT_VERSION,
      OR: [{ videoAId: videoId }, { videoBId: videoId }],
    },
    include: {
      videoA: {
        select: { id: true, filename: true, ratioBucket: true, status: true },
      },
      videoB: {
        select: { id: true, filename: true, ratioBucket: true, status: true },
      },
    },
  });

  return matches
    .map((match) => {
      const other = match.videoAId === videoId ? match.videoB : match.videoA;
      return {
        video_id: other.id,
        filename: other.filename,
        confidence: Number(match.confidence),
        ratio_bucket: other.ratioBucket,
        status: other.status,
      };
    })
    .filter(
      (row) =>
        row.status === "ready" &&
        row.ratio_bucket &&
        row.ratio_bucket !== video.ratioBucket &&
        row.ratio_bucket !== "Other",
    )
    .map(({ video_id, filename, confidence }) => ({
      video_id,
      filename,
      confidence,
    }))
    .toSorted((a, b) => b.confidence - a.confidence);
}

/** Current-fingerprint match edges for grouping / leader election. */
export async function listMatchedEdges(
  options: {
    matchedOnly?: boolean;
    /** When set, only edges that touch any of these video ids. */
    videoIds?: string[];
  } = {},
): Promise<MatchEdge[]> {
  if (options.videoIds && options.videoIds.length === 0) {
    return [];
  }
  const prisma = getPrisma();
  const edges = await prisma.videoMatch.findMany({
    where: {
      fingerprintVersion: FINGERPRINT_VERSION,
      ...(options.matchedOnly ? { matched: true } : {}),
      ...(options.videoIds
        ? {
            OR: [
              { videoAId: { in: options.videoIds } },
              { videoBId: { in: options.videoIds } },
            ],
          }
        : {}),
    },
    select: matchEdgeSelect,
  });

  return edges.map(toMatchEdge);
}

/**
 * Expand the matched-edge connected component around seeds.
 * Loads all current matched edges once, then BFS in memory.
 */
export async function expandConnectedMatchGraph(
  seedVideoIds: string[],
): Promise<{ videoIds: string[]; matchedEdges: MatchEdge[] }> {
  if (seedVideoIds.length === 0) {
    return { videoIds: [], matchedEdges: [] };
  }

  const allMatched = await listMatchedEdges({ matchedOnly: true });
  const adjacency = new Map<string, MatchEdge[]>();
  for (const edge of allMatched) {
    for (const id of [edge.videoAId, edge.videoBId]) {
      const list = adjacency.get(id) ?? [];
      list.push(edge);
      adjacency.set(id, list);
    }
  }

  const allIds = new Set(seedVideoIds);
  const edgeByKey = new Map<string, MatchEdge>();
  let frontier = [...seedVideoIds];

  while (frontier.length > 0) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const edge of adjacency.get(id) ?? []) {
        edgeByKey.set(matchEdgeKey(edge), edge);
        for (const neighbor of [edge.videoAId, edge.videoBId]) {
          if (!allIds.has(neighbor)) {
            allIds.add(neighbor);
            next.push(neighbor);
          }
        }
      }
    }
    frontier = next;
  }

  return { videoIds: [...allIds], matchedEdges: [...edgeByKey.values()] };
}

export type MatchEdgeWrite = {
  videoAId: string;
  videoBId: string;
  fingerprintVersion: string;
  visualScore: number;
  confidence: number | null;
};

function matchEdgeKey(edge: MatchEdge): string {
  return `${edge.videoAId}:${edge.videoBId}`;
}

function toMatchEdge(edge: {
  videoAId: string;
  videoBId: string;
  visualScore: unknown;
  confidence: unknown;
  matched: boolean;
}): MatchEdge {
  return {
    videoAId: edge.videoAId,
    videoBId: edge.videoBId,
    visualScore: Number(edge.visualScore),
    confidence: Number(edge.confidence),
    matched: edge.matched,
  };
}

/** UI-oriented creative groups + non-ready shelf. Per-video `/match` stays unchanged. */
export async function listCreativeGroups(): Promise<CreativeGroupsResponse> {
  const prisma = getPrisma();
  const [videos, matchEdges, processingRuns] = await Promise.all([
    prisma.video.findMany({
      where: {
        status: { not: "deleting" },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        filename: true,
        ratioBucket: true,
        status: true,
        width: true,
        height: true,
        aspectRatio: true,
        error: true,
      },
    }),
    listMatchedEdges(),
    prisma.analysisRun.count({ where: { status: "processing" } }),
  ]);

  const groupVideos: GroupVideo[] = videos.map((video) => ({
    id: video.id,
    filename: video.filename,
    ratioBucket: parseRatioBucket(video.ratioBucket) ?? "Other",
    status: parseVideoStatus(video.status),
    width: video.width ?? 0,
    height: video.height ?? 0,
    aspectRatio: video.aspectRatio ?? "0:0",
    error: video.error,
  }));

  return toCreativeGroupsResponse({
    groups: buildCreativeGroups(groupVideos, matchEdges),
    shelf: listNonReadyVideos(groupVideos),
    fingerprintVersion: FINGERPRINT_VERSION,
    matchingInProgress: processingRuns > 0,
  });
}

export async function listMatchBandHits(
  bandKeys: string[],
): Promise<Array<{ videoId: string; bandKey: string }>> {
  if (bandKeys.length === 0) {
    return [];
  }
  const prisma = getPrisma();
  return prisma.matchBand.findMany({
    where: { bandKey: { in: bandKeys } },
    select: { videoId: true, bandKey: true },
  });
}

export async function listFrameLocations(
  videoIds: string[],
): Promise<
  Array<{ videoId: string; sampleIndex: number; blobPathname: string }>
> {
  if (videoIds.length === 0) {
    return [];
  }
  const prisma = getPrisma();
  return prisma.videoFrame.findMany({
    where: { videoId: { in: videoIds } },
    orderBy: [{ videoId: "asc" }, { sampleIndex: "asc" }],
    select: { videoId: true, sampleIndex: true, blobPathname: true },
  });
}

export async function upsertMatchEdge(input: MatchEdgeWrite): Promise<void> {
  await upsertMatchEdges([input]);
}

export async function upsertMatchEdges(
  inputs: MatchEdgeWrite[],
): Promise<void> {
  if (inputs.length === 0) {
    return;
  }
  const prisma = getPrisma();
  await prisma.$transaction(
    inputs.map((input) => {
      const [videoAId, videoBId] = orderPairIds(input.videoAId, input.videoBId);
      return prisma.videoMatch.upsert({
        where: {
          videoAId_videoBId_fingerprintVersion: {
            videoAId,
            videoBId,
            fingerprintVersion: input.fingerprintVersion,
          },
        },
        create: {
          videoAId,
          videoBId,
          fingerprintVersion: input.fingerprintVersion,
          visualScore: input.visualScore,
          confidence: input.confidence ?? 0,
          matched: input.confidence !== null,
        },
        update: {
          visualScore: input.visualScore,
          confidence: input.confidence ?? 0,
          matched: input.confidence !== null,
        },
      });
    }),
  );
}

/**
 * After a dense full-library rematch, drop current-version edges that were
 * not rewritten so omitted/stale positives cannot keep forming groups.
 */
export async function reconcileMatchEdgesForVersion(input: {
  fingerprintVersion: string;
  keptPairs: Array<{ videoAId: string; videoBId: string }>;
}): Promise<number> {
  const prisma = getPrisma();
  const ordered = input.keptPairs.map((pair) =>
    orderPairIds(pair.videoAId, pair.videoBId),
  );

  if (ordered.length === 0) {
    const cleared = await prisma.videoMatch.deleteMany({
      where: { fingerprintVersion: input.fingerprintVersion },
    });
    return cleared.count;
  }

  const aIds = ordered.map(([videoAId]) => videoAId);
  const bIds = ordered.map(([, videoBId]) => videoBId);
  const removed = await prisma.$executeRawUnsafe(
    `DELETE FROM video_matches AS vm
     WHERE vm.fingerprint_version = $1
       AND NOT EXISTS (
         SELECT 1
         FROM unnest($2::text[], $3::text[]) AS k(video_a_id, video_b_id)
         WHERE k.video_a_id = vm.video_a_id AND k.video_b_id = vm.video_b_id
       )`,
    input.fingerprintVersion,
    aIds,
    bIds,
  );
  return removed;
}
