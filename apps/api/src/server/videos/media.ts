import type { Readable } from "node:stream";

import { SAMPLE_COUNT } from "@framekin/matching";
import { getObject, VIDEO_CONTENT_TYPE } from "@framekin/shared/r2";

import { getVideoFrames } from "../../media";
import { getVideoById } from "./queries";
import { validateByteRangeHeader } from "./range-header";
import { validateThumbnailSampleIndex } from "./sample-index";

export type MediaStream = {
  body: Readable;
  contentType: string;
  contentLength?: number;
  acceptRanges?: boolean;
  contentRange?: string;
  status?: 200 | 206;
};

export type PlaybackStream = MediaStream & {
  acceptRanges: true;
  status: 200 | 206;
};

const FRAME_CACHE_TTL_MS = 60_000;
const FRAME_CACHE_MAX_ENTRIES = 256;
const frameCache = new Map<
  string,
  { fetchedAt: number; frames: Awaited<ReturnType<typeof getVideoFrames>> }
>();

function pruneFrameCache(now: number): void {
  for (const [key, entry] of frameCache) {
    if (now - entry.fetchedAt >= FRAME_CACHE_TTL_MS) {
      frameCache.delete(key);
    }
  }
  while (frameCache.size > FRAME_CACHE_MAX_ENTRIES) {
    const oldest = frameCache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    frameCache.delete(oldest);
  }
}

async function getCachedVideoFrames(videoId: string) {
  const now = Date.now();
  pruneFrameCache(now);

  const cached = frameCache.get(videoId);
  if (cached && now - cached.fetchedAt < FRAME_CACHE_TTL_MS) {
    return cached.frames;
  }

  const frames = await getVideoFrames(videoId);
  frameCache.set(videoId, { fetchedAt: now, frames });
  return frames;
}

async function resolveThumbnailFrame(
  videoId: string,
  sampleIndex?: number,
): Promise<{ sampleIndex: number; blobPathname: string } | null> {
  const frames = await getCachedVideoFrames(videoId);
  if (frames.length === 0) {
    return null;
  }

  if (sampleIndex !== undefined) {
    validateThumbnailSampleIndex(sampleIndex);
    const frame = frames.find((f) => f.sampleIndex === sampleIndex);
    return frame ?? null;
  }

  const index =
    frames[Math.floor(frames.length / 2)]?.sampleIndex ??
    Math.floor(SAMPLE_COUNT / 2);
  const frame = frames.find((f) => f.sampleIndex === index) ?? frames.at(0);
  return frame ?? null;
}

export async function streamVideoThumbnail(
  videoId: string,
  sampleIndex?: number,
): Promise<MediaStream | null> {
  if (sampleIndex !== undefined) {
    validateThumbnailSampleIndex(sampleIndex);
  }

  const video = await getVideoById(videoId);
  if (!video || video.status === "failed" || video.status === "deleting") {
    return null;
  }

  const frame = await resolveThumbnailFrame(videoId, sampleIndex);
  if (!frame) {
    return null;
  }

  const object = await getObject(frame.blobPathname);
  if (!object) {
    return null;
  }
  return {
    body: object.body,
    contentType: "image/jpeg",
    contentLength: object.contentLength,
  };
}

export async function streamVideoPlayback(
  videoId: string,
  rangeHeader?: string | null,
): Promise<PlaybackStream | null> {
  const validatedRange = validateByteRangeHeader(rangeHeader);

  const video = await getVideoById(videoId);
  if (
    !video?.blobPathname ||
    video.status === "failed" ||
    video.status === "deleting"
  ) {
    return null;
  }

  const object = await getObject(video.blobPathname, { range: validatedRange });
  if (!object) {
    return null;
  }

  return {
    body: object.body,
    contentType: VIDEO_CONTENT_TYPE,
    contentLength: object.contentLength,
    acceptRanges: true,
    status: object.contentRange ? 206 : 200,
    contentRange: object.contentRange,
  };
}
