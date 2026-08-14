export const PORT = Number(process.env.PORT ?? 8080);
/** Local non-prod only; set `DEBUG_ROUTES=1` to opt in on production deploys. */
export const DEBUG_ROUTES_ENABLED =
  process.env.NODE_ENV !== "production" || process.env.DEBUG_ROUTES === "1";
export const MAX_FILES = 50;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024;
export const MAX_FILE_BYTES = 1024 * 1024 * 1024;
