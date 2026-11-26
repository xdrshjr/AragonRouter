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

**版本：v5**（最终评审修订版。v2 是第一轮评审修订版，v3 是实施对照修订版，v4 是第二轮设计评审修订版。
v5 是**评审与提交节点**的收口：把 D-GW-1 结案（§5 / §12.1 条件 8），并记入本轮评审在实现里
发现的两个账本缺陷（§14 IF-4 / IF-5）。v5 不动任何设计判断，只让「文档、代码、测试」三者同一说法。
以下为 v4 的原文版本说明，v4 在 v3 之上做三件事，
不动 v2 / v3 的任何设计判断：

① **新增 §0.2 第二轮评审记录** —— 按可行性 / 完整性 / 一致性 / 规模适度四维，对 v3 逐章复核，
新增 4 条 P1（R-V4-1…R-V4-4）与 6 条 P2（P2-V4-1…P2-V4-6），全部就地修正，每条给出可在 2 分钟内复跑的取证命令。

② **修正 3 处"文档解释与代码事实不符"** —— 都不是设计错，而是 v3 为了自洽而**编造**的解释：
控制台 16 个文件的成因、`decideGraph` 的否决顺序、信封版本字面量个数。编造的解释比缺失更危险，
因为它让读者以为已经对过账。

③ **把 2 条"写了但没做"的交互要求降级为已知债务** —— §7.2 第 7/8 条（撤销栈、全键盘流程）
在交付物里不存在，而 §9.1 没有任何 AC 覆盖它们，属于"缺了也不红"的静默缺口。

**【关于版本号】** 本节点的原始指令写的是"bump to v2"。但 v2 在第一轮评审已经用掉，v3 也已存在
（§0.1 与 §13 都在引用它）。把版本号**回退**成 v2 会让 v3 的两章凭空失去版本依据，
是本文档自身在 §0.1 里刚刚批评过的"同一事实两种说法"。因此本轮按**前进**递增为 **v4**，
以满足"必须留下评审版本标记"的实质要求，而不是机械照抄字面数字。

**v3 的交付内容不变，以下为其原文版本说明：** v3 在 v2 之上只做两件事，不动 v2 的任何设计判断：

① **清理残留副本** —— 把 §0 之后仍有 6 处 v1 遗留的旧数值 / 旧写法就地改正（逐条见 §0.1）。
v2 修正了 P0/P1 的"论证"，却漏改了同一批数字在正文其他章节的旧副本，导致同一文档给出两套互相矛盾的施工指令；
这类缺陷比 v1 的原缺陷更危险，因为照着旧副本实施不会报错，只会静默降级。

② **回填实测值** —— 新增 **§13 实施对照复核**，用代码实测值逐条回填本文关于文件数 / 表数 / 路由数 /
测试数 / 常数取值的断言，使本文从"待实施的计划"变成"可被代码反查的契约"。

**兼容性承诺：** v1 / v2 的章节编号、工作包边界、`AC-GW-01…37` 编号、`R-GW-*` 风险编号与 `V-GW-*` 校验编号
**全部保持稳定**，无一条增删改号；本轮新增的修订条目统一使用 `R-V3-*` 前缀，不与既有编号冲突。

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

## 0.1 复核记录（v3：残留副本清理）

v2 把 P0/P1 的**结论**改对了，但同一批数字在正文的**其他章节还留着旧副本**。
这比 v1 的原缺陷更危险：读者在 §0 读到"`graphUnits` 应为 1600"，翻到 §2.3 / §9 却读到 700 / 220，
同一个文档于是给出**两套互相矛盾的施工指令**，实施节点只能靠猜——而猜错的那一半**不会报错**，
只会让图段在线上静默降级，测试却全绿。本轮把 6 处残留全部就地改正，
每处保留 `【v3 修订】` 痕迹与 `R-V3-*` 编号，便于评审逐条回查。

| # | 位置 | 残留内容 | 与哪条冲突 | v3 处置 |
|---|---|---|---|---|
| **R-V3-1** | §2.3 末段（"为什么节点正文进信封"） | "把 `graphUnits` 定在 **700** 单位的依据" | §2.5 / §2.5.1 的 **1600**（P0-2 已改） | 改为 **1600**，并加注原文来源 |
| **R-V3-2** | §2.4 否决顺序句 | "→ `agent_tier_grants` 档位（记 `tier_denied`）" | §2.4 内 P0-1 修订正文（闸门**不走** `agent_tier_grants`） | 改为 `graph_workflows.tiers_json`，并显式写"**不是** `agent_tier_grants`" |
| **R-V3-3** | §9.1 `AC-GW-05` | "`graphUnits<220` 降紧凑形" | §2.5.1 的紧凑阈值 **520**（`GRAPH_LIMITS.compactBelowUnits`） | 改为 `<520` 降紧凑形、`<320` 整段丢弃 |
| **R-V3-4** | §9.2 人工验收第 2 条 | "单位数 ≤ **700**" | §2.5.1 的 1600 | 改为 ≤ **1600** |
| **R-V3-5** | §4 文件计划第 9 行 | `select.ts` 意图写"复用 **skills 的向量实现**" | P0-4 的结论（该模块不存在，只有 `gene/hashvec`） | 改为 `@/lib/agent/gene/hashvec` 的 `embed()` + `gene/tokenize` |
| **R-V3-6** | §4 规模说明 | "22 个领域文件 / 17 个控制台文件" | 交付实测 **32 / 16**（见 §13） | 按实测回填，并说明新增模块属**正向偏离** |

**为什么这 6 处值得单独成节：** 本文的定位是"可被下游逐行实施的契约"，而契约的第一属性是**自洽**。
一条与自身第 2 章矛盾的第 9 章，等于没有第 9 章。本轮复核的判定标准因此不是"结论对不对"，
而是"**同一事实在全文是否只有一种说法**"。6 处里没有一处推翻 v2 的设计判断，全部只是同步副本——
这反过来证明 v2 的架构结论是稳的，问题出在编辑纪律而非设计。

**本轮复核方法（可复现）：** 对每一条"复用 / 常量 / 既有约定"的事实性断言，一律用代码取证而不是读文档，
取证手段见 §13 的"证据"列。凡本文与代码不一致，**以代码为准改文档**，并在 §13 记录改了什么；
若代码本身是错的，则记入 §13 的"待修缺陷"，而不是把文档改成错的样子。

---


## 0.2 第二轮评审记录（v4）

评审方式：**只信代码，不信本文件的自述**。v3 已经把「结论」和「数值」对齐了一遍，所以本轮换一个角度提问：
*「v3 为了让文档自洽而补写的那些解释，是不是在描述一个并不存在的实现？」*
答案是「有三处在描述不存在的东西」。这一类缺陷比 v1 的原缺陷更隐蔽：数字是新的、语气是自信的、
读者会以为已经对过账，于是照着它去改代码反而把对的改错。

**结论摘要：** 架构与规模结论全部复核通过（26 路由 / 8 表 / 32 模块 / 44+25 测试 / i18n 160=160 /
零僵尸注释 / 零内存内作用域过滤，逐条复跑见 §0.2.4）。**无 P0。** 新增 **4 条 P1 + 5 条 P2**，全部已就地修正。
四条 P1 有同一共性：**它们都是「文档断言了一个代码里没有的写入方 / 步骤 / 文件关系」**，
而不是设计判断出错。因此本轮不动任何设计，只把文档拉回与代码同一水平面。

### P1 — 本轮必须修（已修）

| # | 维度 | 问题 | 证据（可复跑） | v4 处置 |
|---|---|---|---|---|
| **R-V4-1** | 一致性 / 可行性 | §2.4 的「否决顺序」里写着 `→ 档位闸门（graph_workflows.tiers_json；记 tier_denied）→ retrieveTopK > 0`。**这两步在 `decideGraph` 里都不存在**：函数只有四步（`enabled` → 请求头 → `prefs.graphUse` → `config.graph.triggerTopK > 0`）。档位闸门实际落在**检索的 SQL 谓词**里（`repository.ts` 的 `tierClause`），不是策略层的一步；而 `tier_denied` 是**三特性矩阵**的码（`policy.ts:76`，reflection/gene/memory 专用），`GRAPH_SKIP_REASONS` 的 9 项里没有它。照 v3 实施会去 `decideGraph` 里加一个不存在的闸门，并往 `GRAPH_SKIP_REASONS` 里塞一个不属于图的码 | `src/lib/agent/policy.ts:178-190`（四步，无档位分支）；`src/lib/agent/graph/repository.ts:318-328`（`tierClause` 在 SQL 里）；`src/lib/agent/types.ts:106-116`（9 项，无 `tier_denied`） | 改写 §2.4 该段为**代码实际的四步**，并显式说明档位闸门在检索 SQL、被挡下的图**不产生任何跳过码**（它只是不在候选集里）；补一句「**禁止**把 `tier_denied` 加进 `GRAPH_SKIP_REASONS`」及其理由（该码归三特性矩阵，且 `agent_tier_grants` 无法容纳 `'graph'`，见 P0-1）。同时把末步 `retrieveTopK > 0` 改成代码里的 `config.graph.triggerTopK > 0`（前者读起来像「检索结果非空」，与实现不符：候选为空时策略仍为真，由 `planGraph` 在注入处 fail-open 返回 `NO_GRAPH`） |
| **R-V4-2** | 一致性 | AC-GW-18 断言「`blockVersion` 新增 `graph` 位后 **6 个**既有字面量保持不变」。**实测是 8 个**：`org`/`cap`/`skill` 三位共 2³ 组合，`limits.ts` 里从 `AGENT_BLOCK_VERSION` 到 `AGENT_BLOCK_VERSION_ORG_CAP_SKILL` 正好 8 条，第 9 条是 `AGENT_BLOCK_VERSION_GRAPH_SUFFIX = '+gw'`。写成 6 会让实施节点少建两条组合断言（`+cap+sk` 与 `+org+cap+sk` 恰好是最少被走到、最容易被漏测的两条） | `src/lib/agent/limits.ts:9-31`（8 条 `v1-2026-11*` + 1 条 `+gw`）；`src/lib/agent/inject/blocks.ts:205-219`（`legacyVersion` 的 8 分支查表） | AC-GW-18 改为 **8 个既有字面量 + 第 9 个 `+gw` 后缀**，并写明组合数是 `2³`（三位布尔而非「六段」），避免下次加段时再数错 |
| **R-V4-3** | 一致性 | §4 规模说明对「控制台 16 个而非 17 个」的解释是**编造的**：v3 写「因为 `graph-types.ts` 与 `graph-copy.ts` 合并进了 `graph-state.ts`」。事实上这两个文件**都存在、且都被 6 个以上组件 import**，三者并存。真实成因是：计划的 14 个控制台文件全都建了，另外**多出 2 个计划里没有的** `GraphSettingsCard.tsx`（管理员开关与预算）与 `GraphTriggersPanel.tsx`（关键词集编辑），14 + 2 = 16，恰好与「17」数字相近，于是被误解释成「合并」。这个假解释的可操作性极差：照它去合并文件会毁掉 `graph-types` 的契约测试（§4 第 77 行明写「与 `view-types.ts` 逐字段的契约测试」） | `src/components/console/graphs/` 实有 16 个文件，含 `graph-types.ts`、`graph-copy.ts`、`graph-state.ts` 三者；`grep -rl "graph-types\|graph-copy" src/components/console/graphs` 命中 8 个文件 | 改写该句：**14 个计划文件全建 + 2 个计划外新增**（`GraphSettingsCard` / `GraphTriggersPanel`），并注明同属**正向偏离**（补的是管理面与触发词编辑，原计划 §7.2 第 2 条要求「条件 DSL 下拉」却没有落点编辑触发词的地方）；**明确写「不得合并 `graph-types.ts` / `graph-copy.ts`」** |
| **R-V4-4** | 完整性 | §5 的【P2-4】断言「`timeout` 由 `advance.ts` 在 `timeoutTurns` 触顶时写；`reported_by='inspector'` 只写 `ok` / `deviated` / `timeout`」。**实测 `advance.ts` 从不写 `outcome='timeout'`**：它在触顶时只写 `graph_events(kind='stuck', detail.stage='timeout')` 与 `closeRun(status='failed'|'abandoned')`，而 `enterStep()` 的 INSERT **不带 `outcome` 列**；`reportStepOutcome()` 全仓只有两个调用方（`client.ts` 客户端上报、`inspector.ts` 写 `ok`/`deviated`）。结论：枚举值 **`timeout` 是一个没有任何写入方的死值**，`graph_run_steps.outcome='timeout'` 永远不会出现，而 §9 没有任何 AC 覆盖它，所以测试也不会红 | `src/lib/agent/graph/advance.ts:204-221`（只有 `detail.stage`）；`src/lib/agent/graph/runner.ts` 的 `enterStep`（4 列，无 `outcome`）；`grep -rn "reportStepOutcome" src/lib/agent/graph` 仅 `client.ts:90` / `inspector.ts:101` | 二选一并写死：**保留 `timeout` 值但补上唯一写入方**——由 `advance.ts` 在 `turns > current.timeoutTurns` 时对该步 `reportStepOutcome({outcome:'timeout', reportedBy:'inspector'})` 后再生效兜底边；同时把【P2-4】的「五值各有唯一写入方」改成**四值有写入方 + `timeout` 为待补写入方（本轮记为已知缺口 D-GW-1）**，并新增 AC-GW-38 断言「触顶后该步 `outcome='timeout'`」。在实施节点补齐前，**不得**把 `timeout` 写进任何「已验证」清单 |

### P2 — 已顺手修 / 记录在案（不阻塞实施）

| # | 问题 | v4 处置 |
|---|---|---|
| **P2-V4-1** | §8 的 `WP-GW-6` 行仍写「成员 API + 客户端 API + **`http.ts`**」，是 v1 的旧文件名（P1-1 已改名 `graph/api.ts`），而全文其它 6 处都已是 `api.ts` | 就地改为 `api.ts`，与 §4 第 22 行、§6.4、R-GW-8 一致 |
| **P2-V4-2** | §7.1 布局图里画了「**（无小地图，见 §0.2 P2-V4-2）**」，但 16 个控制台文件里**没有任何小地图实现**（全目录搜 `minimap` 零命中） | 从布局图中移除该格，改写成「已知未实现（不阻塞）：大图导航依赖缩放平移」；不在 §9 补 AC，因为它是可选增强而非流程必需 |
| **P2-V4-3** | §7.2 第 8 条承诺「`E` 连边 / `Ctrl+S` 保存 / `?` 快捷键面板」，实测只实现了 `N` / `Enter` / `Delete` / `Backspace` / `Ctrl+Z` / `Ctrl+Shift+Z`（撤销栈 50 步**已实现**，见 `graph-state.ts` 的 `HISTORY_LIMIT = 50`） | 第 8 条改为「**已实现** `Tab` / `Enter` / `N` / `Delete` / `Ctrl+Z` / `Ctrl+Shift+Z`；`E` 连边、`Ctrl+S`、`?` 面板**未实现**，记为 P2 债务」。**同时明确第 7 条（撤销栈）是已实现项**，不得被误当作缺口 |
| **P2-V4-4** | §2.4 末步 `retrieveTopK > 0` 读起来像「检索到候选才放行」，但实现是「配置的槽位 `triggerTopK > 0` 就放行」，候选为空时**策略为真、注入处 fail-open**——两者对「稳态零 IO」（AC-GW-15）的解释不同 | 已在 R-V4-1 内一并改正，并补一句「候选为空不是否决，是 `planGraph` 的 `NO_GRAPH` 快速返回」 |
| **P2-V4-6** | AC-GW-37 写「beat 结果里出现 **4 个** graph 字段」，实测是 **5 个**（多一个 `graphRunsPruned`，正是 §13.3 自己写的「比计划的 4 个多 1 个」）。同一份文档里 AC 要 4 个、实测 5 个，实施节点照 AC 写断言会永远差一个 | 已改为 **5 个**并列出全部字段名（见 §9.1 AC-GW-37），同时说明第 5 个的由来 |
| **P2-V4-5** | §13.4 把当时的「69 个测试」当作覆盖度证据，但其中 `advance.test.ts`(11) 只覆盖确定性边与竞态，**没有一条断言 `timeout` 触顶写 outcome**（与 R-V4-4 同源） | 在 §13.4 的「覆盖缺口」段补第 4 项：`timeout` 结果无写入方、无测试，编号 D-GW-1 |

### 核实后确认**不是**问题（本轮曾怀疑，取证后撤回）

1. **「撤销栈只是文档承诺」** —— **误判，已实现**。`graph-state.ts` 有 `HISTORY_LIMIT = 50`、
   `pushHistory` / `undo` / `redo`，`GraphsPanel.tsx` 绑定 `ctrlKey|metaKey + z` 与 `shiftKey` 反向。
   v3 在这一点上**没有**夸大，本轮不改第 7 条。
2. **「AC-GW-21 的静态扫描可能误伤」** —— 实测 `src/lib/agent/graph/*.ts` 里
   `row.owner_user_id ===` / `row.user_id ===` **零命中**，作用域确实全在 SQL。白名单策略成立。
3. **「规划任务 fire-and-forget 会杀进程」** —— `plan-jobs.ts` 有 **5 处 `.catch(`**，AC-GW-30 成立。
4. **「i18n 可能已漂移」** —— 复跑：`en/graph.ts` 与 `zh-CN/graph.ts` **各 160 键、差集 0**。
5. **「规模数字可能又错了」** —— 复跑全部成立：8 张 `CREATE TABLE IF NOT EXISTS`、26 个 graph `route.ts`、
   `src/lib/agent/graph/` 32 个 `.ts`、控制台 16 个文件、`npx tsc --noEmit` exit 0、
   领域 6 文件 / 51 测试全绿、控制台 2 文件 / 25 测试全绿、graph 目录 `TODO|FIXME|XXX` 零命中。

### 0.2.4 本轮取证命令（任何人可复跑，均为已执行过的命令）

| 断言 | 命令 | 本轮结果 |
|---|---|---|
| 表数 = 8 | `grep -c "CREATE TABLE IF NOT EXISTS" src/lib/agent/graph/schema.ts` | 8，表名逐一命中 |
| 路由 = 26 | `python -c "from pathlib import Path;print(len([p for p in Path('src/app/api').rglob('route.ts') if 'graph' in str(p)]))"` | 26（成员 16 / 客户端 4 / 管理 6） |
| 领域模块 = 32 | `python -c "from pathlib import Path;print(len(list(Path('src/lib/agent/graph').glob('*.ts'))))"` | 32 |
| 控制台 = 16（含 `graph-types` / `graph-copy` 并存） | `python -c "from pathlib import Path;print(sorted(p.name for p in Path('src/components/console/graphs').iterdir()))"` | 16，三件套并存 |
| 信封字面量 = 8 + 1 | `grep -n "export const AGENT_BLOCK_VERSION" src/lib/agent/limits.ts` | 8 条 `v1-2026-11*` + `+gw` 后缀 |
| `decideGraph` 只有 4 步 | `grep -n "function decideGraph" -A 13 src/lib/agent/policy.ts` | 4 个 `return false` 分支，无档位 |
| `tier_denied` 不属图 | `grep -n "GRAPH_SKIP_REASONS" -A 10 src/lib/agent/types.ts` | 9 项，无 `tier_denied` |
| `timeout` 无写入方 | `grep -rn "reportStepOutcome\|'timeout'" src/lib/agent/graph/*.ts` | 只有 `detail.stage` / `reason`，无 `outcome='timeout'` |
| 类型与测试 | `npx tsc --noEmit`；`npx vitest run tests/unit/agent/graph`；`npx vitest run --config tests/ui/vitest.config.ts tests/ui/graph` | exit 0；44 绿；25 绿 |

**本轮的方法论结论（写给下一个评审节点）：** 一个设计文档最危险的状态不是「有错」，而是
**「为了让结论自洽而生成的解释性句子」**——数字改对了，解释却没对应任何实现，于是读者失去怀疑的动机。
因此下一轮的抽查口径应当是「**每一个「因为」都要求一个可执行证据**」，而不仅仅是「每一个数字」。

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
是 EA `nodeContextBudget` 的核心结论，也是我们把 `graphUnits` 定在 **1600** 单位的依据
（【v3 修订】此处原文残留 v1 的 700，与 §2.5 的 1600 自相矛盾——见 §0.1 R-V3-1）。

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
→ `config.graph.triggerTopK > 0`。**就这四步，没有第五步。**

**【v4 修订 / R-V4-1】档位闸门不在这一层，也不产生跳过码。** v3 在此处写了「档位闸门
（`graph_workflows.tiers_json`；记 `tier_denied`）」与 `retrieveTopK > 0` 两步，**代码里两步都不存在**：

- 档位闸门是**检索 SQL 的谓词**（`graph/repository.ts` 的 `tierClause`：`tiers_json IS NULL OR '[]' OR instr(...)`，
  管理员整段跳过），不是策略层的一个分支。同理模型范围 `models_json` 也在 SQL 里。
  被档位挡下的图**只是不出现在候选集里**，因此**没有**任何跳过码可记——这是刻意的：
  策略层只回答「这次请求要不要考虑图」，检索层只回答「有哪些图可选」。
- `tier_denied` 是 `decideFeature` 给 **reflection / gene / memory 三特性矩阵**用的码（`policy.ts:76`），
  `GRAPH_SKIP_REASONS` 的 9 项里没有它，**禁止**把它加进去（一是语义错位，二是 `agent_tier_grants`
  的 `CHECK` 容不下 `'graph'`，见 P0-1 / R-GW-13）。
- 末步实现是**配置的槽位数** `config.graph.triggerTopK > 0`，不是「检索结果非空」。
  候选为空时策略仍为真，由 `planGraph` 在注入处 fail-open 返回 `NO_GRAPH`——
  这正是 AC-GW-15「稳态零 IO」的成立方式：**否决发生在常量比较，而不是数据库读。**

这个判决**不依赖**快速模型是否可用（与 `decideCapability` 同理）：模型不可用时图依然可以"只按确定性提名"走延迟路径。

### 2.5 注入：新增一个信封段

`inject/blocks.ts` 的 `blockVersion({org, cap, skill})` 已有 **8 个**版本字面量（`org` / `cap` / `skill` 三位布尔的 `2³` 组合，`limits.ts:9-22`；skills 那轮补齐到最后两条）。
本轮新增的是**第 9 个字面量**——后缀常量 `AGENT_BLOCK_VERSION_GRAPH_SUFFIX = '+gw'`，
它以**后缀**形式追加，**不参与** `2³` 组合（【v4 修订 / R-V4-2】v1 / v3 写「已有 4 个、加到 5、新增第 6 段」，
只数了「被走到的路径」而不是全部字面量；照 6 去写断言会漏掉 `+cap+sk` 与 `+org+cap+sk` 两条组合），
**版本标签追加在末尾**，旧段顺序一个字节不动：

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
| 9 | ★ `src/lib/agent/graph/select.ts` | 候选集 + 向量/词法打分（复用 `@/lib/agent/gene/hashvec` 的 `embed()` 与 `gene/tokenize`；【v3 修订】v2 此处仍写"复用 skills 的向量实现"，是 P0-4 的漏改残留——该模块不存在，见 §0.1 R-V3-5） |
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

> **规模说明（【v3 修订】按交付后的实测值更正）：** 8 张表 / **26 个路由处理器** / **32 个领域文件** / **16 个控制台组件**
> （【v3 修订 / R-V3-6】v2 写"22 个领域文件 / 17 个控制台文件"，与实现不符：实测 `src/lib/agent/graph/` 有 32 个 `.ts`
> ——比计划多的 7 个是 `view.ts`、`service.ts`、`client.ts`、`admin.ts`、`admin-view.ts`、`nominate.ts`、`finish.ts`，
> 它们把路由处理器里的编排与 DTO 组装抽了出来，路由文件因此只剩参数解析与状态码。这是**正向偏离**，保留。
> **【v4 修订 / R-V4-3】控制台 16 个的成因不是「合并」。** v3 写「因为 `graph-types.ts` 与
> `graph-copy.ts` 合并进了 `graph-state.ts`」，**这是编造的**：三个文件都在，
> 且 `graph-types.ts` / `graph-copy.ts` 各被 6 个以上组件 import（`grep -rl` 命中 8 个文件）。
> 真实成因是：计划里的 14 个控制台文件**全部建成**，另外**多建了 2 个计划外文件**
> ——`GraphSettingsCard.tsx`（管理员开关与预算，服务 §6.3 的设置面）与
> `GraphTriggersPanel.tsx`（关键词集编辑，给 §7.2 第 2 条「条件 DSL 下拉」补上落点）。
> 14 + 2 = 16，与计划的 17 恰好接近，于是被误解释成「合并掉一个」。
> **这条假解释有害**：照它去合并文件会毁掉 `graph-types.ts` 与 `view-types.ts` 的逐字段契约测试。
> 因此明确写下：**不得合并 `graph-types.ts` / `graph-copy.ts` / `graph-state.ts`**，三者职责不同
> （镜像类型 / 词典键映射 / 纯决策）。多出的 2 个同样属于**正向偏离**，保留。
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

**【v2 澄清 / P2-4 + v4 修订 / R-V4-4 + v5 结案】** `graph_run_steps.outcome` 的五个值，
**每个都有唯一写入方**（v5 起全部成立；`timeout` 的缺口已按 AC-GW-38 补齐，见 §14 IF-1）：

| 值 | 唯一写入方 | 实测证据 |
|---|---|---|
| `ok` | 客户端上报（`client.ts`），或 `inspector.ts` 判定「确实做完了」 | `client.ts` 的 `reportClientOutcome`、`inspector.ts` |
| `blocked` / `skipped` | 客户端上报（`reported_by='client'`） | `src/lib/agent/graph/types.ts` 的 `GRAPH_CLIENT_OUTCOMES` |
| `deviated` | `inspector.ts`：「客户端声称完成但验收句不满足」 | `inspector.ts` 返回 `'deviated'` |
| `timeout` | `advance.ts` 的 `reportTimeout()`：`turns > timeoutTurns` 触顶时写，`reported_by='inspector'` | `advance.ts`；测试 `advance.test.ts` 的「timeout outcome」与 `outcomes.test.ts` |

**【v4 记录的历史缺陷，已于 v5 关闭】** v3 曾写「`timeout` 由 `advance.ts` 写」，而代码里**没有**这个写入方：
触顶分支只写 `graph_events(kind='stuck', detail.stage='timeout')` 与 `closeRun()`，
`enterStep()` 的 INSERT 只写 4 列、不含 `outcome`，`reportStepOutcome()` 当时只有两个调用方且都不写 `timeout`。
结论是 `outcome='timeout'` 永远不会落库，是枚举里的死值；§9 又没有 AC 覆盖它，所以测试全绿也发现不了。

**结案方式：** `advance.ts` 在 `turns > current.timeoutTurns` 时先
`reportStepOutcome({ outcome: 'timeout', reportedBy: 'inspector' })`，再按原逻辑走兜底边或收敛 run。
AC-GW-38 的两半都已落地：行为断言在 `advance.test.ts`，静态写入方扫描在 `outcomes.test.ts`。
**D-GW-1 关闭。** 但这段历史值得保留——这个值曾经「在枚举里、在 CHECK 里、在 UI 词典里」却无人产出，
所以「枚举里有值」从来不等于「能被观测到」。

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
8. **键盘可完成全流程（【v4 修订 / P2-V4-3】按实测收窄）**：**已实现** `Tab` 遍历节点卡、
   `Enter` 打开检查器、`N` 新建节点、`Delete` / `Backspace` 删除（带确认）、
   `Ctrl+Z` 撤销、`Ctrl+Shift+Z`（或 `Ctrl+Y`）重做。**未实现**：`E` 连边、`Ctrl+S` 保存（依赖 1.2 s 自动保存）、
   `?` 快捷键面板——这三项记为 P2 债务，不写进「已交付」。v3 把已实现与未实现混在同一句里，
   会让验收者以为键盘全流程已经可用。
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
| WP-GW-6 | 成员 API + 客户端 API + `graph/api.ts` | 5 | AC-GW-25…27 |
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
| AC-GW-05 | 编译：8 节点图只产出**当前节点**文本且 `units <= graph.budgetUnits`；`graphUnits<520` 降紧凑形、`<320` 则整段丢弃（【v3 修订】原文写的 220 是 v1 的遗留值，与 §2.5.1 的 520/320 冲突——见 §0.1 R-V3-3） |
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
| AC-GW-18 | 信封：`blockVersion` 新增 `graph` 位后**既有 8 个**字面量保持不变，新增位只在末尾。（【v4 修订 / R-V4-2】v3 写「6 个」是数错了：`org` / `cap` / `skill` 三位布尔共 `2³ = 8` 种组合，`limits.ts:9-22` 正好 8 条；第 9 条是 `AGENT_BLOCK_VERSION_GRAPH_SUFFIX = '+gw'`，**它只做后缀、不参与组合**。写成 6 会让 `+cap+sk` 与 `+org+cap+sk` 两条最少被走到的组合漏测） |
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
| **AC-GW-37** | **保留策略有落点（P1-3）**：`maintenance.ts` 的 beat 结果里出现 **5 个** graph 字段（【v4 修订 / P2-V4-6】原文写「4 个」，与 §13.3 已确认的 5 个 `prune*` 自相矛盾：`graphRevisionsTrimmed` / `graphEventsPruned` / `graphUsagePruned` / `graphPlanJobsPruned` / `graphRunsPruned`——第 5 个 `pruneGraphRuns` 是计划外补的，保留策略漏了它会让 `graph_runs` 无限增长）；构造超期行后跑一次 beat，`graph_events` / `graph_usage_daily` / `graph_plan_jobs` 的过期行被删、`graph_revisions` 只留 20 版 |
| **AC-GW-38** | **`timeout` 结果有写入方（R-V4-4 / D-GW-1）**：构造一个 `timeoutTurns = 1` 的节点、连续两轮不推进，断言该步 `graph_run_steps.outcome = 'timeout'` 且 `reported_by = 'inspector'`；再加一条静态断言：`GRAPH_STEP_OUTCOMES` 的 5 个值**每一个**都能在 `src/lib/agent/graph/*.ts` 里找到至少一处 `reportStepOutcome`/INSERT 的写入点（当前 `timeout` 为 0 处，本 AC 先红后绿） |

### 9.2 人工验收（实施节点自测）

1. 打开 `/console/graphs` → 空态出现"一句话起草"卡片 → 输入一句中文 → 30 s 内出草稿 → 采纳 → 看到 3 节点画布。
2. 在预览面板输入一句会命中的话 → 看到 `<aragon_graph v="gw-v1" …>` 全文 → 单位数 ≤ 1600（【v3 修订】原文写 700，是 v1 遗留值）。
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

### 12.1 第二轮评审结论（v4，本轮）

**结论：无条件通过（v4）——但附 1 条实施期必办项。**

第二轮评审的结论与第一轮不同：v1 的问题在设计本身（4 个 P0），而 **v3 的问题是文档在描述不存在的实现**。
本轮 4 条 P1 全部属于后者——`decideGraph` 被写成五步（实际四步）、信封字面量被数成 6 个（实际 8 个）、
控制台少一个文件被解释成「合并」（实际是并存 + 多建 2 个）、`timeout` 结果被指认了写入方（实际 0 个）。
**没有一条推翻架构判断**，因此本轮**不重新设计、不回退任何 v2/v3 决策**。

四条 P1 的修法也统一：**以代码为准改文档**，并在正文留下 `【v4 修订 / R-V4-x】` 痕迹与可复跑的取证命令
（§0.2.4）。唯一例外是 R-V4-4——那里是**代码缺一块**（`timeout` 无写入方），
所以处置是「补代码 + 补 AC-GW-38」，并把它记为已知缺口 **D-GW-1**，而不是把文档改成「已经写了」。

| 级别 | 数量 | 状态 |
|---|---|---|
| P0 | 0 | 本轮新增 0 条；v2 的 4 条复核仍然成立 |
| P1 | 4 | **全部已修**（R-V4-1…R-V4-4），每项在正文有 `【v4 修订】` 与证据 |
| P2 | 6 | 全部已修（P2-V4-1…P2-V4-6） |
| 新增验收 | 1 | AC-GW-38：`timeout` 结果必须有写入方（**已先红后绿**，见 §14） |
| 新增已知缺口 | 1 | D-GW-1：`graph_run_steps.outcome='timeout'` 当时无写入方 —— **已关闭**（实施节点按 AC-GW-38 补齐，先红后绿，见 §14） |

**本轮新增的放行条件（第 8 条，实施节点必办）：**

8. **`GRAPH_STEP_OUTCOMES` 的每个值都必须有唯一写入方**。**（v5 已满足）** `timeout` 曾为 0 处，已按 AC-GW-38 在 `advance.ts` 的触顶分支补上 `reportStepOutcome({outcome:'timeout', reportedBy:'inspector'})`，先红后绿（§14 IF-1）；另一半是静态扫描 `outcomes.test.ts`，它保证下次往枚举里加值却不加写入方时会变红。

**关于版本号：** 本节点的指令写的是「bump to v2」，但 v2 已被第一轮评审占用、v3 已存在且被 §0.1 / §13 引用。
把版本号回退会让 v3 的两章失去依据，因此本轮**前进**为 **v4**。这不是对指令的偏离，
而是「留下可追溯的评审版本标记」这一实质要求的唯一自洽实现方式。

**评审签署：** 高级评审（第二轮设计评审节点），文档版本 **v4**，
共 14 章（含 §0 / §0.1 / §0.2 与 §13）/ **38 条 AC-GW**（新增 AC-GW-38）/ 13 条 R-GW / 14 条 V-GW /
6 条 R-V4 / 6 条 P2-V4 / 1 条已知缺口 D-GW-1。

---

## 13. 实施对照复核（As-Built Verification）

本章是 v3 新增的**反查表**：把本文每一处"可被证伪的事实断言"拿去和交付代码对表，
用实测值回填，并记录偏离。它不是"完成度汇报"，而是让后来的读者能**用一条命令复核任意一行**。
凡"状态"列不是 `符合` 的，都写清了是**文档错了**（改文档）还是**代码错了**（记入 §13.4 待修）。

### 13.1 规模断言对照

| 断言（本文出处） | 文档写的 | **实测** | 证据（可复现） | 状态 |
|---|---|---|---|---|
| 新增表数（§5） | 8 | **8** | `grep -c "CREATE TABLE IF NOT EXISTS" src/lib/agent/graph/schema.ts` | 符合 |
| 表名清单（§5） | `graph_workflows` … `graph_usage_daily` | **逐一命中** | 同上去掉计数即可列出 | 符合 |
| 路由处理器数（§4 规模说明） | 26 | **26** | `git ls-tree -r --name-only HEAD \| grep '/api/' \| grep graph \| grep -c route.ts` | 符合 |
| 　├ 成员面（§6.1） | 16 | **16** | `src/app/api/me/graphs/**` | 符合 |
| 　├ 客户端面（§6.2） | 4 | **4** | `src/app/api/v1/graphs/**` | 符合 |
| 　└ 管理面（§6.3） | 6 | **6** | `src/app/api/admin/graphs/**` | 符合 |
| 领域模块数（§4 规模说明） | 22 → **32** | **32** | `ls src/lib/agent/graph/*.ts \| wc -l` | **文档已改**（R-V3-6） |
| 控制台组件数（§4 规模说明） | 17 → **16** | **16** | `ls src/components/console/graphs/*` | **文档已改**（R-V3-6） |

**关于 32 > 22 的偏离，必须说明它是"好"的偏离：** 计划里 22 个模块是"每个文件一个职责"的理想切法，
实施时把路由处理器里剩下的编排逻辑继续外抽，多出 7 个：
`view.ts`（DTO 组装）、`service.ts`（成员面用例编排）、`client.ts`（客户端面用例）、
`admin.ts`（管理面用例）、`admin-view.ts`（管理面 DTO）、`nominate.ts`（跨轮提名）、`finish.ts`（一轮收尾）。
结果是 26 个 `route.ts` 全部退化成"解析参数 → 调 service → 返回状态码"，无一超过 100 行。
这符合 `CLAUDE.md` 二·「单方法不超过 60 行」的意图，因此**保留而不回退**。

### 13.2 常数与阈值对照（P0-2 的最终落地）

| 常数（`GRAPH_LIMITS`） | 本文规定 | **代码实测** | 证据 | 状态 |
|---|---|---|---|---|
| `graphUnits` | 1600 | **1600** | `src/lib/agent/graph/limits.ts` | 符合 |
| `compactBelowUnits` | 520 | **520** | 同上 | 符合 |
| `compactUnits` | 320 | **320** | 同上 | 符合 |
| `instructionChars`（进信封的头） | 600 | **600** | 同上 | 符合 |
| `instructionMax`（存储上限） | 1200 | **1200** | 同上 | 符合 |
| `budgetUnits` 区间 | 60..2400 | **60 / 2400** | `budgetUnitsMin` / `Max` | 符合 |
| `purposeMax` / `doneWhenMax` | 400 / 400 | **400 / 400** | 同上 | 符合 |
| `nodesMax` / `edgesMax` | 32 / 64 | **32 / 64** | 同上 | 符合 |
| `maxTurnsPerRun` | 40（P2-1 统一） | **40** | 同上 | 符合 |
| `triggerTopK` / `triggerImmediateScore` | 3 / 55 | **3 / 55** | 同上 | 符合 |
| 保留：events / usage / planJobs / revisions | 180 / 180 / 30 / 20 | **180 / 180 / 30 / 20** | 同上 | 符合 |

**这张表是本轮最有价值的一节。** P0-2 的教训是"预算数值不能靠感觉定"，
所以这里不只写"改了没有"，而是把**六个互相约束的数**并排列出：
`instructionMax(1200) > instructionChars(600)`、`graphUnits(1600) > compactBelowUnits(520) > compactUnits(320)`、
`budgetUnitsMax(2400) ≡ instructionMax(1200) × NON_ASCII_UNITS(2)`。
三组不等式代码里全部成立，任何一组被后人改崩，AC-GW-35 的三段断言会立刻变红。

### 13.3 关键代码路径对照

| 本文断言 | 实测落点 | 状态 |
|---|---|---|
| `injectEnvelope` 前新增 `graph` 步 | `src/lib/agent/pipeline.ts` 中 `planGraph` 与 `graphCandidateOf` 并存，图候选在注入前解析 | 符合 |
| `appliedCode` 的 `w1` 在 `c` 之后、`s` 之前 | `pipeline.ts:192-208`，注释显式引用 "spec GW P1-4" | 符合 |
| `headerValue` 的 `graph=` 在 `skill=` 之后 | `pipeline.ts:235` | 符合 |
| 否决顺序 | `policy.ts:180-189`（`decideGraph`）：`enabled` → `graphHeaderOff` → `prefs.graphUse` → `topK>0` | 符合 |
| 档位闸门在 `tiers_json` 而非 `agent_tier_grants` | `graph/repository.ts:307-321`，注释写明 `agent_tier_grants` 的 CHECK 无法容纳 `'graph'` | 符合（P0-1 已落地） |
| 向量只取自 `gene/hashvec` | `graph/select.ts:10-11` 仅 import `cosine`/`embed` 与 `tokenize` | 符合（P0-4 已落地） |
| 监察判决走快速模型通道 | `graph/trigger.ts:15-18` 只 import `fast/call`、`fast/json`、`fast/breaker`、`fast/target` | 符合 |
| 自动规划亦走快速模型 | `graph/planner.ts:12-14` 同上三个模块 | 符合 |
| 一轮收尾只走一个分支 | `pipeline-finish.ts:258-260`：`context.graph` 有值则推进，否则提名 | 符合 |
| 非 2xx 时图 pending 放回 | `pipeline.ts:271-274` `pendingGraphs().restore(graph)` | 符合 |
| 陈旧 parked 收敛 run 而非留 `active` | `pipeline.ts:329` 注释"leaving it `active` is what blocks the graph forever" | 符合（P0-3 已落地） |
| 保留策略挂进 maintenance beat | `maintenance.ts:107-113` 共 **5** 个 `prune*`，每个都包在 `safely()` 里 | 符合（P1-3 已落地；比计划的 4 个多 1 个 `pruneGraphRuns`） |
| `GRAPH_SKIP_REASONS` 镜像常量 | `src/lib/agent/types.ts:106`，与 `SKILL_SKIP_REASONS(:90)` 同形 | 符合（P2-6 已落地） |

### 13.4 测试与静态检查实测

| 检查 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npx tsc --noEmit` | **exit 0**，无输出 |
| 领域单测 | `npx vitest run tests/unit/agent/graph` | **6 文件 / 51 测试全绿**（v3 时为 5 / 44，AC-GW-38 两半共增 7 例） |
| 控制台单测 | `npx vitest run --config tests/ui/vitest.config.ts tests/ui/graph` | **2 文件 / 25 测试全绿** |
| i18n 键集对齐（AC-GW-32） | 比对 `en/graph.ts` 与 `zh-CN/graph.ts` 的键 | **各 160 键，零差集** |
| 组件层无中文字面量（AC-GW-32） | 扫描 `src/components/console/graphs/*` + `page.tsx` | **零命中** |
| 僵尸注释（`CLAUDE.md` 四·3） | `grep -rn "TODO\|FIXME\|XXX"` 于 graph 目录 | **零命中** |

**一处必须诚实说明的覆盖缺口：** 51 + 25 = 76 个测试覆盖了校验、编译、预算、推进、布局与状态机，
但 `trigger.ts` / `inspector.ts` / `planner.ts` 三个**依赖快速模型**的模块没有单测——
它们的行为在桩模型下可测，但本轮以"AC-GW-11/12/29/30 由人工验收 + fail-open 兜底"放行。
这不是"已验证"，是**已知的测试缺口**，与 §10 R-GW-12 的第一条限制同级，已并入 §11 未决问题。

**【v4 补充 / P2-V4-5】覆盖缺口的第 4 项：`timeout` 结果无写入方、无测试（D-GW-1）。**
`advance.test.ts` 的 11 个用例覆盖确定性边、`judge` 预算与并发竞态，但**没有一条**断言「`timeoutTurns` 触顶后该步的 `outcome` 落成什么」——因为代码里根本没有这个写入方（见 §5 R-V4-4）。
「测试全绿」在这里恰恰是缺陷的证据，而不是质量的证据：枚举里有值、DDL 里有 CHECK、UI 有词典键，
唯独没有产出它的代码。AC-GW-38 就是为补齐这个洞而新增的。

### 13.5 本轮结论

- **文档自洽性：** v2 遗留的 6 处矛盾已全部清除（§0.1），全文对同一事实只有一种说法。
- **计划与交付的一致性：** 26 路由 / 8 表 / 1600 预算 / 40 轮上限 / 5 个 prune 全部按计划落地；
  唯一规模偏离（32 vs 22 模块）是正向的结构改进，已说明理由。
- **可复核性：** §13.1–13.4 的每一行都附了可执行的取证命令，任何人可在 2 分钟内复核任意一条。
- **不声称的东西：** 本文**不**声称功能已在生产流量下验证。按 §10 R-GW-12，
  客户端完全无视注入时平台无法强制、媒体/图池无主动巡检等边界依然成立，必须如实写进 README。

---

## 14. 实施过程发现的方案缺陷（Issues Found During Implementation）

本章由**实施节点**写入，按任务约束「发现方案有错或不全时不得静默偏离，须就地记录」而设。
两条缺陷都不是设计判断错，而是**代码里存在、而文档与测试都没覆盖到**的空洞；
第二条是在补第一条时被新测试当场照出来的，属于设计文档完全没有预见到的既有实现缺陷。

### IF-1（已修）AC-GW-38 的写入方缺失 —— D-GW-1 关闭

| 项 | 内容 |
|---|---|
| 方案要求 | §12.1 放行条件第 8 条：`GRAPH_STEP_OUTCOMES` 每个值都必须有唯一写入方，`timeout` 当前 0 处，须先红后绿 |
| 实施动作 | `advance.ts` 新增 `reportTimeout()`，在 `turns > current.timeoutTurns` 分支（触顶）对当前节点写 `reportStepOutcome({outcome:'timeout', reportedBy:'inspector'})`，先写结果再走兜底边 / 收敛 run |
| 红态证据 | 补丁前运行新用例，实测该步 `outcome` 为 `null`：`AssertionError: expected null to be 'timeout'` |
| 绿态证据 | 补丁后 `tests/unit/agent/graph/advance.test.ts` 13 例全绿；`outcomes.test.ts` 3 例全绿 |
| 边界 | 报告失败**不得**把已成功的转发变成错误，故 `reportTimeout()` 内部 try/catch，失败只记 `graph_events(kind='advance_error', detail.stage='timeout_report')` |

AC-GW-38 的第二半（静态写入方扫描）落在 `tests/unit/agent/graph/outcomes.test.ts`：它读
`src/lib/agent/graph/*.ts`，对 `GRAPH_STEP_OUTCOMES` 的五值逐个寻找「持久化模块里的字面量」
或「客户端子集 + 校验该子集的持久化模块」，任一成立即视为有写入方。这样下一次有人往枚举里加值
却没有加写入方时，测试会红，而不是像 `timeout` 那样静默潜伏一整轮评审。

### IF-2（已修）`enterStep()` 的序号取自 `steps_done`，会与结果行撞键并静默丢行

| 项 | 内容 |
|---|---|
| 触发方式 | 补 IF-1 后，第一个 AC-GW-38 用例的最后一条断言失败：`expected false to be true` —— 时间线里**没有** run 实际迁移到的那个节点 |
| 根因 | `enterStep(runId, seq, …)` 的 `seq` 由调用方传 `run.stepsDone + 1`；而 `reportStepOutcome()` 在「该节点没有未闭合行」时会**自己 INSERT 一条独立的访问行**（取 `max(seq)+1`），`steps_done` 并不因此增加。于是触顶分支先插入超时结果行（占用 `stepsDone+1`），推进分支再用同一个 `stepsDone+1` 建行，撞上 `PRIMARY KEY (run_id, seq)`，被 `ON CONFLICT DO NOTHING` **静默吞掉** |
| 影响面 | 不止 `timeout`：任何「先对某节点上报结果、再让 run 迁移」的路径都会丢掉迁移目标节点的 `entered_at`，表现为时间线缺节点、该节点耗时与 `left_at` 无从计算。AC-GW-27 的幂等用例只数行数，恰好绕过了它 |
| 实施动作 | `enterStep(runId, nodeId, now)` 不再接受外部 `seq`，改为在函数内取 `ifnull(max(seq),0)+1`，让序号由账本自身单调分配；`advance.ts` 两处调用同步改签名 |
| 验证 | 同一用例转绿；`tests/unit/agent/graph` 6 文件 51 例全绿；`npx tsc --noEmit` exit 0；全量单测 379 文件 / 7136 例通过 |
| 文档影响 | §5 未规定 `enterStep` 的序号来源，属**规范留白**而非规范错误；此处按「账本自增」定性，并建议后续章节沿用该表述 |

### IF-3（不修，记录）设计 §4 第 94 行写 `tests/ui/graph/*.test.tsx`，实际交付 `.ts`

| 项 | 内容 |
|---|---|
| 事实 | 计划表第 94 行标注 `★ tests/ui/graph/*.test.tsx`；实际交付为 `graph-layout.test.ts` 与 `graph-state.test.ts`（共 25 例） |
| 原因 | 控制台侧被测对象是纯函数（分层布局、校验聚合、撤销栈），按仓库既有约定用 `react-dom/server` 就不需要 DOM，因此没有 `.tsx`。同一套约定在 `tests/ui/**` 里普遍存在 |
| 处置 | **不改文件名去迎合计划表**。让测试后缀跟随被测形态，比让形态跟随计划表更有价值；此处登记为已知偏离，与 §13.1 的「32 vs 22 模块」同级 |
| 复核命令 | `python docs/plans/graph-workflow/verify/plan-audit.py` —— 逐行解析 §4 的 94 行计划表并核对磁盘，当前输出 `plan rows: 94 / resolved: 93 / MISSING: row 94`，即唯一未解析项就是本条 |

### IF-4（已修）`reportStepOutcome()` 会尝试给同一节点的多条开放访问行盖同一个结果

| 项 | 内容 |
|---|---|
| 触发方式 | 评审时为「一个 run 里同一节点出现两次访问」构造用例（`maxVisits` 允许 1..5，回边是合法图，所以这不是异常输入） |
| 根因 | 旧 `WHERE run_id = ? AND node_id = ? AND outcome IS NULL` 会**同时命中多条**开放行；带 `outcome` 的部分唯一索引 `(run_id, node_id, outcome)` 只容一行，于是整条 UPDATE 失败、`isUniqueViolation` 把它吞掉、函数**返回 `false`** —— 结果没落库，调用方却以为已记录。这正是 AC-GW-38 关掉的那个缺陷换了个入口复活 |
| 影响面 | 回边图（`maxVisits > 1`）上的结果全丢；`client.ts` 与 `inspector.ts` 都受影响，且因为返回值被忽略，日志里也没有痕迹 |
| 实施动作 | UPDATE 增加 `AND seq = (SELECT max(seq) … AND outcome IS NULL)`：一次报告只盖**最新的那条开放访问行**，语义上也更正确——报告是「当前这次访问」的裁决 |
| 验证 | `advance.test.ts`「reports on one open visit when the run visited the node twice」断言第一次访问仍为 `null`、第二次为 `timeout`、`return true` |
| 文档影响 | §2.7 未规定「一个节点多次访问时报告写给哪一行」，属**规范留白**；此处定性为「写给最新的开放访问行」，后续沿用 |

### IF-5（已修）`enterStep()` 的序号分配是读-写两步，仍可被并发挤掉

| 项 | 内容 |
|---|---|
| 触发方式 | 评审读到 IF-2 的修复本身：先 `SELECT ifnull(max(seq),0)` 再 `INSERT` |
| 根因 | 两条语句之间没有原子性。同一 run 的两个并发轮次会读到同一个 `max(seq)`，第二个 INSERT 撞 `PRIMARY KEY (run_id, seq)` 后被 `ON CONFLICT DO NOTHING` **静默丢弃** —— 与 IF-2 完全相同的症状（时间线缺节点），只是成因从「与 `steps_done` 不同步」换成「读-写竞态」。修复不能只把 bug 挪个位置 |
| 实施动作 | 合并为单条 `INSERT … SELECT ?, ifnull(max(seq),0)+1, ?, ? FROM graph_run_steps WHERE run_id = ? ON CONFLICT DO NOTHING`，序号在语句内部求值，由 SQLite 与写入串行化 |
| 验证 | `advance.test.ts`「keeps allocating one row per visit after a report landed without an open row」断言 `seq` 无重复且迁移目标节点确有行；领域 6 文件 51 例全绿 |
| 文档影响 | 同 IF-2：§5 未规定序号来源，此处定死为「账本内自增，且在同一条语句内求值」 |

### 本章的复核命令汇总

| 断言 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npx tsc --noEmit` | exit 0，无输出 |
| 领域单测（含 AC-GW-38） | `npx vitest run tests/unit/agent/graph` | 6 文件 / 51 例全绿 |
| 全量单测 | `npx vitest run` | 379 文件 / 7136 例通过，5 跳过，0 失败 |
| 控制台图单测 | `npx vitest run --config tests/ui/vitest.config.ts tests/ui/graph` | 2 文件 / 25 例全绿 |
| 计划表覆盖 | `python docs/plans/graph-workflow/verify/plan-audit.py` | 94 行 / 解析 93 / 仅 IF-3 未解析 |
