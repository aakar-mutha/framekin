import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

import { databaseUrl } from "../../env";
import { PrismaClient } from "../../generated/prisma/client";

declare global {
  // eslint-disable-next-line no-var -- Prisma singleton on globalThis
  var prisma: PrismaClient | undefined;
  // eslint-disable-next-line no-var -- pg pool singleton on globalThis
  var pgPool: Pool | undefined;
}

function createPgPool(): Pool {
  if (globalThis.pgPool) {
    return globalThis.pgPool;
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    // Headroom for ANALYZE_CONCURRENCY=1 + MATCH_PAIR_CONCURRENCY + HTTP.
    max: 12,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 300_000,
  });

  globalThis.pgPool = pool;
  return pool;
}

function createPrismaClient(): PrismaClient {
  const adapter = new PrismaPg(createPgPool());
  return new PrismaClient({
    adapter,
    transactionOptions: {
      // Default Prisma maxWait is 2s — too short when several $transaction() run together.
      maxWait: 30_000,
      timeout: 60_000,
    },
  });
}

export function getPgPool(): Pool {
  return createPgPool();
}

export function getPrisma(): PrismaClient {
  if (!globalThis.prisma) {
    globalThis.prisma = createPrismaClient();
  }
  return globalThis.prisma;
}

export type { PrismaClient };
