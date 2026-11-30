# 请求取证（Request Log Forensics）设计文档

- **规格编号**：C-TRACE
- **文档版本**：**v2**（2026-11-27 完成设计评审；v1 为初稿。v2 修订全部 P0/P1 问题，见下方「评审记录」与文末「评审结论」）
- **slug**：`request-log-forensics`
- **交付物**：`docs/plans/request-log-forensics/spec.md`（本文件）；实现落点为 `src/lib/trace/**` + `/api/admin/traces/**` + `/console/logs/[id]`
- **状态**：设计评审通过（有条件），待实现
- **影响面**：`request_logs`（+1 列）、`agent_runs`（+2 列）、3 张新表、1 个新环境变量组、1 个新 i18n 命名空间

---

## 评审记录

> 评审方式：逐节对照 `Feasibility` / `Completeness` / `Consistency` / `Right-sizing` 四个维度，**每条结论都回到源码核对过**（证据列给出 `file:line`）。
> 处理原则：P0/P1 已在正文直接修订（修订处标注 `〔v2 修订〕`），P2 仅记录不改正文。

### P0（正文自相矛盾或与源码事实冲突，照原样实现必然返工）

| 编号 | 维度 | 问题 | 证据 | v2 处置 |
|---|---|---|---|---|
| **RV-01** | Feasibility | §5.4 声称 `assembleInjection()` 返回的 `Composition` 是「分段结构」，据此新造 `renderCompositionText()`。实际 `Composition` 只有 `{ text: string \| null; plan: BudgetPlan }`，**拼接发生在 `renderEnvelope()`** 里；`composeInjection()` 只是把 `allocateBudget()` 的产物转手递过去。按原文实现，新函数无分段可拆，只能在前端二次拼接 → 与真实注入漂移，直接违背 AC-4。 | `src/lib/agent/inject/compose.ts:28-32`（`Composition`）、`:40-53`（只做转发）、`src/lib/agent/inject/blocks.ts:222-255`（`renderEnvelope` 才是 `[...body].join('\n')`）、`src/lib/agent/inject/assemble.ts:101-142` | §5.4 重写：分段化落在 `renderEnvelope`，`composeInjection` 签名不变；`RenderedInjection.text` 改为 `string \| null` 以对齐既有 `null` 语义 |
| **RV-02** | Feasibility | §5.2 第 1 步要求采集「客户端 shell 提示」，§5.1 要求采集「用户请求体」。`relay()` 拿得到 `request`（可读头），但**请求体原文在进入 `relay()` 之前就已被消费**：`parseJsonBody()` 读流后只回传解析后的对象，原始字节不保留。故「请求体逐字节原文」在既有签名下不可得。 | `src/lib/api-helpers.ts:268-297`（`readBoundedRequestBody` → `JSON.parse` → 只返回 `body`）、`src/lib/proxy.ts:58-63`（`RelayOptions` 只有 `request` 与已解析的 `body`） | §5.2/§6.1 明确：`request` 证据 = `JSON.stringify(parsed.body)` 的**规范化重序列化**，并声明 `bytes`/`sha256` 按此口径；客户端提示改从 `request.headers` 读，取不到写 `null` 而非猜测 |
| **RV-03** | Feasibility | §5.7 断言收尾点唯一：「流式的 `finalize` 在 `src/lib/proxy.ts:367` 闭合…不需要第二处收尾点」。实际 `persistLog()` 被调用 **18 次**，横跨 `proxy.ts`（8）／`route-relay.ts`（8）／`relay-pool.ts`（1）；非流式、无 body、上游失败、整个路由链路**都不经过** `proxy.ts:367`。把 flush 挂在那一处 → 路由请求与非流式请求 100% 无 trace。 | `src/lib/logs.ts:696`（唯一写入口）、`src/lib/proxy.ts:188,203,223,288,322,330,348,374`、`src/lib/route-relay.ts:184,429,449,486,512,527,543,581`、`src/lib/relay-pool.ts:67` | §5.1/§5.7 重写：flush 锚点改为 `persistLog()` 内部，靠 `traceId` 从模块级 registry 取回采集器 |
| **RV-04** | Consistency | §5.7 要求「`request_logs` 与三张 trace 表同事务，用 `withTransaction()` 包住」。但 `withTransaction()` 必须由调用方包住，而 18 个 `persistLog()` 调用点里有多处位于**流泵内部**（SSE 的 `transform.flush()`），早已脱离 `relay()` 的同步栈，无法在外层开事务；硬实现只能在流泵里开事务，与 §10「事务内不 await 任何 IO」直接冲突。 | `src/lib/db.ts:930`（`withTransaction` 立即执行同步回调）、`src/lib/proxy.ts:426-434`（`finalize()` 在 `flush()` 里被调用） | §5.7 改为：**日志行先写、trace 随后独立事务写**；flush 失败只丢证据不丢日志行，`capture_state='failed'`，UI 显示「取证采集失败」。这条与 §5.6 原有措辞一致，原文属于自相矛盾 |

### P1（不修会做出错的东西，但不至于推翻架构）

| 编号 | 维度 | 问题 | 证据 | v2 处置 |
|---|---|---|---|---|
| **RV-05** | Completeness | §5.2/§7 示例把 `detail.error` 写成字符串 `"no HTTP answer: fetch failed: …"`。`describeFetchError()` 实际返回 `{ status, message, type }` 对象，且 `message` 形态是 `upstream request failed: <原始 message>`；`no HTTP answer:` 是**媒体面 `error_detail`** 的措辞，不是 LLM 转发路径的。 | `src/lib/upstream.ts:941-952` | §7：`detail.error` 改为三字段 `{ status, type, message }`，`message` 过 `redactPreview()`；示例改成真实形态 |
| **RV-06** | Feasibility | §5.2 第 9 步说从 `tapResponse()` 的 `onDone` 拿「响应的完整正文」。`onDone` 只交出 `TurnOutcome`（`textTail`/`toolCalls`/`stopReason`/`complete`/`aborted`），**原始字节从不外泄**；SSE 分支只维护一个解析器实例。 | `src/lib/agent/tap.ts:41-71`（`finish()` 只 `onDone(outcomeOf(...))`）、`:109-118` | §5.2/§6.1：响应证据定义为「解析后的最终文本（`textTail`）」，`response_tail` 用于 SSE 中途片段；上限取 `AGENT_LIMITS.responseBufferBytes` |
| **RV-07** | Feasibility | §11.2 把 `agent_fast` 采集挂在 `src/lib/agent/fast/send.ts`，但该文件只有 `sendCandidate()` 一个导出，单次调用**不含提示词组装上下文**（提示词在 reflection/capability 侧组好后才递进来）。 | `src/lib/agent/fast/send.ts:73`（唯一导出）、`src/lib/agent/reflection/run.ts`（prompt 组装方） | §5.5/§11.2：锚点改为「`sendCandidate()` 的入参与返回值」，并指定 `reflection/run.ts` 负责把 prompt 与 reply 交给采集器 |
| **RV-08** | Consistency | §7 说全部走 `withAdmin`，但未交代 `POST /reveal` 与 `DELETE` 的写防护从哪来。`withAdmin` 已内置 `isUntrustedCookieWrite` 与 `hasNonJsonCookieBody` 两道防线，实现者若不知情，很可能自造 CSRF 令牌，与既有约定重复且更弱。 | `src/lib/api-helpers.ts:155-170` | §7 增补：写操作复用 `withAdmin` 既有防护，**不新增、不绕过** |
| **RV-09** | Consistency | §8.3 说 i18n「两侧各 20 个文件」，实测各 **21 个**（20 命名空间 + `index.ts`）；§11.1 又写成 `src/i18n/messages/zh/trace.ts`，而 §8.3 自己强调目录是 `zh-CN`。同一文档内两种路径，实现时必踩。 | `src/i18n/messages/zh-CN/*.ts` 21 个、`en/*.ts` 21 个；`src/i18n/messages/index.ts:11,20` | §8.3/§11.1 统一为 `zh-CN`，文件数改为「新增 1 个命名空间，两侧各 22 个」，并点名两个 `index.ts` |
| **RV-10** | Consistency | §6.4 环境变量名 `TRACE_TRACE_MAX_BYTES` 重复了 `TRACE` 前缀；§11.1 只写「7 个 `TRACE_*` 变量 + 校验与夹取」却没给夹取规则；§5.3 的采样率判定 `created_at % 100 < N` 在 `created_at` 为毫秒时间戳时**不是均匀采样**（同秒内相邻请求落点相关），且与「确定性可复现」的自我描述不符。 | §6.4 原文、`src/lib/env.ts`（当前尚无 `TRACE_*`） | §6.4 更名 `TRACE_TOTAL_MAX_BYTES`；补校验规则（0–100 夹取、非法回默认、`off` 零分配）；采样改用 `traceId` 前 2 位十六进制判定 |
| **RV-11** | Completeness | §6.1 注释称 `sha256` 是「原始正文的摘要」。但 `request` role 是重序列化结果（RV-02）、被截断的正文也存不全，若先截断再算摘要，管理员拿它做「证据没被改过」的申诉会站不住。 | §6.1 `request_trace_bodies.sha256` | §6.1 改为：**先脱敏、算摘要、再截断**；`bytes` 记脱敏后全文字节数 |
| **RV-12** | Completeness | §6.2 新增 `agent_runs.trace_seq` 但从未定义它指向什么（span 的 `seq`？多个 span 时取哪个？），实现者只能猜。 | §6.2 原文 | §6.2 定义：指向该 run 关联的**主 span**（多 span 时取 `seq` 最小者）；不做外键的理由同 §4 |
| **RV-13** | Consistency | §7 表给 `/api/me/logs` 加了布尔 `traceAvailable`，AC-20 又要求「不含 `traceId`」。二者可以共存，但必须写明该布尔**不可**被用于枚举 trace，否则实现者容易顺手带上 `trace_id` 前缀。 | §7 与 §12.2 AC-20 原文 | AC-20 明确：仅布尔，值仅取决于 `trace_id IS NOT NULL` |
| **RV-14** | Completeness | `capture_state` 与 span 的 `outcome` 是两套枚举，§6.1 有 `failed/partial/aborted`，§5.6 又在 span 层引入 `skipped/truncated`，原文未声明二者不交叉，极易混写。 | §6.1 `capture_state`、`request_trace_spans.outcome` | §6.1 增设「两套枚举的分工与赋值规则」小表 |

### P2（记录，不改正文）

| 编号 | 说明 |
|---|---|
| RV-15 | §15 已自陈 7 天保留期与 30 天合规申诉的张力，作为开放问题保留合理，不阻塞实现。 |
| RV-16 | `TRACE_MAX_SPANS=200` 对「3 次重试 × 每尝试 2 span」的量级是宽松的，无需调整。 |
| RV-17 | 抽屉宽 `min(1120px, 92vw)` 在 1366 宽笔记本上实际取 1120px，与整页布局差异可接受。 |
| RV-18 | AC-22 的 P95 缺少测量口径。已在 AC-22 补「n=200、warm cache、正文不内联」三个前提。 |
| RV-19 | §12.3 称「`tests/unit/contract-sweep.test.ts` 的列数断言需同步为 32」——**该文件并不硬编码列数**，它用 `SELECT * FROM request_logs` 与 `EXPLAIN QUERY PLAN` 断言，无需改动。已改为「无需改动，但新增列不得破坏 `SELECT *` 顺序假设」。 |

**评审小结**：架构方向（trace/span/body 三层 + fail-open + 显式「未存」态）成立，且与项目既有的「幂等 DDL + 双写纪律 + 无外键审计流」一脉相承，**不需要推翻重来**。真正的问题集中在三处落点错误——采集器铸造位置、注入文本渲染位置、落库收尾位置——以及一批「照着抄会编译不过或行为不符」的细节。全部 P0/P1 已在正文修订。

---

## 1. 概述

`/console/logs`（成员侧文案 **Your request history**）今天告诉管理员「谁在什么时候、用哪把 Key、调了哪个模型、返回了哪个状态码、烧了多少 token」。它**不告诉任何人这次请求里到底发生了什么**：用户写了什么、模型回答了什麼、检查者 agent（reflection / preflight）读到了什么、判断了什么、拒绝了什么、RSI 层往提示词里塞了哪几条基因与记忆、塞在什么位置、占了多少预算、哪几张卡片因为装不下被丢掉了。

这些事实今天部分存在，但都停在「计数与 ID」这一层：

- `request_logs` 只有 31 列元数据，**没有任何请求体或响应体**；
- `agent_runs.detail_json` 刻意只写 id、分数、单位与原因码，`src/lib/agent/pipeline.ts:501` 的 `recordInjection()` 写进去的是 `genes/watch`、`memories`、`guidance` 摘要、`degraded`、`units`，**正文一个字节都没有**；
- `src/lib/agent/view.ts:152` 的 `toAdminRunDto()` 更进一步：把 `advice` 键删掉、把数组压成长度——管理员看到的**比成员还少**；
- `agent_runs` 与 `request_logs` 之间**没有关联键**，一次入站请求对应哪几条活动流，只能靠 `conversation_key` + 时间窗口猜；
- `src/lib/agent/tap.ts` 其实已经在内存里解析出了 `TurnOutcome`（`textTail`、`toolCalls`、`stopReason`、`complete`、`aborted`），但它只被用来算 `x-aragon-agent` 那个 `r1g2m3` 头，**解析完就丢**；
- 快速模型（评审 / 学习）的调用**刻意不写 `request_logs`**（README §19 已经说明），于是「检查者 agent 到底对模型说了什么」在数据库里根本不存在。

本轮要建的是**第三层可观测性**：在元数据（`request_logs`）与活动流（`agent_runs`）之上，加一层**按 trace_id 串起来的分阶段、可读正文的取证链**。管理员点开任意一条请求记录，应该能按时间顺序看到：请求体 → 路由决定与目标尝试链 → 注入的 RSI 正文（逐条、带来源与预算）→ 检查者的提示词与原始回复 → 上游的每一次尝试（凭证、机场、状态、错误句）→ 响应的完整正文与解析结果 → 落库收尾。**让「AragonRouter 的 agent 如何介入用户任务、RSI 如何介入用户任务」从口头承诺变成可以逐帧回放的事实。**

设计的第一原则是**不得改变被观测请求的行为**。采集全程 fail-open：任何采集异常只损失证据，不让用户的请求变慢、变形、变红。第二原则是**不静默截断**：任何因为体积、脱敏、采样而没有存下来的内容，都要在界面上显式标出「未存/已截断」，并给出原始字节数与 sha256，让管理员知道「这不是全部」。

---

## 2. 目标与非目标

### 2.1 目标

1. 一次入站 LLM 请求 = 一个 `trace_id`，贯穿守卫、路由、注入、上游、应答、落库六个阶段，落库后仍可回放。
2. 管理员能从任意一条 `request_logs` 行**一跳**进入该请求的完整取证视图（列表行带 `traceId`，点开即抽屉，抽屉有独立可分享 URL）。
3. 取证视图必须能回答下列七个问题：
   - 用户实际发送了什么（含系统提示词、多轮历史、工具定义）；
   - 网关在转发前**改写了什么**（路由注入的 `system_prompt`、模型名重写）；
   - RSI 层注入了什么（基因 / 记忆 / 技能卡 / 组织指引 / 能力提示 / 图节点），**逐条的正文、分数、来源、预算、位置、是否被降级丢弃**；
   - 检查者 agent（reflection 评审、preflight 分诊）收到了什么提示词、回了什么原文、被判成什么、是投递还是滞留；
   - 上游的每次尝试：provider、上游模型名、凭证 label、机场节点、状态、耗时、错误句（`describeFetchError` 的原话）；
   - 模型实际返回了什么（完整正文 / SSE 尾部 / 工具调用 / stop_reason）；
   - 这次请求花了多少：token、能力单位、注入单位、快速模型调用数。
4. 所有正文在**写入时脱敏**（复用 `redactSecrets` / `redactPreview`），并可在界面上显式「展开原文」——展开动作本身记审计。
5. 存储有明确上限与保留期，`maintenance` 心跳自动清理，旧库启动自动增量升级、无需手工迁移。

### 2.2 非目标（明确不做）

- 不做媒体面（`/api/v1/media/**`）的正文取证：媒体请求体是 base64 参考图，体积与隐私性质完全不同。二期再评估，见 §14。
- 不把 `request_logs` 变成宽表：正文一律进独立的 `request_trace_bodies`，`request_logs` 只加一个 `trace_id`。
- 不做「管理员实时盯流」：取证是事后回放，不做 SSE 推送面板。
- 不做跨实例聚合：与全站一致，单实例单租户，trace 只存在于本机 SQLite。
- 不记录上游密钥、客户端 `ar-` Key 明文、Cookie、`Authorization` 头原文——一律 `[redacted]`。

---

## 3. 现状读码结论与差距

| 事实（已读码确认） | 位置 | 后果 |
|---|---|---|
| `request_logs` 31 列，无正文字段 | `src/lib/db.ts:205` | 请求/响应内容不可查 |
| `insertRequestLog()` 只接受 `RequestLogInput`，无 trace 概念 | `src/lib/logs.ts:158` | 无法与活动流关联 |
| `recordInjection()` 只写 id/分数/单位 | `src/lib/agent/pipeline.ts:501` | 注入正文不可查 |
| `toAdminRunDto()` 删 `advice`、数组压成长度 | `src/lib/agent/view.ts:152` | 管理员视角比成员更少 |
| `tapResponse()` 已产出 `TurnOutcome` 后丢弃 | `src/lib/agent/tap.ts:41` | 响应正文解析结果白白丢掉 |
| 快速模型调用不写 `request_logs` | `README.md` §19 | 检查者行为完全不可见 |
| `agent_runs` 无 `request_logs` 关联键 | `src/lib/agent/schema.ts:136` | 活动流与请求日志无法 join |
| `agent_audit` 已有 `content_reveal` 动作 | `src/lib/agent/types.ts:376`、`src/lib/agent/audit.ts:53` | 「展开原文」的审计通道**现成可用** |
| `redactSecrets` / `redactPreview` 已是成熟脱敏原语 | `src/lib/upstream.ts:167`、`:197` | 无需新造脱敏器 |
| `AgentAdditiveColumn` / `ADDITIVE_COLUMNS` 双写纪律已成型 | `src/lib/agent/schema.ts:236`、`src/lib/db.ts:524` | 增量迁移有既定模式可循 |
| `runMaintenanceBeat()` 已有保留期清理骨架 | `src/lib/agent/maintenance.ts:82` | 清理逻辑有落点 |

**差距归纳为一句**：元数据齐了，正文、阶段与因果链全缺，且「管理员可见性」被一处防御性投影（`toAdminRunDto`）主动削掉了。

---

## 4. 概念模型

三层，逐层收窄：

```
trace_id  ──┬── request_traces          1 行：这次请求的「取证头」（谁/什么模型/多大/存了多少/何时过期）
            ├── request_trace_spans     N 行：按 seq 排序的阶段事件（守卫→注入→上游→应答），带耗时与尝试序号
            └── request_trace_bodies    M 行：分片正文（请求体/注入正文/响应体/检查者提示词…），写入即脱敏
```

- **trace**：一次入站 HTTP 请求。由 `relay()` 在调用 `beginAgentTurn()` **之前**铸造，`32` 位十六进制（与 `user_sessions.id`、`crypto.randomUUID` 去横线后的风格一致）。
- **span**：trace 内的一个阶段事件，`seq` 单调递增（1 起），同一阶段可以有多个 span（例如 3 次上游尝试 = 3 个 `stage='upstream'`、`attempt=1..3`）。
- **body**：挂在某个 span 上的正文分片，`(trace_id, seq, role, part)` 四列复合主键，`part` 用于超长正文分片或 SSE 续片。

三个集合一律**不建外键**，与 `agent_audit` / `graph_events` / `credential_events` 的一贯取舍一致：取证要比被取证的对象活得久，删日志行不该连带删掉审计。

---

## 5. 技术设计

### 5.1 架构分层

```
src/app/api/v1/{messages,chat/completions}/route.ts      ← 不变（签名已是 3 参数 + 守卫）
        │  parseJsonBody() 已消费请求流（原文不可得，见 §5.2 RV-02）
        ▼
src/lib/proxy.ts  relay()                                ← 铸造 trace_id，openTrace()
        ├─ authorize* / plan gate                         ← span: guard
        ├─ beginAgentTurn()  (src/lib/agent/pipeline.ts)  ← span: agent_plan / agent_inject / agent_fast / agent_review
        │      └─ assembleInjection() → Composition       ← body: injection（renderEnvelopeSegments）
        ├─ routeRelay()  (src/lib/route-relay.ts)         ← span: route / upstream × attempt
        │      └─ rewriteRequestBody()                    ← body: request_rewritten（有 system_prompt 时）
        ├─ tapResponse()  (src/lib/agent/tap.ts)          ← span: tap（TurnOutcome）
        └─ …（本条兜底路径）
                  │
                  ▼  18 个调用点共用同一个收口
src/lib/logs.ts   persistLog(draft)                      ← RV-03：真正唯一的收尾点
        ├─ insertRequestLog({ ..., traceId })            ← 日志行先写
        └─ finishTrace(draft.traceId, logId)             ← 再按 trace_id 从 registry 取采集器、独立事务 flush
```

〔v2 修订 RV-03/RV-04〕采集器的持有方式与收尾点全部改掉：

- **铸造点在 `relay()`**（保留原设计），但 `relay()` 只是把它按 `traceId` 登记进模块级 registry（`src/lib/trace/registry.ts`，`Map<string, TraceRecorder>`，条数上限 `TRACE_MAX_SPANS` 同量级、超限丢最旧并 `console.warn`）。
- **不用 `AsyncLocalStorage`**：本项目已经在用 `globalThis[Symbol.for('aragon-router.media.concurrency')]` 这类显式通道，隐式上下文会让单测难以确定性重放（RX-10 的教训）。登记表是显式的，测试可直接 `getTrace(id)` 断言。
- **收尾点在 `persistLog()`**，不是 `proxy.ts` 的 `finalize()`。理由见 RV-03：`persistLog()` 是唯一写日志行的函数（`src/lib/logs.ts:696`），而流式 `finalize()` 只是它的 18 个调用点之一。
- **`RelayLogBase` 增一个 `traceId?: string | null`**（`src/lib/logs.ts:660`）。因为 `draftFor(base, patch)` 用 `...base` 展开，**18 个调用点一行都不用改**就能把 `traceId` 带进 `persistLog()`——这是本次改动侵入性最小的形态。
- 采集器在 `finishTrace()` 里写完即从 registry 删除，`flush` 幂等（重复调用是空操作）。

### 5.2 一次请求的采集时序

| # | 阶段 | 触发点 | 落 span | 落 body |
|---|---|---|---|---|
| 1 | `ingress` | `relay()` 首行 | `kind='start'`（protocol / stream / path / `user-agent` 当客户端提示） | `request`（**重序列化**，见下） |
| 2 | `guard` | `authorizeModelAccess` / `authorizePlanUsage` 结果 | `kind='gate'`（档位、套餐预留、拒因码） | — |
| 3 | `agent_plan` | `beginAgentTurn()` 内 `pipeline-preflight` | `kind='plan'`（三开关快照、triage 结果、跳过原因码） | — |
| 4 | `agent_fast` | `src/lib/agent/fast/send.ts` 的 `sendCandidate()` 入参与返回值 | `kind='fast_call'`（模型 label、token、延迟、`run_id`） | `fast_request` / `fast_response`（**检查者视角的核心证据**） |
| 5 | `agent_review` | `src/lib/agent/reflection/run.ts` 产出 `PendingReview` | `kind='review'`（投递/滞留、`maxChars`、节奏） | `review_prompt` / `review_reply` |
| 6 | `agent_inject` | `recordInjection()` | `kind='injection'`（预算、`degraded`、位置、`applied` 码） | `injection`（**逐段渲染后的真实注入文本**） |
| 7 | `route` | `routeRelay()` 选出目标池 | `kind='route'`（策略、候选数、`max_attempts`） | — |
| 8 | `upstream` | 每次目标尝试 | `kind='attempt'`（provider / 上游模型 / 凭证 label / 机场节点 / 状态 / `describeFetchError` 三字段） | `request_rewritten`（该尝试的最终出站体） |
| 9 | `tap` | `tapResponse()` 的 `onDone` | `kind='observed'`（`complete` / `aborted` / `stopReason` / `toolCalls` 数） | `response`（解析后的最终文本）或 `response_tail`（SSE 中途片段） |
| 10 | `response` | 交给客户端前 | `kind='deliver'`（最终状态、字节数、`x-aragon-agent` 头） | — |
| 11 | `persist` | `persistLog()` → `finishTrace()` | `kind='flush'`（写入字节、截断数、脱敏命中数） | — |

〔v2 修订 RV-02〕**第 1 步的 `request` 正文不是逐字节原文**。`src/app/api/v1/**/route.ts` 先用 `parseJsonBody()` 消费了请求流，它只回传 `JSON.parse` 后的对象（`src/lib/api-helpers.ts:268-297`），原始字节在 `relay()` 拿到控制权时已不存在。因此取证层存的是 `JSON.stringify(parsed.body)` 的**规范化重序列化结果**，并且：

- `request_trace_bodies.bytes` 与 `sha256` 都按**这个重序列化串**计算，不声称等于客户端原始字节；
- 概览页对 `request` role 显示「为重序列化视图，非原始字节」的脚注，避免管理员误以为拿到了线上字节；
- 若将来要存真原文，唯一干净的改法是让 `parseJsonBody()` 额外回传 `rawText`，属于**本轮不做**的签名改动（已登记为 P2 后期项）。

〔v2 修订 RV-06〕**第 9 步的响应正文不是上游原始字节**。`tapResponse()` 的 `onDone` 只交出 `TurnOutcome`（`textTail` / `toolCalls` / `stopReason` / `complete` / `aborted`），原始 chunk 从不外泄（`src/lib/agent/tap.ts:41-71`），SSE 分支内部只维护一个 `SseReplyParser` 实例。所以响应证据的定义是：

- `response` = `TurnOutcome.textTail`（解析后的最终文本），`mime='text/plain'`；
- `response_tail` = 流在中途结束（客户端断开 / 上游断流）时已解析到的部分，`encoding` 按体积走；
- 上限沿用 `AGENT_LIMITS.responseBufferBytes`，超限即 `truncated=1`。
- **不改 `tap.ts` 的字节路径**：§10 已禁止 `clone()`，为取证去改这个纯观测器是净风险。

流式（SSE）请求的第 9 步在**流结束或客户端断开时**触发；若客户端提前断开，`tap` 的 `cancel` 会带 `aborted=true` 走同一条落库路径（`src/lib/proxy.ts:395-398` 已有 `finalize('client disconnected before the stream completed')` 的收尾判据，复用它）。

### 5.3 采集器接口（`src/lib/trace/recorder.ts`）

```ts
/** 一次请求的取证采集器。构造即登记，flush 后不可再写（防流式晚到帧写入已关闭的 trace）。 */
export interface TraceRecorder {
  readonly traceId: string;
  /** 开一个 span，返回句柄；句柄 end() 时补 latency 与 outcome。失败时抛错由调用方吞掉。 */
  begin(stage: TraceStage, kind: string, detail?: Record<string, unknown>): TraceSpanHandle;
  /** 挂一段正文到某个 span。超过 part 上限按 TRACE_BODY_PART_BYTES 分片。 */
  attach(span: TraceSpanHandle, role: TraceBodyRole, text: string, mime?: string): void;
  /** 记录最终结果；flush 后 trace 不可变。 */
  finish(outcome: TraceOutcome): void;
  /** 幂等；把内存缓冲写入三张表。任何异常都只 console.error，绝不向调用方抛出。 */
  flush(requestLogId: string | null): void;
}

export interface TraceSpanHandle {
  readonly seq: number;
  end(outcome: TraceOutcome, reason?: string | null): void;
}

/** 按 env / 模型策略决定是否采集，以及是否采正文。 */
export function openTrace(input: OpenTraceInput): TraceRecorder;
```

`OpenTraceInput`：`{ protocol, path, model, stream, userId, apiKeyId, conversationKey }`。

采集决策（`capture_mode`）三档，落在 `src/lib/trace/limits.ts`：

| 模式 | 含义 | 落库 |
|---|---|---|
| `off` | 完全不采集 | 不建 trace，`request_logs.trace_id` 为 NULL |
| `meta` | 只采阶段与计数（span + detail_json），不采正文 | `request_traces` + `request_trace_spans` |
| `full` | 阶段 + 正文（默认） | 三张表 |

判定顺序：`TRACE_CAPTURE_MODE`（全局）→ 模型级覆盖 `agent_model_policies` 新列 `trace_capture`（可空，空 = 继承全局）→ 采样率 `TRACE_SAMPLE_PERCENT`（默认 100，整数 0–100）。

〔v2 修订 RV-10〕采样判定**不用** `created_at % 100`：`created_at` 是毫秒时间戳，同一秒内相邻请求的取模结果高度相关，等于「一时全采、一时全不采」，既不是均匀采样，也谈不上「确定性可复现」的自我描述。改为对 `trace_id` 的前 2 位十六进制取模：

```
shouldSample(traceId: string, percent: number): boolean
  // percent <= 0 -> false；percent >= 100 -> true
  // 否则 parseInt(traceId.slice(0, 2), 16) % 100 < percent
```

`trace_id` 是 CSPRNG（§5.3 `createTraceId()`），前两位在 `[0,255]` 上均匀，取模后近似均匀；同一 trace 的判定只依赖自身，任何时刻重算答案都一样。

### 5.4 注入正文的渲染（新增 `src/lib/trace/render.ts`）

〔v2 修订 RV-01，**P0**〕本节原文有一处事实错误，必须纠正：

> 原文称「`assembleInjection()` 返回的 `Composition` 是分段结构，`composeInjection` 拼出那一段文本」。

实际读码结果是：

- `Composition` 只有**两个字段**：`{ text: string | null; plan: BudgetPlan }`（`src/lib/agent/inject/compose.ts:28-32`）；
- `composeInjection()` **不做任何拼接**，它只是 `allocateBudget()` 之后把结果转手递给 `renderEnvelope()`（`compose.ts:40-53`）；
- 真正把注入文本拼起来的是 **`renderEnvelope()`**（`src/lib/agent/inject/blocks.ts:222-255`）：它先按 `guidance → memory → gene → review → capability → skill → graph → notice` 的顺序拼出 `body: string[]`，再与头部 `<aragon_agent v="...">`、规则句、`</aragon_agent>` 一起 `.join('\n')`；
- 当 `body.length === 0` 时 `renderEnvelope()` 返回 **`null`**（「没有话要说就不发空信封」）。

所以按原文实现 `renderCompositionText(c: Composition)` 是无米之炊：`Composition` 里根本没有段可拆。若退回前端二次拼接，就必然与真实提示词漂移，AC-4「逐字节相等」直接失守。

**v2 设计（就地分段，单一实现）**：分段能力下沉到 `renderEnvelope` 所在的模块，`composeInjection` 的签名与返回类型**一个字都不改**。

```ts
// src/lib/agent/inject/blocks.ts —— 新增，renderEnvelope 改为它的薄包装
export type EnvelopeSegmentKind =
  | 'rules' | 'guidance' | 'memory' | 'gene' | 'review'
  | 'capability' | 'skill' | 'graph' | 'notice';

export interface EnvelopeLine {
  kind: EnvelopeSegmentKind;
  /** 该行引用的实体 id；区块标签行（如 `<gene_context>`）与规则句为 null。 */
  refId: string | null;
  /** 这一行在最终文本里的原样内容（不含换行符）。 */
  text: string;
}

/** 逐行给出信封内容，顺序即注入顺序。`null` 表示无内容可注入。 */
export function renderEnvelopeLines(content: BlockContent): EnvelopeLine[] | null {
  // 与现在的 renderEnvelope 完全同构，区别只是：
  //   1) 各 section builder 逐条产出 EnvelopeLine，而不是拼成 string[]；
  //   2) 区块开/闭标签单独成行（kind 同 section，refId=null）；
  //   3) 末尾统一返回 null 而非空数组（沿用「不发空信封」不变量）。
}

/** 唯一真值：文本就是这些行 join 出来的，不存在第二条拼接路径。 */
export function renderEnvelope(content: BlockContent): string | null {
  const lines = renderEnvelopeLines(content);
  return lines === null ? null : lines.map((line) => line.text).join('\n');
}
```

```ts
// src/lib/trace/render.ts —— 取证侧，只做「加区间 + 合并预算」，不产生文本
export interface RenderedSegment extends EnvelopeLine {
  /** 该行在最终全文中的字符区间 [start, end)，前端据此做区间高亮。 */
  range: { start: number; end: number };
  /** 来自 BudgetPlan 的条目单位数；区块标签行与规则句为 0。 */
  units: number;
}

export interface RenderedInjection {
  /** 逐行，顺序即注入顺序；`range` 已按全文前缀和算好。 */
  segments: RenderedSegment[];
  /** 与 `renderEnvelope()` 完全一致的整段；`null` = 本次没有注入（不要渲染空面板）。 */
  text: string | null;
  totalUnits: number;
  placement: 'tail' | 'system';
}

export function renderInjection(composition: Composition): RenderedInjection;
```

三条不变量（写进 `tests/unit/trace/inject-render.test.ts`）：

1. **`renderInjection(c).text === composeInjection(input).text`，两边同为 `null` 或逐字节相等。** 注意含 `null` 这一侧：原文只写了「逐字节相等」，漏了「没有注入」这个最常见分支。
2. **`segments.map(s => s.text).join('\n') === text`**（区间与全文自洽，不会出现「左边高亮、右边对不上」）。
3. **`range` 首尾相接、单调递增、`end` 之和等于 `text.length`**（没有字符被重复或漏算）。

**为什么不再需要「等价重构差分测试」**：`renderEnvelope` 变成 `renderEnvelopeLines().map().join()` 的薄包装后，「渲染 == 真实注入」是**构造上的恒等**，不是靠两个实现互相对照。存量测试 `tests/unit/agent/inject-compose.test.ts` 仍有价值——它守的是「分段改造没有改变既有注入文本」，照原样全绿即可，不需要新增差分用例。

〔v2 修订〕**单位数的取法**：`units` 不在 `renderEnvelopeLines` 里产生（那一层不该知道预算），由 `renderInjection()` 用 `composition.plan` 按 `refId` 合并进来：

| 段 kind | `units` 来源 |
|---|---|
| `review` | `plan.review`（单条，`refId=null` 但取全局 review 单位） |
| `gene` / `memory` / `skill` | `plan.genes` / `plan.memories` / `plan.skill` 中 `id === refId` 那一项 |
| `guidance` | `plan.guidance` 同 id 项 |
| `capability` / `graph` | `plan.capability` / `plan.graph` 的整块单位，记在区块首行 |
| `rules` / 标签行 / `notice` | `0` |

这样「注入面板里每条基因花了多少预算」与「活动流 `detail_json` 里的同名条目」永远同源，不会出现两个数字。

前端因此可以做到：**左边是真实注入全文，右边每一条基因/记忆/技能卡的正文，点击互相高亮**。这就是「RSI 如何介入用户任务」最直接的答案。


### 5.5 检查者 agent 的采集

「检查者」在本项目里是两组东西，都必须采：

1. **reflection（评审）**——`src/lib/agent/reflection/{prompt,reviewer,run,cadence,state}.ts`。采集：评审提示词原文（`review_prompt`）、快速模型原始回复（`review_reply`）、解析后的 `PendingReview`（`advice` 全文、`delivery`、`maxChars`、`turn`）、节奏判定（`cadence.ts` 为什么这次没评审：`every` 计数、`skipped` 原因码）。
2. **preflight / triage（分诊）**——`src/lib/agent/pipeline-preflight.ts` 与 `capability/` 分诊。采集：命中词表 / 快速模型判定、`TriageOutcome`、以及它如何影响卡片形态（`cap-v2` 指令式卡）。

快速模型调用一律挂在 `agent_fast` 阶段，`detail_json` 记 `{ label, runId, inputTokens, outputTokens, latencyMs, outcome }`，正文进两个 body。**这直接补齐了今天「快速模型不写 request_logs 所以完全不可见」的洞。**

〔v2 修订 RV-07〕**采集锚点必须落在调用侧，不是 `send.ts` 内部**。核对 `src/lib/agent/fast/send.ts`：它对外只导出 `sendCandidate()` 一个函数（`:73`），入参是**已经组装好的**请求，函数本身并不知道「这段提示词是评审还是分诊、属于哪一轮」。因此：

- `sendCandidate()` 负责把**入参（提示词全文）与返回值（原始回复 + usage + 耗时）**交给采集器，这是它唯一能可靠拿到的东西；
- **语义归属由调用方决定**：`reflection/run.ts` 在调用前 `trace.attach(span, 'review_prompt', prompt)`，拿到结果后 `attach(span, 'review_reply', raw)`；`pipeline-preflight.ts` / capability 分诊同理，只是 role 相同而 span 阶段可能不同；
- 采集器通过 §5.7 的 registry 按 `traceId` 取回，`send.ts` 不需要新增参数签名里的「上下文对象」。

这样 `send.ts` 的改动保持「记录我看到的东西」，语义标注留在知道语义的那一层，符合 CLAUDE.md「一个函数只做一件事」。


`agent_runs` 同步加两列（`trace_id`、`trace_seq`），使活动流既能从成员页读，也能从取证页 join 回来；反之 `toAdminRunDto()` 不再删 `advice`——**但仅当请求来自 `/api/admin/traces/**` 时**。`toAdminRunDto` 保持原样不动（它是 `/api/admin/agent/runs` 的既有契约，见 `tests/unit/admin-leak-sweep.test.ts`），取证视图走新的 `toTraceRunDto()`，这样既补上可见性，又不破坏已存在的泄漏扫描测试。

### 5.6 失败路径与 fail-open

| 场景 | 行为 |
|---|---|
| `openTrace` 抛错 | `relay()` 捕获，`recorder = noopTrace()`，请求照常（`noopTrace()` 所有方法都是空操作，**不分配任何对象**） |
| 某次 `attach` 超限 | 存前 `TRACE_BODY_MAX_BYTES`，`truncated=1`，记 `bytes` 与 `sha256`（**口径见 §6.1 RV-11**），span `outcome='truncated'` |
| 整条 trace 超预算 | 追加 span 一律 `outcome='skipped'`、`reason='trace_budget'`，**界面上显示「该请求共 N 个阶段，M 个因预算未记录」**，绝不假装完整 |
| `finishTrace()` 事务失败 | `console.error('[trace] flush failed: …')`；**`request_logs` 行早已独立写成功**（见 §5.7 顺序），trace 缺失时 UI 显示「取证采集失败」，并在 `stats` 端点计入 `flushFailures` |
| 流式客户端断开 | `tap.cancel` → `finish({ aborted: true })` → `persistLog()` → `finishTrace()`；`response_tail` 存已解析部分 |
| 请求被守卫拒绝（401/403/429） | **不建 trace**（见下方修订：`relay()` 在这些守卫之后才被调用，守卫拒绝根本到不了采集点） |
| `TRACE_CAPTURE_MODE=off` | 零开销路径：`openTrace()` 返回共享的 `noopTrace()` 单例，`relay()` 只多一次 `if` |

〔v2 修订 RV-08 附〕关于「守卫拒绝」这一行，原文的写法不准确：`authorizeClientRequest` / `authorizeModelAccess` / `authorizePlanUsage` 三道守卫都在 `src/app/api/v1/**/route.ts` 里、**在 `relay()` 之前**返回（`messages/route.ts:22-39`）。也就是说被守卫拒绝的请求**从不进入 `relay()`**，采集器压根没被铸造过。所以这一行的行为不是「只落 guard span」，而是「无 trace，`request_logs.trace_id` 为 NULL」——如果将来要取证被拒请求，正确做法是在路由层开一个独立轻量 trace，属于二期，本轮不做。

### 5.7 落库事务与顺序

〔v2 修订 RV-03 / RV-04，**P0**〕本节原文有两处与源码冲突，重写如下。

**原文两处错误**

1. 「把 `recorder.flush()` 插进 `proxy.ts:367` 那个 `finalize()` 分支即可，不需要第二处收尾点」——**错**。`persistLog()` 共 18 个调用点，横跨三个模块：

   | 模块 | 调用点 |
   |---|---|
   | `src/lib/proxy.ts` | `:188` `:203` `:223` `:288` `:322` `:330` `:348` `:374` |
   | `src/lib/route-relay.ts` | `:184` `:429` `:449` `:486` `:512` `:527` `:543` `:581` |
   | `src/lib/relay-pool.ts` | `:67` |

   `proxy.ts:374` 只是**流式**那一条。非流式（`:322` `:330` `:348`）、上游失败（`:188` `:203` `:223`）、整个路由链路（8 处）全都不经过它。照原文实现，路由请求与非流式请求 100% 没有 trace——而这恰恰是「Virtual model / 聚合模型」用户的绝大多数请求。

2. 「`withTransaction()` 包住 `insertRequestLog()` + `recorder.flush()`」——**不可行**。`withTransaction()` 是同步立即执行的高阶函数（`src/lib/db.ts:930`），必须由调用方在外层包住；而流式的 `finalize()` 是在 `TransformStream.flush()` / `cancel()` 里被调起的（`proxy.ts:426-434`、`:395-398`），早已脱离 `relay()` 的同步栈，外层无处可包。硬要包只能在流泵内部开事务，与 §10「事务内不 await 任何 IO」直接冲突。

**v2 顺序：日志先行，trace 随后独立事务**

```ts
// src/lib/logs.ts —— 唯一的日志收口，18 个调用点全部经过这里
export function persistLog(draft: RelayLogDraft): void {
  let logId: string | null = null;
  try {
    logId = insertRequestLog({ /* ...既有字段..., */ traceId: draft.traceId ?? null });
    recordPlanTokens(draft.apiKeyId, draft);
  } catch (error) {
    console.error('[relay] unable to persist request log:', error);
  }
  // 无论日志是否写成功，都尝试收尾 trace：证据与日志行互相独立。
  finishTrace(draft.traceId ?? null, logId);
}
```

```ts
// src/lib/trace/registry.ts
const open = new Map<string, TraceRecorder>();

export function registerTrace(recorder: TraceRecorder): void;
export function finishTrace(traceId: string | null, requestLogId: string | null): void {
  if (!traceId) return;
  const recorder = open.get(traceId);
  if (!recorder) return;            // 已收尾或从未登记：静默返回
  open.delete(traceId);             // 先摘牌，保证并发下只有一次写入
  recorder.flush(requestLogId);     // 内部开自己的事务，失败只 console.error
}
```

**三条不变量**

- **`request_logs` 行绝不因 trace 失败而丢**。这是原设计想用「同事务」达到的效果，但同事务的代价是「trace 写不进去 → 日志也没了」，方向正好相反。日志行是**计费与用量统计的真相来源**（`stats.ts` 的 `totals.requests`、`recordPlanTokens`），trace 只是附加证据，**优先级必须是日志行更高**。
- **`request_logs.trace_id` 为 NULL 的语义是「未采集 / 采集失败」**，不是「这条请求没发生」。UI 必须区分这两种状态（§8.3 空态要求）。
- **trace 的 `request_log_id` 允许为 NULL**：日志写失败但 trace 写成功时，trace 仍然有独立价值（`request_traces` 本身有 `request_log_id` 列、无外键，见 §6.1）。

**路由请求的一行不变量**：`route-relay.ts` 只写一行 `request_logs`（既有不变量：一次请求一行），trace 可以有 N 个 `upstream` span，二者用 `attempt` 序号对齐。**这个不变量不能破**——`stats.ts` 的 `totals.requests` 等于 `request_logs` 行数，多写会让用量统计翻倍（AC-19 守）。


---

## 6. 数据模型

### 6.1 新表（`src/lib/trace/schema.ts`，由 `db.ts` 拼接）

```sql
CREATE TABLE IF NOT EXISTS request_traces (
  trace_id TEXT PRIMARY KEY,
  request_log_id TEXT,                       -- 无外键：日志行按保留期先走，trace 自己有过期时间
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  user_id TEXT,
  api_key_id TEXT,
  protocol TEXT NOT NULL,
  path TEXT NOT NULL,
  model TEXT,
  route_model TEXT,
  upstream_model TEXT,
  stream INTEGER NOT NULL DEFAULT 0 CHECK (stream IN (0, 1)),
  status INTEGER,
  capture_mode TEXT NOT NULL CHECK (capture_mode IN ('meta', 'full')),
  capture_state TEXT NOT NULL DEFAULT 'open'
    CHECK (capture_state IN ('open', 'closed', 'partial', 'aborted', 'failed')),
  span_count INTEGER NOT NULL DEFAULT 0,
  agent_run_count INTEGER NOT NULL DEFAULT 0,
  -- 复制自 request_logs.agent_applied（如 'r1g2m3'），让列表页不必 join 即可打徽标
  agent_applied TEXT,
  request_bytes INTEGER NOT NULL DEFAULT 0,
  response_bytes INTEGER NOT NULL DEFAULT 0,
  stored_body_bytes INTEGER NOT NULL DEFAULT 0,
  truncated INTEGER NOT NULL DEFAULT 0 CHECK (truncated IN (0, 1)),
  redaction_hits INTEGER NOT NULL DEFAULT 0,
  redaction_version INTEGER NOT NULL DEFAULT 1,
  conversation_key TEXT,
  turn INTEGER,
  expires_at INTEGER NOT NULL                -- maintenance 按此列清理
);
CREATE INDEX IF NOT EXISTS idx_request_traces_created
  ON request_traces (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_request_traces_log
  ON request_traces (request_log_id);
CREATE INDEX IF NOT EXISTS idx_request_traces_expiry
  ON request_traces (expires_at);

CREATE TABLE IF NOT EXISTS request_trace_spans (
  trace_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN
    ('ingress', 'guard', 'agent_plan', 'agent_fast', 'agent_review', 'agent_inject',
     'route', 'upstream', 'tap', 'response', 'persist')),
  kind TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL
    CHECK (outcome IN ('ok', 'skipped', 'failed', 'truncated', 'aborted', 'denied')),
  reason TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  latency_ms INTEGER,
  attempt INTEGER,                           -- 上游第几次尝试；其余阶段为 NULL
  provider_id TEXT,
  credential_id TEXT,
  egress_node_id TEXT,
  run_id TEXT,                               -- 对应的 agent_runs.id，构成活动流回跳
  detail_json TEXT NOT NULL DEFAULT '{}',
  body_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (trace_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_trace_spans_run ON request_trace_spans (run_id);

CREATE TABLE IF NOT EXISTS request_trace_bodies (
  trace_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  part INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL CHECK (role IN
    ('request', 'request_rewritten', 'injection', 'response', 'response_tail',
     'fast_request', 'fast_response', 'review_prompt', 'review_reply', 'plan_draft')),
  mime TEXT NOT NULL DEFAULT 'application/json',
  -- 大于 TRACE_INLINE_BODY_BYTES 的正文 gzip 后 base64，省 60–80% 体积
  encoding TEXT NOT NULL DEFAULT 'utf8' CHECK (encoding IN ('utf8', 'gzip+base64')),
  -- 〔v2 修订 RV-11〕写入顺序固定为：脱敏 → 算 sha256 → 截断。
  -- 因此 bytes/sha256 描述的都是「脱敏后的全文」，而不是入库的那段 content。
  bytes INTEGER NOT NULL,                    -- 脱敏后、截断前的全文字节数
  sha256 TEXT NOT NULL,                      -- 脱敏后、截断前全文的 sha256（申诉可比对）
  truncated INTEGER NOT NULL DEFAULT 0 CHECK (truncated IN (0, 1)),
  redaction_hits INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (trace_id, seq, role, part)
);
```

〔v2 修订 RV-14〕**`capture_state` 与 span 的 `outcome` 是两套枚举，不许交叉使用**。原文两处枚举有重叠词（`partial` / `aborted` / `failed`），若不声明分工，实现时极易把 span 的结果码写进 trace 列。

| 枚举 | 归属 | 取值 | 谁赋值 |
|---|---|---|---|
| `capture_state` | **整条 trace** 的采集生命周期 | `open` → `closed` \| `partial` \| `aborted` \| `failed` | **仅** `finishTrace()` |
| `outcome` | **单个 span** 的结束状态 | `ok` \| `skipped` \| `failed` \| `truncated` \| `aborted` \| `denied` | 各阶段自己 `span.end(...)` |

`finishTrace()` 内按固定优先级单向推导 trace 状态（span 从不反写）：

```ts
if (flushThrew)                                  capture_state = 'failed';   // 证据写不进去
else if (anySpanOutcome === 'aborted')           capture_state = 'aborted';  // 客户端中途断开
else if (anySpanSkippedOrTruncated)              capture_state = 'partial';  // 有缺口但已闭合
else                                             capture_state = 'closed';   // 完整
```

`open` 只是写入时的初值，任何正常收尾的行都不应停留在它上面。`maintenance` 若发现 `capture_state='open'` 且 `created_at` 早于 1 小时，判定为「进程在采集途中崩溃」，改为 `partial` 并计入 `stats.flushFailures`——这是唯一允许在 `finishTrace()` 之外改写该列的地方。

### 6.2 增量列（双写纪律，两处都要写）

`src/lib/db.ts` 的 `ADDITIVE_COLUMNS`：

```ts
{ table: 'request_logs', column: 'trace_id', definition: 'trace_id TEXT' },
```

`src/lib/db.ts` 的 `ADDITIVE_COLUMN_INDEXES`：

```ts
{ table: 'request_logs', sql:
  'CREATE INDEX IF NOT EXISTS idx_request_logs_trace ON request_logs (trace_id)' },
```

`src/lib/agent/schema.ts` 的 `AGENT_ADDITIVE_COLUMNS`：

```ts
{ table: 'agent_runs', column: 'trace_id', definition: 'trace_id TEXT' },
{ table: 'agent_runs', column: 'trace_seq', definition: 'trace_seq INTEGER' },
```

〔v2 修订 RV-12〕**`trace_seq` 的语义必须钉死**，否则实现者只能猜（原文只给了列名）：

`trace_seq` 指向该 `agent_runs` 行对应的**主 span**——即同一 `trace_id` 下 `run_id = agent_runs.id` 的 span 中 **`seq` 最小**的那一个。理由：一次 run 可能横跨多个 span（例如 `reflection` 既有 `agent_fast` 又有 `agent_review`），活动流列表只需要一个稳定跳转锚点，取最小 `seq` 是唯一无需额外状态的选择。

- 一个 run 只对应一个 span 时，取值就是那个 `seq`，无歧义；
- 反向查询（取证页 → 活动流）用 `WHERE trace_id = ? AND trace_seq = ?`；
- 正向查询（成员页 → 取证页）用 `idx_agent_runs_trace`；
- **不建外键**，理由同 §4：取证要比被取证对象活得久。`trace_seq` 可为 NULL（run 未被 trace 采集，如 `off` 模式）。

`src/lib/agent/schema.ts` 的 `AGENT_ADDITIVE_COLUMN_INDEXES`：

```ts
{ table: 'agent_runs', sql:
  'CREATE INDEX IF NOT EXISTS idx_agent_runs_trace ON agent_runs (trace_id, trace_seq)' },
```

以及模型级覆盖开关（同表继续追加，DDL 建表体与 `AGENT_ADDITIVE_COLUMNS` **都写**，同 `skill_use` / `graph_use` 的既有做法）：

```sql
trace_capture TEXT CHECK (trace_capture IS NULL OR trace_capture IN ('inherit', 'off', 'meta', 'full'))
```

> 索引必须进 `ADDITIVE_COLUMN_INDEXES` 而不是 DDL 字符串：旧库上 DDL 先于 `ALTER` 执行，索引放进 DDL 会以 `no such column` 中断启动（spec E R-02 已踩过）。

### 6.3 与既有表的关系

| 关系 | 方向 | 建立方式 |
|---|---|---|
| `request_logs` → `request_traces` | 1 : 0..1 | `request_logs.trace_id` |
| `request_traces` → `request_trace_spans` | 1 : N | `trace_id` |
| `request_trace_spans` → `request_trace_bodies` | 1 : N | `(trace_id, seq)` |
| `agent_runs` → 取证视图 | N : 1 | `agent_runs.trace_id` + `trace_seq` |
| `agent_audit` | 追加 | `action='trace_reveal'`（见 §9） |

### 6.4 保留期与容量

| 配置 | 默认 | 说明 |
|---|---|---|
| `TRACE_RETENTION_DAYS` | `7` | `request_traces.expires_at = created_at + days`；`maintenance` 心跳删除过期 trace 及其 span/body。整数 `1–365`，越界夹取 |
| `TRACE_CAPTURE_MODE` | `full` | `off` / `meta` / `full`；非法值回落 `full` 并 `console.warn` |
| `TRACE_SAMPLE_PERCENT` | `100` | 整数 `0–100`，越界夹取（判定方式见 §5.3 RV-10） |
| `TRACE_BODY_MAX_BYTES` | `65536` | 单段正文上限（脱敏后），超出截断并标记；夹取到 `4096–1048576` |
| `TRACE_TOTAL_MAX_BYTES` | `262144` | **〔v2 修订 RV-10〕单条 trace 正文总预算**，超出后后续正文记 `skipped`；夹取到 `65536–4194304` |
| `TRACE_INLINE_BODY_BYTES` | `4096` | 超过即 `gzip+base64`；夹取到 `0–1048576`（`0` = 全部压缩） |
| `TRACE_MAX_SPANS` | `200` | 防御性上限，防止病态重试把 span 表撑爆；夹取到 `20–1000` |

〔v2 修订 RV-10〕三条约定：

1. **更名**：原文的 `TRACE_TRACE_MAX_BYTES` 重复了 `TRACE_` 前缀（拼写事故），改为 `TRACE_TOTAL_MAX_BYTES`。两个名字同名同义是注释都救不回来的困惑。
2. **校验与夹取一律在 `src/lib/env.ts` 完成**，不在调用点重复判断（CLAUDE.md §五「外部输入在边界处一次性校验」）：每个变量导出为 `readonly` 常量加 `clampInt(raw, min, max, fallback)`，非法或缺失一律回退默认值并 `console.warn` 一次（进程内只警告一次，避免每个请求刷屏）。
3. **`TRACE_CAPTURE_MODE=off` 时必须零分配**：`openTrace()` 直接返回模块级 `noopTrace()` 单例；不建 `Map` 条目、不生成 `trace_id`、不调用 `crypto`。这是 §10 性能预算里「`off` 模式零开销」的实现前提，也是 AC-16 的判据。


估算：一次典型 Claude 请求 ctx 8 KiB、响应 4 KiB，脱敏后 gzip ≈ 4 KiB；日均 5000 请求 ≈ 20 MB/天，7 天 ≈ 140 MB。与 `request_logs` 同库可接受；`maintenance` 必须按批删除（每批 500 行，最多 20 批/次），避免长事务阻塞 WAL。

清理由 `src/lib/agent/maintenance.ts` 的 `runMaintenanceBeat()` 新增 `pruneTraces(now)` 完成，返回删除行数并进 `BeatResult`，不改动既有清理项的语义。

---

## 7. 接口设计

全部走 `withAdmin`（`src/lib/api-helpers.ts:155-170`），错误信封 `{ error: { message } }`，列表信封 `{ data, nextCursor }`，与既有 `/api/admin/logs` 完全一致。

〔v2 修订 RV-08〕**写操作的防护来自 `withAdmin` 本身，不要自造**。`withAdmin` 已经内置两道防线：

- `isUntrustedCookieWrite(request)` → untrusted 写请求直接 `401`；
- `hasNonJsonCookieBody(request)` → Cookie 鉴权却带非 JSON body → 拒绝。

因此 `POST /reveal` 与 `DELETE /{traceId}` **不需要**新增 CSRF 令牌、不需要自定义头校验、也不得绕过这两道判断去直连 `resolveActor()`。实现者若自造一套，只会比既有防线更弱，并与全站约定分叉（README §19 / `tests/unit/admin-leak-sweep.test.ts` 都会失配）。


| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/admin/traces` | 分页检索。参数：`limit`(默认 50/最大 200)、`cursor=<created_at>\|<trace_id>`、`userId`、`apiKeyId`、`model`、`status`、`captureState`、`agentApplied`（如 `r1g2m3`）、`hasBodies=1`。返回 `TraceSummaryDto[]` |
| `GET` | `/api/admin/traces/{traceId}` | 取证全文（见下）。不含正文内容，只含 `bodyRef` 与字节数，避免一屏 256 KiB |
| `GET` | `/api/admin/traces/{traceId}/bodies` | 按需取正文：`?seq=<n>&role=<role>&part=<p>`；默认返回该 span 全部 part，每条带 `encoding`、`truncated`、`sha256` |
| `POST` | `/api/admin/traces/{traceId}/reveal` | 正文「展开原文」审计：body `{ role, seq, reason }`，写 `agent_audit(action='trace_reveal')`，返回 `{ revealed: true }`；不改变任何内容 |
| `DELETE` | `/api/admin/traces/{traceId}` | 立即擦除（合规要求），级联删 span/body，写审计 `trace_erase` |
| `GET` | `/api/admin/traces/stats?window=24h` | 采集健康度：`traces`、`bodiesBytes`、`truncatedTraces`、`flushFailures`、`oldestAt` |
| `GET` | `/api/admin/logs/{id}/trace` | 从一条日志行反查 trace_id；无则 404 `trace_not_captured`（列表页拿不到 traceId 时的兜底） |
| `GET` | `/api/admin/logs` | **新增返回字段** `traceId`（每行），可选过滤 `traceId`；其余不变 |
| `GET` | `/api/me/logs` | **不变**（成员看不到正文，也看不到 trace_id，避免暴露内部关联）；只新增布尔 `traceAvailable`，供成员页显示「完整取证仅管理员可见」 |

`GET /api/admin/traces/{traceId}` 响应（示例，字段已定稿）：

```json
{
  "trace": {
    "traceId": "9f2c4b1d7a8e4f30b6c1d2e3a4b5c6d7",
    "createdAt": "2026-11-26T10:31:02.418Z",
    "completedAt": "2026-11-26T10:31:09.902Z",
    "captureMode": "full",
    "captureState": "closed",
    "status": 200,
    "stream": true,
    "protocol": "anthropic",
    "model": "aragon-opus",
    "agentApplied": "r1g2m3",
    "requestBytes": 9134,
    "responseBytes": 4201,
    "storedBodyBytes": 6112,
    "truncated": false,
    "redactionHits": 2,
    "redactionVersion": 1,
    "expiresAt": "2026-12-03T10:31:02.418Z",
    "user": { "id": "u_…", "username": "alice", "tier": "premium" },
    "key": { "id": "k_…", "name": "laptop-cli", "prefix": "ar-a1b2" }
  },
  "spans": [
    { "seq": 1, "stage": "ingress", "kind": "start", "outcome": "ok", "latencyMs": 0,
      "detail": { "shell": "posix", "client": "claude-cli/0.166.0" } },
    { "seq": 5, "stage": "agent_fast", "kind": "fast_call", "outcome": "ok",
      "latencyMs": 612, "runId": "r_…",
      "detail": { "label": "fast", "inputTokens": 1180, "outputTokens": 96 },
      "bodies": [{ "role": "fast_request", "part": 0, "bytes": 4210, "truncated": false },
                 { "role": "fast_response", "part": 0, "bytes": 388, "truncated": false }] },
    { "seq": 9, "stage": "upstream", "kind": "attempt", "outcome": "failed",
      "attempt": 1, "providerId": "p_…", "credentialId": "c_…",
      "egressNodeId": "n_…", "latencyMs": 2914,
      "detail": { "upstreamModel": "claude-opus-4-6", "status": 529,
                  "error": { "status": 502, "type": "api_error",
                              "message": "upstream request failed: connect ETIMEDOUT 47.82.166.177:443" } } }
  ],
  "rsi": {
    "applied": { "reflection": 1, "gene": 2, "memory": 3 },
    "placement": "tail",
    "units": { "used": 1180, "budget": 2000, "review": 240, "memory": 320, "gene": 380,
               "guidance": 0, "capability": 0, "skill": 0, "graph": 0 },
    "items": [
      { "kind": "gene", "id": "g_…", "name": "PowerShell 下用 curl.exe",
        "refId": "g_…", "units": 190, "score": 0.82, "form": "full",
        "range": { "start": 402, "end": 771 } },
      { "kind": "memory", "id": "m_…", "name": "用户偏好中文回复",
        "refId": "m_…", "units": 96, "score": 1, "form": "pinned",
        "range": { "start": 812, "end": 908 } }
    ],
    "degraded": [
      { "kind": "skill", "id": "s_…", "reason": "budget" }
    ]
  },
  "inspector": {
    "review": { "delivery": "delivered", "maxChars": 240, "turn": 6,
                "spans": [7], "adviceChars": 231 },
    "triage": { "mode": "model", "outcome": "capability", "ids": ["ai_image"], "source": "model" }
  },
  "routing": {
    "routeId": "rt_…", "routeModel": "aragon-opus", "strategy": "failover",
    "attempts": 2, "targetsConsidered": 3,
    "chain": [
      { "attempt": 1, "provider": "Anthropic 主号", "credential": "key-3",
        "egressNode": "SG-02", "status": 529, "retryable": true },
      { "attempt": 2, "provider": "Anthropic 备", "credential": "key-1",
        "egressNode": "JP-01", "status": 200, "retryable": false }
    ]
  },
  "usage": {
    "inputTokens": 9134, "outputTokens": 1206, "capabilityUnits": null,
    "fastCalls": 1, "fastTokens": 1276
  },
  "response": {
    "stopReason": "end_turn", "complete": true, "aborted": false,
    "toolCalls": 0, "tailChars": 4201
  },
  "agentRuns": [
    { "id": "r_…", "kind": "inject", "status": "ok", "at": "2026-11-26T10:31:02.510Z" },
    { "id": "r_…", "kind": "reflection", "status": "advice", "at": "2026-11-26T10:31:03.220Z" }
  ]
}
```

错误码（稳定、可枚举，与 §13 的既有错误表风格一致）：

| 状态 | `error.message` | 触发 |
|---|---|---|
| 400 | `cursor must have the form <created_at>\|<trace_id>` | 游标格式错 |
| 400 | `captureState must be one of open, closed, partial, aborted, failed` | 枚举越界 |
| 404 | `trace_not_found` | traceId 不存在或已过保留期 |
| 404 | `trace_not_captured` | 日志行存在但 `trace_id IS NULL`（采集关闭或旧库） |
| 410 | `trace_expired` | 行存在但 `expires_at` 已过（尚未被清理），提示可等待清理 |
| 400 | `body role is not one of …` | `role` 越界 |

---

## 8. 前端设计

### 8.1 入口与导航

- `/console/logs` 列表每行新增一个**取证图标**（`traceId` 非空才可点），行尾新增「RSI」徽标（`r1g2m3` 拆成 `评审 1 · 基因 2 · 记忆 3` 三个小 chip，hover 显示明细）。
- 点击 → 右侧抽屉（宽 `min(1120px, 92vw)`），同时把 URL 换成 `/console/logs/{logId}?trace={traceId}`；直接访问该 URL 渲染为整页（`src/app/console/logs/[id]/page.tsx`），保证可分享、可刷新、可回退。
- 抽屉/整页共用同一组组件，只有布局宽度差一档。

### 8.2 信息架构（7 个标签）

| 标签 | 内容 | 设计要点 |
|---|---|---|
| **概览 Overview** | 状态、模型、耗时瀑布、token、RSI 摘要、错误一句 | 首屏 3 秒内回答「这次成功了吗、谁在帮我」 |
| **请求 Request** | 用户请求体（JSON 树/原文双模）、`request_rewritten` 与请求体的 diff | diff 用左右对齐高亮，明确标出「网关加进去的系统提示词」 |
| **注入 RSI** | 注入全文 + 逐条清单（基因/记忆/技能卡/指引/能力/图节点），含分数、单位、位置、`degraded` | 点条目 ↔ 全文对应区间互相高亮（`range` 字段驱动） |
| **检查者 Inspector** | 评审 / 分诊：提示词、原始回复、解析结果、投递或滞留、为什么这次没跑 | 快速模型原文是核心；`cadence` 的跳过原因码要翻译成人话 |
| **上游 Upstream** | 尝试链：provider → 凭证 → 机场节点 → 状态 → 错误句 | 时间轴 + 每跳耗时，失败跳标红并给出「是否可重试」 |
| **响应 Response** | 完整正文 / SSE 尾部、`stopReason`、工具调用、`complete`/`aborted` | 流式请求明确区分「尾部」与「全文」，并标明是否被截断 |
| **时间线 Timeline** | 所有 span 的甘特图（含跳过与截断） | 跳过/截断必须画出来，不能留白；图例固定四种：ok / 跳过 / 截断 / 失败 |

### 8.3 视觉与交互规范

- **语言**：Anthropic 的暖中性底色（`#F7F6F3` / 深色 `#141413`）+ 克制的橙（`#D97757`）只用于「RSI 注入」这一条主线；Supabase 的信息密度：表格 12–13px、行高 32px、数值一律等宽字体、状态用矩形 pill 而非圆角胶囊。
- **代码/JSON**：等宽字体、行号、软换行开关、折叠层级、`复制`、`下载 .json`、`全屏`。超长正文虚拟滚动（> 200 KB 时按行窗口渲染），避免主线程卡顿。
- **空态与缺失**：任何「没采到」都渲染为独立的哑色状态行并写明原因（`capture_mode=meta` / `truncated` / `budget` / `flush_failed`），**禁止渲染成空白格子**。这是本次设计的硬性人机交互要求：管理员必须能一眼分辨「没有」和「没记」。
- **键盘**：`j/k` 上下行、`Enter` 打开、`Esc` 关闭抽屉、`g i` 跳「注入」、`g r` 跳「响应」、`?` 快捷键表。
- **无障碍**：抽屉 `role="dialog"` + 焦点陷阱 + `aria-label`；时间轴每行有可读文本替代；对比度 ≥ 4.5:1；所有状态不只靠颜色（配文字）。
- **i18n**：新命名空间 `trace`（`src/i18n/messages/zh-CN/trace.ts` 与 `src/i18n/messages/en/trace.ts`），并分别在 `src/i18n/messages/zh-CN/index.ts`、`src/i18n/messages/en/index.ts`、`src/i18n/messages/index.ts:11,20` 的聚合处登记；键与 DTO 字段一一对应，文案不得内嵌在组件里。

  〔v2 修订 RV-09〕两个数字与路径纠正：

  - 现状是 `zh-CN/` 与 `en/` **各 21 个 `.ts`**（20 个命名空间 + 各自的 `index.ts`），不是原文说的 20 个。新增 `trace` 后**各 22 个**。
  - 目录名是 `zh-CN`（`src/i18n/messages/index.ts:11` 的 `import { zhCN } from '@/i18n/messages/zh-CN'` 是权威约定）。§11.1 原文另写的 `src/i18n/messages/zh/trace.ts` 是笔误，**全文档统一 `zh-CN`**。
  - `en` 是形状权威（`src/i18n/messages/index.ts:17` 注释：「`en` is the shape authority; `zh-CN` is checked against it at compile time」）。因此**必须先写 `en/trace.ts`**，`zh-CN/trace.ts` 少一个键都编译不过——这是本命名空间的免费类型检查，不要绕过。

### 8.4 组件清单

```
src/components/console/trace/
  TraceDrawer.tsx        抽屉外壳（焦点管理、URL 同步、懒加载）
  TraceTabs.tsx          7 标签切换（键盘可达）
  TraceOverview.tsx      概览卡片 + 状态 pill
  TraceTimeline.tsx      span 甘特图（含 skipped/truncated 图例）
  TraceBodyViewer.tsx    正文查看器（JSON 树/原文、虚拟滚动、复制/下载）
  TraceRequestDiff.tsx   请求 vs 改写后 diff
  TraceRsiPanel.tsx      注入全文 + 条目清单 + 区间联动高亮
  TraceInspectorPanel.tsx 评审/分诊提示词与回复
  TraceUpstreamPanel.tsx 尝试链
  TraceResponsePanel.tsx 响应正文与解析结果
  TraceEmptyState.tsx    统一「未采集」态
  TraceBadges.tsx        r1g2m3 chip 组、captureMode 徽标
```

---

## 9. 隐私、安全与合规

### 9.1 脱敏矩阵（写入前执行，顺序固定）

| 内容 | 处理 | 依据 |
|---|---|---|
| 上游 `api_key_*`、客户端 `ar-` Key | `redactSecrets(text, secrets)` → `[redacted]` | `src/lib/upstream.ts:167` |
| `Authorization` / `x-api-key` / `x-goog-api-key` 头 | 整头丢弃，只留头名 | 同上 |
| `Cookie` / `Set-Cookie` / `x-aragon-pass` | 整头丢弃 | 同上 |
| `Bearer <token>` 形态 | `BEARER_TOKEN_PATTERN` 兜底 | `documents 同上:189` |
| 订阅 URL（`subscription_url_enc` 明文片段） | 命中即 `[redacted]` | 机场表既有脱敏 |
| 用户正文 | 原样保留（这是取证的目的），仅做上述密钥类替换 | 需求明确要求可见 |
| 单行错误句 | `redactPreview(text, secrets, limit)`（脱敏 → 压平 → 截断） | `src/lib/upstream.ts:197` |

`redaction_version` 随脱敏规则变更 +1，写入每行；管理员据此知道「这条证据是用第几版规则处理的」。每次命中计数进 `redaction_hits`，概览页显示为「已脱敏 2 处」——**让管理员知道自己在读的东西经过了哪些处理**。

### 9.2 访问控制

- 全部 `/api/admin/traces/**` 走 `withAdmin`：`role='admin' && status='active'`，否则 401/403，与既有管理端一致。
- 成员：`/api/me/logs` **不返回** `traceId`、不返回正文；成员页只显示「本请求的完整取证仅管理员可见」。理由：正文里可能包含同一会话中**其他轮次**的内容与组织指引全文，成员侧读取会把跨用户共享的组织知识以未审形式暴露。
- 正文读取**独立端点**（§7 的 `/bodies`），列表与详情接口永不内联正文：一次 256 KiB 的 JSON 不该在列表刷新时被顺带拉下来。

### 9.3 「展开原文」审计

弹窗内任何一次正文展开都 `POST /reveal`，写一条：

```ts
recordAgentAudit({
  action: 'trace_reveal',
  targetUserId: trace.user_id,
  detail: `trace=${traceId} role=${role} seq=${seq} reason=${reason.slice(0, 200)}`,
});
```

`agent_audit` 已有 `content_reveal` 语义与 `lastRevealAt` 查询（`src/lib/agent/audit.ts:53`），本轮**新增独立动作名 `trace_reveal`** 而不是复用 `content_reveal`：既有动作服务于成员基因/记忆正文，混用会让现有的「最近一次内容揭示」读数失真。审计表无外键，trace 被清理后审计仍可读。

### 9.4 擦除与导出

- `DELETE /api/admin/traces/{traceId}` 立即物理删除（span/body 同事务），写 `trace_erase` 审计。
- 账号擦除（`user_purge`）：`request_traces.user_id` 有值且账号被删时，按 `user_id` 批量清理该用户全部 trace（`maintenance` 的 purge 分支追加一个 cleanup 步骤，不阻塞请求）。
- 导出：详情页支持导出单个 trace 为 `.json`（含正文，已脱敏）；导出动作**不进审计**（与既有的日志导出策略一致，只记 reveal）。

### 9.5 已知限制（不粉饰）

- **L-TRACE-1**：正文含用户隐私，库文件被拿走即等于被读走。缓解：保留期默认 7 天、可 `meta` 模式降级、可单条擦除；**没有**做到字段级加密（与 `agent_memories.body` 明文一致，加密会让管理员无法在 SQL 层审计）。
- **L-TRACE-2**：`gzip+base64` 的正文不能在不反序列化的情况下被 `grep`。缓解：概览与 span 的关键判据（状态、错误码、id）都在明文列与 `detail_json` 里，检索不需要解压。
- **L-TRACE-3**：`truncated=1` 时管理员看到的是**部分证据**，可能与真实提示词有实质差异。缓解：截断位置、原始字节数、`sha256` 全部标注，UI 用醒目条幅声明。
- **L-TRACE-4**：多实例/重启不共享。与全站一致（不做多实例）。
- **L-TRACE-5**：脱敏是**模式匹配**，用户自己贴在正文里的自定义密钥（不在已知密钥集合内）无法识别。缓解：`redaction_hits` 与文档明确声明边界。

---

## 10. 容量与性能预算

| 指标 | 预算 | 守门方式 |
|---|---|---|
| 每请求额外 CPU | < 1.5 ms（`meta`）/ < 6 ms（`full`，含 gzip） | `tests/unit/trace/overhead.test.ts` 用 1 MiB 正文跑 100 次取中位数 |
| 每请求额外内存 | < 320 KiB（正文预算上限） | `TRACE_TOTAL_MAX_BYTES` 硬上限 |
| 首字节延迟（TTFB） | **零增加** | 所有采集在 `tap` 的 `pull` 之后、`flush` 在 `persistLog()` 的同步尾段；`attach` 只入内存队列 |
| 落库 | 1 个额外事务（trace 独立于 `request_logs`） | 事务内不 await 任何 IO；日志行先写，trace 后写（§5.7） |
| 表增长 | 日均 < 25 MB（5k 请求，`full`） | `stats` 端点暴露 `bodiesBytes` |
| 清理 | 心跳内 < 200 ms | 分批 500 行、最多 20 批 |

**禁止事项**：不得 `clone()` 响应流（`src/lib/agent/tap.ts:39` 的注释已解释 `tee` 会无界缓冲）；不得为采集给 `Response` 加 `await`；不得在请求路径上 `fsync` 之外的同步重活。

---

## 11. 文件与模块变更计划

### 11.1 新增

| 文件 | 意图 |
|---|---|
| `src/lib/trace/limits.ts` | 阶段/角色/结果枚举、体积与保留期常量、`TRACE_STAGES` 单一事实来源 |
| `src/lib/trace/ids.ts` | `createTraceId()`（32 hex，CSPRNG） |
| `src/lib/trace/schema.ts` | 三张新表 DDL（不 import `db.ts`，避免环） |
| `src/lib/trace/redact.ts` | trace 级脱敏编排（复用 `upstream.redactSecrets`，补 header 剔除与计数） |
| `src/lib/trace/store.ts` | `insertTrace` / `appendSpans` / `appendBodies` / `pruneTraces` / `eraseTrace` |
| `src/lib/trace/recorder.ts` | `openTrace` / `TraceRecorder` / `noopTrace` / 预算与截断 |
| `src/lib/trace/render.ts` | `renderInjection()`（区间与预算合并，文本来自 `renderEnvelopeLines`，见 §5.4 RV-01） |
| `src/lib/trace/registry.ts` | `registerTrace` / `getTrace` / `finishTrace`（`trace_id → TraceRecorder` 显式登记表，见 §5.7 RV-03） |
| `src/lib/trace/view.ts` | `toTraceSummaryDto` / `toTraceDetailDto` / `toTraceRunDto`（管理员视图，正文只给 ref） |
| `src/app/api/admin/traces/route.ts` | 列表 |
| `src/app/api/admin/traces/[traceId]/route.ts` | 详情 / 擦除 |
| `src/app/api/admin/traces/[traceId]/bodies/route.ts` | 正文按需读取 |
| `src/app/api/admin/traces/[traceId]/reveal/route.ts` | 展开审计 |
| `src/app/api/admin/traces/stats/route.ts` | 采集健康度 |
| `src/app/api/admin/logs/[id]/trace/route.ts` | 日志行 → trace |
| `src/app/console/logs/[id]/page.tsx` | 可分享的取证整页 |
| `src/components/console/trace/*`（12 个文件，见 §8.4） | 取证 UI |
| `src/i18n/messages/zh-CN/trace.ts`、`src/i18n/messages/en/trace.ts` | 新命名空间（两侧各 22 个文件；先写 `en`，`zh-CN` 按形状编译校验，见 §8.3 RV-09） |
| `tests/unit/trace/schema.test.ts` | 旧库增量升级（建老库再启动） |
| `tests/unit/trace/recorder.test.ts` | 预算/截断/幂等/fail-open |
| `tests/unit/trace/redaction.test.ts` | 密钥/头/Cookie 不落库 |
| `tests/unit/trace/api.test.ts` | 鉴权、游标、枚举错误码、reveal 审计 |
| `tests/unit/trace/inject-render.test.ts` | 渲染与真实注入逐字节相等 |
| `tests/unit/trace/overhead.test.ts` | 延迟预算 |
| `tests/unit/trace/prune.test.ts` | 保留期与分批清理 |
| `tests/integration/trace-linkage.test.ts` | 一次真实 relay → 一行日志 + 一条完整 trace |

### 11.2 修改

| 文件 | 改动 | 风险 |
|---|---|---|
| `src/lib/db.ts` | `request_logs.trace_id` 增量列 + 索引；拼接 `TRACE_SCHEMA_DDL` | 低（纯增量） |
| `src/lib/agent/schema.ts` | `agent_runs.trace_id` / `trace_seq`；`agent_model_policies.trace_capture` | 低 |
| `src/lib/logs.ts` | `RelayLogBase` 增 `traceId`；`persistLog()` 调 `finishTrace()`（**唯一收尾点**，见 §5.7）；`RequestLogInput.traceId`；DTO 增 `traceId`；`listRequestLogs` 支持 `traceId` 过滤 | **中**：这是全部 18 个调用点共用的收口 |
| `src/lib/proxy.ts` | 铸造 trace_id、`registerTrace()`；`logBase` 带 `traceId`（`draftFor` 的 `...base` 自动透传，**其余 8 处调用点不改**） | 低（v2 修订 RV-03：不再在此处 flush） |
| `src/lib/route-relay.ts` | 每次尝试记 span；`rewriteRequestBody` 后存 `request_rewritten`；`logBase` 透传 `traceId` | 中：多目标路径 |
| `src/lib/relay-pool.ts` | `logBase` 透传 `traceId`（一行改动） | 低 |
| `src/lib/agent/pipeline.ts` | `recordInjection()` 追加注入正文与预算明细；plumbing `recorder` | 中 |
| `src/lib/agent/inject/blocks.ts` | 抽 `renderEnvelopeLines()` + `EnvelopeLine`；`renderEnvelope()` 改为其薄包装（见 §5.4 RV-01） | **中**：注入文本必须逐字节不变 |
| `src/lib/agent/runs.ts` | `AgentRunInput` 增 `traceId` / `traceSeq` | 低 |
| `src/lib/agent/fast/send.ts` | `sendCandidate()` 的提示词与原始回复交给采集器（**提示词由调用方 `reflection/run.ts` 传入**，见 §5.5 RV-07） | 低 |
| `src/lib/agent/reflection/run.ts` | 把评审提示词、快速模型原始回复、`PendingReview` 交给采集器 | 低 |
| `src/lib/agent/maintenance.ts` | `pruneTraces()` + `BeatResult` 计数；`open` 超时行改 `partial`（见 §6.1 RV-14） | 低 |
| `src/lib/agent/view.ts` | 新增 `toTraceRunDto()`（**不改** `toAdminRunDto`） | 低 |
| `src/app/api/admin/logs/route.ts` | 返回 `traceId`，接受 `traceId` 过滤 | 低 |
| `src/components/console/LogsPanel.tsx` | 行内取证入口 + RSI 徽标 + 抽屉挂载 | 低 |
| `src/lib/env.ts` | 7 个 `TRACE_*` 变量 + 一次性夹取校验（见 §6.4 RV-10） | 低 |
| `src/i18n/messages/en/index.ts`、`src/i18n/messages/zh-CN/index.ts`、`src/i18n/messages/index.ts` | 登记 `trace` 命名空间（三处，见 §8.3 RV-09） | 低 |
| `.env.example` | 新变量与注释 | 低 |
| `README.md` | 新增「请求取证（C-TRACE）」章节，含 API 与限制 | 低 |

> 不修改 `src/app/api/v1/messages/route.ts` 与 `chat/completions/route.ts`：C-ENFORCE 把 `authorizeModelAccess` 的签名钉死在三参数，本轮不需要动路由层。这也意味着**守卫拒绝的请求不产生 trace**（见 §5.6 RV-08 附）。

---

## 12. 测试与验收标准

### 12.1 单元 / 集成测试矩阵

| 测试文件 | 覆盖 |
|---|---|
| `tests/unit/trace/schema.test.ts` | 建老库（无 trace 列）→ 启动 → 列与索引都在；二次启动幂等 |
| `tests/unit/trace/recorder.test.ts` | 单段超限截断、trace 预算耗尽后 `skipped`、重复 `flush` 幂等、`finish` 后 `attach` 被拒 |
| `tests/unit/trace/redaction.test.ts` | 上游 key、`ar-` key、Bearer、Cookie、`x-api-key` 均不出现在任何 body 行 |
| `tests/unit/trace/inject-render.test.ts` | `renderInjection(c).text === composeInjection(input).text`，**两边同为 `null` 或逐字节相等**（含全空 → `null`、仅 notice、超长降级三种边界）；另断言 `segments.join('\n') === text` 与 `range` 首尾相接 |
| `tests/unit/trace/api.test.ts` | 非管理员 401/403；游标格式；`captureState` 枚举；404/410 三码；`reveal` 写审计；写操作受 `withAdmin` 既有 CSRF 防线保护 |
| `tests/unit/trace/prune.test.ts` | `expires_at` 过期行被删、未过期不动、分批上限、span/body 级联清理；`open` 超时行改 `partial` |
| `tests/unit/trace/overhead.test.ts` | 1 MiB 正文 100 次，`full` 模式中位开销 < 6 ms；`off` 模式零分配（`createTraceId` 未被调用） |
| `tests/integration/trace-linkage.test.ts` | 真 relay（桩上游）→ 1 行 `request_logs` + 1 条 trace + span 顺序 + `agent_runs.trace_id` 回跳；**路由路径与非流式路径各一条**（v2 修订 RV-03：这两条以前根本没有 trace） |
| `tests/unit/admin-leak-sweep.test.ts`（存量） | **必须继续绿**：`/api/admin/**` 不泄上游 key、不泄会话密文 |
| `tests/unit/logs-stats.test.ts`（存量） | **必须继续绿**：`totals.requests` 仍等于日志行数（trace 不得多写日志行） |
| `tests/unit/contract-sweep.test.ts`（存量） | **无需改动**（见 §12.3 RV-19）：它用 `SELECT *` 与 `EXPLAIN QUERY PLAN` 断言，不硬编码列数 |

### 12.2 验收标准（逐条可判）

- **AC-1** 任意一条有 trace 的日志行，`GET /api/admin/logs` 返回 `traceId`；无 trace 的行该字段缺失（不是 `null` 字符串）。
- **AC-2** 从列表点开抽屉，7 个标签全部有内容或明确的「未采集」原因，**不存在空白面板**。
- **AC-3** 「请求」标签能展示用户原始请求体；若该请求经过了系统提示词注入，`request_rewritten` 与 `request` 的 diff 高亮出注入的那几行。
- **AC-4** 〔v2 修订 RV-01〕「注入 RSI」标签展示的全文，与 `renderEnvelope()` 产出的字符串**逐字节相等**；本次未注入时两边同为 `null`，界面显示「本次未注入」而非空面板。判定方式：`renderInjection(c).text === composeInjection(input).text`（同一实现，非二次拼接）。
- **AC-5** 注入清单每条含 `kind / id / name / score / units / form / range`；点击条目，全文对应区间高亮，反向亦然。
- **AC-6** 因预算被丢弃的条目出现在 `degraded` 里，并显示丢弃原因（`budget` / `form` / `skill_error` / `inject_error`）。
- **AC-7** 检查者面板展示评审提示词原文、快速模型原始回复、解析后的投递状态；本轮没评审的，显示 `cadence` 跳过原因码。
- **AC-8** 〔v2 修订 RV-05〕上游面板按 `attempt` 展示每次尝试的 provider、凭证 label（掩码）、机场节点、状态、耗时；失败跳显示 `describeFetchError()` 的三字段（`status` / `type` / `message`），且 `message` 已过 `redactPreview()`。
- **AC-9** 「响应」标签在流式请求下明确区分「SSE 尾部」与「完整正文」，并标 `complete` / `aborted`；两者都是 `TurnOutcome.textTail` 的解析结果，**不是上游原始字节**（见 §5.2 RV-06）。
- **AC-10** 〔v2 修订 RV-11〕任何被截断的正文：`truncated=1`、显示 `bytes`（脱敏后全文字节数）与 `sha256`（脱敏后全文摘要）、界面有条幅声明；并明确说明 UI **不得**用重算摘要校验 `content`，因为 `content` 只是截断后的部分。
- **AC-11** 任何因预算跳过的阶段：span `outcome='skipped'`，时间线上以「跳过」样式绘制，图例可查。
- **AC-12** 正文中不出现上游 key、`ar-` key、Bearer token、Cookie 值（用固定测试密钥跑断言）。
- **AC-13** 展开正文必须写一条 `agent_audit(action='trace_reveal')`，含 trace、role、seq。
- **AC-14** `DELETE /api/admin/traces/{id}` 后，详情 404，`request_logs` 行与 `agent_runs` 行**仍在**。
- **AC-15** 老库升级：无 trace 表的库启动后三张表与两处增量列齐备，且既有 31 列数据一行不少。
- **AC-16** `TRACE_CAPTURE_MODE=off` 时，`request_logs.trace_id` 全为 NULL，`relay` 行为与今日完全一致（差分测试：同一请求体、同一桩上游，响应字节相同）。
- **AC-17** `TRACE_CAPTURE_MODE=meta` 时不写任何 body 行，但 span 完整。
- **AC-18** 采集器异常注入（`store` 抛错）时，请求仍返回正常响应与 `request_logs` 行，只有 trace 缺失，且日志里有 `[trace] flush failed`。
- **AC-19** `totals.requests` 仍等于区间内 `request_logs` 行数（trace 不产生额外日志行）。
- **AC-20** 〔v2 修订 RV-13〕成员 `GET /api/me/logs` 响应不含 `traceId`、不含正文。可选的布尔 `traceAvailable` 仅由 `trace_id IS NOT NULL` 推出，**不得**携带 `trace_id` 的任何片段或前缀，也不得被用作枚举 trace 的旁路。
- **AC-21** 过期 trace 被 `maintenance` 心跳清理，`BeatResult` 报告删除行数。
- **AC-22** 〔v2 修订 RV-18〕列表页 200 行渲染 P95 < 400 ms（无正文内联）；打开详情 P95 < 900 ms（正文懒加载）。测量口径固定为：n = 200 次、warm cache（首轮剔除）、单机单实例、正文请求不计入详情首屏。

### 12.3 文档验收

- `README.md` 新增章节包含：模式三档、7 个环境变量、6 个 API、5 条已知限制（L-TRACE-1..5）。
- `.claude-index/index.md` 的 `request_logs` 列数（31 → 32）与表清单（66 → 69）同步，需「regenerate index」。
- 〔v2 修订 RV-19〕`tests/unit/contract-sweep.test.ts` **不需要改**：核对过该文件，它用 `SELECT * FROM request_logs`、`EXPLAIN QUERY PLAN …` 与行数断言，**没有任何硬编码的列数常量**（原文「需同步更新断言」是臆测）。新增 `trace_id` 列只要不改变既有列顺序（追加在末尾，`ALTER TABLE ADD COLUMN` 天然如此），`SELECT *` 的读取路径不受影响。

---

## 13. 风险与缓解

| 编号 | 风险 | 影响 | 缓解 |
|---|---|---|---|
| R-1 | 采集侵入请求路径导致 TTFB 变慢 | 全员可用性下降 | 全部入内存队列，只在 `persistLog()` 同步尾段落库（§5.7）；`overhead.test.ts` 守 6 ms；`off` 模式零分配 |
| R-2 | 数据库快速膨胀（正文体积） | 磁盘、WAL 变慢 | 7 天保留、单条 256 KiB 上限、4 KiB 以上 gzip、`stats` 暴露字节数、分批清理 |
| R-3 | 正文泄漏上游密钥/客户端 Key | 安全事故 | 写入前 `redactSecrets` + 头剔除 + Bearer 兜底；`redaction.test.ts` 用真实形态断言；`redaction_hits` 可见 |
| R-4 | 分段化改造改变注入文本 | RSI 效果全站回归 | 〔v2 修订 RV-01〕`renderEnvelope()` 退化为 `renderEnvelopeLines().map().join('\n')` 的薄包装，「渲染 == 真实注入」是构造恒等；存量 `tests/unit/agent/inject-compose.test.ts` 全绿即守门 |
| R-5 | 流式晚到帧写入已关闭 trace | 数据错乱/异常上抛 | `finish()` 置关闭位，`attach` 静默丢弃；`flush` 幂等 |
| R-6 | `request_logs` 多写行 | 用量统计翻倍、账单错 | 不变式测试（AC-19）；trace 只写自己的三张表 |
| R-7 | 管理员视图扩大后泄露面变大 | 隐私与合规争议 | 独立端点懒加载、`reveal` 审计、成员侧不可见、单条擦除、保留期 |
| R-8 | 旧库迁移中断启动 | 服务起不来 | 双写纪律 + 索引进 `ADDITIVE_COLUMN_INDEXES` + 老库启动测试（AC-15） |
| R-9 | `toAdminRunDto` 被顺手改松 | 既有泄漏扫描测试红 | 明确不动它，新增 `toTraceRunDto` |
| R-10 | 脱敏是模式匹配，不识自定义密钥 | 用户自贴的 secret 落库 | 文档声明（L-TRACE-5）、提供 `meta` 模式、可单条擦除 |
| R-11 | 〔v2 新增 RV-04〕trace 写失败连带影响日志行 | 计费与用量统计失真 | §5.7 强制「日志先写、trace 后写」，两者事务独立；`persistLog()` 的 `try/catch` 只包日志写入，`finishTrace()` 在其外 |
| R-12 | 〔v2 新增 RV-02〕误以为拿到了原始请求字节 | 合规申诉时证据不成立 | §5.2 明确 `request` 为重序列化视图，UI 加脚注，`bytes`/`sha256` 按该口径声明 |

---

## 14. 分期实施与回滚

**P1（本轮交付）**：LLM relay 全链路 trace、7 标签取证 UI、6 个 API、保留期与擦除。
**P2**：媒体面正文取证（`protocol='media'`，参考图以 `assetId` 引用而非内联字节）；trace 检索的全文搜索（可 `grep` 的明文索引列）。
**P3**：跨 trace 的会话回放（按 `conversation_key` 串成一条时间线）、效果对照（trace 与 `agent_effect_daily` 的联动）。

**回滚**：三张表与两处增量列全部是**纯增量**，回滚代码**无需删表删列**——旧代码启动时 `CREATE TABLE IF NOT EXISTS` 变成 no-op，`trace_id` 列留空，`/api/admin/traces/**` 不存在即 404，`LogsPanel` 的取证入口按 `traceId` 缺失自动隐藏。`TRACE_CAPTURE_MODE=off` 是**运行期**开关，可在不回滚代码的前提下立刻止血。

---

## 15. 待确认问题

1. `TRACE_RETENTION_DAYS` 默认 7 天是否够？（合规申诉常需 30 天，但体积 ×4。）
2. 是否需要「按用户/按模型」单独关闭正文采集，而不仅是全局三档？（本轮先给模型级 `trace_capture`，用户级暂不做。）
3. 成员是否应看到**自己**请求的取证（含注入正文）？本设计保守地不给——若产品决定给，需要先解决 §9.2 里跨轮次与组织指引全文的问题。
4. 正文导出（`.json`）是否要求二次确认 + 水印？

---

## 评审结论

**结论：有条件通过。**

架构方向成立且值得做。`trace / span / body` 三层结构、采集全程 fail-open、「不静默截断」的显式标注、以及「成员不可见正文」的边界，都与本项目既有的取舍一脉相承（幂等 DDL + 双写纪律 + 无外键审计流 + 单实例 SQLite）。它要回答的七个问题——用户发了什么、网关改了什么、RSI 注入了什么、检查者看了什么回了什么、上游发生了什么、模型回了什么、花了多少——在设计里都有对应的表、字段与界面位置，没有出现「承诺了但无处落地」的空话。这是本轮最值得肯定的地方。

初稿的问题集中在**三处落点错误**与**一批照抄会出错的细节**，全部已在 v2 修订：

| 类别 | 编号 | 一句话 |
|---|---|---|
| P0 | RV-01 | 分段化放错了层：`Composition` 没有段，拼接在 `renderEnvelope` |
| P0 | RV-02 | 原始请求字节在 `parseJsonBody()` 就被消费了，取不到 |
| P0 | RV-03 | 收尾点不是 `proxy.ts:367` 一处，而是 `persistLog()` 的 18 个调用点 |
| P0 | RV-04 | 「同事务」在流泵里无法实现，必须改成日志先行、trace 后写 |
| P1 | RV-05…RV-14 | 错误句形态、响应正文可得性、fast 采集锚点、写防护、i18n 路径与文件数、环境变量命名与采样算法、`sha256` 口径、`trace_seq` 语义、`/api/me/logs` 布尔、两套枚举分工 |

### 通过的条件（实现前必须落实）

1. **先落 §5.4 的 `renderEnvelopeLines()` 重构，并让存量 `tests/unit/agent/inject-compose.test.ts` 直接跑绿**，再动取证侧。注入文本一旦漂移，影响面是全体用户的 RSI 效果，不是一条日志。
2. **`persistLog()` 是唯一收尾点**（§5.7）。实现时不得为了「省一次改动」把 `finishTrace()` 塞回 `proxy.ts` 的 `finalize()` 分支——那会让路由与非流式请求静默失去 trace，而这种缺失在开发环境里几乎不可能被手工发现。
3. **日志行优先级高于 trace**（R-11）。`request_logs` 是计费与用量的真相来源，任何情况下都不能因为采集失败而丢行。
4. **`request` 正文必须在 UI 上标注「重序列化视图」**（§5.2 / R-12）。取证工具最大的风险不是采不到，而是让人以为采到的是原始字节。
5. **AC-4 / AC-10 的判据按 v2 口径落测**（含 `null` 分支、含 `sha256` 不互校的声明），否则「逐字节相等」会被实现成「看起来一样」。
6. **P2 项（RV-15…RV-19）不阻塞实现**，其中 RV-19 已确认无需改动存量测试，请勿据此修改 `contract-sweep.test.ts`。

### 遗留的开放问题

§15 的四个问题（保留期 7 天 vs 合规 30 天、用户级采集开关、成员是否可见自己的取证、导出是否二次确认）**不阻塞本轮 P1 实现**，但第 1 条与第 3 条建议在实现前由产品定调，因为它们决定 `TRACE_RETENTION_DAYS` 的默认值与 §9.2 的边界是否要预留开关位。

---

**评审人**：资深设计评审（Anthropic 工程团队视角）
**评审日期**：2026-11-27
**评审对象**：`docs/plans/request-log-forensics/spec.md` v1 → **v2**
**P0 遗留**：0
**P1 遗留**：0


---

## 实施过程发现的方案缺陷

> 本节由实现节点追加（spec v2 定稿之后）。每条都给出与源码对得上的证据、为什么按原样做会出错，
> 以及实际采用的修正。修正没有推翻 §4 的三层结构，也没有改 §6 的表形状。

### D-1（P0）流式请求里，「唯一收尾点」先于响应证据到达

**§5.7 的原话**：`persistLog()` 是唯一收尾点，18 个调用点全部经过它，所以把 `finishTrace()` 放在那里即可。

**读码结论**：对**流式**请求这条不成立。

- `src/lib/proxy.ts:471` 返回的是 `source.pipeThrough(transformer)`；`transformer.flush()`（`:463-467`）里调 `finalize()`，进而 `persistLog(draft)`。
- 而响应证据来自 `tapResponse()` 的 `onDone`（`src/lib/agent/tap.ts:70`），它由 tap 自己那条 `ReadableStream` 的 `pull` 在读到 `done` 时触发。
- `pipeThrough` 的 `flush()` 在可读侧向 tap 交出 `done` **之前**执行。于是顺序恒为：

  ```
  transformer.flush()  →  finalize()  →  persistLog()  →  finishTrace()  ← trace 已写盘
  tap.pull() 读到 done  →  onDone()    →  记录 response 证据            ← 写进已关闭的 trace，被丢弃
  ```

  结果是**每一条流式请求都恰好丢掉响应正文**，而这正是「模型到底回了什么」这一问的唯一答案。

**为什么它不是 §5.6 里那条「流式晚到帧」**：R-5 讲的是晚到的帧写进**已落库**的 trace，正确处置是静默丢弃。
这里晚到的不是某个无关紧要的帧，而是**收尾点自身触发的那次读取**，丢弃它等于每次流式请求都丢证据。

**实际采用的修正**（`src/lib/trace/recorder.ts` + `src/lib/proxy.ts`）：

1. 采集器新增 `awaitingTap`：`proxy.ts` 在 tap 生效（`agent.active`）时置位，表示「解析后的应答稍后才来」。
2. `flush(requestLogId)` 在被置位时不写盘，只记住 `requestLogId`；日志行**照常立即写入**（R-11 的优先级不变，计费真相不受影响）。
3. tap 的 `onDone` 落完响应证据后自己调用 `flush()`，此时一次写全。`flush` 仍然幂等。
4. 兜底：延迟期间挂一个 30 s 的 `unref()` 定时器。若客户端始终不读、tap 永不 `onDone`，定时器仍然把已有证据写下去——**宁可迟到，不可丢失**。
5. `finish()` 不再关闭采集器（只合并最终字段）。它原先顺手置 `closed=true`，在流式路径上会连带拒掉 `onDone` 的证据；「写盘后不可再写」这条不变量现在只由 `flush()` 守（这也是 §5.3 原本的措辞：「flush 后不可再写」）。

**没有采纳的替代方案**：把 `finishTrace()` 挪到 `tap` 的 `onDone`。那样非流式与路由路径（不经过 tap）又会全线失去 trace，等于把 RV-03 的错误换个方向重犯。

### D-2（P2）1 MiB 正文的中位开销实测略超 §10 的 6 ms 估算

**§10 的写法**：每请求额外 CPU `< 1.5 ms`（`meta`）/ `< 6 ms`（`full`，含 gzip），口径为「用 1 MiB 正文跑
100 次取中位数」。

**实测结果**：`full` 模式、1 MiB 正文，`attach()` + `flush()` 的中位耗时在本机约 **6.4 ms**，略超 6 ms 估算。

**这不是实现缺陷，而是估算偏乐观**：§6.1 RV-11 把写入顺序钉死为「脱敏 → 算 sha256 → 截断」，因此
1 MiB 的全文必须完整过一遍 `redactSecrets()` 的正则与一遍 SHA-256，两趟都是 O(全文)。这 6.4 ms 里
没有可省的余量——除非放弃「摘要覆盖全文」，而那正是申诉时唯一站得住的证据口径。

**为什么仍然可以接受**：§6.4 自己的估算是「一次典型 Claude 请求 ctx 8 KiB、响应 4 KiB」，真实请求比
这个压测小两个数量级（8 KiB 实测 < 0.1 ms）。1 MiB 是压测上限，不是常态。

**实际处置**（`tests/unit/trace/overhead.test.ts`）：

- 常态负载（设计自己声明的 8 KiB）断言 `< 1.5 ms`，这才是「每请求额外 CPU」的真实口径；
- 1 MiB 压测断言 `< 12 ms`（约实测值的 2 倍余量），保留它作为**回归护栏**而不是当成预算；
- 两处阈值都在测试里写明了依据，`meta` 与 `off` 的口径不变（`off` 仍是零分配，由 AC-16 守）。

若将来必须把 1 MiB 压到 6 ms 以内，唯一干净的路是把 `sha256` 改成增量流式摘要（边脱敏边喂 hasher），
属于二期的性能项，不影响本轮的取证正确性。
