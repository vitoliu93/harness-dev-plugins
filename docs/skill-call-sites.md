# 技能调用点

一个技能有没有用，看它有没有调用点。调用点有三种：① 工作流的固定阶段，② hook 或定时器，③ 用户记得住的触发词。description 写得好不算调用点。

| 技能 | 调用点 | 类型 |
|---|---|---|
| debrief | ship（团队插件）finalize · “收盘/复盘/debrief” | ①③ |
| ccobs | “观测报告/usage report” · debrief 取使用率 | ③ |
| use-agents | “启动 agent/模型渠道/配置在哪” · orchestrate 下游 | ①③ |
| orchestrate | “编排角色/fan out/独立复核” · 模型主动（多角色协作前、运行行为改动验收前） | ①③ |
| grill-me | ship Stage 2 · “grill me/盘问/blindspot” | ①③ |
| spark-me | `/spark-me`（手动调用） | ③ |
| in-your-own-words | `/in-your-own-words`（手动调用） | ③ |
| use-html | 看懂概念/仓库/流程/文档 · 复盘/汇报 · 模型主动（图比文字讲得清时） | ①③ |
| chief-of-staff | `/chief-of-staff`（手动调用） | ③ |

新增或改名技能时在表里补一行。填不出调用点的技能不发布。

## 已退役

- **skill-forge** — 起草走客户端自带的 `skill-creator`，评测走 `claude plugin eval`，预算走 `claude plugin details`，风格走 `scripts/skill-style.ts`
- **skill-review** · **skill-style-review** — 无替代
- **doc-claim-verify** — 文档核验走独立评审的任务卡
- **worktree** — 走客户端自带的 EnterWorktree；退出顺序由 `worktree-guard` hook 拦
- **advanced-plan** — 计划走客户端自带的 plan 模式和 `/goal`
- **context-audit** — memory 整理走客户端自带的 consolidate-memory
- **ceo-mode** — 编排走 orchestrate，监工走 chief-of-staff
- **session-lens** — 单会话用量走客户端自带的 explain-usage
- **recall** — 先例查询用 ccobs 查 obs.db
- **take-over** · **rate-limit-watcher** — 会话接续和限额恢复走客户端自带功能
- **self-profile** · **resume-learning** · **cto-audit** · **visual-evidence** · **teach-me** — 无替代
