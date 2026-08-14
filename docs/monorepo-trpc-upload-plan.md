# Plan: Monorepo + tRPC + Fly upload edge

**Status:** planned (not implemented)  
**Context:** Fixed client contract is multipart `POST /api/upload` with `-F files=@…` (test set ~1GB). Vercel cannot accept that body. We keep matching/UI where they work and make the repo structure read as intentional.

---

## 1. Decision: upload split

### Problem

Clients will call:

```bash
curl -X POST https://framekin.aakar.dev/api/upload \
  -F "files=@a.mp4" \
  -F "files=@b.mp4" \
  # …
```

They will **not** switch to presigned / direct-to-R2 / multi-step “upload token” flows.

### Why not “all on Vercel”

| Option                                | Verdict                                                                                                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next Route Handler `/api/upload`      | **Fails** — Vercel Function request body limit (~4.5MB; Fluid still far under 1GB). We already hit `FUNCTION_PAYLOAD_TOO_LARGE` / 413 in production logs.                                                |
| Next `rewrites` → Fly                 | **Fails for 1GB** — TLS still terminates on Vercel first; same body ceiling. (PostHog’s Vercel reverse proxy works because analytics payloads are tiny / chunked — not a precedent for video multipart.) |
| Vercel Container Images / Sandboxes   | **Wrong tool** — containers on Vercel still inherit Function body limits; Sandboxes are ephemeral `*.vercel.run` hosts, not a stable `/api/upload` contract.                                             |
| Cloudflare Containers behind a Worker | **Possible later** — but Worker request body caps are 100MB (Free/Pro), 200MB (Business), 500MB default (Enterprise). 1GB needs a raised limit.                                                          |

### Decision

**Split by physics, not by accident:**

```text
POST /api/upload (multipart, GB-scale)
  → Fly (Hono) streams parts → R2
  → JSON handoff to Next `/upload/complete` (claim hash, start Workflow)

Everything else (UI, /videos, /match, /groups, analyze Workflow)
  → Next.js on Vercel
```

This is intentional platform design: **ingest edge** where large bodies are allowed; **async media + typed app API** on Vercel Workflows + Neon.

### Architecture note

> Typed application API and UI live in Next. The fixed multipart upload contract terminates on a dedicated Fly service because serverless platforms reject GB-scale request bodies. After objects land in R2, claim + analyze reuse the existing Workflow path.

---

## 2. Goals of the monorepo + tRPC move

**Not** fixing ingestion (Fly already does that).  
**Yes** making the codebase look deliberately structured:

- Shared types and routers (tRPC) instead of ad-hoc `fetch` + duplicated shapes
- Clear `apps/` / `packages/` ownership
- One repo, two runtimes (upload edge vs web/workflows) — standard, not “half finished”

tRPC owns **post-ingest** APIs (list videos, match, groups, complete/claim orchestration from the server). The Fly Hono service stays a thin **multipart → R2 → complete** edge; it may call tRPC HTTP or the existing `/upload/complete` JSON endpoint.

---

## 3. Target layout

```text
framekin/
  apps/
    web/                 # Next.js UI + Vercel Workflows (analyze/match)
    upload-api/          # Hono on Fly — POST /api/upload only (multipart)
  packages/
    api/                 # tRPC router + AppRouter type
    db/                  # Prisma client, repository
    matching/            # fingerprints, gates, match-pipeline (pure + I/O helpers)
    media/               # analyzer, ffprobe wrappers
    r2/                  # storage helpers
    env/                 # shared env parsing
  docs/
    …                    # this plan + matching-confidence
```

Exact package names can flex; the split above is the contract.

### Runtime map

| Path / concern                               | App          | Host             |
| -------------------------------------------- | ------------ | ---------------- |
| `POST /api/upload`                           | `upload-api` | Fly              |
| `/upload/complete` or tRPC `upload.complete` | `web`        | Vercel           |
| Analyze Workflow                             | `web`        | Vercel Workflows |
| `GET` videos / match / groups                | `web` tRPC   | Vercel           |
| UI                                           | `web`        | Vercel           |

### Same hostname

Production should present `https://framekin.aakar.dev/api/upload` without asking clients to change host.

- **Preferred:** CDN / reverse-proxy path split (e.g. Cloudflare Origin Rule, nginx, Caddy): `/api/upload` → Fly; everything else → Vercel.
- **Not for 1GB prod:** Next `rewrites` to Fly (body still hits Vercel).
- **Cloudflare orange-cloud:** Free/Pro still cap bodies at 100MB — need raised limit or a proxy that allows ≥1GB to Fly.

---

## 4. Phased work

### Phase 0 — Local Docker smoke (now)

Prerequisite: Docker installed locally.

1. Keep / finish `services/upload-gateway` (or move to `apps/upload-api`) as Hono + busboy → R2 → `COMPLETE_URL`.
2. `docker build` + `docker run` with `.env` (R2 + `COMPLETE_URL` pointing at local Next or deployed complete).
3. Curl multipart against `localhost:8080/api/upload` with a few small MP4s; confirm R2 objects + `/upload/complete` + workflow start.
4. Optionally `fly launch` / `fly deploy` once Docker works.

**Success:** one curl with multiple `-F files=@…` ends in `processing`/`ready` videos without going through Vercel for the bytes.

### Phase 1 — Monorepo skeleton

1. Introduce workspace (`pnpm-workspace` or npm workspaces).
2. Move Next → `apps/web`; upload gateway → `apps/upload-api`.
3. Extract `packages/db`, `packages/matching` without behavior change.
4. CI: `web` build on Vercel; `upload-api` image build on Fly (or GitHub Action → `fly deploy`).

### Phase 2 — tRPC application API

1. Add `packages/api` with routers: `videos`, `match`, `groups`, `upload.complete` (server-side claim).
2. Wire `apps/web` with tRPC client for UI.
3. Keep REST shims (`/videos`, `/match`, …) if the brief requires them, implemented as thin adapters over tRPC procedures — or document tRPC-only if allowed.
4. Fly `upload-api` continues to POST JSON to complete (HTTP to web or tRPC HTTP adapter) — **no video bytes through Vercel**.

### Phase 3 — Polish

1. One architecture diagram in README (curl → Fly → R2 → complete → Workflow → match).
2. Link this doc; keep [matching-confidence.md](./matching-confidence.md) as matching source of truth.
3. Env matrix: Vercel (`DATABASE_URL`, R2, `COMPLETE_SECRET`) vs Fly (R2, `COMPLETE_URL`, `COMPLETE_SECRET`).

---

## 5. Non-goals

- Rewriting matching / ffmpeg analyze into the Fly container “so everything is one process”
- Presigned browser uploads as the **primary** API contract (UI may still use them later)
- Python rewrite or CF Containers big-bang migration
- Relying on Next rewrites for production GB uploads

---

## 6. Risks

| Risk                                            | Mitigation                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------- |
| Same-host routing still 413s via Vercel rewrite | Path-split at CDN/DNS; document explicitly                                |
| CF Free/Pro 100MB body if orange-clouded        | Raised limit or grey-cloud / non-CF proxy to Fly                          |
| Monorepo move breaks Workflows paths            | Move incrementally; keep `analyze-run` working after each package extract |
| Dual env drift (Fly vs Vercel secrets)          | Shared naming; `COMPLETE_SECRET` on both sides                            |

---

## 7. Immediate next step

1. Install Docker.
2. Build and run `services/upload-gateway` (or `apps/upload-api`) locally.
3. Curl multipart → verify R2 + complete + analyze.
4. Then start Phase 1 monorepo scaffolding + tRPC.

---

## Related

- [matching-confidence.md](./matching-confidence.md) — fingerprint / gates / versions
- [architecture-plan.md](./architecture-plan.md) — original architecture (multipart size assumptions outdated relative to this plan)
- `services/upload-gateway/README.md` — Fly deploy + env for the current Hono edge prototype
