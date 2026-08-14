import { getPrisma } from "@framekin/shared/db";

export async function getVideoFrames(
  videoId: string,
): Promise<Array<{ sampleIndex: number; tMs: number; blobPathname: string }>> {
  const prisma = getPrisma();
  const frames = await prisma.videoFrame.findMany({
    where: { videoId },
    orderBy: { sampleIndex: "asc" },
    select: {
      sampleIndex: true,
      tMs: true,
      blobPathname: true,
    },
  });
  return frames;
}
