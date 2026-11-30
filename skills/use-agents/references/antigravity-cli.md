# Antigravity CLI carrier

Antigravity CLI runs as `agy`. Its Herdr kind is `agy`, not `gemini`.

## Check the route

Run `command -v agy` and `agy models`. Match the complete model ID in the
first column. Stop if the account does not list it; interactive startup can
fall back to another model. Keep the effort suffix in the model ID. Do not
pass a separate `--effort` unless the caller requests an override.

In the local [agent config](agent-config.md), use `channel: antigravity`,
`cli: agy`, `kind: agy`, and route ID `antigravity:<model>` for each alias:

| Alias | Model ID | Choose it for |
|---|---|---|
| `neon` | `gemini-4-neon-high` | Daily coding, debugging, and refactoring |
| `carbon` | `gemini-4-carbon-high` | Deep reasoning across long tasks |
| `hydrogen` | `gemini-4-hydrogen-medium` | Fast execution of well-defined edits |

Availability depends on the signed-in plan. Check the
[model list](https://antigravity.google/docs/models) and the account's shared
Gemini quota before starting more than one long run.

## Start

Use the [Herdr launcher](herdr.md) by default. Pass kind `agy` and native
flags `--model "$model"` after `--`. Do not include the binary or `-p`.
On first use in a folder, `agy` can block on workspace trust. Read the
existing pane. Confirm only for a folder the caller has authorized you to
trust. After confirmation, send the prompt to the same agent without opening
a new tab.

When the caller selects headless mode:

```bash
agy --model "$model" --output-format stream-json --print-timeout 5m -p "$prompt"
```

For a task that can write, use an isolated worktree and scope any needed
permission to the intended file or directory. Use session-only `--settings`
with a `permissions.allow` rule such as `write_file(<absolute-result-path>)`.
Do not disable permission checks. A denied write can still return exit 0;
require the result file or sentinel and check the final event for denied actions.
