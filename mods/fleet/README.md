# dev-kit-fleet

A Claude Code Mod: the runtime for supervising and orchestrating Claude Code
agents. The `chief-of-staff` and `orchestrate` skills hold the judgment; this
Mod does the mechanical part without spending tokens.

Claude Code only. Codex ignores this directory.

## What it does

A supervisor session opens a run and names its workers. From then on, in each
member session, the Mod:

- **reports up**: writes the member's state to a status file at each turn end
  and tool call;
- **wakes the supervisor**: one `[fleet <run>]` prompt when a worker ends a
  turn, someone else posts in a watched Lark group, a watched git ref or probe
  output changes, a working member is quiet past the stall limit, a reminder
  comes due, or the heartbeat interval passes with no turn ending while a
  worker is active. With every worker idle and no signal changing, the Mod
  sends nothing: a run that waits on people costs no tokens. Changes within
  the settle window (20 s) arrive as one prompt; a wake waits for the
  supervisor's own turn to end;
- **reports inside a running turn**: a worker turn that ends while the
  supervisor's own turn runs goes behind the supervisor's next tool result as
  a `[fleet <run>]` note. That turn then counts as told and starts no new
  supervisor turn. With no later tool result in the turn, the wake comes as
  before. When an error or an interrupt ends that supervisor turn, the wake
  follows after all;
- **reminds once**: `fleet remind <run> <30m|2h|HH:MM> <text>` wakes the
  supervisor one time at that moment, for what depends on time and not on a
  signal (a nudge for a thread with no reply, a look tomorrow morning);
- **sends a lost wake again**: when an API error ends the turn a wake started,
  the wake is sent again after 5, 15 and 30 minutes, or with the next event;
- **steers down**: sends a steer file to a worker as a cross-session message,
  which reaches it inside its running turn, and records the receipt. A steer
  that is not delivered is sent again, three times in all, then reported in a
  wake;
- **shares facts**: injects the run's board file into each worker when it
  joins, when the board changes, and after a compaction;
- **enrols launches**: when the supervisor's Bash command runs
  `launch-agent.sh`, adds the new agent to the run and tells the supervisor
  whether it joined. The same launch from a worker, or from a session with no
  run, gets one line saying that the agent will not report back;
- **gates writes**: denies a member's Bash command that matches a gate rule in
  the board, and gives the model the reason.

A session that is not in a run gets no added context but for that line. The Mod checks for a
member file every 10 seconds and at each turn boundary, and otherwise only
passes events through.

## Install

```
/plugin marketplace add <checkout-path>
/plugin install dev-kit-fleet@vito-agents
```

Function hooks must be enabled or the Mod never loads:
`{"env": {"CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1"}}` in your settings. From a
checkout, for one session: `claude --plugin-dir <checkout-path>/mods/fleet`.

Every session that should join a run needs the Mod loaded, the workers too.

## Use

Inside a session with the Mod, a Bash command that calls `fleet` gets a shell
function in front of it that runs `scripts/fleet.ts` with the caller's session
id. `fleet help` prints the guide
the skills point to. `fleet: command not found` means the Mod is not loaded;
the skills then fall back to `wait-result.sh` and `herdr agent prompt`.

## Files

Everything is a file under `${FLEET_DIR:-${CCOBS_DIR:-$HOME/.claude/observability}/fleet}`.
Each file has one writer.

| File | Writer |
|---|---|
| `members/<session id>.json` — run, role, name | `fleet.ts` |
| `runs/<run>/run.json` — supervisor, intervals, probes | `fleet.ts` |
| `runs/<run>/status/<session id>.json` — state, last answer, tool in flight, steer receipts | that session's Mod |
| `runs/<run>/cursor.json` — what the supervisor was already told | the supervisor's Mod |
| `runs/<run>/wakes/<ms>.md` — each wake prompt as sent | the supervisor's Mod |
| `runs/<run>/notes/<ms>.md` — each note sent inside a supervisor turn | the supervisor's Mod |
| `runs/<run>/steer/<id>.<target>.md`, `.try`, `.sent` | `fleet.ts`; the Mod records tries and marks it sent |
| `runs/<run>/remind/<id>.json` — due time and text | `fleet.ts`; the cursor records which ones fired |
| `runs/<run>/board.md` — shared facts and gate rules | the supervisor |

State lives in files, not in module variables: a hot reload restarts the module
and would otherwise repeat sends.

## Limits

- A steer and a board note reach a worker as a message from another session,
  not as the user. An instruction that needs the user's authority still goes
  through `herdr agent prompt`.
- `--chat` reads the group with `lark-cli` as the user, every 15 seconds: the
  newest 50 messages, and the newest replies of up to 8 threads rooted in
  them. A reply in an older thread is not seen. A message sent as that user
  does not wake the supervisor, whether the supervisor or the user wrote it.
  An edit or a recall is not reported.
- A signal that cannot be read for 2 minutes is reported once in a wake and
  listed by `fleet status`.
- Only a worker's turn end goes inside the supervisor's running turn. A signal
  change, a reminder, a stall and a heartbeat still wait for the turn to end.
- No heartbeat comes while the workers are idle. A channel with no `--chat`,
  `--ref` or `--probe` is not watched at all; a deadline needs a reminder.
- A wake lost to an API error is sent again three times. After that it waits
  for the next event and goes out with it.
- A gate matches Bash commands only, including Bash run inside a REPL script.
  It does not see MCP tools or file edits.
- "Possibly stuck" is silence, not proof: no hook fires during one long tool
  call. The wake names the tool in flight so the supervisor can tell.
- A worker that ends its turn while its own background task still runs is
  reported as a finished turn, with its last answer. It is reported again when
  the task wakes it.
- The Mod API is early access. `hooks/core.ts` is pure and holds the logic;
  `hooks/register.ts` is the only file that touches the engine. Every hook
  passes the event on when its own work fails.

## Check

```bash
claude plugin validate --strict mods/fleet
bunx tsc -p mods/fleet/tsconfig.json
claude plugin test mods/fleet
bash mods/fleet/scripts/live-probe.sh   # three real haiku sessions in Herdr, about 8 minutes
```

Run `live-probe.sh` after each Claude Code upgrade and before a release. It
uses a stand-in for `lark-cli`: it reads no real group and posts nothing. Engine
types for both Mods are in `mods/types/claude-code.d.ts`; refresh the file from
the `plugin-authoring` skill of the new build.
