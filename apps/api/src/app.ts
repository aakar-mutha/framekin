import type { HttpBindings } from "@hono/node-server";

import {
  FINGERPRINT_VERSION,
  getMatchesForVideo,
  isClientRequestError,
  listCreativeGroups,
} from "@framekin/matching";
import { getPrisma } from "@framekin/shared/db";
import { Hono } from "hono";
import { cors } from "hono/cors";

import {
  DEBUG_ROUTES_ENABLED,
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_UPLOAD_BYTES,
} from "./config";
import { getReadiness } from "./health";
import { logger, requestLogger } from "./logging";
import {
  claimAndSchedule,
  deleteVideoWithStorage,
  ensureFlyWorkerPoolRunning,
  listVideos,
  parseRatioFilter,
  scheduleRematch,
  serveVideoPlayback,
  serveVideoThumbnail,
  toVideoApiItem,
} from "./server";
import { stageMultipart } from "./stage-multipart";

type Bindings = HttpBindings;

export function createApp() {
  const app = new Hono<{ Bindings: Bindings }>();

  app.use(
    "*",
    cors({
      origin: (origin) => origin,
      allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization"],
      exposeHeaders: ["Content-Type"],
      maxAge: 86400,
    }),
  );

  app.use("*", requestLogger);

  app.get("/health", async (c) => {
    const checks = await getReadiness();
    return c.json(checks, checks.ok ? 200 : 503);
  });

  if (DEBUG_ROUTES_ENABLED) {
    app.get("/debug/status", async (c) => {
      const prisma = getPrisma();
      const videos = await prisma.video.findMany({
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          filename: true,
          status: true,
          ratioBucket: true,
          fingerprintVersion: true,
          error: true,
        },
      });
      const matches = await prisma.videoMatch.count({
        where: { fingerprintVersion: FINGERPRINT_VERSION, matched: true },
      });
      const processingRuns = await prisma.analysisRun.count({
        where: { status: "processing" },
      });
      return c.json({
        fingerprintVersion: FINGERPRINT_VERSION,
        videos,
        matchedEdges: matches,
        processingRuns,
      });
    });

    app.post("/debug/rematch", async (c) => {
      const dense = c.req.query("dense") === "1";
      const scheduled = await scheduleRematch({ dense });
      return c.json({ ok: true, ...scheduled });
    });
  }

  app.get("/groups", async (c) => {
    const groups = await listCreativeGroups();
    return c.json(groups);
  });

  app.get("/match", async (c) => {
    const videoId = c.req.query("video_id");
    if (!videoId) {
      return c.json({ error: "video_id is required" }, 400);
    }
    const matches = await getMatchesForVideo(videoId);
    if (matches === null) {
      return c.json({ error: "not found" }, 404);
    }
    return c.json(matches);
  });

  app.get("/videos", async (c) => {
    const parsed = parseRatioFilter(c.req.query("ratio") ?? null);
    if (!parsed.ok) {
      return c.json({ error: "invalid ratio" }, 400);
    }
    const videos = await listVideos(
      parsed.ratio ? { ratioBucket: parsed.ratio } : undefined,
    );
    return c.json(videos.map(toVideoApiItem));
  });

  app.delete("/videos/:videoId", async (c) => {
    const videoId = c.req.param("videoId");
    try {
      const result = await deleteVideoWithStorage(videoId);
      if (!result) {
        return c.json({ error: "not found" }, 404);
      }
      return c.json(result);
    } catch (error) {
      logger.error({ err: error, videoId }, "delete video failed");
      return c.json({ error: "failed to delete video" }, 500);
    }
  });

  app.get("/videos/:videoId/thumbnail", async (c) => {
    const videoId = c.req.param("videoId");
    return serveVideoThumbnail(videoId, c.req.query("sample"));
  });

  app.get("/videos/:videoId/playback", async (c) => {
    const videoId = c.req.param("videoId");
    return serveVideoPlayback(videoId, c.req.header("range"));
  });

  const upload = new Hono<{ Bindings: Bindings }>();

  upload.post("/", async (c) => {
    const staged = await stageMultipart(c.env.incoming, {
      maxFiles: MAX_FILES,
      maxFileBytes: MAX_FILE_BYTES,
      maxUploadBytes: MAX_UPLOAD_BYTES,
    });
    if (!staged.ok) {
      return c.json({ error: staged.error }, staged.status);
    }

    try {
      void ensureFlyWorkerPoolRunning();
      const { videos } = await claimAndSchedule(staged.files);
      return c.json(videos);
    } catch (error) {
      logger.error({ err: error }, "upload: claim failed");
      if (isClientRequestError(error)) {
        return c.json({ error: "invalid upload" }, 400);
      }
      return c.json({ error: "claim failed" }, 500);
    }
  });

  app.route("/upload", upload);

  app.notFound((c) => c.json({ error: "not found" }, 404));

  return app;
}
