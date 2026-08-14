import { createLogger } from "./logger";

/** Structured info log with a scope binding. */
export function log(
  scope: string,
  message: string,
  data?: Record<string, unknown>,
): void {
  createLogger(scope).info(data ?? {}, message);
}

/** Structured error log; pass the thrown value as `error` for pino `err` serialization. */
export function logError(
  scope: string,
  message: string,
  error?: unknown,
  data?: Record<string, unknown>,
): void {
  createLogger(scope).error({ ...data, err: error }, message);
}

/** High-visibility section marker (same level as info). */
export function logBanner(scope: string, title: string): void {
  createLogger(scope).info(
    `── ${title} ${"─".repeat(Math.max(0, 48 - title.length))}`,
  );
}
