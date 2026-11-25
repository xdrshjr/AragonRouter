# 技能效能闭环（Skill Efficacy Loop）实施设计

> **轮次定位**：这是「平台技能库」的第三轮设计。
> 第一轮 `docs/plans/platform-skill-library/spec.md`（v2）从零建成技能库；
> 第二轮 `docs/plans/skill-library-integrity-pass/spec.md`（v2）把「说做了但没做」的接缝接上，
> 并已提交 `c44fe3e`（46 files / 3735 insertions）。
> 本轮**不再重建任何东西**：它回答一个此前无人回答的问题 ——
> **一张卡片送进请求之后，到底有没有用？以及平台据此能做什么。**
>
> **前置事实基线**（本文件所有行号对应 `c44fe3e` 之后的工作树）：
> 路由处理器 202、数据库表 57、`NAV_ITEMS` 19、i18n `skill.*` 键 420（en/zh-CN 各一份）。
> 本文每一处「现状」都回源码核过，核对结论见 §2；核对不成立的三条我改掉了设计，也写在那里。
>
> **版本：v2**（设计评审后修订）。v1 的行号基线、体量账与工作包划分全部保留；
> 评审改的是**三处会让功能白做的地方**（一条度量定义、一处索引归属、一个没有出口的状态位），
> 以及五处「按 v1 画不出可编译的代码」的接缝。逐条记录在下面的「评审记录」，正文相应位置标了 `【R-xx】`。
> 注意区分两个「v2」：本文档是 v2，而**基础契约仍是 v2 且本轮一个字节都没改**
> ——信封标签 `sk-v1`、既有 28 条技能路由、`x-aragon-agent` 响应头都不动（§6.3）。

---

## 评审记录（Review Notes）

评审方式：逐节读完全文（v1 共 1006 行），然后对**每一条会改变实现的断言**回源码核对，
核不过的直接改正文而不是留一句「实现时注意」。行号对应 `c44fe3e` 之后的工作树。

共 **17 条**：**3 条 P0、5 条 P1、9 条 P2**。P0 与 P1 全部已改在正文里，并各有一个验收标准钉住；
P2 就地修正（多数是行号与措辞，但有两条是会让下一个人抄错实现的语义陷阱）。

四个维度各自的落点（不是标签，是每个维度都有一条带行号的结论）：

- **可行性** = R-02 / R-06 / R-07：按 v1 写不出「能编译且能上线」的代码。
- **完整性** = R-01 / R-03 / R-08 + `L-E-12`：度量定义、状态位出口、求值顺序三个白洞，加一条归档障碍。
- **一致性** = R-05 / R-10 / R-11 / R-12 / R-14：与渲染器、缓存、命名、基因面、`shared` 纪律各一处抵触。
- **规模合适** = 结论里那六项「本轮不做」：审阅同意它们各自留给独立一轮。

### P0（不修则功能等于白做，已全部改在正文里）

| # | 问题 | 证据 | 处理 |
|---|---|---|---|
| **R-01** | **`continued` 会把「注入这张卡的那次请求本身」算成续跑**，于是任何一次成功转发的注入都自动 `continued + 1`，自足率结构性接近 100%，本轮的头号数字因此不可读。v1 的条件 `l.created_at > r.created_at` 恰好把注入请求**自己的**日志行包含进来：注入在请求开头记录，`request_logs` 在应答结束时才写 | 注入行 `pipeline.ts:409`（`at: Date.now()`，请求开头）；日志行 `logs.ts:158-160`（`createdAt = input.createdAt ?? Date.now()`，应答结束）；同一次请求同一个 `api_key_id`（`pipeline.ts:417` / `logs.ts:182`）；列 `latency_ms INTEGER NOT NULL DEFAULT 0`（`db.ts` 的 `request_logs` DDL） | 续跑条件改为「**这次请求必须在卡片送达之后才开始**」：`l.created_at - l.latency_ms > r.created_at`（§4.1.3）。同一请求的开始时刻必然 ≤ 注入时刻，所以它自己被排除；真正后续的请求开始时刻在注入之后，照常计入。新增 `AC-E-23` 钉住 |
| **R-02** | **`idx_agent_genes_promoted` 被规划进 `AGENT_SCHEMA_DDL` 建表体 —— 旧库启动直接失败**。`SCHEMA_DDL` 整串在 `ALTER TABLE` **之前**执行，索引引用一个还不存在的列会抛 `no such column` 并中止 boot。这正是 `db.ts` 里那两段注释反复警告的坑 | `db.ts:809-812`（先 `db.exec(SCHEMA_DDL)` 再 `applyAdditiveColumnMigrations`）；`db.ts:642-649`（「They cannot live in SCHEMA_DDL … `CREATE INDEX … ON users (tier)` would fail with “no such column” and abort the boot」）；`agent/schema.ts:240-241`（`AGENT_ADDITIVE_COLUMN_INDEXES` 今天是空数组，恰好就是为这种情况留的） | 索引移入 `AGENT_ADDITIVE_COLUMN_INDEXES`（§5.2、§7.1、§7.4）。`idx_agent_runs_kind_created` 引用的是两个基础列，留在 DDL 里安全 |
| **R-03** | **`needs_review` 没有出口**。`outdated` 判定与自动打标都会把它置 1，而本轮**没有任何路由或表单能把它清回 0**；后果是这张技能从此永远不能置顶，且冲突文案还叫用户去「clear the review flag」——一个界面上不存在的动作。更糟的是 `outdated` 不受 `autoFlag` 开关管辖（§4.2.3 第 3 步），所以**在默认配置下**一次「已过时」判定就能永久锁死置顶 | v1 §4.2.3 第 3、4 步只写 `needs_review = 1`；`me/skills/[id]/state` 与 `admin/skills/[id]/state` 的动词只有 `state`/`enabled`/`pinned`（`admin/.../state/route.ts:44`、`me/.../state/route.ts:50-63`）；`SkillInput` 无此字段（`types.ts:111`） | 两条出口，零新路由：①**内容一改就清**——写出新版本的那次保存（`isContentPatch`，`validate.ts:261-264`）在同一事务里把 `needs_review` 置 0 并写 `review:cleared` 事件（投诉针对的是旧正文）；②**人工销案**——两个 state 路由的动词集各加一个 `reviewCleared`（仍是「只送一个键」的既有语义），回 `SKILL_CONFLICT` 当技能不存在。新增 `AC-E-24` |

### P1（按 v1 画出来的代码编译不过、或信号源是空的，已全部改在正文里）

| # | 问题 | 证据 | 处理 |
|---|---|---|---|
| **R-04** | **成员永远评不了平台技能**，而平台技能正是 E2 要打分的那批。`/api/me/skills/{id}/feedback` 用 `getSkill(actor.userId, id)`，而 `ownerClause` 对非空 owner 只给 `scope='user' AND owner_user_id = ?`；成员的工作台里也没有一行 `scope='platform'`。于是 `helped_count` / `misleading_count`（唯一被自动化决策使用的输入）只能由**客户端 Key 与管理员**喂——管理员给自己的库打分等于自评 | `repository.ts:40-43`（`ownerClause`）、`:154-161`（`getSkill`）；`skills-view.ts:50-57`（「A member's list is always `scope = 'user'` … a `platform` option could never match a single row」，R2-10 已因此删掉成员侧的 platform 过滤器） | me 反馈路由改为两级解析：先 `getSkill`（自己的行），未命中再走**平台可见性**（`scope='platform' AND status='published' AND enabled=1` + 档位闸）——与 L2 路由今天判定「可见」的规则同源（§4.2.4）。控制台成员的 platform 列表是**另一轮**的事，因此本条只把**数据通道**打开，并把「平台侧反馈在控制台仍然只有管理员能点」如实登记为 `L-E-12` |
| **R-05** | **「与渲染器同源」在 v1 里只是承诺，不是机制**：`src/shared/skills/readiness.ts` 会**再写一遍** `stepsOf` 的标题正则/列表正则与 `whenOf` 的回退顺序，而 `render.ts` 保留自己那套。两份实现漂移的那天，清单就会撒谎——正是风险 R-7 声称已经缓解的东西 | `render.ts:29-37`（`whenOf` 三级回退）、`:54-86`（`stepsOf` 的标题正则 `:56`、列表正则 `:71`、散文回退 `:84-86`）；`shared/` 不能 import `@/lib/**`（console api 侧白名单 `readme-contract.test.ts:764-767,790`，而 shared 自己的纪律是「无服务端依赖」，`catalog.test.ts:131-137`） | 三条**判定原语**下沉进 shared 模块并成为唯一来源：`STEPS_HEADING_RE`、`LIST_ITEM_RE`、`whenSourceOf()`，由 `shared/skills/readiness.ts` 导出；`render.ts` 改成 import 它们（`render.ts` 仍持有 `singleLine`/`clip`/`escapeFence` 等 lib 侧工具，这部分不下沉）。`AC-E-14` 的交叉断言因此断言的是同一批常量，而不是两次巧合 |
| **R-06** | **列表 DTO 拿不到 `bodyMaxUnits` / `compactCardUnits`**。`readinessOf` 的入参要求这两个数，而 `toSkillListItem(skill, context)` 的 context 里没有它们，`dto.ts` 也从不 import 配置；不补这一步 §4.3.2 的第 1 条无法实现 | `dto.ts:255-257`（context 形状）、`:287`（现有 `units` 的算法）；`service.ts:95-108`（`DtoContext`）、`:101-108`（`dtoContext` 里**已经**调了一次 `loadAgentConfig()`） | `DtoContext` 增加 `bodyMaxUnits` / `compactCardUnits` 两个字段，在 `dtoContext` 里由**同一次**已加载的 config 填（不新增查询）；`toSkillListItem` 的 context 跟着扩。§4.3.2 已写清 |
| **R-07** | **客户端反馈路由会造出第三份「可见性」实现**。L2 路由里的 `isVisible` / `isTierVisible` 是 route 模块内的私有函数，注释明说「duplicated from the index on purpose」（Next 拥有 route 模块，共享 helper 没地方放）；v1 的 §5 文件计划里**没有任何一行**处理这个复用问题，于是新路由只能在「再抄一遍」与「悄悄改架构」之间二选一 | `v1/skills/[slug]/route.ts:34-49`（两个私有函数 + 注释）；v1 §5.1/§5.2/§5.3 全表无相关条目 | 显式抽出 `src/lib/agent/skills/visibility.ts`（`isVisible(skill, ownerUserId, access)` / `isTierVisible(skill, access)`），L2 路由与反馈路由都 import 它，route 里那段「duplicated on purpose」注释随之改为指向该模块。领域文件数 4 → 5（§3.3） |
| **R-08** | **维护拍里两步的顺序会决定归因是否算得准**。`runMaintenanceBeat` 返回的是**对象字面量**，属性求值顺序就是执行顺序；v1 只写「增加一行」，没说放在 `pruneSkillUsage` / 未来的 `pruneSkillFetchEvents` **之前**还是之后。若清理先跑，落在窗口边界上的摊开痕迹会在被读之前删掉 | `maintenance.ts:50-73`（一次性返回的对象字面量）、`:81-84`（`pruneSkillUsage`）、`V-13` | 规定顺序：`skillOutcomeRows` 必须在 `skillUsagePruned` / `skillFetchTracesPruned` **之前**求值（§4.1.4），并由 `AC-E-04` 的用例断言「同一拍里 rollup 先于两个 prune」——用可观测的方式：先造一条 3 天边界内的痕迹，跑一拍，痕迹已删但计数已落 |

### P2（已就地修正，不改结构）

| # | 问题 | 处理 |
|---|---|---|
| **R-09** | 引用漂移：`validateSkillInput` 在 `validate.ts:145`，v1 写成 `:191`（`:191` 附近是 `IncomingSkillFile` 之前的内容）。同类还有 §10 第 8 行的 `me/` 计数在 `inventory.test.ts:93`（v1 写 `89-93`） | 已改成实测行号 |
| **R-10** | `invalidateForSkill(skill)` 的理由写错了：「也进了索引缓存的 `served` 视图」——`cache.ts` 里**没有**所谓 served 视图，选择器从不读计数器 | 理由改为真实的那一条：自动打标会写 `pinned = 0`，而缓存按 `pinned DESC` 排序并自带 60 s TTL（`cache.ts:63,83`），所以**只有摘置顶那一次**必须失效；单纯加计数不需要（§4.2.3 第 5 步） |
| **R-11** | 命名撞车：详情 DTO 里 `reviewNote` / `reviewedAt` 已经是「提交被驳回的理由」（`service.ts:129-132`、`dto.ts:114` 一带）。再引入一个 `needsReview` 会让抽屉里出现两个「待复核」 | DTO 字段改名为 **`flagged`**（列名仍是 `needs_review`，与 `agent_genes.needs_review` 同形）；词典键用 `skill.feedback.flag.*`。§4.2.5、§6.2 已改 |
| **R-12** | 词表复用会误导：基因的 `outdated` 会**把状态从 published 打回 candidate**（`gene/feedback.ts:35-41`），技能的 `outdated` 只置标不动状态。照抄基因的实现就会悄悄下线一张全站技能 | §4.2.1 的词表加一列「与基因的差别」，明写技能侧不搬状态机（不做自动归档，§3.2-5） |
| **R-13** | `truncated` 用 `LIMIT 200` 判不出来（正好 200 行时分不清是「刚好」还是「被截」） | 查询取 `LIMIT efficacySkillRowsMax + 1`，多出的那一行只用来置位（§4.1.5） |
| **R-14** | 新 shared 模块不会被既有「shared 必须无服务端依赖」的用例覆盖——那条只走 `src/shared/api-docs` | `tests/unit/api-docs/catalog.test.ts:131-137` 的目录列表加上 `src/shared/skills`（§9.1） |
| **R-15** | 反馈限频是「先数后写」：同一进程内 `withTransaction` 是同步的、单连接，所以今天安全；一旦出现第二个写进程就会像第二轮分享链接上限那样被并发击穿（R2 已修过一次同类问题） | §4.2.2 如实写出这个前提，不假装它是强一致闸门 |
| **R-16** | 自足率的分母是 `hints`（投放次数，含窗口尚未闭合的投放），分子是已闭合窗口的 `continued`，所以刚投放的卡会短暂压低比率 | §8.2 的 tooltip 与 §8.5 空态③各加一句（沿用「结果按 30 分钟窗口重算」的既有措辞） |
| **R-17** | 提升报 400「gene not found」与基因面自己的 404 先例不一致（`gene/feedback.ts:52` 用 `notFoundError('gene')`） | 保留 400（请求体里的 id 有问题，比 404 更诚实，且两个分支同码不受存在性预言机影响），但在 §4.5.2 第 1 条写明「与基因面 404 的差异是有意的」 |

---

## 1. 概述（Overview）

平台技能库今天能给出一串**投递前**的数字：`hints`（卡片进了请求）、`fetched`（客户端拉了全文）、
`dropped`（被预算挤掉）。这三个数都在回答「我们送了什么」。它们**没有**回答「送到之后发生了什么」——
而这正是产品承诺的核心：`README §20` 的命题是「用户侧不需要安装任何 Skill，API 一调就具备技能」。
一个无法被证伪的承诺，在运营上等于一个无法被改进的承诺：管理员在 `/console/skills` 的统计页看到
「30 天 400 次提示、12 次拉全文」，读不出任何可执行的动作；成员看到自己的技能 `served_count = 0`，
不知道是没被选中还是选中了没用；而「提交到平台 / 采纳」这条审核链，唯一的判断依据是管理员点开正文读一遍。

本轮补上的是**投递后**的那一半，并且只补一半里能诚实地补的部分：

1. **归因**：把「同一把 Key 在卡片送达后的 30 分钟内拉了这张技能的全文」记为 `escalated`（卡片不够用，
   客户端自己摊开了），把「同一把 Key 在 30 分钟内继续成功调用、且没有拉全文」记为 `continued`
   （卡片自己够用）。这两个数与既有 `hints` 组成一条**可归因到单张技能**的曲线，天粒度、可回溯、幂等重算。
   这不是因果证明，是**上界估计**——与能力面 `followed` 完全同一套方法论与同一句免责措辞（§2、§14）。
2. **人工信号**：给技能加上与基因（gene）同词表的判定 —— `helped / misleading / not_applicable / outdated`。
   基因早就有了这套（`src/lib/agent/gene/feedback.ts`），技能一条都没有，这是同一个产品里两种记忆待遇不一致。
3. **就绪度**：在提交之前告诉作者「这张卡会不会白送」。六项检查全部用**渲染器自己的规则**推导，
   所以「清单说没问题」和「卡片真的没问题」不可能给出两种答案。
4. **可执行动作**：达标线以下的技能进入「需要关注」，被多次判为误导的技能可以被自动打标（默认关）、
   被标记的技能不能占置顶位；管理员因此第一次拥有「凭数字归档」而不是「凭感觉归档」的路径。
5. **供给闭环**：学习回路（`learn`）已经在生产 `type='skill'` 的基因，正文里强制带 `Steps:` / `Done when:`
   两个标题，形状与 `SKILL.md` 同构；而它与技能库之间**没有任何数据路径相连**（`V-19` 已核：
   只借了四个检索原语，没有任何代码读 `agent_genes` 表）。本轮给成员一个「提升为技能」，
   让平台自己学到的东西能进入平台的技能供给。

一句话：**让技能库从「投递管道」变成「有反馈的资产库」。**

---

## 2. 与源码核对的结论

本轮动的是度量，而度量最容易变成「看起来很懂」。所以先把我核过的每一件事列出来，
包括**核出来不成立、因此改了设计**的三条。

### 2.1 成立的（设计直接建立其上）

| # | 结论 | 证据 |
|---|---|---|
| V-1 | 能力面已经有一套「投放 → 后续真实调用」的归因，可以直接照抄形状 | `src/lib/agent/capability/adoption.ts:22-39`（`FOLLOWED_SQL`）、`:55-73`（`rollupAdoption`，先清零再写入，幂等）；窗口常量 `CAPABILITY_LIMITS.adoptionWindowMs = 1_800_000`（`src/lib/agent/limits.ts:140`） |
| V-2 | 那套归因的输入是「注入行 × 后续 `request_logs`」，靠 `api_key_id` 关联，不存 user_id | 同上 `adoption.ts:5-12` 注释明说「upper bound」「no user id is stored anywhere」；消费端 `capability/admin.ts:92`、`CapabilityCoverageCard.tsx:144`、比率 `capability-view.ts:40-42` |
| V-3 | 技能注入行**已经**存了 `api_key_id` 与 `detail.skills.ids`，归因的「投放侧」今天就是齐的 | `src/lib/agent/pipeline.ts:413-450`：`:417` `apiKeyId: plan.keyId`、`:436-444` `skills:{ids,units,forms}`、`:421` `conversationKey: null`（刻意不存会话键） |
| V-4 | L2 摊开（拉全文）**没有任何 Key 维度的痕迹**，只有一张天粒度全局聚合 | `src/lib/agent/skills/select.ts:236-239` `recordSkillFetched` 只写 `skill_usage_daily` + `bumpFetched`；`skill_usage_daily` 无 user/key 列（`skills/schema.ts:139-147`） |
| V-5 | 但 L2 路由**手上就有整把 Key**，所以补痕迹是一行代码，不需要改鉴权 | `src/app/api/v1/skills/[slug]/route.ts:92-95`（`authorizeClientRequest` → `auth.apiKey` → `ownerUserId`）、`:116` `countFetched(skill.id)` 调用点；`ApiKeyAuthRecord.id` 存在（`src/lib/apikeys.ts`） |
| V-6 | 记账走内存缓冲、批量事务，是唯一写聚合的通道 | `src/lib/agent/bookkeeping.ts:8-39`（`BookkeepingItem` 联合类型）、`:58-103`（`writeBatch`）、`:97-99`（`platform_skills.served_count` 自增）、`:119-138`（容量 200 / 2 s，满了丢最旧并计数） |
| V-7 | 统计 DTO 与页面已经存在，扩展是加字段而不是新建面 | `src/lib/agent/skills/dto.ts`（`SkillStatsDayDto` / `SkillStatsDto`）、`src/lib/agent/skills/service.ts:761-820`（`statsOf`）、`src/components/console/skills/SkillsStatsTab.tsx`（内联 SVG 柱状图 `:44-92`，`MIN_SAMPLE = 30` 在 `:18`） |
| V-8 | 基因反馈的完整词表与阈值式自动处置是可照抄的先例 | `src/lib/agent/gene/feedback.ts:7-9`（四个判定 + `MISLEADING_ARCHIVE_THRESHOLD = 2`）、`:44-67`（事务内 bump + 自动归档 + 事件） |
| V-9 | 卡片渲染是**确定性的纯函数**，所以「就绪清单」可以复用它而不是再解释一遍 | `src/lib/agent/skills/render.ts:30-37`（`whenOf` 三级回退）、`:54-87`（`stepsOf`：标题段 → 最长列表块 → 首句）、`:98-127`（`renderSkillCards`）、`:103-111`（`steps` 为空时该段整个消失） |
| V-10 | 正文非空是**服务端**硬约束，不存在「空正文技能」 | `src/lib/agent/skills/validate.ts`：`body is required` 两处（缺字段 / 清空后为空） |
| V-11 | 状态路由**已经**接受可选 `note`，所以「带理由归档」不需要新路由 | `src/app/api/admin/skills/[id]/state/route.ts:34-41`（`readNote`）、`:67-69`；`src/lib/agent/skills/service.ts:293-309`（`setMemberSkillState(..., note)`） |
| V-12 | 审计事件有统一写入口，且**刻意无外键**（要比行活得久） | `src/lib/agent/skills/repository.ts:424-441`（`insertSkillEvent`）、`:467-476`（`pruneSkillEvents`，180 天） |
| V-13 | 维护拍是**一个整体**：任何一步抛错，这一拍剩下的步骤都不会执行 | `src/lib/agent/maintenance.ts:50-73`（一次性返回对象字面量）、`:90-100`（`beat()` 只整体 try/catch + 记一行 warn） |
| V-14 | `request_logs` 有 `(api_key_id, created_at DESC)` 覆盖索引，续跑判定不会全表扫 | `src/lib/db.ts` 的 `idx_request_logs_api_key_id` |
| V-15 | 控制台的 api 客户端**不得** import `@/lib/**`，只允许两个白名单 shared 模块 | `tests/users-admin-ui/readme-contract.test.ts:818-828`（`toMatch(/from\s+'@\/lib\//)` 取反）、`:764-767`（`CLIENT_MODULES` 与 `shared` 白名单） |
| V-16 | `src/shared/` 就是「两端共用的无依赖模块」的既有位置 | `src/shared/skill-install/types.ts`、`src/shared/api-docs/install-command.ts` 均被白名单承认 |
| V-17 | 管理台页签是**编译期强制补标签**的结构：加一个 id 就必须给标签，否则类型错 | `src/components/console/skills/skills-view.ts:89-90`（`SKILL_ADMIN_TAB_IDS` / 类型）、`skills-copy.ts`（`SKILL_ADMIN_TAB_LABELS: Record<SkillAdminTabId, MessageKey>`） |
| V-18 | 路由处理器数量被 **10 处**硬断言（详见 §10），表数量由 `SCHEMA_DDL` 反算后要求 `index.md` 文本匹配 | `tests/unit/toolchain.test.ts:169,419-423`、`tests/unit/airport-api/inventory.test.ts:22,56,85,93`、`tests/unit/media/api/admin-route-inventory.test.ts:23-24`、`tests/users-admin-ui/airports-readme-contract.test.ts:133`、`tests/users-admin-ui/readme-contract.test.ts:638-651,662-669` |
| V-19 | `agent_genes`（学来的技能）与 `platform_skills` 之间**没有数据路径**：没有任何代码从技能域读 `agent_genes`，基因域也不 import 技能域。技能域只从 `gene/` 借了四个检索原语 | `src/lib/agent/skills/` 的全部 import 里只有 `cache.ts:18`（`gene/rank` 的 `buildDoc`）、`repository.ts:11`（`gene/hashvec` 的 `encodeVec`/`embed`）、`select.ts:10-11`（`gene/search` 的 `buildQuery`、`gene/rank` 的 `rankDocs`）；反向 `gene/*.ts` 对 `platform_skills` 与 `agent/skills` 零命中 |

### 2.2 我核对后**修正**了设计的三条（重要）

**C-1（原设计要改 CHECK，实际不必，而且方向本来就错）。**
初稿打算把 L2 摊开记成 `agent_runs` 的一行（`kind='skill_fetch'`），复用 `api_key_id` + 时间戳。
核对：`agent_runs.kind` 是闭合 CHECK，五个值
（`src/lib/agent/schema.ts:132`），SQLite 不能 `ALTER` 一个 CHECK，只能建新表搬数据。
**放弃。** 于是改看 `request_logs`：它的 `protocol` 列**没有** CHECK（`src/lib/db.ts` 的 `request_logs` DDL），
技术上写一行 `protocol='skill'` 是可行的 —— 但日志页与用量统计都读这张表，
把「拉了一次技能正文」记成一次 API 请求会污染成员与管理员看到的请求数（媒体面的 `protocol='media'`
是已经存在的、显式的例外，不是可以再开的口子）。**也放弃。**
结论：本轮**新增一张只为归因存在的小表**（§7.1），3 天 TTL，理由与两个被否方案一并写进文档，
避免下一个工程师重新走这两条死路。

**C-2（原设计打算新增 `source='agent'`，不可增量）。**
`platform_skills.source` 的 CHECK 只有六个值
（`src/lib/agent/skills/schema.ts:33-34`：`manual/upload/url/bundle/seed/adopted`），
加第七个同样是「改 CHECK = 重建表」。**放弃新增枚举值**：学习基因入库的行记为 `source='manual'`
（它在语义上确实是一次人工确认的动作），来源证据写进 `skill_events`（`kind='promoted'`）
与 `agent_genes.promoted_skill_id`，界面用**徽标**而不是过滤器表达「来自学习」。
代价写进 §14 `L-E-7`，不假装它和六种来源平起平坐。

**C-3（原设计打算给「归档」加一条新路由，实际早已存在）。**
`POST /api/admin/skills/{id}/state` 今天就接受 `{ state, note }`
（`src/app/api/admin/skills/[id]/state/route.ts:67-69`），`note` 落 `skill_events`。
所以「带理由退役」**零新路由**，只需要把效能快照塞进 `note`/`detail`。
本轮因此只新增 **4** 个路由处理器（3 个反馈面 + 1 个提升），总数 202 → **206**。

### 2.3 我**没有**验证、因此不写成事实的

- 真实客户端会不会在收到卡片后 30 分钟内去拉全文。仓库内只有桩响应，`README §20.9 L-SK-7` 早已把它列为未验证项；
  本轮的 `escalated` 一旦有真实流量就能回答它 —— 但**在拿到真实流量之前，本文不宣称任何数值**。
- 「`continued` 高」是否等于「技能有用」。见 §11 风险 R-2，这是混杂因子问题，不是实现问题。
- 真实成员会不会给技能打分、打分分布是否可用。仓库内无法验证（§14 `L-E-5`）。

---

## 3. 范围与边界

### 3.1 本轮做什么

| WP | 一句话 | 主要产物 |
|---|---|---|
| **E1** | 归因基座：摊开痕迹 + 两个结果列 + 幂等重算 | 新表 `skill_fetch_events`；`skills/outcomes.ts`；`skill_usage_daily` 两列 |
| **E2** | 人工信号：四值判定 + 限频 + 可选的自动打标 | `skills/feedback.ts`；3 个 POST 路由；`platform_skills` 三列 |
| **E3** | 就绪清单：与渲染器同源的质量预判，并在发布时留证 | `src/shared/skills/readiness.ts`（两端共用）、`skills/readiness.ts`（服务端壳）、DTO 字段 |
| **E4** | 控制台：管理台「效能」页签 + 抽屉「效能」页 + 打分按钮 + 清单 | 4 个新组件 + 6 个改动组件 + 2 个 i18n 组 |
| **E5** | 供给闭环：学习基因 → 技能草稿 | 1 个路由；`agent_genes.promoted_skill_id` 列 |

### 3.2 本轮明确不做（写出来是为了防止下游自行扩张）

1. **不做因果推断**。不建 holdout 分桶、不做 A/B、不给技能算「提升准确率 X%」。
   理由：一个请求里可能同时进 2 张卡 + 能力卡 + 指南 + 基因 + 记忆，
   单张技能的因果效应在当前插桩下**不可识别**；声称可识别才是真正的不诚实。
   已有的 `agent_effect_daily` 是**反思功能**的对照，不是技能的，不混用。
2. **不做嵌入向量**。检索仍是 256 维哈希向量 + 词法（`L-SK-3`）。效能数据不能反哺不存在的模型。
3. **不做 `source='agent'`**（C-2）。
4. **不做基因与技能的双向同步**。提升是一次性快照：之后改基因不影响技能，反之亦然（`L-E-6`）。
5. **不做自动归档**。任何投票都不会让一张平台技能从所有人的请求里消失；
   自动处置的上限是「打标 + 摘掉置顶位」。这是安全边界，不是保守。
6. **不动 `NAV_ITEMS`**（仍 19 项）。新页签挂在既有页面内，四份导航长度断言因此不受影响。
7. **不改 `x-aragon-skills` 请求头语义**、不改信封标签 `sk-v1`、不改预算顺序。
   本轮对热路径的唯一改动是 §4.1 那一行缓冲写入。
8. **不做提示词的自我改写**（用效能数据自动改技能正文）。没有人类确认的自我改写不可回滚。

### 3.3 体量账

| 维度 | 数量 | 明细 |
|---|---|---|
| 新表 | **1** | `skill_fetch_events`（库 57 → **58**） |
| 增量列 | **6** | `skill_usage_daily.escalated` / `.continued`；`platform_skills.helped_count` / `.misleading_count` / `.needs_review`；`agent_genes.promoted_skill_id` |
| 新路由处理器 | **4** | `v1/skills/[slug]/feedback`、`me/skills/[id]/feedback`、`admin/skills/[id]/feedback`、`me/skills/from-gene`（202 → **206**） |
| 新配置键 | **1** | `skill.autoFlag`（默认 `false`，与既有「默认全关」不变量一致） |
| 新依赖 | **0** | 不引图表库、不引 UI 库 |
| 新领域文件 | **5** | `skills/outcomes.ts`、`skills/feedback.ts`、`skills/readiness.ts`、`skills/visibility.ts`（`【R-07】`：L2 与反馈路由共用的可见性判定）、`src/shared/skills/readiness.ts` |
| 新控制台文件 | **4** | `SkillsEfficacyTab.tsx`、`skills-efficacy.ts`、`SkillFeedbackButtons.tsx`、`ReadinessChecklist.tsx` |
| 新测试文件 | **6** | 见 §9.1 |
| 既有断言需同步 | **10 处路由 + 1 处表数 + 2 处行数登记** | 见 §10 |
| 既有路由文件的**新增动词** | **2 处** | 两个 `skills/[id]/state` 路由各接受 `reviewCleared`（`【R-03】`）；**不新增路由文件**，所以路由数仍是 206 |

---

## 4. 技术设计（按工作包）

### 4.1 WP-E1 · 归因基座

#### 4.1.1 为什么是一张新表

`skill_usage_daily` 的主键是 `(day, skill_id, source)`，它**记不下事件**：算「送达后 30 分钟内有没有拉全文」
需要「哪把 Key、什么时候、拉了哪张」，这是一个三元组事件，不是计数器。三个候选位置都被否过（§2.2 `C-1`）。
所以新增一张**只为归因存在**的小表，并且刻意做到三件事：

- **没有 user_id**：与能力面 `adoption.ts:11` 同一句纪律（归因不需要身份）。
- **没有外键**：技能被删后痕迹仍能作为证据存在 3 天（与 `skill_events` 同一取舍，`repository.ts:467-473`）。
- **3 天 TTL**：重算窗口是 30 分钟，3 天已经是 144 倍余量；这是全库最短的留存期，
  因为它存的是 `api_key_id`（见 `L-E-4` 隐私说明）。

#### 4.1.2 写入路径（热路径只改一行）

`src/app/api/v1/skills/[slug]/route.ts` 的 `countFetched(skill.id)` 改成
`countFetched(skill.id, auth.apiKey.id, etagHit)`，其中 `etagHit` 是「这次是 304 命中」。
`countFetched` 内部（**调用顺序是评审补的**：`matchesEntityTag` 今天在 `countFetched`
**之后**才执行（`route.ts:116-118`），所以实现必须先把那次比对算成一个布尔值再传进来，
否则 `etag_hit` 永远是 0，§7.1 里说的「将来剔除 304」就没有数据可用）：

1. 保留现有 `recordSkillFetched(skillId)`（天聚合 + `fetched_count`）——**不动**，304 与 200 都计（既有语义）。
2. **新增** `bookkeeping().push({ kind: 'skill_fetch', at: Date.now(), skillId, apiKeyId, etagHit })`。

用缓冲而不是直写，理由：拉全文虽不如转发热，但它是**读接口**，一次 `GET` 里已经有 3 次写
（天聚合 upsert + `fetched_count` 自增 + 本表）；缓冲把第 3 次降到批量事务里，
并且自动继承「满了丢最旧」的有界性（`bookkeeping.ts:119-138`）。
`writeBatch` 增加一个分支：

```ts
if (item.kind === 'skill_fetch') { insertSkillFetchEvent(item); continue; }
```

整条链路 try/catch 包裹，失败只记一行 `console.warn`：**统计永远不能让一次读失败**
（`route.ts:73-80` 已有同一句注释与同一段代码，照抄即可）。

#### 4.1.3 重算（唯一的真相来源）

新文件 `src/lib/agent/skills/outcomes.ts`：

```ts
export interface SkillOutcomeDelta {
  day: string; skillId: string; escalated: number; continued: number;
}

/** Recompute escalated/continued for the last three UTC days. Idempotent: zero, then set. */
export function rollupSkillOutcomes(now?: number): number;

/** Pure SQL rows, exported for the test that pins the query plan. */
export function readSkillOutcomeRows(from: number, to: number): SkillOutcomeDelta[];
```

**窗口**：`SKILL_LIMITS.outcomeWindowMs = 1_800_000`（30 分钟，与 `adoptionWindowMs` 同值，
写死为独立常量而不是 import 能力面的常量：两个功能的门槛可以各自调整，不该被绑在一起）。

**摊开（escalated）**：注入行 `r`（`kind='inject'`、`api_key_id IS NOT NULL`、`json_valid(detail_json)`）
展开 `json_each(r.detail_json, '$.skills.ids')` 得到 `skill_id`，若存在
`skill_fetch_events f` 满足 `f.skill_id = ids.value AND f.api_key_id = r.api_key_id
AND f.at > r.created_at AND f.at <= r.created_at + :window`，则该（日, 技能）计一次。

**续跑（continued）**：同一展开，若**没有**上述摊开，且存在
`request_logs l` 满足 `l.api_key_id = r.api_key_id AND l.status < 400`
**`AND l.created_at - l.latency_ms > r.created_at`**（这次请求**在卡片送达之后才开始**）
`AND l.created_at <= r.created_at + :window`，则计一次。

> **`【R-01】` 那一行减法不是洁癖，是本条度量成立的前提。**
> 注入行在请求**开头**写（`pipeline.ts:409` 的 `at: Date.now()`），
> `request_logs` 在应答**结束**时写（`logs.ts:158-160` 的 `createdAt ?? Date.now()`），
> 而两者共享同一个 `api_key_id`（`pipeline.ts:417` / `logs.ts:182`）。
> 只写 `l.created_at > r.created_at` 的话，**注入请求自己的那行日志永远成立**，
> 于是每一次成功转发都把自己的卡记成「续跑」，自足率结构性接近 100%，
> 而它正是本轮唯一的对外数字。用「请求开始时刻 = `created_at - latency_ms`」
> 把「本请求」与「后续请求」分开：本请求的开始时刻必然早于（或等于）注入时刻，
> 被排除；真正后续的请求开始时刻在注入之后，照常计入。
> `latency_ms` 是 `INTEGER NOT NULL DEFAULT 0`，减法不需要空值保护。
> 这个条件仍然只走 `idx_request_logs_api_key_id (api_key_id, created_at DESC)`
> 的范围扫描，`latency_ms` 只是一次行内比较。
> 该排除由 `AC-E-23` 钉住（反向用例：一张卡注入后这次请求成功、之后再无动作 → `continued = 0`）。

> 三者互斥：一张卡在一次注入里只落 `escalated` 或 `continued` 之一（都没有则不落行）。
> 这与第二轮 `dropped` 的「同一张卡只落在 placed 或 degraded 其中一边」是同一条纪律
> （`pipeline.ts:349-356` 的注释）。

**幂等**：先 `UPDATE skill_usage_daily SET escalated = 0, continued = 0 WHERE source = 'outcome' AND day IN (...)`
再逐行 upsert（`ON CONFLICT (day, skill_id, source) DO UPDATE SET escalated = excluded.escalated, continued = excluded.continued`）。
与 `adoption.ts:59-71` 逐句同构，所以「跑两次、重启后再跑」结果一致，这一点由测试钉住（`AC-E-03`）。

**为什么覆盖 3 天而能力面只覆盖 2 天**：一次拍子失败（数据库忙、进程重启正好落在窗口里）会让那 2 天永久归零；
3 天给了一次重试余量，代价是每次多扫一天注入行。这是本轮**有意识的偏离**，写在这里而不是让下游自己发现。

#### 4.1.4 接进维护拍

`src/lib/agent/maintenance.ts:50-73` 增加一行 `skillOutcomeRows: rollupSkillOutcomes(now)`，
`BeatResult` 增加同名字段。**但 `runMaintenanceBeat` 是一体执行的**（`V-13`）：
任何一步抛错，这一拍后面的 `runGeneMaintenance`、`pruneSkillUsage` 等全部跳过。
因此实现约束（验收 `AC-E-04` 会检查）：

- `rollupSkillOutcomes` 内部**必须** try/catch 自己，失败返回 `0` 并 `console.warn` 一行；
  绝不允许它把异常抛到 `runMaintenanceBeat`。既有的 `rollupAdoption` 没有这个保护，
  本轮**顺手给它加**同样的包裹（一行 try/catch），并在 README 里说清为什么。

**`【R-08】` 求值顺序是设计的一部分，不是排版。** `runMaintenanceBeat` 返回一个**对象字面量**
（`maintenance.ts:50-73`），属性按书写顺序求值，而清理步骤也在同一张字面量里：

- `skillOutcomeRows: rollupSkillOutcomes(now)` **必须写在** `skillUsagePruned` 与
  本轮新增的 `skillFetchTracesPruned`（`pruneSkillFetchEvents(SKILL_LIMITS.fetchTraceDays, now)`）
  **之前**。理由：痕量的 TTL（3 天）与重算窗口（3 天）在边界上重叠，
  清理先跑就有可能在 rollup 读到之前删掉一条仍然有效的事件，
  而这种丢失是**静默**的（那一格数字少 1，没有任何报错）。
- 同一条纪律写进代码注释，并由 `AC-E-04` 的可观测断言保护：
  造一条 3 天边界内的痕迹 → 跑一拍 → 痕迹被删（`skillFetchTracesPruned ≥ 1`）
  **且**该痕迹对应的计数已经落在 `skill_usage_daily` 里。

#### 4.1.5 统计读侧

`service.ts` 的 `statsOf(days)`：

- `SELECT` 增加 `SUM(u.escalated) AS escalated, SUM(u.continued) AS continued`。
- `SkillStatsDayDto` 增加 `escalated`、`continued`；`totals` 增加同名两项。
- **新增 `bySkill`**（效能页要的是「窗口内每张技能一行」，不是每天一行）：
  在既有 `LEFT JOIN platform_skills` 上再取 `s.status`、`s.helped_count`、`s.misleading_count`、`s.needs_review`，
  按 `(skill_id)` 聚合，`ORDER BY hints DESC, skill_id`，**上限 200 行**并回 `truncated: boolean`。
  200 是「一个页面能读多少」的上限，不是数据的上限；被截断时页面必须显示提示（§8.3）。
  `【R-13】` 查询取 `LIMIT efficacySkillRowsMax + 1`，多出的那一行**只**用来置 `truncated`
  （`LIMIT 200` 恰好返回 200 行时分不清「刚好 200」与「被截」），随后丢弃。
  列名 `needs_review` 进 DTO 后叫 **`flagged`**（`【R-11】`：`reviewNote` / `reviewedAt` 已被
  「提交被驳回的理由」占用，两个「待复核」并排出现在同一个抽屉里只会让人猜）。
- 保留 `top`（原统计页在用，`SkillsStatsTab.tsx:167`），不删不改名。

---

### 4.2 WP-E2 · 人工信号

#### 4.2.1 词表与语义（直接复用基因的四个词，不发明第五个）

| 判定 | 含义 | 副作用 | 与基因的差别（`【R-12】`） |
|---|---|---|---|
| `helped` | 这张卡确实解决了问题 | `helped_count + 1` | 一致（`gene/feedback.ts:54`） |
| `misleading` | 照着做反而走错 | `misleading_count + 1`；满足规则且开关打开时打标（§4.2.3） | **不同**：基因在试用期内两次 `misleading` 就**归档**（`:9,24-32,56-63`），技能只置标、绝不改状态（§3.2-5） |
| `not_applicable` | 被选中但与本次任务无关（检索问题，不是内容问题） | 仅事件，不动计数器 | 基因面无此副作用，此处同样不写计数 |
| `outdated` | 内容过时了 | `needs_review = 1` + 事件 | **不同**：基因会把状态从 `published` 打回 `candidate`（`:35-41` 的 `markOutdated`），技能侧**不搬这段状态机**——一张全站共享的技能不能因为一个人说「过时」就下线，它只会被标记并要求人工处置（出口见 §4.2.3 末尾） |

「复用词表」不是省事：`gene_feedback` 的四个词已经是这个产品的语言（`README` 与 `/console/agent` 都在用），
技能换一套说法会让同一个人在两个页面看到两套坐标系。但**词表复用不等于语义照抄**，
上表最后一列是评审加上的：抄错基因的 `outdated` 会悄悄下线一张全站技能。

#### 4.2.2 存储与限频

- 计数器直接落在 `platform_skills`（`helped_count` / `misleading_count` / `needs_review`），
  **不建新表**：这与 `served_count` / `fetched_count` 的既有做法一致（`schema.ts:40-41`）。
- 证据落在 `skill_events`，`kind='feedback'`，`status=verdict`，
  `detail = JSON.stringify({ verdict, actorKey, actorUser, note })`（`note` ≤200，走 `cleanLine`）。
- **限频**：同一 (技能, 行为者) 每 UTC 自然日最多 3 次，超出回 `SKILL_LIMIT_REACHED` (409)。
  实现：数今天的 `skill_events`，
  `WHERE skill_id = ? AND kind = 'feedback' AND at >= ? AND (json_extract(detail,'$.actorKey') = ? OR json_extract(detail,'$.actorUser') = ?)`。
  诚实说明代价：这是**未索引 JSON 表达式扫描**，但扫描范围被 `(skill_id, kind)` 与「当天」双重收窄，
  单技能单日的事件量级是个位数，可接受；若将来反馈量级变了，正确做法是把行为者列物化成列并加索引，
  而不是把限频删掉（写进 `L-E-8`）。
  `【R-15】` 这是「先数后写」，不是强一致闸门：`withTransaction` 是同步的、单连接的，
  所以今天在**单进程**下是安全的；一旦出现第二个写进程（本仓库的多实例部署里从实例
  可以写库），同一个行为者就可能越过 3 次——与第二轮分享链接上限被并发击穿是同一类问题。
  本轮**不**为它加锁或加唯一索引（成本高于收益，且限频只是防刷的粗糙闸门），
  但把这个前提写在代码注释里，别让下一个人以为它是一条不变量。

#### 4.2.3 自动打标（默认关，可逆，绝不删内容）

`src/lib/agent/skills/feedback.ts`：

```ts
export type SkillFeedbackKind = 'helped' | 'misleading' | 'not_applicable' | 'outdated';

export interface SkillFeedbackInput {
  skillId: string;
  verdict: SkillFeedbackKind;
  actor: SkillActor | null;       // 会话面（成员/管理员）
  actorKeyId: string | null;      // 客户端面（ar- Key）
  note?: string;
  now?: number;
}

export interface SkillFeedbackResult {
  helped: number;
  misleading: number;
  /** 当前是否处于「需要复核」状态（`platform_skills.needs_review`，DTO 里同名，见【R-11】）。 */
  flagged: boolean;
  /** 本次调用是否**新**打了标（false 表示此前就已经是 flagged）。 */
  justFlagged: boolean;
  pinCleared: boolean;            // 打标是否顺带摘掉了置顶
}

export function applySkillFeedback(input: SkillFeedbackInput): SkillFeedbackResult;
```

事务内顺序（`withTransaction`，与 `gene/feedback.ts:50-66` 同构）：

1. 读技能。**三面各自的解析层级（`【R-04】`）**：
   - 管理员面：`getSkillAnyScope(id)`（与既有管理员路径一致）；
   - 客户端面：按 slug 走可见性判定（`src/lib/agent/skills/visibility.ts`，`【R-07】`），
     不可见与不存在同体 404；
   - 成员面：**先 `getSkill(actor.userId, id)`（自己的行），未命中再判平台可见性**
     （`scope='platform' AND status='published' AND enabled=1` + 档位闸）。
     第二级是本轮必须要有的：`ownerClause` 对任何非空 owner 只返回 `scope='user'` 的行
     （`repository.ts:40-43`），所以不做这一步，**成员永远评不了平台技能**——
     而平台技能正是 `helped_count` / `misleading_count` 想要服务的那批（`L-E-12`）。
     两级都未命中 → `skillNotFoundError()`（同一个 404，不做存在性预言机）。
2. 限频检查（§4.2.2）。
3. `helped` / `misleading` → 对应计数器 +1；`outdated` → `needs_review = 1`；`not_applicable` → 只写事件。
4. **自动打标**（仅当 `config.skill.autoFlag === true`）：
   条件 `misleading_count >= SKILL_LIMITS.misleadingFlagAt (5)` **且**
   `misleading_count > helped_count * 2` **且** `needs_review = 0`。
   满足则 `needs_review = 1`、`pinned = 0`，写 `skill_events` `kind='flag'`
   （`detail` 带 `{helped, misleading}` 快照，让「为什么被打标」永远可回溯）。
   阈值取 5 + 2 倍，是为了让「一把暴躁的 Key 连喷三次」不可能把一张全站共享技能打成待复核；
   基因面的 `2` 是**试用期内的私有基因**，两者风险不对称，所以数字不同，理由写进代码注释。
5. 写 `feedback` 事件；`invalidateForSkill(skill)` —— **只在第 4 步真的摘掉了置顶时**
   （`【R-10】`：缓存按 `pinned DESC` 排序且自带 60 s TTL，`cache.ts:63,83`；
   单纯加计数不影响选择结果，v1 里「也进了索引缓存的 `served` 视图」是错的，没有那个视图）。

**永不触碰 `enabled` / `status`**。打标的后果只有两个：页面提示 + 不能置顶
（`assertCapacity` 之外的一条新校验：`needs_review = 1` 时 `pinMemberSkill` / `pinAdminSkill` 抛
`SKILL_CONFLICT('clear the review flag before pinning this skill')`）。
选择器**不读** `needs_review`，所以一张被打标的技能照常服务——这是安全问题，不是产品取向。

**`【R-03】` 标记必须有出口，否则它是一条单向锁。** v1 只写了怎么置 1，
而置 1 之后这张技能就永远不能置顶、界面上却没有任何地方能把它清掉
（两个 state 路由的动词只有 `state`/`enabled`/`pinned`，`updateMemberSkill` 的 `SkillInput` 也没有这个字段）。
更糟的是第 3 步的 `outdated` **不受 `autoFlag` 管辖**，所以默认配置下一个人说一句「已过时」
就能永久锁死置顶。两条出口，都不新增路由：

| 出口 | 触发 | 行为 | 事件 |
|---|---|---|---|
| **内容一改就清** | 任何写出新内容版本的保存（`isContentPatch(patch)` 为真，`validate.ts:261-264`） | 与写版本**同一事务**里 `needs_review = 0` | 只在真的从 1 变 0 时写 `kind='review:cleared'`，`detail='content updated'` |
| **人工销案** | 两个既有 state 路由各加一个动词键 `reviewCleared` | `clearSkillReviewFlag(actor, id)`：置 0、幂等（已是 0 就是 no-op，不报错） | `kind='review:cleared'`，`detail` 带操作者与当时的 `{helped, misleading}` 快照 |

`reviewCleared` 沿用该路由既有的「一次只送一个键」语义
（`admin/.../state/route.ts:59-64`），所以它**不会**与 `state`/`enabled`/`pinned` 混在一次请求里，
路由文件数也不变（仍是 206，§5.3）。由 `AC-E-24` 钉住：置标 → 置顶 409 → 清标 → 置顶 200。

#### 4.2.4 路由

三个薄路由，各自鉴权故事不同，不合并：

| 路由 | 守卫 | 行为者 | 说明 |
|---|---|---|---|
| `POST /api/v1/skills/[slug]/feedback` | `authorizeClientRequest` | `auth.apiKey.id` | 客户端/Agent 自己报；slug 走与 L2 **同一个** `visibility.ts`（`【R-07】`），不可见与不存在回**同一句** 404（不做存在性预言机，`AC-E-09`） |
| `POST /api/me/skills/[id]/feedback` | `withSkillMember` | `auth.user.id` | 两级解析：自己的行 **或** 可用的平台行（`【R-04】`，见 §4.2.3 第 1 步），其余 404 |
| `POST /api/admin/skills/[id]/feedback` | `withSkillAdmin` | `auth.user.id` | 任意行（平台库归管理员） |

请求体 `{ verdict, note? }`，`verdict` 必须是四个值之一，否则 `SKILL_VALIDATION`。
**响应只回计数，不回整个技能**：`{ data: { helped, misleading, flagged, pinCleared } }`。
理由：反馈是写操作，回全量详情会让客户端误以为这是读接口，也会把正文当副作用送出去。
（字段名用 `flagged` 而不是 `needsReview`，见 `【R-11】`；键名与 DTO 一致，两侧只有一个词。
领域函数另外返回一个 `justFlagged`，**不上线**——它只用于页面判断「要不要弹那句『刚被打标』」，
属于呈现细节，不该进接口契约。）

#### 4.2.5 DTO 增量

`SkillListItemDto` 增加两项（列表里已有 `servedCount` / `fetchedCount`，这是对称扩展）：

```ts
feedback: { helped: number; misleading: number };
/** `platform_skills.needs_review`，叫 flagged 是为了与既有的 reviewNote/reviewedAt 区分（【R-11】）。 */
flagged: boolean;
```

#### 4.2.6 配置

`AgentConfig['skill']` 增加 `autoFlag: boolean`，默认 `false`（`src/lib/agent/config.ts:157` 的默认块里加，
`clampAgentConfig` 加 `bool` 分支，`settings` 路由的补丁白名单加一个键）。
默认关＝升级后行为逐字节不变，这是本仓库的第一不变量（README §20.2）。

---

### 4.3 WP-E3 · 就绪清单

#### 4.3.1 一个模块，两端共用（否则清单会撒谎）

`src/shared/skills/readiness.ts`：**零 import**、纯函数、不碰数据库/时钟/环境。
理由见 `V-15`/`V-16`：控制台不允许 import `@/lib/**`，而「服务端存的清单」与「编辑器里算的清单」
如果是两份实现，就一定会在某一天给出两种答案。这与 `src/shared/skill-install/types.ts` 的既有做法一致。

```ts
export interface ReadinessCheck {
  id: 'trigger' | 'steps' | 'fits' | 'tags' | 'scope' | 'compact';
  ok: boolean;
  /** Stable, code-level detail for tooltips; the UI maps it to a dictionary key. */
  detail: string;
}

export type ReadinessLevel = 'ready' | 'advisory' | 'weak';

export interface ReadinessReport {
  level: ReadinessLevel;
  checks: ReadinessCheck[];
  units: { full: number; compact: number };
  steps: number;          // 1..5，卡片实际会写几条
}

export function readinessOf(input: {
  whenToUse: string; description: string; name: string;
  body: string; tags: readonly string[];
  models: readonly string[] | null; tiers: readonly string[] | null;
  bodyMaxUnits: number; compactCardUnits: number;
}): ReadinessReport;

/* ---- 判定原语（【R-05】）：渲染器也从这里取，两边不可能漂移 ---- */
export const STEPS_HEADING_RE: RegExp;   // `^#{1,6}\s*(steps?|步骤|流程)\s*$`（render.ts:56 原文）
export const LIST_ITEM_RE: RegExp;       // `^\s*(?:[-*+]|\d+[.)])\s+`（render.ts:71 原文）
/** 卡片会拿到哪一种 when：`explicit` | `description-first-clause` | `name`（render.ts:30-37 的顺序）。 */
export function whenSourceOf(input: { whenToUse: string; description: string }): 'explicit' | 'description' | 'name';
```

> **`【R-05】` 为什么必须把三条原语下沉。** v1 说「六项检查规则全部与渲染器同源」，
> 但给出的做法是在 shared 模块里**再写一遍**标题正则、列表正则与 `when` 的回退顺序——
> 那不是同源，那是两份实现加一句祈祷。漂移那天，清单说「没问题」而卡片只有一句散文，
> 正是风险 R-7 声称已经缓解的情况。所以三条判定原语（两个正则 + 一个回退顺序函数）
> 只在 shared 模块里存在一份，`render.ts` 改为 import 它们：
> `stepsOf` 用 `STEPS_HEADING_RE` / `LIST_ITEM_RE`，`whenOf` 用 `whenSourceOf` 决定取哪一段。
> `render.ts` 仍然持有 `singleLine` / `clip` / `escapeFence` / `plainPhrase` 这些 lib 侧工具
> （它们依赖 `@/lib/agent/text`，不下沉），下沉的只是**判定**，不是**渲染**。
> `AC-E-14` 因此断言的是同一批常量，而不是两次巧合。

**六项检查，规则全部与渲染器同源**（这是本节的核心，不是装饰）：

| id | 判定 | 与渲染器的同源点 |
|---|---|---|
| `trigger` | `whenToUse` 非空 | `whenSourceOf()` 的回退顺序与 `whenOf` 共用（`render.ts:30-37`），所以空触发条件**不是坏卡**，只是没人为「什么时候该用」写过一句话 → advisory |
| `steps` | 正文含 `Steps/步骤/流程` 标题段，或含列表块 | 直接用 `STEPS_HEADING_RE` / `LIST_ITEM_RE`（`render.ts:56` / `:71` 改为 import 同一常量）；两者都没有时卡片只有**一句被截到 60 字符的散文**（`render.ts:84-86`）→ weak |
| `fits` | 完整卡单位数 ≤ `bodyMaxUnits`（默认 1400，`config.ts:157`） | 超了就永远降紧凑卡，正文永远不进请求（`budget.ts` 的既有降级路径）→ weak |
| `tags` | `tags.length > 0` | 检索的 `tag` 分量没有表面可打（`GENE_SCORE` 常量在 `limits.ts`）→ advisory |
| `scope` | `models` 与 `tiers` 都为空 → ok；否则 ok 但仍提示「已收窄」 | `exclusionOf` 的 model/tier 两道闸（`select.ts:67-69`）→ advisory（**不算失败**，收窄是合法策略） |
| `compact` | 紧凑卡单位数 ≤ `SKILL_LIMITS.compactCardUnits`（320） | 这条同时**清掉第二轮登记的技术债 `L-R2-7`**：该常量被声明却从未参与任何判定（`limits.ts:272+` 的 `compactCardUnits`，`budget.ts:218-222` 只看子池余量）。本轮让它真正生效，并且是用在「告诉作者这张卡塞不进」这个正确的地方 |

**等级**：`weak` 若 `!steps || !fits`；否则 `advisory` 若有任一 advisory 项失败；否则 `ready`。

`src/lib/agent/skills/readiness.ts` 只做两件事：从 `Skill` 组装输入（读 `config.skill.bodyMaxUnits`）、
把结果塞进 DTO。**它不能有第二套规则。**

#### 4.3.2 消费点

1. **列表 DTO**：`SkillListItemDto.readiness: { level, checks: { id, ok }[] }`。
   成本说明：列表 DTO 今天**已经**对每行调用 `renderSkillCards` 来算 `units.full/compact`
   （`dto.ts:287` 的 `units` 字段就是这么来的），清单只是在此之上多跑 6 个字符串判断，不新增一次渲染。
   `【R-06】` 但 `readinessOf` 需要 `bodyMaxUnits` / `compactCardUnits`，而 `toSkillListItem` 的
   context 里没有它们，`dto.ts` 也从不 import 配置 —— 所以本轮必须把这两个数**穿过 DTO 层**：
   `DtoContext`（`service.ts:95-99`）加 `bodyMaxUnits` / `compactCardUnits`，
   由 `dtoContext()`（`service.ts:101-108`）用**同一次已加载的** `loadAgentConfig()` 填，
   `toSkillListItem` 的 context 类型跟着扩。**不新增一次配置读取**：
   那个函数今天已经为 `masterEnabled` 读过一次 config 了。
2. **发布留证**：`setMemberSkillState` / `setAdminSkillState` 走到 `published` 时，
   把 `readiness.level` 与失败的检查 id 列表塞进 `skill_events.detail`。
   **不阻断发布**——发布是人的决定；但从此「这张卡上线时就已经是 weak」是查得到的。
3. **编辑器实时清单**：`ReadinessChecklist` 直接用 shared 模块算，不需要往返服务器。
4. **抽屉概览页**：显示等级与逐项原因。

#### 4.3.3 不做的事

不写「就绪度分数」（0–100）。一个六项布尔检查被压成一个分数，是把可解释性换成好看；
本仓库的既有纪律是「不承诺未验证的结果」（README §20.4 末条）。等级只有三档，且每一档都能点开看原因。

---

### 4.4 WP-E4 · 控制台

见 §8（UI/UX 规格）与 §5（文件清单）。这里只锁技术结构：

- `SKILL_ADMIN_TAB_IDS` 增加 `'efficacy'`（`skills-view.ts:89`）→ 类型 `SkillAdminTabId` 自动扩；
  `SKILL_ADMIN_TAB_LABELS` 是 `Record<SkillAdminTabId, MessageKey>`，**不补标签就编译不过**（`V-17`，
  这是既有设计替本轮挡掉的一类错误）。
- `SkillTabId`（抽屉）增加 `'efficacy'`。
- 纯逻辑全部进 `skills-efficacy.ts`（可单测、无 React）：`selfSufficiencyOf`、`escalationRateOf`、
  `needsAttention`、`sortBySignal`、`summarizeSignals`。
- 组件只做渲染与请求，`fetch` 仍然只出现在 `src/components/console/api/transport.ts` 一处。

---

### 4.5 WP-E5 · 学习基因入库

#### 4.5.1 为什么属于本轮

本轮的主题是「闭环」：度量告诉你缺什么，而平台**已经在生产**候选内容。
学习回路要求 skill 型基因的正文必须含 `Steps:` / `Done when:`
（`src/lib/agent/learn/prompt.ts:18-19` 的原文），这正是 `SKILL.md` 的骨架；
`parse.ts:46` 把 `type==='skill'` 保留下来，`writer.ts:41-42` 让它在 `auto` 模式下**永远停在 candidate**，
必须人工接受。也就是说：平台学到技能 → 停在收件箱 → 用户接受 → **然后没有去处**。
本轮给它去处。

#### 4.5.2 契约

```ts
// src/lib/agent/skills/service.ts
export interface PromoteResult { skill: SkillDetailDto; created: boolean; }
export function promoteGeneToSkill(actor: SkillActor, geneId: string): PromoteResult;
```

规则（全部可测）：

1. 基因必须存在且属于本人（`getGene(actor.userId, geneId)`，否则 `SKILL_VALIDATION`「gene not found」
   ——**不用 404**：这里不存在存在性预言机问题（两个分支同码），用 400 更诚实，因为请求体里的 id 有问题。
   `【R-17】` 这与基因面自己的先例（`gene/feedback.ts:52` 用 `notFoundError('gene')`）**不一致**，
   但那是有意的：那条路径的 id 来自 URL，这条来自请求体，读者对「请求体里写错 id」的预期是 400。
   差异写在这里，别让人以为是笔误。）
2. `gene.type === 'skill'`，否则 `SKILL_VALIDATION`（`kind:skill` 的正文没有步骤骨架，硬塞进技能库会造出 weak 卡）。
3. `gene.status === 'published'`，否则 `SKILL_CONFLICT('accept the gene first')`。
   candidate 必须先经 `learn/inbox.ts` 的接受路径变成 published，与基因自身的状态机一致
   （`gene/repository.ts:216-221`）。
4. **幂等**：`gene.promotedSkillId` 非空且该技能仍存在 → 直接返回它，`created: false`（路由回 200）。
   技能已被删 → 视为未提升，继续走 5（与第二轮的导入刷新同一条「目标消失则退化为创建」规则）。
5. 映射（长度上全部安全，不需要截断 —— 这是本设计成立的关键核对）：
   `name ← gene.name`（基因 ≤60 / 技能 ≤80）、`description ← gene.purpose`（≤100 / ≤300）、
   `whenToUse ← gene.triggerText`（≤100 / ≤300）、`body ← gene.body`（skill 型 ≤4000 / ≤20000）、
   `tags ← gene.tags`（均 8×24）、`slug ← slugFromName(gene.name)`、`source: 'manual'`（C-2）。
6. 走 `validateSkillInput`（`validate.ts:145`，`【R-09】` 修正行号）——**这一步是安全边界**：
   学来的正文同样要过信封标签筛查（`assertNoEnvelopeTags`）与密钥筛查（`assertNoSecrets`），
   所以「模型学到的内容」不可能把 `<aragon_skills>` 或一把真密钥带进全站共享的技能库。
7. 去重：`findBySlug` 命中或 `fingerprint` 命中 → `SKILL_CONFLICT`，`details.existingId` 指回既有行，
   界面据此提供「打开它」。容量在 `insertSkill` 内部断言（第二轮已把容量下沉到那一层）。
8. 落库后 `setGenePromotedSkill(userId, geneId, skill.id)` + `insertSkillEvent({ kind:'promoted', detail })`，
   两步与插入同一个事务。

#### 4.5.3 路由与 DTO

- `POST /api/me/skills/from-gene { geneId }` → 201 `{data:{skill}}`（新建）/ 200（已提升）。
- `SkillDetailDto` 增加 `origin: { geneId, geneName, geneRevision } | null`，
  **只在详情 DTO 计算**（一次 `SELECT ... FROM agent_genes WHERE promoted_skill_id = ?`），
  列表不加这个字段：列表每行一次额外查询会把 100 行的响应变成 101 次查询。
- `agent_genes.promoted_skill_id TEXT` 增量列 + `AGENT_ADDITIVE_COLUMNS` + DDL 体内同名 + 索引
  `idx_agent_genes_promoted (promoted_skill_id)`。
  **`【R-02】` 索引必须进 `AGENT_ADDITIVE_COLUMN_INDEXES`，不能留在 `AGENT_SCHEMA_DDL` 里。**
  `SCHEMA_DDL` 整串在 `applyAdditiveColumnMigrations` **之前**执行（`db.ts:809-812`），
  旧库上 `promoted_skill_id` 这一列此刻还不存在，`CREATE INDEX ... ON agent_genes (promoted_skill_id)`
  会抛 `no such column` 并**中止启动**——`db.ts:642-649` 的注释就是为这一条存在的
  （`AGENT_ADDITIVE_COLUMN_INDEXES` 现在是空数组，正好拿来放它）。新库上它同样安全：
  数组里的每一条都在 ALTER 之后才跑。

---

## 5. 文件与模块改动计划

### 5.1 领域层（`src/lib/agent/skills/`）

| 文件 | 动作 | 意图（一行） |
|---|---|---|
| `outcomes.ts` | **新建** | `rollupSkillOutcomes` / `readSkillOutcomeRows` / `SKILL_OUTCOME_SOURCE`；幂等重算与两条 SQL（续跑条件含 `【R-01】` 的「请求开始时刻」排除） |
| `feedback.ts` | **新建** | `applySkillFeedback`：四值判定、限频、自动打标、标记清出口（`clearSkillReviewFlag`，`【R-03】`）、事件、按需缓存失效 |
| `readiness.ts` | **新建** | 服务端壳：`Skill` → shared 模块输入 → DTO 片段；**不含规则** |
| `visibility.ts` | **新建** | `【R-07】` `isVisible(skill, ownerUserId, access)` / `isTierVisible(skill, access)`，从 `v1/skills/[slug]/route.ts:34-49` 抽出；L2 路由与反馈路由共用（那段「duplicated on purpose」的注释随之改为指向本模块） |
| `schema.ts` | 改 | `SKILL_SCHEMA_DDL` 加 `skill_fetch_events`；`SKILL_ADDITIVE_COLUMNS` 加 5 列（`skill_usage_daily` 2 + `platform_skills` 3）；改写文件头那句「两个增量数组本轮为空」（`:4-7`）为当前事实 |
| `repository.ts` | 改 | `insertSkillFetchEvent` / `countSkillFetchEvents` / `pruneSkillFetchEvents`；`setGenePromotedSkill` 不在此文件（属基因域，见 5.2）；列表 SELECT 增列 `helped_count/misleading_count/needs_review` |
| `rows.ts` | 改 | `SkillRow` 加 3 列；`toSkill` 映射 |
| `types.ts` | 改 | `Skill` 加 `helpedCount/misleadingCount/needsReview`（领域字段沿用列名的驼峰；**只有 DTO 层改叫 `flagged`**，见 `【R-11】`）；`SkillFeedbackKind` 从这里导出 |
| `dto.ts` | 改 | 列表 DTO 加 `feedback`/**`flagged`**（`【R-11】`）/`readiness`；context 加 `bodyMaxUnits`/`compactCardUnits`（`【R-06】`）；详情 DTO 加 `origin`；`SkillStatsDayDto`/`totals`/`bySkill`/`truncated` |
| `service.ts` | 改 | `statsOf` 扩展；`setMember/AdminSkillState` 发布时写就绪证；`pinMember/AdminSkill` 加 `needs_review` 闸；`updateMember/AdminSkill` 在写出新版本时清标（`【R-03】`）；新增 `clearSkillReviewFlag` / `promoteGeneToSkill` |
| `select.ts` | 改 | `SkillDailyDelta` 加 `escalated/continued`；`upsertSkillDaily` 的列与冲突分支；新增 `upsertSkillOutcomeDaily`（SET 而非累加）；**`exclusionOf` 不读 `needsReview`**（注释说明原因） |
| `errors.ts` | 不改 | 复用既有 11 个 `SKILL_*`；限频用 `SKILL_LIMIT_REACHED`，冲突用 `SKILL_CONFLICT` |
| `http.ts` | 改 | 新增 `readSkillVerdict(value)`（四值白名单，两处共用，避免三份漂移） |
| `cache.ts` | 不改 | `invalidateForSkill` 已存在且足够 |
| `limits.ts` | 改 | `skills/limits.ts:5` 只是**再导出** `SKILL_LIMITS`（真身在 `src/lib/agent/limits.ts:272`），所以新增的 6 个常量写进 `agent/limits.ts` 的 `SKILL_LIMITS` 块：`outcomeWindowMs` / `fetchTraceDays` / `feedbackPerDayPerActor` / `misleadingFlagAt` / `misleadingFlagRatio` / `efficacySkillRowsMax`；`skills/limits.ts` 无需改动 |

### 5.2 Agent 层其余部分

| 文件 | 动作 | 意图 |
|---|---|---|
| `src/lib/agent/bookkeeping.ts` | 改 | `BookkeepingItem` 加 `{kind:'skill_fetch', at, skillId, apiKeyId, etagHit}`；`writeBatch` 加分支 |
| `src/lib/agent/maintenance.ts` | 改 | `BeatResult.skillOutcomeRows` + 一次调用；给 `rollupAdoption` 包 try/catch（`V-13`） |
| `src/lib/agent/config.ts` | 改 | `skill.autoFlag`（默认 `false`）+ `clampAgentConfig` 的 `bool` 分支 |
| `src/lib/agent/limits.ts` | 改 | 上面列出的六个 `SKILL_LIMITS` 常量 |
| `src/lib/agent/schema.ts` | 改 | `agent_genes.promoted_skill_id` 进 DDL 体 + `AGENT_ADDITIVE_COLUMNS`（`:218`）+ **索引进 `AGENT_ADDITIVE_COLUMN_INDEXES`（`:240-241` 的空数组）而不是 DDL 体**（`【R-02】`） |
| `src/lib/agent/gene/rows.ts` / `types.ts` | 改 | 读出/暴露 `promotedSkillId` |
| `src/lib/agent/gene/repository.ts` | 改 | `setGenePromotedSkill(userId, geneId, skillId)`（带 `user_id` 作用域，越权 0 行） |
| `src/lib/agent/member-service.ts` / `dto.ts` | 改 | 成员基因 DTO 暴露 `promotedSkillId`，供「已提升」徽标 |
| `src/app/api/v1/skills/[slug]/route.ts` | 改 | `countFetched` 传 `auth.apiKey.id` 与 `etagHit`；追加一次缓冲写（§4.1.2）；`isVisible`/`isTierVisible` 改为 import `skills/visibility.ts`（`【R-07】`） |
| `src/app/api/{me,admin}/skills/[id]/state/route.ts` | 改 | `KEYS` 各加一个 `reviewCleared`，映射到 `clearSkillReviewFlag`（`【R-03】`；**不新增路由文件**，仍是 206） |
| `src/lib/agent/skills/render.ts` | 改 | `stepsOf` / `whenOf` 改用 shared 模块的 `STEPS_HEADING_RE` / `LIST_ITEM_RE` / `whenSourceOf`（`【R-05】`）；渲染逻辑与字节输出不变 |

### 5.3 路由（202 → 206）

| 新路由 | 守卫 | 方法 |
|---|---|---|
| `src/app/api/v1/skills/[slug]/feedback/route.ts` | `authorizeClientRequest` | POST |
| `src/app/api/me/skills/[id]/feedback/route.ts` | `withSkillMember` | POST |
| `src/app/api/admin/skills/[id]/feedback/route.ts` | `withSkillAdmin` | POST |
| `src/app/api/me/skills/from-gene/route.ts` | `withSkillMember` | POST |

202 + 4 = **206**。四个都是一屏以内能读完的薄路由：读体 → 白名单 → 调一个领域函数 → `ok(...)`。
它们**都不**包含业务规则（规则在 `feedback.ts` / `service.ts`），这样三个面不可能给出三种语义。

### 5.4 控制台（`src/components/console/`）

| 文件 | 动作 | 意图 |
|---|---|---|
| `skills/SkillsEfficacyTab.tsx` | **新建** | 管理台效能页：三个信号头、按技能排序的表、窗口切换、关注过滤、截断提示 |
| `skills/skills-efficacy.ts` | **新建** | 纯函数决策层（比率、关注判定、排序、摘要），可单测 |
| `skills/SkillFeedbackButtons.tsx` | **新建** | 四值打分按钮组（抽屉内），带 `aria-pressed` 与失败通道 |
| `skills/ReadinessChecklist.tsx` | **新建** | 六项清单 + 等级徽标，编辑器与抽屉共用 |
| `skills/SkillsAdminPanel.tsx` | 改 | 第 6 个页签分支 |
| `skills/SkillsWorkbench.tsx` | 改 | 抽屉页签集合、成员侧打分与「提升为技能」入口 |
| `skills/SkillDrawer.tsx` | 改 | 新「效能」页签（计数、比率、打分、清单、退役） |
| `skills/SkillList.tsx` | 改 | 就绪等级徽标、「需要关注」芯片 |
| `skills/SkillEditor.tsx` | 改 | 实时清单 |
| `skills/skills-copy.ts` | 改 | 新标签映射（页签、判定、检查项、等级、失败文案） |
| `skills/skills-view.ts` | 改 | `SKILL_ADMIN_TAB_IDS` / `SKILL_TAB_IDS` 各加一项；新的排序值 |
| `api/skills.ts` | 改 | `postSkillFeedback`（三面一个函数，按 scope 分派）、`promoteGeneToSkill`；`getSkillStats` 类型扩展 |
| `api/skills-shapes.ts` | 改 | 新字段的逐字段读取器（既有风格的 `readCount` / `readBool`） |
| `agent/*`（成员基因列表） | 改 | skill 型基因的「提升为技能」与「已提升」徽标 |

### 5.5 i18n

| 文件 | 动作 |
|---|---|
| `src/i18n/messages/en/skill.ts` | 加 `skill.efficacy.*`（约 26 键）、`skill.feedback.*`（约 12 键）、`skill.readiness.*`（约 10 键） |
| `src/i18n/messages/zh-CN/skill.ts` | **完全相同的键集**（`tests/ui/i18n-dictionary.test.ts:31-34` 要求两边键集逐字相等） |
| `src/i18n/index.ts` | 不改（`skill` 命名空间已注册） |

### 5.6 文档与索引

| 文件 | 动作 |
|---|---|
| `README.md` | §20.7 上限表加「反馈 3 次/技能/人/日」；§20.8 表数与路由数；新增 **§20.12 第三轮：效能闭环**（含排障对照表与已知限制） |
| `.claude-index/index.md` | 表数 57→58、路由数 202→206、`skill_fetch_events` 行、`platform_skills` 新列、`api/` 小节加 4 条路由、`src/lib/agent/skills/` 文件表加 4 个文件 |
| `.claude-index/config.md` | `api/` 分行里 `skills.ts` / `skills-shapes.ts` 的新行数，以及「最大单文件」单元格（`readme-contract.test.ts:857-880` 会复算） |

### 5.7 测试

| 文件 | 动作 | 覆盖 |
|---|---|---|
| `tests/unit/skills/outcomes.test.ts` | 新建 | 摊开/续跑/互斥/窗口边界/幂等/查询计划 + **`【R-01】` 本请求不自记续跑** |
| `tests/unit/skills/feedback.test.ts` | 新建 | 四值/限频/打标/摘置顶/越权 404/事件 + **标记清出口（`【R-03】`）** |
| `tests/unit/skills/readiness.test.ts` | 新建 | 六项 + 等级 + **与渲染器一致性交叉断言（同一批常量，`【R-05】`）** |
| `tests/unit/skills/promote.test.ts` | 新建 | 类型/状态/幂等/去重/容量/安全筛查 |
| `tests/unit/skills/api/feedback-routes.test.ts` | 新建 | 三个路由的鉴权、体校验、404 同体、状态码 + **成员评平台技能（`【R-04】`）** |
| `tests/ui/skills/skills-efficacy.test.ts` | 新建 | 纯函数 |
| `tests/ui/skills/efficacy-wire.test.tsx` | 新建 | 页签渲染、空态、样本不足、截断提示、打分按钮、清标按钮 |
| `tests/unit/skills/metrics.test.ts` | 改 | 断言 `source='outcome'` 行不污染 `hints/fetched/unmet`；`truncated` 的 200/201 边界 |
| `tests/unit/skills/render.test.ts` | 改 | `render.ts` 改 import shared 常量后，`full`/`compact` 字节回归（`AC-E-14` 的另一半） |
| `tests/unit/skills/api/v1-discovery.test.ts` | 改 | `visibility.ts` 抽出后 L2 的可见性行为不变（400 行级别的既有用例原样通过即证明） |
| `tests/unit/agent/*`（维护拍） | 改 | `BeatResult` 新字段；rollup 抛错不中断后续步骤；**rollup 先于两个 prune**（`【R-08】`） |
| `tests/unit/db.test.ts` | 改 | **旧库升级**：造一个没有 `promoted_skill_id` 的库，跑 `applyAdditiveColumnMigrations`，断言不抛且索引存在（`【R-02】`） |
| `tests/unit/api-docs/catalog.test.ts` | 改 | 目录列表加 `src/shared/skills`（`【R-14】`：新 shared 模块必须被「无服务端依赖」那条用例覆盖） |

---

## 6. 接口设计

### 6.1 REST 增量

```
POST /api/v1/skills/{slug}/feedback
x-api-key: ar-…
{ "verdict": "helped" | "misleading" | "not_applicable" | "outdated", "note": "≤200 字符，可选" }
→ 200 { "data": { "helped": 3, "misleading": 0,
                  "flagged": false, "pinCleared": false } }
→ 400 SKILL_VALIDATION（verdict 不在四个值里 / note 非字符串）
→ 404 SKILL_NOT_FOUND（与「不存在」完全同一个响应体）
→ 409 SKILL_LIMIT_REACHED（同一技能同一 Key 当日第 4 次）

POST /api/me/skills/{id}/feedback       （withSkillMember：自己的行 或 可用的平台行，其余同上）
POST /api/admin/skills/{id}/feedback    （withSkillAdmin，任意作用域，其余同上）

POST /api/{me,admin}/skills/{id}/state  { "reviewCleared": true }
→ 200 { "data": SkillDetailDto }        清除待复核标记（幂等；【R-03】的第 2 条出口）

POST /api/me/skills/from-gene
{ "geneId": "gen_…" }
→ 201 { "data": { "skill": SkillDetailDto } }            新建
→ 200 { "data": { "skill": SkillDetailDto } }            已提升过（幂等）
→ 400 SKILL_VALIDATION（基因不存在/不是本人/不是 skill 型）
→ 409 SKILL_CONFLICT（基因未接受 / slug 或指纹冲突，details.existingId）
→ 409 SKILL_LIMIT_REACHED（个人技能配额已满）
```

### 6.2 DTO 增量一览

| DTO | 新字段 |
|---|---|
| `SkillListItemDto` | `feedback: {helped, misleading}`、`flagged: boolean`、`readiness: {level, checks[]}` |
| `SkillDetailDto` | `origin: {geneId, geneName, geneRevision} \| null` |
| `SkillStatsDayDto` | `escalated: number`、`continued: number` |
| `SkillStatsDto` | `totals.{escalated, continued}`；`bySkill: SkillStatsSkillDto[]`（≤200）；`truncated: boolean` |
| `SkillSettingsDto` | `config` 自动包含 `autoFlag`（类型即 `AgentConfig['skill']`） |

`SkillStatsSkillDto`：
`{ skillId, slug, name, status, hints, fetched, dropped, escalated, continued, helped, misleading, flagged }`

### 6.3 不变的部分（显式声明，供评审核对）

- `x-aragon-agent` 响应头格式**不变**（`pipeline.ts:207-225`）。
- `request_logs.agent_applied` 的 `s<n>` **不变**（`pipeline.ts:184-197`）。
- 信封 `<aragon_skills v="sk-v1">` 的字节**不变**（`render.ts` 不动）。
- 检索、预算、topK、置顶语义**不变**。
- 既有 28 个技能路由的请求/响应**不变**（只加可选字段）：
  本轮唯一触碰既有路由契约的是两个 `state` 路由多接受一个动词键 `reviewCleared`（`【R-03】`）——
  它走的是同一条「一次只送一个键」的既有规则，既不改变既有三个键的语义，也不改变任何响应形状。

---

## 7. 数据模型

### 7.1 新表（库 57 → 58）

```sql
CREATE TABLE IF NOT EXISTS skill_fetch_events (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  skill_id TEXT NOT NULL,
  api_key_id TEXT,
  etag_hit INTEGER NOT NULL DEFAULT 0 CHECK (etag_hit IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_skill_fetch_events_at
  ON skill_fetch_events (at DESC);
CREATE INDEX IF NOT EXISTS idx_skill_fetch_events_lookup
  ON skill_fetch_events (skill_id, api_key_id, at DESC);

-- The rollup's own covering sort: it reads injections by time window, then expands JSON.
-- Safe here: `kind` and `created_at` are base columns of `agent_runs`, present on every
-- database before this DDL string runs (unlike the promoted-gene index, see 7.4 / R-02).
CREATE INDEX IF NOT EXISTS idx_agent_runs_kind_created
  ON agent_runs (kind, created_at DESC);
```

设计说明（每一条都是刻意的，不是默认值）：

- **无外键**：与 `skill_events` 同一取舍（`repository.ts:467-473`）——证据要比对象活得久。
- **无 user_id**：与 `adoption.ts:11` 同一纪律。
- **`etag_hit`**：304 也计一次「要看」，这是既有语义（`route.ts:85-87`）；但 304 说明客户端**已经**有全文，
  在产品读法上「摊开的边际信息更少」，所以把它单独存下来，让将来的分析可以选择性剔除。
  本轮**不**用它做筛选（保持 `escalated` 定义简单），只用它保留可选项。
- **`idx_agent_runs_kind_created`**：`agent_runs` 今天只有 `(user_id, created_at)` 与 `(created_at)` 两个索引，
  归因是按 `kind` + 时间窗扫，没有这个索引就是全量时间扫描。`CREATE INDEX IF NOT EXISTS` 在启动 DDL 里执行，
  对旧库安全（加索引不是加列，不需要走 `ADDITIVE_COLUMNS`）。

### 7.2 增量列（6 个）

| 表 | 列 | 定义 | 为什么不用新表 |
|---|---|---|---|
| `skill_usage_daily` | `escalated` | `INTEGER NOT NULL DEFAULT 0` | 与 `hints/fetched/unmet` 同一张聚合表、同一套保留期（180 天），拆表会让 `statsOf` 变成两次查询 |
| `skill_usage_daily` | `continued` | `INTEGER NOT NULL DEFAULT 0` | 同上 |
| `platform_skills` | `helped_count` | `INTEGER NOT NULL DEFAULT 0` | 与既有 `served_count`/`fetched_count` 同形 |
| `platform_skills` | `misleading_count` | `INTEGER NOT NULL DEFAULT 0` | 同上 |
| `platform_skills` | `needs_review` | `INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0,1))` | 与 `agent_genes.needs_review` 同形（`schema.ts:71`），同一语义 |
| `agent_genes` | `promoted_skill_id` | `TEXT` | 单向指针即可；反向关系由 `skill_events` 承载 |

**双写纪律**（第二轮踩过）：每一列必须**同时**出现在建表 DDL 体内与增量数组里，
否则新库有、旧库没有（或反之）。`tests/users-admin-ui/airports-readme-contract.test.ts:144-147`
的注释已经把这条写成规则，本轮照办。数组归属：`skill_usage_daily` 与 `platform_skills` 属
`SKILL_ADDITIVE_COLUMNS`（`skills/schema.ts:158`），`agent_genes` 属 `AGENT_ADDITIVE_COLUMNS`
（`agent/schema.ts:218`）。

### 7.3 语义澄清（不迁库）

- `skill_usage_daily.source` 新增取值 `'outcome'`（重算写入的结果行）。该列**没有 CHECK**
  （`skills/schema.ts:142` 是 `source TEXT NOT NULL DEFAULT 'card'`），所以这是纯语义增量，不需要重建表。
  既有取值 `card` / `fetch` / `budget` 的写入点**全部不动**。
- `escalated` 与 `continued` 只对 `source='outcome'` 行有意义；其余来源的行这两列恒为 0。
  聚合查询用 `SUM` 即可，不需要 `CASE`。

### 7.4 索引评估

| 新查询 | 依赖索引 | 若缺失的后果 |
|---|---|---|
| 归因扫注入行 | `idx_agent_runs_kind_created`（本轮新增） | 3 天全表扫 |
| 归因找摊开 | `idx_skill_fetch_events_lookup (skill_id, api_key_id, at DESC)` | 每次 EXISTS 全表扫 |
| 归因找续跑 | `idx_request_logs_api_key_id`（既有，`V-14`） | 每次 EXISTS 大表扫 |
| 已提升基因反查 | `idx_agent_genes_promoted`，**声明在 `AGENT_ADDITIVE_COLUMN_INDEXES`**（`【R-02】`：这一列是增量列，索引放进 DDL 会在旧库上中止启动） | 详情 DTO 全表扫 |
| 限频计数 | 无专门索引（`skill_id` + `kind` + 当天） | 单技能单日个位数行，可接受（`L-E-8`） |

`outcomes.test.ts` 里用 `EXPLAIN QUERY PLAN` 断言两条主查询**不含** `SCAN agent_runs` 与
`SCAN skill_fetch_events`（`AC-E-02`）。这是防止将来有人删索引的最便宜的办法。

---

## 8. UI / UX 规格

### 8.1 语言（继承，不重开）

Supabase 的**信息密度**（紧凑行高、等宽数字、无装饰图标）+ Anthropic 的**克制**（一次只给一个下一步、
不用颜色喊话）。落成三条硬规则：

1. **只用 token**：`text-text` / `text-muted` / `border-border` / `fill-brand` / `fill-muted`。
   不出现十六进制色（`SkillsStatsTab.tsx:72,82` 已如此）。
2. **数字用等宽**：`<Badge mono>` 或 `font-mono tabular-nums`，让一列数字能纵向对齐。
3. **不引图表库**：条形/火花线一律内联 SVG（`SkillsStatsTab.tsx:44-92` 的既有做法）。

### 8.2 管理台「效能」页签（`SkillsEfficacyTab`）

```
┌ 效能 ────────────────────────────────────────────────────────────────┐
│ [7 天][30 天][90 天]                        ⚠ 样本不足（< 30 次提示）│
│                                                                       │
│ ┌ 提示 412 ─────┐ ┌ 摊开 96 ──────┐ ┌ 续跑 241 ─────┐ ┌ 自足率 71% ─┐ │
│ │ 卡片进了请求   │ │ 客户端拉了全文 │ │ 未摊开且继续用 │ │ 上界估计     │ │
│ └───────────────┘ └────────────────┘ └────────────────┘ └──────────────┘ │
│                                                                       │
│ 每张技能（按提示数排序，最多 200 行）        [只看需要关注 ▢]  已截断 ⓘ│
│ ┌────────────┬──────┬──────┬──────┬──────┬───────┬──────┬──────────┐ │
│ │ 技能       │ 提示 │ 摊开 │ 续跑 │ 自足 │ 有帮助│ 误导 │ 状态     │ │
│ ├────────────┼──────┼──────┼──────┼──────┼───────┼──────┼──────────┤ │
│ │ 周报模板   │  128 │   12 │   96 │ 75%  │   4   │  0   │ ● 就绪   │ │
│ │ ...        │      │      │      │ ▁▂▅▇ │       │      │ ⚑ 待复核 │ │
│ └────────────┴──────┴──────┴──────┴──────┴───────┴──────┴──────────┘ │
│ 行点击 → 打开抽屉的「效能」页                                          │
└───────────────────────────────────────────────────────────────────────┘
```

交互细节：

- **窗口**：`7 / 30 / 90`（复用 `SkillStatsDays`）。切换不重置排序。
- **样本不足**：`totals.hints < 30` 时显示既有措辞 `skill.stats.sampleTooSmall`
  （`SkillsStatsTab.tsx:18,142` 已有 `MIN_SAMPLE`，**同一个数**，不新造）。
- **自足率**：`hints >= 30 ? Math.round(continued / hints * 100) : null`；`null` 显示 `—` 而不是 `0%`。
  标签必须写「上界估计」，tooltip 写明混杂原因（§11 R-2）。
  `【R-16】` tooltip 还要写分母的真实含义：`hints` 是**投放次数**（含窗口尚未闭合的投放），
  `continued` 只在 30 分钟窗口闭合后才落，所以刚投放的卡会短暂压低这个比率——
  与空态③「结果按 30 分钟窗口重算」是同一句话的两面。
- **「需要关注」**：`needsAttention(row)` 为真的行加 `⚑` 芯片，文案来自词典（不是硬编码中文）。
  判定（纯函数，可单测）：`flagged === true`，或
  `hints >= 30 && (escalated / hints) >= 0.6 && continued === 0`。
  后者是「送了但几乎都要摊开、且没有任何一次靠卡片走完」，这才是真的需要关注。

- **截断**：`truncated === true` 时在表头右侧显示 `ⓘ 只显示提示数最多的 200 张`，
  tooltip 引导到「平台库」页签做分页浏览。
- **键盘/无障碍**：表头是 `<button>`（可聚焦、`aria-sort`）；行是 `<tr>` 内含一个覆盖整行的按钮，
  `aria-label` 带技能名；芯片带 `sr-only` 说明（沿用 `MeModelsPanel` 的「`title` + `sr-only` 双份」做法）。

### 8.3 抽屉「效能」页（第 7 个页签）

- 顶部四个数（提示 / 摊开 / 续跑 / 自足率）+ 两天条火花线（内联 SVG，`role="img"` + `aria-label`）。
- **人工判定区**：`SkillFeedbackButtons` 四个按钮（有帮助 / 误导 / 不适用 / 已过时），
  当前会话内的选择用 `aria-pressed` 表达；失败走**页签内的告警条**而不是弹窗
  （第二轮定下的错误通道分离：保存进弹窗错误槽、行级失败进页面告警条）。
- **被标记时的销案按钮（`【R-03】`）**：抽屉顶部出现一条 `role="status"` 的说明
  （「这张技能被标记为需要复核」+ 触发原因：`outdated` 判定 / 自动打标），
  右侧一个「已复核，清除标记」按钮 → `POST .../state { reviewCleared: true }`。
  没有这个按钮，`needs_review` 就是一条单向锁：置标后永远不能置顶，
  而冲突文案却叫用户去清一个界面上不存在的标记。

- **就绪清单**：`ReadinessChecklist`，每项一行：图标 + 原因中文案 + 「去看看」链接（跳到内容/作用域页）。
  `weak` 等级时顶部一句 `role="status"` 的说明，**不阻断任何操作**。
- **管理员额外**：底部「归档这张技能」打开既有 `DeleteSkillDialog` 的归档分支，
  `note` 输入框预填当前效能摘要（`提示 128 / 摊开 12 / 续跑 96`）——**人是作者，平台只提供素材**。

### 8.4 成员视角的差别

成员看不到别人的数据：效能页签只显示自己的行；管理台页签对成员是 `AdminRequiredMask`（既有机制）。
成员能看到的唯一平台级数字是「这张技能被提示了多少次」（`servedCount`，早就在列表里）。

**`【R-04】` 成员与平台技能的关系要写清楚，不要靠读者推断。** v1 的 §8.4 只说了「看不到别人的数据」，
于是出现一个自相矛盾的设计：E2 要统计平台技能的 `helped_count` / `misleading_count`，
而成员的工作台里**一行平台技能都没有**（`skills-view.ts:50-57`：成员列表永远是 `scope='user'`，
R2-10 已经因此删掉了成员侧的 `platform` 过滤器）。本轮的处理是**打开数据通道、不打开新界面**：

- 接口层面已经允许成员评一张**可用的**平台技能（§4.2.3 第 1 步的两级解析），
  这条能力对「从分享链接点进来的成员」与将来的成员端平台浏览都成立；
- 界面层面本轮**不加**成员端的平台列表，所以平台技能的反馈实际来源仍是
  **客户端 Key、管理员、以及拿到分享链接的成员**。这一点写进 `L-E-12`，不假装它已解决。

### 8.5 空态与文案纪律

- 三个空态：① 从未有数据 → 「本轮上线后开始记录」+ 上线日；② 有数据但都为 0 → 「这段时间没有卡片进入请求」；
  ③ 有提示无结果行 → 「结果按 30 分钟窗口重算，最多延迟 10 分钟」。
- **不写任何提升承诺**。禁止出现「提升 X%」。允许写机制句子：「卡片送达后 30 分钟内，如果同一把 Key
  拉了这张技能的全文，我们把它记为摊开」。这与 README §20.4 末条一致。
- `【R-16】` 自足率的空态与 tooltip 用同一句口径：分子只统计**窗口已闭合**的投放，
  所以「刚上线 / 刚投放」那一段会显示得比最终值低——这句话必须写在页面上，
  否则第一批真实用户会以为比率算错了。

---

## 9. 测试与验收标准

### 9.1 三套闸门（缺一不可）

```bash
npm run typecheck
npm test
npx vitest run --config tests/ui/vitest.config.ts
```

热路径基准（只在需要时跑，不做门禁）：
`AGENT_BENCH=1 npx vitest run tests/unit/skills/skill-bench.test.ts`。
本轮唯一的热路径改动是 §4.1.2 的一次缓冲 `push`（内存操作），
因此**基准只打印不断言**，与前两轮同一条理由（读数的噪声带大于改动量）。

### 9.2 验收标准（每条都写明证明它的测试）

| ID | 标准 | 证明 |
|---|---|---|
| AC-E-01 | 同一 `ar-` Key 在卡片送达后 30 分钟内拉了该技能全文，该（日, 技能）`escalated + 1`，且不落 `continued` | `tests/unit/skills/outcomes.test.ts` |
| AC-E-02 | 两条归因查询的执行计划**不含** `SCAN agent_runs` / `SCAN skill_fetch_events` | 同上（`EXPLAIN QUERY PLAN`） |
| AC-E-03 | 重算幂等：连跑两次结果相同；跨「少跑一天」再跑，3 天窗口内的数字仍然完整 | 同上 |
| AC-E-04 | `rollupSkillOutcomes` 抛错时，维护拍**其余步骤照常执行**，`BeatResult.skillOutcomeRows = 0` | `tests/unit/agent/maintenance`（既有文件新增用例） |
| AC-E-05 | 不同 Key 的拉全文不会记账到别人的注入行（Key 隔离） | `outcomes.test.ts` |
| AC-E-06 | 卡片送达后同一 Key **另一次**成功调用（该请求在注入之后才开始）、且未拉全文 → `continued + 1` | 同上 |
| AC-E-07 | 一次注入里两张卡，只给被拉全文的那张记 `escalated`，另一张记 `continued` | 同上 |
| AC-E-08 | `verdict` 四值全部接受，其余值 400 `SKILL_VALIDATION` | `feedback.test.ts` + `api/feedback-routes.test.ts` |
| AC-E-09 | 客户端面对「别人的私有技能」与「不存在的 slug」返回**逐字节相同**的 404 | `api/feedback-routes.test.ts` |
| AC-E-10 | 同一 (技能, 行为者) 当日第 4 次反馈 → 409 `SKILL_LIMIT_REACHED`；换行为者不受影响 | `feedback.test.ts` |
| AC-E-11 | `outdated` 置 `needs_review = 1` 并写事件；`not_applicable` 只写事件、不动计数器 | 同上 |
| AC-E-12 | `skill.autoFlag = false`（默认）时，12 条 `misleading` 也不打标；`true` 且达阈值时打标、摘置顶、写 `flag` 事件 | 同上 |
| AC-E-13 | 被打标的技能**仍然被选择器选中**（`exclusionOf` 不读 `needs_review`）；但置顶回 409 | `feedback.test.ts` + `tests/unit/skills/select.test.ts`（新增用例） |
| AC-E-14 | 就绪清单的每一项与渲染器一致：`fits=false` ⟺ 完整卡单位 > `bodyMaxUnits`；`steps=false` ⟺ 卡片只有一条散文步；**两条断言都走 shared 模块导出的同一批常量**；且 `render.ts` 改 import 后，同一批输入的 `full`/`compact` **逐字节不变** | `readiness.test.ts`（交叉断言）+ `tests/unit/skills/render.test.ts`（字节回归） |
| AC-E-15 | `compact` 检查使用 `SKILL_LIMITS.compactCardUnits`，超限即 `ok=false`（技术债 `L-R2-7` 结清） | 同上 |
| AC-E-16 | 发布时 `skill_events.detail` 含就绪等级；发布**不被**阻断（weak 也能发布） | `tests/unit/skills/history.test.ts`（新增用例） |
| AC-E-17 | 提升：非 skill 型基因 400；未接受 409；二次调用 200 且同一 id；指纹冲突 409 且带 `existingId` | `promote.test.ts` |
| AC-E-18 | 基因正文含 `<aragon_skills>` 或像密钥的串时，提升被 `SKILL_TAG_REJECTED` / `SKILL_SECRET_DETECTED` 拒绝 | 同上 |
| AC-E-19 | `skill.enabled=false` 或 `autoFlag=false` 时，请求体 / 响应头 / 日志行与升级前**逐字节相同** | `tests/unit/skills/envelope-skill.test.ts`（既有不变量回归） |
| AC-E-20 | `statsOf` 的 `bySkill` 在超过 200 张时回 `truncated = true`，且行数恰为 200 | `metrics.test.ts` |
| AC-E-21 | 效能页签在空数据下渲染三个空态之一，不渲染 `NaN%` / `0%` 冒充真实比率 | `tests/ui/skills/efficacy-wire.test.tsx` |
| AC-E-22 | 路由总数断言在十处全部同步为 206（§10） | 三套闸门全绿即证明 |
| AC-E-23 | **`【R-01】` 注入请求自身不算续跑**：一张卡注入、这次请求 200 成功、之后再无任何调用与拉全文 → `continued = 0`、`escalated = 0`（不落行）；同一 Key 在窗口内再发一次成功请求 → 恰为 `continued = 1` | `outcomes.test.ts`（正反两个用例必须同时存在，只有正向就会重新引入 R-01） |
| AC-E-24 | **`【R-03】` 标记有出口**：`outdated` 后置顶回 409 `SKILL_CONFLICT` → `POST .../state { reviewCleared: true }` 回 200 且写 `review:cleared` 事件 → 置顶回 200；另一条路径：不清标而是**保存正文**，标记同样清掉 | `feedback.test.ts` + `api/feedback-routes.test.ts` |
| AC-E-25 | **`【R-02】` 旧库升级不炸**：一个没有 `agent_genes.promoted_skill_id` 的库执行 `applyAdditiveColumnMigrations` 后，列与 `idx_agent_genes_promoted` 都在，且过程不抛异常 | `tests/unit/db.test.ts`（新增用例） |

### 9.3 我特意**不**写的验收

- 不写「技能有用率提升」。本轮没有对照组，写出来就是编造。
- 不写「摊开率应当低于 X%」。合理区间取决于技能类型，仓库内没有任何数据支持一个阈值。

---

## 10. 既有断言同步表（漏一处就是全红）

| # | 文件:行 | 现状 | 改成 |
|---|---|---|---|
| 1 | `tests/unit/toolchain.test.ts:169` | describe 文案「202 routes」 | 206 |
| 2 | `tests/unit/toolchain.test.ts:196-199` | 注释「which is the 202 asserted below」 | 206，并补一段说明本轮 4 个反馈/提升路由 |
| 3 | `tests/unit/toolchain.test.ts` 的 `EXPECTED_ROUTES`（`:201` 起，按字母序） | 无本轮路由 | 插入 `admin/skills/[id]/feedback/route.ts`、`me/skills/[id]/feedback/route.ts`、`me/skills/from-gene/route.ts`、`v1/skills/[slug]/feedback/route.ts` |
| 4 | `tests/unit/toolchain.test.ts:419` / `:423` | 测试名「the 202 documented…」/ `toHaveLength(202)` | 206 / `toHaveLength(206)` |
| 5 | `tests/unit/airport-api/inventory.test.ts:22` | `EXPECTED_TOTAL = 202` | 206 |
| 6 | `tests/unit/airport-api/inventory.test.ts:56` | 测试名「counts 202 route handlers」 | 206 |
| 7 | `tests/unit/airport-api/inventory.test.ts:85` | `toContain('expect(routes).toHaveLength(202);')` | 206 |
| 8 | `tests/unit/airport-api/inventory.test.ts:93` | `me/` 计数 50 + 注释（`:89-93` 是该用例整体） | 52（新增两个 me 路由） |
| 9 | `tests/unit/media/api/admin-route-inventory.test.ts:23-24` | `BASELINE_ROUTES = 160` / `TOTAL_ROUTES = 202` | 保持 160 / 206，并在文件头注释补一句 |
| 10 | `tests/users-admin-ui/airports-readme-contract.test.ts:128-133` | `toHaveLength(202)` + 注释 | 206 + 注释 |
| 11 | `.claude-index/index.md:33` | 「57 张表…+ 7 张平台技能库表」 | 「58 张表…+ 8 张平台技能库表（含 `skill_fetch_events`）」 |
| 12 | `.claude-index/index.md:86` | `platform_skills` 列说明 | 补 `helped_count` / `misleading_count` / `needs_review` |
| 13 | `.claude-index/index.md:139-148` 附近（技能库章节） | 七张表 | 八张表；新增 4 条路由进路由表 |
| 14 | `.claude-index/index.md:338` | 「新增的 28 个路由处理器（174 → 202）」 | 保留历史，追加本轮 4 条与「→ 206」 |
| 15 | `.claude-index/index.md:565` | 「### src/app/api/（202 个路由处理器）」 | 206（`readme-contract.test.ts:662-669` 会正则取这个数） |
| 16 | `.claude-index/index.md` 的 `src/lib/agent/skills/` 文件表 | 无 `outcomes/feedback/readiness/visibility` | 新增四行 |
| 17 | `.claude-index/config.md` 的 `api/` 分行 | `skills.ts` 523 / `skills-shapes.ts` 689 / 最大 689 | 填入实现后的真实行数，并更新「最大单文件」单元格（`readme-contract.test.ts:857-880` 复算） |
| 18 | `README.md` §20.7 | 上限表 | 加「反馈：每人每技能每日 3 次」 |
| 19 | `README.md` §20.8 | 「七张新表…50 → 57」「路由处理器 174 → 202」 | 「八张…50 → 58」「…→ 206」 |
| 20 | `tests/ui/i18n-dictionary.test.ts` | 无数字断言 | 无需改，但 en/zh-CN 必须同时加键 |
| 21 | `tests/unit/api-docs/catalog.test.ts:131-137` | 「shared 无服务端依赖」只走 `src/shared/api-docs` | 目录列表加 `src/shared/skills`（`【R-14】`） |
| 22 | `tests/unit/db.test.ts` | 无「增量列 + 依赖它的索引」的旧库用例 | 加一个：老库跑迁移后列与 `idx_agent_genes_promoted` 都在（`【R-02】` / `AC-E-25`） |

**不受影响、已核对**：`NAV_ITEMS` 的四处长度断言（仍 19，§3.2-6）；
`readme-contract.test.ts:638-651` 的表数（由 `SCHEMA_DDL` 反算，只需 `index.md` 文本跟上）。

---

## 11. 风险与缓解

| # | 风险 | 影响 | 缓解 |
|---|---|---|---|
| R-1 | 归因 SQL 的代价随注入量线性增长，10 分钟一拍扫 3 天 | 数据库写锁竞争（维护拍是一个大事务） | 三条覆盖索引 + `EXPLAIN QUERY PLAN` 断言（`AC-E-02`）；只为「有技能的注入」展开 JSON（`json_each` 在无 `skills` 键时返回 0 行）；必要时把窗口降到 2 天与能力面一致 |
| R-2 | `continued` 被混杂：同一 Key 的任何成功调用都算「续跑」，与技能无关 | 比率被系统性高估 | ①字段名与文案全部叫「续跑」而不是「成功」；②页面标注「上界估计」；③与人工资讯并列而不是替代；④不提供任何自动决策依据它（自动打标只看 `misleading_count`）；⑤**（`【R-01】`）先把「注入请求自己」排除掉**——不排除的话这里讨论的不是「高估」而是「恒等于 100%」，`AC-E-23` 钉住 |
| R-3 | `escalated` 也可能只是「客户端习惯性拉全文」 | 摊开率被高估 | 同上（上界/下界都写清楚）；`etag_hit` 列已保留，将来可剔除 304 |
| R-4 | 反馈可被刷（多把 Key、多个账号） | 打标误伤 | 默认 `autoFlag = false`；阈值 5 + 2 倍；打标**不**影响服务、只影响置顶；所有打标写 `flag` 事件带计数快照，可事后撤销 |
| R-5 | 新增第 58 张表进入「表数必须与 index 一致」的自动化契约 | 一漏就是全红 | §10 第 11-13 行；提交前跑三套闸门 |
| R-6 | 把一条新的重算步骤塞进维护拍，抛错会带走其余步骤（`V-13`） | 保留期清理停摆 | `rollupSkillOutcomes` 内部 try/catch 返回 0；顺手给既有 `rollupAdoption` 加同样包裹；`AC-E-04` 钉住 |
| R-7 | 就绪清单与卡片渲染漂移（两边各写一套规则） | 清单撒谎，比没有清单更糟 | 规则只在 `src/shared/skills/readiness.ts` 一份；服务端壳无规则；`AC-E-14` 是交叉断言而不是单元断言 |
| R-8 | 控制台 api 目录 import 了新的 shared 模块 → `readme-contract` 的边列表断言变红 | 闸门红 | 清单算在**组件层**（`@/shared/skills/readiness` 由 `skills/ReadinessChecklist.tsx` 直接 import），api 目录不碰；若必须碰，则同步扩白名单（`readme-contract.test.ts:764-767` 的 `CLIENT_MODULES` 与 `:790` 的 `shared` 数组） |
| R-9 | `statsOf.bySkill` 200 行上限掩盖长尾 | 管理员看不到第 201 张 | `truncated` 显式回传、页面显式提示、并提供「平台库」页签的完整列表作为出口 |
| R-10 | 提升功能把「模型写的东西」送进全站共享库 | 提示注入 / 密钥外泄 | 强制走 `validateSkillInput`（信封标签筛查 + 密钥筛查）；只能提升**自己**的、**已接受**的、`type='skill'` 的基因；`AC-E-18` 钉住 |
| R-11 | **（`【R-02】`）增量列 + 依赖它的索引写错位置 → 旧库启动即死**，而新库（`CREATE TABLE` 与索引在同一串里）永远复现不出来，本地全绿、线上炸机 | 升级事故 | 索引声明进 `AGENT_ADDITIVE_COLUMN_INDEXES`；`AC-E-25` 用一个「没有该列的老库」做迁移用例（这是唯一能复现它的环境） |
| R-12 | **（`【R-03】`）新增的状态位没有出口**：置 1 容易，清 0 没人写，于是它变成一条单向锁（不能置顶）且文案指向一个不存在的动作 | 用户被锁住 + 文案撒谎 | 两条出口（内容更新自动清、`reviewCleared` 人工销案）+ 抽屉里的销案按钮；`AC-E-24` 钉住 |

---

## 12. 灰度、回滚与运维可见性

### 12.1 灰度

1. 合并后 `skill.autoFlag` 仍为 `false`，`skill.enabled` 不变 → 线上行为与升级前逐字节相同，
   唯一新增的写是 `skill_fetch_events`（3 天 TTL）与 `agent_runs` 的一条索引。
   `【R-02】` 的索引是**迁移期唯一有断电风险的动作**（`CREATE INDEX` 在旧库上执行），
   所以灰度第一步是「启动一次并看日志」，而不是「先开功能」。
2. 打开 `skill.enabled`（若尚未开）后，投放侧数字立刻开始积累；**结果行要等第一次维护拍**
   （≤10 分钟），这是页面上必须写清的一句话（§8.5 空态③）。
3. `rollupSkillOutcomes` 第一次跑时历史 `skill_fetch_events` 为空，所以过去的 `hints` 全部没有结果行。
   页面对「窗口内没有结果行」与「窗口内有结果行但都为 0」显示**不同**的空态，避免管理员误读为「全都自足」。

### 12.2 回滚（三步，任一即可）

1. 关 `skill.autoFlag` / `skill.enabled`：投放立刻停，数据全部留着。
2. `git revert`：一张新表 + 六个增量列，旧代码不读它们，**无需删表**。
3. 只停归因：从 `runMaintenanceBeat` 注释掉一行（其余聚合照常）。

已写入的 `escalated` / `continued` 与反馈事件在回滚后不会复活，也不会被删除。

### 12.3 运维可见性

- 维护拍结果新增 `skillOutcomeRows`，与既有 `adoptionRows` 并列，出现在维护日志里。
- 排障对照（写进 README §20.12）：

| 现象 | 先看什么 |
|---|---|
| 效能页三个数都是 0 但统计页有提示 | 归因只在维护拍里跑：确认 `AGENT_JOBS` 打开（`maintenance.ts:117-123`，租用主机不跑拍子） |
| 摊开数远大于预期 | 某些客户端在每次请求后都拉全文；看 `etag_hit`（304 占比） |
| 自足率 100% | 同一把 Key 有别的请求在跑；`continued` 是上界，不是结论 |
| 打了标但技能仍在用 | 设计如此：打标只影响置顶与提示，不影响服务；要解除就在抽屉里点「已复核，清除标记」 |
| 置顶回 409 说「clear the review flag」 | 这张技能被 `outdated` 或自动打标置了标；两个出口见 §4.2.3 末尾（改内容 / `reviewCleared`） |
| 提升报 409 | `details.existingId` 指向已有技能；或用「打开它」 |
| 升级后进程起不来，日志 `no such column` | 索引被写进了 `SCHEMA_DDL` 而不是 `AGENT_ADDITIVE_COLUMN_INDEXES`（`【R-02】` / `R-11`） |

---

## 13. 实施顺序与完成边界

顺序（每步都可独立验证，前一步不绿不进下一步）：

1. **DDL 与常量**：三张表/列的 DDL + 增量数组 + `AGENT_ADDITIVE_COLUMN_INDEXES` 的一条索引
   （`【R-02】`）+ `SKILL_LIMITS` 六个常量 + `config.skill.autoFlag`。
   验证：`npm run typecheck` + `tests/unit/db.test.ts`（含 `AC-E-25` 的旧库用例）
   + `readme-contract` 的表数用例（此时故意先不更新 index，
   确认它**会**红，再更新，确认变绿——这条负向验证防止「断言其实没在跑」）。
2. **`visibility.ts` 抽取**（`【R-07】`）：L2 路由改用共享模块，行为不变。
   验证：既有 `tests/unit/skills/api/*` 全绿（这一步应当是零行为变化，全绿才算抽对了）。
3. **`outcomes.ts` + 记账 + 维护拍接线**。验证：`outcomes.test.ts` 全绿（含 `AC-E-23` 的反向用例）+ `AC-E-04`。
4. **`statsOf` 扩展 + DTO**。验证：`metrics.test.ts`（含 `AC-E-20` 与 200/201 边界）。
5. **`feedback.ts` + 三个路由 + 标记出口 + DTO 字段**。验证：`feedback.test.ts` + `api/feedback-routes.test.ts`
   （含 `AC-E-24` 与成员评平台技能的用例）。
6. **`shared/skills/readiness.ts`（含三条判定原语）+ `render.ts` 改 import + 服务端壳 + 发布留证**。
   验证：`readiness.test.ts`（含 `AC-E-14` 交叉断言）+ 既有信封/卡片字节回归用例 + `AC-E-16`。
7. **`promoteGeneToSkill` + 路由 + 基因列**。验证：`promote.test.ts`。
8. **控制台**（一个新页签、一个抽屉页、两个小组件、六个改动组件、i18n 两组键）。验证：两个 UI 测试文件。
9. **既有断言同步（§10 的 22 行）+ 文档三件套**（README / index.md / config.md）。验证：三套闸门全绿 + `AC-E-22`。

完成边界（Definition of Done）：

1. `npm run typecheck` 退出 0；
2. `npm test` 全绿（新增 6 个测试文件全部在内）；
3. `npx vitest run --config tests/ui/vitest.config.ts` 全绿；
4. `skill.enabled=false` 时信封/响应头/日志行不变（`AC-E-19` 由既有不变量测试守住），
   `render.ts` 改 import 后**卡片字节逐字不变**（`AC-E-14` 的另一半：同一批输入渲染出的 `full`/`compact` 与改动前相同）；
5. §10 的 22 行逐行勾选完毕（实现者必须在 PR 描述里贴出这份表）；
6. README §20.12 存在且含排障表与已知限制；
7. 提交只 `git add` 本轮路径；`deploy/`、`docs/plans/agent-skill-onboarding/verify/**`、landing 与 `.next/` 仍未跟踪。

**本节点只产出设计文档**：未改任何源码、未执行 `git commit`。

---

## 14. 已知限制与未验证项（如实登记）

**L-E-1 `escalated` / `continued` 都不是因果量。** 它们是「同一把 Key 在时间窗内发生了什么」的**上界**读法，
与本仓库能力面 `followed` 的既有声明同义（`adoption.ts:5-12`）。本轮的自动化决策**只**依据人工判定
（`misleading_count`），不依据这两个数。

**L-E-2 一次注入多张卡时归因不分离。** 若两张卡同时进场、客户端只拉了其中一张的全文，
另一张会被记为 `continued`——即使它其实毫无作用。时间窗只能做「有没有”，做不了「是谁」。
（`【R-01】` 修掉的只是「注入请求自己」，多卡之间仍然不分离，这一点不变。）

**L-E-3 归因只在维护拍存在时前进。** 租用/待命主机（`AGENT_JOBS=off`）不跑拍子，
所以多实例部署下只有主实例在算；这与既有 `rollupAdoption`、所有保留期清理的行为一致，
不是本轮引入的问题，但会让「效能页数字不动」看起来像 bug。

**L-E-4 新表存了 `api_key_id`，最短留存 3 天。** 与 `agent_runs` / `request_logs` 同一类事实
（都存 key id、都不存内容），但这是**新的一处**。没有 user_id、没有会话键、没有正文；
3 天后由维护拍删除。安全评审若认为 key id 本身敏感，缓解方案是把 `api_key_id` 换成
`sha256(key_id + 进程级盐)`，代价是跨重启归因断裂——这需要产品决定，本轮不做。

**L-E-5 反馈分布完全未经验证。** 真实成员会不会打分、会不会只打负面、一个团队会不会把所有技能都打成误导，
本仓库内没有任何数据。因此 `autoFlag` 默认关，且打标不影响服务。
（`【R-04】` 补一句更硬的事实：平台技能的反馈在本轮的**界面**里只有管理员点得到，
所以「分布」这个问题在成员端平台浏览上线之前根本没有样本——见 `L-E-12`。）

**L-E-6 提升是一次性快照。** 之后改基因不影响技能，改技能不影响基因；删基因不删技能；
删技能不会清 `agent_genes.promoted_skill_id`（下次提升会把它当作「目标已消失」并重新创建）。
这是刻意的：技能是共享内容，不能被一个人的基因生命周期牵着走。

**L-E-7 `source` 没有 `'agent'`。** 提升出来的行记 `source='manual'`（C-2）。后果：控制台的「来源」过滤器
无法单独筛出「来自学习」；界面用徽标补偿。真要加第七种来源，需要重建 `platform_skills`
（改 CHECK），那是一次有数据搬迁风险的迁移，必须单独一轮做。

**L-E-8 反馈限频用未索引的 JSON 表达式扫描。** 见 §4.2.2 的代价说明。当前量级没问题，
量级变了要物化行为者列，不能删限频。

**L-E-9 `compactCardUnits` 从今天起真的生效了，但它只作用于「清单判定」，不作用于预算。**
`budget.ts:218-222` 仍然只看子池余量。也就是说：清单会说「这张紧凑卡太大」，
而预算仍可能在子池够宽时把它放进去。要不要让预算也遵守它，是**另一个**决定（会改变投放行为），
本轮不动，`L-R2-7` 只结清了一半——另一半登记在此。

**L-E-10 未验证清单**（本仓库内无法替代）：
① 真实客户端在收到卡片后是否会去拉全文（这决定 `escalated` 是否有信号，同时回答 `L-SK-7`①）；
② 30 分钟窗口是否合适（能力面用的也是 30 分钟，但「读技能」与「调能力」的间隔分布可能不同）；
③ 「需要关注」的 60% 摊开阈值是否合理（无数据，按「送了但几乎都要摊开」的语言推的）；
④ 200 行的效能表上限是否够真实平台库（平台上限 300 条，可能第 201 条才是问题技能）；
⑤ 真实成员对四值判定词的理解是否一致（`not_applicable` 与 `misleading` 容易混）。

**L-E-11 状态变更与反馈不是同一事务。** 有人正在归档一张技能时，另一把 Key 可能刚给它打了分；
结果是「已归档的技能带着一条新反馈」。不影响正确性（事件都在），但会让审计时间线出现
「归档之后还有反馈」的排序错觉。用 `skill_events.at` 排序可还原真实顺序。

**L-E-12（`【R-04】`）成员在控制台里看不到平台技能，所以平台侧的反馈来源比设计初衷窄。**
`ownerClause` 对非空 owner 只返回 `scope='user'` 的行（`repository.ts:40-43`），成员工作台的列表与抽屉
因此全是自己的行（`skills-view.ts:50-57`，R2-10 已删掉成员侧的 `platform` 过滤器）。
本轮把**接口**打开（成员可评一张可用的平台技能，§4.2.3 第 1 步），但**不加**成员端的平台浏览界面。
后果要如实说：平台技能的 `helped_count` / `misleading_count` 实际来源是
**客户端 Key、管理员、以及从分享链接进来的成员**；「成员给平台技能打分」这条最理想的信号源
要到「成员端只读平台库」那一轮才真正可用。这直接影响 `autoFlag` 阈值 5 的可达性，
所以默认关它是必要的，不是保守。

---

## 15. 与上一轮的关系（避免重复劳动）

| 上一轮已经做了 | 本轮**不**重做 |
|---|---|
| 行内编辑、管理侧 state 的 `{enabled}/{pinned}`、发布不产生版本、活/存档配额、`unmet`→`dropped`、分页、导入幂等、`skill_events` 180 天清理 | 全部保持不动；本轮只在 `statsOf` 里**追加**字段，不改变既有字段语义；state 路由只**多一个动词**（`reviewCleared`，`【R-03】`），既有三个键的语义一字不改 |
| 置顶幂等、归档预算、恢复查活配额 | 不动；本轮只**新增**一条「被打标不能置顶」的校验，以及它的出口 |
| 错误通道分离（页面告警条 / 弹窗错误槽 / 字段级点亮） | 沿用；打分失败走页签内告警条 |
| 试算页用与真实请求同一个 `explainSkills` | 不动；就绪清单是**另一个**问题（「这张卡有没有内容」vs「这次请求会不会选中它」），两者并列而不合并 |
| L2 路由里那份「duplicated on purpose」的可见性判定 | **本轮不得不动**（`【R-07】`）：它要被抽出成 `skills/visibility.ts`，因为反馈路由需要同一条规则，而「再抄一份」会让三份实现漂移。行为与字节输出不变，只是引用位置变了 |

一句话收尾：上一轮让每个按钮真的能用，这一轮让每个数字真的能读。

---

## 评审结论（Review Verdict）

**结论：有条件通过（approved with conditions）。**

通过的部分：问题选得对（投递后归因确实是这套产品最大的空白），范围克制（1 张表、6 个增量列、
4 个路由、0 新依赖、默认全关），方法论诚实（上界估计、不做因果、自动化决策不依赖新指标），
以及 §2 那三条「核对后改设计」的记录方式值得保留——它让审阅者能复核而不是只能相信。

条件（全部已在 v2 正文落地，实现时按 §13 的顺序逐步验收）：

1. **`continued` 必须先排除注入请求自身**（`【R-01】` / `AC-E-23` 的正反两个用例）。
   这条不修，本轮的对外数字恒等于「请求成功率」，功能等于没做。
2. **`idx_agent_genes_promoted` 进 `AGENT_ADDITIVE_COLUMN_INDEXES`**（`【R-02】` / `AC-E-25`），
   并用一个「没有该列的老库」做迁移用例——新库永远复现不出这个失败。
3. **`needs_review` 必须有出口**：内容更新自动清 + 两个 state 路由的 `reviewCleared` + 抽屉里的按钮
   （`【R-03】` / `AC-E-24`）。一个只能置 1 的状态位就是一条单向锁。
4. **成员面要能评平台技能**（接口层，`【R-04】`），并把「控制台里还没有成员端平台浏览」
   如实写进 `L-E-12`；不要用「成员会给平台技能打分」当作 `autoFlag` 可达性的前提。
5. **「与渲染器同源」要用机制保证**（`【R-05】`）：三条判定原语只在 shared 模块存在一份，
   `render.ts` import 它们；`AC-E-14` 断言同一批常量，且卡片字节在改动前后逐字相同。
6. **五处 P1 接缝补全**：`DtoContext` 带两个单位上限（`【R-06】`）、可见性抽成 `visibility.ts`
   （`【R-07】`）、维护拍里 rollup 必须早于两个 prune（`【R-08】`）。
7. **P2 的九条就地修正不许回退**：行号（R-09）、`invalidateForSkill` 的真实理由（R-10）、
   `flagged` 命名（R-11）、`outdated` 与基因的语义差异（R-12）、`LIMIT 201`（R-13）、
   shared 依赖用例扩目录（R-14）、限频的并发前提（R-15）、自足率分母口径（R-16）、
   提升 400 与基因面 404 的差异说明（R-17）。

**发布闸门**：`npm run typecheck` 退出 0；`npm test` 全绿；`npx vitest run --config tests/ui/vitest.config.ts` 全绿；
§10 的 22 行断言逐行勾选；`skill.enabled=false` 时请求体/响应头/日志行与升级前逐字节相同（`AC-E-19`）。

**本轮不做、且评审同意不做**：因果推断、嵌入向量、自动归档、`source='agent'`、
预算侧真正遵守 `compactCardUnits`（`L-E-9` 的另一半）、成员端平台库浏览（`L-E-12`）。
这六项各自都需要独立一轮，混进来会让这一轮从「可验收」变成「说不清」。

---

## 实施过程发现的方案缺陷

实施逐条兑现了 §5 的文件计划。下面每一条都是**落地时才暴露**的问题：正文哪里写不出可编译、
可观测或可测量的东西，我改了什么，以及为什么改法不改变本轮的对外承诺。

| # | 正文的说法 | 落地时的事实 | 处理 |
|---|---|---|---|
| **IF-E-1** | §6.2 的 DTO 表把 `readiness` 写成 `{level, checks:{id, ok}[]}` | 少了 §4.3.1 要求的 `detail`，而抽屉与列表的 tooltip 正是靠它说明「为什么不合格」（`1432 / 1400`、`heading, 3`） | 线上形状加一个字段：`{id, ok, detail}`。只增不改，旧客户端忽略它即可 |
| **IF-E-2** | §5.1 把 `clearSkillReviewFlag` / `promoteGeneToSkill` 都放在 `service.ts` | `service.ts` 已经 973 行，再加这两个函数会越过项目硬上限 `MAX_FILE_LINES = 1000`（`CLAUDE.md` §二，`readme-contract.test.ts` 复算） | 新建 `src/lib/agent/skills/lifecycle.ts` 承载这两个函数与两个 `clear*SkillFlag` 薄包装（4 个新领域文件变 6 个）。它经 `getMemberSkill` / `getAdminSkill` 复用 `service.ts` 的 DTO 组装，方向单向、无环（`tests/ui/pages.test.ts` 的无环断言通过） |
| **IF-E-3** | §4.1.4 / `AC-E-04` 要用「造一条 3 天边界内的痕迹 → 跑一拍 → 痕迹被删**且**计数已落库」来断言 rollup 早于两个 prune | 这三个常量下这不可能同时成立：rollup 只扫「今天往前 2 个 UTC 日」的注入，而痕迹的 TTL 是 3 天；一条痕迹不可能既在扫描窗口内、又老于 TTL | 顺序改用**可观测的另一面**钉住：`tests/unit/skills/retention.test.ts` 直接断言 `maintenance.ts` 里 `skillOutcomeRows:` 的位置早于 `skillUsagePruned:` 与 `skillFetchTracesPruned:`（属性顺序即执行顺序）；`tests/unit/skills/maintenance-outcomes.test.ts` 用 `vi.mock` 让 rollup 抛错，断言后面的 prune 照常跑。这是「同一件事、更便宜的证明」 |
| **IF-E-4** | §4.5.2-2 说 `gene.type !== 'skill'` 时 400，因为「`kind:skill` 的正文没有步骤骨架」 | 实际是 **skill 型**基因才被强制带 `Steps:` / `Done when:`（`gene/validate.ts` 的 `SKILL_HEADINGS`），knowledge 型没有；正文那句括号把两者写反了 | 只改文档措辞；实现按「只有 skill 型可以提升」不变（AC-E-17 的用例覆盖非 skill 型） |
| **IF-E-5** | §4.2.6 说「`settings` 路由的补丁白名单加一个键」 | `/api/admin/skills/settings` 的 PUT **没有白名单**：它把整包 patch 交给 `mergeAgentConfig` → `clampAgentConfig`，未知键被丢弃、越界值被夹紧。`autoFlag` 只要进了 `SkillConfig` 与 `clampSkill` 就自动生效 | 只改 `config.ts`（接口 + 默认值 + `clampSkill`），没动路由。默认 `false`，升级行为逐字节不变 |
| **IF-E-6** | §4.3.2-3 要求「编辑器实时清单」 | 「与渲染器同源」意味着清单的 `fits` / `compact` 两项吃的是 `renderSkillCards` 的**单位数**，而成员端没有配置文件读取接口，编辑器拿不到 `bodyMaxUnits` / `compactCardUnits` | 本轮**不交付**编辑器内的实时清单（登记为缺口，不假装做了）：清单出现在列表行徽标、抽屉「效能」页与详情 DTO 上。补齐需要一条成员可读的能力/预算接口，那是独立一轮 |
| **IF-E-7** | §4.4 说纯逻辑全部进 `skills-efficacy.ts` | 自足率的分母与「需要关注」的阈值都依赖 `MIN_SAMPLE`；客户端既有的 `MIN_SAMPLE` 常量在 `SkillsStatsTab.tsx`（页面文件）里 | 在 `skills-efficacy.ts` 里另立一份同名常量并注明「与统计页同一个数，故意各写一份：一个是图表刻度，一个是判定门槛」。`AC-E-21` 的用例钉住「样本不足回 null」的行为本身 |
| **IF-E-8** | §10 第 9 行说 `admin-route-inventory`「保持 160 / 206 并补一句注释」 | 那个用例的不变式是 `TOTAL - BASELINE - DOC_ROUTES.length === MEDIA_ROUTES.length`（34）。加到 206 后差 4，只改注释会让断言失败 | 新增常量 `POST_MEDIA_ROUTES = 4` 并把媒体增量写成 `TOTAL - BASELINE - DOC - POST_MEDIA`，语义更准：它真正断言的是「媒体面自己加了 34 条」 |
| **IF-E-9** | §10 说「既有 B 处断言同步」，但没列 API 文档目录 | `/api/v1/skills/{slug}/feedback` 是新的**客户端操作**，`tests/unit/api-docs/catalog.test.ts` 要求每个真实客户端操作在目录里恰好登记一次，`snippets.ts` 的 `PATHS` 白名单也会拒绝未登记路径 | 在 `llm-operations.ts` 登记 `skill-feedback`（规范操作 20 → 21）并挂进 `skills` 章节；`snippets.ts` 的 `PATHS` 加一条；新增 `docs.skills.feedback` 与两个 `docs.field.*` 双语词条；`DOCS_VERSION` 1.9.0 → 1.10.0，两处钉子同步 |
| **IF-E-10** | §5.1 说 `repository.ts` 的「列表 SELECT 增列 helped_count / misleading_count / needs_review」 | `listSkills` 用的是 `SELECT *` 加 `toSkill` 映射，列是「自动到齐」的；真正要改的是 `rows.ts` 的 `SkillRow` 与 `toSkill` | 不改 SQL，只扩类型与映射（并给读取加 `?? 0` 兜底：旧库迁移前的行也能读）。`SkillRow` 里多出的字段不会被任何 `SELECT *` 遗漏 |
| **IF-E-11** | 风险 R-7 说「清单算在组件层，api 目录不碰 shared」 | 真实落点比这更宽：`shared/skills/readiness.ts` 同时被**服务端**（`dto.ts` / `readiness.ts` 壳 / `render.ts`）与**组件**（`ReadinessChecklist` 经 DTO 拿到结果）使用，`src/components/console/api/**` 一行都没 import 它 | 维持 R-7 的结论不变（`readme-contract` 的边列表断言仍然通过），但把「shared 只给组件用」的说法改成「shared 是两端的唯一实现」——这也是 R-05 想要的 |

### 评审（第三轮 review）补记的缺陷

设计文档与实现之间还剩三处「照文档写会骗人」的地方，是**这一轮评审时**发现的：两处在实现里直接就错了，
一处在文档里写了一个不存在的界面动作。逐条记录，改法同样已落在代码里。

| # | 文档/实现原来的说法 | 实测的事实 | 处理 |
|---|---|---|---|
| **IF-E-12** | §4.3.1 / `AC-E-14` 说「steps 的散文回退」与渲染器同源，抽到 shared 模块即可 | **抽出来时悄悄改了行为**：旧 `render.ts` 的散文回退是 `singleLine(paragraph)`（保留行首 `##`），而 shared 版用了 `plainPhraseOf(paragraph)`（把 `##` 洗掉）。于是正文只有 `## Steps` 空段时，紧凑卡从 `steps: 1) ## Steps` 变成 `steps: 1) Steps`——**正是 R-7 担心的漂移，而且发生在「消除漂移」的那次改动里** | shared 模块的散文回退改回逐字保留（自带一个私有 `collapseWhitespace`，不 import `@/lib`），并在注释里写明「这里不许清理」。`tests/unit/skills/render.test.ts` 的 `freezes the exact bytes of the cards it renders` 用 8 组**整串**断言钉住，不再只断言形状（`startsWith` + `toMatch` 那种写法对这个 bug 完全无效——它当时是绿的） |
| **IF-E-13** | §8.3 的抽屉「效能」页写「顶部四个数（提示 / 摊开 / 续跑 / 自足率）+ 两天条火花线」 | 抽屉手上只有**这张技能自己的生命周期计数**（`servedCount` / `fetchedCount` / `helped` / `misleading`），窗口的 `escalated` / `continued` 只在 `statsOf` 里、按窗口聚合，而且那条读侧**没有「单张技能 × 每天」的序列**。要画火花线得再加一个 DTO 字段与一条聚合查询 | 抽屉如实展示它真有的四个数（送达 / 客户端拉取 / 有帮助 / 误导），窗口的四个数与按技能排序的表留在管理台「效能」页签；**不做火花线**——补一条只有两个点的线是装饰，不是信息。登记为缺口，不假装做了 |
| **IF-E-14** | §8.3 说管理员归档时「打开既有 `DeleteSkillDialog` 的归档分支，`note` 预填效能摘要」 | `DeleteSkillDialog` 是**删除**对话框（要求手打 slug，且不可撤销），没有 note 输入框；`note` 参数在领域层早就通了（`setMember/AdminSkillState(..., note)`），缺的只是界面 | 新增 `ArchiveSkillDialog`：可编辑的 note 输入框，预填这张技能自己的四个数（`送达 128 · 客户端拉取 12 · 有帮助 4 · 误导 1`），确认后走既有 `state` 路由的 `{state:'archived', note}`。**人是作者，平台只提供素材**；成员面同样有理由可写，因为领域层两条路径都接受 note |

### 评审补测：五处「原来断言不到行为」的用例

评审逐条对照 §9.2 时发现五条验收标准的证明是**弱代理**（守着句子而不是守着行为），全部换成真断言，
其中 IF-E-12 就是这次换测才暴露的：

| AC | 原来的证明 | 现在 |
|---|---|---|
| `AC-E-10` | 只断言服务层抛出的句子 `/at most 3 verdicts/` | 服务层断言 `SkillError.code === 'SKILL_LIMIT_REACHED'` 且 `status === 409` 且 `details.limit`；`api/feedback-routes.test.ts` 再补一条**路由级**：连发三次 200，第四次 409 + 同一个 code |
| `AC-E-11` | `not_applicable` 只断言计数器没动 | 再断言它**真的写了一行 `kind='feedback'` 事件**（`status='not_applicable'`，`detail` 含该词）——否则「检索问题也要留证据」这句话没人守 |
| `AC-E-13` | 只有「被打标的不能置顶」，加一句注释说「服务不受影响」 | `tests/unit/skills/select.test.ts` 的 `still selects a flagged skill`：把 `needs_review` 置 1 后调 `selectSkillCandidates`，断言这张卡**仍在返回里**。注释不算证明 |
| `AC-E-14` | `startsWith` + `toMatch(/steps: 1\) /)` 之类的形状断言 | 整串冻结（见 IF-E-12） |
| `AC-E-17` | `existingId` 的断言写在 `try { … } catch { expect(...) }` 里——**不抛错就整块跳过** | 改成 `expect(conflict).toBeInstanceOf(SkillError)` + `code` + `details.existingId`，并在 `api/feedback-routes.test.ts` 补 from-gene 的 400（未知基因）/ 409（未接受）两个路由级用例 |

**对 `AC-E-04` 的影响已在 IF-E-3 说明；其余验收标准都按 §9.2 原样交付**，包括 `AC-E-23` 的正反两个用例
（`tests/unit/skills/outcomes.test.ts` 的 `describe('the injecting request never counts itself as continued')`）
与 `AC-E-25` 的旧库用例（`tests/unit/db.test.ts`）。

**两处值得写给下一个人的约定**：

1. `select.ts` 拥有 `SkillOutcomeDelta` 与两个 `skill_usage_daily` 写入函数，`outcomes.ts` 只做窗口与
   幂等；方向反过来会形成 `select ↔ outcomes` 的类型环，而 `tests/ui/pages.test.ts` 连类型边也不放过。
2. 服务端组装就绪清单时**不要重新渲染**：列表行为了自己的 `units` 字段已经渲染过一次，`dto.ts` 用
   `skillReadinessOf(skill, limits, units)` 把这两张卡的单位数传进去，规则仍是 shared 的同一份。

