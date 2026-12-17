# Start an agent in Herdr

## Preflight

```bash
command -v herdr >/dev/null || { echo 'Herdr is unavailable' >&2; exit 1; }
herdr status server | grep '^status: running$' >/dev/null || {
  echo 'Herdr is not running or unreachable' >&2; exit 1;
}
```

`HERDR_ENV=1` means the caller is already inside Herdr; it is not required.
Outside Herdr, connect to the running local Herdr. When Herdr is installed but
unreachable, stop with the command error; do not switch transports. Only a
machine without `herdr` on PATH uses [headless.md](headless.md).
The `herdr` skill's "Requires HERDR_ENV=1, stop outside Herdr" gate is for a
caller controlling its own pane, not for launching agents; this file wins here.
Run the preflight before every launch: Herdr down at the start of a task does
not authorize later headless launches.

## One agent, one tab

```bash
herdr tab create --workspace "$HERDR_WORKSPACE_ID" --cwd "$PWD" --label '<label>' --no-focus --env DEVKIT_DELEGATED=1
```

`DEVKIT_DELEGATED=1` tells dev-kit hooks the agent was dispatched, so the
user-facing injections (understand-first, todo triage) skip it. Keep it.

The agent must live in the caller's workspace. `HERDR_WORKSPACE_ID` (also injected
at session start as `<herdr-context>`) names it; never create or pick another
workspace. Only when the caller is outside Herdr (variable unset) drop
`--workspace` and let Herdr use its default.

Read `.result.tab.tab_id` and `.result.root_pane.pane_id` from the JSON. Do not
guess IDs. Operate only this returned tab and pane; do not inspect, focus, or
change existing tabs.

Start the selected kind in the returned pane:

```bash
herdr agent start <name> --kind <kind> --pane <pane-id> -- <native-agent-args>
herdr agent prompt <name> '<prompt>'
herdr agent send-keys <name> Enter
```

`<native-agent-args>` are flags only (`--model <provider/id> --trust`). Herdr prepends the
binary itself; writing `-- cursor-agent --model x` makes the extra word the
agent's first prompt and it answers that instead of your task.

Herdr 0.9.5 `agent prompt` submits by itself (tested on claude, codex, agy and pi).
The extra `send-keys Enter` only guards older Herdr; an empty Enter is harmless. `agent start` may report a startup timeout while the
process is already up: read the pane, and if the agent is there, send the
prompt with `herdr pane send-text <pane-id> '<prompt>'` + `herdr pane send-keys
<pane-id> Enter`.

Return `{agent_name, tab_id, pane_id, route_id}` to the caller.

Launch is three steps; skip one and the agent is not launched. Do not retype them:
`scripts/launch-agent.sh <name> <kind|@alias> <label> <prompt-file> [-- <native-args>]`
next to this skill runs all three with the checks below and prints the JSON.
Prefer `@alias` (`@opus`, `@sol`, `@hydrogen`, `@glm-flash`): `scripts/route.ts`
picks the route from `agents.json` and `quota.json` and adds the model, effort,
permission and route `args` flags for that CLI. Extra args after `--` come after
them. `LAUNCH_AGENT_EFFORT=<level>` overrides the alias effort for one run. The
JSON then also carries `route_id`. `bun scripts/route.ts @<alias>` prints the
resolved route without launching.

The steps it performs:

1. `agent start`, then `pane read` — trust the screen, not the start exit code.
   Running `agent start` in the same second as `tab create` can silently
   register nothing. Wait ~3s after `tab create`, confirm with
   `herdr agent get <name>` before prompting; if missing, run `agent start`
   again on the same pane.
2. `agent prompt` + `send-keys Enter`, then `pane read` again: it must be
   reading the task card, not sitting at `→ <your prompt>`.
3. Only now attach the sentinel and tell the user it is running.

Screen blockers seen repeatedly; clear them before prompting:

- agy shows `Do you trust the contents of this project?` on its first run in a folder.
  The launch exits 1 with `agent_blocked` and leaves the tab. Only for a folder the caller
  authorized: `send-keys <name> Enter`, then `agent prompt` the same agent.
- Claude shows `New MCP server found` at start → `send-keys Enter`, then send the prompt again.
- A `Heads up` tip owns the input box → `send-keys <name> 0` first, or the prompt is swallowed.
- A cursor/grok agent running one long foreground shell command (a serial render) does not
  read queued messages. Ask for short or backgrounded commands, and after sending, `agent read`
  to confirm the message was acted on; `working` alone proves nothing.
- Claude agents can drop with `Connection lost`: status leaves `working` with no result file.
  A watcher that only waits for the file misses it; watch status too.

Claude kind: start with `--permission-mode auto` so it never stops at a
`Do you want to proceed?` box.

Sentinel: use
`scripts/wait-result.sh <agent> <result-file> <marker> [timeout] [progress-file] [stall-seconds]`
next to this skill (exit 0 ready · 2 stuck · 3 idle · 4 timeout · 5 stalled)
instead of rewriting the loop. Each round waits up to 40s through
`herdr agent wait` and wakes as soon as the agent changes state. The run completes (exit 0) only when the result
file's last non-empty line equals `<marker>` alone, ignoring leading or trailing
whitespace and CRLF. When given a progress file, the sentinel waits for the
stall-seconds startup grace period (default 600s) before checking; it exits 5 if
the progress file is missing or its mtime does not advance past stall-seconds.
On exit 5, stderr prints the reason and the last line of the progress file.
Always `run_in_background`; a foreground poll blocks the user's next message.
It must recognise three stuck states besides "no result file": prompt left
unsubmitted in the input box, a permission box, and `agent_status: blocked`.
A prompt cannot reach a Codex agent stopped at a question box: dismiss it with
`herdr agent send-keys <name> 'ctrl+]'`, then prompt. Cards say "questions go
in the report, not a question box".
`idle` with `N shells` on the screen is ambiguous: the agent may have pushed work
into a background shell, or it may own a long-lived service (dev server, desktop
app) and be done. `wait-result.sh` asks `scripts/jev-idle.ts` (Jev reads the
session file) and exits 3 unless Jev says the agent waits on something it started
itself; without `TYPESAFE_API_KEY` it exits 3 after `WAIT_RESULT_SHELL_IDLE`
(600s). On exit 3, read the session file before acting. Text
sent through `pane send-text` is shell-parsed again — quote lines containing `=`.

## Inspect and take over

```bash
herdr agent get <name>
herdr agent read <name> --source recent-unwrapped --lines 120
herdr agent focus <name>
```

Waiting on a result, never trust `agent_status` alone: an interrupted agent still
reports done/idle. Herdr preview builds read OSC 7501, so Claude Code reports its
own status, but Herdr still shows a finished turn and an interrupted turn both as
`done`, drops the blocked `kind` and `msg`, and shows `done` while a monitor or
background shell runs. A sentinel must also run `herdr agent read <name> --lines 5` and
check the screen tail for both `Interrupted · What should Claude do instead?` and a
bare `❯` prompt, then re-prompt the agent.

Use `--no-focus` for background starts. Leave the tab open. Only the caller
that owns the full run decides when every created tab can close.
