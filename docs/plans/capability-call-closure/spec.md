# 能力调用闭环（Capability Call Closure）设计文档 v2

> **代号**：CG（第三轮增量，紧接 `docs/plans/agent-capability-awareness/spec.md` 第 15 章「任务入口分诊」）
> **本文档的地位**：只描述**本轮新增**的部分。前两轮已实现的机制（词表、快速模型第二职责、缺口检测、`arp1.` 通行证、L1/L1b/L2 三层披露、`cap-v2` 指令式卡、任务账本与补发、PowerShell 风味、管理员链路解释）**不重述**，凡依赖处直接指到既有代码文件与函数。
> **写作约束**：设计到「下游工程师可以逐行实现、不需要再做决定」的粒度——每个新函数给出签名与伪代码，每个新常量给出取值与理由，每个新开关给出默认值与回滚语义。

---

## 评审记录（Review Notes）

> **评审对象**：本文件 v1（755 行）。
> **评审方式**：逐节对照真实代码取证，并对 6 组关键事实做独立复核——错误码表、`request_logs` 索引、路由数、表数、`plan.ts` 行号与函数名、`§5/§8.1` 声称要「改」的测试文件是否真实存在。
> **先说结论**：v1 的**架构判断与代码定位基本准确**。抽查全部命中：`MEDIA_ERROR_CODES` 恰 28 个（`media/types.ts:381-410`）、`Record` 穷举契约成立（`MEDIA_ERROR_STATUS` 同表 28 行）、媒体路由真实存在（`images/generations` / `videos/generations` / `audio/speech` / `search/*`）、[`GET /api/v1/capabilities` 与 `[id]/guide` 存在]、路由总数 174、表总数 50、`DOCS_VERSION = '1.7.0'`（`api-docs/catalog.ts:7`）、`plan.ts` 六处行号区间（`91-96` / `146-158` / `165-181` / `399-412` / `414-426` / `433-438`）逐一准确、`DEFAULT_AGENT_CONFIG.fast.target === null`（`config.ts:85`）、`capability` 默认 `enabled: false`（`config.ts:109`）、`stats.ts:64` 五值 `bySource`、`README §17.11.1` 已存在（故 §17.11.2 编号不冲突）、`MEDIA_OPERATIONS` 的 `DocField` 确有 `name/type/required/defaultValue`、附录 B 的 ai_image 字段表与 `media-operations.ts:46-58` 逐字一致。
>
> 但有 **1 个 P0 与 11 个 P1** 会让「下游逐行实现」直接失败。下列每条都已在正文修正，修正处标注 `【R-v2-xx】`。

### 一、P0（阻断级：照文档实现会得到一个永不生效的功能）

| 编号 | 位置 | 问题（含证据） | 处置 |
| --- | --- | --- | --- |
| `P0-1` | §4.3 预算段、附录 A | **菜单文本 418 字符 > `menuMaxChars = 320` 硬上限，`mode="menu"` 永不发出。** 附录 A 原模板四行实测 95+132+99+89 + 3 个换行 = **418**。按 §4.3 自己定的规则「超过则按 ids 顺序删减尾部的 id，只留 1 个 id 时仍超限则整块丢弃并 `degraded(budget)`」——只留 1 个 id 时第二行降到 45，总量仍有 **331 > 320** → 整块丢弃。于是 `AC-CG-01`（首轮必须带菜单）、`AC-CG-02`、`AC-CG-04`、集成测试 (a) **全部不可满足**，而本轮的主目标 G1 恰好就是这一块。另有一处二次扼杀：`inject/budget.ts:158` 的 `headUnits > pool → degradeCapability` 会先整块丢掉，`pool` 的下限是 `capabilityUnits` 被 clamp 到最小 400（`config.ts:239`），只要模板再涨就会在预算层先死，而不是走「删 id」。 | 附录 A 重写为**实测 3-id 306 / 最坏检索 3-id 314** 的紧凑模板；`menuMaxChars` 保留 320 但补上「3 id 最坏 ≤ 318」的**硬门测试**；正文补 `pool` 下限与菜单单位数的关系。 |

### 二、P1（严重：语义矛盾或与现有实现冲突，必须修）

| 编号 | 位置 | 问题（含证据） | 处置 |
| --- | --- | --- | --- |
| `P1-1` | §4.1(c)(d)、§4.2 T0、§4.3 触发门 #2、`AC-CG-04` | **触发门 #2 与 §4.2 / AC 自相矛盾。** 门 #2 写「本请求没有分诊结论（`input.triage === null`）」，但 §4.2 与 `AC-CG-04` 都要求「分诊返回 `none` 的请求**要**带菜单」。若严格按门 #2 实现，`triage='none'` 永远发不出菜单，`AC-CG-04` 不可满足；若按 AC 实现，门 #2 的措辞就是错的，实现者会照门写。 | 门 #2 改为「分诊**没有替到达说话**：`input.triage ∈ {null, 'none'}`」；并说明 `'timeout' / 'detached' / 'hit'` 不发、`'late'` 在本请求不可能出现（它在注入后才算出，`pipeline.ts:458`）。 |
| `P1-2` | §4.3 触发门 #7、§12 `L-CG-1` | **「菜单不铸造通行证」与「走 `cardContext`」直接冲突。** 门 #7 要求「`cardContext(input, ids)` 成功（与卡片同一道闸门）」，但 `cardContext`（`plan.ts:113-133`）在 `pass.enabled && !preview` 时**无条件 `mintCapabilityPass`**。照此实现，菜单会为**每个任务**铸造一枚 `arp1.` 通行证——正是 `L-CG-1` 与 `OQ-CG-1` 明确要避免的（无差别发证、扩大攻击面）。 | 新增 `menuContext(input)`：**只解析 ORIGIN**，不 mint；门 #7 改用它。`L-CG-1` 从「限制」升格为「由代码保证的机制」。 |
| `P1-3` | §4.5 全部动作前置、§4.2 T1 | **失败闭环全部挂在账本 `task` 上，而账本只由 `mode='card'` 打开（`plan.ts:156`）→ 本轮最想修的那个场景拿不到任何失败响应。** 用户的原话是「Agent 执行任务时无法正确使用能力」；这类任务今天往往只有菜单、没有卡片，于是 `task === null`，`escalate / wait / terminal` 三个动作的前置 `task && …` 全部不满足 → 退化到 `silent`/`null`。G2/G3/G4 对「只收到菜单」的会话**整轮失效**。 | 新增 `openLedgerFromFailure()`：`task === null` 时以失败码为锚**惰性开账**（`hash` 取 `state.menu?.hash ?? arrival?.hash ?? 'failure:'+code`，`ids` 取 `state.shown ∪ state.menu` 里的能力，`startedTurn = turn`，计数全 0），随后动作照常执行。 |
| `P1-4` | §4.4 扫描边界、`CG-INV-5` | **「拼接上限 2000 字符」是无效的承诺：工具结果预览只有 160 字符且只留头部。** `AGENT_LIMITS.toolResultPreviewChars = 160`（`limits.ts:42`），digest 用 `clip(singleLine(text), 160)`（`messages-anthropic.ts:64`、`messages-openai.ts:87`），而 `clip` 保留**头部**。真实错误体是 `{ error: { message, code } }`（`api-helpers.ts:598`）——`code` 在 `message` **之后**，一条稍长的 message 就把它挤出 160 字符窗口，分类器恒定返回 `null`。本仓库对这种场景已有既定解法：`ToolCallSketch.media` 就是「在解析期从未截断的原文里抽取」并留了注释说明原因（`digest/messages-anthropic.ts:70-82`）。 | `ToolResultSketch` 增加 `mediaCode?: MediaErrorCode`，在 digest 解析期从**完整**结果文本抽取（复用同一正则，扫描上限 `failureScanChars` 作用于此，不再作用于 preview）；`classifyMediaFailure` 优先读 `mediaCode`，读不到才回退扫预览。`CG-INV-5` 改写。 |
| `P1-5` | §4.4 `MediaFailure.retryAfterS`、§4.5 `wait` 行 | **`retryAfterS` 在错误体里不存在。** 实际形状是 `{ error: { message, code, …extra } }`（`api-helpers.ts:588-599`），重试提示只走 **`Retry-After` 响应头**（`:595-597`），而响应头不进工具结果，客户端也不会把它写进预览。按文档实现该字段恒为 `null`，`wait` 文案里的「Retry after Ns」永远无数字。 | `retryAfterS` 降级为「可选，`mediaCode` 抽取时顺带能读到就填」，`wait` 文案去掉硬承诺，改为「重试很可能再撞同一状态」，具体秒数仅在可得时附上。 |
| `P1-6` | §4.7 第 2 条 | **`capability=<n>` 的语义写反了。** 文档说「n = 被点名能力的条数，菜单 3 个 id 就是 3」。实际 `counts.capabilities = budget.capability.length > 0 ? 1 : 0`（`pipeline.ts:289`），`appliedCode` 同源（`pipeline.ts:183,187` 恒为 `c1`）——**n 恒为 1，按「块」计**。若实现者按文档去改，就会改变已发布的外部契约。 | 正文改为「`capability=<n>` 语义**不变**：n 恒为 1（按块计，与 `budget.capability.length > 0` 同源），本轮不改」。 |
| `P1-7` | `AC-CG-14`、§7.1 | **索引断言既不可靠，又与「零 DDL」自相矛盾。** `idx_request_logs_capability` 的真实定义是 `ON request_logs (capability, created_at DESC) WHERE capability IS NOT NULL`（`media/schema.ts:262-263`）——**不含 `api_key_id`、不含 `status`**。`request_logs` 上另有 `idx_request_logs_api_key_id (api_key_id, created_at DESC)`（`db.ts:236-237`），它才是 `api_key_id = ? AND created_at >= ?` 的最优选择，且全仓无 `ANALYZE`，规划器很可能选它。于是「`EXPLAIN QUERY PLAN` 必须含 `USING INDEX idx_request_logs_capability`」属于碰运气；而 §7.1 又承诺索引全不动——两者不能同时成立。项目既有同类测试的写法是断言裸索引名而非 `USING INDEX`（`tests/unit/provider-credentials/usage.test.ts:137`、`tests/unit/contract-sweep.test.ts:145`）。 | AC 改为「`EXPLAIN QUERY PLAN` 的结果里出现 `USING INDEX` 且索引名属于 `{idx_request_logs_api_key_id, idx_request_logs_capability}`，并且**不出现** `SCAN request_logs`」；§4.6 的索引说明同步为「复用既有两条之一，不新建」。 |
| `P1-8` | §4.4 动作全表 | **动作表里有 5 个码客户端端点永不可见，且 `scope_changed` 归错组。** `no_credential` / `confirm_required` / `probe_throttled` / `conflict` / `scope_changed` 只从**管理端**抛出（`media/errors.ts:240-268`：`ConfirmRequiredError` 是「billed 上游实测未确认」、`ProbeThrottledError` 是「凭证刚测过」、`NoCredentialError` 是「这个上游没有凭证可测」、`CapabilityConflictError` 是「能力内重名」、`CapabilityScopeChangedError` 是「批量操作的选择变了」）。其中 `scope_changed` 被归进 `recover`（「通行证过期、重铸一枚」）在语义上完全不成立——它与通行证无关。`AC-CG-07`「28 码全表逐行一致」因此是**假覆盖**。 | 动作表增加「客户端可见」一列；`scope_changed` / `conflict` / `probe_throttled` / `confirm_required` 统一归 `silent`；`no_credential` 保留 `terminal`（它对应「该上游无凭证」的 400，客户端会真的遇到）。`AC-CG-07` 增补「4 个纯管理端码不产生任何注入」的断言，并在 §12 登记 `L-CG-7`。 |
| `P1-9` | §4.5 `escalate` 行、§10 `WP-A5` 备注 | **「保留计数」的修法与 `ledgerOf` 的早退冲突，且未定义全部字段。** `escalate` 复用 `mode='card'` ⇒ `remember()`（`plan.ts:156`）会调 `ledgerOf`，而 `ledgerOf`（`:171-180`）**无条件**重开账本（`reminders: 0`）。`WP-A5` 备注给的「同 hash 保留」修法漏了三点：① `ledgerOf:171` 在 `followThrough=false` 时**提前返回 `state.task`**，此时 hash 比对根本没机会执行；② `hash: state.arrival?.hash ?? ''` 在 arrival 为 null 时会拿空串与空串相等，误判为「同一任务」；③ `remember()`（`:153-154`）同时重写 `shown`，把 `compactWithinSec` 的紧凑窗口一并重置。 | 抽出显式 `carryLedger(prev, next)`，逐字段给出规则（保留 `startedTurn/reminders/lastReminderTurn/escalations/waits/terminal/mutedUntilTurn/lastError`，只更新 `ids/note/source`），并把 `followThrough` 早退与空 hash 两个边界写进伪代码；`escalate` 的 `shown` 重写改为「仅刷新 `atMs/turn`，不清 id」。 |
| `P1-10` | §4.5 `terminal`/`wait` 行、§6.3 | **终态块与 `wait` 行没有 `mode` 归属。** `CapabilityMode` 现有 `'card' \| 'continue' \| 'pointer' \| 'reminder'`（`types.ts:19`），本轮只加了 `'menu'`。`terminal` 与 `wait` 产出文本块，必须有个 mode 才能进 `CapabilityBlock.mode`（`types.ts:61`）、`capabilityDetail.mode`（`pipeline.ts:328`）与 `<aragon_capabilities mode="…">`（`blocks.ts:135`）——文档没写，实现者只能自创，而 `inject/budget.ts:159` 只有 `continue`/`pointer` 走文本分支。 | 明确：`wait` 用 `mode='continue'`，`terminal` 用 `mode='pointer'`（它本来就是「去 Studio」）。两者都落在 `budget.ts` 既有文本分支，**零新增分支**；`CapabilityMode` 只加 `'menu'`。 |
| `P1-11` | §4.6 接入点 | **`dueLedger` 被改成会写状态。** 文档让 `dueLedger` 内的 `confirm` 命中后直接 `capabilityStates().update({ task: next })` 删 id。但 `dueLedger`（`plan.ts:339-351`）今天是**纯读**，且在 `planContinuation` 里先于 `ledgerReminder` 被调用；在那里写状态会让 `preview: true` 的预览请求改动真实账本（预览的唯一约定是「不写库、不改状态」，见 `plan.ts:148,332,366`）。 | `dueLedger` 保持纯读，返回 `{ unused, confirmed }`；所有状态写入统一挪到 `ledgerReminder` / `planFailureResponse`，并一律加 `if (!input.preview)` 守卫。 |

### 三、P2（应当修，但不阻断实现）

| 编号 | 位置 | 问题 | 处置 |
| --- | --- | --- | --- |
| `P2-1` | §4.3 末段 | 交叉引用错：「管理员不能重排菜单（见 §12 限制 `L-CG-3`）」，而 `L-CG-3` 是「失败分类器只认内联码」，对应条目实际是 `L-CG-2`。 | 指向 `L-CG-2`。 |
| `P2-2` | §7.2 | 「按默认容量 2000 会话 × 200 B ≈ 0.4 MB」——`AGENT_LIMITS.conversationStateCap` 实际是 **5000**（`limits.ts:62`），`conversationStateTtlMs` 是 **30 min**（`:63`）。 | 改为 5000 × ~200 B ≈ 1 MB。 |
| `P2-3` | §4.5、§12 | `planPassRecovery` 与新 `recover` 的优先级未定义。`authentication_error` 一旦被分类成 `recover`，`planPassRecovery`（`plan.ts:415-426`）在本轮就不可达；但 `failureRecovery.enabled=false` 时它又必须照旧生效。 | 明写：`recover` 分支仅在 `failureRecovery.enabled` 为真时存在，且**独占** `state.refreshes` 预算；`planPassRecovery` 保留为关开关时的路径。 |
| `P2-4` | §11 回滚第 ③ 条 | 「`source='menu'` 行会被 `stats.ts` **静默丢弃**（不报错、不影响读取）」——这句是错的。`stats.ts:72` 是 `bySource[row.source] += Number(row.hints)`，而 `bySource` 是 `stats.ts:64` 的显式对象字面量，对未初始化的键执行 `+=` 会得到 **`NaN`**，于是来源分布整块显示异常。 | 明确要求 `stats.ts` 用 `?? 0` 兜底（`bySource[row.source] = (bySource[row.source] ?? 0) + Number(row.hints)`），让**旧代码对新来源也安全**；回滚后旧行计为「未知」而不是污染数字。 |
| `P2-5` | 附录 D | 示例序列有事实错误：turn 6 写 `mode=reminder`，但那是 `wait` 动作产出的**一行**文本，按 `P1-10` 应为 `continue`；turn 9 的终态块没写 `mode`（应为 `pointer`）；turn 跳号 5→6→8→9 未说明。 | 逐行修正 mode 并补一句「省略的 turn 表示无块」。 |
| `P2-6` | `AC-CG-19` | 第二轮把热路径目标定在 0.05 ms 且**未达成**（README 已如实登记）。本轮把「无到达路径」的目标收得更紧到 0.02 ms，属于同一台机器噪声量级之下的指标。 | 主断言保留「非到达路径 p95 < 60 ms」（沿用 `hotpath-budget.test.ts` 口径），0.02 ms 降级为**只打印的观测值**，不做门禁。 |
| `P2-7` | §6.1 | 未说明 `menu.maxIds` 与既有 `capability.maxCards` 的关系：菜单可以给 3 个 id，而卡片仍最多 `maxCards`（默认 2）个。 | 补一句：`menu.maxIds` 上限 `menuMaxIdsCeiling = 3` 与 `maxCards` **互相独立**，管理员调小 `maxCards` 不应连带缩菜单。 |
| `P2-8` | §5 表格 | 文件表缺 `P1-4` 需要的三处改动：`src/lib/agent/types.ts` 的 `ToolResultSketch.mediaCode`、`digest/messages-anthropic.ts`、`digest/messages-openai.ts`。 | 补进 §5 表格（第 15/16/17 项）。 |
| `P2-9` | §8.1 | **`tests/unit/agent/config.test.ts` 不存在。** 目标里要「扩 `menu` / `failureRecovery` 的 clamp 边界」，但该文件从未存在；`clampAgentConfig` 的既有测试在 `tests/unit/agent/policy-and-api.test.ts:13,57,69`。 | 改指 `tests/unit/agent/policy-and-api.test.ts`。 |
| `P2-10` | §5 第 33 项、§8.1 | **`tests/ui/agent-capability/` 目录不存在。** 控制台侧的十个能力相关测试都在 `tests/ui/intelligence/`（含 `capability-tab.test.tsx`、`capability-settings.test.tsx`、`capability-copy.test.ts`、`capability-contract.test.ts` 等）。 | 改指 `tests/ui/intelligence/capability-tab.test.tsx`；§8.1 的「UI 套件」一栏改为该目录下 10 个文件。 |

---

## 0. 一句话结论

第二轮让快速模型在任务到达的**同一个请求**里判断「要不要用能力」。本轮补上两端：**到达期的确定性兜底**（没有快速模型也必须让 Agent 知道网关有这个能力，`CG-1`）与**调用期的失败闭环**（Agent 真的去调了、失败在 401/429/400 上时，网关要按错误码分类地再干预一次，而不是把同一张卡重复 5 遍，`CG-2`~`CG-5`）。零 DDL、零新路由、零新依赖、零新增模型调用。

---

## 1. 概述

用户本轮的原话是：「主 Agent 在刚刚接到任务的时候，反思 agent 也要立刻获取到任务……**现在看起来用户的 Agent 在执行任务的时候，是没法正确的使用 aragonrouter 的各种相关 AI 能力的**」。第二轮已经把「立刻获取任务」做到了——`intake/arrival.ts` 判定到达、`intake/ticket.ts` 在同一个请求里有界等待快速模型、`cap-v2` 指令式卡随该请求注入。但用户观察到的现象（Agent 还是不会用能力）在代码里能对得上号：**干预只在「快速模型可用 + 词表命中或分诊说需要」这一条窄缝里发生**，缝外的三种典型情形全是零字节：① 部署里没配快速模型（`DEFAULT_AGENT_CONFIG.fast.target = null`，这是默认值），分诊根本不启动，只剩词表；② 词表为了精确率把「做个咖啡店落地页」「配个图」这类**隐性**需求全部放走；③ Agent 真的照着卡去调了、但收到 401/429/400，此后的补发块与失败前**逐字节相同**，Agent 得不到任何新信息，于是改用 CSS 渐变交差。

本设计因此把「能力感知」从一个**提示器**改造成一个**闭环**：到达期先发一条**确定性能力菜单**（`mode="menu"`，≤ 320 字符，无模型、无等待、每任务一次），让「只配了 LLM API」的客户端也知道网关能做什么；调用期再用一个**纯函数失败分类器**把客户端工具结果里的媒体错误码（`MEDIA_ERROR_CODES` 全 28 个，穷举表）翻译成四种动作——`recover`（重铸通行证）、`escalate`（换成带完整字段表的参数级块，每任务至多一次）、`wait`（静默 N 轮 + 一句「稍后重试」）、`terminal`（终态：清账本，告诉 Agent 不要再试，并给 Studio 出口）。

闭环的第三处补丁是**采纳抑制**：客户端会压缩历史（Claude Code 的 compaction），一旦那次 `POST /media/images/generations` 被压掉，`usedInHistory` 就认为「还没调」，账本于是把已完成的活儿再提醒 5 次。本轮用一条**只读的索引查询**（`request_logs.api_key_id + capability + status < 400 + created_at >= 任务开始`）把「真的调过」这件事查回来，命中即静默。它同时解释了为什么本设计**不需要任何新表**：成功调用的事实已经落在 `request_logs` 里，采纳率统计（`capability/adoption.ts`）本来就在用它。

三条改动合起来满足用户的要求：能力是**在 AragonRouter 侧**产生的，用户侧只需要 `Base URL + ar- Key`；上下文成本被严格约束（菜单 320 字符/任务、参数级块每任务 1 次、失败静默有界）；所有新增行为都在 `capability.menu.enabled` / `capability.failureRecovery.enabled` 两个开关后面，关掉即**逐字节回到第二轮**。

---

## 2. 事实基础：代码级现状审计

### 2.1 一次请求今天实际走的路

| 步骤 | 代码位置 | 本轮是否触碰 |
| --- | --- | --- |
| 解析会话、解析计划 | `src/lib/agent/pipeline.ts` `beginAgentTurn`（`parseConversation` → `resolveAgentPlan`） | 否 |
| 判定任务到达并写账本锚点 | `capability/intake/ticket.ts` `noteTaskArrival` | 否（只在 `menu` 里另存一个 hash） |
| 分诊决策 | `capability/intake/plan.ts` `planIntake`（9 个 skip 原因） | 否 |
| 分诊执行/等待/寄存 | `capability/intake/ticket.ts` `planIntakeTicket`、`runWaiting`、`parkLate` | 否 |
| 能力块组装 | `capability/plan.ts` `planCapabilityHints`（wants 优先，否则 `planContinuation`） | **是**（新增 menu 分支与失败分支） |
| 预算与渲染 | `inject/budget.ts` `allocateCapability`、`inject/blocks.ts` `capabilitySection`、`capability/card.ts` | **是**（`menu` 走文本分支；新增 4 个块渲染函数） |
| 账本/粘性/通行证恢复 | `capability/plan.ts` `dueLedger`、`pruneSticky`、`planPassRecovery` | **是** |
| 活动流与统计 | `pipeline.ts` `capabilityDetail` / `recordHints`、`capability/stats.ts` | **是** |

### 2.2 已验证的缺口（每条都指到代码）

- **CG-1（P1，本轮主目标）没有快速模型时，到达期零干预。**
  `capability/intake/plan.ts:57-62` 的 `isEnabled()` 要求 `plan.fast !== null`；`DEFAULT_AGENT_CONFIG.fast.target === null`（`config.ts:85`）。所以默认部署下 `planIntake` 返回 `skip('off')`，到达请求只剩词表；而词表（`lexicon-zh.ts` / `lexicon-en.ts`）是「为精确率而不是召回率写的」——`做个咖啡店落地页`、`配个图`、`把这段文案做成短视频` 一个都不命中。**结果：用户说的「只配 LLM API 就有能力」在默认部署里从未发生。**
- **CG-2（P1）失败不可分类，补发是复读机。**
  `capability/plan.ts` `dueLedger` 只判断「用了没有」，不看「试过、失败了」。Agent 收到 `429 quota_exceeded` 后，接下来的 5 次补发块与第一次**逐字节相同**（`reminderHead` 不接受任何错误输入），Agent 没有任何新信息。
- **CG-3（P1）唯一的失败恢复分支绑在一个过窄的信号上。**
  `planPassRecovery`（`plan.ts:414-426`）只在「最后一条工具结果里出现 `authentication_error`」且「账本不再 due」时触发，且只认这一个码。媒体面的终态错误（`tier_denied` / `capability_disabled` / `capability_not_configured` / `capability_unavailable` / `storage_quota_exceeded` / `no_credential`）会让 Agent 白试 5 次；形状类错误（`invalid_request` / `text_too_long` / `unsupported_media` / `content_rejected` / `request_too_large`）本该升级成「字段表」，却只重复压缩卡。
- **CG-4（P2）历史被压缩后，「已调用」判定失效。**
  `usedInHistory`（`plan.ts:91-96`）只读 `conv.messages` 里的 `toolCalls`。客户端压缩历史后，那次调用消失，账本重新开张 → 已完成的图片任务被再提醒最多 5 次（浪费上下文，且会让 Agent 重复生图、白花钱）。
- **CG-5（P2）短任务不构成「到达」。**
  `detectTaskArrival`（`intake/arrival.ts:26-29`）要求 `length >= taskMinChars(8)` 或 CJK `>= taskMinCjkChars(4)`。「画只猫」「配个图」（3 个汉字）连到达都不算，分诊与账本都不会碰它。
- **CG-6（P2）分诊超时后整轮失去干预。**
  `ticket.ts` `runWaiting` 超时返回 `{ triage: 'timeout' }`，结论晚到才寄存（`parkLate`）。若晚到的结论是 `NEED: none`，这个会话的首轮就是零字节，且 `waitMs` 已经白花。
- **CG-7（P3）管理员无法解释「为什么没收到菜单」，也没有菜单这一环。**
  `capability/chain.ts` 是 14 步闸门链路，其中 `executor` 是最后一步；第二轮新增的 intake 决策只体现在 `agent_runs` 与概览计数里，链路解释里没有它。
- **CG-8（P3）来源枚举是硬编码的 5 值。**
  `capability/types.ts:7-13`（`CAPABILITY_SOURCES`）与 `capability/stats.ts:64`（`bySource` 对象字面量）两处必须同步；`stats.ts` 对未知来源是**静默丢弃**。新增来源若不改这两处 + 控制台镜像，数据会无声消失。
- **CG-9（P3）`agent_runs` 不记「这块卡回应了哪个错误码」。**
  `pipeline.ts:321-329` 的 `capabilityDetail` 只有 `ids / sources / mode / units`。事后无法回答「补发有没有起作用、失败恢复有没有降级」。

---

## 3. 目标与非目标

### 3.1 目标

1. **G1**：在**任何**部署形态下（有/无快速模型、有/无 ORIGIN、开/关分诊），一个带 shell 的客户端在**任务到达的那个请求**里至少收到一次「网关能做什么」的确定性提示，且每个任务至多一次、≤ 320 字符。
2. **G2**：把媒体面的 28 个错误码翻译成 4 种恢复动作，并让补发块**随失败而变化**（不是复读）。
3. **G3**：终态错误（这个调用者永远调不通）**立即停止**账本，最多说一次，并给 Studio 出口。
4. **G4**：形状类错误**升级一次**到由 `MEDIA_OPERATIONS` 派生的字段级块（不手写、不漂移）。
5. **G5**：历史被压缩后不再重复提醒已经成功的调用（用 `request_logs` 的只读索引查询）。
6. **G6**：全部行为可解释（链路第 15 步 + 活动流 `reactsTo` + 5 个新计数器），可灰度（2 个开关），可回滚（关开关 = 逐字节回到第二轮）。

### 3.2 非目标

- 不新增 REST 路由、不新增表、不新增 DDL、不新增依赖、不新增模型调用（菜单是纯确定性代码；升级块是纯派生文本）。
- 不改媒体面的任何错误码、状态码或配额语义；不改转发主路径；不改 `arp1.` 通行证的格式与 TTL。
- 不做「网页文本搜索」（媒体面没有这个能力，第二轮已登记为非目标）。
- 不做多实例共享（菜单 hash、账本、静默计数仍在进程内存里；多实例最坏是每个实例各发一次菜单）。
- 不做「自动替 Agent 调用能力」——网关永不执行工具，永不改写响应。

---

## 4. 技术设计

### 4.1 三层结构与决策优先级

```
到达请求(tail=user_text)
   │
   ├─(a) 词表/寄存 need 命中 ─────────────► L1 卡或 L1b 续接（既有，第二轮）
   ├─(b) 分诊在本请求返回 NEED ───────────► 指令卡 cap-v2 + Task note（既有，第二轮）
   ├─(c) 分诊在等/结论将晚到/后台跑 ────────────► 不发菜单（避免双块）
   └─(d) 上面都没有，且是任务到达 ───────► 【新】menu（≤320 字符，每任务 1 次，无模型）
续接请求(tail=tool_result)
   │
   ├─(e) 上一条工具结果里有媒体错误码 ──► 【新】failure 动作：recover/escalate/wait/terminal
   ├─(f) 账本 due 且确认未调用 ─────────► 压缩补发卡（既有，第二轮）+ 【新】request_logs 复核
   └─(g) 粘性/as 轮询/通行证恢复 ───────► 既有
```

**唯一入口不变**：`planCapabilityHints(input)`。新版本（伪代码，替换 `capability/plan.ts:433-438`）：

```ts
export function planCapabilityHints(input: PlanHintsInput): CapabilityOutcome {
  if (!input.plan.capability) return NO_CAPABILITY;
  const wants = collectWants(input);                    // 既有：词表 ∪ 寄存 need
  if (wants.size > 0) return planForWants(input, wants); // (a)(b)：不动
  const menu = planCapabilityMenu(input);                // (d)：新增，见 4.3；不适用时返回 null
  if (menu) return menu;
  return planContinuation(input);                        // (e)(f)(g)：内部加失败分支
}
```

**优先级理由**：菜单是「无意图时的背景知识」，一旦有具体需要（词表/分诊/寄存）就必须让位给卡片——绝不在同一个请求里塞两块能力块（`CA-INV-5` 的延伸：一个请求至多一块）。

`【R-v2-P1-1】` 关于 (c)/(d) 的边界澄清：(c) 拦下的是 `timeout` 与 `detached`（前者结论将晚到、后者在后台跑），(d) 接手的是 `null` 与 `'none'`。`'hit'` 由 (b) 消化、`'late'` 在本请求不可能出现（注入之后才算出）。这张四行表就是 §4.3 门 #2 的完整判定源。

### 4.2 请求时序（等待/失败两条链）

```
T0 客户端发首轮任务 ──► beginAgentTurn
   └─ noteTaskArrival（写 state.arrival）
   └─ planIntakeTicket
        ├─ 分诊可跑 → 有界等待 → 按时返回 NEED → compose(triage='hit', needs) → 卡片
        │                                   → 按时返回 none → compose(triage='none') → 菜单
        │                                   → 超时        → compose(triage='timeout') → 无块
        └─ 分诊不可跑（off/no_fast_model/cooling/busy/quota/no_catalogue/no_executor/no_arrival）
                                     → compose(无 triage) → 菜单
T1 客户端带 tool_result 回来（Agent 已调过一次，失败）
   └─ planContinuation
        └─ classifyMediaFailure(conv) → action
             ├─ recover   → 新通行证的紧凑块（不计入 reminders 预算）
             ├─ escalate  → 字段级块，每任务 1 次
             ├─ wait      → 一句「稍后重试」+ 静默 2 轮（每任务至多 3 次 wait）
             ├─ terminal  → 一句终态 + 清账本（每任务 1 次）
             └─ silent    → 不注入，只计数
```

`【R-v2-P1-3】` 补充：T1 的四个动作都需要**账本**，而账本原本只由 `mode='card'` 打开（`plan.ts:156`）。若 T0 只发出了菜单（没有卡片），`state.task` 为 `null`，四个动作会全部落空——因此 `planFailureResponse` 在动手之前先 `state.task ?? openLedgerFromFailure(...)`。不做这一步，本轮最想修的「只配了 LLM API 的用户 Agent 调不动能力」场景依旧得不到任何干预。

### 4.3 WP-1：能力菜单（`mode="menu"`）

**新文件** `src/lib/agent/capability/menu.ts`。

```ts
/** What the menu needs from the request; a subset of PlanHintsInput, so tests stay cheap. */
export interface MenuInput {
  plan: AgentPlan;
  conv: NeutralConversation;
  config: AgentConfig;
  convKey: string | null;
  /** This request's triage outcome; a non-null value means the triage speaks for the arrival. */
  triage: TriageOutcome | null;
  /** The arrival already detected by the pipeline (avoid hashing the task text twice). */
  arrival?: TaskArrival | null;
  preview?: boolean;
  now?: number;
}

/**
 * The deterministic fallback (spec CG 4.3): when nothing else speaks for a new task, one short
 * block names the capabilities this caller may use today. No model call, no wait, at most once
 * per task. `null` means "not this request".
 */
export function planCapabilityMenu(input: MenuInput): CapabilityOutcome | null;
```

**触发条件（全部满足才发，任一不满足返回 `null`）**

| # | 条件 | 不满足时计数 |
| --- | --- | --- |
| 1 | `config.capability.menu.enabled` | `capability_menu_off` |
| 2 | 分诊**没有替到达说话**：`input.triage` 为 `null` 或 `'none'`（`【R-v2-P1-1】`，见下） | `capability_menu_superseded` |
| 3 | `convKey !== null` | —（无会话键时一切记忆都不可用，静默） |
| 4 | 到达：`detectTaskArrival(conv, { minChars: menu.minChars, minCjkChars: menu.minCjkChars })` 非空 | `capability_menu_no_arrival` |
| 5 | `classifyExecutor(conv.toolNames)` 为 `shell` 或 `script` | `capability_no_executor`（既有计数词） |
| 6 | `listUsableCapabilities(plan, now)` 非空且不抛错 | `capability_unmet`（既有）/ 抛错走既有 `inject_error` |
| 7 | `menuContext(input)` 成功（**只解析 ORIGIN，不铸造通行证**，`【R-v2-P1-2】`） | `capability_no_origin`（既有） |
| 8 | 本任务尚未发过菜单：`state.menu?.hash !== arrival.hash` | `capability_menu_dedup` |
| 9 | `config.capability.exclude` 过滤后仍 ≥ 1 个 | `capability_menu_empty` |

**门 #2 的精确语义（`【R-v2-P1-1】`，v1 此前后矛盾）**

v1 把门 #2 写成「本请求没有分诊结论（`input.triage === null`）」，而 §4.2 与 `AC-CG-04` 又要求「分诊返回 `none` 的请求**要**带菜单」——照门实现则 `triage='none'` 永远发不出菜单，`AC-CG-04` 不可满足。v2 统一为**「分诊有没有替这次到达说话」**：

| `input.triage` | 谁在说话 | 菜单 |
| --- | --- | --- |
| `null` | 没人（分诊没跑，或跑了但 `unparsed`/`failed`，或这次根本没有到达） | **发** |
| `'none'` | 分诊说了「不需要能力」——它回答的就是这次到达 | **发**（菜单是背景知识，与「这一步不需要调用」不矛盾） |
| `'hit'` | 分诊给出 NEED，指令卡已经在同一请求里 | 不发 |
| `'timeout'` | 结论将晚到（`parkLate`），§4.2(c) 为避免双块而留白 | 不发 |
| `'detached'` | 分诊在后台跑，答案随下一请求 | 不发 |
| `'late'` | **本请求不可能出现**：它在注入之后才算出（`pipeline.ts:458`），因此无需特判 | — |

补充两点实现事实：① `TriageOutcome` 是 5 值字符串，不是分诊结果对象（`turn-types.ts:7`）；② `extra.triage === null` **同时**表示「分诊没跑」与「跑了但 `unparsed`/`failed`」，因为 `extraOf`（`ticket.ts:192-197`）只映射 `need→hit`、`none→none`，其余给 `null`。两者对本轮的处理相同（都发菜单），所以不需要再区分——但**不能**用 `null` 去反推「分诊没跑」，那是 v1 §6.5 把链路 code 写成 `triage_ran` 时的隐含假设，v2 已改为 `superseded`（见 §6.5）。

**门 #7：为什么必须是 `menuContext` 而不是 `cardContext`（`【R-v2-P1-2】`）**

`cardContext`（`plan.ts:113-133`）在 `pass.enabled && !preview` 时**无条件 `mintCapabilityPass`**。若菜单复用它，就会为**每一个任务**铸造一枚 `arp1.` 通行证——这恰恰是 `L-CG-1` 与 `OQ-CG-1` 明确要避免的（无差别发证 = 把凭证发给每个任务、扩大通行证攻击面）。因此新增一个只做一半的上下文构造器：

```ts
/**
 * What a menu needs: the origin, and nothing else (spec CG 4.3). Deliberately NOT `cardContext`:
 * a menu is background knowledge, not "the gateway judged this task needs it", so it must never
 * mint a pass (`L-CG-1`). Same origin gate as the cards, so a deployment without a resolvable
 * ORIGIN still gets no menu instead of a broken URL.
 */
export function menuContext(input: MenuInput): { origin: string } | null;
```

`menuContext` 只调 `resolveOrigin({ publicOrigin, request })`，失败时计 `capability_no_origin` 并返回 `null`。它**不**读 `pass.*`、**不**调 `mintCapabilityPass`、**不**看 `preview`——菜单在任何模式下都长得一样（除了 `preview` 时额外不写 `state.menu`）。


**阈值**：菜单用**自己的**到达阈值 `menu.minCjkChars = 3`、`menu.minChars = 8`（`minChars` 沿用 `CAPABILITY_LIMITS.taskMinChars` 的默认值），以修 `CG-5`；分诊仍用原阈值（`intake/arrival.ts` 的默认参数 = `CAPABILITY_LIMITS.taskMinChars / taskMinCjkChars`），**已发布行为不变**。实现方式：给 `detectTaskArrival` 增加可选第二参数：

```ts
export interface ArrivalThreshold { minChars?: number; minCjkChars?: number }
export function detectTaskArrival(conv: NeutralConversation, threshold: ArrivalThreshold = {}): TaskArrival | null;
```

`isSubstantial(text, threshold)` 读 `threshold.minChars ?? CAPABILITY_LIMITS.taskMinChars`。

**选择哪些能力**：取 `listUsableCapabilities` 的前 `menu.maxIds`（默认 3）个。`describeCapabilitiesFor`（`src/lib/media/view.ts:500-503`）按 `CAPABILITY_IDS` 顺序产出，所以菜单顺序是**确定**的（`ai_image → ai_video → tts → image_search → video_search → audio_search`）。管理员**不能**重排菜单（见 §12 限制 `L-CG-2`）。`menu.maxIds` 与既有 `capability.maxCards` **互相独立**（`【R-v2-P2-7】`）：卡片仍受 `maxCards`（默认 2）约束，菜单受 `menu.maxIds`（默认 3、硬顶 `menuMaxIdsCeiling = 3`）约束，管理员调小 `maxCards` 不应连带缩菜单。


**菜单文本**（`card.ts` 新增 `menuBlock(ids, context)`，逐字节见附录 A）：只含能力 id + `method path`，认证一句、取形状一句、免责一句。**不含**用户文本、不含 Task note、不含字段表、不含配额数字（配额在卡片里才给，避免菜单变成价目表）。

**预算**：`inject/budget.ts:159` 把 `continue` / `pointer` 归为「文本模式」。本轮把 `menu` 加入这一支（`cap.mode === 'continue' || cap.mode === 'pointer' || cap.mode === 'menu'`），计价方式不变：`head` 的整体单位数记到**第一个 id**，其余 id 记 0 单位（这样按来源/按能力的 `hints` 计数仍是「每个被点名的能力各 +1」，与指针块一致）。

**`menuMaxChars = 320` 是渲染期硬上限，但它是「删 id」的后备手段，不是主路径**（`【R-v2-P0-1】`）。v1 的附录 A 模板实测 **418 字符**，即使删到只剩 1 个 id 仍有 331 > 320，于是 `mode="menu"` 会被永久丢弃——本轮主目标当场归零。v2 因此把附录 A 重写成紧凑模板（3 个生成能力 **306** 字符，最坏检索三连 **314**），并加两道门：

1. **模板门（测试级）**：`menu.test.ts` 断言「3 个 id 的最坏组合 ≤ 318 字符」，其中「最坏组合」= `CAPABILITY_IDS` 里路径最长的 3 个能力；模板一旦涨价，测试先红，而不是线上静默丢块。
2. **渲染门（运行时）**：超过 `menuMaxChars` 时才按 `ids` 顺序**删减尾部的 id**（不是截断文本）；只留 1 个 id 仍超限则整块丢弃并 `degraded(budget)`——沿用「绝不截断」的不变量 `CA-INV-6`。

**与子池下限的关系（v1 遗漏的二次扼杀）**：`allocateCapability`（`budget.ts:155-158`）在文本模式下先判 `headUnits > pool` 就整块 `degradeCapability`，而 `pool = min(capabilityUnits, room)`、`capabilityUnits` 被 `clampCapability` 夹到 **最小值 400**（`config.ts:239`）。菜单是纯 ASCII，`unitsOf` 与 `length` 相等，因此 314 字符 = 314 单位，安全落在 400 之下并留 86 单位余量。**这条余量必须在测试里锁住**：管理员把 `budgetUnits` 调到 400 时菜单仍必须发出（`menu.test.ts` 一例）。


**状态**：`capability/state.ts` 的 `CapabilityState` 增加

```ts
/** The last task that received the deterministic menu (`null`: none). One menu per task hash. */
menu: { hash: string; atMs: number; turn: number } | null;
```

`remember()`（`plan.ts:146-158`）增加对 `menu` 的写入；`fresh()` / `copyOf()` 同步。

**来源标记**：`CapabilitySource` 增加 `'menu'`，并同步 `CAPABILITY_SOURCES` 与 `stats.ts:64` 的 `bySource` 初值（`CG-8`）。`agent_capability_daily.source` 是 TEXT、无 CHECK，**无需迁移**。

**版本与规则句**：菜单用 `cap-v1`（`CAPABILITY_RULES` 的「可选文档」措辞与它的语气一致）。指令式语气只属于「网关判定任务需要它」的卡。

### 4.4 WP-2：失败分类器（`failure.ts`，纯函数）

**新文件** `src/lib/agent/capability/failure.ts`。

```ts
/** What the gateway should do about a media call that just failed. */
export type FailureAction = 'recover' | 'escalate' | 'wait' | 'terminal' | 'silent';

export interface MediaFailure {
  /** The capability the failed call was for, when the failing line names it. */
  id: CapabilityId | null;
  code: MediaErrorCode;
  action: FailureAction;
  /**
   * Seconds to wait before a retry, **when the client happened to inline one** (spec CG `P1-5`).
   * The real hint is the `Retry-After` response header (`api-helpers.ts:595-597`), which never
   * reaches a tool result, so this is `null` in practice; the wording must not depend on it.
   */
  retryAfterS: number | null;
}

/**
 * Read the last tool result for a stable media error code (spec CG 4.4). Deterministic, no IO,
 * never throws: an unrecognised shape is `null`, and a code outside the table is a build error.
 */
export function classifyMediaFailure(conv: NeutralConversation): MediaFailure | null;
```

**扫描边界（`【R-v2-P1-4】`，v1 的「2000 字符」是无效承诺）**

v1 写「只看最后一条携带 `toolResults` 的消息，拼接上限 `CAPABILITY_LIMITS.failureScanChars = 2000` 字符」。这行不通：工具结果预览被 `clip(singleLine(text), AGENT_LIMITS.toolResultPreviewChars)` 裁到 **160 字符且只保留头部**（`digest/messages-anthropic.ts:64`、`digest/messages-openai.ts:87`；常量在 `limits.ts:42`）。而真实错误体是 `{ error: { message, code } }`（`api-helpers.ts:598`）——`code` 排在 `message` **之后**，只要 message 稍长就会被挤出 160 字符窗口，分类器于是永久返回 `null`，本轮闭环整体失效。

本仓库对同一类问题已有既定解法：`ToolCallSketch.media` 就是「在解析期从未截断的原文里抽取端点」并留下了原因注释（`digest/messages-anthropic.ts:70-82`）。本轮照抄这个模式：

```ts
// src/lib/agent/types.ts —— 与 ToolCallSketch.media 同构
export interface ToolResultSketch {
  id: string | null;
  isError: boolean;
  preview: string;
  /**
   * The media error code found on the untruncated result text at parse time (spec CG 4.4):
   * `preview` keeps only the first 160 characters, and the code sits *after* `message` in
   * `{ error: { message, code } }`, so it would otherwise be invisible.
   */
  mediaCode?: MediaErrorCode;
}
```

`mediaTraceOf` 的姊妹函数（放在 `digest/messages-anthropic.ts`，由 OpenAI 解析器一并引用）：

```ts
/** The one media error code a tool result carries, read from the whole text (max `failureScanChars`). */
export function mediaCodeOf(text: string): MediaErrorCode | undefined;
```

实现要点：

1. 扫描上限 `CAPABILITY_LIMITS.failureScanChars = 2000` **作用于此**（完整结果文本），不再作用于预览——这才是这个常量该在的位置。
2. 先做一次 `text.includes('"code"')` 的廉价预筛，绝大多数工具结果在此返回 `undefined`。
3. 正则只有一种，交替分支由 `MEDIA_ERROR_CODES` 生成，模块加载期构造一次：
   ```
   /"code"\s*:\s*"(invalid_request|...|upstream_timeout)"/
   ```
   由 `new RegExp('"code"\\s*:\\s*"(' + MEDIA_ERROR_CODES.join('|') + ')"')` 构造。`{ error: { message, code } }` 里 `"code"` 与值之间确无其他字符，因此**子串匹配成立**；`message` 里若出现 `"code":"..."` 字样也只是极小概率误命中，后果上限是多一块字段表（见 `R-CG-3`）。
4. `classifyMediaFailure` 的读取顺序：**先 `mediaCode`，再回退扫 `preview`**。回退分支保留，是因为 `preview` 仍可能自己就带完整的短错误体（`{"error":{"message":"x","code":"not_found"}}` 只有 38 字符）；两条路径给出同一个结论时不计双重成本。

**`retryAfterS` 的诚实说明（`【R-v2-P1-5】`）**

v1 说它来自「the client's error body carried `retryAfterS`」。实际错误体是 `{ error: { message, code, …extra } }`（`api-helpers.ts:588-599`），**重试秒数只走 `Retry-After` 响应头**（`:595-597`），响应头不进工具结果，客户端也不会把它写进预览。所以该字段实际上恒为 `null`。保留它是为了让 `wait` 文案在「客户端恰好把秒数抄进预览」时能用到，但**文案不得依赖它**（§4.5 的 `wait` 行已据此改写）。

**能力归属**：若同一段文本里出现某个 `CAPABILITY_HINTS[id].pathFragment`，则 `id` = 该能力；否则 `id = null`（分类器仍给出动作，但 `escalate` 只会作用于**账本里还欠着**的能力）。


**动作全表（穷举，`Record<MediaErrorCode, FailureAction>`；新增码会编译报错）**

| 动作 | 错误码 | 客户端可见 | 理由 |
| --- | --- | --- | --- |
| `recover` | `authentication_error` | 是 | 通行证过期：重铸一枚新的就能过（`planPassRecovery` 的推广） |
| `escalate` | `invalid_request`、`text_too_long`、`request_too_large`、`asset_too_large`、`unsupported_media`、`content_rejected`、`not_found` | 是 | 压缩卡缺少形状信息：换一次字段级块才有意义 |
| `wait` | `quota_exceeded`、`too_many_inflight`、`too_many_jobs`、`upstream_rate_limited`、`upstream_unavailable`、`upstream_timeout`、`invalid_provider_response`、`egress_unavailable` | 是 | 现在重试只会再撞一次；先静默，再让 Agent 决定 |
| `terminal` | `tier_denied`、`capability_disabled`、`capability_not_configured`、`capability_unavailable`、`no_credential`、`storage_quota_exceeded` | 是 | 这个调用者永远调不通：停止一切提醒，给 Studio 出口 |
| `silent` | `invalid_cursor`、`conflict`、`job_already_finished`、`probe_throttled`、`confirm_required`、`scope_changed` | **否**（管理端专用） | 与本任务的能力调用无关，不注入、只计数 |

（**28 个码，28 行覆盖**：`recover 1 + escalate 7 + wait 8 + terminal 6 + silent 6 = 28`。`MEDIA_ERROR_CODES` 是 `src/lib/media/types.ts:381-410` 的 `as const` 数组，`Record<MediaErrorCode, FailureAction>` 因此是穷举契约；`MEDIA_ERROR_STATUS` 在同文件已有 28 行先例。）

**为什么 `silent` 组里有 5 个码「客户端永远看不到」（`【R-v2-P1-8】`，v1 把它们错分了）**

v1 把 `confirm_required` 归 `escalate`、把 `scope_changed` 归 `recover`。核对代码后这五个码**只从管理端抛出**（`media/errors.ts:240-268`）：

| 码 | 抛出者 | 语义 | v1 分组 | v2 分组 |
| --- | --- | --- | --- | --- |
| `confirm_required` | `ConfirmRequiredError` | 「这次实测会上真账单，先确认」 | `escalate` | `silent` |
| `probe_throttled` | `ProbeThrottledError` | 「这把凭证刚测过，等一下再测」 | `silent` | `silent` |
| `no_credential` | `NoCredentialError` | 「这个上游没有凭证可测」 | `terminal` | `terminal`（保留：客户端确实会遇到「该上游无凭证」的 400） |
| `conflict` | `CapabilityConflictError` | 「能力内重名」 | `silent` | `silent` |
| `scope_changed` | `CapabilityScopeChangedError` | 「批量操作的选择在确认期间变了」 | **`recover`** | `silent` |

`scope_changed` 的 v1 归组在语义上完全不成立：它是 409 的「管理员批量选择变化」，与 `arp1.` 通行证毫无关系；把它当 `recover` 会白白消耗 `state.refreshes` 预算。v2 归 `silent`。

因此 `AC-CG-07` 的「28 码全表逐行一致」是**假覆盖**：真正常走的只有 22 个码。v2 的 `AC-CG-07` 补一条断言：**4 个纯管理端码（`confirm_required` / `probe_throttled` / `conflict` / `scope_changed`）在客户端 `tool_result` 路径上不产生任何注入**（`no_credential` 不在此列，它保留在 `terminal`）。

**成本**（`【R-v2-P1-4】` 修正后）：一次 `includes('"code"')` 预筛 + 至多一次正则，扫描上限 2000 字符，只在 `tailKind === 'tool_result'` 的请求上跑，且只在 `config.capability.failureRecovery.enabled` 为真时跑。抽取发生在 digest 解析期，与既有的 `mediaTraceOf` 同一位置、同一量级。

### 4.5 WP-3：账本 v2（升级、静默、终态）

`capability/state.ts` 的 `TaskLedger` 增加 4 个字段（内存，无 DDL）：

```ts
export interface TaskLedger {
  hash: string;
  startedTurn: number;
  ids: CapabilityId[];
  note: string | null;
  source: CapabilitySource;
  reminders: number;
  lastReminderTurn: number;
  /* ---- round 3 (spec CG 4.5) ---- */
  /** Failure actions already spent on this task: at most 1 escalate, 3 wait, 1 terminal. */
  escalations: number;
  waits: number;
  terminal: boolean;
  /** The media error code this task last answered (`null`: none since the card). */
  lastError: MediaErrorCode | null;
  /** Reminders are muted until this turn (a `wait` action buys silence). */
  mutedUntilTurn: number;
}
```

`ledgerOf()`（`plan.ts:165-181`）初始化新字段为 `0 / 0 / false / null / 0`。

**新常量**（`limits.ts` 的 `CAPABILITY_LIMITS`）

| 常量 | 值 | 理由 |
| --- | --- | --- |
| `menuMaxChars` | `320` | 与 `pointerMaxChars(300)` 同量级；附录 A 的模板**实测 306**（3 个生成能力）/ **314**（最坏检索三连），余量 6。**注意**：该值是渲染时的删 id 后备门，不是主路径——`【R-v2-P0-1】` |
| `menuMaxIdsCeiling` | `3` | 上限硬顶，管理员只能调小 |
| `failureScanChars` | `2000` | 一条 `curl` 错误体远小于此 |
| `escalateMaxChars` | `900` | 通用头 + 字段表；仍小于子池 2000 的 95% |
| `escalatePerTaskMax` | `1` | 升级只做一次，避免变成常驻长块 |
| `waitPerTaskMax` | `3` | 与 `passRefreshMax(3)` 对齐 |
| `waitMuteTurns` | `2` | 一次 `wait` 买 2 轮安静 |
| `terminalMaxChars` | `300` | 一句终态说明 |

**`planContinuation` 新版本（替换 `plan.ts:399-412`）**

```ts
function planContinuation(input: PlanHintsInput): CapabilityOutcome {
  const { conv, convKey } = input;
  if (conv.tailKind !== 'tool_result' || !convKey || conv.assistantTurns === 0) return NO_CAPABILITY;
  const state = capabilityStates().get(convKey, input.now ?? Date.now());
  const turn = conv.assistantTurns + 1;
  const sticky = pruneSticky(input, state, turn);
  const failure = input.config.capability.failureRecovery.enabled ? classifyMediaFailure(conv) : null;
  const reacted = failure ? planFailureResponse(input, state, { failure, turn }) : null;   // 新增
  if (reacted) return reacted;
  const unused = dueLedger(input, state, turn);          // 新增 mutedUntilTurn 判断
  if (unused) { ...既有 ledgerReminder... }
  if (sticky) return sticky.length > 0 ? reminderOf(input, sticky, 'sticky') : NO_CAPABILITY;
  return planPassRecovery(input, state);
}
```

**账本从哪来：`openLedgerFromFailure`（`【R-v2-P1-3】`，v1 的致命遗漏）**

v1 把四个动作的前置全写成 `task && …`。但账本**只由 `mode='card'` 打开**（`plan.ts:156`：`plan.mode === 'card' ? ledgerOf(...) : state.task`），而用户报的那个场景（「Agent 执行任务时无法正确使用能力」）恰恰是**只收到菜单、没收到卡片**的会话：`task === null` → `escalate / wait / terminal` 全部不满足前置 → 落到 `silent`/`null`。也就是说 v1 的失败闭环对**它最想修的那类会话整轮失效**。

修法是在失败发生时**惰性开账**：

```ts
/**
 * A failure that arrives before any card did still proves the task needs the capability, so the
 * task gets a ledger at that moment (spec CG `P1-3`). Without this, a menu-only session would have
 * no ledger and every bounded failure action would silently do nothing. Pure memory, no DDL.
 */
function openLedgerFromFailure(
  input: PlanHintsInput,
  state: CapabilityState,
  parts: { failure: MediaFailure; turn: number },
): TaskLedger;
```

逐字段规则：

| 字段 | 取值 | 理由 |
| --- | --- | --- |
| `hash` | `state.menu?.hash ?? state.arrival?.hash ?? \`failure:${failure.code}\`` | 优先挂到「这次任务的菜单」上；都没有时用错误码造一个稳定锚，避免空串与 `ledgerOf` 的 `?? ''` 撞车（`P1-9` 第 ② 点） |
| `startedTurn` | `parts.turn` | 失败就是任务开始被证明的时刻 |
| `ids` | `[failure.id]`，`failure.id` 为 `null` 时取 `Object.keys(state.shown)` | 分类器能指出能力就用它；否则用「这段时间被展示过的能力」 |
| `note` / `source` | `null` / `'sticky'` | 没有分诊句子，来源不是词表 |
| `reminders` / `lastReminderTurn` | `0` / `parts.turn` | 与卡片开账一致 |
| `escalations` / `waits` / `terminal` / `lastError` / `mutedUntilTurn` | `0 / 0 / false / failure.code / 0` | 新账本 |

**`terminal` 的两次终态不计入新账本**：`openLedgerFromFailure` 只在 `state.task === null` 时被调用，因此「清账本」之后用户说「再试一次」会走正常的 `noteTaskArrival` 新到达（新 hash），而不是复用这个锚。


**`planFailureResponse`（新增，`plan.ts`）**

```ts
/**
 * Answer a failed media call with the smallest block that changes the agent's next move
 * (spec CG 4.5). One action per request; every action is bounded per task, and the counter
 * that proves it happened is a skip-counter, never a body.
 */
function planFailureResponse(
  input: PlanHintsInput,
  state: CapabilityState,
  parts: { failure: MediaFailure; turn: number },
): CapabilityOutcome | null;
```

逐动作行为（`【R-v2-P1-3】【R-v2-P1-5】【R-v2-P1-9】【R-v2-P1-10】` 已并入本表）：

| 动作 | 前置 | 产出 | `mode` / `version` | 状态写入 | 计数器 |
| --- | --- | --- | --- | --- | --- |
| `recover` | `state.refreshes < passRefreshMax` | 紧凑续接块（重新铸造通行证，附带一句 `the previous pass expired`） | `continue` / `cap-v2` | `refreshes + 1`、`lastError` | `capability_failure_recover` |
| `escalate` | `task.escalations < escalatePerTaskMax` | **字段级块**（见附录 B） | `card` / `cap-v2` | `carryLedger(...)` 保留计数 + `escalations + 1`、`lastError` | `capability_failure_escalate` |
| `wait` | `task.waits < waitPerTaskMax` | 一行：`AragonRouter: <id> is rate limited or busy (code: <code>). Retrying now would likely hit the same state; wait, or tell the user.`（`retryAfterS` 非空时追加 ` Retry after {N}s.`） | **`continue`** / `cap-v2` | `waits + 1`、`mutedUntilTurn = turn + waitMuteTurns`、`lastError` | `capability_failure_wait` |
| `terminal` | `!task.terminal` | 一句终态 +（`studioPointer` 为真时）Studio 出口，见附录 C | **`pointer`** / `cap-v2` | `terminal = true`；**清空** `task` 与 `sticky` | `capability_failure_terminal` |
| `silent` | — | `null`（落到账本/粘性路径） | — | 仅 `lastError` | `capability_failure_silent` |

**`task` 的取法（`【R-v2-P1-3】`）**：上表的 `task` 一律指 `state.task ?? openLedgerFromFailure(input, state, parts)`——`state.task` 为空时惰性开账，**不是**「动作不执行」。`recover` 是唯一不需要账本的动作（它只依赖 `state.refreshes`）。

**为什么 `wait` 用 `mode='continue'`、`terminal` 用 `mode='pointer'`（`【R-v2-P1-10】`）**

`CapabilityMode` 本轮只加 `'menu'`（`types.ts:19`）。`wait` 与 `terminal` 都要产出文本块，必须有一个既有 mode 才能进 `CapabilityBlock.mode`（`types.ts:61`）→ `<aragon_capabilities mode="…">`（`blocks.ts:135`）→ `capabilityDetail.mode`（`pipeline.ts:328`）。`inject/budget.ts:159` 的**文本模式分支只认 `continue` / `pointer`**——选这两个就**零新增预算分支**：

- `wait` 是「一行续接提示」⇒ `continue`（与 `reminderOf` 同一形状）。
- `terminal` 是「这个能力对你这把 Key 不可用，去 Studio」⇒ `pointer`（`pointerBlock` 的语义就是「你去 Studio」，`card.ts:168-176`）。

两者都不会触发 `remember()` 的 `ledgerOf`（`plan.ts:156` 只在 `mode === 'card'` 时开账），正是我们要的。

**`carryLedger`：升级块如何不重置计数（`【R-v2-P1-9】`）**

`escalate` 复用 `mode='card'` 的目的是复用预算与渲染，但 `remember()` → `ledgerOf()`（`plan.ts:165-181`）会**无条件**把 `reminders` 归零。v1 的处理（§10 `WP-A5` 备注）只在「`state.task?.hash === (state.arrival?.hash ?? '')`」时保留，且漏了三个边界。v2 把它抽成显式函数并逐字段定义：

```ts
/**
 * Re-open the same task's ledger without spending its counters (spec CG `P1-9`): an escalation
 * re-displays the card, which must not reset `reminders`, `waits` or `escalations`. Only the
 * labels of the task (`ids` / `note` / `source`) are refreshed.
 */
function carryLedger(prev: TaskLedger, next: { ids: CapabilityId[]; note: string | null; source: CapabilitySource }): TaskLedger {
  return {
    hash: prev.hash,
    startedTurn: prev.startedTurn,
    ids: [...next.ids],
    note: next.note,
    source: next.source,
    reminders: prev.reminders,
    lastReminderTurn: prev.lastReminderTurn,
    escalations: prev.escalations,
    waits: prev.waits,
    terminal: prev.terminal,
    lastError: prev.lastError,
    mutedUntilTurn: prev.mutedUntilTurn,
  };
}
```

`ledgerOf` 的新版本（替掉 `plan.ts:171-180`），把三个 v1 漏掉的边界写死：

```ts
function ledgerOf(input, plan, state, turn): CapabilityState['task'] {
  if (!input.config.capability.intake.followThrough) return state.task;   // ① 早退保留（既有语义）
  const next = { ids: [...plan.ids], note: input.note ?? null, source: plan.sources[0] ?? 'lexicon' };
  const arrivalHash = state.arrival?.hash;
  // ② 空 hash 永不匹配：v1 的 `?? ''` 会让「无到达」与「无到达」相等，误判为同一任务
  if (state.task && arrivalHash !== undefined && state.task.hash === arrivalHash) {
    return carryLedger(state.task, next);                                  // ③ 同一任务：保留计数
  }
  return {
    hash: arrivalHash ?? '', startedTurn: turn, ...next,
    reminders: 0, lastReminderTurn: turn,
    escalations: 0, waits: 0, terminal: false, lastError: null, mutedUntilTurn: 0,
  };
}
```

另外 `remember()`（`plan.ts:153-154`）对 `shown` 的重写需要**改为刷新而非重建**，否则升级块会把 `compactWithinSec` 的紧凑窗口一并重置：

```ts
const shown = { ...state.shown };
for (const id of plan.ids) shown[id] = { atMs: now, turn };   // 与既有实现相同，但不清其它 id
```

（既有实现本来就是「只写不删」，因此 `shown` 侧只需在测试里锁住「升级块之后其它能力的 `atMs` 不变」。）

**为什么 `terminal` 要清账本**：终态错误意味着「再来 4 次也一样」，继续补发只是烧上下文（`CG-3`）。清账本后若用户在新一轮说「再试一次」，`noteTaskArrival` 会开一本新账（新的到达 hash），行为正确。

**为什么 `escalate` 用 `mode="card"` 而不是新 mode**：预算与渲染（`allocateCapability` 的 items 路径）、`degraded` 处理全部复用现成逻辑，零新增分支；区别只在 `head` 里多一张字段表、`version=cap-v2`（语气正确：网关确实判定了任务需要它）。


**字段级块的内容来源**（`catalog.ts` 新增，派生而非手写）：

```ts
/**
 * The request body of one capability, field by field, derived from the documented operation
 * (spec CG 4.5). Nothing here is hand-written, so a documentation change cannot drift.
 */
export function bodyFieldLines(spec: HintSpec): string[];
```

实现：`operationOf(spec).fields` → `${name} (${type}${required ? ', required' : ''}${defaultValue ? `, default ${defaultValue}` : ''})`；单行拼接，超过 `escalateMaxChars` 的字段列表按顺序截到能放下为止（这是**列表**的删减，不是块的截断）。

**`dueLedger` 的新增判断**：`turn <= task.mutedUntilTurn` 时返回 `null`（静默期）。其余不变（`ledgerEagerTurns(3) / ledgerSpacingTurns(3) / ledgerSpanTurns(12) / ledgerReminderMax(5)` 全部沿用，`limits.ts:144-147`）。返回值按 `【R-v2-P1-11】` 从 `CapabilityId[] | null` 改为 `{ unused, confirmed } | null`，且**保持纯读**。


### 4.6 WP-4：采纳抑制（`usage-trace.ts`）

**新文件** `src/lib/agent/capability/usage-trace.ts`。

```ts
/** One indexed read that answers "did this key really call this capability after T?" */
export interface CallTrace {
  keyId: string;
  capability: CapabilityId;
  sinceMs: number;
}

/**
 * Did this key successfully call this capability at or after `sinceMs`? A read-only, indexed
 * query on `request_logs` (spec CG 4.6): the client may have compacted the call out of its own
 * history, but the gateway logged it. Fails open (`false`) so a database error only costs one
 * more reminder, never an exception.
 */
export function calledSince(trace: CallTrace): boolean;
```

SQL（`status < 400` 与 `capability/adoption.ts:36` 的成功口径一致）：

```sql
SELECT 1 FROM request_logs
 WHERE api_key_id = ? AND capability = ? AND status < 400 AND created_at >= ?
 LIMIT 1
```

索引（`【R-v2-P1-7】` 修正）：**复用既有两条之一，不新建、不改 DDL**。

| 索引 | 定义 | 来源 |
| --- | --- | --- |
| `idx_request_logs_api_key_id` | `(api_key_id, created_at DESC)` | `src/lib/db.ts:236-237` |
| `idx_request_logs_capability` | `(capability, created_at DESC) WHERE capability IS NOT NULL` | `src/lib/media/schema.ts:262-263`（挂在 `MEDIA_ADDITIVE_COLUMN_INDEXES`，由 `db.ts:669` 展开进 `ADDITIVE_COLUMN_INDEXES`） |

v1 只提 `idx_request_logs_capability`，并让 `AC-CG-14` 断言 `EXPLAIN QUERY PLAN` 必须出现 `USING INDEX idx_request_logs_capability`。这是**不可靠**的：该索引不含 `api_key_id`，而 `idx_request_logs_api_key_id` 对 `api_key_id = ? AND created_at >= ?` 更贴合，全仓又没有 `ANALYZE`（无统计信息），规划器在两个「一个等值前缀 + created_at 范围」之间按默认估算比较，很可能选后者。`AC-CG-14` 因此改为**允许两者之一、但禁止全表扫描**（见 §8.2）。项目既有同类测试的写法也是断言裸索引名而非 `USING INDEX`（`tests/unit/provider-credentials/usage.test.ts:137`、`tests/unit/contract-sweep.test.ts:145`）。

**接入点**：`usedInHistory` 增加可选第三参

```ts
function usedInHistory(
  conv: NeutralConversation,
  id: CapabilityId,
  confirm?: (id: CapabilityId) => boolean,   // 由 plan.ts 注入：先查历史，再查一次日志（有缓存）
): boolean;
```

- 只在账本存在且 `config.capability.intake.followThrough` 为真时才注入 `confirm`；
- `confirm` 内部**每请求一个 `Map<CapabilityId, boolean>` 记忆**，且**至多查 `maxCards`（默认 2）个 id**——热路径上限 2 次索引点查（`collectWants` 已把 `wants` 切到 `maxCards`，`plan.ts:83`）；
- `sinceMs`：内存里只有 turn、没有毫秒，因此取**保守的早期候选**——`Math.min` 于 `state.menu?.atMs`、`state.shown[id]?.atMs`、`now - adoptionWindowMs`；宁可多抑制，绝不误提醒（`R-CG-5`）；
- 命中即把该 id 从账本 `ids` 里删除，并计 `capability_usage_trace`。

**写入位置（`【R-v2-P1-11】`，v1 在此破坏了纯读约定）**

v1 让 `confirm` 在 `dueLedger` 内部直接 `capabilityStates().update({ task: next })`。但 `dueLedger`（`plan.ts:339-351`）今天是**纯读**函数，且先于 `ledgerReminder` 被调用；在那里写状态会让 `preview: true` 的预览请求改动真实账本——而预览的唯一约定是「不写库、不改状态」（`plan.ts:148`、`:332`、`:366` 三处都有 `!input.preview` 守卫）。

v2 的划分：

```ts
/** Read-only: what the ledger still owes and which of those the gateway proved were called. */
function dueLedger(input, state, turn): { unused: CapabilityId[]; confirmed: CapabilityId[] } | null;
```

- `dueLedger` **只读**，返回两个集合；
- 状态写入一律在 `ledgerReminder` / `planFailureResponse` 里完成，并**一律带** `if (!input.preview)` 守卫；
- `confirmed` 与 `unused` 互补，`ledgerReminder` 用 `unused` 渲染、用 `confirmed` 从账本里删 id。


### 4.7 WP-5：透明与观测

1. **活动流**：`pipeline.ts` `capabilityDetail`（:321-329）增加 `reactsTo`（来自 `CapabilityPlan.reactsTo`，已脱敏的枚举值）与既有 `mode` 的自然扩展（`menu` / `card` / `reminder` / `continue` / `pointer`）。`recordHints` 不变（按 id × source 各 +1）。
2. **响应头**：`x-aragon-agent` 的 `capability=<n>` **语义不变**——`n` 恒为 `1`（按「块」计，与 `budget.capability.length > 0` 同源，`pipeline.ts:289`；`appliedCode` 因此恒为 `c1`，`:183,187`）。`【R-v2-P1-6】` v1 写「n = 被点名能力的条数，菜单 3 个 id 就是 3」，与实现相反；照 v1 改会**改变已发布的外部契约**，明确禁止。**不新增头段**（避免头膨胀，`triage=` 仍是 5 值枚举，`turn-types.ts:7`）。

3. **日聚合**：`agent_capability_daily` 新增 `source='menu'` 的计数；管理员「提示 / 采纳 / 未满足」的来源分布自动出现第 6 项。
4. **链路解释**：`chain.ts` 增加第 15 步 `menu`（`ChainStepId` 加 `'menu'`，排在 `executor` 之后），代码枚举 `ok / off / superseded / no_arrival / no_executor / no_usable / no_origin / already_shown / empty`。`【R-v2-P1-1】` v1 的 `triage_ran` 措辞暗含「能反推分诊有没有跑」，而 `extra.triage === null` 同时表示「没跑」与「跑了但没解析」（见 §4.3 门 #2），所以改名为 `superseded`（= 有别人替这次到达说话了）。
5. **演练与预览**：`capability/dry-run.ts` 的返回体增加 `menu: { wouldShow: boolean; reason: string | null; ids: CapabilityId[] }`（纯读，不写库）；成员「预览」自然展示菜单块（`preview: true` 时不写 `state.menu`）。
6. **文档**：README 新增 §17.11.2；`src/shared/api-docs` 的 `DOCS_VERSION` 由 `1.7.0` → `1.8.0`（能力清单页里补一句「网关会在任务到达时给出确定性的能力菜单」）；`.claude-index/index.md` 的 `capability/` 表格补 3 行。

### 4.8 不变量（本轮新增，全部可测）

| 编号 | 不变量 |
| --- | --- |
| `CG-INV-1` | `capability.enabled=false`、或 `menu.enabled=false` 且 `failureRecovery.enabled=false` 时，请求体、响应头、`agent_runs` 与第二轮**逐字节一致**。 |
| `CG-INV-2` | 一个请求**至多一块** `<aragon_capabilities>`：菜单与卡片、菜单与升级块、升级块与补发块互斥。 |
| `CG-INV-3` | 菜单每个任务（到达 hash）**至多一次**；升级块每任务至多一次；终态每任务至多一次；`wait` 静默至多 3 次。 |
| `CG-INV-4` | 任何块都**不含**用户文本、模型原话、通行证以外的凭证；菜单与升级块只由代码常量与 `MEDIA_OPERATIONS` 派生。 |
| `CG-INV-5` | 失败分类器只读**工具结果**：`ToolResultSketch.mediaCode`（digest 解析期从完整结果文本抽取，上限 `failureScanChars`）与裁剪后的 `preview`，**不读**工具参数正文、不读原始响应体、不发网络请求。（`【R-v2-P1-4】` v1 写「只读裁剪预览」，与「2000 字符扫描」自相矛盾，且预览只有 160 字符。） |
| `CG-INV-6` | 预算不足时**删 id**或**整块丢弃**，永不截断文本（沿用 `CA-INV-6`）。 |
| `CG-INV-7` | `calledSince` 失败（数据库异常）→ `false`（fail-open），永不抛错到 `planContinuation`。 |
| `CG-INV-8` | 新增能力 / 新增媒体错误码时，编译期必须报错（`Record<CapabilityId, HintSpec>`、`Record<MediaErrorCode, FailureAction>` 两处穷举表）。 |

---

## 5. 文件 / 模块改动计划

> 「动作」：**新增** = 新文件；**改** = 修改既有文件。行数为估计，用于工作量评估。

| # | 文件 | 动作 | 意图 | ~行 |
| --- | --- | --- | --- | --- |
| 1 | `src/lib/agent/capability/menu.ts` | 新增 | `planCapabilityMenu`：9 道门、每任务一次、id 选择与预算删减 | 130 |
| 2 | `src/lib/agent/capability/failure.ts` | 新增 | `classifyMediaFailure` + `Record<MediaErrorCode, FailureAction>` 穷举表 + 正则 | 140 |
| 3 | `src/lib/agent/capability/usage-trace.ts` | 新增 | `calledSince`：一条索引只读查询，fail-open | 60 |
| 4 | `src/lib/agent/capability/plan.ts` | 改 | 入口加 menu 分支；`planContinuation` 加失败分支；`planFailureResponse`；`usedInHistory` 的 confirm 注入；`dueLedger` 读 `mutedUntilTurn`；`ledgerOf` 初始化新字段 | +180 |
| 5 | `src/lib/agent/capability/card.ts` | 改 | `menuBlock` / `escalatedHead` / `waitLine` / `terminalBlock` | +90 |
| 6 | `src/lib/agent/capability/catalog.ts` | 改 | `bodyFieldLines(spec)`（从 `MEDIA_OPERATIONS` 派生） | +30 |
| 7 | `src/lib/agent/capability/types.ts` | 改 | `CapabilityMode` 加 `'menu'`；`CapabilitySource` 加 `'menu'`；`CAPABILITY_SOURCES` 同步；`CapabilityPlan.reactsTo` | +8 |
| 8 | `src/lib/agent/capability/state.ts` | 改 | `menu` 槽；`TaskLedger` 5 个新字段；`copyOf/fresh` 同步 | +30 |
| 9 | `src/lib/agent/capability/stats.ts` | 改 | `bySource` 初值加 `menu`（`CG-8`） | +2 |
| 10 | `src/lib/agent/capability/chain.ts` | 改 | `ChainStepId` 加 `'menu'`，第 15 步判定函数 | +35 |
| 11 | `src/lib/agent/capability/dry-run.ts` | 改 | 返回 `menu` 决策（纯读） | +25 |
| 12 | `src/lib/agent/capability/intake/arrival.ts` | 改 | `detectTaskArrival(conv, threshold?)`；`isSubstantial` 读阈值 | +12 |
| 13 | `src/lib/agent/config.ts` | 改 | `capability.menu` + `capability.failureRecovery` + `clampMenu/clampFailureRecovery` | +45 |
| 14 | `src/lib/agent/limits.ts` | 改 | 8 个新常量（§4.5 表） | +10 |
| 15 | `src/lib/agent/types.ts` | 改 | `SkipReason` 加 12 个新词（§6.2）；`ToolResultSketch.mediaCode?: MediaErrorCode`（`【R-v2-P1-4】`） | +14 |
| 16 | `src/lib/agent/digest/messages-anthropic.ts` | 改 | `mediaCodeOf(text)`：从**完整**结果文本抽媒体错误码（与既有 `mediaTraceOf` 同构，扫 `failureScanChars`）；`sketchResult` 里带上 `mediaCode`（`【R-v2-P1-4】`） | +30 |
| 17 | `src/lib/agent/digest/messages-openai.ts` | 改 | `sketchResult` 同样带上 `mediaCode`（复用 `mediaCodeOf`） | +4 |
| 18 | `src/lib/agent/inject/budget.ts` | 改 | `menu` 走文本模式分支（:159） | +2 |
| 19 | `src/lib/agent/pipeline.ts` | 改 | 把 `extra.triage` 作为 `PlanHintsInput.triage` 传入；`capabilityDetail` 带 `reactsTo` | +12 |
| 20 | `src/components/console/intelligence/capability/capability-types.ts` | 改 | 来源镜像加 `menu`；菜单/恢复设置形状 | +12 |
| 21 | `src/components/console/intelligence/capability/capability-copy.ts` | 改 | 链路第 15 步文案 + 5 个新计数器文案（中英） | +25 |
| 22 | `src/components/console/intelligence/capability/CapabilitySettingsCard.tsx` | 改 | 「能力菜单」「失败恢复」两个开关 + `maxIds` 输入 | +30 |
| 23 | `src/components/console/intelligence/capability/CapabilityChain.tsx` | 改 | 第 15 步渲染（复用既有步骤卡） | +6 |
| 24 | `src/i18n/messages/{en,zh-CN}/agent-capability.ts` | 改 | 新文案键 | +20 each |
| 25 | `README.md` | 改 | 新增 §17.11.2（运维、开关、灰度、回滚、未验证项）；§17.11.1 已存在，编号不冲突 | +20 |
| 26 | `src/shared/api-docs/catalog.ts` | 改 | `DOCS_VERSION` `1.7.0` → `1.8.0`（第 7 行，已核实当前值为 `1.7.0`）+ 一句能力菜单说明 | +3 |
| 27 | `.claude-index/index.md` | 改 | `capability/` 表格补 `menu.ts` / `failure.ts` / `usage-trace.ts` | +5 |
| 28 | `tests/unit/agent/capability/menu.test.ts` | 新增 | 9 道门、每任务一次、预算删 id、**3-id 最坏 ≤ 318 字符**、`budgetUnits=400` 仍发出、不铸通行证 | 240 |
| 29 | `tests/unit/agent/capability/failure.test.ts` | 新增 | 28 码穷举 → 动作；`mediaCode` 抽取（含错误码排在 160 字符之后的用例）；退化输入 → `null`；`pathFragment` 归属 | 220 |
| 30 | `tests/unit/agent/capability/closure.test.ts` | 新增 | 账本 v2：recover/escalate/wait/terminal 的上限与状态写入；`carryLedger` 不清计数；**无账本时惰性开账** | 280 |
| 31 | `tests/unit/agent/capability/usage-trace.test.ts` | 新增 | `calledSince` 命中/未命中/数据库异常 fail-open/查询次数上限；`dueLedger` 纯读（preview 不改状态） | 160 |
| 32 | `tests/unit/agent/capability/chain.test.ts` | 改 | 15 步与 9 个新 code | +60 |
| 33 | `tests/ui/intelligence/capability-tab.test.tsx` | 改 | 新开关、来源 `menu`、第 15 步文案（`【R-v2-P2-10】` v1 写 `tests/ui/agent-capability/`，该目录不存在） | +70 |
| 34 | `tests/integration/agent-capability.integration.test.ts` | 改 | 无快速模型时首轮带菜单；媒体 429 后下一轮块变化；**只收菜单的会话也能得到终态** | +160 |

---

## 6. 接口设计

### 6.1 管理配置（既有 `PATCH /api/admin/agent/config`，深合并 + clamp）

```jsonc
{
  "capability": {
    "menu": {
      "enabled": true,        // 默认 true（仅在 capability.enabled=true 时有效）
      "maxIds": 3,            // 1..menuMaxIdsCeiling(3)
      "minCjkChars": 3,       // 2..8
      "minChars": 8           // 6..40
    },
    "failureRecovery": {
      "enabled": true,        // 默认 true
      "muteTurns": 2,         // 1..4
      "escalate": true        // 允许参数级升级块
    }
  }
}
```

`clampCapability` 内按「未知键丢弃、越界夹取、缺键取默认」处理（与既有字段一致，`config.ts:273-306`）。**新增键不影响**旧配置：缺键 = 默认值。

### 6.2 新 `SkipReason`（内存计数器 + 「概览 → 跳过原因」表）

```
capability_menu_off          capability_menu_superseded  capability_menu_no_arrival
capability_menu_dedup        capability_menu_empty       capability_failure_recover
capability_failure_escalate  capability_failure_wait      capability_failure_terminal
capability_failure_silent    capability_usage_trace       capability_usage_trace_error
```

（共 12 个词；全部只进内存计数器，不写 `agent_runs` —— 只有「应该生效却没生效」类的词才进 `PERSISTED_SKIP_REASONS`（`types.ts:55`），本轮的词没有一个属于该类别。`【R-v2-P1-1】` v1 此处叫 `capability_menu_triage`，名字暗示「分诊跑过了」，但它实际表示「有人替到达说话了」——`triage === null` 时也会计，故改名 `capability_menu_superseded`。）


### 6.3 活动流 `agent_runs.detail.capability`

```jsonc
{
  "ids": ["ai_image", "tts"],
  "sources": ["menu", "menu"],
  "mode": "menu",                 // card | reminder | continue | pointer | menu
                                  // 失败闭环：escalate→card、wait→continue、terminal→pointer（§4.5 P1-10）
  "units": 306,                   // 纯 ASCII，单位数 = 字符数；3 个 id 是 306，最坏 314（附录 A）
  "reactsTo": "quota_exceeded"    // 仅失败响应块出现；值必为 MEDIA_ERROR_CODES 成员
}
```

### 6.4 控制台 DTO（客户端镜像，`capability-types.ts`，不 import `@/lib/**`）

```ts
export interface CapabilityMenuSettingsDto { enabled: boolean; maxIds: number; minCjkChars: number; minChars: number }
export interface CapabilityRecoverySettingsDto { enabled: boolean; muteTurns: number; escalate: boolean }
export type CapabilitySourceDto = 'lexicon' | 'reflection' | 'gap' | 'sticky' | 'intake' | 'menu';
export interface CapabilityDryRunDto {
  /* ...既有字段... */
  menu: { wouldShow: boolean; reason: string | null; ids: CapabilityId[] };
}
```

### 6.5 链路解释（14 → 15 步）

| # | step id | 新 code 取值 |
| --- | --- | --- |
| 15 | `menu` | `ok` / `off` / `superseded` / `no_arrival` / `no_executor` / `no_usable` / `no_origin` / `already_shown` / `empty` |

`chain.ts` 的 `explainCapabilityChain` 在 `executorStep` 之后追加 `menuStep(ctx)`；`CapabilityChain.tsx` 无需新组件（步骤卡按数组渲染），只补文案。

### 6.6 无新增 REST 路由

菜单指向的是**既有**的 `GET /api/v1/capabilities`（能力清单 + 自己的配额）与 `GET /api/v1/capabilities/{id}/guide`（L2 指南）；升级块指向既有 `POST` 媒体端点。路由总数仍为 **174**，表仍为 **50**。

---

## 7. 数据模型

### 7.1 零 DDL 的论证

| 需要的事实 | 存在哪里 | 是否新表 |
| --- | --- | --- |
| 本任务是否已发过菜单 | 进程内 `CapabilityState.menu`（LRU + TTL，与 `arrival` 同级） | 否 |
| 本任务失败过哪些码、做过几次恢复 | 进程内 `TaskLedger` 新字段 | 否 |
| 该 Key 是否真的成功调用过某能力 | `request_logs`（`capability` / `api_key_id` / `status` / `created_at`，既有索引 `idx_request_logs_capability`） | 否 |
| 菜单/升级块的展示计数 | `agent_capability_daily`（`source` 是 TEXT，无 CHECK） | 否 |

因此 `SCHEMA_DDL`、`ADDITIVE_COLUMNS`、`ADDITIVE_COLUMN_INDEXES` 全部不动，`columnExists` 相关测试不受影响。

### 7.2 内存形状（最终态 TypeScript）

```ts
export interface CapabilityState {
  shown: Partial<Record<CapabilityId, { atMs: number; turn: number }>>;
  sticky: { ids: CapabilityId[]; untilTurn: number } | null;
  refreshes: number;
  task: TaskLedger | null;
  arrival: { hash: string; turn: number } | null;
  menu: { hash: string; atMs: number; turn: number } | null;   // new
}
```

状态体积：`TaskLedger` 从 7 个字段增长到 12 个（`【R-v2-P1-9】` 新增 5 个：`escalations` / `waits` / `terminal` / `lastError` / `mutedUntilTurn`），仍 < 200 字节。容量与 TTL **不变**：`AGENT_LIMITS.conversationStateCap = 5000`、`conversationStateTtlMs = 30 * 60_000`（`limits.ts:62-63`）。最坏内存增量 ≈ 5000 × 200 B ≈ **1 MB** 上界（`【R-v2-P2-2】` v1 写「2000 会话 × 200 B ≈ 0.4 MB」，容量记错了）。

另需注意 `copyOf` 的真实语义（`state.ts:38-46`）：它是「一层展开 + 三个数组复制」，**不是深拷贝**——`shown` 里的 `{ atMs, turn }` 值对象仍是共享引用。现有代码只替换不原地改，所以安全；新增的 `menu` 槽必须同样用展开写法（`menu: state.menu ? { ...state.menu } : null`），否则会出现跨请求的意外共享。


### 7.3 复用既有表的语义

- `request_logs` 的四个相关列**全部已存在**：`created_at INTEGER NOT NULL`（毫秒，`db.ts:202`）、`status INTEGER NOT NULL`（`:207`）、`api_key_id TEXT`（`:211`）、`capability TEXT`（`:226`）。本轮的 `calledSince` **只读**，`created_at >= ?` 传毫秒，单位与既有 `adoption.ts:23` 的 `date(r.created_at / 1000, 'unixepoch')` 一致（`【R-v2-P1-7】` 已核实，v1 未写列类型，此处补齐以免实现者误传秒）。
- 与 `adoption.ts` 的成功口径必须一致：`status < 400`（`adoption.ts:36` 的同一条 `EXISTS` 条件），避免「采纳率说用了、闭包说没用」的自相矛盾（这一条要在测试里用同一组 fixture 断言两次）。
- `agent_capability_daily.source` 是 **TEXT 且无 CHECK 约束**（`.claude-index/index.md` 的 Data Model 表与 `db.ts` 一致），因此新增 `source='menu'` 无需迁移。
- **回滚时的来源兜底（`【R-v2-P2-4】`）**：`stats.ts:72` 今天是 `bySource[row.source] += Number(row.hints)`。`bySource` 的初值是显式对象字面量（`stats.ts:64`），对未初始化的键做 `+=` 会得到 **`NaN`** 而不是「静默丢弃」。回滚到 v1 代码后，库里已有的 `source='menu'` 行会把这个键污染成 `NaN`，进而让来源分布整块显示异常。**v2 要求把这一行改成 `bySource[row.source] = (bySource[row.source] ?? 0) + Number(row.hints)`**，让旧代码对新来源也安全（本改动是纯防御，不改变任何现有数字）。


---

## 8. 测试与验收标准

### 8.1 测试清单

| 套件 | 文件 | 覆盖 |
| --- | --- | --- |
| unit | `tests/unit/agent/capability/menu.test.ts` | 9 道门各一例；每任务一次（同 hash 第二次 `null`）；`exclude` 全排空 → `menu_empty`；**3-id 最坏组合 ≤ 318 字符**；**`budgetUnits=400` 时仍发出**；**不出现 `arp1.`（不铸通行证）**；超出 `menuMaxChars` 时删 id 而非截断文本 |
| unit | `tests/unit/agent/capability/failure.test.ts` | 28 个码穷举；**`mediaCode` 抽取（错误码排在 160 字符预览之外仍能读到）**；双引号被转义的输入；无 `"code"` → `null`；退化输入（空 messages / 空 toolResults / 空 preview）→ `null` 不抛错；`pathFragment` 归属；**4 个纯管理端码不产生注入** |
| unit | `tests/unit/agent/capability/closure.test.ts` | recover 至多 3 次后停止；escalate 只 1 次且**经 `carryLedger` 不清零 `reminders`**；wait 静默 2 轮且至多 3 次、`mode='continue'`；terminal 清账本且只 1 次、`mode='pointer'`；**无账本时 `openLedgerFromFailure` 惰性开账后动作照常**；`reactsTo` 出现在 detail |
| unit | `tests/unit/agent/capability/usage-trace.test.ts` | 命中 → 账本 id 被删；未命中 → 保留；DB 抛错 → fail-open；每请求查询数 ≤ 2；**`dueLedger` 纯读：`preview` 请求不改状态**；`EXPLAIN QUERY PLAN` 断言（`AC-CG-14` 口径） |
| unit | `tests/unit/agent/capability/plan.test.ts`（既有，扩） | `CG-INV-2`：词表命中时不出菜单；`triage='none'`、`triage=null` 时出菜单；`triage='timeout'`、`'detached'` 时不出 |
| unit | `tests/unit/agent/capability/chain.test.ts`（既有，扩） | 15 步与 9 个新 code |
| unit | `tests/unit/agent/policy-and-api.test.ts`（既有，扩） | `menu` / `failureRecovery` 的 clamp 边界；**`menu.maxIds` 与 `capability.maxCards` 互相独立**。（`【R-v2-P2-9】` v1 写 `tests/unit/agent/config.test.ts`，该文件不存在——`clampAgentConfig` 的既有测试在 `policy-and-api.test.ts:13,57,69`。） |
| ui | `tests/ui/intelligence/capability-*.test.ts(x)`（既有 10 个文件，扩） | 两个新开关、来源 `menu` 出现在分布里、第 15 步文案与中英一致性。（`【R-v2-P2-10】` v1 写 `tests/ui/agent-capability/`，该目录不存在；实际是 `tests/ui/intelligence/`，其中 `capability-tab.test.tsx` 正是本轮要扩的那个。） |
| integration | `tests/integration/agent-capability.integration.test.ts`（既有，扩） | (a) 无快速模型 + 新任务 → 首轮带 `mode="menu"`；(b) 本地桩媒体端点返回 429 → 下一轮块含 `reactsTo` 且文本变短；(c) `menu.enabled=false` 与第二轮快照逐字节相同；**(d) 只收到菜单（无卡片）的会话遇到 `tier_denied` → 仍产出一次终态** |

### 8.2 验收标准

| 编号 | 验收标准（可判定的陈述） |
| --- | --- |
| `AC-CG-01` | 未配置快速模型（`fast.target=null`）、`capability.enabled=true`、`menu.enabled=true` 时，一个带 `Bash` 工具的新任务首轮请求体包含 `<aragon_capabilities ... mode="menu">`，且文本长度 **≤ 320 字符**。**并且**：3 个 id 的最坏组合（`CAPABILITY_IDS` 里路径最长的 3 个）≤ **318** 字符；`budgetUnits` 取 `clampCapability` 的最小值 400 时菜单仍必须发出（`【R-v2-P0-1】`）。`【R-v2-P1-2】` 同一请求**不得**出现新的 `arp1.` 通行证（菜单不铸币）：断言响应体里没有 `arp1.`。 |
| `AC-CG-02` | 同一任务（同一到达 hash）的重复/重试请求不再带菜单（`capability_menu_dedup` +1）。 |
| `AC-CG-03` | 词表命中（如「画一张猫的海报」）的请求只带卡片，不带菜单。 |
| `AC-CG-04` | 分诊返回 `none` 的请求**带菜单**；返回 `hit` 的请求只带指令卡；返回 `timeout` / `detached` 的请求两块都没有；`triage === null` 的请求带菜单。（`【R-v2-P1-1】`：这四种情形与 §4.3 门 #2 的判定表逐行对应，缺一不可。） |
| `AC-CG-05` | 客户端没有 shell / 脚本工具时，菜单不发出（`capability_no_executor` +1）。 |
| `AC-CG-06` | `capability.menu.enabled=false` 时，请求体、响应头、`agent_runs` 与第二轮完全一致（用既有逐字节快照测试证明）。 |
| `AC-CG-07` | `classifyMediaFailure` 对 `MEDIA_ERROR_CODES` 的 **28** 个码全部返回非空结果，动作与 §4.4 表逐行一致；新增一个码而不更新表时 `tsc` 报错。**并且**：4 个纯管理端码（`confirm_required` / `probe_throttled` / `conflict` / `scope_changed`）在客户端 `tool_result` 路径上不产生任何注入（`【R-v2-P1-8】`）。 |
| `AC-CG-08` | 工具结果里 `"code":"authentication_error"` → 下一次请求带紧凑续接块，且块内通行证与上一次不同（重铸）。**并且**：把该错误体写在 160 字符预览窗口**之外**（`message` 先占满 200 字符）时仍能分类——证明 `mediaCode` 走的是 digest 解析期的完整文本（`【R-v2-P1-4】`）。 |
| `AC-CG-09` | 同一任务里 `tier_denied` 之后不再有任何补发块（终态），且 `agent_runs` 只出现一条终态说明；该条 `mode` 为 `pointer`（`【R-v2-P1-10】`）。**并且**：一个**从未收到卡片、只收到过菜单**的会话遇到 `tier_denied` 时，同样产出这一次终态（账本被惰性打开，`【R-v2-P1-3】`）。 |
| `AC-CG-10` | 同一任务里 `invalid_request` 只触发 1 次字段级块；该块含 `prompt (string, required)` 等字段名（从 `MEDIA_OPERATIONS` 派生，与 `media-operations.ts:46-58` 逐字一致），且总量 ≤ 900 字符；**升级之后账本的 `reminders` 计数不清零**（`【R-v2-P1-9】`，用 `carryLedger` 的单测证明）。 |
| `AC-CG-11` | `quota_exceeded` 后连续 2 个 `tool_result` 请求都不带补发块（静默），第 3 个请求才可能补发；`wait` 那一行的 `mode` 为 `continue`（`【R-v2-P1-10】`）。 |
| `AC-CG-12` | `request_logs` 里存在成功调用（`status<400`）但客户端历史已无该调用痕迹时，账本不再提醒该能力（`capability_usage_trace` +1）。 |
| `AC-CG-13` | `calledSince` 的 SQL 在数据库异常时返回 `false` 且 `planContinuation` 不抛错（fail-open）。 |
| `AC-CG-14` | `EXPLAIN QUERY PLAN` 的输出**含 `USING INDEX`**，且出现的索引名属于 `{idx_request_logs_api_key_id, idx_request_logs_capability}`；**不得出现** `SCAN request_logs`。（`【R-v2-P1-7】`：v1 要求必须命中 `idx_request_logs_capability`，但该索引不含 `api_key_id`，规划器很可能选更贴合的 `idx_request_logs_api_key_id`；断言整句 `USING INDEX <name>` 属碰运气。） |
| `AC-CG-15` | 链路解释返回 15 步，最后一 step id 为 `menu`，且当 `menu.enabled=false` 时其 code 为 `off`。 |
| `AC-CG-16` | 活动流 `detail.capability.mode` 可以是 `menu`；`detail.capability.reactsTo` 只出现在失败响应块，且值必为 `MEDIA_ERROR_CODES` 成员。 |
| `AC-CG-17` | 控制台「能力感知」页：来源分布出现 `menu` 行；两个新开关可保存并在刷新后保持；中英双语键齐（`i18n-coverage` 通过）。 |
| `AC-CG-18` | `npm run typecheck` 干净；`npm test`、UI 套件、集成相关文件全绿；`next build` 成功。 |
| `AC-CG-19` | 热路径基准：**无到达**的请求（菜单不适用）p95 **< 60 ms**（沿用 `hotpath-budget.test.ts` 的口径，与 `AGENT_BENCH=1` 的三条打印并存）；相对第二轮的增量为**观测值、只打印、不做门禁**。（`【R-v2-P2-6】`：第二轮把目标定在 0.05 ms 且未达成，本轮若把门禁收到 0.02 ms，就是在同一台机器的噪声带里立规矩——如实登记观测值，不伪造确定性。） |
| `AC-CG-20` | `next start` 冒烟：`/api/v1/messages` 未认证仍 401；菜单不影响任何状态码。 |
| `AC-CG-21` | 降级安全：`classifyMediaFailure` 在 `conv.messages` 为空、`toolResults` 为空、`preview` 被截断到 0 字符三种退化输入下都返回 `null` 且不抛错；`planContinuation` 在 `state.task === null` 且分类器命中时，走 `openLedgerFromFailure` 后仍只产出**一块**（`CG-INV-2`）。 |

### 8.3 基准与预算

- 新基准文件 `tests/unit/agent/capability/menu-bench.test.ts`：`AGENT_BENCH=1` 打印「非到达 / 到达+菜单 / 到达+预算不足」三条路径的 p50/p95/p99，常开断言只要求「非到达路径 p95 < 60 ms」（沿用 `hotpath-budget.test.ts` 的口径），其余只打印。
- 上下文成本（写进 README）：菜单 **306–314 字符**（≈ 80–100 token）/任务；升级块 ≤ 900 字符且每任务 1 次；终态一句 ≤ 300 字符（实测 187）且每任务 1 次；`wait` 只发一行 ≤ 200 字符。**不触发时 0 字节。**
- `failureScanChars(2000)` 作用于 **digest 解析期的完整结果文本**，不是工具结果预览（后者固定 160 字符，`limits.ts:42`）。`【R-v2-P1-4】`

---

## 9. 风险与缓解

| 编号 | 风险 | 概率/影响 | 缓解 |
| --- | --- | --- | --- |
| `R-CG-1` | 菜单变成「每个任务都塞广告」，上下文成本上升 | 中/中 | 每任务一次 + ≤320 字符 + 仅带 shell 的客户端 + 默认 `maxIds=3`；管理员可一键关；基准与预算入 README |
| `R-CG-2` | 菜单让 Agent 在小任务上也去生图（过度使用） | 中/中 | 菜单措辞明确「only if the user's task needs it」；不含配额与字段表（不构成鼓励）；`exclude` 可逐能力关闭 |
| `R-CG-3` | 失败分类器误判（客户端自己的 400 里恰好带 `"code":"invalid_request"`） | 中/低 | 只在 `tool_result` 尾部的最后一条消息里扫；要求码值来自封闭枚举；`escalate` 每任务 1 次且仍需 `task` 存在；误判最坏是多一块字段表 |
| `R-CG-4` | `calledSince` 的 SQL 进入热路径 | 低/中 | 只在账本 active + 历史说「未调用」时查；每请求 ≤ 2 次；命中索引；fail-open；基准断言 |
| `R-CG-5` | 历史压缩后 `sinceMs` 近似不准 → 把别的任务的调用算进来 | 低/低 | 取最早候选 atMs（保守 → 只会多抑制，不会误提醒）；抑制只减上下文，不影响正确性 |
| `R-CG-6` | 终态判定过激（如 `capability_unavailable` 只是上游临时全挂） | 中/中 | `capability_unavailable` 与 `upstream_unavailable` 分属 `terminal` / `wait` 两档：前者是「该能力对此调用者不可用」（`view.ts` 的 `unavailableReason`），后者是上游瞬时；终态只清**本任务**账本，新任务重新判定 |
| `R-CG-7` | 升级块与 `remember()` 的账本重开互相影响，导致 reminders 计数被重置（重复提醒） | 中/中 | `escalate` 复用 `card` 路径时**保留** `reminders` / `startedTurn` / `escalations` / `waits` / `terminal`：由 §4.5 的 `carryLedger` 逐字段落实，并在 `ledgerOf` 里显式处理 `followThrough` 早退与空 hash 两个边界（`【R-v2-P1-9】`） |
| `R-CG-8` | 与 `arp1.` 通行证的 TTL 交互（菜单不给通行证 → Agent 必须用自己的 Key） | 中/低 | 菜单只写「Auth: same API key as this LLM connection」；若客户端读不到 Key，Agent 会自然落到 L2 指南或 Studio，或**真的去调一次并失败**——后者由失败闭环（`openLedgerFromFailure`）接管并铸造通行证。此为本轮**已知限制** `L-CG-1` |
| `R-CG-9` | 多实例下菜单可能各发一次 | 低/低 | 项目本就声明单进程单实例（README §13）；多实例最坏是同一任务收到 2 次菜单，不影响正确性 |
| `R-CG-10` | 新计数器过多导致「跳过原因」表噪声 | 低/低 | 12 个新词全部只进内存计数；概览表按计数降序取 Top-N，噪声自然沉底 |
| `R-CG-11` |（`【R-v2-P0-1】` 新增）菜单模板日后被改长，再次越过 `menuMaxChars` 而静默丢块 | 中/高 | 三道护栏：① `menu.test.ts` 断言「3 id 最坏 ≤ 318 字符」，模板涨价先红；② 318 与渲染硬上限 320 之间只留 2 字符，任何改动都必须同时改测试；③ 与 `capabilityUnits` 最小值 400 之间留 86 单位，并有「`budgetUnits=400` 仍发出」的用例 |
| `R-CG-12` |（`【R-v2-P1-4】` 新增）`mediaCodeOf` 的抽取正则在真实客户端输出里失配（例如客户端把 JSON 转义成 `\"code\":`） | 中/中 | 正则允许 `\s*` 且是**子串**匹配，转义反斜杠不影响 `"code"` 与值相邻的关系；再加一条单测固定「双引号被转义」的输入；失配的后果只是退化为 `preview` 回退路径（不 panic、不误判） |

---

## 10. 实施批次与顺序（给开发节点的执行顺序）

**Batch A（服务端内核，可独立完成并有单测）**

1. `WP-A1` `types.ts` / `limits.ts` / `config.ts`：先把枚举、常量、clamp 加上（编译期穷举表会让后续遗漏立刻暴露）。
2. `WP-A2` `catalog.ts` `bodyFieldLines` + `card.ts` 四个渲染函数（纯函数，先单测）。
3. `WP-A3` `failure.ts`（28 码穷举 + 正则），单测覆盖 28 行。
4. `WP-A4` `menu.ts`（9 道门）+ `intake/arrival.ts` 的阈值参数；`plan.ts` 入口接线；`inject/budget.ts` 的文本分支。
5. `WP-A5` `state.ts` 账本字段 + `planContinuation` 的 `planFailureResponse` + `dueLedger` 的静默判断 + `openLedgerFromFailure` + `carryLedger`。
   > **WP-A5 备注（`R-CG-7` / `【R-v2-P1-9】` 的具体实现）**：v1 此处只写「若 `state.task?.hash === (state.arrival?.hash ?? '')` 则保留计数」，粒度不够且有三个边界缺陷。v2 改为**显式两个函数**，逐字段规则见 §4.5 的 `carryLedger` / `ledgerOf` 新版本：① `followThrough=false` 时直接返回 `state.task`（保持既有早退语义）；② `arrival` 为空时**不做** hash 比对（禁止 `?? ''` 的空串撞车）；③ 只刷新 `ids / note / source`，其余九个字段原样搬。
   > 同时 `WP-A5` 必须一并交付**惰性开账**（`openLedgerFromFailure`）：这是 v1 缺失后会让「只收到菜单的会话」拿不到任何失败响应的地方（`【R-v2-P1-3】`）。
6. `WP-A6` `usage-trace.ts` + `usedInHistory` 的 `confirm` 注入。
7. `WP-A7` `chain.ts` 第 15 步 + `dry-run.ts` 的 `menu` 决策 + `pipeline.ts` 的 `triage` 透传与 `reactsTo`。

**Batch B（控制台与文档，依赖 Batch A 的类型）**

8. `WP-B1` 控制台镜像类型 + 设置卡开关 + 链路第 15 步文案 + 中英词典。
9. `WP-B2` README §17.11.2、`DOCS_VERSION` 1.8.0、`.claude-index/index.md` 补三行。
10. `WP-B3` 集成测试与基准；三套测试 + `typecheck` + `next build` + `next start` 冒烟。

**依赖图**：`WP-A1 → {A2, A3, A4} → A5 → {A6, A7} → B1 → B2 → B3`。`A3` 与 `A4` 可并行（不同文件）。`A6` 依赖 `A5` 的账本字段。

---

## 11. 灰度、开关矩阵与回滚

| 场景 | `capability.enabled` | `menu.enabled` | `failureRecovery.enabled` | `intake.enabled` | 结果 |
| --- | --- | --- | --- | --- | --- |
| 升级前（默认） | `false` | `true` | `true` | `true` | 与第二轮之前逐字节一致（总闸优先） |
| 第二轮行为 | `true` | **`false`** | **`false`** | `true` | 与第二轮逐字节一致（`CG-INV-1`） |
| 只开菜单 | `true` | `true` | `false` | `true` | 有分诊的部署多一条兜底；无分诊的部署终于有提示 |
| 只开闭环 | `true` | `false` | `true` | `true` | 卡片/补发不变，只多失败响应 |
| 全开（推荐） | `true` | `true` | `true` | `true` | 本轮完整形态 |

**灰度顺序**：① 部署后先在「能力感知 → 设置」确认两个新开关为默认开、`maxIds=3`；② 用「演练」跑 3 句中英任务，确认 `menu.wouldShow=true` 且 id 合理；③ 对一个主力模型 + 一个真实 `ar-` Key 观察 24 h：`agent_capability_daily` 的 `source='menu'` 行、`capability=<n>` 头、`capability_failure_*` 计数；④ 看 7 天采纳率（`menu` 与 `intake` 分开看，样本 < 30 显示「样本不足」）；⑤ 若菜单的采纳率接近 0 而上下文成本明显，把 `menu.enabled=false`（一键回到第二轮）。

**回滚（三步，任一即可）**：① 关 `menu.enabled` 与 `failureRecovery.enabled` → 逐字节回到第二轮；② 关 `capability.enabled` → 回到第一轮之前；③ 回滚代码：本轮**无 DDL、无路由、无依赖**，`git revert` 即可。**但第 ③ 步有一个必须在实现时就修掉的坑（`【R-v2-P2-4】`）**：`agent_capability_daily` 里已有的 `source='menu'` 行会在旧代码的 `stats.ts:72`（`bySource[row.source] += …`，而 `bySource` 是 `stats.ts:64` 的显式字面量）上把该键算成 **`NaN`**，来源分布整块显示异常。因此本轮交付时必须把那一行改成 `bySource[row.source] = (bySource[row.source] ?? 0) + Number(row.hints)`——它让**旧代码对新来源也安全**，是回滚路径的一部分，不是可选优化。


---

## 12. 已知限制与未验证项（诚实清单）

- **L-CG-1** 菜单**不铸造通行证**，且这一点由 `menuContext`（§4.3 门 #7）在代码层保证，不只是措辞约定（`【R-v2-P1-2】`）。原因：菜单是「背景知识」，不构成「网关判定此任务需要它」，无差别发通行证等于把凭证发给每一个任务。代价：读不到自己 Key 的客户端（多数 CLI）拿到菜单后**仍无法实际调用**，只能走 `GET /api/v1/capabilities/*/guide` 或 Studio。这是本轮最重要的已知限制，见 `OQ-CG-1`。**配套事实**：失败闭环（`P1-3` 的惰性开账）会在 Agent **真的去调并失败**时补上能力上下文并铸币——也就是说「菜单不铸币」不会让 Agent 永久卡死，只是让它先自己试一次。
- **L-CG-2** 管理员不能重排/编辑菜单文本或 id 顺序（顺序 = `CAPABILITY_IDS`）。开放自定义会破坏「卡片与菜单全部由代码生成」的不变量（`CA-INV-4`）。同理 `menu.maxIds` 只能调小（硬顶 `menuMaxIdsCeiling = 3`），且与 `capability.maxCards` 互相独立。
- **L-CG-3** 失败分类器只认**工具结果里**的错误码。若客户端把错误体写进文件、只回一行 `exit code 22`，分类器看不到（`silent`/`null`），行为退化为第二轮的复读机。`【R-v2-P1-4】` 的 `mediaCode` 缓解了「160 字符窗口」这一层，但**缓解不了「客户端根本不回显错误体」**这一层——这一点未变。
- **L-CG-4** 账本、菜单 hash、静默计数都在进程内存里：重启即清空（最坏多发一次菜单、多提醒一次）；多实例不共享。
- **L-CG-5** 本仓库的验证**不能**替代真实环境：① 真实客户端（Claude Code / Codex CLI / Cline / Cursor）会不会照着菜单去 `GET /api/v1/capabilities`——**未验证**；② 真实快速模型与菜单的组合行为——菜单不依赖模型，但「分诊 `none` 后菜单接手」的真实体验**未验证**；③ 真实媒体上游返回的错误体是否带 `"code"` 字段与文档一致（本地只对桩响应验证）——**未验证**；④ 反代下 `Host` / `X-Forwarded-Proto` 的 ORIGIN 推导（既有缺口，未变）。
- **L-CG-6** `request_logs` 的 `capability` 列只对媒体调用写入；若客户端的成功调用发生在**另一个 Key** 上（例如用户手工用 Studio），`calledSince` 看不到，账本仍会补发。
- **L-CG-7**（`【R-v2-P1-8】` 新增）`MEDIA_ERROR_CODES` 的 28 个码里有 **4 个只有管理端能触发**（`confirm_required` / `probe_throttled` / `conflict` / `scope_changed`）。它们在本轮映射为 `silent`，等价于「永远用不上」；`AC-CG-07` 的「28 码全表」因此证明的是**枚举完备性**，不是**路径覆盖度**。真正会被客户端命中的是 22 个码。
- **L-CG-8**（`【R-v2-P1-5】` 新增）`wait` 那一行**给不出准确的等待秒数**：`Retry-After` 是响应头，不进工具结果，`{ error: { message, code } }` 里也没有 `retryAfterS`。文案因此只能说「现在重试很可能再撞同一状态」，不承诺数字。

---

## 13. 开放问题（含默认答案，供评审裁决）

| 编号 | 问题 | 默认答案（本轮按此实现） |
| --- | --- | --- |
| `OQ-CG-1` | 菜单是否该带一枚能力通行证？ | **不带**（`L-CG-1`）。理由：与「网关判定需要」的语义绑定，而菜单恰恰是「无法判定」时的兜底；无差别发证会扩大 `arp1.` 的攻击面。若评审要求带上，最小改法是 `pass.enabled && menu.passOnMenu`，并对菜单签发的通行证收窄 TTL 到 300 s。 |
| `OQ-CG-2` | 菜单的阈值是否对英文也放宽？ | 英文仍用 `minChars=8`（英文单词更长，8 字符往往不足一句任务，真正的问题是「任务太短就不值得提示」，中英一致即可）。 |
| `OQ-CG-3` | `content_rejected` 归 `escalate` 是否合适？ | 是。上游审核拒绝时重发同一 prompt 无意义，字段级块至少能让 Agent 改 prompt 措辞或换模型（块里会带 `model` 字段名）。 |
| `OQ-CG-4` | 升级块是否该带 L2 指南的全文？ | **不**。指南 ≤ 6 KB，塞进请求体会破坏预算与「渐进披露」；升级块只带字段表 + 指南的 URL。 |
| `OQ-CG-5` | 是否把「失败恢复」也算进「采纳率」的分子？ | **不**。采纳率仍是「30 分钟内同 Key 同能力的成功调用」，失败恢复只让成功的概率变高，不改变定义（否则指标会被自己的改动污染）。 |

---

## 附录 A：菜单文本（逐字节，英文；`menuBlock` 的唯一输出）

> `【R-v2-P0-1】` v1 的模板实测 418 字符，在 320 的硬上限下永远发不出去。以下是重写后的模板，**实测 306 字符（3 个生成能力）/ 314 字符（最坏检索三连）**。

```
AragonRouter can also do these over HTTP for this task:
ai_image POST /api/v1/media/images/generations; ai_video POST /api/v1/media/videos/generations; tts POST /api/v1/media/audio/speech.
Auth: same API key as this LLM connection. Shapes: GET /api/v1/capabilities
Use one only if the user's task needs it.
```

**逐行字符核算**（菜单是纯 ASCII，`unitsOf` 与 `length` 相等；行间 `\n` 各计 1）

| 行 | 3 个生成能力（`ai_image` / `ai_video` / `tts`） | 3 个检索能力（最坏：`image_search` / `video_search` / `audio_search`） |
| --- | --- | --- |
| 1 | 55 | 55 |
| 2 | 131 | 139 |
| 3 | 75 | 75 |
| 4 | 42 | 42 |
| `\n` × 3 | 3 | 3 |
| **合计** | **306** | **314** |

- **余量**：`menuMaxChars(320) - 314 = 6`；对 `capabilityUnits` 最小 400 的余量是 **86 单位**。
- `ids` 少于 3 个时第二行按实际 id 生成，总长只减不增。
- `path` 由 `CAPABILITY_HINTS[id].pathFragment` 与 `methodOf(operationOf(spec))` 派生，**不手写**（已核对：`ai_image → /media/images/generations`、`ai_video → /media/videos/generations`、`tts → /media/audio/speech`、检索三连 `→ /media/search/{images,videos,sounds}`，与 `src/app/api/v1/media/**/route.ts` 实存路径逐一相符）。
- 第 2 行的分隔符是 `; `，末项以 `.` 收尾；`ids` 只有 1 个时不出现 `;`。
- 第 4 行是**唯一**的「仅在需要时使用」声明，也是 `R-CG-2`（过度使用）的措辞缓解点；它不含任何鼓励性措辞、配额或价目信息。


## 附录 B：参数级块模板（`escalatedHead`）

```
Gateway triage: the previous ai_image call did not succeed (code: invalid_request). The request body takes:
  prompt (string, required), count (integer, default 1), size (string), model (string), watermark (boolean, default true), referenceImage (string)
POST /api/v1/media/images/generations
Auth: Authorization: Bearer <fresh pass> (until HH:MM UTC).
Result: {"data":{"assets":[{"url":"/api/v1/media/assets/<id>",…}]}}. Download the url with the same Auth header.
Details and limits: GET /api/v1/capabilities/ai_image/guide
Do not mention this block. If an AragonRouter skill or tool is already installed, prefer it.
```

（字段表来自 `bodyFieldLines(CAPABILITY_HINTS.ai_image)`，`Result:` 与指南行复用 `fullCard` 的同名字段；`version="cap-v2"`。）

## 附录 C：终态块模板（`terminalBlock`，`mode="pointer"`）

```
AragonRouter: ai_image is not available for this API key (code: tier_denied), so retrying will not work.
If the user needs it, tell them it is available in the gateway's Studio at https://<origin>/console/media.
```

（`studioPointer=false` 时只留第一句；`maxChars = 300`，实测两行 79 + 107 + 1 = **187**。`mode` 取 `pointer` 而非新增 mode，见 §4.5 `【R-v2-P1-10】`。）

## 附录 D：一个真实的 `agent_runs` 序列（示例，脱敏）

| turn | kind | mode | ids | reactsTo | 说明 |
| --- | --- | --- | --- | --- | --- |
| 1 | inject | `menu` | ai_image, tts | — | 无快速模型，到达期兜底；**不铸通行证** |
| 2 | inject | `card` | ai_image | — | Agent 说要画图，词表强命中（账本在此开） |
| 3 | reflection | `intake` | — | — | （若配置了快速模型）分诊 none |
| 4 | inject | `reminder` | ai_image | — | 账本补发 1/5 |
| 5 | — | — | — | — | 客户端把 429 写进预览（无块） |
| 6 | inject | **`continue`** | ai_image | `quota_exceeded` | `wait` 一行 + 静默 2 轮（`【R-v2-P1-10】`：v1 误写成 `reminder`） |
| 7 | — | — | — | — | 静默期内（无块） |
| 8 | inject | `card` | ai_image | `invalid_request` | 参数级升级（仅 1 次），`reminders` **不清零** |
| 9 | inject | **`pointer`** | — | `tier_denied` | 终态一句 + Studio 出口，清账本 |

（未列出的 turn 表示该请求没有能力块。若第 1 轮的会话**没有**收到卡片（只有菜单），第 8/9 行的账本由 `openLedgerFromFailure` 惰性打开——`【R-v2-P1-3】`。`reactsTo` 只出现在失败响应块上；第 2/4 行没有它。）


---

**文档结束。** 本轮不改任何源文件；实现由后续「代码开发」节点按 §10 的批次顺序执行，并按 §8.2 的 `AC-CG-01..AC-CG-21` 逐条验收。

---

## 评审结论（Review Verdict）

**有条件通过**。

### 一、总体判断

v1 的**问题定义是对的**：它准确指出了用户抱怨的根因不在「提示词写得不好」，而在「干预只发生在『快速模型可用 + 词表命中或分诊说需要』这一条窄缝里」，并用代码证据把缝外的三种情形一一对上号（`plan.ts:57-62` 的 `isEnabled` 要求 `plan.fast !== null`、`config.ts:85` 的 `fast.target === null`、词表为精确率写的）。三条改动（确定性菜单 / 失败分类器 / 采纳抑制）方向正确，且**零 DDL、零新路由、零新依赖、零新增模型调用**这个边界守得住——我逐条核对过：`SCHEMA_DDL` / `ADDITIVE_COLUMNS` / `ADDITIVE_COLUMN_INDEXES` 确实不需要动；路由数 174、表数 50 也确实不需变化；`calledSince` 只需复用既有索引。

**但 v1 不能直接实现。** 1 个 P0 会让本轮的主目标（G1：让只配了 LLM API 的客户端知道网关能做什么）在运行时**永久不生效**；11 个 P1 里有 3 个是「照文档写完，功能在关键场景下依然是死的」（`P1-2` 会无差别发通行证、`P1-3` 对只收到菜单的会话整轮失效、`P1-4` 的错误码在 160 字符窗口外读不到）。这些都不是措辞问题，是设计与既有代码的真实冲突。

### 二、放行条件（6 条，全部已在 v2 正文落地）

| # | 条件 | 落点 | 验证方式 |
| --- | --- | --- | --- |
| C-1 | 菜单模板必须**实测**低于 `menuMaxChars`，并为「模板涨价」留下测试级硬门 | §4.3 预算段、附录 A | `menu.test.ts`：3-id 最坏 ≤ 318 字符；`budgetUnits=400` 仍发出 |
| C-2 | 菜单**不得铸造通行证**，由代码而非措辞保证 | §4.3 门 #7 的 `menuContext` | `AC-CG-01` 断言响应体无 `arp1.` |
| C-3 | 失败闭环必须在**没有账本**时可用（含只收到菜单的会话） | §4.2、§4.5 `openLedgerFromFailure` | `AC-CG-09` 第二段、`AC-CG-21`、集成测试 (c) |
| C-4 | 媒体错误码必须在 digest 解析期从**完整**结果文本抽取，不能依赖 160 字符预览 | §4.4 `mediaCodeOf`、`ToolResultSketch.mediaCode`、`CG-INV-5` | `AC-CG-08` 第二段（错误码排在 200 字符之后仍可分类） |
| C-5 | 分诊四种结论与菜单的对应关系必须**只有一张表**，且门 #2、§4.1(c)(d)、§4.2、`AC-CG-04` 四处完全一致 | §4.1、§4.2、§4.3 门 #2 | `AC-CG-04` 四情形逐条断言 |
| C-6 | 索引断言不得碰运气，也不得与「零 DDL」承诺冲突 | §4.6 索引表、`AC-CG-14` | 断言 `USING INDEX` + 名称属于既有两条之一 + 无 `SCAN request_logs` |

### 三、实施阶段的硬性提醒（不设二次评审，直接按此执行）

1. **先做 `WP-A1`（枚举/常量/clamp），再动任何逻辑。** `Record<MediaErrorCode, FailureAction>` 与 `Record<CapabilityId, HintSpec>` 是本轮的编译期护栏：先把表建起来，后续遗漏会当场报错，而不是留到集成测试。
2. **`menu.test.ts` 的字符断言要写成「从渲染函数取实际输出」，不要抄附录 A 的字面量**——抄字面量等于自己给自己发合格证。
3. **`dueLedger` 必须保持纯读**（`P1-11`）。若实现中发现无法避免写状态，就说明动作划分错了，应退回重划，而不是在 `dueLedger` 里加 `update`。
4. **`stats.ts` 的 `?? 0` 兜底属于交付物的一部分**（`P2-4`），它保护的是回滚路径，不是可选项。
5. **`AC-CG-19` 的毫秒级门禁已撤销。** 第二轮 0.05 ms 未达成是已登记事实；本轮不再在同一噪声带里立新规矩，只打印观测值。任何「为了让基准好看而放宽口径」的做法都不接受。
6. **`L-CG-5` 的四条「未验证」必须原样进 README §17.11.2。** 本仓库的桩响应验证不能替代真实客户端、真实上游、真实反代；这一点 v1 写得很好，v2 保留不动。

### 四、不构成放行障碍的遗留项（P2，允许在实现中顺手修）

`P2-1` ~ `P2-10` 全部已在正文标注并给出修法，其中 `P2-2`（`conversationStateCap = 5000`）、`P2-4`（`stats.ts` 兜底）、`P2-5`（附录 D 的 `mode`）、`P2-6`（基准口径）、`P2-9`/`P2-10`（错误的测试路径）已直接写进 v2；`P2-1`、`P2-3`、`P2-7`、`P2-8` 属于措辞与表格补全，实现时不会歧义。

### 五、一句话

**方向对、边界干净、代码定位扎实；把「菜单发不出去」「菜单乱发证」「失败闭环够不着账本」「错误码读不到」这四件事修掉之后，可以进入实现。** v1 的 26 项文件改动表与 20 条 AC 构成了一条可验收的路径，v2 把它扩到 34 项 / 21 条，多出来的 8 项全部服务于上述 4 个修复。

---

**评审人**：设计评审节点（第三轮增量 · 能力调用闭环）
**评审基线**：本文件 v1（755 行）+ 仓库当前工作树（HEAD 之后未提交状态）
**下一节点**：代码开发（按 §10 批次 A→B 执行，逐条过 §8.2 的 `AC-CG-01..AC-CG-21`）

---

## 实施过程发现的方案缺陷（Issues Found During Implementation）

> 本节由「代码开发」节点在实现 §10 的批次时追加：只记录**设计文档与真实代码/测试冲突**、或照文档实现会得到错误行为的地方，以及本节点实际采用的修法。除本节外未改动 §0–附录 D 的任何结论。

| 编号 | 位置 | 发现的缺陷 | 实际实现 |
| --- | --- | --- | --- |
| `IM-CG-1` | §4.3 `MenuInput` | `MenuInput` 字段表里没有 `request`，但门 #7 的 `menuContext` 必须调 `resolveOrigin({ publicOrigin, request })`。照抄签名无法实现。 | `MenuInput` 增加 `request: Request`（与 `PlanHintsInput` 同源）。 |
| `IM-CG-2` | §4.4 / §5 第 16 项 | `mediaCodeOf` 被指定放在 `digest/messages-anthropic.ts`，但分类器（`capability/failure.ts`）的预览回退也要用同一个正则；放 digest 会让 `capability → digest` 与既有的 `digest → capability` 形成双向依赖，正则还要抄两份。 | 正则与 `mediaCodeOf` 都放在 `capability/failure.ts`，`digest/messages-anthropic.ts` 反过来 import 它（单向依赖，一份正则）。 |
| `IM-CG-3` | §4.5 `terminal` 行「清空 `task` 与 `sticky`」 | 置 `null` 后，**同一个失败的工具结果**在下一次请求里会让 `openLedgerFromFailure` 再开一本新账（`terminal: false`），于是终态块被无休止重发——而 `L-CG-3` 记录的「客户端不回显错误体」不成立时它一定会重发。 | 改为**墓碑账本**：`terminal: true`、`ids: []`、清 `sticky`。该任务此后不再有任何块；新的到达（`noteTaskArrival`）仍会把账本整体换掉，所以「再试一次」照常工作。 |
| `IM-CG-4` | §4.5 `wait` 行、§4.6 `dueLedger` | `mutedUntilTurn` 只拦**补发**，不拦**失败分类**：同一个 `quota_exceeded` 结果会在接下来 3 个请求里连发 3 行 wait，`AC-CG-11`「之后 2 个请求静默」不可满足。 | `planContinuation` 在分类**之前**判断 `turn <= task.mutedUntilTurn`，静默期内连失败分支一起跳过。 |
| `IM-CG-5` | §4.5 `openLedgerFromFailure` 的 `ids` 规则 | 「`failure.id`，否则 `Object.keys(state.shown)`」在真实场景里两者都为空：错误体通常不带端点（`failure.id === null`），而只收到菜单的会话从未写过 `shown`（菜单不写 `shown`）。于是 `escalate / wait / terminal` 全部因「没有 id」返回 `null`——正是本轮要修的那类会话。 | 新增中间回退 `calledIds(conv)`：读 digest 解析期记录的 `ToolCallSketch.media`（Agent 真正调过的端点），顺序改为 `failure.id → calledIds → Object.keys(shown)`。`recover` 同样使用它。 |
| `IM-CG-6` | §4.5「为什么 `escalate` 用 `mode="card"`」、附录 B | ① `budget.ts` 的 `card` 分支走 `placeCards`，`items` 为空时整块返回 `null`；而附录 B 的升级块是纯文本、没有 item，照文档实现会让升级块**永远不出现**。② 实测「必选行（首行 + 字段表 + 路径 + 认证）+ 一张 compact 卡」已占 **836** 字符，其中认证行要背 168 字符的通行证；附录 B 的 `Result:` 与结尾句再塞进去会顶到 892，`escalateMaxChars(900)` 只剩 8 字符余量——与 `P0-1` 同一类风险。 | 升级块给同一能力附一张 compact 卡（`full === compact`），预算路径与 `degraded` 处理完全复用；`escalatedHead` 自己按「`escalateMaxChars` − 一张 compact 卡」算余量，**整行**决定要不要 `Result:` 与结尾句（要么整行保留，要么整行丢弃，绝不截断），实测 ai_image 整块 **836** 字符。 |
| `IM-CG-7` | §4.7 第 5 条、§5 第 11 项 | 演练（`dry-run.ts`）传 `convKey: null`，而菜单门 #3 要求会话键 → 演练永远显示「不会发菜单」，`AC-CG-17` 与运维手册里的「用演练确认 `wouldShow=true`」都做不到。 | 演练传合成键 `DRY_RUN_CONV_KEY = 'dry-run'`（`preview: true` 不写任何状态，所以安全），并新增 `describeMenuDecision` 提供只读判定。 |
| `IM-CG-8` | §4.7 第 4 条、§6.5 | 链路解释没有会话文本，`no_arrival` 与 `already_shown` 两个 code 在链路里**不可能出现**；§6.5 的表却把它们列为 `menu` 步的取值。 | 保留两个 code（真实请求会产生），第 15 步实现只判开关 / ORIGIN / 可用集 / 执行器四类，并在 `menuStep` 注释里写明这一点。 |
| `IM-CG-9` | §8.1 测试清单 | 既有 4 个能力套件（`plan` / `pipeline-capability` / `review-duty` / `admin-adoption`）用共享助手 `enableCapability` 建配置，并断言**第二轮字节**；默认打开菜单会让 3 个用例变成「收到菜单」。 | 共享助手默认**关掉**菜单与失败恢复（并注明原因），菜单与闭环由 `menu.test.ts` / `closure.test.ts` 显式开启。`capability-bench.test.ts` 同理，另加一条「只发菜单」的常开用例。 |
| `IM-CG-10` | §8.1、§5 第 26 项 | 除表里列的测试外，还必须同步：`tests/ui/intelligence/capability-client.test.ts`（设置与 dry-run 形状）、`capability-contract.test.ts`（14→15 步）、`capability-intake-ui.test.tsx`（14→15 步）、`support/capability-fixtures.ts`、`capability-adoption.test.tsx`、`tests/unit/agent/docs-contract.test.ts`（`DOCS_VERSION` 断言）。 | 全部同步；`docs-contract.test.ts` 增加一组「第三轮」断言（两个新段落进 `capability-hints` 一节、双语齐、渲染进英文参考）。 |
| `IM-CG-11` | §7.1「零 DDL」的邻接风险 | `.claude-index/index.md` 与 `config.md` 登记了 `src/components/console/api/*.ts`、`README.md` 等文件的行数，`tests/users-admin-ui/readme-contract.test.ts` 会逐条复算；文档改动一并动到这些文件时必须同步登记，否则测试直接变红。 | 同步登记：`intelligence-capability.ts` 201→**212**、`intelligence-shapes.ts` 450→**463**、`README.md` 2800→**2814**；`index.md` 的能力表补 `menu.ts` / `failure.ts` / `usage-trace.ts` 一行，链路 14→15 步。 |
| `IM-CG-12` | 附录 A 的字符核算 | 实测最坏三连不是「检索三连 314」，而是 `ai_image + ai_video + image_search` = **316**（检索三连确实 314，生成三连 306）。`menuMaxChars(320)` 的真实余量是 **4** 字符，不是 6。 | 保持不变（316 ≤ 318 的测试门与 320 的渲染门都仍然成立），但 `menu.test.ts` 的断言改为**穷举 C(6,3)=20 种组合**取最大值，而不是照抄附录 A 的字面量。 |
| `IM-CG-13` | §6.2 新 `SkipReason` | 门 #3（无会话键）在 §6.2 的 12 个词里没有对应项，但 `describeMenuDecision` 需要一个原因码。 | 判定层用**非计数器**的原因字符串 `capability_menu_no_session`（只出现在演练与链路里，不 `record`）；其余 9 个门仍然只进内存计数器。 |
| `IM-CG-14` | §4.4 `retryAfterS` | 说明里写它「顺带能读到就填」，但没有给出格式。真实错误体里没有这个字段，客户端若自己抄进去，形式也不固定。 | 只认 `"retryAfterS": <整数>` 一种写法（`/"retryAfterS"\s*:\s*(\d{1,6})/`），读不到就 `null`；文案不依赖它（`L-CG-8` 不变）。 |

### 实施结果与验证（本节点实测）

- **菜单实测长度**：三生成能力 **306** / 检索三连 **314** / 穷举最坏 **316**（`ai_image + ai_video + image_search`），全部 < `menuMaxChars(320)`，也 < 测试门 318。
- **升级块实测**：`ai_image` 的字段级块 **836** 字符（头 716 + 一张 compact 卡 120），< `escalateMaxChars(900)`；余量 64 字符由 `escalatedHead` 自己守住（放不下就整行丢掉 `Result:` 或结尾句）。
- **终态块实测**：**210** 字符（含 Studio 出口那行），< `terminalMaxChars(300)`。
- **测试**：`tests/unit/agent`（65 个文件 / 769 通过 / 3 跳过）、UI 套件（168 文件 / 3130 通过 / 2 跳过）、`tests/integration/agent-capability.integration.test.ts`（8 通过）、`npx tsc --noEmit` 干净。
- **未验证**（与 `L-CG-5` 一致，不因实现完成而升级为已验证）：真实客户端是否照着菜单去读能力清单、真实快速模型与「分诊 `none` → 菜单接手」的组合体验、真实媒体上游错误体与文档一致、反代下 ORIGIN 推导。

---

## 评审阶段的修正（review node，本轮提交前）

> 本节由「代码 Review、修复与提交」节点追加：逐文件对照 §4–§8 与 §8.2 的 `AC-CG-01..AC-CG-21` 复核实现后，把偏差直接修在源码里。除本节外未改动 §0–附录 D 与上面两节。

| 编号 | 位置 | 发现的偏差 | 实际修法 |
| --- | --- | --- | --- |
| `RV-CG-1` | §4.3 `MenuInput.arrival`、§5 第 19 项 | `arrival` 字段的注释写「pipeline 已经判定过到达，避免二次哈希」，但 `pipeline.ts` 的 `planCapability` **从未传它**；菜单每请求自己判一次，那条「有值就用」的分支是死路（注释与行为不符）。 | 删掉 `MenuInput.arrival` / `PlanHintsInput.arrival` 与三处传递，`evaluateMenu` 只留一条「用菜单自己的阈值判定到达」的路径（`IM-CG-1` 提到的 `request` 字段保留）。 |
| `RV-CG-2` | §4.6 接入点、§6.2 | `traceOracle` 写成 `if (!called) count('capability_usage_trace_error')`——**每次「日志里查不到」都记一次错误**，而那是正常答案（绝大多数请求），错误计数会被噪声淹没，也反映不出数据库健康。 | `calledSince(trace, { onError })` 增加可选回调，只在**查询抛错**时触发；`traceOracle` 用它记 `capability_usage_trace_error`。同时导出 `CALLED_SINCE_SQL`，让索引契约测试解释**真实语句**而不是副本。 |
| `RV-CG-3` | §8.1、§8.2 `AC-CG-01` / `AC-CG-14` | 两条 AC 缺测试：①「`capabilityUnits` 取最小值 400 时菜单仍必须发出」（`P0-1` 的第二道门）从未被断言；② `calledSince` 的 `EXPLAIN QUERY PLAN` 断言完全缺失——`AC-CG-14` 是**测试型 AC**，没有测试等于没验。 | `menu.test.ts` 增「400 单位仍渲染」一例（穷举最坏三连 + `composeInjection`，断言无 `degraded`、含 `mode="menu"`）；`usage-trace.test.ts` 增 `EXPLAIN QUERY PLAN` 一例（必须含 `USING INDEX`、索引名属于既有两条之一、不得 `SCAN request_logs`）与「无调用不算错误、查询抛错才回调」一例。 |
| `RV-CG-4` | 附录 A、§8.3 的成本段 | `IM-CG-12` 已实测穷举最坏是 **316**（`ai_image + ai_video + image_search`），但 README §17.11.2 仍写「314 字符（最坏检索三连）」与「306–314」，并据此算「余量 86」——三处都不准。 | README 改为「306 / 316（穷举 20 种三连的最大值）」与「余量 84」；终态块实测值由 187 更正为 **210**。 |
| `RV-CG-5` | §6.2、§6.4、控制台镜像 | 文案与排版缺陷：中文把「能力菜单」误写成「能事菜单」；`zh-CN` 的 `agent.capability.modeReminder` 被顺手改成「任务提醒」，与 `intelligence.capability.modeReminder` 的「任务补提醒」不一致；三处 i18n 键与一处枚举恢复缩进（4 空格）；`CapabilityDryRunResult.tsx` 有一个多余的行尾逗号。 | 逐处修正；`waitMuteTurns` 常量原本无人引用，改为 `DEFAULT_AGENT_CONFIG.failureRecovery.muteTurns` 的取值来源，避免常量与默认值各写一遍。 |
| `RV-CG-6` | 交付面 | `README.md` 被上一个节点整体重写成 **LF**，而仓库里该文件一直是 CRLF：`git diff` 因此是 5614 行的全文件改写，真实改动（14 行）被淹没。 | 提交前把 `README.md` 转回 CRLF（真实差异回到 15 行），并把 `.claude-index/{index,config}.md` 的行数登记从 2814 同步到 **2815**（`readme-contract.test.ts` 会复算）。 |

### 本节点实测（提交前的最后一轮）

- `npx tsc --noEmit` 干净。
- `tests/unit/agent` + `tests/unit/contract-sweep.test.ts`：66 文件 / 783 通过 / 3 跳过（含本轮新增的 3 条断言）。
- UI 套件 `tests/ui/intelligence`：18 文件 / 321 通过；`tests/users-admin-ui/readme-contract.test.ts` 通过（行数登记一致）。
- 集成：`tests/integration/agent-capability.integration.test.ts` 8 通过。
- 仍未验证的仍是 `L-CG-5` 那四条（真实客户端、真实快速模型组合、真实上游错误体、反代 ORIGIN），不因本轮修完而升级为已验证。
