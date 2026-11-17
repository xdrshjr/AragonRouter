# 设计文档 · AI 多媒体能力面（AI Media Capability Plane）· 一期重建

- **Slug**：`ai-media-capabilities`
- **版本**：**v5**（**v5** = Iteration 3/3 的方案评审修订：文件最上方新增 `## 评审记录（Review Notes · v4 → v5 · Iteration 3/3）`，意见编号 `RX-1` … `RX-14`（1 条 P1、7 条 P2、6 条 P3），P1 与全部 P2 已就地修进 §16 并在正文标 `RX-n`，结论见文末「评审结论（第三轮 · v5）」；评审流程模板里的「v2」是相对第一次修订的写法，本文的版本号沿用既有谱系，**v2 标记仍保留在本行之内**（见下文「**v2** = Iteration 1 方案评审后的修订」），与第二轮的处理一致；v1 = Iteration 1/3 的设计产物；**v2** = Iteration 1 方案评审后的修订；**v3** = Iteration 2/3 的方案评审修订（`RW-1` … `RW-14` 见紧随其后的第一个 `## 评审记录`，第二轮范围见 **§15**）；**v4** = Iteration 3/3 的设计增补：**§16**（第三轮 · 运营就绪与终局稳固），由**设计节点自己**写成——缺陷编号 `RT-1` … `RT-12`，工作包 `W3-0` … `W3-8`，验收 `AC-39` … `AC-51`。v1 → v2 与 v2 → v3 的两轮评审记录原样保留在其后。二期功能（`asr` / `voice_clone` / `custom-http` / 幂等键 / 价格）**仍不实施**，理由见 §16.1）
- **状态**：一、二期产物**已入库**（`5b6d674` · `379ef03` · `87ea7a3`；`git status` 只剩与本需求无关的未跟踪 `deploy/`，不得入库）。第二轮的 W2-0 … W2-10 已全部落地（§15.8 全为「已落地」，实施发现见文末「五」「六」）。**第三轮（§16）已设计、经 v5 评审，并已由「代码开发」节点实施（工作树内，**未提交**，待 Review 节点；实施发现见文末「七」）**；第二轮评审所附的条件已满足，第三轮的硬性条件见 §16.12。读者是下游的「代码开发」「代码 Review」两个节点与日后的维护者
- **阅读规则（v3 增）**：§1–§14 是评审后的设计；代码落地后发现的偏差记在文末「实施过程发现的方案缺陷」（IM-n / D-n），**与正文冲突时 IM 条目优先**；v3 评审对正文做的修订都就地标了 `RW-n`，这些是**文档先于代码**的差异（代码尚未实现），清单、验收与数字口径见 §15；**（v4 增）** §16 是第三轮**要实现**的范围：带 `RT-n` 的条目是设计节点在 HEAD `87ea7a3` 上读码核实的缺陷，属「文档先于代码」，对账见 §16.10；第三轮实施中发现的偏差记在文末「七」（`IM-55` 起、债务 `D-40` 起），同样 **IM 优先于正文**；**（v5 增）** §16 里带 `RX-n` 的句子是方案评审对设计节点原稿的就地修订（意见与证据见最上方 v4 → v5 的评审记录），同样属「文档先于代码」，对账见 §16.10
- **参考实现**：`M:/takoAI/Ecliptrix`（Python / FastAPI，`backend-services/basic-service/app/services/`）。
  本文所有上游契约都回到该目录逐文件核对过（§4 每节标了出处），**不凭记忆**
- **先读哪一段**：赶时间的人读 §1（为什么）→ §3（产品模型）→ §5.1（六条铁律）→ §10（验收标准）；
  实施者按 §13 的工作包顺序开工，每个 WP 的文件清单在 §6

> **关于本文的来历（必读，决定了实施方式）**
>
> 本仓库此前做过一次完整的「媒体能力面」（三个提交 `ba66c7b` / `97adf03` / `bdfd544`），随后被**有意硬回退**到
> `1938e9d`：`src/lib/media/**`、`/api/v1/media/**`、两个控制台页面、对应 i18n 与测试全部移除
> （见 `.claude-index/index.md` 头部说明；这三个提交只剩在 `git reflog` 里，随时可能被 gc）。
>
> 因此本轮是**重建而不是恢复**：
> 1. **不得** `git cherry-pick` / `git checkout bdfd544 -- …` / 从 reflog 拷代码。回退是有意的，重建以本文为准；
> 2. 上一轮用 3 期换来的 40+ 个缺陷教训（越权、SSRF、信封错位、死按钮、状态机漏口……）是真金白银的，
>    本文把它们**前置成设计规则**（附录 A 的 L-1 … L-18，每条带「规则 + 钉在哪条验收」），
>    让这一轮的评审与测试从第一天起就拦得住同样的坑，而不是实施完才在 Review 里再撞一遍；
> 3. 上一轮的体量（39 张表、128 个路由）是三期叠加的结果。**一期只做闭环的最小完整集**：
>    10 张新表、32 个新路由、六个能力、两套界面；其余登记在 §14，不预支。
>
> 另有一处现存的不一致需要实施者顺手校正：`.claude-index/index.md` 的文件索引里仍写着
> `credentials-core/` 3 个文件，磁盘上并不存在该目录（回退时没清干净）。本轮**不**创建它（§5.3 说明为什么），
> 并在 WP-14 重新生成索引时一并更正。

---

## 评审记录（Review Notes · v4 → v5 · Iteration 3/3）

> 评审人：方案评审节点（Iteration 3/3）。方法同前两轮：逐节读完 §16（原稿 483 行）及其引用的 §5.2 / §5.8 / §8.7 / §8.10 / §14 / 附录 D 条目，再**回到 HEAD `87ea7a3` 的代码与测试逐条核实断言**，不采信文档自述。
> 与第二轮不同：**这一次设计节点自己把 §16 写进了 `spec.md`**（可用 `grep -n "^## 16\." spec.md` 核对），所以本节点不必补位，评审的对象就是 §16 本身。
> 结果：共 **14 条**意见——**0 条 P0、1 条 P1、7 条 P2、6 条 P3**。**P1 与全部 P2 均已在正文就地修订并标注 `RX-n`**，P3 中涉及文档准确性的也已就地改，**没有遗留的未解决 P0 / P1**。仅修改了 `spec.md`，未碰源码、未提交（按本节点约束）。
> 设计节点标出的三条 P1（RT-1 / RT-2 / RT-3）与 RT-4 … RT-9 的代码事实，**读码后全部成立**；RT-10（走查所见的窄屏挤压）、RT-11（计费路径缺交叉积测试）、RT-12（Studio 无接入说明）属走查 / 覆盖面的观察——本评审核对了它们引用的文件与符号（RT-12 已确认 Studio 里没有任何示例代码；RT-10 的机制与原稿描述有出入，见 RX-11），**没有重做走查**。本轮的问题不在「它找到的缺陷对不对」，而在「它给出的修法与既有调用方、既有状态机的交界处」。

### 〇、本轮的输入事实（逐条核实过）

| 项 | 事实 | 出处 |
|---|---|---|
| §16 是否落盘 | **是**。§16 在 `spec.md` 的 1966–2448 行（设计节点写成）；工作树里只有 `spec.md` 被改、`deploy/` 未跟踪，HEAD `87ea7a3` | `git status --short`、`grep -n "^## 16\."` |
| 类型检查 | `npx tsc --noEmit` **退出码 0**（本节点复跑，12 s，增量缓存命中）。unit 219 / 4646、UI 104 / 2149、integration 18 / 273、`next build`、运行时冒烟 24 / 24 沿用第二轮 Review 节点的记录，**本节点未复跑** | 本节点 |
| 数字口径 | 路由 **100**（`find src/app/api -name route.ts`）· `src/lib/media` **70** 个文件 · `request_logs` DDL 逐列数得 **28** · `capability_providers` **20** 列 · `CAPABILITY_EVENT_KINDS` **12** · `src/lib/alerts` **6** 个文件——与 §16.0 / §16.3 全部一致；`attempt.test.ts` 741 行、`jobs.test.ts` 998 行、`ProviderEgressDialog.tsx` 300 行也与 §16 所写一致 | `find` / `wc -l` / DDL |
| 工具链 | 本机 Node 22.18（`AbortSignal.any` 可用，`package.json` 无 `engines` 字段）；`node:sqlite` 的 `withTransaction` 同步、可嵌套 | `node -v`、`db.ts:888` |

### 一、已核实、**无问题**的断言（不再复述）

| 项 | 核实结果 |
|---|---|
| RT-1 四步证据链 | `deleteUser`（`users.ts:608-628`）只删 `user_sessions` 与 `users`；`findActiveApiKeyRecord` 只判 `revoked_at`；`authorizeClientRequest` 的 `owner && owner.status !== 'active'` 对 `owner === null` 为假；`resolveKeyAccess` 悬空 owner → `basic`；`callerFromKey` 以 `user:<已删id>` 计量。**媒体面的 Key 分支经由 `authorizeClientRequest`**，所以 W3-1 的一处修复同时覆盖 LLM 与媒体 |
| RT-2 的复用接缝 | `deleteAssetNow` 在 `withShaLock` 内「软删 + 无其他引用才 `unlink`」；`cancelJob` 只做本地状态迁移；`media_assets` / `media_jobs` 的 `user_id` 无外键；`capability_quotas` 主键 `(scope_type, scope_id, capability_id)`；小时拍 `runHousekeeping` 只在 `MEDIA_JOBS≠off` 的进程里跑（R-31 ③ 成立） |
| RT-3 的范围 | `/api/admin`、`/api/me`、`/api/auth` 下导出非 `GET` 处理器的 `route.ts` 共 59 个（admin 52、me 3、auth 4）中，**admin / me 的 55 个全部都经 `withAdmin` / `withAuth` / `withMediaAdmin` / `withMediaMember`**——结构性测试「白名单为空」是可达的；不经包装器的只有 `auth/login` · `register` · `logout`（W3-2 第 3 条已单独处理）。控制台只有 `transport.ts` 一处 `fetch(`，有体时必设 `content-type: application/json`；测试夹具 `admin-harness.ts` / `test-helpers.ts` 有体时默认 JSON；取会话令牌的顺序是 Cookie 优先于 Bearer，与 `readSessionCredential` 的设计一致；`hasRequestBody` 只看 `Content-Length` / `Transfer-Encoding`（与「Next 给每个非 GET 处理器一个流」的既有教训一致） |
| RT-5 … RT-8 的前提 | `byModel` 已排除 `protocol <> 'media'`（`stats.ts:222`）、`request_logs.protocol` 为 `NOT NULL`、媒体行恒为 `'media'`；`SLOT_TAKERS.search = NO_SLOT_NEEDED`；`pipeAudio` 无总时限、不读 `request.signal`；`ark-image.ts:98` 的 `supports: () => true`，`supports(input, ctx)` 签名与 `candidates.ts` 的逐实例调用成立；Studio 的 `buildImageRequest` **不发 `model`**，所以 RT-8 的收口不伤 Studio |
| 数据层可行性 | `capability_events.kind` 是无 `CHECK` 的 `TEXT`（新增两个事件类型无需迁移）；`applyAdditiveColumnMigrations` 对不存在的表与已存在的列都幂等跳过（给 `capability_providers` 追加 `ADDITIVE` 列可行，这是它第一次落在 `request_logs` 之外，需要 L-15 式的升级用例——§16.4.3 已要求） |
| 告警常量 | `ALERT_MIN_GAP_MS` = 15 分钟、`ALERTS_PER_BEAT` = 3、`ALERT_MAX_FAILURES` = 3、重试 1 / 5 / 15 分钟、心跳 60 s、`shouldStartPatrol` 是**析取**（`POOL_ALERTS` 默认 on 即起）——与 W3-3 的表一致；`AlertWebhookEvent` 四个值、`WebhookPayload.provider` / `pool` 已是可选字段，新增可选 `capability` 无兼容问题 |

### 二、意见清单（P1 → P2 → P3）

| id | 级别 | 维度 | 位置 | 问题（含证据） | 处置（落点） |
|---|---|---|---|---|---|
| RX-1 | **P1** | 一致性 / 完整性（体验回归） | W3-5 c · RT-6 · AC-44 ② | **设计把「ingest 占 `generate` 槽」放进了「不裁」清单，却没核对它最主要的调用方——Studio 的「保存」。** 证据：`access.ts` 的 `inflight` 是**按调用方 key 的计数、不分能力**，上限 `MEDIA_MAX_INFLIGHT_PER_CALLER`（出厂 2）；`use-result-save.ts` 的注释写明 “one state per entry so several can be in flight”，`save()` 没有任何排队。改后：成员在检索结果里连点三条「保存」→ 第三条 `429 too_many_inflight`（按钮转 `failed`、红色 toast），**保存期间出图 / 配音也拿不到槽**（同一个计数）。AC-44 ② 只验服务端（满槽 → 429、额度退回、槽释放），**会绿着放行这个回归**。级别说明：按 §16.2 的口径这是「用户可见的错」（P2）；升为 P1 是因为设计与验收**共同**漏掉它、又被标为不裁——照写必然落地一个回归（与 RW-1 同型：对策要和**所有调用方**核对） | **正文**：W3-5 c 增 Studio 串行保存队列（一次一条，失败不拖住后面的）；服务端不另设独立计数，共用是有意的取舍并写进 README；RT-6 行、§16.4.2 接口表、文件表、AC-44 ②（先红后绿的 UI 用例）、新增 R-34、§16.12 第 10 条同步 |
| RX-2 | P2 | 完整性 / 稳健 | W3-1 · `listOrphanAccountIds` · AC-40 ③ | `listOrphanAccountIds` 把 `media_jobs.user_id` **不加状态过滤**地并进孤儿线索；而 `grace` 模式只取消存活任务，终态行按 `ACCOUNT_REFERENCES` 留给既有的 30 天保留期（`pruneOldJobs`）。于是回收过的账号会因残留的终态任务行**每小时被再选中一次、最长 30 天**；`ORDER BY` 未定、`LIMIT 20`，这批「已处理完」的账号会反复占满名额，排在后面的真孤儿被饿死（例：一次清理 25 个测试账号）。AC-40 ③ 的「第二次运行是空操作」按字面能过（计数为 0），意图却落空 | **正文**：只数存活资产 / 存活任务 / 用户配额行，固定排序；AC-40 ③ 加「已回收账号不再被列出」与「孤儿数 > 批量时分批不饿死」 |
| RX-3 | P2 | 稳健（运营噪声） | W3-3 第 2 条 | 池等级的 `usable` 取 `healthy`——它**排除一切冷却中的 Key，含 `rate_limited`**。六个预设出厂都是**单 Key 池**，Unsplash 演示档每小时仅 50 次：一旦限流 → `enabled=1, usable=0` → `depleted` 通知，冷却过后又 `recovered`（受 15 分钟抑制，约每次限流两条）。`rate_limited` 会自愈（`failed` 集合与 `repository.ts` 的注释都特意把它排除在「坏」之外）；把它算进「不可用」只会教运维忽略 webhook，反而漏掉真正的 `invalid` / `exhausted`。LLM 面同样的语义没出问题，是因为 LLM 池通常多 Key | **正文**：媒体池 `usable = serviceable − downCooling − awaitingRecheck`（即「非持久坏」，冷却中的 `rate_limited` 仍算可用），注释写明与 LLM 的差异及理由；AC-42 ① 加两条单 Key 用例；§16.12 第 11 条 |
| RX-4 | P2 | 一致性 / 可行性 | W3-3 第 1 / 4 条 · L-21 · AC-42 | ① `common.ts` 的搬迁清单（`safeName` / `newEventId` / `bookDelivery` / `globalSlot` / 常量）**漏了状态机本体**：`isDue` / `retryNotDue` / `resetFailures` / `notifyLevelChange` 都写死 `UPDATE providers`，重试时钟 Map 以 provider id 为键——媒体版必然是**一份面向 `capability_providers` 的对应实现**，而不是「同一台状态机」；设计没承认这一点，`约 150 行` 的估算也偏小（约 170）。② 状态机表第 3 行写「`recovered` 仅当此前确实通知过，由 `alert_level` 非 `ok` 保证」与代码不符：未订阅 `pool.low` / `pool.depleted` 时等级是**静默**记下的（`notifyLevelChange` 的第一个分支），之后回到 `ok` 仍会发 `recovered`。③ 表里只有第一行提了 15 分钟抑制，读者会以为 `recovered` 可以绕开它（`isDue` 对一切等级变化一视同仁） | **正文**：明确「复制并互指」而非共享（不为共享去动 LLM 的既有路径，R-21 式回归面）；独立的重试时钟符号并让 `resetAlertStateForTests` 清两张；用**同一张场景表分别驱动两个评估器**的对拍用例防漂移（AC-42 ①）；更正表第 3 行并补一句通则 |
| RX-5 | P2 | 完整性 / 一致性 | W3-3 第 6 条 · §16.4.1 | 「同步点（已核实）」的清单**写错一处、漏了两处**：`view.ts` 的 `describeEvent` 只有 `(event, actorLabel)` 两参与「`user:` 前缀 → 账号名」的解析，**没有动词表，也不认系统操作者**；真正把 `system:*` 渲染成「实时流量 / 探针 / 调度器」的是 `capability-state.ts` 的 `describeActor`（硬编码三个）与 `EventList.tsx` 的 `ACTOR_KEYS`。照原清单实施，`system:alerts` 在「活动」页签里会显示成「未知」（F-3 的同型缺陷），`view.ts` 还被无谓地列入修改 | **正文**：清单按代码重列（含三处测试），`view.ts` 移出文件表，新增 `capability-state.ts` / `EventList.tsx` / `capability-copy.ts` 一行 |
| RX-6 | P2 | 稳健 | W3-1 第 3 / 5 条 · 管理员删账号路由 | 路由里 `await reclaimAccountMedia(id, { mode: 'now' })` 对账号**每一条**存活资产逐条持 `withShaLock`、`unlink`——重度成员有成千上万条时，这个 `DELETE` 请求会被拖到反向代理的超时（`withAdmin` 没有请求级超时）。「回收失败只 warn」是对的，「慢」却没人兜 | **正文**：`INLINE_RECLAIM_ASSET_LIMIT = 500`，余数记入 `ReclaimReport.deferred`，交小时拍（账号已不存在 → 被识别为孤儿，`grace` 模式）；AC-40 ⑥ |
| RX-7 | P2 | 安全 / 完整性 | W3-7 · AC-49 | 示例的请求体含**成员自己输入的提示词**（`'`、`"`、`$(…)`、反引号、换行）。设计只规定了「永不含密钥」「长串截断」，**没有规定引号怎么处理**：朴素的 `-d '…'` 拼接遇到一个撇号就断，遇到从别处粘来的文本就是命令注入——而这个面板的全部用途就是「复制到终端」。Python 还有 `true` / `false` / `null` 不是字面量的坑 | **正文**：新增规则 2b，钉定三种语言的定式（curl 用带引号分隔符的 heredoc、Python 用 `json.loads(r"""…""")`、Node 直接用 JSON 字面量）；AC-49 增引号往返用例 |
| RX-8 | P2 | 完整性 | R-26 · W3-1 · AC-39 ⑥ | R-26 正确地预告「悬空 owner 的用例会变」，却没给开发节点一份清单。读码可圈出：`enforcement.test.ts` 约 419–431 行（403 + `tier_denied` 审计行 → 401、无审计行）、`boundary.test.ts` 约 376–386 行（`decide()` 走 Key 查找，其注释 “The key still authenticates” 描述的恰是缺陷本身）、`models-filter.test.ts` 约 220–232 行（`/models` 200 → 401）；`access.test.ts` 与 `qa-hardening.test.ts` 只调 `resolveKeyAccess(created.public)`，**不变**。AC-39 ⑥ 只写了「不变」的那一半 | **正文**：R-26 列出上述清单（读码所得，以跑出的红灯为准，多出来的照样逐条列入汇报） |
| RX-9 | P3 | 一致性 | W3-1 第 3 条 · `ownership.test.ts`（AC-29） | AC-29 的静态扫描只放行 `ownership.ts` 里唯一的 `ownsRecord`，凡在 `src/lib/media/**` 里写 `row.user_id === userId` 这类比较都会变红。`orphans.ts` 按账号取行若在 TS 里过滤就会撞上它 | **正文**：写法约束——按账号取行一律在 SQL 里过滤，取消任务经 `cancelJob(<isAdmin: true 的内部调用方>)` 由 `ownsRecord` 放行 |
| RX-10 | P3 | 可测性 | AC-39 ⑤ · W3-4 | ① AC-39 ⑤ 要「注入失败」却又禁止 mock 数据库——没说怎么注入；② W3-4「只加测试、不加产品代码」与 I3（槽计数回 0）看似冲突，并发计数在 `access.ts` 里是模块私有的；③ `tests/unit/egress-stub.ts` 与 `gateway-fixtures.ts` 已存在，`harness.ts` 不该再起一份桩出网层 | **正文**：① 真实库上建 `BEFORE DELETE ON users` 触发器 `RAISE(ABORT)`；② 计数挂在 `globalThis[Symbol.for('aragon-router.media.concurrency')]`，测试可直接读，无需新增导出；③ 复用既有夹具 |
| RX-11 | P3 | 一致性（文档） | §16.4.1 · AC-44 / AC-45 · W3-6 b | 文档引用的东西与代码对不上两处：① 写的是 `tests/unit/media/logs-stats.test.ts`，该文件不存在——实际是 `tests/unit/logs-stats.test.ts`；钉着 28 列的是 `tests/unit/media/schema.test.ts` 约 101–103 行。② W3-6 b 要改 `CapabilityMatrix.tsx` 里的「响应式隐藏类」，该文件**没有**这种类：真实机制是 `narrow`（< 640 px）切卡片、否则 `<Table minWidth={900}>`，768 px 下表格横向滚动、最右两列被滚出视野 | **已修**：①三处路径；② W3-6 b 改按真实机制描述（降 `minWidth` 或抬卡片断点，仍以走查截图为判据） |
| RX-12 | P3 | 一致性（文档） | R-29 · W3-6 f · AC-48 · W3-8 · AC-51 | ① 债务编号：W3-6 f 与 AC-48 写「`D-41` 起」、R-29 写「`D-42` 起」，两处各自从相邻的号开始会撞号；② 冒烟「沿用 24 项，加四类，合计 ≥ 30」算式含糊（24 + 4 = 28） | **已修**：`D-40` / `D-41` 已占用，其余自 `D-42` 起**顺序续编**、走查与矩阵共用一个序列；冒烟改为逐项计数 ≥ 39（24 + 2 + 8 + 1 + 4） |
| RX-13 | P3 | 完整性（如实告知） | W3-3 · RT-4 · §16.12 | RT-4 把「Key 全部失效时运营者不开控制台就不知道」当作要解决的缺口，但**媒体凭证的健康只来自真实流量与手动探针 / 实测，没有定时探活**（LLM 面有 `runPatrolTick`）。告警只能在**第一次失败的真实调用**之后触发，闲置上游的 Key 早已过期也不会提醒。这是合理的边界（付费探针本身就是花钱），但文档没说 | **正文**：README 与 §16.12「已知限制」如实写明；登记 `D-41`（重启条件见 §16.6） |
| RX-14 | P3 | 一致性 | W3-2 第 2 / 3 条 | ① 「`authorizeMediaCaller` 的 Cookie 分支改为调用同一函数，**行为不变**」不精确：媒体面的守卫此前不看令牌来源，`Bearer <会话令牌>` 也被拦，改后只管 Cookie 来源（与 admin / me 一致，不是缺口，但是可观察的差异）；② `logout` 对访客原本答 `200`（文档化的幂等契约），W3-2 的 401 是对它的有意例外，需要写明边界 | **正文**：措辞更正，AC-41 加一行钉住 ①，②写明「只落在带会话 Cookie 且 `Sec-Fetch-Site` 不可信」并加三条用例 |

### 三、四个维度的总体判断

- **可行性：通过。** 三条 P1 的修法都落在已存在的接缝上：`deleteUser` 是同步函数、`withTransaction` 可嵌套；`withAdmin` / `withAuth` 是单一入口；`deleteAssetNow` / `cancelJob` / `purgeExpiredAssets` 可原样复用；`ADDITIVE_COLUMNS` 对缺表与已有列都幂等；`capability_events.kind` 无 `CHECK`。W3-3 是体量最大的新代码（媒体版状态机约 170 行 + 同步点），但镜像的是已被验证过的状态机，且 RX-4 把「镜像」的边界与防漂移的办法写清了。
- **完整性：本轮问题最集中的维度（RX-1 / 2 / 3 / 5 / 6 / 7）。** 与前两轮同构——**正常路径写得透，新规则与既有调用方的交界处没写**：Studio 的多选保存（RX-1）、孤儿扫描与终态任务行（RX-2）、单 Key 池与 429（RX-3）、系统操作者的渲染落点（RX-5）、提示词进入终端的引号（RX-7）。
- **一致性：** RT-3 的结论经读码确认（admin / me 的 55 个非 `GET` 路由文件全部经包装器）；L-19 … L-23 与附录 A 口径一致。需要改的是措辞：W3-3 的「同一台状态机」应是「镜像 + 对拍」（RX-4），W3-2 的「行为不变」应是「有意的、可观察的差异」（RX-14）。
- **体量：偏大但可控，我同意设计节点的裁剪顺序与「不裁」清单。** 9 个工作包、13 条验收，且设计自己说明了为什么不做 `asr` / `voice_clone` / `custom-http` / 幂等键 / 价格——这个取舍是对的：最后一轮不该去碰计费核心。本轮评审把 RX-1 并进 W3-5 c（本就不裁），**没有新增工作包、路由、表、环境变量、错误码或依赖**。

---

## 评审记录（Review Notes · v2 → v3 · Iteration 2/3）

> 评审人：方案评审节点（Iteration 2/3）。方法同第一轮：逐节读完全文（1874 行），再**回到代码与 `M:/takoAI/Ecliptrix` 逐条核实断言**，不采信文档自述。
> 本轮与第一轮最大的不同：**被评审的设计已经被实现了一遍**（一期代码在工作树里），所以评审的对象不只是「方案写得对不对」，
> 还有「方案与已落地的代码是否还对得上」「落地后暴露的设计级缺口有没有被正视」。
> 结果：共 **14 条**意见——**0 条 P0、6 条 P1、7 条 P2、1 条 P3**。**6 条 P1 均已在正文就地修订并标注 `RW-n`**（P2 中可就地修的也已修），
> 没有遗留的未解决 P0 / P1。仅修改了 `spec.md`，未碰源码、未提交（按本节点约束）。

### 〇、本轮的输入事实（逐条核实过）

| 项 | 事实 | 出处 |
|---|---|---|
| 第二轮设计是否存在 | **不存在**。黑板 `plan / current` 把交付物写成「spec.md v3 增补：对未入库一期产物的缺口审计 + 第二轮范围」，但 `spec.md` 的修改时间是 2026-11-17 03:47（早于 Iteration 2 开始的 03:51），文末没有任何 v3 / §15 内容；03:51 之后工作树里除 `.agentmesh/` 外**没有任何文件被改动** | `ls --time-style=full-iso`、`find -newermt`（→ RW-6） |
| 一期代码是否入库 | **没有**。HEAD 仍是 `1938e9d`，`git status` 89 条记录；`src/lib/media/**` 70 个文件、32 个媒体 `route.ts`、两个控制台页面、`tests/unit/media/**` 等全部是未跟踪 / 未提交 | `git status --short`（→ RW-5） |
| 类型检查 | `npx tsc --noEmit` **退出码 0**（本节点复跑）。unit 4549 / UI 2094 / integration 122 与 `next build` 沿用 Iteration 1 的记录，**本节点未复跑** | 本节点 |
| 数字口径 | 路由 **99**（11 + 19 + 2）、表 22 + 10 = **32**、`MEDIA_*` 环境变量 **17**，三者与 §8.12 / 附录 C 一致；`src/lib/media` 实有 70 个文件（§6.1 写 58，差额由 IM-8 登记） | `find` / `grep -c` |

### 一、已核实、**无问题**的断言（不再复述）

| 项 | 核实结果 |
|---|---|
| 上游契约再抽查（第一轮没抽的角度） | **Seedream**：`buildImageBody` 恰为六字段、`n:1`、`image` 单数；默认模型与六个尺寸、`watermark` 默认 `true` 与 `ark_image_service.py:56` / `ark_image_models.py:15-21` 逐字一致。**Seedance**：`buildVideoCreateBody` 与 `ark_video_payload.py:build_payload` 的 `ratio:'adaptive'` 规则、`generate_audio:false` 仅 `seedance_2*`、`camera_fixed` 仅真且支持、首尾帧 / 参考图角色归一、`description` 带图视为 `keyframe`——逐条一致。**TTS V3**：请求体、三个头、`speech_rate` clamp、帧码 `{0, 20000000}` 与字符串码转 int，与 `tts_service.py` 一致 |
| 调用方认证（L-1 / L-8） | `authorizeMediaCaller`（`api-helpers.ts`）：Key 优先、无效 Key 即 401（即使带了有效 Cookie）、owner 非 active 与未知 Key 同一个 401、`isAdmin` 只来自 owner 的 `role`。与 §5.2 一致 |
| SSRF 第五类（RV-1） | `gateway/ingest.ts:125` 的 `readDownloadLocation` 与 `adapters/url-rules.ts:184` 的同源 + 路径校验入口存在，预设 `downloadLocationPath` 只有 Unsplash 声明（`presets.ts:154`）。与 §5.8.1 ⑤ 一致 |
| 路由约定（RV-28） | 32 个媒体 `route.ts` 全部声明 `dynamic = 'force-dynamic'` |
| 底座已就绪的接缝 | `listCapabilityEvents` 已支持 `capabilityId` 过滤，`idx_capability_events_capability` 索引在 §8.7 就位——RW-4 只缺一个路由，不缺数据层 |

### 二、意见清单（P1 → P2 → P3）

| id | 级别 | 维度 | 位置 | 问题（含证据） | 处置（落点） |
|---|---|---|---|---|---|
| RW-1 | **P1** | 一致性 / 安全 | §5.2 · RV-25 · AC-22 · R-19 | **RV-25 的规则放行了它声称要挡的那一类请求。** 该条的威胁是「`SameSite=Lax` 挡不住兄弟子域页面」，对策是拒绝 `Sec-Fetch-Site: cross-site`、放行 `same-site`。但 `SameSite` 与 `Sec-Fetch-Site` 的「site」是**同一个概念**（可注册域）：兄弟子域发出的请求恰好就是 `same-site`——Lax Cookie 会随它发出，守卫放行；而真正 `cross-site` 的请求本来就被 `Lax` 拦在 Cookie 之外，该判断近乎冗余。代码 `api-helpers.ts:625` 照设计只判 `=== 'cross-site'`。叠加 `parseJsonBody`（`api-helpers.ts:261`）**不校验 `Content-Type`**：`text/plain` 的跨源 POST 属 CORS「简单请求」，无需预检即可到达处理器——付费生成、删除资产可被兄弟子域页面触发（读不到响应，但额度与费用已被消耗） | §5.2 该段**改写**：只靠 Cookie 的非 `GET`/`HEAD` 请求，`Sec-Fetch-Site` 仅 `same-origin` / `none` / 缺省放行，`same-site` 与 `cross-site` 同一个 401；再要求这类请求带 JSON 体时 `Content-Type` 必须是 `application/json`（深度防御，覆盖不发 `Sec-Fetch-Site` 的旧浏览器）；带 Key 的调用不受影响。AC-22 / R-19 同步；落地见 §15 W2-1 |
| RW-2 | **P1** | 稳健 / 计费 | §5.9 · R-1 · R-20 · AC-24 · 附录 D-20 | **文档的头号稳健承诺（付费 POST「已发出、没回应」绝不重发，R-1）在经机场节点的路径上不成立，而 AC-24 只测了直连路径。** 证据链：`egress/dialer/request.ts:144-147` 把请求体**写完之后**的任何错误（`ECONNRESET`、`socket hang up`、`egress request timed out` 的空闲超时）一律包成 `EgressError`；`egress/attempts.ts:53-58` 对任何 `EgressError` 换下一个节点**重发同一个请求**；就算所有节点都失败，`gateway/attempt.ts:433` 还把 `EgressError` 归到 `next: 'provider'`——**换另一个上游实例再发一次**，完全不看 `idempotent`。机场节点恰恰是最容易「发完被掐断」的一环，Unsplash / Pexels / Freesound 还要求绑机场，付费能力一旦也绑了机场（或日后加海外生成上游）就会重复扣费。D-20 把它登记成「回归面大」的延后项，但它推翻的是整个设计的核心不变量，不能当债务留着 | §5.9 新增「出网层的『已发出』」一节与分类表两行：出网错误带 `requestSent`（请求体已交给操作系统发送之后才失败），**不幂等**的付费调用遇到它 → `submission_unknown`，**既不换节点也不换上游**；`sendThroughPlan` 加**默认保持现状**的 `retryAfterSend` 选项（LLM 面一个字节不变）。R-1 / R-20 / AC-24 同步，新增 AC-32；落地见 §15 W2-2 |
| RW-3 | **P1** | 完整性 / 容量 | §5.8.2 · §5.8.4 · 附录 D-19 | **「删除」释放了额度却没有释放磁盘。** `sumUserBytes` 只算 `deleted_at IS NULL`（成员删完立刻腾出额度），而文件要等 `MEDIA_PURGE_GRACE_DAYS`（7 天）才 `unlink`；`ingest → 删除 → ingest` 的循环只受检索日额度（出厂 200 次 / 日）约束，单次入库上限 256 MiB，一个成员 7 天内可堆出远超 `MEDIA_USER_STORAGE_MB` 的磁盘占用，R-4 的「每用户累计上限」被绕过。更要紧的是，这个宽限期**没有任何产品价值**：全仓库（`src` 的 media / 路由 / 控制台）找不到任何「恢复」入口，「误删找回」只有手改数据库一种办法 | §5.8.2 规则 3 改写：**成员 / 管理员的显式删除**在 `withShaLock` 内、同事务判断该 sha 无其他行（任何状态）引用时**立即 `unlink`**；宽限期只保留给「保留期到期」的软删（无用户驱动的循环）。§5.8 的 `DELETE` 行同步；新增 AC-33；落地见 §15 W2-3 |
| RW-4 | **P1** | 完整性 / 一致性 | §9.2 ⑥ · §5.11 · 附录 IM-15 | **「活动」页签承诺的内容有一半不可达。** §9.2 ⑥ 与 §5.11 说它列「健康变化 / 凭证增删 / 测试 / 开关 / 档位 / 配额」；但开关 / 档位 / 配额事件的 `provider_id` 为 `''`（`catalog.ts:106 / 141 / 218`、`quota.ts:280`），唯一的读取端点是**按上游**的 `/capability-providers/{id}/events`，永远读不到它们。再看控制台：`use-event-feed.ts` 在「全部」视图里对**每个现存上游**各发一次请求再在浏览器里合并，只显示最新 100 条、不分页；**已删除上游的历史**（§8.7 明说「故意不建外键，事件作为排障证据保留」）在上游列表里已不存在，**同样读不到**。结果：「谁把图片能力关了」「谁改了某人额度」这类最基本的审计问题，管理台答不出来；§8.7 的证据保留设计也形同虚设。IM-15 因「不改 99」而未实现，这是用一个数字换掉了一个产品承诺 | 新增只读路由 `GET /api/admin/capabilities/{id}/events`（返回该能力的**全部**事件：能力级 + 各上游级，含已删除上游；`providerId` / `kind` / `cursor` / `limit` 过滤；`withMediaAdmin`；未知能力 404）。路由总数 **99 → 100**，口径与全部被钉死的数字见 §15.2；§6.3 / §7.3 / §9.2 ⑥ 加 `RW-4` 标注；新增 AC-34；落地见 §15 W2-4 |
| RW-5 | **P1** | 完整性（上线 / 过程） | 状态行 · §12 · R-17 | **一期产物只存在于一个未提交的工作树里。** 70 个库文件、32 个路由、两个控制台页面、数千个用例，全部是未跟踪 / 未提交；本文自己的来历就是一次**硬回退**把上一轮三个提交弄成了 reflog 孤儿——硬回退对**未提交的**工作树更狠，reflog 也救不回来。R-17 只要求备份 `docs/plans/**`，没覆盖代码；Iteration 1 的最后一个节点没有留下提交 | §15 **W2-0（先于一切其它工作包）**：五道门全绿后做检查点提交（按职责拆至多 3 个 `feat:` 提交、`git add <具体路径>`、不含 `deploy/` / `.agentmesh/` / `data/` / 构建产物）；本节点不得提交时，改为开工前整体备份工作树（含未跟踪文件）到 scratchpad 并在汇报里写明。列为评审结论的**第 1 条件** |
| RW-6 | **P1** | 完整性（过程） | 状态行 · §15 | **第二轮的设计不存在**（见〇）：下游「代码开发」没有任何可照着落码的范围、验收与数字口径，只能自己猜「第二轮做什么」。这不是文字问题，是整条流水线的输入缺失 | 评审节点代为补写 **§15**：每一项都可追溯到本轮**已核实**的缺口（RW-1 … RW-13 与附录登记的 D-19 … D-24），写明文件、验收（AC-31 … AC-38）与「可裁」顺序；并**明确这是评审节点补位**，以便设计节点日后若补写增补时能对账 |
| RW-7 | P2 | 体验 | §3.2 · §9.3 · `media.quota.resets` | 配额窗口是 UTC 自然日，界面只写「UTC 零点重置」（`zh-CN/media.ts:32 / 39 / 40 / 346`）。**中文首帧**的产品里，这个文案对多数成员等于「早上 8 点」却没人会换算；接口早已返回 `resetsAt`（§7.2），界面却不用它 | §15 W2-6：界面按成员**本地时区**显示「今日额度将于 08:00 重置」，`UTC 零点` 退为悬停说明；AC-35 |
| RW-8 | P2 | 运维 | §5.14 · §11 | 既有 LLM 面有池健康告警（`alerts/evaluator.ts` + webhook：池 `low` / `depleted` 时通知运维），**媒体面没有任何主动通知**——Seedream 欠费、Key 全部失效（`down`）时，管理员只有打开 `/console/capabilities` 才知道，与「稳健、可靠」的运营预期有落差。但它要动 webhook 契约与告警状态存储，体量不小 | **不在第二轮实施**，登记为 **D-25**（形状见 §15.5）：建议第三轮，复用 `settings` KV 存「已通知等级」、沿用 `ALERT_MIN_GAP_MS` 抑制抖动 |
| RW-9 | P2 | 完整性 | §5.7.A · `gateway/references.ts` | Ecliptrix 在**付费提交前**校验参考图（`ark_video_payload._image_data`：单边 300–6000 px、宽高比 0.4–2.5、≤ 36 MP、< 30 MB），本设计只限 8 MiB 体积。对**本站资产引用**（RV-10）我们在库里已有嗅探出的宽高，却没有用——不合规的图要到上游 400 才知道，且文案是上游措辞的摘要 | §15 W2-8（**可裁**）：本站资产引用在转 `data:` 之前按同一组阈值预检，违规 → 400 `invalid_request`（字段名 + 人话）；外部 URL 无法预知尺寸，仍交给上游；AC-37 |
| RW-10 | P2 | 可观测 | 附录 D-22 | D-22 的重启条件是「下载 > 1 分钟成为常态」，但**没有任何东西度量它**——不可观测的触发条件永远不会触发 | §15 W2-9（**可裁**）：调度器一拍超过 60 s 时 `console.warn` 一行（耗时 + 任务数），不改调度模型；AC-38 |
| RW-11 | P2 | 体验 | 附录 D-23 | D-23 被归为「纯交互打磨」，但其中两条是用户**看得见**的错：检索结果无序号守卫（`use-search-run.ts:99-124` 只比较 `kindRef`、`searchMedia` 不传 `signal`——快速改词时旧响应会覆盖新响应，已读码核实）、管理端 feed 的「加载更多」无代际守卫且失败无提示（引自 D-23） | §15 W2-7：只收这两条与「确认框点名目标 + `busy`」；其余 D-23 留作债务；AC-36 |
| RW-12 | P2 | 一致性（文档） | 状态行 · §14.2.6 · 阅读规则 | 状态行仍写「待实施」；§14.2.6 的「§1–§14 冻结一字不改」与「评审就地修订」冲突，会让修订者无所适从；正文与 IM 条目谁优先没有写 | **已修**：状态行、阅读规则（IM 优先于正文、`RW-n` 即「文档先于代码」）、§14.2.6 的例外条款；顺手修了 §6.1 `providers/crud.ts` 与 §7.3 `…/test` 两行表格里未转义的竖线（渲染时多出一列） |
| RW-13 | P2 | 完整性（质量） | §10.3 · 目标「顶级设计」 | 「美观、优雅、顶级设计」是用户的硬性要求，但迄今的 UI 验证只有「无页面错误、320 / 1360 px 无横向溢出」，**没有任何人看过截图**：对比度、密度、空态、暗色主题、中英文换行、窄屏卡片折叠，没有一项被实际检查过 | §15 W2-5（**必做**）：两个页面 × 3 个宽度（1360 / 768 / 360）× 2 个主题 × 2 种语言，真浏览器截图逐张走查；缺陷就地修或登记 |
| RW-14 | P3 | 评估后维持 | 附录 D-21 · D-24 | D-21（TTS 流式不窥探首帧）：流式不是 Studio 的默认路径，影响面是「已失效 Key 被误记 ok」的窗口，探针与下一次非流式调用会纠正；D-24（`tabpanel` 的 ARIA 关联、日志表一列硬编码英文）：无数据风险 | **维持延后**，重启条件不变；不进第二轮 |

### 三、四个维度的总体判断

- **可行性：通过。** 所有 P1 的修法都落在已存在的接缝上：RW-1 是 `api-helpers.ts` 里一个函数；RW-2 的开关是 `sendThroughPlan` 已有的入参风格；RW-3 复用 `withShaLock`；RW-4 的数据层与索引都已就位，只缺一个路由。没有需要新表、新环境变量、新依赖的项。
- **完整性：本轮问题最集中的维度（RW-2 / 3 / 4 / 5 / 6）。** 与第一轮同构——正常路径写得透，**边与交界处**没写：这一次是「出网层与媒体层交界处的『已发出』语义」「删除与配额的交界处」「写入端有而读取端无的事件」。
- **一致性：** RW-1 是本轮唯一的**安全**问题，且来源是第一轮评审自己的修订（RV-25）——说明「对策要和威胁用同一个坐标系核对」。其余是文档状态与代码现状的漂移（RW-12）。
- **体量：合适，且第二轮应当「收口而不是扩张」。** 一期六个能力已闭环，第二轮**不加能力、不加表、不加环境变量**（§15.1）；`asr` / `voice_clone` / `custom-http` 仍留在 §14。把力气花在「已经做出来的东西够不够稳、够不够美」上，比再铺一个能力更接近「顶级产品」。

---

## 评审记录（Review Notes · v1 → v2 · 第一轮，原样保留）

> 评审人：方案评审节点（Iteration 1/3）。方法：**逐节**对照四个维度——可行性（现有栈能否落地）、完整性（边界 / 错误路径 / 上线）、一致性（与 `CLAUDE.md` 与代码现状）、
> 体量（是否过度或不足）——并**回到仓库与 `M:/takoAI/Ecliptrix` 逐条核实 v1 的断言**，不采信文档自述。
> 结果：共 **30 条**意见，**1 条 P0、14 条 P1、15 条 P2**。**P0 / P1 已全部在正文修订并标注 `RV-n`**，P2 中可就地修的也已修；
> 没有遗留的未解决 P0 / P1。本文**未入库**（`git status` 为 `?? docs/plans/ai-media-capabilities/`），v1 全文仅在评审节点的 scratchpad 留了一份对照副本
> （`spec.v1.backup.md`，临时目录，**不是交付物**），所以每条修订都在正文用 `RV-n` 标出，便于对照。

### 一、已核实、**无问题**的断言（评审时逐条对照代码，不再复述）

| 项 | 核实结果 |
|---|---|
| 体量数字 | 路由 **67**（`find` 实数，`toolchain.test.ts:271` 钉死）、表 **22**（`db.ts` 的 `CREATE TABLE` 22 条）、`NAV_ITEMS` **10**（`tier-nav.test.ts:128` 钉死）——与 §8.12 的「现值」一致；新增 10 表 / 32 路由 / 99 总数的算术自洽（逐项数过 §6.3 的清单）。**唯一不符：`request_logs` 列数（RV-16）** |
| §5.3 复用清单 | §5.3 / §5.2 / §6.2 点名的 **50 余个既有符号**（`orderCredentials` / `CredentialStub` / `cooldownFor` / `noteAttempt` / `isBlockedAddress` / `sendThroughPlan` / `upstreamFetch` / `resolveKeyAccess` / `scrubKeyShaped` / `seal` / `withTransaction` …）**逐个 grep 确认存在且已导出**，无一缺失；`orderCredentials` 是纯函数（入参 `{stubs, strategy, cursor, now, load}`），可被媒体池直接复用 |
| 文件路径 | §6.2 / §6.5 点名的既有文件（`node-builtins.ts`、`api-error-copy.ts`、`use-dialog-behavior.ts`、`ProviderEgressDialog.tsx`、`rotate-encryption-key.mjs`、各测试文件）**全部存在** |
| 日志表 | `request_logs.protocol` 是 `TEXT NOT NULL` **无 CHECK**，`'media'` 可写；`ADDITIVE_COLUMNS` / `ADDITIVE_COLUMN_INDEXES` 机制存在（后者未导出，但 `schema.ts` 由 `db.ts` 内部拼接，可行） |
| 会话与路由 | Cookie 为 `HttpOnly; SameSite=Lax`；仓库**无** `middleware` / `proxy` / CORS 拦截 `/api/v1/**`，Cookie 路径可行；既有 67 个路由**全部**带 `runtime='nodejs'` + `dynamic='force-dynamic'` |
| 出网 | `resolveEgressPlan(providerId, now)` 的首参改 `string \| {kind,id}` 向后兼容（20 处调用点不动）；`ProviderEgressDialog` 已有 `provider` 与 `putProviderEgress`，抽成注入回调可行 |
| 运行时 | Node 22.18（`AbortSignal.any` 可用）、Next 15.5、`node:sqlite` 单例；`instrumentation.ts` 现为「正向 `if` + 动态 import」，与 §5.7.B 的启动方式一致 |
| Ecliptrix 契约抽查 | Seedream 六字段与 `image` 单数；Seedance `duration` 4–12、`ratio:'adaptive'`、`generate_audio:false`；TTS V3 端点 / 三个头 / 成功帧 `{0, 20000000}`；Unsplash `Client-ID` + 403 限流；Pexels `1280×720 → 640×360`；Freesound `fields` 投影与 `sort`；探针七值枚举——**均与 §4 一致**。**唯一不一致：RV-9** |

### 二、意见清单（P0 → P1 → P2）

| id | 级别 | 维度 | 位置 | 问题（含证据） | 处置（落点） |
|---|---|---|---|---|---|
| RV-1 | **P0** | 一致性 / 安全 | §5.8.1 · §5.8.3 | `ingest.downloadLocation` 是**客户端给的 URL**，而 v1 要求网关「带该上游的 Key」去 `GET` 它。成员传 `https://attacker.example/…`，网关就把管理员的 Unsplash `Client-ID <key>` 发给攻击者——**凭证外泄**，v1 的「四类 URL」清单里没有它 | §5.8.1 升为**五类**，新增 ⑤：带凭证的请求**只能发往 `base_url` 同源**、路径匹配预设的 `downloadLocationPath`、不跟随重定向，违规整请求 400；预设加 `downloadLocationPath?`；AC-23 金丝雀断言「0 请求、0 个 Authorization」；R-5 / L-5 同步 |
| RV-2 | P1 | 一致性 / 稳健 | §3.2 | `down`（全部持久坏）在 §5.4 第 3 步整体拒绝。既有 `orderCredentials` 有「观察档」：冷却结束的 `invalid` / `exhausted` Key 仍会被真实流量试一次、成功即自愈。v1 让流量永远碰不到它们，**欠费充值后仍永久 503**，只能靠管理员手点测试 | `down` 必须带「仍在冷却」；冷却一过降为 `degraded`（「等待重新验证」）并放行；§5.5 凭证计数分两个桶；AC-28 覆盖冷却边界 |
| RV-3 | P1 | 可行性 / 稳健 | §5.1 铁律 3 · §5.9 | v1 把 `timeoutMs: provider.timeout_ms` 当作超时手段，但 `upstreamFetch` 的**直连分支不设任何超时**（`egress/dispatch.ts`：`fetchImpl(url,{...init,signal})`）。上游发完响应头后挂住 → 请求无限悬挂、并发槽永不释放，调用方被 `too_many_inflight` 锁死 | 铁律 3 与 §5.9 伪代码：每次调用 `AbortSignal.any([caller, AbortSignal.timeout(timeout_ms)])`，读体也在其内；自家超时按「不确定送达」归类；AC-13 加「发完头不发体」用例；R-20 |
| RV-4 | P1 | 完整性 / 稳健 | §5.9 分类表 | 5xx 一律 `retry: provider`。付费 POST 的 **502 / 504 是网关层报错**，不证明上游没开工——换上游重试会**重复扣费**，恰好违反 v1 自己的 R-1 | 表拆行：500 / 503 或幂等请求 → 重试；不幂等付费 POST 的 502 / 504 → `submission_unknown`、不重试；AC-24 的 spy 用例覆盖；R-20 |
| RV-5 | P1 | 完整性 | §5.7.B · AC-7 | 任务状态机三个洞：① 认领 `UPDATE` 只写了 `WHERE`、没写 `SET next_poll_at`，而条件恰是 `next_poll_at <= now`——第二个 tick 同样命中，「单赢家」是假的；② 表里没有「**轮询自身失败**」（网络 / 5xx / 429 / 401 / 404）的行，实现者只能猜；③ 「下载完成 → succeeded」与「取消」都是对非终态行的写，没规定谁赢，**迟到的完成会覆盖取消** | 认领带**租约**（`SET next_poll_at = lease`，下载阶段续 10 分钟，崩溃自愈）；表增 3 行（瞬时失败保持原状直至期限 / 401·403 换凭证 / 404 全池 → `expired`）；完成写为**条件写**且在事务里与资产行同成同败，`changes=0` 回滚并清孤儿文件；轮询优先用提交时凭证（含已停用者）；AC-7 重写 |
| RV-6 | P1 | 完整性 | §5.4 第 4 步 | `media_jobs` 行要等**上游创建请求返回后**才写，窗口长达 `timeout_ms`。同一调用方并发提交 N 条会**全部**读到「0 条活跃」而一起放行，`MEDIA_MAX_LIVE_JOBS_PER_CALLER` 形同虚设 | 判定值 = DB 活跃数 + 进程内「提交中」计数（`try/finally`）；系统级 Key 按 `api_key_id` 归属；AC-5 加并发提交用例 |
| RV-7 | P1 | 完整性 | §5.4 配额 · §7.3 · §8.10 | `capability_quotas` 一张表兼做「覆盖」与「日计数」：① 「恢复继承」若 `DELETE` 行，会把当天 `used_today` 一并清零——**设覆盖再恢复 = 免费重置额度**；② 覆盖列表不过滤则被所有日计数行淹没；③ §8.10 又写「不清理」 | 「恢复继承」= `daily_limit` 置 NULL；列表只列 `IS NOT NULL`；`PUT` 的 upsert 不碰计数；§8.10 改为只清「无覆盖且窗口已过」的行；AC-6 |
| RV-8 | P1 | 一致性 | §5.12 · §6.2 | `deleteAirport`（`egress/airports/crud.ts`）对 LLM 版两张表**显式**清理，注释写明「`PRAGMA foreign_keys` 在部分构建上是尽力而为」。v1 的能力面出网表只靠 `ON DELETE`，且 §6.2 没有这个文件——删机场会留下悬空的 `pinned_node_id` / 绑定行 | §6.2 新增该文件一行（同事务显式清理能力面两表）；WP-5 与 AC-13 纳入 |
| RV-9 | P1 | 一致性 | §4.1 · 附录 B | v1 声称「Ecliptrix 的 `count` 是**循环调用 n 次单图请求**」。核对 `ark_image_service.py`：legacy 路径把 `count` **直接作为 `n` 一次发出**并遍历 `data[]`，只有九宫格主路径恒 `n:1`。文档对参考实现的陈述与事实相反，而 §4 开篇承诺「不凭记忆」 | 如实改写为**有意偏离**（不依赖未经核实的 `n>1`、换取部分成功）；附录 B 同步；设计本身（`n:1` × count 次）不变 |
| RV-10 | P1 | 完整性 | §5.7.A / B · §9.3 | 参考图 / 帧图只接受外部 URL 或 `data:`。而资产 URL 是需要鉴权的**相对路径**，ARK 取不到——「用刚生成的图做首帧」（Seedance 最主要的用法）无解，成员得下载再重新上传，还撞 8 MiB 体上限 | 同一批入参接受**本站资产引用**（`/api/v1/media/assets/{id}`），网关做所有权校验后转 `data:` URI（零触网、不新增字段）；新增 `gateway/references.ts`；Studio 加「用作参考图 / 首帧」；AC-29 |
| RV-11 | P1 | 完整性 | §5.8 · R-4 | 磁盘只受「保留期 + 单文件 256 MiB」约束，**没有每用户累计上限**。`ingest` 走检索配额（200 次 / 日），Pexels 单文件常数十 MB，一个成员一天可入库数 GB、30 天线性堆积——配额管的是次数不是字节 | 新增 §5.8.4 与 `MEDIA_USER_STORAGE_MB`（默认 2048，admin 免，`0` 不限）、错误码 `storage_quota_exceeded`（413）；下载前预判 + 落盘后复判；管理台显示占用 Top 10；变量 +1（17）、错误码 +1（28）、AC-30、R-4 |
| RV-12 | P1 | 一致性 / 安全 | §5.8.3 | `ingest.attribution` 被「原样保存」，随后在管理台与 Studio 渲染；`url: "javascript:…"` 是投向管理员的存储型 XSS 载体（不能把安全押在 React 的最后一道拦截上） | 白名单化：`source` 由预设推出、`text` ≤ 200、`url` 仅 `http(s)` ≤ 512，其余丢弃，违规 400；渲染端再做协议白名单；AC-30 / AC-28 |
| RV-13 | P1 | 一致性 / 安全 | §2.2 · §5.2 · §5.8 | ① v1 写「无主资产 = 系统资产，**登录者均可读**」——系统级 Key 的产物对任何成员可读，只靠 id 难猜；而 id 的熵没有被规定；② 任务与资产的所有权判定散在各处，系统级 Key **无法查询自己提交的任务**（`user_id` 为空）；③ 管理员实测产物的归属未定 | 新增 `ownsRecord`（资产 / 任务共用，唯一实现，`ownership.ts`）：无主记录只对**产生它的 Key** 与 admin 可见；实测产物归该管理员；id 一律 `randomUUID()`；§2.2 / §5.8 / AC-10 / AC-12 / AC-29 同步 |
| RV-14 | P1 | 完整性 | §5.10 | 探针 / 实测走「完整编排路径」，v1 没说它们是否受 `enabled` / 就绪度 / 档位闸门约束。若受约束，管理员无法走自然的「**先建（不启用）→ 贴 Key → 测试 → 通过再启用**」，也无法在能力总开关关着时配通后端 | 明确**绕过 §5.4 全部闸门**并可作用于未启用的能力 / 上游 / 凭证（仍须 `withAdmin`、`confirmBilled`、节流、出网计划、写日志）；不占并发槽、不预占配额；AC-27 |
| RV-15 | P1 | 完整性（上线） | §12 | 工作树的 `deploy/ha/`（**未入库**）描述了生产的主备拓扑：只同步 `aragon.db` 快照，备机用 `standby.env` 关掉后台循环。媒体面撞上两处：① 备机运行调度器会重复轮询 / 下载；② **快照不含资产文件**，切换后历史产物全部读取失败 | §12 新增「主备部署的影响」：`MEDIA_JOBS=off` 进 `standby.env` 并随 promote 翻转；资产目录 `rsync --ignore-existing`（推荐）或在 README 声明不在 RPO 内；应用侧「行在文件缺失 → 404、不 500」（AC-10）；R-18。不进 §6.2 强制清单（不依赖未入库目录） |
| RV-16 | P2 | 一致性 | §8 · §8.12 | `request_logs` 现有 **23** 列（实际用 `CREATE TABLE` 建表验证），v1 写 20 → 25（照抄了 `.claude-index` 头部的错误数字） | 改为 23 → 28；§8.12 注明索引需更正 |
| RV-17 | P2 | 一致性 | 文首 | 来历段写「33 个新路由」，全文其余处与 §6.3 清单均为 32（11 + 19 + 2） | 改为 32 |
| RV-18 | P2 | 一致性 | §5.6 | 「9 → 6 个预设」是上一版残留的笔误 | 改为「6 个预设 ↔ 6 个适配器一一对应」 |
| RV-19 | P2 | 完整性 | AC-17 | Studio 任务卡要按 6 个**任务级** `error_code` 给可行动文案，但它们不在 27 个 HTTP 错误码里，AC-17 的双语覆盖漏了它们 | AC-17 把 6 个任务码纳入双语断言；§8.12 注明 |
| RV-20 | P2 | 一致性 | §5.14 | 「`/api/v1/capabilities` 不含任何 provider 信息」写得过满：检索 `nextCursor` 内含上游实例 id | 收紧措辞为「不含**可识别**的 provider 信息」，登记为已评估例外，并要求 `p` 恒为不透明 id |
| RV-21 | P2 | 完整性 | §5.8 · AC-10 | `Range` 只写了 206 的正常路径，未规定越界 / 多区间 / 非法头 | 单区间；越界 416 + `Content-Range: bytes */size`；多区间 / 非法头忽略回 200；断开销毁读流 |
| RV-22 | P2 | 完整性 / 安全 | §5.8.1 | `assetHostSuffixes`「命中后缀」语义含糊，实现者容易写成 `endsWith` / `includes`，`images.unsplash.com.attacker.net` 之类能过 | 钉死：IDNA 归一小写后 `host === s \|\| host.endsWith('.' + s)`；AC-23 增反例 |
| RV-23 | P2 | 一致性（`CLAUDE.md`） | §5.9 · §6.1 | `runAttempts` 伪代码是三层循环 + `switch`，直接实现会越过圈复杂度 ≤ 10 / 嵌套 ≤ 4 / 单函数 ≤ 60 行 | 固定拆成 `runAttempts` → `tryProvider` → `tryCredential`，`switch` 改查找表；§6.1 同步 |
| RV-24 | P2 | 完整性（隐私） | §5.14 · §7.3 | 管理台任务列表会回显所有成员的提示词原文；LLM 面的日志并不存提示词 | 管理侧 `params` 只带 `promptChars`；成员侧仍带 `prompt`；`describeJob(row,{forAdmin})` |
| RV-25 | P2 | 完整性（安全） | §5.2 | Cookie 路径现在能打到**付费 `POST`** 与 `DELETE`；既有仅靠 `SameSite=Lax`，挡不住同站不同源（兄弟子域）页面 | `authorizeMediaCaller` 对「仅 Cookie 的非 GET」拒绝 `Sec-Fetch-Site: cross-site`（缺省放行）；AC-22；R-19。既有 `/api/admin` / `/api/me` 不动（范围外） |
| RV-26 | P2 | 完整性 | §5.4 | 第 4 步取到并发槽，第 5 步（配额）被拒时 v1 没写释放——额度耗尽的调用方每被拒一次泄漏一个槽，两次后连额度重置后的首个请求都会 `too_many_inflight` | `authorizeCapabilityAccess` 返回 `release()`，被拒路径内部已调用；AC-5 |
| RV-27 | P2 | 体量 | §13 | 58 个库文件 + 32 路由 + 两套界面，风险在于六个能力写到一半才发现编排层有结构性问题 | 体量**不裁**（用户要求「顶级产品」，且 R-13 已有裁剪顺序）；改**顺序**：WP-8 后先用 `ai_image` + `image_search` 端到端各跑通一遍（垂直切片检查点） |
| RV-28 | P2 | 一致性 | §6.3 | 未提 32 个新路由应遵循的 `runtime` / `dynamic` 约定（既有 67 个全带） | §6.3 固定该两行；`toolchain.test.ts` 既有同类用例扩到媒体路由 |
| RV-29 | P2 | 一致性 | §6.2 · WP-14 | `.claude-index/index.md` 的数字有多处过期（`request_logs` 写 20 列、某处写「21 表」、`credentials-core/`），v1 只提了最后一项 | WP-14 重新生成索引时一并更正（已在 §8.12 与 §6.2 点名） |
| RV-30 | P2 | 一致性 | 附录 C | `MEDIA_TTS_MAX_CHARS` 默认 1024，而配额单位是 `ceil(字数/1000)`，1001–1024 字会无谓地计 2 个单位 | 默认改为 `1000` |

### 三、四个维度的总体判断

- **可行性：通过。** 所有被复用的底座符号都真实存在、签名与 v1 的用法吻合；唯一的「现有栈做不到」是 RV-3（直连无超时），已用自带 `AbortSignal` 解决，不需要改既有 `egress/dispatch.ts`。
- **完整性：本次问题最集中的维度（RV-2 / 4 / 5 / 6 / 7 / 10 / 11 / 14 / 15）。** 共同特征：正常路径写得很透，**状态机的边与多个子系统的交界处**（轮询失败、完成与取消的竞态、配额与覆盖的共表、主备切换）没写。
- **一致性：** v1 对上一轮 18 条教训的前置是实打实的，附录 A 逐条核对**均被覆盖**；新问题主要是「新增的接缝里又漏了一类 URL（RV-1）」和「数字 / 陈述与现状不符（RV-9 / 16 / 17 / 18）」。
- **体量：合适，不裁。** 一期 10 表 / 32 路由 / 6 能力是闭环最小集；对 v1 的增量克制在**两个文件、一个环境变量、一个错误码、两条验收**，其余全是对既有章节的收紧。

---

## 1. Overview（概述）

AragonRouter 今天是一个**文本大模型网关**：把 Anthropic 与 OpenAI 两种协议的请求收敛到一个自托管入口，
上游凭证 AES-256-GCM 加密入库、客户端只见 `ar-` Key，凭证池按策略轮换并带健康与冷却，
出网可绑定到机场节点池，账号分 游客 / member / admin 三种角色、按档位（basic / standard / premium）授权模型。
`providers.protocol` 被 CHECK 锁死为 `anthropic | openai`，`request_logs` 默认语义是「一次 chat completion 转发」。

参考项目 Ecliptrix 已经把另外六族 AI 能力接到了真实上游：**AI 图片生成**（火山 ARK Seedream）、
**AI 视频生成**（火山 ARK Seedance，异步任务）、**语音合成**（火山引擎 TTS V3）、**图片检索**（Unsplash）、
**视频检索**（Pexels）、**音效库**（Freesound）。它们与 LLM 平级，但调用形态（同步 / 异步 / 流式 / 分页检索）、
计费单位、失败语义、产物形态都不同，**硬塞进 `providers` 会把两个面同时弄坏**。本期的做法是引入一个与模型面
**平行**的「能力面（capability plane）」：能力目录 → 上游（preset 实例）→ 同构凭证池，加上任务表、资产库、配额、
两套控制台界面；它**复用**账号、档位、`ar-` Key、出网绑定、日志与加密这些已经成熟的底座，**不改坏**任何一处。

产品上要解决的是需求里的七句话，逐条对应到本文的落点：

| 需求原话 | 本文的回答 |
|---|---|
| 适配音频生成、视频检索、图片检索、AI 图片生成、AI 视频生成、音效库 | §2.1 六个能力，§4 六份上游契约 |
| 每一种能力支持多种上游提供商，但暂时只有 Ecliptrix 里那些 | §3.1「能力 → 上游实例 → 凭证」三级模型：一个能力下可建多个上游实例并按位置 failover；预设表（`presets.ts`）现在每能力 1 条（= Ecliptrix 那些），**加第二家 = 加一个适配器文件 + 一行预设**（§5.6 写成了配方） |
| 管理员能启用 / 关闭 | 能力级总开关 + 档位矩阵 + 上游级开关 + 凭证级开关，四层开关各有「就绪度」可视化（§3.2） |
| 管理员能为不同能力、不同提供商分别配置凭证 | 凭证池挂在**上游实例**上而不是厂商上（图片与视频用不同的 ARK Key，§4.1 / §4.2），每池独立策略、独立健康、独立出网 |
| 管理员、用户各有对应的显示与配置界面 | `/console/capabilities`（admin）与 `/console/media`（登录成员，Studio），§9 |
| 管理与配置界面要合理，要有测试功能 | 三层测试：零成本**探针**、真实调用的**实测**（Live test）、凭证级逐把测试，且每个结果都是可行动的诊断（§5.10 / §9.2） |
| 没考虑到的你来完善 | 配额与并发护栏、资产库（去重 / 软删 / 保留期 / Range）、SSRF 守卫、「出网不悄悄回落直连」、用户维度日志、「就绪度」状态机、双语界面、README 与密钥轮换覆盖——见 §5 与 §14 |

**设计原则**只有一条：**能复用的一律复用，不能复用的一律新建，绝不改坏**。对外已有的契约（`/api/v1/messages`、
`/api/v1/chat/completions`、`/api/v1/models`、`/api/admin/**` 既有端点、既有信封、既有错误码）一个字节都不变；
所有对既有文件的改动收敛成四种形态：**加可空列、加可选过滤参数、给联合类型加成员、给既有函数加带默认值的参数**。

---

## 2. Scope（范围）

### 2.1 本期（Iteration 1）纳入

| # | 能力 id | 中文名 | 形态 | 参考上游（预设 id） | 配额单位 |
|---|---|---|---|---|---|
| 1 | `ai_image` | AI 图片生成 | 同步生成 | 火山 ARK **Seedream**（`ark-seedream`） | `image`（每张 1） |
| 2 | `ai_video` | AI 视频生成 | 异步任务（提交 + 轮询） | 火山 ARK **Seedance**（`ark-seedance`） | `video`（每条 1） |
| 3 | `tts` | 语音合成 | 流式 / 落资产 | 火山引擎 **TTS V3**（`volcano-tts`） | `thousand_chars`（`ceil(字数/1000)`） |
| 4 | `image_search` | 图片检索 | 分页检索 | **Unsplash**（`unsplash`） | `search`（每次 1） |
| 5 | `video_search` | 视频检索 | 分页检索 | **Pexels**（`pexels`） | `search` |
| 6 | `audio_search` | 音效库 | 分页检索 | **Freesound**（`freesound`） | `search` |

检索类**也受配额约束**：三家免费 API 都有很硬的速率上限（Unsplash demo 应用 50 次 / 小时量级、Freesound 2000 次 / 日量级），
一个失控的客户端会把整池 Key 打进 429，所以「免费」不等于「不设限」（§5.4）。

### 2.2 明确不做（Non-goals）

- **不做协议转换**（沿用 README §13 的立场）；LLM 面一个字节不动。
- **不做客户端直连上游**：所有调用必须过网关，否则档位、配额、出网、日志全部失效。
- **不做多租户共享资产**：可见性恒为「本人 + 管理员」；无主记录（系统级 Key 产生）只有产生它的那把 Key 与管理员可见（`ownsRecord`，§5.2）。
- **不做视频合成 / 剪辑 / 时间线 / 抽帧**：属 Ecliptrix 的业务域，也要引入 ffmpeg 原生依赖。
- **不做 `custom-http`（声明式自定义上游）**：它是整个设计里唯一接受可控 URL 的预设，等于新增一个 SSRF 面，
  且响应形状无法靠猜；放 §14 的二期，形状应为「JSONPath 映射 + 保存即校验 + 干跑模拟器」。
- **不做价格表 / 计费**（只记用量，成本列留到三期，§14）。

### 2.3 三期节奏（本文只设计第一期）

| 期 | 主题 | 内容 | 本文处置 |
|---|---|---|---|
| **一期（本文）** | 闭环 | 六个能力 + 三级配置模型 + 探针 / 实测 + 配额护栏 + 资产库 + Studio + 管理台 | **完整设计，可照着落码** |
| 二期 | 扩展 | `asr`、`voice_clone`（Ecliptrix 里已有的另外两个集成）、通用上传通道、`custom-http` 预设、幂等键、账号清理 | §14 登记形状与预留接缝（凭证第二字段、`capabilities` 预留 id、上传入口） |
| 三期 | 运营 | 价格快照与成本看板、预算护栏、任务回调（webhook）、声音复刻闭环 | §14 登记 |

**预留而不预支**：一期的表、注册表、适配器接口、错误码都按「二、三期是追加」设计（§14.2 列了每一处接缝），
但一期代码里**没有**任何二期的 dead code、没有未被引用的字段、没有「先放着」的 UI。

---

## 3. 产品模型与体验原则

### 3.1 三级模型：能力 → 上游实例 → 凭证

```
能力 Capability（6 个，由代码注册表声明，管理员只能开 / 关 / 设额度 / 设档位）
 └─ 上游实例 Provider（管理员创建；= 某个「预设 preset」的一个实例）
     ├─ 预设参数 params（preset 声明的字段：TTS 的 resource_id、视频的默认模型 …）
     ├─ 出网绑定（直连 / 机场池，复用 C-EGRESS）
     └─ 凭证池 Credentials（同一上游下的多把 Key，failover / round-robin / random，各自健康与冷却）
```

- **能力是固定的、实例是可增的**：同一个能力下可以建多个上游实例（例如两个 ARK 账号、或将来 Seedream 之外的另一家出图服务），
  按 `position` 顺序做 provider 级 failover；这就是「每一种能力支持多种上游提供商」在运行期的含义。
- **凭证挂在上游实例上，不挂在厂商上**：Ecliptrix 里 `ark_image` 与 `ark_video` 是两份独立凭证表单，
  所以 `capability_providers` 必须**按能力分行**，不能按厂商合并。
- **预设（preset）= 一份声明**：端点路径、认证头形态、预设参数字段、探针配方、`verifyLevel`、默认 `base_url`、
  适配器 id。管理员「新建上游」时只选能力 → 选预设 → 填名称 → 填预设声明的字段，
  **不手填端点路径**（避免拼写错误；也是 §2.2 不做 `custom-http` 的前提）。

### 3.2 就绪度（Readiness）：开关之外还有「配没配好」

一个能力对调用方是否可用，不是一个布尔，而是一个**可解释的状态**，管理台与 Studio 共用同一份计算
（`media/readiness.ts`，§5.5），顺序判定、命中即止：

| 状态 | 判定 | 管理台显示 | Studio / 客户端 `unavailableReason` |
|---|---|---|---|
| `off` | `capabilities.enabled = 0` | 灰色「已关闭」 | `capability_disabled` |
| `no_provider` | 没有 `enabled=1` 的上游实例 | 琥珀色「未配置上游」+ 行动按钮「添加上游」 | `capability_not_configured` |
| `no_credential` | 有上游，但没有任何「可服务」的凭证（`enabled=1` 且未过期） | 琥珀色「没有可用凭证」+「添加凭证」 | `capability_not_configured` |
| `down` | 有可服务凭证，但**每一把**都是持久坏（`health ∈ {invalid, exhausted}`）**且仍在冷却期内**（`cooldown_until > now`） | 红色「全部凭证失效」+「去测试」 | `capability_not_configured` |
| `degraded` | 至少一把可用，但存在 `invalid` / `exhausted` / 冷却中的凭证，**或所有凭证都是持久坏但冷却已过（「等待重新验证」）**，或最近一次上游测试失败 | 琥珀色「部分异常」（后一种附「凭证等待重新验证」） | 无（可用） |
| `ready` | 其余 | 绿色「就绪」 | 无 |

> **`down` 必须带「仍在冷却」这一条（RV-2）**：既有凭证池的 `orderCredentials` 有一个「观察档」——冷却结束、但上一次结果是
> `invalid` / `exhausted` 的 Key 排在所有正常 Key 之后**仍会被真实流量试一次**，一次成功就清掉坏状态（欠费充值后自愈）。
> 若把「全部持久坏」直接判 `down` 并在 §5.4 第 3 步整体拒绝，冷却一过也没有任何请求能碰到上游，这池 Key 就永远等不到重新验证，
> 只能靠管理员手点测试——与 LLM 池的行为相左，也违背「稳健」。所以：冷却期内 `down`（挡流量，免得白烧上游额度与时延）；
> 冷却一过降为 `degraded`，让下一个请求去「观察」它们。`computeReadiness` 因此是**时间相关**的纯函数（`now` 入参，AC-28 覆盖冷却边界）。

每个状态**三重可见**：颜色 + 文字 + `sr-only` 说明（不靠颜色单独表意）。
`available = readiness ∈ {ready, degraded}`；`/api/v1/capabilities` 返回的就是这个，客户端据此建表单。

### 3.3 管理员心智：从上到下的「设置清单」

`/console/capabilities` 打开即是**能力矩阵**，每行一个能力，右侧是一条 3 步的「设置清单」进度：
`① 总开关 ② 至少一个上游 ③ 至少一把可用凭证（且测试通过）`，每一步灰 / 绿，点哪一步就跳到对应抽屉。
「测试通过」= 该能力至少一个**启用**的上游满足 `last_test_outcome = 'ok'` 或 `last_live_ok = 1`（§8.3）。
新手管理员不需要读文档：矩阵告诉他下一步点什么。已配好的人看到的是密度很高的总览（就绪度 + 今日调用 + 失败率）。

### 3.4 成员心智：Studio 是「做东西的地方」，不是「配置页」

`/console/media` 对成员只呈现**他能用的东西**：不可用的能力显示灰态与原因（「管理员尚未配置」「你的档位未开通」），
不暴露任何上游 / 凭证 / 出网信息；表单枚举全部来自 `/api/v1/capabilities` 的 `limits`（客户端永远不硬编码尺寸 / 音色 / 模型清单）。

### 3.5 设计语言

**Anthropic 的克制排版 + Supabase 的信息密度**：既有 `src/components/ui/*` 设计系统（Badge / Button / Card / Drawer /
Modal / Table / Tabs / Switch / Toast …）与 `globals.css` 令牌**全部复用，不引第三方 UI 库**；一个页面一个主张；
危险动作说清后果（取消视频任务必须写明「上游任务不会被取消，仍会继续运行并计费」；删除凭证必须写明「不可恢复」）；
空态给下一步而不是一句「暂无数据」；所有异步动作有加载 / 成功 / 失败三态与 Toast；键盘可达、`aria-*` 齐全、
320 px 宽度不溢出（表格在窄屏折叠为卡片）。全部文案走 i18n（§5.13），中文为首帧。

---

## 4. 上游契约（Reference Contracts）

全部来自 `M:/takoAI/Ecliptrix/backend-services/basic-service/app/`，实施时**以本节为准**；适配器常量与本节逐字一致（AC-2）。

### 4.1 `ai_image` — ARK Seedream（`services/ark_image_service.py`、`models/ark_image_models.py`）

```
POST https://ark.cn-beijing.volces.com/api/v3/images/generations
Authorization: Bearer <api_key>
Content-Type: application/json
```

- 请求体恰好六个字段：`model`（默认 `doubao-seedream-5-0-260128`）、`prompt`（1–2000 字符）、
  `size ∈ {1024x1024, 2048x2048, 1280x720, 720x1280, 1024x576, 576x1024}`（默认 `2048x2048`）、
  `n`（**恒为 1**）、`response_format`（**恒为 `"url"`**）、`watermark`（bool，默认 `true`）；
  有参考图时再加 `image`。
- **关键坑**：参考图字段是 **`image`（单数、字符串）**，不是 `image_urls`（数组）。多参考图不是 ARK 的能力
  （`maxReferenceImages: 1`），客户端要自己合成。`image` 的值可以是公网 URL 或 `data:image/…;base64,…`。
- 响应只读 `data[0].url`；缺失 → `invalid_provider_response`。**URL 有时效，必须在本次请求内下载落盘**（§5.8）。
- **张数（有意偏离参考实现，RV-9）**：Ecliptrix 的两条路径做法不同——九宫格主路径（`_generate_grid_pack`）恒发 `n:1`；
  legacy 路径（`_generate_legacy_images`，`ark_image_service.py:~328`）把对外的 `count`（1–4）**直接作为 `n` 一次发给 ARK** 并遍历返回的 `data[]`。
  **ARK 对 `n > 1` 的支持与计费口径没有在参考实现里得到核实**，且一次调用里任何一张失败都会拖垮整批、无法部分成功，
  所以本设计**不依赖上游的 `n`**：对外字段 `count ∈ [1, 4]`（默认 1），网关发起 `count` 次相互独立的 `n:1` 调用（并发上限 2），允许部分成功（§5.7.A）。
  这是对参考实现 legacy 路径的**有意偏离**（附录 B 同步登记），不是「沿用」；若日后核实 `n > 1` 可用，只需改 `generate-image.ts` 一处。
- 认证失败是 401；账号没开通该模型是 403 / 404 / 400 且 body 命中「未开通 / not activated」特征（→ `not_entitled`，§5.9）。

### 4.2 `ai_video` — ARK Seedance（`services/ark_video_*.py`、`models/ark_video_models.py`）

```
POST https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks         # 创建
GET  https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/{id}    # 轮询
Authorization: Bearer <api_key>
```

- 请求模型：`prompt`（1–2000）、`model`（缺省 = 预设默认）、`mode ∈ {description, keyframe, reference}`（默认 `description`）、
  `duration`（整数 4–12，默认 5）、`aspect_ratio ∈ {16:9, 9:16, 1:1}`（默认 `16:9`）、`resolution ∈ {480p, 720p, 1080p}`（默认 `720p`）、
  `watermark`（默认 **false**）、`camera_fixed`（默认 false）、`first_frame_url` / `last_frame_url` / `image_urls[≤8]`。
- 创建体（`ark_video_payload.py:165-181`）：
  `{ model, content: [{type:"text",text:prompt}, {type:"image_url", image_url:{url}, role}…], duration, ratio, resolution, watermark }`，
  其中 `ratio = (有图且 mode≠reference) ? "adaptive" : aspect_ratio`；`profile` 以 `seedance_2` 开头时**恒加** `generate_audio:false`；
  `camera_fixed:true` **仅当**请求为真且档位支持时才发。
- 图片角色归一（`normalize_images`）：`keyframe` → `[(first,"first_frame"), (last,"last_frame")?]`（首帧必填、尾帧选填）；
  `reference` → 1–4 张 `reference_image`；`description` 带图 → 视为 `keyframe`（≤2 张，按序 `first_frame` / `last_frame`）；
  其余组合 → `invalid_request`（字段名进 message，不含用户内容）。
- 创建响应**顶层 `id`** 即 task id（`^[A-Za-z0-9_-]{1,128}$`，不合法 → `invalid_provider_response`）。
  轮询状态：`queued` / `running` → 继续；`succeeded` 且 `content.video_url` 存在 → 完成；`succeeded` 无 URL → `invalid_provider_response`；
  `failed` / `cancelled` / `canceled` / `error` → 失败；`expired` / `timeout` → 过期。
- **没有取消接口**。本项目的「取消」是**本地取消**：上游任务继续跑并继续计费——必须写进 API 文档与控制台确认框（诚实 > 好看）。
- **提交不确定性（`generation_submission_unknown`）**：创建请求已发出、但响应超时 / 连接被重置时，**无法知道上游是否已建任务**。
  此时**绝不**换 Key / 换上游重试（会重复扣费），job 直接 `failed` + `error_code = submission_unknown`（§5.9 的 `submission_unknown` 规则）。

#### 4.2.1 视频模型档位表（`ark_video_profiles.py`；实现里是**一个常量数组** `VIDEO_MODEL_SPECS`）

| model id | profile | modes | resolutions | maxRefImages | lastFrame | cameraFixed |
|---|---|---|---|---|---|---|
| `doubao-seedance-2-0-260128`（默认） | `seedance_2` | description / keyframe / reference | 480p, 720p, 1080p | 4 | ✅ | ❌ |
| `doubao-seedance-2-0-fast-260128` | `seedance_2_fast` | 同上 | 480p, 720p | 4 | ✅ | ❌ |
| `doubao-seedance-2-0-mini-260615` | `seedance_2_mini` | 同上 | 480p, 720p | 4 | ✅ | ❌ |
| 自定义（`custom_model` + `custom_profile`） | `text_only` / `first_frame` / `seedance_2` | `text_only`: description；`first_frame`: + keyframe；`seedance_2`: + reference | 720p | `seedance_2` 为 4，其余 0 | 仅 `seedance_2` | ❌ |

自定义模型 id 必须匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` 且以 `doubao-seedance-` 或 `ep-` 开头（`validate_custom_model`）。
这张表被**三处共用**：适配器校验、`GET /api/v1/capabilities` 的 `limits.models`、控制台下拉（AC-3 断言三处一致）。
`duration` 范围对所有档位都是 4–12。

### 4.3 `tts` — 火山引擎 TTS V3 HTTP Chunked（`services/tts_service.py`、`models/tts_models.py`）

```
POST https://openspeech.bytedance.com/api/v3/tts/unidirectional
X-Api-Key: <api_key>      X-Api-Resource-Id: <resource_id>      X-Api-Connect-Id: <uuid，每次新生成>
```

- 请求体：`{ user:{uid}, req_params:{ text, speaker, audio_params:{ format, sample_rate, speech_rate } } }`；
  `speech_rate = clamp(-50, 100, round((speedRatio - 1.0) * 100))`，`speedRatio ∈ [0.1, 3.0]`（但实际有效区间被 clamp 到 [0.5, 2.0]）。
- 响应是 **NDJSON 帧流**：逐行 JSON，`code ∈ {0, 20000000}` 为成功帧，其余码 → 失败；所有帧的 `data`（base64）**依次解码拼接**即完整音频；
  拼出 0 字节 → `invalid_provider_response`。`code` 可能是字符串形态的整数，需先转 int。
- **`resource_id`** 是预设参数（`seed-tts-2.0`（默认）/ `seed-tts-1.0` / `seed-tts-1.0-concurr`），**与音色代际绑定**：
  `*_uranus_bigtts` 与 `saturn_*_tob` 属 2.0（配 `seed-tts-2.0`）；`*_moon_bigtts` / `*_mars_bigtts` 属 1.0（配 `seed-tts-1.0*`）。
  配错 → 上游返回「音色不可用」（→ `not_entitled`，§5.9），所以控制台与 `limits.voices` 按 `resourceId` 过滤音色。
- **音色目录**：2.0 的权威清单是 `scripts/migrate_voices_to_2_0.py` 的 `VOICES`（`voice_type | 名称 | 场景分类 | 语言`，约 40 条），
  1.0 的是 `models/tts_models.py:33-93` 的 `VoiceType` 枚举。实现里放进 `adapters/volcano-tts-voices.ts` 的常量表
  `TTS_VOICES: readonly {id, label, category, language, generation: '1.0'|'2.0'}[]`；默认 2.0 音色 `zh_male_shaonianzixin_uranus_bigtts`。
  管理员 / 调用方可以传**表外音色 id**（上游会新增音色），但必须匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`。
- 输出格式：参考实现**写死** `audio_params = {format:'mp3', sample_rate:24000}`（`tts_service.py:90-91`），
  本期同样固定为 `mp3` / `24000`，`limits.formats = ['mp3']`。**不暴露 wav / pcm**：参考实现没有走通过这两种格式，
  V3 的可选格式也未经核实，宁可少一个选项，也不发一个「也许行」的请求到付费接口。
- **不要**照抄旧版 `/api/v1/tts`（Ecliptrix 里仍有残留）；只用 V3。

### 4.4 `image_search` — Unsplash（`services/image_search_service.py`）

`GET https://api.unsplash.com/search/photos`，`Authorization: Client-ID <access_key>`，`Accept-Version: v1`。
参数：`query`、`page`（1 起）、`per_page`（**≤30**）、`orientation ∈ {all, landscape, portrait, squarish}`（`all` = 不传）、
`color ∈ {all, black_and_white, black, white, yellow, orange, red, purple, magenta, green, teal, blue}`（`all` = 不传）、
`order_by ∈ {relevant, latest}`（参考实现的注释里还写了 `popular`，但 `search/photos` 并不接受它，本期不暴露）。
**403 = 速率限制**（Unsplash 的限流是 403，不是鉴权失败）→ rotate 到下一把 Key。
结果字段（`ImageInfo`）：`id`、`description` / `alt_description`、`width` / `height`、`color`、`blur_hash`、
`urls{raw, full, regular, small, thumb}`、`user{id, name, username}`（署名主页 `https://unsplash.com/@{username}`）、
`links{html, download_location}`。**ToS**：用户「下载」时应请求一次 `links.download_location`（尽力而为，失败不影响 ingest；§5.8）。

### 4.5 `video_search` — Pexels（`services/video_search_service.py`）

`GET https://api.pexels.com/videos/search`，`Authorization: <裸 key>`（**没有** Bearer 前缀）。
参数：`query`、`page`、`per_page`（**≤80**；参考实现会越界，本项目 clamp）、`orientation`。
选片策略提成**纯函数** `selectPexelsVideoFile(files)`：优先 `1280×720`，退 `640×360`，再退「按面积升序取中位」。
结果字段：`id`、`width` / `height`、`duration`（秒）、`image`（封面）、`video_files[]`、`user{name, url}`、`url`（Pexels 页面）。

### 4.6 `audio_search` — Freesound（`services/audio_search_service.py`）

`GET https://freesound.org/apiv2/search/text/`，`Authorization: Token <api_key>`。
参数：`query`、`page`、`page_size`（**≤150**）、`sort ∈ {score, downloads_desc, rating_desc, created_desc, created_asc, duration_asc, duration_desc}`
（参考实现把 `downloads` / `rating` **原样**当 `sort` 发给 Freesound，而官方取值是 `downloads_desc` / `rating_desc`；
本项目的适配器接受两种写法并**映射**到官方取值，对外文档只写官方取值）、
`filter`（时长 `duration:[a TO b]` 与「音效类型 → 标签组」用 ` AND ` 拼接）、**`fields` 显式投影**
`id,name,description,username,duration,previews,images,license,tags,filesize,type,channels,bitrate,samplerate,num_downloads`。
音效类型常量表 `AUDIO_TYPE_FILTERS`：`music` / `sound-effect` / `speech` / `ambient` / `nature` → `tag:… OR tag:…`
（逐条抄 `audio_search_service.py:182-189`，放进 `adapters/freesound-filters.ts`）。
**只用预览 MP3**（原始文件要 OAuth2，本项目不实现）：`downloadUrl` 恒取 `previews['preview-hq-mp3']`，回退 `preview-lq-mp3`；UI 必须写明「预览音质」。

### 4.7 凭据字段形态（`services/integration_registry.py`）

| 集成 id | 字段 | 能力 | `verifyLevel` |
|---|---|---|---|
| `ark_image` | `api_key` | `ai_image` | `free` |
| `ark_video` | `api_key` + `default_model` / `custom_model` / `custom_profile` | `ai_video` | `free` |
| `volcano_tts` | `api_key` + `resource_id`（choice） | `tts` | `billed_minimal` |
| `unsplash` | `access_keys`（secret **list**，≤5） | `image_search` | `free` |
| `pexels` | `api_keys`（secret **list**，≤5） | `video_search` | `free` |
| `freesound` | `api_key` | `audio_search` | `free` |

两条必须保留的洞察：
1. 图片与视频用**不同**的 ARK 凭证表单 → 上游实例按能力分行（§3.1）。
2. `verifyLevel` 决定「测试」敢不敢真的花钱；探活结果枚举照抄 `integration_probes.py`：
   `ok / invalid_credentials / not_entitled / rate_limited / unreachable / upstream_error / unverifiable`，**绝不返回假的 ok**。
   本设计把 Ecliptrix 的「secret list（≤5）」落成**凭证池**（每把一行、各自健康与冷却），比一个列表字段强，且无 5 把上限（池上限见 §8）。

### 4.8 探针配方（`services/integration_probes.py`，逐条核过）

| 预设 | 探针请求 | 判定 |
|---|---|---|
| `unsplash` | `GET /search/photos?query=nature&per_page=1`（Client-ID） | 2xx → `ok`；401 → `invalid_credentials`；**403 → `rate_limited`**；429 → `rate_limited` |
| `pexels` | `GET /videos/search?query=nature&per_page=1` | 2xx → `ok`；401 / 403 → `invalid_credentials`；429 → `rate_limited` |
| `freesound` | `GET /search/text/?query=rain&page_size=1` | 2xx → `ok`；401 / 403 → `invalid_credentials`；429 → `rate_limited` |
| `ark-seedance` | `GET /api/v3/contents/generations/tasks?page_size=1` | 2xx → `ok`（**只证明 Key 有效，不证明模型已开通**）；401 → `invalid_credentials`；**403 → `not_entitled`**；429 → `rate_limited` |
| `ark-seedream` | `POST /api/v3/images/generations`，故意非法的最小体 `{"model":<默认>,"prompt":""}` | 400 / 422 → `ok`（Key 被接受，仅报文非法；**同样不证明模型已开通**）；401 → `invalid_credentials`；403 → `not_entitled`；429 → `rate_limited` |
| `volcano-tts` | `verifyLevel = billed_minimal`：真合成 **1 个字符**（产物丢弃、不落库、不计配额） | 成功帧 → `ok`；auth 失败 → `invalid_credentials`；权限 / 音色 / 额度 / 余额 → `not_entitled`；限流 → `rate_limited`；超时 / 网络 → `unreachable` |

通用：404 → `unreachable`（端点配错，`reason` 写明）；5xx → `upstream_error`；网络 / TLS 失败 → `unreachable`；
**探针永不回显上游响应体、永不改 `enabled`、对同一凭证的在途探针去重**。`ok` 对 ARK 两条的含义写在 UI 文案里
（「密钥有效；模型是否已开通请用『实测』确认」），这是 §5.10 的 Live test 存在的原因。


---

## 5. Technical Design（技术设计）

### 5.1 分层与六条铁律

```
client（ar- Key 或会话 Cookie）
  → src/app/api/v1/media/**           客户侧门面：认证 → 解析 → 调 gateway → 信封（薄，不含业务判断）
  → src/lib/media/gateway/**          唯一的编排者
        ├ access.ts · quota.ts        开关 + 档位 + 就绪 + 并发 + 配额（全部在上游调用之前）
        ├ adapters/**                 每个 preset 一个纯适配器
        ├ credentials/**              凭证池：选择 / 记账 / 探针 / 批量
        ├ jobs/**                     任务行 + worker + 进程内调度器
        └ assets/**                   资产落盘 / 去重 / 读取 / 保留期
  → egress/attempts.sendThroughPlan + egress/dispatch.upstreamFetch        唯一出网入口
  → provider 表（本期新增的 capability_*），与 LLM 的 providers / provider_credentials 互不相交
```

**六条铁律**（实施与评审都按它们逐条打勾；每条都有对应的自动化断言，§10）：

1. **适配器是纯的**。`adapters/**` 里**不允许**出现 `queryOne` / `queryAll` / `execute` / `fetch` / `Date.now` / `process.env`
   （时间由 `ctx.now` 注入、密钥由 `ctx.secret` 注入）。它是「报文 ↔ 结构」的翻译器，因此可以被穷举测试（AC-2 的静态扫描钉死）。
2. **只有一个编排者**。「选上游 → 选凭证 → 选出网节点 → 发 → 分类 → 记账 → 重试」的循环**只在** `gateway/attempt.ts` 写一遍，
   四条编排路径（§5.7）都调它。
3. **出网只有一个入口**，而且**包含轮询、资产下载、探针、实测**（L-18：上一轮轮询用了全局 `fetch`，「单入口」只剩一半是真的）：
   一律 `resolveEgressPlan({kind:'capability', id})` + `sendThroughPlan` / `upstreamFetch(url, init, { egress, signal, timeoutMs })`，
   `timeoutMs` 取 `provider.timeout_ms`（缺省的 `getRelayTimeoutMs()` 会把一张 2048² 的图半路掐断）。
   **但 `timeoutMs` 只对「经节点」的路径生效**：`upstreamFetch` 的直连分支（`attempt.kind === 'direct'`）直接 `fetch(url, {...init, signal})`，
   **完全不设超时**（RV-3，已对照 `egress/dispatch.ts` 核实）。所以超时必须由 `runAttempts` 自己强制：每一次上游调用都用
   `AbortSignal.any([caller.signal, AbortSignal.timeout(provider.timeout_ms)])` 作为 `signal`，**且「读完响应体」也在这个信号之内**
   （`res.text()` / 帧流读取不得逃出去，否则上游发完响应头就挂住会让并发槽永远不释放）。参考实现：`upstream.ts` 的 `buildSignal`（LLM 面同款）。
   信号因**我方超时**而中止，按「不确定是否已送达」归类（§5.9 表的网络阶段）；因**调用方断开**而中止 → `aborted`，不记账、不重试。
4. **调用方认证只有一个入口** `authorizeMediaCaller()`（§5.2）；`isAdmin` **只来自 owner 行的 `role`**，绝不从「不受档位限制」推导（L-1）。
5. **每种资源只有一份 DTO 映射**（`media/view.ts`），`/api/v1`、`/api/me`、`/api/admin` 三个面都调它；控制台 DTO 镜像与它**用同一份契约测试**对拍（L-2）。
6. **拒绝与错误只有一张映射表**：`mediaDenial()`（拒绝 → 状态码 + code + `Retry-After`）与 `respondToMediaError()`
   （任何抛出的错误类 → 响应），都是**穷举的 `Record`**，新增一个枚举成员而不补映射 = 编译错误（L-3 / L-4）。

### 5.2 调用方认证 `authorizeMediaCaller(request): MediaCaller`

文件：`src/lib/api-helpers.ts`（新增导出，不改既有函数）。`/api/v1/**` 现在只认 `x-api-key`，而控制台 Studio 拿的是 `HttpOnly`
会话 Cookie；更硬的约束：`<img>` / `<video>` / `<audio>` **无法附加请求头**，资产读取必须能用 Cookie（L-8，AC-22）。

```ts
export interface MediaCaller {
  via: 'key' | 'session';
  userId: string | null;       // key：owner_user_id（系统级 Key 为 null）；session：user.id
  apiKeyId: string | null;     // session 为 null（日志里「谁在花钱」：NULL = 人在操作）
  tier: UserTier | null;       // admin / 系统级 Key 为 null（= 不受档位限制）
  isAdmin: boolean;            // 仅当 owner / session 用户的 role === 'admin'
  isUnscoped: boolean;         // 不受「档位」限制：系统级 Key 或 admin（只管档位，不管配额！）
  key: string;                 // 进程内并发计数 / 配额的作用域键：`user:<id>` 或 `key:<id>`
}
```

判定顺序（**两者都带时以 Key 为准**）：① `extractClientApiKey` → `findActiveApiKeyRecord`，owner 非 `active` 与「未知 Key」得到**同一个 401**
（不泄露存在性），通过则 `touchApiKey`；② 无 Key 时 `authenticateRequest(request)`（会话 Cookie，用户须 `active`）；③ 都没有 → 401。
档位：Key 调用复用 `resolveKeyAccess({id, ownerUserId})`（`model-catalog.ts:433`，fail-closed 语义原样继承）；会话调用 `tier = user.tier`。
**401 的形状**：`{error:{message:'invalid or missing credentials', code:'authentication_error'}}`——媒体门面的所有错误统一为
`{error:{message, code}}`（C4 信封的超集，与 `/api/admin`、`/api/me` 同形），不混用 Anthropic 风格的 `{type:'error',…}`。

**Cookie 路径的跨站防线（RV-25）**：会话 Cookie 是 `HttpOnly; SameSite=Lax`（`auth.ts`），仓库没有 CSRF 令牌也没有 Origin 检查，
既有 `/api/admin`、`/api/me` 都只靠 `Lax`。媒体面不同之处在于 Cookie 现在能打到**付费的 `POST`**（烧额度）与 `DELETE`，
所以 `authorizeMediaCaller` 在「只靠 Cookie 认证」且方法不是 `GET` / `HEAD` 时，额外要求 `Sec-Fetch-Site` 为 `same-origin` / `none` 或**缺省**
（非浏览器客户端不带该头）；**`same-site` 与 `cross-site` 以及任何未知取值，一律按「没有凭证」处理 → 同一个 401**。成本是一个头判断，不新增错误码。
带 `ar-` Key 的调用不受影响（Key 不会被浏览器自动附带）。

> **RW-1（v3 修订，P1）——v2 的规则放行了它要挡的那一类请求。** v2 写的是「放行 `same-origin` / `same-site` / `none`、只拒 `cross-site`」。
> 但 `SameSite` 与 `Sec-Fetch-Site` 的「site」是同一个概念（可注册域）：威胁里点名的**兄弟子域页面**（`blog.example.com` → `router.example.com`）发出的请求恰好就是
> `same-site`，`Lax` Cookie 会随它发出，v2 的守卫放行；真正 `cross-site` 的请求本来就被 `Lax` 拦在 Cookie 之外，v2 实际只多挡了一个本来就挡住的集合。
> 兄弟子域能走到付费 `POST` 还有第二个原因：`parseJsonBody` 不看 `Content-Type`，`text/plain` 的跨源 `POST` 是 CORS「简单请求」，**不会触发预检**，浏览器直接发出（响应读不到，
> 但额度与费用已被消耗）。控制台与 API 同源，所以收紧到 `same-origin` 不伤任何合法路径；仓库没有、也不打算有 CORS 放行。
> 规则（缺一不可）：① 上面的 `Sec-Fetch-Site` 判定；② 只靠 Cookie 且**带请求体**的非 `GET` / `HEAD` 请求，`Content-Type` 必须是 `application/json`（忽略大小写与参数），
> 否则 `400 invalid_request`（不新增错误码）——这一条是给不发 `Sec-Fetch-Site` 的旧浏览器兜底，把「简单请求」变成必须预检、从而被浏览器自己拦下；
> ③ 两条都**只作用于 Cookie 认证**，带 `ar-` Key 的调用不受任何影响（含不带 `Content-Type` 的 `curl -d`）。
> 残余风险：不发 `Sec-Fetch-Site` 的旧浏览器上，**无请求体**的 `POST`（如 `…/jobs/{id}/cancel`）仍是简单请求，兄弟子域页面能触发「取消一个已知 id 的任务」——id 是 `randomUUID()`，
> 对方得先知道它，影响面小到不值得再加 `Origin` 解析（反向代理的 `Host` 配置不确定，会引入误杀同源请求的风险）。登记在 R-19。验收 AC-22，落地 §15 W2-1。

**所有权单一判定 `ownsRecord(caller, row)`（RV-13）**：资产与任务共用**一个**判定，路由 / 内核各处不得自写：
`row.user_id` 非空 → 仅当 `row.user_id === caller.userId` 或 `caller.isAdmin`；
`row.user_id` 为空（系统级 Key 产生的无主记录）→ 仅当 `row.owner_api_key_id`（任务为 `api_key_id`）`=== caller.apiKeyId` 或 `caller.isAdmin`。
**无主记录不再是「登录者均可读」的公共资产**（v1 的表述会让任何成员读到系统级 Key 的产物，只靠 id 难猜来挡）；
管理员实测产物（`origin='admin_test'`）的 `user_id` 写**该管理员**（不是 NULL）。资产 / 任务 id 一律 `crypto.randomUUID()`（≥ 122 位熵），
因为 id 就是读取凭据的一半，不得用自增或可预测序列。系统级 Key 因此能读 / 查自己产生的资产与任务（轮询自己提交的视频任务靠的就是这条），
但读不到别人的——AC-12 / AC-29 钉死。

> **L-1（P0，上一轮真实发生）**：曾把 `isAdmin` 写成 `!access.restricted`。`restricted:false` 的含义是「不受**档位**限制」，
> 系统级 Key 也满足，于是一把自签的系统 Key 同时拿到了「管理员」身份，能读 / 删**任何账号**的图片、取消任何人的任务。
> 规则：`isAdmin = owner?.role === 'admin'`；`isUnscoped` 只喂给档位闸门；资产 / 任务的所有权判定只看 `isAdmin` 与 `userId`。
> 钉在 AC-12：系统级 Key `isAdmin=false`，对他人资产 GET / DELETE 都是 404。

### 5.3 与既有平台的接缝（复用清单）

| 既有件 | 复用方式 | 不允许做的事 |
|---|---|---|
| `lib/crypto` `seal/open`、`hmacSha256Hex` | 凭证同款 AES-256-GCM；指纹同款 HMAC | 不新增加密轮子 |
| `lib/db` | 新表走 `MEDIA_SCHEMA_DDL`（内联幂等）+ `ADDITIVE_COLUMNS` | 不在别处 `new DatabaseSync()` |
| `provider-credentials/selection` 的 `orderCredentials` / `CredentialStub` | **直接 import**（它们是纯函数，本身不碰表） | 不复制第二份顺序算法；**不重构**为 `credentials-core/`（见下） |
| `provider-credentials/health` 的 `cooldownFor` / `parseRetryAfterMs` / `isQuotaOrBillingProblem` / `isBadKeyProblem` / `LAST_ERROR_MAX` / `FAILURE_DEBOUNCE_MS` | 直接 import（纯函数与常量） | 不让媒体失败污染 LLM Key 的健康；不 import `bookCredentialOutcome`（它写 `provider_credentials`） |
| `provider-credentials/rate-window` 的 `noteAttempt` / `loadRatio` | 直接 import（按 credential id 记账，与表无关） | — |
| `provider-credentials/validation` 的 `maskKey` / `fingerprintKey` / `normalizeCredentialKey` / `parseKeyLines` / `normalizeRpmLimit` / `normalizeExpiresAt` / `Credential*Error` | 直接 import | — |
| `upstream.ts` 的 `redactSecrets` / `redactPreview` / `describeFetchError` | 上游错误体回传 / 落库前脱敏 | 不回显上游原始 body |
| `egress/binding.resolveEgressPlan`、`egress/attempts.sendThroughPlan`、`egress/dispatch.upstreamFetch` | 加 owner 维度（§5.12），算法不变 | 不在媒体侧另写一套节点重试 |
| `alerts/ip-guard.isBlockedAddress` | 私网 / 回环 / 链路本地 / 元数据地址判定（SSRF 守卫的 IP 分类器） | 不再写第二份私网判定 |
| `api-helpers`（`ok` / `okList` / `fail` / `withAdmin` / `withAuth` / `parseJsonBody`） | 全复用；新增 `authorizeMediaCaller` | 不自造信封 |
| `logs.insertRequestLog` | 加 5 个可空列（§8.11）；`RequestLogInput.protocol` 放宽为 `RequestLogProtocol` | 不新建日志表 |
| `stats.computeStats` | 加 `byCapability`；`byModel` 排除媒体行 | 不改既有字段语义 |
| `components/ui/*`、`useAdminQuery`、`transport.ts` | 全复用；`RequestScope` 加第 4 个值 `capability`（base `/api/v1`）| 不引第三方 UI 库；不新增第二处 `fetch` |
| `i18n`（`MessageKey` 由英文词典反推） | 新增 `media.*` / `capability.*` 两个命名空间，中英同时补齐 | 不留硬编码英文 / 汉字 |

> **为什么不抽 `credentials-core/`**：上一轮抽过，换来 369 个回归用例去证明没改坏 LLM 池。这一轮发现：需要复用的只有
> `orderCredentials` 等**纯函数**，它们今天已经是 `export`，直接 import 即可；真正「写表」的部分（记账、CRUD）两边的**列并不相同**
> （媒体池没有 patrol 列、没有 `inference` 腿），强行共用只会让 LLM 池的写路径多出一堆分支。结论：**零重构 LLM 池**，
> 媒体池的记账 / CRUD 各写一份小的（约 400 行），AC-19 只需证明 LLM 池的既有测试一个不红。

### 5.4 访问裁决、配额与并发（全部在上游调用之前）

`media/access.ts`：`authorizeCapabilityAccess(caller, capabilityId, units): AccessVerdict`。判定**顺序固定**，因为配额预占是唯一的写，
必须排在最后，使「被拒的请求不消耗任何东西」：

| 步 | 判定 | 拒绝 reason | 状态码 · code | `Retry-After` | 写审计行 |
|---|---|---|---|---|---|
| 1 | `capabilities.enabled = 1` | `capability_disabled` | 403 · `capability_disabled` | — | 否 |
| 2 | 档位闸门（`isUnscoped` 免检；缺行 = 放行） | `tier_denied` | 403 · `tier_denied` | — | **是**（`status=403, error='tier_denied', protocol='media'`，与 LLM 面同口径） |
| 3 | 就绪度 ∈ {`ready`, `degraded`}（§3.2） | `not_configured` | 503 · `capability_not_configured` | — | 否 |
| 4 | 并发：`ai_image` / `tts` 每调用方同时在飞 ≤ `MEDIA_MAX_INFLIGHT_PER_CALLER`（2）；`ai_video` 每调用方活跃任务（queued/running **+ 提交中**，见下文「竞态」）≤ `MEDIA_MAX_LIVE_JOBS_PER_CALLER`（3）。检索不计（快、且受配额约束） | `too_many_inflight` / `too_many_jobs` | 429 · 同名 | 2 / 5 | 否 |
| 5 | 日配额原子预占（见下） | `quota_exceeded` | 429 · `quota_exceeded` | 距下一个 UTC 零点的秒数 | 否 |

`mediaDenial(reason)` 是 `Record<DenialReason, {status, code, retryAfter?}>`，**所有**媒体路由共用这一个函数（L-3：上一轮五条路由各自手写
`配额/并发 → 429，其余 → 403`，于是「网关没配好」回成了 403）。AC-5 增一条表驱动断言：`DenialReason` 的每个值都有文档状态码，
且 `mediaDenial()` 的实际输出与 §7.5 的错误表一致。

**并发计数**是进程内 `Map<string, number>`（单进程部署是整个项目的既定前提，README §13 的「不做多实例」）；`try / finally` 释放，
`globalThis` 持有（与 `rate-window` 同款，避免打包重复）。**TTS 流式在响应流结束 / 被客户端取消 / 出错时才释放**，不是在返回 `Response` 时。
**第 4 步拿到的并发槽，在第 5 步被拒时必须立刻释放**（RV-26：否则一个额度用尽的调用方每次被拒都泄漏一个槽，两次后连「额度重置后的第一次请求」都被 `too_many_inflight` 挡住）；
`authorizeCapabilityAccess` 对外返回一个 `release()`，被拒路径内部已调用过，调用方只在放行后负责。

**视频活跃任务数的竞态（RV-6）**：`ai_video` 的 `media_jobs` 行要等**上游创建请求返回之后**才写（§5.7.B 第 4 步），
这段时间可长达 `timeout_ms`。若第 4 步只数 DB 里的 `queued|running` 行，同一调用方并发提交 N 条会**全部**读到「0 条活跃」而一起放行，上限形同虚设。
规则：第 4 步的判定值 = **DB 活跃任务数 + 本进程「提交中」计数**（`Map<callerKey, number>`，放行时 +1，job 行写入或提交失败时 −1，`try / finally`）。
这样 R-10 的「视频用 DB 数、不靠内存」仍成立（重启后提交中计数为 0，DB 数是真相），内存计数只补「还没落库」的那一小段窗口。
活跃任务数的归属键同 `ownsRecord`：有 `userId` 按 `media_jobs.user_id`，系统级 Key（无 `userId`）按 `media_jobs.api_key_id`。

**配额**：
- 单位写在注册表里（`registry.ts` 的 `quotaUnit`），调用点不做 `if`：`ai_image` = 张数（`count`）、`ai_video` = 1、`tts` = `ceil(字数/1000)`、检索 = 1。
- 额度来源：`capability_quotas` 里该调用方的覆盖行（`daily_limit` 非 NULL）→ 否则 `capabilities.default_daily_limit`；**`0` = 不限**。
  出厂默认（`ensureCapabilityCatalog` 种子，只 `DO NOTHING`）：`ai_image` 20、`ai_video` 5、`tts` 50（千字）、三种检索各 200。
  保守默认是有意的：一个刚搭好的网关不应该让任何成员无限调用付费接口。
- 作用域：有 `userId` 记在 `('user', userId)`，系统级 Key 记在 `('key', apiKeyId)`。**admin 角色免配额**；
  **系统级 Key 不免配额**（L-1 的推论：它不是 admin；管理员可在「配额」页签给某把 Key 设 `0`）。
- 窗口 = **UTC 自然日**（`dayStart = floor(now / 86_400_000) × 86_400_000`），界面一律标注「UTC 零点重置」。
- 预占原子（一条语句，判 `changes === 1`，不需要额外锁；下面的 `:name` 只为可读，实现按项目惯例用 `?` 位置参数）：

```sql
INSERT OR IGNORE INTO capability_quotas (scope_type, scope_id, capability_id, used_today, window_started_at, updated_at)
VALUES (?, ?, ?, 0, ?, ?);                                   -- 先确保行存在
UPDATE capability_quotas
   SET used_today = (CASE WHEN window_started_at < :day THEN 0 ELSE used_today END) + :n,
       window_started_at = :day, updated_at = :now
 WHERE scope_type = :t AND scope_id = :s AND capability_id = :c
   AND (:limit = 0 OR (CASE WHEN window_started_at < :day THEN 0 ELSE used_today END) + :n <= :limit);
```

  `:limit` 由调用前读好（覆盖行 / 默认值）。**释放**（失败回滚、`count` 部分成功时退差额）：
  `UPDATE … SET used_today = MAX(0, used_today - :n) WHERE … AND window_started_at = :reservedDay`——**窗口已滚动则不退**
  （跨零点的回滚不得减到别人的新一天上）。**崩溃只可能「少给」不会「多给」**（预占即计数）。
- **提交后失败的异步任务不退额**：额度计的是「被接受的提交」；唯一退额场景是提交本身失败（没产生 job）。取消同理（上游仍在计费）。
- **`capability_quotas` 一张表兼做「覆盖」与「日计数」，所以两处语义必须钉死（RV-7）**：
  ① **「恢复继承」= `UPDATE … SET daily_limit = NULL`，不是 `DELETE` 行**——删行会把当天的 `used_today` 一并清零，
  管理员「设覆盖 → 恢复继承」就成了一次无意的额度重置（调用方凭空多得一天额度）。行只在「`daily_limit IS NULL` 且窗口已过期」时由 `pruneOldJobs()` 的小时拍顺带清理；
  ② **覆盖列表只列 `daily_limit IS NOT NULL` 的行**（`GET /capability-quotas`），否则每个调用过一次的账号都会以「覆盖」的身份冒出来，管理台的「覆盖列表」会被日计数行淹没。
  `PUT` 用 `INSERT … ON CONFLICT(scope_type, scope_id, capability_id) DO UPDATE SET daily_limit = excluded.daily_limit`，**不得**碰 `used_today` / `window_started_at`。

### 5.5 目录、就绪度与 `limits`

- `media/catalog.ts`：`ensureCapabilityCatalog()` 用 `INSERT … ON CONFLICT(id) DO NOTHING` 种 6 行，**绝不 `DO UPDATE`**
  （否则管理员关掉的能力会在下次重启「复活」）；以 `WeakSet<db 实例>` 记录「该库已 seed」，所以 `resetDbForTests()` 后自动重 seed，
  既在 `instrumentation.ts` 的 nodejs 分支里调用，也在 `listCapabilities()` 首行幂等调用（旧库升级后第一个请求就有数据）。
  能力的**显示名不进 DB**（L-13：上一轮把 `displayName` 硬写成中文，英文界面显示中文），由注册表的 i18n key 解析。
- `media/readiness.ts`：`computeReadiness(capabilityId, now): { state, reason, counts }`，§3.2 的表即算法；
  一次 3 条聚合 SQL（上游数 / 凭证计数 / 最近探测结果），`describeCapabilities()` 对 6 个能力批量算，**不是 6×N 次查询**。
  凭证计数要把「持久坏」拆成两个桶（RV-2）：`health IN ('invalid','exhausted') AND cooldown_until > :now`（计入 `down` 的判定）与
  `… AND (cooldown_until IS NULL OR cooldown_until <= :now)`（「等待重新验证」，计入 `degraded`）；两个桶之和 = 持久坏总数，供管理台「池汇总条」直接显示。
- `media/limits.ts`：`limitsFor(capabilityId, readyProviders)` 产出 `GET /api/v1/capabilities` 的 `limits`（表单枚举的唯一来源）：

| 能力 | `limits` |
|---|---|
| `ai_image` | `sizes[6]`、`defaultSize`、`maxCount:4`、`promptMaxChars:2000`、`maxReferenceImages:1`、`watermarkDefault:true`、`models[]`（预设默认模型） |
| `ai_video` | `models[]`（`VIDEO_MODEL_SPECS` ∪ 各上游的自定义模型，含 `modes/resolutions/maxRefImages/supportsLastFrame`）、`duration:{min:4,max:12,default:5}`、`aspectRatios:['16:9','9:16','1:1']`、`promptMaxChars:2000` |
| `tts` | `voices[]`（按各就绪上游的 `resourceId` 过滤后的并集；每项 `{id,label,category,language,generation}`）、`maxChars`（`MEDIA_TTS_MAX_CHARS`）、`speed:{min:0.5,max:2,default:1}`、`formats:['mp3']` |
| `image_search` | `perPage:{max:30,default:20}`、`orientations`、`colors`、`orderBy` |
| `video_search` | `perPage:{max:80,default:20}`、`orientations:['landscape','portrait','mixed']` |
| `audio_search` | `perPage:{max:150,default:20}`、`audioTypes`（`AUDIO_TYPE_FILTERS` 的键）、`sorts`、`duration:{minSeconds,maxSeconds}` |

**多上游并存时的语义**：`limits` 取各就绪上游的**并集**；网关选候选上游时用 `adapter.supports(input, params)` 过滤
（例：某音色只属于 `resource_id=seed-tts-2.0` 的那个上游；某视频模型只在配了它的上游里）。没有任何上游支持所请求的组合 → `400 invalid_request`
（message 指出是哪个字段），**不是** 503。

### 5.6 适配器接口与「加一家上游」的配方

```ts
// src/lib/media/adapters/types.ts
export interface AdapterContext {
  now: number;                           // 注入的时钟
  secret: string;                        // 已解密的凭证（只在内存里，绝不进日志 / 错误）
  params: Readonly<Record<string, unknown>>;   // 该上游实例的预设参数（resourceId、defaultModel …）
  connectId?: string;                    // TTS 的 X-Api-Connect-Id（由调用方生成后注入，保持纯）
}
export interface BuiltRequest {
  method: 'GET' | 'POST';
  path: string;                          // 相对 base_url；由 joinUpstreamUrl 拼接
  query?: Record<string, string | number>;
  headers: Record<string, string>;       // 认证头在这里按 preset 形态生成
  body?: string;                         // 已序列化的 JSON
}
export interface CapabilityAdapter<Input, Output> {
  readonly presetId: string;
  normalize(raw: unknown, ctx: AdapterContext): Input;           // 校验 + 归一化；违规抛 AdapterContractError('invalid_request', field)
  supports(input: Input, ctx: AdapterContext): boolean;          // 该上游实例能否承接（模型 / 音色 / 代际）
  buildRequest(input: Input, ctx: AdapterContext): BuiltRequest;
  interpretResponse(res: AdapterResponse, input: Input, ctx: AdapterContext): Output;   // 抛 AdapterContractError('invalid_provider_response')
  interpretPoll?(res: AdapterResponse, ctx: AdapterContext): PollOutcome;               // 仅异步能力
  buildPoll?(taskId: string, ctx: AdapterContext): BuiltRequest;                        // 仅异步能力
}
```

- 注册表 `adapters/registry.ts`：`preset id → adapter`，**`presets.ts` 里每个预设必须有对应适配器**（AC-2 交叉断言 6 个预设 ↔ 6 个适配器一一对应，缺一即红）。
- 预设声明（`presets.ts`，一个常量数组）：`{ id, capabilityId, labelKey, defaultBaseUrl, authStyle, verifyLevel, probe: ProbeRecipe, params: ParamField[], assetHostSuffixes, downloadLocationPath?, docsUrl }`
（`downloadLocationPath` 仅 Unsplash 声明，见 §5.8.1 ⑤；没声明的预设忽略 `downloadLocation`）；
  `ParamField = { name, kind: 'text'|'choice', labelKey, required, default?, choices?, pattern? }`——**控制台表单完全由它渲染**。
**六个预设的静态声明**（`presets.ts` 逐字照抄；端点 = `base_url` + `path`，经 `joinUpstreamUrl` 拼接）：

| preset | 能力 | 默认 `base_url` · `path` | 认证形态 | 预设参数（`ParamField`） |
|---|---|---|---|---|
| `ark-seedream` | `ai_image` | `https://ark.cn-beijing.volces.com` · `/api/v3/images/generations` | `Authorization: Bearer <key>` | `defaultModel`（text，默认 `doubao-seedream-5-0-260128`，模型 id 正则） |
| `ark-seedance` | `ai_video` | 同上 · `/api/v3/contents/generations/tasks`（创建）/ `…/{id}`（轮询） | `Authorization: Bearer <key>` | `defaultModel`（choice：`VIDEO_MODEL_IDS` ∪ `custom`，默认 `doubao-seedance-2-0-260128`）· `customModel`（text，`validateCustomModel`）· `customProfile`（choice：`text_only` / `first_frame` / `seedance_2`，默认 `text_only`） |
| `volcano-tts` | `tts` | `https://openspeech.bytedance.com` · `/api/v3/tts/unidirectional` | `X-Api-Key` + `X-Api-Resource-Id` + `X-Api-Connect-Id` | `resourceId`（choice：`seed-tts-2.0`（默认）/ `seed-tts-1.0` / `seed-tts-1.0-concurr`）· `defaultVoice`（text，可空，音色 id 正则） |
| `unsplash` | `image_search` | `https://api.unsplash.com` · `/search/photos` | `Authorization: Client-ID <key>` + `Accept-Version: v1` | 无 |
| `pexels` | `video_search` | `https://api.pexels.com` · `/videos/search` | `Authorization: <裸 key>` | 无 |
| `freesound` | `audio_search` | `https://freesound.org/apiv2` · `/search/text/` | `Authorization: Token <key>` | 无 |

`assetHostSuffixes`（`ingest` 白名单，只列检索三家）：Unsplash `images.unsplash.com` / `plus.unsplash.com`；Pexels `videos.pexels.com` / `images.pexels.com`；
Freesound `freesound.org` / `cdn.freesound.org`。`customModel` 仅在 `defaultModel = custom` 时必填。

- **加第二家上游的配方（README 新增一节，也是评审时检验「多上游」是否名副其实的标尺）**：
  ① 新建 `adapters/<vendor>-<capability>.ts` 实现 `CapabilityAdapter`；② 在 `adapters/registry.ts` 与 `presets.ts` 各加一行；
  ③ 在预设里写探针配方；④ 补 `tests/unit/media/adapters/<vendor>.test.ts`（用真实响应样本做契约夹具）与两个语言的 `preset.<id>.*` 词条。
  **不改 DB、不改网关、不改控制台**——预设表驱动的表单与探针自动覆盖。

### 5.7 四条编排路径

所有路径共享 `gateway/attempt.ts` 的 `runAttempts()`（§5.9 给出循环与终止条件）。门面统一入口：
`authorizeMediaCaller` → `authorizeCapabilityAccess` → `parseJsonBody(MEDIA_REQUEST_MAX_BYTES)` → 路径函数 → 信封；
**配额在 `authorizeCapabilityAccess` 里预占、路径函数结束时确认或释放**（`try/finally`，异常路径也释放）。

#### A. 同步生成（`ai_image`）

```
count = 1..4 次相互独立的单图上游调用（并发 ≤ 2），每次：
  runAttempts(provider × credential × node) → adapter.interpretResponse → { remoteUrl }
  → storeAssetFromRemote(remoteUrl)            // 下载 + 落盘 + 写 media_assets，必须在本请求内完成（URL 有时效）
全部结束后：
  成功 k 张：200 { data: { assets[k], failed: count-k, errors?: [{code,message}], model, latencyMs } }   // 不回传上游实例名（§5.14）
  k = 0：按第一个失败映射 HTTP（§5.9 末表）
  配额：释放 (count - k) 个单位；写**一行** request_logs（status 200 / 失败状态，attempts = 总上游调用数）
```

`referenceImage`（对应上游 `image` 字段）：`http(s)` URL 一律过 `validateRemoteUrl(url, {allowPrivate:false})`；`data:image/(png|jpeg|webp);base64,…`
解码后 ≤ `MEDIA_REQUEST_MAX_BYTES_MB`，并用魔数嗅探确认与声明一致（L-5：上一轮视频参考帧漏过守卫，`http://169.254.169.254/…` 被原样转发给上游）。

**第三种形态：本站资产引用（RV-10）**。「用我刚生成的图当参考图 / 视频首帧」是 Seedance 与 Seedream 最主要的工作流，
而资产 URL 是需要鉴权的**相对路径**（`/api/v1/media/assets/{id}`），ARK 取不到；让成员先下载再重新上传既违背「顶级产品」，也会撞 8 MiB 的请求体上限。
规则（**不新增字段**）：所有「参考图 / 帧图」入参（`referenceImage` / `firstFrameUrl` / `lastFrameUrl` / `referenceImageUrls[]`）若匹配
`^/api/v1/media/assets/([0-9a-f-]{36})$`，网关把它当**本站资产引用**：`ownsRecord(caller, asset)`（他人 / 不存在 → 400 `invalid_request`，**不是 404**——这是请求字段而不是被访问的资源，
且不泄漏存在性）→ `kind = 'image'` → 读文件转成 `data:` URI 发给上游（体积 ≤ 常量 `REFERENCE_INLINE_MAX_BYTES`（8 MiB，**不是**环境变量，不计入附录 C 的数量），超限 → 400 `invalid_request`，message 指出字段）。
这一步发生在 SSRF 守卫**之前**且完全不触网；任何**不匹配**该模式的相对路径一律按「非法 URL」拒绝。Studio 的「用作参考图 / 首帧」按钮直接把 `asset.url` 填进去。
引用解析出的 `data:` URI 与上一条同样**不进** `params_json`（落库的是 `{type:'asset', id}`）。
**部分成功是 200**：`failed > 0` 时 Studio 显示「2/3 张成功」并给重试按钮；`errors[].code` 取自 §7.5。

#### B. 异步生成（`ai_video`）

```
1–2 同 A（认证 + 裁决）；3. normalize → supports 过滤 → runAttempts 发送创建请求 → interpretResponse 得 upstreamTaskId
4. 写 media_jobs(status='queued', provider_id, credential_id, upstream_task_id, params_json(≤8KiB，不含 base64),
                deadline_at = now + MEDIA_VIDEO_TIMEOUT_MINUTES, next_poll_at = now + 2s)；写 request_logs（job_id）
5. 202 { data: { job } }
```

轮询**双触发**：**被动**（`GET /jobs/{id}` 发现 `next_poll_at <= now` 顺手探一次）与**主动**（`jobs/scheduler.ts` 进程内单例）。
认领用一条条件 `UPDATE media_jobs SET next_poll_at = :lease, updated_at = :now WHERE id=? AND status IN ('queued','running') AND next_poll_at <= :now`，判 `changes === 1`。
**`SET next_poll_at = :lease` 是「单赢家」成立的前提（RV-5）**：v1 只写了 `WHERE` 没写 `SET`，而认领条件恰恰是 `next_poll_at <= now`——
不把它推到未来，第二个 tick 的同一条 `UPDATE` 照样命中，「只有一个赢家」就是假的，同一个任务会被并发轮询 / 重复下载。
租约 `leaseMs = max(provider.timeout_ms, 120 s) + 60 s`；进入 `phase=downloading` 时把租约续到 10 分钟（大文件下载远超一次轮询）；
进程崩溃在轮询中途 → 租约到期后自然被重新认领（无需任何恢复任务），下载靠内容寻址幂等。
每次轮询：`adapter.buildPoll` → `sendThroughPlan`（**走出网**）→ `interpretPoll`。**轮询用哪把凭证**：先用 `media_jobs.credential_id` 那一把
（**即使它已被停用或在冷却中**——停用意味着「别再接新活」，不意味着「放弃已付费的在途任务」；上游实例被停用同理——只有**删除**上游才终止轮询，而删除事务已先把它的活跃任务置 `cancelled`；凭证行已删除则跳过），再按 `selectCapabilityCredentialOrder` 的顺序试其余的。
轮询结果与状态迁移如下（表的最后三行与表后的「条件写」规则是 v2 补齐的「轮询自身失败」与迁移保护）：

| 上游 `status` | job.status · phase | error_code |
|---|---|---|
| `queued` | `queued` · `queued`（`next_poll_at = now + backoff`） | — |
| `running` | `running` · `generating` | — |
| `succeeded` + `content.video_url` | 先置 `phase=downloading`（条件 UPDATE），下载成功后 `succeeded` · `ready`，写 `asset_id` | — |
| `succeeded` 无 URL | `failed` | `invalid_provider_response` |
| `failed` / `cancelled` / `canceled` / `error` | `failed` | `upstream_generation_failed` |
| `expired` / `timeout` | `expired` | `upstream_task_expired` |
| 下载 / 嗅探失败（重试 3 次后） | `failed` | `asset_download_failed` |
| `now > deadline_at` | `expired` | `local_deadline_exceeded` |
| 创建请求「提交不确定」 | `failed` | `submission_unknown` |
| **轮询本身瞬时失败**（网络 / 超时 / 5xx / 408 / 429） | 状态与阶段**不变**；`poll_count += 1`、`next_poll_at = now + backoff`（429 读 `Retry-After`）；**不写** `error_code`，也不延长 `deadline_at` | —（持续失败直到 `deadline_at` 自然落入上面的 `local_deadline_exceeded`） |
| **轮询 401 / 403**（凭证被撤销 / 无权） | 本次轮询换池里下一把凭证重试；全部失败按「瞬时失败」处理，**不**因此判任务失败（任务在上游仍活着） | — |
| **轮询 404**（该账号下没有这个 task id） | 先换下一把凭证（任务可能创建于同上游的另一个账号）；**全部**凭证都 404 → `expired` | `upstream_task_expired` |

**完成写入必须是条件写，且与取消互斥（RV-5）**：「下载完成 → `succeeded`」与用户 / 管理员的「取消」都是对非终态行的条件 `UPDATE`，谁先到谁赢，**取消不得被迟到的完成覆盖**。
落地顺序：下载进 `<random>.part` → 事务内「插入 `media_assets` 行 + `UPDATE media_jobs SET status='succeeded', phase='ready', asset_id=? WHERE id=? AND status IN ('queued','running')`」，
`changes === 0`（已被取消 / 过期）→ **回滚整个事务**（不留资产行），并在 sha 互斥内对该文件做一次「无活行才 `unlink`」（§5.8.2），避免孤儿文件。
`phase=downloading` 的置位同样是条件 `UPDATE`。

退避 `min(2 s × 2^pollCount, 30 s)`。**调度器**：`setTimeout` 链 + `unref()`，有活跃任务 2 s 一拍、空闲 30 s；每拍先做**有界回收**
`expireOverdueJobs(now, limit=50)`（L-9：「到点迁移」若只写在轮询路径里，没人查询的任务会永远停在 `queued` / `running`，
还会把心跳钉死在 2 s 档），再 `claim` 并轮询到期任务（并发 ≤ 4）；同拍顺带每小时一次 `purgeExpiredAssets()` 与 `pruneOldJobs()`。
`instrumentation.ts` 的 **nodejs 正分支**里启动（`MEDIA_JOBS=off` 则不启；必须保持既有的「正向 if + 动态 import」形态，见 README 的 dev 注意事项，
调度器模块不得静态 import `node:*`，用 `alerts/node-builtins.ts`）。

**取消**：只对非终态生效（条件 UPDATE → `cancelled`），响应 `202 { data: { job, upstreamStillRunning: true, notice } }`；终态 → `409 job_already_finished`。
取消**不**触达上游（没有取消接口），也不退额。成员取消他人任务 → 404（`allUsers: caller.isAdmin` 作为内核层的第二道闸，路由层的预检是第一道；L-1 的纵深）。

#### C. 流式生成（`tts`）

`response ∈ {'url', 'stream'}`，默认 `'url'`。Studio 固定走 `'url'`（`transport.ts` 只会 `JSON.parse`，全站唯一 `fetch`，不为二进制开第二条路）。

- `'url'`：缓冲全部帧 → 拼接 → 落资产 → `200 { data: { asset, voice, durationMs? } }`；任何失败都是 JSON 信封。
- `'stream'`：先**读到第一个成功音频帧**才发响应头（首帧**之前**失败 → 正常 JSON 错误信封，含重试 / 换 Key 的全部语义）；
  首帧**之后**失败 → 只能 `controller.error()` 断流，客户端看到的是截断的下载。**不使用** `x-media-truncated` 之类响应头
  （头在第一个字节之前就发出去了，HTTP 上做不到；L-10）。需要确定性错误码与完整长度的调用方用 `'url'`。
  `'stream'` 不落资产、不写 `media_assets`；日志在流结束时写一行（成功 `status 200`；中途失败 `status 200` + `error='stream_truncated'`）。
- `text` 为空 / 全空白 → 400 `invalid_request`；`text.length > MEDIA_TTS_MAX_CHARS` → 400 `text_too_long`。

#### D. 检索（三路）

`POST /api/v1/media/search/{images|videos|sounds}`，body `{ query, cursor?, perPage?, …filters }`。
- 第一页按 `position` 依次尝试上游（failover）；**续页的 `cursor` 绑定产出它的上游**（编码 `{v:1, p:<providerId>, page:n}` 的 base64url），
  续页只打该上游、该上游内换 Key；该上游已停用 / 不属于本能力 → `400 invalid_cursor`（换一家等于换结果集，页码语义会错乱）。
  `cursor` 不做签名（单页游标的攻击面不足以换来签名密钥管理，§14 登记）。
- 统一返回 `{ data: { items[], total, hasMore, nextCursor, attribution } }`；`attribution = { source, text, url }` **必填**（三家 ToS 都要求署名）。
  `items[]` 的归一化形状：

| 能力 | item |
|---|---|
| `image_search` | `{ id, description, width, height, color, thumbUrl, previewUrl, downloadUrl, author:{name,url}, pageUrl, downloadLocation? }`（`thumb`/`small` → `thumbUrl`，`regular` → `previewUrl`，`full` → `downloadUrl`） |
| `video_search` | `{ id, width, height, durationMs, thumbUrl, previewUrl, downloadUrl, author:{name,url}, pageUrl }`（文件由 `selectPexelsVideoFile` 选出） |
| `audio_search` | `{ id, name, description, durationMs, tags[], license, author:{name,url}, previewUrl, downloadUrl, waveformUrl?, pageUrl, sizeBytes?, channels?, sampleRate? }`（`previewUrl` / `downloadUrl` 同为 `preview-hq-mp3`，回退 `lq`） |

- **检索结果不落资产库**（法律面 + 成本面）；要保存走 `POST /media/ingest`（§5.8）。
- 翻页参数必须真的传到适配器：`GatewayOptions.adapterParams` 由 `searchCapability()` 填入本次的 `page` / `cursor`（L-11：上一轮适配器从 `ctx.params`
  读页码而 `ctx.params` 只由上游行填充，于是 Unsplash / Freesound 永远停在第一页，`nextCursor` 恒为第 2 页）。AC-6 用「翻到第 3 页」钉死。

### 5.8 资产库

- 根目录 `MEDIA_ASSETS_DIR`（默认 `./data/media`），路径 `<root>/<sha[0:2]>/<sha[2:4]>/<sha256>.<ext>`（**内容寻址**，扩展名由**嗅探出的** MIME 决定）。
- **落盘流式**：写 `<sha>.part`（实为先写 `<random>.part`，算完 sha 再 rename）边写边算 sha256；已写入字节超 `MEDIA_ASSET_MAX_BYTES_MB`（默认 256）立即 abort 并删临时文件，
  上限按**已写入字节**判定，**不采信** `content-length`。下载也走 `sendThroughPlan`（出网）。
- **MIME**：优先上游 `content-type`，再**魔数嗅探**（PNG / JPEG / WebP / GIF / MP4（`ftyp`）/ WebM / MP3（`ID3` 或帧同步）/ WAV（`RIFF…WAVE`）/ Ogg）；
  两者矛盾且嗅探出确定类型 → 失败；**绝不信任上游给的扩展名**。白名单外（含 SVG / HTML）一律拒绝 → `415 unsupported_media`。
  响应头恒带 `X-Content-Type-Options: nosniff`。
- **读取** `GET /api/v1/media/assets/{id}`：Key **或会话 Cookie**；支持 `Range`（206 + `Content-Range` / `Accept-Ranges: bytes`，
  `<video>` 拖动进度条靠它）、`ETag: "<sha256>"`（`If-None-Match` → 304）、`Cache-Control: private, max-age=3600`、
  `Content-Disposition: inline; filename="<id>.<ext>"`。
- **`Range` 的边界（RV-21）**：只支持**单区间**（`bytes=a-b` / `a-` / `-n`）；区间越界 → `416` + `Content-Range: bytes */<size>`；多区间或语法非法的 `Range` 头一律**忽略**并回 `200` 整体（RFC 9110 允许）；
  流式读文件，客户端中途断开要销毁读流（避免句柄泄漏）。
- **可见性**：一律经 `ownsRecord`（§5.2）：有主 → 本人或 admin（`isAdmin`，L-1）；无主（系统级 Key 产生）→ 仅该 Key（`owner_api_key_id`）或 admin（RV-13：**不再**「登录者均可读」）。**越权一律 404**，
  **包括 `DELETE`**：上一轮 `DELETE` 丢弃了 `softDeleteAsset()` 的返回值、恒回 204，别人的资产得到「删除成功」而实际没动，
  同时未知 id 是 404，这条端点反而成了存在性预言机（L-6）。规则：先 `canDeleteAsset`，他人 / 系统资产 → 404；自己且已删 → 204（幂等）。**删除成功时文件即时回收（无其他行引用时），见 §5.8.2 规则 3（RW-3）。**

#### 5.8.1 SSRF 守卫（`adapters/url-guard.ts`，**所有**「要网关去 fetch 一个不是自己拼出来的 URL」都过它）

适用的**五类**URL（上一轮只守了一类，另三类是评审与 Review 里陆续补的，**第五类是 v2 评审补的**）：① 上游响应里给的产物 URL；② `ingest.sourceUrl`；
③ 客户端传的参考图 URL（`referenceImage` / `firstFrameUrl` / `lastFrameUrl` / `referenceImageUrls`，这些虽由上游去取，仍不得指向内网；本站资产引用见 §5.7.A，不触网）；
④ 管理员填的 `base_url`；**⑤ `ingest.downloadLocation`（RV-1，P0）**。其中 ① 与 ④ 受 `MEDIA_ALLOW_PRIVATE_UPSTREAM=on` 控制（默认 off；仅供本地桩 / 集成测试，
因为桩上游与桩 CDN 都在 `127.0.0.1`）；**② ③ ⑤ 的私网拒绝是常量**，与该开关无关（客户端是不可信方，开关只属于运维）。

> **⑤ 为什么是 P0（RV-1）**：`downloadLocation` 是**客户端在请求体里给的 URL**，而 §5.8.3 要求网关「带该上游的 Key」去 `GET` 它——
> 一个成员传 `downloadLocation: "https://attacker.example/x"`，网关就会把管理员配置的 Unsplash `Authorization: Client-ID <key>` 原样发给攻击者：**凭证外泄**，
> 比 SSRF 更糟（密钥是管理员的，成员本不该有）。v1 的四类清单里没有它，因为它「只是个尽力而为的 ToS 回调」。
> 规则（缺一不可）：**附带凭证的出站请求，目标必须是该预设自己的 `base_url` 同源**，而不是「过了 `validateRemoteUrl` 就行」：
> ① 解析后 `origin`（scheme + 小写 host + 端口）**严格等于**命中上游 `base_url` 的 `origin`；② 路径匹配预设声明的 `downloadLocationPath`
> （Unsplash：`^/photos/[A-Za-z0-9_-]{1,64}/download$`；其余预设没有该字段 → 直接忽略该入参）；③ 查询串 ≤ 512 字符；④ 随后仍过 `validateRemoteUrl` 与出网计划；
> ⑤ `redirect: 'manual'` 且**不跟随**（一跳也不跟：带 Key 的请求不得被 30x 引到别处）。任一不满足 → 整个 `ingest` 请求 `400 invalid_request`（字段 `downloadLocation`），
> **不是**「忽略并继续」——静默忽略会掩盖攻击探测。通用原则写进铁律 3 的推论：**网关永远不把凭证发往任何一个不是由 `base_url` 派生出来的 URL**。

`validateRemoteUrl(url, { allowPrivate })`：仅 `http` / `https`；无 userinfo；端口 1–65535；无空白 / 控制字符 / 反斜杠；
拒 `localhost`、`*.localhost`、纯数字 / 十六进制 / 八进制主机；IP 字面量用 `isBlockedAddress` 判（含 `127.0.0.1`、`169.254.169.254`、
`10/8`、`172.16/12`、`192.168/16`、`::1`、`fc00::/7`、`[::ffff:127.0.0.1]`）。下载路径再加：
`dns.lookup(host, {all:true})` 的**每个**地址都得过 `isBlockedAddress`（经机场节点出网时 DNS 在节点侧解析，本地判定只是第一道）；
`redirect: 'manual'`，最多手工 **3** 跳，**每一跳重新过全部校验**且只允许**同 host**。
`ingest.sourceUrl` 额外要求 host 命中某个**已启用检索上游预设**的 `assetHostSuffixes`（Unsplash / Pexels / Freesound 的 CDN；
**匹配语义（RV-22）**：对 `new URL(...).hostname` 做小写 + IDNA 归一化后，`host === s || host.endsWith('.' + s)`，**严禁**裸 `endsWith(s)` / `includes(s)`——
否则 `evilimages.unsplash.com`、`images.unsplash.com.attacker.net` 之类都会过）——
**ingest 是「保存检索结果」，不是通用下载器**，否则网关就成了免费的任意 URL 存储与代理；上游响应里的产物 URL 不做 host 白名单
（ARK 换 CDN 域名不应造成整面故障），靠上面的守卫兜底。残留风险（DNS rebinding 的 TOCTOU 窗口）登记在 R-9。

#### 5.8.2 内容寻址与删除的冲突（引用计数）

同一张图被两个用户各生成一次 = 两行 `media_assets`、**一个文件**；任一行被物理删都会让另一个用户当场 404（L-17）。规则：
1. 删除恒为**软删**（写 `deleted_at`，行保留到宽限期满，供审计与引用计数）；
2. 物理 `unlink` 只在「同一 `sha256` 已无**其他行**引用」时发生——**其他行包括宽限期内的软删行，不只是活行**（IM-14）；显式删除时「被删的这一行」自己不算引用（RW-3，见下）。
   **计数与行变更在同一事务里判定**；
3. **（RW-3 改写）两条删除路径，宽限期只留给其中一条**：
   - **显式删除**（成员 `DELETE /assets/{id}`、管理员 `DELETE /media-assets/{id}`）在 `withShaLock(sha)` 内：事务里软删该行并判定无其他行引用，**提交后立即 `unlink`**
     （`ENOENT` 视为成功；其它失败只 `console.warn`——行已软删，`purge` 在该行被物理删、引用归零时会再 `unlink` 一次，所以失败可自愈）；
     仍被其他行引用（别的用户生成了同一份字节）则文件保留，删除者的占用立即释放——这是对的，那份文件不再记在他名下；
   - **保留期到期**的软删（`softDeleteExpiredAssets`）仍走 `MEDIA_PURGE_GRACE_DAYS`（默认 7）宽限期，期满才删行并 `unlink`。
   理由：宽限期的初衷是「误删找回窗口」，但**全仓库没有任何恢复入口**（恢复只能手改数据库），对显式删除它没有产品价值，却让存储记账与磁盘脱钩——
   `sumUserBytes` 只算 `deleted_at IS NULL`（删完立刻腾出额度），文件却要再占 7 天；`ingest → 删除 → ingest` 的循环只受检索日额度约束（出厂 200 次 / 日），
   7 天内可把磁盘堆到远超 `MEDIA_USER_STORAGE_MB`（附录 D-19，v2 的 R-4 因此被绕过）。到期软删没有用户驱动的循环，保留宽限期无害。
   `storeAsset` 判断「文件已在」看的是**文件系统**（`isRegularFile`）而不是「有没有同 sha 的行」，所以「立即回收后同一份字节被再次写入」会正常重新落盘；AC-33 钉住这一条；
4. 单进程内 `storeAsset`、显式删除与 `purge` 共用一个**按 sha 的异步互斥**（避免 `unlink` 与「检查无引用」之间，另一个请求恰好为同 sha 插入了新行）；
5. `POST /api/admin/media-assets/purge` 的报告把 `softDeleted` / `rowsRemoved` / `filesRemoved` 分开返回。

保留期：图像 / 视频 `MEDIA_ASSET_RETENTION_DAYS`（30），音频 `MEDIA_AUDIO_RETENTION_DAYS`（7），`0` = 永久；管理员实测产物 24 h；
`expires_at` 在写入时算好，purge 只按它扫。`persist:false`（保留给二期 Playground）**本期不做**。

#### 5.8.3 `ingest`（保存检索结果到「我的资产」）

`POST /api/v1/media/ingest { sourceUrl, attribution?, downloadLocation? }` → `201 { data: { asset } }`。流程：认证 → 裁决（能力取决于嗅探出的 kind，
**但**调用前只知道 host，所以按 host 命中的预设反查 capability，用该能力走开关 / 档位 / 配额（`search` 单位）闸）→ 守卫 → 下载（走命中上游的出网计划）→ 嗅探 → 落盘 → 写行（`origin='ingest'`，`attribution_json` 原样保存）。
`downloadLocation`（Unsplash 的 `links.download_location`）存在时，**先过 §5.8.1 ⑤ 的同源 + 路径校验（不通过整个请求 400，RV-1）**，通过后才**尽力而为**地 `GET` 一次（带该上游的 Key、不跟随重定向）以满足其 ToS，
调用本身失败只记 warn、不影响 ingest。

**`attribution` 入参必须校验（RV-12）**：v1 的「原样保存」会把客户端给的任意 JSON 存进 `attribution_json`，随后在管理台「资产」页签与 Studio 里渲染——
`url: "javascript:…"` 就是一个投向管理员的存储型 XSS 载体（React 虽会拦 `javascript:` href，不能把安全押在渲染层的最后一道）。规则：
`attribution` 只接受 `{ source?, text?, url? }`，`source` **不取客户端值**（由命中的预设推出：`unsplash` / `pexels` / `freesound`），`text` ≤ 200 字符且去控制字符，
`url` 必须是 `http` / `https` 且 ≤ 512 字符，其余字段一律丢弃；校验失败 → 400 `invalid_request`（字段 `attribution`）。渲染端对 `url` 再做一次协议白名单（深度防御）。
**容量上限（RV-11）**：`ingest` 在下载前后各检查一次「该用户已用存储」（见 §5.8.4）。

#### 5.8.4 每用户存储上限（RV-11）

R-4 只用「保留期 + 单文件 256 MiB」约束磁盘，没有**每用户累计**上限。数一下最坏情况：`ingest` 走的是检索配额（出厂 200 次 / 日），
Pexels 一个 720p 文件常有几十 MB，一个成员一天就能入库 200 × 数十 MB = 数 GB，30 天保留期内线性堆积；**配额管的是调用次数，不是字节**。
规则：新增 `MEDIA_USER_STORAGE_MB`（默认 `2048`，范围 0–1048576，`0` = 不限，附录 C 第 17 个变量）。
「已用」= 该用户（`user_id`）`deleted_at IS NULL` 的 `media_assets.bytes` 之和（走 `idx_media_assets_user`，一条聚合 SQL；**同 sha 的多行各算各的**——引用计数只管物理文件，不管配额记账）。
判定点两处：① 下载**前**用上游 `Content-Length`（若有）做一次预判，超限直接拒绝、不下载；② 落盘**后**（已知真实字节数）在写 `media_assets` 行的同一事务里再判一次——
超限 → 删临时文件、不写行、`413 storage_quota_exceeded`（message 写明「已用 / 上限」与「到『我的产物』删除不需要的文件」）。
生成类路径（`ai_image` / `ai_video` / `tts`）同样走②（付费产物已经产生，**但**超限时不能静默丢弃：返回 `413 storage_quota_exceeded` 而上游已计费，是已知取舍，
文案明确提示；默认 2 GiB 对每日 20 张图 + 5 条视频的出厂额度而言需要约 2 周才会触顶，且保留期会滚动回收）。
`admin` 角色免上限（与免配额同口径）；系统级 Key（`user_id` 为空）按 `owner_api_key_id` 聚合。
**显式删除即时回收文件（§5.8.2 规则 3，RW-3），所以「已用」与磁盘占用一致**——v2 的「删完立刻腾额度、文件再留 7 天」会让这条上限被 `ingest → 删除` 循环绕过。管理台「资产」页签的顶部总占用旁，按用户列出占用 Top 10（只读，帮助管理员定位大户）。

### 5.9 `runAttempts()` 与分类器

```
runAttempts({ capability, candidates, buildCall, interpret, signal, idempotent }):
  for provider in candidates (≤ MEDIA_MAX_PROVIDER_ATTEMPTS)                         // position 序
    plan  = resolveEgressPlan({kind:'capability', id: provider.id})                  // 池空且 allowDirectFallback=0 → EgressError（绝不悄悄直连）
    order = selectCapabilityCredentialOrder(provider.id, now)                        // orderCredentials；round-robin 每请求每上游只推进一次游标
    for credential in order (≤ provider.key_max_attempts)
      secret = openCapabilityCredential(credential.id)                               // 解密失败 → 记该凭证 error，换下一把
      sent   = sendThroughPlan({ plan, callIndex, sendOnce: attempt => upstreamFetch(url, init,
                 { egress: attempt, signal: attemptSignal(signal, provider.timeout_ms), timeoutMs: provider.timeout_ms }) })
                                                                                     // attemptSignal = AbortSignal.any([caller, timeout])；读体也在其内（铁律 3）
      noteAttempt(credential.id)                                                     // 软 RPM 记账
      verdict = classifyCapabilityOutcome({ preset, status, bodyPeek(≤8KiB), networkPhase, idempotent })
      bookCapabilityOutcome(credential, verdict, source:'traffic')                   // 只记「该由凭证负责」的结果
      switch verdict.retry: none → return failure; credential → continue; provider → break; node → (sendThroughPlan 已处理)
    // 出网整体失败（EgressError）：不怪凭证；换下一个 provider
    // —— 唯一的例外（RW-2）：EgressError.requestSent 且调用不幂等 → 终止，submission_unknown，不换 provider（见下「出网层的『已发出』」）
  return GatewayFailure(lastVerdict)
```

终止条件：总上游调用数 ≤ `MEDIA_MAX_PROVIDER_ATTEMPTS × provider.key_max_attempts`（节点重试另计，受 `AIRPORT_MAX_NODE_ATTEMPTS`）；
每次调用的日志列 `credential_attempts`（凭证级）、`attempts`（provider 级）、`egress_attempts`（节点级）分别累计。

**实现形状（满足项目 Clean Code 阈值，RV-23）**：上面的伪代码是三层循环加 `switch`，直接写成一个函数会越过「圈复杂度 ≤ 10 / 嵌套 ≤ 4 / 单函数 ≤ 60 行」。
`gateway/attempt.ts` 固定拆成三个函数：`runAttempts`（遍历 provider、汇总终止条件）→ `tryProvider`（解析出网计划、遍历凭证）→
`tryCredential`（一次上游调用 + 分类 + 记账，返回判决）；`switch (verdict.retry)` 改成 `Record<RetryKind, Next>` 查找表。
这是铁律 2 的一部分：循环**只写一遍**，但「一遍」不等于「一个函数」。

`classifyCapabilityOutcome` 返回 `{ failure, retry, kind, retryAfterMs? }`，`retry ∈ none | credential | provider | node`
（一个布尔的 `retryable` 表达不了「该换谁」）：

| 条件 | failure | retry | 记到凭证（`kind`） |
|---|---|---|---|
| 2xx | — | — | `ok` |
| 400 / 403 / 404 且 body 命中「未开通」特征（`not activated` / `not_entitled` / `permission` / ARK 的 403） | `not_entitled` | `credential` | `model_denied`（**不记账**，该 Key 没错，只是不能用这个模型） |
| 400 / 422 且 body 命中审核特征（`sensitive` / `moderation` / `content_policy` / `违规` / `敏感`） | `content_rejected` | `none` | `request`（不记账） |
| 400 / 422 其他 | `invalid_request` | `none` | `request` |
| 401 | `invalid_credentials` | `credential` | `invalid` |
| 403 | `invalid_credentials`（**Unsplash 的 403 = `rate_limited`**） | `credential` | `invalid`（Unsplash：`rate_limited`） |
| 402 / body 命中余额不足特征（复用 `isQuotaOrBillingProblem`） | `quota_exhausted` | `credential` | `exhausted` |
| 404 | `upstream_misconfigured` | `none` | `request` |
| 408 / 425 | `timeout` | `provider` | `error` |
| 429 | `rate_limited`（读 `Retry-After`） | `credential` | `rate_limited` |
| 500 / 503，或**幂等**请求的任意 5xx | `upstream_error` | `provider` | `error` |
| **不幂等**付费 POST 的 502 / 504（网关 / 代理层报错，**无法证明上游没有开工**，RV-4） | `submission_unknown` | **`none`** | 不记账 |
| 网络错误，**可证明未送达**（`ENOTFOUND` / `EAI_AGAIN` / `ECONNREFUSED` / `ENETUNREACH` / TLS 握手失败） | `unreachable` | `node`（计划里还有别的节点）否则 `provider` | 不记账 |
| 网络错误，**不确定是否已送达**（读超时 / 连接被重置），请求**幂等**（检索 GET、轮询 GET） | `timeout` | `provider` | `error` |
| 同上，但请求**不幂等**（`ai_image` / `ai_video` / `tts` 的付费 POST） | `submission_unknown` | **`none`** | 不记账 |
| **经机场节点**时出网层报错，且**请求体已交给操作系统发送**（`EgressError.requestSent`，RW-2），请求**不幂等** | `submission_unknown` | **`none`**（既不换节点，也**不换 provider**） | 不记账；节点健康照常记失败 |
| 经机场节点时出网层报错，但**请求体尚未发出**（隧道 / 握手 / 拨号阶段），或请求幂等 | `unreachable` | `node`（计划里还有别的节点）否则 `provider` | 不记账 |

其中所有 **`submission_unknown` 行**（不幂等的不确定送达、502 / 504、经节点已发出）是**稳健性的关键**（Ecliptrix 的 `generation_submission_unknown` 同款）：付费 POST 在「已发出、没回应」时——**含 502 / 504 这类由网关 / 代理层给出的响应**
（它们只说明「中间层没等到上游」，不说明上游没开工；500 / 503 是上游自己明确拒绝，仍可换 Key / 上游）——上游**可能已经开工并计费**，
换 Key / 换上游重试会重复扣费。此时 `ai_video` 的 job 直接 `failed` + `submission_unknown`（界面说「提交结果未知，请先到上游控制台确认再重试」），
`ai_image` / `tts` 回 `502 upstream_unavailable`，**不自动重试**。

**出网层的「已发出」（RW-2，v3 修订，P1）**。v2 把「不确定送达」只落在直连路径的网络错误分类上，漏了**经机场节点**的路径：
`egress/dialer/request.ts` 把请求体写完**之后**才发生的错误（`ECONNRESET`、`socket hang up`、`egress request timed out` 的空闲超时）与拨号 / 握手阶段的错误
**一律**包成 `EgressError`，`egress/attempts.ts` 的 `sendThroughPlan` 对任何 `EgressError` 换下一个节点重发同一个请求，`runAttempts` 再把整体失败的 `EgressError` 归到「换下一个 provider」——
于是一次「发完被节点掐断」的付费 POST，会被**重发给另一个节点、再重发给另一个上游实例**，R-1 的承诺（付费 POST 恰好 1 次上游调用）在这条路径上不成立，而 v2 的 AC-24 只测了直连。
规则：
1. **「已发出」是出网层的事实，必须由出网层标出来。** `EgressError` 增可选字段 `requestSent: boolean`：`dialer/request.ts` 在 `ClientRequest` 的 `finish` 事件（请求体已交给操作系统发送）之后发生的错误置 `true`；
   `finish` 之前的任何失败（隧道 / SOCKS5 / TLS / 拨号 / 写入前断开）置 `false`——这些**证明**服务器没有收到完整请求，因而没有开工。
   「没收到完整请求 ⇒ 没开工」对带 `Content-Length` 的 JSON 体成立（服务器要读完请求才会处理）。
2. **`sendThroughPlan` 加入参 `retryAfterSend?: boolean`，缺省 `true` = 现状**（LLM 面三个调用者一个字节不变）。传 `false` 时，遇到 `requestSent === true` 的 `EgressError` **立即抛出**，不再换节点；
   节点健康照常 `recordEgressFailure`（节点确实掐断了连接），但不再往下一个节点走。
3. **`gateway/attempt.ts` 的 `tryCredential` 对不幂等调用传 `retryAfterSend: false`**；`failedCall` 收到 `requestSent === true` 且 `idempotent === false` 的 `EgressError` 时返回**终止性**判决
   `submission_unknown`（`retry: none`），**不得**再归到 `next: 'provider'`。幂等调用（检索 GET、轮询 GET）与 `requestSent !== true` 的 `EgressError` 保持现状：换节点、必要时换上游。
4. 这是对共享出网层的**纯增量**改动：`tests/unit/egress/**` 与 `tests/unit/egress-core/**` 一个不红是硬条件（AC-19 的口径），`retryAfterSend` 缺省时行为逐字节不变。
验收 **AC-32**（出网层的「已发出」与「未发出」各一组；整条路径上游调用数恰为 1）；落地 §15 W2-2。

**失败 → HTTP 映射**（`respondToMediaError` 的一部分）：

| 内部 failure | 状态码 · code |
|---|---|
| `invalid_request` | 400 · `invalid_request`（message 用 `redactPreview` 处理后的上游摘要） |
| `content_rejected` | 422 · `content_rejected`（可行动：「换个提示词」） |
| `rate_limited`（全部凭证都限流） | 429 · `upstream_rate_limited` + `Retry-After` |
| `invalid_credentials` / `quota_exhausted` / `not_entitled` / `upstream_misconfigured`（全部凭证 / 上游） | 503 · `capability_unavailable`（运维问题，对客户端措辞中性；管理台日志里是细分原因） |
| `upstream_error` / `timeout` / `unreachable` / `submission_unknown` | 502 · `upstream_unavailable`（超时：504 · `upstream_timeout`） |
| 出网计划耗尽（`EgressError`） | 503 · `egress_unavailable` |
| `invalid_provider_response`（缺字段 / 空音频 / 非法 task id） | 502 · `invalid_provider_response` |
| 产物下载 / 嗅探 / 超限失败 | 502 · `upstream_unavailable`（`AssetTooLargeError` → 413 · `asset_too_large`；`StorageQuotaExceededError` → 413 · `storage_quota_exceeded`（RV-11）；`unsupported_media` → 415） |

> **L-4**：上一轮 `respondToMediaError` 只认四个错误类，路由自己的 `readOneOf` 抛的 `MediaValidationError` 与资产下载抛的三个错误类全部漏成
> `500 internal_error`——「`{"size":"9999x9999"}` 这种纯客户端错误回 500」。规则：`respondToMediaError` 的**第一个分支**处理 `MediaValidationError`
> （自带 `code`，默认 `invalid_request`），其后每个错误类各一行；**兜底的 500 只留给真正未预期的异常**，且 AC 用「构造每个错误类 → 断言状态码」的表驱动用例钉住。

### 5.10 探针与实测（Live test）——「要有测试功能」的落地

三层，由浅到深，**每层的结果都是可行动的诊断**（outcome + 原因 + 下一步建议文案，不是一个 ✓ / ✗）：

1. **凭证探针**（零成本，`verifyLevel=free` 的预设）：§4.8 的配方，只打该预设**自己的**端点（不借别的能力的端点），经**该上游的出网计划**发出，
   因此「探针 ok」意味着「真实流量走同一条路也会通」。`outcome` 七值枚举；写 `last_checked_at`、按 §5.11 记账（`ok` 清冷却与连败；
   `invalid_credentials` → `invalid`；`rate_limited` → `rate_limited`；`not_entitled` / `unreachable` / `upstream_error` / `unverifiable` → **只动「最近检测」列，不改健康**，
   因为它们说明不了「Key 本身的好坏」）。同一凭证的在途探针去重（返回同一个 Promise）；全局节流 `MEDIA_PROBE_THROTTLE_MS`（5 s）：触发 → `429 probe_throttled` + `Retry-After`。
   探针**永不回显上游响应体**、**永不改 `enabled`**。
2. **上游探针**（`POST /api/admin/capability-providers/{id}/test` `{mode:'probe', credentialId?}`）：缺省取该上游**排序第一的可服务凭证**；没有凭证 → `400 no_credential`。
   结果写 `capability_providers.last_test_*`（`outcome` / `latencyMs` / `at` / `reason`），喂就绪度的 `degraded` 判定。
3. **实测 Live test**（`{mode:'live', credentialId?, confirmBilled?}`）：用该上游**真的走一遍完整编排路径**（同一个 `gateway`，`onlyProviderId` / `onlyCredentialId` 钉住），
   输入是**每能力一份写死的最小样例**：

| 能力 | 样例输入 | 计费 | 返回的 `preview` |
|---|---|---|---|
| `ai_image` | `prompt:'a red apple on a white table'`，`1024x1024`，`count:1` | 是 | `{ assetId }`（可在抽屉里直接显示） |
| `ai_video` | `prompt:'a calm lake at sunrise'`，4 s，`480p`，`16:9` | 是 | `{ jobId }`（异步；抽屉里轮询并内联播放） |
| `tts` | `text:'你好，这是一次测试。'`，默认音色 | 是（1 个千字单位） | `{ assetId }`（内联播放） |
| `image_search` / `video_search` / `audio_search` | `nature` / `nature` / `rain`，`perPage:3` | 否 | `{ items[3] }`（缩略图 / 试听） |

  **探针与实测绕过 §5.4 的全部闸门，并且可以作用于「还没启用」的东西（RV-14）**：自然的上线流程是「新建上游（先不启用）→ 贴 Key → 测试 → 通过再启用」，
  还有「能力总开关还关着时先把后端配通」。所以 `onlyProviderId` / `onlyCredentialId` 钉住的目标**不要求** `capabilities.enabled = 1`、`provider.enabled = 1`、`credential.enabled = 1`、
  不要求就绪度为 `ready`、不过档位闸、不占并发槽、不预占配额；它们仍然必须：过 `withAdmin`、过 `confirmBilled`、过探针节流、经**该上游的出网计划**、写一行日志。
  实现上：`runLiveTest` 直接调用 `gateway/attempt.ts` 的 `runAttempts`，传入只含该上游的 `candidates`，**不**经 `authorizeCapabilityAccess`；
  钉住的凭证即使 `enabled = 0` 或已过期也照测（测的就是「它能不能用」），但**已被删除**的凭证当然不行（404）。
  计费样例必须带 `confirmBilled:true`（界面是确认对话框「将产生真实费用」），否则 `400 confirm_required`；检索类免确认。
  实测**不计入配额**，但写一行 `request_logs`（`path` 为实测端点、`user_id` = 该管理员、`api_key_id` NULL）；产物 `origin='admin_test'`、`expires_at = now + 24h`。
  响应 `{ data: { ok, outcome?, failure?, latencyMs, credentialLabel, egress?: {nodeName}, preview?, error?: {code, message} } }`。
  **实测是 ARK 两个预设「模型是否真的开通」的唯一证明**（§4.8 的 `ok` 只证明 Key 有效），界面文案据此区分「密钥有效」与「已实测通过」两个徽章。

### 5.11 凭证池（`media/credentials/**`）

- **选择**：`selectCapabilityCredentialOrder(providerId, now)` = 读 `capability_credentials` 中 `enabled=1 AND (expires_at IS NULL OR expires_at > now)` 的 stub
  → `orderCredentials({stubs, strategy, cursor, now, load})`（四档：normal / backoff / observation / cooling；冷却中的只**重排不移除**，所以全池冷却也照样服务）。
  `round-robin` 的游标存 `capability_providers.key_cursor`，**每请求每上游推进一次**，读与推进在同一个写事务里（`failover` / `random` 不进写事务）。
- **记账** `bookCapabilityOutcome`（镜像 `bookCredentialOutcome`，列不同）：`ok` → `health='ok'`、清 `consecutive_failures` 与 `cooldown_until`；
  `invalid` / `exhausted` / `rate_limited` / `error` → `consecutive_failures += 1`、`cooldown_until = now + cooldownFor(kind, failures, retryAfterMs)`、`last_error`（`redactPreview(…, LAST_ERROR_MAX)`）；
  同一凭证 `FAILURE_DEBOUNCE_MS`（5 s）内的并发失败只计一次；`model_denied` / `request` / `aborted` 不记账。健康变化时写一条 `capability_events`。
- **CRUD**：新增（单把 `{key,label}` 或批量 `{keys:string|string[], labelPrefix?}`，一次 ≤ 500 且不超过池的剩余容量，按 HMAC 指纹去重，返回 `{added, duplicates, invalid[]}`）；
  改（`label` / `note` / `enabled` / `expiresAt` / `rpmLimit` / `position`）；**删除即时生效**（二次确认对话框，**没有回收站**，§14 登记 D-3）。
  池上限 `CAPABILITY_CREDENTIALS_MAX = 500`（每上游）。
- **批量** `POST …/credentials/bulk`：`action ∈ enable | disable | delete | reset | test`；目标是 `ids[]`（≤ 500）**或** `scope:{status:'failed'|'cooling'|…}`；
  按 `scope` 的破坏性动作必须带 `expectedCount`，服务端重算后不等 → `409 {error:{code:'scope_changed', actual}}`（沿用 LLM 池的既有安全模式：
  「一键清理失败 Key」不会因为期间状态变化而删到不该删的）。`test` 一次 ≤ 25 把、并发 ≤ 5。
- **事件时间线** `capability_events`：`health_changed` / `credential_added|updated|removed|tested` / `provider_created|updated|removed|tested` /
  `capability_toggled` / `grant_changed` / `quota_changed`；`detail` 过 `scrubKeyShaped`（把形如密钥的串抹掉）；每上游保留 ≤ 5000 条、30 天，
  写入 N 次顺带 prune；写失败只 `console.warn`，**不影响主流程**。

### 5.12 出网绑定（复用 C-EGRESS，不重写）

Unsplash / Pexels / Freesound 是境外服务，部署在大陆的网关要经机场节点才通；ARK / 火山在境内可直连——**所以出网绑定必须是上游实例级的、可选的**。

- `egress/binding.ts`：`resolveEgressPlan` / `readProviderEgress` / `putProviderEgress` / `previewEgressPlan` / `getProviderEgressPublic` 的首参改为
  `EgressOwner = string | { kind: 'llm' | 'capability'; id: string }`，`string` 按 `{kind:'llm'}` 解释——**既有的二十余处调用点与测试一行不改**
  （L-7：上一轮评审时发现逐个改会把一次纯增量改动变成大面积 churn）。内部用一张**封闭**的表名映射
  `{ llm: ['provider_egress','provider_egress_airports'], capability: ['capability_provider_egress','capability_provider_egress_airports'] }`
  拼 SQL（表名来自常量，不来自请求）。算法与 `attemptAt()` 的语义逐字段不变；`allow_direct_fallback` 默认 **0**（池空就报错，绝不悄悄回落服务器 IP）。
- 端点：`GET|PUT /api/admin/capability-providers/{id}/egress`，与 `providers/[id]/egress` 逐字段同形。
- **删除机场必须同事务清理能力面的绑定（RV-8）**：`egress/airports/crud.ts` 的 `deleteAirport` 今天显式删除 `provider_egress_airports` 行并把指向其节点的 `provider_egress.pinned_node_id` 置 NULL
  （注释写明 `PRAGMA foreign_keys` 在部分构建上是尽力而为，不能只靠 `ON DELETE`）。能力面两张表（§8.5）声明了同样的外键，但**同样不能只靠外键**：该函数追加对称的两条语句（见 §6.2）。
- 控制台：`ProviderEgressDialog` 把「读 / 写绑定」抽成两个注入的回调（`load` / `save`）与一个 `subjectName`，原调用方传 LLM 版的、能力管理传能力版的；
  既有 `tests/ui/airports-*.test.ts` 一个不红。资产下载 / 轮询 / 探针 / 实测都走**该上游**的出网计划；`ingest` 用「host 命中的那个检索上游」的计划。

### 5.13 日志、统计与 i18n

- **日志**：`request_logs` 加 5 个可空列（§8.11）。媒体行：`protocol='media'`、`path` 为真实路径、`model` 为**上游真实模型名**（检索为 NULL）、
  `upstream` 为上游实例名、`input_tokens` / `output_tokens` 为 **NULL（不是 0）**、`stream` 仅 TTS 流式为 1、`capability` / `capability_provider_id` / `job_id` / `asset_id` / `user_id` 如实写。
  **`user_id` 是一期就加的**（上一轮三期才发现：会话 Cookie 调用没有 `api_key_id`，「某个账号花了多少」与成员自己的用量在 SQL 上查不出来）。
  `logMediaRequest()` 是写媒体行的**唯一入口**（`media/logging.ts`）。**异步能力（`ai_video`）的日志行在提交时写一次**（成功 `202`；提交失败写对应状态），
  终态**不再写第二行**（否则一次生成会把 `calls` 翻倍）；任务的真实成败看 `media_jobs`（管理台「任务」页签）。`RequestLogProtocol = Protocol | 'media'`，对外的 `Protocol` 不动。
- **成员可见性**：`/api/me/logs` 的 owner 过滤从「`api_key_id IN (我的 Key)`」扩成「`api_key_id IN (…) OR user_id = 我`」（媒体行经 Cookie 调用时只有 `user_id`），
  `buildApiKeyScopeFilter` 的「空集 = `1 = 0`」语义保持。
- **统计**：`computeStats` 增 `byCapability`（每能力：次数 / 错误数 / p50 时延 / 配额单位用量）；`byModel` **排除** `protocol='media'` 行（否则 `doubao-seedream-…` 混进模型榜）。
  控制台总览加「能力用量」卡片；日志页加「能力」筛选（`GET /api/admin/logs?capability=` 与 `/api/me/logs?capability=`）与能力徽章。
- **i18n**：新增 `src/i18n/messages/{en,zh-CN}/media.ts`（Studio）与 `capability.ts`（管理台）并在各自 `index.ts` 注册；`MessageKey` 由英文词典反推，
  `zh-CN` 为 `Record<MessageKey,string>`，**漏一个键是编译错误**。键名必须匹配 `^[a-z]+(\.[A-Za-z0-9]+)+$`——**不允许下划线分段**
  （上一轮 `capability.probe.rate_limited` 被 `i18n-dictionary.test.ts` 判红，改成 `rateLimited`；L-12）。
  `src/components/**` 与 `src/app/**` 里**不得出现汉字**（`pages.test.ts` + `i18n-coverage.test.ts` 双重把关），英文文案位置的字面量必须走字典；
  **每个字典键必须至少被 `src/**` 引用一次**（无死词条）；新增错误码的双语文案按 `src/components/console/api-error-copy.ts` 的既有约定登记。

### 5.14 安全与脱敏（逐条）

- 凭证 `key_enc` 走 `seal()`；列表只回 `key_hint`（`••••abcd`）、**永不解密**；指纹 HMAC + `UNIQUE(provider_id, key_fingerprint)`；
  `scripts/rotate-encryption-key.mjs` 的 `SEALED_COLUMNS` **必须新增** `capability_credentials.key_enc`（否则轮换后 LLM 侧全绿、媒体侧整片 503；AC-21 交叉校验）。
- 上游错误体回传客户端 / 落 `last_error` / 进事件之前一律过 `redactSecrets` + `redactPreview` + `scrubKeyShaped`；**不回显上游原始 body**。
- `media_jobs.params_json` 存**归一化后**的参数，**绝不存 base64 参考图**（data URI 替换为 `{type:'inline', bytes:n, mime}`），≤ 8 KiB。
- 请求体上限与全局 32 MiB 分开：`MEDIA_REQUEST_MAX_BYTES_MB`（默认 8）；参考图 data URI 解码后同样受限。
- `base_url` 校验：`https`（`MEDIA_ALLOW_PRIVATE_UPSTREAM=on` 时放宽 `http` 与私网，仅供本地桩）、无 userinfo / query / fragment、去尾斜杠。
- 管理侧端点全部 `withAdmin`；成员侧 `withAuth` 且**作用域恒为本人**；客户侧 `authorizeMediaCaller`。
- 所有响应头不暴露上游 host / 凭证 id；`/api/v1/capabilities` 对成员**不含** provider / credential 任何信息，只有就绪度与 `limits`。
  **唯一的已评估例外（RV-20）**：检索的 `nextCursor` 是 base64url 的 `{v:1,p,page}`，`p` 是上游实例的**随机 UUID**——成员解码后只能看到一个无语义的 id
  （不含 host / 名称 / 凭证信息；顶多推断「这次结果来自哪个实例」）。接受它是因为续页必须绑定产出结果的上游（§5.7.D），改成服务端会话态得不偿失；
  但 v1 这一句「不含任何 provider 信息」写得过满，这里把它收紧为「不含**可识别**的 provider 信息」，并要求 `p` 永远是不透明 id（不得换成名称 / `preset` / host）。
- **管理台任务列表不回显提示词（RV-24）**：`GET /api/admin/capability-jobs` 的 `params` 只含 `duration` / `resolution` / `aspectRatio` / `mode` 与 `promptChars`（长度），
  **不含 `prompt` 原文**——管理员排障要的是「谁、哪个模型、失败在哪」，不是成员写了什么；成员自己的 `/api/v1/media/jobs/{id}` 与 `/api/me/media/jobs` 仍带 `prompt`。
  （LLM 面的 `request_logs` 同样不存提示词，这里与它保持同一隐私口径。）

---

## 6. File / Module Change Plan（文件与模块变更计划）

遵守项目 Clean Code 阈值（单文件 ≤ 1000 行、单函数 ≤ 60 行、形参 ≤ 5、圈复杂度 ≤ 10、嵌套 ≤ 4、单行 ≤ 100 列）；
形参多于 5 个时用具名对象（`runAttempts({…})` 那样）。TypeScript 公共 API 用 `interface`。
**下表是穷举**：每个要建 / 要改的文件一行；表外的文件不应出现在 diff 里。

### 6.1 新建：`src/lib/media/**`（58 个文件；v2 因 RV-10 / RV-13 新增 `ownership.ts` 与 `gateway/references.ts`）

| 文件 | 意图 |
|---|---|
| `index.ts` | 只做重导出（导出面 = 本表的公共符号） |
| `types.ts` | `CapabilityId`、`CapabilityKind`、`QuotaUnit`、`Readiness`、`DenialReason`、`CapabilityFailure`、`ProbeOutcome`、`JobStatus` / `JobPhase`、`MediaCaller` 等共享类型 |
| `errors.ts` | `MediaValidationError{code}`、`CapabilityRequestError`、`AdapterContractError`、`AssetTooLargeError`、`StorageQuotaExceededError`（RV-11）、`AssetDownloadError`、`AssetMimeError`、`RemoteUrlRejectedError`、`MediaAssetNotFoundError`、`ProviderValidationError`、`CapabilityNotFoundError` |
| `schema.ts` | `MEDIA_SCHEMA_DDL`（10 张表 + 索引）、`MEDIA_ADDITIVE_COLUMNS`（`request_logs` 5 列）、`MEDIA_ADDITIVE_COLUMN_INDEXES`；**不 import `db.ts`**（避免环） |
| `registry.ts` | `CAPABILITY_REGISTRY`：id / kind / quotaUnit / 默认日额度 / i18n 标签键 / 种子顺序；`quotaUnitsFor(capabilityId, input)` |
| `presets.ts` | `PROVIDER_PRESETS`（6 条，§4）：端点、认证形态、参数字段、探针配方、`assetHostSuffixes`、`verifyLevel` |
| `limits.ts` | `limitsFor()`（§5.5）与各常量（尺寸、搜索枚举、`TTS` 速度区间） |
| `catalog.ts` | `ensureCapabilityCatalog`、`listCapabilities`、`setCapabilityEnabled`、`setCapabilityDefaultLimit`、档位矩阵读写（`listCapabilityGrants` / `setCapabilityGrant` / `isCapabilityAllowedForTier`，**与目录同文件**：两表主键都指向 `capabilities`，拆开只会来回跳） |
| `readiness.ts` | `computeReadiness` / `computeAllReadiness`（§3.2） |
| `access.ts` | `authorizeCapabilityAccess`、进程内并发计数、`DENIAL_SPECS` 表 |
| `quota.ts` | `dayStartOf`、`reserveQuota` / `releaseQuota`、覆盖行 CRUD（「恢复继承」= 置 NULL，不删行；列表只列 `daily_limit IS NOT NULL`，§5.4 RV-7）、`resolveDailyLimit`、小时拍清理 |
| `ownership.ts` | `ownsRecord(caller, row)`：资产与任务**共用**的所有权判定（§5.2，RV-13）；`assets/repository.ts` 的 `canReadAsset` / `canDeleteAsset` 与 `jobs/cancel.ts` 只许调用它，不得自写 |
| `classify.ts` | `classifyCapabilityOutcome`（§5.9 的表）与「未开通 / 审核 / 余额」特征正则（各一个 `BRANCHES` 数组，测试逐条钉住） |
| `view.ts` | **唯一**的 DTO 映射：`describeCapabilities` / `describeProvider` / `describeCredential` / `describeJob` / `describeAsset` |
| `logging.ts` | `logMediaRequest()`：写媒体行的唯一入口 |
| `livetest.ts` | `runLiveTest()`（§5.10 第 3 层）与每能力的写死样例 |
| `adapters/types.ts` | `CapabilityAdapter` / `AdapterContext` / `BuiltRequest` / `AdapterResponse` / `PollOutcome` |
| `adapters/registry.ts` | `preset id → adapter` |
| `adapters/ark-image.ts` | Seedream：`normalize` / `buildRequest` / `interpretResponse`（只读 `data[0].url`） |
| `adapters/ark-video.ts` | Seedance：创建 / 轮询 / 图片角色归一 / `ratio` 规则 / `generate_audio:false` |
| `adapters/ark-video-specs.ts` | `VIDEO_MODEL_SPECS` 常量数组 + `customModelSpec()` + `validateCustomModel()`（三处共用，§4.2.1） |
| `adapters/volcano-tts.ts` | TTS V3：请求体 / `speech_rate` clamp / 帧校验 / 拼接 |
| `adapters/volcano-tts-voices.ts` | `TTS_VOICES` 常量表 + `voicesForResource(resourceId)` + 音色 id 正则 |
| `adapters/ndjson.ts` | 增量 NDJSON 帧解码器（`TransformStream`，按行切、容忍半行、字符串 `code` 转 int） |
| `adapters/unsplash.ts` | `search/photos` 参数 / 结果归一 |
| `adapters/pexels.ts` | `videos/search` 参数 / `selectPexelsVideoFile`（纯函数）/ 结果归一 |
| `adapters/freesound.ts` | `search/text/` 参数 / `fields` 投影 / `sort` 别名映射 / 结果归一 |
| `adapters/freesound-filters.ts` | `AUDIO_TYPE_FILTERS` 常量表 |
| `adapters/cursor.ts` | `encodeCursor` / `decodeCursor`（`{v:1,p,page}` base64url；非法 → `MediaValidationError('invalid_cursor')`） |
| `adapters/url-guard.ts` | `validateRemoteUrl`、`assertResolvesPublic`、`fetchWithGuard`（手工 3 跳、同 host、每跳重检） |
| `gateway/attempt.ts` | `runAttempts()` → `tryProvider()` → `tryCredential()`：provider × credential × node 循环（铁律 2，**全仓唯一一份**；拆成三个函数以满足圈复杂度 ≤ 10，§5.9）；`attemptSignal()`：每次调用的 `AbortSignal.any([caller, timeout])`（铁律 3，RV-3） |
| `gateway/generate-image.ts` | 路径 A |
| `gateway/submit-video.ts` | 路径 B 的提交半边 |
| `gateway/speak.ts` | 路径 C（`url` / `stream` 两种） |
| `gateway/search.ts` | 路径 D（三路共用） |
| `gateway/ingest.ts` | `ingest`（§5.8.3；含 `downloadLocation` 同源校验、`attribution` 校验、容量判定） |
| `gateway/references.ts` | 参考图 / 帧图入参的统一解析：`data:` URI 校验、外部 URL 过守卫、**本站资产引用 → `data:` URI**（§5.7.A，RV-10）；路径 A / B 共用，不在两处各写一份 |
| `gateway/index.ts` | 门面（路由只 import 这里） |
| `providers/validation.ts` | 名称 / `base_url` / 预设参数 / 超时 / 策略校验；`PROVIDERS_PER_CAPABILITY_MAX = 10` |
| `providers/repository.ts` | 行读写、`listEnabledProviders(capabilityId)`、池计数聚合 |
| `providers/crud.ts` | 创建 / 修改 / 重排 / 删除（删除是**显式事务**：先取消该上游 `queued\|running` 的任务，再删行；终态任务保留作排障证据；事件写入） |
| `credentials/repository.ts` | 行读写、`listCredentials`（过滤 / 排序 / 偏移分页 / 汇总）、`openCapabilityCredential`（解密，仅网关与探针调用） |
| `credentials/crud.ts` | 单把 / 批量新增（去重）、修改、删除 |
| `credentials/selection.ts` | `selectCapabilityCredentialOrder` / `previewCapabilityCredentialOrder` |
| `credentials/booking.ts` | `bookCapabilityOutcome`（§5.11） |
| `credentials/events.ts` | `appendCapabilityEvent` / `listCapabilityEvents` / prune |
| `credentials/probe.ts` | 凭证探针（§4.8 的配方执行器、去重、节流、结果映射） |
| `credentials/bulk.ts` | 批量动作 + `scope_changed` 保护 |
| `assets/paths.ts` | 根目录解析、`storagePathFor`、`absolutePathFor`、MIME ↔ 扩展名表（**单独成文件**，否则 `store` 与 `repository` 互相 import 成环，L-15） |
| `assets/repository.ts` | 行读写、`canReadAsset` / `canDeleteAsset`、引用计数、列表 |
| `assets/store.ts` | `storeAssetFromRemote` / `storeAssetFromBytes`（流式落盘、sha 互斥） |
| `assets/sniff.ts` | 魔数嗅探 + 宽高 / 时长元数据（PNG / JPEG / WebP / MP4 / WAV 头，能读多少读多少，读不到就 NULL） |
| `assets/purge.ts` | 保留期软删 + 宽限期硬删 + 引用计数 `unlink` |
| `assets/serve.ts` | 构造资产响应：`Range` / `ETag` / 缓存头 / `nosniff` |
| `jobs/repository.ts` | `media_jobs` 读写、`claimJob`、`listDueJobs`、`expireOverdueJobs`、`countLiveJobs` |
| `jobs/worker.ts` | `pollJobOnce()`：状态机（§5.7.B 的表）+ 下载 |
| `jobs/scheduler.ts` | 进程内单例调度器（`globalThis` 持有，`unref()`，有活 2 s / 空闲 30 s） |
| `jobs/cancel.ts` | 本地取消 + 所有权判定 |

### 6.2 修改：既有文件（逐个说明改什么、**不许**改什么）

| 文件 | 改动（形态） |
|---|---|
| `src/lib/db.ts` | `SCHEMA_DDL` 末尾拼接 `MEDIA_SCHEMA_DDL`；`ADDITIVE_COLUMNS` 追加 5 条；`ADDITIVE_COLUMN_INDEXES` 追加 2 条（**引用补列的索引必须放这里**：旧库上 `SCHEMA_DDL` 先于 `ALTER` 执行，放进 DDL 会报 "no such column"） |
| `src/lib/api-helpers.ts` | 新增 `authorizeMediaCaller` 与 `MediaCaller` 导出；`mapDomainError` 追加 `ProviderValidationError` / `MediaValidationError` 等的映射（只增分支） |
| `src/lib/logs.ts` | `RequestLogInput` 增 5 个可选字段；`insertRequestLog` 增 5 列；`ListLogsOptions` 增 `capability` / `userId`；`RequestLogProtocol` 放宽；既有调用点一行不改 |
| `src/lib/stats.ts` | `byCapability`；`byModel` 排除 `protocol='media'` |
| `src/lib/types.ts` | `RequestLogProtocol = Protocol \| 'media'`；`RequestLogPublic` 增可选的能力字段；`StatsByCapability` |
| `src/lib/env.ts` | 17 个 `getMedia*()`（§12 / 附录 C；越界值一律回落默认并 clamp） |
| `src/lib/egress/types.ts` · `binding.ts` | `EgressOwner` 与 owner 维度（§5.12）；`resolveEgressPlan(string)` 仍可用 |
| `src/lib/egress/airports/crud.ts` | **`deleteAirport` 必须同事务清理能力面的绑定**（RV-8，v1 漏列）：`UPDATE capability_provider_egress SET pinned_node_id = NULL …` 与 `DELETE FROM capability_provider_egress_airports WHERE airport_id = ?`，与它对 LLM 版两张表的**显式**处理逐行对称——该函数的注释写明 `PRAGMA foreign_keys` 在部分构建上是尽力而为，只靠 `ON DELETE` 会留下悬空绑定。只增语句，不改既有两条 |
| `src/instrumentation.ts` | nodejs 正分支内 `ensureCapabilityCatalog()` 与 `startMediaJobScheduler()`（动态 import，保持既有形态） |
| `scripts/rotate-encryption-key.mjs` | `SEALED_COLUMNS` 追加 `capability_credentials.key_enc` |
| `src/app/api/me/logs/route.ts` · `src/app/api/admin/logs/route.ts` | 前者的 owner 过滤并入 `user_id = me`、两者接受 `capability` 过滤；其余不动 |
| `src/components/console/nav.ts` | `NAV_ITEMS` 追加 2 项（`/console/media` → `requiresAuth`；`/console/capabilities` → `adminOnly`，每项恰好一个标记） |
| `src/components/console/api/transport.ts` · `index.ts` | `RequestScope` 加第 4 个值 `capability`（base `/api/v1`，**同样**把 401 当会话过期）；`index.ts` 重导出 |
| `src/components/console/types.ts` | 仅为 `RequestLogPublic` / 统计 DTO 追加可选能力字段 |
| `src/components/console/LogTable.tsx` · `LogsPanel.tsx` · `log-query.ts` | 能力徽章与「能力」筛选 |
| `src/components/console/OverviewPanel.tsx` | 「能力用量」卡片（仅管理员视图，读 `byCapability`） |
| `src/components/console/airports/ProviderEgressDialog.tsx` | 把读 / 写绑定抽成注入回调（§5.12），原调用方行为不变 |
| `src/i18n/messages/{en,zh-CN}/index.ts` · `nav.ts` · `api.ts` | 注册 `media` / `capability` 命名空间；两个导航项的 label / hint；新增错误码的双语文案 |
| `.env.example` · `README.md` · `.claude-index/{index,config}.md` | 17 个变量的注释与默认值；README 新增「AI 媒体能力」章（含「加一家上游」配方、API 速查、管理台使用）；重新生成索引并**更正** `credentials-core/` 的过期描述，以及索引里其余过期的数字（`request_logs` 头部写 20 列、实为 23；另一处写「21 表」、实为 22；RV-29） |

### 6.3 新建：路由（32 个 `route.ts`；总数 67 → **99**）

**客户侧（11）** `src/app/api/v1/…`：`capabilities/route.ts` · `media/images/generations/route.ts` · `media/videos/generations/route.ts` ·
`media/jobs/[id]/route.ts` · `media/jobs/[id]/cancel/route.ts` · `media/audio/speech/route.ts` · `media/search/images/route.ts` ·
`media/search/videos/route.ts` · `media/search/sounds/route.ts` · `media/ingest/route.ts` · `media/assets/[id]/route.ts`（GET + DELETE）。
另有 `media/_shared.ts`（`respondToMediaError` / `mediaDenial` / `readOneOf` 等读体助手；下划线前缀文件不是路由）。
**全部 32 个路由文件头部固定**（与既有 `api/v1/models/route.ts` 一致，RV-28）：`export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';`——
媒体路由要用 `node:fs` / `node:crypto` / `node:dns`，且响应绝不能被静态化或缓存。既有 67 个路由**全部**带这两行（已核实）；
`tests/unit/toolchain.test.ts` 已有同类用例（「declares the shared runtime/segment config on every account route」，目前只覆盖账号路由），WP-10 / WP-11 把它**扩到新增的 32 个媒体路由**（防漏写）。

**管理侧（19）** `src/app/api/admin/…`：`capabilities/route.ts` · `capabilities/[id]/route.ts` · `capabilities/[id]/grants/route.ts` ·
`capability-presets/route.ts` · `capability-providers/route.ts` · `capability-providers/[id]/route.ts` · `…/[id]/test/route.ts` · `…/[id]/egress/route.ts` ·
`…/[id]/credentials/route.ts` · `…/[id]/credentials/bulk/route.ts` · `…/[id]/credentials/[credentialId]/route.ts` · `…/[credentialId]/test/route.ts` ·
`…/[id]/events/route.ts` · `capability-jobs/route.ts` · `capability-jobs/[id]/cancel/route.ts` · `capability-quotas/route.ts` ·
`media-assets/route.ts` · `media-assets/[id]/route.ts` · `media-assets/purge/route.ts`。
**（v3，RW-4）第二轮新增第 20 条：`capabilities/[id]/events/route.ts`（仅 `GET`，能力级活动流）——管理侧 19 → 20、路由总数 99 → 100，全部被钉死的数字见 §15.2。**一期落地时的 99 保持为「一期口径」。

**成员侧（2）** `src/app/api/me/media/jobs/route.ts` · `src/app/api/me/media/assets/route.ts`。

### 6.4 新建：控制台（页面 + 组件）

| 文件 | 意图 |
|---|---|
| `src/app/console/capabilities/page.tsx` · `src/app/console/media/page.tsx` | 薄壳（与 `routes/page.tsx` 同款：`generateMetadata` + 面板组件） |
| `src/components/console/capability-types.ts` | DTO 镜像（**控制台不得 import `@/lib/**`**，`boundary` 用例把关）与 `ProbeOutcome` 等枚举 |
| `src/components/console/api/capability.ts` · `capability-shapes.ts` | 唯一的 HTTP 客户端 + 归一化器（`dataOf` / `listOf` 读法，信封错位的防线，L-2） |
| `src/components/console/capabilities/CapabilitiesPanel.tsx` | 管理台外壳（`adminOnly` 双保险）+ 6 个页签 |
| `…/capabilities/CapabilityMatrix.tsx` · `SetupChecklist.tsx` · `ReadinessBadge.tsx` · `GrantsDialog.tsx` | 能力矩阵、设置清单、就绪度徽章、档位矩阵对话框 |
| `…/capabilities/ProviderList.tsx` · `ProviderFormDialog.tsx` · `PresetFields.tsx` · `ProviderDrawer.tsx` | 上游列表 / 新建（预设驱动表单）/ 上游抽屉（设置 + 凭证 + 出网 + 活动） |
| `…/capabilities/CredentialTable.tsx` · `CredentialFormDialog.tsx` · `CredentialBulkBar.tsx` | 凭证池表格、单把 / 粘贴多行新增、批量条（含「清理失败」） |
| `…/capabilities/TestResultCard.tsx` · `LiveTestDialog.tsx` | 探针 / 实测的可行动诊断卡与实测确认 + 预览对话框 |
| `…/capabilities/JobsTab.tsx` · `QuotasTab.tsx` · `AssetsTab.tsx` · `ActivityTab.tsx` | 任务、配额、资产（含清理）、活动时间线 |
| `…/capabilities/capability-copy.ts` · `capability-state.ts` | 文案键映射、纯逻辑（排序 / 过滤 / 清单进度，便于单测） |
| `src/components/console/media/MediaStudio.tsx` | Studio 外壳 + 5 个页签 |
| `…/media/ImageTab.tsx` · `VideoTab.tsx` · `VoiceTab.tsx` · `SearchTab.tsx` · `LibraryTab.tsx` | 图片 / 视频 / 语音 / 检索 / 我的产物 |
| `…/media/AssetCard.tsx` · `AssetViewer.tsx` · `JobCard.tsx` · `UnavailableNotice.tsx` · `QuotaMeter.tsx` · `SearchResultGrid.tsx` | 共享展示件 |
| `…/media/studio-state.ts` · `use-job-poll.ts` | 纯逻辑与任务轮询 hook |
| `src/i18n/messages/{en,zh-CN}/media.ts` · `capability.ts` | 四个词典文件（各约 150–220 键） |

### 6.5 测试与配置（新建 / 更新）

新建 `tests/unit/media/**`（适配器 / 预设 / schema 迁移 / 配额 / 访问裁决 / 分类器 / 池 / 探针 / 资产 / 任务 / 守卫 / env）、
`tests/unit/media/api/**`（路由守卫与信封）、`tests/ui/media/**` 与 `tests/ui/capabilities/**`、`tests/integration/media-*.integration.test.ts`
（真桩上游，§10.1）。**更新**（这些是「故意要改的地方」，不删断言，只改期望）：`tests/unit/toolchain.test.ts`（路由数 67 → 99）、
`tests/unit/airport-api/inventory.test.ts`（清单）、`tests/ui/tier-nav.test.ts` · `member-shell.test.tsx`（导航数与标记）、
`tests/users-admin-ui/readme-contract.test.ts` · `airports-readme-contract.test.ts`（README 章节契约）、`tests/unit/provider-credentials/rotate-key.test.ts`（`SEALED_COLUMNS`）。

---

## 7. Interface Design（接口设计）

### 7.1 统一约定

- **信封**：成功 `{data}`；列表 `{data, nextCursor?}`（`okList`）；失败 `{error:{message, code?}}`。**媒体门面的所有错误都带 `code`**（§7.4）。
- **认证**：客户侧 `x-api-key: ar-…` / `Authorization: Bearer ar-…` **或**会话 Cookie（`authorizeMediaCaller`）；管理侧 `withAdmin`（401 / 403）；成员侧 `withAuth`。
- **时间**一律 epoch 毫秒；**id** 一律不透明字符串；资产 URL 一律相对路径 `/api/v1/media/assets/{id}`。
- **幂等**：`DELETE` 幂等；提交类 `POST` 本期**无**幂等键（§14 登记 D-5：网络重试可能重复扣一次额度，客户端应自己防重）。

### 7.2 客户侧（`/api/v1/**`）

**`GET /api/v1/capabilities`** → `{ data: CapabilityRow[6] }`

```jsonc
{ "id": "ai_image", "kind": "generate", "label": { "en": "AI image", "zh": "AI 图片生成" },
  "enabled": true, "available": true, "unavailableReason": null,     // capability_disabled | tier_denied | capability_not_configured
  "limits": { "sizes": ["1024x1024", "…"], "defaultSize": "2048x2048", "maxCount": 4, "promptMaxChars": 2000, "maxReferenceImages": 1, "models": ["doubao-seedream-5-0-260128"] },
  "quota": { "unit": "image", "dailyLimit": 20, "used": 3, "remaining": 17, "resetsAt": 1795000000000 } }   // dailyLimit 0 = 不限；remaining = null
```
`quota` 按**调用方自己**的计数返回；admin 的 `dailyLimit` 恒为 0。**对成员不含任何 provider / credential 信息。**

**`POST /api/v1/media/images/generations`** `{ prompt, size?, count?, watermark?, referenceImage?, model? }` →
`200 { data: { assets: AssetDTO[], failed, errors?, model, latencyMs } }`。

**`POST /api/v1/media/videos/generations`** `{ prompt, model?, mode?, duration?, aspectRatio?, resolution?, watermark?, cameraFixed?, firstFrameUrl?, lastFrameUrl?, referenceImageUrls? }` →
`202 { data: { job: JobDTO } }`。

**`GET /api/v1/media/jobs/{id}`** → `{ data: { job: JobDTO } }`（`status ∈ queued|running|succeeded|failed|expired|cancelled`；`phase ∈ queued|generating|downloading|ready|null`；
成功时内含 `asset`）。**`POST …/cancel`** → `202 { data: { job, upstreamStillRunning: true, notice } }`；终态 → `409 job_already_finished`；他人的 → `404`。

**`POST /api/v1/media/audio/speech`** `{ text, voice?, speed?, response?: 'url'|'stream' }` → `'url'`：`200 { data: { asset, voice, durationMs? } }`；
`'stream'`：`200 audio/mpeg`（分块；首帧后失败只能断流，§5.7.C）。

**`POST /api/v1/media/search/{images|videos|sounds}`** `{ query, cursor?, perPage?, …filters }` →
`200 { data: { items[], total, hasMore, nextCursor, attribution:{source,text,url} } }`。各能力的 `filters` 取自 `limits`。

**`POST /api/v1/media/ingest`** `{ sourceUrl, attribution?, downloadLocation? }` → `201 { data: { asset } }`。

**`GET /api/v1/media/assets/{id}`** → 字节流（`Range` → 206、`ETag`、`Accept-Ranges`）；**`DELETE`** → `204`（软删，幂等；他人 / 系统资产 → 404）。

**`AssetDTO`** `{ id, kind, mime, bytes, width, height, durationMs, url, title, origin, createdAt, expiresAt, attribution? }`；
**`JobDTO`** `{ id, capability, status, phase, model, params:{prompt?,promptChars?,duration,resolution,aspectRatio,mode}（客户侧 / 成员侧带 `prompt`，管理侧只带 `promptChars`）, error:{code,message}|null, asset: AssetDTO|null, createdAt, updatedAt, finishedAt, deadlineAt }`。

### 7.3 管理侧（`/api/admin/**`，全部 `withAdmin`）

| 方法 · 路径 | 作用 | 要点 |
|---|---|---|
| `GET /capabilities` | 六行矩阵 | `{ id, enabled, defaultDailyLimit, readiness:{state, reason, counts}, grants:{basic,standard,premium}, today:{calls, errors}, sortOrder }`（`today` = 自 UTC 零点起、取 `request_logs.capability`） |
| `PATCH /capabilities/{id}` | 开关 / 默认日额度 | `{ enabled?, defaultDailyLimit? }`（0..100000）；写事件 |
| `PUT /capabilities/{id}/grants` | 档位矩阵 | `{ basic?: bool, standard?: bool, premium?: bool }`；写事件 |
| `GET /capability-presets` | 预设目录 | 每项 `{ id, capabilityId, label:{en,zh}, defaultBaseUrl, params: ParamField[], verifyLevel, probeSummary, assetHostSuffixes }` |
| `GET /capability-providers?capabilityId=` | 上游列表 | 每项含 `pool` 汇总、`egress` 摘要、`lastTest`、`lastLive` |
| `POST /capability-providers` | 新建 | `{ capabilityId, preset, name, baseUrl?, params?, timeoutMs?, keyStrategy?, keyMaxAttempts?, enabled? }`；名称在能力内不区分大小写唯一（409 `conflict`） |
| `GET\|PATCH\|DELETE /capability-providers/{id}` | 详情 / 改 / 删 | `PATCH` 另接受 `position`（重排）；`DELETE` 的级联见 §6.1 `providers/crud.ts`，恒 `204` |
| `POST /capability-providers/{id}/test` | 探针 / 实测 | `{ mode:'probe'\|'live', credentialId?, confirmBilled? }`；响应见 §5.10 |
| `GET\|PUT /capability-providers/{id}/egress` | 出网绑定 | 与 `providers/{id}/egress` 逐字段同形 |
| `GET /…/{id}/credentials` | 凭证列表 | `?status=available\|cooling\|invalid\|exhausted\|disabled\|expired\|failed&q=&sort=&limit=&offset=` → `{ data, total, summary }` |
| `POST /…/{id}/credentials` | 新增 | 单把 `{ key, label?, note?, expiresAt?, rpmLimit? }` 或批量 `{ keys: string \| string[], labelPrefix? }` → `{ added, duplicates, invalid[] }` |
| `PATCH\|DELETE /…/credentials/{cid}` | 改 / 删 | `DELETE` 即时生效，`204` |
| `POST /…/credentials/{cid}/test` | 凭证探针 | 返回 `{ outcome, latencyMs, httpStatus?, reason? }` 与刷新后的凭证行 |
| `POST /…/{id}/credentials/bulk` | 批量 | `{ action, ids? \| scope?, expectedCount? }` → `{ affected, skipped }`；`scope` 动作的 `expectedCount` 不符 → `409 scope_changed {actual}` |
| `GET /…/{id}/events` | 上游活动时间线 | `?limit&cursor&kind&credentialId` |
| `GET /capabilities/{id}/events`（v3 增，RW-4） | **能力级**活动时间线 | 返回 `capability_id = {id}` 的**全部**事件：能力级（开关 / 档位 / 默认与覆盖额度，`provider_id = ''`）+ 各上游级，**含已删除上游的历史**（§8.7 故意不建外键）；`?providerId&kind&cursor&limit`；`providerId=` 空串 = 仅能力级；未知能力 404 `not_found`；`withMediaAdmin`；`okList` 信封，与上一行同形 |
| `GET /capability-jobs` | 全站任务 | `?status&capabilityId&userId&limit&cursor`；`params` **不含 `prompt` 原文**，只给 `promptChars`（§5.14，RV-24；`view.ts` 的 `describeJob(row, { forAdmin })`） |
| `POST /capability-jobs/{id}/cancel` | 管理员取消 | 同 §5.7.B 的语义 |
| `GET\|PUT\|DELETE /capability-quotas` | 配额覆盖 | `GET ?scopeType=user\|key` 列出覆盖行（含 `scopeLabel` 与今日用量）；`PUT { scopeType, scopeId, capabilityId, dailyLimit }`（`0` = 不限）；`DELETE ?scopeType&scopeId&capabilityId` = 恢复继承（**把 `daily_limit` 置 NULL，保留当日 `used_today`**，§5.4 RV-7）；`GET` 只列 `daily_limit IS NOT NULL` 的行 |
| `GET /media-assets` · `DELETE /media-assets/{id}` · `POST /media-assets/purge` | 全站资产 | `GET ?userId&kind&limit&cursor`，响应在 `data` 之外附 `usage: { totalBytes, topUsers: [{ userId, label, bytes }] }`（`topUsers` ≤ 10，§5.8.4）；`purge { dryRun? }` → `{ softDeleted, rowsRemoved, filesRemoved, bytesFreed }` |

### 7.4 成员侧（`/api/me/media/**`，`withAuth`，作用域恒为本人）

`GET /api/me/media/jobs?status&limit&cursor` · `GET /api/me/media/assets?kind&limit&cursor`（`okList`；**只返回 `user_id = 我`**，含 `title` 与未过期的）。

### 7.5 错误码总表（28 个；**只增不改**，更名等同破坏性变更）

| 状态 | code | 场景 |
|---|---|---|
| 400 | `invalid_request` | 通用校验失败（`MediaValidationError` 默认码；message 指出字段） |
| 400 | `text_too_long` · `invalid_cursor` · `no_credential` · `confirm_required` | TTS 超长 · 检索游标非法 / 上游已停用 · 实测 / 探针无可用凭证 · 计费实测缺确认 |
| 401 | `authentication_error` | 无 / 无效 Key 与会话 |
| 403 | `capability_disabled` · `tier_denied` | 能力被关 · 档位未开通（后者写审计行） |
| 404 | `not_found` | 资产 / 任务不存在**或不属于你**（不做存在性预言机） |
| 409 | `job_already_finished` · `scope_changed` · `conflict` | 终态取消 · 批量范围已变（带 `actual`）· 名称冲突 |
| 413 | `request_too_large` · `asset_too_large` · `storage_quota_exceeded` | 请求体超限 · 产物 / ingest 超 `MEDIA_ASSET_MAX_BYTES_MB` · 该用户累计存储超 `MEDIA_USER_STORAGE_MB`（§5.8.4，admin 免） |
| 415 | `unsupported_media` | 嗅探出白名单外类型（含 SVG / HTML） |
| 422 | `content_rejected` | 上游内容审核拒绝（可行动：换提示词） |
| 429 | `quota_exceeded` · `too_many_inflight` · `too_many_jobs` · `upstream_rate_limited` · `probe_throttled` | 日额度 · 在飞数 · 活跃任务数 · 全部凭证限流 · 探针节流（均带 `Retry-After`） |
| 502 | `upstream_unavailable` · `invalid_provider_response` | 上游 5xx / 不确定提交 / 产物下载失败 · 缺字段 / 空音频 / 非法 task id |
| 503 | `capability_not_configured` · `capability_unavailable` · `egress_unavailable` | 没配好 · 凭证全部失效 / 欠费 / 未开通 · 出网计划耗尽 |
| 504 | `upstream_timeout` | 读超时（幂等请求） |

---

## 8. Data Model（数据模型）

所有时间列为 `INTEGER`（epoch ms），布尔用 `INTEGER 0/1`，DDL 内联幂等（`CREATE TABLE IF NOT EXISTS`），与 `db.ts` 既有风格一致。
**10 张新表**（22 → 32）+ `request_logs` 5 列（**23 → 28**；v1 误写 20 → 25，已按 `db.ts` 的 `CREATE TABLE request_logs` 实数校正：基础 13 列 + `ADDITIVE_COLUMNS` 10 列，RV-16）+ 2 条索引。

### 8.1 `capabilities` — 能力目录
```sql
CREATE TABLE IF NOT EXISTS capabilities (
  id TEXT PRIMARY KEY,                                    -- ai_image | ai_video | tts | image_search | video_search | audio_search
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  default_daily_limit INTEGER NOT NULL DEFAULT 0 CHECK (default_daily_limit BETWEEN 0 AND 100000),  -- 0 = 不限
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
```
`ensureCapabilityCatalog()` 只 `INSERT … ON CONFLICT DO NOTHING`（§5.5）。显示名不入库。

### 8.2 `capability_tier_grants` — 档位矩阵（缺行 = 放行，与 `model_tier_grants` 同义）
```sql
CREATE TABLE IF NOT EXISTS capability_tier_grants (
  capability_id TEXT NOT NULL REFERENCES capabilities (id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('basic', 'standard', 'premium')),
  allowed INTEGER NOT NULL DEFAULT 1 CHECK (allowed IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (capability_id, tier)
);
```

### 8.3 `capability_providers` — 上游实例
```sql
CREATE TABLE IF NOT EXISTS capability_providers (
  id TEXT PRIMARY KEY,
  capability_id TEXT NOT NULL REFERENCES capabilities (id) ON DELETE CASCADE,
  preset TEXT NOT NULL,                       -- 不做 CHECK：预设表会演进
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  params_json TEXT NOT NULL DEFAULT '{}',     -- 预设参数；只存 presets.ts 声明过的字段
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  timeout_ms INTEGER NOT NULL DEFAULT 120000 CHECK (timeout_ms BETWEEN 1000 AND 900000),
  key_strategy TEXT NOT NULL DEFAULT 'failover' CHECK (key_strategy IN ('failover', 'round-robin', 'random')),
  key_max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (key_max_attempts BETWEEN 1 AND 10),
  key_cursor INTEGER NOT NULL DEFAULT 0,
  last_test_outcome TEXT, last_test_at INTEGER, last_test_latency_ms INTEGER, last_test_reason TEXT,   -- 探针
  last_live_ok INTEGER, last_live_at INTEGER,                                                          -- 实测
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_capability_providers_name ON capability_providers (capability_id, name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_capability_providers_pool ON capability_providers (capability_id, enabled, position);
```

### 8.4 `capability_credentials` — 凭证池（与 `provider_credentials` 同构，去掉 patrol 专用列）
```sql
CREATE TABLE IF NOT EXISTS capability_credentials (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES capability_providers (id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  key_enc TEXT NOT NULL,                      -- seal()；进 SEALED_COLUMNS（密钥轮换）
  key_hint TEXT NOT NULL,                     -- 掩码，列表只读它
  key_fingerprint TEXT NOT NULL,              -- HMAC，去重
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  health TEXT NOT NULL DEFAULT 'unknown' CHECK (health IN ('unknown','ok','rate_limited','invalid','exhausted','error')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  cooldown_until INTEGER,
  last_status INTEGER, last_error TEXT,
  last_checked_at INTEGER, last_check_latency_ms INTEGER, last_check_outcome TEXT,
  last_used_at INTEGER, last_success_at INTEGER, last_failure_at INTEGER,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  expires_at INTEGER,
  rpm_limit INTEGER CHECK (rpm_limit IS NULL OR rpm_limit BETWEEN 1 AND 100000),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (provider_id, key_fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_capability_credentials_pool ON capability_credentials (provider_id, enabled, position, id);
```
**二期接缝**：ASR / 声音复刻需要「两个字段」的凭据（`appid + access_token` / `app_key + access_key`）。届时用 `ADDITIVE_COLUMNS` 加一列 `aux_enc TEXT`（同样 `seal()`、同样进 `SEALED_COLUMNS`），
预设声明 `secretShape: 'pair'`。一期不建这一列（没有任何一期代码会读它）。

### 8.5 `capability_provider_egress` · `capability_provider_egress_airports` — 出网绑定（与 LLM 版逐列同形）
```sql
CREATE TABLE IF NOT EXISTS capability_provider_egress (
  provider_id TEXT PRIMARY KEY REFERENCES capability_providers (id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'direct' CHECK (mode IN ('direct', 'airport')),
  strategy TEXT NOT NULL DEFAULT 'round-robin' CHECK (strategy IN ('failover', 'round-robin', 'random')),
  pinned_node_id TEXT REFERENCES airport_nodes (id) ON DELETE SET NULL,
  allow_direct_fallback INTEGER NOT NULL DEFAULT 0,       -- 默认 0：池子空就报错，绝不悄悄回落服务器 IP
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS capability_provider_egress_airports (
  provider_id TEXT NOT NULL REFERENCES capability_providers (id) ON DELETE CASCADE,
  airport_id TEXT NOT NULL REFERENCES airports (id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (provider_id, airport_id)
);
CREATE INDEX IF NOT EXISTS idx_capability_provider_egress_airports_airport ON capability_provider_egress_airports (airport_id);
```

### 8.6 `capability_quotas` — 配额覆盖与日计数
```sql
CREATE TABLE IF NOT EXISTS capability_quotas (
  scope_type TEXT NOT NULL CHECK (scope_type IN ('user', 'key')),
  scope_id TEXT NOT NULL,
  capability_id TEXT NOT NULL,
  daily_limit INTEGER CHECK (daily_limit IS NULL OR daily_limit BETWEEN 0 AND 100000),   -- NULL = 继承默认；0 = 不限
  used_today INTEGER NOT NULL DEFAULT 0 CHECK (used_today >= 0),
  window_started_at INTEGER NOT NULL DEFAULT 0,           -- UTC 日起点
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (scope_type, scope_id, capability_id)
);
```

### 8.7 `capability_events` — 审计 / 排障时间线
```sql
CREATE TABLE IF NOT EXISTS capability_events (
  id TEXT PRIMARY KEY,
  capability_id TEXT NOT NULL,
  provider_id TEXT NOT NULL DEFAULT '',       -- '' = 能力级事件（开关 / 档位 / 配额），没有上游可挂
  credential_id TEXT NOT NULL DEFAULT '',     -- '' = 上游级事件
  label TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  from_health TEXT, to_health TEXT, status INTEGER, detail TEXT,
  actor TEXT NOT NULL,                        -- 'user:<id>' | 'system:traffic' | 'system:probe' | 'system:scheduler'
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_capability_events_provider ON capability_events (provider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_capability_events_capability ON capability_events (capability_id, created_at DESC);
```
**故意不建外键**：删上游 / 凭证后，事件作为排障证据保留（由 30 天 / 5000 条的 prune 清理）。

### 8.8 `media_assets` — 资产库
```sql
CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio')),
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  sha256 TEXT NOT NULL,
  storage_path TEXT NOT NULL,                 -- 相对 MEDIA_ASSETS_DIR
  width INTEGER, height INTEGER, duration_ms INTEGER,
  title TEXT,                                 -- 提示词 / 名称摘录（≤200），仅供「我的产物」显示
  origin TEXT NOT NULL CHECK (origin IN ('generated', 'ingest', 'admin_test')),
  capability_id TEXT, provider_id TEXT, job_id TEXT,        -- 来源；无外键（删上游要留历史）
  user_id TEXT, owner_api_key_id TEXT,        -- user_id 为空 = 系统资产
  attribution_json TEXT,
  expires_at INTEGER,
  deleted_at INTEGER,                         -- 软删
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_assets_sha ON media_assets (sha256, deleted_at);
CREATE INDEX IF NOT EXISTS idx_media_assets_user ON media_assets (user_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_media_assets_expiry ON media_assets (expires_at) WHERE deleted_at IS NULL AND expires_at IS NOT NULL;
```

### 8.9 `media_jobs` — 异步任务（`ai_video`）
```sql
CREATE TABLE IF NOT EXISTS media_jobs (
  id TEXT PRIMARY KEY,
  capability_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,                  -- 无外键：删上游时要留历史（§6.1 providers/crud.ts）
  credential_id TEXT,                         -- 提交时用的那把；轮询优先用它，已删则退回池里任一可用凭证
  user_id TEXT, api_key_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','expired','cancelled')),
  phase TEXT CHECK (phase IS NULL OR phase IN ('queued','generating','downloading','ready')),
  upstream_task_id TEXT,
  model TEXT,
  params_json TEXT NOT NULL DEFAULT '{}',     -- 归一化参数，≤ 8 KiB，不含 base64
  attempts INTEGER NOT NULL DEFAULT 0, poll_count INTEGER NOT NULL DEFAULT 0,
  next_poll_at INTEGER, last_polled_at INTEGER,
  deadline_at INTEGER NOT NULL,
  asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  error_code TEXT, error_message TEXT,
  origin TEXT NOT NULL DEFAULT 'api' CHECK (origin IN ('api', 'admin_test')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_media_jobs_due ON media_jobs (status, next_poll_at);
CREATE INDEX IF NOT EXISTS idx_media_jobs_user ON media_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_jobs_created ON media_jobs (created_at DESC);
```

### 8.10 配额与保留期的清理
`media_jobs` 终态行保留 `MEDIA_JOB_RETENTION_DAYS`（30）后由 `pruneOldJobs()` 删除（挂在调度器的小时拍上）；`capability_quotas` 行随调用方存在（行数 = 活跃调用方 × 6），
**只清理「`daily_limit IS NULL` 且 `window_started_at` 早于当前 UTC 日」的行**（无覆盖、且今天的计数已作废）——带覆盖的行永不清理（§5.4 RV-7）。

### 8.11 `request_logs` 增量列（走 `ADDITIVE_COLUMNS`，全部可空，**旧行读回为 NULL = 与媒体无关**）
`capability TEXT` · `capability_provider_id TEXT` · `job_id TEXT` · `asset_id TEXT` · `user_id TEXT`。
索引（放 `ADDITIVE_COLUMN_INDEXES`）：`idx_request_logs_capability (capability, created_at DESC) WHERE capability IS NOT NULL` ·
`idx_request_logs_user (user_id, created_at DESC) WHERE user_id IS NOT NULL`。

### 8.12 不变的数（评审与验收的口径，一处汇总）
表 **22 → 32** · `request_logs` **23 → 28 列**（RV-16 校正；`.claude-index/index.md` 头部写的「20 列」同样有误，WP-14 重新生成索引时一并更正）· 路由处理器 **67 → 99** · `NAV_ITEMS` **10 → 12**（现值 10，钉在 `tests/ui/tier-nav.test.ts:128`）·
环境变量 **+17** · 错误码 **28**（另有 6 个任务级 `error_code`，见 §5.7.B / AC-17）· 能力 **6** · 预设 **6** · 适配器 **6** · `SEALED_COLUMNS` **+1**。

---

## 9. 界面设计（Admin / User）

### 9.1 设计基准与通用约束

- **风格**：Anthropic 的克制排版 + Supabase 的信息密度。沿用 `globals.css` 令牌与 `components/ui/*`；不新增颜色令牌，不引第三方 UI 库。
- **一个页面一个主张**：管理台 = 「把能力配好并证明它能用」；Studio = 「做东西」。两者**不互相渗透**：Studio 里没有任何上游 / 凭证 / 出网字样。
- **状态三重可见**：颜色 + 文字 + `sr-only`；异步动作三态（进行中 / 成功 / 失败）+ Toast；`aria-live="polite"` 播报探针结果与任务状态变化。
- **危险动作说清后果**：取消视频 →「上游任务不会被取消，仍会继续运行并计费」；删除凭证 →「不可恢复」；删除上游 → 写出**将被删除的凭证数与将被标记取消的进行中任务数**；批量清理失败 Key → 弹窗里写出**将删除的数量**并把它作为 `expectedCount` 回传；
  计费实测 →「将产生真实费用」。
- **空态给下一步**，不写「暂无数据」；**错误给原因和下一步**，不只写「失败」。
- **响应式**：≥ 1024 px 双栏 / 表格；< 640 px 表格折叠为卡片、抽屉变全屏、页签折进「更多」；320 px 无横向滚动。
- **键盘**：全部对话框 / 抽屉用既有 `use-dialog-behavior`（Esc 关闭、焦点陷阱、关闭后焦点回到触发元素）；表格行可聚焦；`prefers-reduced-motion` 时去掉进度动画。
- **文案**：全部走 i18n，中文首帧；组件文件里**零汉字**。

### 9.2 管理台 `/console/capabilities`（`adminOnly`）

页头：标题「能力管理」+ 一行总览（`N 个能力就绪 · M 个需要处理`）。六个页签：

**① 总览（能力矩阵）**——默认页。每行一个能力：

| 列 | 内容 |
|---|---|
| 能力 | 图标 + 名称 + 形态标签（同步 / 异步 / 流式 / 检索） |
| 开关 | `Switch`（即时生效，失败回滚并 Toast） |
| 就绪度 | `ReadinessBadge`（§3.2 六态，点击展开 `reason` 与「下一步」按钮） |
| 设置清单 | 三枚小标记 `① 开关 ② 上游 ③ 凭证已测`，灰 / 绿，点击跳到对应抽屉 / 对话框 |
| 档位 | `B S P` 三枚迷你徽章（实心 = 开放），点击打开 `GrantsDialog`（三个开关；写明「未勾选的档位调用将得到 403 tier_denied」） |
| 今日 | 调用数 / 错误数（来自 `byCapability` 与 `today`） |
| 每人日额度 | 行内编辑（`0` = 不限；输入框旁标注单位：张 / 条 / 千字 / 次；提示「UTC 零点重置」） |

首次进入（所有能力都 `no_provider`）顶部出现**引导卡**：`① 选一个能力 → ② 添加上游 → ③ 贴入 Key → ④ 点「测试」`，卡内按钮直达第一步。
**这就是「设置清单」的意义：管理员不读文档也知道下一步点哪里。**

**② 上游与凭证**——能力筛选条（全部 / 六个能力）+ 上游卡片列表。卡片：名称、预设徽章（`Seedream` / `Pexels` …）、启停 `Switch`、上下移（= `position`，即 failover 顺序）、
**池汇总条**（可用 / 冷却 / 失效 / 停用，分段着色 + 文字计数）、**最近探针**徽章（`ok · 120 ms · 3 分钟前` / 红色 `invalid_credentials`）、
**实测徽章**（`已实测 · 2 小时前` / `未实测`；ARK 的 `ok` 旁加提示「密钥有效，模型是否开通请实测」）、**出网徽章**（`直连` / `机场池 ×2 · 故障转移`）、
`测试 ▾`（探针 / 实测）、`编辑`、`出网`、`删除`。
- **新建上游**（Modal，三步）：选能力（从矩阵进入则预选）→ 选预设（卡片列表，说明「Seedream 与 Seedance 使用不同的 Key」）→ 名称 + **按预设声明渲染的字段**（`PresetFields`：
  TTS 的 `resource_id` 下拉、视频的默认模型下拉 + 自定义模型 + 档位…；`base_url` 默认折叠在「高级」，附 SSRF 说明）+ 高级（超时、Key 策略、最大换 Key 次数）。
  成功后**直接打开该上游的抽屉并聚焦「添加凭证」**。
- **上游抽屉**（右侧，宽 720，窄屏全屏）四个分区：**设置**（可改全部字段）、**凭证池**、**出网**（复用 `ProviderEgressDialog` 的内容，§5.12）、**活动**（该上游的事件时间线）。
- **凭证池**：顶部**过滤条带计数**（全部 / 可用 / 冷却中 / 失效 / 已停用 / 已过期，计数来自 `summary`）+ 搜索；工具条：`添加`（Modal：单把 / **粘贴多行**，
  提交后显示 `新增 N · 重复 M · 无效 K` 的结果摘要，无效行逐条列出行号与原因）、`全部测试`（分批 ≤ 25 把、并发 ≤ 5，进度条 + 可取消）、
  `清理失败`（仅当存在失败 Key 时出现；确认框写出数量并回传 `expectedCount`）。表格列：☐ · 标签 · 掩码 Key · 状态（健康 + 可用性）· 最近检测 · 成功 / 失败 · 到期 · RPM · 行操作（测试 / 启停 / 编辑 / 删除）。
  **每次测试后行内状态立即刷新**（L-14：上一轮凭证池的「测试」丢弃了结果且不刷新，界面永远停在测试前的健康值）。

**测试的呈现**（`TestResultCard`）：一个结果卡，**不是 ✓ / ✗**。结构：结果徽章 + 一句人话诊断 + 「下一步」建议 + 时延 + （若经机场）节点名 + 可展开的 `原因`（已脱敏）。
七个探针结果的建议文案意图（中英各一份，写进 `capability.probe.*`）：

| outcome | 诊断 | 下一步 |
|---|---|---|
| `ok` | 密钥被接受 | （ARK：「模型是否开通请点『实测』」） |
| `invalid_credentials` | 密钥无效或已撤销 | 检查是否贴错 / 是否属于该服务的另一产品线 / 是否过期 |
| `not_entitled` | 密钥有效，但账号无权使用该模型 / 音色 / 资源 | 到服务商控制台开通对应模型，或换 `resource_id` / 音色代际 |
| `rate_limited` | 触发上游限流 | 稍后再试；考虑多加几把 Key 或设置 RPM |
| `unreachable` | 连不上上游 | 检查 `base_url`、网络；境外服务请绑定出网机场 |
| `upstream_error` | 上游返回 5xx | 稍后重试；持续出现请查看服务商状态页 |
| `unverifiable` | 本预设无法在不计费的前提下验证 | 用「实测」 |

**实测对话框**（`LiveTestDialog`）：展示「将运行什么」（每能力的写死样例，§5.10）+ 计费能力的红色提示与确认勾选 → 运行 → 进行中状态 → 结果卡 + **预览**
（图片直接显示、音频内联播放、视频轮询到完成后播放、检索显示前 3 条缩略图 / 试听）。

**③ 任务**——全站视频任务表：状态过滤、用户、模型、阶段、耗时、错误；行操作：取消（确认框写明上游仍计费）、预览。
**④ 配额**——上半：六个能力的默认日额度（行内编辑）；下半：**覆盖列表**（先选「账号 / Key」再列出，行内编辑 `dailyLimit`，`0` 不限，删除 = 恢复继承；显示今日已用）+「添加覆盖」（带搜索的账号 / Key 选择器）。
**⑤ 资产**——全站资产表（缩略图、类型、大小、归属、来源、创建 / 过期）、删除、**「清理过期」**（先 `dryRun` 弹窗展示将清理的行数 / 字节数，再确认）、顶部总占用 + **占用 Top 10 用户**（读 `usage.topUsers`，§5.8.4；点击用户名即按该用户过滤下方表格，便于清理大户）。
**⑥ 活动**——事件时间线（健康变化 / 凭证增删 / 测试 / 开关 / 档位 / 配额），可按类型与上游过滤。
**（RW-4，v3 修订）** 页签先选**能力**（默认第一个需要处理的能力），数据来自 `GET /api/admin/capabilities/{id}/events`：一次请求拿到该能力的**全部**事件——能力级（谁关了它、谁改了档位 / 额度）
与各上游级，**含已删除上游的历史**；「上游」筛选器多一项「仅能力级」，并且**可分页**（v2 的「全部」是对每个现存上游各发一次请求、浏览器里合并、只显示最新 100 条，既读不到能力级事件，也读不到已删除上游的证据）。
每行显示**操作者**与相对时间，悬停显示绝对时间。操作者今天只在 DTO 里（`actor`）而没有渲染——一条没有「谁」的审计记录不算审计：
服务端 `describeEvent` 把 `user:<id>` 解析为账号名（账号已不存在 → 「已删除账号」，不回显 id 之外的任何账号信息），`system:*` 在界面里本地化为「系统 · 探针 / 流量 / 调度」。

### 9.3 Studio `/console/media`（`requiresAuth`；游客由外壳既有的登录遮罩接管）

页头：标题「创作室」+ 当日额度小计（`QuotaMeter`：`图片 17/20 · 视频 4/5 …`，悬停显示「UTC 零点重置」）。五个页签；每个生成类页签都是**左表单 / 右结果画布**：

- **图片**：提示词（字数计数 `n/2000`）· 尺寸（来自 `limits.sizes`，以比例示意图的单选卡呈现）· 张数（1–4）· 水印开关 · 参考图（上传 / 粘贴 URL，**≤ 1 张**，文案说明「多图请先自行合成」）· 提交。
  结果：图片网格（点击放大查看器）；**部分成功**显示「2/3 张成功」+ 重试失败项；每张有 下载 / 复制链接 / 删除 / **用作参考图**（把 `asset.url` 填进「参考图」，再生成一版；§5.7.A 的本站资产引用，RV-10）。
  「我的产物」里的图片卡同样有这个动作，并在视频页签有「用作首帧 / 尾帧」——**图生视频是 Seedance 最常用的路径，不能要求成员先下载再重新上传**。
- **视频**：提示词 · 模式（文生视频 / 首尾帧 / 多参考图，选项由所选模型的 `modes` 决定，不支持的灰掉并说明）· 模型（`limits.models`）· 时长（4–12 滑块）· 分辨率 · 画幅 · 水印 · 帧图输入。
  提交后出现**任务卡**：阶段条（排队 → 生成 → 下载 → 完成）、已耗时、`取消`；完成后内联播放。轮询 2 s 起退避到 5 s，**页签隐藏时暂停**。
  失败按 `error.code` 给可行动文案：`content_rejected`「换个提示词」、`submission_unknown`「提交结果未知，请先到上游确认再重试」、`local_deadline_exceeded` / `upstream_task_expired`「已超时，可重新提交」。
- **语音**：文本（`n/MAX`）· 音色（按分类 / 语言分组的搜索下拉，来自 `limits.voices`）· 语速（0.5–2.0）· 合成（走 `response:'url'`）→ 内联播放器 + 下载。
- **检索**：分段控件（图片 / 视频 / 音效）+ 查询框 + 该能力的筛选芯片（方向 / 颜色 / 排序 / 类型 / 时长）；结果区：图片为瀑布流，视频为带悬停预览的卡片，音效为带内联试听与波形图的列表行；
  **署名页脚必显**（`attribution`）；`加载更多`（`nextCursor`）；每项 `保存到我的产物`（`ingest`，成功 Toast）。音效处标注「预览音质」。
- **我的产物**：两个区——产物网格（类型过滤、删除；显示过期倒计时）与我的任务列表（状态过滤）。数据来自 `/api/me/media/*`。

**不可用态**（`UnavailableNotice`）：能力 `available:false` 时，表单整体置灰并显示原因与行动——`capability_disabled`「管理员已关闭此能力」、`tier_denied`「你的账号档位暂未开通，请联系管理员」、
`capability_not_configured`「管理员尚未配置，请稍后再来」；**不暴露任何上游信息**。额度耗尽时提交按钮禁用并写明「UTC 零点重置」。

### 9.4 导航、i18n 与可达性

- `nav.ts` 追加：`/console/media`（`requiresAuth`，图标 `Clapperboard`，紧跟 `models`）与 `/console/capabilities`（`adminOnly`，图标 `Blocks`，紧跟 `routes`）。
  词条 `nav.media.label|hint`、`nav.capabilities.label|hint`（中文：创作室 / 能力管理）。
- **可达性断言（L-14，AC-26）**：每个 `/api/admin/capability*` / `/api/admin/media-*` / `/api/me/media/*` 路由至少被**一个**控制台 API 函数引用，
  每个 API 函数至少被**一个**组件引用——「写完了却没挂到页签」「端点在控制台不可达」这类缺陷从此是红灯，不是 Review 里的发现。

---

## 10. Testing & Acceptance Criteria（测试与验收标准）

### 10.1 测试门（五道，全绿才算完成）

```
npm test                                              # tests/unit/**（根 vitest.config.ts）
npx vitest run --config tests/ui/vitest.config.ts      # tests/ui/** + tests/users-admin-ui/**
npx vitest run --config tests/integration/vitest.config.ts   # 真 socket / 真桩上游（fileParallelism:false）
npm run typecheck
npm run build                                         # 构建前 Remove-Item Env:\NODE_ENV；next dev 与 next build 不得同时跑
```

**桩上游**：新增 `tests/integration/media-stub-upstream.mjs`，在 `127.0.0.1` 随机端口模拟六种上游（ARK 图 / 视频创建与轮询、TTS NDJSON 帧、Unsplash / Pexels / Freesound 的分页）
以及一个提供**带真魔数的最小 PNG / MP4 / MP3 夹具**的「CDN」端点；测试里设 `MEDIA_ALLOW_PRIVATE_UPSTREAM=on`（仅放开 `base_url` 与**上游返回的**产物 URL；
**客户端提交的** URL 的私网拒绝是常量，与该开关无关，§5.8.1）。**金丝雀**：被拒绝的路径一律把 `base_url` 指向 `http://canary.invalid`，断言「零 DNS / 零连接」，
以此证明「拒绝发生在上游调用之前」，而不是「恰好连不上」。

**迁移用例的坑（L-15）**：「旧库升级」用例必须用 `loadSqliteModule()` 拿原始连接、在 `getDb()` 打开该文件**之前**构造旧库，并用 `db.prepare()` 而不是模块级 `queryAll` 断言表清单
（后者会顺带打开并迁移那个文件，「升级前」的断言永远看不到旧状态）。

### 10.2 验收标准

| id | 验收标准 | 验证方式 |
|---|---|---|
| AC-1 | 10 张新表与 5 个新列在**旧库文件**上启动时自动补齐、既有行保留、二次启动不报 `duplicate column`；种子恰好 6 行且**重 seed 不复活被关掉的能力**（`enabled=0` 保持） | `tests/unit/media/schema.test.ts` |
| AC-2 | 6 个预设的端点 / 认证头 / 字段枚举与 §4 逐字一致；Seedream 体恰为六个字段（`n:1`、`response_format:'url'`，有图时是 `image` 而**非** `image_urls`）；预设 ↔ 适配器一一对应；`adapters/**` 静态扫描不含 `queryOne` / `execute` / `fetch` / `Date.now` / `process.env` | `tests/unit/media/adapters/*.test.ts` + `presets.test.ts` |
| AC-3 | 视频档位表三处一致（适配器 / `limits.models` / 控制台下拉）；自定义模型 id 的接受与拒绝样例；`ratio` 在「有图且非 reference」时为 `adaptive`；`generate_audio:false` 仅 `seedance_2*`；`camera_fixed` 仅「请求为真且档位支持」时才发 | `adapters/ark-video.test.ts` + `ui/media/video-tab.test.tsx` |
| AC-4 | TTS：成功帧 `0` 与 `20000000`、字符串形态的 `code`、半行跨 chunk、空音频 → `invalid_provider_response`；`speech_rate` clamp；音色按 `resource_id` 代际过滤；表外合法音色 id 放行、非法拒绝 | `adapters/volcano-tts.test.ts` |
| AC-5 | 五种拒绝（`capability_disabled` / `tier_denied` / `not_configured` / `quota_exceeded` / `too_many_inflight`）都**不触达上游**（`.invalid` 金丝雀）；`DenialReason` 每个值都有 `mediaDenial()` 映射且与 §7.5 一致（表驱动）；`tier_denied` 写一行审计；被拒请求**不消耗配额**；**第 5 步被拒时第 4 步的并发槽已释放**（连续 3 次 `quota_exceeded` 之后，额度重置的第一次请求不得得到 `too_many_inflight`，RV-26）；**视频并发提交竞态**：同一调用方并发提交 `MEDIA_MAX_LIVE_JOBS_PER_CALLER + 2` 条（上游桩延迟返回），恰好 `MAX` 条放行（DB 活跃数 + 提交中计数，RV-6） | `tests/unit/media/api/guards.test.ts` + `access.test.ts` |
| AC-6 | 配额预占原子：50 并发打 `dailyLimit=10` 恰好 10 个成功；跨 UTC 零点的 `release` 不减成负数；`admin` 免配额而**系统级 Key 不免**；覆盖行 `0` = 不限、「恢复继承」= `daily_limit` 置 NULL 且**当日 `used_today` 保留**（设覆盖 → 用掉 → 恢复继承，当日计数不归零）；覆盖列表**不含**纯日计数行（`daily_limit IS NULL`）；小时拍只清理「无覆盖且窗口已过」的行（RV-7）；检索也计 1 | `quota.test.ts` |
| AC-7 | 任务状态机覆盖 §5.7.B 表的**全部行**（含「轮询瞬时失败保持原状」「轮询 401 / 403 换凭证」「轮询 404 全部凭证 → `expired`」）+ `submission_unknown`；`claimJob` 并发只有一个赢家（**认领 `UPDATE` 把 `next_poll_at` 推到租约之后**，第二次认领得 `changes === 0`；租约过期后可被重新认领）；**完成写与取消互斥**：取消先到则迟到的完成回滚、不留资产行 / 孤儿文件，完成先到则取消得 409；轮询优先用提交时的凭证（**含已停用者**）；**无人查询的过期任务由 `expireOverdueJobs` 迁到 `expired`**；终态 cancel → 409；失败 / 取消不退额，提交失败退额 | `jobs.test.ts` |
| AC-8 | TTS 流：首帧前失败 → JSON 信封；首帧后失败 → 断流且日志 `stream_truncated`；响应头里**没有** `x-media-truncated`；`'url'` 返回 `asset` | `gateway/speak.test.ts` |
| AC-9 | 落盘超限中途 abort 且**无 DB 行、无残留 `.part`**；同 sha256 只占一份文件；删一行另一行仍可读；软删满宽限期才物理删；purge 报告三个计数分开；并发「purge ↔ 同 sha 写入」不丢文件 | `assets.test.ts` |
| AC-10 | `Range` → 206 + `Content-Range`；越界 → 416 + `Content-Range: bytes */<size>`、多区间 / 非法 `Range` 头 → 忽略并回 200 整体；`ETag` / 304；他人资产 GET **与 DELETE** 都 404；无主资产**仅其产生者的 Key 与 admin** 可读（其余登录者 404，RV-13）；**只有会话 Cookie** 也能取到字节；`nosniff`；SVG / HTML 嗅探 → 415；**行在、文件缺失（如主备切换后）→ 404 `not_found` 且不抛、不 500**（RV-15） | `api/guards.test.ts` + `assets-serve.test.ts` |
| AC-11 | 任何响应体、`capability_events.detail`、`last_error`、`params_json` 都不含明文 Key / `Authorization` 片段（**对全部客户侧与管理侧响应做泄漏扫描**） | 集成套件的泄漏扫描 + `api/guards.test.ts` |
| AC-12 | 401 / 403 矩阵：游客 401；member 打 `/api/admin/**` 403；`/api/me/media/*` 只见本人；**系统级 Key `isAdmin=false`，对他人资产 / 任务 GET / DELETE / cancel 一律 404**，admin 自持 Key 放行；系统级 Key **能**读 / 查 / 取消**自己产生的**无主资产与任务（`ownsRecord`，RV-13） | `api/guards.test.ts` |
| AC-13 | 绑定机场且池空、`allow_direct_fallback=0` → `503 egress_unavailable`，**零直连**；探针 / 轮询 / 下载 / 实测都经该上游的计划（探针 spy）；`resolveEgressPlan('<string>')` 旧用法仍通；`tests/unit/egress/**` 一个不红；**删除机场**（`deleteAirport`）同事务内也清掉 `capability_provider_egress_airports` 行并把指向其节点的 `capability_provider_egress.pinned_node_id` 置 NULL（`PRAGMA foreign_keys` 在部分构建上是尽力而为，不能只靠 `ON DELETE`，RV-8）；**直连路径的超时**：桩上游发完响应头后永不发体，`provider.timeout_ms` 到点后调用以 `timeout` / `submission_unknown` 结束且并发槽被释放（RV-3） | `tests/unit/egress/**` + `gateway/attempt.test.ts` |
| AC-14 | 5 个新列写入并可读回；媒体行 `protocol='media'` 且 token 列为 NULL；`byModel` 不含媒体行、`byCapability` 与日志一致；`/api/me/logs` 含自己经 Cookie 调用的媒体行、不含他人的；`capability` 过滤生效 | `logs-stats.test.ts` + `member-api` 用例 |
| AC-15 | 真桩上游端到端：出图（`count:3` 含 1 次失败 → `failed:1`）、出片（排队 → 运行 → 成功 → 下载 → 可 `Range`）、TTS（`url` 与 `stream`）、三路检索**翻到第 3 页**、探针七种结果、实测（免费 / 计费） | `tests/integration/media-*.integration.test.ts` |
| AC-16 | member 看到 `/console/media`、被 `/console/capabilities` 遮罩；`NAV_ITEMS` 恰好 12 项且每项恰好一个标记 | `tests/ui/member-shell.test.tsx` + `tier-nav.test.ts` |
| AC-17 | 两语言词条齐全（`zh-CN` 为 `Record<MessageKey,string>`）、键名过正则、组件零汉字、无死词条、28 个错误码**与 6 个任务级 `error_code`**（`submission_unknown` / `upstream_generation_failed` / `upstream_task_expired` / `local_deadline_exceeded` / `asset_download_failed` / `invalid_provider_response`，Studio 任务卡按它们给可行动文案，RV-19）都有双语文案 | `i18n-dictionary.test.ts` + `i18n-coverage.test.ts` |
| AC-18 | 路由总数 **67 → 99**，清单与 §6.3 逐项一致（客户侧 11 + 管理侧 19 + 成员侧 2 = 32）。**一期口径；第二轮（v3 / RW-4）新增 1 条管理侧路由后为 100，所有钉死该数字的测试与文档同步，口径见 §15.2** | `toolchain.test.ts` + `airport-api/inventory.test.ts` |
| AC-19 | **LLM 面零回归**：既有三套测试全绿，除 §6.5 列出的「故意要改的期望」外无任何断言被改 / 被删 | 三套全量 |
| AC-20 | 17 个新变量都在 `.env.example` 中有注释与默认值；getter 对越界 / 非数字值回落默认并 clamp（表驱动） | `tests/unit/media/env.test.ts` |
| AC-21 | `SEALED_COLUMNS` 含 `capability_credentials.key_enc`；轮换后媒体凭证仍可解密（往返） | `tests/unit/provider-credentials/rotate-key.test.ts` |
| AC-22 | 调用方双路径：只带 Cookie 成功、只带 `ar-` Key 成功、两者都带以 Key 为准、都没有 → 401 且 body 为 `{error:{message,code:'authentication_error'}}`；owner 被停用 → 与未知 Key **同一个** 401；**只靠 Cookie 的非 `GET` / `HEAD` 请求：`Sec-Fetch-Site` 为 `cross-site` 或 `same-site`（含未知取值）→ 同一个 401，缺省 / `same-origin` / `none` 放行**（RV-25；**v3 / RW-1 把 `same-site` 从放行改为拒绝**——兄弟子域页面发出的请求正是 `same-site`）；**只靠 Cookie、带请求体、`Content-Type` 非 `application/json`（如 `text/plain`、表单）→ 400 `invalid_request`**，`GET` / `HEAD` 与无请求体的请求不受影响（RW-1）；带 `ar-` Key 的调用不受这两条任何影响（含不带 `Content-Type` 的 `curl -d`）；owner 被停用的 Key 与未知 Key 仍是同一个 401 | `api/guards.test.ts` |
| AC-23 | SSRF 穷举：`127.0.0.1` / `169.254.169.254` / `[::ffff:127.0.0.1]` / `0x7f.1` / `localhost` 判失败且**零连接**；跨 host 重定向失败；**视频首帧 / 尾帧 / 参考图列表 / 图片 `referenceImage`** 全部过守卫；`ingest` 的非白名单公网 host 被拒；管理员 `base_url` 私网被拒（除非开关）；**`ingest.downloadLocation`（RV-1，P0）**：非 `base_url` 同源 / 路径不匹配 / 查询串超长 / 预设未声明 `downloadLocationPath` 的上游一律 `400`，**且金丝雀主机收到 0 个请求、0 个 `Authorization` 头**（断言「带凭证的请求只发往 `base_url` 同源」）；`assetHostSuffixes` 对 `evilimages.unsplash.com` / `images.unsplash.com.attacker.net` 判失败 | `adapters/url-guard.test.ts` + `api/guards.test.ts` |
| AC-24 | 分类器逐行覆盖 §5.9 的表（状态 × body × 网络阶段 × 幂等）；Unsplash 403 → `rate_limited` 且轮换；**不确定提交的付费 POST 恰好只有 1 次上游调用**（spy；**含 502 / 504**，而 500 / 503 仍换 Key，RV-4；**经机场节点时同样成立，见 AC-32**，v2 只测了直连）；全部凭证限流 → `429 upstream_rate_limited` + `Retry-After` | `classify.test.ts` + `gateway/attempt.test.ts` |
| AC-25 | 凭证池：顺序 / 冷却阶梯 / `ok` 清冷却 / 5 s 去抖 / `model_denied` 不记账；探针 `not_entitled` 只动「最近检测」；round-robin 游标每请求每上游只前进一次；`bulk` 的 `scope_changed`；「清理失败」只删失败项；批量新增按指纹去重并返回三类计数；删除即时生效 | `tests/unit/media/credentials/*.test.ts` |
| AC-26 | **契约对拍与可达性**：对每个管理侧端点，控制台 API 函数能解析**真实处理器**的响应（信封 / 字段名）；每个媒体管理路由被至少一个客户端函数引用、每个函数被至少一个组件引用 | `tests/ui/capabilities/boundary.test.ts` + `reachability.test.ts` |
| AC-27 | 实测：**能力 `enabled=0` / 上游 `enabled=0` / 凭证 `enabled=0` 时探针与实测照样能跑**（RV-14）且不占并发槽、不预占配额；免费能力免确认；计费能力无 `confirmBilled` → 400 `confirm_required`；**不计配额**但写一行日志；产物 `origin='admin_test'` 且 24 h 过期；钉住指定上游 | `livetest.test.ts` |
| AC-28 | UI 行为：就绪度六态与设置清单进度（**含 `down` ↔ `degraded` 的冷却边界**：全部持久坏且仍在冷却 → `down`，冷却一过 → `degraded`「等待重新验证」，且此时请求真的会放行并「观察」该 Key，RV-2）；上游表单由预设声明渲染；凭证新增显示 `新增 / 重复 / 无效` 摘要；「清理失败」带 `expectedCount`；**测试后行内状态刷新**；视频取消确认框含「上游仍会计费」；Studio 不可用态不暴露上游信息；检索结果恒显署名页脚（`attribution.url` 渲染前做 `http` / `https` 协议白名单）；Studio 的「用作参考图 / 首帧」把 `asset.url` 填进表单 | `tests/ui/capabilities/*.test.tsx` + `tests/ui/media/*.test.tsx` |
| AC-29 | **归属与引用（RV-10 / RV-13）**：`ownsRecord` 被资产与任务**共用**（无第二份实现，静态扫描）；无主资产对其他登录者 404、对产生它的系统级 Key 与 admin 200；管理员实测产物 `user_id` 为该管理员；资产 / 任务 id 为 `randomUUID()` 形态；**本站资产引用**：参考图 / 首帧 / 尾帧 / 参考图列表里的 `/api/v1/media/assets/{id}` 解析为 `data:` URI（上游桩收到的是 data URI，且**零 DNS / 零连接**），他人资产或非图片 → 400 `invalid_request`，不匹配该模式的相对路径 → 400；`params_json` 里落的是 `{type:'asset', id}` 而非 base64 | `tests/unit/media/ownership.test.ts` + `gateway/references.test.ts` + `api/guards.test.ts` |
| AC-30 | **容量与入库校验（RV-11 / RV-12）**：用户累计超 `MEDIA_USER_STORAGE_MB` → `413 storage_quota_exceeded`（下载前按 `Content-Length` 预判、落盘后在写行事务里复判；超限无行、无残留 `.part`），`admin` 免、`0` = 不限、同 sha 多行各自记账；`ingest.attribution` 的 `javascript:` / `data:` URL、超长 `text`、客户端自报的 `source` 一律被拒或丢弃；`GET /api/admin/media-assets` 的 `usage.topUsers` ≤ 10 | `assets.test.ts` + `gateway/ingest.test.ts` |

### 10.3 手工验收（部署后 10 分钟，对应 Live test 的人工版）

1. 管理员登录 → `/console/capabilities` → 引导卡 → 新建 `ark-seedream` → 贴 Key → 探针 `ok` → **实测**（确认计费）→ 预览出图。
2. 打开 `ai_image` → 用成员 `ar-` Key `POST /api/v1/media/images/generations` → 浏览器（**只有 Cookie**）打开 `asset.url`，图片显示。
3. 建 `ark-seedance` → Studio 提交 5 s / 720p → 任务卡看到 排队 → 生成 → 下载 → 完成，视频可拖动进度条（206）；中途取消另一条，确认框含「上游仍会计费」。
4. 建 `volcano-tts`（`resource_id=seed-tts-2.0`）→ 合成一句话，内联播放；换一个 1.0 音色，探针 / 合成得到可行动的 `not_entitled` 提示。
5. 建 `pexels`，**绑定出网机场** → 检索 `ocean`，卡片带署名 → `保存到我的产物` 成功；翻到第 3 页。
6. 关掉 `ai_image` 的 `standard` 档 → standard 账号 `403 tier_denied`，日志页出现 `403` 行（能力徽章 `ai_image`）。
7. 把某成员的 `ai_image` 覆盖额度设 2 → 第三次 `429 quota_exceeded`，Studio 额度条变红并禁用提交。
8. 把一把 Key 改成错的 → 探针 `invalid_credentials`，池内状态变「失效」，矩阵就绪度变 `down`；再点「清理失败」，确认框数量正确。
9. `base_url` 指向返回私网 URL 的桩 → 判定失败，**无任何内网连接**。
10. 两个账号各生成同一张图 → 磁盘只一个文件；删一个 → 另一个仍能打开。

---

## 11. Risks & Mitigations（风险与缓解）

| id | 风险 | 对策 |
|---|---|---|
| R-1 | 付费 POST「已发出、没回应」时换 Key / 上游重试 → **重复扣费** | §5.9 的 `submission_unknown`：不确定提交**绝不自动重试**；AC-24 用 spy 证明恰好 1 次上游调用。**v3（RW-2）：经机场节点的路径此前不成立**——出网层把「请求体已发出后」的错误也当「可换节点 / 换上游重试」；由 `EgressError.requestSent` + `retryAfterSend` 补齐，AC-32 钉住 |
| R-2 | 上游悄悄改字段 | 关键字段缺失统一映射为 `invalid_provider_response`；契约夹具用真实响应样本；探针第一时间暴露 |
| R-3 | 上游产物 URL 有时效，延迟下载会丢 | 同步路径在本请求内下载；视频在 `succeeded` 的**同一次轮询**里下载（`phase=downloading`），失败重试 3 次才 `failed: asset_download_failed` |
| R-4 | 磁盘无限增长 | 内容寻址去重 + 保留期（图视频 30 天 / 音频 7 天）+ 宽限期硬删 + 256 MiB 单文件上限 + **每用户累计上限**（`MEDIA_USER_STORAGE_MB`，§5.8.4，RV-11）；管理台资产页显示总占用与占用 Top 10 |
| R-5 | 网关成为 SSRF 跳板 / 任意 URL 存储 / **凭证外泄** | §5.8.1 的守卫覆盖**五类** URL（含 `downloadLocation`，附带凭证的请求只能发往 `base_url` 同源，RV-1）；`ingest` 限检索 CDN host（精确 host 或点前缀后缀，RV-22）；不做 `custom-http` |
| R-6 | 轮询把额度烧光（重复下载 / 重复轮询） | `claimJob` 条件 UPDATE 单赢家；`asset_id` 非空即跳过下载；退避上限 30 s |
| R-7 | TTS 流式后不能改状态码也不能补响应头 | 首帧后失败只能断流；**不使用** `x-media-truncated`；确定性需求用 `'url'` |
| R-8 | 配额计数漂移 | 预占即计数、失败回滚、窗口滚动后不退；崩溃只会「少给」 |
| R-9 | **DNS rebinding 的 TOCTOU**：本地解析通过后，`fetch` 再次解析可能指向内网 | 解析校验 + 手工重定向逐跳重检 + 经机场时 DNS 在节点侧解析；**登记为已接受的残留风险**，闭合方式（固定解析的 undici Agent）列入 §14 D-14 |
| R-10 | 进程内并发计数在重启 / 多进程下失效 | 单进程是项目既定前提（README §13）；视频用 DB 里的活跃任务数，不靠内存；多实例列入不做 |
| R-11 | 管理员实测意外烧钱 | 计费样例必须 `confirmBilled`；样例是最小规格；每次实测写日志 |
| R-12 | 密钥泄漏（响应 / 日志 / 事件 / `params_json`） | 只回掩码；上游体不回显；`redact*` + `scrubKeyShaped`；AC-11 全量泄漏扫描；密钥轮换清单覆盖（AC-21） |
| R-13 | **范围蔓延**（上一轮 3 期叠到 39 表 / 128 路由） | §2 / §14 的边界是硬的：一期预算 **10 表 / 32 路由 / 6 能力**。若实施超支，**裁剪顺序**：先「活动」页签 → 资产页的 dry-run → 批量测试进度条 → 配额覆盖的搜索选择器；**不裁**：就绪度、探针 / 实测、SSRF、配额、归属校验、i18n |
| R-14 | 免费上游限流（Unsplash 50 次 / 小时量级）被一个用户打满 | 检索也计配额；凭证级 `rpm_limit` 软限；`429 upstream_rate_limited` + 界面解释；多 Key 池分摊 |
| R-15 | 控制台体量大，双语债务 | AC-17 的三道机器把关（键名正则 / 零汉字 / 无死词条）；`MessageKey` 编译期反推 |
| R-16 | 开发环境陷阱（本机 `NODE_ENV=production`；`next dev` 与 `build` 共享 `.next`；instrumentation 的写法；含反斜杠的内容经 heredoc 写文件会被吃掉） | WP 备注逐条列出；`instrumentation.ts` 保持「正向 if + 动态 import」；写含转义的代码用 Write / Edit 工具 |
| R-17 | **本文与未入库产物被误清空**（上一轮 `spec.md` 因一次换行归一化被写成 0 字节） | L-16：实施前先把 `docs/plans/**` 备份到 scratchpad 或尽早提交；批量改写文件前逐个「先读后写」 |
| R-18 | **主备部署下的媒体面**（RV-15）：备机跑调度器会重复轮询 / 下载；快照不含资产文件，切换后历史产物 404 | §12「主备部署的影响」：`MEDIA_JOBS=off` 进 `standby.env` 并随 promote 翻转；资产目录追加 rsync（推荐）或在 README 声明不在 RPO 内；应用侧「行在文件缺失 → 404」 |
| R-19 | **Cookie 路径可达付费 `POST`**（RV-25）：`SameSite=Lax` 挡不住同站不同源页面 | `authorizeMediaCaller` 对「仅 Cookie 的非 GET」要求 `Sec-Fetch-Site ∈ {same-origin, none, 缺省}`（**v3 / RW-1：v2 放行 `same-site`，恰好放行了兄弟子域**）并要求带体请求为 `application/json`（§5.2）；既有 `/api/admin` / `/api/me` 不动（范围外；**同样的兄弟子域缺口在它们身上同样存在，登记为 D-26**，建议第三轮把这段守卫抽成共享函数后一并套上）。残余：不发 `Sec-Fetch-Site` 的旧浏览器 + 无体 `POST`（取消任务）仍可被触发，需先知道 `randomUUID()` 任务 id |
| R-20 | **付费 POST 的超时 / 502 / 504 被当成可重试**（RV-3 / RV-4）→ 重复扣费或无限挂起 | 自带 `AbortSignal` 超时（直连路径上游 `fetch` 不设超时）；502 / 504 对不幂等请求按 `submission_unknown`；经节点「已发出」不重发（RW-2）；AC-13 / AC-24 / AC-32 钉住 |
| R-21 | **（v3）第二轮改共享出网层**（RW-2：`egress/types.ts` · `dialer/request.ts` · `attempts.ts`）：LLM 面回归 | 纯增量：新字段可选、新入参缺省 = 现状；`tests/unit/egress/**` 与 LLM 三套测试一个不红是硬条件；只有媒体 `tryCredential` 传 `retryAfterSend: false` |
| R-22 | **（v3）显式删除即时 `unlink`**（RW-3）：与同 sha 的并发写入 / purge 争用；`unlink` 失败 | 全程在 `withShaLock(sha)` 内；事务内判定引用、提交后才 `unlink`；`ENOENT` 视为成功，其它失败只 `warn` 并留给 purge 自愈；AC-33 含并发用例 |
| R-23 | **（v3）一期产物未入库**（RW-5）：未提交的工作树遭硬回退 / 误清理即全部丢失 | §15 W2-0 检查点提交先于一切；不能提交时整体备份到 scratchpad |

---

## 12. Rollout / Migration / Rollback

- **迁移**：纯增量。10 张新表 `CREATE TABLE IF NOT EXISTS`；`request_logs` 5 列走 `ADDITIVE_COLUMNS`（旧库启动自动补列，不丢行）；引用新列的 2 条索引在 `ADDITIVE_COLUMN_INDEXES`
  （等 `ALTER` 之后再建）；`ensureCapabilityCatalog()` 只 `DO NOTHING`。对外**没有任何既有端点、信封或字段语义改变**。
- **灰度**：能力出厂 `enabled=1` 但**不可用**（没有上游就没有就绪），所以真正的闸门是「配没配上游 + 凭证」，不是开关。上线当天对成员**零可见变化**，直到管理员配好第一个上游。
- **回滚**：把六个能力 `enabled` 全置 0 → 所有媒体门面立即 `403 capability_disabled`，LLM 路径完全不受影响。代码回滚只需删新文件，5 个新列留在库里无副作用。
  **回滚前先设 `MEDIA_JOBS=off` 停调度器。**
- **清理**：`DELETE FROM media_jobs; DELETE FROM media_assets;` + 删 `data/media/`（先清 job 再清 asset）。
- **主备部署的影响（RV-15）**：工作树里的 `deploy/ha/`（目前**未入库**，`git status` 为 `?? deploy/`）描述了生产拓扑：dev01 主 / dev02 备，**只把 `aragon.db` 的 `VACUUM INTO` 快照**
  每 5 分钟单向 rsync 到备机；备机用 `standby.env` 把 `CREDENTIAL_PATROL` / `AIRPORT_PATROL` 关掉，`aragon-ha-promote.sh` 提升时再翻成 `on`；
  备机应用快照前有「分叉守卫」（比较 `users api_keys providers model_routes request_logs`）。媒体面有两处与它直接相撞，必须在落地时处理：
  1. **后台循环必须有备机开关**：媒体调度器（轮询上游任务 + 每小时 `purgeExpiredAssets()` / `pruneOldJobs()`）在备机上运行会重复轮询、重复下载，并写会被下一次快照覆盖的行。
     所以 `MEDIA_JOBS=off` 属于 `standby.env`，`aragon-ha-promote.sh` 与前两个开关**同样**在提升时翻成 `on`（`MEDIA_JOBS` 的语义本来就是「是否启动调度器」，无需新变量）。
  2. **资产文件不在快照里**：快照只含 `aragon.db`，`MEDIA_ASSETS_DIR` 下的内容寻址文件不会跟着走——提升备机后，`media_assets` 行还在、文件没有，所有历史产物读取失败。
     两种处置，**推荐 (a)**：(a) `aragon-ha-sync.sh` 追加一步 `rsync -a --ignore-existing <MEDIA_ASSETS_DIR>/ dev02:<同路径>/`（文件名即 sha256、只增不改，天然适合 rsync；
     **不加 `--delete`**，删除由各机自己的 `purge` 负责）；(b) 接受丢失并在 `deploy/ha/README.md` 的 RPO 一节写明「已生成产物不在 RPO 保证内」。
     无论选哪个，**应用侧的硬要求**：`assets/serve.ts` 遇到「行在、文件缺失」必须回 `404 not_found` 并 `console.warn`，**不得 500、不得抛出**（AC-10 已加此用例）；
     进行中的视频任务不受影响（`media_jobs` 与凭证随快照走，新主机的调度器接手轮询并重新下载）。
  这两条是 WP-14 的**运维项**：`deploy/ha/*` 若随代码入库就同步修改，未入库则只在 README 的「AI 媒体能力」章写明；它们**不**列入 §6.2 的强制文件清单（不能让方案依赖一个未入库目录）。
  另：既有站点配置要求反向代理读超时 > `RELAY_TIMEOUT_MS`（默认 10 分钟）——足够覆盖 `ai_image` 的 `count = 4` 同步请求（最坏约 `timeout_ms × ⌈count / 2⌉`）；运维若改小它，需不小于该值。
- **环境变量**：见附录 C（17 个，全部有默认值，缺省即可运行；`MEDIA_ASSETS_DIR` 建议放在有足够空间的盘）。

---

## 13. Implementation Work Packages（工作包，按序）

依赖链基本是线性的；标 ∥ 的可并行。**两个中途检查点**（失败就地修，不带病前进）：WP-9 后跑「typecheck + 全量 unit」；WP-12 后跑「三套 + typecheck」。
**垂直切片（RV-27，v2 增）**：本期是 56 → 58 个库文件 + 32 路由的体量，最大的风险是「六个能力各写到一半才发现编排层有结构性问题」。
所以 WP-8 一结束、进入 WP-9 之前，先用 `ai_image`（同步）与 `image_search`（检索 + 翻页）两条路径在桩上游上**端到端各跑通一遍**（探针 → 实测 → 正式调用 → 日志 → 配额），
把 `runAttempts` / 分类 / 出网 / 资产落盘四块的形状在两个最简单的能力上钉死，再展开 `ai_video`（任务 + 调度器）与 `tts`（流式）。这不新增工作，只是调整顺序。

| WP | 内容 | 主要文件（§6） | 完成判据 |
|---|---|---|---|
| WP-1 | 数据层与 env | `schema.ts`、`db.ts`、`env.ts` | AC-1、AC-20 |
| WP-2 | 类型 / 错误 / 注册表 / 预设 / limits | `types` `errors` `registry` `presets` `limits` | 预设与注册表的单测 |
| WP-3 ∥ | 六个适配器 + 守卫 + 游标 + 音色 / 档位表 + NDJSON | `adapters/**` | AC-2、AC-3、AC-4、AC-23（守卫部分） |
| WP-4 ∥ | 上游与凭证池（含批量 / 事件 / 探针） | `providers/**`、`credentials/**` | AC-25 |
| WP-5 | 出网 owner 扩展 + 旧用法兼容 + 删除机场的能力面清理 | `egress/types.ts`、`egress/binding.ts`、`egress/airports/crud.ts` | AC-13（旧用法、`deleteAirport` 清理部分）+ `tests/unit/egress/**` 全绿 |
| WP-6 | 目录 / 就绪度 / 访问裁决 / 配额 / 分类器 / 所有权判定 | `catalog` `readiness` `access` `quota` `classify` `ownership` | AC-5、AC-6、AC-24（分类部分）、AC-29（`ownsRecord` 部分）、AC-28（就绪度冷却边界） |
| WP-7 | 资产库（含每用户容量） | `assets/**` | AC-9、AC-10（字节部分）、AC-30（容量部分） |
| WP-8 | 网关四路径 + 日志 + 实测 + 参考图解析 | `gateway/**`（含 `references.ts`）、`logging`、`livetest` | AC-8、AC-13、AC-24、AC-27、AC-29（资产引用）、AC-30（`ingest` 校验）；**垂直切片检查点**（§13 说明） |
| WP-9 | 任务与调度器 + instrumentation | `jobs/**`、`instrumentation.ts` | AC-7；**检查点 1** |
| WP-10 | `authorizeMediaCaller` + 客户侧 11 路由 + `_shared` | `api-helpers.ts`、`app/api/v1/**` | AC-5、AC-10、AC-12、AC-22 |
| WP-11 | 管理侧 19 + 成员侧 2 路由 + `view.ts` | `app/api/admin/**`、`app/api/me/media/**` | AC-11、AC-12、AC-18 |
| WP-12 | 日志 / 统计 / `me/logs` 改造 | `logs.ts`、`stats.ts`、`types.ts` | AC-14、AC-15（集成）；**检查点 2** |
| WP-13 ∥ | 控制台客户端层 + 管理台 UI | `api/capability*.ts`、`capabilities/**`、`ProviderEgressDialog` 注入 | AC-26、AC-28（管理台部分） |
| WP-14 ∥ | Studio + i18n + 导航 + README / `.env.example` / 索引 / 测试期望更新 + 主备运维项（§12，RV-15） | `media/**`、`i18n/**`、`nav.ts`、文档 | AC-16、AC-17、AC-19、AC-21、AC-28（Studio）、AC-29、AC-30 + 五道门全绿 |

**实施者必读的开发环境备注**（R-16）：① 本机 shell 全局 `NODE_ENV=production`，跑 `next dev` / `build` / `start` 前先 `Remove-Item Env:\NODE_ENV`；
② 不要在 dev server 运行时 `build`，切换时删 `.next`；③ `src/instrumentation.ts` 保持「正向 `if (process.env.NEXT_RUNTIME === 'nodejs')` + 动态 import」，
调度器可达的模块不得静态 import `node:*`；④ 含 `\n` 之类转义的代码用 Write / Edit，不要经 heredoc。

---

## 14. 已知延后项与二、三期路线

### 14.1 债务登记（登记，不实施；每条都有重启条件）

| id | 项 | 为什么延后 | 落地时机 / 形态 |
|---|---|---|---|
| D-1 | `asr`（火山 AUC v3，异步） | 需要「上传音频」入口、第二字段凭据（`appid + access_token`）、火山要自己去取音频的直链 | 二期。接缝见 §14.2 |
| D-2 | `voice_clone`（火山声音复刻） | 双字段凭据 + 音色生命周期 + 与 TTS 音色合并，应在 `media_jobs` 稳定运行之后 | 二 / 三期 |
| D-3 | 凭证回收站（撤销删除）与后台巡检（patrol） | 需要镜像表与恢复流程；一期用「确认框 + 批量清理失败 + 探针」覆盖主要场景 | 二期，若运维反馈强烈 |
| D-4 | `custom-http` 声明式上游 | 唯一接受可控 URL 的预设（新增 SSRF 面）；响应形状靠猜不行 | 二期，形状应为 JSONPath 映射 + 保存即校验 + 干跑模拟器 |
| D-5 | 提交类端点的幂等键（`Idempotency-Key`） | 需要键 → 响应快照的 TTL 表；一期只能靠 `quota` 与客户端防重 | 二期 |
| D-6 | 账号被删后其资产 / 任务成孤儿 | 属账号域，要先改跨多张表的删除流程 | 二期（建议与账号清理一起做） |
| D-7 | 价格表 / 成本列 / 预算护栏 | 先有稳定的用量，再谈钱；一期只记用量 | 三期（**教训**：`request_logs.user_id` 已在一期埋好，不会再像上一轮那样「查不出某人花了多少」） |
| D-8 | 任务完成回调（webhook） | 需要公网可达的回调地址 + 签名；可复用 `alerts/webhook-delivery` 的 `signPayload` | 三期 |
| D-9 | 检索 `cursor` 防篡改签名 | 单页游标的攻击面不足以换来签名密钥管理 | 三期 |
| D-10 | 服务端抽帧 / 视频理解 | 需要 ffmpeg 原生依赖 | 不计划 |
| D-11 | 多进程共享的并发闸 | 项目不做多实例 | 不计划 |
| D-12 | Seedream 多参考图 | 不是 ARK 的能力（上游只接受单个 `image`） | 不实现，文档说明 |
| D-13 | 签名资产直链（第三方页面内嵌 `<img>`） | 一期资产读取靠 Key 或会话 Cookie | 二期 |
| D-14 | 固定解析的 undici Agent，闭合 DNS rebinding 的 TOCTOU | 需引入对 undici 的显式依赖 | 二期（R-9） |
| D-15 | 成员侧 Playground（免登记试跑） | 需要「不落资产 / 不留任务」的 `persist:false` 通路 | 三期 |
| D-16 | `custom-http` 之外的「预设热加载」 | 一期靠「加适配器 + 一行预设」发版 | 不计划 |

### 14.2 二期预留的接缝（一期代码里**已经存在**、二期只追加）

1. `registry.ts` 的 `CAPABILITY_REGISTRY` 里 `asr` / `voice_clone` 只在**文档**登记，**不进种子**（一期的 AC-1 断言种子恰好 6 行）；二期追加两行即可。
2. `capability_credentials` 可经 `ADDITIVE_COLUMNS` 追加 `aux_enc`（§8.4）；预设的 `secretShape: 'single' | 'pair'`（一期只有 `single`）。
3. `CapabilityAdapter.buildPoll` / `interpretPoll` 与 `media_jobs.capability_id` 本来就是**通用**的异步契约（一期只有 `ai_video` 用）；`ASR` 直接复用。
4. `QuotaUnit` 是联合类型，二期可追加 `second`；`request_logs.capability` 是通用文本列。
5. `/api/v1/media/uploads`（通用上传通道）在路由命名上预留；一期没有该文件。
6. 本文的**追加规则**：一期落地后 §1–§14 **冻结**（反映代码现状，一个字不改）；二期设计在文末**追加** §15+ 与「实施过程发现的方案缺陷」，
   这样排障的人永远分得清「代码错了」还是「文档变了」。
   **例外（v3，RW-12）**：方案评审对正文的修订允许就地进行，但必须标 `RW-n`，并在 §15 登记为「文档先于代码」的差异——所以 §1–§14 **不再**恒等于「代码现状」，
   代码现状以文首「阅读规则」为准（IM 条目优先于正文；带 `RW-n` 标注的句子是第二轮**要实现**的）。第二轮落地后，§15.8 的对账表逐条改为「已落地」。

---

## 15. 第二轮（Iteration 2/3）范围 —— 收口，不扩张（v3 增）

> **定位说明（请先读）**：本节由**评审节点代为补写**。黑板 `plan / current` 声明第二轮设计会以「v3 增补」的形式写进本文，但设计节点没有产出（评审记录 〇 · RW-6）。
> 所以这里**不是从零设计**，而是把本轮评审已逐条核实的缺口变成「可照着落码」的范围：每一项都带文件、验收与追溯编号（RW-n / 附录 D-n / IM-n）。
> 若设计节点日后补写了自己的增补，以 §15.8 的对账表为准做合并，不要两份并存。

### 15.1 原则

1. **收口，而不是扩张。** 一期六个能力已闭环（`tsc` 0 错误；一期自验 unit 4549 / UI 2094 / integration 122，见实施记录）。第二轮**不加能力、不加表、不加环境变量、不加错误码、不加依赖**；
   只做三类事：关闭已核实的**设计级缺口**（P1）、把用户看得见的**交互与视觉**打磨到位（P2 + 走查）、让产物**入库**（RW-5）。
2. **为什么不趁势做 `asr` / `voice_clone` / `custom-http`。** 用户点名的是六个能力，并要求「稳健、可靠、顶级」「美观、优雅」。一个已知会在机场掐断时重复扣费的付费接口（RW-2），
   比多一个能力更伤「顶级」。二期功能仍按 §14 登记，**第三轮**再议。
3. **文档先于代码。** 本节与正文里标了 `RW-n` 的句子，描述的是**第二轮要实现**的行为，今天的代码并不具备（对账见 §15.8）。第二轮落地后，把对账表逐条改成「已落地」，并按 §14.2.6 在「实施过程发现的方案缺陷」追加 `IM-26` 起的条目。
4. **每一项可追溯，每一项有验收。** 没有验收的工作包不进本节（除 W2-5 走查与 W2-10 收尾，它们的完成判据写在各自条目里）。

### 15.2 数字口径（第二轮落地后；一期口径在 §8.12 / 附录 C 保持不变）

| 项 | 一期口径 | 第二轮口径 | 说明 |
|---|---|---|---|
| 路由处理器 | **99**（11 + 19 + 2 + 既有 67） | **100** | 管理侧 +1：`GET /api/admin/capabilities/{id}/events`（RW-4）；客户侧 11、成员侧 2 不变 |
| 表 / `request_logs` 列 | 32 / 28 | 32 / 28 | 不变 |
| 环境变量 · 错误码 · 能力 · 预设 · 适配器 · NAV 项 | 17 · 28 · 6 · 6 · 6 · 12 | 同 | 全部不变（RW-1 的 `Content-Type` 拒绝复用 `invalid_request`） |
| 验收标准 | 30 | **38** | +AC-31 … AC-38（§15.7）；AC-18 / 22 / 24 已就地改写 |
| `src/lib/media` 文件数 | 70 | 70 | 第二轮不新增库文件（改既有文件）；新增 1 个路由文件 + 若干测试 |

**所有钉死「99」的位置必须同步改成 100**（已 `grep` 核实，实施以 `grep -rn "99" tests` 复核）：
`tests/unit/toolchain.test.ts`（167 / 189 / 306 / 310 行）、`tests/unit/airport-api/inventory.test.ts`（55 / 81 行）、
`tests/unit/media/api/admin-route-inventory.test.ts`（`TOTAL_ROUTES`，并登记新路由的方法清单）、`tests/users-admin-ui/airports-readme-contract.test.ts`（130 行）、
`README.md` 第 16 章的路由表与总数、`.claude-index/index.md`（「`src/app/api/`（99 个路由处理器）」）与 `.claude-index/config.md`（40 行）。

### 15.3 工作包

> 编号 W2-n。**P1 = 必做**（W2-0 … W2-4）；**走查 / 收尾 = 必做**（W2-5、W2-10）；**P2 = 应做**（W2-6、W2-7）；**可裁**（W2-8、W2-9，超支时按 §15.4 的顺序先砍）。

#### W2-0 · 检查点提交（RW-5，先于一切其它工作包）

- **前置**：五道门（§10.1）全绿——Iteration 1 的记录是绿的，但提交前要在**当时的工作树上**再跑一遍；`next build` 前先 `Remove-Item Env:\NODE_ENV`（R-16）。
- **做法**：按职责拆**至多 3 个** `feat:` 提交，一律 `git add <具体路径>`，**严禁 `git add -A`**：① 库与数据层（`src/lib/media/**`、`src/lib/{db,env,logs,stats,types,api-helpers}.ts`、`src/lib/egress/**` 的改动、`src/instrumentation.ts`、`scripts/rotate-encryption-key.mjs`、`tests/unit/**`）；
  ② 路由（`src/app/api/{v1,admin,me}/**` 新增项与两个既有 `logs` 路由）；③ 控制台 + i18n + 文档 + 其余测试（`src/components/**`、`src/app/console/{media,capabilities}`、`src/i18n/**`、`README.md`、`.env.example`、`.claude-index/**`、`docs/plans/ai-media-capabilities/`、`tests/ui/**`、`tests/integration/**`、`tests/users-admin-ui/**`）。
  不要求每个中间提交都能独立构建（一期是一个整体），**要求最后一个提交之后五道门全绿**。
- **不得入库**：`deploy/`（未入库的主备部署目录，不是本需求的产物，§12）、`.agentmesh/`、`data/`、`.next/`、`node_modules/`、`*.tsbuildinfo`、任何含密钥的文件。
- **谁来做**：第二轮「代码开发」节点若其指令允许提交，**开工第一步**；否则最迟由「代码 Review、修复与提交」节点完成。**「代码开发」节点若不得提交，必须在动手前把工作树（含未跟踪文件，`git ls-files -mo --exclude-standard` 列出的全部）整体复制到 scratchpad，并在汇报里写明备份路径**（v3 评审节点已为 Iteration 2 开始时的工作树做过一份，路径见该节点的汇报；它不能替代提交）。
- **验收 AC-31**（§15.7）。

#### W2-1 · 跨站写防线收紧（RW-1，P1，安全）

- **文件**：`src/lib/api-helpers.ts`（`isCrossSiteCookieWrite` 改名为 `isUntrustedCookieWrite`，布尔函数以 `is` 起头；新增 `hasNonJsonCookieBody`；`authorizeMediaCaller` 的 Cookie 分支依次判定）。
- **规则**：§5.2 的 RW-1 段落——`Sec-Fetch-Site` 仅 `same-origin` / `none` / 缺省放行；`same-site`、`cross-site`、未知取值 → 同一个 401；只靠 Cookie、带体的非 `GET` / `HEAD` 请求，`Content-Type` 非 `application/json` → 400 `invalid_request`（**在 Cookie 认证成功之后**才判，未认证者拿不到这个差异）。带 `ar-` Key 的调用完全不受影响。
- **控制台兼容**：`components/console/api/transport.ts` 已在有请求体时设 `content-type: application/json`，Studio 无需改动；同源请求的 `Sec-Fetch-Site` 为 `same-origin`。
- **验收**：AC-22（已改写）。表驱动：`Sec-Fetch-Site` ∈ {缺省, same-origin, none, same-site, cross-site, 垃圾值} × 方法 ∈ {GET, POST, DELETE} × 认证 ∈ {Cookie, Key}，以及 `Content-Type` ∈ {json, `application/json; charset=utf-8`, `text/plain`, 表单, 缺省} × 有无请求体。

#### W2-2 · 付费 POST 不因出网层重发（RW-2，P1，计费）

- **文件**：`src/lib/egress/types.ts`（`EgressError` 增只读的可选 `requestSent`，构造函数第二参数 `{ requestSent?: boolean }`，缺省 `false`，**既有 `new EgressError(msg)` 调用点一个不改**）；
  `src/lib/egress/dialer/request.ts`（`ClientRequest` 的 `finish` 事件置位；`request.on('error')` 与空闲超时的 `destroy(new EgressError(…))` 都带上当时的位值）；
  `src/lib/egress/attempts.ts`（`sendThroughPlan` 增 `retryAfterSend?: boolean`，缺省 `true` = 现状；为 `false` 且错误 `requestSent === true` 时 `recordEgressFailure` 后**立即抛出**）；
  `src/lib/media/gateway/attempt.ts`（`tryCredential` 对不幂等调用传 `retryAfterSend: false`；`failedCall` 对「`requestSent` 且不幂等」返回**终止性** `submission_unknown`，**不得**走 `next: 'provider'`）。
- **规则**：§5.9「出网层的『已发出』」一节与分类表新增的两行。`ai_video` 的该判决沿用既有出口（`insertFailedJob`，IM-5），保证 job / 日志 / HTTP 映射与直连路径的 `submission_unknown` 一致。
- **验收 AC-32**（§15.7）。**硬条件**：`tests/unit/egress/**`、`tests/unit/egress-core/**` 与 LLM 三套测试不改断言、不变红（R-21）。

#### W2-3 · 显式删除即时回收文件（RW-3，P1，容量）

- **文件**：`src/lib/media/assets/repository.ts`（`deleteAssetFor` 改为 `async`，实现「`withShaLock` → 事务内软删并判其他行引用 → 提交后 `unlink`」；与 `purge.ts` 共用「判引用 + `unlink` 容错」的小函数，不复制第二份）、
  `assets/purge.ts`（只做到期软删与宽限期硬删，行为不变）、两个调用方路由（`DELETE /api/v1/media/assets/[id]`、`DELETE /api/admin/media-assets/[id]`）`await` 新签名；`README.md` 第 16 章 2330 行附近「成员删除资产是**软删**……恶意账号可在宽限期内以入库 → 删除循环占用磁盘（登记为 D-19）」整段改为「删除即回收（被他人引用时保留），宽限期只作用于保留期到期的软删」，2292 行的 `MEDIA_PURGE_GRACE_DAYS` 说明与本文附录 C 同步改口径；`tests/unit/media/readme-contract.test.ts` 与 `tests/users-admin-ui/readme-contract.test.ts` 随之更新期望。
- **规则**：§5.8.2 规则 3。`removeFile` 的 `ENOENT` 视为成功；其它失败只 `console.warn`，行已软删，`purge` 自愈。
- **验收 AC-33**（§15.7）。

#### W2-4 · 能力级活动流（RW-4，P1，一致性）

- **文件**：新增 `src/app/api/admin/capabilities/[id]/events/route.ts`（`GET`；头部固定 `runtime` / `dynamic` 两行，RV-28；`withMediaAdmin`；未知能力 `CapabilityNotFoundError` → 404；`providerId` 用 `params.get()` 直读，**不得**用会把空串吞成 `undefined` 的 `readQueryText`，因为空串 = 「仅能力级」）；
  `src/lib/media/view.ts`（`describeEvent` 批量解析 `actor` → `actorLabel`）+ `view-types.ts`；
  控制台：`components/console/capability-types.ts`（`EventDto` 增 `actorLabel`）、`api/capability.ts` + `api/capability-shapes.ts` + `api/index.ts`（新增 `listCapabilityActivity(capabilityId, query, signal)`，`dataOf` / `listOf` 读法，L-2）、
  `capabilities/use-event-feed.ts`（单请求 + 分页，取代「对每个上游各发一次再合并」）、`capabilities/ActivityTab.tsx`（先选能力；上游筛选多一项「仅能力级」）、`capabilities/ActivityTimeline.tsx`（渲染操作者）、`capabilities/capability-copy.ts`；
  `src/i18n/messages/{en,zh-CN}/capability.ts`（新键，键名驼峰、无死词条）。**上游抽屉里的「活动」分区继续用既有的按上游端点**，不改。
- **同步数字**：§15.2 的全部「99 → 100」。
- **验收 AC-34**（§15.7）。

#### W2-5 · 视觉与交互走查（RW-13，**必做**）

- **做什么**：真浏览器逐张看。`/console/capabilities` 与 `/console/media` × 三个宽度（1360 / 768 / 360）× 两个主题（浅 / 深）× 两种语言（zh-CN / en）= **至少 24 张**，外加关键浮层（新建上游 Modal、上游抽屉、凭证池、实测对话框、资产查看器、任务卡）。
- **造数据**：用 `tests/integration/media-stub-upstream.mjs` 起桩上游、`MEDIA_ALLOW_PRIVATE_UPSTREAM=on`，造出**每一种状态**——六种就绪度、含失败 Key 的凭证池、排队 / 运行 / 失败 / 成功的视频任务、三种资产、接近用尽的额度、三种不可用态。空库的截图不算数。
- **检查单**：文字对比度（正文 ≥ 4.5:1）；信息密度与对齐（Supabase 式的紧凑，但不拥挤）；空 / 载入 / 错误三态都有「下一步」；中英文换行与截断；窄屏表格折叠为卡片；键盘路径与焦点环；`prefers-reduced-motion`；Studio 里**没有**任何上游 / 凭证 / 出网字样；深色主题下无写死的浅色。
- **产出**：截图放 scratchpad（路径写进汇报）；P0 / P1 级视觉缺陷（读不清、重叠、溢出、状态错乱）就地修，其余登记为 `D-27` 起的债务并写明截图出处。**不得用「无页面错误、无横向溢出」代替这一步**——那只是下限。
- **完成判据**：检查单每项有结论；缺陷清单落进「实施过程发现的方案缺陷」。

#### W2-6 · 额度重置时刻本地化（RW-7，P2）

- **文件**：`components/console/media/QuotaMeter.tsx`、`src/i18n/messages/{en,zh-CN}/media.ts`（新键 `media.quota.resetsAt`，带 `{time}` 占位；既有 `UTC 零点重置` 降为悬停说明）、`studio-state.ts`（纯函数 `formatResetTime(resetsAt, locale, timeZone?)`，`timeZone` 可注入以便单测）。
- **管理台不改**：配额页签面向管理员、配置的是全局口径，仍写「UTC 零点重置」。
- **验收 AC-35**（§15.7）。

#### W2-7 · 控制台竞态与反馈（RW-11，P2，附录 D-23 的子集）

- **做什么**（只收这四条，其余 D-23 留作债务）：① 检索结果的序号守卫（`SearchTab` / `studio-state.ts`：单调递增的请求序号 + 前一个请求 `abort`，后到的旧响应丢弃）；② 管理端 feed 的「加载更多」代际守卫（筛选 / 上游 / 能力变化后丢弃在途的旧页），且失败给 Toast；③ 破坏性确认框**点名目标**（删除凭证 / 上游 / 资产 / 取消任务：写出名称）并在提交中禁用确认键（`busy`）；④（可裁）Test 菜单开弹窗后焦点归还。
- **验收 AC-36**（§15.7）。

#### W2-8 · Seedance 参考图预检（RW-9，P2，**可裁**）

- **文件**：`src/lib/media/gateway/references.ts`。对**本站资产引用**（RV-10，库里已有 `width` / `height`），转 `data:` 之前按 Ecliptrix `ark_video_payload._image_data` 的同一组阈值预检：单边 **300–6000 px**、宽高比 **0.4–2.5**、面积 **≤ 36 MP**；违规 → `400 invalid_request`（字段名 + 人话，不含上游措辞）。`width` / `height` 为 NULL（嗅探没读到）→ 放行，交给上游。外部 URL 无法预知尺寸，不预检。仅用于 `ai_video`（Seedream 的参考图约束在参考实现里没有对应物，不臆造）。
- **验收 AC-37**（§15.7）。

#### W2-9 · 调度器慢拍可观测（RW-10，P2，**可裁**）

- **文件**：`src/lib/media/jobs/scheduler.ts`。一拍（回收 + 认领 + 轮询 + 下载）耗时 > 60 s 时 `console.warn('[media-jobs] tick took <ms> ms (<n> jobs)')`；不改调度模型，只让 D-22 的重启条件**变得可观测**。
- **验收 AC-38**（§15.7）。

#### W2-10 · 收尾（**必做**）

- 同步 §15.2 列出的全部数字与文档（README 第 16 章、`.claude-index`）与两个 README 契约测试（`tests/unit/media/readme-contract.test.ts`、`tests/users-admin-ui/readme-contract.test.ts`）；`.env.example` **不变**；两个词典的键数与「无死词条」检查通过；
- 五道门全绿（§10.1）；`next build` 后跑一次真实运行时冒烟（Iteration 1 的 18 项冒烟 + 新路由 + W2-1 / W2-2 的行为）；
- §15.8 对账表逐条改为「已落地」；本轮发现的方案缺陷追加到「实施过程发现的方案缺陷」（`IM-26` 起，**不改正文**）；
- 若 W2-0 在本轮开头已提交，本轮改动再按职责提交（`feat:` / `fix:`，`git add <具体路径>`）。

### 15.4 顺序与裁剪

**顺序**：W2-0 →（W2-1 ∥ W2-2 ∥ W2-3）→ W2-4 → **检查点**（typecheck + 全量 unit + egress 套件）→ W2-6、W2-7 → **W2-5 走查**（UI 改完再看，否则白看）→ W2-8、W2-9 → W2-10。
**超支时的裁剪顺序**：W2-9 → W2-8 → W2-7 ④ → W2-6。**不裁**：W2-0 … W2-5、W2-10。

### 15.5 明确不做（登记，不实施）

| id | 项 | 为什么不在第二轮 | 重启条件 / 形状 |
|---|---|---|---|
| D-25 | **媒体能力池的主动告警**（RW-8）：LLM 面有池告警 webhook，媒体面没有 | 动 webhook 契约与告警状态存储，体量不小，且不影响闭环 | 第三轮，或运维第一次因欠费 / Key 失效未被通知。形状：复用 `settings` KV 存「已通知等级与时间」（不加表 / 列）、`AlertWebhookEvent` 增 `capability_pool` 事件、沿用 `ALERT_MIN_GAP_MS` 抑制抖动、README 的 webhook 契约章同步 |
| D-26 | 既有 `/api/admin/**` 与 `/api/me/**` 的 Cookie 写请求同样缺 `Sec-Fetch-Site` / `Content-Type` 守卫（RW-1 的同类问题） | 不属于本需求范围（LLM 面与账号面），改动面大 | 第三轮：把 W2-1 的两个判定抽成共享函数后套到既有 Cookie 路由；需要逐路由的回归用例 |
| D-21 | TTS 流式不窥探首帧（RW-14，维持原判） | 非 Studio 默认路径；探针与下一次非流式调用会纠正 | 流式调用量大到影响就绪度判断时 |
| D-22 | 调度器一拍内 `await` 完整下载 | 改调度模型；W2-9 先让它可观测 | 慢拍告警持续出现时 |
| D-23（其余） | 跨页签删除不传播、Test 菜单焦点（W2-7 ④ 被裁时） | 无数据风险 | 下一轮控制台打磨 |
| D-24 | `tabpanel` ARIA 关联、日志表一列硬编码英文（RW-14，维持原判） | 无数据风险；后者是既有日志表的存量债务 | 同上 |
| D-1 … D-16 | 二期功能与基础设施（`asr` / `voice_clone` / `custom-http` / 幂等键 / webhook …） | §14.1 原样有效 | §14.1 |

### 15.6 风险

R-21 / R-22 / R-23 已登记在 §11。另有两条只属于第二轮：

| id | 风险 | 对策 |
|---|---|---|
| R-24 | W2-4 把路由总数改成 100，钉死 99 的断言与文档分散在 7 处，漏一处整套红灯 | §15.2 列出了全部位置；W2-10 用 `grep -rn "99"` 复核；`admin-route-inventory.test.ts` 登记新路由的方法清单 |
| R-25 | W2-5 走查可能一次暴露大量视觉缺陷，吞掉第二轮的全部时间 | 只修 P0 / P1 级（读不清、重叠、溢出、状态错乱）；其余按 `D-27` 起登记并附截图出处，不在本轮抛光 |

### 15.7 第二轮验收标准

| id | 验收标准 | 验证方式 |
|---|---|---|
| AC-31 | **一期产物已入库（RW-5 / W2-0）**：`git log` 有 ≤ 3 个 `feat:` 提交；`git status` 里 `src/lib/media/`、`src/app/api/{v1,admin,me}/` 的媒体路由、`src/components/console/{media,capabilities}/`、`src/app/console/{media,capabilities}/`、`tests/**/media*`、`docs/plans/ai-media-capabilities/` 都**没有**未跟踪项；`git show --stat` 不含 `deploy/`、`.agentmesh/`、`data/`、构建产物；最后一个提交之后五道门全绿 | `git log --stat` + `git status --short` + 五道门的输出 |
| AC-32 | **付费 POST 不因出网层重发（RW-2 / W2-2）**：桩出网层 + 两个节点 + 两个上游实例：① 请求体已发出后断开（`finish` 之后的 `ECONNRESET` / 空闲超时）→ 上游调用数**恰为 1**、结果 `submission_unknown`、不换节点也不换上游、凭证不记账、节点失败照常记；② `finish` 之前失败（隧道拒绝 / 拨号失败）→ 换下一个节点，第二个节点成功；③ 幂等调用（检索 `GET`、轮询 `GET`）遇「已发出」错误 → 照常换节点；④ `ai_video` 该判决落成 `failed` + `submission_unknown` 的 job（沿用 IM-5）；⑤ `retryAfterSend` 缺省时 LLM 面行为逐字节不变，`tests/unit/egress/**` 一个不红 | 新建 `tests/unit/media/gateway/attempt-egress.test.ts`（`attempt.test.ts` 已 741 行，不再往里加）+ `tests/unit/egress/**` + `tests/unit/egress-core/**` |
| AC-33 | **显式删除即时回收（RW-3 / W2-3）**：① 单引用资产被删 → 文件立即不存在、`sumUserBytes` 立即下降；② 同 sha 两行，删一行 → 文件保留、另一行仍可读；③ 删除后同一份字节被再次写入 → 重新落盘且可读；④ 注入 `unlink` 失败 → 响应仍 `204`、记一条 warn、之后 `purge` 清掉文件；⑤ 并发 `delete ∥ store(同 sha)` 不丢文件、不留悬空行；⑥ 到期软删**仍**走宽限期（`purge` 报告三个计数不变）；⑦ 管理员删除同样即时回收；⑧ `ingest → 删除` 循环 N 次后磁盘占用不增长 | `tests/unit/media/assets/*.test.ts` + `api/asset-access.test.ts` |
| AC-34 | **能力级活动流（RW-4 / W2-4）**：① 关 / 开能力、改档位、改默认额度、设 / 恢复额度覆盖后，`GET /capabilities/{id}/events` 含 `capability_toggled` / `grant_changed` / `quota_changed` 且 `actorLabel` 为该管理员账号名；② 删除上游后其 `provider_removed` 等历史仍可读；③ `providerId=`（空串）只返回能力级、`kind` 非法 → 400、`limit` / `cursor` 能翻过 100 条；④ 未知能力 404、非管理员拒绝；⑤ 响应过 AC-11 的泄漏扫描；⑥ 控制台：「全部」视图**一次请求**（不再按上游扇出）、可加载更多、操作者可见；契约对拍与可达性（AC-26）自动覆盖新函数；⑦ 路由总数 100，§15.2 的所有位置同步 | `tests/unit/media/api/admin-capabilities.test.ts` + `admin-route-inventory.test.ts` + `tests/ui/capabilities/*` + 既有计数测试 |
| AC-35 | **额度重置本地时间（RW-7 / W2-6）**：`formatResetTime` 在 `Asia/Shanghai` 得 `08:00`、`America/Los_Angeles` 得对应本地时间（含夏令时一例）；zh-CN / en 两语文案齐全；悬停说明仍含「UTC 零点」；组件文件零汉字；`resetsAt` 缺失（不限额）时不渲染该行 | `tests/ui/media/unavailable-and-quota.test.tsx` + `studio-state.test.ts` |
| AC-36 | **控制台竞态与反馈（RW-11 / W2-7）**：检索两个请求以相反顺序返回，界面只显示后发起者的结果；feed 加载更多在筛选变化后丢弃旧页；加载更多失败出 Toast；破坏性确认框含目标名称、提交中确认键禁用 | `tests/ui/media/search-results.test.tsx` + `tests/ui/capabilities/*` |
| AC-37 | **Seedance 参考图预检（RW-9 / W2-8，可裁）**：本站资产引用宽 299 / 6001、宽高比 0.39 / 2.51、面积 > 36 MP → 400 `invalid_request` 且**未触达上游**（`.invalid` 金丝雀）；边界值（300、6000、0.4、2.5）放行；`width` / `height` 为 NULL → 放行；`ai_image` 不受影响 | `tests/unit/media/gateway/references.test.ts` |
| AC-38 | **调度器慢拍可观测（RW-10 / W2-9，可裁）**：注入时钟，一拍 > 60 s 恰出一条 warn（含耗时与任务数），≤ 60 s 不出；不改调度间隔 | 新建 `tests/unit/media/jobs/scheduler-tick.test.ts`（`jobs.test.ts` 已 990 行，逼近单文件 1000 行上限，不再往里加） |

### 15.8 对账表（文档先于代码的差异；第二轮落地后改为「已落地」）

| 追溯 | 正文位置 | 代码现状（已核实） | 第二轮动作 | 状态 |
|---|---|---|---|---|
| RW-1 | §5.2 · AC-22 · R-19 | `api-helpers.ts:625` 只判 `=== 'cross-site'`；`parseJsonBody`（261 行）不看 `Content-Type`；无 `Content-Type` 规则 | W2-1 | 已落地（`isUntrustedCookieWrite` + `hasNonJsonCookieBody`；表驱动用例；**运行时冒烟发现并修了 `hasRequestBody` 的缺陷，见 IM-26**） |
| RW-2 | §5.9 · AC-24 / 32 · R-1 | `dialer/request.ts:144-147` 把「已发出」后的错误与拨号错误同包成 `EgressError`；`egress/attempts.ts:53-58` 无条件换节点；`gateway/attempt.ts:433` 把 `EgressError` 归 `next: 'provider'` | W2-2 | 已落地（`EgressError.requestSent` + `retryAfterSend`；真桩出网层用例；`finish` 语义已在桩上证实，见 IM-36） |
| RW-3 | §5.8 · §5.8.2 · §5.8.4 · AC-33 | `assets/repository.ts` 的 `deleteAssetFor` 同步、只软删，注释写明「The file stays: only the purge removes it」；无恢复入口 | W2-3 | 已落地（`deleteAssetNow` 在 `withShaLock` 内即时 `unlink`；README 与附录 C 已改口径） |
| RW-4 | §9.2 ⑥ · §6.3 · §7.3 · AC-34 | 无能力级事件端点；`use-event-feed.ts` 按现存上游扇出并合并；`ActivityTimeline.tsx` 不渲染 `actor`；`listCapabilityEvents` 已支持 `capabilityId` 过滤 | W2-4 | 已落地（新路由 + `actorLabel` + 单请求游标的活动页签；路由总数 100，钉死处已同步） |
| RW-7 | §3.2 · §9.3 · AC-35 | `zh-CN/media.ts:32 / 39 / 40 / 346` 只写「UTC 零点重置」，不用 `resetsAt` | W2-6 | 已落地（`formatResetTime`，本地时区；悬停保留 UTC 说明） |
| RW-9 | §5.7.A · AC-37 | `gateway/references.ts` 只限 8 MiB，不预检尺寸 | W2-8（可裁） | 已落地（`checksFrameSize`；面积子句不可达，见 IM-27） |
| RW-10 | 附录 D-22 · AC-38 | `jobs/scheduler.ts` 无慢拍度量 | W2-9（可裁） | 已落地（`SLOW_BEAT_MS` + 注入时钟） |
| RW-11 | 附录 D-23 · AC-36 | 检索无序号守卫（`use-search-run.ts:99-124` 只比较 `kindRef`，`searchMedia` 不传 `signal`，同一类别的两次检索乱序返回时后到的旧结果覆盖新结果——评审已读码核实）；feed 加载更多无代际守卫、确认框未点名目标（引自 D-23，评审未逐条复核） | W2-7 | 已落地（检索序号守卫 · 三个 feed 共用的 `older-pages` · 确认框点名目标 + `busy` · Test 菜单焦点归还） |
| RW-5 | 状态行 · AC-31 | HEAD `1938e9d`，89 条未提交记录 | W2-0 | 已落地（Review 节点按 §15.3 W2-0 拆 3 个 `feat:` 提交，逐个 `git add <具体路径>`；`deploy/`、`.agentmesh/`、`data/`、构建产物未入库；见 IM-38 起的一节与提交记录） |

---

## 16. 第三轮（Iteration 3/3）范围 —— 运营就绪与终局稳固（v4 增）

> **定位说明（请先读）**：本节由**第三轮的设计节点自己写成**（与 §15 不同——§15 是评审节点代为补写，见 RW-6；这一次设计节点先于评审节点把增补落盘，可用 `grep -n "^## 16\." spec.md` 核对）。
> 写作前已在 HEAD `87ea7a3` 上重新核实代码（16.0），下文每条缺陷都带可复查的代码位置；本节点**只改了本文，未碰任何源码、未提交**。
> 第三轮是最后一轮，目标不是再扩张能力，而是回答三个问题：
> ① 现在的产品有没有**会出安全 / 数据事故**的洞（RT-1 … RT-3，三条都是读码核实的 P1）；
> ② 运营者**不开控制台**时能不能知道出事了（RT-4）；
> ③ 我们对「稳健」的信心是来自**系统性的证据**，还是来自逐条用例的碰运气（RT-11）。
> 其余是把前两轮登记的债务与走查所见收口，并把交付物整理成「可以放心交出去」的状态（16.12）。

**概述（Overview）**

前两轮已把六个 AI 能力（AI 图片 / AI 视频 / 语音合成 / 图片检索 / 视频检索 / 音效库）接进网关，并入库了管理台 `/console/capabilities` 与成员 Studio `/console/media`：能力 → 上游实例 → 凭证池三级模型、探针与实测、配额与并发护栏、资产库、异步任务、出网绑定、双语界面都已闭环（HEAD `87ea7a3`）。第三轮是**最后一轮**，它不再扩张能力面，而是处理三类「放出去之前必须收口」的风险：**会出事故的洞**（删除账号后其 Key 仍可用且产物成孤儿；跨站写防线只装在了媒体客户侧路由）、**运营者不开控制台就不知道出事了**（媒体凭证池没有主动通知）、以及**「稳健」缺少系统性证据**（计费路径的缺陷此前都靠评审读码发现，没有交叉积测试）。

具体交付九个工作包：账号生命周期收口（W3-1）与全站 Cookie 写防线（W3-2）两条 P1 安全 / 数据修复；复用 LLM 面同一台状态机的媒体池告警（W3-3，含 webhook 与总览横幅）；一套带独立预言机的计费不变量矩阵（W3-4）；用量单位入日志与四处小硬化（W3-5）；控制台终局打磨与带仪器化对比度的第二次真浏览器走查（W3-6）；成员 Studio 的「代码示例」（W3-7）；以及文档、数字、门与终局交付清单（W3-0 / W3-8）。**不新增路由、表、环境变量、错误码或依赖**；schema 只加四个可空 / 带默认值的列。

为什么不在最后一轮做 `asr` / `voice_clone` / `custom-http` / 幂等键 / 价格表：用户点名的六个能力已闭环，再叠几个同样无法在本地证实的火山上游，是在放大「未经验证」的面积；幂等键与价格会触及前两轮评审**两次**找出真实计费缺陷的核心路径，最后一轮没有足够的浸泡期。本轮选择把力气花在「已经做出来的东西够不够稳、出事时能不能知道、交出去时是否诚实」上（16.1、16.12）。**本轮同样只有桩上游、没有真实凭证**，哪些结论没有被真实环境证实，16.12 逐条写明。

### 16.0 本轮的输入事实（逐条核实过）

| 项 | 事实 | 出处 |
|---|---|---|
| 工作树 | HEAD `87ea7a3`；`git status` 只剩未跟踪的 `deploy/`（主备部署目录，**不是本需求的产物**，不得入库）。一、二期产物已入库（`5b6d674` · `379ef03` · `87ea7a3`），AC-31 已满足 | `git status --short`、`git log` |
| 类型检查 | `npx tsc --noEmit` **退出码 0**（本节点复跑）。unit 219 / 4646、UI 104 / 2149、integration 18 / 273、`next build`、运行时冒烟 24 / 24 沿用第二轮 Review 节点的记录，**本节点未复跑**，开发节点以自己跑出的结果为准（W3-0） | 本节点 |
| 数字口径 | 路由 **100**（`find src/app/api -name route.ts`）· 表 **22 + 10 = 32**（`db.ts` 22 张、`media/schema.ts` 10 张，已按表名逐个列出）· `request_logs` **28 列**（DDL 逐列数过）· `capability_providers` **20 列** · `src/lib/media` **70** 个文件 · `src/lib/alerts` 6 个文件 · `MEDIA_*` 环境变量 17 | `find` / `grep` / DDL |
| 上游覆盖 | 回 Ecliptrix 再核：`integration_registry.py` 里**每个能力恰好一个上游**（Seedream / Seedance / 火山 TTS / Unsplash / Pexels / Freesound），另有 `volcano_asr` 与 `volcano_voice_clone` 两个**不在用户清单里**的集成；六个上游的主机名与 `presets.ts` 的六条预设一一对应。用户的「每一种能力支持多种上游，暂时只有 Ecliptrix 里那些」由「能力 → 上游实例 → 凭证」三级模型满足（同一预设可建多个实例并 failover，加第二家 = 一个适配器 + 一行预设，§5.6） | `ls services/`、`grep` 主机名 |
| 账号删除 | `users.ts:608 deleteUser` **只删 `user_sessions` 与 `users` 两处**；`media_assets.user_id` / `media_jobs.user_id` / `capability_quotas.scope_id` / `api_keys.owner_user_id` 均**无外键**（`schema.ts`、`apikeys.ts:296` 的注释自己写明了） | 读码（→ RT-1 / RT-2） |
| 守卫分布 | `isUntrustedCookieWrite` / `hasNonJsonCookieBody` 只在 `authorizeMediaCaller` 里被调用；`withAdmin` / `withAuth`（`api-helpers.ts:152 / 173`）不调用；会话令牌可来自 Cookie **也可来自 `Authorization: Bearer`**（`sessions.ts:164`，PowerShell 脚本靠它） | 读码（→ RT-3） |
| 告警 | `evaluateAlerts()` 由 60 s 的巡检心跳驱动（`patrol-scheduler.ts:59`），**只读 `providers` 表**；`AlertWebhookEvent` 四个值；`PoolAlertBanner` 只显示 LLM 池；媒体凭证池没有任何通知路径 | 读码（→ RT-4） |
| 统计口径 | `computeStats` 的 `totals.avgLatencyMs` 对全部行取 `AVG`（含生成图片的几秒到几十秒）；`byModel` 排除了媒体行；`requests` 的文档承诺「等于窗口内 `request_logs` 行数」 | `stats.ts:150-170`（→ RT-5） |
| i18n 护栏 | `tests/ui/i18n-coverage.test.ts` 的债务白名单里仍有 `airports/ProviderEgressDialog.tsx`（嵌在**双语**抽屉里）与 `providers/PoolAlertBanner.tsx`（管理总览） | 读码（→ RT-9） |

### 16.1 设计结论

**主题：运营就绪 + 终局稳固。** 第三轮**不加能力、不加表、不加环境变量、不加错误码、不加依赖、不加路由**；允许的 schema 变更只有**四个可空 / 带默认值的列**（`capability_providers` 三列、`request_logs` 一列，走 `ADDITIVE_COLUMNS`，旧库自动补齐）。

**为什么不在最后一轮做 `asr` / `voice_clone` / `custom-http` / 幂等键 / 价格表**——这是一个明确的取舍，不是遗漏：

1. 用户点名的六个能力已闭环；`asr` 与 `voice_clone` 需要**第二个凭证字段**、通用上传通道和新的任务形态，而三个火山契约（TTS V3 / Seedream / Seedance）至今只在桩上验证过，再叠两个**同样无法本地证实**的上游，是在放大「未经验证」的面积，与「稳健、可靠」相悖。
2. 幂等键（D-5）需要「键 → 响应快照」的新表和一张失败分类矩阵（哪类失败可复用同一个键重试、哪类必须回放同一个未知结果），触及的恰是**计费核心**——前两轮的评审在这条路径上**两次**找到了真实的计费缺陷（IM-38 / IM-39 / IM-40）。最后一轮没有足够的浸泡期去验证一次对计费核心的改造；把力气花在 **W3-4 的计费不变量矩阵**上，是对同一目标（不重复扣费）更稳的做法。
3. 价格 / 成本（D-7）需要先有真实用量。W3-5 先把**用量单位**记进日志（一列），把「花了多少」变得**可查**，这是 D-7 的前提而不是它本身。

**需求原话对照（终局版；状态均已核实）**

| 需求原话 | 状态 | 在哪里 / 第三轮补什么 |
|---|---|---|
| 适配 音频生成 / 视频检索 / 图片检索 / AI 图片生成 / AI 视频生成 / 音效库 | ✅ 六个能力闭环，契约与 Ecliptrix 逐条核对 | §4；第三轮不动契约，只补**钱路径的系统性验证**（W3-4）与 Seedream 的模型收口（W3-5 e） |
| 每种能力支持多种上游，暂时只有 Ecliptrix 里那些 | ✅ 三级模型 + failover + 加一家的配方 | §3.1 / §5.6；16.0 已再核一遍上游清单 |
| 管理员能启用 / 关闭 | ✅ 四层开关 + 就绪度 | §3.2 |
| 管理员能分别为不同能力、不同提供商配凭证 | ✅ 凭证池挂在上游实例上 | §5.11 |
| 管理员、用户各有显示与配置界面 | ✅ `/console/capabilities` + `/console/media` | §9；第三轮补**成员接入示例**（W3-7）与走查收口（W3-6） |
| 管理与配置界面要合理，要有测试功能 | ✅ 探针 / 实测 / 凭证级测试 | §5.10；第三轮补**运营者不开控制台也能知道出事**（W3-3） |
| 没考虑到的你来完善 | ✅ 配额、资产库、SSRF、出网、双语……；第三轮补**账号生命周期**（W3-1）、**全站写防线**（W3-2）、**用量口径**（W3-5） | 本节 |
| Anthropic 级顶级产品、Supabase 式界面 | 🔶 两轮走查只逐张目视了 18 / 74 张，没测对比度、没走键盘路径 | W3-6 f：仪器化对比度 + 键盘 + 减弱动效 + 目视 ≥ 36 张 |

### 16.2 本轮设计阶段发现的缺陷（`RT-n`；全部读码核实）

> 级别口径同前两轮的评审：P1 = 安全 / 数据 / 计费事故或交付承诺落空；P2 = 用户可见的错或明确的运营缺口；P3 = 打磨。
> **RT-1 与 RT-3 的证据链是读码得出的，没有在运行的实例上复现**；开发节点必须**先写红灯用例再改码**（本项目 `CLAUDE.md` 第七节：修 bug 先写复现用例），把「读码结论」变成「运行证据」，并在汇报里写明红灯输出。

| id | 级别 | 位置 | 问题（含证据） | 处置（落点） |
|---|---|---|---|---|
| RT-1 | **P1（安全）** | `users.ts:608` · `api-helpers.ts:353 / 384` · `apikeys.ts:218` · `model-catalog.ts:421` | **删除账号不会撤销它的 `ar-` Key。** 证据链四步：① `deleteUser` 只删会话与用户行，不碰 `api_keys`；② `findActiveApiKeyRecord` 只判 `revoked_at`，被删账号的 Key 照样命中；③ `authorizeClientRequest` 的账号状态门是 `owner && owner.status !== 'active'`，`owner` 为 `null`（账号已删）时**整个条件为假**，Key 通过认证；④ `resolveKeyAccess` 对悬空 owner「按最低档 `basic` 放行」（注释写的是「fail closed」，但它闭合的是**档位**而不是**认证**）。结果：被管理员删除的成员，其 Key 继续可用——LLM 中转按 `basic` 档，**媒体面按 `basic` 档放行并以 `user:<已删id>` 名下的全新默认额度计量**，消耗运营方的上游预算，且在任何账号名下都查不到这笔用量。媒体面放大了这个旧缺陷（真金白银），但缺陷本身在共享层 | **W3-1**：`deleteUser` 在同一事务内先撤销其全部 Key（保留行，日志仍可 `JOIN`）；认证层把「Key 有 owner id 但账号不存在」判为与未知 Key **同一个 401**（覆盖已经存在的历史悬空 Key，LLM 与媒体同时受益）；`resolveKeyAccess` 的 `failClosed` **保持不变**（纵深防御，既有测试钉着）。AC-39 |
| RT-2 | **P1（数据）** | `users.ts:621-624` · `schema.ts`（`media_assets.user_id` 等无外键） | **删除账号留下孤儿数据，且没有任何东西会回收。** 该账号的资产文件永远留在磁盘（占用**磁盘配额之外**的空间，因为 `sumUserBytes` 按用户算，用户没了就没人算）；活跃的视频任务继续被调度器轮询、下载、写入属于不存在账号的资产；`capability_quotas` 的覆盖行永不清理（§8.10 规定带覆盖的行永不清理）。**已经被删过的账号（第一、二轮期间）留下的孤儿同样没人管** | **W3-1**：新增 `assets/orphans.ts`：账号被管理员删除时**当场**回收（`mode: 'now'`）；每小时的小时拍再**扫一遍孤儿**（`mode: 'grace'`——只软删并沿用既有的宽限期，防止「还原了一份较旧的 `users` 表」这类事故被一次扫描永久删掉用户文件，见 R-31）。附一条**结构性测试**：遍历 `sqlite_master`，凡含 `user_id` / `owner_user_id` 列的表都必须在 `ACCOUNT_REFERENCES` 里登记处置方式，新增表忘了登记即红灯（L-19）。AC-40 |
| RT-3 | **P1（安全）** | `api-helpers.ts:152 / 173 / 629 / 658`（守卫只被 `authorizeMediaCaller` 调用）· `api-helpers.ts:261`（`parseJsonBody` 不看 `Content-Type`）· D-26 | **RW-1 的跨站写防线只装在媒体面，而最危险的写操作在 `/api/admin/**` 与 `/api/me/**`。** 同一个威胁模型（兄弟子域页面发出 `same-site` 请求，携带 `SameSite=Lax` 的会话 Cookie；`text/plain` 的 POST 是 CORS 简单请求，无需预检就能到达处理器，`parseJsonBody` 照单全收）可以：新建一把系统级 Key（`POST /api/admin/keys`）、删除账号（`DELETE /api/admin/users/{id}`）、把告警 webhook 指向攻击者（`PUT /api/admin/alerts/webhook`）、改上游 Base URL 或凭证（`PATCH /api/admin/providers/{id}`）。第二轮把它登记为 D-26「不属于本需求范围」；但这是同一个守卫、同一个包装器（`withAdmin` / `withAuth` 是单一入口），**漏装比补装更贵**。**连本需求自己的管理端点也没有这道守卫**：`withMediaAdmin` 直接委托 `withAdmin`、`withMediaMember` 委托 `withAuth`（`admin/capabilities/_shared.ts:50 / 55`，已核实），于是开关能力、删凭证、改配额覆盖、改档位这些媒体面管理写操作，同样处在守卫之外——RW-1 / AC-22 只覆盖了经 `authorizeMediaCaller` 的**客户侧**路由 | **W3-2**：把两个判定上移到 `withAdmin` / `withAuth`，**只在会话令牌取自 Cookie 时生效**（`Authorization: Bearer` 携带的会话令牌无法被跨站表单 / `fetch` 夹带，不受影响，脚本照常）。附一条**结构性测试**：`/api/admin` 与 `/api/me` 下每个导出非 `GET` 处理器的 `route.ts` 都必须经由 `withAdmin` / `withAuth` / `withMediaAdmin`（新路由忘了包装即红灯，L-20）。AC-41 |
| RT-4 | P2（运营） | `evaluator.ts:194-215` · `webhook-config.ts:10` · `PoolAlertBanner.tsx` · D-25 / RW-8 | **媒体凭证池没有任何主动通知。** Seedream 欠费、一个能力的 Key 全部失效时，管理员只有打开 `/console/capabilities` 才知道；LLM 面有池告警（`low` / `depleted` / `recovered` + 巡检心跳 + 15 分钟抑制抖动 + 重试退避），媒体面完全没有——「稳健、可靠」的运营预期落空。**默认部署通常没配 webhook**，所以光有 webhook 还不够，管理总览也要有同一份提示 | **W3-3**：复用同一个 webhook、同一个密钥、同一组**事件名**（`pool.low` / `pool.depleted` / `pool.recovered`，订阅者无需改配置）、同一台状态机；状态存 `capability_providers` 的三个可空列（与 `providers` 逐列同形）；负载增加**可选**字段 `capability`；管理总览的 `PoolAlertBanner` 合并显示。AC-42 |
| RT-5 | P2 | `stats.ts:150-170` · D-35 | 管理总览的「平均延迟」把媒体行（生成图片动辄数秒到数十秒）一起取平均，**会随 Studio 的使用而波动**，与中转面的延迟无关；而 `totals.requests` 的文档承诺是「等于窗口内行数」，不能为此改口径 | **W3-5 b**：只让 `avgLatencyMs` 排除媒体行（`protocol <> 'media'`），计数口径不变；媒体的延迟继续由 `byCapability.p50LatencyMs` 呈现。AC-44 |
| RT-6 | P2（资源） | `access.ts:211-217` · `gateway/ingest.ts:219` · D-30 | `ingest` 属 `search` 类，`SLOT_TAKERS.search` 不占并发槽，而它最多流式下载 256 MiB 到 `.part`。**D-30 的原表述偏重**：落库时的「写行事务内复判」（§5.8.4）保证**已提交的字节**永不超账户上限；真实暴露面是**瞬时磁盘与带宽**：N 个并发 ingest 同时占用 `.part`，最坏 N × 256 MiB。并发槽直接把 N 限回 `MEDIA_MAX_INFLIGHT_PER_CALLER`（出厂 2） | **W3-5 c**：`admit()` 增可选的槽位覆盖，ingest 声明占 `generate` 类槽；无需「在途 `.part` 字节记账」。**（v5 · RX-1）槽是「按调用方」的计数，不分能力，而 Studio 的「保存」本来就允许多条并发**（`use-result-save.ts` 的注释写明 “so several can be in flight”）：只改服务端，成员连点三条保存就会撞 `429 too_many_inflight`，且保存期间生成也被挤占——所以本条**同时**包含 Studio 侧的串行保存队列（见 W3-5 c）。AC-44 |
| RT-7 | P2（资源） | `gateway/speak.ts:168-206`（`pipeAudio`）· D-31 | 流式 TTS 没有总时限：拨号器在响应头到达后撤掉了中止监听，节点每隔 `timeout_ms - 1` 涓流一个字节即可**无限占着调用方的并发槽**；调用方断开时 `cancel()` 能收尾，但**不读取 `request.signal`**，客户端没断、上游慢则永不结束 | **W3-5 d**：`pipeAudio` 增总时限（常量 `TTS_STREAM_BUDGET_MS = 300 000`）与调用方信号两个出口，任一触发 → 取消 reader、`controller.error`、`finish('stream_truncated')`。不加环境变量。AC-44 |
| RT-8 | P2（计费面） | `adapters/ark-image.ts:98`（`supports: () => true`）· `resolveModel` · D-32 | 成员可传任意合法模型名，按运营方在 ARK 上激活的**其它模型**计费。**Ecliptrix 里图片模型是单一配置常量（`ARK_IMAGE_MODEL`），调用方根本不能选**；视频适配器则限定在实例的规格表内——图片是唯一没有收口的 | **W3-5 e**：`supports: (input, ctx) => input.model === 该实例配置的 defaultModel`。**不新增参数**：实例本来就有必填的 `defaultModel`；多个 Seedream 实例各配不同模型时，请求里的 `model` 会被路由到「服务该模型」的实例（`planCandidates` 对每个实例各自 `normalize` + `supports`，已核实），都不支持 → 既有的 `400 invalid_request`。AC-44 |
| RT-9 | P2（i18n） | `i18n-coverage.test.ts` 白名单 · `ProviderEgressDialog.tsx`（300 行）· `PoolAlertBanner.tsx` | **中文首帧的管理台里有两处整块英文**：能力抽屉里「出网」对话框（由 `CapabilityOverlays` 嵌入，属本需求的可达路径）与总览的池告警横幅（W3-3 要扩展它）。其余白名单行是 LLM 时代的页面（airports / providers / keys / users 等，WP-4 … WP-7），**不属于本需求** | **W3-6 c / W3-3**：只翻译这两处并**删除对应白名单行**（该测试规定条目只能减不能增）。其余行原样保留 |
| RT-10 | P3 | 走查 D-27 / D-28 | 360 px 顶栏标题被三个带文字的按钮挤成「C.」「能.」；768 px 下总览矩阵隐藏「今日」与「每人日额度」两列 | **W3-6 a / b** |
| RT-11 | P1（质量门） | `tests/unit/media/gateway/*` · IM-38 / IM-39 / IM-40 | **钱的路径没有系统性证据。** 前两轮的 Review 在 `attempt` / `admission` 上**两次**找到真实计费缺陷（压缩应答丢「已发出」标记 → 重复计费；上游已交付后存储满额 → 额度被退回；参考图在准入前读盘），**都是评审读码发现的，不是测试发现的**——现有 4646 个用例是逐条的，而这类缺陷藏在**「失败点 × 出网形态 × 能力」的交叉积**里。交叉积没有人系统地跑过 | **W3-4**：计费不变量矩阵（≥ 100 个生成用例，独立于实现的**判决表**作预言机，6 条不变量）。AC-43 |
| RT-12 | P3（体验缺口） | `MyKeysPanel.tsx:154`、Studio 各页签 | Studio 是「做东西的地方」，但 `ar-` Key 的**真正用途是编程调用**：成员创建了 Key 却没有任何地方告诉他六个端点怎么调（README 在仓库里，不在产品里）。这是产品的**上手断点**，不是缺陷 | **W3-7**：每个 Studio 页签下的「代码示例」（curl / Python / Node），请求体与 Studio 自己发出的同源。AC-49 |

**已核实、无问题（不再复述）**：`tsc` 0 错误；Ecliptrix 六个上游主机名与预设一一对应；`planCandidates` 的「逐实例 normalize + supports」语义（RT-8 的前提）；`deleteAssetNow` 已在 `withShaLock` 内「软删 + 无其他引用才 `unlink`」（W3-1 直接复用，不写第二套）；`purge.ts` 先 `unlink`、成功才删行（IM-48）；`withTransaction`（`db.ts:888`）可嵌套；`Admission.refund` 与 `isRefundableFailure` 的口径与 §5.9 一致。

### 16.3 数字口径（第三轮落地后；前两轮口径见 §8.12 / §15.2 / 附录 C）

| 项 | 第二轮口径 | 第三轮口径 | 说明 |
|---|---|---|---|
| 路由处理器 | 100 | **100** | **不新增路由**。W3-1 / W3-3 改既有处理器的行为；**所有钉死 100 的位置一个都不动**（R-24 的雷区本轮不再踩） |
| 表 | 32 | 32 | 不变 |
| `request_logs` 列 | 28 | **29** | +`capability_units INTEGER`（W3-5 a）。钉死 28 的测试 / 文档同步（`grep -rn "28" tests` 复核：`schema.test.ts`、日志相关用例、README 第 16 章、本文 §8.12） |
| `capability_providers` 列 | 20 | **23** | +`alert_level TEXT NOT NULL DEFAULT 'ok'` · `alert_notified_at INTEGER` · `alert_failures INTEGER NOT NULL DEFAULT 0`（W3-3；**同时**写进 DDL 与 `MEDIA_ADDITIVE_COLUMNS`，与 `providers` 同形：新库一步到位，旧库靠 `ALTER`） |
| 环境变量 · 错误码 · 能力 · 预设 · 适配器 · NAV 项 | 17 · 28 · 6 · 6 · 6 · 12 | 同 | 全部不变（ingest 满槽复用 `too_many_inflight`；Seedream 模型不符复用 `invalid_request`；流式时限是代码常量） |
| 能力事件类型（`CAPABILITY_EVENT_KINDS`） | 12 | **14** | +`alert_sent` · `alert_failed`，系统操作者 +`system:alerts`（W3-3 第 6 条列了全部同步点） |
| 验收标准 | 38 | **51** | +AC-39 … AC-51（16.9） |
| `src/lib/media` 文件 | 70 | **71** | +`assets/orphans.ts`（W3-1） |
| `src/lib/alerts` 文件 | 6 | **8** | +`common.ts`（从 `evaluator.ts` **原样搬出**共用助手）· `capability-evaluator.ts`（W3-3） |
| 控制台新文件 | — | 约 3 | `media/snippets/`（W3-7）；其余是既有文件的改动 |
| i18n 债务白名单行 | — | **−2** | 删 `ProviderEgressDialog.tsx`、`PoolAlertBanner.tsx` 两行；新增词典命名空间 `egress`，以及 `media.snippet.*`、`media.overview.units*`、`overview.poolAlert.*` |
| 新增债务编号 | 到 D-39 | 从 **D-40** 起 | `D-40` = 登录 CSRF、`D-41` = 媒体池定时探活（均见 16.6，已占用）；其余**从 `D-42` 起顺序续编**，走查与矩阵共用一个序列（v5 · RX-12）。实施缺陷从 **IM-55** 起；设计节点缺陷用 `RT-n`，设计评审用 `RX-n` |

### 16.4 工作包

> 编号 W3-n。**必做**：W3-0 … W3-4、W3-8；**应做**：W3-5、W3-6 的 a / c / d / f、W3-7；**可裁**：见 16.5 的裁剪顺序。
> 项目规范（`CLAUDE.md`）全部适用：单文件 ≤ 1000 行（`tests/unit/media/gateway/attempt.test.ts` 741 行、`tests/unit/media/jobs/jobs.test.ts` **998** 行，**都不再往里加**；调度器相关的新用例放进已有的 `jobs/scheduler-tick.test.ts` 或新文件）、函数 ≤ 60 行、形参 ≤ 5 个、布尔以 `is` / `has` / `should` / `can` 起头、注释只写「为什么」、**修 bug 先写能稳定复现的红灯用例**。

#### W3-0 · 基线与门（先于一切）

- **做什么**：在**未改动**的工作树上跑一遍五道门（§10.1）并记下数字；本文 16.0 写的 unit 219 / 4646、UI 104 / 2149、integration 18 / 273 是第二轮 Review 节点的记录，**不是**本节点的证据。`npm run build` 前先 `Remove-Item Env:\NODE_ENV`；`next dev` 与 `next build` 不得同时跑（环境陷阱，见 §10.1 与项目记忆）。
- **已知抖动**：`scripts-runtime` 的两条用例在机器同时跑着十几个 Node 进程时会超时，**单独重跑应 2 / 2 通过**；遇到先单独重跑再判定，不要把它当回归，也不要因此放宽超时。
- **提交策略**：工作树已干净（只有 `deploy/`，**永不入库**）。若本节点被允许提交，**每个工作包完成后**按职责提交（`feat:` / `fix:`，`git add <具体路径>`，严禁 `-A`）；不被允许时，把改动留给 Review 节点，但**开工前**用 `git stash list` 与 `git status` 记录起点（已入库，无需整树备份）。
- **验收**：汇报里有「基线」一栏，含五道门各自的数字与耗时。

#### W3-1 · 账号生命周期收口（RT-1 / RT-2，P1，安全 + 数据）

**先写红灯用例**（全部先红后绿，汇报里贴红灯输出）：被删账号的 `ar-` Key 打 `POST /api/v1/media/search/images` 与 `POST /api/v1/messages` 仍得 200 / 非 401 → 修复后 401。

- **文件与规则**
  1. `src/lib/users.ts`：新增模块内私有函数 `revokeOwnedKeysInline(userId, now)`（`UPDATE api_keys SET revoked_at = ? WHERE owner_user_id = ? AND revoked_at IS NULL`；**不得 `import` `apikeys.ts`**——`apikeys` 已依赖 `users`，会成环，沿用 `revokeUserSessionsInline` 的同一先例）。`deleteUser` 在规则校验（自删 / 最后一个管理员）**之后**，用 `withTransaction` 把「撤销 Key → 删会话 → 删用户」包成一个事务，顺序固定：**先撤销 Key**（即使后两步失败，Key 也已死）。`api_keys` 行保留：`request_logs.api_key_id` 的 `LEFT JOIN` 仍能显示 Key 名。
  2. `src/lib/api-helpers.ts`：`authorizeClientRequest` 增一行判定——`record.ownerUserId !== null` 且 `owner === null` → `clientAuthenticationError()`（与未知 Key **同一个 401**，不泄漏「这把 Key 曾存在」）；改写 351-352 行的注释（旧注释说「悬空 owner 交给 C-ACCESS 按最低档放行」，现在不再成立）。`model-catalog.ts` 的 `resolveKeyAccess` / `failClosed` **一字不改**（纵深防御）。
  3. `src/lib/media/assets/orphans.ts`（新，约 180 行）：
     ```ts
     export type ReclaimMode = 'now' | 'grace';
     export interface ReclaimReport { assets: number; filesRemoved: number; bytesFreed: number;
       jobsCancelled: number; jobsDeleted: number; quotaRows: number; deferred: number }
     export const ACCOUNT_REFERENCES: readonly { table: string; column: string;
       disposition: 'reclaimed' | 'revoked' | 'kept_for_audit' | 'cascade' }[];
     export async function reclaimAccountMedia(userId: string,
       options?: { mode?: ReclaimMode; now?: number }): Promise<ReclaimReport>;
     export function listOrphanAccountIds(limit: number): string[];
     export async function sweepOrphanedAccounts(now?: number): Promise<ReclaimReport>;
     ```
     - `mode: 'now'`（管理员删账号的路由用）：对该账号**每一条存活资产行**调既有的 `deleteAssetNow(row, now)`（`withShaLock` 内「软删 + 无其他引用才 `unlink`」，**不写第二套 unlink 逻辑**）；该账号的存活任务走既有的 `cancelJob`（用 `isAdmin: true` 形状的内部调用方；它只做本地状态迁移，不新增网络调用）再 `DELETE FROM media_jobs WHERE user_id = ?`（`params_json` 里是成员的提示词，账号没了就不应留着）；`DELETE FROM capability_quotas` 删该账号的 `('user', id)` 行与其名下 Key 的 `('key', keyId)` 行。**（v5 · RX-6）内联回收有上限**：路由是在管理员的请求里 `await` 它的，而 `deleteAssetNow` 逐条持 `withShaLock` 并 `unlink`；常量 `INLINE_RECLAIM_ASSET_LIMIT = 500`，超出的资产行**不在请求里处理**（`ReclaimReport` 增 `deferred: number`），账号此刻已不存在，余下部分由小时拍按孤儿以 `grace` 模式回收。任务与配额行不受此限（只是几条 `UPDATE` / `DELETE`）。
     - `mode: 'grace'`（小时拍的扫描用）：只把资产行**软删**（`deleted_at = now`，之后由既有的 `purgeExpiredAssets` 在 `MEDIA_PURGE_GRACE_DAYS` 后物理删除）、取消存活任务、删配额行；**不立即 `unlink`**。理由见 R-31：把「还原了较旧的 `users` 表」这类事故变成**可恢复**的。
     - `listOrphanAccountIds(limit)`：`media_assets.user_id`（`deleted_at IS NULL` 的存活行）∪ `media_jobs.user_id`（**仅存活任务**，`status IN LIVE_JOB_STATUSES`）∪ `capability_quotas.scope_id`（`scope_type = 'user'`）中、**`users` 表里不存在**的 id，去重、`ORDER BY` 固定、`LIMIT`。系统级 Key 的 `user_id` 为 `NULL`，天然不入选。**（v5 · RX-2）只数「`mode: 'grace'` 一次就能清掉」的引用**：终态任务行（`succeeded` / `failed` / `expired` / `cancelled`）在 `grace` 模式下按 §8.10 / `ACCOUNT_REFERENCES` 留给既有的 30 天保留期，**不得**再充当孤儿线索——否则回收过的账号会因残留的终态任务行**每小时被再选中一次、持续最长 30 天**，而 `LIMIT 20` 让这批「已处理完」的账号反复占满名额，排在后面的真孤儿被饿死（用例：造 25 个孤儿账号各带一条终态任务，三拍之内必须全部回收，且第 2 拍起 `listOrphanAccountIds` 对已回收的账号返回空）。
     - **写法约束（v5 · RX-9）**：`orphans.ts` 里按账号取行**一律在 SQL 里过滤**（`WHERE user_id = ?`），**不得**在 TS 里写 `row.user_id === userId` 这类「记录属主 vs 调用方身份」的比较——`tests/unit/media/ownership.test.ts` 的 AC-29 静态扫描（只放行 `ownership.ts` 里唯一的 `ownsRecord`）会把它当成第二份属主判定而变红。取消任务走 `cancelJob(<isAdmin: true 的内部调用方>, …)`，由 `ownsRecord` 放行，不自己比较。
     - `sweepOrphanedAccounts`：**`users` 表为空时直接返回**（库刚建 / 数据损坏时，把「全部账号都不存在」当成孤儿是灾难）；每拍最多处理 `ORPHAN_SWEEP_BATCH = 20` 个账号；有回收时 `console.info` 一行计数；单个账号失败只 `console.warn` 并继续下一个。
  4. `src/lib/media/jobs/scheduler.ts`：`runHousekeeping` 的步骤表加 `['reclaim orphaned accounts', () => sweepOrphanedAccounts(now)]`（排在 `purge assets` 之后，让同一拍软删的行下一拍起算宽限期）。
  5. `src/app/api/admin/users/[id]/route.ts` 的 `DELETE`：`deleteUser` 返回 `true` 后 `await reclaimAccountMedia(id, { mode: 'now' })`，**包在 `try/catch` 里只 `console.warn`**（小时拍会自愈；响应契约 `{data:{ok:true}}` 与状态码一字不改）。
  6. `src/components/console/UsersPanel.tsx` 的删除确认框：追加一句说明「该账号的 API Key 会立即失效，其产物与任务一并删除，不可恢复」（该文件在 i18n 白名单里是英文页，**沿用英文**；禁用账号才是可逆的做法，文案里指一下）。
  7. README（账号章与第 16 章）与本文 §5.8 同步：删除账号的语义。
- **验收 AC-39 / AC-40**（16.9）。

#### W3-2 · 全站 Cookie 写防线（RT-3，P1，安全；D-26 提升）

**先写红灯用例**：带会话 Cookie + `Sec-Fetch-Site: same-site` 的 `DELETE /api/admin/users/{id}`、`POST /api/admin/keys` 目前**会成功** → 修复后 401 且**状态未变**；`text/plain` 带体的 `POST` 目前成功 → 修复后 400。

- **文件与规则**
  1. `src/lib/sessions.ts`：把 `getSessionTokenFromRequest` 的实现拆成 `readSessionCredential(request): { token: string; via: 'cookie' | 'bearer' } | null`，**旧导出签名与行为不变**（脚本与既有测试靠它）。
  2. `src/lib/api-helpers.ts`：
     - `isCookieCarriedWrite(request)`：非 `GET` / `HEAD` 且 `readSessionCredential(...)?.via === 'cookie'`。**Bearer 携带的会话令牌不受守卫**——跨站页面无法在不触发预检的情况下夹带 `Authorization` 头，PowerShell / `curl` 脚本照常。
     - `withAdmin` 与 `withAuth`：在 `resolveActor` **之前**，`isCookieCarriedWrite(request) && isUntrustedCookieWrite(request)` → `unauthorized()`（与无会话同一个 401）；在认证与角色校验**之后**，`isCookieCarriedWrite(request) && hasNonJsonCookieBody(request)` → `fail('a request body sent with a session cookie must be application/json', 400)`（未认证者拿不到这个差异；信封沿用既有 `fail`，即 `{error:{message}}`，**不是**媒体面的 `invalid_request` 信封）。
     - `authorizeMediaCaller` 的 Cookie 分支改为调用同一个 `isCookieCarriedWrite`，AC-22 原样通过；两个判定函数仍是单一实现，不复制。**（v5 · RX-14）措辞更正**：原稿写「行为不变」并不精确——媒体面的守卫此前**不看令牌来源**，`Authorization: Bearer <会话令牌>` 也被拦；改后它只管 Cookie 来源，Bearer 会话令牌与 admin / me 一致地**不受**守卫（跨站页面无法夹带 `Authorization` 头，所以不是缺口）。这是一处有意的、可观察的差异：AC-41 的表驱动里加一行「媒体面 + Bearer 会话令牌 + `same-site`」钉住它，并写进 README。
  3. `src/app/api/auth/logout/route.ts`：Cookie 携带的非安全方法遇 `isUntrustedCookieWrite` → 401 且**不吊销会话、也不下发清 Cookie 的 `Set-Cookie`**（防「被跨站页面登出」的骚扰）。**（v5 · RX-14）这是对该路由文档化契约的有意例外**——它原本对访客也答 `200`（「确保我已登出」是幂等的）；例外只落在「带着会话 Cookie、且 `Sec-Fetch-Site` 不可信」这一种请求上，**无 Cookie 的访客与同源登出一字不变**，用例分别钉住这三种（同源登出 200 + 清 Cookie、无 Cookie 访客 200、`same-site` 带 Cookie 401 且会话仍有效）（登录 / 注册是未认证端点，登录 CSRF 与验证码另议，登记 D-40）。
  4. 控制台与脚本**无需改动**：`components/console/api/transport.ts` 有请求体时设 `content-type: application/json`、`credentials: 'same-origin'`，浏览器同源请求的 `Sec-Fetch-Site` 为 `same-origin`；`scripts/lib/dev-common.ps1:483` 带 `application/json; charset=utf-8`；`seed-credential-demo.mjs:100` 带 JSON 头；`curl` / PowerShell 不发 `Sec-Fetch-Site`，缺省放行。
- **结构性测试**（L-20）：`tests/unit/api-guard/route-guards.test.ts` 用 `fs` 枚举 `src/app/api/admin/**` 与 `src/app/api/me/**` 的全部 `route.ts`，凡导出 `POST` / `PUT` / `PATCH` / `DELETE` 的，源码里必须出现 `withAdmin(` / `withAuth(` / `withMediaAdmin(` / `withMediaMember(` 之一（白名单为空）。新增路由忘了包装 → 红灯。
- **验收 AC-41**（16.9）。**运行时冒烟必须覆盖控制台真实写路径**（R-27）：用 `next start` + 真 Cookie + 浏览器式头（`Sec-Fetch-Site: same-origin`、`Content-Type: application/json`）走一遍「新建 Key / 改用户档位 / 保存上游 / 删除资产」，全部 2xx；再用 `same-site` 头重放同一批请求，全部 401。

#### W3-3 · 媒体池主动告警（RT-4，D-25 / RW-8）

- **状态存哪**：`capability_providers` 三列（16.3），与 `providers` 的 `alert_level` / `alert_notified_at` / `alert_failures` **逐列同形**。理由（相对第二轮 §15.5 设想的 `settings` KV）：重试 / 抑制抖动的状态机是**逐行**的，KV 需要 JSON 往返与「上游删除后的陈旧键」清理，列则随行删除、可直接 `ORDER BY alert_notified_at` 做公平排序，且与 LLM 版是同一套代码形状——**少发明就少出错**。`schema.ts` 的 DDL 与 `MEDIA_ADDITIVE_COLUMNS` 同时登记；旧库升级用例沿用 L-15 的做法。
- **文件**
  1. `src/lib/alerts/common.ts`（新）：把 `evaluator.ts` 里的 `safeName`、`newEventId`、`bookDelivery`、`globalSlot` 与四个 `ALERT_*` 常量**原样搬出**；`evaluator.ts` 重新导出这些常量（`tests/unit/alerts/**` 一个断言都不改）。**（v5 · RX-4）边界要说清**：状态机里的 `isDue` / `retryNotDue` / `resetFailures` / `notifyLevelChange` 都**写死了表名 `providers`**，**不在**上面的搬迁清单里，也**不为共享而改动 LLM 路径**（R-21 式回归面）——`capability-evaluator.ts` 里是它们面向 `capability_providers` 的**对应实现**（体量约 170 行，而不是只剩一个循环），各自的头注释互指对方，并遵守两条：① 重试时钟表用**独立的** `Symbol.for('aragon.capabilityAlertAttempts')`（不与 LLM 的 `ATTEMPTS_KEY` 共用一张 Map，免得两个 id 空间碰撞），`resetAlertStateForTests` **同时清空两张**；② 防漂移靠测试而非靠共享：AC-42 ① 的**同一张场景表**（见下面第 4 条）以参数化方式**分别驱动 LLM 评估器与媒体评估器**，两边的发送序列必须一致。
  2. `src/lib/alerts/capability-evaluator.ts`（新，约 150 行）：
     ```ts
     export async function evaluateCapabilityLevels(webhook: StoredWebhook,
       options: EvaluateOptions, budget: { left: number }): Promise<void>;
     export function listCapabilityPoolAlerts(now?: number): PoolAlert[];
     ```
     池等级 = **复用** `poolLevel({ enabled, usable })`（`provider-credentials/pool-health.ts`，纯函数），其中 `enabled` 取 `CapabilityPoolCounts.enabled`。**`usable`（v5 · RX-3 改）= `serviceable − downCooling − awaitingRecheck`，即「可服务且非持久坏（`invalid` / `exhausted`）」，冷却中的 `rate_limited` 仍算可用**；`awaitingRecheck`（持久坏、冷却已过、等一次真实成功）**不算**可用——宁可早提醒。这与 LLM 面的 `usable`（排除一切冷却中的 Key）**有意不同**，理由：六个预设出厂都是**单 Key 池**，Unsplash 演示档每小时仅 50 次，成员一多就会撞 429；`rate_limited` 是**自愈**的（`failed` 集合里也特意不含它），若算「不可用」，单 Key 池每次限流都是 `depleted` → 15 分钟抑制后又 `recovered`，运维会被「一小时两条」的噪声教会忽略 webhook。注释里写明这条差异与理由。一次 `summarizePools(now)` 聚合查询读全部上游（所需字段 `serviceable` / `downCooling` / `awaitingRecheck` / `enabled` 都已在 `CapabilityPoolCounts` 里，无需新查询）。**参与评估的上游**：`capability_providers.enabled = 1` 且其能力 `capabilities.enabled = 1`（管理员有意关掉的不告警）。`empty`（没有启用的凭证）是配置状态，**静默**。
  3. `src/lib/alerts/evaluator.ts`：`evaluateAlerts` 里 `evaluateLevels` 之后、`drainAutoDisabled` 之前调用 `evaluateCapabilityLevels(webhook, options, budget)`；`budget.left`（`ALERTS_PER_BEAT = 3`）在 LLM 与媒体之间**共用**，各自按 `COALESCE(alert_notified_at, 0) ASC` 排序保证公平。`POOL_ALERTS=off` 一并关闭（既有开关，不加新变量）。
  4. **状态机**（与 LLM 版同一张表，不另立规矩）：

     | 库里的 `alert_level` | 当前池等级 | 动作 |
     |---|---|---|
     | `ok` | `low` | 订阅了 `pool.low`、距上次通知 ≥ `ALERT_MIN_GAP_MS`（15 分钟）、不在重试退避内 → 发 `pool.low`；成功后记 `low` 与 `alert_notified_at`，失败 `alert_failures + 1` |
     | `ok` / `low` | `depleted` | 同上，事件 `pool.depleted` |
     | `low` / `depleted` | `ok`（含 `empty`） | 发 `pool.recovered`（**v5 · RX-4 更正**：条件只是库里记的等级非 `ok` 且已订阅 `pool.recovered`，**不保证**「此前确实通知过」——没订阅 `pool.low` / `pool.depleted` 时等级是静默记下的，见倒数第二行；与 LLM 版一致，不另立规矩）；**受下面的 15 分钟抑制与重试退避约束** |
     | 与库里相同 | 相同 | 清零 `alert_failures`，不发 |
     | 任意 | 任意，但**未订阅**该事件 | 只更新 `alert_level` 与清零 `alert_failures`，不发（与 LLM 一致） |
     | — | 连续失败 `ALERT_MAX_FAILURES`（3）次 | 放弃该等级，写一条 `capability_events`（`alert_failed`）供「活动」页签追溯 |

     **所有**等级变化——含 `recovered`——都先过同一道 `isDue`：距上次通知 < `ALERT_MIN_GAP_MS` 则抑制，处于重试退避（1 / 5 / 15 分钟）则等待；表里只在第一行写了这一点是为了不重复，不是 `recovered` 可以绕开它。
  5. **负载**（`WebhookPayload`）：沿用 `provider: {id, name}` 与 `pool: {enabled, usable, level}`，**新增可选** `capability: string`（能力 id）。旧接收端忽略未知字段即可；`text` 为英文（与 LLM 版同），形如 `[AragonRouter] Seedream main (ai_image) pool is depleted: 0 of 3 keys usable.`。`name` 经 `safeName`（管理员贴进名称里的密钥形状字符串在出网前被抹掉）。事件名**复用** `pool.*`：订阅过「池告警」的接收端自动覆盖媒体池，无需重新配置。
  6. 事件审计：发送成功 / 放弃各写一条 `capability_events`。这需要**新增两个事件类型** `alert_sent` / `alert_failed`（`CAPABILITY_EVENT_KINDS` 12 → **14**）与一个系统操作者 `CAPABILITY_SYSTEM_ACTORS.alerts = 'system:alerts'`。**同步点（v5 · RX-5 按代码重核后改写；设计节点原稿把 `view.ts` 的 `describeEvent` 写成了「动词与系统操作者」的落点，它其实只有 `(event, actorLabel)` 一个签名与按 `user:` 前缀解析账号名的逻辑，**无需改动**，而真正渲染系统操作者的两处被漏了——漏一处「活动」页签就会把 `system:alerts` 显示成「未知」或裸 id，F-3 的教训）**：`src/lib/media/credentials/events.ts`（`CAPABILITY_EVENT_KINDS` 常量表与 `CAPABILITY_SYSTEM_ACTORS`）· `components/console/capabilities/capability-state.ts` 的 `ActorKind` 与 `describeActor`（现只认 `system:traffic` / `system:probe` / `system:scheduler`，加 `'alerts'`）· `components/console/capabilities/EventList.tsx` 的 `ACTOR_KEYS`（`Record<ActorKind, MessageKey>`，类型会逼你补，但要补对词条）· `components/console/capabilities/capability-copy.ts`（事件动词表）· `src/i18n/messages/{en,zh-CN}/capability.ts`（`capability.event.alertSent` / `alertFailed`、`capability.activity.actorAlerts`；驼峰、无死词条）· 测试：`tests/ui/capabilities/capability-state.test.ts` 约 411 行的 `describeActor` 用例、`tests/ui/capabilities/copy.test.ts`、`tests/unit/media/credentials/events.test.ts` 约 131 行的类型清单。`src/lib/media/view.ts` **不在**清单里。`GET /api/admin/capabilities/{id}/events` 的 `kind` 过滤由常量表驱动，自动覆盖新类型。
  7. 总览横幅：`GET /api/admin/stats` 的 `poolAlerts` 合并 `listCapabilityPoolAlerts()`（`PoolAlert` 增**可选**的 `capabilityId`）；`PoolAlertBanner` 对带 `capabilityId` 的条目显示能力名（`capabilityName(t, id)`），链接指向 `/console/capabilities`（该页没有深链，**本轮不加**）。该组件**同时完成 i18n**（RT-9）：新键 `overview.poolAlert.*`，删除白名单行；`POOL_LEVEL_LABELS` / `describePoolAlert` 若此后无生产调用方就**删除**连同其测试期望（不留死代码）。
  8. README 的 webhook 契约章：新增 `capability` 字段、事件覆盖范围与「升级后第一拍，已处于 `low` / `depleted` 的媒体池会各通知一次」这一**预期行为**；**（v5 · RX-13）如实写明媒体池没有定时巡检**——LLM 面有 `runPatrolTick` 定时探活，媒体面的凭证健康只来自**真实流量**与管理员的**手动探针 / 实测**，所以「Key 失效」要等**第一次失败的真实调用**（或一次手动测试）把它标成 `invalid` / `exhausted` 之后才会进入告警；一个闲置的上游，Key 早已过期也不会提醒。这是已知限制（16.12），不是遗漏：给媒体面补定时探活要决定探针的计费与频率，登记为债务，不在最后一轮做。
- **验收 AC-42**（16.9）。

#### W3-4 · 计费不变量矩阵（RT-11，P1 质量门）

> **只加测试，不加产品代码**；矩阵若跑红，红的就是真缺陷，修复与回归用例按 `IM-55` 起记录。**这是第三轮里最可能暴露真实问题的一项，要留足时间。**

- **文件**：`tests/unit/media/gateway/invariants/`——`harness.ts`（共用夹具：真 SQLite、真桩出网层 `egress-stub.ts`、可注入的失败点、**独立于实现的判决表**）、`image.test.ts`、`speech.test.ts`、`video.test.ts`、`search.test.ts`、`ingest.test.ts`（每个文件 ≤ 400 行）。**不得 mock `attempt` / `admission` / `quota` / `classify`**（项目规范第七节：高风险路径用真实集成）。
- **维度**（笛卡尔积，生成用例，**≥ 100 个**）：能力 ∈ {`ai_image`（含 `count:3`）、`tts` url、`tts` stream、`ai_video` 提交、三类检索、`ingest`} × 失败点 ∈ {准入前拒绝（档位 / 额度 / 并发）、规划失败（无上游支持）、发出前失败（拨号 / 隧道拒绝）、发出后断开、上游 401 / 403（换 Key）、上游 429、上游 5xx、上游成功但产物下载失败、上游成功但存储满额、调用方中途中止、流中途断开} × 出网 ∈ {直连、1 个节点、2 个节点}。不适用的组合在表里显式标 `n/a` 并说明原因（表本身就是评审对象）。
- **判决表（预言机）**：每个（失败点 × 出网）给出**期望的**「上游付费 POST 次数、额度是否退回、是否换节点 / 换上游、对客户端的错误码、日志行数」，**从 §5.9 的分类表与 R-1 / R-20 / AC-32 手写**，不得从 `isRefundableFailure` 等实现里推导——否则是用实现测实现。
- **六条不变量**（每个用例都断言）：
  - **I1** 付费 POST 的上游调用数 = 判决表值；「发出后」的失败**从不**重发（含换节点、换上游）；发出前的失败才换。
  - **I2** 额度：用后 `used_today` = 预占 −（判决表允许的退还）；`canHaveBeenBilled` 的失败**绝不退**；批量只退失败项。
  - **I3** 并发槽：用例结束后 `inflight` / `submitting` 计数回 0（含流取消与中止），且**恰好释放一次**。
  - **I4** 磁盘 ↔ 行一致：失败后磁盘上的文件集合 = 存活与待清理行引用的 sha 集合（无孤儿文件、无悬空行、无残留 `.part`）。
  - **I5** 日志：每次调用**恰好一行** `request_logs`（视频为提交时一行）；`status` / `error` 与 HTTP 响应一致；W3-5 a 落地后 `capability_units` = 实际消耗的额度单位。
  - **I6** 对客户端的泄漏：响应体与头里**没有**明文 Key、上游 `base_url` 主机、`Authorization` 片段，也没有运营侧专用的错误词（`quota_exhausted` / `invalid_credentials` 等，IM-4 / IM-51）。
- **运行时间**：整套 < 20 s（桩出网层 + 内存库，不睡眠）；用 `vi.useFakeTimers()` 驱动时限。
- **夹具与观测手段（v5 · RX-10）**：① 已有可复用的 `tests/unit/egress-stub.ts` 与 `tests/unit/media/gateway/gateway-fixtures.ts`，`harness.ts` 在它们之上加「失败点注入 + 判决表」，**不另起第二份桩出网层**；② 「只加测试、不加产品代码」与 I3（槽计数回 0）看似冲突——并发计数在 `access.ts` 里是模块私有的，但它挂在 `globalThis[Symbol.for('aragon-router.media.concurrency')]` 上（`Symbol.for` 是全局注册表，测试可直接读 `inflight` / `submitting` 两张 Map），**不需要**为它新增任何导出。
- **验收 AC-43**（16.9）。

#### W3-5 · 用量口径与小硬化（RT-5 … RT-8；D-30 / D-31 / D-32 / D-33 / D-35）

- **a · 用量单位入日志（应做）**：`media/schema.ts` 的 `MEDIA_ADDITIVE_COLUMNS` +`{ table: 'request_logs', column: 'capability_units', definition: 'capability_units INTEGER' }`，**同时**写进 `db.ts` 里 `request_logs` 的 `CREATE TABLE`（紧跟 `user_id TEXT` 之后；前五个媒体列就是「DDL 与 ADDITIVE 两处都写」的先例，新库一步到位、旧库靠 `ALTER`；**不加索引**，该列只被 `SUM` 聚合，L-15 的「索引不进 DDL 字符串」不适用）；`logs.ts` 的 `RequestLogInput` 增可选 `capabilityUnits?: number | null`，`insertRequestLog` 的 `INSERT` **三处一起改**——列清单、占位符个数（现为 28 个，改为 29）、取值数组，漏一处就是运行时的列数不符；`gateway/admission.ts` 的 `Admission` 增 `consumedUnits(): number`（= 预占单位 −已退还单位，下限 0；管理员免配额时 `reservation` 为 `null`，但**用量仍要计**，所以由 `admit()` 自己持有 `units` 与 `refunded`，不读 `reservation`）；`MediaLogEntry` 增 `units?: number | null`，六个调用点（`generate-image` / `speak` / `search` / `submit-video` / `ingest` / `access.ts` 的档位拒绝审计行 = 0）传值；`livetest.ts` 不计配额，传 `null`。`stats.ts` 的 `computeCapabilityStats` 增 `SUM(capability_units)`：**窗口内全是旧行（NULL）→ 返回 `null`**，界面显示「—」而不是一个会误导的 0。`StatsByCapability.units: number | null`（`lib/types.ts` 与 `components/console/types.ts`）。`CapabilityUsageCard` 增一列「用量」，单位名按能力取（张图片 / 条视频 / 千字 / 次检索），新键 `media.overview.units*`，两语言。**日志列表与 DTO 不暴露该列**（运营口径，不给成员）。
- **b · 延迟口径（应做，RT-5）**：`totals.avgLatencyMs` 改为 `AVG(CASE WHEN protocol <> 'media' THEN latency_ms END)`，**`requests` / `errors` / 序列不变**（文档承诺「等于窗口内行数」）；全是媒体行时 `avgLatencyMs = 0`（与「无数据」同口径，既有行为）。
- **c · ingest 占并发槽（应做，RT-6）**：`access.ts` 的 `AccessOptions` 增可选 `slot?: CapabilityKind`，`authorizeCapabilityAccess` 取 `SLOT_TAKERS[options.slot ?? 能力的 kind]`；`admission.ts` 的 `admit(caller, capabilityId, units, options?)` 透传；`gateway/ingest.ts:219` 传 `{ slot: 'generate' }`。第 4 步（槽）与第 5 步（额度）的既有顺序与「额度被拒时槽已释放」（RV-26）**自动沿用**，不另写。满槽 → `too_many_inflight`（既有错误码与 `Retry-After`）。**Studio 侧（v5 · RX-1，同属本条、同样不裁）**：`use-result-save.ts` 把保存请求串成**一次只在途一条**的队列（hook 内一个 `useRef` 持有的 Promise 链；排队中的条目照常显示 `saving`，失败只影响该条、队列继续；组件卸载后不再发起未开始的条目）。这样 Studio 自己最多占用成员 2 个槽里的 1 个，保存期间仍能出图 / 配音，连点多条保存也不会 429。`too_many_inflight` 仍可能来自**别的标签页或 API 脚本**，此时沿用既有的错误文案（`media.error.tooManyInflight`）与「按钮保持可重试」。服务端**不另设**独立的 ingest 计数：槽共用是有意的取舍（一个调用方同时下载与生成的总量受同一个上限约束），写进 README 第 16 章。
- **d · 流式 TTS 总时限（应做，RT-7）**：`speak.ts` 常量 `TTS_STREAM_BUDGET_MS = 300_000`；`pipeAudio` 增第四参数 `{ signal?: AbortSignal; budgetMs?: number }`（形参 ≤ 5），到时或 `request.signal` 中止 → `reader.cancel()`、`controller.error(...)`、`finish('stream_truncated')`；定时器在 `finish` 里清除（防泄漏）。需要组合信号时用 `AbortSignal.any`（先核对 `package.json` 的 `engines`；不满足则手写两个监听）。
- **e · Seedream 模型收口（应做，RT-8）**：`ark-image.ts` 的 `supports` 改为 `(input, ctx) => input.model === configuredImageModel(ctx)`，其中 `configuredImageModel` 与 `resolveModel` 里读 `ctx.params.defaultModel`（缺省回落 `DEFAULT_IMAGE_MODEL`）的那一行**共用同一个函数**，不复制。`limits.models` 仍只公布默认模型，Studio 不需要改。
- **f · 事件裁剪全范围扫描（可裁，D-33）**：小时拍加一步 `['prune events', () => pruneAllCapabilityEvents(now)]`：对 `SELECT DISTINCT provider_id, capability_id FROM capability_events`（**含已删上游**）逐个调既有的 `pruneCapabilityEvents`，让「30 天 / 5000 行」的上限对安静范围与已删上游**真的成立**。
- **验收 AC-44 / AC-45**（16.9）。

#### W3-6 · 控制台终局打磨与第二次走查（RT-9 / RT-10；D-27 / D-28 / D-29 / D-36 子集）

- **a · 窄屏顶栏（应做，D-27）**：`header-actions.ts` 增常量 `HEADER_ACTION_LABEL_CLASS = 'hidden sm:inline'` 与 `HEADER_ACTION_COMPACT_CLASS`（小于 `sm` 时收紧横向内边距）；`ThemeToggle` / `LocaleToggle` / `Topbar` 的退出按钮的**文字 `<span>`** 套前者、按钮套后者；`aria-label` 与 `title` **保持**（图标按钮必须有可访问名称）。`header-actions.test.tsx` 钉住「三个按钮都引用这两个常量」，并新增 360 px 下标题不被截成两个字的断言（用 `matchMedia` 桩或直接断言类名）。
- **b · 768 px 矩阵（可裁，D-28）**：**（v5 · RX-11 更正）`CapabilityMatrix.tsx` 里并没有「响应式隐藏类」**——原稿描述的机制不存在。真实机制是：`narrow`（< 640 px）时渲染卡片，否则渲染 `<Table minWidth={900}>`；768 px 的容器装不下 900 px，表格在 `Card` 内横向滚动，最右两列（「今日」「每人日额度」）被滚出视野，走查把它记成了「隐藏」。修法二选一，以走查截图定：降低 `minWidth` 并收紧列宽 / 内边距使 768 px 放得下，或把切卡片的断点从 640 抬到 800；**判据**是「768 px 下 1360 px 能看到的信息都在，且无横向溢出」，由走查截图证明，不是由类名证明。
- **c · `ProviderEgressDialog` 双语（应做，RT-9）**：新增词典命名空间 `egress`（`en` 与 `zh-CN` 各一份，键名驼峰、无死词条）；`ProviderEgressDialog.tsx` 改用 `useI18n`，**组件文件零汉字**；删除 `i18n-coverage.test.ts` 的对应白名单行。该对话框同时被 LLM 的 `ProvidersPanel`（英文页）使用——译完后英文页里弹出中文对话框属于「中文首帧」的既定行为，不是回归。
- **d · `PoolAlertBanner` 双语**：见 W3-3 第 7 条，不在此重复。
- **e · 交互债务子集（可裁，D-36）**：只收**用户看得见后果**的六条，每条一个先红后绿的 UI 用例，其余 D-36 仍是债务：① 资料库每次检索 / 保存都重启列表并可能让查看器错位；② 删除不跨列表传播（任务卡与「我的资产」互不知情）；③ `saveStates` 以裸供应商 id 为键、删除后不复位（改键为 `能力 id + 上游 id`，删除时清理）；④ 清理确认键在 dry-run 载入 / 失败时可点却无动作（此时应禁用）；⑤ 实测对话框的「计费已确认」勾选在运行结束后仍有效（每次运行后复位）；⑥ 活动页签默认能力是 `CAPABILITY_IDS[0]` 而不是「第一个需要处理的」（就绪度非 `ready` 的第一个，全部正常时仍取第一个）。
- **f · 第二次视觉与交互走查（应做，D-29）**：第二轮的走查**诚实地标注了覆盖缺口**（74 张里目视 18 张；没测对比度；没截到载入态 / 错误态；没走键盘路径与减弱动效；抽屉「活动」分区、「实测」对话框、资产查看器的自动化选择器失败）。本轮补齐，**且不得以「无页面错误、无横向溢出」代替**：
  1. **方法**：生产构建（`next build` + `next start`）+ 桩上游（`tests/integration/media-stub-upstream.mjs`，`MEDIA_ALLOW_PRIVATE_UPSTREAM=on`）+ 真 Edge（`playwright-core` 的 `msedge` 通道，**不新增依赖**）；造数据沿用 W2-5（六种就绪度、含失败 Key 的池、五种任务状态、三种资产、接近用尽的额度），**另外**造 W3-3 的池告警横幅、W3-5 的用量列。
  2. **补齐的八项**：① **载入态与错误态**（用 `page.route` 延迟 / 失败关键请求，截图并读）；② **键盘全路径**：只用键盘完成「Studio 出图」与「管理员新建上游 → 加凭证 → 探针」，记录焦点顺序与有无焦点陷阱；③ **`prefers-reduced-motion`**：`emulateMedia({ reducedMotion: 'reduce' })` 下无 > 0.01 ms 的过渡 / 动画；④ **仪器化对比度**：脚本遍历可见文本节点，取其计算色与**最近不透明祖先背景**，按 WCAG 2.x 公式求比值，普通文字 < 4.5、大字与界面部件 < 3 记缺陷，两主题 × 两页面，**输出 CSV 到 scratchpad**；⑤ **焦点环**：每个可聚焦元素 `:focus-visible` 下有可见轮廓（不是 `outline: none` 且无替代）；⑥ 补抓抽屉「活动」分区、「实测」对话框、资产查看器（用 `getByRole` + 可访问名称选择，不依赖类名）；⑦ **二次走查后的全量重拍**：≥ 24 张基础（2 页面 × 3 宽度 × 2 主题 × 2 语言）+ 关键浮层；⑧ **逐张目视 ≥ 36 张**（上一轮是 18），汇报里写明**哪些看了、哪些没看**。
  3. **分级与处置**：P0 / P1（读不清、重叠、溢出、状态错乱、对比度不达标、键盘走不通）就地修并加用例；其余登记 `D-42` 起并附截图出处（与 W3-4 矩阵共用**一个**顺序序列，不按来源分段，免得两处各自从同一个号开始；`D-40` / `D-41` 已被占用，见 16.6，RX-12）。**产出**：截图与 CSV 放 scratchpad，路径写进汇报与「实施过程发现的方案缺陷」。
- **验收 AC-46 / AC-47 / AC-48**（16.9）。

#### W3-7 · 成员「接入示例」（RT-12，应做）

- **做什么**：Studio 的图片 / 视频 / 语音 / 检索四个页签的表单下方，各加一个可折叠的「代码示例」，三种语言页签（**curl · Python · Node.js**）+ 复制按钮，内容是**该表单当前取值对应的真实请求**；底部一句说明「把 `$ARAGON_API_KEY` 换成你在『我的密钥』里创建的 Key」并链接 `/console/my-keys`。**这是把成员从 Studio 引向 API 的那一步**，也是 README 之外产品内唯一的接入说明。
- **文件**：`src/components/console/media/snippets/snippet-builders.ts`（纯函数）、`SnippetPanel.tsx`、`snippet-copy.ts`；四个页签各接一行；`src/i18n/messages/{en,zh-CN}/media.ts` 新键 `media.snippet.*`（**只有标签文案**，代码本身是 ASCII，不进词典）。
  ```ts
  export type SnippetLanguage = 'curl' | 'python' | 'node';
  export interface SnippetRequest { method: 'GET' | 'POST'; path: string; body?: Record<string, unknown> }
  export function buildSnippet(request: SnippetRequest, language: SnippetLanguage, origin: string): string;
  export function buildVideoPollSnippet(language: SnippetLanguage, origin: string): string;
  ```
- **规则**
  1. `request` **直接取自 Studio 自己用的构造器**（`buildImageRequest` / `buildVideoRequest` / 语音与检索的对应函数），不另写第二份——「示例里的请求体 = Studio 实际发出的请求体」是可被测试的不变量。
  2. **永不出现真实密钥**：认证头固定写 `Authorization: Bearer $ARAGON_API_KEY`（Python / Node 读 `os.environ` / `process.env`）。**永不内嵌大字符串**：任何长于 200 字符的字符串值（如上传参考图的 `data:` URI）替换为 `"<omitted N chars>"` 并在示例旁提示。
  2b. **（v5 · RX-7）示例要能原样粘进终端并跑通——引号是第一个会出错、也是唯一带安全味道的地方。** 请求体来自**成员自己输入的提示词**，会含 `'`、`"`、`$(…)`、反引号、反斜杠、换行；朴素的「单引号包 JSON」拼接遇到一个撇号就断，遇到粘贴来的恶意文本就是命令注入。三种语言各有定式（构造器按此实现，`snippet-builders.test.ts` 钉住）：
     - **curl**：**不**用 `-d '…'`；一律 `curl … --data-binary @- <<'JSON'`、其后是 `JSON.stringify(body, null, 2)`、再单独一行 `JSON` 收尾。分隔符带引号，shell 不做任何展开，提示词里的 `$(rm -rf ~)` 或反引号只是普通字符；缩进后的 JSON 里每个字符串都包在 `"…"` 内，不会出现「一行恰好是 `JSON`」。
     - **Python**：**不**把 JSON 直接当 Python 字面量（`true` / `false` / `null` 不是 Python）；写成 `payload = json.loads(r"""…""")`，正文是 `JSON.stringify` 的输出。JSON 里的 `"` 一律是 `\"`，原始字符串里它不会提前收尾 `"""`。
     - **Node.js**：直接把 `JSON.stringify(body, null, 2)` 作为对象字面量（它是合法的 JS）。
  3. `origin` 来自 `window.location.origin`，首帧（无 `window`）与服务端渲染用占位 `https://your-gateway.example`，挂载后替换（与 `useCardLayout` 同一个水合安全做法）。
  4. 视频是异步任务：示例包含**提交 + 轮询** `GET /api/v1/media/jobs/{id}` 两步，轮询间隔与上限取自能力的 `limits`。
  5. 可访问性：`<pre tabIndex={0}>`、复制成功走既有 Toast（`aria-live`）、语言页签用既有的 tab 组件；深色主题无写死的浅色。
- **验收 AC-49**（16.9）。

#### W3-8 · 收尾与交付清单（必做）

- 同步 16.3 列出的全部数字与文档：README 第 16 章（账号删除语义、Cookie 防线的覆盖范围与「媒体面 Bearer 会话令牌不再受守卫」的差异（RX-14）、告警负载的 `capability` 字段与「媒体池无定时探活」（RX-13）、ingest 与生成共用并发槽、`capability_units`、Seedream 的模型收口、流式 TTS 的总时限、接入示例）、`.claude-index`（说「regenerate index」；索引头部 `credentials-core/` 的陈旧描述若还在一并更正）、两个 README 契约测试（`tests/unit/media/readme-contract.test.ts`、`tests/users-admin-ui/readme-contract.test.ts`）；`.env.example` **不变**。
- 五道门全绿（§10.1）；`next build` 后跑**运行时冒烟**（沿用第二轮的 24 项，**加**：被删账号的 Key 401（LLM 与媒体各 1 项）、同源写 2xx 与 `same-site` 重放 401（R-27 的四条真实写路径，各 1 项，共 8 项）、本地 webhook 接收端收到带 `capability` 字段的池告警（1 项）、接入示例里的 curl 请求体打桩网关得 2xx（四个页签各 1 项），**合计 ≥ 39 项**；v5 · RX-12 把原稿「24 + 四类 ≥ 30」的含糊算式改成逐项计数，开发节点按此清单列出实际数字）。
- 16.10 对账表逐条改「已落地」；本轮实施中发现的缺陷追加到「实施过程发现的方案缺陷」的**第七节**（`IM-55` 起，**不改正文**）；16.12 的交付清单逐项填上**实测**结果。
- 按职责提交（`feat:` / `fix:` / `test:`，`git add <具体路径>`）；`deploy/`、`.agentmesh/`、`data/`、`.next/`、`*.tsbuildinfo` 不入库。

#### 16.4.1 文件 / 模块变更清单（第三轮；每个文件一行）

> 「新建」均为本轮新增；「改」为既有文件。**新建的库 / 控制台文件 6 个**（`orphans.ts`、`common.ts`、`capability-evaluator.ts`、`snippets/` 三个），其余全是既有文件的增量改动。未列出的文件一律**不得顺手改动**。

| 文件 | 动作 | 一句话意图 | WP |
|---|---|---|---|
| `src/lib/users.ts` | 改 | `deleteUser` 在事务内先撤销该账号全部 Key，再删会话与用户行；私有 `revokeOwnedKeysInline` | W3-1 |
| `src/lib/api-helpers.ts` | 改 | 认证层：Key 有 owner id 但账号不存在 → 与未知 Key 同一个 401；新增 `isCookieCarriedWrite`；`withAdmin` / `withAuth` 套上 Cookie 写守卫；`authorizeMediaCaller` 改调同一函数 | W3-1 / W3-2 |
| `src/lib/sessions.ts` | 改 | 新增 `readSessionCredential`（带 `via`）；`getSessionTokenFromRequest` 签名与行为不变 | W3-2 |
| `src/app/api/auth/logout/route.ts` | 改 | 不可信的 Cookie 写 → 401 且不吊销会话 | W3-2 |
| `src/app/api/admin/users/[id]/route.ts` | 改 | `DELETE` 在删除成功后 `await reclaimAccountMedia(id, {mode:'now'})`，失败只 warn | W3-1 |
| `src/components/console/UsersPanel.tsx` | 改 | 删除确认框追加后果说明（Key 失效、产物与任务删除、可改用停用） | W3-1 |
| `src/lib/media/assets/orphans.ts` | **新建** | `reclaimAccountMedia` / `listOrphanAccountIds` / `sweepOrphanedAccounts` / `ACCOUNT_REFERENCES` | W3-1 |
| `src/lib/media/jobs/scheduler.ts` | 改 | 小时拍加「回收孤儿账号」与（可裁）「裁剪事件」两步 | W3-1 / W3-5 f |
| `src/lib/media/credentials/events.ts` | 改 | `CAPABILITY_EVENT_KINDS` +`alert_sent` / `alert_failed`；`CAPABILITY_SYSTEM_ACTORS` +`alerts`；（可裁）`pruneAllCapabilityEvents` | W3-3 / W3-5 f |
| `src/components/console/capabilities/{capability-state.ts,EventList.tsx,capability-copy.ts}` | 改（RX-5） | `ActorKind` / `describeActor` / `ACTOR_KEYS` 认得 `system:alerts`；事件动词表加 `alert_sent` / `alert_failed`（`view.ts` 的 `describeEvent` **无需改**，原稿误列） | W3-3 |
| `src/lib/media/schema.ts` | 改 | `capability_providers` DDL 与 `MEDIA_ADDITIVE_COLUMNS` +3 列；`MEDIA_ADDITIVE_COLUMNS` +`request_logs.capability_units` | W3-3 / W3-5 a |
| `src/lib/db.ts` | 改 | `request_logs` 的 `CREATE TABLE` 加 `capability_units INTEGER` | W3-5 a |
| `src/lib/logs.ts` | 改 | `RequestLogInput.capabilityUnits`；`insertRequestLog` 的列清单 / 占位符 / 取值三处同步 | W3-5 a |
| `src/lib/media/logging.ts` | 改 | `MediaLogEntry.units` 写入 `capabilityUnits` | W3-5 a |
| `src/lib/media/gateway/admission.ts` | 改 | `Admission.consumedUnits()`；`admit(..., options?)` 透传槽位覆盖 | W3-5 a / c |
| `src/lib/media/access.ts` | 改 | `AccessOptions.slot` 覆盖：ingest 占 `generate` 类并发槽；`SLOT_TAKERS[options.slot ?? kind]` | W3-5 c |
| `src/lib/media/gateway/{generate-image,speak,search,submit-video,ingest}.ts` | 改 | 日志写 `units`；ingest 传 `slot: 'generate'`；`speak.ts` 的 `pipeAudio` 总时限与调用方信号 | W3-5 a / c / d |
| `src/components/console/media/use-result-save.ts` | 改（**不裁**，RX-1） | 保存请求串成一次一条的队列（hook 内 `useRef` 持有的 Promise 链）；配 `tests/ui/media/result-save-queue.test.tsx` | W3-5 c |
| `src/lib/media/livetest.ts` | 改 | 实测日志 `units: null`（不计配额） | W3-5 a |
| `src/lib/media/adapters/ark-image.ts` | 改 | `supports` 收口为「请求的 `model` = 该实例配置的模型」，与 `resolveModel` 共用同一读取函数 | W3-5 e |
| `src/lib/stats.ts` | 改 | `avgLatencyMs` 排除媒体行；`byCapability` 增 `units`（全旧行 → `null`） | W3-5 a / b |
| `src/lib/types.ts` | 改 | `PoolAlert.capabilityId?`、`StatsByCapability.units`、`WebhookPayload.capability?` | W3-3 / W3-5 |
| `src/lib/alerts/common.ts` | **新建** | 从 `evaluator.ts` **原样搬出** `safeName` / `newEventId` / `bookDelivery` / `globalSlot` 与四个 `ALERT_*` 常量 | W3-3 |
| `src/lib/alerts/capability-evaluator.ts` | **新建** | 媒体池的状态机 `evaluateCapabilityLevels` 与 `listCapabilityPoolAlerts` | W3-3 |
| `src/lib/alerts/evaluator.ts` | 改 | 调用媒体池评估并共用 `budget`；重新导出常量（既有测试零改动） | W3-3 |
| `src/lib/alerts/webhook-delivery.ts` | 改 | `WebhookPayload` 增可选 `capability` | W3-3 |
| `src/app/api/admin/stats/route.ts` | 改 | `poolAlerts` 合并媒体池 | W3-3 |
| `src/components/console/types.ts` | 改 | 控制台侧 `PoolAlert` / `StatsByCapability` 同步 | W3-3 / W3-5 |
| `src/components/console/providers/PoolAlertBanner.tsx` | 改 | 合并显示媒体池告警；**整体双语化**；删 i18n 白名单行 | W3-3 / W3-6 d |
| `src/components/console/credential-copy.ts` | 改 | 若 `POOL_LEVEL_LABELS` / `describePoolAlert` 之后无生产调用方则删除（含其测试期望） | W3-3 |
| `src/components/console/media/CapabilityUsageCard.tsx` | 改 | 新增「用量」列与按能力取的单位名 | W3-5 a |
| `src/components/console/header-actions.ts` | 改 | 新增 `HEADER_ACTION_LABEL_CLASS` / `HEADER_ACTION_COMPACT_CLASS` | W3-6 a |
| `src/components/console/{ThemeToggle,LocaleToggle,Topbar}.tsx` | 改 | 窄屏只留图标，保留 `aria-label` / `title` | W3-6 a |
| `src/components/console/capabilities/CapabilityMatrix.tsx` | 改（可裁） | 768 px 起显示「今日」「每人日额度」 | W3-6 b |
| `src/components/console/airports/ProviderEgressDialog.tsx` | 改 | 整体双语化（`egress` 命名空间），删 i18n 白名单行 | W3-6 c |
| `src/components/console/capabilities/{capability-copy,ActivityTab,use-…}.ts(x)`、`media/{use-search-tab,JobCard,LibraryTab,…}.tsx` | 改（可裁） | D-36 子集六条交互修复，每条以先红后绿的 UI 用例为准（具体文件由用例定位，不在此预支） | W3-6 e |
| `src/components/console/media/snippets/{snippet-builders.ts,SnippetPanel.tsx,snippet-copy.ts}` | **新建** | 接入示例的纯函数构造器、面板与文案键 | W3-7 |
| `src/components/console/media/{ImageTab,VideoTab,VoiceTab,SearchTab}.tsx` | 改 | 各挂一个 `SnippetPanel`（请求取自各自既有的构造器） | W3-7 |
| `src/i18n/messages/{en,zh-CN}/egress.ts` | **新建** | `egress` 命名空间（登记在两个 `index.ts`；键名驼峰、无死词条） | W3-6 c |
| `src/i18n/messages/{en,zh-CN}/overview.ts` | **新建** | `overview.poolAlert.*`（只在首个键落地的那一行登记，避免死命名空间） | W3-3 |
| `src/i18n/messages/{en,zh-CN}/{capability,media}.ts` | 改 | 新事件类型文案；`media.overview.units*`；`media.snippet.*` | W3-3 / W3-5 / W3-7 |
| `tests/ui/i18n-coverage.test.ts` | 改 | 白名单**恰好删两行**（`ProviderEgressDialog.tsx`、`PoolAlertBanner.tsx`） | W3-6 |
| `tests/unit/media/assets/orphans.test.ts` · `tests/unit/media/api/account-deletion.test.ts` | **新建** | AC-39 / AC-40（含 `ACCOUNT_REFERENCES` 的结构性测试） | W3-1 |
| `tests/unit/api-guard/{cookie-write,route-guards}.test.ts` | **新建** | AC-41（表驱动 + 结构性扫描） | W3-2 |
| `tests/unit/alerts/capability-evaluator.test.ts` · `tests/ui/pool-alert-banner.test.tsx` | **新建** | AC-42 | W3-3 |
| `tests/unit/media/gateway/invariants/{harness.ts,image,speech,video,search,ingest}.test.ts` | **新建** | AC-43（每个文件 ≤ 400 行） | W3-4 |
| `tests/unit/logs-stats.test.ts`（**不在** `media/` 下，RX-11）· `tests/unit/media/{schema,env}.test.ts` 与 `tests/unit/model-tier/*` | 改 | 28 → 29 列、`avgLatencyMs`、`units`；R-26 列出的断言（**逐条列入汇报**） | W3-5 / W3-1 |
| `tests/ui/media/{snippets.test.tsx,snippet-builders.test.ts}` · `tests/ui/header-actions.test.tsx` | **新建 / 改** | AC-49 / AC-46 | W3-7 / W3-6 |
| `README.md` · `.claude-index/*` · `tests/unit/media/readme-contract.test.ts` · `tests/users-admin-ui/readme-contract.test.ts` · 本文 | 改 | 文档、数字与对账表同步；索引用「regenerate index」重生成 | W3-8 |

#### 16.4.2 接口变化（**无新路由**；路由总数仍为 100）

| 接口 | 变化 | 契约（含失败形态） |
|---|---|---|
| `DELETE /api/admin/users/{id}` | 副作用增加：该账号的 Key 被撤销、其产物 / 任务 / 配额覆盖被回收 | 响应不变：`200 {data:{ok:true}}`；自删 / 最后一个管理员 `400`、未知 id `404` 不变；回收失败**不改变**响应（小时拍自愈） |
| 任一非 `GET` / `HEAD` 的 `/api/admin/**`、`/api/me/**`（**会话令牌取自 Cookie 时**） | 新增跨站写防线 | `Sec-Fetch-Site` 为 `same-site` / `cross-site` / 未知取值 → `401 {error:{message:'unauthorized'}}`（与无会话同一个）；带体且 `Content-Type` 非 `application/json` → `400 {error:{message}}`（认证之后才判）。缺省 / `same-origin` / `none` 放行；**`Authorization: Bearer` 携带的会话令牌与 `ar-` Key 完全不受影响** |
| `POST /api/auth/logout` | 同上的不可信 Cookie 写判定 | `401`，会话**不被吊销** |
| 所有带 `ar-` Key 的 `/api/v1/**`（含 `/api/v1/messages`、`/api/v1/chat/completions`、`/api/v1/media/**`） | Key 的 owner 账号已不存在 → 拒绝 | 与未知 Key **同一个** 401（LLM 面为 `authentication_error` 信封，媒体面为 `{error:{message,code:'authentication_error'}}`） |
| `POST /api/v1/media/ingest` | 占一个 `generate` 类并发槽 | 满槽 → `429 too_many_inflight`（既有错误码与 `Retry-After`），额度已退回；各路径槽释放一次。Studio 的保存**串行**提交（RX-1），所以多选保存不会撞它 |
| `POST /api/v1/media/images/generations` | 请求里的 `model` 必须等于被选中实例配置的模型 | 不符 → 既有的 `400 invalid_request`（无实例支持时）；不传 `model` 行为不变；多个实例配不同模型时路由到服务该模型的实例 |
| `POST /api/v1/media/audio/speech`（`response:'stream'`） | 流有 300 s 总时限，并响应调用方中止 | 超时 → 流出错、日志 `error='stream_truncated'`、并发槽释放；`url` 模式不变 |
| `GET /api/admin/stats` | `poolAlerts[]` 可含媒体池条目；`byCapability[].units`；`totals.avgLatencyMs` 只算非媒体行 | `PoolAlert` 增可选 `capabilityId`；`units: number \| null`（窗口内全是旧行 → `null`）；`requests` / `errors` / `series` 口径**不变** |
| `GET /api/admin/capabilities/{id}/events` · `…/capability-providers/{id}/events` | `kind` 多两个取值 | `alert_sent` / `alert_failed`；操作者标签 `system:alerts` 解析为可读名称 |
| 告警 webhook 负载 | 新增可选字段 | `provider:{id,name}`、`pool:{enabled,usable,level}` **不变**；新增 `capability: string`（仅媒体池）；事件名仍是 `pool.low` / `pool.depleted` / `pool.recovered`；`text` 为英文 |
| `GET /api/admin/logs` · `GET /api/me/logs` | **无变化** | 不暴露 `capability_units`（运营口径） |

**TypeScript 签名（新增 / 变化；形参 ≤ 5）**

```ts
// src/lib/media/assets/orphans.ts
export type ReclaimMode = 'now' | 'grace';
export function reclaimAccountMedia(userId: string, options?: { mode?: ReclaimMode; now?: number }): Promise<ReclaimReport>;
export function sweepOrphanedAccounts(now?: number): Promise<ReclaimReport>;   // 每拍 ≤ 20 个账号；users 表为空时不扫
// src/lib/sessions.ts
export function readSessionCredential(request: Request): { token: string; via: 'cookie' | 'bearer' } | null;
// src/lib/alerts/capability-evaluator.ts
export function evaluateCapabilityLevels(webhook: StoredWebhook, options: EvaluateOptions, budget: { left: number }): Promise<void>;
export function listCapabilityPoolAlerts(now?: number): PoolAlert[];
// src/lib/media/gateway/admission.ts
export interface Admission { release(): void; refund(units?: number): void;
  consumedUnits(): number; readonly reservation: QuotaReservation | null }
export function admit(caller: MediaCaller, capabilityId: CapabilityId, units: number,
  options?: { slot?: CapabilityKind }): Admission;
// src/components/console/media/snippets/snippet-builders.ts
export function buildSnippet(request: SnippetRequest, language: SnippetLanguage, origin: string): string;
```

#### 16.4.3 数据模型变化（**无新表**；表总数仍为 32）

```sql
-- capability_providers：与 providers 的告警三列逐列同形（DDL 与 MEDIA_ADDITIVE_COLUMNS 两处都写）
ALTER TABLE capability_providers ADD COLUMN alert_level TEXT NOT NULL DEFAULT 'ok';
ALTER TABLE capability_providers ADD COLUMN alert_notified_at INTEGER;
ALTER TABLE capability_providers ADD COLUMN alert_failures INTEGER NOT NULL DEFAULT 0;

-- request_logs：该次调用最终消耗的配额单位（成功 = 预占；可退的失败 = 0；不可退的失败 = 预占；
-- 批量 = 成功项数；TTS = ceil(字数 / 1000)；管理员免配额也计）。NULL = 旧行或非媒体行
ALTER TABLE request_logs ADD COLUMN capability_units INTEGER;
```

- **取值与约束**：`alert_level ∈ {ok, low, depleted}`（沿用 `providers` 的口径，不加 `CHECK`，与其逐列同形）；`alert_notified_at` 为毫秒时间戳；`alert_failures ≥ 0`。三列都**不进** `view.ts` 的 DTO（运营内部状态）。`capability_units` **不加索引**，只被 `SUM` 聚合。
- **升级**：旧库靠 `ADDITIVE_COLUMNS` 的 `ALTER`，二次启动不报 `duplicate column`（AC-1 / AC-42 ⑧ 的升级用例按 L-15 构造：先用 `loadSqliteModule()` 拿原始连接造旧库，再 `getDb()`）。
- **`ACCOUNT_REFERENCES`（W3-1，内存常量，不是表）**：登记每一处存着账号 id 的列及其删除处置，AC-40 ⑦ 的结构性测试以它为准——

  | 表 . 列 | 处置 |
  |---|---|
  | `user_sessions.user_id` | `cascade`（外键 `ON DELETE CASCADE`，`deleteUser` 也显式删） |
  | `api_keys.owner_user_id` | `revoked`（撤销、保留行，供日志 `JOIN`） |
  | `request_logs.user_id` | `kept_for_audit`（日志不含提示词，保留作审计） |
  | `media_assets.user_id` | `reclaimed` |
  | `media_jobs.user_id` | `reclaimed`（`'now'` 删行；`'grace'` 只取消存活任务，终态行由既有的 30 天保留期清理） |
  | `capability_quotas.scope_id`（`scope_type = 'user'`，及其名下 Key 的 `'key'` 行） | `reclaimed` |

### 16.5 顺序与裁剪

**顺序**：W3-0 →（W3-1 ∥ W3-2）→ **检查点 A**（typecheck + 全量 unit + LLM 三套）→ W3-3 → W3-4 → **检查点 B** → W3-5 → W3-6 的 a / c / e → W3-7 → **W3-6 f（走查放在所有界面改动之后，否则白看；它要覆盖接入示例面板与告警横幅）** → W3-8。

**超支时的裁剪顺序（先砍排在前面的）**：W3-5 f → W3-6 e → W3-6 b → W3-7 → W3-5 a（连带 W3-4 的 I5 里 `capability_units` 一项与 AC-45）→ W3-6 f 的第 ⑦⑧ 项（**不得低于**：对比度 CSV、键盘全路径、≥ 24 张基础截图）。
**不裁**：W3-0、W3-1、W3-2、W3-3、W3-4、W3-8，以及 W3-5 的 b / c / d / e 与 W3-6 的 a / c / d。

### 16.6 明确不做（登记，不实施）

| 项 | 为什么不在第三轮 | 重启条件 / 形状 |
|---|---|---|
| `asr` / `voice_clone`（D-1 / D-2） | 见 16.1：需要第二个凭证字段 + 上传通道 + 新任务形态，且无法本地证实；用户清单里没有 | 上线验收（16.12）全部通过、且有真实需求；接缝见 §14.2 |
| `custom-http`（D-4）、幂等键（D-5）、价格表与预算护栏（D-7）、任务回调（D-8）、签名资产直链（D-13） | 同上，且幂等键 / 价格会触及计费核心 | §14.1 原样有效 |
| 登录 / 注册 CSRF（D-40，新） | 未认证端点，已有验证码；登录 CSRF 的危害远小于已认证写操作 | 出现「被诱导登入他人账号」的实际事件，或要给 `/api/auth/login` 加 `Sec-Fetch-Site` 守卫时 |
| 媒体池的**定时探活**（D-41，新；RX-13） | LLM 面有 `runPatrolTick`，媒体面的健康只来自真实流量与手动探针 / 实测，闲置上游的失效不会主动暴露；补它要先定探针的计费与频率（付费能力的探针本身就是花钱） | 出现「Key 过期了没人知道」的实际事件，或有了不计费的探针形态时 |
| 管理员对**成员数据**的动作审计（D-34） | 要新增事件类型，五个同步点一起动 | 合规要求出现时 |
| 其余 D-36（视频关键帧交接被拒不提示、实测任务轮询只看最新 50 条、`TestMenu` 渲染函数 63 行） | 无数据 / 安全 / 计费后果 | 下一轮控制台打磨 |
| D-37（死代码清理）、D-38（`ip-guard` 三类地址）、D-39（`deleted_reason` 列） | 回归面大或要加列，且当前路径不可达 | 原重启条件 |
| 登录页 / 其余 LLM 时代页面的英文（i18n 白名单其余行） | 不属于本需求（WP-4 … WP-7） | 既有的 i18n 工作包 |

### 16.7 已登记债务的去向（对账）

| 债务 | 第三轮处置 |
|---|---|
| D-25（池主动告警） | **W3-3 实现** |
| D-26（既有 Cookie 路由缺写防线） | **W3-2 实现**，升格为 RT-3（P1） |
| D-6（账号删除后资产 / 任务成孤儿） | **W3-1 实现**，升格为 RT-2（P1） |
| D-27 / D-28 | W3-6 a / b |
| D-29 | W3-6 f（补齐走查覆盖） |
| D-30 | W3-5 c（且 D-30 的「在途 `.part` 记账」**不再需要**：写行事务内复判已保证已提交字节不超限，见 RT-6） |
| D-31 | W3-5 d（流式 TTS 总时限；D-21「不窥探首帧」仍是债务） |
| D-32 | W3-5 e |
| D-33 | W3-5 f（可裁） |
| D-35 | W3-5 b |
| D-36 | W3-6 e 收六条，其余留债 |
| D-34 / D-37 / D-38 / D-39 / D-21 / D-22 / D-24 | 维持原判（16.6） |
| D-1 … D-5 · D-7 … D-16 | 维持原判（§14.1） |

### 16.8 风险（R-26 起；R-1 … R-25 见 §11 与 §15.6）

| id | 风险 | 对策 |
|---|---|---|
| R-26 | W3-1 的认证层改动**改变了 LLM 中转的既有行为**：悬空 owner 的 Key 过去按 `basic` 档放行，现在是 401。可能有既有测试把「悬空 owner → basic」当作**经由 `authorizeClientRequest`** 的期望 | 这是**有意的安全收紧**，不是回归；开发节点逐个核对 `tests/unit/model-tier/*` 与 `tests/unit/relay*`：只调 `resolveKeyAccess` 的用例**不变**（该函数不改）；经由认证层的用例改成期望 401 并在汇报里**逐条列出被改的断言与理由**（这是 AC-19 唯一的合法例外之一）。**（v5 · RX-8）评审已读码圈出的受影响用例**：① `tests/unit/model-tier/enforcement.test.ts` 约 419–431 行（`deleteUser` 后用其 Key 打 `/messages`：现期望 403 + 一条 `tier_denied` 审计行 → 将是 401、**不写**审计行）；② `tests/unit/model-tier/boundary.test.ts` 约 376–386 行（`decide(key.key, …)` 走 Key 查找，其注释 “The key still authenticates” 描述的正是 RT-1 的缺陷 → 改期望「Key 已不可认证」）；③ `tests/unit/model-tier/models-filter.test.ts` 约 220–232 行（`GET /api/v1/models` 删账号后期望 200 + 最低档 → 401）。**不受影响（一字不改）**：`access.test.ts` 约 116–126 行与 `qa-hardening.test.ts` 约 589–612 行只调 `resolveKeyAccess(created.public)`，不经查找，也不经认证层（AC-39 ⑥）；`tests/unit/member-api/models.test.ts` 开发节点复核。这份清单是读码所得，**以跑出来的红灯为准**，多出来的也照样逐条列出 |
| R-27 | W3-2 的集中守卫可能误伤某个控制台流程或脚本（例如某处发无 `Content-Type` 的带体请求） | 运行时冒烟用**真 Cookie + 浏览器式头**走完所有控制台写路径（W3-2）；结构性测试保证没有绕过；`scripts/` 三处调用点已核对（16.4 W3-2 第 4 条）；若发现误伤，**修客户端而不是放宽守卫** |
| R-28 | W3-3 升级后的第一拍对已处于异常的媒体池一次性通知，被误读为「刷屏」 | 属预期行为并写入 README；`ALERT_MIN_GAP_MS`、重试退避与每拍 3 条的预算继续生效；已处于 `low` / `depleted` 且已被运维知悉的池，运维可先在控制台修好或关掉能力 |
| R-29 | W3-4 矩阵跑出大量真缺陷，吞掉整轮时间 | 只修**钱 / 槽 / 泄漏 / 孤儿文件**四类；其余登记 `D-42` 起（与 W3-6 f 的走查发现共用一个顺序序列，RX-12）并附用例名；矩阵是「证据」，不是要求本轮把它测出的一切都修完 |
| R-30 | W3-6 f 走查暴露大量视觉缺陷（同 R-25） | 只修 P0 / P1；对比度 CSV 里 < 3:1 的必须修，3–4.5:1 的登记 |
| R-31 | **孤儿扫描误删用户文件**：还原了较旧的 `users` 表（主备切换、从备份恢复）后，账号「不存在」只是因为快照旧，一次扫描就把其资产物理删光 | ① 扫描用 `mode: 'grace'`——只软删，沿用 `MEDIA_PURGE_GRACE_DAYS`（出厂 7 天）的可恢复窗口；② `users` 表为空时**不扫**；③ 只在 `MEDIA_JOBS=on` 的主机上跑（备机本来就是 `off`，§12 RV-15）；④ 每拍 ≤ 20 个账号并打日志，异常批量回收一眼可见。管理员**显式**删账号走 `mode: 'now'`，是明确的意图 |
| R-32 | `deleteUser` 撤销 Key 是**不可逆**的 | 这是删除账号的本义；要可逆请用「停用」（`status = 'disabled'`，Key 同样立即 401，恢复即可用）——确认框文案里指出（W3-1 第 6 条） |
| R-33 | W3-7 的示例与真实 API 漂移（有人改了端点或字段，示例还是旧的） | 示例的请求体由 Studio 自己的构造器生成（不变量可测）；路径取自一个导出常量，并有「路径存在于路由清单」的用例；集成冒烟用示例里的 curl 体打桩网关 |
| R-34 | **（v5 · RX-1）ingest 占 `generate` 槽改变了 Studio 的保存体验**：槽是按调用方的计数，若 Studio 仍并发提交保存，第 3 条起 `429`，且保存挤占出图 | W3-5 c 的 Studio 侧串行队列 + AC-44 ② 的 UI 用例；服务端槽语义不为迁就 UI 而放宽；API 调用方（脚本）收到 429 + `Retry-After` 是预期行为 |

### 16.9 第三轮验收标准

| id | 验收标准 | 验证方式 |
|---|---|---|
| AC-39 | **被删账号的 Key 立即失效（RT-1 / W3-1）**：① 删除成员后，其 `ar-` Key 对 `POST /api/v1/media/search/images` **与** `POST /api/v1/messages` 都是与未知 Key **同一个** 401（红灯用例先红后绿）；② `api_keys` 行保留且 `revoked_at` 非空，`request_logs` 与 `byKey` 的 Key 名不丢；③ **历史悬空 Key**（用裸 SQL 删掉 owner 行、Key 未撤销）经认证层同样 401；④ 删除自己 / 最后一个管理员仍被拒，且**此时 Key 未被撤销**（规则校验先于撤销）；⑤ 事务中途失败不留半截状态（注入失败：Key 撤销与用户删除同进退）——**不 mock 数据库**（项目规范第七节）：在真实库上建一个 `BEFORE DELETE ON users` 的触发器 `RAISE(ABORT, …)` 让第三步失败，断言 Key 的 `revoked_at` 仍为 `NULL`、会话与用户行都在（RX-10）；⑥ `resolveKeyAccess` 的悬空 owner 用例**一字不改仍通过** | `tests/unit/media/api/account-deletion.test.ts` + `tests/unit/model-tier/*` |
| AC-40 | **账号数据回收（RT-2 / W3-1）**：① `mode: 'now'`：单引用资产文件立即不存在；同 sha 另一账号还在引用 → 文件保留、对方仍可读；存活任务被取消后行删除；配额覆盖行（账号与其 Key）清空；他人数据**一行不动**；② `mode: 'grace'`：只软删、文件仍在、`purgeExpiredAssets` 在宽限期后才物理删；③ 小时拍的扫描找到历史孤儿并回收，**第二次运行是空操作且 `listOrphanAccountIds` 不再返回已回收的账号**（含「只剩终态任务行」的账号，RX-2）；孤儿数 > `ORPHAN_SWEEP_BATCH` 时分批、不饿死；④ `users` 表为空时扫描**什么都不做**；⑤ 单个账号失败不影响其余，`unlink` 失败保留行下一拍重试；⑥ 管理员删账号路由：回收失败**不变成 500**，响应契约不变；账号名下资产 > `INLINE_RECLAIM_ASSET_LIMIT` 时请求内只处理上限内的行、`deferred` 为余数、其余由小时拍回收（RX-6）；⑦ **结构性测试**：遍历 `sqlite_master`，每个含 `user_id` / `owner_user_id` 列的表都在 `ACCOUNT_REFERENCES` 登记了处置方式（至少涵盖 `user_sessions` · `api_keys` · `request_logs` · `media_assets` · `media_jobs`；`capability_quotas.scope_id` 单独登记），新增未登记的表即红灯 | `tests/unit/media/assets/orphans.test.ts` + `tests/unit/media/api/account-deletion.test.ts` |
| AC-41 | **全站 Cookie 写防线（RT-3 / W3-2）**：表驱动：`Sec-Fetch-Site` ∈ {缺省, same-origin, none, same-site, cross-site, 垃圾值} × 方法 ∈ {GET, POST, PATCH, DELETE} × 令牌来源 ∈ {Cookie, Bearer} × 包装器 ∈ {`withAdmin`, `withAuth`}：只有「Cookie + 非安全方法 + 非可信取值」得 401，且**状态未变**；Bearer 携带的会话令牌**不受影响**（含 PowerShell 脚本用法）；Cookie + 带体 + `Content-Type` ∈ {`text/plain`, 表单, 缺省} → 400，`application/json` 与 `application/json; charset=utf-8` 放行；**未认证者得 401 而拿不到 400 的差异**；`/api/auth/logout` 遇不可信 Cookie 写 → 401 **且会话未被吊销**；结构性测试：`admin` / `me` 下每个非 `GET` 路由都经由包装器；AC-22（媒体面）**原样通过**，两处用的是同一个函数（静态扫描：判定函数只有一份实现）；**媒体面 + `Authorization: Bearer <会话令牌>` + `same-site` 的写请求不再被守卫拦截**（RX-14，有意的、与 admin / me 一致的差异，表驱动里单列一行钉住）；既有的 UI / users-admin-ui / integration 套件一个不红 | `tests/unit/api-guard/*.test.ts` + 三套全量 + 运行时冒烟 |
| AC-42 | **媒体池告警（RT-4 / W3-3）**：① 状态机逐行覆盖 16.4 W3-3 的表（`ok → low → depleted → ok`、同级不重发、未订阅只更新等级、重试退避 1 / 5 / 15 分钟、第 3 次失败放弃并写事件、重启后失败计数的处理与 LLM 版一致）；**同一张场景表参数化地分别驱动 LLM 评估器与媒体评估器，两边的发送序列必须一致（RX-4，防两份状态机漂移）**；**单 Key 池处于 `rate_limited` 冷却 → 等级 `ok`、不通知；单 Key `invalid` / `exhausted`（冷却中或冷却已过）→ `depleted`、通知（RX-3）**；② 15 分钟抑制抖动（含 `recovered`）；③ `budget` 在 LLM 与媒体之间共用且不饿死（LLM 三个到期时媒体下一拍仍能轮到）；④ 能力被关 / 上游被关 / 池为 `empty` → 静默；⑤ 负载形状：`provider` / `pool` 不变、新增**可选** `capability`；`text` 为英文；名称里的密钥形状字符串被 `safeName` 抹掉；**泄漏扫描**：负载、事件详情、日志里无明文 Key；⑥ `GET /api/admin/stats` 的 `poolAlerts` 含媒体池（带 `capabilityId`），不配 webhook 时横幅照样出现；⑦ `POOL_ALERTS=off` 一并关闭；⑧ 三列在旧库上自动补齐、二次启动不报 `duplicate column`；⑨ `tests/unit/alerts/**` 与 `credential-pool-alert` 既有用例**一个断言都不改** | `tests/unit/alerts/capability-evaluator.test.ts` + `tests/ui/pool-alert-banner.test.tsx` + `schema.test.ts` |
| AC-43 | **计费不变量矩阵（RT-11 / W3-4）**：≥ 100 个生成用例全部满足 I1 … I6；判决表入库且每个 `n/a` 有理由；**独立性**：判决表的期望值不 `import` `classify.ts` / `admission.ts` 的任何导出（静态扫描）；跑红的用例要么修复（附 `IM-n` 与回归用例），要么登记为债务并写明**为什么不在本轮修**；整套 < 20 s | `tests/unit/media/gateway/invariants/*.test.ts` |
| AC-44 | **小硬化（RT-5 … RT-8 / W3-5 b … f）**：① `avgLatencyMs` 排除媒体行，`requests` / `errors` / 序列不变，`byModel` 与 `byCapability` 与日志一致；② ingest：满槽 → `too_many_inflight`、**额度已退回**、各路径（成功 / 失败 / 中止）槽都释放一次；**Studio（RX-1）**：对 5 条检索结果连续点「保存」→ 任一时刻在途的 `ingestMediaAsset` ≤ 1、5 条全部成功、**没有** `too_many_inflight` 提示；其中一条失败不拖住队列里后面的条目；保存进行中仍可提交一次出图（先红后绿的 UI 用例，不得靠放宽服务端上限通过）；③ 流式 TTS：假定时器推到 300 s → 流出错、日志 `stream_truncated`、槽释放；调用方信号中止同样；定时器在正常结束时被清除（无泄漏）；④ Seedream：请求的 `model` ≠ 实例配置 → 既有的 `400 invalid_request` 且**金丝雀零连接**；两个实例配不同模型时请求被路由到服务该模型的那个；不传 `model` 行为不变；⑤（若做）事件裁剪对已删上游与安静范围生效 | `tests/unit/media/**` + `logs-stats` |
| AC-45 | **用量单位（W3-5 a，可裁）**：`capability_units` 在旧库自动补齐；每个调用点写入**实际消耗**（成功 = 预占、可退的失败 = 0、不可退的失败 = 预占、批量 = 成功项数、TTS = `ceil(字数 / 1000)`、管理员免配额也计）；`byCapability.units` 与日志逐行求和一致，窗口内全是旧行 → `null` 且界面显示「—」；`CapabilityUsageCard` 两语言有单位名；日志列表 / DTO 不含该列；`request_logs` 列数 29 的所有钉死处同步 | `tests/unit/logs-stats.test.ts` + `tests/unit/media/schema.test.ts`（约 101–103 行钉着 28 列）+ `tests/ui/media/*` |
| AC-46 | **窄屏顶栏与矩阵（W3-6 a / b）**：三个顶栏按钮的文字 `span` 都引用 `HEADER_ACTION_LABEL_CLASS`、按钮保留 `aria-label` 与 `title`；360 px 截图里页面标题完整可读（走查证据）；（若做 b）768 px 下矩阵的「今日」「每人日额度」可见且无横向溢出 | `header-actions.test.tsx` + 走查截图 |
| AC-47 | **i18n 与交互（RT-9 / W3-6 c / d / e）**：`egress` 命名空间两语言键齐全、组件零汉字、无死词条；`PoolAlertBanner` 同；`i18n-coverage.test.ts` 白名单**恰好少两行**且全绿；（若做 e）六条交互修复各有一个先红后绿的 UI 用例 | `i18n-dictionary.test.ts` + `i18n-coverage.test.ts` + `tests/ui/**` |
| AC-48 | **第二次走查（W3-6 f）**：产出 W3-6 f 第 2 条的八项；**对比度 CSV** 存在且两主题 × 两页面无 < 3:1 的条目（3–4.5:1 的已登记）；键盘全路径无焦点陷阱、焦点顺序合理；`reduced-motion` 下无长动画；目视 ≥ 36 张且汇报里列明哪些看了哪些没看；P0 / P1 已修并有用例，其余已登记 `D-42` 起并附截图出处；**不得**以「无页面错误、无横向溢出」代替 | 汇报 + scratchpad 产物 |
| AC-49 | **接入示例（RT-12 / W3-7，可裁）**：三种语言 × 四个页签的**黄金字符串**用例；示例里的 JSON 体 = Studio 构造器的输出（不变量）；体内任何长于 200 字符的字符串被替换为 `<omitted N chars>`；**引号用例（RX-7）**：提示词取 `it's`、`say "hi"`、`$(echo pwned)`、反引号、`C:\temp\new`、换行、`'''`、`"""` 各一遍——curl 示例的 heredoc 正文经 `JSON.parse` 与原请求体 deep-equal，且正文里**没有**一行恰为 `JSON`；Python 示例 `r"""…"""` 之间的正文经 `JSON.parse` 与原请求体 deep-equal；Node 示例的对象字面量求值后与原请求体 deep-equal；示例中**不出现**任何形如 `ar-` 的密钥（正则扫描）；视频示例含轮询；首帧用占位 `origin`、挂载后替换；组件文件零汉字、两语言词条齐全；**往返**：把 curl 示例的请求体喂给真实适配器的 `normalize`（或打桩网关）得到合法输入 / 2xx | `tests/ui/media/snippets.test.tsx` + `snippet-builders.test.ts` + 集成冒烟 |
| AC-50 | **文档与数字（W3-8）**：16.3 的所有数字在 README、`.claude-index`、两个 README 契约测试、本文 §8.12 / 附录 C 同步；路由仍是 **100**（本轮没动它）；`request_logs` 29 列与 `capability_providers` 23 列的钉死处已同步（`grep -rn` 复核）；16.10 对账表逐条改为「已落地」；`IM-55` 起的缺陷已追加到第七节且**正文未改** | `readme-contract` 两个测试 + `grep` |
| AC-51 | **门（W3-8）**：`tsc --noEmit` 退出码 0；unit / UI / integration 全绿（数字写进汇报，**不引用本文的记录**）；`next build` 成功；运行时冒烟 ≥ 39 项全过（逐项清单见 W3-8，RX-12）；**LLM 面除 R-26 列出的故意改动外零回归**（`tests/unit/egress/**`、`egress-core/**`、LLM 三套不改断言、不变红） | 五道门 + 冒烟输出 |

### 16.10 对账表（文档先于代码的差异；第三轮落地后改为「已落地」）

| 追溯 | 正文位置 | 代码现状（本节点已核实） | 第三轮动作 | 状态 |
|---|---|---|---|---|
| RT-1 | §5.2 · §8.4 · README 账号章 | `users.ts:608` 只删会话与用户行；`api-helpers.ts:384` 对 `owner === null` 放行；`apikeys.ts:218` 只判 `revoked_at` | W3-1 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RT-2 | §5.8 · §8.8 · §8.10 | 无外键、无回收；`ACCOUNT_REFERENCES` 不存在 | W3-1 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RT-3 | §5.2（RW-1 段）· AC-22 · D-26 | 守卫只被 `authorizeMediaCaller` 调用；`withAdmin` / `withAuth` 不调用 | W3-2 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RT-4 | §5.14 · §11 · D-25 | `evaluator.ts` 只读 `providers`；`AlertWebhookEvent` 四值；横幅只含 LLM 池 | W3-3 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RT-5 | §5.13 · AC-14 | `stats.ts` 的 `AVG(latency_ms)` 含媒体行 | W3-5 b | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RT-6 | §5.4 · D-30 | `SLOT_TAKERS.search` 不占槽；ingest 经 `admit` 但无槽 | W3-5 c | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RT-7 | §5.7.C · D-31 | `pipeAudio` 无总时限、不读调用方信号 | W3-5 d | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RT-8 | §4.1 · D-32 | `ark-image.ts:98` `supports: () => true` | W3-5 e | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RT-9 | §9.4 · i18n 白名单 | `ProviderEgressDialog.tsx` 与 `PoolAlertBanner.tsx` 仍在白名单 | W3-6 c / W3-3 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RT-10 | §9.1 · D-27 / D-28 | 360 px 标题被挤；768 px 隐藏两列 | W3-6 a / b | 已落地（a：顶栏文字 span 与按钮引用两个常量并有用例；b：`CapabilityMatrix` 768 px 用例 `matrix-width.test.tsx`；360 / 768 px 的真实截图在走查产物里，见文末「七」） |
| RT-11 | §10.2 · AC-24 / 32 | 无「失败点 × 出网 × 能力」的交叉积测试 | W3-4 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RT-12 | §9.3 | Studio 无任何接入说明 | W3-7 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RX-1 | W3-5 c · AC-44 ② · R-34 | `use-result-save.ts` 允许多条保存并发（`saveStates` 逐条、无队列）；`SLOT_TAKERS.search` 不占槽 | W3-5 c 的 Studio 串行队列 + `result-save-queue.test.tsx` | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RX-2 | W3-1 · AC-40 ③ | 无 `orphans.ts`；终态任务行按 30 天保留期清理（`pruneOldJobs`） | `listOrphanAccountIds` 只数存活资产 / 存活任务 / 用户配额行 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RX-3 | W3-3 第 2 条 · AC-42 | `CapabilityPoolCounts` 已含 `serviceable` / `downCooling` / `awaitingRecheck`；LLM 的 `usable` 排除一切冷却 | 媒体池 `usable` = `serviceable − downCooling − awaitingRecheck`；单 Key 限流用例 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RX-4 | W3-3 第 1 / 4 条 · AC-42 ① | `isDue` / `retryNotDue` / `notifyLevelChange` 写死 `providers` 表名且不在搬迁清单 | 媒体版独立实现 + 独立重试时钟 + 同一张场景表驱动两个评估器的对拍用例 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RX-5 | W3-3 第 6 条 | `describeActor` 只认 `system:traffic` / `probe` / `scheduler`；`view.ts` 的 `describeEvent` 无动词表 | 改 `capability-state.ts` / `EventList.tsx` / `capability-copy.ts` + 词条；**不**改 `view.ts` | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RX-6 · RX-7 | W3-1 路由内联回收 · W3-7 规则 2b | 无内联上限；无示例构造器 | `INLINE_RECLAIM_ASSET_LIMIT` 与 `deferred`；curl / Python / Node 的引号定式与黄金用例 | 已落地（第三轮实施节点；证据见文末「七」与 §16.12） |
| RX-8 … RX-14 | R-26 · W3-1 / W3-2 / W3-4 / W3-8 的措辞、路径、编号与算式 | 见 v5 评审记录 | 文档与测试清单就地更正，无独立代码动作 | 已在本文落实 |

### 16.11 本轮新增的设计规则（附录 A 的 L-n 续编）

| id | 规则 | 钉在哪条验收 |
|---|---|---|
| L-19 | **删除一个主体，要清点「所有存着它 id 的地方」和「所有发给它的凭据」。** 没有外键的时候，清点靠纪律；纪律要变成**会红的测试**：遍历 `sqlite_master`，每个含 `user_id` / `owner_user_id` 列的表必须登记处置方式（回收 / 撤销 / 留作审计 / 级联） | AC-40 ⑦ |
| L-20 | **安全守卫放在包装器里，不放在路由里；并用结构性测试证明没有路由绕过它。** RW-1 把守卫放进了 `authorizeMediaCaller`（一个路由族的入口），于是另一个路由族（更危险的那个）漏了；对策必须和威胁用**同一个范围**核对（RW-1 的教训「对策要和威胁用同一个坐标系核对」的推论） | AC-41 |
| L-21 | **要通知人的状态机，镜像一台已经被验证过的，不另发明。** 抑制抖动、退避、预算、订阅过滤这些细节，每一条都是 LLM 版踩过的坑 | AC-42 |
| L-22 | **钱的路径要有「交叉积 + 独立预言机」的系统性证据，而不是更多的逐条用例。** 逐条用例能证明「我想到的情形对」，交叉积才能回答「我没想到的情形里有没有错」；预言机若从实现里推导，就是用实现测实现 | AC-43 |
| L-23 | **示例代码是产品的一部分，必须由产品自己的构造器生成并被测试。** 手写的示例与 API 的漂移，从第一次改字段起就开始了 | AC-49 |

### 16.12 给下游节点的硬性条件与终局交付清单

**硬性条件**（下游「代码开发」「代码 Review、修复与提交」节点必须满足，未满足即退回）：

1. **RT-1 / RT-3 先红后绿**：两条的红灯用例先于任何修复，**汇报里贴红灯输出**。本文对它们的结论来自读码，不是运行证据。
2. **LLM 面零回归，唯一的合法例外是 R-26**：认证层对悬空 owner 的 Key 改判 401。被改的断言必须**逐条列在汇报里**并写明理由；其余断言一个不许改。
3. **W3-4 的预言机必须独立**（AC-43 的静态扫描）；矩阵跑红**不得**靠改预言机迁就实现。
4. **走查必须是真浏览器、真截图、仪器化对比度**（W3-6 f），并诚实报告覆盖范围；**不得**把「没截到」写成「没问题」。
5. **不得声称真实上游已被验证。** 本轮同样只有桩，没有真实凭证；下方「未经验证」一栏原样保留、不许悄悄删。
6. **实施中发现的方案缺陷沿用既有章节追加**（`IM-55` 起，第七节），**不改正文**；16.10 对账表落地一项改一项。
7. 数字同步（16.3）以 `grep -rn` 复核，漏一处即整套红灯（R-24 的同类风险）；**路由总数本轮不变，仍是 100**。
8. 提交只用 `git add <具体路径>`；**不得入库**：`deploy/`、`.agentmesh/`、`data/`、`.next/`、`node_modules/`、`*.tsbuildinfo`、任何含密钥的文件。
9. 设计与界面沿用既有令牌（Supabase 式的紧凑、Anthropic 式的克制）：**不新增颜色**，深色主题无写死的浅色，所有交互元素有可见焦点环。
10. **（v5 · RX-1）W3-5 c 的服务端槽改动与 Studio 的串行保存队列必须同批落地**，不得只做前者：只改服务端会让 Studio 的多选保存撞 `429`。对应的 UI 用例先红后绿。
11. **（v5 · RX-3 / RX-4）媒体池告警的 `usable` 取 `serviceable − downCooling − awaitingRecheck`（冷却中的 `rate_limited` 仍算可用）**，并以「同一张场景表驱动 LLM 与媒体两个评估器」的对拍用例防状态机漂移；不得为了「与 LLM 的 `usable` 逐字一致」而改回去，也不得为了共享代码改动 LLM 评估器的既有路径。

**终局交付清单（Release readiness；W3-8 逐项填上实测结果，第三轮完成后交给产品负责人）**

| 类别 | 内容 |
|---|---|
| ✅ 有自动化证据 | 六个能力在**桩上游**上端到端（出图含部分失败、出片排队到下载到 `Range`、TTS 的 url 与流、三路检索翻页、探针七种结果、实测）；账号 / 档位 / 配额 / 并发 / SSRF / 出网 / 资产 / 任务状态机；账号生命周期（W3-1）；全站写防线（W3-2）；池告警（W3-3）；计费不变量矩阵（W3-4） |
| 🔶 仅桩验证，**须真实凭证确认**（上线验收 §10.3 的十步由人来做） | ① ARK 图片 `n > 1`（本设计恒发 `n:1`，规避）；② 视频轮询时换账号 Key 的状态码形态；③ Freesound 预览直链能否无认证下载；④ TTS 非 `mp3` / `24000` 的格式；⑤ Seedance 参考图的 300–6000 px / 0.4–2.5 阈值是 Ecliptrix 的客户端预检，ARK 官方拒绝线可能更宽（W2-8 只拒明显违规者）；⑥ 兄弟子域威胁是否真实取决于部署的域名结构（W3-2 的收紧不伤任何同源路径，所以无论如何值得做） |
| ❌ 明确不做（有重启条件，见 16.6） | `asr` · `voice_clone` · `custom-http` · 幂等键 · 价格 / 成本 / 预算 · 任务完成回调 · 签名资产直链 · 登录 CSRF（D-40）· 管理员对成员数据动作的审计 |
| 📋 已知限制（如实告知） | 单进程部署（并发闸与调度器在进程内，D-11）；**媒体池没有定时探活**——凭证健康只来自真实流量与手动探针 / 实测，闲置上游的 Key 失效要等第一次失败的调用才进入告警（D-41，RX-13）；调度器一拍内 `await` 完整下载（D-22，已有慢拍告警）；流式 TTS 不窥探首帧（D-21）；LLM 时代的页面仍是英文（i18n WP-4 … WP-7） |
| 🧭 上线前十分钟 | 部署后按 §10.3 的十步走一遍；**再加三步**：⑪ 用一把真 Key 把某个池故意弄到 `low`，确认 webhook 收到带 `capability` 字段的通知且总览出现横幅；⑫ 删除一个测试成员，确认其 Key 立刻 401、其产物从磁盘消失；⑬ 在 Studio 的某个页签点「代码示例」，把 curl 复制到终端换上自己的 Key，确认得 2xx |

---

## 附录 A · 上一轮的教训（前置成设计规则）

> 「上一轮」= 被硬回退的 `ba66c7b` / `97adf03` / `bdfd544`。下表每条都是**真实发生过**的缺陷（来自当时的设计评审与代码 Review），
> 这里写成规则并指明本轮钉在哪条验收。**本轮的评审节点请逐条核对这张表是否真的被设计覆盖。**

| id | 上一轮发生了什么 | 本文规则 | 钉在 |
|---|---|---|---|
| L-1 | `isAdmin` 写成 `!restricted`，系统级 Key 成了「管理员」，能读 / 删任何账号的资产、取消任何人的任务（P0） | `isAdmin` 只来自 owner 行 `role`；`isUnscoped` 只喂档位闸门；系统级 Key 仍受配额（§5.2 / §5.4） | AC-12、AC-6 |
| L-2 | 管理侧信封与控制台读法不一致，`/console/capabilities` 整页渲染失败；`setQuota` 每次必 400（P0） | 每种资源只有一份 DTO 映射 `view.ts`；控制台用 `dataOf` / `listOf` 归一化；**契约对拍**测试（§5.1 铁律 5） | AC-26 |
| L-3 | 五条路由各自手写拒绝码映射，「没配好」回成 403 | 一张穷举的 `mediaDenial()` 表（§5.4） | AC-5 |
| L-4 | `respondToMediaError` 漏认错误类，客户端错误回 500 | 第一个分支处理 `MediaValidationError`；每个错误类一行；表驱动用例（§5.9） | AC-5、AC-23 |
| L-5 | 视频首尾帧 / 参考图列表漏过 SSRF 守卫，`169.254.169.254` 被原样转发（P1） | 五类 URL 全部过守卫（§5.8.1；v2 补上第五类 `downloadLocation`） | AC-23 |
| L-6 | `DELETE /assets/{id}` 丢弃所有权判断恒 204，成了存在性预言机 | 先 `canDeleteAsset`，越权 404（§5.8） | AC-10、AC-12 |
| L-7 | 出网 owner 改造要改二十余处调用点 | `EgressOwner = string \| {…}`，`string` 视为 LLM（§5.12） | AC-13 |
| L-8 | `<img>` / `<video>` 不能带请求头，资产读取没有 Cookie 路径（P0） | `authorizeMediaCaller` Key 或会话 Cookie 二选一（§5.2） | AC-10、AC-22 |
| L-9 | 任务超时只在有人查询时才发生，无人查的任务永远卡住，心跳被钉在 2 s | `expireOverdueJobs` 每拍先做有界回收（§5.7.B） | AC-7 |
| L-10 | 设计里写了 `x-media-truncated` 响应头，HTTP 上做不到 | 首帧后失败只能断流，不使用该头（§5.7.C） | AC-8 |
| L-11 | 检索翻页永远停在第一页（页码从只由上游行填充的 `ctx.params` 读） | `adapterParams` 由 `searchCapability()` 注入；AC 要求翻到第 3 页（§5.7.D） | AC-15 |
| L-12 | i18n 键名带下划线被词典用例判红 | 键名正则与驼峰段约束写进设计（§5.13） | AC-17 |
| L-13 | `displayName` 硬写成中文，英文界面显示中文 | 显示名不入库，由 i18n 键解析（§5.5） | AC-17 |
| L-14 | 控制台三处「点了没反应」：`AssetsTab` 没挂到页签、凭证「测试」丢结果不刷新、关闭后不清明文 Key | 可达性断言（每个路由 / 函数都有引用）；测试后行内刷新；关闭对话框清空表单值（§9） | AC-26、AC-28 |
| L-15 | `assets` 的 `store` ↔ `repository` import 成环；「旧库升级」用例被 `getDb()` 单例打败 | `assets/paths.ts` 单独成文件；迁移用例用原始连接（§6.1 / §10.1） | AC-1 + `pages.test.ts` 的无环断言 |
| L-16 | 一次换行归一化把未入库的 `spec.md` 写成 0 字节 | 备份 / 尽早提交；批量改写前先读后写（R-17） | — |
| L-17 | 内容寻址与按行删除冲突：删一个用户的图，另一个用户当场 404（P0） | 软删 + 同 sha 活行引用计数 + 宽限期 + 按 sha 互斥（§5.8.2） | AC-9 |
| L-18 | 轮询用了全局 `fetch`，「出网单入口」只剩一半是真的 | 轮询 / 下载 / 探针 / 实测一律经出网计划（§5.1 铁律 3） | AC-13 |

---

## 附录 B · 与 Ecliptrix 的映射

| 本项目 | Ecliptrix 参照（`backend-services/basic-service/app/`） | 差异 |
|---|---|---|
| `adapters/ark-image.ts` | `services/ark_image_service.py`、`models/ark_image_models.py` | 去掉本地拼图与 storyboard / grid pack；**有意偏离**：参考实现 legacy 路径把 `count` 当 ARK 的 `n` 一次发出，本项目改为网关循环 `count` 次 `n:1` 调用（并发 ≤ 2、允许部分成功；§4.1） |
| `adapters/ark-video.ts` + `ark-video-specs.ts` | `ark_video_service.py` + `ark_video_payload.py` + `ark_video_profiles.py` + `models/ark_video_models.py` | 档位表原样搬；不搬 `artifacts` 缓存与本地图片解析（我们有资产库与 SSRF 守卫）；「提交不确定」语义升级为 `submission_unknown` |
| `adapters/volcano-tts.ts` + `volcano-tts-voices.ts` | `services/tts_service.py`、`models/tts_models.py`、`scripts/migrate_voices_to_2_0.py` | 只要 V3；NDJSON 帧解码原样搬（改成增量解码器）；音色表按 `resource_id` 代际过滤；格式固定 mp3 / 24000 |
| `adapters/unsplash.ts` | `services/image_search_service.py` | 去掉多页循环（网关单页 + cursor）；保留 `download_location` |
| `adapters/pexels.ts` | `services/video_search_service.py` | `_select_video_file` 提成纯函数；`per_page` clamp 到 80 |
| `adapters/freesound.ts` + `freesound-filters.ts` | `services/audio_search_service.py` | 保留 type → filter 常量表与 `fields` 投影；`sort` 别名映射到官方取值 |
| `presets.ts` | `services/integration_registry.py` | Python dataclass → TS 常量；`verifyLevel` / 探针一一对应；secret list → 凭证池 |
| `credentials/probe.ts` | `services/integration_probes.py` | outcome 七值枚举原样；探针 host 常量化；经出网计划发出 |
| `classify.ts` | `services/credential_errors.py` + `integration_probes.classify_status` | 合并成一个分类器；新增 `content_rejected` 与 `submission_unknown` |
| `access.ts` + `quota.ts` + `assets/**` + `jobs/**` | **Ecliptrix 没有** | 本项目独有（多账号网关才需要）；`jobs` 是 DB 行 + 单例调度器，不用进程内队列 |

## 附录 C · 环境变量（17 个，全部可缺省）

| 变量 | 默认 | 范围 / 语义 |
|---|---|---|
| `MEDIA_ASSETS_DIR` | `./data/media` | 资产根目录 |
| `MEDIA_ASSET_MAX_BYTES_MB` | `256` | 1–2048，单个产物上限 |
| `MEDIA_USER_STORAGE_MB` | `2048` | 0–1048576，每用户累计存储上限（`0` = 不限；admin 免；§5.8.4） |
| `MEDIA_ASSET_RETENTION_DAYS` | `30` | 0–3650，图片 / 视频保留期，`0` = 永久 |
| `MEDIA_AUDIO_RETENTION_DAYS` | `7` | 0–3650，音频保留期 |
| `MEDIA_PURGE_GRACE_DAYS` | `7` | 0–365，**保留期到期**的软删到物理删除的缓冲窗口；显式删除不经过它，文件无其他引用即回收（§5.8.2 规则 3，RW-3） |
| `MEDIA_JOB_RETENTION_DAYS` | `30` | 1–3650，终态任务行保留期 |
| `MEDIA_MAX_PROVIDER_ATTEMPTS` | `3` | 1–6，一次请求最多尝试几个上游实例 |
| `MEDIA_MAX_INFLIGHT_PER_CALLER` | `2` | 1–10，`ai_image` / `tts` 的并发在飞上限 |
| `MEDIA_MAX_LIVE_JOBS_PER_CALLER` | `3` | 1–20，视频活跃任务上限 |
| `MEDIA_TTS_MAX_CHARS` | `1000` | 50–10000，单次合成字数上限。默认取 `1000` 而非 `1024`：配额单位是 `ceil(字数/1000)`，1001–1024 字会无谓地按 2 个单位计（RV-30） |
| `MEDIA_JOB_POLL_INTERVAL_MS` | `2000` | 500–30000，有活跃任务时的心跳 |
| `MEDIA_VIDEO_TIMEOUT_MINUTES` | `15` | 1–120，视频任务本地期限 |
| `MEDIA_REQUEST_MAX_BYTES_MB` | `8` | 1–32，媒体 POST 体上限（含 data URI 参考图） |
| `MEDIA_ALLOW_PRIVATE_UPSTREAM` | `off` | `on` 时放开 `base_url` 与**上游返回的**产物 URL 的私网 / `http`；**客户端提交的 URL 不受影响**。仅供本地桩 |
| `MEDIA_PROBE_THROTTLE_MS` | `5000` | 0–60000，同一凭证探针最小间隔 |
| `MEDIA_JOBS` | `on` | `off` 时不启动调度器（回滚前先关；**主备部署的备机必须设为 `off`**，§12 RV-15） |

---

## 评审结论（Review Verdict · 第一轮 · v2，原样保留）

**结论：有条件通过（approved with conditions）。** 文档版本 **v2**。

**通过的依据**：v1 的架构选择成立——能力面与模型面**平行**、复用底座而不改坏、凭证池 / 出网 / 日志 / 加密全部走既有接缝，
上一轮 18 条教训（附录 A）均被设计覆盖。评审在 30 处找到问题，其中 **1 条 P0 与 14 条 P1 均已在正文修订并标注 `RV-n`，无遗留的未解决 P0 / P1**；
15 条 P2 已就地修订。体量判断为合适，**不裁剪**（R-13 的裁剪顺序保留作为超支时的预案）。

**v1 → v2 的可核对增量**（实施者与后续评审以此为口径）：

| 口径 | v1 | v2 |
|---|---|---|
| 新增路由 | 32（文首误写 33） | **32**（99 总数不变） |
| 新增库文件 | 56 | **58**（+`ownership.ts`、+`gateway/references.ts`） |
| 环境变量 | 16 | **17**（+`MEDIA_USER_STORAGE_MB`；`MEDIA_TTS_MAX_CHARS` 默认 1024 → 1000） |
| 错误码 | 27 | **28**（+`storage_quota_exceeded`）；另有 6 个任务级 `error_code` 纳入双语断言 |
| 验收标准 | 28 | **30**（+AC-29 归属与引用、+AC-30 容量与入库校验；AC-5 / 6 / 7 / 10 / 12 / 13 / 17 / 20 / 22 / 23 / 24 / 27 / 28 改写） |
| SSRF 守卫覆盖的 URL | 四类 | **五类**（+`ingest.downloadLocation`） |
| `request_logs` 列数 | 20 → 25（错） | **23 → 28**（实测） |
| 既有文件改动清单（§6.2） | — | +`egress/airports/crud.ts`（`deleteAirport` 清理能力面绑定） |

**通过所附的条件**（下游「代码开发」「代码 Review」节点必须满足，未满足即退回）：

1. **RV-1 是 P0 的回归护栏，必须作为独立用例落地**：AC-23 中「`downloadLocation` 指向金丝雀主机 → 金丝雀收到 **0 个请求、0 个 `Authorization` 头**」不得被合并进别的用例、不得被 mock 掉；Code Review 先查这一条。
2. **新增的接缝必须被测试覆盖，而不是只写在文档里**：`ownsRecord` 的唯一性（静态扫描）、`down` ↔ `degraded` 的冷却边界、认领租约（第二次认领 `changes === 0`）、完成与取消互斥、视频并发提交竞态、直连路径「发完头不发体」的超时、502 / 504 的 `submission_unknown`、`deleteAirport` 的清理——对应 AC-28 / 7 / 5 / 13 / 24 / 29。
3. **WP-8 之后先做垂直切片**（`ai_image` + `image_search` 端到端各一遍）再进入 WP-9，不许跳过（§13）。
4. **主备运维项（RV-15）需要运维侧拍板**：资产目录是 rsync（推荐）还是声明不在 RPO 内；`deploy/ha/` 当前未入库，实施者只负责 README 说明与应用侧「行在文件缺失 → 404」，不得因此改动未入库目录而不通知。
5. **`.claude-index/index.md` 的数字更正**（`request_logs` 23 列、22 表、`credentials-core/`）在 WP-14 重新生成索引时完成。
6. 实施前先备份本文（R-17）：它至今没有入库，`git status` 为 `?? docs/plans/ai-media-capabilities/`。

**评审时无法在本地证实的假设（实施阶段用桩 / 真实环境确认，结果回写本节，不要悄悄改正文）**：

- ARK 对 `n > 1` 的支持与计费口径——设计已**不依赖**它（RV-9），仅作后续优化的开关。
- ARK 任务轮询在「换另一个账号的 Key」时的状态码——RV-5 的「404 → 先换凭证、全部 404 才 `expired`」按 404 假设设计；若实测为 401 / 403，按同一行的换凭证规则处理，不需改状态机。
- Freesound `preview-hq-mp3` 直链能否**无认证**下载——参考实现取用时未带认证头，设计沿用；若实测需要认证，`audio_search` 的 `ingest` 将不可用，
  且**不得**因此让网关把凭证发往 CDN 域名（那会违反 RV-1 的「凭证只发往 `base_url` 同源」），需另行设计，不属于一期。
- 火山 TTS V3 对 `mp3` / `24000` 之外格式的支持——一期保持固定，不在本评审范围。


---

## 实施过程发现的方案缺陷（Issues Found During Implementation）

> 追加于 Iteration 1/3 的「代码开发」节点。**§1–§14 与评审结论保持原文不动**（反映的是评审后的设计）；本节只记录实施时发现的、
> 设计与代码 / 现有测试契约不一致或遗漏之处，以及对应的处置。每条都已在代码里按「处置」落地，下游 Review 以本节为对照。

### 一、设计遗漏或与现状不符（已按处置落地）

| id | 位置 | 问题 | 处置 |
|---|---|---|---|
| IM-1 | §6.2 · §8.11 | 既有契约测试 `provider-credentials/migration-v3.test.ts` 要求「每个 `ADDITIVE_COLUMNS` 条目**同时**写进 `SCHEMA_DDL` 的 `CREATE TABLE`」（新库不需要 `ALTER`）。设计只写了 `ADDITIVE_COLUMNS`，漏了基础 DDL | `request_logs` 的 `CREATE TABLE` 同步声明五个媒体列；`ADDITIVE_COLUMNS` 仍保留（旧库补列）。`tests/unit/media/schema.test.ts` 用 `DROP COLUMN` 还原出「旧库」再验证迁移 |
| IM-2 | §5.13 · §7.3 | `computeStats` 若恒带 `byCapability`，既有 `tests/ui/boundary-hardening.test.ts` 对 payload **键集**的断言（AC-19：不改既有断言）会红 | `byCapability` **仅在窗口内存在媒体行时才出现**；纯 LLM 网关的统计 payload 与以前逐字节相同 |
| IM-3 | §5.7.B 状态表 | 轮询「404 → 先换下一把凭证、全部 404 才 `expired`」与共享分类器冲突：`classifyCapabilityOutcome` 把 404 判为 `upstream_misconfigured` / `retry: none`（对创建类调用是对的：端点配错） | `ClassifyInput` 增 `pollsTask`：任务查询的 404 → `retry: credential`、不记账；`runAttempts` 增 `pollsTask` / `preferredCredentialId`（提交时的那把凭证优先，含已停用者，RV-5） |
| IM-4 | §5.9 末表 · §7.5 | 「运维类失败（`invalid_credentials` / `quota_exhausted` / `not_entitled` / `upstream_misconfigured`）对客户端措辞中性」只写在映射表里，实现时路由层与 `errors[]` 直接回传了含上游状态行与响应体摘录的 `message`（集成测试发现，AC-11 的密钥扫描抓不到——密钥已脱敏，但上游措辞外泄） | 抽出唯一的「失败 → 客户端措辞」助手（`logging.ts`），整请求错误（`_shared.ts`）与部分成功批次的 `errors[]` 共用；只有 `invalid_request` / `content_rejected` 保留脱敏摘要。有单测与集成测试各一条钉住 |
| IM-5 | §5.7.B 第 4 步 | 「提交结果未知」时 `media_jobs` 行无 `upstream_task_id`，而 `insertJob` 的列是必填语义 | 新增 `insertFailedJob`：写一条**已失败**的任务行（`submission_unknown`，无下一次轮询），响应仍是 `202`，**不退额**；日志行为 `202` + `error='submission_unknown'` |
| IM-6 | §5.7.B 调度器 | `purgeExpiredAssets` 是异步的，v1 调度器按同步调用，拒绝会变成未处理的 rejection（Node 进程直接退出） | 小时拍逐步 `await`，单步失败只 `warn`；单测覆盖（`wp8` 发现并修复） |
| IM-7 | §5.7.C | TTS 的 NDJSON 里「HTTP 200 + 失败帧」设计没有规定归类 | 一律 `invalid_provider_response`（502，**不换 Key**）：失败帧不能证明是凭证的问题，换 Key 重试一次付费合成风险大于收益。已知限制，登记 §16.10 之外的后续项：若要区分「音色未开通」需要给 `classify` 一个帧码映射表 |
| IM-8 | §6.1 | 文件清单不足以满足单文件 ≤ 1000 行 / 函数 ≤ 60 行 / 圈复杂度 ≤ 10 | 额外拆出的文件（**无新增行为**）：`view-types.ts`（线上形状，控制台镜像对拍的对象）、`gateway/{admission,candidates,fields}.ts`（准入 / 候选规划 / 字段读取，路径 A–D 共用）、`adapters/{wire,search-common,image-reference,url-rules}.ts`、`assets/{files,lock,stage,storage-quota}.ts` |
| IM-9 | §6.2 · 既有测试 | 以下既有测试的**期望**按设计被有意改动（未删任何断言）：`toolchain.test.ts`（路由 67 → 99）、`airport-api/inventory.test.ts`、`provider-credentials/rotate-key.test.ts`（`SEALED_COLUMNS` +1）、`users-admin-ui/readme-contract.test.ts`（媒体列属于 §16，不再混入 §9 的列清单）、`airports-readme-contract.test.ts`、`tier-nav` / `member-shell`（10 → 12 项）、`pages.test.ts`（console API 门面新增名字）。另 `readme-contract.test.ts` 受单文件 ≤ 1000 行与单行 ≤ 100 列的预算约束，改动已压缩到预算内 | 见各测试文件 |
| IM-10 | §9.2 · 共享 UI | 设计要求「Modal 叠在 Drawer 上」（添加凭证 / 删除确认 / 实测），而 `use-dialog-behavior` 的 Esc 与焦点陷阱按文档级监听，叠放时 Esc 会同时关闭两层、Shift+Tab 被下层陷阱劫持 | 对该共享 hook 做**增量**修复（模块级「打开的面板栈」，只有最上层响应；单层时行为逐字节不变），并有嵌套场景的 UI 测试（`tests/ui/dialog-nesting.test.ts`） |
| IM-11 | §5.8.3 | 检索桩 CDN 在 `127.0.0.1`，而 `ingest.sourceUrl` 必须命中预设的 `assetHostSuffixes`，且客户端 URL 的私网拒绝是常量，集成测试无法端到端走通 `ingest` 的成功路径 | 成功路径用单测（注入 `lookup` / `fetchImpl`）覆盖；集成测试覆盖拒绝路径与 `downloadLocation` 同源规则（RV-1）。设计本身不变——这是 §5.8.1 的刻意取舍 |
| IM-12 | §5.13 · §5.14 | 成员的 `GET /api/me/logs` 会把媒体行的 `upstream`（运营方起的上游实例名）原样回给成员；设计只规定了 Studio 不暴露上游，没覆盖共享的日志页 | 成员侧响应对 `protocol='media'` 的行把 `upstream` 置 NULL（`model` 保留：它是成员自己的选择且 Studio 本就列出）；LLM 行不变。`tests/unit/media/api/member-logs.test.ts` 钉住 |
| IM-13 | §5.9 | ① 付费 POST 的「网关层报错」不止 502 / 504：Cloudflare 系的 520 / 522 / 524 同样不能证明上游没开工；② 火山 TTS 的「HTTP 200 + 失败帧」按设计落成 `invalid_provider_response`，使 §10.3 第 4 步「换 1.0 音色得到可行动的 `not_entitled`」在网关 / 实测路径上不成立 | ① 把 520 / 522 / 524 并入 `submission_unknown`（521 / 523 = 源站明确不可达，仍可重试）；② `classifyCapabilityOutcome` 对 `volcano-tts` 的 2xx 先看首个失败帧（`findSpeechFailure`），按其措辞归到 `not_entitled`（轮换凭证、不记账）/ `invalid_credentials` / `quota_exhausted`，其余失败帧 `invalid_provider_response`。**流式模式不窥探响应体，首帧失败仍是 `invalid_provider_response`**（已知限制） |
| IM-14 | §5.8.2 · §5.8 · §5.7.B | 资产库实现时发现三处需收紧：① 物理 `unlink` 必须是「**任何状态**的行都不再引用该 sha」（含宽限期内的软删行），而不只是「无活行」——否则宽限期内的软删行会提前丢文件；② 读路径与存储记账要对**已过期但尚未 purge** 的行一致（`getLiveAsset` / `sumUserBytes` 隐藏它们）；③ `purgeExpiredAssets` 必须是**异步**的（要持有按 sha 的异步互斥） | 已按此实现并有测试；调度器与管理端 purge 路由都 `await` 它 |
| IM-15 | §9.2 ⑥ | 活动页签要列「开关 / 档位 / 配额」这类**能力级事件**（`provider_id = ''`），但管理侧只有按上游的 `GET /capability-providers/{id}/events`，§6.3 的 19 条管理路由里没有能力级事件端点 | **未实现**（加一个路由会改 99 这个被 AC-18 与 README / 索引共同钉死的总数）。事件仍写入 `capability_events`，控制台活动页只列上游级事件。登记为二期项 D-17：`GET /api/admin/capabilities/{id}/events`，或给既有路由加 `scope` 参数。**→ v3 评审（RW-4）：不接受用「99」这个数字换掉「活动页签的审计承诺」，改为第二轮必做，采用前一方案（§15 W2-4，总数 100）；D-17 关闭** |
| IM-16 | §5.8 | 进程在下载中途崩溃会留下 `<uuid>.part`，没有任何清扫；回滚清理失败时孤儿文件无行可 purge | 登记为二期项 D-18：purge 顺带清扫超过 1 小时的 `.part` |

### 二、评审时标注为「实施阶段确认」的假设：本地无法证实，状态不变

以下四条在评审结论里要求「实施阶段用桩 / 真实环境确认，结果回写」。本节点**只有桩上游**，无真实 ARK / Freesound / 火山凭证，因此**没有任何一条被证实或证伪**，全部保持原假设，转交上线后的 §10.3 手工验收：

1. ARK 对 `n > 1` 的支持与计费口径——设计不依赖（`count` 次 `n:1`），无需确认；
2. ARK 任务轮询换账号 Key 时的状态码——状态机已同时处理 404 / 401 / 403（IM-3），实测为哪一个都不需改；
3. Freesound `preview-hq-mp3` 能否无认证下载——适配器取 `previews` 直链，网关**不**向 CDN 域名发凭证（RV-1），若实测需要认证则 `audio_search` 的 `ingest` 不可用；
4. 火山 TTS 对 `mp3` / `24000` 之外格式的支持——一期固定，未触碰。

### 三、已落地的评审条件核对

| 条件 | 状态 |
|---|---|
| 1. RV-1 独立用例 | `tests/unit/media/api/ingest.test.ts`、`gateway/ingest.test.ts` 与集成套件各有一条独立的 `downloadLocation` 金丝雀用例（金丝雀收到 0 请求、0 个 `Authorization`） |
| 2. 新增接缝有测试 | `ownsRecord` 唯一性静态扫描；`down` ↔ `degraded` 冷却边界；认领租约；完成 / 取消互斥（两种先后）；视频并发提交竞态；直连「发完头不发体」超时；502 / 504 → `submission_unknown`；`deleteAirport` 清理 |
| 3. WP-8 后垂直切片 | 以 `ai_image` + `image_search` 的单测与集成用例为准，先于任务 / TTS 展开 |
| 4. 主备运维项 | 只写进 README §16.9 与应用侧「行在文件缺失 → 404」；**未改**未入库的 `deploy/ha/` |
| 5. 索引数字更正 | 由 WP-14 重新生成 `.claude-index/index.md`（32 表 / 99 路由 / `request_logs` 28 列 / 12 个导航项，移除 `credentials-core/`） |
| 6. 备份 `spec.md` | 实施前已备份到 scratchpad；本文件仍未入库（`?? docs/plans/ai-media-capabilities/`），由下一节点一并提交 |

### 四、最终评审（Review 节点）的发现与处置

> 追加于 Iteration 1/3 的「评审与提交」节点。三名只读评审员分别通读网关 / 凭证、资产 / 任务 / 路由、控制台三块，
> 每条发现都回到代码核实后才处置；**修复的每一条都有一个先红后绿的用例**（部分用「临时还原修复、确认用例变红」核过）。

**已修复**

| id | 级别 | 位置 | 问题 | 处置 |
|---|---|---|---|---|
| IM-17 | P0 | `gateway/references.ts` | `data:` 参考图的填充计数用无锚正则 `/=+$/`，对「一长串 `=` 后跟一个字符」是二次回溯：4 万字符 0.7 s、6 万 1.9 s，一个请求体就能冻住事件循环；且发生在 `admit()` 之前 | 改 `endsWith`；同时 `resolveReferenceList` 在读任何文件**之前**拒绝超过 `VIDEO_MAX_IMAGES` 的列表（原先 10 万个资产引用会并发读盘 + base64） |
| IM-18 | P1 | `gateway/admission.ts` 与三条付费路径 | 任何失败都退额：客户端发出请求后立刻断开（`aborted`）或网关层 502 / 504（`submission_unknown`）时上游可能已开工计费，却被退回额度，等于免费付费调用 | `isRefundableFailure` / `countRefundable`：`aborted`、`submission_unknown`、以及调用方信号已中止的任何阶段都不退额；批量只退「证明未开工」的那几张 |
| IM-19 | P1 | `assets/storage-quota.ts` + 三条路径 | 单账号存储上限只在**付费生成之后**入库时才判，满额账号可反复生成再失败再退额 | `assertCallerHasStorageRoom`：准入之后、上游调用之前先要 1 字节余量，拒绝时全额退（真实大小仍由入库时判定） |
| IM-20 | P1 | `gateway/attempt.ts` | 轮询只看**最后一把**凭证的失败：`[提交用 Key 被限流, 另一把 404]` 会把仍在计费的视频任务标成 `expired`，与 §5.7.B「全部凭证 404 才 expired」不符 | `tryProvider` 记下最近一次「非 404」失败；末位是 404 而之前有人答不了时，交出那个非 404 失败（任务保持 `queued` 重排） |
| IM-21 | P1 | `view.ts` | RV-24「管理视图不含提示词」被 `asset.title`（生成资产的标题 = 提示词前 200 字）绕过：管理员任务列表与资产页都带出成员的提示词 | 管理视图对 `origin='generated'` 的 `title` 置 `null`；入库资产的标题（署名行）与实测样例照常显示 |
| IM-22 | P1 | `components/ui/use-dialog-behavior.ts` | ① 抽屉与其上的弹窗在同一次提交里卸载时，React 先清理父级，各自「恢复我看到的 overflow」会把页面永久锁死；② 浏览器里一次 Esc 会先关弹窗、React 在两个文档监听器之间重渲染，抽屉随后读到自己是最上层，于是**同时被关** | ① 引用计数的页面锁 `lockPageScroll`（最后一个持有者释放才还原，重复释放只算一次）；② 每个 Esc 事件只处理一次（`WeakSet`）。`dialog-nesting.test.ts` 加 6 个用例；`credential-drawer.test.tsx` 的源码断言随实现更名 |
| IM-23 | P2 | `errors.ts` · `jobs/worker.ts` | 下载失败的客户端措辞带 CDN 主机名 / 状态 / 套接字原文，成员可从任务的 `error.message` 读到（管理员配置的代理会暴露内部主机名）；确定性失败（非视频 / 超大 / 容量满 / URL 被拒）还要重下三遍 | `AssetDownloadError.message` 恒为中性句，运维原因在 `detail` 并 `console.warn`；任务错误文案只引用**有类型**的媒体错误（文件系统错误会带服务器路径）；确定性失败一次即 `asset_download_failed` |
| IM-24 | P2 | `jobs/scheduler.ts` · `worker.ts` · `gateway/index.ts` · `providers/crud.ts` · 出网路由 · `attempt.ts` | ① 读下一拍延迟抛错会让定时器链永久断掉（`running` 仍为 true，无法再启动）；② 下载租约 10 分钟短于 15 分钟的下载期限，被动轮询会重复下载；③ 被动轮询无视 `MEDIA_JOBS=off`（备机会轮询并下载）；④ 删除上游取消任务时没清 `phase`（成员读到 `cancelled` + `generating`）；⑤ 出网路由的 404 无 `code`；⑥ 走出网节点时响应体读取不受调用信号约束（节点逐字节涓流可无限占着并发槽） | ① 读失败退回空闲拍；② 租约取 `max(10 分钟, timeout + 60 s)`；③ 门控；④ `phase = NULL`；⑤ 走 `withMediaAdmin` + `CapabilityNotFoundError`；⑥ `readBodyText` 自己盯信号并取消 reader |
| IM-25 | P2 | `tests/integration/scripts-resilience.test.ts` · 控制台 | ① README 的 curl 契约提取器只认 cmd 的 `^` 续行，第 16 章的 bash `\` 续行把 POST 读成 GET，**整套集成测试红**（一期自验只跑了媒体 + 网关两组集成文件，漏了它）；② 分页列表「加载更多」在列表重置后永远转圈；③ 查看器方向键在其上的确认框打开时仍切换图片 | ① 提取器同时认 `^` 与 `\`；② `start` 复位 `isLoadingMore`；③ 方向键只在最上层面板响应 |

**登记为二期 / 后续项（不在本次提交内实施；每条写明重启条件）**

| id | 级别 | 问题 | 为什么不在此处改 | 重启条件 / 方向 |
|---|---|---|---|---|
| D-19 | P1（设计） | 成员 `DELETE` 资产是软删：额度立即释放，文件要等 `MEDIA_PURGE_GRACE_DAYS`（默认 7）才删；「入库大文件 → 删除」循环（受搜索日额度约束）可在宽限期内占满磁盘 | 改的是 §5.8.4 / IM-14 写明的删除语义，牵动 README 契约与十余个用例 | 开放注册的多租户部署之前；做法：成员删除时在 `withShaLock` 内、该 sha 无其他引用则立即 `unlink`；或临时把 `MEDIA_PURGE_GRACE_DAYS` 调小。**→ v3 评审（RW-3）认定它推翻了 §5.8.4 的容量上限，改为第二轮必做（§15 W2-3）；关闭后本行作废** |
| D-20 | P1 | 经机场节点时，请求体已写完后节点断连（`ECONNRESET`）也会被当成「发送前失败」：共享的 `sendThroughPlan` 换节点重发，付费 POST 可能计费多次 | 改的是 LLM 与媒体共用的出网层（`dialer/request.ts` + `egress/attempts.ts`），回归面大 | 给 `EgressError` 加 `requestSent`，`sendThroughPlan` 对非幂等调用不重试此类错误，`failedCall` 归 `submission_unknown`。**→ v3 评审（RW-2）认定它推翻了 R-1 的核心不变量，改为第二轮必做（§15 W2-2）；设计细节已写进 §5.9，关闭后本行作废** |
| D-21 | P2 | TTS 流式模式不窥探首帧：对「HTTP 200 + 失败帧」的 Key 先记 `ok`，会把已标失效的 Key 重置为健康 | 与 IM-13 的已知限制同源；需要把记账挪到首帧之后 | 流式调用量大到影响就绪度判断时 |
| D-22 | P2 | 调度器一拍内 `await` 完整下载：一个大文件下载期间其他任务不被轮询、`expireOverdueJobs` 不跑 | 需要「在途下载集合」，改调度模型 | 视频并发任务 > 4 或下载 > 1 分钟成为常态时 |
| D-23 | P2 | 控制台：检索结果无序号守卫（后到的旧结果覆盖新结果）、管理端 feed 的「加载更多」无代际守卫且失败无提示、跨页签删除不传播、若干确认框未点名目标且无 `busy`、Test 菜单开弹窗后焦点未归还 | 纯交互打磨，无数据风险 | 下一轮控制台打磨 |
| D-24 | P3 | `tabpanel` 无 `id` / `aria-labelledby`；日志表「Capability」列标签是硬编码英文（该表其余部分本就是英文，属 WP-4..WP-7 的既有债务） | 同上 | 同上 |


### 五、第二轮（Iteration 2/3）实施中发现的缺陷与处置

> 追加于 Iteration 2/3 的「代码开发」节点（`IM-26` 起；**正文未改**，与正文冲突时以本节为准）。本节点只做了 `tsc`、unit、UI、integration、`next build` 与一次真实运行时冒烟，结果以下表为准，不引用评审节点的结论。
> **本节点在最终工作树上自己跑出的结果**：`tsc --noEmit` 退出码 0；unit 219 个文件 / 4630 个用例；UI 104 / 2137；integration 18 / 273（含 `scripts-*` 全组）；`next build` 成功；对生产构建（`next start`）+ 桩上游的运行时冒烟 19 / 19（能力活动流 7 项、cookie 写守卫 5 项、首帧预检、显式删除与幂等、客户侧清单）。

| id | 级别 | 位置 | 问题 | 处置 |
|---|---|---|---|---|
| IM-26 | **P1** | `api-helpers.ts` · W2-1 | **RW-1 的 `Content-Type` 规则把「请求体流存在」当成「有请求体」。** Next 给每个非 `GET` 处理器都递一条（可能为空的）流，浏览器的无体 `DELETE` 不发 `Content-Length`，于是**控制台自己的「删除我的资产」被判 400**。进程内 `new Request` 的用例全绿（它们没有这条空流），是**真实运行时冒烟**才抓到的 | `hasRequestBody` 只看头：`Content-Length > 0` 或有 `Transfer-Encoding`；进程内用例必须像真客户端一样声明长度。独立回归用例「空流 + 无长度头的 cookie 请求不当作有体」先红（临时还原旧逻辑）后绿 |
| IM-27 | P2 | W2-8 · AC-37 | AC-37 的「面积 > 36 MP → 400」**不可达**：两边都 ≤ 6000 px 时最大面积恰为 3600 万。Ecliptrix 里的面积判断是冗余的防御分支 | 不写不可达分支，文档注释里说明；边界用例钉 6000 × 6000 放行、6001 拒绝 |
| IM-28 | **P1（流程）** | 五道门 · integration | **本轮开工时 integration 门是红的，与第二轮无关**：Iteration 1 的 Review 节点改了退款口径（IM-18）与被动轮询门控（IM-24 ③）却没有重跑 integration。`media-resilience` 两条仍断言「停滞 / 502 的付费 POST 退额度」，`media-jobs` 一条在 `MEDIA_JOBS=off` 的桩世界里期待被动轮询；W2-8 又让 `media-guards` 的 1 × 1 首帧被拒 | 期望改为当前设计（未知结果的付费调用**不退额**；被动轮询只在 `MEDIA_JOBS=on` 的主机上发生，并新增「`off` 时不触发」的对照用例）；首帧用例把资产尺寸标成 640 × 480，并新增「1 × 1 首帧 400、上游 0 请求」的集成用例。**产品行为一字未改** |
| IM-29 | P2 | 测试夹具 | 既有视频首帧用例用 4 × 3 的 PNG，W2-8 之后必然被预检拒绝 | 新增 `pngOfSize(width, height, length, salt)` 夹具；三处视频帧用例改用 640 × 480 |
| IM-30 | P2 | W2-4 · 控制台 | `toQueryString` 丢弃空串，而「仅能力级」要靠发 `providerId=`（空串）表达 | `listCapabilityActivity` 接 `isCapabilityLevelOnly` 并手工追加 `providerId=`；契约用例钉死请求路径 |
| IM-31 | P3 | W2-4 | `requireCapabilityId` 已在 `[id]/route.ts` 与 `grants/route.ts` 各抄一份，新路由会是第三份 | 提到 `capabilities/_shared.ts` 唯一实现，三处共用（两处既有路由只改 import 与删除重复函数） |
| IM-32 | P2 | W2-7 ② | 「加载更多」无代际守卫在**三个** feed（活动 / 资产 / 任务）里是同一份复制代码，只修活动页会留下两份 | 抽出框架无关的 `older-pages.ts`（换列表即换代：在途旧页丢弃并 abort、失败给 Toast、防重复点击）与薄封装 `use-older-pages.ts`，三个 feed 共用；`mergeEvents` 随「单请求」改造成为死代码，已删 |
| IM-33 | P3 | W2-6 · 测试 | 额度重置时刻按机器时区渲染，直接写死「00:00」或「19:00」的断言在别的机器上会红 | 断言用 `formatResetTime` 自己算期望值；纯函数另有 `Asia/Shanghai` / `America/Los_Angeles`（含夏令时）的固定时区用例 |
| IM-34 | P2 | `quota.ts` · W2-5 走查 | 活动页签的「额度变更」事件详情写的是账号的 32 位十六进制 id（`override user:b05fd6a7…`），管理员读不出是谁——恰是 RW-4 要回答的审计问题 | 详情写账号名 / Key 名（账号或 Key 已删除时退回 id）；`labelQuotaScope` 从 `view.ts` 移到 `quota.ts` 共用。已存在的旧事件仍是 id |
| IM-35 | P2 | 控制台壳 · `Modal` · 文案 | W2-5 走查的三处视觉 / 文案缺陷：① 窄屏下**关着**的抽屉带着 `shadow-pop`，阴影滑出屏幕边缘，每个页面左侧一条灰带；② 确认框标题现在带目标名（W2-7），一个没有空格的长名字会撑破弹窗；③ 中文「任务超出了时限而超时」语义重复 | ① 阴影只在抽屉打开时加；② 标题 `break-words`；③ 改为「任务超出了时限，可以重新提交」。① 已在重建后的 360 px 截图上复核 |
| IM-36 | — | W2-2 · 评审的待确认假设 | 「`ClientRequest` 的 `finish` 在自定义 Agent 下的触发时机」 | **已用桩证实，不需要保守判据**：隧道拒绝 → `requestSent === false`；写完后客户端被断 → `true`；写完后上游沉默、空闲超时 → `true`（`tests/unit/egress/request-sent.test.ts`）。AC-32 用真的桩出网层，不 mock |
| IM-37 | — | W2-0 · AC-31 | 本节点被禁止 `git commit`，W2-0（检查点提交）无法在此完成 | 开工恢复后把工作树（`git ls-files -mo --exclude-standard` 去掉 `.agentmesh/` 与 `deploy/`，395 个文件）整体打包备份到 scratchpad：`worktree-backup-w2/tree.tar`。**这份备份是在 W2-1 / W2-2 与 W2-3 的一部分已落地之后做的**，不是第二轮开始时的快照（那一份在评审节点的 scratchpad 里）。**AC-31 未满足，仍由 Review 节点完成入库，且必须先于任何批量改写** |

**第二轮对已登记条目的关闭**：IM-15 / D-17（能力级事件端点）→ 已由 W2-4 实现；D-19（删除不回收磁盘）→ 已由 W2-3 实现；D-20（出网层重发付费 POST）→ 已由 W2-2 实现；D-23 → 收了四条（检索序号、feed 加载更多、确认框点名 + `busy`、Test 菜单焦点），其余仍是债务。

**W2-5 视觉走查的留痕**

- **怎么做的**：生产构建（`next build` + `next start`）+ 桩上游（`tests/integration/media-stub-upstream.mjs`，`enforceAuth`）+ 真 Edge（Playwright `msedge` 通道）。数据由真路由造出：六种就绪度各一（`ai_image` 就绪、`ai_video` 部分异常、`tts` 已关闭、`image_search` 无可用凭证、`video_search` 无上游、`audio_search` 凭证全部失效 → 冷却后「等待重新验证」）、含 2 把失效 Key 的凭证池、五种任务状态（排队 / 运行 / 失败 / 超时 / 成功）、图片 / 视频 / 音频三种资产、图片 4/5（琥珀）与视频 5/5（红）的额度、三种不可用态。
- **截图在哪**：`C:/Users/jdqqj/AppData/Local/Temp/claude/6d6ef79568213113/dca586de-6564-4b4e-a039-11245eb653ff/scratchpad/w25/shots/`（`base-*` 24 张 = 2 页面 × 3 宽度 × 2 主题 × 2 语言；`tab-*` 36 张；`ov-*` 13 张浮层；`after-*` 1 张修复后复核；共 74 张）。造数据与截图脚本在上一级 `w25/`。
- **诚实的覆盖范围**：74 张全部自动检查了「页面错误 = 0、横向溢出 = 0」；**逐张目视的有 18 张**（覆盖两个页面、三个宽度、两个主题、两种语言，以及总览 / 上游 / 任务 / 配额 / 资产 / 活动 / 工作室四个页签 / 新建上游 / 抽屉凭证池 / 删除确认），其余是同布局的另一组合。**没有**用仪器测对比度（目视可读）、**没有**截到载入态与错误态（数据齐全，靠 UI 单测覆盖）、**没有**在浏览器里验证键盘路径与 `prefers-reduced-motion`、抽屉的「活动」分区与「实测」对话框、资产查看器的自动化选择器失败（见 D-29）。
- **检查单结论**：对比度——浅 / 深主题的正文与徽标目视清晰；密度与对齐——紧凑不拥挤，卡片与表格对齐；空态——工作室图片空态、检索「尚未配置」提示都有下一步；中英文换行——正常，确认框长名字已修（IM-35 ②）；窄屏——总览矩阵在 360 px 折成卡片、各页签无溢出；Studio 里**没有**任何上游 / 凭证 / 出网字样；深色无写死的浅色（全页截图里侧栏下半截颜色不同是整页截图对 `100vh` 侧栏的人为现象，不是缺陷）。
- **修了的**：IM-34 / IM-35 的四处。**登记的债务**见下。

**登记为债务（走查所见，P2 以下，不在本轮抛光）**

| id | 级别 | 问题 | 出处 | 重启条件 |
|---|---|---|---|---|
| D-27 | P3 | 360 px 下顶栏标题被三个带文字的按钮挤成「C.」「能.」（页面 H1 就在下方，不影响使用；共享外壳，`header-actions` 的几何有测试钉着） | `base-*-360-*` | 下一轮外壳打磨：窄屏只留图标 |
| D-28 | P3 | 768 px 下总览矩阵隐藏「今日」与「每人日额度」两列（可在「配额」页签改），表格与卡片之间没有折中 | `base-capabilities-768-*` | 同上 |
| D-29 | P3 | 走查脚本未能自动化：抽屉「活动」分区、「实测」对话框、资产查看器，以及载入 / 错误态、键盘与 `prefers-reduced-motion` | `w25/overlays.mjs` 的选择器失败 | 下一轮接着走查；这些部件各有 UI 单测 |

### 六、第二轮「代码 Review、修复与提交」节点发现并就地修复的缺陷（`IM-38` 起；**正文未改**）

> 方法：节点自己先在**未改动的工作树**上跑了 `tsc`（0 错误）、unit（219 / 4630）、UI（104 / 2137）、integration（18 个文件，271 / 273；两条 `scripts-runtime` 用例在机器同时跑着十几个别的 Node 进程时超时，**单独重跑 2 / 2 通过**，已判定为负载抖动，不是回归），随后把工作树按四个切片（网关与任务 / 资产与适配器 / 路由与鉴权 / 控制台与词典）交给四个只读审阅者逐文件通读，每条结论由本节点**回到代码里复核**后才改：下表是复核成立并已修的；复核后不改的见本节末的债务表。每条修复都带了会在修复前失败的回归用例。
> **修复后在最终工作树上的结果**见本节末尾的「门」小节。

| id | 级别 | 位置 | 问题 | 处置 |
|---|---|---|---|---|
| IM-38 | **P1（计费）** | `egress/dialer/request.ts` · W2-2 | **RW-2 的「已发出」标记漏了一条路径**：上游回了带 `Content-Encoding: gzip` 的应答时，`assertPlainBody` 抛出的 `EgressError` 是不带位值构造的（`requestSent === false`），响应回调里的 `toEgressError(error, true)` 又**原样返回**已有的 `EgressError`。于是一个**已经被上游收下并计费**的付费 POST 被当成「发送前失败」：`sendThroughPlan` 换下一个节点重发，`failedCall` 再 `next: 'provider'` 换上游，最坏重复计费「节点数 × 上游数」次——正是 AC-32 要杜绝的事 | `toEgressError` 在调用方知道「已发出」而错误没带时，按同一条消息重建一个 `requestSent: true` 的 `EgressError`；`egress-stub.ts` 的桩应答增加可选 `headers`；新增用例「gzip 应答 → `requestSent === true` 且上游恰收到 1 个请求」 |
| IM-39 | **P1（计费）** | `gateway/admission.ts` · `generate-image.ts` · `speak.ts` | **上游已交付、入库时账户存储满额，额度被退回。** IM-19 的预检只要 1 字节余量，余量在 1 字节与图片大小之间的账户每次都能通过预检、让上游生成并计费、入库时 413、额度全退，如此可无限重复付费调用而日额度纹丝不动 | `isRefundableFailure(failure, signal, hasUpstreamDelivered)`：交付之后的 `StorageQuotaExceededError` 不退；预检阶段的同一错误仍全额退（IM-19 不变）。批量路径的逐项失败必在预检之后，所以 `countRefundable` 恒按「已交付」判；`speak` 用 `hasPassedStorageCheck` 区分。其它入库失败（类型不符 / 下载失败 / 超大）仍退额——那是平台或上游的责任，不是成员能操纵的；新增两个用例 |
| IM-40 | **P1（资源）** | `gateway/generate-image.ts` · `submit-video.ts` · `references.ts` | **站内资产参考图在 `admit()` 之前就读盘并 base64**：被拒（档位 / 额度 / 并发）的调用方不花任何额度，却能让进程读 ≤ 10 个 8 MiB 文件并各编一份 ≈ 11 MiB 的字符串；几十个并发请求即可耗尽这个与 LLM 中转共用的进程（IM-17 只挡了「数量」，没挡「顺序」） | 两条路径都改为**先 `admit()`、再解析参考图**，解析失败（400）走既有的退额分支；新增用例：档位被拒的调用方带一个根本不存在的参考图，得到 `tier_denied` 而不是 400（参考图未被触碰） |
| IM-41 | **P1** | `assets/store.ts` | **产物下载的连接级失败是裸 `TypeError`**：拒绝连接 / 重置 / TLS / DNS / 响应头超时，在 `storeAssetFromRemote` 里只有「响应体中途」被包成 `AssetDownloadError`，其余原样抛出，客户端得到 `500 internal_error`（批量里是 `errors[{code:'internal_error'}]`）。CDN 抖一下就是 500 | 新增 `fetchArtifact`：对 `MediaError` / `EgressError` / 调用方中止原样放行，其余包成 `AssetDownloadError`（502、中性措辞，运维原因在 `detail`）；新增用例 |
| IM-42 | **P1** | `api/me/usage` · `lib/stats.ts` | **只用控制台（cookie）的成员，「用量」页永远是零**：`/api/me/usage` 只按 `api_key_id IN (我的 Key)` 圈定，而 Studio 的调用 `api_key_id` 为空、只有 `user_id`；`/api/me/logs` 在一期已扩成 `OR user_id = 我`，两处口径不一致，总览里的 `CapabilityUsageCard` 对「主要用法」是空白 | `ComputeStatsOptions.ownerUserId`：总量 / 序列 / 按模型 / 按能力用 `buildOwnerScopeFilter`；`byKey` 仍只按 Key（会话调用没有 Key 可列）；路由传 `context.user.id`；新增用例（成员只含自己的行、不含别人的） |
| IM-43 | **P1** | `api/admin/capability-quotas` · `ScopePicker` | **给「属于某账号的 Key」设额度覆盖会存成功、列出来、却永远不生效**：`quotaScopeOf` 把此类 Key 的调用记到 `user:<ownerId>` 名下，`('key', id)` 这一行没人查。管理员给成员的 Key 设 0 以为封住了，其实没有 | `assertScopeExists` 对 `ownerUserId !== null` 的 Key 回 400（指路：「在账号上设限」）；选择器只列系统级 Key；新增用例 |
| IM-44 | **P1** | `ui/use-dialog-behavior.ts` | **「新建上游后自动弹出添加凭证」时，弹窗被压在自己的抽屉下面**：React 先跑子级的 effect，一开始就开着的弹窗先入栈、抽屉后入栈，抽屉成了「最上层」——Esc 会把抽屉连弹窗一起关，Tab 被困在抽屉里，抽屉的聚焦 effect 还会把焦点从密钥输入框抢走，而这是**首次接入的主路径** | 面板在**渲染期**领一个开启序号（`nextDialogOrder`），入栈按序号插入而非按 effect 顺序；非最上层的面板不抢焦点；新增用例（子先入栈、父后入栈，子仍在上）与布线断言 |
| IM-45 | **P1** | `capabilities/use-older-pages.ts` | ① **任务页每 8 秒自动刷新，每次都换出一个新的首页对象，而「加载更多」尾部以该对象为重置键**：管理员翻出第 26–50 条后 8 秒内被清空、滚动位置跳回；② 切换筛选 / 能力 / 上游后，查询在新页到达前仍显示旧首页，「加载更多」会拿**旧首页的游标 + 新筛选**去请求 | 重置键改为首页的 `nextCursor`（前面有新行才不再接得上，才重置），外加 `isFirstPageStale`：新范围的首页到达之前尾部为空、不可加载；新增布线断言 |
| IM-46 | **P1（视觉）** | `capabilities/TestMenu.tsx` | 测试菜单面板 `absolute right-0 w-60`，而触发钮是卡片动作行**最左边**的第一个按钮：面板向左伸出卡片约 130 px，360 px 屏上左侧被裁掉、标签读不全 | 改 `left-0`；用例钉住 |
| IM-47 | P2（可达性） | `capabilities/CredentialFormFields.tsx` · `ProviderFormSections.tsx` | **十个输入 / 下拉是 `<Field>` 的直接子元素**，而 `Field` 只通过渲染函数把 `id` / `aria-describedby` 交给控件：`<label for>` 指向一个不存在的 id，控件没有可访问名称，提示与错误也没挂上（含「密钥」「模型」等关键字段）；仓库里其余用法都是渲染函数 | 不逐个改十处：`Field` 把「单个控件组件」直接子元素克隆上 `id` / `aria-describedby`（作者已设的不覆盖；纯 DOM 元素是布局包装，不动）；全仓只有这十处用该形式；新增 4 个用例 |
| IM-48 | P2 | `assets/purge.ts` | **先删行、后 `unlink`**：`unlink` 失败（Windows 上文件被占用的 `EPERM` / `EBUSY`，或权限）抛出后，行已物理删除、`listPurgeableShas` 再也找不到这个 sha，**文件永久泄漏**；而 `files.ts` 的注释还写着「purge 会重试」。显式删除（W2-3）的 `unlink` 失败正是靠这个重试兜底 | 改为**先 `unlink`、成功才删行**；失败只 `console.warn` 并保留行，下一轮重试，且不影响其它 sha；新增用例（目录占着文件位 → 行保留；修复后重跑 → 回收） |
| IM-49 | P2 | `egress/binding.ts`（LLM 与媒体共用） | `PUT …/egress` 的请求体直接强转：`{"mode":"bogus"}` 撞 `CHECK` 约束回 500，`{"airportIds":5}` 抛 `TypeError` 回 500 | `putProviderEgress` 校验 `mode` 与 `airportIds` 的类型，错了抛 `AirportValidationError`（400）；新增三个用例 |
| IM-50 | P2 | `api-helpers.ts` · `authorizeMediaCaller` | Key 校验过程中的内部错误（库暂时不可用）被一并吞成 401，持有**有效** Key 的客户端会丢掉它 | 内部错误（5xx）原样走 `internal_error` 500，只有「Key 不对」才是统一的 401；新增用例（真的把 `api_keys` 表删掉） |
| IM-51 | P2 | `api/me/logs` | 成员自己的媒体日志行里 `error` 是运维口径的原词（`quota_exhausted`、`invalid_credentials` …），一眼就能读出「运营方的钱包空了」；规格 §5.9 / IM-4 要求这类对客户端一律是中性的 `capability_unavailable` | `maskMediaOperatorFields` 把这四个词在成员视图里换成 `capability_unavailable`；成员能处置的（`rate_limited` 等）照旧；管理视图不变；新增用例 |
| IM-52 | P2 | `gateway/index.ts` · `assetOfJob` | 只判 `deleted_at`，不判 `expires_at`：保留期已过、尚未被每小时的 purge 清掉的资产，任务详情仍给出 `asset.url`，点开是 404 | 改用 `getLiveAsset`（已含「未删除且未过期」）；用例用假时钟钉住边界 |
| IM-53 | P2 | `gateway/attempt.ts` | ① `openSecretOrFail` 的裸 `catch {}` 把**任何**异常（含数据库错误、缺主密钥）记成「该凭证坏了」并起冷却；② 布尔命名不合项目规范（`mayHaveBeenBilled`、`ProviderStep.stop`，以及 `generate-image.ts` / `speak.ts` 里的 `logged` / `finished` / `handedOff`） | ① 只接 `EncryptionError` 与 `CapabilityNotFoundError`，并 `console.warn` 原因，其它原样抛；② 改为 `canHaveBeenBilled` / `shouldStop` / `isLogged` / `isFinished` / `isHandedOff` |
| IM-54 | P2 | `gateway/speak.ts` · `media/use-search-tab.ts` · `media/JobCard.tsx` | ① 流式 TTS 不落盘，却照样做存储余量预检（存储满额的成员连流式都被 413）；② 检索「切到别的类别再切回」时，在途请求的答案会带着已被重置的筛选落进来；③ 取消任务的确认框标题用成员从没见过的 8 位 id，W2-7 ③ 要的是「名称」 | ① 只对 `response: 'url'` 预检；② `changeKind` 先 `cancelPending()`；③ 标题改为「取消视频任务「提示词前 40 字」？」（无提示词时退回短 id）；中英词条与用例同步 |

**本节点复核后判定「不在此处改」的条目，登记为债务**（来源标注为审阅者的编号；均已回到代码确认存在，但不是数据 / 安全 / 计费缺陷，或改动面超出本次提交）

| id | 级别 | 问题 | 为什么不在此处改 | 重启条件 / 方向 |
|---|---|---|---|---|
| D-30 | P2 | `ingest` 属 `search` 类，不占并发槽，而它最多流式下载 256 MiB 到 `.part`；并发的多个 ingest 各自拿「开始时的已用字节」判额，互相看不见 | 要改 `access.ts` 的并发分类与 `.part` 的在途记账；当前受日检索额度（出厂 200 次 / 日）与每文件上限约束 | 开放注册的多租户部署之前：`ingestAsset` 占并发槽，并把在途 `.part` 字节计入账户上限 |
| D-31 | P2 | 流式 TTS 经出网节点时没有硬期限：拨号器在响应头到达后撤掉了中止监听，流模式又不走 `readBodyText`，节点每隔 `timeout_ms - 1` 涓流一个字节可以无限占着调用方的并发槽 | 非默认路径（Studio 用 `url` 模式）；IM-24 ⑥ 修的是缓冲读 | `pipeAudio` 监听调用信号并取消 reader；与 D-21 一并做 |
| D-32 | P2 | `ark-image` 的 `supports: () => true`，成员可传任意合法模型名，按运营方在 ARK 上激活的其它模型计费；视频适配器则限定在实例的规格表内 | 参考实现里图片模型本就是自由的；要限定得先定产品口径（`limits.models` 只公布默认模型） | 产品决定「只允许默认模型」之后，一行 `supports` |
| D-33 | P2 | 事件裁剪只在「全局每 200 次写入」恰好落到的那个（上游，能力）范围里触发；已删上游的事件（`GET /capabilities/{id}/events` 特意保留）和安静范围基本不会被裁，30 天 / 5000 行的上限并不严格 | 要在调度器每小时一拍里加「全范围按龄 `DELETE`」，并决定对已删上游事件的保留期 | 事件表体积成为问题时 |
| D-34 | P3 | 管理员对**成员数据**的动作（取消成员任务、删除资产、purge）没有审计行；`CAPABILITY_EVENT_KINDS` 没有对应类型 | 需要新增事件类型（动词表与控制台文案一并加） | 合规要求出现时 |
| D-35 | P3 | `computeStats` 的总量 / 延迟 / 序列把媒体行也算了进去，而 `byModel` 排除了它们：生成图片动辄数秒到数十秒，管理总览的「中转延迟」会随 Studio 的使用而波动 | 要先定总览的口径（是「中转」还是「全部网关调用」） | 总览加媒体面板时一并定 |
| D-36 | P2 | 控制台零散项：资料库每次检索 / 保存都重启列表并可能让查看器错位；删除不跨列表传播（任务卡与「我的资产」互不知情）；`saveStates` 以裸供应商 id 为键且删除后不复位；视频页首次挂载时关键帧交接被拒绝不弹提示；清理确认键在 dry-run 载入 / 失败时可点却无动作；实测任务轮询只看最新 50 条；实测对话框的「计费已确认」勾选在运行结束后仍有效；`ProviderEgressDialog` 整体只有英文（既有组件，嵌在双语抽屉里）；活动页签默认能力是 `CAPABILITY_IDS[0]` 而非「第一个需要处理的」；`TestMenu` 的渲染函数 63 行 | 都是交互打磨，无数据 / 安全 / 计费后果；其中两三项要先改共享状态的形状 | 下一轮控制台打磨 |
| D-37 | P3 | 死代码：`ClassifyInput.hasOtherNodes` 与 `retry: 'node'` 生产里从不触发（只有 `classify.test.ts` 在用）；`TTS_PROBE_TEXT`、`probeVoiceFor`、`countLiveRowsForSha`、`kindOfMime`、`previewProviderDeletion` 仅测试引用 | 删除要连带改十余个测试期望，不属于「收口」 | 下一轮清理 |
| D-38 | P3 | 共享的 `alerts/ip-guard.ts` 对 `fec0::/10`、6to4 `2002::/16`、SIIT `::ffff:0:a.b.c.d` 放行 | 当前调用路径上不可达（ingest 要求 CDN 后缀主机、客户端参考 URL 由 ARK 自己拉取）；共享模块，回归面大 | 出现由服务端拉取任意客户端 URL 的新路径时 |
| D-39 | P3 | 「任何状态的行都引用同一 sha」的规则（§5.8.2）使得：同一份字节先被显式删除一次（行仍在、待 purge），再入库后删除，第二次删除不会立刻 `unlink`，要等两行都过宽限期；磁盘上始终只有这一份文件，**不会无界增长** | 要区分「显式删除的软删行」与「到期软删行」，需要新增列 | 若要把「立即回收」做到逐字，需新增 `deleted_reason` 列 |

**门（修复后，最终工作树，本节点自己跑出的结果）**：`tsc --noEmit` 退出码 0；unit 219 个文件 / 4646 个用例；UI 104 / 2149；integration 18 / 273（含 `scripts-*` 全组，约 11 分钟）；`next build` 成功；对生产构建（`next start`）+ 桩上游的运行时冒烟 24 / 24（沿用一期的 18 项，加上 cookie 写守卫 3 项、能力活动流 2 项、出网绑定 400、成员用量）。

**提交**：按 §15.3 W2-0 拆为 3 个 `feat:` 提交，每个都逐路径 `git add`（未使用 `-A` / `.`）：① 库与数据层（`src/lib/**`、`src/instrumentation.ts`、`scripts/rotate-encryption-key.mjs`、`tests/unit/**`）；② 路由（`src/app/api/**`）；③ 控制台、词典、文档与其余测试。`deploy/`、`.agentmesh/`、`data/`、`.next/`、`*.tsbuildinfo` 均未入库（`.claude-index/` 与 `CLAUDE.md` 本就在 `.gitignore` 里）。

### 七、第三轮（Iteration 3/3）实施中发现的缺陷与处置（`IM-55` 起；**正文未改**）

> 由第三轮的「代码开发」与「代码 Review」节点追加，格式同「五」「六」（id / 级别 / 位置 / 问题 / 处置；每条修复附一个**修复前会失败**的回归用例）。**设计节点没有在此写任何条目**：设计阶段发现的缺陷在 §16.2 的 `RT-n`。债务从 `D-40` 起编号；§16.10 的对账表落地一项改一项。

| id | 级别 | 位置 | 问题 | 处置 |
|---|---|---|---|---|
| IM-55 | P3 | `api-helpers.ts` · RX-14 · AC-41 | **RX-14 描述的「可观察差异」不存在。** 设计称媒体面的守卫此前不看令牌来源、`Authorization: Bearer <会话令牌>` 也被拦，改后不再被拦。读码核实：`extractClientApiKey` 把**任何** `Authorization: Bearer …` 都当作 `ar-` Key 读取，所以媒体面**从来不接受** Bearer 会话令牌（总是 `401 authentication_error`，与 `Sec-Fetch-Site` 无关）；守卫只会碰到 Cookie 携带的会话。 | 正文未改；`tests/unit/api-guard/cookie-write.test.ts` 钉住真实行为（三种站点头 × Bearer 会话令牌 → 均 401，当作未知 Key）；README 不声称该差异。AC-41「媒体面 + Bearer 会话令牌 + `same-site` 不再被拦」按此理解：不被拦 = 它本来就不在这条路径上。 |
| IM-56 | P2 | `src/lib/alerts/webhook-config.ts` `saveWebhook`（不在 §16.4.1 文件表） | 保存 / 清除 Webhook 时只把 `providers.alert_failures` 清零；媒体行连续 3 次投递失败后「放弃」，管理员修好 Webhook 之后该行仍卡在放弃态，直到池等级再次变化。同型缺陷：新增的状态表没有同步到既有的「重置点」。 | 同一处加上 `capability_providers.alert_failures` 的重置，并有一条先红后绿的用例。 |
| IM-57 | P3 | §16.4.1 文件表 | 表里写 `WebhookPayload` 在 `types.ts`、控制台 `PoolAlert` 在 `components/console/types.ts`；实际 `WebhookPayload` 定义在 `alerts/webhook-delivery.ts`，控制台的 `PoolAlert` 定义在 `components/console/credential-types.ts`（经 `types.ts` 再导出）。 | 改动落在实际定义处；`src/lib/types.ts` 只加 `PoolAlert.capabilityId?`。 |
| IM-58 | P3 | `src/lib/alerts/common.ts` | 除表里的四个助手与四个常量外，还把纯类型 / 纯函数 `AlertLevel`、`toAlertLevel`、`eventFor`、`levelText`、`EvaluateOptions` 搬了出来，免得告警文案在两个评估器里各有一份。 | LLM 行为不变：`tests/unit/alerts/evaluator.test.ts` 与 `tests/ui/credential-pool-alert.test.tsx` 零改动、全绿。 |
| IM-59 | P3 | `src/components/ui/Modal.tsx`（不在文件表）· W3-6 e ④ | 「清理确认键在 dry-run 载入 / 失败时可点却无动作」需要让确认键可被调用方禁用，而共享的 `ConfirmDialog` 没有这个入口。 | `ConfirmDialog` 增**可选**的 `isConfirmDisabled`（缺省 `false`，其余调用方不变）；`tests/ui/credential-pool-alert.test.tsx` 对 `Modal.tsx` 源码文本的钉子由 `disabled={!matches}` 改为 `disabled={!matches \|\| isConfirmDisabled}`（意图不变：「键入口令前确认键禁用」）。 |
| IM-60 | P3 | W3-6 e 的「先红后绿的 UI 用例」 | UI 套件是 node 环境 + `renderToStaticMarkup`，不能点击，也没有 DOM。六条交互修复不可能写成「点击后断言」。 | 每条都把**决定**抽成纯函数 / reducer，并用它钉住：④⑤⑥ 在 `tests/ui/capabilities/console-polish.test.ts`（`canConfirmPurge`、`reduceLiveTestForm`、`firstCapabilityNeedingAttention`）；①② 在 `tests/ui/media/library-refresh.test.ts`（`merge-refresh.ts`：刷新合并而不丢已加载页、查看器按 id 而非下标）与 `asset-deletion.test.tsx`（`asset-events.tsx`：删除跨任务卡与「我的资产」传播）；③ 在 `result-save-keys.test.tsx`（`save-states.ts`：按 能力 + 上游 + 结果 复合键、删除后复位）。 |
| IM-61 | P2 | `components/console/media/save-states.ts` ↔ `SearchResultGrid.tsx` | W3-6 e ③ 新增的 `save-states.ts` 为拿到 `SaveState` 类型 `import` 了 `SearchResultGrid.tsx`，而后者又 `import` 它——**类型环**。被 `tests/ui/pages.test.ts` 的「整个源码图无环」用例抓到（门，而不是评审）。 | `SaveState` 的定义移到 `save-states.ts`，`SearchResultGrid.tsx` 再导出同名类型，既有的四处 `import` 一字不改；该用例转绿。 |
| IM-62 | P3 | `tests/unit/egress/dispatch.test.ts` | 在机器同时跑着多个 vitest 进程 / 浏览器时，「node 路径拨自己的连接」一例曾超时一次（15 s）；**单独重跑 3 / 3 通过**（约 1.7 s），共享出网层源码与该目录测试本轮零改动。 | 判为负载抖动，不改超时、不放宽断言；最终门在机器空闲时全量复跑。 |
| IM-63 | P3 | W3-8 · 运行时冒烟 | 第二轮的「24 项冒烟」清单没有留存（只存在于当时的临时脚本里），无法「沿用」。另外 `ingest` 的 `sourceUrl` 属**客户端提交的 URL**，`MEDIA_ALLOW_PRIVATE_UPSTREAM` 从不放开它，所以桩上游（回环地址）上无法在运行时走通 `ingest` 的成功路径。 | 本轮重建冒烟脚本（逐项计数 **49**，≥ 39）：基线 25 项（#1–#25：访客 / 外壳、管理员登录、六个上游与 Key、成员与自建 Key、能力清单、出图、Cookie 读资产、Range、视频任务轮询到完成、语音、检索、ingest 拒绝回环、活动流、资产删除及其幂等）+ 四个页签的 curl 体打真实网关 2xx（#26–#29）+ R-27 的四条真实写路径（#30–#33 `same-site` 重放 401 且状态不变；#34–#37 同源 2xx）+ `text/plain` 400、Bearer 不受守卫、登出两例（#38–#41）+ 删号 5 项（#42–#46：含 Key 打媒体面 401、打 LLM 中转 401、文件 / 行核对）+ Webhook 配置、本地接收端收到带 `capability` 的真实投递、总览 `poolAlerts`（#47–#49）。`ingest` 在运行时改为断言「回环 `sourceUrl` 被 SSRF 守卫拒绝（400 `invalid_request`）」；成功路径仍由 `tests/integration/media-*.integration.test.ts`（主机别名）覆盖。 |


**第三轮的红灯证据（硬性条件 1：先红后绿，不是读码结论）**

- **RT-1（删账号后 `ar-` Key 仍可用）在运行实例上复现**：`tests/unit/media/api/account-deletion.test.ts` 在未改源码时 6 例中 **4 例红**——删除成员后其 Key 打 `POST /api/v1/media/search/images` 得 `expected 200 to be 401`；`api_keys.revoked_at` 仍为 `NULL`（`expected null not to be null`）；用裸 SQL 删掉 owner 行后同样 `200`；在 `users` 上建 `BEFORE DELETE` 触发器 `RAISE(ABORT)` 后，旧实现**先删光会话再失败**（`expected 0 to be greater than 0`，没有事务）。修复后 9 例全绿。
- **RT-3（跨站写防线只装在媒体客户侧）在运行实例上复现**：`tests/unit/api-guard/cookie-write.test.ts` 未改源码时 **28 例红、145 例绿**（绿的恰是「应放行」的那一半：同源、`Sec-Fetch-Site` 缺省、Bearer）。红的包括：`DELETE /api/admin/users/{id}` 带 `Sec-Fetch-Site: same-site` 得 `200`（账号真的被删）、`text/plain` 带体的 `POST /api/admin/keys` 得 `200`（Key 被创建）、`same-site` 的登出得 `200`（会话被吊销）。修复后 177 例全绿。

**R-26 逐条清单（硬性条件 2：LLM 面唯一的合法例外）**——跑出来的红灯恰好是 RX-8 读码圈出的三处，没有多也没有少：

| 测试 | 原期望 | 新期望 | 理由 |
|---|---|---|---|
| `model-tier/enforcement.test.ts`「fails closed to the lowest tier when the owning account was deleted」 | `403` + 一行 `tier_denied` 审计 | 改名为「refuses the key of a deleted account like an unknown key」：`401`、上游零调用、**无**审计行；另增「owner 行消失但 Key 未撤销」一例（裸 SQL）同样 `401` | 删号即撤销其 Key；认证层对悬空 owner 的 Key 与未知 Key 同一个 401（RT-1） |
| `model-tier/boundary.test.ts`「fails closed when the owning account disappeared…」 | `deleteUser` 后 `decide()` 仍得 `basic` 受限访问 | 拆成两例：`deleteUser` 后 `decide()` 得 `null`（Key 已不可认证）；**原断言原样保留**给「裸 SQL 删 owner、Key 未撤销」这一历史状态（`resolveKeyAccess` 的纵深防御仍在） | 注释 “The key still authenticates” 描述的正是 RT-1 的缺陷 |
| `model-tier/models-filter.test.ts`「treats a key whose owner was deleted as the lowest tier」 | `GET /api/v1/models` `200` + 最低档列表 | 改名为「refuses the key of a deleted account with the plain 401」：`401` | 同上 |

`access.test.ts` 与 `qa-hardening.test.ts` 的 `resolveKeyAccess` 悬空 owner 用例**一字未改**、仍绿（AC-39 ⑥）；`member-api/models.test.ts` 复核：不受影响。其余 LLM 面断言（`tests/unit/egress/**`、`egress-core/**`、`tests/unit/alerts/evaluator.test.ts`、`credential-pool-alert.test.tsx`）零改动。

**W3-4 计费不变量矩阵的结果**：判决表 × 失败点 × 出网 × 能力共 **251 个生成用例**（image 76 · speech 75 · search 47 · video 31 · ingest 22）加 17 条判决表自身的结构 / 独立性用例与 15 条管理员免配额用量用例，整套约 6 s，**首次运行即全绿，没有发现新的计费 / 槽 / 泄漏 / 孤儿文件缺陷**。这个结论的分量要如实说：它证明「`attempt` / `admission` / 日志在这个交叉积上与手写判决表一致」，不证明真实上游的行为（那仍只有桩）。判决表不 `import` `classify.ts` / `admission.ts`（静态扫描用例钉着）。

**评审结论里「无法在本地证实的假设」的回写**

- **RT-1 / RT-3**：已在运行实例（`next start` 生产构建 + 真 Cookie + 浏览器式头）上复现并验证修复，见上与冒烟 #30–#45。**「兄弟子域威胁是否真实」仍取决于部署的域名结构**：本轮只证明了「同源路径零影响、`same-site` 被拒」，没有一个真实的兄弟子域去攻击它。
- **RX-3**：单 Key 池的限流噪声判断仍只基于代码语义，没有用真实上游复现；用例钉住了两侧（`rate_limited` 不通知；`invalid` / `exhausted` 通知）。若上线后单 Key 池在真实限流下仍频繁 `depleted`，回写这里并重估。
- **RX-6**：`INLINE_RECLAIM_ASSET_LIMIT = 500` 仍是经验值，没有度量 `deleteAssetNow` 的单条耗时（本地盘上桩数据的耗时不能代表网络盘）。
- **六个上游契约**仍只在桩上验证过（见 §16.12「🔶」一栏，原样保留）。

**债务登记（本轮新增）**：`D-40` 登录 / 注册 CSRF、`D-41` 媒体池定时探活（均已在 §16.6 占用）；走查与矩阵共用的顺序序列自 `D-42` 起，见下一小节。


**门（第三轮「代码开发」节点在最终工作树上自己跑出的结果；不引用任何文档里的旧记录）**

| 门 | 开工基线（未改动的 HEAD `87ea7a3`） | 最终工作树 |
|---|---|---|
| `tsc --noEmit` | 退出码 0（8 s，增量缓存） | 退出码 **0** |
| unit（`npm test`） | 219 个文件 / 4646 个用例，52 s | **238 个文件 / 5293 个用例**全绿，约 46 s |
| UI（`tests/ui/vitest.config.ts`，含 `users-admin-ui`） | 104 / 2149，26 s | **116 个文件 / 2373 个用例**全绿 |
| integration（`tests/integration/vitest.config.ts`，含 `scripts-*` 全组） | 18 / 273，676 s | **18 / 273**全绿，569 s |
| `next build`（`rm -rf .next` 后、`NODE_ENV` 未设） | — | 成功（`Compiled successfully`） |
| 运行时冒烟（`next start` 生产构建 + 桩上游） | — | **49 / 49**（要求 ≥ 39；构成见 IM-63） |

用例数的增量（+647 unit、+224 UI）里，本节点自己写的是 `account-deletion` · `orphans` · `cookie-write` · `route-guards` · `console-polish`，其余来自四个并行工程师的切片（告警、矩阵、用量 / 加固、接入示例）与走查修复。已知抖动一次：`egress/dispatch.test.ts` 在机器同时跑浏览器与多个 vitest 时超时，单独重跑 3 / 3 通过（IM-62）。

**W3-6 f 走查的留痕（真浏览器：`playwright-core` + Edge；生产构建 + 桩上游 + 造好每一种状态的数据）**

- 产物（scratchpad，会话结束后可能被清理）：`…/scratchpad/shots/`（86 张 PNG：基础态、键盘路径逐步、载入态 / 错误态、抽屉「活动」「出网」「空池」、实测对话框、资产查看器、告警横幅、窄屏）；`…/scratchpad/walk/{try.csv,try-light.csv,try360.csv}`（仪器化对比度，每份约 6 100 – 6 700 行：页面 × 主题 × 语言 × 元素类型 × 选择器 × 前景 / 背景 / 比值 / 字号 / 判定）；`kb-admin-dark-en.json`（35 条）与 `kb-studio-dark-en.json`（22 条）键盘全路径记录（二者最后一条 `errors` 均为 `[]`）；`focus-ring-dark+light.json`（40 个场景，焦点环缺失 0）；`reduced-motion.json`（50 个场景，> 0.01 ms 的过渡 / 动画 **0** 个）；`problems.jsonl`（脚本自身的失败记录，如词条键写错，不是产品缺陷）。
- 走查发现并**已修**的缺陷：① `TierBadges` 里「已关闭的档位」徽标用 `opacity-60` 压暗，11 px 文字对比度只有 2.7:1（深色）/ 2.32:1（浅色）→ 改为删除线（`line-through`），不再靠透明度表达状态；② 嵌套对话框 / 抽屉的行为（`Modal.tsx`、`use-dialog-behavior.ts`，用例 `tests/ui/dialog-nesting.test.ts`、`readiness-and-matrix.test.tsx`）。对应的 UI 套件在最终工作树上全绿。
- **仍未解决、如实登记**：
  - `D-42`（P2，设计系统级）：表单控件边框（`input` / `select` / `textarea`）与开关（`switch`）关闭态轨道用的是 `--border-strong`（深色 `#3a3a3a` on `#171717` = **1.58 : 1**；浅色 `#d4d4d4` on `#f8f8f8` = **1.40 : 1**），低于 WCAG 1.4.11 对界面部件的 3 : 1。对比度 CSV 里 `< 3` 的行，除下面的徽标与测量伪影外，**全部**是这一类（`ui-field-edge` + `ui-toggle`：深色 161、浅色 116、360 px 宽 162 行；三份 CSV 的 `FAIL<3` 总行数 172 / 127 / 166，差额是 3 – 4 行文字类徽标与 8 行伪影）。修它要么新增一个更强的边框令牌，要么改全站所有表单的边框——前者违反本轮硬性条件 9（不新增颜色），后者波及 LLM 时代的全部页面（不属于本需求）。**这是 AC-48「两主题 × 两页面无 `< 3:1` 条目」未能满足的原因**，证据 = 上述三份 CSV 的 `FAIL<3` 行；重启条件：下一轮做设计令牌时一并处理（需先定新令牌的值并核对深浅两主题）。
  - 对比度 CSV 的 `ui-icon-only-control` 8 行 `FAIL<3`（前景 = 背景 = 缩略图遮罩色）判为**测量伪影**：那是覆盖在缩略图上的整张卡片透明点击区（`aria-label="Open: …"`），没有图形字形可测；已用 `aria-label` 与焦点环核对，**不登记为缺陷**。
  - **三份 CSV 是在 `TierBadges` 修复进入构建之前测的**（CSV 里仍有该徽标的 2.7 / 2.32 : 1；修复的源码改动在 11:19，进入构建的二次构建在 CSV 之后的 11:34）：文字类 `< 3` 在修复后的复测结果**没有在本节点验证到**；走查代理在被要求收尾前没有交出最终报告，所以「逐张目视了多少张」「重拍后的最终计数」**未经本节点核实**，不得当作已满足 AC-48 第 ⑧ 项（目视 ≥ 36 张）。这一项与上面的 `D-42` 一起，是本轮对 AC-48 的**如实保留**。


**§16.12「终局交付清单」的实测填写（本轮「代码开发」节点）**

| 类别 | 实测结果 |
|---|---|
| ✅ 有自动化证据 | 账号生命周期（W3-1：删号撤销 Key、孤儿回收、路由契约，`account-deletion` 9 例 + `orphans` 全套）；全站写防线（W3-2：表驱动 177 例 + 结构性扫描 + 运行时 `same-site` 重放 401 / 同源 2xx 的八条真实写路径）；媒体池告警（W3-3：状态机、与 LLM 评估器的对拍、真实 Webhook 投递带 `capability`）；计费不变量矩阵（W3-4：251 个生成用例，首次即全绿）；用量单位 / 并发槽 / 流式时限 / Seedream 模型收口（W3-5）；接入示例（W3-7：黄金串 + 引号往返 + 四个页签打真实网关 2xx） |
| 🔶 仅桩验证，须真实凭证确认 | **原样保留**（本轮没有真实凭证）：① ARK 图片 `n > 1`；② 视频轮询时换账号 Key 的状态码形态；③ Freesound 预览直链能否无认证下载；④ TTS 非 `mp3` / `24000` 的格式；⑤ Seedance 参考图的尺寸阈值；⑥ 兄弟子域威胁是否真实（W3-2 只证明了「同源零影响、`same-site` 被拒」）。另加：⑦ `INLINE_RECLAIM_ASSET_LIMIT = 500` 与 RX-3 的「单 Key 池限流噪声」判断都没有用真实负载 / 真实上游度量 |
| ❌ 明确不做 | 同 §16.6，未新增 |
| 📋 已知限制 | 同 §16.12 原文；另加：**对比度 `D-42`**（表单控件边框与开关轨道 1.4 – 1.65 : 1，设计令牌级，未改）；走查代理未交最终报告，目视张数与修复后的复测未经本节点核实 |
| 🧭 上线前十分钟 | ⑪ 池告警：运行时冒烟里已用真 `next start` + 本地接收端验证过一次（把单 Key 池打成 `depleted`，接收端收到带 `capability` 的投递，`GET /api/admin/stats` 的 `poolAlerts` 含 `capabilityId`）——**上线仍须用真 Key 与真 Webhook 再走一遍**；⑫ 删号：冒烟里验证了 Key 打媒体面与 LLM 中转都 401、行与文件按「同 sha 还有别人引用则文件保留」的规则回收——**上线仍须用真实成员再走一遍**；⑬ 接入示例：四个页签的 curl 体已对生产构建打到 2xx——**上线仍须由人把示例复制到自己的终端、换上自己的 Key 跑一次** |

### 八、第三轮「代码 Review、修复与提交」节点发现并就地修复的缺陷（`IM-64` 起；**正文未改**）

> 方法：节点先在**未改动的待提交树**上自己跑了 `tsc`（退出码 0）、unit（238 / 5293）、UI（116 / 2373），再并行派了四个**只读**评审（账号生命周期与写防线、告警与计费网关、管理台、成员 Studio），**每条发现都回到代码里重读后才处置**：成立的就地修并补**修复前会失败**的用例（凡标「红灯已验」的，都把修复临时撤掉跑过一遍确认变红，再恢复），不成立或属取舍的登记为债务。四个评审**都没有找到会出事故的正确性 / 安全缺陷**——账号删除的原子性、Cookie 守卫的误伤与绕过、孤儿回收对存活账号的安全性、告警状态机与 LLM 面的逐行一致、`capability_units` 无重复计数、Seedream 模型收口与多实例路由，评审逐项核过（结论「checked, none」）。下表是**确实成立**的缺口。
> **修复后在最终工作树上的结果**见本节末尾的「门」小节。

| id | 级别 | 位置 | 问题 | 处置 |
|---|---|---|---|---|
| IM-64 | **P2（资源）** | `gateway/speak.ts` · RT-7 · W3-5 d | **流式 TTS 的时限与调用方信号在「等第一帧」时还没装上。** `readFirstAudio` 在 `watch.arm()` 之前 `await`；经机场节点的上游若发完响应头后只涓流半行 NDJSON（或调用方此时挂断），`speak()` 一直悬着、占着并发槽——这正是 RT-7 要堵的洞，只是堵在了第一帧之后。直连路径因 `fetch` 仍持有信号而不受影响。 | `watchStream` 拆成 `start`（读第一帧**之前**起时限与监听）/ `attach`（流建好后才能 `controller.error`）/ `stop`（调用自己失败时不动日志与槽）三步；第一帧读失败时由 `cutError()` 给出真正原因（`timeout` 或 `aborted`，而不是被取消的 reader 报的「无音频」）。额度口径沿用既有分类：超时先于任何音频 → 退回；调用方挂断 → 不退。新增 3 例（无首帧 → `timeout` + 槽与额度；首帧前挂断 → `aborted` 保留额度；信号已中止 → 不留计时器）。**红灯已验**（去掉 `watch.start()` 后整组变红）。 |
| IM-65 | **P2（计费）** | `media/snippets/snippet-builders.ts` · W3-7 规则 2 | **接入示例把超过 200 字符的提示词 / 朗读文本也替换成 `"<omitted N chars>"`。** 提示词上限 2000、TTS 文本上限更高，所以一条 201 – 2000 字符的提示词生成的示例会让成员照贴运行后，**服务端把占位符当成合法提示词收下并扣一次额度，换回一张毫无意义的图**。设计原文写的是「任何超过 200 字符的字符串」，字面照做的结果是付费垃圾。 | 只折叠**内联 `data:` URI**（上传的参考图）；提示词与朗读文本永远**原样完整**写出（引号 / `$(…)` / 换行已由 heredoc、`json.loads(r"""…""")` 与 JSON 字面量安全处理）。提示文案（en / zh-CN）、README 第 16 章同步改写；测试把「长字符串一律折叠」改为「只折叠长 `data:` URI」，并新增「长提示词与长朗读文本原样输出」一例。 |
| IM-66 | **P2（数据）** | `airports/ProviderEgressDialog.tsx` | **读绑定（或机场列表）失败后「保存」仍可点。** 草稿停在默认值（直连 / 无机场池），保存是整份 `PUT`：一个绑了机场池并钉了节点的提供商，GET 一次 500 后运营者点保存，就把真实绑定覆盖成默认值。旧对话框同样如此（带过来的），重写时加了错误行却没拦保存。另：`egress.error.save` / `egress.error.load` 两个兜底文案**不可达**——`describeApiFailure` 永不返回空串，没有消息的失败在中文界面里仍显示英文 `The request failed.`。 | 保存按钮在 `加载中 \|\| 绑定读取失败 \|\| 机场列表读取失败 \|\| 机场池为空` 时禁用；机场列表加载中同样显示加载块（不再闪出「还没有机场」）。`describeEgressFailure` 导出：没有消息的失败走本地化兜底、其余保持服务端原话、两个传输提示走字典。新增 6 例（保存可用 / 读失败禁用 / 加载中禁用 / 三种文案）。**红灯已验**。 |
| IM-67 | P3（隔离） | `alerts/evaluator.ts` | **媒体池评估的失败会饿死 LLM 的 `credential.auto_disabled` 通知。** `evaluateCapabilityLevels` 夹在 `evaluateLevels` 与 `drainAutoDisabled` 之间、共用一个 `try`：新增的查询 / `UPDATE` 一旦抛错（例如 `SQLITE_BUSY`），同一拍里后面的 LLM 通知被整段跳过。设计里「LLM 路径不为媒体而改动」说的是行为，不是让媒体的故障拖累它。 | 媒体评估放进自己的 `try/catch`（只记日志，经 `redactSecrets`），LLM 的既有路径一字未动。新增 `media-evaluator-isolation.test.ts`（把媒体评估 mock 成抛 `SQLITE_BUSY`，断言 LLM 通知照常送出且错误被记录）。**红灯已验**。 |
| IM-68 | P3（测试） | `tests/unit/api-guard/route-guards.test.ts` · L-20 · AC-41 | **结构性测试按「整个文件」查包装器，抓不到「同一文件里一个处理器包了、另一个没包」。** `admin/session/route.ts` 就是现成的反例形状：`POST`（登录）有意不包，文件却因 `GET` / `DELETE` 包了而整体通过——以后在任何已有一个包装器的文件里新增裸 `POST` / `DELETE` 都不会变红，而这条测试的全部意义就是防这个。 | 改为**逐个处理器**读（从导出到下一个导出之间的文本里必须出现包装器调用）；唯一豁免是登录 `admin/session POST`（未认证端点，D-40），且有「豁免清单里的条目必须真实存在」一例防过期；另加一条自证用例（`POST` 包、`DELETE` 裸 → 必须被点名）。 |
| IM-69 | P3（健壮） | `assets/orphans.ts` · `jobs/scheduler.ts` | ① 小时拍里的 `reclaim orphaned accounts` 这一步**没有任何测试**（`orphans.test.ts` 直接调函数）：删掉这一步没有用例会红；② `'now'` 模式先走文件系统（逐条 `stat` + `unlink`）再做纯数据库的收尾（撤任务 / 删任务行 / 清配额覆盖）：`stat` 一旦抛 `EACCES` 就跳过后者，删号成员的提示词原文要留到作业保留期；③ `deleteAssetNow(row)` 没传 `now`，与同一次回收里的其它步骤时钟不一致；④ `reclaimAccountMedia` 的 `mode` 缺省为破坏性的 `'now'`；⑤ 注释说「软删让这种事故可逆」，其实只有**文件**可逆，任务取消与配额清理在 `grace` 下同样不可逆；⑥ 硬编码 `('queued','running')` 而不是 `LIVE_JOB_STATUSES`。 | ① 新增 `housekeeping-orphans.test.ts`（真调度一拍：缺失账号的资产被软删、存活任务被取消；存活账号不动），**红灯已验**（去掉该步变红）；② 纯数据库步骤前移，文件步骤殿后（失败时由小时拍补软删资产）；③ 传入 `now`；④ `mode` 改为**必填**（所有调用方本来就显式传）；⑤ 改写注释；⑥ 改用 `LIVE_JOB_STATUSES`；并补上两个公开函数缺的 `@param` / `@returns`。 |
| IM-70 | P3（可访问性） | `providers/PoolAlertBanner.tsx` · `i18n/*/overview.ts` | 横幅里链接的可见文字（「Manage keys」/「管理凭证」）**不包含在它的 `aria-label` 里**（「Open the keys of X」），违反 WCAG 2.5.3「名称包含标签」（A 级）：语音控制用户说出所见文字却点不到。LLM 一侧的旧文案同样如此，媒体一侧照抄了。 | en / zh-CN 四条 `aria-label` 改为以可见文字开头（`Manage keys of {name}` · `管理凭证：{name}` · `Manage upstream {name} on the capabilities page` · `管理上游：{name}`）；两条旧的钉子测试跟着改，并新增「可见文字是可访问名称的子串」两语言各一例。 |
| IM-71 | P3（健壮） | `media/use-result-save.ts` · `use-asset-actions.tsx` | ① 保存成功后的 toast / `onSaved()` 与 `ingest` 同在一个 `try`：回调一抛，**已入库**的条目被标成 `failed`，重试就会再存一份；② 注释称「每个条目自己吞掉失败」不准（保证来自队尾的 `.catch`）；③ `useResultSave` 67 行、`useAssetActions` 61 行（> 60）；④ `SaveState` 经由 `SearchResultGrid` 绕了一道。 | 抽出 `useSaveRunner`：只有 `ingest` 调用本身决定 `saved` / `failed`，成功后的报告放在 `try` 之外；改写注释；`useResultSave` 降到 42 行、`useAssetActions` 降到 57 行；`SaveState` 直接从 `save-states.ts` 取。新增「刷新回调抛错时条目仍为 saved 且队列不断」一例。 |
| IM-72 | P3（测试与注释） | 见右 | 评审点出的零碎项：`invariants.ts` 的 I5 用量断言被一个已无意义的 `hasUnitsColumn` 守着（写路径丢了用量也不会红）；`header-actions.test.tsx` 的顺序用例改后不再守住「退出登录」按钮的位置；`cookie-write.test.ts` 的预言机与被测谓词同形，且没有「Cookie 与 Bearer 并存」「大小写 / 空白」「空值」「PUT」「HEAD」的写明答案；`access.ts` / `db.ts` / `schema.ts` / `speak.ts` 里四处注释已过时（`releaseQuota` 的用法、ingest 占槽、`NULL` 的含义、「拨号器丢掉信号」只对机场节点路径成立）；`capability-evaluator.ts` 里两个布尔不以 `is` 开头；`EgressDraft.allowFallback` 同。 | 全部就地改：I5 断言无条件；顺序用例改看 `<SignOutButton` 的位置；新增五例写明答案的边界用例（并存 → 401、大小写与空白、空值 → 401、PUT → 401、HEAD → 放行）；注释据实改写；`isRetryPending` / `isSuppressed` / `isDirectFallbackAllowed`；`useEgressDraft` 补文档。 |

**评审点出但本节点没有改的（原因逐条写明，登记为债务；`D-43` 起续编）**

| 债务 | 级别 | 内容与不改的理由 |
|---|---|---|
| D-43 | P3 | 同一账号下两条**内容相同**（同 sha）的资产，管理员删号（或成员自己逐条删）后文件要等清理宽限期才释放：`softDeleteAndReleaseFile` 的引用计数把已软删的同 sha 兄弟行也算进去（「任何状态的其它行」是有意的保守）。只延迟释放磁盘、不丢数据，是**共用的删除路径**，最后一轮不动它；`filesRemoved` / `bytesFreed` 在这种情形下少报。 |
| D-44 | P3 | 无请求体的 Cookie `POST`（`egress/restart`、`media-assets/purge`、`models/sync`、`airports/*/sync` · `test`、`capability-jobs/*/cancel`、`alerts/webhook/test`）在**不发 `Sec-Fetch-Site` 的旧浏览器**上，兄弟子域页面仍能构造（空表单 `POST` 的 `Content-Length` 为 0，请求体规则管不到它）。利用需要：兄弟子域页面 + 管理员会话 + 很旧的浏览器；设计（RW-1）接受这一残余。`api-helpers.ts` 里原注释写「也覆盖不发该头的浏览器」说过了头，已收窄为「带请求体的」。 |
| D-45 | P3 | 总览矩阵的断点按视口宽度（含滚动条）判，容器宽度不含滚动条：经典 15 px 滚动条下，视口 1172 – 1186 px 时表格比容器宽至多 15 px，最后一列会被横向滚动裁掉。算术推得，未渲染复现。 |
| D-46 | P3 | 静默刷新（保存后 / 资产变化后的合并）**不会摘掉服务端已不再返回的行**（别处删除、过期不可见），它们会留在屏上且被挪到新行之后；删除与一个更早发出的刷新响应交叉时，已删除的行会被复活（无墓碑）。手动「刷新」按钮仍是干净重载。 |
| D-47 | P3 | Studio 的 `ingestMediaAsset` 没有客户端超时，传输层也没有：连接静默掉线时，串行保存队列里后面的条目会一直停在「保存中」。浏览器的网络栈最终会超时，概率低。 |
| D-48 | P3 | 两个评估器对「已通知 `depleted` 之后凭证被全部清空」的口径不同：LLM 面跳过该提供商（保持 `depleted`、不发通知），媒体面读成 `empty`（映射为 `ok`）而发一条 `pool.recovered … 0 of 0 keys usable`。设计与 README 写明「池空 = 未配置，报告为已恢复」，所以按设计；对拍场景表没有覆盖这一格，若上线后觉得吵，按 LLM 面的口径改并补场景。 |
| D-49 | P3 | ① Studio 的 `snippet-builders.test.ts` 有一条「同一份构造器对拍自己」的同义反复用例，真正把示例和各页签实际发出的请求钉在一起的是源码层的 `toContain('imageSnippetRequest(')` 与往返用例；往返用例只跑默认表单（没有关键帧 / 参考视频模式、检索过滤、`voice`、`cameraFixed`），可选字段拼错不会变红。② 视频示例的轮询没有次数上限、间隔取常量 `POLL_MAX_MS` 而非能力的 `limits`（服务端任务有截止，终会 `expired`）。③ 示例面板的 `role="tabpanel"` 只有 `aria-label`，`Tabs` 把 `aria-controls` 写死为 `undefined`，且嵌在 Studio 自己的 `tabpanel` 里。④ 管理台「活动」页签的默认能力取「第一个启用且非 `ready`」，只配了部分能力的部署会落在一条空的时间线上（设计原文如此，另排除了 `off`）。⑤ 登录页的主题按钮在 640 px 以下随共享的 `ThemeToggle` 一起变成纯图标（可访问名称与提示都在；顶栏的紧凑规则是有意的，登录页没有单独放回文字）。 |

**门（第三轮「代码 Review」节点在最终工作树上自己跑出的结果；不引用任何文档里的旧记录）**

| 门 | 评审开始时（待提交树，修复前） | 最终工作树（修复后） |
|---|---|---|
| `tsc --noEmit` | 退出码 0 | 退出码 **0** |
| unit（`npm test`） | 238 个文件 / 5293 个用例全绿 | **240 个文件 / 5317 个用例**全绿（+2 文件：`housekeeping-orphans`、`media-evaluator-isolation`；+24 用例） |
| UI（`tests/ui/vitest.config.ts`，含 `users-admin-ui`） | 116 / 2373 | **116 个文件 / 2383 个用例**全绿（+10 用例） |
| integration（`tests/integration/vitest.config.ts`，含 `scripts-*` 全组） | 未在修复前单独跑（开发节点记录 18 / 273） | **18 / 273**全绿，579 s |
| `next build`（`rm -rf .next` 后、`NODE_ENV` 未设） | — | 成功（退出码 0，17 个静态页） |
| 路由处理器 · 表 | 100 · 32 | 100 · 32（本节点不新增路由、表、环境变量、错误码或依赖） |

- **本节点没有重跑**开发节点的 49 项运行时冒烟：那套脚本没有留在仓库里，而本节点的改动（流式 TTS 的监视、出网对话框、示例面板的折叠规则、孤儿回收的步骤顺序、评估器隔离）都有单元 / UI 用例钉住，并在 integration 的真 socket 路径上跑过；冒烟里「运行实例上复现 RT-1 / RT-3」的证据仍是开发节点的记录（见本章「红灯证据」）。
- 红灯证据（本节点自己做的）：IM-64 / 66 / 67 / 69 的测试都在撤掉各自的修复后确认变红、再恢复（见上表「红灯已验」）。
- 已知抖动：本节点全部全量运行时机器没有同时跑别的 vitest，`egress/dispatch.test.ts`（IM-62）与 `scripts-runtime` 都没有超时。

---

## 评审结论（第二轮 · v3 · Iteration 2/3）

**结论：有条件通过（approved with conditions）。文档版本 v3。**

**通过的依据**：一期设计与实现整体成立——`tsc` 0 错误；六个上游契约（Seedream / Seedance / TTS V3）与 Ecliptrix 逐条再核一致；调用方认证、SSRF 第五类、路由约定与文档一致；
数据层与控制台的接缝（事件、资产、任务）都是可复用的。本轮在 **14 处**找到问题：**0 条 P0、6 条 P1、7 条 P2、1 条 P3**。**6 条 P1 均已在正文就地修订并标注 `RW-n`，无遗留的未解决 P0 / P1**
（RW-5 的文档处置——把检查点提交定为第 0 号工作包与第 1 条件——已完成，但**风险本身在 W2-0 做完之前依然存在**，这一点不能靠文档消除）。7 条 P2 中 5 条已落进 §15 的工作包（其中 2 条标「可裁」），1 条（RW-8）登记为 D-25 留给第三轮，1 条（RW-12）已就地修订；P3（RW-14）维持原判。
体量判断：**合适，第二轮收口而不扩张**（§15.1）。

**v2 → v3 的可核对增量**（实施者与后续评审以此为口径）：

| 口径 | v2 | v3 |
|---|---|---|
| 评审意见 | 30（1 P0 / 14 P1 / 15 P2） | 本轮另 **14**（0 P0 / 6 P1 / 7 P2 / 1 P3），累计 44 |
| 路由处理器 | 99 | 一期口径仍为 99；**第二轮落地后 100**（+`GET /api/admin/capabilities/{id}/events`），钉死处清单见 §15.2 |
| 表 · `request_logs` 列 · 环境变量 · 错误码 · 能力 · 预设 | 32 · 28 · 17 · 28 · 6 · 6 | **全部不变** |
| 验收标准 | 30 | **38**（+AC-31 … AC-38；AC-18 / 22 / 24 已就地改写） |
| 库文件（`src/lib/media`） | 70（实有；§6.1 写 58，差额见 IM-8） | 70（第二轮不新增库文件） |
| 既有文件的第二轮改动 | — | `api-helpers.ts`；`egress/types.ts` · `egress/attempts.ts` · `egress/dialer/request.ts`；`media/gateway/attempt.ts`；`media/assets/repository.ts`；`media/view.ts` · `view-types.ts`；控制台活动页签相关约 8 个文件；`QuotaMeter.tsx`；两个词典；README 第 16 章；`.claude-index` |
| 风险 | R-1 … R-20 | +R-21（共享出网层回归）· R-22（即时 `unlink` 争用）· R-23（产物未入库）· R-24 · R-25；R-1 / R-19 / R-20 已改写 |

**通过所附的条件**（下游「代码开发」「代码 Review」节点必须满足，未满足即退回）：

1. **W2-0 先于一切**：一期产物至今只存在于未提交的工作树里（RW-5）。「代码开发」节点若被允许提交，开工第一步做检查点提交；不被允许，则开工前把工作树（含未跟踪文件）整体备份到 scratchpad 并在汇报里写明路径；
   最迟由「代码 Review、修复与提交」节点完成入库（AC-31）。**不得**在没有备份或提交的状态下对工作树做任何批量改写（R-17 / L-16）。
2. **RW-1 与 RW-2 是 P1 的回归护栏，必须作为独立用例落地**：AC-22 的「`same-site` → 401」「`text/plain` 带体 → 400」不得并入别的用例；AC-32 的「请求体已发出后断开 → 上游调用数恰为 1、不换节点也不换上游」不得被 mock 掉（要用真的桩出网层）。Code Review 先查这两条。
3. **共享出网层是纯增量改动**（R-21）：`retryAfterSend` 缺省 = 现状；`tests/unit/egress/**`、`tests/unit/egress-core/**` 与 LLM 三套测试**不改断言、不变红**，否则退回。
4. **W2-5 走查必须用真浏览器截图并留痕**（≥ 24 张，覆盖三个宽度 × 两个主题 × 两种语言 × 两个页面，造好每一种状态的数据）；截图路径写进汇报；**不得**以「无页面错误、无横向溢出」代替。
5. **路由总数 100 的所有钉死处同步**（§15.2 的清单），并以 `grep -rn "99"` 复核；漏一处即整套红灯（R-24）。
6. **实施中发现的方案缺陷沿用既有章节追加**（`IM-26` 起），**不改正文**；§15.8 对账表落地一项改一项。
7. 本评审节点**只复跑了 `tsc --noEmit`（退出码 0）**，未复跑 unit / UI / integration / `next build`；下游节点以**自己跑出的结果**为准，不得引用本节的结论当作测试通过的证据。

**评审时无法在本地证实的假设**（实施阶段用桩 / 真实环境确认，**结果回写本节，不要悄悄改正文**）：

- **`ClientRequest` 的 `finish` 事件在自定义 Agent（隧道 / 车道）下的触发时机**——设计假设它在请求体写入 socket 之后触发、拨号 / 握手失败时不触发。落地时用桩（隧道拒绝、写后断开、空闲超时各一）验证；
  若语义不符，改用「socket 已连接且 `end()` 已调用」作为 `requestSent` 的判据（更保守：宁可少换一次节点，也不重复扣费），结果回写 §15.8。
- **兄弟子域威胁是否真实存在取决于部署的域名结构**，评审无法确认；但 RW-1 的收紧不伤任何同源路径，所以无论如何值得做。
- **Seedance 参考图的 300–6000 px / 0.4–2.5 / 36 MP 是 Ecliptrix 的客户端预检阈值**，ARK 官方的拒绝线可能更宽——W2-8（可裁）上线时只拒绝明显违规者，边界值放行。
- 第一轮结论里的四条（ARK `n > 1`、轮询换账号 Key 的状态码、Freesound 预览直链能否无认证下载、TTS 非 `mp3` / `24000` 格式）**状态不变**：本节点同样只有桩，没有真实凭证，转交上线后的 §10.3 手工验收。

---

## 评审结论（第三轮 · v5 · Iteration 3/3）

**结论：有条件通过（approved with conditions）。文档版本 v5。**

**通过的依据**：§16 的诊断部分经得起读码——设计节点标出的三条 P1（RT-1 删账号后 `ar-` Key 仍可用、RT-2 孤儿数据、RT-3 跨站写防线只装在媒体客户侧）与 RT-4 … RT-9 的代码事实，在 HEAD `87ea7a3` 上逐条复核**全部成立**（RT-10 / 11 / 12 是走查与覆盖面的观察，只核对了其引用的文件与符号，未重做走查；RT-10 的机制与原稿描述有出入，已按 RX-11 更正）；`tsc --noEmit` 退出码 0；路由 100、表 32、`request_logs` 28 列、`capability_providers` 20 列等被引用的数字与代码一致；§16 的「不新增路由 / 表 / 环境变量 / 错误码 / 依赖」约束，经检查在本评审的全部修订后**仍然成立**。
本轮在 **14 处**找到问题：**0 条 P0、1 条 P1、7 条 P2、6 条 P3**。**1 条 P1（RX-1）与 7 条 P2 均已在 §16 正文就地修订并标注 `RX-n`，6 条 P3 的文档准确性问题已就地更正，无遗留的未解决 P0 / P1。**
RX-1 的性质值得单独记一笔：它不是设计节点的诊断错了，而是它给出的修法（ingest 占并发槽）与最主要的调用方（Studio 的多选保存）撞车，而验收标准只测了服务端——**设计与验收共同漏掉的回归，按 P1 处理**。
体量判断：**偏大但可控**（9 个工作包、13 条验收）；设计自带裁剪顺序与「不裁」清单，评审同意其中 W3-0 / 1 / 2 / 3 / 4 / 8 不裁，并把 RX-1 并进了本就不裁的 W3-5 c，**没有新增工作包**。

**v4 → v5 的可核对增量**（实施者与后续评审以此为口径）：

| 口径 | v4（设计节点原稿） | v5 |
|---|---|---|
| 评审意见 | 累计 44（30 + 14） | 本轮另 **14**（0 P0 / 1 P1 / 7 P2 / 6 P3），累计 **58** |
| 路由处理器 · 表 · 环境变量 · 错误码 · 能力 · 预设 | 100 · 32 · 17 · 28 · 6 · 6 | **全部不变**（本轮评审没有新增任何一项） |
| 第三轮落地后的数字（沿用 §16.3） | `request_logs` 29 列 · `capability_providers` 23 列 · 事件类型 14 · 验收标准 51 · `src/lib/media` 71 个文件 · `src/lib/alerts` 8 个文件 | **不变**；验收标准条数不变，但 AC-39 / 40 / 41 / 42 / 44 / 48 / 49 / 51 的内容已改写（见下） |
| 既有文件的改动清单 | §16.4.1 | `use-result-save.ts` **+1**（RX-1，不裁）；`capability-state.ts` · `EventList.tsx` · `capability-copy.ts` **+3**（RX-5）；`view.ts` **−1**（原稿误列）；新增测试 `tests/ui/media/result-save-queue.test.tsx`；`tests/unit/logs-stats.test.ts` 路径更正（RX-11） |
| 新增常量 · 签名 | — | `INLINE_RECLAIM_ASSET_LIMIT = 500`、`ReclaimReport.deferred`（RX-6）；媒体评估器独立的重试时钟符号（RX-4）。**都不是对外契约，无新错误码** |
| 风险 · 债务 | R-26 … R-33 · D-40 起 | +**R-34**（RX-1）；`D-40` = 登录 CSRF、**`D-41`** = 媒体池定时探活（RX-13）；其余自 `D-42` 起顺序续编 |
| 冒烟项 | 「24 + 四类 ≥ 30」 | 逐项计数 **≥ 39**（RX-12） |

**通过所附的条件**（下游「代码开发」「代码 Review、修复与提交」节点必须满足，未满足即退回；§16.12 的 1 … 11 条全部适用，下面是评审要强调的）：

1. **RT-1 / RT-3 红灯先行**：两条的结论来自读码，没有在运行实例上复现。红灯用例先于任何修复，**汇报里贴红灯输出**；AC-41 的表驱动里要有「媒体面 + Bearer 会话令牌 + `same-site`」一行（RX-14）。
2. **RX-1 与 W3-5 c 同批落地**：服务端槽改动与 Studio 串行保存队列缺一不可；`result-save-queue.test.tsx` 先红后绿。只改服务端即退回。
3. **R-26 的受影响用例清单逐条列入汇报**（RX-8）：`enforcement.test.ts` · `boundary.test.ts` · `models-filter.test.ts` 三处是读码圈出的，**以跑出来的红灯为准**；`access.test.ts` 与 `qa-hardening.test.ts` 的 `resolveKeyAccess` 用例**一字不改**。其余 LLM 面断言一个不许动。
4. **W3-3 的 `usable` 取「非持久坏」，不改回 `healthy`**，并以同一张场景表驱动 LLM 与媒体两个评估器的对拍用例防漂移（RX-3 / RX-4）；LLM 评估器的既有路径**不为共享代码而改动**。
5. **W3-4 的预言机必须独立**（AC-43 的静态扫描），矩阵跑红**不得**靠改判决表迁就实现；复用既有桩出网层与 `gateway-fixtures.ts`，不另起一份（RX-10）。
6. **走查必须是真浏览器、真截图、仪器化对比度**（W3-6 f），并诚实报告覆盖范围；W3-6 f 排在所有界面改动**之后**，要覆盖接入示例面板与告警横幅。
7. **数字同步以 `grep -rn` 复核**：路由仍 **100**；`request_logs` 29 列的钉死处（`schema.test.ts` 约 101–103 行等）与 `capability_providers` 23 列同步；漏一处即整套红灯（R-24 的同类风险）。
8. **本评审节点只复跑了 `tsc --noEmit`（退出码 0）**，未复跑 unit / UI / integration / `next build`；下游节点以**自己跑出的结果**为准，**不得引用本节的结论当作测试通过的证据**。
9. **实施中发现的方案缺陷沿用既有章节追加**（文末「七」，`IM-55` 起），**不改正文**；§16.10 对账表落地一项改一项。提交只用 `git add <具体路径>`，`deploy/`、`.agentmesh/`、`data/`、`.next/`、`*.tsbuildinfo` 不入库。

**评审时无法在本地证实的假设**（实施阶段用桩 / 真实环境确认，**结果回写本节，不要悄悄改正文**）：

- **RT-1 / RT-3 仍是读码结论**：本评审同样没有在运行的实例上复现（那是下游红灯用例的任务）；证据链的每一步都已逐行对照代码，但「读码成立」不等于「运行时必然复现」。
- **RX-3 的噪声判断基于代码语义**：`rate_limited` 的冷却时长取决于分类器与上游的 `Retry-After`，Unsplash 演示档的限额也是上游的商业条款，评审没有用真实上游复现「一小时两条」；若实施时发现单 Key 池在真实限流下依旧频繁 `depleted`，回写到这里并重新评估。
- **RX-6 的 500 是经验值，不是度量**：它只是为了让一次 `DELETE` 请求不被拖到代理超时；实施时若测得 `deleteAssetNow` 的单条耗时明显偏离（本地磁盘与网络盘差一个数量级），调整常量并写回。
- **兄弟子域威胁是否真实存在取决于部署的域名结构**，评审无法确认；但 W3-2 的收紧不伤任何同源路径（控制台唯一的 `fetch` 同源并带 JSON 头），所以无论如何值得做。
- **六个上游契约（Seedream / Seedance / 火山 TTS / Unsplash / Pexels / Freesound）仍只在桩上验证过**：本轮同样没有真实凭证。§16.12 的「🔶 仅桩验证、须真实凭证确认」一栏**原样保留、不许悄悄删**，上线后的 §10.3 十步与 §16.12 的第 ⑪ ⑫ ⑬ 步由人来做。
