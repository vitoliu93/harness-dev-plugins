---
name: skill-forge
description: >-
  Create or improve a skill, or check the whole fleet, through style, routing, budget, and trigger-eval gates.
  Use when forging a skill, fixing routing, graduating a recurring-pattern candidate, or auditing the skill collection.
metadata:
  kind: meta
---

# skill-forge

The client does the generic work; this skill holds the fleet's gates. Full workflow: [workflow.md](references/workflow.md).

| Need | Use |
|---|---|
| draft, rewrite, or compare versions of a skill | the client's `skill-creator` skill |
| trigger and behaviour evals | `claude plugin eval <plugin root> --case '<skill>-*'` |
| token budget | `claude plugin details <plugin>@<marketplace>` |

## Hard gates

- Near-neighbor indistinguishable → merge, don't create
- Style → zero `skill_style.ts` findings ([contract](references/style-contract.md)) and zero `style_review.ts` findings ([contract](references/style-review-contract.md))
- model-invoked → one trigger case and one near-miss negative case under the plugin's `evals/`, both passing `claude plugin eval`
- SKILL.md on-invoke cost ≤700 tokens in `claude plugin details`
- call-site row required
- A `skill-creator` draft passes the same gates; the style contract wins over its advice

## Fleet check

Run every check in [fleet-checks.md](references/fleet-checks.md), then report:

```
skill fleet · <date>
style   : <violations by skill | clean>
semantic: <violations by skill | clean | not run>
overlap : N pairs, M collisions
stale   : <skills >120d | none>
triggers: <per-skill P/R | missing fixtures>
budget  : <over 700 | all within>
callsite: <orphans/⚠ | wired>
xref    : <stale names | clean>
usage   : <top/zero | post-change zero | obs.db absent>
inject  : <hooks under 10% followed | all kept>
proposed: <actions → debrief Move 2>
```
