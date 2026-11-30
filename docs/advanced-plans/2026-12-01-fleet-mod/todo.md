# Todo: fleet mod

## Current State  ← update this constantly; it is the resume cursor
- **Phase**: P1 — 加入、状态、唤醒、向下指令
- **Status**: in_progress
- **Branch**: worktree-advanced-plan-2026-12-01-fleet-mod
- **Last done**: P0 三项实测全过
- **Next**: 写 `mods/fleet/hooks/core.ts` 和单测
- **In flight**: none
- **Next command**: n/a
- **Blockers**: none

## Phases

### P0 — 实测三个未验证的调用  [done]
- [x] 成员文件加入已在跑的会话（无环境变量）
- [x] `$.session.append` 注入事实板，含压缩后
- [x] `tool.call` 能否拦到脚本里嵌套的 Bash
- **Acceptance**: 三项各有 PASS/FAIL 结论和日志
- **Verify**: 探针 mod + herdr 起真实会话 → **Result**: PASS（2026-12-01，Claude Code 2.1.332）
  - 加入：会话启动 40 秒后写成员文件，5 秒定时器下一拍加入并写回执。
  - 注入：`$.session.append({message:{type:'user',content:[{type:'text',text}]}})` 落成 `plugin_note`，随下一条用户消息送达（`sentAs: beside`）。加入、变更、压缩后三次，模型都答出最新事实。会话空闲时注入的内容要等下一个回合才送达。
  - 压缩：`session.compact` 里 `await next(e)` 之后注入，压缩后仍在。变更和压缩相邻时会送两份相同内容，正式实现要去重。
  - 嵌套拦截：`CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` 的 Fable 会话在 REPL 脚本里跑 `$`，`tool.call` 以 `Bash` 名触发（`tool_use_id` 以 `repl_` 开头），`{deny}` 生效，脚本拿到 `exitCode 1` 和理由。不带匹配器的 hook 收不到 `REPL` 本身。

### P1 — 加入、状态、唤醒、向下指令  [todo]
- [ ] `hooks/core.ts` + 单测
- [ ] `hooks/register.ts`
- [ ] `scripts/fleet.ts`（open / add / close）
- **Acceptance**: 双会话探针里加入、唤醒合并、指令回执都 PASS
- **Verify**: `bun test mods/fleet`、`claude plugin validate --strict mods/fleet`、`bunx tsc -p mods/fleet/tsconfig.json`、`scripts/live-probe.sh` → **Result**: pending

### P2 — 事实板和拦截  [todo]
- [ ] 事实板注入三个时点
- [ ] `gate` 规则解析和执行
- **Acceptance**: 探针里板变更后工人答得出新事实；命中规则的命令被拒
- **Verify**: 同 P1 → **Result**: pending

### P3 — 技能、发布  [todo]
- [ ] chief-of-staff、orchestrate 技能文字
- [ ] marketplace、AGENTS.md、版本位置、jev 类型刷新
- [ ] 独立复审（Opus）
- **Acceptance**: AGENTS.md 检查全过；复审 PASS
- **Verify**: AGENTS.md「检查」一节的全部命令 → **Result**: pending
