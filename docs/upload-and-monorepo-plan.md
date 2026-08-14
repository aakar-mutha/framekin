# Plan: upload edge, monorepo, and tRPC

**Status:** planning (Docker install pending for local gateway tests)  
**Last updated:** 2026-08-01

This document records **why** we split upload from the Next.js / Vercel app, and the **intended** packaging (monorepo + tRPC) so the split reads as deliberate design—not a bolted-on workaround.

---

## Product constraint (fixed)

API clients use this contract and will not change it:

```bash
curl -X POST https://framekin.aakar.dev/api/upload \
  -F "files=@a.mp4" \
  -F "files=@b.mp4" \
  …
```

- Multipart field name: `files`
- Same hostname path: `/api/upload`
- Test sets can be on the order of **~1 GB** total

There is no “use presigned URLs / upload-token” path for these clients.

---

## Why upload cannot live on Vercel (Next Route Handlers)

We hit production **`413 FUNCTION_PAYLOAD_TOO_LARGE`** on `POST /upload` when exercising the real multipart contract.

| Platform surface                             | Request body ceiling (approx.)                                                                      | Enough for ~1 GB multipart? |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------- |
| Vercel Functions / Route Handlers            | **4.5 MB** ([docs](https://vercel.com/docs/functions/limitations))                                  | No                          |
| Vercel Fluid (reported higher in some plans) | still ≪ 1 GB                                                                                        | No                          |
| Vercel **container images**                  | same Function limits apply ([container images](https://vercel.com/docs/functions/container-images)) | No                          |
| Next.js `rewrites` → external Fly URL        | body still arrives at Vercel first                                                                  | No for large uploads        |

**Conclusion:** anything that terminates TLS for `/api/upload` on Vercel (including “proxy through `next.config`”) will reject the fixed contract before Fly or R2 see the bytes.

PostHog’s [Vercel reverse proxy](https://posthog.com/docs/advanced/proxy/vercel) uses the same rewrite mechanism successfully because analytics payloads are small (JSON + chunked recordings). That pattern does **not** generalize to GB video multipart.

---

## Why Cloudflare Workers / Containers alone aren’t enough (without a plan raise)

[Cloudflare Containers](https://developers.cloudflare.com/containers/) run behind a Worker that forwards `request` into the container. Account **request body** limits still apply at the edge ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)):

| Cloudflare plan | Max request body                       |
| --------------- | -------------------------------------- |
| Free / Pro      | **100 MB**                             |
| Business        | **200 MB**                             |
| Enterprise      | **500 MB** default (higher on request) |

A Hono app in a CF Container is attractive (same R2 account, good for ffmpeg later), but **Free/Pro cannot accept the ~1 GB test set**. Enterprise + raised upload limit would be required for CF-as-ingress.

---

## Decision: upload split

```text
                    ┌─────────────────────────────────────┐
  curl multipart    │  Upload edge (Fly)                  │
  /api/upload  ───► │  Hono + busboy stream → R2 temp     │
                    │  then JSON POST /upload/complete    │
                    └─────────────────┬───────────────────┘
                                      │ tiny JSON only
                                      ▼
                    ┌─────────────────────────────────────┐
                    │  Next.js on Vercel                  │
                    │  claim (stream SHA-256 from R2)     │
                    │  start analyzeRunWorkflow           │
                    │  match / groups / UI                │
                    └─────────────────────────────────────┘
```

| Concern                      | Where                                     | Why                                          |
| ---------------------------- | ----------------------------------------- | -------------------------------------------- |
| Multipart GB ingress         | **Fly** (`services/upload-gateway`, Hono) | Always-on HTTP; no Function body cap         |
| Object store                 | **R2**                                    | Already in stack; stream put from gateway    |
| Claim + fingerprint workflow | **Vercel** (Next + Workflows)             | Long ffmpeg / matching already designed here |
| UI                           | **Next**                                  | Calls APIs; convenience only                 |

This is **two runtimes for two physics**, not an unfinished hybrid:

1. **Ingest** needs large request bodies and streaming I/O.
2. **Analyze / match** needs durable async work (Workflows), Prisma, and the existing fingerprint pipeline.

### What we explicitly rejected

| Option                                              | Rejected because                                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Rewrite backend in Python + Vercel containers       | Wrong problem; matching already works in TS; containers still inherit Function body limits |
| Vercel Sandboxes as upload host                     | Ephemeral URLs/timeouts; still need path routing; wrong primitive for production ingress   |
| Presigned / upload-token for API clients            | Fixed contract forbids it                                                                  |
| “Move everything into one Hono process” immediately | Large rewrite; Workflows remain the right home for long jobs                               |
| Rely on Next rewrite for production 1 GB            | Same Vercel body ceiling                                                                   |

---

## Current scaffolding (already in repo)

| Path                               | Role                                                                |
| ---------------------------------- | ------------------------------------------------------------------- |
| `services/upload-gateway/`         | Hono + `@hono/node-server` + busboy → R2; `fly.toml` + Dockerfile   |
| `src/app/upload/complete/route.ts` | Batch JSON complete: stream-hash claim, one `runId`, start workflow |
| `src/lib/upload/claim.ts`          | Supports `tempPathname` without buffering full file in the function |
| `src/lib/r2/storage.ts`            | `hashObjectSha256` for streamed hashing                             |

**Local test gate:** Docker installed → build/run gateway image → multipart curl against gateway → complete hits Next (local or deployed).

**Production hostname:** `https://framekin.aakar.dev/api/upload` must terminate on Fly (or a CDN/reverse proxy that allows ≥1 GB and path-routes to Fly). Do not orange-cloud that path on Cloudflare Free/Pro (100 MB cap) unless the account limit is raised.

---

## Planned packaging: monorepo + tRPC

tRPC does **not** fix ingestion. It makes the **application API** look intentionally designed:

- Shared types between UI and server
- Clear `apps/` / `packages/` ownership
- One repo story: typed API + dedicated upload edge

### Target layout (proposed)

```text
apps/
  web/                 # Next UI (calls tRPC; no GB multipart through it)
  upload-api/          # Hono on Fly — POST /api/upload (today’s upload-gateway)
packages/
  api/                 # tRPC routers: videos, match, groups, complete/claim helpers
  matching/            # pure fingerprint / match (extract from src/lib)
  db/                  # Prisma client + repository
```

### Boundary rules

1. **Only `upload-api`** accepts multipart `files`.
2. **tRPC** covers everything after objects exist in R2 (list, match, delete, status)—and may wrap “complete/claim” for internal use.
3. **Workflows** stay on the Next/Vercel side until/unless we deliberately migrate durable jobs (out of scope for the first monorepo cut).
4. Document in README in one sentence: _“Typed app API via tRPC; multipart ingest is a Fly service because of platform body limits.”_

### Migration order (when implementing)

1. Docker smoke-test current `services/upload-gateway`.
2. Deploy gateway to Fly; set secrets (`R2_*`, `COMPLETE_URL`, optional `COMPLETE_SECRET`).
3. Path-route `framekin.aakar.dev/api/upload` → Fly (CDN/nginx/Caddy; not Next rewrite for prod GB).
4. Extract monorepo + tRPC for app APIs.
5. Optionally move `upload-gateway` → `apps/upload-api` without changing behavior.

---

## Success criteria

- [ ] Curl multipart to `/api/upload` with multi-hundred-MB / ~1 GB sets succeeds (no 413).
- [ ] Objects land in R2; `/upload/complete` claims and starts analyze.
- [ ] Matching / UI unchanged in behavior.
- [ ] Docs + README state the split in one diagram and one sentence.
- [ ] (Later) Monorepo + tRPC makes the typed API boundary obvious in review.

---

## References

- Vercel body limit: https://vercel.com/docs/functions/limitations
- Vercel container images inherit Function limits: https://vercel.com/docs/functions/container-images
- Cloudflare request body by plan: https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare Containers overview: https://developers.cloudflare.com/containers/
- PostHog Vercel proxy (small payloads only): https://posthog.com/docs/advanced/proxy/vercel
- Gateway README: [`services/upload-gateway/README.md`](../services/upload-gateway/README.md)
