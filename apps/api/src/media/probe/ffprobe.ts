import {
  InfraError,
  TerminalMediaError,
  normalizeRotationDegrees,
} from "@framekin/matching";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { resolveFfmpegPath, resolveFfprobePath } from "./binary-path";

const execFileAsync = promisify(execFile);

const FFPROBE_TIMEOUT_MS = 60_000;
const FFMPEG_FRAME_TIMEOUT_MS = 180_000;
export const MAX_VIDEO_DIMENSION = 8192;
export const MAX_VIDEO_PIXELS = 33_000_000;

export type FfprobeResult = {
  width: number;
  height: number;
  rotation: number;
  sarNum: number;
  sarDen: number;
  durationMs: number;
  metadata: Array<{ key: string; value: string }>;
};

const METADATA_ALLOWLIST = new Set([
  "creation_time",
  "artist",
  "title",
  "encoder",
  "comment",
]);

type FfprobeJson = {
  streams?: Array<{
    codec_type?: string;
    width?: number;
    height?: number;
    duration?: string;
    tags?: Record<string, string>;
    side_data_list?: Array<{ rotation?: number }>;
    sample_aspect_ratio?: string;
  }>;
  format?: { duration?: string; tags?: Record<string, string> };
};

function isFfprobeJson(value: unknown): value is FfprobeJson {
  return typeof value === "object" && value !== null;
}

function isInfraExecError(error: unknown): boolean {
  if (error instanceof TerminalMediaError || error instanceof InfraError) {
    return error instanceof InfraError;
  }
  if (error instanceof SyntaxError) {
    return false;
  }
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = error.code;
    if (code === "ENOENT" || code === "EACCES" || code === "EPERM") {
      return true;
    }
    if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      return true;
    }
  }
  if (isTimeoutError(error)) {
    return true;
  }
  return false;
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("killed" in error)) {
    return false;
  }
  return error.killed === true;
}

export function assertVideoDimensions(width: number, height: number): void {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new TerminalMediaError("Invalid video dimensions");
  }
  if (width > MAX_VIDEO_DIMENSION || height > MAX_VIDEO_DIMENSION) {
    throw new TerminalMediaError("Video dimensions exceed limit");
  }
  const pixels = width * height;
  if (!Number.isFinite(pixels) || pixels > MAX_VIDEO_PIXELS) {
    throw new TerminalMediaError("Video pixel count exceeds limit");
  }
}

function mediaToolFailureMessage(error: unknown, tool: string): string {
  if (isTimeoutError(error)) {
    return `${tool} timed out`;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return `${tool} failed`;
}

export async function runFfprobe(filePath: string): Promise<FfprobeResult> {
  try {
    const { stdout } = await execFileAsync(
      resolveFfprobePath(),
      [
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_streams",
        "-show_format",
        filePath,
      ],
      { timeout: FFPROBE_TIMEOUT_MS },
    );

    const parsed: unknown = JSON.parse(stdout);
    if (!isFfprobeJson(parsed)) {
      throw new TerminalMediaError("Invalid ffprobe output");
    }

    const videoStream = parsed.streams?.find(
      (stream) => stream.codec_type === "video",
    );
    if (!videoStream?.width || !videoStream.height) {
      throw new TerminalMediaError("No video stream found");
    }

    assertVideoDimensions(videoStream.width, videoStream.height);

    const rawRotation =
      videoStream.side_data_list?.find((item) => item.rotation !== undefined)
        ?.rotation ?? 0;
    const rotation = normalizeRotationDegrees(
      typeof rawRotation === "number" ? rawRotation : Number(rawRotation),
    );

    const [sarNum, sarDen] = (videoStream.sample_aspect_ratio ?? "1:1")
      .split(":")
      .map((part) => Number.parseInt(part, 10));

    const durationSeconds = Number.parseFloat(
      videoStream.duration ?? parsed.format?.duration ?? "0",
    );
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new TerminalMediaError("Zero-duration or empty media");
    }

    const metadata: Array<{ key: string; value: string }> = [];
    const tagSources = [videoStream.tags, parsed.format?.tags];
    for (const tags of tagSources) {
      if (!tags) continue;
      for (const [key, value] of Object.entries(tags)) {
        const normalizedKey = key.toLowerCase();
        if (METADATA_ALLOWLIST.has(normalizedKey)) {
          metadata.push({ key: normalizedKey, value });
        }
      }
    }

    return {
      width: videoStream.width,
      height: videoStream.height,
      rotation,
      sarNum: Number.isFinite(sarNum) ? sarNum : 1,
      sarDen: Number.isFinite(sarDen) && sarDen !== 0 ? sarDen : 1,
      durationMs: Math.round(durationSeconds * 1000),
      metadata,
    };
  } catch (error) {
    if (error instanceof TerminalMediaError) {
      throw error;
    }
    if (error instanceof InfraError) {
      throw error;
    }
    if (isInfraExecError(error)) {
      throw new InfraError(mediaToolFailureMessage(error, "ffprobe"), {
        cause: error,
      });
    }
    throw new TerminalMediaError(mediaToolFailureMessage(error, "ffprobe"));
  }
}

export async function extractFrame(
  filePath: string,
  timestampMs: number,
  outputPath: string,
): Promise<void> {
  try {
    const seconds = Math.max(0, timestampMs / 1000).toFixed(3);
    await execFileAsync(
      resolveFfmpegPath(),
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-threads",
        "1",
        "-ss",
        seconds,
        "-i",
        filePath,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        "-y",
        outputPath,
      ],
      { timeout: FFMPEG_FRAME_TIMEOUT_MS },
    );
  } catch (error) {
    if (error instanceof InfraError) {
      throw error;
    }
    if (isInfraExecError(error)) {
      throw new InfraError(mediaToolFailureMessage(error, "ffmpeg"), {
        cause: error,
      });
    }
    throw new TerminalMediaError(mediaToolFailureMessage(error, "ffmpeg"));
  }
}

export async function getMediaBinaryVersions(): Promise<{
  ffmpeg: string;
  ffprobe: string;
}> {
  const [ffmpegResult, ffprobeResult] = await Promise.all([
    execFileAsync(resolveFfmpegPath(), ["-version"], { timeout: 10_000 }),
    execFileAsync(resolveFfprobePath(), ["-version"], { timeout: 10_000 }),
  ]);
  return {
    ffmpeg: ffmpegResult.stdout.split("\n")[0]?.trim() ?? "unknown",
    ffprobe: ffprobeResult.stdout.split("\n")[0]?.trim() ?? "unknown",
  };
}
