# 服务商 API 凭证池（Provider Credential Pool）— 设计文档

> 状态：**v2**（Iteration 1/3；v1 为设计节点产出，v2 为评审节点修订，P0/P1 已并入正文；评审结论见文末）
> 目标读者：下游实现工程师、测试工程师、评审。要求读完即可逐文件落地，无需再做设计决策。
> 约定：文档用中文；代码标识符、API 字段、控制台 UI 文案沿用仓库现状（英文）。
> 代码规范以 `CLAUDE.md`「Clean Code Guidelines」为准：单文件 ≤ 1000 行、单函数 ≤ 60 行、形参 ≤ 5、嵌套 ≤ 4、行宽 ≤ 100。

---

## 评审记录

> 评审人：设计评审节点（Iteration 1/3）。方法：对照 `proxy.ts`、`upstream.ts`、`providers.ts`、`db.ts`、
> `model-routes/*`、`api-helpers.ts`、`crypto.ts`、`vitest` 配置与 `CLAUDE.md` 逐节核对，维度为
> 可行性 / 完整性 / 一致性 / 体量。严重度：**P0** 会造成密钥泄漏或数据损坏、必须修；**P1** 会造成
> 行为错误或实现返工、必须修；**P2** 改进项，已就地吸收或记录。
> 状态列：`已修` = 已在 v2 正文修订（括号内为落点章节）；`记录` = 不改设计，仅提醒实现者。

| # | 严重度 | 维度 | 问题 | 状态 |
|---|---|---|---|---|
| RV-1 | **P0** | 一致性/安全 | v1 §4.3 为嗅探 400/403/429 的响应体，读完后“用已读文本重建 `Response`”。`bufferErrorBody` 在超过 256 KiB 或读流失败时返回 `complete=false`，既有代码靠这个标志改走“合成错误体”，因为被截断的 body 可能把上游回显的 Key 切成两半、让脱敏失效。重建后的 `Response` 会丢掉该标志，下游把截断文本当完整文本转发给持有最低权限 `ar-` Key 的客户端，**可能泄漏上游 Key**（回归 `proxy.ts:779` 的既有保护） | 已修（§4.3、D-15） |
| RV-2 | P1 | 完整性 | D-6 的共享预算会让**靠前的目标吃光预算**：预算 8、`keyMaxAttempts` 10 时目标 A 的池可用掉全部 8 次，目标 B 一次都轮不到，路由故障转移名存实亡 | 已修（§4.5、D-6） |
| RV-3 | P1 | 完整性 | 冷却到期的 `invalid/exhausted` 凭证会回到“健康”队伍的头部。池里 100 把死 Key + 20 把活 Key、`keyMaxAttempts=3` 时，一个请求有大概率连试 3 把死 Key 后失败，活 Key 根本没被试到。大池是本需求的核心场景，必须分层 | 已修（§4.4、D-14） |
| RV-4 | P1 | 完整性 | 探测遇到 404/405/501（自定义服务商常无 `/v1/models`）v1 记成 `health=error` 并进入冷却，会把**完全健康**的 Key 打成 Error 并后移，批量检测一次就污染整个池；R-12 只当“已知限制”不够 | 已修（§4.6、§4.9、D-17、R-12） |
| RV-5 | P1 | 完整性 | 迁移：① `ENCRYPTION_KEY` 未配置（`ConfigurationError`）时 v1 仍写“已迁移”标记并落 `unreadable:` 指纹，之后配好密钥也不会再修复；② 标记只在事务外检查，`next build` 多 worker 或双进程同时冷启动会竞态 | 已修（§7.3） |
| RV-6 | P1 | 一致性 | D-12：池内 ≥2 把 Key 时 `PATCH /providers/:id {apiKey}` 返回 400，但 v1 UI 部分只改了“创建”表单；现有“编辑服务商”对话框仍带 API key 输入框，管理员会稳定撞 400 | 已修（§4.9、§5.3） |
| RV-7 | P1 | 可行性 | WP-0“纯搬移”未处理依赖：路由段用到 `ERROR_PREVIEW_LIMIT`（`proxy.ts:371`）、`RelayResult`/`RelayLogDraft`，直接搬出会让 `route-relay.ts` ↔ `proxy.ts` 循环依赖；`upstream.ts` 已 952 行无处可放 | 已修（§5.1、§10） |
| RV-8 | P2 | 完整性 | 并发突发时多个在途请求同时对同一把 Key 记失败，会把阶梯一次推到最高档 | 已修（§4.3） |
| RV-9 | P2 | 可行性 | 响应头超时不能用 `AbortSignal.timeout`（无法取消，会在响应头到达后误杀流式体）；需 `AbortController + setTimeout/clearTimeout` | 已修（§4.5） |
| RV-10 | P2 | 完整性 | 选定后凭证行被并发删除/禁用（`openCredential` 返回空）未定义 | 已修（§4.5） |
| RV-11 | P2 | 完整性 | `inFlightProbes` 是模块级变量，Next 多 bundle 下可能各自一份 | 已修（§4.6） |
| RV-12 | P2 | 完整性 | provider 无任何凭证时 provider 级 Test 的返回未定义 | 已修（§4.6、§6.2） |
| RV-13 | P2 | 完整性 | 导入默认标签序号“池大小+1”在删过 Key 后会重号 | 已修（§4.7） |
| RV-14 | P2 | 体验 | 逐个模式检测上千把 Key 要数小时，无预估提示；删除最后一把 Key 会让 provider 静默停服；日志里引用已删凭证无展示约定 | 已修（§4.6、§4.9） |
| RV-15 | P2 | 完整性 | 回滚口径：新建 provider 的 `api_key_enc=''`，回退旧版本后这些 provider 不可用；D-12 原地替换也不回写旧列 | 已修（D-1、R-13） |
| RV-16 | P2 | 体量 | `proxy.ts` 的 `relay()` 现有约 420 行已超 60 行阈值；`ProviderPublic.credentials` 若逐 provider 查询是 N+1 | 已修（§4.2、§4.8） |
| RV-17 | P2 | 一致性 | §10 末尾“提交信息遵循…”与仓库约定“仅在用户要求时提交”冲突；工作树含他人未提交改动（`console/api.ts` 已拆为 `console/api/`） | 已修（§10） |
| RV-18 | P2 | 体量 | 服务端批量检测端点与前端调度器重复；评估后保留（体积小、脚本价值明确），但标记为可选、不进入 UI 依赖 | 记录（§4.6） |
| RV-19 | P2 | 完整性 | 总耗时：每次尝试各自带 `RELAY_TIMEOUT_MS`，最坏 ≈ 7×60 s + 600 s；沿用既有语义，不新增全局 deadline，README 写明 | 记录（§4.5） |

其余核对通过的事实（无需改动）：`db.ts` 的 `migrate()` 确在 `cached` 建立前运行且 `withTransaction` 对 raw 句柄可嵌套（`db.ts:412-457,540`）；
表数量当前为 13、新增后 14 与 `tests/unit/db.test.ts` 断言方向一致；`parseJsonBody(request, limitBytes)` 已支持自定义上限，2 MiB 导入无需改基础设施；
`hmacSha256Hex` 已存在于 `crypto.ts`；根 `vitest.config.ts` 的 include 为 `tests/unit/**`，新增单测目录均落在其内；
唯一 `fetch` 约束（`console/api/transport.ts`）与 F10 的 `adminOnly` 前缀继承符合现有结构。

---

## 1. 概述（Overview）

AragonRouter 现在的「服务商（provider）」与「上游凭证」是 **1:1**：`providers.api_key_enc` 一列只放一把
Key，转发时 `pickProvider(protocol)` 取同协议下最早启用的那一个服务商，用它唯一的一把 Key 发请求。
一把 Key 被限流（429）、欠费（402）或被吊销（401）时，整个服务商就不可用；运维想“多买几个账号轮着用”
只能建一堆同名 provider，再靠模型路由去拼，既难管，也无法回答“这个服务商下到底哪把 Key 坏了”。

本次要把它升级为 **1:N 的 API 凭证池（API Key Pool）**：一个服务商（含自定义服务商，即任意
`baseUrl + protocol`）下可以挂几十到上千把凭证。管理员可以在控制台逐把查看、增删改查、启停、单个检测、
批量检测（排队逐个 / 并行同时，支持勾选与一键全选），并可以用 `.txt` 文件（一行一把 Key）批量导入。
外部请求打到某个模型时，网关在该服务商的池内**自动轮换**：当前 Key 因限流/欠费/失效/上游故障失败时，
在同一次客户端请求内立刻换下一把 Key 重试，客户端无感；失败的 Key 进入按原因分级的冷却，健康的 Key 优先，
冷却中的 Key 只会被排到队尾、不会被摘除（与现有「模型路由」冷却语义一致）。

设计原则：**向后兼容、失败可解释、密钥永不外泄**。老库启动时自动把每个服务商的单 Key 迁移为池内第一把
凭证（幂等、不丢数据）；`createProvider({apiKey})`、`/api/admin/providers/**` 既有字段与既有测试保持可用；
没有配置多把 Key 的部署，转发行为与引入池之前逐字节一致。UI 方面新增一个服务商详情页
`/console/providers/[id]`（凭证池工作台），遵循现有设计系统（`src/components/ui`），补齐复选框与进度条两个
基础组件。

非目标（本期明确不做，写入 README §13）：Key 明文回显/导出、按 Key 的用量配额与计费、跨 provider 的 Key
共享、流式响应中途的 Key 切换、多实例共享池状态、深度（真实聊天）探测。

---

## 2. 现状摘要（实现前必须知道的事实）

| # | 事实 | 位置 |
|---|------|------|
| F1 | `providers` 表：`id,name,protocol,base_url,api_key_enc(NOT NULL),enabled,created_at`；Key 用 AES-256-GCM（`seal/open`）入库 | `src/lib/db.ts:78`、`src/lib/providers.ts` |
| F2 | `RelayProvider = {id,name,protocol,baseUrl,apiKey}` 同时被转发、连通性测试、`/v1/models` 聚合、`/admin/models/sync` 使用 | `providers.ts:23`、`api/v1/models/route.ts`、`api/admin/models/sync/route.ts` |
| F3 | 普通转发 `relay()` 是一个约 420 行的函数，里面用 `provider.apiKey` 做 header 注入与错误体脱敏（约 10 处 `[upstreamApiKey]`） | `proxy.ts:574-998` |
| F4 | 路由转发 `relayThroughRoute` 对每个目标 `getRelayProvider → fetch → classifyUpstreamStatus`，非 429 的 4xx 为 `final` | `proxy.ts:205-338`、`upstream.ts:442` |
| F5 | `proxy.ts` 已 998 行，**逼近 1000 行上限**；`upstream.ts` 952 行。不允许在这两个文件里净增大量代码 | — |
| F6 | `db.ts` 的 `migrate(db)` 在 `getDb()` 缓存建立**之前**运行，迁移代码**不能**调用 `queryAll/execute/withTransaction`（会递归进入 `getDb`）；只能用传入的 raw `db` 句柄 | `db.ts:412` |
| F7 | 模型路由冷却阶梯 30s/2min/5min，“冷却只排序、不摘除”，一次成功清零 | `model-routes/state.ts` |
| F8 | 既有测试 `tests/unit/relay-routing/failover.test.ts` 断言：**单目标**路由上游回 401 时客户端拿到 401 且错误体已脱敏；非 429 的 400 不换目标 | 同左 |
| F9 | 控制台无 Checkbox / Progress / 下拉菜单组件；有 `Modal/ConfirmDialog/Table/Badge/Switch/Tabs/Select/Field/Input/EmptyState/LoadingBlock/Toast` | `src/components/ui/` |
| F10 | `NAV_ITEMS` 的 `/console/providers` `exact:false`，`isActivePath` 前缀匹配，所以 `/console/providers/[id]` 自动继承 `adminOnly` 与侧栏高亮，**无需改 nav.ts** | `nav.ts` |
| F11 | `tests/ui/**`、`tests/integration/**` 不在根 `vitest.config.ts` 的 include 里，需分别用各自的 config 跑 | README §13 |
| F12 | `tests/users-admin-ui/readme-contract.test.ts` 约束 README 章节标题，**不得重排现有章节编号** | — |

---

## 3. 关键决策（Decision Log）

| ID | 决策 | 理由 |
|----|------|------|
| D-1 | 新表 `provider_credentials` 为凭证的唯一真相；`providers.api_key_enc` 列保留（SQLite 难以 DROP NOT NULL 列），**新建 provider 写空串 `''`**，老行由一次性迁移复制 | 向后兼容；`api_key_enc` 对**迁移前就存在且未改 Key** 的旧行保持原样。回滚口径见 R-13：回滚后新建 provider 与已替换过 Key 的 provider 需在旧版控制台重新保存 Key |
| D-2 | 迁移用 `settings` 键 `provider_credentials_migrated_v1` 做**一次性标记**，而不是“没有凭证行就迁移” | 否则管理员删光某 provider 的凭证后重启，旧列会把已删的 Key“复活” |
| D-3 | 凭证按 `HMAC-SHA256(ENCRYPTION_KEY, 'credential:' + key)` 生成 `key_fingerprint`，`UNIQUE(provider_id, key_fingerprint)` | 导入去重不需要解密每一行，也不在库里留可离线爆破的裸 SHA-256 |
| D-4 | `key_hint`（脱敏串）在写入时算好并落库；列表接口**永不解密** | 列表在 `ENCRYPTION_KEY` 异常时仍可用；千把 Key 的列表无解密开销 |
| D-5 | 凭证级失败分类（见 §4.3）；**目标级**判定 = 凭证池耗尽后对“可归因于凭证”的失败（401/402/403/配额 429）升级为可重试，使路由能继续换下一个 target | 否则 A 服务商全部 Key 过期会把整条路由拖死，B 服务商明明可用。F8 的单目标用例不受影响（没有下一个目标，客户端仍拿到 401） |
| D-6 | 一次客户端请求的上游调用总数受 `AttemptBudget`（`RELAY_MAX_UPSTREAM_ATTEMPTS`，默认 8，1–32）约束，route 目标数与 provider 内换 Key 次数共享此预算；**每个目标开始前为其后尚未尝试的目标各预留 1 次**（`reserve`，见 §4.5），保证靠前目标不会吃光预算 | 防止 `maxAttempts(5) × keyMaxAttempts(10)` 的乘法放大，同时不破坏路由故障转移（RV-2） |
| D-7 | 换 Key **只发生在拿到响应头之前**；流式响应一旦开始透传，不再切换 | 已向客户端写出字节后无法透明重试 |
| D-8 | 批量检测的“排队逐个”与“并行同时”由**前端调度器**驱动，复用单凭证检测端点；服务端另给一个有上限的批量端点供脚本使用 | 1000 把 Key 逐个检测需要数十分钟，不能放在一个 HTTP 请求里；前端调度天然有进度、可取消 |
| D-9 | 探测仍是 `GET {baseUrl}/v1/models`（沿用 5s 预算），结果经与线上流量**同一套**分类与冷却记账 | 探测发现的失效 Key 立刻被转发路径避开；不新增第二套健康模型 |
| D-10 | 新增服务商详情页 `/console/providers/[id]` 承载池管理，不用弹窗 | 池可达上千行，需要整页宽度、筛选、多选、队列横幅 |
| D-11 | `RelayProvider` 去掉 `apiKey`，改名语义为 `PoolProvider`（保留 `RelayProvider` 类型别名，字段不含密钥）；密钥只在轮换引擎的 `send(apiKey)` 回调栈内出现 | 缩小明文密钥的传播面，脱敏列表由引擎统一返回 |
| D-12 | `PATCH /providers/:id` 的 `apiKey`：池内 0 把 → 新增；1 把 → 原地替换（保持旧语义）；≥2 把 → 400 并指引到凭证接口 | 兼容旧调用，同时消除“替换哪一把”的歧义 |
| D-13 | `.txt` 导入的解析与校验以**服务端为准**，前端仅做镜像预览；导入在单事务内完成，无效行跳过并报告行号，不回显行内容 | 防止客户端被绕过；避免密钥经错误消息泄漏 |
| D-14 | 选择顺序分三层：**正常层**（无冷却，且最近观测不是 `invalid/exhausted`）→ **观察层**（冷却已到期，但最近观测为 `invalid/exhausted`）→ **冷却层**（`cooldown_until > now`）。策略（轮转/随机/优先级）只作用于正常层；观察层按 `consecutive_failures` 升序、其后冷却层按到期时间升序追加在尾部 | 大池里已知失效的 Key 不能因为冷却到期就重新挤到队首、耗光 `keyMaxAttempts`（RV-3）；观察层 Key 只在正常层不够用时才被试到，那一次顺带完成复验，成功即清零；也可由管理员 Test 立即复验 |
| D-15 | 引擎嗅探错误体后重建 `Response` 时：**完整 → 以原始文本重建；不完整（超 256 KiB / 读流失败）→ 以空 body 重建**，下游既有的“空 body → 合成错误体”分支（`proxy.ts:779`）自然接管；`last_error` 与日志预览一律先经 `redactPreview(…, [本次尝试的 Key])` 再落库 | 保持“被截断的上游 body 永不转发”的既有安全不变量（RV-1） |
| D-16 | 探测与流量对“一次成功”的处理一致（清零计数/冷却/`health=ok`），对“一次失败”的**升级速度**加防抖：若记账时该 Key 已处于冷却且 `last_failure_at` 在 5 s 内，不再递增 `consecutive_failures`，只把 `cooldown_until` 取 `max(旧值, 新值)` | 并发突发里多个在途请求同时失败，不应一步升到最高档（RV-8） |
| D-17 | 探测得到“无法判定”（上游 404/405/501，即该服务商不提供 `/v1/models`）时**不改变 `health`、不进入冷却、不累计失败**，只更新 `last_status/last_error/last_checked_at/latency`；结果 `ok:false, inconclusive:true`，UI 显示中性的 `Inconclusive` 徽标，批量汇总单列一类 | 避免批量检测把健康 Key 全部污染成 Error（RV-4） |

---

## 4. 技术设计

### 4.1 总体架构

```
控制台 /console/providers ──(列表: 池摘要)──┐
控制台 /console/providers/[id] (ProviderPoolPanel)
   │  credentials.ts (HTTP, 唯一 fetch 在 transport.ts)
   ▼
/api/admin/providers/[id]/credentials/**   ← withAdmin
   │
   ▼
src/lib/provider-credentials/            (新, barrel + 分块; DAG: validation→repository→{crud,health,selection}→{probe,rotation})
   ├─ validation  规范化/限额/txt 逐行解析
   ├─ repository  行类型、DTO 映射、分页、摘要聚合
   ├─ crud        增改删/批量/导入/设为首选（事务）
   ├─ health      失败分类、冷却阶梯、记账（流量与探测共用）
   ├─ selection   策略排序（failover/round-robin/random）+ round-robin 游标
   ├─ probe       单凭证探测 + 有上限的批量探测 runner
   ├─ rotation    sendWithCredentialPool()  ←── 转发的唯一换 Key 引擎
   └─ legacy-migration  老库单 Key → 池内第一把（db.ts migrate 调用，raw 句柄）

客户端请求 → /api/v1/** → proxy.relay()
      ├─ 命中路由 → route-relay.ts (relayThroughRoute) ─┐   每个 target
      └─ 普通路径(同文件) ────────────────────────────────┤   → sendWithCredentialPool(provider, send)
                                                         ▼
                                    上游 fetch（逐把 Key，仅响应头前换 Key）
```

### 4.2 转发时序（普通路径，以 Anthropic 为例）

1. `authorizeClientRequest` / `authorizeModelAccess`（不变）。
2. `relay()`：`findRouteForBody` 未命中 → `pickPoolProvider(protocol)`：同协议、`enabled=1`、**且至少有 1 把 `enabled=1` 的凭证**的最早 provider（旧行为是不检查凭证；无凭证的 provider 被跳过，全部被跳过时仍回 `503 no enabled <protocol> provider is configured`）。
3. 构造 `AttemptBudget{remaining: getMaxUpstreamAttempts()}`，调用
   `sendWithCredentialPool({provider, budget, send, signal})`，其中
   `send = (apiKey) => fetchImpl(url, {headers: buildUpstreamHeaders(protocol, apiKey, request.headers, stream), body: payload, signal})`。
4. 引擎循环见 §4.5。返回 `PoolOutcome`：
   `{ response|null, served, credential{id,label}|null, attemptedKeys[], upstreamCalls, failure|null, targetRetryable }`。
5. `relay()` 余下代码（缓冲/流式/错误体脱敏/落日志）保持原样，仅把 `[upstreamApiKey]` 全部替换为 `outcome.attemptedKeys`（所有尝试过的 Key 都参与脱敏），日志草稿新增 `credentialId`、`credentialAttempts`。`relay()` 本就约 420 行、已超 60 行阈值：本次改动要求**净行数不增**——把“选 provider + 调引擎 + 构造 `PoolOutcome` 到日志草稿”的胶水收进同目录的小函数（放 `route-relay.ts` 旁的 `relay-pool.ts` 或引擎自身），不在 `relay()` 里堆新分支（RV-16）。
6. 路由路径：`attemptRouteTarget` 把原来的 `getRelayProvider + fetch` 换成同一个引擎调用；`RouteFailure.retryable = outcome.targetRetryable`（D-5）；`routeServedResult/routeFailedResult` 里的 `secrets` 改用 `attemptedKeys`；`AttemptBudget` 在目标循环之间共享，调用引擎时传 `reserve = targets.length - 当前下标 - 1`（RV-2）；预算为 0 时目标循环直接停止并返回最后一次失败。

### 4.3 凭证健康模型

`health`（最近一次观测结果）：`unknown | ok | rate_limited | invalid | exhausted | error`。
`availability`（读取时按当前时钟派生，不落库）：`disabled`（`enabled=0`）→ `cooling`（`cooldown_until > now`）→ `available`。

失败分类 `classifyCredentialFailure(status, bodyText, headers) → FailureClass`：

| 上游答案 | class | 是否换 Key | 计入凭证失败 | 冷却 |
|---|---|---|---|---|
| 2xx / 204·205·304 | `ok` | — | 成功：清零计数与冷却，`health=ok` | — |
| 401 | `invalid` | 是 | 是 | 梯度 **5 min → 30 min**（封顶） |
| 400 且 body 命中 `/api[ _-]?key.*(invalid\|not valid\|incorrect)\|invalid.*api[ _-]?key/i` | `invalid` | 是 | 是 | 同上 |
| 403 | `invalid`（B-1：可能是模型级权限，只降权不摘除，见风险 R-3） | 是 | 是 | 同上 |
| 402；或 429/403 且 body 命中 `/insufficient_quota\|billing\|credit balance\|quota (exceeded\|exhausted)\|exceeded your current quota/i` | `exhausted` | 是 | 是 | 梯度 **30 min → 2 h**（封顶） |
| 429（其他） | `rate_limited` | 是 | 是 | `Retry-After`（秒或 HTTP-date，夹到 1 s–10 min）；缺省走 **30s→2min→5min** |
| 408、5xx、网络错误、超时、`Response` 无法表达的状态 | `error` | 是 | 是 | 梯度 **30s→2min→5min** |
| 其他 4xx（400/404/413/422…） | `request` | **否，直接 final** | **否**（不惩罚 Key） | — |
| 客户端中断（`request.signal.aborted`） | `aborted` | 否 | 否 | — |

* body 嗅探只对 400/403/429 做，复用 `bufferErrorBody(body, redactReason)`（有界，上限 256 KiB）。嗅探后用已读文本**重建** `Response`（同 status/statusText/headers）交还给下游，下游错误体处理代码不变、不会二次读取已消费的流。**重建规则（D-15，P0）**：`complete=true` → 以原始文本重建（下游照旧用全部 `attemptedKeys` 脱敏）；`complete=false` → 以**空 body** 重建，使 `proxy.ts:779` 的“空 body → 合成 `upstream responded N`”分支生效，绝不转发被截断文本。其他状态码（401/402/5xx 等）不读 body：分类只看状态码，body 原样交给下游。
* 写入 `last_error` 的文本：嗅探到 body 时用 `redactPreview(text, [本次尝试的 apiKey], 300, 'upstream responded N')`，否则固定 `upstream responded N`；任何情况下不写原始 body。
* 冷却只**排序不摘除**（沿用 F7）：冷却中的 Key 排到候选尾部，在前序 Key 全部失败后仍可能被尝试（分层见 §4.4）。
* 手动探测与流量共用 `recordCredentialOutcome(id, outcome, source)`；`source='probe'` 不累加 `failure_count/success_count`（这两个是线上流量的生涯计数），但更新 `health/last_*`、`consecutive_failures` 与 `cooldown_until`。`inconclusive` 探测结果走独立分支，只写 `last_*`（D-17）。
* **突发防抖（D-16）**：记账失败时若该 Key 已在冷却且 `last_failure_at` 距今 < 5 s，不递增 `consecutive_failures`，`cooldown_until = max(旧, 新)`；其余情形按阶梯递增。成功仍立即清零。
* 管理员**手动启用**一把 Key 时不清冷却；提供“Reset health”动作（`PATCH {resetHealth:true}` 与批量 `reset-health`）把 `health=unknown`、计数与冷却清零。更换 `apiKey` 自动 reset。

### 4.4 选择策略（`selection.ts`）

`provider.key_strategy ∈ failover | round-robin | random`（默认 `round-robin`），`provider.key_max_attempts ∈ 1..10`（默认 3）。

```
selectCredentialOrder(providerId, now, rng) -> Stub[]      // Stub = {id, position, cooldownUntil}
  stubs = SELECT id, position, cooldown_until FROM provider_credentials
          WHERE provider_id=? AND enabled=1 ORDER BY position, id          // 不读 key_enc
  cooling   = stubs.filter(cooldownUntil > now) sorted by cooldownUntil asc         // 冷却层，最早到期的先试
  expired   = stubs.filter(cooldownUntil is null or <= now)
  suspect   = expired.filter(health in (invalid, exhausted)) sorted by consecutiveFailures asc, position  // 观察层（D-14）
  healthy   = expired minus suspect                                                 // 正常层（含 unknown/ok/rate_limited/error 已到期者）
  ordered healthy by strategy:
     failover     : position 升序
     round-robin  : 以 start = key_cursor mod healthy.length 轮转；然后 key_cursor += 1（每个客户端请求推进一次，而非每次尝试）
     random       : Fisher-Yates 洗牌（rng 可注入，测试用）
  return ordered ++ suspect ++ cooling
```

* `Stub` 因此多带一个 `health` 字段（仍只读 `id/position/cooldown_until/health/consecutive_failures`，不读 `key_enc`）。
* 为什么 `rate_limited/error` 到期后回正常层而 `invalid/exhausted` 不回：前两者通常是瞬时的，到期即应重新参与分摊；后两者是持久性状态（吊销/欠费），只有真实复验成功（流量或 Test）才应让它重回队首。观察层 Key 在一次成功后 `health=ok`，立即回到正常层。
* 轮转游标存 `providers.key_cursor`（additive 列），单进程内 `node:sqlite` 同步执行，读改写天然原子；`previewCredentialOrder` 为只读版本，不推进游标。正常层为空时不推进游标。
* 热路径只读上述列，选定后再按 id 取 `key_enc` 并解密，避免上千行密文每请求全读。
* 同一次请求内同一把 Key 不会被尝试两次。

### 4.5 轮换引擎（`rotation.ts`）伪码

```ts
export interface AttemptBudget { remaining: number }

export async function sendWithCredentialPool(input: {
  provider: PoolProvider;
  budget: AttemptBudget;
  /** 本目标之后还有几个目标要尝试（普通路径为 0）；引擎为它们各留 1 次预算（D-6） */
  reserve?: number;
  send: (apiKey: string, signal?: AbortSignal) => Promise<Response>;
  clientSignal?: AbortSignal;
  now?: () => number; rng?: () => number;
}): Promise<PoolOutcome> {
  const order = selectCredentialOrder(provider.id, now(), rng);       // 空 → failure{class:'no_credential'}
  // 本目标可用预算 = 剩余 - 预留，但至少 1 次（预算已为 0 时由调用方先行停止）
  const allowance = Math.max(1, budget.remaining - (reserve ?? 0));
  const limit = Math.min(provider.keyMaxAttempts, order.length, allowance);
  let tried = 0;
  for (let i = 0; i < order.length && tried < limit && budget.remaining > 0; i++) {
    const isLast = tried === limit - 1 || budget.remaining === 1;
    const secret = openCredential(order[i].id);                      // 解密失败 → recordOutcome(error,'decrypt_failed')，continue，不耗预算；
                                                                       // 行已被并发删除/禁用 → 返回 null，同样 continue，不耗预算、不计 tried
    tried += 1;
    attemptedKeys.push(secret.apiKey); budget.remaining -= 1; upstreamCalls += 1;
    let response;
    try { response = await sendWithHeaderTimeout(send, secret.apiKey, isLast ? null : HEADERS_TIMEOUT_MS, clientSignal) }
    catch (e) { if (clientSignal?.aborted) return aborted(...);        // 不记账
                class = 'error'; record; lastFailure = describeFetchError(e); continue; }
    verdict = await classify(response)                                  // 必要时嗅探并重建 response
    if (verdict.class === 'ok')      { recordSuccess; return served(response) }
    if (verdict.class === 'request') { return finalFailure(response) }  // 不惩罚 Key、不换 Key
    recordFailure(order[i].id, verdict);                                // 凭证级失败
    lastFailure = verdict; lastResponse = response;
    if (!isLast) await cancelUpstreamBody(response.body);               // 放弃本次答案
  }
  return exhausted(lastResponse, lastFailure)                           // targetRetryable = 见下
}
```

* `targetRetryable`：失败 class ∈ `{rate_limited, error}` → 与旧版 `classifyUpstreamStatus` 一致（可重试）；class ∈ `{invalid, exhausted}` → **升级为可重试**（D-5），因为“这个服务商此刻没有可用凭证”不是请求本身的错。`request` 恒为 `false`。
* 逐次尝试的“首字节超时”：非最后一次尝试额外叠加 `RELAY_ATTEMPT_HEADERS_TIMEOUT_MS`（默认 60 000，仅作用于“等响应头”）；最后一次尝试沿用整体 `RELAY_TIMEOUT_MS`。避免首把 Key 挂死 10 分钟才轮换。**实现约束（RV-9）**：必须用 `AbortController` + `setTimeout`，在 `fetch` resolve（响应头到达）后立刻 `clearTimeout`，再把它与 `buildSignal(request)` 用 `AbortSignal.any` 合并；**禁止**用 `AbortSignal.timeout(headersMs)`——它无法取消，会在响应头到达后把仍在传输的流式 body 误杀。区分“头部超时”与“客户端中断”：先查 `clientSignal.aborted`，否则按超时记 `error`。
* 总耗时不新增全局 deadline（沿用既有每次调用 `RELAY_TIMEOUT_MS` 语义，RV-19）；最坏耗时 ≈ (尝试数-1)×60 s + 600 s，README §9.3 写明。
* 客户端断连（`clientSignal.aborted`）→ 立即返回 `aborted`，不记账、不再换 Key。
* 日志：`credentialId` = 最终服务（或最后尝试）的凭证，`credentialAttempts` = 本请求发出的上游调用总数。

### 4.6 探测与批量检测

**单凭证探测** `probeCredential(id, {fetchImpl, now}) → CredentialProbeResult`
`{ ok, health, status|null, latencyMs, message, checkedAt }`；复用现有 `testProviderConnection` 的 URL、头、脱敏逻辑（把它抽成接受 `{baseUrl, protocol, apiKey}` 的纯函数放到 `probe.ts`，`providers.ts` 保留同名薄封装以兼容旧导入）。分类：2xx → `ok`；401/403 → `invalid`；402 或配额文案 → `exhausted`；429 → `rate_limited`（`ok:false`，消息注明“key accepted but rate limited”）；**404/405/501 → `inconclusive`（D-17）**：`{ok:false, inconclusive:true, health:<保持不变>}`，消息 “endpoint /v1/models is not offered by this provider; the key could not be verified”，**不改 health、不进冷却、不累计失败**，只更新 `last_status/last_error/last_checked_at/latency`；其他（5xx、网络、超时）→ `error`。其余结果经 `recordCredentialOutcome(...,'probe')` 落库。`CredentialProbeResult` 因此为 `{ok, inconclusive, health, status|null, latencyMs, message, checkedAt}`。
并发保护：`inFlightProbes: Set<credentialId>` 必须挂在 `globalThis`（`Symbol.for('aragon.credentialProbes')`）上，避免 Next 把 route handler 打成多个 bundle 时各持一份（RV-11）；重复触发返回 `409 a test for this credential is already running`。它只是体验层防抖，不是正确性依赖。

**服务商级 Test**（保持端点不变）：用池轮换引擎走一次 `GET /v1/models`（最多 `keyMaxAttempts` 把），返回 `{ok,message,credentialId,attempts}`——语义是“网关此刻能否用这个池连上服务商”。池内无任何已启用凭证时直接返回 `{ok:false, message:'this provider has no enabled key; add one on its Keys page', attempts:0}`（HTTP 200，不报 500；RV-12）。上游答 404/405/501（引擎视为 `request` 类、不换 Key、不惩罚 Key）时 `ok:false`，消息说明 “provider does not offer /v1/models; keys could not be verified”。

**批量检测（前端调度器，`credential-test-queue.ts`，纯函数/类，不依赖 React）**

```ts
createTestQueue({ run: (id, signal) => Promise<CredentialProbeResult>,
                  mode: 'sequential' | 'parallel', concurrency: number /*1..10, parallel 默认5*/ })
  .start(ids) -> Promise<QueueSummary>
  .cancel()                  // 不再发起新任务；已在途的任务 abort
  events: onItem({id, state:'queued'|'testing'|'ok'|'failed'|'inconclusive'|'skipped', result?}),
          onProgress({done,total,ok,failed,inconclusive})
```

* **sequential（排队逐个）**：严格 1 并发，按选择顺序；**parallel（同时）**：并发度 `concurrency`（默认 5，UI 可选 3/5/10，硬上限 10，避免对上游造成突发）。
* 单项失败不终止队列；网络/会话错误（`ApiError`）记为该项 `failed`，401 会话过期则整队列中止并交给既有 `session-expiry` 流程。
* **长队列提示（RV-14）**：逐个模式且待测 > 100 把时，启动前弹 `ConfirmDialog`：“Testing N keys one by one can take up to ~N×5 s (about X min). Continue, or test them all at once?”，提供 “Run one by one / Run at once / Cancel”；并行模式不提示。
* UI 入口：①行内 “Test”；②勾选后工具条 “Test selected ▾（One by one / All at once）”；③“Test all ▾”（对**当前筛选下已启用**的全部，必要时先翻完所有分页）；④队列结束后 “Retest failed”。
* 服务端批量端点 `POST …/credentials/test`（≤ 25 个 id，`mode` 同上）**可选**，仅供脚本，UI 不依赖它（RV-18）；内部 runner `runProbeBatch(ids, {mode, concurrency})` 与调度器语义一致。若工期紧，可最后实现或推迟，不影响任何验收项（AC-5 由前端调度器满足）。

### 4.7 `.txt` 批量导入

规则（服务端 `parseKeyLines(text)`，前端 `credential-import.ts` 镜像同一套常量与逻辑做预览）：

1. 按 `\r\n | \n | \r` 切行；首行去 BOM；`trim()`。
2. 空行跳过（计入 `blankLines`）；以 `#` 开头的行是注释（计入 `commentLines`）。
3. 去掉一对包裹的 `"` 或 `'`，以及行尾 `,` / `;`。
4. 校验：长度 8–4096；不得含空白（含 `Bearer sk-…` 这种带前缀的写法，原因 `contains whitespace`）；不得含控制字符。失败行进入 `invalid[{line, reason}]`（**只含行号与原因，不含内容**）。
5. 同文件内重复保留首条（`duplicateInFile`）；与池内已有 Key 的指纹重复则跳过（`alreadyInPool`）。
6. 限额：单次导入有效 Key ≤ **1000**；服务商池总量 ≤ **2000**；超出整体 400（`this import would exceed…`，不部分写入）。
7. 全部有效行在**一个事务**里插入；标签 `"{labelPrefix||'Key'} {序号}"`，序号从“池内已有同前缀标签（正则 `^{prefix} (\d+)$`）的最大序号 + 1”起（无则 1），删过 Key 后也不会重号（RV-13）；标签本身不要求唯一。
8. `dryRun:true` 只返回统计不落库。

前端流程（`ImportKeysDialog`，三步）：**Choose**（拖拽/选择 `.txt` 文件，或粘贴文本；文件 ≤ 2 MiB，用 `File.text()` 读取）→ **Review**（调用 `dryRun`，展示 Total / Will import / Duplicates / Already in pool / Invalid 行号列表，可改 label 前缀与“导入后立即启用”开关）→ **Done**（结果摘要 + “Test imported keys”按钮，按 §4.6 的队列检测刚导入的 id）。关闭对话框即清空内存中的明文文本。

### 4.8 与现有模块的兼容改动

| 模块 | 改动 |
|---|---|
| `providers.ts` | （`listProviders` 的池摘要必须用**一条** `GROUP BY provider_id` 聚合查询，禁止逐 provider 查询，RV-16）`ProviderRow` 增 `key_strategy/key_max_attempts/key_cursor`；`toPublic` 增 `keyStrategy/keyMaxAttempts/credentials(摘要)`，`maskedKey` = 首选凭证的 `key_hint`（无凭证为 `''`）；`createProvider` 的 `apiKey` 改可选并新增 `apiKeys?: string[]`，创建与首批凭证同事务；`updateProvider` 支持 `keyStrategy/keyMaxAttempts`，`apiKey` 按 D-12；`pickProvider`→`pickPoolProvider`；`getRelayProvider` 返回无密钥的 `PoolProvider`；`listEnabledProviders` 仅返回有可用凭证的 provider；`testProviderConnection` 保留导出并委托 `probe.ts` |
| `model-routes/selection.ts` | provider 没有任何启用凭证 → 排除原因新增 `no_credential`（与 `provider_disabled` 等并列）；`types.ts` 的排除原因联合类型、预览对话框文案同步 |
| `api/v1/models`、`admin/models/sync` | 用 `sendWithCredentialPool`（`GET /v1/models`，独立的小预算 `{remaining: 3}`）取模型列表，不再依赖 `provider.apiKey` |
| `proxy.ts` | 抽离路由段到 `route-relay.ts`、`modelFromBody` 到 `relay-body.ts`（**纯搬移**，行为零变化，先单独提交并跑绿现有测试）；再改普通路径接入引擎。完成后 `proxy.ts` ≤ 700 行 |
| `logs.ts` / `db.ts` | `request_logs` 增 `credential_id`、`credential_attempts`；`RelayLogDraft`/`insertRequestLog` 透传；管理端日志 DTO 增 `credentialId/credentialLabel(LEFT JOIN)/credentialAttempts`；**`/api/me/logs` 的成员 DTO 不得包含这三个字段** |
| `api-helpers.ts` | `mapDomainError` 增 `CredentialValidationError → 400`、`CredentialNotFoundError → 404`、`CredentialConflictError → 409` |
| `env.ts` | 新增 `getMaxUpstreamAttempts()`、`getAttemptHeadersTimeoutMs()`；`.env.example` 与 README §4 同步 |

### 4.9 前端信息架构与交互

**页面**：`/console/providers`（列表，改造）→ `/console/providers/[id]`（凭证池工作台，新）。成员/访客访问沿用 `AuthGuard`（`adminOnly`，F10）。

**Providers 列表改动**：新增 “Key pool” 列——`9 / 12 available` 文本 + 一条 4 段迷你堆叠条（available / cooling / needs attention / disabled，带 `title` 与 `sr-only` 文案，不只靠颜色）；新增主操作按钮 “Keys”（`Link` 到详情页）；创建对话框的 API key 字段改为可选（hint：“Optional. Add more keys or import a .txt on the provider’s Keys page.”），不填则创建成功后自动跳转到详情页；provider 级 “Test” 保持。无凭证的 provider 行显示 `No keys` 警告徽标。**“编辑服务商”对话框（RV-6，对应 D-12）**：不再显示 API key 输入框，改为只读一行 “Keys: 9 in pool · Manage keys →”（链接到详情页）；仅当池内 **0 把** 凭证时保留 API key 输入框（作用 = 新增第一把）。`validation.ts` 的 provider 编辑表单据此不再校验/提交 `apiKey`（池内 ≥1 把时），避免撞 D-12 的 400。

**详情页布局（自上而下）**

1. 面包屑 `Providers / {name}` + 标题行（名称、协议徽标、`baseUrl` 等宽、provider 启用开关）。
2. 摘要磁贴（5 个，复用 `StatCard` 风格）：Total · Available · Cooling down · Needs attention · Disabled。点击磁贴 = 设置对应筛选。
3. “Pool settings” 卡片：Rotation（Select：Round-robin / Failover (priority order) / Random，下方一行解释当前策略）、Max keys per request（1–10 数字步进，hint 解释与路由 `maxAttempts` 的关系与全局上限）、Save。
4. 工具栏：搜索框（label/掩码，300 ms 防抖，服务端过滤）· 状态分段筛选（All / Enabled / Disabled / Problems）· 右侧按钮：`Add key`（primary）、`Import .txt`、`Test all ▾`。
5. 选择条（≥1 行被选时粘性出现，替换工具栏右侧）：`N selected` · Enable · Disable · `Test ▾（One by one / All at once）` · Reset health · Delete · Clear selection。表头复选框 = 选中**当前已加载**行；已加载行数 < 匹配总数时出现横幅 “All 50 loaded keys are selected. Select all 312 matching keys”（点击后分页拉齐 id，带进度）。
6. 检测队列横幅（运行时出现在表格上方，`role="status"` + `aria-live="polite"`）：进度条（`done/total`）、`OK n · Failed n · Remaining n`、模式标签、`Cancel`；完成后变为摘要并给出 `Retest failed`、`Dismiss`。
7. 凭证表：`[☐] | Key（label 粗体 + 等宽掩码 + 添加时间）| Status | Enabled | Last check | Traffic | Actions`。
   * Status 徽标（图标+文字+颜色三重编码）：`Healthy`(success) / `Untested`(neutral) / `Rate limited · resumes in 2m`(warning) / `Invalid (401)`(danger) / `Quota exhausted`(danger) / `Error`(warning) / `Disabled`(neutral)；最近一次探测为 inconclusive 时在状态徽标旁追加中性小标 `Inconclusive`（tooltip：该服务商不提供 `/v1/models`，Key 未能验证），不改变主状态；`title` 展示 `lastError`（已脱敏）。队列中的行叠加 `Queued…` / `Testing…`（spinner）。
   * Last check：相对时间 + `· 182 ms`；Traffic：`成功/失败` 计数与 “last used …”。
   * 行 Actions：`Test`（secondary）、`Edit`、`⋯`→ 无需新组件：直接并排 `Make primary`（仅 failover 策略下显示）、`Delete`（danger，确认对话框）。
   * 行内 Enabled 开关乐观更新、失败回滚并 Toast（与 `RoutesPanel` 一致）。
8. 分页：`Load more`（游标，默认 50/页，最大 500）；底部显示 “Showing 50 of 312”。

**对话框**：`CredentialFormDialog`（新增/编辑共用：Label(≤64)、API key（password 输入；编辑时留空=保留，hint 显示当前掩码）、Enabled 开关；提交中禁用控件，错误就地 `role=alert`）；`ImportKeysDialog`（§4.7）；`ConfirmDialog` 用于单个/批量删除（批量需展示条数，并说明“已被转发流量使用的历史日志不受影响”）；**删除会让池里已启用凭证数降为 0 时**（单删最后一把，或批量删/禁用后无启用项），对话框追加警告 “This provider will stop serving requests until a key is added.”（RV-14）。日志详情中凭证已被删除（`credentialLabel` 为 null 而 `credentialId` 非空）显示 `Deleted key`（中性，等宽短 id 前 8 位）。

**状态与边界**：加载骨架（`LoadingBlock`）；空池（图标 + “No keys yet” + 两个 CTA：Add a key / Import a .txt）；筛选无结果（“No keys match your filters” + Clear filters）；列表错误（`ErrorState` + Try again）；401 → 既有 `session-expiry`；所有变更类操作 busy 时禁用重复提交；离开页面（路由切换/卸载）取消在途检测队列。

**视觉与可访问性**：只使用既有设计令牌（`text/muted/border/danger/success/warning`、`label-caps`、`mono`），不引入新色值；状态不单靠颜色；复选框是原生 `<input type="checkbox">` 的样式化封装（`Checkbox.tsx`），支持 `indeterminate`、`aria-label="Select {label}"`、键盘空格切换；进度条 `role="progressbar"` + `aria-valuenow/min/max`；全部可操作元素有可见焦点环；`prefers-reduced-motion` 下关闭 spinner 以外的动效；窄屏下表格横向滚动（`Table minWidth≈960`），工具栏/选择条 `flex-wrap`。

**组件拆分（每个文件 ≤ 1000 行，单组件 ≤ 60 行函数体靠拆子组件/hook 保证）**：`ProviderPoolPanel`（编排）、`PoolSummaryTiles`、`PoolSettingsCard`、`CredentialToolbar`、`SelectionBar`、`TestQueueBanner`、`CredentialTable`（含 `CredentialRow`）、`CredentialFormDialog`、`ImportKeysDialog`、hook `use-credential-pool.ts`（列表/筛选/分页/选择/乐观更新）与 `use-credential-test-queue.ts`（把纯调度器接到 React）。

### 4.10 UI 文案与可预期行为（节选，完整见 `credential-copy.ts`）

* 策略说明：Round-robin — “Spreads requests evenly across healthy keys.” / Failover — “Always uses the first healthy key by priority; the rest are backups.” / Random — “Picks a healthy key at random.”
* 冷却说明：“Keys that fail are tried last, never removed. A single success clears the penalty.”
* 导入说明：“One key per line. Blank lines and lines starting with # are ignored.”
* 所有错误文案不得包含 Key 内容。

---

## 5. 文件 / 模块变更计划

> 标记：**N**=新建，**M**=修改，**D**=删除。每行一句话说明意图。

### 5.1 服务端内核

| 文件 | 类型 | 意图 |
|---|---|---|
| `src/lib/provider-credentials/index.ts` | N | barrel，只重导出 |
| `src/lib/provider-credentials/validation.ts` | N | 常量、label/key 规范化、`parseKeyLines`、`CredentialValidationError` |
| `src/lib/provider-credentials/repository.ts` | N | 行类型、`toPublic`、`listCredentials`（keyset+过滤）、`getCredential`、`summarizeCredentials`、`listCandidateStubs` |
| `src/lib/provider-credentials/crud.ts` | N | `createCredential/updateCredential/deleteCredential/bulkCredentialAction/importCredentials/makePrimary`（事务） |
| `src/lib/provider-credentials/health.ts` | N | `classifyCredentialFailure`、冷却阶梯、`recordCredentialOutcome`、`resetCredentialHealth` |
| `src/lib/provider-credentials/selection.ts` | N | `selectCredentialOrder` / `previewCredentialOrder`、三种策略与游标 |
| `src/lib/provider-credentials/rotation.ts` | N | `sendWithCredentialPool`、`AttemptBudget`、响应头超时与响应重建 |
| `src/lib/provider-credentials/probe.ts` | N | `probeCredential`、`runProbeBatch`、进程内在途保护、`probeUpstream`（纯探测函数） |
| `src/lib/provider-credentials/legacy-migration.ts` | N | `migrateLegacyProviderKeys(rawDb)`，仅用 raw 句柄与 `crypto`，`import type` 引 `SqliteDatabase` |
| `src/lib/db.ts` | M | DDL 增 `provider_credentials`+索引；`ADDITIVE_COLUMNS` 增 providers 3 列、request_logs 2 列；`migrate()` 末尾调用 legacy 迁移 |
| `src/lib/providers.ts` | M | 池感知（见 §4.8）；`RelayProvider` 去密钥；`createProvider/updateProvider` 扩展 |
| `src/lib/proxy.ts` | M | 删除路由段与 `modelFromBody`（搬走）；普通路径接入引擎；日志字段 |
| `src/lib/route-relay.ts` | N | 原 `proxy.ts` 的 C-ROUTE-RELAY 段（纯搬移）+ 接入引擎 + 共享 `AttemptBudget`。导出 `relayThroughRoute`、`findRouteForBody`；对 `proxy.ts` **只用 `import type`**，且不得反向依赖（依赖方向：`proxy.ts → route-relay.ts → relay-types.ts / relay-body.ts / upstream.ts`） |
| `src/lib/relay-types.ts` | N | `RelayResult`、`RelayOptions` 接口的新家（`proxy.ts` 继续 `export type` 重导出，既有测试与路由的 `@/lib/proxy` 导入面不变）——解开 `proxy.ts ↔ route-relay.ts` 循环（RV-7） |
| `src/lib/relay-body.ts` | N | `MODEL_MAX_LENGTH`、`modelFromBody`、`ERROR_PREVIEW_LIMIT`（路由段与普通路径共用，`upstream.ts` 已 952 行无处可放） |
| `src/lib/upstream.ts` | M | 仅新增小工具：`parseRetryAfter(headers, now)`；**净增 < 30 行**（文件已 952 行） |
| `src/lib/logs.ts` | M | 草稿/落库/读取新增 `credential_*` 列；管理端 DTO 联表取 label；成员 DTO 过滤 |
| `src/lib/model-routes/selection.ts` · `types` | M | 新排除原因 `no_credential` |
| `src/lib/env.ts` | M | `getMaxUpstreamAttempts`、`getAttemptHeadersTimeoutMs` |
| `src/lib/types.ts` | M | `CredentialPublic/CredentialSummary/CredentialHealth/KeyStrategy/CredentialProbeResult/ImportReport`；`ProviderPublic` 扩展；`RequestLogPublic` 扩展 |
| `src/lib/api-helpers.ts` | M | `mapDomainError` 增三类凭证错误 |

### 5.2 HTTP 接口（均 `withAdmin`）

| 文件 | 类型 | 意图 |
|---|---|---|
| `src/app/api/admin/providers/[id]/credentials/route.ts` | N | `GET` 列表（过滤/分页）· `POST` 新增单把 |
| `src/app/api/admin/providers/[id]/credentials/[credentialId]/route.ts` | N | `GET` · `PATCH`（label/apiKey/enabled/makePrimary/resetHealth）· `DELETE` |
| `src/app/api/admin/providers/[id]/credentials/[credentialId]/test/route.ts` | N | 单凭证检测 |
| `src/app/api/admin/providers/[id]/credentials/import/route.ts` | N | txt 导入（含 `dryRun`） |
| `src/app/api/admin/providers/[id]/credentials/bulk/route.ts` | N | 批量 enable/disable/delete/reset-health |
| `src/app/api/admin/providers/[id]/credentials/test/route.ts` | N | 有上限的批量检测（脚本用） |
| `src/app/api/admin/providers/[id]/credentials/_shared.ts` | N | 越权校验（credential 必须属于该 provider）、错误映射、DTO 序列化 |
| `src/app/api/admin/providers/route.ts` · `[id]/route.ts` | M | 透传 `apiKeys/keyStrategy/keyMaxAttempts`；响应含池摘要 |
| `src/app/api/admin/providers/[id]/test/route.ts` | M | 走池轮换，返回 `credentialId/attempts` |
| `src/app/api/v1/models/route.ts` · `src/app/api/admin/models/sync/route.ts` | M | 改用引擎取模型列表 |
| `src/app/api/me/logs/route.ts`（或其 DTO 映射） | M | 确认不泄漏 `credential*` 字段（加测试而非加字段） |

### 5.3 控制台前端

| 文件 | 类型 | 意图 |
|---|---|---|
| `src/app/console/providers/[id]/page.tsx` | N | 详情页入口，挂 `ProviderPoolPanel`（`metadata.title='Provider keys'`） |
| `src/components/console/providers/ProviderPoolPanel.tsx` | N | 工作台编排 |
| `src/components/console/providers/PoolSummaryTiles.tsx` | N | 五个摘要磁贴（可点击筛选） |
| `src/components/console/providers/PoolSettingsCard.tsx` | N | 策略与 `keyMaxAttempts` 表单 |
| `src/components/console/providers/CredentialToolbar.tsx` | N | 搜索/筛选/主操作 |
| `src/components/console/providers/SelectionBar.tsx` | N | 多选批量操作条 |
| `src/components/console/providers/TestQueueBanner.tsx` | N | 队列进度、取消、重测失败项 |
| `src/components/console/providers/CredentialTable.tsx` | N | 表格与行（含 `CredentialRow`） |
| `src/components/console/providers/CredentialFormDialog.tsx` | N | 新增/编辑凭证 |
| `src/components/console/providers/ImportKeysDialog.tsx` | N | 三步导入 |
| `src/components/console/providers/use-credential-pool.ts` | N | 数据/选择/乐观更新 hook |
| `src/components/console/providers/use-credential-test-queue.ts` | N | 队列 hook |
| `src/components/console/credential-test-queue.ts` | N | 纯调度器（sequential/parallel/cancel） |
| `src/components/console/credential-import.ts` | N | 前端镜像解析（预览用） |
| `src/components/console/credential-view.ts` | N | 状态→文案/色调/图标映射、冷却倒计时文案 |
| `src/components/console/credential-copy.ts` | N | 全部 UI 文案常量 |
| `src/components/console/api/credentials.ts` | N | 第五套 scope：凭证相关 HTTP 调用与严格形状归一化 |
| `src/components/console/api/index.ts` | M | 重导出凭证 scope |
| `src/components/console/types.ts` | M | 本地 DTO 转写（不 import `src/lib`） |
| `src/components/console/validation.ts` | M | provider 表单 `apiKey` 创建时可选；新增 `validateCredentialForm`/payload 构造 |
| `src/components/console/ProvidersPanel.tsx` | M | Key pool 列、Keys 按钮、创建后跳转 |
| `src/components/console/LogTable.tsx` · `LogsPanel.tsx` | M | 详情里展示 Credential 标签与尝试次数（仅 admin 分支） |
| `src/components/console/routes/RoutePreviewDialog.tsx` · `route-copy.ts` | M | `no_credential` 排除原因文案 |
| `src/components/ui/Checkbox.tsx` | N | 样式化原生复选框（`indeterminate`） |
| `src/components/ui/Progress.tsx` | N | 进度条（`role=progressbar`） |
| `src/components/ui/index.ts` | M | 导出新组件 |

### 5.4 脚本、文档、测试

| 文件 | 类型 | 意图 |
|---|---|---|
| `.env.example` | M | 新增两个环境变量说明 |
| `README.md` | M | §4 环境变量、新增 `### 6.9 凭证池`（curl 示例）、§9.3 表格补“凭证级换 Key”、§13 补非目标；**不改章节编号** |
| `scripts/test-api.ps1` · `tests/integration/stub-harness.ts` | M | 增“同一 provider 两把 Key：首把桩返回 429，第二把成功”的端到端断言 |
| `tests/unit/provider-credentials/*.test.ts` | N | 见 §8.2 |
| `tests/unit/relay-pool/*.test.ts` | N | 见 §8.2 |
| `tests/ui/credential-*.test.ts(x)` | N | 见 §8.2 |
| `tests/unit/db.test.ts` 等既有测试 | M | 表数量 13→14、新增列断言、`createProvider` 无 `apiKey` 用例 |

---

## 6. 接口设计

所有接口：`withAdmin`；成功 `{data}` / `{data,nextCursor}`；错误 `{error:{message}}`；**任何响应都不含 Key 明文**，只含 `maskedKey`。`:id` 为 provider id，`:cid` 为 credential id；`:cid` 不属于 `:id` 一律 `404 credential not found`（不做存在性预言机）。

### 6.1 `CredentialPublic`

```jsonc
{
  "id": "…", "providerId": "…", "label": "Key 003", "maskedKey": "sk-a…9fQz",
  "enabled": true,
  "health": "ok",                         // unknown|ok|rate_limited|invalid|exhausted|error
  "availability": "available",            // available|cooling|disabled（读取时派生）
  "cooldownUntil": null,                  // ISO | null
  "consecutiveFailures": 0,
  "lastStatus": 200, "lastError": null,   // lastError 已脱敏、≤300 字符
  "lastCheckedAt": "…", "lastCheckLatencyMs": 182,
  "lastUsedAt": "…", "lastSuccessAt": "…", "lastFailureAt": null,
  "successCount": 120, "failureCount": 3,
  "position": 3, "createdAt": "…", "updatedAt": "…"
}
```

### 6.2 端点

| 方法 路径 | 请求 | 成功响应 | 错误 |
|---|---|---|---|
| `GET /api/admin/providers/:id/credentials?search=&status=all\|enabled\|disabled\|healthy\|problem&limit=50&cursor=` | `limit` 1–500，缺省 50；`problem`=health∈{invalid,exhausted,rate_limited,error}；`search` 匹配 label / maskedKey（LIKE，转义） | `200 {data: CredentialPublic[], nextCursor, summary: CredentialSummary}` | 404 provider 不存在；400 非法 `status/limit/cursor` |
| `POST …/credentials` | `{apiKey, label?, enabled?}` | `201 {data: CredentialPublic}` | 400 校验/重复（`this key is already in the pool`）/超 2000 上限；404 |
| `GET …/credentials/:cid` | — | `200 {data}` | 404 |
| `PATCH …/credentials/:cid` | 任意子集 `{label, apiKey, enabled, makePrimary:true, resetHealth:true}`；`apiKey` 换新 → 自动 reset | `200 {data}` | 400；404；`apiKey` 与池内其他凭证重复 → 400 |
| `DELETE …/credentials/:cid` | — | `200 {data:{id}}`（幂等语义同 providers：不存在 404） | 404 |
| `POST …/credentials/:cid/test` | 空 body 亦可 | `200 {data:{credential: CredentialPublic, result:{ok,inconclusive,health,status,latencyMs,message,checkedAt}}}` | 404；409 已有同一凭证的检测在途；解密失败→`200` 且 `result.ok=false, health='error', message='stored key cannot be decrypted…'` |
| `POST …/credentials/test` | `{ids:string[≤25], mode:'sequential'\|'parallel', concurrency?:1..10}` | `200 {data:{results:[{credentialId,result}], summary:{ok,failed,inconclusive}}}` | 400 超 25/空/未知 id；404 |
| `POST …/credentials/bulk` | `{action:'enable'\|'disable'\|'delete'\|'reset-health', ids:string[≤500]}` | `200 {data:{affected:number, missing:string[]}}` | 400 |
| `POST …/credentials/import` | `{text?:string, keys?:string[], labelPrefix?:string≤32, enabled?:boolean, dryRun?:boolean}`（`text`/`keys` 二选一；body ≤ 2 MiB） | `dryRun`→`200`，否则`201`：`{data:{dryRun,totalLines,blankLines,commentLines,candidates,imported,duplicateInFile,alreadyInPool,invalid:[{line,reason}≤100],invalidTotal,credentialIds:[≤1000]}}` | 400（空、超 1000 / 总量超 2000、非法 prefix）；413 |
| `PATCH /api/admin/providers/:id`（扩展） | 既有字段 + `keyStrategy`, `keyMaxAttempts` | 同前，`ProviderPublic` | `apiKey` 规则见 D-12 |
| `POST /api/admin/providers`（扩展） | `apiKey` 可选 + `apiKeys?: string[]≤1000` | 同前 | — |
| `POST /api/admin/providers/:id/test`（扩展） | — | `{data:{ok,message,credentialId?,attempts}}` | 同前 |

`CredentialSummary = {total, enabled, available, cooling, attention, disabled}`；`attention`=启用且 `health∈{invalid,exhausted}`（与 `cooling` 可重叠，UI 磁贴说明）。`ProviderPublic` 追加 `keyStrategy`、`keyMaxAttempts`、`credentials: CredentialSummary`，`maskedKey` 保留。

### 6.3 转发协议行为（对外不变，补充约定）

* 对客户端：成功路径逐字节不变；全部凭证失败时返回**最后一次**上游错误（已按所有尝试过的 Key 脱敏），状态码规则同现状；无可用凭证 → `503 provider "<name>" has no usable credential`（结构化 JSON，type `api_error`）。
* 对日志：一次请求仍只写一行 `request_logs`。

---

## 7. 数据模型

### 7.1 新表 `provider_credentials`

```sql
CREATE TABLE IF NOT EXISTS provider_credentials (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  key_enc TEXT NOT NULL,                       -- AES-256-GCM: iv|tag|ciphertext (base64)
  key_hint TEXT NOT NULL,                      -- 写入时计算的脱敏串，列表不解密
  key_fingerprint TEXT NOT NULL,               -- HMAC-SHA256(ENCRYPTION_KEY, 'credential:'+key)
  enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,         -- 优先级：小者在前，可为负（makePrimary）
  health TEXT NOT NULL DEFAULT 'unknown'
    CHECK (health IN ('unknown','ok','rate_limited','invalid','exhausted','error')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  cooldown_until INTEGER,
  last_status INTEGER,
  last_error TEXT,
  last_checked_at INTEGER,
  last_check_latency_ms INTEGER,
  last_used_at INTEGER,
  last_success_at INTEGER,
  last_failure_at INTEGER,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (provider_id, key_fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_provider_credentials_pool
  ON provider_credentials (provider_id, enabled, position, id);
CREATE INDEX IF NOT EXISTS idx_provider_credentials_cooldown
  ON provider_credentials (provider_id, cooldown_until);
```

### 7.2 Additive 列（进 `ADDITIVE_COLUMNS`，沿用 `applyAdditiveColumnMigrations`）

| 表 | 列 | 定义 |
|---|---|---|
| `providers` | `key_strategy` | `TEXT NOT NULL DEFAULT 'round-robin' CHECK (key_strategy IN ('failover','round-robin','random'))` |
| `providers` | `key_max_attempts` | `INTEGER NOT NULL DEFAULT 3 CHECK (key_max_attempts BETWEEN 1 AND 10)` |
| `providers` | `key_cursor` | `INTEGER NOT NULL DEFAULT 0` |
| `request_logs` | `credential_id` | `TEXT`（可空：池之前的行、无上游调用的行） |
| `request_logs` | `credential_attempts` | `INTEGER`（可空） |

### 7.3 老库迁移 `migrateLegacyProviderKeys(db)`

```
if no provider has api_key_enc <> '' → INSERT OR IGNORE settings marker; return          // 全新库：只写标记
if settings['provider_credentials_migrated_v1'] exists → return                          // 快速路径，无写锁
BEGIN IMMEDIATE (raw db.exec，不得使用 withTransaction/queryAll — 见 F6)
if settings['provider_credentials_migrated_v1'] exists → ROLLBACK; return                // 拿到写锁后复查，防双进程竞态（RV-5）
for each provider where api_key_enc <> '':
    try  key = open(api_key_enc); hint = maskKey(key); fp = hmac(...)
         INSERT OR IGNORE credential(label='Primary key', key_enc=api_key_enc(原密文原样复制), key_hint, key_fingerprint=fp, position=0, health='unknown', created_at=provider.created_at)
    catch(EncryptionError)                      // 密文损坏 / ENCRYPTION_KEY 与加密时不一致
         INSERT OR IGNORE credential(..., key_hint='••••', key_fingerprint='unreadable:'||id, health='error', last_error='stored key cannot be decrypted; re-save it')
    catch(ConfigurationError)                   // ENCRYPTION_KEY 尚未配置：现在无法判断任何一行
         ROLLBACK; console.warn(…); return      // 不写标记、不抛出（不能让 getDb 失败拖垮整个应用），配好密钥后的下次启动自动重试（RV-5）
INSERT settings('provider_credentials_migrated_v1','1')
COMMIT   // 其他任何异常 → ROLLBACK 并抛出，下次启动重试（整体幂等：UNIQUE + INSERT OR IGNORE）
```

要点：未配置 `ENCRYPTION_KEY` 时 `pickPoolProvider` 本就无法解密任何 Key，转发表现为 503（无可用凭证），与旧行为“500 cannot be used”同属配置错误，README §10 故障排查补一条“先配置 `ENCRYPTION_KEY` 再重启”；`unreadable:` 指纹的凭证在管理员用 PATCH 重存 `apiKey` 时重算指纹并清除 `error`。不改 `providers.api_key_enc`（回滚到旧版仍可用）；全新库没有 provider 行，迁移只写标记；`maskKey` 需从 `providers.ts` 下沉到可被 `legacy-migration.ts` 与 `crud.ts` 共用的位置（放 `provider-credentials/validation.ts` 并由 `providers.ts` 重导出，保持 `maskKey` 导出面不变）。

### 7.4 常量（`validation.ts` 单一来源，前端镜像）

`CREDENTIAL_LABEL_MAX=64`、`CREDENTIAL_KEY_MIN=8`、`CREDENTIAL_KEY_MAX=4096`、`PROVIDER_CREDENTIALS_MAX=2000`、`IMPORT_KEYS_MAX=1000`、`IMPORT_BODY_LIMIT_BYTES=2 MiB`、`BULK_IDS_MAX=500`、`PROBE_BATCH_IDS_MAX=25`、`PROBE_CONCURRENCY_MAX=10`、`LIST_LIMIT_DEFAULT=50`、`LIST_LIMIT_MAX=500`、`KEY_MAX_ATTEMPTS_MIN/MAX=1/10`、冷却阶梯常量（见 §4.3）。

---

## 8. 测试与验收

### 8.1 验收标准（逐条对应需求）

| AC | 需求 | 通过条件 |
|----|------|----------|
| AC-1 | 一个服务商（含自定义）可配置大量凭证 | 同一 provider 下创建 ≥ 1500 把凭证，列表分页/搜索/过滤正常；超 2000 被拒（400）；自定义 `baseUrl+protocol` 的 provider 行为一致 |
| AC-2 | 管理员列表 + 增删改查 | 控制台详情页可新增/编辑（改 label、换 Key）/删除/查看；API 全部端点返回 `maskedKey`，任何响应与日志中**不出现 Key 明文**（泄漏扫描测试） |
| AC-3 | 启停单个凭证 | `enabled=0` 的凭证绝不参与轮换（含冷却尾部）；启停即时生效（下一次请求）；批量启停正确 |
| AC-4 | 单个检测 | 点击 Test 在 5s 内给出 ok/失败原因，状态徽标与 `lastCheckedAt/latency` 持久化；重复点击在途 → 409 提示；探测失败的 Key 立即在转发排序中后移；上游无 `/v1/models`（404/405/501）时结果为 `Inconclusive`，**health 与冷却不变**（D-17） |
| AC-5 | 批量检测：一键 / 勾选；排队逐个 / 并行同时 | 序列模式任何时刻在途请求数 = 1（测试用并发计数桩断言）；并行模式最大在途 = 所选并发度（≤10）；可取消；进度与汇总准确；失败项可 “Retest failed”；离开页面取消在途队列 |
| AC-6 | txt 批量导入 | 一行一把；BOM/CRLF/空行/注释/引号/行尾逗号正确处理；带空白、过短、超长、控制字符行被报告行号；文件内与池内重复被去重；`dryRun` 不落库；事务原子；导入 1000 行 < 1 s（内存库） |
| AC-7 | 自动轮换 | 同一 provider 两把 Key，首把上游回 429/401/402/5xx/网络错误 → 同一次客户端请求内自动用第二把成功，客户端收到 200；日志一行，`credential_attempts=2`；首把进入对应冷却；下一次请求优先第二把 |
| AC-8 | 策略 | round-robin 均匀（N 请求在 K 把健康 Key 上分布差 ≤ 1）；failover 总是最小 `position` 的健康 Key；random 在注入 rng 下可复现；冷却 Key 排尾且最早到期优先；**100 把已到期的 `invalid` Key + 20 把正常 Key、`keyMaxAttempts=3` 时，请求 100% 先落在正常 Key 上（观察层排在正常层之后，D-14）** |
| AC-9 | 路由联动 | 路由的目标 A 池耗尽（全 401）→ 自动落到目标 B；单目标 + 401 仍返回 401 且脱敏（F8 用例保持绿）；预算上限 `RELAY_MAX_UPSTREAM_ATTEMPTS` 生效；**目标 A 的 `keyMaxAttempts=10` 不会吃光预算，目标 B 至少获得 1 次尝试（D-6 预留）**；`no_credential` 排除原因可见于预览 |
| AC-10 | 兼容与迁移 | 老库（含单 Key provider）启动后自动得到 1 把 `Primary key`，转发行为不变；重启不重复迁移；删光凭证后重启不“复活”；新旧 `createProvider({apiKey})` 调用不破；无凭证 provider 被 `pickPoolProvider` 跳过；**未配置 `ENCRYPTION_KEY` 启动不写迁移标记、不使应用启动失败，配好后重启迁移成功（RV-5）** |
| AC-11 | 不换 Key 的情形与脱敏 | 400/404/422 等请求类错误不换 Key、不惩罚 Key；客户端中断不记账；SSE 一旦开始透传不再切换；**429/403/400 错误体超过 256 KiB 或读流失败时，客户端收到的是合成的 `upstream responded N`，响应体与日志中不含任何被尝试过的 Key 或其片段（D-15）** |
| AC-12 | 体验 | 空/加载/错误/筛选无结果四种状态齐全；键盘可完成全部操作；屏幕阅读器可读出队列进度；窄屏可用；深浅主题对比度达标 |
| AC-13 | 工程质量 | `npm run typecheck` 通过；`npm test`、`vitest -c tests/ui/vitest.config.ts`、`vitest -c tests/integration/vitest.config.ts` 全绿；新文件均满足 CLAUDE.md 阈值；`proxy.ts` ≤ 700 行 |

### 8.2 测试清单（真实 `:memory:` SQLite，不 mock 数据库/加密；上游用注入的 `fetchImpl` 桩）

`tests/unit/provider-credentials/`
* `schema.test.ts`：新表/索引/additive 列存在且幂等；UNIQUE(provider, fingerprint)；外键级联删除。
* `legacy-migration.test.ts`：旧库迁移、一次性标记、删光后重启不复活、不可解密行落 `error`、迁移失败回滚；`ENCRYPTION_KEY` 缺失时不写标记且不抛出、补配后重跑成功；两个句柄对同一文件先后迁移只产生一份凭证（拿锁后复查标记）。
* `validation.test.ts`：label/key 规则；`parseKeyLines` 全部分支（BOM、CRLF/CR、注释、引号、行尾符号、空白、过短/过长/控制字符、重复）。
* `crud.test.ts`：增改删、换 Key 自动 reset、`makePrimary`、批量动作、2000 上限、重复 Key。
* `import.test.ts`：dryRun 与落库一致、原子性、1000 行性能、标签序号、报告不含 Key 内容。
* `health.test.ts`：分类表逐行；`Retry-After` 秒/日期/越界；冷却阶梯与封顶；成功清零；探测与流量记账差异；突发防抖（冷却中且 5 s 内的第二次失败不升档，D-16）；`inconclusive` 不改 health/冷却（D-17）。
* `selection.test.ts`：三策略、冷却排尾、游标推进一次/请求、`preview` 无副作用、只读 stub 不读 `key_enc`；三层顺序（正常→观察→冷却）与“100 死 Key + 20 活 Key”场景（D-14）；观察层 Key 成功一次即回正常层。
* `probe.test.ts`：各状态 → health；404 inconclusive；并发保护 409；脱敏；超时。
* `list.test.ts`：keyset 分页稳定性、过滤、搜索转义、summary 数值。
* `leak-sweep.test.ts`：遍历所有凭证端点/DTO/日志/错误，断言不含任一已知 Key 子串。

`tests/unit/relay-pool/`
* `rotation.test.ts`：429/401/402/5xx/网络/超时 → 换 Key 成功；`request` 类不换；客户端中断；预算耗尽；`reserve` 为后续目标留预算；首字节超时只作用于非末次，且响应头到达后**不会**中断仍在传输的流式 body（用慢速分块流桩断言）；解密失败/行被并发删除跳过不耗预算；`attemptedKeys` 全部脱敏；**嗅探到不完整错误体（>256 KiB / 读流失败）→ 下游走合成错误，响应与日志均不含 Key 片段（D-15）**。
* `plain-path.test.ts`：普通路径端到端（流式与非流式）、日志列、无凭证 → 503、旧单 Key 行为逐字节一致。
* `route-path.test.ts`：目标级升级（D-5）、F8 回归、预算共享与预留（A 池 10 把全失败仍给 B 留 1 次）、冷却互不干扰。
* `models-discovery.test.ts`：`/v1/models` 与 sync 在首把 Key 失效时仍能取到列表。

`tests/ui/`（`tests/ui/vitest.config.ts`）
* `credential-test-queue.test.ts`：sequential 在途=1、parallel 在途≤并发度、取消、单项失败不终止、401 会话过期中止、`inconclusive` 单独计数。
* `credential-import.test.ts`：前后端解析一致（同一组用例喂两边，结果等价）。
* `credential-client.test.ts`：`api/credentials.ts` 形状归一化与错误映射；唯一 `fetch` 仍在 `transport.ts`（沿用既有 boundary 测试）。
* `credential-view.test.ts`：health/availability → 文案/色调/图标；冷却倒计时。
* `credential-pool-panel.test.tsx`：空/加载/错误/筛选空态；选择、全选已加载/全部匹配、批量条；乐观开关回滚；a11y（label、`role=progressbar`、`aria-live`）。
* `import-dialog.test.tsx`：三步流程、dryRun 报告渲染、关闭清空文本。
* `providers-panel-pool.test.tsx`：Key pool 列、Keys 链接、创建可选 Key 后跳转；编辑对话框在池内 ≥1 把时不含 API key 输入框、0 把时含（RV-6）；既有 providers 面板用例更新。
* `nav`/`pages` 既有测试补 `/console/providers/[id]` 的 admin 门禁。

`tests/integration/`：`stub-harness` 增“两把 Key”桩；`scripts/test-api.ps1` 增：建 provider → 批量导入 3 把 → 第一把桩回 429 → 请求仍 200 → 日志 `credential_attempts=2` → 管理端读到该 Key `rate_limited`。

---

## 9. 风险与缓解

| ID | 风险 | 影响 | 缓解 |
|----|------|------|------|
| R-1 | `proxy.ts` 搬移引入回归 | 全部转发 | WP-0 先做**纯搬移提交**并跑全量既有测试；之后才改逻辑 |
| R-2 | 迁移在 `getDb()` 初始化期运行，误用 `queryAll/withTransaction` 造成无限递归 | 启动失败 | 迁移函数签名只接受 raw `db`；测试用例覆盖冷启动；评审清单项 |
| R-3 | 403 被统一当“Key 失效”，模型级权限 403 会让 Key 被降权 | 排序略偏 | 只降权不摘除；一次成功即清零；提供 Reset health；README 说明 |
| R-4 | 上游把配额错误放在 200 流里（少数网关） | 不会换 Key | 非目标；README 已声明“仅响应头前换 Key” |
| R-5 | 上游故障（全站 5xx）时每把 Key 都被惩罚 | 全池进入冷却 | 冷却只排序；成功即清零；预算上限防放大 |
| R-6 | 批量并行检测对上游造成突发/触发风控 | Key 被封 | 并发硬上限 10、默认 5；默认模式为“逐个”；UI 提示 |
| R-7 | `ENCRYPTION_KEY` 变更后指纹与密文全部失效 | 池不可用 | 迁移/探测明确报“cannot be decrypted”，列表仍可见（D-4）；README 故障排查补一条 |
| R-8 | 明文 Key 在导入过程驻留浏览器内存/网络 | 泄漏面 | 仅同源 HTTPS/本机；不写 localStorage；关闭即清空；服务端不记录 body；错误不回显行内容 |
| R-9 | 热路径每请求多一次 SQLite 写（记账） | 吞吐 | 单进程同步 SQLite 写亚毫秒；仅更新单行；日志写入本就存在 |
| R-10 | 行为变化：无凭证 provider 被跳过；D-5 使 401 在多目标路由下继续换目标 | 与旧文档不一致 | README §9.3/§13 明示；对应测试断言；单目标行为不变 |
| R-11 | 上千行表格渲染卡顿 | UX | 默认 50/页 + Load more；行组件 `memo`；选择状态用 `Set` |
| R-12 | 探测接口 `/v1/models` 在部分自定义服务商不存在 | 无法验证 Key | 404/405/501 判为 `inconclusive`：不改 health、不冷却（D-17），UI 如实标注“未能验证”；真实可用性仍由线上流量记账判定；“深度探测”列为非目标 |
| R-13 | 回滚到引入池之前的版本 | 新建 provider 的 `api_key_enc=''`、D-12 原地替换过 Key 的 provider 在旧版不可用 | 迁移前存在且未改 Key 的 provider 不受影响；其余需在旧版控制台重新保存 Key。`provider_credentials` 表与新增列对旧版无害（additive）。README 升级说明写明，且升级前建议备份 `data/aragon.db` |
| R-14 | 池内大量持久失效 Key 挤占 `keyMaxAttempts` | 活 Key 没被试到就报错 | D-14 三层排序：观察层排在正常层之后；管理员可一键 Test all / 批量删除失效项（过滤器 `Problems` + 全选 + Delete） |

---

## 10. 实施顺序（给下游的工作包建议）

1. **WP-0 搬移**：先建 `relay-types.ts`（接口搬家并由 `proxy.ts` 重导出）与 `relay-body.ts`（含 `ERROR_PREVIEW_LIMIT`），再把路由段搬进 `route-relay.ts`（仅 `import type` 依赖 `proxy.ts`，见 §5.1）；零行为变化，`npm test` + `tests/ui` + `tests/integration` 三套全绿后才进入 WP-1。工作树当前含他人未提交改动（如 `console/api.ts` 已拆为 `console/api/`），实现者须以现状为基线，不得回退这些改动（RV-17）。
2. **WP-1 数据层**：DDL/additive 列/legacy 迁移 + `provider-credentials` 的 validation/repository/crud/health/selection 及其单测。
3. **WP-2 引擎与转发**：`rotation.ts`、`probe.ts`、接入 `providers.ts`/`proxy.ts`/`route-relay.ts`/models 发现、日志列、`no_credential`，及 `relay-pool` 测试。
4. **WP-3 HTTP 接口**：§5.2 全部路由 + `mapDomainError` + 泄漏扫描。
5. **WP-4 前端基础**：`Checkbox/Progress`、`api/credentials.ts`、纯函数（queue/import/view/copy）及单测。
6. **WP-5 前端页面**：详情页与全部子组件、`ProvidersPanel` 改造、日志详情；UI 测试。
7. **WP-6 文档与端到端**：README/.env.example、`test-api.ps1`/桩、`.claude-index` 重新生成（说“regenerate index”）。

每个 WP 结束必须：`npm run typecheck` + 对应 vitest 配置全绿；不得跳过 hooks。是否提交遵循仓库约定（仅在用户要求时提交）；如需提交，信息沿用仓库既有 `feat(scope): …` 风格。

---

## 评审结论

**结论：有条件通过**（v2）。

方向与总体架构成立：1:N 凭证池、独立 `provider_credentials` 表、单一轮换引擎同时服务普通路径与模型路由、冷却“只排序不摘除”与既有路由语义一致、迁移幂等且不动旧列、前端调度器驱动批量检测——均能在现有技术栈（Next.js 15 + `node:sqlite` + 自研 UI 组件）上落地，无需新依赖。v1 的 1 个 P0 与 6 个 P1 已全部并入 v2 正文（见「评审记录」RV-1…RV-7），P2 共 12 项已就地吸收或记录；**不存在未解决的 P0/P1**。

通过的条件（下游实现与测试节点必须满足，否则不得视为完成）：

1. **C-1（RV-1，安全）**：嗅探错误体的实现严格按 D-15——不完整则以空 body 重建；`last_error`、日志预览、响应体对所有 `attemptedKeys` 脱敏；测试 `rotation.test.ts` 与 `leak-sweep.test.ts` 必须包含“>256 KiB / 读流失败”用例并断言无 Key 片段。
2. **C-2（RV-7）**：WP-0 先做零行为变化的搬移并三套测试全绿，再改逻辑；`route-relay.ts` 不得反向 import `proxy.ts` 的运行时值；`relay()` 净行数不增。
3. **C-3（RV-2/RV-3）**：预算预留（`reserve`）与三层选择（D-14）必须落地并有对应单测（AC-8、AC-9 新增断言），不得退化为 v1 的“冷却到期即回队首”。
4. **C-4（RV-4/RV-6）**：`inconclusive` 探测不得改变 health/冷却；“编辑服务商”对话框按 §4.9 去掉 API key 输入框，并有 UI 测试。
5. **C-5（RV-5）**：迁移的 `ConfigurationError` 分支与拿锁后复查标记必须实现并有测试；迁移函数只用 raw 句柄。
6. **C-6（质量门）**：`npm run typecheck`、`npm test`、`vitest -c tests/ui/vitest.config.ts`、`vitest -c tests/integration/vitest.config.ts` 全绿；新增文件满足 `CLAUDE.md` 阈值（≤1000 行/≤60 行函数/≤5 参数/嵌套≤4/行宽≤100），`upstream.ts` 净增 < 30 行，`proxy.ts` 完成后 ≤ 700 行。

留给实现阶段的观察项（不阻塞通过）：RV-18 服务端批量检测端点可延后；RV-19 总耗时语义按现状；若实测发现热路径记账写入成为瓶颈（R-9），再评估合并 `last_used_at` 写入，不在本期预先优化。

---

## 实施过程发现的方案缺陷

> 实现节点（Iteration 1/3）记录。均已按下列修正方案落地，设计主体（D-1…D-17、C-1…C-6）未变。

| # | 发现 | 修正与落点 |
|---|---|---|
| IM-1 | D-12/§4.8 的 `createProvider/updateProvider` 沿用“`apiKey` 非空即可”的旧语义（本地网关常用 `x` 之类短 Key），而池接口要求 ≥ 8 字符；若统一收紧会让既有调用与测试变红 | 池接口（凭证 CRUD / 导入）保持 ≥ 8；`providers.ts` 的单 Key 旧路径通过 `createCredential/updateCredential(..., {minKeyLength:1})` 保留旧下限。创建时**显式传空串**仍为 400（与旧行为一致），省略则为空池 |
| IM-2 | D-16 防抖若每次失败都刷新 `last_failure_at`，持续不断的失败流（间隔 < 5 s）永远不会升档 | 防抖命中时不更新 `last_failure_at`，窗口锚定在突发的第一次失败（`health.ts`），有测试 |
| IM-3 | §4.8 写 `parseRetryAfter` 放 `upstream.ts`；该文件已 952 行 | 放在 `provider-credentials/health.ts`（`parseRetryAfterMs`），`upstream.ts` 零改动 |
| IM-4 | §4.2/§5.1 未规定 `PoolProvider` 的归属，放在 `providers.ts` 会与 `rotation.ts` 形成类型循环 | `PoolProvider` 定义于 `rotation.ts`，`providers.ts` 以 `RelayProvider = PoolProvider` 别名重导出 |
| IM-5 | 既有 `testProviderConnection(provider)` 依赖 `RelayProvider.apiKey`，D-11 去密钥后不可用 | 改为接受 `{baseUrl, protocol, apiKey}`（`LegacyProbeTarget`，容许多余的 id/name），并新增 `testProviderPool()` 供 provider 级 Test 使用；失败文案保持旧措辞（`did not answer within 5000 ms` / `unreachable`） |
| IM-6 | 列表过滤 `status` 只列了 `all/enabled/disabled/healthy/problem`，而 UI 的“Cooling down / Needs attention”磁贴需要对应过滤 | 追加 `cooling`、`attention` 两个取值；`healthy` 定义为启用、未冷却、非 invalid/exhausted |
| IM-7 | 导入 `dryRun` 报告里“将导入条数”无字段 | `dryRun` 时 `imported` 表示**将要**导入的条数，`credentialIds` 为空 |
| IM-8 | 既有契约测试（路由清单 37→43、README/`.claude-index` 的表数/列数/处理器数、`api_key_enc` 密文断言、创建 provider 必填 Key）与新模型冲突 | 同步更新对应测试与 `README`、`.claude-index/index.md`；其余既有用例未改 |
| IM-9 | §5.4 要求 `scripts/test-api.ps1` + `stub-harness.ts` 增“两把 Key、首把 429”端到端断言 | **未做**：该脚本要真实拉起 dev server 与桩进程，本轮在受限环境内无法可靠联调；同一场景已由 `tests/unit/relay-pool/*`（真实 SQLite、注入 fetch）与 HTTP 接口测试覆盖。留待下一轮 |
