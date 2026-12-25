# Skill style contract

Style is an execution contract. `bun scripts/skill-style.ts --workspace-root skills --fail-on-issues` checks the parts a regex can check; the `skill-style-guard` hook runs it on every commit that changes `skills/`.

## 1. Two-line description

Write `description: >-` with exactly two content lines:

1. Start with an imperative verb and state what the skill does.
2. Start with `Use when`, `Use before`, `Invoke when`, `当…时使用` or `适用于…` and state when to invoke it.

Keep aliases, exclusions, provenance, examples and implementation detail out of the description. Boundaries go in the body.

## 2. Present tense

Write `SKILL.md`, `references/`, templates and script guidance as commands, conditions, gates and outputs:

```
condition → required action → observable evidence
```

Origin stories, dated proof, migration history and incident narratives go to the commit message. A date stays only when it changes current behavior.

## 3. Every path is a dependency declaration

- Resolve files the skill owns from a named `*_SKILL_DIR`.
- Resolve sibling repositories, external document roots, workspace ids and account ids from named environment variables or at runtime.
- Allow a home-directory default only when an environment variable can override it.
- Skip or report an unavailable optional dependency.

Never depend on a user-specific absolute path, a personal workspace layout or a fixed sibling-skill location.

## 4. Progressive disclosure

- Keep `SKILL.md` at or below 700 on-invoke tokens (`claude plugin details dev-kit@vito-agents`).
- `SKILL.md` holds routing, invariants, destructive-operation gates and the shortest execution skeleton.
- Depth and lookup tables go to `references/`; repeatable mechanics go to `scripts/`.
- One bullet expresses one decision. A prose line stays below 240 characters in `SKILL.md` and 360 elsewhere.

Shorten by separating routing, judgment and mechanics, not by deleting a safety gate.

## 5. Public examples

Replace ticket ids, session ids, names, account labels and module codenames with fictional values of the same shape.

## Exceptions

When runtime must keep a flagged literal, add a same-line exception with a reason and the narrow issue code:

```text
# style-lint: allow local-path -- negative example, not an executable dependency
```

Issue codes: `description-block`, `description-two-lines`, `description-action`, `description-when`, `internal-ticket`, `prose-wall`, `local-path`, `fixed-runtime-id`, `missing-skill`.
