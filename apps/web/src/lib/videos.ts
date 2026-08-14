import type { VideoApiItem } from "./api";
import type {
  CreativeGroup,
  CreativeGroupsResponse,
  GroupVideo,
  RatioBucket,
  VideoStatus,
} from "./matching-types";

import { parseRatioBucket, parseVideoStatus } from "./matching-types";
import { videoThumbnailUrl } from "./urls";

export type VideoItem = GroupVideo;

export type ViewMode = "groups" | "library" | "queue";

export function toGroupVideo(video: VideoApiItem): GroupVideo {
  return {
    video_id: video.video_id,
    filename: video.filename,
    ratio_bucket: parseRatioBucket(video.ratio_bucket) ?? "Other",
    status: parseVideoStatus(video.status),
    width: video.width,
    height: video.height,
    aspect_ratio: video.aspect_ratio,
    error: video.error,
  };
}

export function partitionVideos(videos: GroupVideo[]): {
  processing: GroupVideo[];
  ready: GroupVideo[];
  excluded: GroupVideo[];
} {
  return {
    processing: videos.filter((v) => v.status === "processing"),
    ready: videos.filter((v) => v.status === "ready"),
    excluded: videos.filter(
      (v) => v.status !== "processing" && v.status !== "ready",
    ),
  };
}

export function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function statusBadgeVariant(
  status: VideoStatus,
): "secondary" | "outline" | "destructive" | "default" {
  switch (status) {
    case "ready":
      return "secondary";
    case "processing":
      return "outline";
    case "other":
      return "outline";
    case "deleting":
      return "outline";
    case "failed":
      return "destructive";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export type WorkSummary = {
  analyzing: number;
  matching: boolean;
};

export function summarizeWork(payload: CreativeGroupsResponse): WorkSummary {
  const { processing } = partitionShelf(payload.shelf);
  return {
    analyzing: processing.length,
    matching: payload.matching_in_progress,
  };
}

export function hasActiveWork(payload: CreativeGroupsResponse): boolean {
  return summarizeWork(payload).analyzing > 0 || payload.matching_in_progress;
}

export function videoShowsMatching(
  video: Pick<GroupVideo, "status" | "ratio_bucket">,
  matchingInProgress: boolean,
): boolean {
  return (
    matchingInProgress &&
    video.status === "ready" &&
    video.ratio_bucket !== "Other"
  );
}

export function groupShowsMatchingBadge(
  group: Pick<CreativeGroup, "members">,
  matchingInProgress: boolean,
): boolean {
  return matchingInProgress && group.members.length === 1;
}

export function readyThumbnailUrl(
  video: Pick<GroupVideo, "video_id" | "status">,
): string | null {
  return video.status === "ready" ? videoThumbnailUrl(video.video_id) : null;
}

export function statusLabel(status: VideoStatus, matching: boolean): string {
  switch (status) {
    case "processing":
      return "Analyzing";
    case "ready":
      return matching ? "Matching" : "Ready";
    case "other":
      return "Excluded";
    case "failed":
      return "Failed";
    case "deleting":
      return "Deleting";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export function formatVideoDimensions(video: GroupVideo): string {
  if (!video.width || !video.height) {
    return "—";
  }
  return `${video.width}×${video.height}`;
}

/** Ratio label before geometry is known during analyze. */
export function ratioBucketLabel(video: GroupVideo): string {
  if (
    video.status === "processing" &&
    video.ratio_bucket === "Other" &&
    !video.width &&
    !video.height
  ) {
    return "pending";
  }
  return video.ratio_bucket;
}

export function queueEmptyCopy(options: {
  uploading: boolean;
  matchingInProgress: boolean;
  excludedCount: number;
}): { title: string; description: string } {
  const { uploading, matchingInProgress, excludedCount } = options;

  if (uploading) {
    return {
      title: "Receiving files…",
      description:
        "Videos will appear here once the server starts analyzing them.",
    };
  }

  if (matchingInProgress) {
    return {
      title: "Matching in progress",
      description:
        "Analyzed videos are in Groups. Matches update automatically.",
    };
  }

  if (excludedCount > 0) {
    return {
      title: "Nothing in progress",
      description:
        "Active work is done. Non-canonical ratios are listed below.",
    };
  }

  return {
    title: "Nothing in progress",
    description: "All uploads are ready or already in groups.",
  };
}

export function partitionShelf(shelf: GroupVideo[]): {
  processing: GroupVideo[];
  excluded: GroupVideo[];
} {
  return {
    processing: shelf.filter((v) => v.status === "processing"),
    excluded: shelf.filter((v) => v.status !== "processing"),
  };
}

export function collectAllVideos(
  payload: CreativeGroupsResponse,
): GroupVideo[] {
  const seen = new Set<string>();
  const videos: GroupVideo[] = [];

  function add(video: GroupVideo) {
    if (seen.has(video.video_id)) return;
    seen.add(video.video_id);
    videos.push(video);
  }

  for (const group of payload.groups) {
    for (const member of group.members) {
      add(member);
    }
  }
  for (const video of payload.shelf) {
    add(video);
  }

  return videos;
}

export function ratioAspectClass(bucket: RatioBucket): string {
  switch (bucket) {
    case "9:16":
      return "aspect-[9/16]";
    case "1:1":
      return "aspect-square";
    case "4:5":
      return "aspect-[4/5]";
    case "16:9":
      return "aspect-video";
    case "Other":
      return "aspect-[3/4]";
    default: {
      const _exhaustive: never = bucket;
      return _exhaustive;
    }
  }
}

export function ratioAccentClass(bucket: RatioBucket): string {
  switch (bucket) {
    case "9:16":
      return "from-violet-500/20 to-violet-600/5 ring-violet-500/25";
    case "1:1":
      return "from-sky-500/20 to-sky-600/5 ring-sky-500/25";
    case "4:5":
      return "from-amber-500/20 to-amber-600/5 ring-amber-500/25";
    case "16:9":
      return "from-emerald-500/20 to-emerald-600/5 ring-emerald-500/25";
    case "Other":
      return "from-zinc-500/20 to-zinc-600/5 ring-zinc-500/25";
    default: {
      const _exhaustive: never = bucket;
      return _exhaustive;
    }
  }
}

export function groupTitle(group: CreativeGroup): string {
  if (group.members.length > 1) {
    return group.members[0]?.filename ?? "Creative group";
  }
  return group.members[0]?.filename ?? "Untitled";
}

export function groupSubtitle(group: CreativeGroup): string {
  if (group.members.length > 1) {
    return `${group.members.length} aspect-ratio variants`;
  }
  return "No cross-bucket match yet";
}
