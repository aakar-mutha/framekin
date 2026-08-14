import type { Logger } from "@framekin/shared/logging";

import { createLogger } from "@framekin/shared/logging";

export const logger: Logger = createLogger("matching");

export function log(
  scope: string,
  message: string,
  data?: Record<string, unknown>,
): void {
  logger.child({ scope }).info(data ?? {}, message);
}
