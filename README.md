# Framekin

Open-source **perceptual video matcher**. Upload MP4s, bucket them into canonical aspect ratios (`9:16` · `1:1` · `4:5` · `16:9`), and group clips that are the same underlying creative across crops, pads, overlays, and light visual edits.

Next.js UI + a Hono API (HTTP only) and a separate analyze/match **worker** process. The API enqueues work in Postgres; workers claim it. On Fly, the API starts worker machines when the queue is non-empty.

The demo API has **no authentication** — local and demo use only.

## Layout

```text
packages/
  shared/        # db, r2, logging (infra used by matching + API)
  matching/      # step-function matching pipeline (see below)
  ui/            # shared UI primitives
apps/
  web/           # Next.js UI (client → API URL)
  api/           # Hono: multipart upload + REST; worker entry in src/worker.ts
docs/            # architecture + matching notes
```

`@framekin/matching` is organized as a step function — each folder is one stage, with tests in a parallel `test/` tree:

```text
matching/
  src/          # implementation
  test/         # mirrors src concern folders
    shared/
    ingest/
    geometry/
    fingerprint/
    score/
    groups/
```

```text
matching/src/
  shared/       # types, errors, concurrency
  ingest/       # ids, blob paths
  geometry/     # aspect ratio / buckets
  fingerprint/  # frame hashing, bands, SSIM, crop-embed
  candidates/   # LSH band keys + pair enumeration
  scope/        # library scope + graph expansion
  score/        # pair alignment, gates, evaluation + persist
  groups/       # leader election, creative groups
  run/          # orchestrates the full match run (@framekin/matching/pipeline)
```

Other packages follow the same pattern — concern-based `src/` folders with a parallel `test/` tree:

```text
shared/
  src/db, r2, logging
  test/...

api/src/
  server/        # upload, worker, videos, deploy
  media/         # ffmpeg/ffprobe analyzer (depends on matching)
```

## Commands

```bash
pnpm install
pnpm db:generate
pnpm run:api     # HTTP API on :8080 (no worker loop)
pnpm run:worker  # analyze/match worker (polls the DB queue)
pnpm run:web     # UI on :3000
pnpm test        # turbo: packages + apps/api unit/contract tests
```

Copy `.env.example` to `.env` first. Demo API uses **open CORS** (reflects `Origin`). Schema setup for demos is `pnpm db:push` — not a production migration workflow.

### Docker

```bash
docker compose up -d postgres minio minio-init
pnpm db:push
docker compose up --build api worker
# extra workers: docker compose up --build --scale worker=3
```

Compose defaults wire Postgres + MinIO for local smoke. Schema setup remains manual (`pnpm db:push`) — not auto-migrated on container start.

### Real-media acceptance (manual)

MP4s are **not** in git. Generate and verify locally:

```bash
pnpm test:videos:download
pnpm run:api      # other terminal — HTTP
pnpm run:worker   # other terminal — analyze/match
pnpm test:videos:suite -- --upload test/fixtures/sources/*.mp4
pnpm test:videos:verify
```

Latest recorded result (`v11-strip-bands-tms`, 33 generated fixtures): **30/34 checks passed** — failures were all three `LOWRES` variants plus one long-clip `TRIM` (group C). Details: [`test/fixtures/README.md`](test/fixtures/README.md).

Fly deploy notes: [`apps/api/README.md`](apps/api/README.md). CI on `main` deploys via `.github/workflows/deploy-api.yml` when repo secret `FLY_API_KEY` is set.

## License

[MIT](LICENSE)
