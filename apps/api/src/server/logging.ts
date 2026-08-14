import type { Logger } from "@framekin/shared/logging";

import { createLogger } from "@framekin/shared/logging";

export const logger: Logger = createLogger("api");

export function log(
  scope: string,
  message: string,
  data?: Record<string, unknown>,
): void {
  logger.child({ scope }).info(data ?? {}, message);
}

export function logError(
  scope: string,
  message: string,
  error?: unknown,
  data?: Record<string, unknown>,
): void {
  logger.child({ scope }).error({ ...data, err: error }, message);
}

export function logBanner(scope: string, title: string): void {
  logger
    .child({ scope })
    .info(`── ${title} ${"─".repeat(Math.max(0, 48 - title.length))}`);
}
