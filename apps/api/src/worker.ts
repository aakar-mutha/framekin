import { assertR2Credentials } from "@framekin/shared/r2";
import { serve } from "@hono/node-server";
import { Hono } from "hono";

import { PORT } from "./config";
import { getReadiness } from "./health";
import { logger } from "./logging";
import { startAnalysisWorkerLoop } from "./server";

assertR2Credentials();
startAnalysisWorkerLoop();

const app = new Hono();

app.get("/health", async (c) => {
  const checks = await getReadiness();
  return c.json({ role: "worker", ...checks }, checks.ok ? 200 : 503);
});

serve({ fetch: app.fetch, hostname: "0.0.0.0", port: PORT }, (info) => {
  logger.info({ port: info.port }, "framekin-worker listening");
});
