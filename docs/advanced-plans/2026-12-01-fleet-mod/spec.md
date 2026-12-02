# Spec: fleet mod

## Approach
文件是接口，mod 是守护进程。模型只读写一个运行目录里的文件；mod 在每个成员会话的进程里盯着目录干活，不耗 token，不给模型加工具定义。

运行目录是 `${FLEET_DIR:-${CCOBS_DIR:-$HOME/.claude/observability}/fleet}`。每个文件只有一个写入方：

| 内容 | 位置 | 谁写 |
|---|---|---|
| 成员身份 | `members/<会话id>.json` → `{run, role, name, nonce}` | `scripts/fleet.ts` |
| 任务配置 | `runs/<run>/run.json`（监督者、间隔、信号） | `scripts/fleet.ts` |
| 状态和回执 | `runs/<run>/status/<会话id>.json` | 该会话的 mod |
| 监督者已被告知到哪 | `runs/<run>/cursor.json` | 监督者的 mod |
| 每次唤醒的原文 | `runs/<run>/wakes/<毫秒>.md` | 监督者的 mod |
| 指令 | `runs/<run>/steer/<序号>.<目标>.md`，发出后写 `.sent` | `fleet.ts` 写，mod 标记 |
| 事实板和拦截规则 | `runs/<run>/board.md` | 监督者 |

- 加入：mod 在会话启动、回合边界和定时器（未加入时每 10 秒，加入后每 5 秒）读自己的成员文件。读到就加入，把成员文件里的 `nonce` 抄进状态文件作回执。
- 向上：成员的 mod 在回合开始、回合结束、工具调用时更新状态。回合结束立即写盘，其余由定时器写盘。
- 唤醒：监督者的 mod 每 5 秒用 `core.diff` 比对状态文件、信号输出和游标。有变化先攒 `settleSec`（默认 20 秒），监督者自己的回合结束后，用一条 `$.prompt.submit` 叫醒。游标只在唤醒时前进；提交失败就把游标退回去。`heartbeatSec`（默认 900）内没有回合结束、且有成员在干活并有新动静时发心跳；全员空闲时不发。`fleet remind` 设的提醒到期时叫醒一次。唤醒回合以 API 错误结束时，隔 5、15、30 分钟重发，或随下一个事件一起重发。干活中的成员超过 `stallSec`（默认 180）没有动静，报「可能卡住」并带上在跑的工具。
- 信号：`--ref <repo>[:<ref>]` 每 15 秒跑 `git rev-parse`；`--probe <名字>[@<秒>]=<shell>` 跑任意命令。输出变了就是信号。
- 群：`--chat <群 id>` 每 15 秒用 `lark-cli` 以用户身份读群（`scripts/chat-probe.ts`）。它读最新 50 条消息，再读其中最多 8 个话题的最新回复（话题回复只能按话题取）。输出是别人发的近 10 条消息，每条带发送时间和消息 id。上次输出里没有的 id 才算新消息，所以编辑和本人身份发的消息不叫醒；输出第一行是下限时间，撤回后滑回视野的旧消息低于下限，不算新。任何一次读取失败，整次作废。`fleet open` 先读一次，读不到就不开。
- 任何信号连续 2 分钟读不到，报一次，`fleet status` 也列出。
- 向下：监督者的 mod 把指令文件用 `$.session.send` 发给工人；工人的 mod 在 `session.receive` 里记回执。没送到的每 15 秒重发，共 3 次（`.try` 记次数），仍没送到就写 `.sent` 并叫醒监督者一次。
- 信号命令不占定时器：到点就起，跑完把结果放进内存，下一拍比对。同一个信号上一次没跑完时不再起。
- 压缩进行中不注入事实板，压缩结束后注入一次。
- 事实板：工人加入时、内容变更时注入；任何成员压缩后重新注入（`$.session.append`）。
- 拦截：事实板里的 `gate` 代码块声明规则（`match` 正则、`owner`、`need` 新鲜文件、`why`）。成员的 `tool.call` 钩子对每条 Bash 命令读盘判断，不依赖事实板是否已送达。
- CLI：mod 在调用 `fleet` 的 Bash 命令前加一个 shell 函数，指向 `scripts/fleet.ts`，并带上调用者的会话 id。没加载 mod 时是 `command not found`，技能据此退回 `wait-result.sh`。

## Affected surfaces
- `mods/fleet/`：`hooks/core.ts`（纯函数）、`hooks/register.ts`（唯一接触引擎的文件）、`scripts/fleet.ts`、`scripts/live-probe.{sh,ts}`、`tests/`。
- `mods/types/claude-code.d.ts`：两个 mod 共用的引擎类型（从 `mods/jev/types` 移来并刷新到 2.1.332）。
- `mods/mod-docs.ts`、`mods/README.md`：mod 文档的动态索引。
- `tests/fleet-cli.test.ts`：CLI 测试（bun）。
- `.claude-plugin/marketplace.json`、各 `plugin.json`：新增 `dev-kit-fleet`，版本 2.86.0。
- `AGENTS.md`、`README.md`、`bunfig.toml`。
- `skills/chief-of-staff`、`skills/orchestrate`：各加一条指向 `fleet help`；原有哨兵流程保留，作为没有 mod 时的做法。

## Key decisions
- 新 mod，不并进 jev — jev 要把 prompt 发到外部接口，失败方式不同。
- 状态全放文件，不用 `$.store`、不放模块变量 — 热重载会重启模块（实测：定时器被替换，变量清空，内存里的去重记录丢失后会重发）。
- 状态向上走文件加定时器，不走 `$.session.send` — 每条跨会话消息都让监督者起一个完整回合，攒不了批。
- 不注册工具 — 工具定义会进每个会话的上下文。使用说明放在 `fleet help` 里，两个技能只引用它。
- CLI 放在 mod 里，由 mod 注入 shell 函数 — 技能的 `*_SKILL_DIR` 够不到 mod 目录；这样跑的一定是本会话加载的那一版，没加载时自然报错。
- 所有钩子出错放行 — 只有规则明确命中才拒绝。
- 不调用 `jev-idle.ts` — `wait-result.sh` 需要它，是因为只看得到「空闲」两个字；mod 的唤醒带着工人最后一段回复，监督者自己能判断是做完了还是在等后台任务。等后台任务的工人被任务叫醒后会再结束一次回合，再报一次。
- 监督者的 `fleet steer` 命令不过拦截 — 指令里常要引用被拦的命令。

## Risks & open questions
- mod 接口是 EARLY ACCESS：只用十来个调用；`live-probe.sh` 每次升级后跑；`bun mods/mod-docs.ts` 报告类型文件是否过期。
- steer 和事实板以「另一个会话的消息」送达，不带用户权限。需要用户权限的指令仍走 `herdr agent prompt`。
- 拦截只看 Bash 命令（含 REPL 脚本里的），看不到 MCP 工具和文件编辑。
- `register.ts` 里 `$` 和事件用的是 `any`，tsc 查不出字段名写错；现在靠钩子测试和活体探针兜住。
