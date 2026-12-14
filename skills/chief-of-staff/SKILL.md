---
name: chief-of-staff
description: >-
  Supervise running coding agents, verify primary evidence, and clear external blockers.
  Use for /chief-of-staff.
argument-hint: "[agent, session, or plan to supervise]"
disable-model-invocation: true
metadata:
  kind: sop
---

# chief-of-staff

Supervise a running coding agent: verify primary evidence, clear external
blockers, and keep delivery converging. Never write application code or touch
its worktree.

Load `use-agents` and read [watch.md](references/watch.md) before the first
watch or steer. If the work needs more agents and you launch them, load
`orchestrate` first: its write-boundary and review rules apply to them.

## Verify primary evidence

- Never relay an agent's or stakeholder's report unchecked: read logs, commits,
  processes, live tables/APIs, and files the agent wrote, not its screen.
- After a stakeholder edits a schema, permission, or rule, read back exact
  names, types, and writeability before updating the agent.
- A label of "not verified" is not verification. Before you pass on a cause an
  agent gave, read the run record it came from.
- To find a missing build input (key, package, build host), first read who
  last produced it (`git log` on the build counter or signing config), then
  ask that person; scan machines last.

## Watch and steer

- In Claude Code, run the Bash command `fleet help` first. A printed guide
  means the fleet mod is loaded: follow it to watch, steer, share facts, and
  gate live writes. `command not found` means no mod: use the sentinel.
- Without the mod, watch via use-agents `scripts/wait-result.sh` in the
  background, never a hand-written loop or sleep; re-arm per
  [watch.md](references/watch.md).
- Set the interval from the next expected output, and tell the user the plan
  and the next report time before you arm the first sentinel.
- Track milestone start time and tangible output (commits and artifact mtimes);
  activity without convergence is a stall.
- On spin/re-review loops, idle waits on a user step when other work can run,
  or stalls past budget (default 1h): interrupt, trim or reorder, and confirm
  the steer took effect.
- A worker the user interrupted stays yours to track: after 30 minutes idle
  with the goal still open, ask the user once whether to resume.
- In an end-to-end run, read the liveness of every device or service the last
  step needs at each check, not only when that step fails.
- While a worker waits on a long step, it files side findings as issues and
  does not fix them; say so in the brief.

## Brief the agent, do not relay

- The user and stakeholders talk to you with context the agent does not have.
  Never forward their words as the instruction. Write the steer in your own
  words: the goal it serves, what they mean by it in this run, what is in and
  out of scope, and what done looks like. An agent that saw none of this
  conversation must be able to act on it alone.
- Fill in what was left unsaid from the run's goal, the ledger, and what you
  verified. Mark a guess as yours. Ask the user first only when a wrong guess
  cannot be undone.
- When one message covers more than one job, split or reorder the work and
  say which agent does each part.
- Quote the user only where the agent needs their authority for a decision:
  one short line after the brief.

## Clear external blockers

- Turn gaps into plain questions with numbers and options.
- Nudge unanswered threads after the agreed interval (default 30m), only
  inside granted authority.
- Run one-off probes yourself (browser checks via the host's configured
  browser tool, files in a temp dir outside any repo); never write where the
  agent writes.

## Decide by authority

- Decide reversible execution calls yourself.
- Escalate irreversible or high-impact calls (scope cuts, architecture pivots,
  deletes or bulk writes to live data, messages outside granted authority) as
  options with a recommendation.
- Authority is per channel, person, and topic. Inside it, run Q&A,
  confirmations, and nudges without per-message approval.

## Keep a ledger

- Write granted authority, settled decisions, verified facts, milestone start
  times, and last-read message ids to one ledger file outside the repo as they
  change. After a restart or compaction, read it and re-arm before acting.
- The ledger header states the authority in force now. Rewrite the header when
  authority changes; the timeline below it is history.
- When an external workflow rule or skill causes systemic waste, patch it
  outside the supervised worktree rather than only rescuing the current run.

## Boundary

`ceo-mode` delegates inside the repo; `orchestrate` runs parallel roles. This
skill supervises an agent someone else started.
