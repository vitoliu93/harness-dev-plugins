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
command -v herdr >/dev/null || { echo 'Herdr is unavailable' >&2; exit 1; }
# herdr 的命名规则；放在建 tab 之前，免得名字不合法却留下空 tab。
[[ $name =~ ^[a-z][a-z0-9_-]{0,31}$ ]] || { echo "agent name '$name' invalid: must start with a lowercase letter, only [a-z0-9_-], 1-32 chars" >&2; exit 1; }

route_id=
if [[ $kind == @* ]]; then
  eff=(); [ -n "${LAUNCH_AGENT_EFFORT:-}" ] && eff=(--effort "$LAUNCH_AGENT_EFFORT")
  route_json=$(bun "$(dirname "$0")/route.ts" "$kind" ${eff[@]+"${eff[@]}"}) || exit 1
  route_id=$(printf '%s' "$route_json" | python3 -c 'import sys,json; print(json.load(sys.stdin)["route_id"])')
  kind=$(printf '%s' "$route_json" | python3 -c 'import sys,json; print(json.load(sys.stdin)["kind"])')
  native=(); while IFS= read -r a; do native+=("$a"); done < <(printf '%s' "$route_json" | python3 -c 'import sys,json; print("\n".join(json.load(sys.stdin)["args"]))')
  set -- "${native[@]}" "$@"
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
