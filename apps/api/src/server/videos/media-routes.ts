import type { MediaStream } from "./media";

import { isClientRequestError } from "@framekin/matching";
import { Readable } from "node:stream";

import { streamVideoPlayback, streamVideoThumbnail } from "./media";
import { parseThumbnailSampleIndex } from "./sample-index";

function mediaStreamResponse(
  stream: MediaStream,
  cacheControl: string,
  status = 200,
): Response {
  const headers: Record<string, string> = {
    "Content-Type": stream.contentType,
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
  };
  if (stream.contentLength !== undefined) {
    headers["Content-Length"] = String(stream.contentLength);
  }
  if (stream.acceptRanges) {
    headers["Accept-Ranges"] = "bytes";
  }
  if (stream.contentRange) {
    headers["Content-Range"] = stream.contentRange;
  }
  return new Response(Readable.toWeb(stream.body) as ReadableStream, {
    status,
    headers,
  });
}

export async function serveVideoThumbnail(
  videoId: string,
  sampleRaw?: string,
): Promise<Response> {
  try {
    const sampleIndex = parseThumbnailSampleIndex(sampleRaw);
    const stream = await streamVideoThumbnail(videoId, sampleIndex);
    if (!stream) {
      return Response.json({ error: "thumbnail not found" }, { status: 404 });
    }

    return mediaStreamResponse(stream, "public, max-age=300");
  } catch (error) {
    if (isClientRequestError(error)) {
      return Response.json(
        { error: error.message },
        { status: error.httpStatus },
      );
    }
    throw error;
  }
}

export async function serveVideoPlayback(
  videoId: string,
  rangeHeader?: string | null,
): Promise<Response> {
  try {
    const stream = await streamVideoPlayback(videoId, rangeHeader);
    if (!stream) {
      return Response.json({ error: "video not found" }, { status: 404 });
    }

    return mediaStreamResponse(stream, "private, max-age=300", stream.status);
  } catch (error) {
    if (isClientRequestError(error)) {
      return Response.json(
        { error: error.message },
        { status: error.httpStatus },
      );
    }
    throw error;
  }
}
