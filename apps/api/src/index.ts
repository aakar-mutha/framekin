import { assertR2Credentials } from "@framekin/shared/r2";
import { serve } from "@hono/node-server";

import { createApp } from "./app";
import { PORT } from "./config";
import { logger } from "./logging";
import { wakeWorkersIfWorkPending } from "./server";

assertR2Credentials();
void wakeWorkersIfWorkPending();

const app = createApp();

serve({ fetch: app.fetch, hostname: "0.0.0.0", port: PORT }, (info) => {
  logger.info({ port: info.port }, "framekin-api listening");
});
