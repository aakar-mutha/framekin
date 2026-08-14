import type { RatioBucket, VideoListItem, VideoRow } from "@framekin/matching";

import {
  FINGERPRINT_VERSION,
  parseRatioBucket,
  parseVideoStatus,
  toVideoRow,
} from "@framekin/matching";
import { getPrisma } from "@framekin/shared/db";

export async function claimVideoInsert(input: {
  id: string;
  uploadRunId: string;
  filename: string;
  contentHash: string;
  blobPathname: string;
  blobUrl?: string;
}): Promise<{ inserted: boolean; existingId?: string }> {
  const prisma = getPrisma();

  const existing = await prisma.video.findUnique({
    where: { contentHash: input.contentHash },
    select: { id: true },
  });
  if (existing) {
    return { inserted: false, existingId: existing.id };
  }

  try {
    await prisma.video.create({
      data: {
        id: input.id,
        uploadRunId: input.uploadRunId,
        filename: input.filename,
        contentHash: input.contentHash,
        blobPathname: input.blobPathname,
        blobUrl: input.blobUrl ?? null,
        status: "processing",
      },
    });
    return { inserted: true };
  } catch (error) {
    const isUniqueConflict =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002";
    if (!isUniqueConflict) {
      throw error;
    }
    const raced = await prisma.video.findUnique({
      where: { contentHash: input.contentHash },
      select: { id: true },
    });
    return {
      inserted: false,
      existingId: raced?.id,
    };
  }
}

export async function getVideoById(videoId: string): Promise<VideoRow | null> {
  const prisma = getPrisma();
  const video = await prisma.video.findUnique({ where: { id: videoId } });
  return video ? toVideoRow(video) : null;
}

export async function persistProbeGeometry(
  videoId: string,
  probe: {
    width: number;
    height: number;
    rotation: number;
    sarNum: number;
    sarDen: number;
    displayAspectRatio: number;
    aspectRatio: string;
    ratioBucket: RatioBucket;
    durationMs: number;
    status: "ready" | "other" | "processing";
  },
): Promise<void> {
  const prisma = getPrisma();
  await prisma.video.update({
    where: { id: videoId },
    data: {
      width: probe.width,
      height: probe.height,
      rotation: probe.rotation,
      sarNum: probe.sarNum,
      sarDen: probe.sarDen,
      displayAspectRatio: probe.displayAspectRatio,
      aspectRatio: probe.aspectRatio,
      ratioBucket: probe.ratioBucket,
      durationMs: probe.durationMs,
      status: probe.status,
    },
  });
}

export async function listVideos(options?: {
  ratioBucket?: Exclude<RatioBucket, "Other">;
}): Promise<VideoListItem[]> {
  const prisma = getPrisma();
  const videos = await prisma.video.findMany({
    where: {
      ...(options?.ratioBucket ? { ratioBucket: options.ratioBucket } : {}),
      status: { not: "deleting" },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      width: true,
      height: true,
      aspectRatio: true,
      ratioBucket: true,
      filename: true,
      status: true,
      error: true,
    },
  });

  return videos.map((video) => ({
    video_id: video.id,
    width: video.width,
    height: video.height,
    aspect_ratio: video.aspectRatio,
    ratio_bucket: parseRatioBucket(video.ratioBucket),
    filename: video.filename,
    status: parseVideoStatus(video.status),
    error: video.error,
  }));
}

export async function deleteVideo(
  videoId: string,
): Promise<{ video: VideoRow; framePathnames: string[] } | null> {
  const prisma = getPrisma();
  const existing = await prisma.video.findUnique({
    where: { id: videoId },
    include: {
      frames: { select: { blobPathname: true } },
    },
  });
  if (!existing) {
    return null;
  }

  await prisma.video.update({
    where: { id: videoId },
    data: {
      status: "deleting",
      error: null,
    },
  });

  return {
    video: toVideoRow(existing),
    framePathnames: existing.frames.map((f) => f.blobPathname),
  };
}

export async function purgeDeletedVideo(videoId: string): Promise<boolean> {
  const prisma = getPrisma();
  try {
    await prisma.video.delete({ where: { id: videoId } });
    return true;
  } catch {
    return false;
  }
}

export async function updateVideoBlobLocation(
  videoId: string,
  blobPathname: string,
  blobUrl: string,
): Promise<void> {
  const prisma = getPrisma();
  await prisma.video.update({
    where: { id: videoId },
    data: { blobPathname, blobUrl },
  });
}

export async function markVideoFailed(
  videoId: string,
  error: string,
): Promise<void> {
  const prisma = getPrisma();
  await prisma.$transaction(async (tx) => {
    const updated = await tx.video.updateMany({
      where: { id: videoId, status: { not: "deleting" } },
      data: {
        status: "failed",
        error,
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
    await tx.matchBand.deleteMany({ where: { videoId } });
    await tx.videoFrame.deleteMany({ where: { videoId } });
  });
}

export async function listStuckDeletingVideos(
  staleBefore: Date,
  limit = 20,
): Promise<
  Array<{ id: string; blobPathname: string; framePathnames: string[] }>
> {
  const prisma = getPrisma();
  const videos = await prisma.video.findMany({
    where: {
      status: "deleting",
      updatedAt: { lt: staleBefore },
    },
    take: Math.max(1, limit),
    include: {
      frames: { select: { blobPathname: true } },
    },
  });
  return videos.map((video) => ({
    id: video.id,
    blobPathname: video.blobPathname,
    framePathnames: video.frames.map((f) => f.blobPathname),
  }));
}
