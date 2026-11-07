# 机场节点池与出网 Egress（Airport Egress Pool）— 设计文档

> 状态：**v2（Iteration 2/2，评审后修订版，待实施）**。修订记录：v1 = 初稿；v2 = 设计评审判定 4 个 P0 + 12 个 P1，**全部已在正文修正**（逐条见下方 `## 评审记录`，每条的"落点"栏指向改后位置）。本文冻结后按 §11 的工作包顺序实施。本文件是本轮唯一交付物：只描述"要建什么、建在哪里、怎么验"，不含实现代码。
> 目标读者：下游实现工程师、测试工程师、评审。要求读完即可逐文件落地，无需再做设计决策；凡仍需拍板的地方，§12 已给出**默认答案**。
> 约定：文档用中文；代码标识符、API 字段、控制台 UI 文案沿用仓库现状（**英文**），因为 `src/components/**` 全站为英文单语、`tests/users-admin-ui/readme-contract.test.ts` 会逐条校验 README 与真实代码的一致性。
> 代码规范以 `CLAUDE.md`「Clean Code Guidelines」为准：单文件 ≤ 1000 行、单方法 ≤ 60 行、形参 ≤ 5、嵌套 ≤ 4、行宽 ≤ 100、圈复杂度 ≤ 10。
> 基线提交：`111820c`（`feat(providers): model-denied rotation, alert webhook, key rotation script and acceptance fixes`）。本文描述**相对该提交的增量**，既有能力（凭证池、模型路由、档位矩阵、账号体系）一律不回退。

---

## 评审记录（Review Notes，v2 新增）

> 评审对象：本文件 v1 全文（1451 行）。评审维度：**可行性**（能否用本仓库现有栈建出来）、**完整性**（边界/错误路径/上线与回滚）、**一致性**（与 `CLAUDE.md`、与真实代码、与文档自身）、**规模合理性**（是否过度设计或欠定义）。
> 评审方式：逐节读文档 + 对每条**可证伪的事实性断言**做源码取证（`.claude-index/index.md` 已过期，一律以 `src/**`、`tests/**` 为准；基线 `111820c` 即当前 HEAD）。
> 结论速览：**4 个 P0 + 12 个 P1 全部在 v2 正文修正**；14 条 P2 记录在案（其中 13 条已在正文顺手修正，只留 P2-6 作为实现期可选项）。**没有**发现需要推翻整体架构的问题——双出网引擎、provider 级绑定、三类失败归因这三条主干经核验成立。

### P0（阻断级：不修就无法实现，或会让既有能力回退）

| # | 维度 | 位置（v1） | 问题 | 落点（v2） |
|---|---|---|---|---|
| P0-1 | 一致性（文档自相矛盾） | §6.1 DDL、§6.3 不变量 1、§6.4 | `airports.name` 的唯一性有三套互斥说法：DDL 写 `CREATE UNIQUE INDEX ... (name)`（大小写敏感）、§6.3 写"不区分大小写由应用层 `name_lower` 判定"、§6.4 又写"**不存** `name_lower`，用 `COLLATE NOCASE`"。实现者按任一条落地都会被另两条判成 bug，且 §5.2 的"机场重名 → 400"没有确定的判定来源 | 已修复：§6.1 唯一索引统一为 `(name COLLATE NOCASE)`；§6.3 删掉 `name_lower` 口径；§6.4 与 DDL 对齐，并写明 400 由"DB 唯一约束 + 应用层预检"双保险产生 |
| P0-2 | 可行性 + 安全 | §3.6.1 第 3 条、`fetchSubscription` 签名 | 订阅抓取的 SSRF 守卫按原文**无法实现**，且有两条独立理由：① `isBlockedAddress(address, policy)`（`src/lib/alerts/ip-guard.ts:93`）对**任何非 IP 字面量**都返回 `true`（fail-closed），直接拿 `yuyun.mhlnf.cn` 这样的域名去调它，会把**所有**订阅判成"被阻断"；② `createGuardedLookup(allowPrivate, resolver?)`（`src/lib/alerts/webhook-delivery.ts:58`）是 `node:http(s).request` 的 `lookup` 钩子，而全局 `fetch()` **没有** `lookup` 选项，接不上——原文同时要求"用 `fetch`"和"复用 guarded lookup"，二者不能共存 | 已修复：§3.6.1 改为 **`node:https` + `createGuardedLookup`**（与 `webhook-delivery.ts` 同款、零依赖、线级钉住解析结果），并给出两段式判定（IP 字面量直接判 / 域名交给 guarded lookup 在解析完成时逐地址判）；测试注入点由 `fetchImpl` 改为 `transport` |
| P0-3 | 一致性（既有能力回退） | §3.7 末条 | 原文要求把 `shouldStartPatrol()` 的判定"加上 `getAirportPatrolMode() === 'on'`"。真实实现（`src/lib/provider-credentials/patrol-scheduler.ts:86-90`）是 `CREDENTIAL_PATROL==='on' || POOL_ALERTS==='on'`；改成 AND 之后，只要运维设 `AIRPORT_PATROL=off`，**凭证巡检与池告警会一起停摆**——这与本文开头"既有能力（凭证池、模型路由、档位矩阵、账号体系）一律不回退"的硬约束直接冲突，而且症状极难定位 | 已修复：§3.7 改为**只改 `defaultTick()`**（两段 tick 串行 await），`shouldStartPatrol()` 改成正向三选一"或"，并给出代码级 diff |
| P0-4 | 可行性（核心功能静默失效） | §3.3.3 `keepAlive:true / maxSockets:8`、§3.4.4 lane 租约 | core 引擎的连接复用会让"每次上游调用换节点"**静默失效**：租约只覆盖建连（这是对的，流式期间不该占租约），正因如此**连接就不能复用**——keep-alive 池里的 socket 仍终结在旧节点上，切组之后复用它的请求继续从旧节点出去。于是 AC-6（多密钥轮动落在不同节点）在并发下不可复现，"看起来在工作、其实全走一个出口"，属于最难查的一类 bug | 已修复：§3.3.3 按引擎分治（builtin = 逐节点 keep-alive 复用；core = **每次租约一条新连接、禁复用**）；§3.4.4 增加 lane generation 计数器，切组即让该 lane 的 agent 失效，并加 `lanes.test.ts` 断言 |

### P1（必须在实施前收敛：会产出错误代码、漏掉错误路径或误导读文档的人）

| # | 维度 | 位置（v1） | 问题 | 落点（v2） |
|---|---|---|---|---|
| P1-1 | 完整性 | §3.8.2 `PoolSend` 改造 | `callIndex` 只有"加个参数"，没有来源定义：谁持有、初值、跨目标是否连续。两个具体后果：① 真正的 `send()` 调用点在 `sendWithHeaderTimeout()` 里（`rotation.ts:96` 与 `:102`），原文只说"内部两处调用改为 `send(apiKey, {callIndex, extraSignal})`"，实现者会漏改这个助手的签名；② `outcome.upstreamCalls`（`rotation.ts:294-295`）是**每个目标归零**的，拿它当 `callIndex` 会让"路由第 2 个目标"从 0 重新开始，于是第 1 个目标的节点又被选一次 | 已修复：§3.8.2 定义 `callIndex` = 本次客户端请求内已发出的上游调用数，计数器挂在**跨目标共享**的 `AttemptBudget` 上（`rotation.ts:32-35` 已注明该对象跨目标共享），并点明 `sendWithHeaderTimeout` 同步改签名 |
| P1-2 | 一致性 | §3.8.2 表格 `src/lib/proxy.ts` 行 vs §4.2 | 同一份文档两个结论：表格写"只改一行 `const fetchImpl = options.fetchImpl ?? fetch;`"，§4.2 写"`proxy.ts` **不改**"。真实代码 `proxy.ts:59` 已有这一行，`RelayOptions.fetchImpl` 早已存在（`relay-types.ts:16-23`）——正确答案是**零改动** | 已修复：§3.8.2 该行改为"零改动，仅确认既有形状够用"，与 §4.2 一致 |
| P1-3 | 一致性 | §3.8.2 标题 vs 表格 | 标题写"改造点三处"，表里 6 行；真实需要接出网的 `send` 闭包有 **4** 个独立位置（`relay-pool.ts:114`、`route-relay.ts:229`、`providers.ts:475` 的 `sendModelsRequest`、`provider-credentials/probe.ts`）。漏掉任何一处就是"体检/测试模型列表还在用服务器 IP"，正是用户诉求第 6 条要消除的行为 | 已修复：标题与正文改为"4 个 `send` 闭包 + 2 处类型/常量"，逐点位列出并标"漏改的后果" |
| P1-4 | 完整性 | §4.2 / §4.5 / §8 | 数量对不上：§4.2 与 §4.5 都写"§8 的 **12** 个变量/访问器"，§8 表里实际 16 条；且正文又引用了两个**没登记**的变量——`AIRPORT_CORE_LANES`（§3.4.4）、`AIRPORT_PRUNE_MISSING`（§3.6.4、§12 Q-6）。实现时按哪份名单都写不全，`env.ts` 的访问器必然缺 | 已修复：§8 补齐为 **18** 条（含新增的两条），§4.2/§4.5 的计数同步为 18 |
| P1-5 | 完整性 | §3.8.1 `allowDirectFallback` | 只定义"是否允许"，没定义"何时允许"，两种读法行为差别极大：读法 A = "计划里一个可用节点都没有时回落直连"；读法 B = "所有节点都试过且失败后再试直连"。B 会让每一次超时静默变成服务器 IP 直连（正是 Q-2 要禁止的事） | 已修复：§3.8.1 明确为唯一读法 A——**仅当计划内没有任何可用 node 候选**时在队尾追加一次 direct（`excluded.direct_fallback` 计数），"节点试过但全失败"**不**回落，继续返回 503 |
| P1-6 | 完整性 | §3.8.1 / §6.1 `pinned_node_id` | 逃生舱口没有失败路径：`pinned_node_id` 指向的节点被同步删掉 / 被停用 / 协议当前引擎不支持 / 其机场被停用时，行为空白。实现者只能各写一套（有人改成静默直连） | 已修复：§3.8.1 新增排除原因 `pinned_node_missing`，语义 = 回落池内既定轮转（**绝不**静默直连）；§6.1 给该列加 `REFERENCES airport_nodes(id) ON DELETE SET NULL`，删节点自动解绑 |
| P1-7 | 完整性 | §3.6.5 同步事务 | 同步**没有互斥**：两个管理员同时点 Sync、或巡检同步撞上手动同步时，两次 `withTransaction` 会并行写节点表与 `airport_sync_runs`（`node_count` 重算互相覆盖、`added/updated` 计数错乱）；`status='running'` 的行在进程被 kill 后永久卡住，没有任何清理路径 | 已修复：§3.6.5 增加进程内 per-airport 锁（占位失败 → `409 sync already running`）+ 僵尸行清理（`running` 超过 10 min 归 `failed`，启动时与每 tick 各扫一次） |
| P1-8 | 完整性（可用性） | §5.2 `POST /api/admin/airports/[id]/test` | 全量测速没有墙钟预算：48 节点 × 8 s 超时 ÷ 并发 4 ≈ **96 s**，必然撞上反向代理/平台超时，前端拿到的是网关超时而不是报告；同时"跑到第几个了"无表达 | 已修复：§5.2 增加 `budgetMs`（默认 20 s）与 `truncated`/`pending` 字段；定位收敛为"有界抽样"，逐节点测速走面板的 `node-test-queue.ts`（并发 3、可取消、有进度） |
| P1-9 | 完整性（状态机缺边） | §0.3、§3.4.3、§3.5.1 | `unsupported` 只有入口没有出口：core 崩溃/未装时节点被标 `unsupported` 并踢出轮动，但 core 起来之后**没有任何路径**把节点改回 `unknown`——功能"修好了却不生效"，只能靠人工逐节点 reset | 已修复：§3.4.3 新增 `resetUnsupportedNodes(engine, now)`，在 `startCore()` 成功与 `reloadCoreConfig()` 成功后调用；§3.5.1 补状态迁移表 |
| P1-10 | 一致性（契约错位） | §3.3.4 `adapt.ts` 第 2 条 | 原文让 `adapt.ts` 把响应头"随后交给既有的 `buildClientHeaders()`"。真实签名是 `buildClientHeaders(upstream: Headers, stream: boolean)`（`upstream.ts:209`），`adapt.ts` 拿不到 `stream`；而真正该调它的地方是 `proxy.ts:97`（已经这么做了）。硬塞进来会给非流式响应判成 `application/json`、给流式响应判错类型，等于双重加工 | 已修复：§3.3.4 明确 `adapt.ts` **只做忠实映射、不调 `buildClientHeaders`**；并补一条必须写进实现的事实——`accept-encoding` 已在 `STRIPPED_INBOUND_HEADERS`（`upstream.ts:27`）被剥离，所以 node 路径拿到的是未压缩体，与 fetch 路径"解压后 + 剥离 content-encoding"语义一致，加测试钉住 |
| P1-11 | 可行性（回归风险） | §3.3.3 `resetNodeAgents()` | "全局清空 + `agent.destroy()`"会销毁**在途** socket（Node 的 `Agent.destroy()` 连活跃 socket 一起断）。于是"改一条节点的备注"就会掐断所有正在流式返回的 SSE 响应，用户看到的是随机中断 | 已修复：§3.3.3 改为**按 nodeId 精确失效** + retire/空闲销毁（在途连接自然结束后再 destroy），并加 `agent.test.ts` 用例 |
| P1-12 | 完整性（测试覆盖） | §9.1 测试矩阵 vs §4.1 文件清单 | 文档自己规定"每个新增文件都必须配一个测试落点（§9.1），否则评审直接打回"，但对照下来有 7 个新增文件**没有**测试落点：`egress/subscribe/fetch.ts`（**SSRF 守卫 + 体积/超时上限**，安全模块）、`egress/patrol.ts`（配额/认领/预算）、`egress/engine.ts`（协议→引擎映射，决定 `unsupported`）、`nodes/validation.ts`（`core_name` 生成与白名单）、`nodes/repository.ts`、`nodes/crud.ts`、`airports/stats.ts`。其中前三个出错会直接变成安全事故或"节点全被排除"的线上故障 | 已修复：§9.1 的 `tests/unit/airports/` 由 8 个补到 **11** 个（新增 `fetch.test.ts` 专测 SSRF 三段判定与 3xx/超限/超时、`patrol.test.ts` 测双配额与乐观认领、`engine.test.ts` 测协议→引擎与 `unsupported` 判定；`validation`/`repository`/`crud`/`stats` 并入已有的 `crud.test.ts` + `airport-api/crud.test.ts` 与新增 `engine.test.ts`，矩阵里逐条注明归属） |

### P2（记录在案；本批顺手修正了与代码事实不符的部分，其余为实现期注意事项）

| # | 位置 | 问题 | 处理 |
|---|---|---|---|
| P2-1 | §7.1、§9.1 | `tests/ui/tier-nav.test.ts` 的真实断言是"排序后集合相等"（`:131-133`），不是"href 排序清单"；新增第 10 项要同时加进 `MEMBER_HREFS` 或 `ADMIN_ONLY_HREFS`（`nav.ts:62-135`），只改数字会红 | 顺手修正措辞 |
| P2-2 | §7.1 | 原文说对游客"落 `GuestMask`"；真实 `resolveShellAccess()`（`nav.ts:238-247`）对未登录返回 `'sign-in'`，mask 的选择在 `AuthGuard.tsx:273-278` 之后由另一分支决定 | 顺手修正措辞 |
| P2-3 | §9.1 vs AC-10 | `leaks.test.ts` 两处路径不一致（`tests/unit/airports/` 与 `tests/unit/airport-api/`） | 顺手统一为 `tests/unit/airport-api/leaks.test.ts` |
| P2-4 | §3.4.2 | lane 端口写死 19091–19094，而 §8 允许改 `AIRPORT_CORE_API_PORT` | 顺手改为派生 `API_PORT+1 .. +LANES` |
| P2-5 | §9.1、§3.7 | `AIRPORT_PATROL_BUDGET_MS` 默认 25 s 超过根 `vitest.config.ts` 的 `testTimeout: 15000` | 顺手注明测试必须注入 `budgetMs` |
| P2-6 | §6.1 `airport_sync_runs` | 只存计数不存明细，dry-run 之后无法复盘"哪几条被跳过" | 记录（可选加 `detail_json`） |
| P2-7 | §3.6.2 `params` | "白名单字段"没列清单 | 顺手给出白名单 |
| P2-8 | §3.5.3 | "与 `advanceRoundRobin` 完全同构"——该函数不存在；真实同构对象是 `provider-credentials/selection.ts` 的 `orderCredentials()`/`selectCredentialOrder()` | 顺手改正 |
| P2-9 | §3.5.3 | 多机场"交错合并"算法未定义（zip？轮转起点？长度不等时谁顺延？） | 顺手给出默认算法 |
| P2-10 | §3.8.2 `UpstreamFetchOptions.signal` | 与既有调用把 signal 放在 `init.signal` 里的写法重叠 | 顺手明确 `init.signal` 优先 |
| P2-11 | §3.10 | 告警锚点写错：`poolAlerts` 来自 `provider-credentials/pool-health.ts:60` 的 `listPoolAlerts()`，经 `/api/admin/stats` 暴露、由 `PoolAlertBanner` 渲染；`alerts/evaluator.ts` 是另一条链路 | 顺手改正 |
| P2-12 | §3.1 约束 | "沿用 `alerts/node-builtins.ts` 的**惰性加载**写法"描述的机制不准确：该文件用的是 `process.getBuiltinModule()`（`node-builtins.ts:9`），不是动态 `import()`；且它当前只加载过 `dns/https/http/crypto/net`，从未加载 `child_process`（能加载，但要写清） | 顺手改正 |
| P2-13 | §0.3、§3.9 第 7 条 | "`package.json` 目前只有 **5** 个运行时依赖"——实际是 **6** 个（`clsx`/`lucide-react`/`next`/`react`/`react-dom`/`tailwind-merge`）；`toolchain.test.ts:90-97` 只按名字断言、不锁数量 | 顺手修正数字与依据 |
| P2-14 | §4.5、§11 WP-5/WP-6 | 计数与清单不一致：§4.3 明明列了 **14** 个 `route.ts`（52+14=66 ✓），§4.5 与 WP-5 却写 13；§4.4 是 15 个新文件（10 组件 + 3 纯模块 + 1 页面 + 1 api scope），§4.5/WP-6 分别写成"10 个组件"与"11 个组件" | 顺手统一为 14 个路由 / 10 组件 + 3 纯模块 + 页面 + api scope |

### 抽查核验为**准确**的事实（用于证明其余细节可信，不必再查）

| 断言 | 证据 |
|---|---|
| API 路由数 52；`toolchain.test.ts` 用硬编码清单 + `fs.readdirSync` 双向比对 | `tests/unit/toolchain.test.ts:185`（`EXPECTED_ROUTES`）、`:240-251`（`discoverRoutes`）、`:256-257`（`toEqual` + `toHaveLength(52)`） |
| `NAV_ITEMS` 9 项，`tier-nav.test.ts:126` 断言的正是 9 | `src/components/console/nav.ts:62-135`、`tests/ui/tier-nav.test.ts:126` |
| `PoolSend = (apiKey, extraSignal?) => Promise<Response>`；`AttemptBudget` 跨目标共享；两处内部 `send()` 在 `sendWithHeaderTimeout` 内 | `provider-credentials/rotation.ts:61`、`:32-35`、`:96`、`:102` |
| `fetchImpl` 已是 `RelayOptions` 的正式字段，`proxy.ts` 已有该行 | `relay-types.ts:16-23`、`proxy.ts:59` |
| `relay-pool.ts` / `route-relay.ts` 各自的 `send` 闭包形态、`logBase` 由 `proxy.ts:64` 构造、`credentialId/credentialAttempts` 由 `relay-pool.ts:65-68` 回填 | 同文件 |
| `ADDITIVE_COLUMNS` 形状 `{table,column,definition}`（23 条）；`withTransaction`；PRAGMA 含 `foreign_keys=ON` | `src/lib/db.ts:307-314`、`:323`、`:696`、`:552-557`（注意 `:567-573` 对每条 PRAGMA 都吞异常，故属"尽力设置"→ 见 §6.3 的级联测试） |
| 现有表 15 张；`providers.id` 为 `TEXT PRIMARY KEY`；`request_logs` 已有 `route_*`/`credential_*` 六个可空列 | `src/lib/db.ts:68-305`、`:79-100`、`:157-177` |
| `createGuardedLookup` 确为导出 | `src/lib/alerts/webhook-delivery.ts:58`（问题只在它接不到 `fetch`，见 P0-2） |
| `169.254/16` 与 `fe80::/10` 恒拒绝，回环/私网受 `allowPrivate` 控制 | `src/lib/alerts/ip-guard.ts:45`、`:82`、`:61`、`:84` |
| `SEALED_COLUMNS` 存在（本设计需追加两列） | `scripts/rotate-encryption-key.mjs` |
| `credential-test-queue.ts`、`use-admin-query.ts`、`tests/ui/vitest.config.ts`、`tests/integration/vitest.config.ts` 均存在；`ui` 原语清单（`Card/CardHeader/CardTitle/CardContent/Table*/Switch/Modal/ConfirmDialog/Button/Badge/Input/Field/Select/Spinner/LoadingBlock/EmptyState/ErrorState/Drawer/Toast`）实测全在 | `src/components/ui/index.ts:8-56`、`src/components/console/`、`tests/*/vitest.config.ts` |
| 基线提交 `111820c` = 当前 HEAD | `git log --oneline -1` |
| `.claude-index/index.md` 已过期（缺 `providers/`、`credential-test-queue.ts`、`/console/providers/[id]`，且表数自相矛盾为 15/14/13） | 故 WP-9 的"重新生成"是**必需项**，不是可选项 |

---

## 0. 需求解读与取舍（先对齐"要什么"，再谈"怎么做"）

### 0.1 用户原话 → 五条能力 → 本文落点

| # | 用户原话 | 能力 | 本文落点 |
|---|---|---|---|
| 1 | 「可以导入机场的订阅链接，然后通过订阅链接去自动导入对应的机场节点」 | 订阅导入 | §3.6 订阅抓取/解析/去重/落库；§5.2 `POST /api/admin/airports` + `POST /api/admin/airports/[id]/sync`；§7.2 导入对话框（含 dry-run 报告） |
| 2 | 「这些节点用户可以去查看节点的健康状态，然后并且可以去自动测试」 | 节点健康可视化 + 手动测速 | §3.5 健康分层；§5.2 `POST /api/admin/nodes/[id]/test`、`POST /api/admin/airports/[id]/test`；§7.2 节点表 + 测试队列 |
| 3 | 「要定期自动测试节点的状态。然后这些调用的时候要，API 真正调用的时候要通过这些健康的节点去轮动进行调用」 | 定期巡检 + 真实转发走健康节点 | §3.7 巡检接入既有 60 s 心跳；§3.8 key × node 二维轮动；§3.2 完整时序 |
| 4 | 「用户可以去增删改查对应的机场以及对应的节点」 | 机场/节点 CRUD | §5.2 全套 admin 端点；§3.9 订阅 URL 与节点凭据的加密/掩码规则 |
| 5 | 「要有对应的机场节点的操作界面，类似 clash 那样，能够正确使用代理 IP 进行调用目标的模型接口提供商」 | 与现有控制台风格统一的操作界面 | §7 控制台 `/console/airports`：机场卡 + 节点表 + 引擎状态卡 + 批量操作 + 抽屉详情；Providers 页新增 Egress 卡片 |
| 6 | 「多密钥轮动的时候，能够自动在不同的机场 proxy 基础上进行调用，而不是在当前服务器的 IP 上进行调用」 | 出网（egress）与密钥轮动正交 | §3.8；`provider_egress` 绑定表（§6.1）；转发路径每次上游尝试取下一个节点 |
| 7 | 示例机场 `https://yuyun.mhlnf.cn/yuyunsvip?token=…` | 真机格式验证 | §3.6.1（**已用该链接实测**，结论见下） |

### 0.2 实测结论（本轮已执行的真机验证，直接决定解析器设计）

对示例订阅做了一次真实抓取（`node -e` + 全局 `fetch`，UA `v2rayN/6.42`），得到的事实：

- `200`，`content-type: text/plain; charset=utf-8`，正文 18 012 字符，**整体 base64（无换行包裹）**，解码后是 48 行分享链接；
- 协议分布：`vless` 33 条、`hysteria2` 15 条；**没有** `ss` / `trojan` / `vmess` / `tuic`；
- 响应头带 `subscription-userinfo: upload=78766129632; download=66499909429; total=536870912000; expire=1795405466`（≈ 364.7 GB / 500 GB，到期 2026-11-23）；
- `vless` 的查询串参数集合为 `mode,mode=multi / security=reality / encryption=none / type=tcp / flow=xtls-rprx-vision / pbk / sid / sni / servername / spx / fp=chrome`；
- **33 条 vless 只有 32 个唯一 `host:port+query` 端点，33 个名字唯一**；`hysteria2` 的**同一个端点**被重复了 15 次，其中若干条的"名字"根本不是节点名，而是套餐信息：`剩余流量：364.71 GB`、`距离下次重置剩余…`、`套餐到期：2026-11-23`。

由此确定三条**必须写进解析器**的规则，否则导入结果会被垃圾节点污染：

1. **正文形态三选一**：整体 base64（本例）／纯换行链接列表／Clash YAML（`proxies:`）。探测顺序见 §3.6.1。
2. **信息型伪节点必须丢弃**：名字命中 `/剩余流量|套餐|到期|重置|官网|流量|expire|traffic|remaining/i` 且与另一条端点重复的条目直接跳过，计入 `skipped`。
3. **按端点指纹去重**（`protocol + server + port + 凭据段 + 传输相关参数`），保留"干净名字"那条；同一端点不同名字不能变成两个节点，否则测速与轮动都会被同一台机器占满。

### 0.3 关键现实约束：Node.js 不可能自己实现 hysteria2 / vless-reality

这是本设计最重要的一次取舍，必须明写在文档里，避免下游实现者把它当成"漏做"：

- vless（尤其 `security=reality` + `flow=xtls-rprx-vision`）与 hysteria2（QUIC + 自定义拥塞控制 + 密码套件）都需要完整协议栈。用 `node:crypto`/`node:tls` 手写 QUIC 不可行，而在本仓库**新增原生依赖**（`undici` + SOCKS/HTTP 代理 dispatcher、`@httptoolkit/…`）与项目既有原则冲突：`package.json` 目前只有 **6** 个运行时依赖（v2 修正：v1 误写为 5，实际为 `clsx`/`lucide-react`/`next`/`react`/`react-dom`/`tailwind-merge`），`webhook-delivery.ts` 连 HTTP 客户端都是用 `node:https` 手写 + `createGuardedLookup()` 自建解析守卫。
- 因此本设计采用**双出网引擎**：

| 引擎 | 覆盖协议 | 实现方式 | 依赖 |
|---|---|---|---|
| `builtin`（内置拨号器） | `socks5`、`http`（含 `https` 目标，走 CONNECT） | `node:net` + `node:tls` + 自建 `Agent.createConnection` + `node:http(s).request` | **零新增依赖** |
| `core`（外部内核） | 订阅里的**全部**协议（vless+reality、hysteria2、vmess、trojan、ss、tuic…） | 由本网关**生成 mihomo（Clash.Meta）配置**、监督子进程、通过 Clash RESTful API 选择节点，并通过内核的本地 SOCKS 入站拨号 | 需要运维提供 `mihomo` 可执行文件；属于**可选能力**，未配置时功能自动降级 |

- 降级语义必须诚实：内核未启用时，`vless`/`hysteria2` 等节点落入 `health='unsupported'`、面板明示"needs the core engine"，**不会**被误报成"节点挂了"，也**不会**被选进轮动顺序。示例机场恰好 100% 是这两种协议，所以在示例上做端到端验收时**必须**启用 core（§9.3 手工验收脚本已按此写）。

### 0.4 明确不做（写进 README §13「已知限制」，防回归）

- **不做**规则分流/DNS 拦截/广告屏蔽（那是 Clash 客户端的事；本网关只需要"这一请求从哪个节点出去"）。
- **不做**多机场带宽叠加或链路聚合（一个请求只走一个节点）。
- **不做**内置代理内核的协议实现（见 §0.3）。
- **不做**把机场订阅转发给客户端（Gateway 是服务端；`ar-` Key 持有者永远不知道出口 IP）。
- **不做**订阅链接的定时"到期续订"等商业化动作，只做只读同步。
- **不做**多进程/多实例共享同一份 SQLite（既有架构已如此：`node:sqlite` 单文件 + 进程内单例）。这条同时是 §3.6.5 的同步锁与 §3.7 的巡检认领都用"进程内锁"的前提；真要多实例，两处都要换成 DB 级租约（写进 README §14 已知限制）。

---

## 1. 概述（Overview）

AragonRouter 现在的出网路径是"服务器本机 IP 直连上游"：`relay()` → `callPlainProvider()`／`relayThroughRoute()` → `fetch(url, …)`。凭证池（`provider_credentials`）解决的是**用哪把 Key**，模型路由（`model_routes`）解决的是**用哪个上游模型**，但两者都没有回答"**从哪个网络位置出去**"。对国内/受限网络下的上游（Anthropic、OpenAI 及各类中转）来说，这正是可用性的第一瓶颈：同一把 Key 从机房 IP 调用会被风控或直接超时，从机场节点调用则一切正常。

本轮新增 **Airport Egress Pool（机场节点池）**：把 Clash 生态的机场订阅变成网关的一等公民。管理员粘贴订阅链接后，网关自动抓取、解析、去重并落库成一棵"机场 → 节点"的树；节点带健康状态、延迟、冷却与最近一次检查时间，可手动或定期体检；转发时，每个上游请求从**健康节点**中按策略取一个出口，与既有的密钥轮动**正交**——于是"第 1 把 Key 从香港 01 出去、第 2 把 Key 从日本 02 出去"成为默认行为，而不是让所有请求都压在服务器 IP 上。

为了避免"文档里有、代码里没有"的功能，本设计把能力切成**两个可独立交付的引擎**：零依赖的内置拨号器（SOCKS5/HTTP 代理节点立即可用）与可选的外部内核（mihomo，覆盖 vless-reality/hysteria2 等订阅里的主流协议）。二者共享同一张节点表、同一套健康/冷却/轮动脉络，因此"换引擎"对上层转发代码、日志列与控制台界面完全透明。

控制台新增 `/console/airports` 页（`adminOnly`），沿用既有 `ui/*` 设计系统与面板分层（Panel → 子组件 + `*-copy.ts` 纯决策层 + `api/*` scope），风格与 `/console/providers` 一致：机场卡（订阅、自动同步间隔、流量/到期、最近一次同步结果）、节点表（分组、协议徽标、健康徽标、延迟、最后检查、开关）、引擎状态卡、批量操作条、节点详情抽屉。Providers 页新增一张 **Egress** 卡片，决定"这个上游走直连还是走哪个机场池、允许哪些机场、全部节点失联时是否允许回落直连"。

---

## 2. 术语与对象模型

| 术语 | 代码标识 | 含义 |
|---|---|---|
| 机场 | `airports` / `AirportPublic` | 一份订阅（一个服务商）。持有加密的订阅 URL、自动同步策略、流量/到期快照 |
| 节点 | `airport_nodes` / `AirportNodePublic` | 订阅里的一条可拨号条目。含协议、`host:port`、加密的凭据段、`sni`/`servername`、其余参数 JSON |
| 出网引擎 | `EgressEngine` = `'builtin' \| 'core'` | 谁来真正建立隧道：内置拨号器，或外部 mihomo 内核 |
| 出网计划 | `EgressPlan` | 一次客户端请求可用的节点**有序列表**（已按健康分层排序），外加 `allowDirectFallback` |
| 出网尝试 | `EgressAttempt` | 计划中的一格。`{ kind:'direct' }` 或 `{ kind:'node', node, engine }` |
| 隧道 | tunnel | `net.Socket`（SOCKS5 握手完成）或其上的 `TLSSocket` |
| lane（通道） | `core/lanes.ts` | 内核引擎的并发出口：每 lane 一个本地 SOCKS 端口 + 一个 mihomo `select` 组 |
| 出网失败 | `EgressError` | **仅指隧道建立失败**（连接被拒/超时/SOCKS 拒绝/内核未运行）。与"上游返回 4xx/5xx"严格区分 |

三类失败必须严格归因，这是本设计正确性的核心（与既有 `model_denied` 的思路同源）：

| 现象 | 归因 | 记账到 | 是否重试 |
|---|---|---|---|
| 隧道建立失败（DNS 失败、连接被拒、SOCKS 5 reply≠0、TLS 握手失败、内核 lane 不可用） | 节点 | **`airport_nodes`**（`failure_count`、`consecutive_failures`、冷却） | 换下一个节点，同一把 Key 再来一次 |
| 上游返回 401/402/403/429/5xx（隧道已通） | Key | **`provider_credentials`**（既有 `bookCredentialOutcome`，语义完全不变） | 既有逻辑：换下一把 Key |
| 上游返回 400/404/422 等"请求本身有问题" | 请求 | 都不记 | 既有逻辑：直接返回客户端 |

> 归纳成一句可测的不变量：**节点失败绝不让 Key 背锅，Key 失败绝不让节点背锅。**

---

## 3. 技术设计

### 3.1 分层架构

```
                       ┌──────────────────────────────────────────────┐
  客户端 ar- Key  ────► │ POST /api/v1/messages · /v1/chat/completions │
                       └───────────────────────┬──────────────────────┘
                                               │ authorizeClientRequest → authorizeModelAccess
                                               ▼
                                    ┌─────────────────────┐
                                    │  relay()  proxy.ts  │  （行为与今天逐字节一致）
                                    └──────┬───────┬──────┘
                       命中路由时            │       │  未命中
                     ┌──────────────────────┘       └────────────────────┐
                     ▼                                                   ▼
        ┌────────────────────────┐                        ┌──────────────────────────┐
        │ route-relay.ts         │                        │ relay-pool.ts            │
        │ 选目标 → 逐目标尝试     │                        │ 选 provider → 凭证池      │
        └───────────┬────────────┘                        └────────────┬─────────────┘
                    │  send(apiKey, ctx) → upstreamFetch(...)          │
                    └───────────────────────┬─────────────────────────┘
                                            ▼
                          ┌──────────────────────────────────────────────┐
                          │ egress/dispatch.ts  upstreamFetch(url,init)  │  ← 唯一出网入口
                          │  · resolveEgressPlan(providerId)             │
                          │  · plan.attemptAt(callIndex)                 │
                          └───────┬───────────────────────┬──────────────┘
                   direct         │                       │  node
                                  ▼                       ▼
                       ┌──────────────────┐   ┌────────────────────────────────┐
                       │ global fetch     │   │ egress/engine.ts               │
                       │ （今天的行为）    │   │  builtin → dialer/*            │
                       └──────────────────┘   │  core    → core/lanes.ts →     │
                                              │            mihomo SOCKS 入站   │
                                              └────────────┬───────────────────┘
                                                           │ Response
                          ┌────────────────────────────────┴──────────────┐
                          │ nodes/state.ts 记账（成功/失败/冷却）           │
                          │ nodes/probe.ts 体检（builtin 探测 / Clash API） │
                          │ airports/sync 订阅导入 · patrol 定期巡检        │
                          └───────────────────────────────────────────────┘
```

模块图（DAG，禁止环）：

```
egress/types  ◄── egress/nodes/{validation,repository,crud,selection,state,probe}
                      ▲           ▲
                      │           │
        egress/binding┘           └── airports/{repository,crud,sync}
                      ▲                     ▲
              egress/dispatch ──► egress/engine ──► egress/dialer/* , egress/core/*
                      ▲
        relay-pool / route-relay / provider-credentials/probe
```

约束：`egress/*` **不得** import `proxy.ts` / `route-relay.ts`（避免循环）；`egress/core/*` **不得**静态 import `node:child_process`（否则 Edge 编译期会带进 `node:` scheme 报错）。取用方式是既有的 `nodeBuiltin<T>('node:child_process')`（`src/lib/alerts/node-builtins.ts:9`，内部是 `process.getBuiltinModule()`，**不是**动态 `import()`——v2 修正，评审判定 P2-12）。注意该助手目前只被用来取过 `node:dns/https/http/crypto/net`，取 `child_process` 是首次使用，`spawn` 的类型必须显式标注（`nodeBuiltin<typeof import('node:child_process')>('node:child_process')`），并在 `egress/core/process.test.ts` 里用桩二进制证明它真的能启动子进程。

### 3.2 一次转发请求的完整时序（含 key × node 二维轮动）

以"未命中路由、provider 绑定了机场池、池里 3 把 Key、plan 里有 4 个健康节点、`key_max_attempts=3`"为例：

```
1. relay()                          → 未命中路由 → callPlainProvider()
2. pickPoolProvider('anthropic')    → provider P
3. resolveEgressPlan(P.id)          → { mode:'airport', resolve(callIndex) }
                                      内部：读 provider_egress + provider_egress_airports
                                            + airport_nodes（健康分层排序、冷却排尾）
                                            + airport_cursor（round-robin 起点，每次请求 +1）
4. sendWithCredentialPool({ send })
   第 1 次上游调用：
     ctx.callIndex = 0  → plan.resolve(0) = node HKG-01
     upstreamFetch(url, init, { egress: HKG-01 })
       builtin: net.connect → SOCKS5 CONNECT api.anthropic.com:443（域名形式，远端 DNS）
                → tls.connect({socket, servername:'api.anthropic.com'})
                → https.request({agent}) → IncomingMessage → Response
       core   : leaseLane(HKG-01) → 内核本地 SOCKS 端口 → 建连 → 立刻释放租约
     上游 401 → classifyCredentialStatus → 'invalid'
     → bookCredentialOutcome(key1)  ← 只记 Key，不动节点
   第 2 次上游调用（budget 7 → 6）：
     ctx.callIndex = 1  → plan.resolve(1) = JPN-02     ← 换了 Key，也换了出口
     上游 200 → 返回
5. 写 1 行 request_logs：status=200, attempts=2, credential_id=key2,
   egress_airport_id, egress_node_id, egress_node_name=JPN-02, egress_attempts=2
```

节点侧失败分支（同一次请求、同一把 Key）：

```
plan.resolve(0) = HKG-01
  upstreamFetch → EgressError('socks5 connect refused')
    → nodes/state.recordNodeOutcome(HKG-01, 'failure')   ← 记节点，不动 Key
    → 同一把 Key 换 plan.resolve(1) = JPN-02 重试（上限 AIRPORT_MAX_NODE_ATTEMPTS=2）
    → 仍失败：抛 EgressError 给凭证池 → 凭证池视为可重试失败换下一把 Key
    → 整池失败：客户端收到 503 + `no healthy egress node for provider "…"`
```

**预算与上限**（必须写死，避免"节点重试把上游调用数放大到不可控"）：

- `AttemptBudget.remaining` 仍由凭证池/路由持有，`RELAY_MAX_UPSTREAM_ATTEMPTS`（默认 8）不变；
- 一个"逻辑上游调用"内部最多尝试 `AIRPORT_MAX_NODE_ATTEMPTS`（默认 2）个节点；
- 因此单请求最坏上游调用数 = `8 × 2 = 16`；启动时若 `RELAY_MAX_UPSTREAM_ATTEMPTS × AIRPORT_MAX_NODE_ATTEMPTS > 32` 记一条 `console.warn`（不阻断）。

### 3.3 出网引擎 A：内置拨号器（`builtin`，零依赖）

**目标**：让 `socks5` / `http` 代理节点今天就能用，并且让 `Response` 的形状与 `fetch` **完全一致**，这样 `proxy.ts` / `route-relay.ts` 一行都不用改。

#### 3.3.1 SOCKS5 握手（`src/lib/egress/dialer/socks5.ts`）

```ts
export interface Socks5Credentials { username?: string; password?: string }

/**
 * 与 SOCKS5 代理建立到 target 的隧道。**域名地址形式**（ATYP=0x03）优先，
 * 因为远端 DNS 是"用代理 IP 而不是服务器 IP"的必要条件：本地解析会把
 * 目标域名暴露给本地 DNS，也让部分被污染域名不可达。
 */
export function openSocks5Tunnel(input: {
  proxy: { host: string; port: number };
  target: { host: string; port: number };
  credentials?: Socks5Credentials;
  signal?: AbortSignal;
  timeoutMs: number;
}): Promise<net.Socket>;
```

步骤（RFC 1928）：`0x05 0x01 0x00`（或带认证时 `0x05 0x02 0x00 0x02`）→ 校验 `0x05 0x00/0x02` → 需要认证时 `0x01 ulen uname plen passwd` 校验 `0x01 0x00` → `0x05 0x01 0x00 ATYP addr port` → 读 4 字节，`REP≠0x00` 抛 `EgressError('socks5 reply <n>')`，`REP` 到人类文案的映射表见下。

| REP | 文案（进 `last_error`） |
|---|---|
| 0x01 | general SOCKS server failure |
| 0x02 | connection not allowed by ruleset |
| 0x03 | network unreachable |
| 0x04 | host unreachable |
| 0x05 | connection refused by target |
| 0x06 | TTL expired |
| 0x07 | command not supported |
| 0x08 | address type not supported |

所有读都必须带 `timeoutMs` 与 `signal`：实现上用统一的 `readExactly(socket, n, deadline)` 助手（内部 `once('readable')` + 剩余时间 `setTimeout`），**禁止**裸 `socket.once('data')`（可能只到达半个包）。

#### 3.3.2 HTTP CONNECT 隧道（`src/lib/egress/dialer/http-connect.ts`）

`http` 类型代理对 `https` 目标用 `CONNECT host:port HTTP/1.1` + `Proxy-Authorization: Basic …`；应答 `200` 后 socket 转为隧道；`407` 抛 `EgressError('proxy authentication required')`；非 200 抛 `EgressError('proxy rejected CONNECT: <status>')`。应答解析只需读到 `\r\n\r\n`（上限 8 KiB，超出即判失败），因为此后 socket 里就是上游的 TLS 字节。

对 `http://` 目标可以走绝对 URI（无 CONNECT），但本仓库所有真实上游都是 https，实现上**统一走 CONNECT**即可，少一条分支少一处 bug（写进注释说明为什么）。

#### 3.3.3 Agent 注入（`src/lib/egress/dialer/agent.ts`）

```ts
/** builtin 引擎：每个节点一个 https.Agent（keepAlive），进程内 LRU 上限 AGENT_CACHE_MAX=32。 */
export function getNodeAgent(node: EgressNode): https.Agent;
/** core 引擎：每个 lane 一个**不复用**的连接工厂（见下）。 */
export function getLaneConnection(laneIndex: number): LaneConnection;
/** 精确失效：节点参数/凭据/端点变更，或该节点的 lane 切了组。 */
export function invalidateNodeAgent(nodeId: string): void;
export function invalidateLane(laneIndex: number): void;
export function resetNodeAgents(): void; // 引擎重启 / 全部节点删除时的兜底
```

关键实现点（评审最容易挑的地方，逐条写清）：

- `https.request` 不接受现成 socket，但它的 `agent.createConnection` 可以返回**任意已连接 socket**。因此把 `agent.createConnection` 覆写成 `(options, callback) => openTlsOverProxy(node, options).then(s => callback(null, s), e => callback(e, undefined))`。
- `servername` 必须取 **URL 的 hostname**（不是代理 host），否则证书校验失败；`options.servername` 由 Node 从 `https.request({host})` 传入，直接透传即可。
- **连接复用必须按引擎分治（v2 修正，评审判定 P0-4）**：
  - `builtin`：`keepAlive: true` + `maxSockets: 8` + `keepAliveMsecs: 10_000`。agent 以 `node.id` 为键，池里的 socket 只可能指向**同一个节点**，所以复用在语义上安全（换节点必然换 agent，也就必然换 socket）；
  - `core`：**禁止复用**。`keepAlive: false`、每次租约新建一条到 `127.0.0.1:<lanePort>` 的连接。原因必须写进注释：lane 的 `select` 切组只影响**此后新建的连接**，keep-alive 池里那条 socket 仍终结在**旧节点**上；一旦被复用，`plan.attemptAt(callIndex)` 选中的新节点就被静默绕过，AC-6（多密钥轮动落在不同节点）会"看着有日志、实际全走一个出口"。这是本设计最隐蔽的一个失败模式；
  - 由此也确定了 §3.4.4 的租约边界：租约只覆盖"建连"这一段是**正确**的（流式响应期间不该占 lane），代价就是 **core 路径必须一条连接一次用**。
- **缓存键与容量**：`builtin` 的 LRU 键是 `node.id`；容量 32 与节点数解耦（48 个节点时按最近使用淘汰），被淘汰的 agent 走 retire（见下）而不是立即 destroy。`core` 的连接按 lane 索引管理（lane 数固定为 `AIRPORT_CORE_LANES`，默认 4），不参与 LRU。
- **失效不要用全局清空（v2 修正，评审判定 P1-11）**：`agent.destroy()` 会连**在途** socket 一起销毁（Node 文档口径），所以"改一条节点的备注 → `resetNodeAgents()`"会掐断所有正在流式返回的 SSE 响应。规则改为：
  1. 节点参数/凭据变更、节点删除、lane 切组 → 调 `invalidateNodeAgent(id)` / `invalidateLane(i)`：把该 agent 标记 `retired` 并从缓存移除，**已在飞的 socket 不动**；
  2. `retired` 的 agent 在 `agent.on('free')` 或最后一个 socket 关闭后 `destroy()`；最迟在进程空闲回收时清掉；
  3. `resetNodeAgents()` 只用于"引擎重启 / 全表清空"这类确定没有在途请求的时刻。
- **不做** HTTP/2：`node:http` 只讲 1.1，上游 Anthropic 支持 1.1，够用；写进已知限制。

#### 3.3.4 请求与响应适配（`src/lib/egress/dialer/request.ts`、`adapt.ts`）

```ts
export interface NodeRequestInput {
  node: EgressNode;
  url: string;
  method: string;
  headers: Headers;
  body: string | Uint8Array | null;
  signal?: AbortSignal;
  timeoutMs: number;
}

/** 通过一个代理节点发出请求，返回与 `fetch` 同形的 Response。抛 EgressError 表示隧道失败。 */
export function requestThroughNode(input: NodeRequestInput): Promise<Response>;
```

`toWebResponse(message: http.IncomingMessage): Response` 的四条硬约束（v2：由三条扩为四条，新增第 3 条 gzip 约束）：

1. **无 body 状态码**（204/205/304）不得传 body：`new Response(body, {status:204})` 会抛 `TypeError`。复用既有 `hasNullBodyStatus()`，命中时 `message.resume()` 排空并返回 `body:null`。
2. **响应头：只做忠实映射，不在这里调 `buildClientHeaders()`（v2 修正，评审判定 P1-10）**：`IncomingMessage.headers` 会把重复头合并（`set-cookie` 变数组），构造 `Headers` 时数组用 `append`、`undefined` 跳过即可。真正剥离 `content-encoding/content-length/transfer-encoding/connection/keep-alive/set-cookie` 的地方仍然是 `proxy.ts:97` 的 `buildClientHeaders(upstream.headers, stream)`——它的签名需要 `stream`（`upstream.ts:209`），而 `adapt.ts` 拿不到这个语义位，硬塞进来只会把非流式响应判成 `application/json`、把 SSE 判错类型。**结论：`adapt.ts` 不 import `buildClientHeaders`。**
3. **不要引入 gzip 乱码（v2 新增，同 P1-10）**：`accept-encoding` 已在 `STRIPPED_INBOUND_HEADERS`（`upstream.ts:27`）里被剥离，所以走 node 路径时上游拿不到压缩协商、返回的是**未压缩**体——与 `fetch` 路径"undici 自动解压 + `buildClientHeaders` 剥掉 `content-encoding`"的最终语义一致。实现上再加一道保险：`requestThroughNode()` 构造上游请求头时显式删掉 `accept-encoding`；若上游仍然回了 `content-encoding`，按失败处理（`EgressError('upstream sent compressed body on an unnegotiated request')`）而不是把压缩流透传给客户端。`adapt.test.ts` 用"桩上游无视协商返回 gzip"的用例钉住这条。
4. **不设 `url`**：构造出来的 `Response.url` 为空串。已核对 `proxy.ts`、`route-relay.ts`、`provider-credentials/probe.ts`、`providers.ts` 全都只读 `status/statusText/headers/body/ok`，**无人读 `url`**；`tests/unit/egress/adapt.test.ts` 用一条断言把这个前提钉住。

`abort`：`signal.addEventListener('abort', () => req.destroy(new Error('aborted')))`；`timeout`：`AbortSignal.timeout` **不能**用于响应头之后的流式体（既有 `rotation.ts` 的注释已经踩过这个坑），因此这里的 `timeoutMs` 只作为 `req.setTimeout(ms)`（连接与空闲超时），并在 `TIMEOUT` 事件里 `destroy`。

流式：`Readable.toWeb(message) as ReadableStream<Uint8Array>`。SSE 逐块透传语义由既有 `proxy.ts` 的 `TransformStream` 负责，这里只需保证"不缓冲"。

### 3.4 出网引擎 B：外部内核 `mihomo`（可选能力）

#### 3.4.1 为什么是 mihomo，而不是 sing-box

- 用户需求原话是"类似 clash 那样"，机场订阅本身也是 Clash/Clash.Meta 生态；
- mihomo 提供稳定的 **Clash RESTful API**（`/version`、`/proxies`、`/proxies/{name}/delay`、`/configs`、`/connections`），恰好覆盖我们要的两件事：**选节点**、**测延迟**；
- sing-box 没有 Clash 兼容 API，需要另写一套（且 `clash_api` 是可选 experimental 特性），不在本轮范围（§0.4）。

#### 3.4.2 配置生成（`src/lib/egress/core/config.ts`）

输入 = 全部 `enabled=1` 的机场 + 其 `enabled=1` 的节点；输出 = 一份 YAML（手写模板字符串，**不引入 YAML 依赖**）：

```yaml
mixed-port: 0                     # 不用；出口只走下面按 lane 定义的 listeners
allow-lan: false
mode: rule
log-level: warning
external-controller: 127.0.0.1:19090
secret: <每次进程启动随机生成，仅进程内可见>
proxies:
  - { name: "ar-<ap8>-hkg01", type: vless, server: 1.2.3.4, port: 443, uuid: …, tls: true,
      servername: www.apple.com, reality-opts: { public-key: …, short-id: … },
      network: tcp, flow: xtls-rprx-vision, client-fingerprint: chrome, udp: false }
  - { name: "ar-<ap8>-hy2-01", type: hysteria2, server: …, port: …, password: …, sni: …,
      skip-cert-verify: true }
proxy-groups:
  - { name: "aragon-lane-0", type: select, proxies: ["ar-…hkg01", "ar-…jpn02", …] }
  - { name: "aragon-lane-1", type: select, proxies: [ … ] }
  - { name: "aragon-lane-2", … }
  - { name: "aragon-lane-3", … }
listeners:
  - { name: "aragon-lane-0", type: mixed, port: 19091, listen: 127.0.0.1, proxy: "aragon-lane-0" }
  - { name: "aragon-lane-1", type: mixed, port: 19092, listen: 127.0.0.1, proxy: "aragon-lane-1" }
  - …
rules:
  - MATCH,aragon-lane-0
```

要点：

- **`core_name` 生成规则**写在 `nodes/validation.ts`：`ar-<airportId 前 8 位>-<slug(name) 或序号>`，全局唯一（同名追加 `-2`、`-3`），落库到 `airport_nodes.core_name`，此后探测/选节点都用它，不再重算（避免"改个名字导致体检全挂"）。
- **每 lane 一个 `select` 组 + 一个 `mixed` listener**：lane 与端口一一对应，选节点只需 `PUT /proxies/aragon-lane-i {"name":"ar-…"}`，不依赖 `listeners[].proxy` 的活动切换能力（把兼容性风险降到最低，见 R-4）。
- 订阅里的 `ss`/`vmess`/`trojan`/`tuic` 同样落到 `proxies`：解析器把原始参数放在 `params_json`，生成器按协议逐字段映射（映射表 §3.6.3）。**无法映射的协议**（例如 `snell`）不写进配置，并在同步报告里标 `skipped: protocol not supported by the egress core`。

#### 3.4.3 进程监督（`src/lib/egress/core/process.ts`）

```ts
export interface CoreStatus {
  engine: 'core';
  enabled: boolean;
  running: boolean;
  version: string | null;
  binPath: string | null;
  pid: number | null;
  startedAt: number | null;
  lanes: Array<{ index: number; port: number; group: string; nodeId: string | null }>;
  lastError: string | null;
  restarts: number;
}
export function startCore(): Promise<CoreStatus>;      // 幂等：已在跑则直接返回状态
export function stopCore(): void;                      // 幂等
export function restartCore(reason: string): Promise<CoreStatus>;
export function readCoreStatus(): CoreStatus;
export function reloadCoreConfig(): Promise<CoreStatus>; // 节点集合变化后调用
```

- 单例挂 `globalThis`（`Symbol.for('aragon.egressCore')`），与 `patrol-scheduler.ts` 同一手法，热重载不会起两个内核。
- `spawn(binPath, ['-d', workDir, '-f', configPath], { windowsHide: true, stdio: ['ignore','pipe','pipe'] })`；stdout/stderr 各留最后 200 行环形缓冲（进 `CoreStatus.lastError` 的诊断片段，且经 `redactSecrets` 处理）。
- 配置变化 → 重写 `config.yaml` → 优先 `POST /configs?force=true {path}` 热加载；失败则 `restartCore()`。
- 崩溃退避：1 s → 2 s → 5 s → 15 s → 60 s（最多 6 次），超过则 `running=false` 且 `lastError='core keeps crashing'`，并把所有 `core` 节点标 `unsupported`（不是 `failing`）。
- 进程退出钩子：`process.once('exit')` + `SIGINT/SIGTERM`（Windows 上 `SIGTERM` 有限，用 `taskkill /T` 兜底不可行——改用 `child.kill()` + 500 ms 后 `kill('SIGKILL')`）。
- 二进制探测顺序：`AIRPORT_CORE_BIN`（绝对路径）→ `where/which mihomo` → `where/which clash-meta`。找不到 → `enabled=false`、`lastError='core binary not found'`，界面显示安装指引。
- **`unsupported` 必须能复位（v2 新增，评审判定 P1-9）**：崩溃/未装/被停用会把 core 节点打上 `health='unsupported'` 并踢出轮动，但"引擎好了之后谁把它们放回来"原文没写——结果是功能修好却不生效。实现：`core/process.ts` 导出 `resetUnsupportedNodes(engine: EgressEngine, now = Date.now()): number`，在 ① `startCore()` 成功（拿到版本号之后）② `reloadCoreConfig()` 成功 ③ `AIRPORT_CORE` 从 `none` 改成 `mihomo` 后的首次启动 这三处调用：`UPDATE airport_nodes SET health='unknown', consecutive_failures=0, cooldown_until=NULL, last_error=NULL WHERE health='unsupported' AND protocol IN (<该引擎支持的协议>)`，返回受影响行数并记一条 `console.info`（不含节点 IP）。反向同理：`stopCore()`/陷入 `running=false` 时把 core 节点重新标 `unsupported`（Q-11），**不**动 `failing` 与 `consecutive_failures`（它们记录的是节点自身的表现，与引擎无关）。

#### 3.4.4 lane 租约（`src/lib/egress/core/lanes.ts`）

```ts
export interface LaneLease { index: number; port: number; release(): void }

/**
 * 取得一条已切到 `node` 的 lane。租约只覆盖"隧道建立"这一小段：
 * mihomo 在 CONNECT 时就已经按组内当前选择固定了出站，连接建立后
 * 再切组不会影响它，所以流式响应期间不占租约。
 */
export function leaseLane(node: EgressNode, group: string): Promise<LaneLease>;
```

- 每 lane 一个 `Promise` 链式互斥（`Map<number, Promise<void>>`），无第三方库；
- 切组：`PUT /proxies/aragon-lane-i`，body `{ "name": coreName }`；若 lane 当前已是该节点则跳过（省一次往返）；
- **每次切组后 `invalidateLane(i)` + 递增该 lane 的 `generation`（v2 新增，评审判定 P0-4）**：切组只影响此后新建的连接，因此必须让该 lane 的连接池失效，否则下一条连接可能仍来自旧节点。`LaneLease` 带上 `generation`，`getLaneConnection(laneIndex)` 在 generation 变化时换新工厂；这是"每次上游调用换节点"在 core 引擎上的**正确性前提**，不是性能优化；
- 取得 lane 后立即用 `builtin` 的 SOCKS5 拨号器连 `127.0.0.1:<lanePort>`（**复用**同一份拨号代码，`host` 是回环，此时 `target.host` 用域名形式即可让内核远端解析）；
- 全部 lane 忙：等待队列上限 `AIRPORT_CORE_LANES × 4`，超过抛 `EgressError('all egress lanes are busy')`（快速失败优于排队到超时）。

#### 3.4.5 Clash API 客户端（`src/lib/egress/core/api.ts`）

```ts
export function coreVersion(): Promise<{ version: string } | null>;
export function coreProxies(): Promise<Record<string, { type: string; now: string }>>;
export function coreDelay(name: string, url: string, timeoutMs: number): Promise<number>; // ms
export function coreSelect(group: string, name: string): Promise<void>;
```

用全局 `fetch`（回环、无代理），`Authorization: Bearer <secret>`，5 s 超时。**注意**：这里**不能**走 `upstreamFetch`，否则会自己套自己。

### 3.5 健康、冷却与轮动顺序

#### 3.5.1 健康取值

`health TEXT CHECK (health IN ('unknown','ok','degraded','failing','unsupported'))`

| 值 | 含义 | 进入轮动的层 |
|---|---|---|
| `unknown` | 从未探测 | 第 1 层（当作可用，符合"新导入即可用"的直觉） |
| `ok` | 最近一次成功且延迟 < `AIRPORT_SLOW_MS`（默认 1500 ms） | 第 1 层 |
| `degraded` | 成功但延迟 ≥ 阈值 | 第 2 层 |
| `failing` | 连续失败 ≥ 1（冷却期由 `cooldown_until` 独立表达） | 第 3 层 |
| `unsupported` | 当前引擎无法拨号该协议 | **不参与**，界面明示 |

状态迁移（v2 新增，评审判定 P1-9；写成 `tests/unit/airports/state.test.ts` 的用例）：

| 从 | 到 | 触发 |
|---|---|---|
| 任意 | `unsupported` | 当前引擎无法拨号该协议（导入时判定）、core 停止/崩溃、`AIRPORT_CORE` 被关掉 |
| `unsupported` | `unknown` | `resetUnsupportedNodes()`：core 启动成功 / 配置热加载成功（只复位"该引擎支持的协议"，不碰 `failing` 与 `consecutive_failures`） |
| `unknown`/`ok`/`degraded` | `failing` | 隧道建立失败（`consecutive_failures += 1`，进冷却） |
| `failing` | `ok`/`degraded` | 一次成功（`consecutive_failures = 0`，清 `cooldown_until`/`last_error`） |

冷却阶梯（`nodes/state.ts`，镜像 `model_routes` 的 30 s/2 min/5 min）：

```ts
export const NODE_COOLDOWN_FIRST_MS = 60_000;
export const NODE_COOLDOWN_SECOND_MS = 5 * 60_000;
export const NODE_COOLDOWN_REPEAT_MS = 15 * 60_000;
export function nodeCooldownForFailures(failures: number): number;
```

`AIRPORT_SLOW_MS` 之外还有一个"软降级"信号：`last_latency_ms` 只用于排序展示，**不**参与加权（避免引入第二套排序语义）。

#### 3.5.2 排序（`nodes/selection.ts`，与 `provider-credentials/selection.ts` 同构）

```ts
export interface NodeStub {
  id: string; airportId: string; position: number; health: NodeHealth;
  cooldownUntil: number | null; consecutiveFailures: number; enabled: boolean;
  engine: EgressEngine; protocol: string; lastLatencyMs: number | null;
}
export type NodeStrategy = 'failover' | 'round-robin' | 'random';
export function orderNodes(input: {
  stubs: readonly NodeStub[]; strategy: NodeStrategy; cursor: number;
  now: number; rng?: () => number;
}): { ordered: NodeStub[]; normal: number };
```

四层（顺序即优先级，且"冷却中的节点被重排、永不剔除"，与既有凭证池语义一致）：

1. `normal`：`health ∈ {ok, unknown}` 且未冷却 —— 策略（failover / round-robin / random）只作用于这一层；
2. `degraded`：`health='degraded'` 且未冷却，按 `lastLatencyMs` 升序；
3. `observation`：`health='failing'` 但冷却已过，按 `consecutive_failures` 升序；
4. `cooling`：`cooldown_until > now`，按 `cooldown_until` 升序（最先恢复的在前）。

`unsupported`、`enabled=0`、机场 `enabled=0` 在**取候选**阶段就被 WHERE 排掉（不进入排序）。

#### 3.5.3 游标

`airport_cursor(airport_id, scope, cursor, state, updated_at)`，`scope='egress'`。`round-robin` 每次**客户端请求**推进一次（不是每次尝试），只有 `normal` 非空才推进 —— 与 `provider-credentials/selection.ts` 的 `orderCredentials()` / `selectCredentialOrder()`（`OrderInput` → `{ordered, normal}`）完全同构，游标推进沿用同一套"只有第 1 层非空才 +1"的判据。

多机场绑定（`provider_egress_airports`）时，候选集合是各机场候选的**交错合并**，游标记在各自机场上，避免"一个大机场挤掉小机场"。交错算法（v2 明确，评审判定 P2-9，避免实现者各自发明）：

1. 按 `provider_egress_airports.position` 升序取出各机场的有序候选，得到 `lists[]`；
2. 第 k 轮从第 `k mod lists.length` 个列表取一个（轮转起点由 `airport_cursor` 的 `cursor mod lists.length` 决定，保证两次请求的起点不同）；
3. 某个列表先取空 → 它从后续轮次中退出，其余列表继续按原相对顺序补齐（不打断剩余顺序）；
4. `pinnedNodeId` 命中时直接短路成单元素列表（见 §3.8.1）。


### 3.6 订阅导入

#### 3.6.1 抓取（`src/lib/egress/subscribe/fetch.ts`）

```ts
export interface SubscriptionFetchResult {
  body: string;
  contentType: string | null;
  userinfo: SubscriptionUserInfo | null;  // 从 subscription-userinfo 头解析
  bytes: number;
  /** 3xx 也算失败，但原因要能区分（见下面第 4 条）。 */
  redirectLocation: string | null;
}
/** 测试注入点。生产实现是 node:https + createGuardedLookup（见第 3 条）。 */
export type SubscriptionTransport = (url: string, guard: TransportGuard) => Promise<SubscriptionFetchResult>;
export async function fetchSubscription(
  url: string,
  transport?: SubscriptionTransport,
): Promise<SubscriptionFetchResult>;
```

> **为什么这里不用 `fetch`（v2 修正，评审判定 P0-2）**：订阅抓取必须做**线级** SSRF 守卫，而守卫的唯一可靠挂点是 `node:http(s).request` 的 `lookup` 选项。全局 `fetch()`（undici）**没有** `lookup` 选项，`createGuardedLookup()` 接不上去；改成"先 `dns.lookup` 判一次再 `fetch`"则留出一段 TOCTOU 窗口（解析两次），并把守卫退化成"建议"。因此本文件与 `alerts/webhook-delivery.ts`（`node:https` + `createGuardedLookup`，零依赖）保持同一手法，注入点从 `fetchImpl` 改为 `transport`。

安全规则（与 `alerts/webhook-delivery.ts` 同源的守卫，**必须**逐条实现）：

1. 只接受 `https:`（`AIRPORT_ALLOW_PRIVATE=1` 时额外允许 `http:`，供自建面板/本机测试）；
2. URL 长度 ≤ 2048，禁 `#fragment`，禁用户名/口令内嵌（`url.username` 非空即拒绝）；
3. **SSRF 守卫（v2 重写，评审判定 P0-2）**：分两段，且**必须**用 `node:https` 的 `lookup` 钩子，而不是 `fetch`：
   - **第一段（字面量）**：`url.hostname` 被 `node:net` 的 `isIP()` 判定为 IP（v4 或 v6）时，直接 `isBlockedAddress(hostname, { allowPrivate })`，返回 `true` 即拒绝。**注意**：`isBlockedAddress` 对**非 IP 字符串一律返回 `true`**（fail-closed），所以**绝不能**用它判域名——那样每个订阅都会被拒；
   - **第二段（解析结果）**：域名交给 `createGuardedLookup(allowPrivate)`（`alerts/webhook-delivery.ts:58` 的导出，**直接 import，不复制**）作为 `https.request({ lookup })` 的解析器：它内部对 `dns.lookup` 返回的**每一个**地址调用 `isBlockedAddress`，命中即让请求以 `ENOTFOUND`/守卫错误失败，因此"解析→校验→连接"用的是同一份结果，没有 TOCTOU 窗口；
   - 该守卫的覆盖面（已核对 `alerts/ip-guard.ts`）：IPv4 私有段/回环/CGNAT 受 `allowPrivate` 控制，`0.0.0.0/8`、`169.254/16`、`224/4` 与 `fe80::/10`、`ff00::/8` **恒拒绝**，IPv4-mapped 与 NAT64 会拆出内层 v4 再判；`0x7f.1` 这类非标准写法被 `isIP()` 判为"非 IP"→ 走第二段解析，仍被拦；
4. 不跟随重定向：`node:https` 天然不跟随（与 `webhook-delivery.ts` 一致）。任何 `status >= 300 && status < 400` 一律失败，并把 `location` 只写进 `redirectLocation` 供诊断（**不**自动追、**不**把 location 原样回显给前端，避免变成开放重定向/探测面），文案 `subscription URL returned a redirect`；
5. 体积上限 `AIRPORT_SUBSCRIPTION_MAX_BYTES`（默认 2 MiB）：在 `data` 事件里累计字节数，一旦超限立刻 `req.destroy()` 并按失败处理（**不**先收到内存里再判断，也**不**用 `response.text()`/`res.on('end')` 拼完整串）；
6. 超时 `AIRPORT_SYNC_TIMEOUT_MS`（默认 15 s），UA 固定 `AragonRouter/0.1 (+subscription-sync)`；
7. 错误信息必须脱敏：订阅 URL 带 token，**任何**返回给前端的文本都要先过 `redactSecrets(text, [url, token])`（实现用一个 `redactSubscriptionUrl()` 助手把 `token=` 之后的值替换成 `[redacted]`）。

`subscription-userinfo` 解析：

```ts
export interface SubscriptionUserInfo {
  uploadBytes: number | null; downloadBytes: number | null;
  totalBytes: number | null; expiresAt: number | null; // expire 是秒级 unix
}
```

#### 3.6.2 格式探测与解析（`src/lib/egress/subscribe/parse.ts`）

```ts
export type AirportProtocol =
  | 'vless' | 'vmess' | 'trojan' | 'ss' | 'hysteria2' | 'tuic' | 'socks5' | 'http';

export interface ParsedNode {
  name: string;
  protocol: AirportProtocol;
  server: string;
  port: number;
  /** 凭据段：vless/trojan/ss 的 uuid 或密码，hysteria2 的密码，socks5/http 的 user:pass */
  credential: string | null;
  transport: string | null;      // tcp | ws | grpc | http | quic
  security: string | null;       // tls | reality | none
  sni: string | null;
  /** 其余查询参数（pbk/sid/fp/flow/type/mode/…），原样保留 */
  params: Record<string, string>;
  /** 命中信息型伪节点（流量/到期/剩余…）时为 true，由调用方决定丢弃 */
  informational: boolean;
}

export interface ParseReport {
  nodes: ParsedNode[];
  skipped: Array<{ line: string; reason: string }>; // line 已裁剪到 120 字符
  format: 'base64-links' | 'links' | 'clash-yaml' | 'clash-yaml-unsupported';
}

export function parseSubscription(body: string): ParseReport;
```

探测顺序（**实测形态驱动的固定顺序**，不可随意调整）：

> `params` 白名单（v2 补充，评审判定 P2-7）：只有这些键进 `params_json`——`type` `mode` `security` `encryption` `flow` `pbk` `sid` `spx` `fp` `sni` `servername` `host` `path` `scy` `aid` `method` `insecure` `alpn` `allowInsecure` `obfs` `obfs-password` `plugin` `congestion-controller` `udp-relay-mode` `reduce-rtt`。其余键（含任何 `token=`/`password=` 形状的）**丢弃**，并在解析报告里只记一次 `skipped: {reason:'unsupported param keys dropped'}` 的计数（不记键值，避免把凭据写进日志）。这条与 §3.9 第 2 条（凭据只进 `credential_enc`）配合，保证 `params_json` 永不含明文凭据。

1. 去掉首尾空白与 BOM。若正文含 `proxies:` 顶层键 → 走 Clash YAML 分支（简易行解析，仅支持 `proxies:` 下的 `- {…}` 或 `- name: …` 块，见 §3.6.3 的映射表；YAML 解析出错时返回 `format='clash-yaml-unsupported'` 并把 `skipped` 填上原因，**绝不**静默丢成空列表）；
2. 否则若 `/^[A-Za-z0-9+/=\r\n]+$/` 且解码后含 `://` → base64 分支（同时兼容 `-`/`_` 的 URL-safe 变体）；
3. 否则按行解析 `scheme://…`（纯链接列表）；
4. 三者都不中 → `skipped=[{line: body.slice(0,120), reason:'unrecognized subscription format'}]`，`nodes=[]`，由 `sync` 判 `status='failed'`。

链接解析要点（逐协议写清，避免实现者猜）：

- `vless://<uuid>@<host>:<port>?<params>#<name>`：`uuid` = userinfo；`params` 全部保留；`security=reality` 时 `sni` 取 `sni` 或 `servername`；`sni` 字段单独冗余存一份（生成 core 配置时要用）；
- `vmess://<base64(json)>`：`{v,ps,add,port,id,aid,scy,net,type,host,path,tls,sni,alpn,fp}` → 映射到同名字段；
- `trojan://<password>@<host>:<port>?<params>#<name>`；
- `ss://`：既支持 `ss://base64(method:pass)@host:port#name`，也支持整体 base64 的 SIP002 变体；
- `hysteria2://` / `hy2://`：`<password>@<host>:<port>?sni=&insecure=1#<name>`（实测形如 `hysteria2://edb6ee6a-…@a6.mhlnf.cn:41391?sni=www.bing.com&insecure=1#剩余流量：364.71 GB`）；
- `tuic://<uuid>:<password>@host:port?…`；
- `socks5://user:pass@host:port#name`、`http://user:pass@host:port#name`（手工添加节点时也用这两个 scheme，面板上填表即可）。

名字解码：`decodeURIComponent(name)` 失败时回退原串；名字裁剪到 120 字符；**空名字**用 `<protocol>-<host>:<port>` 兜底。

`informational` 判定（§0.2 的结论）：`/剩余流量|套餐|到期|重置|官网|距离下次|流量|expire|traffic|remaining/i.test(name)`。

#### 3.6.3 Clash YAML 与 core 协议映射（`src/lib/egress/subscribe/clash.ts`）

提供两个纯函数，均无 IO：

```ts
/** 从 Clash 配置文本里取出 proxies 列表（只做行级解析，够用、可测、无依赖）。 */
export function parseClashProxies(body: string): { proxies: Record<string, unknown>[]; error: string | null };
/** 把一个 Clash proxy 映射成 ParsedNode；协议不支持时返回 reason。 */
export function clashProxyToNode(proxy: Record<string, unknown>): { node: ParsedNode } | { reason: string };
```

协议 → core 字段映射（`core/config.ts` 使用同一张表，测试对读）：

| `protocol` | core `type` | 必填字段 | 来源 |
|---|---|---|---|
| `vless` | `vless` | `uuid`, `server`, `port`, `network`, `tls`, `servername`, `reality-opts.public-key`, `reality-opts.short-id`, `flow`, `client-fingerprint` | `credential` + `params.{type,pbk,sid,flow,fp,sni/servername}` |
| `vmess` | `vmess` | `uuid`, `alterId`, `cipher`, `network`, `ws-opts.path` | `credential` + `params.{aid,scy,path,host}` |
| `trojan` | `trojan` | `password`, `sni`, `skip-cert-verify` | `credential` + `params.{sni,insecure}` |
| `ss` | `ss` | `cipher`, `password` | `params.method` + `credential` |
| `hysteria2` | `hysteria2` | `password`, `sni`, `skip-cert-verify` | `credential` + `params.{sni,insecure}` |
| `tuic` | `tuic` | `uuid`, `password`, `sni` | `credential`（`uuid:password`）+ `params` |
| `socks5`/`http` | —— | 不进 core，走 builtin | 自身 |

#### 3.6.4 指纹与去重（`src/lib/egress/subscribe/fingerprint.ts`）

```ts
export function nodeFingerprint(node: ParsedNode): string; // sha256 hex，稳定且不含名字
```

输入拼接顺序固定：`protocol|server|port|credential|transport|security|sni|sortedParams(排除 ps/name/remarks)`。**名字被排除在外**，因为订阅服务商的节点名会随流量/到期信息漂移（实测同一端点 15 个不同名字）。

去重规则（同步阶段）：

1. 本次解析结果内部先按指纹去重：保留 `informational=false` 的那条；都干净则保留**第一条**；都被判为信息型则整条丢弃（计入 `skipped`）；
2. 再与库里既有行按 `UNIQUE(airport_id, fingerprint)` 对齐：命中则 `updated`（更新 `name`（仅当新名字更"干净"）、`core_name`（仅当为空或协议变更）、`params_json`、`enabled` 保持管理员设置**不变**）；未命中则 `added`；
3. 库里有、本次没有的行 → 依 `AIRPORT_PRUNE_MISSING`（`mark` 默认 / `delete`）：`mark` 写 `missing_since=now` 且 `enabled=0`（行保留，历史日志与事件仍可解读），下次同步回来时清 `missing_since` 并**不自动重新启用**（写进 UI 提示）。

#### 3.6.5 同步事务（`src/lib/egress/subscribe/sync.ts`）

```ts
export interface SyncOptions {
  airportId: string; actor: string; dryRun?: boolean; now?: number;
  transport?: SubscriptionTransport;   // 测试注入（见 §3.6.1）
}
export interface SyncReport {
  runId: string; status: 'ok' | 'failed' | 'partial';
  added: number; updated: number; removed: number; unchanged: number; skipped: number;
  nodes: Array<{ fingerprint: string; name: string; action: 'add' | 'update' | 'remove' | 'keep' | 'skip'; reason?: string }>;
  userinfo: SubscriptionUserInfo | null;
  error: string | null;
  durationMs: number;
}
export async function syncAirport(options: SyncOptions): Promise<SyncReport>;
```

- `dryRun` 只做解析 + 对比，不写节点表，但**写**一条 `airport_sync_runs(mode='dry-run')`（否则"点了预览却什么都没留"无法排查）；
- 落库在 `withTransaction` 内：新节点按 `position = 当前最大 + 1` 追加；`airport.node_count` 由 `COUNT(*)` 重算（不累加，杜绝漂移）；`last_sync_at/status/error/run_id` 一次写全；`traffic_*`/`subscription_expires_at` 来自 `userinfo`；
- 部分成功（解析若干但库写入失败）必须**整体回滚**并把 `status='failed'`（宁可本次全失败，也不要半新半旧的节点表）；
- 同步完成且节点集合有变化时调用 `reloadCoreConfig()`（core 引擎启用时），失败不影响同步结果（只记 `console.warn`）。
- **并发互斥（v2 新增，评审判定 P1-7）**：`syncAirport()` 第一件事是抢一个**进程内**的 per-airport 锁（`Map<airportId, true>`，与 `patrol.ts` 的认领同一手法，不引第三方库）。抢不到 → 直接抛 `AirportSyncBusyError`，HTTP 面映射 `409 {error:{message:'a sync for this airport is already running'}}`。理由：手动同步与巡检同步会撞车，两次并行 `withTransaction` 会让 `node_count` 互相覆盖、`added/updated` 计数错乱；跨进程的多实例共享同一份 SQLite 是本文明确不支持的形态（见 §0.4/README 已知限制），所以进程内锁足够。
- **僵尸行清理（同 P1-7）**：进程被 kill 时 `airport_sync_runs.status='running'` 的行会永久卡住。`runEgressPatrolTick()` 每个 tick 与 `startCore()` 同级启动钩子里各扫一次：`UPDATE airport_sync_runs SET status='failed', error='interrupted', finished_at=? WHERE status='running' AND started_at < ?`（阈值 10 min），并把对应 `airports.last_sync_status` 落成 `failed`。

### 3.7 定期同步与定期体检

复用现有 `patrol-scheduler.ts` 的 60 s 心跳（**不新增定时器**），在同一 tick 内追加两个遍历：

```ts
// src/lib/egress/patrol.ts
export interface EgressPatrolOptions {
  now?: number; budgetMs?: number; concurrency?: number;
  probe?: (node: AirportNodeRow) => Promise<NodeProbeResult>; // 测试注入
  sync?: (airportId: string) => Promise<SyncReport>;          // 测试注入
}
export function runEgressPatrolTick(options?: EgressPatrolOptions): Promise<EgressPatrolSummary>;
export function runAirportProbeNow(airportId: string, options?: { limit?: number }): Promise<AirportProbeSummary>;
```

- **定期同步**：`enabled=1 AND auto_sync=1 AND (last_sync_at IS NULL OR last_sync_at + sync_interval_min*60000 <= now)`，每 tick 最多 1 个机场（订阅抓取是慢 IO，串行且不阻塞体检）；
- **定期体检**：每 tick 选 `AIRPORT_PATROL_BATCH`（默认 12）个节点，分配规则镜像凭证巡检的"复验/巡视"双配额：一半给"最久未检查的"（防静默腐烂）、一半给"`failing` 且冷却已过的"（防误判长期不恢复）；
- 先 `claim` 再探测：`last_checked_at = now` 在**开始前**写入（用一条 `UPDATE ... WHERE id=? AND (last_checked_at IS NULL OR last_checked_at < ?)` 做**乐观认领**，`changes=0` 说明别的进程正在做，跳过），避免多进程重复探测（与 `patrol-state.ts` 的 `claimRound` 同一手法）；
- 总预算 `AIRPORT_PATROL_BUDGET_MS`（默认 25 s），并发 `AIRPORT_PATROL_CONCURRENCY`（默认 4）；超预算即停，剩下的留给下一 tick；
- `AIRPORT_PATROL=off` 关闭体检（同步也一并关闭），与 `CREDENTIAL_PATROL=off` 语义一致；
- **心跳入口改造（v2 重写，评审判定 P0-3）**：**不要**动 `shouldStartPatrol()` 的"或"语义，也不新增第二个定时器。真实实现（`patrol-scheduler.ts:52-97`）：`beat()` 里 `if (state.running) return` → `await tick()` → `void alerts()`（**不 await、且在守卫之外**）；`shouldStartPatrol()` = `NEXT_RUNTIME==='nodejs' && 非构建期 && (CREDENTIAL_PATROL==='on' || POOL_ALERTS==='on')`。因此最小侵入的改法是**只扩 `defaultTick()`**，并让它从两项"或"扩成三项"或"：

  ```ts
  // src/lib/provider-credentials/patrol-scheduler.ts（唯一改动点）
  async function defaultTick(): Promise<void> {
    if (getCredentialPatrolMode() === 'on') await runPatrolTick();
    if (getAirportPatrolMode() === 'on') await runEgressPatrolTick();   // 新增，串行
  }

  export function shouldStartPatrol(env: NodeJS.ProcessEnv = process.env): boolean {
    if (env.NEXT_RUNTIME !== 'nodejs') return false;
    if (env.NEXT_PHASE === 'phase-production-build') return false;
    return (
      getCredentialPatrolMode() === 'on' ||
      getPoolAlertsMode() === 'on' ||
      getAirportPatrolMode() === 'on'      // 新增，必须是“或”
    );
  }
  ```

  **为什么不能写成"与"（评审判定 P0-3）**：把 `getAirportPatrolMode() === 'on'` 串成 `shouldStartPatrol()` 的**与条件**之后，运维只要设 `AIRPORT_PATROL=off`，**凭证巡检与池告警会一起停摆**——这是既有能力回退，与本文开头的硬约束直接冲突，且症状只在特定配置下出现、极难定位。
- 两段 tick 仍**串行**并共享同一个 `running` 守卫（避免两轮同时打满出口）。**预算之和必须留在心跳之内**：凭证巡检预算 + `AIRPORT_PATROL_BUDGET_MS`（默认 25 s）应 < `PATROL_HEARTBEAT_MS`（60 s），否则下一 beat 会被 `running` 守卫吞掉、体检饥饿；启动时若 `AIRPORT_PATROL_BUDGET_MS > 35_000` 记一条 `console.warn`。
- **测试注入点**：`SchedulerOptions` 增 `egressTick?: () => Promise<unknown>`（与既有 `tick`/`alerts` 注入同款）。必须注入可判定的短 tick——根 `vitest.config.ts` 的 `testTimeout` 是 15 s，真等 25 s 预算会把测试直接判超时（评审判定 P2-5）。

### 3.8 与凭证池 / 模型路由的合成

#### 3.8.1 出网计划解析（`src/lib/egress/binding.ts`）

```ts
export interface EgressPlan {
  mode: 'direct' | 'airport';
  /** 有序候选；索引即 callIndex 取模（超出即回到队首，保证 8 次尝试也有节点可用）。 */
  attemptAt(callIndex: number): EgressAttempt;
  /** 所有节点都已用尽/不可用时是否允许回落直连。 */
  allowDirectFallback: boolean;
  /** 诊断用：进入计划的节点数、被排除的原因计数。 */
  summary: { nodes: number; excluded: Record<string, number> };
}
export function resolveEgressPlan(providerId: string, now?: number): EgressPlan;
export function previewEgressPlan(providerId: string, now?: number): EgressPlanPreview; // 面板试运行，零副作用
```

- `mode='direct'`（默认）→ `attemptAt()` 恒为 `{kind:'direct'}`，**今天的行为逐字节不变**；
- `mode='airport'` → 顺序 = `provider_egress_airports.position` 升序 × 各机场 `orderNodes()` 结果的交错合并；
- 排除原因（计数进 `summary.excluded`，面板展示）：`node_disabled`、`airport_disabled`、`protocol_unsupported`、`core_unavailable`、`no_nodes`、`pinned_node_missing`；
- **`pinnedNodeId` 的失败路径（v2 新增，评审判定 P1-6）**：`pinned_node_id` 指向的节点可能已被同步删除、被停用、协议当前引擎不支持、或其机场被停用。四种情形统一记 `pinned_node_missing`，语义 = **回落池内既定轮转**（仍受 `allowDirectFallback` 约束，**绝不**因为 pin 失效就直连）；同时 `previewEgressPlan()` 的 `summary` 里给出 `pinnedMissing: true`，面板在 Providers 行的 tooltip 上提示 "pinned node is gone, falling back to the pool"。DB 侧该列带 `ON DELETE SET NULL`（§6.1），所以"节点被删"通常连 pin 都没了，`pinned_node_missing` 主要用于"停用/协议不支持"两种。
- **`allowDirectFallback` 的精确语义（v2 明确，评审判定 P1-5）**：只有**一种**读法成立——
  - `0`（默认）且计划内**没有任何**可用 node 候选 → `attemptAt()` 抛 `EgressError('no healthy egress node for provider "…"')` → 客户端收 `503` + `code:'no_egress_node'`。**这是安全默认**：绑定了机场却悄悄回落到服务器 IP，会静默破坏用户"不要用本机 IP"的核心诉求（§0.4、Q-2）；
  - `1` 且计划内**没有任何**可用 node 候选 → 在候选列表**队尾**追加**一次** `{kind:'direct'}`，`summary.excluded.direct_fallback = 1`，日志 `egress_attempts` 记该次尝试；
  - **两种取值下，"有候选但试过全失败"都不回落直连**：仍是 503（并已把失败节点记进冷却）。区别只在"池子空不空"，不在"池子里的节点好不好"。这条必须写成 `binding.test.ts` 的三个用例（空池×0、空池×1、非空池但全失败×1），否则实现者极易把 fallback 理解成"最后一次兜底"。

#### 3.8.2 转发路径改造（最小侵入：4 个 `send` 闭包 + 2 处类型/常量）

> v2 修正：原标题写"三处"，与下表 6 行不符，也与真实代码不符。真实需要接出网的点位是 **4 个各自独立的 `send` 闭包**（`relay-pool.ts:114`、`route-relay.ts:229`、`providers.ts:475` 的 `sendModelsRequest`、`provider-credentials/probe.ts`），加上 `PoolSend` 类型与 `AttemptBudget` 计数器 2 处。**漏掉任何一处，就意味着"测 Key / 拉模型列表"还在用服务器 IP**——正是用户诉求第 6 条要消除的行为（评审判定 P1-3）。

```ts
// src/lib/egress/dispatch.ts
export interface UpstreamFetchOptions {
  fetchImpl?: typeof fetch;              // 测试注入；缺省为全局 fetch
  egress?: EgressAttempt;                // 缺省 {kind:'direct'}（今天的行为）
  /** 缺省取 init.signal —— 既有调用（relay-pool.ts:121）把 signal 放在 init 里，二者都要认。 */
  signal?: AbortSignal | null;
  timeoutMs?: number;                    // 缺省 getRelayTimeoutMs()，与 fetch 路径一致
}
export async function upstreamFetch(
  url: string, init: RequestInit, options?: UpstreamFetchOptions,
): Promise<Response>;
```

- `egress.kind === 'direct'` → `(options.fetchImpl ?? fetch)(url, init)`，**与今天完全相同**；
- `egress.kind === 'node'` → `requestThroughNode(...)`（builtin）或 `core/lanes` + `requestThroughNode`（core，localhost）；
- 三种失败面：`EgressError`（隧道失败，可换节点）、普通 `Error`（保持既有 `describeFetchError` 语义）、正常 `Response`；
- **signal 来源（v2 明确，评审判定 P2-10）**：`options.signal ?? init.signal ?? null`。既有 4 个调用点都把合并好的 signal 放在 `init.signal` 里，node 路径必须照读，否则"客户端断开"在代理路径上不生效（表现是请求继续跑到超时）。

改造点与改动量（都要保留既有"失败分类"代码，不做重写）：

| 文件 | 改动 |
|---|---|
| `src/lib/provider-credentials/rotation.ts` | `PoolSend` 由 `(apiKey: string, extraSignal?: AbortSignal)` 改为 `(apiKey: string, ctx: PoolSendContext)`，`PoolSendContext = { callIndex: number; extraSignal?: AbortSignal }`。**真正的两处 `send()` 调用在 `sendWithHeaderTimeout(send, apiKey, headersMs)` 内部**（`:96` / `:102`），所以该助手的签名同步改为 `sendWithHeaderTimeout(send, apiKey, ctx, headersMs)`——原文只写"内部两处调用改为 …"会让实现者漏改这个助手，`tsc` 才会告诉他（评审判定 P1-1） |
| `src/lib/provider-credentials/rotation.ts`（`AttemptBudget`） | 增可选 `calls?: number` 计数（该对象已是"每个客户端请求一份、跨 route target 共享"的，见 `:32-35`）。主循环在**每次真正发上游调用前**取 `const ctx = { callIndex: budget.calls ?? 0 }` 再 `budget.calls = ctx.callIndex + 1`。**不要拿 `outcome.upstreamCalls` 当 callIndex**：它每个目标归零，会让路由第 2 个目标又从节点 0 开始（评审判定 P1-1） |
| `src/lib/relay-pool.ts` | `callPlainProvider()` 先 `resolveEgressPlan(provider.id)`，`send` 内做"节点重试循环"（`AIRPORT_MAX_NODE_ATTEMPTS`），把 `egressNodeId/airportId/attempts` 写进 `logBase` |
| `src/lib/route-relay.ts` | `attemptRouteTarget()` 同上（每个目标是不同 provider，因此每个目标各自一份 plan） |
| `src/lib/proxy.ts` | **零改动（v2 修正，评审判定 P1-2）**：`const fetchImpl = options.fetchImpl ?? fetch;` 早在 `proxy.ts:59` 就存在，`RelayOptions.fetchImpl` 也是正式字段（`relay-types.ts:16-23`），`relayThroughRoute` 已经透传它。v1 在 §3.8.2 写"只改一行"、在 §4.2 写"不改"，两处矛盾；以"零改动"为准，实现时只需跑既有测试证明没动 |
| `src/lib/provider-credentials/probe.ts` | 体检 Key 也必须走节点（否则"测 Key"这一步会泄漏服务器 IP）。新增可选 `egress?: EgressAttempt` 入参，默认 `{kind:'direct'}` 保证既有测试与旧调用不变。**漏改后果**：面板上"Test key"成功但出口仍是服务器 IP，用户以为已经挂上机场 |
| `src/lib/providers.ts` | `testProvider`/`testProviderPool` 与私有 `sendModelsRequest`（`:475`）同样接受可选 egress。**漏改后果**：`POST /api/admin/models/sync` 与连通性探测全走服务器 IP |

节点重试循环（写在 `relay-pool.ts` 的一个私有函数里，≤ 60 行）：

```ts
async function sendThroughPlan(plan, budgetLeft, callIndex, sendOnce) {
  const limit = Math.max(1, getAirportMaxNodeAttempts());
  let lastError: unknown = null;
  for (let i = 0; i < limit; i += 1) {
    const attempt = plan.attemptAt(callIndex + i);
    try {
      const response = await sendOnce(attempt);
      recordEgressSuccess(attempt);   // 只对 node 记账，direct 跳过
      return { response, attempt, nodeAttempts: i + 1 };
    } catch (error) {
      if (!(error instanceof EgressError)) throw error;
      recordEgressFailure(attempt, error);  // 冷却阶梯 + last_error
      lastError = error;
    }
  }
  throw lastError ?? new EgressError('no egress attempt available');
}
```

`callIndex` 与节点重试的关系（v2 补充，写进注释避免二义）：`attemptAt(callIndex + i)` —— 节点重试**消耗候选槽位**但不消耗 `budget.remaining`；下一次凭证尝试拿到的 `callIndex` 已由 `budget.calls` 推进 1，因此"第 1 把 Key 从节点 0/1 出去都失败 → 第 2 把 Key 从节点 2 出去"是自然结果，不需要额外机制。`{kind:'direct'}` 的尝试不记账（`recordEgressSuccess/Failure` 对 direct 直接返回）。

### 3.9 安全与合规

1. **订阅 URL 是凭据**：`subscription_url_enc`（`seal()`，AES-256-GCM，复用 `lib/crypto.ts`）+ `subscription_url_hint`（`https://host/path?token=[redacted]`）。API **永不**回明文；`PATCH` 不带 `subscriptionUrl` 即保留原值（与 `providers` 的 `apiKey` 同款约定）。
2. **节点凭据同样加密**：`credential_enc` + `credential_hint`（掩码后 4 位）。列表接口不解密，详情接口也不解密（只在拨号时 `openCredentialText()` 解一次）。
3. **不泄漏服务端 IP**：绑定机场后默认禁止直连回落（§3.8.1）；`request_logs` 只记节点名与机场 id（不记节点 IP，避免"日志泄露出口"）。
4. **脱敏**：订阅 token、节点凭据、代理口令全部进 `redactSecrets` 的 secrets 数组（`upstream.ts` 已有实现），覆盖日志、面板 message、CSV 导出。
5. **SSRF**：§3.6.1 第 3 条；`AIRPORT_ALLOW_PRIVATE=1` 只放开"回环/私网"，`169.254/16` 与 `fe80::/10` 永远拒绝（与 `ip-guard.ts` 现有分级一致）。
6. **管理员only**：整个 `/api/admin/airports/**`、`/api/admin/nodes/**`、`/api/admin/egress/**` 都走 `withAdmin`；member/游客一律 401/403，且拒绝体里**不含**任何节点字段（`tests/unit/airport-api/guards.test.ts` 逐方法扫）。
7. **不新增运行时依赖**：`package.json` 运行时依赖保持 **6** 个（`clsx` / `lucide-react` / `next` / `react` / `react-dom` / `tailwind-merge`，v2 修正：v1 误写为 5）；`toolchain.test.ts:90-97` 是按名字断言、不锁数量，所以本设计只需保证不新增名字即可。

### 3.10 观测

- `request_logs` 增 4 列：`egress_airport_id`、`egress_node_id`、`egress_node_name`、`egress_attempts`（均 nullable；旧行 `NULL` 表示"直连/无此概念"）。
- `RequestLogDetail` 增可选字段 `egressAirportId?`、`egressNodeId?`、`egressNodeName?`、`egressAttempts?`；**仅 admin DTO 携带**，member 的 `/api/me/logs` 不返回（与 `credentialId` 同一策略：成员不该知道出口拓扑）。
- 日志页新增一列 "Egress"（admin），显示 `airport name / node name`，点击可按机场过滤（`GET /api/admin/logs?egressAirportId=…`）。
- Overview 的 `poolAlerts` 之外新增 `egressAlerts`：某机场 `healthy=0` 且 `nodes>0` → `{level:'depleted', airportId, name}`。**锚点（v2 修正，评审判定 P2-11）**：`poolAlerts` 不是来自 `alerts/evaluator.ts`，而是 `src/lib/provider-credentials/pool-health.ts:60` 的 `listPoolAlerts()`，由 `GET /api/admin/stats` 拼成 `{...computeStats(range), poolAlerts}`、前端 `PoolAlertBanner` 渲染。`egressAlerts` 照同一形状加入 `/api/admin/stats` 的响应并在同一个 banner 里出第二条（新增 `EgressAlertBanner` 或复用同一组件 + 数据源），不要往 `alerts/evaluator.ts` 的 webhook 链路里塞（那条链路是"推送到外部"的，语义不同）。

---

## 4. 文件 / 模块变更计划

> 约定：`新增` = 本次创建；`改` = 修改既有文件。每个新增文件都必须配一个测试落点（§9.1），否则评审直接打回。

### 4.1 服务端内核（`src/lib/egress/`，新增 29 个文件）

| 文件 | 状态 | 意图 |
|---|---|---|
| `egress/types.ts` | 新增 | 领域类型：`EgressEngine`、`EgressNode`、`EgressAttempt`、`EgressError`、`NodeHealth`、`AirportProtocol`、`EgressPlan` |
| `egress/index.ts` | 新增 | barrel，只重导出（不承载逻辑，不 import 兄弟模块） |
| `egress/dispatch.ts` | 新增 | **唯一出网入口** `upstreamFetch()`：direct / builtin / core 三分支 |
| `egress/engine.ts` | 新增 | 引擎选择：协议 → 引擎映射、`core` 是否可用、`protocol_unsupported` 判定 |
| `egress/binding.ts` | 新增 | `resolveEgressPlan()` / `previewEgressPlan()`：provider → 有序节点计划 |
| `egress/patrol.ts` | 新增 | 定期同步 + 定期体检一轮（配额、认领、预算、并发） |
| `egress/dialer/socks5.ts` | 新增 | SOCKS5 握手（含认证、REP 映射、域名地址形式） |
| `egress/dialer/http-connect.ts` | 新增 | HTTP `CONNECT` 隧道（含 `Proxy-Authorization`、8 KiB 应答上限） |
| `egress/dialer/agent.ts` | 新增 | `getNodeAgent()`（builtin，LRU 32）+ `getLaneConnection()`（core，**禁复用**）+ `invalidateNodeAgent()`/`invalidateLane()` 精确失效 + `resetNodeAgents()` 兜底 |
| `egress/dialer/request.ts` | 新增 | `requestThroughNode()`：`node:http(s).request` + abort/timeout |
| `egress/dialer/adapt.ts` | 新增 | `toWebResponse()`：`IncomingMessage` → `Response`（无 body 状态码、重复头、不设 url） |
| `egress/core/config.ts` | 新增 | 生成 mihomo `config.yaml`（proxies/select 组/lane listeners/rules） |
| `egress/core/process.ts` | 新增 | 子进程监督：spawn/退避重启/热加载/停止/状态单例 |
| `egress/core/api.ts` | 新增 | Clash API 客户端（version/proxies/delay/select） |
| `egress/core/lanes.ts` | 新增 | lane 租约：互斥、切组、队列上限 |
| `egress/nodes/validation.ts` | 新增 | 节点校验与归一：协议白名单、port、`core_name` 生成、`params` 白名单、凭据掩码 |
| `egress/nodes/repository.ts` | 新增 | 行类型 ↔ DTO、列表/筛选/分页、`core_name` 唯一性检查、候选查询 |
| `egress/nodes/crud.ts` | 新增 | 手工增删改节点、批量启停/删除、`resetNodeAgents()` 与 `reloadCoreConfig()` 挂钩 |
| `egress/nodes/selection.ts` | 新增 | 四层排序 + 三种策略 + 游标推进（`airport_cursor`） |
| `egress/nodes/state.ts` | 新增 | 成功/失败记账、冷却阶梯、`resetNodeHealth()`、`describeNodeFailure()` |
| `egress/nodes/probe.ts` | 新增 | 两种探测：builtin（隧道 + `GET probeUrl`）、core（`/proxies/{name}/delay`） |
| `egress/subscribe/fetch.ts` | 新增 | 订阅抓取：`node:https` + `createGuardedLookup` 的线级 SSRF 守卫、体积/超时上限、3xx 拒绝、`subscription-userinfo` 解析（**不用 `fetch`**，见 §3.6.1） |
| `egress/subscribe/parse.ts` | 新增 | 三格式探测 + 六协议链接解析 + 信息型伪节点标记 |
| `egress/subscribe/clash.ts` | 新增 | Clash YAML 行级解析 + `clashProxyToNode()` 映射 |
| `egress/subscribe/fingerprint.ts` | 新增 | 端点指纹（排除名字） |
| `egress/subscribe/sync.ts` | 新增 | 同步事务、diff、`airport_sync_runs`、`node_count` 重算 |
| `egress/airports/repository.ts` | 新增 | 机场行 ↔ DTO、列表（含健康汇总）、`requireAirport()` |
| `egress/airports/crud.ts` | 新增 | 机场增删改查、URL 加密/掩码、`deleteAirport()`（级联 + 清 agent/重载 core） |
| `egress/airports/stats.ts` | 新增 | 机场级健康汇总（`healthy/degraded/failing/unsupported/cooling` 一条 SQL） |

> 体量提示：`repository.ts` / `crud.ts` 预计各 300–450 行，`parse.ts` 预计 350–420 行，均低于 1000 行阈值；若 `parse.ts` 超过 450 行，按协议再拆 `parse-links.ts` / `parse-ss.ts`（§11 的 WP-2 备注）。

### 4.2 既有服务端文件（改）

| 文件 | 改动 |
|---|---|
| `src/lib/db.ts` | `SCHEMA_DDL` 追加 6 张表与索引；`ADDITIVE_COLUMNS` 追加 `request_logs` 4 列；`ADDITIVE_COLUMN_INDEXES` 追加 `idx_request_logs_egress_airport` |
| `src/lib/types.ts` | 追加 `AirportPublic`、`AirportNodePublic`、`NodeHealth`、`EgressEngine`、`AirportSyncRun`、`ProviderEgressPublic`、`EgressStatusPayload`；`RequestLogPublic`/`RequestLogDetail`（在 `logs.ts`）追加 4 个可选字段 |
| `src/lib/logs.ts` | `insertRequestLog` 增 4 列；`toPublic` 增 4 个可选字段；`ListLogsOptions` 增 `egressAirportId`/`egressNodeId` 过滤；`RelayLogBase`/`RelayLogDraft` 增 4 个可空字段 |
| `src/lib/env.ts` | 追加 §8 的 **18** 个访问器 + `ConfigurationError` 校验（数值范围、路径）。数值类一律走 `Math.min/Math.max` 夹紧（与 `getMaxUpstreamAttempts()` 在 `env.ts:157-162` 的写法同款），`AIRPORT_CORE_WORK_DIR` 做路径归一（相对路径按 `process.cwd()` 解析，与 `resolveDatabaseFile` 同口径） |
| `src/lib/provider-credentials/rotation.ts` | `PoolSendContext`（`callIndex`/`extraSignal`）+ `AttemptBudget.calls?` 计数器；`sendWithHeaderTimeout()` 与它内部两处 `send()` 调用同步改签名（详见 §3.8.2） |
| `src/lib/relay-pool.ts` | 取 plan、节点重试循环、`EgressError` → `503`、log 落 4 列 |
| `src/lib/route-relay.ts` | 同上（按目标 provider 各取 plan） |
| `src/lib/provider-credentials/probe.ts` | 可选 `egress` 入参（默认直连） |
| `src/lib/providers.ts` | `testProvider`/`testProviderPool` 接受可选 `egress` |
| `src/lib/provider-credentials/patrol-scheduler.ts` | **只改 `defaultTick()` 与 `shouldStartPatrol()`**：前者串行追加 `await runEgressPatrolTick()`（受 `AIRPORT_PATROL` 控制），后者从两项"或"扩成三项"或"；`beat()` 与 `running` 守卫不动（详见 §3.7 与评审判定 P0-3） |
| `src/instrumentation.ts` | 启动时按需 `startCore()`（`AIRPORT_CORE≠none` 且 `NEXT_RUNTIME==='nodejs'`），失败只 warn |

> `src/lib/proxy.ts` **不改**（评审点：本设计刻意让 route-relay / relay-pool 承担出网选择，`proxy.ts` 的逻辑一行不动）。

### 4.3 新增 API 路由（14 个 `route.ts` + 1 个 `_shared.ts`）

| 文件 | 意图 |
|---|---|
| `src/app/api/admin/airports/route.ts` | `GET` 机场列表（含健康汇总）/ `POST` 新建（可选即时同步） |
| `src/app/api/admin/airports/[id]/route.ts` | `GET` / `PATCH`（名称、URL、开关、自动同步间隔）/ `DELETE`（级联节点，204） |
| `src/app/api/admin/airports/[id]/sync/route.ts` | `POST` 立即同步（`{dryRun?:boolean}`，返回 `SyncReport`） |
| `src/app/api/admin/airports/[id]/nodes/route.ts` | `GET` 节点列表（筛选/搜索/游标）/ `POST` 手工加节点 |
| `src/app/api/admin/airports/[id]/test/route.ts` | `POST` 全量测速（`{limit?, onlyEnabled?}`，返回汇总） |
| `src/app/api/admin/airports/[id]/runs/route.ts` | `GET` 同步历史（新到旧，`limit` ≤ 50） |
| `src/app/api/admin/airports/[id]/egress-preview/route.ts` | `GET` 出网计划试运行（零副作用，供面板"Preview egress"） |
| `src/app/api/admin/nodes/[nodeId]/route.ts` | `GET` / `PATCH`（`name`/`enabled`/`note`/`position`）/ `DELETE` |
| `src/app/api/admin/nodes/[nodeId]/test/route.ts` | `POST` 单节点测速（在途重复 → 409） |
| `src/app/api/admin/nodes/bulk/route.ts` | `POST` 批量启用/禁用/删除（≤ 500，`{action, ids}`） |
| `src/app/api/admin/nodes/ids/route.ts` | `GET` 按筛选取全部节点 id（"选中全部 N 条"） |
| `src/app/api/admin/egress/status/route.ts` | `GET` 引擎状态（core 是否运行、版本、lane、二进制路径、最近错误） |
| `src/app/api/admin/egress/restart/route.ts` | `POST` 重载/重启内核（幂等，返回新状态） |
| `src/app/api/admin/providers/[id]/egress/route.ts` | `GET` / `PUT` provider 的出网绑定（mode/strategy/airports/pinned/allowDirectFallback） |
| `src/app/api/admin/airports/_shared.ts` | 该目录的共享管线：`guardAirports()`（域错误映射）、`actionContext()`、`requireAirportOr404()` |

> 路由总数由 **52 → 66**（14 个新 `route.ts`），`tests/unit/toolchain.test.ts` 的清单与 `toHaveLength(52)` 必须同步更新（§9.1 已列为强制项）。

### 4.4 控制台（新增 15 个文件 + 改 5 个）

| 文件 | 状态 | 意图 |
|---|---|---|
| `src/app/console/airports/page.tsx` | 新增 | `/console/airports` 页壳（`AirportsPanel`） |
| `src/components/console/airports/AirportsPanel.tsx` | 新增 | 面板编排：机场列表 + 引擎状态卡 + 导入/编辑对话框 + 节点区 |
| `src/components/console/airports/AirportListTable.tsx` | 新增 | 纯展示机场表（名称、订阅 host、节点数/健康数、自动同步、最近同步、开关、操作） |
| `src/components/console/airports/AirportFormDialog.tsx` | 新增 | 新建/编辑机场（名称、订阅 URL、自动同步、间隔、`Save & sync` 复选） |
| `src/components/console/airports/SyncReportDialog.tsx` | 新增 | 同步/预览报告：added/updated/removed/skipped 计数 + 前 N 条明细 + 流量/到期快照 |
| `src/components/console/airports/NodeTable.tsx` | 新增 | 节点表：分组、协议徽标、`host:port`、健康徽标、延迟、最后检查、开关、单测、删除 |
| `src/components/console/airports/NodeFilterBar.tsx` | 新增 | 搜索 + 机场/协议/健康/仅启用过滤 + "仅显示不健康" 快捷开关 |
| `src/components/console/airports/NodeDetailDialog.tsx` | 新增 | 节点详情/编辑（名称、开关、备注、只读参数表含 `sni`/`pbx`/`fp`、最近 10 次检查） |
| `src/components/console/airports/NodeBulkBar.tsx` | 新增 | 批量条：已选 N 条 → 启用/禁用/测速/删除（含"选中全部 M 条"） |
| `src/components/console/airports/EgressEngineCard.tsx` | 新增 | 引擎状态卡：`builtin`/`core`、二进制路径、版本、lane 端口表、Restart 按钮 |
| `src/components/console/airports/ProviderEgressDialog.tsx` | 新增 | Providers 页的 Egress 绑定对话框（mode、机场多选+排序、策略、允许直连回落） |
| `src/components/console/airports/airport-copy.ts` | 新增 | 无 DOM 决策层：健康徽标文案/tone、协议标签、同步结果描述、失败描述、`describeEgressSummary()` |
| `src/components/console/airports/node-form.ts` | 新增 | 纯逻辑：节点表单 ↔ payload、`host:port` 校验、`scheme://` 手工粘贴解析（复用服务端规则的前端镜像） |
| `src/components/console/airports/node-test-queue.ts` | 新增 | 测速调度器：并发 3、可取消、进度回调（镜像 `credential-test-queue.ts`） |
| `src/components/console/nav.ts` | 改 | 新增 `Airports` 项（`Globe2` 图标、`adminOnly: true`、`hint: 'Airport subscriptions and egress nodes'`），插在 `Providers` 之后（`NAV_ITEMS` 9 → 10） |
| `src/components/console/types.ts` | 改 | 追加 `AirportPublic`/`AirportNodePublic`/`NodeHealth`/`AirportSyncReport`/`ProviderEgressPublic`/`EgressStatusPayload` 的本地转写（**不** import `src/lib`） |
| `src/components/console/api/airports.ts` | 新增 | 新 scope 文件：`listAirports`/`getAirport`/`createAirport`/`updateAirport`/`deleteAirport`/`syncAirport`/`listAirportNodes`/`createAirportNode`/`updateAirportNode`/`deleteAirportNode`/`testAirportNode`/`testAirport`/`bulkAirportNodes`/`listAirportNodeIds`/`getEgressStatus`/`restartEgressCore`/`getProviderEgress`/`putProviderEgress`/`listSyncRuns`/`previewEgress` |
| `src/components/console/api/index.ts` | 改 | 重导出 `./airports` 的全部名字（barrel 只做重导出，唯一 `fetch` 仍在 `transport.ts`） |
| `src/components/console/ProvidersPanel.tsx` | 改 | provider 行增 "Egress" 列（`Direct` / `Airport: HK-1 +2`），行操作增 `Egress…` 打开 `ProviderEgressDialog` |
| `src/components/console/LogTable.tsx` | 改 | admin 视图增 "Egress" 列（`node name` + `airport` title），详情抽屉增 4 行 |

### 4.5 文档 / 配置 / 索引

| 文件 | 改动 |
|---|---|
| `README.md` | 新增 **§14 机场节点池与出网（Airport Egress）**：能力边界、两种引擎、环境变量、端点表、curl 示例、真机验收步骤、故障排查、已知限制（并把 §13 的"已知限制"补一条"不做规则分流"） |
| `.env.example` | 追加 §8 的 **18** 个变量（全部注释说明默认值与作用，与 README §14 同源） |
| `.claude-index/index.md` | 重新生成（新增 4 个目录、**14 个路由**、13 个 `console/airports/` 组件与纯模块 + 1 个页面 + 1 个 api scope、**6 张表**；v2 修正计数，评审判定 P2-14） |
| `docs/plans/airport-egress-pool/spec.md` | 本文件 |
| `docs/plans/airport-egress-pool/acceptance/` | 验收清单落地后由实现轮补充（与 `provider-credential-pool/acceptance/` 同构） |

---

## 5. 接口设计（REST）

### 5.1 通用约定（与既有契约完全一致）

- 统一信封：`{data}` / `{data, nextCursor}` / `{error:{message}}`（`api-helpers.ts`）；
- 守卫：`withAdmin`（游客 401、member 403）；handler 内 `throw` 域错误由 `mapDomainError` 映射 400/404/403/500；
- 每个 `route.ts` 都声明 `export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';`（`toolchain.test.ts` 有强制校验）；
- `DELETE` 恒 `204`；不存在的 id 与越权 id 一律 `404`（不做存在性预言机）；
- 分页：`limit`（默认 50 / 上限 200）+ `cursor`（`"<created_at>|<id>"`），与日志/凭证池同款；
- 所有时间戳在 DTO 里是 ISO 字符串（`new Date(ms).toISOString()`），与 `CredentialPublic`/`RequestLogPublic` 一致。

### 5.2 端点表

| 方法 | 路径 | 请求 | 响应 `data` |
|---|---|---|---|
| `GET` | `/api/admin/airports` | `?search=&enabled=&limit=&cursor=` | `{data: AirportPublic[], nextCursor}`，每项含 `summary:{nodes,healthy,degraded,failing,unsupported,cooling}` |
| `POST` | `/api/admin/airports` | `{name, subscriptionUrl, autoSync?, syncIntervalMin?, enabled?, syncNow?}` | `201 {data: {airport, sync?}}`（`syncNow` 时附带首次同步报告） |
| `GET` | `/api/admin/airports/[id]` | — | `{data: AirportPublic}` |
| `PATCH` | `/api/admin/airports/[id]` | 任意子集 `{name, subscriptionUrl, enabled, autoSync, syncIntervalMin}` | `{data: AirportPublic}`（省略 `subscriptionUrl` = 保留） |
| `DELETE` | `/api/admin/airports/[id]` | — | `204`（节点级联删除，provider 绑定同时清理） |
| `POST` | `/api/admin/airports/[id]/sync` | `{dryRun?: boolean}` | `{data: SyncReport}`（`dryRun` 不写节点，但留一条 run） |
| `GET` | `/api/admin/airports/[id]/runs` | `?limit=` | `{data: AirportSyncRun[]}`（新到旧） |
| `GET` | `/api/admin/airports/[id]/nodes` | `?search=&health=&protocol=&enabled=&limit=&cursor=` | `{data: AirportNodePublic[], nextCursor}` |
| `POST` | `/api/admin/airports/[id]/nodes` | `{name, protocol, server, port, credential?, params?, transport?, security?, sni?, enabled?}` | `201 {data: AirportNodePublic}`（`source='manual'`） |
| `POST` | `/api/admin/airports/[id]/test` | `{limit?: number, onlyEnabled?: boolean, onlyUnhealthy?: boolean, budgetMs?: number}` | `{data: {tested, ok, failed, skipped, truncated, pending, durationMs, results: [{nodeId, name, ok, latencyMs, health, message}]}}`（`budgetMs` 默认 20 000、上限 30 000；到点即返回 `truncated:true` + 剩余条数 `pending`，见 §9.2 AC-3 与评审判定 P1-8） |
| `GET` | `/api/admin/airports/[id]/egress-preview` | `?providerId=` | `{data: EgressPlanPreview}`（`ordered:[{nodeId,name,airport,health,latencyMs}], excluded:{reason:count}, allowDirectFallback}`） |
| `GET` | `/api/admin/nodes/[nodeId]` | — | `{data: AirportNodePublic}` |
| `PATCH` | `/api/admin/nodes/[nodeId]` | `{name?, enabled?, note?, position?}` | `{data: AirportNodePublic}` |
| `DELETE` | `/api/admin/nodes/[nodeId]` | — | `204` |
| `POST` | `/api/admin/nodes/[nodeId]/test` | — | `{data: {ok, latencyMs, health, message, checkedAt}}`；在途重复 → `409 conflict: a test for this node is already running` |
| `POST` | `/api/admin/nodes/bulk` | `{action: 'enable'|'disable'|'delete', ids: string[]}`（≤ 500） | `{data: {affected: number}}`；`ids` 超限 `400` |
| `GET` | `/api/admin/nodes/ids` | 与节点列表同款筛选参数 | `{data: {ids: string[], total, truncated}}` |
| `GET` | `/api/admin/egress/status` | — | `{data: EgressStatusPayload}` |
| `POST` | `/api/admin/egress/restart` | `{reason?: string}` | `{data: EgressStatusPayload}`（未启用 core → `409 egress core is not enabled`） |
| `GET` | `/api/admin/providers/[id]/egress` | — | `{data: ProviderEgressPublic}` |
| `PUT` | `/api/admin/providers/[id]/egress` | `{mode, strategy?, airportIds?: string[], pinnedNodeId?, allowDirectFallback?}` | `{data: ProviderEgressPublic}`（校验：`mode='airport'` 时 `airportIds` 非空且全部存在，否则 400） |

失败语义补充：

- 订阅抓取失败 → `502 {error:{message:'subscription fetch failed: <脱敏原因>'}}`（不是 500：这是上游问题，不是网关 bug）；
- 订阅格式无法识别 → `400 {error:{message:'unrecognized subscription format'}}`；
- 节点协议当前引擎不支持 → 创建/导入**成功**（`health='unsupported'`），不报错（订阅里混着协议是常态）；
- 机场名唯一冲突 → `400 {error:{message:'an airport with that name already exists'}}`（判定来源见 §6.4：DB 唯一索引 + 应用层预检）；
- 同一机场已有同步在跑 → `409 {error:{message:'a sync for this airport is already running'}}`（进程内 per-airport 锁，见 §3.6.5 与评审判定 P1-7）；
- 单节点测速重复入队 → `409 {error:{message:'a test for this node is already running'}}`；
- 转发侧全池不可用 → `503 {error:{message:'no healthy egress node for provider "<id>"'}}`，`code:'no_egress_node'`（这是 `/api/v1` 的错误信封，与 admin 面无关，见 §3.8.1）。

### 5.3 关键 DTO 形状

```ts
export interface AirportPublic {
  id: string; name: string; enabled: boolean; autoSync: boolean;
  syncIntervalMin: number;
  subscriptionUrlHint: string;             // https://host/path?token=[redacted]
  lastSyncAt: string | null;
  lastSyncStatus: 'ok' | 'failed' | 'partial' | null;
  lastSyncError: string | null;
  traffic: { uploadBytes: number|null; downloadBytes: number|null; totalBytes: number|null } | null;
  expiresAt: string | null;
  nodeCount: number;
  summary: { nodes: number; healthy: number; degraded: number; failing: number;
             unsupported: number; cooling: number };
  createdAt: string; updatedAt: string;
}

export interface AirportNodePublic {
  id: string; airportId: string; airportName: string;
  name: string; groupName: string | null;
  protocol: AirportProtocol; server: string; port: number;
  transport: string | null; security: string | null; sni: string | null;
  credentialHint: string | null;               // 只回掩码
  params: Record<string, string> | null;       // 白名单字段，无凭据
  coreName: string | null;                      // core 引擎里的名字
  engine: EgressEngine | 'unsupported';         // 当前引擎能否拨号
  source: 'subscription' | 'manual';
  enabled: boolean; position: number;
  health: NodeHealth; consecutiveFailures: number;
  cooldownUntil: string | null; lastLatencyMs: number | null;
  lastCheckedAt: string | null; lastOkAt: string | null; lastError: string | null;
  missingSince: string | null;
  createdAt: string; updatedAt: string;
}

export interface ProviderEgressPublic {
  providerId: string; mode: 'direct' | 'airport';
  strategy: 'failover' | 'round-robin' | 'random';
  airports: Array<{ id: string; name: string; position: number; nodeCount: number; healthy: number }>;
  pinnedNodeId: string | null; pinnedNodeName: string | null;
  allowDirectFallback: boolean; updatedAt: string;
}

export interface EgressStatusPayload {
  engine: 'builtin' | 'core';
  core: { enabled: boolean; running: boolean; version: string | null; binPath: string | null;
          pid: number | null; startedAt: string | null; restarts: number; lastError: string | null;
          lanes: Array<{ index: number; port: number; group: string; nodeId: string | null }> };
  builtin: { protocols: string[] };            // ['socks5','http','https']
  probe: { url: string; timeoutMs: number };
  nodes: { total: number; supported: number; unsupported: number };
}
```

### 5.4 控制台客户端 scope（`api/airports.ts`）

- 复用 `adminRequest()`（`transport.ts`），**不新增 fetch**；
- 每个函数都要做严格形状归一化：非对象 / 缺字段 → `throw new ApiError('…unexpected response shape', 0, 'protocol')`，与 `routes.ts` 同款；
- 查询串构造集中在 `buildNodesQuery()` / `buildAirportsQuery()`（纯函数，便于单测），不放散在组件里；
- 401 → 已有 `session-expiry` 信号（自动）；403 → `describeApiFailure()` 转"需要管理员"文案。

### 5.5 与 `/api/v1` 的关系

**完全不变**：客户端协议、鉴权、模型列表、错误信封、SSE 分帧全部不动。出网只影响"上游请求从哪个 socket 出去"，对客户端不可观测（除延迟/可用性变好）。这条是硬约束：`tests/unit/relay-routing/*` 与 `tests/unit/routing/*` 必须在零改动下全绿（只有 `request_logs` 多 4 个可空列，DTO 明确为可选字段，不会破坏既有断言）。


---

## 6. 数据模型

### 6.1 新增表（6 张，与现有 15 张表同库、同 `SCHEMA_DDL` 内联、幂等）

```sql
-- 机场（一份订阅）
CREATE TABLE IF NOT EXISTS airports (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  subscription_url_enc TEXT NOT NULL,          -- AES-256-GCM（lib/crypto.seal）
  subscription_url_hint TEXT NOT NULL,         -- https://host/path?token=[redacted]
  enabled INTEGER NOT NULL DEFAULT 1,
  auto_sync INTEGER NOT NULL DEFAULT 1,
  sync_interval_min INTEGER NOT NULL DEFAULT 360
    CHECK (sync_interval_min BETWEEN 15 AND 10080),
  last_sync_at INTEGER,
  last_sync_status TEXT CHECK (last_sync_status IN ('ok','failed','partial') OR last_sync_status IS NULL),
  last_sync_error TEXT,
  last_sync_run_id TEXT,
  node_count INTEGER NOT NULL DEFAULT 0,
  traffic_upload_bytes INTEGER,
  traffic_download_bytes INTEGER,
  traffic_total_bytes INTEGER,
  subscription_expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_airports_name ON airports (name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_airports_sync_due ON airports (enabled, auto_sync, last_sync_at);

-- 节点
CREATE TABLE IF NOT EXISTS airport_nodes (
  id TEXT PRIMARY KEY,
  airport_id TEXT NOT NULL REFERENCES airports (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  group_name TEXT,
  protocol TEXT NOT NULL,
  server TEXT NOT NULL,
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  transport TEXT,
  security TEXT,
  sni TEXT,
  credential_enc TEXT,                          -- seal()；socks5/http 的 user:pass 也在这里
  credential_hint TEXT,
  params_json TEXT,                             -- 白名单参数，绝不含凭据
  core_name TEXT,                               -- mihomo 内的唯一名（ar-<ap8>-<slug>）
  fingerprint TEXT NOT NULL,                    -- sha256(protocol|server|port|cred|transport|security|sni|params)
  source TEXT NOT NULL DEFAULT 'subscription'
    CHECK (source IN ('subscription','manual')),
  note TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  health TEXT NOT NULL DEFAULT 'unknown'
    CHECK (health IN ('unknown','ok','degraded','failing','unsupported')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  cooldown_until INTEGER,
  last_latency_ms INTEGER,
  last_checked_at INTEGER,
  last_ok_at INTEGER,
  last_error TEXT,
  last_probe_source TEXT
    CHECK (last_probe_source IN ('builtin','core','manual','traffic') OR last_probe_source IS NULL),
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  missing_since INTEGER,                        -- 订阅本次没给（mark 策略）
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (airport_id, fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_airport_nodes_pool
  ON airport_nodes (airport_id, enabled, position, id);
CREATE INDEX IF NOT EXISTS idx_airport_nodes_health
  ON airport_nodes (airport_id, health, cooldown_until);
CREATE INDEX IF NOT EXISTS idx_airport_nodes_patrol
  ON airport_nodes (enabled, last_checked_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_airport_nodes_core_name
  ON airport_nodes (core_name) WHERE core_name IS NOT NULL;

-- 同步运行记录（dry-run 也留痕）
CREATE TABLE IF NOT EXISTS airport_sync_runs (
  id TEXT PRIMARY KEY,
  airport_id TEXT NOT NULL REFERENCES airports (id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('running','ok','failed','partial')),
  mode TEXT NOT NULL CHECK (mode IN ('dry-run','apply')),
  added INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  unchanged INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  actor TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_airport_sync_runs_airport
  ON airport_sync_runs (airport_id, started_at DESC);

-- 轮转游标（按机场）
CREATE TABLE IF NOT EXISTS airport_cursor (
  airport_id TEXT NOT NULL REFERENCES airports (id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0,
  state TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (airport_id, scope)
);

-- provider 的出网绑定（1:1）
CREATE TABLE IF NOT EXISTS provider_egress (
  provider_id TEXT PRIMARY KEY REFERENCES providers (id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'direct' CHECK (mode IN ('direct','airport')),
  strategy TEXT NOT NULL DEFAULT 'round-robin'
    CHECK (strategy IN ('failover','round-robin','random')),
  pinned_node_id TEXT REFERENCES airport_nodes (id) ON DELETE SET NULL,
  allow_direct_fallback INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- provider ↔ 机场（N:N，顺序 = failover 优先级）
CREATE TABLE IF NOT EXISTS provider_egress_airports (
  provider_id TEXT NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  airport_id TEXT NOT NULL REFERENCES airports (id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (provider_id, airport_id)
);
CREATE INDEX IF NOT EXISTS idx_provider_egress_airports_airport
  ON provider_egress_airports (airport_id);
```

设计说明（评审常问的三点）：

1. **为什么绑机场而不是绑节点**：节点集合随时会被订阅重写（实测一次同步就能整批换名），绑节点会在下一次同步后大面积失效；绑机场 + 机场内按策略轮转，才是稳定的运维单位。`pinned_node_id` 作为逃生舱口保留（"这条 provider 只走香港 01"）。
2. **为什么 `provider_egress_airports` 用真表而不是 JSON 列**：`ON DELETE CASCADE` 保证删机场时绑定自动清理（`PRAGMA foreign_keys = ON` 已开启），而 JSON 列需要手写清理代码，容易漏。
3. **`core_name` 为什么要 `UNIQUE`（部分索引）**：mihomo 的 `proxies` 名字必须全局唯一，两个节点撞名会让内核**整份配置加载失败**（所有出口瞬间全挂）。数据库层唯一约束是这条硬约束的最后一道闸。

### 6.2 增量列（`ADDITIVE_COLUMNS` / `ADDITIVE_COLUMN_INDEXES`）

```ts
// db.ts 追加
{ table: 'request_logs', column: 'egress_airport_id', definition: 'egress_airport_id TEXT' },
{ table: 'request_logs', column: 'egress_node_id',    definition: 'egress_node_id TEXT' },
{ table: 'request_logs', column: 'egress_node_name',  definition: 'egress_node_name TEXT' },
{ table: 'request_logs', column: 'egress_attempts',   definition: 'egress_attempts INTEGER' },
// ADDITIVE_COLUMN_INDEXES 追加
{ table: 'request_logs',
  sql: 'CREATE INDEX IF NOT EXISTS idx_request_logs_egress_airport ' +
       'ON request_logs (egress_airport_id, created_at DESC)' },
```

四列都 nullable 且**不带 DEFAULT**：`NULL` 精确表达"直连/该行早于本功能"，而不是伪造 `'direct'` 之类的值（与 `route_id` 四列的既定口径一致）。旧库启动时自动补列、保留全部行、二次启动不报 `duplicate column`（`tests/unit/airports/schema.test.ts` 覆盖）。

### 6.3 不变量（写成测试）

1. `airports.name` 唯一，且**不区分大小写**：由 `idx_airports_name ON airports (name COLLATE NOCASE)` 在 DB 层保证（唯一口径，见 §6.4）；应用层只做"提前给出人话错误"的预检，不承担唯一性职责。
2. `airport_nodes.(airport_id, fingerprint)` 唯一；`core_name` 唯一。
3. 删除机场 → 节点、runs、cursor、`provider_egress_airports` 行全部消失；绑定到该机场的 provider **不留悬挂引用**（`mode` 仍是 `airport` 但 `airports=[]` → `resolveEgressPlan` 视为 `no_nodes`，不静默回落直连）。
   > **不要只靠 FK**：`db.ts:567-573` 对每条 `PRAGMA` 都 `try { exec } catch {}`（静默吞错），所以 `foreign_keys=ON` 属"尽力设置"。`deleteAirport()` 必须在**同一个事务**里显式 `DELETE FROM provider_egress_airports WHERE airport_id = ?`（以及 `airport_nodes` / `airport_cursor` / `airport_sync_runs`），级联只作为第二道保险；`tests/unit/airports/schema.test.ts` 用"先关 FK 再删"的极端情形断言显式删除已覆盖。
   > `pinned_node_id` 因带 `ON DELETE SET NULL`，节点被删后自动解绑，`resolveEgressPlan` 走 §3.8.1 的 `pinned_node_missing` 分支（回落池内轮转，绝不静默直连）。
4. `airport.node_count` 恒等于 `SELECT COUNT(*) FROM airport_nodes WHERE airport_id=?`（每次同步/增删后重算，不累加）。
5. `health='unsupported'` 的节点永不出现在 `orderNodes()` 的输出里。
6. `enabled=0` 的机场，其节点一律不进任何 plan（即使节点 `enabled=1`）。
7. 任何 DTO 都不含 `subscription_url_enc`、`credential_enc`、明文 token、明文密码（`tests/unit/airport-api/leaks.test.ts` 全表面扫描）。
8. `providers` 表**不加列**：出网绑定全在 `provider_egress`，因此 `ProviderPublic` 的既有字段一个不变（对既有 UI/测试零破坏）。

### 6.4 大小写与唯一性的落地细节

- `airports` 表**不存** `name_lower` 之类的派生列（避免再加一列 + 迁移）。唯一性只由 §6.1 的 `CREATE UNIQUE INDEX idx_airports_name ON airports (name COLLATE NOCASE)` 表达，DB 是唯一权威。
- **注意**：SQLite 的 `COLLATE NOCASE` 只折叠 ASCII，中文机场名不受影响（中文本身无大小写），因此够用；这条写进 DDL 旁边的注释，避免后人"顺手"改成 `LOWER(name)`。
- **400 的产生方式（唯一口径）**：`createAirport`/`updateAirport` 先做一次 `SELECT id FROM airports WHERE name = ? COLLATE NOCASE`（命中即抛 `AirportValidationError` → `400 an airport with that name already exists`），再在 `INSERT/UPDATE` 的 `catch` 里识别 `UNIQUE constraint failed: airports.name` 并映射成同一个 400。预检负责文案，约束负责正确性（并发插入两条同名时预检会同时通过，只有约束能挡住）。
- 节点名**不唯一**（订阅里同名很常见），去重靠 `fingerprint`。

---

## 7. 控制台界面设计

### 7.1 导航与权限

- `NAV_ITEMS` 新增：

```ts
{
  href: `${CONSOLE_BASE_PATH}/airports`,
  label: 'Airports',
  hint: 'Subscriptions, egress nodes and their health',
  icon: Globe2,            // lucide-react
  exact: false,
  adminOnly: true,
},
```

- 位置：`Providers` 之后、`Models` 之前（"出口"紧挨"上游"，符合运维心智）。
- `resolveShellAccess()` 无需改：`adminOnly: true` 已让它在 member 走 `'admin-required'` 分支（`AuthGuard.tsx:273-278` 渲染 `AdminRequiredMask`）；游客走的是 `'sign-in'` 分支（`nav.ts:238-247` 对未登录直接返回 `'sign-in'`），不经过 `adminOnly` 判定——v2 修正措辞，评审判定 P2-2。
- 受影响的既有断言（必须同改，v2 已核对真实行号与形态，评审判定 P2-1）：`tests/ui/tier-nav.test.ts:126` 的 `expect(NAV_ITEMS).toHaveLength(9)` → `10`；`:131-133` 是**排序后集合相等**（`[...MEMBER_HREFS, ...ADMIN_ONLY_HREFS].sort()` vs `NAV_ITEMS.map(h => h.href).sort()`），不是"顺序清单"，所以新增项必须同时加进 `ADMIN_ONLY_HREFS`（`:79`）而不是只改数字；`:143` 的 `expect(member).toEqual(MEMBER_HREFS)` 断言的是**顺序**，本设计把 Airports 插在 Providers 之后，不影响成员顺序，安全。`tests/users-admin-ui/readme-contract.test.ts` 反过来校验 README 的成员页/管理页清单与 `.claude-index` 的 `NAV_ITEMS` 逐项（本设计不改成员页，只需在 WP-9 重新生成索引）。

### 7.2 `/console/airports` 布局（线框）

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Airports                        [ Egress engine: core · v1.19.2 · 4 lanes ▸ ]│
│ Subscriptions, egress nodes and their health        [Restart core] [+ Add airport]
├──────────────────────────────────────────────────────────────────────────────┤
│ ┌─ Airports ───────────────────────────────────────────────────────────────┐ │
│ │ Name          Subscription            Nodes  Healthy   Auto-sync  Last   │ │
│ │ HK-Premium    yuyun.mhlnf.cn/…       48     41/48     every 6h   2h ago  │ │
│ │               token=[redacted]        ▁▂▅▇ traffic 364.7 GB / 500 GB     │ │
│ │                                           expires 2026-11-23            │ │
│ │                                     [Sync] [Test all] [Edit] [Delete]   │ │
│ │ ▸ Tokyo-Relay  …                      12     0/12      every 12h  1d ago │ │
│ │                                     ⚠ core engine required              │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
├──────────────────────────────────────────────────────────────────────────────┤
│ Nodes                                 [🔍 search] [Airport ▾][Protocol ▾]     │
│                                       [Health ▾][Only enabled][Unhealthy ▾]  │
│ ┌─ bulk bar (visible when selected) ───────────────────────────────────────┐ │
│ │ 37 selected · Select all 48 →  [Enable][Disable][Test 37][Delete]        │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
│ ☐ Name            Protocol     Endpoint              Health   Latency  Last │
│ ☐ 🇭🇰香港01        VLESS·reality 3.0.181.100:50284     ●ok      182 ms   3m  │
│ ☐ 🇯🇵 日本02       VLESS·reality 45.32.11.7:443        ●degraded 1.9 s   3m  │
│ ☐ 套餐到期：…      hysteria2    a6.mhlnf.cn:41391      ○failing  —       12m │
│   (… 40 more)                                                               │
└──────────────────────────────────────────────────────────────────────────────┘
```

（真实实现里不用 emoji 装饰表格，`🇭🇰` 来自节点名本身；上图为说明层级。）

### 7.3 组件与状态

| 组件 | 数据源 | 状态 |
|---|---|---|
| `AirportsPanel` | `listAirports()` + `getEgressStatus()` | `useAdminQuery` 双查询；任一失败不影响另一块的渲染（各自 `ErrorState`） |
| `AirportListTable` | props | 纯展示；`pendingIds` 由上层给（开关/删除的乐观回滚在 `AirportsPanel`） |
| `AirportFormDialog` | 本地表单 | 新建/编辑同表单；`subscriptionUrl` 编辑时留空 = 保留（与 Providers 的 `apiKey` 同款提示文案） |
| `SyncReportDialog` | `syncAirport()` / `previewEgress` 报告 | 计数 + 明细表（最多 200 行 + "showing first 200"）；`dryRun` 时标题为 `Preview only — nothing was saved` |
| `NodeFilterBar` | 本地 | 搜索 300 ms 去抖；过滤器变更重置游标；"Unhealthy" 是 `health IN (degraded,failing)` 的快捷方式 |
| `NodeTable` | `listAirportNodes()` | 列：复选框、名称、协议徽标、endpoint、健康徽标（+ `title` 说明）、延迟、最后检查（相对时间 + 绝对时间 title）、开关、行操作 |
| `NodeBulkBar` | props | 选中 N → 批量动作；"Select all M" 调 `listAirportNodeIds()`（与凭证池 `ids` 端点同款） |
| `NodeDetailDialog` | `getAirportNode()` | 只读参数表（`sni`/`pbk`/`sid`/`fp`/`flow`/`transport`/`security`）、凭据掩码、最近 10 次检查（来自 `last_*` 字段与 `last_error`）、编辑名/开关/备注 |
| `EgressEngineCard` | `getEgressStatus()` | 引擎名、core 版本与姿态、lane 端口表、`Restart`（未启用 → 按钮 disabled + 安装指引 tooltip） |
| `ProviderEgressDialog` | `getProviderEgress()`/`putProviderEgress()` | 单选 direct/airport；机场多选 + 上下移调序（顺序 = failover 优先级）；策略三选；`Allow direct fallback` 开关（默认 off，带风险说明文案） |

### 7.4 交互细节（每条都有测试落点）

1. **同步 = 先预览后应用**：点 `Sync` 先跑 `{dryRun:true}`，弹出报告，用户点 `Apply` 才真正落库。理由：订阅重写会删/改一批节点，不可撤销的动作必须先看清 diff（与凭证池"按筛选批量删除要二次确认计数"同一原则）。
2. **单节点测速的并发**：勾选后 `Test N` 走 `node-test-queue.ts`（并发 3、可取消、进度可见），每完成一条就地更新该行健康与延迟（不做整表重查）。
3. **开关乐观回滚**：节点 `enabled` 切换立即置灰该行、请求失败回滚并弹 `Toast(danger)`（与 `RoutesPanel` 的行内开关同款实现）。
4. **可访问性**：表格复选框带 `aria-label`；健康徽标除颜色外必须有文字（`ok/degraded/failing/unsupported`），并配 `title` + `sr-only` 双份说明（沿用 `MeModelsPanel` 的 `Route / aggregate` 徽标做法）；`EgressEngineCard` 的 lane 表用 `<table>` 而非 div 网格。
5. **空态分三种**：无机场（"Add your first airport subscription"）、有机场但 core 未启用且全是不支持协议（"These nodes need the egress core"）、筛选无结果（"No node matches these filters"）。三种都用既有 `EmptyState`。
6. **URL 不承载状态**：本页筛选不做 URL 同步（与凭证池的做法相反，因为页面状态是"临时查看"性质，且避免 Next App Router 的 RSC 往返，见 RV2-19 的教训）。
7. **文案集中**：所有人类可读字符串进 `airport-copy.ts`（含 `describeNodeHealth()`、`describeSyncReport()`、`describeEgressExclusion()`），组件不写字面量——这样 `tests/ui/airport-copy.test.ts` 能一次性锁住文案与徽标 tone。

### 7.5 Providers 页的 Egress 卡片

- 列表行新增 `Egress` 列：`Direct`（灰）或 `Airport: HK-Premium +1`（蓝，hover 显示节点名）。
- 行操作新增 `Egress…` → `ProviderEgressDialog`：
  - `mode` 单选：`Direct (server IP)` / `Airport pool`；
  - 选 `Airport pool` 后：机场多选（带健康数 `41/48 healthy`）、上下移、策略三选、`Allow direct fallback`（默认 off）+ 一行警示文案："Off keeps your providers off the server IP; when every node is down requests fail with 503."；
  - 保存后 provider 列表就地刷新（不整页重载）。
- 编辑 Provider 对话框**不动**（避免 RV2-6 那类"改一处忘一处"）。

### 7.6 与现有界面的统一性（验收点）

- 只用 `ui/*` 现有原语：`Card/CardHeader/Title/Content`、`Table`+子组件、`Switch`、`Modal`/`ConfirmDialog`、`Button`、`Badge`、`Input`/`Field`、`Select`、`Spinner`/`LoadingBlock`、`EmptyState`/`ErrorState`、`Toast`；
- 颜色只用设计令牌（`text-danger`、`--danger-text` 等），**禁**内联 `#hex`（`tests/ui/airports-theme-tokens.test.ts` 静态扫描）；
- 文件尺寸：每个组件 ≤ 300 行，`AirportsPanel` ≤ 250 行（编排，不含展示逻辑）；
- 面板结构照抄 `routes/` 的做法：`*Panel` 编排 + `*ListTable`/`*Table` 纯展示 + `*-copy.ts` 决策层 + `api` scope。

---

## 8. 环境变量与运维

> v2 计数（评审判定 P1-4）：本节共 **18** 条 = v1 的 16 条 + 新增 `AIRPORT_CORE_LANES`、`AIRPORT_PRUNE_MISSING`（这两个 v1 正文已在用、却没登记，属于"文档有、表里无"）。`env.ts` 的 18 个访问器、`.env.example` 的 18 行、README §14 的变量表必须是同一份名单。

| 变量 | 默认 | 作用 |
|---|---|---|
| `AIRPORT_SYNC_ENABLED` | `on` | 订阅定期同步总开关（`off` 时只剩手动） |
| `AIRPORT_PATROL` | `on` | 节点定期体检总开关（`off` 时不进心跳） |
| `AIRPORT_PATROL_BATCH` | `12` | 每 tick 最多体检节点数（1–50） |
| `AIRPORT_PATROL_CONCURRENCY` | `4` | 体检并发（1–16） |
| `AIRPORT_PATROL_BUDGET_MS` | `25000` | 每 tick 体检时间预算 |
| `AIRPORT_PROBE_URL` | `https://www.gstatic.com/generate_204` | 体检目标（core 引擎的 `delay` 也用同一个） |
| `AIRPORT_PROBE_TIMEOUT_MS` | `8000` | 单次体检超时 |
| `AIRPORT_SLOW_MS` | `1500` | 超过即 `degraded` |
| `AIRPORT_SYNC_TIMEOUT_MS` | `15000` | 订阅抓取超时 |
| `AIRPORT_SUBSCRIPTION_MAX_BYTES` | `2097152` | 订阅响应体上限（2 MiB） |
| `AIRPORT_ALLOW_PRIVATE` | `0` | 允许订阅/节点指向私网（自建面板场景） |
| `AIRPORT_MAX_NODE_ATTEMPTS` | `2` | 一次上游调用内最多换几个节点 |
| `AIRPORT_CORE` | `none` | `none` / `mihomo`：是否启用外部内核 |
| `AIRPORT_CORE_BIN` | 空 | mihomo 可执行文件绝对路径（空则从 PATH 探测） |
| `AIRPORT_CORE_WORK_DIR` | `<DATABASE_PATH 同级>/egress` | 内核工作目录（配置、缓存） |
| `AIRPORT_CORE_API_PORT` | `19090` | Clash API 端口（只绑 127.0.0.1，随机 secret）；lane 端口 = `API_PORT+1 .. +AIRPORT_CORE_LANES`，不再写死 |
| `AIRPORT_CORE_LANES` | `4` | 内核并发出口数（1–8）。一个 lane = 一个 `select` 组 + 一个 `mixed` listener，因此**它同时是"并发走不同节点"的上限**（评审判定 P0-4 的正确性前提） |
| `AIRPORT_PRUNE_MISSING` | `mark` | 订阅里消失的节点如何处理：`mark`（默认，`enabled=0` + `missing_since`）或 `delete`（硬删） |

运维要点（进 README §14）：

1. **首次启用 core**：装 mihomo → 设 `AIRPORT_CORE=mihomo` + `AIRPORT_CORE_BIN` → 重启网关 → `/console/airports` 顶部卡片显示版本号即成功；
2. **端口占用**：`AIRPORT_CORE_API_PORT`（默认 19090）与紧跟其后的 `AIRPORT_CORE_LANES` 个端口（默认 19091–19094）必须空闲（v2：端口从 API 端口派生，评审判定 P2-4），占用时启动失败并在卡片上给出具体端口；
3. **Windows 服务化**：mihomo 由网关作为子进程管理，网关退出时一并结束（§3.4.3 的退出钩子），不要在系统服务里单独常驻；
4. **库表升级**：旧库启动自动补 6 表 + 4 列，`data/aragon.db` 无需手工迁移；回滚 = 换回旧版本二进制（旧代码不认识新表/新列，但不会删除它们，见 §10 R-9）；
5. **备份**：机场表含加密订阅 URL，换 `ENCRYPTION_KEY` 后不可读，必须走既有 `scripts/rotate-encryption-key.mjs`（其 `SEALED_COLUMNS` 需追加 `airports.subscription_url_enc` 与 `airport_nodes.credential_enc` —— **这是本设计对已交付脚本的唯一侵入点**）。

---

## 9. 测试与验收标准

### 9.1 测试矩阵（文件 → 断言，全部在 `npm test` 默认 include 范围内，除标注 ui/integration 的）

> v2 修正（评审判定 P1-12）：§4.1 规定"每个新增文件都必须配一个测试落点，否则评审直接打回"，但 v1 的矩阵漏了 7 个文件。本节由 24 个新增用例补到 **27 个**（`tests/unit/airports/` 8 → 11），并把 `validation`/`repository`/`crud`/`stats` 的断言并入已有文件（矩阵里逐条标注归属，不再单独开文件以免测试文件碎成一片）。
> 运行方式提醒（已核对 `package.json` 与三份 config）：`npm test` 只跑 `tests/unit/**/*.test.ts`（根 `vitest.config.ts` 的 include）；`tests/ui/**` + `tests/users-admin-ui/**` 要 `npx vitest run --config tests/ui/vitest.config.ts`；`tests/integration/**` 要 `npx vitest run --config tests/integration/vitest.config.ts`。**根 `testTimeout` 是 15 s**，凡涉及 25 s 预算/8 s 超时的用例必须注入更小值（评审判定 P2-5）。

**`tests/unit/airports/`（内核，11 个文件）**

| 文件 | 断言要点 |
|---|---|
| `parse.test.ts` | 三种正文形态；六协议字段映射；`hysteria2` 的 `sni/insecure`；`vless+reality` 的 `pbk/sid/fp/flow`；信息型伪节点被标记；坏行进 `skipped` 且不抛异常；`params` 白名单外的键被丢弃且**不**进日志（§3.6.2）；**用本轮实测的 48 行样本做一次快照**（存为 fixture，凭据段替换成固定假值） |
| `fingerprint.test.ts` | 同端点不同名字 → 同指纹；改 `port`/`credential`/`params` → 不同指纹；`params` 顺序无关 |
| `sync.test.ts` | 首次全 add；二次幂等全 unchanged；订阅删掉节点按 `mark`/`delete` 两种策略；`node_count` 重算正确；事务回滚（模拟写失败）不留半新半旧；`dryRun` 不写节点但留 run；**同一机场并发同步 → 第二次抛 `AirportSyncBusyError`（P1-7）**；僵尸 `running` 行被清成 `failed` |
| `selection.test.ts` | 四层顺序；三种策略；冷却排尾不移除；`unsupported` 被排除；游标只推进 `normal` 非空；**多机场交错合并按 §3.5.3 的 4 步算法**（含列表长度不等时的顺延） |
| `state.test.ts` | 冷却阶梯 60 s/5 min/15 min 封顶；一次成功清零；`degraded` 阈值；`resetNodeHealth()`；**§3.5.1 状态迁移表逐行**（尤其 `unsupported → unknown` 不动 `consecutive_failures`，P1-9） |
| `probe.test.ts` | builtin 探测的成功/超时/204/407 分类；core 探测走 `delay` 且 `delay=0` 视为失败；探测失败**不**影响 `enabled`；注入时钟（**注入 `timeoutMs` 远小于 15 s**） |
| `schema.test.ts` | 6 表 + 4 列旧库迁移：保留全部行、二次启动不报 duplicate column、`idx_request_logs_egress_airport` 在 `ALTER` 之后建；**`airports.name` 的大小写不敏感唯一（`Alpha` vs `alpha` 触发约束，P0-1）**；**关掉 FK 后 `deleteAirport()` 仍清空 4 张关联表（不能只靠级联，§6.3）**；`pinned_node_id` 上的 `ON DELETE SET NULL` 生效 |
| `leaks.test.ts` | 机场/节点所有读路径的 DTO 都不含 `_enc`/明文 token/明文密码；`redactSubscriptionUrl()` 覆盖 `token=`/`sub=`/路径段三种形态；**`params_json` 不含凭据键** |
| `fetch.test.ts` | **新增（P0-2 / P1-12）**：IP 字面量被 `isBlockedAddress` 拒绝（含 `127.0.0.1`、`169.254.1.1`、`::1`、`fe80::1`、IPv4-mapped、NAT64）；**域名不会被 `isBlockedAddress` 直接判死**（防止把守卫用成"全部拒绝"）；`createGuardedLookup` 在解析出私网地址时让请求失败（注入 resolver）；非 `https:` 拒绝；`>AIRPORT_SUBSCRIPTION_MAX_BYTES` 中止；超时中止；3xx → `redirectLocation` 且不回显；错误文本已脱敏 |
| `patrol.test.ts` | **新增（P1-12）**：双配额（最久未查 / `failing` 且冷却已过）各占一半；乐观认领 `changes=0` 时跳过；预算耗尽即停并保留剩余给下一 tick；`AIRPORT_PATROL=off` 时同步也不跑；`budgetMs` 注入（默认 25 s > 根 `testTimeout`，必须注入） |
| `engine.test.ts` | **新增（P1-12 / P1-9）**：协议 → 引擎映射表逐行（`socks5`/`http` → builtin；`vless`/`hysteria2`/… → core）；`core` 未启用时 `core_unavailable` 而非 `failing`；`resetUnsupportedNodes()` 只复位该引擎支持的协议；`nodes/validation.ts` 的 `core_name` 生成与全局唯一（撞名追加 `-2`）、`port`/协议白名单；`nodes/repository.ts` 的候选查询与 keyset 分页；`airports/stats.ts` 的健康汇总 SQL 与 `orderNodes()` 口径一致 |

**`tests/unit/egress/`（出网，5 个文件）**

| 文件 | 断言要点 |
|---|---|
| `socks5.test.ts` | 用本地假 SOCKS5 服务（`net.createServer`）跑握手：无认证/有认证、域名地址形式（断言发出的 ATYP=3）、REP 非 0 的 8 种映射、半包读取（服务端分段写）、超时与 abort |
| `adapt.test.ts` | `IncomingMessage` → `Response`：204/205/304 无 body、重复头 append、**`adapt.ts` 不调用 `buildClientHeaders`**（静态断言 import 清单）、上游 `content-encoding` 未经协商被拒（gzip 告警用例，§3.3.4 第 3 条）、**`url` 为空且无人依赖**（断言 `proxy.ts`/`route-relay.ts` 的读字段集合） |
| `agent.test.ts` | `createConnection` 覆写被 `https.request` 调用（本地 TLS 服务 + 假 SOCKS5 串联）；**`invalidateNodeAgent()` 后新连接生效、且在途 socket 不被销毁**（P1-11）；**core 路径 `keepAlive:false`：连发两次请求产生两个 socket（P0-4）**；LRU 上限 32 + 淘汰走 retire |
| `dispatch.test.ts` | `egress=direct` 时 `fetchImpl` 原样被调用（与今天逐字节等价）；`egress=node` 走拨号器；`EgressError` 与普通 Error 的分流；**signal 从 `init.signal` 读到（P2-10）** |
| `binding.test.ts` | `mode='direct'` 的 plan 恒 direct；`mode='airport'` 的顺序与排除计数；**三种回落组合（空池×`allowDirectFallback=0` → 抛错；空池×1 → 队尾一次 direct；非空池但全失败×1 → 仍抛错，P1-5）**；`pinnedNodeId` 优先生效；**`pinnedNodeId` 指向停用/协议不支持节点 → `pinned_node_missing` 并回落池内轮转（P1-6）** |

**`tests/unit/airport-api/`（HTTP 面，6 个文件）**

| 文件 | 断言要点 |
|---|---|
| `crud.test.ts` | 信封与状态码；`PATCH` 省略 `subscriptionUrl` 保留原值；`DELETE` 204 且级联；机场重名 400；节点手工创建校验 |
| `guards.test.ts` | 每个端点 × 游客/member/admin 三态；拒绝体不含任何节点字段；`/api/me/**` 无法触达 |
| `sync-route.test.ts` | `dryRun` 语义；抓取失败 → 502 + 脱敏；格式不可识别 → 400；报告形状；**并发同步 → 409（P1-7）** |
| `bulk.test.ts` | `ids` ≤ 500；超限 400；批量删除幂等；"选中全部"端点与筛选一致 |
| `wire.test.ts` | 14 个 `route.ts` 存在、导出对应方法、声明 `runtime/dynamic`；`toolchain.test.ts` 的路由清单与计数 52 → 66 同步 |
| `inventory.test.ts` | `src/app/api` 下 `route.ts` 总数（防止漏登记）；`NAV_ITEMS` 数量 10 |

**`tests/unit/egress-core/`（内核引擎，3 个文件）**

| 文件 | 断言要点 |
|---|---|
| `config.test.ts` | 生成的 YAML 含全部 enabled 节点；`core_name` 唯一；lane 数量与端口；协议映射表逐协议对照；被排除节点不出现在 `proxies` |
| `process.test.ts` | 用桩二进制（`node -e "…"`）跑：启动/状态/重启退避/停止幂等；崩溃 6 次后 `running=false` + 节点标 `unsupported`；`spawn` 用 `windowsHide`；**`child_process` 经 `nodeBuiltin()` 取用（静态 import 断言为 0 处）**；**`startCore()` 成功后调用 `resetUnsupportedNodes('core')`（P1-9）** |
| `lanes.test.ts` | 互斥（并发 8 请求只用 4 lane）、已选中则跳过切组、队列上限抛 `EgressError`、租约在隧道建立后立即释放；**每次切组递增 generation 并使该 lane 的连接失效（P0-4）** |

**`tests/ui/`（新增 6 个）**

| 文件 | 断言要点 |
|---|---|
| `airports-panel.test.tsx` | 三种空态；机场表渲染；同步先预览后应用的两步流；开关乐观回滚 |
| `airports-nav.test.ts` | `NAV_ITEMS` 含 `/console/airports` 且 `adminOnly`；member 不可见；`resolveShellAccess` 返回 `admin-required` |
| `airports-wire.test.ts` | `airports` scope 的每个函数 URL/方法/信封/`ApiError` 归一化；查询串构造纯函数 |
| `airports-copy.test.ts` | 健康徽标文案与 tone 全覆盖；同步报告描述；排除原因描述 |
| `airports-theme-tokens.test.ts` | 组件源码不含 `#hex`/`rgb(`；只用 `ui/*` |
| `airports-node-form.test.ts` | `host:port` 校验；手工粘贴 `vless://…` 解析与服务端规则一致（不比服务端宽松） |

**`tests/integration/`（新增 2 个，真 socket）**

| 文件 | 断言要点 |
|---|---|
| `egress-socks5.test.ts` | 真 handler → 真 SOCKS5 桩 → 真 HTTP 桩上游：整条链路走代理而不是直连（桩上游只监听回环，直连路径拿不到响应）；SSE 逐块透传；节点失败时换节点成功；日志 4 列落库正确 |
| `egress-core-stub.test.ts` | 桩 core（`node` 脚本实现 `/version`、`/proxies`、`/proxies/{n}/delay` 与一个 SOCKS 端口）：config 生成 → 启动 → lane 切组 → 经 lane 转发成功 → 体检写回 `health` |

**既有测试的必要更新（不改就是红的）**

| 文件 | 更新 |
|---|---|
| `tests/unit/toolchain.test.ts` | 路由清单追加 14 项；`toHaveLength(52)` → `66` |
| `tests/ui/tier-nav.test.ts` | `toHaveLength(9)` → `10`；`ADMIN_ONLY_HREFS`（`:79`）追加 `/console/airports`（`:131-133` 是排序后集合相等，`:143` 是成员顺序断言，两者都要过） |
| `tests/users-admin-ui/readme-contract.test.ts` | README §14 的端点表/环境变量表与真实代码对读（新章节加入校验范围） |
| `scripts/rotate-encryption-key.mjs` 及其测试 | `SEALED_COLUMNS` 追加两个新列，交叉校验用例同步 |

### 9.2 验收标准（AC，逐条可执行）

| # | 标准 | 验证方式 |
|---|---|---|
| AC-1 | 粘贴真实订阅链接（示例机场）→ 48 行解析、伪节点被跳过、落库节点数与端点去重后一致 | `POST /api/admin/airports {syncNow:true}` 后的 `SyncReport.added` + `GET .../nodes` 总数 |
| AC-2 | 同一订阅连续同步两次，第二次 `added=0 updated=0 removed=0` | 两次 `POST .../sync` 的返回体 |
| AC-3 | 节点表能显示健康徽标、延迟、最后检查时间；手动测速后这些字段立即更新 | 面板操作 + `GET .../nodes` 前后对比 |
| AC-4 | 定期体检在 `AIRPORT_PATROL=on` 下自动发生（无需人工触发） | 等 2 个心跳（≤ 120 s）后观察 `last_checked_at` 前进 |
| AC-5 | 绑定机场后，转发**确实**从节点出口发出，而不是服务器 IP | 集成测试里桩上游只监听回环；并可用外部回显服务人工核对出口 IP（§9.3） |
| AC-6 | `AI 真实调用` 的多密钥轮动会在**不同**节点上发生 | `request_logs.egress_node_name` 在同一时间窗内出现 ≥ 2 个不同值，且与 `credential_id` 变化对应 |
| AC-7 | 节点隧道失败时，该节点进冷却、Key 的 `consecutive_failures` **不变** | 断开桩代理后连发 3 个请求，读 `airport_nodes` 与 `provider_credentials` |
| AC-8 | 全部节点失联且 `allowDirectFallback=0` → 客户端收 `503`，且日志里 `egress_attempts` > 0 | 关掉桩代理后请求 |
| AC-9 | 机场/节点的增删改查、批量启停/删除、详情抽屉全部可用；删除机场级联清空节点与 provider 绑定 | 面板逐项操作 + `GET .../nodes` 404 |
| AC-10 | 订阅 URL 与节点凭据在任何 API 响应、日志、CSV 中都不出现明文 | `tests/unit/airports/leaks.test.ts`（v2 统一路径，评审判定 P2-3）+ 手工 grep 响应体 |
| AC-11 | core 引擎启用时，`vless+reality` 与 `hysteria2` 节点可拨号成功并被体检为 `ok` | `POST /api/admin/nodes/{id}/test` 返回 `ok:true` + 面板绿标 |
| AC-12 | core 未启用时，上述节点显示 `unsupported` 而不是 `failing`，且不进轮动 | 面板徽标 + `previewEgress` 的 `excluded.protocol_unsupported` |
| AC-13 | 界面与现有控制台风格统一：只用 `ui/*` 与设计令牌，`adminOnly` 遮罩对 member 生效 | `tests/ui/airports-theme-tokens.test.ts` + `tests/ui/airports-nav.test.ts` |
| AC-14 | `npm run typecheck` 与三套测试全绿（含新增用例） | `npm run typecheck`、`npm test`、两个额外 config |
| AC-15 | README §14 / `.env.example` / `.claude-index` 与代码一致 | `readme-contract.test.ts` |
| AC-16 | **既有能力不回退**：`AIRPORT_PATROL=off` 时凭证巡检与池告警仍然照常运行（P0-3） | `tests/unit/airport-api/*` 之外单测：`shouldStartPatrol({CREDENTIAL_PATROL:'on', AIRPORT_PATROL:'off'})` 仍为 `true`；并在 `AIRPORT_PATROL=off` 下等 1 个心跳观察 `provider_credentials.last_checked_at` 前进 |
| AC-17 | **换节点真的生效**：一次客户端请求的两个上游调用落在**不同**节点（builtin 与 core 各测一遍；core 用桩内核断言两次 lane 切组 + 两条新建连接，P0-4） | `tests/integration/egress-socks5.test.ts` + `tests/integration/egress-core-stub.test.ts` 的"两次调用两个节点"用例；DB 侧核对 `request_logs.egress_node_name` 与 `credential_id` 的对应关系 |
| AC-18 | **SSRF 守卫真的拦得住且不误杀**：私网/回环/链路本地订阅链接一律失败；正常公网订阅（示例机场）成功（P0-2） | `tests/unit/airports/fetch.test.ts` 的 6 组地址用例 + §9.3 步骤 2 的真实订阅 |

### 9.3 手工验收脚本（针对示例机场，写进 README §14）

```powershell
# 1. 准备
$base = "http://127.0.0.1:3000"; $jar = New-Object Microsoft.PowerShell.Commands.WebRequestSession
Invoke-RestMethod -Method POST "$base/api/admin/session" -WebSession $jar `
  -ContentType 'application/json' -Body '{"username":"admin","password":"<ADMIN_PASSWORD>"}'

# 2. 建机场并同步（真订阅）
$body = @{ name='demo'; subscriptionUrl='https://yuyun.mhlnf.cn/yuyunsvip?token=<token>'; syncNow=$true } |
        ConvertTo-Json
$airport = (Invoke-RestMethod -Method POST "$base/api/admin/airports" -WebSession $jar `
            -ContentType 'application/json' -Body $body).data.airport
$airport.id

# 3. 节点与健康
(Invoke-RestMethod "$base/api/admin/airports/$($airport.id)/nodes" -WebSession $jar).data.Count

# 4. 启用 core 后全量测速
Invoke-RestMethod -Method POST "$base/api/admin/airports/$($airport.id)/test" -WebSession $jar `
  -ContentType 'application/json' -Body '{"limit":8}'

# 5. 绑定到 provider，然后发一次真实转发，检查出口列
Invoke-RestMethod -Method PUT "$base/api/admin/providers/<providerId>/egress" -WebSession $jar `
  -ContentType 'application/json' `
  -Body (@{ mode='airport'; strategy='round-robin'; airportIds=@($airport.id) } | ConvertTo-Json)
Invoke-RestMethod -Method POST "$base/api/v1/messages" -Headers @{ 'x-api-key'='ar-…' } `
  -ContentType 'application/json' -Body '{"model":"claude-3-5-sonnet","max_tokens":8,"messages":[{"role":"user","content":"hi"}]}'
(Invoke-RestMethod "$base/api/admin/logs?limit=1" -WebSession $jar).data[0] | Select-Object egressNodeName,egressAirportId
```

**出口 IP 核验**（证明"不是服务器 IP"）：在节点表里挑一个 `ok` 节点，用同一节点发两次请求到会回显 IP 的上游（或临时把 provider 的 `base_url` 指向 `https://api.ipify.org` 之类的回显服务，`GET` 不可用则用 `POST` + 桩服务），比较回显 IP 与服务器公网 IP 必然不同。

---

## 10. 风险与缓解

| # | 风险 | 影响 | 缓解 |
|---|---|---|---|
| R-1 | 内置拨号器要自己写 SOCKS5/CONNECT，**一处半包读取 bug 就是随机失败** | 转发不稳定、难复现 | 统一 `readExactly()` 助手；`socks5.test.ts` 强制"服务端分段写"用例；所有读带 deadline |
| R-2 | `https.Agent.createConnection` 覆写属"未文档化但稳定"的 Node 内部约定 | 升级 Node 后可能失效 | `agent.test.ts` 用真 TLS 服务打通；`Node >= 22.5` 已锁；失效时降级为"每请求自建 socket + `http.request` 手动拼 Host 头"（§12 备案） |
| R-3 | 示例机场 100% 是 vless-reality/hysteria2，**没有 core 就验收不出效果** | 演示失败 | §0.3 已明示；面板给安装指引；内置引擎仍可服务 socks5/http 节点（自建或其它订阅） |
| R-4 | lane 切组语义依赖"mihomo 在 CONNECT 时固定出站" | 并发时请求可能走错节点 | 租约覆盖到隧道建立为止；`lanes.test.ts` 串行断言切组次数；README 写明"lane 数 = 并发出口数" |
| R-5 | 节点重试放大上游调用（最坏 ×2） | 上游配额消耗变快 | `AIRPORT_MAX_NODE_ATTEMPTS` 默认 2、上限 4；`RELAY_MAX_UPSTREAM_ATTEMPTS` 仍统一控总量；超组合启动 warn |
| R-6 | 订阅里同一台机器多次出现（实测 15 重复） | 测速/轮动被同一台机器占满 | 端点指纹去重（§3.6.4）+ 信息型伪节点丢弃 |
| R-7 | 订阅服务商重写节点名/端口，导致每轮同步大面积 `add/remove` | 健康历史断裂、冷却重置 | `mark` 策略默认（行保留）；指纹不含名字（改名不算新节点）；端口变更视为新节点并在报告里明示 |
| R-8 | 机场订阅 URL 泄漏（日志/错误信息/前端） | 订阅被盗用 | 加密入库 + 掩码 + `redactSubscriptionUrl()` 三重；`leaks.test.ts` 全表面扫 |
| R-9 | 回滚到旧版本后，新表/新列仍在库里 | 旧版本不认识（无破坏），但 mihomo 子进程可能成孤儿 | 退出钩子 + 启动时"孤儿检测"（`data/egress/*.pid` 存在则先 kill）；README §14 写明回滚步骤 |
| R-10 | 体检流量惊扰机场（每次体检都是一次真实连接） | 被机场风控/计费 | 默认 12 节点/轮、间隔按 `last_checked_at` 最久优先；`AIRPORT_PATROL=off` 可全关；文档建议间隔 ≥ 5 min |
| R-11 | `core` 配置文件写坏（协议字段映射错）导致内核不启动 | 全部 core 节点不可用 | 配置生成后先用 `mihomo -t -f config.yaml` 校验（有 `-t` 时），失败不重启现役实例；`config.test.ts` 逐协议对照 |
| R-12 | `toolchain.test.ts` / `tier-nav.test.ts` 的硬编码计数与清单 | 新增文件后测试红 | §9.1 已列为"必要更新"，实现时与代码同批提交 |
| R-13 | 体量：**14** 个路由 + 29 个服务端文件 + 15 个控制台文件，单轮做不完 | 半成品进主干 | §11 分 10 个工作包，每包可独立合并、可独立回滚；WP-0..WP-3 完成后功能已可用（builtin + 手工节点），core 与巡检可延后 |
| R-14 | **（v2 新增，P0-4）core lane 的连接复用让"换节点"静默失效**：keep-alive 池里的 socket 仍终结在旧节点，切组后复用即绕过新选择 | 功能"看着在工作、实际全走一个出口"，AC-6 在并发下不可复现 | core 路径 `keepAlive:false` + 每次切组递增 lane generation 并失效该 lane 的连接；`agent.test.ts`/`lanes.test.ts` 各有一条断言；AC-17 端到端复核 |
| R-15 | **（v2 新增，P0-3）巡检开关联动**：把 `AIRPORT_PATROL` 串进 `shouldStartPatrol()` 的与条件，会让凭证巡检与池告警一起停摆 | 既有监控静默失效，只在改了环境变量的机器上出现 | 只扩 `defaultTick()`，`shouldStartPatrol()` 用"或"；AC-16 用 `shouldStartPatrol({CREDENTIAL_PATROL:'on', AIRPORT_PATROL:'off'}) === true` 钉死 |
| R-16 | **（v2 新增，P0-2）把 `isBlockedAddress` 用在域名上** → 它对非 IP 一律返回 `true`，于是每条订阅都被判"被阻断" | 功能表现为"导入永远失败"，且错误信息看起来像网络问题 | §3.6.1 的两段式判定 + `fetch.test.ts` 的"域名不得被直接判死"用例；AC-18 |
| R-17 | **（v2 新增）`PRAGMA foreign_keys` 被 `db.ts:567-573` 静默吞错**，级联删除可能不生效，删机场留下悬挂的 `provider_egress_airports` | 绑定指向已不存在的机场，`resolveEgressPlan` 读到脏数据 | `deleteAirport()` 在同一事务里显式删除 4 张子表；`schema.test.ts` 用"先关 FK 再删"的极端用例断言（§6.3） |

---

## 11. 实施工作包（顺序即依赖）

| WP | 标题 | 交付 | 依赖 | 预估 |
|---|---|---|---|---|
| WP-0 | 数据与类型地基 | `db.ts`（6 表 + 4 列 + 索引）、`types.ts`、`env.ts`、`logs.ts` 4 列、`egress/types.ts`、schema 迁移测试 | — | S |
| WP-1 | 内置拨号器 | `dialer/{socks5,http-connect,agent,request,adapt}.ts` + 3 个测试（含真 socket 集成） | WP-0 | M |
| WP-2 | 订阅导入 | `subscribe/{fetch,parse,clash,fingerprint,sync}.ts` + `airports/{repository,crud}.ts` + 测试（含真订阅快照、`fetch.test.ts` 的 SSRF 三段判定、`sync.test.ts` 的并发锁与僵尸行清理） | WP-0 | L |
| WP-3 | 节点管理与健康 | `nodes/{validation,repository,crud,selection,state,probe}.ts`、`airports/stats.ts` + 测试 | WP-1, WP-2 | L |
| WP-4 | 转发接入（**功能可用点**） | `dispatch.ts`、`binding.ts`、`rotation.ts` 签名、`relay-pool.ts`、`route-relay.ts`、`probe.ts`、`providers.ts` + `dispatch/binding` 测试 + 集成测试 | WP-1, WP-3 | L |
| WP-5 | HTTP 面 | **14** 个 `route.ts` + `_shared.ts` + `airport-api/*` 6 个测试 + `toolchain.test.ts` 更新（v2 修正：v1 写 13） | WP-2..WP-4 | M |
| WP-6 | 控制台 | 10 个组件 + 3 个纯模块（`airport-copy`/`node-form`/`node-test-queue`）+ 页面 + `airports.ts` scope + `nav.ts`（10 项）+ `types.ts` + `ProvidersPanel`/`LogTable` 改 + 6 个 ui 测试 | WP-5 | L |
| WP-7 | core 引擎（可选能力） | `core/{config,process,api,lanes}.ts` + 3 个测试 + 桩 core 集成测试 + `instrumentation.ts`；**lane generation 与连接失效（P0-4）、`resetUnsupportedNodes()`（P1-9）** 归本包 | WP-1, WP-3 | L |
| WP-8 | 定期同步与体检 | `egress/patrol.ts`、`patrol-scheduler.ts` 改造（**只改 `defaultTick()` + `shouldStartPatrol()` 的"或"，P0-3**）+ `patrol.test.ts` | WP-2, WP-3 | M |
| WP-9 | 文档与收口 | README §14、`.env.example`、`.claude-index` 重新生成、`rotate-encryption-key.mjs` 的 `SEALED_COLUMNS`、`readme-contract` 更新 | 全部 | S |

**砍序（时间不足时）**：先砍 WP-7（core 引擎整项，功能退化为"仅 socks5/http 节点"，§0.3 的降级语义本来就支持）→ 再砍 §3.10 的 `egressAlerts` → 最后砍 AC-6 的"多节点分布"演示。**绝不砍** WP-0/1/4（没有出网接入，整个需求就是空壳）。

每包合并前必须：`npm run typecheck` 绿 + 该包新增测试绿 + 该包涉及的既有测试绿。

---

## 12. 开放问题与默认答案（无需再问，直接按默认实现）

| # | 问题 | 默认答案 | 理由 |
|---|---|---|---|
| Q-1 | 出网绑定到 provider、模型路由目标、还是全局？ | **provider**（+ `pinnedNodeId` 逃生舱口） | 出口是"上游链路"的属性；路由目标的粒度可以在下一轮再加（`provider_egress` 已足够表达 90% 场景） |
| Q-2 | 全部节点失联时是否回落直连？ | **不回落**（`allowDirectFallback=0`） | 静默回落会破坏用户"不要用服务器 IP"的核心诉求，且难以察觉 |
| Q-3 | 轮动是"每请求换节点"还是"每 Key 换节点"？ | **每次上游调用换节点**（`callIndex` 递增） | 正好实现"多密钥轮动时在不同机场 proxy 上调用"，同时避免单节点被打爆 |
| Q-4 | 节点冷却是否排除出候选？ | **不排除，只排到队尾** | 与 `model_routes` / 凭证池一致：整池冷却时仍应能用 |
| Q-5 | 订阅里的非法/未知协议怎么办？ | 落库但标 `unsupported`，报告里 `skipped` 计数 | 丢弃会让用户以为"订阅少了节点"；保留才能提示"需要 core" |
| Q-6 | 订阅同步删掉的节点立即删除吗？ | 默认 `mark`（`enabled=0` + `missing_since`），`AIRPORT_PRUNE_MISSING=delete` 才硬删 | 历史日志与事件仍能解读；误删可恢复 |
| Q-7 | 手工节点能否与订阅节点并存？ | 能，`source='manual'`，同步时**不动**手工节点 | 运维常需要"补一条自建 socks5" |
| Q-8 | 体检目标 URL 用哪个？ | `https://www.gstatic.com/generate_204`（可配） | 无 body、全球可达、机场普遍允许 |
| Q-9 | 是否记录节点出口 IP？ | **不记**（只记节点名与机场 id） | 日志不该成为出口拓扑的泄漏面 |
| Q-10 | member 能看到机场/节点吗？ | **不能**（`adminOnly`） | 出口拓扑属于运维面；成员只看自己的用量与日志 |
| Q-11 | core 崩溃时把节点标成什么？ | `unsupported`（不是 `failing`） | 不是节点坏了，是引擎没跑；标 `failing` 会让恢复后带一身冷却与失败计数 |
| Q-12 | Node 内部 `https.Agent` 覆写失效的备选方案？ | 自建 socket + `http.request({createConnection})` 不成立时，改用"手动写 HTTP/1.1 请求头 + 自解析响应行"（仅 60 行，已经在 `http-connect.ts` 里为 CONNECT 写过类似逻辑） | 先把备选写清，避免届时临时决策（R-2） |
| Q-13 | 是否要让 `/api/v1/models` 反映出口？ | **不** | 模型列表与出口无关，改动会破坏既有契约 |
| Q-14 | 面板文案语言？ | **英文**（与全站一致） | `readme-contract.test.ts` 与既有 UI 都只认英文；中文只出现在 README/设计文档 |
| Q-15 | `callIndex` 由谁持有？（v2 新增，P1-1） | **挂在跨目标共享的 `AttemptBudget.calls` 上**，每次真正发上游调用前取值再自增 | 该对象本来就是"每客户端请求一份"（`rotation.ts:32-35`）；用 `outcome.upstreamCalls` 会在每个 route target 归零，导致第二个目标又从节点 0 开始 |
| Q-16 | core lane 的连接能否复用？（v2 新增，P0-4） | **不能**，`keepAlive:false` + 每次切组递增 generation 并失效该 lane 的连接 | 切组只影响此后新建的连接；复用会绕过刚选中的节点，让"轮动"静默退化成"固定出口" |
| Q-17 | 订阅抓取用全局 `fetch` 还是 `node:https`？（v2 新增，P0-2） | **`node:https` + `createGuardedLookup`** | 全局 `fetch` 没有 `lookup` 钩子，SSRF 守卫只能退化成"先解析再请求"的 TOCTOU 版本；本仓库已有零依赖的线级写法可复用 |
| Q-18 | `AIRPORT_PATROL=off` 是否连整个调度器一起停？（v2 新增，P0-3） | **不**。只跳过 egress 段；`shouldStartPatrol()` 仍是"任一开启即启动" | 用"与"会让 `AIRPORT_PATROL=off` 顺带停掉凭证巡检与池告警，属既有能力回退 |
| Q-19 | 同一机场并发同步怎么处理？（v2 新增，P1-7） | **第二次直接 409**，不排队、不合并 | 排队会让前端长时间挂起；合并没有意义（两次抓取的内容可能不同），而并行写会污染计数与 `node_count` |

---

## 附录 A：本轮真机验证记录（可复现）

```
命令：node -e "fetch('https://yuyun.mhlnf.cn/yuyunsvip?token=<token>', { headers:{ 'user-agent':'v2rayN/6.42' } }) …"
响应：200 · text/plain; charset=utf-8 · 18012 chars（整体 base64）
      subscription-userinfo: upload=78766129632; download=66499909429;
                             total=536870912000; expire=1795405466
解码：48 行 · vless 33 · hysteria2 15
      33 个 vless 名字唯一 / 32 个唯一端点
      hysteria2 的同一端点重复 15 次，含 3 条“剩余流量/距离下次重置/套餐到期”伪节点
样本：vless://<uuid>@3.0.181.100:50284?mode=multi&security=reality&encryption=none
        &type=tcp&flow=xtls-rprx-vision&pbk=<64b>&sid=<16hex>
        &sni=www.tue.nl&servername=www.tue.nl&spx=/&fp=chrome#🇭🇰香港01
      hysteria2://<uuid>@a6.mhlnf.cn:41391?sni=www.bing.com&insecure=1#剩余流量：364.71 GB
```

该记录直接决定了 §0.2 的三条解析规则与 §3.6 的格式探测顺序；测试 fixture 由此生成（凭据段替换为固定假值，token 打码）。

---

## 附录 B：评审自查清单（v2 判定结果）

| # | 自查项 | v2 结论 |
|---|---|---|
| 1 | 每个"要求"都能在本文找到落点（§0.1 的表格逐行对应到 §3/§5/§7） | ✅ 7 行逐行可追（§0.1） |
| 2 | 每个新增文件都有测试落点（§4 与 §9.1 交叉核对） | ✅ v2 已补齐 7 个缺口（P1-12），现 29 个新增文件全部有落点 |
| 3 | 每处"改既有文件"都写清了**改什么**、**为什么不能不改**、**怎么证明没回退** | ✅ §4.2 逐行 + §3.8.2 表（含"漏改后果"列） |
| 4 | 三类失败（节点/Key/请求）的归因在文字、代码契约、测试三处一致 | ✅ §2 归因表 + §3.2 时序 + AC-7 |
| 5 | 所有阈值/默认值都有出处（§8 或常量说明） | ✅ §8 共 18 条（P1-4 已补齐） |
| 6 | 所有"未做"都在 §0.4 或 §12 明确说明，不留"文档有、代码无" | ✅ §0.4 六条 + §12 共 19 个问答 |
| 7 | 与 `CLAUDE.md` 的尺寸/命名/错误处理/测试条目逐条对得上 | ✅ 文件 ≤ 1000 行、方法 ≤ 60 行、形参 ≤ 5、行宽 ≤ 100（§4.1 体量提示、§7.6 组件 ≤ 300 行）；错误显式传播（`EgressError` / 域错误类） |
| 8 | **（v2 新增）SSRF/密钥/凭据三类安全面都有可执行的测试钉住** | ✅ `fetch.test.ts`（SSRF）、`leaks.test.ts`（凭据不外泄）、AC-10/AC-18 |
| 9 | **（v2 新增）既有能力不回退有独立验收项** | ✅ AC-16（巡检开关）+ AC-14（三套测试全绿） |
| 10 | **（v2 新增）文档内部没有互相矛盾的数值/路径/口径** | ✅ 已修 P0-1、P1-2、P1-3、P1-4、P2-1、P2-3、P2-13、P2-14 |

---

## 评审结论（Review Verdict）

**判定：有条件通过（Approved with conditions）。**

### 一句话理由

架构主干成立——"双出网引擎 + provider 级机场绑定 + key×node 二维轮动 + 三类失败严格归因"这套设计经源码核验是**可建**的（无新增运行时依赖、`node:sqlite` 只需 6 张新表 + 4 个可空列、既有转发语义不动），且对用户提出的五条能力（订阅导入 / 健康可视与手动测速 / 定期巡检 / 机场与节点 CRUD / 类 Clash 的操作界面）逐条都有落点。v1 的问题集中在**两处自相矛盾、两处"按文实现不了"、以及一批"边界没写"**，都不是架构级否决项；v2 已全部修正，因此结论是"有条件通过"而不是"打回重做"。

### 放行条件（每条都必须满足，缺一条即视为未完成）

1. **四个 P0 的修法是不可协商的实现约束**，实现时不允许"先按老写法跑通、以后再优化"：
   - (P0-1) `airports.name` 只有一条口径：`UNIQUE INDEX ... (name COLLATE NOCASE)`，不存在 `name_lower` 列；
   - (P0-2) 订阅抓取**必须** `node:https` + `createGuardedLookup`，`isBlockedAddress` **不得**直接用于域名；
   - (P0-3) `shouldStartPatrol()` 只能是"或"，egress 段只挂进 `defaultTick()`；
   - (P0-4) core 引擎 `keepAlive:false` + 切组递增 lane generation，**不得**复用连接。
   任何一条需要改口径，必须回到评审重新判定，不能在实现里"自行折中"。
2. **`src/lib/proxy.ts` 保持零改动**（P1-2）。评审会把"proxy.ts 出现在 diff 里"当成实现跑偏的信号，要求说明理由。
3. **测试门槛**：`npm run typecheck` + `npm test` + `npx vitest run --config tests/ui/vitest.config.ts` + `npx vitest run --config tests/integration/vitest.config.ts` 四件套全绿；新增 29 个服务端文件与 15 个控制台文件**每一个**都要在 §9.1 找到落点（P1-12 已补齐）。`npm test` 全绿**不等于** UI/集成通过，这是仓库已有的坑（README §13）。
4. **真机验收**必须执行 §9.3 的 PowerShell 脚本，并额外确认 AC-17（两次上游调用落在不同节点）与 AC-18（私网订阅被拒、公网订阅成功）。仅靠单测通过不算。
5. **AC-11（vless+reality / hysteria2 可拨号）需要真实 mihomo**。示例机场 100% 是这两种协议（R-3），验收环境必须装 core；若本轮砍掉 WP-7，则**不得**声称 AC-11/AC-12 的 core 部分已完成，README 也必须如实写明"当前只能服务 socks5/http 节点"。
6. **文档同批提交**：README §14、`.env.example`（18 条）、`scripts/rotate-encryption-key.mjs` 的 `SEALED_COLUMNS`、`.claude-index/index.md`（重新生成，路由数 66、表数 21）必须与代码一起进同一次提交，否则 `readme-contract.test.ts` 必红，且下一轮的人会按过期索引读到错的事实。
7. **`AIRPORT_CORE=none` 的默认安装不得静默失败**：未装 core 时节点标 `unsupported` 并在面板给出安装指引（§0.3/Q-11），**不得**把节点标成 `failing`、也不得因此挡住 socks5/http 节点可用。

### 已接受的残余风险（不阻塞放行，但必须在 README §14 写明）

| 风险 | 为什么接受 | 用户可见的表述 |
|---|---|---|
| R-2：`https.Agent.createConnection` 覆写是未文档化约定 | Node 已锁 >= 22.5，`agent.test.ts` 用真 TLS 服务打通，失败时有 Q-12 的备选（自建 socket） | "依赖 Node 的 createConnection 覆写；升级 Node 后若代理路径异常，见排障 §14.x" |
| R-4：lane 切组语义依赖"mihomo 在 CONNECT 时固定出站" | 已有 generation + 禁复用兜底，且 lane 数即并发出口上限 | "core 引擎的并发出口数 = `AIRPORT_CORE_LANES`" |
| R-10：每次体检都是一次真实连接 | 默认 12 节点/轮、最久未查优先、`AIRPORT_PATROL=off` 可全关 | "体检会消耗机场流量，建议巡检间隔 ≥ 5 min" |
| 同步明细不落库（P2-6，`airport_sync_runs` 只存计数） | 明细只在同步响应里可见，不影响正确性 | "同步报告只在当次响应中提供明细；需要留痕请保存页面导出" |
| 多实例不共享同一 DB | 既有架构如此（`node:sqlite` 单文件） | 已在 §0.4 与 README 已知限制写明 |

### 规模合理性结论（Right-sizing）

- **没有过度设计**：`provider_egress` / `provider_egress_airports` 是两张必要的小表（用真表而非 JSON 列，是为了让 `ON DELETE` 与顺序语义有 DB 保证）；双引擎是"零依赖先能用、可选内核补协议"的现实取舍，而非两条并行的架构。
- **v1 的欠定义比过度设计更严重**：12 条 P1 里有 7 条是"边界没写"（回落时机、pin 失效、并发同步、测速预算、`unsupported` 复位、`callIndex` 归属、gzip 契约），这些如果不写，实现者会在细节上各自发明，最终产出 3 套互不兼容的行为。v2 已逐条给默认答案，并把仍可延后的项放进了 §11 的砍序。
- **体量结论**：29 个服务端文件 + 15 个控制台文件 + 27 个新增测试 ≈ 4–6 个工程日；WP-0/1/4 完成即可交付"内置拨号器 + 手动节点 + 真实出网轮动"的最小可用版本，core 与巡检（WP-7/8）可后置而不影响用户诉求第 1/2/4/5 条的验收。

### 评审手续

- 本次评审**只改** `docs/plans/airport-egress-pool/spec.md`，未触碰任何源码、未执行 `git commit`。
- 文档版本已从 v1 bump 到 **v2**；`## 评审记录` 在文件顶部，`## 评审结论` 在文件末尾；4 个 P0 与 12 个 P1 **全部**在处理表里标为"已修复"并给出落点，**没有遗留未解决的 P0/P1**。
- 下次变更（实施期的任何口径调整）请在 §评审记录 追加 `Pn-15+` 行，而不是就地改掉 v2 的判定，以便追溯。

---

## 实施过程发现的方案缺陷（Issues Found During Implementation）

> 本节由实施轮追加（评审记录的"下次变更请在 §评审记录 追加 Pn-15+ 行"约定同样适用）。每条只写"方案与代码冲突之处"和"实际采用的做法"，不重述实现细节。

### I-1 两处目录级循环依赖，方案的文件清单缺两个模块（已修）

- `subscribe/parse.ts` 与 `subscribe/clash.ts` 在方案里互相 import（`parse` 要 `clashProxyToNode`，`clash` 要 `ParsedNode`/`normalizeNodeName`），`tests/ui/pages.test.ts` 的"source graph acyclic"直接判红。**实际做法**：新增 `subscribe/node-shape.ts` 承载 `ParsedNode`、`normalizeNodeName`、`isInformationalName`；`parse.ts` 与 `clash.ts` 各自向它取用，`parse.ts` 继续对外 re-export 原名。
- `provider-credentials/rotation.ts` 的 `AttemptBudget.calls` 要跨目标共享，而三家调用方（`relay-pool.ts`、`route-relay.ts`、`providers.ts` 的模型发现）都需要同一段"节点重试循环"；方案 §3.8.2 把它写成 `relay-pool.ts` 的私有函数，但 `relay-pool.ts` 本身 import `providers.ts`，于是 `providers -> relay-pool -> providers` 成环。**实际做法**：新增 `egress/attempts.ts`（`sendThroughPlan()` / `applyEgressTrace()`），三个调用方都从 egress 侧取用；`relay-pool.ts` 与 `route-relay.ts` 只保留各自的选路与日志落到 `logBase` 的逻辑。
- 同源问题：`egress/binding.ts` 里的 `putProviderEgress()` 原计划用 `getProvider()` 校验 provider 是否存在，会形成 `providers -> binding -> providers`。**实际做法**：改成一条 `SELECT id FROM providers`（binding 本就有 db 依赖）。

### I-2 `request_logs` 的四个 egress 列必须同时写进 `SCHEMA_DDL`（方案只列了 ADDITIVE_COLUMNS）

方案 §4.2/§6.2 只说"`ADDITIVE_COLUMNS` 追加四列"。但仓库既有测试 `provider-credentials/migration-v3.test.ts:153` 断言"**每个** additive 列都必须同时出现在 `SCHEMA_DDL` 里（新库一次建全，不需要 ALTER）"。**实际做法**：四列在 `request_logs` 的 `CREATE TABLE` 里也声明一份，`ADDITIVE_COLUMNS` 仍然保留（旧库靠它补列）。这条不是可选项，缺了就是启动后新库缺列。

### I-3 `core/process.ts` 必须额外导出 Clash API 目标（方案未列）

方案 §5.3 的 `EgressStatusPayload` 不含 `apiPort`/`secret`，但 §3.5.1 的 core 探测（`/proxies/{name}/delay`）和 §3.4.4 的 lane 租约都需要它。**实际做法**：`core/process.ts` 增 `coreApiTarget(): { port; secret } | null`（进程内单例，secret 不外流），`nodes/probe.ts` 经它取用。

### I-4 `reloadCoreConfig()` 的 HTTP 方法：用 `PUT /configs?force=true`

方案 §3.4.3 写 `POST`；mihomo/clash 文档口径是 `PUT /configs`。实现按文档走，并在 `core/api.ts` 注明原因。

### I-5 两处文件拆分（为守住 1000 行阈值）

- `src/components/console/types.ts` 因 C-EGRESS 的 DTO 转写涨到 1156 行，超过 `CLAUDE.md` 与 `readme-contract.test.ts` 的硬阈值。**实际做法**：C-EGRESS 段整体移到 `src/components/console/airport-types.ts`（461 行），`types.ts` 保留 `export * from './airport-types'`，既有 import 全部零改动（709 行）。
- `src/components/console/api/airports.ts` 一个 scope 文件会到 543 行，超过 `.claude-index/config.md` 对单文件的建议值。**实际做法**：拆成 `airports.ts`（23 个端点，259 行）与 `airports-shapes.ts`（响应归一化，326 行）。

### I-6 两个实现期发现的真 bug（已修 + 已加测试）

1. **同步永不幂等**：diff 用 `row.params_json !== JSON.stringify(node.params)` 比较，而无参数节点存的是 `NULL`，于是每个 socks5/http 节点每次同步都算 `updated`（违反 AC-2）。修法：`sync.ts` 内统一 `paramsJson(node)` 助手，插入、更新、比较三处同源。
2. **IPv6 字面量漏过 SSRF 第一段判定**：`URL.hostname` 保留方括号，`net.isIP('[::1]')` 返回 0，于是 `fe80::/10` 这类恒拒地址只靠第二段守卫兜底。修法：`fetch.ts` 判 IP 前先剥方括号。

### I-7 与方案不同但更严格的实现选择

- **builtin 探测测到"首个响应字节"**，而不是只验证隧道建立（§3.5.1 写的是"隧道 + GET probeUrl"，实现按字面做，并额外把"隧道通了但无响应"判为 `failing`）。
- **`markNodesUnsupported(engine)` 带参数**：语义是"当前可用的引擎"，未启用 core 时以 `builtin` 调用，把 core-only 协议标 `unsupported`；`AIRPORT_PATROL=off` 时 `shouldStartPatrol()` 仍取"或"（AC-16 有专门用例）。

### I-8 未完成项（诚实记录）

- `tests/unit/egress/agent.test.ts`（方案 §9.1 列出）未单独写：agent 的 `createConnection` 覆写、LRU 32、core 路径 `keepAlive:false` 的行为由 `tests/unit/egress/dispatch.test.ts`、`tests/unit/egress-core/lanes.test.ts` 间接覆盖（后者逐条断言"切组递增 generation 并失效该 lane 的连接"）。`tests/unit/egress/socks5.test.ts` 用本地假 SOCKS5 服务覆盖握手与 8 个 REP 映射。
- `tests/integration/egress-socks5.test.ts` 与 `tests/integration/egress-core-stub.test.ts`（方案 §9.1 的两个真 socket 集成用例）未新增；现有 `gateway-stub` / `pool-failover` / `pool-model-denied` 三个既有集成套件在改动后仍全绿（43 例）。
- **`egressAlerts` 横幅未实现**（§3.10 的可选观察项，§11 的砍序里排在第二位）：机场行的
  `summary` 已给出 `healthy/degraded/failing/unsupported/cooling`，README §14 因此描述的是
  机场行与引擎卡，而不是一条不存在的横幅。
- **AC-11（vless+reality / hysteria2 真实可拨号）未在本环境验收**：需要真实 mihomo 二进制与示例机场节点，本轮只验证到"配置生成逐协议正确 + lane 租约/切组语义 + 未启用 core 时标 `unsupported` 而不是 `failing`"。README §14 已按方案要求写明"未装 core 只能服务 socks5/http 节点"，未声称 core 部分已验收。

