# Matching pipeline

Operational guide to how Framekin ingests videos, analyzes them, and matches creatives. For algorithm details (fingerprint versions, gates, SSIM, band-join), see [matching-confidence.md](./matching-confidence.md).

**Current fingerprint:** `v11-strip-bands-tms` — 24 frame samples per video (`packages/matching/src/shared/types.ts`).

---

## Overview

Matching is **asynchronous and worker-driven**. The HTTP API (`apps/api/src/index.ts`) enqueues `AnalysisRun` rows and wakes worker machines. A **separate worker process** (`apps/api/src/worker.ts`) polls for claimable runs every 3 seconds and runs analyze/match. Shared orchestration code lives in `apps/api/src/server/worker/`.

```mermaid
flowchart LR
    subgraph triggers["Triggers"]
        Upload["POST /upload"]
        Rematch["POST /debug/rematch"]
        Stale["Stale lease recovery"]
    end

    subgraph api["API process"]
        Claim["claimAndSchedule"]
        Wake["ensureFlyWorkerPoolRunning"]
    end

    subgraph worker["Worker process"]
        Scheduler["run-scheduler"]
        AnalyzeRun["analyze-run"]
    end

    subgraph matching["packages/matching"]
        Pipeline["computeAndPersistMatches"]
    end

    subgraph storage["Storage"]
        DB[(PostgreSQL)]
        R2[(R2)]
    end

    Upload --> Claim
    Rematch --> Wake
    Claim --> Wake
    Wake --> Scheduler
    Stale --> Scheduler
    Scheduler --> AnalyzeRun
    Scheduler --> Pipeline
    AnalyzeRun --> Pipeline
    AnalyzeRun --> R2
    AnalyzeRun --> DB
    Pipeline --> DB
    Pipeline --> R2
```

---

## Quick reference: what triggers matching?

| Action                          | Analyze? | Match?      | Scope                            | How                                         |
| ------------------------------- | -------- | ----------- | -------------------------------- | ------------------------------------------- |
| `POST /upload` (new video)      | Yes      | Yes         | Upload batch + band neighbors    | `claimAndSchedule` → `scheduleAnalyzeMatch` |
| `POST /upload` (all duplicates) | No       | No          | —                                | Run finalized `complete` immediately        |
| `POST /debug/rematch`           | No       | Yes         | Full library                     | `scheduleRematch({ dense: false })`         |
| `POST /debug/rematch?dense=1`   | No       | Yes (dense) | Full library, no leader collapse | `scheduleRematch({ dense: true })`          |
| Worker stale recovery           | Resumes  | Resumes     | Same as original run             | `resumeStaleAnalysisRuns`                   |
| `GET /match`                    | No       | No          | Read only                        | Returns persisted edges                     |
| `DELETE /videos/:id`            | No       | No          | —                                | Removes video + edges via cascade           |

**Not available today:** CLI match/rematch, cron rematch, UI rematch button, automatic fingerprint-version bump.

---

## 1. Video upload flow

Upload is the primary production trigger. The web UI (`apps/web/src/app/page.tsx`) calls `uploadVideos()` → `POST /upload`, which runs the same path as a direct API call.

```mermaid
sequenceDiagram
    participant UI as Web UI / API client
    participant API as apps/api (Hono)
    participant R2 as R2
    participant DB as PostgreSQL
    participant Worker as Worker process

    UI->>API: POST /upload (multipart .mp4 files)
    API->>R2: stageMultipart → videos/tmp/{uuid}.mp4
    API->>DB: createAnalysisRun(runId, hold=true)
    loop Each file (concurrency 3)
        API->>R2: SHA-256 hash, promote to videos/{hash}.mp4
        API->>DB: claimVideoInsert (status=processing)
    end
    alt At least one new video
        API->>DB: releaseAnalysisRunToQueue(runId)
        API->>Worker: wake worker machines / poll queue
    else All duplicates
        API->>DB: finalizeAnalysisRun(complete)
    end
    API-->>UI: video items JSON
```

### Step-by-step

| Step                   | File                                         | What happens                                                                                                                                                     |
| ---------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Multipart staging   | `apps/api/src/stage-multipart.ts`            | Validates `.mp4`, max 50 files / 1 GB each (`apps/api/src/config.ts`). Uploads to R2 temp path `videos/tmp/{uuid}.mp4`.                                          |
| 2. Batch claim         | `apps/api/src/server/upload/claim.ts`        | Generates one `runId`. Creates `AnalysisRun` with `kind=analyze`, `status=processing`, hold token `pending-claim` (blocks worker until all videos are inserted). |
| 3. Per-file dedup      | `claim.ts` → `claimUploadedVideo`            | SHA-256 content hash. If hash exists, skip insert and delete temp blob. New videos get `status=processing`. Promote to canonical `videos/{hash}.mp4`.            |
| 4. Release + schedule  | `claim.ts`                                   | `releaseAnalysisRunToQueue(runId)` clears hold. `scheduleAnalyzeMatch(runId)` wakes Fly workers; it does not claim in the API process.                           |
| 5. Fly wake (optional) | `apps/api/src/server/deploy/fly-machines.ts` | `ensureFlyWorkerPoolRunning()` starts stopped `worker` process-group machines. Does not run matching itself.                                                     |

### Duplicate uploads

If every file in a batch is an exact duplicate (same `content_hash`), no analysis or matching runs — the run is finalized as `complete` immediately.

### Partial claim failure

If some files claim successfully and others fail, the successful videos are still scheduled for analyze/match before the HTTP error is returned.

---

## 2. Analysis run lifecycle

Analysis runs are the work queue. Every upload batch and every rematch creates one `AnalysisRun` row.

### Model (`packages/shared/prisma/schema.prisma`)

| Field            | Values / meaning                                             |
| ---------------- | ------------------------------------------------------------ |
| `status`         | `processing` → `complete` \| `failed`                        |
| `kind`           | `analyze` (upload batch) \| `rematch` (full library)         |
| `dense`          | `false` = leader collapse on; `true` = score all band pairs  |
| `ownerToken`     | Worker lease token; `pending-claim` = API hold during upload |
| `leaseExpiresAt` | Heartbeat-refreshed lease (default 5 min)                    |
| `attemptCount`   | Stale recovery attempts (max 5)                              |

### State machine

```mermaid
stateDiagram-v2
    [*] --> Processing: createAnalysisRun()
    Processing --> Claimable: releaseAnalysisRunToQueue() [analyze only]
    Processing --> Claimable: createAnalysisRun(hold=false) [rematch]
    Claimable --> Leased: acquireAnalysisRunLease()
    Claimable --> Leased: claimStaleAnalysisRun()
    Leased --> Leased: heartbeatAnalysisRun()
    Leased --> Complete: finalizeAnalysisRun(complete)
    Leased --> Failed: finalizeAnalysisRun(failed)
    Leased --> Claimable: releaseAnalysisRunLease() [work remains]
    Complete --> [*]
    Failed --> [*]
```

### Kind-specific behavior

| Kind      | Videos linked               | Match scope                                              | Finalization                                                       |
| --------- | --------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------ |
| `analyze` | `Video.uploadRunId = runId` | `computeAndPersistMatches({ videoIds })` — scoped ingest | `finalizeAnalysisRunIfSettled()` when no videos still `processing` |
| `rematch` | None                        | `computeAndPersistMatches({ full: true, dense })`        | Direct `finalizeAnalysisRun(complete\|failed)` after match         |

**Key file:** `apps/api/src/server/worker/analysis-runs.ts`

---

## 3. Worker and scheduler

The worker loop starts in the worker process (`apps/api/src/worker.ts` → `startAnalysisWorkerLoop()`). The API process never claims or analyzes.

```mermaid
flowchart TD
    Boot["Worker boot"] --> Loop["Worker loop (every 3s)"]
    Loop --> Stale["resumeStaleAnalysisRuns()"]
    Loop --> Claim["claimQueuedAnalysisRuns()"]
    Loop --> Idle["maybeShutdownWhenIdle()"]
    Stale --> Job["scheduleJob()"]
    Claim --> Job
    Job --> RunJob{"job.kind?"}
    RunJob -->|run| AnalyzeMatch["runAnalyzeMatch()"]
    RunJob -->|rematch| FullMatch["computeAndPersistMatches({ full })"]
    AnalyzeMatch --> Finalize1["finalizeAnalysisRunIfSettled()"]
    FullMatch --> Finalize2["finalizeAnalysisRun()"]
```

### Constants (`apps/api/src/server/worker/run-scheduler.ts`)

| Constant                   | Value  | Purpose                             |
| -------------------------- | ------ | ----------------------------------- |
| `WORKER_POLL_MS`           | 3000   | Poll interval                       |
| `ANALYSIS_STALE_AFTER_MS`  | 5 min  | Stale lease threshold               |
| `MAX_ACTIVE_ANALYSIS_RUNS` | 1      | Serial job execution                |
| `MAX_RUN_ATTEMPTS`         | 5      | Stale recovery limit                |
| `FLY_IDLE_SHUTDOWN_MS`     | 10 min | Fly pool idle shutdown              |
| `ANALYZE_CONCURRENCY`      | 1      | Videos analyzed in parallel per run |
| `MATCH_PAIR_CONCURRENCY`   | 1      | Pair scoring concurrency            |

### Job types

```typescript
{
  kind: ("run", runId, ownerToken);
} // → runAnalyzeMatch()
{
  kind: ("rematch", runId, ownerToken, dense);
} // → computeAndPersistMatches({ full, dense })
```

Jobs run on a **serial promise chain** (`jobChain`). The DB lease is the cross-machine authority — only one worker holds a lease at a time.

### Stale recovery

If a worker crashes or its lease expires (>5 min without heartbeat), `resumeStaleAnalysisRuns()` re-claims the run and resumes from where it left off. After 5 failed recovery attempts, the run is finalized as `failed`.

---

## 4. Analyze phase (per upload run)

**File:** `apps/api/src/server/worker/analyze-run.ts`

```mermaid
flowchart TD
    Start["runAnalyzeMatch(runId)"] --> Load["getVideoIdsForRun(runId)"]
    Load --> Loop["For each video (concurrency 1)"]
    Loop --> Skip1{"Already at FINGERPRINT_VERSION\nand not processing?"}
    Skip1 -->|yes| Skip["skip"]
    Skip1 -->|no| Invalidate{"Old fingerprint version?"}
    Invalidate -->|yes| ClearEdges["invalidateMatchEdgesForVideo()"]
    Invalidate -->|no| Analyze
    ClearEdges --> Analyze["analyzeStoredVideo()"]
    Analyze --> Persist["persistAnalysisResult()"]
    Persist --> Loop
    Skip --> Loop
    Loop --> Match["computeAndPersistMatches({ videoIds })"]
    Match --> Settle["finalizeAnalysisRunIfSettled()"]
    Settle --> Release["releaseAnalysisRunLease()"]
```

### What `analyzeStoredVideo` does

| Step           | File                                           | Detail                                                  |
| -------------- | ---------------------------------------------- | ------------------------------------------------------- |
| Download video | `apps/api/src/media/analyze/analyze-video.ts`  | From R2 canonical path                                  |
| Probe          | `apps/api/src/media/probe/ffprobe.ts`          | ffprobe geometry, duration                              |
| Extract frames | `apps/api/src/media/analyze/analyzer.ts`       | ffmpeg: 24 samples across 5%–95% of duration            |
| Fingerprint    | `packages/matching/src/fingerprint/*`          | Per-frame dual hash (DCT + wHash), crops, bands         |
| Persist        | `packages/matching/src/db/analysis-persist.ts` | `video_frames`, `match_bands`, fingerprint JSON, status |

### Video statuses

| Status       | Meaning                                                   |
| ------------ | --------------------------------------------------------- |
| `processing` | Uploaded, awaiting or undergoing analysis                 |
| `ready`      | Analyzed, eligible for matching (canonical aspect bucket) |
| `other`      | Analyzed but non-canonical aspect bucket                  |
| `failed`     | Terminal analysis error                                   |
| `deleting`   | Being removed                                             |

### Frame reuse

Sample JPEGs are stored in R2 at `frames/{contentHash}/{index}.jpg` and tracked in `video_frames`. Re-analysis at a new fingerprint version reuses existing frames when the sample count matches — ffmpeg is not re-run.

---

## 5. Match phase

**Entry point:** `packages/matching/src/run/pipeline.ts` → `computeAndPersistMatches()`

```mermaid
flowchart TD
    Start["computeAndPersistMatches(options)"] --> Scope{"Scope?"}
    Scope -->|videoIds| Ingest["loadMatchScope (ingest)"]
    Scope -->|full: true| Full["loadMatchScope (full library)"]
    Ingest --> Seeds["Seed videos from upload run"]
    Seeds --> Bands["Band-join hits (LSH)"]
    Bands --> Graph["expandConnectedMatchGraph()"]
    Full --> AllReady["All ready videos at FINGERPRINT_VERSION"]
    Graph --> Candidates["resolveBandCandidatePairs()"]
    AllReady --> Candidates
    Candidates --> Leader{"dense?"}
    Leader -->|no| Collapse["electGroupLeaders() + selectPairsForScoring()"]
    Leader -->|yes| Score
    Collapse --> Score["scoreAndPersistPairChunk()"]
    Score --> Persist["upsertMatchEdges() → video_matches"]
```

### Ingest scope (upload)

When called with `{ videoIds }` from an upload run:

1. **Seeds** — videos in the upload batch that reached `ready`
2. **Band hits** — library videos sharing LSH band keys with seeds (`match_bands` table)
3. **Graph expansion** — existing matched edges connecting scope videos (`expandConnectedMatchGraph`)

This avoids re-scoring the full library on every upload.

**File:** `packages/matching/src/scope/load.ts`

### Full scope (rematch)

When called with `{ full: true }`:

- Loads all `ready` videos at the current `FINGERPRINT_VERSION`
- No seed restriction

### Candidate resolution

**File:** `packages/matching/src/candidates/band-pairs.ts`

- Hamming LSH band co-occurrence join
- Eligible pairs: ready videos in `{9:16, 1:1, 4:5, 16:9}` — same-bucket allowed; `Other` excluded
- Caps: 64 videos/band, 5000 candidate pairs

### Leader collapse (default)

**Files:** `packages/matching/src/groups/leader-election.ts`, `creative-groups.ts`

- Prefer `16:9` / `9:16` leaders per creative group
- Reduces redundant scoring within groups
- **Skipped** when `dense=true` (rematch with `?dense=1`)

### Pair scoring

**Files:** `packages/matching/src/score/evaluate.ts`, `pairs.ts`

1. Batch-load frame JPEGs from R2
2. Crop-embed early reject (negative only — mean < 0.40)
3. Hash alignment + hard gates
4. SSIM verify on winning crop
5. `confidence = visualScore` after gates pass
6. Upsert `video_matches` row

For gate thresholds and algorithm history, see [matching-confidence.md](./matching-confidence.md).

---

## 6. Ways to trigger a match

### 6.1 Upload (production)

```http
POST /upload
Content-Type: multipart/form-data
```

**Handler chain:**

```
apps/api/src/index.ts
  → stage-multipart.ts
  → server/upload/claim.ts (claimAndSchedule)
  → server/worker/run-scheduler.ts (scheduleAnalyzeMatch → wake workers)
Worker process (src/worker.ts)
  → server/worker/run-scheduler.ts (claimQueuedAnalysisRuns)
  → server/worker/analyze-run.ts (runAnalyzeMatch)
  → packages/matching/src/run/pipeline.ts (computeAndPersistMatches)
```

**Web UI:** `apps/web/src/lib/api.ts` → `uploadVideos()` → same endpoint.

### 6.2 Full rematch (dev only)

```http
POST /debug/rematch
POST /debug/rematch?dense=1
```

Only available when `NODE_ENV !== "production"` (`apps/api/src/config.ts` → `DEBUG_ROUTES_ENABLED`).

| Query param | Effect                                                                     |
| ----------- | -------------------------------------------------------------------------- |
| (default)   | Full library rematch with leader collapse                                  |
| `dense=1`   | Full library rematch, no leader collapse, scores all band-coincident pairs |

**Handler:** `scheduleRematch()` in `run-scheduler.ts` → creates `kind=rematch` run → worker calls `computeAndPersistMatches({ full: true, dense })`.

**Ops visibility:**

```http
GET /debug/status
```

Returns video counts, processing runs, matched edge count.

### 6.3 Automatic background triggers

| Trigger             | When                 | File                                       |
| ------------------- | -------------------- | ------------------------------------------ |
| Worker loop on boot | Worker starts        | `worker.ts` → `startAnalysisWorkerLoop()`  |
| Queue + Fly wake    | After upload/rematch | `scheduleAnalyzeMatch` / `scheduleRematch` |
| Stale recovery      | Lease expired >5 min | `resumeStaleAnalysisRuns()`                |
| Fly worker wake     | Queued work          | `ensureFlyWorkerPoolRunning()`             |

### 6.4 Fingerprint version bump (manual)

Not automated. When `FINGERPRINT_VERSION` changes in code:

1. Deploy new code
2. Re-analyze videos (re-upload or wait for natural re-analysis when `fingerprint_version` differs)
3. Run full rematch: `POST /debug/rematch` (optionally `?dense=1`)

On re-analysis, `invalidateMatchEdgesForVideo()` and `persistAnalysisResult()` clear stale edges for the old version.

---

## 7. Read paths (no matching)

These endpoints read persisted data only — they never trigger analyze or match.

| Endpoint               | Handler                | File                                    |
| ---------------------- | ---------------------- | --------------------------------------- |
| `GET /match?video_id=` | `getMatchesForVideo()` | `packages/matching/src/db/matches.ts`   |
| `GET /groups`          | `listCreativeGroups()` | `packages/matching/src/db/matches.ts`   |
| `GET /videos`          | `listVideos()`         | `apps/api/src/server/videos/queries.ts` |

**Groups are computed ephemerally** from `video_matches` edges at read time — not persisted as a table.

**Web polling:** `apps/web/src/app/page.tsx` refetches groups/videos every 2s while `matching_in_progress`, videos are `processing`, or upload is in flight (`apps/web/src/lib/videos.ts` → `hasActiveWork`).

---

## 8. Delete flow

```http
DELETE /videos/:videoId
```

**File:** `apps/api/src/server/videos/delete.ts`

- Sets `status=deleting`, removes R2 objects (video + frames)
- Cascades `video_matches`, `match_bands`, `video_frames` via Prisma `onDelete: Cascade`
- **Triggers a rematch** — remaining variants are re-matched so groups can re-form after leader edges disappear
- Cascade-deletes match edges via DB foreign keys

---

## 9. Database models

Defined in `packages/shared/prisma/schema.prisma`:

```mermaid
erDiagram
    AnalysisRun ||--o{ Video : "uploadRunId"
    Video ||--o{ VideoFrame : "has"
    Video ||--o{ MatchBand : "has"
    Video ||--o{ VideoMatch : "videoA"
    Video ||--o{ VideoMatch : "videoB"

    AnalysisRun {
        string id PK
        string status
        string kind
        boolean dense
        string ownerToken
        datetime leaseExpiresAt
        int attemptCount
    }

    Video {
        string id PK
        string uploadRunId FK
        string contentHash UK
        string status
        string fingerprintVersion
        json fingerprint
    }

    VideoFrame {
        string id PK
        string videoId FK
        int sampleIndex
        string blobPathname
    }

    MatchBand {
        string id PK
        string bandKey
        string videoId FK
        int sampleIndex
    }

    VideoMatch {
        string videoAId PK
        string videoBId PK
        string fingerprintVersion PK
        decimal visualScore
        decimal confidence
        boolean matched
    }
```

---

## 10. File map

### API entry and routes

| File                              | Role                                          |
| --------------------------------- | --------------------------------------------- |
| `apps/api/src/index.ts`           | HTTP API entry (Hono, no worker loop)         |
| `apps/api/src/worker.ts`          | Worker entry: loop + `/health`                |
| `apps/api/src/config.ts`          | `PORT`, `DEBUG_ROUTES_ENABLED`, upload limits |
| `apps/api/src/stage-multipart.ts` | Multipart → R2 staging                        |

### Upload and scheduling

| File                                    | Role                                            |
| --------------------------------------- | ----------------------------------------------- |
| `apps/api/src/server/upload/claim.ts`   | Claim staged files, dedup, schedule analyze run |
| `apps/api/src/server/videos/queries.ts` | Video CRUD, `claimVideoInsert`, status updates  |
| `apps/api/src/server/videos/helpers.ts` | API response shaping                            |
| `apps/api/src/server/videos/delete.ts`  | Delete video + R2 frames                        |

### Worker orchestration

| File                                          | Role                                              |
| --------------------------------------------- | ------------------------------------------------- |
| `apps/api/src/server/worker/run-scheduler.ts` | Worker loop, job queue, rematch, Fly wake         |
| `apps/api/src/server/worker/analyze-run.ts`   | Per-run: analyze videos → match → finalize        |
| `apps/api/src/server/worker/analysis-runs.ts` | AnalysisRun DB primitives (lease, hold, finalize) |
| `apps/api/src/server/deploy/fly-machines.ts`  | Start/stop Fly `worker` process-group machines    |

### Media analysis

| File                                          | Role                                             |
| --------------------------------------------- | ------------------------------------------------ |
| `apps/api/src/media/analyze/analyze-video.ts` | Wrapper with frame reuse                         |
| `apps/api/src/media/analyze/analyzer.ts`      | ffmpeg extract, ffprobe, fingerprint computation |
| `apps/api/src/media/probe/ffprobe.ts`         | ffprobe/ffmpeg integration                       |

### Matching package (`packages/matching/`)

| File                            | Role                                                     |
| ------------------------------- | -------------------------------------------------------- |
| `src/run/pipeline.ts`           | **`computeAndPersistMatches`** — main orchestrator       |
| `src/run/types.ts`              | Options, stats, concurrency constants                    |
| `src/scope/load.ts`             | Scope loading (ingest vs full library)                   |
| `src/candidates/band-pairs.ts`  | LSH band-join candidate pair resolution                  |
| `src/candidates/band-keys.ts`   | Band key extraction from fingerprints                    |
| `src/score/evaluate.ts`         | Download frames, score pairs, persist edges              |
| `src/score/pairs.ts`            | Alignment, gates, SSIM, confidence                       |
| `src/groups/leader-election.ts` | Group leader collapse before scoring                     |
| `src/groups/creative-groups.ts` | Connected-component group building                       |
| `src/groups/clustering.ts`      | Union-find over match edges                              |
| `src/db/analysis-persist.ts`    | `persistAnalysisResult`, `invalidateMatchEdgesForVideo`  |
| `src/db/matches.ts`             | `getMatchesForVideo`, `listCreativeGroups`, edge upserts |
| `src/db/video-row.ts`           | Prisma → domain row mapping                              |
| `src/shared/types.ts`           | `FINGERPRINT_VERSION`, `SAMPLE_COUNT`, core types        |
| `src/fingerprint/*`             | phash, whash, bands, SSIM, crop-embed, preprocess        |
| `src/ingest/ids.ts`             | `generateRunId`, `generateVideoId`, pair ordering        |
| `src/ingest/paths.ts`           | R2 blob path conventions                                 |

### Web (UI triggers and display)

| File                                             | Role                                          |
| ------------------------------------------------ | --------------------------------------------- |
| `apps/web/src/lib/api.ts`                        | `uploadVideos`, `fetchGroups`, `fetchMatches` |
| `apps/web/src/app/page.tsx`                      | Upload handler, polling while work active     |
| `apps/web/src/components/group-detail-panel.tsx` | `GET /match` for group detail                 |
| `apps/web/src/lib/matching-types.ts`             | Group/match TypeScript types                  |
| `apps/web/src/lib/videos.ts`                     | Work status helpers, polling logic            |

### Shared infrastructure

| File                                      | Role                        |
| ----------------------------------------- | --------------------------- |
| `packages/shared/prisma/schema.prisma`    | All DB models               |
| `packages/shared/src/env.ts`              | `DATABASE_URL`, R2 env vars |
| `packages/shared/src/db/client/client.ts` | Prisma client               |
| `packages/shared/src/r2/client/client.ts` | R2/S3 operations            |

---

## 11. Environment and config

### Required

| Variable               | Source                       | Purpose             |
| ---------------------- | ---------------------------- | ------------------- |
| `DATABASE_URL`         | `packages/shared/src/env.ts` | PostgreSQL (Prisma) |
| `R2_ENDPOINT`          | same                         | Cloudflare R2       |
| `R2_BUCKET`            | same                         | Bucket name         |
| `R2_ACCESS_KEY_ID`     | same                         | R2 credentials      |
| `R2_SECRET_ACCESS_KEY` | same                         | R2 credentials      |

### API server

| Variable   | Default | Purpose                                 |
| ---------- | ------- | --------------------------------------- |
| `PORT`     | `8080`  | HTTP port                               |
| `NODE_ENV` | —       | `production` disables `/debug/*` routes |

### Fly.io (optional)

| Variable                   | Purpose                                             |
| -------------------------- | --------------------------------------------------- |
| `FLY_APP_NAME`             | Fly app (auto-injected); used to start/stop workers |
| `FLY_WORKER_APP_NAME`      | Optional override if workers are a separate Fly app |
| `FLY_API_TOKEN`            | Machines API auth                                   |
| `FLY_WORKER_POOL_SIZE`     | Worker machines to run when the queue is non-empty  |
| `FLY_WORKER_PROCESS_GROUP` | Process group to start/stop (default `worker`)      |

### Web app

| Variable              | Purpose                                        |
| --------------------- | ---------------------------------------------- |
| `NEXT_PUBLIC_API_URL` | API base URL (default `http://localhost:8080`) |

### Code constants (not env-configurable)

| Constant             | Value     | Location                             |
| -------------------- | --------- | ------------------------------------ |
| Upload max files     | 50        | `apps/api/src/config.ts`             |
| Upload max file size | 1 GB      | `apps/api/src/config.ts`             |
| Worker poll          | 3s        | `run-scheduler.ts`                   |
| Stale lease          | 5 min     | `run-scheduler.ts`                   |
| Max videos/band      | 64        | `packages/matching/src/run/types.ts` |
| Max candidate pairs  | 5000      | `packages/matching/src/run/types.ts` |
| Frame cache          | 48 videos | `packages/matching/src/run/types.ts` |

---

## 12. R2 path conventions

| Path pattern                       | Contents                             |
| ---------------------------------- | ------------------------------------ |
| `videos/tmp/{uuid}.mp4`            | Staging upload (deleted after claim) |
| `videos/{contentHash}.mp4`         | Canonical video blob                 |
| `frames/{contentHash}/{index}.jpg` | Sample frame JPEGs (24 per video)    |

**File:** `packages/matching/src/ingest/paths.ts`

---

## 13. Related docs

| Document                                                                             | Content                                                         |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| [matching-confidence.md](./matching-confidence.md)                                   | Algorithm history, fingerprint versions, gates, SSIM, band-join |
| [canonical-group-leader-matching-plan.md](./canonical-group-leader-matching-plan.md) | Leader election design (implemented)                            |
| [architecture-plan.md](./architecture-plan.md)                                       | Broader system design                                           |
| [test-matrix.md](./test-matrix.md)                                                   | Test cases including debug rematch (TC-11f)                     |
| `apps/api/README.md`                                                                 | Routes, Fly deployment, worker model                            |
