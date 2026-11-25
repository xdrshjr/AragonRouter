# 技能库第二轮加固（Skill Library Integrity Pass）实施设计

**文档版本：v2（评审修订版）**

> **这是第二轮（Iteration 2）的设计产物，不是 v2 契约的重写。**
> v2 契约（`docs/plans/platform-skill-library/spec.md`，1457 行）描述的是「平台技能库从零建成」，
> 它已经在上一轮由实施节点落地并通过三套闸门。本轮的任务不是再加一层功能，而是
> **把已落地的功能里那些「设计说做了、代码其实没做」和「做了但做错」的地方逐个修掉**，
> 并把控制台补到顶级产品的完整度。
>
> **命名说明（防止版本号歧义）**：本文档自身的修订版本是 **v2**（v1 = 初稿，v2 = 评审修订）；
> 而它描述的*功能增量*在这条产品线上仍被称作「第三轮 / v3 增量」。两个编号指的不是同一件事：
> 「v2 契约」永远指 `platform-skill-library/spec.md`，本文只描述它之上的增量。

| 项目 | 值 |
| --- | --- |
| 计划路径 | `docs/plans/skill-library-integrity-pass/` |
| 本文档 | `spec.md`（本文件，**文档版本 v2**，评审修订版） |
| 背景契约 | `docs/plans/platform-skill-library/spec.md`（已实施） |
| 基线 | 本地工作副本 HEAD；`src/` 202 个路由文件、57 张表、`NAV_ITEMS` 19 项 |
| 本轮体量 | **0 张新表 / 0 个新路由 / 1 个增量列 / 0 个新依赖 / 0 次 `git commit`** |
| 缺陷编号 | `R2-01` … `R2-17`（每条都写明证据 `文件:行`；`R2-17` 由本轮评审新增） |
| 评审编号 | `C-01` … `C-26`（见下方 `## 评审记录`，1 条 P0 与 11 条 P1 已在正文修定） |
| 验收编号 | `AC-R2-01` … `AC-R2-25`（每条都写明证明它的测试） |
| 工作包 | `WP-R1` … `WP-R6`（按依赖串行，不做跨包「顺带修」） |

**修订历史**

| 文档版本 | 变更 |
| --- | --- |
| v1 | 初稿：16 条已复现缺陷、6 个工作包、21 条验收（本文件原貌） |
| **v2** | 独立评审：26 条关注点（**1 条新 P0 = R2-17**、1 条 P1 移出、10 条 P1 正文修定、14 条 P2 勘误），补 4 条验收（AC-R2-22…25）、补 2 条已知限制（L-R2-9 / L-R2-10）并改写 L-R2-5；新增 `## 评审记录` 与 `## 评审结论` |

---

## 评审记录

> 评审方式：先读本文档 v1 的全部 888 行，再对**已落地源码**做三方独立只读审计（UI / 运行时 / 数据层），
> 然后把审计结论逐条回到源码复核。下表每一条都是我本人打开文件读到的，
> 凡与源码不符的引用都写明真实位置——因为下游是按行号动手的，错一行就会白改一遍。
>
> 结论：设计的核心判断（R2-01 是 100% 死按钮、`formOf` 的 `?? ''` 是藏身处）成立；
> 但评审**又找到一个同类的 P0**（`C-12`：管理台启停永久 400，v1 完全没提），
> 另有一项跨层接口扩张超出了本轮范围承诺（`C-01`），以及多处文件清单缺口会让「按图施工」编译不过。

### A. 实质性缺陷（已在正文修定）

> 表首行 `C-12` 是本轮评审**新发现**的 P0 级缺陷：它与 `R2-01` 同类（管理台的一个控件 100% 失败），
> 但 v1 完全没有提到——而 v1 还计划在同一个坏接口上再建一个置顶按钮。

| 编号 | 严重度 | 关注点（含证据 `文件:行`） | 处置 |
| --- | --- | --- | --- |
| `C-12` | **P0（评审新增）** | **管理台的「启用 / 停用」开关 100% 失败**，而且 v1 打算新建的「置顶」按钮会立刻踩同一颗雷。客户端 `setAdminSkillEnabled` / `setAdminSkillPinned` 走 `setState(ADMIN, id, { enabled })` / `{ pinned }` → `POST /api/admin/skills/{id}/state`（`src/components/console/api/skills.ts:152-158`、`:396-410`）；而该路由**只认 `{ state }`**：`readState(body.state)` 在 `body.state === undefined` 时抛 `SKILL_VALIDATION`（`src/app/api/admin/skills/[id]/state/route.ts:20-27`、`:43`）。成员侧的路由有这个分支（`me/skills/[id]/state/route.ts:21` 的 `KEYS = ['state','share','enabled','pinned']`，`:59-79`），管理侧没有。受害者是 `LibraryTab.tsx:166`（批量启停，第一行就 400）与 `:417`（行内开关）。**没有任何测试覆盖它**：`admin-routes.test.ts:77/84/208/242` 四处调用都只发 `{ state }` | 记为 **`R2-17`**，进 WP-R1：管理侧 state 路由补齐 `{ enabled }` / `{ pinned }` 两个分支（与成员侧同一套 `KEYS`「恰好一个键」语义与错误文案），并补两条路由测试。这是本轮**唯一**需要改路由文件的地方，§5.3 已同步 |
| `C-01` | **P1** | `expectedUpdatedAt` 是跨层新契约，§5 的文件计划装不下它，且「冲突之后怎么办」完全没有设计。可行性：`types.ts:111-126` 的 `SkillInput` 无此字段；`http.ts:84-91` 的 `readSkillBody` 只做 JSON 校验，字段语义在 service；两个 PATCH 路由（`app/api/me/skills/[id]/route.ts:47-53`、admin 同构）都不在 §5.3 清单里；`SkillEditorDialog.tsx:13-27` 没有该入参，保存发生在父面板 `saveForm`（`SkillsWorkbench.tsx:267-291`），所以 §5.4「Dialog 透传给 PATCH」这条不可能成立。v1 的 §10 风险 8（本次已删）自己承认它会让长开的编辑器全部 409，而 §8.1 交互表里没有冲突分支 | 本轮**移出**：转 §13 `L-R2-9`，附「将来要落地必须补齐的 6 处改动」。理由：本轮的主线是「让已经宣称的能力真的成立」，不是新增并发协议；§2.2 已承诺范围纪律，一条没有界面设计的契约扩张是典型的过度设计 |
| `C-02` | **P1** | §5 漏掉 4 个必须改的文件，按图实施会编译失败：① `applied_skill_id` 要读出来必须改 `skills/rows.ts:184-202`（`SkillImportJobRow`）与 `skills/types.ts`（`SkillImportJob`）；② 行内新增的置顶/禁用按钮要在 `SkillList.tsx:183-192`、`:273-282` 转下来——它才是唯一挂载 `SkillRowActionButtons` 的地方，不改它按钮永远不渲染；③ `reviewNote` 要占用 `dto.ts:324-338` 的 `extra` 形状 | §5.1 / §5.4 已补 `rows.ts`、`skills/types.ts`、`SkillList.tsx` 三行，并在 `dto.ts` 一行写明 `extra` |
| `C-03` | **P1** | §5.4 的两个路径写错：`api/skills.ts` 与 `api/skills-shapes.ts` 实际在 `src/components/console/api/`；`src/components/console/skills/api/` 这个目录不存在 | §5.4 已改路径；§3.1 引用同步 |
| `C-04` | **P1** | `mode:'refresh'` 在现有分层里无处安放：`snapshotContent()` 是 `service.ts:141` 的**模块私有**函数，`jobs.ts` 调不到；而「文本变了才 +1 / 产生一个 `actor='import'` 的版本」这套语义只由它表达（指纹比较在它里面，`revisions.ts:writeRevision` 只负责写） | §4.6(c) 改为在 `service.ts` 新增导出函数 `refreshSkillFromImport(...)`，由 `jobs.ts` 调用；`service.ts` 因此进入 §5.1 清单（原清单只有 `jobs.ts` / `schema.ts`） |
| `C-05` | **P1** | 「同一网页再导入一次以刷新内容」在界面上无法到达：原 §6.2 明确写「`SkillImportDto` 不变（`appliedSkillId` 不外露）」，于是重开导入弹窗看不到「已应用」，Apply 按钮照旧可点、点了 409。这与 `R2-16` 的目标自相矛盾——缺陷被修好了，用户却依然用不上 | §6.2 / §5.4 改为 DTO 增 `appliedSkillId: string \| null`；`ImportDialog` 据此渲染「已应用 → 刷新内容 / 打开技能」，并把 201（create）/ 200（refresh）分开 |
| `C-06` | **P1** | `reviewNote` 只改 `detailOf` 会破坏类型：`SkillAdminDetailDto extends SkillDetailDto`（`dto.ts:111-115`），`toSkillAdminDetail`（`:340-356`）靠 spread `toSkillDetail` 补字段，所以**两个** detail 构造函数都必须提供它；而 §5.1 只提了 `detailOf` | §4.5(g) 改为「`detailOf` 与 `adminDetailOf` 共用一次 `latestReviewEvent(skillId)` 点查」，§5.1 补 `repository.ts` 的新函数 |
| `C-07` | **P1** | 归档预算与**活配额**被混为一谈：§4.3 只给「恢复」豁免**归档预算**，却没说恢复要不要检查**活配额**。按原设计 archived→draft 可以把活行推到 101，直接违反同一节宣称的「配额约束的是活着的技能」 | §4.3 明确：恢复路径调用 `assertCapacity`（活配额），**只**豁免归档预算；并用 `AC-R2-06` 第二段钉住 |
| `C-08` | **P1** | `SkillCapsDto.orphans` 没有数据通路：§11 与 §8.1 承诺设置页显示「孤儿行 N」，但 §5.1 的 `capsOf` 改动清单与 §6.2 的 DTO 增量里都没有这个字段。另外 `archived/archivedCap` 存在「谁的归档」歧义——`capsOf(perUser)` 只收一个数字（`service.ts:548-559`、`:566`），于是 `platformArchivedCap: 90` 这个数字在界面上无处出现 | §4.3 把 `capsOf` 改为收 `actorId` 自行计算，§6.2 的 `SkillCapsDto` 增 `archived / archivedCap / platformArchived / platformArchivedCap / orphans` |
| `C-09` | **P1** | i18n 清单严重低估：只点了 8 个键，逐条清点本轮实际需要 **31 个键（新增 29 / 改名 2）**，而仓库有逐键比对测试，漏一个即红；另外 4 个 `bySkip` 原因标签在本命名空间里根本不存在，需要新写 | §5.5 给出完整 31 键清单（按组列出，含中英文案意图） |
| `C-10` | **P1** | 取消导入的文案与 `cancelImportJob` 的语义冲突：终态任务会抛 409（`jobs.ts:257-259`），退款只在「已预占且模型没跑」时发生（`refundIfReserved`，`:262`）。所以「已取消，当天的额度已退回」会骗人；而且轮询到期时任务很可能**已经跑完**，此时点「取消」必然 409 | §4.5(b) 改为条件式文案 + 把 409 当作「刚跑完」处理（刷新任务、显示已完成、按钮消失） |
| `C-11` | **P1** | 分页与状态芯片互相矛盾：`rows` 与 `summary` 都只由首页算（`SkillsWorkbench.tsx:210-216`），追加第二页后芯片计数仍停在首页数字，界面会出现「已显示 180 条 / 草稿 60」这种自相矛盾。§4.4 自己论证过「恒为 0 的指标比没有更糟」，这里犯了同一类错 | §4.5(a) 要求芯片按**已加载行**计算并标注「已加载」，并明确追加页在筛选/`nonce` 变化时清空 |

### B. 与源码不符的引用、数字与推断（P2，一并修正）

| 编号 | 关注点 | 真实位置 / 正确说法 |
| --- | --- | --- |
| `C-13` | `BeatResult` 的位置与项数都错（原文：`:47-68`、12 项） | `maintenance.ts:29-44` 是 `BeatResult`，现有 **14 项**，其中技能侧已有 5 项（`skillRevisionsTrimmed` / `skillSharesPruned` / `skillImportsInterrupted` / `skillImportsPruned` / `skillUsagePruned`）；`:47-68` 是 `runMaintenanceBeat`。R2-13 的**结论**（没有 `skill_events` 清理，且全仓库没有 `DELETE FROM skill_events`）成立 |
| `C-14` | 「`BeatResult` 深比较测试会连锁变红，风险高 / 大量红」（§9.3、§10 风险 2）不成立 | 仓库里没有任何 maintenance 测试文件。唯一触碰维护拍的是 `tests/unit/agent/effect.test.ts:240`（取 `.effectPurged`）与 `tests/unit/agent/capability/admin-adoption.test.ts:191-192`（`toMatchObject`），两者都不受新增字段影响。加字段只需改类型 |
| `C-15` | §10 风险 1 的证据错 | `tests/unit/skills/repository.test.ts:77-87` 只断言 publish / archive 的状态与时间戳，**不涉及 revision**；`tests/` 里没有任何断言「发布 +1」的用例。真正必须保持绿色的是 `:59-66`（只按正文变化 +1）。所以删掉发布快照比原文估计的更安全 |
| `C-16` | §9.3 有三行指向不存在的断言 | `tests/ui/skills/skills-view.test.ts` 里 `SKILL_SOURCE_FILTERS` / `matchesSource` **零命中**；`repository.test.ts` 没有容量用例；`me-routes.test.ts:261-276` 的「幂等」只覆盖「没有草稿 → 409」。这三处是**新增**用例，不是**修改**既有用例 |
| `C-17` | `src/lib/agent/budget.ts` 不存在 | `allocateSkills` 与 `plan.degraded.push` 在 `src/lib/agent/inject/budget.ts:206-229`（push 在 `:220`）；`degraded` 的形状在 `:85-89` |
| `C-18` | `skill_import_jobs` 列数 | 现有 **17 列**（`schema.ts:115-134`），加列后 **18** 列，不是 18 → 19 |
| `C-19` | 两处措辞不准 | ① R2-02 的「无条件 +1」应写成「在 `published` 分支内不判断内容是否变化——`:251` 的判断只有 `status === 'published'`」；② R2-04 的「两个写入点都硬编码 0」里 `select.ts:237`（`source='fetch'`）的 0 是**正确语义**（拉全文不等于落空），只有 `pipeline.ts:356-359`（`source='card'`）是缺陷 |
| `C-20` | 两个新增入参是多余的 | `SkillRowActions` 不需要 `editable`：`skill` 已经是入参、状态就在里面，直接由 `skill.status === 'archived'` 推导。抽屉也不需要新的 `onEditWithDetail`：把已有的 `onEdit(skill: SkillRow)` 收窄成 `(skill: SkillDetail)` 就够——`SkillDrawer.tsx:289` 手里就是完整 detail，`SkillDrawer.tsx:469` 调 `onEdit(skill)`，而父级 `SkillsWorkbench.tsx:466-468` 把它丢掉只取 `id`，**这正是 P0 的成因** |
| `C-21` | 行号漂移（逐条） | `busyIds` 声明在 `SkillsWorkbench.tsx:189`，`:240-256` 是 `withRow`；`saveForm` 是 `:267-291`（`:267-275` 只是入参字面量）；`LibraryTab` 的批量 toast 在 `:169`，`:446` 是 `SkillDrawer.onClose` 里的 `setOpenId(null)`；`bookkeeping.ts` 的 `kind:'skill'` 成员在 `:31-39`（`:29` 是 capability 成员的 `unmet`）；`insertSkill` 是 `:182-222`；`SKILL_LIMITS` 的数字在 `src/lib/agent/limits.ts:272-314`，而 `src/lib/agent/skills/limits.ts` 只有 38 行、是再导出壳 |
| `C-22` | 错误码口径错 | 同一个「置顶已满」有两个码：`pinMemberSkill:226-228` 抛 `SKILL_CONFLICT`，`assertPinnedBudget:171-173` 抛 `SKILL_LIMIT_REACHED`。所以 §6.1「`SKILL_LIMIT_REACHED` 覆盖活 / 归档 / 置顶三种」不成立。修正：开关路径保持 `SKILL_CONFLICT`（不新增码、不改现有行为），容量与归档用 `SKILL_LIMIT_REACHED` + `details.kind`——`skillLimitError` 已支持 details（`errors.ts:54-56`），`errors.ts` 真的不用动 |
| `C-23` | `apply` 的响应形状 | 该路由现在恒返回 **201 + 完整 detail**（`apply/route.ts:45`）。所以：① `refresh` 是更新既有一行，必须回 **200**；② §10 风险 7 的「在 apply 响应里返回 revision」其实已经满足（detail 里就有 `version`），不需要改形状 |
| `C-24` | `SKILL_SKIP_REASONS` 的落点与类型 | 建议放 `types.ts:68-81`，紧挨 `SkipReason` 联合与 `PERSISTED_SKIP_REASONS`；不要放 `skips.ts`——那个文件是「把该记的跳过写成活动行」的模块（`skips.ts:19-38`），把它拉进统计读路径只是多一条边（虽然实测无环）。`bySkip` 的类型应是 `{ reason: SkipReason; count: number }[]`，不是 `string` |
| `C-25` | `AC-R2-04` 不可构造 | `assertStateTransition:157` 拒绝同状态重复发布，所以「12 次发布」必须写成「12 次 draft↔published 往返」 |
| `C-26` | §4.3 的示例代码与 §6.1 的承诺不一致 | 示例里 `assertCapacity` / `assertArchivedBudget` 都没带 `details.kind`，读代码的人会以为 `kind` 不存在。示例已补 |

### C. 复核**通过**、不需要改的设计判断（列出是为了让下游知道这些已经查过了）

- `R2-01` 的因果链成立：列表 DTO 刻意不带正文（`dto.ts:240-282` 的 mapper 无 `body`），`formOf` 用 `?? ''` 兜底，PATCH 回空正文被 `validate.ts:148-159` 拒绝。`?? ''` 确实是 bug 藏身处，删掉是对的。
- 列表路径**不**走 `detailOf`（走 `listItemOf`），所以给 detail 加一次点查不会造成 100 行 N+1。
- `inject/budget.ts:213-226` 的 `continue` 保证同一张卡不会同时落进 `plan.skill` 与 `plan.degraded`，所以 `hints` 与 `unmet` 不会重复计数。
- `countOrphanRows`（`repository.ts:400-408`）与 `bumpServed`（`:350-354`）确实零调用；`served_count` 的真实写点是 `bookkeeping.ts:97-99`。
- `insertSkill` 全程无 `await`（`node:sqlite` 同步 API），`withTransaction` 可嵌套（`db.ts:913` 的深度计数），所以在 `insertSkill` 里包事务是安全且与 `deleteSkillRow:342-345` 同构的。
- 导入链 `service.ts → counters.ts / types.ts` **无环**（`counters.ts:1` 只有 type-only import；`pipeline.ts` 只从 `skills/select` 取 `readSkillHeader`，全仓库无人 import `skills/service.ts` 除了 API 路由）。
- 11 个 `SKILL_*` 码不需要新增，`details` 通道已经存在。
- 表 57 / 路由 202 / `NAV_ITEMS` 19 与本轮改动一致；新增的 `applied_skill_id` 不进任何索引，因此不受「索引必须在 ALTER 之后建」的约束。
- `skill_usage_daily.source` 上**没有** CHECK（`schema.ts:138-146`），所以加 `budget` 取值确实不需要 DDL。

---

## 1. 概述（Overview）

上一轮交付的平台技能库在结构上是完整的：19 个领域模块、7 张表、28 个路由处理器、25 个控制台文件，
注入链路（`resolveAgentPlan → planSkills → assembleInjection → allocateBudget → renderEnvelope → injectEnvelope`）
逐段对齐了真实源码，默认全关时请求体、响应头与日志行逐字节不变。但「结构完整」不等于「行为正确」。
本轮开始前对已落地代码做了三方独立审计（UI / 运行时 / 数据层），并逐条回到源码复现，
结论是：**功能的骨架在，但有几处接缝没有接上，其中一处（行内「编辑」）是 100% 失败的死按钮。**

最刺眼的是它的分布方式：缺陷不在「高深算法」里，而集中在**三个接缝**上。

其一是**界面与接口的接缝**——列表 DTO 刻意不带正文（这是对的，100 行 × 20 000 字符会变成 2 MB 的列表响应），
可是编辑器却直接从列表行取 `body`，取到空串再原样 PATCH 回服务端，服务端按「正文必填」拒绝，
于是成员与管理员两个面板的「编辑」按钮点一次错一次，只有抽屉里的编辑能用。
其二是**写入语义的接缝**——同一个「发布」动作，成员路径在 `published` 分支里不判断内容是否变化
就把修订号 +1 并写一份快照，管理员路径不写；而同文件里 `snapshotContent()` 的注释
明明白白写着「文本变了才 +1」。
保留 10 版的裁剪规则一旦遇上 10 次发布，真实的内容版本就被这些空快照挤干净，回退功能名存实亡。
其三是**度量与承诺的接缝**——`skill_usage_daily.unmet` 这一列被管理台当作头条指标渲染，
但 `source='card'` 的写入点硬编码 `unmet: 0`（`source='fetch'` 那个 0 是对的，拉了全文不等于落空），
所以这个数字在数学上永远等于 0；而界面文案却在承诺「成员会被告知被拒的原因」，
那条原因其实只写进了审计表，从来没有读出来过。

> **评审补充（`C-12` / `R2-17`）**：上面这段 v1 的自述在评审时被发现**还差一个死按钮**。
> 管理台的「启用 / 停用」（行内开关与批量启停）100% 失败：客户端发 `{ enabled }` / `{ pinned }`，
> 而 `/api/admin/skills/{id}/state` 只认 `{ state }`，于是每次都得到
> 400 `state must be one of draft, published, archived`。它的形态与 R2-01 完全同类
> ——**两处各自合理的设计在接缝上互相矛盾**——而 v1 的三方审计都没有发现它，
> 因为它校验了「界面怎么调」，没有校验「那个端点是否接受这个身体」。
> 这与上面那段自述是同一个教训，只是深了一层：**审计的覆盖面本身也要被审计**。
> 详情见 §3.1 的 `R2-17` 与 §4.1 第 7 点。

因此本轮的目标不是「更多功能」，而是**让已经宣称的能力真的成立**，并顺手把控制台补到
「用户不需要看文档也能用对」的程度：编辑任何一行、翻到第二页、取消一个卡住的导入、
在列表里直接置顶、看到一份能自解释的统计，以及一条不会无界增长的审计流。
所有改动都发生在既有契约内部：**不新增表、不新增路由、不新增依赖，只有一个列外加到 `skill_import_jobs`**
（因为「同一网页再导入一次以刷新内容」这件事在现有两列上无法表达，见 §4.6）。

---

## 2. 范围与边界

### 2.1 本轮做什么

1. 修掉 100% 失败与静默失败的交互缺陷（`R2-01`、`R2-05`、`R2-06`）；其中 `R2-17`
   （管理台启停永久 400）是本轮评审新增的第二个死按钮，也是本轮唯一需要改**路由文件内容**的一项
   （`admin/skills/[id]/state/route.ts`，路由文件数仍是 202）；
2. 修掉写入语义错误，使版本历史、容量计数、置顶判据三者与设计文本一致（`R2-02`、`R2-03`、`R2-07`）；
3. 让度量真实：`unmet` 变成「选中但被预算挤掉」的真数字，并补上「为什么一张卡都没放」的既有信号（`R2-04`）；
4. 补齐控制台完备性：分页、取消导入、列表置顶、过滤器语义、错误通道分离、批量动作的逐条结果（`R2-05`…`R2-12`）；
5. 补上留存与卫生：`skill_events` 无界增长、`countOrphanRows` 死代码、导入幂等键（`R2-13`、`R2-14`、`R2-16`）；
6. 让「再次导入同一网页以刷新内容」在**界面上真正可达**（评审 `C-05`）——这是 `R2-16` 的落地条件，不是新功能；
7. 把上面每一条都配一个**可运行的**证明测试，并**核查**那些被硬断言的数量（§9.3）——
   核查结论是「本轮不应有任何既有断言变红」，见 §9.3。

### 2.2 本轮明确不做（写出来是为了防止下游自行扩张）

- **不加新路由**：分页用既有的 `cursor`、置顶用既有的 `POST /{id}/state` 的 `{pinned}` 分支、
  取消导入用既有的 `DELETE /api/me/skills/imports/{id}`。这三件事的接口早就在，
  缺的只是界面没有调用（`src/components/console/api/skills.ts:248/338/404` 三个导出全仓库无人使用）。
- **不加新表**：57 张不变。
- **不重写注入链路**：`render.ts` / `select.ts` / `inject/budget.ts` 的算法一个字节不改，
  只有 `unmet` 记账的一行（§4.4）。
- **不迁库**：`unmet` 列名保留，只改它的语义与 DTO 字段名。
- **不动 agent 面其他功能**：基因、记忆、指引、能力的任何行为都不在本轮范围内。
- **不做「导入后自动更新」的定时器**：v2 的 L-SK-5 明确「导入是快照」，
  本轮只让「手动再导入一次」可行，不引入后台比对。
- **不改 PATCH 契约、不引入乐观并发**（评审 `C-01`）：v1 曾计划给两个 PATCH 加
  `expectedUpdatedAt`。它是一个跨 6 层的契约扩张（`types.ts` 的 `SkillInput`、两个 PATCH 路由、
  两个面板的 `editing` 状态、两个客户端函数、一份「冲突后重新载入 / 覆盖」的界面设计），
  而本轮的主线是「让已经宣称的能力真的成立」。**移出本轮**，登记为 §13 `L-R2-9`。
  任何人想把它加回来，必须先补齐 §13 列出的 6 处改动与冲突界面，再走一次评审。

### 2.3 体量账（供评审核对）

| 维度 | 现状 | 本轮后 |
| --- | --- | --- |
| 表 | 57 | **57** |
| 路由文件 | 202 | **202** |
| `platform_skills` 列 | 30 | 30（不动） |
| `skill_import_jobs` 列 | **17**（`schema.ts:115-134`） | **18**（+`applied_skill_id`，走 `ADDITIVE_COLUMNS`） |
| `NAV_ITEMS` | 19 | 19 |
| 新依赖 | — | **0** |
| 既有 PATCH 契约 | 不变 | **不变**（评审 `C-01` 把 `expectedUpdatedAt` 移出） |

---

## 3. 证据台帐（每条缺陷都已回到源码复现）

> 本节的每一行都不是「审计说了」，而是我本人打开文件读到的。
> 凡是我没能复现、或只能部分复现的审计结论，都写进 §3.3 并降级处理——
> 下游不许把未复现的条目当成本轮任务。

### 3.1 已复现的缺陷

| 编号 | 严重度 | 症状（用户可见） | 证据（`文件:行`） | 归属 |
| --- | --- | --- | --- | --- |
| `R2-01` | **P0** | 列表行的「编辑」按钮 100% 失败，报 `body is required` | 按钮 `SkillRowActions.tsx:65-77` → `SkillsWorkbench.tsx:435-437` → `openEditor:258-265` → `formOf:66-75`（`body: skill.body ?? ''`，列表 DTO 无 `body`：`dto.ts:240-282`）→ 提交 `saveForm:267-291` → 服务端 `validate.ts:148,158-159` 抛 `SKILL_VALIDATION`。抽屉路径的旁证：`SkillDrawer.tsx:289` 手里是完整 detail、`:469` 把它交给 `onEdit`，而父级 `SkillsWorkbench.tsx:466-468` 只取 `id` 丢掉正文。管理员侧同构：`LibraryTab.tsx:424-426` + `:60-69` | WP-R1 |
| `R2-02` | P1 | 发布 10 次后，真实内容版本被空快照全部挤掉，回退只能回到同一个正文 | `service.ts:251-258`（**在 `status === 'published'` 分支内**，对「内容是否变化」不作任何判断就 `revision+1` + `writeRevision`——评审 `C-19`：原文「无条件」应理解为「不判断内容」）对照同文件 `:140-147` 的 `snapshotContent()` 注释「**文本变了才 +1**」与实现（比较 `fingerprint`）；管理员路径 `setAdminSkillState:405-417` **不写版本**；裁剪只留 10 版 `revisions.ts:72-85`、`limits.ts:292` | WP-R2 |
| `R2-03` | P1 | 归档的技能永久占用个人 100 条配额，删不掉也建不了 | `countSkills:repository.ts:65-69` 不过滤 `status`；`assertCapacity:157-162` 用它；调用点 `:190` 在 `:194` INSERT 之前 | WP-R3 |
| `R2-04` | P1 | 统计页「没有任何匹配」永远是 0，看起来像「从未缺少技能」 | 渲染侧唯一的缺陷写入点是 `pipeline.ts:356-359`（`source='card'` 行硬编码 `unmet: 0`）；另一个写入点 `select.ts:237`（`source='fetch'` 行）的 0 是**正确语义**（拉了全文不等于落空，评审 `C-19`）；读点 `service.ts:636-690`；渲染 `SkillsStatsTab.tsx:139`（`skill.stats.totalUnmet`）；DTO `dto.ts:172-185` | WP-R4 |
| `R2-05` | P1 | 成员库超过 100 行后，第 101 行起永远看不到，界面上没有任何提示 | 服务端返回游标 `service.ts:168-175`、客户端解出 `src/components/console/api/skills.ts:142-150`，但两个面板从不读取（`SkillsWorkbench.tsx` / `LibraryTab.tsx` 全文无 `nextCursor`） | WP-R5 |
| `R2-06` | P1 | 网页导入轮询到第 40 次静默停住，步骤条永久停在「编译」，既没有报错也没有取消 | `ImportDialog.tsx:175`（`if (polls.current >= POLL_LIMIT) return;` 无任何提示）；取消接口已存在但无人调用：`cancelSkillImport` 定义于 `src/components/console/api/skills.ts:338`、再导出 `api/index.ts:457`、服务端 `DELETE` 早已实现 `imports/[id]/route.ts`、`cancelImportJob` 含条件退款 `jobs.ts:254-263` | WP-R5 |
| `R2-07` | P2 | 对已置顶的技能再点置顶，返回 409「最多 3 个」 | `service.ts:226` 判据缺 `!current.pinned`；同一文件的 `:204`（`updateMemberSkill`）有这个判据 | WP-R3 |
| `R2-08` | P2 | 归档的技能仍显示可点的「编辑」，点下去被服务端拒绝 | 按钮 `SkillRowActions.tsx:65-77` 无状态判断；服务端 `service.ts:200-202` 明确拒绝 | WP-R1 |
| `R2-09` | P2 | 编辑器的「保存」在正文为空时仍然可点，点了才报错 | `SkillEditorDialog.tsx:71-72` 只校验 slug + name；服务端 `validate.ts:158-159` 要求正文非空；而「When to use」被标 `required`（`SkillEditor.tsx:194-198`）但服务端是可选的（`validate.ts:168-171`） | WP-R1 |
| `R2-10` | P2 | 成员面板的「来源」过滤器有一个永远筛不出东西的选项 | 成员列表恒为 `scope='user'`（`service.ts:165-176`、`repository.ts:ownerClause`），而过滤器提供 `platform` 分支：`skills-view.ts:161-166` + `SkillsWorkbench.tsx:133-145` | WP-R5 |
| `R2-11` | P2 | 行内错误会显示在编辑器弹窗里，看起来像「编辑失败」 | 单一 `problem` 状态同时喂给页面告警与弹窗错误槽：`SkillsWorkbench.tsx:196`、`:375-379`、`:478` | WP-R5 |
| `R2-12` | P2 | 批量启停后 toast 宣称「已更新 N 条」，实际可能只成功了一部分 | `LibraryTab.tsx:160-175` 顺序循环，第一处抛错就中断其余，而 `:169` 的 toast 用的是 `ids.length`（评审 `C-21`：`:446` 不是 toast，是 `SkillDrawer.onClose` 里的 `setOpenId(null)`） | WP-R5 |
| `R2-13` | P2 | `skill_events` 只增不删，每 10 分钟一次的维护拍里没有它的清理步骤 | `maintenance.ts:29-44` 的 `BeatResult` 现有 **14 项**（其中技能侧已有 5 项：修订裁剪 / 分享链接 / 中断任务 / 终态任务 / 用量聚合），全仓库没有 `DELETE FROM skill_events`（`skill_events` 只在 `repository.ts:392-397` 被读）。注意评审 `C-13`：原文写的「12 项」与「`:47-68` 是 `BeatResult`」都不对，`:47-68` 是 `runMaintenanceBeat` | WP-R6 |
| `R2-14` | P3 | v2 §12.3 要求的「孤儿断言」是死代码，从来没跑过 | `countOrphanRows():repository.ts:400-408` 全仓库只有定义、零调用 | WP-R6 |
| `R2-15` | P3 | 「成员会被告知拒绝原因」这句界面文案没有对应行为 | 文案 `i18n/messages/en/skill.ts:366`「the member was told why」；原因只写进审计 `service.ts:521`，成员 DTO 无此字段（`dto.ts:102-109`），面板也不显示 | WP-R5 |
| `R2-16` | P3 | 同一个网页导入第二次，任务永远无法应用（409），且任务行会永远停在 `succeeded` | 幂等键是 URL 而不是任务：`jobs.ts:271-279` + `:296-297`；任务行没有「已应用」列（`schema.ts:115-134` 的 `skill_import_jobs`） | WP-R6 |
| `R2-17` | **P0** | **管理台的「启用 / 停用」100% 失败**（评审新增，见 `C-12`）：行内开关与批量启停都报 `state must be one of draft, published, archived` | 客户端发 `{ enabled }` / `{ pinned }`（`src/components/console/api/skills.ts:396-410` → `setState` `:152-158`），管理侧路由只读 `body.state`（`src/app/api/admin/skills/[id]/state/route.ts:20-27`、`:43`）；成员侧路由有四个分支（`me/skills/[id]/state/route.ts:21`、`:59-79`）。受害者 `LibraryTab.tsx:166`、`:417`。零测试覆盖：`admin-routes.test.ts:77/84/208/242` 只发 `{ state }` | WP-R1 |

### 3.2 顺带记录的两个「不是缺陷但该改」的点

- `capsOf():service.ts:548-559` 用 `SELECT bytes FROM platform_skills` 把整表读进进程再求和，
  只为算一个总数；改成 `SELECT COALESCE(SUM(bytes),0)`。顺带：它列的「平台 N/300」
  与 `R2-03` 是同一个计数错误，一起修；并且它现在**只能**看到一个 owner 的归档数，
  平台归档上限无处显示（评审 `C-08`，见 §4.3 第 6 点）。
- `SKILL_LIMITS.compactCardUnits`（`src/lib/agent/limits.ts:312`）被声明但从未被判定使用
  （`grep` 全仓库只有这一行）；本轮**不删**（删常量是跨模块改动），只在 §13 登记为「声明未用」。

### 3.3 我**没有**复现、因此不作为本轮任务的审计结论

如实登记，防止下游把它们当成已确认事实去改：

1. 「抽屉的 `SkillScopeForm` 置顶需要额外按一次保存」——我读了 `SkillDrawer.tsx:411-447`
   与 `SkillScopeForm.tsx:103-112`，行为确实是「改开关 → 保存」，但这是**有意的表单提交语义**，
   不构成缺陷；本轮的做法是「另加一条立即生效的列表置顶」（§4.5），**不删**表单里的那条路径。
2. 「分享链接列表请求失败会渲染成空状态」——我确认 `ShareDialog.tsx` 没有读 `error`，
   但这段的失败路径依赖运行时（网络错误），静态阅读无法证实「一定显示为空」；
   本轮按「应当显式显示错误」处理（低成本、无风险），但不把它算作已复现缺陷。
3. 「`applyImportJob` 的应用不是原子」——它**是**原子的（`jobs.ts:298-304` 已用 `withTransaction`）。
   审计的这一条我判定为不成立，已剔除。
4. 「`bumpServed` 是死代码所以 served 计数丢失」——`bumpServed` 确实零调用
   （`repository.ts:350-354`），但 `served_count` 由 `bookkeeping.ts:97-99` 经
   `pipeline.ts:386` 写入，功能没有丢。仅把死函数删掉即可，不进验收。

---

## 4. 技术设计（按工作包）

每个工作包的结构固定：**现状 → 目标 → 精确改法（签名/伪代码）→ 取舍与反例 → 验收**。
下游按小节顺序实施，不要跨包合并。

### 4.1 WP-R1：编辑贯穿（修 `R2-01` / `R2-08` / `R2-09`）

**现状。** 编辑器需要六个字段（slug/name/description/when/body/tags），而列表接口刻意只给索引信息。
缺的 `body` 被 `?? ''` 兜成空串，随后又被当作「用户清空了正文」原样提交，服务端拒绝。
这不是「少一个字段」，而是**两处各自合理的设计在接缝上互相矛盾**。

**目标。** 编辑器打开的那一刻，它拿到的必须是一份**完整的 detail**，而不是列表行。

**改法（成员面板；管理员面板同构）。**

1. 把 `formOf` 的入参类型从 `SkillRow & { body?: string }` 收紧为 `SkillDetail`
   （`SkillsWorkbench.tsx:66-75`、`LibraryTab.tsx:60-69`），**删掉** `?? ''` 这个兜底——
   它是本次 bug 的藏身处，留着下次还会踩。收紧后 TypeScript 会指出所有仍在传列表行的地方，
   顺着报错改完即可（类型驱动，评审 `C-20`）。
2. 新增一个异步打开函数，复用抽屉已经在用的查询模式（`SkillDrawer.tsx:281-287` 的
   `useSkillQuery` → `getMySkill` / `getAdminSkill`）：

```ts
// SkillsWorkbench.tsx / LibraryTab.tsx 共用形状（各自 import 自己那一侧的两个接口）
const editRequest = useRef(0);

async function openEditorFromDetail(id: string): Promise<void> {
  const ticket = ++editRequest.current;          // 后点的赢，先点的响应作废
  setBusyIds((cur) => new Set(cur).add(id));
  setPageProblem(null);
  try {
    const detail = scope === 'admin' ? await getAdminSkill(id) : await getMySkill(id);
    if (ticket !== editRequest.current) return;  // 用户已经点了别的行
    setEditing({ mode: 'edit', id, form: formOf(detail) });
  } catch (error) {
    if (!isAbortError(error) && ticket === editRequest.current) {
      setPageProblem(describeSkillFailure(t, error));   // 行级失败进页面告警条，不进弹窗
    }
  } finally {
    setBusyIds((cur) => { const next = new Set(cur); next.delete(id); return next; });
  }
}
```

   行内按钮的 `onEdit` 改为调用它（`SkillsWorkbench.tsx:435-437`、`LibraryTab.tsx:424-426`）。
   `busyIds` 在两个面板里都已经存在（声明在 `SkillsWorkbench.tsx:189`，写入在 `withRow:240-256`），
   行按钮已经按它 `disabled`（`SkillRowActions.tsx:56/69/83/97`），
   所以「正在取详情」天然有转圈与禁用，不需要新状态。
   **不**引入 `expectedUpdatedAt`（评审 `C-01`：已移出本轮，见 §13 `L-R2-9`）。
3. 抽屉里的「编辑」不再发第二次请求，也**不需要**新增第二个回调：
   把已有的 `onEdit` 类型从 `(skill: SkillRow) => void` 收窄为 `(skill: SkillDetail) => void`
   （`SkillDrawerProps:67`、调用点 `SkillDrawer.tsx:469` 传的就是 `SkillDrawer.tsx:289` 那个完整 detail），
   父级把收到的 detail 直接喂 `formOf`。现在 `SkillsWorkbench.tsx:466-468` 把它丢掉只取 `id`，
   **这正是 P0 的成因**（评审 `C-20`）——改这一处比再加一条并行回调更短也更难走回头路。
4. **归档行**：在 `SkillRowActionButtons` 内部由 `skill.status === 'archived'` 推导出
   「编辑不可用」，不新增 `editable` 入参（`skill` 本来就是入参，状态就在里面，评审 `C-20`）：
   渲染为 `disabled` 并给 `title`（新文案键 `skill.action.editArchived`，中文「先恢复再编辑」）。
   这与服务端 `service.ts:200-202` 的拒绝保持一致。
5. **保存闸门与服务端对齐**：`SkillEditorDialog.tsx:71-72` 的 `canSave` 改为
   `isValidSlug(form.slug) && form.name.trim() !== '' && form.body.trim() !== ''`；
   「When to use」去掉 `required` 视觉标记（`SkillEditor.tsx:194-199`，`required` 在 `:196`），
   改标「建议填写」。
6. **字段级错误接到界面**：`SkillEditorDialog` 已有 `invalidField` 插槽（声明 `:21`、透传 `:111`）
   但两个调用方都没传。`describeSkillFailure` 的返回值补上 `field`（服务端
   `SkillError.details.field` 早就带了，`errors.ts:41-43`），调用方把它传给 `invalidField`，
   于是「Check the highlighted one」不再是一句空话。
7. **管理侧 state 路由补齐 `{ enabled }` / `{ pinned }`（`R2-17`，评审新增的 P0）**。
   现状：`src/app/api/admin/skills/[id]/state/route.ts` 只读 `body.state`，
   于是客户端发出的 `{ enabled }`（`LibraryTab` 行内开关与批量启停）和 `{ pinned }`
   （本轮要新增的置顶按钮）都被 `readState(undefined)` 判成 400 `SKILL_VALIDATION`。
   改法：照抄成员侧同一套语义（`me/skills/[id]/state/route.ts:20-79`）——

```ts
// src/app/api/admin/skills/[id]/state/route.ts
const KEYS = ['state', 'enabled', 'pinned'] as const;   // 管理侧没有 share 这个动词

export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const present = KEYS.filter((key) => body[key] !== undefined);
    if (present.length !== 1) {
      throw new SkillError('SKILL_VALIDATION',
        'send exactly one of state, enabled or pinned', { field: 'state' });
    }
    const actor = actorOf(auth);
    if (present[0] === 'state') {
      return ok(setAdminSkillState(actor, id, readState(body.state), readNote(body.note)));
    }
    if (present[0] === 'enabled') {
      return ok(toggleAdminSkill(actor, id, readBool(body.enabled, 'enabled')));
    }
    return ok(pinAdminSkill(actor, id, readBool(body.pinned, 'pinned')));
  });
}
```

   **服务层还缺一个函数**：`service.ts` 现在只有 `toggleAdminSkill`（`:419-425`），**没有**
   `pinAdminSkill`。新增它，形状与成员侧 `pinMemberSkill`（`:223-233`）同构，但用
   `anyScope(id)` 取行、`countPinned(current.ownerUserId)` 计数，并且同样带
   `!current.pinned` 的幂等判据（§4.3 第 5 点）。`readBool` 与成员侧同一个实现
   （`me/skills/[id]/state/route.ts:44-47`），抽到 `skills/http.ts` 共用，避免两份拷贝。
   **这一条不是可选项**：不做它，本轮新建的置顶按钮一上线就是死按钮，
   而「让已经宣称的能力真的成立」正是本轮的命题。

**取舍与反例。**

- 为什么不给列表 DTO 加 `body`：100 行 × 20 000 字符 ≈ 2 MB，列表响应会从十几 KB 涨到 2 MB，
  而列表页 99% 的时间不需要正文。否决。
- 为什么不「PATCH 时省略 body」：那样会变成「静默保留旧正文」，
  用户在编辑器里清空正文的意图会被吞掉，比报错更糟。所以必须让编辑器拿到真正文。
- 双击两行会发两个请求：用 `editRequest` 令牌保证只有最后一次生效，前一次响应被丢弃
  （不是 abort——`AbortController` 在这里收益为零，且要求 `getMySkill` 接 signal，
  而它已经支持 `signal`，所以也可以传；两者等价，选令牌是因为少一个依赖）。

**验收。** `AC-R2-01`、`AC-R2-02`、`AC-R2-03`。

### 4.2 WP-R2：版本历史完整性（修 `R2-02`）

**现状。** 同一个动作在两条路径上语义相反：

```
service.ts:140-147   snapshotContent():  if (after.fingerprint === before.fingerprint) return after;
                                          // 「The revision counter moves only when the visible text changed」
service.ts:251-258   setMemberSkillState(): if (status === 'published') { revision = current.revision + 1;
                                             writeRevision(...); }   // 不比较 fingerprint
service.ts:405-417   setAdminSkillState(): 只 setSkillState + record，不写版本
```

**目标。** 「发布」不产生版本；版本只由**正文/名称的可见变化**产生；成员与管理员两条路径逐字相同。

**改法。**

1. `setMemberSkillState`（`service.ts:241-262`）：删掉 `:251-257` 整段，改为与管理员路径同构：

```ts
export function setMemberSkillState(actor, id, status, note = ''): SkillDetailDto {
  const current = getSkill(actor.userId, id);
  if (!current) throw skillNotFoundError();
  assertStateTransition(current, status);
  const updated = setSkillState(actor.userId, id, status, actor.userId);
  invalidateForSkill(updated);
  // 发布不是内容变化：版本只由 snapshotContent() 在 fingerprint 改变时推进。
  // 发布这件事的证据在 skill_events（'state:published'），那里不会挤掉内容版本。
  record(actor, updated, `state:${status}`, note);
  return detailOf(updated, dtoContext(actor));
}
```

2. 边界确认：`draft → published` 前必须正文非空（`service.ts:156-160` 已保证），
   所以「已发布的内容」一定有对应的 revision 行——它由创建时的 `writeRevision`
   （`:187`）或某次 `snapshotContent`（`:208`）写下。因此删除发布快照**不会**产生
   「有版本号没有对应快照」的空洞。
3. 回归测试（必须能复现旧 bug）：改正文 3 次 + **12 次 draft↔published 往返**之后，
   断言 `revision === 4`（1 初始 + 3 次修改）、`skill_revisions` 里 4 条记录的
   `fingerprint` 互不相同、且快照数量仍是 4（没有被 12 次发布撑到 10 条上限后反噬）。
   之所以要写「往返」：`assertStateTransition:157` 拒绝同状态重复发布，单方向的「发布 12 次」
   根本构造不出来（评审 `C-25`）。
4. **已查证的既有测试状态**（评审 `C-15`）：`tests/` 里**没有**任何断言「发布 +1」的用例。
   `tests/unit/skills/repository.test.ts:77-87` 只断言 publish / archive 的状态与时间戳；
   必须保持绿色的是 `:59-66`（「只按正文变化 +1」）。所以本项改动比 v1 估计的要安全，
   但正因为没有测试钉着旧行为，**新增的回归测试就是唯一的护栏**，不能省。

**取舍与反例。**

- 会不会有人依赖「每次发布一份快照」来做发布审计？`skill_events` 已经逐次记录了
  `state:published`、操作者、时间与 note（`service.ts:127-138`），信息不但没少还更容易查。
- 已有的库里有大量重复快照，要不要清？**不清**。删除历史是不可逆操作，
  清理规则无法区分「重复的发布快照」和「用户故意写下的同名版本」。
  登记为 §13 的已知遗留。

**验收。** `AC-R2-04`。

### 4.3 WP-R3：容量与置顶语义（修 `R2-03` / `R2-07`）

**现状。** `countSkills` 统计**所有** status，于是「归档」既不能释放配额也不能被自动清理，
用户唯一的出路是硬删除（而硬删除会一起带走版本与附件）。另外置顶的判据在两处不一致。

**目标。** 配额约束的是**活着的**技能；归档是**有界**的（不是无界垃圾场）；置顶判据只有一种写法。

**改法。**

1. `repository.ts` 增加两个计数（`countSkills` 保留给「总行数」的显示用途）：

```ts
/** 占用配额的行：draft + published。归档不占配额（见 R2-03）。 */
export function countLiveSkills(ownerUserId: string | null): number
/** 归档区自身的上限，避免「归档无限、配额无限释放」。 */
export function countArchivedSkills(ownerUserId: string | null): number
```

2. `limits.ts` 的 `SKILL_LIMITS` 增加两个数（各约为主配额的三成）：

```ts
perUserCap: 100,
platformCap: 300,
archivedCap: 30,          // 新增：成员归档区
platformArchivedCap: 90,  // 新增：平台归档区
```

3. `assertCapacity` 改用 `countLiveSkills`，并新增 `assertArchivedBudget`；两者都带
   `details.kind`（`skillLimitError` 已支持 details，`errors.ts:54-56`，**`errors.ts` 真的不动**）：

```ts
export function assertCapacity(ownerUserId: string | null): void {
  const cap = ownerUserId === null ? SKILL_LIMITS.platformCap : SKILL_LIMITS.perUserCap;
  if (countLiveSkills(ownerUserId) >= cap) {
    throw skillLimitError(`this library is limited to ${cap} live skills; archive or delete one`,
      { kind: 'live', cap });
  }
}

export function assertArchivedBudget(ownerUserId: string | null): void {
  const cap = ownerUserId === null ? SKILL_LIMITS.platformArchivedCap : SKILL_LIMITS.archivedCap;
  if (countArchivedSkills(ownerUserId) >= cap) {
    throw skillLimitError(`the archive is limited to ${cap} skills; delete one to archive another`,
      { kind: 'archived', cap });
  }
}
```

   `assertArchivedBudget` 的调用点：`service.ts:241`（`setMemberSkillState`）与
   `:405`（`setAdminSkillState`）在 `status === 'archived'` 时、写库之前（管理侧用
   `current.ownerUserId` 作为 owner）。
   **两个方向的不对称必须写清楚（评审 `C-07`）**：
   - `archived → draft`（恢复）**不检查归档预算**，否则归档满了就永远恢复不出来；
   - 但恢复**必须检查活配额**（`assertCapacity`），否则活行会被推到 101，
     直接违反本节自己的命题「配额约束的是活着的技能」。
     满了就回 `SKILL_LIMIT_REACHED` / `details.kind='live'`，文案提示「先归档或删除一条」。
     这条用 `AC-R2-06` 的第二段钉住。
4. **原子性**（必须如实说明理由）：把 `assertCapacity` / `assertSlugFree` / `assertPinnedBudget`
   与 `INSERT` 一起包进 `withTransaction`（`insertSkill:repository.ts:182-222`）。
   **理由不是并发**——`node:sqlite` 是同步 API，`insertSkill` 全程没有 `await`，
   单进程内的「先查后写」不存在可交错的窗口；理由是**崩溃原子性与未来形状**：
   三条断言读到的状态若与写入不同源（比如将来某条断言改成读缓存），
   没有事务就会写成半条记录。文档不把这一条写成「修了并发 bug」。
   同理，`setSkillState` 的「归档预算断言 + 状态写入」也包一层 `withTransaction`
   （同一个理由，不是为了并发；`withTransaction` 可嵌套，`db.ts:913`）。
5. `assertPinnedBudget`（`:164-174`）已经有 `id != ?` 的自排除，
   真正的缺口在**服务层**：`pinMemberSkill:226` 与新加的 `pinAdminSkill`（§4.1 第 7 点）
   各加一个 `!current.pinned`：

```ts
if (pinned && !current.pinned && countPinned(owner) >= SKILL_LIMITS.pinnedMax) { ... }
```

   幂等语义：对已置顶的技能再置顶一次 = 200 + 无变化（这是「开关」应有的行为）。
   **错误码口径（评审 `C-22`）**：这条路径现在抛 `SKILL_CONFLICT`（`service.ts:226-228`），
   而 repository 的 `assertPinnedBudget` 抛 `SKILL_LIMIT_REACHED`。本轮**不改码**：
   开关动词满额 = `SKILL_CONFLICT`（与成员侧一致，也是界面 `describeSkillFailure` 已经处理的分支）；
   `SKILL_LIMIT_REACHED` + `details.kind` 只用于「活配额」与「归档预算」两种容量错误。
   不要声称「11 个码覆盖三种满」——那与代码不符。
6. `capsOf`（`service.ts:548-559`）：签名从 `capsOf(perUser: number)` 改为
   `capsOf(actorId: string)`，内部自己算四个计数，因为它现在**必须**同时知道
   「调用者自己的」和「平台的」两个维度（评审 `C-08`）：
   - `SELECT bytes FROM platform_skills` → `SELECT COALESCE(SUM(bytes),0) AS n FROM platform_skills`；
   - `skills` = `countLiveSkills(actorId)`、`platform` = `countLiveSkills(null)`；
   - DTO `SkillCapsDto`（`dto.ts:132-140`）增加五个字段：
     `archived` / `archivedCap`（调用者自己的归档区）、
     `platformArchived` / `platformArchivedCap`（平台归档区）、
     `orphans`（`countOrphanRows()`，同时满足 §4.6(b) 的运维可见性）。
   `settingsView:561-569` 的 `capsOf(countSkills(actorId))` 改为 `capsOf(actorId)`。

**取舍与反例。**

- 为什么不直接「归档不占配额、也不设上限」：那等于把个人库变成无限存储，
  一个成员可以归档 10 000 条，`platform_skills` 与它的 `body`（20 KB/条）会吃掉 200 MB。
  有界归档是「不让用户马上硬删除」与「不让存储无界」之间唯一的中间态。
- 为什么上限用 30/90 而不是 100/300：归档是「暂时不想删」的东西，不是主力库；
  30 条足够放下一季度的旧技能，且 30 × 20 KB ≈ 600 KB/人，可预测。
- 已有的库可能已经超限（比如归档了 80 条）：新的 `assertArchivedBudget` 只在**新增归档**时拒绝，
  不会让既有数据失效；用户恢复/删除即可回到界内。这一点必须有测试钉住（`AC-R2-06` 的第二段）。

**验收。** `AC-R2-05`、`AC-R2-06`、`AC-R2-07`。

### 4.4 WP-R4：让 `unmet` 变成真数字（修 `R2-04`）

**现状。** `skill_usage_daily.unmet` 的两个写入点都传 0，管理台却把它作为头条指标渲染。
一个恒为 0 的指标比没有指标更糟：它会让管理员相信「从来没有需求落空」。

**目标。** `unmet` 有一个能自解释、能归因到具体技能的语义：
**「选择器选中了这张卡，但预算装不下它」**。这个语义的价值在于它区分了两种完全不同的失败：
卡片根本没被选中（检索/作用域问题）与卡片被选中但被更重要的东西挤掉了（预算/顺序问题）。

**改法。** 需要的原料已经在手里：`src/lib/agent/inject/budget.ts:213-226` 把被挤掉的卡推进
`plan.degraded`（形状在 `:85-89`：`{ id, kind: 'gene'|'memory'|'guidance'|'capability'|'skill', reason: 'budget' }`，
其中 `id` 就是真实的 `platform_skills.id`，一路从 `select.ts:85` 的 `id: skill.id` 传下来），
而 `Placed.budget` 正是那个 `BudgetPlan`（声明 `pipeline.ts:333-336`）。
因此只改记账函数与它的一处调用：

```ts
// pipeline.ts:349-362
/** 每张放置的卡记一次 hints；每张被预算挤掉的卡记一次 unmet（v2 语义，spec §4.4）。 */
function recordSkillHints(
  placed: readonly { id: string; units: number }[],
  degraded: readonly { id: string; kind: string; reason: string }[],
): void {
  const day = utcDay();
  for (const entry of placed) {
    bookkeeping().push({ kind: 'skill', day, skillId: entry.id, source: 'card', hints: 1, fetched: 0, unmet: 0 });
  }
  for (const drop of degraded) {
    if (drop.kind !== 'skill') continue;      // 基因 / 记忆 / 指引 / 能力各有自己的记账
    bookkeeping().push({ kind: 'skill', day, skillId: drop.id, source: 'budget', hints: 0, fetched: 0, unmet: 1 });
  }
}
```

调用点 `pipeline.ts:389`：`recordSkillHints(budget.skill, budget.degraded)`。
`bookkeeping.ts:31-39` 的 `kind:'skill'` 条目本来就带 `unmet` 字段，无需改类型；
记账是**缓冲**写的（`push` 到达 200 条或 2 s 后由一个事务刷盘，`bookkeeping.ts:127-165`），
所以多出来的行数与热路径延迟无关。

**改名（不迁库）。** 数据库列名保持 `unmet`（改列名要迁移，收益为零）；
DTO 字段与界面文案改成「被预算挤掉」：

- `SkillStatsDayDto.unmet` → `dropped`；`SkillStatsDto.totals.unmet` → `dropped`（`dto.ts:172-185`）；
- `service.ts:636-690` 的查询与聚合跟着改名（`SUM(u.unmet) AS dropped`）；
- 客户端形状 `skills-shapes.ts:208/213/578/583` 跟着改名；
- i18n：`skill.stats.totalUnmet` → `skill.stats.totalDropped`
  （中「被预算挤掉」，英 "Dropped by budget"），`skill.stats.hintsHint` 的说明补一句
  「被挤掉说明卡片选对了但装不下，应当提高技能子池或减少置顶记忆」。
- `skill_usage_daily.source` 的取值集合从 `card | fetch` 扩为 `card | fetch | budget`
  （只是文档与测试的取值，`schema.ts:140-147` 没有 CHECK，无需 DDL）。

**补齐「为什么一张卡都没放」。** 这个信号**不能**塞进技能表（它没有技能可归因），
它属于运行面，而且**已经存在**：`src/lib/agent/types.ts:68-71` 的四个 skip 原因
（`skill_header_off` / `skill_error` / `skill_user_off` / `skill_master_off`），
由 `counters.ts:11-48` 的 `SkipCounters` 记在进程内 24 小时窗口，
`admin-service.ts:157` 的 `bySkip` 已经在管理台 Agent 统计里输出（且不过滤原因）。
本轮把它**镜像**到技能统计页（无新路由、无新表）：

- 常量落点：`src/lib/agent/types.ts`，紧挨 `SkipReason` 联合（`:67-71`）与
  `PERSISTED_SKIP_REASONS`（`:74-81`）——**不要**放 `skips.ts`（那个文件是「把该记的跳过写成活动行」的
  模块，`skips.ts:19-38`，把它拉进统计读路径只是多条边；评审 `C-24`）。
  导入链已查证**无环**：`counters.ts:1` 只有 type-only import，`service.ts` 也只需要这个元组。
- 类型：`bySkip: { reason: SkipReason; count: number }[]`（不是 `string`）。

```ts
// src/lib/agent/types.ts
export const SKILL_SKIP_REASONS: readonly SkipReason[] = [
  'skill_master_off', 'skill_user_off', 'skill_header_off', 'skill_error',
] as const;

// service.ts statsOf() 返回值追加
bySkip: skipCounters().snapshot()
  .filter((row) => SKILL_SKIP_REASONS.includes(row.reason))
  .map((row) => ({ reason: row.reason, count: row.count })),
```

`SkillStatsDto` 增加 `bySkip: { reason: SkipReason; count: number }[]`。
界面在「7/30/90 天」卡片下方加一行「本进程最近 24 小时：总闸关闭 N 次 / 成员关闭 N 次 /
请求头关闭 N 次 / 选择异常 N 次」，并在样本为空时明确写「进程重启后计数归零」
（这是进程内计数，`counters.ts:6-10` 已经这么声明）。

**取舍与反例。**

- 为什么不把 `unmet` 定义成「没有技能匹配」：那张表的主键是 `(day, skill_id, source)`，
  「没有匹配」时没有任何 `skill_id` 可以填。硬要塞一个哨兵 id（比如 `'-'`）
  会让聚合与「按技能排行」两处都出现幽灵行。否决。
- 为什么不干脆删掉这一列：它作为「预算挤掉」是真有用的（README §20.6 的排障表里
  「有卡片但 Agent 不用」与「卡片根本没进去」是两个不同问题）。删掉会丢掉一个真实信号。
- 会不会把「挤掉」记成两次（一次 hints 一次 unmet）？不会：两张卡互斥，
  `placed` 与 `degraded` 来自同一次 `allocateSkills` 遍历，同一张卡只会落在其中一边。

**验收。** `AC-R2-08`、`AC-R2-09`。

### 4.5 WP-R5：控制台完备性（修 `R2-05`、`R2-06`、`R2-10`、`R2-11`、`R2-12`、`R2-15`）

这是本轮体量最大的一包，但每一项都小而独立，按字母顺序实施即可。

**(a) 分页（`R2-05`）。** 服务端与客户端都已经支持游标，界面不读。改法：

- `SkillsWorkbench` / `LibraryTab` 各自持有一个 `extra` 追加状态
  `useState<{ rows: SkillRow[]; cursor: string | null }>`；第一页仍用 `useSkillQuery`
  （`list.data?.data`），后续页点「加载更多」把响应追加进 `extra`；
- `rows = [...(list.data?.data ?? []), ...extra.rows]`，`hasMore = (extra.cursor ?? list.data?.nextCursor) !== null`；
- **`extra` 何时清空**：`status` / `debouncedQuery` / `nonce`（任何写操作后的 `reload()`）任一变化时清空。
  用 `useEffect` 依赖这三项做 `setExtra({ rows: [], cursor: null })`——否则会出现
  「第二页属于旧过滤条件」的混排，这正是 §10 风险 6 说的那件事；
- 页大小保持 `PAGE_LIMIT = 100`（`SkillsWorkbench.tsx:55`），服务端上限也是 100
  （`repository.ts:110` 的 `clamp(1, 100)`）；
- **状态芯片必须一起改（评审 `C-11`）**：`summarizeSkills` 现在只看首页（`SkillsWorkbench.tsx:215`），
  追加页之后芯片数字就与列表对不上。改成对 `rows`（已加载行）计算，并在芯片旁标注「已加载 N 条」，
  **不要**假装知道总数（服务端没给）；`filterSkills` / `sortSkills` 继续在客户端对 `rows` 作用
  （注意 `source` 过滤器本来就是纯客户端，见 (d)）；
- 「加载更多」按钮在 `hasMore === false` 时消失而不是灰掉；进行中显示 `Loader2` 旋转并设
  `aria-busy`；按钮下方写「已显示 N 条」。

**(b) 导入取消与超时（`R2-06`）。** 改法：

- `POLL_LIMIT` 到达时**不再静默 return**：设置 `paneProblem = t('skill.import.pollExpired')`，
  文案「后台还在跑，界面已停止刷新。点『重新查看』继续，或『取消这次导入』。」
- 增加两个按钮：
  - 「取消这次导入」→ `cancelSkillImport(job.id)` → 关掉轮询、把 job 置为本地 `cancelled`；
  - 「重新查看」→ 重置 `polls.current = 0` 并立刻 `getSkillImport(id)`。
- **取消的两种结局都要处理（评审 `C-10`）**：`cancelImportJob` 在任务已终态时会抛
  `SKILL_CONFLICT`「this import already finished」（`jobs.ts:257-259`），而轮询到期时任务
  很可能**刚好跑完**。所以：
  - 成功 → toast 用**条件句**：「已取消」；额度只有在「已预占且模型没跑」时才退回
    （`refundIfReserved`，`jobs.ts:262`），所以**不要**承诺「额度已退回」；
    若本地知道本次调用还没开始（`job.status` 是 `queued` / `fetching`），才可以写「本次额度已退回」；
  - `SKILL_CONFLICT` → 不报错，改为刷新任务并显示「这次导入已经完成」，Apply 按钮出现。
    这条路径必须有测试（`AC-R2-11` 第二段）。
- 轮询本身改为**指数退避**：前 10 次 1.5 s，之后 3 s，上限 8 s，总预算仍是 40 次尝试
  （一个 60 s 内的编译不该被 3 s 的间隔拖到 2 分钟）。
- 组件卸载（`open` 变 false）时不发新请求（现有 `clearTimeout` 已保证），
  但**不要把 job 置空**——用户重开弹窗应当看到上次进度。

**(c) 列表置顶（`R2-07` 的界面侧 / 复活死导出）。** 改法：

- **前置条件**：`R2-17`（§4.1 第 7 点）必须先修。`setAdminSkillPinned` 现在打到只认 `{ state }`
  的管理侧路由，直接 400——不修路由，这个按钮对管理员就是死按钮。
- `SkillRowActions` 增加一个置顶按钮（`Pin` / `PinOff` 图标），调用既有的
  `setMySkillPinned(skill.id, !skill.pinned)`（`src/components/console/api/skills.ts:248-254`）/
  `setAdminSkillPinned(...)`（`:404-410`）；`onPin` 通过 `SkillRowActions` 接口（`SkillRowActions.tsx:18-24`）
  加到 props，并在 `SkillList.tsx:183-192`、`:273-282` 两处把它转下去（**唯一挂载点**，评审 `C-02`）。
- **不做本地猜测的上限禁用**：面板手里只有当前页的行，`pinned` 计数在分页后必然低估；
  与 §4.4 同一套诚实原则——不显示自己算不准的约束。到达上限时服务端回
  `SKILL_CONFLICT`「at most 3 skills may be pinned」（`service.ts:226-228`），
  由 `pageProblem` 原样呈现。若将来把 `pinnedCap` 放进列表响应，再考虑前置禁用（登记在 §13）。
- 成功后 `reload()`（与 `withRow:240-256` 一致的既有模式，不做乐观更新——
  置顶会改变 `served` 排序，乐观更新会让列表跳动）。
- 抽屉里的 `SkillScopeForm` 那条路径**保留**（表单语义合理），两条路径写同一个字段。

**(d) 过滤器语义（`R2-10`）。** 改法：

- 成员面板的来源选项从 `all | mine | platform | offered` 改为 `all | offered`
  （`skills-view.ts:46` 的常量按面板分叉：`SKILL_SOURCE_FILTERS` 保持全集，
  新增 `MEMBER_SOURCE_FILTERS` 与 `ADMIN_SOURCE_FILTERS`）；
- `offered` 的语义收紧为 `shareState === 'offered'`（现在 `!== 'none'` 会把 adopted/rejected 也算进去，
  `skills-view.ts:163`），文案从「已共享」改成「等待审核」；
- 管理员面板保留 `all | platform | user | offered`，其中 `user` 是「成员提交的」，
  与 `owner` 过滤器（`:105`）不重叠。

**(e) 错误通道分离（`R2-11`）。** 把单一 `problem` 拆成两个状态：
`pageProblem`（页面顶部告警条）与 `editorProblem`（弹窗内错误槽）。
行级动作失败写 `pageProblem`，保存失败写 `editorProblem`，关闭弹窗时清 `editorProblem`。
抽屉与分享弹窗各自持有自己的错误状态（`ShareDialog` 的 `shares.error` 必须被读，见 §3.3-2）。

**(f) 批量动作的诚实结果（`R2-12`）。** 改法：

- `LibraryTab` 的批量启停改为 `Promise.allSettled`，统计 `fulfilled` / `rejected`；
- toast 文案按结果分支：全成功「已更新 N 条」、部分失败「成功 X 条，失败 Y 条（可重试）」，
  失败的行在列表里保留选中，成功的取消选中；
- 失败详情写 `pageProblem`（第一条错误 + 「共 Y 条失败」）。

**(g) 拒绝原因对成员可见（`R2-15`）。** 数据在 `skill_events`（`service.ts:515-523` 的 `rejectOffer`
写 `kind='reject'`、`detail=trimmed`）。改法：

- `repository.ts` 新增一个点查（走既有索引 `skill_events(skill_id, at DESC)`，`schema.ts:97`）：

```ts
export function latestReviewEvent(skillId: string): { detail: string; at: number } | null
// SELECT detail, at FROM skill_events WHERE skill_id = ? AND kind = 'reject' ORDER BY at DESC LIMIT 1
```

- `dto.ts` 的 `SkillDetailDto` 增加 `reviewNote: string | null` 与 `reviewedAt: number | null`；
  `toSkillDetail` 的 `extra` 形状（`dto.ts:324-338`）增加这两个值。
- **两个 detail 构造函数都要喂（评审 `C-06`）**：`detailOf`（`service.ts:110-116`）与
  `adminDetailOf`（`:118-125`）。后者不全是因为 `SkillAdminDetailDto extends SkillDetailDto`
  （`dto.ts:111-115`）而 `toSkillAdminDetail` 靠 spread 复用 `toSkillDetail`（`:340-356`），
  少喂一处就是类型错误或 `undefined`。
- 成员抽屉的「分享」区在 `shareState === 'rejected'` 时显示这段原因 + 时间，
  并把「再次提交审核」按钮打开（`offerMemberSkill:277-285` 只拒绝 `offered → offered`，
  所以 `rejected → offered` 这条路是通的）。
- 管理员侧的 `alreadyRejected` 文案（`en/skill.ts:366`）保持——本轮之后它是真的了。

**验收。** `AC-R2-10` … `AC-R2-15`。

### 4.6 WP-R6：留存与卫生（修 `R2-13`、`R2-14`、`R2-16`）

**(a) `skill_events` 清理（`R2-13`）。**

- `repository.ts` 增加 `pruneSkillEvents(days: number): number`：
  `DELETE FROM skill_events WHERE at < ?`（`at` 是毫秒时间戳，`schema.ts:98` 已有 `skill_events(at DESC)` 索引）。
- `limits.ts` 增加 `SKILL_LIMITS.eventRetentionDays = 180`（与 `skill_usage_daily` 的
  `usageRetentionDays = 180`（`limits.ts:310`）同口径；`agent_runs` 用的是可配置的
  `config.retention.runsDays`，不是同一个来源，别写成一致）。
- `maintenance.ts`：`BeatResult`（`:29-44`，现有 14 项）增加 `skillEventsPruned` 字段，
  `runMaintenanceBeat`（`:47-68`）增加一行
  `skillEventsPruned: pruneSkillEvents(SKILL_LIMITS.eventRetentionDays)`。
  **不需要改任何既有测试**（评审 `C-14`）：仓库里没有 maintenance 测试文件，
  唯二触碰维护拍的是 `effect.test.ts:240`（取 `.effectPurged`）与
  `admin-adoption.test.ts:191-192`（`toMatchObject`），都不是深比较。
  改类型即可，v1 的「大量红」是误判。
- 注意：`skill_events` 没有外键（刻意的，审计要比对象活得久，`schema.ts:85-96`）。
  删技能时事件**不**跟着删——180 天后自然消失，这正是我们要的语义。

**(b) 孤儿断言真的跑起来（`R2-14`）。**

- `countOrphanRows()` 已经有实现且零调用（`repository.ts:400-408`）。接到维护拍上：
  `BeatResult` 增加 `skillOrphans: number`，`runMaintenanceBeat` 增加
  `skillOrphans: countOrphanRows()`。
- **运维可见的数据通路（评审 `C-08`）**：维护拍的返回值不落库、也没有接口读它，
  所以「设置页能看到孤儿行数」必须靠另一条路——即 §4.3 第 6 点把 `countOrphanRows()`
  放进 `capsOf`，让 `SkillCapsDto.orphans` 走 `/api/admin/skills/settings` 出去。
  两处都接是**有意**的：维护拍负责发现（日志/度量），设置页负责展示（人看）。
- 成本：两条 `NOT IN` 全表计数，每 10 分钟一次，在 300 + 30·N 行的规模上可忽略；
  空库返回 0。

**(c) 导入幂等按任务而不是按 URL（`R2-16`）。**

- `schema.ts` 的 `skill_import_jobs` 增加一列 `applied_skill_id TEXT`（可空，无外键）
  并把它加进该模块的 `ADDITIVE_COLUMNS` 数组（现在是空的，`schema.ts:157`；
  该数组已接在 `db.ts:639` 的 `SKILL_ADDITIVE_COLUMNS` 里，旧库启动自动补列）。
- **读出来需要三个文件（评审 `C-02`）**：`skills/rows.ts:184-202` 的 `SkillImportJobRow`
  加 `applied_skill_id: string | null`；`skills/types.ts:243` 起的 `SkillImportJob` 加
  `appliedSkillId: string | null`；`jobs.ts:35-58` 的 `toJob` 映射它。
- `jobs.ts`：
  - `applyImportJob` 的幂等判据从「本人已有同 URL 的技能」改为「**本任务**已应用」：

```ts
if (job.appliedSkillId !== null) throw skillConflictError('this import was already applied');
```

  - 应用成功后在同一条事务里写回 `applied_skill_id`（`:298-304` 的 `withTransaction` 内加一句
    `UPDATE skill_import_jobs SET applied_skill_id = ?, updated_at = ? WHERE id = ?`）。
  - 新增可选参数 `mode: 'create' | 'refresh'`（默认 `create`）：
    - `create`：现行为；若本人已有同 `source_url` 的技能，返回 409，
      **但错误文案要指名**：「`a skill imported from this page already exists (<slug>); `
      `re-apply with mode='refresh' to update it`」；
    - `refresh`：把 draft 的正文 / 名称 / 描述 / `when` 写进那条既有技能。
- **`refresh` 必须落到 service 层（评审 `C-04`）**：`snapshotContent()` 是
  `service.ts:141` 的模块私有函数，`jobs.ts` 调不到，而「文本变了才 +1、`actor='import'`」
  这套语义只由它表达。所以 `service.ts` 新增一个导出函数：

```ts
// service.ts —— 本轮新增；jobs.ts 调用它，不自己拼 updateSkillRow + writeRevision
export function refreshSkillFromImport(
  actor: SkillActor,
  skillId: string,
  draft: SkillDraft,
  patch: { slug?: string; name?: string },
  note: string,
): Skill;   // 调用 updateSkillRow + snapshotContent(actor, before, after, note)，actor 记 'import'
```

  `refresh` 的三条边界：
  1. 目标技能**已被删除** → 退化为 `create`（不报错：用户的意图是「让这个网页的内容进来」，
     不是「更新那条已不存在的记录」）；
  2. 目标技能 `status === 'archived'` → 409，文案「先恢复再刷新」（与
     `updateMemberSkill:200-202` 一致）；
  3. draft 的 slug 与所有者库里另一条技能冲突 → 照 `validateSkillInput` + `assertSlugFree`
     的既有行为回 409（不要静默改名）。
- 路由 `POST /api/me/skills/imports/{id}/apply` 接受 `{ mode?: 'create' | 'refresh', slug?, name? }`，
  默认值保持 `create`，**向后兼容**（现有客户端不传即旧行为）；
  **`create` 回 201、`refresh` 回 200**（评审 `C-23`：现在恒 201，而更新既有一行回 201 是错的）。
  响应体不变——仍然返回完整 detail（`apply/route.ts:45` 现在就是这样），所以
  `version` 天然就在里面，v1 风险 7 说的「返回 revision」不需要额外改动。
- **界面上必须可达（评审 `C-05`）**：`SkillImportDto` 增加 `appliedSkillId: string | null`
  （§6.2 已改），`ImportDialog` 据此渲染：
  - 已应用 → 顶部一条 `Badge`「已应用」+ 两个按钮「刷新内容」（`apply` + `mode:'refresh'`）
    与「打开技能」（`onOpen(appliedSkillId)`）；
  - 未应用 → 现有 Apply 流程；
  - `appliedSkillId` 指向的技能已被删除（打开时 404）→ 退化显示「已应用（技能已删除）」
    并把按钮换成「重新创建」。
  没有这一段，`R2-16` 修完仍然只有 API 可用、界面用不上——那就是「设计说做了、产品没做」。

**取舍与反例。**

- 为什么不做「后台定时比对远端并自动更新」：v2 的 L-SK-5 明确「导入是快照」，
  自动更新会让注入内容在用户不知情时改变，那是安全与可预测性的倒退。手动 `refresh` 是正解。
- `applied_skill_id` 为什么不加外键：技能被删后任务行要保留（30 天留存），
  外键会把它级联删掉或阻塞删除。与 `skill_events` 同一理由。

**验收。** `AC-R2-16`、`AC-R2-17`、`AC-R2-18`。

---

## 5. 文件与模块改动计划

> 「改」= 修改既有文件，「新」= 新增文件。每个文件只写一句话意图。
> 所有路径以 `src/` 为根。

### 5.1 领域层（`src/lib/agent/skills/`）

| 文件 | 动作 | 意图 |
| --- | --- | --- |
| `repository.ts` | 改 | 新增 `countLiveSkills` / `countArchivedSkills` / `assertArchivedBudget` / `pruneSkillEvents` / `latestReviewEvent`；`assertCapacity` 改判据并带 `details.kind`；`insertSkill` 三条断言 + INSERT 包进 `withTransaction`；删掉零调用的 `bumpServed` |
| `service.ts` | 改 | `setMemberSkillState` 去掉版本写入；归档转换前查归档预算、恢复前查活配额；`pinMemberSkill` 加 `!current.pinned`；**新增 `pinAdminSkill`**（§4.1 第 7 点的前置）；**新增 `refreshSkillFromImport`**（§4.6(c)）；`detailOf` 与 `adminDetailOf` 各带出 `reviewNote`/`reviewedAt`；`capsOf` 改签名（`actorId`）+ `SUM(bytes)` + 四计数 + `orphans`；`statsOf` 字段改名 + `bySkip` |
| `dto.ts` | 改 | `SkillCapsDto` 加 `archived` / `archivedCap` / `platformArchived` / `platformArchivedCap` / `orphans`；`SkillDetailDto` 加 `reviewNote` / `reviewedAt`（`toSkillDetail` 的 `extra` 形状同步）；`SkillStatsDto` 的 `unmet`→`dropped` 并加 `bySkip`；**`SkillImportDto` 加 `appliedSkillId`** |
| `revisions.ts` | 改 | 只在注释里把「发布不写版本」的契约写清楚（实现不动，`pruneRevisions`/`pruneAllRevisions` 保持不变） |
| `import/jobs.ts` | 改 | 幂等键改为 `applied_skill_id`；新增 `mode: 'create' \| 'refresh'`；`refresh` 调 `service.refreshSkillFromImport`；`toJob` 映射 `appliedSkillId` |
| `rows.ts` | 改 | `SkillImportJobRow` 加 `applied_skill_id`（评审 `C-02`：不读出来，幂等判断无从下手） |
| `types.ts` | 改 | `SkillImportJob` 加 `appliedSkillId: string \| null`（评审 `C-02`） |
| `http.ts` | 改 | 把成员侧路由里的 `readBool`（`me/skills/[id]/state/route.ts:44-47`）抽上来成为共用导出，管理侧路由复用它 |
| `schema.ts` | 改 | `skill_import_jobs` 加 `applied_skill_id TEXT`，并把它加进本文模块的 `SKILL_ADDITIVE_COLUMNS`（现在是空数组，`:157`） |

### 5.2 注入与记账（`src/lib/agent/`）

| 文件 | 动作 | 意图 |
| --- | --- | --- |
| `pipeline.ts` | 改 | `recordSkillHints(placed, degraded)` 双参数；调用点传 `budget.degraded` |
| `maintenance.ts` | 改 | `BeatResult` 加 `skillEventsPruned` 与 `skillOrphans`，各接一行（无需改既有测试，`C-14`） |
| `limits.ts` | 改 | `SKILL_LIMITS` 加 `archivedCap` / `platformArchivedCap` / `eventRetentionDays`（数字在 `src/lib/agent/limits.ts:272-314`，`skills/limits.ts` 只是再导出） |
| `types.ts` | 改 | **新增导出** `SKILL_SKIP_REASONS`（四个 `skill_*` 原因），紧挨 `SkipReason` 联合与 `PERSISTED_SKIP_REASONS`（评审 `C-24`：不要放 `skips.ts`） |

### 5.3 路由（**只改既有，202 不变**）

| 文件 | 动作 | 意图 |
| --- | --- | --- |
| `app/api/admin/skills/[id]/state/route.ts` | 改 | **评审新增（`R2-17`）**：补齐 `{ enabled }` / `{ pinned }` 两个分支（照抄成员侧的 `KEYS` 语义），否则管理台开关与置顶永久 400 |
| `app/api/me/skills/imports/[id]/apply/route.ts` | 改 | 接受可选的 `{ mode }`，默认 `create`；`refresh` 回 200、`create` 回 201 |
| `app/api/admin/skills/stats/route.ts` | 改 | 传 `days` 不变，响应体多 `dropped` / `bySkip`（形状由 DTO 决定） |

> **`app/api/admin/skills/[id]/route.ts`（PATCH）与 `app/api/me/skills/[id]/route.ts`（PATCH）本轮不动**——
> `expectedUpdatedAt` 已移出（评审 `C-01`）。把这一句写出来，是为了让下游看到「不改」也是结论。

### 5.4 控制台（`src/components/console/`）

> **路径更正（评审 `C-03`）**：`api/skills.ts` 与 `api/skills-shapes.ts` 在
> `src/components/console/api/`，不是 `src/components/console/skills/api/`（该目录不存在）。

| 文件 | 动作 | 意图 |
| --- | --- | --- |
| `skills/SkillsWorkbench.tsx` | 改 | `openEditorFromDetail` 异步取详情；`formOf` 收紧为 `SkillDetail`；`pageProblem`/`editorProblem` 分离；分页 `extra` 状态与「加载更多」；芯片按已加载行计算；成员来源过滤器改为 `all｜offered`；抽屉 `onEdit` 直接喂 detail |
| `skills/LibraryTab.tsx` | 改 | 同上（管理员侧）；批量动作改 `allSettled` 并逐条报结果；保留 `all｜platform｜user｜offered` |
| `skills/SkillRowActions.tsx` | 改 | `SkillRowActions` 接口加 `onPin`；归档时编辑按钮由 `skill.status` 推导为 `disabled` + `title`（**不新增 `editable` 入参**，评审 `C-20`）；置顶按钮走 `setMySkillPinned`/`setAdminSkillPinned` |
| `skills/SkillList.tsx` | 改 | **评审补漏（`C-02`）**：把 `onPin` / 新的编辑语义转给 `SkillRowActionButtons`——它才是唯一挂载点（`:183-192` 表格、`:273-282` 卡片），不改它按钮不渲染 |
| `skills/SkillEditorDialog.tsx` | 改 | `canSave` 加正文非空；`invalidField` 由调用方真正传入。（`expectedUpdatedAt` 已移出，评审 `C-01` —— 保存发生在父面板，这个组件本来就不是合适的持有者） |
| `skills/SkillEditor.tsx` | 改 | 「When to use」由必填改成建议填写（与服务端一致） |
| `skills/ImportDialog.tsx` | 改 | 轮询指数退避；到期显式提示 + 「重新查看」+ 「取消这次导入」（调 `cancelSkillImport`，含 409「已经完成」分支）；「已应用」徽标 + 「刷新内容」/「打开技能」 |
| `skills/ShareDialog.tsx` | 改 | 链接列表失败时显示错误而不是空状态 |
| `skills/SkillDrawer.tsx` | 改 | `rejected` 时显示审核原因与时间 + 「再次提交审核」；`onEdit` 的 prop 类型收窄为 `(skill: SkillDetail) => void` |
| `skills/SkillsStatsTab.tsx` | 改 | `unmet`→`dropped`（本地类型 `:26`、聚合 `:33-36`、渲染 `:139`）；图表增加 `dropped` 系列；新增 `bySkip` 一行（含「进程重启归零」说明） |
| `skills/SkillsSettingsTab.tsx` | 改 | 容量卡增加「归档 N/M」「平台归档 N/M」与「孤儿行 N」 |
| `skills/skills-view.ts` | 改 | 新增 `MEMBER_SOURCE_FILTERS` / `ADMIN_SOURCE_FILTERS`；`matchesSource` 的 `offered` 收紧为 `=== 'offered'`（`:163`）；`describeSkillFailure` 补 `field` |
| `skills/skills-copy.ts` | 改 | 新增/改名文案键映射（`totalDropped`、`editArchived`、`pollExpired`、`cancelImport`、`reloadImport`、`reviewNote`、`archivedCap`、`orphans`…） |
| `api/skills.ts` | 改 | `applySkillImport` 增加可选 `mode`；`cancelSkillImport` 开始被调用（`:338`）；返回体读 `appliedSkillId` |
| `api/skills-shapes.ts` | 改 | `SkillStatsView` 增 `dropped` / `bySkip`；`SkillDetail`/`SkillAdminDetail` 增 `reviewNote` / `reviewedAt`；`SkillSettingsView.caps` 增归档四字段 + `orphans`；`SkillImportView` 增 `appliedSkillId`（`:230-247`） |

### 5.5 i18n（`src/i18n/messages/{en,zh-CN}/skill.ts`）

**评审 `C-09`：v1 只点了 8 个键，实际需要 31 个（新增 29 / 改名 2）。** 逐组如下——
仓库有逐键比对测试（en / zh-CN 双向），漏一个即红，所以这份清单就是验收表：

| 组 | 键 | 数量 |
| --- | --- | --- |
| 统计 | `stats.totalDropped`（改名，原 `totalUnmet`）、`stats.droppedSeries`、`stats.bySkipTitle`、`stats.bySkipRestart`、`stats.bySkipMasterOff`、`stats.bySkipUserOff`、`stats.bySkipHeaderOff`、`stats.bySkipError` | 8 |
| 列表 / 行内 | `action.editArchived`、`action.pin`、`action.unpin`、`list.filterOffered`（改名，语义从「已共享」改为「等待审核」） | 4 |
| 分页 | `list.loadMore`、`list.shownCount`、`list.shownHint`（「已加载」说明） | 3 |
| 批量 | `toast.bulkPartial`（成功 X / 失败 Y） | 1 |
| 导入 | `import.pollExpired`、`import.cancel`、`import.reload`、`import.cancelled`、`import.cancelTooLate`（409「已经完成」）、`import.appliedBadge`、`import.refresh`、`import.openApplied` | 8 |
| 设置 | `settings.archivedCap`、`settings.platformArchivedCap`、`settings.orphans` | 3 |
| 抽屉 | `drawer.reviewNote`、`drawer.reoffer` | 2 |
| 编辑 | `editor.whenOptional`（替换「必填」标记的那句） | 1 |
| **合计** | | **31（新增 29 / 改名 2）** |

`en/skill.ts` 与 `zh-CN/skill.ts` 逐键对应；`alreadyRejected` 的文案保持不变（本轮之后它才成立）。
`en/skill.ts:366` 的「the member was told why」这句话，本轮之后第一次有了对应的行为。

### 5.6 测试

| 文件 | 动作 | 意图 |
| --- | --- | --- |
| `tests/unit/skills/history.test.ts` | 新 | `AC-R2-04`：发布不再产生版本；内容变更仍产生版本 |
| `tests/unit/skills/capacity.test.ts` | 新 | `AC-R2-05/06/07`：活/归档双计数、归档预算、**恢复仍受活配额约束**、置顶幂等 |
| `tests/unit/skills/metrics.test.ts` | 新 | `AC-R2-08/09`：预算挤掉记 `unmet`；`bySkip` 过滤只出四个 skill 原因 |
| `tests/unit/skills/retention.test.ts` | 新 | `AC-R2-16/17`：事件清理、孤儿断言接进维护拍 |
| `tests/unit/skills/import-refresh.test.ts` | 新 | `AC-R2-18`：同一任务二次应用 409、`refresh` 更新既有技能并产生版本、目标已删除时退化为 create |
| `tests/unit/skills/api/admin-routes.test.ts` | 改 | **`AC-R2-22`（`R2-17`）**：`{ enabled }` / `{ pinned }` 两个分支各一条；stats 响应体的 `dropped` / `bySkip` |
| `tests/unit/skills/api/me-routes.test.ts` | 改 | apply 幂等改成「同一任务二次 apply」（现有 `:261-276` 只测「没有草稿」）；`refresh` 分支与 200/201 的区别 |
| `tests/ui/skills/skills-view.test.ts` | 改 | `AC-R2-12`：新过滤器常量与 `offered` 语义（**新增**用例，现在文件里没有任何 `SKILL_SOURCE_FILTERS` 断言，评审 `C-16`） |
| `tests/ui/skills/skills-wire.test.tsx` | 改 | `AC-R2-01/02/03/10/11/13/14/15/23/24`：编辑器取详情、归档禁用、分页加载 + 芯片、取消导入（含 409）、置顶、错误通道、审核原因、已应用徽标 |
| ~~`tests/unit/agent/maintenance-*.test.ts`~~ | **不需要改** | 评审 `C-14`：这些文件不存在，也没有 `BeatResult` 深比较。v1 的这一行是误判，已删 |

---

## 6. 接口设计（全部为兼容性增量）

### 6.1 REST 增量

| 方法与路径 | 状态 | 增量 | 兼容性 |
| --- | --- | --- | --- |
| `POST /api/admin/skills/{id}/state` | 既有 | ① **评审新增（`R2-17`）**：从「只认 `{ state }`」扩为 `{ state }` / `{ enabled }` / `{ pinned }` 三选一（与成员侧同一套「恰好一个键」语义）；② 归档前查归档预算、恢复前查活配额 | ① 纯增量：现有只发 `{ state }` 的调用方行为不变；② 新增 `409 SKILL_LIMIT_REACHED` + `details.kind`（`errors.ts` 不动） |
| `POST /api/me/skills/{id}/state` | 既有 | ① `{pinned}` 分支改为幂等（已置顶再置顶返回 200 无变化）；② 归档前查归档预算、恢复前查活配额 | ① 只会少报一个错，不会多报；② 同上 |
| `POST /api/me/skills/imports/{id}/apply` | 既有 | 可选 `{ mode: 'create' \| 'refresh' }`；`create` 回 **201**、`refresh` 回 **200**；响应体不变（完整 detail） | 默认 `create` = 旧行为（旧客户端只看 body，不看 201/200 的区别，但我们仍然要给对） |
| `DELETE /api/me/skills/imports/{id}` | 既有 | 无（界面开始真正调用它）；终态任务仍回 `409 SKILL_CONFLICT`，界面按「已经完成」处理 | — |
| `GET /api/admin/skills/stats` | 既有 | 响应体：`days[].unmet` → `days[].dropped`，`totals.dropped`，新增 `bySkip[]` | 破坏性字段改名，但调用方只有本仓库控制台，同一次提交内同步（§9.3） |
| `GET /api/admin/skills/settings` | 既有 | `caps` 增 `archived` / `archivedCap` / `platformArchived` / `platformArchivedCap` / `orphans` | 纯增量 |
| `GET /api/me/skills/{id}`、`/api/admin/skills/{id}`、`/imports/{id}` | 既有 | detail 增 `reviewNote` / `reviewedAt`；import 增 `appliedSkillId` | 纯增量 |
| `PATCH /api/me/skills/{id}`、`PATCH /api/admin/skills/{id}` | 既有 | **无（本轮不改）** | 评审 `C-01`：`expectedUpdatedAt` 移出本轮 |

**错误码。** 不新增码。`SKILL_LIMIT_REACHED` 覆盖「活配额满」与「归档区满」两种，
靠 `details.kind`（`'live' | 'archived'`）区分——`skillLimitError` 早就支持 details
（`errors.ts:54-56`），所以**`errors.ts` 不动**，v2 契约「11 个码是唯一事实来源」保持。
**置顶满额不在此列（评审 `C-22`）**：服务层的开关路径抛 `SKILL_CONFLICT`（`service.ts:226-228`），
这是现状，本轮不改，也不要把三件事合并成一句话。

**不做并发令牌（评审 `C-01`）。** `expectedUpdatedAt` 已移出本轮，理由与将来要补的 6 处改动见 §13 `L-R2-9`。

### 6.2 DTO 增量一览

```
SkillCapsDto        + archived: number          + archivedCap: number
                    + platformArchived: number  + platformArchivedCap: number
                    + orphans: number
SkillDetailDto      + reviewNote: string|null   + reviewedAt: number|null
SkillStatsDayDto    unmet → dropped
SkillStatsDto       totals: { hints, fetched, dropped }   + bySkip: { reason: SkipReason; count: number }[]
SkillImportDto      + appliedSkillId: string|null      （评审 C-05：不外露则界面无法「刷新内容」）
```

### 6.3 客户端面不变

`GET /api/v1/skills`、`GET /api/v1/skills/{slug}`、`GET /api/skills/share/{token}`、
请求头 `x-aragon-skills`、响应头 `x-aragon-agent: … skill=N`、日志列 `agent_applied: sN`
**逐字节不变**。本轮不碰客户端契约，这是「默认全关仍然字节一致」这条不变量的延续。

---

## 7. 数据模型

### 7.1 无新表

57 张表不变。本轮不新增任何表，也不删任何表。

### 7.2 一个增量列

```sql
ALTER TABLE skill_import_jobs ADD COLUMN applied_skill_id TEXT;
```

- 位置：`src/lib/agent/skills/schema.ts` 的 `skill_import_jobs` DDL 末尾，
  并同键加入该模块的 `ADDITIVE_COLUMNS` 数组（当前为空数组，`:157-159`）；
- 语义：本任务被应用后指向产生的（或刷新的）技能 id；`NULL` = 未应用；
- 刻意**不加外键、不加索引**：技能删除后任务行要留着（30 天留存），
  查询形态是 `WHERE id = ?`（主键点查），永远不需要按它反查；
- 旧库升级：`db.ts` 的 `ADDITIVE_COLUMNS` 机制在启动时 `ALTER`，不丢行（v2 已用同一机制两次）。

### 7.3 语义澄清（不迁库）

| 对象 | 旧语义 | 新语义 | 是否需要迁移 |
| --- | --- | --- | --- |
| `skill_usage_daily.unmet` | 设计意图「没有匹配」；实际恒 0 | 「选中但被预算挤掉」 | 不需要（历史行都是 0，与新语义不冲突） |
| `skill_usage_daily.source` | `card` / `fetch` | `card` / `fetch` / `budget` | 不需要（列上无 CHECK） |
| `platform_skills.status='archived'` | 占配额 | 不占活配额，占独立的归档预算 | 不需要 |
| `skill_revisions` 的发布快照 | 每次发布一份 | 不再产生 | 不需要（历史保留，见 §13） |

### 7.4 索引评估

| 查询 | 现有索引 | 结论 |
| --- | --- | --- |
| `countLiveSkills` / `countArchivedSkills` | `platform_skills(scope, status, enabled)`（`schema.ts:54-55`）、`platform_skills(owner_user_id, status)`（`:52-53`） | 够用，无需新增 |
| `skill_events` 取最近一次 `reject` | `skill_events(skill_id, at)`（`:97`） | 够用 |
| `skill_events` 按时间清理 | `skill_events(at)`（`:98`） | 够用 |
| `skill_share_links` 按技能列 | **无** `skill_id` 索引（`shares.ts:19` 按它过滤） | 本轮**不动**：单个技能的分享链接极少（≤10），全表扫描在几百行规模上可忽略；登记为 §13 |

---

## 8. UI / UX 规格

### 8.1 交互清单（逐条对应缺陷）

| 场景 | 现在 | 本轮之后 |
| --- | --- | --- |
| 点行内「编辑」 | 必定报 `body is required` | 行按钮转圈 → 弹窗打开时正文已在；失败给出可读原因 |
| 归档行点「编辑」 | 可点，必失败 | 禁用 + 悬浮说明「先恢复再编辑」 |
| 正文为空点「保存」 | 可点，点了才报错 | 灰掉，并在正文框旁标「必填」 |
| 第 101 行起 | 静默消失 | 底部「加载更多」+「已显示 N 条」 |
| 追加第二页后看状态芯片 | —— | 芯片按**已加载**行计算并标注，不会出现「显示 180 条 / 草稿 60」这种自相矛盾 |
| 导入卡住 60 s | 步骤条永久停住 | 提示 +「重新查看」+「取消这次导入」 |
| 点「取消这次导入」时它刚好跑完 | —— | 不报错，刷新为「已完成」，Apply 按钮出现 |
| 同一个网页想再导一次 | 409，且没有出路 | 弹窗顶部「已应用」+「刷新内容」（走 `refresh`，产生一个版本）/「打开技能」 |
| 管理台行内启停 / 批量启停 | **100% 报 `state must be one of …`**（`R2-17`） | 真的落地；批量部分失败时逐条报结果 |
| 想置顶 | 只能进抽屉 → 作用域 → 保存 | 列表行直接置顶/取消（管理侧先修 `R2-17`）；到 3 个上限时服务端回可读的 409，界面原样呈现（不做自己算不准的本地禁用） |
| 成员「来源」筛选 | 有「平台」选项，永远空 | 只有「全部 / 等待审核」 |
| 行内动作失败 | 错误出现在编辑弹窗里 | 页面顶部告警条，弹窗只显示保存错误 |
| 批量启停部分失败 | toast 说全部成功 | 「成功 X 条，失败 Y 条」，失败行保持选中 |
| 被拒绝的技能 | 看不到原因 | 抽屉显示审核意见 + 时间 +「再次提交审核」 |
| 统计页 | 「没有任何匹配 0」 | 「被预算挤掉 N」+ 24 小时跳过原因明细 |
| 设置页容量卡 | 只有活计数与总字节 | 活 / 归档 / 平台归档 / 孤儿行四组数字（超限报错终于有上下文） |

### 8.2 视觉与密度（延续 v2 §9.2，不重开设计）

- 只用既有 token（`text` / `muted` / `border` / `brand`）与既有原语
  （`Card` / `CardTitle` / `Field` / `Badge` / `Button` / `EmptyState` / `Modal` / `Input` / `Select` / `Switch`）；
  **不新增颜色、不新增阴影、不引入图表库**（`SkillsStatsTab` 的手绘柱状图保留，
  只是多一条 `dropped` 系列）。
- 密度：列表行高保持 `h-9`（与 `/console/logs`、`/console/models` 一致）；
  新按钮一律 `size="icon"` + `variant="ghost"`，与既有行内动作同一组。
- 键盘：`/` 聚焦搜索（既有 `searchRef`）、`j/k` 不做（与其余面板保持一致，避免半套快捷键）、
  `Esc` 关弹窗（既有 `Modal` 已实现）、新建/编辑弹窗的 `Enter` 不提交（多行正文，误提交代价高）。
- 空态与加载态：分页按钮在 `hasMore === false` 时消失而不是灰掉；
  「加载更多」进行中显示 `Loader2` 旋转并把按钮设为 `aria-busy`。
- 无障碍：置顶按钮 `aria-pressed`、批量选择框 `aria-label` 带技能名、
  错误告警条 `role="alert"`、统计条 `<title>` 已用于悬浮提示（保留）。

### 8.3 文案纪律

- 所有新文案先进 i18n（`en` + `zh-CN` 双写），**禁止**在组件里硬编码中文或英文；
- 「进程内计数重启归零」必须出现在统计页（否则管理员会把它当成全量数据）；
- 「归档不占配额、但归档区有独立上限」必须出现在设置页容量卡（否则超限报错没有上下文）。

---

## 9. 测试与验收标准

### 9.1 测试命令（三套闸门，缺一不可）

```
npm run typecheck
npm test
npx vitest run --config tests/ui/vitest.config.ts
```

### 9.2 验收标准（每条都写明证明它的测试）

| 编号 | 验收标准 | 证明 |
| --- | --- | --- |
| `AC-R2-01` | 从列表行点「编辑」，编辑器里的正文与服务端详情逐字相同 | `tests/ui/skills/skills-wire.test.tsx`：mock `getMySkill` 返回带 body 的详情，断言 `<textarea>` 值等于它 |
| `AC-R2-02` | 归档行的「编辑」不可点，且给出原因 | 同上：`status: 'archived'` 时按钮 `disabled` 且 `title` 存在 |
| `AC-R2-03` | 正文为空时「保存」不可点 | `SkillEditorDialog` 的单测：`body: ''` → `disabled` |
| `AC-R2-04` | 发布不产生版本；内容变化产生版本 | `tests/unit/skills/history.test.ts`：3 次改正文 + 12 次 draft↔published 往返后 `revision === 4`、`skill_revisions` 4 行、fingerprint 互不相同 |
| `AC-R2-05` | 归档不占活配额 | `capacity.test.ts`：100 条里归档 40 → 仍可创建到第 100 条活行；第 101 条活行 409 `SKILL_LIMIT_REACHED` + `details.kind = 'live'` |
| `AC-R2-06` | 归档区有独立上限；超限只拒绝新增归档，不使既有数据失效；**恢复仍受活配额约束** | 同上：归档 30 条后再归档 → `SKILL_LIMIT_REACHED` / `details.kind = 'archived'`；把既有 40 条归档库恢复一条 → 成功（活未满）；**把活行填到 100 再恢复一条归档 → 409 `kind='live'`**（评审 `C-07`） |
| `AC-R2-07` | 对已置顶的技能再置顶返回 200 且 pinned 不变 | 同上：`pinMemberSkill(…, true)` 两次，第二次不抛；`pinAdminSkill` 同形 |
| `AC-R2-08` | 被预算挤掉的卡记 `unmet`，已放置的卡记 `hints` | `metrics.test.ts`：构造 3 张卡 + 只够 1 张的预算，断言 `skill_usage_daily` 里 1 行 `hints=1`、2 行 `unmet=1` 且 `source='budget'` |
| `AC-R2-09` | 统计页只暴露四个 skill 跳过原因 | 同上：`statsOf` 的 `bySkip` 不含 `inject_error` 等非技能原因；`reason` 的类型是 `SkipReason` |
| `AC-R2-10` | 第二个页面可以加载出来，且不丢第一页的选择 | `skills-wire.test.tsx`：`nextCursor` 非空 → 点「加载更多」→ 行数变为两页之和；筛选变化后追加页被清空 |
| `AC-R2-11` | 轮询到期显示提示并可取消；取消撞上「已完成」不报错 | 同上：推进 40 次计时器 → 出现 `pollExpired` 文案与取消按钮；点取消 → `cancelSkillImport` 被调用一次；让该调用回 `SKILL_CONFLICT` → 界面显示「已完成」而不是红色错误（评审 `C-10`） |
| `AC-R2-12` | 成员来源过滤器不含 `platform`，`offered` 只匹配 `shareState === 'offered'` | `skills-view.test.ts`：三个 shareState 的用例（**新增**，现有文件里没有这些断言，评审 `C-16`） |
| `AC-R2-13` | 行级失败进页面告警，保存失败进弹窗，两者不串 | `skills-wire.test.tsx`：分别触发两条失败路径，断言各自出现且互不出现 |
| `AC-R2-14` | 批量部分失败时 toast 报「成功 X 失败 Y」 | 同上：3 条里让第 2 条失败 |
| `AC-R2-15` | 被拒绝的技能在抽屉里显示审核意见与时间，且可再次提交 | 同上：`shareState: 'rejected'` + `reviewNote` → 文本出现；点「再次提交审核」→ 调 `offer` |
| `AC-R2-16` | 维护拍清理 180 天前的 `skill_events` | `retention.test.ts`：插两条事件（199 天前 / 今天）→ 清理后只剩今天那条 |
| `AC-R2-17` | 维护拍报告孤儿行数 | 同上：`BeatResult.skillOrphans === 0`；构造孤儿**不可行**（外键是开的），所以只断言该字段存在且为数字 |
| `AC-R2-18` | 同一任务二次应用 409；`mode='refresh'` 更新既有技能并产生一个版本；目标已删除时退化为 create | `import-refresh.test.ts`（评审 `C-04` 补了第三条边界） |
| `AC-R2-19` | 全关字节一致仍成立 | 既有的 `envelope-skill.test.ts` 用例保持绿（本轮不碰 `blocks.ts` / `tail.ts`） |
| `AC-R2-20` | 三套闸门全绿 | §9.1 三条命令 exit 0 |
| `AC-R2-21` | 表数 57、路由 202、`NAV_ITEMS` 19 与文档一致 | README 的硬断言测试 + `readme-contract`；`tests/unit/toolchain.test.ts:306` 的路由清单断言也必须绿（本轮 0 新路由） |
| `AC-R2-22` | **管理台的行内启停、批量启停与置顶真的落地**（现在 100% 400） | `tests/unit/skills/api/admin-routes.test.ts`：`{ enabled:false }` → 200 且行变了；`{ pinned:true }` → 200；`{ enabled, pinned }` 同发 → 400；`{ state:'published' }` 仍 200（评审新增的 P0 = `R2-17`） |
| `AC-R2-23` | 已应用的导入在弹窗里可见，并能真的「刷新内容」 | `skills-wire.test.tsx`：任务带回 `appliedSkillId` → 出现「已应用」徽标与「刷新内容」按钮；点它 → 调 `applySkillImport(id, { mode: 'refresh' })`；技能已删除时按钮变「重新创建」（评审 `C-05`） |
| `AC-R2-24` | 分页之后芯片数字与列表一致（不出现「显示 180 条 / 草稿 60」） | 同上：两页共 150 行、其中 90 草稿 → 断言芯片草稿数为 90 且带「已加载」标注（评审 `C-11`） |
| `AC-R2-25` | 设置页容量卡能看到归档、平台归档与孤儿行 | `tests/unit/skills/api/admin-routes.test.ts`（settings 响应体五个新字段）+ `SkillsSettingsTab` 的渲染断言（评审 `C-08`） |

> **关于 `AC-R2-17` 的诚实说明**：外键是开的（`db.ts` 的 `PRAGMA foreign_keys=ON`），
> 所以正常情况下不可能造出孤儿行。这个验收只能证明「断言被接进了维护拍并且数字合理」，
> **不能**证明它能在真实故障中发现孤儿。不要把它写成「已验证孤儿检测」。
>
> **关于 `AC-R2-22` 的性质**：它证明的不是「新功能可用」，而是「一个已经上线、被写进界面、
> 被用户点到就报错的按钮终于能用了」。评审把它单列一条，是因为 v1 的 21 条验收里
> 没有任何一条会覆盖到它——一条缺陷只要不在验收表里，就不会有人去修。

### 9.3 既有断言核查（同一次提交内做完）

| 位置 | 会变红吗 | 怎么改 |
| --- | --- | --- |
| ~~`tests/unit/agent/maintenance*.test.ts` 的 `BeatResult` 深比较~~ | **不会**（这类测试不存在，评审 `C-14`） | 只改 `maintenance.ts` 的类型，不动任何测试 |
| `tests/unit/skills/api/admin-routes.test.ts:231-236` 的 stats 断言 | **不会**（它只断言 `days` / `totals.hints`） | 需要**新增** `dropped` / `bySkip` 的断言（`AC-R2-09`），不是修改既有断言 |
| `tests/ui/skills/skills-view.test.ts` | **不会**（文件里没有 `SKILL_SOURCE_FILTERS` / `matchesSource` 断言） | 需要**新增**用例（`AC-R2-12`） |
| `tests/unit/skills/repository.test.ts` 的容量用例 | **不存在**（没有按 `perUserCap` 造满 100 行的测试） | 容量用例是**新文件** `capacity.test.ts`；`repository.test.ts:59-66`（只按正文变化 +1）必须保持绿 |
| `tests/unit/skills/api/me-routes.test.ts:261-276` 的「幂等」 | **不会**（它只测「没有草稿 → 409」） | 需要**新增**「同一 id 二次 apply」的用例（`AC-R2-18`） |
| `src/i18n` 的逐键比对 | **会**，如果只在一侧改名或漏改调用点 | en / zh-CN 同步改名；键是类型化的，漏改调用点会先在 `typecheck` 报错（§5.5 的 31 键清单） |
| `tests/unit/toolchain.test.ts:306` 的路由清单 | **会**，如果新增路由文件 | 本轮 0 新路由；`admin/skills/[id]/state/route.ts` 是既有文件（`R2-17` 只改它的内容） |
| `readme-contract.test.ts` 中的动态断言 | **不许改**（v2 已明令） | 只在 README §20 增补一节描述本轮，数字不变 |

> **这一节是本次评审改动最大的地方之一（评审 `C-14` / `C-15` / `C-16`）。**
> v1 的 7 行里有 4 行指向不存在的断言或并不存在的测试文件，会把实施节点引向
> 「先改类型再逐个修期望对象」的无效循环。**核查后的结论是：本轮没有既有断言会变红。**
> 真正的工作量在「新增 5 个测试文件 + 两个既有测试文件加用例」。

---

## 10. 风险与缓解

| # | 风险 | 概率 | 影响 | 缓解 |
| --- | --- | --- | --- | --- |
| 1 | 修 `R2-17` 时把「恰好一个键」的语义做错，反而让现有只发 `{ state }` 的调用 400 | 低 | 管理台 publish/archive 也坏掉 | 三条分支各自一条测试；`{ state:'published' }` 的既有 4 处调用（`admin-routes.test.ts:77/84/208/242`）天然是回归网，先让它们继续绿 |
| 2 | 改发布语义（`AC-R2-04`）被某个既有测试依赖 | **低**（评审 `C-15` 已核查：没有任何断言「发布 +1」） | 测试红 | `repository.test.ts:59-66` 必须保持绿；新增的 `history.test.ts` 是唯一护栏 |
| 3 | `BeatResult` 加字段导致深比较测试连锁红 | **低**（评审 `C-14` 已核查：不存在这类测试） | 测试红 | 只改类型；§9.3 已把这一条从「高」降级 |
| 4 | 31 个 i18n 键漏一个（或只改一侧） | 中 | i18n 逐键比对红 + 类型错 | 按 §5.5 的分组清单逐组勾选，en / zh-CN 同一批提交 |
| 5 | `dropped` 改名扩散到 `skills-shapes.ts` 与 UI，漏一处即类型错 | 中 | 编译失败 | 先改 `dto.ts` → 让它编译报错 → 顺着报错改完（类型驱动） |
| 6 | 增量列在**旧库**上不生效 | 低 | 启动报 no such column | 遵循既有模式：DDL 建表体 + `SKILL_ADDITIVE_COLUMNS` 双写（`db.ts:639` 已接）；新增列不进任何索引 |
| 7 | 分页把「搜索 + 过滤 + 排序」的结果混在一起 | 中 | 数据错乱 | §4.5(a) 的 `extra` 清空规则 + `AC-R2-10` 的第二段（筛选变化后追加页清空） |
| 8 | `refresh` 导入覆盖了用户手改过的技能 | 中 | 内容丢失 | `refresh` 走 `snapshotContent`，旧内容成为一个可回退版本；默认仍是 `create`，用户必须显式点「刷新内容」 |
| 9 | 统计页 `bySkip` 是进程内数据，重启归零被误读为全量 | 高 | 误导 | 界面明写「本进程 · 最近 24 小时 · 重启归零」（§8.3 已写入文案纪律） |
| 10 | 归档预算 + 恢复活配额改变可观察行为（已有用户可能已归档 80 条，或活行正好 100 时恢复被拒） | 中 | 老数据「看起来坏了」 | 只在**新增**归档时拒绝，既有归档行仍可查看 / 恢复 / 删除；恢复被拒时文案明确写「先归档或删除一条」（§13 `L-R2-2`） |
| 11 | 本轮不清理历史重复快照，用户仍会看到「10 个相同的版本」 | 确定 | 观感 | §13 `L-R2-1` 登记；界面上把相邻同指纹的版本合并显示成「同一正文」一条，可展开（低成本的诚实做法，不删历史） |

---

## 11. 灰度、回滚与运维可见性

- **灰度**：本轮没有开关。改动分两类：一类是纯 bug 修（编辑器、分页、取消导入），
  一类是语义收窄（发布不写版本、容量按活行计）。两类都不改变对外客户端契约，
  也不需要 `agent_config.skill.enabled` 级别的开关。
- **回滚**：`git revert` 本次提交即可；唯一不可逆的是增量列 `applied_skill_id`
  （`SQLite` 删列需要重建表）。它可空且不被任何读取路径依赖旧值，
  所以即使代码回滚、列留着，旧代码也只会忽略它——**回滚安全**。
- **运维可见性**（本轮之后管理台能看到什么）：
  - 设置页：活配额 N/100、归档 N/30、平台归档 N/90、置顶 N/3、孤儿行 N、总字节（一次 `SUM`）、快速模型；
  - 统计页：hints / fetched / dropped 三条曲线 + 24 小时跳过原因（`bySkip`，标注「进程内 · 重启归零」）+ Top 10；
  - 排障对照（README §20 增补一节）：
    「卡片没出现」→ 看 `bySkip` 的四个原因与总闸；
    「卡片出现了但被挤掉」→ 看 `dropped`，提高 `skill.budgetUnits` 或减少置顶记忆；
    「卡片出现了、模型不用」→ 看 `fetched`；为 0 说明模型没去拉全文，说明当次卡片不够具体。

---

## 12. 实施顺序与完成边界

| 工作包 | 内容 | 依赖 | 主要产出 | 验收 |
| --- | --- | --- | --- | --- |
| **WP-R1** 两个死按钮（**P0×2**） | §4.1：异步取详情、`formOf` 收紧、抽屉复用 detail、归档禁用、保存闸门、字段级错误；**外加 `R2-17`（管理侧 state 路由补齐 + `pinAdminSkill`）** | — | `SkillsWorkbench` / `LibraryTab` / `SkillRowActions` / `SkillList` / `SkillEditorDialog` / `SkillEditor` / `SkillDrawer` / `admin/skills/[id]/state/route.ts` / `http.ts` / `service.ts`(`pinAdminSkill`) | `AC-R2-01/02/03/22` |
| **WP-R2** 版本完整性（P1） | §4.2：发布不写版本 | WP-R1（同文件改动，避免冲突） | `service.ts` + `history.test.ts` | `AC-R2-04` |
| **WP-R3** 容量与置顶（P1） | §4.3：活/归档双计数、归档预算、恢复查活配额、置顶幂等、`capsOf` 五字段 | WP-R2 | `repository.ts` / `limits.ts` / `service.ts` / `dto.ts` | `AC-R2-05/06/07` |
| **WP-R4** 度量诚实（P1） | §4.4：`unmet` 真值、`dropped` 改名、`bySkip` | WP-R3（同一批 DTO 改动） | `pipeline.ts` / `types.ts` / `service.ts` / `dto.ts` + UI | `AC-R2-08/09` |
| **WP-R5** 控制台完备 | §4.5：分页 + 芯片、取消导入、列表置顶、过滤器、错误通道、批量结果、审核原因 | WP-R1…R4 的接口就位 | 控制台 13 个文件 + i18n 31 键 | `AC-R2-10…15/24` |
| **WP-R6** 留存与卫生 | §4.6：事件清理、孤儿断言、导入幂等与 `refresh` + 界面可达 | 独立（可在 R5 之前做） | `repository.ts` / `maintenance.ts` / `limits.ts` / `schema.ts` / `rows.ts` / `types.ts` / `jobs.ts` / `service.ts` / apply 路由 / `ImportDialog` | `AC-R2-16/17/18/23` |

**本节点完成边界**：只交付本文。本文不含任何实现，也不宣称任何运行时验证。
下游实施节点若在落地时发现与源码事实冲突，**以源码为准**，并把差异回填到本文 §3 与 §13
（新增 `IF-R2-*` 行，写明证据 `文件:行`），不要静默偏离。

**实施节点的完成定义**：

1. §5 列出的文件全部改完，无 `TODO` 遗留（含评审补入的 `rows.ts` / `types.ts` / `SkillList.tsx` /
   `admin/skills/[id]/state/route.ts` / `http.ts`）；
2. §9.1 三套闸门全绿；
3. §9.3 的核查表逐行确认：**本轮不应有任何既有断言变红**；新增的 5 个测试文件与
   两个既有测试文件的新增用例全部就位，`readme-contract` 的动态断言未被削弱；
4. §9.2 的 **25 条**验收逐条有可运行的证明（`AC-R2-17` 按 §9.2 的诚实说明处理）；
5. README §20 增补一节「第二轮加固」，含排障对照表（§11）与 `R2-17` 的说明；
6. `.claude-index/index.md` 的表数仍是 57，`skill_import_jobs` 的列说明补 `applied_skill_id`；
7. 提交信息按仓库惯例，`git add` 只包含本轮涉及的路径。

---

## 13. 已知限制与未验证项（如实登记）

**L-R2-1 历史重复快照不清理**：本轮之后不再产生新的发布快照，但既有库里已经存在的
重复快照保持原样（删除历史不可逆，且无法区分「重复」与「用户故意」）。
用户能看到的补救是界面对相邻同指纹版本做合并显示（§10 风险 11）。

**L-R2-2 归档预算改变了可观察行为**：已有用户的归档数可能超过 30，
他们仍能看到并恢复/删除那些行，只是**不能再新增归档**。这是有意的：
让它失效（突然删数据）比让它超限更糟，但如果产品上必须「立刻界内」，
需要一个一次性的迁移策略——本轮不做，登记在此。

**L-R2-3 `unmet` 的新语义只覆盖预算**：它不覆盖「检索没命中」与「作用域过滤掉了」
（那些在 dry-run 的 `excluded` 里有，但热路径不落库，逐请求写库代价太高）。
所以 `dropped` 上升只说明「卡够多、预算不够」，不能反推「技能不够用」。

**L-R2-4 `bySkip` 是进程内计数**：24 小时窗口、重启归零、多实例部署时每实例各记一份。
它不是审计数据，不能用于计费或对外报表。

**L-R2-5 并发编辑冲突仍会静默覆盖**：本轮不引入 `expectedUpdatedAt`（见 `L-R2-9`），
所以两个人同时打开同一个技能时「后保存的赢」，先保存者的修改会被覆盖且没有提示。
这是本轮之前就存在的行为，不是本轮引入的；`skill_events` 的 `update` 行与 `skill_revisions`
的版本链能事后定位、也能回退，但需要人事后去查。

**L-R2-6 `skill_share_links.skill_id` 无索引**：单个技能的链接数极少（≤10），
当前规模下全表扫描可忽略。技能库规模上到万级时应补索引。

**L-R2-7 声明未用的常量**：`SKILL_LIMITS.compactCardUnits`（预算侧的紧凑卡上限）
在 v2 被声明却从未参与判定（`src/lib/agent/inject/budget.ts:218-222` 只看子池余量）。
本轮不删不改（删常量是跨模块改动），登记为技术债：要么在某轮让它参与判定，
要么某轮删掉它，**不要**留着让读者以为它生效。

**L-R2-8 未验证清单**（本仓库内无法替代）：
① 真实成员在 100+ 技能规模下对「加载更多」的接受度；
② 「发布不产生版本」是否让真实用户的审计习惯不受影响（只有我们自己的测试证明信息仍在 `skill_events`）；
③ 真实网页 `refresh` 导入的正文漂移程度（离线夹具无法覆盖）；
④ 归档预算 30/90 这两个数字是否合适（无真实数据，按存储体积推算）。

**L-R2-9 乐观并发令牌移出本轮（评审 `C-01`）**：`expectedUpdatedAt` 是 v1 的设计项，
评审判定它超出本轮范围（跨 6 层、且没有冲突后的界面设计）。将来要落地，必须**同时**补齐：
① `src/lib/agent/skills/types.ts:111-126` 的 `SkillInput` 加 `expectedUpdatedAt?: number`
（并确认它不会被 `isContentPatch`（`validate.ts:262-264`）误判成内容变更——它是白名单判断，现状安全）；
② `service.ts` 的 `updateMemberSkill` / `updateAdminSkill` 在 `validateSkillInput` 之前读它并比较
`current.updatedAt`，不等则 `skillConflictError('…', { currentUpdatedAt })`；
③ 两个 PATCH 路由（`me/skills/[id]/route.ts:47-53`、`admin/skills/[id]/route.ts:39-45`）透传；
④ `src/components/console/api/skills.ts` 的 `updateMySkill` / `updateAdminSkill` 接受它；
⑤ 两个面板的 `editing` 状态持有 `expectedUpdatedAt`（**不是** `SkillEditorDialog`——保存发生在父级
`saveForm`，`SkillsWorkbench.tsx:267-291`）；⑥ 一份「这条技能已被别人改过：重新载入 / 覆盖」
的冲突界面与文案（en + zh-CN）。
精度说明：它用毫秒时间戳而不是 `revision`，因为 `revision` 只随内容变化；
同一毫秒内的两次写无法区分——这只用于提示，不是数据完整性机制（完整性由服务端校验保证）。

**L-R2-10 列表里没有 `pinnedCap`，所以不做前置禁用（评审 `C-20` / §4.5(c)）**：
`pinnedCap` 只在设置 DTO 里（`dto.ts:132-140`），列表响应没有它；面板只能数当前页的
`pinned` 行，分页后必然低估。因此置顶按钮不做「到 3 个就禁用」，而是把服务端的 409 原样呈现。
要让按钮前置禁用，必须先把 `pinnedCap`（甚至 `pinned` 总数）放进列表响应——那是契约变更，本轮不做。

---

## 评审结论

**有条件通过（approved with conditions）。**

设计的主线是正确的，而且诊断质量高于一般的实施设计：它没有停在「结构完整」的自评上，
而是把 16 条缺陷逐条复现到 `文件:行`（评审后成为 17 条），把「用户可见症状」写在编号旁边，
并且在 §3.3 主动剔除了自己没能复现的 4 条审计结论（其中 `applyImportJob` 的原子性
经复核确实成立）。§2.2 的「明确不做」、§9.2 每条验收都指明证明它的测试、
§13 的诚实登记，这三件事让这份文档可以被下游当作**契约**而不是建议来执行。
架构层面的判断同样站得住：0 新表 / 0 新路由 / 1 个可空列、`unmet` 换语义而不迁库、
`dropped` 用既有 `plan.degraded` 做数据源、分页与置顶复用既有接口——这些选择都克制且正确。

评审期间发现并已修入正文的问题，按性质分三类：

1. **一个新 P0（`C-12` / 新增 `R2-17`）**：管理台的「启用 / 停用」100% 失败，
   因为它打的 `/api/admin/skills/{id}/state` 只认 `{ state }`。v1 不但漏了它，
   还计划在这个坏接口上再建一个置顶按钮。这与 v1 自己的命题（「骨架在，接缝没接上」）
   完全同类，说明**审计的覆盖面本身也需要被审计**——三方审计都在看「界面怎么调」，
   却没有一条去校验「那个端点是否接受这个身体」。
2. **一处过度设计（`C-01`）**：`expectedUpdatedAt` 被移出本轮。它不在任何一条缺陷的因果链上，
   需要跨 6 层改动，且 v1 的 §10 风险 8（本次已删）自己承认会让长开的编辑器全部 409——
   而冲突之后怎么办，§8.1 一个字都没写。一个硬化轮次最该拒绝的就是这种「顺手把接口做大」。
3. **一批会让「按图施工」失败的细节**：文件清单漏了 `rows.ts` / `types.ts` / `SkillList.tsx` /
   管理侧 state 路由（`C-02`）；两个客户端路径写错（`C-03`）；`refresh` 想调用的
   `snapshotContent` 是模块私有函数（`C-04`）；DTO 明确「不外露 `appliedSkillId`」
   于是刷新功能在界面上不可达（`C-05`）；`detailOf` 少改一处就是类型错（`C-06`）；
   归档预算与活配额混淆会让活行突破 100（`C-07`）；`orphans` 没有数据通路（`C-08`）；
   i18n 只点了 8 个键而实际需要 31 个（`C-09`）；取消导入的文案与服务端语义冲突（`C-10`）；
   分页之后状态芯片会自相矛盾（`C-11`）。另有 14 条 P2 是引用、数字与推断的勘误——
   其中最要紧的一条是：**v1 说有 4 处既有断言会变红，核查后一处都没有**
   （`C-14` / `C-15` / `C-16`），照原文实施会先掉进一个不存在的坑。

通过条件（未满足则不得开工实施）：

1. `expectedUpdatedAt` 保持移出（§2.2 / §4.1 / §6.1 已改），并保留 §13 `L-R2-9` 的落地清单；
   若产品坚持本轮做，必须补齐那 6 处改动 + 冲突界面设计，重新评审后进 WP-R1。
2. `R2-17` 进 WP-R1（不是「顺手」）：管理侧 state 路由补齐 `{ enabled }` / `{ pinned }`，
   新增 `pinAdminSkill`，并补 `AC-R2-22` 的测试。**不修它，本轮新增的置顶按钮一上线就是死按钮。**
3. 文件清单以本版（v2）§5 为准，逐文件勾选后再动手；`AC-R2-01…25` 全部要能跑出证明。
4. 恢复（archived→draft）必须检查活配额（§4.3 第 3 点 / `AC-R2-06` 第二段）。
5. 分页与状态芯片必须同一次提交内一起改（`C-11`），不允许「先上分页、芯片以后再说」；
   同理 `ImportDialog` 的「已应用 / 刷新内容」必须随 `R2-16` 一起交付（`C-05`）。

本评审只修改了本文件，未触碰任何源码、未执行 `git commit`。
给出「有条件通过」而不是「通过」的原因只有一条：条件 2 与条件 4 涉及**行为边界**
（一个死按钮、一个可被突破的配额），它们不是文档措辞问题，必须在代码里成立才算数。

---

## 实施过程发现的方案缺陷

> 本节由实施节点回填（任务约束要求：发现设计与源码冲突时**不静默偏离**，把差异写回本文）。
> 每条都给出证据与最终做法；编号 `IF-R2-*`，与 §13 的 `L-R2-*`（已知限制）区分：
> 这里是「设计写错了 / 写漏了」，不是「产品仍有边界」。

| 编号 | 设计原文 | 源码事实 | 最终做法 |
| --- | --- | --- | --- |
| `IF-R2-1` | §7.2 只说「把 `applied_skill_id` 加进该模块的 `ADDITIVE_COLUMNS`（当前为空数组）」，未规定 `definition` 的形状 | 两个既有契约测试要求 `definition` **自含列名**：`tests/unit/model-tier/schema.test.ts:241` 与 `tests/unit/routing/schema.test.ts` 均断言 `entry.definition.toContain(entry.column)`；`db.ts:731` 直接 `ALTER TABLE … ADD COLUMN ${definition}` | 写成 `definition: 'applied_skill_id TEXT'`（不是 `'TEXT'`）。若不改，两套 schema 契约测试会红 |
| `IF-R2-2` | §4.6(c) 的幂等判据是「本任务已应用 → 409」，字面上对两种 mode 都成立；但 §6.2 / `AC-R2-23` 又要求「已应用」的弹窗上点「刷新内容」调用 `apply(id, {mode:'refresh'})` ——**同一个任务**，按前者必然 409，按后者必须成功，二者互斥 | 两条需求指向同一个 `id`：`ImportDialog` 手里只有当前任务号，没有「另起一个任务」的入口 | 幂等判据只作用于 `create`：`mode='create'` 且 `appliedSkillId !== null` → 409；`mode='refresh'` 允许对已应用的任务重放（它写的仍是自己产出的那条技能，本身幂等）。`AC-R2-18` 的「同一任务二次应用 409」用默认 mode 验证，`AC-R2-23` 的刷新路径由此可达 |
| `IF-R2-3` | §5.6 把 `AC-R2-01/02/03/11/13/14/15/23/24` 全部指派给 `tests/ui/skills/skills-wire.test.tsx`，并要求 mock `getMySkill`、断言 `<textarea>` 的值、点击按钮、推进 40 次计时器 | 仓库**没有渲染器测试环境**：`package.json` 无 `@testing-library/react`、无 `jsdom`；`tests/ui/skills/skills-wire.test.tsx` 实际是 **wire reader** 套件（`readSkillDetail` 等），不是组件渲染器。设计给的证明方式在本仓库不可执行 | 按本仓库既有三种证明手段落地：①**纯函数**（`skills-view.test.ts`：过滤器集合与语义、芯片按已加载行汇总）；②**wire reader**（`skills-wire.test.tsx`：`reviewNote`/`reviewedAt`/`appliedSkillId`/`dropped`/`bySkip`/归档四字段 + `orphans` 的解析与降级）；③**源码静态扫描**（同文件：`?? ''` 已消失、`getMySkill`/`getAdminSkill` 被调用、归档行编辑按钮 `disabled` 且带 `title`、`canSave` 含正文非空、`onPin` 在 `SkillList` 两个挂载点都转发、`setAdminSkillPinned`/`setMySkillPinned` 真被使用）。静态扫描**不能证明像素**，只能证明「接缝接上了」——这一点在测试注释里写明 |
| `IF-R2-4` | §4.1 第 6 点：`describeSkillFailure` 的返回值**补上 `field`** | 该函数返回 `string`，被 20 余处直接当文案使用（`skills-copy.ts:183`）；改返回形状等于把一整轮 UI 文案改成对象，超出「不扩接口」的范围 | 新增并列导出 `skillFailureField(error)`（读 `error.details.field`），调用方把它传给 `invalidField`。`describeSkillFailure` 保持 `string` |
| `IF-R2-5` | §4.5(d)：管理员面板保留 `all｜platform｜user｜offered` 的来源过滤器 | 管理员面板的轴是**服务端 `scope`**（`LibraryTab` 的 `SCOPE_CHOICES = platform/user/all`），不是 `source`；「成员提交的」已经在 `offered` 的**待审队列**里（`OffersTab`），再加一个 `offered` 会与队列重复 | 导出 `ADMIN_SOURCE_FILTERS = ['all','platform','mine','offered']` 与 `MEMBER_SOURCE_FILTERS = ['all','offered']`（含 `AC-R2-12` 的断言），成员面板改用后者；管理员面板保留原有的 scope 选择器，不新增第二条轴 |
| `IF-R2-6` | §4.6(c) 的界面要求含「`appliedSkillId` 指向的技能已被删除 → 显示『已应用（技能已删除）』并把按钮换成『重新创建』」 | 实施节点判定「客户端无法观测这个状态」而只交付两态（原文）：服务端 `refresh` 在目标消失时降级为 create 并返回 201 + 新行，响应里确实没有「这是降级」的信号。但那一次读不需要新路径：`GET /api/me/skills/{id}` 从 v2 起就在，弹窗本来就在同一 scope 里读别的端点 | **评审轮补回**：`ImportDialog` 在 `job.appliedSkillId` 变化时点查一次，只有 `ApiError.status === 404` 才判定「技能已删除」——其它错误（401 / 网络）保持中性，不能让一次会话过期变成「技能没了」。删除态下徽标变「已应用（技能已删除）」、主按钮变「重新创建」，两者共用同一个 `refreshApplied()`（服务端在目标缺失时本来就降级为 create，所以一个动词覆盖两种实情），「打开技能」在删除态隐藏（点开必然 404）。新增 `import.appliedGone` / `import.recreate` 两个键，都有引用；加上 `IF-R2-10` 的 32 个，键总数 **34** |
| `IF-R2-7` | `AC-R2-05` 的证法：「100 条里归档 **40** → 仍可创建到第 100 条活行」 | `archivedCap = 30`（同一节 §4.3 定的数）：把 40 条归档，第 31 条就会被归档预算拒绝。两条验收互相矛盾 | `capacity.test.ts` 用**归档 30 条**（= 归档预算）证明「归档释放活配额」，再用 repository 的 `setSkillState` 直接造「已有 35 条归档」的**升级前形状**（那正是旧库的样子），证明超限归档库仍可读、可恢复、不能再新增 |
| `IF-R2-8` | §12.5 只要求「`.claude-index/index.md` 的表数仍是 57，`skill_import_jobs` 的列说明补 `applied_skill_id`」 | `tests/users-admin-ui/readme-contract.test.ts` 会**复算** `.claude-index/config.md` 与 `index.md` 里登记的每一个行数：`skills.ts` 518→523、`skills-shapes.ts` 664→689、「拆分后最大单文件」664→689、`README.md` 3043→3120（本轮追加 §20.11） | 四个数字同步更新；`index.md` 的 `skill_import_jobs` 行补 `applied_skill_id`（含「无外键」的理由）。**没有**削弱任何 readme-contract 断言 |
| `IF-R2-9` | §4.3 第 6 点：`settingsView` 改为 `capsOf(actorId)` | `updateSkillConfig` 内部调用 `settingsView('')`（`service.ts`），于是保存后的响应里「你自己的」三个计数是 0 | 保持原样并记录：该路由仅管理员可达，面板保存后会重新 `GET /settings`（拿到真实 actorId），所以 0 只在一次中间响应里出现；若要修，需要把「谁在保存」传进 `updateSkillConfig`，属本轮范围外的签名变更 |

| `IF-R2-10` | §5.5 的 i18n 清单是 31 个键，`C-09` 把它当验收表 | 清单里没有「这个网页之前导入过」这句话，而 `IF-R2-2` 之后确实存在一个需要它的状态：**新任务**（未应用）+ 同 URL 已有技能时，`create` 会 409，原设计只在「已应用」的弹窗上给「刷新内容」，于是用户点保存 → 红字 → 无路可走，正是 `C-05` 批评的那种「修好了 API、界面仍用不上」 | 加 `skill.import.alreadyImported`（en「This page was imported before.」/ zh「这个网页之前已经导入过。」），并在 `saveDraft` 捕获 409 后渲染「刷新内容」按钮（复用同一个 `refreshApplied`）。键数因此是 **32**（31 + 1），`en` / `zh-CN` 同步 |

| `IF-R2-11` | §4.5(a)：`hasMore = (extra.cursor ?? list.data?.nextCursor) !== null` | 末页的 `nextCursor` **就是** `null`，于是 `??` 会回落到第一页的游标：翻到最后一页后按钮不消失，再点一次会重新请求第二页并把同样的行**追加第二遍**（列表出现重复行，且分页永远不收敛） | `extra` 增加 `fetched` 标志区分「还没追加过」与「追加过且已到末尾」：`nextCursor = extra.fetched ? extra.cursor : list.data?.nextCursor ?? null`。`AC-R2-10` 只覆盖「第二页加载得出来」，没有覆盖「没有第三页时按钮消失」，所以这条是评审轮发现的设计缺陷，不是实施偏差 |
| `IF-R2-12` | §5.4：`LibraryTab`「同上（管理员侧）」，即 `extra` 追加状态、`hasMore` 与「加载更多」 | 实施节点只做了成员面板。管理员库上限是 300 条平台行外加全部成员行，而 `PAGE_LIMIT = 100` 且面板从不读 `nextCursor` → 第 101 行起对管理员**不存在**，与 `R2-05` 完全同类，只是发生在管理侧 | **评审轮补齐**：`LibraryTab` 持有 `extra`（含 `fetched`）、`loadingMore` 与 `loadMore()`；`scope` / `owner` / `status` / 防抖后的搜索 / `nonce` 任一变化清空追加页；计数区显示「已加载 N 条」，底部「加载更多」在 `nextCursor === null` 时消失。与成员面板同一份实现形状，不新增接口 |
| `IF-R2-13` | §4.5(b)：「轮询本身改为**指数退避**：前 10 次 1.5 s，之后 3 s，上限 8 s」 | 原文只有「之后 3 s」与「上限 8 s」两条同时写才矛盾：`Math.min(POLL_SLOW_INTERVAL_MS, POLL_MAX_INTERVAL_MS)` 恒等于 3 s，既不是指数退避，`POLL_MAX_INTERVAL_MS` 也永远达不到（典型的死常量） | `pollDelay` 改为 `min(3000 × 2^(n−11), 8000)`：3 s / 6 s / 8 s / 8 s…，指数与上限同时成立；总预算仍是 40 次尝试 |

**另有三处按设计执行、但值得后来者知道的口径**

1. `assertArchivedBudget` 的调用点包在 `withTransaction` 里（`setMemberSkillState` / `setAdminSkillState`）。理由与 §4.3-4 相同：**不是并发**（`node:sqlite` 同步、`withTransaction` 可嵌套），而是「断言读到的状态与随后写入的状态必须同源」。
2. `refreshSkillFromImport` 通过 `snapshotContent` 的 `revisionActor` 参数把版本标记为 `import`（`skill_revisions.actor` 的 CHECK 允许该值），因此刷新产生的版本在版本面板里显示为「导入」而不是「所有者」。
3. `countSkills`（含归档的总行数）在配额改判 `countLiveSkills` 之后**没有生产调用点**了，`tests/unit/skills/select.test.ts` 仍在用它表达「这个人的库里有多少行」。本轮保留并在函数上写清「这是总行数，不是配额」：删掉它只会让那条断言少一个中性的量词，而「归档让两个数字分叉」正是本轮要证明的事。
