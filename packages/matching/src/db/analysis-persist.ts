import type { AnalyzeVideoResult, FrameFingerprint } from "../shared/types";

import { getPrisma, nullableJson } from "@framekin/shared/db";
import { randomUUID } from "node:crypto";

import { matchBandRowsFromSamples } from "../fingerprint/bands";
import { FINGERPRINT_VERSION } from "../shared/types";

type DbClient = ReturnType<typeof getPrisma>;
type DbTx = Parameters<Parameters<DbClient["$transaction"]>[0]>[0];

/**
 * Replace LSH band rows for a video from fingerprint samples.
 * Shared by persistAnalysisResult and band-rebuild scripts.
 */
export async function replaceMatchBands(
  videoId: string,
  samples: FrameFingerprint[] | null | undefined,
  db: DbClient | DbTx = getPrisma(),
): Promise<number> {
  await db.matchBand.deleteMany({ where: { videoId } });
  if (!samples?.length) {
    return 0;
  }
  const rows = matchBandRowsFromSamples(samples);
  if (rows.length === 0) {
    return 0;
  }
  await db.matchBand.createMany({
    data: rows.map((row) => ({
      id: randomUUID(),
      videoId,
      bandKey: row.bandKey,
      sampleIndex: row.sampleIndex,
    })),
  });
  return rows.length;
}

/**
 * Atomically persist analysis geometry, fingerprint, frames, bands, and metadata.
 * Skips when the video is mid-deletion.
 */
export async function persistAnalysisResult(
  videoId: string,
  result: AnalyzeVideoResult,
): Promise<void> {
  const prisma = getPrisma();

  await prisma.$transaction(async (tx) => {
    const updated = await tx.video.updateMany({
      where: { id: videoId, status: { not: "deleting" } },
      data: {
        width: result.width ?? null,
        height: result.height ?? null,
        rotation: result.rotation ?? null,
        sarNum: result.sar?.numerator ?? null,
        sarDen: result.sar?.denominator ?? null,
        displayAspectRatio: result.displayAspectRatio ?? null,
        aspectRatio: result.aspectRatioLabel ?? null,
        ratioBucket: result.ratioBucket ?? null,
        durationMs: result.durationMs ?? null,
        status: result.status,
        fingerprint: nullableJson(result.samples ?? null),
        fingerprintVersion: result.samples ? FINGERPRINT_VERSION : null,
        analysisVersion: "v1",
        analyzedAt: new Date(),
        error: result.error ?? null,
      },
    });
    if (updated.count !== 1) {
      return;
    }

    await tx.videoMatch.deleteMany({
      where: {
        fingerprintVersion: FINGERPRINT_VERSION,
        OR: [{ videoAId: videoId }, { videoBId: videoId }],
      },
    });

    await tx.videoFrame.deleteMany({ where: { videoId } });
    if (result.frames?.length) {
      await tx.videoFrame.createMany({
        data: result.frames.map((frame) => ({
          id: randomUUID(),
          videoId,
          sampleIndex: frame.sampleIndex,
          tMs: frame.tMs,
          blobPathname: frame.blobPathname,
        })),
      });
    }

    await replaceMatchBands(videoId, result.samples, tx);

    if (result.metadata?.length) {
      for (const item of result.metadata) {
        await tx.videoMetadata.upsert({
          where: {
            videoId_key: {
              videoId,
              key: item.key,
            },
          },
          create: {
            id: randomUUID(),
            videoId,
            key: item.key,
            value: item.value,
          },
          update: {
            value: item.value,
          },
        });
      }
    }
  });
}

export async function invalidateMatchEdgesForVideo(
  videoId: string,
): Promise<void> {
  const prisma = getPrisma();
  await prisma.videoMatch.deleteMany({
    where: {
      fingerprintVersion: FINGERPRINT_VERSION,
      OR: [{ videoAId: videoId }, { videoBId: videoId }],
    },
  });
}
