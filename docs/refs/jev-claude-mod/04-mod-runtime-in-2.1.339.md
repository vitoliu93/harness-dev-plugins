# Claude Code 2.1.339 里 mod 运行时的实现

用 REA 拆装机上的 Claude Code（2.1.339），回答「claude-mod 在引擎里是怎么实现的」。

## 结论

1. 引擎没有可读源码。安装包是 Bun 单文件可执行（`bun-standalone`, bun 1.3.9），157 个模块里所有 JavaScript 模块的内容区长度为 0，代码以 JavaScriptCore 字节码存在。npm 上 2.1.337 的包只有 32 KB 启动器，不再发 JS。仓库里那份 `claude-code/package`（2.1.88）是最后一个带 `cli.js` + sourcemap 的版本，而 2.1.88 里没有 mod（`engine.create`、`hooksModule` 命中 0）。
2. 能拿到的最接近"源码实现"的材料有三层：
   - 引擎自己写出的类型契约 `claude-code.d.ts`（1,058,142 字节，25,843 行，逐条写清语义），就压在可执行文件里；
   - 字节码字符串表里的引擎状态名和报错文案（19 MB 可打印串）；
   - 运行时可观察行为：`claude plugin validate` 会像引擎那样读一个 mod 的源码并列出它挂的 hook 和调用的 `$`。
3. mod 的实现核心是一条**五层 tier 的事件链**：`$` 的每一次调用就是一次事件派发，hook 用 `on(pattern, hook)` 挂上去，外层先看到事件，没人接就抛错。

## 证据

| 项 | 值 |
| --- | --- |
| 目标 | `~/.local/share/claude/versions/2.1.339` |
| SHA-256 | `0f3681c1426926c04e2f9355e13cf5770c77ab228842d1e6cb420c95aeda3614` |
| 容器 | Bun standalone，`layout_revision: bun-1.3.9`，`carrier: mach-o-section` |
| 模块图 | 153 节点 / 158 occurrence / 157 边；entry `$bunfs/root/cli` |
| payload | 偏移 66,306,056，长度 239,966,007 |
| JS 模块 | 全部 `declared_size: 0`，未存源码 |
| 内嵌契约 | `$bunfs/root/claude-code.d.ts-6325abef.txt.zst`，偏移 296,420,489，242,375 字节（zstd）→ 解压 1,058,142 |
| REA 证据 | `ev_a9ea154595dab9735235ca468e6aa3c1778c98131d00b871cfd907edd60223ae`（清单）、`ev_920485de5bf9f75da5a8fa4000e7167d81ada94495f5ddb69b71fb5d5f37053b`（inspect_artifact） |

版本对照：2.1.335 / .336 / .337 / .339 都含 `hooksModule`、`engine.create`、`next.to`。2.1.339 的命中数下降（`hooksModule` 43 → 2）原因没确定，契约和 CLI 都完整，不是功能删除。

本机可读副本：

- 契约（解压后）：`~/codebase/github/.rea-work/bun339/claude-code.d.ts`
- 全量可打印串：同目录 `strings.txt`

## 1. 一个 mod 是什么

插件目录里放 `.claude-plugin/plugin.json`，`hooks/hooks.json` 的 `modules` 指向一个 hooks module。这个 module 导出 `register(on, options)`，引擎把它编译后执行，得到的 hook 挂进事件链。除此之外插件还能带 command、skill、agent、MCP server；mod 只是"行为放在 hooks module 里"的那一半。

模块格式（契约开头的头部注释，第 20–45 行）：

- 只认 `.ts .tsx .jsx .js .mjs .cjs .mts .cts`，其它后缀不装载；
- 一律按 ES module 处理，没有 `require`；含 `import()` 的模块不装载；
- 运行环境没有 DOM，也没有 Node；用 `import` 引插件内的文件；
- `h`、`Fragment`、JSX 命名空间、Web API（URL、TextEncoder、AbortController、crypto.subtle…）是全局；
- 引擎每次装载都重写 `claude-code.d.ts` 到 `.claude-plugin/types/claude-code/index.d.ts`，第一行写版本号。

## 2. 装载

门控（字符串表里的引擎状态，命中偏移在括号里）：

- `hooksModulesSwitchRead`（77,827,444）：只有这个 build 打开了函数钩子，插件的 hooks module 才装载。
- rollout flag 没答完时，插件模块**晚装**，自带插件照装：`installed plugins' hooks modules load late: the rollout flag (...) is not answered within this wake's wait`。
- `--bare` 模式下，非 managed 的已装插件不装模块，自带插件照装。
- `managed-hooks-restricted`（82,097,419）：组织策略锁住。
- 装了几个模块上报 `hooks_module_count`（78,995,610）遥测。

就座顺序（契约 `TIERS`，第 20,662 行）：

```
prepend → user → append → builtin → core
```

外层先看到事件，也先答复。`prependPlugins` / `appendPlugins` 只有 managed settings 能设。`cc-plugin-sec-default@builtin` 自己认领最外层（机器上有 managed settings，或组织是 Team/Enterprise 时），managed settings 列了 `prependPlugins` 就按列表坐。字符串表里这套判断有逐条文案：`seated outermost: this machine has managed settings`、`not seated: no managed settings and not a Team or Enterprise organization`、`seated outermost but for the HIPAA mod`、`seated outermost: it was seated earlier in this session, and a seat holds until the session ends`。

冲突处理：

- 同名插件先装者胜（`hooks module not loaded: another plugin of that name loads first (a managed one, or an earlier source)`）；
- 内置名字不许占用（`the name is a built-in's own`）；
- `--plugin-dir` 会话副本、`dev-mods/`、claude.ai 同步副本各有一套遮蔽规则；
- 依赖成环拒绝装载，按选择顺序注册（`hooks module order: dependencies register ... in the order they were chosen`）。

热重载：`mod_hot_reload`（81,063,378）。settings 或选项变了就重装模块、重跑 `register`；新一轮注册取代旧的（`Plugin hooks: a newer registration pass already registered; keeping its hooks`）。

## 3. 注册

```ts
export const register: Register = (on, options) => { ... }   // 契约第 14,504 行
```

返回值被丢弃，promise 会等。`options` 在本次激活内固定，变了就重载并重跑 `register`。

`on(pattern, [matcher], hook)`（契约第 10,093 行）：

- pattern 可以是事件名、命名空间 glob（`classic.*`）、`*`、否定（`!tool.*`）；
- 重复注册同一 hook 抛错；同一插件的注册按顺序嵌套，先注册的是外层；
- 只能在 `register` 里注册，或在 `session.start` hook 运行期间注册；之后调用抛错；
- 这个 build 不认识的事件名、或选了空集合的 glob，会让**整个模块**拒载；
- `tool.run` 和 `ui.key` 不接受 glob 或否定，必须点名；
- 想在版本间兼容，用 `engines["claude-code"]` 声明范围（2.1.323 起生效），或挂 `prompt.*` 这类 glob 再看 `next.event`。

事件总量：契约里 150 个事件名（`$` 的方法名就是事件名），另有 classic hooks（PreToolUse 等，第 1,884 行）。分布：

```
session 29  ui 28  prompt 13  process 9  fs 9  tool 8  agent 7
vcs 6  turn 4  store 4  command 4  clock 4  model 3  config 3
theme 2  telemetry 2  state 2  mcp 2  env 2  audio 2
wasm/skill/settings/plugin/http/engine/attribution 各 1
```

hook 形态 `($, e, next)`；streaming 事件的 hook 是 async generator。

## 4. 派发

- `next(e)` 往下传，最外层 hook 的返回值就是这次派发的结果（契约第 493 行：「`next(e)` delivers nothing: the engine delivers what the outermost hook returns」）。
- 没有 hook 答复的调用失败，错误点名事件（契约第 4333 行「A call no hook answers fails」）。
- `next.to(e, tier)` 把派发跳到指定 tier（`user` / `append` / `builtin` / `core`）。只有 managed 插件能用；普通插件调用得到 `next.to is available to managed plugins (prependPlugins / appendPlugins) only`。更外层的 `next.to` 跳得更深者优先；`next.to(e, "core")` 能跳过指定插件的 hook，不管它坐哪层。
- 隔离：组织的 mod 听不到个人的 mod 发起的调用，反之亦然；一次调用不会被发起它的那个 hook 自己听到；`$.tool.list` 例外，引擎替组织工具去问个人的 hook。
- 预算（`HookBudget`，契约第 7,854 行）：默认 10 秒（无 JIT 的 build 40 秒）；`.catch` 另给 1 秒（无 JIT 15 秒）；`tool.call` / `tool.run` / `classic.PreToolUse` 给 20 分钟；`tool.list` / `ui.render` 是 `$` 调用合计 30 秒；`plugin.register` 10 秒；`engine.create` 无预算。超预算等于这个 hook 缺席：有 `.catch` 走 `.catch`，没有就替它 `next(e)`。

## 5. `$` 的构造

`engine.create` 是一个 fold：core 作为最内层提供全部核心名词，外层每一步可以加名词（`telemetry` 就是这么加的）、也可以扣掉名词（withhold）。插件拿到的 `$` 是 `EngineInterface`，包含外层没扣掉的核心名词加上各步新增的名词（契约第 3,158–3,170 行）。

插件要给自己加名词，就在自己的 `types/index.d.ts` 里声明并 `declare module "claude-code"` 合并 `EngineInterface`；消费方从那份文件 `import type`，不复制（`mods/telemetry` 与 `mods/diff` 就是这么配对）。

于是"调用 `$`"和"派发事件"是同一件事：`$.session.compact(...)` 发的是 `session.compact`，`$.fs.read(...)` 发的是 `fs.read`。这也解释了为什么 hook 能拦一切：所有能力都从 `$` 走。

## 6. 工具链

`claude plugin validate <dir>`：静态读模块源码，按引擎的方式分析。在一个真实 mod 上的输出（`mods/fleet`）：

```
❯ ./register.ts hooks: session.start, turn.start, turn.complete, tool.call, session.receive, session.compact
❯ ./register.ts gating hook with .catch: tool.call
❯ ./register.ts calls: $.clock.every, $.clock.now (via gate, inTurn, ...), $.fs.read, $.process.run, $.prompt.submit, $.session.send ...
❯ ./register.ts env reads: CCOBS_DIR, FLEET_DIR, HOME
```

`claude plugin test <dir>`：把 `cc-plugin-claude-test@builtin` 坐在测试位置，跑 `*.test.ts`。kit 从 `claude-code/testing` 导入：`test / describe / expect / tier / mock`。`mock.clock` 把 `$.clock` 的等待按内存时钟推进，`mock.store` / `mock.env` 同理。`$.ui.mount({ plugin, surface })` 在 terminal / desktop / vscode / mobile 四个表面画同一个组件，按 key 找元素、按键、输入。

CLI 侧的 plugin 子命令（`claude plugin --help` 实测）：`configure`、`details`、`disable`、`enable`、`eval`、`init`、`install`、`list`、`marketplace`、`prune`、`restore-set-aside`、`tag`、`test`、`uninstall`、`update`、`validate`。

## 7. 2.1.339 里的内置 mod

从字符串表还原的 id：`diff`、`telemetry`、`agents-md`、`sec-default`、`hipaa-default@managed`、`easel`、`keep-awake`、`mermaid`、`plugin-authoring`、`responsive-mode`、`terminal-progress`、`tips`、`verbs`、`title-mark`、`promos`、`you-should-know`、`claude-test`（测试座位）。相邻字符串会被压在一起，边界是按 `@builtin` / `@managed` 后缀和已有文档校对的。

比 `official-mods.md` 记的四个多。`plugin-authoring` 是写 mod 的那个 skill 的运行时底座；`easel` 画图；`keep-awake` 防休眠；`responsive-mode` 和 `terminal-progress` 改界面。

## 8. 没确定的部分

- 字节码不可反编译。REA 的清单把 JS 模块的内容区记为 0，也没暴露 bytecode 区。所以调度用的数据结构、hook 排序的具体算法、缓存键、类型文件写盘的确切时机，都只有契约描述，没有实现代码。
- 2.1.339 相对 2.1.337 字符串命中数大幅下降，原因没确定。可能是编译和字符串去重方式变了（体积从 412 MB 降到 293 MB），不是删功能：契约和 CLI 面都在。
- `hook-context`、`hooksLoadToJudge`、`pluginLoadMarks` 这些状态名只出现在字符串表里，语义没还原。

## 怎么复现

```bash
# 1. 看容器和模块清单（REA）
#    inspect_artifact(path=…/versions/2.1.339, detail=summary)

# 2. 取出内嵌的类型契约
dd if=…/versions/2.1.339 of=claude-code.d.ts.zst bs=1 skip=296420489 count=242375
zstd -d claude-code.d.ts.zst -o claude-code.d.ts

# 3. 取可打印串，查引擎状态名和报错文案
python3 - <<'PY'
import os, re
data=open(os.path.expanduser('~/.local/share/claude/versions/2.1.339'),'rb').read()
open('strings.txt','wb').write(b'\n'.join(m.group() for m in re.finditer(rb'[ -~]{6,}', data)))
PY

# 4. 观察运行时行为
claude plugin validate mods/fleet
claude plugin test mods/fleet
```
