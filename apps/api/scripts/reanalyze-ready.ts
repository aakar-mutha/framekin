/**
 * Queue re-hash for ready videos on a prior fingerprint version, then a full rematch.
 * Requires API + worker running so queued AnalysisRuns are claimed.
 *
 * Usage (from repo root):
 *   pnpm reanalyze:ready
 */
import { FINGERPRINT_VERSION, generateRunId } from "@framekin/matching";
import { getPrisma } from "@framekin/shared/db";

async function main(): Promise<void> {
  const prisma = getPrisma();
  const stale = await prisma.video.findMany({
    where: {
      status: "ready",
      OR: [
        { fingerprintVersion: null },
        { fingerprintVersion: { not: FINGERPRINT_VERSION } },
      ],
    },
    select: { id: true },
    orderBy: { id: "asc" },
  });

  if (stale.length > 0) {
    const analyzeRunId = generateRunId();
    const now = new Date();
    await prisma.analysisRun.create({
      data: {
        id: analyzeRunId,
        status: "processing",
        kind: "analyze",
        startedAt: now,
        attemptCount: 0,
      },
    });
    const staleIds = stale.map((row: { id: string }) => row.id);
    await prisma.video.updateMany({
      where: { id: { in: staleIds } },
      data: { uploadRunId: analyzeRunId, status: "processing" },
    });
    console.log(
      `Queued ${stale.length} ready video(s) for re-analyze (run ${analyzeRunId}).`,
    );
  } else {
    console.log(
      `No ready videos need re-hash (all at ${FINGERPRINT_VERSION}).`,
    );
  }

  const rematchRunId = generateRunId();
  await prisma.analysisRun.create({
    data: {
      id: rematchRunId,
      status: "processing",
      kind: "rematch",
      startedAt: new Date(),
      attemptCount: 0,
    },
  });
  console.log(`Queued full rematch (run ${rematchRunId}).`);
  console.log(
    "Requires API + worker running — poll GET /debug/status or /groups.",
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
