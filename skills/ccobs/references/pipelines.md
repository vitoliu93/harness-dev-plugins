# Pipelines

Depth behind the pipeline named in `SKILL.md`. Resolve `CCOBS_SKILL_DIR`
as that file shows.

## Rules digest

`scripts/rollup.ts` folds `observations.learn_candidates` into one markdown file
per project plus `_global.md`, under `${CCOBS_DIR:-$HOME/.claude/observability}/rules/`.
The SessionStart hook reads them with zero model calls.

```bash
CCOBS_SKILL_DIR="<absolute path of the directory containing this SKILL.md>";
bun "$CCOBS_SKILL_DIR/scripts/rollup.ts" --dry-run
```

- Incremental, watermarked on `distilled_at` (never `ended_at`: distill lags and retries)
- With a `deepseek/` distill model, distill skips DeepSeek peak hours (Beijing weekdays
  9-12 and 14-18, double price); `--force` or `--session` runs anyway
- The model only classifies new candidates as "same as rule #n" or "new"; counts and
  wording are done in code, so a hand-edited line is never reworded
- Refuses to write if the digest changed while it was merging; keeps 5 backups in `rules/.bak/`
- Rides the hourly launchd job, never the Stop hook
