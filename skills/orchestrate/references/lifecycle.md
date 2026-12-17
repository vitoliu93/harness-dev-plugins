# Orchestration lifecycle

## 1. Prepare

1. State the final result and integrated check.
2. Pick the fewest roles.
3. Write role cards and dependency order.
4. Load `use-agents`; read routes and quota state.
5. Before a card relies on a state (a todo still reproduces, a failure can be
   produced, a deployed response shape), a read-only preflight proves it. An
   unreachable state comes back as NEED-DECISION, not as a long wait or a fix.

## 2. Start

- Create one Herdr tab per role instance. Without Herdr, each role runs
  headless (use-agents `headless.md`) and has a run directory, not a tab.
- Use `--no-focus` so the user's tab stays in place.
- Name agents `<run>-<role>` with a short unique run prefix.
- Record the returned agent name, tab ID, pane ID, and route ID.
- Keep all created tabs open until the full run finishes.

## 3. Pass work

- Start roles with no dependencies together.
- When a dependency finishes, the host checks its output and passes the exact
  artifact to the next role.
- Agents do not talk to each other directly.
- `wait-result.sh` sees a stuck or dead agent; a hand-written loop waits blind.
  Resend a prompt only when the agent's status shows it was not received, never
  because the pane looks quiet.
- Once a sentinel watches a role's result file, do not poll that role by hand;
  the sentinel wakes the host. Hand-poll at most once when the host's own line is idle.
- Send one clear correction list when a role misses its card. Repeated failure
  means choose another route or take the work back.

## 4. Handle quota

1. Save the route's reset message through `use-agents`.
2. Keep its tab and usable partial output.
3. Choose another available `normal` route for the same alias or role.
4. Use `fallback` only when normal routes are unavailable.
5. Wait for reset only when the user chooses to wait.
6. The host's own quota under a fifth: before the wall, give each running role
   its next card and write agent, card, frozen commit and marker to the run log.
   Roles keep working while the host is out; recovery is one read.

## 5. Accept and close

1. Run every role's completion checks.
2. Run the final integrated check.
   A package that a sibling repo pins: build that repo against the packed
   artifact before publishing, and push its version bump in the same batch.
3. Close only recorded tabs after all checks pass.
4. On cancellation or an unresolved block, leave tabs open and report IDs.
