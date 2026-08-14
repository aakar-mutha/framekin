export type RatioBucket = "9:16" | "1:1" | "4:5" | "16:9" | "Other";

export type DualHash = {
  dct: string;
  whash: string;
  /**
   * False when the crop lacks sufficient Sobel edge density.
   * Unsharp crops are excluded from content scoring (not averaged in).
   * Missing (legacy) treated as true until re-analysis.
   */
  sharp?: boolean;
};

export type FrameFingerprint = {
  tMs: number;
  /**
   * False when the frame is near-black / flat (low grayscale std) or the
   * center crop lacks sharp edges. Non-informative samples are skipped in
   * alignment so they cannot drive matches.
   */
  informative: boolean;
  fullFrame: DualHash;
  centerCrop: DualHash;
  /** Middle third band — strips top/bottom (or side) chrome like logos and captions. */
  middleBand: DualHash;
  regions: [DualHash, DualHash, DualHash];
  /**
   * Wide frames only: portrait-shaped vertical windows (≈4:5 width × full H)
   * swept across X. Empty on tall/square. Used for 16:9↔4:5/9:16 strip search.
   */
  verticalStrips: DualHash[];
};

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
      throw new Error(`Invalid ratio bucket: ${value}`);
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
      throw new Error(`Invalid video status: ${value}`);
  }
}

export type RatioBucketVideo = {
  status: VideoStatus;
  ratioBucket: RatioBucket | null;
};

/**
 * v11: strip/region LSH bands + tMs-aware alignment + aligned crop-embed.
 * Bump required so existing rows re-analyze and rebuild match_bands.
 */
export const FINGERPRINT_VERSION = "v11-strip-bands-tms" as const;
export const SAMPLE_COUNT = 24;
export const MULTIPART_MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MULTIPART_MAX_FILES = 25;

export type KnownVideoGeometry = {
  width: number;
  height: number;
  rotation: number;
  sarNum: number;
  sarDen: number;
  durationMs: number;
  metadata?: Array<{ key: string; value: string }>;
};

export type AnalyzeVideoInput = {
  videoId: string;
  contentHash: string;
  blobPathname: string;
  blobUrl: string;
  fingerprintVersion: typeof FINGERPRINT_VERSION;
  sampleCount: number;
  /**
   * When set (and objects exist in R2), skip ffmpeg extract and re-hash from
   * these stored sample JPEGs. Sample count / timestamps must match.
   */
  existingFrames?: Array<{
    sampleIndex: number;
    tMs: number;
    blobPathname: string;
  }>;
  /** When reusing frames, skip video download+probe and use this geometry. */
  knownGeometry?: KnownVideoGeometry;
};

export type AnalyzeVideoResult = {
  videoId: string;
  status: "ready" | "other" | "failed";
  error?: string;
  width?: number;
  height?: number;
  rotation?: number;
  sar?: { numerator: number; denominator: number };
  displayAspectRatio?: number;
  aspectRatioLabel?: string;
  ratioBucket?: RatioBucket;
  durationMs?: number;
  metadata?: Array<{ key: string; value: string }>;
  samples?: FrameFingerprint[];
  /** Sample frames uploaded (or reused) during this analyze. */
  frames?: Array<{
    sampleIndex: number;
    tMs: number;
    blobPathname: string;
  }>;
};

export type VideoListItem = {
  video_id: string;
  width: number | null;
  height: number | null;
  aspect_ratio: string | null;
  ratio_bucket: RatioBucket | null;
  filename: string;
  status: VideoStatus;
  error: string | null;
};

export type MatchItem = {
  video_id: string;
  filename: string;
  confidence: number;
};
