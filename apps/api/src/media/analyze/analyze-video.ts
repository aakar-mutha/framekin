import type {
  AnalyzeVideoResult,
  KnownVideoGeometry,
} from "@framekin/matching";

import { FINGERPRINT_VERSION, SAMPLE_COUNT } from "@framekin/matching";

import { getVideoFrames } from "../db/frames";
import { mediaAnalyzer } from "./analyzer";

/** Geometry as stored on a video row — any column may still be null. */
export type StoredGeometry = {
  width?: number | null;
  height?: number | null;
  rotation?: number | null;
  sarNum?: number | null;
  sarDen?: number | null;
  durationMs?: number | null;
};

export type AnalyzeStoredVideoInput = StoredGeometry & {
  videoId: string;
  contentHash: string;
  blobPathname: string;
  blobUrl: string;
};

/**
 * Analyze a video that already exists in the DB: reuse its stored sample JPEGs
 * when the count matches the current SAMPLE_COUNT, and skip the download+probe
 * entirely when the row already carries usable geometry.
 */
export async function analyzeStoredVideo(
  input: AnalyzeStoredVideoInput,
): Promise<AnalyzeVideoResult> {
  const existingFrames = await getVideoFrames(input.videoId);
  return mediaAnalyzer.analyze({
    videoId: input.videoId,
    contentHash: input.contentHash,
    blobPathname: input.blobPathname,
    blobUrl: input.blobUrl,
    fingerprintVersion: FINGERPRINT_VERSION,
    sampleCount: SAMPLE_COUNT,
    existingFrames:
      existingFrames.length === SAMPLE_COUNT ? existingFrames : undefined,
    knownGeometry: toKnownGeometry(input),
  });
}

function toKnownGeometry(row: StoredGeometry): KnownVideoGeometry | undefined {
  const { width, height, durationMs } = row;
  if (!width || !height || durationMs === null || durationMs === undefined) {
    return undefined;
  }
  return {
    width,
    height,
    durationMs,
    rotation: row.rotation ?? 0,
    // A zero/absent SAR is meaningless; square pixels are the safe default.
    sarNum: row.sarNum && row.sarNum > 0 ? row.sarNum : 1,
    sarDen: row.sarDen && row.sarDen > 0 ? row.sarDen : 1,
  };
}
