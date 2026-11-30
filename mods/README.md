# mods

Claude Code Mods (function hooks). Each folder is its own plugin in the
`vito-agents` marketplace. Codex ignores this directory.

| Folder | Plugin | What |
|---|---|---|
| `jev/` | `dev-kit-jev` | Asks Jev which installed skills fit each prompt |
| `fleet/` | `dev-kit-fleet` | Runtime for supervising and orchestrating agents |
| `types/` | — | Engine types both Mods compile against |

## API docs

The Mod API is early access and changes between builds, so this repo keeps no
copy of its docs. `mod-docs.ts` finds what the installed build wrote on this
machine and searches it:

```bash
bun mods/mod-docs.ts                  # where the guide, examples and types are; is mods/types current
bun mods/mod-docs.ts 'tool.call'      # an event: its doc comment, and where the guide names it
bun mods/mod-docs.ts '$.session.send' SessionUsage   # a $ method, a type
bun mods/mod-docs.ts --sync           # refresh mods/types/claude-code.d.ts after an upgrade
```

Before you rely on a call the docs describe, prove it in a live session: the
docs say what should happen, `fleet/scripts/live-probe.sh` shows the pattern for
checking that it does.

## Loop

```bash
claude plugin validate --strict mods/<mod>     # what the module hooks and calls; what the engine would refuse
bunx tsc -p mods/<mod>/tsconfig.json
claude plugin test mods/<mod>                  # *.test.ts against the engine, with a mocked clock and file system
claude --plugin-dir mods/<mod>                 # load it for one session; edits hot-reload
```

A hot reload restarts the module: its variables start over, its timers are
replaced. Keep anything that must not repeat in a file or in `$.store`.
