# Contributing

## Setup

- Node.js 24 and [pnpm](https://pnpm.io/) 10
- Copy `.env.example` to `.env` and fill in Postgres + S3-compatible storage, or use Docker Compose for local smoke

```bash
pnpm install
pnpm db:generate
pnpm run:api     # :8080 HTTP only
pnpm run:worker  # analyze/match loop
pnpm run:web     # :3000
```

Local Compose stack (Postgres + MinIO + API):

```bash
docker compose up -d postgres minio minio-init
pnpm db:push
docker compose up --build api worker
```

## Checks

```bash
pnpm format
pnpm lint
pnpm typecheck
pnpm test
```

`pnpm gate` runs those in sequence after ensuring `.env` exists.

## Notes

- Do not commit MP4s, `.env`, or generated Prisma client output.
- The demo API has **no authentication** — treat it as local/demo only.
- Matching algorithm notes live in [`docs/matching-confidence.md`](docs/matching-confidence.md) and [`docs/matching-pipeline.md`](docs/matching-pipeline.md).
