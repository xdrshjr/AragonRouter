# 落地页大改：基准对比 · RSI 进化前后 · 六边形战士 · 动效系统（landing-benchmark-rsi-redesign）

> 本文件是本次需求（"落地页大幅度优化：基准对比、deepseek-flash 进化前后、六边形战士、顶级动效、
> Anthropic 顶级产品的品质 + Supabase 的界面风格"）的**唯一设计文档**。
>
> **文档版本：v1** · 状态：**待评审**（v2 由评审节点在本文件上就地修订）· 日期：2026-11-30
>
> 交付物：`/`（`src/app/page.tsx` + `src/components/landing/**`）。本文档只做设计，不含实现代码；
> 文中出现的代码块是**契约**（类型、数据、类名、断言），实现节点照抄即可，不需要再做决定。
>
> 与历史文档的关系：上一轮落地页改造的记录是 `docs/plans/landing-visual-refresh/spec.md`，
> 其中"资产数值契约 / 浅色板重投影 / 浏览器走查格式"仍然有效并在本轮沿用；本轮**取代**它对
> "落地页只有一个客户端孤岛、只有一次淡入、没有性能声明"的三条旧约束，理由见 §5.6、§12。

---

## 0. 结论先行（给评审与实现节点的三十秒摘要）

| 问题 | 结论 |
| --- | --- |
| 页面从 8 个区块变成几个？ | **10 个**：header / hero / **benchmarks** / **hexagon** / rsi / platform / proof / quickstart / closing / footer（粗体为新增，顺序即页面顺序） |
| 基准数字从哪里来？ | **仓库里没有任何实测基准数据**（§2 证据 E-6）。所以数值集中在**一个数据文件**里，带出处记录；未实测时页面**必须**显示"示意数据"披露，标题里的"追平 / 接近 / 对标"由数据**算出来**而不是写死。本设计不编造任何"实测结果"。 |
| 动效怎么做？ | **零新依赖**：Tailwind 关键帧（CSS）+ 三个很小的客户端孤岛（滚动揭示、基准面板、六边形雷达）。首屏光点沿石墨板的翡翠通道流动，是纯 CSS，无 JS 也成立 |
| 新 AI 图有几张？ | **1 张母版**（"六边形战士"三联图：原始 → 加持 → 成型），走既有流水线投影出深 / 浅两块板。Hero 母版**不重画**，改为在现有图上叠加动效与 HUD |
| 测试怎么变？ | 7 个既有测试文件中 5 个要改断言（附录 B 逐条对照），新增 3 个测试文件；AC 编号从 AC-129 续到 AC-147 |
| 最大的风险？ | ① 基准数据没有实测来源（靠披露闸门兜底，需产品负责人补数）；② 生图质量（有确定性降级路径）；③ 动效把内容藏起来（无 JS / 减弱动效 / 打印三种情形都有不变量与测试） |

**需要产品负责人拍板的一件事（D-1，详见 §14）**：`deepseek-flash` 与各基准上的具体分数、以及"主流顶级模型"的名单。
在拿到实测数据之前，页面以"示意数据"状态发布，这不是缺陷而是设计的一部分。

---

## 1. 概览（Overview）

AragonRouter 的站点根路径 `/` 目前是一个克制、诚实的营销页：石墨与翡翠双色插图、8 个服务端渲染的区块、
一次淡入、一个复制按钮。它讲清了"这是什么、为什么可信、怎么接入"，但没有讲清这个产品**最想要人记住的一句话**：
一个只会生成 Token 的模型，经过路由站的 RSI 进化加持之后，能以明显更好的成绩去对标主流顶级模型。
本轮把这句话变成页面的主线——先用基准对比给出证据，再用"六边形战士"解释加持到底加了什么，
然后用既有的 RSI 回路说明它是怎么发生的，最后落到平台其余能力与接入方式。

视觉与交互上，本轮把落地页从"静态文章"升级为"有节奏的产品页"：Anthropic 顶级产品的那种克制与编辑感
（大留白、平衡的标题、诚实到脚注的措辞）叠加 Supabase 的界面语言（近黑底、`#3ecf8e` 唯一强调色、发丝线边框、
等宽字体承载数据、扁平卡片）。动效不是装饰：每一种动画都在解释一个产品机制——光点穿过接合点是"路由"，
条形生长是"进化增益"，多边形展开是"能力覆盖"，步骤依次浮现是"回路"。

工程上坚持仓库既有的纪律：零新增依赖、零新路由、零新表、零新环境变量；页面仍然零数据访问；
所有文案进双语字典；所有位图走"母版 → 双色投影 → 深浅两板"的离线流水线并被数值契约钉死；
每一种动效都有"无 JS 可读、减弱动效归零、打印可见"三条不变量，并由 `npm test` 一条命令守住。

---

## 2. 现状与证据（读代码得到，不是印象）

| # | 事实 | 证据 |
| --- | --- | --- |
| E-1 | 落地页 = `src/app/page.tsx` 组合 8 个服务端组件，目录内 `'use client'` 计数为 0 | `page.tsx:95-112`；`tests/unit/landing/structure.test.ts:47-69`（AC-107） |
| E-2 | 唯一的客户端组件是 `CopyButton`；唯一的动画是 hero 的一次 `animate-fade-in`（160ms），`globals.css` 不允许出现 `@keyframes` | `LandingQuickStart.tsx:66`；`structure.test.ts:274-296`（AC-121） |
| E-3 | `landing` 命名空间 **83 键**，预算 ≤ 88；每个键必须被引用、中文值必须含汉字 | `copy.test.ts:33-58`；`tests/ui/i18n-dictionary.test.ts:66-77` |
| E-4 | 位图 8 个、合计约 941 KB，逐个有尺寸与字节预算，6 张插画逐像素过"色线 / 有界中性色"契约 | `assets.test.ts:65-121, 162-310`；本轮实跑 `python design/build-landing-assets.py --check-only` → `all 8 landing assets satisfy the contract` |
| E-5 | `LandingProof.tsx` 的注释明说"本项目没有可信的基准，所以不做任何性能声明" | `LandingProof.tsx:9-10` |
| E-6 | **仓库里没有任何模型质量基准数据**：`git grep -i "benchmark\|swe-bench\|gpqa\|aime\|livecodebench\|terminal-bench"` 只命中热路径微基准、`topUsers` 之类的同形词；`deepseek` 只作为 README 里的示例路由名出现；`deepseek-flash` 一次都没出现 | 本轮 `git grep` 输出；本地 `data/aragon.db` 的 `model_routes` / `models` / `agent_model_policies` 三张表均为空（只读查询） |
| E-7 | 运行时依赖只有 5 个（next / react / react-dom / lucide-react / clsx / tailwind-merge），没有图表库、没有动效库；`package.json` 自述为 "Supabase-style API relay" | `package.json:14-31` |
| E-8 | UI 工件里已有可复用的 `Tabs`（漫游 tabindex 的 WAI-ARIA 标签页，受控）与 `CopyButton`；控制台的用量图是手写内联 SVG（"不允许图表库"） | `src/components/ui/Tabs.tsx`；`src/components/console/chart.ts:1-6` |
| E-9 | 单元套件跑在纯 Node、`jsx: preserve`；渲染型测试只能放在 `tests/ui/**`（那份配置开了 `jsx: 'automatic'`） | `vitest.config.ts:17-26`；`tests/ui/vitest.config.ts:29-45` |
| E-10 | Hero 插图里翡翠通道的中心线可以逐列量出来（本轮写了只读脚本并实测） | `docs/plans/landing-benchmark-rsi-redesign/tools/measure_channels.py`；坐标见附录 D |
| E-11 | 参考图 `public/candidates/65e96af337f5f872f4ca194dd9603afe_720.png`（1280×853）是一个三联构图：左边"基础 Agent"小机器人 → 中间"AI 中台（多种 AI 能力）"底座 → 右边披甲持剑盾的"AI 机器人战士"，文字全部烤在图里 | 本轮打开图片目视 |
| E-12 | 品牌纪律：代码里不许有汉字（`src/**`），文案位置不许出现两个英文单词以上的字面量；`title:` / `label:` / `description:` / `hint:` 这些属性名后跟多词字面量会被当成未翻译文案 | `tests/ui/i18n-coverage.test.ts:54-96`（`COPY_PROP` 正则） |
| E-13 | 本机可用：Pillow（流水线依赖）、Python Playwright、codex CLI（`C:\Users\jdqqj\AppData\Roaming\npm\codex.cmd`） | 本轮 `python -c "import importlib.util …"`、`where codex` |

E-6 决定了本设计最重要的一条：**基准区是一个"带出处闸门的数据展示"，不是一段写死的营销数字**。

---

## 3. 设计原则与设计语言

### 3.1 六条原则（评审时用来判"像不像顶级产品"）

1. **克制（Restraint）**：整页只有一个强调色（`--brand`）、一套字族（系统无衬线 + 等宽承载数据）、一种圆角（`rounded-card` 8px）、
   一种发丝线（`border-border`）。不新增颜色令牌，不新增字体，不引入渐变以外的新材质。
2. **数据即主角（Data as the hero）**：基准分数用等宽 + `tabular` 大号呈现；条形是扁平色块，没有立体、没有阴影。
3. **动效即解释（Motion explains）**：每一种动画对应一个产品机制，时长 ≤ 900ms，环境循环 ≥ 4.8s；
   没有任何"为了动而动"的视差、轮播、飘浮粒子。
4. **主题与语言对等**：深 / 浅两套主题、中 / 英两种语言，每一张验收截图都成对出现。
5. **无 JS 也完整（Content first）**：服务端渲染的 HTML 就是最终内容；JavaScript 只负责"让内容在合适的时候出现"和"让数字动起来"。
6. **诚实（Honest by construction）**：标题里的结论由数据计算得出；没有出处就必须有披露；示意图必须自称"示意"。

### 3.2 设计语言落地表（全部复用既有令牌，不新开一套）

| 角色 | 取值 | 来源 |
| --- | --- | --- |
| 页面底 / 卡面 / 嵌套面 | `bg-bg` / `bg-surface` / `bg-surface-2` | `globals.css` C10 令牌 |
| 强调色与其上的文字 | `bg-brand` + `text-on-brand`（深 9.41:1，浅 5.83:1） | `contrast.test.ts` 已钉 |
| 正文 / 次要文字 | `text-text` / `text-muted` | 同上 |
| 数据字体 | `.mono` + `.tabular` | `globals.css` |
| 小标签 | `.label-caps`（11px 大写、字距 0.08em；中文 0.04em） | 同上 |
| 圆角 / 阴影 | `rounded-card`（8px）、`rounded-md`（6px）、`shadow-pop` | `tailwind.config.ts` |
| 容器 | `max-w-console`（1200px）、`px-6 lg:px-8` | 同上 |
| 区块节奏 | `py-24 lg:py-32`、区块间 `border-t border-border` | 既有 8 个区块 |
| 图标 | `lucide-react@0.468` 中 `nav.ts` 已 import 的 20 个名字之一，`size={18}` + `strokeWidth={1.75}` | AC-119 |
| 动效缓动 | 既有 `ease-console`（控件）；新增 `ease-reveal = cubic-bezier(0.16, 1, 0.3, 1)`（揭示与生长） | §5.6 |
| 动效时长 | 控件 150ms（既有）/ 揭示 520ms / 生长 700ms / 计数 900ms / 循环 4800ms | §5.6 |

> 关于"Anthropic 的顶级产品 + Supabase 的界面风格"的解读：前者是**品质与克制度**（编辑式排版、平衡的标题、
> 诚实到脚注的措辞），后者是**视觉词汇**（近黑底、唯一绿色强调、等宽数据、扁平卡片）。
> `package.json` 本来就自述为 "Supabase-style"，C10 调色板（`#121212` / `#3ecf8e`）与之同源，所以本轮不需要换皮，
> 需要的是把节奏、层次与动效做到位。

---

## 4. 信息架构与页面结构

### 4.1 页面顺序（变更）

```
现在：header · hero · platform · rsi · proof · quickstart · closing · footer
本轮：header · hero · ★benchmarks · ★hexagon · rsi · platform · proof · quickstart · closing · footer
```

理由：访客先在 hero 知道"这是什么"，紧接着用 `#benchmarks` 给出**证据**，再用 `#hexagon` 解释**加持加了什么**，
然后用 `#rsi` 说明**怎么发生**以及四条隐私承诺，之后才是平台其余能力、可数的证据、接入方式与收尾。
这与需求把"基准对比 / 进化前后"排在第一位一致。`rsi` 与 `platform` 对调，是为了让"进化"这条主线连续。

### 4.2 锚点与页头

`ANCHORS`（`landing-content.ts`）按页面顺序改为 5 项：

```ts
export const ANCHORS: readonly LandingAnchor[] = [
  { id: 'benchmarks', labelKey: 'landing.nav.benchmarks' },
  { id: 'hexagon', labelKey: 'landing.nav.hexagon' },
  { id: 'rsi', labelKey: 'landing.nav.rsi' },
  { id: 'platform', labelKey: 'landing.nav.platform' },
  { id: 'quickstart', labelKey: 'landing.nav.quickstart' },
];
```

`LandingAnchor.id` 的联合类型扩成 `'benchmarks' | 'hexagon' | 'rsi' | 'platform' | 'quickstart'`。

页头从 3 个锚点变成 5 个，横向宽度不够在 `lg`（1024px）排成一行（估算：品牌 150 + 锚点 455 + 文档/安装/CTA 313
+ 间距与内边距 96 ≈ 1014px，只剩约 10px 余量，字宽估计误差足以让它折行）。因此**锚点行并入主行的断点从 `md` 推迟到 `xl`**：

- `LandingHeader.tsx`：`nav` 的类名由 `order-last flex w-full gap-6 overflow-x-auto pb-3 … md:order-none md:w-auto md:items-center md:pb-0`
  改为 `order-last flex w-full gap-6 overflow-x-auto pb-3 … xl:order-none xl:w-auto xl:items-center xl:pb-0`
  （前半段 `order-last flex w-full gap-6 overflow-x-auto` 一字不改，结构测试钉着它）。
- 五个带锚点的 section 的滚动补偿由 `scroll-mt-28 md:scroll-mt-24` 改为 `scroll-mt-28 xl:scroll-mt-24`。
- 代价：768–1279px 宽的窗口里页头是两行（约 84px 高）。这是有意的取舍——文档与安装两个**无需登录的公开入口**
  在任何宽度都保留在页头，不为了省一行而藏起来。

### 4.3 每个区块的一句话职责

| 区块 | id | 职责 | 本轮改动量 |
| --- | --- | --- | --- |
| header | — | 品牌、5 个锚点、文档 / 安装、CTA | 小（断点） |
| hero | — | 一句话说清产品 + 三个数据胶囊 + 会"流动"的主视觉 | 大 |
| benchmarks | `#benchmarks` | **新增**：横向对比表 + 进化前后图 + 出处与披露 | 新增 |
| hexagon | `#hexagon` | **新增**：三联插图 + 能力覆盖雷达图 + 六边能力卡片 | 新增 |
| rsi | `#rsi` | 四步回路 + 四条承诺（内容不变） | 小（揭示动效） |
| platform | `#platform` | 六张能力卡（内容不变） | 小（错落揭示） |
| proof | `#proof` | 四个可数的数字 + 控制台截图 | 小（改注释） |
| quickstart | `#quickstart` | 三步 + 一段 curl（内容不变） | 小（揭示动效） |
| closing / footer | — | 收尾 CTA、页脚、语言切换 | 无 |

---
## 5. 技术设计（Technical design）

### 5.1 总体架构：服务端页面 + 三个具名客户端孤岛

```
src/app/page.tsx                                   (server, async, 不变)
├─ LandingHeader                                   (server)
├─ <main id="main">
│  ├─ LandingHero                                  (server)
│  │    ├─ ThemedImage                             (server, 既有)
│  │    └─ LandingHeroFlow                         (server, 新增: SVG 叠层 + 纯 CSS 关键帧)
│  ├─ LandingBenchmarks                            (server, 新增)
│  │    ├─ buildBenchmarkSection(input, t)         (纯函数, landing-benchmark-view.ts)
│  │    └─ LandingBenchmarkPanel                   (★ client island)
│  │         └─ Tabs                               (既有 client 组件)
│  ├─ LandingHexagon                               (server, 新增)
│  │    ├─ ThemedImage                             (server, 新图 rsi-forge)
│  │    └─ LandingHexagonChart                     (★ client island)
│  ├─ LandingRsi / LandingPlatform / LandingProof / LandingQuickStart / LandingClosing
│  │    └─ LandingReveal                           (★ client island, children 由服务端渲染)
│  └─ (CopyButton                                  既有 client 组件, 不变)
└─ LandingFooter                                   (server)
```

四条架构规则：

1. **`page.tsx` 永远不是客户端组件**；`src/components/landing/` 里带 `'use client'` 的文件**恰好三个**：
   `LandingBenchmarkPanel.tsx`、`LandingHexagonChart.tsx`、`LandingReveal.tsx`（结构测试逐文件钉死）。
2. **翻译函数不跨边界**：服务端组件用 `t()` 把所有文案解析成字符串，再以**可序列化的普通对象**传给孤岛。
   孤岛里没有 `useI18n()`，因此也没有语言上下文依赖。
3. **服务端渲染的就是终态**：孤岛的初始 state 是"动画已结束"的状态（条形已到终长、多边形已展开、数字已是终值），
   所以禁用 JavaScript 的访客看到的是完整页面，爬虫抓到的也是完整内容。
4. **零数据访问不变**：落地页目录不 `fetch`、不 import `@/lib`、不探测会话；
   `/api/` 字面量仍然只有快速开始里那一个（`your-router.example/api/v1/messages`）。

为什么是三个孤岛而不是一个"动画总控"：三个孤岛的生命周期互不相干（揭示是一次性的观察器，面板是状态机，
雷达是一个补间），合成一个会让首屏多下载两段用不到的代码，也会让"哪段动画出了问题"变难定位。
代价是三个文件各有一处 `IntersectionObserver` 的间接引用——它们共用同一个 hook（§5.6），没有重复实现。

### 5.2 基准数据层与出处闸门（本设计最重要的一节）

#### 5.2.1 三个纯模块

| 模块 | 职责 | 依赖 |
| --- | --- | --- |
| `landing-benchmarks.ts` | **数据**：模型、基准套题、得分、出处记录；常量 `MIN_BENCHMARK_SUITES` | 无 |
| `landing-benchmark-math.ts` | **算术**：条长、增益、参照比、结论档位、发布状态、校验 | 无（只有类型） |
| `landing-benchmark-view.ts` | **视图模型**：把数据 + `t` 变成面板与区块要用的字符串 | `Translate` 类型（仅类型） |

三者都是 `.ts`、无 JSX、无 React，因此可以在纯 Node 的单元套件里直接 import 并断言。

#### 5.2.2 数据形状（`landing-benchmarks.ts`，逐字照抄）

```ts
/** How one model relates to the story the section tells. */
export type BenchmarkRole = 'base' | 'ours' | 'reference' | 'competitor';

/** `measured` only when a run record in the repository backs every number. */
export type BenchmarkProvenanceStatus = 'measured' | 'illustrative';

export interface BenchmarkModel {
  /** Stable id, also the React key and the ledger's first column. */
  id: string;
  /** Proper noun; never translated, so it lives here and not in the dictionary. */
  name: string;
  vendor: string;
  role: BenchmarkRole;
}

export interface BenchmarkScore {
  modelId: string;
  /** Points on the suite's own scale, `0..max`. */
  value: number;
  provenanceId: string;
}

export interface BenchmarkSuite {
  id: string;
  name: string;
  /** What the number counts, e.g. `resolved %`. */
  metric: string;
  max: number;
  scores: readonly BenchmarkScore[];
}

export interface BenchmarkProvenance {
  id: string;
  status: BenchmarkProvenanceStatus;
  /** ISO date of the run; null when illustrative. */
  runAt: string | null;
  /** Harness and settings, or `vendor-published` for numbers quoted from a model card. */
  harness: string | null;
  /** Runs per suite; null when the number was not produced by this project. */
  samples: number | null;
  /** Repository-relative path of the run ledger, e.g. `docs/benchmarks/rsi-2026-12.md`. */
  evidence: string | null;
}
```

> 命名注意：字段一律叫 `name` / `metric` / `harness` / `evidence`，**不叫** `title` / `label` / `description` / `hint`。
> `tests/ui/i18n-coverage.test.ts` 的 `COPY_PROP` 会把 `title: 'SWE-bench Verified'` 这种独占一行的属性判成未翻译文案。
> 模型名与基准名在两种语言里相同，按既有先例（`FACTS`、`QUICKSTART_SNIPPET`）放在数据文件而不是字典里。

#### 5.2.3 v1 的数据：**示意值，不是实测结果**

下面这组数值的**唯一用途是让版式成立**。它们全部指向同一条 `status: 'illustrative'` 的出处记录，
页面因此必须显示披露（§5.2.5）。它们不是对任何模型（包括第三方模型）的事实陈述。

```ts
/** SAMPLE VALUES - NOT MEASUREMENTS. Replace them and flip the provenance, see spec 5.2.6. */
export const BENCHMARK_PROVENANCES: readonly BenchmarkProvenance[] = [
  {
    id: 'illustrative',
    status: 'illustrative',
    runAt: null,
    harness: null,
    samples: null,
    evidence: null,
  },
];

export const BENCHMARK_MODELS: readonly BenchmarkModel[] = [
  { id: 'deepseek-flash', name: 'deepseek-flash', vendor: 'DeepSeek', role: 'base' },
  { id: 'deepseek-flash-rsi', name: 'deepseek-flash', vendor: 'AragonRouter', role: 'ours' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', vendor: 'Anthropic', role: 'reference' },
  // Owner-named: replace with the frontier models the site is compared against.
  { id: 'frontier-a', name: 'Frontier model A', vendor: '', role: 'competitor' },
  { id: 'frontier-b', name: 'Frontier model B', vendor: '', role: 'competitor' },
];

const sample = (modelId: string, value: number): BenchmarkScore => ({ modelId, value, provenanceId: 'illustrative' });
const row = (base: number, ours: number, reference: number, a: number, b: number): readonly BenchmarkScore[] => [
  sample('deepseek-flash', base),
  sample('deepseek-flash-rsi', ours),
  sample('claude-opus-5-5', reference),
  sample('frontier-a', a),
  sample('frontier-b', b),
];

export const BENCHMARK_SUITES: readonly BenchmarkSuite[] = [
  { id: 'swe-bench-verified', name: 'SWE-bench Verified', metric: 'resolved %', max: 100, scores: row(62.0, 77.5, 81.0, 78.5, 74.0) },
  { id: 'terminal-bench', name: 'Terminal-Bench', metric: 'accuracy %', max: 100, scores: row(48.5, 66.0, 69.5, 64.0, 58.5) },
  { id: 'tau2-bench', name: 'τ²-bench', metric: 'success %', max: 100, scores: row(59.0, 74.5, 78.0, 72.5, 69.0) },
  { id: 'gpqa-diamond', name: 'GPQA Diamond', metric: 'accuracy %', max: 100, scores: row(71.0, 84.5, 87.5, 86.0, 83.5) },
  { id: 'livecodebench', name: 'LiveCodeBench', metric: 'pass@1 %', max: 100, scores: row(76.5, 88.0, 90.5, 89.0, 85.0) },
];

/** Fewer suites than this and the page may not say "on N mainstream benchmarks". */
export const MIN_BENCHMARK_SUITES = 4;
```

这组示意值算出来的结论（评审可用 `tests/unit/landing/benchmarks.test.ts` 复核）：
`ours / reference` 逐项为 0.957 / 0.950 / 0.955 / 0.966 / 0.972，均值 **0.960** → **"接近"**档；
进化增益逐项 +15.5 / +17.5 / +15.5 / +13.5 / +11.5，均值 **+14.7 分**。
它与需求里"基本接近 Opus 5.5"的定性说法形状一致，但**它不是证据**——证据只能来自 §5.2.6 的实测流程。

#### 5.2.4 算术与结论档位（`landing-benchmark-math.ts`）

```ts
/** Mean `ours / reference` at or above this: the headline may say "matches". */
export const MATCH_RATIO = 0.98;
/** At or above this (and below MATCH_RATIO): "close to". Below it: "benchmarked against". */
export const NEAR_RATIO = 0.92;

export type BenchmarkVerdict = 'matches' | 'near' | 'behind';
export type BenchmarkPublishState = 'measured' | 'illustrative';

export interface BenchmarkInput {
  suites: readonly BenchmarkSuite[];
  models: readonly BenchmarkModel[];
  provenances: readonly BenchmarkProvenance[];
}

export function barScale(value: number, max: number): number;          // clamp(value / max, 0, 1)
export function scoreOf(suite: BenchmarkSuite, role: BenchmarkRole, models: readonly BenchmarkModel[]): number;  // throws when absent
export function gainOf(suite: BenchmarkSuite, models: readonly BenchmarkModel[]): number;                      // ours - base
export function meanGain(suites: readonly BenchmarkSuite[], models: readonly BenchmarkModel[]): number;          // arithmetic mean
export function referenceRatio(suite: BenchmarkSuite, models: readonly BenchmarkModel[]): number;                // ours / reference
export function verdictOf(suites: readonly BenchmarkSuite[], models: readonly BenchmarkModel[]): BenchmarkVerdict;
export function publishStateOf(input: BenchmarkInput): BenchmarkPublishState;
export function formatScore(value: number): string;                   // value.toFixed(1), never Intl
export function formatSigned(value: number): string;                  // '+3.5' / '-3.5' (ASCII hyphen)
export function validateBenchmarks(input: BenchmarkInput): string[];   // empty = valid
```

`verdictOf`：取每套题 `referenceRatio` 的算术平均 `r`；`r ≥ MATCH_RATIO` → `matches`，`r ≥ NEAR_RATIO` → `near`，
否则 `behind`。`publishStateOf`：**所有被引用的出处记录都是 `measured` 才是 `measured`**，否则 `illustrative`。

`validateBenchmarks` 返回问题清单（空数组即合法），只在测试里调用——数据是仓库内的源码，
按项目约定"外部输入在边界处一次性校验，进入内部后信任内部数据"，页面不做运行时校验、也不因数据笔误而抛错。规则：

1. 套题数 ≥ `MIN_BENCHMARK_SUITES`；
2. 每套题恰好一个 `base`、一个 `ours`、一个 `reference`，至少一个 `competitor`；
3. 所有得分在 `[0, max]` 内；`reference` 得分 > 0；
4. `modelId` / `suiteId` / `provenanceId` 全局唯一，且都能在对应表里找到；
5. `status: 'measured'` 的出处必须同时有 `runAt`、`harness`、`evidence`。

#### 5.2.5 出处闸门：页面不能悄悄变成谎言

`landing-benchmark-view.ts` 导出两个构建函数，**区块与 hero 只渲染它们返回的东西**：

```ts
export interface BenchmarkSection {
  /** `landing.benchmarks.title.matches | near | behind`, chosen by `verdictOf`. */
  titleKey: MessageKey;
  titleParams: MessageParams;                 // { model, reference }
  /** `landing.benchmarks.badge.measured | illustrative`, chosen by `publishStateOf`. */
  badgeKey: MessageKey;
  /** `landing.benchmarks.method.measured | illustrative`, chosen by the same state. */
  methodKey: MessageKey;
  methodParams: MessageParams;                // { date, harness, samples } or {}
  panel: BenchmarkPanelView;
}

export function buildBenchmarkSection(input: BenchmarkInput, t: Translate): BenchmarkSection;

export interface HeroChip { id: string; text: string }

/** Numbers only when measured; countable facts otherwise. Never both, never neither. */
export function selectHeroChips(
  input: BenchmarkInput,
  capabilityEdges: number,
  t: Translate,
): HeroChip[];
```

三条闸门规则：

| 规则 | 落实 |
| --- | --- |
| **G-1 标题由数据决定** | `titleKey` 是 `verdictOf` 的结果。数据不支撑"追平"，页面就写不出"追平"。 |
| **G-2 未实测必须披露** | `publishStateOf` 为 `illustrative` 时，`badgeKey` / `methodKey` 指向"示意数据"两键，区块**无条件**渲染它们。结构测试禁止 `LandingBenchmarks.tsx` 自己出现这两个键的字面量——它只能写 `t(section.badgeKey)`，所以没有人能加一个 `if` 把披露藏起来。 |
| **G-3 首屏不出现未实测的数字** | `selectHeroChips`：`measured` → `[基准数 + 结论, 平均增益, 能力边数]`；否则 → `[能力边数, 双协议, 单进程自托管]` 三个**可数事实**胶囊。 |

实测状态下的 `methodParams`：`date` 取所有出处里最晚的 `runAt`；`harness` 取去重后的 `harness` 用 ` / ` 连接；
`samples` 取其中最小的非空 `samples`（保守口径），全部为空时写 `n/a`。

#### 5.2.6 产品负责人补录实测数据的流程（写在这里，是为了让它"可复核"而不是"请相信我"）

1. 跑基准，把每一次运行记成一份账本：`docs/benchmarks/<run-id>.md`。每条得分独占一行，格式固定为
   `` `<suiteId> <modelId> <value>` ``（例如 `swe-bench-verified deepseek-flash-rsi 77.5`），文件顶部写明
   日期、harness 与版本、每项运行次数、采样设置。第三方厂商公布的数字另建一份账本（如 `references.md`），
   逐条注明引自哪份模型卡、哪一天。
2. 在 `BENCHMARK_PROVENANCES` 里加一条 `status: 'measured'` 的记录，`evidence` 指向那份账本；
   厂商公布的数字 `harness` 写 `vendor-published`、`samples` 写 `null`。
3. 把对应得分的 `provenanceId` 改成新记录的 id。
4. 跑 `npm test`。`tests/unit/landing/benchmarks.test.ts` 会检查：`measured` 的账本文件**存在**，
   且**逐条**包含上面那种格式的得分行；缺一条就红。
5. 全绿之后，披露自动消失、"实测"徽标自动出现、首屏胶囊自动换成数字——不需要改任何组件。

`evidence` 必须是**仓库相对路径**而不是网址：AC-112 禁止落地页源码里出现任何第三方 URL（本项目的立场是
访客数据不出本机），这条本轮不放开。如果希望基准来源可点击，那是另一个决定（§14 D-5）。

### 5.3 基准对比区（`#benchmarks`）

#### 5.3.1 区块外壳（`LandingBenchmarks.tsx`，服务端）

```tsx
<section
  id="benchmarks"
  aria-labelledby="benchmarks-title"
  className="scroll-mt-28 border-t border-border xl:scroll-mt-24"
>
  <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
    <LandingReveal>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="h-px w-6 bg-border-strong" />
          <p className="label-caps">{t('landing.benchmarks.eyebrow')}</p>
        </div>
        <span className={cn('rounded-sm px-2 py-0.5 text-2xs font-medium', isMeasuredBadge ? 'bg-brand text-on-brand' : 'border border-border-strong bg-surface-2 text-muted')}>
          {t(section.badgeKey)}
        </span>
      </div>
      <h2 id="benchmarks-title" className="mt-3 text-balance text-3xl font-semibold tracking-tight">
        {t(section.titleKey, section.titleParams)}
      </h2>
      <p className="mt-4 max-w-[65ch] text-base leading-[26px] text-muted">{t('landing.benchmarks.lead')}</p>
    </LandingReveal>

    <LandingReveal delay={90}>
      <div className="mt-10 rounded-card border border-border bg-surface p-4 sm:p-6">
        <LandingBenchmarkPanel view={section.panel} />
      </div>
    </LandingReveal>

    <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="max-w-[72ch] text-xs leading-[18px] text-muted">
        <p className="font-medium text-text">{t('landing.benchmarks.method.title')}</p>
        <p className="mt-1">{t(section.methodKey, section.methodParams)}</p>
        <p className="mt-2">{t('landing.benchmarks.trademark')}</p>
      </div>
      <Link href={PATHS.console} className={CTA_SECONDARY}>{t('landing.benchmarks.cta')}</Link>
    </div>
  </div>
</section>
```

`isMeasuredBadge` 的取值只能是 `section.badgeKey === 'landing.benchmarks.badge.measured'`——它只决定徽标的配色，
不决定徽标是否存在。`LandingReveal` 与 `LandingBenchmarkPanel` 的 `import` 让结构测试的客户端模块白名单多出两项（附录 B）。

#### 5.3.2 面板（`LandingBenchmarkPanel.tsx`，客户端孤岛）

**Props（全部是可序列化的普通值）**：

```ts
export interface BenchmarkCellView {
  model: { id: string; name: string; role: BenchmarkRole };
  value: number;
  /** `formatScore(value)`. */
  text: string;
  /** Final bar length as a share of the track (0..1). */
  scale: number;
  /** `landing.benchmarks.delta`, filled in. Empty unless the role is `ours`. */
  deltaText: string;
}

export interface BenchmarkSuiteView {
  id: string;
  name: string;
  metric: string;
  /** One per model, in `models` order - the compare table's row. */
  cells: readonly BenchmarkCellView[];
  /** The before-and-after row: the stock score, then the evolved score. */
  before: { value: number; text: string; scale: number };
  after: { value: number; text: string; scale: number };
  /** `landing.benchmarks.evolution.gain`, filled in. */
  gainText: string;
  /** `landing.benchmarks.evolution.reference`, filled in. */
  referenceText: string;
  /** Share of the track at which the reference tick stands. */
  referenceScale: number;
  /** `landing.benchmarks.evolution.summary`, filled in. Screen readers get this instead of the drawing. */
  summary: string;
}

export interface BenchmarkPanelView {
  tabLabel: string;
  tabs: { evolution: string; compare: string };
  table: { suite: string; score: string; caption: string };
  roles: Record<BenchmarkRole, string>;
  evolution: { before: string; after: string; caption: string; replay: string };
  models: ReadonlyArray<{ id: string; name: string; role: BenchmarkRole }>;
  suites: readonly BenchmarkSuiteView[];
}
```

> 视图模型里**没有**按 id 查找的 `Record`：`cells[i]` 与 `models[i]` 对齐，`before` / `after` 是具名字段。
> 原因是本仓库开着 `noUncheckedIndexedAccess`（`tsconfig.json`），`cells[modelId]` 会得到 `T | undefined`，
> 而数据在测试里已经校验过——让渲染代码到处写 `!` 或 `?? 0` 是在为"理论上不会发生"的分支写防御。
> 进化后的条形从 `before.scale` 处起步，所以也不需要一个单独的 `origin` 字段。

**视图与状态机**。默认视图是"进化前后"（主线故事）。动画是一次从"原点"到"终态"的受控过程：

| `stage` | 含义 | 条形 | 数字 |
| --- | --- | --- | --- |
| `0` | 原点：所有条长为 0、无过渡 | `scaleX(0)` | 显示 `0.0` |
| `1` | 原始模型条开始生长（700ms）；进化后条**瞬时**出现在原始条长度处（`--bar-origin`） | 见 CSS | 原始值计数 |
| `2` | 进化后条离开原点长到终长；增益徽标淡入 | 见 CSS | 进化后值计数 |
| `settled` | 全部结束（≥ 1300ms 后） | 终态 | 终值 |

服务端渲染的初始 state 是 `{ view: 'evolution', stage: 2, settled: true }`。

```ts
type BenchmarkViewName = 'evolution' | 'compare';
type Stage = 0 | 1 | 2;
interface Run { view: BenchmarkViewName; stage: Stage; settled: boolean }

const SETTLED_RUN: Run = { view: 'evolution', stage: 2, settled: true };
/** One frame, so the browser paints the origin before anything grows. */
const STAGE_ONE_AFTER_MS = 30;
/** The stock bar has finished growing before the evolved bar leaves its length. */
const STAGE_TWO_AFTER_MS = 420;
/** Bars (700ms + stagger) and the count-up (900ms) are both over. */
const SETTLE_AFTER_MS = 1300;
```

触发规则（**只有这三种情况会播放**）：

1. **入场**：面板在 hydration 时位于首屏之下，之后滚入视口（`useLandingEntrance().entered` 变为 true）。已在首屏内的面板不播。
2. **切换视图**：点标签页后对新视图播放一次。
3. **重播**：点"重播动画"按钮对当前视图再播一次。

减弱动效（`prefers-reduced-motion: reduce`）下规则 1 永不触发（hook 不 arm）；规则 2、3 照常走状态机，
但 `globals.css` 既有的全局规则把过渡时长压到 0.001ms，视觉上就是瞬时切换，不需要特判。
所有定时器在组件卸载与下一次 `start()` 之前清空。

**进化前后视图的标记**（每套题一行；`<ul>` + `<li>`，不用表格，天然适配窄屏）：

```tsx
<li key={suite.id}>
  <p className="sr-only">{suite.summary}</p>
  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1" aria-hidden="true">
    <span className="text-sm text-text">{suite.name}</span>
    <span className="mono text-2xs text-muted">{suite.referenceText}</span>
  </div>
  <div aria-hidden="true" className="mt-2 grid grid-cols-[4.5rem_minmax(0,1fr)_5.5rem] items-center gap-x-3 gap-y-2 sm:grid-cols-[6.5rem_minmax(0,1fr)_6.5rem]">
    <span className="text-xs text-muted">{labels.before}</span>
    <div className="relative row-span-2 flex h-11 flex-col justify-between">
      <span data-tone="base" className="landing-bar block h-2 w-full rounded-sm bg-muted" style={barStyle(suite.before.scale, 0)} />
      <span data-tone="ours" className="landing-bar block h-2 w-full rounded-sm bg-brand" style={{ ...barStyle(suite.after.scale, index * 60), '--bar-origin': suite.before.scale } as CSSProperties} />
      <span className="absolute inset-y-0 w-px bg-text" style={{ left: `${suite.referenceScale * 100}%` }} />
    </div>
    <NumberValue text={suite.before.text} value={suite.before.value} active={stage >= 1} running={running} />
    <span className="text-xs text-muted">{labels.after}</span>
    <div className="text-right">
      <NumberValue text={suite.after.text} value={suite.after.value} active={stage === 2} running={running} />
      <span data-gain className={cn('ml-2 inline-flex rounded-sm bg-brand px-1.5 text-2xs font-medium text-on-brand transition-opacity duration-300', stage === 2 ? 'opacity-100' : 'opacity-0')}>
        {suite.gainText}
      </span>
    </div>
  </div>
</li>
```

```ts
/** `scale` is the final length; the delay staggers the rows. */
function barStyle(scale: number, delayMs: number): CSSProperties {
  return { '--bar-scale': scale, '--bar-delay': `${delayMs}ms` } as CSSProperties;
}
```

- 参照竖线是 `bg-text`（深 `#ededed` / 浅 `#1a1a1a`），落在 `referenceScale` 处，贯穿两条条形的高度；
  它的文字（"参照 Claude Opus 5.5：81.0"）在行首右侧，所以竖线不是唯一的信息载体。
- 整个图形部分 `aria-hidden="true"`，每行另有一句 `sr-only` 的 `summary`。
- `NumberValue`（计数数字）：`running` 为假 → 显示 `text`；为真且 `active` 为假（还没轮到它）→ 显示 `0.0`；
  为真且 `active` 为真 → 显示 `useCountUp(value, true)` 的当前值（`toFixed(1)`）。等宽 + `tabular` + 右对齐，
  宽度 `w-12`，计数时数字不左右跳动。

**横向对比视图的标记**（语义表格 + 横向滚动）：

```tsx
<div role="tabpanel" className="overflow-x-auto">
  <table className="w-full min-w-[45rem] border-collapse text-sm">
    <caption className="sr-only">{view.table.caption}</caption>
    <thead>
      <tr>
        <th scope="col" className="sticky left-0 z-10 bg-surface px-4 py-3 text-left text-xs font-medium text-muted">{view.table.suite}</th>
        {view.models.map((model) => (
          <th key={model.id} scope="col" className={cn('px-4 py-3 text-left align-bottom', model.role === 'ours' && 'bg-surface-2')}>
            <span className="mono block text-xs text-text">{model.name}</span>
            <span className="text-2xs text-muted">{view.roles[model.role]}</span>
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {view.suites.map((suite, rowIndex) => (
        <tr key={suite.id} className="border-t border-border">
          <th scope="row" className="sticky left-0 z-10 bg-surface px-4 py-3 text-left align-top">
            <span className="block text-text">{suite.name}</span>
            <span className="mono block text-2xs text-muted">{suite.metric}</span>
          </th>
          {suite.cells.map((cell, colIndex) => (
            <td key={cell.model.id} className={cn('px-4 py-3 align-middle', cell.model.role === 'ours' && 'bg-surface-2')}>
              <div className="flex items-center gap-3">
                <span aria-hidden="true" className={cn('h-2 min-w-[72px] flex-1 overflow-hidden rounded-sm', cell.model.role === 'ours' ? 'bg-border' : 'bg-surface-2')}>
                  <span data-tone={cell.model.role} className={cn('landing-bar block h-full w-full rounded-sm', TONE[cell.model.role])} style={barStyle(cell.scale, rowIndex * 60 + colIndex * 40)} />
                </span>
                <NumberValue text={cell.text} value={cell.value} active running={running} />
              </div>
              {cell.deltaText ? <span className="sr-only">{cell.deltaText}</span> : null}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
</div>
```

```ts
/** Bar colour by role. Colour is never the only cue: the header and the tinted column say it too. */
const TONE: Record<BenchmarkRole, string> = {
  ours: 'bg-brand',
  reference: 'bg-text',
  base: 'bg-muted',
  competitor: 'bg-muted',
};
```

- 单元格里是一个 `aria-hidden` 的条形轨道加一个等宽数字；`ours` 的单元格另有一句 `sr-only` 的"距参照 ±x.x 分"。
- 色调只由角色决定：`ours` = `bg-brand`，`reference` = `bg-text`，`base` 与 `competitor` = `bg-muted`。
  **颜色不是唯一区分**：列头有角色文字，`ours` 整列有 `bg-surface-2` 底色（WCAG 1.4.1）。
- `ours` 单元格的底色是 `bg-surface-2`，轨道若也是 `bg-surface-2` 就看不见——`ours` 列的轨道用 `bg-border`。
- `min-w-[45rem]`（720px）写 rem 而不是 px：AC-125 的正则只认 `px` 字面量，而它的本意是"不许有把 320px 视口撑宽的东西"——
  这张表被包在 `overflow-x-auto` 里，撑不宽页面；首列 `sticky left-0`，横滚时基准名始终可见。
  两个 `bg-surface` 的 `sticky` 单元格需要不透明底色遮住从下面滚过的条形，所以这里不能用 `bg-surface-2`。

**条形依赖的 CSS**（追加到 `globals.css` 的 `@layer components`，关键帧不在这里）：

```css
    /* Benchmark bars. `--bar-scale` is the final length as a share of the track. */
    .landing-bar {
      transform: scaleX(var(--bar-scale, 0));
      transform-origin: left center;
      transition: transform 700ms cubic-bezier(0.16, 1, 0.3, 1) var(--bar-delay, 0ms);
    }

    [data-stage='0'] .landing-bar {
      transform: scaleX(0);
      transition: none;
    }

    /* Before-and-after: the evolved bar waits at the stock model's length, then extends. */
    [data-view='evolution'][data-stage='1'] .landing-bar[data-tone='ours'] {
      transform: scaleX(var(--bar-origin, 0));
      transition: none;
    }
```

面板根节点同时带 `ref={host}`、`data-view={view}`、`data-stage={run.stage}`。
文件内按 `BenchmarkPanel`（状态机与标签页）、`BenchmarkEvolutionList` + `EvolutionRow`、`BenchmarkCompareTable` + `CompareCell`、
`NumberValue` 拆函数，每个函数 ≤ 60 行；预计整文件 260–320 行。

### 5.4 六边形区（`#hexagon`）

#### 5.4.1 六条边对应六个**已经发布**的机制（不发明能力）

| # | 边 | 数据来源（都在仓库里） | 图标（AC-119 允许集内） |
| --- | --- | --- | --- |
| 1 | 生成 generation | 模型自带：理解与续写 Token | `Sparkles` |
| 2 | 记忆 memory | RSI 记忆：用户私有笔记，置顶常驻、其余按相关度注入（README §17） | `BookOpen` |
| 3 | 经验 experience | RSI 基因 + 平台技能库的技能卡片（README §17、§20） | `Wand2` |
| 4 | 反思 reflection | 快速模型回看最近几轮，下一轮带上纠偏建议（README §17） | `BrainCircuit` |
| 5 | 工具 tools | 能力感知 + 媒体面：图片 / 视频 / 语音 / 素材检索（README §16、§17.11） | `Clapperboard` |
| 6 | 流程 workflow | 图工作流：平台按任务触发、逐步把流程带进对话（README §21） | `Workflow` |

参考图里的"理解 / 推理 / 感知"没有单列：它们是 LLM 的原生能力，属于第 1 条边；
把路由站**没有**做的事画成六边形的一边，是这张图最容易犯也最不可原谅的错。

```ts
/** One edge of the capability hexagon. `base` / `boosted` are coverage levels, not scores. */
export interface HexagonAxis {
  id: 'generation' | 'memory' | 'experience' | 'reflection' | 'tools' | 'workflow';
  icon: LucideIcon;
  nameKey: MessageKey;
  factKey: MessageKey;
  /** 0..HEXAGON_SCALE_MAX. 1 = only what a bare model improvises in context. */
  base: number;
  /** 5 = the gateway provides it as a shipped mechanism. */
  boosted: number;
}

/** The radar's ceiling. A coverage level, never a benchmark score. */
export const HEXAGON_SCALE_MAX = 5;

export const HEXAGON_AXES: readonly HexagonAxis[] = [
  { id: 'generation', icon: Sparkles, nameKey: 'landing.hexagon.edge.generation.name', factKey: 'landing.hexagon.edge.generation.fact', base: 5, boosted: 5 },
  { id: 'memory', icon: BookOpen, nameKey: 'landing.hexagon.edge.memory.name', factKey: 'landing.hexagon.edge.memory.fact', base: 1, boosted: 5 },
  { id: 'experience', icon: Wand2, nameKey: 'landing.hexagon.edge.experience.name', factKey: 'landing.hexagon.edge.experience.fact', base: 1, boosted: 5 },
  { id: 'reflection', icon: BrainCircuit, nameKey: 'landing.hexagon.edge.reflection.name', factKey: 'landing.hexagon.edge.reflection.fact', base: 1, boosted: 5 },
  { id: 'tools', icon: Clapperboard, nameKey: 'landing.hexagon.edge.tools.name', factKey: 'landing.hexagon.edge.tools.fact', base: 1, boosted: 5 },
  { id: 'workflow', icon: Workflow, nameKey: 'landing.hexagon.edge.workflow.name', factKey: 'landing.hexagon.edge.workflow.fact', base: 1, boosted: 5 },
];
```

数值的含义写死在类型注释与图注里：这是**覆盖示意**（0 = 没有，1 = 裸模型只能在上下文里临场发挥，5 = 路由站以已发布的机制提供），
不是性能分数。所以它是一把"顶到头的六边形"而不是一组看似精测的小数——图注必须原样出现 `landing.hexagon.chart.caption`。

#### 5.4.2 区块外壳（`LandingHexagon.tsx`，服务端）

```tsx
<section id="hexagon" aria-labelledby="hexagon-title" className="scroll-mt-28 border-t border-border xl:scroll-mt-24">
  <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
    <LandingReveal>
      {/* eyebrow + h2 + lead，与其它区块同一套类名 */}
    </LandingReveal>

    <LandingReveal delay={90}>
      <figure className="mx-auto mt-12 max-w-[1040px]">
        <ThemedImage
          src="/landing/rsi-forge.png"
          width={1600}
          height={800}
          loading="lazy"
          alt={t('landing.hexagon.illustration.alt')}
          className="w-full rounded-card border border-border"
        />
        <figcaption>
          <ul className="mt-4 grid grid-cols-3 gap-3 text-center text-xs leading-[18px] text-muted">
            <li>{t('landing.hexagon.before')}</li>
            <li>{t('landing.benchmarks.legend.ours')}</li>
            <li className="font-medium text-text">{t('landing.hexagon.after')}</li>
          </ul>
        </figcaption>
      </figure>
    </LandingReveal>

    <div className="mt-12 grid gap-6 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:items-start">
      <LandingReveal>
        <div className="rounded-card border border-border bg-surface p-6">
          <LandingHexagonChart
            axes={HEXAGON_AXES.map((axis) => ({ id: axis.id, name: t(axis.nameKey), base: axis.base, boosted: axis.boosted }))}
            labels={{ chart: t('landing.hexagon.chart.label'), base: t('landing.benchmarks.legend.base'), boosted: t('landing.benchmarks.legend.ours') }}
          />
          <p className="mt-4 text-xs leading-[18px] text-muted">{t('landing.hexagon.chart.caption')}</p>
        </div>
      </LandingReveal>
      <ul className="grid gap-4 sm:grid-cols-2">
        {HEXAGON_AXES.map((axis, index) => (
          <li key={axis.id} className="h-full">
            <LandingReveal delay={index * 60} className="h-full">
              <div className="h-full rounded-card border border-border bg-surface p-5 transition-colors duration-150 ease-console hover:border-border-strong hover:bg-surface-2">
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" className="text-brand" />
                <h3 className="mt-3 text-base font-medium">{t(axis.nameKey)}</h3>
                <p className="mt-1 text-sm leading-[22px] text-muted">{t(axis.factKey)}</p>
              </div>
            </LandingReveal>
          </li>
        ))}
      </ul>
    </div>
  </div>
</section>
```

- 插图三等分下的三个说明格（"只会续写 / RSI进化加持 / 六边形战士"）对应参考图的三段文字，
  区别是文字由 HTML 渲染、可翻译、可被读屏，而不是烤进位图（位图里不许有字，§5.8）。
- 卡片的视觉类名放在 `LandingReveal` **里面**的 `div` 上：被淡入 / 上移的必须是整张卡片本身，
  否则会出现"空卡片先出现、内容再浮上来"；也避免卡片自己的 `transition-colors` 与揭示过渡抢同一个 `transition` 属性。

#### 5.4.3 雷达图（`LandingHexagonChart.tsx`，客户端孤岛）

**几何**（`landing-motion.ts`，纯函数）：

```ts
export const RADAR = {
  width: 400, height: 312, centerX: 200, centerY: 156, radius: 108, scaleMax: 5, labelRadius: 132,
} as const;

/** Vertex of axis `index` at coverage `value`. Angles start at the top and run clockwise. */
export function radarVertex(index: number, count: number, value: number): { x: number; y: number } {
  const angle = ((-90 + (360 / count) * index) * Math.PI) / 180;
  const reach = (RADAR.radius * value) / RADAR.scaleMax;
  return { x: RADAR.centerX + reach * Math.cos(angle), y: RADAR.centerY + reach * Math.sin(angle) };
}

export function radarPoints(values: readonly number[]): string;        // "x,y x,y …", two decimals
export function radarLabelAnchor(index: number, count: number): 'start' | 'middle' | 'end';
export function interpolateValues(from: readonly number[], to: readonly number[], progress: number): number[];
```

`radarLabelAnchor`：顶点与底点（`index === 0` 或 `index === count / 2`）用 `middle`，右半边 `start`，左半边 `end`。
标签的 `y`：顶点 `vertexLabelY - 6`，底点 `+12`，其余 `+4`。

**绘制**（`viewBox="0 0 400 312"`，`role="img"`，`aria-label={labels.chart}`）：

| 元素 | 类名 / 属性 |
| --- | --- |
| 五个刻度环（20%…100%） | `<polygon>`，`fill-none stroke-border`，最外环 `stroke-border-strong` |
| 六条轴线 | `<line>` 从中心到 `scaleMax` 处，`stroke-border` |
| 轴标签 | `<text>`，`fill-muted text-xs`，内容 `{axis.name}` |
| 原始模型多边形 | `<polygon>`，`fill-none stroke-muted`，`strokeWidth={1.5}`，`strokeDasharray="4 4"` |
| 进化后多边形 | `<polygon>`，`fill-brand stroke-brand`，`fillOpacity={0.16}`，`strokeWidth={2}`，`strokeLinejoin="round"` |
| 进化后顶点 | 六个 `<circle r={4}>`，`fill-brand` |

颜色全部走 Tailwind 的 `fill-*` / `stroke-*` 令牌工具类（它们展开成 `fill: var(--brand)` 这类声明），
不在属性里写十六进制或 `var()`。

**交互**：卡片顶部一组两个互斥按钮（`role="group"`，`aria-label={labels.chart}`），文字是 `labels.base` / `labels.boosted`，
各带 `aria-pressed`。选中态 `border-transparent bg-brand text-on-brand`，未选中 `border-border bg-surface-2 text-muted hover:text-text`，
高度 `h-8`、`rounded-md px-3 text-xs font-medium`，带既有的 `focus-visible:outline … focus-visible:outline-brand`。

**补间**：内部状态是 `progress ∈ [0, 1]`，多边形的六个值 = `interpolateValues(base, boosted, ease(progress))`。
服务端渲染 `progress = 1`（进化后形状，原始形状始终以虚线可见）。三个改变 `progress` 的时机与基准面板一致：
入场（`useLandingEntrance`，先瞬时置 0 再补间到 1）、点按钮（双向补间，900ms）、减弱动效下直接跳到终态。
补间用 `landing-motion.ts` 的 `tween`，当前值存 `useRef`，卸载时取消。

```ts
export interface FrameClock {
  request(callback: (time: number) => void): number;
  cancel(handle: number): void;
}

/** Reads `window` lazily, so importing this module on the server is harmless. */
export const browserFrameClock: FrameClock = {
  request: (callback) => window.requestAnimationFrame(callback),
  cancel: (handle) => window.cancelAnimationFrame(handle),
};

export interface TweenOptions {
  from: number;
  to: number;
  durationMs: number;
  clock: FrameClock;
  onUpdate: (value: number) => void;
  onDone?: () => void;
}

/** Runs one eased tween; returns a function that cancels it. The first frame sets t = 0. */
export function tween(options: TweenOptions): () => void;
```

`easeOutCubic(p) = 1 - (1 - p)³`；`lerp(a, b, p) = a + (b - a) * p`；
`prefersReducedMotion(target) = target.matchMedia('(prefers-reduced-motion: reduce)').matches`（不加 `try/catch`：
能跑到这里的浏览器都有 `matchMedia`，为"理论上不会发生"的分支写防御是噪音）。

### 5.5 Hero：会流动的主视觉、HUD 与数据胶囊

#### 5.5.1 为什么不重画 Hero 母版（决策 D-3）

现有母版 `design/ai/landing-hero-v2.png` 两个提交之前刚重做并通过了全部数值契约；收尾带与分享卡都是从它裁出来的；
它的通道中心线可以精确量出来（附录 D）。在它上面叠加动效，得到的是"一张会解释自己的图"，
而不是"另一张更漂亮的静态图"——后者才是这一轮真正缺的东西。重画还会让收尾带墨量、OG 卡贴标、`@2x` 下采样全部重验。
所以 Hero 的升级 = **现有位图 + SVG 叠层动效 + HUD 卡 + 数据胶囊**，位图一个字节都不动。

#### 5.5.2 通道坐标（`landing-content.ts`）

```ts
/**
 * The jade channels of the 1600x1000 hero plate, in its own pixel space.
 *
 * Measured column by column with
 * `docs/plans/landing-benchmark-rsi-redesign/tools/measure_channels.py`; `--verify-paths`
 * checks these four strings against the published plate (33/33 samples on jade, 2026-11-30).
 * Re-run it before touching a number. Both plates and the `@2x` candidate share the framing,
 * so one set serves all.
 */
export const HERO_FLOW = {
  junction: { x: 919, y: 437, r: 34 },
  entry: 'M 196 512 L 886 443',
  upper: 'M 948 408 L 1300 273',
  middle: 'M 950 436 L 1372 392',
  loopback: 'M 960 467 L 1120 485 C 1190 494 1230 515 1250 550 L 1271 590',
} as const;

/**
 * Decorative product-UI motif on the hero figure (`aria-hidden`). Protocol strings and sample
 * values, not copy: the header is what a boosted response really carries (README 17.4).
 */
export const HERO_HUD = {
  model: 'deepseek-flash',
  applied: 'reflection; gene=2; memory=3',
  status: '200 OK',
  elapsed: '1.8 s',
} as const;
```

#### 5.5.3 叠层（`LandingHeroFlow.tsx`，服务端组件，零 JS）

```tsx
import { HERO_FLOW } from '@/components/landing/landing-content';

/**
 * Pulses travelling along the hero's jade channels. Pure CSS: the dash of a `pathLength="1"`
 * path is walked by animating `stroke-dashoffset`, so it works without JavaScript and is
 * silenced by the global reduced-motion rule (every keyframe ends at opacity 0).
 */
export function LandingHeroFlow() {
  const pulse = 'fill-none stroke-on-brand';
  return (
    <svg viewBox="0 0 1600 1000" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
      <circle
        cx={HERO_FLOW.junction.x}
        cy={HERO_FLOW.junction.y}
        r={HERO_FLOW.junction.r}
        className={cn(pulse, 'animate-junction-pulse [transform-box:fill-box] [transform-origin:center]')}
        strokeWidth={2}
      />
      <path d={HERO_FLOW.entry} pathLength={1} strokeDasharray="0.08 1" strokeLinecap="round" strokeWidth={10} className={cn(pulse, 'animate-packet-in')} />
      <path d={HERO_FLOW.upper} pathLength={1} strokeDasharray="0.08 1" strokeLinecap="round" strokeWidth={10} className={cn(pulse, 'animate-packet-out opacity-0')} />
      <path d={HERO_FLOW.middle} … className={cn(pulse, 'animate-packet-out opacity-0 [animation-delay:120ms]')} />
      <path d={HERO_FLOW.loopback} … className={cn(pulse, 'animate-packet-out opacity-0 [animation-delay:240ms]')} />
    </svg>
  );
}
```

- **虚线数学**：`pathLength={1}` 把路径长度归一为 1；`strokeDasharray="0.08 1"` 的周期是 1.08 > 1，
  所以路径上任何时刻至多出现一段长 0.08 的"光点"。`stroke-dashoffset` 从 `0` 走到 `-1`，光点从起点走到终点，
  再往后就越出路径末端不可见。
- **时序**（共用 4800ms 周期）：进入通道的光点在 0%–56% 走完；三条出射通道的光点在 56.1% 出现、92% 走完，
  彼此错开 120ms / 240ms——"一个请求进、三个目标出"。折回的那一路把光点送回铣削凹槽，这就是"经验回流"。
- **颜色**：`stroke-on-brand`。深色板的通道是 `--brand`（`#3ecf8e`），光点是 `--on-brand`（`#04150d`，对比 9.41:1）；
  浅色板的通道是 `#0a7448`，光点是 `#ffffff`（5.83:1）。`--on-brand` 的定义就是"在品牌色上可读"，两种主题都不需要特判。
- **对齐**：叠层 `absolute inset-0`、与图片同一个 `viewBox` 比例，图片 `block w-full` 且带宽高属性，
  两者在任何宽度下同步缩放，所以坐标系永远对得上。父容器 `overflow-hidden rounded-card` 把叠层裁在圆角内。
- **减弱动效**：全局规则把动画压成一次 0.001ms 的迭代，终帧四个元素 `opacity: 0`——页面回到今天这张安静的图。
- `opacity-0` 是三条出射路径的**基态**（抵消 `animation-delay` 生效前的那一两百毫秒），不是装饰。

#### 5.5.4 Hero 结构（`LandingHero.tsx` 的改动点）

```tsx
<div className="relative mx-auto grid w-full max-w-console gap-12 px-6 py-20 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,560px)] lg:items-center lg:px-8 lg:py-28">
  <div>
    <span className="… animate-rise-in">{chip}</span>                                   /* 0ms   */
    <h1 id="hero-title" className="mt-6 animate-fade-in text-balance text-4xl …">       /* 160ms，只淡入不位移 */
      <span className="block">{t('landing.hero.headline')}</span>
      <span className="mt-3 block text-xl font-medium text-muted lg:text-2xl">{t('shell.product.tagline')}</span>
    </h1>
    <p className="mt-6 … animate-rise-in [animation-delay:90ms]">{t('landing.hero.lead')}</p>
    <div className="mt-8 … animate-rise-in [animation-delay:150ms]">{两个 CTA}</div>
    <ul className="mt-6 flex flex-wrap gap-2 animate-rise-in [animation-delay:210ms]">{chips.map(…)}</ul>   /* 数据胶囊 */
    <p className="mt-4 text-xs text-muted">{t('landing.hero.note')}</p>
  </div>

  <figure className="relative animate-fade-in [animation-delay:120ms]">
    <div aria-hidden="true" className="absolute -inset-6 rounded-xl bg-[radial-gradient(50%_50%_at_50%_50%,var(--brand-soft),transparent_70%)]" />
    <div className="relative overflow-hidden rounded-card border border-border shadow-pop">
      <ThemedImage … className="block w-full" />
      <LandingHeroFlow />
      <div aria-hidden="true" className="absolute bottom-4 right-4 hidden w-56 rounded-card border border-border bg-surface p-4 text-left shadow-pop xl:block">
        <div className="flex items-center justify-between gap-2">
          <span className="mono truncate text-xs text-text">{HERO_HUD.model}</span>
          <span className="rounded-sm bg-brand px-1.5 py-0.5 text-2xs font-medium text-on-brand">{t('landing.hero.title')}</span>
        </div>
        <p className="mono mt-2 truncate text-2xs text-muted">{HERO_HUD.applied}</p>
        <p className="mono mt-1 text-2xs text-muted">{HERO_HUD.status} · {HERO_HUD.elapsed}</p>
      </div>
    </div>
    <figcaption>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs leading-[18px] text-muted">
        <li className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-text" />{t('landing.hero.legend.route')}</li>
        <li className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-brand" />{t('landing.hero.legend.loop')}</li>
      </ul>
    </figcaption>
  </figure>
</div>
```

- **入场动效全是 CSS 关键帧**（首屏内容不用滚动揭示：它在 hydration 时已经在视口里，按规则不会被 arm）。
  `h1` 与主视觉只淡入不位移，避免最大内容元素（LCP）被位移拖慢，也避免任何布局抖动。
- **HUD 卡**放在舞台右下角：在 1600×1000 坐标系里，那一片（x > 900、y > 700）是纯底色，不压住石墨板；
  只在 `xl` 以上显示——`lg` 时图列只有约 226–528px 宽，一张 224px 的卡会盖住半张图。
  它是 `aria-hidden` 的装饰性产品界面，内容是协议字符串与样例值，不是性能声明。
- **`border` / `rounded-card` / `shadow-pop` 从 `<img>` 挪到舞台容器**，`ThemedImage` 只留 `block w-full`；
  `LandingHero.tsx` 仍然同时含 `border-border` 与 `rounded-card`（`assets.test.ts` 钉着这两个字符串）。
- **数据胶囊**（`selectHeroChips` 的产物）：`rounded-md border border-border bg-surface px-3 py-1 text-xs text-muted`，
  前置一枚 `bg-brand` 小圆点。用 `rounded-md` 而不是胶囊形，是因为窄屏下胶囊里的文字会折行。

### 5.6 动效系统

#### 5.6.1 令牌（`tailwind.config.ts`，**只增不改**）

```ts
        transitionTimingFunction: {
          console: 'cubic-bezier(0.22, 1, 0.36, 1)',
          // Landing reveals and bar growth: fast start, soft landing.
          reveal: 'cubic-bezier(0.16, 1, 0.3, 1)',
        },
        keyframes: {
          // …既有五组不动…
          'rise-in': {
            from: { opacity: '0', transform: 'translateY(12px)' },
            to: { opacity: '1', transform: 'translateY(0)' },
          },
          'packet-in': {
            '0%': { strokeDashoffset: '0', opacity: '1' },
            '56%': { strokeDashoffset: '-1', opacity: '1' },
            '56.1%': { strokeDashoffset: '-1', opacity: '0' },
            '100%': { strokeDashoffset: '-1', opacity: '0' },
          },
          'packet-out': {
            '0%, 56%': { strokeDashoffset: '0', opacity: '0' },
            '56.1%': { strokeDashoffset: '0', opacity: '1' },
            '92%': { strokeDashoffset: '-1', opacity: '1' },
            '92.1%, 100%': { strokeDashoffset: '-1', opacity: '0' },
          },
          'junction-pulse': {
            '0%, 50%': { transform: 'scale(0.7)', opacity: '0.6' },
            '86%, 100%': { transform: 'scale(2)', opacity: '0' },
          },
        },
        animation: {
          // …既有四条不动…
          'rise-in': 'rise-in 520ms cubic-bezier(0.16, 1, 0.3, 1) both',
          'packet-in': 'packet-in 4800ms linear infinite',
          'packet-out': 'packet-out 4800ms linear infinite',
          'junction-pulse': 'junction-pulse 4800ms ease-out infinite',
        },
```

关键帧**只住在 Tailwind 配置里**，`globals.css` 仍然不许出现 `@keyframes`（AC-121 的第三条断言保留）。
Tailwind 3 只在有人用到对应的 `animate-*` 类时才输出关键帧，所以控制台的 CSS 不会因此变重。

#### 5.6.2 滚动揭示（`landing-reveal`，`globals.css` `@layer components` 追加）

```css
    /*
      Landing scroll reveal. `static` is the server-rendered state and the state every visitor
      has without JavaScript: content is visible. An element is only ever `armed` while it sits
      below the fold, so nothing the visitor is looking at can blink. Only opacity and transform
      are animated, so the page never reflows.
    */
    .landing-reveal[data-reveal='armed'] {
      opacity: 0;
      transform: translateY(14px);
    }

    .landing-reveal[data-reveal='shown'] {
      opacity: 1;
      transform: translateY(0);
      transition:
        opacity 520ms cubic-bezier(0.16, 1, 0.3, 1) var(--reveal-delay, 0ms),
        transform 520ms cubic-bezier(0.16, 1, 0.3, 1) var(--reveal-delay, 0ms);
      will-change: opacity, transform;
    }
```

`static` 与 `done` 两个状态没有规则：元素就是普通的可见内容。`done` 存在的意义是过渡结束后摘掉 `will-change`。

#### 5.6.3 共用 hook 与揭示孤岛

`use-landing-motion.ts`（**不带** `'use client'`：它只被三个孤岛 import，会自动进客户端包）：

```ts
export interface LandingEntrance {
  /** Put it on the element to watch. */
  host: RefObject<HTMLDivElement | null>;
  /** True when the element was below the fold at hydration and is waiting to enter. */
  armed: boolean;
  /** True exactly once, when an `armed` element enters the viewport. Never true otherwise. */
  entered: boolean;
}

export function useLandingEntrance(): LandingEntrance;

/** While `running`, counts from 0 to `target`; otherwise the target itself. */
export function useCountUp(target: number, running: boolean): number;
```

`useLandingEntrance` 的 effect 顺序（每一条都对应一个不变量）：

1. 元素不存在或浏览器没有 `IntersectionObserver` → 什么都不做（不变量 I-1：无 JS / 老浏览器 = 静态可见）。
2. `prefersReducedMotion(window)` 为真 → 什么都不做（不变量 I-2：减弱动效 = 永不 arm）。
3. 元素顶部已经在视口的 `ENTRANCE_LINE_RATIO = 0.88` 线以上 → 什么都不做（不变量 I-3：
   hydration 时访客正看着的内容不会先消失再出现）。
4. 否则 `setArmed(true)`，以 `ENTRANCE_ROOT_MARGIN = '0px 0px -8% 0px'`、`threshold: 0` 观察它；
   第一次相交即 `disconnect()` 并 `setEntered(true)`（不变量 I-4：只播一次）。

`LandingReveal.tsx`：

```tsx
'use client';

interface LandingRevealProps {
  children: ReactNode;   // 服务端渲染的子树原样穿过
  className?: string;    // 例如网格单元里的 `h-full`
  delay?: number;        // 毫秒；网格里每个卡片 60ms
}

type RevealState = 'static' | 'armed' | 'shown' | 'done';
const SETTLE_MS = 520;

export function LandingReveal({ children, className, delay = 0 }: LandingRevealProps) {
  const { host, armed, entered } = useLandingEntrance();
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (!entered) return;
    const timer = setTimeout(() => setSettled(true), SETTLE_MS + delay);
    return () => clearTimeout(timer);
  }, [entered, delay]);

  const state: RevealState = !armed ? 'static' : !entered ? 'armed' : settled ? 'done' : 'shown';

  return (
    <div
      ref={host}
      data-reveal={state}
      className={cn('landing-reveal', className)}
      style={{ '--reveal-delay': `${delay}ms` } as CSSProperties}
    >
      {children}
    </div>
  );
}
```

状态只有这四个，且只由 `armed` / `entered` / `settled` 三个布尔推导——不要引入第四个 state。

`children` 是服务端组件的输出，穿过客户端边界不做二次渲染（Next 的组合模式）。

#### 5.6.4 动效清单（每一条都写明"解释了什么"与三种退化情形）

| # | 位置 | 效果 | 实现 | 无 JS | 减弱动效 |
| --- | --- | --- | --- | --- | --- |
| M1 | Hero 文案 | 芯片 / 导语 / CTA / 胶囊依次上浮 12px 淡入，520ms，间隔 60–210ms | `animate-rise-in` + `[animation-delay:*ms]` | 照常（CSS） | 瞬时 |
| M2 | Hero `h1` 与主视觉 | 只淡入（160ms / 延迟 120ms） | `animate-fade-in` | 照常 | 瞬时 |
| M3 | Hero 通道 | 光点进入 → 接合点脉冲 → 三路出射（一路折回），4.8s 循环 | §5.5.3 | 照常 | 不可见 |
| M4 | 各区块标题与卡片 | 滚入视口时上浮 14px 淡入，网格内逐个错开 60ms | `LandingReveal` | 静态可见 | 永不 arm |
| M5 | 基准条形与数字 | 原始条生长 → 进化后条离开原始长度 → 增益徽标；数字计数 900ms | §5.3.2 | 终态 | 入场不播；切换 / 重播瞬时 |
| M6 | 六边形雷达 | 进化后多边形从原始形状展开（900ms），可双向切换 | §5.4.3 | 终态（双多边形） | 直接跳变 |
| M7 | RSI 四步 | 依次浮现（每步 60ms） | `LandingReveal` | 静态可见 | 永不 arm |
| M8 | 卡片悬停 | 只变边框与底色，**不位移不缩放**（既有约定：滚动中会抖） | 既有类名 | 照常 | 照常 |

**不做**的动效及原因见 §13（滚动进度条、视差、打字机、轮播、页头滚动态）。

#### 5.6.5 既有 `prefers-reduced-motion` 规则为什么够用

`globals.css:291-300` 把所有元素的 `animation-duration` / `transition-duration` 压到 0.001ms、迭代次数压到 1。
对本设计：M1–M3 的关键帧终帧都是可见（M1/M2）或不可见（M3）的确定状态；M4 在 hook 里根本不 arm；
M5 / M6 的入场不播，用户主动的切换与重播变成瞬时。不存在"停在半路"的状态。
本轮不用 SMIL（它不受这条 CSS 规则约束），也不用 `animation-timeline`（浏览器支持不一致且难以被测试覆盖）。

### 5.7 既有区块的改造清单

| 文件 | 改动 |
| --- | --- |
| `LandingHeader.tsx` | `nav` 的断点 `md:` → `xl:`（§4.2）；其余不动 |
| `LandingHero.tsx` | §5.5.4：新 `h1` 键、导语、数据胶囊、舞台容器、叠层、HUD、图例；`ThemedImage` 的类名收窄 |
| `LandingRsi.tsx` | 四个 `<li>` 各包一层 `LandingReveal`（`delay = index * 60`，卡片的 `border-l border-border pl-6` 挪到揭示层**里面**的第一个 `div`）；四条承诺整体一层。**粘性插图不包揭示层**——它依赖网格单元被拉伸到整行高，多包一层会改变它的包含块 |
| `LandingPlatform.tsx` | 每张卡：`<li className="h-full"><LandingReveal className="h-full" delay={index * 60}><div className="…原有卡片类名…">` |
| `LandingProof.tsx` | 数字条一层揭示、截图一层揭示；**重写文件头注释**第 9–10 行：性能声明搬到了 `#benchmarks` 并受出处闸门约束，本区只数仓库里数得出来的东西（原文"本项目没有可信的基准"已不再准确） |
| `LandingQuickStart.tsx` | 步骤列表与代码卡各一层揭示；代码片段与 `CopyButton` 不动 |
| `LandingClosing.tsx` | 文案块一层揭示；`bg-bg opacity-70`、`linear-gradient(180deg,var(--bg)…`、`leading-[26px] text-text` 三处被测试钉死的写法**一字不改** |
| `LandingFooter.tsx` / `ThemedImage.tsx` | 不动 |
| `src/app/page.tsx` | 按 §4.1 的顺序组合 10 个组件；`generateMetadata` 不动（`meta.description` 刻意不提基准：它没有出处） |

### 5.8 视觉资产流水线：一张新母版，两块新板

#### 5.8.1 要生成的图：`rsi-forge`（"六边形战士"三联图）

参考图（E-11）的**语义**是"弱小的基础体 → 赋能平台 → 全面武装的战士"，本轮保留这个三段式，
但用页面既有的视觉语言重述：左边一块**只在一条边上嵌着翡翠线**的素体六边形石墨块，中间是**带绿色机加工接合点的六边形插座**
（与 Hero 的接合点同一母题），右边是**六条边全部嵌着翡翠、披着层叠石墨甲片**的成型六边形。
文字一律不进图：说明由 HTML 渲染（可翻译、可读屏、可被测试），位图继续受"无文字、无杂色"的色板契约约束。

- 母版：`design/ai/landing-forge-v1.png`，**2560×1280（2:1）**；提示词与其成对提交：`design/ai/landing-forge-v1.txt`（全文见附录 C）。
- 发布：`public/landing/rsi-forge.png` 与 `rsi-forge-on-light.png`，**1600×800**，各 ≤ 220 KB，**不出 `@2x`**
  （它在首屏之下、显示宽度 ≤ 1040px，1600 的源在 1 倍屏是 1.54 倍采样、在 2 倍屏由浏览器放大 1.3 倍，
  对扁平色块插画足够；出一套 `@2x` 要再多 2 个文件、约 700 KB）。
- `ThemedImage` 按 `lightPlateSrc` 的既有规则从 `rsi-forge.png` 推出 `rsi-forge-on-light.png`，组件不用改。

#### 5.8.2 生成方式（按既有先例与本机已验证的做法）

用 codex CLI 的**内置生图工具**（不需要也不使用 `OPENAI_API_KEY`）。在仓库根执行，提示词从文件读入：

```bat
codex exec --skip-git-repo-check -C "F:/TMP-PROJECTS/aragon-router" -o design/ai/landing-forge-v1.log - < design/ai/landing-forge-v1.txt
```

- 这是长任务（约 1–2 分钟）：后台运行并等待完成，不要在前台阻塞。
- 产物在工作目录下的目标路径，原始件另存于 `%USERPROFILE%\.codex\generated_images\<thread-id>\`。
- 完成后**必须用图片查看工具打开 PNG 目检**（尺寸、构图、有无文字、三段是否读得出来），再交给流水线。
- 内置工具**不回报底层模型版本**，所以 `CREDITS.md` 与 `README` 只写"codex CLI 内置生图工具"，不写版本号。
- 若 `%USERPROFILE%\.codex\` 下没有登录态导致命令失败：**不要**改走需要 API Key 的兜底脚本，也不要用 SVG / 代码画图顶替；
  按 §5.8.4 的降级路径处理，并在"实施过程发现的方案缺陷"里记录。

#### 5.8.3 流水线改动（`design/build-landing-assets.py`，两处）

**(a) `ASSETS` 增两行**（放在 `rsi-loop-on-light.png` 之后、`CLOSING_BAND` 之前）：

```python
    ("rsi-forge.png", "landing-forge-v1.png", (1600, 800), 220 * 1024, "dark"),
    ("rsi-forge-on-light.png", "landing-forge-v1.png", (1600, 800), 220 * 1024, "light"),
```

**(b) 给 `render_illustration` 加一条比例断言**（防止静默压扁）：

```python
def assert_aspect_matches(image: Image.Image, size: tuple[int, int], output: Path) -> None:
    """The crop keeps the *master's* ratio, so the master must have the published one.

    `image.resize(size)` below does not preserve aspect: a 16:9 master published at 1600x800
    would be squashed by 11% with no error anywhere. Existing masters already satisfy this
    (hero 2560x1600 -> 1600x1000, loop 1440x960 -> 1200x800).
    """
    master_ratio = image.width / image.height
    published_ratio = size[0] / size[1]
    if abs(master_ratio - published_ratio) / published_ratio > 0.01:
        raise AssetError(
            f"{output.name}: master is {image.width}x{image.height} ({master_ratio:.3f}) but the "
            f"published size is {size[0]}x{size[1]} ({published_ratio:.3f}); request the master at "
            f"the published ratio instead of resampling"
        )
```

在 `render_illustration` 里 `crop_to_art(...)` 之后、`resize(...)` 之前调用 `assert_aspect_matches(image, size, output)`。
模块头注释里的资产清单从"eight bitmaps"改成"ten bitmaps"并补上两行。

重建与校验：`python design/build-landing-assets.py`（写盘）→ `python design/build-landing-assets.py --check-only`（期望 `all 10 landing assets satisfy the contract`）。
**重建后必须确认既有 8 个产物逐字节不变**（`git status --short public/landing` 只应出现两个新文件）——
流水线对旧母版必须是恒等的，这是上一轮 AC-16 立下的规矩。

#### 5.8.4 降级路径（确定性，不需要实现节点做判断）

| 步骤 | 做法 | 通过条件 |
| --- | --- | --- |
| 1 | 用附录 C 的**提示词 A（抽象三联）**生成，过流水线，`--check-only` 通过 | 契约全过 **且** 目检满足下面三条 |
| 2 | 步骤 1 的目检不过 → 换**提示词 B（拟人三联）**再来一次 | 同上 |
| 3 | 两轮都不过 → **不发布位图**：从 `ASSETS`、`assets.test.ts` 的预算表与色板行、`CREDITS.md` 里把这幅图的三处登记**全部撤掉**，`LandingHexagon.tsx` 不渲染那个 `<figure>` | 页面仍然成立：雷达图 + 六张卡片已经把含义讲完 |

目检三条（100% 与 390px 宽各看一次，截图留档）：① 左边读得出"素、只有一条亮边"；② 右边读得出"六条边全亮、有层次"；
③ 画面里**没有任何文字、数字、箭头**。色板契约会拦住带颜色的字形，但拦不住同色系描边——这一条只能靠眼睛。

#### 5.8.5 体积预算（`tests/unit/landing/assets.test.ts`）

| 口径 | 现在 | 本轮 |
| --- | --- | --- |
| 首屏图片（hero 深浅两板各取一个候选） | ≤ 400 KB | ≤ 400 KB（不变） |
| 已发布位图总重 | < 1 MB（941 KB） | **< 1.5 MB**（现 941 + 新 ≤ 440 = ≤ 1381 KB） |
| 文件数 | 8 | 10 |

把现在的"keeps the total published image weight under 1 MB"拆成两条断言：
`ABOVE_THE_FOLD`（hero 的四个文件）合计 < 400 KB；`BUDGET` 全表合计 < 1536 KB。

---

## 6. 接口设计（Interface design）

**对外接口：无变化。** 不新增 REST / WebSocket / CLI 接口，不新增路由、表、环境变量；
落地页唯一的服务端入口仍是页脚语言切换的 Server Action（`src/i18n/locale-action.ts`）。

**内部接口（TypeScript，逐字照抄）：**

```ts
// src/components/landing/landing-motion.ts
export const ENTRANCE_LINE_RATIO = 0.88;
export const ENTRANCE_ROOT_MARGIN = '0px 0px -8% 0px';
export const REVEAL_MS = 520;
export const COUNT_UP_MS = 900;
export const RADAR_TWEEN_MS = 900;
export function easeOutCubic(progress: number): number;
export function lerp(from: number, to: number, progress: number): number;
export function prefersReducedMotion(target: Pick<Window, 'matchMedia'>): boolean;
export interface FrameClock { request(callback: (time: number) => void): number; cancel(handle: number): void }
export const browserFrameClock: FrameClock;
export interface TweenOptions { from: number; to: number; durationMs: number; clock: FrameClock; onUpdate: (value: number) => void; onDone?: () => void }
export function tween(options: TweenOptions): () => void;
export const RADAR: { readonly width: 400; readonly height: 312; readonly centerX: 200; readonly centerY: 156; readonly radius: 108; readonly scaleMax: 5; readonly labelRadius: 132 };
export function radarVertex(index: number, count: number, value: number): { x: number; y: number };
export function radarPoints(values: readonly number[]): string;
export function radarLabelAnchor(index: number, count: number): 'start' | 'middle' | 'end';
export function interpolateValues(from: readonly number[], to: readonly number[], progress: number): number[];
```

```ts
// src/components/landing/use-landing-motion.ts
export interface LandingEntrance { host: RefObject<HTMLDivElement | null>; armed: boolean; entered: boolean }
export function useLandingEntrance(): LandingEntrance;
export function useCountUp(target: number, running: boolean): number;
```

```ts
// 三个孤岛的 props
export interface LandingRevealProps { children: ReactNode; className?: string; delay?: number }
export interface LandingBenchmarkPanelProps { view: BenchmarkPanelView }            // 形状见 5.3.2
export interface HexagonAxisView { id: string; name: string; base: number; boosted: number }
export interface LandingHexagonChartProps {
  axes: readonly HexagonAxisView[];
  labels: { chart: string; base: string; boosted: string };
}
```

```ts
// 组件签名（全部接收服务端解析好的 translator）
export function LandingBenchmarks(props: { t: Translate }): ReactNode;
export function LandingHexagon(props: { t: Translate }): ReactNode;
export function LandingHeroFlow(): ReactNode;                                     // 无 props，纯常量
export function LandingReveal(props: LandingRevealProps): ReactNode;
export function LandingBenchmarkPanel(props: LandingBenchmarkPanelProps): ReactNode;
export function LandingHexagonChart(props: LandingHexagonChartProps): ReactNode;
```

**DOM 契约**（测试与 CSS 依赖的属性）：

| 属性 | 取值 | 所在 |
| --- | --- | --- |
| `data-reveal` | `static` / `armed` / `shown` / `done` | `LandingReveal` 根节点 |
| `data-view` | `evolution` / `compare` | 基准面板根节点 |
| `data-stage` | `0` / `1` / `2` | 基准面板根节点 |
| `data-tone` | `base` / `ours` / `reference` / `competitor` | 每个条形 |
| CSS 变量 | `--reveal-delay`、`--bar-scale`、`--bar-origin`、`--bar-delay` | 揭示层 / 条形的内联 `style` |

---

## 7. 数据模型（Data model）

**数据库：无变化**（零新表、零迁移）。落地页不读库。

**内存中的形状：**

1. 基准数据：`BenchmarkModel` / `BenchmarkScore` / `BenchmarkSuite` / `BenchmarkProvenance`（§5.2.2），
   聚合为 `BenchmarkInput { suites, models, provenances }`。
2. 视图模型：`BenchmarkSection`（区块用）与 `BenchmarkPanelView`（孤岛用）（§5.2.5、§5.3.2）；`HeroChip { id, text }`。
3. 六边形：`HexagonAxis`（§5.4.1）与传给孤岛的 `HexagonAxisView`。
4. 常量：`ANCHORS`（5）、`HEXAGON_AXES`（6）、`HERO_FLOW`、`HERO_HUD`、`MIN_BENCHMARK_SUITES`、
   `MATCH_RATIO`、`NEAR_RATIO`、`HEXAGON_SCALE_MAX`、动效时长常量。`FACTS` / `CAPABILITIES` / `RSI_STEPS` /
   `RSI_PROMISES` / `QUICKSTART_SNIPPET` / `FOOTER_LINKS` / `CTA_*` / `PATHS` 不动。

**出处账本（产品负责人补录实测时才会出现的文件）**：`docs/benchmarks/<run-id>.md`，
每条得分一行 `` <suiteId> <modelId> <value> ``；由单元测试读取校验，页面运行时不读它。

**一致性约束**（全部由测试保证）：每个套题恰好一个 `base` / `ours` / `reference`；被引用的出处必须存在；
`measured` 的账本必须逐条包含对应得分行；`ours` 模型的 `name` 与 `base` 模型相同（同一个模型，状态不同）。

---
## 8. 文案（i18n 键全表）

规则回顾（E-3、E-12）：中文值必须含汉字且不等于英文值；占位符两种语言必须一致；键名匹配 `^landing\.[a-z][A-Za-z0-9.]*$`；
每个键必须在落地页源码里以 `'键名'` 字面量被引用。**新增 63 键，`landing` 命名空间从 83 键变为 146 键**（预算上调到 160）。

### 8.1 Hero（新增 11 键）

| 键 | 中文 | English |
| --- | --- | --- |
| `landing.hero.headline` | 把你的模型，进化成六边形战士 | Turn your model into an all-rounder |
| `landing.hero.stat.benchmarks` | {count} 项主流基准 · {verdict} | {count} mainstream benchmarks · {verdict} |
| `landing.hero.verdict.matches` | 追平 {reference} | on par with {reference} |
| `landing.hero.verdict.near` | 接近 {reference} | close to {reference} |
| `landing.hero.verdict.behind` | 对标 {reference} | benchmarked against {reference} |
| `landing.hero.stat.gain` | {model} 进化后平均提升 {gain} 分 | {model} gains {gain} points on average |
| `landing.hero.stat.edges` | {count} 项能力加持，没有短板 | {count} capability boosts, no weak side |
| `landing.hero.stat.selfHosted` | 单进程自托管，数据留在你的机器上 | Single process, self-hosted, your data stays on your machine |
| `landing.hero.stat.protocols` | Anthropic 与 OpenAI 双协议直连 | Speaks both the Anthropic and OpenAI protocols |
| `landing.hero.legend.route` | 一个请求进入，由目标池里的上游承接 | One request in, carried by an upstream from the target pool |
| `landing.hero.legend.loop` | 有一路折回：经验回流到下一次请求 | One path loops back: experience returns with the next request |

### 8.2 Hero（改值的既有键，2 键）

| 键 | 中文 | English |
| --- | --- | --- |
| `landing.hero.lead` | AragonRouter 是单进程自托管的 AI 网关。模型本来只会生成 Token；经过路由站的记忆、经验、反思、工具与流程加持，同一个模型在下一次请求里带着它们上场——这就是 RSI 进化。 | AragonRouter is a single-process, self-hosted AI gateway. A model only generates tokens; the gateway adds memory, experience, reflection, tools and a process, and the same model shows up with them on the next request. That is RSI Evolution. |
| `landing.hero.imageAlt` | 示意图：一块三/四视角的石墨板，一条翡翠绿通道从左侧进入，在中右侧的圆形机加工接合点分成三路，其中一路弯回板面上的一处铣削凹槽；光点沿通道流动 | Illustration: a graphite plate in three-quarter view; one jade-green channel enters from the left, meets a circular machined junction, and splits into three channels, one of which curves back into a milled well in the plate surface; pulses travel along the channels |

`landing.hero.title`（"RSI进化"）不再是 `h1`，但**保留**：它仍是 `#rsi` 的 `h2`、`meta.title` 与 HUD 卡上的徽标。
`landing.hero.chip` / `ctaPrimary` / `ctaSecondary` / `note` 不动。

### 8.3 页头（新增 2 键）

| 键 | 中文 | English |
| --- | --- | --- |
| `landing.nav.benchmarks` | 基准对比 | Benchmarks |
| `landing.nav.hexagon` | 六边形战士 | Hexagon |

### 8.4 基准对比区（新增 30 键）

| 键 | 中文 | English |
| --- | --- | --- |
| `landing.benchmarks.eyebrow` | 基准对比 | Benchmarks |
| `landing.benchmarks.title.matches` | {model} 进化后追平 {reference} | {model} matches {reference} after evolution |
| `landing.benchmarks.title.near` | {model} 进化后接近 {reference} | {model} comes close to {reference} after evolution |
| `landing.benchmarks.title.behind` | {model} 在主流基准上的进化前后 | {model} on mainstream benchmarks, before and after |
| `landing.benchmarks.lead` | 同一个模型、同一套题：原始模型的得分，与经过 RSI 进化聚合加持后的得分放在一起看。 | One model, the same suites: the stock score next to the score with RSI Evolution applied. |
| `landing.benchmarks.tabLabel` | 基准视图 | Benchmark view |
| `landing.benchmarks.tab.evolution` | 进化前后 | Before and after |
| `landing.benchmarks.tab.compare` | 横向对比 | Compare models |
| `landing.benchmarks.table.suite` | 基准 | Benchmark |
| `landing.benchmarks.table.score` | 得分 | Score |
| `landing.benchmarks.table.caption` | 各模型在主流基准上的得分，分数越高越好 | Scores of each model on mainstream benchmarks; higher is better |
| `landing.benchmarks.legend.base` | 原始模型 | Stock model |
| `landing.benchmarks.legend.ours` | RSI进化加持 | With RSI Evolution |
| `landing.benchmarks.legend.reference` | 参照 | Reference |
| `landing.benchmarks.legend.competitor` | 其他主流模型 | Other mainstream models |
| `landing.benchmarks.evolution.before` | 进化前 | Stock |
| `landing.benchmarks.evolution.after` | 进化后 | Evolved |
| `landing.benchmarks.evolution.gain` | 提升 {gain} 分 | up {gain} pts |
| `landing.benchmarks.evolution.reference` | 参照 {reference}：{score} | Reference {reference}: {score} |
| `landing.benchmarks.evolution.caption` | {model} 在每项基准上的进化前后得分；竖线是 {reference} 的得分。 | {model} before and after evolution on each suite; the vertical line is the score of {reference}. |
| `landing.benchmarks.evolution.summary` | {suite}：进化前 {before}，进化后 {after}，{reference} | {suite}: stock {before}, evolved {after}, {reference} |
| `landing.benchmarks.replay` | 重播动画 | Replay animation |
| `landing.benchmarks.delta` | 距参照 {delta} 分 | {delta} pts from the reference |
| `landing.benchmarks.badge.measured` | 实测 | Measured |
| `landing.benchmarks.badge.illustrative` | 示意数据 | Illustrative |
| `landing.benchmarks.method.title` | 这些分数怎么来的 | Where these scores come from |
| `landing.benchmarks.method.measured` | {date} 实测，{harness}，每项基准 {samples} 次运行。 | Measured on {date} with {harness}, {samples} runs per suite. |
| `landing.benchmarks.method.illustrative` | 页面上的数值用于展示版式，不是实测结果；录入实测数据后这句话会自动消失。 | The numbers on this page show the layout and are not measured results; this note disappears by itself once measured data is recorded. |
| `landing.benchmarks.trademark` | 基准名称与第三方模型名称归其各自所有者所有，此处仅用于标识比较对象。 | Benchmark and third-party model names belong to their respective owners and are used only to identify what is being compared. |
| `landing.benchmarks.cta` | 在自己的上游上试一次 | Try it on your own upstreams |

`delta` 的 `{delta}` 是带符号的 ASCII 字符串（`+3.5` / `-3.5`），由 `formatSigned` 产生；`gain` 的 `{gain}` 恒为正数（`15.5`）。

### 8.5 六边形区（新增 20 键）

| 键 | 中文 | English |
| --- | --- | --- |
| `landing.hexagon.eyebrow` | 六边形战士 | Hexagon |
| `landing.hexagon.title` | 模型本来只会生成 Token | A model only generates tokens |
| `landing.hexagon.lead` | LLM 的原生能力只有一样：把上文的续写出来。路由站在它的每一次调用里补上另外五边——不是换一个更强的模型，而是让同一个模型带着记忆、经验、反思、工具与流程上场。 | An LLM has one native ability: continuing the text. On every call the gateway adds the other five sides - not a stronger model, but the same model showing up with memory, experience, reflection, tools and a process. |
| `landing.hexagon.edge.generation.name` | 生成 | Generation |
| `landing.hexagon.edge.generation.fact` | 模型自带：理解与续写 Token。 | The model's own: understanding and generating tokens. |
| `landing.hexagon.edge.memory.name` | 记忆 | Memory |
| `landing.hexagon.edge.memory.fact` | 你要它记的、以及它判断值得记的，按相关度回到上下文。 | What you ask it to keep - and what it judges worth keeping - returns to the context by relevance. |
| `landing.hexagon.edge.experience.name` | 经验 | Experience |
| `landing.hexagon.edge.experience.fact` | 反复有效的做法沉淀成基因；平台技能以卡片随每一次调用送达。 | Approaches that keep working become genes; platform skills arrive as cards on every call. |
| `landing.hexagon.edge.reflection.name` | 反思 | Reflection |
| `landing.hexagon.edge.reflection.fact` | 快速模型回看最近几轮，下一轮带上纠偏建议。 | A fast model reviews the last turns, and the next one carries a course correction. |
| `landing.hexagon.edge.tools.name` | 工具 | Tools |
| `landing.hexagon.edge.tools.fact` | 画图、视频、配音与素材检索：路由站告诉 Agent 怎么调、结果怎么取。 | Images, video, speech and asset search: the gateway tells the agent how to call them and collect the result. |
| `landing.hexagon.edge.workflow.name` | 流程 | Workflow |
| `landing.hexagon.edge.workflow.fact` | 图工作流按任务自动触发，把多步流程一步步带进对话。 | Graph workflows trigger on the task and walk a multi-step process through the conversation. |
| `landing.hexagon.chart.label` | 能力覆盖图 | Capability coverage |
| `landing.hexagon.chart.caption` | 能力覆盖示意：面积表示路由站为这个模型提供了哪些机制，不是性能分数。 | A coverage schematic: the area shows which mechanisms the gateway provides for the model, not a performance score. |
| `landing.hexagon.before` | 只会续写 | Tokens only |
| `landing.hexagon.after` | 六边形战士 | No weak side |
| `landing.hexagon.illustration.alt` | 示意图：左侧是一块只在一条边上嵌着翡翠绿线的六边形石墨块，中间是带绿色机加工接合点的六边形插座，右侧是六条边都嵌着翡翠绿的成型六边形 | Illustration: on the left a hexagonal graphite block with a jade line on a single edge, in the middle a hexagonal socket with a jade machined junction, on the right the finished hexagon with all six edges inlaid with jade |

六边形区**复用**（不新增）的键：`landing.benchmarks.legend.base` / `.ours`（雷达的两个按钮与插图下方的中间一格）。

### 8.6 刻意不写的文案

- `meta.description` 不提基准与分数：它没有出处，而且会被搜索引擎原样摘录。
- 不出现"全球第一""碾压""领先所有模型"这类无法由数据推导的比较级。
- 不使用任何第三方厂商的 logo；第三方模型只以文字名称出现，并配 §8.4 的商标说明。

---

## 9. 文件 / 模块变更计划

### 9.1 新增（源码，11 个）

| 文件 | 意图（一行） |
| --- | --- |
| `src/components/landing/landing-benchmarks.ts` | 基准数据与出处记录（§5.2.3），`MIN_BENCHMARK_SUITES` |
| `src/components/landing/landing-benchmark-math.ts` | 条长 / 增益 / 参照比 / 结论档位 / 发布状态 / 校验（§5.2.4） |
| `src/components/landing/landing-benchmark-view.ts` | `buildBenchmarkSection` 与 `selectHeroChips`：出处闸门唯一的落点（§5.2.5） |
| `src/components/landing/landing-motion.ts` | 动效算术：缓动、补间、`tween`、雷达几何、入场常量（§5.4.3、§6） |
| `src/components/landing/use-landing-motion.ts` | `useLandingEntrance` / `useCountUp` 两个 hook（无 `'use client'`） |
| `src/components/landing/LandingReveal.tsx` | 客户端孤岛：滚动揭示（§5.6.3） |
| `src/components/landing/LandingBenchmarkPanel.tsx` | 客户端孤岛：标签页 + 进化前后图 + 横向对比表 + 状态机（§5.3.2） |
| `src/components/landing/LandingBenchmarks.tsx` | `#benchmarks` 区块外壳：标题（由数据定）、徽标、出处说明、CTA（§5.3.1） |
| `src/components/landing/LandingHexagonChart.tsx` | 客户端孤岛：六边形雷达与双向切换（§5.4.3） |
| `src/components/landing/LandingHexagon.tsx` | `#hexagon` 区块外壳：三联插图、说明格、雷达卡、六张卡片（§5.4.2） |
| `src/components/landing/LandingHeroFlow.tsx` | Hero 的 SVG 叠层：四条路径 + 接合点脉冲（§5.5.3） |

### 9.2 修改（源码，13 个）

| 文件 | 意图（一行） |
| --- | --- |
| `src/app/page.tsx` | 按 §4.1 的顺序组合 10 个组件；`generateMetadata` 不动 |
| `src/components/landing/landing-content.ts` | `ANCHORS` 改 5 项并扩 `LandingAnchor.id` 联合类型；新增 `HexagonAxis` 接口、`HEXAGON_AXES`、`HEXAGON_SCALE_MAX`、`HERO_FLOW`、`HERO_HUD`；文件头注释里"十八个图标"的说法改为"`nav.ts` 已 import 的图标"（现在是 20 个，测试动态读取） |
| `src/components/landing/LandingHeader.tsx` | 锚点行并入主行的断点 `md:` → `xl:`；文件头注释补一句原因 |
| `src/components/landing/LandingHero.tsx` | 新 `h1`、导语、数据胶囊、舞台容器、叠层、HUD、图例、入场关键帧（§5.5.4） |
| `src/components/landing/LandingPlatform.tsx` | 六张卡片错落揭示（§5.7） |
| `src/components/landing/LandingRsi.tsx` | 四步与四条承诺揭示；粘性插图不包揭示层 |
| `src/components/landing/LandingProof.tsx` | 两层揭示；重写第 9–10 行注释 |
| `src/components/landing/LandingQuickStart.tsx` | 两层揭示；注释里"页面唯一的客户端组件"改为"页面原有的客户端组件" |
| `src/components/landing/LandingClosing.tsx` | 文案块一层揭示（三处被钉死的类名不动） |
| `src/i18n/messages/en/landing.ts` | 新增 63 键 + 改 2 个值；文件头注释的键数说明同步 |
| `src/i18n/messages/zh-CN/landing.ts` | 同上（中文值） |
| `tailwind.config.ts` | `ease-reveal`、4 组关键帧、4 条 `animate-*`（只增不改，§5.6.1） |
| `src/app/globals.css` | `.landing-reveal` 两个状态、`.landing-bar` 与 `[data-stage]` 规则（§5.6.2、§5.3.2）；**不出现 `@keyframes`** |

### 9.3 资产与流水线（6 个）

| 文件 | 意图（一行） |
| --- | --- |
| `design/ai/landing-forge-v1.txt` | 生图提示词（附录 C，全文提交） |
| `design/ai/landing-forge-v1.png` | 2560×1280 母版（codex CLI 内置生图工具生成） |
| `design/build-landing-assets.py` | `ASSETS` 增两行；`render_illustration` 增比例断言；头注释清单更新 |
| `public/landing/rsi-forge.png` | 1600×800 深色板，≤ 220 KB |
| `public/landing/rsi-forge-on-light.png` | 1600×800 浅色板，≤ 220 KB |
| `public/landing/CREDITS.md` | 补这幅图的出处段（工具、日期、提示词路径、无版本号） |

### 9.4 测试（8 个：5 改 3 新）

| 文件 | 意图（一行） |
| --- | --- |
| `tests/unit/landing/structure.test.ts` | 改 AC-107 / 109 / 110 / 121 / 123；新增 AC-132（静态部分）、135、138、139（静态部分）、140 |
| `tests/unit/landing/copy.test.ts` | AC-113 改为 146 键 / ≤ 160（AC-141） |
| `tests/unit/landing/route.test.ts` | AC-106 组件清单加两个（AC-143） |
| `tests/unit/landing/assets.test.ts` | 预算表、尺寸行、色板行各加两行；总重断言拆两条；新增叠层坐标落点检查（AC-139） |
| `tests/unit/landing/contrast.test.ts` | 新增 6 对图形颜色对比（AC-142） |
| `tests/unit/landing/benchmarks.test.ts` | **新**：AC-129 / 130 / 131 / 132 / 133 / 136（数据部分） |
| `tests/unit/landing/motion.test.ts` | **新**：AC-136（几何）/ 137 |
| `tests/ui/landing-showcase.test.tsx` | **新**：四个孤岛的 `renderToStaticMarkup` 断言（AC-134 / 136 / 138 的渲染部分） |

`tests/unit/landing/locale-action.test.ts` 与 `readme.test.ts` 不改（后者现有 4 条断言继续成立）。

### 9.5 文档与证据（4 个）

| 文件 | 意图（一行） |
| --- | --- |
| `README.md` | §19 全节改写为 10 个区块 / 146 键 / 动效系统 / 10 个位图；§12 里"七个位图"的旧句子改正 |
| `docs/plans/landing-benchmark-rsi-redesign/verify/walkthrough.md` | **新**：走查记录（§11） |
| `docs/plans/landing-benchmark-rsi-redesign/verify/*.png` | **新**：截图矩阵（§11） |
| `docs/plans/landing-benchmark-rsi-redesign/tools/measure_channels.py` | 已随本设计创建；`--verify-paths` 复核叠层坐标（33/33） |
| `docs/plans/landing-benchmark-rsi-redesign/tools/contrast_pairs.py` | 已随本设计创建；复算 AC-142 的 8 对对比度 |

### 9.6 明确不动

`LandingFooter.tsx`、`ThemedImage.tsx`、`src/i18n/locale-action.ts`、`src/i18n/types.ts`、`src/components/ui/**`、
`src/components/brand/**`、`next.config.ts`、`package.json`（零新依赖）、`.claude-index/**`（索引 regenerated 由项目负责人另行安排）。

---

## 10. 测试与验收标准（Testing & acceptance criteria）

AC 编号接续既有的 AC-128。每一条都写明"怎么验"，没有可执行检查的条目不配当验收标准。

### 10.1 基准数据与出处闸门

| AC | 陈述 | 怎么验 |
| --- | --- | --- |
| **AC-129** | 基准数据合法 | `tests/unit/landing/benchmarks.test.ts`：`validateBenchmarks(v1)` 返回 `[]`；逐一变异（删掉参照 / 得分 `101` / 重复 id / `measured` 无账本）各返回非空且消息点名问题 |
| **AC-130** | 出处状态由被引用的记录决定 | 同文件：v1 → `illustrative`；合成"全部 measured" → `measured`；"measured 里混一条 illustrative" → `illustrative`。对每条 `measured` 记录：`evidence` 文件存在，且每个引用它的得分在文件里有 `<suiteId> <modelId> <value>` 行 |
| **AC-131** | 标题结论由数据计算 | 同文件：`verdictOf(v1)` 为 `near`；把 `ours` 全部乘 0.85 → `behind`；把 `ours` 设为 `reference` 的 0.99 倍 → `matches`；`meanGain(v1).toFixed(1) === '14.7'` |
| **AC-132** | 披露不能被组件绕过 | ① `buildBenchmarkSection(v1, t)` 的 `badgeKey` / `methodKey` 是两个 `illustrative` 键，measured 输入是两个 `measured` 键；② 结构测试：`LandingBenchmarks.tsx` 含 `t(section.badgeKey)` 与 `t(section.methodKey, section.methodParams)`，且**不含**那四个键名的字面量；四个字面量只出现在 `landing-benchmark-view.ts` |
| **AC-133** | 首屏胶囊随发布状态切换 | 同文件：`selectHeroChips(v1, 6, t)` 返回 3 个胶囊，文本依次等于 `edges` / `protocols` / `selfHosted` 三键的填充结果，不含任何得分或增益数字；measured 输入返回 3 个胶囊，依次含套题数（"5"）、`+14.7`、边数（"6"） |

### 10.2 基准面板与六边形

| AC | 陈述 | 怎么验 |
| --- | --- | --- |
| **AC-134** | 面板结构可访问且首屏即终态 | `tests/ui/landing-showcase.test.tsx` 渲染 `LandingBenchmarkPanel`：含 `role="tablist"` 与两个 `role="tab"`；根节点 `data-view="evolution"` 且 `data-stage="2"`；`77.5` 出现且只出现一次；图形容器带 `aria-hidden="true"`；`sr-only` 摘要存在；两个增益徽标文本（`提升 15.5 分` 之类）存在 |
| **AC-135** | 动画时序的常量与 CSS 一致 | 结构测试：`LandingBenchmarkPanel.tsx` 含 `STAGE_ONE_AFTER_MS = 30`、`STAGE_TWO_AFTER_MS = 420`、`SETTLE_AFTER_MS = 1300`；`globals.css` 含 `[data-stage='0'] .landing-bar` 与 `[data-view='evolution'][data-stage='1'] .landing-bar[data-tone='ours']` |
| **AC-136** | 六边形覆盖图 | 单元：`HEXAGON_AXES` 恰 6 条、id 唯一、`base` / `boosted` 均在 `[0, 5]`、`generation` 的 `base === boosted`、其余五条 `boosted === 5`；`radarVertex(0, 6, 5)` 为 `(200, 48)`、`radarVertex(3, 6, 5)` 为 `(200, 264)`；`radarLabelAnchor(0..5, 6)` 为 `middle,start,start,middle,end,end`；`radarPoints([5,5,5,5,5,5])` 含 6 个点。渲染：进化后多边形的 `points` 等于 `radarPoints([5,5,5,5,5,5])`；两个按钮 `aria-pressed` 分别为 `"true"`（进化后）与 `"false"`；`role="img"` 存在 |

### 10.3 动效系统

| AC | 陈述 | 怎么验 |
| --- | --- | --- |
| **AC-137** | 动效算术正确且可取消 | `tests/unit/landing/motion.test.ts`：`easeOutCubic(0) = 0`、`(1) = 1`、在 `[0,1]` 单调不减；`lerp(1, 5, 0.5) = 3`；`interpolateValues([1,1],[5,5],0.5)` 为 `[3,3]`；`tween` 配手动时钟：第 0 帧回调 `0`、第 100ms 帧回调 `lerp(0,10,easeOutCubic(0.5))`、第 200ms 帧回调 `10` 且 `onDone` 恰一次；`cancel()` 之后推进时钟不再回调 |
| **AC-138** | 滚动揭示的三条不变量 | ① 渲染：`LandingReveal` 的静态标记是 `data-reveal="static"`（HTML 里不存在 `armed`）；② 结构测试：`use-landing-motion.ts` 的 effect 里 `prefersReducedMotion(window)` 与 `ENTRANCE_LINE_RATIO` 两道早返回都在 `setArmed(true)` 之前，且相交回调里有 `observer.disconnect()`；③ `globals.css` 含 `.landing-reveal[data-reveal='armed']` 与 `'shown'` 两条规则 |
| **AC-139** | Hero 叠层落在通道上 | ① `assets.test.ts`：按 `tools/measure_channels.py --verify-paths` 同样的 33 个采样点，`public/landing/hero-rsi.png` 对应像素全部是翡翠绿（`g > 120 && g - r > 45 && g - b > 20`）；② 结构测试：`LandingHeroFlow.tsx` 恰有 4 个 `<path`，每个都带 `pathLength={1}` 与 `strokeDasharray="0.08 1"`，`d` 依次取自 `HERO_FLOW` 的四个字段；所有描边都是 `stroke-on-brand`；`animate-packet-in` 出现 1 次、`animate-packet-out` 3 次、`animate-junction-pulse` 1 次，且三个类名不出现在别的文件 |

### 10.4 既有契约的改写与保留

| AC | 陈述 | 怎么验 |
| --- | --- | --- |
| **AC-140** | 客户端孤岛白名单（改写 AC-107） | `structure.test.ts`：含 `'use client'` 的落地页文件**恰好**是 `LandingBenchmarkPanel.tsx` / `LandingHexagonChart.tsx` / `LandingReveal.tsx`，`page.tsx` 不含；落地页文件 import 的客户端模块**恰好**是 `CopyButton.tsx` / `LandingBenchmarkPanel.tsx` / `LandingHexagonChart.tsx` / `LandingReveal.tsx` / `Tabs.tsx`（排序后比较） |
| **AC-141** | 键数与无死文案（改写 AC-113） | `copy.test.ts`：`KEYS.length === 146` 且 `≤ 160`；AC-114 / 115 原样保留并通过 |
| **AC-142** | 新增图形颜色达到对比要求 | `contrast.test.ts` 新增 8 对（数值由 `tools/contrast_pairs.py` 复算）。图形 6 对，每对 ≥ 3:1 并钉住期望值：深 / 浅 `muted on surface`（原始与竞品条形，**5.54 / 5.02**）、深 / 浅 `text on surface`（参照条与参照竖线，**15.31 / 16.39**）、深 / 浅 `brand on surface-2`（`ours` 列底色上的进化后条形，**8.26 / 5.16**）。文字 2 对，每对 ≥ 4.5:1：深 / 浅 `muted on surface-2`（"示意数据"徽标，**5.10 / 4.72**）。条形轨道（`surface-2` 或 `border`）与底色只有约 1.1:1，这是有意的：轨道是"剩余部分"的暗示，不承载信息，属于 WCAG 1.4.11 的豁免项，不进这张表 |
| **AC-143** | 页面组合与锚点（改写 AC-106 / AC-110） | `route.test.ts`：`page.tsx` 含 10 个 `<Component t={t} />`；`structure.test.ts`：`ANCHORS` 的 id 依次为 `benchmarks, hexagon, rsi, platform, quickstart`，五个 section 文件都含 `id="…"`、`aria-labelledby="…-title"` 与 `scroll-mt-28` |
| **AC-121′** | 动效类白名单（改写 AC-121） | `structure.test.ts`：落地页里出现的 `animate-*` 类 ∈ {`animate-fade-in`, `animate-rise-in`, `animate-packet-in`, `animate-packet-out`, `animate-junction-pulse`}；`animate-packet-*` 与 `animate-junction-pulse` 只在 `LandingHeroFlow.tsx`；`animate-rise-in` 不在 `LandingReveal.tsx`；`globals.css` 仍不含 `@keyframes`；`tailwind.config.ts` 含 `packet-in` / `packet-out` / `junction-pulse` / `rise-in` 四组关键帧 |
| **AC-144** | 无字面色值 | `structure.test.ts` 新增：剥离注释后，落地页源码里不匹配 `/#[0-9a-fA-F]{3,8}\b/`（新 SVG 与内联样式只许用令牌） |

保留并必须继续通过的既有断言：AC-108（零数据访问、唯一的 `/api/` 字面量）、AC-109（标题层级，新增两个 `h2`）、
AC-111 / 112（链接可解析、无第三方 URL）、AC-118（四个数字与代码一致）、AC-119（图标）、AC-122（令牌透明度写法）、
AC-123（CTA 高度；新增"基准区用一次 `CTA_SECONDARY`"）、AC-124（令牌对比度）、AC-125（320px 不横滚）、AC-126 / 127 / 128、
AC-120 / 122′（位图契约）。

### 10.5 需要跑起来才能验的

| AC | 陈述 | 怎么验 |
| --- | --- | --- |
| **AC-145** | 体积预算 | `walkthrough.md` A 部分记录：`/` 的 First Load JS 相对基线的增量 ≤ 20 KB（gzip，`next build` 输出）；`python design/build-landing-assets.py --check-only` 输出 `all 10 landing assets satisfy the contract`；首屏图片合计 < 400 KB、位图总重 < 1536 KB |
| **AC-146** | 端到端走查 | `walkthrough.md` C 部分 + 截图矩阵（§11）：5 个宽度、2 主题 × 2 语言、减弱动效、禁用 JS、键盘走查，逐项写"看什么、看到什么算过、实际结果" |
| **AC-147** | 文档同步 | `README.md` §19 写明 10 个区块、146 键、动效系统与 10 个位图；`CREDITS.md` 有新图出处段；`tests/unit/landing/readme.test.ts` 继续通过 |

### 10.6 完成的定义（全部满足才算完成）

```bat
npm test
npx vitest run --config tests/ui/vitest.config.ts
npm run typecheck
python design/build-landing-assets.py --check-only
npm run build
```

1. 前四条全绿；`npm run build` 成功且 `/` 的 First Load JS 增量 ≤ 20 KB。
2. §9 列出的文件全部到位；`git status --short` 里**没有**计划之外的改动（`public/landing/` 下只应出现两个新位图，既有 8 个不变）。
3. §11 的截图矩阵与 `walkthrough.md` 已提交。
4. §10.1–10.4 的每一条 AC 都能在测试输出里指名道姓地找到。

---
> **v2（计划评审后的修订，在本文件就地生效）**：§0–§10 是 v1 的设计；产品负责人在计划评审时拍板了 §14 的
> 五条决定，§15 逐条记录 v2 相对 v1 改了什么。两者冲突时以 §14 / §15 为准；v1 的正文保留不删，
> 这样「为什么改」与「原来怎么想」都查得到。文档状态：**已评审，实施中**。

## 11. 验收与走查计划

证据分三层，与上一轮 `docs/plans/landing-visual-refresh/verify/walkthrough.md` 同一体例：

| 层 | 内容 | 落点 |
| --- | --- | --- |
| A 可复跑的数值 | 五条闸门的命令与输出、`/` 的 First Load JS 相对基线的增量、位图尺寸与字节 | `verify/walkthrough.md` A 部分 |
| B 源码级 | §10 的 AC 在哪条测试里、用例名 | 同上 B 部分 |
| C 人工走查 | 截图矩阵 + 清单，每项写「看什么 / 看到什么算过 / 实际结果」 | 同上 C 部分 + `verify/*.png` |

**截图矩阵**：宽度 320 / 390 / 768 / 1024 / 1440 × 主题 深 / 浅 × 语言 中 / 英。逐项：

1. 首屏：入场序列结束后与截图一致；浅色主题下深色舞台不刺眼，HUD 与边框对比达标；
2. 基准区：滚入时连线从原始点长到进化后点，数字计数；390px 下每行不溢出；
3. 六边形区：三联图三段可读，三个说明格与三联等分对齐；雷达展开，两个按钮可双向切换；
4. RSI 四步依次出现；粘性插图在桌面滚读时保持在视口；
5. 页头：五个宽度下锚点与 CTA 都可达，`<1280px` 时锚点在第二行；
6. 减弱动效（`prefers-reduced-motion: reduce`）：无任何滚动揭示，图表与雷达直接是终态；
7. 禁用 JavaScript：全部内容可见，数字为终值，语言切换仍可用；
8. 键盘：Tab 顺序合理，焦点环可见，切换按钮与重播按钮可触达；
9. 320px 不横向滚动。

## 12. 风险与应对

| 风险 | 应对 |
| --- | --- |
| codex 内置生图不可用或登录态失效 | 没有 API Key 兜底，也不改用 SVG / 代码画图；同一命令原样重试一次，仍失败则停下报告，页面其余部分照常推进 |
| 渲染图带入杂色或烤入文字 | 流水线「色相带投影」把杂色压成中性灰；文字只能靠目检，每张至多重生 2 次；三联图仍不过就不发布位图（雷达 + 六条边已讲清含义），首屏仍不过就保留现有石墨板 |
| 3D 渲染的 PNG 熵高，超字节预算 | 先按亮度量化压熵；仍超则改 JPEG，此时色相带契约只由 Python 闸门把关，Node 只验尺寸与字节 |
| 三个孤岛抬高首屏 JS | 预算 ≤ 20 KB（gzip）；超了就把六边形雷达并入基准图孤岛或去掉重播 |
| 示意分数被读成实测 | 标题与徽标只由数据算出、披露无条件渲染、首屏不出现任何未实测数字、竞品保持中性占位名 |
| 既有测试钉死大量源码字符串 | 每一步结构性改动同步骤改测试；三条闸门最后统一跑 |
| 浅色主题下首屏是深色舞台 | 走查矩阵必含浅色首屏截图 |
| 退役旧首屏板动到资产流水线 | 收尾带与分享卡继续从 `landing-hero-v2.png` 裁切，重建后 `git status` 核对逐字节不变 |

## 13. 不做什么

- 不加滚动进度条、视差、打字机、轮播、页头滚动态、飘浮粒子——它们不解释任何产品机制。
- 零新依赖、零新路由、零新表、零新环境变量；页面仍然零数据访问、零第三方请求。
- 不使用第三方厂商 logo；第三方模型只以文字名称出现并配商标说明。
- 渲染图不出 `@2x`、不做浅色板（深色舞台在两种主题下共用）；扁平插画的浅色板机制只留给 `rsi-loop`。
- `meta.description` 不提基准与分数；不做 JSON-LD、不加 `<link rel=preload>`、不做 CMS 与埋点（沿用 README §19.4）。
- 不提交 git、不部署：本轮只改工作区并留证。

## 14. 决定记录（产品负责人拍板）

| # | 问题 | 决定 | 后果 |
| --- | --- | --- | --- |
| D-1 | 基准分数从哪里来 | **示意数据 + 显著披露**。仓库里没有任何实测记录 | §5.2 的数据层、出处闸门与账本流程原样保留；v1 数值全部指向 `illustrative`，页面带「示意数据」徽标与说明；补录实测后徽标自动切换 |
| D-2 | 横向对比里列哪些主流模型 | **中性占位名**。「主流模型 A / B」，不把未实测的数字挂在真实产品名上 | 只有 `deepseek-flash`（进化前 / 后）与参照 `Claude Opus 5.5` 用真实名称 |
| D-3 | 首屏主视觉 | **重画**：石墨 × 翡翠的 3D 渲染 + 入场动效（推翻 v1 的「不重画」） | 见 §15.3 |
| D-4 | 「六边形战士」说明图的风格 | **石墨 × 翡翠 · 六边形三联**（v1 的抽象三联方向被确认），但由扁平双色改为 3D 渲染 | 新增「色相带」资产契约（§15.2），取代该图的色线契约 |
| D-5 | 基准出处是否可点击 | 维持 v1：`evidence` 只写仓库相对路径，不放开第三方 URL | — |

## 15. v2 相对 v1 的修正

### 15.1 基准面板：一张哑铃图 + 一张分数表（取代「标签页 + 条形图」）

v1 的面板有两个视图（进化前后条形 / 横向对比表）与一个三段状态机。v2 改成**一张图讲两个故事**：
每套题一行，原始模型实心点 — 连线 — 进化后实心点；参照模型是一根竖刻度线，其他主流模型是空心点。
「相对原始模型涨了多少」看连线长度，「离参照还有多远」看进化后点与刻度线的距离，不需要切换视图。

- 精确分数放进图下的**语义表格**（`<table>`，进化后一列着色），图形容器 `aria-hidden`，每行另有 `sr-only` 摘要。
- 横轴从数据算出（`axisMin` 取不低于 0 的「漂亮」下限，`axisMax` 取套题上限），刻度每 10 分一根，**轴起点写在图上**。
- 动效：入场时连线从原始点长到进化后点（700ms，逐行错开 60ms）→ 进化后点与增益徽标淡入、数字计数（900ms）→
  参照刻度与其他模型点淡入。服务端渲染即终态（`data-stage="2"`）；减弱动效下入场不播；可重播。
- 客户端孤岛由 `LandingBenchmarkPanel.tsx` 改名为 `LandingBenchmarkChart.tsx`，不再使用 `Tabs`。

### 15.2 渲染图与「色相带」契约

v1 要求所有位图逐像素落在「底色 → 品牌色」色线上，这只能得到扁平双色图。v2 的两张新图是 3D 渲染，契约换成：

| 项 | 规则 |
| --- | --- |
| 尺寸与容器 | 精确尺寸、8-bit 真彩 PNG、非交错 |
| 对缝 | 四角与四边中点恰好 `#121212`（`flatten_field_soft` 把渲染图的近黑颗粒场软压成页面底色：亮度 ≤18 压平、≥22 保留、之间渐变，带彩像素一律保留。阈值是量出来的：颗粒在 13–16，石墨板最暗的面在 24–29——第一版取 26 把首屏六边形的下半张脸压没了） |
| 颜色 | 每个像素要么**灰**（通道极差 ≤ 6，任意明度——石墨的高光与阴影都在这里；用极差而不是 HSV 饱和度，是因为近黑处 `(6,7,6)` 是舍入噪声却读作饱和度 0.14），要么落在**翡翠色相带**（色相 140°–165°，品牌绿 `#3ecf8e` 在 153°） |
| 执行者 | `design/build-landing-assets.py` 的 `render_rendered()`：LANCZOS 重采样 → 色相带投影（绿色家族夹进 147°–158°，极差 < 12 的淡彩直接转灰，其余像素按亮度转纯灰）→ 软压场 → 选择性中值去颗粒（只动邻域本来就平的灰面，翡翠与任何边缘不动）→ 清扫个别舍入出带的像素；`tests/unit/landing/assets.test.ts` 用同一规则独立复算 |
| 体积 | 不压缩时每张约 520 KB，颗粒占了大头；两步压下来是 241 KB / 283 KB。量化调色板与 JPEG 都试过：前者几乎无效（熵在空间噪声里），后者只有约 60 KB 但 Node 侧无法独立复算色相带，所以保留 PNG |
| 文字 | 机器管不住灰色字形，靠目检并留档（与 v1 相同） |

发布：`public/landing/hero-evolution.png`（1536×960，≤ 300 KB）、`public/landing/rsi-forge.png`（1600×800，≤ 300 KB）。
母版与提示词成对提交：`design/ai/landing-hero-v3.{png,txt}`、`design/ai/landing-forge-v1.{png,txt}`。
母版是内置生图工具的**原生渲染**（1586×992 / 1774×887），不是提示词里要的 2560 宽——放大不增加细节，只会掩盖哪些像素是模型真正画出来的。
四个扁平首屏板（`hero-rsi*.png`）退役；收尾带与分享卡继续从 `landing-hero-v2.png` 裁切，逐字节不变。

### 15.3 首屏：重画，但不做像素对齐的叠层

- 左栏：`h1`「把你的模型，进化成六边形战士」+ 既有 tagline；导语；两个 CTA；一行说明。**取消** v1 的状态芯片与三个数据胶囊
  （未实测时没有值得放进首屏的数字；实测后数字也只出现在 `#benchmarks`）。
- 右栏：带边框的深色舞台（新渲染图，深浅主题共用），品牌色光晕缓慢呼吸，右下 HUD 小卡（协议字符串与样例值）。
- 动效：文案依次上浮淡入（`animate-rise-in`，60–210ms 错开），`h1` 与主视觉只淡入。v1 的「光点沿通道流动」依赖对旧位图的逐列测量，
  新图不沿用；可选增强是由流水线派生「高亮孪生图」+ CSS 遮罩，让一道光扫过翡翠嵌线（体积允许时才做）。
- 因此不新增 `LandingHeroFlow.tsx`，`HERO_FLOW` 常量与 AC-139 的旧定义作废。

### 15.4 去模板味

- 删除每节标题上方的 `label-caps` 小标签（`landing.{platform,rsi,proof,quickstart}.eyebrow` 四个键下线，新区块不加）：
  页头锚点已经说明「这是哪一节」。
- 平台六张卡的 `01`–`06` 编号下线（它们不是序列）；RSI 四步与接入三步是序列，编号保留。
- 六条能力边用发丝线分隔的 3×2 列表，不再做成六张同款卡片；HUD 里的状态与耗时分两行，不用中点串联。

### 15.5 文件与 AC 的对应变化

| v1 | v2 |
| --- | --- |
| `LandingBenchmarkPanel.tsx`、`LandingHeroFlow.tsx` | `LandingBenchmarkChart.tsx`（孤岛）；无 `LandingHeroFlow` |
| AC-134 / 135（面板结构、时序常量） | 改为哑铃图：`data-stage="2"` 为服务端初态、每个分数在表格里恰好出现一次、`LINK_MS = 700` / `STAGGER_MS = 60` / `COUNT_UP_MS = 900` 与 CSS 时长一致 |
| AC-139（叠层落在通道上） | 改为渲染图的色相带契约（§15.2） |
| AC-140 的客户端导入清单 | `CopyButton.tsx` + 三个孤岛；不再有 `Tabs.tsx` |
| AC-121′ 的动效类白名单 | `animate-fade-in`、`animate-rise-in`、`animate-breathe` |
| 资产预算 | 位图总数与总重以 `assets.test.ts` 的预算表为准（< 1.5 MB），首屏不再区分深浅板 |

其余 AC（129–133、136–138、141–148 当中未被上表点名的）按 v1 原文执行。
