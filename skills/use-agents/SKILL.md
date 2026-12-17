---
name: use-agents
description: >-
  Start an independent AI agent and show where its local definition lives.
  Use when you need a launch command, agent definition, model route, or CLI/provider warning.
argument-hint: "[agent alias | list | definition | launch]"
metadata:
  kind: sop
---

# use-agents

An agent is a separate process with its own context. Built-in subagents and CLI
agents differ in transport, not in purpose.

## Read the local routes

Read `${AGENTS_CONFIG:-${CCOBS_DIR:-$HOME/.claude/observability}/agents/agents.json}`.
Pick the requested alias, then a route whose quota record is clear. The file
shape and route order are in [agent-config.md](references/agent-config.md).

## Start an agent

With `herdr` on PATH, start through Herdr, including when the caller is outside
Herdr. Give the agent its own new tab so the user can inspect and take over its
context. Launch with
`scripts/launch-agent.sh <name> @<alias> <label> <prompt-file>`: it resolves the
route and the CLI flags for Claude Code, Codex, Antigravity CLI and pi. Follow
[herdr.md](references/herdr.md) and return the agent name, tab ID and route ID. Leave the
tab open for the caller. If Herdr is installed but fails, stop with the error.

Without `herdr` on PATH: for the host's own model with a result due this turn,
use the host's built-in subagent. Otherwise the same script runs the CLI
headless; a plain kind needs no `agents.json`. See [headless.md](references/headless.md).

Carrier flags and model IDs:

- [Claude Code](references/claude-code.md)
- [pi](references/pi.md)
- [cursor-agent](references/cursor-agent.md)
- [Antigravity CLI](references/antigravity-cli.md)

Agent definition locations: [agent-definitions.md](references/agent-definitions.md).
Quota state: [quota.md](references/quota.md).

## Wait for the result

In Herdr, wait through the official status: `herdr agent prompt --wait` or `herdr agent
wait`, always with `--timeout`. `--wait` does not track turns, and `unknown` is
not a finished run. On `blocked`, read `herdr agent get` / `herdr agent read`
before deciding what to send next.

Agree on a result file at launch: the agent writes its conclusion to a markdown
file in a temp dir and replies with the path only. Read the file, not the screen
(a full-screen agent's alternate screen never shows the whole answer).

Neither Herdr nor a headless run pushes a notification. `notification` is a local popup; `integration`
is the agent reporting to Herdr. To be woken up, run `scripts/wait-result.sh
<agent-name> <result-file> <done-marker> [timeout-sec]` in the background, not
a hand-written loop: it watches the result file, the status, and a timeout.

## Boundary

Do not split work, invent roles, choose task order, judge completion, or close a
team of tabs. Load `orchestrate` for those decisions.
