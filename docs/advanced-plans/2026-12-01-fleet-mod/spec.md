# Spec: fleet mod

## Approach
文件是接口，mod 是守护进程。模型只读写一个运行目录里的文件；mod 在每个会话进程里盯着目录干活，不耗 token，不给模型加工具定义。

运行目录在 `${CCOBS_DIR:-$HOME/.claude/observability}/fleet/`：

| 内容 | 位置 | 谁写 |
|---|---|---|
| 成员身份 | `members/<会话id>.json` → `{run, role, name}` | `scripts/fleet.ts` |
| 状态和回执 | `runs/<run>/status/<会话id>.json` | 该会话的 mod |
| 幕僚长已处理到哪 | `runs/<run>/cursor.json` | 幕僚长的 mod |
| 指令 | `runs/<run>/steer/<序号>-<名字>.md`，发出后加 `.sent` | 幕僚长写，mod 标记 |
| 事实板 | `runs/<run>/board.md` | 幕僚长 |
| 台账 | `runs/<run>/ledger.md` | 幕僚长 |

- 加入：每个会话的 mod 每 15 秒看一次自己的成员文件。有就加入并写回执。
- 向上：工人的 mod 在回合结束和工具调用时写状态文件（节流 30 秒）。
- 唤醒：幕僚长的 mod 每 5 秒比对状态文件、主分支提交号、群消息、工人静默时长。有变化攒 20 秒，再用一条 `$.prompt.submit` 叫醒。幕僚长在回合中就继续攒。15 分钟无信号心跳一次。工人 10 分钟无动静报可能卡住。
- 向下：mod 读指令文件，`$.session.send` 发给工人；工人的 mod 在 `session.receive` 里记回执。
- 事实板：加入时、变更时、压缩后，用 `$.session.append` 注入工人。
- 拦截：事实板里的 `gate` 代码块声明规则（命中的正则、允许谁、需要哪份新鲜文件）。工人的 mod 在 `tool.call` 上执行。

## Affected surfaces
- `mods/fleet/`：新 mod（`hooks/core.ts` 纯函数、`hooks/register.ts` 接线、`scripts/fleet.ts`、`scripts/live-probe.sh`、测试）。
- `.claude-plugin/marketplace.json`：新增 `dev-kit-fleet`。
- `AGENTS.md`：检查清单和版本位置加上 `mods/fleet`。
- `bunfig.toml`：忽略 `mods/fleet/tests`（它用 `claude plugin test` 跑）。
- `skills/chief-of-staff`、`skills/orchestrate`：技能文字。
- `mods/jev/types/claude-code.d.ts`：刷新到当前版本。

## Key decisions
- 新 mod，不并进 jev — jev 要把 prompt 发到外部接口，失败方式不同。
- 状态全放文件，不用 `$.store` — mod 重载会清内存；文件能直接看、随任务清理；store 的并发行为文档没写。
- 不注册工具 — 工具定义会进每个会话的上下文。
- 状态向上走文件加定时器，不走 `$.session.send` — 每条跨会话消息都会让幕僚长起一个完整回合，攒不了批。
- 所有 hook 出错放行 — 自用工具，mod 的 bug 不能卡住 prompt 和工具调用。
- 成员身份用文件，不用环境变量 — 用户自己启动的会话没有环境变量。

## Risks & open questions
- mod 接口是 EARLY ACCESS：只用十来个调用，`live-probe.sh` 每次升级后跑。
- P0 要实测三项：成员文件加入已在跑的会话；`$.session.append` 注入（含压缩后）；`tool.call` 能否看到脚本里嵌套的 Bash。嵌套不通时拦截只对直接调用有效，写进 README。
- 长命令期间没有工具事件，「可能卡住」会误报；由幕僚长判断。
