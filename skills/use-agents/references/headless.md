# Headless launch (no Herdr)

`launch-agent.sh` runs the CLI headless when `herdr` is not on PATH, or when
`LAUNCH_AGENT_TRANSPORT=headless`. `LAUNCH_AGENT_TRANSPORT=herdr` forces Herdr
and stops with an error when it is missing. When Herdr is installed but fails,
the script stops with the Herdr error. It does not switch to headless.

## What runs

The agent runs in a new process session in the background. It continues after
the caller's shell ends. The prompt file goes to the CLI as shown:

| Kind | Command |
|---|---|
| `claude` | `claude -p --output-format stream-json --verbose <flags>`, prompt on stdin |
| `codex` | `codex exec --json <flags> -o <run-dir>/last-message.md -`, prompt on stdin |
| `pi` | `pi -p --mode json <flags> '<prompt>'` |
| `cursor` | `cursor-agent -p --output-format stream-json --trust <flags> '<prompt>'` |
| `agy` | `agy --output-format stream-json <flags> -p '<prompt>'` |

`<flags>` are the route flags of an `@alias`, then the flags after `--`. A
plain kind needs no `agents.json`. A prompt passed as an argument starts with a
newline, so a card that opens with `---` is not read as a flag.

The agent gets the caller's environment, plus `DEVKIT_DELEGATED=1` and the
`LAUNCH_AGENT_ENV` lines. A Herdr tab does not get the caller's environment.

The script waits `LAUNCH_AGENT_SETTLE` seconds (default 3). When the CLI
exits with an error in that time, the script exits 2 and shows the log tail.

## Run directory

`${USE_AGENTS_RUN_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/use-agents}/<name>/`.
Launch and sentinel must see the same `USE_AGENTS_RUN_DIR`, or the same
`HOME` and `XDG_STATE_HOME`. In a sandbox that cannot write there, set
`USE_AGENTS_RUN_DIR` to a writable directory. Run directories stay until the
same name runs again.

- `pid`: the process group of the run.
- `out.jsonl`, `err.log`: CLI stdout and stderr.
- `exit`: the CLI exit code. It appears only after the CLI exits.
- `cwd`, and `last-message.md` for codex.

A name that is still running, or that Herdr already knows, is refused. A new headless launch with the name
of a finished run deletes that run's files.

## Wait, stop, redirect

- Wait with `wait-result.sh <name> <result-file> <marker>`, the same as for
  Herdr. A CLI that exits without the marker gives exit 3 at once. When Herdr
  knows an agent with that name, the sentinel watches the Herdr agent.
- Stop the run: `kill -TERM -- -$(cat <run-dir>/pid)`. Processes the CLI moved
  to their own session, such as a dev server, keep running.
- You cannot send a message to a running headless agent or take it over. To
  redirect it, stop it, then start the next run with the CLI's resume flag and
  the new instruction as the prompt. The session ID is in the first lines of
  `out.jsonl`: `session_id` (claude, `--resume`), `thread_id` (codex,
  `codex exec resume`), `id` of the `session` event (pi, `--session`),
  `conversation_id` (agy). cursor-agent resumes with `--resume <chat-id>`.
- The fleet mod cannot add a headless agent to a run. Use the sentinel.

## Writes

Every run writes at least its result file. The script adds no permission or
sandbox flags. The CLI defaults and the user's own settings decide what the
agent can write, so the same command can behave differently on another
machine.

- Run a task that changes code in an isolated worktree.
- Give the write permission in the flags after `--` when the defaults do not:
  `--permission-mode acceptEdits` (claude; an `@alias` claude route already
  has `--permission-mode auto`), `-s workspace-write` (codex), `--force`
  (cursor), or a session `--settings` allow rule for the result path (agy, see
  [antigravity-cli.md](antigravity-cli.md)). pi has no permission flag.
- Do not trust exit 0. A denied write can still exit 0. Check that the result
  file is there.
