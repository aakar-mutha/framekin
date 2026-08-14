/** API contract types shared with the matching service — web-local, no server deps. */

export type RatioBucket = "9:16" | "1:1" | "4:5" | "16:9" | "Other";

export type VideoStatus =
  | "processing"
  | "ready"
  | "other"
  | "failed"
  | "deleting";

export function parseRatioBucket(value: string | null): RatioBucket | null {
  switch (value) {
    case null:
      return null;
    case "9:16":
      return "9:16";
    case "1:1":
      return "1:1";
    case "4:5":
      return "4:5";
    case "16:9":
      return "16:9";
    case "Other":
      return "Other";
    default:
      return null;
  }
}

export function parseVideoStatus(value: string): VideoStatus {
  switch (value) {
    case "processing":
      return "processing";
    case "ready":
      return "ready";
    case "other":
      return "other";
    case "failed":
      return "failed";
    case "deleting":
      return "deleting";
    default:
      return "failed";
  }
}

export type GroupVideo = {
  video_id: string;
  filename: string;
  ratio_bucket: RatioBucket;
  status: VideoStatus;
  width: number;
  height: number;
  aspect_ratio: string;
  error: string | null;
};

export type GroupMember = GroupVideo & {
  confidence: number | null;
};

export type PotentialSimilar = {
  video_id: string;
  filename: string;
  ratio_bucket: RatioBucket;
  status: VideoStatus;
  visual_score: number;
  related_video_id: string;
  related_filename: string;
};

export type CreativeGroup = {
  group_id: string;
  members: GroupMember[];
  group_confidence: number | null;
  buckets: RatioBucket[];
  potentially_similar: PotentialSimilar[];
};

export type CreativeGroupsResponse = {
  groups: CreativeGroup[];
  shelf: GroupVideo[];
  fingerprint_version: string;
  matching_in_progress: boolean;
};

export type MatchItem = {
  video_id: string;
  filename: string;
  confidence: number;
};
