# 界面中英双语（i18n）+ Header 语言／主题切换按钮对齐 Sign out — 设计文档

> 状态：**v2（设计评审通过，可直接实施）**。本文件是本轮规划节点的唯一交付物，只描述「要建什么、建在哪里、怎么验」，
> 不含实现代码。读完即可逐文件落地；凡仍需拍板处，§11 已给出**默认答案**并在正文就地标注。
> **v2 变更摘要**（评审节点）：修复 3 个 P0 —— ① `plural` 的类型级约束按 v1 写法恒为 `never`，
> 所有 `plural()` 调用无法编译；② `COPY_DEBT_ALLOWLIST` 按 v1 文义不可满足（英文常量必须永久保留，
> 却又要求清单清零）；③ 中文注释写进 `src/app/globals.css` 会撞上既有 CJK 护栏并让 AC-12 自我矛盾。
> 另修复 14 个 P1（Header 文案清单漏 6 处、`src/components/ui/**` 未进改动计划、12 个页面
> `metadata.title` 仍英文、`now` 注入未收口、4 个测试文件漏登记、`server-only` 不可 import、
> README 行数断言等）。每一条都带文件与行号证据，见紧接其后的**评审记录**；结论见文末 §14。
> 目标读者：下游实现工程师、测试工程师、评审。
> 约定：文档用中文；代码标识符、API 字段、`node_modules` 里的库名保持英文。
> **英文 UI 文案一律保持与今天逐字节相同**（INV-2），中文文案按 §3 的规范与词表产出。
> 代码规范以 `CLAUDE.md`「Clean Code Guidelines」为准：单文件 ≤ 1000 行、单方法 ≤ 60 行、形参 ≤ 5、
> 嵌套 ≤ 4、行宽 ≤ 100、圈复杂度 ≤ 10。本轮新增源文件最大约 210 行（`zh-CN/providers.ts`），
> 单文件超过 400 行的建议值不需要任何 override。
> 基线：当前工作副本（`git status` 显示仅有本轮 `docs/plans/i18n-zh-locale/` 为新增）。
> 文中每一条事实都以 `src/**`、`tests/**` 现码为准，**不以 `.claude-index/index.md` 为准**
> （索引对 `src/components/console/` 的细分目录已滞后：实际 160 个文件 / 36 684 行）。

---

## 评审记录（v2 · 设计评审）

**评审对象**：本文件 v1。**评审基准**：`src/**` 与 `tests/**` 现码（逐条落到文件与行号），
外加一次真实 `tsc --noEmit --strict` 探针（P0-1 的证据是编译器输出，不是推理）。
**严重度定义**：
**P0** = 按 v1 文义无法实施、或验收标准不可能达成（含「护栏空转」这类假绿）；
**P1** = 能实施但必然返工 / 必然漏译 / 必然让既有测试变红，而 v1 的改动清单没有覆盖；
**P2** = 事实、行号或口径误差，不影响架构。

处置：**P0 与 P1 全部在正文就地修正**（右列给出修正落点）；P2 中影响事实准确性的已改，
纯表述类保留并在此登记。**没有一条 P0/P1 以「后续再说」结案。**

### 四维评审结论（先看这一段）

| 维度 | 判定 | 依据 |
|---|---|---|
| **可行性** | 有条件可行 | 架构选择（自建运行时 + 静态词典 + Cookie 服务端解析）与现有栈吻合，`src/i18n/` 放在 `src/lib` 之外是对的（`tests/ui/pages.test.ts:181` 明令 console 组件不得 import `@/lib`）。但 v1 有两处**直接的编译/测试不可行**：P0-1 的类型约束、P0-2 的护栏自相矛盾。 |
| **完整性** | 不足（已补） | Header 是用户原话的核心，v1 的改动清单漏了 6 处用户可见文案（P1-1）；设计系统 `src/components/ui/**` 整目录缺席（P1-3）；12 个页面 `<title>` 仍英文（P1-7）；`now` 注入只收口了一个函数（P1-8）；4 个测试文件漏登记（P1-6、P1-12）。 |
| **一致性** | 不足（已补） | 三处与仓库既有约定冲突：中文注释进 CSS 撞 CJK 护栏（P0-3）；`server-only` 包未安装（P1-11）；README 行数被文档契约断言（P1-12）。 |
| **规模适当性** | 适当，无需砍范围 | 900 键分 18 个命名空间、7 个 WP、`COPY_DEBT_ALLOWLIST` 分批合入是**不过度**的设计；v2 新增的都是「v1 已承诺但没落实到文件」的补齐（+2 个 §6.2 行、+4 条 AC），没有引入新架构。**不新增依赖、不改 API 契约、不改数据库**三条自始至终成立。 |

### P0（3 条，全部已修）

| 编号 | 位置（v1） | 问题与证据 | 处置（已修） |
|---|---|---|---|
| **P0-1** | §4.5「运行时 API（精确签名）」 | `type PluralBase = MessageKey extends \`${infer B}.one\` ? B : never;` **恒等于 `never`**：条件类型只在检查类型是**裸类型参数**时才分发，这里 `MessageKey` 是具体联合别名，整个联合被一次性匹配，绝大多数成员没有 `.one` 后缀 → 走 false 分支。实测证据（`tsc --noEmit --strict`，探针文件，`PluralBase extends never ? 'NEVER' : 'NOT_NEVER'`）：<br>`probe2.ts(13,7): error TS2322: Type '"NOT_NEVER"' is not assignable to type '"NEVER"'.`<br>后果：`PluralTranslate = (base: never, …)` 让 `plural('logs.selected', 3)` 报「不可赋值给 never」，§6.1 #52 与 **AC-6 不可能达成**。 | §4.5 改为带默认类型参数的泛型形式 `PluralBaseOf<T extends MessageKey = MessageKey> = T extends \`${infer B}.one\` ? B : never`，并写明「为什么必须是泛型」与自检方式。 |
| **P0-2** | §9.3「护栏一：`COPY_DEBT_ALLOWLIST`」+ AC-14 | 规则原文是「清单外的文件不允许再出现『两个及以上英文单词的字符串字面量』」，而 AC-14 要求「清单无 stale entry」、WP-7 要求「清单清零 / 清单为空」。三处硬冲突：<br>① `src/components/console/api/transport.ts:35` 的 `'Your session has expired. Sign in again.'` 与 `:44` 的 `ADMIN_REQUIRED_MESSAGE` 按 PR-5 **永久保留英文**，且被 `tests/ui/pages.test.ts:880` 逐字节钉死；<br>② `src/components/ui/{Spinner,Toast,Modal,CopyButton}.tsx` 有 6 个英文默认标签（见 P1-3）；<br>③ 英文词典 `src/i18n/messages/en/**` 本身全是英文句子（但不在护栏范围内，v1 又没写清范围）。<br>→ 结果只有两种：护栏永远红，或清单永远清不空。**这是「验收标准不可达成」**。 | §9.3 重写：明确扫描范围（`src/components/**` + `src/app/**` 的**字符串字面量与 JSX 文本节点**，排除 `src/i18n/messages/**`）；把「永久英文」拆成独立的 `PERMANENT_ENGLISH_ALLOWLIST`（每条必须写理由与证据行），`COPY_DEBT_ALLOWLIST` 只装「待迁移」并按 WP 单调变短；AC-14 改为「无 stale entry，且永久清单每条都有理由」。 |
| **P0-3** | §4.10「CJK 排版」+ §6.2 row 73 + AC-12 | §4.10 给的 CSS 片段**带中文注释**（「中文正文比拉丁字母需要更大的行距…」），要写进 `src/app/globals.css`。但 `tests/ui/pages.test.ts:210-218` 的 CJK 用例扫描的正是 `[...COMPONENT_FILES, ...PAGE_FILES, 'app/globals.css']`，`/[\u4e00-\u9fff]/` 一命中即红 → **第一行 CSS 注释就会让既有测试变红**。同时 AC-12 写的是「中文只出现在 `src/i18n/messages/zh-CN/**`」，与 §4.10 的注释、`test` 名、`docs` 里的中文直接矛盾（本仓全部代码注释是英文，只有 `docs/**` 与 `README.md` 是中文）。 | §4.10 的注释改为英文（与全仓注释语言一致）；AC-12 收紧为「**字符串字面量与 JSX 文本节点**里的中文只许在 zh-CN 词典」，并显式点名 `app/globals.css` 仍在既有扫描范围内。 |

### P1（14 条，全部已修）

| 编号 | 位置（v1） | 问题与证据 | 处置（已修） |
|---|---|---|---|
| **P1-1** | §6.2 row 60（`Topbar.tsx`） | 改动清单只写「`Signing out`/`Sign out`/`Signed out` toast + 标题/hint」，**漏 6 处用户可见文案**：`aria-label="Open navigation"`（`Topbar.tsx:68`）、`<Badge tone="warning">Admin only</Badge>`（`:86`）、`sr-only` "Checking your session"（`:97`）、角色徽章 `{auth.user.role}`（`:106`，渲染裸 `admin`/`member`）、`Sign in`（`:129`）、访客分支的 `LogIn` 无文字（不算文案）。这正是用户原话点名的 Header。 | row 60 逐条写全；新增 §5.8「Header 文案清单」把 12 条文案与键一一列出，作为实现与测试的共同清单。 |
| **P1-2** | §3.1 词表 vs §9.3 护栏 | §3.1 要求角色徽章显示「管理员 / 成员」，但 v1 无任何 row 负责它；且 `admin`/`member`/`Admin only` 是**单词**，既躲过 §9.3「两个及以上英文单词」的正则，也不在 `i18n-shell.test.tsx` 的英文残片黑名单里（§9.1）→ **两级护栏都抓不到**，属于「假绿」。 | §5.8 给出 `shell.role.admin/member` 与 `shell.badge.adminOnly` 键；§9.1 黑名单加入 `admin`/`member`/`Admin only`；新增 **AC-19**（Header 文案清单零英文残片，含单字词）。 |
| **P1-3** | §4.6 命名空间表 vs §6.1/§6.2（整份文件计划） | `src/components/ui/**`（设计系统）**在 v1 的改动计划里完全不存在**，但它挂着 6 个用户可见英文默认值：`Spinner.tsx:16` 与 `:46` 的 `label = 'Loading'`、`Button.tsx:84` 的 `label={loadingLabel ?? 'Loading'}`、`Toast.tsx:109` `aria-label="Notifications"`、`:193` `"Dismiss notification"`、`Modal.tsx:109` `"Close dialog"`、`:177` `` `Type ${required} to confirm` ``、`CopyButton.tsx:82` `'Copy to clipboard'`。而 R-4 明确点名「`Loading` 类词也翻译」，`ToastProvider` 又挂在 `src/app/console/layout.tsx:29` 的全壳上。 | 新增 §6.2 **row 87**：设计系统的默认标签改为 `useI18n()` + `common.*` 键（**不加 prop、不改签名**，避免 152 处 `renderToStaticMarkup` 全部加样板）；§6.1 #54 的测试描述加上这一条。 |
| **P1-4** | §5.3 规格表「图标」行 | 表里只写「`Sun`/`Moon`，`size={14}`」，没说是**目标态**还是当前态。现状代码是当前态：`ThemeToggle.tsx:73-77`（`theme === 'dark' ? <Moon/> : <Sun/>`）。若保留该逻辑而同表的「视觉文字」写目标态（暗色下显示 `Light`），就会出现「月亮图标 + Light 文字」——正是 §5.6 花整节反对的那种语义打架。 | §5.3 明确「图标 = 目标态」（暗色 → `Sun` + `Light`；亮色 → `Moon` + `Dark`），并加一条测试断言（#54）。 |
| **P1-5** | §5.4 vs §5.6 第 4 条 | §5.4 说「保留 `mounted` / `storage` 事件监听 / `toggle` 的既有逻辑」，§5.6 第 4 条又要删掉 `sr-only` 段——而 `mounted` 的**唯一消费者**就是那段（`ThemeToggle.tsx:25`、`:31`、`:78`）。删了 `sr-only`，`mounted` 就是死状态，正面违反 `CLAUDE.md` §四「删除一切僵尸代码」与本文件 PR-5 的自律。 | §5.4 改为「删除 `mounted` 与其 `setMounted`」，§5.6 第 4 条同步说明「一起删」。 |
| **P1-6** | §6.2 row 83/84（测试改动清单） | 漏了 5 个会直接报错的测试文件：<br>① `tests/ui/member-shell.test.tsx:38-41` 导入 `ADMIN_REQUIRED_DESCRIPTION/SELF_SERVICE_LABEL/TITLE`、`GUEST_MASK_TITLE`，且 `:311` `:321-325` 断言**字面值**（`.toBe('Administrator access required')`、`.toContain('This page manages the whole instance')`）——PR-1 之后变 `undefined`，`toContain(undefined)` 直接抛；<br>② `tests/ui/model-routes-shell.test.tsx:24-26`（同三常量，`:104-105` `:122` 用作期望值）；<br>③ `tests/users-admin-ui/users-shell-access.test.tsx:32-34`（`:102-115`）；<br>④ `tests/ui/providers-panel-pool.test.tsx:32` → `:129` `expect(html).toContain(ADD_PROVIDER_KEY_HINT)`；<br>⑤ `tests/ui/model-routes-copy.test.ts:44-56` 导入 13 个 `route-copy` 函数（PR-2 改签名后全断）与 `tests/ui/tier-client.test.ts:35` 的 `describeModelFailure`（`:592`）。<br>row 82 虽列了前三个文件，但只针对 `item.label`/`item.hint`，**没覆盖常量导入与字面值断言**。 | row 83 补上三个文件与「字面值断言改 `en()(...)`」；row 84 补 `providers-panel-pool`、`model-routes-copy`、`tier-client`；并加一条**机械步骤**：「实施 PR-1/PR-2 前先 `grep -rn "from '@/components/.*\(-copy\|messages\|credential-copy\|model-copy\)'" tests/` 把结果逐个登记」。 |
| **P1-7** | §4.6 `meta` 命名空间 vs §6.2 row 58/59 | §4.6 写 `meta` 覆盖「`metadata.title/description`、`/login` 与 `/console` 的页标题」，但 row 59 只把 `src/app/console/layout.tsx` 的 `metadata` 换成 `generateMetadata`。实际有 **12 个页面级静态 `metadata.title`** 会覆盖布局：`src/app/console/page.tsx:5`(Overview)、`keys/page.tsx:5`、`providers/page.tsx:5`、`providers/[id]/page.tsx:5`、`airports/page.tsx:5`、`models/page.tsx:5`、`routes/page.tsx:5`、`logs/page.tsx:5`、`users/page.tsx:5`、`my-keys/page.tsx:5`、`settings/page.tsx:5`、`console/layout.tsx:7`(Console)。中文界面里浏览器标签仍是英文 → 与 AC-7「无英文残片」和「半翻译比不翻译更糟」的自述冲突。 | 新增 §6.2 **row 88**：12 个页面 `metadata` → `generateMetadata`，`title` 复用 `nav.*` 键、`/providers/[id]` 用 `meta.providerKeys`；归入 WP-2（键已在 WP-2 建好）。§4.6 的 `meta` 说明与之一致化。 |
| **P1-8** | §4.4 硬约束第 2 条 + §4.9 + §12 | v1 把「渲染期不得调 `Date.now()`」写成硬约束，却只处理 `format.ts` 一个函数，且称「10 个调用点」。实际：<br>① **12 个调用点 / 10 个文件**使用 `formatRelativeTime`；<br>② 3 处**单参调用**靠默认值：`KeysPanel.tsx:181`、`MyKeysPanel.tsx:463`、`MeAccountPanel.tsx:257`——它们没有 `now` 来源，v1 没说怎么办；<br>③ 另外 4 个 `now = Date.now()` 默认值同类问题：`airport-copy.ts:258`（`relativeTime`）、`:265`、`:324`、`route-copy.ts:226`（`describeRouteUpdatedAgo`）；<br>④ `AlertWebhookCard.tsx:277` 在渲染期直接 `Date.now()`。<br>→ v1 声明的不变量按它自己的清单**达不到**。 | §4.9 重写为「`now` 注入收口表」（§4.9.1）：列出全部 **8 项**（13 个物理位置）、给出唯一来源（复用既有 `useNow(intervalMs)`，`src/components/console/providers/use-pool-controller.ts:35`，提升到 `src/components/console/use-now.ts` 供全壳复用），并把计数改正为 12/10；§12 同步。 |
| **P1-9** | §4.2 末句「（已列入 §6 的测试改动）」 | **这句不成立**：§6.2 row 79 只写 KPI/源码文本断言与 CJK 护栏，没有 `SOURCE_GRAPH_FILES`。后果是 `tests/ui/pages.test.ts:470-474`（`lib`+`components`+`app`）看不到 `src/i18n/**`，于是 `:909-932`「无调用方直达 block 文件」与 `:934`「全图无环」两条护栏对新增的 **46 个文件静默失去覆盖**——与 R-9「护栏不能空转」自相矛盾。 | row 79 显式加入 `SOURCE_GRAPH_FILES` 追加 `src/i18n`；§4.2 改为指向 row 79 的具体编号（已成立）。 |
| **P1-10** | §9.3 正则 | v1 的正则 `/'[^']*[A-Za-z]{2,} [A-Za-z]{2,}[^']*'/` **只匹配单引号**，而 JSX 属性一律双引号：`Topbar.tsx:68` `aria-label="Open navigation"`、`:114` `loadingLabel="Signing out"`、`Sidebar.tsx:39`、`AuthGuard.tsx:155`、`Toast.tsx:109`…→ P1-1/P1-3 那些漏项**永远不会被这条护栏抓到**，护栏等于空转。 | §9.3 正则改为同时覆盖 `'` / `"` / 反引号与 JSX 文本节点，并保留「自检样本」要求（样本必须用双引号属性写一条）。 |
| **P1-11** | §4.5 `src/i18n/server.ts` 注释 | 写「`'server-only'` 语义」，实现者极易写成真 `import 'server-only'`。实测 `node_modules/server-only` **不存在**（`os.path.exists` → False），`package.json` 也没有它 → `typecheck`/`build` 直接失败，并撞 AC-16「零新增依赖」。 | §4.5 明确写「**禁止** `import 'server-only'`（该包未安装），这条只是 docstring 里的不变量」。 |
| **P1-12** | §6.2 row 76/77（README） | 加 `## 15` 与目录行会让 **README 行数**变化，而 `tests/users-admin-ui/readme-contract.test.ts:708-711` 断言 `.claude-index/index.md` 记的正是精确行数（现值 2088，与实际一致）：<br>`const lines = README.split('\n').length - (README.endsWith('\n') ? 1 : 0); expect(INDEX).toContain(\`${lines} 行\`)`。<br>row 77 只说「同步 `src/i18n/`、`header-actions.ts`…」，**没提这处行数**。 | row 77 显式加入「按 `split('\n').length - 1` 口径把 README 行数在 `.claude-index/index.md` 里同步」。 |
| **P1-13** | §6.2 row 57（根布局） | v1 只承诺「`THEME_BOOT_SCRIPT` 与图标注释原样保留」，没提 `<html>` 上的 `suppressHydrationWarning`（`src/app/layout.tsx:94`）。它是 `THEME_BOOT_SCRIPT` 改 `classList` 的配套；**全仓没有任何测试断言它**（`grep suppressHydrationWarning tests/` → 0 命中），删掉会静默引入 hydration 警告。 | row 57 改为「逐属性核对清单」：`lang={locale}`、`className="dark"`、**`suppressHydrationWarning` 保留**、`<head>` 内脚本与两处 `suppressHydrationWarning`；并新增一条断言（#54）。 |
| **P1-14** | §6.2 row 63（`nav.ts`） | `nav.ts` 是**服务端可达**模块：`src/app/login/page.tsx:5`（server component）导入 `sanitizeNextPath`。若 `labelKey: MessageKey` 的值导入写成普通 `import`，会把 `src/i18n/messages` 与客户端运行时拖进服务端图（`isolatedModules: true` 下也必须写 `import type`）。另外 `AccessMasks.tsx:27` 在**模块作用域**求值 `visibleNavItems(...)`，所以 `label` 存键是必须的（这点 v1 判断正确，需保留说明）。 | row 63 写明「`import type { MessageKey } from '@/i18n/types'`，禁止值导入」；§4.2 模块图注一句「`nav.ts` 服务端可达」。 |

### P2（10 条，事实/口径修正）

| 编号 | 位置 | 问题 | 处置 |
|---|---|---|---|
| **P2-1** | §1 | `nav.ts` 的「English only」注释在 **`nav.ts:23`**，不是 `:22`。 | 已改行号。 |
| **P2-2** | §4.1.3 被否决方案表（`next-intl` 行） | 「`package.json` 只有 5 个依赖」不准确：`dependencies` 是 **6** 个（`clsx`、`lucide-react`、`next`、`react`、`react-dom`、`tailwind-merge`，`package.json:14-21`）。 | 已改为 6 个并列出名字。 |
| **P2-3** | §4.10 | `font-family: var(--font-cjk-stack, inherit)` 里的 `--font-cjk-stack` **全仓未定义**，整条规则退化为 `inherit`（等于没写），且留下悬空 token（`CLAUDE.md` §四 禁止僵尸代码）。 | 已删除该变量，改为显式字体栈。 |
| **P2-4** | §6.2 row 59 | row 58 给 `/login` 写了「已是 `force-dynamic`，无额外代价」，row 59 没写 console 布局会**从静态转动态**（`src/app/console/layout.tsx:6-8` 无 `dynamic` 导出）。同一条风险说明要成对出现。 | 已补一句，并在 §10 R-1 指向 row 59。 |
| **P2-5** | §6.2 row 62 | `Sidebar.tsx:39` 的 `aria-label="Console sections"` 不在枚举里（`tests/ui/member-shell.test.tsx:155` `:178` 直接断言该串）。 | 已加入 row 62。 |
| **P2-6** | §6.2 row 71 | `AccessMasks.tsx:195`（`loadingLabel="Signing out"`）与 `:197`（`Sign out`）是**内联字面量**，既无 `messages.ts` 常量也未点名；row 60 只管 Topbar 的同名字面量。 | 已加入 row 71。 |
| **P2-7** | §6.1 #49（`api-error-copy.ts`） | 若从 `@/components/console/api/transport` 深路径导入常量，会撞 `tests/ui/pages.test.ts:909-918`「no caller reaches a block file」（任何 `@/components/console/api/` 前缀都被判红）。必须走 barrel。 | §4.8 代码片段与 #49 已写明「从 `@/components/console/api` barrel 导入」。 |
| **P2-8** | §5.5 | 360px 最坏情形的像素估算无法由机器验证（属手工评审项）。**保留**，但标注为「估算，非断言」，避免下游把它当验收条款。 | 已加标注。 |
| **P2-9** | §2「明确不做」 | 未列「浏览器原生控件（`<input type=date>` 等）的本地化」——本轮没有这类控件，登记一句可避免下轮追问。 | 已在 §2 末尾补一句。 |
| **P2-10** | §6.2 row 85 | 要求把 `src/i18n/**` 纳入 token 扫描，但那套测试的 `accountSurfaceFiles()` 是 `readdirSync` + `statSync().isFile()` 的**非递归**枚举，词典目录既不是视觉表面、也扫不到——写了等于制造一条虚假的「已覆盖」。 | row 85 收窄为只加 `LocaleToggle.tsx` / `header-actions.ts` / `use-now.ts` 三个真实视觉文件，并写明原因。 |

### 已核实无误（评审确认 v1 的事实是对的）

这些项**不需要**下游再核一遍：

- 「152 处 `renderToStaticMarkup`」——机械计数 **152**，准确（`§7.4` 的「历史测试零改动」前提成立）。
- `SIZES.sm = 'h-8 px-3 text-xs gap-1.5'`、`ghost` 变体、`rounded-md`、`focus-visible:outline-*`：`src/components/ui/Button.tsx:13-14`、`:21`、`:72-75`。
- `ThemeToggle` 自绘方框在 `:66-71`、`aria-pressed` 在 `:65`、`sr-only` 在 `:78`；`Topbar` 动作区在 `:92`、`HEADER_CLASS`（`h-14 … gap-3 px-4`）在 `:15-16`；Sign out 的 `ghost/sm/LogOut 14` 在 `:109-118`——「六处差异」的表**逐项正确**。
- `tests/ui/pages.test.ts` 的行号全部正确：`:181`（禁 import `@/lib`）、`:210`（CJK + `toLocaleString` 双护栏，且**含 `app/globals.css`**）、`:470`（`SOURCE_GRAPH_FILES`）。
- `tokens.test.ts:159` 的 `font-family: -apple-system` 断言在追加上限内（`globals.css:96-98` 的栈里 `sans-serif` 在 `Noto Sans` 之后，追加 CJK 家族**不破坏**该断言）。
- 三套 vitest 配置确实互不包含（根 `include: tests/unit/**`；`tests/ui/vitest.config.ts` include 了 `tests/ui/**` 与 `tests/users-admin-ui/**`），§9.0 的三条命令是**必要且充分**的。
- `resolveShellAccess` / `NAV_ITEMS` 的 10 项与「每项恰好一个标记」与索引一致；`AccessMasks.tsx:27` 的模块级求值使「`label` 必须换成 `labelKey`」这个判断是正确的（v1 结论对，v2 只补 `import type` 约束）。
- 主题与语言的差异论证（§4.1.2「脚本改不了文本节点」）成立，`THEME_BOOT_SCRIPT`（`theme.ts:76`）确实只改 `classList`。

---

## 0. 一页结论（TL;DR）

1. **用户三句话，拆成五条可验收要求（§2）**：
   - **R-1** 浏览器语言为中文的用户，**首次打开就是中文**（不是先英文再闪一下中文）。
   - **R-2** Header 右上角有一个**中/英切换按钮**，点一次整体换语言，刷新后保持。
   - **R-3** 这个语言按钮与既有**亮/暗主题按钮**都要改成「和 Sign out 按钮基本一样」的形态。
   - **R-4** 换语言后**每一处**用户可见文案都跟着变，包括 `aria-label`、`title`、`placeholder`、
     空状态、错误提示、`Loading` 与相对时间词；不允许残留英文碎片。
   - **R-5** 不新增依赖、不新增数据库列、不改任何 `/api/**` 契约、不引入 URL 前缀。
2. **架构选择**：自建 200 行运行时（`src/i18n/`）+ **静态词典**（en / zh-CN 各 18 个命名空间文件）+
   **Cookie 优先的服务端解析**（`aragon_locale` > `Accept-Language` > `en`）。
   首帧由服务端决定，因此**没有英文闪光、没有 hydration 不匹配、没有异步加载态的第三种状态**（§4.1）。
3. **为什么不用 `localStorage`**：主题可以用 `localStorage` + 首屏内联脚本（只改一个 `class`），
   但**文案改不了**——静态 HTML 里的英文句子没有任何脚本能在首帧前替换。所以语言必须是
   **请求期可知**的，只能落在 Cookie / Header 上（§4.1.2）。
4. **两个按钮都改成「显示目标态」**：语言按钮显示「点了会变成什么」（英文界面显示 `中文`，
   中文界面显示 `EN`），主题按钮同样显示目标（暗色界面显示 `Light/亮色`）。这样**可见文字与
   `aria-label` 说的是同一件事**，两个相邻控件语义一致，且**去掉了一个常见的 a11y 反模式**
   （把「动作按钮」标成 `aria-pressed` 状态按钮，见 §5.6）。
5. **和 Sign out「基本一样」是可验证的**：新增 `src/components/console/header-actions.ts` 三个常量
   （`variant/ghost`、`size/sm`、`icon 14`），三个按钮共用；`ThemeToggle` 当前那套
   `h-9 w-9 rounded-md border border-border bg-surface-2` 的自绘方框**整块删除**——
   它正是「看起来不像 Sign out」的原因（§5.1）。
6. **交付顺序**：WP-1 运行时 → **WP-2 Header + 外壳（用户原话的那一条在这里就全部达成）** →
   WP-3 登录层 → WP-4 成员面板 → WP-5/6 管理面板 → WP-7 文档与债务登记。
   没迁完的面板**保持现状英文照常工作**，并由 `COPY_DEBT_ALLOWLIST` 把「还欠哪些文件」变成
   一条只会变短的显式清单（§9.3），因此可以分多次合入而不会出现半中半英的破窗。
7. **v2 的三个补齐**（评审发现，详见评审记录）：Header 的 12 条文案清单（§5.8）、
   设计系统 `src/components/ui/**` 的默认标签（#87）、13 处浏览器标签标题（#88）。
   三者都在 WP-2，因为它们同属「打开就看见」的那一层。

---

## 1. Overview

AragonRouter 的控制台是一个**全英文单语**应用。这不是疏忽，而是被前几轮工作包**写进契约**的决定：

- `src/app/layout.tsx:94` 硬写 `<html lang="en" …>`；
- `src/components/console/nav.ts:23` 的注释是「Sidebar and topbar label (English only - the UI has no
  localized copy)」；
- `src/components/auth/messages.ts:6` 的注释是「The console ships English copy only (see
  `tests/ui/pages.test.ts`)」；
- `tests/ui/pages.test.ts:210` 有一条用例叫 `has no hard-coded Chinese copy, and no locale-dependent
  formatting`，它把 `src/components/**` 与 `src/app/**` 里的**任何 CJK 字符**都判为违规。

本轮要求把这一决定**反过来**：系统要支持中文，且中文用户应当是开箱即中文。这意味着上面前三条
必须被改写，第四条必须被改造成「**只允许词典文件出现中文**」的等价不变量（§9.3 的清单机制 +
AC-12）——把「禁止中文」换成「中文只许住在 `src/i18n/messages/zh-CN/**`」，护栏强度不降。

本轮同时要解决一个纯视觉的诉求：Header 右上角已经有主题按钮，用户要一个同位置的语言按钮，
并且**这两个按钮都要长得像 Sign out**。现状主题按钮是一个 36×36 的自绘方框
（`h-9 w-9 rounded-md border border-border bg-surface-2 text-muted`，`ThemeToggle.tsx:66-71`），
而 Sign out 是设计系统里的 `Button variant="ghost" size="sm"`（`h-8 px-3 text-xs gap-1.5`，
图标 14px）。两者在高度、宽度、边框、底色、字号、图标尺寸上**六处都不同**，放在同一个 56px 高的
Header 里就像两个不同年代的控件。所以这一条不是「加个按钮」，而是**把头部三个动作收进同一套
几何规格**，并且用一条测试把它钉住（AC-11）。

为什么值得认真做：控制台是这个自托管网关**唯一的人机界面**。它面向的是中文运维者——登录、
看用量、查失败请求、清坏 Key、绑机场。语言不通时每一步都要在英文术语上做一次心译，
错误理解的代价是删错 Key、绑错出口。一个「中文可读的控制台」在这类单进程自托管产品里
不是锦上添花，而是安全边界的一部分。反过来，如果只做了半套（外壳中文、面板英文），
用户会在最需要精确理解的页面上读到英文——**半翻译比不翻译更糟**，所以本轮把「不留残片」
写成硬接受条件（R-4 / AC-9 / AC-10），并用 WP 顺序保证每一批合入都是完整的。

---

## 2. 需求拆解（R-1…R-5）

| 编号 | 原文 / 推导 | 可验收表述 |
|---|---|---|
| **R-1** | 「如果用户的浏览器本身为中文的话，那他要进来之后默认就是中文」 | 无 Cookie、`Accept-Language: zh-CN,zh;q=0.9,en;q=0.8` 的首次请求，**返回的 HTML** 里 `<html lang="zh-CN">`，且首屏可见文案为中文；无 JS 也成立。 |
| **R-2** | 「用户可以在 Header 的最上面的右边，对应有一个按钮能够进行切换它对应的中英文」 | Header 右侧动作区有且仅有一个语言按钮；一次点击使 `<html lang>`、当前页面全部文案、后续 SSR 全部切到另一语言；刷新后仍为该语言。 |
| **R-3** | 「这个按钮和这个切换亮色模式和暗色模式的这个按钮，都需要调整为和对应的 Sign out 这样的一个按钮基本上差不多」 | 三个按钮同为 `Button variant="ghost" size="sm"`、高 32px、图标 14px、圆角 6px、间距 6px、同一套 hover/focus 令牌；主题按钮不再有自绘边框。 |
| **R-4** | 「顶级、美观、优雅」+ 完整性推导 | 任一语言下，外壳与已迁移面板里**不出现另一语言的句子**；`aria-label`/`title`/`placeholder`/`alt`/`sr-only` 一并翻译；相对时间与 `Loading` 类词也翻译。 |
| **R-5** | 工程约束推导 | 零新增依赖（`package.json` 不变）、零数据库变更、零 `/api/**` 契约变更、无 URL 语言前缀、`next build` 通过。 |

**明确不做**（写进 §12 的登记表，避免下游再问）：服务端 API 错误文案翻译、README/日志翻译、
RTL、`zh-TW` 独立词表、`Intl` 数字/日期本地化、邮箱/通知类文案、URL 前缀 `/zh/`，
以及**浏览器原生控件的本地化**（`<input type="date">` 的日历、`<input type="file">` 的按钮文案
由浏览器语言决定，任何 JS 都改不了）——本轮没有任何这类控件，登记在此以免下轮再问。

---

## 3. 术语表与中文文案规范

这一节是「同一个术语全站只有一个译法」的唯一依据。词典文件必须照此表，评审按此表抽查。

### 3.1 词表（左列是**必须**用词）

| 英文（现状） | 中文 | 备注 / 反例 |
|---|---|---|
| Console | 控制台 | 不译作「终端」「面板」 |
| Overview | 概览 | 不用「总览」 |
| API keys | API 密钥 | 保留 `API` 大写 |
| Providers | 服务商 | 指上游厂商条目，不译作「提供者」 |
| Airports | 机场 | 订阅源，产品既有的黑话，保留 |
| Models | 模型 | |
| Routes | 路由 | 虚拟模型/聚合模型页 |
| Logs | 日志 | |
| Users | 用户 | |
| My credentials | 我的凭证 | |
| Settings | 设置 | 不用「设定」 |
| Sign in / Sign out | 登录 / 退出登录 | 按钮上「退出登录」四个字，`aria-label` 可写「退出当前账号」 |
| Create account | 注册账号 | |
| Upstream | 上游 | |
| Provider / Credential | 服务商 / 凭证 | `provider` 行叫「服务商」，`provider_credentials` 行叫「凭证」 |
| Credential pool | 凭证池 | 「池」单独出现时指凭证池 |
| Key / Client key | 密钥 / 客户端密钥 | 变量名与 `ar-` 前缀保持原样 |
| Model catalog | 模型目录 | |
| Tier / Tier grants | 档位 / 档位授权 | basic / standard / premium → 基础 / 标准 / 高级 |
| Target pool | 目标池 | |
| Strategy：failover / round-robin / weighted | 策略：故障转移 / 轮询 / 加权 | |
| Cooldown | 冷却 | 「冷却中」 |
| Health：ok / degraded / failing / unknown | 健康状态：正常 / 降级 / 故障 / 未知 | 徽章文字用短词 |
| Egress | 出网 | 「出网绑定」 |
| Node | 节点 | |
| Subscription | 订阅 | |
| Sync / Dry run | 同步 / 试运行 | |
| Request / Usage | 请求 / 用量 | |
| Latency / Error rate | 延迟 / 错误率 | |
| Token | Token | 不译「令牌」（与 API Key 混淆） |
| Session / Device | 会话 / 设备 | |
| Captcha / Security code | 验证码 / 安全码 | 登录表单标题用「安全码」 |
| Role：admin / member | 角色：管理员 / 成员 | 角色徽章显示「管理员」「成员」 |
| Enabled / Disabled | 已启用 / 已停用 | |
| Status：active / disabled | 状态：正常 / 已停用 | 账号语境 |
| Retry / Failed / Partial | 重试 / 失败 / 部分成功 | |
| Import / Export | 导入 / 导出 | |
| Delete / Restore / Undo | 删除 / 恢复 / 撤销 | |
| Probe / Test | 检测 | 两者的中文统一为「检测」 |
| Never / Just now | 从未 / 刚刚 | |
| Load more | 加载更多 | |
| Search / Filter / Clear | 搜索 / 筛选 / 清除 | |
| Copy / Copied | 复制 / 已复制 | |
| Confirm / Cancel / Save / Edit | 确认 / 取消 / 保存 / 编辑 | |
| Read-only | 只读 | |

### 3.2 排版与句式规范（中文词典必须遵守，测试可抽查）

1. **中英混排加半角空格**：`已启用3个节点` 不行，要写 `已启用 3 个节点`；`调用/api/v1` 不行，
   要写 `调用 /api/v1`；但数字与 `%` 之间**不加**空格（`错误率 0.4%`）。
2. **标点**：句子与提示用**全角** `。，、：；（）`；**标签、按钮、表头、徽章不加句号**；
   只有一句以上的说明才用句号结尾。
3. **省略号**：用单字符 `…`（与 `truncateMiddle` 一致），不用 `...`。
4. **不造词**：产品黑话（机场、出网、档位、目标池）照 §3.1，不自创近义词。
5. **不用敬语堆砌**：不写「请您…」，直接祈使句（「先登录再查看」）。
6. **英文字符串里的 `{param}` 占位符在中文里必须原样保留**，位置可调、不可改名。
7. **品牌与专名不译**：`AragonRouter`、`ar-`、`mihomo`、协议名（`Anthropic` / `OpenAI`）、
   环境变量名（`ADMIN_PASSWORD` 等）、命令行片段一律原样。
8. **长度预算**：按钮/徽章的中文不超过 **6 个汉字**；导航标签不超过 **5 个汉字**；
   表头不超过 **6 个汉字**（超出就换更短的词，不要换行）。
9. **不翻译的键**：`shell.locale.toZh`（`中文`）、`shell.locale.toEn`（`EN`）、
   `brand.*` 前缀的键，以及 `nav.hint.*` 里作为专名出现的代码片段——登记在
   `tests/ui/i18n-dictionary.test.ts` 的 `NON_TRANSLATED_KEYS` 白名单里（AC-2）。

---

## 4. 技术设计

### 4.1 方案选择（含四个被否决项）

#### 4.1.1 选定方案

**自建运行时 `src/i18n/` + 静态词典 + Cookie/`Accept-Language` 服务端解析 + React Context 下发。**

```
                     首次请求（无 Cookie）
浏览器 ──Accept-Language: zh-CN,zh;q=0.9──►  root layout (server)
                                             ├─ cookies().get('aragon_locale')  → null
                                             ├─ headers().get('accept-language') → 'zh-CN,…'
                                             ├─ resolveLocale() → 'zh-CN'
                                             └─ <html lang="zh-CN"> + <LocaleProvider initialLocale="zh-CN">
                                                        │
                                             ▼  首帧 HTML 就是中文（无 JS 也成立）
                    点击语言按钮
用户 ──────────────────────────────►  LocaleToggle → setLocale('en')
                                             ├─ React state → 立即重渲染（全部文案变英文）
                                             ├─ document.cookie = aragon_locale=en (1y, SameSite=Lax)
                                             ├─ document.documentElement.lang = 'en'
                                             └─ localStorage['aragon-locale-signal'] = Date.now()  // 仅广播
                                                        │
                                             ▼  下次 SSR / 其他标签页 = en
```

#### 4.1.2 为什么不是「像主题那样用 localStorage + 首屏脚本」

`ThemeToggle` 的既有做法（`theme.ts` + `THEME_BOOT_SCRIPT`）之所以成立，是因为**主题只是一个 `class`**：
脚本在 `<head>` 里改 `classList` 就够了，文案一个字节都不变。**语言改的是文本节点**，
内联脚本在首帧前没有内容可替换（HTML 里已经躺着英文句子），只能做到「先英文再中文」——
正是用户明确不要的那种闪。因此语言**必须在请求期确定**。这条差异要写进
`src/i18n/locale.ts` 的模块 docstring，否则下一个维护者一定会问「为什么不跟主题一样」。

#### 4.1.3 被否决的方案（登记在 §12）

| 方案 | 否决理由 |
|---|---|
| `next-intl` / `i18next` / `react-i18next` | 新增运行时依赖；本项目 `package.json` 只有 6 个运行时依赖（`clsx` / `lucide-react` / `next` / `react` / `react-dom` / `tailwind-merge`），UI 全套手写（`src/components/ui/` 无第三方 UI 库），引入一个 i18n 框架与既有风格冲突，且测试环境是 `environment: 'node'`（无 jsdom），框架的 provider/Hook 反而更难测。自建运行时约 200 行，可控。 |
| URL 前缀 `/zh/console/...` | 要复制 10 个路由、改写 `nav.ts` 全部 `href`、`sanitizeNextPath`、`buildLoginHref`、`api` 侧同源判定，以及几十处 `'/console/keys'` 字面量；收益只有「可分享带语言的链接」，而这是一个单实例自托管控制台，**语言是设备偏好不是内容**。成本远大于收益。 |
| 服务端逐请求 `Accept-Language` 而不落 Cookie | 用户手动切到英文后，刷新会被 `Accept-Language` 覆盖回中文——切换按钮形同虚设。 |
| 只做前端（`localStorage` + 挂载后切换） | 首帧英文闪光（见 4.1.2），且 SSR 与客户端 HTML 不一致，React 会警告或删树重建。 |

### 4.2 模块图

```
src/i18n/                        ← 全新目录；**不得**放在 src/lib（见下）
├── types.ts                     Locale / LOCALES / DEFAULT_LOCALE / LOCALE_COOKIE / MessageKey / Translate / Translator
├── translate.ts                 formatMessage / createTranslator / getMessage（回退链）/ pluralSuffix
├── locale.ts                    纯决策：normalizeLocale / parseAcceptLanguage / resolveLocale / nextLocale
│                                + Cookie 序列化（serializeLocaleCookie / readLocaleFromCookieHeader）
│                                + 应用与广播（applyLocaleToDocument / broadcastLocale / LOCALE_SIGNAL_KEY）
├── LocaleProvider.tsx           'use client'：LocaleContext + LocaleProvider + useI18n + useOptionalI18n
├── server.ts                    next/headers 专属：resolveRequestLocale() / getServerTranslator()
├── index.ts                     barrel（只导出客户端安全的名字；**不**导出 server.ts）
└── messages/
    ├── index.ts                 MESSAGES: Record<Locale, Record<MessageKey, string>>
    ├── en/index.ts              export const en = { common, nav, shell, … } as const
    │                                 export type MessageKey = keyof typeof en
    ├── en/<ns>.ts   × 18        flat dotted keys，值 = 今天的英文原文
    ├── zh-CN/index.ts           export const zhCN: Record<MessageKey, string>
    └── zh-CN/<ns>.ts × 18       export const <ns>: Record<keyof typeof enNs, string> = { … }
```

**为什么不是 `src/lib/i18n/`**：`tests/ui/pages.test.ts:181` 有一条硬规则
「never imports src/lib from a console component or page」——`src/components/**` 与
`src/app/{layout,login,console}/**` **禁止** import `@/lib/**`（客户端不能带服务端内核）。
`src/i18n/` 是两侧共用的纯前端模块，放 `src/lib` 会当场撞上这条护栏。
副作用：`tests/ui/pages.test.ts:470-474` 的 `SOURCE_GRAPH_FILES` 只枚举 `lib`/`components`/`app`，
必须把 `src/i18n` 加进去——否则 `:909-932`「无调用方直达 block 文件」与 `:934`「全图无环」
两条护栏对新增的 **46 个文件静默失去覆盖**（这是护栏空转，不是理论风险）。
v1 写「已列入 §6 的测试改动」但 §6.2 并没有这一行，v2 已补进 **row 79**（评审记录 P1-9）。

### 4.3 locale 解析（优先级与算法）

```
resolveLocale({ cookieValue, acceptLanguage }): Locale
  1. normalizeLocale(cookieValue) ??              // 只接受 'en' | 'zh-CN'（大小写不敏感，'zh' 归一为 'zh-CN'）
  2. parseAcceptLanguage(acceptLanguage) ??       // 见下
  3. DEFAULT_LOCALE                               // 'en'
```

`parseAcceptLanguage(header)` 的算法（**纯函数、可单测、不依赖 Intl**）：

1. 按 `,` 切分；每段按 `;` 再切，参数形如 `q=0.8`。
2. 解析 `q`：缺省 1；非法/越界（`<0`、`>1`、`NaN`）→ 视为 `1`（宽松），`q=0` → 该条被**排除**。
3. 稳定排序：`q` 降序，`q` 相同则保持**原始顺序**（`Array.prototype.sort` 在 Node 上是稳定的，
   仍然显式用「原序」做次级比较，避免依赖语言实现细节）。
4. 逐条取**主语言子标签**（第一段 `-` 之前，小写）：
   - `zh` → `'zh-CN'`（`zh-TW` / `zh-HK` / `zh-Hans` 一律归一，理由：本轮只出简体词表，
     简体对繁体读者可读；独立繁体词表登记为后续工作 §13）；
   - `en` → `'en'`；
   - `*` 与其他语言 → 跳过（不做语言回退猜测）。
5. 全部跳过 → `null`（交给默认值 `en`）。

**注意一个刻意的取舍**：中文浏览器里 `Accept-Language` 常见 `zh-CN,zh;q=0.9,en;q=0.8`，
我们的算法在第 4 步第一步就命中 `zh-CN` → `zh`，所以「中文浏览器默认中文」**不依赖 q 值**，
实现简单也就没有边界坑。

### 4.4 SSR / hydration 时间线（四条路径都要成立）

| # | 场景 | 服务端 | 客户端 | 是否有闪烁 / 不匹配 |
|---|---|---|---|---|
| P-1 | 首次访问，浏览器中文 | `resolveRequestLocale()` → `zh-CN`，`<html lang="zh-CN">`，Provider `initialLocale="zh-CN"` | `useState(initialLocale)`，**不读任何浏览器 API 决定初值** | 无（首帧即中文） |
| P-2 | 首次访问，浏览器英文 | 同上 → `en` | 同上 | 无 |
| P-3 | 点了语言按钮 | 不参与 | `setLocale` 改 state → 重渲染；写 Cookie；改 `document.documentElement.lang`；写广播键 | 无（纯客户端渲染） |
| P-4 | 点完刷新 | Cookie 命中 → 新语言 | 与 P-1 相同 | 无 |

**hydration 安全的三条硬约束**（写进 `LocaleProvider` 的 docstring，评审必查）：

1. Provider 的初值**只能**来自 props（服务端算出来的），**绝不**在 `useState` 初始化函数里读
   `document.cookie` / `navigator.language`——那会让客户端首帧与服务端 HTML 不同 → hydration 报错。
2. 组件**不得**在渲染期调用 `Date.now()`、`Math.random()`、`toLocaleString()`、`Intl.*`。
   相对时间的 `now` 一律由调用方注入；现状 `formatRelativeTime(iso, now = Date.now())` 的
   **默认参数值**就是在渲染期求值的，本轮把它改成必填参数（`describeRelativeTime(iso, now)`，见 §4.9）。
3. `useI18n()` 的**默认 context 值**是一个合法的 `en` 翻译器（不是 `null`）。这样
   `renderToStaticMarkup(<SomePanel/>)`（全仓 UI 测试的既有手法，`environment: 'node'`、无 jsdom）
   **不需要包 Provider** 就能渲染，历史测试因此不用加样板。

### 4.5 运行时 API（精确签名）

```ts
// src/i18n/types.ts
export type Locale = 'en' | 'zh-CN';
export const LOCALES: readonly Locale[];            // ['en', 'zh-CN']
export const DEFAULT_LOCALE: Locale;                // 'en'
export const LOCALE_COOKIE: string;                 // 'aragon_locale'
export const LOCALE_COOKIE_MAX_AGE_S: number;       // 31_536_000（1 年）
export type MessageParams = Record<string, string | number>;
export type Translate = (key: MessageKey, params?: MessageParams) => string;
/**
 * `base` 必须是存在 `.one` / `.other` 变体的键前缀。
 *
 * 注意这里**必须**写成带默认类型参数的泛型（`PluralBaseOf<T = MessageKey>`），
 * 不能写成 `type PluralBase = MessageKey extends `${infer B}.one` ? B : never`：
 * 条件类型只在检查类型是**裸类型参数**时才分发，直接对联合别名求值会把整个
 * 联合一次性去匹配模板 → 绝大多数成员没有 `.one` 后缀 → 结果恒为 `never`
 * （实测 `tsc --noEmit --strict`：`PluralBase extends never ? 'NEVER' : 'NOT_NEVER'`
 * 求值为 `NEVER`，于是 `plural('logs.selected', 3)` 报「不可赋值给 never」）。
 * 泛型形式下 `T` 是裸类型参数，联合成员逐个匹配，只把 `.one` 成员的前缀留下来。
 */
export type PluralBaseOf<T extends MessageKey = MessageKey> =
  T extends `${infer B}.one` ? B : never;
export type PluralTranslate = (
  base: PluralBaseOf,
  count: number,
  params?: MessageParams,
) => string;
export interface Translator {
  readonly locale: Locale;
  readonly t: Translate;
  readonly plural: PluralTranslate;
}
export interface LocaleContextValue extends Translator {
  /** 切语言：改 state + 写 Cookie + 改 <html lang> + 广播。**不**刷新页面。 */
  readonly setLocale: (next: Locale) => void;
}

// src/i18n/translate.ts
export function formatMessage(template: string, params?: MessageParams): string;
export function getMessage(locale: Locale, key: MessageKey): string;   // locale → en → key 自身
export function createTranslator(locale: Locale): Translator;
export function pluralSuffix(locale: Locale, count: number): 'one' | 'other';

// src/i18n/locale.ts（全部纯函数，无 React、无 window）
export function normalizeLocale(raw: unknown): Locale | null;
export function parseAcceptLanguage(header: string | null | undefined): Locale | null;
export interface ResolveLocaleInput { cookieValue?: string | null; acceptLanguage?: string | null }
export function resolveLocale(input: ResolveLocaleInput): Locale;
export function nextLocale(locale: Locale): Locale;
export function serializeLocaleCookie(locale: Locale, options?: { secure?: boolean }): string;
export function readLocaleFromCookieHeader(cookieHeader: string | null | undefined): Locale | null;
export interface LocaleTarget {
  lang?: string;
  /** `data-locale`：给 CSS 留一个不依赖 `lang` 大小写细节的钩子（可选，`applyLocaleToDocument` 会写）。 */
  dataset?: { locale?: string };
}
export function applyLocaleToDocument(target: LocaleTarget | null | undefined, locale: Locale): void;
export const LOCALE_SIGNAL_KEY: string;   // 'aragon-locale-signal'
export function broadcastLocale(storage: Pick<Storage,'setItem'> | null | undefined, at: number): void;

// src/i18n/LocaleProvider.tsx（'use client'）
export interface LocaleProviderProps { children: ReactNode; initialLocale?: Locale }
export function LocaleProvider(props: LocaleProviderProps): ReactNode;
export function useI18n(): LocaleContextValue;             // 无 Provider 时返回 en（默认值）
export function useOptionalI18n(): LocaleContextValue | null;  // 需要区分时用

// src/i18n/server.ts（服务端专用：客户端组件不得 import）
// **禁止**写 `import 'server-only'`：该包未安装（`node_modules/server-only` 不存在），
// 写了就是新增依赖 + build 失败，与 AC-16「零新增依赖」冲突。这条约束是 docstring 纪律，不是包。
export function resolveRequestLocale(): Promise<Locale>;   // cookies() + headers()，try/catch → DEFAULT
export function getServerTranslator(): Promise<Translator>;
```

`formatMessage` 的插值规则：

- 语法 `{name}`，`name` 匹配 `[A-Za-z0-9_]+`；`params[name]` 存在则替换为 `String(value)`；
- 未知占位符**原样保留**（便于发现漏传参数，测试断言这一点）；
- 不实现 ICU / 嵌套 / 转义（我们自己的模板，不需要 escape）；
- 一次 `replace` 走完（`/\{([A-Za-z0-9_]+)\}/g`），O(n)，无正则回溯风险。

`getMessage` 的回退链：`MESSAGES[locale][key]` → `MESSAGES.en[key]` → `key` 字符串本身。
**永不返回 `undefined`、永不抛错**（`CLAUDE.md` §五「错误显式传播」的例外要说清：词典缺键是
构建期就被类型系统挡住的事，运行期回退只是防止 `zh` 发布后补 `en` 新键的过渡期白屏）。

### 4.6 词典结构与命名（这是「下游能逐行实现」的关键）

**形状：扁平点号键（flat dotted keys），不做嵌套对象。**

理由：`keyof typeof en` 直接就是合法的 `MessageKey` 联合类型（约 900 个成员），
`t('logs.loadMore')` 有自动补全，打字错误在 `tsc --noEmit` 阶段即报错；
运行时查找就是一次 `MESSAGES[locale][key]` 哈希查找，**没有路径解析函数**、没有 `get(obj,'a.b')`
这种拿字符串拼属性的反射代码。嵌套对象需要 `Flatten<typeof en>` 之类的递归条件类型，
类型报错信息会变成一屏天书，且运行时必须写 `getByPath`。

**命名**：`<namespace>.<area>.<leaf>`，全小写 camelCase 叶子，例如

```
logs.filter.status          日志页的状态筛选标签
logs.empty.title            空状态标题
providers.pool.bulkDelete   凭证池批量删除按钮
common.actions.cancel       通用「取消」
common.time.minutesAgo      '{count} 分钟前'
```

**每个命名空间一个文件**，文件内 `export const <ns> = { … } as const;`，键**必须**以
`<ns>.` 开头（`tests/ui/i18n-dictionary.test.ts` 断言，防止键名漂到别的文件里）。

**类型约束（把「漏翻译」变成编译错误）**：

```ts
// src/i18n/messages/en/providers.ts
export const providers = {
  'providers.title': 'Providers',
  …
} as const;

// src/i18n/messages/zh-CN/providers.ts
import type { providers as EnProviders } from '../en/providers';
export const providers: Record<keyof typeof EnProviders, string> = {
  'providers.title': '服务商',
  …
};
```
少一个键 → `tsc` 报「缺少属性」；多一个键 → 报「对象字面量只能指定已知属性」；
拼错键名 → 同上。**这比任何测试都可靠**，测试只补「译了但与英文一字不差」这类语义遗漏。

**18 个命名空间**（与 §6.1 的文件表一一对应；相对时间的词归在 `common.time.*` 下，
不单开命名空间——它是全站通用词）：

| namespace | 归属界面 |
|---|---|
| `common` | 设计系统与通用词（取消/保存/删除/加载中/重试/从未/—）+ 相对时间词 `common.time.*` |
| `nav` | `NAV_ITEMS` 的 10 个 label + 10 个 hint |
| `shell` | Topbar / Sidebar / AuthGuard 外壳 / footer / 跳过导航 / 抽屉 / 语言与主题按钮 |
| `auth` | `AuthForm` / `LoginModal` / `AccessMasks` / `/login` / `messages.ts` / `validation.ts` |
| `api` | 传输层已知错误文案的展示映射（`transport.ts` 常量 → 键） |
| `meta` | 根布局 `metadata`/`generateMetadata`、`/login` 标题，以及**全部 13 个** console 页面标题（`src/app/console/layout.tsx:7` + 12 个 `page.tsx` 各自的 `export const metadata.title`，必须一起改成 `generateMetadata`，见 §6.2 row 88） |
| `overview` | `OverviewPanel` / `StatCard` / `UsageChart` |
| `logs` | `LogsPanel` / `LogTable` / `MemberLogsPanel` / `log-query.ts` |
| `keys` | `KeysPanel` / `MyKeysPanel` |
| `models` | `ModelsPanel` / `MeModelsPanel` / `models/**` / `model-copy.ts` |
| `providers` | `ProvidersPanel` / `providers/**` |
| `credentials` | `credential-*.ts` / 凭证抽屉 / 批量条 / 导入对话框 |
| `routes` | `RoutesPanel` / `routes/**` / `route-copy.ts` / `route-form.ts` |
| `users` | `UsersPanel` / `users/**` / `user-copy.ts` |
| `settings` | `SettingsPanel` / `settings/**` |
| `me` | `me-copy.ts` / `MeUsagePanel` / `MeAccountPanel` |
| `airports` | `airports/**` / `airport-copy.ts` / `node-form.ts` |
| `alerts` | `alert-webhook-form.ts` / 告警卡 |

（表按「谁用」列出，不按文件顺序；`api`/`meta` 是横向切分，其余按界面归属。）

**`nav.ts` 的两条硬约束（v2 新增，评审记录 P1-14）：**

1. `labelKey` / `hintKey` 的类型只能用 **`import type { MessageKey } from '@/i18n/types'`**。
   `nav.ts` 是**服务端可达**模块（`src/app/login/page.tsx:5` 是 server component，导入
   `sanitizeNextPath`）；写成值导入会把两份词典 + `LocaleProvider` 拖进服务端图，
   `isolatedModules: true` 下也必须显式写 `import type`。
2. 存的**必须是键**，不能是已解析的字符串：`src/components/auth/AccessMasks.tsx:27` 在
   **模块作用域**求值 `visibleNavItems({isAdmin:false, isAuthenticated:true})`，若存的是文案，
   它会在 `import` 那一刻被冻结成初始语言（这一条 v1 已隐含，v2 明写以免被「优化」回去）。

### 4.7 `*-copy.ts` 决策层改造配方（PR-1…PR-5）

本仓已有一套**很值得保留**的约定：把文案集中在 `*-copy.ts`（`me-copy.ts`、`user-copy.ts`、
`route-copy.ts`、`credential-copy.ts`、`airport-copy.ts`、`model-copy.ts`、`auth/messages.ts`），
组件只管布局。i18n **顺着这套约定改造**，而不是推翻它。每个文件按同一套 5 步走：

- **PR-1 常量 → 键常量**：`export const GUEST_MASK_TITLE = 'Sign in to view this panel'`
  → `export const GUEST_MASK_TITLE_KEY = 'shell.guestMask.title' as const;`
  （命名加 `_KEY` 后缀，调用点由 `GUEST_MASK_TITLE` 变 `t(GUEST_MASK_TITLE_KEY)`）。
  好处：**测试里 `expect(html).toContain(GUEST_MASK_TITLE)` 只需改成
  `toContain(t(GUEST_MASK_TITLE_KEY))`**，断言语义与失败信息都不变。
- **PR-2 返回句子的函数 → 收 `t` 首参**：`describeCredentialHealth(credential, now)`
  → `describeCredentialHealth(t, credential, now)`；模块内所有字面量换成 `t('…')`。
  函数仍然是纯函数（`t` 是纯函数），枚举到文案的映射改成
  `Record<Enum, MessageKey>` 常量（`STATUS_LABEL_KEYS` 之类），映射表本身可单测。
- **PR-3 枚举标签表**：`EVENT_KIND_LABELS: Record<CredentialEventKind, string>`
  → `EVENT_KIND_LABEL_KEYS: Record<CredentialEventKind, MessageKey>`，组件 `t(EVENT_KIND_LABEL_KEYS[kind])`。
  `Record<K, MessageKey>` 保证新增枚举成员时**必须**补键（编译错误），这是本轮顺带修掉的一个隐患。
- **PR-4 直接写在 JSX 里的句子**：抽到 `t('…')` 原位替换；同一句出现两次以上必须复用同一个键
  （测试无法完全覆盖，靠评审；重复键会在 §9 的 `i18n-coverage` 里表现为「某个键只被引用一次但
  文本与另一个键完全相同」的告警清单，作为软提示）。
- **PR-5 不翻译的东西**：类名、`data-*`、`role`、`href`、环境变量名、`ar-` 前缀、协议名、
  终端命令、`AragonRouter`、以及 **`api/transport.ts` 的 `SESSION_EXPIRED_MESSAGE` /
  `ADMIN_REQUIRED_MESSAGE` 常量本身**（见 §4.8）。

**逐文件的「完成定义」**：`grep` 该文件，除了 PR-5 白名单外不再出现**两个及以上英文单词**的
字符串字面量；同时 `t(` 的调用数 > 0。这条由 §9 的 `COPY_DEBT_ALLOWLIST` 机制自动化。

### 4.8 服务端文案与 API 错误口径

**决定：服务端（`src/lib/**`、Route Handler）的所有消息保持英文，不翻译。**

理由三条，都要写进 README §15：

1. 这些字符串是**协议的一部分**：`/api/**` 的错误体同时被 curl 脚本、集成测试、外部客户端消费；
   按请求语言改变文案等于让同一状态码有多种 body，破坏契约（`README` §6/§7 的 curl 示例就断言了
   具体英文串）。
2. 服务端**不知道**用户的语言也不该知道：语言是设备偏好（Cookie），在 API 层解析 Cookie 会把
   「人类界面偏好」泄露进机器接口的语义里。
3. 现成的降本方案：**客户端有映射层**。`src/components/console/api/transport.ts` 的已知失败
   情形（401 会话过期、403 管理员权限、429 限流、网络不可达）在 UI 侧统一走
   `src/components/console/api-error-copy.ts`（新增，见 §6）：
   ```ts
   // 必须从 barrel 导入：`@/components/console/api/transport` 这种深路径会被
   // tests/ui/pages.test.ts:909-918 的「no caller reaches a block file」判红。
   import { ADMIN_REQUIRED_MESSAGE, SESSION_EXPIRED_MESSAGE } from '@/components/console/api';

   export function localizeApiError(t: Translate, message: string): string {
     if (message === SESSION_EXPIRED_MESSAGE) return t('api.sessionExpired');
     if (message === ADMIN_REQUIRED_MESSAGE) return t('api.adminRequired');
     return message;   // 未知/上游透传的消息原样显示
   }
   ```
   `localizeApiError` 用**字符串全等**匹配两个已知常量（不用 `includes`，避免把上游返回的
   `"your session has expired"` 之类误伤），并有一条测试逐个常量断言「每一个导出的消息常量
   都在映射表里」（AC-8）。
4. **残留**：上游错误体、`describeApiFailure` 拼出的未知服务端消息在中文界面里仍是英文。
   这是**已知并接受的残留**，登记在 §10 R-4，并在 README §15「已知限制」里写明。

### 4.9 数字与时间

**不引入 `Intl`。** `src/components/console/format.ts` 文件头已经写明理由：「the console must render
identical output on every machine (and in tests), and a page that formats a number differently after
hydration is a React hydration error」。这条理由在本轮**依然成立**，我们不去动它，
只把**词**从函数里搬出来：

```ts
// format.ts（改）
export type RelativeTimeBucket =
  | { readonly kind: 'never' }
  | { readonly kind: 'now' }
  | { readonly kind: 'minutes'; readonly value: number }
  | { readonly kind: 'hours'; readonly value: number }
  | { readonly kind: 'days'; readonly value: number }
  | { readonly kind: 'absolute'; readonly iso: string };

/** 只做判断，不产出任何自然语言。`now` 必须显式传入。 */
export function describeRelativeTime(iso: string | null | undefined, now: number): RelativeTimeBucket;
```

```ts
// src/components/console/time-copy.ts（新增，约 30 行）
export function formatRelativeIn(t: Translate, iso: string | null | undefined, now: number): string;
// bucket → t('common.time.justNow') / t('common.time.minutesAgo', {count}) / … / formatDateTimeShort(iso)
```

#### 4.9.1 `now` 注入收口（v2 新增，评审记录 P1-8）

§4.4 第 2 条把「渲染期不得求值 `Date.now()`」写成硬约束，但 v1 只改 `format.ts` 一个函数，
并称「10 个调用点」。实测**12 个调用点 / 10 个文件**，且还有另外 4 个同型默认值 + 1 处渲染期直调。
按 v1 的清单执行，**它自己声明的不变量达不到**。收口清单如下，一条不许漏：

| # | 位置 | 现状 | 处置 |
|---|---|---|---|
| 1 | `format.ts:94` | `formatRelativeTime(iso, now = Date.now())` | 改 `describeRelativeTime(iso, now)`，**去掉默认值** |
| 2 | `KeysPanel.tsx:181` | `formatRelativeTime(row.lastUsedAt)`（单参） | 传 `now`（来自 `useNow()`） |
| 3 | `MyKeysPanel.tsx:463` | 同上 | 同上 |
| 4 | `me/MeAccountPanel.tsx:257` | 同上 | 同上 |
| 5 | `airports/airport-copy.ts:258` | `relativeTime(iso, now = Date.now())` | 去掉默认值，`now` 变必填 |
| 6 | `airports/airport-copy.ts:265` / `:324` | 另两个 `now = Date.now()` 默认值 | 同上 |
| 7 | `routes/route-copy.ts:226` | `describeRouteUpdatedAgo(route, now = Date.now())` | 同上 |
| 8 | `settings/AlertWebhookCard.tsx:277` | 渲染期直接 `Date.now()` | 改从 `useNow()` 取 |

**唯一的 `now` 来源**：把 `src/components/console/providers/use-pool-controller.ts:35` 里已有的
`useNow(intervalMs)`（`useState(() => Date.now())` + `setInterval`）提升为
`src/components/console/use-now.ts`，全壳复用；`use-pool-controller.ts` 改为从那里导入
（**不新增第二份实现**，`CLAUDE.md` §六「一个函数只做一件事」）。

- 为什么不在渲染期直调：客户端渲染的今天它多半无害，但**这是不可测的**——一旦某块面板将来
  变成 SSR（或测试用 `renderToStaticMarkup` 断言时间文案），两种环境就会给出不同字符串。
  本轮把规则统一成「`now` 由调用方给」，代价是 8 个文件的小改动，换来一条**可断言**的不变量。
- `now` 一旦必填，`format.test.ts` 与各 `-copy.test.ts` 的现有期望值不变（它们本来就把 `NOW`
  作为第二参传进去，例如 `tests/ui/airports-copy.test.ts:282` `relativeTime(null, NOW)`），
  所以 AC-10 的「英文输出与今天逐字相同」仍然成立。

- `formatNumber` / `formatCompactNumber` / `formatPercent` / `formatLatency` / `formatDateTime*`
  **完全不变**（逗号千分位在中文里同样正确；`k`/`M` 后缀保持原样）。
- **刻意不做**「中文用万/亿」：会让同一条用量在两种语言下**位数看起来不同**（`1.2万` vs `12k`），
  表格里容易误读，`README` 之外也无收益。登记为 §12 的否决项。
- 单位 `ms`/`s` 保持英文（`87 ms` 在中文界面同样可读，且它是**数据**不是文案）。
- 时间戳统一 `YYYY-MM-DD HH:mm:ss`，两种语言一致。

### 4.10 CJK 排版（「优雅、顶级」的可见部分）

`src/app/globals.css` 增补（放在 `@layer base` 内、`.light` 块之后）。
**注释必须写英文**：本仓全部代码注释是英文，且 `tests/ui/pages.test.ts:210-218` 的 CJK 用例
把 `app/globals.css` 也在扫描范围内（`/[\u4e00-\u9fff]/` 一命中即红），中文注释会让既有测试第一天就变红
（评审记录 P0-3）。

```css
/* CJK body copy needs more leading than Latin; tighten tracking or Han glyphs drift apart. */
html[lang^='zh'] body {
  line-height: 1.7;
  letter-spacing: 0.01em;
}
/* `.label-caps` uses 0.08em for small all-caps Latin; Han has no caps, 0.08em only looks loose. */
html[lang^='zh'] .label-caps {
  letter-spacing: 0.04em;
}
/* Monospace squeezes Han into squares; keep the mono stack for Latin, add CJK families after it. */
html[lang^='zh'] .mono {
  font-family:
    ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono',
    'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', monospace;
}
```

> 不要引入 `var(--font-cjk-stack, inherit)` 这类**未定义的 token**（v1 写过一版）：变量在
> `globals.css` / `tailwind.config.ts` 里都没有定义，整条规则会退化成 `inherit`（等于没写），
> 还留下悬空 token，违反 `CLAUDE.md` §四「禁止僵尸代码」。字体家族直接写死在这两处，
> 与下面的字体栈保持同一份顺序。

字体栈扩展（`globals.css` 的 `body` 与 `tailwind.config.ts` 的 `fontFamily.sans` 两处**同步**）：
在 `'Noto Sans'` 之后追加 `'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC'`。
仍然是**系统字体**（`tests/ui/tokens.test.ts` 的 `uses a system font stack, never a web font` 要求
`font-family:` 以 `-apple-system` 开头，追加在后不破坏该断言；不得引入 `@font-face` 或
`next/font`）。

---

## 5. Header 交互与视觉规格（R-2 / R-3 的落地）

### 5.1 现状为什么「不像 Sign out」

`src/components/console/Topbar.tsx` 的右侧动作区（`:92`）里，两个控件的几何规格是：

| 属性 | `ThemeToggle`（现状） | `Sign out`（现状） | 差异 |
|---|---|---|---|
| 高度 | `h-9`（36px） | `h-8`（32px，`SIZES.sm`） | 4px，肉眼可见地不齐 |
| 宽度 | `w-9`（正方形） | `px-3` + 文本自适应 | 一个是方块，一个是胶囊 |
| 边框 | `border border-border`（**实线可见**） | `border border-transparent` | 一个像输入框，一个像菜单项 |
| 底色 | `bg-surface-2`（**常驻填充**） | `bg-transparent`（hover 才填） | 视觉重量完全不同 |
| 字号 | 无（纯图标） | `text-xs` + 图标 14px | 一个有文字、一个没有 |
| 图标 | 16px | 14px | 2px |
| 圆角 | `rounded-md`（6px） | `rounded-md`（6px） | 一致 ✅（唯一已经一样的一项） |

**用户说的「需要调整为和 Sign out 基本上差不多」，精确含义就是把这六处收敛掉**，
而不是换颜色或换图标。

### 5.2 目标形态

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│  █  Overview                              [ ☀ 亮色 ] [ 文A EN ] │ Ada  [管理员]  [ ⏻ 退出登录 ] │
│     Traffic, latency and errors → 流量、延迟与错误                                     │
└──────────────────────────────────────────────────────────────────────────────────────┘
   品牌  当前分区标题（+ hint）              偏好区（设备级）   分隔线   身份区   终端动作
```

- **顺序固定**：`主题 → 语言 → 分隔线 → 身份（名字 + 角色徽章）→ 退出登录`。
- **为什么分隔线**：两个切换是「这台设备长什么样」，身份与退出是「你是谁、要走了」。
  一条 1px 竖线是这类控制台（Vercel / Linear / Supabase）的通用做法，成本一次 `<span>`。
- **为什么退出登录仍在最右**：破坏性/终结性动作用户肌肉记忆在最外侧；语言按钮进的是同一个
  `flex shrink-0 items-center gap-2` 容器（`Topbar.tsx:92`），不移动 Sign out。

### 5.3 精确规格表（实现照抄）

| 项 | 主题按钮 | 语言按钮 | 退出登录（不改） |
|---|---|---|---|
| 组件 | `<Button>` | `<Button>` | `<Button>` |
| `variant` | `ghost`（`HEADER_ACTION_VARIANT`） | 同 | 同 |
| `size` | `sm`（`HEADER_ACTION_SIZE`） | 同 | 同 |
| 结果尺寸 | `h-8 px-3 text-xs gap-1.5 rounded-md` | 同 | 同 |
| 图标 | 目标主题的图标：暗色 → `Sun`，亮色 → `Moon`；`size={14}` | `Languages`，`size={14}` | `LogOut`，`size={14}` |
| 视觉文字 | 目标主题：当前暗色 → `Light`/`亮色`；当前亮色 → `Dark`/`暗色` | 目标语言：当前英文 → `中文`；当前中文 → `EN` | `Sign out` / `退出登录` |
| `aria-label` | `Switch to dark theme` / `切换到暗色主题`（与可见文字指向同一个动作） | `Switch to Chinese (中文)` / `切换到英文 (English)` | `Sign out` / `退出登录`（沿用文本） |
| `title` | 同 `aria-label` | 同 `aria-label` | 同 |
| `lang` 属性 | 无（词属于当前语言） | 有：`lang="zh-CN"` 或 `lang="en"`（**让屏幕阅读器用对语言读那个词**） | 无 |
| `aria-pressed` | **不加**（见 5.6） | **不加** | 不加 |
| `loading` / `loadingLabel` | 无（同步切换） | 无（同步切换） | `loading={signingOut}`、`loadingLabel`（已有） |
| 点击行为 | `applyTheme` + `persistTheme`（已有逻辑不变） | `setLocale(nextLocale(locale))` | 已有 |

**三个按钮必须共用同一份常量**，新增 `src/components/console/header-actions.ts`：

```ts
/** Header 里每个动作按钮都从这里取几何规格，绝不各写一套（AC-11 钉住）。 */
export const HEADER_ACTION_VARIANT = 'ghost' as const;
export const HEADER_ACTION_SIZE = 'sm' as const;
export const HEADER_ACTION_ICON_SIZE = 14;
/** 偏好区与身份区之间的 1px 竖线；`aria-hidden`，纯装饰。 */
export const HEADER_DIVIDER_CLASS = 'hidden h-4 w-px shrink-0 bg-border sm:block';
```

`ThemeToggle.tsx` 里那段 `inline-flex h-9 w-9 … rounded-md border border-border bg-surface-2 text-muted`
**整段删除**（它是「不像 Sign out」的唯一来源，留着就一定会被复制粘贴）。

### 5.4 组件结构与文件

- `src/components/console/LocaleToggle.tsx`（**新增**，`'use client'`，约 45 行）：
  ```tsx
  export interface LocaleToggleProps { className?: string }
  export function LocaleToggle({ className }: LocaleToggleProps): ReactNode;
  ```
  行为（精确到行）：
  ```tsx
  const { locale, t, setLocale } = useI18n();
  const target = nextLocale(locale);                     // 'en' ↔ 'zh-CN'
  const label = target === 'zh-CN' ? t('shell.locale.toZh') : t('shell.locale.toEn');
  const action = target === 'zh-CN' ? t('shell.locale.toZhAria') : t('shell.locale.toEnAria');
  <Button
    variant={HEADER_ACTION_VARIANT}
    size={HEADER_ACTION_SIZE}
    className={className}
    aria-label={action}
    title={action}
    leftIcon={<Languages size={HEADER_ACTION_ICON_SIZE} aria-hidden="true" />}
    onClick={() => { setLocale(target); }}
  >
    <span lang={target}>{label}</span>
  </Button>
  ```
  `lang` 直接写目标 locale（`'zh-CN'` / `'en'`），因为 `label` 用的就是那种语言的自称。
- `src/components/console/ThemeToggle.tsx`（**改**）：保留 `storage` 事件监听与 `toggle`
  的既有逻辑（`theme.ts` 一行不动），只换外壳；`className` prop 保留（外部传入能力不破坏）。
  **同时删除 `mounted` / `setMounted`**（`:25`、`:31`）：它唯一的消费者是 `:78` 的 `sr-only`
  文本，而 §5.6 第 4 条要求删掉那段，留着就是死状态（`CLAUDE.md` §四）。
- `src/components/console/Topbar.tsx`（**改**）：`<ThemeToggle /> <LocaleToggle /> <Divider />`，
  并把 `Sign out` 的 `variant/size/leftIcon` 改成引用 `header-actions.ts` 常量。
- **不加下拉菜单、不加语言列表**：只有两种语言，一个按钮一次点击是最短路径；列表要多两次
  交互、多一个可用性失败点。

### 5.5 响应式与溢出

- Header 是 `h-14 … justify-between gap-3 px-4`（`Topbar.tsx:15`），左侧标题块已经 `min-w-0`
  + `truncate`，所以**多余宽度由标题让出**，动作区 `shrink-0` 不被压缩。
- 360px 视口的最坏情形（中文）：品牌 20 + 间距 + 标题（可压到 ~0）+ `亮色`(~60) + `EN`(~52)
  + 分隔线 + `退出登录`(~88) ≈ 250px，标题仍有约 100px。**因此不做移动端图标化**——
  一旦在小屏把文字藏掉，就不再「和 Sign out 一样」了，而 Sign out 的文字是必须保留的。
  （上面这串像素是**估算，不是断言**：机器校验不了像素，评审只认「不做移动端图标化、
  动作区 `shrink-0`、标题让出宽度」这三个结论；`< sm` 断点下的真实表现由 §9.1 的手工项复核。）
- `< sm` 时已有的规则不变：身份区（名字 + 角色徽章）隐藏（`hidden … sm:flex`）。
- 分隔线 `< sm` 隐藏（`hidden … sm:block`），因为小屏上方没有身份区需要分隔。

### 5.6 可访问性决策（写清理由，评审必看）

1. **去掉 `aria-pressed`**（现状 `ThemeToggle.tsx:65` 有 `aria-pressed={theme === 'light'}`）。
   `aria-pressed` 表达「这个按钮是一个按下的开关」，而本轮按钮的可见文字是**目标态**
   （`Light` 表示「点了变亮色」）。若同时存在 `aria-pressed={false}` 与文字 `Light`，
   屏幕阅读器会读出「Light，未按下」——语义打架。改为普通按钮 + 动作型 `aria-label`，
   是 WCAG 4.1.2 更稳的写法。
2. **`lang` 属性**：语言按钮上的 `中文` / `EN` 是**另一种语言**的词，加 `lang` 让朗读引擎换口音；
   这是「顶级」细节里最容易被漏掉的一条。
3. **键盘与焦点**：沿用 `Button` 的 `focus-visible:outline-2 outline-offset-2 outline-brand`，
   不需要额外代码；两个按钮都在 Tab 序列里，顺序 = DOM 顺序 = 视觉顺序。
4. **`sr-only` 冗余去掉**：现状 `ThemeToggle` 有一段 `Current theme: dark. …` 的 `sr-only`；
   改成有文字标签后，`aria-label` + 可见文字已经说全，再留会重复播报。
   **连带删除 `mounted` / `setMounted`**（`ThemeToggle.tsx:25`、`:31`）——它是那段文本的唯一
   消费者，删文本不删状态就是死状态。`storage` 事件监听、`toggle` 回调、`applyTheme` /
   `persistTheme` 调用一律保留。
5. **不加速捷键**：`Ctrl+Shift+L` 之类需要全局监听 + 冲突管理，收益低；登记为 §13 的后续项。

### 5.7 按钮文案（两语言，直接照抄）

| 键 | en | zh-CN |
|---|---|---|
| `shell.theme.toLight` | `Light` | `亮色` |
| `shell.theme.toDark` | `Dark` | `暗色` |
| `shell.theme.toLightAria` | `Switch to light theme` | `切换到亮色主题` |
| `shell.theme.toDarkAria` | `Switch to dark theme` | `切换到暗色主题` |
| `shell.locale.toZh` | `中文` | `中文` |
| `shell.locale.toEn` | `EN` | `EN` |
| `shell.locale.toZhAria` | `Switch to Chinese (中文)` | `切换到中文` |
| `shell.locale.toEnAria` | `Switch to English (English)` | `切换到英文 (English)` |

> 注意 `shell.locale.toZh` / `toEn` 是 §3.2 第 9 条登记的**不翻译键**：两种语言下取值相同，
> 因为它们显示的是「对方语言的自称」。

### 5.8 Header 文案清单（12 条，实现与测试的共同依据）

v1 只写了 `Sign out` / `Signing out` / `Signed out` 三条，漏掉的正是「一看就会忘、翻完还有英文」的那几条
（评审记录 P1-1 / P1-2）。`Topbar.tsx` 里**每一处**用户可见文本如下，一条都不许留英文：

| 位置 | 现状（`Topbar.tsx`） | 键 | en（逐字节不变） | zh-CN |
|---|---|---|---|---|
| 移动端菜单按钮 `aria-label` | `:68` | `shell.nav.open` | `Open navigation` | `打开导航` |
| 分区标题 | `:85` `{item.label}` | `nav.*` 的 `labelKey`（§4.6） | `Overview` … | `概览` … |
| 分区副标题 | `:88` `{item.hint}` | `nav.*` 的 `hintKey` | `Traffic, latency and errors` … | `流量、延迟与错误` … |
| 越权提示徽章 | `:86` `<Badge>Admin only</Badge>` | `shell.badge.adminOnly` | `Admin only` | `仅管理员` |
| 载入中的 `sr-only` | `:97` | `shell.session.checking` | `Checking your session` | `正在检查登录状态` |
| 角色徽章 | `:106` `{auth.user.role}`（裸 `admin`/`member`） | `shell.role.admin` / `shell.role.member` | `admin` / `member` | `管理员` / `成员` |
| 登出按钮文字 | `:117` | `shell.signOut` | `Sign out` | `退出登录` |
| 登出中 `loadingLabel` | `:114` | `shell.signingOut` | `Signing out` | `正在退出…` |
| 登出成功 toast | `:56` | `shell.signedOutToast` | `Signed out` | `已退出登录` |
| 访客登录按钮 | `:129` | `shell.signIn` | `Sign in` | `登录` |
| 主题按钮 4 键 | `ThemeToggle` | `shell.theme.*` | 见 §5.7 | 见 §5.7 |
| 语言按钮 4 键 | `LocaleToggle`（新增） | `shell.locale.*` | 见 §5.7 | 见 §5.7 |

**两条硬约束（v2 新增）：**

1. **角色徽章的字必须来自词典**，不许再渲染 `/api/auth/session` 返回的原始枚举
   （`admin`/`member` 是**协议值**，不是文案）。§3.1 的词表已经规定徽章显示「管理员 / 成员」。
2. 这 12 条里有 **5 条是单词或短语**（`admin`、`member`、`Admin only`、`Sign in`、`Sign out`），
   §9.3 的「两个及以上英文单词」正则在结构上抓不到它们。因此 `tests/ui/i18n-shell.test.tsx` 与
   `tests/ui/header-actions.test.tsx` 的英文残片黑名单**必须显式包含**
   `admin`、`member`、`Admin only`、`Open navigation`、`Checking your session`（AC-19）。

> 语言按钮自身那 4 个键（`shell.locale.toZh/toEn/toZhAria/toEnAria`）在 §5.7 已给，这里不重复；
> 但注意 `toZh`/`toEn` 是**不翻译键**，黑名单里**不能**含 `中文` / `EN`（它们在任何语言下都该出现）。

---

## 6. 文件 / 模块改动计划

### 6.1 新增文件

| # | 文件 | 意图（一句话） | 约行数 |
|---|---|---|---|
| 1 | `src/i18n/types.ts` | Locale 联合、常量、`MessageKey` 再导出、`Translate`/`Translator`/`LocaleContextValue` 类型。 | 55 |
| 2 | `src/i18n/translate.ts` | `formatMessage` 插值、`getMessage` 三级回退、`createTranslator`、`pluralSuffix`。 | 90 |
| 3 | `src/i18n/locale.ts` | 全部纯决策：`normalizeLocale`/`parseAcceptLanguage`/`resolveLocale`/`nextLocale`/Cookie 序列化与读取/`applyLocaleToDocument`/广播键。 | 150 |
| 4 | `src/i18n/LocaleProvider.tsx` | Context + Provider（初值只来自 props）+ `useI18n`/`useOptionalI18n`（默认值 = en 翻译器）+ 跨标签页 signal 监听 + 写 Cookie/`lang`。 | 120 |
| 5 | `src/i18n/server.ts` | `resolveRequestLocale()`（`cookies()`+`headers()`，异常回落 `en`）、`getServerTranslator()`。 | 45 |
| 6 | `src/i18n/index.ts` | barrel：只导出客户端安全的名字，**不**导出 `server.ts`。 | 25 |
| 7 | `src/i18n/messages/index.ts` | `MESSAGES` 汇总 + `MessageKey` 再导出。 | 30 |
| 8 | `src/i18n/messages/en/index.ts` | 18 个命名空间合并成 `en`，`export type MessageKey = keyof typeof en`。 | 40 |
| 9-26 | `src/i18n/messages/en/<ns>.ts` × 18 | 英文原文，**逐字节沿用今天的字面量**。 | 20–200 each |
| 27 | `src/i18n/messages/zh-CN/index.ts` | `export const zhCN: Record<MessageKey, string>` 合并。 | 40 |
| 28-45 | `src/i18n/messages/zh-CN/<ns>.ts` × 18 | 中文译文，`Record<keyof typeof en.<ns>, string>` 类型约束。 | 20–210 each |
| 46 | `src/components/console/header-actions.ts` | 三个按钮共用的 variant/size/icon-size 常量 + 分隔线类名。 | 20 |
| 47 | `src/components/console/LocaleToggle.tsx` | Header 语言按钮（目标语言标签 + `lang` 属性 + 动作型 `aria-label`）。 | 45 |
| 48 | `src/components/console/time-copy.ts` | `formatRelativeIn(t, iso, now)`：把相对时间桶翻成词。 | 30 |
| 49 | `src/components/console/api-error-copy.ts` | `localizeApiError(t, message)`：两个已知传输常量 → 键。 | 30 |
| 50 | `tests/ui/i18n-locale.test.ts` | locale 全部纯函数（含 Accept-Language 表驱动 16 例）。 | 240 |
| 51 | `tests/ui/i18n-dictionary.test.ts` | 键对齐、不译白名单、命名空间前缀、空值、zh 中是否含 CJK。 | 150 |
| 52 | `tests/ui/i18n-runtime.test.ts` | 插值、回退链、`plural`、无 Provider 时 `useI18n()` 的默认值。 | 120 |
| 53 | `tests/ui/i18n-coverage.test.ts` | 按 §9.3(a) 的扫描范围做 CJK 白名单 + `COPY_DEBT_ALLOWLIST` + `PERMANENT_ENGLISH_ALLOWLIST` + 每个键至少被引用一次。 | 180 |
| 54 | `tests/ui/header-actions.test.tsx` | 三个按钮几何规格一致、目标态文案**与目标态图标**、`lang` 属性、分隔线、`aria-pressed` 已移除、`mounted` 已删；**§5.8 的 12 条 Header 文案在 `zh-CN` 下零英文残片（含 `admin`/`member`/`Admin only` 这类单词）**；`src/components/ui/**` 的默认标签在 zh 下为中文；`<html>` 仍带 `suppressHydrationWarning`。 | 170 |
| 55 | `tests/ui/i18n-shell.test.tsx` | 访客/成员/管理员三种外壳在 `zh-CN` 下的渲染（无英文残片清单）。 | 160 |
| 56 | `tests/ui/support/i18n.ts` | 测试辅助：`en = createTranslator('en')`、`zh = createTranslator('zh-CN')`、`renderWithLocale()`。 | 40 |

**补记（v2 评审新增，不占编号）**：`src/components/console/use-now.ts`（约 20 行）——把
`providers/use-pool-controller.ts:35` 的 `useNow(intervalMs)` 提升为全壳共用，成为「渲染期唯一的
`now` 来源」（§4.9.1）。为避免打乱 57–88 这段已经引用的编号，本行不参与排序。

### 6.2 修改文件

| # | 文件 | 意图 |
|---|---|---|
| 57 | `src/app/layout.tsx` | 改 `async`；读 locale；`<html lang={locale}>`；`LocaleProvider initialLocale`；`metadata` → `generateMetadata`（用 `meta.*` 键）；`THEME_BOOT_SCRIPT` 与图标注释原样保留。**逐属性核对**：`lang={locale}`、`className="dark"`、**`suppressHydrationWarning` 必须保留**（`src/app/layout.tsx:94`，全仓零测试断言它，删掉会静默引入 hydration 警告）、`<head>` 内脚本那一层的 `suppressHydrationWarning` 也保留；`viewport` 导出不动。 |
| 58 | `src/app/login/page.tsx` | `getServerTranslator()` 取文案；底部说明句与 `metadata.title` 走词典（该页已是 `force-dynamic`，无额外代价）。 |
| 59 | `src/app/console/layout.tsx` | `metadata` → `generateMetadata`（`meta.console.title`）。**注意该布局会随根布局一起从静态转动态**（现在 `:6-8` 没有 `dynamic` 导出）；与 row 58 的「无额外代价」成对理解，风险见 §10 R-1。 |
| 60 | `src/components/console/Topbar.tsx` | 插入 `<LocaleToggle/>` + 分隔线；Sign out 改用 `header-actions.ts` 常量；**按 §5.8 的 12 条清单逐条键化**：`aria-label="Open navigation"`（`:68`）、`Admin only` 徽章（`:86`）、`sr-only` "Checking your session"（`:97`）、角色徽章 `{auth.user.role}` → `t(ROLE_LABEL_KEYS[role])`（`:106`）、`Sign in`（`:129`）、`Sign out`（`:117`）、`loadingLabel="Signing out"`（`:114`）、`Signed out` toast（`:56`）、标题/hint 从 `labelKey/hintKey` 解（`:85`、`:88`）。 |
| 61 | `src/components/console/ThemeToggle.tsx` | 换成 `Button ghost/sm` + 目标态文字 + 目标态图标（暗色→`Sun`、亮色→`Moon`）+ 动作型 `aria-label`，删自绘方框、`aria-pressed`、`sr-only`，**并删 `mounted`/`setMounted`**（`:25`、`:31`，删 `sr-only` 后它没有消费者）。 |
| 62 | `src/components/console/Sidebar.tsx` | `Relay console`、`Platform`、`Relay`、`/api/v1` 说明、访客提示、`Admin` 徽章、**`aria-label="Console sections"`（`:39`，`tests/ui/member-shell.test.tsx:155`/`:178` 直接断言该串）** 全部走 `shell.*`；label 走 `t(item.labelKey)`。 |
| 63 | `src/components/console/nav.ts` | `NavItem.label/hint` → `labelKey/hintKey: MessageKey`，**类型必须 `import type { MessageKey } from '@/i18n/types'`（禁止值导入，见 §4.6 的硬约束）**；模块 docstring 去掉「English only」改为「copy 由 `src/i18n` 提供」。 |
| 64 | `src/components/console/AuthGuard.tsx` | 跳过导航、`Console navigation`、`Checking your session`、`Signed out` toast、footer 说明句走 `shell.*`/`common.*`。 |
| 65 | `src/components/console/format.ts` | `formatRelativeTime` → `describeRelativeTime(iso, now)`（返回桶，不产词，**去掉 `Date.now()` 默认值**）；其余函数不动。`airports/airport-copy.ts`（`:258`/`:265`/`:324`）与 `routes/route-copy.ts`（`:226`）的 `now = Date.now()` 默认值同步去掉；`KeysPanel.tsx:181`、`MyKeysPanel.tsx:463`、`me/MeAccountPanel.tsx:257` 改为传 `now`；`settings/AlertWebhookCard.tsx:277` 改从 `useNow()` 取。完整清单见 §4.9.1。 |
| 66 | `src/components/auth/messages.ts` | 全部常量改成 `*_KEY: MessageKey`（PR-1）；文件头注释改写。 |
| 67 | `src/components/auth/validation.ts` | 校验消息改成键：返回 `MessageKey`（`validateUsernameInput` 等签名从 `string \| null` 变 `MessageKey \| null`），组件侧 `t()` 渲染。 |
| 68 | `src/components/auth/auth-submit.ts` | `describeAuthFailure(error, mode, t)` 收 `t`；`AuthSubmitDeps` 增加 `t`（或整函数增加形参，注意 ≤ 5 形参上限）。 |
| 69 | `src/components/auth/AuthForm.tsx` | 标签/提示/按钮/错误全部 `t()`；`useI18n()`。 |
| 70 | `src/components/auth/LoginModal.tsx` | 标题/关闭按钮 `aria-label` 走 `auth.*`。 |
| 71 | `src/components/auth/AccessMasks.tsx` | 两张遮罩的标题/正文/动作/「对你开放的页面」列表 `t()`；列表项用 `t(item.labelKey)`；**两处内联字面量也要处理**：`loadingLabel="Signing out"`（`:195`）与 `Sign out`（`:197`）——它们既不在 `messages.ts` 常量里，row 60 也管不到（row 60 只管 Topbar 的同名文案）；角色徽章 `{user.role}`（`:187`）同样按 `shell.role.*` 渲染。 |
| 72 | `src/components/auth/CaptchaField.tsx` / `PasswordField.tsx` | 「换一张」「显示密码」等 `aria-label`/`title` 走 `auth.*`。 |
| 73 | `src/app/globals.css` | §4.10 的 CJK 排版三条 + 字体栈追加 CJK 家族。**注释一律英文**（`tests/ui/pages.test.ts:210-218` 的 CJK 用例把 `app/globals.css` 也扫，中文注释会当场变红，见评审记录 P0-3）。 |
| 74 | `tailwind.config.ts` | `fontFamily.sans` 追加同样的 CJK 家族（与 73 同步）。 |
| 75 | `src/components/console/*Panel.tsx` + 各子目录（约 110 个文件） | 按 WP-4/5/6 分批：PR-1…PR-5 配方逐文件迁移。 |
| 76 | `README.md` | 新增 `## 15. 界面语言与中英双语（i18n）`（做什么/不做什么/如何加一门语言/已知限制），并在 `## 目录` 加一行。**改动 README 行数后必须同步 index 里记录的行数**（见 row 77）。 |
| 77 | `.claude-index/index.md` | 同步 `src/i18n/`、`header-actions.ts`、`LocaleToggle.tsx`、`use-now.ts`、新面板命名空间（由 docs-sync 包执行）；**并按 `README.split('\n').length - (README.endsWith('\n') ? 1 : 0)` 的口径把 `README.md` 的行数从 2088 更新为新值**——`tests/users-admin-ui/readme-contract.test.ts:708-711` 断言 index 记的正是这个精确数字（评审记录 P1-12）。 |
| 78 | `.claude-index/config.md` | 债务登记：`src/i18n/messages/en/*.ts` 与 `zh-CN/*.ts` 若超 400 行建议值时登记（预期最大 210 行，**预计无需新增登记**；若实现后超了必须登记）。 |
| 79 | `tests/ui/pages.test.ts` | KPI 标签断言改成键；`Load more`/`Read-only`/`This is the only time…` 等**源码文本**断言改成键断言；CJK 护栏改成白名单版（§9.3）；**并把 `SOURCE_GRAPH_FILES`（`:470-474`）从 `lib`+`components`+`app` 扩到 `src/i18n`**——否则 `:909-932` 的「no caller reaches a block file」与 `:934` 的「全图无环」对新文件静默失效（评审记录 P1-9）。 |
| 80 | `tests/ui/theme.test.ts` | nav 断言改用 `labelKey` + `en()`；新增 `nextLocale`/`resolveLocale` 冒烟（细节在 `i18n-locale.test.ts`）。 |
| 81 | `tests/ui/format.test.ts` | `formatRelativeTime` → `describeRelativeTime` + `formatRelativeIn(en(), …)`（英文期望值不变）。 |
| 82 | `tests/ui/tier-nav.test.ts`、`tests/ui/airports-nav.test.ts`、`tests/ui/model-routes-shell.test.tsx`、`tests/ui/model-routes-ui.test.tsx`、`tests/ui/member-shell.test.tsx`、`tests/ui/users-panel.test.tsx`、`tests/users-admin-ui/users-shell-access.test.tsx` | `item.label`/`item.hint` 断言改为 `en()(item.labelKey)`（语义不变）。 |
| 83 | `tests/ui/tier-ui-render.test.tsx`、`tests/ui/me-models-boundary.test.tsx`、`tests/ui/users-panel.test.tsx`、`tests/ui/auth-flow.test.tsx`、`tests/ui/member-panels.test.tsx`、`tests/users-admin-ui/readme-contract.test.ts`、**`tests/ui/member-shell.test.tsx`、`tests/ui/model-routes-shell.test.tsx`、`tests/users-admin-ui/users-shell-access.test.tsx`** | 导入的文案常量改成 `*_KEY` + `en()` 渲染后比较。**后三个是 v2 补的**（评审记录 P1-6）：它们同样 `import { ADMIN_REQUIRED_TITLE, … } from '@/components/auth/messages'`（`member-shell.test.tsx:38-41`、`model-routes-shell.test.tsx:24-26`、`users-shell-access.test.tsx:32-34`），row 82 只覆盖了它们的 `item.label` 断言。**另外 `member-shell.test.tsx:311`（`toContain('This page manages the whole instance')`）与 `:321-325`（`toBe('Administrator access required')` 等字面值断言）必须改成 `en()(…_KEY)` 求值后比较**——否则 `toContain(undefined)` 直接抛。 |
| 84 | `tests/ui/import-dialog.test.tsx`、`tests/ui/credential-*.test.*`、`tests/ui/alert-webhook-card.test.tsx`、`tests/ui/airports-*.test.*`、`tests/ui/member-panels.test.tsx`、**`tests/ui/providers-panel-pool.test.tsx`（`:32` 导 `ADD_PROVIDER_KEY_HINT`，`:129` `toContain(ADD_PROVIDER_KEY_HINT)`）、`tests/ui/model-routes-copy.test.ts`（`:44-56` 导 13 个 `route-copy` 函数）、`tests/ui/tier-client.test.ts`（`:35` 导 `describeModelFailure`）** | `-copy.ts` 里收 `t` 的函数改成传 `en()`；纯决策函数（`mergeUserPages` 等）不动。**v2 补的机械步骤**：动 PR-1/PR-2 之前先跑 `grep -rn "components/\(console/\)\?[a-z-]*\(-copy\|messages\)'" tests/`，把每条命中逐个登记，避免再漏第 4 个文件。 |
| 85 | `tests/users-admin-ui/users-theme-tokens.test.ts` | 把新增的 **`LocaleToggle.tsx`、`header-actions.ts`、`use-now.ts`** 纳入 token 扫描清单（禁止 stock palette / hex / `dark:`）。**不要把整个 `src/i18n/**` 塞进去**：v1 这么写过，但该测试的 `accountSurfaceFiles()` 用 `readdirSync` + `statSync().isFile()` 枚举（非递归），词典目录既不是视觉表面、也扫不到，塞进去只会制造一条虚假的「已覆盖」。 |
| 86 | `tests/ui/vitest.config.ts` | **不改**（`tests/ui/**` 与 `tests/users-admin-ui/**` 已被 include）。仅当新增测试放别处才需要动。 |
| **87** | `src/components/ui/{Spinner,Button,Toast,Modal,CopyButton,Table,Switch}.tsx` | **设计系统的默认标签键化（v2 新增，评审记录 P1-3）**：`Spinner.tsx:16`/`:46` 的 `label = 'Loading'`、`Button.tsx:84` 的 `label={loadingLabel ?? 'Loading'}`、`Toast.tsx:109` `aria-label="Notifications"`、`:193` `"Dismiss notification"`、`Modal.tsx:109` `"Close dialog"`、`:177` `` `Type ${required} to confirm` ``、`CopyButton.tsx:82` `'Copy to clipboard'`。**做法：组件内部 `useI18n()` + `common.*` 键，默认值保留为 `label?: string`（外部传了就优先）**——绝不改签名，`tests/**` 的 152 处 `renderToStaticMarkup` 因此零改动。 |
| **88** | `src/app/console/{page,keys/page,providers/page,providers/[id]/page,airports/page,models/page,routes/page,logs/page,users/page,my-keys/page,settings/page}.tsx` + `src/app/console/layout.tsx` | **页面标题本地化（v2 新增，评审记录 P1-7）**：13 处 `export const metadata = { title: '…' }` 全部改 `generateMetadata`，`title` 取 `nav.*` 的 `labelKey`（`/providers/[id]` 用 `meta.providerKeys`、布局用 `meta.console.title`）。否则中文界面里浏览器标签仍是 `API keys` / `Overview` / `Settings`，与 AC-7「无英文残片」和「半翻译比不翻译更糟」的自述冲突。根布局已是动态，这 13 处**不额外增加**渲染代价。 |

### 6.3 实施批次（与 §11 的 WP 对应）

> 下表的 #9–#26 与 #28–#45 是**最终树**的 18 对命名空间文件；每个 WP 只创建自己那几对，
> 绝不留空占位文件。WP-1 建的是 `common`/`nav`/`shell`/`auth`/`api`/`meta` 六对。

- **WP-1**：#1–#8，六对命名空间（#9–#26 / #28–#45 中的对应项），#48–#53、#56
- **WP-2**：#46、#47、#54、#55、#57、#60–#64、#73、#74、**#87、#88**、#85（**用户原话在这一批全部达成**；
  #87 设计系统默认标签与 #88 的 13 处页面标题都在这一批，因为 Header 与 tab 标题是「看得见的第一屏」，
  拆到后面就会出现「页面中文、标签英文」的半翻译状态）
- **WP-3**：#58、#59、#66–#72（登录与账号层）
- **WP-4**：成员可见面板的命名空间对 + 对应组件（`overview`/`logs`/`models`/`me`/`keys`（我的凭证））
- **WP-5**：管理面板 A 的命名空间对 + 对应组件（`keys`/`providers`/`credentials`）
- **WP-6**：管理面板 B 的命名空间对 + 对应组件（`routes`/`airports`/`alerts`）
- **WP-7**：#75 剩余、#76–#84（`users`/`settings` + 文档 + 测试收口 + `COPY_DEBT_ALLOWLIST` 清零）

---

## 7. 接口设计

### 7.1 对外的 HTTP 契约：**零变更**

- 不新增、不修改任何 `/api/**` 路由；错误体仍是英文（§4.8）。
- **新增一个请求头消费行为**（不是新端点）：服务端读 `Accept-Language` 与 Cookie
  `aragon_locale` 只是为了让 HTML 与首屏文案对齐，不影响任何 API 响应字节。
- `/login` 与 `/console/*` 本来就需要动态渲染（`/login` 已 `dynamic = 'force-dynamic'`；
  console 页面的数据全靠客户端拉取），根布局读 Cookie 只是把「可能静态」的页面明确为动态，
  **不改变任何可见行为**，也没有需要关闭的缓存策略（项目无 CDN 层）。

### 7.2 Cookie 契约

| 名称 | 值 | 作用域 | 属性 | 归属模块 |
|---|---|---|---|---|
| `aragon_locale` | `en` \| `zh-CN` | `Path=/` | `Max-Age=31536000; SameSite=Lax`；`Secure` 当 `location.protocol === 'https:'`；**非 HttpOnly**（客户端要写，服务端要读；不含任何机密） | `src/i18n/locale.ts` 的 `serializeLocaleCookie` |

服务端读取用**独立函数** `readLocaleFromCookieHeader(header)`（自写最小解析，不引 `cookie` 依赖）：
按 `;` 切分、`trim`、按第一个 `=` 切 name/value、`decodeURIComponent` 失败则跳过该项、
**值必须通过 `normalizeLocale` 才被采纳**（防 Cookie 投毒 → 直接回落默认值，不抛错）。

### 7.3 广播键（多标签页一致）

| 名称 | 值 | 作用 |
|---|---|---|
| `aragon-locale-signal`（`LOCALE_SIGNAL_KEY`） | `String(Date.now())` | 只是**信号**，不是真相：其它标签页收到 `storage` 事件后**重读 `document.cookie`** 再更新 state。真相永远只有 Cookie 一个。 |

> 为什么不像主题那样把真相放 `localStorage`：主题有两份真相（`localStorage` + `class`），
> 语言有三处观察者（Cookie / `lang` / React state），再多一份 `localStorage` 只会多一个
> 能不一致的地方。信号键**不含语言值**，天然不会与 Cookie 冲突。

### 7.4 组件契约

```ts
// Topbar（不改签名）
export interface TopbarProps { pathname: string | null; onOpenNav: () => void }

// 新增
export interface LocaleToggleProps { className?: string }
export function LocaleToggle(props: LocaleToggleProps): ReactNode;

export interface LocaleProviderProps { children: ReactNode; initialLocale?: Locale }  // 默认 DEFAULT_LOCALE
```

`initialLocale` 有默认值这一条很重要：`tests/**` 里共 152 处 `renderToStaticMarkup` 调用
（含导入行），它们**不需要**包 Provider 就能继续渲染英文（INV-2）。

---

## 8. 数据模型

### 8.1 数据库：**零变更**

不新增表、不新增列、不加迁移（`SCHEMA_DDL` / `ADDITIVE_COLUMNS` 一行不动）。
**被否决的 `users.locale` 列**：语言是**设备**偏好（同一账号在办公室大屏和笔记本上可以不同），
放账号上会让「换设备就要重设」；而且要动 `toPublic`、`/api/admin/users`、`/api/me/**` 三处 DTO，
为一个纯前端偏好付出服务端契约成本。登记在 §12。

### 8.2 内存形状

```ts
type MessageDict = Record<MessageKey, string>;
const MESSAGES: Record<Locale, MessageDict>;      // 静态常量，无加载步骤
```
- 打包影响：两个语言全量静态打进客户端 JS。估算：中文约 900 键 × 平均 14 字 ≈ 13 K 汉字
  （≈ 39 KB UTF-8），英文 ≈ 35 KB；gzip 后合计约 30 KB。**不按路由切分**：控制台是单页应用，
  全部面板随时可开，按路由切分只会换来「首次打开某面板时英文闪一下」这类退化。
  （若将来显著变大，再按 namespace 做 `dynamic import`，届时 `useI18n` 必须改成异步并
  重新评估 §4.4 的时序——登记为 §13 的触发条件。）

### 8.3 词典文件的形状（示例，实现照抄）

```ts
// src/i18n/messages/en/shell.ts
export const shell = {
  'shell.skipToContent': 'Skip to content',
  'shell.drawer.label': 'Console navigation',
  'shell.theme.toLight': 'Light',
  …
} as const;

// src/i18n/messages/zh-CN/shell.ts
import type { shell as EnShell } from '../en/shell';
export const shell: Record<keyof typeof EnShell, string> = {
  'shell.skipToContent': '跳到主要内容',
  'shell.drawer.label': '控制台导航',
  'shell.theme.toLight': '亮色',
  …
};
```

---

## 9. 测试与验收标准

### 9.0 三条测试命令（全部必须绿）

本项目**没有** workspace 聚合：根 `vitest.config.ts` 只 include `tests/unit/**`，
所以「全绿」必须显式跑三套：

```bash
npx vitest run                                     # tests/unit/**
npx vitest run --config tests/ui/vitest.config.ts   # tests/ui/** + tests/users-admin-ui/**
npx vitest run --config tests/integration/vitest.config.ts
npm run typecheck
npm run build
```

### 9.1 新增测试（6 个文件，见 §6.1 #50–#55）

| 文件 | 覆盖 |
|---|---|
| `i18n-locale.test.ts` | `parseAcceptLanguage` 表驱动（16 例，见下）、`normalizeLocale`、`resolveLocale` 优先级、`nextLocale`、Cookie 序列化/读取（含投毒与畸形值）、`applyLocaleToDocument`、`broadcastLocale` 吞异常。 |
| `i18n-dictionary.test.ts` | `Object.keys(en)` 与 `Object.keys(zh)` **排序后完全相等**；无空串；每个 `en` 值不含 CJK；除 `NON_TRANSLATED_KEYS` 外每个 zh 值 ≠ 对应 en 值（**抓「忘译」**）；每个命名空间文件的键都以 `<ns>.` 开头；每个值里的 `{` 与 `}` 成对（模板占位符不许残缺）。 |
| `i18n-runtime.test.ts` | `formatMessage` 插值/未知占位符/多占位符/无参；`getMessage` 回退链三档（含临时构造的空词典）；`pluralSuffix`（en: 1→one, 0/2→other；zh: 全 other）；`createTranslator` 是纯函数（同一 locale 两次调用输出一致）；`useI18n()` 无 Provider 时返回 en 且 `t` 可用（`renderToStaticMarkup` 一个探针组件）。 |
| `i18n-coverage.test.ts` | ① 按 §9.3(a) 的范围做 CJK 扫描：字符串字面量与 JSX 文本节点里的中文仅允许出现在 `src/i18n/messages/zh-CN/**`（并显式断言 `app/globals.css` 里**没有** CJK，因为既有护栏扫它）；② `COPY_DEBT_ALLOWLIST` 现状校验（stale entry 报红，见 §9.3(b)）；③ `PERMANENT_ENGLISH_ALLOWLIST` 每项都必须有 `reason` 且命中真实文件（§9.3(c)）；④ 词典里每个键在 `src/**` 中至少出现一次（防死文案）；⑤ 扫描器自检：至少构造**一条双引号属性样本**（`aria-label="Open navigation"`）与一条 JSX 文本样本，确认两者都会被判红——v1 只有单引号正则，双引号属性全部漏检（评审记录 P1-10）。 |
| `header-actions.test.tsx` | 渲染 `Topbar`（en 与 zh 两次）：三个动作按钮文案齐全；静态读 `Topbar.tsx`/`ThemeToggle.tsx`/`LocaleToggle.tsx` 断言三者都使用 `HEADER_ACTION_VARIANT`/`HEADER_ACTION_SIZE`/`HEADER_ACTION_ICON_SIZE`；断言 `ThemeToggle.tsx` **不**再出现 `h-9 w-9`、`bg-surface-2`、`aria-pressed`、`mounted`；断言语言按钮带 `lang=`；断言分隔线存在且 `aria-hidden`；断言目标态图标与目标态文字一致（暗色下 `Sun` + `Light`）；**逐条核对 §5.8 的 12 条 Header 文案，`zh` 渲染下黑名单含 `admin`、`member`、`Admin only`、`Open navigation`、`Checking your session`、`Sign in`、`Sign out`、`Signing out`、`Signed out`（单词级，§9.3 的正则抓不到，必须在这里手写）**；断言 `src/components/ui/` 的默认标签在 `zh` 下为中文；静态读 `src/app/layout.tsx` 断言仍有 `suppressHydrationWarning`。 |
| `i18n-shell.test.tsx` | 访客/成员/管理员三种外壳在 zh 下渲染，断言「英文残片黑名单」一个都不出现（`Sign out`、`Overview`、`Sign in to view`、`Skip to content`、`Relay console`、`Platform`、`Admin only`、`Console sections`…），且中文锚点出现（`退出登录`、`概览`、`管理员`…）。 |

`parseAcceptLanguage` 的 16 例（验收直接照这张表写）：`zh-CN` → zh；`zh` → zh；
`zh-TW` → zh；`zh-Hans-CN` → zh；`zh-CN,zh;q=0.9,en;q=0.8` → zh；
`en-US,en;q=0.9` → en；`en;q=0.8,zh;q=0.9` → zh（q 优先）；`zh;q=0,en;q=0.5` → en（q=0 排除）；
`fr-FR,de;q=0.8` → null；`*` → null；空串 → null；`null` → null；
`ZH-cn` → zh（大小写不敏感）；`zh ; q=abc` → zh（非法 q 视为 1）；`en;q=2` → en（越界 q 视为 1）；
`zh-CN;q=0.5,zh-HK;q=0.5` → zh（q 相同按原序）。

### 9.2 修改测试（见 §6.2 #79–#88）

原则三条，写进实现说明避免下游随手改断言：

1. **渲染型英文断言一律不动**（INV-2：en 值逐字节不变），例如
   `expect(html).toContain('Sign out')`、`expect(html).toContain('Load more')` 继续绿。
2. **源码文本断言**（`expect(read('x.tsx')).toContain('Load more')`）改成键断言
   `toContain("t('logs.loadMore')")`——它比原来更强：同时验证「用了键」和「键名对」。
3. **常量导入**（`import { GUEST_MASK_TITLE }`）改成 `*_KEY` + `en()` 求值，断言语义不变。

### 9.3 护栏一：两份显式清单（`COPY_DEBT_ALLOWLIST` + `PERMANENT_ENGLISH_ALLOWLIST`）

`tests/ui/i18n-coverage.test.ts` 里维护**两份**清单。v1 只有一份，按那份写法护栏既不可能绿、
也不可能清零（见评审记录 P0-2），因此分成两份：

**（a）扫描范围（必须先钉死，否则规则无法判定）**

- 扫 `src/components/**` 与 `src/app/**` 的 `.ts` / `.tsx`；
- **只看字符串字面量与 JSX 文本节点**（注释不算文案，`className` / `role` / `data-*` / `href`
  按白名单放过）；
- **不扫** `src/i18n/messages/**`（那是词典本体）、`src/lib/**`（服务端文案按 §4.8 保持英文）、
  `docs/**`、`README.md`。

**（b）`COPY_DEBT_ALLOWLIST`：待迁移清单，只准变短**

- 清单内的文件**允许**含英文句子字面量，每项必须写「归属 WP」，格式
  `{ file: 'components/console/KeysPanel.tsx', wp: 'WP-5', why: '待迁移' }`；
- 清单外的文件**不允许**再出现「两个及以上英文单词的字符串字面量」或 JSX 英文文本节点；
- 清单里的每一项**必须**确实还有未迁移文案——已迁移完却忘了删的行让测试**报红**
  （「stale entry」），迫使每个 WP 收尾时把清单变短；
- **WP-7 结束时这份清单为空**（AC-14 的实际含义）。

**（c）`PERMANENT_ENGLISH_ALLOWLIST`：永久英文清单，不随 WP 变短**

这些是「按设计就该永远保持英文」的位置，每项必须写**理由 + 证据行**，删一项要另一个 WP 决定：

| 文件 / 位置 | 理由 |
|---|---|
| `components/console/api/transport.ts`（`SESSION_EXPIRED_MESSAGE`、`ADMIN_REQUIRED_MESSAGE`） | 它们是**协议常量**，被 `tests/ui/pages.test.ts:880` 逐字节钉死，且由 `localizeApiError` 在展示层映射（§4.8）。UI 侧的中文由 `api.*` 键提供，常量本身不动。 |
| `components/ui/**` 的 `type="button"` 等非文案字符串 | 不是文案（`PR-5` 白名单）。**注意**：`Spinner/Button/Toast/Modal/CopyButton` 的**默认标签**不在此列，它们按 row 87 迁移。 |

> 两份清单的边界要写清：**`COPY_DEBT_ALLOWLIST` 是「还欠的债」（会变空），
> `PERMANENT_ENGLISH_ALLOWLIST` 是「永远不该翻的」（不参与清零）。**
> v1 把两者混成一条规则，于是 AC-14「清单为空」与 PR-5「两个常量永远英文」直接打架。

**（d）判定正则（必须同时覆盖单引号、双引号、反引号与 JSX 文本节点）**

```text
/'[^']*[A-Za-z]{2,} [A-Za-z]{2,}[^']*'/     // 'Bulk delete keys'
/"[^"]*[A-Za-z]{2,} [A-Za-z]{2,}[^"]*"/     // aria-label="Open navigation"   ← v1 漏掉的这一半
/`[^`]*[A-Za-z]{2,} [A-Za-z]{2,}[^`]*`/     // loadingLabel={`Type ${x} to confirm`}
/>\s*[A-Za-z][^<>{}\n]*\s+[A-Za-z][^<>{}\n]*\s*</   // JSX 文本节点
```

v1 只有第一条，而本仓的 JSX 属性一律双引号（`Topbar.tsx:68` `aria-label="Open navigation"`、
`:114` `loadingLabel="Signing out"`、`Sidebar.tsx:39`、`AuthGuard.tsx:155`、`Toast.tsx:109`），
于是 Header 里最该被守住的那些文案**永远不会被这条护栏看见**。自检样本必须至少有一条
**双引号属性**（见 §9.1 ④），否则护栏空转。

**（e）单调性**：任何 WP 只能**删除** `COPY_DEBT_ALLOWLIST` 的行；新增组件必须一次到位
（要么进清单并写明归属 WP，要么直接迁移）。这条是「可以分批合入」的安全阀。

### 9.4 验收标准（AC）

| # | 标准 | 判定方式 |
|---|---|---|
| **AC-1** | 中文浏览器首次请求返回中文首帧 | 起 dev server，`curl -s -H "Accept-Language: zh-CN,zh;q=0.9" http://127.0.0.1:<port>/login` 输出含 `lang="zh-CN"` 与 `登录`；不带该头时含 `lang="en"`。 |
| **AC-2** | 词典键集两语言完全一致，且无「忘译」 | `i18n-dictionary.test.ts` 绿。 |
| **AC-3** | Accept-Language 解析 16 例全对 | `i18n-locale.test.ts` 绿。 |
| **AC-4** | Cookie 优先级高于 Accept-Language；畸形/投毒 Cookie 回落默认且不抛错 | `i18n-locale.test.ts` 中对应 case + `resolveLocale` 断言。 |
| **AC-5** | 无 Provider 时 `useI18n()` 返回 en 可用翻译器（历史测试零改动） | `i18n-runtime.test.ts` + 既有 `tests/ui/**` 全绿且未新增 Provider 包裹。 |
| **AC-6** | 插值/回退/复数行为符合 §4.5 | `i18n-runtime.test.ts` 绿。 |
| **AC-7** | 中文界面外壳无英文残片 | `i18n-shell.test.tsx` 黑名单断言全过。 |
| **AC-8** | `transport.ts` 的每个导出消息常量都在 `localizeApiError` 映射表里 | 新增 case（可并入 `i18n-runtime.test.ts`）：遍历常量清单逐个比对。 |
| **AC-9** | 已迁移范围内 `aria-label`/`title`/`placeholder`/`sr-only` 无英文残留 | `i18n-shell.test.tsx` + `header-actions.test.tsx` 的黑名单。 |
| **AC-10** | 相对时间在两种语言下都是本地词，且英文输出与今天逐字相同 | `format.test.ts` 改后绿（`just now`/`4 min ago`/`3 h ago`/`2 d ago`/`never` 原样）+ `formatRelativeIn(zh(), …)` 断言 `刚刚`/`4 分钟前`。 |
| **AC-11** | 三个 Header 动作按钮几何规格同源 | `header-actions.test.tsx` 的静态断言（三文件都引用 `header-actions.ts` 常量；`ThemeToggle.tsx` 不再含 `h-9 w-9`/`bg-surface-2`/`aria-pressed`）。 |
| **AC-12** | **字符串字面量与 JSX 文本节点**里的中文只出现在 `src/i18n/messages/zh-CN/**`（注释不算文案；`app/globals.css` 必须零 CJK，因为它仍被 `pages.test.ts` 扫描） | `i18n-coverage.test.ts` 按 §9.3(a) 的范围扫描绿；同时 `pages.test.ts` 的原 CJK 用例已改写为等价强度的白名单版。 |
| **AC-13** | 无死文案：每个键至少被引用一次 | `i18n-coverage.test.ts` 绿。 |
| **AC-14** | `COPY_DEBT_ALLOWLIST` 无 stale entry，且 WP-7 结束时为空；`PERMANENT_ENGLISH_ALLOWLIST` 每项都写了理由 | `i18n-coverage.test.ts` 绿（§9.3(b)(c)）。 |
| **AC-15** | 三套测试 + typecheck + build 全绿 | 四条命令见 §9.0，贴输出。 |
| **AC-16** | 零新增依赖、零 DB 变更、零 API 契约变更 | `git diff package.json package-lock.json` 为空；`src/lib/db.ts` 未改；`src/app/api/**` 未改。 |
| **AC-17** | token 护栏覆盖新组件 | `tests/users-admin-ui/users-theme-tokens.test.ts` 的清单里加入 `LocaleToggle.tsx`/`header-actions.ts`/`use-now.ts` 后绿（无 stock palette、无 hex、无 `dark:`）。 |
| **AC-18** | 切换语言后刷新仍是新语言 | 手工：切到英文 → F5 → 仍英文；`document.cookie` 含 `aragon_locale=en`。 |
| **AC-19** | Header 零英文残片，**含单词级**（§5.8 的 12 条） | `header-actions.test.tsx` 的 `zh` 渲染黑名单：`admin`、`member`、`Admin only`、`Open navigation`、`Checking your session`、`Sign in`、`Sign out`、`Signing out`、`Signed out` 全部不出现；`管理员`/`成员`/`仅管理员`/`退出登录`/`登录` 出现。 |
| **AC-20** | 设计系统的默认标签双语（`src/components/ui/**`） | `header-actions.test.tsx`（或 `i18n-runtime.test.ts`）在 `zh` 下渲染 `Spinner`/`Toast`/`Modal`/`CopyButton`，断言 `Loading`、`Notifications`、`Dismiss notification`、`Close dialog`、`Copy to clipboard` 不出现且对应中文出现；这些组件的 props 签名**未改**（152 处 `renderToStaticMarkup` 零改动）。 |
| **AC-21** | 13 处页面标题本地化 | `zh` 下访问 `/console/keys`，浏览器标签为「API 密钥」而非 `API keys`；静态断言 13 个文件不再有 `export const metadata = { title: '…' }` 形式的英文标题。 |
| **AC-22** | README 行数与 index 记录一致 | `readme-contract.test.ts` 绿（`.claude-index/index.md` 里 `README.md` 的行数按 `split('\n').length - 1` 与新文件一致）。 |

---

## 10. 风险与缓解

| # | 风险 | 影响 | 缓解 |
|---|---|---|---|
| **R-1** | 根布局改成 async 并读 `cookies()`/`headers()`，把页面从静态变动态 | 概念上是「性能下降」 | 本项目是自托管单实例、无 CDN；`/login` 早已 `force-dynamic`，console 数据全客户端拉。**仍然**要求 AC-15 `next build` 通过，并在 README §15 写明「HTML 不做静态缓存」。 |
| **R-2** | 词典与组件文案漂移（面板改了文案忘了改 en） | 半翻译 / 死文案 | AC-13（每个键被引用）+ en 值由「复制今天的字面量」得到（工具化：迁移时以原文粘贴，禁止重写措辞）。 |
| **R-3** | 900+ 键的一次性大迁移引入回归 | 面板显示异常 | 分批 WP + `COPY_DEBT_ALLOWLIST`（未迁移区域行为完全不变）+ en 值逐字节不变（渲染型测试自动兜底）。 |
| **R-4** | 服务端 / 上游错误消息仍是英文 | 中文界面出现英文片段 | §4.8 的 `localizeApiError` 覆盖两个已知常量；其余登记为已知限制（README §15），AC-8 只钉已知常量。**不假装已解决。** |
| **R-5** | 客户端包体增加 ~30 KB | 首屏略大 | 已评估（§8.2）；不按路由切分（会引入异步加载态，破坏 §4.4 的无闪承诺）。 |
| **R-6** | hydration 不匹配（初值读了浏览器 API） | React 报错、树重建 | §4.4 三条硬约束写进 `LocaleProvider` docstring；`initialLocale` 默认值使测试无需 Provider。 |
| **R-7** | 中文文案过长撑破按钮/表头 | 布局崩 | §3.2 长度预算（按钮 ≤ 6 汉字、导航 ≤ 5、表头 ≤ 6）+ `i18n-dictionary.test.ts` 对 `shell.*`/`nav.*` 键做长度断言。 |
| **R-8** | `aria-pressed` 移除被误判为回归 | 评审争议 | §5.6 写清理由；`header-actions.test.tsx` 反向断言（**不应**出现），避免有人「修复」回去。 |
| **R-9** | `tests/ui/pages.test.ts` 的 CJK 护栏被「放宽」成空转 | 护栏失效 | 新护栏必须带自检样本（AC-12 的 ④），并保留 `pages.test.ts` 原用例的等价强度（只把「禁止 CJK」换成「只许在词典目录」）。 |
| **R-10** | `zh-TW` 用户看到简体 | 体验略降 | 明确登记为取舍（§12/§13）；`js` 层不做任何「转换」假装支持繁体。 |
| **R-11** | 词典文件超 400 行建议值 | 触发登记要求 | 按命名空间拆 18 个文件（预计最大 210 行）；若超，按 §6.2 #78 在 `.claude-index/config.md` 登记。 |
| **R-12** | 后续新增语言时 Runtime 假设被打破（复数、RTL） | 返工 | §13 写明「加一门语言」的四步清单：加 `Locale` 成员、加 `messages/<locale>/` 目录、改 `parseAcceptLanguage` 的映射、复核 `pluralSuffix`。 |
| **R-13** | 护栏空转：`COPY_DEBT_ALLOWLIST` 的正则只认单引号、只认「两个及以上单词」，于是 Header 里最该守住的文案（`admin`、`Open navigation`…）永远不被发现 | 半翻译上线而测试全绿 | §9.3(d) 的四条正则 + 自检样本必须含双引号属性；§5.8 之外再用 `header-actions.test.tsx` 的**单词级黑名单**兜一层（AC-19）。两层护栏**互不替代**：正则防「新写的英文句子」，黑名单防「没翻译的那个词」。 |
| **R-14** | 「永久英文」与「待迁移」混在一份清单里，实现者要么把护栏调松到永远绿、要么把它关掉 | 债务机制失效 | §9.3 拆成两份清单：`COPY_DEBT_ALLOWLIST`（会变空，stale 报红）+ `PERMANENT_ENGLISH_ALLOWLIST`（永久，每项写理由）。AC-14 同时对两份做断言。 |

---

## 11. 工作包与实施顺序（含仍待拍板的默认答案）

| WP | 范围 | 完成判据 | 依赖 |
|---|---|---|---|
| **WP-1** | i18n 运行时与词典机制：`types/translate/locale/LocaleProvider/server/index`、`messages/index.ts`、`messages/{en,zh-CN}/index.ts`，以及**外壳侧 6 个命名空间**（`common`/`nav`/`shell`/`auth`/`api`/`meta`）+ `time-copy.ts` + `api-error-copy.ts` + 四个行为测试。其余 12 个面板命名空间**由各自 WP 创建并追加一行 import**，不留空占位文件（`CLAUDE.md` §四 禁止僵尸代码） | `i18n-locale/runtime/dictionary` 三个测试绿；`typecheck` 绿 | — |
| **WP-2** | **Header + 外壳**（用户原话全部达成）：`header-actions.ts`、`LocaleToggle`、`ThemeToggle` 重写、`Topbar`（含 §5.8 的 12 条文案与角色徽章）、`Sidebar`、`AuthGuard`、`nav.ts` 键化、根布局与 CJK 排版、**设计系统默认标签（#87）**、**13 处页面标题（#88）** | `header-actions`/`i18n-shell` 测试绿；AC-1/AC-11/AC-18/**AC-19/AC-20/AC-21** 过 | WP-1 |
| **WP-3** | 登录与账号层（`auth/*`、`/login`、`messages.ts`、`validation.ts`、`auth-submit.ts`） | AC-2/AC-7/AC-9 在登录路径成立 | WP-2 |
| **WP-4** | 成员面板：`overview`/`logs`/`models`/`me`/我的凭证 | 五个页面中文完整，`COPY_DEBT_ALLOWLIST` 相应行删除 | WP-3 |
| **WP-5** | 管理面板 A：`keys`/`providers`/`credentials` | 同上 | WP-4 |
| **WP-6** | 管理面板 B：`routes`/`airports`/`alerts` | 同上 | WP-5 |
| **WP-7** | `users`/`settings` + README §15 + `.claude-index` 同步 + **清单清零** | AC-13/AC-14 绿，清单为空 | WP-6 |

**仍需拍板、本文件给出的默认答案**：

1. *语言按钮显示「当前语言」还是「目标语言」* → **目标语言**（§5，理由：与 `aria-label` 一致、无歧义）。
2. *主题按钮显示当前态还是目标态* → **目标态**，与语言按钮对齐（§5.6）。
3. *`aria-pressed` 是否保留* → **不保留**（§5.6）。
4. *是否翻译服务端错误* → **不翻译**，只映射两个已知常量（§4.8）。
5. *是否做 `/zh/` URL* → **不做**（§4.1.3）。
6. *是否给 `/login` 也放语言开关* → **不放**（该页没有 Header；且语言已由 Cookie 决定，
   用户可在控制台里改；登记为 §13 后续）。
7. *`zh-TW` 是否要独立词表* → **本轮不做**，一律归一为 `zh-CN`（§4.3）。
8. *是否引入 `Intl` 做数字/日期* → **不引入**（§4.9，既有理由仍成立）。
9. *Header 的角色徽章显示什么* → **词典里的「管理员 / 成员」**，绝不渲染 `/api/auth/session`
   返回的 `admin`/`member` 原始枚举（§5.8；协议值不是文案）。
10. *`src/components/ui/**` 的英文默认标签怎么办* → **组件内部 `useI18n()` 取词，props 签名不变**
    （#87；改签名会让 152 处 `renderToStaticMarkup` 全部加样板，代价远大于收益）。
11. *浏览器标签标题是否本轮一起翻* → **一起翻**（#88 的 13 处 `generateMetadata`）。
    「页面中文、标签英文」正是本文件自己判定为「比不翻译更糟」的半翻译状态；根布局已动态，
    这 13 处不额外增加渲染代价。

---

## 12. 已登记的被否决方案（避免下轮重复讨论）

| 方案 | 结论 | 一句话理由 |
|---|---|---|
| `next-intl` / `i18next` | 否决 | 新依赖 + 与「自建 UI 全套」的风格冲突 + 无 jsdom 测试环境更难搭。 |
| URL 前缀 `/zh/…` | 否决 | 复制 10 条路由、改 `nav.ts`/`session-gate`/`sanitizeNextPath` 与几十处字面量。 |
| `localStorage` + 首屏脚本 | 否决 | 脚本改不了文本节点，必然英文闪光（§4.1.2）。 |
| `users.locale` 列 | 否决 | 语言是设备偏好；要动三处 DTO 与服务端契约。 |
| 中文用万/亿 | 否决 | 同一数字在两种语言下位数不同，表格易误读。 |
| `Intl.NumberFormat` / `DateTimeFormat` | 否决 | ICU 版本差异 → 服务端与浏览器输出不同 → hydration 报错（既有 `format.ts` 已写死这条）。 |
| 语言快捷键 | 否决（本轮） | 全局监听 + 冲突管理，收益低于成本。 |
| 保留 `formatRelativeTime` 做兼容层 | 否决 | `CLAUDE.md` §四禁止僵尸代码；**12 个调用点 / 10 个文件**全部在本轮范围内（清单见 §4.9.1）。 |

---

## 13. 未纳入本轮（后续可做，均已定位）

1. **繁体词表 `zh-TW`**：新增 `src/i18n/messages/zh-TW/`（与 `zh-CN` 同构）+ 在 `parseAcceptLanguage`
   里把 `zh-TW`/`zh-HK` 映射到 `zh-TW` + `Locale` 联合加成员。约 18 个文件、纯复制翻译。
2. **`/login` 页的语言开关**：把 `LocaleToggle` 放进登录卡片右上角（复用同一组件即可）。
3. **服务端文案本地化**：如果将来出现「API 只给人用」的端点，可加 `Accept-Language` 解析；
   当前 `/api/**` 同时给机器用，不应本地化。
4. **`Intl` 化数字/日期**：只有在放弃 hydration 严格一致性（例如全部改成纯客户端渲染）时才值得做。
5. **语言快捷键 / 语言下拉**：语言多于 2 种时改成 `Select`（`src/components/ui/Select.tsx` 已有）。
6. **文案长度与术语的自动检查**：把 §3.1 词表做成机器可读的 `glossary.json`，在
   `i18n-dictionary.test.ts` 里断言 zh 值包含指定术语（例如所有 `providers.*` 键必须含「服务商」）。

---

## 14. 评审结论

### 判定：**有条件通过**

设计方向、模块划分、分批策略与验收口径都成立，**可以进入实施**。v1 的 3 个 P0 与 14 个 P1
已逐条修正在正文（每条都能在评审记录里查到证据行号与修正落点），**本文档内不存在未解决的 P0 / P1**。
「有条件」指的是下面 7 条**只能在实施期验证**的条件——它们是合入门槛，不是遗留问题。

### 通过条件（实施与合入时必须逐条满足）

1. **测试门禁**：`npx vitest run` + `npx vitest run --config tests/ui/vitest.config.ts` +
   `npx vitest run --config tests/integration/vitest.config.ts` + `npm run typecheck` + `npm run build`
   五条全绿（§9.0 / AC-15）。设计文档不能替代执行，**贴输出才算过**。
2. **首屏语言实测**：`curl -s -H "Accept-Language: zh-CN,zh;q=0.9" http://127.0.0.1:<port>/login`
   含 `lang="zh-CN"` 与中文文案；不带该头含 `lang="en"`（AC-1）；点切换 → F5 → 仍新语言（AC-18）。
3. **类型约束可用性**：`PluralBaseOf` 的泛型形式必须在 `tsc --noEmit --strict` 下可用，
   并把「`PluralBase` 若写成非泛型则恒为 `never`」落成 `i18n-runtime.test.ts` 的一条注释 + 探针
   （防止有人「简化」回去，这是 P0-1 的复发点）。
4. **两份清单的终态**：WP-7 收尾时 `COPY_DEBT_ALLOWLIST` 为空、`PERMANENT_ENGLISH_ALLOWLIST`
   每条都有理由与证据行（AC-14）。**不接受**「把清单删掉让测试变绿」这种收尾方式。
5. **Header 单词级检查**：`zh` 渲染下 `admin` / `member` / `Admin only` / `Open navigation` /
   `Checking your session` 一个都不出现（AC-19）。这是 P1-1 / P1-2 的唯一可靠兜底，
   因为 §9.3 的正则在结构上抓不到单词。
6. **设计系统取词方式**：`src/components/ui/**` 若发现无法在组件内部安全取词（触碰
   server/client 边界），**必须回到本文件改方案**，不得改用 prop 穿透——那会让 152 处
   `renderToStaticMarkup` 与所有面板调用点同时返工（AC-20 的隐含前提）。
7. **零新增依赖**：`git diff package.json package-lock.json` 必须为空（AC-16）。特别提醒：
   不要为了让 `server.ts` 看起来「server-only」而安装 `server-only` 包（该包未安装，见 §4.5）。

### 实施顺序确认

`WP-1 → WP-2 → WP-3 → WP-4 → WP-5 → WP-6 → WP-7`，不可跳序：WP-1 提供键与运行时，
WP-2 交付用户原话要求的那一屏（Header + 外壳 + 设计系统默认标签 + 页面标题），
其余 WP 只负责把面板逐个搬进同一套键。**每个 WP 结束都必须让三套测试绿**，
并且 `COPY_DEBT_ALLOWLIST` 只准变短。

### 复查记录（v2 对 v1 的净变化）

| 项 | 数量 | 说明 |
|---|---|---|
| 新增章节 | 4 | 评审记录（本文件前部）、§5.8 Header 文案清单、§4.9.1 `now` 注入收口、§14 本结论 |
| 修正的 P0 | 3 | `plural` 类型约束、护栏不可满足、中文注释撞 CJK 护栏 |
| 修正的 P1 | 14 | Header 漏项 / 设计系统缺席 / 页面标题 / `now` / 测试清单 / 护栏正则 / 依赖约束 / README 行数 … |
| 修正的 P2 | 10 | 行号、依赖数、悬空 token、`SOURCE_GRAPH_FILES` 交叉引用、token 扫描范围等 |
| 新增 §6.2 行 | 2（#87、#88） | 都归 WP-2 |
| 新增测试文件 | 0 | 全部并入已有的 #53/#54/#55，不扩大测试面 |
| 新增 AC | 4（AC-19…AC-22） | 对应 v2 补齐的四处 |
| 新增风险 | 2（R-13、R-14） | 护栏空转、清单混用 |
| 架构变更 | **0** | 三条硬约束（零依赖 / 零 DB / 零 API 契约）不变 |

**结论：可以开工。** 实施中若发现本文件未覆盖的事实，按 `CLAUDE.md` §八 的 8 条自查先落地改动，
再回来补一节；**不允许**为了绕开某条 AC 而放宽本文件的不变量。

---

## 实施过程发现的方案缺陷

实施按 WP-1 → WP-2 → WP-3 的顺序落地，WP-4…WP-7 的面板迁移按 §9.3 的债务机制拆到后续批次。
下面每条都是**实施时才发现**的与本文档不一致之处，按任务要求在此登记，并说明实际采用的修正。

### 1. §4.7 PR-2「返回句子的函数收 `t` 首参」在本轮范围内不成立（已就地改方案）

`describeAuthFailure(error, mode)`、`validateAuthForm(...)`、`validateUsernameInput(...)` 等函数
改成**返回 `MessageKey`**，而不是收一个 `t` 再拼句子。理由：

- 返回值是键时，函数保持纯的、与语言无关，测试可以直接断言键（`toBe('auth.validation.passwordDigit')`），
  比断言某国语言的句子更稳；
- `AuthSubmitDeps` 因此**没有** `t` 字段（v2 §4.7 与 row 68 写的是「`AuthSubmitDeps` 增加 `t`」）。
  一个用不到的形参就是死代码，`CLAUDE.md` §四 不允许；
- 唯一的代价是**服务端原始句子**：网关拒绝密码策略时那句英文原文无处安放。修正办法是给
  `AuthFormErrors` 加 `serverDetail` + `serverDetailField` 两个字段，把「我们自己的标题（键）」
  与「服务端原文（英文，已知残留）」并排显示在同一个控件下——比直接丢掉原文对操作者友好。

`t` 首参的配方对 WP-4…WP-7 的 `*-copy.ts` 仍然成立（它们返回的是**句子**，不是一个枚举到一个键的映射），
届时照 §4.7 执行即可。

### 2. §4.9.1 第 1 条「删除 `formatRelativeTime`」本轮只做了一半（已就地改方案）

实际做法：

- 新增 `describeRelativeTime(iso, now): RelativeTimeBucket`（只分类、不出词）与
  `time-copy.ts` 的 `formatRelativeIn(t, iso, now)`（出词）——两者都按本文档落地；
- `format.ts` 的 `formatRelativeTime` **去掉了 `Date.now()` 默认值**（`now` 必填），因此
  §4.4 第 2 条「渲染期不得求值 `Date.now()`」在本轮**全部 12 个调用点**上都成立：
  `KeysPanel` / `MyKeysPanel` / `MeAccountPanel` / `UsersTable` 四处单参调用改为用 `useNow()`
  传入，其余调用点本来就显式传 `now`；
- 但函数本身**没有删除**：`credential-view.ts`、`airport-copy.ts`、`route-copy.ts`、
  `PatrolSettingsCard.tsx`、`CredentialTimeline.tsx`、`alert-webhook-form.ts` 这 6 个文件属于
  WP-5/WP-6，它们的文案还是英文，删掉 `formatRelativeTime` 就要连带给它们注入 `t`（那是它们自己的
  工作包）。函数上写了明确的 docstring 说明它是「未迁移面板的英文渲染器」，并由 `format.test.ts` 钉住。
  **WP-5 与 WP-6 收尾时必须删掉它**，这是本轮唯一遗留的「兼容层」。

### 3. §4.9.1 的 `now` 收口点比文档多一处（已修）

`users/UsersTable.tsx:134` 也是单参调用（v2 没列），已改为 `useNow()` + `formatRelativeIn`。

### 4. row 87 的设计系统清单少两个文件（已补，未改签名）

除本文档点名的 5 个文件外，`src/components/ui/Drawer.tsx`（`aria-label="Close panel"`）与
`src/components/ui/EmptyState.tsx` 的 `ErrorState` 默认标题（`'Something went wrong'`）同样挂着
用户可见英文默认值，一并改成 `common.*` 键。做法与 row 87 一致：组件内部 `useI18n()`，props 签名不变。

### 5. `Spinner` 与 `Button` 必须变成客户端组件（文档未提）

它们要读词典，就得用 `useI18n()`，因此两个文件加了 `'use client'`。这条是**边界变化**，本文档
§6.2 没有登记；已由 `npm run build` 验证（服务端组件照常渲染它们，props 全部可序列化）。

### 6. `useCaptcha` 的错误值从「句子」变成「键」（文档未提）

`CaptchaState.error` 原来是 `string | null`，改动后是 `MessageKey | null`，事件也从
`{ type: 'failed'; message }` 变成 `{ type: 'failed'; key }`。理由同第 1 条：把已解析的句子存进
state，会让「切语言后残留旧语言」的 bug 变成必然。`tests/ui/auth-flow.test.tsx` 的对应断言已同步。

### 7. AC-13「每个键至少被引用一次」落地后删了 5 个键（已修）

`api.networkTitle`、`common.actions.copy`、`common.actions.close`、`common.actions.dismiss`
在实现完成后没有任何引用，按「不留死文案」直接删除，而不是让它们留在词典里等将来某天被用上。

### 8. `openLogin` 的 notice 仍是「已翻译的字符串」（有意为之）

`AuthContextValue.loginNotice` 的类型没有改成 `MessageKey`：同一个字段还要承载
`session-unavailable` 事件里的**服务端原始消息**（例如 `HTTP 500`），二者混在一个字段里，
改成键会让后者无法表达。因此在**调用点**翻译（`openLogin('login', t(SESSION_EXPIRED_NOTICE_KEY))`），
代价是「切换语言时已经打开的那条通知不会跟着变」——它是一次性的、关闭即清空，属于可接受的小瑕疵。

### 9. 测试文件名与登记

- `i18n-runtime.test.tsx`（本文档写的是 `.ts`）：它渲染一个 JSX 探针来验证「无 Provider 时
  `useI18n()` 返回 en」，`.ts` 装不下 JSX；
- `tests/ui/support/i18n.ts` 用 `createElement` 而非 JSX，因此保住了 `.ts` 后缀；
- `tests/ui/pages.test.ts` 的 `SOURCE_GRAPH_FILES` 已加 `src/i18n`，`.claude-index/config.md` 里
  该文件的行数登记同步为 1342；
- `tests/ui/i18n-coverage.test.ts` 的 `COPY_DEBT_ALLOWLIST` 现在是 **68 行**（每行带归属 WP），
  `PERMANENT_ENGLISH_ALLOWLIST` 2 行（带理由与证据）。

### 10. 本轮实际交付范围

- **已落地**：WP-1（运行时 + 6 个外壳命名空间 + `time-copy` + `api-error-copy`）、
  WP-2（Header 三按钮 + 分隔线 + 语言按钮 + 侧栏/外壳/导航键化 + 13 处页面标题 + 设计系统默认标签 +
  CJK 排版）、WP-3（登录与账号层的表单、校验、失败映射、遮罩）。
- **未落地**：WP-4…WP-7 的 12 个面板命名空间与对应组件迁移。它们仍按原样显示英文，
  并被 §9.3 的 `COPY_DEBT_ALLOWLIST` 逐文件登记；`README §15.4` 也把这件事写成了对用户的明确说明。
  这与本文档 §11 的「可以分批合入、每一批合入都必须是完整的」一致：外壳与登录层已完整中文，
  面板层在各自的批次里整体切换，不会出现「同一屏半中半英」。

---

## 评审节点的修正（v3 · 合入前复核）

本节点按「逐个文件对照本文件」复核了 WP-1…WP-3 的落地代码，并把发现的问题**直接改进源码**，
不留 TODO。逐条如下，供 WP-4…WP-7 与后续评审复用。

### A. 已复核：§4.10 把 CJK 规则放在 `@layer base` 里**是有效的**（结论写在这里，免得下一轮重查）

复核时怀疑过「`base` 里的 `html[lang^='zh'] .label-caps` 会被 `components` 里的 `.label-caps`
压住」——如果编译器真的输出原生级联层（`@layer`），层序先于特异性比较，这条怀疑成立。**实测不成立**：
`npm run build` 之后的 `.next/static/css/*.css` 里 `@layer` 出现 **0** 次，Tailwind 3 把
`@layer base` / `@layer components` 摊平成普通 CSS 并按层序排列，于是比较回到特异性——
`html[lang^='zh'] .mono`（0,2,1）稳压 `.mono`（0,1,0），三条规则**都生效**（成品 CSS 里
`html[lang^=zh] .mono{…PingFang SC…}` 紧跟在 `.mono{…}` 之后）。

因此 §4.10 的位置保持不变，只在 `globals.css` 的注释里把这条事实写清（「为什么放在 `base` 里
覆盖得到 `components` 的类」），避免下一个人再花时间怀疑一次、或误以为需要搬家。

> 顺带记录一条**将来会变的前提**：若 Tailwind 升级到会输出原生 `@layer` 的版本，`base` 里的这两条
> 覆盖会真的失效。届时把三条 CJK 规则整体挪进 `@layer components` 即可（`.mono` / `.label-caps`
> 的定义就在那里）。

### B. 实现的其它修正（都属于「能跑但不够硬」的那一类）

| # | 位置 | 问题 | 处理 |
|---|---|---|---|
| 1 | `src/components/console/users/UsersTable.tsx` | `useNow()` 写在 `UserRow` 里，**一行一个 30s 定时器**（50 个账号 = 50 个 interval），与本文件「全壳唯一时钟」的说法矛盾 | 提升到 `UsersTable`，以 `now` prop 下传 |
| 2 | `src/components/console/nav.ts` | `labelKey`/`hintKey` 二十行**丢了缩进**（2 空格，其余字段 4 空格） | 全部对齐 |
| 3 | `src/components/console/time-copy.ts` | `relativeTimeKey` 的 `default` 把 `absolute` 桶映射成 `'common.state.never'`——**公开函数会返回错键** | 改成 `Record<Exclude<kind,'absolute'>, MessageKey>`，`absolute` 在类型上就不被接受 |
| 4 | `tests/ui/i18n-runtime.test.tsx` | 「plural 探针」写成 `PluralBaseOf<never> extends never ? 'NEVER' : 'NEVER'`——**两个分支同值，永远为绿**，正是 P0-1 那种「护栏空转」；且当前没有任何 `.one` 键，泛型形式的结果本来就是 `never` | 删掉假探针，改为断言「目前没有 `.one` 词族」并写明第一个词族落地时必须补真探针 |
| 5 | `tests/ui/i18n-runtime.test.tsx` | AC-8 那条断言右值是自身的返回值（`x === y ? y : f(y)`），等于**自证** | 改为从 `@/components/console/api` 的 barrel 里**枚举** `*_MESSAGE` 常量，逐个断言中文侧不再是英文，并断言映射表与 barrel 一致 |
| 6 | `tests/ui/i18n-coverage.test.ts` | ① `SENTENCE` 是 `{3,}`（本文件 §9.3(d) 写的是 `{2,}`），`Sign in` 这类两字母词永远漏检；② 正则只认单/双引号，`` title={`Type ${x} to confirm`} `` 这类反引号形式**完全不检**；③ 自检用例名叫「catches a template literal attribute」，断言却是 `[]`——名字与断言相反 | 宽度改回 `{2,}`；`COPY_CALL`/`COPY_PROP` 加入反引号（三套正则统一由 `QUOTED` 生成）；自检用例改为断言真的抓到了，名字与断言一致 |
| 7 | `tests/ui/i18n-coverage.test.ts` | `1 string literals still hold English copy`（9 行） | 改为单数措辞 |
| 8 | `tests/ui/i18n-coverage.test.ts`、`i18n-dictionary.test.ts`、`i18n-locale.test.ts`、`i18n-shell.test.tsx`、`header-actions.test.tsx`、`member-shell.test.tsx`、`time-copy`、`LocaleProvider`、`i18n/index.ts`、`ErrorState`、`AccessMasks`、`AuthForm`、`auth-submit`、`KeysPanel`、`MyKeysPanel`、`en/auth.ts`、`en/shell.ts` | 新增行超过 `CLAUDE.md` 的 100 列上限 | 逐行折行；词典长句按 `en/shell.ts` 既有惯例用 `'…' + '…'` 拼接，**值逐字节不变** |
| 9 | `src/components/ui/EmptyState.tsx` | 键名 `common.a11y.errorTitle` 挂在 `a11y` 下，但它渲染的是**可见标题**（`a11y` 前缀留给可读名称） | 改名 `common.error.title` |
| 10 | `src/components/auth/LoginModal.tsx` | 同一模块拆成两条 `import`（`{ useState }` 与 `import type`），与全仓 `{ …, type X }` 的单条写法不一致 | 合并 |
| 11 | `README.md` | 目录表缺 §14 一行，新增 §15 后编号看起来是「13 → 15」 | 补上 §14 行；同时把 `.claude-index` 里记录的 README 行数改为 2167（`readme-contract.test.ts` 断言该数字） |

### C. 复核确认「不用改」的两处（避免下一轮重复讨论）

1. **五个 `*AccessNotice`/`AirportsPanel`/`ProviderPoolPanel` 的访客句子仍是英文**，本轮**故意**
   不动：`AuthGuard` 的访客分支渲染 `GuestMask` 且不挂载 `children`，所以访客永远到不了这些
   组件的 `isGuest` 分支；已登录成员看到的是**全中文**的遮罩（标题、正文、按钮都走键）。
   也就是说本批次**没有**制造「同一屏半中半英」。这几句随 WP-4/WP-6/WP-7 的整屏迁移一起处理，
   其中前两个文件的债务已在 `COPY_DEBT_ALLOWLIST` 里登记。
2. **`formatRelativeTime` 仍然保留**（英文渲染器，供未迁移面板使用），`now` 必填、无默认值，
   与本文件「实施过程发现的方案缺陷」第 2 条一致；WP-5/WP-6 收尾时删除。
