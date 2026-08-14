# Framekin API

**Demo-only service** — no authentication, tenant isolation, or rate limiting. Suitable for local demos; not production-hardened.

Hono HTTP server for multipart video upload and REST read APIs. Analyze/match runs in a **separate worker process** (`src/worker.ts`) that claims jobs from Postgres. On Fly, the API starts worker machines when work is queued.

For the full matching pipeline (triggers, flowcharts, file map), see [`docs/matching-pipeline.md`](../../docs/matching-pipeline.md).

> **Contract note:** [`docs/architecture-plan.md`](../../docs/architecture-plan.md) describes an earlier Vercel/Workflows design (`202`, `/upload-token`, `/api/health`). **This server is the source of truth:** `200` multipart `POST /upload`, separate worker process, `GET /health`.

---

## Quick start

From the repo root:

```bash
pnpm install
pnpm db:generate          # Prisma client for @framekin/shared
pnpm run:api              # HTTP API on :8080
pnpm run:worker           # analyze/match worker (separate process)
```

Requires Postgres and R2 (or S3-compatible) credentials in the root `.env` (see [Environment variables](#environment-variables)). For a batteries-included local stack, use `docker compose` — see [repo README](../../README.md#commands).

```bash
# Docker (from repo root) — Postgres + MinIO defaults; run db:push before first API start
docker compose up -d postgres minio minio-init
pnpm db:push
docker compose up --build api worker
```

The worker is a separate process (`pnpm run:worker` or the Compose `worker` service). Upload enqueues an `AnalysisRun`; the worker claims it from Postgres.

---

## Architecture

```text
apps/api/src/
  index.ts              # HTTP API entry (no worker loop)
  worker.ts             # analyze/match worker entry + /health
  config.ts             # PORT, upload limits, debug flag
  stage-multipart.ts    # multipart → R2 staging
  request-logger.ts     # HTTP request logging
  server/
    upload/claim.ts     # SHA-256 dedup, enqueue analyze runs
    worker/
      run-scheduler.ts  # worker loop, job queue, rematch, Fly wake
      analyze-run.ts    # per-run: analyze → match → finalize
      analysis-runs.ts  # AnalysisRun DB primitives (lease, hold)
    videos/             # queries, delete, media routes
    deploy/
      fly-machines.ts   # start/stop worker process-group machines
  media/
    analyze/            # ffmpeg extract, fingerprint
    probe/              # ffprobe/ffprobe integration
```

```mermaid
flowchart LR
    Client["Client / Web UI"] --> API["Hono (index.ts)"]
    API --> Upload["POST /upload"]
    API --> Read["GET /groups, /match, /videos"]
    API -->|"enqueue + wake"| Worker["Worker (worker.ts)"]
    Upload --> R2[(R2)]
    Upload --> DB[(PostgreSQL)]
    Worker --> Media["media/analyze"]
    Worker --> Matching["@framekin/matching/pipeline"]
    Media --> R2
    Matching --> DB
    Matching --> R2
```

**Dependencies:**

| Package              | Role                                                                |
| -------------------- | ------------------------------------------------------------------- |
| `@framekin/matching` | Fingerprinting, band-join, pair scoring, `computeAndPersistMatches` |
| `@framekin/shared`   | Prisma client, R2 client, env helpers                               |

---

## REST API

Base URL defaults to `http://localhost:8080`. CORS is intentionally open for the demo (reflects request `Origin`; no credentials). There is no `CORS_ORIGIN` env var.

### Demo contract routes

These four routes form the external demo contract. Response shapes are stable.

#### `POST /upload`

Upload one or more `.mp4` files. Triggers analyze + match for new videos.

|                  |                                          |
| ---------------- | ---------------------------------------- |
| **Content-Type** | `multipart/form-data`                    |
| **Field**        | `files` (repeatable)                     |
| **Limits**       | Max 50 files, 1 GB each, 10 GB aggregate |

**Response `200`:** array of video items

```json
[
  {
    "video_id": "vid_…",
    "filename": "creative.mp4",
    "width": 1080,
    "height": 1920,
    "aspect_ratio": "9:16",
    "ratio_bucket": "9:16",
    "status": "processing",
    "error": null
  }
]
```

**Errors:** `400` (validation), `500` (claim/staging failure)

**Flow:** stage to R2 temp → SHA-256 dedup → promote to `videos/{hash}.mp4` → create `AnalysisRun` → wake workers → worker analyzes + matches. Duplicate-only batches finalize immediately with no work.

---

#### `GET /match?video_id={id}`

Match list for one video (current `FINGERPRINT_VERSION` only).

**Response `200`:** array of match items

```json
[
  {
    "video_id": "vid_…",
    "filename": "variant.mp4",
    "confidence": 0.87
  }
]
```

**Errors:** `400` (missing `video_id`), `404` (video not found)

Returns `[]` for non-ready or non-canonical-bucket videos.

---

#### `GET /videos`

List all videos. Optional filter by canonical aspect ratio.

| Query   | Values                       |
| ------- | ---------------------------- |
| `ratio` | `9:16`, `1:1`, `4:5`, `16:9` |

**Response `200`:** array of video items (same shape as upload response).

**Errors:** `400` (invalid `ratio`)

---

#### `DELETE /videos/:videoId`

Delete a video and its R2 objects (video blob + frame JPEGs). Match edges cascade via DB.

**Response `200`:**

```json
{ "deleted": "vid_…", "rematchRunId": "run_…" }
```

**Errors:** `404` (not found), `500` (delete failure)

Triggers a full rematch so remaining variants can re-form groups after leader edges disappear.

---

### Product UI routes

#### `GET /groups`

Creative groups computed from persisted match edges, plus a processing shelf.

**Response `200`:**

```json
{
  "groups": [
    {
      "group_id": "grp_…",
      "members": [
        {
          "video_id": "vid_…",
          "filename": "creative.mp4",
          "ratio_bucket": "9:16",
          "status": "ready",
          "width": 1080,
          "height": 1920,
          "aspect_ratio": "9:16",
          "error": null,
          "confidence": null
        }
      ],
      "group_confidence": 0.91,
      "buckets": ["9:16", "1:1"],
      "potentially_similar": []
    }
  ],
  "shelf": [],
  "fingerprint_version": "v11-strip-bands-tms",
  "matching_in_progress": false
}
```

`shelf` holds videos still `processing` or otherwise not in a group. `matching_in_progress` is `true` while any `AnalysisRun` has `status=processing`.

---

#### `GET /videos/:videoId/thumbnail`

Serve a sample frame JPEG. Optional `?sample={index}` (0–23, default 0).

**Response:** `image/jpeg` stream.

**Errors:** `400` (invalid `sample`), `404` (video or frame not found)

---

#### `GET /videos/:videoId/playback`

Serve the canonical video MP4.

**Response:** `video/mp4` stream.

---

### Health

#### `GET /health`

Readiness probe for process, Postgres, and object storage (R2 or S3-compatible).

**Response `200` / `503`:**

```json
{
  "ok": true,
  "process": true,
  "postgres": "ok",
  "r2": "ok"
}
```

`postgres` and `r2` are each `"ok"`, `"error"`, or `"unconfigured"` (missing R2 env). `ok` is `true` only when both dependencies are `"ok"`.

---

### Debug routes (non-production only)

Disabled when `NODE_ENV=production` (`DEBUG_ROUTES_ENABLED` in `src/config.ts`).

#### `GET /debug/status`

Ops snapshot: all videos, matched edge count, processing run count, current fingerprint version.

#### `POST /debug/rematch`

Enqueue a full-library rematch. Worker picks it up from the queue.

| Query     | Effect                            |
| --------- | --------------------------------- |
| (default) | Full rematch with leader collapse |
| `dense=1` | Full rematch, no leader collapse  |

**Response `200`:**

```json
{ "ok": true, "runId": "run_…", "queued": true, "dense": false }
```

---

## Worker

The worker loop (`startAnalysisWorkerLoop`) runs in `src/worker.ts`, not in the API process:

| Constant                    | Value       | Location             |
| --------------------------- | ----------- | -------------------- |
| Poll interval               | 3s          | `run-scheduler.ts`   |
| Stale lease                 | 5 min       | `run-scheduler.ts`   |
| Max concurrent runs         | 1           | `run-scheduler.ts`   |
| Max stale recovery attempts | 5           | `run-scheduler.ts`   |
| Analyze concurrency         | 1 video/run | `analyze-run.ts`     |
| Match pair concurrency      | 1           | `@framekin/matching` |

Locally: `pnpm run:worker` or Compose `worker` (`docker compose up --scale worker=N`). On Fly, the API starts the `worker` process group via the Machines API when a run is queued.

### Job types

| Job       | Trigger               | What it does                                                                      |
| --------- | --------------------- | --------------------------------------------------------------------------------- |
| `run`     | `POST /upload`        | `runAnalyzeMatch` → ffmpeg analyze each video → scoped `computeAndPersistMatches` |
| `rematch` | `POST /debug/rematch` | `computeAndPersistMatches({ full: true, dense })`                                 |

### Trigger summary

| Action                          | Analyze? | Match?              |
| ------------------------------- | -------- | ------------------- |
| `POST /upload` (new video)      | Yes      | Yes (scoped ingest) |
| `POST /upload` (all duplicates) | No       | No                  |
| `POST /debug/rematch`           | No       | Yes (full library)  |
| Stale lease recovery            | Resumes  | Resumes             |
| `GET /match`, `GET /groups`     | No       | No (read only)      |
| `DELETE /videos/:id`            | No       | No                  |

See [`docs/matching-pipeline.md`](../../docs/matching-pipeline.md) for sequence diagrams, analysis run lifecycle, and the complete file map.

---

## Environment variables

Loaded via `dotenv` from repo root `.env` and `.env.local` (`pnpm with-env`).

### Required

| Variable               | Purpose                               |
| ---------------------- | ------------------------------------- |
| `DATABASE_URL`         | PostgreSQL connection string (Prisma) |
| `R2_ENDPOINT`          | Cloudflare R2 S3-compatible endpoint  |
| `R2_BUCKET`            | Bucket name                           |
| `R2_ACCESS_KEY_ID`     | R2 access key                         |
| `R2_SECRET_ACCESS_KEY` | R2 secret key                         |

`DATABASE_URL` defaults to `postgresql://postgres:postgres@localhost:5432/framekin` when unset.

### Optional

| Variable                   | Default        | Purpose                                                     |
| -------------------------- | -------------- | ----------------------------------------------------------- |
| `PORT`                     | `8080`         | HTTP listen port (API and worker `/health`)                 |
| `NODE_ENV`                 | —              | Set to `production` to disable `/debug/*`                   |
| `FLY_APP_NAME`             | —              | Fly app name (auto-injected on Fly)                         |
| `FLY_WORKER_APP_NAME`      | `FLY_APP_NAME` | Override if workers live in a different Fly app             |
| `FLY_API_TOKEN`            | —              | Machines API token so the API can start/stop workers        |
| `FLY_WORKER_POOL_SIZE`     | `2`            | How many worker machines to keep running when there is work |
| `FLY_WORKER_PROCESS_GROUP` | `worker`       | Fly process group name for worker machines                  |

Process role is the entrypoint (`src/index.ts` vs `src/worker.ts`), not an env `ROLE`. Both processes need `DATABASE_URL` and `R2_*`.

---

## Configuration

Code constants in `src/config.ts` (not env-configurable):

| Setting          | Value                                    |
| ---------------- | ---------------------------------------- |
| Max upload files | 50                                       |
| Max file size    | 1 GB                                     |
| Max upload bytes | 10 GB (aggregate)                        |
| Debug routes     | enabled when `NODE_ENV !== "production"` |

Current fingerprint version: `v11-strip-bands-tms` (defined in `@framekin/matching`).

---

## Fly.io deployment

```bash
# From repo root
flyctl deploy --config apps/api/fly.toml --dockerfile apps/api/Dockerfile --remote-only
flyctl scale count api=1 worker=2 -a framekin-api
flyctl secrets set -a framekin-api FLY_API_TOKEN="$(fly tokens create deploy -a framekin-api)"
```

Set Postgres and R2 secrets on the Fly app separately (`DATABASE_URL`, `R2_*`). The same secrets are available to both process groups.

### GitHub Actions

`.github/workflows/deploy-api.yml` deploys on push to `main` (API/package paths) and via `workflow_dispatch`. One deploy updates the `api` and `worker` process groups.

| GitHub secret | Used as                      | Purpose                  |
| ------------- | ---------------------------- | ------------------------ |
| `FLY_API_KEY` | `FLY_API_TOKEN` for `flyctl` | CI authenticate + deploy |

App runtime secrets (`DATABASE_URL`, R2, app `FLY_API_TOKEN` for worker wake/sleep) stay on Fly via `fly secrets set` — not in GitHub.

### Fleet behavior

- **API** — HTTP only. Fly autostarts an `api` machine on request and may auto-stop it when idle.
- **Workers** — analyze/match only. The API starts stopped `worker` machines via the Machines API when a run is queued (`ensureFlyWorkerPoolRunning`). Target count is `FLY_WORKER_POOL_SIZE` (default 2).
- **Sleep** — after 10 min idle with no queue work and no active leases, workers stop the worker process group only (API stays up until Fly HTTP idle stop).

`FLY_API_TOKEN` is required on Fly for worker start/stop. `FLY_APP_NAME` is injected automatically.

### fly.toml highlights

| Setting                | Value                                  |
| ---------------------- | -------------------------------------- |
| Process groups         | `api` (HTTP), `worker` (analyze/match) |
| `internal_port`        | 8080 (API http_service)                |
| `min_machines_running` | 0                                      |
| `auto_start_machines`  | true (API)                             |
| `auto_stop_machines`   | stop (API HTTP idle)                   |
| `idle_timeout`         | 600s                                   |
| API VM                 | 1 shared CPU, 1 GB RAM                 |
| Worker VM              | 2 shared CPUs, 2 GB RAM                |

---

## Development

```bash
# From apps/api (or use pnpm run:api / pnpm run:worker from root)
pnpm dev          # HTTP API with hot reload
pnpm dev:worker   # worker with hot reload
pnpm typecheck    # tsc --noEmit
pnpm test         # from root: turbo runs apps/api/test/**/*.test.ts
```

### Source layout for changes

| If you're changing…    | Start here                                               |
| ---------------------- | -------------------------------------------------------- |
| Routes / HTTP contract | `src/index.ts`, `src/app.ts`                             |
| Upload / dedup         | `src/server/upload/claim.ts`, `src/stage-multipart.ts`   |
| Worker / scheduling    | `src/worker.ts`, `src/server/worker/run-scheduler.ts`    |
| Analyze phase          | `src/server/worker/analyze-run.ts`, `src/media/analyze/` |
| Match algorithm        | `packages/matching/` (not in this app)                   |
| Video queries / delete | `src/server/videos/`                                     |
| Fly worker pool        | `src/server/deploy/fly-machines.ts`                      |

### Tests

```text
apps/api/test/
  media/analyze/analyzer.contract.test.ts
  media/samples/samples.test.ts
  media/probe/binary-path.test.ts
  videos/helpers.test.ts
```

---

## Related docs

| Document                                                           | Content                                                    |
| ------------------------------------------------------------------ | ---------------------------------------------------------- |
| [`docs/matching-pipeline.md`](../../docs/matching-pipeline.md)     | Full pipeline: upload flow, triggers, flowcharts, file map |
| [`docs/matching-confidence.md`](../../docs/matching-confidence.md) | Algorithm history, gates, fingerprint versions             |
| [`README.md`](../../README.md)                                     | Monorepo layout and commands                               |
