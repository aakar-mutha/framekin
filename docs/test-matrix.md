# Test matrix

Canonical list of media test cases for Framekin's cross-aspect creative matcher, plus how to generate, upload, and verify them.

**Related docs:** [matching-confidence.md](./matching-confidence.md) (algorithm history + failure modes), [architecture-plan.md](./architecture-plan.md) (API contract + product rules).

---

## Product rules (every test must respect these)

| Rule                        | What to verify                                                              |
| --------------------------- | --------------------------------------------------------------------------- |
| **Cross-bucket only**       | A `9:16` matches `1:1` / `4:5` / `16:9` siblings — **never** another `9:16` |
| **Visual signal only**      | Filenames and metadata are not match inputs (stems are oracle labels only)  |
| **Same underlying content** | Reframe, blur-pad, crop, light brightness/overlay edits → **match**         |
| **Different creative**      | Unrelated clips → **no match** (confidence gates fail)                      |
| **Canonical buckets**       | `9:16`, `1:1`, `4:5`, `16:9` (±1% DAR); everything else → `Other`           |
| **`Other` excluded**        | Ultrawide / non-canonical ratios land on shelf, not in groups               |
| **Trim tolerance**          | Shorter/longer cuts of the same footage still match (sliding alignment)     |
| **Audio optional**          | Matcher must not depend on audio being present                              |

---

## Test case catalog

### TC-01 — Canonical PTRL set (manual / gold standard)

Local regression set documented in [matching-confidence.md](./matching-confidence.md#regression-fixtures-ptrl-set). **Not committed to git** (licensing / size). Place copies under `test/fixtures/ptrl/` if you have them; otherwise use the generated suite below.

| ID     | File pattern                       | Bucket  | Expected                     |
| ------ | ---------------------------------- | ------- | ---------------------------- |
| TC-01a | `…__AS_9-16.mp4`                   | `9:16`  | Match group with 01b, 01c    |
| TC-01b | `…__AS_1-1.mp4`                    | `1:1`   | Match group (blur-pad style) |
| TC-01c | `…__AS_4-5.mp4`                    | `4:5`   | Match group                  |
| TC-01d | `AI_Ad_Agency_Video_Creation.mp4`  | any     | **No match** to TC-01a–c     |
| TC-01e | `Cinematic_Ultrawide_Brand_Ad.mp4` | `Other` | Shelf / not in matching      |

**Pair checks (all should match, high confidence ≥ ~0.90 historically):**

- `1:1` ↔ `4:5`
- `9:16` ↔ `4:5`
- `1:1` ↔ `9:16`

**Gap:** no `16:9` positive in PTRL yet — cover with generated suite (TC-02).

---

### TC-02 — Aspect-ratio bucket matrix (generated)

One source creative → four canonical exports. All four must land in **one creative group**.

| ID     | Suffix      | Bucket | Tests                                        |
| ------ | ----------- | ------ | -------------------------------------------- |
| TC-02a | `__AS_9-16` | `9:16` | Portrait center crop                         |
| TC-02b | `__AS_1-1`  | `1:1`  | Square with black side bars                  |
| TC-02c | `__AS_4-5`  | `4:5`  | Portrait 4:5 crop                            |
| TC-02d | `__AS_16-9` | `16:9` | Landscape crop; **16:9 ↔ 9:16 strip search** |

**Cross-pair matrix (each pair within a group should match):**

|          | 9:16 | 1:1 | 4:5 | 16:9 |
| -------- | :--: | :-: | :-: | :--: |
| **9:16** |  —   |  ✓  |  ✓  |  ✓   |
| **1:1**  |  ✓   |  —  |  ✓  |  ✓   |
| **4:5**  |  ✓   |  ✓  |  —  |  ✓   |
| **16:9** |  ✓   |  ✓  |  ✓  |  —   |

---

### TC-03 — Blur-pad realism (generated, suite)

| ID     | Suffix             | Expected                                                   |
| ------ | ------------------ | ---------------------------------------------------------- |
| TC-03a | `__AS_1-1_blurpad` | Matches TC-02a–d (Cadence-style blurred background square) |

Validates blur-bar down-weighting (`content 0.9 / full 0.1` in scorer).

---

### TC-04 — Trim / duration (generated, suite)

| ID     | Suffix        | Expected                                                              |
| ------ | ------------- | --------------------------------------------------------------------- |
| TC-04a | `__TRIM_9-16` | Matches full-length siblings (6s clip from t=1.5s via `-ss 1.5 -t 6`) |

Validates sliding-window alignment across different durations.

---

### TC-05 — Brightness / color (generated, suite)

| ID     | Suffix          | Expected                        |
| ------ | --------------- | ------------------------------- |
| TC-05a | `__BRIGHT_9-16` | Matches group (+15% brightness) |
| TC-05b | `__DARK_4-5`    | Matches group (−15% brightness) |

---

### TC-06 — Text overlay (generated, suite)

| ID     | Suffix           | Expected                                                                     |
| ------ | ---------------- | ---------------------------------------------------------------------------- |
| TC-06a | `__OVERLAY_16-9` | Matches group (lower-third bar + corner bug overlay; no text — Windows-safe) |

Partially stresses middle-band / center-crop robustness. Dense mid-frame text can still hurt — watch for near-miss in UI.

---

### TC-07 — Low resolution (generated, suite)

| ID     | Suffix          | Expected                                      |
| ------ | --------------- | --------------------------------------------- |
| TC-07a | `__LOWRES_9-16` | Matches group (540×960 upscaled to 1080×1920) |

---

### TC-08 — Other bucket / ultrawide (generated, suite)

| ID     | Suffix              | Expected                                                        |
| ------ | ------------------- | --------------------------------------------------------------- |
| TC-08a | `__OTHER_ultrawide` | `ratio_bucket = Other`, on **shelf**, **no** cross-bucket match |

---

### TC-09 — Negative controls (multi-source)

Pass **two or more different** source MP4s to the suite generator. Each source becomes an independent group (`groupA_*`, `groupB_*`, …).

| ID     | Setup                                    | Expected                                                                        |
| ------ | ---------------------------------------- | ------------------------------------------------------------------------------- |
| TC-09a | Source A suite + Source B suite uploaded | **No** cross-group matches                                                      |
| TC-09b | Any A variant vs any B variant           | Gates fail; at most "potentially similar" if score is high but gates don't pass |

---

### TC-10 — Processing / failure paths (manual)

| ID     | Scenario                             | Expected                                    |
| ------ | ------------------------------------ | ------------------------------------------- |
| TC-10a | Upload in progress                   | `status = processing`, appears in Queue tab |
| TC-10b | Corrupt / non-video file             | Upload error or `failed` status             |
| TC-10c | Re-upload identical file (same hash) | Dedup — same `video_id`, no duplicate row   |

---

### TC-11 — Demo API contract (manual / curl)

Demo tab shapes are the source of truth. Paths have **no** `/api` prefix.

| ID     | Endpoint                                   | Expected                                                                                                                                                                  |
| ------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TC-11a | `GET /videos`                              | Array of `{ video_id, width, height, aspect_ratio, ratio_bucket, filename }` (+ extras ok). `?ratio=` filters; non-canonical → **400**. `Other` included when unfiltered. |
| TC-11b | `GET /match?video_id=`                     | Array of `{ video_id, filename, confidence }` sorted desc; self excluded; `[]` if none; unknown id → **404**. `Other` query returns `[]`.                                 |
| TC-11c | `DELETE /videos/<id>`                      | `{ deleted: "<id>", rematchRunId: "run_…" }`; unknown → **404**                                                                                                           |
| TC-11d | `POST /upload` multipart field `files`     | Stages to `videos/tmp/…`, claims, schedules analyze/match; returns video items                                                                                            |
| TC-11e | `GET /health`                              | `{ ok, process, postgres, r2 }` — `200` when Postgres + object store are reachable; `503` otherwise (`r2` may be `unconfigured`)                                          |
| TC-11f | `GET /debug/status`, `POST /debug/rematch` | Dev-only ops helpers (disabled in production)                                                                                                                             |
| TC-11g | `GET /groups`                              | Product UI clustering (shelf + groups); not part of Demo contract                                                                                                         |

---

### TC-12 — Unit tests (synthetic, CI)

`packages/matching` — alignment, gates, hash fusion with **synthetic fingerprints**. These run via `pnpm test` and do **not** replace TC-01–TC-09 media checks.

---

## Known gaps / watch list

Cases we care about but do not fully automate yet. Add manually or extend `SUITE_VARIANTS` in `scripts/generate-test-videos.mjs`.

| Gap                                     | Suggested test                           | Expected                                        |
| --------------------------------------- | ---------------------------------------- | ----------------------------------------------- |
| Long animated end card                  | Trim late seconds, re-export             | May drag coverage — watch confidence            |
| Heavy letterbox inside tall encode      | Manual letterbox MP4                     | Open failure mode — may pollute full-frame hash |
| Two `9:16` of same creative             | Upload duplicate aspect exports          | **Must not match** (cross-bucket rule)          |
| Very similar palette, different subject | UGC-style negatives from Pexels          | Must not match                                  |
| `16:9` ↔ `9:16` strip offset            | Landscape source with subject off-center | Strip search should still match                 |

See [matching-confidence.md § Known failure modes](./matching-confidence.md#known-failure-modes) for mitigation status.

---

## Quick start

```bash
# 1. Download 3 free sample clips (different creatives)
pnpm test:videos:download

# 2. Generate full matrix + upload (API must be running)
pnpm run:api                                    # terminal 1
pnpm test:videos:suite -- --upload test/fixtures/sources/*.mp4

# 3. Wait for processing (~1–2 min), then verify
pnpm test:videos:verify
```

**Counts:**

- `--suite` with **1 source** → 11 MP4s (TC-02 through TC-08)
- `--suite` with **3 sources** → 33 MP4s + 3 negative groups (TC-09)

**Basic mode** (4 buckets only, no edge cases):

```bash
pnpm test:videos:generate -- path/to/source.mp4
```

---

## Directory layout

```text
test/fixtures/
  sources/          # Raw MP4s (downloaded or yours) — gitignored
  generated/        # Encoded variants + manifest.json — gitignored
  ptrl/             # Optional: canonical PTRL files if you have them
```

MP4s are gitignored (`test/**/*.mp4`). Only scripts and this doc are committed.

---

## How to create new test cases

### Option A — Generate from any MP4 (recommended)

1. Place or download a source clip:

   ```bash
   pnpm test:videos:download
   # or copy your file to test/fixtures/sources/my-ad.mp4
   ```

2. Generate variants:

   ```bash
   # Full edge-case suite for one creative
   pnpm test:videos:suite -- test/fixtures/sources/my-ad.mp4

   # Suite for creative + negative control
   pnpm test:videos:suite -- test/fixtures/sources/creative-a.mp4 test/fixtures/sources/creative-b.mp4

   # Upload immediately
   pnpm test:videos:suite -- --upload test/fixtures/sources/*.mp4
   ```

3. Check `test/fixtures/generated/manifest.json` — lists every file, group letter, and expected outcome.

4. After processing, verify:

   ```bash
   pnpm test:videos:verify
   ```

### Option B — Manual ffmpeg / creative tool export

Export the same underlying edit to multiple aspect ratios from Cadence, Meta, TikTok, or ffmpeg. Name with `__AS_<bucket>` suffixes for easy oracle tracking:

```text
my_campaign__AS_9-16.mp4
my_campaign__AS_1-1.mp4
my_campaign__AS_4-5.mp4
my_campaign__AS_16-9.mp4
```

Upload via UI or:

```bash
pnpm test:videos:upload -- test/fixtures/ptrl/*.mp4
```

### Option C — Add a new automated variant

1. Edit `SUITE_VARIANTS` in [`scripts/generate-test-videos.mjs`](../scripts/generate-test-videos.mjs):

   ```javascript
   {
     suffix: "__MY_CASE_9-16",
     tag: "my-case",
     description: "What this tests",
     vf: "scale=1080:1920:...,your=filter:here",
     // or filterComplex + inputArgs for complex graphs
   },
   ```

2. Regenerate and upload:

   ```bash
   pnpm test:videos:suite -- --upload test/fixtures/sources/creative-a_sample-5s.mp4
   ```

3. **Document the case** — add a row to the catalog in this file (TC-13, etc.) with ID, suffix, and expected result.

4. If it is a permanent regression checkpoint, also add expected confidence band to [matching-confidence.md](./matching-confidence.md#regression-fixtures-ptrl-set).

### Option D — Register a manual-only case

For cases that are hard to ffmpeg (real Cadence blur-pad, end cards, etc.):

1. Drop files in `test/fixtures/manual/<case-name>/`
2. Add a subsection under **TC-01** or **Known gaps** in this doc
3. Record upload date, observed confidence, and pass/fail after each `FINGERPRINT_VERSION` bump

---

## Verification checklist (UI)

After upload, confirm in the web app:

| Check                              | Where                                |
| ---------------------------------- | ------------------------------------ |
| All bucket variants in one group   | **Groups** tab → group card          |
| Confidence badges on matched pairs | Group detail panel                   |
| Demo `/match` list for seed video  | Group detail → **Demo /match**       |
| Library from `GET /videos`         | **Library** tab                      |
| Ultrawide excluded / Other         | **Queue** tab → Excluded             |
| Unrelated creative separate        | Multiple group cards, no false merge |
| Thumbnails + playback              | Tile preview and ▶ play modal        |
| Processing clears                  | Queue empties after analyze          |

---

## Scripts reference

| Command                     | Script                                     | Purpose                               |
| --------------------------- | ------------------------------------------ | ------------------------------------- |
| `pnpm test:videos:download` | `scripts/download-sample-sources.mjs`      | Fetch 3 free sample MP4s              |
| `pnpm test:videos:generate` | `scripts/generate-test-videos.mjs`         | 4 buckets per source                  |
| `pnpm test:videos:suite`    | `scripts/generate-test-videos.mjs --suite` | Full TC-02–TC-08 matrix               |
| `pnpm test:videos:upload`   | `scripts/_smoke-upload.mjs`                | POST multipart to local API           |
| `pnpm test:videos:verify`   | `scripts/verify-test-matrix.mjs`           | Assert groups vs `manifest.json`      |
| `pnpm test`                 | vitest                                     | Synthetic matching unit tests (TC-12) |

Environment:

- `UPLOAD_URL` — default `http://localhost:8080/upload`
- `API_URL` — default `http://localhost:8080` (verify script)

---

## Free video sources online

There is **no public cross-aspect ad matching dataset**. Use:

| Source                                       | How                                                   |
| -------------------------------------------- | ----------------------------------------------------- |
| **Built-in downloader**                      | `pnpm test:videos:download` → samplelib.com clips     |
| **[Pexels](https://www.pexels.com/videos/)** | Download 2+ different MP4s → `pnpm test:videos:suite` |
| **[Pixabay](https://pixabay.com/videos/)**   | Same                                                  |
| **Cadence / ad platform exports**            | Best realism; use PTRL naming if available            |
| **Your own ads**                             | Pass directly to `--suite`                            |

PTRL canonical filenames are in [`docs/thinking-till-now.md`](./thinking-till-now.md) — not hosted publicly.
