import { config } from "dotenv";
import { resolve } from "node:path";
import { defineConfig } from "prisma/config";

const root = resolve(import.meta.dirname, "../..");
config({ path: resolve(root, ".env") });
config({ path: resolve(root, ".env.local"), override: true });

const DATABASE_URL_DEFAULT =
  "postgresql://postgres:postgres@localhost:5432/framekin";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DATABASE_URL ?? DATABASE_URL_DEFAULT,
  },
});
