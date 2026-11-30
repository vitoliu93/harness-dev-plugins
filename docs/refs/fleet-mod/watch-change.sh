#!/usr/bin/env bash
# watch-change.sh <state-file> <heartbeat-sec> <repo> <ref> <chat-id|-> <agent>...
# exit 6 = change (digest on stdout) · exit 4 = heartbeat. The state file is the cursor: a change that lands
# while the caller is busy fires at the next arm.
set -u
state=$1; hb=$2; repo=$3; ref=$4; chat=$5; shift 5
interval=${WATCH_INTERVAL:-20}; touch "$state" "$state.ids"
get() { grep "^$1=" "$state" | tail -1 | cut -d= -f2-; }
put() { grep -v "^$1=" "$state" > "$state.tmp"; echo "$1=$2" >> "$state.tmp"; mv "$state.tmp" "$state"; }
st() { herdr agent get "$1" 2>/dev/null | python3 -c 'import sys,json;print(json.load(sys.stdin)["result"]["agent"]["agent_status"])' 2>/dev/null; }
SECONDS=0; out=; tick=0
while [ $SECONDS -lt "$hb" ]; do
  head=$(git -C "$repo" rev-parse --short "$ref" 2>/dev/null); old=$(get ref)
  if [ -z "$old" ]; then put ref "$head"; elif [ -n "$head" ] && [ "$head" != "$old" ]; then out+="CHANGE push $ref $old->$head"$'\n'; put ref "$head"; fi
  for a in "$@"; do s=$(st "$a"); [ -n "$s" ] || continue; o=$(get "st_$a")
    if [ "$s" != "$o" ]; then put "st_$a" "$s"; [ -n "$o" ] && case "$s" in idle|done|blocked) out+="CHANGE agent $a $o->$s"$'\n';; esac; fi
  done
  if [ "$chat" != "-" ] && [ $((tick % 3)) -eq 0 ]; then
    since=$(get chat_since); [ -n "$since" ] || since=$(date -v-2H +%Y-%m-%dT%H:%M:%S+08:00)
    new=$(cd "$(dirname "$state")" && lark-cli im +chat-messages-list --chat-id "$chat" --start "$since" --order asc 2>/dev/null | python3 -c '
import sys,json
t=sys.stdin.read(); seen=set(open(sys.argv[1]).read().split())
try: ms=json.loads(t[t.index("{"):])["data"].get("messages") or []
except Exception: ms=[]
new=[m["message_id"] for m in ms if m["message_id"] not in seen]
open(sys.argv[1],"a").write("".join(i+"\n" for i in new)); print(len(new), new[-1] if new else "")' "$state.ids")
    n=${new%% *}; if [ -z "$(get chat_init)" ]; then put chat_init 1; put chat_since "$since"; elif [ "${n:-0}" -gt 0 ]; then out+="CHANGE chat ${new}"$'\n'; fi
  fi
  [ -n "$out" ] && { printf '%s' "$out"; exit 6; }
  tick=$((tick+1)); sleep "$interval"
done
echo HEARTBEAT; exit 4
