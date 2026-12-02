# 北极星 · Agent Coding Factory

> 2026-07-02 立项。基于 26-agent 调研:自有技能栈审计 + 17 个近期 session 消化 + 5 个参考项目
> (hermes-agent / claude-mem / motus / Trellis / pro-workflow) 机制挖掘 + 本机引擎盘点。

## 北极星目标

**每一个任务,无论大小,都走同一条「需求 → 实现 → 收盘」流水线;每次收盘都让下一个任务更便宜、更快、更准。**

进步的单位不是"完成了多少任务",而是"每个任务给系统留下了多少复利"(compound engineering)。

三个可度量的代理指标:

| 指标 | 现状(调研实测) | 方向 |
|---|---|---|
| 知识沉淀率:任务收盘时写回 memory/skill/归档 的比例 | ~0%(代码沉淀 65%,知识沉淀几乎为零) | ↑ |
| 廉价算力占比:执行类 token 跑在非 Anthropic 引擎上的比例 | ~0%(dscode/droid/cursor-agent 均未系统化调用) | ↑ |
| 纠偏次数:每任务用户纠正(不对/重新/错了)的次数 | 长 session 中 35+ | ↓ |

## 四支柱(2026-08-05 校准)

> 8 路源调研(git 史 · obs.db 内容级复盘 · 自有信/蓝图 · 社区全文 · grill-me-skills/ECC
> 两参照仓 · Weng harness 文)对"跨工具 harness 生态 / agent 自进化 / agent 团队"三句
> 草稿的裁决。证据档:本次会话调研产出。

1. **本地疤痕,全球工厂**(原"跨工具生态")。可共享的是制造机器——skill-forge /
   skill-atlas / ccobs / hooks / 发布纪律;skill 内容刻意本地:好 skill 是疤痕不是简历
   (SWE-Skills-Bench 实测 49 个公开 skill 39 个零提升、3 个降分)。description 预算是
   舰队级零和账本,新技能入场必须显示它花掉了谁的预算。跨工具收窄为分发/同步层
   (格式已标准化);hooks 与记忆不可移植,文档化承认而非假装可移植;先把已发生的
   跨引擎用量协议化(dispatch 账本 2 行 vs 165 个裸开会话),不建新覆盖面。
2. **证据进化,人手闸门**(原"agent 自进化")。capture 全自动且带心跳自证(2026-07-22
   蒸馏管线 SIGTRAP 静默死两周的学费);propose 受安装清单约束、候选带 decided 态
   (ship 被 21 种拼写重复提案的学费);promote 过人闸,毕业形态优先 hook 不优先散文
   (机器生成 harness 文档实测降分;"text in a prompt 不是 enforcement");evaluator
   与权限永远在自改回路之外。
3. **有界编排,验证优先**(原"agent 团队")。委派过 break-even 门(07-23 设计文档);
   读活并行、写活单线程(并行写路径 = 隐式决策冲突);每个 worker 带熔断预算
   (1313 次 StructuredOutput 连发无人终止的学费);阶段状态外置到计划工件,SOP 可跨
   session 幂等续跑(263-turn 对账会话的学费);高风险单元过 orchestrator review gate。
   金样本形状:侦察后台并行 → 因果链阻塞串行 → 按难度分档 fan-out。
4. **enforcement(新增支柱)**。账本头号失败形态是"规则已读、正确、仍被违反"
   (验证纪律被重学 60 次,零 enforce):确定性门用 hook 强制,判断留 skill;
   done 声明必须携带当轮验证 artifact,自证 done 无效。
   注入型 hook(往上下文塞提示,不拦截)不算 enforcement,要自己证明改变了行为:
   `hooks/scripts/inject-evidence.ts` 从转录里数"注入后照做的会话占比",30 天低于一成就删,
   注入不足 20 个会话的下个窗口再看。新增注入型 hook 先在这个脚本里登记"照做"的判据。

## 分层架构(组件映射)

```
编排层   orchestrate(拆角色、排依赖、验收、关闭 Herdr tabs) · 项目插件的生命周期 SOP
战术层   advanced-plan · use-agents(启动独立 agent、读取渠道和配额) · grill-me
执行层   Explore · Claude Code / pi / cursor-agent · 项目自己的执行器
项目层   kox 插件的 gitee-ent MCP / kox-browser-test / kox-deploy-k8s / gitee-issue-finalize
沉淀层   debrief(收盘三件套)· memory(带生命周期)· skill-forge(技能铸造,消化自 yao-meta-skill)
思考层   spark-me(按卡点请 1～3 位贤者,把模糊直觉切成精确问题)
学习层   无在役技能(teach-me 已归档)
基座     session jsonl 全量日志 —— "The log is the agent",一切沉淀都是日志上的投影
```

**学习层自带北极星**(`docs/study/north-star.md`:让下一次学习会话更容易发生),与本文
**并列而非从属**——它衡量的是"重启成本",本文衡量的是"每次收盘的复利",两把尺子不互相
换算。并入的理由不是目标相同,而是同一个人、同一个上下文:读懂一个公司代码库既是学习也是
工作,分两个 kit 只会让它掉进缝里。边界因此是**学习 vs 交付**,不是业余 vs 工作。

## 调研核心结论(2026-07-02 快照,当时的设计依据)

1. **ship 的病不是"重",是"单体"**。S 任务(6/17)根本不该走全流程,但 4/6 的 L 任务
   也没走——因为启动成本吓退了使用。解法是 motus/Trellis 式的:同一技能内做尺寸门控
   (sizing gate)+ 阶段跳过矩阵,而不是拆成多个技能。
2. **收盘 = 三个正交动作**(Trellis):归档(archive)、蒸馏(distill → memory)、
   固化(promote → skill)。各自幂等、可跳过,合成一个 debrief 技能。
3. **全局×项目粘连的正确形状是"具名扩展点"**,不是硬编码。ship Stage 1a 已经隐式依赖
   kox 的 gitee-operator（已归档）(未声明,出了 kox 环境即静默断裂)——需求真实存在,只差显式化:
   ship 定义 issue-context / verify / deploy / finalize 四个扩展点,按角色关键词解析到
   项目级 agent,缺省回退内置行为。
   (v2.0 更新:ship 迁居 kox 插件后,粘连问题被彻底消解而非桥接——编排层直接持有项目
   基建,扩展点机制随之退役;dev-kit 只留零绑定原子。)
4. **跨引擎编排第一步是"引擎卡片 + 简报契约",不是调度系统**。dscode/arkcode 就是 claude
   二进制换后端——整个插件生态原样可用、配额独立,这是独有优势。hermes 的铁律直接采纳:
   子代理零上下文,一切事实写进简报。完成判定看退出码和 git diff,永不信引擎自述(Trellis)。
5. **memory 的病不是量,是没有生命周期**。150 个文件多为事故日记,无 status 字段,过期
   断言永久存活;agent-plugins 自己只有 3 条记忆。契约:每任务收盘至多写一条,带
   `status: active|superseded|resolved`,第三次重复出现的模式进 SKILL-CANDIDATES.md
   (open lessons == open skills)。
6. **worktree 技能不冗余但要瘦身**(已核实):强制隔离只发生在 background session;
   主会话和普通 subagent 不自动隔离。机制已内置,技能保留"branch 即身份"约定 +
   退出安全序(这是 session 摩擦榜第 1 名)。headless `claude -p` 与交互式共享 5h 配额
   ——廉价算力只能来自外部引擎。

## 路线图

- **v1.10(本次)**:ship 尺寸门控 + 扩展点;debrief 收盘技能;dispatch 派活技能 + 引擎
  卡片;worktree 瘦身修正;advanced-plan 模板路径可移植性修复。全部纯 prompt,零新基建。
- **v1.11(钩子化)✅ 2026-07-03**:learn-capture(Stop,`[LEARN]` 标记 → `.claude/LEARNED.md`
  原始收件箱,debrief 负责毕业)+ session-replay(SessionStart,回放最近 5 条 + 注入标记约定)
  + worktree-guard(PreToolUse Bash,退出安全序强制)。
- **v1.12(自动化)✅ 2026-07-03**:新技能 `skill-atlas`(舰队体检:路由重叠/陈旧度/触发
  评测/context 预算,引擎 = yao-meta-skill 上游的 `build_skill_atlas.py` +
  `trigger_eval.py` + `context_sizer.py`);ship/debrief/dispatch 三份触发评测夹具
  已建并全绿(P=R=1.0);首次全舰扫描 153 对 0 冲突。
  **刻意推迟**(按 debrief 自己的 3 次规则):skill bundles、dispatch workflow 模板
  ——等真实场景重复出现 3 次再固化,先进入实战期。
- **v2.0(受众分层 + 减法)✅ 2026-07-12**:ship 重构为五段生命周期(上下文收集 →
  可验收计划 → 实施 → E2E 验收 → finalize 收尾)并迁居 kox-agent-plugins——编排层归
  项目插件,dev-kit 收敛为零绑定原子库(14 skills / 3 agents)。ship-tester/ship-analyst/
  cto-audit 归档:逐项验证改由计划内机检验收条款 + 项目 E2E 段承担。改名立受众原则:
  write-plan→advanced-plan(改回)、html-doc→create-readable-html(名字说动作;领域词名字如
  worktree/dispatch/debrief 不动)。计划文档立两层规矩:goal.md 人话对齐目标(用户可读),
  验证细节只进 todo.md 的 Verify 字段(agent 层)。
- **v2.5(消化外部依赖)✅ 2026-07-15**:grill-me 与 yao-meta-skill 从"外部安装"收编为
  自有 skill。grill-me 重造为 CEO/CTO 分层版(四律保留:决策树依赖序/每问带推荐答案/
  一次一问/事实自查;新增 stakes filter——只有破坏性/稳定性/功能大变/花钱升级给 CEO,
  其余自决+公示);yao-meta-skill 只做器官移植 → skill-forge(资格门 + trigger-first
  评测纪律 + 资源边界 + 首版即基线),3 个 stdlib 脚本 vendored 进 skill-forge/scripts
  (@4eb11f9),skill-atlas 改为消费 vendored 路径,上游两仓不再跟踪。
- **v2.6(invocation 经济学)✅ 2026-07-15**:观摩 grill-me-skills 上游的设计哲学后落地
  三条:① description = 每回合付费的 context load,全舰瘦身(身份一句+每分支一个锚词,
  负例迁 evals 的 negative_concepts)——常驻负担 1863→907 tokens(-51%),评测全绿未靠塞词;
  ② 只被用户点名的技能 user-invoked 化(cto-audit 首个,当时使用 Claude Code
  单端字段控制,其评测夹具按退役约定入 archive/);③ 教义写进
  skill-forge(invocation 经济学一节 + "评测服务描述,不绑架描述")。
- **v2.7–v2.20(漂移期补记,2026-08-05)**:orchestrate(三方纪律:host 持 spec /
  vendor 可弃置执行 / 外族模型评审)· campaign(模块级归口)· ccobs 长到 8 源 ·
  cto-audit 慢节奏化 · dispatch 舰队收敛 4 vendor——均未记档,由本次校准补上。
  教训入演进原则:北极星文档本身是 cto-audit 漂移检查的对象。
- **v2.21(北极星校准 + 收敛)2026-08-05**:四支柱落笔;技能 24→17 六合并
  (report→no-ai-slop、blindspot→grill-me、quiz-me+stepping-stone→study-coach、
  docs-organize→context-audit、plan-prototype→use-html、campaign→kox ship),
  旧名入 alias 表——atlas 修好稳定身份前,用量数据不得作删除依据(fired-once
  假象:同会话同时打出 `ship` 与 `kox-agent-plugins:ship`);全体 skill 标
  `metadata.kind: meta|atom|sop`。P0:distill 崩溃修复 + 管线心跳。
- **观察项(刻意不做)**:SQLite/向量库记忆基建(flat markdown + grep 够用)、常驻
  daemon、每轮后台反思 fork、跨 16 平台分发 —— 参考项目验证过的过度工程,solo 场景不碰。
  新增(2026-08-05):常驻多 agent 团队(1-3 个窄委派是实测常态,团队化无证据)、
  自动晋升记忆/技能(promote 永远过人闸)、追求 hooks/记忆跨工具可移植。

## 演进原则

不追求完美,追求每次迭代可用。凡是"第三次手动做同样的事",就是下一个技能候选。
