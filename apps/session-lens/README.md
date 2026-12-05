# session-lens page

Source of the page that `skills/session-lens` serves. The built page is not in the repository. `skills/session-lens/scripts/serve.ts` builds it into `skills/session-lens/dist` on first use and again when anything here changes.

```bash
cd apps/session-lens
bun install
bun build.ts        # writes skills/session-lens/dist
```

Run these by hand only when the automatic build fails, for example in a sandbox without network access.

## Layout

- `skills/session-lens/scripts/events.ts`: the event contract. Each adapter in `scripts/adapters/` turns one agent's session log into these events.
- `src/model.ts`: folds the events into the two snapshots the views read.
- `src/App.tsx`: the page: header, view switch, and the props the views expect from their host.
- `vendor/dsh`: the Trajectory and Statistics views and the components they use. `bun sync.ts` updates them from upstream. See `vendor/dsh/README.md`.

To support another agent, add an adapter and a finder in `scripts/adapters/index.ts`. The page needs no change.
