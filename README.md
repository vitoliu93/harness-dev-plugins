# dev-kit

**Your coding agent says "done". How do you know?**

dev-kit is a plugin for Claude Code and Codex. It does not trust an agent's own
report. It makes the agent remember what you corrected, checks the evidence
when the agent says it finished, and lets one agent dispatch and watch others.

## Three parts

### 1. It remembers your corrections

You tell the agent the same rule ten times. dev-kit keeps it after the first:

1. When the agent learns a rule from you, it writes one line,
   `[LEARN] <type>: <rule>`. A Stop hook saves the line to `.claude/LEARNED.md`.
2. An hourly job (`ccobs`) reads your local agent sessions (Claude Code, Codex,
   Cursor and others), extracts the rules, and
   merges the same rule into one line with a count.
3. At the next session start, a hook puts the rules for this project into
   context. This needs no model call.

### 2. It checks the evidence, not the report

`/chief-of-staff` supervises an agent that is already running. It reads the
logs, commits, files and live data, not the agent's summary. It writes its
instructions to the agent as a full task brief, not as your words forwarded.
It interrupts a run that is busy but does not converge.

The optional `dev-kit-fleet` mod does the watching without tokens. It wakes the
supervisor when a worker ends a turn, a watched chat or git ref changes, a
worker stalls, or a reminder is due, plus a heartbeat while workers are busy.
When all workers wait on people, it sends nothing.

### 3. It dispatches agents across CLIs

`use-agents` starts Claude Code, Codex, pi, cursor-agent or Antigravity CLI as
a separate agent and waits for its result file. With
[Herdr](https://herdr.dev) installed, each agent gets its
own tab that you can watch and take over. Without Herdr, the agent runs
headless in the background. `orchestrate` and `ceo-mode` build teams on top of
it.

## Install

Claude Code:

```
/plugin marketplace add vitoliu93/harness-dev-plugins
/plugin install dev-kit@vito-agents
```

Codex:

```bash
codex plugin marketplace add vitoliu93/harness-dev-plugins
codex plugin add dev-kit@vito-agents
```

Restart the session. Skills load as `dev-kit:<skill>`, for example
`/dev-kit:advanced-plan` (Claude Code) or `$dev-kit:advanced-plan` (Codex).

Requirements: [Bun](https://bun.sh), git, jq and python3. Without jq, the
PreToolUse guards turn off. Optional: [Herdr](https://herdr.dev) for agent tabs.

The hourly `ccobs` job is optional and runs on macOS through launchd. It calls
a model through [pi](https://github.com/badlogic/pi-mono), and it does nothing
until you write `llm.json` in `~/.claude/observability/`. Install it from a
clone, not from the plugin cache, because the job keeps the script path:

```bash
git clone https://github.com/vitoliu93/harness-dev-plugins.git
bash harness-dev-plugins/skills/ccobs/scripts/install.sh
```

The script also installs a nightly `autopilot` job. It stays idle until you
fill `~/.claude/observability/autopilot/config.json`. Without the hourly job,
the session-start hook still replays the last five lines of `LEARNED.md`.

## All skills

| Skill | What it does |
|---|---|
| advanced-plan | Write and track an acceptance-bearing dev plan as a mini-project. |
| debrief | Archive plan artifacts, distill the session into ccobs, then improve, merge, or retire skills before adding a candidate. |
| use-agents | Start an independent agent and find its local route or definition. |
| grill-me | Round-by-round interview across a design tree until every branch is settled. |
| use-html | One HTML page of diagrams and charts that makes a concept, repo, flow, document, retro, or report quick to grasp. |
| context-audit | Audit always-loaded context or project docs; adopt placement rules. |
| ccobs | Build or query the agent observability ledger obs.db. |
| orchestrate | Compose agent roles and coordinate their work through completion. |
| skill-forge | Create or improve skills, or check the whole fleet, through deterministic and semantic style (`style_review.ts`), budget, routing, and trigger gates. |
| ceo-mode | Hold the CEO seat: keep the goal, hand work to agents, report the outcome. |
| chief-of-staff | Supervise running coding agents, verify primary evidence, and clear external blockers (`/chief-of-staff`). |
| in-your-own-words | Research the request, restate it in your own words, and wait for the user's go before acting (`/in-your-own-words`). |
| self-profile | Profile the user from their own session history as one chart-first HTML page. |
| session-lens | Open a live local page that shows one session as a Trajectory ledger and a Statistics table. |
| spark-me | Route a fuzzy hunch, inner knot, or half-formed decision to one to three thinkers who cut it down to its real question (`/spark-me`). |

Skill design: each skill is short, `SKILL.md` holds only what the model would
not do by itself, and details sit in `references/`. Retired skills and agents
are in `archive/`. Project-specific workflows belong in your own project
plugin, not here.

## Hooks

`hooks/hooks.json` registers:

- SessionStart: `session-replay.ts` (rules and the `[LEARN]` convention), `plan-anchor.ts`
- UserPromptSubmit: `understand.ts`
- PreToolUse: `worktree-guard.sh`, `skill-atlas-guard.sh`, `skill-path-fallback.sh`
- PostToolUse: `security-warning-relay.ts`, `plan-split.ts`
- Stop: `learn-capture.ts`, `obs-enqueue.ts`, `todo-sweep.ts`
- PostCompact: `compact-audit.ts`

A hook that only adds text to the context stays only while
`bun hooks/scripts/inject-evidence.ts` shows that sessions follow it. Restart
the session after you change a hook.

## Optional Mod: `mods/jev`

Claude Code only, and a separate install from dev-kit. On each typed prompt it
asks Jev which installed skills fit the task, then adds the answer as hidden
context.

```
/plugin install dev-kit-jev@vito-agents
```

It only loads where function hooks are enabled, so put this in your settings
once: `{"env": {"CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1"}}`. Debugging from a
checkout instead: `claude --plugin-dir <checkout-path>/mods/jev`, which
`claude --help` says lasts for that session only.

`TYPESAFE_API_KEY` (or the `apiKey` option) is the only switch: with the plugin
installed and a key exported, every prompt goes to TypeSafe; to stop that,
remove the key or uninstall. Without a key, or on any failure, the
prompt goes through unchanged. Only the current prompt, recent messages (at
most 25,000 characters) and skill names with descriptions are
sent, redacted and size-bounded; tool output and paths are not. Each prompt waits at most `timeoutMs` (default 3000, capped at 8000).
Manual: `mods/jev/README.md`.

## Optional Mod: `mods/fleet`

Claude Code only, and a separate install from dev-kit. The runtime behind
`chief-of-staff` and `orchestrate`: members of a run report their state to
files, the supervisor is woken by one prompt per batch of changes (a worker's
turn end, a message in a watched Lark group, a git ref), steers reach
a worker inside its running turn, a shared board of facts is injected into
every worker, and gate rules in the board deny matching Bash commands.

```
/plugin install dev-kit-fleet@vito-agents
```

Needs function hooks enabled, like `mods/jev`. Without the Mod the two skills
fall back to `wait-result.sh` and `herdr agent prompt`.
Manual: `mods/fleet/README.md`.

## Layout

```
.claude-plugin/   # plugin.json + marketplace.json
.codex-plugin/    # Codex plugin.json
skills/           # 15 active skills
hooks/            # shared hook registration + scripts
mods/jev/         # optional Claude-only Mod (marketplace entry `dev-kit-jev`)
mods/fleet/       # optional Claude-only Mod (marketplace entry `dev-kit-fleet`)
mods/types/       # engine types shared by the Mods
archive/          # retired skills + subagents (not auto-discovered)
```

## Portability

Bundled files use a named `*_SKILL_DIR` set to the absolute directory containing
the loaded `SKILL.md`; keep the assignment and use in the same shell command.
This works with both Claude Code's `Base directory for this skill` and the skill
path exposed by Codex. Codex-only invocation settings live in
`skills/*/agents/openai.yaml`; Claude Code safely ignores those files. Tool
ledgers default under `$HOME/.claude/observability/` — override with `CCOBS_DIR`,
`SKILL_ATLAS_DIR`.
Handoff files use `HANDOFF_DIR` (default `${TMPDIR:-/tmp}`). External docs use
`EXTERNAL_DOCS_DIR`.

Machine-local settings stay out of the repo, in the observability dir:
`skill-aliases.json` (skill renames into your own private plugins, merged over
`skills/skill-forge/aliases.json`; override the path with `SKILL_ALIASES_LOCAL`)
and `repo-roots.txt` (one workspace root per line; the todo ledger finds repos
one level below each root; `TODO_REPO_ROOTS` overrides it; default `~/codebase`).

## License

MIT, see [LICENSE](LICENSE). It covers the code written for this repository.
Vendored files keep their own licenses: `apps/session-lens/vendor/dsh/` (its
own `LICENSE`) and `mods/types/claude-code.d.ts` (copied from Claude Code).
