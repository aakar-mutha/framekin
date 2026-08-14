# Framekin

Perceptual video matching monorepo. Workspace packages use the `@framekin/` scope.

- `packages/matching` — fingerprint, band-join, pair scoring, groups
- `packages/shared` — Prisma, R2/S3, logging
- `apps/api` — Hono upload/REST (`src/index.ts`) and analyze/match worker (`src/worker.ts`)
- `apps/web` — Next.js UI

Demo API has no auth. Do not commit MP4s, `.env`, or `packages/shared/src/generated/`.
