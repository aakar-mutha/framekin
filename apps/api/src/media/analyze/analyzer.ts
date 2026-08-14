import type {
  AnalyzeVideoInput,
  AnalyzeVideoResult,
  FrameFingerprint,
  KnownVideoGeometry,
} from "@framekin/matching";

import { classifyVideoGeometry } from "@framekin/matching";
import { InfraError, TerminalMediaError } from "@framekin/matching";
import { isFrameInformative } from "@framekin/matching";
import { computeMultiCropHashes } from "@framekin/matching";
import { frameBlobPath } from "@framekin/matching";
import {
  mapWithConcurrency,
  R2_FRAME_DOWNLOAD_CONCURRENCY,
} from "@framekin/matching";
import { getObject, getObjectBytes, putObject } from "@framekin/shared/r2";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

import { logger } from "../logging";
import { extractFrame, runFfprobe } from "../probe/ffprobe";
import { sampleTimestamps } from "../samples/samples";

const FRAME_EXTRACTION_CONCURRENCY = 4;

function mediaLog(message: string, data?: Record<string, unknown>): void {
  logger.info(data ?? {}, message);
}

export interface MediaAnalyzer {
  analyze(input: AnalyzeVideoInput): Promise<AnalyzeVideoResult>;
}

type SampleFrame = {
  sampleIndex: number;
  tMs: number;
  blobPathname: string;
  buffer: Buffer;
};

type Geometry = ReturnType<typeof classifyVideoGeometry>;

export class LocalMediaAnalyzer implements MediaAnalyzer {
  async analyze(input: AnalyzeVideoInput): Promise<AnalyzeVideoResult> {
    const tempDir = await mkdtemp(join(tmpdir(), "framekin-analyze-"));
    const localPath = join(tempDir, "video.mp4");
    const t0 = Date.now();

    mediaLog("begin", {
      videoId: input.videoId,
      blobPathname: input.blobPathname,
      sampleCount: input.sampleCount,
      fingerprintVersion: input.fingerprintVersion,
      hasKnownGeometry: Boolean(input.knownGeometry),
      existingFrameRows: input.existingFrames?.length ?? 0,
    });

    try {
      mediaLog("try reuse existing sample JPEGs from R2", {
        videoId: input.videoId,
      });
      const reusable = await tryLoadExistingFrames(input);
      if (reusable) {
        mediaLog("reused existing frames", {
          videoId: input.videoId,
          frames: reusable.length,
        });
      } else {
        mediaLog("no reusable frames — will download + extract", {
          videoId: input.videoId,
        });
      }

      const knownGeometry = input.knownGeometry;
      let probe;
      if (reusable && knownGeometry) {
        mediaLog("using known geometry (skip download+ffprobe)", {
          videoId: input.videoId,
          width: knownGeometry.width,
          height: knownGeometry.height,
          durationMs: knownGeometry.durationMs,
        });
        probe = knownGeometry;
      } else {
        probe = await downloadAndProbe(
          localPath,
          input.blobPathname,
          input.videoId,
        );
      }

      const geometry = classifyVideoGeometry(probe);
      mediaLog("geometry classified", {
        videoId: input.videoId,
        status: geometry.status,
        bucket: geometry.ratioBucket,
        aspect: geometry.aspectRatio,
        displayAspectRatio: geometry.displayAspectRatio,
        width: probe.width,
        height: probe.height,
        rotation: probe.rotation,
        durationMs: probe.durationMs,
      });

      if (geometry.status === "other") {
        mediaLog("classified as Other — skip fingerprinting", {
          videoId: input.videoId,
        });
        return buildOtherResult(input.videoId, probe, geometry);
      }

      const frames =
        reusable ?? (await extractAllFrames(input, localPath, tempDir, probe));

      mediaLog("hashing sample frames", {
        videoId: input.videoId,
        frames: frames.length,
      });
      const samples = await hashFrames(frames);
      const informative = samples.filter((s) => s.informative).length;
      mediaLog("fingerprints ready", {
        videoId: input.videoId,
        samples: samples.length,
        informative,
        ms: Date.now() - t0,
      });

      return buildReadyResult(input.videoId, probe, geometry, samples, frames);
    } catch (error) {
      if (error instanceof TerminalMediaError) {
        mediaLog("terminal media error", {
          videoId: input.videoId,
          error: error.message,
        });
        return {
          videoId: input.videoId,
          status: "failed",
          error: error.message,
        };
      }
      if (error instanceof InfraError) {
        throw error;
      }
      throw new InfraError(
        error instanceof Error ? error.message : "analysis failed",
        { cause: error },
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }
}

async function downloadAndProbe(
  localPath: string,
  blobPathname: string,
  videoId: string,
): Promise<KnownVideoGeometry> {
  const t0 = Date.now();
  mediaLog("download from R2", { videoId, blobPathname });
  const object = await getObject(blobPathname);
  if (!object) {
    throw new InfraError(`Failed to download object: ${blobPathname}`);
  }
  await pipeline(object.body, createWriteStream(localPath));
  mediaLog("download complete — running ffprobe", {
    videoId,
    ms: Date.now() - t0,
  });
  const probe = await runFfprobe(localPath);
  mediaLog("ffprobe done", {
    videoId,
    width: probe.width,
    height: probe.height,
    durationMs: probe.durationMs,
    rotation: probe.rotation,
    ms: Date.now() - t0,
  });
  return probe;
}

/** Sample the video with ffmpeg and upload each JPEG to R2. */
async function extractAllFrames(
  input: AnalyzeVideoInput,
  localPath: string,
  tempDir: string,
  probe: KnownVideoGeometry,
): Promise<SampleFrame[]> {
  const timestamps = sampleTimestamps(probe.durationMs, input.sampleCount);
  mediaLog("extract frames with ffmpeg", {
    videoId: input.videoId,
    count: timestamps.length,
    timestampsMs: timestamps,
  });
  return mapWithConcurrency(
    timestamps,
    FRAME_EXTRACTION_CONCURRENCY,
    async (tMs, index) => {
      const framePath = join(tempDir, `frame-${index}.jpg`);
      await extractFrame(localPath, tMs, framePath);
      const buffer = await readFile(framePath);
      const blobPathname = frameBlobPath(input.contentHash, index);
      await putObject(blobPathname, buffer, "image/jpeg");
      return { sampleIndex: index, tMs, blobPathname, buffer };
    },
  );
}

async function hashFrames(frames: SampleFrame[]): Promise<FrameFingerprint[]> {
  return mapWithConcurrency(
    frames,
    FRAME_EXTRACTION_CONCURRENCY,
    async (frame) => {
      const [hashes, informative] = await Promise.all([
        computeMultiCropHashes(frame.buffer),
        isFrameInformative(frame.buffer),
      ]);
      return { tMs: frame.tMs, informative, ...hashes };
    },
  );
}

function geometryFields(probe: KnownVideoGeometry, geometry: Geometry) {
  return {
    width: probe.width,
    height: probe.height,
    rotation: probe.rotation,
    sar: { numerator: probe.sarNum, denominator: probe.sarDen },
    displayAspectRatio: geometry.displayAspectRatio,
    aspectRatioLabel: geometry.aspectRatio,
    ratioBucket: geometry.ratioBucket,
    durationMs: probe.durationMs,
    metadata: probe.metadata,
  };
}

function buildOtherResult(
  videoId: string,
  probe: KnownVideoGeometry,
  geometry: Geometry,
): AnalyzeVideoResult {
  return {
    videoId,
    status: "other",
    ...geometryFields(probe, geometry),
  };
}

function buildReadyResult(
  videoId: string,
  probe: KnownVideoGeometry,
  geometry: Geometry,
  samples: FrameFingerprint[],
  frames: SampleFrame[],
): AnalyzeVideoResult {
  return {
    videoId,
    status: "ready",
    ...geometryFields(probe, geometry),
    samples,
    frames: frames.map(({ sampleIndex, tMs, blobPathname }) => ({
      sampleIndex,
      tMs,
      blobPathname,
    })),
  };
}

/**
 * Load previously stored sample JPEGs when all expected keys exist in R2.
 * Returns null if any frame is missing — caller falls back to extract.
 */
async function tryLoadExistingFrames(
  input: AnalyzeVideoInput,
): Promise<SampleFrame[] | null> {
  const existing = input.existingFrames;
  if (!existing || existing.length !== input.sampleCount) {
    return null;
  }
  const sorted = existing.toSorted((a, b) => a.sampleIndex - b.sampleIndex);
  for (let i = 0; i < input.sampleCount; i++) {
    if (sorted[i].sampleIndex !== i) {
      return null;
    }
  }

  const loaded = await mapWithConcurrency(
    sorted,
    R2_FRAME_DOWNLOAD_CONCURRENCY,
    async (row) => {
      const buffer = await getObjectBytes(row.blobPathname);
      if (!buffer) {
        return null;
      }
      return {
        sampleIndex: row.sampleIndex,
        tMs: row.tMs,
        blobPathname: row.blobPathname,
        buffer,
      };
    },
  );
  const frames: SampleFrame[] = [];
  for (const frame of loaded) {
    if (!frame) {
      return null;
    }
    frames.push(frame);
  }
  return frames;
}

export const mediaAnalyzer: MediaAnalyzer = new LocalMediaAnalyzer();
