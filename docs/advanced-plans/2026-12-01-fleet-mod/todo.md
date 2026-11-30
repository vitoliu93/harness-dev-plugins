# Todo: fleet mod

## Current State  ← update this constantly; it is the resume cursor
- **Phase**: P0 — 实测三个未验证的调用
- **Status**: in_progress
- **Branch**: worktree-advanced-plan-2026-12-01-fleet-mod
- **Last done**: 立项，worktree 建好
- **Next**: 写 P0 探针 mod 并跑
- **In flight**: none
- **Next command**: n/a
- **Blockers**: none

## Phases

### P0 — 实测三个未验证的调用  [in_progress]
- [ ] 成员文件加入已在跑的会话（无环境变量）
- [ ] `$.session.append` 注入事实板，含压缩后
- [ ] `tool.call` 能否拦到脚本里嵌套的 Bash
- **Acceptance**: 三项各有 PASS/FAIL 结论和日志
- **Verify**: 探针 mod + herdr 起真实会话 → **Result**: pending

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
