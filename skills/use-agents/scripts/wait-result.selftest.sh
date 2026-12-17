#!/usr/bin/env bash
# Self-test for wait-result.sh covering all completion, stall, and fallback branches.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WAIT_SCRIPT="$SCRIPT_DIR/wait-result.sh"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

export HERDR_STUB_DIR="$TMP_DIR"
echo "running" > "$TMP_DIR/agent_status"
echo "working on task..." > "$TMP_DIR/pane_text"

# Configurable fake herdr stub driven by files in HERDR_STUB_DIR
mkdir -p "$TMP_DIR/bin"
cat << 'EOF' > "$TMP_DIR/bin/herdr"
#!/usr/bin/env bash
status_file="$HERDR_STUB_DIR/agent_status"
pane_file="$HERDR_STUB_DIR/pane_text"
st=$(cat "$status_file" 2>/dev/null || echo "running")
pt=$(cat "$pane_file" 2>/dev/null || echo "working on task...")
case "${1:-}" in
  agent)
    case "${2:-}" in
      get)
        grep -qxF -- "${3:-}" "$HERDR_STUB_DIR/unknown" 2>/dev/null && exit 1
        echo "{\"result\":{\"agent\":{\"agent_status\":\"$st\"}}}"
        ;;
      read)
        echo "$pt"
        ;;
      wait)
        echo "${*:3}" >> "$HERDR_STUB_DIR/wait_args"
        ;;
      *)
        exit 0
        ;;
    esac
    ;;
  *)
    exit 0
    ;;
esac
EOF
chmod +x "$TMP_DIR/bin/herdr"
export PATH="$TMP_DIR/bin:$PATH"
export WAIT_RESULT_INTERVAL=0.05
export USE_AGENTS_RUN_DIR="$TMP_DIR/runs"

# Ready cases need a stopped agent: wait-result only exits 0 once the agent is idle/done.
ready_stub() { echo "done" > "$TMP_DIR/agent_status"; echo "finished" > "$TMP_DIR/pane_text"; }

reset_stub() {
  echo "running" > "$TMP_DIR/agent_status"
  echo "working on task..." > "$TMP_DIR/pane_text"
}

run_wait() {
  set +e
  WAIT_OUT=$("$WAIT_SCRIPT" "$@" 2>&1)
  WAIT_RC=$?
  set -e
}

passed_count=0

assert_rc() {
  local expected=$1 msg=$2
  if [ "$WAIT_RC" -ne "$expected" ]; then
    echo "FAIL: $msg (expected $expected, got $WAIT_RC; output: $WAIT_OUT)" >&2
    exit 1
  fi
  passed_count=$((passed_count + 1))
  echo "PASS: $msg (exit $WAIT_RC)"
}

# --- 1. Missing progress file -> 5 (stderr notes missing file and actual elapsed) ---
reset_stub
run_wait agent-1 "$TMP_DIR/nonexistent-res.md" DONE 5 "$TMP_DIR/nonexistent-prog.txt" 1
assert_rc 5 "1. Missing progress file after stall_limit -> 5"
if ! echo "$WAIT_OUT" | grep -q "STALLED: progress file missing"; then
  echo "FAIL: stderr should report missing progress file, got: $WAIT_OUT" >&2
  exit 1
fi

# --- 2. Grace period: missing progress file within stall_limit does NOT report 5 ---
reset_stub
run_wait agent-2 "$TMP_DIR/nonexistent-res.md" DONE 1 "$TMP_DIR/nonexistent-prog.txt" 3
assert_rc 4 "2. Missing progress file inside grace period -> timeout 4 (never 5)"

# --- 3. Expired progress file -> 5 (stderr includes last line of progress file) ---
reset_stub
PROG_3="$TMP_DIR/prog3.txt"
printf "step 1: fetch\nstep 2: processing items\n" > "$PROG_3"
touch -t 202001010000 "$PROG_3"
run_wait agent-3 "$TMP_DIR/nonexistent-res.md" DONE 5 "$PROG_3" 1
assert_rc 5 "3. Expired progress file -> 5"
if ! echo "$WAIT_OUT" | grep -q "step 2: processing items"; then
  echo "FAIL: stderr should contain last line of progress file, got: $WAIT_OUT" >&2
  exit 1
fi


# --- 4. Legacy 4-argument call (no progress file given) ---
# 4a: marker ready on last line -> 0
ready_stub
printf "header\nDONE\n" > "$TMP_DIR/res4a.md"
run_wait agent-4a "$TMP_DIR/res4a.md" DONE 2
assert_rc 0 "4a. Legacy 4-arg call with marker -> 0"

# 4b: no marker -> times out 4, never 5
reset_stub
printf "header\nworking\n" > "$TMP_DIR/res4b.md"
run_wait agent-4b "$TMP_DIR/res4b.md" DONE 1
assert_rc 4 "4b. Legacy 4-arg call without marker -> timeout 4 (never 5)"

# --- 5. Legacy 3-argument call (default timeout) ---
ready_stub
printf "DONE\n" > "$TMP_DIR/res5.md"
run_wait agent-5 "$TMP_DIR/res5.md" DONE
assert_rc 0 "5. Legacy 3-arg call -> 0"

# --- 6. Actively updated progress file does NOT stall -> normal timeout 4 ---
reset_stub
PROG_6="$TMP_DIR/prog6.txt"
printf "alive\n" > "$PROG_6"
(
  for _ in $(seq 1 15); do
    touch "$PROG_6"
    sleep 0.2
  done
) &
toucher_pid=$!
run_wait agent-6 "$TMP_DIR/nonexistent-res.md" DONE 3 "$PROG_6" 2
kill "$toucher_pid" 2>/dev/null || true
wait "$toucher_pid" 2>/dev/null || true
assert_rc 4 "6. Actively updated progress file does not stall -> timeout 4"

# --- 7. Result file never created -> times out 4 ---
reset_stub
run_wait agent-7 "$TMP_DIR/never-created-res.md" DONE 1
assert_rc 4 "7. Missing result file -> timeout 4"

# --- 8. Marker format & line position checks ---
# 8a: marker only in the middle -> not complete (timeout 4)
reset_stub
printf "DONE\nstill running\n" > "$TMP_DIR/res8a.md"
run_wait agent-8a "$TMP_DIR/res8a.md" DONE 1
assert_rc 4 "8a. Marker in middle only -> timeout 4"

# 8b: marker as substring in last line -> not complete (timeout 4)
printf "work finished\nALL DONE now\n" > "$TMP_DIR/res8b.md"
run_wait agent-8b "$TMP_DIR/res8b.md" DONE 1
assert_rc 4 "8b. Marker as substring of last line -> timeout 4"

# 8c: marker with trailing whitespace & trailing blank lines -> complete (0)
ready_stub
printf "work\nDONE   \n\n   \n" > "$TMP_DIR/res8c.md"
run_wait agent-8c "$TMP_DIR/res8c.md" DONE 2
assert_rc 0 "8c. Marker with trailing whitespace and blank lines -> 0"

# 8d: marker with CRLF line endings -> complete (0)
printf "work\r\nDONE\r\n" > "$TMP_DIR/res8d.md"
run_wait agent-8d "$TMP_DIR/res8d.md" DONE 2
assert_rc 0 "8d. Marker with CRLF -> 0"

# --- 9. Result ready beats stale progress file -> 0 ---
ready_stub
printf "log\nDONE\n" > "$TMP_DIR/res9.md"
PROG_9="$TMP_DIR/prog9.txt"
printf "old progress\n" > "$PROG_9"
touch -t 202001010000 "$PROG_9"
run_wait agent-9 "$TMP_DIR/res9.md" DONE 2 "$PROG_9" 0
assert_rc 0 "9. Result ready beats stale progress file -> 0"

# --- 10. Empty result file does not crash grep -> times out 4 ---
reset_stub
: > "$TMP_DIR/res10.md"
run_wait agent-10 "$TMP_DIR/res10.md" DONE 1
assert_rc 4 "10. Empty result file -> timeout 4"

# --- 11. Existing herdr status branches ---
# 11a: stuck on permission prompt -> exit 2
reset_stub
echo "Do you want to proceed? (y/n)" > "$TMP_DIR/pane_text"
run_wait agent-11a "$TMP_DIR/res10.md" DONE 3
assert_rc 2 "11a. Stuck on permission prompt -> 2"

# 11b: blocked status -> exit 2
reset_stub
echo "blocked" > "$TMP_DIR/agent_status"
run_wait agent-11b "$TMP_DIR/res10.md" DONE 3
assert_rc 2 "11b. Blocked agent status -> 2"

# 11c: idle status without background shells -> exit 3 after quiet threshold
reset_stub
echo "idle" > "$TMP_DIR/agent_status"
echo "no shells running" > "$TMP_DIR/pane_text"
run_wait agent-11c "$TMP_DIR/res10.md" DONE 3
assert_rc 3 "11c. Idle without background shells -> 3"

# 11d: idle status with background shells running -> does not exit 3, times out 4
reset_stub
echo "idle" > "$TMP_DIR/agent_status"
echo "1 shell still running" > "$TMP_DIR/pane_text"
run_wait agent-11d "$TMP_DIR/res10.md" DONE 1
assert_rc 4 "11d. Idle with running background shell -> not 3, timeout 4"

# 11e: idle with a background shell, judge says finished -> exit 3
reset_stub; echo "idle" > "$TMP_DIR/agent_status"; echo "1 shell" > "$TMP_DIR/pane_text"
WAIT_RESULT_JUDGE_AFTER=0 WAIT_RESULT_JUDGE='echo {\"verdict\":\"finished\"}' run_wait agent-11e "$TMP_DIR/res11e.md" DONE 2
assert_rc 3 "11e. Idle with shell, judge finished -> 3"

# 11f: judge says waiting_on_itself -> keeps waiting, timeout 4
reset_stub; echo "idle" > "$TMP_DIR/agent_status"; echo "1 shell" > "$TMP_DIR/pane_text"
WAIT_RESULT_JUDGE_AFTER=0 WAIT_RESULT_JUDGE='echo {\"verdict\":\"waiting_on_itself\"}' run_wait agent-11f "$TMP_DIR/res11f.md" DONE 1
assert_rc 4 "11f. Idle with shell, judge waiting_on_itself -> not 3, timeout 4"

# 11g: judge off -> falls back to the shell-idle cap
reset_stub; echo "idle" > "$TMP_DIR/agent_status"; echo "1 shell" > "$TMP_DIR/pane_text"
WAIT_RESULT_JUDGE_AFTER=0 WAIT_RESULT_SHELL_IDLE=0 WAIT_RESULT_JUDGE='echo JEV off: test' run_wait agent-11g "$TMP_DIR/res11g.md" DONE 2
assert_rc 3 "11g. Idle with shell, judge off -> cap fallback 3"

# --- 12. Marker written while agent still working ---
# 12a: never stops -> exits 0 with WARN only after settle
reset_stub
printf "report\nDONE\n" > "$TMP_DIR/res12.md"
WAIT_RESULT_SETTLE=0 run_wait agent-12a "$TMP_DIR/res12.md" DONE 3
assert_rc 0 "12a. Marker + agent still working -> 0 after settle"
echo "$WAIT_OUT" | grep -q "WARN: agent still running" || { echo "FAIL: 12a should warn agent still running, got: $WAIT_OUT" >&2; exit 1; }
# 12b: stops partway -> plain RESULT before settle
reset_stub
( sleep 0.4; echo "done" > "$TMP_DIR/agent_status" ) &
flip_pid=$!
WAIT_RESULT_SETTLE=30 run_wait agent-12b "$TMP_DIR/res12.md" DONE 5
wait "$flip_pid" 2>/dev/null || true
assert_rc 0 "12b. Marker + agent stops later -> 0"
echo "$WAIT_OUT" | grep -q "WARN" && { echo "FAIL: 12b should not warn, got: $WAIT_OUT" >&2; exit 1; }

# --- 13. Whole-second interval waits on the other state instead of sleeping ---
reset_stub; echo "working" > "$TMP_DIR/agent_status"; rm -f "$TMP_DIR/wait_args"
WAIT_RESULT_INTERVAL=2 WAIT_RESULT_MIN_GAP=0 run_wait agent-13a "$TMP_DIR/res13a.md" DONE 1
assert_rc 4 "13a. Working agent with whole-second interval -> timeout 4"
[ "$(head -1 "$TMP_DIR/wait_args")" = "agent-13a --until idle --until done --until blocked --timeout 2000" ] || { echo "FAIL: 13a wait args: $(head -1 "$TMP_DIR/wait_args")" >&2; exit 1; }
ready_stub; rm -f "$TMP_DIR/wait_args"
printf "report\nDONE\n" > "$TMP_DIR/res13b.md"
WAIT_RESULT_INTERVAL=2 WAIT_RESULT_MIN_GAP=0 run_wait agent-13b "$TMP_DIR/res13b.md" DONE 5
assert_rc 0 "13b. Stopped agent with whole-second interval -> 0"
[ "$(head -1 "$TMP_DIR/wait_args")" = "agent-13b --until working --timeout 2000" ] || { echo "FAIL: 13b wait args: $(head -1 "$TMP_DIR/wait_args")" >&2; exit 1; }

# --- 14. Headless agents (launch-agent.sh run dir): status from the process, not Herdr ---
# The herdr stub says "running" for names it knows; headless names are listed as unknown to it.
# A stand-in waiter: its command line names the run dir, as the real one does (`; :` keeps bash from exec-ing sleep).
headless_run() { local d="$USE_AGENTS_RUN_DIR/$1"; rm -rf "$d"; mkdir -p "$d"; echo "log line" > "$d/out.jsonl"; : > "$d/err.log"; echo "$1" >> "$TMP_DIR/unknown"; echo "$d"; }
waiter() { bash -c 'sleep 30; :' "$1" & echo $! > "$1/pid"; }
reset_stub
d=$(headless_run agent-14a); waiter "$d"; wpid=$(cat "$d/pid")
printf "report\nDONE\n" > "$TMP_DIR/res14a.md"
( sleep 1; kill "$wpid"; echo 0 > "$d/exit" ) &
t0=$SECONDS
WAIT_RESULT_SETTLE=30 run_wait agent-14a "$TMP_DIR/res14a.md" DONE 10
assert_rc 0 "14a. Headless: marker written, waits for the process to end -> 0"
echo "$WAIT_OUT" | grep -q "WAIT: DONE present but agent is working" || { echo "FAIL: 14a should wait for the running process, got: $WAIT_OUT" >&2; exit 1; }
echo "$WAIT_OUT" | grep -q "WARN" && { echo "FAIL: 14a should not warn, got: $WAIT_OUT" >&2; exit 1; }

d=$(headless_run agent-14b); waiter "$d"; kill "$(cat "$d/pid")"; echo 1 > "$d/exit"
run_wait agent-14b "$TMP_DIR/no-res14b.md" DONE 10
assert_rc 3 "14b. Headless: process exited without the marker -> 3 at once"
echo "$WAIT_OUT" | grep -q "EXITED without result (exit code 1" || { echo "FAIL: 14b should say EXITED with code 1, got: $WAIT_OUT" >&2; exit 1; }

d=$(headless_run agent-14c); waiter "$d"; wpid=$(cat "$d/pid")
run_wait agent-14c "$TMP_DIR/no-res14c.md" DONE 1
kill "$wpid" 2>/dev/null || true
assert_rc 4 "14c. Headless: process still running at the limit -> timeout 4"

d=$(headless_run agent-14d); waiter "$d"; wpid=$(cat "$d/pid")
( sleep 1.2; kill "$wpid" ) &
t0=$SECONDS
WAIT_RESULT_INTERVAL=20 run_wait agent-14d "$TMP_DIR/no-res14d.md" DONE 60
assert_rc 3 "14d. Headless: killed process with whole-second interval wakes early -> 3"
[ $((SECONDS-t0)) -lt 10 ] || { echo "FAIL: 14d took $((SECONDS-t0))s, should wake within seconds" >&2; exit 1; }
echo "$WAIT_OUT" | grep -q "none: killed" || { echo "FAIL: 14d should report a killed process, got: $WAIT_OUT" >&2; exit 1; }

# 14e: a pid reused by another process is not this run.
d=$(headless_run agent-14e); sleep 30 & echo $! > "$d/pid"; other=$!
run_wait agent-14e "$TMP_DIR/no-res14e.md" DONE 10
kill "$other" 2>/dev/null || true
assert_rc 3 "14e. Headless: pid now runs another program -> treated as ended, 3"

# 14g: a finished run with "2 shells" in its log is not held for the settle time.
d=$(headless_run agent-14g); echo 999999 > "$d/pid"; echo 0 > "$d/exit"; echo '{"text":"2 shells still running"}' > "$d/out.jsonl"
printf "report\nDONE\n" > "$TMP_DIR/res14g.md"
t0=$SECONDS
WAIT_RESULT_SETTLE=30 run_wait agent-14g "$TMP_DIR/res14g.md" DONE 60
assert_rc 0 "14g. Headless: finished run, shells text in the log -> 0 at once"
[ $((SECONDS-t0)) -lt 10 ] || { echo "FAIL: 14g waited $((SECONDS-t0))s" >&2; exit 1; }

# 14h: the run ended before the sentinel saw the marker: one more look finds it.
d=$(headless_run agent-14h); echo 999999 > "$d/pid"; echo 0 > "$d/exit"; rm -f "$TMP_DIR/res14h.md"
( sleep 0.5; printf "report\nDONE\n" > "$TMP_DIR/res14h.md" ) &
WAIT_RESULT_INTERVAL=0.4 run_wait agent-14h "$TMP_DIR/res14h.md" DONE 10
assert_rc 0 "14h. Headless: marker lands after the process ended -> 0, not 3"

# 14f: an old run dir does not take over a Herdr agent of the same name.
reset_stub
d="$USE_AGENTS_RUN_DIR/agent-14f"; mkdir -p "$d"; echo 999999 > "$d/pid"; echo 0 > "$d/exit"
run_wait agent-14f "$TMP_DIR/no-res14f.md" DONE 1
assert_rc 4 "14f. Herdr agent with an old run dir of the same name -> Herdr logic, timeout 4"
echo "$WAIT_OUT" | grep -q "EXITED" && { echo "FAIL: 14f used the old run dir, got: $WAIT_OUT" >&2; exit 1; }

echo "ALL $passed_count TESTS PASSED"
