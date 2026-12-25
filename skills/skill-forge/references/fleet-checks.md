# Fleet checks

Use this prefix in every Bash call below; shell state does not persist between
tool calls.

```bash
SKILL_FORGE_DIR="<absolute path of the directory containing the loaded skill-forge/SKILL.md>";
SKILLS_ROOT="$SKILL_FORGE_DIR/..";
ATLAS=${SKILL_ATLAS_DIR:-$HOME/.claude/observability/skill-atlas};
FORGE="$SKILL_FORGE_DIR/scripts";
DB=${CCOBS_DIR:-$HOME/.claude/observability}/obs.db;
```

## 1. Deterministic Skill & Doc Style

```bash
SKILL_FORGE_DIR="<absolute path of the directory containing the loaded skill-forge/SKILL.md>";
SKILLS_ROOT="$SKILL_FORGE_DIR/..";
FORGE="$SKILL_FORGE_DIR/scripts";
bun "$FORGE/skill_style.ts" --workspace-root "$SKILLS_ROOT" --fail-on-issues
```

Gate: zero findings across every skill; atlas scope policy cannot exempt style violations. Repair with the
[style contract](style-contract.md): two-line routing interface,
present-tense runtime rules, configurable paths, gate-preserving progressive disclosure, and fictional public examples.
Keep dates only when they are active compatibility cutoffs.

Atlas also writes `$ATLAS/atlas/style_issues.json`; any finding blocks the commit gate.

## 2. Semantic Skill & Doc Style

```bash
SKILL_FORGE_DIR="<absolute path of the directory containing the loaded skill-forge/SKILL.md>";
SKILLS_ROOT="$SKILL_FORGE_DIR/..";
ATLAS=${SKILL_ATLAS_DIR:-$HOME/.claude/observability/skill-atlas};
FORGE="$SKILL_FORGE_DIR/scripts";
bun "$FORGE/style_review.ts" \
  --workspace-root "$SKILLS_ROOT" \
  --output $ATLAS/atlas/semantic_style_issues.json \
  --fail-on-issues
```

Gate: zero origin-story, incident-lore, tuition-narrative,
marketing-language, meaning-level prose-wall, or gate-loss findings. A missing
`skill-style-review` key in `llm.json` means the audit is incomplete, not clean.

Scope: this judge collects `*.md` only. Narrative prose inside `scripts/`
comments ships unreviewed — review those by hand until the collector covers them.
The reviewer calls the shared `pi-call` layer, then adjudicates candidates; the
commit hook remains deterministic and does not make remote API calls.

## 3. Route overlap

```bash
SKILL_FORGE_DIR="<absolute path of the directory containing the loaded skill-forge/SKILL.md>";
SKILLS_ROOT="$SKILL_FORGE_DIR/..";
FORGE="$SKILL_FORGE_DIR/scripts";
bun "$FORGE/build_skill_atlas.ts" --workspace-root "$SKILLS_ROOT" --fail-on-style
```

Read `$ATLAS/atlas/route_overlap_matrix.csv`: pair ≥0.42 → tighten or merge.

## 4. Staleness

The atlas derives each skill's `updated_at` from its git last-commit date
(`manifest.json` `updated_at` overrides when present); >120d → `stale_skills`
finding. Manual sweep for context:

```bash
SKILL_FORGE_DIR="<absolute path of the directory containing the loaded skill-forge/SKILL.md>";
SKILLS_ROOT="$SKILL_FORGE_DIR/..";
PLUGIN_ROOT="$(cd "$SKILLS_ROOT/.." && pwd -P)";
for d in "$SKILLS_ROOT"/*/; do
  printf '%-16s %s\n' "$(basename "$d")" "$(git -C "$PLUGIN_ROOT" log -1 --format=%cs -- "skills/$(basename "$d")")"
done | sort -k2
```

>90d untouched → flag refresh or archive via debrief.

Portfolio checks can be disabled fleet-wide in `$SKILL_FORGE_DIR/policy.json`
`disabled_checks` (e.g. `owner_review_gaps` on a single-maintainer fleet). Style
findings cannot be disabled.

## 5. Trigger eval

```bash
SKILL_FORGE_DIR="<absolute path of the directory containing the loaded skill-forge/SKILL.md>";
claude plugin eval "$SKILL_FORGE_DIR/../.." --case '*-trigger' --judge-model sonnet;
claude plugin eval "$SKILL_FORGE_DIR/../.." --case '*-negative' --judge-model sonnet
```

Gate: every model-invoked skill has both cases and both pass. Description edit without re-run = lint failure.

## 6. Context budget

```bash
claude plugin details <plugin>@<marketplace>
```

On-invoke >700 tokens → move detail to `references/`.

## 7. Call sites

Read [call-site.md](../call-site.md). Orphan/⚠ → wire or exempt.

## 8. Cross-refs

```bash
SKILL_FORGE_DIR="<absolute path of the directory containing the loaded skill-forge/SKILL.md>";
SKILLS_ROOT="$SKILL_FORGE_DIR/..";
for d in "$SKILLS_ROOT"/*/; do n=$(basename "$d")
  hits=$(grep -rlw --include='*.md' "$n" "$SKILLS_ROOT" | grep -v "/skills/$n/" \
    | sed 's|.*/skills/\([^/]*\)/.*|\1|' | sort -u)
  [ -n "$hits" ] && echo "$n ← $(echo "$hits" | tr '\n' ' ')"
done
```

Stale skill names in docs = lint failure.

## 9. Usage

Skip if no obs.db.

```bash
DB=${CCOBS_DIR:-$HOME/.claude/observability}/obs.db;
sqlite3 -header -column "$DB" "SELECT replace(tc.skill,'dev-kit:','') skill, COUNT(*) calls, MAX(substr(tc.ts,1,10)) last FROM tool_calls tc WHERE tc.tool IN ('Skill','SlashCommand') AND tc.ts>=date('now','-30 day') GROUP BY 1 ORDER BY 2 DESC"
```

Zero-use after description change ≠ death. Triage: scene absent / scene present but no trigger / inlined by ship.

Explicit-only skills are naturally low frequency.

External channels may resurrect deleted skill names — check obs.db before retiring.

## 10. Injection hooks

```bash
SKILL_FORGE_DIR="<absolute path of the directory containing the loaded skill-forge/SKILL.md>";
bun "$SKILL_FORGE_DIR/../../hooks/scripts/inject-evidence.ts" --days 30
```

Gate: a `remove` row means the hook's text was followed in under 10% of the
sessions it fired in; archive the hook. A `thin` row waits for the next window.
