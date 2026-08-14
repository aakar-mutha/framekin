import type { RatioBucket, VideoStatus } from "../shared/types";

/** Unmatched edge still interesting enough to surface as “potentially similar”. */
export const POTENTIAL_SIMILAR_MIN = 0.65;

export const SOURCE_LEADER_BUCKETS: ReadonlySet<RatioBucket> = new Set([
  "16:9",
  "9:16",
]);

export const DERIVED_LEADER_BUCKETS: ReadonlySet<RatioBucket> = new Set([
  "1:1",
  "4:5",
]);

/** Domain leader-election input (camelCase). */
export type LeaderVideo = {
  id: string;
  ratioBucket: RatioBucket;
  status: VideoStatus;
};

export type GroupLeaderElection = {
  leaders: ReadonlySet<string>;
  multiMemberIds: ReadonlySet<string>;
  groupCount: number;
  leaderCount: number;
};

/** Domain group member video (camelCase). */
export type GroupVideo = {
  id: string;
  filename: string;
  ratioBucket: RatioBucket;
  status: VideoStatus;
  width: number;
  height: number;
  aspectRatio: string;
  error: string | null;
};

/** Domain match edge (camelCase; aligns with Prisma / MatchEdgeWrite). */
export type MatchEdge = {
  videoAId: string;
  videoBId: string;
  visualScore: number;
  confidence: number;
  matched: boolean;
};

export type GroupMember = GroupVideo & {
  /** Best matched-edge confidence to another member; null if alone in group. */
  confidence: number | null;
};

export type PotentialSimilar = {
  videoId: string;
  filename: string;
  ratioBucket: RatioBucket;
  status: VideoStatus;
  /** Raw visual score — gates did not pass; not a match confidence. */
  visualScore: number;
  relatedVideoId: string;
  relatedFilename: string;
};

export type CreativeGroup = {
  groupId: string;
  members: GroupMember[];
  /** Weakest matched edge in the group (null for singletons). */
  groupConfidence: number | null;
  buckets: RatioBucket[];
  potentiallySimilar: PotentialSimilar[];
};

/**
 * REST wire shape for `/groups` (snake_case). Domain grouping uses camelCase;
 * map once at the HTTP edge via {@link toCreativeGroupsResponse}.
 */
export type CreativeGroupsResponse = {
  groups: Array<{
    group_id: string;
    members: Array<{
      video_id: string;
      filename: string;
      ratio_bucket: RatioBucket;
      status: VideoStatus;
      width: number;
      height: number;
      aspect_ratio: string;
      error: string | null;
      confidence: number | null;
    }>;
    group_confidence: number | null;
    buckets: RatioBucket[];
    potentially_similar: Array<{
      video_id: string;
      filename: string;
      ratio_bucket: RatioBucket;
      status: VideoStatus;
      visual_score: number;
      related_video_id: string;
      related_filename: string;
    }>;
  }>;
  shelf: Array<{
    video_id: string;
    filename: string;
    ratio_bucket: RatioBucket;
    status: VideoStatus;
    width: number;
    height: number;
    aspect_ratio: string;
    error: string | null;
  }>;
  fingerprint_version: string;
  matching_in_progress: boolean;
};

export type ClusterVideo = Pick<LeaderVideo, "id" | "ratioBucket" | "status">;

function toWireGroupVideo(video: GroupVideo) {
  return {
    video_id: video.id,
    filename: video.filename,
    ratio_bucket: video.ratioBucket,
    status: video.status,
    width: video.width,
    height: video.height,
    aspect_ratio: video.aspectRatio,
    error: video.error,
  };
}

/** Domain → REST snake_case for creative groups. */
export function toCreativeGroupsResponse(input: {
  groups: CreativeGroup[];
  shelf: GroupVideo[];
  fingerprintVersion: string;
  matchingInProgress: boolean;
}): CreativeGroupsResponse {
  return {
    groups: input.groups.map((group) => ({
      group_id: group.groupId,
      members: group.members.map((member) => ({
        ...toWireGroupVideo(member),
        confidence: member.confidence,
      })),
      group_confidence: group.groupConfidence,
      buckets: group.buckets,
      potentially_similar: group.potentiallySimilar.map((row) => ({
        video_id: row.videoId,
        filename: row.filename,
        ratio_bucket: row.ratioBucket,
        status: row.status,
        visual_score: row.visualScore,
        related_video_id: row.relatedVideoId,
        related_filename: row.relatedFilename,
      })),
    })),
    shelf: input.shelf.map(toWireGroupVideo),
    fingerprint_version: input.fingerprintVersion,
    matching_in_progress: input.matchingInProgress,
  };
}
