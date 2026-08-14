# Matching methods, changes, and reasoning

This document is the canonical history of **how Framekin decides two videos are the same creative** across aspect-ratio buckets. It records every method in the pipeline, every change we made, why we made it, and what we deliberately did **not** adopt — including what we stole from external projects and what we left behind.

**Product rule:** confidence is not a cosmetic dial. After visual hard gates pass (including SSIM verify), `confidence = visualScore` ([`pairConfidence`](../packages/matching/src/score/pairs.ts)). We improve evidence (geometry + hashes + alignment + structural verify), we do **not** lower gates or remap scores to “make PTRL pass.”

**Version rule:** a `visualScore` / `confidence` is only meaningful under **one** `fingerprint_version`. Never rank, average, or treat “v8 0.95 vs v9 0.93” as a regression — different hash layouts and sample counts. `/match` and the UI read **only** the current `FINGERPRINT_VERSION`. Old `video_matches` rows are historical artifacts.

**Compute rule:** ingest must not re-score the full library mesh. New ready videos are paired **only against band-coincident library videos** (plus each other when they share bands). Full band-join recompute is reserved for version bumps / explicit backfill.

---

## Why v9 (this bump)

v8 stopped dual-hash `max` fusion from inflating unrelated creatives into the ~0.65–0.72 band, but three failure modes remained open:

| Problem                                   | Why it hurt                                                                     | What v9 changes                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Hash collisions on coarse 8×8 hashes      | Unrelated UGC can share a 64-bit structural layout by chance                    | **16×16** DCT + wHash (256-bit)                                                                          |
| Blurry / soft-texture frames pass entropy | Grayscale std ≥ 12 does not imply useful edges; collisions on bokeh / gradients | **Sobel edge-density** on center + per-crop `sharp`                                                      |
| Hash gates alone are not pixel-structural | pHash discards fine detail; accidental 60% Hamming agreement can still pass     | **SSIM verify** on the **same winning crop/strip** hashing used (not geometric centers alone)            |
| Re-extract on every rehash                | Version bumps re-ran ffmpeg for every ready video                               | **Persist 24 sample JPEGs** in R2 + `video_frames`                                                       |
| O(k×N) / O(N²) candidate enumeration      | Center prefilter only cheapens scoring, not who we consider                     | **Hamming LSH `match_bands`** — only co-banded eligible pairs (canonical buckets, including same-bucket) |
| Sparse timeline (12 samples)              | Extreme trims / long end cards leave thin informative overlap                   | **24 samples** across 5%–95%                                                                             |

**What we did not change:** `MATCH_GATES` hash/coverage/`minVisualScore` thresholds (still locked). Confidence is still `visualScore` after gates — SSIM is reject-only.

Fingerprint version: `v11-strip-bands-tms` in [`packages/matching/src/shared/types.ts`](../packages/matching/src/shared/types.ts).

### Crop-embed (v10)

|                 |                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------ |
| **What**        | Sliding NCC + Sobel edge-XOR on R2 sample JPEGs; **mean** over fixed indexes               |
| **Role**        | **Negative early-stop only** — reject clear non-matches before hash align / SSIM           |
| **Early stop**  | Mean embed &lt; `cropEmbedEarlyReject` (0.40) with ≥ `cropEmbedMinSamples` (4) → unmatched |
| **Not**         | Gate OR; SSIM override; `visualScore` fusion; positive short-circuit                       |
| **Accept path** | Unchanged: hash hard gates, then SSIM verify; `confidence =` hash `visualScore`            |

---

## End-to-end pipeline (current)

```text
1. Sample 24 frames across 5%–95% of duration
   - Upload each JPEG to R2: frames/{contentHash}/{index}.jpg
   - Persist paths in video_frames (reuse on rehash when count matches)
2. Per frame:
     informative = grayscale_std ≥ 12 AND center Sobel edge-density ≥ MIN
     extract crops: full, center 50%, middle band, 3 regions (+ vertical strips if wide)
3. Per crop, DualHash { dct, whash, sharp } — 16×16 / 256-bit, cover-center
4. Upsert match_bands from informative center DCT slices (32 × 8-bit / 2-hex bands)
5. Candidate pairs (current fingerprint_version only):
     ingest / backfill: band-join co-occurrence, then ready/non-Other eligibility
6. Cheap center/strip prefilter (max content sim ≥ 0.55) — else unmatched, skip align
7. Mean crop-embed on fixed sample indexes (NCC + edge XOR):
     if n ≥ 4 and mean < 0.40 → unmatched (negative early-stop only);
     embed never creates or rescues a match
8. Sliding-window / best offset alignment over sample indices
9. Skip pairs where either frame is non-informative; skip unsharp crops in content max
10. Per aligned frame pair → compareFramePair (content-weighted)
11. visualScore = trimmed mean of hash frame scores (top 80%)
12. Gates: hash hard gates only (coverage, min matches, minVisualScore)
13. If gates pass: SSIM on the hash-winning crop/strip regions must pass (mean ≥ minSsim 0.35); no rescue
14. If all gates pass: confidence = visualScore  (audio bonus unused — see §11)
```

Match edges are keyed by version; bumping does **not** re-hash by itself — see [Version bump playbook](#fingerprint_version-bump-playbook).

---

## Methods in use

### 1. Exact file dedup (not perceptual)

|             |                                                  |
| ----------- | ------------------------------------------------ |
| **What**    | SHA-256 of file bytes → `UNIQUE(content_hash)`   |
| **Why**     | Identical uploads must collapse; cheap and exact |
| **Not for** | Same creative, different encode/aspect           |

### 2. Aspect-ratio bucketing

|               |                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **What**      | Probe DAR → canonical buckets `9:16`, `1:1`, `4:5`, `16:9`, else `Other`                                                        |
| **Why**       | Product: only canonical buckets (`9:16`, `1:1`, `4:5`, `16:9`) are match candidates; `Other` is excluded                        |
| **Reasoning** | Non-conforming DAR is geometry classification, not a visual-match decision. Same-bucket cuts of the same creative should match. |

### 3. Temporal sampling (24 frames)

|                |                                                                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **What**       | 24 samples from 5%–95% of duration (`[sampleTimestamps](../apps/api/src/media/samples/samples.ts)`)                                    |
| **Why**        | Capture story arc without hashing every frame; denser than 12 for trims / end cards                                                    |
| **Why not 12** | MVP compromise from early notes (~8–12). With frames persisted in R2, rehash cost is mostly hashing, so denser sampling is affordable. |
| **Reasoning**  | Duration equality is **not** a match signal; short clips can still align as a subsequence                                              |
| **Cost**       | Align is O(offsets × samples × crops); band rows and R2 objects scale linearly with count                                              |

Changing `SAMPLE_COUNT` invalidates stored frame layouts — bump version and re-extract (or leave gaps until reanalyze).

### 4. Persisted sample frames (R2 + DB)

|            |                                                                                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What**   | Each sample JPEG at `frames/{contentHash}/{index}.jpg`; rows in `video_frames`                                                                                   |
| **Why**    | Reanalyze / version bumps should not re-run ffmpeg extract when sample layout is unchanged; SSIM needs real pixels without stuffing base64 into fingerprint JSON |
| **Reuse**  | If `video_frames` has exactly `SAMPLE_COUNT` rows and objects exist in R2, analyzer re-hashes from those buffers                                                 |
| **Delete** | Cascade DB rows; DELETE route also removes R2 frame keys best-effort                                                                                             |

### 5. Multi-crop spatial layout

Crops are taken from the **decoded frame pixel grid** (post-ffprobe extract), **before** cover-center square resize. Tall vs wide is decided by that frame’s `width` / `height`, not by the video’s ratio bucket label and not by the post-cover square.

| Crop        | Geometry         | Role                                                                                                                                           |
| ----------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Full frame  | Entire frame     | Weak under pad/overlay; lightly weighted                                                                                                       |
| Center box  | Centered 50%×50% | Shared subject for reframes                                                                                                                    |
| Middle band | See below        | Ignore logos/captions/bugs ([AWS-inspired](https://aws.amazon.com/blogs/media/metfc-automatically-compare-two-videos-to-find-common-content/)) |
| Regions     | See below        | Mid-strip helps; edges down-weighted                                                                                                           |

**Middle band** (`[middleBandRegion](../packages/matching/src/fingerprint/phash.ts)`):

| Frame shape                 | Rule             | Result                           |
| --------------------------- | ---------------- | -------------------------------- |
| Tall (`height > width`)     | full W × mid ⅓ H | Horizontal strip through subject |
| Wide (`width > height`)     | mid ⅓ W × full H | Vertical strip through subject   |
| Square (`width === height`) | same as tall     | full W × mid ⅓ H                 |

**Regions** (edge / mid strips):

| Frame shape                        | Rule                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------- |
| Wide or square (`width >= height`) | Left / center / right vertical thirds (center strip uses center-box width) |
| Tall (`height > width`)            | Top / center / bottom horizontal thirds                                    |

**Why multi-crop:** A single global hash on a full frame is too weak for crop, blur-pad, and overlays (architecture plan).

### 6. Cover-center preprocess (geometry + luma)

|                                   |                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What**                          | Before every hash: grayscale + **minmax `normalize()`** + `resize(N,N, { fit: "cover", position: "centre" })`                                                                                                                                                                                                                           |
| **Why**                           | Never **stretch** tall/wide pixels onto a square grid; minmax stretch removes gross exposure shift as a nuisance variable                                                                                                                                                                                                               |
| **Why not equalize / percentile** | 2026-08-02 fixture experiment (`packages/matching/scripts/norm-experiment.manual.ts`): `AS_9-16`×`DARK_4-5` / `BRIGHT`×`AS_4-5` already clear gates under **minmax** (24/24 frames ≥0.8). Percentile matched minmax; equalize was slightly weaker on DARK; equalize+blur **failed** DARK. Cross-group max stayed ~0.57 under all modes. |
| **Remaining mid-band misses**     | Not grade-only: Neon same-group mid unmatched are dominated by **blur-pad↔tall**, **LOWRES** (also mis-bucketed — see below), and **TRIM**.                                                                                                                                                                                             |
| **Reasoning**                     | `fit: "fill"` distorted `9:16` vs `1:1` differently and collapsed Hamming agreement even for the same subject. Fixing geometry restored PTRL triples without touching thresholds.                                                                                                                                                       |

### 7. DCT perceptual hash (pHash) — 16×16

|             |                                                                                                |
| ----------- | ---------------------------------------------------------------------------------------------- |
| **What**    | 64×64 → separable 2D DCT → low-freq 16×16 (drop DC) → median bits → 64 hex                     |
| **Why**     | Classic pHash family; 16×16 expands feature space vs 8×8 so accidental collisions drop sharply |
| **History** | v1 aHash 8×8 → v2 DCT 8×8 → **v9 DCT 16×16**                                                   |
| **Perf**    | Separable DCT (O(n³)) — naive 64×64 2D would be too slow at 24×crops                           |

### 8. Haar wavelet hash (wHash) — 16×16

|                 |                                                                                                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What**        | 64×64 cover → Haar DWT → LL 16×16 → median bits → 64 hex (`[whash.ts](../packages/matching/src/fingerprint/whash.ts)`)                                                      |
| **Why**         | Second independent signal; often stabler under soft blur/overlays than DCT alone                                                                                            |
| **Inspiration** | [videohash](https://github.com/akamhy/videohash) / imagehash wHash leg — we reimplemented ideas in TS, we did **not** adopt their whole-video collage as the match decision |
| **Fusion**      | Per crop: `dualHashSimilarity = mean(dctSim, wHashSim)` — both must agree; `max` inflated unrelated pairs into the ~0.65–0.72 band                                          |

### 9. Low-entropy + edge-density frame tagging

|                      |                                                                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What**             | `informative = grayscale_std ≥ 12` **and** center-crop Sobel edge density ≥ `MIN_EDGE_DENSITY` ([`entropy.ts`](../packages/matching/src/fingerprint/entropy.ts), [`edge-density.ts`](../packages/matching/src/fingerprint/edge-density.ts)) |
| **Why std**          | Near-black / flat frames collide across unrelated videos                                                                                                                                                                                    |
| **Why edges**        | High variance without sharp structure (blur, soft bokeh, repeating mush) still produces colliding hashes — primary cross-video FP source after black-frame fix                                                                              |
| **Stolen from**      | std threshold from [duplicate-finder](https://github.com/anilcloud-hub/duplicate-finder/blob/main/dedup/core/videos.py); edge density is our addition                                                                                       |
| **Per-crop `sharp`** | Each DualHash sets `sharp: false` when that crop fails edge density; content `max` / strip search **excludes** unsharp crops                                                                                                                |
| **How we use it**    | Tag at analyze time; in [`alignAndScore`](../packages/matching/src/score/pairs.ts) skip non-informative frames; ignore unsharp crops in scoring                                                                                             |

### 10. Frame-pair scoring weights

| Pair type                          | Content signal                                                                                                                                                                      | Weights                                                               |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Blur-pad (`1:1` ↔ `9:16`/`4:5`)    | `max(center, middleBand)` among sharp crops                                                                                                                                         | content **0.9** + full **0.1**                                        |
| Wide↔tall (`16:9` ↔ `9:16`/`4:5`)  | **Strip search:** max of tall `{full, center}` × wide `{middleBand, regions, verticalStrips[]}` (plus center×center fallback). Tall `middleBand` excluded (horizontal vs vertical). | content **0.9** + full **0.1**                                        |
| Tall↔tall crop (e.g. `9:16`↔`4:5`) | `max(center, middleBand)` among sharp                                                                                                                                               | content **0.65** + mid-region **0.2** + full **0.1** + edges **0.05** |

**Why strip search for wide↔tall:** A `4:5`/`9:16` cut from `16:9` landscape is usually a **vertical strip** of the wide frame — often not the geometric center box.

**Why** `max(center, middleBand)` **on blur-pad / tall↔tall:** On blur-pad pairs the two crops do not fail the same way; equal averaging diluted a strong center with a mediocre middle-band.

### 11. Temporal alignment + fuzzy gates + SSIM verify

|                               |                                                                                                                                                                                                                                                                                     |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What**                      | Best sample-index offset; match if frame score ≥ 0.8 (≤20% Hamming); coverage ≥ 60% of **informative** overlap; ≥ 2 matched frames; visualScore ≥ 0.75                                                                                                                              |
| **Then**                      | Load aligned sample JPEGs from R2; for each informative pair pick the **same winning crop/strip** as hash content scoring (`selectWinningContentCrops`); mean `regionSsim` ≥ `MATCH_GATES.minSsim` (**0.35**) or reject match                                                       |
| **Why SSIM**                  | Perceptual hashes are for fast candidate / align; they discard fine detail. Unrelated videos that accidentally share ~60% pHash score very low on SSIM (often &lt; 0.20). Same-creative reframes stay higher when SSIM uses the **strip/center geometry hashes already agreed on**. |
| **Why not geometric centers** | Wide↔tall hash scoring uses strip search (shared pixels are often a vertical strip of `16:9`, not the center box). Center-only SSIM scored ~0.06 on fixture reframes with `visualScore` ≥ 0.9 — a geometry mismatch, not a true structural reject.                                  |
| **Why not primary**           | Full-frame SSIM across aspect/crop is noisy; we only verify **after** hash gates on the **winning multi-crop regions**                                                                                                                                                              |
| **Aggregation**               | `visualScore` = trimmed mean (top 80% of frame scores). Coverage still uses all informative overlap scores. SSIM does **not** remap confidence.                                                                                                                                     |
| **Constants**                 | Exported as [`MATCH_GATES`](../packages/matching/src/score/pairs.ts); locked by unit test                                                                                                                                                                                           |

### 12. Confidence + audio decision

```text
if visualHardGatesPass AND ssimGatePass:
  confidence = min(visualScore + optionalAudioBonus, 1.0)
else:
  no match   // return null from pairConfidence; persist matched=false
```

#### Worked example (PTRL-shaped)

```text
informative overlap = 24 frames (equal length)
matched frames (score ≥ 0.8) = 18  → coverage = 18/24 = 0.75 ≥ 0.60  ✓
matched count ≥ 2                   ✓
trimmedMean(top 80% of scores)      ≥ 0.75                            ✓
mean region SSIM (winning crop)     ≥ 0.35                            ✓
→ gates pass
→ confidence = visualScore   (no audio bonus)
```

#### Audio: why unused

|                                  |                                                                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**                       | Hook only. [`pairConfidence`](../packages/matching/src/score/pairs.ts) accepts `audioAgreementScore` / `bothHaveUsableAudio`; repository always passes `bothHaveUsableAudio: false`. |
| **Why not built**                | Fixture matrix is **visual-only**. Happy path must not depend on audio; re-exports often strip or replace tracks.                                                                    |
| **Intended signal (when built)** | Soft support only after visual gates pass — never creates a match alone.                                                                                                             |

Soft tags / filenames / duration never enter confidence.

### 13. Hamming LSH band index (candidate generation)

|              |                                                                                                                                                                                                                                                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What**     | Split each informative center DCT hex into **32 bands × 2 hex chars (8 bits)**; store `(band_key, video_id, sample_index)` in `match_bands`                                                                                                                                                                                      |
| **Why**      | Ingest used to enumerate O(k × N) eligible pairs; backfill O(N²). Prefilter only skipped _scoring_. Band co-occurrence makes candidate set proportional to colliding buckets, not library size.                                                                                                                                  |
| **Tuning**   | Cross-aspect same-creative centers often agree only ~0.63–0.75 Hamming. **32-bit (8 hex) bands never collided** on PTRL (0 shared keys → zero v9 edges). 8-bit bands recall true pairs; unrelated also co-band sometimes — prefilter + align + SSIM reject them. Empty band join means no candidates: there is no mesh fallback. |
| **Ingest**   | Seeds’ band keys → `SELECT DISTINCT video_id WHERE band_key IN (...)` → eligible ready/non-Other pairs (same-bucket allowed)                                                                                                                                                                                                     |
| **Backfill** | Co-banded pairs among current-version ready videos (still not nested all-pairs)                                                                                                                                                                                                                                                  |
| **Then**     | Existing center/strip prefilter → align → SSIM                                                                                                                                                                                                                                                                                   |
| **Not**      | External ANN / vector DB; collage-hash as the match decision                                                                                                                                                                                                                                                                     |

Production matching uses band join in [`computeAndPersistMatches`](../packages/matching/src/run/pipeline.ts); there is no mesh/all-pairs fallback.

---

## `FINGERPRINT_VERSION` bump playbook

Changing `FINGERPRINT_VERSION` in [`types.ts`](../packages/matching/src/shared/types.ts) is a **schema for match edges**, not an automatic migration.

| What happens  | Detail                                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| New uploads   | Analyzed under the new version on the next analyze workflow                                                                         |
| Existing rows | Keep old `fingerprint` JSON + old `fingerprint_version` until re-hashed                                                             |
| Stored frames | Reused when `video_frames` count === `SAMPLE_COUNT` and R2 objects exist; otherwise re-extract                                      |
| Workflow skip | [`analyze-run`](../apps/api/src/server/worker/analyze-run.ts) no-ops if `fingerprint_version === current` and status ≠ `processing` |
| Match edges   | Upserted under `(video_a, video_b, fingerprint_version)`. Old version rows remain; list/match APIs use the **current** version      |
| Lazy rehash?  | **No.** Bumping alone does not re-analyze the library                                                                               |

**Operator steps after a bump:**

```bash
pnpm reanalyze:ready   # re-hash ready videos on a prior version + queue full rematch (API running)
```

Until that runs, the UI shows edges for whatever fingerprints already exist under the previous version — or gaps if you only query the new version.

**Do not** open Neon and compare `confidence` rows across `fingerprint_version` values. After a bump, judge only current-version edges (and only after reanalyze).

Also apply the Prisma schema (`video_frames`, `match_bands`) before reanalyze:

```bash
npx prisma db push
# or migrate, depending on your Neon workflow
```

---

## Candidate generation & compute scaling

| Path                             | Function                                                                       | Complexity                                | When                                                   |
| -------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------- | ------------------------------------------------------ |
| Ingest (upload analyze workflow) | `computeAndPersistMatches({ videoIds })` → band join                           | **O(k × avg_band_size)** eligible pairs   | Every analyze run                                      |
| Backfill / version bump          | `computeAndPersistMatches({ full: true })` → band join                         | O(sum of band bucket pairs), not O(N²)    | Explicit scripts only                                  |
| Per pair prefilter               | [`passesPairPrefilter`](../packages/matching/src/score/pairs.ts)               | O(samples²) center/strip Hamming          | Before full temporal align                             |
| Per pair verify                  | [`alignAndScore`](../packages/matching/src/score/pairs.ts) + SSIM on R2 frames | O(offsets × samples × crops) + frame GETs | Only if prefilter passes; SSIM only if hash gates pass |

Same-bucket pairs are eligible when both sides are ready canonical buckets. `Other` remains ineligible.

---

## Version history

| Version                      | Approx. date | What changed                                                               | Why                                                                                       |
| ---------------------------- | ------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `v1-multicrop-phash-12`      | 2026-07      | Multi-crop **aHash**, original weights, `fit: fill`                        | Baseline                                                                                  |
| `v2-dct-phash-12`            | 2026-07      | Real DCT pHash; reweight; trimmed mean                                     | aHash weak; edges over-weighted; mean dragged by outliers                                 |
| `v3-middleband-dct-phash-12` | 2026-07      | Added `middleBand` crop                                                    | AWS chrome-robust middle third                                                            |
| `v4-cover-dct-phash-12`      | 2026-07      | Cover-center resize (no stretch)                                           | Stretch broke cross-aspect PTRL pairs below gate                                          |
| `v5-dct-whash-cover-12`      | 2026-07      | Dual DCT + Haar wHash per crop; `max` fusion                               | videohash-inspired second signal without replacing multi-crop alignment                   |
| `v6-entropy-dct-whash-12`    | 2026-07-31   | Tag + skip low-entropy frames (`std < 12`)                                 | duplicate-finder: black/flat frames must not drive matches                                |
| `v7-portrait-strips-12`      | 2026-07-31   | Wide frames store 5× ≈4:5 vertical strips; wide↔tall strip search          | Center crop fails on landscape→portrait cuts (Nice set)                                   |
| `v8-dual-mean-12`            | 2026-07-31   | Dual-hash fusion `max` → **mean**; drop tall middleBand from strip search  | `max(dct, whash)` + cross-geometry strip pairs inflated unrelated creatives to ~0.65–0.72 |
| `v9-ssim16-edge-bands-24`    | 2026-07-31   | 24 samples; 16×16 hashes; edge density; R2 frames; band index; SSIM verify | Collisions, blur FPs, rehash cost, O(N²) candidates, thin trim overlap                    |
| `v10-crop-embed-24`          | 2026-07-31   | Mean crop-embed (NCC+edge XOR) as **negative early-reject only**           | Cheap reject of clear non-matches before align/SSIM; accept path still hash + SSIM        |
| `v11-strip-bands-tms`        | 2026-08-05   | Region/strip LSH bands + tMs alignment; crop-embed after align             | Off-center candidacy + trim alignment; existing videos must re-analyze (**current**)      |

All perceptual-matcher iterations above landed in the same July 2026 build sprint; date column is for correlation, not a release calendar.

---

## Known failure modes

| Failure mode                                       | Symptom                                                                  | Status                  | Mitigation / next step                                                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Near-black / flat frames                           | Unrelated videos share colliding hashes on intros/outros                 | **Mitigated**           | Entropy tag + skip (`v6`)                                                                                                        |
| Blurry / soft-texture with high variance           | Unrelated creatives collide on mushy backgrounds                         | **Mitigated**           | Sobel edge-density + `sharp` crop exclusion (`v9`)                                                                               |
| Accidental coarse pHash agreement                  | Unrelated pair passes hash gates on layout coincidence                   | **Mitigated**           | 16×16 hashes + SSIM verify (`v9`)                                                                                                |
| Stretch-to-square DCT                              | Same creative, different aspect → low Hamming                            | **Mitigated**           | `fit: "cover"` (`v4`)                                                                                                            |
| Edge chrome (logos, captions, bugs)                | Full-frame / edge regions disagree on same creative                      | **Mitigated**           | `middleBand` + content-weighted scores (`v3`)                                                                                    |
| Blur-pad bars polluting full-frame                 | `1:1`↔ tall pair under-scores                                            | **Mitigated**           | Blur-pad weights: content 0.9 / full 0.1                                                                                         |
| Averaging weak middle-band with strong center      | PTRL `9:16`↔`1:1` dipped under 0.75                                      | **Mitigated**           | `max(center, middleBand)`                                                                                                        |
| Heavy text overlays / lower-thirds                 | Shared subject but hashes diverge on text regions                        | **Partially mitigated** | Middle band + SSIM on center; dense mid-frame text can still hurt                                                                |
| Animated end cards / logo stings                   | Late samples mismatch while body matches                                 | **Partially mitigated** | Trimmed mean + 5%–95% + **24** samples; very long end cards can still drag coverage                                              |
| Letterbox / pillarbox that passes entropy          | Soft gray/blur bars with std ≥ 12 still in full-frame hash               | **Open**                | Blur-pad path down-weights full-frame; true letterbox inside a “tall” encode still pollutes — consider detecting flat edge bands |
| Different creative, similar palette / UGC style    | Unrelated pairs scored ~0.65–0.72 under dual `max` fusion                | **Mitigated**           | Dual-hash **mean** (`v8`); SSIM reject (`v9`)                                                                                    |
| Extreme trim (few overlapping informative samples) | Coverage / min-match gates fail on true same-creative                    | **Improved**            | 24 samples (`v9`); denser still possible — do **not** lower gates                                                                |
| Very low-res / tiny frames                         | Hash lacks detail                                                        | **Deferred**            | Upscale min-side &lt; 320 before hash (duplicate-finder idea)                                                                    |
| LOWRES fixture wrong bucket                        | `LOWRES_9-16` stored as `16:9` (DAR 16:9 on 1080×1920) via inherited SAR | **Open / fixture bug**  | Generator must `setsar=1` after scale; re-upload after fix                                                                       |
| Blur-pad ↔ tall mid-band                           | Same-creative `1:1`×`9:16`/`4:5` stuck ~0.55–0.60                        | **Open**                | Dominant remaining same-group mid unmatched after SSIM+grade path                                                                |
| Band miss (true pair never co-banded)              | Same creative never enters align                                         | **Watch**               | 32×8-bit bands + 24 informative centers; if recall dips, widen bands before loosening gates                                      |

---

## Regression fixtures (PTRL set)

### What it is

|                             |                                                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Name**                    | “PTRL” — optional local gold set under `test/fixtures/ptrl/` (**not committed**; proprietary / Cadence exports not redistributed)           |
| **Same-creative positives** | **3** exports of one UGC creative: `…__AS_1-1.mp4`, `…__AS_4-5.mp4`, `…__AS_9-16.mp4`                                                       |
| **Cross-bucket matrix**     | All three pairs: `1:1`↔`4:5`, `9:16`↔`4:5`, `1:1`↔`9:16` (covers blur-pad and crop-reframe; **no** `16:9` positive yet)                     |
| **Negatives**               | Unrelated creative (must not match any PTRL)                                                                                                |
| **Out of matcher scope**    | Non-canonical ratio → `Other` / shelf                                                                                                       |
| **Public substitute**       | Generated suite from royalty-free [samplelib](https://samplelib.com/) sources — see [`test/fixtures/README.md`](../test/fixtures/README.md) |

### Expected after `v9` (manual upload + reanalyze)

| Pair             | Confidence                       | Matched |
| ---------------- | -------------------------------- | ------- |
| `1:1` ↔ `4:5`    | high (≥ ~0.90 band historically) | yes     |
| `9:16` ↔ `4:5`   | high                             | yes     |
| `1:1` ↔ `9:16`   | high                             | yes     |
| unrelated ↔ PTRL | gates fail (hash and/or SSIM)    | no      |

Re-record approximate confidence after the first v9 reanalyze — do not compare to v8 numbers.

### How to add a fixture pair

1. Drop MP4s in `test/fixtures/ptrl/` (gitignored) or generate via `pnpm test:videos:suite`.
2. Upload via the app (or `pnpm test:videos:upload`) so they land in Neon + R2.
3. Ensure they cover a **new** cell of the matrix (e.g. `16:9`↔`9:16`) or a named failure mode (heavy text, end card, letterbox).
4. Record expected matched/unmatched + approximate confidence band in this section.
5. After any `FINGERPRINT_VERSION` bump, re-run analyze/match and update the checkpoint table.

Unit tests in [`pairs.test.ts`](../packages/matching/test/score/pairs.test.ts) cover alignment mechanics with synthetic hashes; they do **not** replace real-media checkpoints. CI runs unit tests only.

---

## Deferred backlog (single list)

Track here so ideas are not re-debated from scratch. Promote to an issue when work starts.

| ID  | Idea                                                            | Source                                                                                                          | Why deferred                                                                         |
| --- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| D1  | SSIM verify on hash-winning crop/strip regions after hash gates | [Medium / FFmpeg SSIM](https://medium.com/@binitabharati/measuring-similarity-between-video-files-42a84812ff4d) | **Adopted in v9** (centers); **aligned to strip/center winners** (geometry fix)      |
| D2  | Dominant-color tile bits as soft bonus                          | [videohash](https://github.com/akamhy/videohash)                                                                | Weak alone                                                                           |
| D3  | Whole-video collage hash as NDVR / ANN prefilter                | videohash                                                                                                       | **Superseded in v9** by per-sample center DCT band index                             |
| D4  | Upscale frames with min side &lt; 320 before hash               | [duplicate-finder](https://github.com/anilcloud-hub/duplicate-finder/blob/main/dedup/core/videos.py)            | Cover-to-64 already upscales; revisit if low-res ads under-hash                      |
| D5  | Activate Chromaprint / spectral audio bonus                     | Architecture plan                                                                                               | Visual-first; hook already in `pairConfidence`                                       |
| D6  | Detect soft letterbox bands that pass entropy                   | Failure-mode inventory                                                                                          | Needs a detector beyond std + edges                                                  |
| D7  | Denser sampling / second-pass verify for extreme trims          | Failure-mode inventory                                                                                          | **Partially adopted** — 24 samples in v9; more still possible without lowering gates |

---

## External ideas: adopted vs rejected

### [AWS — compare videos for common content](https://aws.amazon.com/blogs/media/metfc-automatically-compare-two-videos-to-find-common-content/)

| Idea                                  | Decision                                                          | What we stole                                                                                     |
| ------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Middle-third crop (ignore logos/bugs) | **Adopted** as `middleBand`                                       | Geometry idea only — our band is full-width mid-⅓ (tall/square) or mid-⅓-width full-height (wide) |
| pHash + Hamming                       | Already had / upgraded to DCT (+ wHash)                           | Same family of signal, our own TS implementation                                                  |
| Fuzzy group match (~75% frames)       | Already had (~60% coverage gates)                                 | Concept of “enough frames agree,” not their exact %                                               |
| Sliding windows                       | Already had (offset subsequence; better for continuous creatives) | —                                                                                                 |
| Order-independent match inside window | **Rejected**                                                      | For ad-punctured live feeds, not our continuous aspect variants                                   |

### [Medium — SSIM via FFmpeg](https://medium.com/@binitabharati/measuring-similarity-between-video-files-42a84812ff4d)

| Idea                                            | Decision         | What we stole                                                       |
| ----------------------------------------------- | ---------------- | ------------------------------------------------------------------- |
| SSIM on aligned same-framing transcoder outputs | **Not primary**  | Nothing as primary — full-frame SSIM is noise across aspect/crop    |
| SSIM on aligned center crops as verify stage    | **Adopted (v9)** | Idea only; implemented in TS on R2 sample frames, not FFmpeg filter |

### [videohash](https://github.com/akamhy/videohash)

| Idea                                                | Decision                            | What we stole                                                                                                        |
| --------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Square-normalize frames                             | **Already fixed** (cover-center)    | Same problem class; our cover-center is sharper than stretch-to-square                                               |
| Wavelet hash                                        | **Adopted** as second per-crop hash | Algorithm idea (Haar LL → median bits); reimplemented in [`whash.ts`](../packages/matching/src/fingerprint/whash.ts) |
| Dominant-color tile bits                            | **Deferred → D2**                   | Nothing yet                                                                                                          |
| Single 64-bit whole-video collage hash as the match | **Rejected** as primary             | Wrong product shape: cannot do subsequence / trim                                                                    |
| Collage hash as NDVR prefilter                      | **Superseded** by band index (v9)   | Same goal (sublinear candidates), different signal                                                                   |

### [duplicate-finder](https://github.com/anilcloud-hub/duplicate-finder/blob/main/dedup/core/videos.py) `videos.py`

| Idea                                              | Decision               | What we stole                                                           |
| ------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------- |
| `LOW_ENTROPY_STD = 12` + `_frame_is_informative`  | **Adopted**            | Threshold **12**, grayscale std test, tag at hash time                  |
| Skip low-entropy on **both** sides in alignment   | **Adopted**            | Same rule in [`alignAndScore`](../packages/matching/src/score/pairs.ts) |
| Upscale frames with min side &lt; 320 before hash | **Deferred → D4**      | —                                                                       |
| Dual pHash + dHash packed ints + `bit_count`      | **Rejected** as layout | We use DCT pHash + Haar wHash as hex DualHash                           |

**Quote of the problem they solved (why we stole the tag):**

> A frame whose grayscale standard deviation is below this is "low-entropy": near-black, near-white, or a flat solid color. Such frames carry almost no information and their perceptual hashes collide with each other, which used to make unrelated videos (both containing dark/letterboxed frames) match.

---

## What we refuse to do (“no gaming”)

- Lower `MATCH_GATES` (`hashMatchThreshold`, coverage, `minVisualScore`, `minSsim`, …) just to pass a fixture set
- Remap confidence with a curve that invents mid-90s from mid-80s evidence
- Use filename / soft metadata / duration equality as match signals
- Let audio (or any secondary signal) create a match when visual gates fail
- Let crop-embed create a match (gate OR) or rescue a match after SSIM fails
- Compare or blend confidence across different `fingerprint_version` values
- Re-run full-library all-pairs matching on every upload (use band-join ingest; full band-join only on bump/backfill)

**Enforcement today:** [`MATCH_GATES`](../packages/matching/src/score/pairs.ts) is exported and locked by `MATCH_GATES (no-gaming lock)` in [`pairs.test.ts`](../packages/matching/test/score/pairs.test.ts). Loosening thresholds fails CI. That does not stop a deliberate change — it forces the change to be intentional and reviewed.

If same-creative pairs fail: fix **geometry or hashing**, bump `FINGERPRINT_VERSION`, run the [bump playbook](#fingerprint_version-bump-playbook).

---

## Code map

| Concern                                 | Location                                                                                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Types + version + sample count          | [`packages/matching/src/shared/types.ts`](../packages/matching/src/shared/types.ts)                                                                                         |
| DCT + multi-crop                        | [`packages/matching/src/fingerprint/phash.ts`](../packages/matching/src/fingerprint/phash.ts)                                                                               |
| Haar wHash                              | [`packages/matching/src/fingerprint/whash.ts`](../packages/matching/src/fingerprint/whash.ts)                                                                               |
| Low-entropy tag                         | [`packages/matching/src/fingerprint/entropy.ts`](../packages/matching/src/fingerprint/entropy.ts)                                                                           |
| Sobel edge density                      | [`packages/matching/src/fingerprint/edge-density.ts`](../packages/matching/src/fingerprint/edge-density.ts)                                                                 |
| SSIM verify                             | [`packages/matching/src/fingerprint/ssim.ts`](../packages/matching/src/fingerprint/ssim.ts) `regionSsim` + [`meanAlignedCropSsim`](../packages/matching/src/score/pairs.ts) |
| LSH band keys                           | [`packages/matching/src/fingerprint/bands.ts`](../packages/matching/src/fingerprint/bands.ts)                                                                               |
| Align / score / confidence / gates      | [`packages/matching/src/score/pairs.ts`](../packages/matching/src/score/pairs.ts)                                                                                           |
| Band-join candidates + SSIM persist     | [`packages/matching/src/run/pipeline.ts`](../packages/matching/src/run/pipeline.ts) `computeAndPersistMatches`                                                              |
| Frame path helper                       | [`packages/matching/src/ingest/paths.ts`](../packages/matching/src/ingest/paths.ts) `frameBlobPath`                                                                         |
| Frame extract + fingerprint + R2 upload | [`apps/api/src/media/analyze/analyzer.ts`](../apps/api/src/media/analyze/analyzer.ts)                                                                                       |
| Schema (`video_frames`, `match_bands`)  | [`packages/shared/prisma/schema.prisma`](../packages/shared/prisma/schema.prisma)                                                                                           |
| Ingest match step (incremental bands)   | [`apps/api/src/server/worker/analyze-run.ts`](../apps/api/src/server/worker/analyze-run.ts)                                                                                 |
| Reanalyze after version bump            | [`apps/api/scripts/reanalyze-ready.ts`](../apps/api/scripts/reanalyze-ready.ts) (`pnpm reanalyze:ready`; API + worker must be running)                                      |
| Architecture overview                   | [`docs/architecture-plan.md`](./architecture-plan.md)                                                                                                                       |
