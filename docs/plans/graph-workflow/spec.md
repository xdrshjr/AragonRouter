# 图工作流（Graph Workflow）平台侧能力 —— 实施设计

> **面向下游实施节点：** 本文是可直接按行实施的设计契约。按第 8 章的文件计划与第 9 章的工作包顺序落地，
> 每个工作包自带验收标准（AC-GW-xx）；实施时先写测试再写实现（`CLAUDE.md` 七·1）。
> 本节点只交付方案，**不修改任何业务源码、不提交代码**。

**目标：** AragonRouter 对外提供的 LLM API（`/api/v1/messages`、`/api/v1/chat/completions`）在转发每一次调用时，
能够携带使用者在网页端配置好的**图工作流（Graph Workflow）**：平台侧的**反思 / 监察 Agent** 感知当前对话是否命中
某张图，命中后把「当前该走哪个节点、做什么、什么算做完」编译成极小的一段尾部信封注入请求体，
客户端自己的 Agent 因此"自动感知并按图执行"，**不需要在客户端安装任何 SDK**。

**架构：** 图是平台侧一等公民数据（`src/lib/agent/graph/` 领域层 + 8 张新表），
复用既有 Agent 加持层的**尾部注入信封**（`inject/tail.ts` 的 `injectEnvelope`）、预算账本（`inject/budget.ts`）、
快速模型通道（`fast/`）、反思节奏与熔断器（`reflection/cadence.ts`、`fast/breaker.ts`）、
事件时间线与审计惯例、会话鉴权与 i18n 体系；控制台新增 `/console/graphs` 工作台（成员管自己的图，管理员管平台模板）。
**注入默认关闭**，关闭时请求体、响应头、DB 写入与升级前**逐字节相同**（沿用 I-1 不变式）。

**技术栈：** Next.js 15.5 App Router、React 19、TypeScript strict、Tailwind CSS 3.4、
Node.js >= 22.5、`node:sqlite`、Vitest 2；**不增加任何第三方运行时依赖**
（因此画布是手写 SVG + Pointer Events，不引 react-flow 一类库，见 §6.4）。

**参考实现：** `M:\takoAI\EcritisAgent\lib\graphWorkflow\`（下文简称 EA）。只借「编排内核的形状」，
不借它的技术栈与子系统，逐项取舍见 §2.6。

**产物定位：** 本文（`docs/plans/graph-workflow/spec.md`），已在共享黑板登记为
`plan / current`（`path=docs/plans/graph-workflow`、`slug=graph-workflow`、`doc=spec.md`）。

**版本：v2**（设计评审修订版。v1 的 P0/P1 问题已全部在正文修正，逐条对照见 §0；
v1 的章节编号与工作包边界保持稳定，实施节点可按 §8 直接落地。）

---

## 0. 评审记录（Review Notes）

评审方式：拿 v1 逐章对照仓库现有源码核实每一条"复用 / 依赖 / 常量 / 既有约定"的事实性断言，
再按**可行性、完整性、一致性、规模适度**四个维度定级。凡标注"证据"的条目都已在当前代码上核对过。

**结论摘要：** v1 的架构方向（平台侧两段式触发 + 单节点单轮推进 + 尾部信封 + fail-open）成立，
不需要推翻；但**存在 4 个 P0 级硬伤**——其中 P0-1 与 P0-4 会让实施节点第一周就撞墙（写入被 CHECK 拒绝、
import 一个不存在的模块），P0-2 会让注入在生产上**永远降级或永远被丢弃**，P0-3 会让"重跑同一张图"直接失败。
4 个 P0 与 4 个 P1 已在正文修正并保留修订痕迹（`【v2 修订】`）。

### P0 — 不修就不能实施 / 修不好就不能用

| # | 维度 | 问题 | 证据 | v2 处置 |
|---|---|---|---|---|
| **P0-1** | 可行性 | §2.4 把图工作流的档位闸门写成"`agent_tier_grants` 里 `feature='graph'`"。该表的 `feature` 列带 `CHECK (feature IN ('reflection','gene','memory'))`，插入 `'graph'` 会被 SQLite 拒绝；而 SQLite **无法用 `ALTER` 增量放宽 CHECK**，必须重建表——那是一次高风险迁移，本文从未计划 | `src/lib/agent/schema.ts:24-29` | **改为不走 `agent_tier_grants`**：档位闸门落在 `graph_workflows.tiers_json` + `isAdmin` 旁路，与技能库 `skills/select.ts:66-69` 的形状**逐行同形**。零迁移、零新表。见 §2.4 修订与新增 R-GW-13 |
| **P0-2** | 可行性 / 正确性 | 预算常量自相矛盾：`graphUnits` 默认 700，而预算单位是**非 ASCII 记 2 分**，即中文只有约 350 字符额度；但 `instruction` 上限写了 4000 字符、`purpose`/`doneWhen` 各 400。两者不可能同时成立——**线上图段会永远降级到紧凑形、再永远被整段丢弃**，功能等于没上线 | `src/lib/agent/limits.ts:46` `NON_ASCII_UNITS = 2`；本文章 §2.3 `instruction ≤ 4000` 与 §2.5 `graphUnits = 700` | 重定数值并给出**单位换算公式**：`graphUnits` 默认 **1600**、紧凑形 **320**、`instruction ≤ 1200` 字符、`budgetUnits` 申报区间改为 **60..2400**；新增 §2.5.1 硬规则「正常形必须装得下 purpose + doneWhen + instruction 前 600 字符」，并补 AC-GW-35 反向断言 |
| **P0-3** | 完整性 | 单飞约束 `UNIQUE(conversation_key, workflow_id) WHERE status IN ('pending','active')` 只说了"库里钉死"，没说**旧 run 卡在 `active` 时怎么开新 run**。客户端不理会注入时 run 会长期停在 `active`，此后同一会话同一张图的任何新运行都会被唯一索引挡下——用户看到的是"这张图再也跑不起来"，而 fail-open 纪律让这个错误**静默** | 本文 §5 `graph_runs` 索引定义；§2.7 状态机没有 `superseded` 收敛路径 | 补 §2.7.1「接管与收敛」：插入前**先条件 UPDATE 收敛旧 run**（`end_reason='superseded'`），冲突则重试一次，仍冲突则失败退化为"不注入"而不是 5xx；`end_reason` 枚举增 `superseded`；补 AC-GW-36 |
| **P0-4** | 一致性 | 依赖清单写了 `@/lib/agent/skills/vector`——该模块**不存在**。全仓唯一的哈希向量实现是 `gene/hashvec.ts`（`VEC_DIM = 256`、FNV-1a + 带符号特征哈希 + L2 归一），分词在 `gene/tokenize.ts`；技能库自己也是从 gene 侧取的 | `src/lib/agent/gene/hashvec.ts:3`；`src/lib/agent/` 下无 `skills/vector*` | 修正 §2.2 对外越界清单与 `select.ts` 的依赖指向 `@/lib/agent/gene/hashvec` + `@/lib/agent/gene/tokenize`，并注明 `VEC_DIM` 是**共用常量**、不得在 graph 侧再定义一份 |

### P1 — 本轮必须修（已修）

| # | 维度 | 问题 | 证据 | v2 处置 |
|---|---|---|---|---|
| **P1-1** | 一致性 | §6.4 断言"必须自建 `graph/http.ts`，因为 `withAuth`/`withAdmin` 会把一切异常收敛成 500"。**理由不成立**：`agent/http.ts` 的 `runMapped` 已把 `AgentError` 映射回稳定状态码与 `{error:{message,code}}` 信封，技能库就是这么用的。而且新建 `graph/http.ts` 与既有 `src/lib/agent/http.ts` **同名易混**，后来者会以为该复用 | `src/lib/agent/http.ts:26-43`、`:13-24` | 文件改名为 **`graph/api.ts`**；§6.4 的理由改写为真实理由（只需新增 `GRAPH_ERROR_STATUS` 码表 + 让域错误抛 `AgentError`），并显式写"**复用** `withAgentMember` / `withAgentAdmin` / `readCappedText`，不复制" |
| **P1-2** | 完整性 | 路由清单与文件计划对不上，**漏 2 个文件**：§6.2 承诺 `POST /api/v1/graphs/runs/{runId}/abandon`、§6.1 承诺 `POST /api/me/graphs/templates/{id}/adopt`，§4 都没有对应文件。规模说明写的"24 个路由处理器"因此也不对 | 本文 §4 第 39–62 行 vs §6.1 / §6.2 表格 | 补 2 个文件条目；规模说明改为 **26 个路由处理器**（15 成员 + 4 客户端 + 6 管理 + 1 采纳已在成员内） |
| **P1-3** | 完整性 | 保留策略**没有落点**：DDL 章承诺 `graph_events` / `graph_usage_daily` 180 天、`graph_plan_jobs` 30 天、`graph_revisions` 最近 20 版，但 §4 文件计划里既没有 `✎ src/lib/agent/maintenance.ts`、也没有 `✎ src/lib/agent/schema.ts` 的 prune 挂点。仓库的清理是一处集中调度，不加就永远不清 | `src/lib/agent/maintenance.ts:70-91`（`runMaintenanceBeat` 逐项 `prune*`） | §4 新增 `✎ src/lib/agent/maintenance.ts`；`GRAPH_LIMITS` 增 4 个保留常量；补 AC-GW-37（4 个 prune 各一条断言 + 挂载点存在） |
| **P1-4** | 完整性 | `appliedCode()` / `headerValue()` 只说"追加 `w1` / `graph=1`"，**没写位置**；而 AC-GW-17 又要求穷举断言（示例还写了 `r1w1s2g1`）。位置不定 = 实施节点各写各的 = 既有 8 条断言全红 | `src/lib/agent/pipeline.ts:184-197`（`r,o,c,s,g,m` 顺序）、`:207-225` | 写死：`appliedCode` 的 `w1` 在 **`c` 之后、`s` 之前**（`r,o,c,w,s,g,m`）；`headerValue` 的 `graph=` 在 **`skill=` 之后、`triage=` 之前**。示例 `r1w1s2g1` 在新顺序下合法，故保留 |

### P2 — 已顺手修 / 记录在案（不阻塞实施）

| # | 问题 | v2 处置 |
|---|---|---|
| **P2-1** | `maxTurnsPerRun` 默认 40（§2.7）与 R-GW-5 写的"推 60 轮"不一致 | 已统一为 40 |
| **P2-2** | §7.3 说坐标存 `nodes[].ui = {x,y}`，但 §2.3 的 `GraphNode` 接口没有这个字段 | 已补 `ui?: { x: number; y: number }` 并注明"纯展示，不参与校验与注入" |
| **P2-3** | AC-GW-21 的静态扫描（照媒体面禁 `row.owner_user_id ===`）会**误伤** `graph_runs.user_id` 的合法归属校验 | AC 已加白名单：扫描只覆盖 `graph/repository.ts` · `graph/select.ts` 以外的模块 |
| **P2-4** | `graph_run_steps.outcome` 有 `timeout` / `deviated`，但 §2.7 没有写它们的写入方 | 已注明：`timeout` 由 `advance.ts` 在 `timeoutTurns` 触顶时写；`deviated` 由 `inspector.ts` 在"客户端声称完成但验收句不满足"时写 |
| **P2-5** | `agent_user_prefs.graph_use` 默认 `1`，容易被读成"图默认开启" | §5 已加一句澄清：**默认值是"用户没有拒绝"，不是"功能已开启"**；功能开关只看 `agent_config.graph.enabled`（默认 false） |
| **P2-6** | `SkipReason` 增了三个 `graph_*`，但没有对应的镜像常量（技能库有 `SKILL_SKIP_REASONS` 供统计页用） | 已补 `GRAPH_SKIP_REASONS` |
| **P2-7** | §11 的未决问题 4 问"`graph_usage_daily` 是否需要 `source` 维度"，而 §5 的主键已经含 `source` | 措辞已统一为"`source` 的**取值集**是否够用" |

| **P2-8** | 校验规则与风险表**共用 `R-GW-*` 前缀**（`validate.ts` 写 "R-GW-1…R-GW-14"，而 §10 的风险表也从 R-GW-1 编到 R-GW-12），实施节点引用 `R-GW-7` 时无法判断指"校验项"还是"风险项" | 校验规则改用 **`V-GW-1…V-GW-14`**（§2.2 与 §4 第 3 行两处同步）；风险表保持 `R-GW-*` |

### 明确判定为"不是问题"的三处（评审时曾怀疑，核实后撤回）

1. **"加 8 张表会不会破坏 `readme-contract.test.ts`"** —— 该测试是动态断言（自数表数与路由数），
   所以 §10 R-GW-11 的处置（改 README 与 `.claude-index`、不改测试）是对的。
2. **"`request_logs` 不加列会不会看不见图"** —— 不会。`agent_applied` 的 `w1` 段 + `graph_events`
   已足够回答"这次注入带没带图"，而加列会让 31 列契约测试与 README 表格同时漂移，取舍正确。
3. **"平台模板发布即全员开启"** —— §11 问题 3 已显式留给产品，不属于本轮缺陷。

---

## 1. 概述

AragonRouter 已经有三层"平台侧替客户端的 Agent 做事"的能力：凭证与模型的**路由**（用哪个上游）、
**技能库**（把"怎么做"的卡片送进去）、**能力感知**（把"平台有什么能力"的卡片送进去）。
缺的是**过程**：当一件事需要分五步、中间要判条件、某个节点要人确认时，今天的注入只能给"提示"，
给不了"流程"。图工作流补的正是这一层——它是**可编排、可断点续跑、可观测、可版本化**的执行计划，
而不是又一段系统提示词。

第二个动机是**触发权归平台**。用户的 Agent 往往不知道自己撞上了一个多步流程；
如果让客户端的提示词自己决定"现在该进入流程第 3 步"，那就变成了不可审计的自由发挥。
本项目把触发与推进的判断权留在平台侧：先由确定性的检索给候选，
再由**监察 Agent**（快速模型）给出"命中 / 未命中 + 置信度 + 当前节点"的结构化判决，
判决与推进全部落 `graph_events` / `graph_run_steps`（只存 id、分数与枚举结果，**不存对话正文**）。
客户端只负责"照着注入的节点说明干活"，以及（可选地）回报一句"这一步做完了"。

最后一条产品边界：图**永远不能变成拖垮转发的东西**。沿用 Agent 层与媒体面已有的纪律——
任何一步失败一律 fail-open 原样转发，绝不让用户因为平台侧的编排逻辑而拿到 5xx；
默认全部关闭；单次请求注入有硬预算；每轮最多前进一个节点；跑飞的运行有硬上限（`maxTurnsPerRun`）。
稳态下（图未命中）请求体、响应头、日志行与升级前**逐字节一致**。

---

## 2. 技术设计

### 2.1 一句话架构

```
relay() ─► beginAgentTurn()                     pipeline.ts:561（唯一入口，已存在）
             │
             ├─ resolveAgentPlan()  ──► plan.graph        policy.ts:179（新增 graph 判决）
             │
             ├─ takeGraphPending()  ──► 上轮监察 Agent 交接的「下个节点」   graph/pending.ts（照 reflection/pending.ts）
             │
             ├─ inject()                                     pipeline.ts:273（新增 planGraph 一步）
             │    │
             │    ├─ graphTrigger()  ──► 确定性检索 → 监察 Agent 判决      graph/trigger.ts
             │    └─ assembleInjection({... graph })         inject/assemble.ts:83（新增一个入参）
             │         └─ composeInjection → renderEnvelope → injectEnvelope
             │              （新增 `<aragon_graph v="gw-v1">` 段）          inject/blocks.ts:182 / tail.ts:78
             │
             └─ tap() ─► finishAgentTurn()                   pipeline-finish.ts（新增 graph 监察与推进）
                            └─ advanceRun()  条件 UPDATE，靠 changes 判输赢   graph/advance.ts
```

### 2.2 分层与模块图（`src/lib/agent/graph/`）

| 层 | 模块 | 职责 | 不许做的事 |
|---|---|---|---|
| 词表 | `types.ts` | `GraphDefinition` / `GraphNode` / `GraphEdge` / `GraphRunStatus` / `GraphStepOutcome` 等领域类型 | 不 import 任何运行时模块 |
| 词表 | `view-types.ts` | 线上形状（DTO）与枚举词表，控制台镜像的对照源 | 不 import 运行时 |
| 校验 | `validate.ts` | 纯函数：结构、环、可达性、长度、条件边兜底（**V-GW-1…V-GW-14**，【v2 修订 / P2-8】改前缀以与风险表的 `R-GW-*` 区分） | 不碰数据库 / 网络 / 时钟 |
| 编译 | `compile.ts` | `GraphDefinition` → 单节点 `NodeBrief`（进入信封的文本） | 不读环境变量 |
| 仓储 | `repository.ts` | 显式列清单读写，列表 / 分页 / `total` | 不返回 `definition_json` 以外的敏感列 |
| 仓储 | `crud.ts` | 建档 / 改档 / 删档 / 状态机（draft / published / archived） | 不直接写 `graph_events`（走 `events.ts`） |
| 仓储 | `revisions.ts` | 最近 20 版快照、回退（回退本身再写一版） | 不删旧版本 |
| 检索 | `select.ts` | 候选 = 已发布 ∪ 本人；256 维哈希向量 + 词法打分（复用 `gene/hashvec` 的 `embed()` 与 `gene/tokenize`） | 不跨 `owner_user_id` 取行 |
| 检索 | `triggers.ts` | 触发条件（关键词 / 模型范围 / 档位范围 / 优先级）CRUD | 不解密任何东西 |
| 触发 | `trigger.ts` | 候选提名 → 监察 Agent 判决 → 命中记 `graph_events` | 不在失败时抛错（一律 fail-open） |
| 监察 | `inspector.ts` | 一轮结束后判定"这步做完了吗"，写 `graph_run_steps` | 不改 `graph_workflows` |
| 推进 | `advance.ts` | 条件边求值 + 单节点推进（条件 `UPDATE`） | 一轮推进超过 1 个节点 |
| 推进 | `pending.ts` | 「下一轮要接上的节点」的取下 / 放回（请求没到上游就放回） | 跨 `conversationKey` 复用 |
| 运行 | `runner.ts` | `graph_runs` / `graph_run_steps` 的读写与终态判定 | 不写对话内容 |
| 运行 | `events.ts` | `graph_events` 旁路追加（永不抛） | 依赖外键 |
| 自动规划 | `planner.ts` | 自然语言 → 草稿图（快速模型，严格 JSON）+ 自修复 | 不直接发布，不落库前不校验 |
| 自动规划 | `plan-jobs.ts` | 规划任务队列（`queued`/`running`/`succeeded`/`failed`） | fire-and-forget 不带 `.catch()` |
| 复用 | `adopt.ts` | 平台模板 → 本人副本（**复制不是引用**） | 复制附件（本轮无附件） |
| 复用 | `transfer.ts` | 导入 / 导出 JSON（≤ 128 KiB，逐节校验） | 接受未校验的 `definition`
| 观测 | `usage.ts` | `graph_usage_daily` 聚合（无 `user_id`） | 存内容 |
| 边界 | `errors.ts` | `GRAPH_ERROR_STATUS` 穷举码表（12 个稳定 code） | 与 `AGENT_ERROR_STATUS` 混表 |
| 边界 | `api.ts` | `withGraphMember` / `withGraphAdmin`：**薄封装**既有 `withAgentMember` / `withAgentAdmin`，只负责把 `GraphError` 转成 `AgentError` | 复制 `http.ts` 的既有实现；把域错误漏成 500 |

模块图（无环）：`types ─► view-types`；`validate · compile · transfer` 只依赖 `types`；
`repository ─► validate`；`crud ─► repository · revisions · events`；`select ─► repository`；
`trigger ─► select · triggers · planner 的 fast 通道`；`advance ─► runner · compile`；
`http ─► errors`。**`graph/*` 绝不 import `proxy.ts` / `route-relay.ts`**（与 `egress/` 同一条纪律）。

对外越界只有：`@/lib/agent/fast/*`（快速模型）、`@/lib/agent/gene/hashvec`
（`embed()` 与 `VEC_DIM = 256`，**共用同一个常量定义，graph 侧绝不另写一份**）、
`@/lib/agent/gene/tokenize`、`@/lib/agent/bookkeeping` / `skips` / `counters`（记账与跳过）、
`@/lib/agent/http`（`withAgentMember` / `withAgentAdmin` / `readCappedText`，**复用不复制**）、
`@/lib/crypto` / `env` / `db` / `logs` / `users`。

**【v2 修订 / P0-4】** v1 此处写的 `@/lib/agent/skills/vector` 在仓库中不存在；技能库自己也是从
`gene/hashvec` 取向量（`src/lib/agent/gene/hashvec.ts:3` 是全仓唯一的哈希向量实现）。
引用不存在的模块会让实施节点在 WP-GW-3 第一行就编译失败。

### 2.3 图模型（`definition_json` 的形状）

```ts
export interface GraphDefinition {
  version: 1;                 // 形状版本，递增时旧图仍可读（迁移在 compile 侧）
  entryNodeId: string;        // 必须等于某个 node.id
  nodes: GraphNode[];         // 3..32
  edges: GraphEdge[];         // 0..64
  variables: GraphVariable[]; // 0..8
}

export type GraphNodeKind =
  | 'entry'      // 入口，无入边，1 个出边
  | 'step'       // 普通执行节点
  | 'branch'     // 条件分支，出边 ≥ 2，必须有 always 兜底
  | 'tool'       // 需要客户端调工具（注入里点名可用工具，不假设具体工具名）
  | 'approval'   // 需要人确认，出边必须恰好两条：approved / rejected
  | 'join'       // 汇聚，入边 ≥ 2
  | 'end';       // 终态，无出边，至少 1 个

export interface GraphNode {
  id: string;          // 'n_' + 8 hex
  kind: GraphNodeKind;
  title: string;       // ≤ 80
  purpose: string;     // ≤ 400，一句话目标（进信封）
  instruction: string; // ≤ 1200，节点正文（进信封）。【v2 修订 / P0-2】
  doneWhen: string;    // ≤ 400，「什么算做完」的验收句（进信封）
  budgetUnits: number; // 60..2400，编译时的预算申报（单位见 §2.5.1）
  maxVisits: number;   // 1..5，防回边跑飞
  timeoutTurns: number;// 1..10，超过就标 timeout 并走兜底边
  ui?: { x: number; y: number }; // 纯展示坐标，不参与校验、不参与注入、不进向量
}

export interface GraphEdge {
  id: string;          // 'e_' + 8 hex
  from: string;
  to: string;
  label: string;       // ≤ 40，人类可读的边名（进信封的 then 行）
  when: GraphCondition | null; // null = 无条件
}

export interface GraphCondition {
  op: 'always' | 'eq' | 'contains' | 'in' | 'gt' | 'judge';
  left: string;    // 'vars.<name>' | 'last.user' | 'step.outcome'
  right: string;   // 比较值，逗号分隔视作数组（op='in'）
  // op='judge' 时由监察 Agent 对该边 label 做一次二选一，且**全图每轮最多一次**
}
```

**为什么节点正文进信封、整张图不进：** 一张 8 节点的图编译后约 3–5 KB；把整张图塞进每一轮，
既超预算也会让模型"跳步"。只送**当前节点 + 下一跳的两个候选**（`then` 行），
是 EA `nodeContextBudget` 的核心结论，也是我们把 `graphUnits` 定在 700 单位的依据。

### 2.4 触发：确定性提名 + 监察 Agent 判决（两段式）

需求明确"图工作流是否触发，仍然是通过平台侧的【反思/监察】的另一个 Agent 来感知并触发的"。
因此 `graph/trigger.ts` 是**两段式**，缺一不可：

1. **确定性提名（零成本、可解释）**
   候选 = `status='published' AND enabled=1` **且** 作用域命中（`owner_user_id = plan.userId` ∪ `scope='platform'`）
   **且** 档位允许（`graph_workflows.tiers_json` 为 NULL 或含 `plan.tier`，**管理员旁路**）
   **且** 模型范围命中（`models_json` 为 NULL 或含 `plan.modelKey`）。
   再用 `select.ts` 的 256 维哈希向量 + 词法打分取 top-K（`graph.triggerTopK`，默认 3）。
   **作用域判定必须落在 SQL 的 `WHERE` 里**，不许在内存里 `row.owner_user_id === userId` 过滤
   （这条纪律来自媒体面 `ownership.ts` 的静态扫描测试，`tests/unit/media/ownership.test.ts` 会扫 `src/lib/media`；
   graph 侧按同样风格加一条扫描，见 AC-GW-21）。

   **【v2 修订 / P0-1 / 档位闸门不走 `agent_tier_grants`】** v1 写的是"`agent_tier_grants` 里 `feature='graph'`"，
   这在本仓库**做不到**：该表的 `feature` 列带
   `CHECK (feature IN ('reflection','gene','memory'))`（`src/lib/agent/schema.ts:24-29`），
   写入 `'graph'` 会被 SQLite 直接拒绝；而 SQLite 无法用 `ALTER` 增量放宽 CHECK，
   想加值只能重建表——那是一次高风险迁移，且会牵动既有三档矩阵的 8 条断言。
   因此档位闸门**改为落在图自己的行上**：`graph_workflows.tiers_json`（NULL = 全部档位），
   判定形状与技能库 `src/lib/agent/skills/select.ts:66-69` **逐行同形**，
   并且同样遵守"管理员绕过一切矩阵"的既有惯例（那里第 68 行的注释就是这条）。零迁移、零新表。
2. **监察 Agent 判决（结构化、有界）**
   - 提名分数 < `graph.triggerImmediateScore`（默认 55）→ **不立即调用模型**，只写
     `graph_events(kind='nominated', detail={score, workflowId})`，并把候选放进 `graph/pending.ts`；
     下一轮的监察拍（`reflection/cadence.ts` 的节奏）再判定。这是延迟路径，用来保证首字延迟不受影响。
   - 分数 ≥ 阈值 → 立即判定：`callFastModelUnguarded` 走 `fast/`，**严格 JSON**：
     `{ "match": boolean, "workflow": string | null, "confidence": 0..1, "node": string | null }`。
     超时 2 s（`GRAPH_TRIGGER_TIMEOUT_MS`），解析失败 / 超时 / 熔断器打开 → 当作 `miss`，
     `skipCounters().record('graph_trigger_miss')`。
   - 判决结果**永不**直接来自用户文本：模型只输出 id 与分数，`graph_events.detail` 也只存 id 与分数。

**单次请求的否决顺序（`policy.ts` 的 `decideGraph`，照 `decideSkill` 的形状）：**
`config.graph.enabled` → `x-aragon-graph: off`（记 `graph_header_off`）→ `prefs.graphUse`（记 `graph_user_off`）
→ `agent_tier_grants` 档位（记 `tier_denied`）→ `retrieveTopK > 0`。
这个判决**不依赖**快速模型是否可用（与 `decideCapability` 同理）：模型不可用时图依然可以"只按确定性提名"走延迟路径。

### 2.5 注入：新增一个信封段

`inject/blocks.ts:173` 的 `blockVersion({org, cap, skill})` 已有 4 个版本字面量（skills 那轮加到 5），
本轮新增第 6 段，**版本标签追加在末尾**，旧段顺序一个字节不动：

```ts
export function blockVersion(flags: {
  org: boolean; cap: boolean; skill?: boolean; graph?: boolean;
}): string; // 'gw-v1' 追加在最后
```

`BlockContent` 增加 `graph: GraphLine | null`，`SkillLine`（`blocks.ts:84`）旁边新增同形的 `GraphLine`：

```ts
export interface GraphLine {
  runId: string;      // 'r_' + 8 hex
  nodeId: string;
  workflowTitle: string; // ≤ 80
  stepIndex: number;  // 1-based，展示为 2/5
  stepTotal: number;
  purpose: string;
  instruction: string;
  doneWhen: string;
  then: { label: string; toTitle: string }[]; // ≤ 3，只给下一跳的名字，不给全文
}
```

渲染形状（`renderEnvelope`，`blocks.ts:182`）：

```
<aragon_graph v="gw-v1" run="r_3f9c1b2a" node="n_8a1d" step="2/5">
workflow: 发布前复核
goal: 把修改稿过一遍事实核对，只改事实错误
do: …
done-when: 每条事实断言都有出处，没有出处的已标 [unverified]
then: 通过 -> 「汇总成清单」 / 被阻塞 -> 「回头找作者确认」
</aragon_graph>
```

**预算**（`inject/budget.ts` 新增 `graphUnits` 子池，默认 **1600**；【v2 修订 / P0-2】v1 写 700，中文装不下）：
- 现有保留地板（genes / memory / guidance 的 `pinnedReserve()` 一类）**一个都不许动**；
  graph 段是"最后才抢"的子池，放不下就整段跳过并记 `degraded{kind:'graph', reason:'budget'}`，
  与技能卡片"先降紧凑形再整条跳过"同一套降级语义。
- 段内自适应：`graphUnits < 520` 时降为"只给 `goal` + `done-when`"的紧凑形（320 单位）；再放不下就整段丢失并计数。

#### 2.5.1 预算单位换算（**实施前必须读，P0-2 的根因**）

仓库的预算是**字符单位**，不是 token，且非 ASCII 字符记 **2 分**：

```
units(text) = ascii 字符数 + 2 × 非 ASCII 字符数      // AGENT_LIMITS.NON_ASCII_UNITS = 2
```

（`src/lib/agent/limits.ts:46`。这是"中文不能被当成三倍便宜"的既有决定，本轮不推翻。）

因此 `graphUnits = 700` 对**纯中文**节点只等于约 **350 字符**，而 v1 又允许单个 `instruction`
写 4000 字符——两者不可能同时成立，后果是线上图段**每轮都降级、最终整段丢弃**，
功能等于没上线。v2 的数值全部按"中文最坏情况"反推：

| 项 | v1 | **v2** | 反推依据 |
|---|---|---|---|
| `graphUnits`（正常形） | 700 | **1600** | 信封头部 + `workflow` + `goal` + `do` + `done-when` + `then` 行 ≈ 780 单位（纯中文），再留 2 倍余量给长指令 |
| 紧凑形阈值 / 上限 | 220 / — | **520 / 320** | 只留 `goal`(≤400字) + `done-when`(≤400字) 时约 300 单位 |
| `instruction` 上限 | 4000 字符 | **1200 字符** | 1200 纯中文 = 2400 单位，已超正常形；**实际进信封的只有前 600 字符**（1200 单位），其余留给紧凑形与降级 |
| `budgetUnits` 申报区间 | 40..600 | **60..2400** | 与该节点真实可占单位同量级，申报才有意义 |
| `purpose` / `doneWhen` | 400 | 400（不变） | 400 纯中文 = 800 单位，两者合起来正好吃掉正常形的一半，故不再放宽 |

**硬规则（`compile.ts` 必须实现，AC-GW-35 反向断言）：** 正常形至少要装得下
`purpose` + `doneWhen` + `instruction` 的前 600 字符；装不下时**先截 `instruction`（截断处加 `…`），
再降紧凑形，最后才整段丢弃**——顺序写死，不许直接丢弃。

**计数与可观测**（沿用既有三段）：
- `AppliedCounts` 增加 `graph?: number`（0 或 1）。
  **位置写死（【v2 修订 / P1-4】，`pipeline.ts:184-197` 的既有顺序是 `r,o,c,s,g,m`）：**
  `appliedCode()` 的 `w1` 段插在 **`c` 之后、`s` 之前**，即新顺序 `r, o, c, w, s, g, m`；
  `headerValue()`（`pipeline.ts:207-225`）的 `graph=1` 插在 **`skill=` 之后、`triage=` 之前**。
  示例 `r1w1s2g1` 在新顺序下**合法**，可以照旧使用；AC-GW-17 的 8 个组合断言按新顺序写。
- 活动流注入行 `detail.graph = {workflowId, nodeId, runId, units, form}`（`inject` 行，**不存正文**）。
- `graph_usage_daily` 记 `triggers / injections / advanced / completed / abandoned / unmet`（**无 `user_id`**，180 天）。

### 2.6 与 EA（`M:\takoAI\EcritisAgent`）的取舍

| EA 模块 | 借什么 | 为什么不照搬 |
|---|---|---|
| `graphValidator.ts` | 校验项清单（环、孤儿节点、入口/终态唯一、条件边兜底） | 它的错误形状绑自己的 i18n 键；我们改成稳定 `code` + 中文/英文词典 |
| `graphCompiler.ts` | "只送当前节点的上下文"这一编译思想 | 它编译成 prompt 段落给自家 chat 面板；我们编成信封段 |
| `graphResume.ts` / `graphRunRegistry.ts` | 断点续跑、单飞注册表 | 我们是**无状态多进程网关**，续跑必须落库（`graph_runs.current_node_id` + 条件 UPDATE），不能靠进程内注册表 |
| `nodeContext/*` | 上下文预算与"节点事实收集"的分层 | EA 有工作区文件可读；网关这边只有对话，预算按 token 单位算，不按文件 |
| `graphAgentTools.ts` / 工具白名单 | "节点可声明需要工具" | 网关不知道客户端有什么工具，只能**点名能力、不点名具体工具** |
| `uploads/*`、`chat/*`、`use*.ts` | 不借 | 与"平台侧注入"无关，且引依赖 |
| `graphWorkflowDb.ts` | 表设计参考 | 我们是 `node:sqlite` 单文件 + 幂等 DDL + 增量补列，惯例完全不同 |

**唯一强借鉴的一条不变量：** 同一 `conversationKey` 同时只能有一个 `active` run（EA 的 `graphRunRegistry` 单飞）。
我们用部分唯一索引在库层钉死它，见 §5。

### 2.7 运行状态机与推进规则

```
pending ──► active ──► completed
                 ├──► abandoned   （会话被改写 / 超时 / 用户显式放弃 / 新图接管）
                 └──► failed      （节点 `timeoutTurns` 连超且无兜底边）
```

**推进顺序（`graph/advance.ts`，每轮只走一步）：**

1. **客户端显式上报优先**：`POST /api/v1/graphs/runs/{runId}/events`（body `{outcome, note?}`，
   `outcome ∈ ok | blocked | skipped`）。这是"能调 HTTP 的 Agent"的快速通道。
2. 否则平台推断：`pipeline-finish.ts` 在拿到上游 2xx 与 tap 的解析结果后调
   `advanceRun({runId, turnOutcome})`，由 `inspector.ts` 判 `stepComplete`（快速模型，严格 JSON，
   2 s 超时；失败即视为"未完成"，本轮不推进——宁可慢一步，不可乱步）。
3. 条件边求值：`op ∈ {always, eq, contains, in, gt}` 用确定性求值，**不调用模型**；
   只有 `op='judge'` 的边才用快速模型对边 `label` 做二选一，且**全图每轮最多一次**（`judgeBudget`）。
4. 找不到可走边（条件都不满足且无 `always` 兜底）→ run 标 `failed`，`graph_events(kind='stuck')`，
   **本轮请求照常返回**（fail-open 只作用于注入，不作用于用户的响应）。
5. 每次推进都是一条条件写，靠 `changes` 判输赢（照 `media_jobs` 的既有写法）：

```sql
UPDATE graph_runs
   SET current_node_id = ?, steps_done = steps_done + 1, updated_at = ?
 WHERE id = ? AND status = 'active' AND current_node_id = ?
```

6. **硬上限**：`steps_done >= maxTurnsPerRun`（默认 40）→ `abandoned` + `graph_events(kind='run_capped')`。

#### 2.7.1 接管与收敛（**P0-3 的修复，实施时不许省略**）

单飞约束（§5 的部分唯一索引 `UNIQUE(conversation_key, workflow_id) WHERE status IN ('pending','active')`）
只说了"库里钉死"，v1 **漏了旧 run 卡住时怎么开新 run**。这个洞在生产上会以最坏的方式出现：
客户端完全不理会注入时，那张图的 run 会长期停在 `active`（既没人上报完成、也没触发 `maxTurnsPerRun`），
此后**同一会话再想跑同一张图，插入就被唯一索引挡住**——而 fail-open 纪律让这个错误静默吞掉，
用户看到的是"这张图再也跑不起来"。因此开新 run 必须是**先收敛、再插入**：

```
1. 条件 UPDATE 收敛旧 run：
   UPDATE graph_runs SET status='abandoned', end_reason='superseded', ended_at=?
    WHERE conversation_key=? AND workflow_id=? AND status IN ('pending','active')
2. 再 INSERT 新 run。
3. 若仍撞唯一索引（并发双开同一张图）→ **重试一次**步骤 1+2。
4. 再失败 → 记 graph_events(kind='advance_error', detail={stage:'claim'}) 并
   **本轮不注入**（降级为稳态），绝不把错误抛给用户的请求。
```

`Superseded` 是**正常收敛**而不是故障：它同时在 `graph_events` 里留一条 `abandoned`，
`end_reason='superseded'`，让"这张图为什么从头开始"在时间线上有答案。
`end_reason` 枚举因此定为：`capped | stale | stuck | user | superseded | error`。

**陈旧运行的判定**（照 `pipeline.ts:156-169` 的 `takeNeeds` 写法）：
`pending.ts` 存的候选带 `arrivalHash`；下一轮取用时若与 `capabilityStates().get(convKey).arrival?.hash` 不一致，
说明历史被改写或已换任务 → 放回失败，记 `skipCounters().record('graph_stale')`，run 标 `abandoned`。

### 2.8 自动规划（自然语言 → 草稿图）

对应需求里"支持图工作流的 Agent 自动规划"。**永不直接发布**，流程同技能库网页导入的"快照 + 用户确认"：

```
POST /api/me/graphs/plan  {intent, constraints?}
  → graph_plan_jobs 一行（queued）+ 立即返回 202 {data:{jobId}}
  → planner.runner 自带 .catch()（Node 22 未处理拒绝会杀进程，这里绝不能 fire-and-forget）
  → 快速模型（严格 JSON，≤ 8000 ms）→ 草稿
  → validate.ts 逐项校验；不通过则一次**自修复**（把错误清单回喂，只修一次）
  → 仍不通过 → failed + GRAPH_PLAN_FAILED
  → 通过 → status='succeeded'，draft 落 job 行（已校验的干净草稿），**不落 graph_workflows**
GET  /api/me/graphs/plan/{jobId}   → 轮询
POST /api/me/graphs/plan/{jobId}/apply → 落成 draft 图（用户点"用这张"才发生）
```

草稿的 token 用量写进 job 行（`prompt_tokens` / `completion_tokens`），与 `skill_import_jobs` 同形；
**模型原话不外落**，只存校验后的结构。

---

## 3. 关键代码路径（顺序）

### 3.1 一次命中图的请求

1. `relay()` 组装 `BeginInput` → `beginAgentTurn`（`pipeline.ts:561`）。
2. `resolveAgentPlan`（`policy.ts:179`）返回 `plan.graph: boolean`（新增）。
3. `noteTaskArrival` → `takeNeeds` → `takeGraphPending`（新增，等价于 `takeReview` 的位置）。
4. `inject()`（`pipeline.ts:273`）：
   - `planCapability`（既有）不变；
   - **新增 `planGraph(parts, parked, extra)`**：自己的 `try/catch`，失败只丢图，记 `inject_error`；
   - `assembleInjection({..., graph})` → `composeInjection` → `renderEnvelope` → `injectEnvelope`。
5. `counts` 增加 `graph: budget.graph ? 1 : 0`；`appliedCode` / `headerValue` 自然带上 `w1` / `graph=1`。
6. `recordInjection` 增加 `detail.graph`；`recordGraphHints` 累加 `graph_usage_daily`。
7. `tap()` → 上游 2xx → `markDelivered`（既有）→ `finishAgentTurn`：
   新增 `advanceRun`（§2.7），全程 `try/catch`，失败只写 `graph_events(kind='advance_error')`。
8. 上游非 2xx → `parkAgain(parked)`：**图 pending 也要放回**（`Parked` 增加 `graph` 字段）。

### 3.2 一次未命中的请求（稳态，99% 的请求）

`config.graph.enabled === false`，或没有候选、或监察 Agent 判 miss：
`plan.graph === false` → `planGraph` **立即返回 `NO_GRAPH` 且不产生任何 IO** →
`assembleInjection` 的 `composition.text` 与升级前完全一致（同一批基因/记忆/技能）→
`applied` 不含 `w` 段 → 不写任何 `graph_*` 表（`graph_events` 的 `nominated` 是**仅有**的例外，
且只在有候选时写，用于给管理员看"为什么没触发"）。

### 3.3 一次预览（零副作用）

`POST /api/me/graphs/{id}/simulate {message, protocol}` → 走**同一个** `assembleInjection`
（这正是 `assemble.ts:78-82` 注释里"成员在 Preview 里看到的，就是线上会注入的"那条纪律），
返回 `{data:{envelopeText, units, degraded, wouldTrigger, node}}`，
不写 run、不推进、不动计数、不碰上游。

---

## 4. 文件 / 模块变更计划

> 路径相对仓库根。★ = 新建；✎ = 修改。**未列出的文件一律不动。**

| # | 文件 | 意图 |
|---|---|---|
| 1 | ★ `src/lib/agent/graph/types.ts` | 领域类型与枚举（含 `GraphRunStatus` / `GraphStepOutcome`） |
| 2 | ★ `src/lib/agent/graph/view-types.ts` | DTO 形状，控制台镜像的对照源 |
| 3 | ★ `src/lib/agent/graph/validate.ts` | **V-GW-1…V-GW-14** 纯函数校验（【v2 修订 / P2-8】v1 误用 `R-GW-*` 前缀，与风险表撞名），返回 `{code, path, message}` |
| 4 | ★ `src/lib/agent/graph/compile.ts` | 定义 → 单节点 `GraphLine`，含紧凑形降级 |
| 5 | ★ `src/lib/agent/graph/repository.ts` | 显式列清单、分页、`total`、按作用域取行（作用域在 SQL 里） |
| 6 | ★ `src/lib/agent/graph/crud.ts` | 建档 / 改档（乐观锁 `revision`）/ 删档 / 状态机 |
| 7 | ★ `src/lib/agent/graph/revisions.ts` | 最近 20 版，回退再写一版 |
| 8 | ★ `src/lib/agent/graph/triggers.ts` | 触发条件 CRUD 与归一化 |
| 9 | ★ `src/lib/agent/graph/select.ts` | 候选集 + 向量/词法打分（复用 skills 的向量实现） |
| 10 | ★ `src/lib/agent/graph/trigger.ts` | 两段式触发：提名 → 监察 Agent 判决（fail-open） |
| 11 | ★ `src/lib/agent/graph/inspector.ts` | 一轮结束的"这步做完了吗"判定（严格 JSON） |
| 12 | ★ `src/lib/agent/graph/advance.ts` | 条件边求值 + 单步推进（条件 UPDATE） |
| 13 | ★ `src/lib/agent/graph/pending.ts` | 下轮节点的取/放回，带 `arrivalHash` 陈旧判定 |
| 14 | ★ `src/lib/agent/graph/runner.ts` | `graph_runs` / `graph_run_steps` 读写、终态 |
| 15 | ★ `src/lib/agent/graph/events.ts` | `graph_events` 旁路追加（永不抛） |
| 16 | ★ `src/lib/agent/graph/planner.ts` | 自然语言 → 草稿图 + 一次自修复 |
| 17 | ★ `src/lib/agent/graph/plan-jobs.ts` | 规划任务队列（自带 `.catch()` 的 runner） |
| 18 | ★ `src/lib/agent/graph/adopt.ts` | 平台模板 → 本人副本（复制不引用） |
| 19 | ★ `src/lib/agent/graph/transfer.ts` | 导入 / 导出 JSON（≤ 128 KiB，逐节校验） |
| 20 | ★ `src/lib/agent/graph/usage.ts` | `graph_usage_daily` 聚合与 180 天保留 |
| 21 | ★ `src/lib/agent/graph/errors.ts` | `GRAPH_ERROR_STATUS` 12 个稳定码 |
| 22 | ★ `src/lib/agent/graph/api.ts` | `withGraphMember` / `withGraphAdmin` / `readCappedJson`（**薄封装**既有 `withAgentMember` / `withAgentAdmin`，不复制实现；【v2 修订 / P1-1】v1 叫 `http.ts`，与 `src/lib/agent/http.ts` 撞名） |
| 23 | ★ `src/lib/agent/graph/limits.ts` | `GRAPH_LIMITS`（独立前缀，绝不复用 `SKILL_LIMITS` / `AGENT_LIMITS` 的项） |
| 24 | ★ `src/lib/agent/graph/index.ts` | 只做重导出（照 `media/index.ts`） |
| 25 | ★ `src/lib/agent/graph/schema.ts` | `GRAPH_SCHEMA_DDL` + `GRAPH_ADDITIVE_COLUMNS`（8 张表） |
| 26 | ✎ `src/lib/agent/schema.ts` | `AGENT_SCHEMA_DDL` 末尾拼接 `GRAPH_SCHEMA_DDL`；增量列数组拼接 |
| 27 | ✎ `src/lib/agent/config.ts` | `GraphConfig` + `DEFAULT_AGENT_CONFIG.graph` + `clampAgentConfig` 的夹取 |
| 28 | ✎ `src/lib/agent/types.ts` | `AgentPlan.graph: boolean`；`SkipReason` 增 `graph_header_off` / `graph_user_off` / `graph_master_off`，并补镜像常量 **`GRAPH_SKIP_REASONS`**（照 `SKILL_SKIP_REASONS` 的形状，供管理统计页把"为什么没触发"翻成人话；【v2 补 / P2-6】v1 只加了码没加镜像数组） |
| 29 | ✎ `src/lib/agent/policy.ts` | 新增 `decideGraph`（照 `decideSkill` 的形状），并入 `active` 判定 |
| 30 | ✎ `src/lib/agent/pipeline.ts` | `Parked.graph`、`planGraph`、`AppliedCounts.graph`、`appliedCode` 的 `w1`、`headerValue` 的 `graph=1`、`recordInjection` 的 `detail.graph` |
| 31 | ✎ `src/lib/agent/pipeline-finish.ts` | 新增 `advanceRun` 调用（全程 try/catch） |
| 32 | ✎ `src/lib/agent/inject/assemble.ts` | `AssembleInput.graph`、`Assembly.graph`、limits 增 `graphUnits` |
| 33 | ✎ `src/lib/agent/inject/compose.ts` | `Composition.graph` 与预算分配（子池最后抢） |
| 34 | ✎ `src/lib/agent/inject/blocks.ts` | `GraphLine`、`blockVersion` 追加 `graph` 位、`renderEnvelope` 新段 |
| 35 | ✎ `src/lib/agent/inject/budget.ts` | `graphUnits` 子池 + 紧凑形降级 + `degraded{kind:'graph'}` |
| 36 | ✎ `src/lib/agent/prefs.ts` | `graph_use` 列：DDL 建表体、增量列数组、`readPrefs`、`writePrefs` 的 INSERT 与 `ON CONFLICT`、`prefsDto` 六处齐改 |
| 37 | ✎ `src/app/api/me/agent/prefs/route.ts` | `BOOLEANS` 白名单加 `graphUse` |
| 38 | ✎ `src/lib/agent/turn-types.ts` | `TurnExtra` 增 `graph`（跨段交接用） |
| 39 | ★ `src/app/api/me/graphs/route.ts` | 成员图列表 / 新建 |
| 40 | ★ `src/app/api/me/graphs/[id]/route.ts` | 读 / 改（乐观锁）/ 删 |
| 41 | ★ `src/app/api/me/graphs/[id]/state/route.ts` | 发布 / 归档 / 启停 |
| 42 | ★ `src/app/api/me/graphs/[id]/validate/route.ts` | 零副作用校验（编辑器实时用） |
| 43 | ★ `src/app/api/me/graphs/[id]/simulate/route.ts` | 零副作用预览（走同一个 `assembleInjection`） |
| 44 | ★ `src/app/api/me/graphs/[id]/revisions/route.ts` | 版本列表与回退 |
| 45 | ★ `src/app/api/me/graphs/[id]/triggers/route.ts` | 触发条件读写 |
| 46 | ★ `src/app/api/me/graphs/[id]/runs/route.ts` | 该图的运行列表 |
| 47 | ★ `src/app/api/me/graphs/runs/[runId]/route.ts` | 单次运行时间线（含每步 outcome） |
| 48 | ★ `src/app/api/me/graphs/plan/route.ts` | 自动规划提交（202 + jobId） |
| 49 | ★ `src/app/api/me/graphs/plan/[jobId]/route.ts` | 规划轮询 |
| 50 | ★ `src/app/api/me/graphs/plan/[jobId]/apply/route.ts` | 草稿落成 draft 图 |
| 51 | ★ `src/app/api/me/graphs/import/route.ts` | 导入 JSON |
| 52 | ★ `src/app/api/me/graphs/[id]/export/route.ts` | 导出 JSON |
| 53 | ★ `src/app/api/me/graphs/templates/route.ts` | 平台模板列表与采纳 |
| 54 | ★ `src/app/api/v1/graphs/route.ts` | 客户端（`ar-` Key）可用的图与触发概览 |
| 55 | ★ `src/app/api/v1/graphs/runs/[runId]/route.ts` | 客户端读当前节点（给能调 HTTP 的 Agent） |
| 56 | ★ `src/app/api/v1/graphs/runs/[runId]/events/route.ts` | 客户端上报 `ok / blocked / skipped` |
| 57 | ★ `src/app/api/admin/graphs/route.ts` | 管理员：全站图列表（含平台模板） |
| 58 | ★ `src/app/api/admin/graphs/[id]/route.ts` | 管理员：读 / 改 / 删任意作用域 |
| 59 | ★ `src/app/api/admin/graphs/[id]/state/route.ts` | 管理员：发布 / 归档 / 强制停用 |
| 60 | ★ `src/app/api/admin/graphs/settings/route.ts` | 全局开关与预算（写 `agent_config.graph`） |
| 61 | ★ `src/app/api/admin/graphs/stats/route.ts` | 触发率 / 完成率 / 放弃率 / 预算丢弃 |
| 62 | ★ `src/app/api/admin/graphs/runs/route.ts` | 全站运行（只回 id、结果码与耗时，**无正文**） |
| 63 | ★ `src/app/console/graphs/page.tsx` | 成员工作台页（`requiresAuth`） |
| 64 | ★ `src/components/console/graphs/GraphsPanel.tsx` | 页签外壳：我的图 / 运行 / 模板 |
| 65 | ★ `src/components/console/graphs/GraphCanvas.tsx` | 手写 SVG 画布（网格、节点卡、贝塞尔边、框选、缩放平移） |
| 66 | ★ `src/components/console/graphs/GraphNodeCard.tsx` | 节点卡（kind 徽标、预算、`doneWhen` 摘要） |
| 67 | ★ `src/components/console/graphs/GraphInspector.tsx` | 右侧检查器（标题 / 目的 / 正文 / 验收句 / 预算 / 上限） |
| 68 | ★ `src/components/console/graphs/GraphEdgeEditor.tsx` | 边与条件编辑（确定性 DSL 下拉，不给自由文本） |
| 69 | ★ `src/components/console/graphs/GraphPalette.tsx` | 节点面板（七种 kind，带一句人话说明） |
| 70 | ★ `src/components/console/graphs/GraphValidationBar.tsx` | 校验条（`code` → 文案，点击定位到节点） |
| 71 | ★ `src/components/console/graphs/GraphSimulatePanel.tsx` | 预览：输入一句话 → 看到真实信封文本 |
| 72 | ★ `src/components/console/graphs/GraphRunTimeline.tsx` | 运行时间线（节点 × outcome × 耗时） |
| 73 | ★ `src/components/console/graphs/GraphPlanDialog.tsx` | 自动规划对话框（意图 → 草稿 → 采纳/丢弃） |
| 74 | ★ `src/components/console/graphs/graph-state.ts` | 纯决策层：校验聚合、可发布判定、空态建议（无 React） |
| 75 | ★ `src/components/console/graphs/graph-layout.ts` | 分层布局（拓扑分层 + 重心排序，纯函数） |
| 76 | ★ `src/components/console/graphs/graph-copy.ts` | 枚举 → 词典键 |
| 77 | ★ `src/components/console/graphs/graph-types.ts` | 控制台镜像类型（与 `view-types.ts` 逐字段的契约测试） |
| 78 | ★ `src/components/console/api/graph.ts` | 浏览器端 API scope（全站唯一 `fetch` 仍在 `transport.ts`） |
| 79 | ★ `src/components/console/api/graph-shapes.ts` | 形状读取器（拒收未知形状） |
| 80 | ✎ `src/components/console/nav.ts` | `NAV_ITEMS` 新增 `/console/graphs`（`requiresAuth`，插在 `/console/skills` 之后、`Routes` 之前，`Workflow` 图标） |
| 81 | ✎ `src/app/console/layout.tsx` 或页面元数据 | 页面标题与面包屑（若沿用现有约定则无需改） |
| 82 | ★ `src/i18n/messages/en/graph.ts` | 英文词典（真相源） |
| 83 | ★ `src/i18n/messages/zh-CN/graph.ts` | 中文词典（键集完全相同） |
| 84 | ✎ `src/i18n/messages/en/index.ts` | 注册 `graph` 命名空间 |
| 85 | ✎ `src/i18n/messages/zh-CN/index.ts` | 注册 `graph` 命名空间 |
| 86 | ✎ `src/i18n/messages/en/docs.ts` | `/console/docs` 增加"图工作流"一节（对外 API 文档与真实能力一致） |
| 87 | ✎ `src/i18n/messages/zh-CN/docs.ts` | 同上 |
| 88 | ✎ `.claude-index/index.md` | 表数、路由数、feature map、新增文件表 |
| 89 | ✎ `README.md` | 新增一节（运维 / 客户接入样例 / 已知限制） |
| 90 | ★ `src/app/api/me/graphs/templates/[id]/adopt/route.ts` | 【v2 补 / P1-2】平台模板 → 本人副本（§6.1 承诺过，v1 文件计划漏了） |
| 91 | ★ `src/app/api/v1/graphs/runs/[runId]/abandon/route.ts` | 【v2 补 / P1-2】客户端显式放弃（§6.2 承诺过，v1 文件计划漏了） |
| 92 | ✎ `src/lib/agent/maintenance.ts` | 【v2 补 / P1-3】在 `runMaintenanceBeat`（`:70-91`）里挂 4 个 `prune*`：`graph/repository`（events 180 天）、`graph/revisions`（留 20 版）、`graph/usage`（180 天）、`graph/plan-jobs`（30 天）；缺了这一步，§5 承诺的所有保留策略都只是空话 |
| 93 | ★ `tests/unit/agent/graph/*.test.ts` | 见第 9 章清单（校验、编译、触发、推进、隔离、迁移、保留策略） |
| 94 | ★ `tests/ui/graph/*.test.tsx` | 画布交互、校验条、预览、导航与 i18n 覆盖 |

> **规模说明：** 8 张表 / **26 个路由处理器** / 22 个领域文件 / 17 个控制台文件
> （【v2 修订 / P1-2】v1 写"24 个路由处理器"，与 §6 的清单对不上。实数为
> §6.1 成员 **16** 个 + §6.2 客户端 **4** 个 + §6.3 管理 **6** 个 = **26** 个路由文件；
> 其中 `GET/PUT trigger` 合一个文件、`GET/POST /api/admin/graphs` 合一个文件），
> 与"平台技能库（7 表 / 28 路由）""AI 媒体能力面（10 表 / 33 路由）"同量级。
> 不建议再压缩：删掉自动规划就丢掉需求里点名的一条；删掉编辑器就只剩"贴 JSON"，`/console/graphs` 也就没有存在的意义。

---

## 5. 数据模型（8 张表，`src/lib/agent/graph/schema.ts`）

沿用仓库铁律：**DDL 内联幂等（`CREATE TABLE IF NOT EXISTS`）+ `ADDITIVE_COLUMNS` 增量补列**；
新增列的索引放进 `ADDITIVE_COLUMN_INDEXES`（等 `ALTER` 之后再建，旧库上 DDL 先于 `ALTER` 执行）。

| 表 | 关键列 | 说明 |
|---|---|---|
| `graph_workflows` | `id`、`scope`(user / platform)、`owner_user_id`（平台行为 NULL，`CHECK ((scope='platform')=(owner_user_id IS NULL))`）、`slug`（同作用域内 `COLLATE NOCASE` 唯一）、`name`(≤80)、`description`(≤400)、`definition_json`、`status`(draft / published / archived)、`enabled`、`pinned`、`models_json`（NULL=全部）、`tiers_json`（NULL=全部）、`tags_json`、`revision`(乐观锁)、`bytes`、`trigger_count` / `run_count` / `completed_count` / `abandoned_count`（聚合计数，进列表页）、`created_by` / `published_by` / `published_at` / `archived_at` | 一张图一行；`definition_json` 是权威，节点/边不拆表（拆了会让"整体替换"变成 32 条写操作，且校验必须看全图） |
| `graph_revisions` | 主键 `(workflow_id, revision)`，`definition_json` 快照 + `name` / `description` / 触发条件快照、`actor`(owner / admin / import / agent / restore)、`note` | 最近 20 版；**文本变了才 +1**，回退本身再写一版 |
| `graph_triggers` | `workflow_id`→`graph_workflows`(级联)、`kind`(keyword / scenario)、`value`(≤120)、`weight`(1–100)、`enabled`、`position` | 每图 ≤ 20 条；关键词进 256 维向量与词法两张表都参与打分 |
| `graph_runs` | `id`、`workflow_id`（**刻意无外键**：图删了运行记录仍要可读）、`workflow_revision`、`conversation_key`、`user_id`、`api_key_id`、`model_key`、`status`(pending / active / completed / abandoned / failed)、`current_node_id`、`steps_done`、`turns_in_node`、`started_at` / `updated_at` / `ended_at`、`end_reason`(capped / stale / stuck / user / **superseded** / error) | **部分唯一索引** `UNIQUE(conversation_key, workflow_id) WHERE status IN ('pending','active')`：同一会话同一图只允许一个在跑的运行（EA 单飞不变量的库层落地）。**【v2 修订 / P0-3】** 唯一索引只解决"不许并存"，**开新 run 前必须先按 §2.7.1 收敛旧 run**（`end_reason='superseded'`），否则卡在 `active` 的僵尸 run 会让这张图再也跑不起来；`end_reason` 因此增 `superseded` 与 `error` 两个值 |
| `graph_run_steps` | 主键 `(run_id, seq)`、`node_id`、`entered_at` / `left_at`、`outcome`(ok / blocked / skipped / timeout / deviated)、`reported_by`(client / inspector)、`edge_id`、`latency_ms` | **只存 id、枚举与耗时，永不存对话正文**（与 `agent_runs` 的纪律一致） |
| `graph_events` | `workflow_id` / `run_id` / `node_id`（均可空）、`kind`(created / updated / published / archived / nominated / triggered / injected / advanced / completed / abandoned / stuck / run_capped / advance_error / plan_applied)、`detail`（已裁剪的 JSON，只放分数与 id）、`actor`、`at` | 审计流，**故意无外键**：图删了历史仍是证据；保留 180 天 |
| `graph_plan_jobs` | `id`、`user_id`、`intent`(≤2000)、`status`(queued / running / succeeded / failed / cancelled)、`draft_json`（**已校验的干净草稿**）、`model_label`、`prompt_tokens` / `completion_tokens`、`error_code` / `error_message`(≤300)、`applied_workflow_id`（可空、**无外键**） | 自动规划任务；30 天留存 |
| `graph_usage_daily` | 主键 `(day, workflow_id, source)`，`nominated` / `triggered` / `injected` / `advanced` / `completed` / `abandoned` / `unmet` | **没有 `user_id`、没有会话键**：擦除用户数据不触碰它，`maintenance` 按 180 天清理 |

**增量列（唯一一处）：** `agent_user_prefs.graph_use INTEGER NOT NULL DEFAULT 1`。
按 `capability_hints` 的既有惯例**两处都写**（`AGENT_SCHEMA_DDL` 的建表体 + `AGENT_ADDITIVE_COLUMNS`），
避免 DDL 与增量数组长期漂移。

**【v2 澄清 / P2-5】** 这个 `DEFAULT 1` 读作"**用户没有拒绝**"，**不是**"功能已开启"。
功能是否生效只看 `agent_config.graph.enabled`（`DEFAULT_AGENT_CONFIG.graph = { enabled: false }`），
与技能库 `skill_use DEFAULT 1` + `skill.enabled: false` 的关系完全一致（`src/lib/agent/config.ts:159`）。
两个开关是 AND 关系，本列只负责成员侧的"我不想用"。

**【v2 澄清 / P2-4】** `graph_run_steps.outcome` 的五个值各有唯一写入方：
`timeout` 由 `advance.ts` 在 `timeoutTurns` 触顶时写；`deviated` 由 `inspector.ts` 在
"客户端声称完成但验收句不满足"时写；`ok` / `blocked` / `skipped` 来自客户端上报（`reported_by='client'`）。
`reported_by='inspector'` 只写 `ok` / `deviated` / `timeout`——两个来源不许互写对方的值。

**不新增的列：** `request_logs` 一格都不加。图的可观测复用既有的 `agent_applied`（`w1` 段）
与 `graph_events` / `graph_run_steps`——加列会让"31 列"的契约测试与 README 表格同步漂移，
而图的信息量与 `agent_applied` 的表达力已经匹配（"这次注入带了一张图"就够了，细节在 `graph_events` 里）。

---

## 6. 接口设计

统一信封沿用 `api-helpers.ts`：`{data}` / `{data, nextCursor}` / `{error:{message, code}}`；
时间一律 epoch 毫秒；成员作用域**恒为本人**（管理员调 `/api/me/**` 同样只看到自己）。
`/api/**` 的错误文案保持英文（同一响应体还被 curl 样例与集成测试读取），控制台只在显示侧映射。

### 6.1 成员（`withGraphMember`）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/me/graphs` | `search` / `status` / `enabled` / `limit`(默认 20，上限 100) / `cursor`；每行带聚合计数与"上次触发时间" |
| POST | `/api/me/graphs` | `{name, description?, definition}` → 201；校验不过 → 400 `GRAPH_VALIDATION` |
| GET | `/api/me/graphs/{id}` | 全量含 `definition` 与 `revision` |
| PATCH | `/api/me/graphs/{id}` | 局部更新；`definition` 出现即整体替换；**必须带 `revision`**，不符 → 409 `GRAPH_CONFLICT`（并发编辑不静默覆盖） |
| DELETE | `/api/me/graphs/{id}` | 恒 204；运行记录与事件保留 |
| POST | `/api/me/graphs/{id}/state` | `{action: publish\|archive\|enable\|disable}`；发布前必须校验通过 |
| POST | `/api/me/graphs/{id}/validate` | `{definition}` → `{ok, issues[{code,path,message}], stats{nodes,edges,depth,maxUnits}}`；零副作用 |
| POST | `/api/me/graphs/{id}/simulate` | `{message, protocol}` → `{envelopeText, units, degraded[], wouldTrigger, node}`；走同一个 `assembleInjection` |
| GET | `/api/me/graphs/{id}/revisions` | 最近 20 版（`revision` / `at` / `actor` / `note`） |
| POST | `/api/me/graphs/{id}/revisions` | `{revision}` 回退（回退本身再写一版） |
| GET/PUT | `/api/me/graphs/{id}/triggers` | 整份替换；`value` 会做敏感词与长度校验 |
| GET | `/api/me/graphs/{id}/runs` | `limit` / `cursor` / `status` |
| GET | `/api/me/graphs/runs/{runId}` | 单次运行：`currentNode` + `steps[]`（outcome、耗时、reported_by） |
| POST | `/api/me/graphs/plan` | `{intent, constraints?}` → 202 `{jobId}` |
| GET | `/api/me/graphs/plan/{jobId}` | `{status, draft?, errorCode?}` |
| POST | `/api/me/graphs/plan/{jobId}/apply` | 草稿 → draft 图（**唯一把草稿变成数据行的入口**） |
| POST | `/api/me/graphs/import` | `{filename, content}`（≤128 KiB，非 UTF-8 → 400）；返回 draft |
| GET | `/api/me/graphs/{id}/export` | `text/json` 附件 |
| GET | `/api/me/graphs/templates` | 平台已发布模板（`pinned` 优先） |
| POST | `/api/me/graphs/templates/{id}/adopt` | 复制成本人副本（**复制不引用**，后续平台改动不同步） |

### 6.2 客户端（`ar-` Key 或会话 Cookie，`withGraphCaller`）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/v1/graphs` | 这个调用者此刻可用的图：`{id, name, status, triggers{mode}, lastRun}`；**绝不含他人图、不含上游/凭证** |
| GET | `/api/v1/graphs/runs/{runId}` | 当前节点 + 已完成步数 + 可选下一步（给能调 HTTP 的 Agent） |
| POST | `/api/v1/graphs/runs/{runId}/events` | `{outcome: ok\|blocked\|skipped, note?}` → 推进（幂等：同 `(runId, nodeId, outcome)` 重复上报不重复推进） |
| POST | `/api/v1/graphs/runs/{runId}/abandon` | 显式放弃（`end_reason='user'`） |

会话 Cookie 的非 GET 请求沿用既有 Cookie 写防线（拒绝 `Sec-Fetch-Site: cross-site`）。

### 6.3 管理员（`withGraphAdmin`）

`GET/POST /api/admin/graphs`、`GET/PATCH/DELETE /api/admin/graphs/{id}`、`POST .../{id}/state`、
`GET/PUT /api/admin/graphs/settings`（写 `agent_config.graph`）、`GET /api/admin/graphs/stats`
（触发率 / 完成率 / 放弃率 / 预算丢弃数 / Top 图）、`GET /api/admin/graphs/runs`（全站运行，
只回 id、结果码与耗时，**按纪律不回任何正文**）。

### 6.4 错误码（`GRAPH_ERROR_STATUS`，12 个稳定码）

| code | HTTP | 触发条件 |
|---|---|---|
| `GRAPH_VALIDATION` | 400 | 结构/长度/字段不合法 |
| `GRAPH_CYCLE` | 400 | 有环（返回环上节点 id 列表） |
| `GRAPH_UNREACHABLE_NODE` | 400 | 从 entry 不可达 |
| `GRAPH_LIMIT_REACHED` | 409 | 超出每账号图数量 / 每图节点数 / 触发条数 |
| `GRAPH_NOT_FOUND` | 404 | 不存在或越权（**同一响应，不做存在性预言机**） |
| `GRAPH_CONFLICT` | 409 | `revision` 不符 / slug 撞名 / 已在跑 |
| `GRAPH_RUN_NOT_FOUND` | 404 | 运行不存在或不属于本人 |
| `GRAPH_RUN_FINISHED` | 409 | 运行已终态，不接受推进 |
| `GRAPH_DISABLED` | 403 | 全局关闭或该用户被管理员停用 |
| `GRAPH_PAYLOAD_TOO_LARGE` | 413 | 导入/定义超上限 |
| `GRAPH_PLAN_UNAVAILABLE` | 503 | 没有可用快速模型 |
| `GRAPH_PLAN_FAILED` | 502 | 规划两次（含一次自修复）都不合格 |

**为什么需要 `graph/errors.ts` + `graph/api.ts`（【v2 修订 / P1-1】v1 的理由写错了）：**
v1 说"`withAuth` / `withAdmin` 的 `catch` 会把一切异常收敛成 500"，这**不是事实**：
`src/lib/agent/http.ts:26-43` 的 `runMapped` 已经把 `AgentError` 映射回它自带的状态码与
`{error:{message,code}}` 信封，技能库全部路由就是这么用的。真实理由只有两条：
① `AgentErrorCode` 是**闭合键集**，塞不进 12 个 `GRAPH_*`，所以需要一张独立的 `GRAPH_ERROR_STATUS` 码表；
② 域层抛的是 `GraphError`，需要一层薄适配把它转成 `AgentError` 再交给既有守卫。
因此 `graph/api.ts` **只做三件事**：`withGraphMember` / `withGraphAdmin`（薄封装 `withAgentMember` /
`withAgentAdmin`，把 `GraphError` → `AgentError`）、`readCappedJson`（复用 `readCappedText`）。
**绝不复制** `http.ts` 的既有实现——那会制造一份会漂移的第二真源。

### 6.5 请求头

| 头 | 取值 | 语义 |
|---|---|---|
| `x-aragon-graph` | `off` | 单次关闭（**先判 `off`，再判 slug 列表**，顺序写死，避免两条规则漂移） |
| `x-aragon-graph` | `slug-a,slug-b` | 只提升排序/优先命中，**最多 3 个**；不豁免任何闸门（不因它跳过 enabled / 档位 / 预算） |

---

## 7. 控制台：图工作流规划界面（`/console/graphs`）

**设计基调（Supabase 风格 + Anthropic 的克制）：** 深色画布、1px 细边、`--surface` 分层不超过三层、
ID 用等宽字体、强调色只用于"当前选中 / 主操作"、动效 ≤ 160 ms 且遵循 `prefers-reduced-motion`。
所有 token 复用 `src/components/ui/`，**不新增颜色变量**（除非先加进 `tailwind.config.ts` 并有对比度断言）。

### 7.1 布局（三栏 + 顶栏）

```
┌ 顶栏：图名（就地编辑） · 状态徽标(draft/published) · 校验摘要 · [预览] [发布] ────────────┐
│ 节点面板 │                     画布                        │         检查器          │
│ (七种)   │  网格背景 / 节点卡 / 贝塞尔边 / 框选 / 缩放平移   │  标题/目的/正文/验收句   │
│          │  小地图(>12 节点才出现)                          │  预算/最大访问/超时轮数  │
└──────────┴──────────────────────────────────────────────────┴─────────────────────────┘
   底部抽屉（按需）：运行时间线 / 版本历史 / 预览结果
```

### 7.2 交互最佳实践（逐条可验收）

1. **渐进披露**：新建图默认给一张 3 节点的"入口 → 执行 → 结束"骨架，用户只需要改文字就能发布。
   空画布永远不是第一屏。
2. **不给自由文本的地方就不给输入框**：条件边用确定性 DSL 下拉（`op` + 左值 + 右值），
   想表达"由模型判断"就选 `judge` 并写一句边名——**避免把"条件"变成一段谁也不敢改的提示词**。
3. **校验即时但不打断**：编辑 400 ms 后跑 `validate.ts`（纯函数，无网络），
   `GraphValidationBar` 只在**发布时**阻断；编辑期只显示计数（"2 处待修"），点击定位到节点并高亮。
4. **乐观并发**：所有保存带 `revision`；冲突时**不覆盖**，弹出"这份图在别处被改过"并给三选一
   （重新载入 / 复制我的改动 / 覆盖并留一版）。
5. **自动保存但不静默丢失**：输入停止 1.2 s 后 PATCH；切页 / 关标签前用 `beforeunload` 提示未保存；
   保存失败在顶栏留一条常驻错误，不弹 Toast 就走。
6. **预览是"真相"，不是"示意图"**：`GraphSimulatePanel` 展示的 `envelopeText` 由**线上同一个**
   `assembleInjection` 产出（§3.3），并显示实际单位数与是否被预算丢弃。
7. **可撤销**：画布操作（加节点、连边、删边、移动）走 50 步撤销栈（`Ctrl+Z` / `Ctrl+Shift+Z`），
   结构类操作全部可撤销；文本编辑走浏览器原生撤销，不抢。
8. **键盘可完成全流程**：`Tab` 遍历节点卡、`Enter` 打开检查器、`N` 新建节点、`E` 连边、
   `Delete` 删除（带确认）、`Ctrl+S` 保存、`?` 快捷键面板。
9. **无障碍**：节点卡是 `role="button"` 带 `aria-label`（"节点：核对事实，第 2 步，共 5 步"）；
   边不可聚焦但提供"边列表"视图（表格形式）供键盘用户编辑；焦点环始终可见。
10. **空态即引导**：没有图时是一个"用一句话描述你的流程，让平台起草"的卡片（接 `GraphPlanDialog`），
    旁边是"从模板开始"与"贴 JSON 导入"两个次选。

### 7.3 手写画布的实现边界（不引第三方库）

- 坐标系：`viewBox = "0 0 W H"`，缩放用 `transform="translate(tx,ty) scale(s)"`；
  布局由 `graph-layout.ts`（纯函数：拓扑分层 + 重心排序）给出初始坐标，之后用户拖动优先。
- 边：三次贝塞尔 `M x1 y1 C x1+dx y1, x2-dx y2, x2 y2`，`marker-end` 箭头；
  条件边在路径中点放一个小胶囊标签（`op` 符号 + 边名）。
- 交互：`pointerdown/move/up` + `setPointerCapture`；框选用一个绝对定位的 `div`（不是 SVG，便于虚线样式）。
- 性能：> 60 个图元时把网格背景换成 CSS `background-image` 平铺（比逐个 `<line>` 便宜一个数量级）。
- **没有画布外的隐式状态**：坐标存 `definition_json.nodes[].ui = {x, y}`（可选字段，纯展示，不参与校验、不参与注入）。

---

## 8. 实施顺序（工作包，每个可独立验收）

| WP | 交付 | 依赖 | 关键验收 |
|---|---|---|---|
| WP-GW-1 | `types` / `validate` / `compile` / `limits` / `errors`（纯函数层） | — | AC-GW-01…05 |
| WP-GW-2 | `schema.ts` + `repository` / `crud` / `revisions`（含幂等 DDL 与增量列） | 1 | AC-GW-06…09 |
| WP-GW-3 | `select` / `triggers` / `trigger`（两段式）+ `policy.ts` 的 `decideGraph` | 2 | AC-GW-10…13 |
| WP-GW-4 | `assemble` / `compose` / `blocks` / `budget` / `pipeline` / `pipeline-finish`（注入与推进） | 3 | AC-GW-14…19 |
| WP-GW-5 | `runner` / `advance` / `pending` / `inspector` / `events` / `usage` | 4 | AC-GW-20…24 |
| WP-GW-6 | 成员 API + 客户端 API + `http.ts` | 5 | AC-GW-25…27 |
| WP-GW-7 | 管理 API + 设置页 + 统计 | 6 | AC-GW-28 |
| WP-GW-8 | 控制台（画布/检查器/预览/时间线/规划对话框）+ i18n + 导航 + 文档收口 | 6 | AC-GW-29…34 |

**每个 WP 结束都必须跑：** `npx tsc --noEmit`、`npx vitest run tests/unit/agent`、
`npx vitest run tests/ui`（导航与 i18n 覆盖会因 `NAV_ITEMS` 与命名空间变动而红，按 §9.3 逐处修）。

---

## 9. 测试与验收标准

### 9.1 单元 / 集成（先写测试）

| AC | 判据 |
|---|---|
| AC-GW-01 | 校验：3 节点最小图通过；缺 entry / 两个 entry / 无 end → `GRAPH_VALIDATION` |
| AC-GW-02 | 校验：`a→b→a` 报 `GRAPH_CYCLE` 且返回环上节点 id（顺序稳定） |
| AC-GW-03 | 校验：孤立节点报 `GRAPH_UNREACHABLE_NODE`；33 个节点报 `GRAPH_LIMIT_REACHED` |
| AC-GW-04 | 校验：`branch` 出边全为 `when!=null` 且无 `always` 兜底 → 拒绝 |
| AC-GW-05 | 编译：8 节点图只产出**当前节点**文本且 `units <= graph.budgetUnits`；`graphUnits<220` 降紧凑形、再不够则整段丢弃 |
| AC-GW-06 | 迁移：旧库（无 `graph_*` 表、`agent_user_prefs` 无 `graph_use`）启动后表与列齐备且已有行不丢 |
| AC-GW-07 | 迁移幂等：连续两次 `applyAdditiveColumnMigrations` 无错、列不重复 |
| AC-GW-08 | 乐观锁：两次并发 PATCH 同 `revision`，只有一个成功，另一个 409 `GRAPH_CONFLICT` |
| AC-GW-09 | 版本：改文本 `revision +1`；只改 `ui` 坐标不 +1；回退本身再写一版 |
| AC-GW-10 | 触发候选**只在 SQL 里按作用域过滤**：A 的图不出现在 B 的候选集（双用户用例） |
| AC-GW-11 | 提名分数 < 阈值时**不调用**快速模型（打桩计数为 0），只写 `graph_events(nominated)` |
| AC-GW-12 | 监察 Agent 返回坏 JSON / 超时 / 熔断打开 → 判 miss，请求照常转发（fail-open） |
| AC-GW-13 | `x-aragon-graph: off` 优先于 slug 提升；被提升的图**不豁免** enabled / 档位 / 预算 |
| AC-GW-14 | **全关逐字节相同**：`AGENT_LAYER=off` / 总开关关 / `agent_config.graph.enabled=false` 三种情况各跑一次，请求体 JSON 深度相等、响应头无新增、`graph_*` 表零写入 |
| AC-GW-15 | 稳态零 IO：没有候选时 `planGraph` 不产生任何数据库读（打桩计数） |
| AC-GW-16 | 预算不许饿死既有子池：`graphUnits` 占满时 genes / memory / guidance / skill 的实际单位数与开关关闭 graph 时逐项相等 |
| AC-GW-17 | `appliedCode` 穷举：新增 `w1` 段后 8 个组合全部有断言（含 `w1` 单独、`r1w1`、`w1s1g1`） |
| AC-GW-18 | 信封：`blockVersion` 新增 `graph` 位后 6 个既有字面量保持不变，新增位只在末尾 |
| AC-GW-19 | 上游非 2xx 时 `parkAgain` 同时放回 review / needs / graph pending（三件套各一条断言） |
| AC-GW-20 | 推进条件写：两个并发上报同 `(runId,nodeId)` 只推进一次（`changes` 判输赢） |
| AC-GW-21 | 静止扫描：`src/lib/agent/graph` 内不出现 `row.owner_user_id ===` / `row.user_id ===` 这类内存过滤（照媒体面 `ownership.test.ts` 的写法）。**【v2 修订 / P2-3】白名单**：扫描只覆盖 `repository.ts` / `select.ts` / `trigger.ts` / `usage.ts`；`graph_runs.user_id` 这类"行内归属校验"（不是候选集过滤）允许出现在 `runner.ts` / `advance.ts` |
| AC-GW-22 | 单步上限：一轮最多推进 1 个节点（喂一个"完成了 3 步"的上报，`steps_done` 只 +1） |
| AC-GW-23 | 陈旧运行：会话历史被改写（`arrivalHash` 不符）→ run 标 `abandoned`，`end_reason='stale'`，不推进 |
| AC-GW-24 | 硬上限：`steps_done = maxTurnsPerRun` 后标 `abandoned` + `run_capped`，且该轮响应正常返回 |
| AC-GW-25 | 作用域：成员调 `/api/me/graphs/{别人的 id}` → 404（与不存在同体） |
| AC-GW-26 | 客户端面：`/api/v1/graphs` 只回本人图 + 可用的，绝不含上游/凭证字段（快照断言键集） |
| AC-GW-27 | 上报幂等：同 `(runId,nodeId,outcome)` 连续三次 → 200/200/200，`graph_run_steps` 只有一行 |
| AC-GW-28 | 管理面：`member` 调 `/api/admin/graphs` → 403；停用后成员图 `GRAPH_DISABLED` |
| AC-GW-29 | 自动规划：快速模型返回非法 JSON → 一次自修复 → 仍不合格 → `GRAPH_PLAN_FAILED`；合格草稿**不落** `graph_workflows`，只有 `apply` 才落 |
| AC-GW-30 | 规划任务 runner 自带 `.catch()`（静态断言：`plan-jobs.ts` 里 `void runner.run(` 必须被 `.catch` 覆盖） |
| AC-GW-31 | 预览零副作用：`simulate` 后 `graph_runs` / `graph_usage_daily` 零写入，且 `envelopeText` 与真实注入逐字符相同（同输入同开关） |
| AC-GW-32 | i18n：`en/graph.ts` 与 `zh-CN/graph.ts` 键集完全相同；`src/components/**` 与 `src/app/**` 里无中文字符 |
| AC-GW-33 | 导航：`NAV_ITEMS` 增加一项后，四处 `NAV_ITEMS` 计数断言与 `toolchain.test.ts` 的用例名同步更新（实施时**重新数一遍**，不照抄本文档的数字） |
| AC-GW-34 | 零新依赖：`package.json` 的 `dependencies` 与 `devDependencies` 键集不变 |
| **AC-GW-35** | **预算反推（P0-2）**：一份 8 节点、每节点 `instruction` 为 1200 字符纯中文的图，编译后**必须仍在正常形**（`form !== 'compact'`）且 `units <= graphUnits`；把 `graphUnits` 压到 519 时降紧凑形；压到 319 时整段丢弃。三个断言一起防"永远降级"回归 |
| **AC-GW-36** | **接管收敛（P0-3）**：手工把一条 run 置为 `active` 后再次触发同一会话同一张图 → 旧 run 变 `abandoned`/`end_reason='superseded'`、新 run 成功插入、`graph_events` 各留一条；并发双开同一张图时最多一条 `active`，另一路**降级为不注入**而不是 5xx |
| **AC-GW-37** | **保留策略有落点（P1-3）**：`maintenance.ts` 的 beat 结果里出现 4 个 graph 字段；构造超期行后跑一次 beat，`graph_events` / `graph_usage_daily` / `graph_plan_jobs` 的过期行被删、`graph_revisions` 只留 20 版 |

### 9.2 人工验收（实施节点自测）

1. 打开 `/console/graphs` → 空态出现"一句话起草"卡片 → 输入一句中文 → 30 s 内出草稿 → 采纳 → 看到 3 节点画布。
2. 在预览面板输入一句会命中的话 → 看到 `<aragon_graph v="gw-v1" …>` 全文 → 单位数 ≤ 700。
3. 用 curl 打 `/api/v1/messages`（带 `ar-` Key），`x-aragon-agent: off` 时响应体里**没有** `aragon_graph`。
4. 打开图开关后同样的请求：响应头出现 `x-aragon-agent: graph=1`，日志行 `agent_applied` 含 `w1`。
5. 画布上故意连一个环 → 校验条报"存在环"并可点击定位。

---

## 10. 风险与缓解

| # | 风险 | 缓解 |
|---|---|---|
| R-GW-1 | **提示注入放大**：图正文是用户写的长文本，注入进自己的请求无所谓，但平台模板由管理员写、注入给全体成员，一旦被投毒就是"平台级"影响 | 平台模板仅管理员可写、**发布需二次确认**；模板草稿与运行都进 `graph_events`；单一管理员不变量沿用；注入文本永不回显给他人 |
| R-GW-2 | **跨用户泄漏**：候选集若在内存里过滤作用域，A 的私有图会注入给 B（技能库评审 P0-1 的原形） | §2.4：作用域判定**落在 SQL**；AC-GW-10 双用户用例 + AC-GW-21 静态扫描双向钉住 |
| R-GW-3 | **首字延迟**：触发判定若同步调快速模型，会把 p50 拖长 300–800 ms | 两段式：只有高分候选才同步判定，且 2 s 硬超时；其余走延迟路径（下一轮） |
| R-GW-4 | **预算饿死**：图段抢走基因/记忆的额度，用户可能觉得"平台忘了我的偏好" | 图是**最后才抢**的子池；既有保留地板一个不动；AC-GW-16 逐项相等断言 |
| R-GW-5 | **跑飞**：模型自我循环，一轮推一步推上百轮 | `maxTurnsPerRun`(40) + `maxVisits`(1–5) + 每轮最多 1 步 + `timeoutTurns` 兜底边（【v2 修订 / P2-1】v1 此处写"推 60 轮"，与 §2.7 的 40 不一致，已统一为 40） |
| R-GW-6 | **状态漂移**：会话被客户端改写/截断，运行还在推进 | `arrivalHash` 陈旧判定（照 `takeNeeds`）；不符即 `abandoned/stale` |
| R-GW-7 | **并发双推进**：两个请求同时上报完成 | 条件 `UPDATE … WHERE status='active' AND current_node_id=?`，靠 `changes` 判输赢；库层再加部分唯一索引 |
| R-GW-8 | **错误码退化 500**：`AgentErrorCode` 是闭合键集，`GRAPH_*` 塞不进去 | `graph/errors.ts` 的 `GRAPH_ERROR_STATUS` + `graph/api.ts` 把 `GraphError` 转成 `AgentError`，由既有 `withAgentMember`/`withAgentAdmin` 完成映射（【v2 修订 / P1-1】v1 写的"自建 `graph/http.ts`"已改名，理由也改对了；AC-GW-25/28 覆盖） |
| R-GW-9 | **未处理拒绝杀进程**：规划 job fire-and-forget | runner 自带 `.catch()`；AC-GW-30 静态断言 |
| R-GW-10 | **控制台体量**：手写画布容易变成 1500 行单文件 | 拆 15 个文件，`CLAUDE.md` 的 1000 行 / 60 行 / 复杂度 10 三条硬阈值；布局与决策放纯函数（可单测） |
| R-GW-11 | **文档与能力漂移**：新增 26 个路由而 `/console/docs` 没写 | §4 第 86/87 行强制登记；`readme-contract.test.ts` 是动态断言（自动数表与路由），**不要改测试**，改 README 与 `.claude-index` |
| R-GW-12 | **已知限制（如实标注，不粉饰）** | ① 客户端 Agent 若完全不理会注入，图就只是"没人执行的计划"——平台**无法**强制，只能观测（`graph_run_steps` 的 `deviated` 就是给它准备的）；② 推进依赖快速模型，模型不可用时只有客户端显式上报这条路；③ 本轮不支持并行分支同时执行（`join` 只做汇聚语义，不做并行派发）；④ 不支持图内文件上传（EA 的 `uploads/*` 刻意不搬）。这四条必须写进 README 的"已知限制"，不得因为"测过桩"就写成"已验证" |
| **R-GW-13** | **档位矩阵改表的诱惑（P0-1 的复发风险）**：实施节点很自然会想"给 `agent_tier_grants` 加一个 `feature='graph'` 多干净"，但该列的 `CHECK` 是硬约束，加值要重建表，而重建会牵动既有 8 条矩阵断言与三张表的外键 | §2.4 已定：档位闸门走 `graph_workflows.tiers_json`，形状照 `skills/select.ts:66-69`。**评审决议：不接受**"为了统一而重建 `agent_tier_grants`"，若确需统一，另开一个专门的工作包并附迁移与回滚方案，不得塞进本轮 |

---

## 11. 未决问题（留给实施节点与产品，不阻塞落地）

1. **需求里有一条没写完**："支持图工作流的"（原文如此）。本文按"运行可观测 + 版本化 + 导入导出 + 模板共享 + 预览"补齐；
   若产品原意是"支持图工作流的**并行执行**"，那要在 §2.7 之外新增一个派发器（工作包 +1，`join` 语义重写），
   实施前需确认。
2. **触发是否允许"仅延迟路径"**：把 `triggerImmediateScore` 设为 `101` 可彻底禁用同步判定（延迟最优、命中慢一轮）。
   建议默认 55，并把这一个数字放进设置页而不是配置文件。
3. **平台模板是否默认对全体现有成员开启**：本文默认"模板发布 ≠ 给所有人开启"，成员需 `adopt`。
   若产品要"管理员发布即全员可用"，需在 `policy.ts` 的 `decideGraph` 里加一条分支，并补一条 AC。
4. **`graph_usage_daily` 的 `source` 取值集是否够用**：本文沿用 `skill_usage_daily` 的 `(day, id, source)` 形状
   （【v2 修正 / P2-7】v1 的问法是"是否需要 `source` 维度"，但 §5 的主键里已经有 `source`，真正待定的是**取值集**），
   暂定 `user` / `platform` 两个值；是否够用取决于问题 3 的答案（平台模板若"发布即全员可用"，就需要能区分"图来自平台但由本人运行"）。

---

## 12. 评审结论（Review Verdict）

**结论：有条件通过（v2）。**

v1 的**架构判断成立**——"平台侧两段式触发（确定性提名 + 监察 Agent 判决）→ 单节点单轮推进 →
尾部信封注入 → 全链路 fail-open"这条主线与本仓库既有的 Agent 加持层纪律完全吻合，
没有引入新的运行时依赖，也没有要求客户端装 SDK，是对需求最贴合的一种拆法。
**因此不需要重新设计。**

但 v1 **不能直接进入实施**：4 个 P0 里有 2 个（P0-1 写入被 CHECK 拒绝、P0-4 import 不存在的模块）
会在第一个工作包就让实施节点编译不过；另 2 个（P0-2 预算常量与正文字数上限互相矛盾、P0-3 僵尸 run
堵死重跑）会让功能在**通过全部测试之后**依然在生产上等于没上线——这是最坏的一类缺陷，
因为它们不报错。4 个 P1 则决定了"实施节点会不会各写一套"。

**v2 已完成的事项（逐条可在正文检索 `【v2`）：**

| 级别 | 数量 | 状态 |
|---|---|---|
| P0 | 4 | **全部已修**，每项在正文对应位置有 `【v2 修订 / P0-x】` 说明与理由 |
| P1 | 4 | **全部已修**，含 1 个文件名更正、3 个遗漏条目补齐 |
| P2 | 8 | 7 项已顺手修入正文；1 项（P2-3 扫描白名单）已并入 AC-GW-21 |
| 新增验收 | 3 | AC-GW-35（预算反推）、AC-GW-36（接管收敛）、AC-GW-37（保留策略落点），各自钉住一个 P0/P1 |
| 新增风险 | 1 | R-GW-13：把"重建 `agent_tier_grants`"这条诱惑显式挡在门外 |

**放行条件（实施节点必须遵守，缺一即视为未完成）：**

1. **不许重建 `agent_tier_grants`**，也不许给它加 `feature` 取值。档位闸门只走 `graph_workflows.tiers_json`
   （§2.4、R-GW-13）。若确需统一，另开工作包并附迁移与回滚方案。
2. **`graphUnits` 的相关数值一律按 §2.5.1 的中文最坏情况取值**，且 AC-GW-35 必须先红后绿
   （先让 1200 字符中文节点编译，验证它仍在正常形）。
3. **开新 run 必须先收敛旧 run**（§2.7.1），且收敛失败只允许"本轮不注入"，不允许 5xx。AC-GW-36 覆盖。
4. **向量只从 `gene/hashvec` 取**，`VEC_DIM` 不另定义；`graph/api.ts` 只做薄适配，
   **不复制** `src/lib/agent/http.ts` 的实现。
5. **保留策略必须挂进 `maintenance.ts` 的 beat**（§4 第 92 行、AC-GW-37），否则 §5 的 180 天 / 30 天 / 20 版全是空话。
6. **§10 R-GW-12 的四条已知限制必须原样写进 README**，不得因为"用桩测过"就写成"已验证"——
   第一条（客户端完全不理会注入时平台无法强制）是本方案**固有的**能力边界，不是实现缺陷，必须对客户如实说明。
7. **不得修改 `readme-contract.test.ts`** 去迁就新表新路由；改 README 与 `.claude-index`（R-GW-11）。

**遗留问题不阻塞放行：** §11 的 4 个未决问题里，问题 1（需求原文"支持图工作流的"没写完）与问题 3
（平台模板是否默认全员开启）属于**产品决策**，本期按"不做并行派发、模板需成员 `adopt`"实现，
两者都不会让已交付的部分作废；若产品改主意，改动点已定位到 §2.7 与 `policy.ts` 的 `decideGraph`，
是加分支而非返工。

**评审签署：** 高级评审（设计评审节点），文档版本 **v2**，共 12 章 / 37 条 AC-GW / 13 条 R-GW / 14 条 V-GW。
