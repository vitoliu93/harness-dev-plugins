# Vendored from DeepSeek Harness

Source: https://github.com/deepseek-ai/deepseek-harness at commit `fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159` (2026-11-04). MIT License, Copyright (c) 2026 DeepSeek. See `LICENSE`.

| Folder | From |
| --- | --- |
| `trajectory/` | `packages/client/ui-trajectory/src/client` |
| `stats/` | `packages/experimental/client-ui-stats/src/client` |
| `primitives/` | `packages/client/ui-primitives/src` |
| `util-values/` | `packages/util/values/src` |
| `theme/` | `packages/client/ui-theme/src/styles` |

Only the files the page imports are kept. Files are unchanged except:

- `stats/StatsTable.tsx`: `COLUMNS` drops `ttft` and `tps`. Session logs do not record per-token times, so first-token latency and output speed cannot be measured.

The page reaches the other harness packages through `paths` in `apps/session-lens/tsconfig.json`.

To update: copy the same folders from a newer commit over these, apply the change above again, run `bun build.ts`, delete files the build no longer reads, and compare screenshots of both views.
