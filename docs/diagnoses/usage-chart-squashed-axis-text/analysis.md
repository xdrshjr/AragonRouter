# 诊断报告：概览页 USAGE 图表里的文字被压扁

| 项 | 值 |
| --- | --- |
| Bug slug | `usage-chart-squashed-axis-text` |
| 现象 | 【概览】页 USAGE 折线图的坐标轴文字（y 轴刻度 `0/125/250/375/500`、x 轴日期 `11-18…11-24`）明显变形：被横向拉长、纵向压扁 |
| 影响页面 | `/console`（管理员概览）与 `/console` 的成员分支（我的用量）——两者共用同一个图表组件 |
| 结论级别 | 已定位到行，根因可复现（浏览器实测 4 个视口 + 用户截图反算，两个独立来源互相印证） |
| 诊断日期 | 2026-11-25 |
| 复现产物 | `evidence/repro/`、`evidence/shots/`、`evidence/measurements.json`、`evidence/user-screenshot-metrics.json`、`evidence/prototype-measurements.json` |

---

## 1. 问题描述

用户报告（原文）：

> 项目的【概览】页，USAGE区域，图标中的文字，被压扁了，需要修复，

附图（`evidence/shots/user-yaxis-zoom.png`、`user-xaxis-zoom.png` 为截图的 4 倍放大）是浅色主题下 `/console` 的 USAGE 卡片。图中：

* y 轴刻度 `500`、`375`、`250`、`125`、`0` 的每个字符都被人为拉宽，字高却偏矮，看上去像"胖扁体"；
* x 轴日期 `11-17`、`11-18`、`11-19` 同样被拉宽；
* 折线上的数据点是被拉成横向椭圆的小圈（放大可见）。

曲线的形状、网格线、卡片布局都正常 —— 只有**文字**（和数据点这种"期望是正方形"的图元）变形。这个"只有文字坏"的特征，就是定位根因的入口。

---

## 2. 复现步骤

### 2.1 手工复现（3 分钟，不需要造数据）

前置：本机已能跑起 dev server（见 2.3 的两个环境陷阱）。

1. 在仓库根目录启动开发服务器，用脚本打印出的**实际端口**：

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start-dev.ps1
   ```

   或直接（Windows 上已确认可用）：

   ```cmd
   npm run dev -- -p 3130 -H 127.0.0.1
   ```

2. 浏览器打开 `http://127.0.0.1:3130/console`，用管理员账号登录（口令在 `.env.local` 的 `ADMIN_PASSWORD`，或启动横幅里打印的那一个）。
3. 把窗口宽度拉到 **≥ 1280 px**（1440 最直观），保持默认的浅色或深色主题都行。
4. 看 **USAGE** 卡片（标题 `Requests over time` / `Traffic per daily bucket for the last 7d.`）里的坐标轴文字。

**期望**：`500` 这种三个数字的字形是瘦高的（`font-size: 10` 的常规比例）。
**实际**：三个数字被横向撑开，字宽约为正常值的 1.5 倍，字高只有 ~7 px（大写高度；E3 在用户截图上量得 7 px，E1 的完整墨迹框高 12.4 px 里含上伸/下伸部分），整串看起来扁而宽。

5. 一步到位的量化（浏览器 DevTools Console，选中那张图的 `<svg>`）：

   ```js
   const svg = document.querySelector('figure svg[role="img"]');
   const ctm = svg.getScreenCTM();
   ({ 水平缩放: ctm.a, 垂直缩放: ctm.d, viewBox: svg.getAttribute('viewBox'),
      盒子宽: svg.getBoundingClientRect().width, 盒子高: svg.getBoundingClientRect().height });
   ```

   在 1440 视口下实测输出（本报告的证据 E1）：

   ```
   { 水平缩放: 1.5527777777777778, 垂直缩放: 0.9333333333333333,
     viewBox: "0 0 720 240", 盒子宽: 1118, 盒子高: 224 }
   ```

   水平 1.55 × 垂直 0.93 = **1.66 倍的非等比变形**，这正是"压扁"。

6. 反方向的复现（同一 bug 的另一面）：把窗口缩到手机宽度 390 px，日期会反过来被**横向压窄**到 0.45 倍（`evidence/shots/usage-chart-390.png`）—— 每个日期只剩约 11.5 px 宽，字形被挤成细长条，读起来很吃力（标签之间并不重叠，是**字**被压窄了）。

### 2.2 自动化复现（可重复、有数字）

`evidence/repro/` 下三个脚本，全部只读仓库、不改任何源码：

```cmd
REM ① 造一份隔离的复现库（复制 data/aragon.db，写入近 7 天流量 + 一个 admin 会话）
node docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/seed-db.mjs

REM ② 用这份库起 dev server（必须设置 NODE_ENV=development，否则 .env.local 不生效）
set NODE_ENV=development
set DATABASE_PATH=./docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/db/aragon-repro.db
node node_modules/next/dist/bin/next dev -p 3131 -H 127.0.0.1

REM ③ 另开一个终端：在 390 / 1024 / 1440 / 1920 四个视口里量文字的真实缩放并截图
python docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/measure-usage-chart.py
```

`measure-usage-chart.py` 会在同一个 `<svg>` 上做**对照实验**：把 `preserveAspectRatio` 临时改成 `xMidYMid meet` 再量一次。同一个 `<text>` 元素、同一个字号，缩放立刻从 `1.553 / 0.933` 变成 `0.933 / 0.933`（正方形）。这一步把"字号问题"以外的所有解释都排除了。

结果写入 `evidence/measurements.json`，摘要见 §3.1。

> 上面三条命令都是**实测跑过**的：`set NODE_ENV=development` 那版在 3132 端口起过一次，服务就绪、`GET /api/auth/session` 返回 200，随后正常退出。

### 2.3 复现过程中踩到的两个环境陷阱（供后续节点省时间）

1. **`npm run dev` 在本机会直接失败**。这台机器上 `NODE_ENV=production` 是从父进程继承来的，Next.js 会因此报非标准 `NODE_ENV` 并以退出码 1 结束；同时 `@next/env` 在非 development 环境下**不加载 `.env.local`**，`ADMIN_PASSWORD` / `DATABASE_PATH` 全部失效。本报告的做法是显式 `NODE_ENV=development` 再起 `node node_modules/next/dist/bin/next dev`。（README §13 记录的是 `NODE_ENV=test` 版本的同一个坑。）
2. **不要用 `data/aragon.db` 做实验**。诊断脚本把真实库复制到 `evidence/repro/db/aragon-repro.db` 后再写测试数据，真实库 `data/aragon.db` 一个字节都没动（`git status` 里 `data/` 无改动）。

---

## 3. 根因分析

### 3.1 根因一句话

**图表 SVG 用固定的设计坐标系 `viewBox="0 0 720 240"`，却用 CSS `h-56 w-full` 把它拉满一个宽度可变的盒子，并用 `preserveAspectRatio="none"` 显式要求"非等比拉伸"；`<text>` 没有任何对抗手段，于是连同坐标系一起被横向拉长、纵向压扁。**

### 3.2 证据

#### E1 — 浏览器实测：缩放确实是非等比的

`evidence/measurements.json`（未修复的当前代码，浅色主题，`device_scale_factor=2`）：

| 视口 | SVG 盒子（CSS px） | 文字水平缩放 | 文字垂直缩放 | 变形比（X/Y） | 数据点直径（应为正圆） |
| --- | --- | --- | --- | --- | --- |
| 390×844 | 324 × 224 | **0.450** | 0.933 | 0.48（被压窄） | 2.25 × 4.67 |
| 1024×900 | 718 × 224 | 0.997 | 0.933 | 1.07（基本正常） | 4.99 × 4.67 |
| **1440×900** | **1118 × 224** | **1.553** | **0.933** | **1.66（被拉扁）** | **7.76 × 4.67** |
| 1920×1000 | 1118 × 224 | 1.553 | 0.933 | 1.66 | 7.76 × 4.67 |

这张表同时说明三件事：

1. 变形比在不同宽度下不同（0.48 → 1.66），所以这不是"某个字体渲染问题"，而是随容器宽度变化的几何问题；
2. 1024 宽时几乎看不出问题（0.997 × 0.933），这解释了为什么这个 bug 能长期存活 —— 只有宽屏用户看得见；
3. `r="2.5"` 的数据点在 1440 下是 7.76 × 4.67 的**椭圆**，同一个根因的第二个可见症状；
4. **1440 与 1920 同宽不是测量失误**（评审补充）：控制台版心被 `max-w-console`（`tailwind.config.ts:106-108`，1200px）锁住，视口 ≥1424 px 之后图表盒子恒为 1118 px，所以横向拉伸的**上限就是 1.553**。四个视口的盒子宽度都能从版式常量精确复算出来，见 E8。

#### E2 — 对照实验：把 `preserveAspectRatio` 换成 `meet`，同一个元素立刻恢复正常

| 视口 | `preserveAspectRatio="none"`（现状） | `xMidYMid meet`（对照） |
| --- | --- | --- |
| 1440×900 | X 1.553 / Y 0.933 | X 0.933 / Y 0.933 |
| 390×844 | X 0.450 / Y 0.933 | X 0.933 / Y 0.933 |

同一份 DOM、同一个 `font-size="10"`，只改缩放模式，字形比例就恢复了。这排除了"字号太小/字体不对/CJK 字体缺失"这类猜测。

#### E3 — 用户截图的反算：与实测一致

`evidence/repro/measure-user-screenshot.py` 从用户附图上逐像素量墨迹（`evidence/user-screenshot-metrics.json`）：

| 量的是什么 | 截图里 | 未拉伸时的参考值 | 倍数 |
| --- | --- | --- | --- |
| x 轴 `11-17` 的墨迹宽度 | 39 px | 25.63 px（真实 DOM 的 `getBBox`） | **1.521** |
| y 轴数字的墨迹高度 | 7 px | 7.1 px（10px 数字的大写高度） | 0.986 |

即用户截图里的横向拉伸 ≈ 1.52，与 E1 里 1440 视口的 1.553 是同一个数（差异来自截图缩放与像素取整）。反推的 SVG 盒子宽度 ≈ 1095 px，也与 1118 px 对得上（截图宽度 1175 里卡片占约 1095）。

#### E4 — 代码位置（唯一成因，逐行可核）

`src/components/console/UsageChart.tsx:81-87` —— 三个属性合起来就是 bug 本体：

```tsx
<svg
  viewBox={`0 0 ${layout.width} ${layout.height}`}   // :82  → "0 0 720 240"（固定设计尺寸）
  className="h-56 w-full"                            // :83  → CSS 盒子：高 224px，宽 = 容器宽
  role="img"
  aria-labelledby={ariaId}
  preserveAspectRatio="none"                         // :86  → 明确声明"不保持比例"
>
```

`src/components/console/chart.ts:29-36` —— 720×240 只是一个**默认设计尺寸**：

```ts
export const DEFAULT_CHART_LAYOUT: ChartLayout = {
  width: 720,
  height: 240,
  paddingTop: 16,
  paddingRight: 16,
  paddingBottom: 28,
  paddingLeft: 44,
};
```

`src/components/console/UsageChart.tsx:45` 把它当作**唯一**布局来源（没有测量、没有随宽度变化）：

```tsx
const layout = DEFAULT_CHART_LAYOUT;
```

于是 `viewBox` 的宽高比恒为 3:1，而 CSS 盒子的宽高比在 1440 下是 1118/224 ≈ 5:1 —— 两者的差就是 `1.553 × 0.933`。

`src/components/console/UsageChart.tsx:111-119`（y 轴刻度）与 `:165-175`（x 轴日期）是受害者：它们只是普通 `<text fontSize="10">`，没有任何反向补偿。

#### E5 — 作者其实已经意识到了非等比缩放，但只保护了"线"，没保护"字"

同一个文件里，线宽被显式打了补丁：

```tsx
// src/components/console/UsageChart.tsx:136
vectorEffect="non-scaling-stroke"
// src/components/console/UsageChart.tsx:151（数据点）
vectorEffect="non-scaling-stroke"
```

`vector-effect: non-scaling-stroke` 让描边**保持 1 px**，所以曲线看起来完全正常。但 SVG 里**没有**"non-scaling-text"这种东西 —— 字没有等效手段，于是只有字坏。这是"根因被局部缓解、症状被掩盖到只剩文字"的典型形态。

#### E6 — 为什么不是"换个缩放模式"就完事

如果只是把 `preserveAspectRatio` 改成 `xMidYMid meet` 而保留 `h-56`（`evidence/shots/usage-chart-1440-meet.png`），字确实正了，但 720×240 的设计比例只能等比缩到 0.933 倍：图在 1118 px 宽的卡片里只占 672 px，**左右各空出 223 px**（1118 − 720×0.9333 = 446，两侧均分；评审复算：原稿写的 111 px 少算了一倍，`usage-chart-1440-meet.png` 里 y 轴刻度落在 2236 px 截图（2×DPR）的 x≈470 处，即 235 ≈ 223 px，可作为目视复核），在 324 px 宽的手机上则缩成 324×108、上下合计空出 116 px（各 58 px）。如果把 `h-56` 一并去掉让高度自适应，那么 1118 px 宽时图高会从 224 px 变成 373 px（占屏翻倍），324 px 宽时又只剩 108 px（曲线贴平）。也就是说 `meet` 修好了字、弄坏了图。这决定了推荐方案必须是"让坐标系跟随盒子"，而不是"换个缩放模式"。

#### E7 — 全仓只有这一处把 `<text>` 放进非等比缩放的 SVG

在 `src/` 下静态扫描（`preserveAspectRatio="none"` 共 4 处 / `<text` 共 1 处）：

| 文件 | 有 `<text>` | 结论 |
| --- | --- | --- |
| `src/components/console/UsageChart.tsx:86` | **是**（`:111`、`:165`） | 唯一受害者 |
| `src/components/console/subscriptions/RevenueTrend.tsx:101` | 否 | 轴标签放在 SVG 外面的 HTML 里（`:139-143`），所以字不会变形 —— **仓内已有的正确先例** |
| `src/components/console/skills/SkillsStatsTab.tsx:60` | 否 | 纯条形图，无文字 |
| `src/components/console/intelligence/OverviewTab.tsx:171` | 否 | sparkline，无文字 |

复核记录（评审）：`findstr /s /n /c:"<text" src\*.tsx src\*.ts` 只命中 `UsageChart.tsx:111`、`:165` 两个真正的 SVG 文本节点，另 3 处是 `<textarea>`（`docs/DocCodeExample.tsx:47`、`install/InstallCommandCard.tsx:99`、`ui/Input.tsx:69`），`src/lib/captcha.ts:9` 是注释里提到的 `<text>` 元素名；`preserveAspectRatio` 在 `.tsx` 里正是上表 4 处、在 `.ts` 里 0 处。E7 的结论成立。

#### E8 — 解析复算：四个视口的盒子宽度都能由版式常量精确算出（不依赖浏览器）

评审用仓库里的版式常量把 E1 的四个盒子宽度重算了一遍，四个数字**逐位吻合**（324 / 718 / 1118 / 1118）。这说明 E1 不是一次性偶然测量，而是这套常量必然给出的结果：

```
svgWidth(vw) =
  vw < 640 ? vw − 2×16（AuthGuard.tsx:194 px-4） − 2×16（Card.tsx:27 p-4） − 2×1（Card.tsx:25 border）
           : min(1200, vw − 224)（AuthGuard.tsx:187 lg:pl-56 ＋ :194 max-w-console）
             − 2×24（sm:px-6） − 2×16 − 2×1
scaleX = svgWidth / 720                 # viewBox 宽，chart.ts:29-36
scaleY = 224 / 240 = 0.93333            # h-56 = 14rem = 224px；globals.css:85-89 未改 html 字号，1rem = 16px
```

| 视口 | 公式给出的 `svgWidth` | `measurements.json` 实测 | `scaleX`（公式 / 实测） | `scaleY` | 变形比 |
| --- | --- | --- | --- | --- | --- |
| 390×844 | 324 | 324 | 0.4500 / 0.4500 | 0.9333 | 0.482 |
| 1024×900 | 718 | 718 | 0.9972 / 0.9972 | 0.9333 | 1.068 |
| 1440×900 | 1118 | 1118 | 1.5528 / 1.5528 | 0.9333 | 1.664 |
| 1920×1000 | 1118 | 1118 | 1.5528 / 1.5528 | 0.9333 | 1.664 |

复算命令（无副作用，不写任何文件，可重跑）：

```cmd
node -e "const f=(vw)=>vw<640?vw-66:Math.min(1200,vw-224)-82;const sy=224/240;[390,1024,1440,1920].forEach(vw=>{const w=f(vw);console.log(vw,w,(w/720).toFixed(4),sy.toFixed(4),((w/720)/sy).toFixed(3));});"
```

实际输出：

```
390 324 0.4500 0.9333 0.482
1024 718 0.9972 0.9333 1.068
1440 1118 1.5528 0.9333 1.664
1920 1118 1.5528 0.9333 1.664
```

由此得到三个原稿没有说透、但直接影响结论的推论：

1. **`1440` 与 `1920` 同宽是版心封顶的结果，不是测量失误**：`max-w-console`（`tailwind.config.ts:106-108`）把控制台内容列锁在 1200 px，视口 ≥1424 px 之后图表盒子恒为 1118 px，因此横向拉伸**封顶在 1.553（变形 1.664 倍）**，不存在"越宽越糟"（§4 已据此更正；原型里那个 1.8917 来自 `prototype-measurements.json` 里人为造出的 1362 px 盒子，真实布局到不了）。
2. **唯一完全不变形的视口是 978 px**（此时 720 × 0.9333 = 672 = `svgWidth`）；1024 之所以"几乎看不出"，是因为 718/720 = 0.997 恰好贴近设计宽度 —— 设计尺寸 720 对应的正是 ≈1026 px 的视口。**这个 bug 能长期存活的真正原因是：它在最常见的 1024 附近失真只剩 6.8%，而夹具/截图多半截在 1024–1100。**
3. **用户截图的 1.521 与实测 1.553 之间那 2% 差异可以解释**：反推 `svgWidth ≈ 1095` → 视口 ≈ 1401 px（不是 1440），与"截图是裁剪图 + 窗口带滚动条"一致。E3 的结论（同一个 bug、同一个数量级）成立，无需假定第二个成因。

---

## 4. 影响面

| 维度 | 范围 |
| --- | --- |
| 页面 | `/console`（管理员概览 `OperatorOverviewPanel`，`OverviewPanel.tsx:170`）；`/console` 的成员分支（`MeUsagePanel.tsx:133`，同一个 `UsageChart`）。成员与管理员**都会**看到 |
| 组件 | `src/components/console/UsageChart.tsx` 的全部坐标轴文字；同一 root cause 还让 `r="2.5"` 的数据点变成椭圆 |
| 交互面 | 三个时间范围（`24h` / `7d` / `30d`）与四个指标页签（Requests / Input tokens / Output tokens / Errors）**全部**受影响 —— 变形来自视口宽度，与选了哪个范围无关 |
| 视口 | **视口 ≥1424 px：横向拉长封顶 1.553 倍**（变形 1.664 倍，被 `max-w-console` 的 1200 px 版心锁住，**不是**"越宽越糟"，见 E8）；1024–1424 px：1.00–1.55 倍渐进；**≈978 px 是唯一完全不变形的宽度**；640–978 px：反向被压窄到 0.64–0.93 倍；< 640 px：压窄到 0.45–0.80 倍（390 下 0.450），日期字形被挤成细长条、可读性明显下降；1024 px 附近失真只有 6.8%，几乎看不出 |
| 用户感知 | 这是登录后第一屏最关键的一张图。"刻度数字变形"直接损害控制台的专业度与可读性；窄屏下日期被压成细长条，容易看错（例如把 `11-19` 看成 `11-1`） |
| 不受影响 | 曲线的形状与数值、网格线位置、数据点悬停 tooltip（`<title>` 是文本节点，不受视觉缩放影响）、`figcaption`（HTML）、其他三张图（见 E7） |
| 无障碍 | `role="img"` + `sr-only` 摘要（`:78-80`）与 `aria-labelledby` 仍然正确，屏幕阅读器不受影响 —— 这是纯视觉缺陷，但**不修就等于默认接受一个"文字被拉伸"的图表** |

---

## 5. 候选修复

### 方案 A（推荐）—— 让坐标系跟随盒子：实测像素宽度喂给 `buildSeriesGeometry`，去掉非等比拉伸

现状的 720×240 是**设计尺寸**，不是**渲染尺寸**；`buildSeriesGeometry(series, metric, layout)` 早就把 `layout` 做成了参数（`chart.ts:138-142`），`DEFAULT_CHART_LAYOUT` 只是默认值（`chart.ts:29`）。所以正确做法是把盒子的真实像素尺寸传进去：

```tsx
// 新增 src/components/console/use-element-size.ts（约 30 行：ResizeObserver + SSR 兜底）
const svgRef = useRef<SVGSVGElement | null>(null);
const layout = useElementSize(svgRef, DEFAULT_CHART_LAYOUT);   // 首帧 720×240，挂载后换成实测

const geometry = useMemo(
  () => buildSeriesGeometry(stats.series, metric, layout),
  [stats.series, metric, layout],
);

<svg ref={svgRef} viewBox={`0 0 ${layout.width} ${layout.height}`} className="h-56 w-full" ...>
  {/* preserveAspectRatio 直接删掉：viewBox 与盒子同尺寸，缩放恒为 1:1 */}
```

因为 `viewBox` 的宽高比此时**等于**盒子的宽高比，`preserveAspectRatio` 无论取什么值缩放都是 1:1，"文字被拉伸"这一整类问题从根上消失（数据点也恢复成正圆）。

* 侵入性：**中**。新增 1 个约 30 行的 hook；`UsageChart.tsx` 改约 10 行；`chart.ts` 不动；`fontSize` / `padding` 全部不动，视觉规格（高 224 px、内边距 44/16/16/28）保持不变。
* 风险：**低–中**。首帧用 720×240 兜底，挂载后一帧内换成实测值（`useEffect` 之后；若用 `useLayoutEffect` 可在绘制前完成，但服务端渲染会告警，仓库里也没有先例）；SSR 与首次客户端渲染的标记完全一致，**不会**产生 hydration mismatch。宽高比变化时 `labelIndexes`（`pickLabelIndexes`，`chart.ts:120`）会自然重算，不需要额外逻辑。
* 工作量：**M**（半天内，含测试）。
* 顺带收益：手机宽度下不再把日期压成 0.45 倍。代价是绘图区的左边距变成真实的 44 px（窄屏下约占 13% 宽度），曲线可画区域略窄一点 —— 这是"字形正确"必然的代价，且 `paddingLeft` 的语义从此与像素一致。

### 方案 B —— 把轴标签搬出 SVG，用 HTML 渲染

照 `RevenueTrend.tsx:139-143` 的既有先例，x 轴日期用 `<div className="flex justify-between text-[10px]">`，y 轴刻度用绝对定位的 `<span style={{ top: '…%' }}>`。SVG 里只留几何。

* 侵入性：**中–大**。要重排 `figure` 的 DOM（SVG + 两个 HTML 层），y 刻度需要 `position: relative` + 百分比定位，网格线与标签的对齐要靠 padding 手工配平。
* 风险：**中**。文字永远 1:1、永远清晰（这是它最大的优点），但标签与网格线的像素级对齐从此依赖两套坐标系；`paddingLeft` 这类常量要重新分配职责。**另外 B 只解决文字**：SVG 仍带 `preserveAspectRatio="none"`，留在 SVG 里的 `<circle r="2.5">` 依旧是椭圆（评审更正，原稿称 B 也能修数据点）。
* 工作量：**M–L**。

### 方案 C —— 保留拉伸，但给每个 `<text>` 反向缩放

`transform={`translate(${x} ${y}) scale(${1/sx} ${1/sy})`}`，用实测比例抵消变形。

* 侵入性：**中**。仍然需要方案 A 的测量 hook（比例只能量出来），另外每处 `<text>` 的锚点（`text-anchor`、`:169` 的三态 anchor）都要跟着 transform 重新推导。
* 风险：**中–高**。锚点数学易错（`:169` 已经把 `start/middle/end` 三态混在一个表达式里），首尾标签会先偏出可视区；可读性明显变差。
* 工作量：**M**。**收益不高于 A，复杂度更高**，不推荐。

### 方案 D —— 一行改掉 `preserveAspectRatio`（应急止血）

`preserveAspectRatio="none"` → `"xMidYMid meet"`，同时把 `h-56` 换成自适应高度。

* 侵入性：**极小**（2 个类名/属性）。
* 风险：**中**。图的高度不再固定：1440 下从 224 px 变成 373 px（占屏翻倍），390 下缩到 108 px（曲线贴成一条）。字形正确，但版式被破坏（见 E6 的对照图）。
* 工作量：**XS**。只适合"今天就要出包、明天再排正式修复"的场合。

### 对比表

| 方案 | 字形正确 | 版式不变 | 不改视觉规格 | 侵入性 | 风险 | 工作量 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **A 实测尺寸喂 `buildSeriesGeometry`** | ✅ 1:1 | ✅ 高仍 224 | ✅ | 中 | 低–中 | M | 复用已存在的 `layout` 参数；一次解决文字 + 数据点椭圆 |
| B HTML 轴标签 | ✅ | ✅ | ✅ | 中–大 | 中 | M–L | 有仓内先例；对齐要人工配平；**修不掉数据点椭圆**（评审更正） |
| C 文字反向缩放 | ✅ | ✅ | ✅ | 中 | 中–高 | M | 仍需测量，锚点数学易错，收益不高于 A |
| D 只改 `preserveAspectRatio` | ✅ | ❌ 高度失控 | ❌ | 极小 | 中 | XS | 应急止血 |

---

## 6. 推荐修复

**采用方案 A：把 SVG 盒子的实测像素尺寸作为 `buildSeriesGeometry` 的 `layout`，让 `viewBox` 与盒子同尺寸，删除 `preserveAspectRatio="none"`。**

理由：

1. **它修的是根因，不是症状。** 根因是"坐标系比例 ≠ 盒子比例"（E4）。A 让两者恒等，于是文字、数据点、将来任何新增的 `<text>` 都自动正确；B/C/D 都是在比例不等的前提下做补偿。
2. **它不需要新概念。** `buildSeriesGeometry(series, metric, layout)` 收的第三个参数就是布局（`chart.ts:138-142`），`DEFAULT_CHART_LAYOUT` 早就写好了当默认值；A 只是第一次真的把测量值传进去。几何算法、`niceCeil`、`pickLabelIndexes`、`ticks`、`padding` 一行都不用改，`tests/ui/chart.test.ts` 的既有断言也全部继续成立。
3. **它保住了设计规格。** 卡片高度仍是 `h-56`（224 px）、内边距仍是 44/16/16/28、字号仍是 10，用户的版式观感不变 —— 这是 D 做不到的。
4. **它同时修掉第二个症状。** 数据点在 1440 下是 7.76 × 4.67 的椭圆（E1），A 之后必然是正圆（5 × 5 = `r 2.5` 的真实尺寸）；**B 修不掉这个症状** —— B 只把文字搬到 HTML，SVG 仍带 `preserveAspectRatio="none"`，留在 SVG 里的 `<circle>` 依旧被拉成椭圆（评审更正：原稿称"B 也能修"，只有把数据点也搬出 SVG 才成立）；C 也修不掉（`<circle>` 的 `transform` 会让位置与半径一起偏移）。
5. **它可以在没有 `ResizeObserver` 的老浏览器上安全退化**：hook 拿不到 API 时保留 `DEFAULT_CHART_LAYOUT`，图仍然能画（回到今天的轻微变形，而不是白屏）。这与仓库既有的 `useMediaQuery`（`src/components/console/use-media-query.ts:12-27`）同一套"能用就用、不能用就用兜底"的写法。

**但 A 的原稿写法还缺五条落地边界**（测量目标、零尺寸容器、setState 去重、首帧换帧、必须删除而非保留 `preserveAspectRatio`），另外修复节点极易踩到仓库 i18n 测试的三条暗礁 —— 全部列在文末《评审结论》里，实施时以那一节为准。

**附带的最小护栏（建议与修复同一批落地）**：一条静态扫描测试，把 E7 的结论变成红灯 ——

> 任何同时出现 `<text` 与 `preserveAspectRatio="none"` 的 `src/components/**/*.tsx` 文件判失败（今天恰好只命中 `UsageChart.tsx` 一个，修完归零）。
> 再加一条纯函数用例：`buildSeriesGeometry` 在 `{width: 1122, height: 224}` 与 `{width: 324, height: 224}` 两种布局下都把点放在 `[paddingLeft, width-paddingRight]` 内，且 `labelIndexes` 始终包含首尾（呼应 `chart.test.ts:60-69`、`:91-101`）。

**验收方式**（修复节点照此自证）：

1. `python docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/measure-usage-chart.py` 重跑，四个视口的 `yAxisTick.scaleX / scaleY` 都必须 ≈ `1.000 / 1.000`；
2. 同一脚本里的 `dataDot.screenDiameter` 在两个方向上相等（正圆）；
3. 截图上目视 y 轴 `500` 与 x 轴日期恢复正常字形（对照 `evidence/shots/usage-chart-1440-meet.png` 的字形、`evidence/shots/usage-card-1440.png` 的版式）；
4. `npm run typecheck`、`npm test`、`npx vitest run --config tests/ui/vitest.config.ts` 全绿；
5. 手机宽度 390 下日期只剩约 11.5 px 宽的问题消失（字形恢复原始比例，见 `evidence/shots/usage-chart-390.png` 与修复后的对照）。

---

## 7. 证据清单

| 路径 | 内容 |
| --- | --- |
| `evidence/shots/usage-chart-1440.png` | 现状（1440 视口）：文字被横向拉伸 |
| `evidence/shots/usage-chart-1440-meet.png` | 对照实验：同一张图换成 `meet`，字恢复正方，但左右留白 |
| `evidence/shots/usage-chart-390.png` | 手机宽度：日期字形被横向压窄成细长条 |
| `evidence/shots/usage-card-1440.png` | 整张 USAGE 卡片现状（含 `figcaption`） |
| `evidence/shots/user-yaxis-zoom.png`、`user-xaxis-zoom.png` | 用户附图 4 倍放大 |
| `evidence/shots/prototype-compare-1122.png`、`prototype-compare-390.png` | 方案 A 的原型对照（上：现状；下：`viewBox` = 实测尺寸） |
| `evidence/measurements.json` | 四个视口 ×（现状 / `meet`）的全部量测 |
| `evidence/user-screenshot-metrics.json` | 用户截图反算：横向 1.521 倍 |
| `evidence/prototype-measurements.json` | 原型里两种渲染的 `scaleX / scaleY`（现状 1.8917/0.9333 vs 修复 1.0/1.0） |
| `evidence/repro/seed-db.mjs` | 隔离复现库生成（复制真实库、喂 7 天流量、铸造 admin 会话） |
| `evidence/repro/measure-usage-chart.py` | 真实页面量测 + 截图 + `meet` 对照实验 |
| `evidence/repro/measure-user-screenshot.py` | 从用户截图上量拉伸倍数 |
| `evidence/repro/shoot-prototype.py`、`axis-text-prototype.html` | 方案 A 的独立原型（不依赖 dev server） |
| `evidence/repro/check-evidence.py` | 自检脚本：本表里点到的每个文件都必须真的存在（评审复核：26/26 通过，退出码 0；其中 18 条来自本节，另 8 条是文末《评审结论》再次引用的同一批文件 —— 该脚本取的是 `## 7. 证据清单` 之后的全部反引号路径） |
| `evidence/repro/.gitignore` | 忽略每次重跑生成的 `db/` 与临时 `session.txt` |

---

## 评审结论

> **评审对象**：本文（`analysis.md`；黑板 `plan/current` 指向同一处）。
> **评审方法**：源码逐行核对（`UsageChart.tsx` / `chart.ts` / `Card.tsx` / `AuthGuard.tsx` / `tailwind.config.ts` / `globals.css` / `format.ts` / 全部相关测试）+ 用版式常量做**解析复算**（E8，无副作用命令行）+ 复核 E7 的静态扫描边界。
> **评审没做什么**：没有启动浏览器重跑量测脚本 —— `measure-usage-chart.py` / `shoot-prototype.py` 会覆盖 `evidence/measurements.json` 与 `evidence/shots/` 下的全部截图，而本节点只允许改 `analysis.md`。因此 E1/E2/E3 的原始量测仍以诊断节点产物为准；评审增加了**独立的一致性校验**（E8 用四个版式常量复算出与实测逐位相同的盒子宽度），足以排除"数字是编的/是旧数据"这类怀疑。也没有改动任何 `src/`，没有 `git commit`。

### 一、根因证据审计

| 审计问题 | 结论 | 依据 |
| --- | --- | --- |
| 被点名的代码**真的在执行路径上**吗？ | ✅ 是 | `UsageChart` 全仓只有两个调用点：`OverviewPanel.tsx:170`（管理员概览）与 `me/MeUsagePanel.tsx:133`（成员我的用量），没有第三个包装层、没有按角色分支的第二份实现。`:82` `viewBox`、`:83` `h-56 w-full`、`:86` `preserveAspectRatio="none"` 三个属性就写在被渲染的那个 `<svg>` 上 |
| 有没有**反例**（别的地方也这样却没坏）？ | ✅ 已排除 | 仓内另 3 处 `preserveAspectRatio="none"`（`RevenueTrend.tsx:101`、`SkillsStatsTab.tsx:60`、`intelligence/OverviewTab.tsx:171`）**都不含 `<text>`**；`findstr` 复核 `<text` 只命中 `UsageChart.tsx:111`、`:165`（其余 3 处是 `<textarea>`，`captcha.ts:9` 是注释）。即"非等比 SVG + 文本"这个组合全仓仅此一例，与"只有这张图的字坏"完全对应 |
| 引用的证据**真的能解释症状**吗？ | ✅ 能，而且是唯一自洽的解释 | (a) `scaleX = 盒子宽/720`、`scaleY = 224/240` 由 `getScreenCTM()` 直接给出，实测值 1.553/0.933 与这两个比值逐位相同；(b) 决定性的一条是 **E5**：`vector-effect="non-scaling-stroke"`（`:136`、`:151`）让描边保持 1 px，所以"线正常、字与数据点坏"这一独特症状组合被完整复现 —— 任何字号/字体/CJK 缺失类假设都无法解释"几何是对的、字形是坏的"；(c) E2 的单变量对照（同一 DOM、同一 `font-size="10"`，只把 `meet` 换上去，缩放立刻变成 0.933/0.933）排除了所有非几何解释 |
| 证据的**数字可信**吗？ | ✅ 复核通过（并补了一处错误、一条解释） | E8 用 `AuthGuard` 的 `lg:pl-56`/`max-w-console px-4 sm:px-6` + `Card` 的 `border`/`p-4` + `h-56`=14rem=224px 复算，四个视口的 `svgWidth` 与 `measurements.json` **逐位相同**（324/718/1118/1118） |
| 有没有**遗漏的解释**需要补？ | ⚠️ 有两处，已补 | ① 1440 与 1920 盒子同宽（1118）原稿没有解释，读者容易当成测量失误 → E1 第 4 点 + E8 第 1 点：`max-w-console: 1200px` 封顶；② 用户截图 1.521 与实测 1.553 的 2% 差异原稿只说"对得上" → E8 第 3 点：反推视口 ≈1401 px，差异来自裁剪与滚动条。**没有**发现第二成因 |
| 影响面写得对吗？ | ⚠️ 一处数值不准，已更正 | 原稿"≥1280 px 横向拉长 1.4–1.9 倍（越宽越糟）"不成立：真实上限是 1.553，且视口 ≥1424 px 后不再变化；那个 1.9 来自原型里人为造的 1362 px 盒子（`prototype-measurements.json`），真实版心到不了。§4 已按 E8 重写 |
| 有没有**算错**的数字？ | ⚠️ 一处，已更正 | E6"`meet` 下左右各空出约 111 px"少算一倍：1118 − 720×0.9333 = 446，两侧各 **223** px（`usage-chart-1440-meet.png` 里 y 刻度落在 2236 px 截图的 x≈470，即 235，可目视复核）。该更正只会**加强**"`meet` 不可取"的结论 |

**根因结论：维持原判，且证据链现在闭合。** 根因是坐标系与盒子比例不等（`viewBox` 3:1 vs 盒子 4.99:1 @1440），`preserveAspectRatio="none"` 把非等比缩放显式化，`<text>` 没有任何对抗手段（SVG 无 `non-scaling-text`），而描边靠 `vector-effect` 逃过一劫 —— 于是只剩文字与 `r="2.5"` 的圆点变形。

### 二、候选修复审计

**方案 A（实测尺寸喂 `buildSeriesGeometry`）—— 方向正确，但原稿写法有 5 条边界没覆盖，必须补进实施要求：**

- **A1 测量目标与自反馈环**。观察 `<svg>` 自身**只**在两个维度都由 CSS 决定时安全（`h-56` 固定 224 px + `w-full`）；一旦有人把 `h-56` 改成自适应高度，就会形成 `viewBox → 固有尺寸 → 测量 → viewBox` 的 ResizeObserver 自反馈环（浏览器会报 "ResizeObserver loop completed with undelivered notifications"，且数值来回跳）。→ 观察外层 `<figure>`（尺寸与 SVG 无关）最稳；若坚持观察 `<svg>`，必须把这条不变量写进 hook 的 docstring。
- **A2 零尺寸 / 隐藏容器**。`display:none` 的卡片（打印样式、折叠页签、后台 tab、`opacity-0` 未测量前的弹层）`contentRect` 是 0×0。写进 `viewBox` 会得到 `viewBox="0 0 0 224"` —— `chart.ts:150-152` 的 `Math.max(1, …)` 只保住内宽，救不了"视口宽 0 导致整张图消失"。→ 非正测量值必须**忽略并保留上一次有效布局**，同时对 `width/height` 做下界钳制（`≥ paddingLeft+paddingRight+1` / `≥ paddingTop+paddingBottom+1`）。
- **A3 setState 去重（并发边界）**。若把 `{width,height}` 当对象存进 state，每次 observer 回调都产生新引用 → 再渲染 → 再测量。→ 存两个 number 原语（React 对相同原语会 bail out），或在 set 之前比较旧值。
- **A4 首帧换帧到底可不可见**。原稿只说"一帧内换成实测值"，没说清现实里为什么看不见。评审补充：**两个调用点都在骨架屏之后才挂载图表** —— `OverviewPanel.tsx:170-174`（`stats.data ? <UsageChart/> : <LoadingBlock/>`）、`MeUsagePanel.tsx:58-75` 的 `MeUsageSkeleton` 与 `:88`/`:133` 的 `MeUsageLoaded`。首帧根本没有这个 `<svg>`，所以默认布局 → 实测布局的换帧不会产生可见跳动。**这条要写进修复说明**，否则下一个人会去换 `useLayoutEffect`（服务端渲染会告警，仓库的 `use-media-query.ts:12-27` 也没这么写）。
- **A5 必须"删掉"而不是"保留" `preserveAspectRatio`**。删掉后默认是 `xMidYMid meet`：在 A3/A4 那种瞬时不同步窗口里它只会**留白**；若保留 `="none"`，同样窗口里会重新引入变形。二者取舍没有悬念。

**方案 B（HTML 轴标签）—— 原稿高估了它。** 除了它自己承认的对齐成本，B **修不掉数据点椭圆**：文字搬出 SVG 后 `preserveAspectRatio="none"` 仍在，`<circle r="2.5">` 继续被拉成 7.76 × 4.67（只有把数据点也搬成 HTML 才成立，那就不是 B 了）。原稿在 §6 第 4 点称"B 也能修"，已在原处更正。结论：只适合当作"顺带重构标签层"的后续项，不作为本次修复。

**方案 C（文字反向缩放）—— 边界比原稿说的更糟。** 除了需要同一套测量 hook，`UsageChart.tsx:169` 已经把 `start/middle/end` 三态混在一个表达式里；叠加 `translate+scale` 后，首尾标签的锚点会先被推出可视区（`x=paddingLeft=44` 用 `start`、`x=width-16` 用 `end`，反缩放后视觉边界整体左移/右移）。修错一次就是"标签跑出卡片"。不推荐。

**方案 D（一行 `meet`）—— 只能应急。** E6 的对照图与更正后的 223 px 留白、以及 224→373 px 的高度失控，都说明它是拿版式换字形。仅在"今天必须出包"时用。

**A 是"最小改动"吗？** 是，而且证据很硬：`chart.ts` **一行都不用改**（`buildSeriesGeometry` 第三个参数就是 `layout`，`chart.ts:138-142`；`DEFAULT_CHART_LAYOUT` 保持原值，`chart.ts:29-36`），`tests/ui/chart.test.ts` 的全部断言继续成立，`UsageChart.tsx` 只动 `:45` 的 `const layout = DEFAULT_CHART_LAYOUT;`、`geometry` 的 `useMemo` 依赖、`<svg>` 的 `ref` 与 `preserveAspectRatio`。新增代码只有"把一个早就存在的参数喂上真实值"+ 一个约 30 行的 hook（放 `src/components/console/use-element-size.ts`，与同目录 `use-media-query.ts` 风格一致）。更"小"的选项只有 D 与"去掉 `h-56`"，两者都以版式为代价，不算真修。

**会不会引入新回归？逐条查过，均已排除：**
- **移动端标签碰撞**：`formatBucketLabel`（`format.ts:86-91`）产出的标签恒为 5 字符（`14:00` / `06-01`），10 px 下约 25.6 用户单位；修复后内宽 = `svgWidth − 60`，6 个标签不重叠需要间距 ≥ 25.6 → `svgWidth ≥ 188`（视口 ≥ 254 px）。现有任何视口都远大于此（390 视口：间距 52.8 px）。今天"不重叠"是因为字被压到 11.5 px，修复后是**正常宽度且不重叠**，不是变拥挤。
- **y 刻度空间**：标签右端固定在 `paddingLeft − 8 = 36`（`UsageChart.tsx:112`），`formatCompactNumber` 最多 4–5 字符（`format.ts:20-28`，如 `2.5M`）≈ 20–26 px < 36 ✅。
- **SSR / hydration**：首帧服务端与客户端都用 `DEFAULT_CHART_LAYOUT`（720×240），标记一致，无 mismatch。
- **既有测试**：`renderToStaticMarkup`（`tests/ui/render.test.tsx:79-122`）不跑 effect，断言仍看到 `viewBox="0 0 720 240"` 与 3 个 `<circle>`；`tests/ui/pages.test.ts:308-314` 只查 `<svg` / `role="img"` / `buildSeriesGeometry` / 无 canvas / 无 img。
- **i18n 三条暗礁（原稿完全没提，是本次最容易踩的坑）**：
  1. `tests/ui/i18n-coverage.test.ts:489-494` —— `src/components`、`src/app` 里出现**任何汉字**即失败。本报告是中文写的，注释/文案直接抄进代码就会红；新 hook 的注释必须是英文。
  2. 同文件 `:511-519` —— 新文件会被递归扫描（`:480` `sourceFiles('components')`）；只要在 copy 位置（`aria-label` / `title` / `placeholder` / `label` / `hint` / `alt`、或两词以上的 JSX 文本）出现英文字面量就失败。hook 里不要写这类属性。
  3. 同文件 `:521-529` —— `UsageChart.tsx` 在 `:416` 的 COPY_DEBT_ALLOWLIST 里，那一行要求"仍然有债可还"。顺手把那 3 条英文字面量翻译掉会让该行变 stale，测试同样失败。**修复节点不要顺手做 i18n。**
- **CLAUDE.md 规范**：单文件 ≤1000 行、单函数 ≤60 行、参数 ≤5、公开 API 必须 docstring、注释只写"为什么"（`CLAUDE.md:24-45`）→ 新 hook 要带 docstring，`UsageChart` 的渲染函数不要因为挂钩子而变长。

### 三、最终推荐修复（唯一结论）

> **采用 A′ = 方案 A + 上面 A1–A5 五条边界约束。** 一句话：用外层 `<figure>` 的实测像素尺寸作为 `buildSeriesGeometry` 的 `layout`，让 `viewBox` 与盒子同尺寸，并**删除** `preserveAspectRatio`。

**改动清单（给修复节点的文件边界）**

| 文件 | 动作 | 说明 |
| --- | --- | --- |
| `src/components/console/use-element-size.ts` | **新增**（约 30 行） | `'use client'`；ResizeObserver + 非正值忽略 + number 原语去重 + docstring；**不得**出现汉字或 copy 位置的英文字面量 |
| `src/components/console/UsageChart.tsx` | 改约 10 行 | `:45` 换成 hook 派生布局；`geometry` 的 `useMemo` 依赖加 `layout`；`<figure ref>` + `<svg>` 去掉 `preserveAspectRatio`；其余（字号、padding、`vectorEffect`、`<title>`、`sr-only`、`figcaption`）**一行不动** |
| `src/components/console/chart.ts` | **不改** | `buildSeriesGeometry` / `DEFAULT_CHART_LAYOUT` 原样复用 |
| `tests/ui/pages.test.ts` | 建议 +1 条 | 静态扫描护栏（见验收第 5 条） |
| `tests/ui/chart.test.ts` | 建议 +1 条 | 两种实测布局下的边界断言（见验收第 6 条） |

```tsx
// 新文件 src/components/console/use-element-size.ts（'use client'，英文注释）
export function useElementSize(
  ref: RefObject<HTMLElement | null>,
  fallback: { width: number; height: number },
): { width: number; height: number }   // ResizeObserver；非正测量值忽略；number 原语去重（A2/A3）

// src/components/console/UsageChart.tsx（改动约 10 行）
const figureRef = useRef<HTMLElement | null>(null);            // A1：量外层 figure，不量 svg
const size = useElementSize(figureRef, DEFAULT_CHART_LAYOUT);   // 首帧 = 默认值（hydration 安全）
const layout = useMemo<ChartLayout>(() => ({
  ...DEFAULT_CHART_LAYOUT,
  width: Math.max(DEFAULT_CHART_LAYOUT.paddingLeft + DEFAULT_CHART_LAYOUT.paddingRight + 1, size.width),
  height: Math.max(DEFAULT_CHART_LAYOUT.paddingTop + DEFAULT_CHART_LAYOUT.paddingBottom + 1, size.height),
}), [size.width, size.height]);                                 // A2/A3

const geometry = useMemo(
  () => buildSeriesGeometry(stats.series, metric, layout),
  [stats.series, metric, layout],
);

<figure ref={figureRef} className="m-0">
  <svg viewBox={`0 0 ${layout.width} ${layout.height}`} className="h-56 w-full"
       role="img" aria-labelledby={ariaId}>                     {/* A5：不写 preserveAspectRatio */}
```

**为什么是它（一句话版）**：它是唯一让"坐标系比例 = 盒子比例"的改法 —— 文字、数据点、以及将来任何新增的 `<text>` 都自动正确，且不改 `chart.ts` 一个字符、不改任何视觉规格（高 224 px、内边距 44/16/16/28、字号 10）；B 在同样侵入性下修不掉数据点椭圆，C 的锚点数学更容易错，D 用版式换字形。**唯一的代价**是窄屏下绘图区左边距从此是真实的 44 px（324 px 宽时占 13.6%），这是"字形正确"的必然结果，也正是 `paddingLeft` 本来想表达的意思。

### 四、修正后的验收清单（替换 §6 原 5 条）

1. 重跑 `python docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/measure-usage-chart.py`：四个视口的 `yAxisTick.scaleX ≈ scaleY ≈ 1.000`（`viewBox` = 盒子 CSS px，CTM 恒等），`xAxisLabel` 同理；
2. `dataDot.screenDiameter` 两向相等（5 × 5，`r=2.5` 的真实尺寸）；
3. 版式零变化：卡片高度仍 224 px（`h-56` 未动）、内边距 44/16/16/28、`fontSize="10"`；1440 视口下与 `evidence/shots/usage-card-1440.png` 逐块比对，只有字与圆点的形状变化；
4. `npm run typecheck`；`npm test`（根 config 只跑 `tests/unit/**`，见 `vitest.config.ts:17-26`）；`npx vitest run --config tests/ui/vitest.config.ts`（控制台套件，含 `render` / `pages` / `i18n-coverage`）；
5. 建议补的护栏（与修复同批）：`tests/ui/pages.test.ts` 加一条静态扫描 —— 任何同时含 `<text` 与 `preserveAspectRatio="none"` 的 `src/components/**/*.tsx` 判失败（今天恰好命中 `UsageChart.tsx` 一个，修完归零；测试文件在 `tests/` 下，不触发 i18n 扫描）；
6. 建议补的纯函数用例：`buildSeriesGeometry(SERIES, 'requests', {...DEFAULT_CHART_LAYOUT, width: 1122})` 与 `width: 324` 两种布局下，点都落在 `[paddingLeft, width−paddingRight]`、`labelIndexes` 含首尾（呼应 `chart.test.ts:91-101`）；
7. 窄屏 390 视口：日期恢复到 25.6 px 字形且间距 52.8 px 不重叠（今天是被压成 11.5 px）；y 轴 `500` 不再"胖扁"；
8. 隐藏后再显示（`display:none` → 可见）的卡片，图表尺寸正确恢复，不出现 0 宽 `viewBox`（A2 的手工验证）。

### 五、剩余风险与已知缺口

- 量测环境仍是**手动 + Playwright 脚本**，没有进 CI：字体渲染随系统字体（`globals.css:96-99` 的系统字体栈）略有差异，`getBBox` 宽度在不同机器上会有 ±0.5 px 波动，所以 `scaleX ≈ 1.000` 用容差（±0.01）判定，不写死。
- 真正的"绝对正确"验证只有一条：`viewBox` 与盒子同尺寸后 `getScreenCTM()` 必为恒等，这一条与字体无关 —— 因此验收第 1 条是硬的。
- 若后续把 `h-56` 改成自适应高度（例如为了更矮的卡片），A1 的自反馈环会立刻复活，必须同时改测量目标或改用固定高度。**这一条建议写进 `chart.ts` 或 hook 的注释里。**
- 本次评审未在真实浏览器里重跑修复前后的截图（受"只改 `analysis.md`"约束），因此第 1、2 条验收仍需修复节点自己跑通并留档。

---

## 实施过程发现的方案缺陷

按 A′ 落地时撞到两处问题，都已在实现里绕开，并回写到本节（最终结论不变，只是"怎么做"要改）。

### D1 —— A1「量外层 `<figure>`」会在纵向留下 8% 的压扁

A1 的原意是「别让测量结果反喂尺寸」，但它指定的测量对象（外层 `<figure>`）高度并不等于 SVG 的盒子高度：`<figure>` 里除了 `<svg>` 还有 `sr-only` 摘要段与 `figcaption`（`UsageChart.tsx:103-107`、`:213-223`）。实测：

| 视口 | `<figure>` | `<svg>` | 若把 figure 高度当 viewBox |
| --- | --- | --- | --- |
| 390×844 | 324 × 244 | 324 × **224** | scaleY = 224/244 = 0.918 |
| 1024×900 | 718 × 244 | 718 × **224** | scaleY = 0.918 |
| 1440×900 | 1118 × 244 | 1118 × **224** | scaleY = 0.918 |

即按 A1 字面实施，横向是 1.000 了，纵向仍被压到 0.918（**1.089 倍变形**）—— 用户看到的"扁"只会轻一点，不会消失。

修改后的做法：**测量 `<svg>` 自身**，并把 A1 真正要防的自反馈环落到不变量上 —— SVG 的两维都由 CSS 决定（`w-full` 跟卡片、`h-56` 固定 224 px），高度与 SVG 自己的 `viewBox` 无关，因此不存在 `viewBox → 固有高度 → 测量 → viewBox` 的环。这条不变量写进了 hook 的 docstring 与 `UsageChart.tsx` 的注释，另外有一条测试盯着 `h-56 w-full` 不被改成自适应高度。

### D2 —— 给 `tests/ui/pages.test.ts` 加断言会同时打破第二本行数登记簿

评审说「护栏测试放进 `pages.test.ts` / `chart.test.ts`，因为 `tests/` 不触发 i18n 扫描」。这句是对的，但漏了一本账：`tests/users-admin-ui/readme-contract.test.ts:888-903` 会拿 `.claude-index/config.md` 里登记的每个文件行数与磁盘逐条比对（`config.md` 是被 git 跟踪的，尽管 `.claude-index/` 写在 `.gitignore` 里）。给 `pages.test.ts` 加 20 行后立刻变红：`tests/ui/pages.test.ts: 1575 registered vs 1595`。

处理：护栏照评审建议落位，同时把 `.claude-index/config.md` 的登记值从 1575 改成 1595。这也是「改动文件边界」比评审清单多一个文件的原因（共 4 个文件 + 1 个新增）。

---

## 实施记录（修复节点）

### 一、改动清单

| 文件 | 动作 | 内容 |
| --- | --- | --- |
| `src/components/console/use-element-size.ts` | **新增**（78 行） | `'use client'`；`useElementSize(ref, fallback)` → `{ width, height }`（CSS px，取整）。ResizeObserver + 挂载时先量一次（首帧下一次绘制即可正确）；0 / 负 / 非有限的测量整块丢弃（A2）；两个 number 原语分别 setState（A3）；docstring 写明「两维必须都由 CSS 决定」（A1） |
| `src/components/console/UsageChart.tsx` | 改 5 行 / 加 31 行（227 行） | `:51-65` 新增 `svgRef` + `useElementSize` + `layout = { ...DEFAULT_CHART_LAYOUT, width/height 取实测并钳到 MIN_CHART_* }`；`geometry` 的 `useMemo` 依赖加 `layout`；`:107` 给 `<svg>` 加 `ref`；**删除** `preserveAspectRatio="none"`（A5）。字号、padding、`vectorEffect`、`<title>`、`sr-only`、`figcaption` 一行未动 |
| `tests/ui/pages.test.ts` | +2 条断言（+20 行） | ① 静态扫描：`src/components/**/*.tsx` 里同时出现 `<text` 与 `preserveAspectRatio="none"` 即失败（修复前恰好命中 `UsageChart.tsx` 一个，修完归零）；② 反向护栏：`UsageChart.tsx` 必须仍有 `useElementSize(` + `h-56 w-full`，且不再出现 `preserveAspectRatio` |
| `tests/ui/chart.test.ts` | +1 条断言（+23 行） | 324 / 718 / 1118 / 1122 四种实测宽度下，首末点落在 `[paddingLeft, width − paddingRight]`、全部点在内框内、无 `NaN`、`labelIndexes` 含首尾 |
| `.claude-index/config.md` | 改 1 个数字 | `tests/ui/pages.test.ts` 行数登记 1575 → 1595（见 D2） |

`chart.ts` **未改动**：`buildSeriesGeometry(series, metric, layout)` 的第三个参数本来就是布局，`DEFAULT_CHART_LAYOUT` 仍是首帧兜底值。新 hook 78 行、`UsageChart.tsx` 227 行，都在 1000 行硬上限内、也低于 400 行的建议值，因此不需要进 `config.md` 的 400 行登记。

### 二、A1–A5 的落地对应

| 边界 | 落地位置 |
| --- | --- |
| A1 测量目标 / 自反馈环 | 量 `<svg>` 自身 + 不变量「两维都由 CSS 决定」（`use-element-size.ts` docstring、`UsageChart.tsx:52-56`、`pages.test.ts` 的 `h-56 w-full` 断言）；偏离评审字面建议的原因见 D1 |
| A2 零尺寸 / 隐藏容器 | hook 的 `toUsableSize` 丢弃 0 / 负 / 非有限值并保留上一次有效布局；组件里再钳 `MIN_CHART_WIDTH / MIN_CHART_HEIGHT = 内边距之和 + 1` |
| A3 setState 去重 | hook 用 `setWidth` / `setHeight` 两个函数式更新，值相同即返回旧原语（React bail out），observer 回调不会自激 |
| A4 首帧换帧 | 未改成 `useLayoutEffect`。两个调用点都在骨架屏之后才挂载图表（`OverviewPanel.tsx:170`、`me/MeUsagePanel.tsx:133`），首帧根本没有这个 `<svg>`；SSR 与首次客户端渲染都用 `DEFAULT_CHART_LAYOUT`，标记一致，无 hydration mismatch |
| A5 删除而非保留 | `preserveAspectRatio` 整个属性被删除（默认 `xMidYMid meet`：瞬时不同步窗口里只会留白，不会重新引入变形） |

### 三、复验数字（修复前 → 修复后）

同一台机器、同一份隔离复现库、`device_scale_factor=2`、浅色主题。修复前基线用诊断节点的 `measurements.json`，并用同一脚本（`verify-axis-text-fix.py`，新脚本，**不覆盖**任何既有证据）在改代码之前重跑了一次复核；修复后用同一脚本输出 `measurements-after-fix.json`。

| 视口 | `viewBox`（前 → 后） | 文字 `scaleX / scaleY`（前 → 后） | 数据点屏幕直径（前 → 后） |
| --- | --- | --- | --- |
| 390×844 | `0 0 720 240` → `0 0 324 224` | 0.450 / 0.933 → **1.000 / 1.000** | 2.25 × 4.667 → **5 × 5** |
| 1024×900 | `0 0 720 240` → `0 0 718 224` | 0.997 / 0.933 → **1.000 / 1.000** | 4.986 × 4.667 → **5 × 5** |
| 1440×900 | `0 0 720 240` → `0 0 1118 224` | 1.553 / 0.933 → **1.000 / 1.000** | 7.764 × 4.667 → **5 × 5** |
| 1920×1000 | `0 0 720 240` → `0 0 1118 224` | 1.553 / 0.933 → **1.000 / 1.000** | 7.764 × 4.667 → **5 × 5** |

补充读数：

- `getScreenCTM()` 的 `a / d` 在四个视口全部是 `1 / 1` —— 这是评审所说「硬的那一条」，与字体无关；x 轴日期的 `scaleX / scaleY` 同样 1.000 / 1.000。
- **版式零变化**：`<svg>` 盒子仍是 324 / 718 / 1118 × **224**（`h-56` 未动），`<figure>` 仍是 × **244**，`fontSize="10"` 未动，内边距仍是 44 / 16 / 16 / 28。
- 390 视口下 x 轴日期的屏幕宽度 **11.53 px → 26.17 px**（字形恢复原始比例），6 个标签间距 52.8 px，**不重叠** —— 与评审预判的 25.6 px / 52.8 px 一致，是「正常宽度且不拥挤」。
- 四个指标页签（Requests / Input tokens / Output tokens / Errors）与三个时间范围（24h / 30d / 7d）逐个切换，`viewBox` 恒为 `0 0 1118 224`，`ctm.a = ctm.d = 1`。
- 隐藏再显示（A2 手工验证）：`display:none` 期间 `viewBox` 保持 `0 0 1118 224`（盒子 0 × 0 的测量被丢弃，没有塌成 `0 0 0 224`），恢复显示后仍是 `0 0 1118 224`，窗口缩到 1024 后自动变成 `0 0 718 224`。探针结论 PASS。
- 截图：`after-fix-usage-chart-1440.png`、`after-fix-usage-card-1440.png`、`after-fix-usage-chart-390.png`、`after-fix-usage-card-390.png`（另加 1024 / 1920 各两张）。目视 y 轴 `500` 与 x 轴日期字形已方正，与 `usage-chart-1440-meet.png` 的字形一致，但**没有** meet 方案左右各 223 px 的留白 —— 这正是 A′ 相对 D 的收益。
- **新护栏不是空断言**：用 `git show HEAD:` 取出修复前的源码跑同一判定，命中 `src/components/console/UsageChart.tsx` 一个；在工作区跑同样的判定零命中 —— 这条断言在修复前是红灯、修复后是绿灯。

### 四、命令与结果

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 退出码 0，无输出 |
| `npm test`（根 config，只跑 `tests/unit/**`） | 372 passed / 1 skipped（373 文件），7022 passed / 5 skipped（7027 用例） |
| `npx vitest run --config tests/ui/vitest.config.ts` | 172 passed / 172 文件，3208 passed / 2 skipped —— 含 `render` / `pages`（新增 2 条）/ `i18n-coverage` / `readme-contract` |
| `verify-axis-text-fix.py --out …/measurements-after-fix.json` | 四视口 `1.000 / 1.000`，圆点 5 × 5，`preserveAspectRatio` 为 `null` |
| `probe-hidden-container.py` | A2 / A4 PASS |
| `probe-chart-states.py`（页签 × 时间范围全状态） | 7 个状态全部 `scaleX = scaleY = 1`、`ctm = 1 / 1`，PASS |
| `seed-db.mjs` + `next dev -p 3131`（`NODE_ENV=development` + 隔离 `DATABASE_PATH`） | 复现环境正常：`GET /api/auth/session` 200、`/console` 200、`/api/admin/stats?range=7d` 200；真实库 `data/aragon.db` 未被写入 |

复现步骤在修复后不再触发该 bug：命令行量测、四视口截图、页签/范围切换、隐藏再显示四条路径都验证过。

### 五、未动的既有问题（不属本次修复）

- 控制台在切换范围 / 页签时会打印 `Encountered two children with the same key` 警告。同一探针在修复前（把 `UsageChart.tsx` 临时 `git stash` 后）与修复后各捕获 **50 条**，数量与种类完全相同 —— 是既有问题，与本次修复无关；按「不混入无关清理」的约束没有碰它，留给后续节点。
- `tests/ui/i18n-coverage.test.ts:416-419` 里 `UsageChart.tsx` 那 3 条英文文案债仍然是债（没有顺手翻译，否则 stale 断言会变红）；新 hook 里既无汉字，也没有 copy 位置的英文字面量。
- 量测仍是手动 Playwright 脚本，没有进 CI；`scaleX ≈ 1.000` 用 ±0.01 容差判定。真正的硬证据是 `viewBox` 与盒子同尺寸 ⇒ `getScreenCTM()` 恒等，这一条与字体和系统无关。

---

## 评审复核（Review 节点）

**评审对象**：工作区 diff —— `src/components/console/UsageChart.tsx`（改）、新增 `src/components/console/use-element-size.ts`、`tests/ui/chart.test.ts`（+1 条）、`tests/ui/pages.test.ts`（+2 条）、`.claude-index/config.md`（行数登记），与本文第 3/5/6 节、文末《评审结论》和「实施记录」逐条对照。

### 一、是否修到根因

是。根因是「坐标系比例 ≠ 盒子比例」（E4），改动让 `viewBox` 恒等于实测盒子（`use-element-size.ts` 的测量值 → `layout` → `buildSeriesGeometry`），因此 `<text>`、`r="2.5"` 的圆点以及将来任何新增图元都自动 1:1，而不是像 B/C/D 那样在比例不等的前提下做补偿。`git diff -- src/components/console/chart.ts` 为空，几何算法一行未动，与《评审结论》里「chart.ts 一行都不用改」一致。

### 二、A1–A5 是否真的落地

抽查与实施记录第二节相符：A1 量 `<svg>` 自身 + 不变量写进 hook docstring 与组件注释（偏离评审字面建议的原因见 D1）；A2 `toUsableSize` 丢弃非正 / 非有限值 + 组件侧 `MIN_CHART_*` 钳制；A3 两个 number 原语分别 setState；A4 仍用 `useEffect`（`OverviewPanel.tsx:170` / `MeUsagePanel.tsx:133` 都在骨架屏之后挂载）；A5 `preserveAspectRatio` 是删除而非保留。

### 三、回归面复核

- `UsageChart` 的 props 未变，两个调用点（admin 概览 / 成员我的用量）无需改动；`me` 分支的成员页同样受益。
- SSR 与首次客户端渲染仍走 `DEFAULT_CHART_LAYOUT`，`tests/ui/render.test.tsx` 的 `viewBox="0 0 720 240"`、3 个 `<circle>`、无 `NaN` 等断言继续成立 ⇒ 无 hydration mismatch。
- 隐藏 / 零尺寸容器、页签与范围切换的自反馈环风险由「两维都由 CSS 决定」这条不变量挡住（`h-56` 固定、`w-full` 跟随卡片）。
- i18n 三条暗礁未触发：新 hook 无汉字、无 copy 位置的英文字面量；`UsageChart.tsx` 的 3 条英文文案债原样保留（没有顺手翻译，`i18n-coverage.test.ts` 的 allowlist 不会 stale）。

### 四、本轮修正（评审直接改的两处）

1. **`tests/ui/pages.test.ts` 的第二条护栏过脆**：原来断言字面量 `'h-56 w-full'` —— 类名重排、或把高度合法地改成 `h-64`，这条都会无意义变红，接着就会被下一个人删掉（护栏变装饰）。改为从 `<svg>` 标签里取 `className`，断言真正的不变量：含 `w-full`、含固定的 `h-<数字>`、且不含 `h-auto` / `h-full` / `h-screen`（只有这三种才会把 `viewBox` 反喂给测量）。
2. **`.claude-index/index.md` 漏登记新模块**：补 `use-element-size.ts` 一行、更新 `UsageChart.tsx` 一行；同时把该节标题里陈旧的「40 个顶层文件」改成真实的 **44**，并显式说明其中 3 个（`NavCountBadge.tsx` / `ProductIntro.tsx` / `console-navigation-context.ts`）是**本次之前就存在**的登记缺口、本次不补 —— 避免把既有债混进这次 bug 修复的提交。

### 五、一处结论性更正（不影响方案）

§5 方案 A 的风险段写「宽高比变化时 `labelIndexes`（`pickLabelIndexes`，`chart.ts:120`）会自然重算」。实际 `buildSeriesGeometry` 里是 `pickLabelIndexes(points.length)`，**只看桶数量、与 `layout.width` 无关**：修复后标签数量不变（仍 ≤ 6），变的是每个标签的 x 坐标。「手机宽度不重叠」的结论不受影响 —— 它是按真实字宽算的（390 视口：6 × 25.6 px 标签、间距 52.8 px），不依赖这条判断。本更正只纠正措辞，不改变推荐结论。

### 六、本轮复跑（评审节点，同一工作区）

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 退出码 0，无输出 |
| `npm test`（根 config，只跑 `tests/unit/**`） | 372 passed / 1 skipped（373 文件），7022 passed / 5 skipped（7027 用例） |
| `npx vitest run --config tests/ui/vitest.config.ts` | 172 passed（172 文件），3208 passed / 2 skipped（3210 用例）—— 含 `pages` / `chart` / `render` / `i18n-coverage` / `readme-contract`（`config.md` 的 `tests/ui/pages.test.ts` 行数已随护栏改写同步为 1600） |
| `git diff --stat` 复核 | 修复相关文件只有 5 个：`UsageChart.tsx`、新增 `use-element-size.ts`、`chart.test.ts`、`pages.test.ts`、`config.md`（外加本次补登记的 `index.md` 与本诊断目录） |

**本轮没做的**：没有起 dev server 重跑 Playwright 量测 —— 四视口 `1.000 / 1.000` 与 5 × 5 圆点仍以「实施记录」第三节的浏览器实测为准；评审补的是逐行静态复核 + 三套测试复跑。若后续有人把 `h-56` 改成自适应高度，A1 的自反馈环会立刻复活：此时必须同时改测量目标（回到「量外层 `<figure>`」就要连 D1 的 8% 纵向压扁一起解决），这条已写进 hook 的 docstring。

