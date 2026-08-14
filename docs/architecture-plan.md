# Framekin — Architecture Plan

> **Status:** Historical design notes. The **implemented demo contract** lives in [`apps/api/README.md`](../apps/api/README.md): multipart `POST /upload` → **200**, separate API + worker processes, `GET /health` (no `/upload-token`, `/upload/complete`, or Vercel Workflows). Prefer the API README + matching package docs when reading the current implementation.

Plan for implementing the Framekin video demo behavior: ingest MP4s, bucket them into canonical aspect ratios, and detect the same underlying creative across aspect-ratio variants.

**Stack:** Next.js 16 · TypeScript 6 · Neon (Postgres) · Cloudflare R2 · Vercel/Next.js Workflows · optional Vercel Python Sandboxes

**Design posture:** Optimize for **correctness of perceptual matching** over infrastructure novelty. Exact SHA-256 dedup is a database invariant; multi-crop visual fingerprints handle reframing; Workflows isolate durable async media work from the upload request.

### Locked implementation constraints

1. **Match confidence is visual-primary** — brief forbids filenames/metadata as match signals. Optional audio bonus only after visual gates pass.
2. **Matching is content-based, not duration-based** — unequal / trimmed lengths must still match if they share underlying footage. Duration must never gate eligibility or decide a match.
3. **`blob_pathname` is canonical** — Blob URLs may be regenerated; content-addressed paths are stable. Store `blob_url` only as optional convenience.
4. **Workflows receive `{ runId }`** — not bare `videoIds` — for auditability and re-run semantics.
5. **Metadata is optional EAV `videos_metadata`** — may store normalized tags for debug/UI; **must not** affect `/match` or confidence (visual-only brief). `duration_ms` stays on `videos` for probe/display and sample timestamps only — not a match predicate.
6. **Temp Blob then claim** — write `videos/tmp/{uuid}.mp4` first; move to `videos/{hash}.mp4` only after winning Neon insert; losers delete temp only.
7. **Typed terminal vs infra errors** in `analyzeVideoStep` — corrupt/unsupported media → `failed`; timeouts/DB/Blob 5xx → retry.
8. **Proportional / aligned temporal matching** — sliding-window subsequence alignment for unequal lengths; compare overlap, not absolute ms or equal duration.
9. **Matching is strictly cross-bucket** — same creative across different `ratio_bucket` values only; never return another video in the query’s own bucket; `Other` never participates.
10. **Match signal is visual-primary** — not filenames or metadata. Soft tags may be stored for debugging/UI but **must not** decide matches. Robust to reframing, blur-padding, overlays, and brightness changes.
11. **Audio is optional** — reasonable additional signal when present on both sides; never required; do not assume a soundtrack exists.

---

## 0. Explicit v1 choices (from review)

| Keep                                        | Change from earlier draft                                                        |
| ------------------------------------------- | -------------------------------------------------------------------------------- |
| Blob + Neon + Workflows                     | **Drop counting Bloom / Runtime Cache dedup from v1**                            |
| `202` upload + polling                      | **Multi-crop pHash** (global pHash alone is too weak for cross-ratio crops)      |
| SAR-aware DAR + `Other` excluded            | **Direct-to-Blob** for browser/large files; smaller limit on multipart curl path |
| Versioned fingerprints                      | **Precompute `video_matches` edges** after analysis                              |
| Narrow `MediaAnalyzer` + optional Sandboxes | **Bounded metadata allowlist** (no arbitrary raw ffprobe dump)                   |
| Per-video idempotent steps                  | Pass **`runId`**; fail per video, not the whole batch                            |

---

## 1. Product requirements

### Behavior (reference demo)

- Accept uploaded MP4s.
- Classify each video into canonical aspect buckets:
  - `9:16` · `1:1` · `4:5` · `16:9`
  - ±1% tolerance on **display aspect ratio (DAR)**
  - Non-conforming → `Other` (excluded from creative matching)
- **Same-creative match:** two videos match when they share the **exact same underlying content** and differ only in size / framing (plus light visual variations).
  - Sample set: the `1:1` cut is the `9:16` with **edges blurred to pad square**; `4:5` and `16:9` are the same content **reframed/cropped**. Those must link across buckets.
  - An unrelated clip must **not** match.
- **`GET /match?video_id=`** returns the other uploaded videos that are the same source as that one, each with a **confidence** score.
  - Based on **actual visual content** as the primary signal — not filenames or metadata.
  - Must be robust to **reframing**, **padding** (e.g. blurred bars), **overlays**, and **brightness** changes.
  - **Trimmed / different-length** cuts of the same source must still match (shared footage, not equal duration).
  - **Audio** is an optional additional signal if present; do not assume it exists.
  - How the visual signal is derived is an implementation choice (we use multi-crop pHash + temporal alignment; optional audio fingerprint when both have audio).
- **Strictly cross-bucket:** a query returns the same creative reframed into **other** buckets, never a second cut in the query’s own bucket.
  - Matching a `9:16` yields its `1:1` / `4:5` / `16:9` siblings — **never** another `9:16`.
- Filename-stem grouping is an **oracle for validation only** — never used in production matching logic.

### API contract

| Method   | Path               | Purpose                                                                                                       |
| -------- | ------------------ | ------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/upload`          | Multipart convenience (curl). Size-bounded. Dedup + Blob + Neon + start workflow → **202**.                   |
| `POST`   | `/upload-token`    | Browser path: issue client upload token / allowed pathname.                                                   |
| `POST`   | `/upload/complete` | After direct Blob upload: claim hash, Neon insert, start workflow → **202**.                                  |
| `GET`    | `/videos`          | List uploaded videos (includes `processing` / `other` / `failed`).                                            |
| `GET`    | `/match?video_id=` | Other uploaded videos that are the **same source** (cross-bucket), each with confidence. Visual content only. |
| `DELETE` | `/videos/<id>`     | Remove Neon row + Blob object (+ cascade match edges).                                                        |
| `GET`    | `/api/health`      | Cheap readiness (no FFmpeg / Blob / DB / workflow).                                                           |

#### Example: `GET /videos`

```json
[
  {
    "video_id": "59936273",
    "width": 576,
    "height": 1024,
    "aspect_ratio": "9:16",
    "ratio_bucket": "9:16",
    "filename": "…__AS_9-16.mp4"
  },
  {
    "video_id": "30075217",
    "width": 1470,
    "height": 630,
    "aspect_ratio": "7:3",
    "ratio_bucket": "Other",
    "filename": "Cinematic_Ultrawide_Brand_Ad.mp4"
  }
]
```

Notes:

- `aspect_ratio` = measured / simplified display ratio (can be non-canonical, e.g. `7:3`).
- `ratio_bucket` = canonical label or `Other`.
- `video_id` = opaque numeric string (not derived from filename).

#### Example: `GET /match?video_id=59936273`

```json
[
  {
    "video_id": "63223598",
    "filename": "…__AS_4-5.mp4",
    "confidence": 0.97
  },
  {
    "video_id": "63223501",
    "filename": "…__AS_1-1.mp4",
    "confidence": 0.96
  }
]
```

#### Example upload (curl convenience)

```bash
curl -X POST https://<host>/upload \
  -F "files=@…__AS_9-16.mp4" \
  -F "files=@…__AS_1-1.mp4" \
  -F "files=@…__AS_4-5.mp4" \
  -F "files=@AI_Ad_Agency_Video_Creation.mp4" \
  -F "files=@Cinematic_Ultrawide_Brand_Ad.mp4"
```

Expected: three Cadence variants form one creative group; others separate / `Other` as appropriate.

Practical multipart limit for the Route Handler path: **~25–50 MB per file** (document clearly). Browser uses direct Blob upload for larger files.

---

## 2. High-level architecture

```text
Browser (preferred for large files)
  -> POST /upload-token
  -> direct PUT to Cloudflare R2 (presigned URL)
  -> POST /upload/complete { blobUrl, pathname, filename, size }
       -> stream/hash from Blob (or trust + verify)
       -> INSERT ... ON CONFLICT (content_hash) DO NOTHING
       -> if new: Neon row status=processing; start(analyzeRunWorkflow, [{ runId }])
       -> if conflict: delete temp Blob if any; return existing video_id
       <- 202

curl (convenience)
  -> POST /upload (multipart, size-bounded)
       -> sha256 -> Neon unique claim -> Blob put videos/{hash}.mp4
       -> start workflow
       <- 202

analyzeRunWorkflow ("use workflow")
  -> bounded batches of analyzeVideoStep(videoId)  // allSettled / catch → failed
  -> matchRunStep(runId)  // candidates → multi-crop verify → persist video_matches
  -> finalizeRunStep(runId)

GET /videos          Neon
GET /match?video_id  indexed query on video_matches
DELETE /videos/:id   Neon (+ cascade) + Blob
```

### Responsibility split

| Concern                                      | Store / service                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| MP4 bytes                                    | **Cloudflare R2** (`blob_pathname` canonical)                                    |
| Rows, fingerprints, exact dedup, match edges | **Neon** (`videos`, `video_matches`, `analysis_runs`)                            |
| Soft container tags                          | **Neon `videos_metadata`** EAV — optional storage; **not** used in match scoring |
| Durable async orchestration                  | **Workflows** (`withWorkflow`, `"use workflow"` / `"use step"`)                  |
| Heavy media                                  | FFmpeg in step **or** Python Sandbox behind `MediaAnalyzer`                      |
| UI + API                                     | Next.js 16 App Router (TypeScript 6)                                             |

**Dedup ≠ creative match**

- `UNIQUE(content_hash)` → identical **file** dedup (only deployed mechanism in v1).
- Multi-crop pHash + temporal gates → same **underlying visual content** across **different** aspect buckets (crop / blur-pad / overlays / brightness).
- **Never** link two videos that share the same `ratio_bucket` (product rule).
- Filenames and metadata are **not** match signals. Audio is **optional** and must not be assumed.

**Why workflows**

- Upload returns 202; analysis is finite, retryable, observable.
- Per-video failure isolation; Neon is product state.
- No Redis/BullMQ for this project.

---

## 3. Data model (Neon)

Split **identity / media geometry / fingerprints** from **soft container metadata** so the matcher and list APIs stay lean, and tag fields can evolve without widening `videos`.

### Part A — core media (`videos` + runs + matches)

```sql
CREATE TABLE analysis_runs (
  id           text PRIMARY KEY,
  status       text NOT NULL,  -- queued | processing | complete | failed
  started_at   timestamptz,
  completed_at timestamptz,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE videos (
  id                   text PRIMARY KEY,
  upload_run_id        text REFERENCES analysis_runs(id),
  filename             text NOT NULL,
  content_hash         text NOT NULL UNIQUE,
  blob_pathname        text NOT NULL,        -- canonical storage key
  blob_url             text,                 -- convenience; may be refreshed
  width                integer,
  height               integer,
  rotation             integer,              -- display rotation degrees
  sar_num              integer,
  sar_den              integer,
  display_aspect_ratio numeric,
  aspect_ratio         text,                 -- simplified label e.g. "7:3"
  ratio_bucket         text,                 -- canonical or Other
  duration_ms          integer,              -- structural; sample timestamps / display — not a match gate
  status               text NOT NULL,        -- processing | ready | other | failed
  fingerprint          jsonb,                -- multi-crop samples (see §5)
  fingerprint_version  text,                 -- perceptual hash algorithm + sample layout (matcher)
  analysis_version     text,                 -- DAR/probe/metadata extraction pipeline rev (not matcher)
  analyzed_at          timestamptz,
  error                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),

  CHECK (status IN ('processing', 'ready', 'other', 'failed')),
  CHECK (
    ratio_bucket IS NULL
    OR ratio_bucket IN ('9:16', '1:1', '4:5', '16:9', 'Other')
  )
);

CREATE TABLE video_matches (
  video_a_id          text NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  video_b_id          text NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  fingerprint_version text NOT NULL,
  visual_score        numeric NOT NULL,
  confidence          numeric NOT NULL,  -- visualScore (+ optional audio bonus after gates)
  matched             boolean NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (video_a_id, video_b_id, fingerprint_version),
  -- Insertion MUST order ids: a = min(id1,id2), b = max(id1,id2)
  CHECK (video_a_id < video_b_id)
);

CREATE INDEX videos_status_idx ON videos (status);
CREATE INDEX videos_ratio_bucket_idx ON videos (ratio_bucket);
CREATE INDEX videos_upload_run_idx ON videos (upload_run_id);
CREATE INDEX video_matches_a_idx ON video_matches (video_a_id) WHERE matched;
CREATE INDEX video_matches_b_idx ON video_matches (video_b_id) WHERE matched;
```

### Part B — soft metadata (`videos_metadata`, EAV)

1:N key/value rows per video. More useful than fixed columns when we do not know which tags will show up; scoring still uses a **code allowlist**, not every stored key.

```sql
CREATE TABLE videos_metadata (
  id         text PRIMARY KEY,
  video_id   text NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  key        text NOT NULL,   -- normalized name, e.g. creation_time | artist | title
  value      text NOT NULL,   -- normalized string form (parse in app when comparing)
  created_at timestamptz NOT NULL DEFAULT now(),

  UNIQUE (video_id, key)
);

CREATE INDEX videos_metadata_video_idx ON videos_metadata (video_id);
CREATE INDEX videos_metadata_key_idx ON videos_metadata (key);
```

| Concern                   | Rule                                                              |
| ------------------------- | ----------------------------------------------------------------- |
| Flexibility               | New tags = new rows; no `ALTER TABLE` for each probe field        |
| Typing                    | Store normalized `text`                                           |
| Dedup of keys             | `UNIQUE (video_id, key)` — upsert on analyze                      |
| What we store             | Extractor allowlist only (normalized keys we understand)          |
| What we score in `/match` | **Nothing from this table in v1** (visual-only brief)             |
| What we never store       | Raw ffprobe dumps, binary blobs, unbounded JSON documents         |
| Duration                  | Stays on **`videos.duration_ms`** (structural), not as an EAV row |

```ts
type VideosMetadataRow = {
  id: string;
  videoId: string;
  key: string;
  value: string;
};
```

Why EAV over wide columns: optional storage for unknown tags without migrations. **Matching does not read this table in v1** (visual-only brief).

On analyze success: upsert `videos`, optionally upsert metadata rows for debugging. Soft tags never flow into `video_matches.confidence`. Delete of `videos` cascades metadata + match edges.

| Table             | Owns                                                            |
| ----------------- | --------------------------------------------------------------- |
| `videos`          | Identity, Blob path, DAR/bucket, duration, status, fingerprints |
| `videos_metadata` | Normalized `(key, value)` soft tags (EAV)                       |
| `video_matches`   | Precomputed pair edges                                          |
| `analysis_runs`   | Batch / workflow audit                                          |

### Exact-file dedup (v1)

```text
sha256
  -> INSERT ... ON CONFLICT (content_hash) DO NOTHING
  -> if inserted: ensure Blob at videos/{hash}.mp4 + workflow
  -> if conflict: return existing video_id
```

### Concurrent upload race (orphan / wrong delete)

If two identical files arrive concurrently and both write **directly** to `videos/{hash}.mp4`, the loser can delete the winner’s object when cleaning up. **Always use a temp pathname first:**

```text
1. Upload / write bytes to videos/tmp/{uuid}.mp4
2. Compute sha256 (stream from temp or from upload buffer)
3. INSERT ... ON CONFLICT (content_hash) DO NOTHING RETURNING id
4. Winner: COPY/move temp → videos/{hash}.mp4; set blob_pathname; start workflow
5. Loser: DELETE only videos/tmp/{uuid}.mp4; return existing video_id
```

Never delete `videos/{hash}.mp4` from a losing concurrent request. Document this in the README as a short “upload race” note.

### Bloom filter — discussed, not shipped in v1

Postgres has a contrib [`bloom`](https://www.postgresql.org/docs/current/bloom.html) **index AM** (planner optimization). An application counting Bloom in Runtime Cache was considered as a negative cache. **Neither is the v1 dedup path.**

Reasons to omit the app Bloom from the deployed demo:

- `UNIQUE(content_hash)` is already correct and cheap at this corpus size.
- Runtime Cache is regional/ephemeral — not globally coherent app state.
- CBF adds mutation coordination, rebuilds, delete races, and region locality for little gain.

**README phrasing:**

> Exact dedup is enforced by a unique SHA-256 content hash in Neon. I intentionally omitted a probabilistic membership cache from the deployed demo because indexed exact lookup is sufficient at this dataset size. At larger ingest volume, a regional negative cache or Bloom-based prefilter could reduce lookup load, while Neon would remain authoritative.

---

## 4. Aspect-ratio classification

Use **display** geometry, including **rotation** and SAR:

1. Read width, height, sample aspect ratio, and rotation from `ffprobe`.
2. Swap width/height when display rotation is 90° or 270°.
3. Compute:

\[
DAR = \frac{width \times SAR_{num}}{height \times SAR_{den}}
\]

Absent SAR → `1:1`.

```ts
const CANONICAL = {
  "9:16": 9 / 16,
  "1:1": 1,
  "4:5": 4 / 5,
  "16:9": 16 / 9,
} as const;

function ratioBucket(dar: number): "9:16" | "1:1" | "4:5" | "16:9" | "Other" {
  for (const [name, expected] of Object.entries(CANONICAL)) {
    if (Math.abs(dar - expected) / expected <= 0.01) {
      return name as keyof typeof CANONICAL;
    }
  }
  return "Other";
}
```

Measured label via capped rational approximation (e.g. `simplifyRatio(dar, { maxDenominator: 100 })`) so `2.333…` presents as `7:3`. Canonical bucketing stays numeric + tolerance.

Status: terminal non-canonical videos use `status = 'other'` (not `ready`). They appear in `GET /videos` but are excluded from matching.

---

## 5. Same-creative detection

### Product definition

Two videos match when they contain the **exact same underlying content** and differ only in **size / framing** (plus light visual variations such as overlays or brightness).

`GET /match?video_id=<id>` returns those other uploads (same source), each with a confidence score.

| Transformation                                            | Expected                                            |
| --------------------------------------------------------- | --------------------------------------------------- |
| Reframe / crop (`9:16` ↔ `4:5` / `16:9`)                  | Match                                               |
| Blur-pad to square (`9:16` ↔ `1:1`)                       | Match                                               |
| Overlays / captions / light UI chrome                     | Still match if core content aligns                  |
| Trimmed / different length, same footage                  | Match (content overlap, not equal duration)         |
| Brightness / mild grade changes                           | Still match                                         |
| Unrelated clip                                            | No match                                            |
| Two different creatives both `9:16`                       | **No match** (same-bucket forbidden — product rule) |
| Two visually identical files both `9:16` (e.g. re-encode) | **No match** — intentional; cross-bucket only       |

**Cross-bucket is a product rule, not a matcher limitation.** Two same-bucket uploads that look identical will not link via `/match` even if perceptually the same file. README should call this out so reviewers do not flag it as a bug.

**Signal source (brief):** **visual content is primary** — every sample-set variation is visual. **Not** filenames, **not** metadata, **not** duration equality. **Audio** may be used as an optional secondary signal when present on both sides; never assume a track exists. Derivation method is ours to choose.

**Strictly cross-bucket:**

```text
eligible pair =
  both status = ready
  AND both ratio_bucket IN ('9:16','1:1','4:5','16:9')  -- never Other
  AND ratio_bucket_a != ratio_bucket_b                    -- never same bucket
```

`GET /match?video_id=` for a `9:16` returns only siblings in `1:1` / `4:5` / `16:9` — never another `9:16`.

Enforce at **candidate generation**, when **persisting** `video_matches`, and again when **serving** `/match` (defense in depth).

### `/match` semantics: direct pairwise siblings (not full group)

`video_matches` stores **pairwise** edges `(video_a, video_b)` with `CHECK (video_a_id < video_b_id)`. Connected components can still exist transitively (A↔B, B↔C), but **`GET /match?video_id=A` returns only videos with a direct matched edge to A** — not every member of A’s creative component.

| Semantic                                                | v1 behavior                                                                            |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Brief: “other uploaded videos that are the same source” | Direct cross-bucket siblings with persisted edge + confidence                          |
| Full creative group (A→B→C transitive)                  | Optional UI/README extension via connected-components query; not required for `/match` |

If the UI wants “show whole group,” run connected components over `matched` edges separately; do not change `/match` to imply transitive closure unless product asks for it.

### Biggest risk (and mitigation)

A single global pHash on a square-normalized full frame is **too weak** for crop, pad, overlay, and grade variants.

**pHash is a cheap candidate signal. Multi-crop / center-weighted region matching is the verifier.** Full method history, external inspirations (AWS, SSIM, videohash, duplicate-finder), and version changelog: [matching-confidence.md](./matching-confidence.md).

| Variation           | Mitigation                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crops (4:5, 16:9)   | L/C/R or T/C/B region pairs                                                                                                                                                 |
| Blur-pad (1:1)      | **Center-weight heavily** — blurred pad bars are hash noise; down-weight or exclude full-frame + edge regions when one side is `1:1` and the other is tall (`9:16` / `4:5`) |
| Overlays / captions | Center + mid regions; avoid relying solely on full-frame edges                                                                                                              |
| Brightness / grade  | Grayscale + light normalization (e.g. histogram stretch / mean-std) before hash                                                                                             |

### Matching ladder

> **Canonical current pipeline:** [matching-confidence.md](./matching-confidence.md) (`FINGERPRINT_VERSION` = `v9-ssim16-edge-bands-24`). Prefer that doc for sample count, hash size, bands, SSIM, and gates.

```text
1. Sample 24 frames across 5%–95%; persist JPEGs to R2 (`video_frames`)
2. Per sample: multi-crop 16×16 dual hashes + entropy/edge-density tags
3. Upsert Hamming LSH match_bands; candidates = band co-occurrence ∩ cross-bucket
4. Center/strip prefilter → temporal align → hash hard gates → SSIM verify on centers
5. If gates pass: confidence = visualScore (+ optional unused audio bonus)
6. Persist cross-bucket edges under current fingerprint_version
```

### Optional audio (secondary)

Audio is a **reasonable additional signal**, not a dependency.

| Case                                       | Behavior                                                              |
| ------------------------------------------ | --------------------------------------------------------------------- |
| Both videos have usable audio              | Optional Chromaprint / spectral fingerprint; use as soft support only |
| One or both muted / no audio stream        | Skip audio entirely; visual decision stands                           |
| Audio conflicts but visuals strongly match | Prefer visual (re-exports often replace or strip audio)               |

```text
if visualHardGatesPass:
  audioBonus = audioAgreementScore if bothHaveUsableAudio else 0
  confidence = min(visualScore + audioBonus, 1.0)
  persist matched edge
else:
  no match   // audio cannot override failed visual gates
```

Do **not** structure as `confidence = visualScore + audioBonus` where a high audio score pushes a borderline visual past the gate. Gates first, bonus second.

Do **not** build the happy path around audio — the sample set’s variations are all visual (reframe, blur-pad, etc.).

### Duration is not a match signal

Matching is **content-based**, not duration-based. Two clips drawn from the same source should still match if one is trimmed or a different length, as long as they share the same underlying footage — **equal durations are not required**.

```text
duration → optional weak sort hint for UX only (or omit entirely)
duration → NEVER eligibility filter, hard exclude, or confidence input
```

Temporal logic must find a **shared subsequence** (best alignment / sliding window over samples), not assume `t_i` lines up only when `duration_a ≈ duration_b`.

### Temporal coverage (overlap alignment, not equal length)

Samples are taken at proportional positions within each video (5%–95%). When lengths differ (trim / outro), compare via **best temporal alignment** over sample fingerprints — e.g. sliding-window best offset on normalized positions or sample indices — so a shorter clip can match a contiguous subsequence of a longer one.

“Coverage” is measured on the **aligned overlap window**, not on total sample count (12) or full timeline length. Example: a 20s clip inside a 60s video may only overlap 4 of the longer video’s 12 samples — threshold is **≥60% of overlap samples**, not “≥7 of 12 globally.”

Fingerprint payload shape:

```ts
type DualHash = { dct: string; whash: string };

type FrameFingerprint = {
  tMs: number;
  fullFrame: DualHash;
  centerCrop: DualHash;
  middleBand: DualHash;
  regions: [DualHash, DualHash, DualHash]; // L/C/R or T/C/B
};

// fingerprint jsonb = FrameFingerprint[]
// fingerprint_version = "v7-portrait-strips-12"
```

### Hard gates and confidence

```text
if visualHardGatesPass:
  confidence = min(visualScore + optionalAudioBonus, 1.0)
else:
  no match
```

Filenames and container metadata must not decide a match. Equal duration is not required. Audio must not be assumed present.

`GET /match` may include **`filename` for display only** — it is not a match signal. README should say so explicitly.

### Soft metadata (EAV — store, do not match on)

Rows may still live in **`videos_metadata`** as `(video_id, key, value)` for debugging, UI, or future analytics.

**They are not part of `GET /match` scoring.** The brief requires visual content only.

- **Extractor allowlist** — which probe tags may be normalized and stored.
- **Scorer allowlist for matching** — **empty in v1** (no meta in confidence).

`duration_ms` remains on **`videos`** for probe/display and for computing sample timestamps — **not** as a match predicate.

```ts
// Match path ignores videos_metadata entirely in v1
// Duration inequality does not block or decide matches
if (visualHardGatesPass) {
  confidence = Math.min(visualScore + optionalAudioBonus, 1.0);
}
```

### Precomputed matches

After a run’s videos are analyzed:

```text
matchRunStep
  -> candidate pairs: ready, non-Other, **different ratio_bucket**
  -> multi-crop visual verify (brightness-normalized)
  -> upsert video_matches with ordered (minId, maxId) only if buckets still differ
     confidence = visualScore
```

Upserts are keyed on `(video_a_id, video_b_id, fingerprint_version)`. Retries may recompute already-persisted edges; that is fine at this scale because multi-crop pHash is **deterministic** (same inputs → same `visual_score`). Always enforce `a < b` in application code before upsert so the CHECK constraint never surprises you.

`GET /match?video_id=` is a cheap indexed read of **direct** `matched` edges for that id, then **filter response** so every returned row has `ratio_bucket != query.ratio_bucket`. Same-bucket edges must not exist; the filter is a safety net. Does not expand to transitive group members unless a separate group API/UI is added.

Filename stems: **tests/oracle only** (assert Cadence cross-bucket links; assert no same-bucket hits; assert unrelated ads do not link; assert match path ignores metadata/filenames).

---

## 6. Media analysis adapter

```ts
type AnalyzeVideoInput = {
  videoId: string;
  blobPathname: string;
  blobUrl: string;
  fingerprintVersion: "v1-multicrop-phash-12";
  sampleCount: number;
};

type AnalyzeVideoResult = {
  videoId: string;
  status: "ready" | "other" | "failed";
  error?: string;
  width?: number;
  height?: number;
  rotation?: number;
  sar?: { numerator: number; denominator: number };
  displayAspectRatio?: number;
  aspectRatioLabel?: string;
  ratioBucket?: "9:16" | "1:1" | "4:5" | "16:9" | "Other";
  durationMs?: number;
  /** Soft tags → upserted as videos_metadata (key, value) rows. */
  metadata?: Array<{ key: string; value: string }>;
  samples?: FrameFingerprint[];
};
```

Default path: download from Blob → ffprobe (rotation + DAR + allowlisted tags) → if canonical, extract frames → multi-crop pHash → Neon update → delete temps.

Sandbox path (optional): same JSON contract inside a workflow step; snapshot with Python + ffmpeg + Pillow + ImageHash. Happy path must work without sandboxes. Even if Sandboxes are never used in the demo, keep a **type-level contract test** that `AnalyzeVideoInput` / `AnalyzeVideoResult` stay aligned with the local adapter (cheap insurance).

---

## 7. Durable async processing (Workflows)

Configure with `withWorkflow()` from `workflow/next`. Start via `start()` from `workflow/api`.

```ts
export async function analyzeRunWorkflow(input: { runId: string }) {
  "use workflow";

  const videoIds = await loadVideoIdsForRunStep(input.runId);

  // Bounded fan-out; one failure must not fail the batch
  // Batch size 3: tuned for ffmpeg subprocess memory / CPU, not Workflow SDK limits
  for (const batch of chunks(videoIds, 3)) {
    await Promise.allSettled(batch.map((videoId) => analyzeVideoStep(videoId)));
  }

  await matchRunStep(input.runId);
  await finalizeRunStep(input.runId);
}

async function analyzeVideoStep(videoId: string) {
  "use step";
  try {
    // no-op if already analyzed for fingerprint_version
    const result = await mediaAnalyzer.analyze(videoId);
    await persistAnalysisResult(videoId, result); // ready | other | failed
  } catch (err) {
    if (isTerminalMediaError(err)) {
      await persistFailed(videoId, err); // do not throw
      return;
    }
    throw err; // infra → Workflow step retry
  }
}

async function matchRunStep(runId: string) {
  "use step";
  await computeAndPersistMatchesForRun(runId);
}
```

### Terminal vs infra errors (load-bearing)

Under-classifying infra as terminal silently turns retriable failures into permanent `failed`. Be explicit:

| Terminal (persist `failed`, no retry)                          | Infra (rethrow → step retry)                |
| -------------------------------------------------------------- | ------------------------------------------- |
| ffprobe parse failure / corrupt MP4                            | Blob download timeout                       |
| Unsupported / undecodable codec                                | Blob 5xx / network blip                     |
| Zero-duration / empty media                                    | Neon connection drop / deadlock             |
| Deterministic analyzer bug on this file after N local attempts | OOM / sandbox provision failure (transient) |

Encode this as a typed error hierarchy (`TerminalMediaError` vs `InfraError`) so `markFailedIfTerminal` is not an ad-hoc string match.

```ts
await start(analyzeRunWorkflow, [{ runId }]);
return Response.json({ runId, video_ids }, { status: 202 });
```

| Step                                                        | Side effects                         | Retry                            |
| ----------------------------------------------------------- | ------------------------------------ | -------------------------------- |
| Route: temp Blob → Neon claim → move to `videos/{hash}.mp4` | Before workflow                      | Loser deletes **temp only**      |
| `analyzeVideoStep`                                          | Probe / frames / Neon                | Retry infra; terminal → `failed` |
| `matchRunStep`                                              | Deterministic upsert `video_matches` | Safe to recompute on retry       |
| `finalizeRunStep`                                           | Run status complete                  | Safe to repeat                   |

Idempotency: `(video_id, fingerprint_version)`; missing row after DELETE → no-op.

Client: poll `GET /videos` until not `processing`; `GET /match` uses persisted edges for `ready` videos.

---

## 8. Upload / delete flows

### Browser (preferred for large files)

```text
POST /upload-token → client uploads to Blob
POST /upload/complete → hash/claim → Neon → start(analyzeRunWorkflow, [{ runId }]) → 202
```

R2 supports direct client uploads via presigned PUT URLs specifically for larger files; avoid shipping up to 25×100 MB through a single Route Handler body.

### Curl multipart (acceptance convenience)

1. Validate MP4; max files ~25; max size **25–50 MB** per file (document).
2. Write to `videos/tmp/{uuid}.mp4` → sha256.
3. `INSERT … ON CONFLICT DO NOTHING`; winner moves to `videos/{hash}.mp4`; loser deletes **temp only**.
4. Attach `upload_run_id`; `start(analyzeRunWorkflow, [{ runId }])` → **202**.
5. On conflict: return existing `video_id` (no new workflow unless reanalyze of `failed`).

### Delete

1. Delete Blob by `blob_pathname`.
2. Delete Neon video row (match edges cascade).
3. Return `{ deleted: "<id>" }`.

---

## 9. Deployment

**Primary: Vercel** (Blob + Workflows + optional Sandboxes).

| Piece      | Notes                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| Next.js 16 | `withWorkflow(nextConfig)`                                                                                                |
| Env        | `DATABASE_URL`, `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, sandbox creds if used             |
| Health     | `/api/health` only (no FFmpeg / Blob / DB / workflow). Optional local-only deep probe is fine; not required for the demo. |

Runtime Cache is **not** required for v1 product correctness.

---

## 10. Explicit non-goals (v1)

- Counting Bloom / Runtime Cache membership filter (document as scale path only).
- Redis / BullMQ.
- GCS sample library (upload-driven).
- Storing MP4 bytes or unbounded raw ffprobe in Neon.
- GPS/location scoring unless samples demand it.
- CLIP/DINO/ORB as required (optional after multi-crop works).
- Hard-requiring metadata for matches; metadata-only matches.
- Blocking upload on full analysis.
- Kubernetes / Kafka / multi-service deploy.

---

## 11. Build order

1. Neon + Blob + minimal `videos` / `videos_metadata` / `analysis_runs` tables.
2. Multipart `/upload` (size-bounded) + exact `content_hash` dedup via Neon only.
3. `withWorkflow()` + no-op workflow started from upload.
4. `ffprobe`: rotation-aware DAR, measured ratio, canonical bucket, `other` status.
5. Deterministic frame extraction + **multi-crop pHash**.
6. Visual candidate scoring + temporal hard gates.
7. `matchRunStep` → persist `video_matches`; `GET /match` reads edges.
8. `GET /videos`, `DELETE`, direct Blob `/upload-token` + `/upload/complete`.
9. Optional: extract EAV metadata for UI/debug (not wired into match).
10. UI: upload, poll processing, buckets, matches, errors.
11. Python Sandbox adapter only if function/runtime limits require it (keep type-level `MediaAnalyzer` contract test either way).
12. Bloom filter **only** if explicitly requested or everything else is done.
13. README: visual-primary matching; multi-crop + center-weight for blur-pad; cross-bucket product rule; `/match` = direct siblings; overlap-relative gates; temp-Blob race; terminal vs infra; omit Bloom.

---

## 12. README talking points

- **Visual-primary match:** not filenames, metadata, or duration equality; optional audio only after visual gates; robust to reframe, blur-pad, overlays, brightness; trimmed same-source clips via subsequence alignment.
- **Cross-bucket product rule:** two same-bucket uploads never link via `/match` — even if visually identical (re-encode). Intentional, not a bug.
- **`/match` semantics:** direct pairwise cross-bucket siblings only; transitive group (A→B→C) is optional UI via connected components, not implied by `/match`.
- **Blur-pad (`1:1`):** center region hashes dominate; down-weight full-frame / edge regions when pairing with tall sources.
- **Multi-crop fingerprints:** candidates + region/center verify; overlap-relative coverage (≥60% of aligned window).
- **Upload race:** temp `videos/tmp/{uuid}` → Neon claim → move to `videos/{hash}`; losers delete temp only.
- **Workflows:** `{ runId }`; batch size 3 for ffmpeg subprocess bounds; typed **terminal vs infra** errors.
- **Blob + Neon:** bytes vs index; `blob_pathname` canonical; direct client upload for large files.
- **EAV metadata:** optional store; ignored by `/match`. **`filename` in responses is display-only.**
- **Sandbox adapter:** optional scale-out; same typed I/O contract as local FFmpeg.

One-liner:

> Matching is derived primarily from visual content—multi-crop perceptual hashes with brightness normalization and temporal subsequence alignment—so reframes, blur-padding, overlays, brightness changes, and unequal/trimmed lengths still link the same source across aspect buckets. Audio is an optional secondary signal when present; filenames, metadata, and duration equality are not used.

---

## 13. Open knobs

| Knob                               | Starting value                                                           |
| ---------------------------------- | ------------------------------------------------------------------------ |
| Frame samples                      | **24** between 5%–95% (see matching-confidence.md)                       |
| Fingerprint version                | `v9-ssim16-edge-bands-24`                                                |
| Match: overlap coverage            | ≥60% of samples **in aligned overlap window** (not fixed 7/12 global)    |
| Match: distinct samples in overlap | ≥2–3                                                                     |
| Blur-pad pairing                   | centerCrop / center region weighted; down-weight edges when `1:1` ↔ tall |
| `/match` semantics                 | Direct pairwise siblings; not transitive group closure                   |
| Match scope                        | Cross-bucket only; never same-bucket; never `Other`                      |
| Edge id ordering                   | always `min(id), max(id)` before upsert                                  |
| Analyze errors                     | `TerminalMediaError` vs `InfraError`                                     |
| Upload Blob path                   | `videos/tmp/{uuid}` → `videos/{hash}.mp4` after claim                    |
| Confidence                         | visual gates first; then `min(visualScore + audioBonus, 1.0)`            |
| Audio                              | Optional; after visual gates only; skip when missing                     |
| Duration                           | Not a match signal; subsequence alignment                                |
| Metadata                           | EAV optional; ignored by `/match`                                        |
| Blob identity                      | `blob_pathname` canonical                                                |
| Workflow input                     | `{ runId }`                                                              |
| Workflow batch size                | 3 (ffmpeg subprocess memory/CPU, not Workflow limit)                     |
| Multipart max file size            | 25–50 MB                                                                 |
| Direct Blob                        | browser / large files                                                    |
| Max files / batch                  | 25                                                                       |
| Idempotent re-upload               | Return existing `video_id`                                               |
| Upload response                    | `202` + `runId` + poll                                                   |
