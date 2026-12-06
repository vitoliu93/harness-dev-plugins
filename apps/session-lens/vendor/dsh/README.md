# Vendored from DeepSeek Harness

Source: https://github.com/deepseek-ai/deepseek-harness at commit `da0d9842537f4ce472691d53ad9467eaa5a0b0a8` (2026-12-05). MIT License, Copyright (c) 2026 DeepSeek. See `LICENSE`.

| Folder | From |
| --- | --- |
| `trajectory/` | `packages/client/ui-trajectory/src/client` |
| `stats/` | `packages/experimental/client-ui-stats/src/client` |
| `primitives/` | `packages/client/ui-primitives/src/client` |
| `util-values/` | `packages/util/values/src` |
| `util-code-language/` | `packages/util/code-language/src` |
| `theme/` | `packages/client/ui-theme/src/styles` |

Only the files the page imports are kept. Files are unchanged except for `local.patch`:

- `stats/StatsTable.tsx`: `COLUMNS` drops `ttft` and `tps`. Session logs do not record per-token times, so first-token latency and output speed cannot be measured.

The page reaches the other harness packages through `paths` in `apps/session-lens/tsconfig.json`. `extractTextContent` from `@deepseek-ai/dsh-llm/message` is copied into `src/shims/llm-message.ts`, because the rest of that package is not needed.

## Update

```bash
cd apps/session-lens
bun sync.ts [commit]    # default: upstream HEAD
```

The script prints how the files the page uses changed, which ones moved or were deleted, and the diff of the two contract files that `src/model.ts` and `src/App.tsx` follow. It then copies the five folders, applies `local.patch`, adds missing npm packages and builds. Only after a good build does it remove the files the page does not import.

When the build fails, fix `FOLDERS` in `sync.ts`, `tsconfig.json` paths or `src/`, then run `bun sync.ts --finish`. After you change a vendored file on purpose, run `bun sync.ts --save-patch` and describe the change above. Then run `bun test` and compare screenshots of both views on a real session.
