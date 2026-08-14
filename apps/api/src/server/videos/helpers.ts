import type {
  RatioBucket,
  VideoListItem,
  VideoStatus,
} from "@framekin/matching";

export const CANONICAL_RATIOS = ["9:16", "1:1", "4:5", "16:9"] as const;
const CANONICAL_RATIO_SET = new Set<string>(CANONICAL_RATIOS);

export function isCanonicalRatio(
  value: string,
): value is Exclude<RatioBucket, "Other"> {
  return CANONICAL_RATIO_SET.has(value);
}

export function parseRatioFilter(
  value: string | null,
): { ok: true; ratio?: Exclude<RatioBucket, "Other"> } | { ok: false } {
  if (value === null) {
    return { ok: true };
  }
  if (isCanonicalRatio(value)) {
    return { ok: true, ratio: value };
  }
  return { ok: false };
}

export type VideoApiItem = {
  video_id: string;
  width: number;
  height: number;
  aspect_ratio: string;
  ratio_bucket: RatioBucket;
  filename: string;
  status: VideoStatus;
  error: string | null;
};

export type MatchApiItem = {
  video_id: string;
  filename: string;
  confidence: number;
};

export function toVideoApiItem(video: VideoListItem): VideoApiItem {
  return {
    video_id: video.video_id,
    width: video.width ?? 0,
    height: video.height ?? 0,
    aspect_ratio: video.aspect_ratio ?? "0:0",
    ratio_bucket: video.ratio_bucket ?? "Other",
    filename: video.filename,
    status: video.status,
    error: video.error,
  };
}
