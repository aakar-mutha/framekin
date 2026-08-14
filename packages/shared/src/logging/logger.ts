import type { Logger } from "pino";

import pino from "pino";

function resolveLevel(): string {
  return process.env.LOG_LEVEL?.trim() || "info";
}

/** Shared pino root logger for the monorepo. */
export const logger: Logger = pino({
  level: resolveLevel(),
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level(label) {
      return { level: label };
    },
  },
});

/** Child logger with a stable `scope` field (e.g. `r2`, `run`, `match`). */
export function createLogger(scope: string): Logger {
  return logger.child({ scope });
}

export type { Logger };
