# Goal: fleet mod — 监督和编排的运行时

**Created**: 2026-12-01  **Tier**: light

## Intent
幕僚长监督多个 agent 时反应慢（中位 4.5 分钟）、靠读屏幕猜状态、写线上没有硬性拦截。新建一个 Claude mod `mods/fleet` 接管监督和编排的运行时。技能只留判断规则。幕僚长的自主性不变。

## 参考真源 (reference source)
- `docs/refs/fleet-mod/probe-register.ts`：2026-11-30 在 Claude Code 2.1.332 上实测通过的调用写法。
- `docs/refs/fleet-mod/watch-change.sh`：实测通过的变化监听逻辑（游标、推送、状态、群消息）。
- 判定方式：`mods/fleet/scripts/live-probe.sh` 起两个真实会话跑一遍，逐项打印 PASS/FAIL。

## Done means
- 已在跑的会话通过成员文件加入，20 秒内写回执。mod 没加载时脚本明说，并指回 `wait-result.sh` 和 `herdr agent prompt`。
- 工人回合结束、主分支推送、群消息，幕僚长 30 秒内被一条 prompt 叫醒；同一批变化合并成一条。
- 15 分钟没有信号时叫醒一次；工人 10 分钟没动静时报「可能卡住」。
- 幕僚长写一个指令文件，工人在回合中途收到，状态文件里有回执。
- 事实板在工人加入、内容变更、压缩后都注入工人。
- 命中拦截规则的 Bash 被拒，理由到模型。mod 自身出错时一律放行。
- 不在任务里的会话：没有新增上下文，行为不变。
- `AGENTS.md` 的检查全过，加上 `mods/fleet` 的 validate、tsc、测试；独立复审 PASS；活体探针全过。
- chief-of-staff 和 orchestrate 的技能文字改完。

## Explicitly out of scope
- 自主压缩（用户 2026-12-01 否决）。
- sqlite、面板界面、非 Claude 的 agent。
- 用户免测的三种情况：有风险的下行指令、20 万 token 以上的 Fable 会话、非免确认模式。
- 改动或删除 `wait-result.sh`。
- 限制幕僚长的自主范围。

## Scope changes (append-only)
- 2026-12-01 用户追加：本地文档加一份 Claude mod 文档的索引，方便开发，不能是静态抄录。做成 `mods/mod-docs.ts`（运行时定位并检索本机当前版本的文档）。
- 2026-12-01 用户确认：做完没有问题就提交并推送。
- 2026-12-01 实现后的更正：「30 秒内叫醒」只对工人回合结束成立（定时器 5 秒 + 合并窗口 20 秒）。git ref 最坏约 40 秒，默认间隔的 `--probe` 最坏约 55 秒。群消息没有内建，由监督者用 `--probe` 接。没有沿用 `jev-idle.ts`，原因见 spec.md。
- 2026-12-01 用户改：卡住阈值默认 3 分钟（原 10 分钟）。一条跑过 3 分钟的命令会报一次「可能卡住」，消息里带着在跑的命令。
- 2026-12-01 用户要求内建群监听：`fleet open --chat <群 id>`。别人发的新消息最坏约 40 秒叫醒监督者；本人身份发的不叫醒。
- 2026-12-01 用户要求安装并做端到端测试：已装 `dev-kit-fleet`。端到端发现监督者自己关闭任务后状态文件被写回，2.87.1 修掉。
