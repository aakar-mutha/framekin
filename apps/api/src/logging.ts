import type { Logger } from "@framekin/shared/logging";
import type { MiddlewareHandler } from "hono";

import { createLogger } from "@framekin/shared/logging";

export const logger: Logger = createLogger("api-server");

const httpLogger = logger.child({ scope: "http" });

/** Log method, path, status, and duration for every HTTP request. */
export const requestLogger: MiddlewareHandler = async (c, next) => {
  const start = performance.now();
  await next();
  httpLogger.info(
    {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: Math.round(performance.now() - start),
    },
    "request",
  );
};
