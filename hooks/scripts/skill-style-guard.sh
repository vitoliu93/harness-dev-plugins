#!/bin/bash
# PreToolUse skill-style-guard: deny a `git commit` in the dev-kit repo while
# skills/ has changes and scripts/skill-style.ts reports a finding.
# Anything unparseable, another repo, no bun, no linter → allow (fail-open).
set -uo pipefail

input=$(cat)

command=$(jq -r '.tool_input.command // empty' <<<"$input") || exit 0
[[ "$command" == *"git commit"* ]] || exit 0

cwd=$(jq -r '.cwd // empty' <<<"$input")
[ -n "$cwd" ] || exit 0

# The commit runs where the command points: `git -C <dir> commit` or a leading `cd <dir> &&`.
target=""
if [[ "$command" =~ git[[:space:]]+-C[[:space:]]+(\"[^\"]+\"|\'[^\']+\'|[^[:space:]]+)[[:space:]]+commit ]]; then
  target="${BASH_REMATCH[1]}"
elif [[ "$command" =~ ^[[:space:]]*cd[[:space:]]+(\"[^\"]+\"|\'[^\']+\'|[^[:space:];&|]+)[[:space:]]*(\&\&|;) ]]; then
  target="${BASH_REMATCH[1]}"
fi
if [ -n "$target" ]; then
  target="${target#[\"\']}"; target="${target%[\"\']}"
  case "$target" in "~"*) target="$HOME${target#\~}" ;; /*) ;; *) target="$cwd/$target" ;; esac
  cwd="$target"
fi

root=$(git -C "$cwd" rev-parse --show-toplevel 2>/dev/null) || exit 0
[ "$(jq -r '.name // empty' "$root/.claude-plugin/plugin.json" 2>/dev/null)" = "dev-kit" ] || exit 0

git -C "$root" status --porcelain --untracked-files=all 2>/dev/null \
  | grep -qE '[[:space:]]skills/' || exit 0

lint="$root/scripts/skill-style.ts"
[ -f "$lint" ] && command -v bun >/dev/null 2>&1 || exit 0

findings=$(bun "$lint" --workspace-root "$root/skills" --fail-on-issues 2>&1)
[ $? -eq 1 ] || exit 0

jq -n --arg r "本次 commit 改了 skills/，风格检查没过（约定见 docs/skill-style.md）：
$(head -20 <<<"$findings")
修好后运行 bun $lint --workspace-root $root/skills --fail-on-issues 确认。本次 deny 已终止整条命令链，commit 和 push 要分别重跑。" \
  '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$r}}'
exit 0
