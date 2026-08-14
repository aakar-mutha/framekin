function normalizeEnvString(value: string | undefined): string | undefined {
  if (!value) return undefined;
  let normalized = value.trim();
  while (
    (normalized.startsWith('"') && normalized.endsWith('"')) ||
    (normalized.startsWith("'") && normalized.endsWith("'"))
  ) {
    normalized = normalized.slice(1, -1).trim();
  }
  return normalized.length > 0 ? normalized : undefined;
}

function normalizeDatabaseUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const mode = parsed.searchParams.get("sslmode")?.toLowerCase();
  if (mode === "prefer" || mode === "require" || mode === "verify-ca") {
    parsed.searchParams.set("sslmode", "verify-full");
  }
  return parsed.toString();
}

const DATABASE_URL_DEFAULT =
  "postgresql://postgres:postgres@localhost:5432/framekin";

const rawDatabaseUrl = normalizeEnvString(process.env.DATABASE_URL);

export const databaseUrl = rawDatabaseUrl
  ? normalizeDatabaseUrl(rawDatabaseUrl)
  : DATABASE_URL_DEFAULT;

export const r2Endpoint = normalizeEnvString(process.env.R2_ENDPOINT);
export const r2Bucket = normalizeEnvString(process.env.R2_BUCKET);
export const r2AccessKeyId = normalizeEnvString(process.env.R2_ACCESS_KEY_ID);
export const r2SecretAccessKey = normalizeEnvString(
  process.env.R2_SECRET_ACCESS_KEY,
);

export const hasR2Credentials = Boolean(
  r2Endpoint && r2Bucket && r2AccessKeyId && r2SecretAccessKey,
);
