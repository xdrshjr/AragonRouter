# 凭证池删除的可信度 + 「一键清掉测试失败的 Key」（Credential Delete Integrity & Failed-Key Cleanup）— 设计文档

> 状态：**v2（评审后可直接实施）**。本文件是本轮规划的唯一交付物，只描述「要建什么、建在哪里、怎么验」，
> 不含实现代码。读完即可逐文件落地；凡仍需拍板处，§12 已给出**默认答案**。
> v2 变更：新增「评审记录」章节（紧随文首、正文之前），按 Feasibility / Completeness / Consistency /
> Right-sizing 四个维度逐条给出 P0 / P1 / P2 结论，并**就地修好全部 P0 与 P1**（落点写在评审表「处置」列）；
> 文档末尾新增「评审结论」。v1 → v2 的实质修订覆盖 **7 条 P0/P1（R-01…R-07）**，并在正文对应段落
> 就地标注「v2 修订（R-xx）」（另有一处 R-13 的可选降级建议，同样标注）。
> 目标读者：下游实现工程师、测试工程师、评审。
> 约定：文档用中文；代码标识符、API 字段、控制台 UI 文案沿用仓库现状（**英文**），因为
> `src/components/**` 全站英文单语，README 为中文。
> 代码规范以 `CLAUDE.md`「Clean Code Guidelines」为准：单文件 ≤ 1000 行、单方法 ≤ 60 行、形参 ≤ 5、
> 嵌套 ≤ 4、行宽 ≤ 100、圈复杂度 ≤ 10。本轮新增文件最大约 190 行（`trash.ts`），改动文件均为就地增量。
> 基线：当前 HEAD（`f7d1c4f`）工作副本无未提交改动。文中每一条事实都以 `src/**`、`tests/**` 现码为准，
> **不以 `.claude-index/index.md` 为准**（索引对 `src/components/console/providers/` 已明显滞后）。

---

## 评审记录（Review Notes · v2）

> 评审对象：本文件 v1。评审方式：把文档里每条事实与 `src/**`、`tests/**` 现码逐条对撞（不以
> `.claude-index/index.md` 为准）。结论：**设计方向成立；3 个 P0 与 4 个 P1 已就地修好（共 7 条）**，
> P2 只登记、不阻断实施（其中 R-08 / R-09 是文案与引用精度问题，已顺手改掉）。四个维度的总评：

| 维度 | 结论 |
|---|---|
| **Feasibility** | 成立。删除立即落库、服务端回收站、Undo、一键清理都只用到项目已有能力（`withTransaction`、`withAdmin`、`parseJsonBody`、`Toast.action`、`Switch.describedBy`），无新依赖、无框架缺口。唯一真正卡住实施的两处（R-01 的判定集合、R-03 的轮换覆盖）已修。 |
| **Completeness** | 修后成立。v1 漏了四条边界：回收站清理时机（R-05）、重复删除同一 id（R-06）、不可达的失败原因（R-04）、客户端事件枚举（R-07）。错误路径、409 零修改、部分成功、回滚开关在 v1 已覆盖。 |
| **Consistency** | 修后成立。v1 内部有一处自相矛盾（R-03：正文写真实列、文件计划写 `payload`），一条验收命令跑不到要验的测试（R-02）。与 `CLAUDE.md` 的两条硬规则（§四 禁止僵尸代码、§五 禁止为不可能分支写防御）各有一次冲突，均按规则改文档。 |
| **Right-sizing** | 略偏大但**不过度**。48 条文件计划（v1 的 47 条 + v2 新增的 #45b）对「两个用户投诉」偏重，其中 `credential_trash` + `restore` 是最大的一块新面；但它是**唯一可行**的撤销载体——客户端只有 `key_hint`（掩码），没有明文也没有密文，撤销无法在浏览器侧重建，这一点评审确认后保留。真正可以砍的是 §3.9 的 `visibilitychange` 重读（R-13，降级建议）。 |

### 已核实无误的关键断言（这些支撑了「可行」结论）

| 断言 | 核实结果 |
|---|---|
| 开关（PATCH）写路径同步且事务化，服务端不会丢写 | **成立**：`crud.ts:280-328` —— `withTransaction`(288) → `UPDATE`(309) → `requireCredentialRow`(316) 读回 → `toCredentialPublic`(326)。 |
| 「开关刷新后回退」只能来自客户端 | **成立**，并补一条此前没人写下来的服务端侧证据：巡检自动停用只在**新一轮**无效判定累计到阈值时执行（`patrol.ts:142-157`），而人类启用一把 Key 会在同一个 UPDATE 里清零 `patrol_invalid_streak`（`crud.ts:297`，批量启用见 `crud.ts:501`），因此服务端不会在 60 s 后把刚打开的开关又关掉。这使 F-11 的诊断从「推断」升级为「已排除服务端」。 |
| 批量删除内核已存在（id 数组，或 filter + `expectedTotal`，409 零修改） | **成立**：`resolveScope`(`crud.ts:454-473`)、`runBulkAction`(529-560)、`BulkResult`(366-370)、`existingIds`(394-406)。 |
| `keepalive` 今天只为「延迟补发」存在，可整条删除 | **成立**：全仓 `src/` 只有 4 个文件出现它 —— `transport.ts:179-181,246,258`、`credentials.ts:328,341,392`、`deferred-delete.ts:24,91`、`use-credential-actions.ts:202,204,223`，全部在本轮改写清单内。**故 AC-1 的 `git grep` 判定可达**（`tests/ui/credential-bulk-filter.test.ts:219-227` 与 `tests/ui/credential-undo-delete.test.ts:63-98` 里的引用随迁移一起消失）。 |
| `Toast` 支持 `action` + `durationMs`，Undo 可实现 | **成立**：`ui/Toast.tsx:18-32`（`ToastAction`/`durationMs`）、`76-90`、`156-187`；且倒计时在悬停与聚焦时暂停，撤销按钮不会在光标下消失。 |
| `credential_trash` 用 `label`/`key_hint NOT NULL` 安全 | **成立**：源表同名列本就是 `NOT NULL`（`db.ts:105,107`），不会是「插入即崩」。 |
| 撤销的失败语义天然成立 | **成立**：`provider_credentials` 的唯一约束只有 `UNIQUE (provider_id, key_fingerprint)`（`db.ts:130`），硬删除释放它，所以恢复要么成功、要么 `already_present`。 |

### 问题清单（P0 / P1 / P2）

| # | 严重度 | 维度 | 问题（含证据） | 处置 |
|---|---|---|---|---|
| **R-01** | **P0** | 可行性 / 正确性 | **`decisiveFailures` 的判定源选错了，会删掉「本轮根本没拿到判定」的好 Key。** v1 用 `queue.latestResults` 判断「有没有拿到判定」，但那张 Map **跨运行累积、从不清空**（`use-credential-test-queue.ts:117` 是 `new Map([...current, ...results])`，`start()` 不清）；而「我们自己的探测请求失败了」这条路径 settle 成 `{id, state:'failed', error}`、**不带 `result`**（`credential-test-queue.ts:181`）。于是：上一轮判定为 `invalid`、本轮因网络错误/409 在途而没拿到判定的 Key，同时满足「在 `failedIds` 里」和「`latestResults` 说它 decisively failed」→ 被保留 → **一键清理删掉一把从未被判定的 Key**。这正是 v1 §3.6 声称已排除的那类，R-1 的缓解与 AC-9 的保证都不成立。 | **已修**：判定集合改为**只从本次运行的事件流**取（`QueueRun.settle` 累积 `decisiveFailedIds`），不再依赖跨运行的 Map。见 §3.6（重写）、§6.2、§8.1 的回归用例、AC-9（已加强）。 |
| **R-02** | **P0** | 完整性 / 验收 | **AC-14 的验收命令跑不到本轮最重要的测试。** `package.json:11` 的 `test` 是 `vitest run`，根配置只 `include: ['tests/unit/**/*.test.ts']`（`vitest.config.ts:19`），全仓没有 workspace / projects 聚合；`tests/ui/**`（`tests/ui/vitest.config.ts:34-45`）与 `tests/integration/**`（`tests/integration/vitest.config.ts:40`）**不在**这条命令的范围内。本轮 5 个新测试文件里有 4 个（`credential-failed-cleanup` / `credential-write-integrity` / 重写的 `credential-undo-delete` / `credential-pool-panel`）落在 `tests/ui/`，在 `npx vitest run` 下**一条都不会执行**——而这批正是验证两个用户可见 Bug 的那些。「全绿」变成了一句无法证伪的话。 | **已修**：AC-14 改为三条显式命令（unit / ui / integration 各带 `-c`），并要求三条都绿。见 AC-14 与 §8.0。 |
| **R-03** | **P0** | 一致性 | **文件计划与设计正文互相矛盾，且照文件计划做会触发文档自己声称已缓解的风险。** 正文 §6.1 正确地把密文放在**真实列** `key_enc` / `key_fingerprint`（理由充分：轮换脚本按 表名+列名 工作）；而 §4.3 #45 写的是「`SEALED_COLUMNS` 覆盖 `credential_trash.payload`」——按这一行实施，密文恰好不在真实列上，`rotate-encryption-key.mjs` 看不见它，正是 §9 R-5 描述的高危场景。**附带一个必改测试**：`tests/unit/provider-credentials/rotate-key.test.ts:387-392` 把 `SEALED_COLUMNS` 的完整清单**逐项 pin 死**，新增一条不同步改它必红；v1 的文件计划里没有这个文件。 | **已修**：§4.3 #45 改正为真实列 + fingerprint 映射，并新增 #45b 指向 pin 死的断言；§13.4 同步；§9 R-5 的缓解措施补上这条测试。 |
| **R-04** | P1 | 完整性 | **`provider_missing` 是不可达分支。** `restore/route.ts` 走 `withAdmin` + provider 守卫，provider 不存在直接 404（§5.3 自己也这么写）；而 `credential_trash.provider_id` 带 `ON DELETE CASCADE`，provider 一删回收站行也没了 → 只会得到 `not_found`。为一个永远不发生的分支保留枚举成员 + 文案，正是 `CLAUDE.md` §五「不要为『理论上不会发生』的分支写防御」禁止的形态。 | **已修**：从 `CredentialRestoreFailureReason`、§3.4 原因表、§7 文案、AC-4 中删除。 |
| **R-05** | P1 | 完整性 / 合规 | **回收站清理时机漏了一半，「最多留 24 h」的承诺不成立。** v1 只在**删除事务**里 `purgeExpiredTrash`。若一段时间没人删除（或某人删完就再没动过这个池子），过期密文会长期滞留，与 §1.4 / R-2 的「密文只多留 24 h」冲突。 | **已修**：`purgeExpiredTrash` 在**删除与撤销**两处都执行；同时把保留期口径改成诚实的「≤24 h，并在下一次删除/撤销时兜底清理」，不再声称硬保证。见 §3.3 生命周期表、§6.1 保留期、WP-1、AC-16。 |
| **R-06** | P1 | 完整性 | **同一 id 二次入回收站会撞主键。** `credential_trash.id` 是 `PRIMARY KEY`，而「删除 → 撤销失败（`already_present` / `pool_full` / `corrupt`）→ 用户再删同一行」是文档自己列出的可达路径；此时旧快照还在，`pushTrash` 的 `INSERT` 撞主键会把**整条删除事务**打回（连带 §3.2 的硬删除一起失败）。 | **已修**：`pushTrash` 先按本批 ids 清掉同 id 旧快照（同一语句/同一事务内），或等价地用 `INSERT OR REPLACE`；§4.1 #3 与 AC-17 钉住。 |
| **R-07** | P1 | 完整性 | **`'restored'` 的同步点是五处，不是四处。** v1 §3.4 列了 `types.ts` / `events.ts` / `credential-ops.ts` / `credential-copy.ts`，漏了客户端的 `src/components/console/credential-types.ts:298-311`（`CredentialEventKind` 联合本身）。`EVENT_KIND_LABELS` 是 `Record<CredentialEventKind, string>`，漏改会在 `typecheck` 报错兜住，但文件计划里没有它，实施者会先撞错再回头补。 | **已修**：§4.2 #12 明确加上联合成员，§4.1 #8 与 §4.2 #12 的注记都写明「五处」。 |
| R-08 | P2 | 一致性 | §8.2 说 `tests/ui/credential-pool-panel.test.tsx` 断言了「8 s 延迟删除」，实际该文件没有这条断言；迁移动作应写成「补充断言」而不是「改断言」。 | **已修**（文案）。 |
| R-09 | P2 | 一致性 | 引用精度：`tests/unit/provider-credentials/crud.test.ts:162` 处并不是 `deleteCredential` 的布尔断言；`ids/route.ts` 的 handler 实际在 13-27（v1 写 16-26）。其余抽查到的引用（`withTransaction` 845-864、`deleteCredential` 330-346、`BulkResult` 366-370、`resolveScope` 454-473、`PROBLEM_HEALTH` 22-30、`CREDENTIAL_STATUS_FILTERS` 307-317、`[credentialId]/route.ts` 45-58、`bulk/route.ts` 17-26、`SEALED_COLUMNS` 37-47、`deferred-delete.ts` 11-17/73-84/86-96）**全部准确**。 | **已修**。 |
| R-10 | P2 | 完整性 | `existingRows` 不是从零新增的能力：`existingIds`（`crud.ts:394-406`）已经是同形的 `SELECT id … WHERE provider_id = ? AND id IN (…)` 分块查询，`existingRows` 只需把它从 `SELECT id` 扩成 `SELECT *`。文档应写明这是「扩展既有近邻」，避免实施者另起一套分块逻辑。 | 见 §4.1 #5 注记（已补一句）。 |
| R-11 | P2 | 完整性 | `latestResults` 跨运行累积这件事，即使 R-01 修好，对表格里的「Inconclusive」标记仍是隐患（上一轮的判定会挂在本轮的 Key 上）。建议在 `start()` 时清空它。 | 记为**建议项**，与 R-01 的修法同处落点；不作为本 Bug 的验收条件。 |
| R-12 | P2 | 完整性 | 一键清理的确认没有**在途互斥**：双击或两个标签页并发时，第二次会得到 `affected: 0` 并被文案说成「Nothing was deleted」，语义正确但读起来像故障。 | 记为**可选项**（复用 `actions.mutation` 的 pending 即可禁用按钮）；不阻断。 |
| R-13 | P2 | Right-sizing | §3.9 的 `visibilitychange → 可见即重读` 超出用户诉求（投诉是「刷新后不生效」）。`pageshow(persisted)` 是必要的，`visibilitychange` 是加分项。 | 保留但**降级为可选**：若 WP-5 排期紧张，先只做 `pageshow`，AC-13 已按此写法给出「至少 persisted 必须过」。 |
| R-14 | P2 | 可行性 | 单个删除保留两条服务端路径（`DELETE …/:id` 与 `/bulk`）是有意的兼容决定，文档已论证；仅提示 `DELETE` 新增的 `restorableUntil` 需要服务端现算 `now + TRASH_TTL_MS`，不要写成常量字符串。 | 见 §5.1 注记（已补）。 |
| R-15 | P2 | Right-sizing | 文件计划里唯一「可以为 0」的是 `SelectionBar.tsx` 的文案改动（#30）——纯文案、无行为，不属于任何一个验收条件。 | 保留（成本近零），但**允许砍**。 |

---

## 0. 一页结论（TL;DR）

1. **用户报的两个问题，根因不同、严重度不同：**
   - **「批量一键删除测试失败的 Key」现在是做不到的。** 池子有完整的批量删除内核
     （`POST …/credentials/bulk`，`action:'delete'`，≤500 id 或 `{filter,expectedTotal}`），但控制台上
     **没有任何一个入口**把「测试失败的那些 Key」变成一次删除：失败集合只活在一次批量检测的摘要里
     （`QueueSummary.failedIds`，`credential-test-queue.ts:52-59`），而横幅只提供了 **Retest failed**
     （`TestQueueBanner.tsx:88-115`）；持久化的失败状态又只有一个 `problem` 筛选
     （`repository.ts:434-461`），它把「可自愈的限流」也算进去，且没有任何「删除这个筛选结果」的按钮。
   - **「单删之后刷新又回来了」是真 Bug，位置明确：删除请求被延迟了 8 秒，刷新时靠一次 best-effort 的
     keepalive 补发。** 1–19 把 Key 的删除不进确认对话框，而是「先从表格里抹掉 → 8 秒后才发请求」
     （`use-credential-actions.ts:185-255`、`use-pool-controller.ts:138-153`、`PoolDialogs.tsx:88-98`），
     页面卸载时才 `flushAll({keepalive:true})`（`use-credential-actions.ts:221-230`）。这一条**模块自己的注释
     就承认了最坏结果**：「if the page is killed anyway the worst outcome is 'a key that should have been
     deleted is still there'」（`deferred-delete.ts:11-17`）。用户在 8 秒内刷新/关页/断网/被策略拦截，
     请求就没落地——界面上「删除成功」，服务端一行未动，回来一看 Key 还在。
2. **本轮的两条不变式（后面所有设计都服务于它们）：**
   - **INV-1「界面上说删了，库里就必须已经删了」**：删除**立即**发起，绝不延迟；UI 只在服务端确认后
     才把行从表格里移除（不再乐观移除）。撤销不再是「还没发」，而是**服务端回收站**（
     `credential_trash`）+ `POST …/credentials/restore`，**刷新之后撤销仍然有效**。
   - **INV-2「写失败必须在行上留痕」**：任何写（开关/删除/改元数据）失败，除 toast 外必须在**那一行**上
     留下可见且可被屏幕阅读器读到的痕迹（`Not saved`），并**用服务端真值回读一次**，不允许 UI 停留在
     一个服务端从未确认过的值上。
3. **一键清理的口径（关键取舍）**：新增服务端筛选 `status=failed` = `health IN ('invalid','exhausted','error')`，
   **故意不含 `rate_limited`**（429 是 30 s–2 h 自愈的限流，删掉它等于烧掉好 Key），**故意不加 `enabled=1`**
   （巡检自动停用的死 Key 正是最该清掉的那批）。横幅上的「Delete failed (N)」用**本次运行的判定失败 id**，
   并且**剔除「没有拿到判定」的失败**（那是我们自己的请求失败，不是 Key 坏）。
   **v2 修订（R-01）**：判定集合只能取自**运行内**的 `summary.decisiveFailedIds`（§3.6、§6.2）；
   **不能**拿 `queue.latestResults` 去过滤——那张 Map 跨运行累积、从不清空，会把「上一轮失败、
   本轮超时」的好 Key 判成有判定。v1 的写法在这里是错的。
4. **交付物**：`docs/plans/credential-pool-delete-integrity/spec.md`（本文件）。工作包见 §10，
   验收标准见 §8.3。

---

## 1. Overview

### 1.1 用户诉求（原始描述）

> 这个项目现在对应的 providers 里面的这样的一个对应的 key 的这样的一个增删改查界面，现在有问题需要修复。
> 应该是要支持批量的删除的这样的一个功能，对于测试不通过的这样的一个 key 应该能够支持批量的一键删除。
> 另外呢，用户进行开关或者单个删除的时候，对应的这个界面上，就是用户删除成功了，但是用户在刷新了以后，
> 再进来以后，它没有正确的被删除掉，需要把这个问题修复一下。

拆成三条可验收的要求：

- **R-1 失败 Key 的一键批量删除**：测试不通过的 Key 必须能在**一次点击 + 一次确认**内被整批删掉，
  包括**不在当前页**、**被巡检自动停用**的那些。
- **R-2 删除必须真的落库**：界面上「删除成功」之后，刷新（F5 / 重新进入 / 换标签页 / 再登录）都不得
  再看到这把 Key。
- **R-3 开关与删除的写结果必须可见且可信**：写失败不能只靠一个 4 秒的 toast；页面刷新或从历史/bfcache
  回到该页时，看到的必须是服务端真值。

### 1.2 为什么现在会骗人（代码事实）

| # | 事实 | 证据 |
|---|---|---|
| F-1 | 删 1–19 把 Key **不发请求**：行从 `pool.state.items` 抹掉，8 秒后才发 `DELETE`/`bulk delete` | `use-pool-controller.ts:138-153`（`canDeferDelete` 为真即 `deferDelete`）、`deferred-delete.ts:86-96`（`schedule` 只挂定时器）、`deferred-delete.ts:73-84`（`send` 才调 `commit`） |
| F-2 | 只有页面卸载/`pagehide` 时才补发，且是 best-effort 的 `keepalive` | `use-credential-actions.ts:221-230`；`transport.ts:173-182`、`246-259`（`keepalive` 透传） |
| F-3 | 模块自己写下了最坏结果：「a key that should have been deleted is still there」 | `deferred-delete.ts:11-17` |
| F-4 | 删除失败时的本地回滚也只在内存里：`restore(rows)` 把行放回表格，但服务端从未变过 | `use-credential-actions.ts:207-217` |
| F-5 | `deleteKeys` 丢掉 `missing`，只按 `affected` 报成功；`affected: 0` 也会说「0 keys deleted」并给 `success` 色调 | `use-credential-actions.ts:266-281`、`credential-copy.ts:107-123` |
| F-6 | 批量删除内核**已经存在且完整**：id 数组或「确认过的筛选 + `expectedTotal`」，`409 scope_changed` 零修改，`missing` 单列 | `crud.ts:529-560`、`crud.ts:454-473`、`crud.ts:482-505` |
| F-7 | 失败集合只在一次运行的摘要里：`QueueSummary.failedIds`；横幅只有 **Retest failed** 与 **Dismiss** | `credential-test-queue.ts:52-59`、`TestQueueBanner.tsx:88-115`、`use-test-runner.ts:152-155` |
| F-8 | 持久化的「失败」只有 `problem` 筛选，含 `rate_limited`，且没有「删除该筛选结果」入口 | `repository.ts:22-30`（`PROBLEM_HEALTH` 四值）、`repository.ts:434-461`、`CredentialToolbar.tsx:198-272` |
| F-9 | 服务端的状态筛选是唯一真相，`/ids`、`/export`、列表、bulk filter 全部共用它 | `repository.ts:469-486`（`buildFilter`）、`ids/route.ts:16-26` |
| F-10 | 开关（PATCH）**是**同步且事务化的，服务端不会丢写：`updateCredential` 在同一事务里 `UPDATE` + 读回 DTO | `crud.ts:280-328`、`db.ts:845-864`；`Switch` 在 `pending` 时 `disabled`（`Switch.tsx:51,68`），故不存在连点竞态 |
| F-11 | 因此「开关刷新后回退」**不可能来自写路径**，只可能来自客户端：写失败只靠 toast、乐观值未被真值替换、返回页面（含 bfcache 恢复）不重读 | `use-credential-actions.ts:139-155`（失败只 `toast.push`）、`use-credential-pool.ts:100-137`（只在 `nonce`/筛选/排序变化时取首页） |

### 1.3 目标

- **G-1（R-2）删除立即落库**：任何删除（单把 / 批量 / 按筛选 / 一键清理）都在用户确认的**同一个请求**里
  完成硬删除；`DELETE` 返回 200 时，紧接着的 `GET` 一定看不到这行。
- **G-2（R-2）撤销不再依赖「还没发」**：撤销改为服务端回收站（`credential_trash`，TTL 24 h）+
  `POST …/credentials/restore`。**刷新之后 Undo 依然能把它拿回来**，因为回收站才是撤销的载体。
- **G-3（R-1）一键清理**：新增 `status=failed` 筛选与两个入口（检测横幅「Delete failed (N)」、
  筛选到 `Failed tests` 时的工具栏「Delete failed (N)」），都走服务端的「确认过的筛选」作用域，
  因此覆盖未加载、未在当前页的 Key。
- **G-4（R-3）写结果可信**：写失败在行上留痕（`Not saved`）+ 立刻用服务端真值回读；`pageshow
  (persisted)` 与「有写之后回到前台」各触发一次重读。
- **G-5 不回退**：转发、路由、出网、档位、时间线、CSV、巡检、`409 scope_changed`、`DELETE <n>` 打字确认
  全部保持现有语义；旧客户端（不认识新字段）继续工作（新增字段一律是加法）。

### 1.4 非目标（明确不做，附理由）

- **不做软删除（在 `provider_credentials` 上加 `deleted_at`）**。理由：`provider_credentials` 是**转发热路径**
  与多处计数/选路/唯一索引的基表，加一列意味着 `selection.ts`、`pool-health.ts`、`usage.ts`、
  `summarize*`、`UNIQUE(provider_id, key_fingerprint)` 全部要跟着加条件；漏一处就是「删掉的 Key 还在被用」
  或「删掉后无法再导入同一把 Key」。回收站用**独立表**把这份代价关在一个模块里。
- **不做回收站的运营界面**（列表/搜索/批量恢复）。本轮只提供「按批次/is 恢复」，因为撤销只需要它。
  一个 24 h 的垃圾箱列表会立刻引出保留策略、权限、导出、审计四个新问题，与用户诉求无关。
- **不改批量检测本身**（探针口径已在 `docs/plans/credential-probe-inference/spec.md` 定稿）。本轮只消费它的
  产出 `failedIds`。
- **不做定时清理任务**。回收站清理在删除**与撤销**的事务里做（一条 `DELETE … WHERE expires_at <= ?`）；
  不新增第二个定时器（仓库已有强约定：巡检那条 60 s 心跳是唯一的定时器来源）。保留期口径因此是
  「≤24 h + 下一次删除/撤销兜底」，见 §3.3 与 §6.1 的 v2 修订。
- **不把回收站写进 `request_logs` / 事件之外的任何统计**。它不影响用量、健康、预警。

---

## 2. 现状取证（实施者必须先读的 10 条事实）

| # | 事实 | 位置 |
|---|---|---|
| S-1 | 单把删除路由 `DELETE /api/admin/providers/:id/credentials/:credentialId` → `deleteCredential(...)` → 404 或 `ok({id})` | `[credentialId]/route.ts:45-58` |
| S-2 | 批量删除路由 `POST …/credentials/bulk` 恒走 `runBulkAction(id, body, now, ctx)`，body 由内核校验 | `bulk/route.ts:17-26` |
| S-3 | `BulkResult = {affected, missing}`；`missing` = 不属于该 provider 或已不存在 | `crud.ts:366-370`、`crud.ts:544-547` |
| S-4 | `deleteCredential(providerId,id,ctx): boolean`，同一事务内 `SELECT` → `DELETE` → 写 `deleted` 事件 | `crud.ts:330-346` |
| S-5 | `applyBulk('delete')` 是一条 `DELETE … WHERE id IN (…)`，**看不到行内容**（所以今天无法做回收站） | `crud.ts:482-493`、`crud.ts:408-417`（`runChunked`） |
| S-6 | 客户端 `deleteCredential` 目前 resolve `undefined`；`bulkCredentials` resolve `{affected, missing}` | `api/credentials.ts:331-343`、`364-401` |
| S-7 | `Transport` 支持 `keepalive` 并在 204/205 时返回 `null` | `transport.ts:173-182`、`246-259`、`286-304` |
| S-8 | 客户端状态筛选是**类型 + 两张白名单**：常驻分段 `CREDENTIAL_STATUS_FILTERS`（4 个）与 URL 白名单 `CREDENTIAL_ALL_STATUS_FILTERS`（9 个） | `credential-types.ts:96-113`、`141-151` |
| S-9 | URL 解析对未知 `status` **静默降级为 `all`**（`parsePoolUrl`），所以新增筛选必须同步白名单，否则「筛选 failed」会变成「全池」 | `credential-pool-state.ts:82-102` |
| S-10 | DDL 内联幂等（`CREATE TABLE IF NOT EXISTS`）、`credential_events` 是先例（含两条索引与 `ON DELETE CASCADE`） | `db.ts:67`、`db.ts:138-155` |

---

## 3. 技术设计

### 3.1 总览：两条不变式，四处改动

```
用户点 Delete
   │
   ├─（今天）行消失 → 8 s 后发请求 → 刷新时 best-effort keepalive   ← F-1/F-2/F-3
   │
   └─（本轮）请求先走 ──► 服务端事务 { 写回收站 + 硬删除 + 事件 } ──► 200 {id,batchId}
                                               │
                        UI 此时才移除行，并给出 8 s 的「Undo」提示
                                               │
                                         Undo → POST …/restore
```

四处改动（互不重叠、可独立验收）：

1. **服务端**：删除路径写入 `credential_trash`，新增 `restore`；列表筛选新增 `failed`；`/ids` 增加
   `breakdown`（§3.3–§3.6）。
2. **控制台删除流程**：立即发送、失败不假装成功、Undo 走 `restore`（§3.7）。
3. **一键清理失败 Key**：横幅 + 筛选两个入口，同一条 `requestDeleteFailed` 管线（§3.6）。
4. **写后对账**：行内 `Not saved` + 服务端真值回读 + 返回页面重读（§3.8–§3.9）。

### 3.2 删除时序（目标态，逐步骤可核）

1. 用户确认 → 客户端**立刻**发一个请求：
   - 按 id：`POST …/credentials/bulk` `{action:'delete', ids:[…]}`（1 个 id 也走批量端点，
     **不再区分单把/多把两条路径**——少一条路径就少一个漂移面）；
   - 按筛选：`{action:'delete', filter:{status,search}, expectedTotal:N}`。
2. 服务端 `runBulkAction` 在一个事务里：
   a. `purgeExpiredTrash(now)`（一条 `DELETE`，见 §3.3）；
   b. `resolveScope`（`409 scope_changed` 时**零修改**直接返回）；
   c. `existingRows(providerId, scope.ids)`（`SELECT *` 分块，≤500/块）得到 `present` 与 `missing`；
   d. `pushTrash(present, batchId, actor, now)`（整行 JSON 快照）；
   e. `DELETE FROM provider_credentials WHERE id IN (…)`（沿用 `runChunked`）；
   f. 每条被删的行写一条 `deleted` 事件（保留现状：单把事件列表因此仍可读）；
   g. 一条池级汇总事件（`credentialId=''`，「deleted N credentials」）。
3. 200 `{affected, missing, batchId}`。
4. 客户端**收到 200 后**才 `removeAndDeselect(ids)` + `refreshSummary()` + toast（带 Undo）。
5. Undo（8 s 内）→ `POST …/credentials/restore {batchId}` 或 `{ids}` → 服务端把快照重新插回 →
   客户端 `pool.restore(rows)` + `reload()`。

> **为什么请求必须走批量端点**：单把 `DELETE /…/:id` 与批量 `POST /bulk` 今天返回体不同
> （`{id}` vs `{affected,missing}`），客户端为「1 把」和「N 把」写两条分支，是 F-4/F-5 这类偏差的温床。
> 统一走 `/bulk` 后，「删除」在客户端只有一条路径，`batchId` 永远存在。单把 `DELETE /…/:id` **保留**
> （脚本/旧客户端兼容），只是控制台不再使用它。

### 3.3 回收站：数据与生命周期

新表 `credential_trash`（DDL 见 §6）。生命周期：

| 阶段 | 动作 | 谁做 |
|---|---|---|
| 写入 | 与硬删除**同一个事务**：先按本批 ids 清掉同 id 的旧快照，再写整行 JSON 快照 + `batch_id` + `expires_at = now + TRASH_TTL_MS` | `pushTrash` |
| 读取 | 只允许按 `batch_id` 或显式 `ids`，且必须 `provider_id` 匹配 | `restoreCredentials` |
| 恢复 | 事务内：`INSERT INTO provider_credentials (…) VALUES (…)`（列名写死）→ 删回收站行 → 写 `restored` 事件 | `restoreCredentials` |
| 过期 | `expires_at <= now` 的行在**下一次删除或撤销事务**里被 `DELETE`；过期的快照**不可恢复**（`reason:'expired'`） | `purgeExpiredTrash` |

> **v2 修订（R-05 / R-06）**：
> ① v1 只在「删除事务」里清理过期行。若一段时间没人删除，过期密文就会长期滞留，与 §1.4 与 R-2
> 承诺的「密文只多留 24 h」不符。因此 `purgeExpiredTrash` **同时**在 `restoreCredentials` 开头执行，
> 并把保留期口径改成诚实的表述：**≤24 h，并在下一次删除 / 撤销时兜底清理**（不做硬保证）。
> 之所以仍然**不新增定时器**：仓库的硬约定是「巡检那条 60 s 心跳是唯一定时器来源」，为本功能
> 再开一个定时器不值得；真要硬保证，扩展点是接进那条心跳，而不是这里。
> ② `credential_trash.id` 是 `PRIMARY KEY`，而「删除 → 撤销失败（`already_present` / `pool_full` /
> `corrupt`）→ 用户再删同一行」是可达路径：旧快照仍在，`INSERT` 会撞主键并把**整条删除事务**
> 打回（连带 §3.2 的硬删除一起失败）。所以 `pushTrash` 必须先清同 id 旧快照再插入（同一语句或
> `INSERT OR REPLACE` 皆可），并由 AC-17 钉住。

`TRASH_TTL_MS = 24 * 60 * 60 * 1000`（`validation.ts`，**不做成环境变量**：运维不需要调它，
而做成 env 会立刻引出「设为 0 就是把撤销关掉」这种无人测试的分支）。

**为什么快照用整行 JSON（而 `key_enc` / `key_fingerprint` 单独成列）**：`provider_credentials` 现有 26 列，
`ADDITIVE_COLUMNS`（`db.ts:458`）还在增长。逐列复制快照会在**下一次加列**时静默漂移——恢复出来的行少一列
默认值，而没有任何测试会红。整行 JSON 的好处是「写进去什么，原样回来什么」，加列零成本。
唯一例外是**与密钥材料有关的两列**（`key_enc`、`key_fingerprint`）：它们必须是真实列，否则
`rotate-encryption-key.mjs` 的列扫描看不见它们，密钥轮换后回收站里的密文永久不可解（§6.1）。
代价与约束：

- `pushTrash` 只接受 `CredentialRow`（有类型的行对象），不接受手搓对象；写入时把
  `key_enc`/`key_fingerprint` 提到列上，其余列序列化进 `payload`；
- `restoreCredentials` 用 `parseTrashRow` 逐字段校验并按**写死的列名**插入，未知字段被忽略、
  缺字段用该列默认值（`NULL`/`0`）；`id`/`provider_id`/`key_enc`/`key_fingerprint` 缺失或 `payload`
  不是合法 JSON → 判 `corrupt` 并丢弃该行（不抛 500，逐条报告）。

### 3.4 恢复（restore）的语义与冲突

一个端点两种寻址，互斥：

```jsonc
// A. 撤销一次删除（首选，一次点击 = 一次请求）
{ "batchId": "9f2c…" }

// B. 恢复明确的行（脚本 / 排障；≤ 500）
{ "ids": ["c1…", "c2…"] }
```

响应恒 `{data:{restored, failed:[{id, reason}]}}`：

| reason | 何时 | 客户端文案 |
|---|---|---|
| `not_found` | 回收站没有这行（已过期清理、provider 已删导致级联清理、或从未删除） | 该行已不在回收站 |
| `expired` | `expires_at <= now` | 超过 24 h，无法撤销 |
| `already_present` | 池里已有同 id 或同 `key_fingerprint` 的行（用户在此期间重新导入了同一把 Key） | 这把 Key 已经回到池里 |
| `pool_full` | `countCredentials + 1 > PROVIDER_CREDENTIALS_MAX` | 池子已满 |
| `corrupt` | 快照缺关键字段 | 快照不可用 |

> **v2 修订（R-04）**：v1 还有一个 `provider_missing`。它**不可达**，已删除：`restore/route.ts` 走
> `withAdmin` + provider 守卫，provider 不存在时直接 404（§5.3 即如此规定）；而 `credential_trash.provider_id`
> 带 `ON DELETE CASCADE`（§6.1），provider 被删时回收站行同时消失，只可能命中 `not_found`。
> 为一个永远不发生的分支保留枚举成员与文案，违反 `CLAUDE.md` §五「不要为『理论上不会发生』的分支写防御」。

**状态码**：body 非法 → 400；provider 不存在 → 404；其余**恒 200**，部分成功也 200——
撤销 5 把里有 1 把因池满失败，是「4 成功 1 失败」而不是整体失败，客户端逐条提示。
**绝不**因为一行失败而回滚整批（用户按的是 Undo，不是原子事务）。

**与唯一索引的关系**：`provider_credentials` 有 `UNIQUE (provider_id, key_fingerprint)`。硬删除释放了它，
所以恢复时要么成功、要么撞上 `already_present`——这正是我们想要的语义（同一把 Key 不允许两份）。
恢复用 `INSERT` 而不是 `INSERT OR REPLACE`：**绝不**允许恢复覆盖池里已有的行。

**事件**：新增 `CredentialEventKind = 'restored'`（**五处**同步：`src/lib/types.ts:217-231`、`events.ts:16-30`、
`src/components/console/credential-types.ts:298-311`、`api/credential-ops.ts:46-60`、
`credential-copy.ts:208-222` —— **v2 修订（R-07）**：v1 只列了四处，漏了客户端的联合类型本身）。
撤销在时间线上必须留下痕迹，否则「这把 Key 曾经消失过 3 秒」这件事只存在于浏览器的一个 toast 里。

### 3.5 `status=failed`：一次 SQL，两处真相

**服务端（唯一真相）**——`repository.ts`：

```ts
/** 判定为「测试不通过」的健康值：死 Key、没余额、以及探针判定为 error 的。 */
export const FAILED_HEALTH: readonly CredentialHealth[] = ['invalid', 'exhausted', 'error'];
```

`CREDENTIAL_STATUS_FILTERS`（`repository.ts:307-317`）追加 `'failed'`，`statusCondition` 追加：

```ts
case 'failed':
  // 故意不含 rate_limited（429 自愈，30 s–2 h）；故意不加 enabled = 1 —— 巡检自动停用的
  // 死 Key 正是最该被一键清掉的那批。
  return { sql: healthList(FAILED_HEALTH), params: [] };
```

因为 `buildFilter`（`repository.ts:469-486`）是列表、`/ids`、`/export`、`countFilteredCredentials`、
bulk 的 `resolveScope` 的**唯一** WHERE 来源，这一行改动让五条路径同时具备 `failed` 语义，无需任何调用点改动。

**为什么排除 `rate_limited`**：`problem` 现有四值里含 `rate_limited`（`PROBLEM_HEALTH`）。限流会在
30 s（首犯）/ 2 min / 5 min（重犯）/ 30 min–2 h（限流阶梯）后自愈，把限流中的好 Key 一键删掉是**不可逆**的
数据损失。`problem` 保持现状（它是「看一眼」的筛选），`failed` 才是「可以删」的筛选，
两者的差别必须在文案上讲清楚（§7）。

**为什么包含 `error`**：`error` 来自探针的**状态码/传输层**判定（408/5xx/超时，`health.ts:190`）。
上游抖动会给一大批好 Key 打上 `error`，所以它**可以**被删，但**必须让人先看见分项计数**
（§3.6 的 `breakdown`）+ 打字确认。这条取舍写进 §9 风险表。

**`breakdown`（一条 SQL，共用同一个 WHERE）**：

```sql
SELECT COALESCE(SUM(CASE WHEN health = 'invalid'   THEN 1 ELSE 0 END), 0) AS invalid,
       COALESCE(SUM(CASE WHEN health = 'exhausted' THEN 1 ELSE 0 END), 0) AS exhausted,
       COALESCE(SUM(CASE WHEN health = 'error'     THEN 1 ELSE 0 END), 0) AS error
  FROM provider_credentials WHERE <buildFilter(...)>
```

由 `/ids` 在 `status === 'failed'` 时一并返回（`CredentialIdScope.breakdown?`，可选字段，
其他筛选不查这条 SQL，因此零额外成本）。三项之和恒等于 `total`（同一个 WHERE），这一点必须由测试钉住。

**客户端**（`credential-types.ts`）：

- `CredentialStatusFilter` 追加 `'failed'`；`CREDENTIAL_STATUS_FILTERS`（常驻分段）追加 `'failed'`
  → 工具栏出现第 5 个 tab；`CREDENTIAL_ALL_STATUS_FILTERS`（URL 白名单）追加 `'failed'`
  → `?status=failed` 不再被 `parsePoolUrl` 静默降级为 `all`（**S-9 是本轮最容易踩的坑**）。
- `credential-pool-state.ts:285-303` 的 `matchingTotal` 对 `failed` 返回 `null`（摘要里没有这一格），
  页面改用列表响应的 `total`（`PoolListState.total` 已存在），不新增计数请求。
- `credential-view.ts` 新增纯函数 `isFailedCredential(c)`（`health ∈ FAILED_HEALTH`），供本地断言/文案用。

### 3.6 一键清掉失败键：id 从哪来、作用域给谁

**入口 A：检测横幅（「刚测完，立刻清」）**

`TestQueueBanner` 在运行结束后、`failedIds.length > 0` 时，紧挨 **Retest failed (N)** 增加
**Delete failed (N)**（`variant="danger"`、`size="sm"`、`leftIcon={<Trash2/>}`）。

N 与 ids **不是** `summary.failedIds` 直接拿来用，必须先过一道判定（**这是本设计最容易做错的一步**）：

```ts
/**
 * 「拿到了判定、且判定为失败」的 Key —— 一键清理的**唯一**作用域来源。
 *
 * 不能用 summary.failedIds 去查 queue.latestResults：那张 Map 跨运行累积、从不清空
 * （use-credential-test-queue.ts:117 `new Map([...current, ...results])`），而「我们自己的
 * 探测请求失败了」（网络错误 / 409 在途 / 会话过期）settle 时**不带** result
 * （credential-test-queue.ts:181）。拿它当过滤器，上一轮判定为 invalid、本轮因网络错误
 * 没拿到判定的 Key 会被误判成「有判定」而被删掉 —— 删掉的是一把好 Key。
 *
 * 判定只在 settle 现场可见（event.result 在场），所以归约必须发生在运行内，不跨运行。
 */
export function decisiveFailures(events: readonly QueueItemEvent[]): string[] {
  return events
    .filter(
      (event) =>
        event.state === 'failed' &&
        event.result !== undefined &&
        !event.result.inconclusive,
    )
    .map((event) => event.id);
}
```

**落点与调用链（v2 修订，R-01）**：这条规则由 `credential-test-queue.ts` 的 `decisiveFailures`
纯函数实现（零依赖），由 `QueueRun.settle()` 在**事件现场**调用并把结果累积进
`QueueSummary.decisiveFailedIds`（新增字段，见 §6.2）；`usePoolController` 只读
`summary.decisiveFailedIds`，**不再**碰 `queue.latestResults`。

- 横幅按钮上的 N = `summary.decisiveFailedIds.length`；
- `Retest failed (N)` 仍用 `summary.failedIds`（那是「重试这些」，包含没有判定的也合理）；
- 被剔除的数量 = `failedIds.length - decisiveFailedIds.length`，在对话框里作为一行说明出现：
  `M could not be tested and are left alone.`；
- 建议项（R-11，不阻断）：`use-credential-test-queue.ts` 的 `start()` 顺手把 `latestResults`
  清空——它今天跨运行累积，会让表格上的「Inconclusive」标记挂着上一轮的结论。这一条与本 Bug
  无关，修好 R-01 后不影响正确性。

**入口 B：筛选到 `Failed tests` 时（「事后清理」）**

`CredentialToolbar` 的 actions 区在 `status === 'failed'` 时出现
**Delete failed (N)**，N 取 `pool.total`（列表 `total`，即服务端计数，覆盖未加载的行）。

点击后统一进入 `requestDeleteFailed()`：

1. `await listCredentialIds(providerId, { status: 'failed', search: pool.filters.search })`
   → `{ids, total, truncated, breakdown}`；
2. `total === 0` → toast `No failed keys in this view`（`tone:'info'`），不发删除；
3. `truncated === true` → 作用域降级为**显式 ids**（`scope = null`，逐 500 分批），并在对话框里说明
   「only the first 2000 are selected」；
4. 否则打开确认对话框，`scope = { filter: {status:'failed', search}, expectedTotal: total }`
   （服务端在确认期间发现匹配数变了 → `409 scope_changed`，**零修改**，客户端把实际数量显示出来）。

**两个入口共用**的确认对话框（`PoolConfirm.kind === 'delete'`）在 `source: 'failed-filter' | 'failed-run'`
时额外渲染分项计数（有 `breakdown` 时）：`42 dead · 8 out of credit · 3 errors`，并在
`wouldEmptyPool(...)` 为真时显示最后一把钥匙的警告。打字确认规则不变：
`deleteGuardPhrase(count, filterWide)` —— 1–19 把且非筛选范围时不要求打字，其余一律要求 `DELETE <n>`。

> **注意**：一键清理**永远不会**使用「当前勾选」作为作用域。如果用户恰好勾了几行，那与「清掉全部失败」无关。
> 因此 `deleteKeys` 的作用域必须由调用方显式给出（§3.7），不能从 `pool.matchScope` 里偷偷推断
> ——今天 `deleteKeys` 正是这么推断的（`use-credential-actions.ts:266-281` 的 `scopeOf(poolRef.current)`），
> 这是一个真实的地雷。

### 3.7 客户端删除流程（重写）

**目标形态**（`use-credential-actions.ts` 重写 `useRemovals` / 删除 `useDeferredDelete`）：

```ts
export interface DeleteOutcome {
  ok: boolean;
  affected: number;
  missing: readonly string[];
  batchId: string | null;
}

/** 立即删除；作用域由调用方显式给出（null = 只用 ids）。 */
deleteKeys: (ids: readonly string[], scope: CredentialBulkScope | null) => Promise<DeleteOutcome>;
```

实现要点（逐条可核）：

1. **先请求，后移除**：`const result = await applyBulk(providerId, 'delete', {ids, scope});`
   成功才 `removeAndDeselect(new Set(deletedIds))` + `void refreshSummary()`。不再有乐观移除。
2. **`missing` 必须被说出来**：`affected === 0` → toast `Nothing was deleted`（`tone:'warning'`）；
   `missing.length > 0` → toast 的 `description` 追加 `N were already gone.`。
3. **Undo 走服务端**：`batchId !== null` 时挂 `action: {label: UNDO_LABEL, onAction: () => void undo(batchId, rows)}`，
   `durationMs: UNDO_DELETE_MS`（8000）。`undo()` 发 `restoreCredentials(providerId, {batchId})`：
   成功 → `pool.restore(rows)`（行回到原来的位置，按 `position` 排序）+ `reload()` + toast
   `describeRestored(restored)`；失败 → `toast.push(failureToast('The keys could not be restored', …))`，
   **绝不**在恢复失败时把行放回表格（那会让 UI 与服务端再次分叉）。
4. **8 秒到点什么都不做**：删除早就完成了；`UNDO_DELETE_MS` 只控制 toast 的存活时间。
   如果 8 秒后用户还想撤销，可以再点一次删除前的同一批 Key —— 但**没有**任何地方承诺这一点；
   回收站的 TTL 是 24 h，是给「撤销按钮已经消失」的情况兜底的。
5. **删除失败不假装成功**：`applyBulk` 抛错 → 行**留在原地**（因为从未移除），
   toast 报错；`409 scope_changed` 额外 `clearSelection()` + `reload()`（把服务端真值拉回来）。
6. **`deferred-delete.ts` 删除**，替换为 `providers/undo-delete.ts`，只保留三件事：
   `canUndoDelete(count, filterWide)`、`deleteGuardPhrase(count, filterWide)`、
   `createUndoOffers({setTimer, clearTimer, windowMs})`（打开/取用/过期的纯逻辑，可注入时钟）。
   `canDeferDelete` 这个名字连同「延迟发送」的语义一起消失——**留一个语义已变的旧名字比删掉更危险**。
7. **`keepalive` 的整条管线一并删除**（它不是「顺手留着」的通用能力，它今天只为延迟补发存在）：
   `api/credentials.ts` 的 `BulkOptions.keepalive`、`api/transport.ts` 的
   `AdminRequestOptions.keepalive` 与 `fetchResponse` 里的透传、`deferred-delete.ts` 的
   `DeleteCommitOptions`。删除后 `transport.ts` 的注释里那句「64 KiB」说明也一并删掉。
   保留它就是留下一段**只为已删除机制服务**的僵尸代码（`CLAUDE.md` §四明确禁止）。
8. **筛选作用域的 ids 要显式带回来**：`deleteKeys(ids, scope)` 的 `ids` 必须来自「将要删的那一批」
   （`/ids` 的返回或勾选），因为筛选作用域下服务端会重新解析 `filter`——客户端用它做本地移除与 Undo 的行快照。
   若 `scope !== null` 且服务端 `affected !== ids.length`（说明确认期间池子变了但恰好数量相同），
   以服务端 `affected` 为准并 `reload()`，不做本地猜测。

**`PoolConfirm` 的形状**（`PoolDialogs.tsx`）：

```ts
{
  kind: 'delete';
  ids: readonly string[];
  label: string | null;
  source: 'row' | 'selection' | 'failed-filter' | 'failed-run';
  /** 1–19 且非筛选：不要求打字，给 Undo；其余一律 DELETE <n>。 */
  undo: boolean;
  filterWide: boolean;
  scope: CredentialBulkScope | null;
  breakdown: CredentialFailureBreakdown | null;
}
```

`onConfirm` 全部走 `actions.deleteKeys(ids, scope)`；`defer` 分支（`PoolDialogs.tsx:88-98`）删除。

### 3.8 开关写失败与「写后对账」

服务端已被证明不会丢写（F-10）。所以这一节修的是**可见性**，不是写路径：

1. `useCredentialActions` 增加 `writeErrors: ReadonlyMap<string, string>`（id → 消息）。
   `toggleEnabled` 失败时 `writeErrors.set(id, describeApiFailure(error))`，成功时删除该键。
2. **失败即回读**：失败分支除回滚外再 `reload()` 一次（一次首页请求）。理由：回滚用的是**点击前的快照**，
   如果这期间别的写（批量启用、巡检自动停用）落地了，快照已经不是真值。
3. **行上留痕**：`CredentialRow` 在 `writeErrors.has(id)` 时于状态列后追加
   `<Badge tone="danger">Not saved</Badge>`，`title` 与 `aria-describedby` 指向错误正文；
   `Switch` 已有 `describedBy` 属性（`Switch.tsx:20,42,63`），复用它，**不新增组件**。
   屏幕阅读器因此能读到「Not saved」而不是只在 4 秒的 toast 里闪过。
4. `useTestRunner` 的单把测试失败文案不变（那是探针结果，不是写失败）。

### 3.9 返回页面重读

`usePoolLoader` 增加两个 ref 与一个监听：

```ts
lastReadAt  // 每次 first-page-loaded 时 stamp
lastWriteAt // 导出 noteWrite()，由删除/开关/元数据写成功后调用

export function shouldRereadOnReturn(input: {
  lastReadAt: number; lastWriteAt: number; persisted: boolean;
}): boolean {
  if (input.persisted) return true;   // bfcache 恢复：DOM 是快照，必须重读
  return input.lastWriteAt > input.lastReadAt;
}
```

- 监听 `window.pageshow`（`event.persisted === true` 即 bfcache 恢复）与
  `document.visibilitychange`（变回 `visible` 时）。命中则 `reload()`（一次请求）。
- 没有写过就**不发请求**（避免每次切标签页都打一次 API）。
- 纯函数 `shouldRereadOnReturn` 放 `credential-view.ts`，单测直接钉住三种组合。
- **v2 修订（R-13，Right-sizing）**：`pageshow(persisted)` 是**必需**的（bfcache 恢复时 DOM 是快照，
  不重读就一定显示旧数据）；`visibilitychange → visible` 只是加分项，超出用户诉求（投诉是「刷新后
  不生效」）。若 WP-5 排期紧张，先只做 `pageshow`——AC-13 已按「至少 persisted 必须过」措辞。

### 3.10 「假成功」的三种形态与修正

| 形态 | 今天 | 本轮 |
|---|---|---|
| 删除根本没发（8 s 窗口内刷新） | 界面上已消失，服务端未动 | 立即发送；UI 后移除 |
| `affected: 0` / `missing > 0` 仍报成功 | `describeBulkDone('delete', 0)` → `0 keys deleted` + `success` | `Nothing was deleted`（warning）+ `N were already gone` |
| 写失败只靠 toast | 4 秒后无痕 | 行内 `Not saved`（可读）+ 服务端真值回读 |

---

## 4. 文件 / 模块改动计划

> 路径相对仓库根。★ = 新建，✎ = 修改，✗ = 删除。

### 4.1 服务端

| # | 文件 | 动作 | 意图（一行） |
|---|---|---|---|
| 1 | `src/lib/db.ts` | ✎ | `SCHEMA_DDL` 追加 `credential_trash` 表与 `idx_credential_trash_batch` / `idx_credential_trash_expiry` 两条索引（幂等） |
| 2 | `src/lib/provider-credentials/validation.ts` | ✎ | 新增 `TRASH_TTL_MS`、`TRASH_RESTORE_MAX`；改写 `UNDO_DELETE_MS` 的注释（它现在只控制撤销按钮的存活时间） |
| 3 | `src/lib/provider-credentials/trash.ts` ★ | 新建 | 回收站的写/读/删/清理：`newBatchId` / `pushTrash`（**先清同 id 旧快照再插入**）/ `purgeExpiredTrash`（删除**与撤销**两处调用）/ `listTrash` / `dropTrash` / `parseTrashRow` |
| 4 | `src/lib/provider-credentials/repository.ts` | ✎ | `FAILED_HEALTH`；`statusCondition` 增加 `case 'failed'`；`CREDENTIAL_STATUS_FILTERS` 追加 `'failed'`；`CredentialIdScope.breakdown`；`countFailureBreakdown` |
| 5 | `src/lib/provider-credentials/crud.ts` | ✎ | `deleteCredential` 返回 `{deleted,batchId}` 并写回收站；`applyBulk('delete')` 前取整行快照；`BulkResult.batchId`；新增 `restoreCredentials`；`existingRows`（**注意**：不是从零新增，`existingIds`（`crud.ts:394-406`）已是同形的分块 `SELECT id … WHERE provider_id = ? AND id IN (…)`，只需把投影从 `id` 扩成 `*`，不要另写一套分块逻辑） |
| 6 | `src/lib/provider-credentials/index.ts` | ✎ | `export * from './trash'` |
| 7 | `src/lib/provider-credentials/events.ts` | ✎ | `EVENT_KINDS` 追加 `'restored'` |
| 8 | `src/lib/types.ts` | ✎ | `CredentialEventKind` 追加 `'restored'`；新增 `CredentialRestoreReport`、`CredentialRestoreFailureReason` DTO |
| 9 | `src/app/api/admin/providers/[id]/credentials/[credentialId]/route.ts` | ✎ | `DELETE` 返回 `{id, batchId, restorableUntil}`；适配新返回值 |
| 10 | `src/app/api/admin/providers/[id]/credentials/restore/route.ts` ★ | 新建 | `POST` 撤销/恢复（`withAdmin` + `parseJsonBody` + `guardCredentials`） |
| 11 | `src/app/api/admin/providers/[id]/credentials/ids/route.ts` | ✎ | 文档化 `breakdown`（代码不变，`jsonResponse({data: scope})` 自动透传） |

### 4.2 控制台

| # | 文件 | 动作 | 意图（一行） |
|---|---|---|---|
| 12 | `src/components/console/credential-types.ts` | ✎ | **`CredentialEventKind` 联合追加 `'restored'`（v2 修订 R-07：这是第 5 个同步点，v1 漏了）**；筛选类型/两个白名单追加 `'failed'`；`CredentialFailureBreakdown`、`CredentialIdScope.breakdown`、`CredentialRestoreReport`；`BULK_IDS_MAX`/`UNDO_DELETE_*` 注释更新 |
| 13 | `src/components/console/credential-copy.ts` | ✎ | `FILTER_LABELS.failed`、`describeFailedBreakdown`、`describeNothingDeleted`、`describeMissing`、`describeDeletedWithUndo`、`describeRestored`、`NOT_SAVED_BADGE`、`NOT_SAVED_HINT`、`describeRestoreFailure`；`EVENT_KIND_LABELS.restored` |
| 14 | `src/components/console/credential-view.ts` | ✎ | `isFailedCredential`、`shouldRereadOnReturn`（两个纯函数） |
| 15 | `src/components/console/credential-test-queue.ts` | ✎ | `decisiveFailures(failedIds, latestResults)` 纯函数 |
| 16 | `src/components/console/api/credentials.ts` | ✎ | `deleteCredential` 返回 `{id,batchId}`；`bulkCredentials` 返回 `batchId`；新增 `restoreCredentials`；删除不再需要的 `BulkOptions.keepalive` |
| 17 | `src/components/console/api/transport.ts` | ✎ | 删除只为延迟补发存在的 `keepalive` 选项与透传（僵尸代码） |
| 18 | `src/components/console/api/credential-ops.ts` | ✎ | `listCredentialIds` 读 `breakdown`；`EVENT_KINDS` 追加 `'restored'` |
| 19 | `src/components/console/api/index.ts` | ✎ | 转出 `restoreCredentials` |
| 20 | `src/components/console/providers/undo-delete.ts` ★ | 新建 | `canUndoDelete` / `deleteGuardPhrase` / `createUndoOffers` |
| 21 | `src/components/console/providers/deferred-delete.ts` | ✗ | 删除（语义已变，不留旧名字） |
| 22 | `src/components/console/providers/use-credential-actions.ts` | ✎ | `deleteKeys(ids, scope)` 立即发送 + `DeleteOutcome`；`useUndoDelete` 走 `restore`；`writeErrors` + 失败回读 |
| 23 | `src/components/console/providers/use-credential-pool.ts` | ✎ | `noteWrite()`、`lastReadAt/lastWriteAt`、`pageshow`/`visibilitychange` 重读；`restore` 保持公开 |
| 24 | `src/components/console/providers/use-pool-controller.ts` | ✎ | `requestDeleteOf` 不再延迟；新增 `requestDeleteFailed`、`deletableFailedCount`、`failedBreakdown` |
| 25 | `src/components/console/providers/PoolDialogs.tsx` | ✎ | `PoolConfirm` 新形状；`DeleteConfirm` 显示 breakdown / could-not-test 说明；删除 `defer` 分支 |
| 26 | `src/components/console/providers/TestQueueBanner.tsx` | ✎ | `onDeleteFailed` + `deleteFailedCount` 按钮（Retest failed 右侧） |
| 27 | `src/components/console/providers/PoolListCard.tsx` | ✎ | 把 `onDeleteFailed` 接到 `TestQueueBanner`；工具栏透传 `onDeleteFailed` |
| 28 | `src/components/console/providers/CredentialToolbar.tsx` | ✎ | `status === 'failed'` 时渲染 `Delete failed (N)` |
| 29 | `src/components/console/providers/CredentialTable.tsx` | ✎ | `writeErrors` 入参 → 状态列 `Not saved` 徽标 + `Switch describedBy` |
| 30 | `src/components/console/providers/SelectionBar.tsx` | ✎ | `Delete` 按钮的 hint 文案改为「立即删除」（无行为变化） |

### 4.3 测试与文档

| # | 文件 | 动作 | 意图 |
|---|---|---|---|
| 31 | `tests/unit/provider-credentials/trash.test.ts` ★ | 新建 | 回收站写入/恢复/TTL/冲突/分批 |
| 32 | `tests/unit/provider-credentials/restore-api.test.ts` ★ | 新建 | `POST …/restore` 的 400/404/200 + 部分成功 |
| 33 | `tests/unit/provider-credentials/failed-filter.test.ts` ★ | 新建 | `status=failed` 的 SQL 语义（含/不含 rate_limited）、`breakdown` 求和 |
| 34 | `tests/unit/provider-credentials/crud.test.ts` | ✎ | `deleteCredential` 新返回值；`bulk delete` 落回收站 |
| 35 | `tests/unit/provider-credentials/api.test.ts` | ✎ | `DELETE` 返回体新增字段 |
| 36 | `tests/unit/provider-credentials/ops-api.test.ts` | ✎ | `status=failed` 的 `/ids` + bulk 删除 + `409` |
| 37 | `tests/unit/provider-credentials/bulk-filter.test.ts` | ✎ | `failed` 作用域 |
| 38 | `tests/unit/provider-credentials/events.test.ts` | ✎ | `deleteCredential` 返回值 + `restored` 事件 |
| 39 | `tests/unit/provider-credentials/rotate-key.test.ts` | ✎ | 新增「删除 → 轮换密钥 → 从回收站恢复成功」用例（§9 R-5） |
| 40 | `tests/ui/credential-undo-delete.test.ts` | ✎（重写） | 新语义：立即发送 + 服务端 Undo + 过期取用 |
| 41 | `tests/ui/credential-failed-cleanup.test.ts` ★ | 新建 | `decisiveFailures`、一键清理的三种作用域、0 个不发请求 |
| 42 | `tests/ui/credential-write-integrity.test.ts` ★ | 新建 | `Not saved`、失败回读、`shouldRereadOnReturn`、假成功文案 |
| 43 | `tests/ui/credential-pool-panel.test.tsx` | ✎ | 删除流程断言（不再有 8 s 延迟）；横幅新按钮 |
| 44 | `tests/ui/credential-client.test.ts` | ✎ | `deleteCredential`/`bulkCredentials`/`restoreCredentials` 的形状；`keepalive` 断言删除 |
| 45 | `scripts/rotate-encryption-key.mjs` | ✎ | `SEALED_COLUMNS` 追加一条 `{ table:'credential_trash', column:'key_enc', labelColumn:'label', fingerprint:{ column:'key_fingerprint', prefix:'credential:' } }` —— **v2 修订（R-03）**：覆盖的是**真实列** `key_enc`/`key_fingerprint`，不是 `payload`（v1 此行与 §6.1 矛盾） |
| 45b | `tests/unit/provider-credentials/rotate-key.test.ts` | ✎ | **v2 新增（R-03）**：`:387-392` 把 `SEALED_COLUMNS` 的完整清单**逐项 pin 死**（`expect([...declared].sort()).toEqual([...])`），新增一条必须把它同步成 5 项，否则必红。v1 的文件计划漏了这条测试 |
| 46 | `README.md` | ✎ | §6.11「批量操作与撤销」改写：立即删除 + 24 h 回收站 + 一键清理失败 Key |
| 47 | `.claude-index/index.md` | ✎ | 「regenerate index」（新表、新端点、新模块） |

---

## 5. 接口设计

### 5.1 REST（全部 `withAdmin`，统一信封）

| 方法 | 路径 | 变化 | 说明 |
|---|---|---|---|
| `POST` | `/api/admin/providers/{id}/credentials/bulk` | **+`batchId`** | `action:'delete'` 时响应 `{affected, missing, batchId}`；`filter` 仍必须带 `expectedTotal` |
| `POST` | `/api/admin/providers/{id}/credentials/restore` ★ | 新建 | `{batchId}` 或 `{ids}` → `{restored, failed[]}` |
| `DELETE` | `/api/admin/providers/{id}/credentials/{credentialId}` | **+字段** | `{id, batchId, restorableUntil}`；语义不变（404 = 不在该池）。**注（v2 · R-14）**：`restorableUntil` 必须由服务端按 `now + TRASH_TTL_MS` **现算**（或直接回 `expires_at`），不要写成常量或 ISO 硬编码 |
| `GET` | `/api/admin/providers/{id}/credentials?status=failed` | **+枚举值** | 与其它筛选完全同形 |
| `GET` | `/api/admin/providers/{id}/credentials/ids?status=failed` | **+`breakdown`** | `{ids, total, truncated, breakdown:{invalid,exhausted,error}}` |

### 5.2 DTO

```ts
// src/lib/types.ts（服务端）与 src/components/console/credential-types.ts（控制台）同步
export interface CredentialFailureBreakdown {
  invalid: number;
  exhausted: number;
  error: number;
}

export type CredentialRestoreFailureReason =
  | 'not_found' | 'expired' | 'already_present' | 'pool_full' | 'corrupt';

export interface CredentialRestoreReport {
  restored: number;
  failed: Array<{ id: string; reason: CredentialRestoreFailureReason }>;
}
```

`CredentialPublic` **不新增字段**（回收站的东西一件都不进 DTO）。

### 5.3 错误与状态码

| 情况 | 状态 | 正文 |
|---|---|---|
| body 既无 `batchId` 也无 `ids`，或两者都给 | 400 | `provide exactly one of batchId or ids` |
| `ids` 超过 500 | 400 | `ids must contain at most 500 entries` |
| provider 不存在 | 404 | `provider not found` |
| 部分/全部行恢复失败 | 200 | `{restored, failed:[…]}` |
| bulk `filter` 匹配数变了 | 409 | `{error:{message, code:'scope_changed', actual}}`（**不变**） |

---

## 6. 数据模型

### 6.1 新表 `credential_trash`（`db.ts` 的 `SCHEMA_DDL` 内）

```sql
CREATE TABLE IF NOT EXISTS credential_trash (
  id TEXT PRIMARY KEY,                 -- 与被删除的 provider_credentials.id 相同
  provider_id TEXT NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,              -- 一次删除 = 一个批次；Undo 按它寻址
  label TEXT NOT NULL,                 -- 只为人读的排障用（事件/日志里不涉及）
  key_enc TEXT NOT NULL,               -- 密文原样复制：必须是**真实列**（见下）
  key_hint TEXT NOT NULL,              -- 掩码
  key_fingerprint TEXT NOT NULL,       -- HMAC，必须是**真实列**（轮换时要重算）
  payload TEXT NOT NULL,               -- 其余列的整行快照 JSON（**不含** key_enc / key_fingerprint）
  deleted_by TEXT NOT NULL,            -- 与 credential_events.actor 同口径（admin:<id> / system:*）
  deleted_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL          -- deleted_at + TRASH_TTL_MS
);

CREATE INDEX IF NOT EXISTS idx_credential_trash_batch
  ON credential_trash (provider_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_credential_trash_expiry
  ON credential_trash (expires_at);
```

- **无 `ADDITIVE_COLUMNS` 变更、无既有表改动**：旧库启动时 `CREATE TABLE IF NOT EXISTS` 自动补上，
  不需要迁移脚本，也不需要停机。
- **为什么 `key_enc` / `key_fingerprint` 是两个真实列，而不是塞进 `payload`**：
  `scripts/rotate-encryption-key.mjs` 的 `SEALED_COLUMNS`（`rotate-encryption-key.mjs:37-47`）按
  **表名 + 列名**工作，并且 `rotate-key.test.ts` 会扫描 `SCHEMA_DDL` 里的每一个 `*_enc` 列，
  发现它不在清单里就红。把密文塞进 JSON 会让轮换脚本**看不见它**：`ENCRYPTION_KEY` 一换，
  回收站里的密文永远解不开，「撤销」静默失效，而没有任何测试会红。改成真实列后，只需在
  `SEALED_COLUMNS` 加一条（含 `fingerprint: {column:'key_fingerprint', prefix:'credential:'}`，
  与 `provider_credentials` 完全同形），轮换、指纹重算、DDL 扫描三件事全部自动覆盖。
- **隐私口径**：回收站只存 `key_enc`（AES-256-GCM 密文）与 `key_hint`（掩码），明文永不落库；
  `GET /credentials/**` 的任何响应都不返回回收站内容。
- **保留期**：`TRASH_TTL_MS = 24 h`，由**下一次删除或撤销事务**清理；`restore` 遇到过期行返回 `expired`。
  **v2 修订（R-05）**：口径写准确——是「≤24 h，并在下一次删除 / 撤销时兜底清理」，不是硬保证；
  v1 只在删除事务里清理，删完就不动池子的场景会让密文长期滞留。

### 6.2 内存/客户端形状

| 形状 | 位置 | 说明 |
|---|---|---|
| `DeleteOutcome {ok, affected, missing, batchId}` | `use-credential-actions.ts` | 删除的唯一出口形状 |
| `UndoOffer {token, ids, batchId}` | `providers/undo-delete.ts` | 撤销可用性的唯一凭据 |
| `writeErrors: ReadonlyMap<string, string>` | `CredentialActions` | id → 写失败消息（行内 `Not saved`） |
| `QueueSummary.failedIds` | 既有（`credential-test-queue.ts:52-59`） | 保持原义（含「没有拿到判定」的失败），供 **Retest failed** 与进度文案使用 |
| `QueueSummary.decisiveFailedIds` ★ | 新增（同上文件） | **v2 修订（R-01）**：只含「拿到判定且判定为失败」的 id，由 `QueueRun.settle()` 在事件现场用 `decisiveFailures` 归约累积；一键清理的**唯一**作用域来源 |

---

## 7. 控制台文案与交互（英文单语，逐条可核）

新增常量（`credential-copy.ts`）：

```ts
export const FILTER_LABELS: Record<CredentialStatusFilter, string> = {
  /* …既有… */
  failed: 'Failed tests',
};

export const NOT_SAVED_BADGE = 'Not saved';
export const NOT_SAVED_HINT =
  'The gateway did not accept this change. The row now shows what the server has.';

export const DELETE_FAILED_HINT =
  'Deletes every key whose last test failed: invalid, out of credit, or a probe error. '
  + 'Rate-limited keys are never included — they recover on their own.';

export function describeFailedBreakdown(b: CredentialFailureBreakdown): string {
  const parts: string[] = [];
  if (b.invalid > 0) parts.push(`${b.invalid} dead`);
  if (b.exhausted > 0) parts.push(`${b.exhausted} out of credit`);
  if (b.error > 0) parts.push(`${b.error} with errors`);
  return parts.length > 0 ? parts.join(' · ') : 'no failed keys';
}

export function describeNothingDeleted(): string {
  return 'Nothing was deleted — the keys had already gone. Reloading the list.';
}

export function describeMissing(missing: number): string {
  return `${countKeys(missing)} had already gone.`;
}

export function describeDeletedWithUndo(affected: number): string {
  return `${countKeys(affected)} deleted · Undo within ${UNDO_DELETE_MS / 1000} s`;
}

export function describeRestored(restored: number): string {
  return `${countKeys(restored)} restored`;
}

export function describeRestoreFailure(reason: CredentialRestoreFailureReason): string {
  switch (reason) {
    case 'expired':          return 'The undo window (24 h) has passed.';
    case 'already_present':  return 'That key is already back in the pool.';
    case 'pool_full':        return 'The pool is full, so the key was not restored.';
    case 'corrupt':          return 'The stored copy of that key is unreadable.';
    default:                 return 'That key is no longer in the trash.';
  }
}
```

交互逐一：

| 位置 | 变化 |
|---|---|
| 工具栏状态分段 | 第 5 个 tab `Failed tests`（badge 从列表 `total` 取；`matchingTotal` 对它返回 `null`） |
| 工具栏 actions | 仅当 `status === 'failed'`：`Delete failed (N)`（danger，`title={DELETE_FAILED_HINT}`） |
| 检测横幅 | 结束后 `failedIds` 非空：`Retest failed (N)` + **`Delete failed (N)`**（后者的 N 已剔除「未拿到判定」的） |
| 删除确认框 | 标题不变；`failed-*` 来源时多一行 `describeFailedBreakdown`；有被剔除项时多一行 `M could not be tested and are left alone.` |
| 删除成功 toast | `N keys deleted · Undo within 8 s` + `Undo` 动作；`missing > 0` 时 description 追加 `M had already gone.` |
| 删除零效果 | `Nothing was deleted — the keys had already gone.`（warning） |
| 行内写失败 | 状态列后 `Badge tone="danger"` → `Not saved`，`title`/`aria-describedby` = 失败原因 |
| 状态列 | 无变化（`describeCredentialStatus` 不动） |

---

## 8. 测试与验收

### 8.0 跑哪三条命令（v2 修订，R-02）

**`npx vitest run` 只跑 `tests/unit/**`。** 根配置 `vitest.config.ts:19` 的 include 只有
`['tests/unit/**/*.test.ts']`，全仓没有 workspace / projects 聚合；`tests/ui/**` 与
`tests/integration/**` 各自有独立配置（`tests/ui/vitest.config.ts:34-45`、`tests/integration/vitest.config.ts:40`），
**不**在任何单条命令的范围内。本轮新增/重写的 5 个测试文件里有 4 个落在 `tests/ui/`，
因此验收必须显式跑三套：

```bash
npx vitest run -c vitest.config.ts                                  # unit（provider-credentials/*）
npx vitest run -c tests/ui/vitest.config.ts                         # console（本轮的主战场）
npx vitest run -c tests/integration/vitest.config.ts                # scripts / 桩上游（受影响时）
npm run typecheck                                                   # tsc --noEmit
```

> 顺带记一条容易踩的约束：根配置的 glob 是 `*.test.ts`（不含 `.test.tsx`），所以**新增的 `.tsx`
> 测试文件必须放 `tests/ui/`**，放到 `tests/unit/` 下会一条都不执行。

### 8.1 单测矩阵（新增/改写）

| 文件 | 断言点 |
|---|---|
| `trash.test.ts` ★ | ①删除后回收站恰 1 行，`key_enc`/`key_fingerprint` 是真实列且 `payload` 里**不含**这两项；②`restore` 后 `id`/`position`/`label`/`expires_at`/`key_hint` 与删除前逐字段相同；③`expires_at` 到点后 `restore` → `expired` 且行仍能删除；④同一把 Key 在删除后被重新导入 → `restore` → `already_present`；⑤池满 → `pool_full`；⑥`purgeExpiredTrash` 只删过期行**，且在 `restore` 开头也被调用**（R-05）；⑦一次批量删除 → 一个 `batchId`，`restore{batchId}` 恢复全部；⑧`payload` 被破坏 → `corrupt` 且不影响同批其它行；⑨**同 id 二次入回收站不撞主键**：删除 → `restore` 失败（`pool_full`）→ 再删同一行仍成功（R-06） |
| `failed-filter.test.ts` ★ | ①`status=failed` 命中 invalid/exhausted/error，**不命中** rate_limited/ok/unknown；②自动停用（`enabled=0` + invalid）的行**命中**；③`breakdown` 三项之和 === `total`；④`search` 与 `failed` 交集正确 |
| `restore-api.test.ts` ★ | 400（两参数都给/都不给、>500 id）、404（provider 不存在）、200（部分成功报告）、401（非管理员）、403（member） |
| `crud.test.ts` ✎ | `deleteCredential` 返回 `{deleted:false}` 对别人的 Key；`{deleted:true,batchId}` 正常；`deleted` 事件仍在 |
| `ops-api.test.ts` ✎ | `/ids?status=failed` → `{ids,total,breakdown}`；`bulk delete` → `batchId`；`409` 零修改 |
| `credential-undo-delete.test.ts` ✎ | ①**立即**发送（`commit` 在 `open()` 返回前被调用一次）；②Undo 在窗口内拿到 `batchId`；③窗口过后 `take()` 返回 `null`（但删除早已完成）；④`deleteGuardPhrase` 规则不变 |
| `credential-failed-cleanup.test.ts` ★ | ①`decisiveFailures` 只收「有判定且判定为失败」的事件（`state:'failed'` 且 `result` 在场且 `!inconclusive`）；②**上一轮判定为 invalid、本轮因网络错误无判定的 Key 必须被剔除**（这是 R-01 的回归用例，用一份「旧 Map 里有它、本次事件里没有 result」的夹具钉住）；③`total===0` 不发请求；④`truncated` 时作用域降级为 ids；⑤正常时用 `{filter,expectedTotal}` |
| `credential-write-integrity.test.ts` ★ | ①失败后 `writeErrors` 有该 id；②成功后清空；③`affected:0` 用 warning 且文案是 `Nothing was deleted…`；④`shouldRereadOnReturn` 三种组合 |
| `credential-client.test.ts` ✎ | `deleteCredential`/`bulkCredentials`/`restoreCredentials` 的形状与 401 策略 |

### 8.2 既有测试迁移（**必须先做，否则红一片**）

| 测试 | 现在断言什么 | 迁移动作 |
|---|---|---|
| `tests/ui/credential-undo-delete.test.ts`（全域 8 条） | 「窗口内不发请求」「到点发一次」「flushAll 带 keepalive」「失败让行回来」 | **整文件重写**为「立即发一次 + `batchId` + Undo 取用/过期」。`flushAll`/`pending`/`onPendingChange` 三个 API 消失 |
| `tests/ui/credential-pool-panel.test.tsx` | 删除流程、横幅文案、`matchingTotal` | **v2 修正（R-08）**：该文件今天**没有**「8 s 延迟删除」的断言，所以这是「**补充**」而不是「改写」：新增「确认后恰好一次 `POST /bulk`」，横幅断言追加 `Delete failed` |
| `tests/unit/provider-credentials/crud.test.ts` | `deleteCredential(...)` 返回 `boolean`（`:91` 等） | 改 `.deleted`（**v2 修正 R-09**：v1 写的 `:162` 不是这条断言所在行，实施时以 `deleteCredential` 的实际调用点为准，别按行号硬改） |
| `tests/unit/provider-credentials/events.test.ts:73` | 同上 | 改 `.deleted` |
| `tests/unit/provider-credentials/api.test.ts:149-152` | `DELETE` 200/404 | 追加 `batchId`/`restorableUntil` 存在性 |
| `tests/ui/credential-client.test.ts:187` | 客户端 `deleteCredential` resolve `undefined` | 改为 `{id, batchId}` |
| `tests/ui/credential-bulk-filter.test.ts:221-223` | `deleteCredential('p1','c1')` / `{keepalive:true}` | 前者保留（只断请求路径），`keepalive` 分支随 `deferred-delete` 一起删除 |
| `tests/ui/credential-client.test.ts`（transport 段） | 断言 `keepalive` 被透传到 `fetch` | 随 `transport.ts` 的 `keepalive` 选项一起删除 |
| `tests/unit/provider-credentials/rotate-key.test.ts:371-394` | 把 `SEALED_COLUMNS` 的完整清单**逐项 pin 死**（`:387-392`） | **v2 新增（R-03）**：清单从 4 项变 5 项，同步改那条 `toEqual`，否则新增 `credential_trash` 后必红 |

### 8.3 验收标准（AC，逐条可判定）

- **AC-1 删除立即落库**：`POST …/bulk {action:'delete', ids:[X]}` 返回 200 后，紧接的
  `GET …/credentials` 与 `GET …/credentials/ids` 都不含 `X`；
  `git grep -n "keepalive" src/` **无结果**（延迟补发机制连同它的传输选项一起消失）。
- **AC-2 回收站原子性**：删除返回 200 时 `credential_trash` 恰有 1 行且 `batch_id` 与响应一致；
  制造 `DELETE` 语句失败（测试用 `execute` 抛错桩）后回收站**无残留行**（同事务回滚）。
- **AC-3 撤销可用且可跨刷新**：删除 → 重新挂载组件（模拟刷新）→ `POST …/restore {batchId}` → 200，
  `GET` 能看到该行，且 `id`/`label`/`key_hint`/`position` 与删除前一致。
- **AC-4 恢复的失败语义**：过期 → `expired`；同一把 Key 已重新导入 → `already_present`；
  池满 → `pool_full`；provider 已删 → 404。四条各有一个用例，且**都不影响同批其他行的恢复**。
- **AC-5 `failed` 的口径**：`status=failed` 命中 invalid/exhausted/error，**不命中** rate_limited/ok/unknown；
  自动停用（`enabled=0`）的死 Key **命中**。
- **AC-6 URL 白名单同步**：`parsePoolUrl(new URLSearchParams('status=failed'))` 返回 `status:'failed'`
  （不是 `all`）；`serializePoolUrl` 往返一致；`?status=failed` 的请求串带 `status=failed`。
- **AC-7 `breakdown` 求和**：`breakdown.invalid + exhausted + error === total`（三种池子形态各一次）。
- **AC-8 一键清理覆盖未加载行**：池子 60 把、其中 25 把 invalid、首屏只加载 50 把时，
  `Delete failed` 对话框显示 25，确认后库里这 25 把全部消失（含第 51–60 行里的那几把）。
- **AC-9 一键清理不误删**：池子里有 3 把 `rate_limited`、2 把「探测请求失败（无判定）」，
  执行一键清理后这 5 把**仍在**；`failed-*` 对话框显示分项计数与「could not be tested」说明。
  **v2 加强（R-01）**：其中至少 1 把「无判定」的 Key **上一轮**必须被判定为过 `invalid`（即
  `latestResults` 里挂着旧的失败结论），本次运行只发生请求失败 —— 一键清理后它必须仍在。
  只断言「`failedIds` 里的无判定项被剔除」是**不够**的，那正是 v1 的漏洞所在。
- **AC-10 `scope_changed` 零修改**：确认期间池子变化 → 409 + `actual`，库里一行未少，客户端把实际数量显示出来。
- **AC-11 假成功修正**：`affected: 0` → toast `Nothing was deleted`（tone `warning`，不是 `success`）；
  `missing: 2` → description 含 `2 keys had already gone.`。
- **AC-12 行内写失败**：PATCH 返回 500 时，行上出现 `Not saved`（`role`/`title`/`aria-describedby` 可读），
  且列表被重读一次（断言请求次数 == 2）。
- **AC-13 返回页面重读**：`pageshow(persisted:true)` 触发一次重读；没有写过时
  `visibilitychange → visible` **不**触发请求。
- **AC-14 不回退**：**三条命令全绿**（`npx vitest run -c vitest.config.ts`、
  `npx vitest run -c tests/ui/vitest.config.ts`、`npx vitest run -c tests/integration/vitest.config.ts`，
  见 §8.0 —— 单跑 `npx vitest run` **不构成验收**，它只覆盖 `tests/unit/**`）；`npm run typecheck` 无错；
  `DELETE <n>` 打字确认、最后一把钥匙警告、`Export metadata/activity`、`Reset health`、巡检、`409` 全部保持。
- **AC-15 文档同步**：`README.md` §6.11 的「删除 1–19 把后 8 秒内可 Undo」改为
  「删除立即生效；24 h 内在时间线之外仍可按批次撤销」；`.claude-index/index.md` 已刷新（含新表与新端点）。
- **AC-16 回收站清理不依赖「有人删除」**（v2 新增 · R-05）：造一条 `expires_at` 已过的回收站行，
  **只调用 `restore`（不删除任何 Key）** → 该行被清掉，且 `restore` 返回 `expired`；
  §6.1 的保留期表述与实现对得上（「≤24 h + 下一次删除/撤销兜底」，不声称硬保证）。
- **AC-17 同 id 可二次入回收站**（v2 新增 · R-06）：删除 → `restore` 失败（`pool_full`）→ 再删除同一行
  → **成功**（不撞 `credential_trash` 主键，且硬删除真的发生）；回收站里该 id 只有 1 行、`batch_id` 是新的。
- **AC-18 事件类型五处齐全**（v2 新增 · R-07）：`'restored'` 同时出现在服务端 `types.ts` 的
  `CredentialEventKind`、`events.ts` 的 `EVENT_KINDS`、客户端 `credential-types.ts` 的联合、
  `credential-copy.ts` 的 `EVENT_KIND_LABELS`、`api/credential-ops.ts` 的 `EVENT_KINDS`；
  `EVENT_KIND_LABELS` 是 `Record<CredentialEventKind, string>`，漏任一处 `npm run typecheck` 即报错，
  本 AC 要求**主动**验证而不是靠报错发现。

---

## 9. 风险与缓解

| # | 风险 | 影响 | 缓解 |
|---|---|---|---|
| R-1 | **一键清理误伤**：上游 5xx 抖动会给一大批好 Key 打上 `error`，一键清理会把它们删掉 | 高（不可逆批删） | ①对话框显示分项计数；②`filterWide` 恒要求打字 `DELETE <n>`；③`wouldEmptyPool` 命中时显示最后一把钥匙警告；④`rate_limited` 与「无判定」永不入列（AC-9 钉住）；⑤**作用域只取 `summary.decisiveFailedIds`，绝不查跨运行的 `latestResults`（§3.6 v2 修订）** |
| R-2 | **回收站把密文多留 24 h** | 中（合规/审计口径） | TTL 24 h 写死为常量；`payload` 只有密文与掩码；`rotate-encryption-key.mjs` 必须覆盖它（R-5）；不提供「永久保留」开关 |
| R-3 | 立即删除把「误删」的成本从 8 s 变成「依赖回收站」 | 中（一次 `restore` 失败 = 真丢） | 回收站与硬删除**同事务**（AC-2）；`restore` 的每种失败都有独立文案；1–19 把仍免打字但保留 Undo |
| R-4 | `payload` 整行 JSON 在未来加列时漂移 | 低 | `restore` 用写死的列名 + 缺字段判 `corrupt`（逐条报告，不抛 500）；加列时 `trash.test.ts` 会因「恢复后少一列」而红 |
| R-5 | **`rotate-encryption-key.mjs` 漏掉回收站** → 轮换后回收站里的密文再也解不开，「撤销」静默失效 | 高（运维踩坑） | 回收站的 `key_enc`/`key_fingerprint` 是**真实列**（§6.1），`SEALED_COLUMNS` 加一条即被现有 DDL 扫描强制覆盖；**v2 补正（R-03）**：说「没有任何测试会红」是错的——`rotate-key.test.ts:387-392` 把 `SEALED_COLUMNS` 的完整清单逐项 pin 死，新增表而不登记会让那条 `toEqual` 直接红，所以真正要防的是「登记了表的 `_enc` 列却忘了 `key_fingerprint` 的 fingerprint 映射」。再补一条「删除 → 轮换 → 从回收站恢复成功」的用例（§8.1 #39） |
| R-6 | 新增 `status=failed` 但 UI 白名单漏改 → `?status=failed` 静默变 `all`，一键清理作用到全池 | **极高**（灾难性批删） | AC-6 直接钉住 `parsePoolUrl`；`describeFailedBreakdown` 的文案与 `expectedTotal` 二次兜底（`total` 来自 `failed` 的 `/ids`，若白名单漂移则 `total` 与对话框数量不符 → `409`，零修改） |
| R-7 | 「写后回读」在慢网络上放大请求量（每次写失败 2 次请求） | 低 | 只在**失败**时回读；`pageshow`/`visibility` 只在「写过」时回读；成功路径不增加请求 |
| R-8 | 单把 `DELETE /…/:id` 与 `/bulk` 两条路径并存，未来可能再次漂移 | 低 | 控制台**只用** `/bulk`；`api.test.ts` 保留 `DELETE` 的 200/404 契约（脚本仍依赖） |
| R-9 | 24 h 回收站与「池上限 2000」叠加：大量删除会让回收站涨到 2000 行 | 低 | 单行 ≤ 4 KiB 密文级别，2000 行 ≈ 8 MiB；`idx_credential_trash_expiry` 保证清理是一条索引删除 |

---

## 10. 实施顺序（工作包，可按此逐个提交）

- **WP-1 服务端回收站（无 UI 变化）**：`db.ts` DDL、`validation.ts` 常量、`trash.ts`、`crud.ts` 的
  `deleteCredential`/`applyBulk('delete')`/`BulkResult.batchId`、`[credentialId]/route.ts` 返回体、
  `restore/route.ts`、`restored` 事件（**五处**同步，见 §4.2 #12）、`index.ts`；`trash.test.ts` /
  `restore-api.test.ts` / `crud.test.ts` / `events.test.ts` / `api.test.ts` 迁移。
  **验收 AC-1/AC-2/AC-3/AC-4/AC-16/AC-17/AC-18。**
- **WP-2 `status=failed` + `breakdown`**：`repository.ts` 三处 + `ids/route.ts` 文档 + `failed-filter.test.ts` /
  `ops-api.test.ts` / `bulk-filter.test.ts`。**验收 AC-5/AC-6/AC-7/AC-10。**
- **WP-3 客户端删除流程重写**：`undo-delete.ts` 取代 `deferred-delete.ts`、`use-credential-actions.ts`、
  `use-pool-controller.ts`、`PoolDialogs.tsx`、`api/credentials.ts`、`credential-copy.ts`；
  `credential-undo-delete.test.ts` 重写、`credential-client.test.ts` 迁移。**验收 AC-1/AC-11。**
- **WP-4 一键清理**：`credential-test-queue.ts` 的 `decisiveFailures`、`TestQueueBanner.tsx`、
  `CredentialToolbar.tsx`、`PoolListCard.tsx`、`use-pool-controller.ts` 的 `requestDeleteFailed`、
  `credential-types.ts`（类型与两个白名单）、`credential-copy.ts` 文案；`credential-failed-cleanup.test.ts`。
  **验收 AC-6/AC-8/AC-9**（AC-9 必须覆盖「上一轮有判定、本轮无判定」的回归夹具，见 §8.3）。
- **WP-5 写后对账**：`use-credential-actions.ts` 的 `writeErrors`、`CredentialTable.tsx` 的徽标、
  `use-credential-pool.ts` 的 `noteWrite` + `pageshow`/`visibilitychange`、`credential-view.ts` 的两个纯函数；
  `credential-write-integrity.test.ts`。**验收 AC-12/AC-13。**
- **WP-6 文档与索引**：`README.md` §6.11、`.claude-index/index.md` 刷新、`scripts/rotate-encryption-key.mjs`
  的 `SEALED_COLUMNS` + 轮换用例。**验收 AC-14（三套测试命令 + typecheck）/AC-15。**

顺序理由：WP-1 先把「删除可信」的地基打好（此后任何删除都安全），WP-2 提供筛选口径，
WP-3 才能让客户端安全地「立即删」，WP-4 才有一键入口，WP-5 收口可见性，WP-6 收文档。

---

## 11. 回滚

| 层 | 回滚动作 | 代价 |
|---|---|---|
| 数据库 | `credential_trash` 是**新表**，回滚只需 `DROP TABLE credential_trash`（或直接不管它，旧代码不读它） | 零（旧代码完全不知道它） |
| 服务端 | 回退 WP-1/2 的提交；`status=failed` 从三个白名单里移除 | 旧客户端不再能用 `failed` |
| 控制台 | 回退 WP-3/4/5 | 回到「8 s 延迟删除」，即回到本 Bug 的状态 → **不建议单独回退 WP-3** |
| 行为开关 | **不提供** env 开关。理由：本轮的修法没有「两条并行语义」的空间（要么删在服务端，要么删在 8 秒后），做成开关只会让两者长期共存 | — |

---

## 12. 待决问题（每条已给默认答案，实施者按默认走，不必再问）

- **Q-1 撤销窗口到底多长？** 默认：**按钮 8 s（`UNDO_DELETE_MS` 不变）+ 回收站 24 h**。
  8 s 是既有的 UI 承诺（README §6.11），24 h 是数据层的兜底。两者独立，不要合并成一个数。
- **Q-2 `error` 该不该进 `failed`？** 默认：**进**（探针判定为失败就是失败），但**必须**显示分项计数
  + 打字确认。若评审认为上游抖动太危险，替代方案是把 `error` 拆成 `failed`（invalid/exhausted）与
  `probe-error` 两个筛选——代价是多一个枚举值、多一条文案，收益是「一键清理默认只删死 Key」。
- **Q-3 一键清理要不要也删 `enabled=1` 的好 Key？** 默认：只删 `failed` 口径内的，`healthy` 一律不碰。
- **Q-4 是否需要「清空整个池」的一键？** 默认：**不做**。它是一个没有正当用途的按钮，
  且与 `PROVIDER_CREDENTIALS_MAX`/唯一索引的交互没有任何收益。
- **Q-5 回收站要不要在控制台可见？** 默认：**不可见**（只在 Undo 与事件时间线里体现）。见 §1.4。
- **Q-6 单把删除是否还需要保留 `DELETE /…/:id`？** 默认：**保留**（脚本与旧客户端可能调用），
  但控制台不再使用。

---

## 13. 文档同步清单（与代码同一次提交）

1. `README.md` §6.11「批量操作与撤销」：改写删除语义（立即生效 / 24 h 回收站 / 一键清理失败 Key），
   并补一句「`status=failed` 不含限流中的 Key」。
2. `README.md` §6.10（凭证池 API 表，如存在）：追加 `POST …/credentials/restore`。
3. `.claude-index/index.md`：「regenerate index」——新表 `credential_trash`、新端点 `restore`、
   新模块 `provider-credentials/trash.ts` 与 `console/providers/undo-delete.ts`、
   `providers/deferred-delete.ts` 已删除。
4. `scripts/rotate-encryption-key.mjs` 的 `SEALED_COLUMNS` 增加 `credential_trash`（真实列
   `key_enc` + `key_fingerprint`），补「删除 → 轮换 → 恢复」用例（§9 R-5），并同步
   `tests/unit/provider-credentials/rotate-key.test.ts:387-392` 那条**把清单 pin 死**的断言
   （v2 修订 R-03：漏了它，新增表后必红）。

---

## 评审结论（Review Verdict）

**结论：通过（v2）。** 无条件通过——v1 的 **3 条 P0 与 4 条 P1 已全部在本文正文中修好**，落点写在
「问题清单」的「处置」列，实施者无需回头再拍板；剩余 8 条 P2 是登记项（文案精度、可选建议、可砍项），
不阻断开工。

### 通过的依据（逐条对应 Definition of Done）

| DoD | 状态 | 证据 |
|---|---|---|
| `spec.md` 含评审记录章节 | ✅ | 「评审记录（Review Notes · v2）」，含「已核实无误的关键断言」表与「问题清单」（R-01…R-15，均带 P0/P1/P2 分级与 file:line 证据） |
| 文档版本标记为 v2 | ✅ | 文首「状态：**v2（评审后可直接实施）**」，并在正文 7 条 P0/P1 的落点各自就地标注「v2 修订（R-xx）」（另有一处 R-13 的可选降级标注） |
| 无遗留 P0 / P1 | ✅ | R-01 / R-02 / R-03（P0）与 R-04 / R-05 / R-06 / R-07（P1）在「问题清单」的「处置」列均指向已修改的正文段落，且每条都配了钉住它的 AC（AC-9 加强、AC-14 重写、AC-16 / AC-17 / AC-18 新增） |
| 只改了 `spec.md` | ✅ | 本轮未触碰任何 `src/**`、`tests/**`、脚本或索引文件（见下述「实施期自查点」，那些改动属于实现工作包） |

### 这 7 条修订改变了什么（照抄 v1 会踩的坑）

1. **一键清理的判定集合**改为运行内 `decisiveFailedIds`（R-01）——**唯一一条会「删错数据」的修订**。
2. **验收命令从 1 条变 3 条**（R-02）——否则本轮 4 个 UI 测试永远不会被执行，「全绿」没有意义。
3. **轮换覆盖率按真实列登记**，并同步那条 pin 死清单的断言（R-03）——否则 `credential_trash` 的密文
   在 `ENCRYPTION_KEY` 轮换后永久不可解，且「撤销」静默失效。
4. **删除不可达的 `provider_missing`**（R-04）。
5. **回收站在撤销时也清理过期行**，保留期改为诚实口径（R-05）。
6. **`pushTrash` 先清同 id 旧快照**（R-06）。
7. **`'restored'` 的同步点从 4 处改 5 处**（R-07）。

### 实施期必须复验的三件事（自查点，不是审批条件）

- `npx vitest run -c tests/ui/vitest.config.ts` 的输出里必须**真的出现** `credential-failed-cleanup` 与
  `credential-write-integrity` 的用例——这是 §8.0 被遵守的证据。
- `git grep -n keepalive -- src` 必须无结果（AC-1），且 `tests/ui/credential-bulk-filter.test.ts:219-227`
  与 `tests/ui/credential-undo-delete.test.ts:63-98` 里的旧引用同批消失。
- 新增 `credential_trash` 后，`rotate-key.test.ts:387-392` 的清单断言改成 5 项并通过。

### 残留 P2 一览（不阻断，建议随实现顺手处理）

R-08~R-15。其中 **R-11**（`start()` 清空 `latestResults`）与 **R-12**（一键清理按钮的 pending 互斥）
成本近零、收益明确，建议做；**R-13**（`visibilitychange` 重读）与 **R-15**（`SelectionBar` 文案）允许砍。

> 评审签署：本轮评审节点（senior reviewer）。评审范围仅限设计文档；实现质量由后续 review / test 节点把关。

---

## 实施过程发现的方案缺陷

> 本节由实现节点追加。凡是与上文正文不一致、或正文没写完整的地方都记在这里，**按修正后的做法实现**，
> 不回头改正文（正文是评审结论，改动应留给下一轮评审）。共 7 条，均已落地。

### I-1（P1）`applyBulk` 的返回值只有 `affected`，装不下 `batchId` / `missing`

§3.7 的 `DeleteOutcome {ok, affected, missing, batchId}` 与 §3.2 的「统一走 `/bulk`，`batchId` 永远存在」
互相矛盾：`applyBulk` 原来 `Promise<number>`，一次批量里的 `missing` 与 `batchId` 都被丢掉，
`DeleteOutcome` 无从拼出。**修正**：`applyBulk` 改为返回 `BulkOutcome {affected, missing, batchId}`；
非删除动作的调用点只读 `.affected`（`use-credential-actions.ts:runBulk`、`credential-bulk-filter.test.ts`
的断言同步改成 `.affected`）。

### I-2（P1）分批删除时 `batchId` 不唯一，正文只给了一个字段

§3.6 说「`truncated === true` → 作用域降级为显式 ids（逐 500 分批）」，但每次 `/bulk` 都是**一个独立批次**，
`DeleteOutcome.batchId` 只能装一个。**修正**：分批（> 500 id）时 `batchId = null`，
Undo 改走 `POST …/restore {ids}` —— 这正是 §6.2 `UndoOffer {token, ids, batchId}` 同时保留两者、以及
§5.1 `{batchId}` **或** `{ids}` 两种寻址存在的理由。单批删除仍用 `batchId`。

### I-3（P1）`PoolConfirm` 缺一个字段：无法渲染「M 把没拿到判定」

§7 要求 `failed-*` 来源的确认框多一行 `M could not be tested and are left alone.`，
而 §3.7 给出的 `PoolConfirm` 形状里没有任何字段能承载这个 M。**修正**：在同一形状里加
`untested: number`（只有 `failed-run` 会是非零），不新增对话框类型。

### I-4（P2）一键清理的作用域规则不可测：它只活在 hook 里

§8.1 要求 `credential-failed-cleanup.test.ts` 覆盖「`total===0` 不发请求 / `truncated` 降级为 ids /
正常时 `{filter,expectedTotal}`」三种情形，但这三条判断原本内联在 `requestFilterFailures`（一个 React hook）
里，仓库没有 hook 级测试设施（`tests/ui` 只做 `renderToStaticMarkup`）。**修正**：把这条规则提成
`use-pool-controller.ts` 的纯函数 `failedDeleteTarget(walk, filter): {ids, scope} | null`，
hook 只负责调用与弹框；测试直接钉住纯函数。

### I-5（P2）`credential-write-integrity.test.ts` 必须是 `.tsx`

文件计划写的是 `.ts`，但 §8.1 要它断言行内 `Not saved` 徽标 —— 那是渲染断言，需要 JSX。
**修正**：落为 `tests/ui/credential-write-integrity.test.tsx`（`tests/ui` 的 include 含 `.tsx`；
根配置只含 `.test.ts`，所以它本来也只能在 `tests/ui/`）。

### I-6（P0·流程）新增路由会让三处「路由清单」测试同时变红

`tests/unit/toolchain.test.ts`（清单 + 计数 66）、`tests/unit/airport-api/inventory.test.ts`（计数与
清单同步）、`tests/users-admin-ui/airports-readme-contract.test.ts`（按磁盘计 66）都把路由总数写死。
§4.3 未登记这三个文件。**修正**：三处从 66 改为 67，并把 `credentials/restore/route.ts` 加入
`tests/unit/toolchain.test.ts` 的 `EXPECTED_ROUTES`。

### I-7（P2）文档契约测试要求同步的数字，§13 未列全

`tests/users-admin-ui/readme-contract.test.ts` 会复算：`SCHEMA_DDL` 的表数（21 → 22，且
`credential_trash` 必须出现在数据模型表里）、`index.md` 的「（N 个路由处理器）」（66 → 67）、
`config.md` 与 `index.md` 里 `src/components/console/api/` 各文件的行数、以及 `README.md` 的行数。
**修正**：随实现同批更新（`credentials.ts` 415 → 482、`transport.ts` 373 → 367、
`credential-ops.ts` 245 → 261、`index.ts` 180 → 181、`README.md` 2064 → 2088、
`tests/ui/pages.test.ts` 1338 → 1339）。

### 未采取的可选项（与文末评审结论的建议一致，均未阻断）

- **R-11**（`start()` 清空 `latestResults`）：未做。R-01 修好后它不影响一键清理的正确性，
  只影响表格上的「Inconclusive」标记。
- **R-12**（一键清理按钮的在途互斥）：部分做 —— 清理按钮在测试进行中 `disabled`，
  但 `actions.mutation.pending` 期间仍可再点一次；第二次会得到 `affected: 0` 并显示
  `Nothing was deleted`（语义正确）。
- **R-13**（`visibilitychange` 重读）：**做了**。`pageshow(persisted)` 必定重读，「写过之后的可见性变化」
  也重读；没写过不发请求。

---

## 评审节点追加（final review）

> 本节由最后的评审/提交节点追加，记录**实现评审**发现并就地修好的问题。正文（含 §3、§4、§8）
> 是评审结论，不改动；本节的条目按「与正文不一致之处 → 实际做法」书写。

### I-8（P2）`PoolConfirm.undo` 是 `deleteGuardPhrase` 的重复推导，已删除

§3.7 的 `PoolConfirm` 形状带一个 `undo: boolean`。实现里它在三个构造点都写成
`canUndoDelete(n, filterWide)`，而对话框只用它来跳过 `deleteGuardPhrase` —— 两者**恒等**
（`deleteGuardPhrase` 本身就是「`canUndoDelete` 为真则 `undefined`，否则 `DELETE <n>`」）。
同一事实两处推导，漂移的后果是「对话框不要打字，但也没有 Undo 可点」。
**修正**：删除该字段，`DeleteConfirm` 直接调用 `deleteGuardPhrase(ids.length, filterWide)`。

### I-9（P2）撤销的本地回填永远拿不到行，已改为删除前快照

§3.7 第 3 点要求撤销成功后 `pool.restore(rows)`。原实现的 `loadedRows(pool, ids)` 在**行已被
`removeAndDeselect` 移除之后**才去 `state.items` 里查这些 id，因此永远返回空数组：服务端恢复是对的，
本地回填却是死代码（一按 Undo 只能等 `reload()`）。**修正**：`deleteKeys` 在发请求前快照已加载的行，
随 `UndoContext.rows` 交给 Undo；撤销成功、且该行不在 `failed` 报告里时才用它回填，随后仍然
`reload()` 对齐服务端。按筛选作用域删除、服务端实际删了另一个数量时不带行（以 `reload()` 为准）。

### I-10（P1·测试）AC-2 与 AC-6 没有被钉住，已补两条用例

- **AC-2**（回收站与硬删除同事务）：`trash.test.ts` 新增「`CREATE TRIGGER … BEFORE DELETE …
  RAISE(ABORT)` 让硬删除失败 → `credential_trash` 无残留行、被删的行仍在池里」。
- **AC-6**（`?status=failed` 不被静默降级为 `all`）：`credential-sort-url.test.ts` 新增
  `parsePoolUrl` / `serializePoolUrl` 的往返断言。R-6 是本轮唯一被标为「极高」的风险，
  原有用例只覆盖了 `expiring` / `expired` / `cooling` / `attention` / `healthy`，恰好漏了 `failed`。

### I-11（P2）注释错位、堆叠注释与超宽行，已修

- `crud.ts` 抽出 `recordBulkEvent` 时，`runBulkAction` 的文档块被留在了新函数头上（`@throws`
  挂在了一个不抛异常的函数上）；
- `use-credential-pool.ts` 的 `ReadStamps` 接口插在 `useFirstPage` 的注释与函数之间（堆叠注释，
  与上一轮 R-5 是同一类问题）；
- `parseRestoreScope` 用 `(batchId === null) === !hasIds` 表达「两者皆无或皆有」，改为两条早返回；
- 新增代码里 4 行超过 `CLAUDE.md` 的 100 列（`trash.ts` 两处、`crud.ts` 一处、`api/credentials.ts` 一处）。

### I-12（P3·已披露未改）元数据保存不调用 `noteWrite`

§3.9 说 `lastWriteAt` 由「删除 / 开关 / **元数据写**成功后」推进。实现里只有删除、开关、`make primary`
会 `noteWrite()`；抽屉里的 Note / Expiry / RPM 保存走 `CredentialDrawer` 自己的 `useAsyncAction`
（失败在表单里就地显示，成功把服务端返回的 DTO 交回 `onUpdated` 覆盖那一行），因此**行上显示的一直是
服务端真值**，回到页面不重读也不会看到旧值。把它接进 `noteWrite` 需要把该回调从 controller 一路透到
抽屉，收益为零而改动面不小，故本轮**不改**，在此披露。

### I-13（P2）两处无人调用的新增代码，已删除

- `credential-view.ts` 的 `isFailedCredential`（§3.5 / §4.2 #14 要求新增，用途写作「供本地断言/文案用」）：
  实现里**没有任何调用点，也没有任何测试**——`failed` 的判定始终由服务端 SQL 与 `/ids` 的 `breakdown`
  给出，客户端不需要本地影子判定。留着它就是一份会与 `FAILED_HEALTH` 漂移、且第一次漂移不会被任何
  测试发现的僵尸代码（`CLAUDE.md` §四）。已删除；若将来真要在客户端过滤，请连同「与
  `FAILED_HEALTH` 对撞」的用例一起加回来。
- `use-pool-controller.ts` 的 `failedBreakdown` 状态（「上一次 `failed` id walk 的分项计数」）：
  只写不读——对话框拿的是 `walk.breakdown`，不经过它。已删除，`CredentialFailureBreakdown`
  的导入同步移除。
