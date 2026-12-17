#!/usr/bin/env bash
# launch-agent.sh <name> <kind|@alias> <label> <prompt-file> [-- <native-agent-args>]
#
# @alias (e.g. @opus, @sol, @hydrogen, @glm-flash) resolves through scripts/route.ts:
# agents.json route → herdr kind + the CLI's model/effort/permission flags. Extra args go after them.
# LAUNCH_AGENT_EFFORT overrides the alias's effort for this run.
#
# The three-step Herdr launch from references/herdr.md, with its checks:
#   tab create → (3s) → agent start → agent get (retry once) → prompt + Enter → status.
# Prints one JSON line {agent_name, tab_id, pane_id, agent_status}. Exit 2 = agent never registered.
# Sentinel is separate: scripts/wait-result.sh <name> <result-file> <marker> [timeout] [progress-file] [stall-seconds].
#
# Without Herdr on PATH, or with LAUNCH_AGENT_TRANSPORT=headless, the CLI runs headless in the background
# (references/headless.md) and the JSON line is {agent_name, transport:"headless", pid, run_dir, agent_status}.
# Exit 2 = it exited during the first seconds; stderr has its log tail.
set -euo pipefail
[ $# -ge 4 ] || { echo "usage: launch-agent.sh <name> <kind|@alias> <label> <prompt-file> [-- <native-agent-args>]" >&2; exit 1; }
name=$1; kind=$2; label=$3; prompt_file=$4; shift 4
[ "${1:-}" = "--" ] && shift
[ -f "$prompt_file" ] || { echo "prompt file not found: $prompt_file" >&2; exit 1; }
# Validate UTF-8 before creating anything; herdr rejects invalid args mid-launch and would leave the tab behind.
# 别用 iconv：它把转换结果往 stdout 写，某些环境里对 /dev/null 会报
# "iconv(): Inappropriate ioctl for device" 而退非 0，合法文件被判成非法。
# python 只解码不输出，判的就是编码本身。
python3 -c 'import sys;open(sys.argv[1],"rb").read().decode("utf-8")' "$prompt_file" 2>/dev/null \
  || { echo "prompt file is not valid UTF-8: $prompt_file" >&2; exit 2; }
transport=${LAUNCH_AGENT_TRANSPORT:-}
[ -n "$transport" ] || { command -v herdr >/dev/null && transport=herdr || transport=headless; }
case "$transport" in
  herdr) command -v herdr >/dev/null || { echo 'Herdr is unavailable (LAUNCH_AGENT_TRANSPORT=herdr)' >&2; exit 1; } ;;
  headless) : ;;
  *) echo "LAUNCH_AGENT_TRANSPORT must be herdr or headless, got: $transport" >&2; exit 1 ;;
esac
# herdr 的命名规则；放在建 tab 之前，免得名字不合法却留下空 tab。
[[ $name =~ ^[a-z][a-z0-9_-]{0,31}$ ]] || { echo "agent name '$name' invalid: must start with a lowercase letter, only [a-z0-9_-], 1-32 chars" >&2; exit 1; }

route_id=; cli=
if [[ $kind == @* ]]; then
  eff=(); [ -n "${LAUNCH_AGENT_EFFORT:-}" ] && eff=(--effort "$LAUNCH_AGENT_EFFORT")
  route_json=$(bun "$(dirname "$0")/route.ts" "$kind" ${eff[@]+"${eff[@]}"}) || exit 1
  route_id=$(printf '%s' "$route_json" | python3 -c 'import sys,json; print(json.load(sys.stdin)["route_id"])')
  kind=$(printf '%s' "$route_json" | python3 -c 'import sys,json; print(json.load(sys.stdin)["kind"])')
  cli=$(printf '%s' "$route_json" | python3 -c 'import sys,json; print(json.load(sys.stdin)["cli"])')
  native=(); while IFS= read -r a; do native+=("$a"); done < <(printf '%s' "$route_json" | python3 -c 'import sys,json; print("\n".join(json.load(sys.stdin)["args"]))')
  set -- "${native[@]}" "$@"
fi

if [ "$transport" = headless ]; then
  # The same run dir wait-result.sh reads. Not under $TMPDIR: a sentinel from another shell must find it.
  run_dir="${USE_AGENTS_RUN_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/use-agents}"; run_dir="${run_dir%/}/$name"
  # Live = the pid still runs this run's waiter; a reused pid is not this run.
  if [ -f "$run_dir/pid" ] && [ ! -f "$run_dir/exit" ] && ps -ww -o command= -p "$(cat "$run_dir/pid")" 2>/dev/null | grep -qF -- "$run_dir"; then
    echo "agent $name is still running headless (pid $(cat "$run_dir/pid")); pick another name or stop it: kill -TERM -- -$(cat "$run_dir/pid")" >&2; exit 1
  fi
  if command -v herdr >/dev/null && herdr agent get "$name" >/dev/null 2>&1; then
    echo "Herdr already has an agent named $name; the sentinel would watch that one. Pick another name." >&2; exit 1
  fi
  if [ -d "$run_dir" ]; then
    rm -f "$run_dir"/{pid,exit,exit.tmp,out.jsonl,err.log,cwd,last-message.md}
    rmdir "$run_dir" 2>/dev/null || { echo "run dir $run_dir has files this script did not write; move them away first" >&2; exit 1; }
  fi
  case "$kind" in
    claude|codex|pi|agy) cli=${cli:-$kind} ;;
    cursor) [ -n "$cli" ] && [ "$cli" != cursor ] || cli=cursor-agent ;;
    *) echo "headless launch does not know kind '$kind' (claude, codex, pi, cursor, agy)" >&2; exit 1 ;;
  esac
  command -v "$cli" >/dev/null || { echo "$cli is not on PATH" >&2; exit 1; }
  # Argv prompts start with a newline: a card that opens with "---" front matter must not read as a flag.
  prompt=$'\n'$(cat "$prompt_file"); stdin=/dev/null
  case "$kind" in
    claude) cmd=("$cli" -p --output-format stream-json --verbose "$@"); stdin=$prompt_file ;;
    codex) cmd=("$cli" exec --json "$@" -o "$run_dir/last-message.md" -); stdin=$prompt_file ;;
    pi) cmd=("$cli" -p --mode json "$@" "$prompt") ;;
    cursor) cmd=("$cli" -p --output-format stream-json --trust "$@" "$prompt") ;;
    agy) cmd=("$cli" --output-format stream-json "$@" -p "$prompt") ;;
  esac
  envs=(DEVKIT_DELEGATED=1); while IFS= read -r kv; do [ -n "$kv" ] && envs+=("$kv"); done <<< "${LAUNCH_AGENT_ENV:-}"
  mkdir -p "$run_dir" 2>/dev/null || { echo "cannot create run dir $run_dir; set USE_AGENTS_RUN_DIR to a writable dir (the sentinel needs the same value)" >&2; exit 1; }
  # A new session, so the agent outlives the caller's shell and one kill of the group stops it.
  # The child keeps no caller fd, or a caller pipe stays open for the whole run.
  # It waits for the CLI and writes the exit code last.
  pid=$(python3 -c '
import os, sys
d, stdin, argv = sys.argv[1], sys.argv[2], sys.argv[3:]
r, w = os.pipe()
if os.fork():
    os.close(w); print(os.read(r, 32).decode()); sys.exit(0)
os.close(r); os.setsid()
null = os.open(os.devnull, os.O_RDWR)
for fd in (0, 1, 2): os.dup2(null, fd)
os.closerange(3, w); os.closerange(w + 1, os.sysconf("SC_OPEN_MAX"))
os.write(w, str(os.getpid()).encode()); os.close(w)
import subprocess
with open(stdin, "rb") as i, open(d + "/out.jsonl", "wb") as o, open(d + "/err.log", "wb") as e:
    rc = subprocess.Popen(argv, stdin=i, stdout=o, stderr=e).wait()
open(d + "/exit.tmp", "w").write(str(rc)); os.replace(d + "/exit.tmp", d + "/exit")
' "$run_dir" "$stdin" env "${envs[@]}" "${cmd[@]}")
  [[ $pid =~ ^[0-9]+$ ]] || { echo "headless launch failed: no process id from the starter (run dir $run_dir)" >&2; exit 1; }
  printf '%s\n' "$pid" > "$run_dir/pid"
  printf '%s\n' "$PWD" > "$run_dir/cwd"
  sleep "${LAUNCH_AGENT_SETTLE:-3}"
  status=working
  if [ -f "$run_dir/exit" ]; then
    status=done
    if [ "$(cat "$run_dir/exit")" != 0 ]; then
      echo "headless $cli exited with $(cat "$run_dir/exit") right after start; run dir $run_dir" >&2
      tail -n 20 "$run_dir/err.log" "$run_dir/out.jsonl" >&2 2>/dev/null; exit 2
    fi
  fi
  python3 -c '
import json, sys
n, pid, d, st, route = sys.argv[1:6]
o = {"agent_name": n, "transport": "headless", "pid": int(pid), "run_dir": d, "agent_status": st}
if route: o["route_id"] = route
print(json.dumps(o, separators=(",", ":")))' "$name" "$pid" "$run_dir" "$status" "$route_id"
  exit 0
fi

ws=(); [ -n "${HERDR_WORKSPACE_ID:-}" ] && ws=(--workspace "$HERDR_WORKSPACE_ID")
# DEVKIT_DELEGATED marks the agent as dispatched: dev-kit hooks meant for the user stay out of its context.
# LAUNCH_AGENT_ENV: more KEY=VALUE lines for the agent's process, one per line. A tab does not inherit the caller's environment.
more=(); while IFS= read -r kv; do [ -n "$kv" ] && more+=(--env "$kv"); done <<< "${LAUNCH_AGENT_ENV:-}"
tab_json=$(herdr tab create ${ws[@]+"${ws[@]}"} --cwd "$PWD" --label "$label" --no-focus --env DEVKIT_DELEGATED=1 ${more[@]+"${more[@]}"})
pane=$(printf '%s' "$tab_json" | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"]["root_pane"]["pane_id"])')
tab=$(printf '%s' "$tab_json" | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"]["tab"]["tab_id"])')
sleep 3   # start in the same second as tab create can register nothing (herdr.md)

for _ in 1 2; do
  err=$(herdr agent start "$name" --kind "$kind" --pane "$pane" -- "$@" 2>&1 >/dev/null) || true
  sleep 4
  herdr agent get "$name" >/dev/null 2>&1 && break
done
herdr agent get "$name" >/dev/null 2>&1 || { echo "agent $name not registered on pane $pane (tab $tab): ${err:-no error from herdr}" >&2; exit 2; }

herdr agent prompt "$name" "$(cat "$prompt_file")" >/dev/null || {
  echo "prompt failed; tab $tab and agent $name are already created. Clean up: herdr tab close $tab" >&2
  exit 1
}
herdr agent send-keys "$name" Enter >/dev/null
sleep 5
status=$(herdr agent get "$name" | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"]["agent"]["agent_status"])')
if [ -n "$route_id" ]; then
  printf '{"agent_name":"%s","tab_id":"%s","pane_id":"%s","agent_status":"%s","route_id":"%s"}\n' "$name" "$tab" "$pane" "$status" "$route_id"
else
  printf '{"agent_name":"%s","tab_id":"%s","pane_id":"%s","agent_status":"%s"}\n' "$name" "$tab" "$pane" "$status"
fi
