#!/usr/bin/env bash
# Wait for an agent's result file. Run with run_in_background.
# usage: wait-result.sh <agent-name> <result-file> <done-marker> [timeout-sec] [progress-file] [stall-seconds]
# Herdr agents and headless agents (launch-agent.sh run dir) both work.
# exit 0 ready (marker written and agent stopped) · 2 stuck · 3 idle, or headless run exited without the marker · 4 timeout · 5 stalled
set -u
SECONDS=0

usage() { sed -n '2,5p' "$0" >&2; exit 64; }
[ $# -ge 3 ] || { echo "need at least 3 args: <agent-name> <result-file> <done-marker>" >&2; usage; }
# 最常见的用错是漏掉 agent-name，把 <file> <marker> <timeout> 直接往上怼：
# 那样 file 拿到的是标记串、marker 拿到的是超时秒数，[ -f "$file" ] 永远假，
# 脚本从头到尾没在看结果文件，只靠 idle 判定提前退出，看起来像「哨兵误退」。
case "$1$2" in
  */*) : ;;                                   # 至少有一个像路径，继续下面的逐项检查
  *) echo "neither arg looks like a path; did you forget <agent-name>?" >&2; usage ;;
esac
case "$2" in
  */*) : ;;
  *) echo "arg2 must be the result FILE path, got: $2 (did you forget <agent-name>?)" >&2; usage ;;
esac
case "$1" in
  */*) echo "arg1 must be the AGENT NAME, got a path: $1 (did you forget <agent-name>?)" >&2; usage ;;
esac

name=$1; file=$2; marker=$3; limit=${4:-3000}
progress_file=${5:-}
stall_limit=${6:-${WAIT_RESULT_STALL_LIMIT:-600}}
interval=${WAIT_RESULT_INTERVAL:-40}
min_gap=${WAIT_RESULT_MIN_GAP:-5}

get_mtime() {
  stat -f %m "$1" 2>/dev/null || stat -c %Y "$1" 2>/dev/null || python3 -c 'import os,sys;print(int(os.path.getmtime(sys.argv[1])))' "$1" 2>/dev/null
}

# 上一轮留下的同名结果文件里往往还有旧的结束标记，直接匹配会当场误退。
# 记下开工时的 mtime，只认此后被改写过的文件。
base_mtime=0
[ -f "$file" ] && base_mtime=$(get_mtime "$file")
: "${base_mtime:=0}"
fresh_window=${WAIT_RESULT_FRESH_WINDOW:-180}

settle=${WAIT_RESULT_SETTLE:-600}; marker_seen=
# A headless launch (launch-agent.sh without Herdr) leaves a run dir: status comes from its process, the screen from its log.
# An agent Herdr knows is a Herdr agent, even with an old run dir of the same name.
run_dir="${USE_AGENTS_RUN_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/use-agents}"; run_dir="${run_dir%/}/$name"
headless=; [ -f "$run_dir/pid" ] && ! herdr agent get "$name" >/dev/null 2>&1 && headless=1
agent_status() {
  if [ -n "$headless" ]; then
    # A reused pid is not this run: the waiter's command line names the run dir.
    if [ -f "$run_dir/exit" ] || ! ps -ww -o command= -p "$(cat "$run_dir/pid")" 2>/dev/null | grep -qF -- "$run_dir"; then echo done; else echo working; fi
    return
  fi
  herdr agent get "$name" 2>/dev/null | python3 -c 'import sys,json;print(json.load(sys.stdin)["result"]["agent"]["agent_status"])' 2>/dev/null
}
read_tail() {
  if [ -n "$headless" ]; then tail -n "$1" "$run_dir/err.log" "$run_dir/out.jsonl" 2>/dev/null | cut -c1-400; return; fi
  herdr agent read "$name" --lines "$1" 2>/dev/null
}

shell_idle_limit=${WAIT_RESULT_SHELL_IDLE:-600}
judge_after=${WAIT_RESULT_JUDGE_AFTER:-90}; judge_every=${WAIT_RESULT_JUDGE_EVERY:-300}; judged_at=; judge_off=
script_dir=$(cd "$(dirname "$0")" && pwd)

# 每轮最多等 interval 秒，状态一变就提前醒：working 等它停，停着等它再动。
# herdr agent wait 在已处于目标状态时立刻返回，所以只等「另一种」状态，并保留 min_gap 防空转。
tick() {
  local t0=$SECONDS until=()
  if [ -n "$headless" ]; then
    if [[ "$interval" =~ ^[0-9]+$ ]] && [ "$interval" -gt 1 ]; then
      while [ $((SECONDS-t0)) -lt "$interval" ] && [ "$(agent_status)" = working ]; do sleep 1; done
    else sleep "$interval"; fi
    return
  fi
  case "$(agent_status)" in
    working) until=(--until idle --until done --until blocked) ;;
    idle|done|blocked) until=(--until working) ;;
  esac
  if [ ${#until[@]} -gt 0 ] && [[ "$interval" =~ ^[0-9]+$ ]] && [ "$interval" -gt "$min_gap" ]; then
    herdr agent wait "$name" "${until[@]}" --timeout $((interval*1000)) >/dev/null 2>&1
    [ $((SECONDS-t0)) -lt "$min_gap" ] && sleep $((min_gap-(SECONDS-t0)))
  else
    sleep "$interval"
  fi
}
end=$((SECONDS+limit)); quiet=0; shell_quiet_since=; mtime_warned=0; stale_warned=0
while [ $SECONDS -lt $end ]; do
  tick
  if [ -f "$file" ]; then
    last_line=$(grep -v '^[[:space:]]*$' "$file" 2>/dev/null | tail -n 1 | tr -d '\r')
    trimmed_line=$(echo "$last_line" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
    # 「READY：公共层见…」这类「标记 + 冒号/空格 + 说明」也算：卡片常让 agent 在标记后补一句，
    # 只认整行相等时 曾有一次等 READY 等了一小时没触发。「DONE-1」不算 DONE（后面不是分隔符）。
    case "$trimmed_line" in
      "$marker"：*|"$marker":*|"$marker"" "*) trimmed_line=$marker ;;
    esac
    if [ "$last_line" = "$marker" ] || [ "$trimmed_line" = "$marker" ]; then
      cur_mtime=$(get_mtime "$file"); : "${cur_mtime:=0}"
      # 两种都算数：等待期间被改写过；或者刚写完没多久（agent 比哨兵先跑完的情况）。
      # 上一轮留下的结果文件通常是几十分钟前的，落不进这个窗口。
      age=$(( $(date +%s) - cur_mtime )); [ "$age" -lt 0 ] && age=0
      if [ "$cur_mtime" -gt "$base_mtime" ] || [ "$age" -le "$fresh_window" ]; then
        # 标记写完不等于 agent 停手：它常在写完报告后还在改代码或问 advisor，此时冻结基线会对不上。
        # 等它 idle/done（且没有后台 shell）再退；拿不到状态（herdr 不可用）就直接退；最多再等 settle 秒。
        st=$(agent_status); pane=$(read_tail 6)
        if [ -z "$st" ] || { [ -n "$headless" ] && [ "$st" = done ]; } || { { [ "$st" = "idle" ] || [ "$st" = "done" ]; } && ! echo "$pane" | grep -qE '[0-9]+ shells?( still running)?'; }; then
          echo "RESULT: $file has $marker"
          exit 0
        fi
        [ -z "$marker_seen" ] && { marker_seen=$SECONDS; echo "WAIT: $marker present but agent is $st; waiting for it to stop" >&2; }
        if [ $((SECONDS-marker_seen)) -ge "$settle" ]; then
          echo "RESULT: $file has $marker (WARN: agent still $st after ${settle}s)"
          exit 0
        fi
        continue
      elif [ "$stale_warned" -eq 0 ]; then
        echo "WARN: $marker already present in a file untouched since we started; treating as stale" >&2
        stale_warned=1
      fi
    fi
  fi
  if [ -n "$progress_file" ] && [ "$SECONDS" -ge "$stall_limit" ]; then
    if [ ! -f "$progress_file" ]; then
      echo "STALLED: progress file missing after ${SECONDS}s: $progress_file" >&2
      exit 5
    fi
    mtime=$(get_mtime "$progress_file")
    if [ -n "$mtime" ]; then
      now=$(date +%s)
      age=$((now - mtime))
      [ "$age" -lt 0 ] && age=0
      if [ "$age" -ge "$stall_limit" ]; then
        echo "STALLED: progress not updated for ${age}s (limit ${stall_limit}s)" >&2
        tail -n 1 "$progress_file" >&2
        exit 5
      fi
    elif [ "$mtime_warned" -eq 0 ]; then
      echo "WARN: failed to inspect mtime for $progress_file" >&2
      mtime_warned=1
    fi
  fi
  tail=$(read_tail 6)
  st=$(agent_status)
  if [ -n "$headless" ]; then
    if [ "$st" = done ]; then
      # The marker may have landed between the file check and the status check: look once more.
      [ -z "${final_look:-}" ] && { final_look=1; continue; }
      echo "EXITED without result (exit code $(cat "$run_dir/exit" 2>/dev/null || echo 'none: killed'); log in $run_dir)"
      read_tail 20; exit 3
    fi
    continue
  fi
  echo "$tail" | grep -qE "Interrupted|Do you want to proceed|\(y/n\)|API Error: Connection lost" && { echo "STUCK: prompt/permission box/connection lost"; echo "$tail"; exit 2; }
  [ "$st" = "blocked" ] && { echo "STUCK: blocked"; echo "$tail"; exit 2; }
  # idle with a background shell still running may be working (work pushed into the shell),
  # or may own a long-lived service (dev server, desktop app) and be finished. Ask the judge
  # (jev-idle.ts: Jev reads the session file) whether to wake the caller; re-ask every
  # judge_every seconds. If the judge is off, fall back to the shell_idle_limit cap.
  if { [ "$st" = "idle" ] || [ "$st" = "done" ]; }; then
    if echo "$tail" | grep -qE '[0-9]+ shells?( still running)?'; then
      quiet=0; [ -z "$shell_quiet_since" ] && shell_quiet_since=$SECONDS
      if [ "$judge_off" != 1 ] && [ $((SECONDS-shell_quiet_since)) -ge "$judge_after" ] && { [ -z "$judged_at" ] || [ $((SECONDS-judged_at)) -ge "$judge_every" ]; }; then
        judged_at=$SECONDS
        shells=$(echo "$tail" | grep -oE '[0-9]+ shells?' | head -1 | grep -oE '[0-9]+')
        if [ -n "${WAIT_RESULT_JUDGE:-}" ]; then verdict=$(eval "$WAIT_RESULT_JUDGE" 2>/dev/null)
        else verdict=$(bun "$script_dir/jev-idle.ts" --agent "$name" --shells "${shells:-1}" 2>/dev/null); fi
        case "$verdict" in
          *'"verdict":"waiting_on_itself"'*) : ;;
          *'"verdict":"finished"'*|*'"verdict":"waiting_on_person"'*)
            echo "IDLE without result (judge: $verdict)"; read_tail 20; exit 3 ;;
          *) echo "JEV off: ${verdict:-no output}; falling back to the ${shell_idle_limit}s cap" >&2; judge_off=1 ;;
        esac
      fi
      if [ "$judge_off" = 1 ] && [ $((SECONDS-shell_quiet_since)) -ge "$shell_idle_limit" ]; then
        echo "IDLE without result (background shell still running for ${shell_idle_limit}s; read the session to decide)"
        read_tail 20; exit 3
      fi
    else quiet=$((quiet+1)); shell_quiet_since=; fi
  else quiet=0; shell_quiet_since=; judged_at=; fi
  if [ $quiet -ge 3 ]; then
    echo "IDLE without result"
    # 最常见的原因是写错了路径（多套一层目录之类）：在附近找同名文件给个提示。
    find "$(dirname "$file")" -maxdepth 3 -name "$(basename "$file")" -newermt "@$base_mtime" 2>/dev/null | grep -vxF "$file" | sed 's/^/HINT: same-name file at /'
    read_tail 20; exit 3
  fi
done
echo TIMEOUT; exit 4
