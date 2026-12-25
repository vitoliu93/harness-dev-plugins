# Skill forge workflow

```bash
SKILL_FORGE_DIR="<absolute path of the directory containing the loaded skill-forge/SKILL.md>";
SKILLS_ROOT="$SKILL_FORGE_DIR/..";
FORGE="$SKILL_FORGE_DIR/scripts";
```

Repeat these assignments in the same Bash call as each command below; shell
state does not persist between tool calls.

## 0. Qualification — don't build

Build when: 3rd cross-session repeat, misrouting risk, scriptable compression.
Don't build: one-off, explain/summary, "maybe later".
The client already has a skill or tool for the job → add a pointer line to the skill that needs it, not a new skill.
Combine existing skills → SOP or call-site row. Near-neighbor → merge, don't fork.
Boundary required: "for X, not for Y".

## 1. Intent

Job, real inputs/outputs, neighbor exclusion, constraints. grill-me for CEO-only forks.

## 2. Draft

Load the client's `skill-creator` skill for the draft and for later rewrites. Give it the intent from step 1 and
[style-contract.md](style-contract.md) as constraints: two-line description, present-tense runtime docs, portable
paths, gate-preserving progressive disclosure, fictional public examples. Skip its description-widening loop: routing
is tuned in step 3. No `skill-creator` in the session → write the draft by hand; the gates stay the same.

- Depth → `references/`, steps → `scripts/`.
- user/hook only: `disable-model-invocation: true`, narrow description, no eval cases.

## 3. Gates

1. `bun "$FORGE/skill_style.ts" --workspace-root "$SKILLS_ROOT" --fail-on-issues`
2. `bun "$FORGE/style_review.ts" --skill-dir <skill-dir> --fail-on-issues`
3. `bun "$FORGE/build_skill_atlas.ts" --workspace-root "$SKILLS_ROOT" --fail-on-style` → no pair ≥0.42
4. model-invoked: write `evals/<skill>-trigger/` and `evals/<skill>-negative/` at the plugin root
   (`claude plugin eval init` scaffolds a case), then `claude plugin eval <plugin root> --case '<skill>-*'`
5. `claude plugin details <plugin>@<marketplace>` → on-invoke ≤700 tokens; over → move detail to `references/`.
   Preserve gates while moving detail; do not shorten by deleting lifecycle or safety rules.

## 4. Eval cases

Read the with-minus-without delta, not the raw score.

- Grade with `file_exists`, `regex`, or `tool_used` first. Give an `llm` grader only one short named file (`focus: {source: file, path: …}`) or a short last message: a long `trace` reaches the judge cut down, `focus: files` shows only file names, and the judge then fails correct runs.
- A negative case is a near miss the description excludes, not an unrelated prompt; an unrelated one passes in both arms and proves nothing.
- A skill that reads `${CCOBS_DIR:-$HOME/.claude/observability}` gets a fixture from `context.scaffold_script`; without one the score measures the empty sandbox.
- Drop runs with `error`, a $0 cost, or a `grader threw` verdict before scoring. Judge with `--judge-model sonnet`.
- A case whose with and without arms score the same measures nothing the skill adds: delete the rule it tests or the case.

## 5. Ship checklist

- call-site.md row
- zero deterministic and semantic style findings
- eval delta on graduated candidates
- bump every version location to the same version
- list exactly 3 next iterations
- runtime skill (wraps a script): synthetic-input unit tests → edge-case hand checks → full real-data regression → the eval cases above

## Scripts

| script | use | takes |
|---|---|---|
| skill_style.ts | Skill & Doc Style gate | `--workspace-root <skills root>` (lints every skill; filter by name in output) |
| style_review.ts | semantic style judge (pi) | `--skill-dir <dir>` |
| build_skill_atlas.ts | overlap matrix, staleness | `--workspace-root`; set `SKILL_ATLAS_DIR` to keep output out of the fleet atlas |

None of them support `--help`. `style_review.ts` calls the shared `pi-call` layer; do not send the semantic check to another agent.
Run its fixed eval after changing either prompt under `references/style-review-*.md`.
