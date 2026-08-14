import { getPrisma } from "@framekin/shared/db";
import { assertR2Credentials, headObject } from "@framekin/shared/r2";

export type ReadinessChecks = {
  process: true;
  postgres: "ok" | "error";
  r2: "ok" | "error" | "unconfigured";
};

export type ReadinessResult = ReadinessChecks & { ok: boolean };

/** Process + Postgres + object-storage probe used by API and worker `/health`. */
export async function getReadiness(): Promise<ReadinessResult> {
  const checks: ReadinessChecks = {
    process: true,
    postgres: "ok",
    r2: "ok",
  };

  try {
    await getPrisma().$queryRaw`SELECT 1`;
  } catch {
    checks.postgres = "error";
  }

  try {
    assertR2Credentials();
    await headObject("__healthcheck__/missing");
  } catch (error) {
    const message = error instanceof Error ? error.message : "r2 unavailable";
    if (message.includes("credentials missing")) {
      checks.r2 = "unconfigured";
    } else {
      checks.r2 = "error";
    }
  }

  const ok = checks.postgres === "ok" && checks.r2 === "ok";
  return { ok, ...checks };
}
