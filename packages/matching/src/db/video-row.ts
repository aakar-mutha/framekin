import type {
  DualHash,
  FrameFingerprint,
  RatioBucket,
  VideoListItem,
  VideoStatus,
} from "../shared/types";
import type { PrismaClient } from "@framekin/shared/db";

import { parseRatioBucket, parseVideoStatus } from "../shared/types";

type VideoModel = Awaited<
  ReturnType<PrismaClient["video"]["findUniqueOrThrow"]>
>;

/** Domain video row — camelCase, aligned with Prisma field names. */
export type VideoRow = {
  id: string;
  uploadRunId: string | null;
  filename: string;
  contentHash: string;
  blobPathname: string;
  blobUrl: string | null;
  width: number | null;
  height: number | null;
  rotation: number | null;
  sarNum: number | null;
  sarDen: number | null;
  displayAspectRatio: string | null;
  aspectRatio: string | null;
  ratioBucket: RatioBucket | null;
  durationMs: number | null;
  status: VideoStatus;
  fingerprint: FrameFingerprint[] | null;
  fingerprintVersion: string | null;
  analysisVersion: string | null;
  analyzedAt: string | null;
  error: string | null;
};

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === "object" && value !== null;
}

function isDualHash(value: unknown): value is DualHash {
  if (!isRecord(value)) {
    return false;
  }
  return typeof value.dct === "string" && typeof value.whash === "string";
}

function isFrameFingerprint(value: unknown): value is FrameFingerprint {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.tMs === "number" &&
    typeof value.informative === "boolean" &&
    isDualHash(value.fullFrame) &&
    isDualHash(value.centerCrop) &&
    isDualHash(value.middleBand) &&
    Array.isArray(value.regions) &&
    Array.isArray(value.verticalStrips)
  );
}

export function parseFingerprint(json: unknown): FrameFingerprint[] | null {
  if (json == null) {
    return null;
  }
  if (!Array.isArray(json)) {
    return null;
  }
  if (!json.every(isFrameFingerprint)) {
    return null;
  }
  return json;
}

/** Domain `VideoRow` → REST snake_case `VideoListItem`. */
export function toVideoListItem(video: VideoRow): VideoListItem {
  return {
    video_id: video.id,
    width: video.width,
    height: video.height,
    aspect_ratio: video.aspectRatio,
    ratio_bucket: video.ratioBucket,
    filename: video.filename,
    status: video.status,
    error: video.error,
  };
}

export function toVideoRow(video: VideoModel): VideoRow {
  return {
    id: video.id,
    uploadRunId: video.uploadRunId,
    filename: video.filename,
    contentHash: video.contentHash,
    blobPathname: video.blobPathname,
    blobUrl: video.blobUrl,
    width: video.width,
    height: video.height,
    rotation: video.rotation,
    sarNum: video.sarNum,
    sarDen: video.sarDen,
    displayAspectRatio: video.displayAspectRatio?.toString() ?? null,
    aspectRatio: video.aspectRatio,
    ratioBucket: parseRatioBucket(video.ratioBucket),
    durationMs: video.durationMs,
    status: parseVideoStatus(video.status),
    fingerprint: parseFingerprint(video.fingerprint),
    fingerprintVersion: video.fingerprintVersion,
    analysisVersion: video.analysisVersion,
    analyzedAt: video.analyzedAt?.toISOString() ?? null,
    error: video.error,
  };
}
