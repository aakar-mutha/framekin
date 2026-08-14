# Test fixtures

**No MP4s are committed.** Scratch folders (`test/test2`, `test/test3`) and proprietary samples (PTRL / Cadence exports) stay local only — see provenance below.

See **[docs/test-matrix.md](../../docs/test-matrix.md)** for the full test case catalog.

## Provenance

| Set                             | Source                                                                                                             | License / notes                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `test/fixtures/sources/*.mp4`   | [`pnpm test:videos:download`](../../scripts/download-sample-sources.mjs) → [samplelib.com](https://samplelib.com/) | Royalty-free sample clips for the generated matrix     |
| `test/fixtures/generated/*.mp4` | `pnpm test:videos:suite` (ffmpeg re-encodes from sources)                                                          | Derived locally; gitignored                            |
| `test/fixtures/ptrl/`           | Optional local gold-set exports                                                                                    | **Not redistributed** — place locally if you have them |

## Quick path (generated matrix)

```bash
pnpm test:videos:download
pnpm run:api                                    # terminal 1
pnpm test:videos:suite -- --upload test/fixtures/sources/*.mp4
# wait until /videos shows no status=processing (~15–40 min for 33 files)
pnpm test:videos:verify
```

## Latest local acceptance result (v11-strip-bands-tms)

Run on 2026-08-05 against the full 33-file generated suite (3 creatives × 11 variants):

| Result | Count | Detail                                                                                                                 |
| ------ | ----: | ---------------------------------------------------------------------------------------------------------------------- |
| Pass   |    30 | Groups A/B/C stay separate; Other ultrawides on shelf; buckets / blur-pad / brightness / overlay OK; TRIM OK for A & B |
| Fail   |     4 | All 3 `LOWRES_9-16` singleton (hash gates ~0.52–0.63); `groupC … TRIM_9-16` singleton                                  |

CI still runs unit/contract tests only (`pnpm test`). Real-media acceptance is manual via the commands above.
