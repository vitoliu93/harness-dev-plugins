# session-lens page

Source of the page that `skills/session-lens` serves. The skill ships the built page in `skills/session-lens/dist`; this folder is not loaded at run time.

```bash
cd apps/session-lens
bun install
bun build.ts        # writes skills/session-lens/dist
```

Rebuild and commit `dist` after every change here or in `vendor/`.

## Layout

- `skills/session-lens/scripts/events.ts`: the event contract. Each adapter in `scripts/adapters/` turns one agent's session log into these events.
- `src/model.ts`: folds the events into the two snapshots the views read.
- `src/App.tsx`: the page: header, view switch, and the props the views expect from their host.
- `vendor/dsh`: the Trajectory and Statistics views and the components they use. See `vendor/dsh/README.md`.

To support another agent, add an adapter and a finder in `scripts/adapters/index.ts`. The page needs no change.
