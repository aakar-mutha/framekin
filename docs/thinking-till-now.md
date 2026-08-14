# How can I detect if it’s the same video but in different aspects ratios?

I know we use fft for patten matching in photos but how do we handle videos?

Yes—treat this as **near-duplicate video detection**, not aspect-ratio detection. Aspect ratio is only one transformation: the same underlying footage might be letterboxed, pillarboxed, cropped, resized, re-encoded, frame-rate converted, or have an intro/outro added.

## Core approach

Build a **video fingerprint** from both spatial content (what frames look like) and temporal structure (how content evolves). Per-frame image hashes alone are a useful baseline, but they discard motion and timing, so combine them with sequence alignment.[^1_1]

1. **Normalize each video**
   - Decode at a fixed FPS, e.g. 1–2 fps for long-form videos or 5–10 fps for short clips.
   - Detect and remove black bars before comparison; FFmpeg’s `cropdetect` filter can estimate the active image area.[^1_2]
   - Resize the active region to a canonical size, e.g. 256x256, without stretching—use center crop or pad to square.
   - Optionally normalize brightness and convert to grayscale or a stable color space.
2. **Create a fingerprint per sampled frame**
   - Fast baseline: `dHash`, `pHash`, or wavelet hash; compare hashes by Hamming distance.
   - More robust: use embeddings from a vision model such as CLIP, DINOv2, or a video model, then compare with cosine similarity.
   - For heavily cropped/reframed copies, use local features such as ORB/SIFT plus RANSAC/homography verification rather than relying solely on whole-frame hashes.
3. **Match the frame sequences**
   - Do **not** compare frame $i$ only with frame $i$: the copy may start later, have ads removed, or use a different FPS.
   - Find a high-similarity contiguous run using sliding-window alignment; use dynamic time warping (DTW) if playback speed differs.
   - Add temporal features such as frame-to-frame differences, motion patterns, shot boundaries, and shot durations. Video fingerprints commonly combine spatial features with temporal signals like motion vectors and adjacent-frame differences.[^1_1]
4. **Use audio as a second signal**
   - Extract an audio fingerprint/spectrogram signature and align it separately; audio fingerprints commonly derive features from FFT or MFCC-style processing.[^1_1]
   - Fuse the audio and visual evidence. Audio is very strong when video is cropped or overlaid; visual evidence still works when audio is muted, replaced, or shifted.

## Handling different aspect ratios

There are three common cases:

| Transformation                     | Normalization / matcher                                                       |
| :--------------------------------- | :---------------------------------------------------------------------------- |
| Same image plus black bars         | Detect active content, crop bars, then resize                                 |
| Crop from 16:9 to 9:16/1:1         | Compare multiple crops or use local features / embeddings                     |
| “Fill” resize that cuts edges      | Use center and multi-region fingerprints; verify with feature correspondences |
| Full reframing, overlays, captions | Prefer deep embeddings and local-feature verification                         |
| Different speeds or cuts           | Sequence alignment / DTW and audio alignment                                  |

For the straightforward bar case, content cropping is the main fix. Tools that determine the _real_ aspect ratio commonly sample several points across the video rather than scan every frame, trading some accuracy for speed.[^1_3]

## Practical pipeline

For a production-friendly first version:

```text
video
  -> ffmpeg decode at 2 fps
  -> detect/crop bars
  -> resize to 256x256
  -> calculate pHash and/or CLIP embedding per frame
  -> approximate nearest-neighbor candidate search
  -> temporal alignment on candidates
  -> audio fingerprint check
  -> return match score, time offset, and confidence
```

A simple scoring model might be:

$$
score = 0.55 \cdot visual\_sequence + 0.30 \cdot audio\_alignment + 0.15 \cdot temporal\_consistency
$$

Tune those weights on labeled pairs from your own content; for mute-heavy or screen-recorded material, shift weight from audio to visual signals.

## FFT’s role

FFT is not the primary answer for this problem. It can support **correlation/template matching** and frequency-domain image operations, but it does not by itself solve temporal alignment, crops, re-edits, or different playback speeds. Frequency-domain normalized cross-correlation is one valid way to locate a template within an individual frame.[^1_4]

Use FFT more naturally for the **audio** path (spectral fingerprints) and use perceptual/deep visual features plus temporal alignment for the video path.

## Python-oriented stack

- **Extraction:** FFmpeg or PyAV
- **Basic visual hashes:** `imagehash` (`phash`, `dhash`, `whash`)
- **Robust visual match:** OpenCV ORB/SIFT + RANSAC, or PyTorch embeddings
- **Candidate retrieval:** FAISS / pgvector / OpenSearch vector index
- **Temporal matching:** NumPy/SciPy, DTW libraries, custom diagonal sliding-window search
- **Audio:** Chromaprint/AcoustID-style fingerprinting, or log-mel/MFCC features

Start with sampled pHashes plus temporal alignment—it is cheap and explainable. Then add CLIP/DINO-style embeddings and audio fingerprints only for candidate pairs, avoiding expensive comparisons across every pair in your corpus. Perceptual hashes aim to match perceptually similar content despite transformations such as compression and cropping, unlike byte-level checksums.[^1_5]
<span style="display:none">[^1_10][^1_11][^1_12][^1_13][^1_14][^1_15][^1_16][^1_17][^1_18][^1_19][^1_20][^1_21][^1_22][^1_23][^1_24][^1_25][^1_26][^1_27][^1_28][^1_29][^1_30][^1_6][^1_7][^1_8][^1_9]</span>

<div align="center">⁂</div>

[^1_1]: https://arxiv.org/html/2408.14155v1

[^1_2]: https://www.felixsanz.dev/snippets/how-to-remove-black-bars-from-videos

[^1_3]: https://www.tinymediamanager.org/blog/aspect-ratio-detection/

[^1_4]: https://www.mathworks.com/help/vision/ug/pattern-matching.html

[^1_5]: https://blog.americanarchive.org/2017/04/20/adventures-in-perceptual-hashing/

[^1_6]: https://www.reddit.com/r/VideoEditing/comments/ssahzf/how_can_i_determine_the_aspect_ratio_of_my_videos/

[^1_7]: https://stackoverflow.com/questions/60279804/getting-the-aspect-ratio-of-any-video

[^1_8]: https://stackoverflow.com/questions/8050530/how-to-get-aspect-ratio-from-video-file

[^1_9]: https://www.advalify.io/video-validator/video-aspect-ratio

[^1_10]: https://www.youtube.com/watch?v=h7apO7q16V0

[^1_11]: https://www.reddit.com/r/computervision/comments/ptp3hu/need_help_in_interpreting_images_returned_by/

[^1_12]: https://www.reddit.com/r/CommercialAV/comments/8ya0wq/device_that_detects_aspect_ratio_of_a_video_signal/

[^1_13]: https://dsp.stackexchange.com/questions/9866/matching-masked-images

[^1_14]: https://www.youtube.com/watch?v=kBZMnEYg24w

[^1_15]: https://dewesoft.com/blog/guide-to-fft-analysis

[^1_16]: https://pyimagesearch.com/2020/06/15/opencv-fast-fourier-transform-fft-for-blur-detection-in-images-and-video-streams/

[^1_17]: https://usage.imagemagick.org/fourier/

[^1_18]: https://www.reddit.com/r/computervision/comments/o8typx/using_fourier_transform_for_pattern_recognition/

[^1_19]: https://www.nature.com/articles/s41598-025-24016-5

[^1_20]: https://superuser.com/questions/810471/remove-mp4-video-top-and-bottom-black-bars-using-ffmpeg

[^1_21]: https://www.reddit.com/r/opencv/comments/1abqgm1/question_method_for_syncing_two_videos_by/

[^1_22]: https://www.reddit.com/r/learnpython/comments/1iagqh2/reliable_video_clip_duplicate_identification/

[^1_23]: https://stackoverflow.com/questions/54236427/find-frames-in-a-video-that-matches-an-image

[^1_24]: https://patents.google.com/patent/WO2011045424A1/en

[^1_25]: https://www.reddit.com/r/ffmpeg/comments/uemxrf/is_there_is_any_way_ffmpeg_can_remove_the_black/

[^1_26]: https://opencv-opencv.mintlify.app/tutorials/video-processing

[^1_27]: https://news.ycombinator.com/item?id=28829777

[^1_28]: https://www.youtube.com/watch?v=OkUPE3-50W4

[^1_29]: https://www.youtube.com/watch?v=UquTAf_9dVA

[^1_30]: https://ffmpeg-cookbook.com/en/articles/crop-black-bars/

---

# This is a reference demo of the expected behavior for the Framekin video matcher. It buckets MP4s into the canonical aspect ratios 9:16 · 1:1 · 4:5 · 16:9 (±1% tolerance; non-conforming videos are excluded as other) and detects which videos are the same underlying creative across aspect ratios. Sample videos are served from a private GCS bucket via short-lived server-side V4 signed URLs. The match logic here is a deterministic filename-stem heuristic that reproduces the groupings a correct perceptual matcher would produce on this set.

Understood: the demo’s filename-stem grouping is only a **reference oracle** for the sample set; the matcher should implement real visual matching while classifying each MP4 into `9:16`, `1:1`, `4:5`, `16:9`, or `other`.

## Classification

Use the video stream’s **display aspect ratio** (DAR), not just encoded width/height, because sample aspect ratio metadata can make the intended display shape differ from raw pixel dimensions. FFmpeg distinguishes display aspect ratio from stream/container metadata.[^2_1][^2_2]

```ts
const TARGETS = [
  { label: "9:16", ratio: 9 / 16 },
  { label: "1:1", ratio: 1 },
  { label: "4:5", ratio: 4 / 5 },
  { label: "16:9", ratio: 16 / 9 },
] as const;

function bucketAspectRatio(displayRatio: number) {
  const match = TARGETS.find(
    ({ ratio }) => Math.abs(displayRatio - ratio) / ratio <= 0.01,
  );

  return match?.label ?? "other";
}
```

Probe with `ffprobe` and derive:

$$
DAR = \frac{width \times SAR_{num}}{height \times SAR_{den}}
$$

Treat absent SAR as `1:1`. Exclude `other` from matching entirely.

## Matcher design

For each conforming video:

- Generate a short-lived signed `GET` URL only from your server; signed URLs provide time-limited permissions to a specific Cloud Storage object and can be used by anyone holding the URL until expiry.[^2_3]
- Decode a small, deterministic set of timestamps—e.g. 8–12 frames across 5%–95% of duration.
- Remove letterbox/pillarbox regions if applicable, then normalize each sampled frame to a fixed square representation.
- Generate a perceptual fingerprint per frame (`pHash`/`dHash` is sufficient for an MVP).
- Compare two videos via the **best aligned sequence score**, not merely corresponding timestamps.
- Declare a cross-aspect match only when enough sampled-frame pairs are below a Hamming-distance threshold.

A sensible result shape is:

```ts
type Video = {
  id: string;
  objectPath: string;
  signedUrl: string;
  durationSec: number;
  width: number;
  height: number;
  displayAspectRatio: number;
  aspectBucket: "9:16" | "1:1" | "4:5" | "16:9" | "other";
};

type CreativeGroup = {
  creativeId: string;
  videos: Array<Video & { matchConfidence: number }>;
};
```

## Matching strategy

Use the reference filename stems **only to validate your output locally**, never in the implementation. The matcher should be invariant to resolution, codec, bitrate, and aspect-ratio-specific crops; it should also avoid falsely grouping videos that merely share a thumbnail or static first frame.

For this project, a practical deterministic rule is:

```text
pairScore =
  median of each sampled frame's nearest matching-frame distance

sameCreative =
  pairScore <= threshold
  AND at least K distinct samples have good matches
  AND the match appears temporally distributed
```

The temporal-distribution rule matters: a shared logo card or a common end slate should not group otherwise unrelated creatives. Video fingerprints should represent both visual content and temporal behavior rather than treating a video only as a bag of isolated images.[^2_4]

## Server boundary

Keep GCS credentials and signing fully server-side. Return only metadata plus expiring URLs to the browser, and regenerate URLs on demand rather than persisting them; V4 signing uses a canonical request and cryptographic signature for the requested object.[^2_5]

For a polished submission, show:

- Aspect-ratio bucket counts, including excluded `other`
- Creative groups with one representative thumbnail/video
- Each variant’s aspect ratio and confidence
- A “no match” state for singletons
- Deterministic ordering, such as group by lowest object path then variants by canonical ratio
  <span style="display:none">[^2_10][^2_11][^2_12][^2_13][^2_14][^2_15][^2_16][^2_6][^2_7][^2_8][^2_9]</span>

<div align="center">⁂</div>

[^2_1]: https://superuser.com/questions/907933/correct-aspect-ratio-without-re-encoding-video-file

[^2_2]: https://ffmpeg.org/ffmpeg.html

[^2_3]: https://docs.cloud.google.com/storage/docs/access-control/signed-urls

[^2_4]: https://arxiv.org/html/2408.14155v1

[^2_5]: https://docs.cloud.google.com/storage/docs/access-control/signing-urls-manually

[^2_6]: https://stackoverflow.com/questions/58145068/what-is-the-difference-between-v4-and-v2-signing-process-for-google-cloud-storag

[^2_7]: https://stackoverflow.com/questions/24087249/ffmpeg-change-resolution-of-the-video-with-aspect-ratio

[^2_8]: https://oneuptime.com/blog/post/2026-02-17-how-to-generate-and-use-signed-urls-for-google-cloud-storage-objects/view

[^2_9]: https://github.com/endcycles/ffmpeg-engineering-handbook/blob/main/docs/operations/scaling.md

[^2_10]: https://www.rubydoc.info/gems/google-cloud-storage/Google%2FCloud%2FStorage%2FProject:signed_url

[^2_11]: https://www.ffmpeg-micro.com/blog/ffmpeg-scale-filter-preserve-aspect-ratio

[^2_12]: https://lsgeurope.com/post/signing-urls-in-gcp-convenience-vs-security

[^2_13]: https://www.reddit.com/r/ffmpeg/comments/vp6n7z/fixing_aspect_ratio_with_ffmpeg/

[^2_14]: https://cloud.google.com/blog/products/storage-data-transfer/uploading-images-directly-to-cloud-storage-by-using-signed-url

[^2_15]: https://www.mux.com/articles/convert-video-to-different-resolutions-with-ffmpeg

[^2_16]: https://issuetracker.google.com/141763664

---

# Okay, what do you suggest for architecting this system

I’d architect this as a **small asynchronous media-indexing system**, not a request-time video-processing application. For this project, keep the UI and orchestration in Next.js, but isolate FFmpeg/OpenCV work in a worker so the expensive, failure-prone part is independently retryable and testable.

## System shape

```text
Browser
  -> Next.js UI / Route Handlers
      -> Postgres: videos, analysis runs, fingerprints, groups
      -> Redis queue
          -> Media worker: GCS download/stream -> ffprobe -> FFmpeg -> fingerprint
              -> GCS signed URL service / private bucket

Browser
  <- API: bucketed videos, groups, processing state
```

Next.js Route Handlers are suitable for the thin API/BFF layer, since they support custom HTTP handlers using standard Request/Response APIs. Keep them focused on metadata, starting analysis, and returning results—not downloading or decoding MP4s.[^3_1]

## Components

| Component       | Responsibility                                                | Suggested implementation                            |
| :-------------- | :------------------------------------------------------------ | :-------------------------------------------------- |
| **Next.js app** | Results page, review UI, orchestration endpoints              | Next.js App Router, TypeScript                      |
| **Postgres**    | Durable run status, metadata, fingerprints, group assignments | Prisma/Drizzle + Postgres                           |
| **Queue**       | Decouples scan requests from media work                       | BullMQ + Redis                                      |
| **Worker**      | Fetches a video, probes, classifies, samples, fingerprints    | Node + FFmpeg/ffprobe; Python/OpenCV only if needed |
| **GCS adapter** | Lists allowed MP4s and returns expiring URLs                  | `@google-cloud/storage`, server only                |
| **Matcher**     | Computes pair/group similarity from persisted fingerprints    | Worker job or in-process service                    |
| **UI API**      | Returns stable application data and new signed playback URLs  | Route Handlers                                      |

A Redis-backed job queue is enough here; use a deterministic `jobId` such as `analyze:${objectGeneration}:${fingerprintVersion}` so re-clicking “Analyze” does not enqueue duplicate work. BullMQ custom job IDs are unique per queue and existing IDs prevent duplicate submission.[^3_2]

## Data model

Avoid storing signed URLs. They expire and are authorization artifacts, not durable domain data. Store the **GCS object path**, object generation/version, and derived metadata; mint playback URLs on read. GCS signed URLs give time-limited access to a specific Cloud Storage resource, and anyone possessing one can use it while active.[^3_3]

```sql
videos (
  id uuid primary key,
  gcs_bucket text not null,
  object_path text not null,
  object_generation text not null,
  filename text not null,

  status text not null, -- discovered | queued | processing | ready | failed
  duration_ms integer,
  width integer,
  height integer,
  sar_num integer,
  sar_den integer,
  display_aspect_ratio numeric,
  aspect_bucket text, -- 9:16 | 1:1 | 4:5 | 16:9 | other

  fingerprint_version text,
  error_code text,
  error_message text,
  analyzed_at timestamptz,

  unique (gcs_bucket, object_path, object_generation)
);

video_frame_fingerprints (
  video_id uuid references videos(id),
  sample_index integer,
  timestamp_ms integer,
  phash bigint,
  embedding vector, -- omit for MVP or use pgvector
  primary key (video_id, fingerprint_version, sample_index)
);

creative_groups (
  id uuid primary key,
  fingerprint_version text,
  representative_video_id uuid,
  score numeric,
  created_at timestamptz
);

creative_group_members (
  group_id uuid references creative_groups(id),
  video_id uuid references videos(id),
  confidence numeric,
  primary key (group_id, video_id)
);
```

The crucial fields are `object_generation` and `fingerprint_version`. If a bucket object changes or you improve your matching algorithm, you can reprocess exactly the affected videos without corrupting old results.

## Processing workflow

1. **Discover:** Server lists `.mp4` objects, upserts object metadata, and creates an analysis run.
2. **Enqueue:** Only new/changed object generations get an `analyze-video` job.
3. **Probe:** Worker uses `ffprobe` to get duration, width, height, rotation, and SAR/DAR metadata.
4. **Classify:** Compute display ratio and apply the ±1% canonical-ratio rule. Persist `other` and stop there.
5. **Fingerprint:** For conforming videos, sample deterministic timestamps, remove bars, normalize, and create frame hashes.
6. **Candidate retrieval:** Compare against videos in _different_ canonical aspect buckets, preferably with similar durations first.
7. **Verification:** Run a sequence-level visual score on candidates; create graph edges only above the match threshold.
8. **Group:** Compute connected components/union-find from accepted edges; persist one creative group per component.
9. **Serve:** UI fetches groups and playback URLs separately; signing occurs only when the UI needs a URL.

Design every worker job to be idempotent: retries must leave the final system state identical to a successful first run. Idempotent jobs should be atomic and narrow in scope, particularly where retries and external calls exist.[^3_4]

## Matching boundary

Separate **candidate generation** from **verification**:

```text
All conforming videos
  -> cheap per-frame pHash signatures
  -> candidate pairs via duration + hash similarity
  -> expensive sequence verification
  -> accepted pair edges
  -> connected components = creative groups
```

This avoids $O(n^2)$ full video comparisons. Even if the sample set is small, this is an easy senior-level design decision to explain.

For the MVP:

- Sample 12 timestamps between 5% and 95% of duration
- Resize active video content to 64x64 grayscale
- Compute pHash for each frame
- Use Hamming distance for candidate matching
- Require, for example, 7 of 12 distributed samples to match
- Require matches across at least 60% of the video timeline
- Match only across different aspect buckets if that is the product requirement

The temporal coverage rule prevents a repeated logo, opening frame, or end card from producing a false creative match.

## Aspect-ratio handling

Calculate **display** aspect ratio, including pixel aspect ratio, then bucket it:

```ts
const displayRatio = (width * sarNum) / sarDen / height;

const CANONICAL = {
  "9:16": 9 / 16,
  "1:1": 1,
  "4:5": 4 / 5,
  "16:9": 16 / 9,
} as const;

function aspectBucket(ratio: number) {
  for (const [name, expected] of Object.entries(CANONICAL)) {
    if (Math.abs(ratio - expected) / expected <= 0.01) return name;
  }
  return "other";
}
```

Display aspect ratio can differ from raw encoded dimensions because sample aspect ratio represents pixel shape; FFmpeg supports storing display aspect ratio separately.[^3_5][^3_6]

## API contract

```text
POST /api/runs
  -> creates analysis run, enqueues changed videos
  <- { runId, status: "queued" }

GET /api/runs/:runId
  <- {
       status: "processing" | "complete" | "failed",
       counts: { total, ready, processing, excluded, failed },
       buckets: { "9:16": 8, "1:1": 4, "4:5": 3, "16:9": 6, other: 2 }
     }

GET /api/runs/:runId/groups
  <- {
       groups: [
         {
           id,
           representative: { videoId, aspectBucket, thumbnailUrl },
           variants: [{ videoId, aspectBucket, confidence, thumbnailUrl }]
         }
       ],
       ungrouped: [...]
     }

POST /api/videos/:id/playback-url
  <- { url, expiresAt }
```

The API gives the frontend no bucket credentials, no arbitrary-object signing endpoint, and no long-lived links.

## Take-home scope

I would submit this in **two layers**:

- **Required implementation:** Next.js + Postgres + a single worker process, FFmpeg/ffprobe, pHash sequence matching, signed URL endpoint, clear processing/error states.
- **Explicit evolution path:** embeddings + vector retrieval, audio fingerprinting, separate worker deployment, object-change events, and human review tools for uncertain matches.

Do **not** introduce Kubernetes, Kafka, or a multi-service deployment just because you can. Your KEDA/Celery experience makes this architecture natural, but the senior signal here is disciplined scope: queue boundaries, durable state, idempotency, security, deterministic matching, and a credible path to scale.[^3_7]
<span style="display:none">[^3_10][^3_11][^3_12][^3_13][^3_14][^3_15][^3_16][^3_17][^3_18][^3_8][^3_9]</span>

<div align="center">⁂</div>

[^3_1]: https://nextjs.org/docs/app/api-reference/file-conventions/route

[^3_2]: https://taskforcesh-bullmq.mintlify.app/jobs/job-ids

[^3_3]: https://docs.cloud.google.com/storage/docs/access-control/signed-urls

[^3_4]: https://docs.bullmq.io/patterns/idempotent-jobs

[^3_5]: https://superuser.com/questions/907933/correct-aspect-ratio-without-re-encoding-video-file

[^3_6]: https://ffmpeg.org/ffmpeg.html

[^3_7]: https://www.perplexity.ai/search/a6cc6915-2394-4090-b614-95f4182e8664

[^3_8]: https://nextjs.org/docs/app/getting-started/route-handlers

[^3_9]: https://oneuptime.com/blog/post/2026-01-24-nextjs-route-handlers/view

[^3_10]: https://stackoverflow.com/questions/58145068/what-is-the-difference-between-v4-and-v2-signing-process-for-google-cloud-storag

[^3_11]: https://x.com/nextjs/status/1626341664402051072

[^3_12]: https://docs.bullmq.io/guide/queues

[^3_13]: https://oneuptime.com/blog/post/2026-02-17-how-to-generate-and-use-signed-urls-for-google-cloud-storage-objects/view

[^3_14]: https://www.youtube.com/watch?v=27Uj6BeIDV0

[^3_15]: https://oneuptime.com/blog/post/2026-01-21-bullmq-custom-job-ids/view

[^3_16]: https://www.rubydoc.info/gems/google-cloud-storage/Google%2FCloud%2FStorage%2FProject:signed_url

[^3_17]: https://www.youtube.com/watch?v=xirQ7AMyTM8

[^3_18]: https://docs.bullmq.io/guide/jobs/job-ids

---

# I would use a nextjs workflow instead of a queue

I agree—that is a cleaner choice for this project. Use a **durable Next.js workflow** as the orchestration layer, with FFmpeg analysis isolated into retryable workflow steps, instead of exposing Redis/BullMQ infrastructure that does not add much product value here.

A workflow can execute asynchronously, persist progress across restarts, and retry a failed step without re-running completed work.[^4_1][^4_2]

## Revised architecture

```text
Browser
  -> Next.js Route Handler: POST /api/analysis-runs
      -> Create analysis_run record in Postgres
      -> Start analyzeLibraryWorkflow(runId)
      <- { runId }

analyzeLibraryWorkflow
  -> list MP4 objects from private GCS bucket
  -> upsert video records
  -> analyzeVideoWorkflow(videoId) in bounded parallel batches
       -> inspect metadata with ffprobe
       -> classify aspect ratio
       -> sample frames + create fingerprint
       -> persist features
  -> matchVideosWorkflow(runId)
       -> candidate generation
       -> sequence verification
       -> persist groups

Browser
  -> GET /api/analysis-runs/:id
  -> GET /api/analysis-runs/:id/groups
  <- Postgres-backed progress and results
```

Route Handlers remain thin: create the run, start the workflow, return immediately, and serve persisted status/results. They should never wait for GCS listing, FFmpeg processing, or matching.

## Workflow boundaries

Your workflow should express the **business process**, while `use step` units isolate side effects and failure domains:

```ts
export async function analyzeLibraryWorkflow(runId: string) {
  "use workflow";

  const videoIds = await discoverVideosStep(runId);

  await processInBatches(videoIds, 4, async (videoId) => {
    await analyzeVideoWorkflow(runId, videoId);
  });

  await buildCreativeGroupsStep(runId);
  await finalizeRunStep(runId);
}
```

```ts
export async function analyzeVideoWorkflow(runId: string, videoId: string) {
  "use workflow";

  const metadata = await probeVideoStep(videoId);

  const bucket = await classifyAspectStep(videoId, metadata);
  if (bucket === "other") {
    await markExcludedStep(runId, videoId);
    return;
  }

  const frames = await extractNormalizedFramesStep(videoId, metadata);
  await persistFingerprintStep(videoId, frames);
  await markReadyStep(runId, videoId);
}
```

Workflow steps should be small and independently retryable: if extraction fails, retry extraction—not discovery, metadata probing, or previous videos. Workflow frameworks record step state and retry failed steps automatically; retry limits can be configured, with three retries commonly being the default.[^4_2][^4_1]

## Important nuance: FFmpeg

The workflow controls **when** work happens; it does not make FFmpeg execution lightweight. Your frame-extraction step still needs a runtime capable of running FFmpeg, with enough disk, memory, and execution time.

For the demo, the simplest approach is:

```text
workflow step
  -> create server-side signed GCS GET URL
  -> download/stream MP4 to /tmp
  -> run ffprobe and FFmpeg
  -> write compact fingerprints to Postgres
  -> delete temporary file
```

Never return the signed URL from the worker or save it in Postgres. Persist the GCS object path and generate a fresh URL only when the browser asks to play a video. A GCS signed URL grants temporary access to a specific object, and it can be used by anyone who has it until expiry.[^4_3]

If the workflow runtime cannot reliably run FFmpeg, keep the workflow but make `extractNormalizedFramesStep` call a small containerized media endpoint. That is still workflow-first orchestration—not a queue-based architecture.

## Concurrency control

Start conservatively—**3 to 5 videos concurrently**—because decoding several MP4s simultaneously can saturate CPU, memory, or temporary disk. Make concurrency an explicit constant and explain that it would be tuned from observed resource usage.

```ts
const VIDEO_ANALYSIS_CONCURRENCY = 4;
const FRAME_SAMPLE_COUNT = 12;
const FINGERPRINT_VERSION = "v1";
```

Do not fan out one workflow per video without a bound; a large library can create a self-inflicted denial of service.

## Idempotency and state

Still design it as though the workflow can retry any step:

- Give an analysis run a stable `runId`.
- Key a video by `(bucket, objectPath, objectGeneration)`.
- Include `fingerprintVersion`, such as `v1-phash-12frames-cropbars`.
- Make persistence upserts, not inserts.
- Record per-video status: `discovered`, `processing`, `ready`, `excluded`, or `failed`.
- Use deterministic group construction so a rerun generates the same group IDs/order.
- Treat a workflow retry as normal, not exceptional.

Durable workflow systems store execution state/checkpoints so a process can resume after an interruption rather than restarting the whole process.[^4_4]

## Suggested steps

| Step                     | Input       | Output                         | Retry behavior                        |
| :----------------------- | :---------- | :----------------------------- | :------------------------------------ |
| `discoverVideosStep`     | `runId`     | Object identities              | Retry transient GCS failures          |
| `probeVideoStep`         | `videoId`   | Duration, dimensions, SAR      | Retry download/probe failure          |
| `classifyAspectStep`     | Metadata    | Canonical bucket / `other`     | No meaningful external failure        |
| `extractFramesStep`      | `videoId`   | Normalized frame buffers/files | Retry FFmpeg/resource failures        |
| `fingerprintStep`        | Frames      | Compact hashes/features        | Retry only computation/runtime faults |
| `persistFingerprintStep` | Fingerprint | Stored versioned output        | Upsert; safe to repeat                |
| `matchCandidatesStep`    | `runId`     | Candidate pairs                | Deterministic, retry-safe             |
| `verifyAndGroupStep`     | Candidates  | Creative groups                | Transactional replace/upsert          |
| `finalizeRunStep`        | `runId`     | Complete state                 | Only when all analysis is terminal    |

## What I’d say in the README

> I chose a durable workflow instead of a separate job queue because the application’s primary background process is a finite, observable analysis pipeline: discover videos, analyze each video, then group variants. The workflow provides persisted progress, retries, and resumability while keeping orchestration colocated with the Next.js application. FFmpeg work remains isolated into bounded, retryable steps; a production scale-out path would move that single extraction step behind a containerized media service without changing the workflow contract.

That’s a strong decision for this project: simple operationally, visibly resilient, and directly aligned with the product’s asynchronous pipeline.
<span style="display:none">[^4_10][^4_11][^4_12][^4_13][^4_14][^4_15][^4_16][^4_5][^4_6][^4_7][^4_8][^4_9]</span>

<div align="center">⁂</div>

[^4_1]: https://workflow-sdk.dev/docs/foundations/errors-and-retries

[^4_2]: https://vercel.com/academy/svelte-on-vercel/durable-tasks

[^4_3]: https://docs.cloud.google.com/storage/docs/access-control/signed-urls

[^4_4]: https://www.dbos.dev/blog/durable-nextjs-background-tasks

[^4_5]: https://vercel.com/docs/workflows

[^4_6]: https://www.reddit.com/r/nextjs/comments/qspw4v/how_to_do_background_jobs_workers_tasks_etc/

[^4_7]: https://render.com/articles/nextjs-background-jobs-postgresql-production

[^4_8]: https://github.com/vercel/next.js/discussions/33989

[^4_9]: https://www.inngest.com/blog/background-jobs-realtime-nextjs

[^4_10]: https://www.reddit.com/r/nextjs/comments/uhhmga/best_way_to_deal_with_long_background_jobs_when/

[^4_11]: https://gist.github.com/johnlindquist/5c5cadd264d9a5de6a09f3a0fce7988b

[^4_12]: https://dev.to/bardaq/long-running-tasks-with-nextjs-a-journey-of-reinventing-the-wheel-1cjg

[^4_13]: https://railway.com/deploy/vercel-workflow

[^4_14]: https://upstash.com/docs/qstash/features/background-jobs

[^4_15]: https://www.youtube.com/watch?v=7KZS0syLrUo\&vl=en-US

[^4_16]: https://vercel.com/blog/a-new-programming-model-for-durable-execution

---

# It can be in memory for the POC, we don’t need to store it anywhere

Yes—then simplify aggressively. For a POC, keep the **entire catalog, analysis state, fingerprints, and groups in process memory** and use the workflow only to prevent the analysis request from blocking the UI.

This means results disappear on server restart, redeploy, cold start, or a different server instance. That is an acceptable, explicit POC trade-off; it is not a production architecture. Workflow systems themselves may use persisted execution state for durability, but your application-level results do not need a database.[^5_1][^5_2]

## Minimal architecture

```text
Browser
  -> POST /api/analyze
      -> start analyzeVideosWorkflow()
      <- { runId }

Workflow
  -> list MP4s in private GCS bucket
  -> create signed URLs internally
  -> ffprobe: duration + DAR
  -> bucket aspect ratio
  -> sample frames with FFmpeg
  -> compute fingerprints
  -> match groups
  -> write result to in-memory store

Browser
  -> GET /api/analyze/:runId
  <- current status + partial/final groups
```

There is no Postgres, Redis, Prisma, BullMQ, object-event subscription, or persisted job metadata.

## In-memory state

A module-level `Map` is enough:

```ts
// lib/analysis-store.ts
export type RunStatus = "queued" | "processing" | "complete" | "failed";

export type AspectBucket = "9:16" | "1:1" | "4:5" | "16:9" | "other";

export type AnalyzedVideo = {
  id: string;
  objectPath: string;
  filename: string;
  aspectBucket: AspectBucket;
  width: number;
  height: number;
  durationMs: number;
  frameHashes?: string[];
  error?: string;
};

export type CreativeGroup = {
  id: string;
  videos: Array<{
    videoId: string;
    confidence: number;
  }>;
};

export type AnalysisRun = {
  id: string;
  status: RunStatus;
  phase: "discovering" | "analyzing" | "matching" | "complete";
  total: number;
  processed: number;
  videos: AnalyzedVideo[];
  groups: CreativeGroup[];
  error?: string;
  createdAt: number;
  completedAt?: number;
};

declare global {
  // Prevents recreation during local Next.js hot reload.
  var analysisRuns: Map<string, AnalysisRun> | undefined;
}

export const analysisRuns =
  globalThis.analysisRuns ?? new Map<string, AnalysisRun>();

if (process.env.NODE_ENV !== "production") {
  globalThis.analysisRuns = analysisRuns;
}
```

The `globalThis` guard is useful in development because module reloads can otherwise recreate module-scoped state. Do not imply it is durable: production serverless invocations may run in different isolated instances.

## Workflow shape

```ts
export async function analyzeVideosWorkflow(runId: string) {
  "use workflow";

  try {
    updateRun(runId, { status: "processing", phase: "discovering" });

    const objects = await listMp4ObjectsStep();
    updateRun(runId, { total: objects.length, phase: "analyzing" });

    const videos = await analyzeWithConcurrency(objects, 4, analyzeOneVideo);
    updateRun(runId, { videos, processed: videos.length, phase: "matching" });

    const groups = await groupVideosStep(videos);

    updateRun(runId, {
      groups,
      status: "complete",
      phase: "complete",
      completedAt: Date.now(),
    });
  } catch (error) {
    updateRun(runId, {
      status: "failed",
      error: error instanceof Error ? error.message : "Analysis failed",
    });
  }
}
```

Each unit that touches GCS or runs FFmpeg should be a dedicated step, for example `listMp4ObjectsStep`, `probeVideoStep`, `extractFramesStep`, and `fingerprintFramesStep`. Workflows are designed to isolate steps, retry failures, and resume the overall function from completed work.[^5_3][^5_4]

## API endpoints

```ts
// app/api/analyze/route.ts
export async function POST() {
  const runId = crypto.randomUUID();

  analysisRuns.set(runId, {
    id: runId,
    status: "queued",
    phase: "discovering",
    total: 0,
    processed: 0,
    videos: [],
    groups: [],
    createdAt: Date.now(),
  });

  await start(analyzeVideosWorkflow, [runId]);

  return Response.json({ runId }, { status: 202 });
}
```

```ts
// app/api/analyze/[runId]/route.ts
export async function GET(
  _: Request,
  { params }: { params: Promise<{ runId: string }> },
) {
  const { runId } = await params;
  const run = analysisRuns.get(runId);

  if (!run) {
    return Response.json(
      { error: "Run not found or server state was reset" },
      { status: 404 },
    );
  }

  return Response.json(run);
}
```

The frontend starts the job, polls every 1–2 seconds while the state is `queued` or `processing`, then renders buckets and creative groups on completion.

## Keep URLs ephemeral

Even in this stripped-down version:

- Store `objectPath`, not a signed URL.
- Create a signed GCS playback URL in `GET /api/videos/:id/playback-url`, or include it only in the response immediately before display.
- Do not expose a generic endpoint that signs arbitrary bucket paths.

A signed URL grants whoever holds it temporary access to its specific GCS object, so it should remain server-generated and short-lived.[^5_5]

## POC constraints

Put these plainly in the README:

- Results are held in process memory and are intentionally lost on restart, deployment, or cold start.
- The POC assumes a single application instance.
- The sample library is small enough for bounded concurrent FFmpeg analysis.
- The workflow provides orchestration/retries, but an in-memory result store cannot guarantee completed-result recovery.
- Production would replace `analysisRuns` with Postgres/object storage and move media extraction to a container worker if processing volume requires it.

One caveat: local Workflow development may itself write workflow data to a `.workflow-data/` directory; that is framework execution state, distinct from your app’s intentionally in-memory result store.[^5_6]
<span style="display:none">[^5_10][^5_11][^5_12][^5_13][^5_14][^5_15][^5_16][^5_17][^5_18][^5_7][^5_8][^5_9]</span>

<div align="center">⁂</div>

[^5_1]: https://byteiota.com/vercel-workflow-dev-kit-durable-ai-agents/

[^5_2]: https://vercel.com/workflow

[^5_3]: https://vercel.com/academy/svelte-on-vercel/durable-tasks

[^5_4]: https://workflow-sdk.dev/docs/foundations/errors-and-retries

[^5_5]: https://docs.cloud.google.com/storage/docs/access-control/signed-urls

[^5_6]: https://workflow-sdk.dev/docs/deploying

[^5_7]: https://vercel.com/docs/workflows

[^5_8]: https://www.youtube.com/watch?v=kmV-qg4uoNI

[^5_9]: https://nextjs.org/docs/app/getting-started/route-handlers

[^5_10]: https://www.youtube.com/watch?v=VAbQM-BWkYk

[^5_11]: https://gist.github.com/johnlindquist/5c5cadd264d9a5de6a09f3a0fce7988b

[^5_12]: https://www.youtube.com/watch?v=J4pdHM-oG-s

[^5_13]: https://oneuptime.com/blog/post/2026-01-24-nextjs-route-handlers/view

[^5_14]: https://vercel.com/i/agent-memory

[^5_15]: https://workflow-sdk.dev/

[^5_16]: https://www.reddit.com/r/nextjs/comments/14ejyhz/what_exactly_are_route_handlers_for_can_i_use_it/

[^5_17]: https://vercel.com/blog/a-new-programming-model-for-durable-execution

[^5_18]: https://github.com/vercel/workflow

---

# Deploy on Render’s Free Web Service plan. Process everything in memory — no database. Uploaded videos and fingerprints live in process memory for the life of the instance, which is fine.

No. Cold starts up to ~1 minute after idle are acceptable; the reviewer warms the service and tolerates the spin-up. Just make sure the first request after wake-up succeeds.

That deployment model is appropriate for this POC: **one Render Free Web Service, one Next.js process, one in-memory analysis store, no database**. The only requirement is that the service boots reliably and returns a successful response after Render wakes it.

Render spins down inactive free web services after 15 minutes; the next HTTP request wakes them, typically taking about one minute, and local filesystem changes are lost when the service spins down.[^6_1]

## Final architecture

```text
Reviewer browser
  -> Render Free Web Service
      -> Next.js application
          -> In-memory Map
              - uploaded video buffers / temp file references
              - aspect-ratio metadata
              - pHash arrays
              - detected groups
              - workflow / analysis state
          -> FFmpeg + ffprobe installed in image
          -> server-side GCS V4 signing
              -> private GCS sample bucket
```

No Postgres, Redis, external queue, persistent disk, or stored signed URLs.

## In-memory lifecycle

```ts
type AppState = {
  videos: Map<string, VideoRecord>;
  runs: Map<string, AnalysisRun>;
  groups: Map<string, CreativeGroup>;
};

const state = globalThis.__framekinPocState ?? {
  videos: new Map(),
  runs: new Map(),
  groups: new Map(),
};

globalThis.__framekinPocState = state;
```

Use `globalThis` so local hot reload does not recreate your state unnecessarily. State remains available only while the same Render process remains alive.

Be explicit in the README:

> This is an intentionally ephemeral POC. The application stores uploaded videos, derived fingerprints, and match groups in process memory only. State resets after service restart, redeploy, or free-tier idle spin-down. This is acceptable for the evaluation workflow: upload or load the sample set, run analysis, review results during the active instance lifetime.

## Wake-up-safe first request

Make the root route and a health endpoint extremely cheap: neither should invoke FFmpeg, list GCS objects, generate signed URLs, nor initialize the workflow.

```ts
// app/api/health/route.ts
export async function GET() {
  return Response.json({
    ok: true,
    service: "framekin-video-poc",
    now: new Date().toISOString(),
  });
}
```

Configure Render’s health-check path as `/api/health`. HTTP health checks must respond with a `2xx` or `3xx` status within five seconds; Render uses them to determine whether a deployed instance is ready to receive traffic.[^6_2]

Your root page should render instantly with:

- “Service ready”
- “Load sample library” button
- “Upload videos” input, if uploads are required
- Clear notice: “Analysis is session-instance scoped; data clears after restart”

The reviewer’s initial page request warms the service. The expensive work begins only after they click **Load and analyze**.

## Do not rely on uploaded files

If sample videos live in the private GCS bucket, do **not** permanently download them into the Render filesystem or assume `/tmp` survives. After spin-down, local filesystem changes are gone.[^6_1]

Instead, retain only in-memory metadata while running:

```ts
type VideoRecord = {
  id: string;
  objectPath: string;
  filename: string;
  aspectBucket?: AspectBucket;
  durationMs?: number;
  hashes?: bigint[];
  status: "discovered" | "processing" | "ready" | "other" | "failed";
};
```

When FFmpeg needs source media:

1. Generate a short-lived signed URL server-side.
2. Stream/download the object into `/tmp`.
3. Run `ffprobe` and frame extraction.
4. Keep only small derived outputs—metadata and hashes—in memory.
5. Delete the temporary MP4 and extracted frame files in `finally`.

This stays well within the intended ephemeral model and avoids keeping full videos resident in Node memory.

## Workflow caveat

You can still use the Next.js workflow for the analysis pipeline, but do **not** promise end-to-end durability. A workflow may resume its own recorded step state, while your `Map` disappears after a restart; after waking, a resumed workflow cannot safely assume its referenced in-memory video results still exist. Workflow systems are designed to record steps and resume from successful checkpoints, which is distinct from the POC’s intentionally non-durable application state.[^6_3]

For this POC, choose one of these clean behaviors after a restart:

- **Simplest:** On startup, state is empty; the user clicks **Load and analyze** again.
- **Safer:** Give every run an `instanceId` generated at boot. If a stale workflow/run callback sees a mismatched instance ID, mark/ignore it rather than mutating a new process’s state.

```ts
export const INSTANCE_ID = crypto.randomUUID();

type AnalysisRun = {
  id: string;
  instanceId: string;
  status: "queued" | "processing" | "complete" | "failed";
  // ...
};

function assertCurrentInstance(run: AnalysisRun) {
  if (run.instanceId !== INSTANCE_ID) {
    throw new Error("Analysis state expired after service restart");
  }
}
```

## Render setup

Use a Dockerfile so FFmpeg is predictable:

```dockerfile
FROM node:22-bookworm-slim AS base

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=10000

EXPOSE 10000

CMD ["npm", "start"]
```

Set the Next server to bind to Render’s assigned `PORT`:

```json
{
  "scripts": {
    "start": "next start -p ${PORT:-10000}"
  }
}
```

Configure:

```yaml
services:
  - type: web
    name: framekin-video-poc
    runtime: docker
    plan: free
    healthCheckPath: /api/health
    envVars:
      - key: NODE_ENV
        value: production
      - key: GCS_BUCKET_NAME
        sync: false
      - key: GCP_SERVICE_ACCOUNT_JSON
        sync: false
```

Render permits a configured health-check path on web services, and its HTTP check considers a `2xx`/`3xx` response within five seconds healthy.[^6_2]

## Memory discipline

Avoid actually holding uploaded MP4 byte arrays in a `Map` if uploads may be large. “In memory” should mean **derived application state**, not necessarily every raw video byte.

- Keep raw uploads in `/tmp` only for the current analysis.
- Keep at most 3–4 videos actively decoding at once.
- Delete temporary files immediately after fingerprint extraction.
- Store only `objectPath`, dimensions, aspect bucket, duration, 8–12 frame hashes, and match results in the `Map`.
- Downsample frames before hashing; never retain decoded frame buffers after the hash is written.

That gives you an intentionally ephemeral but reviewer-friendly POC: first request wakes the app, second interaction launches analysis, and all results are immediately available until the instance sleeps or restarts.
<span style="display:none">[^6_10][^6_11][^6_12][^6_13][^6_14][^6_15][^6_16][^6_4][^6_5][^6_6][^6_7][^6_8][^6_9]</span>

<div align="center">⁂</div>

[^6_1]: https://render.com/docs/free

[^6_2]: https://render.com/docs/health-checks

[^6_3]: https://byteiota.com/vercel-workflow-dev-kit-durable-ai-agents/

[^6_4]: https://render.com/docs/web-services

[^6_5]: https://www.reddit.com/r/webdev/comments/1dhp7qo/rendercom_users_beware_rendercom_permanently/

[^6_6]: https://kuberns.com/blogs/render-backend-deployment/

[^6_7]: https://render.com/docs/disks

[^6_8]: https://render.com/docs/uptime-best-practices

[^6_9]: https://expresstech.io/best-render-alternatives-in-2026-no-cold-starts/

[^6_10]: https://www.reddit.com/r/rails/comments/13oqeet/is_rendercom_free/

[^6_11]: https://github.com/postgresml/render-healthcheck

[^6_12]: https://www.mgsoftware.nl/en/alternatieven/render-alternatives

[^6_13]: https://www.srvrlss.io/provider/render/

[^6_14]: https://render.com/docs/troubleshooting-deploys

[^6_15]: https://render.com/docs/your-first-deploy

[^6_16]: https://github.com/pocketbase/pocketbase/discussions/6992

---

# We can also use sandboxes if we need Python services to support parallel calls in the workflow making it essentially scalable as well

Yes—this is a good **scale-out path** while keeping the Render app itself intentionally simple and stateless. The Next.js workflow orchestrates the run, and each expensive video-analysis task executes in an isolated Python sandbox, so individual FFmpeg/OpenCV workloads do not compete for the Render instance’s CPU or memory.

Vercel Sandbox supports isolated environments, including a `python3.13` runtime, and can create multiple parallel instances from a common snapshot.[^7_1][^7_2]

## Architecture

```text
Render Free Web Service
  -> Next.js UI + API
  -> in-memory analysis state
  -> workflow orchestrator
       -> bounded parallel calls
           -> Python sandbox A: analyze video 1
           -> Python sandbox B: analyze video 2
           -> Python sandbox C: analyze video 3
           -> Python sandbox D: analyze video 4
       -> collect fingerprints
       -> in-memory matching + groups
  -> return results to browser
```

The Render instance remains responsible for lightweight work only:

- Listing GCS objects
- Creating server-side, short-lived signed URLs
- Starting and monitoring the analysis workflow
- Holding the active POC result state in memory
- Performing final matching/grouping
- Serving the UI and fresh playback URLs

Each sandbox owns the CPU-heavy steps:

- Downloading one MP4 from its signed URL
- Running `ffprobe`
- Classifying aspect ratio
- Sampling and normalizing frames
- Creating pHashes or embeddings
- Returning compact JSON: metadata plus hashes/features
- Deleting files and terminating

## Sandbox contract

Keep the boundary narrow and serializable. Do **not** pass raw video bytes back to Render.

```ts
type AnalyzeVideoInput = {
  videoId: string;
  objectPath: string;
  signedReadUrl: string;
  fingerprintVersion: "v1-phash-12frames";
  sampleCount: number;
};

type AnalyzeVideoResult = {
  videoId: string;
  status: "ready" | "other" | "failed";
  error?: string;

  width?: number;
  height?: number;
  sar?: { numerator: number; denominator: number };
  displayAspectRatio?: number;
  aspectBucket?: "9:16" | "1:1" | "4:5" | "16:9" | "other";
  durationMs?: number;

  samples?: Array<{
    timestampMs: number;
    perceptualHash: string;
  }>;
};
```

The sandbox downloads and processes the media locally, but sends only a few kilobytes of derived data to the Render process.

## Parallelism

Dispatch sandbox work with a **hard concurrency limit**, not unrestricted `Promise.all`. Parallel workflow steps can execute concurrently, and workflow systems support configurable limits so work beyond the limit waits instead of overwhelming dependencies.[^7_3][^7_4]

```ts
const SANDBOX_CONCURRENCY = 4;

async function analyzeBatch(videos: VideoToAnalyze[]) {
  return mapWithConcurrency(videos, SANDBOX_CONCURRENCY, async (video) => {
    const signedReadUrl = await signGcsReadUrl(video.objectPath);

    return analyzeVideoInSandbox({
      videoId: video.id,
      objectPath: video.objectPath,
      signedReadUrl,
      fingerprintVersion: "v1-phash-12frames",
      sampleCount: 12,
    });
  });
}
```

Start at **four concurrent sandboxes** for the POC. Increase only after verifying sandbox concurrency quotas, GCS bandwidth, and end-to-end latency; sandbox capacity is platform- and plan-dependent.

## Prebuilt media image

Avoid installing Python dependencies and FFmpeg on every task. Create a reusable sandbox snapshot with:

```text
Python 3.13
ffmpeg / ffprobe
opencv-python-headless
numpy
Pillow
ImageHash
```

Then spin each per-video sandbox from that snapshot:

```ts
const sandbox = await Sandbox.create({
  snapshot: process.env.MEDIA_SANDBOX_SNAPSHOT_ID!,
  timeout: 5 * 60 * 1000,
});

await sandbox.writeFiles([
  {
    path: "/tmp/input.json",
    content: JSON.stringify(input),
  },
]);

const result = await sandbox.runCommand("python", [
  "/app/analyze_video.py",
  "/tmp/input.json",
]);
```

Sandbox snapshots are specifically intended to capture filesystem state and let you quickly create multiple parallel sandbox instances from the same prepared environment.[^7_2]

## Python worker behavior

```text
read analysis input
  -> download signed URL to /tmp/input.mp4
  -> ffprobe JSON
  -> compute DAR and canonical bucket
  -> if other: emit minimal result and exit
  -> choose deterministic timestamps
  -> FFmpeg extracts normalized JPG/PNG frames
  -> strip bars / normalize active content
  -> compute pHash for each frame
  -> print a single JSON result to stdout
  -> remove /tmp artifacts in finally
```

Make stdout **JSON only**. Send logs to stderr so the orchestrator can reliably parse output.

## Failure policy

Treat sandbox analysis as an independent, retryable unit:

| Failure                    | Behavior                                             |
| :------------------------- | :--------------------------------------------------- |
| GCS URL expired            | Regenerate URL and retry that video once             |
| GCS/FFmpeg transient error | Retry sandbox call with bounded exponential backoff  |
| Corrupt/unsupported MP4    | Persist `failed`; continue the remaining library     |
| `other` aspect ratio       | Persist `other`; do not fingerprint or match         |
| Sandbox timeout            | Mark that video failed; do not fail the entire run   |
| Render restart             | In-memory run disappears; reviewer restarts analysis |

This is particularly important because the POC intentionally has no durable state. The workflow can improve isolation and retry behavior, but it cannot make a process-local `Map` survive Render spin-down.

## Important mismatch to acknowledge

There is one deployment inconsistency to resolve: **Vercel Sandboxes are Vercel infrastructure**, while your web service is deployed on Render. That can work if your Render service is allowed to authenticate to and call the Sandbox API, but it adds cross-platform credentials, network dependency, and potential billing/plan constraints.

For this project, I would phrase it as:

> The deployed POC processes videos in the Render instance with bounded concurrency. The workflow’s extraction boundary is intentionally adapter-based: `MediaAnalyzer.analyze(video)` can dispatch to isolated Python sandboxes for horizontal scale without changing the workflow, API, or matching logic.

That is stronger than making the reviewer’s happy path depend on a second platform. Sandboxes are great as an **optional implementation or documented scale path**, but for the actual Render-Free submission, first ensure that local FFmpeg analysis works end to end.
<span style="display:none">[^7_10][^7_11][^7_12][^7_13][^7_14][^7_15][^7_5][^7_6][^7_7][^7_8][^7_9]</span>

<div align="center">⁂</div>

[^7_1]: https://vercel.com/docs/sandbox/sdk-reference

[^7_2]: https://vercel.com/sandbox

[^7_3]: https://github.com/vercel/workflow/discussions/301

[^7_4]: https://vercel.com/academy/svelte-on-vercel/multi-step-workflows

[^7_5]: https://vercel.com/docs/sandbox

[^7_6]: https://docs.parallel.ai/integrations/vercel

[^7_7]: https://vercel.com/docs/workflows/python

[^7_8]: https://vercel.com/changelog/vercel-sandbox-increases-concurrency-and-port-limits

[^7_9]: https://vercel.com/kb/guide/python-ai-sdk-vercel-sandbox

[^7_10]: https://docs.cloud.google.com/workflows/docs/reference/syntax/parallel-steps

[^7_11]: https://vercel.com/blog/vercel-sandbox-is-now-generally-available

[^7_12]: https://www.youtube.com/watch?v=QzXe3xoM9h0

[^7_13]: https://www.reddit.com/r/vercel/comments/1okq13o/maximum_step_duration_on_vercel_workflow/

[^7_14]: https://www.daytona.io/docs/en/guides/vercel-ai-sdk/vercel-ai-sdk-multi-language-benchmark-agent-sandbox/

[^7_15]: https://vercel.com/docs/sandbox/concepts

---

# No GCS needed:

Deploy on Render’s Free Web Service plan. Process everything in memory — no database. Uploaded videos and fingerprints live in process memory for the life of the instance, which is fine.
No. Cold starts up to ~1 minute after idle are acceptable; the reviewer warms the service and tolerates the spin-up. Just make sure the first request after wake-up succeeds.

Answer skipped.

---

# curl -X POST https://api.framekin-demo.example/upload \

-F "files=@creative-a__AS_9-16.mp4" \
-F "files=@creative-a__AS_1-1.mp4" \
-F "files=@creative-a__AS_4-5.mp4" \
-F "files=@unrelated-clip.mp4" \
-F "files=@ultrawide-other.mp4"

This confirms the system is **upload-driven**: clients post multiple MP4s as `multipart/form-data`, the app retains them in memory for the current instance, then analyzes and groups them. No GCS, database, or persistent filesystem is needed.

The repeated `files` field is correct: `FormData.getAll("files")` returns every value associated with that key.[^9_1]

## Upload flow

```text
curl / browser upload
  -> POST /api/upload
  -> validate MP4 File objects
  -> copy each File into in-memory state
  -> start analysis workflow
  -> return uploadId / runId
  -> browser polls GET /api/runs/:runId
  -> show aspect buckets and creative groups
```

```ts
type UploadedVideo = {
  id: string;
  filename: string;
  mimeType: string;
  bytes: Uint8Array; // intentionally process-local
  size: number;
  status: "queued" | "processing" | "ready" | "other" | "failed";
  result?: VideoAnalysisResult;
};

type AnalysisRun = {
  id: string;
  status: "uploading" | "processing" | "complete" | "failed";
  total: number;
  processed: number;
  videos: Map<string, UploadedVideo>;
  groups: CreativeGroup[];
  error?: string;
};

declare global {
  var framekinState:
    | {
        runs: Map<string, AnalysisRun>;
        instanceId: string;
      }
    | undefined;
}

export const state =
  globalThis.framekinState ??
  (globalThis.framekinState = {
    runs: new Map(),
    instanceId: crypto.randomUUID(),
  });
```

## Upload endpoint

```ts
// app/api/upload/route.ts
import { state } from "@/lib/state";
import { start } from "workflow/api";
import { analyzeRunWorkflow } from "@/workflows/analyze-run";

export const runtime = "nodejs";

const MAX_FILES = 25;
const MAX_FILE_BYTES = 100 * 1024 * 1024; // choose a POC-safe limit

export async function POST(request: Request) {
  const form = await request.formData();

  const files = form
    .getAll("files")
    .filter((entry): entry is File => entry instanceof File);

  if (files.length === 0) {
    return Response.json(
      { error: "Provide at least one files field" },
      { status: 400 },
    );
  }

  if (files.length > MAX_FILES) {
    return Response.json(
      { error: `Maximum ${MAX_FILES} files per upload` },
      { status: 413 },
    );
  }

  for (const file of files) {
    const isMp4 =
      file.type === "video/mp4" || file.name.toLowerCase().endsWith(".mp4");

    if (!isMp4) {
      return Response.json(
        { error: `${file.name} is not an MP4` },
        { status: 415 },
      );
    }

    if (file.size > MAX_FILE_BYTES) {
      return Response.json(
        { error: `${file.name} exceeds the upload size limit` },
        { status: 413 },
      );
    }
  }

  const runId = crypto.randomUUID();

  const videos = new Map(
    await Promise.all(
      files.map(async (file) => {
        const id = crypto.randomUUID();

        return [
          id,
          {
            id,
            filename: file.name,
            mimeType: file.type || "video/mp4",
            bytes: new Uint8Array(await file.arrayBuffer()),
            size: file.size,
            status: "queued" as const,
          },
        ] as const;
      }),
    ),
  );

  state.runs.set(runId, {
    id: runId,
    status: "processing",
    total: videos.size,
    processed: 0,
    videos,
    groups: [],
  });

  await start(analyzeRunWorkflow, [runId, state.instanceId]);

  return Response.json(
    {
      runId,
      acceptedFiles: [...videos.values()].map(({ id, filename, size }) => ({
        id,
        filename,
        size,
      })),
    },
    { status: 202 },
  );
}
```

Use the Node.js runtime for this endpoint because you will handle binary payloads and invoke media tooling downstream. The `FormData` API supports multiple values under the same field name, which is exactly how your curl command submits the set of videos.[^9_1]

## Analysis workflow

The workflow receives a `runId`, looks up the current in-memory run, and processes each uploaded buffer. It should only keep compact derived results after processing, then release the original bytes.

```ts
export async function analyzeRunWorkflow(runId: string, instanceId: string) {
  "use workflow";

  if (instanceId !== state.instanceId) return;

  const run = state.runs.get(runId);
  if (!run) return;

  const videoIds = [...run.videos.keys()];

  await mapWithConcurrency(videoIds, 3, async (videoId) => {
    await analyzeOneVideoStep(runId, videoId, instanceId);
  });

  await groupVideosStep(runId, instanceId);
}
```

For each video:

```text
Uint8Array from Map
  -> write /tmp/<videoId>.mp4
  -> ffprobe
  -> calculate display aspect ratio and classify
  -> if canonical: extract 8–12 sampled frames and compute hashes
  -> store only metadata + hashes in the Map
  -> remove /tmp media and frames
  -> set video.bytes = undefined
```

After analysis, mutate the record to remove the raw upload:

```ts
video.result = analysis;
video.status = analysis.aspectBucket === "other" ? "other" : "ready";
video.bytes = new Uint8Array(); // or make bytes optional and delete it
run.processed += 1;
```

## First request after wake-up

After Render spins down, there will be **no in-memory run** to resume—and that is fine. The first request should simply load the UI or return a cheap health response successfully; the reviewer then uploads files again.

Render free services spin down after 15 minutes without inbound traffic and wake on the next HTTP request; Render notes this can take about a minute and that local filesystem changes are lost after spin-down.[^9_2]

```ts
// app/api/health/route.ts
export async function GET() {
  return Response.json({
    ok: true,
    instanceId: state.instanceId,
    activeRuns: state.runs.size,
  });
}
```

Configure `/api/health` as Render’s health-check endpoint. Render considers an HTTP health check successful when it receives a `2xx` or `3xx` response within five seconds.[^9_3]

## Important POC guardrails

- Set a strict maximum file count and total upload-size limit; every uploaded byte is briefly held in the Render process.
- Process at most 2–3 videos concurrently on the free instance unless analysis runs in external sandboxes.
- Delete `/tmp` files in `finally`, including when `ffprobe` or FFmpeg fails.
- Return per-file errors; one corrupt MP4 must not fail the batch.
- Do not claim that uploads survive idle spin-down, deploys, restarts, or multi-instance execution.
- Keep `POST /api/upload` as the only ingestion path, then use `GET /api/runs/:runId` for status/results.

Your supplied curl command is therefore the correct acceptance-test shape: three variants should resolve into one creative group across `9:16`, `1:1`, and `4:5`; the other files should be separately classified and only grouped if their visual fingerprints genuinely match.
<span style="display:none">[^9_10][^9_11][^9_12][^9_13][^9_14][^9_15][^9_16][^9_4][^9_5][^9_6][^9_7][^9_8][^9_9]</span>

<div align="center">⁂</div>

[^9_1]: https://developer.mozilla.org/en-US/docs/Web/API/FormData/getAll

[^9_2]: https://render.com/docs/free

[^9_3]: https://render.com/docs/health-checks

[^9_4]: https://nextjs.org/docs/app/api-reference/file-conventions/route

[^9_5]: https://stackoverflow.com/questions/76374176/how-to-get-form-data-in-next-js-13-route-handler

[^9_6]: https://github.com/vercel/next.js/discussions/48164

[^9_7]: https://github.com/mdn/content/blob/main/files/en-us/web/api/formdata/getall/index.md?plain=1

[^9_8]: https://kuberns.com/blogs/render-backend-deployment/

[^9_9]: https://nextjs.org/docs/pages/guides/forms

[^9_10]: https://mdn2.netlify.app/en-us/docs/web/api/formdata/getall/

[^9_11]: https://stackoverflow.com/questions/9049993/node-js-how-to-limit-the-http-request-size-and-upload-file-size

[^9_12]: https://oneuptime.com/blog/post/2026-01-24-nextjs-route-handlers/view

[^9_13]: https://stackoverflow.com/questions/12989442/uploading-multiple-files-using-formdata

[^9_14]: https://www.reddit.com/r/rails/comments/13oqeet/is_rendercom_free/

[^9_15]: https://www.authgear.com/post/nextjs-api-route-authentication/

[^9_16]: https://developer.mozilla.org/en-US/docs/Web/API/FormData
