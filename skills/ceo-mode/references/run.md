# Run mechanics

Execution mechanics for loading teams, authoring cards, launching agents, sentinels, and progress logging.

- Load `orchestrate`, pick the team that fits the scene, then load `use-agents`
  for routes and launch.
- Use `orchestrate`'s default Herdr transport unless the user chooses another
  transport.
- When the task requires reading the source first, dispatch one read-only
  researcher that writes no repository files and reports to a path outside that
  repository; open the work item as soon as the task is known, obtain the issue
  id before starting other roles, and backfill the findings.
- The programmer commits to its own branch as each card finishes, with the
  issue id, and keeps going. An assistant closes the external items.
- Send a researcher for facts before choosing an approach. A plan item that
  fails review twice has a fact gap, not a wording gap: stop redrafting and send
  one narrow fact card (which processes and versions coexist, who shares the store).
- Write the card with Write; the first prompt is the full task pointing at that
  file — never a fragment, never mixed into a publish/install/commit Bash call.
- Launch with the carrier's default interactive mode; do not pass a `--mode`
  flag to an interactive Herdr launch.
- Wait through a background sentinel that watches for the result file; never
  sleep or poll in the main turn. Read that file, not the terminal scrollback.
  The sentinel is `use-agents/scripts/wait-result.sh`, not a hand-written
  file-only loop: only it exits when the agent goes idle without the file, which
  is how a report written to the wrong path shows up in minutes instead of an hour.
- After a restart or context compaction, background sentinels are gone. Before
  anything else, run `herdr agent list` (headless: list the run directories) and
  re-arm one sentinel per agent still owing a result.
- A job expected to run over 10 minutes must append one line per batch to a
  progress file (`N/M, elapsed, ETA, failures`); the sentinel watches that file's
  mtime through `wait-result.sh`'s progress-file parameter and wakes you only
  when it goes quiet past a threshold. No extra reporter agent, no timed
  check-ins.
