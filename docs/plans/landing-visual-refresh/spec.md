# 首页主视觉重做与品牌回首页（landing-visual-refresh）

> 本文件是本次需求（"首页图片太丑 + 点 LOGO 回不到落地页 + 其余该完善的地方"）的唯一设计文档。
> **文档版本：v3**（设计评审 v2 + 实现落地）· 状态：**已实现**（W1–W6 全部落地；
> 实现过程中偏离本文档的四处做法记在文末 `## 实施过程发现的方案缺陷`，可复跑的数值证据在
> `verify/walkthrough.md`）。
>
> v2 = v1 + `## 评审记录` 的 23 条意见（P0 0 条 / P1 9 条 / P2 10 条 / P3 4 条）。9 条 P1 已**就地修好**，
> 10 条 P2 与 3 条 P3 同样已改；每处修订都带 `〔R-n〕` 标记，实现节点只需核对带标记的差异。
> 评审结论见文末 `## 评审结论`。
>
> **对历史草稿的取代声明**：`docs/plans/` 下另有五份未实现的同名需求草稿，均未落地为代码、
> 未进版本库（`git status` 中为未跟踪目录）：`landing-art-and-home-navigation`、
> `landing-art-home-link`、`landing-artwork-home-link`、`landing-visual-navigation`、
> `rsi-landing-editorial-art`。**以本文件为准**；实现节点不需要读它们，也不需要在它们之上叠加改动。
> 它们可以在本轮的提交里一并删除（纯文档，删除不改变任何行为），但不是验收条件。

---

## 评审记录（Review Notes）

> 本节由评审节点插入（v1 → v2）。评审**只读**了源码与测试、**只改**了本文档：
> 每一条意见都能落到一行代码、一条断言或一次实测上，没有"感觉不对"型的意见。

### 评审方法与可复现依据

全部在本机（Windows / cmd.exe）跑过：

| 依据 | 命令 / 材料 | 结果 |
| --- | --- | --- |
| 基线成立 | `python design/build-landing-assets.py --check-only` | `ok` × 7，退出 0 |
| 既有闸门 | 逐条对照 `tests/unit/landing/{assets,copy,structure,route,readme}.test.ts`、`tests/unit/brand-wire.test.ts`、`tests/ui/{i18n-shell,header-actions,i18n-coverage}.test.ts(x)` | 附录 B 的耦合清单基本准确；补了 2 处漏项（README §19.1 的键数、`CREDITS.md`），修正 1 处会失效的口径（`@2x` 不再等于母版尺寸） |
| 现状证据 | `src/app/{page,layout}.tsx`、`src/components/landing/*`、`src/components/console/{Topbar,Sidebar,AuthGuard,nav}`、`src/i18n/{locale,server,types}.ts` | §2 的 9 行证据 8 行准确，1 行（守卫范围）写宽了 → R-7 |
| 像素测量 | 对 `public/landing/hero-rsi.png` / `rsi-loop.png`（现有母版的投影物）做亮度直方图 | 非底色像素 **5.14% / 3.12%**（与 §1 一致）；非底色像素亮度 **p99.5 = 171.5**；最亮**中性**像素仅 **0x17 / 0x4a** |
| 母版实测 | `PIL` 读 `design/ai/*` | `landing-hero.png` 2400×1500、`landing-loop.png` 1200×800、`unsplash-closing-band.jpg` **2400×900** |
| i18n 现状 | 数 `src/i18n/messages/en/landing.ts` | **80** 键（与 §11 的 80 → 83 一致） |

`p99.5 = 171.5` 是本轮最有用的一次测量：171.5 正是品牌绿 `#3ecf8e` 的相对亮度，
它让 R-1（新流水线会静默压暗唯一的强调色）从"担心"变成"确定性缺陷"。

### 严重度汇总

| 严重度 | 条数 | 结论 |
| --- | --- | --- |
| **P0** 阻断实现 | **0** | 需求不需要新依赖、新表、新路由、新环境变量，也没有与既有契约正面冲突的设计选择 |
| **P1** 不修就是错的设计 | **9** | 全部在 v2 的正文里修好；其中 5 条改的是数值/签名/调用顺序，4 条改的是证据与验收判据 |
| **P2** 会带来返工或文档漂移 | **10** | 全部就地修好 |
| **P3** 写法与预算 | **4** | 3 条修好，1 条记录决定并说明为何不改 |

### 意见清单

| 编号 | 严重度 | 位置 | 问题（一句话） | v2 处理 |
| --- | --- | --- | --- | --- |
| R-1 | P1 | §4.5-2、§10 | `compress_ink` 按**全图**亮度 99.5 分位等比压缩，会把品牌绿一起压暗；"对已合规母版是恒等变换"被实测证伪 | 改为**只作用于中性像素**，且以母版自身底色为参考；`repaint()` 的深色中性分支补上限 |
| R-2 | P1 | §4.5-1、§9.2 | `flatten_field(image, plate, …)` 的 `plate` 参数指向**输出板**：浅色资产会把深色母版整幅刷成 `#ffffff` | 去掉 `plate`，改成 `background=PLATES['dark']['bg']`；并钉死唯一的调用顺序 |
| R-3 | P1 | §4.5-3、§10 | `CROP_BOX=(0,350,2560,1250)` 是绝对像素框，而 §4.3 明确允许母版尺寸浮动 | 改比例框 `(0.0, 0.219, 1.0, 0.781)`，并加"母版过小则报错"的前置断言 |
| R-4 | P1 | §4.5-3 | 裁出 2560×900 再缩到 2400×900，是**各向异性**缩放，横向压扁 6.25%（今天不存在这个问题：现有母版恰好 2400×900） | 裁成 2400×900 的窗口（横向居中取 2400 宽），缩放变恒等 |
| R-5 | P1 | §4.5-3、§5.6、AC-12 | 收尾带换成石墨板后，在**不许改**的 `bg-bg opacity-70` 遮罩下会塌成一条近空黑带——正是用户抱怨的那种"丑" | 增加可测的墨量下限（合成后 p99 ≥ 60、p95 ≥ 38）与"退回旧照片"的降级路径 |
| R-6 | P1 | §9.1 | Next 15 的 `cookies()` / `headers()` 是**异步**的；`isSecureRequest` 收的是 `Request`，Server Action 里拿不到；`redirect()` 抛异常因而不能在 `try` 里 | 伪代码按异步重写，协议判定写成"读 `x-forwarded-proto`"，并明确 `redirect` 的位置 |
| R-7 | P1 | §1、§6、§14、AC-6 | "游客点 Logo 会被 `guardNavigation` 拦下"对三处入口并不都成立：`AuthGuard` 只把 `guardNavigation` 挂在**包住 `Sidebar` 的两个 div** 上，`Topbar` 在包装之外 | 修正证据与风险表；AC-6 的走查位置指定为 `/console/docs` 的**侧栏字标** |
| R-8 | P1 | AC-4 | "首次载入只请求一个 hero 候选"与 `ThemedImage` 的实际行为矛盾——它渲染**两个** `<img>`（暗/浅各一），组件自己的注释就写明两张都会下载 | AC-4 重写为"每板恰好一个候选（共 2 个请求）"+ 具体 KB 上限 |
| R-9 | P1 | §4.5、AC-1、AC-2 | "连续两次 `--check-only` 摘要一致"测不到确定性（该模式**什么都不写**）；"现有 7 个产物重建后字节不变"又与"换母版"自相矛盾 | AC-1 拆成"旧母版 → 字节不变（真正的恒等性证明）"与"新母版 → 契约全过"两步 |
| R-10 | P2 | §3、§7 | §3 写"任何面向用户的字符串必须走字典（`alt` 也算）"，§7 又把 OG 卡的 `alt: 'AragonRouter'` 写成字面量 | §3 增加一条明确的 metadata 例外并给出理由 |
| R-11 | P2 | §5.1 | 用原生 `<a href="/">` 的理由（"`next/link` 在同路由上不回页首"）未经验证，且与 §6 三处一律用 `Link` 的做法不一致，还多付一次整页重载 | 统一用 `Link`（`scroll` 默认行为即回页首），把"滚动后点品牌回页首"变成走查项 |
| R-12 | P2 | §5.4 | `lg:sticky` 缺少 `lg:self-start`：grid item 默认 `stretch` 会被拉满整行高，sticky 没有可滚动空间，等于没写 | 补 `lg:self-start` |
| R-13 | P2 | §10 | `INK_CEILING = 0x68` 借用的是**浅色板下限**；深色板中性上限是 `0x12 + 0x60 = 0x72`，两个常量被混为一谈 | 派生为 `PLATES['dark']['bg'][0] + NEUTRAL_LUMINANCE_ABOVE_BG - 2 = 0x70` |
| R-14 | P2 | AC-15 | README 更新面只写了 §19.2/19.3/19.4，而"80 个 key"的数字在 **§19.1**，会静默漂移到 83 | AC-15 的更新面加上 §19.1 |
| R-15 | P2 | §4.6、§8 | 新母版 2560×1600，而 `hero-rsi@2x.png` 仍是 2400×1500——README §19.3 与 `CREDITS.md` 里"@2x 就是母版本地重编码、不放大也不缩小"的说法失效 | 两处措辞改为"母版的 0.94 倍下采样"，并写进 AC-15 |
| R-16 | P2 | §8 | 计划里改 `landing-content.ts` 是为了拿卡片下标，但 `CAPABILITIES.map((c, i) => …)` 本来就有下标 | 从文件计划删除该文件，少一个无谓改动面 |
| R-17 | P2 | AC-2 | 幂等判定不可执行（见 R-9） | 与 R-9 一并改写：两次 `build` 字节一致 + 一次 `--check-only` 退出 0 |
| R-18 | P2 | §4.6 | "预期落在 420–560 KB"没算 OG 卡（≤180 KB 且是实拍合成图，压不动） | 改为"≈ 600–660 KB"，与"< 1 MB"的总约束一起写 |
| R-19 | P2 | §4.5-4 | 把 96×96 品牌标贴在 `(72,72)` 没有前置断言；若该点落在图形上，会在画面上打出一块 `#121212` 方洞 | 加"贴图区四角与中心必须是纯底板色"的断言，否则按顺序右移/下移并记录 |
| R-20 | P3 | §4.3、附录 B | `toBeGreaterThan` → `toBeGreaterThanOrEqual` 的降级预案多余：母版 2560（或退回档 2400）恒 > 1600 | 删掉该预案，改为"母版必须严格大于发布尺寸" |
| R-21 | P3 | §5.6 | 语言按钮用 `aria-pressed` 是否该换 `aria-current` | **记录决定，不改**：两个按钮是互斥 toggle button，`aria-pressed` 正是该模式；`aria-current` 表达的是"当前页/当前项"，用在这里反而错 |
| R-22 | P3 | §9.1 | "不 import 控制台模块"只写了结论，没写理由 | 补理由：`nav.ts` 会把 `lucide-react` 的图标一起拖进 server graph |
| R-23 | P3 | §8、附录 B | CREDITS 只把 Unsplash 标"已退役"不够——整段许可与致谢都在描述一个不再发布的文件 | 改成整段重写：移到"已退役素材"小节，保留出处与许可，注明不再产线使用 |

### P1 逐条依据（为什么这不是"可以商量"）

**R-1 流水线会静默压暗唯一的品牌强调色。**
§4.5-2 的公式 `out = bg + (px - bg) * (ceiling - bg) / (p995 - bg)` 对**每一个非底色像素**用同一个比例。
而这套构图的设计前提就是"翡翠绿是全图最亮的东西"——实测非底色像素亮度 p99.5 = **171.5**，
正好等于 `#3ecf8e` 的亮度；`ceiling = 0x68 = 104` 时比例 `(104-18)/(171.5-18) = 0.560`，
于是满强度绿带落到亮度 104，画面里再没有一处真正的亮部。
`assert_palette` **抓不到**这件事：压暗后的绿仍在 `#121212 → #3ecf8e` 色线上，容差 12 轻松通过。
反过来，这一层真正要救的是"接近白的中性高光"，而实测最亮**中性**像素只有 `0x17` / `0x4a`，
离深板中性上限 `0x72` 还有很大余量——**把范围收窄到中性像素，它对新旧母版都恰好是恒等变换**，
同时仍然能把一张带过曝高光的生成图救回来。这条不改，AC-16 的"字节不变"永远不可能成立。

**R-2 `flatten_field` 的 `plate` 参数指错了方向。**
§4.5-1 写"把……像素写成该板底色 `#121212` / `#ffffff`"，而 §9.2 的签名是 `flatten_field(image, plate, …)`。
`render()` 是**每个输出各自跑一遍**的，浅色输出（`hero-rsi-on-light*`）会把 `plate='light'` 传进去，
于是整幅深色母版被刷成纯白，之后 `crop_to_art` 拿 `getpixel((0,0))` 当底色、`art_bounding_box` 找不到任何非底色像素，
直接抛"illustration is entirely background"。函数必须在**母版域**里工作、只认母版自己的底色。

**R-3 / R-4 裁切框。**
§4.3 自己允许"工具只给固定档 → 取最大的 ≥1536 宽的同比例档"，但 §4.5-3 把框写死成 `(0,350,2560,1250)`。
更硬的一条：`2560×900 → 2400×900` 是横向压扁 6.25%（`LANCZOS` 的目标尺寸与源尺寸不同比例），
而今天**不存在**这个问题——现有母版 `unsplash-closing-band.jpg` 恰好就是 2400×900。
也就是说这不是"沿用现状"，是"新引入的形变"，而形变在石墨板这种有直线边的地方最容易被人眼看到。

**R-5 收尾带会变成一条空黑带。**
遮罩是 `bg-bg opacity-70`，被 `structure.test.ts` 的 AC-122 钉死（本文 §附录 B 也把它列进"不要动"）。
合成公式 `0.7 × 18 + 0.3 × 像素`：今天那张照片峰值 241 → **≈85**，所以"有氛围"；
一片 `#222222` 板面 → **≈23**，满强度翡翠绿 → **≈64**，板面倒角高光（`#727272`）→ **≈47**。
石墨板构图里板面占绝大多数，遮罩一压，肉眼看到的就是"一条深灰到发黑的横带"——
用户抱怨的正是这个。所以这一条不能只靠"图更好看了"来兜底，必须有可测下限，
并且预先允许"退回旧照片"（与 §4.4 同一种降级思路）。

**R-6 Server Action 的伪代码按 Next 14 的习惯写。**
`src/i18n/server.ts` 里是 `const cookieStore = await cookies(); const headerStore = await headers();`，
项目依赖 `next ^15.5.4`。§9.1 的 `cookies().set(...)` 在本项目里拿到的是 Promise，`.set` 是 `undefined`。
同一段还写了"沿用 `isSecureRequest` 的口径"，但那个函数签名是 `(request: Request)`，Server Action 里没有 `Request`，
只能读 `headers()`；写清楚这一点，实现节点才不会去 `import '@/lib/auth'` 然后把整块鉴权拖进 server graph。

**R-7 守卫的拦截范围写宽了。**
`AuthGuard.tsx` 里 `guardNavigation` 只挂在两处 `<div onClick={guardNavigation}>`：桌面 rail 与移动抽屉，
两处都只包 `<Sidebar />`。`<Topbar>` 在它们之外渲染，所以顶栏那个标识即便变成指向 `/` 的链接也**不会**被拦。
影响面：§2 的证据行、§6 的"三条要点"第 1 条、§14 的风险行、AC-6 的走查位置都要按"只有侧栏被拦"来写，
否则实现节点会去为一条不存在的问题加测试，而 AC-6 又可能挑到唯一不需要放行的那处去走查。

**R-8 首屏的请求数。**
`ThemedImage` 同时渲染两个 `<img>`（`data-plate="dark"` / `"light"`），组件注释里已经写明：
`display: none` 不阻止下载，两板都会走。所以"只请求一个候选"不成立，`sizes="(min-width:1024px) 560px, 100vw"`
在 DPR 2 下每板命中 1600w 档 → 首屏 hero **2 个请求 / ≤ 400 KB**。把判据改成这个可测的事实，AC-4 才有意义。

**R-9 幂等与"字节不变"两句话都不可执行。**
`--check-only` 只读不写，连跑两次结果必然一致，这条断言测的是测试自身。
而"现有 7 个产物重建后字节不变"与 §4.5-3（换 closing-band 母版）在字面上冲突。
真正有价值、且能一次证明 R-1 修对了的判据是：**用旧母版跑新脚本，六张插画逐字节等于仓库里的现有产物**。

### 需求覆盖度（Feasibility / Completeness / Consistency / Right-sizing）

| 维度 | 结论 |
| --- | --- |
| **可行性** | 全部落在现有栈内：Next 15 Server Action、原生 `<form>`、Pillow、codex CLI 内置生图。零新依赖、零新表、零新路由。修正 R-6 后没有 API 层的不确定项 |
| **完整性** | 补上了 v1 缺的三处边界：母版尺寸浮动（R-3）、贴标落点可能与图形重叠（R-19）、新收尾带在既有遮罩下失去墨量及对应的降级路径（R-5）。错误路径方面，§9.1 的"非法 locale / next 不写 cookie 回 `/`"已经覆盖，v2 补上"`redirect()` 不能被 `try` 吞掉" |
| **一致性** | 与 `CLAUDE.md` 的 Clean Code 阈值无冲突（新增函数均 < 60 行、单文件远小于 1000 行、无新依赖）。与既有隐式约定有两处冲突已修：品牌链接写法统一（R-11）、代码里不得有汉字（新增文件均在 `src/i18n/`，属于字典外的代码文件，人工写作时保持英文注释） |
| **规模合适** | v1 略偏大：`landing-content.ts` 的改动没有必要（R-16），`compress_ink` 一层是"新造一次全局遍历"去解决 `repaint()` 里本来就该有的一行上限（R-1 的修法把两者合并）。核减后仍是 6 个可独立验收的包，工作量与原计划相当 |
| **风险** | 最大的两条（生图质量、收尾带墨量）都有明确降级路径，且降级后需求仍然成立：素材不达标照样发"页面结构 + 品牌回首页 + 元数据"三部分 |

---

## 1. 概述

AragonRouter 的站点根路由早已不是重定向：`GET /` 由 `src/app/page.tsx` 服务端渲染，
`src/components/landing/` 下八个 section 组成一页真正的落地页（README §19）。问题不在结构，
而在**画面**与**入口**。

画面问题是可量化的：现在首屏的 `public/landing/hero-rsi.png` 是一张画在 `#121212` 上的**细线稿**
（一条请求分叉进入多个上游），**非底色像素只占全画面的 5.14%**；`rsi-loop.png` 更低，**3.12%**
（四个空心方框加细连接线）。画面 95% 是空的，缩到 390px 手机宽度后那 5% 也就跟着消失了。
为了让这些线在白底上也看得见，
构建脚本还得对浅色板做一次 ink gain 重投影（`design/build-landing-assets.py` 的
`LIGHT_INK_GAMMA = 0.45`）——**需要补偿到这一步，说明这套素材本身就没有承担首屏的重量**。
本轮把两件线稿换成"实心构图 + 单一翡翠绿强调"的编辑插画（见 §4），并用页面层的
边框、投影与光晕把它们框成"产品级"的实物感，而不是继续给细线加粗。

入口问题是确定的，且能逐行指认：控制台桌面端的左上角是侧栏字标
（`src/components/console/Sidebar.tsx:60` 的 `<Link href="/console">`），移动端的左上角是顶栏标识
（`src/components/console/Topbar.tsx:109`，那里只是一个 `<span>`，**根本不是链接**）。
也就是说"点左上角 LOGO 回到落地页"这条常识，在任何一种视口下都不成立：桌面端去的是控制台概览，
移动端什么都不会发生。而且桌面端即便把 `href` 改对，**游客**点它仍会被
`src/components/console/AuthGuard.tsx` 的 `guardNavigation` 拦下并弹出登录框——
`shouldGuardConsoleNavigation('/')` 目前返回 `true`（`src/components/console/nav.ts:355`），
因为 `/` 不是 `NAV_ITEMS` 里的公开控制台页。**只改 JSX 不动这段判断，等于把"回首页"做成"弹登录框"。**
〔R-7〕拦截范围要说准：`guardNavigation` 只挂在**包住 `<Sidebar />` 的两个 div** 上（桌面 rail 与移动抽屉），
`<Topbar>` 在那两个包装之外，所以顶栏标识改成链接后**不会**被拦。需要放行的只有侧栏字标那一条路径。

第三部分是本轮顺带补齐的、此前没考虑的几处：落地页页头在窄屏没有任何区内跳转（三个锚点
`hidden md:flex`），双语产品却没有语言切换入口，分享卡片只有一个 512×512 方形 logo
（`src/app/page.tsx` 的 `openGraph.images`），以及首屏与验收都缺一份可复跑的浏览器记录。

---

## 2. 现状：可指认的证据

| 现象 | 位置 | 说明 |
| --- | --- | --- |
| 首屏是细线稿 | `public/landing/hero-rsi.png`（1600×1000，30.8 KB） | 非底色像素占 5.14%（回路图 3.12%）；同尺寸实心插画一般 60–120 KB。31 KB 就是"几乎全空"的字节证据 |
| 浅色板需要 ink gain 才可读 | `design/build-landing-assets.py:111`（`LIGHT_INK_GAMMA = 0.45`） | 35% 强度的转发线在白底上只有 ~1.3:1，靠 gamma 抬到 ~3:1 |
| 桌面端 LOGO 去控制台 | `Sidebar.tsx:60` | `<Link href="/console">` |
| 移动端 LOGO 不是链接 | `Topbar.tsx:109-111` | `<span className="flex shrink-0 items-center"><BrandMark size={20} /></span>` |
| 游客点 `/` 被拦（**仅侧栏**） | `nav.ts:355` `shouldGuardConsoleNavigation` | `isPublicConsolePath('/') === false` ⇒ 返回 `true`；`guardNavigation` 只包 `<Sidebar />`，顶栏在包装外（〔R-7〕） |
| 三处品牌的可访问名称不一致 | `LandingHeader.tsx:29`（`aria-label="AragonRouter"` 字面量）、`Topbar.tsx`（无链接）、`Sidebar.tsx`（无链接，靠 `BrandMark` 的 `sr-only`） | 一处硬编码英文、两处没有目的地语义 |
| 窄屏无区内导航 | `LandingHeader.tsx:33` | `hidden md:flex`，`<md` 时三个锚点完全消失 |
| 双语产品无语言切换 | `LocaleToggle` 只出现在控制台顶栏 | 落地页没有入口，访客只能靠 `Accept-Language` |
| 分享卡片是方形 logo | `src/app/page.tsx:56` | `images: [{ url: '/brand-mark.png', width: 512, height: 512 }]`，1:1 会被裁成 1.91:1 |

---

## 3. 设计目标与硬约束（不变量）

目标，按优先级：

1. **首屏要立得住**：320px 宽也能看出"一条请求分成三路"的关系；深/浅两主题都不塌。
2. **左上角必须回首页**：三种视口 × 三种身份（游客 / member / admin）都直达 `/`，且不被守卫拦。
3. **不破坏既有契约**：`tests/unit/landing/*`、`tests/unit/brand-*.test.ts` 的语义不变（只改必要的断言值）。
4. **零新增依赖、零数据库变更、零新增业务路由、零客户端孤岛增加**。

硬约束（逐条都会在 §12 里被检查）：

- **不加依赖**：`package.json` 的 `dependencies` 一字不改；不引入 `next/image`（会把 `sharp` 拖进生产运行时）。
- **不加 `@keyframes`**：`src/app/globals.css` 不含 `@keyframes` 已被 `structure.test.ts` 钉死；本轮不新增动画，
  只允许 `transition-colors`（`duration-150 ease-console`）与既有的那一次 `animate-fade-in`（只许出现在 `LandingHero.tsx`）。
- **令牌写法**：C10 令牌不得带透明度修饰（`bg-bg/70` 会编译成非法颜色）；`opacity-*` 只能用 Tailwind 默认刻度。
  这条被 `structure.test.ts` AC-122 扫描全部 landing 文件，新写的每一行都要守。
- **宽度**：landing 目录内不得出现 `w-[NNNpx]` / `min-w-[NNNpx]` 且 NNN > 320（`max-w-[...]` 允许）。
- **图标**：只能从 `src/components/console/nav.ts` 已 import 的 18 个 `lucide-react` 名字里取，
  每个渲染点必须带 `size={…}`、`strokeWidth={1.75}`、`aria-hidden="true"`。
- **文案**：`src/**` 里不得出现汉字；任何面向用户的字符串必须走字典（`aria-label`、`alt`、`title` 也算）。
  〔R-10〕唯一例外是 **`metadata` 里的 `alt`**（`openGraph.images[].alt`）：它是一个抓取器读的字符串，
  不参与页面渲染，且内容就是产品名本身（中英同形），进字典只会得到一条"中文值等于英文值"的死键——
  而 `tests/ui/i18n-dictionary.test.ts` 恰好禁止这种行。例外只此一处，其余 `alt` 照旧走字典。
- **图片契约**：六张插画保持"精确尺寸 + 8bit 真彩非交错 PNG + 四角/四边中点为该板底色 + 每个像素在
  底板→品牌色色线上（容差 12）或有界中性色内"，即 `tests/unit/landing/assets.test.ts` 的那套数值规则**保持不变**。
- **一页一个 `h1`**、每个非首屏 section 自带 `<h2 id="<id>-title">` 与 `aria-labelledby`、`#proof` 的 `<dl>`
  保持 `dt` 在 `dd` 之前并以 `flex flex-col-reverse` 做视觉倒序。
- **零数据访问**：landing 目录内不出现 `fetch(`、不 import `@/lib/**`、不探测 `/api/auth/session`；
  代码里 `/api/` 字面量恰好一个（快速开始里的 `your-router.example/api/v1/messages`）。

---

## 4. 视觉方向 v2：石墨与翡翠（Graphite & Jade）

### 4.1 一句话方向

> **近黑石墨底 + 单一翡翠绿通道 + 实心构图 + 大留白**。
> 图形语言从"细线示意图"改为"层叠的实体切片"：石墨色的板/槽/阶梯是体量，翡翠绿的通道是信息。

为什么是这套：品牌绿 `#3ecf8e` 与 `#121212` 已经是 C10 的全部强调色（`src/app/globals.css`），
`package.json` 自述是 "Supabase-style API relay"；Supabase 的落地页正是"近黑底 + 绿强调 + 产品实物/截图"。
在这个配色里，唯一能撑起首屏而不越界的做法就是**用体量（灰阶石墨）承载构图，用单色绿承载语义**。
这也正好落在既有的调色板契约内（深板中性色允许到 `#727272`），所以**不需要动资产契约**。

### 4.2 三件素材的构图契约

| 资产 | 画面必须表达 | 构图硬要求 |
| --- | --- | --- |
| `hero-rsi*.png`（首屏） | 一条翡翠绿通道从画面左侧进入石墨板，在**中右**的机加工接合点分成三路向右，其中一路折回板面 | 主体横向填充约 78%；四边各留 ≥10% 纯底色；接合点落在画面 55–65% 宽度处（右栏在桌面是右半屏，视线从左来） |
| `rsi-loop*.png`（回路） | 四块带圆角的石墨导槽呈环形排布，一条连续的翡翠绿带穿过四段并回到起点；**"反思"那一块略微抬起**并带一圈绿光 | 主体占画幅约 75%；圆周居中；四段导槽的间距一致（读起来像"四步"） |
| `closing-band.jpg`（收尾带） | **不再单独生成**：从首屏母版的深色板中心裁 2400×900 的一条 | 裁切框 `(0, 350, 2560, 1250)`，取自投影后的深色板，避免二次 JPEG 压缩 |

三张图都禁止：任何文字 / 字母 / 数字 / 箭头 / 图标 / UI / 边框 / 水印 / 网格 / 彩色渐变光（prompt 里逐条写死，见附录 A）。
这条不是为了洁癖：`tests/unit/landing/assets.test.ts` 的调色板规则会把彩色字形判死（字形必然引入色线外的像素），
而"同色系描边"那半边只能靠人眼复核，所以**先要求不生文字**。

### 4.3 生成流程（可复现）

工具：codex CLI 内置 `image_gen`（无需 API Key，走 ChatGPT 账号鉴权）。仓库已有先例
（`design/ai/codex-fork.txt` 与 `design/ai/codex-fork.png` 成对入库），本轮沿用同一形式：
**提示词 `.txt` 与母版 `.png` 同前缀成对入库**。

```bash
# 1. 提示词写进 design/ai/landing-hero-v2.txt（正文见附录 A），并用同样的口吻要求工具
#    直接调用图片生成、不要用 SVG/代码代替、保存到指定路径。
# 2. 后台执行（生成约 1–2 分钟，必须用 background + job_wait，否则工具超时会杀进程）
codex exec --skip-git-repo-check -C "F:/TMP-PROJECTS/aragon-router" \
  -o design/ai/landing-hero-v2.last-message.md - < design/ai/landing-hero-v2.txt
# 3. 落到 design/ai/landing-hero-v2.png；原始件同时出现在
#    C:\Users\<user>\.codex\generated_images\<thread-uuid>\exec-<uuid>.png
# 4. 同一个流程生成 landing-loop-v2.png
```

尺寸：请求 **2560×1600（8:5，width/height 都是 16 的倍数）** 与 **1440×960（3:2）**。
若工具只给固定档，取它最大的 ≥1536 宽的同比例档，并在 `public/landing/CREDITS.md` 记录**实际像素**。
〔R-20〕无论落到哪一档，母版都**必须严格大于发布尺寸**（`hero-rsi.png` 是 1600×1000，最差的 2400×1500 档也成立），
所以 `tests/unit/landing/assets.test.ts` 的 `toBeGreaterThan(hero.width)` / `(hero.height)` **保持原样**，
不需要 v1 里那个 `toBeGreaterThanOrEqual` 的降级预案。母版尺寸一旦变化，§4.5 的裁切框按**比例**换算（见 R-3）。

### 4.4 选图与退回

每张图最多生成 3 次，选图按顺序看四件事（全部在**缩小到 390px 宽**后判断，不能只看大图）：

1. 关系可读：一眼能数出"三路"与"一路折回"；回路能数出四段。
2. 没有伪文字：放大到 400% 检查板面是否有似字笔画、刻度、标签。
3. 底色干净：四角与四边是均匀纯色（否则 §4.5 的 `flatten_field` 会有可见补丁）。
4. 绿只有一处亮度峰值：不允许两条互相竞争的绿带。

三次都不合格 ⇒ **不带新图发版**：保留现有母版，只发页面结构、品牌链接与元数据三部分，
在 `verify/walkthrough.md` 里写明"素材未通过，沿用 v1"，并把 §4.5 的脚本改造留下（对旧母版是幂等的）。
这是一条明确允许的降级路径，而不是"图不好看就凑合用"。

### 4.5 流水线改造（`design/build-landing-assets.py`）

五处改动，全部确定性、离线、无网络（**第 0 项是总约束，1–4 是具体改造**）。〔R-1/R-2〕先钉死调用顺序：
v1 的两个新函数都没说清自己在哪个域里工作，而"哪个域"直接决定结果对不对。

| 步骤 | 输入域 | 说明 |
| --- | --- | --- |
| 1 `flatten_field` | **母版域**（深色，底色 `#121212`） | 只在打开母版后立刻跑一次 |
| 2 `crop_to_art` | 同上 | 它用 `getpixel((0,0))` 当补边色，所以必须在 1 之后（1 把角落压成纯底色） |
| 3 `resize(LANCZOS)` | 同上 | 先缩再压墨，避免缩小过程重新引入越界高光 |
| 4 `compress_ink` | 同上 | 只压**中性**像素，色线（含品牌绿）原样保留 |
| 5 `project_onto_palette` | 母版域 → 目标板 | 既有函数，不动 |

`closing-band.jpg` 与 `open-graph.jpg` 是 `plate=None` 的照片/合成档，走 1 → 2′（自定义裁切）→ 3，
不跑 4 与 5。

1. **`flatten_field(image, background=PLATES['dark']['bg'], tolerance=FIELD_TOLERANCE)`（新增）**
   〔R-2〕**没有 `plate` 参数**。v1 写成 `flatten_field(image, plate, …)` 会误导实现：`render()` 是每个输出
   各自跑一遍的，浅色输出会传 `plate='light'`，于是深色母版被整幅刷成 `#ffffff`，
   紧接着 `art_bounding_box()` 找不到任何非底色像素，直接抛"illustration is entirely background"。
   行为：把与 `image.getpixel((0,0))` 的亮度差 ≤ `tolerance` 的像素写成**母版自己的**底色 `#121212`。
   理由：`assert_background_points` 要求四角与四边中点**恰好**等于底色，而生成图常带暗角；
   该函数把"底色是否够平"从"运气"变成"保证"，同时让 `art_bounding_box()` 的探测更稳。
   对已合规母版是恒等变换（见 AC-16 的可执行证明）。

2. **`compress_ink(image, ceiling=INK_CEILING)`（新增，只压中性像素）**
   〔R-1〕v1 的版本对**每个非底色像素**用同一个比例等比缩放，这会静默废掉整套配色的立意。
   实测：现有两张插画的非底色像素亮度 **p99.5 = 171.5**——正好等于品牌绿 `#3ecf8e` 的相对亮度，
   而 `ceiling = 0x68 = 104`，比例 `(104-18)/(171.5-18) = 0.560`，满强度绿带被压到亮度 104。
   `assert_palette` **抓不到**：压暗后的绿仍在色线上，容差 12 轻松通过。所以 v1 那句
   "对已合规的母版是恒等变换"是**错的**（AC-16 会当场证伪）。
   而它真正要救的东西是"接近白的中性高光"——实测最亮**中性**像素只有 `0x17` / `0x4a`。
   因此 v2 的规则：**只对 `max(px) - min(px) <= NEUTRAL_SPREAD` 的像素生效**，
   取这些像素的亮度 99.5 分位 `p995`；`p995 > ceiling` 时按
   `out = bg + (px - bg) * (ceiling - bg) / (p995 - bg)` 压低（`bg` 恒为 `PLATES['dark']['bg']`），
   否则**原样返回**。中性收窄之后，它对已合规母版是真正的恒等变换，对带过曝高光的生成图仍然有效。
   〔R-13〕同时给 `repaint()` 的**深色板中性分支**补上同一个上限（`min(INK_CEILING, level)`）：
   那里现在是 `min(0xFF, 0x12 + contrast)`，一个近白高光会被映射成纯白，是 `assert_palette` 判死的直接来源。
   两处用同一个常量，避免以后又漂开。

3. **收尾带改为裁切**：`ASSETS` 里 `closing-band.jpg` 的母版从 `unsplash-closing-band.jpg`
   改为 `landing-hero-v2.png`。〔R-3/R-4〕裁切框按**比例**给，且裁出来的窗口就是发布尺寸，
   **不做任何缩放**：

   ```
   CROP_BOX_FRACTIONS = (0.0, 0.219, 1.0, 0.781)   # 先把母版高度归一到 1600 时的 350..1250
   BAND_SIZE          = (2400, 900)
   band_box(master) -> (中心横向取 2400 宽, 纵向按比例取 900 高)
   ```

   - R-3：v1 的 `CROP_BOX = (0, 350, 2560, 1250)` 是绝对像素，而 §4.3 明确允许母版尺寸浮动；
     比例式换算后，2400×1500 档也照样能裁（只是取到的画面窄一点，CREDITS 记录实际框）。
     另加前置断言：母版短边 < 900 时抛 `AssetError`，不要静默产出半张图。
   - R-4：2560×900 → 2400×900 是**各向异性**缩放，横向压扁 6.25%。今天不存在这个问题
     （现有母版 `unsplash-closing-band.jpg` 恰好 2400×900），所以这是新引入的形变，
     而在石墨板这种以直线边为主的画面上形变最扎眼。改为"横向居中取 2400 宽"后，缩放是恒等变换。

   流程：`flatten_field` → 按框裁（→ 2400×900）→（无需 resize）→ JPEG q82。`plate=None`（照片/合成档，
   不跑调色板断言）。`design/ai/unsplash-closing-band.jpg` 不删除，CREDITS 按 R-23 整段改写。

   〔R-5〕**这一条不是"换个更好看的图"，必须带墨量下限。** 收尾 section 的遮罩是 `bg-bg opacity-70`，
   被 `structure.test.ts` 的 AC-122 钉死（附录 B 也把它列进"不要动"）。合成后亮度 = `0.7×18 + 0.3×像素`：
   今天那张照片峰值 241 → **≈85**；一片 `#222222` 板面 → **≈23**；满强度翡翠绿 → **≈64**；
   板面倒角高光 `#727272` → **≈47**。石墨板构图里板面占绝大多数，遮罩一压就是"一条深灰到发黑的横带"，
   正是用户抱怨的那种画面。所以发布的 `closing-band.jpg` 必须同时满足：

   - 合成后亮度 **p99 ≥ 60**（画面上确实存在一处真正的亮部；纯板面只有 ≈23）；
   - 合成后亮度 **p95 ≥ 38**（不是一条平带）。

   不达标就平移裁切窗口（最多试 4 个：居中、左移 1/6、右移 1/6、纵向偏上），每个窗口重测；
   4 个都不达标 ⇒ **本张素材退回 `unsplash-closing-band.jpg`**（与 §4.4 "不带新图发版"同一种降级），
   并在 `verify/walkthrough.md` 写明实测数值。这条允许降级的理由：收尾带的职责是氛围与对比度，
   不是"证明我们有插画"，用一条看不清的暗带换"一致性"是赔本买卖。

4. **新增 OG 卡 `build_og_card()`**：从 `landing-hero-v2.png` 取深色板 → 中心裁 2400×1260 →
   LANCZOS 到 1200×630 → 把 `public/brand/brand-mark-256.png` 缩到 96×96 贴在 `(72, 72)` →
   存 `public/landing/open-graph.jpg`（q82，RGB）。`--check-only` 同样校验它的尺寸与预算。
   理由见 §7：正方形 logo 被裁成 1.91:1 会丢掉半个字标。

   〔R-19〕贴标位置要有前置断言。`brand-mark-256.png` 的底板**恰好是 `#121212`**（实测角落 `(18,18,18)`），
   所以只要落点是纯底板色，贴上去是无缝的；但若落点压在图形上，就会在画面左上角打出一块 96×96 的
   `#121212` 方洞。规则：贴图区四角与中心五个点必须等于 `#121212`，否则按 `(72,72) → (72+96+24, 72) →
   (72, 72+96+24)` 顺序换位，仍不满足则把品牌标改成"整幅不贴"并在 CREDITS 记一句（OG 卡没有字标也成立，
   它仍然是产品截图式的构图；有两版可选时选不贴标的那版要留记录）。

### 4.6 发布清单与预算

| 文件 | 尺寸 | 预算 | 来源 |
| --- | --- | --- | --- |
| `public/landing/hero-rsi.png` | 1600×1000 | ≤ 200 KB | 新母版深板降采样 |
| `public/landing/hero-rsi@2x.png` | 2400×1500 | ≤ 380 KB | 新母版的 **0.94 倍下采样**（〔R-15〕2560→2400，不再等于母版尺寸） |
| `public/landing/hero-rsi-on-light.png` / `@2x` | 同上 | 同上 | 同一母版的浅色重投影 |
| `public/landing/rsi-loop.png` | 1200×800 | ≤ 160 KB | 回路母版深板 |
| `public/landing/rsi-loop-on-light.png` | 1200×800 | ≤ 160 KB | 浅色重投影 |
| `public/landing/closing-band.jpg` | 2400×900 | ≤ 240 KB | 首屏母版裁切 |
| `public/landing/open-graph.jpg` | 1200×630 | ≤ 180 KB | 首屏母版 + 品牌标合成 |

单文件预算是各自的上限，**真正绑定的是"`public/landing/` 总计 < 1 MB"**（`assets.test.ts` 已有这条断言，
本轮把 OG 卡计入）。当前实测总计 **459.8 KB**（七个位图之和）。〔R-18〕加上 OG 卡（≤180 KB，是合成图、
压不动）之后合理的预期是 **≈ 600–660 KB**，而不是 v1 写的 420–560 KB；新插画是实心构图，
单张比线稿更容易压，所以六张插画本身未必吃满预算——但**总是 8 个文件一起过 1 MB 这条线**，
实现时以 `--check-only` 的实测总数为准，不要按估算验收。

---

## 5. 页面结构与逐组件改法

统一标尺（不新增令牌，只用既有映射）：`max-w-console`(1200px)、`rounded-card`(8px)、
`border-border` / `border-border-strong`、`bg-surface` / `bg-surface-2`、`shadow-pop`（仅用于首屏与截图框）、
`ease-console` + `duration-150`、字号阶梯 `text-2xs/xs/sm/base/lg/xl/2xl` + Tailwind 默认 `3xl/4xl/5xl/6xl`。
**分区节奏**：所有 section 从 `py-20 lg:py-28` 统一改为 `py-24 lg:py-32`（首屏保持 `py-20 lg:py-28`，
它是第一屏，不该再往下推），section 之间仍只有 `border-t border-border` 这一条分隔。

### 5.1 页头（`LandingHeader.tsx`）

1. 品牌链接：保留 `next/link` 的 `<Link href="/" aria-label={t('shell.brand.home')}>`，**不要改成原生 `<a>`**。
   〔R-11〕v1 的理由（"同一个路由的 `next/link` 在已滚动的 `/` 上不会回到页首"）没有验证过，
   而它要付的代价是确定的：原生 `<a>` 对同站路由是一次**整页文档重载**（丢掉客户端缓存里的字体/样式协商、
   再走一次 HTML 协商），并且会和 §6 里三处一律用 `Link` 的做法分叉，
   以后谁读代码都要问"为什么只有这里特殊"。`Link` 的默认 `scroll` 行为就是导航后回到页首，
   "滚动后点品牌回页首"因此作为一条**走查项**（§12.3 专项三）来证明；
   如果走查真的证明它不回页首，再按那条证据改成 `<a>` 并在本文件补一行否决记录——先证明，再特例。
   同时保留 `flex min-w-0 items-center` 与 `<BrandMark size={28} withWordmark />`，
   追加 `rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand`，
   并去掉硬编码的 `aria-label="AragonRouter"`（改由 `shell.brand.home` 提供，见 §6）。
2. 锚点导航：把 `hidden md:flex` 改成 **`order-last flex w-full gap-6 overflow-x-auto pb-3 text-sm md:order-none md:w-auto md:pb-0`**，
   外层容器加 `flex-wrap`。效果：`<md` 时锚点成为页头第二行（可横向滚动），不再消失；
   `md+` 与今天逐像素一致。**仍然只有一个 `<nav aria-label={t('landing.nav.label')}>`**（两个同名 landmark 会被读成一整块）。
3. 吸顶高度补偿：`<md` 时页头变两行（≈96px），三个 section 的 `scroll-mt-24` 改为 **`scroll-mt-28 md:scroll-mt-24`**。
4. 语言切换**不放页头**（会与 CTA 争 320px 宽度），放页脚（§5.6）。

### 5.2 首屏（`LandingHero.tsx`）

保留：单个 `h1`（主标题 + `shell.product.tagline` 副行）、两个 44px CTA、`hero.note`、
`dot-grid`、顶部径向光晕（`bg-[radial-gradient(60%_120%_at_50%_0%,var(--brand-soft),transparent_70%)]`）、
`animate-fade-in`（全站唯一一次）、`ThemedImage`（`loading="eager"` + `fetchPriority="high"`）。

改：

1. 右栏从"一张图 + 底部白色渐隐"改为**画框**：
   ```jsx
   <figure className="relative">
     <div aria-hidden="true"
       className="absolute -inset-6 rounded-xl bg-[radial-gradient(50%_50%_at_50%_50%,var(--brand-soft),transparent_70%)]" />
     <ThemedImage … className="relative w-full rounded-card border border-border shadow-pop" />
   </figure>
   ```
   删除原来那条 `pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-bg`
   （它是为了掩盖线稿在底部"突然结束"；实心构图 + 画框后反倒会切掉图的边缘）。
2. 标题 `tracking-[-0.03em]` → `tracking-[-0.035em]`，`leading-[1.1]` 保留；副行 `text-muted` 保留。
3. 左栏底部追加一行**同一条 `hero.note`**（不动文案）；不再新增 chip，避免首屏堆视觉块。
4. 网格列宽从 `minmax(0,1fr)_minmax(0,560px)` 改为 **`minmax(0,1.05fr)_minmax(0,560px)`**
   （左文略宽一点，长标题不易在 1024–1280 之间折成三行）。

### 5.3 平台（`LandingPlatform.tsx`）

保留六张卡片（`CAPABILITIES` 的六个 id 与文案不动）。改法只在外观与节奏：

1. 每个 section 的 eyebrow 改成"短横线 + 全大写标签"：
   ```jsx
   <div className="flex items-center gap-3">
     <span aria-hidden="true" className="h-px w-6 bg-border-strong" />
     <p className="label-caps">{t('landing.platform.eyebrow')}</p>
   </div>
   ```
   （`rsi` / `proof` / `quickstart` 三个 section 同样处理。）
2. 卡片内部重排为"编号 + 图标 → 标题 → 正文"，编号取数组下标（`01`…`06`，`mono text-2xs text-muted`，
   `aria-hidden="true"`），图标右对齐；卡片 `p-5` → `p-6`，标题 `text-base` → `text-lg`。
   〔R-16〕下标直接来自 `CAPABILITIES.map((capability, index) => …)` 的第二个参数，
   所以**不需要改 `landing-content.ts`**（v1 的文件计划里有这一项，已删）：
   为一个现成的下标去动数据模块，只是多一个改动面。
3. hover 从"只变边框色"改为 `hover:border-border-strong hover:bg-surface-2`（无 alpha，遵守 AC-122）；
   仍**不加位移/缩放**（卡片在滚动中跳动是这类页面最常见的廉价感来源）。
4. `<h2>` 从 `text-2xl` 提到 **`text-3xl`**，与首屏 `4xl→6xl` 形成清晰的三级阶梯。

### 5.4 RSI（`LandingRsi.tsx`）

1. 四步从 `grid sm:grid-cols-2` 的四个方框改为**竖向导轨**：
   `<ol className="mt-10 space-y-6">`，每项 `border-l border-border pl-6`，项内顺序仍是
   "装饰编号 → 图标 → `h3` → 正文"；`reflect`（第三项）保留唯一的 `text-brand` 图标强调。
2. 右侧 `<figure>` 加 **`lg:sticky lg:top-24 lg:self-start`**（纯 CSS，无 JS）：桌面滚动时回路图跟随，
   做到"左文读四步、右图不离开视线"。图注与 `border-border rounded-card` 保留。
   〔R-12〕`lg:self-start` 不能漏：父容器是 grid，grid item 默认 `stretch`，会被拉满整行高，
   那样 `position: sticky` 在自身高度里没有可滚动空间，等于没写——这是"CSS 看起来对、效果完全不存在"
   的典型形态，验收时只能靠浏览器走查发现，所以在这里先写死。
3. 四条 `RSI_PROMISES` 与主 CTA 不动。

### 5.5 证据（`LandingProof.tsx`）

1. 四个数字：`rounded-card border border-border bg-surface p-6`，数值 `text-2xl` → **`text-3xl tabular`**。
   **`<dl>` 内的 `dt` 必须在 `dd` 之前，且容器保留 `flex flex-col-reverse`**（`structure.test.ts` 钉死）。
2. 截图改为 **CSS 画出的浏览器窗框**（不是把 UI 画进图片里，所以仍然诚实）：
   ```jsx
   <div className="overflow-hidden rounded-card border border-border bg-surface shadow-pop">
     <div aria-hidden="true" className="flex items-center gap-2 border-b border-border px-3 py-2">
       {/* 三个 8px 圆点 + 一串地址 */}
       <span className="h-2 w-2 rounded-full bg-border-strong" /> ×3
       <span className="mono ml-2 truncate text-2xs text-muted">your-router.example/console</span>
     </div>
     <img src="/screenshot-01.png" width={3055} height={1622} loading="lazy" decoding="async"
          alt={t('landing.proof.imageAlt')} className="block w-full" />
   </div>
   ```
   地址串是保留域 `your-router.example`（不触达任何第三方；不含 `/api/` 字面量），
   圆点纯装饰（`aria-hidden`）。
3. 图注与"每个数字都能在仓库里数出来"的注释保留。

### 5.6 收尾与页脚（`LandingClosing.tsx` / `LandingFooter.tsx`）

收尾 section **一行不动**：`bg-bg opacity-70` 遮罩、`linear-gradient(180deg,var(--bg)…)` 边缘渐隐、
`leading-[26px] text-text` 这三条被测试钉死，且新的暗调裁切带需要的正是同一套遮罩。
只换图（§4.5）与 alt 文案。

页脚新增一条"语言切换"，放在既有的 `builtWith` 细条里（营销页的惯例位置，且 320px 不会与 CTA 争宽）：

```jsx
<div className="border-t border-border">
  <div className="mx-auto flex w-full max-w-console flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center lg:px-8">
    <span aria-hidden="true" className="h-1 w-1 rounded-full bg-brand" />
    <p className="text-2xs text-muted">{t('landing.footer.builtWith')}</p>
    <form action={switchLandingLocale} className="mono flex items-center gap-2 text-2xs sm:ml-auto">
      <span className="sr-only">{t('landing.footer.localeLabel')}</span>
      <input type="hidden" name="next" value="/" />
      <button name="locale" value="zh-CN" aria-pressed={locale === 'zh-CN'} …>{t('landing.footer.localeZh')}</button>
      <span aria-hidden="true" className="text-border-strong">/</span>
      <button name="locale" value="en" aria-pressed={locale === 'en'} …>{t('landing.footer.localeEn')}</button>
    </form>
  </div>
</div>
```

- 当前语言用 `aria-pressed` + `text-text`，另一个用 `text-muted hover:text-text`。
- **必须在无 JS 时可用**（progressively enhanced `<form>`），见 §9 与 §12 AC-13。
- `LandingFooter` 因此多收一个 `locale` prop（`src/app/page.tsx` 已有 `getServerTranslator()`，
  改成 `const { locale, t } = …`）。这一处会牵动一条既有断言，见附录 B。

### 5.7 排版与间距速查（实现时照着写，不要临场发明）

| 位置 | 类 |
| --- | --- |
| section 外壳 | `border-t border-border`（首屏 `border-t` + `dot-grid`） |
| 内容容器 | `mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32` |
| eyebrow 行 | `flex items-center gap-3` + `h-px w-6 bg-border-strong` + `label-caps` |
| section h2 | `mt-3 text-balance text-3xl font-semibold tracking-tight` |
| section lead | `mt-4 max-w-[65ch] text-base leading-[26px] text-muted` |
| 卡片 | `rounded-card border border-border bg-surface p-6 transition-colors duration-150 ease-console hover:border-border-strong hover:bg-surface-2` |
| 数值 | `tabular text-3xl font-semibold tracking-tight` |
| CTA | 继续用 `landing-content.ts` 的 `CTA_PRIMARY/SECONDARY/HEADER` 三个常量，**不要新增第四个** |

---

## 6. 品牌回首页

三处入口，一个目的地 `/`，一个名称 `shell.brand.home`。

| 位置 | 现在 | 改成 |
| --- | --- | --- |
| 落地页页头（`LandingHeader`） | `<Link href="/" aria-label="AragonRouter">` | `next/link` 的 `<Link href="/" aria-label={t('shell.brand.home')} className="… focus-visible:outline-brand">`（〔R-11〕不换原生 `<a>`） |
| 控制台顶栏（`Topbar`，移动/收起态左上角） | `<span>` 包 `BrandMark size={20}` | 新增 `import Link from 'next/link'`，改成 `<Link href="/" aria-label={t('shell.brand.home')} title={t('shell.brand.home')} prefetch={false} className="flex h-9 w-9 items-center justify-center rounded-md p-2 -m-2 transition-colors duration-150 ease-console hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">` |
| 控制台侧栏字标（桌面左上角） | `<Link href="/console">` | `<Link href="/" aria-label={t('shell.brand.home')} prefetch={false}>`，其余类（`min-w-0 overflow-hidden rounded-md focus-visible:…`）与 `onNavigate` 全部保留 |

三条要点，缺一条需求就不算满足：

1. **守卫放行**。`shouldGuardConsoleNavigation`（`nav.ts:355`）当前把一切非公开控制台页都拦下来，
   所以游客在 `/console/**` 点**侧栏字标**会弹登录框。改为：同源且 `pathname === '/'` 时**一律不拦**。
   ```ts
   const UNGUARDED_SITE_PATHS: ReadonlySet<string> = new Set(['/']);
   // isGuest 才算，返回 url.origin !== currentOrigin || (!UNGUARDED_SITE_PATHS.has(url.pathname)
   //   && !isPublicConsolePath(url.pathname))
   ```
   `/login` 不在放行名单里（它不属于本轮范围，且从来没有任何页头链接指向它）。
   〔R-7〕改的是**侧栏**那条路径——`AuthGuard` 只把 `guardNavigation` 挂在包住 `<Sidebar />` 的两个 div 上，
   `<Topbar>` 在包装之外。这不是"少写点代码"，而是决定了 AC-6 必须在**哪里**走查：
   在 `/console/docs` 点桌面侧栏字标，才是唯一会被拦的那一处；点顶栏标识本来就拦不到。
2. **命中区 36×36 但不多占 20px 布局宽度**。顶栏用 `h-9 w-9 p-2 -m-2`：视觉盒子 36×36，
   负外边距把 padding 抵消回 20×20 的流内宽度——`tests/ui/header-actions.test.tsx` 用
   `BRAND_MARK = 20` 计算标题可用宽度，若改成"实打实 44px 占位"，那条宽度预算就会失效。
   36 是 `HEADER_ACTION_SIZE` 的高度，也是页头 CTA 的高度，横向节奏不变。
3. **可访问名称**。三处都用 `t('shell.brand.home')`（`aria-label`，顶栏额外给 `title` 作提示），
   读屏读成"AragonRouter 首页 / AragonRouter home"，而不是只念产品名。
   `BrandMark` 本身不改（它的 `alt`/`sr-only` 仍是"产品是谁"，链接的 `aria-label` 回答"去哪里"）。

`/login` 页的品牌标也顺手包一层 `<a href="/">`（同一名称）：登录页目前是"死胡同"，
访客除了浏览器后退没有出口。若 `tests/ui/` 里有断言钉死该页结构，以测试为准并更新它（附录 B）。

---

## 7. 元数据与可发现性

1. **OG 卡**：`src/app/page.tsx` 的 `openGraph.images` 换成
   `[{ url: '/landing/open-graph.jpg', width: 1200, height: 630, alt: 'AragonRouter' }]`，
   `srcSet` 不需要（单档足够）。512 方形 logo 仍由根布局持有，`BrandMark` 的 `src` 锚点不变。
   〔R-10〕这里保留 `alt` 字面量是**有意的例外**（理由见 §3 那条约束）：它是 metadata 字段，
   不是页面渲染的 `alt`；写进字典会得到一条中英同值的死键，反而被 `i18n-dictionary.test.ts` 判红。
   `copy.test.ts` 里那条整串 `toContain` 断言因此只需换 URL 与尺寸，`alt` 保持 `'AragonRouter'`。
2. **Twitter 卡**：`twitter: { card: 'summary_large_image', title, description, images: ['/landing/open-graph.jpg'] }`。
   （此前完全没有 `twitter` 块，X/Slack 走的是 Open Graph 的降级路径。）
3. **刻意不做 JSON-LD**：`SoftwareApplication` 之类的结构化数据要求**绝对 URL**，
   而本项目是自托管、单实例、没有已知对外域名（`README` 里全是 `your-router.example`）。
   填一个假的 `https://your-router.example` 会让爬虫把它当成真站点，比没有更糟。
   这条要写进 README §19.4 的"不做什么"，免得下一轮再讨论一次。
4. **不加 `<link rel=preload>`**：首屏图已经是 `fetchPriority="high"` + `srcSet`，
   再写一条 preload 只会让浏览器在同一次协商里多发一个请求。

---

## 8. 文件与模块变更计划

| 文件 | 操作 | 意图 |
| --- | --- | --- |
| `docs/plans/landing-visual-refresh/spec.md` | 新建（本文件） | 设计文档 |
| `docs/plans/landing-visual-refresh/verify/walkthrough.md` | 新建 | 浏览器走查记录（视口 × 主题 × 语言矩阵与截图文件名） |
| `design/ai/landing-hero-v2.txt` / `.png` | 新建 | 首屏母版与提示词（成对入库，离线可追溯） |
| `design/ai/landing-loop-v2.txt` / `.png` | 新建 | 回路母版与提示词 |
| `design/build-landing-assets.py` | 修改 | 母版指向 v2、新增 `flatten_field` / `compress_ink`、收尾带改裁切、新增 `build_og_card()` 并纳入 `--check-only` |
| `public/landing/hero-rsi.png` / `@2x` / `-on-light.png` / `-on-light@2x` | 重出 | 新首屏插画两板四档 |
| `public/landing/rsi-loop.png` / `-on-light.png` | 重出 | 新回路插画两板 |
| `public/landing/closing-band.jpg` | 重出 | 改为首屏母版裁切带 |
| `public/landing/open-graph.jpg` | 新建 | 1200×630 分享卡 |
| `public/landing/CREDITS.md` | 修改 | 记录工具/日期/提示词/母版/**实际裁切框**/实际像素；〔R-23〕Unsplash 段落**整段重写**并移入"已退役素材"，而不是加一行"已退役"（那段同时在声明许可与致谢，指向一个不再发布的文件） |
| `src/components/landing/LandingHeader.tsx` | 修改 | 品牌 `aria-label` 改本地化名称（〔R-11〕仍是 `Link`）；锚点在窄屏成为第二行 |
| `src/components/landing/LandingHero.tsx` | 修改 | 画框 + 光晕 + 列宽微调，去掉底部渐隐 |
| `src/components/landing/LandingPlatform.tsx` | 修改 | eyebrow 横线、卡片 p-6/编号/text-lg、hover 换底色 |
| `src/components/landing/LandingRsi.tsx` | 修改 | 竖向导轨四步；图 `lg:sticky` |
| `src/components/landing/LandingProof.tsx` | 修改 | 数值 text-3xl；截图套 CSS 浏览器窗框 |
| `src/components/landing/LandingFooter.tsx` | 修改 | 收 `locale` prop；细条加语言切换表单 |
| `src/app/page.tsx` | 修改 | OG 卡 + twitter 卡；`const { locale, t }` 并把 locale 传给页脚 |
| `src/components/console/Topbar.tsx` | 修改 | 顶栏标识包 `Link href="/"`（36×36 命中区、负边距、名称） |
| `src/components/console/Sidebar.tsx` | 修改 | 字标 `href` 改 `/`，补本地化名称 |
| `src/components/console/nav.ts` | 修改 | `shouldGuardConsoleNavigation` 放行站点根 |
| `src/app/login/page.tsx` | 修改 | 登录卡片品牌标包 `<a href="/">` |
| `src/i18n/locale-action.ts` | 新建 | `'use server'` 的 `switchLandingLocale(formData)` |
| `src/i18n/messages/en/landing.ts`、`zh-CN/landing.ts` | 修改 | 三段 alt 文案；新增三个页脚语言键 |
| `src/i18n/messages/en/shell.ts`、`zh-CN/shell.ts` | 修改 | 新增 `shell.brand.home` |
| `tests/unit/landing/assets.test.ts` | 修改 | 母版路径 v2；把 OG 卡纳入存在性/尺寸/预算/总体积 |
| `tests/unit/landing/copy.test.ts` | 修改 | 键数 80→83；OG/twitter 断言换成新卡 |
| `tests/unit/landing/structure.test.ts` | 修改 | 新增：页头品牌 `href="/"` + `aria-label`；页脚语言表单；`scroll-mt-28` |
| `tests/unit/landing/route.test.ts` | 修改 | 组件清单里页脚多一个 `locale={locale}` |
| `tests/unit/brand-wire.test.ts` | 修改 | 侧栏品牌 `href="/"`（保留 `min-w-0 overflow-hidden` 断言） |
| `tests/unit/console-nav.test.ts` | 新建 | 纯函数断言：游客访问 `/` 不被拦、`/console/keys` 仍被拦、非游客恒不拦 |
| `tests/ui/i18n-shell.test.tsx` | 修改 | 侧栏品牌 `href="/"` + 三处名称 |
| `README.md` | 修改 | §19.2/§19.3/§19.4 与 §12 末段（素材通道、OG 卡、品牌首页、不做什么） |
| `design/README.md` | 修改 | landing 素材通道补"投影前先 flatten/compress"的两步 |

---

## 9. 接口设计

**不新增 REST / WebSocket / CLI。** 唯一新增的服务端表面是一个 Next Server Action（HTTP 层面是
"向当前路由 POST 一个 action id"），其余全是组件与构建脚本内部的函数。

### 9.1 Server Action（`src/i18n/locale-action.ts`）

```
switchLandingLocale(formData: FormData): Promise<never>   // 恒以 redirect 结束
  formData.locale : 'zh-CN' | 'en'      // 由两个 <button name="locale" value="…"> 提供
  formData.next   : string              // 隐藏域，落地页恒为 '/'
```

行为〔R-6〕：

1. `const store = await cookies();` —— **Next 15 的 `cookies()` 是异步的**，同一仓库的
   `src/i18n/server.ts` 就是 `await cookies()` / `await headers()`；写成 `cookies().set(...)` 拿到的是 Promise，
   `.set` 是 `undefined`，运行期直接抛。
2. `normalizeLocale()` 归一 → 非法则 `'en'`。
3. `next` 只接受以单个 `/` 开头、长度 ≤ 512、不含 `\` 与控制字符的路径（与 `sanitizeNextPath` 同规则），
   否则回 `/`。〔R-22〕不 import `@/components/console/nav` 的理由是**包体**：那个模块 `import` 了
   18 个 `lucide-react` 图标，把它拖进 Server Action 的 server graph 只是为了复用 12 行路径判断。
   把判断抄成 12 行纯函数，比多背一个图标依赖划算。
4. 通过校验后才写 cookie：
   `store.set(LOCALE_COOKIE, locale, { path: '/', maxAge: LOCALE_COOKIE_MAX_AGE_S, sameSite: 'lax', secure })`。
   `secure` 由 `(await headers()).get('x-forwarded-proto')` 的首段是否为 `https` 决定 ——
   **不能直接调 `isSecureRequest`**：它收 `(request: Request)`，Server Action 里没有 `Request` 对象，
   硬 import 会把整个 `@/lib/auth` 拖进 server graph。判定口径与它保持一致（本文件 §附录 B 记录了这个函数的位置）。
5. 最后 `await redirect(next)`，**不在任何 `try/catch` 里**：`redirect()` 靠抛 `NEXT_REDIRECT` 结束，
   被 `catch` 吞掉就变成"点了没反应"。

失败模式：非法 locale / 非法 next ⇒ 不写 cookie，直接 `redirect('/')`（不做错误页，这是纯偏好开关）。
无 JS 时浏览器原生提交表单，结果一致；有 JS 时 Next 走 action 的 fetch 路径，结果一致。
（这条可信度来自 Next 的渐进增强约定：`<form action={serverAction}>` 在 SSR 时会渲染出 action id 的隐藏字段，
无 JS 的 POST 也能落到同一个 action。）

### 9.2 构建脚本文档化签名

```
flatten_field(image: Image, background=PLATES['dark']['bg'], tolerance: int = FIELD_TOLERANCE) -> Image
compress_ink(image: Image, ceiling: int = INK_CEILING) -> Image        # 只动中性像素
band_box(master: Image) -> tuple[int, int, int, int]                   # 比例框 → 像素，恒为 2400×900
build_og_card(master: Path, out: Path, size=OG_SIZE, budget=OG_BUDGET) -> None
verify(...)                                   # 既有函数，OG 卡沿用其尺寸/预算分支
```

〔R-2〕`flatten_field` / `compress_ink` 都**没有 `plate` 参数**：它们在母版域里工作，参考底色恒为
`PLATES['dark']['bg']`。传 `plate` 只会制造"把深色母版刷成白底"这一种误用。
〔R-13〕`INK_CEILING` 由深色板的中性上限派生，不要写字面量（见 §10）。

### 9.3 组件 props

```
LandingFooter({ t, locale }: { t: Translate; locale: Locale })
```
其余七个 section 的 props 不变（`{ t }`），`src/app/page.tsx` 的组件顺序与 `<X t={t} />` 形式保持。

---

## 10. 数据模型

**无数据库变更**：零新表、零新列、零迁移、零新环境变量。
`shouldGuardConsoleNavigation` 只增加一个进程内常量集合。

**资产清单**（脚本内 `ASSETS` 元组的现有形状 `(输出名, 母版, 尺寸, 预算, plate)` 不变，只换值）：

| 输出名 | 母版 | 尺寸 | 预算 | plate |
| --- | --- | --- | --- | --- |
| `hero-rsi.png` | `landing-hero-v2.png` | 1600×1000 | 200 KB | dark |
| `hero-rsi@2x.png` | 同上 | 2400×1500 | 380 KB | dark |
| `hero-rsi-on-light.png` | 同上 | 1600×1000 | 200 KB | light |
| `hero-rsi-on-light@2x.png` | 同上 | 2400×1500 | 380 KB | light |
| `rsi-loop.png` | `landing-loop-v2.png` | 1200×800 | 160 KB | dark |
| `rsi-loop-on-light.png` | 同上 | 1200×800 | 160 KB | light |
| `closing-band.jpg` | `landing-hero-v2.png` + `band_box()` | 2400×900 | 240 KB | None |
| `open-graph.jpg` | `landing-hero-v2.png` + 品牌标 | 1200×630 | 180 KB | None |

**新增常量**：

| 常量 | 值 | 由来（〔R-13〕不要写字面量） |
| --- | --- | --- |
| `FIELD_TOLERANCE` | `12` | 与 `PALETTE_TOLERANCE` 同量级，够吃掉生成图的暗角 |
| `INK_CEILING` | `PLATES['dark']['bg'][0] + NEUTRAL_LUMINANCE_ABOVE_BG - 2` = **`0x70`** | 深色板中性上限是 `0x12 + 0x60 = 0x72`（`neutral_in_range()` 与 `assets.test.ts` 都断言这个值）；留 2 个字节余量吸收 LANCZOS 抖动。**不要用 `0x68`**——那是浅色板的**下限** `LIGHT_NEUTRAL_FLOOR`，两个概念被 v1 混用了（〔R-13〕） |
| `CROP_BOX_FRACTIONS` | `(0.0, 0.219, 1.0, 0.781)` | 母版归一高 1600 时的 `350..1250`；换成像素后始终裁出 **2400×900**（〔R-3〕〔R-4〕） |
| `BAND_SIZE` | `(2400, 900)` | 收尾带的发布尺寸，等于裁切尺寸，所以缩放是恒等 |
| `OG_SIZE` | `(1200, 630)` | 1.91:1 分享卡 |
| `OG_CROP_SIZE` | `(2400, 1260)` | 与 `OG_SIZE` 同比，缩小正好 2× |
| `OG_MARK_SIZE` / `OG_MARK_AT` | `96` / `(72, 72)` | 品牌标贴图，落点需过 `#121212` 判定（〔R-19〕） |
| `OG_BUDGET` | `180 * 1024` | 与 `assets.test.ts` 的 `BUDGET` 同值 |
| `UNGUARDED_SITE_PATHS` | `new Set(['/'])` | 守卫放行的唯一站点路径（〔R-7〕只影响侧栏那条路径） |

---

## 11. 文案与 i18n 增量

落地页字典 `landing`：80 → **83 键**（预算 88，`copy.test.ts` 的 `toBe(80)` 与 `toBeLessThanOrEqual(88)`
两条断言里只改前者）。

| key | en | zh-CN | 使用点 |
| --- | --- | --- | --- |
| `landing.footer.localeLabel` | `Language` | `界面语言` | 页脚切换组的 `sr-only` 标签 |
| `landing.footer.localeZh` | `Chinese` | `中文` | 切到中文的按钮 |
| `landing.footer.localeEn` | `English` | `英文` | 切到英文的按钮 |

改值（键名不变）：`landing.hero.imageAlt`、`landing.rsi.imageAlt`、`landing.closing.imageAlt`
——三句话都必须描述**新图**（"石墨板上一条翡翠绿通道在接合点分成三路，其中一路折回板内"等），
实现时按最终选中的图**如实**改写；若图与描述不符，改图，不改 alt。

Shell 字典新增 1 键：

| key | en | zh-CN | 使用点 |
| --- | --- | --- | --- |
| `shell.brand.home` | `AragonRouter home` | `AragonRouter 首页` | 三处品牌链接的 `aria-label`（顶栏另作 `title`） |

约束：两个语言必须同名同数（`tests/ui/i18n-dictionary.test.ts` 要求中文值含汉字且不等于英文值）；
不得留死键（每个新键至少被 `src/**` 引用一次）。

---

## 12. 测试与验收

### 12.1 命令（顺序固定）

```bash
npm test                                        # 根配置 = tests/unit/**，含全部 landing 闸门
npx vitest run --config tests/ui/vitest.config.ts   # 组件渲染与结构断言
npm run typecheck
npm run build
python design/build-landing-assets.py            # 重建素材
python design/build-landing-assets.py --check-only  # 只读校验（CI 与 AC-1 用）
```

AC-16 的恒等性检查要单独跑一遍，**不要用 `git stash`**（它会把脚本改动一起藏起来，测的就不是新脚本了）。
做法是临时把 `ASSETS` 里六个插画项的母版名改回 `landing-hero.png` / `landing-loop.png`：

```bash
python design/build-landing-assets.py
git diff --stat public/landing/         # 六张插画必须无输出；closing-band 不在比较范围
git checkout -- design/build-landing-assets.py   # 或手工改回 v2 母版名
python design/build-landing-assets.py --check-only
```

### 12.2 判定表

| 编号 | 操作 | 通过条件 |
| --- | --- | --- |
| AC-1 | 素材契约 | `--check-only` 退出 0；六张 PNG 尺寸/容器/背景缝/调色板/单文件预算全过；`open-graph.jpg` 1200×630 且 ≤180 KB；〔R-9〕`closing-band.jpg` 是 2400×900 且裁切源尺寸与发布尺寸**相等**（无缩放） |
| AC-2 | 幂等与可追溯（可执行版） | 〔R-9〕**两步**：① 用**旧母版**（`landing-hero.png` / `landing-loop.png`）跑新脚本，六张插画逐字节等于仓库里的现有产物 —— 这一条同时证明 R-1 的"只压中性"真的是恒等变换，v1 那条"两次 `--check-only` 摘要一致"测不到任何东西；② 换新母版重跑两次 `build`，`public/landing/` 摘要两次一致，再跑一次 `--check-only` 退出 0。两张新母版与其 `.txt` 提示词成对入库；`CREDITS.md` 每行都能指到母版与**实际裁切框**，Unsplash 段落按 R-23 移入"已退役素材" |
| AC-3 | 首屏可读性 | 320 / 390 / 768 / 1024 / 1440 px × 中英 × 深/浅，共 20 张截图落 `verify/`；390px 下能数出"三路 + 一路折回"，回路能数出四段 |
| AC-4 | 首屏加载（〔R-8〕按 `ThemedImage` 的真实行为） | `ThemedImage` 同时渲染暗/浅两个 `<img>`，所以首屏 hero 是 **2 个请求**：每板的 `currentSrc` 各自 ∈ `{1600w, 2400w}` 之一（不许多取、不许两档都下），两板合计 `transferSize` ≤ **400 KB**；hero 的两个 `<img>` 都是 `loading="eager"`，其中暗板（`data-plate="dark"`）带 `fetchpriority="high"`，其余图 `loading="lazy"`；整页总传输 < 1 MB |
| AC-5 | 三处品牌回首页 | 桌面点侧栏字标、移动端点顶栏标识、落地页点页头品牌 → 都到 `/`（200，`h1` 可见）；`/console` 概览仍可从侧栏进入 |
| AC-6 | 守卫放行（游客，〔R-7〕走查位置已指定） | 游客在 `/console/docs` 点**桌面侧栏字标**直接到 `/`，不弹登录框（这是唯一会被 `guardNavigation` 拦住的入口；顶栏标识不在包装内，另按 AC-5 走查）；`shouldGuardConsoleNavigation('/', origin, true) === false`、`…('/console/keys', origin, true) === true`、`…('/', origin, false) === false` 三条都有单测 |
| AC-7 | 键盘与命名 | Tab 到三处品牌各有可见焦点环（截图）；读屏名称为 `shell.brand.home`；顶栏命中区 ≥ 36×36（`getBoundingClientRect` 记录） |
| AC-8 | 结构不变量 | 一个 `h1`、每个 section 一个 `h2`、锚点 id 与 `href` 一致、`<dl>` 的 `dt` 在 `dd` 前、`animate-fade-in` 仍只出现一次、landing 目录只有一个客户端组件（`CopyButton`） |
| AC-9 | 令牌写法 | 新增行无 `*-<token>/<n>`、`opacity-*` 只在默认刻度、无 >320px 的 `w-[…]`；`structure.test.ts` 全绿 |
| AC-10 | i18n | `landing` 83 键、两语言同名同数、无死键；`shell.brand.home` 被三处引用；`npm run typecheck` 通过 |
| AC-11 | 元数据 | `GET /` 的 HTML 含 `og:image=…/landing/open-graph.jpg`（1200×630）、`twitter:card=summary_large_image`、`robots=index,follow`；根布局仍 `noindex` |
| AC-12 | 对比度 | 正文 ≥4.5:1、焦点环 ≥3:1（深/浅各一遍）；收尾带遮罩三条字符串仍在源码里；新图最亮高光下收尾正文仍可读 |
| AC-13 | 语言切换 | 点"中文"→ cookie `aragon_locale=zh-CN`、整页文案与 `<html lang>` 同时变、刷新保持；**禁用 JS 后同样可用**；非法 `locale`/`next` 不写 cookie 且回 `/` |
| AC-14 | 无回归 | `npm test`、UI 套件、`typecheck`、`build` 全绿；`tests/unit/brand-*.test.ts` 仍绿 |
| AC-15 | 文档一致 | 〔R-14〕README **§19.1（80 → 83 键）**、§19.2、§19.3（八行位图表 + @2x 的新口径）、§19.4（不做 JSON-LD 的理由）与磁盘清单逐行一致；〔R-15〕`CREDITS.md` 与 §19.3 中关于 `@2x` 的措辞统一为"母版的 0.94 倍下采样"，不再写"母版本地重编码 / 不放大"；`tests/unit/landing/readme.test.ts` 绿 |
| AC-16 | 流水线的恒等性（〔R-1〕〔R-2〕的可执行证明） | 把 `ASSETS` 的母版指回旧的 `landing-hero.png` / `landing-loop.png`，用**新脚本**重建六张插画，`git diff --stat public/landing/` 对这六个文件**为空**；恢复新母版后 `--check-only` 退出 0。若这一条不成立，说明 `compress_ink` 仍在动色线，或 `flatten_field` 的参考底色取错了 |
| AC-17 | 收尾带的墨量（〔R-5〕） | 对发布的 `closing-band.jpg` 做"`0.7 × 18 + 0.3 × 像素`"合成，亮度 **p99 ≥ 60** 且 **p95 ≥ 38**；不达标则按 §4.5-3 的顺序试满 4 个裁切窗口，全不达标就退回 `unsplash-closing-band.jpg`，两条路径都要在 `verify/walkthrough.md` 记下实测数值与最终选择 |
| AC-18 | OG 卡的贴标位置（〔R-19〕） | `open-graph.jpg` 的品牌标落点先通过"四角与中心五点均为 `#121212`"断言；未通过则依次换位，最终位置写进 `CREDITS.md`。缩略图在 1.91:1 裁切下不缺半个字标 |

### 12.3 浏览器走查（落 `verify/walkthrough.md`）

矩阵：`320 / 390 / 768 / 1024 / 1440` × `zh-CN / en` × `dark / light`，
外加**六条**专项：

1. 游客在 `/console/docs` 点**桌面侧栏字标**（〔R-7〕唯一会被守卫拦住的入口）；
2. 游客在 `/console` 点**顶栏标识**（不在守卫包装内，验证它本来就不被拦）；
3. 在 `/` 向下滚动半屏后点页头品牌 → 回到页首（〔R-11〕：这条用来证明 `Link` 的默认 `scroll`
   足够，不需要换原生 `<a>`；若实测不回页首，按 §5.1 的规则改成 `<a>` 并补一行否决记录）；
4. `/#rsi` 深链后点页头品牌；
5. 桌面滚动 `#rsi` 左栏四步，确认右图跟随（〔R-12〕：`lg:self-start` 漏了在这里会表现为"图根本不动"）；
6. 禁用 JS 后切语言。

每条记录：视口、主题、语言、截图文件名、`currentSrc`、`PerformanceResourceTiming` 里 hero 的 `transferSize`。
另按 AC-17 / AC-18 附上两次测量数据：收尾带合成后的亮度 `p99` / `p95`（以及是否退回了旧照片）、
OG 卡贴标的最终落点。
凭 `scripts/start-dev.ps1` 起的本地实例、或 `npm run build && npm start` 的生产实例执行，
**生产实例优先**（首屏图在 dev 与 prod 的编码一致，但缓存头不同）。

---

## 13. 实施顺序（每个包独立可验，前一个绿了再开下一个）

| 包 | 内容 | 完成标志 |
| --- | --- | --- |
| **W1 素材与流水线** | §4：两母版 + 脚本**五处**改造 + 七张发布图 + OG 卡 + CREDITS | `--check-only` 退出 0；**AC-1 / AC-2 / AC-16 / AC-17 / AC-18 过**（AC-16 先跑：它一旦红，说明压墨那一层还在动色线，后面的选图判断都没意义） |
| **W2 页面构图** | §5：页头锚点、首屏画框、平台卡片、RSI 导轨、证据窗框 | `npm test`（landing 套件）绿；**AC-3 / AC-4 / AC-8 / AC-9 过** |
| **W3 品牌回首页** | §6：三处入口 + 守卫放行 + 登录页 + `shell.brand.home` | AC-5/AC-6/AC-7 过；`brand-wire`/`i18n-shell` 绿 |
| **W4 元数据** | §7：OG 卡 + twitter + README 的"不做 JSON-LD" | AC-11 过 |
| **W5 语言切换** | §9.1 + §5.6：server action + 页脚表单（**可延后**） | AC-13 过 |
| **W6 文档与走查** | README §19.1–§19.5、`design/README.md`、`verify/walkthrough.md` | AC-15 过（含 §19.1 的 83 键、§19.3 的 @2x 新口径与 OG 卡行） |

顺序理由：W1 决定首屏观感，先做才能判断 W2 的间距是否合适；W3 与素材无关、可并行；W5 会动
`page.tsx` 与页脚 props，放在 W4 之后避免三处同时改同一个文件。

---

## 14. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 生成物带伪文字/杂色 | 调色板断言失败，或人眼看到"似字笔画" | prompt 逐条禁文字；每张最多 3 次；选图看 400% 放大；失败则走 §4.4 的"不带新图发版"降级 |
| 生成物高光过曝 | `assert_palette` 判死，流水线报错 | `compress_ink` **只压中性像素**，把接近白的高光压回合法带；〔R-1〕若连色线一起压，品牌绿会被静默压暗 40%，AC-16 会当场发现 |
| 收尾带在 `opacity-70` 下变成一条空黑带 | 收尾 section 看着像"忘了放图"，正是用户抱怨的那种画面 | 〔R-5〕AC-17 用合成后 `p99 ≥ 60 / p95 ≥ 38` 卡住墨量；4 个裁切窗口都不达标就退回旧照片，不硬上 |
| 裁切引入形变 | 石墨板的直线边被横向压扁 6.25%，人眼极敏感 | 〔R-4〕裁切窗口尺寸 = 发布尺寸（2400×900），缩放恒等；AC-1 断言源尺寸与目标尺寸相等 |
| 生成物底色不平（暗角） | 四角/边中点不是纯底色 | `flatten_field` 在裁剪前把接近底色的像素写成底板色 |
| 实心构图比线稿大 | 首屏 LCP 变慢、总体积超 1 MB | 单文件保留原预算；总计绑定 <1 MB 并由测试守住；hero 仍是 `fetchPriority=high` 的唯一关键图 |
| 顶栏加链接挤窄标题 | 移动端标题被截断，`header-actions` 测试失效 | 36×36 命中区 + `-m-2` 负边距，流内宽度仍 20px |
| 游客点 Logo 被守卫拦 | 需求直接不成立（在 `/console/**` 点侧栏字标会弹登录框） | W3 先写"`/` 不被拦"的单测再改 JSX；AC-6 用游客身份在 `/console/docs` 点**侧栏字标**走查（〔R-7〕顶栏不在守卫包装内，别在那儿测了看不出问题） |
| 语言切换在无 JS 时失效 | 可访问性/健壮性倒退 | 用 `<form action={serverAction}>` 而非客户端 `LocaleToggle`；AC-13 明确要禁用 JS 验一遍 |
| server action 与静态导出/多实例冲突 | 部署形态变化 | 本项目是单进程 `next start`（README §19.2），不涉及导出；若将来要多实例，把 W5 退回"客户端 `LocaleToggle` + `router.refresh()`"（同一组字典键，改动只在一个文件） |
| 新图与 alt 文案不符 | 无障碍说谎 | AC-3 要求逐张对照描述；不符则改图 |
| README 与磁盘漂移 | `readme.test.ts` 红 | W6 逐行抄 `--check-only` 的实际输出（文件名/尺寸/KB） |

**回滚**：本设计**没有**数据库、环境变量、协议与路由变更，回滚就是
`git revert` 本轮提交——页面、素材、字典、测试、文档一起回到 v1；
`public/landing/` 的旧图与 `design/ai/` 的旧母版都在版本库里，不需要任何数据修复。
只回滚视觉、保留品牌链接的做法也成立：W1/W2 与 W3 是两条互不依赖的提交，可以单独 revert 任一。

---

## 附录 A：提示词原文（英文，直接喂 codex CLI）

**A-1 `design/ai/landing-hero-v2.txt`**

```
Generate ONE image and save it as design/ai/landing-hero-v2.png (2560x1600, 8:5 landscape).
Call the image generation tool directly; do not draw it with SVG, HTML, canvas or code.

Subject: a single dark graphite plate seen from a 55-degree three-quarter top-down angle.
The plate is matte, sandblasted, near-black charcoal, with a visible fine grain and softly
bevelled edges. One inlaid channel cuts across the top surface: polished translucent jade
green, sitting flush with the plate.

Composition: the channel enters at the left edge of the plate, runs to a precision-machined
junction at 55-65 percent of the frame width, and splits there into three narrower channels
that run to the right edge of the plate. One of the three channels curves back and rejoins
the plate surface lower down, ending in a shallow milled well. The junction is the visual
focus: a circular machined boss with the three channels radiating from it.

Style: flat editorial illustration with solid, confident shapes and clean silhouette edges,
two-tone palette only - charcoal grey values (from near-black to #727272) and one jade green
accent (#3ecf8e). Depth is expressed as flat grey plates stacked with small offsets, cast
shadow shapes in darker grey, and a thin bevelled highlight edge. No gradients beyond smooth
grey steps. No photographic texture, no noise, no grain overlay, no glow, no neon.

Light and mood: low-key, low overall exposure, no bright white areas anywhere. The jade green
is the brightest element in the image.

Framing: the plate occupies about 78 percent of the frame width and is fully inside the frame;
leave at least 10 percent of pure uniform background on all four sides, corners included.
The background is a flat uniform #121212 with no vignette and no gradient.

Absolutely forbidden: any text, letters, numbers, labels, arrows, icons, diagrams captions,
user interface elements, logos, watermarks, borders, frames, grids, ruler marks, or decorative
particles. Do not add a second object.

In your final message, state the model you used, the exact file path you saved, and the image
dimensions.
```

**A-2 `design/ai/landing-loop-v2.txt`**

```
Generate ONE image and save it as design/ai/landing-loop-v2.png (1440x960, 3:2 landscape).
Call the image generation tool directly; do not draw it with SVG, HTML, canvas or code.

Subject: four rounded rectangular graphite channels (like shallow machined guide slots) laid
out in a ring, plus one continuous inlaid jade-green band that passes through all four and
closes the loop. Three of the four slots sit flush; the top-right one is raised slightly
above the others and carries a soft green rim, as if it is the active stage.

Style: same as the hero - flat editorial illustration, solid shapes, clean edges, two-tone
palette of charcoal greys (near-black to #727272) and a single jade green (#3ecf8e) accent.
Depth from flat stacked plates, small offsets and darker grey cast-shadow shapes only.

Light and mood: low-key, no bright white areas, the green band is the brightest element.

Framing: the ring occupies about 75 percent of the frame, centred, fully inside the frame,
with at least 10 percent of flat uniform #121212 background on all four sides (no vignette).

Absolutely forbidden: any text, letters, numbers, labels, arrows, icons, UI elements, logos,
watermarks, borders, grids or decorative particles. Do not add a fifth slot.
```

**A-3 收尾带与 OG 卡**：不生成，由 §4.5 的裁切与合成产出。

---

## 附录 B：与既有断言的耦合清单（改这几个值，别改语义）

| 文件 | 断言 | 改成 |
| --- | --- | --- |
| `tests/unit/landing/assets.test.ts` | `BUDGET` 七项 | 追加 `'open-graph.jpg': 180 * 1024`；新增一条 `it('open-graph.jpg is 1200x630 …')` 用既有 `readJpegSize` |
| 同上 | `design/ai/landing-hero.png` 的母版路径 | 改为 `design/ai/landing-hero-v2.png`；〔R-20〕`toBeGreaterThan` / `toBeGreaterThanOrEqual` 的写法**保持 `toBeGreaterThan`**——母版 2560（最差档 2400）恒大于 1600，v1 的降级预案没有适用场合 |
| 同上 | `keeps the total published image weight under 1 MB` | 遍历 `BUDGET` 的写法保留，OG 卡自动计入 |
| `tests/unit/landing/copy.test.ts` | `expect(KEYS.length).toBe(80)` | 改为 `83`（预算 88 那条不动） |
| 同上 | `images: [{ url: '/brand-mark.png', … }]` | 改为 `/landing/open-graph.jpg` 1200×630，并新增 `twitter` 一条断言 |
| `tests/unit/landing/structure.test.ts` | 无品牌相关断言 | 新增：页头品牌为 `<a href="/"` + `aria-label={t('shell.brand.home')}`；页脚存在 `switchLandingLocale` 表单；三个 section 的 `scroll-mt-28` |
| `tests/unit/landing/route.test.ts` | `'<LandingFooter t={t} />'` | `'<LandingFooter t={t} locale={locale} />'`（其余七个保持 `<X t={t} />`） |
| `tests/unit/brand-wire.test.ts:227` | `/<Link href="\/console"([^>]+)>\s*<BrandMark size=\{28\} withWordmark \/>/ ` | `href="/"`，并新增 `aria-label` 存在性断言 |
| `tests/ui/i18n-shell.test.tsx:323` | `href="\/console"` 的 rail 品牌正则 | `href="\/"` |
| `tests/ui/api-docs/public-access.test.tsx` | 只测 `/console/**` | 新增 `tests/unit/console-nav.test.ts`：`shouldGuardConsoleNavigation('/', 'https://router.test', true) === false`；`…('/console/keys', …, true) === true`；`…('/', …, false) === false` |
| `README.md` §19.1 | "80 个 key" | 〔R-14〕改为 **83 个 key**（`copy.test.ts` 的断言与文档必须同一步改，否则文档静默漂移） |
| `README.md` §19.3 | 七张位图表；以及"`@2x` 母版本地重编码，**不放大**" | 八行（含 OG 卡），尺寸/KB 用 `--check-only` 的实测值；〔R-15〕`@2x` 的说明改为"母版的 0.94 倍下采样"——新母版 2560×1600 不再等于 `@2x` 的 2400×1500，旧措辞会变成假话 |
| `public/landing/CREDITS.md` | 表格 + "The photograph" 整节 | 〔R-23〕表格换母版与**实际裁切框**；Unsplash 那一段（许可 + 摄影师致谢）整段移入"已退役素材"小节，保留出处、注明不再产线使用，不要只在行尾加"已退役" |

**不要动**的断言（动了就是把护栏拆了）：`AC-122`（令牌透明度/opacity 刻度/closing 遮罩三条字符串）、
`AC-121`（`animate-fade-in` 只一次、无新动画、globals.css 无 `@keyframes`）、`AC-119`（图标白名单）、
`AC-108`（`/api/` 字面量恰好一个）、`AC-123`（三个 CTA 常量的高度）、`AC-127`（README §19 存在性）、
`AC-124`（六组对比度数值）。

---

## 评审结论（Review Verdict）

**有条件通过（approved with conditions）。**

### 判定依据

| 维度 | 判定 | 说明 |
| --- | --- | --- |
| **Feasibility** | 通过 | 全部落在既有栈内（Next 15 Server Action、原生 `<form>`、Pillow、codex CLI 内置生图），零新依赖、零新表、零新路由、零新环境变量。唯一的 API 层不确定项（R-6：`cookies()` / `headers()` 异步、`isSecureRequest` 不可复用、`redirect()` 不能在 `try` 里）已在 §9.1 逐条写明 |
| **Completeness** | 通过（补 4 处） | 母版尺寸浮动（R-3）、贴标落点可能与图形重叠（R-19）、新收尾带在既有遮罩下失去墨量及对应降级（R-5）、`redirect()` 的错误路径（R-6）。边界与降级路径齐全：素材不达标、收尾带不达标、语言切换失败各有明确去处 |
| **Consistency** | 通过（补 3 处） | 与 `CLAUDE.md` 的 Clean Code 阈值无冲突；与既有隐式约定的三处冲突已修：品牌链接写法统一为 `Link`（R-11）、metadata `alt` 的例外显式化（R-10）、`@2x` 口径与 README/CREDITS 对齐（R-15） |
| **Right-sizing** | 通过（核减 1 处） | 删掉 `landing-content.ts` 的无谓改动（R-16）；把"新造一次全局遍历"（`compress_ink`）收窄成"只动中性像素 + `repaint()` 补一行上限"（R-1），既修好缺陷又让 AC-16 变成可执行的恒等性证明。仍是 6 个可独立验收的包 |
| **P0 / P1** | **0 / 0** | 9 条 P1 已全部就地修好，无遗留 |

### 放行条件（实现节点必须逐条给出证据，缺一条视为未完成）

1. **AC-16 先跑**：用旧母版 + 新脚本重建六张插画，`git diff --stat public/landing/` 对这六个文件为空。
   这一条是全篇最重要的自检——它同时证明"压墨只动中性像素"和"`flatten_field` 用的是母版底色"。
   它一旦红，说明 R-1 / R-2 的修法被实现成了别的东西，此时**不要继续往下做**。
2. **AC-17 收尾带墨量**：合成后 `p99 ≥ 60`、`p95 ≥ 38`。做不到就按 §4.5-3 退回旧照片，
   并把这个选择与实测数值写进 `verify/walkthrough.md`。**不接受"看着还行"**，因为这条缺陷
   在深色主题下最明显、也最容易被截图美化掉。
3. **AC-1 / AC-2 的素材契约**：`--check-only` 退出 0，且 `closing-band.jpg` 的裁切源尺寸与发布尺寸相等
   （无缩放，R-4）。
4. **§12.3 专项 3 的走查**：滚动半屏后点页头品牌必须回到页首。若 `Link` 做不到，改为原生 `<a>`
   并在 §5.1 补一行否决记录——**必须是被走查证据推翻的，不能是被猜的**（v1 就是猜的）。
5. **§12.3 专项 5 的走查**：桌面滚动 `#rsi` 时右图跟随（`lg:self-start` 不能漏，R-12）。
6. **AC-11 的元数据实测**：`GET /` 的 HTML 里同时出现 `og:image=…/landing/open-graph.jpg`（1200×630）、
   `twitter:card=summary_large_image`、`robots=index,follow`，而根布局仍是 `noindex`。
7. **AC-13 的无 JS 验证**：禁用 JS 后语言切换仍然生效，且非法 `locale` / `next` 不写 cookie 只回 `/`。
   这是唯一一条"看起来会通过、真机上不生效"的风险点（R-6）。

### 未纳入本轮（明确记录，避免下一轮重复讨论）

- **JSON-LD 结构化数据**：§7 的第 3 条已给出否决理由（自托管、无已知对外域名，填一个假域名比没有更糟），
  本轮不做。
- **`/login` 之外的其他"死胡同"页**：只有登录页加了回首页入口，其余控制台页靠侧栏即可，不做第二轮。
- **语言切换放在页头**：320px 下会与 CTA 争宽，明确放在页脚（§5.6）。
- **`aria-pressed` → `aria-current`**（R-21）：不改，理由见意见清单——这是 toggle button 语义，
  `aria-current` 表达"当前页/当前项"，用在这里反而错。
- **前五份同名历史草稿**：可在本轮提交里顺手删除（纯文档），但不作为验收条件。

### 结论

设计在修正 9 条 P1 之后**可以进入实现**。风险集中在一处无法用文档定死的东西上：**生成图的实际画面**。
§4.4 的"最多 3 次、按四条标准选图、不合格就不带新图发版"已经把这条风险关进笼子里——
即使素材全废，W2/W3/W4 仍然交付"页面构图 + 品牌回首页 + 元数据"三部分，需求本身依然成立。

---

## 实施过程发现的方案缺陷（Issues Found During Implementation）

> 本节由实现节点追加。设计本身可以照做，但有两处**不修就过不了它自己的验收线**，两处都是实测出来的，
> 不是"感觉不对"。以下每条都给出证据与最终落地的做法，正文（§4.5 等）保持原样不改，
> 按设计文档的约定，偏离只在这里记录。

### I-1（必修）素材预算：新母版含生成器噪声，按原流水线必然超出单文件与总量上限

**现象。** 用 §4.5 的六步跑新母版，`--check-only` 直接红：

| 文件 | 实测 | 预算 |
| --- | --- | --- |
| `hero-rsi.png` | 246 KB | 200 KB |
| `hero-rsi@2x.png` | 446 KB | 380 KB |
| `hero-rsi-on-light.png` | 236 KB | 200 KB |
| `hero-rsi-on-light@2x.png` | 435 KB | 380 KB |
| 八个文件合计 | ≈ 1696 KB | < 1 MB |

`closing-band.jpg` 与 `open-graph.jpg` 反而是小的（59 KB / 27 KB）。

**原因不是"图太大"，是生成器加了 prompt 明令禁止的噪声。** 附录 A 逐条写了
"no photographic texture, no noise, no grain overlay, no flat gradient"，但两张母版都带了一层
**沙粒感 + 平滑渐变**：实测相邻中性像素的噪声幅度只有 **0.24 / 0.22 个色阶**——肉眼几乎看不见，
但 PNG 要为它付满熵。而 `NEUTRAL_INK_GAIN = 3.1` 会把这个 1 色阶的抖动**放大成 3 个色阶**，
于是浅色板上出现一片片可见斑块（这一条只看字节数发现不了，必须打开图看）。

**修法（新增第 3 步 `flatten_texture`）。** 两个动作，都**选择性**施加：
中值（5px）去掉沙粒，再把被中值覆盖的像素吸附到 **10 级灰阶**上（`TEXTURE_LADDER = 10`，
即深色板合法带内 10 档，1600px 宽下仍是一块平滑的倒角板）。选择性的定义见 `texture_mask()`：
一个像素只有在「5×5 邻域亮度极差 ≤ 12」**且**「自身是中性色」**且**「离开底色超过
`FIELD_TOLERANCE`」**且**「这块区域至少有 5px 厚（mask 先腐蚀再膨胀）」时才被替换。
最后两条不是洁癖：少了「离开底色」这一条，压平会把画面边缘平均成 `(20,20,20)`，
**八点对缝断言当场红**；少了"厚度"这一条，旧母版的 1px 线稿也会被抹掉，AC-16 从 6/6 掉到 4/6。

**结果。** 八个文件合计 **941 KB**，六个插画分别 127 / 233 / 116 / 218 / 81 / 80 KB，
全部落在原预算内且不越 1 MB 线。AC-16 仍 **6/6 逐字节相同**。

**为什么这条不能靠"调高预算"绕过。** `assets.test.ts` 的 1 MB 是**设计自己**写进 §4.6 与 AC-1 的
总量硬线，调它就是改验收标准；而噪声是 prompt 已经禁止的东西，去掉它不是"为了过测试而改图"，
是把生成器的偏差拉回 brief。

### I-2（必修）`flatten_field` 的作用域：全图压平会重画作品自己的暗部

§4.5-1 只说"把与角点亮度差 ≤ tolerance 的像素写成底色"，没有说范围。照字面全图执行时，
旧母版 `landing-hero.png` 有 **2882 个**这样的像素，**全部在画面内部**（外圈 10% 内一个都没有），
也就是说全图版会把线稿自身的暗部压平 —— AC-16 立即失败。

**修法。** `flatten_field` 只在**外圈 `FIELD_MARGIN_FRACTION = 0.10`** 里工作：接缝只可能出现在画框边缘，
所以参考域就该是边缘。旧母版的外圈本来就是纯底色，于是这一步对它们是恒等变换，对新母版则把暗角压平。

### I-3（记录）`--check-only` 无法覆盖"裁切窗口是否产生形变"

设计的 AC-1 要求 `closing-band.jpg` 的裁切源尺寸与发布尺寸相等。`--check-only` 只读产物，
**看不到裁切框**，所以另加一个 `verify_band_geometry()`：它在两种模式下都断言
`band_box()` 返回的框恒为 2400×900。实测框为 `(80, 350, 2480, 1250)`，即横向居中取 2400 宽，缩放恒等。

### I-4（记录）实测数值（供后续复核，与 §12.3 的走查记录互补）

| 项 | 实测 | 闸门 |
| --- | --- | --- |
| 收尾带合成后亮度（`0.7×18 + 0.3×pixel`） | p95 = **42.9** / p99 = **62.7** | p95 ≥ 38 / p99 ≥ 60 → 过，**未退回旧照片** |
| OG 卡品牌标落点 | `(72, 72)`，五点判定的**第一个**候选即通过 | 四角+中心必须为 `#121212` → 过 |
| 新母版非底色像素占比 | 首屏 **41.0%**、回路 **20.9%**（旧：5.14% / 3.12%） | §1 的"画面 95% 是空的"已解决 |
| 新母版中性色峰值 | `#9d9d9d`（157），`compress_ink` 压到 `#70` | `INK_CEILING = 0x70` |
| 母版尺寸 | 2560×1600 / 1440×960（与 §4.3 请求值一致） | 严格大于发布尺寸 → `toBeGreaterThan` 保持原样 |
