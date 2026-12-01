# 落地页二次大改：机器人战士母版 · 文案重写 · 顶级动效（landing-warrior-transformation）

> 本文件是本轮需求（"落地页图片与图表要有 candidates 那种『卡通机器人 → 战斗武装机器人』的表达，
> 文案要书面但说人话、对标 Supabase 顶级产品页，动效要顶级"）的**唯一设计文档**。
>
> **文档版本：v2** · 状态：已评审（有条件通过）· 日期：2026-11-30（v2 = v1 经设计评审后修订）
>
> 交付物：`/`（`src/app/page.tsx` + `src/components/landing/**` + `public/landing/**`）。
> 本文档**只做设计，不含实现代码**；文中的代码块是**契约**（类型、类名、断言、提示词），
> 实现节点照抄即可，不需要再做决定。
>
> 与历史文档的关系：上一轮的 `docs/plans/landing-benchmark-rsi-redesign/spec.md`（v2）已经落地并提交，
> 它建立的**基准数据闸门、出处披露、双主题投影、零新增依赖、无 JS 可读**等纪律**全部继续有效**，本文不复述、只引用。
> 本轮**只改三件事**：主视觉美术（抽象六边形 → 机器人战士）、页面文案（重写而非补丁）、动效与节奏。
> 本轮**不动**基准数据层、出处闸门、雷达图几何、i18n 机制、主题机制。

---

## 评审记录（Review Notes · v1 → v2）

> 评审人角色：Anthropic 工程团队资深评审。评审方式：逐章对照**当前工作树**复核事实，不依赖文档自述。
> 复核命令：字典键集合、`tailwind.config.ts` 的 keyframes/animation 清单、`assets.test.ts` / `structure.test.ts` / `copy.test.ts` / `readme.test.ts` 的断言原文、
> `public/landing/*` 实测字节、`globals.css` 的 reduced-motion 规则、`design/build-landing-assets.py` 的 `ASSETS` 与 `render_rendered`。
> 结论：**v1 的工程纪律与资产策略是正确的，且多处数字经复核完全准确**（见 R-0）；但**文案键表存在 3 处必然触发红灯的自相矛盾**，
> 以及 7 处边界缺失。P0 与 P1 已在 v2 正文中**逐条修改**，修改位置在下方表格「处理」列标注。

### 严重度定义

| 级别 | 含义 |
| --- | --- |
| **P0** | 按 v1 实施**一定**导致既有测试变红或键数断言失败。不修不能开工。 |
| **P1** | 会导致返工、留下失效护栏、或让验收标准无法被真正验证。不修则交付质量不可控。 |
| **P2** | 文档自身的准确性/可追溯性问题，不影响实现正确性，但影响后续节点判断。 |
| **P3** | 建议，不阻断。 |

### 0. 先记功：复核后确认准确的部分（避免后续节点重复怀疑）

| 编号 | 复核项 | 结果 |
| --- | --- | --- |
| R-0a | E-3「`landing` 命名空间 125 键」 | **准确**。zh 与非 en 字典均为 125 键，两语言键集合完全相等。 |
| R-0b | E-8「6 位图合计 771.7 KB，余量 252.3 KB」 | **准确**。实测 771.7 KB（`rsi-forge.png` 283.0 / `hero-evolution.png` 241.1 / `rsi-loop.png` 81.2 / `rsi-loop-on-light.png` 80.3 / `closing-band.jpg` 59.0 / `open-graph.jpg` 27.2）。 |
| R-0c | E-7「逐像素色板 + 8 周界探针」 | **准确**。`assets.test.ts` 的 `NEUTRAL_CHROMA = 6`、`HUE_BAND = [140,165]`、`DARK_BACKGROUND = [0x12,0x12,0x12]`，与 Python 侧 `RENDERED_HUE_BAND = (140.0, 165.0)` 一致。 |
| R-0d | §5.2「色板测试按文件名参数化，故不改行」 | **成立**。`it.each(['hero-evolution.png','rsi-forge.png'])`，替换内容不触断言。 |
| R-0e | E-10 / E-11（动效白名单、无字面色值） | **准确**。`ALLOWED` 确为 3 项且 `globals.css` 无 `@keyframes`。 |
| R-0f | §5.10「reduced-motion 下终帧静态可读」的**终帧结论** | **终帧正确**（seam-sweep→opacity 0、ignite→1、plate-glint→0），但**论证过程有一处错误**，见 P1-2。 |
| R-0g | 需求 3/4（benchmark 对比、deepseek-flash + RSI 逼近 Opus 5.5） | **既有数据已覆盖**：`landing-benchmarks.ts` 已有 5 套 benchmark × 5 模型（`deepseek-flash` / `deepseek-flash-rsi` / `claude-opus-5-5` / 两个中立对手），且 `verdictOf` 已能表达"接近参照模型"。v1 拒绝改动数值是**正确判断**，但未在文档中写明覆盖关系，见 P1-3。 |

### 问题清单

#### P0（必须在动工前修掉，v2 已修）

| 编号 | 位置 | 问题 | 处理（v2） |
| --- | --- | --- | --- |
| **P0-1** | §5.9.2、§5.9.3、§0 摘要 | **同一条键被同时列为「既有键」和「新增键」。** `landing.hero.legend.armor` 出现在 §5.9.2 的改写表（第 6 行）**和** §5.9.3 的新增键表。实测该键在 zh / en 字典中**均不存在**（125 键集合内无此键）。后果是算术崩掉：§5.9.2 标称"16 条既有键"，实际只有 **15** 条真实存在；若实现节点照 §5.9.2 逐行改值，第 6 行将找不到键；若它自行新增，总数变为 125+3=128 或 125+5=130，而 **AC-157 写死 `KEYS.length === 129`，必红**。 | §5.9.2 删除该行、标题与正文改为 **15 条**；§5.9.3 保持 4 条新增；三处（§0 摘要、§5.9.2、§12 附录）统一为「15 改写 + 4 新增 = 129」。 |
| **P0-2** | §5.9.3、§5.7 第 3 点 | **3 条新增键没有任何渲染点，而 AC-114「无死键」必然变红。** `copy.test.ts` 的 AC-114 断言"每个 `landing.*` 键必须以 `'key'` 字面量出现在页面源码中，无引用即失败"。v1 新增的 4 条键里，`landing.hexagon.stage.powered` 在 §5.8 有引用，但 `landing.hero.legend.armor`、`landing.hero.figure.caption`、`landing.hexagon.seams` **正文中完全没有指出它们出现在哪个组件**。更严重的是 **§5.7 第 3 点明确写"不加新键"**，与 §5.9.3 新增 `landing.hero.figure.caption` **直接冲突**。 | §5.7 第 3 点改写为"用 2 条既有键 + 1 条新键 `landing.hero.figure.caption`"；§5.9.3 为每条新键补"渲染点"列，逐一钉死所在文件与元素；并在 §8.4 声明 AC-114 为零容忍。 |
| **P0-3** | §5.10、§5.7、AC-153 | **`animate-plate-glint` 没有落地位置，AC-153「恰好 6 项」必然变红。** §5.10 的时序表把它归给 `LandingHero.tsx`（"甲缝呼吸"），但 §5.7 列的 Hero 四处改动（换图 / 扫光叠层 / 图注 / 文案）**没有一处使用 `animate-plate-glint`**。而 AC-153 断言"落地页出现的 `animate-*` 集合**恰好**等于 6 项"——集合只有 5 项，断言失败。 | §5.10 时序表新增"施加元素"列，`animate-plate-glint` 明确挂在 hero 图注区的一条 `aria-hidden` 甲缝叠层上；§5.7 增加第 5 处改动，给出该叠层的 JSX 契约。 |

#### P1（v2 已修）

| 编号 | 位置 | 问题 | 处理（v2） |
| --- | --- | --- | --- |
| **P1-1** | §3.4 原则三、§0 摘要 | **原则与契约冲突。** §3.4 与 §0 都写"新增动效一律只改 `opacity` / `filter`"，但 §5.10 的 `seam-sweep` 关键帧用的是 `transform: translateY(-18%) → translateY(18%)`。实现节点照原则写就会删掉位移，动效失去"扫过"的语义；照 §5.10 写就违反了原则。二者只能有一个对。 | 原则三改为可判定的表述："只允许**合成器属性**（`opacity` / `filter` / 位于 `aria-hidden` 且 `absolute inset-0` 叠层上的 `transform`）；不得改变布局盒、不得引起回流"。并新增 **AC-161** 把"叠层不含布局属性"钉成断言。 |
| **P1-2** | §5.10 末段、AC-160 | **reduced-motion 论证有事实错误。** 原文称"`globals.css` 的全局 `@media` 把 duration 压到 0.001ms，一次迭代即到终帧"。复核 `globals.css:349-357`：该规则只压 `animation-duration` / `animation-iteration-count` / `transition-duration`，**没有归零 `animation-delay`**。而 `ignite` 带 `[animation-delay:140ms]/[280ms]`、`plate-glint` 带 `2000ms` 延迟，且 animation 用了 `both` 填充——**在延迟期间浏览器渲染的是 0% 帧**。于是 `ignite` 的两段标签在 reduced-motion 下会先停在 `opacity: 0.25`（位移到 1），AC-160 声称的"静止且完整"并不成立。 | §5.10 补充"v2 修正"：`@media` 增加 `animation-delay: 0.001ms !important`；§8.6 的 globals.css 允许改动从"只追加一条类"扩为"一条类 + 一行 media 归零"；§8.4 与 AC-160 增加对应断言。 |
| **P1-3** | §0、全文 | **需求追溯缺失，无法证明"用户提的都做了"。** 用户原文有 7 条明确诉求（candidates 式机器人美术 / Supabase 语感文案 / benchmark 对比主流顶级模型、接近 Opus 5.5 / deepseek-flash + RSI 大幅提升 / 顶级动效 / 展现出"只有 Token 能力→六边形战士" / "我没考虑到的你来完善"）。v1 通篇没有一张"需求 → 章节"对照表，产品负责人无法在不读完 3.3 万字的前提下确认覆盖，也无法定位"我没考虑到的"被补在了哪里。 | §0 新增 **§0.1 需求覆盖对照（RTM）**，7 条需求逐条给出承载章节、实现方式与验证 AC；并明确标注"需求 3/4 已由既有示意数据承载，本轮只改措辞、不动数值"。 |
| **P1-4** | R-3、§5.5、§9.1 | **最大的可行性风险被低估，且降级路径漏了一种情况。** `rsi-forge.png` 当前 **283.0 KB / 300 KB，只剩 17 KB 余量**（不是全站余量，是**单文件**余量）。三联图从"三块抽象六边形"变成"三台带装甲、光柱、反光的机器人"，熵显著上升；而 §5.6 又禁止降分辨率、禁止有损格式。R-3 把概率评为"中"、影响评为"低"，与实际不符。更关键的是 §5.5 的三步降级**没有覆盖"`rsi-forge` 自身超预算"**这一条：第 2 步是"只替换 rsi-forge"，若它自己超标，第 2 步无解。 | R-3 概率改"高"、影响改"高"；§5.5 新增第 1.5 步确定性闸门；§9.1 的 AC-150 增加"实测记录"列，要求记录两张新板的**实测字节**而非"应仍在 ~770 KB 量级"这种不可判定的措辞。 |
| **P1-5** | §8.4、AC-153 | **留下了会永久通过的假护栏。** `structure.test.ts` 的 AC-121′ 有**两个** `it()`：第一个断言 `animate-*` 集合等于 `ALLOWED`（v1 计划扩到 6 项，OK）；第二个 `keeps every one of them in the hero` 用的是**硬编码正则** `/animate-(fade-in\|rise-in\|breathe)\b/` 并断言"只有 `LandingHero.tsx` 命中"。v1 只说要"新增 `OWNER` 归属表"，**没有说要改写或删除这个 `it()`**。结果是：新加 `animate-ignite` 到 `LandingHexagon.tsx` 违反该用例的原意，但正则不匹配它，**断言照样通过**——一条本该报警的护栏变成了哑的。 | §8.4 明确要求：把该 `it()` 的硬编码正则**替换**为 `OWNER` 表的反向校验（"任何 `animate-*` 只许出现在其 OWNER 文件"），旧正则删除；并在 AC-153 补"归属唯一"的双向断言。 |
| **P1-6** | §5.8、§6、§7 | **`WARRIOR_STAGES` 是悬空的。** §6 郑重定义了 `WarriorStage` 接口 + `WARRIOR_STAGES` 常量，§7 还写了一条一致性约束"`labelKey` 恰好覆盖三个不同键且顺序为 bare → powered → armored"；但 §5.8 给出的 `LandingHexagon.tsx` 改法是**手写三个 `<li>`**，根本没用到 `WARRIOR_STAGES`。同时 §8.4 的测试改动里**没有任何一个测试文件负责断言这条约束**——它是一条"声明了但没人守"的约束。AC-152 还声称"三个 `WARRIOR_STAGES` 驱动的 `<li>`"，与 §5.8 的代码契约矛盾。 | §5.8 的代码块改为 `WARRIOR_STAGES.map(...)` 驱动；§8.4 在 `structure.test.ts` 增加一条 `it()` 断言"三个 `<li>` 由 `WARRIOR_STAGES` 渲染、`labelKey` 互不相同且顺序为 bare→powered→armored"，使 §7 的约束真正有归属。 |
| **P1-7** | §5.3、§5.5、CREDITS | **"母版尺寸 2560×1600"与生图器的实际行为不符，且未给出以谁为准。** 上一轮先例（`public/landing/CREDITS.md` 明载）是：提示词要 2560 宽，生成器实际只交付 **1586×992** 与 **1774×887**，仓库最终**按原生尺寸登记母版**、拒绝放大。v1 把 2560×1600 写成"母版尺寸"并同时要求 `assets.test.ts:148-160`（母版 ≥ 发布尺寸）通过——若生成器再次给回 ~1600 宽，`hero-evolution.png` 的 1536×960 仍然安全（1586≥1536、992≥960），但 `CREDITS.md` 与 §5.3 的规格表就会写成假数字。 | §5.3 增加一行判定规则："**母版尺寸以生图实测原生尺寸为准并登记实测值**；2560×1600 是给生成器的请求，不是承诺。任何情况下不得放大母版"。 |

#### P2（已在 v2 正文订正）

| 编号 | 位置 | 问题 | 处理（v2） |
| --- | --- | --- | --- |
| P2-1 | 附录 A | 引用 **AC-145「原样保留」**，但实测测试源码中**不存在 AC-145**（最大号为 144）。 | 删除该引用，改为"AC-1–AC-144 中与落地页相关的全部原样保留"。 |
| P2-2 | §9 开头 | "接续既有的最大号 144，从 AC-148 开始"——145/146/147 成为空号且未说明原因，后续节点可能误以为漏写。 | 补一句"145–147 预留给本轮评审新增的 AC-161 之外的编号调整，保持空号以免与正在进行的其他分支冲突"。 |
| P2-3 | AC-160 | "First Load JS 相对基线增量 ≤ 20 KB"未给出基线来源（哪个 commit / 哪个数）。 | 补"基线取本轮改动前 `npm run build` 输出的 `/` First Load JS，数值写入 `walkthrough.md`"。 |
| P2-4 | §8.1 vs 附录 B | §8.1 说"新增 5 个文件"，附录 B 列 6 个（含 `spec.md` 自身）——口径不一致。 | §8.1 标题改为"新增 5 个交付文件（另 `spec.md` 与 `walkthrough.md` 属文档，见附录 B）"。 |

#### P3（建议，不阻断）

- 提示词 `.txt` 建议同时提交"被否决的措辞版本"作为留档，让 `walkthrough.md` 的降级判断可复核。
- §5.5 的 `codex exec` 命令里 `-o ...log` 建议改为 `.md` 后缀（与本项目既有 `last-message.md` 惯例一致）。
- `landing.hero.hud.caption` 新值"一次被加持的请求"里的"加持"属宗教语感，建议改为"一次被增强的请求"（与 §5.9.1 规则 1「一句一个事实」更贴）。

---

## 0.1 需求覆盖对照（RTM · v2 新增，P1-3）

用户原始需求有 7 条明确诉求。下表逐条给出**承载章节**、**实现方式**与**验证 AC**，产品负责人不必读完全文即可确认覆盖。

| # | 用户原话（要点） | 承载章节 | 实现方式 | 验证 |
| --- | --- | --- | --- | --- |
| **1** | 绘图用 codex gpt image 生图，要类似 `public/candidates` 那种「卡通机器人变成战斗武装机器人」 | §3.2、§5.2、§5.3、§5.4、§5.5 | 两张母版**原地替换**为角色化机器人：hero = 成甲战士，forge = 素体→通电→成甲三段；语义照搬参考图，**材质重述**为浅灰陶瓷 + 翡翠接缝（蓝紫会触发逐像素色板闸门） | AC-148、AC-149、AC-152 |
| **2** | 落地页文案：书面但说人话，顶级产品落地页，类似 Supabase | §5.9（六条写作规则 + 15 改写 + 4 新增） | 一句一个事实、先结论后机制、动词优先、数字可追、比较级可推导、少用第二人称 | AC-157、AC-158、AC-159 |
| **3** | 展示 BENCHMARK 效果对比，对比主流顶级模型，基本接近 Opus 5.5 水准，多个主流 benchmark | §1（`#benchmarks` 已是数据驱动）、§5.9.2 的 `landing.benchmarks.lead` | **既有数据层已覆盖**：`landing-benchmarks.ts` 已有 **5 套** suite（SWE-bench Verified / Terminal-Bench / τ²-bench / GPQA Diamond / LiveCodeBench）× **5 个**模型（`deepseek-flash`、`deepseek-flash-rsi`、`claude-opus-5-5` + 两个中立对手），且 `verdictOf` 已能算出"最接近参照模型"。本轮**只改导语措辞**，不动数值与图表 | AC-159；既有 AC-129–AC-132 |
| **4** | 展示 deepseek-flash 原始模型 vs 经 RSI 进化聚合后效果大幅提升，达到 Opus 5.5 水准 | 同上 | 同上：`base` 与 `ours` 两种 role 已是同 suite 内的对照条，`reference` 是竖线。**数据已具备**，本轮不需要新增模型或 suite | AC-159；既有 AC-129–AC-132 |
| **5** | 有一定动态效果，顶级 | §3.4、§5.10、§5.10.1 | 3 组新关键帧（装甲充能 / 甲缝呼吸 / 三段点火），全为合成器属性、单次或两次、reduced-motion 下归零 | AC-153、AC-154、AC-160 |
| **6** | 展示原始模型只有 LLM（Token 生成）能力，经 RSI 聚合加持被武装为全面六边形战士 | §3.1、§5.4、§5.8 | 三段机器人图（一段弱、二段充能、三段六缝全亮）+ 雷达图（单尖峰 → 整六边形）+ 六张能力卡，三者同构；`WARRIOR_STAGES` 把"三段"写成数据 | AC-152、AC-162；既有 AC-136 |
| **7** | 「还有我没考虑到的，你来完善即可」 | §5.9.4（刻意不写）、§10（8 条风险）、§12（明确不做）、§13（4 项待决） | 补的是**边界与诚实性**：不写未实测分数、不画本平台不提供的能力标签、OG 卡与收尾带明确列为下一轮、生图失败有三级确定性降级、字节预算有独立闸门 | 全章；AC-150、AC-151 |

> **对需求 3 / 4 的明确说明**：这两条**不是**本轮新做的功能，而是**既有能力**。
> 复核 `src/components/landing/landing-benchmarks.ts` 确认：5 套 benchmark 与 `deepseek-flash` / `deepseek-flash-rsi` / `claude-opus-5-5` 的对照**已经存在**，
> 且示意值本身已经呈现"RSI 加持后大幅提升、逼近 Opus 5.5"的形状（例如 SWE-bench Verified：62.0 → 77.5，参照 81.0）。
> 它们全部标注为 `illustrative`（示意），页面会用徽标与说明句如实披露。
> **本轮的正确动作是"把导语讲清楚"，而不是"把数字改得更好看"**——后者只会让披露更刺眼。这一点 v1 的判断是对的，v2 只是把它写成了可核对的一句话。

---

## 0. 结论先行（三十秒摘要）

| 问题 | 结论 |
| --- | --- |
| 上一轮最大的缺口是什么？ | **美术偏离了需求的原意**。需求给了一张 `public/candidates/*.png`（卡通机器人 → AI 中台 → 武装机器人），明确要"类似这种、卡通机器人变成战斗武装机器人"。实际交付的是**三块抽象六边形石墨体**（`rsi-forge.png`）与**一块六边形石板**（`hero-evolution.png`）。含义靠文字解释，不靠图说话。 |
| 本轮怎么补？ | **重画两张母版，文件名不变**：`hero-evolution.png` 变成一台装甲方块机器人；`rsi-forge.png` 变成"素体 → 通电 → 成甲"三段机器人。文件名不变意味着**预算表、文件集合、色板测试、主题投影全部不动**。 |
| 为什么不照搬 candidates 的蓝紫配色？ | 仓库有一条**被测试钉死**的色板契约：渲染板**每个像素**必须是中性灰（彩度 ≤ 6）或翡翠色（色相 140°–165°）。候选图是蓝紫 + 暖黄，会**直接让 `assets.test.ts` 变红**。所以本轮用**浅灰陶瓷装甲 + 翡翠接缝 + 石墨底**重述同一个语义——这是"顶级"与"纪律"的交点，不是妥协。 |
| 文案怎么改？ | 重写 **15** 条既有键的**值**（0 结构性风险），新增 **4** 条键（125 → 129 ≤ 140）。规则：一句一个事实、先结论后论据、删掉所有形容词堆叠、所有比较级必须能被数据或代码推导。 |
| 动效加多少？ | **零新依赖、零新孤岛**。`'use client'` 仍然是**恰好 3 个**文件。新增 3 组 Tailwind 关键帧（装甲充能、接缝扫光、三段点火），全部只影响合成器属性，不动最大内容元素的位置。 |
| 测试怎么变？ | 3 个文件改（`assets.test.ts` 的母版映射、`structure.test.ts` 的动效白名单 **与** `WARRIOR_STAGES` 归属、`copy.test.ts` 的键数），**新增 0 个测试文件**。AC 编号从 **AC-148** 续到 **AC-161**。 |
| 最大的风险？ | ① 生图不可控（有确定性降级路径，见 §5.5）；② 装甲机器人容易"塑料感"或带杂色（提示词 + 色板闸门双保险）；③ **`rsi-forge.png` 只剩 17 KB 单文件余量**，三联机器人图的熵更高（见 R-3、§5.5 第 1.5 步）；④ 动效把首屏拖慢（只许合成器属性，且受 `prefers-reduced-motion` 归零）。 |

**需要产品负责人拍板的一件事（D-1，§13）**：新母版的**目检否决权**归谁。
本设计给出的降级路径在"两轮生图都不过目检"时**自动回退到上一轮已发布的美术**，不会让页面开天窗。

---

## 1. 概览（Overview）

上一轮把落地页从"静态营销文章"改造成了一个有论点的产品页：先给证据（`#benchmarks`），再解释加持了什么（`#hexagon`），然后说明怎么发生（`#rsi`）。
骨架是对的，数据闸门是诚实的，动效系统是可测的。但**图不承担叙事**——访客看到三块发光六边形，需要读三段文字才知道那是"同一个模型被武装前后"。
需求方原始诉求里那句"卡通机器人变成战斗武装机器人"，本质是要求**用一张图完成一次说服**：这台机器看起来弱，那台机器看起来能打。抽象几何做不到这件事，具象角色可以。

所以本轮的核心是把 `#hexagon` 与首屏主视觉换成**角色化的机器叙事**：一台素体机器人（哑光、朴素、只有一条接缝亮着），经过路由站的接合点充电，最终成为一台披挂装甲、六条接缝全亮、持盾执刃的方块机器人战士。
三段图像与页面既有的六个能力边一一对应：装甲的六片甲片就是六边形战士的六条边。含义不再靠文字补，而是**文字去追认图像已经说清的事**。

视觉上，本轮不换设计语言，只把语言用足：继续是石墨底、唯一翡翠强调色、发丝线、等宽字体承载数据、扁平卡片（Supabase 的词汇），
继续是大留白、平衡标题、诚实到脚注的措辞（Anthropic 的品质）。区别在于**图片有了主角**，动效有了叙事节奏：
首屏的接缝从上到下扫过一次，`#hexagon` 的三段依次点亮，基准条从零长到终值——每一种动都是"机制正在发生"，不是装饰。

工程上本轮比上一轮**更保守**：不新增依赖、不新增路由/表/环境变量、不新增客户端孤岛、不新增位图文件、不提高任何图片字节预算。
换掉的是两张母版的内容，付出的是"重跑生图 + 重跑流水线 + 重写一批字符串"，换来的是这个产品最想要人记住的那张图。

---

## 2. 现状与证据（读代码 / 打开图得到，不是印象）

| # | 事实 | 证据 |
| --- | --- | --- |
| E-1 | 落地页 = `src/app/page.tsx` 组合 **10** 个区块，顺序 hero → benchmarks → hexagon → rsi → platform → proof → quickstart → closing，header/footer 在外 | `src/app/page.tsx:98-121` |
| E-2 | 客户端孤岛**恰好 3 个**：`LandingBenchmarkChart.tsx` / `LandingHexagonChart.tsx` / `LandingReveal.tsx`；`page.tsx` 自身不是客户端组件 | `git grep -l "use client" -- src/components/landing` 的三行输出 |
| E-3 | `landing` 命名空间**现在 125 键**，测试预算 `≤ 140`；中英键集合必须一一对应 | `tests/unit/landing/copy.test.ts:35-36,43`；本轮 `python` 统计 zh 文件得 125 |
| E-4 | 首屏主视觉是 `/landing/hero-evolution.png`（1536×960，预算 300 KB），**打开看是一块孤立的六边形石墨板**，只有一条水平翡翠通道从左进入 | 本轮 `read_file` 目视；`tests/unit/landing/assets.test.ts:112` |
| E-5 | `#hexagon` 的三联图是 `/landing/rsi-forge.png`（1600×800，预算 300 KB），**打开看是三块抽象六边形**：一块只有一条亮边、一块中心发光、一块六边全亮带甲片质感 | 本轮 `read_file` 目视；`src/components/landing/LandingHexagon.tsx:25-48` |
| E-6 | 需求给的参考图 `public/candidates/65e96af337f5f872f4ca194dd9603afe_720.png`（1280×853）是**角色化三联**：左"基础 Agent"小机器人 → 中"AI 中台"发光的八角底座与能力标签 → 右披甲持剑盾的"AI 机器人战士"，文字烤在图里 | 本轮 `read_file` 目视 |
| E-7 | **色板契约（硬约束）**：两张渲染板的**每个像素**必须是中性灰（`max-min ≤ 6`）或落在色相 `[140°, 165°]`；8 个周界探针必须精确等于 `#121212` | `tests/unit/landing/assets.test.ts:342-374`；Python 侧 `RENDERED_HUE_BAND = (140.0, 165.0)`、`RENDERED_NEUTRAL_CHROMA = 6`、`PLATES["dark"]["bg"]` |
| E-8 | 图片总预算：6 个位图合计 **必须 < 1 MB**，当前实测 **771.7 KB**，余量 **252.3 KB**；磁盘上的 `.png/.jpg` 集合必须**精确等于**预算表的键集合（多一个孤儿文件就红） | `assets.test.ts:81-88,107-108,140-146`；本轮实跑 `python` 求和 |
| E-9 | "已发布位图不得大于其母版原生尺寸"，且母版与发布尺寸**长宽比必须相差 ≤ 1%** | `assets.test.ts:148-154`；`design/build-landing-assets.py::assert_aspect_matches` |
| E-10 | 动效是**白名单**：落地页只许出现 `animate-breathe` / `animate-fade-in` / `animate-rise-in`，且这三个只许出现在 `LandingHero.tsx`；`globals.css` 里**不许有 `@keyframes`** | `tests/unit/landing/structure.test.ts:327-366` |
| E-11 | 落地页源码（剥离注释后）不许出现任何字面色值 `#rrggbb`；颜色只能走 Tailwind 令牌 | `structure.test.ts` AC-144 |
| E-12 | 基准区**已经**是"数据决定标题 + 出处披露 + 示意数据徽标"，且组件不许自己写披露键名 | `src/components/landing/LandingBenchmarks.tsx:92-138`；`landing-benchmark-view.ts::buildBenchmarkSection` |
| E-13 | `open-graph.jpg` 与 `closing-band.jpg` 都从**旧的扁平母版** `landing-hero-v2.png` 裁剪/合成而来，与新的 hero 母版无关联 | `build-landing-assets.py`：`FLAT_HERO_MASTER = "landing-hero-v2.png"`、`build_og_card`、`render_closing_band` |
| E-14 | 本机可用 codex CLI 内置生图（`codex exec`，走 ChatGPT 鉴权，不需要 `OPENAI_API_KEY`）、Pillow、Python Playwright | 既有先例 `design/ai/landing-hero-v3.txt` → `.png` 已提交 |

E-7 与 E-6 放在一起就是本轮最重要的一个设计判断，见 §3.2。

---

## 3. 设计主张与三条原则

### 3.1 主张：图先说服，字再确认

顶级产品页的图片不是插图，是**论点的可视化**。本轮把论点明确成一句话，并让两张图分别承担它的一半：

> **同一个模型，接上路由站之前只会生成 Token；接上之后，六条边全亮。**

- `hero-evolution.png` 承担"之后"：一台**已经成型**的机器人战士，站在石墨板上，装甲六缝全亮。
  首屏只需一眼：这东西是有能力、有防护、能出击的。
- `rsi-forge.png` 承担"之前 → 之后"的**过程**：素体 → 通电 → 成甲，三段同一台机器，从左到右。

### 3.2 原则一：具象角色，克制配色

参考图的配色（蓝紫主调 + 暖黄高光 + 青色描边）**不能照搬**，因为 E-7 的色板契约是逐像素断言的，而且它是本项目"唯一强调色"纪律的一部分。
照搬一定红，改成"放宽契约"则要动 4 个测试文件与整条主题投影链——付出远大于收益，且会稀释品牌。

**做法：语义照搬，材质重述。** 参考图让人信服的三个语义要素，逐个翻译成本项目的材质：

| 参考图语义 | 本轮重述 | 为什么成立 |
| --- | --- | --- |
| 小机器人"弱"（白色圆润、无装备） | 素体机器人：**哑光浅灰陶瓷壳**、圆角方块轮廓、**只有一条接缝是暗的**、无肩甲无武器、头顶天线短 | 浅灰在 `#121212` 上天然读作"塑料感/原型机"，这是工业设计里"未定型"的通用视觉语汇 |
| 中台"赋能"（发光底座 + 标签） | 六边形**机加工插座**：正六边形下沉井、六个接合点、中心圆形翡翠接合点、向上升起的一道竖直光柱 | 与 `#hexagon` 雷达图、与旧 hero 的接合点是**同一母题**，复用而不发明 |
| 战士"全能"（披甲、持剑盾、气场） | 成甲机器人：**六片互锁石墨甲片**覆盖躯干、六条**翡翠接缝**沿甲片交界发光、右臂一面**六边形盾**、左手一柄短刃、脚下反光 | "六片甲 / 六条缝"直接对应六边形战士的六条能力边，图与数据同构 |

**材质公式（提示词必须包含，测试与目检都靠它）**：
`浅灰陶瓷装甲（中性灰，无彩）` + `石墨底 #121212` + `翡翠绿 #3ecf8e 接缝光`，**仅此三色**。

### 3.3 原则二：不动已经对了的东西

上一轮的基准数据层、出处闸门、雷达几何、i18n 机制、主题切换、动效 hook 全部**不重写**。
本轮对 `#benchmarks` 的唯一改动是**标题与导语的措辞**（值改动），图表与表格的标记一行不动。
理由：那是上一轮最贵的部分，也是唯一有测试逐条钉住的诚实性来源；重写它等于把已验证的东西退回未验证。

### 3.4 原则三：动效只解释，不表演

新增动效一律满足三条：只改**合成器属性**（`opacity` / `filter`，以及位于 `aria-hidden` 且 `absolute inset-0` 叠层上的 `transform`——这类叠层不参与布局，不会引起回流）；单次或低频；在 `prefers-reduced-motion: reduce` 下**自动归零**（沿用 `globals.css` `@media` 里的全局收敛规则，见 §5.10 的 v2 修正）。
不允许：视差、鼠标跟随、粒子、自动轮播、无限循环的**布局**位移、任何改变布局盒的属性。首屏不动位置，只动亮度。

---

## 4. 信息架构

**页面顺序与锚点全部不变**（上一轮已定，`ANCHORS` 仍为 5 项：benchmarks / hexagon / rsi / platform / quickstart）。
本轮改的是**每个区块内部**：hero 与 hexagon 换图、全站文案重写、动效加三处。

| 区块 | id | 本轮改动 | 改动性质 |
| --- | --- | --- | --- |
| header | — | 无 | — |
| hero | — | **换主视觉**（机器人战士）+ 接缝扫光动效 + 图注重写 + 文案重写 | 中 |
| benchmarks | `#benchmarks` | 仅**改标题/导语/说明的字面值**；结构、图表、表格不动 | 小 |
| hexagon | `#hexagon` | **换三联图**（机器人三段）+ 三段标签 + 点火动效 + 文案重写 | 大 |
| rsi | `#rsi` | 文案重写；动效不动 | 小 |
| platform | `#platform` | 文案重写（六张卡标题/正文） | 小 |
| proof | `#proof` | 文案重写 | 小 |
| quickstart | `#quickstart` | 文案重写；代码片段不动 | 小 |
| closing / footer | — | 文案重写 | 小 |

---

## 5. 技术设计（Technical design）

### 5.1 架构：一条不变的红线

```
src/app/page.tsx                          (server, async, 不变)
├─ LandingHeader                            (server)
├─ <main id="main">
│  ├─ LandingHero          ← 换图 + 扫光 + 图注
│  ├─ LandingBenchmarks    ← 只改字面值
│  ├─ LandingHexagon       ← 换图 + 三段标签 + 点火
│  │    └─ LandingHexagonChart   (client island, 不变)
│  ├─ LandingRsi / LandingPlatform / LandingProof / LandingQuickStart / LandingClosing
│  │    └─ LandingReveal          (client island, 不变)
│  └─ CopyButton                  (既有 client 组件, 不变)
└─ LandingFooter                            (server)
```

四条纪律，全部**由测试钉住**，本轮一条都不放开：

1. `page.tsx` 永远不是客户端组件；`src/components/landing/` 里 `'use client'` 的**恰好是那 3 个文件**（AC-140 继续有效）。
   本轮**不新增孤岛**，所以这条断言一行不改。
2. 翻译函数不跨边界：服务端把 `t()` 解析成字符串再交给孤岛。
3. 服务端渲染的就是终态：无 JS 时页面完整（本轮新增动效全部是 CSS，天然满足）。
4. 零数据访问：落地页仍然不 `fetch`、不 import `@/lib`、不探测会话。

### 5.2 视觉资产：两张母版**原地替换**，不新增文件

这是本轮最重要的工程决定，先给结论再给理由。

| 已发布文件 | 尺寸 / 预算（不变） | 旧母版 | **新母版** | 内容变更 |
| --- | --- | --- | --- | --- |
| `public/landing/hero-evolution.png` | 1536×960 / ≤300 KB | `landing-hero-v3.png` | **`landing-warrior-hero-v1.png`** | 六边形石板 → **装甲方块机器人**（首屏主角） |
| `public/landing/rsi-forge.png` | 1600×800 / ≤300 KB | `landing-forge-v1.png` | **`landing-warrior-forge-v1.png`** | 三块抽象六边形 → **素体 → 通电 → 成甲 三段机器人** |

**为什么是替换而不是新增**（四条，每条都能被一条测试验证）：

1. **预算不动。** 新增两张板至少 +240 KB，而总预算是 `< 1 MB`、当前余量只有 **252.3 KB**（E-8）。替换则总重仍在原位。
2. **文件集合不动。** `assets.test.ts` 断言磁盘上的 `.png/.jpg` 集合**精确等于**预算表的键集合。换名字就要同时改预算表、尺寸表、色板表、CREDITS、README 五处，且制造两个孤儿风险。
3. **色板测试不用改行。** AC-139 的 hue-band 用例按**文件名**参数化（`it.each(['hero-evolution.png','rsi-forge.png'])`），名字不变 → 断言自动继续守门。
4. **主题与 OG 链不受牵连。** 这两张是**渲染板**，本来就没有浅色孪生（`ThemedImage` 只服务平面图 `rsi-loop`），替换不触发重投影。

**代价**：`CREDITS.md` 与 `build-landing-assets.py` 的 `ASSETS` 母版列要改；`assets.test.ts:148-154` 的母版映射表要改（2 行）。这两处是本轮**仅有的**资产层代码改动。

### 5.3 母版规格（实现节点照此下单）

| 项 | `landing-warrior-hero-v1.png` | `landing-warrior-forge-v1.png` |
| --- | --- | --- |
| 母版尺寸 | **请求 2560×1600**（16:10），**登记实测原生尺寸** | **请求 2560×1280**（2:1），**登记实测原生尺寸** |
| 发布尺寸 | 1536×960（比例 1.600） | 1600×800（比例 2.000） |
| 比例校验 | `assert_aspect_matches` 误差 0% | 同左，0% |
| 背景 | 平铺纯 `#121212`，无渐变无晕影 | 同左 |
| 留白 | 四边 ≥10%，**右下 1/4 必须是纯背景**（HUD 卡要压在那里） | 四边 ≥10%，三段之间有 ≥8% 纯背景间隔 |
| 允许颜色 | 中性灰（彩度 ≤6）∪ 翡翠色（140°–165°） | 同左 |
| 禁止 | 任何文字/数字/箭头/图标/UI/logo/水印/边框/第二主体 | 同左 + 禁止任何"能力标签牌"（参考图里有，我们**不要**，标签由 HTML 渲染） |

> **母版尺寸以实测为准（v2 修正，P1-7）。** 上一轮先例已证明：提示词要 2560 宽，生成器实际只交付 **1586×992** 与 **1774×887**，
> 仓库最终**按原生尺寸登记母版并拒绝放大**（见 `public/landing/CREDITS.md`）。因此 2560×1600 是**给生成器的请求，不是承诺**：
> 实现节点必须把**实测的原生尺寸**写进 `CREDITS.md` 与 §5.6 的模块头注释，**任何情况下不得放大母版**。
> 只要实测宽 ≥1536、高 ≥960（hero）与 ≥1600×800（forge），`assets.test.ts:148-160` 的"母版 ≥ 发布尺寸"断言即可通过。

> **右下留白不是审美要求，是布局要求。** `LandingHero.tsx` 的 HUD 卡 `absolute bottom-4 right-4 w-56` 压在舞台右下；
> 那里若是主角的腿，卡片会盖住叙事主体。因此在提示词里把"右下 1/4 留空"写成硬约束，并在目检里单列一条。

### 5.4 构图契约（三段图，逐字描述给实现节点与提示词）

`landing-warrior-forge-v1.png`，从左到右三个等宽格子，**同一台机器**的三个状态，同一站姿面向观众：

| 段 | 名称（页面用 HTML 渲染） | 必须读得出来的视觉特征 |
| --- | --- | --- |
| 左 | 原始模型（bare） | 哑光浅灰圆角方壳，无肩甲、无武器；**唯一**亮着的是一条竖直接缝；整体对比最低、体积最小 |
| 中 | 被赋能（powered） | 同一台机器立于正六边形下沉井上；头顶升起一道竖直翡翠光柱，光柱顶端散成六条短光；甲片尚未合拢（胸口敞开一条缝） |
| 右 | 六边形战士（armored） | 六片互锁甲片闭合覆盖躯干；**六条翡翠接缝全部发光**；右臂六边形盾、左手短刃；体积最大、对比最强、脚下有反光 |

**读图三判据（目检用，写进 `walkthrough.md`）**：
① 左段一眼觉得"弱"；② 中段一眼看到"能量在灌进来"；③ 右段一眼觉得"这台能打"，且数得出**六条**亮缝。
任何一条不成立 → 判定不合格，走 §5.5 降级路径。

### 5.5 生图流程与降级路径（确定性，不需要实现节点做判断）

按既有先例（`design/ai/landing-hero-v3.png` 就是用这条路产出的），在本仓库根执行，提示词从文件读入：

```bat
codex exec --skip-git-repo-check -C "F:/TMP-PROJECTS/aragon-router" -o design/ai/landing-warrior-hero-v1.log - < design/ai/landing-warrior-hero-v1.txt
codex exec --skip-git-repo-check -C "F:/TMP-PROJECTS/aragon-router" -o design/ai/landing-warrior-forge-v1.log - < design/ai/landing-warrior-forge-v1.txt
```

- 长任务（每张约 1–2 分钟）：**后台运行**，用 `job_wait` 等，不要在前台阻塞。
- 产物落在工作目录的目标文件名，原始件另存于 `%USERPROFILE%\.codex\generated_images\<thread-id>\`。
- 完成后**必须 `read_file` 打开 PNG 目检**（尺寸、构图、有无线字、三判据），再交给流水线。
- 内置生图工具**不回报底层模型版本**，`CREDITS.md` 只写"codex CLI 内置生图工具"，不写版本号。
- 若 `.codex` 无登录态导致失败：**不要**改用需要 API Key 的脚本，**不要**用 SVG/代码画图顶替，直接走下面第 2 步。

**提示词骨架（两份 `.txt` 的共同部分，完整版由实现节点展开成 ~40 行）**：

```
Generate ONE image and save it as <master>.png in the current working directory (<W>x<H>).
Call the image generation tool directly; do not draw it with SVG, HTML, canvas or code.

Subject: a compact chunky robot, rounded-square silhouette, matte LIGHT-GREY ceramic armour
plates on a near-black graphite body, standing three-quarter view, facing the viewer.
<Triptych variant: three instances of the SAME robot on one baseline: bare / charging / armoured.>

Material: exactly THREE colour families in the whole image - neutral greys (charcoal to soft
light grey), one jade green close to #3ecf8e used only as light seams, and the flat background.
Jade seams are the brightest and only saturated element.

Style: cinematic studio product photograph of a precision-machined toy, photoreal 3D render,
clean hard-surface modelling, soft top-left key light, faint neutral rim light.

Framing: subject occupies ~60% of frame height, fully inside, at least 10% pure uniform
background on all four sides. The lower-right quarter must stay empty uniform background.
Background is flat uniform #121212, no vignette, no gradient.

Absolutely forbidden: any text, letters, numbers, labels, arrows, icons, captions, user-interface
elements, logos, watermarks, borders, grids, decorative particles. No blue, teal, cyan, violet,
magenta, orange, yellow or warm tint anywhere, including highlights and reflections.
```

**降级路径（四步，逐级确定）**：

| 步 | 做法 | 通过条件 |
| --- | --- | --- |
| 1 | 用上表规格生成**两轮**（各改一次措辞：第一轮"product photograph"，第二轮"editorial 3D illustration"） | 色板闸门通过 **且** §5.4 三判据成立 |
| **1.5** | **字节闸门（v2 新增，P1-4）**：`rsi-forge.png` 当前 **283.0 KB / 300 KB，单文件只剩 17 KB**。新三联图跑完流水线若 >300 KB，先按 §5.6 的顺序加强 `smooth_rendered_texture`（最多两轮参数），仍不达标则**放弃该段三联图**、走第 2/3 步 | 两张新板均 ≤300 KB **且** 总重 <1 MB |
| 2 | 两轮都不过 → **只替换 `rsi-forge.png`**（三段图语义更重要），hero 保留现有六边形石板 | 三段图过判据 **且** 过字节闸门 |
| 3 | 仍不过 → **两张都不换**：美术回到上一轮已发布状态，本轮退化为"纯文案 + 动效"改造 | 页面完整成立（文案与动效本身是独立价值） |

> **为什么要单列第 1.5 步**：`rsi-forge.png` 不是"全站还有余量"，而是**这一个文件**只剩 17 KB。
> 三联机器人图相比三块抽象六边形，多了甲片高光、光柱、地面反光——熵显著上升，而 §5.6 又禁止降分辨率与有损格式。
> 这是本轮**最可能卡住的一步**，必须与"图好不好看"分开判定：好看但超预算，同样算不通过。

**必须在 `## 实施过程发现的方案缺陷` 段落里记录最终走到了第几步、以及否决理由。** 这一步不许省。

### 5.6 流水线改动（`design/build-landing-assets.py`，两处）

**(a) `ASSETS` 只改母版列，不改文件名 / 尺寸 / 预算**：

```python
ASSETS = [
    ("hero-evolution.png", "landing-warrior-hero-v1.png", (1536, 960), 300 * 1024, "rendered"),
    ("rsi-forge.png",      "landing-warrior-forge-v1.png", (1600, 800), 300 * 1024, "rendered"),
    ("rsi-loop.png", "landing-loop-v2.png", (1200, 800), 160 * 1024, "dark"),
    ("rsi-loop-on-light.png", "landing-loop-v2.png", (1200, 800), 160 * 1024, "light"),
    (CLOSING_BAND, FLAT_HERO_MASTER, BAND_SIZE, 240 * 1024, None),
    (OG_CARD, FLAT_HERO_MASTER, OG_SIZE, OG_BUDGET, None),
]
```

**(b) 模块头注释**的资产清单两行同步改母版名（`hero-evolution.png ... rendered plate: graphite + jade robot warrior`）。

**不新增函数、不改渲染链。** 现有的 `render_rendered` 链（`flatten_field_soft → crop_to_art → smooth_rendered_texture → project_rendered → drain_stragglers`）就是为"带灰色渐变的 3D 渲染 + 唯一色相"设计的，机器人装甲正好落在它的适用区间内。

**重建与校验**：

```bat
python design/build-landing-assets.py
python design/build-landing-assets.py --check-only
```

期望：`all 6 landing assets satisfy the contract`；`git status --short public/landing` **只出现 2 个已跟踪文件的修改**（不得出现未跟踪文件）。

> 若某个新板超预算（>300 KB）：先提高 `smooth_rendered_texture` 的强度、再考虑降低装甲高光面积，
> **永远不许**降低发布分辨率或改用有损格式（发布尺寸被测试钉死）。

### 5.7 Hero 重构（`LandingHero.tsx`）

结构不变（左文右图两列），改四处：

1. **图**：`hero-evolution.png` 内容换成机器人战士（`<img>` 属性一行不改，`width/height` 仍 1536×960）。
2. **扫光动效**：舞台容器加一个纯 CSS 叠层——

```tsx
{/* A single jade charge sweep across the armour, once, on load. Decorative: the
    figure reads without it, and the reduced-motion rule collapses it to nothing. */}
<div
  aria-hidden="true"
  className="animate-seam-sweep pointer-events-none absolute inset-0"
/>
```

```css
/* globals.css @layer components 追加（关键帧在 tailwind.config.ts，不在这里） */
.animate-seam-sweep {
  background: linear-gradient(
    180deg,
    transparent 0%,
    var(--brand-soft) 45%,
    transparent 100%
  );
  opacity: 0;
  mix-blend-mode: screen;
}
```

3. **图注**：图下 `<figure>` 增加一条**对照图注**（`原始` / `六边形战士`），复用既有 `landing.benchmarks.legend.base` 与 `.ours` 两键，**再加 1 条新键** `landing.hero.figure.caption`（「示意图，不是效果截图」）作为 `<figcaption>` 的首要一句。
4. **文案**：h1 / lead / note 值重写（§5.9 表）。
5. **甲缝呼吸叠层**（P0-3 修正，`animate-plate-glint` 的唯一施加点，也是 AC-153「恰好 6 项」成立的前提）：

```tsx
{/* A slow specular pass over the armour seams: two cycles, then it stops. Decorative,
    aria-hidden, and it sits inside the frame without touching the layout box. */}
<div
  aria-hidden="true"
  className="animate-plate-glint pointer-events-none absolute inset-0"
/>
```

该叠层必须与第 2 点的扫光叠层**分开声明**（不同动画、不同延迟），且两者都 `absolute inset-0`、都不含 `w-/h-/p-/m-` 等布局属性——这正是 AC-161 要断言的内容。

**LCP 纪律（继续遵守）**：`h1` 与舞台只 `animate-fade-in`（只透明度），不许 `animate-rise-in`；`<img>` 保持 `loading="eager" fetchPriority="high"`；叠层 `pointer-events-none` 且**不改变布局盒**。

### 5.8 六边形区重构（`LandingHexagon.tsx`）

改动点：

1. `<img src="/landing/rsi-forge.png">` 内容换掉，`width/height` 仍 1600×800。
2. `figcaption` 从 **3 格**改为 **3 段**并改语义键：`原始模型` / `被赋能` / `六边形战士`。
   第一与第三复用既有键 `landing.hexagon.before` / `.after`（改值），中间新增 `landing.hexagon.stage.powered`。
3. 三段**点火**：三格依次加 `animate-ignite` 与递增延迟，且**必须由 `WARRIOR_STAGES` 驱动**（v2 修正，P1-6）：

```tsx
<ul className="mt-4 grid grid-cols-3 gap-3 text-center text-xs leading-[18px]">
  {WARRIOR_STAGES.map((beat, index) => (
    <li
      key={beat.stage}
      // Staggered by 140ms so the eye finishes one caption before the next lights up.
      className={`animate-ignite text-muted [animation-delay:${beat.delayMs}ms]${
        beat.emphasis === 'end' ? ' font-medium text-text' : ''
      }`}
    >
      {t(beat.labelKey)}
    </li>
  ))}
</ul>
<p className="mt-3 text-center text-xs text-muted">{t('landing.hexagon.seams')}</p>
```

> **`WARRIOR_STAGES` 为什么必须真的被用上（v2 修正，P1-6）**：v1 在 §6 郑重定义了 `WARRIOR_STAGES`、在 §7 写了一条一致性约束
> （"`labelKey` 恰好覆盖三个不同键且顺序为 bare → powered → armored"），但 §5.8 给的是**手写三个 `<li>`**，
> 而且在 §8.4 里**没有任何测试负责守这条约束**——它是一条"声明了但没人守"的约束，AC-152 却还声称"三个 `WARRIOR_STAGES` 驱动的 `<li>`"，
> 与代码契约自相矛盾。v2 的处理：§5.8 的代码块改为 `map` 驱动；§6 的接口补上 `delayMs`；§8.4 在 `structure.test.ts`
> 增加一条 `it()` 断言该约束（见 AC-162）。

因此 §6 的接口相应补充 `delayMs` 字段：

```ts
export interface WarriorStage {
  stage: 'bare' | 'powered' | 'armored';
  labelKey: MessageKey;
  /** Emphasised in the caption row: the two ends of the transformation. */
  emphasis: 'none' | 'end';
  /** Ignition stagger, authored here so the timing is one constant, not three literals. */
  delayMs: 0 | 140 | 280;
}
```

4. 雷达图与六张能力卡**完全不动**（`HEXAGON_AXES` 六条边不变，仍与六片甲一一对应）。
5. 文案：`title` / `lead` / `chart.caption` / `illustration.alt` 全部重写值。

> **为什么标签要跟着图一起点火**：图的叙事是"逐段加强"，标签如果一次性出现，读者的眼睛会先读字再看图，三段的过程感就散了。
> 140ms 的错峰刚好让"读完上一段 → 下一段亮起"。

### 5.9 文案系统（Supabase 语感 + Anthropic 诚实）

#### 5.9.1 六条写作规则（实现与评审都按这个判）

1. **一句一个事实。** 不写"强大的、全面的、领先的"这类需要读者自己找证据的形容词。
2. **先结论，后机制。** 标题给结论；导语给机制；脚注给边界。
3. **动词优先，名词少堆。** "补上记忆、经验、反思、工具与流程"，不写"记忆能力、经验沉淀、反思机制、工具生态、流程编排"。
4. **数字必须可追。** 页面上的每个数字要么来自 `FACTS` 且被测试对照代码，要么带"示意"披露。**本轮不新增任何数字。**
5. **比较级必须可推导。** 允许"接近 Opus 5.5"（由 `verdictOf` 算出）；禁止"全球第一""碾压""全面超越"。
6. **第二人称少用，第一人称不用。** 写"你把它接进来，它就能干活"，不写"我们为你打造"。

#### 5.9.2 改写值（既有键，**15 条**；全部经复核确认存在于当前字典）

> **v2 修正（P0-1）**：v1 此处为「16 条」并把 `landing.hero.legend.armor` 列入本表，但该键在 zh / en 字典中**均不存在**（它是新增键，见 §5.9.3）。
> 本表已删除该行，条数订正为 **15**：15 改写 + 4 新增 = **129**，与 AC-157 的 `KEYS.length === 129` 一致。

| 键 | 中文（新） | English（new） |
| --- | --- | --- |
| `landing.hero.headline` | 把一个模型，接成一支队伍 | Turn one model into a whole crew |
| `landing.hero.lead` | AragonRouter 是自托管的 AI 网关。模型本来只会续写 Token；网关在每一次调用里补上记忆、经验、反思、工具与流程，同一个模型下一次就带着它们上场。 | AragonRouter is a self-hosted AI gateway. A model knows how to continue text; on every call the gateway adds memory, experience, reflection, tools and a process, and the same model shows up with them next time. |
| `landing.hero.note` | 文档与安装无需登录；RSI进化需要账号。 | Docs and install need no account. RSI Evolution does. |
| `landing.hero.imageAlt` | 示意图：一台装甲方块机器人站在石墨底上，浅灰陶瓷甲片覆盖躯干，六条甲缝透出翡翠绿光，右臂持一面六边形盾 | Illustration: an armoured blocky robot on graphite, light-grey ceramic plates over its body, six plate seams lit jade, a hexagonal shield on its right arm |
| `landing.hero.hud.caption` | 一次被增强的请求 | One boosted request |
| `landing.hexagon.title` | 它本来只会生成 Token | It only knew how to generate tokens |
| `landing.hexagon.lead` | LLM 的原生能力只有一样：把上文续下去。路由站不换模型，只在每次调用里把另外五边补上——于是同一台机器带着记忆、经验、反思、工具与流程上场。 | An LLM has exactly one native ability: continuing the text. The gateway does not swap the model; it adds the other five sides on every call, so the same machine shows up with memory, experience, reflection, tools and a process. |
| `landing.hexagon.before` | 原始模型 | Stock model |
| `landing.hexagon.after` | 六边形战士 | Fully armed |
| `landing.hexagon.chart.caption` | 覆盖示意：面积表示路由站为这个模型提供了哪些机制，不是性能分数。 | A coverage schematic: the area shows which mechanisms the gateway provides, not a performance score. |
| `landing.hexagon.illustration.alt` | 示意图：同一台机器人的三个阶段——左侧是哑光素体、只有一条接缝亮着；中间立在六边形接合井上、光柱灌入；右侧六片甲片闭合、六条接缝全亮，持盾执刃 | Illustration: the same robot in three states - on the left a matte bare body with one lit seam, in the middle standing on a hexagonal socket while a column of light feeds it, on the right with six plates closed, all six seams lit, shield and blade |
| `landing.benchmarks.lead` | 同一个模型、同一套题。左边是它原本的分数，右边是经过 RSI 进化加持之后的分数，竖线是参照模型的分数。 | One model, one set of suites. Left is the stock score, right is the score with RSI Evolution, and the vertical line is the reference model. |
| `landing.benchmarks.method.illustrative` | 图上数值用于展示版式，不是实测结果；录入实测数据后这句话会自动消失。 | The numbers here show the layout, not a measured run; this note disappears by itself once measured data is recorded. |
| `landing.rsi.lead` | 不是微调，也不是换模型。是把这个模型的每次得失记下来，下一轮再交给它。 | Not fine-tuning, and not a different model. It records what worked on each call and hands it back on the next one. |
| `landing.closing.title` | 接上你自己的上游，看一眼它变成什么样 | Point it at your own upstreams and see what it becomes |

> 其余键（`platform.*` 六组、`proof.*`、`quickstart.*`、`footer.*`、`nav.*`、全部 `benchmarks.*` 其余）按同样六条规则重写，
> 由实现节点在本表基础上逐条补全；**键名一个都不许改**、**占位符集合一个都不许变**（`{model}` `{reference}` `{count}` `{gain}` 等）。

#### 5.9.3 新增键（4 条，125 → 129，预算 ≤140）

> **v2 修正（P0-2）**：每条新增键必须有一个**真实渲染点**，否则 `copy.test.ts` 的 AC-114「无死键」会把新键判为未引用而变红。
> 因此本表新增「渲染点」列，逐一钉死。实现节点不得增删本表；新增键若找不到渲染点，就不许加。

| 键 | 中文 | English | **渲染点（必须有）** |
| --- | --- | --- | --- |
| `landing.hexagon.stage.powered` | 被赋能 | Charging | `LandingHexagon.tsx` 的 `Triptych` figcaption，中间那段 `<li>`（由 `WARRIOR_STAGES` 的 `labelKey` 驱动） |
| `landing.hero.legend.armor` | 六条甲缝对应六项能力 | Six seams, six capabilities | `LandingHero.tsx` 的 `<figcaption>`，作为对照图注下方的第二句说明 |
| `landing.hero.figure.caption` | 示意图，不是效果截图 | An illustration, not a screenshot | `LandingHero.tsx` 的 `<figcaption>` 首句（诚实性披露，**不可省略**） |
| `landing.hexagon.seams` | 装甲的六片甲片，就是它的六条能力边 | Six armour plates, six capability edges | `LandingHexagon.tsx` 的 `Triptych` 内，`<ul>` 之后的一个 `<p className="mt-3 text-center text-xs text-muted">` |

**AC-114 为零容忍**：这 4 条键必须各自以 `'landing.…'` 字面量出现在上述文件里，且 `page.tsx + src/components/landing/*.tsx?` 全文扫描不得发现未引用键。

#### 5.9.4 刻意不写的文案

- 不出现"全球第一""碾压""全面超越""重新定义"。
- 不写"AI 时代""赋能千行百业"这类抽象口号。
- 不在 hero 放任何**未实测**的分数（沿用上一轮的首屏闸门：未实测则首屏只放可数事实）。
- 不复述参考图里那七个能力标签（理解/推理/生成/知识/多模态/感知/工具/规划）——本项目**不提供**其中若干项，画上去就是撒谎（上一轮已立此规）。

### 5.10 动效系统（三组新关键帧，零新孤岛）

全部写进 `tailwind.config.ts` 的 `keyframes` + `animation`（**只增不改**），`globals.css` 仍然**不含 `@keyframes`**。

```ts
keyframes: {
  // …既有 8 组不动…
  // Armour charge: a one-shot jade sweep across the hero figure.
  'seam-sweep': {
    '0%':   { opacity: '0', transform: 'translateY(-18%)' },
    '35%':  { opacity: '0.55' },
    '100%': { opacity: '0', transform: 'translateY(18%)' },
  },
  // Staged ignition of the three captions under the triptych.
  ignite: {
    '0%':   { opacity: '0.25' },
    '60%':  { opacity: '1' },
    '100%': { opacity: '1' },
  },
  // A single specular pass over the armour plate seams.
  'plate-glint': {
    '0%, 100%': { opacity: '0' },
    '50%':      { opacity: '0.35' },
  },
},
animation: {
  // …既有 6 条不动…
  'seam-sweep': 'seam-sweep 1800ms cubic-bezier(0.16, 1, 0.3, 1) 240ms 1 both',
  ignite: 'ignite 620ms cubic-bezier(0.16, 1, 0.3, 1) both',
  'plate-glint': 'plate-glint 5200ms ease-in-out 2000ms 2 both',
},
```

**时序表（总时长 ≤ 2.4 s，全部单次或两次）**：

| 动画 | 时长 | 延迟 | 次数 | 归属文件 | **施加元素（v2 新增，P0-3）** | 解释的机制 |
| --- | --- | --- | --- | --- | --- | --- |
| `animate-fade-in`（既有） | 160ms | 0 | 1 | `LandingHero.tsx` | `<h1>` 与 `<figure>` | 首屏出现 |
| `animate-rise-in`（既有） | 520ms | 60/120/180/240ms | 1 | `LandingHero.tsx` | lead / 正文 / CTA 组 / note | 文案分层落位 |
| `animate-seam-sweep`（新） | 1800ms | 240ms | 1 | `LandingHero.tsx` | 舞台内层第一条 `aria-hidden` 叠层（§5.7 第 2 点） | 装甲充能 |
| `animate-plate-glint`（新） | 5200ms | 2000ms | **2** | `LandingHero.tsx` | 舞台内层第二条 `aria-hidden` 叠层（§5.7 第 5 点） | 甲缝呼吸（唯一允许的低频循环） |
| `animate-breathe`（既有） | 6000ms | 0 | ∞ | `LandingHero.tsx` | 舞台外圈径向光晕 | 环境光 |
| `animate-ignite`（新） | 620ms | 0/140/280ms | 1 | `LandingHexagon.tsx` | 三联图 figcaption 的三个 `<li>` | 三段依次点亮 |

> **表里必须有 6 行、且每行都有施加元素**：AC-153 断言落地页源码里出现的 `animate-*` 集合**恰好等于**这 6 项。
> v1 把 `animate-plate-glint` 写进了关键帧与时序表，却没有在 §5.7 给它任何施加位置——集合只会有 5 项，AC-153 必红。v2 已在 §5.7 补第 5 点。

**为什么动效允许出现在 `LandingHexagon.tsx` 了**：上一轮的 AC-121′ 断言"动效只在 hero"。
本轮把三段点火放在 figcaption 上是**有意的**，因为它是图像叙事的一部分。因此白名单必须**精确扩展**，而不是整体放开：

```ts
// tests/unit/landing/structure.test.ts
const ALLOWED = [
  'animate-breathe', 'animate-fade-in', 'animate-plate-glint',
  'animate-rise-in', 'animate-seam-sweep', 'animate-ignite',
];
/** Each class may only appear in the file that owns it. */
const OWNER: Record<string, string> = {
  'animate-breathe': 'LandingHero.tsx',
  'animate-fade-in': 'LandingHero.tsx',
  'animate-rise-in': 'LandingHero.tsx',
  'animate-seam-sweep': 'LandingHero.tsx',
  'animate-plate-glint': 'LandingHero.tsx',
  'animate-ignite': 'LandingHexagon.tsx',
};
```

> **`OWNER` 必须真正生效（v2 修正，P1-5）**：AC-121′ 原有的第二个 `it()` 用的是**硬编码正则**
> `/animate-(fade-in|rise-in|breathe)\b/` 断言"只有 `LandingHero.tsx` 命中"。那条正则在加入 `animate-ignite` 之后
> **不会命中 `LandingHexagon.tsx`，于是照样通过**——护栏变哑。v2 要求：**删除该硬编码正则**，改为遍历 `OWNER`
> 的反向校验（对每个类，扫描全部落地页文件，命中文件集合必须恰好等于 `[LANDING_DIR + '/' + OWNER[类]]`）。
> 详见 §8.4。

### 5.10.1 `prefers-reduced-motion` 的 v2 修正（P1-2）

v1 声称"`globals.css` 的全局 `@media` 把 duration 压到 0.001ms，一次迭代即到终帧"，因此不需要特判。
**这个论证不完整。** 复核 `src/app/globals.css:349-357`，该规则实际只有四条：

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
    scroll-behavior: auto !important;
  }
}
```

**它没有归零 `animation-delay`。** 而本轮的三个新动画都带延迟（`ignite` 140/280ms、`plate-glint` 2000ms），
且 `animation` 简写带了 `both` 填充——**在延迟窗口内，浏览器渲染的是 0% 关键帧**。
于是 reduced-motion 下 `ignite` 的两段标签会先停在 `opacity: 0.25`，直到 140/280ms 后才跳到终帧；
`plate-glint` 的叠层则先停在 `opacity: 0`（这个恰好无害）。
这使 AC-160 声称的"reduced-motion 下首屏与三段图静止且完整"**不成立**。

**v2 要求（确定性改法，一行）**：在同一 `@media` 块内追加

```css
animation-delay: 0.001ms !important;
```

追加后，三个新动画在 reduced-motion 下**立即**落到终帧（`opacity: 0` / `1` / `0`），全部静态可读。
这是 `globals.css` 本轮**唯一被允许的改动**（一条类定义 + 这一行），**仍然不许出现 `@keyframes`**。

> 为什么改全局而不是给三个类各写一遍：全局规则是既有纪律的一部分，只补一个遗漏的维度，语义一致；
> 给每个类写 `motion-reduce:[animation-delay:0ms]` 会引入 6 处 Tailwind 变体，反而更容易漏。

---

## 6. 接口设计（Interface design）

**对外接口：无变化。** 不新增 REST / WebSocket / CLI，不新增路由、表、环境变量。
落地页唯一的服务端入口仍是页脚语言切换的 Server Action（`src/i18n/locale-action.ts`）。

**内部接口：本轮只增 1 个常量数组，不改任何既有签名。**

```ts
// src/components/landing/landing-content.ts —— 只增这一段
/**
 * The three beats of the warrior triptych, in reading order. The figure is one machine in
 * three states, so the same robot id repeats: `stage` is what changes, not the subject.
 * `labelKey` points at copy; the bitmap carries no lettering.
 */
export interface WarriorStage {
  stage: 'bare' | 'powered' | 'armored';
  labelKey: MessageKey;
  /** Emphasised in the caption row: the two ends of the transformation. */
  emphasis: 'none' | 'end';
}

export const WARRIOR_STAGES: readonly WarriorStage[] = [
  { stage: 'bare', labelKey: 'landing.hexagon.before', emphasis: 'end' },
  { stage: 'powered', labelKey: 'landing.hexagon.stage.powered', emphasis: 'none' },
  { stage: 'armored', labelKey: 'landing.hexagon.after', emphasis: 'end' },
];
```

既有签名**全部保持**（实现节点只用，不要改）：

```ts
export function LandingHero(props: { t: Translate }): ReactNode;
export function LandingHexagon(props: { t: Translate }): ReactNode;
export function LandingBenchmarkChart(props: { view: BenchmarkChartView }): ReactNode;
export function LandingHexagonChart(props: LandingHexagonChartProps): ReactNode;
export function LandingReveal(props: LandingRevealProps): ReactNode;
export function buildBenchmarkSection(input: BenchmarkInput, t: Translate): BenchmarkSection;
```

**DOM / CSS 契约（测试与样式依赖的属性）**：

| 契约 | 取值 | 所在 | 状态 |
| --- | --- | --- | --- |
| `data-reveal` | `static` / `armed` / `shown` / `done` | `LandingReveal` 根 | **不变** |
| `data-tone` | `base` / `ours` / `reference` / `competitor` | 基准条形 | **不变** |
| `--bar-scale` 等 CSS 变量 | 数值 | 内联 `style` | **不变** |
| `animate-*` 白名单 | 上述 6 个 | 见 §5.10 `OWNER` 表 | **扩展** |
| 位图文件名 | 6 个不变 | `public/landing/**` | **不变** |

---

## 7. 数据模型（Data model）

**数据库：无变化**（零新表、零迁移）。落地页不读库。

**内存 / 源码中的形状：**

1. **基准数据**：`BenchmarkModel` / `BenchmarkScore` / `BenchmarkSuite` / `BenchmarkProvenance`，聚合为 `BenchmarkInput`。
   **本轮一个数值都不改**——包括那 5 套示意值。理由：改数值不会让披露消失，只会让页面更假。
2. **视图模型**：`BenchmarkSection` / `BenchmarkChartView` / `BenchmarkTableView` / `HexagonAxisView`。**不变。**
3. **新增**：`WarriorStage[]`（3 项，§6）。
4. **常量**：`ANCHORS`（5）、`HEXAGON_AXES`（6）、`FACTS`（4 个数字，不动）、`HERO_HUD`（不动）、`HERO_FLOW`（不恢复：本轮不上叠层路径动效）。
5. **i18n**：`landing` 命名空间 **125 → 129 键**，预算 `≤140` 不变。

**一致性约束（全部由测试保证）**：中英键集合相等；中文值含汉字且 ≠ 英文值；占位符集合相等；每个键在落地页源码里以字面量被引用；
`WARRIOR_STAGES` 的 `labelKey` 恰好覆盖三个不同键且顺序为 bare → powered → armored。

---

## 8. 文件 / 模块变更计划

### 8.1 新增（5 个交付文件；另 `spec.md` 与 `walkthrough.md` 属文档，见附录 B）

| 文件 | 意图（一行） |
| --- | --- |
| `design/ai/landing-warrior-hero-v1.txt` | hero 母版的完整生图提示词（§5.5 骨架展开，全文提交） |
| `design/ai/landing-warrior-hero-v1.png` | 2560×1600 母版（codex CLI 内置生图工具生成） |
| `design/ai/landing-warrior-forge-v1.txt` | 三联母版的完整生图提示词 |
| `design/ai/landing-warrior-forge-v1.png` | 2560×1280 母版 |
| `docs/plans/landing-warrior-transformation/verify/walkthrough.md` | 走查记录 + 目检三判据结论 + 降级路径走到了第几步 |

### 8.2 修改（源码 6 个）

| 文件 | 意图（一行） |
| --- | --- |
| `src/components/landing/LandingHero.tsx` | 扫光叠层、图注对照、`alt` 换值引用、文件头注释补"为什么是机器人" |
| `src/components/landing/LandingHexagon.tsx` | figcaption 改三段 + 点火延迟、`WARRIOR_STAGES` 驱动、注释更新 |
| `src/components/landing/landing-content.ts` | 新增 `WarriorStage` 接口与 `WARRIOR_STAGES` 常量（§6） |
| `src/i18n/messages/zh-CN/landing.ts` | 重写 **15** 条值 + 新增 4 键；文件头键数说明同步为 129 |
| `src/i18n/messages/en/landing.ts` | 同上（英文字面值） |
| `tailwind.config.ts` | 新增 3 组关键帧 + 3 条 `animate-*`（只增不改，§5.10） |

### 8.3 资产与流水线（3 个）

| 文件 | 意图（一行） |
| --- | --- |
| `design/build-landing-assets.py` | `ASSETS` 两行母版名替换；模块头清单同步 |
| `public/landing/hero-evolution.png` | 内容替换（尺寸/预算/文件名不变） |
| `public/landing/rsi-forge.png` | 内容替换（尺寸/预算/文件名不变） |
| `public/landing/CREDITS.md` | 两行母版名 + 日期 + 提示词路径；补一句"这是角色化重述，不是照搬参考图配色" |

### 8.4 测试（3 个改，0 个新）

| 文件 | 改动 |
| --- | --- |
| `tests/unit/landing/assets.test.ts` | 母版映射表两行（`landing-warrior-hero-v1.png` / `landing-warrior-forge-v1.png`）；**其余断言一行不改** |
| `tests/unit/landing/structure.test.ts` | ① AC-121′ 的 `ALLOWED` 由 3 项扩到 6 项；② **新增 `OWNER` 归属表，并删除原来那条硬编码正则 `/animate-(fade-in\|rise-in\|breathe)\b/` 的 `it()`，改写为遍历 `OWNER` 的反向断言**（P1-5）；③ 新增 AC-161（叠层无布局属性）与 AC-162（`WARRIOR_STAGES` 驱动并守顺序） |
| `tests/unit/landing/copy.test.ts` | `KEYS.length` 由 `125` 改为 `129`（上限 `≤140` 不变）；**AC-114「无死键」保持零容忍**（4 条新键各需真实渲染点，见 §5.9.3） |

**AC-121′ 第二个 `it()` 的具体改法（P1-5，必做，不可省）**：

```ts
// BEFORE (v1 遗留，护栏会变哑):
// it('keeps every one of them in the hero', () => {
//   const movers = LANDING_FILES.filter((f) => /animate-(fade-in|rise-in|breathe)\b/.test(read(f)));
//   expect(movers).toEqual([`${LANDING_DIR}/LandingHero.tsx`]);
// });

// AFTER (v2): derive ownership from OWNER, so a new class cannot slip past a stale regex.
it('puts every animate-* class in the one file that owns it', () => {
  for (const className of ALLOWED) {
    const owners = LANDING_FILES.filter((file) =>
      new RegExp(`\\b${className}\\b`).test(read(file)),
    );
    expect(owners, className).toEqual([`${LANDING_DIR}/${OWNER[className]}`]);
  }
});
```

> 这条改写本身就是本轮的一个**行为改进**：v1 只想着"把白名单从 3 扩到 6"，没有注意到旧断言用的是一个
> 只覆盖三个旧类名的正则。扩白名单的同时不改这条断言，等于**新加的两个类完全不受归属约束**——
> 将来任何人把 `animate-ignite` 贴到任意组件上，测试都不会响。

### 8.5 文档（1 个）

| 文件 | 意图（一行） |
| --- | --- |
| `README.md` | §19 里描述 hero / 三联图的两三句改为"装甲方块机器人 / 三段机器人"，其余数字（10 区块、129 键、6 位图）同步 |

### 8.6 明确不动

`src/app/page.tsx`、`src/app/globals.css`（**只允许两处改动：追加 `.animate-seam-sweep` 的背景定义，以及 reduced-motion `@media` 块内追加一行 `animation-delay: 0.001ms !important`；仍然不许出现 `@keyframes`**）、
`src/components/landing/` 下其余 13 个文件（含 3 个孤岛）、`landing-benchmarks.ts`、`landing-benchmark-math.ts`、
`landing-benchmark-view.ts`、`landing-motion.ts`、`use-landing-motion.ts`、`ThemedImage.tsx`、
`src/components/ui/**`、`src/i18n/types.ts`、`src/i18n/locale-action.ts`、`next.config.ts`、`package.json`（**零新依赖**）、
`.claude-index/**`、`public/candidates/**`（参考图**保留原样**，不进产物、不被引用）。
**不执行 `git commit`。**

> **`globals.css` 的改动上限（v2 修正，P1-2）**：v1 只允许"追加一条类"，但 reduced-motion 的 `@media` 缺 `animation-delay`
> 归零这一维度，导致带延迟的两个新动画在减少动效模式下会先停在 0% 帧。v2 把允许改动明确为**两处、且有界**：
> `.animate-seam-sweep` 的类的定义，以及 `@media (prefers-reduced-motion: reduce)` 块内的一行。
> `structure.test.ts` 的既有断言 `expect(css).not.toContain('@keyframes')` 继续原样通过。

---

## 9. 测试与验收标准（Testing & Acceptance Criteria）

AC 编号接续既有的最大号 144，从 **AC-148** 开始。
**关于 145–147 的空号（v2 说明，P2-2）**：145/146/147 保留为空号，不分配给本轮任何条目——避免与并行分支正在使用的编号冲突；
本轮新增条目为 AC-148…AC-162，其中 **AC-161 / AC-162 是评审新增**（见 §5.10 与 §8.4 的 P1-1、P1-6）。

### 9.1 美术与资产

| AC | 陈述 | 怎么验 |
| --- | --- | --- |
| **AC-148** | 两张母版通过完整流水线与色板契约 | `python design/build-landing-assets.py --check-only` 输出 `all 6 landing assets satisfy the contract`；`assets.test.ts` 的 AC-139 hue-band 用例对 `hero-evolution.png` / `rsi-forge.png` 全绿（每个像素中性灰或色相 ∈[140,165]；8 个周界点精确 `#121212`） |
| **AC-149** | 母版比例与尺寸正确、未被放大 | 同上一轮断言：`hero-evolution.png` 为 1536×960、`rsi-forge.png` 为 1600×800；母版 ≥ 发布尺寸；长宽比误差 ≤1%。**并记录母版实测原生尺寸**（不得写请求值 2560，见 §5.3 的 P1-7 修正） |
| **AC-150** | 文件集合与总预算不变，且**实测字节被留档** | `assets.test.ts`：磁盘 `.png/.jpg` 集合仍精确等于 6 个预算键；总重 `< 1024*1024`。**v2 追加（P1-4）**：`walkthrough.md` 必须记录两张新板的**实测字节**（如 `hero 236.4 KB / rsi-forge 291.8 KB`）与总重，不接受"应仍在 ~770 KB 量级"这类不可判定的措辞 |
| **AC-151** | 母版登记一致 | `ASSETS` 的母版列、`assets.test.ts:148-160` 的映射表、`CREDITS.md` 三处**指向同一对母版文件名**；结构测试用正则比对这三处 |
| **AC-152** | 图里没有字，页面里有标签 | 目检留档（`walkthrough.md`）记录：两张新图**无任何文字/数字/箭头**；三段标签由 HTML 渲染且可被读屏；`LandingHexagon.tsx` 含三个由 `WARRIOR_STAGES` **`map` 驱动**的 `<li>`（不是三份手写 JSX，见 AC-162） |

### 9.2 结构与动效

| AC | 陈述 | 怎么验 |
| --- | --- | --- |
| **AC-153** | 动效白名单精确扩展，归属唯一（**双向**） | `structure.test.ts`：① 落地页出现的 `animate-*` 集合**恰好**等于 6 项；② **对每一个类**，扫全部落地页文件，命中文件集合**恰好等于** `OWNER` 表指定的那一个（v2 修正，P1-5：删除原来的硬编码正则 `/animate-(fade-in\|rise-in\|breathe)\b/`，否则新加的两个类不受任何归属约束）；③ `globals.css` 仍不含 `@keyframes`；④ `tailwind.config.ts` 含 `'seam-sweep':` / `ignite:` / `'plate-glint':` 三组关键帧与三条 `animation` |
| **AC-154** | 首屏最大元素不位移 | `structure.test.ts`：`<h1>` 含 `animate-fade-in` 且**不含** `animate-rise-in`；`animate-seam-sweep` 与 `animate-plate-glint` 的两个叠层都带 `aria-hidden="true"` 与 `pointer-events-none` |
| **AC-155** | 孤岛数量未变 | AC-140 原样通过：`'use client'` **恰好** 3 个文件；本轮新增代码不引入第 4 个 |
| **AC-156** | 无字面色值 | AC-144 原样通过：剥离注释后落地页源码不匹配 `/#[0-9a-fA-F]{3,8}\b/`；新增的 `seam-sweep` 背景用 `var(--brand-soft)` 而非十六进制 |
| **AC-161**（v2 新增，P1-1） | 动效叠层不改布局盒 | `structure.test.ts`：两个叠加层（`animate-seam-sweep` / `animate-plate-glint`）的 `className` 必须含 `absolute inset-0` 与 `pointer-events-none`，且**不得**含任何布局工具类（正则排除 `\b(?:w\|h\|min-w\|min-h\|max-w\|max-h)-`、`\b[pm][trblxy]?-`、`\bflex\b`、`\bgrid\b`、`\bstatic\b`、`\brelative\b`）；两处 `transform` 仅出现在 `tailwind.config.ts` 的关键帧里，不出现内联位移 |
| **AC-162**（v2 新增，P1-6） | `WARRIOR_STAGES` 驱动且顺序被守 | `structure.test.ts`：① `LandingHexagon.tsx` 含 `WARRIOR_STAGES.map(`；② `WARRIOR_STAGES` 长度 3，`stage` 依次为 `bare` / `powered` / `armored`；③ 三个 `labelKey` 互不相同且依次为 `landing.hexagon.before` / `landing.hexagon.stage.powered` / `landing.hexagon.after`；④ `delayMs` 依次为 `0` / `140` / `280`；⑤ `emphasis === 'end'` 的恰好是首尾两项 |

### 9.3 文案

| AC | 陈述 | 怎么验 |
| --- | --- | --- |
| **AC-157** | 键数与覆盖 | `copy.test.ts`：`KEYS.length === 129` 且 `≤ 140`；中英键集合相等；每个键在落地页源码以字面量被引用（无死键） |
| **AC-158** | 中文值合法、占位符一致 | 每个中文值含汉字且 ≠ 英文值；每条键中英占位符集合相等（`{model}` `{reference}` `{count}` `{gain}` 等） |
| **AC-159** | 禁用词与披露 | 全字典扫描：不含"全球第一 / 碾压 / 全面超越 / 重新定义"；`landing.benchmarks.method.illustrative` 仍存在且仍由 `buildBenchmarkSection` 选择（AC-132 原样通过） |

### 9.4 需要跑起来才能验的

| AC | 陈述 | 怎么验 |
| --- | --- | --- |
| **AC-160** | 浏览器走查矩阵 | `walkthrough.md` 记录以下截图成对留档：深 / 浅主题 × 1440 / 390 / 320 宽 × { top, hero, hexagon, benchmarks }，外加 `no-js` 与 `reduced-motion` 两张；断言：320px 无横向滚动（AC-125 继续）、无字面色值、`#hexagon` 三段标签在 no-js 下**全部可见**；**reduced-motion 下首屏与三段图静止且完整——具体判据（v2 收紧，P1-2）**：三段 `<li>` 与两个叠层都必须在**首帧即呈现终态不透明度**（`ignite` 段为 `1`，两个叠层为 `0`），不得出现"先停在 0.25 再跳变"的中间态；这依赖 §5.10.1 的 `animation-delay: 0.001ms !important`。**首屏体积增量判据（P2-3）**：基线取本轮改动前 `npm run build` 输出的 `/` First Load JS 数值，**把两个数都写进 `walkthrough.md`**，增量 ≤ 20 KB（gzip） |

> **AC-160 的 reduced-motion 判据为什么改了（v2，P1-2）**：v1 只写"静止且完整"，无法执行——
> 停在一个半透明的 0.25 也算"静止"，但那显然不是"完整"。v2 把它写成可截图核对的**终态不透明度**。

**必须继续通过的既有断言**（本轮一条都不放开）：
AC-106/107/108（页面组合、孤岛白名单、零数据访问与唯一 `/api/` 字面量）、AC-109（标题层级）、AC-111/112（链接可解析、无第三方 URL）、
AC-113（键数与无死文案，数值由本轮更新）、AC-118（四个数字与代码一致）、AC-119（图标）、AC-120/122′（位图契约）、
AC-123（CTA 高度）、AC-124（令牌对比度）、AC-125（320px 不横滚）、AC-129–AC-136（基准数据、闸门、雷达）、
AC-137（动效算术）、AC-138（揭示三不变量）、AC-139（渲染板色带）、AC-140–AC-144。

---

## 10. 风险与对策

| # | 风险 | 概率 / 影响 | 对策 |
| --- | --- | --- | --- |
| R-1 | 生图产出"塑料感"或带蓝紫杂色 | 中 / 高 | 提示词三色公式 + `RENDERED_HUE_BAND` 逐像素闸门（杂色**必然**被拦下并报红）；两轮措辞重试；走 §5.5 降级路径 |
| R-2 | 装甲机器人被生成成"人形"，与"方块机器人"人设不符 | 中 / 中 | 提示词写死 `chunky robot, rounded-square silhouette, no human proportions`；目检把"是否人形"列入判据 |
| R-3 | 新板超过 300 KB 预算（**`rsi-forge.png` 只剩 17 KB 单文件余量**） | **高 / 高**（v2 上调，P1-4） | 按 §5.6 顺序加强 `smooth_rendered_texture`（最多两轮参数）；**不许**降分辨率或有损格式；走 §5.5 **第 1.5 步**字节闸门，最坏退到第 2/3 步 |
| R-4 | 右下 HUD 区被主体占据 | 中 / 中 | 提示词硬约束 + 目检单列一条；`LandingHero.tsx` 的 HUD 卡保留 `sm:block` 断点，窄屏不显示 |
| R-5 | 三段标签动效被误判为"装饰性动效" | 低 / 低 | 它解释的是"逐段加强"，且 §5.10 时序表逐条写明机制；AC-153 把归属钉死 |
| R-6 | 文案重写踩到占位符或死键 | 中 / 低 | AC-157/158 两条测试（键集合相等 + 占位符集合相等 + 无死键） |
| R-7 | `open-graph.jpg` / `closing-band.jpg` 仍来自旧扁平母版，与新 hero 风格不一致 | 中 / 中 | **本轮明确不做**（见 §12），记为待办 D-2：下次一并将 OG 卡改为新母版裁切，需重跑五点 `#121212` 检查与 `verify_band_geometry` |
| R-8 | 动效让 LCP 变慢 | 低 / 中 | 只改 opacity / filter；`h1` 只淡入；`<img>` 保持 `eager` + `fetchPriority="high"`；AC-160 记录首屏体积增量 |

---

## 11. 实施顺序（每步都可独立验证）

1. 写两份提示词 `.txt`（只写文件，不生成）→ 评审可先看提示词。
2. 后台生成 hero 母版 → `read_file` 目检 → 不合格改措辞重生成（最多两轮）。
3. 后台生成 forge 母版 → 同样目检；若只过一张，按 §5.5 第 2 步降级。
4. 改 `build-landing-assets.py` 的 `ASSETS` → `python design/build-landing-assets.py` → `--check-only` 期望 6 个全过。
5. `git status --short public/landing` 复核：只有两张已跟踪文件被修改，无未跟踪文件。
6. 改 `tailwind.config.ts`（3 组关键帧 + 3 条 animation）。
7. 改 `landing-content.ts`（`WARRIOR_STAGES`）→ 改 `LandingHexagon.tsx` → 改 `LandingHero.tsx`。
8. 改 zh / en 两份字典（**15** 条值 + 4 条新键）。
9. 改 3 个测试文件 → `npm test` 全绿 → `npm run typecheck` → `npm run build`。
10. 起服务，按 AC-160 矩阵截图留档，写 `walkthrough.md`（含降级路径走到第几步）。
11. 改 `README.md` 与 `CREDITS.md`。

---

## 12. 本轮不做（以及为什么）

| 不做 | 原因 |
| --- | --- |
| 不把基准数据改成"实测" | 仓库里没有实测运行记录。把示意值调得更漂亮只会让页面更假；录入实测是产品负责人的动作（上一轮 §5.2.6 的流程仍然有效） |
| 不重画 OG 卡 / 收尾带 | 它们来自扁平母版 `landing-hero-v2.png`，换源要重跑五点 `#121212` 检查与 `verify_band_geometry`，风险独立于本轮目标。记为 D-2 |
| 不恢复 hero 通道叠层（`LandingHeroFlow`） | 新母版没有可量的通道；叠在装甲上会变成"无意义的乱线" |
| 不加第四个客户端孤岛 | 会打破 AC-140；本轮所有新动效都是 CSS，不需要 JS |
| 不改雷达图几何 / 六条边 | 上一轮已与六片甲一一对应，改它要连带改 6 条文案与 3 条测试 |
| 不引入图表库 / 动效库 | `package.json` 零新依赖是本项目一贯纪律 |
| 不使用参考图里的七个能力标签 | 其中若干项本平台不提供，画上去即失实（上一轮已立此规） |
| 不执行 `git commit` | 任务约束；由评审节点决定提交 |

---

## 13. 需要拍板 / 记录在案

| # | 事项 | 默认处理（无需回复即可推进） |
| --- | --- | --- |
| **D-1** | 新母版的目检否决权归谁 | 默认由实现节点按 §5.4 三判据自检，不合格自动走 §5.5 降级；产品负责人可在评审时要求重生成一次 |
| **D-2** | OG 卡 / 收尾带是否跟随新美术 | 默认**跟随下一轮**，本轮不动（§12） |
| **D-3** | 参考图 `public/candidates/**` 是否保留 | 默认保留原样：它是需求证据，不进产物、不被引用、不计入位图预算 |
| **D-4** | 文案语气的最终口径 | 默认按 §5.9.1 六条规则；如需更"技术"或更"营销"，只改 `zh-CN/landing.ts` 的值，不动键与结构 |

---

## 附录 A：与上一轮 AC 的对应关系（评审速查）

| 上一轮 AC | 本轮状态 |
| --- | --- |
| AC-120（位图契约）、AC-122′、AC-139（色带） | **原样保留**，按文件名参数化，故换内容会自动继续守门 |
| AC-121′（动效白名单） | **有意改写**为 6 项 + `OWNER` 归属表（§5.10、AC-153） |
| AC-113（键数 125） | **数值更新**为 129（AC-157），预算 `≤140` 不变 |
| AC-132（披露不可绕过） | **原样保留**（AC-159 复查） |
| AC-140（孤岛恰好 3 个） | **原样保留**（AC-155） |
| AC-144（无字面色值） | **原样保留**（AC-156） |
| AC-1–AC-144 中与落地页相关的其余全部条目 | **原样保留**，一条不改（v2 修正，P2-1：v1 此处曾引用并不存在的 AC-145） |

## 附录 B：本轮新增文件清单（供 `git status` 核对）

```
docs/plans/landing-warrior-transformation/spec.md
docs/plans/landing-warrior-transformation/verify/walkthrough.md
design/ai/landing-warrior-hero-v1.txt
design/ai/landing-warrior-hero-v1.png
design/ai/landing-warrior-forge-v1.txt
design/ai/landing-warrior-forge-v1.png
```

---

## 评审结论（Review Verdict）

### 结论：**有条件通过**

v2 的设计**可以实施**。v1 的核心判断——"美术偏离需求原意，用角色化机器人重述语义，且必须原地替换母版以守住既有纪律"——经复核**是正确的**，
而且它引用的多数硬事实（125 键、771.7 KB、逐像素色板、按文件名参数化的色板用例、3 个客户端孤岛、无 `@keyframes`）与当前工作树**完全吻合**。
文档在"零新增依赖、零新增孤岛、零新增位图、不提高任何预算"这条红线上的自控，是这一轮最值得保留的部分。

v2 已就地修掉 **3 个 P0** 与 **7 个 P1**，逐条改动均落在正文可见位置（每处都带 `v2 修正` 标注与问题编号）。修完之后的三个关键事实是：

1. **键数算术闭合**：15 条改写（全部确认真实存在）+ 4 条新增 = **129**，与 AC-157 的 `KEYS.length === 129` 一致；v1 的"16+4=129"是错的（且其中一条根本不存在）。
2. **每个新增键与每个新增动效都有确定的落地位置**：4 条新键各有一列「渲染点」；`animate-plate-glint` 有了专属叠层。这两条决定了 AC-114（无死键）与 AC-153（恰好 6 项）能否真正通过。
3. **护栏不会变哑**：AC-121′ 那条硬编码正则被明确要求删除并改写为 `OWNER` 通用校验；`WARRIOR_STAGES` 从"声明了没人守"变成 AC-162 逐项断言。

### 通过条件（实施节点必须逐条满足，缺一即视为未完成）

| # | 条件 | 可核对形式 |
| --- | --- | --- |
| **C-1** | 字典键数恰好 **129**，且 4 条新键各自有真实渲染点 | `copy.test.ts` 的 AC-113 与 AC-114 同时全绿；`grep` 每个新键能在 `LandingHero.tsx` / `LandingHexagon.tsx` 中找到字面量 |
| **C-2** | 动效白名单**恰好** 6 项、归属**双向**成立 | AC-153 全绿；旧硬编码正则已删除（`structure.test.ts` 中不再出现 `/animate-(fade-in\|rise-in\|breathe)\b/`） |
| **C-3** | 两张新板**同时**过色板闸门与**字节闸门** | `build-landing-assets.py --check-only` 输出 `all 6 landing assets satisfy the contract`；`walkthrough.md` 记录实测字节（`rsi-forge.png` ≤ 300 KB，注意它只剩 17 KB 余量） |
| **C-4** | reduced-motion 下三个新动画**首帧即终态** | `globals.css` 的 `@media` 块含 `animation-delay: 0.001ms !important`；AC-160 的截图可证明三段标签为不透明、两个叠层为透明 |
| **C-5** | `WARRIOR_STAGES` 真的驱动渲染 | `LandingHexagon.tsx` 含 `WARRIOR_STAGES.map(`；AC-162 全绿 |
| **C-6** | 母版尺寸登记**实测值**，全程未放大 | `CREDITS.md` 与 §5.6 模块头写的是实测原生尺寸（不是请求的 2560）；AC-149 全绿 |
| **C-7** | 全部既有断言继续通过，且**零新依赖、零新孤岛、零新增位图文件** | `npm test` / `npm run typecheck` / `npm run build` 全绿；`git status --short public/landing` 只有 2 个已跟踪文件的修改，无未跟踪文件；`package.json` 的 dependencies 未变 |
| **C-8** | 美术走过目检留档，且写清降级走到了第几步 | `walkthrough.md` 含 §5.4 三判据结论 + §5.5 第几步 + 否决理由；产物**无任何文字/数字/箭头** |

### 明确不阻断的遗留（记录在案，不影响本轮通过）

- **OG 卡与收尾带（`open-graph.jpg` / `closing-band.jpg`）仍来自旧的扁平母版**，与新 hero 风格会有轻微不一致。已按 v1 的 D-2 记为下一轮，本轮不做——这是**正确的取舍**：换源要重跑五点 `#121212` 检查与 `verify_band_geometry`，风险独立于本轮目标。
- **基准数据仍是示意值（`illustrative`）**。页面的徽标与说明句会如实披露。把示意值换成实测需要一条真实的运行记录（`docs/benchmarks/<run-id>.md`），那是产品负责人的动作，不是设计或实现节点能自行编造的。**本轮拒绝"把数字改得更好看"是本设计最值得表扬的一个判断。**
- **AC-145/146/147 保持空号**，属刻意的编号避让，非遗漏。

### 一句话给实现节点

按 v2 的表格逐行照抄即可，**不需要再做任何设计判断**；唯一需要现场判断的是 §5.5 的第 1.5 步（字节闸门）——那一步请如实记录实测数字，不要为了让页面好看而放宽预算或降级格式。

---

*评审人：Anthropic 工程团队资深评审（设计评审节点）· 评审日期：2026-11-30 · 文档版本：v2*

---

## 实施过程发现的方案缺陷

> 本节由实现节点追加，按任务约束「发现设计有误或不全时不得静默偏离，须登记于此再按修正方案推进」。
> 全部条目都是**实现时撞到、设计文档没有预见**的，不是对 v2 评审结论的推翻。三条都已在代码里按修正方案落地，
> 测试与资产闸门全绿；详细实测数字见 `verify/walkthrough.md`。

### I-1（P1）§5.8 的 `[animation-delay:${beat.delayMs}ms]` 是一个不会产生任何 CSS 的类名

**设计原文**：§5.8 的三段点火代码契约写的是

```tsx
className={`animate-ignite text-muted [animation-delay:${beat.delayMs}ms]${
  beat.emphasis === 'end' ? ' font-medium text-text' : ''
}`}
```

**为什么错**：Tailwind 3 的任意值（arbitrary value）是在**构建期扫描源码文本**时生成的，它看到的字面量是
`[animation-delay:${beat.delayMs}ms]` 这一串字符，而不是插值后的 `[animation-delay:140ms]`。
匹配不上 `[animation-delay:140ms]` 这种形状，于是**一条规则都不会生成**。后果非常隐蔽：
`animate-ignite` 本身照常工作，三段标签也会亮，但**错峰彻底失效**——三段同时点亮，
§5.8 那句「140ms 的错峰刚好让『读完上一段 → 下一段亮起』」的叙事设计静默消失，
而任何「三段都有 `animate-ignite`」的断言仍然全绿。这是本项目最该防的一类缺陷：护栏通过了，效果没了。

**修正方案（已实施）**：延迟改走内联样式，类名保持静态字面量。

```tsx
style={{ animationDelay: `${beat.delayMs}ms` }}
className={`animate-ignite text-muted${
  beat.emphasis === 'end' ? ' font-medium text-text' : ''
}`}
```

延迟值仍然只有 `WARRIOR_STAGES` 一个来源（`delayMs: 0 | 140 | 280`），AC-162 ④ 继续守它，
所以「时序是一份常量而不是三处字面量」这条设计意图没有被破坏。代码里已就地写明原因，避免后人改回去。

### I-2（P1）生图工具会**主动放大**输出，§5.3 / P1-7 只防了「我们自己去放大」

**设计原文**：§5.3 的 P1-7 修正是「母版尺寸以实测原生尺寸为准，任何情况下不得放大母版」。

**没预见的地方**：这条写的是**我们的流水线**不许放大，但实际情况是 **codex CLI 在生成环节就把输出放大到了提示词里请求的尺寸**：
hero 原生 `1586×992` 被放大成 `2560×1600`，forge `1774×887` 被放大成 `2560×1280`。
于是 `design/ai/` 里落地的那份文件**看起来完全符合提示词**（正好 2560 宽），如果照它登记 `CREDITS.md`，
登记的就是一个**假的实测尺寸**——插值放大出来的像素并不是模型画出来的细节，AC-149「母版登记实测值」会变成自欺。

**修正方案（已实施）**：
1. 从 `%USERPROFILE%\.codex\generated_images\<thread-id>\` 取回**原生件**，仓库登记与流水线输入都用原生件；
2. 两份提示词各加一条显式硬约束：「**do not resize**，保存生图工具自己的输出，byte for byte，不要裁剪/放大/加边/补白/重采样」；
3. 最终登记：`landing-warrior-hero-v1.png` = **1586×992**，`landing-warrior-forge-v1.png` = **1774×887**。
   两者仍满足 `assets.test.ts:148-160` 的「母版 ≥ 发布尺寸」（1586≥1536、992≥960；1774≥1600、887≥800），
   长宽比误差 0%、0.005%，`assert_aspect_matches` 通过。

### I-3（P2）§5.6 把 `smooth_rendered_texture` 当成唯一字节杠杆，实测它**不够**

**设计原文**：§5.6 与 §5.5 第 1.5 步的顺序是「先按 §5.6 的顺序加强 `smooth_rendered_texture`（最多两轮参数），仍不达标则放弃该段三联图」。

**实测**：forge 初版压熵后 **323.4 KB**，预算 307,200 字节，超 **23,962 字节**。
按设计连跑两轮参数（中值窗口 5/7/9/2 遍 × 邻域极差 48/64/80），最好只到 **308.9 KB**，
**仍超 1.7 KB**。也就是说设计里"加强这个函数"这条主杠杆，在真实梯度上**最多解决约 96% 的超额，够不到终点**，
照它一字不改地执行会停在第 1.5 步的失败分支上、白丢掉这张最关键的三联图。

**修正方案（已实施，且**没有**动 §5.6 明令禁止的两条红线）**：改用第 1.5 步自己的第 3 个既定杠杆——
「降低装甲高光面积」，但实现方式是**改写提示词重生成**，而不是后处理：

- 不降发布分辨率（发布尺寸被测试钉死）；
- 不改有损格式（Node 侧无法复算色相带，`project_rendered` 会失效）；
- 提示词里把着色方向写成「大面积色块保持**平的、低对比**，硬表面细节集中在边缘与接缝，避免镜面高光与大面积渐变」。

重生成后 **237.6 KB**，色板 0 越界，比预算低 69.6 KB。被否决的 v1 措辞留档在 `.dev-logs/forge-prompt-v1-rejected.txt`，
使这条降级判断可复核（这也是评审 P3 建议的两件事之一）。

> **一句话结论**：I-1 会让测试通过而效果消失（必须改代码形状），I-2 会让验收数字变成假的（必须改生图流程），
> I-3 会让设计的最坏分支提前触发（必须改提示词而不是只调参数）。三条都不改变 §3–§5 的任何产品判断。
