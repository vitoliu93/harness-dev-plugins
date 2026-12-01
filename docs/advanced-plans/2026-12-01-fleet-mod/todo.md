# Todo: fleet mod

## Current State  ← update this constantly; it is the resume cursor
- **Phase**: P3 — 技能、发布
- **Status**: done
- **Branch**: worktree-advanced-plan-2026-12-01-fleet-mod
- **Last done**: 第二轮复审 PASS；修复后活体探针 12 项全 PASS
- **Next**: 用户安装 `dev-kit-fleet` 并重启要加入的会话；之后在一次真实的长任务上观察
- **In flight**: none
- **Next command**: `HERDR_WORKSPACE_ID=<workspace> bash mods/fleet/scripts/live-probe.sh`
- **Blockers**: none

## Phases

### P0 — 实测未验证的调用  [done]
- **Result**: PASS（2026-12-01，Claude Code 2.1.332）
  - 加入：会话启动 40 秒后写成员文件，定时器下一拍加入并写回执。
  - 注入：`$.session.append({message:{type:'user',content:[{type:'text',text}]}})` 落成 `plugin_note`。空闲会话等下一条消息送达；干活中的会话在下一步工具结果后送达（实测第 2 步之后）。压缩后在 `session.compact` 的 `next(e)` 之后注入，仍在。
  - 嵌套拦截：`CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` 的会话在 REPL 脚本里跑 `$`，`tool.call` 以 `Bash` 名触发，`{deny}` 生效。不带匹配器的钩子收不到 `REPL` 本身。
  - 回合事件：mod 自己的 `$.prompt.submit` 在空闲时立即起回合；监督者在回合中时排队到回合结束，promise 到新回合开始才返回。`turn.start` / `turn.complete` 对三种来源（用户、mod、跨会话消息）都触发。
  - 热重载：改文件几秒内重载，旧定时器停掉不翻倍，模块变量清空。
  - 命令改写：`next({...e, command})` 生效，`$.plugin.root` 是 mod 目录。

### P1 — 加入、状态、唤醒、向下指令  [done]
### P2 — 事实板和拦截  [done]
- **Verify**: `claude plugin test mods/fleet` → 29 pass；`bun test tests/fleet-cli.test.ts` → 4 pass；`claude plugin validate --strict mods/fleet` → passed；`bunx tsc -p mods/fleet/tsconfig.json` → 无输出。
- **Verify**: `bash mods/fleet/scripts/live-probe.sh` → 12 项全 PASS（加入、CLI、未加载回退、拦截、steer 回执、事实板中途送达、合并唤醒、30 秒内叫醒、监督者起回合、卡住、心跳、关闭）。
- **Verify**: 真实小任务验收 — 新开一个 Sonnet 监督会话，只给它改后的 chief-of-staff 技能和一个任务。它自己跑了 `fleet help`、`fleet open acc --workers acc-wrk --ref …:main`，没有用哨兵脚本；工人提交后收到一条唤醒（回合结束 + main 变了），核实 git log 和测试后 `fleet close`。

### P3 — 技能、发布  [done]
- [x] chief-of-staff、orchestrate 技能文字
- [x] marketplace、AGENTS.md、README、版本 2.86.0、类型文件移到 `mods/types` 并刷新
- [x] `mods/mod-docs.ts` 动态索引
- [x] 独立复审第 1 轮（Opus）：FAIL，3 个阻断项 — 复合命令绕过拦截、没有 herdr 时 `open` 崩溃并留下半开的 run、带点的成员名收不到 steer。都已修并加测试。
- [x] 独立复审第 2 轮：PASS。顺带指出的三处已修：监督者的 steer 后面串接的命令照常过拦截；`enter()` 并发时共用一次加入；run 名不能是 `.` 或 `..`。
- [x] AGENTS.md 检查全过后合入 main 并推送
- **Verify**: AGENTS.md「检查」一节的全部命令 → **Result**: PASS（`bun test` 175 pass；`wait-result.selftest.sh` 23 pass；`skill_style` clean；`build_skill_atlas` exit 0；三个 `claude plugin validate --strict` passed；两个 `tsc` 无输出；`claude plugin test mods/fleet` 29 pass、`mods/jev` 9 pass）。活体探针在最终代码上 12 项全 PASS。
- Codex 载入没有重跑：两个技能只改了正文，frontmatter 没动。
- 证据范围：都是 Haiku / Sonnet 上的小任务，还没有在长时间的真实监督任务上跑过。

## 复审留下的非阻断项（未修）
- `register.ts` 里 `$` 和事件是 `any`，tsc 查不出字段名。
- 事实板变更和压缩紧挨着时，工人会收到两份相同的事实板。
- `fleet close` 后 5 秒内结束回合的工人可能重新写出状态文件；同名 run 再开时会读到旧状态。
- 发送失败的 steer 不自动重试，`fleet status` 会列出来。
- 同一个会话开第二个 run 会离开第一个，只打印一行提示。
- 热重载时如果旧模块的 `$.prompt.submit` 已排队又抛错，同一批变化可能唤醒两次（未验证）。
- 非免确认模式下，加了 shell 函数前缀的 `fleet` 命令可能匹配不上已有的 `Bash(...)` 放行规则（未验证）。
- 群监听（2.87.0，复审两轮后 PASS）留下的：
  - 监督者的定时器等信号命令跑完才往下走；读群慢时（单步上限 3.5 秒，两步合计 7 秒）steer 下发和唤醒跟着晚。
  - 唤醒提交失败回退游标时，如果刚好有一拍在两次写入之间读了游标，回退会被盖掉，那批变化不再报（概率很低，早于群监听就存在）。
  - 话题根消息在最新 50 条之外，或排在第 8 个话题之后，回复看不到（已写进 `fleet help` 和 README）。
  - 没有真实的「别人发来一条新消息」的实测：活体探针用假的 lark-cli；真实群只做了只读读取。
