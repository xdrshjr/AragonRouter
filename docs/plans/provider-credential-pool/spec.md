# 服务商 API 凭证池（Provider Credential Pool）— 设计文档

> 状态：**v4.1**（Iteration 3/3，Part III 已评审；Part III 自身版本：设计稿 v1 → **评审后 v2**，修订点在正文以「〔RV3-n〕」标注）。文末的「Part III — 迭代 3 增量设计」基线为 `1912c4d`（Part I + Part II 均已实现并提交），只描述相对它的增量：热路径 O(n²) 修复、`model_denied` 判定、真实浏览器验收、加密密钥轮换工具、运维手册，以及 S 级的 Webhook 告警与事件导出。以下 v3.1 说明保留。
> 此前状态：**v3.1**（Iteration 2/3，Part II 已评审；Part II 自身版本：设计稿 v1 → **评审后 v2**）。v1/v2 = 迭代 1 的设计与评审，**已实现并提交**（`d9f608e`）；v3 在文末追加「迭代 2 增量设计（Part II）」，只描述**相对 d9f608e 的增量**，Part I（§1–§10）仍是已落地基线，不重复、不回退。v3.1 = 吸收迭代 2 评审（RV2-1…RV2-22）后的版本，修订点在正文以「〔RV2-n〕」标注。
> 目标读者：下游实现工程师、测试工程师、评审。要求读完即可逐文件落地，无需再做设计决策。
> 约定：文档用中文；代码标识符、API 字段、控制台 UI 文案沿用仓库现状（英文）。
> 代码规范以 `CLAUDE.md`「Clean Code Guidelines」为准：单文件 ≤ 1000 行、单函数 ≤ 60 行、形参 ≤ 5、嵌套 ≤ 4、行宽 ≤ 100。

---

## 评审记录

### 迭代 3 评审（Part III，v4 → v4.1）

> 评审人：设计评审节点（Iteration 3/3）。方法：对照 `1912c4d` 的 `selection.ts`、`health.ts`、`rotation.ts`、`probe.ts`、`relay-pool.ts`、
> `route-relay.ts`、`crypto.ts`、`validation.ts`（`fingerprintKey`）、`db.ts`（`SCHEMA_DDL`、WAL pragma、`withTransaction`）、`rate-window.ts`、
> `patrol-scheduler.ts`、`pool-health.ts`、`env.ts`、`instrumentation.ts`、`stub-upstream.mjs`、`toolchain.test.ts` 与 `CLAUDE.md` 逐节核对 §22–§33；
> 其中 `MODEL_ACCESS_PATTERN` 用 Node 对 7 条代表性响应体实跑过。严重度口径同前。状态列：`已修` = 已在正文修订（括号内为落点）；`记录` = 不改设计，仅提醒实现者。
> **无 P0**；P1 共 6 项，均已修。

| # | 严重度 | 维度 | 问题 | 状态 |
|---|---|---|---|---|
| RV3-1 | P1 | 安全 / 可行性 | **Webhook 的 SSRF 守卫有三处会被绕过或写不出来**：① T-11 把校验全押在 `https.request` 的自定义 `lookup` 上，但主机名是 **IP 字面量**（`https://169.254.169.254/`、`https://[::1]/`、`https://0x7f.1/`）时 Node 直接 `net.connect`，**根本不会调用 `lookup`**，守卫整体失效；② Node ≥ 20 默认 `autoSelectFamily`，`lookup` 会以 `{all:true}` 被调用并要求回调数组形式，只实现单地址形式会在运行期直接报错；③ `ALERT_WEBHOOK_ALLOW_PRIVATE=1` 的范围未定义，若解读为“关闭整个守卫”，云元数据地址 `169.254.169.254` 也被放开 | 已修（T-11、§25.4、AC3-10、§33-4） |
| RV3-2 | P1 | 可行性 / 安全 | **“网关是否已停”的检测不成立**：T-8 / R3-6 靠 `BEGIN EXCLUSIVE` 失败判定网关在运行，但 `db.ts` 用 `journal_mode = WAL`，WAL 下 `EXCLUSIVE` 与 `IMMEDIATE` 等价且**不与读连接冲突**——一个空闲的网关进程持有连接却不在写，脚本照样拿到锁。结果：轮换完成后网关仍用旧密钥运行，之后新写入的凭证 / Webhook 密钥被旧密钥加密，重启换新密钥后这些行全部不可解 | 已修（T-8、§25.3、R3-6、AC3-8） |
| RV3-3 | P1 | 正确性 | **指纹重算的密钥语义含糊，易静默破坏去重**：`fingerprintKey` 的 HMAC 密钥是 `ENCRYPTION_KEY` 的 **64 字符十六进制字符串本身**（UTF-8），不是解码后的 32 字节；而 `parseEncryptionKey` 对大小写都接受，所以同一把密钥写成大写 / 小写会得到**不同指纹**。脚本若解码成字节、或把新密钥规范成小写而运维在 `.env.local` 里写大写，轮换“成功”但此后每次导入 / 去重都对不上。另外 dry-run 没有检查**现有指纹是否与旧密钥一致**，无法提前发现已漂移的行 | 已修（T-8、§25.3、AC3-7） |
| RV3-4 | P1 | 正确性 | **`MODEL_ACCESS_PATTERN` 有缺陷且证据只是自造桩**：① 多条分支用 `[^.]{0,60}`，遇到带点的模型 ID（`gpt-4.1`、`claude-3.5-sonnet`）即匹配失败——实测 ``The model `gpt-4.1` is not allowed for this key`` 返回 false；② Anthropic 的真实权限错误正文是 “…does not have permission to use the specified **resource**”，不含 `model`，T-5 要求 “`permission_error` 且正文含 `model`” 因此对**项目主协议**很可能一条都命不中，而 AC3-4 / 种子桩却自己编了一句含 `model` 的正文，测试会绿、真实价值未知；③ OpenAI 对“模型根本不存在（拼写错误）”与“无权访问”返回**同一句话**，无法区分，意味着对拼错模型名的请求会用满 `keyMaxAttempts` 次上游调用才把 404 回给客户端 | 已修（T-5、§25.2、AC3-4、§32、R3-3） |
| RV3-5 | P1 | 一致性 | **告警评估与巡检共用心跳，预算自相矛盾**：R3-11 写“单次评估预算 2 s”，T-11 单次投递超时 5 s，40 个服务商顺序投递最坏 200 s；`patrol-scheduler` 的 `running` 守卫会让整个心跳被占住，**接收端一挂，巡检就停摆** | 已修（T-12、R3-11、§25.4、§28） |
| RV3-6 | P1 | 完整性 | **`credential.auto_disabled` 的“上次游标”没有存储位置**：T-12 / §25.4 要“读取上次游标之后的 `auto_disabled` 事件”，§26 的 `settings` 新键清单里没有这个游标，实现者只能自造；首次启用时还会把历史上所有自动停用事件一次性当成新事件刷出去 | 已修（T-12、§26、AC3-12） |
| RV3-7 | P2 | 一致性 | 调度器启动条件写“巡检开启**或**配置了 Webhook”，但 Webhook 是运行时在 UI 里配的，而 `shouldStartPatrol` 只在启动时读环境变量（默认 `on`）。只有显式 `CREDENTIAL_PATROL=off` 时才有差别，且那时“配置后需重启才生效”。应改为：调度器在 `CREDENTIAL_PATROL≠off` **或** `POOL_ALERTS≠off` 时启动，Webhook 配置每个心跳从 `settings` 现读 | 已修（§28、T-12） |
| RV3-8 | P2 | 完整性 | 投递失败“下一次心跳重发、最多连续 3 次”意味着 3 分钟内用完全部机会，接收端重启 / 短暂故障就永久丢告警（直到级别变化） | 已修（T-12） |
| RV3-9 | P2 | 可行性 | 复杂度门易抖：n=1000 时新实现只要 ~0.1 ms，计时噪声与 GC 会让 `t(4000)/t(1000)` 偶发越过 6；且“旧实现必须红”只有在随机池里冷却 + 观察层占比足够高时才成立 | 已修（T-4、AC3-2） |
| RV3-10 | P2 | 安全 / 一致性 | 种子脚本以 `--admin-password <…>` 命令行传密码，与 T-8 “不接受命令行明文参数”的原则自相矛盾（进 shell 历史与进程列表） | 已修（§25.6） |
| RV3-11 | P2 | 完整性 | 质量门要求 `npx next build`，但 WP3-7 会长时间运行一个 `next dev` 实例；两者共用 `.next`，同时存在会互相破坏（Windows 上还会因文件占用失败） | 已修（§31 WP3-0 / WP3-8、AC3-15） |
| RV3-12 | P2 | 完整性 | `model_denied` 的真实代价被说成“偶发的多一次上游调用”：`failover` 池 `[无权限 A, 有权限 B…]` 中，**每个**请求该模型的客户端调用都会先浪费一次 A，并占用 `keyMaxAttempts` 与总尝试预算；A 之前连续 ≥ `keyMaxAttempts` 把无权限 Key 时，有权限的 Key 永远排不上。设计接受这一代价是合理的（否决 Key×模型黑名单也站得住），但需要如实写明并给运维缓解办法 | 已修（T-6、§25.7、§32） |
| RV3-13 | P2 | 完整性 | 其余 Webhook 细节：① 更换 URL / 密钥后，各服务商的 `alert_failures` 仍可能停在 3，新端点永远不会被尝试；② `test` 端点的限速写成“或者简化为进程内计数”，二选一未定；③ 载荷里的服务商名由管理员填写，未过 `redactSecrets`（标签过了，名称没过）| 已修（§27、§25.4、T-12） |
| RV3-14 | P2 | 完整性 | T-7 说“探测收到 `model_denied` 视为 `inconclusive`”，没写落点。`probe.ts` 的 `classifyFailure` 里只有 `kind === 'request'` 走 inconclusive 分支，其余落入 `failedProbe(verdict.kind…)`（类型是 `FailureKind`，加枚举后 `tsc` 会报错，但修法可能被实现成“强转”） | 已修（T-7、§28） |
| RV3-15 | P2 | 完整性 | 轮换脚本只从**进程环境变量**读旧密钥，而仓库里密钥放在 `.env.local`（Next 自动加载，shell 里没有）；运维直接跑脚本只会得到“ENCRYPTION_KEY 未设置” | 已修（T-8、§25.3） |
| RV3-16 | P2 | 体量 | 范围：5 个 M 项 + 2 个 S 项，其中 T3 的人工验收（15 条流程 × 3 视口 × 2 主题 + 36 张截图）工作量最大。评估后保留（§31 已有砍序，且 S 项整项可下线）；补充一条：砍掉 T6 / T7 时，README、`.env.example`、索引、`toolchain` 路由清单中对应条目也必须一并不出现，不得留下文档里有、代码里没有的功能 | 记录（§31） |

其余核对通过的事实（无需改动）：`selection.ts` 的现状与 F3-2 / F3-3 描述一致，`withTransaction` 本就可重入且 `node:sqlite` 同步，T-2 去掉非轮询策略的 `BEGIN IMMEDIATE` 安全；
`rate-window.ts` 的 `loadRatio` 是纯读，T-1 把 `load` 缓存成 `Map` 不改变语义；`relay-pool.ts` 在 `outcome.response` 非空时把上游应答（含失败的）交给 `proxy`，`route-relay.ts` 的 `attemptFromOutcome` 同理保留 `upstream`，
所以 `model_denied` 用尽后“把最后一次脱敏应答还给客户端”**无需改 `proxy.ts` / `upstream.ts`**；`credential_events.kind` 无 CHECK、`ON DELETE CASCADE` 不影响池级事件；
`credentials/events/route.ts` 已存在，新增 `events/export/route.ts` 与静态路径不冲突，`toolchain.test.ts` 当前计数确为 49，新增 3 个路由文件得 52；
`bufferErrorBody` 上限确为 256 KiB；`stub-upstream.mjs` 的 `authenticate` 前缀分支可向后兼容地追加；`scripts/start-dev.ps1` 已存在；`.gitignore` 的 `data/` 已覆盖默认库位置（`*.bak` 仍需追加）。

### 迭代 2 评审（Part II，v3 → v3.1）

> 评审人：设计评审节点（Iteration 2/3）。方法：对照 `d9f608e` 的 `health.ts`、`selection.ts`、`repository.ts`、`db.ts`
> （`SCHEMA_DDL` / `ADDITIVE_COLUMNS` / `ADDITIVE_COLUMN_INDEXES`）、`ui/Toast.tsx`、`ui/Modal.tsx`、
> `console/api/transport.ts`、`api-helpers.ts`、`next.config.ts` 与 `CLAUDE.md` 逐节核对 §11–§21。维度与严重度口径同迭代 1。
> 状态列：`已修` = 已在正文修订（括号内为落点）；`记录` = 不改设计，仅提醒实现者。**无 P0**；P1 共 8 项，均已修。

| # | 严重度 | 维度 | 问题 | 状态 |
|---|---|---|---|---|
| RV2-1 | P1 | 完整性 | **池预警误报**：`ok` 阈值 `usable ≥ max(2, …)` 使“只有 1 把 Key 且完全健康”的服务商（迭代 1 迁移出来的全部老部署都是这种形态）永久为 `low`，升级后 Overview 立刻出现警示横幅；停用的服务商也会进 `poolAlerts` | 已修（§13.3） |
| RV2-2 | P1 | 一致性 | **自动停用的计数口径自相矛盾**：N-7 用 `consecutive_failures`，但它由线上流量与探测、且由 `invalid/exhausted/rate_limited/error` 四种失败共同累加（`health.ts`）。线上 2 次 401 + 巡检 1 次 invalid 就会达到 3 → 违背 “线上流量永不自动停用 / 仅连续探测 invalid” 与 AC2-4 | 已修（N-7、§14.2、AC2-4） |
| RV2-3 | P1 | 完整性 | **巡检会被死 Key 饿死**：N-6 让观察层优先、每轮 10 把。池里 100 把已知失效 Key（自动停用默认关）会每轮占满批次，真正“悄悄变坏”的健康 Key 永远轮不到，与“池会不会悄悄烂掉”的目标相反 | 已修（N-6） |
| RV2-4 | P1 | 完整性 | **“整体跳过 inconclusive 服务商” 无判定依据也无持久化**：不知道依据哪些字段、何时解除，实现者只能自行发明 | 已修（N-6、§13.2、§14.2） |
| RV2-5 | P1 | 安全/完整性 | **按筛选批量删除的范围漂移**：用户看到并键入确认 “DELETE 1000”，服务端执行时再解析 `filter`，期间新增/变更的匹配项会让实际删除数 ≠ 确认数，且删除不可撤销 | 已修（N-13、§13.6、§15、AC2-11） |
| RV2-6 | P1 | 一致性 | **sparkline 数据源不存在**：§13.4 要求行内 24 h 迷你图，但 `usage` 的 `perCredential` 没有时间序列，只有池级 `buckets` | 已修（N-8、§13.4、§15） |
| RV2-7 | P1 | 一致性 | **RPM 避让层位置不合理**：把达到软上限（仍健康）的 Key 排在冷却层之后，意味着池里只要有任何冷却中的 Key（多半正失败），请求就会先去撞它们；`keyMaxAttempts=3` 时饱和的健康 Key 实际永不被用，软上限反而制造故障 | 已修（N-10、§13.5、AC2-9） |
| RV2-8 | P1 | 可行性 | **遗漏必须改动的既有组件**：① `Toast` 无 action 能力（Undo 做不出来）；② `transport.ts` 只解析 JSON、不支持 `keepalive`，CSV 下载与 `pagehide` flush 都过不了“唯一 fetch 约束”；③ `ConfirmDialog` 实际在 `ui/Modal.tsx`（原文写“以现状为准”） | 已修（§16、§13.6） |
| RV2-9 | P2 | 完整性 | `probe` 事件 kind 与 N-1 矛盾：前端批量检测每把 Key 调一次单检端点，若每次探测都写 `probe`，1000 把就是 1000 条事件 | 已修（N-1、§13.1、§14.1） |
| RV2-10 | P2 | 一致性 | N-11 以“CHECK 约束无法放宽”否决加权策略，但 `credential_events.kind` 自己也写了 CHECK，下个迭代加一个 kind 就要整表重建 | 已修（§14.1） |
| RV2-11 | P2 | 完整性 | 巡检 `patrol_last_run_at` 在**结束时**才写：进程中途崩溃/超时会让该 provider 下一轮立刻重跑；“留给下一轮”与 30 min 间隔语义冲突；同机多进程会重复巡检 | 已修（§13.2） |
| RV2-12 | P2 | 完整性 | `recordCredentialOutcome` 返回前后状态：成功分支当前不读行（`health.ts`），需新增一次主键读取；必须与写入在同一同步块内，否则前后状态不一致 | 已修（§13.1） |
| RV2-13 | P2 | 完整性 | 事件抖动：Key 在 `ok ↔ rate_limited` 间每个请求翻转一次会让热路径每请求多一次 INSERT | 已修（N-1） |
| RV2-14 | P2 | 完整性 | 用量统计口径：`request_logs` 没有 `provider_id` 列；`failures = status ≥ 400` 会把客户端 400/404/422 记到 Key 头上；已删凭证的日志会从池合计中消失 | 已修（N-8、§13.4） |
| RV2-15 | P2 | 完整性 | `usable` 与既有 `CredentialSummary.available` 口径不同（后者只减冷却，不减 invalid/exhausted/过期），且 cooling 与 attention 相互重叠，不能做减法；pool-health 应扩展既有 `SUMMARY_SQL` 而非另写一套 | 已修（§13.3、§16） |
| RV2-16 | P2 | 体量 | `crud.ts` 已 437 行，Part II 还要塞入新字段、`set-expiry`、导入 `format`/`duplicates`、全部事件写入，且 CRUD 函数没有 actor 入参（形参 ≤5） | 已修（§16） |
| RV2-17 | P2 | 完整性 | 导入：`label` 在库里**不唯一**（无 UNIQUE），`key-label` 中重复标签/与既有标签同名的行为未定义 | 已修（N-15、§13.7） |
| RV2-18 | P2 | 体验 | 延迟删除在 `visibilitychange:hidden` 立即 flush：用户切个标签页就等于放弃 Undo，且与“最坏结果是该删的还在”的安全侧原则矛盾 | 已修（N-14） |
| RV2-19 | P2 | 性能 | URL 状态用 `router.replace`：App Router 下仅改查询串也会对动态路由发起一次 RSC 请求，输入防抖后仍是每次一次服务端往返 | 已修（§13.6） |
| RV2-20 | P2 | a11y | 单字符快捷键（`/`、`?`）违反 WCAG 2.1.4（需可关闭/重映射或仅在聚焦时生效）；整行点击开抽屉对键盘不可达，且会与行内复选框/开关/菜单冲突 | 已修（§13.6、§13.8） |
| RV2-21 | P2 | 完整性 | 其余补充：新增列必须同时进 `SCHEMA_DDL`（新库）与 `ADDITIVE_COLUMNS`；`request_logs` 大表首次建索引会拖慢启动；`instrumentation.ts` 必须在 `nodejs` 分支内**动态** import（Edge 打包不允许 `node:sqlite`）；CSV 文件名不得含 provider 名；“巡检 10 把/轮”需在 UI 给出覆盖周期提示 | 已修（§14.2、§13.2、§13.6、R2-15…17） |
| RV2-22 | P2 | 体量 | 范围：M 项含 9 个主题、8 个工作包，单轮偏满。评估后保留（各 WP 可独立合并，S 项可整项延后），但**砍序**写明：时间不足时先砍 WP2-6，再砍 N-14 撤销，最后才碰 N6 的 CSV | 记录（§19） |

其余核对通过的事实（无需改动）：`withAdmin` 的 handler 带 `context.user`，可得 `admin:<userId>` actor；`request_logs.credential_id/credential_attempts`
与 `ADDITIVE_COLUMN_INDEXES` 机制已存在，新索引只需追加条目；Next 15.5 的 `src/instrumentation.ts` 无需实验开关；`redactSecrets/redactPreview`
已存在于 `upstream.ts`；`PROVIDER_CREDENTIALS_MAX=2000` 与 `FILTER_SCOPE_MAX` 一致；`label` 本就不要求唯一，不需要迁移。

### 迭代 1 评审（Part I，v1 → v2，已落地）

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

## 评审结论（迭代 1 · Part I）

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

### 迭代 2（Part II）实施记录

> 实现节点（Iteration 2/3）记录。设计主体（N-1…N-16、C2-1…C2-7）未变；下列为落地时发现的文档缺陷、被迫的偏离与补充，均已按右列方案实现并有测试。

| # | 发现 | 修正与落点 |
|---|---|---|
| IM2-1 | §13.1 / R2-14 要求 `recordCredentialOutcome` “返回 `{previous,next}`、旧调用方忽略即可”。但既有测试里有 `(): void => recordCredentialOutcome(...)` 这类带显式 `void` 返回类型的箭头函数，返回值会让 `npm run typecheck` 变红，而 AC2-17 又要求既有用例零修改 | `health.ts` 新增 `bookCredentialOutcome(): OutcomeTransition`（含 `previous/next/patrolInvalidStreak`），`recordCredentialOutcome` 保持 `void` 并转调它；事件触发与 `patrol_invalid_streak` 维护都在 `bookCredentialOutcome` 内 |
| IM2-2 | §13.4 写“SQL `GROUP BY created_at / bucketMs`”。`node:sqlite` 把 JS 数字按 REAL 绑定，`created_at / ?` 变成浮点除法，所有桶都对不上（测试首跑全 0） | `usage.ts` 用 `CAST(r.created_at / ? AS INTEGER)`；另外桶网格比窗口多一格（13 / 25 / 29），因为“现在”很少落在桶边界上，最老的一格只有一部分在窗口内；总数按真实窗口 `now - 窗口长度` 统计，桶也用同一个下界，二者口径一致 |
| IM2-3 | §N-6 写“仅跳过 `last_status` 为 404/405/501 的那几把”，但“立即巡检”若沿用同样的跳过，会因为上一轮探测把这些 Key 的 `last_status` 写成 404 而永远选不出对象，`unsupported` 无法被重新验证 | `pickPatrolTargets(…, {retryInconclusive})`：定时 tick 跳过，`runPatrolNow` 传 `true`；测试 `providers without /v1/models` |
| IM2-4 | N-6 要求“有任一凭证探测得到非 `inconclusive` 结果”时解除 `unsupported`，设计里没有落点；`probe.ts` 直接依赖 `patrol.ts` 会成环（patrol → probe） | 新增小模块 `patrol-state.ts`（巡检列的读写与 `clearPatrolUnsupported`），`probe.ts` 在得到非 inconclusive 结果后调用；`providers.ts` 在 `baseUrl/protocol` 变化时同样调用 |
| IM2-5 | 事件表 `credential_id` 是 `NOT NULL`，而 N-1/§13.1 要求批量动作与导入“只写一条汇总事件”，汇总事件没有单一凭证 | 汇总事件的 `credential_id` 存空串 `''`、`label` 为 `N keys`；`CredentialEvent.credentialId === ''` 即“池级事件”，单凭证时间线不会包含它 |
| IM2-6 | N-14/§13.1 的 `ActionContext = {actor, now?}`；`createCredential/updateCredential/bulk…` 已有位置参数 `now`，改签名会破坏既有调用与测试 | 保持位置参数 `now` 不变，在末尾追加 `context: ActionContext`（默认 actor 为 `system:unknown`，从不为空）；`deleteCredential(providerId, id, context)` 没有位置 `now`，用 `context.now`；批量走新的 `runBulkAction(providerId, request, now, context)`，旧的 `bulkCredentialAction(providerId, action, ids, now, context)` 作为薄封装保留 |
| IM2-7 | 设计未规定重新启用的 Key 如何处理 `patrol_invalid_streak`。若不清零，被自动停用的 Key 被管理员重新启用后，下一次巡检的一次 `invalid` 就会立刻再次把它关掉 | 单个 PATCH `enabled:true` 与批量 `enable` 都会把 `patrol_invalid_streak` 置 0（`resetCredentialHealth`、换 Key 本来就会清零）；README 已写明 |
| IM2-8 | §13.3 “`healthy` 过滤”未说明与过期的关系 | `status=healthy` 额外排除已过期的 Key（迭代 1 里没有过期概念，对没有 `expires_at` 的池结果不变）；新增 `expiring` / `expired` 两个过滤值，按 `enabled = 1` 计数，已停用 Key 的到期日不影响池 |
| IM2-9 | §16 把 `rotation.ts` 的“`no_credential` 原因细分”和“RoutePreview 排除原因”并列，但仓库里没有任何“预览某条路由会用到哪些凭证”的实现（`model-routes/[id]/preview` 只看目标，不看凭证） | 只改了 `rotation.ts` 的 503 文案（`… has no usable credential (all credentials expired)`，其余情形文案与迭代 1 逐字相同）；预览端点无对应实现，不改 |
| IM2-10 | N-10 的 `CredentialStub.rpmLimit` 若设为必填，会让既有 `selection.test.ts` 里手写的 stub 对象无法通过类型检查 | 字段为可选（`rpmLimit?: number \| null`），`orderCredentials` 的新入参 `load?` 缺省恒为 0，层序与迭代 1 逐项一致 |
| IM2-11 | §19 WP2-0 要求清理“`%MUT%`”等根目录残留。`%MUT%/` 是被 `.gitignore` 忽略的整树拷贝，其中 `node_modules` 是指向仓库 `node_modules` 的符号链接 | 先单独 `rm` 掉该符号链接再删目录，确认真实 `node_modules` 完好；`.gitignore` 增加 `/vitest-*.txt`、`/*.done`（`*.log` 与 `%MUT%/` 本来就被忽略） |
| IM2-12 | IM-9 的端到端：`scripts/test-api.ps1` 只有一个桩上游，且 `pickPoolProvider` 总是选“最早创建的同协议 Provider” | 桩上游新增规则：凭证以 `stub-rate-limited` 开头（或在 `STUB_RATE_LIMIT_KEYS` 里）一律 429；脚本在 [18] 之后新增 [19]，把一把限流 Key 加进**已有**的 anthropic Provider（`failover` 策略、设为首选），断言“200、上游恰好两次请求、该 Key `rate_limited`、时间线有对应事件”，原清理/停机步骤顺延为 [20]–[22]；同一场景另有进程内的 `pool-failover.integration.test.ts` |
| IM2-13 | 单测 `toolchain.test.ts` 的路由清单与数量 | 43 → 49（`credentials/{ids,events,usage,export}`、`[credentialId]/events`、`patrol/run`），注释同步 |

---
---

# Part II — 迭代 2 增量设计（v3）

> 作者：设计节点（Iteration 2/3）。基线：提交 `d9f608e`（凭证池已落地：`provider_credentials` 表、轮换引擎、探测、
> 单个/批量检测、`.txt` 导入、`/console/providers/[id]` 工作台；tsc 无错，unit 1326 / UI 1193 / integration 185 通过）。
> 本部分的编号前缀为 `N-`（决策）、`AC2-`（验收）、`R2-`（风险）、`WP2-`（工作包），与 Part I 互不冲突。
> 约定同 Part I：文档中文，标识符/API/UI 文案英文；`CLAUDE.md` 阈值（≤1000 行 / ≤60 行函数 / ≤5 形参 / 嵌套 ≤4 / 行宽 ≤100）照旧适用。

## 11. 迭代 2 概述

迭代 1 交付的是「**能用**的池」：一个服务商可挂上千把 Key，管理员能增删改查、启停、单个/批量检测、`.txt` 导入，
线上请求在池内自动换 Key。它回答了「池能不能工作」，但还没回答运维每天真正会问的四个问题：

1. **这把 Key 到底发生过什么？** 现在只有“当前状态”一个快照。Key 为何变红、何时恢复、是谁关掉的，无处可查。
2. **池会不会在我没看的时候悄悄烂掉？** 健康状态只在有流量或有人点 Test 时才更新；冷却到期的失效 Key 要等一次真实请求去“复验”，
   即让一位真实用户承担探路代价。没有任何后台巡检，也没有“池快见底”的主动提示。
3. **每把 Key 实际扛了多少活？** 只有终身 `success_count/failure_count`，看不到近 24 小时的承载、故障转移率、延迟与 token。
4. **千把 Key 的池好不好管？** 列表无排序，无“选中全部匹配项”，筛选条件刷新即丢，删除不可撤销，Key 没有备注与到期日。

迭代 2 的目标是把池从“能用”推到“**可运营**”：补上**事件时间线**（可追溯）、**后台巡检**（自愈 + 提前预警）、
**用量统计**（可观测）、**元数据与到期管理**（备注 / 到期日 / 单 Key RPM 软上限）、**大池管理人体工学**（服务端排序、按筛选条件全选、
URL 状态、撤销与键入确认、CSV 元数据导出）、**导入增强**（`key,label` 两列格式、重复项指向既有标签），并清偿迭代 1 遗留的债务
（IM-9 端到端、仓库根目录临时文件、`test-api.ps1` 收尾竞态）。

原则不变：**向后兼容、失败可解释、密钥永不外泄**。所有新增列均 additive；没启用巡检、没填新字段的部署，转发行为与迭代 1 **逐字节一致**；
所有新接口仍是 `withAdmin`，响应与事件详情里**不含 Key 明文**。

**优先级**：`M`（必做，验收阻塞）/ `S`（应做，时间不够可整项延后，不得半成品上线）。

| 编号 | 主题 | 优先级 |
|---|---|---|
| N1 | 凭证事件时间线（`credential_events`） | M |
| N2 | 后台巡检（Patrol）+ 自动停用 + 池预警 | M |
| N3 | 用量统计（取自 `request_logs`） | M |
| N4 | 凭证元数据：备注 / 到期日 / RPM 软上限 | M（备注、到期）/ S（RPM） |
| N5 | 大池管理：服务端排序、按筛选全选、URL 状态 | M |
| N6 | 安全网：撤销、键入确认、CSV 元数据导出 | S |
| N7 | 导入增强：`key-label` 格式、重复项指向既有标签 | M |
| N8 | UI 打磨：详情抽屉、窄屏、a11y 复核 | M |
| N9 | 债务清偿：IM-9 端到端、根目录清理、脚本收尾 | M |

## 12. 迭代 2 关键决策（Decision Log）

| ID | 决策 | 理由 |
|----|------|------|
| N-1 | 事件只记**状态变化与管理动作**，不记每次成功/失败请求；热路径仅在 `health` 发生变化时多一次 `INSERT`。**探测本身不写事件**（管理员的单个/批量 Test、巡检都只在 `health` 变化时落一条 `health_changed`，`actor` 区分来源），因此不存在 `probe` 事件 kind〔RV2-9〕。**抖动抑制**：同一凭证 60 s 内最多写 6 条 `health_changed`，超出的丢弃，并在其后第一条被写入的事件 `detail` 末尾追加 `(+N suppressed)`〔RV2-13〕。保留策略：每 provider 最多 5000 行且不超过 30 天，每写入 200 次顺带清理一次 | 事件表若随流量线性增长会拖垮 SQLite；“变化”本身才是运营关心的信息（R-9 的结论不变）；`ok↔rate_limited` 每请求翻转的 Key 不能把热路径变成每请求一次 INSERT |
| N-2 | `credential_events.credential_id` **不建外键**，`provider_id` 才 `ON DELETE CASCADE`；凭证被删后其事件保留到过期，UI 以 label 快照展示 | 否则“谁删了这把 Key”这条最重要的审计记录会随凭证一起消失 |
| N-3 | 事件 `detail` 写入前一律过 `redactSecrets`，只存 ≤200 字符；`actor` 只存 `admin:<userId>` / `system:patrol` / `system:traffic` / `system:probe` / `system:import`，不存 IP、UA | 事件表也是“可能被导出/截图”的表面，守住“Key 永不外泄”（延续 D-15） |
| N-4 | 巡检由进程内定时器驱动：`src/instrumentation.ts` 的 `register()`（仅 `NEXT_RUNTIME==='nodejs'`、`NEXT_PHASE!=='phase-production-build'`、`CREDENTIAL_PATROL!=='off'` 时）启动一个 `unref()` 的 60 s 心跳；单例用 `Symbol.for('aragon.credentialPatrol')` 挂 `globalThis`（沿用 RV-11 的做法） | 不引入 cron/队列依赖；与 Next 15 官方 instrumentation 钩子一致；多 bundle / 热重载下仍只有一个定时器 |
| N-5 | 巡检**每 provider 独立开关**（`patrol_enabled` 默认 `0`）；开启后默认间隔 30 min（5–1440）。上游成本由管理员自己选择 | 探测会消耗上游请求额度、可能触发风控（R-6 同源）；默认不改变任何现有部署的上游流量 |
| N-6 | 巡检选择对象：只考虑 `enabled=1`、未过期、**冷却已到期**（`cooldown_until` 空或 ≤ now）、不在 `inFlightProbes` 中的凭证，分两个配额：**复验配额**（上限 `PATROL_BATCH - PATROL_SWEEP_SLOTS` = 7）取观察层（D-14：最近为 invalid/exhausted），按 `last_checked_at` 最旧优先；**巡视配额**（保底 `PATROL_SWEEP_SLOTS=3`，复验配额用不满时顺延给它）取非观察层，顺序 `unknown` → `last_checked_at` 最旧。每 provider 每轮合计最多 `PATROL_BATCH=10` 把，全局并发 ≤ `PATROL_GLOBAL_CONCURRENCY=3`。**`inconclusive` 判定**：一轮里所有已探测凭证都是 `inconclusive`（探测结果 `last_status ∈ {404,405,501}`）且至少 3 把 → 在 `patrol_last_summary` 写 `unsupported:true`，之后的 tick 整体跳过该 provider，直到管理员点 **Run patrol now**、修改 `baseUrl/protocol`，或有任一凭证探测得到非 `inconclusive` 结果；不足 3 把时不置位，仅跳过 `last_status` 为 404/405/501 的那几把〔RV2-3、RV2-4〕 | 巡检的价值有二：让观察层 Key 在没有真实用户流量时完成复验；以及发现“悄悄变坏”的健康 Key。若观察层独占批次，100 把死 Key 会永远饿死后者。覆盖周期：`ceil(池大小/批大小)×间隔`，UI 需如实提示（R2-15） |
| N-7 | **自动停用**（`auto_disable_after`，0=关，默认 0，范围 0–20）：用**专用计数列** `provider_credentials.patrol_invalid_streak`（additive，默认 0）记账——巡检探测得到 `invalid`（401/403）时 +1；**任何来源的成功**（线上流量、手动 Test、巡检）、巡检得到的**非 `invalid`、非 `inconclusive`** 失败（`rate_limited`、`exhausted`、`error`），以及管理员重置健康/换 Key 时清零；达到 N 时置 `enabled=0` 并写事件 `auto_disabled`。**线上流量与管理员手动 Test 的 `invalid` 既不累加也不触发**〔RV2-2〕；`exhausted/rate_limited/error` 永不触发 | 停用是不可见的破坏性动作，必须显式 opt-in；限定为明确的“凭证无效”信号；`consecutive_failures` 混合了线上流量与四种失败类型，不能复用；线上流量里的 403 可能只是模型权限（R-3） |
| N-8 | 用量统计**不新增表**，直接聚合 `request_logs`（已有 `credential_id`、`credential_attempts`、`latency_ms`、token 列），并新增索引 `idx_request_logs_credential(credential_id, created_at DESC)`；窗口白名单 `1h/24h/7d`；一次请求只归属“最终服务（或最后失败）的那把 Key”。**口径**〔RV2-14〕：`request_logs` 没有 `provider_id`，池级合计以 `credential_id IN (该 provider 现有凭证)` 圈定，故**已删凭证的日志不计入、`credential_id` 为空的请求（如 `no_credential` 503）不计入**，UI 文案注明；`failures` = 最终 `status ∈ {401,402,403,429}` 或 `≥ 500`（客户端自身的 400/404/422 不算 Key 的失败）。**时间序列**〔RV2-6〕：`perCredential` 不含序列；行内只显示 24 h 请求数（文本），池级序列在 `pool.buckets`，单凭证序列只在抽屉里按需取（`usage?credentialId=`，同样的分桶） | 零写放大；与日志保留策略天然一致。局限（被换掉的中间 Key 看不到）由事件时间线补足，并在 UI 文案里明说；行内逐行 sparkline 要为 2000 把 Key 各带 24 个桶，收益不抵体积 |
| N-9 | `note`（≤200）与 `expires_at`（可空）为 `provider_credentials` 的 additive 列；**已过期的凭证在选择阶段与禁用等价**（`enabled=1 AND (expires_at IS NULL OR expires_at>now)`），不自动改 `enabled`，到期日被清除或延后即自动恢复 | 到期是时间事实而非管理动作；不改 `enabled` 就不需要后台任务来“恢复”，也不丢管理员的启停意图 |
| N-10 | `rpm_limit`（可空，1–100000）为**软上限**：进程内滑动窗口（`globalThis` 上 `Map<credentialId, number[]>`，60 s）统计本进程发出的尝试数；达到上限的 Key 在选择排序时进入**“限流避让层”**，位置在**正常层之后、观察层之前**：层序为 正常 → 避让 → 观察 → 冷却（只排序、不摘除，与 D-14/F7 一致）；避让层内按“窗口内尝试数 / `rpm_limit`”升序。原因：达到软上限的 Key 仍然健康，应优先于已知失效或正在冷却的 Key〔RV2-7〕。轮转游标仍只在**正常层非空**时推进 | 在 429 发生前主动避让；多实例/重启后计数清零属已知局限（多实例共享池状态仍是非目标） |
| N-11 | **不做**加权策略：`providers.key_strategy` 的 CHECK 约束随 additive 列固化在旧库里，SQLite 无法原地放宽，改约束需要整表重建，风险远大于收益 | 记录为被否决方案，避免下游重复评估；“大额度 Key 多分担”用 `position` 优先级 + `failover` 策略表达 |
| N-12 | 列表排序：`sort ∈ {priority,label,health,lastUsed,lastChecked,latency,failures,expires,created}`（白名单，映射到固定 SQL 片段，绝不拼接请求值），`order ∈ {asc,desc}`。`sort=priority`（默认）继续用游标分页；其余排序用 `offset` 分页（`offset ≤ 5000`），响应带 `total` | 游标需要稳定唯一键，多列可空排序下难做；池上限 2000，offset 成本可接受 |
| N-13 | “按筛选条件全选”：`bulk` 支持 `filter:{status,search}` 作为 `ids` 的替代作用域，另增 `GET …/credentials/ids`；服务端解析成 id 集合（上限 `FILTER_SCOPE_MAX=2000`，即池上限），前端先取得数量再提交。**范围漂移保护**〔RV2-5〕：凡带 `filter` 的 `bulk` 请求**必须**同时带 `expectedTotal`（用户确认时看到的数量）；服务端解析后数量 ≠ `expectedTotal` → `409 {error:{code:'scope_changed', actual}}`，**一行都不改**，前端提示 “The list changed — N keys match now” 并刷新让用户重新确认。`ids` 作用域不受影响 | 客户端分页只持有部分行，“全选 1000 条”不能靠逐页点；服务端解析避免客户端提交超大 id 列表 |
| N-14 | 删除的撤销：**1–19 把**用客户端延迟提交（8 s `Undo` Toast；仅在组件 `unmount` / `pagehide` 时立即 flush，flush 用 `fetch keepalive`；**不**在 `visibilitychange:hidden` 时 flush——切标签页不应等于放弃 Undo，页面被系统杀掉的最坏结果是“该删的还在”，属安全侧〔RV2-18〕；同时有多笔待删时各自独立计时，互不 flush）；**≥20 把或“按筛选全选”**不做撤销，改为键入确认（输入 `DELETE <数量>`） | 服务端软删除要改动所有查询与唯一约束，不值得；延迟提交 + 大批量键入确认覆盖“手滑”与“误删整池”两类事故 |
| N-15 | 导入新增 `format: 'keys'(默认) \| 'key-label'`：`key-label` 每行 `KEY` 后跟一个 `,` 或 TAB 再跟标签（≤64，取第一个分隔符之后的剩余部分并 trim）；`keys` 行为与迭代 1 **完全一致**。`label` 在库里**不要求唯一**（无 UNIQUE），所以 `key-label` 中重复标签、与既有凭证同名的标签都**照常导入**，不报错、不自动改名；只有 Key 本身重复（指纹相同）才算 duplicate〔RV2-17〕；标签为空/缺失 → 走默认标签序号；超长（> 64）→ 该行记入 `invalid`（`reason:'label_too_long'`），不截断 | 显式开关避免改变既有语义（`sk-…,` 尾随逗号会被剥掉）；标签含逗号时仍可用 |
| N-16 | CSV 导出只含元数据：`label,maskedKey,enabled,health,availability,lastStatus,lastCheckedAt,lastUsedAt,successCount,failureCount,note,expiresAt,createdAt`；单元格以 `=,+,-,@,TAB,CR` 开头时前置 `'`（CSV 注入防护）；上限 2000 行，`Content-Disposition: attachment` | 审计与交接需要；不含明文 Key（Part I 非目标“Key 明文导出”不变） |

## 13. 技术设计（迭代 2）

### 13.1 事件时间线（N1）

```
recordCredentialOutcome(...)        // health.ts —— 现返回 void；本迭代改为返回 {previous, next}（旧调用方忽略返回值即可，R2-14）
                                    // 成功分支目前不读行：需在写入前加一次主键 SELECT health（微秒级），
                                    // 且“读 → 写”必须在同一同步块内、中间不得 await（node:sqlite 同步，进程内即原子）〔RV2-12〕
  └─ if previous.health !== next.health
       appendCredentialEvent({kind:'health_changed', from, to, status, detail, actor:'system:traffic'|'system:probe'|'system:patrol'})
管理动作 crud.ts：create/import/update/enable/disable/delete/replaceKey/resetHealth/makePrimary 各写一条（actor 由路由层传入）
```

* 新模块 `provider-credentials/events.ts`：`appendCredentialEvent(db, input)`、`listCredentialEvents(scope, {limit,cursor,kind?})`、`pruneCredentialEvents(providerId, now)`、`EVENT_KINDS` 常量。写入失败**不得**影响主流程（`try/catch` 后 `console.warn`；这是全仓唯一允许吞异常的新增点，因为事件是旁路审计，需在注释里写明原因）。
* 事件写在 `recordCredentialOutcome` 的状态更新**之后**（不在其事务内），保证热路径的记账一致性不受事件表影响。
* 批量动作（bulk / import）按**一条汇总事件**写入（`detail: "disabled 37 credentials"`、`import: 120 added, 4 duplicates`），不逐把写，避免 1000 把导入产生 1000 条；单把动作逐条写。
* `kind` 枚举（**无 `probe`**，见 N-1）：`created imported updated key_replaced enabled disabled deleted health_changed reset_health made_primary auto_disabled`。枚举只在 `events.ts` 的 `EVENT_KINDS` 与读接口的 `kind` 过滤里校验，**表上不加 CHECK**（§14.1）。
* 管理动作的 `actor` 来源：`withAdmin` 的 `context.user.id` → `admin:<userId>`。`crud.ts` 的函数已接近 5 形参，**不再追加位置参数**，统一新增一个 `ActionContext = {actor: string; now?: number}` 对象参数。
* UI：行点击打开**详情抽屉**（§13.8），Activity 页签用 `GET …/credentials/:cid/events` 渲染时间线（图标 + 相对时间 + 绝对时间 `title`）。

### 13.2 后台巡检（N2）

```
instrumentation.register()
  └─ startPatrolScheduler()        // 单例；setInterval(tick, 60_000).unref()
tick():  if running return; running = true
  └─ runPatrolTick({now, fetchImpl, concurrency})      // patrol.ts，测试可直接调用
       1. providers WHERE patrol_enabled=1 AND (patrol_last_run_at IS NULL OR now - patrol_last_run_at >= interval)
          AND patrol_last_summary 未标记 unsupported
       2. **认领**（先于探测）：UPDATE providers SET patrol_last_run_at=now WHERE id=? AND
          (patrol_last_run_at IS NULL OR patrol_last_run_at <= now - interval)；changes=0 → 别的 tick/进程已认领，跳过〔RV2-11〕
       3. 每个 provider：pickPatrolTargets(providerId, PATROL_BATCH)   // N-6 的两个配额
       4. 有界并发探测（复用 probeCredential，actor='system:patrol'）；结果走同一套 recordCredentialOutcome
       5. 若 auto_disable_after>0：按 N-7 更新 patrol_invalid_streak；达阈值 → setEnabled(false) + 事件 auto_disabled
       6. UPDATE providers SET patrol_last_summary=json(…)   // 含 unsupported / partial 标记
```

* 每次探测前复查凭证仍存在、`enabled` 且未过期（RV-10 同款竞态）；整轮有总时限 `PATROL_TICK_BUDGET_MS=45_000`，超时则剩余对象**放弃本轮**（认领已把 `patrol_last_run_at` 推进，不会下一个 60 s 心跳立刻重跑），summary 标 `partial:true`，下一个间隔自然轮到——对象是按 `last_checked_at` 最旧优先挑的，所以被放弃的对象下一轮排在最前，不会饿死。
* 并发保护有两层：进程内 `running` 标志防 tick 重入；**数据库认领**防同机多进程（如 pm2 cluster）重复巡检。多实例共享状态仍是非目标，README 写明“多进程各自巡检时靠认领串行化，但 RPM 窗口仍是每进程”。
* **导入 instrumentation 的写法**〔RV2-21〕：`register()` 必须在 `NEXT_RUNTIME==='nodejs'` 分支内**动态** `await import('@/lib/provider-credentials/patrol-scheduler')`，顶层静态 import 会让 Edge 打包链路解析到 `node:sqlite` 而构建失败。
* `tick` 内任何异常只 `console.error`（过 `redactSecrets`）并继续——定时器不能因一次异常死亡。
* 无常驻进程的运行形态（`next build`、Edge、serverless）不巡检，README 写明；管理员可在详情页点 **Run patrol now**（`POST …/patrol/run`，同一 `runPatrolTick` 针对单个 provider，忽略间隔但仍受批大小与并发限制）。
* 新环境变量 `CREDENTIAL_PATROL`（`on`/`off`，缺省 `on`；`off` 时调度器不启动，手动 Run now 仍可用）。

### 13.3 池预警（N2）

`PoolHealthSummary = {total, enabled, usable, cooling, attention, expiring, expired}`；`usable` = 启用、未过期、未冷却、`health ∉ {invalid,exhausted}`。`level`：令 `threshold = min(enabled, max(2, ceil(enabled*0.2)))`，则 `ok`（`usable ≥ threshold`）→ `low`（`1 ≤ usable < threshold`）→ `depleted`（`usable = 0` 且 `enabled > 0`）→ `empty`（`enabled = 0`）〔RV2-1〕。

* **边界**：只有 1 把启用 Key 且健康 → `threshold=1` → `ok`（迭代 1 迁移出的全部单 Key 老部署升级后**不得**出现警示）；2 把启用、1 把不可用 → `low`；`empty` 是配置状态而非故障，不进 `poolAlerts`；**`providers.enabled=0` 的服务商不进 `poolAlerts`**，行内也不显示池徽标。
* `usable` 与迭代 1 的 `CredentialSummary.available`（只减冷却）口径不同，且 `cooling`/`attention` 相互重叠，**不能用减法推出**：扩展既有 `repository.ts` 的 `SUMMARY_SQL`，用单个 `CASE WHEN` 谓词直接求 `usable/expiring/expired`，**不另写第二套分组 SQL**（`pool-health.ts` 只放 `level` 判定与类型）；UI 上 `Available`（旧）与 `Usable`（新）的磁贴文案必须区分，避免两个相近数字让人困惑〔RV2-15〕。
* 一条分组 SQL 同时算出所有 provider 的汇总（避免 N+1）；`GET /api/admin/providers` 每项追加 `pool: PoolHealthSummary & {level}`（迭代 1 的 `credentials: CredentialSummary` 保留不动）。
* `GET /api/admin/stats` 追加 `poolAlerts: [{providerId, name, level, usable, enabled}]`（仅 `low/depleted`，且 provider 已启用）。控制台 `OverviewPanel` 顶部渲染**警示横幅**（`role="status"`，链接直达对应 provider 页），`ProvidersPanel` 行内 `Pool depleted / Pool low` 徽标。
* 无外发通知（邮件/Webhook 属非目标，见 §20）。

### 13.4 用量统计（N3）

* `GET /api/admin/providers/:id/credentials/usage?window=24h` →
  `{data:{window, perCredential:[{credentialId, requests, failures, failovers, avgLatencyMs, inputTokens, outputTokens}], pool:{requests, failures, failoverRate, buckets:[{t, requests, failures}]}}}`；
  带 `credentialId=<id>`（须属于该 provider，否则 404）时额外返回该凭证自己的 `buckets`（供抽屉 Usage 页签），其余结构不变〔RV2-6〕。
  `failures` = 最终 `status ∈ {401,402,403,429}` 或 `≥ 500`（口径见 N-8）；`failovers` = `credential_attempts > 1`；分桶：1h 窗口按 5 min、24h 按 1 h、7d 按 6 h（SQL `GROUP BY created_at / bucketMs`，桶数固定）。
* 服务端对该聚合加 **15 s 内存缓存**（key = provider + window + credentialId，存于 `globalThis` Symbol 单例，同 RV-11），控制台刷新按钮带 `?fresh=1` 绕过。
* UI：行内 `Served` 列只显示 24 h 请求数（文本）；迷你 sparkline（纯 SVG，`aria-hidden`，数值以文本呈现）只出现在池级磁贴与抽屉 Usage 页签；`PoolSummaryTiles` 增 “Failover rate” 磁贴；抽屉 Usage 页签显示窗口选择、延迟与 token。文案注明“按最终服务的 Key 归属”。

### 13.5 凭证元数据（N4）

* `PATCH …/credentials/:cid` 与 `POST …/credentials` 新增可选字段 `note`（string|null，≤200）、`expiresAt`（ISO 8601 字符串或 `YYYY-MM-DD`|null，**不得早于当前时间**，否则 400）、`rpmLimit`（int|null，1–100000）。
* `CredentialPublic` 追加 `note, expiresAt, rpmLimit, expiry: 'none'|'ok'|'soon'|'expired'`（`soon` = 7 天内）。`availability` 追加取值 `expired`（优先级：`disabled` > `expired` > `cooling` > `available`）。
* 选择层：`selectCredentialOrder` 的候选 SQL 加 `AND (expires_at IS NULL OR expires_at > ?)`；候选被全部过滤时 `no_credential` 的原因文案区分 `all credentials expired`；`RoutePreview` 的排除原因同步。
* RPM 软上限（S）：`rate-window.ts`（`globalThis` 单例）提供 `noteAttempt(credentialId, now)`、`isAtLimit(credentialId, limit, now)`；`selection.ts` 把达到上限的 Key 放入“限流避让层”，位置在**正常层之后、观察层之前**（N-10〔RV2-7〕）；只追踪设置了 `rpm_limit` 的凭证，窗口在查询时惰性裁剪，Map 条目超过 5000 时按 LRU 清理。`listCandidateStubs` 的 `CredentialStub` 需追加 `rpmLimit`，`orderCredentials` 增加可选入参 `isAtLimit(id)`（纯函数可测，默认恒为 false，不设上限的部署行为不变）。

### 13.6 大池管理（N5 / N6）

* **排序**（N-12）：`repository.listCredentials` 增加 `sort/order/offset`；白名单映射表 `SORT_SQL: Record<SortKey, string>`；`health` 排序用固定 `CASE` 序（最需要关注者在前）；可空列统一“空值在后”（`ORDER BY col IS NULL, col`），再以 `id` 兜底保证稳定。
* **按筛选全选**（N-13）：`GET …/credentials/ids?status=&search=` 返回 `{data:{ids, total, truncated}}`；`bulk` 请求体为 `{action, ids?: string[≤500], filter?: {status?, search?}}`，二者**恰好一个**，`filter` 由服务端解析后沿用既有 500 条分块事务。前端选择条出现 “Select all N matching” 入口（Gmail 式），选中后所有批量操作（含批量检测）都作用于全集；提交 `bulk` 时带上 `expectedTotal`（N-13），`409 scope_changed` 时刷新并重新确认。
* **Shift 区间选择**：`pool-selection.ts` 增 `selectRange(anchorId, targetId, visibleIds)`。
* **URL 状态**：`status/q/sort/order/page` 同步到查询串。读用 `useSearchParams`（组件外层包 `Suspense`），写用 **`window.history.replaceState`**（Next 15 会把它同步进 `useSearchParams`；防抖 250 ms，不产生历史栈）——**不用 `router.replace`**，它在动态路由上每次都会触发一次 RSC 往返〔RV2-19〕；非法值回落默认值。刷新与分享链接可还原视图。
* **键盘**：`/` 聚焦搜索，`Esc` 清空选择，`?` 打开快捷键提示；所有功能不依赖快捷键，快捷键只是加速。为满足 WCAG 2.1.4：快捷键**仅在工作台区域内、且焦点不在输入框/文本域/可编辑元素时生效**，并在 `ShortcutHelp` 里提供“Turn off keyboard shortcuts”开关（`localStorage`，try/catch 包裹，默认开）〔RV2-20〕。
* **CSV 与 keepalive 的传输层**〔RV2-8〕：`console/api/transport.ts` 目前只解析 JSON，且是全仓唯一 `fetch` 出口，故在其中新增 `requestBlob(path, options)`（返回 `Blob` 与 `Content-Disposition` 文件名，复用同一套 401 处理）以及 `options.keepalive`（供 `pagehide` flush；keepalive 请求体 ≤ 64 KiB，19 个 id 远低于此）。CSV 文件名由服务端固定为 `credentials-<providerId>-<YYYYMMDD>.csv`，**不含 provider 名**，以免特殊字符进入响应头〔RV2-21〕。
* **撤销与键入确认**（N-14）：`use-credential-actions` 新增 `deferDelete(ids)`；`ConfirmDialog` 增 `requireText` 属性（输入匹配前确认按钮 `disabled`，`aria-describedby` 说明需输入的文字）。
* **CSV 导出**（N-16）：`GET …/credentials/export` → `text/csv; charset=utf-8`，带 BOM 以便 Excel；控制台 “Export metadata” 按钮用 `fetch → Blob → a[download]`。

### 13.7 导入增强（N7）

* 请求体增加 `format?: 'keys'|'key-label'`。`parseKeyLines(text, {format})` 返回 `entries:[{key,label?}]`；前端镜像 `credential-import.ts` 同步实现，并共用同一份固定用例 `tests/shared/import-cases.json`（服务端与前端测试读同一份，防镜像漂移）。
* 报告新增 `duplicates:[{line, existingLabel}]`（≤100）与 `duplicatesTotal`；`existingLabel` 是既有凭证的标签，**不含任何 Key 片段**。UI 第三步显示 “Line 14 is already in the pool as ‘Key 003’”。
* 拖拽 `.txt` 到对话框任意位置即选中文件；文件读取用 `File.text()`，非 UTF-8（含 UTF-16 BOM）给出明确提示而非乱码；粘贴区支持 `Ctrl+Enter` 进入预览。
* 默认标签序号沿用 RV-13 的“最大序号 + 1”。

### 13.8 UI 打磨（N8）

* **详情抽屉**：新增 `src/components/ui/Drawer.tsx`（右侧滑出，复用 `Modal` 的焦点陷阱、`Esc`、`aria-modal`、焦点归还；窄屏全屏）。**打开方式**〔RV2-20〕：行内标签是一个真正的 `<button>`（键盘可达，`aria-haspopup="dialog"`），点击它或整行空白处打开；行内复选框、启停开关、操作菜单的点击必须 `stopPropagation`，不得触发抽屉。三个页签（`Tabs`）：`Overview`（状态、冷却倒计时、最近错误、备注/到期/RPM 编辑）、`Activity`（§13.1）、`Usage`（§13.4）。
* **窄屏**（< 768 px）：`CredentialTable` 改为卡片列表（同一份数据，隐藏次要列，保留复选框、状态徽标、操作菜单）；工具栏折叠为“筛选”弹层；`SelectionBar` 吸底。
* **状态可读性**：状态不只靠颜色——徽标始终带图标与文字；冷却显示倒计时（只更新可见行，节流；`prefers-reduced-motion` 下不做动画）。
* **a11y 复核清单**（均有测试）：表头 `aria-sort`；队列进度 `aria-live="polite"` 且仅在百分比变化 ≥5% 或终态时播报；对话框关闭后焦点回到触发元素；图标按钮均有 `aria-label`；对比度 ≥ 4.5:1（亮/暗两套 token）；`Toast` 的 Undo 按钮可键盘聚焦且不抢焦点。
* **空/加载/错误态**：池为空 → 引导 “Import a .txt / Add a key”；筛选无结果 → “Clear filters”；加载 → 骨架行（行数 = 页大小，避免布局跳动）；接口失败 → 行内重试而非整页报错。

## 14. 数据模型变更（迭代 2）

### 14.1 新表 `credential_events`

```sql
CREATE TABLE IF NOT EXISTS credential_events (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL,                 -- 无外键：凭证删除后事件仍保留（N-2）
  label TEXT NOT NULL,                         -- 事件发生时的标签快照
  kind TEXT NOT NULL,                          -- 不加 CHECK：枚举在 events.ts 校验，日后加 kind 无需重建表（RV2-10）
  from_health TEXT,
  to_health TEXT,
  status INTEGER,
  detail TEXT,                                 -- 已脱敏、≤200
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_credential_events_credential
  ON credential_events (credential_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_credential_events_provider
  ON credential_events (provider_id, created_at DESC);
```

### 14.2 Additive 列（进 `ADDITIVE_COLUMNS`）

| 表 | 列 | 定义 |
|---|---|---|
| `provider_credentials` | `note` | `TEXT` |
| `provider_credentials` | `expires_at` | `INTEGER` |
| `provider_credentials` | `rpm_limit` | `INTEGER CHECK (rpm_limit IS NULL OR rpm_limit BETWEEN 1 AND 100000)` |
| `provider_credentials` | `patrol_invalid_streak` | `INTEGER NOT NULL DEFAULT 0`（N-7 专用计数，**不复用** `consecutive_failures`〔RV2-2〕） |
| `providers` | `patrol_enabled` | `INTEGER NOT NULL DEFAULT 0` |
| `providers` | `patrol_interval_min` | `INTEGER NOT NULL DEFAULT 30 CHECK (patrol_interval_min BETWEEN 5 AND 1440)` |
| `providers` | `auto_disable_after` | `INTEGER NOT NULL DEFAULT 0 CHECK (auto_disable_after BETWEEN 0 AND 20)` |
| `providers` | `patrol_last_run_at` | `INTEGER` |
| `providers` | `patrol_last_summary` | `TEXT`（JSON：`{checked, ok, failed, inconclusive, autoDisabled, partial?, unsupported?}`；`unsupported` 的置位/解除规则见 N-6） |

**落点两处都要改**〔RV2-21〕：以上列必须**同时**写进 `SCHEMA_DDL` 里对应的 `CREATE TABLE`（新库直接带列）和 `ADDITIVE_COLUMNS`（老库 `ALTER`）；`db.ts` 现有注释已约定“新库经 `SCHEMA_DDL` 拥有这些列、探测发现后跳过 `ALTER`”，只改其一会在新库或老库其中一边缺列。`patrol_enabled` 等 `NOT NULL DEFAULT` 列与带 `CHECK` 的列均可用 `ALTER TABLE ADD COLUMN`（SQLite 允许，默认值回填旧行）。

索引（`CREATE INDEX IF NOT EXISTS`，须在 additive 列之后执行，沿用 `applyAdditiveColumnMigrations` 末尾补索引的机制）：
`idx_request_logs_credential ON request_logs (credential_id, created_at DESC)`；`idx_provider_credentials_expires ON provider_credentials (provider_id, expires_at)`。
`idx_request_logs_credential` 在日志很大的库上**首次**建索引会阻塞启动数秒到数十秒（`migrate()` 同步执行）：这是一次性成本，README 升级说明里注明；不要为此改成后台建索引（迁移必须在 `getDb()` 缓存建立前完成，F6）。
表数 14 → 15；`tests/unit/db.test.ts`、README、`.claude-index/index.md` 的表数/列数断言同步更新。**没有任何破坏性迁移**：旧库启动后新列取默认值，行为等同迭代 1。

### 14.3 常量（`validation.ts` 单一来源，前端镜像）

`CREDENTIAL_NOTE_MAX=200`、`RPM_LIMIT_MIN/MAX=1/100000`、`EXPIRY_SOON_DAYS=7`、`PATROL_INTERVAL_MIN/MAX/DEFAULT=5/1440/30`、`PATROL_BATCH=10`、`PATROL_SWEEP_SLOTS=3`、`PATROL_GLOBAL_CONCURRENCY=3`、`EVENT_FLAP_WINDOW_MS=60000`、`EVENT_FLAP_MAX=6`、`PATROL_TICK_BUDGET_MS=45000`、`AUTO_DISABLE_MAX=20`、`EVENTS_PER_PROVIDER_MAX=5000`、`EVENTS_RETENTION_DAYS=30`、`EVENTS_LIST_LIMIT_DEFAULT/MAX=50/200`、`FILTER_SCOPE_MAX=2000`、`LIST_OFFSET_MAX=5000`、`USAGE_WINDOWS=['1h','24h','7d']`、`UNDO_DELETE_MAX=19`、`UNDO_DELETE_MS=8000`。

## 15. 接口设计（迭代 2）

均 `withAdmin`；错误格式、越权 404 约定同 §6。

| 方法 路径 | 请求 | 成功响应 |
|---|---|---|
| `GET …/credentials`（扩展） | 追加 `sort`、`order`、`offset`；`status` 追加 `expiring`、`expired` | `{data, nextCursor, total, summary}`；`sort≠priority` 时 `nextCursor=null`，以 `offset+limit<total` 判断下一页 |
| `GET …/credentials/ids` | `status`、`search` | `{data:{ids, total, truncated}}` |
| `POST …/credentials/bulk`（扩展） | `{action, ids?, filter?, expectedTotal?}`，`action` 追加 `set-expiry`（需 `expiresAt`）、`clear-expiry`；**`filter` 时 `expectedTotal` 必填**，`ids` 时不接受 | `{data:{affected, missing}}`；`filter` 解析数量 ≠ `expectedTotal` → `409 scope_changed`（含 `actual`），不做任何修改 |
| `PATCH/POST …/credentials[/:cid]`（扩展） | 追加 `note`、`expiresAt`、`rpmLimit` | `CredentialPublic`（含新字段） |
| `GET …/credentials/:cid/events` | `limit`、`cursor`、`kind?` | `{data: CredentialEvent[], nextCursor}`，`CredentialEvent={id,credentialId,label,kind,fromHealth,toHealth,status,detail,actor,createdAt}` |
| `GET …/credentials/events` | 同上（整池时间线） | 同上 |
| `GET …/credentials/usage` | `window=1h\|24h\|7d`、`fresh=1?`、`credentialId?` | 见 §13.4 |
| `GET …/credentials/export` | `status`、`search` | `text/csv` 附件 |
| `POST …/credentials/import`（扩展） | 追加 `format` | 报告追加 `duplicates`、`duplicatesTotal` |
| `PATCH /api/admin/providers/:id`（扩展） | 追加 `patrolEnabled`、`patrolIntervalMin`、`autoDisableAfter` | `ProviderPublic` 追加 `patrol:{enabled,intervalMin,autoDisableAfter,lastRunAt,lastSummary}`、`pool:{…, level}` |
| `POST /api/admin/providers/:id/patrol/run` | 空 body | `{data:{summary}}`；该 provider 已有巡检在跑 → `409` |
| `GET /api/admin/stats`（扩展） | — | 追加 `poolAlerts` |

校验错误统一 `400`，消息含字段名与允许范围，**不回显输入值**（避免 Key 经 `note` 字段泄漏到错误消息）。`note` 与 `label` 一样不做 Key 形态检测，UI 提示“不要把 Key 写进备注”；`note`/`label` 在日志与事件中同样过 `redactSecrets`（命中该 provider 任一已存 Key 片段时替换）。

## 16. 文件 / 模块变更计划（迭代 2）

| 文件 | 类型 | 意图 |
|---|---|---|
| `src/lib/db.ts` | M | `credential_events` DDL、新增 additive 列与两个索引 |
| `src/lib/provider-credentials/events.ts` | N | 事件追加/查询/清理 |
| `src/lib/provider-credentials/patrol.ts` | N | `runPatrolTick`、`pickPatrolTargets`、自动停用 |
| `src/lib/provider-credentials/patrol-scheduler.ts` | N | 单例定时器启停 |
| `src/lib/provider-credentials/usage.ts` | N | 用量聚合 + 15 s 缓存 |
| `src/lib/provider-credentials/pool-health.ts` | N | `PoolHealthSummary` 类型与 `level` 判定（计数来自 `repository.ts` 的扩展 `SUMMARY_SQL`） |
| `src/lib/provider-credentials/rate-window.ts` | N | RPM 滑动窗口（S） |
| `src/lib/provider-credentials/export.ts` | N | CSV 序列化与注入防护 |
| `src/lib/provider-credentials/repository.ts` | M | 排序/offset/total、`expiring/expired` 过滤、`listCredentialIds`；扩展 `SUMMARY_SQL` 求 `usable/expiring/expired`（不另写分组 SQL） |
| `src/lib/provider-credentials/crud.ts` | M | 新字段读写、`set-expiry`、各动作写事件（统一经 `ActionContext` 对象参数传 actor）。**导入逻辑（`importCredentials` 及 `format`/`duplicates`）先搬到新文件 `import.ts` 再改**，避免 `crud.ts`（现 437 行）逼近阈值〔RV2-16〕 |
| `src/lib/provider-credentials/import.ts` | N | 从 `crud.ts` 搬出的导入流程 + `key-label` 与 `duplicates` |
| `src/lib/provider-credentials/validation.ts` | M | 新常量、`parseKeyLines({format})`、note/expiry/rpm 校验 |
| `src/lib/provider-credentials/health.ts` | M | `recordCredentialOutcome` 返回前后状态并触发事件；维护 `patrol_invalid_streak`（任何成功清零） |
| `src/lib/provider-credentials/selection.ts` | M | 过期过滤、RPM 避让层（正常层之后、观察层之前，`CredentialStub` 加 `rpmLimit`） |
| `src/lib/provider-credentials/probe.ts` | M | `actor` 透传；供巡检复用 |
| `src/lib/provider-credentials/rotation.ts` | M | 尝试后 `noteAttempt`；`no_credential` 原因细分 `expired` |
| `src/lib/providers.ts` | M | 巡检字段读写、`pool` 汇总挂到 `ProviderPublic` |
| `src/instrumentation.ts` | N | `register()` 启动巡检调度器（守卫见 N-4） |
| `src/app/api/admin/providers/[id]/credentials/{ids,events,usage,export}/route.ts` | N | 4 个新读接口 |
| `src/app/api/admin/providers/[id]/credentials/[credentialId]/events/route.ts` | N | 单凭证时间线 |
| `src/app/api/admin/providers/[id]/patrol/run/route.ts` | N | 立即巡检 |
| `src/app/api/admin/providers/[id]/credentials/{route,bulk/route,import/route,_shared}.ts` | M | 新参数、`filter` 作用域、DTO 新字段 |
| `src/app/api/admin/providers/[id]/route.ts`、`stats/route.ts` | M | 巡检设置；`poolAlerts` |
| `src/components/ui/Drawer.tsx` | N | 抽屉基础组件（并入 `ui/index.ts`） |
| `src/components/ui/Modal.tsx`（`ConfirmDialog` 在此） | M | `requireText` 键入确认〔RV2-8，已核实位置〕 |
| `src/components/ui/Toast.tsx` | M | `ToastInput` 增 `action?: {label, onAction}`（Undo 按钮可键盘聚焦、不抢焦点、点击后关闭该 toast）；带 action 的 toast 默认 `durationMs` 取调用方值，悬停/聚焦时暂停计时〔RV2-8〕 |
| `src/components/console/api/transport.ts` | M | `requestBlob`（CSV）与 `keepalive` 选项（§13.6）；仍是全仓唯一 `fetch` 出口 |
| `src/components/console/providers/CredentialDrawer.tsx`、`CredentialTimeline.tsx`、`CredentialUsagePanel.tsx` | N | 抽屉三页签 |
| `src/components/console/providers/PatrolSettingsCard.tsx`、`PoolAlertBanner.tsx`、`Sparkline.tsx`、`ShortcutHelp.tsx` | N | 巡检设置、预警横幅、迷你图、快捷键提示 |
| `console/providers/{CredentialTable,CredentialToolbar,SelectionBar,ImportKeysDialog,ImportSteps,PoolSummaryTiles,PoolSettingsCard,ProviderPoolPanel}.tsx` | M | 排序表头、卡片窄屏、全选入口、导入格式/重复展示、新磁贴 |
| `console/providers/{use-credential-pool,use-credential-actions,pool-selection,credential-pool-state}.ts` | M | URL 状态、区间选择、延迟删除、按筛选全选 |
| `console/{credential-view,credential-copy,credential-import,types,validation}.ts`、`console/api/credentials.ts` | M | 新状态/文案/镜像解析/DTO/调用 |
| `console/{OverviewPanel,ProvidersPanel}.tsx` | M | 预警横幅、池徽标 |
| `tests/shared/import-cases.json` | N | 服务端与前端共用的导入解析用例 |
| `tests/unit/provider-credentials/{events,patrol,patrol-scheduler,usage,pool-health,export,expiry,rate-window,list-sort,bulk-filter,import-format,migration-v3}.test.ts` | N | 见 §17 |
| `tests/ui/credential-{drawer,sort-url,undo-delete,bulk-filter,import-format,pool-alert}.test.tsx` | N | 见 §17 |
| `tests/integration/stub-harness.ts`、`scripts/test-api.ps1` | M | 清偿 IM-9；收尾竞态修复 |
| `README.md`、`.env.example`、`.claude-index/index.md` | M | 巡检/事件/用量/导出文档；`CREDENTIAL_PATROL`；章节编号不动 |
| `.gitignore` | M | 忽略根目录 `/*.log`、`/vitest-*.txt`、`/*.done` |
| 仓库根目录临时文件（`$null`、`{const`、`!head.includes(n))`、`%MUT%`、`vitest-*.txt/.log/.done`、`integ-*.log`） | D | 先 `git ls-files` 确认均未被跟踪或属测试残留，再删除 |

## 17. 测试与验收（迭代 2）

### 17.1 验收标准

| AC | 通过条件 |
|----|----------|
| AC2-1 | 一把 Key 因 401 被标 `invalid` → 时间线出现一条 `health_changed(ok→invalid)`；再 Test 成功 → 出现 `health_changed(invalid→ok)`；连续 50 次成功不新增事件；删除该凭证后事件仍可由整池时间线查到，且 `label` 为快照 |
| AC2-2 | 事件 `detail`、CSV、`usage` 响应、导入 `duplicates` 在注入 `sk-test-SECRET…` 的全部入口下扫描无明文或可还原片段（扩展 `admin-leak-sweep`） |
| AC2-3 | 开启巡检且间隔到期：每 provider 每轮 ≤10 把，其中复验配额（观察层）≤7、巡视配额（`unknown` → 最久未检）保底 3；**100 把观察层 + 20 把健康**的池里，每轮仍有 3 把健康 Key 被巡视；全局并发 ≤3；未到期/未开启的 provider 一次探测都不发；整轮 `inconclusive`（≥3 把）→ `unsupported:true` 之后被整体跳过，Run now/改 `baseUrl` 后解除；两个并发 tick 对同一 provider 只有一个认领成功 |
| AC2-4 | `auto_disable_after=3`：同一 Key 巡检连续 3 次 `invalid` → `enabled=0` + `auto_disabled` 事件；2 次后成功（任何来源）则 `patrol_invalid_streak` 清零；`rate_limited/exhausted/error` 与线上流量的 401 均**不**触发停用；**反例**：线上 2 次 401（`consecutive_failures=2`）+ 巡检 1 次 invalid → `patrol_invalid_streak=1`，**不**停用 |
| AC2-5 | 调度器单例：重复 `register()` 只产生一个定时器；`CREDENTIAL_PATROL=off` 不启动；`tick` 抛异常后下一次仍会执行；`next build` 阶段不启动 |
| AC2-6 | 池预警：5 把启用的 Key 中 4 把 `invalid` → `level=low`；全部冷却 → `depleted`；`GET /stats` 的 `poolAlerts` 恰含这两类；Overview 渲染横幅，链接指向正确 provider。**误报护栏**：仅 1 把启用且健康 → `ok`；2 把启用其中 1 把不可用 → `low`；`empty` 与 `providers.enabled=0` 的服务商不进 `poolAlerts`；迭代 1 的老库迁移后 Overview 无任何横幅 |
| AC2-7 | 用量：造 3 把 Key、20 条带 `credential_id` 的日志（含 4 条 `credential_attempts=2`）→ `usage` 的 `requests/failures/failovers/avgLatencyMs/tokens` 与手算一致；窗口之外的行不计入；15 s 内不重复查询，`fresh=1` 绕过 |
| AC2-8 | `expires_at` 已过 → 该 Key 不会被选中（`availability='expired'`），全部过期 → 503 且原因文案为 expired；把到期日延后后无需任何任务即恢复；`soon` 判定边界（7 天）正确 |
| AC2-9 | （S）`rpm_limit=2`：同一分钟内第 3 次选择时该 Key 进入避让层——排在**所有正常层 Key 之后、观察层与冷却层 Key 之前**；一分钟后恢复；仍在候选中（只排序不摘除）；全池都设了上限且都饱和时仍按避让层内顺序照常服务；未设上限的池排序与迭代 1 逐项相同 |
| AC2-10 | 排序：9 个 `sort` 键 × 两个方向在含空值数据上顺序正确且稳定（同值按 `id`）；非法 `sort/order/offset` → 400；有“白名单映射穷举”测试证明 SQL 不含请求值拼接 |
| AC2-11 | 按筛选全选：`status=problem` 命中 N 把时 `ids` 返回 N；`bulk{filter, expectedTotal:N}` 与 `bulk{ids}` 结果一致；`ids`/`filter` 同时给出或都缺省 → 400；`filter` 缺 `expectedTotal` → 400；确认之后又有新匹配项使数量 ≠ `expectedTotal` → `409 scope_changed` 且**零修改**；超过 2000 时 `truncated=true` |
| AC2-12 | URL 状态：改筛选/排序后 `location.search` 更新且不新增历史记录；用该查询串冷启动渲染出相同视图；非法值回落默认 |
| AC2-13 | 撤销：删除 3 把 → 8 s 内点 Undo 无任何 DELETE 请求；超时或 `unmount`/`pagehide` 时恰好发出 1 次 bulk delete；`visibilitychange:hidden` **不**触发 flush；删除 ≥20 把需键入 `DELETE <n>`，不匹配时按钮保持禁用 |
| AC2-14 | 导入：`format=keys` 对既有全部用例结果不变；`key-label` 的标签切分、超长标签、缺标签、空标签用例通过；`tests/shared/import-cases.json` 同时驱动服务端与前端镜像，两侧结果一致；`duplicates` 指向正确的既有标签 |
| AC2-15 | CSV：以 `=`/`@`/`+`/`-`/TAB 开头的标签被前置 `'`；含逗号/引号/换行的单元格按 RFC 4180 转义；不含 Key 明文；BOM 存在 |
| AC2-16 | a11y：表头 `aria-sort`、抽屉焦点陷阱与归还、`aria-live` 节流、窄屏卡片布局、`prefers-reduced-motion` 均有 UI 测试断言 |
| AC2-17 | 迭代 1 的全部既有用例**零修改**通过（仅允许 §14.2 要求的表数/列数/路由清单断言更新）；`npm run typecheck`、`npm test`、`vitest -c tests/ui/vitest.config.ts`、`vitest -c tests/integration/vitest.config.ts` 全绿 |
| AC2-18 | 端到端（IM-9）：桩服务提供两把 Key，首把回 429 → 客户端仍 200、日志 `credential_attempts=2`、管理端读到该 Key `rate_limited` 且时间线有对应事件；脚本结束后端口被正确释放，连续运行两次均通过 |
| AC2-19 | 根目录无临时文件残留；`git status` 除本次改动外干净；新增/修改文件满足 `CLAUDE.md` 阈值（`proxy.ts` 不增长，`upstream.ts` 零改动） |

### 17.2 测试清单（原则不变：真实 `:memory:` SQLite、不 mock 数据库/加密，上游用注入 `fetchImpl`，时间用注入 `now`）

* `events.test.ts`：状态变化才写事件、批量汇总一条、保留策略（条数/天数）、脱敏、写失败不影响主流程、凭证删除后保留、**抖动抑制**（60 s 内第 7 次翻转不写、后续事件带 `(+N suppressed)`）、探测不产生 `probe` 事件。
* 新增护栏用例：`bulk-filter.test.ts` 含 `scope_changed` 零修改；`patrol.test.ts` 含“线上 401×2 + 巡检 invalid×1 不停用”与“100 死 Key 不饿死巡视配额”；`pool-health.test.ts` 含“单 Key 健康为 ok / 停用 provider 不告警”；`rate-window.test.ts`/`selection` 含避让层位置（正常 → 避让 → 观察 → 冷却）。
* `patrol.test.ts`：目标选择优先级与批量上限、并发上限、时限截断、自动停用阈值与清零、`inconclusive` 跳过、竞态（探测前被删除/停用）、`tick` 重入保护。
* `patrol-scheduler.test.ts`：单例、`off` 开关、构建阶段不启动、异常自愈（fake timers）。
* `usage.test.ts`、`pool-health.test.ts`、`export.test.ts`、`expiry.test.ts`、`rate-window.test.ts`：对应 AC2-6…9、15。
* `list-sort.test.ts`：AC2-10；`bulk-filter.test.ts`：AC2-11；`import-format.test.ts` + 共享用例：AC2-14。
* `migration-v3.test.ts`：迭代 1 的库（含数据）升级后新列默认值正确、再次启动幂等、事件表可写。
* UI：抽屉、URL 同步、延迟删除（fake timers + keepalive 桩）、按筛选全选、导入格式切换、预警横幅、窄屏（`matchMedia` 桩）。
* 回归护栏：`admin-leak-sweep` 与 `contract-sweep` 追加新端点；路由清单数量断言同步更新。

## 18. 风险与缓解（迭代 2）

| ID | 风险 | 影响 | 缓解 |
|----|------|------|------|
| R2-1 | 巡检消耗上游额度 / 触发风控 | Key 被封 | 默认关闭（N-5）；批大小 10、全局并发 3、间隔 ≥5 min；`inconclusive` 服务商整体跳过；UI 开关旁明示“每轮至多 10 次 `GET /v1/models`” |
| R2-2 | 自动停用误伤（上游临时故障被判 invalid） | 健康 Key 被关 | 只对 401/403 且连续 N 次（默认关）；只限巡检；写事件、可一键重新启用；README 说明 |
| R2-3 | `instrumentation.ts` 在 `next dev` 热重载下重复启动 | 多个定时器 | `globalThis` Symbol 单例 + 启动前先 `clearInterval` 旧句柄 |
| R2-4 | 事件表写入拖慢热路径或无限增长 | 吞吐/磁盘 | 仅状态变化写；每 200 次写入顺带按条数/天数清理；批量汇总一条 |
| R2-5 | `request_logs` 聚合在大表上慢 | 抽屉卡顿 | 新索引 + 15 s 缓存 + 固定桶数；窗口白名单；`EXPLAIN QUERY PLAN` 测试断言走索引 |
| R2-6 | 排序键拼接造成 SQL 注入 | 数据泄漏 | 仅白名单映射到固定片段；请求值只作绑定参数；“非法值 400”与“映射表穷举”测试 |
| R2-7 | CSV 注入 / 公式执行 | 管理员本机被攻击 | N-16 前缀转义 + 测试；仅元数据 |
| R2-8 | 延迟删除期间页面崩溃/断网，用户以为已删 | 状态不一致 | Toast 文案明确 “Deleting in 8 s”；flush 失败时恢复行并报错；`pagehide` 用 keepalive；最坏结果是“该删的还在”，处于安全侧 |
| R2-9 | `note/label` 被管理员写入 Key | 泄漏面 | 校验提示 + 入库/出库统一 `redactSecrets`；错误消息不回显输入 |
| R2-10 | 过期时间的时区歧义 | 误判过期 | 接口只收 ISO 8601（含时区）或 `YYYY-MM-DD`（按 UTC 当天 23:59:59.999 到期）；UI 展示本地时区并在 `title` 给出 UTC |
| R2-11 | 内存 RPM 窗口多进程不一致 / 重启清零 | 避让不精确 | 明确是软上限、仅排序；文案标注 “per process”；真正限流仍由上游 429 + 轮换兜底 |
| R2-12 | 范围过大，一轮做不完 | 半成品 | 严格分 M/S；S 项（RPM、撤销/导出）可整项延后；WP 顺序保证每步可独立合并（§19） |
| R2-13 | 新增路由与迭代 1 的契约测试（路由清单、README 契约）冲突 | 红测 | 同一提交内同步更新清单与 README；不重排章节编号（F12） |
| R2-14 | `recordCredentialOutcome` 改为返回前后状态，影响既有调用方 | 回归 | 返回值向后兼容地扩展（旧调用方忽略即可）；先加测试再改签名；成功分支新增的主键读与写在同一同步块内 |
| R2-15 | 巡检覆盖周期被误解：10 把/轮 × 30 min，1000 把池全覆盖需约 50 h | 管理员以为“每 30 分钟检查全池” | UI 在巡检开关旁显示 “Checks up to 10 keys every 30 min — full sweep ≈ N h”（`ceil(enabled/10)×间隔`）；想更快覆盖用批量检测 |
| R2-16 | 新库/老库列不一致（只改了 `ADDITIVE_COLUMNS` 或只改了 `SCHEMA_DDL`） | 一边启动即报 `no such column` | §14.2 要求两处同改；`migration-v3.test.ts` 同时覆盖“全新库”与“迭代 1 的库升级”，并断言两者 `PRAGMA table_info` 一致 |
| R2-17 | `request_logs` 首次建索引阻塞启动 | 大库升级后冷启动变慢 | 一次性成本，README 升级说明注明；不改后台建索引（F6） |
| R2-18 | 按筛选批量操作的范围漂移 | 误删未确认的 Key | `expectedTotal` + `409 scope_changed`（N-13）；键入确认含数量 |

## 19. 实施顺序（迭代 2 工作包）

1. **WP2-0 债务清偿与基线**：先跑三套测试记录基线；清理根目录临时文件并补 `.gitignore`；修 `scripts/test-api.ps1` 收尾竞态（端口释放改为轮询 + 超时，进程树用 `taskkill /T`）；补 IM-9 的桩与端到端。
2. **WP2-1 数据层**：DDL/additive 列/索引、`validation` 新常量与校验、`events.ts`、`health.ts` 触发事件、`crud.ts` 新字段与写事件、过期过滤；`migration-v3` 与单测。
3. **WP2-2 读接口**：`repository` 排序/offset/total/ids、`usage.ts`、`pool-health.ts`、`export.ts`；HTTP 路由（`ids/events/usage/export` + `bulk filter` + `stats.poolAlerts`）与 `admin-leak-sweep`/`contract-sweep` 更新。
4. **WP2-3 巡检**：`patrol.ts`、`patrol-scheduler.ts`、`instrumentation.ts`、`patrol/run` 路由、provider 设置字段；调度器与巡检单测。
5. **WP2-4 前端基础**：`Drawer`、`ConfirmDialog.requireText`、`Toast` 的 `action`、`transport.ts` 的 `requestBlob/keepalive`、`api/credentials.ts` 新调用、`credential-view/copy/import` 与共享用例、`pool-selection` 区间选择、URL 状态 hook、延迟删除。
6. **WP2-5 前端页面**：抽屉三页签、排序表头与窄屏卡片、全选入口、导入格式/重复展示、巡检设置卡、预警横幅与徽标；UI 测试。
7. **WP2-6（S）** RPM 软上限（`rate-window.ts` + 选择层 + UI 字段）与 CSV 导出入口。
8. **WP2-7 文档与收口**：README（新增小节，不改既有编号）/`.env.example`/`.claude-index` 重新生成；四项质量门全绿；对照 AC2-1…19 逐条自检。

每个 WP 结束必须 `npm run typecheck` + 对应 vitest 配置全绿；不得跳过 hooks；仅在用户要求时提交。

**砍序（时间不足时，RV2-22）**：先砍 WP2-6 里的 RPM 软上限（N-10），再砍 N-14 的撤销（保留键入确认），最后才碰 CSV 导出。M 项（N1/N2/N3/N4 备注与到期/N5/N7/N8/N9）不得砍；任一项砍掉须整项下线（含其 UI、路由、文档与测试），不得半成品。`WP2-0` 必须第一个完成并全绿。

## 20. 非目标与被否决方案（迭代 2 补充）

* **非目标**：外发通知（邮件/Webhook/Slack）；多实例共享的 RPM 与巡检状态；按 Key 的计费/配额；Key 明文查看或导出；真实聊天的深度探测；流式响应中途换 Key。
* **否决：加权轮询策略**（N-11）——旧库 CHECK 约束无法放宽。
* **否决：服务端软删除/回收站**——需改动所有查询与 `UNIQUE(provider_id, key_fingerprint)` 语义，用客户端延迟提交 + 大批量键入确认替代（N-14）。
* **否决：为用量统计新增物化汇总表**——写放大与一致性成本大于收益，聚合 + 索引 + 15 s 缓存足够（N-8）。
* **否决：巡检默认开启**——会静默改变现有部署的上游流量（N-5）。

## 21. 对下游节点的交接要点

1. **先读 Part I 的 §4.3/§4.4/§4.5 与「实施过程发现的方案缺陷」**，理解 D-14 三层排序与 D-16 防抖；Part II 的“过期”（直接从候选中过滤，等价禁用）和“RPM 避让”（插在正常层与观察层之间的一层）只是在这三层上再加条件，**不得改变其既有语义**；未设置 `rpm_limit`/`expires_at` 的池，排序必须与 `d9f608e` 逐项相同（用迭代 1 的既有 `selection` 用例零修改验证）。另：自动停用只读写 `patrol_invalid_streak`，**不得**读 `consecutive_failures`。
2. 所有新读接口先写 `withAdmin` 与 provider 归属校验，再写业务；每个新接口都要进 `admin-leak-sweep`。
3. `recordCredentialOutcome` 是热路径：事件写入放在状态更新**之后**、失败吞掉（N-1/§13.1），并以单测断言“50 次成功零新增事件”。
4. 前端新逻辑一律先落成**纯函数 + 单测**（URL 状态序列化、区间选择、延迟删除调度、导入解析），再接组件。
5. 任何新增文件超过阈值立即拆分；`proxy.ts`、`upstream.ts` 不应出现在本迭代的改动列表里（如确需改动，先在文档中说明）。
6. 测试节点重点：AC2-2（泄漏）、AC2-4（自动停用边界）、AC2-10（排序注入）、AC2-13（撤销与 flush）、AC2-18（端到端可重复）。

---

## 评审结论（迭代 2 · Part II）

**结论：有条件通过**（Part II 评审后 v2；全文 v3.1）。

方向正确，范围与迭代 1 的“能用”→“可运营”目标匹配：事件时间线、可选开启的后台巡检、取自 `request_logs` 的用量统计、
备注/到期/RPM 元数据、大池管理人体工学都能在现有栈（Next 15.5 + `node:sqlite` + 自研 UI）上落地，**无新依赖**，
全部 additive、默认关闭或默认等价，未启用的部署与 `d9f608e` 行为一致。评审中未发现 P0；8 项 P1（RV2-1…RV2-8：池预警对单 Key 老部署误报、
自动停用计数口径矛盾、巡检被死 Key 饿死、`inconclusive` 判定缺失、按筛选批量删除范围漂移、sparkline 数据源缺失、RPM 避让层位置、
遗漏 `Toast`/`transport`/`Modal` 的必需改动）与 14 项 P2 已全部并入正文，**不存在未解决的 P0/P1**。

通过的条件（下游实现与测试节点必须满足，否则不得视为完成）：

1. **C2-1（RV2-2）**：自动停用只读写 `patrol_invalid_streak`，不得读 `consecutive_failures`；AC2-4 的反例用例（线上 401×2 + 巡检 invalid×1 不停用）必须存在。
2. **C2-2（RV2-1）**：升级后 Overview 不得对任何单 Key 老部署出现警示；AC2-6 的误报护栏用例必须存在。
3. **C2-3（RV2-5）**：`bulk{filter}` 必须带 `expectedTotal`，不一致时 `409 scope_changed` 且零修改；前端按此流程重新确认。
4. **C2-4（RV2-3/4/11）**：巡检两个配额、`unsupported` 判定与“先认领再探测”必须落地并有单测；`patrol_last_run_at` 不得改回结束时才写。
5. **C2-5（RV2-7）**：层序严格为 正常 → 避让 → 观察 → 冷却；不设 `rpm_limit`/`expires_at` 的池排序与迭代 1 逐项一致（既有 `selection` 用例零修改通过）。
6. **C2-6（RV2-21、R2-16）**：新增列同时进 `SCHEMA_DDL` 与 `ADDITIVE_COLUMNS`；`instrumentation.ts` 在 `nodejs` 分支内动态 import；`migration-v3.test.ts` 覆盖新库与升级库并比对 `table_info`。
7. **C2-7（质量门）**：`npm run typecheck`、`npm test`、`vitest -c tests/ui/vitest.config.ts`、`vitest -c tests/integration/vitest.config.ts` 全绿；新增/修改文件满足 `CLAUDE.md` 阈值；`proxy.ts`、`upstream.ts` 不出现在改动列表；`crud.ts` 的导入逻辑先搬到 `import.ts`。

留给实现阶段的观察项（不阻塞通过）：RV2-22 范围偏满，按 §19 砍序处理；RV2-13 抖动抑制的常量（60 s / 6 条）可依实测调整，但需在 `validation.ts` 单一来源修改；
迭代 3 可评估的方向（本期不做）：外发通知（Webhook）、巡检的上游成本自适应、事件导出。


---
---

# Part III — 迭代 3 增量设计（v4，收口迭代）

> 作者：设计节点（Iteration 3/3）。基线：提交 `1912c4d`（凭证池 + 事件时间线 + 后台巡检 + 用量统计 + 大池管理已落地；tsc 无错，
> vitest 98 文件 / 1429 用例全绿）。本部分编号前缀：`T-`（决策）、`AC3-`（验收）、`R3-`（风险）、`WP3-`（工作包）、`F3-`（现状事实），
> 与 Part I（`D-`/`RV-`）、Part II（`N-`/`AC2-`）互不冲突。约定同前：文档中文，标识符 / API / UI 文案英文；
> `CLAUDE.md` 阈值（≤1000 行 / ≤60 行函数 / ≤5 形参 / 嵌套 ≤4 / 行宽 ≤100）照旧适用。
> 这是整个需求的**最后一轮**：目标不是再堆功能，而是把已有的池推到「顶级产品」应有的**可信度**——更快、更稳、可交接、可在真实浏览器里验收。

## 22. 迭代 3 概述

迭代 1 回答「池能不能工作」，迭代 2 回答「池能不能被运营」。迭代 3 回答最后一个问题：**这个池敢不敢交给生产**。
对照 `1912c4d` 逐文件审视后，我们找到五类还没被任何测试或设计覆盖的缺口：

1. **大池热路径有 O(n²) 与不必要的写锁**。`orderCredentials` 用 `Array.includes` 做集合差（`cooling.includes`、`observation.includes`、
   `backoff.includes`），2000 把 Key 且半数在冷却时每个请求要做数百万次比较；`selectCredentialOrder` 对**所有**策略都开
   `BEGIN IMMEDIATE`，`failover` / `random` 策略明明不写库，却要和巡检、记账抢同一把写锁（`busy_timeout=5000`）。需求写的是「API 池、大量凭证」，
   而最关键的路径恰恰没有大池基准。
2. **「Key 没有这个模型的权限」被当成「Key 失效」**。`classifyCredentialStatus` 把所有非配额的 403 判为 `invalid`（冷却 5 → 30 min，
   且在观察层靠后）。混合了不同权限等级账号的池里，一把只是不能用 `claude-opus` 的 Key，会因为一次请求被整把打黑；OpenAI 系把「无权访问该模型」
   返回成 404 `model_not_found`，则被当成「请求本身错了」直接回给客户端、**不轮换**——换一把有权限的 Key 本可成功。
3. **没有人在真实浏览器里验收过**。三套测试（unit / jsdom UI / integration）都不渲染真实布局：横向溢出、焦点环、抽屉在窄屏的行为、
   2000 行时的交互延迟、深色模式对比度，全部只有「组件逻辑」层面的保证。`next build` 在本节点已实测通过（见 F3-1），但从未有人打开过页面。
4. **没有密钥轮换的出路**。`ENCRYPTION_KEY` 同时加密 `providers.api_key_enc` / `provider_credentials.key_enc`，并作为去重指纹
   `fingerprintKey` 的 HMAC 密钥。一旦怀疑 `ENCRYPTION_KEY` 泄漏，或要换机器迁移，现状只能「重新录入全部 Key」——对上千把 Key 的池等于不可行；
   而且**只重加密而不重算指纹**会让此后的去重与导入全部失灵（同一把 Key 得到不同指纹，`UNIQUE(provider_id, key_fingerprint)` 失去意义）。
5. **池出问题时只有「人盯着页面」这一条发现渠道**。Part II 已有池预警（Overview 横幅），但不开页面就看不到。迭代 2 把「外发通知」列为非目标并留给本期评估。

迭代 3 的交付：

| 编号 | 主题 | 优先级 |
|---|---|---|
| T1 | 选择热路径：O(n²) → O(n log n)，非轮询策略不再开写事务；大池基准与回归门 | M |
| T2 | `model_denied`：模型权限类 403 / 404 轮换但**不伤 Key** | M |
| T3 | 真实浏览器验收 + 演示数据种子 + 视觉/可访问性/性能预算，缺陷当轮修复 | M |
| T4 | 加密密钥轮换工具（离线脚本，重加密 + 重算指纹 + 校验 + 备份） | M |
| T5 | 运维手册与 API 参考、升级/回滚说明、索引重建 | M |
| T6 | 出站 Webhook 告警（池变低 / 池耗尽 / 恢复 / 自动停用） | S |
| T7 | 事件 CSV 导出（池级与单 Key） | S |

原则不变：**向后兼容、失败可解释、密钥永不外泄**。T1 的排序语义与 `1912c4d` 逐项一致（有等价性测试证明）；T2 只放宽「何时惩罚 Key」，
不改「何时换 Key」之外的任何转发行为；T6 默认关闭，不配置 Webhook 的部署零行为变化；本期**不新增任何 npm 依赖**。

## 23. 迭代 3 现状核查（实现前必须知道的事实）

| # | 事实 | 位置 |
|---|------|------|
| F3-1 | `npx next build` 在 `1912c4d` 上成功（Next 15.5.28，`/console/providers/[id]` 33.2 kB / First Load 179 kB；`instrumentation.ts` 的动态 import 没有触发 Edge 打包错误）。**本期把它升格为质量门**，之后任何改动都必须保持 | 本节点实测 |
| F3-2 | `orderCredentials` 的分层靠 `Array.prototype.includes` 做成员判断（`selection.ts:117-134`），复杂度 O(n·c)；`rate-window.ts` 的 `recent()` 每次 `findIndex + slice`，只对设了 `rpm_limit` 的 Key 调用，可接受 | `selection.ts`、`rate-window.ts` |
| F3-3 | `selectCredentialOrder` 无论策略都 `withTransaction`（`BEGIN IMMEDIATE`）；`node:sqlite` 是同步的、网关是单进程，事务只在**多进程共享同一个 db 文件**时才有意义，并且只有 round-robin 需要写 `key_cursor` | `selection.ts:176`、`db.ts:680` |
| F3-4 | `classifyCredentialStatus`：`403 ∧ 配额正则 → exhausted`，其余 403 → `invalid`；`404` 一律 `request`（立即回给客户端）；`needsBodySniff` 只对 400/403/429 读体 | `health.ts` |
| F3-5 | 敏感列只有两张表三列：`providers.api_key_enc`、`provider_credentials.key_enc`，以及派生列 `provider_credentials.key_fingerprint`（`HMAC-SHA256(ENCRYPTION_KEY, "credential:"+key)`）。`seal` 载荷布局：`base64(iv12 | tag16 | ciphertext)` | `crypto.ts`、`validation.ts:145`、`db.ts` |
| F3-6 | `settings(key,value)` 是通用 KV；`readSetting/writeSetting/deleteSetting` 已存在；`credential_events.kind` 无 CHECK（迭代 2 已放开），池级事件用 `credential_id=''` | `settings.ts`、`events.ts` |
| F3-7 | 仓库内没有任何出站 HTTP 的 SSRF 防护（服务商 `baseUrl` 故意允许 `localhost` 以支持本地网关）；Webhook 是第一个**由管理员填写、且网关会主动请求**的任意 URL，必须单独设防 | 全仓 grep |
| F3-8 | 运行环境 Node v22.18.0（默认可直接运行无别名、无 enum 的 `.ts`，但仓库脚本约定为 `.mjs` / `.ps1`）；`data/aragon.db` 是开发者本机真实库，**任何脚本不得默认触碰它** | `node -v`、`data/` |
| F3-9 | 控制台 UI 测试全部在 jsdom；仓库无 Playwright 依赖，且本期**不引入**。浏览器验收用运行环境已有的浏览器工具（`playwright-cli` / `ego-browser` skill）人工 / 代理执行，产物是截图与 `ACCEPTANCE.md`，不是新的测试依赖 | `package.json`、`tests/ui` |
| F3-10 | `tests/integration/stub-upstream.mjs` 已按 Key 前缀返回 429（`stub-rate-limited*`）；扩展其前缀规则是向后兼容的 | `stub-upstream.mjs` |

## 24. 迭代 3 关键决策（Decision Log）

| ID | 决策 | 理由 |
|----|------|------|
| T-1 | `orderCredentials` 改为**单遍分区**：遍历 `stubs` 一次，按 `cooling → observation → backoff → normal` 的判定顺序把每个 stub 放入且仅放入一个桶，再对 `cooling`、`observation`、`backoff` 沿用**原有的比较函数**排序；`normal` 保持 `position` 序后交给策略。**不得改变任何比较键与 tie-break**。同一函数的旧实现原样复制进 `tests/unit/provider-credentials/selection-reference.ts`（仅测试使用），用 500 组种子化随机输入断言**新旧输出逐元素相同** | 性能修复最怕改出语义漂移；用冻结的参考实现做等价证明，而不是「看起来一样」 |
| T-2 | `selectCredentialOrder` 的写事务**只在 `round-robin` 且 `normal > 0` 时**使用；`failover` / `random` 走纯读，不加锁。round-robin 仍在 `withTransaction` 内读游标、排序、写回（多进程安全不退化）。`readPoolSettings` 与 `listCandidateStubs` 之间若有写入穿插，在单进程同步模型下不可能发生，多进程下最坏结果是“多一次非最优的顺序”，不影响正确性 | 读路径不需要写锁；`BEGIN IMMEDIATE` 会与巡检 / 记账 / 管理写入互相排队 |
| T-3 | **不**引入凭证候选缓存（TTL 缓存）。理由：健康状态由并发请求实时改写，缓存会让「刚被判 invalid 的 Key 又被选中」，直接违背 D-14；`idx_provider_credentials_pool(provider_id, enabled, position, id)` 已覆盖该查询，2000 行读取是微秒~毫秒级。**用基准证明，不用缓存猜测**（T-4） | 缓存是用正确性换速度；没有数据之前不该做 |
| T-4 | 大池基准分两层：① 单元级**复杂度门**（`selection.perf.test.ts`）：同一份种子化随机池，n=1000 与 n=4000 各跑 20 次取中位数，断言 `t(4000) / t(1000) < 6`（线性应≈4，二次应≈16）且 `t(2000) < 50 ms`（绝对值取宽松值以免 CI 抖动）。〔RV3-9〕为避免计时噪声：**每次计时测量内部循环调用 `orderCredentials` 若干次**（重复次数按 n 反比取，使 n=1000 的单次测量不少于约 5 ms），先做 3 次预热；池的构成固定为 **40 % 冷却 + 20 % 观察层 + 10 % RPM 避让 + 30 % 正常**，保证旧 `includes` 实现下比值≈16（门“必须红”才成立）；② 手动基准 `scripts/bench-pool.mjs`，对真实 `:memory:` 库灌入 2000 把 Key、半数冷却，测 `selectCredentialOrder` 的 p50 / p95 / p99 与整条 `sendWithCredentialPool`（注入 `fetch` 桩）的开销，结果写入 `ACCEPTANCE.md` | 复杂度比值对机器速度不敏感，是稳定的回归门；绝对数字只作为人工验收证据 |
| T-5 | 新增判定 `model_denied`（`CredentialOutcomeKind` 增一个取值）。触发条件（**全部**满足）：状态为 `403`，或状态为 `404` 且 `content-type` 含 `json`；且响应体（≤256 KiB 的脱敏读取，沿用 D-15）匹配 `MODEL_ACCESS_PATTERN`；且**不**匹配 `QUOTA_PATTERN`（配额优先）。`MODEL_ACCESS_PATTERN`（大小写不敏感）由下列分支以“或”连接〔RV3-4〕：`does not exist or you do not have access`、`model_not_found`、`(do(es)? not\|no) (have )?(access\|permission)[^\n]{0,80}model`、`model[^\n]{0,80}(not (allowed\|permitted\|authorized\|available for)\|is not supported for this (api )?key)`、`not authorized to (use\|access)[^\n]{0,60}model`、`permission_error` 且同一正文含 `model`。**一律用 `[^\n]{0,N}` 而不是 `[^.]{0,N}`**：模型 ID 常带点（`gpt-4.1`、`claude-3.5-sonnet`），`[^.]` 会在名字中间断开（已实测）；量词有上界，不引入回溯风险。任何不匹配的 403 仍按原逻辑 → `invalid`。**明确不判定**：Anthropic 通用的 `permission_error: …permission to use the specified resource`（正文无 `model` 字样，既可能是模型也可能是别的资源或被停用的组织，无法确认）——它保持 `invalid`，并作为**负例夹具**写入测试，注释“拿到可核实的真实样本后再扩充”。**证据级别**：所有判定用例的响应体集中放在 `tests/unit/provider-credentials/fixtures/upstream-model-errors.ts`，每条标注来源 `documented` / `observed` / `synthetic`；AC3-4 的表中 `synthetic` 只能证明代码路径，不能当作“覆盖了某厂商”的声明，README 排障矩阵只列出 `documented`/`observed` 的措辞 | 精确优先：宁可漏判（回到「403=invalid」的既有保守行为，且巡检的 `/v1/models` 探测仍会发现真正被吊销的 Key），不可错判（把真失效当权限问题放过）。已知局限：OpenAI 对“拼错的模型名”与“无权访问”返回同一句话，二者无法区分，所以对不存在的模型的请求会多花至多 `keyMaxAttempts` 次上游调用后才把 404 回给客户端（可接受，见 §25.2） |
| T-6 | `model_denied` 的处理：**换下一把 Key 重试**（计入尝试预算与 `keyMaxAttempts`），但**不写任何健康状态**——不改 `health`、不增 `consecutive_failures`、不设冷却、不写事件、不加 `failure_count`，`last_status/last_error` 也不更新。若尝试用尽仍是它，则把**最后一次上游应答**（已脱敏，与 `request` 类同样的转发路径）交给客户端，使客户端看到真实的权限错误而不是笼统的 502；`targetRetryable=true`（模型路由里允许继续换目标）。日志的 `credential_attempts` 照常记录尝试次数 | “这把 Key 不能用这个模型”是**请求 × Key** 的属性，不是 Key 的属性；惩罚 Key 会让它在本可以服务的其它模型上也被后移。仍然重试是因为池里很可能有有权限的 Key。〔RV3-12〕**代价如实写明**：它不是“偶发”——`failover` 池里排在前面的无权限 Key 会让**每个**请求该模型的调用都多花一次上游调用，并占用 `keyMaxAttempts` 与总尝试预算；若前面有 ≥ `keyMaxAttempts` 把无权限 Key，后面有权限的 Key 在该模型上永远排不上。缓解办法写进 README 排障矩阵：把受限 Key 拆到单独的服务商、对只有部分权限的池改用 `random` / `round-robin`、或调高 `keyMaxAttempts` |
| T-7 | 探测（`probe.ts`）收到 `model_denied` 一律视为 `inconclusive`（只更新「最后检测」列，不改健康）。`/v1/models` 本不应返回它，这是防御性映射，避免新枚举值在探测分支里落入默认的「失败」处理。〔RV3-14〕落点：`probe.ts` 的 `classifyFailure` 里把现有条件 `INCONCLUSIVE_STATUSES.has(status) || verdict.kind === 'request'` 扩为 `… || verdict.kind === 'request' || verdict.kind === 'model_denied'`，沿用其 `inconclusive: true` 返回（消息“the key could not be verified”）；**不得**用类型强转绕过 `failedProbe` 的 `FailureKind` 约束 | 新取值必须在所有 `switch` / 映射里显式落点；用 `tsc` 的穷尽检查保证 |
| T-8 | 密钥轮换做成**离线 CLI** `scripts/rotate-encryption-key.mjs`，不做在线 UI / API。流程：读取 `DATABASE_PATH`、旧 `ENCRYPTION_KEY`（先取环境变量；未设置时用 Node 22 的 `process.loadEnvFile('.env.local')` 回退读取，〔RV3-15〕因为仓库里密钥放在 `.env.local` 而不在 shell 环境里，回退来源会在输出里说明）、新密钥（`--new-key-file <path>`，**不接受命令行明文参数**，避免进入 shell 历史与进程列表）；默认 `--dry-run`（只解密校验、统计、不写）；`--apply` 时：① **确认网关已停**〔RV3-2〕：`--apply` 必须同时带 `--confirm-gateway-stopped`（缺少 → 退出码 2 并说明原因），这是主要保障；脚本另做两项**尽力而为**的检查并在命中时退出码 4：对网关端口（`PORT` 环境变量，默认 3000，回环地址）发起 1 s 超时的 TCP 连接，连得上即拒绝；以及 `BEGIN EXCLUSIVE` 获取失败。**注意**：`journal_mode=WAL` 下 `EXCLUSIVE` 与 `IMMEDIATE` 等价且不与读连接冲突，空闲的网关进程不会让它失败，所以它只能挡住“正在写”的进程，不能当作“网关已停”的证明；② 用 `VACUUM INTO` 把数据库备份到 `<db>.pre-rotate-<UTC时间戳>.bak`；③ 单个事务内逐行 `open(旧)` → `seal(新)`（覆盖 `providers.api_key_enc`、`provider_credentials.key_enc` 与 `settings` 中键为 `alerts.webhook.secret_enc` 的行），`provider_credentials` 同时重算 `key_fingerprint`。〔RV3-3〕**指纹的 HMAC 密钥是密钥的 64 字符十六进制字符串本身（UTF-8），不是解码后的字节**，公式 `HMAC-SHA256(keyHexString, "credential:" + 明文)` 与 `fingerprintKey` 逐字一致，且**区分大小写**：因此新密钥文件必须是**小写**十六进制（含大写 → 退出码 2，提示 `toLowerCase()` 后再用），脚本写入、README 引导运维设置的 `ENCRYPTION_KEY` 必须是同一串字符；旧密钥按环境里的原样字符串使用，不做规范化。**dry-run / apply 都先做一致性预检**：对每一行用旧密钥重算指纹并与库中值比较，能解密但指纹不一致的行（旧密钥大小写写法与入库时不同、历史上手工改过等）**不阻塞**：明文已知，轮换时按新密钥重算即得到正确指纹，只在输出里计数 `fingerprints repaired: n`（若同时出现 `UNIQUE` 冲突按下文回滚并报告）；解不开的行（含迁移遗留的 `unreadable:<providerId>` 指纹行）见下文“不可解行”；④ 提交前对**每一行**用新密钥再解密并与明文比对，任何不一致整体回滚；⑤ 写入 `settings` 的 `encryption.rotated_at` 供排障；⑥ 打印“请把环境变量切到新密钥并重启”。脚本为自包含 `.mjs`（只依赖 `node:sqlite` / `node:crypto`），AES-GCM 布局与指纹公式由 `tests/unit/provider-credentials/rotate-key.test.ts` 与 `src/lib/crypto.ts`、`fingerprintKey` **交叉校验**（脚本产物能被应用代码解开，反之亦然） | 轮换是低频、高风险、必须可审计的运维动作；离线 + 备份 + 全量回读校验是最稳的形态。自包含避免依赖 `@/` 别名与 TS 加载器；交叉测试防止两份实现漂移 |
| T-9 | 轮换覆盖的“敏感列清单”集中在脚本顶部的 `SEALED_COLUMNS` 常量（表、列、是否有派生指纹），并由 `rotate-key.test.ts` 的一条用例**对 `db.ts` 的 `SCHEMA_DDL` 做静态扫描**：凡列名匹配 `/_enc$/` 的列必须出现在清单里，否则测试失败。以后新增任何加密列都会被这条测试拦住 | 防止“新增了加密列却忘了轮换”这类静默失效 |
| T-10 | Webhook 告警（S 级）只做**出站、单端点、全局一个**：配置存 `settings` 表（键 `alerts.webhook.url`、`alerts.webhook.secret_enc`（`seal` 加密）、`alerts.webhook.events`（逗号分隔白名单））。事件取值：`pool.low`、`pool.depleted`、`pool.recovered`、`credential.auto_disabled`。不做重试队列表、不做多端点、不做模板 | 单端点覆盖 Slack / 飞书 / 钉钉 / 自建网关的 90% 用法；多端点与队列是下个产品周期的事，避免新表 |
| T-11 | **SSRF 与投递安全**（Webhook 的硬约束）：① 仅 `https:`（`ALERT_WEBHOOK_ALLOW_PRIVATE=1` 时额外允许 `http:`）；② 用 `node:https` 的自定义 `lookup` 在**连接时**校验解析出的每个地址：拒绝回环、私网（10/8、172.16/12、192.168/16、100.64/10）、链路本地（169.254/16，含云元数据）、`::1`、`fc00::/7`、`fe80::/10`、`0.0.0.0` / `::`、IPv4 映射 IPv6；因校验发生在实际建连的那次解析上，DNS rebinding 无从下手。〔RV3-1〕三条实现硬约束：(a) **IP 字面量主机不会触发 `lookup`**（Node 对 IP 直接 `net.connect`），所以投递前（以及保存配置时）必须先用 WHATWG `new URL()` 规范化主机名（它会把 `0x7f.1`、十进制 `2130706433`、八进制写法统一成点分十进制，并去掉 IPv6 的方括号），**若主机是 IP 字面量，直接过 `isBlockedAddress`，被拒则不建连**；(b) 自定义 `lookup` 必须同时支持 `options.all === true`（Node ≥ 20 的 `autoSelectFamily` 以此调用，回调第二参数是 `[{address,family}]`）与单地址两种回调形式，**只要解析结果里有任一被拒地址就整体失败**，不得“挑一个好的”；(c) 不使用全局 `fetch` / 第三方 HTTP 客户端，也不读 `HTTP(S)_PROXY`；③ **不跟随重定向**（`3xx` 记失败）；④ 超时 5 s、应答体丢弃（读到 4 KiB 即中止）；⑤ 载荷 ≤ 4 KiB，不含 Key 明文、不含 Key 掩码，只含服务商名、数量、事件类型、时间；⑥ 签名 `X-Aragon-Signature: t=<unix秒>,v1=<hex HMAC-SHA256(secret, t + "." + body)>`，接收方可校验与防重放；⑦ 管理员可设 `ALERT_WEBHOOK_ALLOW_PRIVATE=1` 以支持内网接收端——默认安全，显式放宽。〔RV3-1〕**放宽的范围是固定的**：仅额外允许 `http:`，以及回环 / RFC1918 / `100.64/10` / `fc00::/7` 这些“自己网络里的接收端”；**`169.254.0.0/16`（含云元数据 `169.254.169.254`）、`fe80::/10`、`0.0.0.0` / `::` 永远拒绝**，没有任何开关能放开 | 这是仓库里第一个“网关代管理员向任意 URL 发请求”的功能，等价于一个 SSRF 原语，必须默认锁死并可审计 |
| T-12 | 告警触发与去重：复用 Part II 已有的 60 s 心跳（`patrol-scheduler`），每次心跳调用 `evaluateAlerts(now)`。〔RV3-5/7〕**与巡检解耦**：`beat` 里先 `await tick()`（巡检），再以 `void evaluateAlerts(now)` 触发告警评估——它有**自己的**进程级 `inflight` 守卫（上一轮未结束则本拍跳过），因此接收端变慢**不会**占住巡检的 `running` 守卫；每拍最多发起 **3 次**投递（其余留给下一拍，已按服务商 `alert_notified_at` 排序保证不饿死），投递各自 5 s 超时。调度器启动条件改为 `CREDENTIAL_PATROL≠off` **或** `POOL_ALERTS≠off`（默认两者都开，行为即“始终启动”）；仅 `CREDENTIAL_PATROL=off` 时 `tick` 为空操作、告警照常；Webhook 配置**每拍从 `settings` 现读**，所以在 UI 里新配置 / 修改 / 清除后无需重启。每个启用的服务商记 `providers.alert_level`（additive 列：`ok`/`low`/`depleted`，默认 `ok`）与 `alert_notified_at`；**只在级别变化**时发送（`ok→low`、`low→depleted`、`depleted→low`、任意→`ok` 发 `pool.recovered`）；池级别 `empty`（没有启用的 Key）与 `ok` 同等对待、不通知。同一服务商两次通知之间至少隔 **15 min**（抑制抖动）：窗口内被抑制的变化不丢，窗口结束后以**当前实际级别**与 `alert_level` 比较，不同才补发一条，相同则不发。投递失败不改 `alert_level`，按 **1 min → 5 min → 15 min** 的间隔重试，最多连续 3 次失败（〔RV3-8〕3 次要跨越约 20 分钟，足以覆盖接收端的一次重启；间隔用进程内 `Map<providerId, lastAttemptAt>` 计时，重启后归零重新开始，可接受），之后写一条池级事件 `alert_failed` 并停止，直到级别再次变化**或管理员更新 / 清除 Webhook 配置**（保存配置时把所有服务商的 `alert_failures` 清零〔RV3-13〕）。`credential.auto_disabled` 的**游标**〔RV3-6〕存 `settings` 键 `alerts.cursor.auto_disabled`（值为已处理的最大 `credential_events.rowid`）：首次启用（键不存在）时取当前最大 rowid 写入而**不**回灌历史；每次汇总成功投递后推进，投递失败不推进（下一拍重新汇总同一批）；`auto_disabled` 事件不受 15 min 抑制（它是一次性事件而非状态），但同一拍内同一服务商合并为一条。发送成功 / 放弃各写一条池级事件（`alert_sent` / `alert_failed`），`detail` 仅含事件类型与 HTTP 状态 | 变化触发 + 冷却窗口是告警系统的最小可靠形态；不引入队列，用“状态列 + 心跳”做至少一次投递 |
| T-13 | UI 性能策略：加载了很多行（≥ 500）时，表格行加 CSS `content-visibility: auto` 与 `contain-intrinsic-size`，**先用它**解决渲染成本；只有浏览器验收实测交互延迟仍超预算（见 B-14 / AC3-14）才考虑虚拟列表，且那需要在 Part III 之外另立设计。不新增依赖 | 行高固定、结构规整，CSS 层面的跳过渲染成本最低、风险最小 |
| T-14 | 事件 CSV 导出沿用 N-16 的转义规则（公式前缀 `'`）与 2000 行上限，文件名不含服务商名（`aragon-credential-events-<UTC日期>.csv`），列：`createdAt,kind,actor,label,fromHealth,toHealth,detail`。`detail` 在导出前**再次**过 `redactSecrets`（不信任存量数据） | 事件表也是可能被转发的表面；延续“Key 永不外泄”，并对历史数据做二次防护 |
| T-15 | 验收产物落在 `docs/plans/provider-credential-pool/acceptance/`：`ACCEPTANCE.md`（逐条检查表 + 缺陷表 + 预算实测）与 `screenshots/*.png`（每个视口 × 主题 × 关键页面）。**P0/P1 缺陷必须当轮修复并重测**；P2 记录在表中。截图不得含真实 Key，演示库用 `scripts/seed-credential-demo.mjs` 灌入的 `stub-*` 假 Key | 没有书面证据的“我看过了”不算验收；固定位置便于评审与后续回归比对 |

## 25. 技术设计（迭代 3）

### 25.1 选择热路径（T1）

**现状 → 目标**

```
现状  selectCredentialOrder
        withTransaction(BEGIN IMMEDIATE)                 // 所有策略
          readPoolSettings → listCandidateStubs(2000 行)
          orderCredentials: cooling = filter; expired = filter(!cooling.includes)   // O(n·c)
                            observation = ...includes; backoff = ...includes
          round-robin ? UPDATE key_cursor
目标  selectCredentialOrder
        stubs/settings 读取（无事务）
        orderCredentials: 单遍分区 + 三个小桶各自排序                              // O(n + k log k)
        round-robin 且 normal>0 ? withTransaction(重读游标 → 定序 → 写游标) : 直接返回
```

`orderCredentials` 的新结构（伪码，比较函数与原实现**逐字相同**）：

```ts
function partition(stubs, now, load) {
  const cooling = [], observation = [], backoff = [], normal = [];
  for (const stub of stubs) {
    if (stub.cooldownUntil !== null && stub.cooldownUntil > now) cooling.push(stub);
    else if (PERSISTENT_HEALTH.includes(stub.health)) observation.push(stub);
    else if (typeof stub.rpmLimit === 'number' && load(stub) >= 1) backoff.push(stub);
    else normal.push(stub);
  }
  return { cooling, observation, backoff, normal };
}
```

注意**判定顺序**必须与原实现等价：原实现先剔冷却，再在非冷却里剔观察层，再在剩余里剔避让层，所以一个“冷却中且 invalid”的 Key 归冷却桶，
“invalid 且 RPM 满”的 Key 归观察桶——单遍 `if / else if` 链的顺序恰好等价。`load(stub)` 在原实现里对每个健康 Key 可能被调用两次（`filter` 与 `sort`），
新实现只在分区时算一次并缓存到 `Map<id, number>`，`backoff.sort` 用缓存值。

round-robin 的事务边界：为保证“读游标 → 定序 → 写游标”在多进程下仍是原子的，**仅 round-robin 路径**仍包在 `withTransaction` 内；
`failover` / `random` 直接读。`previewCredentialOrder` 保持纯读不变。

**复杂度测试**见 T-4 与 AC3-1…3。

### 25.2 `model_denied`（T2）

`health.ts` 的 `classifyCredentialStatus` 新增（插在 `QUOTA_PATTERN` 判定之后、`403 → invalid` 之前）：

```ts
const MODEL_ACCESS_PATTERN = /…见 T-5…/i;
export function isModelAccessProblem(status: number, body: string): boolean {
  return (status === 403 || status === 404) && MODEL_ACCESS_PATTERN.test(body);
}
// classify:
if (status === 402) ...; if (status === 401) ...;
if ((status === 429 || status === 403) && QUOTA_PATTERN.test(body)) return verdict('exhausted');
if (isModelAccessProblem(status, body)) return verdict('model_denied');   // 新增
if (status === 403) return verdict('invalid');
```

- `needsBodySniff(status, contentType?)`：400/403/429 同前；`404` 仅当 `contentType` 含 `json` 时读体。`rotation.ts` 调用处传入 `response.headers.get('content-type')`。
  既有单参数调用（测试里直接调用 `needsBodySniff(403)`）不变。
- `rotation.ts` 的循环：`kind === 'model_denied'` 与 `request` 一样**不调用 `bookOutcome`**；但与 `request` 不同，它**不返回**，而是像失败一样 `continue` 到下一把 Key
  （`outcome.response/failure` 记下，`failure.kind='model_denied'`，`status` 取上游状态）。用尽后循环自然结束，`targetRetryable` 因 `RETRYABLE_AT_TARGET` 含它而为真。
- `PoolFailure.kind` 的联合类型随 `CredentialOutcomeKind` 自动扩展；`route-relay.ts` / `proxy.ts` 对 `failure.kind` 的任何 `switch` 由 `tsc --noEmit` 暴露遗漏。
  **不得**为此改 `proxy.ts` / `upstream.ts`（行数红线）；若 `tsc` 报穷尽性错误，只在 `route-relay.ts` 内补分支。
- 一把 Key 只在**所有**尝试都 `model_denied` 时才会让客户端看到权限错误；只要池中有一把有权限的 Key，选择顺序会让它在后续请求里仍按原顺序被先试到——这里**没有**“记住哪把 Key 对哪个模型无权限”的状态（见 §32 被否决方案）。
- 示例：池 `[A(无 opus 权限), B(有)]`，`failover`，请求 opus：A → 403 `model_denied`（A 健康不变）→ B 200。A 在请求 sonnet 时仍排第一。
- 〔RV3-4/12〕**如实的代价**：① 对 OpenAI 系“不存在的模型”（与“无权访问”同一措辞）的请求，会用满 `keyMaxAttempts` 次上游调用后才把最后一次 404 原样（已脱敏）回给客户端；② 在 `failover` 池里，排在前面的无权限 Key 会为该模型的每个请求多花一次上游调用。二者都不影响正确性，README 排障矩阵写明现象与缓解（拆服务商 / 换策略 / 调 `keyMaxAttempts`）。`credential_attempts` 日志列已能看出这类请求的尝试次数，不新增指标。
- 实现注意：`rotation.ts` 里现有的 `if (kind !== 'request') bookOutcome(...)` 必须改为同时排除 `model_denied`（否则会被记成失败），并为“`model_denied` 不写健康、不写事件、`last_*` 不变”写**直接断言 `provider_credentials` 整行与 `credential_events` 行数不变**的用例（AC3-5）。

### 25.3 密钥轮换工具（T4）

```
node scripts/rotate-encryption-key.mjs --db data/aragon.db --new-key-file ./new.key            # dry-run（默认）
node scripts/rotate-encryption-key.mjs --db data/aragon.db --new-key-file ./new.key --apply --confirm-gateway-stopped
# 旧密钥取自环境变量 ENCRYPTION_KEY（未设置则回退读 .env.local）；新密钥文件内容为 64 位**小写**十六进制，首尾空白会被去掉
# 生成新密钥：node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" > new.key   （输出即为小写）
```

模块结构（均在同一 `.mjs` 内，导出供测试）：

```
parseArgs(argv)                      // 严格：未知参数 → 退出码 2；--new-key 明文参数 → 明确拒绝
readKeys(env, newKeyFile)            // 校验 64 hex；新密钥必须小写（RV3-3）；新旧相同 → 退出码 2
planRotation(db, oldKey)             // 遍历 SEALED_COLUMNS，逐行 open(旧)，返回 {rows, unreadable[]}；不写
applyRotation(db, plan, newKey)      // 备份 → BEGIN EXCLUSIVE → 逐行 seal(新)+重算指纹 → 全量回读 → COMMIT/ROLLBACK
exportedForTest = { seal, open, fingerprint }   // 供交叉测试
```

关键行为：

- **不可解的行**（密文被篡改 / 来自别的密钥，例如迭代 1 迁移时遗留的 `unreadable:` 指纹行）：dry-run 与 apply 都**列出 id 并以退出码 3 中止**，不做部分轮换；`--skip-unreadable` 显式允许跳过（这些行保持原样，随后仍不可用，需要管理员重录）。
- **指纹重算**：`provider_credentials.key_fingerprint = HMAC-SHA256(新密钥, "credential:" + 明文)`。重算后若出现 `UNIQUE(provider_id, key_fingerprint)` 冲突（理论上只有旧库里已存在的重复），整体回滚并报告冲突的 provider 与 label（不打印 Key）。
- **备份**：`VACUUM INTO '<db>.pre-rotate-<UTC时间戳>.bak'`；备份失败 → 不进入写阶段。备份文件含旧密钥加密的数据，README 提醒“轮换确认无误后自行安全销毁”。
- **网关必须已停**〔RV3-2〕：以 `--confirm-gateway-stopped` 为主要保障（缺失 → 退出码 2）；另做端口探测与 `BEGIN EXCLUSIVE` 两项尽力而为的拦截（命中 → 退出码 4，提示“请先停止网关”）。WAL 下 `EXCLUSIVE` 不阻塞读连接，不能证明网关已停，README 与脚本输出都要明说。WAL 模式下 `-wal/-shm` 文件由 SQLite 自行处理；脚本在备份前先 `PRAGMA wal_checkpoint(TRUNCATE)`。轮换成功后输出必须提示：**先改 `ENCRYPTION_KEY` 再启动网关**，并说明回退步骤（用备份文件覆盖 `DATABASE_PATH`、换回旧密钥）。
- 输出**从不**包含明文 Key、新旧密钥或密文，只有计数（`providers: 3, credentials: 1204, re-fingerprinted: 1204`）与备份路径。
- 退出码：0 成功 / dry-run 通过；2 参数错误（含缺 `--confirm-gateway-stopped`、新密钥非小写十六进制）；3 存在不可解行；4 数据库被占用或网关端口可连；5 校验失败已回滚。

### 25.4 Webhook 告警（T6，S）

```
心跳(60s) ─▶ evaluateAlerts(now)
              ├─ 读取配置 readWebhookConfig()（无配置 → 立即返回，零开销）
              ├─ for provider in enabled providers: level = poolLevel(readPoolHealth)  // 复用 Part II
              │     if level 变化 ∧ 距上次通知 ≥ 15 min → deliver(event) → 成功: 更新 alert_level / alert_notified_at
              └─ drainAutoDisabled(): 读取上次游标之后的 `auto_disabled` 事件 → 每个 provider 汇总成一条 credential.auto_disabled
```

载荷（≤ 4 KiB，UTF-8 JSON；同时带 `text` 字段以兼容 Slack / 飞书类“text 即消息”的入口）：

```json
{
  "id": "evt_8f3a…",              // 随机，便于接收方去重
  "event": "pool.low",
  "createdAt": "2026-10-30T08:12:00.000Z",
  "provider": { "id": "…", "name": "Anthropic main" },
  "pool": { "enabled": 40, "usable": 7, "level": "low" },
  "text": "[AragonRouter] Anthropic main pool is low: 7 of 40 keys usable."
}
```

`credential.auto_disabled` 的 `pool` 换为 `{ "disabled": 3, "labels": ["Key 12", "Key 31", "Key 40"] }`（最多 10 个标签，超出写 `+N more`；标签先过 `redactSecrets`）。〔RV3-13〕载荷里的服务商名同样先过 `redactSecrets`（它由管理员填写，可能误粘贴了 Key）。
`pool.recovered` 在池回到 `ok` 时发送一次。**不发送**：任何 Key 的掩码、`last_error` 原文、`baseUrl`。

`deliver()` 的实现要点：先对 URL 主机做 IP 字面量检查，再 `https.request` + 自定义 `lookup`（二者缺一不可，见 T-11 与〔RV3-1〕）；`Content-Type: application/json`；`User-Agent: AragonRouter-Alerts/1`；
`req.setTimeout(5000)`；应答读 ≤4 KiB 即 `destroy()`；状态 2xx 为成功，其余（含 3xx）为失败。测试用注入的 `transport` 替身与真实的 `ip-guard` 纯函数，**不 mock** HMAC 与地址判定。

配置接口见 §27。UI：`/console/settings` 新增卡片 **Alerts**：URL 输入、Signing secret（只写，保存后只显示 “Secret set” 与重置按钮）、事件复选、**Send test** 按钮（同步投递一条 `test` 事件并显示 HTTP 状态 / 失败原因）、“Last delivery” 一行摘要。表单遵循既有 `Field/Input/Switch/Button` 与保存后 Toast 的写法。

### 25.5 事件导出（T7，S）

在 `export.ts` 增 `buildEventsCsv(rows)`（纯函数，复用 `escapeCsvCell`）；`GET /api/admin/providers/:id/credentials/events/export?credentialId=&kind=` 先 `withAdmin`、校验 provider 归属，再按现有 `events` 查询条件取最多 2000 行（`created_at DESC`）。
前端复用 `use-csv-export` 的 `requestBlob` 下载流程，入口放在池级活动列表与抽屉“Timeline”页签各一个 **Export CSV**（`Button variant="ghost"`，禁用态在无事件时）。

### 25.6 浏览器验收与演示种子（T3）

**演示数据** `scripts/seed-credential-demo.mjs`（跨平台 Node 脚本）：

```
SEED_ADMIN_PASSWORD=<…> node scripts/seed-credential-demo.mjs --base http://127.0.0.1:3000 --stub http://127.0.0.1:<port> [--keys 300] --yes
# 〔RV3-10〕管理员密码只从环境变量 SEED_ADMIN_PASSWORD 读取，不接受命令行参数（同 T-8 的原则）；未设置时退出码 2
```

流程：登录拿会话 Cookie → 创建服务商 `Demo · Anthropic (stub)`（`baseUrl` 指向本地桩）→ 用导入接口灌入 `--keys` 把 Key（默认 300），前缀分布：60% `stub-ok-`、10% `stub-rate-limited-`、
10% `stub-invalid-`（401）、5% `stub-exhausted-`（402）、5% `stub-slow-`（延迟 1.5 s）、5% `stub-model-denied-`（403 权限体）、5% 带备注 / 已过期 / 即将过期 / 设置 `rpm_limit`；
随后对一部分执行单检与巡检，使健康分布、事件与用量都有内容。**安全**：脚本拒绝非回环 `--base`（除非 `--allow-remote`），不读写 `data/aragon.db`，
要求调用者通过 `DATABASE_PATH` 起一个独立的开发实例（`scripts/start-dev.ps1` 已支持）。桩上游 `stub-upstream.mjs` 新增前缀规则：
`stub-invalid-*` → 401 `invalid x-api-key`；`stub-exhausted-*` → 402 `credit balance is too low`；`stub-slow-*` → 延迟 1500 ms 后 200；
`stub-model-denied-*` → 403 `{"error":{"type":"permission_error","message":"Your API key does not have permission to use the specified model"}}`；
`/v1/models` 对这些前缀保持与 `/v1/messages` 一致的鉴权结果。既有的 `stub-rate-limited*` 规则与 `STUB_RATE_LIMIT_KEYS` 不变。

**验收脚本（检查表，由测试节点用浏览器工具逐条执行）**

| 编号 | 流程 | 通过标准 |
|---|---|---|
| B-1 | 首次进入空池 → 添加第一把 Key | 空状态有明确引导；添加后立即出现在列表；焦点回到合理位置 |
| B-2 | 导入：CRLF / LF 混合、带 BOM、UTF-16LE（记事本“Unicode”）、重复 Key、含空白行、超长行、`key-label` 格式 | 预览数字与实际一致；无乱码；`invalid` 原因可读；不泄漏完整 Key |
| B-3 | 单个检测、停用 / 启用、编辑标签 / 备注 / 到期 / RPM | 状态徽标、冷却倒计时、Toast 与事件时间线一致 |
| B-4 | 300 把 Key：全选 → 批量检测（排队逐个 / 并行），中途取消、重测失败项 | 进度条与计数准确；取消后不再发请求；页面不卡顿 |
| B-5 | 按筛选全选（`health=invalid`）→ 批量删除 | 键入确认含数量；`expectedTotal` 漂移时出现 “list changed” 提示且零修改 |
| B-6 | 删除 1–19 把后 Undo | 8 s 内可撤销；撤销后行回到原位 |
| B-7 | 抽屉三页签（Details / Timeline / Usage）、排序、刷新页面恢复 URL 状态 | 刷新后筛选 / 排序 / 选中的抽屉一致 |
| B-8 | 巡检设置、立即巡检、池预警横幅与 Overview 徽标 | 文案如实说明覆盖周期；预警与实际池状态一致 |
| B-9 | 实时轮换演示：对网关发 `POST /v1/messages`，首选 Key 为 `stub-rate-limited-*` | 客户端 200；时间线出现 `rate_limited`；用量页“failovers”增加 |
| B-10 | `model_denied` 演示：`failover` 池 `[stub-model-denied-*, stub-ok-*]` | 客户端 200；前一把 Key 健康**不变**、无冷却、无新事件 |
| B-11 | 纯键盘走完 B-1、B-3、B-5 | Tab 顺序 = 视觉顺序；焦点环始终可见；`Esc` 关闭抽屉 / 对话框并把焦点还给触发元素；无键盘陷阱 |
| B-12 | 视口 1440×900、1024×768、390×844；浅色 / 深色；系统 `prefers-reduced-motion` | 无横向滚动条（`document.documentElement.scrollWidth <= innerWidth`）；文本对比度 ≥ 4.5:1（正文）/ 3:1（大字号、图标）；动画在 reduced-motion 下停用 |
| B-13 | 200% 缩放与 400% 回流（320 CSS px 等效） | 内容可读可操作，无信息丢失（WCAG 1.4.4 / 1.4.10） |
| B-14 | 加载 1000 行后交互延迟 | 复选框切换 → 下一帧 < 100 ms；输入搜索到列表更新 < 300 ms（`performance.now` 取点，各 10 次取中位数） |
| B-15 | 控制台 / 网络面板 | 无 `console.error`；无 4xx/5xx 的非预期请求；无 React key / hydration 警告 |

每条记录“通过 / 缺陷编号”，缺陷用 `P0`（数据错误、Key 泄漏、无法完成主流程）/ `P1`（主流程可完成但明显劣化：溢出、焦点丢失、对比度不达标）/ `P2`（打磨项）分级。**P0/P1 当轮修复并重测**。

### 25.7 文档与手册（T5）

README **只追加**新小节（不改既有编号，F12）：「Operating a credential pool」（日常运维：巡检、预警、自动停用、批量操作、导入格式）、
「Rotating `ENCRYPTION_KEY`」（T4 的完整步骤、备份与回滚）、「Alert webhooks」（T6 的载荷、签名校验示例、SSRF 约束、`ALERT_WEBHOOK_ALLOW_PRIVATE`）、
「Troubleshooting」（状态 → 原因 → 处理 的矩阵：`invalid` / `exhausted` / `rate_limited` / `error` / `model_denied` / `no_credential` / “Overview 警示” / “巡检不工作”；〔RV3-4/12〕`model_denied` 一行写明已识别的措辞（仅 `documented`/`observed` 夹具）、与 `invalid` 的区别、对不存在模型会多花 `keyMaxAttempts` 次调用、以及 `failover` 池里受限 Key 的缓解办法）、
「Upgrade & rollback」（additive 列、回退到 `d9f608e` / `1912c4d` 的影响）。新增环境变量写入 `.env.example`。`.claude-index/index.md` 在实现完成后**重新生成**。

## 26. 数据模型变更（迭代 3）

唯一的 schema 变化来自 T6，且全部 additive、默认等价：

| 表 | 列 | 类型 / 默认 | 说明 |
|---|---|---|---|
| `providers` | `alert_level` | `TEXT NOT NULL DEFAULT 'ok'` | 最近一次**已通知**的池级别：`ok` / `low` / `depleted` |
| `providers` | `alert_notified_at` | `INTEGER`（可空） | 最近一次成功投递时间（毫秒），用于 15 min 抑制 |
| `providers` | `alert_failures` | `INTEGER NOT NULL DEFAULT 0` | 当前级别连续投递失败次数；达到 3 停止重发，级别变化时清零 |

规则（R2-16 的延续）：三列**同时**进 `SCHEMA_DDL`（新库）与 `ADDITIVE_COLUMNS`（老库）；`migration-v4.test.ts` 同时覆盖“全新库”和“迭代 2 的库升级”，并断言两者 `PRAGMA table_info(providers)` 一致。
`settings` 新键：`alerts.webhook.url`、`alerts.webhook.secret_enc`、`alerts.webhook.events`、`alerts.webhook.last_delivery`（JSON：`{at,event,ok,status,reason}`）、`alerts.cursor.auto_disabled`（〔RV3-6〕已处理的最大 `credential_events.rowid`，语义见 T-12），`encryption.rotated_at`。
**不新增表。** 事件 `kind` 增 `alert_sent` / `alert_failed`（池级，`credential_id=''`），无 CHECK，无需迁移。T1、T2、T4、T7 不改 schema。

回滚：回到 `1912c4d` 的代码时，`providers` 多出的三列被忽略，`settings` 的新键无人读取，行为恢复到迭代 2；无需反向迁移。

## 27. 接口设计（迭代 3）

均为 `withAdmin`，响应与错误体**不含**任何 Key、Webhook 签名密钥或其密文。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/alerts/webhook` | `{data:{url:string\|null, secretSet:boolean, events:string[], lastDelivery:{at,event,ok,status,reason}\|null}}` |
| PUT | `/api/admin/alerts/webhook` | body `{url, secret?, events}`；`secret` 缺省 = 保持原值，空串 = 报错（清除请用 DELETE）；`url` 经 `validateWebhookUrl`（协议、长度 ≤ 2048、无内嵌凭证 `user:pass@`；**不做 DNS 解析**——解析发生在投递时）；`events` 必须是 §24 T-10 四个取值的子集且非空。保存成功后把所有服务商的 `alert_failures` 清零（〔RV3-13〕新端点值得重新尝试）。返回同 GET |
| DELETE | `/api/admin/alerts/webhook` | 清除全部配置；幂等，返回 `{data:{cleared:true}}` |
| POST | `/api/admin/alerts/webhook/test` | 同步向已配置端点投递一条 `{"event":"test"}`；返回 `{data:{ok,status,reason}}`；未配置 → 409 `{error:{code:'not_configured'}}`；有 3 次/分钟的管理端限速（〔RV3-13〕定为**进程内滑动窗口计数**，键为管理员 `userId`，不依赖 `login-throttle`，重启即清零；与既有端点一致返回 `429 {error:{code:'rate_limited'}}`），超出 → 429 |
| GET | `/api/admin/providers/:id/credentials/events/export` | `text/csv; charset=utf-8`，`Content-Disposition: attachment; filename="aragon-credential-events-YYYY-MM-DD.csv"`；可选 `credentialId`、`kind`；≤ 2000 行 |

校验错误统一 `400 {error:{code:'invalid_request', message}}`，消息不回显输入的 URL 查询串与密钥。既有端点的请求 / 响应形状**一律不变**；`GET /api/admin/stats` 不变。
`toolchain.test.ts` 的路由清单 49 → 52（新增 `alerts/webhook`、`alerts/webhook/test`、`events/export` 三个路由文件；`alerts/webhook` 的 GET/PUT/DELETE 算一个路由；以清单实际计数方式为准并同步注释）。

## 28. 文件 / 模块变更计划（迭代 3）

**新增**

| 文件 | 意图 |
|---|---|
| `scripts/rotate-encryption-key.mjs` | T4：离线密钥轮换 CLI（自包含，导出供测试） |
| `scripts/seed-credential-demo.mjs` | T3：演示 / 验收数据种子（回环保护，不碰 `data/aragon.db`） |
| `scripts/bench-pool.mjs` | T1：大池手动基准（`:memory:`，输出 p50/p95/p99） |
| `src/lib/alerts/ip-guard.ts` | T6：地址判定纯函数 `isBlockedAddress(ip)`（IPv4/IPv6/映射地址） |
| `src/lib/alerts/webhook-config.ts` | T6：配置读写（`settings`；密钥 `seal`/`open`）、`validateWebhookUrl` |
| `src/lib/alerts/webhook-delivery.ts` | T6：`deliverWebhook(config, payload, transport?)`：签名、`lookup` 守卫、超时、应答截断 |
| `src/lib/alerts/evaluator.ts` | T6：`evaluateAlerts(now)`：级别变化检测、15 min 抑制、失败计数、`auto_disabled` 汇总 |
| `src/app/api/admin/alerts/webhook/route.ts`、`…/webhook/test/route.ts` | T6：GET/PUT/DELETE 与测试投递 |
| `src/app/api/admin/providers/[id]/credentials/events/export/route.ts` | T7：事件 CSV |
| `src/components/console/settings/AlertWebhookCard.tsx` | T6：设置页告警卡片 |
| `src/components/console/api/alerts.ts` | T6：`getWebhook/putWebhook/deleteWebhook/testWebhook`（只经 `transport.ts`） |
| `tests/unit/provider-credentials/selection-reference.ts` | T1：冻结的旧实现（仅测试） |
| `tests/unit/provider-credentials/selection-equivalence.test.ts` | T1：新旧等价（500 组种子化随机输入） |
| `tests/unit/provider-credentials/selection.perf.test.ts` | T1：复杂度门 |
| `tests/unit/provider-credentials/model-denied.test.ts`、`…/fixtures/upstream-model-errors.ts` | T2：判定表（含反例，夹具逐条标注来源 `documented`/`observed`/`synthetic`，〔RV3-4〕）、旋转不伤 Key、用尽后的应答、探测映射 |
| `tests/unit/provider-credentials/rotate-key.test.ts` | T4：轮换全流程、交叉校验、回滚、不可解行、列清单扫描 |
| `tests/unit/provider-credentials/migration-v4.test.ts` | T6：新库 / 升级库列一致 |
| `tests/unit/alerts/ip-guard.test.ts`、`webhook-delivery.test.ts`、`evaluator.test.ts`、`webhook-api.test.ts` | T6：地址判定表、签名与载荷、级别变化 / 抑制 / 失败上限、API 与泄漏 |
| `tests/unit/provider-credentials/events-export.test.ts` | T7：CSV 转义与上限 |
| `tests/ui/alert-webhook-card.test.tsx` | T6：卡片交互与密钥只写 |
| `docs/plans/provider-credential-pool/acceptance/ACCEPTANCE.md`、`screenshots/` | T3：验收证据 |

**修改**

| 文件 | 意图 |
|---|---|
| `src/lib/provider-credentials/selection.ts` | T1：单遍分区；`load` 值缓存；非 round-robin 不开事务 |
| `src/lib/provider-credentials/health.ts` | T2：`model_denied` 取值、`MODEL_ACCESS_PATTERN`、`isModelAccessProblem`、`needsBodySniff(status, contentType?)` |
| `src/lib/provider-credentials/rotation.ts` | T2：对 `model_denied` 不记账、继续换 Key、`RETRYABLE_AT_TARGET` 增项；嗅探传入 `content-type` |
| `src/lib/provider-credentials/probe.ts` | T2：`classifyFailure` 的 inconclusive 条件增加 `model_denied`（〔RV3-14〕，见 T-7） |
| `src/lib/provider-credentials/export.ts` | T7：`buildEventsCsv` |
| `src/lib/provider-credentials/events.ts` | T6/T7：`alert_sent` / `alert_failed` 类型；`listEventsForExport` |
| `src/lib/provider-credentials/patrol-scheduler.ts` | T6：`beat` 在巡检之后以 `void evaluateAlerts(now)` 触发告警（独立 `inflight` 守卫，〔RV3-5〕）；`shouldStartPatrol` 改为 `CREDENTIAL_PATROL≠off` **或** `POOL_ALERTS≠off`（〔RV3-7〕），Webhook 配置每拍现读 |
| `src/lib/db.ts` | T6：`providers` 三列进 `SCHEMA_DDL` 与 `ADDITIVE_COLUMNS` |
| `src/lib/env.ts` | T6：`getPoolAlertsMode()`（`POOL_ALERTS=off` 总开关）、`isWebhookPrivateAllowed()` |
| `src/lib/types.ts` | T6/T7：`AlertWebhookConfig`、`CredentialEventKind` 增项 |
| `src/components/console/SettingsPanel.tsx` | T6：挂载 `AlertWebhookCard` |
| `src/components/console/providers/CredentialTable.tsx`（及行组件） | T3/T13：`content-visibility: auto`（仅当加载行数 ≥ 500），以及 T3 中发现的 P0/P1 修复 |
| `src/components/console/providers/CredentialTimeline.tsx`、池级活动列表 | T7：Export CSV 按钮 |
| `tests/integration/stub-upstream.mjs` | T3：新增 Key 前缀规则（§25.6），既有规则不变 |
| `tests/integration/pool-failover.integration.test.ts` | T2：`model_denied` 端到端（真实 SQLite + 桩上游） |
| `tests/unit/toolchain.test.ts`、`tests/unit/admin-leak-sweep.test.ts`、`tests/unit/contract-sweep.test.ts` | 路由清单 / 泄漏扫描 / 契约同步 |
| `README.md`、`.env.example`、`.claude-index/index.md`、`.gitignore` | T5：新增小节（不重排编号）、环境变量、索引重建、`*.bak` 与 `.pre-rotate-*` 忽略 |

**明确不改**：`src/lib/proxy.ts`（≈ 998 行）、`src/lib/upstream.ts`（≈ 952 行）——仅当 `tsc` 穷尽性检查逼出改动时，先在文档中说明再动，并保证净行数不增。

## 29. 测试与验收（迭代 3）

### 29.1 验收标准

| 编号 | 标准 | 对应 |
|---|---|---|
| AC3-1 | **等价性**：500 组种子化随机池（含冷却、观察层、避让层、三种策略、`rpm_limit` 与 `load` 的各种组合、重复 `position`）上，新 `orderCredentials` 与冻结参考实现输出逐元素相同，`normal` 计数相同 | T-1 |
| AC3-2 | **复杂度门**：`median(t(4000)) / median(t(1000)) < 6`，`median(t(2000)) < 50 ms`；池构成与重复测量方式按 T-4（〔RV3-9〕）；测试在刻意改回 `includes` 实现时必须失败（变异验证，执行者在实施记录里写明做过，并附变异时实测的比值） | T-4 |
| AC3-3 | `failover` / `random` 策略的 `selectCredentialOrder` 不执行 `BEGIN`（用 `db.exec` 的包装计数断言）；`round-robin` 仍原子推进游标，且 normal 层为空时游标不动（迭代 1 既有用例零修改通过） | T-2 |
| AC3-4 | **判定表**：403 + `does not have permission to use the specified model` → `model_denied`；404(json) + `The model … does not exist or you do not have access to it` → `model_denied`；403 + `insufficient_quota` → `exhausted`（配额优先）；403 + `invalid x-api-key` → `invalid`；403 空体 → `invalid`；404 非 json → `request`；404 json + `Not found` → `request`；400/401/429/5xx 行为与迭代 1 逐项相同；〔RV3-4〕带点的模型 ID（403 ``The model `gpt-4.1` is not allowed for this key``、``claude-3.5-sonnet`` 同类）→ `model_denied`；Anthropic 通用 `permission_error … specified resource`（无 `model` 字样）→ `invalid`（负例）；夹具文件逐条标注来源 | T-5 |
| AC3-5 | `model_denied` 不伤 Key：池 `[A,B]`，A 返回权限类 403、B 返回 200 → 客户端 200，**A 的 `health/consecutive_failures/cooldown_until/failure_count/last_status/last_error` 全部不变，`credential_events` 零新增**；上游被调用 2 次 | T-6 |
| AC3-6 | `model_denied` 用尽：池内所有 Key 都权限类 403 → 客户端收到 403 且正文已对**所有尝试过的 Key** 脱敏（含 >256 KiB / 读流失败时回落为空体的路径）；模型路由下继续换下一个目标（`targetRetryable`） | T-6 |
| AC3-7 | **轮换往返**：构造含 3 个服务商、200 把凭证（含已停用 / 已过期）的库 → `--apply` → 应用代码用新密钥解开每一行并得到原明文；`fingerprintKey(明文, 新密钥)` 等于库中指纹（〔RV3-3〕新密钥以小写十六进制字符串原样作 HMAC 密钥；含大写的新密钥文件 → 退出码 2；构造“旧指纹大小写漂移”的行，轮换后指纹被修复且计入 `fingerprints repaired`）；`UNIQUE` 约束仍满足；dry-run 不改任何字节（对文件做哈希比较）；备份文件存在且用旧密钥可读 | T-8 |
| AC3-8 | **轮换失败路径**：存在被篡改密文 → 退出码 3 且库未变；故意让第 N 行回读不一致（注入）→ 退出码 5 且整体回滚；数据库被另一连接占用，或网关端口可连 → 退出码 4；缺 `--confirm-gateway-stopped` → 退出码 2（〔RV3-2〕测试必须包含“另一连接仅持有空闲读连接时 `BEGIN EXCLUSIVE` 仍成功”的事实用例，证明不能只靠它）；`--new-key` 明文参数 → 退出码 2；脚本输出中不含任何明文 Key / 新旧密钥（对 stdout+stderr 全文扫描） | T-8 |
| AC3-9 | **列清单扫描**：对 `SCHEMA_DDL` 静态扫描，凡 `/_enc\b/` 列都在 `SEALED_COLUMNS` 中（含 `alerts.webhook.secret_enc` 这个 `settings` 键的单独登记） | T-9 |
| AC3-10 | **Webhook 安全**：`isBlockedAddress` 对 `127.0.0.1`、`10.0.0.1`、`172.16.0.1`、`192.168.1.1`、`100.64.0.1`、`169.254.169.254`、`::1`、`fc00::1`、`fe80::1`、`::ffff:127.0.0.1`、`0.0.0.0` 全部为真，对 `93.184.216.34`、`2606:4700:4700::1111` 为假；`http:` 被拒绝（未开放私网时）；〔RV3-1〕**IP 字面量主机**（`https://127.0.0.1/`、`https://[::1]/`、`https://0x7f.1/`、`https://2130706433/`、`https://169.254.169.254/`）在**不调用 `lookup`** 的情况下也被拒绝且不发出请求；自定义 `lookup` 在 `{all:true}` 与单地址两种调用形式下都正确；`ALERT_WEBHOOK_ALLOW_PRIVATE=1` 放开回环 / 私网 / `http:`，但 `169.254.169.254` 与 `fe80::1` 仍被拒；解析结果含任一被拒地址 → 投递失败且**不发出请求**；3xx 视为失败且不跟随；应答超 4 KiB 被中止 | T-11 |
| AC3-11 | **签名与载荷**：`X-Aragon-Signature` 可由测试用独立实现的 HMAC 校验通过；载荷 ≤ 4 KiB；对含 `sk-ant-…` 样式 Key 的标签 / 名称，载荷与存储的 `last_delivery.reason` 全文不含该 Key；`GET` 配置接口不含 `secret` 与密文 | T-10/T-11 |
| AC3-12 | **去重与抖动**：池从 ok→low 只发一次；15 min 内 low→ok→low 不再发（窗口内被抑制，窗口结束时实际级别与已通知级别相同则不补发；不同则只补发一条当前级别）；投递失败连续 3 次后停止，写 `alert_failed`；级别变化后恢复发送；未配置 Webhook 时 `evaluateAlerts` 不查询 `providers`（零开销，用查询计数断言）；〔RV3-5/6/8〕接收端挂起时巡检心跳不被占住（注入永不返回的 `transport`，下一拍 `runPatrolTick` 仍被调用）、每拍最多 3 次投递；失败重试间隔 1/5/15 min（注入时钟）；`auto_disabled` 游标首次启用不回灌历史、投递失败不推进、成功后推进；保存 Webhook 配置后 `alert_failures` 清零 | T-12 |
| AC3-13 | 事件 CSV：以 `=,+,-,@,TAB,CR` 开头的单元格被前置 `'`；`detail` 中植入的 `sk-…` 被二次脱敏；≤ 2000 行；文件名不含服务商名；非管理员 401/403；不属于该 provider 的 `credentialId` → 空结果而非泄漏他池事件 | T-14 |
| AC3-14 | **浏览器验收**：§25.6 的 B-1…B-15 全部执行并留痕；无未修复的 P0/P1；B-12 的横向溢出与对比度、B-14 的交互预算达标；`screenshots/` 含 3 个视口 × 2 个主题 × {空池、300 把池、抽屉、导入预览、批量检测中、预警横幅} 的截图 | T-15 |
| AC3-15 | **质量门**：`npm run typecheck`、`npm test`、`vitest -c tests/ui/vitest.config.ts`、`vitest -c tests/integration/vitest.config.ts` 全绿；**`npx next build` 成功**（须在无 `next dev` 实例运行时执行，〔RV3-11〕）；新增 / 修改文件满足 `CLAUDE.md` 阈值（`wc -l`、函数长度、形参、嵌套、行宽自查）；`proxy.ts`、`upstream.ts` 行数不增加 | F3-1 |
| AC3-16 | **零回归**：未配置 Webhook、未设置任何新字段的部署，迭代 2 的全部既有用例**零修改**通过；`GET /api/admin/stats` 与迭代 2 的响应逐字段相同 | 原则 |
| AC3-17 | **可交接**：README 新增 5 个小节存在且 `readme-contract.test.ts` 通过（不重排旧编号）；`.env.example` 含 `POOL_ALERTS`、`ALERT_WEBHOOK_ALLOW_PRIVATE` 说明；`.claude-index/index.md` 表数 / 列数 / 路由数与代码一致 | T-5 |

### 29.2 测试清单（原则不变：真实 `:memory:` SQLite、不 mock 数据库 / 加密 / HMAC；上游用注入 `fetchImpl`，时间用注入 `now`）

- **T1**：`selection-equivalence.test.ts`（种子化 PRNG，含边界：0 个、1 个、全部冷却、全部观察层、全部避让层）；`selection.perf.test.ts`；`selection.test.ts` 既有用例零修改；新增“非轮询策略零写事务”用例。
- **T2**：`model-denied.test.ts`——判定表（逐行 AC3-4）、反例（含把 `invalid x-api-key` 误判为权限的回归）、`rotation` 内“A 权限不足 → B 成功 → A 状态零变化 → 事件零新增”、用尽后的应答与脱敏、`probe` 映射、`needsBodySniff` 的 404/content-type 分支；`pool-failover.integration.test.ts` 端到端。
- **T4**：`rotate-key.test.ts`——往返、dry-run 字节不变、指纹重算、`UNIQUE` 冲突回滚、不可解行、占用、参数校验、输出扫描、`SEALED_COLUMNS` 静态扫描、与 `src/lib/crypto.ts` 的双向交叉校验。
- **T6**：`ip-guard`（表驱动，含 IPv6 压缩 / 映射写法）、`webhook-delivery`（注入 `transport` 与 `lookup`：签名、超时、重定向、截断、被拒地址不发请求）、`evaluator`（状态机全路径，时间注入）、`webhook-api`（`withAdmin`、校验、`secret` 不外泄、`test` 端点限速）、`migration-v4`；UI `alert-webhook-card`（密钥只写、Send test 状态、错误展示、`aria-live`）。
- **T7**：`events-export.test.ts`；`admin-leak-sweep` 新增两个 URL 的扫描。
- **T3**：不是自动化测试，是 `ACCEPTANCE.md` 留痕；脚本类（`seed-credential-demo.mjs`）只做“拒绝非回环 / 缺参数退出码”的单测。
- **变异验证**（评审可核对）：把 `orderCredentials` 临时改回 `includes` 实现，`selection.perf` 必须红；把 `model_denied` 临时改为按 `invalid` 记账，AC3-5 必须红；把轮换里“重算指纹”注释掉，AC3-7 必须红。执行者在实施记录里写明三次变异均已验证。

## 30. 风险与缓解（迭代 3）

| ID | 风险 | 影响 | 缓解 |
|----|------|------|------|
| R3-1 | 单遍分区在判定顺序上与旧实现有细微差别（尤其“冷却 ∧ invalid ∧ RPM 满”这类交叉情形） | 排序漂移，D-14 被破坏 | T-1 的冻结参考实现 + 500 组随机等价测试；交叉情形在种子里按比例强制出现 |
| R3-2 | 复杂度门在慢 CI 上抖动 | 误报红灯 | 用比值而非绝对时间为主判据；每个规模取 20 次中位数；绝对值门取宽松的 50 ms |
| R3-3 | `MODEL_ACCESS_PATTERN` 误判：真失效的 Key 被当作权限问题而不受惩罚 | 坏 Key 持续被试到 | 判定“精确优先”，未命中仍走 `invalid`；巡检用 `/v1/models` 独立发现 401/403；测试里有“措辞相近的失效 Key”反例与 Anthropic `specified resource` 负例；夹具标注来源（〔RV3-4〕）；README 排障矩阵说明如何区分 |
| R3-4 | 对 404 读体引入的开销与行为变化 | 404 的转发被重建 | 仅 `content-type` 含 `json` 才读；沿用 D-15（>256 KiB / 读流失败则以空体重建）；`request` 类 404 的既有用例零修改 |
| R3-5 | 密钥轮换中途失败导致库损坏 | 全部 Key 不可用 | 备份先行（`VACUUM INTO`）+ 单事务 + 全量回读校验 + 失败整体回滚；干跑默认；README 给出“恢复备份”的明确步骤；不可解行拒绝部分轮换 |
| R3-6 | 在网关运行时执行轮换 | 与在线写入竞争 | `--confirm-gateway-stopped` 必填 + 端口探测 + `BEGIN EXCLUSIVE`（WAL 下仅能挡住“正在写”的进程，〔RV3-2〕）；README 要求先停服并说明轮换后先改环境变量再启动；脚本不尝试杀进程 |
| R3-7 | 新旧两份 AES-GCM / 指纹实现漂移 | 脚本产物应用读不开 | 双向交叉测试是必需项（AC3-7）；脚本头注释写明“布局变更必须同步 `crypto.ts` 与测试” |
| R3-8 | Webhook 成为 SSRF 跳板 | 内网探测 / 元数据泄漏 | T-11 七条硬约束；连接时地址校验；不跟随重定向；默认 https-only；`ALERT_WEBHOOK_ALLOW_PRIVATE` 需显式开启并在 UI 卡片提示 |
| R3-9 | 告警风暴 / 重复 | 噪音、被接收方封禁 | 仅级别变化触发；15 min 抑制；失败 3 次止损；`pool.recovered` 只发一次 |
| R3-10 | Webhook 密钥（签名用）泄漏 | 伪造告警 | `seal` 加密入库；只写不回显；纳入密钥轮换清单（T-9）；`GET` 不返回；日志不打印 |
| R3-11 | 心跳里的告警评估拖慢巡检或抛错 | 巡检停摆 | `evaluateAlerts` 自带 try/catch，失败只 `console.error`；〔RV3-5〕它**不在**巡检的 `running` 守卫内执行，有独立 `inflight` 守卫，每拍最多 3 次投递、每次 5 s 超时（原“单次评估预算 2 s”与 5 s 超时矛盾，已删）|
| R3-12 | 浏览器验收发现大量问题，一轮修不完 | 交付拖尾 | 缺陷分级；只强制修 P0/P1；P2 入表；T6/T7 属 S 级可整项延后以腾出时间（§31 砍序） |
| R3-13 | 2000 行交互不达预算 | 体验差 | T-13 先用 `content-visibility`；仍不达标时在 `ACCEPTANCE.md` 记为 P1 并给出虚拟列表的后续设计，不在本期硬塞依赖 |
| R3-14 | 演示种子误伤真实库 | 数据污染 | 默认拒绝非回环；要求独立 `DATABASE_PATH`；脚本启动时打印目标并要求 `--yes`；单测覆盖拒绝路径 |
| R3-15 | 新增路由与契约测试冲突 | 红测 | 同一提交内同步路由清单 / README / 索引（迭代 2 的 R2-13 同法） |
| R3-16 | `needsBodySniff` 签名改动破坏既有调用 | 回归 | 新参数可选；既有单参数调用与测试不改；`tsc` 守门 |

## 31. 实施顺序（迭代 3 工作包）

1. **WP3-0 基线**：先跑四项质量门（typecheck / 三套 vitest / `next build`）并记录（〔RV3-11〕`next build` 与 `next dev` 共用 `.next`，同时存在会互相破坏，所以 `next build` **只在没有开发实例运行时执行**，顺序固定为：WP3-0 构建 → … → WP3-7 收工时停掉开发实例 → WP3-8 再次构建）；确认工作树干净；`.gitignore` 增 `*.bak`、`*.pre-rotate-*`。
2. **WP3-1 热路径（T1）**：先落冻结参考实现与等价测试（对旧实现必须绿），再落复杂度门（对旧实现必须**红**，证明门有效），然后改 `selection.ts`，两者转绿；补“非轮询策略零写事务”；写 `bench-pool.mjs` 并记录前后对比。
3. **WP3-2 `model_denied`（T2）**：先写 `model-denied.test.ts`（红）→ `health.ts` → `rotation.ts` → `probe.ts` → 全量 `tsc`；集成端到端；三套测试全绿。
4. **WP3-3 密钥轮换（T4）**：先写交叉校验与往返测试（红）→ 脚本 → 失败路径 → 列清单扫描 → README 小节。
5. **WP3-4 事件导出（S，T7）**：`buildEventsCsv` + 路由 + 两个入口按钮 + 泄漏扫描。
6. **WP3-5 Webhook 后端（S，T6）**：`ip-guard` → `webhook-config` → `webhook-delivery` → `evaluator` → 列迁移 → 心跳接线 → API → 测试。
7. **WP3-6 Webhook 界面（S，T6）**：`api/alerts.ts` → `AlertWebhookCard` → `SettingsPanel` → UI 测试。
8. **WP3-7 浏览器验收（T3）**：扩展桩上游与 `seed-credential-demo.mjs` → 起独立开发实例 → 逐条执行 B-1…B-15 → 缺陷修复与重测 → 写 `ACCEPTANCE.md` 与截图。
9. **WP3-8 收口（T5）**：README / `.env.example` / `.claude-index` 重建；全部质量门（含 `next build`）；对照 AC3-1…17 逐条自检；列出本期遗留的 P2。

每个 WP 结束必须 `npm run typecheck` + 对应 vitest 配置全绿；不得跳过 hooks；仅在用户要求时提交。WP3-1 的“旧实现下复杂度门必须红”是强制步骤，避免写出永远绿的无效门。

**砍序（时间不足时）**：先砍 WP3-5/WP3-6（Webhook，整项下线含路由、列、界面、文档与测试，不得半成品），再砍 WP3-4（事件导出）。〔RV3-16〕砍掉哪项，README 小节、`.env.example` 变量（`POOL_ALERTS`、`ALERT_WEBHOOK_ALLOW_PRIVATE`）、`.claude-index`、`toolchain` 路由清单（52 → 49/50/51）与 `admin-leak-sweep` 的对应条目同步不出现，不得留下“文档里有、代码里没有”的功能。M 项（T1、T2、T3、T4、T5）不得砍；T3 的 P0/P1 修复优先级高于任何 S 项。

## 32. 非目标与被否决方案（迭代 3 补充）

* **非目标**：多 Webhook 端点 / 路由到不同接收方；邮件 / 短信通知；告警静默时段与升级策略；Webhook 失败重试队列表；在线（运行中）密钥轮换与双密钥读取；按 Key 记忆“对哪些模型无权限”；虚拟列表；多实例共享的池状态；流式响应中途换 Key。
* **否决：候选集 TTL 缓存**（T-3）——会让刚被判失效的 Key 继续被选中，违背 D-14；用基准证明读路径足够快。
* **否决：为 `model_denied` 持久化“Key × 模型”黑名单**——引入新表与失效策略（模型改名、权限开通后何时解除），而收益仅是少试几次；当前“换 Key 重试且不惩罚”已覆盖正确性，成本是偶发的多一次上游调用。若未来真有高比例的权限不匹配池，再按“Key 的模型白名单字段”单独立项。
* **否决：在线轮换 / 运行时同时接受新旧两把 `ENCRYPTION_KEY`**——要改 `seal/open` 的核心契约并带来“半新半旧”中间态；离线脚本 + 备份更简单、可审计。
* **否决：把轮换做成管理 UI 按钮**——一键操作最敏感的主密钥且无法在进程内保证“网关已停”，风险与收益不成比例。
* **否决：引入 Playwright 作为依赖**（F3-9）——验收需要真实浏览器取证，但把它固化成仓库测试依赖会拖慢安装与 CI，且 Windows 下浏览器二进制管理成本高；留痕以截图 + 检查表为准。
* **否决：Webhook 失败重试用独立队列表**——至少一次投递靠“状态列 + 心跳”足够；队列表是多端点之后的问题。

## 33. 对下游节点的交接要点

1. **先读 Part II 的 §21 与本节**。T1 的目标是“更快但完全相同”：任何让等价测试变红的改动都是错的，不是测试要改。先让测试在旧实现上绿、复杂度门在旧实现上红，再动实现。
2. T2 只改“何时惩罚 Key”，不改“何时换 Key”之外的转发；`model_denied` 路径**不得**调用 `bookOutcome`、不得写事件。保持嗅探仍走 `bufferErrorBody` + `redactSecrets`（D-15），读体失败 / 过长必须回落为空体。新的枚举值要在 `probe.ts` 与 `route-relay.ts` 的所有分支里显式落点，靠 `tsc` 暴露遗漏。
3. T4 的指纹 HMAC 密钥是密钥的十六进制**字符串**（区分大小写），新密钥必须小写；“网关已停”靠 `--confirm-gateway-stopped`，`BEGIN EXCLUSIVE` 在 WAL 下证明不了什么（〔RV3-2/3〕）。T4 的脚本**不依赖** `@/` 别名；它与 `src/lib/crypto.ts` 的一致性由测试保证，而不是靠复制粘贴时的小心。输出里永远不出现明文 Key / 新旧密钥；错误消息包含 provider id 与 label，不含 Key。
4. T6 的 `lookup` 守卫是安全核心：校验必须发生在**建连用的那次解析**上，而不是先 `dns.lookup` 一次、校验、再把 URL 交给 `fetch`（那样存在 rebinding 窗口）。〔RV3-1〕**IP 字面量主机不会走 `lookup`**，必须在建连前单独过 `isBlockedAddress`；自定义 `lookup` 要同时支持 `{all:true}` 回调形式。不要改用全局 `fetch` 而丢掉这个保证。`ip-guard` 需覆盖 IPv4 映射 IPv6 与十进制 / 八进制 / 十六进制写法的 IPv4 字面量（URL 解析后统一规范化再判定）。
5. T3 是**证据型**任务：没有截图与 `ACCEPTANCE.md` 就不算完成。浏览器里发现的 P0/P1 当轮修，修完在同一视口重测并更新证据。截图中不得出现真实 Key，只用 `stub-*`。
6. 所有新增读接口先写 `withAdmin` 与 provider 归属校验，再写业务；每个新接口进 `admin-leak-sweep`（含 Webhook 的 `secret` 不外泄断言）。
7. 前端新逻辑先落成纯函数 + 单测，再接组件；组件内禁止直接 `fetch`（经 `transport.ts`）。
8. 任何新增文件超过阈值立即拆分；`proxy.ts`、`upstream.ts` 不应出现在本迭代的改动列表里。
9. 测试节点重点：AC3-1/2（等价与复杂度）、AC3-5/6（`model_denied` 不伤 Key 与脱敏）、AC3-7/8（轮换往返与失败路径）、AC3-10（SSRF）、AC3-14（浏览器证据）。三次变异验证（§29.2）要由执行者在实施记录中确认。

---

*Part III 结束。后续只剩评审与实现；实现节点请在文末以「迭代 3（Part III）实施记录」追加表格，沿用 `IM3-n` 编号。*

---

## 评审结论（迭代 3 · Part III）

**结论：有条件通过**（Part III 评审后 v2；全文 v4.1）。

方向正确，范围与“收口迭代”的目标吻合：不再堆功能，而是补齐池走向生产所需的**速度、判定准确性、可验收性、可交接性**。五个 M 项都落在现有栈内、**无新依赖**，
T1 用冻结的参考实现证明语义等价、T2 只放宽“何时惩罚 Key”、T4 采用离线 + 备份 + 全量回读的保守形态、T6 / T7 为可整项下线的 S 项，且全部 additive、默认等价。
评审对照代码逐项核实后，**未发现 P0**；6 项 P1（RV3-1…RV3-6：Webhook 的 SSRF 守卫会被 IP 字面量绕过且 `lookup` 回调形式未定、WAL 下 `BEGIN EXCLUSIVE` 无法证明网关已停、
指纹 HMAC 密钥的大小写语义含糊、`MODEL_ACCESS_PATTERN` 对带点模型 ID 失效且证据只是自造桩、告警评估与巡检共用心跳导致预算矛盾与巡检停摆、`auto_disabled` 游标无存储位置）
与 10 项 P2 已全部并入正文，**不存在未解决的 P0/P1**。

通过的条件（下游实现与测试节点必须满足，否则不得视为完成）：

1. **C3-1（RV3-1）**：Webhook 投递对 IP 字面量主机在不调用 `lookup` 的情况下也拒绝；自定义 `lookup` 同时支持 `{all:true}`；`ALERT_WEBHOOK_ALLOW_PRIVATE` 不得放开 `169.254/16`。AC3-10 的字面量与元数据地址用例必须存在。
2. **C3-2（RV3-2/3）**：轮换脚本 `--apply` 必须带 `--confirm-gateway-stopped`；新密钥只接受小写十六进制，指纹 HMAC 以十六进制字符串原样为密钥；“空闲读连接下 `BEGIN EXCLUSIVE` 仍成功”的事实用例与“指纹漂移被修复”用例必须存在。
3. **C3-3（RV3-4）**：`MODEL_ACCESS_PATTERN` 不得使用 `[^.]` 作为跨词通配；夹具逐条标注来源，`synthetic` 不得作为“覆盖某厂商”的依据；Anthropic `specified resource` 负例必须存在。`model_denied` 路径不得调用 `bookOutcome`、不得写事件，AC3-5 直接断言整行与事件数不变。
4. **C3-4（RV3-5/6/8）**：`evaluateAlerts` 独立于巡检的 `running` 守卫；每拍 ≤ 3 次投递；`alerts.cursor.auto_disabled` 首次启用不回灌历史。AC3-12 新增的挂起接收端用例必须存在。
5. **C3-5（T1 不变量）**：WP3-1 的“等价测试在旧实现上绿、复杂度门在旧实现上红”仍是强制步骤，并附变异时的实测比值；任何让等价测试变红的改动都是实现错误。
6. **C3-6（质量门）**：`npm run typecheck`、`npm test`、`vitest -c tests/ui/vitest.config.ts`、`vitest -c tests/integration/vitest.config.ts` 全绿，且在**无 `next dev` 实例运行**时 `npx next build` 成功；新增 / 修改文件满足 `CLAUDE.md` 阈值；`proxy.ts`、`upstream.ts` 不出现在改动列表。
7. **C3-7（证据）**：T3 的 `ACCEPTANCE.md` 与截图是完成的一部分；P0/P1 缺陷当轮修复并重测；截图与演示库只含 `stub-*` 假 Key；种子脚本管理员密码只走环境变量。

留给实现阶段的观察项（不阻塞通过）：RV3-16 范围偏满，按 §31 砍序处理且文档与路由清单同步；复杂度门的重复次数与池构成可依实测微调，但“旧实现必须红”不可放宽；
`MODEL_ACCESS_PATTERN` 在拿到可核实的真实厂商响应后可扩充，扩充时先加夹具再改正则；已知的 OpenAI“不存在的模型 / 无权访问”同句无法区分，是被接受的局限（§25.2）。

*Part III 评审结束。*

---

## 迭代 3（Part III）实施记录

> 实现节点（Iteration 3/3）记录。设计主体（T-1…T-15、C3-1…C3-7）未变；下列是落地时发现的文档缺陷、被迫的偏离与补充，均已按右列方案实现并有测试 / 证据。
> 浏览器验收的缺陷与证据在 `acceptance/ACCEPTANCE.md`。

| # | 发现 | 修正与落点 |
|---|---|---|
| IM3-1 | T-8 写“旧密钥按环境里的原样字符串使用，不做规范化”。但 `getEncryptionKeyHex()` 会把环境变量**转小写**（`env.ts`），应用实际用小写串做指纹的 HMAC 密钥；按原样会让“旧密钥写成大写”的部署算出与库里不同的旧指纹 | 脚本的旧密钥同样 `toLowerCase()`（与网关一致）；新密钥仍**只接受小写**（含大写 → 退出码 2，与 C3-2 一致）。往返测试覆盖“新旧指纹都由应用代码复算” |
| IM3-2 | T-4 的复杂度门阈值 `< 6`：实测线性实现（含 n log n 排序与缓存效应）的比值是 4.2–5.6，偶发 7.3，会误红；冻结的旧实现是 14.6–18.1（要求“旧实现必须红”） | 阈值定为 **9**（注释写明两侧实测）；取 20 次中的**最小值**而不是中位数（调度 / GC 抖动只增不减）；每个样本重复次数按 `200000 / n` 取。`PERF_SUBJECT=reference` 可把门指向冻结实现复现“必须红”。三次变异验证见下 |
| IM3-3 | §29.2 的第三次变异“把轮换里重算指纹注释掉，AC3-7 必须红”：重算指纹的写入与回读校验在同一函数里，改成用错误密钥算指纹才是可复现的变异 | 把 `fingerprint(plaintext, newKey, …)` 改成固定错误密钥，`rotate-key.test.ts` 的 “re-encrypts every row…” 与 “repairs a drifted fingerprint…” 两条变红；已还原 |
| IM3-4 | T-11 / §25.4 的告警模块若 `import 'node:crypto' / 'node:net' / 'node:dns' / 'node:http(s)'`，会因 `patrol-scheduler → evaluator` 进入 `instrumentation.ts` 的依赖图而在 `next dev` 的 Edge 编译里报 `UnhandledSchemeError`（`next build` 不会，所以 F3-1 的“构建通过”挡不住它） | 新增 `alerts/node-builtins.ts`（`process.getBuiltinModule` 惰性加载，与 `db.ts` 加载 `node:sqlite` 同法）；`evaluator` 的随机 id 用 `@/lib/crypto` 的 `randomToken`。**此外发现并修了基线缺陷**：`instrumentation.ts` 的负向分支在 dev 下就让全站 500（ACCEPTANCE D-1），改为正向 `NEXT_RUNTIME === 'nodejs'` |
| IM3-5 | T-12 / §28：`patrol-scheduler.test.ts` 的 “honours CREDENTIAL_PATROL=off” 断言 `startPatrolFromEnvironment()` 为 `false`；RV3-7 把启动条件改成“巡检开 **或** 告警开”，该断言必然失效 | 按设计改该用例：`CREDENTIAL_PATROL=off` 且 `POOL_ALERTS=off` 才不启动；仅关巡检时 `shouldStartPatrol()` 为真（`defaultTick` 此时是空操作）。这是唯一一处被迫修改的迭代 2 用例 |
| IM3-6 | §28 要在“池级活动列表”和抽屉 Timeline 各放一个 Export CSV。仓库里**不存在池级活动列表**（`listCredentialEvents` 无 `credentialId` 的调用只剩 API，界面只有抽屉里的单 Key 时间线） | 抽屉 Timeline 放 **Export CSV**（单 Key，无事件时禁用）；池级放进 Keys 页工具栏的 **Export activity**（ghost 按钮）。接口 / 文件名 / 2000 行上限 / 二次脱敏与设计一致 |
| IM3-7 | T-13 把 `content-visibility` 写成“表格行加 CSS”，没说怎么按“≥ 500 行”开关 | 列表容器加 `data-large-list="true"`（`LARGE_LIST_ROWS = 500`），`globals.css` 用 `[data-large-list='true'] tbody > tr / > li` 选择；浏览器实测 1000 行达标，未引入虚拟列表 |
| IM3-8 | §25.6 `bench-pool.mjs` “对真实 `:memory:` 库灌入 2000 把 Key”，但脚本是 `.mjs`，而被测代码是带 `@/` 别名、扩展名省略且含 TypeScript 参数属性（`constructor(readonly actual)`）的 `.ts`，Node 的默认 strip-only 模式直接拒绝 | 脚本自举：缺 `--experimental-transform-types` 时以该标志重启自己，并注册一个小的 resolve hook（`@/` 与无扩展名导入）。没有新依赖 |
| IM3-9 | 导入接口一次最多 1000 把（`IMPORT_KEYS_MAX`），而 `seed-credential-demo.mjs` / `bench-pool.mjs` 要灌 2000 把 | 两个脚本按 500 一批分次导入 |
| IM3-10 | T3 的真实浏览器验收发现 7 个缺陷（ACCEPTANCE D-1…D-7）。其中 **D-2（`sr-only` 撑宽页面）、D-3 / D-4（对比度）与 D-5（`5 / 5 available` 对 `Pool low`）都不是新增功能引入的，是迭代 1–2 遗留**，而三套 jsdom / node 测试都构造不出它们 | 全部当轮修复并用不依赖浏览器的方式钉住：`tests/ui/acceptance-fixes.test.tsx`（WCAG 公式算 token 对比度、`Table` 容器 `relative`、`LARGE_LIST_ROWS`、`1 / 5 usable`）。C10 契约里**深色**与浅色的 6 个契约 token 值**未改**，只改浅色强调色并新增 `--select-tint` / `--danger-text` 两个派生 token |
| IM3-11 | 修 D-4 时 `Badge` 的危险色类从 `text-danger` 改为 `text-[color:var(--danger-text)]`，`relay-null-body-boundary.test.tsx` 用 `text-danger` 字样判断“有无危险色” | 该测试改为检查同一 tone 的另一个唯一类 `border-danger/40`（断言语义不变：失败行有危险色、空体状态码行没有） |
| IM3-12 | 本机环境变量 `NODE_ENV=production` 会让 `next dev` 用非标准模式编译，`globals.css` 不被 PostCSS 处理（页面 500 且报 `@tailwind` 解析失败），与 D-1 的症状叠在一起难以区分 | 验收时对开发服务器 `Remove-Item Env:\NODE_ENV`；README §6.15 的验证说明已写“在没有 `next dev` 运行时执行 `next build`”。`start-dev.ps1` 是否应主动清掉 `NODE_ENV` 留作后续（未改脚本） |
| IM3-13 | 路由清单 49 → **52**（`events/export`、`alerts/webhook`、`alerts/webhook/test`）；README 新增 §6.11–§6.15 与两个环境变量；`.claude-index` 的路由数、`api/` 目录文件行数（含 `alerts`）、README 行数、`tests/ui/pages.test.ts` 的登记行数同步 | `toolchain.test.ts`、`readme-contract.test.ts` 通过；`admin-leak-sweep` 增 3 个路由（含 Webhook 签名密钥“不外泄”断言，授权与未授权两条路径） |

**变异验证**（执行者实测，均已还原）：

| 变异 | 期望 | 实测 |
|---|---|---|
| `orderCredentials` 指向冻结的 `includes` 实现（`PERF_SUBJECT=reference`） | `selection.perf` 红 | 红：比值 **14.57 / 15.01 / 15.12 / 18.10**（新实现 4.2–5.6） |
| `model_denied` 改按 `invalid` 记账 | AC3-5 红 | 红：`model-denied.test.ts` 19 条里 **9 条**变红（判定表 6 条、旋转不伤 Key 2 条、探测映射 1 条） |
| 轮换里重算指纹改用错误密钥 | AC3-7 红 | 红：“re-encrypts every row…” 与 “repairs a drifted fingerprint…” 两条 |

**质量门**（最终一次）：见 `acceptance/ACCEPTANCE.md` §1 与交付摘要；`npx next build` 在**没有 `next dev` 实例**时执行（RV3-11）。

**未做 / 降级**：`bench-pool.mjs` 的“整条 `sendWithCredentialPool` 开销”用的是桩 `fetch`（设计即如此）；§29.1 AC3-14 里“{空池、300 把池、抽屉、导入预览、批量检测中、预警横幅}× 3 视口 × 2 主题”的 36 张截图齐全，但 B-1…B-15 并非每条都在浏览器里做完，缺口在 ACCEPTANCE §3 逐项列出。
