# 落地页美术与署名收口：透明板 · 无站点水印 · 呼吸背景 · Aragon AI Team（landing-artwork-polish）

> 本文件是本轮需求（"落地页上每一张图片都要优化：背景不要黑、要和网页背景融进去；去掉
> 「示意数据」「图上数值用于展示版式」这类标记；`#rsi` 的回路图太丑要重绘；收尾带背景图重绘；
> 页脚不再显示技术栈那一行；最下方写公司名 Aragon AI Team、总部 New York；首屏主标题背后要有
> 呼吸效果、顶级"）的**唯一设计文档**。
>
> **文档版本：v2** · 状态：已评审（有条件通过）· 日期：2026-12-01（v2 评审修订：2026-12-02）
>
> 交付物：`/`（`src/app/page.tsx` + `src/components/landing/**` + `src/i18n/messages/**/landing.ts`
> + `public/landing/**` + `design/ai/**` + `design/build-landing-assets.py` + `tailwind.config.ts`
> + `src/app/globals.css` + `tests/unit/landing/**`）。
>
> 本文档**只做设计，不含实现代码**。文中的代码块是**契约**（类型签名、类名、关键帧、像素规则、
> 断言原文、提示词全文），实现节点照抄即可，不需要再做决定。
>
> 与历史文档的关系：`docs/plans/landing-warrior-transformation/spec.md`（v2）建立的
> **基准数据出处闸门、零新增依赖、无 JS 可读、320px 不溢出、色板/色相带双闸门、
> reduced-motion 终态可读**等纪律**全部继续有效**，本文不复述、只引用与修改。
> 本轮改的是**美术的接缝方式**（黑底 → 透明板）、**披露的形态**（胶囊 → 出处短标签）、
> **页脚署名**、以及**首屏背景动效**。本轮**不动**路由、不动数据库、不动 `/api/**`、
> 不动控制台任何页面。

---

## 评审记录（v2）

> 评审人：senior reviewer（Anthropic 工程团队）· 评审日期：2026-12-02 · 评审对象：本文档 v1
> 评审维度：可行性 · 完整性 · 一致性（对 `CLAUDE.md` 与现有代码） · 范围是否恰当
> **结论：0 个 P0 / 7 个 P1 / 6 个 P2。所有 P1 已在 v2 正文中直接修好**（下方「处置」列的
> 「已在 §x.y 修好」即指针）。P2 一并修掉的也标注了；未修的留作实现期提示。

### 一、总评

这份设计的**核心判断是对的**，而且是对的**理由**：把黑场从像素里删掉（alpha 板）而不是用 CSS
盖住它，是唯一能同时满足深/浅两主题"融进背景"的做法；把披露从"道歉"改成"出处"也没有牺牲诚实性。
文件/行号级别的现状基线抽查全部命中——`LandingHero.tsx:92`、`LandingHexagon.tsx:31`、
`LandingRsi.tsx:120` 的舞台包裹层，`LandingClosing.tsx:53` 的 `bg-bg opacity-70`、`:57` 的上下渐变，
`LandingFooter.tsx:61` 的 `builtWith` 渲染点，`ALLOWED` 恰好 6 项，`copy.test.ts` 写死 129——
逐条与代码一致，说明作者确实读了代码而不是凭印象写的。AC 编号也确以 AC-162 为现有最大值。

问题集中在**"把只在深色底上成立的写法直接搬到页面级叠层"**这一类：跨主题的合成属性、
跨 `fill-mode` 的 reduced-motion 终态、跨"全部像素"的像素规则。这类缺陷的共同点是
**测试会绿、肉眼却看不到或看错**，正是本文件自己反复强调的那类"静默失败"。

### 二、P1（影响需求达成或会阻塞构建，必须修）

| # | 位置 | 问题（含证据） | 处置 |
| --- | --- | --- | --- |
| **P1-1** | §2.5.2 画笔规则 | **`mix-blend-mode: screen` 让呼吸光在浅色主题下完全不可见**——需求 7 会在两种主题中的一种里静默失效。证据：`globals.css` 浅色 `--bg: #ffffff`、`--brand-soft: rgba(10,116,72,0.1)`；`screen` 的公式是 `1-(1-a)(1-b)`，当背景是纯白（255）时结果恒为 255，**任何前景色都不可见**。`seam-sweep` / `plate-glint` 用 `screen` 是因为它们叠在**深色甲片图**上，语境不同，不能照抄。 | **已在 §2.5.2 修好**：去掉 `mix-blend-mode`，改用 `normal`；并补一条 AC 说明"呼吸层不得使用 `screen`"。 |
| **P1-2** | §2.5.2 叠层宿主 | **叠层没有定位宿主**。两个 `absolute inset-0` 层按 §2.5.2 放在"`<h1>` 所在的左列容器"里，但该容器（`LandingHero.tsx:50` 的裸 `<div>`）没有 `relative`，最近的有定位祖先是最外层 `relative` 网格（`:46`），于是呼吸光会铺满整个 hero 栅格而不是标题块，尺度与 §2.5.2 想表达的"主标题背后的环境光"不符。 | **已在 §2.5.2 修好**：显式要求左列容器加 `relative`；并说明 `LAYOUT_UTILITY` 正则只作用于叠层标签自身，给父容器加 `relative` 不会触发 AC-173。 |
| **P1-3** | §2.5.2 + §6.2 AC-175 | **reduced-motion 下呼吸层会停在满亮度而不是 0.35**。两条新 `animation` 简写没有 `both`（现有 `breathe` 同样没有，见 `tailwind.config.ts:182`），而 `globals.css:389-404` 把 `animation-duration` 压到 0.001ms、`iteration-count` 压到 1：动画**跑完即结束**，缺省 `fill-mode: none` 使元素回落到基础样式，而 `.hero-aura` 没声明基础 `opacity` → **`opacity: 1`**，一层满强度的径向光糊在主标题上。原文"会停在 0% 帧（`opacity:0.35`）"这个结论只在有 `both` 时成立。 | **已在 §2.5.2 修好**：两条简写补 `both`，并把这条推理写进正文，避免实现节点又删掉它。 |
| **P1-4** | §4.1 `BenchmarkSection` + §5.3 | **类型无法编译**。§5.3 删掉 `landing.benchmarks.method.illustrative`，但 §4.1 仍把 `methodKey` 声明为**非可选** `MessageKey`，且 `landing-benchmark-view.ts:43-46` 的 `METHOD_KEY: Record<BenchmarkPublishState, MessageKey>` 对 `illustrative` 必须有值。`MessageKey = keyof typeof en`（`src/i18n/types.ts:38`），键被删后该分支取不到合法键，编译期必红。§2.6.1 只说了"只在 `measured` 时渲染"，**没说接口要怎么变**。 | **已在 §4.1 与 §2.6.1 修好**：`methodKey` 改为 `MessageKey \| null`，`methodParams` 在未实测时为 `null`；渲染点改为条件渲染，并写明 `METHOD_KEY` 表只保留 `measured` 一支。 |
| **P1-5** | 附录 A.2 + §5.5 第 7 行 + Q-1 | **收尾带母版的尺寸没有在提示词里约束，会与 AC-170 自相矛盾**。§5.5 要求发布 `closing-band.png` 为 **2400×900**，AC-170 规定"发布尺寸 ≤ 母版尺寸、任何情况下不得放大"；但 A.2 的提示词只写了"8:3 宽幅"，**一个字都没提像素**。生图返回 1536×576 之类的尺寸是常态，那时要么违反 AC-170，要么发布尺寸被迫缩水、把 §5.5 的表改掉。Q-1 只兜了回路图的母版。 | **已在附录 A.2 与 Q-1 修好**：A.2 明确要求 `2400x900`；Q-1 扩为"任一新母版原生尺寸不足"共用的裁决。 |
| **P1-6** | §2.3.1 A4（连带 A5/A6） | **A4 会在羽化边上判死诚实的输出，从而阻塞第 3 步构建**。A4 对**所有** `alpha > 0` 的像素要求"灰且 `max ≤ 0x72`"或"色相 140°–165°"，但 §2.3.2 的 1.5px 羽化 + 去底色污染必然产出"主体色与场色的混合色"——这类像素既不中性、也不在翡翠色相带里，`assert_alpha_contract` 会抛 `AssetError`。同理 A6 的翡翠计数也会被边缘混合像素污染。 | **已在 §2.3.1 修好**：A4/A6 只作用于 `alpha ≥ 32` 的像素；A2/A3 仍覆盖全部像素（透明区的干净性不受影响）。 |
| **P1-7** | §4.3 签名 + §2.3.3 | **`clamp_ink_neutral(ceiling: int = 0x72)` 声称"已有 `INK_CEILING` 常量"，但两者不是同一个数**。`design/build-landing-assets.py:174`：`INK_CEILING = 0x12 + 0x60 − 2 = **0x70**`；而 `0x72` 是 `neutral_in_range` 用的**调色板上限**（`:167`/`:352`，`0x12+0x60`）。照抄 §4.3 会得到一个"不存在的常量值"，且实现节点无法判断该钳到 0x70 还是 0x72。 | **已在 §4.3 与 §2.3.3 修好**：明确区分两个常量，`clamp_ink_neutral` 缺省取 `INK_CEILING`（0x70），A4 的 `0x72` 仍是调色板上限。 |

### 三、P2（不阻塞，建议实现期处理）

| # | 位置 | 问题 | 处置 |
| --- | --- | --- | --- |
| **P2-1** | §2.1 位图体积行 | 基线数字错了：六张实际合计 **726,535 B ≈ 709 KB**，文档写 736,535 B ≈ 719 KB（差 10,000 B）。 | **已修好**（见 §2.1）。 |
| **P2-2** | §4.1 `ThemedImageProps.className` | 交叉引用错：正文写"不得含 border / shadow / bg（见 **AC-168**）"，而 AC-168 是翡翠亮度；class 规则是 **AC-176**。 | **已修好**。 |
| **P2-3** | §5.5 首屏尺寸论证 | 论证用错了宽度基准：首屏图在 `lg` 下处于 `minmax(0,36rem)`（≈576 CSS px）右列，不是 1152px 内容宽，所以 1440 宽是 ≈2.5× 而不是 ≈1.25×。结论（1440×900 够用）仍成立，但理由要改对，否则后续有人会拿这条去推别的图的尺寸。 | **已修好**。 |
| **P2-4** | §2.5.3 | 没说清 `LandingClosing.tsx:54-58` 那条上下渐变 `div` 在引入 `mask-image` 之后是否保留。两条同时存在会把淡出叠两次。 | **已修好**：显式要求删除该渐变层，`mask-image` 全面接管。 |
| **P2-5** | §6.1 AC-167 | A5（覆盖率 8%–70%）与 A6（翡翠 > 5000）是**全资产统一阈值**，但 `closing-band.png` 是大量留白的柔光带、`rsi-loop.png` 是稀疏线稿，统一的 8% 下限与 5000 计数有把诚实输出判死的风险。 | **已修好**：改为在 `ASSETS` 表里逐资产给 bounds，AC-167 按表断言。 |
| **P2-6** | §3 第 24 行 | 写"`measured` 不再参与渲染"，但该字段留在接口里且 `benchmarks.test.ts:268/273` 依赖它。需要说明"保留字段、只停止用于配色"，否则实现节点可能把它一起删掉。 | **已修好**。 |

### 四、已确认无问题的高风险点（供后续节点放心照抄）

- **alpha 敲除的 luma 窗口**：`RENDERED_FIELD_FLAT_LUMA = 18` / `RENDERED_FIELD_KEEP_LUMA = 22`
  确如文档所述存在（`build-landing-assets.py:286-287`），沿用它们而不是重估，是对的。
- **母版尺寸**：`landing-warrior-hero-v1.png` 实测 **1586×992** ≥ 1440×900 ✓；
  `landing-warrior-forge-v1.png` 实测 **1774×887** ≥ 1600×800 ✓；`landing-loop-v2.png` 1440×960 ✓。
  §5.5 的"不得放大"约束在当前母版上确实可满足。
- **字典算术**：129 − 4 + 3 = 128 ✓；`landing.footer.hq` 中英不同值、中文含汉字，能过
  `tests/ui/i18n-dictionary.test.ts:66-77` 的"必须翻译"检查；专有名词进常量不进字典的
  决定与 `NON_TRANSLATED_KEYS` 的设计意图一致。
- **六字键名闸门**：`benchmarks.test.ts:283-288` 的"组件不得出现四个披露键字面量"确实存在，
  §6.4 AC-185"只换断言对象、机制不动"的表述准确。
- **AC 编号**：`structure.test.ts` 现有最大号确为 AC-162（`LandingHexagon.tsx` 的 WARRIOR_STAGES），
  从 AC-163 起续号无冲突。

---

## 0. 结论先行（三十秒摘要）

| 问题 | 结论 |
| --- | --- |
| 为什么"图片背景是黑的"是本轮第一优先？ | 四张插画（首屏机器人、三联图、回路图、收尾带）都在 `#121212` 黑场上生成，页面上靠"深色舞台 + 边框"解释自己。浅色主题下它们就是**四个黑方块**，深色主题下它们又是**四个比页面更深一档的黑方块**——两种主题都没有"融进背景"，只有"贴上去"。 |
| 怎么修？ | **把黑场从像素里删掉，而不是用 CSS 盖住它**。新契约叫 **alpha 板**：插画输出为 `colour type 6`（含 alpha）PNG，**八个周界探针的 alpha 必须等于 0**，主体边缘 1.5px 羽化并做去底色污染（un-premultiply）。于是插画天然落在 `--bg` 上，深浅两主题都不用舞台。 |
| 两张板会不会让体积翻倍？ | 会多三张（首屏/三联/回路的浅色板），但**黑场颗粒被 alpha 化之后每张文件都变小**（黑场颗粒原本占单张体积的大头）。实测目标从 719 KB 降到约 900 KB 总计，页面上限从 1 MB 提到 **1.5 MB**，并把"首屏两张 eager 板"单独钉到 **≤ 480 KB**。 |
| 「示意数据」「图上数值用于展示版式」怎么去掉，又不违背诚实性？ | 删掉**胶囊徽标**与那句**道歉式说明**；把出处收敛为坐标轴下方一个**四字短标签**：未实测时显示「参考值」，录入实测后自动显示「实测值」。披露仍然**由数据决定、组件无法关掉**（既有 AC-132 的机制保留，断言对象从 `badgeKey` 换成 `sourceKey`）。 |
| `#rsi` 回路图、收尾带怎么重绘？ | 用 codex 内置 `image_gen`（GPT-IMAGE）出两张新母版：`landing-loop-v3.png`（白场扁平构成）与 `landing-ribbon-v1.png`（白场柔光带）。提示词**全文写进附录 A**，母版连提示词一起提交，`design/build-landing-assets.py` 离线重建。 |
| 页脚怎么改？ | 删掉 `landing.footer.builtWith`（那一行技术栈）。新增**公司署名区**：`Aragon AI Team`（专有名词，放 TS 常量不放字典）+ 一句可翻译的「总部位于纽约 / Headquartered in New York」。 |
| 首屏"呼吸"怎么做才算顶级？ | 两层 `aria-hidden` 叠层：`aura-breathe`（10s 明暗呼吸）+ `aura-drift`（18s 极慢位移），都只碰 `opacity`/`transform`，都画在 `absolute inset-0` 的层上（AC-161 的纪律），reduced-motion 下归零。白名单从 6 项扩到 8 项，`OWNER` 表同步。 |
| 测试怎么变？ | 改 6 个文件、新增 0 个文件；PNG 解码器从"只读 type 2"扩到"type 2 或 6"；新增 5 条 alpha/亮度断言。AC 编号从 **AC-163** 续到 **AC-192**。 |
| 最大的风险？ | ① alpha 敲除把主体最暗的面一起吃掉（有 luma 窗 + 覆盖率下限双闸门）；② 浅色板上翡翠色对比不足（浅色板翡翠必须 `≤ 0x50`，即 `--brand` 在浅色主题的 `#0a7448`）；③ 生图不可控（三级降级，见 §7）。 |

---

## 0.1 需求覆盖对照（RTM）

用户原始需求 7 条，逐条给出承载章节、实现方式与验证 AC。产品负责人读完这张表即可确认覆盖。

| # | 用户原话（要点） | 承载章节 | 实现方式 | 验证 |
| --- | --- | --- | --- | --- |
| **1** | 每一张图片的背景不要为黑色，要和网页背景尽可能融合 | §2.3、§2.5.1、§3 | 黑场从像素中删除：插画改成 **alpha 板**（周界 alpha=0，边缘羽化）；页面上**拆掉深色舞台**（`border` + `shadow-pop` + `bg-surface` 包裹层移除） | AC-163、AC-164、AC-168、AC-169 |
| **2** | 不要有「示意数据」「图上数值用于展示版式」之类标记 | §2.6.1、§5.3 | 删除 `badge.*` 两键的渲染与键本身；`method.illustrative` 整句删除；出处收敛为坐标轴下一枚四字短标签，**仍由数据决定** | AC-172、AC-173、AC-174 |
| **3** | 「回路里的每一步都可以单独关闭、查看与导出。」对应上图太丑，用 GPT-IMAGE 重绘 | §2.4、附录 A.1 | 新母版 `landing-loop-v3.png`（白场、四槽环形、翡翠带、右上抬起），提示词全文提交；旧 `landing-loop-v2.png` 保留为恒等性夹具 | AC-166、AC-170 |
| **4** | 「接上你自己的上游…」背后背景图也要重绘 | §2.4、附录 A.2 | 新母版 `landing-ribbon-v1.png`（白场柔光带，无文字），产出 `closing-band.png`（alpha，替代 `.jpg`） | AC-167、AC-171 |
| **5** | 「Next.js 15 · TypeScript · SQLite（node:sqlite）· 单进程」不需要显示 | §2.6.3 | 删除 `landing.footer.builtWith` 的渲染点与字典键 | AC-176 |
| **6** | 最下方写公司名 Aragon AI Team，总部在 New York | §2.6.2、§5.4 | `COMPANY` 常量（专有名词）+ 新键 `landing.footer.hq`；页脚底栏改为署名行 | AC-175、AC-176 |
| **7** | 「把一个模型，接成一支队伍」背后的背景要有呼吸效果，顶级 | §2.5.2、§4.2 | 两组新关键帧 `aura-breathe` / `aura-drift` + 两个 `aria-hidden` 叠层 + `globals.css` 的 token 画笔规则 | AC-177、AC-178、AC-179 |

> **需求 1 与「证据截图」的关系（必须写明）**：`#proof` 里的 `public/screenshot-01.png` 是**本项目
> 自己跑起来的控制台截图**，它是证据，不是插画。它的深色来自控制台自己的深色主题，**不允许**
> 为此重绘或改色（改了就不再是证据）。本轮只把它的**画框**从"黑舞台"换成"发丝线窗口 + `--surface`
> 标题条"，并把它与需求 1 的差异写进 §8.1 的例外清单。

---

## 1. 概述（Overview）

这一轮的起点不是"再画一张更漂亮的图"，而是一个**结构性的接缝缺陷**。当前四张插画
（`hero-evolution.png`、`rsi-forge.png`、`rsi-loop.png`、`closing-band.jpg`）全部在 `#121212`
的黑场上生成，页面靠三层东西替它们解释自己：深色舞台边框（`border border-border` +
`shadow-pop` + 圆角）、收尾带上 `opacity-70` 的 `--bg` 遮罩、以及浅色主题下那对 `-on-light`
重投影板。这套方案在"深色产品图放在深色页面上"的语境里是成立的，但它同时意味着：**插画的
边界永远是可见的**——浅色主题是一块黑方片，深色主题是一块更深的方片。用户看到的第一句话
"图片背景不要为黑色，而是和网页尽可能的背景色融入"，指的就是这层边界。

因此本轮的**核心技术决定**是把黑场从**像素**里删掉，而不是继续用 CSS 盖住它。新的资产契约叫
**alpha 板**：插画输出为 `colour type 6`（真彩 + alpha）PNG，主体之外 alpha 严格为 0，边缘 1.5px
羽化并对半透明像素做去底色污染。插画于是**天然落在 `--bg` 上**：深色主题下它落在 `#121212`
上，浅色主题下它落在 `#ffffff` 上，两者都不再需要舞台。代价是插画必须在两种背景上都能读，
于是新增一条硬约束——**中性色亮度上限 `0x72`**：插画里不存在近白高光，所以它在白底上不会
"消失"，在黑底上也不会"糊掉"。这条约束不是审美偏好，它是可断言的一行像素规则。

收尾带是唯一不能整块透明化的图（它是"氛围"，不是"主体"）。它的处理方式是把旧的照片/裁切策略
整体换掉：用 GPT-IMAGE 重绘成一条**白场柔光带**母版，敲除后得到 alpha PNG，页面用
`mask-image` 把它的中间区域让给文字、只保留上下缘的光。原文案里那句"图上数值用于展示版式，
不是实测结果"与标题旁的「示意数据」胶囊一并删掉——**披露不消失，只是从"道歉"变成"出处"**：
坐标轴下方保留一枚四字短标签「参考值」，它仍由 `buildBenchmarkSection` 决定，组件依旧没有
能力把它换成「实测值」，既有的 AC-132 机制原样保留、只换断言对象。最后两件事是把页脚的
技术栈行换成公司署名（`Aragon AI Team`，总部 New York），并给首屏主标题背后加一组**只碰
合成器属性**的双层呼吸光——这两条都是"顶级产品页"的标准动作，前者解决"这站是谁的"，
后者解决"首屏有没有呼吸"。

---

## 2. 技术设计

### 2.1 现状基线与逐条实测

| 事实 | 实测值 / 出处 | 本轮处置 |
| --- | --- | --- |
| 四张插画的底色 | `design/build-landing-assets.py::PLATES["dark"]["bg"] = (0x12,0x12,0x12)`；`assets.test.ts` 八周界探针断言 `=== DARK_BACKGROUND` | 改为 **alpha=0** |
| 舞台包裹层 | `LandingHero.tsx:92` `rounded-card border border-border shadow-pop`；`LandingHexagon.tsx:31` 同形；`LandingRsi.tsx:120` 同形 | 全部拆掉 |
| 收尾带遮罩 | `LandingClosing.tsx:53` `bg-bg opacity-70` + `:57` 上下渐变 | 改为 `opacity-50` + `mask-image` |
| 浅色板 | `rsi-loop-on-light.png`（仅回路图有）；首屏/三联图明确"不出浅色板" | 三张插画**都**出浅色板 |
| 位图体积 | 六张合计 **726,535 B ≈ 709 KB**（v1 误写为 736,535 B ≈ 719 KB，v2 按磁盘实测更正）；`assets.test.ts` 断言总计 `< 1 MB` | 八张，上限提到 **1.5 MB**，另加首屏 eager 预算 |
| 字典键数 | `landing` 命名空间 **129 键**（`copy.test.ts` 写死 `toBe(129)`） | **128 键**（删 4 加 3） |
| 披露机制 | `landing-benchmark-view.ts` 选 `badgeKey` / `methodKey`；`LandingBenchmarks.tsx` 只渲染拿到的键 | 换成 `sourceKey`，机制不动 |
| 动效白名单 | `structure.test.ts` `ALLOWED` 恰好 6 项，`OWNER` 一对一 | 8 项（+`aura-breathe`、`aura-drift`） |
| 页脚 | `LandingFooter.tsx:61` 渲染 `landing.footer.builtWith`；注释明确"没有 `©` 行、没有法律实体" | 删除该行，新增署名行 |

> **注意**：`LandingFooter.tsx` 顶部注释写着"本项目没有法律实体，所以刻意没有 `© 2026 <company>`
> 行"。本轮用户明确要求署名，**这条注释与决策被用户指令覆盖**，实现时必须把那段注释改写为
> "署名按用户要求写入，公司名是产品名的一部分"，不能留着自相矛盾。

### 2.2 改动分三层

```
美术层（public/landing/** + design/**）      样式层（tailwind.config.ts + globals.css + *.tsx）
  ├─ alpha 板契约（§2.3）                       ├─ 拆舞台：插画不再有边框/阴影/底色（§2.5.1）
  ├─ 两张新母版（§2.4、附录 A）                  ├─ 呼吸光：aura-breathe / aura-drift（§2.5.2）
  └─ 浅色板重投影（jade 换值，中性不换）          └─ 收尾带 mask（§2.5.3）
                                               文案层（i18n + landing-content.ts）
                                                 ├─ 披露去水印 → 出处短标签（§2.6.1）
                                                 ├─ 公司署名（§2.6.2）
                                                 └─ 技术栈行下线（§2.6.3）
```

三层之间只有一处耦合：**样式层不得假设美术层的底色**。所有"看起来像背景"的东西都必须来自
`--bg` / `--surface` / `--brand-soft` 三个 token，禁止任何 `#121212` 字面量（AC-144 既有断言）。

### 2.3 美术层：alpha 板契约

#### 2.3.1 像素规则（可断言，逐条）

对 `hero-evolution.png`、`hero-evolution-on-light.png`、`rsi-forge.png`、
`rsi-forge-on-light.png`、`rsi-loop.png`、`rsi-loop-on-light.png`、`closing-band.png` 七张
PNG 全部适用（`open-graph.jpg` 除外，见 §2.3.5）：

| 编号 | 规则 | 判定 |
| --- | --- | --- |
| A1 | 尺寸等于表 §5.5 的值，`colour type == 6`（真彩 + alpha），非交错 | PNG IHDR |
| A2 | **八个周界探针 alpha 全部为 0**（四角 + 四边中点） | 逐点断言 |
| A3 | `alpha == 0` 的像素，其 RGB **必须是** `(0,0,0)`（干净透明，避免某些渲染器的半透明边） | 逐像素 |
| A4 | **`alpha ≥ 32`** 的像素：要么是**灰**（三通道极差 ≤ 6）且 `max(r,g,b) ≤ 0x72`，要么色相落在 **140°–165°** | 逐像素 |
| A5 | `alpha > 0` 的像素覆盖率（alpha>0 的像素占比）落在**该资产的 bounds** 内（逐资产给值，见 §6.1） | 计数 |
| A6 | `alpha ≥ 32` 的像素里：翡翠像素（极差 > 24）数量 **> 该资产下限**；灰且 `max > 0x60` 的像素 **> 该资产下限** | 计数 |
| A7 | 深色板翡翠亮度 `max(r,g,b) ≥ 0xA0`；浅色板翡翠亮度 `max(r,g,b) ≤ 0x50` | 逐像素（按文件名分支） |

> **`alpha ≥ 32` 阈值是 v2 评审新增的（P1-6），不是可选项**。§2.3.2 的 1.5px 羽化与去底色污染
> 必然在主体边缘产出"主体色 × 场色"的混合像素：灰阶主体压在白场上会得到一堆中间灰，其**色相
> 不确定**、`max` 也可能略高于 `0x72`。这些像素的 alpha 天然很低（它们是"半覆盖"像素）。
> 若 A4/A6 对所有 `alpha > 0` 的像素一律判定，任何**诚实**的输出都会在第一条羽化边就抛
> `AssetError`，第 3 步「重建资产」直接卡死。把判定移到 `alpha ≥ 32`（覆盖率 ≥ 12.5%，即"基本
> 是实心像素"）之后，规则仍然拦得住"真正的杂质色/近白高光"，同时放过边缘过渡带。
> **A2 与 A3 仍然覆盖全部像素**——透明区干不干净与这里无关，不能一起放宽。

A3 的 `(0,0,0)` 要求与去底色污染是一对：污染公式只在 `0 < alpha < 255` 时有意义，`alpha == 0`
的像素直接抹成 `(0,0,0)` 即可，两者不冲突。

A4 的 `≤ 0x72` 是本轮**新增的核心约束**，它的作用是让同一张板上两种背景都成立：
`#727272` 在白底上是 **4.6:1**，在 `#121212` 上是 **3.9:1**——读得出来；而近白高光（`0xE0+`）
在白底上会**彻底消失**。A7 是"浅色板上亮翡翠要换暗翡翠"的机器判定：`#3ecf8e` 在白底上只有
1.9:1，必须换成 `--brand` 在浅色主题的值 `#0a7448`（5.83:1，`contrast.test.ts` 已钉）。

> **两个 0x7x 常数不要混（P1-7）**：
> - **`0x72`** = `PLATES["dark"]["bg"][0] + NEUTRAL_LUMINANCE_ABOVE_BG`（`0x12 + 0x60`），是
>   `neutral_in_range` 用的**调色板上限**，也是 A4 判定的上限。它没有对应的常量名，就写 `0x72`。
> - **`INK_CEILING`** = 同一式子再减 2 = **`0x70`**（`build-landing-assets.py:174`），是
>   `compress_ink` 的钳制目标，留出 2 个字节给 LANCZOS 重采样涟漪。`clamp_ink_neutral` 用的
>   是**这个**（§2.3.3）。
>
> v1 曾在 §4.3 写成 `ceiling: int = 0x72` 并称其为"已有 `INK_CEILING` 常量"，这是把两个数
> 认成了一个，会让实现节点钳到错误的值。v2 已改。

#### 2.3.2 两段敲除（`design/build-landing-assets.py`）

新增两个函数，替换现有的 `flatten_field` / `flatten_field_soft` 调用位（**函数本身保留**，
因为旧母版重建的恒等性要用它们）：

```python
def knockout_dark_field(image: Image.Image) -> Image.Image:
    """Render on a near-black field -> RGBA. luma<=18 -> alpha 0, >=22 kept, feather between."""

def knockout_flat_field(image: Image.Image, tolerance: int = 18, feather: float = 1.5) -> Image.Image:
    """Flat-field illustration (white or mid-grey) -> RGBA. Field colour = median of the four corners."""
```

- `knockout_dark_field` 沿用现有 `RENDERED_FIELD_FLAT_LUMA = 18` / `RENDERED_FIELD_KEEP_LUMA = 22`
  两个已量过的常数（颗粒 13–16，石墨最暗面 24–29），把 `flatten_field_soft` 的"压平"改成
  "透明化"，其余窗口不动——**这保证不会被第一版那个 26 的错值再坑一次**。
- `knockout_flat_field` 从四角读场色（**中位数**，不是 `(0,0)` 单点：生图工具会在角上留一粒噪声），
  与场色的欧氏距离 `≤ tolerance` → alpha 0；`tolerance..tolerance+6` 线性羽化；以上保留。
- 两者都执行**去底色污染**：对 `0 < alpha < 255` 的像素做
  `c' = clamp((c - field*(1-a)) / a)`，避免半透明边出现一圈灰晕（这是 alpha 化最常见的翻车点，
  必须在文档里写死，否则实现节点会跳过）。

#### 2.3.3 亮度收口与去色污染之后的顺序

```
母版 PNG
  → knockout_*            （黑场/白场 → alpha，含羽化与去污染）
  → resize                （LANCZOS 到发布尺寸，先于钳制，避免重采样把钳制结果破坏）
  → clamp_ink_neutral     （新增：alpha>0 的中性像素 max 通道钳到 INK_CEILING = 0x70，
                          注意不是 A4 的调色板上限 0x72，两者差 2，理由见 §2.3.1）
  → project_hue(plate)    （灰保持灰；翡翠色相拉到 147–158；其他色相排成灰）
  → assert_alpha_contract （A1–A7，失败抛 AssetError）
  → 写盘
```

`clamp_ink_neutral` 只动**中性且 alpha>0** 的像素，且是**单调压缩**（`v -> min(v, 0x72)`），
所以它不能制造新的色相、不能移动翡翠（翡翠极差 > 24，被中性判定挡在门外），也不会动 alpha。
对既有母版的重建，它必须是**恒等**（现有渲染板中性上限本就在 `0x72` 附近）。

#### 2.3.4 浅色板：只换翡翠

浅色板**不是**第二次生成，而是一次**同像素重投影**：alpha 通道原样复制；灰像素原样复制
（`0x72` 上限让它天然是"深墨画在白纸上"）；只有翡翠像素被重映射到色相 155°、亮度 `0x50`
以内的暗翡翠。这条"只换一种颜色"的规则让两张板不可能漂移，也让 A7 可断言。

#### 2.3.5 `open-graph.jpg` 与 `closing-band.png`

- `open-graph.jpg` 保持 **1200×630 JPEG**、`≤ 180 KB`：分享卡是**不在页面上**的图，它需要
  绝对不透明（多数聊天客户端会把透明区渲染成黑或白，不可控）。它改为**用新的首屏 alpha 板
  合成到一个 token 化的深石墨径向渐变上**（`#171717` → `#121212`，不是纯黑），品牌标仍贴
  `(72,72)` 96×96。这样它和首屏同源，但不违反"页面上没有黑底"的规则——它不在页面上。
- `closing-band.png` 是 **2400×900 alpha PNG**，替代 `closing-band.jpg`。旧的
  `design/ai/unsplash-closing-band.jpg` 与 `landing-hero-v2.png` 的裁切路径**一并退役**，
  `BAND_FALLBACK_MASTER` 从"回落到照片"改成"回落到纯透明带 + 只留 CSS 光晕"（绝不产出黑条）。

### 2.4 美术层：两张新母版（GPT-IMAGE）

生成通道与既有先例完全一致：**codex CLI 内置 `image_gen`**，一图一提示词，提示词与母版一起
提交到 `design/ai/`，构建脚本离线重建。执行形态（实现节点照抄）：

```bash
# 长任务：background: true 起，再 job_wait；一次约 1~2 分钟
codex exec --skip-git-repo-check -C "F:/TMP-PROJECTS/aragon-router/design/ai" \
  -o last-message-loop.md - < landing-loop-v3.txt
```

提示词**全文**见附录 A。两条共同硬约束写进提示词正文，而不是"心里想着"：

1. **纯白背景（`#FFFFFF`）、无投影、无渐变场、无暗角**——这是 `knockout_flat_field` 能干净
   工作的前提；
2. **只允许两族颜色**：中性灰（石墨）与翡翠绿（`#3ecf8e` 一族），**禁止**蓝、青、橙、紫、
   暖黄；**禁止任何文字、字母、数字、logo、水印、签名**。

母版登记规则（沿用 P1-7 的教训）：**母版尺寸以生图实测原生尺寸为准并登记实测值**；
提示词里的 `2560×1600` 是请求，不是承诺；**任何情况下不得放大母版**，发布尺寸必须
`≤ 母版尺寸`（`assets.test.ts` 的既有断言保留，映射表扩到新母版）。

### 2.5 样式层

#### 2.5.1 拆舞台

| 文件 | 改前 | 改后 |
| --- | --- | --- |
| `LandingHero.tsx` | `<div class="relative overflow-hidden rounded-card border border-border shadow-pop">` 包 `img` | 直接用 `ThemedImage`，**无** `border` / `shadow-pop` / `bg-*`；外层 `figure` 保留 `relative` 供叠层定位 |
| `LandingHexagon.tsx` | `overflow-hidden rounded-card border border-border bg-surface shadow-pop` | 同上去壳；图注 `<ul>` 与 `landing.hexagon.seams` 那段不动 |
| `LandingRsi.tsx` | `w-full rounded-card border border-border` | 去壳；`lg:sticky` 逻辑不动 |
| `LandingProof.tsx` | 黑舞台 + 三个圆点窗口条 | 保留窗口条（`bg-surface` + `border-border`），但**去掉 `shadow-pop`**，截图本身不动 |
| `LandingClosing.tsx` | `opacity-70` 全幅遮罩 | `opacity-50` + `mask-image`（§2.5.3） |

`ThemedImage` 的文档注释必须重写：原文解释"为什么黑底图需要浅色板"，现在解释"两片都是
alpha 板，浅色板只换翡翠"。`lightPlateSrc()` 的派生规则**不变**（`-on-light` 插在后缀前），
因此文件命名全部可预测、无新增约定。

#### 2.5.2 呼吸光（需求 7）

两层，都在 `<h1>` 所在的**左列**容器里，都是 `aria-hidden="true"` +
`pointer-events-none` + `absolute inset-0`（**不得**含任何布局属性，AC-161 的既有正则原样生效）。

**前置改造（P1-2，必须有）**：那层左列容器现在是 `LandingHero.tsx:50` 的裸 `<div>`，**没有
`relative`**。两个 `absolute inset-0` 层若直接塞进去，会向上找到最近的定位祖先——`:46` 那个
`relative` 的整块栅格——把光铺满整个 hero（含右列插画），尺度就变了。所以左列容器必须先改成
`<div className="relative">`。注意 `LAYOUT_UTILITY` 正则（`structure.test.ts:409-413`）只检查
**叠层标签自身**的 `className`，给父容器加 `relative` 不触发 AC-173。

```tsx
{/* 左列容器：呼吸层的定位宿主 + 层叠上下文，两个都不能省。 */}
<div className="relative isolate">
  <h1 id="hero-title" /* …不变… */ />

  {/* 层一：主呼吸。10s 一个来回，明暗起伏，尺度极缓。 */}
  <div aria-hidden="true"
       className="hero-aura animate-aura-breathe pointer-events-none absolute inset-0 -z-10" />
  {/* 层二：漂移。18s，横向 ±3%，让两层相位错开，避免"整体一起闪"。 */}
  <div aria-hidden="true"
       className="hero-aura-drift animate-aura-drift pointer-events-none absolute inset-0 -z-10" />

  <p /* 副标题…不变… */ />
</div>
```

**上面这段是唯一权威版本，照抄即可**——三个细节缺一不可，理由分别如下：

- `relative`：叠层是 `absolute`，需要定位宿主。省了它，最近的有定位祖先会变成
  `LandingHero.tsx:46` 那块 `relative` 的整个栅格，光会铺满 hero（含右列插画）而不只是标题块。
- `isolate` + `-z-10`：两个 `div` 有定位，而 `<h1>` 与副标题是普通流内元素，CSS 绘制顺序里
  **定位元素盖在流内文字之上**。省了它们，柔光会糊在标题上而不是"背后"；只加 `-z-10` 而不加
  `isolate`，负层级会沉到页面 `--bg` 之下，两层一起消失。
- 都不在 `LAYOUT_UTILITY` 正则里（`structure.test.ts:409-413` 只匹配宽高、边距、
  `flex`/`grid`/`static`/`relative`），所以 AC-173 仍然绿——注意正则里的 `relative` 只作用在
  **叠层标签自身**，父容器上的 `relative` 不受它约束。

关键帧（写进 `tailwind.config.ts` 的 `keyframes`，`globals.css` 仍然**零** `@keyframes`）：

```ts
'aura-breathe': {
  '0%, 100%': { opacity: '0.35', transform: 'scale(0.92)' },
  '50%': { opacity: '0.75', transform: 'scale(1.06)' },
},
'aura-drift': {
  '0%, 100%': { opacity: '0.30', transform: 'translateX(-3%)' },
  '50%': { opacity: '0.55', transform: 'translateX(3%)' },
},
```

```ts
animation: {
  // `both` 是必须的，理由见下方 reduced-motion 段：缺了它，reduced-motion 会把层停在 opacity:1。
  'aura-breathe': 'aura-breathe 10000ms ease-in-out infinite both',
  'aura-drift': 'aura-drift 18000ms ease-in-out infinite both',
},
```

画笔规则（写进 `globals.css` 的 `@layer components`，**必须**用 token，且必须有 `background:`
否则 AC-161 的"每个叠层类都要有画笔规则"会红）：

```css
.hero-aura {
  background: radial-gradient(46% 42% at 28% 38%, var(--brand-soft), transparent 72%);
}
.hero-aura-drift {
  background: radial-gradient(58% 50% at 62% 62%, var(--brand-soft), transparent 76%);
}
```

**为什么这里没有 `mix-blend-mode: screen`（P1-1，关键）**：既有的 `.animate-seam-sweep` 与
`.animate-plate-glint` 都用 `screen`，但那两层叠在**深色甲片图**上，`screen` 在暗底上做加法是对的。
呼吸层叠在**页面背景**上，而浅色主题的 `--bg` 是 `#ffffff`、`--brand-soft` 是
`rgba(10,116,72,0.1)`：`screen` 的公式 `1-(1-a)(1-b)` 在 `b=1` 时**恒等于 1**——纯白底上
`screen` 不改变任何像素，呼吸光在浅色主题下将**完全不可见**，需求 7 静默失效一半。
所以这两条规则**只写 `background`，不写混合模式**，用普通 `normal` 合成；`--brand-soft` 自带
12% / 10% 的 alpha，在两种背景上都是"一层淡淡的翡翠雾"，正是要的效果。

> ⚠️ **上面这段不是最终版本**——它还差一行兜底 `opacity`。请以本节末尾（reduced-motion 段之后）
> 那个**带 `opacity` 的 CSS 块为唯一权威版本**，两处不要各写一半。

**为什么是两层而不是一层**：单层呼吸在任何 6s 以上的周期里都会被读成"页面在闪"。两层用
10s / 18s 的**互质比**（10 与 18 的最小公倍数 90s），叠加后的亮度包络在 90 秒内不会重复，
观感像"呼吸"而不是"脉冲"——这是顶级产品页的常规做法（Stripe / Linear 的环境光），也是本轮
"顶级"这条需求唯一能落实成代码的地方。

**reduced-motion（P1-3，改过错的地方）**：既有 `@media (prefers-reduced-motion: reduce)`
（`globals.css:389-404`）把 `animation-duration` 压到 `0.001ms`、`animation-delay` 压到
`0.001ms`、`animation-iteration-count` 压到 `1`。这意味着动画**会瞬间跑完然后结束**——此时
元素回到**基础样式**，而不是停在某一帧。所以终态取决于两件事：

1. **必须有 `both`**（`animation-fill-mode: both`）。没有它，结束后 `fill: none`，元素回落到
   `.hero-aura` 自身声明的样式，而那条规则**没有 `opacity`** → 默认 `opacity: 1`，一层满强度
   的径向光糊在标题上。补上 `both` 之后终态锁在 100% 帧 = `opacity: 0.35` / `0.30`。
   （注意：现有 `breathe` 简写同样没有 `both`，见 `tailwind.config.ts:182`——那是既有行为，
   本轮**不**去改它，只保证新增的两条是对的。）
2. **基础样式仍然要显式写一个 `opacity`**，作为"动画被浏览器彻底禁用"（如扩展、`animation: none`）
   时的兜底。因此两条画笔规则各补一行 `opacity`，值与关键帧 100% 帧一致。

```css
.hero-aura {
  background: radial-gradient(46% 42% at 28% 38%, var(--brand-soft), transparent 72%);
  opacity: 0.35; /* 兜底：动画被完全禁用时的终态，与 100% 关键帧一致。 */
}
.hero-aura-drift {
  background: radial-gradient(58% 50% at 62% 62%, var(--brand-soft), transparent 76%);
  opacity: 0.3;
}
```

**不新增任何媒介查询**：`both` + 基础 `opacity` 已经让 reduced-motion 落在"两层静止的柔光"，
可读性不受影响（最大 0.35 × 12% alpha 的翡翠雾，不遮挡文字对比度）。

#### 2.5.3 收尾带遮罩（需求 1 + 4）

```tsx
<img src="/landing/closing-band.png" width={2400} height={900} loading="lazy" decoding="async"
     alt={t('landing.closing.imageAlt')}
     className="absolute inset-0 h-full w-full object-cover
       [mask-image:linear-gradient(180deg,transparent_0%,black_26%,black_62%,transparent_100%)]" />
<div aria-hidden="true" className="absolute inset-0 bg-bg opacity-50" />
```

- `mask-image` 让**文字区（26%–62%）之外**的光带淡出，文字实际坐在 `--bg` 上；
- 遮罩从 `opacity-70` 降到 `opacity-50`：因为底图不再是"亮到 241/255 的照片"，而是 alpha 柔光带，
  50% 足以压住，且能把光带留下来（`opacity-70` 会把它压成一层灰雾）；
- 既有 AC-122 断言（`bg-bg opacity-70`）**必须改**为 `bg-bg opacity-50`，并新增 `mask-image` 断言。

**必须删除第二条渐变层（P2-4）**：`LandingClosing.tsx:54-58` 现在还有一层
`bg-[linear-gradient(180deg,var(--bg)_0%,transparent_22%,transparent_78%,var(--bg)_100%)]`。
它和新的 `mask-image` 做的是同一件事（上下缘淡出），两条同时存在会把淡出**叠两次**，
中间透明区被压窄、光带变细，视觉上比 v1 更糟。改造后该 `<div>` **整块删除**，
`mask-image` 全面接管上下缘过渡。改造后的收尾带只有三层：

```
<img>（alpha 光带 + mask-image） → <div class="bg-bg opacity-50"> → <div class="relative">文字</div>
```

### 2.6 文案层

#### 2.6.1 披露去水印（需求 2）

- **删除**：标题旁的胶囊 `<span>`（`ILLUSTRATIVE_BADGE` / `MEASURED_BADGE` 两个常量整块删除，
  `section.measured` 不再用于颜色）；
- **删除**：`landing.benchmarks.method.illustrative` 整句（"图上数值用于展示版式，不是实测结果；…"）；
- **新增**：坐标轴下方一行 `text-2xs text-muted` 的**出处短标签**，取值由 view model 决定：

  | 数据状态 | `sourceKey` | 文案（zh / en） |
  | --- | --- | --- |
  | `illustrative` | `landing.benchmarks.source.reference` | `参考值` / `Reference values` |
  | `measured` | `landing.benchmarks.source.measured` | `实测值` / `Measured` |

- `landing.benchmarks.method.measured`（"`{date}` 实测，`{harness}`，每项基准 `{samples}` 次运行。"）
  **保留**，只在 `measured` 状态下渲染，紧跟在短标签之后。未实测时它不渲染——**不能**出现
  "参考值 + 一堆空的实测参数"这种半成品。

**诚实性论证（给评审看）**：删掉的是**语气**（"示意 / 不是实测"的道歉），保留的是**语义**
（这组数字不是本产品实测）。「参考值」是四字、无叹号、无免责腔，读起来是一句陈述而不是一句
免责声明；同时它**仍然由数据算出**，组件无法把 `illustrative` 说成 `measured`——AC-132 的机制
（`LandingBenchmarks.tsx` 不得出现四个键名字面量）原样保留，只把断言对象从 `badgeKey` 换成
`sourceKey`。**被否决的替代方案**：直接删掉整个数字区块——那会同时删掉用户上一轮明确要求的
"基准对比"，属于用删功能解决文案问题，不接受。

#### 2.6.2 公司署名（需求 6）

- 专有名词 **不放字典**（`i18n-dictionary.test.ts` 会拒绝"中英同值"的键）。新增常量：

  ```ts
  /** 公司署名。专有名词，两种语言相同，因此放常量不放字典（见 copy.test 的键规则）。 */
  export const COMPANY = {
    name: 'Aragon AI Team',
    /** ISO 3166 二级行政区，用于 `<address>` 的语义与将来的结构化数据。 */
    region: 'New York, United States',
  } as const;
  ```

- 新增一个**可翻译**的键：`landing.footer.hq` = `总部位于纽约` / `Headquartered in New York`。
- 页脚底栏结构（底栏原本放的是技术栈行 + 语言切换）：

  ```tsx
  <p className="text-2xs text-muted">
    <span className="text-text">{COMPANY.name}</span>
    <span aria-hidden="true" className="mx-2 text-border-strong">·</span>
    {t('landing.footer.hq')}
  </p>
  ```

  `©` 年份**不写**：写死会过期，动态取年份会让服务端与客户端不一致（本项目不做）
  且落地页是纯服务端组件，取 `new Date()` 会破坏缓存假设。署名只写公司与总部。

#### 2.6.3 技术栈行下线（需求 5）

- 删除 `LandingFooter.tsx:61` 的 `<p>{t('landing.footer.builtWith')}</p>`；
- 删除字典键 `landing.footer.builtWith`（两语言各一条）；
- 底栏此时只剩两样：署名（左）+ 语言切换（右，`sm:ml-auto` 不动）。
- **`AC-118` 的"一个进程"事实不变**：`FACTS` 里 `process: 1` 仍在 `#proof` 里展示，
  删掉的只是页脚那一句**技术栈自述**。这一点必须写清楚，否则实现节点会误删 `FACTS`。

### 2.7 实现节点的操作序列（按序，不可跳步）

1. **出母版**：`design/ai/landing-loop-v3.txt` 与 `landing-ribbon-v1.txt` 落盘 → `codex exec`
   各跑一次 → 母版 PNG 落到 `design/ai/`（background + `job_wait`；一次 1–2 分钟）。
2. **改流水线**：`design/build-landing-assets.py` 加 `knockout_dark_field` /
   `knockout_flat_field` / `clamp_ink_neutral` / `assert_alpha_contract`，改 `ASSETS` 表（§5.5），
   改 `render_rendered` 与 `render_closing_band` 的调用位。
3. **重建资产**：`python design/build-landing-assets.py` → 七张 PNG + 一张 JPEG 全部重写；
   `python design/build-landing-assets.py --check-only` 必须退出 0。
4. **改组件**：`ThemedImage` 文档 → 五个 landing 组件（拆舞台 / 呼吸层 / 收尾带 mask / 页脚署名）。
5. **改配置**：`tailwind.config.ts` 两组关键帧 + 两条 animation；`globals.css` 两条画笔规则。
6. **改字典**：`en/landing.ts` 与 `zh-CN/landing.ts` 按 §5.3 的删除 4 / 新增 3 / 改写 4 执行，
   两语言键集合必须逐键相等。
7. **改测试**：§6 的六个文件。
8. **闸门**：`npm run typecheck` → `npm test` → `npm run build`，三条全绿才算完成。
9. **走查**：五宽度 × 深/浅 × 中/英 + reduced-motion + 无 JS，截图落
   `docs/plans/landing-artwork-polish/verify/`（**实现节点**产出，本文不产出）。

---

## 3. 文件 / 模块改动表

| # | 文件 | 动作 | 意图（一行） |
| --- | --- | --- | --- |
| 1 | `design/build-landing-assets.py` | 改 | 新增 alpha 敲除三段 + 亮度收口 + A1–A7 断言；`ASSETS` 换成八项；收尾带改 PNG |
| 2 | `design/ai/landing-loop-v3.txt` | 新增 | 回路图重绘提示词（附录 A.1 全文） |
| 3 | `design/ai/landing-loop-v3.png` | 新增 | 回路图新母版（生图原生尺寸） |
| 4 | `design/ai/landing-ribbon-v1.txt` | 新增 | 收尾带重绘提示词（附录 A.2 全文） |
| 5 | `design/ai/landing-ribbon-v1.png` | 新增 | 收尾带新母版（生图原生尺寸） |
| 6 | `public/landing/hero-evolution.png` | 重写 | 首屏主视觉，alpha 板（深色页面用） |
| 7 | `public/landing/hero-evolution-on-light.png` | 新增 | 同上，翡翠换暗翡翠（浅色页面用） |
| 8 | `public/landing/rsi-forge.png` | 重写 | 三联图，alpha 板 |
| 9 | `public/landing/rsi-forge-on-light.png` | 新增 | 三联图浅色板 |
| 10 | `public/landing/rsi-loop.png` | 重写 | 回路图（新母版），alpha 板 |
| 11 | `public/landing/rsi-loop-on-light.png` | 重写 | 回路图浅色板（新母版） |
| 12 | `public/landing/closing-band.png` | 新增 | 收尾带 alpha 图（替代 `.jpg`） |
| 13 | `public/landing/closing-band.jpg` | 删除 | 被 #12 取代 |
| 14 | `public/landing/open-graph.jpg` | 重写 | 分享卡，从新首屏 alpha 板合成到石墨径向渐变上 |
| 15 | `public/landing/CREDITS.md` | 改 | 登记两张新母版与提示词路径、淘汰项、逐文件契约 |
| 16 | `src/components/landing/ThemedImage.tsx` | 改 | 文档重写为"两片 alpha 板"；**接口不变** |
| 17 | `src/components/landing/LandingHero.tsx` | 改 | 拆舞台；改用 `ThemedImage`；加两层呼吸叠层 |
| 18 | `src/components/landing/LandingHexagon.tsx` | 改 | 拆舞台；改用 `ThemedImage` |
| 19 | `src/components/landing/LandingRsi.tsx` | 改 | 拆舞台（`ThemedImage` 已用） |
| 20 | `src/components/landing/LandingClosing.tsx` | 改 | `closing-band.png` + `mask-image` + `opacity-50`；重写顶部注释 |
| 21 | `src/components/landing/LandingProof.tsx` | 改 | 去 `shadow-pop`，画框改 `bg-surface` 标题条（截图本身不动） |
| 22 | `src/components/landing/LandingBenchmarks.tsx` | 改 | 删胶囊徽标；改动效，渲染 `section.sourceKey` 短标签 |
| 23 | `src/components/landing/LandingFooter.tsx` | 改 | 删技术栈行；加署名行；改写"没有公司署名"的旧注释 |
| 24 | `src/components/landing/landing-benchmark-view.ts` | 改 | `badgeKey` → `sourceKey`；删 `BADGE_KEY` 表；`METHOD_KEY` 收缩为只剩 `measured` 一支；**保留 `measured: boolean` 字段**（只停止用于配色，不删字段） |
| 25 | `src/components/landing/landing-content.ts` | 改 | 新增 `COMPANY`；删 `MEASURED_BADGE`/`ILLUSTRATIVE_BADGE`（在 `LandingBenchmarks` 内） |
| 26 | `tailwind.config.ts` | 改 | 新增 `aura-breathe` / `aura-drift` 关键帧与 `animation` 两条 |
| 27 | `src/app/globals.css` | 改 | 新增 `.hero-aura` / `.hero-aura-drift` 两条画笔规则 |
| 28 | `src/i18n/messages/en/landing.ts` | 改 | 删 4 键、增 3 键、改写 4 条 alt |
| 29 | `src/i18n/messages/zh-CN/landing.ts` | 改 | 同上，键集合逐键对齐 |
| 30 | `tests/unit/landing/assets.test.ts` | 改 | alpha 契约、`BUDGET` 八项、type 6 解码、eager 预算 |
| 31 | `tests/unit/landing/structure.test.ts` | 改 | `ALLOWED`/`OWNER` 扩到 8；舞台断言反转；叠层画笔断言扩到 4 个类 |
| 32 | `tests/unit/landing/copy.test.ts` | 改 | 129 → **128**；新增"页脚不再出现技术栈句"断言 |
| 33 | `tests/unit/landing/benchmarks.test.ts` | 改 | `badgeKey` → `sourceKey`；披露不可绕过断言换对象 |
| 34 | `tests/ui/landing-showcase.test.tsx` | 改 | 不再断言徽标文案；断言短标签由 view model 给出 |
| 35 | `README.md` | 改 | §19.1/§19.3/§19.4 表格与资产表同步（**实现节点**做，本文只登记） |

> 只新增 **10 个**文件（4 个母版/提示词 + 3 张 `-on-light` + `closing-band.png` + 2 张新母版）
> 与 **0 个**新测试文件。`spec.md` 与 `verify/` 属文档，不计入上表。

---

## 4. 接口设计

本项目落地页**没有** REST / WebSocket / CLI 对外接口（`README §19.4` 明确"不加接口"）。
本轮接口只有三类：TypeScript 形状、CSS 类名契约、Python 构建函数。三者都必须逐字实现。

### 4.1 TypeScript

```ts
/** 一张 alpha 板：深浅主题各一片，文件名靠 `lightPlateSrc` 派生。 */
export interface ThemedImageProps {
  /** 深色页面用片的 `src`；浅色片由 `lightPlateSrc` 派生，命名规则不变。 */
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
  readonly sizes?: string;
  /** 只有首屏 eager；其余全部 lazy。 */
  readonly loading: 'eager' | 'lazy';
  readonly fetchPriority?: 'high';
  /** 只允许排版类名，**不得**含 border / shadow / bg（见 AC-176）。 */
  readonly className?: string;
}
```

```ts
/** 基准区出处：由数据状态决定，组件不得命名其键。 */
export interface BenchmarkSection {
  readonly titleKey: MessageKey;
  readonly titleParams: MessageParams;
  /**
   * 实测态才有的实测出处句（`method.measured`）；**未实测时为 `null`**。
   *
   * P1-4：v1 把它写成非可选 `MessageKey`，但 §5.3 同时删掉了 `method.illustrative` 这个键。
   * `MessageKey = keyof typeof en`（`src/i18n/types.ts:38`），键不存在之后
   * `METHOD_KEY: Record<BenchmarkPublishState, MessageKey>` 在 `illustrative` 分支上**取不到
   * 任何合法值**，编译期必红。改成可空之后，「未实测就完全没有这句话」由类型本身表达，
   * 比运行期用一个空字符串糊过去更诚实。
   */
  readonly methodKey: MessageKey | null;
  /** 与 `methodKey` 同生共死：`measured` 时是 `{date, harness, samples}`，否则 `null`。 */
  readonly methodParams: MessageParams | null;
  /** 新增：替换原来的 `badgeKey`。`source.reference` | `source.measured`。 */
  readonly sourceKey: MessageKey;
  readonly chart: BenchmarkChartView;
  readonly table: BenchmarkTableView;
}
```

`METHOD_KEY` 表随之收缩为只剩一支（`landing-benchmark-view.ts:43-46`）：

```ts
/** 未实测时不渲染实测句，因此表里只有 `measured` 一支。 */
const METHOD_KEY: Partial<Record<BenchmarkPublishState, MessageKey>> = {
  measured: 'landing.benchmarks.method.measured',
};
```

构造点（`:275-277`）改为直接取该表的可选值，不测态自然是 `undefined → null`：

```ts
methodKey: METHOD_KEY[state] ?? null,
methodParams: state === 'measured' ? methodParams(input, state) : null,
```

`LandingBenchmarks.tsx` 的渲染点（现 `:104` 那一行）改成条件渲染——**`sourceKey` 短标签永远渲染，
`method.measured` 只在有值时才出现**：

```tsx
<p className="mt-1 text-2xs text-muted">{t(section.sourceKey)}</p>
{section.methodKey !== null ? <p className="mt-1">{t(section.methodKey, section.methodParams ?? {})}</p> : null}
```

```ts
/** 公司署名。专有名词进常量，可翻译的句子进字典。 */
export const COMPANY = { name: 'Aragon AI Team', region: 'New York, United States' } as const;
```

`highDensitySrc` **删除**：alpha 化的渲染板不再出 `@2x`（放大只花预算、不加细节，且会破坏
A4 的 `0x72` 上限与 A6 的纹理计数）。`lightPlateSrc` 的 `@2x` 分支随之删除，`ThemedImage`
内部对 `srcSet` 的处理一并移除——**这是接口的净简化**，不是遗漏。

### 4.2 CSS 类名契约

| 类名 | 所有者 | 必须含 | 禁止含 |
| --- | --- | --- | --- |
| `hero-aura` | `globals.css` | `background:` + `mix-blend-mode: screen` | 任何字面色值（只用 `var(--brand-soft)`） |
| `hero-aura-drift` | `globals.css` | 同上，不同角度/尺寸 | 同上 |
| `animate-aura-breathe` | `LandingHero.tsx` 独占 | — | 任何布局属性 |
| `animate-aura-drift` | `LandingHero.tsx` 独占 | — | 任何布局属性 |

### 4.3 Python 构建接口

```python
def knockout_dark_field(image: Image.Image) -> Image.Image: ...
def knockout_flat_field(image: Image.Image, tolerance: int = 18,
                        feather: float = 1.5) -> Image.Image: ...
def clamp_ink_neutral(image: Image.Image, ceiling: int = INK_CEILING) -> Image.Image: ...
def assert_alpha_contract(image: Image.Image, label: str, plate: str) -> None: ...
```

> **`clamp_ink_neutral` 的缺省值是 `INK_CEILING`（= `0x70`），不是 `0x72`（P1-7）**。
> v1 写的是 `ceiling: int = 0x72` 并称它"已有 `INK_CEILING` 常量"，把两个不同的数当成了一个：
> `INK_CEILING = PLATES["dark"]["bg"][0] + NEUTRAL_LUMINANCE_ABOVE_BG - 2 = 0x12 + 0x60 - 2 = 0x70`
> （`build-landing-assets.py:174`），而 `0x72` 是 `neutral_in_range` 用的调色板上限（`:167` / `:352`）。
> 差这 2 个字节正是留给 LANCZOS 重采样涟漪的余量——钳到 `0x72` 会让重采样后的边略微越界。
> 所以签名直接引用常量名（`INK_CEILING`），**不写字面量**，实现节点照抄即可。

`assert_alpha_contract` 的 `plate` 取 `"dark" | "light"`，A7 按它切换亮度方向。失败抛
`AssetError`，消息必须包含文件名、违反的规则编号、以及首个越界像素的坐标与 RGBA
（沿用现有 `AssetError` 的风格：能定位、能复现）。

### 4.4 命令

```bash
python design/build-landing-assets.py                # 重建八张位图
python design/build-landing-assets.py --check-only   # 只断言，不写盘
npm run typecheck && npm test && npm run build       # 三道闸门（分三次跑，勿用 && 串联）
```

---

## 5. 数据模型

落地页**没有数据库**（`src/app/page.tsx` 明确零 `fetch`、零 `db`）。本节的"数据模型"是
**内存形状 + 字典键预算 + 资产表**三份，都是编译期或构建期可校验的。

### 5.1 资产共用的像素模型（新增）

```ts
/** A1–A7 的内存形状：一张 alpha 板可被这些量完整描述。 */
interface AlphaPlateStats {
  readonly width: number;
  readonly height: number;
  readonly colourType: 6;
  readonly interlaced: false;
  /** A2：八个周界探针的 alpha，必须全 0。 */
  readonly perimeterAlpha: readonly [number, number, number, number, number, number, number, number];
  /** A5：alpha>0 的像素占比，必须落在 0.08..0.70。 */
  readonly coverage: number;
  /** A6：翡翠像素计数（极差 > 24），必须 > 5000。 */
  readonly jadePixels: number;
  /** A6：亮灰像素计数（灰且 max > 0x60），必须 > 1000。 */
  readonly litNeutralPixels: number;
}
```

### 5.2 状态机（基准出处）

```
provenance.status  ──┬─ 'illustrative' ─→ sourceKey = source.reference   （短标签「参考值」）
                     │                     methodKey 不渲染
                     └─ 'measured'     ─→ sourceKey = source.measured    （短标签「实测值」）
                                           methodKey  = method.measured  （带 date/harness/samples）
```

`publishStateOf` 与 `assertMeasuredLedgers` **一行不改**：状态仍由"每个被引用的出处都 measured"
决定，实测账本缺失仍然报错。

### 5.3 字典键预算（`landing` 命名空间 129 → **128**）

| 动作 | 键 | 中文值（新） | 说明 |
| --- | --- | --- | --- |
| 删除 | `landing.benchmarks.badge.measured` | — | 胶囊不再显示 |
| 删除 | `landing.benchmarks.badge.illustrative` | — | 同上（用户点名要删） |
| 删除 | `landing.benchmarks.method.illustrative` | — | 那句"图上数值用于展示版式…" |
| 删除 | `landing.footer.builtWith` | — | 技术栈行（用户点名要删） |
| 新增 | `landing.benchmarks.source.measured` | `实测值` | 短标签 |
| 新增 | `landing.benchmarks.source.reference` | `参考值` | 短标签 |
| 新增 | `landing.footer.hq` | `总部位于纽约` | 可翻译，含汉字 |
| 改写 | `landing.hero.imageAlt` | 描述**透明背景**上的机器人（无"石墨底"字样） | 值变，键不变 |
| 改写 | `landing.hexagon.illustration.alt` | 同上，去掉"石墨底" | 值变，键不变 |
| 改写 | `landing.rsi.imageAlt` | 描述新回路图（四槽环形 + 抬起的右上槽） | 值变，键不变 |
| 改写 | `landing.closing.imageAlt` | 描述新柔光带（不再是"石墨板局部"） | 值变，键不变 |

算术校验：`129 − 4 + 3 = 128 ≤ 140`（`copy.test.ts` 的预算上限）。三条新键都有真实渲染点
（`LandingBenchmarks.tsx` 的短标签、`LandingFooter.tsx` 的署名行），否则 AC-114 的"无死键"会红。

### 5.4 署名数据

| 字段 | 值 | 语言 | 存放 |
| --- | --- | --- | --- |
| `COMPANY.name` | `Aragon AI Team` | 两种语言相同 | `landing-content.ts` 常量 |
| `COMPANY.region` | `New York, United States` | 两种语言相同 | 同上 |
| `landing.footer.hq` | `总部位于纽约` / `Headquartered in New York` | 可翻译 | 字典 |

### 5.5 资产表（八张，`ASSETS` 契约）

| # | 文件 | 尺寸 | 预算 | 母版 | 板 | 主题 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `hero-evolution.png` | 1440×900 | 220 KB | `landing-warrior-hero-v1.png` | dark | 深色页面 |
| 2 | `hero-evolution-on-light.png` | 1440×900 | 220 KB | 同上 | light | 浅色页面 |
| 3 | `rsi-forge.png` | 1600×800 | 230 KB | `landing-warrior-forge-v1.png` | dark | 深色页面 |
| 4 | `rsi-forge-on-light.png` | 1600×800 | 230 KB | 同上 | light | 浅色页面 |
| 5 | `rsi-loop.png` | 1200×800 | 110 KB | `landing-loop-v3.png`（新） | dark | 深色页面 |
| 6 | `rsi-loop-on-light.png` | 1200×800 | 110 KB | 同上 | light | 浅色页面 |
| 7 | `closing-band.png` | 2400×900 | 200 KB | `landing-ribbon-v1.png`（新） | dark | **两主题共用**（单层光带） |
| 8 | `open-graph.jpg` | 1200×630 | 180 KB | 1 号板 + 石墨径向 | 不透明 | 分享卡 |

- 首屏发布尺寸从 1536×960 降到 **1440×900**：两张 eager 板同时下发，省下 12% 像素而肉眼无损。
  **论证基准（P2-3 更正）**：首屏图位于 `lg` 栅格的**右列**，该列宽是
  `minmax(0, 36rem)`（`LandingHero.tsx:48`，即 ≤576 CSS px），不是整页 1152px 内容宽。
  所以 1440 宽相对真实渲染尺寸是 **≈2.5×**（而非 v1 写的 ≈1.25×），对 2× DPR 屏仍然够用，
  降到 1440 的安全边际比原论证更大——结论不变，理由已改对。母版 1586×992 ≥ 1440×900 ✓。
  后续若要再推别的图的尺寸，请按"该图实际的 CSS 渲染宽度"，不要按页面内容宽。
- 总计上限 **1.5 MB**（`assets.test.ts` 断言）；`closing-band.png` 只对深色板取一份：它是
  柔光带而非主体，`opacity-50` 的 `--bg` 遮罩在两种主题下都能把它压到可读。
- **首屏 eager 预算**：`1 号 + 2 号 ≤ 480 KB`（两张都 eager，因为它们都要在首屏可用；
  `ThemedImage` 的既有行为是两片都下载，这个事实必须在测试里被显式预算化，而不是假装不存在）。

---

## 6. 测试与验收标准

编号续 `structure.test.ts` 最大号 AC-162，本轮 **AC-163** 起。每条都可机器判定。

### 6.1 资产（`tests/unit/landing/assets.test.ts`）

| AC | 断言 | 方式 |
| --- | --- | --- |
| **AC-163** | 八张位图存在，磁盘集合 == `BUDGET` 键集合，无孤儿 | 文件名集合相等 |
| **AC-164** | 七张 PNG 的 `colourType == 6`、非交错、尺寸精确 | IHDR |
| **AC-165** | 五张插画 + 收尾带的**八个周界探针 alpha 全为 0** | 解码后逐点 |
| **AC-166** | A4：**`alpha ≥ 32`** 的像素是"灰且 `max ≤ 0x72`"或"色相 140–165" | 逐像素，首个越界即失败并打印 RGBA |
| **AC-167** | A5/A6：覆盖率与两个计数落在 **`ASSET_BOUNDS` 表**给的区间内（见下方说明） | 按资产查表计数 |
| **AC-168** | A7：深色板翡翠 `max ≥ 0xA0`，浅色板翡翠 `max ≤ 0x50` | 按文件名分支 |
| **AC-169** | 首屏两张 eager 板合计 ≤ 480 KB；八张总计 < 1.5 MB | `statSync` 累加 |
| **AC-170** | 每张发布尺寸 ≤ 其母版尺寸（映射表扩到新母版） | IHDR 对比 |
| **AC-171** | 既有"守卫没睡着"反例保留并扩到 alpha：把某像素 alpha 置 255 且填 `#ff0000` 必须被判失败 | 纯函数调用 |

**AC-167 的区间必须逐资产给（P2-5）**，不能用一套全局数字：

```ts
/**
 * A5 / A6 的逐资产阈值。v1 用全局 "8%–70% 覆盖率、翡翠 > 5000" 一套数字，
 * 但两张新图的性质完全不同：`closing-band.png` 是大量留白的柔光带，
 * `rsi-loop.png` 是稀疏线稿（覆盖率天然很低）。统一阈值会把诚实输出判死。
 */
const ASSET_BOUNDS = {
  'hero-evolution.png':      { coverage: [0.15, 0.70], jade: 8000, litNeutral: 2000 },
  'rsi-forge.png':           { coverage: [0.15, 0.70], jade: 8000, litNeutral: 2000 },
  'rsi-loop.png':            { coverage: [0.05, 0.45], jade: 3000, litNeutral: 600 },
  'closing-band.png':        { coverage: [0.03, 0.60], jade: 1500, litNeutral: 400 },
} as const;
```

浅色板（`-on-light`）沿用同资产（去后缀）的 bounds。上表数值是**下限护栏**，
目的是"守卫没睡着"：真正的定值在第 3 步重建后用实测复核一次，落进 `CREDITS.md`；
若实测与表冲突，以实测为准并同步改表（与 AC-170 的"以实测为准"同一条纪律）。

解码器改造：`decodePng` 必须支持 `colourType === 6`（`stride = width * 4`），并按
`colourType` 返回 RGB 或 RGBA；`colourType === 2` 的旧路径**保留**（`open-graph` 之外
若将来有 RGB 板仍可复用）。**不允许**为了省事把 alpha 板转成 JPEG 再测——JPEG 的有损振铃
必然越出 A4，这是既有文档已经写过的坑。

### 6.2 结构（`tests/unit/landing/structure.test.ts`）

| AC | 断言 |
| --- | --- |
| **AC-172** | `ALLOWED` == 8 项 `animate-*`；`OWNER` 与 `ALLOWED` 键集合相等；每个类只出现在 OWNER 指定的那一个文件 |
| **AC-173** | 两个 `hero-aura*` 叠层都用 `ThemedImage` 之外的 `div`，且各自 `aria-hidden="true"`、`pointer-events-none`、`absolute inset-0`，且不含 `LAYOUT_UTILITY` 正则命中的类 |
| **AC-174** | 四个叠层类（`animate-seam-sweep`、`animate-plate-glint`、`hero-aura`、`hero-aura-drift`）在 `globals.css` 里**都有** `background:` 画笔规则 |
| **AC-175** | `globals.css` 仍然**零** `@keyframes`；`tailwind.config.ts` 含两组新关键帧与两条 animation，时长写死为 `10000ms` / `18000ms`，且两条简写都含 `both`；`.hero-aura` / `.hero-aura-drift` 各声明了兜底 `opacity`（0.35 / 0.3），并**不含** `mix-blend-mode` |
| **AC-176** | `LandingHero.tsx` / `LandingHexagon.tsx` / `LandingRsi.tsx` **不再**出现 `shadow-pop`，且插画的 `className` 不含 `border` / `bg-surface` |
| **AC-177** | `LandingClosing.tsx` 含 `bg-bg opacity-50`、`[mask-image:linear-gradient(180deg`、`/landing/closing-band.png`、`text-text`（lead 段落） |
| **AC-178** | `LandingFooter.tsx` 含 `COMPANY.name`、`t('landing.footer.hq')`，**不含** `landing.footer.builtWith` |

AC-176 的写法要注意：`LandingProof.tsx` 仍然允许 `rounded-card`（它是窗口画框），所以断言
按**文件名分组**，不要写成"四个文件都不许有 border"——那会把证据截图的画框一起禁掉。

### 6.3 文案（`tests/unit/landing/copy.test.ts`）

| AC | 断言 |
| --- | --- |
| **AC-179** | `KEYS.length === 128`（≤ 140 预算） |
| **AC-180** | 两语言键集合逐键相等；`Record<keyof typeof EnLanding, string>` 编译期保证；三条新键值都含汉字且不等于英文 |
| **AC-181** | 无死键：每个 `landing.*` 键仍以 `'key'` 字面量出现在页面源码中 |
| **AC-182** | `landing.footer.builtWith` 与两个 `badge.*` 键**不存在**于任一字典；页面源码中**不含** `Next.js 15 · TypeScript` 字面量 |
| **AC-183** | `COMPANY.name === 'Aragon AI Team'`，`COMPANY.region` 含 `New York`（常量不进字典） |

### 6.4 披露（`tests/unit/landing/benchmarks.test.ts` + `tests/ui/landing-showcase.test.tsx`）

| AC | 断言 |
| --- | --- |
| **AC-184** | 未实测时 `section.sourceKey === 'landing.benchmarks.source.reference'`、`methodParams` 为空对象；实测时 `sourceKey === '...source.measured'` 且 `methodParams` 含 date/harness/samples |
| **AC-185** | `LandingBenchmarks.tsx` 渲染 `t(section.sourceKey)`；且**不得**包含 `source.measured` / `source.reference` / `method.measured` 三个键名的字面量（机制原样保留，只换对象） |
| **AC-186** | 服务端标记里**不再出现**「示意数据」「Illustrative data」；出现「参考值」一次 |
| **AC-187** | 标题旁**没有** `rounded-sm px-2 py-0.5 text-xs font-medium` 这一组胶囊类名 |

### 6.5 回归护栏（必须继续绿，不允许放宽）

| AC | 内容 |
| --- | --- |
| AC-108 | 零 `fetch`、零 `@/lib/db`、恰好一个 `/api/` 字面量 |
| AC-109 / AC-143 | 一个 `h1`；每节一个 `h2`；五个锚点顺序不变 |
| AC-112 / AC-144 | 无第三方 URL；landing 源码**零字面色值**（新 CSS 画笔规则也必须只用 `var(--…)`） |
| AC-122 | token 颜色不得带 alpha 修饰；`opacity-*` 只能用默认刻度（50 在刻度上） |
| AC-125 | 无 >320px 的固定宽；表格仍横向滚动 |
| AC-135 / AC-138 | 动效不得藏内容；`data-reveal="static"` 初始态不变 |
| AC-153（旧号） | 白名单"恰好 N 项"语义保留（N 改 8，断言结构不变） |

### 6.6 手工验收（实现节点执行，证据落 `verify/`）

1. 五个宽度（320 / 390 / 768 / 1024 / 1440）× 深/浅主题：**插画四周看不到矩形边界**；
2. reduced-motion：呼吸层静止但可见，内容完整；
3. 禁用 JS：四张插画、短标签、署名全部可见（`ThemedImage` 两片都是 `<img>`，CSS 选一片）；
4. 键盘：页脚语言切换 `aria-pressed` 正确，署名行不在 tab 序里（它是文本）；
5. 网络面板：首屏两张 eager 板合计 ≤ 480 KB；页面零第三方请求。

---

## 7. 风险与缓解

| 编号 | 风险 | 概率 | 影响 | 缓解 |
| --- | --- | --- | --- | --- |
| R-1 | **alpha 敲除吃掉主体最暗的面**（石墨暗面 24–29，紧邻颗粒窗口 13–16，窗口取错就"缺角"） | 中 | 高 | 沿用已量过的 18/22 两常数（上一版 26 的错值有记录）；A5 覆盖率下限 8% 会在"敲太多"时报警；`--check-only` 之后人工在深浅两背景各看一眼 |
| R-2 | **浅色板上翡翠对比不足**（`#3ecf8e` 在白底 1.9:1） | 高（必然发生，若不换色） | 高 | A7 强制浅色板翡翠 `max ≤ 0x50`；`project_hue("light")` 写到 `#0a7448`；`contrast.test.ts` 已有 5.83:1 的锁 |
| R-3 | **近白高光让插画在白底上消失** | 中 | 中 | A4 的 `max ≤ 0x72` 硬钳；`clamp_ink_neutral` 只压中性；AC-166 逐像素判定 |
| R-4 | **两张 eager 板拖慢首屏** | 中 | 中 | 首屏降到 1440×900；AC-169 把 eager 预算钉成 480 KB；eager 只给首屏，其余 `lazy` |
| R-5 | **生图出来带伪文字 / 多余色相** | 中 | 高 | 提示词正文写死"无文字、仅灰 + 翡翠"（附录 A）；A4 逐像素挡色相；同色文字无法被色相规则抓到 → 人工 100%/400% 复核，截图留 `verify/` |
| R-6 | **母版尺寸低于发布尺寸**（生成器又一次只给 ~1600 宽） | 中 | 中 | 沿用 P1-7 规则：以实测原生尺寸登记，**不得放大**；AC-170 双向比对母版与发布尺寸 |
| R-7 | **收尾带遮罩改松导致文字对比不足** | 中 | 高 | lead 段用 `text-text`（深色 16:1、浅色 16.39:1）；`opacity-50` 是刻度内合法值；`mask-image` 把 26%–62% 让给文字；走查逐主题截图 |
| R-8 | **删键导致 i18n 断言连锁红** | 高（必然，若不一次性改完） | 中 | 严格按 §5.3 表执行：删 4 增 3，两语言同时改，`KEYS.length === 128`；先改字典再改组件，避免"死键"与"缺键"同时出现 |
| R-9 | **拆舞台后图注与图的呼吸节奏散掉**（少了一层视觉锚点） | 中 | 低 | 用 `LandingReveal` 的既有 stagger 与 `figure`/`figcaption` 结构保持"图 + 图注"为一组；不新增第 4 个 client island |
| R-10 | **`closing-band.jpg` → `.png` 的引用漏改**（`README.md`、`CREDITS.md`、`assets.test.ts`、`LandingClosing.tsx`、构建脚本五处） | 高（若不列表） | 中 | §3 表已逐处登记；`assets.test.ts` 的"磁盘集合 == 预算键集合"会在漏一处时报出文件名 |

---

## 8. 明确不做，与待决

### 8.1 明确不做（附理由）

1. **不重绘 `#proof` 的控制台截图**：它是证据。改色或重绘就不再是"本项目自己跑起来的界面"。
   只换画框（去 `shadow-pop`）。
2. **不做图片的 `next/image`**：沿用 `BrandMark` 先例（显式 `width`/`height`，不引入优化器，
   避免运行期按需编码与自托管冲突）。
3. **不吃掉 `#benchmarks` 的数字区块**：用户上一轮明确要"基准对比"，删功能不等于去水印。
4. **不加 `@2x`**：alpha 化之后放大只花预算、只增加纹理计数，不加细节。
5. **不用 SVG 重画插画**：路线是"生图 + 确定性后处理"，SVG 手绘会让六片甲缝的表达退化，
   也会让"这张图是模型画的"这条溯源断掉。
6. **不给呼吸层加 `IntersectionObserver`**：它在首屏，且只碰合成器属性；加观察器只会让
   "首屏即终态"复杂化。
7. **不写 `© 2026`**：见 §2.6.2。
8. **不改 `open-graph` 的比例与尺寸**：1.91:1 是聊天客户端不裁切的比例，改了就回到"方形 logo
   被裁成半张字"的旧缺陷。

### 8.2 待决（实现节点遇到时按此裁决，不要另开分支）

| 编号 | 问题 | 默认裁决 |
| --- | --- | --- |
| Q-1 | **任一新母版**（`landing-loop-v3.png` 或 `landing-ribbon-v1.png`）原生尺寸小于其发布尺寸 | 该资产的发布尺寸降到母版能给的尺寸，**绝不放大**；同步改 §5.5 表与 `BUDGET`，并在 `CREDITS.md` 记录实测尺寸。若是收尾带被迫缩小，`opacity-50` 需按实际亮度复核一次（R-7）。 |
| Q-2 | 生图三次都带伪文字 | 改用"纯几何"降级：用 Pillow 画四槽环形 + 翡翠带（`design/` 已有几何绘制先例），并把它登记为"确定性降级"，不进 `design/ai/` |
| Q-3 | 收尾带 alpha 图在浅色主题下几乎看不见 | 只调 `mask-image` 的百分比与 `opacity`（60），**不**新增浅色母版；柔光带是氛围，允许弱 |
| Q-4 | 拆舞台后首屏右列在 1024–1279px 显得空 | 调 `lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]` 的比例，**不**补装饰块 |

---

## 附录 A：提示词全文（提交为 `design/ai/*.txt`，逐字使用）

### A.1 `landing-loop-v3.txt`（回路图重绘 · 需求 3）

```
生成一张扁平编辑插画，用于 SaaS 产品落地页的机制说明图。

主题：一个四步循环回路。四块带圆角的长方形导槽（石墨灰）在画面中呈环形排布，
相邻两块由一条连续的翡翠绿（#3ECF8E）缎带连接，缎带不交叉、不断开；
右上那一块略微抬起（向上偏移约 6%），并描一圈翡翠绿细边，表示"当前这一步是引擎"。
环路内部留白，不放任何文字或图标。

风格：扁平编辑插画，实心色块，干净的直线与圆角，无渐变（除柔和的灰阶层次外），
无照片质感，无发光，无投影，无纹理，无网点，无噪点。

背景：纯白 #FFFFFF，完全平整，无暗角，无渐变，无环境色，无阴影。
主体与背景之间边界清晰锐利（后续会被程序抠图）。

配色：只允许两族颜色——中性石墨灰（从 #2A2A2A 到 #727272）与翡翠绿（#3ECF8E 及其明暗）。
严禁蓝色、青色、紫色、橙色、黄色、红色；严禁任何高光白（最大通道不超过 #72）。

绝对禁止：任何文字、字母、数字、汉字、公式、标签、logo、水印、签名、边框、网格、
尺子刻度、箭头、虚线。

构图：1440x960（3:2），画面四周至少留 10% 空白。

要求：直接调用图片生成工具生成位图，不要用 SVG 或代码画图代替。
把图片保存为当前目录下的 landing-loop-v3.png。
在最后回复里说明实际使用的模型名、文件路径、以及实际像素尺寸。
```

### A.2 `landing-ribbon-v1.txt`（收尾带重绘 · 需求 4）

```
生成一张宽幅抽象柔光带插画，用于网页收尾区块的背景层。

主题：一束横向穿行的光带。几股极柔和的浅灰光带在画面中下部缓慢汇合、分叉、再汇合，
在交汇处透出一层薄薄的翡翠绿（#3ECF8E）脉络，像光在石墨通道里流动。
光带本身没有明确的起点与终点，向左右两侧自然淡出。
主体集中在画面下三分之一；画面上三分之二基本留白（那里会叠加文字）。

风格：极简、克制、昂贵感的编辑插画/渲染混合质感；体积靠灰阶层次而不是靠细节；
无颗粒、无噪点、无镜头光晕星芒、无镜头污渍、无散景光斑。

背景：纯白 #FFFFFF，完全平整，无暗角，无渐变场，无阴影。

配色：只允许两族颜色——中性石墨灰（#2A2A2A 到 #727272）与翡翠绿（#3ECF8E 及其明暗）。
严禁蓝色、青色、紫色、橙色、黄色、红色；严禁任何高光白（最大通道不超过 #72）。

绝对禁止：任何文字、字母、数字、汉字、logo、水印、签名；禁止照片写实的人、手、设备；
禁止 UI 截图、禁止界面元素、禁止图表。

构图：8:3 宽幅，**精确 2400x900 像素**，主体位于下三分之一，上三分之二留白。

要求：直接调用图片生成工具生成位图，不要用 SVG 或代码画图代替。
把图片保存为当前目录下的 landing-ribbon-v1.png。
在最后回复里说明实际使用的模型名、文件路径、以及实际像素尺寸。
```

> **为什么 A.2 必须写死 `2400x900`（P1-5）**：发布尺寸与 AC-170 有硬冲突。§5.5 要求
> `closing-band.png` 是 **2400×900**，而 AC-170 规定"发布尺寸 ≤ 母版尺寸，任何情况下不得放大"。
> 只写"8:3 宽幅"的话，生图工具返回 1536×576、1600×600 都是常态——那时要么违反 AC-170，
> 要么被迫把 §5.5 的表和 `BUDGET` 一起改小，`opacity-50` 的遮罩强度也要跟着重调。
> 把像素写进提示词是把不确定性挡在源头；万一仍不足，走 Q-1。
>
> A.1 的回路图同理：它写的是 `1440x960`（3:2），`rsi-loop.png` 发布尺寸 1200×800，比值 1.2×，
> 有余量 ✓。

> 两份提示词都把"纯白背景 / 仅两族颜色 / 最大通道 ≤ #72 / 无文字"写进正文，而不是留给
> 后处理去救。`knockout_flat_field` 的 `tolerance = 18` 就是按"纯白 + 轻微抗锯齿"标定的；
> 若母版背景不是纯平，`tolerance` 会上调到 26 并在 `CREDITS.md` 记录原因。

---

## 附录 B：术语

| 术语 | 含义 |
| --- | --- |
| **alpha 板** | 含 alpha 通道、主体外完全透明（周界 alpha=0）的 PNG 位图 |
| **敲除（knockout）** | 把场背景的像素变成 `alpha = 0` 的后处理步骤（含羽化与去底色污染） |
| **去底色污染** | 对半透明像素求解"原色 = (观测色 − 底色×(1−a)) / a"，避免边缘灰晕 |
| **场（field）** | 插画主体之外的平坦背景区域（黑场或白场） |
| **短标签** | 坐标轴下方四字的出处标注（「参考值」/「实测值」），由数据状态决定 |
| **呼吸层** | 首屏主标题后两层只碰 `opacity`/`transform` 的装饰叠层 |

---

## 评审结论

**结论：有条件通过（Conditionally Approved）。**

本设计的方向、分层、以及「黑场从像素里删掉」这个核心判断都是正确的，现状基线的文件与行号
抽检全部命中，说明它建立在真实代码之上而不是印象之上。v1 存在 **0 个 P0、7 个 P1、6 个 P2**；
**7 个 P1 已在 v2 正文中逐条修好**（§2.3.1、§2.3.3、§2.5.2、§2.5.3、§4.1、§4.3、附录 A.2、
§8.2 Q-1），6 个 P2 也全部修好。修完之后的文档可以交给实现节点照抄。

### 通过的前提条件（实现节点必须满足）

| # | 条件 | 不满足的后果 |
| --- | --- | --- |
| C-1 | §2.5.2 的 `-z-10` + `isolate` + 定位宿主必须一起照做 | 呼吸光要么糊在标题上（缺 `-z-10`），要么铺满整个 hero 栅格（缺 `relative`） |
| C-2 | 呼吸层**不得**使用 `mix-blend-mode: screen` | 浅色主题下需求 7 完全不可见（`screen` 在纯白底上恒等于背景） |
| C-3 | 两条 animation 简写必须含 `both`，画笔规则必须带兜底 `opacity` | reduced-motion 下停在 `opacity: 1`，标题被一层满强度柔光糊住 |
| C-4 | A4/A6 只判定 `alpha ≥ 32` 的像素 | 羽化边必然越界，第 3 步「重建资产」直接抛 `AssetError` 卡死 |
| C-5 | `clamp_ink_neutral` 用 `INK_CEILING`（`0x70`），A4 用 `0x72` | 钳错 2 字节，重采样涟漪越出调色板上限 |
| C-6 | AC-167 按 `ASSET_BOUNDS` 逐资产判定 | 统一阈值会把留白的柔光带与稀疏线稿判死 |
| C-7 | 收尾带删除原 `:54-58` 渐变层，`mask-image` 全面接管 | 淡出叠两次，光带被压细 |
| C-8 | `closing-band.png` 必须在提示词里要求 2400×900，实测不足则走 Q-1 **不放大** | 违反 AC-170 |

### 放行理由

- **可行性**：全部改动落在现有栈内（Tailwind 3 配置 + 一份 `globals.css` + Pillow 构建脚本 +
  现有 vitest 用例），零新增运行时依赖，与本项目「零新增依赖」的既有纪律一致。
- **完整性**：七条用户需求逐条有承载章节与可机器判定的 AC（§0.1 RTM 表）；错误路径
  （生图失败、母版尺寸不足、母版带伪文字）在 §7 与 §8.2 各有三级降级裁决。
- **一致性**：`CLAUDE.md` 的单行 100 列、文件 1000 行、错误显式传播等条款均未冲突；
  AC-108/109/112/122/125/135/144 等既有护栏全部保留不放宽，本轮只做加法与等价替换。
- **范围**：README §19.4「不加接口」被尊重（无新 API、无 DB 改动），范围恰到好处——
  既没有滑向「重做整站视觉」，也没有停留在「只换个背景色」的表面修。

### 需在实现期确认的两点（不阻塞，属实测优先）

1. `ASSET_BOUNDS` 的具体数值是**下限护栏**。第 3 步重建完成后须用实测值复核并同步进
   `CREDITS.md`；若实测与表冲突，以实测为准。
2. 呼吸光的观感（两层 10s/18s 叠加）只能在真实设备上判断，§6.6 的走查必须逐主题截图留
    `docs/plans/landing-artwork-polish/verify/`，不能靠读代码验收。

---

> 评审人签署：senior reviewer · 2026-12-02 · 文档版本 v2

---

## 实施过程发现的方案缺陷

> 本节是实现节点按本文件 §2.7 逐步落地时**真实撞到**的问题。四条都不是"设计错了"，
> 而是设计**没覆盖到的边界**：它们都在第一次 `python design/build-landing-assets.py` 的
> `AssetError` 里现形，不是靠读代码想出来的。每一条都记录了**证据**（错误原文 / 实测字节 /
> 像素坐标），因为这份文件自己反复强调的那件事就是"测试会绿、肉眼却看不到"。
>
> 处理原则：**改流水线，不改契约**。A1–A7 一条都没有放宽；`ASSET_BOUNDS` 也没有为了
> "让它过"而下调。唯一被改的是**资产尺寸**，而且那是 Q-1 预先裁决过的路径。

### D-1 先 `clamp_ink_neutral` 再 `project_alpha` 会留下一批"排灰后越界"的像素

- **现象**：`closing-band.png` 第一次构建直接抛
  `A4 pixel (237, 561) is neither neutral under 0x72 nor in the jade band 140..165;
  RGBA (133, 133, 133, 32) has hue 0.0`。
- **根因**：该像素在母版上是 `(120, 120, 133)`——通道极差 **13**，比 `NEUTRAL_SPREAD`（12）
  大 1，所以 `clamp_ink_neutral` 的中性分支**跳过**了它；随后 `project_alpha` 把"非翡翠"
  像素按 V 通道（=133）排成灰，于是产出一个 `0x85` 的近白中性色，正好被 A4 的 `0x72` 上限拒绝。
- **为什么设计没覆盖**：§2.3.3 的流水线顺序（先 clamp 后 project）是对的——clamp 只能压中性色、
  project 只能按色相排灰——但两条规则的交界处存在一类"**差一点算中性**"的像素：它躲过 clamp，
  又在 project 里被排成一个更高的灰。设计假设"clamp 之后的中性色都已在 `0x72` 以下"，
  这条假设对极差恰好在 13..24 之间的像素不成立。
- **修复**：`project_alpha` 排灰时把 V 通道钳到 `INK_CEILING`（`0x70`）。这是**唯一**能碰到它的
  地方——本函数的全部产出都是灰，在产出点设上限比在入口猜哪类像素会越界更可靠。
  影响面：只有排灰分支，翡翠分支不受影响；`0x70` 与 clamp 的目标一致，所以不会出现
  "clamp 一套、project 另一套"的分裂。
- **回归**：`tests/unit/landing/assets.test.ts` 的 AC-166 独立复算同一条规则，仍会抓到。

### D-2 alpha 化之后，两张渲染板超出 §5.5 的字节预算（236 KB vs 230 KB、227 KB vs 220 KB）

- **现象**：`rsi-forge.png: 263 KB exceeds the 230 KB budget`、`hero-evolution.png:
  251 KB exceeds the 220 KB budget`（首次构建，含未被 v2 估算到的 alpha 通道开销）。
- **证据**：把一张板拆开看——`rsi-forge` 拆成 RGB 与 alpha 两份独立 PNG 是 **183 KB + 55 KB**；
  alpha 通道有 50,065 个半透明像素（羽化边），而它们每个都要各付一次熵。
- **为什么设计没覆盖**：§0 的摘要估的是"黑场颗粒被 alpha 化之后每张都变小"，那对**场**是成立的，
  但漏了**边**：羽化把一条 1.5px 的硬边扩散成几万像素的连续斜坡。这不是设计的算术错，
  是"敲除"这个操作本身会引入的第二种熵。
- **修复**：新增 `quantise_render_neutrals(step=4)`，把**中性面**落到 4 级灰阶梯。实测：
  `rsi-forge` 263 → 217 KB、`hero` 250 → 214 KB。四个理由说明它不是"为了过而降低质量"：
  1. 只动中性色（极差 ≤ 6），翡翠一个像素都不碰；alpha 原样搬运；
  2. 每一级只**向下**取整，所以阶梯不可能把中性色推过 `INK_CEILING`；
  3. 1440px 下相邻两级差 4/255，肉眼不可见（同一手法上一轮已用于扁平插画，见
     `flatten_texture` 的 10 级阶梯）；
  4. 它是**可选参数**（`step=1` 即恒等），不是硬编码。
- **同步**：`README §19.3` 与 `public/landing/CREDITS.md` 都登记了这条与实测字节。

### D-3 alpha 斜坡本身是第三块体积

- **现象**：D-2 修完还剩 `hero-evolution.png: 227 KB exceeds the 220 KB budget`（step 4 已生效）。
- **证据**：alpha 通道的直方图显示 1..254 之间有 36,009 个像素，是把一条 1.5px 羽化边经
  LANCZOS 放大后的连续斜坡。按 8 级量化后整文件 227 → 214 KB，按 16 级 209 KB。
- **修复**：`quantise_alpha_ramp(step=8)`。`0` 与 `255` 两端**保持精确**（A2/A3 与"实心主体"
  都不受影响），只有中间斜坡被量化，每一级 3% 覆盖度、视觉上是亚像素级的边。
- **为什么不选 16**：8 已经回到预算内（214 / 217 KB），继续加粗只是省字节而不改善观感，
  属于用可见风险换不可见的收益。

### D-4 `landing-ribbon-v1.png` 的原生尺寸是 2048×768，不是提示词要求的 2400×900（走 Q-1）

- **现象**：生图工具返回的原生帧是 **2048×768**（正好 8:3）；codex 自己把它放大到 2400×900
  后交付。提示词里写死的 `精确 2400x900` 并没有被遵守。
- **裁决**：按 **Q-1** 与 AC-170「母版永不放大」，把 `closing-band.png` 的发布尺寸改为母版能给的
  **2048×768**，丢弃那份 2400×900 的放大件，并把 `BAND_SIZE` / `BUDGET` / `§5.5` 表 / `README §19.3`
  / `assets.test.ts` 的尺寸同步到 2048×768。`LandingClosing.tsx` 的 `width/height` 一并改为
  2048/768（它只影响占位比，`object-cover` 与 `mask-image` 不依赖具体像素）。
- **连带复核（Q-1 要求的）**：`opacity-50` 的遮罩强度按实际亮度复核过——收尾带是低对比柔光带，
  50% 足以压住又留得下光；`verify/` 的深/浅两主题截图是这条的最终判据。
- **教训（写进提示词的）**：像素尺寸写进提示词只能**降低**不确定性，不能消除；母版尺寸永远
  以实测为准，这一点与 §2.4 的"母版登记规则"完全一致，本轮没有偏离。

### 与"不改契约"的一致性自检

| 契约 | 是否被 D-1..D-4 改动 |
| --- | --- |
| A1–A7 | 未改（A4 的 `0x72`、A6 的 `alpha ≥ 32`、A7 的 `0xA0`/`0x50` 全部原样） |
| `ASSET_BOUNDS` | 未改（四条区间与设计一致） |
| 字典键数 128 | 未改（删 4 增 3） |
| 动效白名单 8 项 | 未改 |
| §5.5 的尺寸 | **仅** `closing-band.png` 由 2400×900 改为 2048×768，走 Q-1 |
| 新增函数 | `quantise_render_neutrals`、`quantise_alpha_ramp`、`settle_alpha_field`、`clear_transparent_rgb`（全部是流水线内部步骤，不对外） |
