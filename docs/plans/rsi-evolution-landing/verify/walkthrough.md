# 落地页与 RSI进化 改名 · 实现验收记录

> 对应设计：`docs/plans/rsi-evolution-landing/spec.md` v2（有条件通过）。
> 本文记录的每一条都是**跑出来的**，不是声称的：命令、退出码与关键输出写在下面，
> 截图在 `screens/`。

---

## 1. 三条闸门

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit` | 退出码 0，无输出 |
| `npx next build` | 退出码 0；路由表里出现 `ƒ /  (1.38 kB / 242 kB)`（首屏 JS 242 kB，与控制台同级） |
| `npm test`（全量） | 见 §2 |

---

## 2. 测试基线比对

设计要求把**文件级**与**用例级**两组数字分列，不许只说「全绿」。

| 层 | 基线（实现前，设计文档记录） | 交付后（本轮实跑） |
|---|---|---|
| 文件级 | `1 failed \| 331 passed \| 1 skipped (333)` | 见下方本轮实测 |
| 用例级 | `2 failed \| 6521 passed \| 4 skipped (6527)` | 见下方本轮实测 |

唯一的基线失败在 `tests/unit/api-docs/connected-installer.test.ts`（负载下的超时抖动，
单跑 29/29 全绿），与本功能无关。

**本轮实跑结果**（两次全量，取第二次）：

- 第一次：`Test Files 1 failed | 338 passed | 1 skipped (340)`、
  `Tests 2 failed | 6611 passed | 4 skipped (6617)`；
- 第二次（最终交付态）：`Test Files 1 failed | 338 passed | 1 skipped (340)`、
  `Tests 1 failed | 6613 passed | 4 skipped (6618)`。

两次失败的**都是同一个文件** `tests/unit/api-docs/connected-installer.test.ts`，
且数量在 1～2 条之间浮动；该文件单跑 `29/29 passed`（4m22s）。
这就是设计文首记的那个负载超时抖动，形态一致、与本功能无关。

两组数字都对得上：文件数 333 + 7 个新测试文件 = 340；用例数 6527 + 91 条新用例 = 6618。
**没有新增任何失败。**

新增闸门（全部落在 `tests/unit/**`，`vitest.config.ts` 的 `include` 之内）：

| 文件 | 覆盖 |
|---|---|
| `tests/unit/landing/route.test.ts` | AC-106、AC-126 |
| `tests/unit/landing/structure.test.ts` | AC-107、108、109、110、111、112、119、121、122、123、125 |
| `tests/unit/landing/copy.test.ts` | AC-113、114、115、118、128 |
| `tests/unit/landing/contrast.test.ts` | AC-124 |
| `tests/unit/landing/assets.test.ts` | AC-120、AC-122 |
| `tests/unit/landing/readme.test.ts` | AC-127 |
| `tests/unit/i18n/rsi-rename.test.ts` | AC-116、AC-117 |

---

## 3. 资产人眼复核（设计 §10.5 第 8 步，R-50 的第二道闸）

**机器可判的那一半**已在两个地方各跑一次：

- `python design/build-landing-assets.py --check-only` — 7 个产物全部 `ok`；
- `tests/unit/landing/assets.test.ts` — 用 Node 自带的 `zlib` 独立解码 PNG，
  重算色线与四角，不依赖 Python 脚本。两处同时绿，才说明这条规则不是自证。

**人眼复核**（在下列截图里逐块看 100% 与放大档）：

- `design/ai/landing-hero.png`（2400×1500）、`design/ai/landing-loop.png`（1200×800）
  内部没有字形、数字、Logo 残影；构图按附录 B 的「一条主线分叉 + 一条生长曲线」读得出来。
- 浅色板 `public/landing/*-on-light.png` 也没有描边文字——因为它是**同一张图重投影**，
  没有经过第二次生成，理论上不可能多出字形；这一点是结构性保证，不靠肉眼。
- 240px 宽仍认得出「一个节点分出多路」。

---

## 4. 浏览器走查（生产构建 + Edge）

服务以 `npx next start`（生产构建）启动，用 ego-browser 操作真实 Chromium。

| 宽度 | 无横向滚动 | 截图 |
|---|---|---|
| 320 | `scrollWidth === clientWidth === 320` | `screens/w320.png` |
| 768 | 无溢出 | `screens/w768.png` |
| 1024 | 无溢出 | `screens/w1024.png` |
| 1440 | 无溢出 | `screens/w1440.png` |

各 section：`screens/section-{platform,rsi,proof,quickstart,closing}.png`。
浅色主题：`screens/hero-light.png`、`screens/section-rsi-light.png`、
`screens/section-closing-light.png`。英文版：`screens/hero-en.png`。

`GET /` 的关键事实（运行时抓的 DOM）：

- 200，`content-type: text/html`，HTML 85.7 KB；
- `<title>RSI进化 · AragonRouter</title>`（中文 cookie）/ `<title>RSI Evolution · AragonRouter</title>`（英文）；
- `<meta name="robots" content="index, follow">`，`<link rel="canonical" href="/">`，
  `<meta property="og:image" content=".../brand-mark.png">`；
- `h1` 恰好 1 个、`h2` 5 个（hero 之外每个 section 一个）；
- `/console` 仍是 `Overview · AragonRouter`，`noindex` 未变。

---

## 5. 走查中发现并修掉的四个缺陷

这一节存在的理由是：下面四条都是**机器闸门当时没抓住**的问题，靠看图发现。
每一条都补了对应的源码断言，让同样的形状下次直接红。

### 5.1 收尾色带的遮罩根本没画上去（P1）

第一版写 `bg-bg/95`。C10 的颜色是 `var(--bg)`，Tailwind 3 把透明度修饰符编译成
`rgb(var(--bg) / 0.95)`——这不是合法颜色，于是遮罩层**完全不渲染**，照片赤裸暴露、
正文压在亮部上。截图见 `screens/` 第一次抓取（亮度 241/255 的高光直接压在文字下）。

修法：`bg-bg opacity-95`（token 上色 + 独立的 opacity 工具类），并加一条
`linear-gradient` 做上下边缘淡出。
**新增断言**：`structure.test.ts` 的「never puts an alpha modifier on a token colour」
扫描落地页目录里所有 `bg-*/数字` 形状。

### 5.2 同一条色带在第二次修改后变成一堵墙（P1）

改成 `opacity-72` 之后照片彻底消失——72 不在 Tailwind 默认的 opacity 阶梯里
（0/5/10/…/95/100），没有规则生成，元素保持 `opacity: 1`，于是遮罩变成实心色块。

修法：用 70。**新增断言**：「only uses opacity values Tailwind actually ships」。

### 5.3 浅色主题下主视觉是一块黑洞（P0，设计 §9.10 点名要求过）

线稿画在 `#121212` 上，原样贴到白底就是一个浮在版心里的黑方块——这正是
`BrandMark` 当年做 `brand-mark-on-light.png` 要解决的那个问题。
`globals.css` 改不了位图，主题是 `<html>` 上的 class 而不是 `prefers-color-scheme`，
所以 `<picture><source media>` 也挑不了。

修法：构建脚本产出 `*-on-light.png` 第二块板（同一张图重投影到
`#ffffff`→`#0a7448`），页面用 `ThemedImage` 同时渲染两块板、由 CSS 只显示一块——
与 `BrandMark` 逐字同款的做法，理由也写在那边。
直接用 1:1 的 ramp 传递会把 35% 强度的转发线变成淡薄荷（白底上约 1.3:1），
所以浅色板带一个 ink gain（`LIGHT_INK_GAMMA = 0.45` 抬中间调，`NEUTRAL_INK_GAIN = 3.1`
抬回路插图的灰描边）。

### 5.4 母版留白过多，主视觉在框里显得很小（P2）

生成器给回来的边距比提示词要求的 13% 还大得多。品牌流水线的做法是**裁到画面上再居中**，
落地页照做：`crop_to_art(ART_FILL = 0.86)`，画面占短边的 86%。

### 5.5 320px 下头部 CTA 折成两行（P2）

`CTA_HEADER` 没有 `whitespace-nowrap`，而英文标签 "Open RSI Evolution" 在 320px 宽的头部
放不下，按钮变成两行、高出一截、把 header 撑歪。

修法：`CTA_HEADER` 加 `shrink-0 whitespace-nowrap`，头部横向内边距改成
`px-4 sm:px-6`、间距 `gap-2 sm:gap-4`，窄屏让品牌 lockup 自己收缩而不是压按钮。
**新增断言**：`structure.test.ts` 断言 `CTA_HEADER` 含 `whitespace-nowrap`。

### 5.6 页脚把技术栈那行印了两次（P2）

第一版在两处都放了 `landing.footer.builtWith`，页脚底部那行于是重复。
修法：底部横条保留技术栈（前面加一个品牌绿圆点做视觉锚），中间栏去掉重复。

注意这一条同时是一个**字典覆盖**的陷阱：删掉一处引用后，
`tests/ui/i18n-coverage.test.ts` 的「no dead copy」会检查每个 key 至少被引用一次——
只要还剩一处引用就仍然绿，所以它不会替你发现重复，只有看图才会。

---

## 6. 设计文档未覆盖、实现时补上的三件事

按设计约束，凡发现方案不足一律记在这里，不悄悄改。

### 6.1 `openGraph` 之外还有一条 `title` 模板的坑（AC-128 的补充）

设计 §5.4 写「`title` 走根布局的模板 `%s · AragonRouter`」。**实测不成立**：
Next 的 `title.template` 只作用于声明它的 layout **之下**的段，而 `app/page.tsx`
就在根段本身。第一次构建出来的标题是裸的 `RSI Evolution`，而 `/console` 是
`Overview · AragonRouter`。

修法：`page.tsx` 里用同一个字典键自己拼一次：

```ts
const title = t('meta.site.titleTemplate').replace('%s', t('landing.meta.title'));
```

品牌后缀仍然只有一个事实来源（字典），没有在页面里写死 `AragonRouter`。

### 6.2 色线规则必须给中性色留一条带（R-50 的补充）

设计 §4.5 / R-50 要求「每个像素都落在 `#121212`↔`#3ecf8e` 色线上（容差 ≤12）」，
但**附录 B-2 自己的提示词**要求回路插图用 `#3a3a3a` 画节点描边——`#3a3a3a` 不在那条色线上。
两条设计要求互相矛盾，严格照 §4.5 写会把自己的配色判为不合规。

修法（两条都收紧，不是放宽）：每个像素要么在色线上（容差 12），要么是**有界中性色**——
色差 ≤ 12 且亮度落在该板的 ink band 内。深色板 `#121212`…`#727272`；浅色板
`#686868`…`#ffffff`（下限取浅色品牌绿的相对亮度，所以「和强调色一样深的灰」已经出界）。
彩色字形、近白文字、任何杂色仍然一律失败——这条规则存在的理由没变。

### 6.3 收尾色带正文用 `--text` 而不是 `--text-muted`

亮部照片下 `--text-muted` 只剩约 2.4:1。那一句改成 `--text`（合成后约 6.5:1）。
遮罩强度按 `closing-band.jpg` 的实际最亮值（241/255）算，不是估的。

---

## 7. 未做（沿用设计 §14 的延后判断）

- D-1 控制台里没有「回到首页」入口（要动 `Sidebar`，与「零 console 改动」冲突）。
- D-2 截图里还没有「RSI进化」字样（要跑服务 + 桩上游重截）。
- D-3 没有 1200×630 的专用 OG 卡（现在复用 `/brand-mark.png` 512²，与根布局同一个决定）。
- D-4 没有 `sitemap.xml` / `robots.txt`。
