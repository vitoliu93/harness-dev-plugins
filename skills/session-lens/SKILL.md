---
name: session-lens
description: >-
  Open a live local page that shows one agent session as a Trajectory ledger and a per-turn Statistics table.
  Use when the user gives a session id to inspect, or asks where a session's time, tokens or cache went. Reads Claude Code and Codex sessions; not for comparing many sessions (use ccobs).
argument-hint: "[session-id]"
metadata:
  kind: atom
---

# session-lens

```bash
SESSION_LENS_SKILL_DIR="<absolute path of the directory containing the loaded SKILL.md>";
bun "$SESSION_LENS_SKILL_DIR/scripts/serve.ts" [session-id]
```

The command prints the page URL and opens it in the browser. Give the user the URL. Add `--no-open` to only print it.

- The first run builds the page and needs `bun` and network access. If the build fails, give the user the command it prints.
- The session id is the transcript file name, or its first 8 characters or more.
- Without an id the command opens the session last written to in the current directory. Run it from the project directory to open the session you are in.
- The page follows the session while it runs. There is nothing to refresh or rerun.
- The page has two views. Trajectory lists every message, tool call and nested call with its timing; Statistics shows context, output, cache hit, model time and tool time for each turn and step.
- When the user asks a question about the session, read the page's numbers with them. Do not write a separate report unless they ask.
