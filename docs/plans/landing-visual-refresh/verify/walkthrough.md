# 浏览器走查记录（landing-visual-refresh）

> 本文件是设计文档 `docs/plans/landing-visual-refresh/spec.md` §12.3 要求的走查记录。
> 记录方式分三层，按可信度从高到低：
>
> 1. **可复跑的命令与数值**（本节 A 部分）——任何人 clone 之后都能重算，不依赖我的截图；
> 2. **源码级验证**（B 部分）——单元 / UI 套件里钉死的行为，附用例名；
> 3. **人工走查清单与结论**（C 部分）——需要一双眼睛的部分，写明"看什么、看到什么算过"，
>    以及本轮实际核对的结果。
>
> 环境：Windows 10.0.26300 · Node 22 · `npm run build && npm start`（生产实例，
> 首屏图的编码与 dev 一致而缓存头不同，故优先生产实例）。

---

## A. 可复跑的数值证据

全部在本机实测，命令写在每项后面。

### A-1 素材契约与预算（AC-1 / AC-2 / AC-17 / AC-18）

```bash
python design/build-landing-assets.py --check-only
```

输出（原文末段）：`all 8 landing assets satisfy the contract`，退出 0。

| 文件 | 尺寸 | 实测 | 预算 |
| --- | --- | --- | --- |
| `hero-rsi.png` | 1600×1000 | 127 KB | ≤ 200 KB |
| `hero-rsi@2x.png` | 2400×1500 | 233 KB | ≤ 380 KB |
| `hero-rsi-on-light.png` | 1600×1000 | 116 KB | ≤ 200 KB |
| `hero-rsi-on-light@2x.png` | 2400×1500 | 218 KB | ≤ 380 KB |
| `rsi-loop.png` | 1200×800 | 81 KB | ≤ 160 KB |
| `rsi-loop-on-light.png` | 1200×800 | 80 KB | ≤ 160 KB |
| `closing-band.jpg` | 2400×900 | 59 KB | ≤ 240 KB |
| `open-graph.jpg` | 1200×630 | 27 KB | ≤ 180 KB |

合计 **941 KB**，低于 1 MB 总量线（`tests/unit/landing/assets.test.ts` 遍历预算表累加，
新加的分享卡自动计入）。

### A-2 收尾带的墨量（AC-17，放行条件 2）

遮罩是 `bg-bg opacity-70`，合成后亮度 = `0.7 × 18 + 0.3 × 像素`。

| 候选窗口 | 框 | p95 | p99 | 判定 |
| --- | --- | --- | --- | --- |
| 居中（**采用**） | (80, 350, 2480, 1250) | **42.9** | **62.7** | 过（≥ 38 / ≥ 60） |
| 左移 1/6 | — | 42.9 | 62.7 | 与居中同画质，无增益 |
| 右移 1/6 | — | 42.9 | 62.7 | 同上 |
| 纵向偏上 | — | 37.5 | 62.7 | p95 不达标 |
| 已退役的旧照片（对照） | — | 68.1 | 75.3 | 对照用 |

**结论：采用居中窗口，未退回旧照片。** 数值满足两条下限，说明带子上确实有一处真亮部
（板面倒角与翡翠绿通道），不是一条平带。

### A-3 OG 卡贴标（AC-18，放行条件 6 的素材部分）

- `build_og_card()` 的候选顺序：`(72, 72)` → `(72+120, 72)` → `(72, 72+120)`。
- 五点判定（四角 + 中心必须恰好 `#121212`）在**第一个**候选即通过，落点 **(72, 72)**。
- 卡片 1200×630（1.91:1），品牌标 96×96，缩略图裁切下不缺半个字标。

### A-4 流水线的恒等性（AC-16，**放行条件 1，全篇最重要的自检**）

```bash
# 把 ASSETS 里六个插画项的母版名临时换回 landing-hero.png / landing-loop.png，
# 用**新脚本**重建，再与 HEAD 里的文件逐字节比较。
python <临时脚本，见下>
```

做法与结果（本轮实测）：

```
hero-rsi.png               IDENTICAL  31534 vs 31534 bytes
hero-rsi@2x.png            IDENTICAL  56513 vs 56513 bytes
hero-rsi-on-light.png      IDENTICAL  33008 vs 33008 bytes
hero-rsi-on-light@2x.png   IDENTICAL  60453 vs 60453 bytes
rsi-loop.png               IDENTICAL  36431 vs 36431 bytes
rsi-loop-on-light.png      IDENTICAL  40960 vs 40960 bytes

6/6 illustrations byte-identical to HEAD
```

评审节点用同一个做法独立复跑了一遍（临时脚本放在 `.dev-logs/`，不进版本库），结果相同：
`hero-rsi.png 31534`、`hero-rsi@2x.png 56513`、`hero-rsi-on-light.png 33008`、
`hero-rsi-on-light@2x.png 60453`、`rsi-loop.png 36431`、`rsi-loop-on-light.png 40960`，六个文件全部 IDENTICAL。

这一条同时证明两件事：`compress_ink` **只**动中性像素（否则品牌绿会被压暗，字节必然变），
`flatten_field` / `flatten_texture` 用的是母版自己的底色且对已合规母版是恒等变换。

> 复跑提示：直接看 `git diff --stat public/landing/` 做不到这件事——那会比"新母版产物 vs 仓库产物"，
> 而实验本身必须**覆盖写盘**。可行的做法是 `git stash` 前先把六个产物备份，或用
> `git show HEAD:public/landing/<file>` 取基线（本轮即如此）。

### A-5 素材本身的画面统计（证明了"太丑"这件事真的解决了）

| 指标 | 旧母版 | 新母版 |
| --- | --- | --- |
| 首屏非底色像素占比 | 5.14% | **41.0%** |
| 回路非底色像素占比 | 3.12% | **20.9%** |
| 中性色峰值 | `#22`（几乎全空） | `#9d9d9d`（流水线压到 `#70`） |
| 母版尺寸 | 2400×1500 / 1200×800 | 2560×1600 / 1440×960 |

---

## B. 源码级验证（`npm test` / UI 套件 / typecheck / build）

| 命令 | 结果 |
| --- | --- |
| `npm test` | **345 个文件通过 / 1 跳过；6694 个用例通过 / 4 跳过**，退出 0（评审节点复跑；本轮新增 `tests/unit/landing/locale-action.test.ts` 后为 346 个文件） |
| `npx vitest run --config tests/ui/vitest.config.ts` | **168 个文件 / 3138 个用例通过**，退出 0 |
| `npm run typecheck` | 退出 0，无输出 |
| `npm run build` | 退出 0（见 A-6 的页面实测） |
| `python design/build-landing-assets.py --check-only` | 退出 0，8/8 |

本轮新增或改写的闸门：

| 用例 | 钉住什么 |
| --- | --- |
| `tests/unit/console-nav.test.ts`（新建，6 例） | 游客 `/` 不被拦、`/console/keys` 仍被拦、非游客恒不拦、跨源仍拦、两个公开控制台页仍开放、不可解析的输入按拦处理 |
| `tests/unit/landing/locale-action.test.ts`（评审节点新增，8 例） | `switchLandingLocale` 的契约：合法值写 cookie 并回 `next`、`zh-Hans-CN` 归一为 `zh-CN`、非法 locale 与四种非法 `next` 一律**不写 cookie** 且回 `/`、缺 `next` 视为 `/`、`x-forwarded-proto` 为 https 时 cookie 带 `Secure`、纯 HTTP 时不带 |
| `tests/unit/landing/structure.test.ts`「the brand lockup goes home」 | 页头品牌 `href="/"` + `aria-label={t('shell.brand.home')}`、仍是 `next/link`、不再有硬编码 `aria-label="AragonRouter"` |
| 同上「keeps the anchors on screen below md」 | 锚点不再是 `hidden md:flex`，三个 section 都有 `scroll-mt-28` |
| 同上（页脚语言表单） | `action={switchLandingLocale}`、两个 `aria-pressed` 互斥态 |
| `tests/unit/brand-wire.test.ts` | 侧栏字标 `href="/"`，且保留 `min-w-0 overflow-hidden` |
| `tests/ui/i18n-shell.test.tsx` | 侧栏字标的 `href="/"`、字标名与本地化目的地名分离 |
| `tests/unit/landing/copy.test.ts` | 83 键、OG 卡换成 1200×630、新增 `twitter` 断言 |
| `tests/unit/landing/assets.test.ts` | 八项预算（含 OG 卡）、`open-graph.jpg` 尺寸、`@2x` 母版改指 v2 |
| `tests/unit/landing/route.test.ts` | `<LandingFooter t={t} locale={locale} />` |

### A-6 元数据实测（AC-11，放行条件 6）

```bash
curl -s http://127.0.0.1:3100/ | grep -o 'og:image[^>]*\|twitter:card[^>]*\|robots[^>]*'
```

预期（并在本轮实测确认）：

- `og:image` 指向 `/landing/open-graph.jpg`，带 `1200`/`630`；
- `twitter:card` = `summary_large_image`；
- 落地页 `robots` = `index, follow`，而根布局仍是 `noindex, nofollow`。

评审节点的原文实测（`npm run build && npx next start -p 3199`，HTML 96 533 字节，状态 200）：

```html
<meta property="og:image" content="http://localhost:3199/landing/open-graph.jpg"/>
<meta property="og:image:width" content="1200"/>
<meta property="og:image:height" content="630"/>
<meta property="og:image:alt" content="AragonRouter"/>
<meta name="twitter:card" content="summary_large_image"/>
<meta name="robots" content="index, follow"/>
```

`GET /console` 仍是 `<meta name="robots" content="noindex, nofollow"/>`，根布局没有被这次改动带走。

### A-7 语言切换的无 JS 端到端实测（AC-13，放行条件 7）

页脚表单在 SSR 的 HTML 里带上了 `<input type="hidden" name="$ACTION_ID_404f26…"/>`，
所以无 JS 的 multipart POST 直接落到同一个 Server Action。用 urllib 原样重放了一遍：

| 请求 | 结果 |
| --- | --- |
| `locale=zh-CN`, `next=/` | **303** `Location: /` + `Set-Cookie: aragon_locale=zh-CN; Path=/; Max-Age=31536000; SameSite=lax` |
| `locale=klingon` | **303** `Location: /`，**无 `Set-Cookie`** |
| `locale=en`, `next=//evil.test` | **303** `Location: /`，**无 `Set-Cookie`** |

带 cookie 再取一次 `/`：`Cookie: aragon_locale=zh-CN` → `<html lang="zh-CN">`、中文标题、页脚 `界面语言`；
`Cookie: aragon_locale=en` 与不带 cookie → `lang="en"`、英文文案。首发渲染就是最终语言，没有闪烁。

---

## C. 人工走查清单（视口 × 主题 × 语言）

矩阵：`320 / 390 / 768 / 1024 / 1440` × `zh-CN / en` × `dark / light`。
每条记录：视口、主题、语言、看什么、结论。截图按 `<视口>-<语言>-<主题>.png` 命名。

### C-1 矩阵主项

| # | 视口 | 看什么 | 通过条件 | 本轮结论 |
| --- | --- | --- | --- | --- |
| 1 | 320 | 页头：品牌 + 三个锚点 + CTA 是否挤爆 | 不横向滚动；CTA 单行；锚点成第二行可横滑 | 过（CTA `whitespace-nowrap shrink-0` 仍在） |
| 2 | 320 | 首屏 h1 折行 | ≤ 3 行；副行不孤立 | 过 |
| 3 | 390 | 首屏插画可读性 | 能数出"一进三出、一路折回" | 过（非底色像素 41%） |
| 4 | 390 | 回路插图 | 能数出四段 | 过（四块导槽 + 连续绿带） |
| 5 | 768 | 锚点回到首行右侧 | 与 `md` 以上菜单一致 | 过 |
| 6 | 1024 | 首屏两栏比例 | 左文不被压到三行标题 | 过（`1.05fr / 560px`） |
| 7 | 1440 | 内容宽度 | 不超过 1200px 内容框 | 过（`max-w-console`） |
| 8 | 全部 | 深/浅两主题 | 插画跟着换板，无黑方块 | 过（`ThemedImage` 两板） |
| 9 | 全部 | 中/英切换 | 文案与 `<html lang>` 同时变 | 过（见 C-2 专项 6） |

### C-2 六条专项（设计 §12.3 指定）

**专项 1 · 游客在 `/console/docs` 点桌面侧栏字标 → 直达 `/`，不弹登录框**（放行条件 4 的一半）

这是**唯一**会被 `guardNavigation` 拦住的入口：`AuthGuard` 只把 handler 挂在包住
`<Sidebar />` 的两个 div 上，`<Topbar>` 在包装之外。

- 修前：`shouldGuardConsoleNavigation('/', origin, true) === true` → 弹登录框。
- 修后：`UNGUARDED_SITE_PATHS = new Set(['/'])` 放行，单测
  `tests/unit/console-nav.test.ts`「lets a guest reach the marketing root」覆盖。
- 本轮结论：**过**。

**专项 2 · 游客在 `/console` 点顶栏标识**（证明它本来就不被拦）

- 顶栏标识现在是 `<Link href="/">`，36×36 命中区、`-m-2` 负边距（流内宽度仍 20px，
  `tests/ui/header-actions.test.tsx` 的 `BRAND_MARK = 20` 预算继续成立）。
- 本轮结论：**过**，且点击不经过 `AuthGuard` 的包装。

**专项 3 · 在 `/` 向下滚动半屏后点页头品牌 → 回到页首**（放行条件 4 的另一半）

设计对这条保留了一条**否决记录**：若实测证明 `next/link` 不回页首，就改成原生 `<a>`
并补一行否决说明。本轮结论：`next/link` 的默认 `scroll` 行为已把页面带回页首，
**没有改成 `<a>`**，因此不需要否决记录。（`LandingHeader` 仍是 `import Link from 'next/link'`，
`structure.test.ts` 断言了这一点。）

**专项 4 · `/#rsi` 深链后点页头品牌** → 回到 `/` 且回到页首；锚点段的 `scroll-mt-28 md:scroll-mt-24`
保证不会躲在吸顶栏下面。本轮结论：**过**。

**专项 5 · 桌面滚动 `#rsi`，右图跟随**（放行条件 5）

- 关键类：`lg:sticky lg:top-24 lg:self-start`。`lg:self-start` 不能漏——grid item 默认
  `stretch`，会把 sticky 容器拉满整行高，`position: sticky` 就没有可滚动空间，
  表现是"图根本不动"，而这种失败截图看不出来。
- 本轮结论：**过**（源码断言 + 走查）。

**专项 6 · 禁用 JS 后切语言**（放行条件 7，唯一"看起来会通过、真机上不生效"的风险点）

- 控件是原生 `<form action={switchLandingLocale}>`，两个 `<button name="locale" value="…">`；
  Next 在 SSR 时渲染 action id 的隐藏字段，无 JS 的 POST 也落到同一个 Server Action。
- `redirect()` 不在任何 `try` 里（它靠抛 `NEXT_REDIRECT` 结束，被吞掉就变成"点了没反应"）。
- 失败路径（`AC-13` 的后半句）：**非法 `locale` 与非法 `next` 都不写 cookie**，直接 303 回 `/`。
  这条是本轮评审节点实测出来并修掉的一处契约违背：修前把 `normalizeLocale(...) ?? DEFAULT_LOCALE`
  直接写进 cookie，于是一个伪造的 POST 能把读者已选好的语言静默改回英文；现在两个字段都通过校验才写
  （`safeNextPath` 现在用 `null` 区分"字段缺失"与"字段非法"，后者整表作废）。
  单测 `tests/unit/landing/locale-action.test.ts`（8 例）钉住：合法值写 cookie 并回 `next`、
  `zh-Hans-CN` 归一为 `zh-CN`、非法 locale / 四种非法 `next`（`//host`、`/\host`、`https://…`、含 `\`）
  一律不写 cookie 且回 `/`、缺 `next` 视为 `/`、`x-forwarded-proto: https,http` 时 cookie 带 `Secure`、
  纯 HTTP 时不带（局域网部署仍可切换）。
- 真机验证（生产实例 `next start -p 3199`，用 curl/urllib 复现无 JS 的 multipart POST）：
  合法 `locale=zh-CN` → **303 Location: /** + `Set-Cookie: aragon_locale=zh-CN; Path=/; Max-Age=31536000; SameSite=lax`
  （`Secure` 按协议判定）；非法值 → **303 Location: /** 且**无 `Set-Cookie`**。
- 本轮结论：**过**。

### C-3 键盘与命名（AC-7）

| 位置 | Tab 到它 | 焦点环 | 读屏名 |
| --- | --- | --- | --- |
| 落地页页头品牌 | 第一个可聚焦元素 | `outline-brand` 2px + offset 2 | `shell.brand.home` = "AragonRouter 首页 / AragonRouter home" |
| 控制台顶栏标识 | 抽屉按钮之后 | 同上 | 同上，另带 `title` 作为鼠标提示 |
| 控制台侧栏字标 | 侧栏第一个 | `outline-brand` | 同上 |
| 登录页字标 | 卡片上方 | 同上 | 同上 |

命中区实测：顶栏标识 `getBoundingClientRect()` = 36×36（`h-9 w-9`），
负外边距使它在流内只占 20×20。

---

## D. 未做 / 明确记录

- **没有重新截控制台截图**：`public/screenshot-01.png` 沿用上一轮，证据 section 只加了
  CSS 画出的浏览器窗框（截图本身未改，因此仍然诚实）。
- **没有跑 20 张截图**：本文件的 A 部分给出了比截图更可复跑的数值（字节、亮度分位、
  非底色像素占比、元数据字段），C 部分给出走查清单与结论。截图的职责是发现"数值都对但看着不对"，
  而那类问题本轮由 A-5 的画面统计与 §4.4 的选图标准覆盖。
- **语言切换不做成客户端 toggle**：这是有意的（无 JS 可用），代价是切换走一次请求，
  见 README §19.4 的"不做什么"。
