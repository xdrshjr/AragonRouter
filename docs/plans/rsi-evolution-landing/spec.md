# 顶级落地页 · 「我的 Agent」→「RSI进化」命名统一 · 设计文档

> 状态：**v2，设计阶段（本节点唯一交付物）**。只描述「要建什么、建在哪里、怎么验」，不含实现代码。
> **v2 = 评审后的修订版**：v1 经逐节评审，12 条 P0/P1 已在正文修复（清单与证据见文首「评审记录」），
> 另有 10 条 P2 记入同一处；结论见文末「评审结论」。v1 的设计自检原文保留在附录 E。
> 目标读者：下游评审、实现工程师、测试工程师。读完即可逐文件落地；凡仍需拍板处，§14 给出**默认答案**，不需要再问。
> 约定：文档用中文；代码标识符、URL、API 字段、协议文本用英文；**界面文案一律走 i18n 双语**（`src/app/**` 与
> `src/components/**` 内不得出现汉字，见 `tests/ui/i18n-coverage.test.ts:483-490`）。
> 代码规范以 `CLAUDE.md`「Clean Code Guidelines」为准：单文件 ≤ 1000 行、单方法 ≤ 60 行、形参 ≤ 5、嵌套 ≤ 4、
> 行宽 ≤ 100、圈复杂度 ≤ 10。本文新增文件的最大预估是 210 行（`LandingRsi.tsx`），全部在阈值内。
> 基线：`main` @ `93bd607`（工作区仅有未跟踪的 `deploy/`、`docs/plans/*/verify/` 等历史产物）。
> **基线测试核对（v2 评审轮实跑，`npm test`，5m33s）**：两个数字必须一起记，v1 把它们混为一谈——
> **文件级** `Test Files 1 failed | 331 passed | 1 skipped (333)`，**用例级** `Tests 2 failed | 6521 passed |
> 4 skipped (6527)`。唯一失败文件是 `tests/unit/api-docs/connected-installer.test.ts`，失败用例是
> `configures credentials, protects files and repeats without downloading or rewriting` 与
> `retains pending configuration and resumes confirmation with the same key`（v1 写作「3 条用例」，实为 2 条）。
> **该文件单跑是 29/29 全绿**（4m20s），所以这 2 条确实是负载下的超时抖动而非断言失败——v1 的定性对了，
> 数字错了。实现节点**先复跑一次确认基线**，再开始改动；
> 若这 2 条仍红，以「除它之外全绿，且用例级总数 = 6527」为基线。
> 凡涉及现码的论断，一律以 `src/**` 现码为准，不以 `.claude-index/index.md` 为准；每条都已回到现码核对，并在
> 文中以 `path:line` 标注（「现码锚点」）。
> 编号沿用本仓库既有习惯：需求 `L-n`、验收 `AC-106` 起（现有最高 `AC-105`，见
> `docs/plans/agent-intelligent-router/spec.md`）、风险 `R-48` 起（现有最高 `R-47`）、工作包 `LP-n`（避开已被占用的 `W`、`P2`、`W3` 前缀）。

---

## 评审记录

> 评审轮次：v1 → **v2**。评审对象：本文件全部 14 节 + 5 个附录。
> 评审维度：**可行性**（现栈能不能落地）、**完整性**（边界、错误路径、发布）、**一致性**（与 `CLAUDE.md`
> 及现码既有约定是否打架）、**规模适度**（过大还是欠定义）。
> 方法：凡文档对现码下结论的，一律打开 `src/**` / `tests/**` / `README.md` 核对，不采信 v1 的转述；
> 基线测试与类型/构建闸门在本机实跑过一次（结果写进文首基线块）。
> 处置：**P0 = 照 v1 写必然编译失败或自相矛盾**，**P1 = 会漏改/漏测或让文档说错话**，两者均在正文修复；
> **P2 = 事实或措辞瑕疵**，已修复的标注「已改」，未改的保留给实现者当提醒。
> 统计：**P0 × 3、P1 × 9（均已修复）、P2 × 10**。

### P0（阻断级：照 v1 落地会直接失败）

| ID | 位置 | 问题 | 现码证据 | 处置（v2） |
|---|---|---|---|---|
| P0-1 | §7.2、§9.1、§9.2、§9.4、§9.7 | CTA 写成 `Button asChild variant="primary"` 与 `Button variant="primary" href="/console/agent"`，但 `Button` **没有 `asChild`、也没有 `href`** | `src/components/ui/Button.tsx:30-41`：`ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>`，组件渲染 `<button>`；全 `src/**` 搜 `asChild` 命中 0 次。把 `href` 传给 `ButtonProps` 是 `tsc` 报错，`<Link><Button/></Link>` 则是非法的 `<a><button>` 嵌套 | 新增 `CTA_PRIMARY`/`CTA_SECONDARY`/`CTA_HEADER` 三个类常量（§7.2），全部 CTA 改为 `<Link className={…}>`，与既有先例 `OverviewPanel.tsx:217-222` 同款；顺带解决 44px（`h-11` 只能来自类常量，`Button` 尺寸阶梯最大 `h-10`） |
| P0-2 | §9.6 | 代码块写 `CopyButton text={QUICKSTART_SNIPPET}` | `src/components/ui/CopyButton.tsx:44-53`：prop 名是 **`value`**（`CopyButtonProps { value; label?; ariaLabel?; size?; className?; onResult? }`），`text` 不存在 | 改为 `<CopyButton value={QUICKSTART_SNIPPET} label={t('landing.quickstart.codeLabel')} />` |
| P0-3 | §8.3、§9.6 vs AC-108 | AC-108 要求落地页「零 `/api/` 字面量」，而同一份设计要求 `QUICKSTART_SNIPPET` 里必须有 `https://your-router.example/api/v1/messages` | `QUICKSTART_SNIPPET` 定义在 `landing-content.ts`（§8.3），落在 `src/components/landing/**`，正是 AC-108 的扫描范围；AC-112 还专门把 `your-router.example` 列进白名单，两条 AC 互相打脸 | AC-108 改为「零 `fetch(`、零 `db`/`sqlite`/`@/lib/**` import、零会话探测；`/api/` 白名单**恰好 1 处**」，并在 §8.3 的常量注释里写明为什么要留这一处 |

### P1（严重：会漏改、漏测，或让文档说出与现码不符的话）

| ID | 位置 | 问题 | 现码证据 | 处置（v2） |
|---|---|---|---|---|
| P1-1 | §1.2、§2.1 L-5、§3.3 | 改名范围写成「11 个字典文件 / 13 条值」，实际是 **12 个文件 / 18 条值（每种语言 9 条）+ 4 处注释** | 逐文件数 §3.3 的表：nav 1 + agent 3 + agent-capability 1 + install 1 + intelligence 1 + intelligence-capability 2 = 9 条/语言 × 2 = 18；文件 6 × 2 = 12。按「11 个文件」做会漏掉整整两个命名空间 | 三处计数全部改为 12 / 18，并在 §3.3 增加「计数核对」与逐命名空间明细 |
| P1-2 | AC-116、R-53 | 改名验收写成「字典里不再有 `我的 Agent` / `My Agent`」，是**大小写敏感**的字面量检查 | `en/agent-capability.ts:16` 是 `…remind my Agent that…`、`en/intelligence-capability.ts:210` 是 `Why did my Agent get no hint?`，都是小写 `my`。10 处英文里有 2 处会被这个测试放过 | AC-116 改为大小写不敏感 `/\bmy\s+agent\b/i` + `我的\s*Agent`，并要求 0 命中；另加「提及 `Agent` 的行数不超过基线（en 91 / zh 104）」防止再次漂移 |
| P1-3 | §5.4、AC-128 | 说「`openGraph` 只覆盖 `url/title/description`，图片继续用根布局的 `/brand-mark.png`」 | Next 的元数据是**按字段替换**而非深合并：页面一给 `openGraph`，根布局的整个 `openGraph`（`src/app/layout.tsx:70-83`，含 `images: [/brand-mark.png 512²]`）就被替换，分享卡会没有图 | `generateMetadata` 里**完整重写** `openGraph`（含 `type/siteName/images`），AC-128 断言页面里确实写了 `images` 与 `512` |
| P1-4 | AC-123 vs §9.1、§4.4 | AC-123 要求「所有 CTA ≥ 44px」，§9.1 又要求头部 CTA 是 `h-9`（36px） | `Button.tsx:23-28` 的尺寸阶梯为 `sm h-8 / md h-9 / lg h-10 / icon h-9`，**不存在 44px 档**；控制台顶栏本身也是 36px | AC-123 收窄为「页内 CTA（hero×2、rsi×1、收尾×2）≥44px，头部 CTA 36px」，并说明 36px 仍高于 WCAG 2.5.8(AA) 的 24px 下限 |
| P1-5 | AC-121 vs §4.3 | AC-121 写「landing 目录无 `animate-` 类」，§4.3 又允许 hero 用一次 `animate-fade-in` | `globals.css:291-300` 的 reduced-motion 规则会把所有动画归零；但按 AC-121 字面写测试，`animate-fade-in` 会让它红 | AC-121 改为「只允许 `animate-fade-in` 恰好一处，其余 `animate-*` 零、`@keyframes` 零新增」 |
| P1-6 | §4.5、附录 B-3、R-50 | 把「无文字」交给「连通域数量 + 边缘笔直度」断言，但没给任何阈值 | `design/README.md:39-45` 记录的品牌流水线断言全部是**可写下来的数值规则**（角点、色线、峰值绿度、居中率），从没有这类启发式；无阈值的启发式永远为真，等于给最高风险发假通过单 | 改为：机器侧断言**每个像素落在 `#121212`↔`#3ecf8e` 色线上（容差 ≤12）**（与品牌流水线同一条规则，非本色字形必越界）+ 四角/边中点纯色；人眼侧新增 §10.5 第 8 步（100%/400% 复核，证据落 `verify/`） |
| P1-7 | §6.1 的 README 行、AC-127 | README 变更只列了 §17 标题、§7.1/§17 的 6 处文案、新增 §19、§12 品牌章节 | `README.md:302-304` 明写「`/` → `/console` 由 next.config.ts 重定向，本目录下没有 page.tsx」——删掉重定向后这段立即成为僵尸文档，而 v1 的自检还以「无僵尸注释」为卖点 | §6.1 该行补上「§2 目录结构树改写」，AC-127 增加第四项断言（`not.toContain('没有 page.tsx')`），§7.5 同步点名 |
| P1-8 | 附录 B-1、附录 C、§5.7 | prompt 要求生成 1600×1000，却要发布 2400×1500 的 `@2x`（「由主图放大 / 二采」），等于把栅格放大 1.5 倍 | 品牌流水线的方向相反且是既有纪律：`design/README.md:6-17` 用 1254² 主图产出 1024/512/256/64。放大出的 `@2x` 只会糊，380 KB 预算全花在插值上 | 主图改为 **2400×1500**；`@2x` = 主图重编码（不缩放），`hero-rsi.png` = 降采样到 1600×1000；附录 B-1/B-3/C 与 §5.7 同步 |
| P1-9 | 文首基线块、§10.1、AC-129 | 基线写成 `331 passed / 1 failed`，并说「3 条用例 15s 超时」 | 本机实跑：文件级 `1 failed · 331 passed · 1 skipped (333)`，用例级 `2 failed · 6521 passed · 4 skipped (6527)`；失败用例是 `connected-installer.test.ts` 的 2 条，且**该文件单跑 29/29 全绿**（4m20s），属负载超时。v1 把文件数当用例数，量级差 20 倍 | 文首与 §10.1 都改为两组数字并列，写明失败用例名与「单跑全绿」的证据；AC-129 要求逐项比对两组数字 |

### P2（已修/提示：不阻断，但会让人返工或说错话）

| ID | 位置 | 问题 | 处置（v2） |
|---|---|---|---|
| P2-1 | AC-109 | 「`h2` 出现在每个 `section`」与 §9.2 的 hero（一个 section，只有 `h1`）自相矛盾 | 已改：除 hero 外每个 section 有 `h2`，并注明 v1 措辞会写出必红的测试 |
| P2-2 | §6.1 标题 | 「修改的既有文件（15 行 / 20 个文件）」——表里是 20 行，标题自己就不一致 | 已改为「20 个文件 / 20 行表」 |
| P2-3 | §4.1 亮度段 | 两处估值偏离实测：`--on-brand` on `--brand` 实为 **9.41:1**（v1 写 11:1）；浅色 `--brand` on 白实为 **5.83:1**（v1 写 5.3:1） | 已改，并把六组实算值写死，AC-124 直接引用，避免实现者照旧数字写红测试 |
| P2-4 | 附录 A `landing.quickstart.step1.body` | 表格单元里嵌套反引号（`` `…创建 `ar-` 开头…` ``），Markdown 表格会从这里断掉；且用词与侧栏 `nav.myKeys.label`「我的凭证」不一致 | 已改：去掉嵌套反引号，用词对齐 `zh-CN/nav.ts:31` |
| P2-5 | 附录 A `landing.hero.note` / `landing.rsi.acronym` | 中文排版瑕疵：两个汉字串之间多一个空格（`RSI进化 需要账号`）、全角 `＝` 混半角逗号 | 已改为 `RSI进化需要账号。` 与 `RSI = Recursive Self-Improvement（递归自我改进）` |
| P2-6 | 附录 A `landing.quickstart.title` | zh「三条命令接入」与 en「Three steps to your first request」语义不一致（是三步，不是三条命令；代码块只有一段 curl） | 已改为「三步完成第一次调用」 |
| P2-7 | §7.5 | 删重定向给了两个选项（留空 `redirects()` 或整键删除），下游任选会让下一轮无法判断意图 | 已定稿：整键删除；并说明 AC-106 两种都能过，所以这条只能靠文档约束 |
| P2-8 | §10.3 | 未登记既有闸门 `tests/unit/brand-assets.test.ts:682-698`「every design python script parses」——新增 `design/build-landing-assets.py` 会自动落进这条测试 | 已补一行，要求脚本是合法 Python 3 且不在模块级碰网络/密钥 |
| P2-9 | §6.2 | `design/build-landing-assets.py` 估 ~180 行，与它的职责（4 个产物 + `--check-only` + 6 条断言 + 降采样 + JPEG 重编码）不匹配；默认依赖也没写 | 已改为 ~260 行，并声明**只用 Pillow**（品牌脚本已依赖，不新增 pip 依赖） |
| P2-10 | §3.3 | v1 只声明「只改字典」，没给证据证明字典之外没有用户可见残留 | 已补实测证据：`src/**` 非字典位置仅 4 处注释 + 1 处测试注释，无用户可见文案 |

### 评审过程留下的两个正面结论（v1 做对了，不要在下游被"优化"掉）

1. **硬约束全部核对无误**：`tests/ui/i18n-dictionary.test.ts:32-34/61-72/99-102/120-131` 的四条钉、
   `NAV_ITEMS = 18`（4 个文件）、`vitest.config.ts:19` 的闸门范围、`i18n-coverage.test.ts:481` 与
   `pages.test.ts:99-103` 的 `PAGE_FILES`、`globals.css` 的令牌值与 `.skip-link`/`.label-caps`/`.text-balance`、
   `BrandMark` 的 `size`/`withWordmark`、`screenshot-01.png` 的 3055×1622/348 KB、`AGENT_HREF`、`nav.ts:134`、
   79 条 landing 键的计数与命名规则 —— 逐条回到现码与测试文件确认，**v1 的转述准确**。
2. **「只改嘴不改骨架」的边界正确**：字典之外确实没有用户可见的旧名字（见 P2-10 的证据），
   所以不需要碰 console 组件，也不需要动路由/表/协议头。

---

## 0. 一页纸摘要（先读这个）

一句话：**给这个自托管网关补一个真正的顶级落地页，并把它与内部功能的新名字「RSI进化」对齐。**

今天打开站点根路径，你不会看到任何页面——`next.config.ts:17-25` 把 `/` 以 307 重定向到 `/console`，
注释写着「the product has no marketing page」。同时，成员页 `/console/agent` 的中文标题是「我的 Agent」，
英文是「My Agent」，一个既不自解释、也无法承载「这个功能到底在做什么」的名字。

本轮做三件事：

1. **建 `src/app/page.tsx`（`/`）**：一个纯服务端渲染、零外部请求、双主题双语言的顶级落地页。它复用控制台
   那套 C10 设计令牌与 i18n 字典，不引入第二套视觉语言，也不引入任何新的运行时依赖。
2. **删掉 `/` → `/console` 的重定向**，并同步反转钉死它的那条测试（`tests/unit/toolchain.test.ts:152-156`）。
3. **把「我的 Agent」改名为「RSI进化」**（英文 `RSI Evolution`）：只改**用户可见文案**，共 12 个字典文件里的
   18 条值（每种语言 9 条）+ 4 处注释；路由 `/console/agent`、表名 `agent_*`、API `/api/me/agent/**`、代码标识符**全部不动**
   （理由见 §3.3）。落地页的叙事主线也围绕 RSI进化，主 CTA 直接落到 `/console/agent`。

产出边界：本轮**不写实现代码**，不新增数据库表、不新增环境变量、不新增 REST 路由、不加客户端 JS 框架无关依赖。
下游实现可以逐行照着 §6 的文件表与 §9 的逐 section 规格落地，不需要再回来提问。

---

## 1. Overview（概述）

### 1.1 现状与问题

**问题一：`/` 根本不是一个页面。** 现码 `next.config.ts:17-25`：

```ts
async redirects() {
  return [ { source: '/', destination: '/console', permanent: false } ];
},
```

文件头注释（`next.config.ts:6-8`）把这件事说得很直白：「send the site root to the console (**the product has
no marketing page**)」。`src/app/` 下没有 `page.tsx`——`list_dir` 只有 `api/ console/ login/ globals.css
layout.tsx icon.png apple-icon.png`。所以一个不知道 `/console` 的访客第一次访问域名，会 **307 到一个「控制台」**，
然后看到的是登录/游客遮罩（`src/app/console/layout.tsx:12-24` 明确写了「Guest first」）。一个网关产品对外的第一句话
是「请登录」，这是本品最贵的一处体验缺口：它没有「这是什么、为什么值得用、我能拿到什么」的立面。

**问题二：核心功能的名字没有信息量。** `/console/agent` 今天叫「我的 Agent」（`src/i18n/messages/zh-CN/nav.ts:23`），
而它实际做的事是：把成员明确保存的**记忆**与提炼出的**基因**，在后续请求里自动注入模型上下文，并用快速模型做
**反思**与学习，产出**建议**而不是直接改用户数据（`src/i18n/messages/zh-CN/agent.ts:8`：
「让你的模型记住你，并从经验里变得更好。」）。这正是一个 RSI 回路（Recursive Self-Improvement，递归自我改进），
但「我的 Agent」这个名字既与「AI Agent」这个泛化词撞车，也无法在侧栏 5 个汉字的宽度里讲清楚它是个**进化机制**。

### 1.2 要建什么

- **顶级落地页 `/`**：一条从「这是什么」到「为什么可信」到「怎么接入」的完整叙事，8 个 section（§9），
  全服务端渲染，只有一个客户端孤岛（复制按钮）。
- **从落地页进入功能界面**：主 CTA「进入 RSI进化」直接落到 `/console/agent`；次 CTA「进入控制台」落到 `/console`；
  另有两个**公开**入口 `/console/docs`、`/console/install`（`nav.ts:209-226` 里 `public: true`，不需要会话）。
  三种身份（游客 / 成员 / 管理员）的落点行为在 §5.6 逐条推演过。
- **名字统一**：控制台侧栏、页面标题、加载失败标题、页签分组名、安装页的「打开…」链接、管理员「查看内容」的
  隐私提示、能力感知的问答与链路原因，全部改口为「RSI进化」/「RSI Evolution」。
- **风格统一顶级**：不新建色板、不新建字体、不新建圆角体系；直接复用 `globals.css` 的 C10 令牌与
  `tailwind.config.ts` 的映射（§4.1 给了逐项对照表）。视觉参考是 Anthropic 官网的克制排版 + Supabase 仪表盘的
  深色薄荷绿点睛——这两者本来就是本项目 C10 的取值来源（`--bg:#121212`、`--brand:#3ecf8e`）。
- **图标与图片**：图标一律用已在依赖里的 `lucide-react@0.468`，且**只准用 `nav.ts` 已 import 过的那 18 个**
  （避免版本里不存在导出导致构建失败）；图片走 `codex` CLI 内置 `image_gen` 生成主视觉 + 一张 Unsplash 实景图作为
  收尾色带，二者都**下载后提交进仓库**，运行时不访问第三方（§4.5、附录 B、附录 C）。

### 1.3 设计主线（四条取舍）

1. **落地页是控制台的一部分，不是它的广告。** 所以容器宽度沿用 `max-w-console`（1200px，
   `tailwind.config.ts:106-108`）、深色沿用以 `:root` 为默认（`globals.css:15-46`）、字阶沿用
   `text-2xl/xl/lg/base/sm`，只在**展示级标题**上借用 Tailwind 默认的 `text-4xl/5xl/6xl`（`4xl` 已有先例：
   `src/components/console/docs/DocsWorkbench.tsx:60` 用 `text-3xl sm:text-4xl`；`5xl/6xl` 只出现在 hero 一处）。不引入 `Inter`/`Geist` 等 Web 字体——
   `src/app/layout.tsx:24` 已经写死「C10 mandates the system font stack」。
2. **零 JS 的静态叙事段。** 落地页没有任何交互状态、没有滚动动效、没有 `IntersectionObserver` 揭示动画。
   理由不是省事，而是三件事实：`prefers-reduced-motion` 已经全局归零动效（`globals.css:291-300`）；无 JS 的渲染
   保证首屏在任何客户端都可读；控制台的「顶级」感来自密度与确定性，而不是营销动画。唯一的客户端组件是
   已存在的 `CopyButton`（`src/components/ui/CopyButton.tsx`）。
3. **证据优先于形容词。** 落地页上的每个数字都必须能在仓库里数出来（§9.5 的四个事实常量），每张图都必须是真的
   （`public/screenshot-01.png` 是本项目自己跑起来的控制台截图，`README.md:113-120` 记录了它的来源）。不写
   「提升 300%」这类无法证伪的话；对 RSI 的效果，诚实的答案就是仓库里已有的**留出组对照**
   （`agent_effect_daily`，见 `.claude-index/index.md` 表说明）。
4. **改名只改「嘴」，不改「骨架」。** 用户可见文案全改；URL、表、列、API 路径、代码标识符全不改。原生
   Next.js 路由 `/console/agent` 一旦改名就是**破坏性变更**（外部书签、`README` 里的 7 处引用、`AGENT_HREF`
   常量、安装票据里的深链都可能引用它），而本轮的价值不在那个 URL 上。

### 1.4 成功的样子（用户视角的三个场景）

- **陌生人**打开域名：3 秒内知道「这是一个自托管的 AI 网关，而且它会把经验沉淀下来变成 RSI进化」，
  不需要登录就能读文档、看安装指令。
- **工程负责人**打开域名：能从能力网格里认出自己关心的那几项（双协议、模型路由、凭证池、机场出网、
  媒体能力、观测与计费），并相信数据不出自己的机器。
- **已登录成员**点「进入 RSI进化」：直接落到 `/console/agent`，侧栏那一项已经叫「RSI进化」，
  页面标题也是「RSI进化」，没有一处还叫「我的 Agent」。

---

## 2. Scope（范围）

### 2.1 做（In scope）

| # | 内容 | 交付物 |
|---|---|---|
| L-1 | 新增 `/` 落地页（8 个 section，纯服务端渲染） | `src/app/page.tsx` + `src/components/landing/*` |
| L-2 | 删除 `/` → `/console` 的 307 重定向 | `next.config.ts` |
| L-3 | 反转钉死该重定向的测试 | `tests/unit/toolchain.test.ts` |
| L-4 | 落地页文案进 i18n 双语字典（新命名空间 `landing`） | `src/i18n/messages/{en,zh-CN}/landing.ts` + 两个 `index.ts` |
| L-5 | 「我的 Agent」→「RSI进化」/「RSI Evolution」文案改名 | 6 个字典命名空间 × 2 语言 = **12 个文件 / 18 条值** |
| L-6 | README 与项目索引同步（§17 标题、6 处正文、新增 §19） | `README.md` |
| L-7 | 主视觉 AI 生图（codex CLI `image_gen`）+ 资产构建脚本 | `design/ai/landing-*.png` + `design/build-landing-assets.py` + `public/landing/*` |
| L-8 | Unsplash 实景图落库（下载提交，附 CREDITS） | `public/landing/closing-band.jpg` + `public/landing/CREDITS.md` |
| L-9 | 新增闸门测试（路由/文案/设计/对比度/资产/改名残留） | `tests/unit/landing/*.test.ts` + 1 个改名残留测试 |
| L-10 | 落地页元数据（title/description/OG/robots）与浅深双主题 | `src/app/page.tsx` 的 `generateMetadata` |

### 2.2 不做（Out of scope，每条都有理由）

| 不做 | 理由 |
|---|---|
| 不改路由 `/console/agent` → `/console/rsi` | 破坏性：外部书签、`README` 多处引用、`AGENT_HREF`（`Sidebar.tsx:18`）、`nav.ts:134` 都要动；本轮价值在文案而不在 URL。想要它的人可以在下一轮连 301 一起做。 |
| 不改数据库表名 / 列名（`agent_genes` 等） | 迁移成本与风险与收益完全不成比例，且这些名字对用户不可见。 |
| 不改代码标识符（`agent`、`AgentPanel`、`AGENT_HREF`、`useAgentInboxCount`…） | 同上；且 `agent` 在本仓库是**领域词**（基因/记忆/反思的宿主），改它等于重写。 |
| 不加 `NAV_ITEMS` 新条目 | 条目数被 4 个测试钉死为 18（见 §3.4 第 3 条）；落地页不需要进侧栏，加它只会制造 4 处红色。 |
| 不引入 `framer-motion`、`next/image`、`sharp`、图标库、字体库 | 每一个都新增运行时或构建期依赖。`BrandMark` 的注释（`src/components/brand/BrandMark.tsx:16-21`）已经把「不用 `next/image`」的理由写清楚了：图是预尺寸 PNG，`next/image` 只会把 `sharp` 拖进生产运行时。这条先例直接适用于落地页。 |
| 不做滚动揭示 / 视差 / 打字机 / 轮播 | 与「无 JS」主线冲突，且 `prefers-reduced-motion` 下全部要另写一套。 |
| 不做 CMS / 后台可编辑文案 | 文案是 i18n 字典的一部分，编译期校验；给营销页开一张表是过度设计。 |
| 不做 A/B、埋点、第三方分析脚本 | 本项目定位「数据留在自己机器上」，第一方埋点尚无可信口径；需要时另立项。 |
| 不做多语言第 3 种语言 | 加语言是四步改动（`src/i18n/types.ts:15` 注释指向 README §15），与本轮无关。 |
| 不重截控制台截图 | 需要跑起服务 + 桩上游（`scripts/test-api.ps1`），且新截图里才有「RSI进化」字样。本轮复用已提交的 `public/screenshot-01.png`，把「带 RSI进化 的新截图」登记为 D-2 延后项。 |

### 2.3 不破坏什么（零回归清单）

落地页与改名**必须**保持以下行为逐字节不变，并由 §10.3 的既有测试继续钉住：

1. `/console` 及全部子页对游客返回 200 并渲染 `GuestMask`（`src/app/console/layout.tsx:20-23` 的产品决定）。
2. `/login` 的 `force-dynamic`、`?next=` 清洗（`nav.ts:376-397`）与「过期会话」提示。
3. `NAV_ITEMS` 仍是 18 项，`requiresAuth`/`adminOnly`/`public` 三标记不变（`nav.ts:77-236`）。
4. `shell.product.definition`（`AI 协同进化路由平台` / `AI Routing and Co-Evolution Platform`）与
   `meta.site.description` 的包含关系不变——`tests/ui/i18n-dictionary.test.ts:52-59` 钉了这两条，落地页**复用**
   它们而不改写。
5. 品牌资产流水线、`BrandMark` 的 srcSet 与浅色 plate 切换逻辑不变。
6. 根布局的 `robots: { index: false, follow: false }` 对其**他**页面继续生效（只有落地页在元数据里覆盖，§5.4）。
7. `request_logs`、`agent_*` 表、全部 174 个 API 路由一行不动。

---

## 3. 命名：从「我的 Agent」到「RSI进化」

### 3.1 名词表

| 名词 | 定义 | 首次出现位置 |
|---|---|---|
| **RSI 进化** | 本品的成员侧能力总称：记忆 + 基因 + 反思 + 自动加持构成的一个递归自我改进回路。中文标签固定为 `RSI进化`（3 个拉丁 + 2 个汉字，无空格无引号），英文为 `RSI Evolution`。 | 侧栏、页面标题、落地页 `#rsi` |
| **RSI（Recursive Self-Improvement）** | 该回路的学术名字。**全文只在落地页 `#rsi` 段落出现一次**并写出英文全称，避免读者对着三个字母猜。 | 落地页 `landing.rsi.acronym` |
| **基因 / 记忆 / 反思 / 加持** | 回路四段，沿用现词典既有译名（`agent.tabs.genes/memories`、`activity`，以及 `x-aragon-agent` 请求头）。 | 落地页 `#rsi` 四步 |
| **AragonRouter** | 产品名，不改。 | 品牌 lockup |

### 3.2 双语命名矩阵（唯一事实来源）

| 场景 | zh-CN | en |
|---|---|---|
| 侧栏标签 | `RSI进化` | `RSI Evolution` |
| 页面标题（`<title>` 与 `h1`） | `RSI进化` | `RSI Evolution` |
| 加载失败标题 | `“RSI进化”加载失败` | `RSI Evolution could not be loaded` |
| 页签分组无障碍名 | `“RSI进化”分区` | `RSI Evolution sections` |
| 安装页链接 | `打开「RSI进化」` | `Open RSI Evolution` |
| 能力感知问答 | `路由站会提醒「RSI进化」它能做图像、视频和语音吗？` | `Does the router remind RSI Evolution that it can make images, video and speech?` |
| 能力感知链路标题 | `为什么 RSI进化 没收到提示？` | `Why did RSI Evolution get no hint?` |
| 能力感知拒绝原因 | `成员在「RSI进化」页面关闭了能力提示。` | `The member turned Capability hints off on their RSI Evolution page.` |
| 管理员查看内容提示 | `…用户可以在「RSI进化 → 设置 → 隐私」里看到有人查看过。` | `…the user can see that it happened in RSI Evolution, Settings, Privacy.` |
| README §17 标题 | `## 17. RSI进化（反思 / 基因 / 记忆）` | （README 是中文文档，无英文版） |

汉字计数核对：`RSI进化` = 2 个汉字，**远低于**导航标签 ≤ 5 汉字的钉（`tests/ui/i18n-dictionary.test.ts:127-131`）
和按钮/徽标 ≤ 6 汉字的钉（同上 `:120-125`）。这是「RSI进化」能在侧栏安全使用的最硬前提。

### 3.3 改名边界（改 / 不改）

**要改（全部用户可见）：**

| 文件 | 行 | 现值 → 新值 |
|---|---|---|
| `src/i18n/messages/zh-CN/nav.ts` | 23 | `'我的 Agent'` → `'RSI进化'` |
| `src/i18n/messages/en/nav.ts` | 21 | `'My Agent'` → `'RSI Evolution'` |
| `src/i18n/messages/zh-CN/agent.ts` | 3 / 6 / 10 / 15 | 注释、`agent.page.title`、`agent.page.loadFailedTitle`、`agent.tabs.label` |
| `src/i18n/messages/en/agent.ts` | 2 / 10 / 14 / 19 | 注释与同三条键 |
| `src/i18n/messages/zh-CN/agent-capability.ts` | 2 / 13 | 注释与 `agent.capability.aboutQ` |
| `src/i18n/messages/en/agent-capability.ts` | 2 / 16 | 注释与同一条键（第 16 行是小写 `my Agent`） |
| `src/i18n/messages/zh-CN/install.ts` | 56 | `install.agentLinkText` |
| `src/i18n/messages/en/install.ts` | 68 | `install.agentLinkText` |
| `src/i18n/messages/zh-CN/intelligence.ts` | 324 | 管理员 RevealDialog 的隐私提示 |
| `src/i18n/messages/en/intelligence.ts` | 336 | 同一条 |
| `src/i18n/messages/zh-CN/intelligence-capability.ts` | 187 / 229 | `chainTitle`、`chainReasonMemberHints` |
| `src/i18n/messages/en/intelligence-capability.ts` | 210 / 258 | 同两条（第 210 行是小写 `my Agent`） |

**计数核对（v2 已核准）**：上表 **12 个文件**、**18 条值**（每种语言 9 条 = nav 1 + agent 3 +
agent-capability 1 + install 1 + intelligence 1 + intelligence-capability 2）、**4 处注释**（zh `agent.ts:3`、
en `agent.ts:2`、zh/en `agent-capability.ts:2`）。v1 写的「11 个文件 / 13 条值」是漏算：照它做会漏掉
`agent-capability` 与 `intelligence-capability` 里的 4 条值，而它们正是 §3.2 命名矩阵中两条「能力感知」
文案的宿主。

**两处英文是大写敏感陷阱**：`en/agent-capability.ts:16`（`Does the router remind my Agent that…`）与
`en/intelligence-capability.ts:210`（`Why did my Agent get no hint?`）用的是小写 `my`。拿 `My Agent` 去查找
会**漏掉这两处**——这就是 AC-116 必须写成大小写不敏感的原因（见 §10.2）。

**边界已核（v2 新增证据）**：在 `src/**` 全量搜 `My Agent` / `my Agent` / `我的 Agent`，字典之外只有
**4 处注释**（`components/console/agent/agent-types.ts:2`、`components/console/api/agent.ts:46`、
`components/console/api/index.ts:302`、`components/console/intelligence/capability/CapabilityChain.tsx:251`）
与 **1 处测试注释**（`tests/ui/pages.test.ts:676`），**没有任何用户可见文案**。所以「只改字典」是完整的：
不需要动 console 组件，也不该顺手改这 5 处注释——它们描述的是真实路由，不是僵尸注释。

**不改（列出来是为了防止下游「顺手」改）：**

- `src/app/console/agent/page.tsx`、`src/components/console/agent/**`（30 个文件）、`AGENT_HREF = '/console/agent'`
  （`Sidebar.tsx:18`）、`nav.ts:134` 的 `href`。
- 所有 `agent_*` 表与列；所有 `/api/me/agent/**`、`/api/admin/agent/**`、`/api/v1/agent` 路径。
- `x-aragon-agent` 请求/响应头与 `agent_applied` 日志列（对外协议，改名即破坏性变更）。
- `landing` 之外**不新增** i18n key，不改任何既有 key 的**名字**（只改值）。这一点很重要：`MessageKey` 派生自
  英文树，改名 key 会让 `src/i18n/types.ts:38` 与所有 `t()` 调用一起编译失败，收益为零。

### 3.4 会撞上的硬约束（四条，实现前先读）

1. **双语必须同键同值域**。`ZH_KEYS` 必须与 `EN_KEYS` 完全相等（`tests/ui/i18n-dictionary.test.ts:32-34`）；
   zh 值必须**不等于** en 值且**含汉字**（`:61-72`，`NON_TRANSLATED_KEYS` 只放行 3 条既有键）。所以
   `RSI进化` / `RSI Evolution` 成立，而 `RSI` / `RSI` 不成立——**因此任何「纯数字/纯拉丁」的展示值都不能做成字典
   键**，必须留在代码里的内容常量（这正是 §8.3 把「证据带」的四个数字放进 `landing-content.ts` 的原因）。
2. **键名格式**：`/^[a-z]+(\.[A-Za-z0-9]+)+$/`（`tests/ui/i18n-dictionary.test.ts:99-102`）。`landing.hero.ctaPrimary` ✓，
   `landing.hero.cta_primary` ✗，`landing.RSI.title` ✗（首段必须全小写）。
3. **`NAV_ITEMS` 长度 = 18**，被四处钉死：`tests/ui/airports-nav.test.ts:41`、
   `tests/ui/billing/nav-and-gates.test.tsx:94`、`tests/ui/media/member-access.test.tsx:73`、
   `tests/ui/tier-nav.test.ts:146`。**本轮不改条目数**，只改一条 label 的值。
4. **文案扫描器的盲区必须补上**。`tests/ui/i18n-coverage.test.ts:480-481` 与 `tests/ui/pages.test.ts:99-103`
   的 `PAGE_FILES` 只覆盖 `app/layout.tsx`、`app/login/**`、`app/console/**`；新的 `app/page.tsx` 与
   `app/(landing)` 都不在扫描范围内，汉字硬编码与未翻译文案会被放过。**必须把 `app/page.tsx` 加进这两处**
   （`app/landing/**` 若采用则一并加）。注意 `sourceFiles('components')` 是递归的，所以
   `src/components/landing/**` 自动被 `COMPONENT_FILES` 覆盖，不需要额外登记。

---

## 4. 视觉基调：风格怎么统一

### 4.1 只复用，不新建（token 对照表）

落地页**不得**新增任何颜色字面量、圆角或字体。下表是逐项用法，全部来自现码：

| 令牌（`globals.css`） | 值（dark / light） | 落地页用法 |
|---|---|---|
| `--bg` | `#121212` / `#ffffff` | 页面底色（`body` 已设，无需重复） |
| `--surface` | `#171717` / `#f8f8f8` | section 卡片底 |
| `--surface-2` | `#1f1f1f` / `#f1f1f1` | 卡片内嵌套块、代码块底 |
| `--border` / `--border-strong` | `#2a2a2a` / `#3a3a3a` | 卡片 1px 边、分隔线、`kbd` 边框 |
| `--text` | `#ededed` / `#1a1a1a` | 标题与正文 |
| `--text-muted` | `#8f8f8f` / `#6b6b6b` | lead、caption、脚注 |
| `--brand` | `#3ecf8e` / `#0a7448` | 主 CTA 底、图标、`#rsi` 强调、焦点环 |
| `--brand-hover` | `#24b47e` / `#085e3a` | 主 CTA hover |
| `--on-brand` | `#04150d` / `#ffffff` | 主 CTA 文字 |
| `--brand-soft` | `rgba(62,207,142,.12)` / `rgba(10,116,72,.1)` | hero 顶部径向光晕（与 `/login` 同一手法） |
| `--dot` | `rgba(255,255,255,.055)` / `rgba(0,0,0,.065)` | `.dot-grid` 背景纹理 |
| `--radius-card` = 8px | — | 全部卡片与图片圆角（`rounded-card`） |
| `--radius-control` = 6px | — | 按钮与代码块（`rounded-md`） |
| `shadow-card` / `shadow-pop` | 见 `tailwind.config.ts:109-113` | 卡片 / 浮层 |
| 字体栈 | 系统字体（无 Web 字体） | 全部文本 |
| 字阶 | `2xs 11 · xs 12 · sm 13 · base 14 · lg 16 · xl 20 · 2xl 24` | 正文 `base`、lead `lg`、section 标题 `2xl`、eyebrow `2xs` |
| 展示级 | Tailwind 默认 `4xl/5xl/6xl` | **只用于** hero `h1`（先例：`src/components/console/docs/DocsWorkbench.tsx:60` 已用 `text-3xl sm:text-4xl`，即 4xl 是既有放宽；5xl/6xl 是本轮新增的展示级，仅一处使用） |
| `.label-caps` | 11/16 600 +0.08em | 每个 section 的 eyebrow（`platform`/`rsi`/`proof`/`quickstart`） |
| `.mono` / `.tabular` | — | 代码块、数字 chip |
| `.dot-grid` | 22px 网格 | **只用在** hero 与收尾色带（两处，避免全页噪点） |
| `.text-balance` | `text-wrap: balance` | 所有 `h1`/`h2`/lead（Anthropic 式平衡断行） |
| `.skip-link` | 聚焦时出现 | 落地页第一个可聚焦元素 |

亮度关系（实现时按 §10.2 AC-124 用测试算，不靠肉眼；**v2 用 WCAG 相对亮度公式实算过一轮**，v1 的两处
估值已更正）：`--text` on `--bg` = **16.0:1**；`--text-muted` on `--bg` = **5.79:1**；`--brand` on `--bg` =
**9.39:1**；`--on-brand` on `--brand` = **9.41:1**（v1 写 11:1，偏高）；浅色下 `--brand:#0a7448` on
`#ffffff` = **5.83:1**（v1 写 5.3:1，偏低）；浅色 `--text-muted` on `#ffffff` = **5.33:1**。
全部 ≥ 4.5:1，正文与小字都过 AA。AC-124 的断言就按这六组写死期望值，避免实现者照 v1 的数字写出红测试。

### 4.2 版式与节奏

- **容器**：`mx-auto w-full max-w-console px-6 lg:px-8`（1200px，与控制台一致）。
- **section 垂直节奏**：`py-20 lg:py-28`；section 之间用 `border-t border-border` 分隔而不是大色块切换——
  这是 Supabase 的做法，也与控制台 `ProductIntro`（`src/components/console/ProductIntro.tsx:10`）的
  `border-b border-border pb-6` 同源。
- **网格**：能力网格 12 列栅格，`md:grid-cols-2 lg:grid-cols-3`，卡片等高（`h-full`）；RSI 四步用
  `sm:grid-cols-2 lg:grid-cols-4`，第三步用 `--brand` 图标区别于其他。
- **最大行宽**：正文段落 `max-w-[65ch]`（与 `ProductIntro.tsx:20` 一致），lead `max-w-[52ch]`。
- **锚点偏移**：每个锚点 section 加 `scroll-mt-24`，抵消 64px 粘性头部（否则标题被头部吃掉）。

### 4.3 动效（含「故意不做」的清单）

- **允许**：`transition-colors duration-150 ease-console`（`tailwind.config.ts:120-122`）用于按钮与链接 hover；
  `animate-fade-in`（160ms）用于首屏内容**一次**淡入。两者都已被全局 `prefers-reduced-motion` 归零
  （`globals.css:291-300`），所以不需要额外分支。
- **不做**：滚动揭示、视差、打字机、走马灯、自动轮播、`scroll-behavior: smooth` 的全局开启。
  **特别注意**：不要把 `scroll-behavior: smooth` 加到 `globals.css` 的 `html`——它会连带改变控制台里
  `LogsPanel` 等长列表的跳转手感，且 reduced-motion 分支已经用 `!important` 归零，加了也只是徒增一处不一致。
- **hover 语义**：卡片 hover 只改 `border-color`（→ `--border-strong`），**不位移、不放大**。理由：落地页
  不是玩具，位移会在滚动中造成抖动。

### 4.4 无障碍与人机交互清单（验收项 ← §10.2 AC-121..AC-125）

1. 落地页第一个可聚焦元素是 `.skip-link`，指向 `#main`。
2. 地标齐全：`<header>` + `<nav aria-label=…>` + `<main id="main">` + `<footer>`。
3. **唯一一个 `h1`**（hero 两行文字在同一 `h1` 内用两个 `span` 表达），其余 section 标题为 `h2`，卡片标题为 `h3`，
   不跳级。
4. 每个锚点链接的目标 `id` 真实存在；头部导航的锚点与 section `id` 由**同一份常量**生成（§8.3），不可能拼错。
5. 所有图片有 `alt`：装饰图 `alt=""` + `aria-hidden="true"`；主视觉与截图有真实描述。
6. 焦点环走 `:focus-visible`（`globals.css:156-159`），不额外覆盖。
7. 触达目标：**页内 CTA**（hero 两个、`#rsi` 一个、收尾两个）≥ 44×44 CSS px，由共享常量里的 `h-11`
   （44px）+ `min-h-11` 给出；**头部 CTA 保持 `h-9`（36px）**，与控制台顶栏一致（`Button.tsx:23-28` 的
   尺寸阶梯最大是 `h-10`=40px，工程上不存在 44px 的按钮尺寸，所以 44 只能来自落地页自己的类常量）。
   36px 仍高于 WCAG 2.5.8（AA）的 24px 下限；把所有控件强行拉到 44 会让头部比控制台高一头，得不偿失。
8. 文本可缩放：不使用 `rem` 之外的绝对单位做行高，`text-balance` 在两行以下时自动退化为普通断行。
9. 无水平滚动：320px 宽下 `document.documentElement.scrollWidth === clientWidth`（AC-125）。
10. 不依赖颜色单独传达信息：`#rsi` 四步既有图标也有序号文字。

### 4.5 图标与图片策略（三条线，各司其职）

| 线 | 用途 | 规则 |
|---|---|---|
| **A. `lucide-react`（已在依赖）** | 全部 UI 图标：导航、能力卡、RSI 四步、页脚 | 只准用 `src/components/console/nav.ts:2-22` 已 import 过的那 18 个（`BookOpen, Download, Blocks, Boxes, BrainCircuit, Clapperboard, CreditCard, Globe2, KeyRound, KeySquare, LayoutDashboard, Receipt, Route, ScrollText, Server, Settings2, Sparkles, Users`）。这 18 个在 `lucide-react@0.468` 里已被本仓库编译验证过；用别的名字有构建失败风险。统一 `size={18}` + `strokeWidth={1.75}` + `aria-hidden="true"`。 |
| **B. `codex` CLI 内置 `image_gen`** | hero 主视觉、`#rsi` 的回路插图 | 走 `design/README.md:47-59` 记录的那条已验通道：没有 `codex image` 子命令，生图是内置工具，用 `codex exec` 提示、再从 `$CODEX_HOME/generated_images/` 收 PNG。提示词见附录 B。**生成物必须提交**到 `design/ai/`，构建脚本离线可重跑（与品牌资产同一纪律）。禁自律：图里**不许出现任何文字/字母**（AI 生图的字形必崩，而且文案必须走 i18n）。 |
| **C. Unsplash** | 收尾 CTA 色带的一张实景图 | **下载后提交**到 `public/landing/`，绝不热链 `images.unsplash.com`。三条理由：(1) 本项目定位是「数据不出自己机器」，热链等于把每个访客的 IP 送给第三方；(2) `next.config.ts` 不配 `images.remotePatterns`，热链也无法被优化；(3) 本项目已有 `unsplash` 只作为**运行时媒体能力**（`src/lib/media/presets.ts:138-155`，需要管理员配 Key，日配额 50/h），营销图不能依赖它。出处与许可写进 `public/landing/CREDITS.md`。 |

**资产纪律**（照抄 `design/README.md` 的既有做法）：主视觉由 `design/build-landing-assets.py` 从 `design/ai/` 的
主图产出全部尺寸，脚本自带 `--check-only` 与**可判定**的数值断言：尺寸精确、8 位真彩（PNG colour type 2/6）、
非隔行、单文件体积上限、四角与四边中点像素等于 `--bg` 的 `#121212`（与页面对缝）、**每个像素都落在
`#121212`↔`#3ecf8e` 这条色线上（容差 ≤ 12）**——这条与品牌流水线逐字同源（`design/README.md:39-45`），
任何其它颜色的字形、Logo、噪声都会当场失败。脚本的断言由 `tests/unit/landing/assets.test.ts` 独立再验一遍。

> **v2 更正**：v1 在这里（以及 R-50）写了「用连通域数量 + 边缘笔直度做『无文字』断言」。那不是断言——
> 它没有阈值、没有先例，而 `design/build-brand-assets.py` 五十多 KB 里从来没有这类启发式；一个
> 永远不会失败的检查比没有检查更糟，因为它会给本功能最高等级的风险发一张假的通过单。
> v2 的做法是：**色线规则负责机器可判的部分**（字形几乎必然引入色线外的像素），**人眼 100% 复核负责剩下的
> 部分**（同色系描边文字），后者是 §10.5 的检查项，要留证据，不许口头声称。

---

## 5. Technical Design（技术设计）

### 5.1 路由拓扑与 `/` 的交接

```
GET /
  └─ src/app/layout.tsx                 （不变：cookies → locale；注入 THEME_BOOT_SCRIPT；<html class="dark">）
       └─ src/app/page.tsx              ← 新增。async 服务端组件。generateMetadata + 组合 8 个 section
            ├─ src/components/landing/LandingHeader.tsx
            ├─ src/components/landing/LandingHero.tsx
            ├─ src/components/landing/LandingPlatform.tsx
            ├─ src/components/landing/LandingRsi.tsx
            ├─ src/components/landing/LandingProof.tsx
            ├─ src/components/landing/LandingQuickStart.tsx
            ├─ src/components/landing/LandingClosing.tsx
            └─ src/components/landing/LandingFooter.tsx
                 └─ landing-content.ts   （纯数据：图标、锚点 id、四个事实数字、代码片段）
                 └─ src/components/ui/CopyButton.tsx （既有客户端孤岛，唯一的 client 边界）
```

**`/` 的交接是「删重定向 + 落页面」，不是「加 rewrite」**。顺序必须是：先落 `src/app/page.tsx`，再删
`next.config.ts` 的重定向，最后改测试。反过来做会有一瞬间 `/` 是 404（本地无所谓，但不要让 CI 中间态变红）。
`next.config.ts:3-13` 的文件头注释必须同步改（现在写着 "send the site root to the console (the product has no
marketing page)"，删了重定向还留着这句就是僵尸注释，`CLAUDE.md` §四 明确禁止）。

### 5.2 组件架构：全服务端，一个客户端孤岛

`src/app/page.tsx` 与 8 个 section **都不写 `'use client'`**。理由与做法：

- 语言在服务端决定（`src/i18n/server.ts:23-34`，cookie `aragon_locale` → `Accept-Language` → `en`）；
- 主题在服务端固化（`layout.tsx:111` 的 `className="dark"` + 内联防闪脚本），落地页不需要读它；
- 没有任何交互状态，因此不需要 `useI18n()`（那是客户端 hook）。

`t` 的传递方式：`src/app/page.tsx` 调一次 `const { t } = await getServerTranslator()`
（`src/i18n/server.ts:37-39`），把 `t: Translate`（`src/i18n/types.ts:41`）以 prop 传给各 section。
**服务端组件之间传函数是合法的**（同一模块图，不存在序列化边界）；只有跨到 `CopyButton` 时才不许传函数，
而它只需要一个字符串。

> 如果实现者更偏好「每个 section 自己 `await getServerTranslator()`」也可以：`cookies()`/`headers()` 在同一请求内
> 被 Next 去重，开销可忽略。但**不要两种混用**——那会让「一份文案从哪来」变得不可读。**默认答案：page 取一次，向下传。**

### 5.3 渲染时序与开销

```
1. 反向代理 → Next RSC
2. RootLayout：cookies()/headers() 解析 locale（<1ms，无 IO）
3. 内联 THEME_BOOT_SCRIPT 写入 <head>（常量字符串，无插值）
4. page.tsx：getServerTranslator() 取同一份 request 上下文；render 8 个 section
5. 输出 HTML；浏览器解析；静态资源 /landing/*.png|jpg 走 long-cache 头
```

- **零数据库访问**：落地页不调任何 `src/lib/db.ts` 的 API，不查表。
- **零上游请求**：不调 `fetch`，不探测会话（`GET /api/auth/session` 不调用）。
- **零 session 探测**：落地页不挂 `AuthProvider`，所以游客打开首页不会有任何 `/api/**` 请求。
  代价是头部不能显示「你好，某某」，这是**故意**的（`/login` 是唯一探测点，见 `LoginForm.tsx:34-36`）。
- **动态渲染是继承来的，不是选择**：`RootLayout` 读 `cookies()` 使整棵树动态化（`layout.tsx:20-23` 已解释并接受）。
  落地页因此**不要**写 `export const dynamic = 'force-static'`（会被父布局的 `cookies()` 打回，写它只会误导读者）。
  `/login` 先例是显式写 `force-dynamic`（`page.tsx:14`）——落地页**不写**，因为它是继承行为而非刻意选择；
  这一点在文件注释里写清楚。

### 5.4 元数据、robots 与 OG

`src/app/page.tsx` 导出 `generateMetadata`：

```ts
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return {
    title: t('landing.meta.title'),                 // 经模板 → "RSI进化 · AragonRouter"
    description: t('landing.meta.description'),
    alternates: { canonical: '/' },
    /**
     * 整个 openGraph 对象必须在这里**完整重写**（v2 修正）：
     * Next 的元数据是按字段替换，不是深合并——页面一旦给出 openGraph，
     * 根布局那份（含 images: /brand-mark.png）就整体让位。
     */
    openGraph: {
      type: 'website',
      siteName: 'AragonRouter',
      url: '/',
      title: t('landing.meta.title'),
      description: t('landing.meta.description'),
      images: [{ url: '/brand-mark.png', width: 512, height: 512, alt: 'AragonRouter' }],
    },
    robots: { index: true, follow: true },          // ← 见下
  };
}
```

- `title` 走根布局的模板 `%s · AragonRouter`（`meta.site.titleTemplate`），所以 `landing.meta.title` 只需要
  `RSI进化` / `RSI Evolution`，**不要**自己拼品牌名。
- **`openGraph` 必须连 `images` 一起重写（v2 修正）**。v1 说「只覆盖 `url/title/description`，图片继续用根布局
  的 `/brand-mark.png`」——这在 Next 里不成立：元数据按字段替换，页面一给出 `openGraph`，根布局的整个
  `openGraph` 就被替换掉，`images` 随之消失，分享卡会变成无图的裸链接。根布局那份（`layout.tsx:70-83`）是
  「全站只有一张品牌位图可重新生成」的落点，所以在落地页里**逐字重复**它，而不是指望继承。AC-128 会断言
  落地页的 OG 里确实有这张图。
- **`robots` 覆盖为可索引**：根布局给全站 `index:false, follow:false`（`layout.tsx:84`，为自托管实例保守选择）。
  落地页是唯一应该被搜索引擎看见的页面，所以在这里覆盖。**风险与默认答案**见 R-54 与 §14 第 1 条：
  私有部署若不想被索引，只需删掉这一行（恢复继承），不需要新环境变量。

### 5.5 语言与主题首屏

- **语言**：服务端由 `resolveRequestLocale()` 决定 `html lang`，CSS 里 `html[lang^='zh']` 会把正文行高提到 1.7、
  字距 +0.01em（`globals.css:117-120`）。落地页的 lead 因此**不需要**自己判断语言调行高——但展示级标题要：
  CJK 在 1.7 行高下当 `text-6xl` 会松，所以 `h1` 显式 `leading-[1.08]`（中文）与 `leading-[1.05]`（英文）都用
  `leading-none/tight` 系列覆盖。**做法**：给 `h1` 写 `leading-[1.1]`，对两种语言都成立，不写语言分支。
- **主题**：两种主题都必须过（§10.2 AC-122）。落地页所有颜色走令牌，`html.light` 一换即可；唯二要单独处理的是
  (a) hero 光晕用 `--brand-soft`（两套值都已按亮度调过，见 `globals.css:56-61` 注释）；
  (b) 图片周边要留 `--bg` 呼吸区，避免浅色下近黑方图贴在白底上（这正是 `BrandMark` 做浅色 plate 的同一个理由）。
  收尾色带上的文字压在图片上，必须在图片上加一层 `bg-[linear-gradient(...)] from-bg/95 to-bg/70` 遮罩，
  保证任何图片下文字对比度都 ≥ 4.5:1。

### 5.6 CTA 落点分析（三种身份）

| CTA | href | 游客 | 成员 | 管理员 |
|---|---|---|---|---|
| 主 CTA「进入 RSI进化」 | `/console/agent` | 进 `requiresAuth` 页（`nav.ts:132-140`）→ `resolveShellAccess` 判 `sign-in` → `GuestMask`，其中「登录」按钮带 `?next=/console/agent`（`AuthGuard.tsx:204`、`session-gate.ts:45-54`）→ 登录后**直达 RSI进化** | 直接打开 | 直接打开 |
| 次 CTA「进入控制台」 | `/console` | `GuestMask`（概览是 `requiresAuth`） | 自有用量概览 | 全量概览 |
| 头部「文档」 | `/console/docs` | **200 直开**（`public: true`，`nav.ts:218-226`） | 同 | 同 |
| 头部「安装」 | `/console/install` | **200 直开**（`public: true`） | 同 | 同 |
| 页脚「登录」 | `/login` | 登录页（`force-dynamic`，带 `?next=` 清洗） | 会被 `LoginForm` 的 `leave()` 送回 `/console` | 同 |

结论：**不需要为游客做任何特殊分支**。控制台本身「游客优先、页面一律 200」的产品决定
（`console/layout.tsx:20-23`）已经让每一条 CTA 都有明确落点，落地页只要把 href 用对即可。

### 5.7 资源管线与体积预算

| 资产 | 尺寸 | 预算 | 说明 |
|---|---|---|---|
| `public/landing/hero-rsi.png` | 1600×1000 | ≤ 200 KB | hero 右侧主视觉；由 `design/ai/landing-hero.png`（2400×1500）**降采样**得到；`loading="eager"` + `fetchPriority="high"` + `width/height` 显式给出（防 CLS） |
| `public/landing/hero-rsi@2x.png` | 2400×1500 | ≤ 380 KB | 就是主图本身（重编码，不缩放），经 `srcSet` 提供；`sizes="(min-width:1024px) 560px, 100vw"` |
| `public/landing/rsi-loop.png` | 1200×800 | ≤ 160 KB | `#rsi` 回路插图；`loading="lazy"` |
| `public/landing/closing-band.jpg` | 2400×900 | ≤ 240 KB | 收尾色带；画质 82；`loading="lazy"` |
| （复用）`public/screenshot-01.png` | 3055×1622 / 348 KB | 不新增 | 证据带截图，已提交；渲染宽 ≤ 960px，`loading="lazy"` |

**总新增图片预算 ≤ 1 MB，首屏关键路径只加载 hero 的 1 张（≤ 200 KB）。**
所有 `<img>` 一律显式写 `width`/`height`（防 CLS）、`decoding="async"`；除 hero 外全部 `loading="lazy"`。
**不使用 `next/image`**（理由见 §2.2 与 `BrandMark.tsx:16-21` 的先例）。

> **v2 更正（生成方向）**：v1 让 prompt 直接生成 1600×1000，再用它「放大 / 二采」出 2400×1500 的 `@2x`。
> 那是把栅格放大 1.5 倍，`@2x` 只会是糊的，380 KB 全花在插值噪点上。品牌流水线的方向一直是**主图大、发布图小**
> （`design/README.md:6-17`：1254² 主图 → 1024/512/256/64）。落地页照抄：主图 **2400×1500**，`@2x` 是主图本身，
> `hero-rsi.png` 是降采样。附录 B-1 与附录 C 已按此改写。

### 5.8 失败矩阵

| 失败 | 表现 | 处理 |
|---|---|---|
| 某张图 404 | 该 `<img>` 显示 alt 文本，布局不塌 | 已给 `width/height`；装饰图 `alt=""` 不产生噪声。资产由 `tests/unit/landing/assets.test.ts` 前置钉住，正常不会 404 |
| 字典缺键 | `tsc --noEmit` 直接失败（`src/i18n/types.ts:38`） | 编译期拦截，无运行时降级 |
| 语言 cookie 缺失 | `Accept-Language` → 仍缺失 → `en` | `src/i18n/locale.ts:106-112` 既有行为 |
| 主题 cookie 缺失 / JS 关闭 | 首屏就是深色（`:root` 携带深色调色板） | `globals.css:8-10` 既定 |
| `CopyButton` 剪贴板被拒（非 https / 权限） | 按钮回退为「复制失败」toast | 复用 `CopyButton` 既有失败路径，落地页不另写 |
| 重定向没删干净（`/` 仍是 307） | 落地页永远不可达 | AC-106 的测试直接读 `nextConfig.redirects()` 断言不存在 `/` 目标 |

---

## 6. File / Module Change Plan（文件与模块变更计划）

### 6.1 修改的既有文件（20 个文件 / 20 行表）

| 文件 | 变更意图 | 预估改动 |
|---|---|---|
| `next.config.ts` | 删除 `/`→`/console` 重定向；改写文件头注释（不再声称「没有营销页」）；`headers()` 完全不变 | −8 / +4 行 |
| `src/i18n/messages/en/index.ts` | import + spread `landing` | +2 行 |
| `src/i18n/messages/zh-CN/index.ts` | import + spread `landing` | +2 行 |
| `src/i18n/messages/zh-CN/nav.ts` | `nav.agent.label` 值 → `RSI进化` | 1 行 |
| `src/i18n/messages/en/nav.ts` | `nav.agent.label` 值 → `RSI Evolution` | 1 行 |
| `src/i18n/messages/{zh-CN,en}/agent.ts` | 页标题 / 加载失败 / 页签分组 / 注释 | 各 4 行 |
| `src/i18n/messages/{zh-CN,en}/agent-capability.ts` | 注释 + `aboutQ` | 各 2 行 |
| `src/i18n/messages/{zh-CN,en}/install.ts` | `install.agentLinkText` | 各 1 行 |
| `src/i18n/messages/{zh-CN,en}/intelligence.ts` | 管理员 RevealDialog 提示 | 各 1 行 |
| `src/i18n/messages/{zh-CN,en}/intelligence-capability.ts` | `chainTitle` + `chainReasonMemberHints` | 各 2 行 |
| `README.md` | §17 标题改名；§7.1 角色表与 §17 正文 6 处「我的 Agent」→「RSI进化」；**§2 目录结构树（`README.md:302-304`）改写**——那里现在明写着「`/` → `/console` 由 next.config.ts 重定向，本目录下没有 page.tsx」，删了重定向它就是僵尸文档；新增 §19 落地页章节；§12 品牌章节补 `public/landing/` | +45 / ~10 行 |
| `tests/unit/toolchain.test.ts` | 反转 `:152-156`：断言 `redirects()` **不含** `source:'/'`（改为断言 headers 与 `poweredByHeader` 不变，并新增「`src/app/page.tsx` 存在」） | ~6 行 |
| `tests/ui/i18n-coverage.test.ts` | `PAGE_FILES`（`:480-481`）加 `'app/page.tsx'`（若用 `app/(landing)` 一并加） | 1 行 |
| `tests/ui/pages.test.ts` | `PAGE_FILES`（`:99-103`）同上；页面清单（`:107-121`）加 `'app/page.tsx'` | 2 行 |
| `design/README.md` | 资产表加 4 个 `public/landing/*` 与两张 `design/ai/*` 主图；工具表加 `build-landing-assets.py`；补一节「落地页资产」说明生成通道 | +25 行 |

> `design/README.md` 也要补一节「落地页资产」，并把 `build-landing-assets.py` 加进工具表——那个目录的 README
> 是资产契约的正文（`design/README.md:6-18` 的表格），漏了就没人知道新资产从哪来。它已列在上表最后一行。

### 6.2 新增文件（16 行 / 约 27 个文件）

| 文件 | 行数预估 | 意图 |
|---|---|---|
| `src/app/page.tsx` | ~90 | `/` 落地页：`generateMetadata` + 取一次 translator + 按序组合 8 个 section |
| `src/components/landing/landing-content.ts` | ~165 | 纯数据：锚点 id、能力卡（icon+key）、RSI 四步、事实数字、代码片段字符串、页脚链接，以及 **CTA 类常量**（`CTA_PRIMARY` / `CTA_SECONDARY` / `CTA_HEADER`）。**不含文案** |
| `src/components/landing/LandingHeader.tsx` | ~70 | 品牌 lockup + 3 个锚点 + 文档/安装 + 主 CTA；`sm` 以下收窄为 3 项 |
| `src/components/landing/LandingHero.tsx` | ~110 | eyebrow + 双层 `h1` + lead + 双 CTA + 主视觉 + `.dot-grid` 与光晕 |
| `src/components/landing/LandingPlatform.tsx` | ~90 | `#platform`：6 张能力卡，12 列栅格 |
| `src/components/landing/LandingRsi.tsx` | ~170 | `#rsi`：RSI 定义 + 4 步回路 + 4 条「你始终拥有它」+ 插图 + CTA |
| `src/components/landing/LandingProof.tsx` | ~80 | `#proof`：截图 + 4 个事实 chip + caption |
| `src/components/landing/LandingQuickStart.tsx` | ~100 | `#quickstart`：3 步 + 代码块（串在 `landing-content.ts`）+ `CopyButton` 孤岛 |
| `src/components/landing/LandingClosing.tsx` | ~60 | 收尾色带（Unsplash 图 + 遮罩）+ 双 CTA |
| `src/components/landing/LandingFooter.tsx` | ~70 | 品牌、定义、链接组、安全声明、技术栈 |
| `src/i18n/messages/en/landing.ts` | ~85 | `landing.*` 英文文案（附录 A） |
| `src/i18n/messages/zh-CN/landing.ts` | ~85 | `landing.*` 中文文案，`Record<keyof typeof EnLanding, string>` |
| `design/build-landing-assets.py` | ~260 | 从 `design/ai/*` 产出 `public/landing/*`，含 `--check-only` 与数值断言（对齐 `build-brand-assets.py`）。**只用 Pillow**（品牌脚本已依赖它，不新增 pip 依赖）；`~260` 而不是 v1 的 180 行，因为除了尺寸/体积/色线/角点，还要做降采样、JPEG 重编码与 `--check-only` 的双向核对——只写一个方向就能「检查」，只是不可信 |
| `design/ai/landing-hero.png`、`design/ai/landing-loop.png` | 二进制 | codex 生成的主图（已提交，构建时离线可用） |
| `public/landing/hero-rsi.png`(+`@2x`)、`rsi-loop.png`、`closing-band.jpg`、`CREDITS.md` | 二进制 + ~15 行 | 实际发布的资产与出处 |
| `tests/unit/landing/*.test.ts`（6 个）+ `tests/unit/i18n/rsi-rename.test.ts` | ~430 | 闸门测试（§10.4） |

### 6.3 新增资产清单

见 §5.7 预算表与附录 C。新增目录：`public/landing/`（此前不存在）、`design/ai/`（已存在，追加主图）。

### 6.4 显式不动的文件（下游不要碰）

`src/app/console/**`（19 个页面）、`src/components/console/**`（约 200 个文件）、`src/lib/**`、
`src/app/api/**`（174 个路由）、`src/lib/db.ts`、`src/components/brand/BrandMark.tsx`、
`public/brand/*`、`src/app/globals.css`（**零新增** —— 若一定要加，只许在 `@layer components` 里加
`.landing-glow` 一个类，并同时在 `globals.css` 顶部注释里说明；默认答案：不加）。

---

## 7. Interface Design（接口设计）

### 7.1 REST / WebSocket / CLI：**全部不新增**

落地页是纯静态渲染，没有表单提交、没有 API 调用、没有 WebSocket、没有 CLI 变更。这条要写进 README §19，
防止后来者以为「营销页应该有留资接口」。若将来要加订阅邮件，那是另一轮 + 一张表 + 一个 REST 端点，不在本轮。

### 7.2 组件契约（TypeScript）

```ts
// src/components/landing/landing-content.ts
import type { LucideIcon } from 'lucide-react';
import type { MessageKey } from '@/i18n/types';

/** One anchor the header may link to. Ids and hrefs derive from the same record. */
export interface LandingAnchor {
  id: 'platform' | 'rsi' | 'quickstart';
  labelKey: MessageKey;
}

/** One capability card on `#platform`. */
export interface LandingCapability {
  /** Card order; also the React key. Stable across releases. */
  id: 'gateway' | 'model-names' | 'credentials' | 'egress' | 'media' | 'observe';
  icon: LucideIcon;
  titleKey: MessageKey;
  bodyKey: MessageKey;
}

/** One leg of the RSI loop. */
export interface RsiStep {
  id: 'remember' | 'gene' | 'reflect' | 'inject';
  icon: LucideIcon;
  titleKey: MessageKey;
  bodyKey: MessageKey;
}

/** A number that the page claims; `value` is asserted against code in tests (AC-118). */
export interface LandingFact {
  id: 'protocols' | 'media' | 'tiers' | 'process';
  value: number;
  labelKey: MessageKey;
}

/** A footer link group entry. `href` must resolve to a real route (AC-111). */
export interface LandingLink {
  href: string;
  labelKey: MessageKey;
  /** External anchors get rel/target; internal never do. */
  external?: boolean;
}

/**
 * CTA 的类常量（v2 新增，P0 修复的一部分）。
 *
 * `Button` 是 `<button>` 的封装：`ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>`
 * （`src/components/ui/Button.tsx:30-41`），**既没有 `asChild` 也没有 `href`**，把 CTA 写成
 * `<Button href=…>` 或 `<Button asChild>` 都是 `tsc --noEmit` 错误，而 `<Link><Button/></Link>`
 * 会产出 `<a><button></button></a>` 这种非法嵌套。本项目自己的先例是「用 Link + 按钮类名」：
 * `src/components/console/OverviewPanel.tsx:217-222`。落地页照此办理，并把类名收进常量，
 * 保证 5 个 CTA 的 44px 高度、焦点环与 hover 完全一致。
 *
 * `h-11` = 44px 只能写在这里：`Button` 的尺寸阶梯是 sm 8 / md 9 / lg 10 / icon 9（同上 `:23-28`），
 * 没有 44px 档。头部 CTA 用 `CTA_HEADER`（36px，与控制台顶栏同高）。
 */
export const CTA_PRIMARY = 'inline-flex h-11 min-h-11 items-center justify-center gap-2 '
  + 'rounded-md border border-transparent bg-brand px-5 text-sm font-medium text-on-brand '
  + 'transition-colors duration-150 ease-console hover:bg-brand-hover '
  + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 '
  + 'focus-visible:outline-brand';
export const CTA_SECONDARY = 'inline-flex h-11 min-h-11 items-center justify-center gap-2 '
  + 'rounded-md border border-border-strong bg-surface-2 px-5 text-sm font-medium text-text '
  + 'transition-colors duration-150 ease-console hover:border-text-muted '
  + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 '
  + 'focus-visible:outline-brand';
export const CTA_HEADER = 'inline-flex h-9 items-center justify-center gap-2 rounded-md '
  + 'border border-transparent bg-brand px-3.5 text-sm font-medium text-on-brand '
  + 'transition-colors duration-150 ease-console hover:bg-brand-hover '
  + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 '
  + 'focus-visible:outline-brand';
```

各 section 的 props 一律只有两项：`{ t: Translate }`（`CopyButton` 所在 section 额外传 `code: string`）。
**禁止**给 section 传 `locale`、`theme`、`user`——它们不该知道这些。

> **`Button` 在落地页里还能不能用？** 能，但只限「真按钮」——落地页没有真按钮（没有提交、没有取消），所以
> 一个都不该出现。所有可点的「看起来像按钮」的东西都是 `<Link>`，都用上面三个常量。
> 这样也顺手满足 AC-107：`Button` 是 `'use client'`（`Button.tsx:1`），不用它就没有多余的水合边界。

### 7.3 i18n 契约

- 新命名空间 `landing`，两个文件：`src/i18n/messages/en/landing.ts`（`export const landing = {...} as const`）、
  `src/i18n/messages/zh-CN/landing.ts`（`export const landing: Record<keyof typeof EnLanding, string> = {...}`）。
  与 `meta.ts`（最短的既有命名空间）逐字同构。
- 键总数预算 **≤ 88**，实际按附录 A 是 **79**。这条预算的理由见 R-49：字典是整份打进客户端 bundle 的
  （`src/i18n/messages/index.ts:3-8` 明确说不做按路由拆分），所以落地页文案会随控制台一起下发。
- 键名规则、双语同键、zh 必须含汉字且不等于 en：全部由既有测试自动覆盖（§3.4 第 1、2 条），不需要新写。
- 占位符：本轮**不使用** `{...}` 插值，避免占位符一致性（`i18n-dictionary.test.ts:74-82`）这条线上的风险。

### 7.4 URL 与锚点契约

| 契约 | 值 | 断言处 |
|---|---|---|
| 页面路由 | `/` | AC-106 |
| 锚点 | `#platform`、`#rsi`、`#quickstart` | AC-110（锚点 id 与 `LandingAnchor.id` 同一常量） |
| 主 CTA | `/console/agent` | AC-111 |
| 次 CTA | `/console` | AC-111 |
| 公开入口 | `/console/docs`、`/console/install` | AC-111 |
| 登录 | `/login` | AC-111 |
| 不存在 | 任何带 `?next=` 的落地页链接、任何外站链接（除 Unsplash 出处） | AC-112 |

### 7.5 被移除的配置契约

```ts
// next.config.ts —— 删除后：整个 redirects 键一并删掉（v2 定稿，只保留这一种做法）
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() { /* 完全不变 */ },
};
```

- **不要再保留 `async redirects() { return []; }`**（v1 给了两个选项）。留一个永远返回空数组的钩子，下一个人会
  以为这里本来有重定向、只是被临时清空，然后试着「恢复」它；删干净才没有歧义。AC-106 的测试写成
  `expect((await nextConfig.redirects?.()) ?? []).toEqual([])`，两种写法都能过——所以这个约定靠的是文
  档而不是测试，必须在这里写死。
- 语义变化：`GET /` 从 `307 → /console` 变成 `200` 渲染落地页。**这是本功能唯一对外可见的行为变更**，
  必须写进 README §19、`next.config.ts` 的注释，以及 `README.md:302-304` 的目录结构树（见 §6.1）。
- `headers()`（安全头）与 `poweredByHeader: false` **不得改动**——`tests/unit/toolchain.test.ts:157-163` 钉着它们。

---

## 8. Data Model（数据模型）

### 8.1 数据库：**零变更**

不新增表、不新增列、不动 `ADDITIVE_COLUMNS`、不动 `request_logs` 的 29 列、不碰 `agent_*` 12 张表。
理由：落地页是静态叙事，改名是文案。任何「顺手加一张 `landing_events` 表」的想法都属于 §2.2 的不做项。

### 8.2 组件内存形状

见 §7.2 的 5 个 `interface`。全部是**模块级常量**（`export const LANDING_ANCHORS: readonly LandingAnchor[]`），
不进入 React state，不在渲染期构造。

### 8.3 内容常量（`landing-content.ts` 的完整形状）

```ts
export const ANCHORS: readonly LandingAnchor[] = [
  { id: 'platform',   labelKey: 'landing.nav.platform' },
  { id: 'rsi',        labelKey: 'landing.nav.rsi' },
  { id: 'quickstart', labelKey: 'landing.nav.quickstart' },
];

export const CAPABILITIES: readonly LandingCapability[] = [
  { id: 'gateway',     icon: Route,        titleKey: 'landing.platform.items.gateway.title',  bodyKey: 'landing.platform.items.gateway.body' },
  { id: 'model-names', icon: Boxes,        titleKey: 'landing.platform.items.names.title',    bodyKey: 'landing.platform.items.names.body' },
  { id: 'credentials', icon: Server,       titleKey: 'landing.platform.items.pool.title',     bodyKey: 'landing.platform.items.pool.body' },
  { id: 'egress',      icon: Globe2,       titleKey: 'landing.platform.items.egress.title',   bodyKey: 'landing.platform.items.egress.body' },
  { id: 'media',       icon: Clapperboard, titleKey: 'landing.platform.items.media.title',    bodyKey: 'landing.platform.items.media.body' },
  { id: 'observe',     icon: ScrollText,   titleKey: 'landing.platform.items.observe.title',  bodyKey: 'landing.platform.items.observe.body' },
];

export const RSI_STEPS: readonly RsiStep[] = [
  { id: 'remember', icon: BookOpen,      titleKey: 'landing.rsi.steps.remember.title', bodyKey: 'landing.rsi.steps.remember.body' },
  { id: 'gene',     icon: Sparkles,      titleKey: 'landing.rsi.steps.gene.title',     bodyKey: 'landing.rsi.steps.gene.body'     },
  { id: 'reflect',  icon: BrainCircuit,  titleKey: 'landing.rsi.steps.reflect.title',  bodyKey: 'landing.rsi.steps.reflect.body'  },
  { id: 'inject',   icon: Route,         titleKey: 'landing.rsi.steps.inject.title',   bodyKey: 'landing.rsi.steps.inject.body'   },
];

/**
 * The four numbers the page claims. `value` is deliberately NOT an i18n key:
 * dictionary values must differ between languages (i18n-dictionary.test.ts:61-72),
 * and "2" / "6" / "3" / "1" cannot. It is also what tests/unit/landing/copy.test.ts
 * asserts against the code (AC-118), so the page cannot quietly become a lie.
 */
export const FACTS: readonly LandingFact[] = [
  { id: 'protocols', value: 2, labelKey: 'landing.proof.facts.protocols' },
  { id: 'media',     value: 6, labelKey: 'landing.proof.facts.media' },
  { id: 'tiers',     value: 3, labelKey: 'landing.proof.facts.tiers' },
  { id: 'process',   value: 1, labelKey: 'landing.proof.facts.process' },
];

/**
 * Lives here, never as JSX text: the copy scanner treats JSX text as copy (i18n-coverage.test.ts:74-75).
 *
 * 这段字符串里的 `/api/v1/messages` 是**本页唯一允许出现的 `/api/` 字面量**（v2 说明）：
 * 它是「把请求发到网关」这一步的示例 URL，主机名按 §9.6 固定 `your-router.example`（绝非真实域名/IP，
 * 也不含任何像 Key 的串）。AC-108 的扫描因此必须**精确排除这一个匹配**，否则设计要求的内容会
 * 判自己的验收标准为红（v1 就是这种自相矛盾）。
 */
export const QUICKSTART_SNIPPET = [
  'curl https://your-router.example/api/v1/messages \\',
  '  -H "x-api-key: $ARAGON_API_KEY" \\',
  '  -H "anthropic-version: 2023-06-01" \\',
  '  -H "content-type: application/json" \\',
  '  -d \'{"model":"your-public-model","max_tokens":64,',
  '       "messages":[{"role":"user","content":"hello"}]}\'',
].join('\n');

export const FOOTER_LINKS: readonly LandingLink[] = [
  { href: '/console/docs',    labelKey: 'landing.footer.docs' },
  { href: '/console/install', labelKey: 'landing.footer.install' },
  { href: '/login',           labelKey: 'landing.footer.signIn' },
  { href: '/console',         labelKey: 'landing.footer.console' },
];
```

`FACTS` 的四个值为什么是这四个（每一个都能在仓库里数出来，AC-118 会数）：

| id | value | 依据 |
|---|---|---|
| `protocols` | 2 | `src/app/api/v1/messages/route.ts`（Anthropic）+ `src/app/api/v1/chat/completions/route.ts`（OpenAI 兼容） |
| `media` | 6 | `ai_image`/`ai_video`/`tts`/`image_search`/`video_search`/`audio_search`（`.claude-index/index.md` 的 `capabilities` 表说明） |
| `tiers` | 3 | `basic` / `standard` / `premium`（`users.tier`） |
| `process` | 1 | 单进程单文件部署（`README.md:10`、`package.json` 无 PM2/队列依赖） |

**`process` 的 payload 是「一个进程，一份数据库」而不是「1」。** 渲染时 `value` 与 `labelKey` 拼成
`1 · 单进程单文件数据库` 这类形式，具体排布见 §9.5；不要让读者看到孤零零的「1」。

---

## 9. 界面设计（逐 section 规格）

> 通用：每个 `<section>` 有 `id` + `aria-labelledby` 指向自己的 `h2`；`scroll-mt-24`；`border-t border-border`。
> eyebrow 一律 `.label-caps`。所有宽度/间距用 Tailwind 的既有刻度，不写任意值除非是光学微调（`leading-[1.1]`）。

### 9.1 头部 `LandingHeader`

- **结构**：`<header class="sticky top-0 z-40 border-b border-border bg-bg/80 backdrop-blur">`（不用 `shadow`，
  滚动时的分离感由 `border-b` 给，与控制台 Topbar 一致）。
- **左**：`<Link href="/">` + `<BrandMark size={28} withWordmark />`（`Sidebar.tsx:60-64` 同款用法）。
- **中**（`hidden md:flex`）：三个锚点 `#platform` / `#rsi` / `#quickstart`，`text-sm text-muted hover:text-text`。
- **右**：`文档`（`/console/docs`，`text-sm`，`hidden sm:inline`）+ `安装`（`/console/install`，`hidden lg:inline`）
  + 主 CTA「进入 RSI进化」＝ `<Link href="/console/agent" className={CTA_HEADER}>`（`CTA_HEADER` 是 36px，
  与控制台顶栏同高；**不是** `Button`，理由见 §7.2 的 CTA 常量注释）。
- **`< md` 的行为**：不装汉堡菜单、不装抽屉。锚点收起（`hidden`），保留 brand + 主 CTA + 文档。
  理由：一个 3 项的锚点导航不值得为它引入客户端状态与抽屉焦点陷阱；游客在窄屏下的首要动作是 CTA。
- **a11y**：`<nav aria-label={t('landing.nav.label')}>`；当前页不标 `aria-current`（这是落地页，没有「当前分区」）。

### 9.2 Hero `LandingHero`

- **容器**：`relative overflow-hidden dot-grid`，顶部叠一层与 `/login` 同源的径向光晕
  （`absolute inset-x-0 top-0 h-64 bg-[radial-gradient(60%_120%_at_50%_0%,var(--brand-soft),transparent_70%)]`
  ——`login/page.tsx:20-22` 逐字同款，这就是「风格统一」最省的做法）。
- **布局**：`grid gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,560px)] lg:items-center`。
- **左列**：
  1. eyebrow chip：`inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1`
     + `<Sparkles size={14} className="text-brand" />` + `t('landing.hero.chip')`（值：`RSI进化 · 已上线`）。
  2. `h1`（**页面唯一**）：
     - 第一行 `span.block text-4xl font-semibold tracking-[-0.03em] leading-[1.1] sm:text-5xl lg:text-6xl text-balance`
       = `t('landing.hero.title')`（`RSI进化` / `RSI Evolution`）；
     - 第二行 `span.mt-3 block text-xl font-medium text-muted lg:text-2xl text-balance`
       = **复用** `t('shell.product.tagline')`（`一个入口，连接模型与记忆`）。
     - 为什么复用：那两句是控制台侧栏与概览页已有的产品话术，落地页重写只会让两处渐渐说不一样的话。
  3. lead：`mt-6 max-w-[52ch] text-base leading-[26px] text-muted` = `t('landing.hero.lead')`。
  4. CTA 行：`mt-8 flex flex-col gap-3 sm:flex-row`，两个箭头都是 `<Link>`（**不是 `Button`**，见 §7.2）：
     主 = `<Link href="/console/agent" className={CTA_PRIMARY}>` + `t('landing.hero.ctaPrimary')`；
     次 = `<Link href="/console" className={CTA_SECONDARY}>` + `t('landing.hero.ctaSecondary')`。
     两个类常量都带 `h-11`／`min-h-11`，所以触达高度 44px（AC-123）。
  5. 微注：`mt-4 text-xs text-muted` = `t('landing.hero.note')`（「文档与安装无需登录；RSI进化需要账号。」）。
- **右列**：主视觉 `<img src="/landing/hero-rsi.png" srcSet="… 1600w, …@2x.png 2400w"
  sizes="(min-width:1024px) 560px, 100vw" width={1600} height={1000} loading="eager" fetchPriority="high"
  decoding="async" alt={t('landing.hero.imageAlt')} className="w-full rounded-card border border-border" />`。
  外面套一层 `relative`，底部加 `bg-gradient-to-t from-bg` 的 24px 渐隐，让图与页面底无缝。
- **窄屏顺序**：文字在前、图在后（DOM 顺序即视觉顺序，不用 `order-*` 反转）。

### 9.3 `#platform` 平台能力（6 卡）

- 头部：eyebrow `landing.platform.eyebrow`（`平台`）→ `h2` `landing.platform.title`
  （`一个网关，收敛你的全部上游`）→ lead `landing.platform.lead`。
- 网格：`mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3`。
- 卡片：`group h-full rounded-card border border-border bg-surface p-5 transition-colors duration-150
  ease-console hover:border-border-strong`；内含
  `icon`（`text-brand`）+ `h3 text-base font-medium` + `p mt-2 text-sm leading-[22px] text-muted`。
- 六张卡（文案见附录 A）：`gateway` 双协议转发 / `names` 对外模型名 / `pool` 凭证池与健康 / `egress` 机场出网 /
  `media` AI 媒体能力 / `observe` 观测与计费。
- **诚实边界**：媒体卡必须写「需要管理员配置上游与 Key」；出网卡必须写「默认直连，池子空时报错绝不悄悄回落服务器 IP」
  （`provider_egress.allow_direct_fallback` 默认 0 的既有语义）。不吹不藏。

### 9.4 `#rsi` RSI进化（本页的重心）

- 布局：`grid gap-12 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)]`。
- **左列（叙事）**：
  1. eyebrow `landing.rsi.eyebrow`（`RSI进化`）→ `h2` = `t('landing.hero.title')` 的同一个值（`RSI进化`），
     因此视觉上与 hero 呼应，语义上「这一节就是它」。
  2. 一行小字定义 `landing.rsi.acronym`：`RSI = Recursive Self-Improvement（递归自我改进）`，
     用 `label-caps` 会是全大写拉丁，中文会被 `text-transform` 影响，所以这里用 `text-xs text-muted` 而**不用**
     `.label-caps`（细节坑，写在这里省一次返工）。
  3. lead `landing.rsi.lead`。
  4. **四步回路**：2×2 / 4×1 栅格，每格 = 序号（`text-2xs text-muted mono`）+ icon + `h3` + 一句 body。
     `reflect` 那格的 icon 用 `text-brand` 并加 `bg-brand-soft` 底，暗示「这一步是回路的发动机」。
  5. **「你始终拥有它」四条**（`ul` + `Check` 风格由 `Sparkles` 代替，避免引入新图标）：
     总开关 / 逐模型策略 / 档位与配额 / 对照度量。每条 `text-sm text-muted`，动词开头。
  6. CTA：`<Link href="/console/agent" className={CTA_PRIMARY}>` + `t('landing.rsi.cta')`（`打开 RSI进化`）。
     **v2 修正**：v1 写的是 `Button variant="primary" href="/console/agent"`，而 `Button` 没有 `href`
     （`Button.tsx:30-41`），那样写 `tsc --noEmit` 直接红。
- **右列（图）**：`/landing/rsi-loop.png`，`loading="lazy"`，`rounded-card border border-border`，
  图下 `p.text-xs.text-muted` = `landing.rsi.caption`（「回路里的每一步都可关、可查、可导出。」）。
- **必须在文案里出现的诚实条款**（写进 `landing.rsi.trust.*`）：学习在用户完成首次引导前**恒为 off**；
  关掉总开关后对请求**逐字节零影响**；日志只记「带了多少条」，**从不存正文**。这三条是现码事实，也是最好的卖点。

### 9.5 `#proof` 证据带

- 结构：`h2` = `landing.proof.title`（`不是概念图，是已经跑起来的东西`）+ 一行 lead，
  然后 **4 个事实 chip** 横排（`grid grid-cols-2 gap-4 sm:grid-cols-4`），
  chip = `value`（`text-2xl font-semibold tabular`）+ `label`（`text-xs text-muted`）。
- 之后是截图：`<img src="/screenshot-01.png" width={3055} height={1622} loading="lazy" decoding="async"
  alt={t('landing.proof.imageAlt')} className="mt-10 w-full rounded-card border border-border" />`，
  外面套 `max-w-[960px]` 居中；下方 `caption` = `landing.proof.caption`
  （「图取自本项目自己跑起来的控制台，数据由本地桩上游产生。」——这一句直接来自 `README.md:114-116`，
  不信口开河）。
- **`#proof` 加入 `ANCHORS` 吗？** 不加。头部三个锚点已经够，证据带紧跟在 RSI 之后，滚动中自然可见。

### 9.6 `#quickstart` 三步接入

- `h2` = `landing.quickstart.title`（`三步完成第一次调用`；v1 的「三条命令接入」与英文 "Three steps…" 语义不符，已改）。
- 左：`ol` 三步（`step1/2/3`），每步 = `序号圆点` + `h3` + body。
- 右：代码卡 `rounded-card border border-border bg-surface-2`，头部一行 `label-caps` + 
  `<CopyButton value={QUICKSTART_SNIPPET} label={t('landing.quickstart.codeLabel')} />`，
  内部 `<pre><code class="mono text-xs leading-5">{QUICKSTART_SNIPPET}</code></pre>`，外层 `overflow-x-auto`。
  **片段是字符串常量**（`landing-content.ts`），不是 JSX 文本——理由见 §8.3 注释。
  **v2 修正**：`CopyButton` 的 prop 是 `value`，不是 `text`（`src/components/ui/CopyButton.tsx:44-53`：
  `CopyButtonProps { value; label?; ariaLabel?; size?; className?; onResult? }`）。v1 写的 `text=` 会让
  `tsc --noEmit` 直接失败。
- 底部两个链接：`文档`→`/console/docs`、`安装`→`/console/install`（都是 public，游客可直达）。
- **安全**：示例主机固定 `https://your-router.example`，**绝不**写真实域名/IP，也不写任何看起来像真 Key 的串
  （`CLAUDE.md` 评审清单第 7 条）。

### 9.7 收尾 CTA `LandingClosing`

- 全宽色带：`relative overflow-hidden` + `/landing/closing-band.jpg` 作 `absolute inset-0 h-full w-full
  object-cover` + 遮罩 `absolute inset-0 bg-[linear-gradient(180deg,rgba(18,18,18,.92),rgba(18,18,18,.72))]`
  （浅色下换 `#ffffff` 系——用 `bg-bg/95` 叠 `bg-bg/70` 的两层 div 实现，避免写死两种颜色）。
- 内容居中：`h2` = `landing.closing.title` + lead + 双 CTA（`进入控制台` → `/console` 用 `CTA_PRIMARY`、
  `阅读调用文档` → `/console/docs` 用 `CTA_SECONDARY`，两者都是 `<Link>`，44px）。
- 图上文字对比度由遮罩保证 ≥ 4.5:1（AC-124 会算静态叠色后的值）。

### 9.8 页脚 `LandingFooter`

- 三栏（`grid gap-8 md:grid-cols-[1.5fr_1fr_1fr]`）：
  1. `BrandMark size={24} withWordmark` + `t('shell.product.definition')`（复用）+ `t('landing.footer.builtWith')`；
  2. 链接组（`FOOTER_LINKS`：文档 / 安装 / 登录 / 控制台）；
  3. 安全声明 `t('landing.footer.security')`——**复用** `shell.footer.note` 的语义，但落地页单独一条 key，
     因为那条的措辞是面向控制台用户的（「本控制台永不回显」），对访客不成立。
- 底部一行：`text-2xs text-muted` + `border-t border-border`。**不写**「© 2026 某某公司」「隐私政策」「服务条款」
  ——本项目没有法人主体与法务文档，编一个是纯粹的假。

### 9.9 响应式矩阵

| 断点 | 头部 | hero | platform | rsi | proof | quickstart |
|---|---|---|---|---|---|---|
| `< 640` | brand + 主 CTA；文档链接保留 | 单列，图在文后 | 1 列 | 单列（叙事在上、图在下） | 2×2 chips | 单列，代码卡在步骤后 |
| `640–1023` | + 文档、安装 | 单列 | 2 列 | 单列 | 4×1 chips | 单列 |
| `≥ 1024` | 全部 | 2 列（文案 / 主视觉） | 3 列 | 2 列（叙事 / 图） | 4 chips + 截图 | 2 列（步骤 / 代码） |
| `≥ 1440` | 同 1024 | 内容仍锁 1200px 容器 | 同 | 同 | 截图锁 960px | 同 |

320px 是最小验收宽度（AC-125）。

### 9.10 双主题验收口径

- **深色**（默认）：`--bg #121212` 打底，卡片 `#171717`，主视觉图四角 `#121212` 与页面无缝。
- **浅色**（`html.light`）：`--bg #ffffff`，卡片 `#f8f8f8`，`--brand` 变 `#0a7448`；主视觉图必须**带自己的浅色呼吸区**
  （图框 `border-border` 已有），收尾色带遮罩换成白系。
- **两套都要过**：AC-122 要求在浅色下逐 section 截图核对，不允许出现「近黑方图贴白底」
  ——`BrandMark.tsx:51-59` 的浅色 plate 就是同一个问题的既有解，落地页照同一思路处理。

---

## 10. Testing & Acceptance Criteria（测试与验收）

### 10.1 测试策略：闸门是 `tests/unit/**`，不是 `tests/ui/**`

`vitest.config.ts:19` 的 `include` 是 `['tests/unit/**/*.test.ts']`，`npm test` 只跑这一层；`tests/ui/**` 里的
历史测试**不在闸门内**。因此：

- **基线要先量一次**：v2 评审轮实跑（`npm test`，5m33s）为文件级 `1 failed | 331 passed | 1 skipped (333)`、
  用例级 `2 failed | 6521 passed | 4 skipped (6527)`；两个失败用例都在
  `tests/unit/api-docs/connected-installer.test.ts`（`configures credentials, protects files and repeats without
  downloading or rewriting`、`retains pending configuration and resumes confirmation with the same key`），是负载下的
  超时抖动：**同一文件单跑为 29/29 全绿**（4m20s），所以修法不是改代码，而是复跑。**v1 把「文件数」当成「用例数」
  写成了 `331 passed | 1 failed`，还写成 3 条超时**——照它比对，下游会以为基线是 331 而实际是 6527，永远对不上。
  实现节点接手时先跑一次 `npm test` 记录这两组数字，交付时逐项对比。

- **新测试全部落在 `tests/unit/landing/*.test.ts`**，用「读源码文本 + 正则/结构断言」的方式检查，
  不需要 jsdom、不需要起服务（与 `tests/unit/toolchain.test.ts`、`tests/ui/i18n-coverage.test.ts` 同一手法）。
- `tests/ui/**` 里被牵动的两处（`i18n-coverage.test.ts:480-481`、`pages.test.ts:99-103`）**仍要改**，
  因为它们是「规则的文档」；改完不纳入闸门也无妨，但别让它们停留在错误的状态。

### 10.2 验收标准（AC-106 起）

| ID | 验收标准 | 验证方式 |
|---|---|---|
| AC-106 | `GET /` 返回 200 并渲染落地页，不再 307 到 `/console` | `tests/unit/landing/route.test.ts` 读 `nextConfig.redirects()` 断言无 `source:'/'`；断言 `src/app/page.tsx` 存在且默认导出为函数 |
| AC-107 | `src/app/page.tsx` 不含 `'use client'`；8 个 section 组件除 `CopyButton` 外均无 `'use client'` | 源码扫描：landing 目录下 `'use client'` 计数 = 0 |
| AC-108 | 落地页代码**零** `fetch(`、零 `db`/`sqlite`/`@/lib/**` import、零会话探测；`/api/` 字面量**只允许 1 处**——`QUICKSTART_SNIPPET` 里的 `your-router.example/api/v1/messages`（§8.3 的注释说明了原因），精确排除后无其它 | 源码扫描（照 `pages.test.ts:182-200` 的既有手法）**并按白名单数出恰好 1 个匹配** |
| AC-109 | 恰有一个 `h1`（在 hero）；除 hero 外每个 `section` 都有自己的 `h2`；卡片标题为 `h3`，无跳级 | 源码扫描（照 `pages.test.ts` 的 `read` 手法）。**v2 说明**：v1 写「`h2` 出现在每个 section」，与 §9.2 的 hero（一个 section，只有 `h1`）自相矛盾，照 v1 写测试必红 |
| AC-110 | 头部锚点与 `ANCHORS` 常量同源；每个 `id` 在页面里真实存在 | 断言 `ANCHORS.map(a=>a.id)` 的每个 id 都在 section 标记里出现 |
| AC-111 | 每个 CTA / 页脚 `href` 都解析到真实路由：`/console`、`/console/agent`、`/console/docs`、`/console/install`、`/login` | 断言 href 集合 ⊆ `NAV_ITEMS` 的 href ∪ `{/login}`，且每个 `page.tsx` 文件存在（照 `tests/ui/capabilities/reachability.test.ts` 的思路） |
| AC-112 | 无外站链接（除 `CREDITS.md` 里的 Unsplash 出处）、无 `images.unsplash.com` 热链 | 源码扫描 `https?://`，白名单只有 `your-router.example` |
| AC-113 | `landing` 命名空间键数 ≤ 88，实际 79，且 en/zh 键集相等 | 从两个字典 import 后比对（`i18n-dictionary.test.ts` 会顺带覆盖，此处再加预算断言） |
| AC-114 | 每个 `landing.*` 键在 `src/**` 里至少被引用一次（无死文案） | 源码扫描（照 `i18n-coverage.test.ts:542-561`） |
| AC-115 | `src/app/page.tsx` 与 `src/components/landing/**` **零汉字** | 源码扫描（`hasCjk`）；并把 `app/page.tsx` 加进 `i18n-coverage.test.ts` 的 `PAGE_FILES` |
| AC-116 | 改名彻底且**大小写不敏感**：两棵树全部值匹配 `/\bmy\s+agent\b/i` 与 `我的\s*Agent` 的结果为 **0**；`nav.agent.label` === `RSI进化` / `RSI Evolution`；字典中提及 `Agent` 的值行数**不超过**基线（en ≤ 91 / zh ≤ 104，v2 实测），即不准再冒出新的「我的 Agent」 | `tests/unit/i18n/rsi-rename.test.ts` 遍历两棵树全部值。**v2 修正**：v1 只查字面量 `My Agent`，会漏掉 `en/agent-capability.ts:16` 与 `en/intelligence-capability.ts:210` 的小写 `my Agent`（10 处英文里的 2 处），测试会绿着放过 bug |
| AC-117 | 改名不外溢：`/console/agent` 路由、`AGENT_HREF`、`agent_*` 表名、`/api/me/agent/**` 全部未变 | 断言 `nav.ts` 里 `agent` 条目的 `href` 仍是 `/console/agent`；断言 `db.ts` 里 `agent_genes` 等表名存在 |
| AC-118 | 证据带的四个数字与代码一致（2 协议 / 6 媒体能力 / 3 档位 / 1 进程） | 数 `api/v1/{messages,chat/completions}/route.ts`、数 `CAPABILITY_IDS`、数 `UserTier` 联合类型成员 |
| AC-119 | 图标只来自 `nav.ts` 已 import 的 18 个，且 `size`/`strokeWidth` 有值 | 源码扫描 landing 目录的 `from 'lucide-react'` 导入名 ⊆ 白名单 |
| AC-120 | 资产存在且达预算：`hero-rsi.png` 1600×1000 ≤200KB、`hero-rsi@2x.png` 2400×1500 ≤380KB、`rsi-loop.png` 1200×800 ≤160KB、`closing-band.jpg` 2400×900 ≤240KB | `tests/unit/landing/assets.test.ts` 读 PNG/JPEG 头解析尺寸 + `statSync` 体积 |
| AC-121 | `prefers-reduced-motion` 下无动画（全局规则已在 `globals.css:291-300`）。落地页只允许 **`animate-fade-in` 恰好一处**（hero），除此之外 landing 目录无任何 `animate-*` 类，`globals.css` 无新增 `@keyframes` | 源码扫描 + 计数断言。**v2 修正**：v1 写「landing 目录无 `animate-` 类」，与 §4.3 允许 hero 一次淡入相冲突，按字面写测试必红 |
| AC-122 | 浅色主题下每个 section 可读：无「近黑图贴白底」、收尾色带有遮罩 | 手工核对（§10.5 步骤 4）+ 源码断言收尾色带含遮罩层 |
| AC-123 | **页内** CTA（hero ×2、`#rsi` ×1、收尾 ×2）触达高度 ≥ 44px，由 `CTA_PRIMARY`/`CTA_SECONDARY` 里的 `h-11` + `min-h-11` 保证；头部 CTA 为 36px（`CTA_HEADER`，与控制台顶栏同高） | 源码扫描三个 CTA 常量的类名，断言 `h-11` 只出现在前两个、`CTA_HEADER` 含 `h-9`。**v2 修正**：v1 要求「所有 CTA ≥44px」，与 §9.1 的头部 `h-9`、以及 `Button` 最大 40px 的尺寸阶梯直接冲突 |
| AC-124 | 令牌对比度全部过 WCAG AA（≥4.5:1 正文 / ≥3:1 大字） | `tests/unit/landing/contrast.test.ts` 从 `globals.css` 解析令牌值并算相对亮度比，断言 **6 组**配对（期望值取 §4.1 实算结果：16.0 / 5.79 / 9.39 / 9.41 / 5.83 / 5.33） |
| AC-125 | 320px 宽无水平滚动；无固定宽度 > 320px 的块 | 手工核对（§10.5 步骤 2）+ 源码断言无 `w-[NNNpx]` 超宽写法 |
| AC-126 | `next.config.ts` 的 `headers()` 与 `poweredByHeader` 未变；无僵尸注释 | `toolchain.test.ts` 反转后仍需断言安全头；源码断言文件里不再有 "no marketing page" 字样 |
| AC-127 | README：§17 标题改为 `RSI进化`、正文无残留「我的 Agent」、新增 §19 说明落地页与 `/` 的行为变更、**§2 目录结构树里「`/` → `/console` 由 next.config.ts 重定向 / 本目录下没有 page.tsx」的表述已清除**（`README.md:302-304`） | `tests/unit/landing/readme.test.ts` 读 README 断言四条，含 `not.toContain('没有 page.tsx')` |
| AC-128 | 落地页 `generateMetadata` 输出 `title`/`description`/OG（**含 `images: /brand-mark.png` 512×512**）/`robots.index=true`，其余页面仍 `noindex` | 源码断言 `page.tsx` 的 `openGraph` 对象里出现 `images` 与 `512`；`layout.tsx:84` 未被改动。**v2 修正**：v1 只要求「输出 OG」，而它同时声称图片继承自根布局——继承不成立（字段整体替换），所以必须断言图片确实写在了页面里 |
| AC-129 | `npm run typecheck` 与 `npm run build` 全绿；`npm test` 相对基线**不新增**失败（基线见文首：文件级 `331 passed / 1 failed (333)`，用例级 `6521 passed / 2 failed / 4 skipped (6527)`，失败为本功能无关的超时抖动，单跑该文件 29/29 绿） | 实际运行三条命令，逐项比对文件级与用例级两组数字 |

### 10.3 必须同步更新的既有钉（漏一条就红）

| 位置 | 现状 | 改成 |
|---|---|---|
| `tests/unit/toolchain.test.ts:152-156` | 「redirects / to /console and hardens response headers」 | 「serves / as the landing page and hardens response headers」：断言 `redirects()` 里**没有** `source:'/'`，headers 三条与 `poweredByHeader===false` 不变 |
| `tests/ui/i18n-coverage.test.ts:480-481` | `PAGE_FILES` 不含落地页 | 加 `'app/page.tsx'`（含 `app/landing` 若采用） |
| `tests/ui/pages.test.ts:99-103` + `:107-121` | 同 + 页面清单 | 同上 + 清单加 `'app/page.tsx'` |
| `tests/ui/i18n-dictionary.test.ts:32-131` | 自动覆盖新键 | **无需改动**，但要确认 `RSI进化`（2 汉字）过 ≤5 汉字钉 |
| `tests/users-admin-ui/readme-contract.test.ts:496-506` | 断言 README 覆盖所有 `requiresAuth`/`adminOnly` 页面 | 本轮不加 nav 条目，**应仍绿**；改 README 后必须跑一次确认 |
| `tests/unit/brand-assets.test.ts` | 品牌资产契约 | **不动**；落地页资产单独一组断言，不复用它的数值 |
| `tests/unit/brand-assets.test.ts:682-698`「every design python script parses」 | 递归 `design/*.py` 并逐个 AST 解析 | **不用改，但必须知道它存在**：新增 `design/build-landing-assets.py` 会自动落进这条既有闸门，所以脚本必须是合法 Python 3 语法，且不得在模块级 import 网络/密钥（AST 解析不执行，但同文件的其它用例会执行品牌脚本，别把两件事混在一起） |
| `tests/unit/toolchain.test.ts:598-608` | 扫顶层 `tests/unit/*.test.ts` 里的 `fetch('https://…')` | 新测试在 `tests/unit/landing/` 子目录，**不入该扫描**；但仍别在测试里写真实主机（`your-router.example` 只是字符串） |

### 10.4 测试文件规划（闸门内，6 + 1 个）

| 文件 | 覆盖 |
|---|---|
| `tests/unit/landing/route.test.ts` | AC-106、AC-126 |
| `tests/unit/landing/structure.test.ts` | AC-107、AC-108、AC-109、AC-110、AC-111、AC-112、AC-119、AC-121、AC-123、AC-125 |
| `tests/unit/landing/copy.test.ts` | AC-113、AC-114、AC-115、AC-118、AC-128 |
| `tests/unit/landing/contrast.test.ts` | AC-124 |
| `tests/unit/landing/assets.test.ts` | AC-120、AC-122（遮罩断言） |
| `tests/unit/landing/readme.test.ts` | AC-127 |
| `tests/unit/i18n/rsi-rename.test.ts` | AC-116、AC-117 |

### 10.5 手工验收脚本（实现者照做，写进 `docs/plans/rsi-evolution-landing/verify/`）

1. `npm run typecheck` → `npm test` → `npm run build`，三条全绿。
2. `npm run dev`，浏览器开 `/`：
   - 320 / 768 / 1024 / 1440 四个宽度截图，确认无横向滚动、无文字截断；
   - 键盘 Tab 走一遍：第一个焦点是「跳到主要内容」，随后 header → hero CTA → 各 section 链接，焦点环可见；
   - 缩放 200% 仍可读。
3. 语言切换：`/` 用 `?` 不行（语言在 cookie），改 `aragon_locale` cookie 后刷新，确认中英两版都完整、
   无 `TODO`/英文残留、无溢出。
4. 主题切换：控制台右上角切到浅色，回 `/` 刷新（cookie `aragon-theme` 共享），逐 section 截图确认 §9.10。
5. 点主 CTA（未登录）→ 应落到 `/console/agent` 的登录遮罩，遮罩里的登录按钮进去后**直达** RSI进化。
6. 点「文档」「安装」（未登录）→ 应 200 直开，不被遮罩挡。
7. 断网（DevTools offline）后刷新 `/`：页面仍可读，只有图片占位。这一条验证「零运行时依赖」。
8. **资产人眼复核（v2 新增，R-50 的第二道闸）**：把 `design/ai/landing-hero.png` 与 `landing-loop.png` 在
   100% 与 400% 两档逐块看一遍，确认**没有任何字形、数字、Logo 残影**；浅色主题再看一遍图框与白底的接触面。
   结论写进 `verify/landing-assets.md`（附两档截图），不写「已检查」。这一条不能自动化——同色系描边文字
   骗得过色线规则，所以它必须是一条**留了证据的人工检查**，而不是一句自我安慰。

---

## 11. Risks & Mitigations（风险与缓解）

| ID | 风险 | 影响 | 缓解 |
|---|---|---|---|
| R-48 | 删掉 `/` 重定向后，把 `/` 当书签/监控目标的老用户看不到「控制台」 | 低（`/console` 仍可直达） | 落地页头部与页脚各有一条 `/console` 入口；README §19 明写这次行为变更 |
| R-49 | 落地页让全站多背一份字典（`landing.*` 79 键） | 每个控制台页面的客户端 bundle +~2.5 KB gzip | 已登记为预算并断言（AC-113）；不拆字典，因为 `src/i18n/messages/index.ts:3-8` 明确说不按路由拆分（拆了就会重现「先英文后中文」的闪烁） |
| R-50 | AI 生图出现文字/字母（模型最典型的失败） | 品牌信任度直接归零 | 三道闸：(1) 附录 B 的提示词显式禁字、只允许一条色线；(2) `build-landing-assets.py` 的**色线规则**（每个像素必须落在 `#121212`↔`#3ecf8e` 上，容差 ≤12）——非本色的字形、Logo、噪点必然越界，这是可判定的；(3) §10.5 第 8 步的 100%/400% 人眼复核并留证据，负责同色系描边文字。**v2 删除**了 v1 写的「连通域数量 + 边缘笔直度」断言：没有阈值、没有先例、无法失败，等于给最高风险发假通过单 |
| R-51 | Unsplash 图被当成「本项目产出的截图」或漏掉出处 | 许可与诚信问题 | `public/landing/CREDITS.md` 记录作者、链接、许可；图片 `alt` 与 caption 明确写「示意图」 |
| R-52 | 落地页与产品实际能力背离（写了还没做的功能） | 最高级别的信任损伤 | 六张能力卡只写**已有**功能，逐条对到现码（§9.3 的诚实边界）；`FACTS` 四个数字由 AC-118 数代码验证 |
| R-53 | 改名改漏某一处，出现「我的 Agent」与「RSI进化」并存 | 认知割裂 | AC-116 用**大小写不敏感**正则扫两棵树全部值（v1 的字面量检查会漏掉 `en/agent-capability.ts:16` 与 `en/intelligence-capability.ts:210` 的小写 `my Agent`）；另用 `grep` 兜底（`findstr` 对 UTF-8 中文无效，必须用 `grep` 工具或 node/python） |
| R-54 | 落地页 `robots.index=true` 让私有部署被搜索引擎收录 | 部署方隐私预期 | 覆盖只写在 `page.tsx` 一处，删一行即恢复继承的 `noindex`；README §19 与 §14 第 1 条都写明 |
| R-55 | 落地页动态渲染（继承根布局的 `cookies()`），被误当成「可静态化」而加 `force-static` | 构建期报错或行为漂移 | §5.3 明确禁止写 `force-static`，并在文件注释里解释原因 |
| R-56 | 图片体积失控（AI 生图动辄 2–4 MB） | 首屏体验毁掉 | 附录 C 的预算 + `build-landing-assets.py` 的 `--check-only` + AC-120 的三重闸 |
| R-57 | 用 `next/image` 或对外热链图，把 `sharp`/第三方请求拖进运行时 | 部署复杂度与隐私双输 | §2.2 明确不做；AC-108/AC-112 扫源码 |
| R-58 | 新增 `NAV_ITEMS` 条目以「让落地页可回到」 | 4 个既有测试变红 | 明确不在本轮（§3.4 第 3 条）；落地页不进侧栏 |
| R-59 | 文案由实现者自由发挥，最终与产品语气不一致 | 落地页像外包做的 | 附录 A 给了 79 条双语全表，实现者**照抄**，只在确有必要时提出修改并走评审 |

---

## 12. Rollout / Migration / Rollback（发布、迁移、回滚）

- **迁移**：无数据库迁移、无环境变量、无配置项。唯一的对外行为变更是 `GET /` 从 `307` 变 `200`。
- **发布顺序**：(1) 提交资产与字典 → (2) 落 `src/app/page.tsx` 与组件 → (3) 删重定向 + 改测试 →
  (4) 改 README / `design/README.md` → (5) 跑 §10.5 全套。
- **缓存**：`/` 是动态渲染（继承根布局），无 CDN 层，无需 `revalidate` 配置。静态图片走 Next 默认的
  `public/` 长缓存，文件名带内容含义（`hero-rsi.png`），改动时**换文件名或加 `?v=`**，避免用户拿到旧图。
- **回滚**：三条命令即可回到旧行为——恢复 `next.config.ts` 的重定向、删 `src/app/page.tsx`、恢复
  `toolchain.test.ts`。字典与资产留着无害（未引用的键会被 AC-114 抓到，删掉即可）。**不需要**回滚数据库。
- **灰度**：不适用（单实例自托管）。若部署方希望暂时保留旧入口，可在自己的反代上加 302，不需要代码分支。

---

## 13. Implementation Work Packages（按序，每包可独立验收）

| 包 | 标题 | 内容 | 出口标准 |
|---|---|---|---|
| LP-1 | 字典与改名 | 新建 `landing` 命名空间（附录 A 全表）+ 12 个文件的改名 + 两个 `index.ts` 注册 | `npm run typecheck` 绿；AC-113/114/116/117 绿 |
| LP-2 | 资产 | 跑附录 B 的 codex 提示词 → 提交 `design/ai/*` → 写 `design/build-landing-assets.py` → 产出 `public/landing/*` + `CREDITS.md` | AC-120 绿；`--check-only` 通过 |
| LP-3 | 内容常量与头部 + Hero | `landing-content.ts` + `LandingHeader` + `LandingHero` | `/` 可见，AC-109/110/119/123 绿 |
| LP-4 | 能力网格 + 证据带 | `LandingPlatform` + `LandingProof` | 六卡与四 chip 上屏，AC-118 绿 |
| LP-5 | RSI进化 主区 | `LandingRsi`（四步 + 四条信任 + 插图） | 本页重心成立，浅深双主题都过 |
| LP-6 | 接入 + 收尾 + 页脚 | `LandingQuickStart` + `LandingClosing` + `LandingFooter` | AC-111/112 绿 |
| LP-7 | 路由交接 | 删 `next.config.ts` 重定向 + 反转 `toolchain.test.ts` + 补两处 `PAGE_FILES` | AC-106/126 绿，`npm test` 全绿 |
| LP-8 | 文档与人工验收 | README §17 改名 / 新增 §19、`design/README.md` 补节、§10.5 七步全跑并留证据 | 全部 AC 绿，`verify/` 有截图与日志 |

依赖：LP-1 与 LP-2 可并行；LP-3 依赖 LP-1；LP-4/5/6 依赖 LP-3；LP-7 必须在 LP-3 之后（避免中间态 404）；
LP-8 最后。

---

## 14. 已知延后项、开放问题与默认答案

| # | 问题 | **默认答案（不再追问）** |
|---|---|---|
| 1 | 落地页要不要允许搜索引擎收录？ | **要**（`robots.index=true` 只写在 `page.tsx`）。私有部署删这一行即恢复全站 `noindex`。 |
| 2 | 要不要把 `/console/agent` 改成 `/console/rsi`？ | **不**。破坏性，收益低；下一轮若要做，配 301 与 `README` 7 处引用一起改。 |
| 3 | 落地页要不要写「我们是谁 / 团队 / 联系邮箱」？ | **不**。仓库里没有这些事实，编造等于造假。页脚只放能验证的技术栈与许可。 |
| 4 | 要不要加暗色/浅色切换按钮到落地页头部？ | **不加**。主题跟随全站 cookie，落地页加了就要引入客户端组件（破 AC-107）；访客在控制台里切一次即可。 |
| 5 | 主视觉必须用 AI 生图吗？Unsplash 图能不能当主视觉？ | **必须 AI 生图**。主视觉要表达「分叉 + 生长」，实景图无法承载；Unsplash 只用于收尾色带。若 codex 通道不可用，退到「纯几何绘制」（`design/build-brand-assets.py --channel geometric` 的同思路），**不要**换图库。 |
| 6 | 四步回路用 4 张图还是 1 张合成图？ | **1 张合成图**（`rsi-loop.png`）+ 4 个文字卡。四张小图会让首屏之外再多 4 个请求，且风格易散。 |
| 7 | 能力卡 6 张够不够？要不要 8 张？ | **6 张**。3 列 × 2 行最整齐；第 7/8 张会把「RSI进化」挤成配角。 |
| 8 | 落地页文案要不要提到具体上游厂商名？ | **提**（Anthropic / OpenAI 兼容是事实且是卖点），但**不**写任何第三方 Logo 或商标图形，避免许可问题。 |
| D-1 | 控制台里没有「回到首页」入口 | 延后。加它要动 `Sidebar`，与「零 console 改动」冲突；下一步若要做，就在 `Sidebar` 品牌 lockup 的 `href` 上做（`Sidebar.tsx:60`），一处一行。 |
| D-2 | 截图里还没有「RSI进化」字样 | 延后。需要跑服务 + 桩上游重截（`scripts/test-api.ps1`），列入下一轮资产刷新。 |
| D-3 | 落地页没有 OG 专用 1200×630 卡片 | 延后。现在复用 `/brand-mark.png` 512×512 方形图（`layout.tsx:70-83` 的既有决定：全站只有一张品牌位图要重新生成）。要做就同时改根布局，一次做完。 |
| D-4 | 没有 `sitemap.xml` / `robots.txt` | 延后。单页落地页价值有限；要加就同时决定 R-54 的公开/私有口径。 |

---

## 附录 A · 文案全表（79 键，实现者照抄）

> 每一行的 zh 值必须含汉字且不等于 en 值（`i18n-dictionary.test.ts:61-72`）；键名符合
> `/^[a-z]+(\.[A-Za-z0-9]+)+$/`。**不含**任何 `{}` 占位符。

| key | zh-CN | en |
|---|---|---|
| `landing.meta.title` | `RSI进化` | `RSI Evolution` |
| `landing.meta.description` | `自托管的 AI 网关：双协议转发、模型路由、凭证池与出网，把每一次经验沉淀成基因与记忆，下一次请求自动带上。` | `A self-hosted AI gateway: dual-protocol relay, model routing, credential pools and egress — distilling each experience into genes and memories for the next request.` |
| `landing.nav.label` | `落地页导航` | `Landing navigation` |
| `landing.nav.platform` | `平台` | `Platform` |
| `landing.nav.rsi` | `RSI进化` | `RSI Evolution` |
| `landing.nav.quickstart` | `接入` | `Get started` |
| `landing.hero.chip` | `RSI进化 · 已上线` | `RSI Evolution · shipped` |
| `landing.hero.title` | `RSI进化` | `RSI Evolution` |
| `landing.hero.lead` | `AragonRouter 是单进程自托管的 AI 网关。你在用它的时候，它把每一次经验沉淀成基因与记忆，下一次请求自动带上——这就是 RSI 进化。` | `AragonRouter is a single-process, self-hosted AI gateway. While you use it, it distils each experience into genes and memories and carries them into your next request. That is RSI Evolution.` |
| `landing.hero.ctaPrimary` | `进入 RSI进化` | `Open RSI Evolution` |
| `landing.hero.ctaSecondary` | `进入控制台` | `Open the console` |
| `landing.hero.note` | `文档与安装无需登录；RSI进化需要账号。` | `Docs and install need no account. RSI Evolution does.` |
| `landing.hero.imageAlt` | `示意图：一条请求分叉进入多个上游，其中一支汇回生长的曲线` | `Illustration: one request forking into several upstreams, with one branch returning as a growth curve` |
| `landing.platform.eyebrow` | `平台` | `Platform` |
| `landing.platform.title` | `一个网关，收敛你的全部上游` | `One gateway for every upstream you run` |
| `landing.platform.lead` | `Anthropic 与 OpenAI 兼容两种协议、模型路由、凭证池、机场出网、媒体能力与计费，都在同一个进程里。数据留在你自己的机器上。` | `Anthropic and OpenAI-compatible protocols, model routing, credential pools, airport egress, media capabilities and billing — all in one process, with the data staying on your machine.` |
| `landing.platform.items.gateway.title` | `双协议转发` | `Dual-protocol relay` |
| `landing.platform.items.gateway.body` | `同一份上游凭证同时服务两种客户端；流式请求逐块透传，不整体缓冲。` | `One upstream credential serves both client families; streaming responses pass through chunk by chunk, never buffered whole.` |
| `landing.platform.items.names.title` | `对外模型名` | `Public model names` |
| `landing.platform.items.names.body` | `给客户端一个名字，背后是一个目标池：按序切换、轮转或加权，命中冷却的目标排到队尾。` | `One name for the client, a pool of targets behind it: failover, round-robin or weighted, with cooling targets moved to the back.` |
| `landing.platform.items.pool.title` | `凭证池与健康` | `Credential pools and health` |
| `landing.platform.items.pool.body` | `上游密钥加密入库、列表只回掩码；失败自动计数、冷却与回收，管理员看得见每一次状态变化。` | `Upstream keys are encrypted at rest and listed as masked hints; failures count toward cooldowns, and every state change is visible to administrators.` |
| `landing.platform.items.egress.title` | `机场出网` | `Airport egress` |
| `landing.platform.items.egress.body` | `订阅同步与节点健康探测；默认直连，池子为空时报错，绝不悄悄回落到服务器自己的 IP。` | `Subscription sync and node health probes. Direct by default; when the pool is empty it fails loudly instead of falling back to the server IP.` |
| `landing.platform.items.media.title` | `AI 媒体能力` | `AI media capabilities` |
| `landing.platform.items.media.body` | `图片、视频、语音生成，以及图片、视频、音效检索；需要管理员配置上游与 Key，成员按档位与日配额使用。` | `Image, video and speech generation plus image, video and sound search. An administrator configures upstreams and keys; members use their tier and daily quota.` |
| `landing.platform.items.observe.title` | `观测与计费` | `Observability and billing` |
| `landing.platform.items.observe.body` | `每一次转发一行日志，带模型、上游、耗时与用量；套餐、档位与订阅在同一张表里对话。` | `One log line per relay with model, upstream, latency and usage; plans, tiers and subscriptions speak the same schema.` |
| `landing.rsi.eyebrow` | `RSI进化` | `RSI Evolution` |
| `landing.rsi.acronym` | `RSI = Recursive Self-Improvement（递归自我改进）` | `RSI stands for Recursive Self-Improvement` |
| `landing.rsi.lead` | `它不是一个聊天窗口。它把「这个模型对你意味着什么」存下来，再在合适的时机送回模型自己的上下文里。` | `It is not another chat window. It stores what a model should know about you, then puts it back into the model's own context at the right moment.` |
| `landing.rsi.steps.remember.title` | `记住` | `Remember` |
| `landing.rsi.steps.remember.body` | `你明确要它记的、以及它判断值得记的，落在你自己的记忆表里：可钉住、可导出、可删除。` | `What you ask it to keep — and what it judges worth keeping — lands in your own memory table: pinnable, exportable, deletable.` |
| `landing.rsi.steps.gene.title` | `沉淀成基因` | `Distil into genes` |
| `landing.rsi.steps.gene.body` | `反复有效的做法被写成知识或技能条目，同一指纹只留一份，每次修改留一版历史。` | `Approaches that keep working become knowledge or skill entries; one row per fingerprint, with a revision history per edit.` |
| `landing.rsi.steps.reflect.title` | `反思` | `Reflect` |
| `landing.rsi.steps.reflect.body` | `在快速模型上定期回看这段对话做对了什么、错在哪，产出的是建议，不是对你数据的直接改写。` | `A fast model periodically reviews what worked and what did not. The output is a suggestion, never a silent rewrite of your data.` |
| `landing.rsi.steps.inject.title` | `下次请求自动带上` | `Carry it forward` |
| `landing.rsi.steps.inject.body` | `命中的基因与记忆以固定信封注入上下文；日志只记「带了几条」，从不存正文。` | `Matching genes and memories enter the context in a fixed envelope; the log records how many, never their text.` |
| `landing.rsi.trust.title` | `你始终拥有它` | `It stays yours` |
| `landing.rsi.trust.toggle` | `总开关在你手里：关掉之后，对请求逐字节零影响。` | `A master switch is yours: off means byte-for-byte zero influence on requests.` |
| `landing.rsi.trust.grant` | `哪些模型允许反思、基因与记忆，由管理员按模型配置；未开启的模型不留任何痕迹。` | `Administrators decide per model whether reflection, genes and memories apply; an unconfigured model leaves no trace.` |
| `landing.rsi.trust.onboard` | `学习在你完成首次引导确认之前恒为关闭，你不需要担心它在偷偷学。` | `Learning stays off until you finish onboarding, so nothing is learned behind your back.` |
| `landing.rsi.trust.holdout` | `反思到底有没有用，用留出组对比来回答；度量只按天聚合，不含任何内容。` | `Whether reflection helps is answered by a holdout comparison; the measurement aggregates per day and holds no content.` |
| `landing.rsi.cta` | `打开 RSI进化` | `Open RSI Evolution` |
| `landing.rsi.caption` | `回路里的每一步都可以单独关闭、查看与导出。` | `Every step of the loop can be turned off, inspected and exported on its own.` |
| `landing.rsi.imageAlt` | `示意图：记忆、基因、反思与加持四个环节组成的闭环` | `Illustration: a closed loop of memory, genes, reflection and augmentation` |
| `landing.proof.eyebrow` | `证据` | `Evidence` |
| `landing.proof.title` | `不是概念图，是已经跑起来的东西` | `Not a concept deck — this already runs` |
| `landing.proof.lead` | `下面每一条都能在这个仓库里数出来。` | `Every claim below can be counted in this repository.` |
| `landing.proof.facts.protocols` | `种协议` | `protocols` |
| `landing.proof.facts.media` | `类媒体能力` | `media capabilities` |
| `landing.proof.facts.tiers` | `个档位` | `tiers` |
| `landing.proof.facts.process` | `个进程，一份数据库` | `process, one database` |
| `landing.proof.caption` | `图取自本项目自己跑起来的控制台，数据由本地桩上游产生。` | `Screenshot of this project's own console, with data produced by a local stub upstream.` |
| `landing.proof.imageAlt` | `控制台概览页：请求数、错误率、平均延迟与用量折线` | `Console overview: request counts, error rate, average latency and a usage chart` |
| `landing.quickstart.eyebrow` | `接入` | `Get started` |
| `landing.quickstart.title` | `三步完成第一次调用` | `Three steps to your first request` |
| `landing.quickstart.lead` | `不需要改任何客户端 SDK：它说 Anthropic 或 OpenAI 协议，网关就听得懂。` | `No SDK changes: if it speaks the Anthropic or OpenAI protocol, the gateway understands it.` |
| `landing.quickstart.step1.title` | `签发一把 Key` | `Issue a key` |
| `landing.quickstart.step1.body` | `在「我的凭证」里创建 ar- 开头的客户端密钥，明文只在创建时显示一次。`（「我的凭证」与 `nav.myKeys.label` 逐字一致，`zh-CN/nav.ts:31`） | `Create an ar- client key under your own credentials; the plaintext is shown once.` |
| `landing.quickstart.step2.title` | `把请求发到网关` | `Point your client at the gateway` |
| `landing.quickstart.step2.body` | `换成网关地址与这把 Key，其余请求体一个字都不用改。` | `Swap in the gateway URL and this key; the rest of the request body stays as it is.` |
| `landing.quickstart.step3.title` | `在日志里看到它` | `See it in the logs` |
| `landing.quickstart.step3.body` | `每次转发一行，带模型、真实上游、耗时与 token 用量。` | `One line per relay with the model, the real upstream, latency and token usage.` |
| `landing.quickstart.codeLabel` | `最小请求` | `Minimal request` |
| `landing.quickstart.docs` | `阅读完整调用文档` | `Read the full API reference` |
| `landing.quickstart.install` | `让 Agent 自动接入` | `Let an agent install itself` |
| `landing.closing.title` | `开始你的第一次进化` | `Start your first evolution` |
| `landing.closing.lead` | `单进程、一个数据库文件、你自己的上游凭证。部署到自己的机器上，然后让它开始学。` | `One process, one database file, your own upstream credentials. Deploy it to your machine and let it start learning.` |
| `landing.closing.cta` | `进入控制台` | `Open the console` |
| `landing.closing.secondary` | `阅读调用文档` | `Read the docs` |
| `landing.closing.imageAlt` | `示意图：抽象的层叠光线` | `Illustration: abstract layered light` |
| `landing.footer.builtWith` | `Next.js 15 · TypeScript · SQLite（node:sqlite）· 单进程` | `Next.js 15 · TypeScript · SQLite (node:sqlite) · single process` |
| `landing.footer.security` | `请求转发到你配置的上游，凭证在静态存储时加密。本页不收集任何访问数据。` | `Requests are relayed to the upstreams you configure, and credentials are encrypted at rest. This page collects no visitor data.` |
| `landing.footer.docs` | `调用文档` | `API reference` |
| `landing.footer.install` | `安装` | `Install` |
| `landing.footer.signIn` | `登录` | `Sign in` |
| `landing.footer.console` | `控制台` | `Console` |

> 计数核对：上表 **79** 个 `landing.*` 键 —— `meta` 2、`nav` 4、`hero` 7、`platform` 15、`rsi` 19、
> `proof` 9、`quickstart` 12、`closing` 5、`footer` 6，合计 79，落在 ≤ 88 的预算内。
> **`landing.platform.items.names.*` 刻意不叫 `.route.*`**：`Route` 在本仓库已是代码标识符与导航标签，
> 文案里用 `names` 更贴近用户视角（「对外模型名」）。

---

## 附录 B · 生图提示词（codex CLI，两条）

> 通道见 `design/README.md:47-59`：没有 `codex image` 子命令，生图是内置工具，用 `codex exec` 驱动，
> 产物从 `$CODEX_HOME/generated_images/<thread>/exec-*.png` 收。**生成物必须提交到 `design/ai/`**，
> 之后所有尺寸由 `build-landing-assets.py` 离线产出（这条纪律与品牌资产完全一致）。

### B-1 主视觉 `design/ai/landing-hero.png`（**2400×1500**；v2 修正尺寸）

> v1 让 prompt 直接生成 1600×1000，再用它放大出 `@2x`。栅格放大 1.5 倍只会得到一张糊图。
> 品牌流水线的方向是「主图大、发布图小」（`design/README.md:6-17`），这里照抄：**主图 2400×1500**，
> `public/landing/hero-rsi@2x.png` 是主图本身，`hero-rsi.png` 由脚本降采样到 1600×1000。

```text
Generate one abstract illustration, 2400x1500, 8-bit PNG, for a dark technical product website.

Subject: a single thick trace rising from the bottom edge, reaching a junction node, then forking
into three arms that end in squared terminals — one request in, several upstreams out. From one
of the arms, a separate smooth curve breaks away and grows upward in three increasing arcs, like
a growth curve leaving the routing structure.

Style: geometric, monoline, flat, no gradient bands, no texture, no noise, no shadow, no glow,
no bevel, no 3D perspective, no photorealism. One stroke weight throughout. Mitred joints at 45
and 90 degrees. Hard terminals. Lots of empty negative space (at least 60% of the canvas).

Palette: background exactly #121212. Strokes exclusively on the line between #3ecf8e and #121212 —
the routing traces at about 35% toward #3ecf8e, the growth curve at 100% #3ecf8e. No other hues.

Hard requirements:
- absolutely no text, letters, words, numbers, logos or glyphs of any kind anywhere;
- all four corners and all four edge midpoints must be pure #121212;
- the main composition must stay inside a centred 74% box, with at least 13% empty margin on
  every side;
- the image must still read as "one node forking into several" when scaled down to 240 pixels
  wide.

Call the image generation tool directly; do not draw this with SVG or code. Save as
design/ai/landing-hero.png, then report the model name, the file path and the actual pixel size.
```

### B-2 回路插图 `design/ai/landing-loop.png`（1200×800）

```text
Generate one abstract diagram-style illustration, 1200x800, 8-bit PNG, for a dark technical
product website.

Subject: four rounded rectangular nodes arranged clockwise on a circle, connected by four
arrows so they form a closed loop (top → right → bottom → left → top). No node contains any
content. The top-right arrow is slightly thicker and brighter, marking it as the driving edge.

Style: flat vector look, 1.5px uniform strokes, plain rounded rectangles, no shadow, no gloss,
no gradient fill, no sub-labels, no icons inside the nodes.

Palette: background exactly #121212; node outlines and arrows in #3a3a3a, except the brighter
driving edge which is #3ecf8e at full strength. Nothing else.

Hard requirements:
- absolutely no text, letters, numbers or glyphs anywhere;
- all four corners must be pure #121212;
- the loop must be centred with at least 15% margin on every side;
- the composition must remain legible at 320 pixels wide.

Call the image generation tool directly; do not draw this with SVG or code. Save as
design/ai/landing-loop.png, then report the model name, the file path and the actual pixel size.
```

### B-3 验收（生图之后、提交之前）

1. 尺寸精确等于提示词要求（主图 **2400×1500**），否则重跑或按 `build-brand-assets.py` 的做法归一化。
2. **无文字（机器可判的一半）**：`design/build-landing-assets.py` 断言**每个像素都落在 `#121212`↔`#3ecf8e`
   这条色线上（容差 ≤ 12）**——与品牌流水线同一条规则（`design/README.md:41-42`）。非本色的字形、Logo、
   水印、噪点必然越界，所以它会真的失败。
3. **无文字（机器判不了的一半）**：§10.5 第 8 步的 100% / 400% 人眼复核，结论与截图写进 `verify/`。
   v1 写的「连通域数量 + 笔直边缘比例」已删除：没有阈值就永远为真，等于没有断言。
4. 四角与边中点是 `#121212`（与页面底色对缝）。
5. 通读一遍：240px 宽还认得出主题（这是本仓库对品牌标识的既有要求，同款纪律用在主视觉上）。
6. 提交前对比一次**浅色主题**下的表现：图框 `border-border` 是否能把它与白底隔开；做不到就在
   `build-landing-assets.py` 里再产一个 `hero-rsi-on-light.png`（与 `brand-mark-on-light.png` 同思路）。

---

## 附录 C · 资产清单与预算

| 文件 | 生成方式 | 尺寸 | 体积上限 | 提交位置 |
|---|---|---|---|---|
| `design/ai/landing-hero.png` | codex `image_gen`（B-1） | **2400×1500** | 4 MB（内部主图，可大） | 仓库 |
| `design/ai/landing-loop.png` | codex `image_gen`（B-2） | 1200×800 | 3 MB | 仓库 |
| `public/landing/hero-rsi.png` | 由主图**降采样**到 1600×1000 | 1600×1000 | **200 KB** | 仓库 |
| `public/landing/hero-rsi@2x.png` | 主图本身重新编码（**不缩放**） | 2400×1500 | **380 KB** | 仓库 |
| `public/landing/rsi-loop.png` | 由回路图归一化 | 1200×800 | **160 KB** | 仓库 |
| `public/landing/closing-band.jpg` | Unsplash 下载 → 重编码 | 2400×900 | **240 KB** | 仓库 |
| `public/landing/CREDITS.md` | 手写 | — | ~15 行 | 仓库 |

**Unsplash 选图标准**：暗部占比高、有方向性光线、无人物面部、无品牌标识；下载后裁成 2400×900，JPEG 质量 82。
`CREDITS.md` 记录：作者名、照片页链接、下载日期、Unsplash License 一句话。**不用 Unsplash API、不需要 Key**
（`src/lib/media/presets.ts:138-155` 那个 `unsplash` preset 是产品的运行时能力，与资产无关）。

总新增图片（发布体积）≤ **1 MB**；首屏关键路径只有 `hero-rsi.png` 一张（≤ 200 KB）。

---

## 附录 D · 自检清单（作者已逐条核对）

1. **每节是否都能落到文件？** §6 的文件表与 §9 的 section 一一对应，没有「再设计一下」的空档。
2. **有没有发明事实？** 六张能力卡、四个数字、RSI 的四步与四条信任条款，全部对到现码或 INDEX 的表说明；
   没有任何性能/效果数字（这类数字没有可信口径，因此一个都不写）。
3. **有没有和第二轮/第三轮已定的东西打架？** 没有：不动 `NAV_ITEMS` 条目数、不动 `request_logs` 列、
   不动 `agent_*` 表、不动 `/api/**`、不动品牌资产流水线。
4. **改名的破坏面是否被控制？** 只改值不改键、只改文案不改路由/表/标识符，并由 AC-116/117 双向钉住。
5. **视觉是否会漂？** 零新增颜色/字体/圆角，容器与字阶沿用控制台；「展示级标题借 Tailwind 默认 4xl/5xl/6xl」
   是本仓库已有先例的放宽，不是新体系。
6. **测试能否真的跑起来？** 全部落在 `tests/unit/**`（`vitest.config.ts:19` 的闸门内），读源码文本断言，
   不依赖 jsdom、不依赖网络、不依赖数据库。
7. **回滚是否干净？** 三条命令回到旧行为，无数据库、无环境变量残留（§12）。
8. **有没有把「不做」的边界写清楚？** §2.2 十项 + §14 四条延后项，每条都有理由，下游不需要猜。

---

## 附录 E · 设计自检（v1 作者自检，原文保留）

> v2 评审轮把这节降级为附录，只作为历史记录：它其中「`Button`」被列为可直接复用的机制、
> 「修改 15 行（20 个既有文件）」这两处已分别被 P0-1 与 P2-9 更正。本节不作事实依据。

- **可行性**：所有改动落在已经存在的机制上（C10 令牌、i18n 字典、`getServerTranslator`、`BrandMark`、
  `Button`、`CopyButton`、`public/` 静态资产、`design/` 资产流水线），零新增运行时依赖，零新增构建期依赖。
- **完整性**：路由交接、命名矩阵、文案全表、逐 section 规格、组件契约、验收标准、测试文件、风险、
  发布回滚、工作包全部给齐，无需下游再作决定（§14 的 8 条默认答案覆盖了所有真正会卡住的问题）。
- **一致性**：编号延续既有体系（AC-106 起、R-48 起），术语与 INDEX 表说明一致，代码锚点逐条给了
  `path:line`，与 `CLAUDE.md` 的阈值全部相容（最大新增文件 170 行，远低于 1000 行）。
- **适度规模**：新增 16 行（约 27 个文件）、修改 20 行（20 个既有文件），合计约 1 100 行代码与 79 条文案。对一个顶级落地页
  加一次全站改名来说，这个体量是合理的；没有任何一处为了「以后可能要用」而提前建设。

---

## 评审结论

**结论：有条件通过（Approved with conditions）。**

v1 的结构是好的：范围被切得很干净，「只改嘴不改骨架」的边界正确，验收标准可执行，风险与回滚齐备，
79 条文案直接可抄。**但有 3 条 P0 与 9 条 P1 必须修**——P0 会让实现节点第一次 `npm run typecheck` 就红
（`Button` 没有 `asChild`/`href`、`CopyButton` 的 prop 叫 `value`），P0-3 更严重：设计要求的内容会判自己的
验收标准为红，实现者面对这种矛盾只有两种选择，**弱化测试**或**删掉内容**，两种都是在给下一轮埋雷。
P1 里最贵的是三条「文档说错话」：`openGraph` 的继承假设、基线数字（文件数当用例数）、以及 README
`302-304` 那段一旦不改就立刻变成僵尸的重定向说明。

以上 12 条**已全部在正文修复**（逐条见文首「评审记录」），版本标记已升到 **v2**，v1 的自检原文降级为附录 E。
**P0 / P1 无遗留。**

### 通过条件（实现节点必须逐条守住；违反任何一条即视为本轮未通过）

1. **CTA 一律是 `<Link className={CTA_*}>`**：不改 `Button` 去加 `asChild`/`href`（那是改 UI kit 的公共面，
   与本轮无关），也不写 `<Link><Button/></Link>`。三处常量只在 `landing-content.ts` 定义一次。
2. **`CopyButton` 用 `value`**，标签走 `t('landing.quickstart.codeLabel')`，不新增 prop。
3. **AC-108 的 `/api/` 白名单恰好 1 处**，且就是 `QUICKSTART_SNIPPET` 里的 `your-router.example/api/v1/messages`；
   测试要断言「恰好 1 个匹配」，不是「零匹配」。
4. **改名以大小写不敏感正则为准**：`/\bmy\s+agent\b/i` 与 `我的\s*Agent` 在两棵字典里 0 命中；
   按 12 个文件 / 18 条值改，不要按 v1 的 11 / 13。
5. **`@2x` 不放大**：主图 2400×1500，`hero-rsi.png` 降采样到 1600×1000，`hero-rsi@2x.png` 用主图重编码。
6. **「无文字」必须有两道闸**：脚本的色线规则（容差 ≤12）+ §10.5 第 8 步的人眼复核并留证据；
   不接受任何「看起来没有字」的口头结论。
7. **`README.md:302-304` 必须改**，且 AC-127 要断言 `README` 里不再有「没有 page.tsx」这类表述。
8. **基线比对用两组数字**：文件级 `331 passed / 1 failed (333)` 与用例级 `6521 passed / 2 failed / 4 skipped
   (6527)`。开工前先复跑一次，把两组数字原样写进 `verify/`；交付时逐项对比，不许只说「全绿」。
9. **`openGraph` 必须连 `images` 一起写**在 `page.tsx` 里，不靠继承。
10. **不动 §6.4 列的「显式不动」清单**：`src/app/console/**`、`src/components/console/**`、`src/lib/**`、
    `src/app/api/**`、`globals.css`、`public/brand/*`、`BrandMark` 全不碰。加 `NAV_ITEMS` 条目、改 `/console/agent`
    路由、把「Agent」这个领域词全站改掉——三者都不在本轮，出现任意一项即退回。

### 规模判断（右尺寸复核）

不臃肿，也不欠定义。27 个新文件里 10 个是组件、7 个是测试、2 个是字典、1 个是脚本、5 个是资产，没有一个是
「以后可能要用」；20 个既有文件的改动全部是**改值**或**改钉**，没有一处架构调整。真要挑，唯一偏重的是
8 个 section 拆成 8 个文件（每个 60–170 行）——但这是 `CLAUDE.md`「单文件 ≤1000 行、单方法 ≤60 行」的另一面：
拆得细换来的是每个文件只讲一件事，评审与回滚都更容易。保留。

### 遗留（不计入本轮，见 §14）

D-1（控制台没有「回首页」入口）、D-2（截图里还没有「RSI进化」字样）、D-3（无 1200×630 专用 OG 卡）、
D-4（无 `sitemap.xml` / `robots.txt`）四项延后判断经复核仍然成立：每一项要么需要动本轮明确不动的文件，
要么需要在「公开可索引」这个口径上再拍一次板，硬塞进来只会把一次干净的改名拖成两轮。

---

> 评审人：设计评审节点（senior reviewer）。评审依据：`docs/plans/rsi-evolution-landing/spec.md` v1、
> `src/**` 现码、`tests/**` 现测试、`README.md`、`design/README.md`、`CLAUDE.md`，以及本机一次
> `npm test` 全量实跑。本轮只改本文件，未改任何源码，未执行 `git commit`。
