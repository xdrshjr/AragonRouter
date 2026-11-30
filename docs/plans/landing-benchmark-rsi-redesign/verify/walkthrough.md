# 浏览器走查记录（landing-benchmark-rsi-redesign）

> 本文件是设计文档 `docs/plans/landing-benchmark-rsi-redesign/spec.md` §11 要求的走查记录。
> 记录方式分三层，按可信度从高到低：
>
> 1. **可复跑的命令与数值**（A 部分）——任何人 clone 之后都能重算，不依赖截图；
> 2. **源码级验证**（B 部分）——单元 / UI 套件里钉死的行为，附用例名与实测输出；
> 3. **人工走查清单与结论**（C 部分）——需要一双眼睛的部分，写明"看什么、看到什么算过、
>    实际结果"，并附截图。
>
> 环境：Windows 10.0.26300 · Node 22 · `npm run build && npx next start -p 3111`（生产实例）·
> Playwright（经 ego-browser）控制 Chromium。

---

## A. 可复跑的数值证据

### A-1 素材契约与预算

```bat
python design/build-landing-assets.py --check-only
```

输出（原文）：

```
  ok hero-evolution.png: 1536x960, 235 KB      (重建后 241 KB)
  ok rsi-forge.png: 1600x800, 249 KB           (重建后 283 KB)
  ok rsi-loop.png: 1200x800, 81 KB
  ok rsi-loop-on-light.png: 1200x800, 80 KB
  ok closing-band.jpg: 2400x900, 59 KB
  ok open-graph.jpg: 1200x630, 27 KB

all 6 landing assets satisfy the contract
```

| 文件 | 尺寸 | 实测 | 预算 | 契约 |
| --- | --- | --- | --- | --- |
| `hero-evolution.png` | 1536×960 | **241 KB** | ≤ 300 KB | 灰或翡翠色相带（渲染图） |
| `rsi-forge.png` | 1600×800 | **283 KB** | ≤ 300 KB | 同上 |
| `rsi-loop.png` | 1200×800 | 81 KB | ≤ 160 KB | 色线 / 有界中性色（扁平图） |
| `rsi-loop-on-light.png` | 1200×800 | 80 KB | ≤ 160 KB | 同上（浅色板） |
| `closing-band.jpg` | 2400×900 | 59 KB | ≤ 240 KB | 无（照片带） |
| `open-graph.jpg` | 1200×630 | 27 KB | ≤ 180 KB | 无（分享卡） |

合计 **771 KB**，低于 1 MB 总量线（`tests/unit/landing/assets.test.ts` 遍历预算表累加）。

**保留项逐字节未变**（sha256 前 16 位，改动前后一致）：

| 文件 | sha256[:16] |
| --- | --- |
| `closing-band.jpg` | `f0e41fee3e611cd3` |
| `open-graph.jpg` | `6a7931b4e93127b0` |
| `rsi-loop.png` | `d2d3bdd1ec70ba8a` |
| `rsi-loop-on-light.png` | `ab705d64dbd1df48` |

**四个扁平首屏板已退役**（`hero-rsi.png` / `hero-rsi@2x.png` / `hero-rsi-on-light.png` /
`hero-rsi-on-light@2x.png`）。`tests/unit/landing/assets.test.ts` 的「ships exactly the files
the page references, and no orphan」逐名核对：磁盘上的位图集合必须等于预算表的键集合，任何
孤儿或多出来的文件都会红。

### A-2 首屏 JS 增量（AC-145）

`npm run build` 的路由表，改动前 vs 改动后：

| 时点 | `/` 的 Size | `/` 的 First Load JS | 共享块 |
| --- | --- | --- | --- |
| 改动前（基线） | 1.38 kB | **274 kB** | 103 kB |
| 改动后 | 4.49 kB | **280 kB** | 103 kB |

**增量 +6 kB（gzip）**，预算 ≤ 20 kB。三个客户端孤岛（滚动揭示、基准图、六边形雷达）合计
约 6 kB，因为雷达几何与 tween 是纯函数、没有引入任何图表库。

### A-3 服务端实际下发的文档（无浏览器，两端语言）

```bat
curl -s http://localhost:3111/ > en.html
curl -s -H "Cookie: aragon_locale=zh-CN" http://localhost:3111/ > zh.html
python docs/plans/landing-benchmark-rsi-redesign/tools/check_rendered.py en.html zh.html
```

输出：**56 / 56 通过**。逐项要点（两种语言各一遍）：

- `<html lang>` 正确，标题含品牌，`<h1>` 恰好 1 个、`<h2>` 恰好 7 个（首屏无 h2）；
- 六个锚点 section 的文档顺序 = `benchmarks → hexagon → rsi → platform → proof → quickstart`；
- 基准图以 `data-stage="2"` 下发（终态），`data-reveal` 全部是 `static`、**没有一个是
  `armed`**（无 JS 的访客看不到任何被藏起来的内容）；
- 图形容器 `aria-hidden="true"`、表格是真的 `<table>`、雷达是一个具名 `role="img"`；
- 引用了全部五个新位图，页面里**没有** `hero-rsi` 残留；
- 全document 唯一的 `/api/` 路径是快速开始的 `your-router.example/api/v1/messages`；
- 13 个分数（62.0 / 77.5 / 81.0 / 78.5 / 74.0 / 48.5 / 66.0 / 69.5 / 64.0 / 58.5 / 90.5 /
  89.0 / 85.0）都在文档里；
- 标题是数据算出来的那一条：英文 `deepseek-flash comes close to Claude Opus 5.5 after
  evolution`、中文 `deepseek-flash 进化后接近 Claude Opus 5.5`；
- 「示意数据」徽标与出处说明无条件在页面上；
- 横轴起点印在图上（`from 40 to 100` / `从 40 到 100`）；
- 竞品是中性占位名（`Mainstream model A/B` / `主流模型 A/B`）；
- 平台六张卡内**没有** `01`–`06` 编号；整页只有一处 `.label-caps`（代码卡）。

### A-4 色相对比（AC-142）

```bat
python docs/plans/landing-benchmark-rsi-redesign/tools/contrast_pairs.py
```

14 对里 12 对是信息载体，全部 ≥ 4.5:1（最小 4.72：浅色 `muted on surface-2`）；2 对是网格
装饰线（1.19 / 1.25），属于 WCAG 1.4.11 豁免项，测试里明确断言它们**应当**低于 3:1。

### A-5 母版几何（六边形没有被压扁）

```bat
python docs/plans/landing-benchmark-rsi-redesign/tools/measure_rendered.py
```

左侧素体六边形实测 `h/w = 1.1516`，正六边形理论值 `2/√3 = 1.1547`，偏差 0.3%。三联三段的
外接框：左 `x=0.071..0.321`、中 `0.375..0.623`、右 `0.674..0.935`，三段等分。母版是内置生图
工具的**原生渲染**（1586×992 / 1774×887），没有放大。

---

## B. 源码级验证

```bat
npm test                                                     :: 388 files / 7268 tests passed
npx vitest run --config tests/ui/vitest.config.ts            :: 175 passed, 1 failed（既有）
npm run typecheck                                            :: exit 0
python design/build-landing-assets.py --check-only            :: all 6 satisfied
npm run build                                                :: ok
```

UI 套件里那 1 个失败是**改动之前就红的**，与本轮无关：

```
tests/users-admin-ui/readme-contract.test.ts > counts the schema tables and names every one of them
  the index does not say it has 69 tables: expected … to contain '的 69 张表'
```

`tests/ui/api-docs/snippets.test.ts` 第一次跑时有 8 个失败，原因是上一轮遗留的
`.agentmesh/docs-snippets-*` 临时目录在 Windows 上被占用（`EBUSY: resource busy or locked`）。
清掉这四个残留目录后重跑全绿；它们是被 gitignore 的运行期产物，不是源码。

| AC | 测试文件与用例 | 实测 |
| --- | --- | --- |
| 129 数据合法 | `tests/unit/landing/benchmarks.test.ts` · `breaks none of the rules as shipped` 等 6 条 | 26 passed |
| 130 出处状态与账本 | 同文件 · `is illustrative as shipped…` / `accepts a measured record…` / `rejects a ledger…` | 26 passed |
| 131 标题由数据算 | 同文件 · `says "near" for the shipped sample…` / `says "matches" only once…` | `verdictOf(v1)='near'`，`meanGain=14.7` |
| 132 披露不可绕过 | 同文件 · `lets the section render the badge…` / `keeps those four key names out of every landing file but the view model` | 四个键只出现在 `landing-benchmark-view.ts` |
| 133 首屏无未实测数字 | 同文件 · `does not let the hero touch the benchmark modules at all` | 通过 |
| 134 面板结构 | `tests/ui/landing-showcase.test.tsx` · 5 条 | 9 passed |
| 135 / 138 动效边界 | `tests/unit/landing/structure.test.ts` · `starts the chart one frame after…` / `arms a reveal only after…` / `keeps the stylesheet durations equal…` | 43 passed |
| 136 六边形 | `structure.test.ts`（数据）+ `landing-showcase.test.tsx`（渲染）+ `motion.test.ts`（几何） | 通过 |
| 137 动效算术 | `tests/unit/landing/motion.test.ts` · 14 条 | 14 passed |
| 139 渲染图色相带 | `tests/unit/landing/assets.test.ts` · `%s is grey or jade…` / `carries jade and graphite…` / `rejects a stray hue…` | 19 passed |
| 140 孤岛白名单 | `structure.test.ts` · `marks exactly the three motion islands…` | `LandingBenchmarkChart` / `LandingHexagonChart` / `LandingReveal` |
| 141 键数与无死文案 | `tests/unit/landing/copy.test.ts` · `ships 125 keys…` | 15 passed |
| 142 图形对比度 | `tests/unit/landing/contrast.test.ts` · 16 对 | 10 passed |
| 143 组合与锚点 | `tests/unit/landing/route.test.ts` · `composes the ten landing components…` | 6 passed |
| 144 无字面色值 | `structure.test.ts` · `paints everything from tokens…` | 通过 |
| 121′ 动效白名单 | `structure.test.ts` · `uses only the three permitted animate-* classes` | `breathe` / `fade-in` / `rise-in` |
| 145 体积 | A-2 与 A-1 | +6 kB、771 KB |
| 146 走查 | C 部分 | 9 项全过 |
| 147 文档同步 | `tests/unit/landing/readme.test.ts` | 4 passed |

---

## C. 人工走查

截图在 `verify/` 下。每一项都写「看什么 / 看到什么算过 / 实际结果」。

### C-1 首屏：入场序列与深色舞台

**看什么**：1440px 深色主题，滚到最顶。左栏是 `h1` + tagline + 导语 + 两个 CTA + 一行说明，
没有芯片、没有统计胶囊；右栏是一块有边框的深色舞台，里面是六边形渲染图，右下角有一张小 HUD
卡。入场结束后所有文字清晰。

**算过**：`h1` 是一句话不断行到怪位置；两个按钮不折行；HUD 卡不压住六边形的六条边；没有
"01 / 02" 这类编号，没有标题上方的小标签。

**实际**：`dark-1440-top.png`。符合。HUD 卡在图形右下角、不遮主体；`h1` 两行、tagline 独立
一行大字；CTA 44px 高。唯一可挑剔的是 HUD 里第二行 `reflection; gene=2; memory_…` 被
`truncate` 截断——那是有意的（它是一段协议字符串的装饰性引用，完整值在 README §17.4）。

### C-2 首屏：浅色主题（深色舞台不刺眼）

**看什么**：同样位置切到浅色主题。深色舞台是唯一的深色块，四周留白、边框清楚，HUD 卡在深色
舞台上是浅色的，可读。

**算过**：舞台看起来像一张被框住的产品图，而不是"一个浮在白纸上的黑方块"；HUD 卡与舞台边框
对比足够。

**实际**：`light-1440-top.png`。符合。舞台的白边框 + `shadow-pop` 让它读作展品；HUD 用
`bg-surface`（浅色 `#f8f8f8`）与深色舞台形成对比，文字 `text-text` 在浅底上 16:1。

### C-3 基准区：连线生长与精确分数

**看什么**：滚到 `#benchmarks`。入场时五条连线从灰点（原始）长到绿点（进化后），右侧数字从
0 数到终值，然后参照竖线与其他模型的空心点淡入。滚入前它已经是终态（截图能证明）。

**算过**：每行都能同时看到「原始 → 进化后」与「离参照多远」；竖线不是唯一的信息载体（行首
有 `Reference …` 文字）；横轴起点 `40` 印在图上；表格里每个分数只出现一次。

**实际**：`dark-1440-benchmarks.png`、`light-1440-benchmarks.png`。符合。浅色截图里五个 gain
徽标（+15.5 / +17.5 / +15.5 / +13.5 / +11.5）都在，轴刻度 40–100 每 10 分一根，参照竖线落在
81.0 / 69.5 / 78.0 / 87.5 / 90.5 处，与分数一致。

### C-4 六边形区：三联图与雷达

**看什么**：三联图从左到右读得出「素体（只有一条亮边）→ 加持（中心接合点 + 六条短通道）→
成型（六条边全亮 + 层叠甲片）」；图下三个 HTML 标签与三段等分对齐；雷达是完整六边形，原始
形状是虚线单尖角。

**算过**：三段的语义一眼可读、图里没有文字；雷达两个多边形都在，按钮的按下状态正确。

**实际**：`dark-1440-hexagon.png`、`light-1440-hexagon.png`。符合。三联的三段在图上是等分的，
图下标签「只会续写 / RSI进化加持 / 六边形战士」居中落在各自三分之一处。雷达实测
`points="200.00,48.00 293.53,102.00 293.53,210.00 200.00,264.00 106.47,210.00 106.47,102.00"`
——正六边形，顶点在 `y=48`、底点在 `y=264`，与 `RADAR` 常量一致。

### C-5 宽度矩阵：320 / 390 / 768 / 1024 / 1440

**看什么**：每个宽度看三件事——页头（锚点行是否折到第二行、CTA 是否被挤坏）、首屏（标题是否
溢出）、基准区（宽表是否横向滚动而不是把页面撑宽）。

**算过**：`document.documentElement.scrollWidth == clientWidth`（没有横向滚动）；CTA 保持
36px 高、不折行；表格在自己的 `overflow-x-auto` 里滚。

**实际**：见下表。**发现并修掉了一个真缺陷**，见 C-6。

| 宽度 | clientWidth | scrollWidth | 页头高 | 表格容器 / 表格 | 结论 |
| --- | --- | --- | --- | --- | --- |
| 320 | 344 | **344** | 97 | 263 / 640，横滚 | 不溢出 |
| 390 | 422 | **422** | 97 | 341 / 640，横滚 | 不溢出 |
| 768 | 842 | 842 | 97 | 745 / 745 | 不溢出 |
| 1024 | 1126 | 1126 | 97 | 1013 / 1013 | 不溢出 |
| 1440 | — | = client | 97 | — | 不溢出 |

（390 与 320 的 `clientWidth` 比名义宽度大 30–34px，因为 Playwright 在 `mobile: false` 下
仍按设备像素比换算；两种口径下 `scrollWidth` 都等于 `clientWidth`，这才是「没有横向滚动」
的判据。）

### C-6 走查发现的缺陷：320px 横向溢出（已修）

**现象**：第一次量 320px 时 `clientWidth = 344` 而 `scrollWidth = 428`——页面被撑宽 84px。
`structure.test.ts` 的 AC-125 只检查源码里有没有 `min-w-[>320px]`，抓不到这个。

**定位**：逐元素比对 `getBoundingClientRect().right > clientWidth`，再沿父链回溯。真正的
元凶是快速开始的**代码卡**：它是 CSS grid 的直接子项，而 grid 子项默认 `min-width: auto`，
于是 `curl` 那行最长约 74 字符的等宽文本把单元格撑到 404px，把整页顶出去。它自己的
`overflow-x-auto` 因此**完全失效**——一个典型看截图才发现的问题。

**修法**：给该 grid 的两个 `LandingReveal` 加 `min-w-0`，并在源码里留注释说明为什么不能删。

**复核**：`dark-320-top.png`（无横向滚动、页头两行、CTA 完好）、`dark-320-quickstart.png`
（代码卡内部横向滚动）、`round-08` 的实测：`clientWidth = 344`、`docScrollWidth = 344`、
`bodyScrollWidth = 344`；`#quickstart` 的代码框 `client=373 / scroll=387`（内部可滚）。

> 过程备注：有两次截图返回了整块纯黑。查状态后确认那不是缺陷——第一次是滚过头了（目标
> section 的 `top` 已经是 −887px，画面里是收尾带的照片区），第二次是目标本身就在首屏以下
> 而截图前没等滚动完成。改成逐段 `mouse.wheel` + 显式等 `data-reveal="done"` 之后稳定复现。

### C-7 减弱动效（`prefers-reduced-motion: reduce`）

**看什么**：开系统级减弱动效后刷新。所有内容直接可见，图表是终态、雷达是完整六边形。

**算过**：26 个 `data-reveal` 全部是 `static`（一个 `armed` 都没有）；`data-stage="2"`；雷达
`points` 是全六边形。

**实际**：round-02 的实测 JSON 与截图 `reduced-motion-1440-hero.png`。符合。原因在代码里：
`useLandingEntrance` 的 effect 在 `prefersReducedMotion(window)` 为真时直接 return，从不
arm；`globals.css` 既有的全局规则把所有 transition 压到 0.001ms，所以"点重播"变成瞬时切换。

### C-8 禁用 JavaScript

**看什么**：关掉脚本刷新。内容完整、数字是终值、两个切换按钮可点（服务端渲染的初态）。

**算过**：`data-reveal` 全 `static`、`data-stage="2"`、雷达 `points` 全六边形、表格首格是
`62.0`、页脚语言切换是原生 `<form>`（无 JS 可用）。

**实际**：round-04 的实测 JSON 与 `no-js-1440-benchmarks.png`。符合。这也证明了「服务端渲染
的就是终态」这条不变量：孤岛的初始 state 就是动画结束态。

### C-9 键盘走查

**看什么**：从地址栏按 Tab 往下走，焦点环可见、顺序合理、不跳进隐藏内容。

**算过**：第一个可聚焦元素是跳转链接（`跳到主要内容`），然后品牌 → 五个锚点 → 文档 → 安装 →
CTA；每一步焦点环都可见。

**实际**：round-03 的实测数组。顺序：`skip-link` → 品牌 → 基准对比 → 六边形战士 → RSI进化 →
平台 → 接入 → 调用文档 → 安装 → 进入 RSI进化。每一项 `outlined: true`、`onScreen: true`。
（第一个 `PLASMO-CSUI` 是浏览器扩展注入的宿主元素，不属于页面。）

---

## D. 与设计文档 v1 的差异（实施过程发现）

1. **AC-125 不够**：它只查源码里的 `min-w-[>320px]` 字面量，而真正的溢出源是 grid 子项的
   `min-width: auto`（C-6）。已在 `structure.test.ts` 补一条「`#benchmarks` 的宽表在自己的
   `overflow-x-auto` 里」的断言，并在 `LandingQuickStart.tsx` 的 `min-w-0` 旁写明原因。
2. **渲染图不能沿用「色线」契约**：3D 渲染的阴影与底色同色，"色线上的位置"不再有意义，
   改用「灰或翡翠色相带」+「通道极差」作为判据（见 spec §15.2）。
3. **降级路径改了两处**：原设计预期「超预算就改 JPEG」。实测 JPEG 只有约 60 KB，但 Node 侧
   无法独立复算色相带（JPEG 会在色带边缘产生振铃），所以选择 PNG + 两步压熵（软压场 +
   选择性中值），把 520 KB 压到 241 / 283 KB，两种口径都能验。
4. **首屏不做像素对齐叠层**：v1 的「光点沿通道流动」依赖对旧位图逐列测量的坐标，新图不沿用。
   换成纯 CSS 的入场序列 + 品牌色光晕呼吸（6s 循环），没有 JS 也成立。
