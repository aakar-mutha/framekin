# Plan: canonical group-leader matching

**Status:** implemented + clean-slate fixture retest + thermo-nuclear cleanup (2026-08-03)  
**Last updated:** 2026-08-03  
**Depends on:** current band-join ingest in [`matching-confidence.md`](./matching-confidence.md); ephemeral groups in `packages/matching/src/groups/`

---

## Goal

Cut expensive pair evaluations on ingest by matching a new ready video primarily against **group leaders**, not every member of every creative group.

If a library video already sits in a multi-member group, collapse scoring onto a small set of **canonical leaders**. Prefer **`16:9` / `9:16`** members: mid ratios (`1:1`, `4:5`) are usually crops, pads, or reframes of those extremes, so one good wide and/or tall exemplar is enough for others to attach. Among candidates in a preferred bucket, pick the highest member confidence; when a newer extreme earns a higher score, the **next** match run elects it — no sticky assignment.

This keeps the existing match quality path (prefilter → crop-embed → align → gates → SSIM) and only changes **who** we score against.

---

## Why

Today ingest already avoids a full mesh via Hamming LSH (`match_bands`), but a large creative can still produce many co-banded candidates:

```text
new video V
  → band-join library hits
  → score V against every co-banded eligible video
```

Once several variants of the same creative are already grouped (e.g. `9:16`, `1:1`, `4:5`, `16:9`), scoring `V` against _all_ of them is mostly redundant: a match to any member transitively joins the same connected component at read time.

Leader matching turns that into:

```text
new video V
  → band-join library hits
  → collapse same-group hits to leaders only
  → score V against leaders (+ singletons + other seeds)
```

Expected win: fewer `evaluatePair` calls (align / SSIM / R2 frame loads) as groups grow, with membership still flowing through a single matched edge to the leader.

---

## Current baseline (do not change)

| Piece             | Behavior today                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| Groups            | Ephemeral connected components over `matched` edges (`buildCreativeGroups`) — **no** `creative_groups` table |
| Member confidence | Max matched-edge `confidence` to any other member                                                            |
| Group confidence  | Min matched-edge `confidence` in the component                                                               |
| Ingest candidates | Band co-occurrence, then ready/non-Other eligibility (`isEligiblePair`)                                      |
| Pair eligibility  | Ready canonical buckets `{9:16, 1:1, 4:5, 16:9}` including same-bucket; never `Other`                        |
| Confidence        | After gates + SSIM: `confidence = visualScore` under current `fingerprint_version`                           |
| `/match`          | Direct pairwise siblings only — not transitive                                                               |

Leader matching must preserve these semantics for the UI and for `video_matches` rows we _do_ write.

---

## Proposal

### 1. Leader definition

**Source buckets** (prefer as leaders): `16:9`, `9:16`  
**Derived buckets** (usually attach via a source leader): `1:1`, `4:5`

Rationale: a single strong `16:9` or `9:16` often contains (or is) the framing other social crops come from. Matching new `1:1` / `4:5` / opposite-extreme uploads against that exemplar is enough for union-find membership; we should not elect a blur-pad `1:1` as the group’s face when a tall or wide master exists.

For each multi-member creative group (same union-find as `buildCreativeGroups`):

1. Compute **member confidence** exactly as today (max matched-edge confidence to another member).
2. Elect **at most one leader per source bucket present** in the group:
   - Best `16:9` by member confidence (if any)
   - Best `9:16` by member confidence (if any)
3. **Fallback** only when the group has **no** `16:9` and **no** `9:16` yet: elect the single highest-confidence member among derived buckets (so early `1:1`+`4:5` groups still have someone to match against).
4. **Ties** (within a bucket): higher `confidence`, then lexicographically smaller `video_id`.

Singletons are their own leader (any bucket).

**Leader preference (not a pair constraint):** keeping **both** `16:9` and `9:16` leaders when present covers the common case: a new `16:9` attaches via the `9:16` leader (and vice versa); a new `1:1` / `4:5` can attach via either source leader. Same-bucket pairs are eligible for scoring when they pass `isEligiblePair`.

When scoring new video `V` with bucket `B`:

- Eligible leaders = elected leaders (same-bucket leaders included).
- Derived-bucket members are **not** leaders when any source leader exists — skip them for ingest scoring.
- If `V` is itself `16:9` / `9:16` and outscores the current leader in that bucket after joining, the next run promotes it.

Colloquially: prefer the wide/tall masters; everything else derives from matching those.

### 2. Where filtering runs

Insert a **post-band, pre-score** filter inside candidate resolution (`selectPairsForScoring` / `computeAndPersistMatches` in `packages/matching/src/run/pipeline.ts`):

```text
1. Build groups from current-version matched edges (ready, non-Other)
2. Elect leaders: best 16:9 + best 9:16 per group (else derived fallback)
3. Band-join candidates as today
4. Drop pair (seed, library) when library video is in a multi-member group
   and is not an elected leader
5. Keep: source leaders, singletons, seed↔seed pairs in the same run, ineligible skips unchanged
```

Do **not** remove non-leaders from `match_bands`. Band index stays complete; only scoring is collapsed. That way a future full rematch or a leader change does not require re-banding.

### 3. Leader refresh (“next run gets the better one”)

No persisted `representative_video_id` in v1.

| Event                                        | Effect                                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------- |
| New video `V` matches leader `L`             | Edge `V↔L` persisted → `V` joins component on next group build               |
| New / stronger `16:9` or `9:16` in the group | Next ingest promotes it to that source-bucket leader seat                    |
| Derived `1:1` / `4:5` with higher confidence | Does **not** displace a source leader; only wins under derived-only fallback |
| Full rematch / version bump                  | Rebuild groups from edges under new version; re-elect                        |

This is the “if this new video is higher, the next run will get that” behavior — election is derived state, same as groups today.

### 4. What we still score fully

Always score (subject to band + ready/non-Other eligibility):

- New seeds vs **singletons**
- New seeds vs **eligible source leaders** (`16:9` / `9:16`, or derived fallback)
- New seeds vs **each other** when they share bands (batch upload of several variants — e.g. first time a group forms from only mid ratios)
- Optional later: near-miss / `potentially_similar` paths (out of scope for v1 speedup)

### 5. Full rematch (`full: true` / version bump)

Two modes — pick explicitly at implement time:

| Mode                          | Behavior                                         | Use                                               |
| ----------------------------- | ------------------------------------------------ | ------------------------------------------------- |
| **A. Leaders-only (default)** | Same filter on full band-join                    | Fast backfills; accept sparse mesh                |
| **B. Dense verify**           | Score all eligible band pairs (today’s behavior) | Fingerprint bumps, audit, fixing suspected misses |

Recommendation: **A by default**, **B behind** existing `full: true` or a dedicated `dense: true` flag / `/debug/rematch?dense=1` so ops can force a complete edge set when needed.

---

## Correctness tradeoffs

| Risk                      | Why it can happen                                                            | Mitigation                                                                                                                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Miss vs non-leader        | `V` fails gates vs `16:9`/`9:16` leader but would pass vs a mid-ratio member | Prefer source leaders by design; optional dense rematch; fixture matrix must stay green                                                                                                                             |
| No opposite extreme yet   | Group only has `16:9` so far; new upload is also `16:9`                      | Same-bucket scoring vs the `16:9` leader is allowed; attaches when visual gates pass                                                                                                                                |
| Miss vs band              | `V` co-bands with non-leader only, not with leader                           | Accept in v1 (rare if variants share center DCT bands); monitor “zero candidates but same stem” in test verify; optional fallback: if zero leader hits for a band-group, score one extra random/other-bucket member |
| Weaker transitive edge    | Group membership hangs off `V↔leader` only                                   | Same as any single edge today; UI groups remain union-find                                                                                                                                                          |
| Stale leader during a run | Concurrent uploads                                                           | Election snapshot at start of `computeAndPersistMatches`; next run corrects                                                                                                                                         |

**Non-goals for v1:** changing gates, confidence formula, fingerprint version, persisted group tables, or `/match` transitive closure.

---

## Implementation sketch

### Packages / files

| Area                               | Change                                                                                                                                        |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/matching` `groups/`      | `electGroupLeaders` preferring `16:9`/`9:16`, sharing union-find helpers with clustering                                                      |
| `packages/matching` `run/pipeline` | After band join, `selectPairsForScoring` collapses pairs onto leaders (dense mode skips collapse)                                             |
| Tests                              | Unit: source preference, derived fallback, tie-break; pipeline: mid-ratio members collapsed when source leaders exist; seed↔seed still scored |
| Docs                               | Short subsection in `matching-confidence.md` once shipped; keep this plan as design record                                                    |

### Pseudocode

```ts
function selectPairsForScoring(
  pairs: Pair[],
  election: { leaders: Set<string>; multiMemberIds: Set<string> },
  options?: { seedIds?: Set<string>; mode?: "leader" | "dense" },
): { pairs: Pair[]; skippedNonLeader: number; fallbackPairs: number } {
  // Drop multi-member non-leaders; keep seed↔seed; restore one fallback
  // pair per seed that would otherwise have zero candidates.
}
```

Exact seed-vs-library vs seed-vs-seed distinction mirrors how band-pair resolution tags ingest seeds (`videoIds`) vs full library.

### Observability

Log on each match run:

- `candidatePairs` (pre-filter)
- `candidatePairsAfterLeaders`
- `groupsConsidered` / `leaders` counts
- `skippedNonLeader`

So we can quantify the speedup on real libraries.

---

## Rollout

1. **Land pure election helpers + unit tests** (no pipeline change).
2. **Wire filter behind a flag** (env or `options.useGroupLeaders`, default off).
3. **Run fixture matrix** (`pnpm test:videos:verify` / suite) with flag on — same groups as oracle.
4. **Default on for ingest**; keep dense path for `/debug/rematch`.
5. **Document** in `matching-confidence.md` under compute rules.

No schema migration required for v1.

---

## Optional later (not in v1)

- Persist `creative_groups` + `representative_video_id` (as sketched in early `thinking-till-now.md`) if group reads or leader lookup become hot.
- Second-pass: if leader match is a near-miss (`visual_score ≥ 0.65`, unmatched), score one more non-leader in that group.
- UI: badge the current `16:9` / `9:16` leaders (debug only).

---

## Success criteria

- Ingest pair count drops on libraries with multi-member groups (log metrics).
- Test-matrix creatives still form the same groups (transitive membership via leader edges).
- When both extremes exist, leaders are `16:9` and/or `9:16` — not mid-ratio members.
- A stronger new `16:9`/`9:16` becomes that seat’s leader on the next run without manual invalidation.
- Same-bucket matches allowed: a new variant may attach via a same-bucket leader when visual gates pass.
- `fingerprint_version` / confidence semantics unchanged.

---

## Decision summary

| Question                  | Answer                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| How is the leader chosen? | Prefer best `16:9` + best `9:16` in the group (highest confidence within each); derived-only fallback if neither extreme exists |
| Why those buckets?        | Mid ratios are usually derived from a wide/tall master — one (or two) exemplars suffice                                         |
| When does it update?      | Every match run from current edges; stronger source-bucket member wins next run                                                 |
| Persist leaders?          | No in v1 — derived like groups                                                                                                  |
| Where applied?            | After band join, before `evaluatePair`                                                                                          |
| Full rematch?             | Leaders-only by default; dense opt-in for audits / version bumps                                                                |
