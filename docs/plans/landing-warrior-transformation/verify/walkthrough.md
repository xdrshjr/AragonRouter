# 浏览器走查记录（landing-warrior-transformation）

> 本文件是设计文档 `docs/plans/landing-warrior-transformation/spec.md` §5.4 / §5.5 / AC-150 / AC-152 / AC-160 要求的走查留档。
>
> 全部数字都是**本轮实跑得到**的，不是从设计文档抄来的。凡是与 spec 不一致的地方都写在
> 「方案缺陷与偏离」一节，并已在 `spec.md` 的 `## 实施过程发现的方案缺陷` 里登记。
>
> 执行日期：2026-11-30（本轮）。环境：Windows 10.0.26300 / Node v22 / Next.js 15.5.28。

---

## 1. 结论速览

| 项 | 结果 |
| --- | --- |
| 资产契约 | **通过** —— `all 6 landing assets satisfy the contract` |
| 色板闸门（逐像素） | **通过** —— 两张新板 `offband = 0`，8 个周界探针全为 `(18,18,18)` = `#121212` |
| 字节闸门（单文件 ≤ 300 KB） | **通过** —— hero 224.3 KB / forge 237.6 KB |
| 总量闸门（六图 < 1 MB） | **通过** —— 726,535 字节 = **709.5 KB** |
| 目检三判据（§5.4） | **通过** —— 见第 3 节 |
| 降级路径走到第几步 | **第 1.5 步（字节闸门），并用掉一次改写重生成** —— 见第 4 节 |
| 字典键数 | **129**（125 + 4），预算 ≤140 |
| `npm test` | **388 个文件通过 / 1 跳过；7,273 个用例通过 / 5 跳过** |
| `npm run typecheck` | 干净（无输出） |
| `npm run build` | 成功；`/` 的 First Load JS = **280 kB** |
| 320px 横向滚动 | **无** —— `scrollWidth == clientWidth == 320` |
| 减弱动效下终态 | **成立** —— 三段标签 `opacity: 1`，两个叠层 `opacity: 0` |
| 无 JS 下三段标签 | **全部可见** —— 见第 6 节 |

---

## 2. 资产实测（AC-148 / AC-149 / AC-150）

### 2.1 母版：登记的是**实测原生尺寸**，全程未放大（AC-149）

| 母版 | 实测原生尺寸 | 说明 |
| --- | --- | --- |
| `design/ai/landing-warrior-hero-v1.png` | **1586 × 992** | 生图工具直接返回的尺寸 |
| `design/ai/landing-warrior-forge-v1.png` | **1774 × 887** | 同上；长宽比 2.0001，与发布尺寸 2.000 的误差 0.005% |

**没有登记 2560**。提示词请求的是 2560 宽，生成器两次都只交付上面这两个尺寸，仓库按原生尺寸登记，
从未放大——这与 `public/landing/CREDITS.md` 的既有先例一致，也是 `assets.test.ts:148-160`
「母版 ≥ 发布尺寸」断言能通过的原因（1586 ≥ 1536、992 ≥ 960；1774 ≥ 1600、887 ≥ 800）。

### 2.2 发布文件实测字节

| 文件 | 尺寸 | 预算 | **实测字节** | 实测 KB |
| --- | --- | --- | --- | --- |
| `hero-evolution.png` | 1536×960 | ≤ 307,200 B | **229,693 B** | **224.3 KB** |
| `rsi-forge.png` | 1600×800 | ≤ 307,200 B | **243,257 B** | **237.6 KB** |
| `rsi-loop.png` | 1200×800 | ≤ 163,840 B | 83,114 B | 81.2 KB |
| `rsi-loop-on-light.png` | 1200×800 | ≤ 163,840 B | 82,181 B | 80.3 KB |
| `closing-band.jpg` | 2400×900 | ≤ 245,760 B | 60,412 B | 59.0 KB |
| `open-graph.jpg` | 1200×630 | ≤ 184,320 B | 27,878 B | 27.2 KB |
| **合计** | | **< 1,048,576 B** | **726,535 B** | **709.5 KB** |

余量 **322,041 字节（314.5 KB）**。相比改动前的 771.7 KB，本轮总量反而**下降 62 KB**——
两张新板都比它们替换掉的旧板更小（224 vs 241、238 vs 283）。

### 2.3 色板闸门（AC-148 / AC-139 继续有效）

`python design/build-landing-assets.py` 实跑输出（摘要）：

```
  drained 5630 chromatic pixel(s) outside the jade band to grey
  smoothed 166047 grain pixel(s) inside the shaded faces
  drained 153 jade pixel(s) whose rounding left the band
ok hero-evolution.png: 1536x960, 224 KB
  drained 4531 chromatic pixel(s) outside the jade band to grey
  smoothed 302706 grain pixel(s) inside the shaded faces
  drained 298 jade pixel(s) whose rounding left the band
ok rsi-forge.png: 1600x800, 238 KB
ok rsi-loop.png: 1200x800, 81 KB
ok rsi-loop-on-light.png: 1200x800, 80 KB
  band window centre    (80, 350, 2480, 1250) p95=42.9 p99=62.7 -> ok
ok closing-band.jpg: 2400x900, 59 KB
  og card: brand mark placed at (72, 72)
ok open-graph.jpg: 1200x630, 27 KB

all 6 landing assets satisfy the contract
```

逐像素复验（独立于流水线，用本轮探针脚本测量）：

| 板 | 色带外像素 | 翡翠像素（极差 > 24） | 亮石墨像素 | 八周界探针 |
| --- | --- | --- | --- | --- |
| `hero-evolution.png` | **0** | 11,940 | 127,405 | 8/8 = `(18,18,18)` |
| `rsi-forge.png` | **0** | 14,227 | 239,277 | 8/8 = `(18,18,18)` |

两项都远高于 `assets.test.ts` 的下限（jade > 5,000、lit > 1,000），说明这两张确实是**有内容的画**，
不是一块平场。

---

## 3. 目检三判据（§5.4，AC-152）

生图工具自报为 "OpenAI ImageGen"，不暴露底层模型版本，因此本文件与 `CREDITS.md` 都不写版本号。

### 3.1 `landing-warrior-hero-v1.png`（首屏）

- ① 「这是台机器，不是人」：**成立**。圆角方块轮廓、短粗四肢、只有一条横向护目缝，没有脸、没有手指、没有人类比例。
- ② 「它有装备」：**成立**。六片浅灰陶瓷甲覆盖躯干，**六条翡翠接缝**全部点亮；右臂一面六边形盾（翡翠描边），左手一柄短刃。
- ③ 「不抢 HUD 卡」：**成立**。右下 1/4 是纯背景，HUD 卡（`absolute bottom-4 right-4 w-56`）压上去没有盖住主角。

- **图里没有字**：确认无文字、数字、箭头、图标、UI、logo、水印、边框。
- **配色只有三族**：中性灰、翡翠绿、`#121212` 背景。

### 3.2 `landing-warrior-forge-v1.png`（三联图）

- ① 「左段一眼觉得弱」：**成立**。哑光浅灰圆角方壳，无肩甲无武器，**只有一条竖直接缝亮着**，体积最小、对比最低。
- ② 「中段能量在灌进来」：**成立**。同一台机器立在**正六边形下沉井**上，一道竖直翡翠光柱灌入胸口，柱顶散成六条短光；胸口甲片敞开一条缝。
- ③ 「右段能打，且数得出六条亮缝」：**成立**。六片互锁甲片闭合，**六条接缝全亮**，右臂六边形盾、左手短刃，体积最大、对比最强。

- **图里没有字**：确认无文字、数字、标签牌、箭头、连接线。参考图 `public/candidates/*.png` 里的七个能力标签牌**没有**被复刻（本平台不提供其中若干项，画上去即失实）。
- **三段之间无重叠**，间隔为纯背景。

---

## 4. 生图与降级路径（§5.5）——走到了**第 1.5 步**

这一节如实记录否决理由，按发生顺序。

### 4.1 hero：一次通过

提示词 `design/ai/landing-warrior-hero-v1.txt`，一次生成即过色板闸门与三判据。

### 4.2 forge：三轮，第 1.5 步字节闸门卡住

| 轮次 | 做法 | 结果 | 判定 |
| --- | --- | --- | --- |
| v1 | 提示词 `landing-warrior-forge-v1.txt`（标准 3D 产品照着色） | 语义与色板**全部通过**，但压熵后 **323.4 KB** | **超预算 16.2 KB → 否决** |
| v1 + 加强 `smooth_rendered_texture`（第 1 轮参数） | 中值窗口 5/7/9 × 邻域极差 48/64 | 323.4 / 318.9 / 326.7 / 321.5 / 326.3 KB | **仍全部超预算** |
| v1 + 加强 `smooth_rendered_texture`（第 2 轮参数） | 中值跑 2～3 遍、邻域极差 64/80 | 315.5 / 310.3 / 314.2 / **308.9** KB | **仍超预算 1.7 KB** |
| v5 | 改写措辞「保留产品照质感、只压平大面积渐变」 | 330.2 KB | **超预算 → 否决** |
| **v4** | 改写措辞「大面积色块保持**平的、低对比**，硬表面细节集中在边缘与接缝」 | **237.6 KB**，色板 0 越界 | **通过 → 采用** |

**关键数字**：预算 307,200 字节；v1 的 323.4 KB = 331,162 字节，差 **23,962 字节**；
`§5.6` 允许的两轮 `smooth_rendered_texture` 参数把最好结果推到 316,313 字节，**仍差 9,113 字节**。
因此第 1.5 步的第 3 个既定杠杆——「降低装甲高光面积」——被用掉，方式是**改写成平着色提示词再生成一次**，
而不是降分辨率（发布尺寸被测试钉死）或改用有损格式（Node 侧无法复算色相带）。

**最终采用 v4**，`design/ai/landing-warrior-forge-v1.txt` 就是产生它的那份提示词（v1 的原措辞留档在
`.dev-logs/forge-prompt-v1-rejected.txt`，不进产物）。

### 4.3 一次工具行为导致的返工（记录在案）

codex CLI 在两次生成里都**把原生输出放大到提示词里请求的尺寸**（hero 1586×992 → 2560×1600；
forge 1774×887 → 2560×1280），这直接违反「不得放大母版」。处理：从
`%USERPROFILE%\.codex\generated_images\<thread>\` 取回**原生件**，并在提示词里加了一条显式的
"do not resize / copy byte for byte" 指令后重跑 forge（hero 的原生件当时仍在，直接取回）。

### 4.4 已知的美术局限（不阻断，记录）

最终采用的 forge 母版着色比 hero 母版**更平**（这是它 237.6 KB 的原因）。两张图放在一起时，
首屏那张的材质层次略丰富一些。这属于可接受的风格内差异：两张的主色、材质语汇（浅灰陶瓷 + 翡翠接缝 +
石墨底）和角色设定完全一致，页面上又分属不同区块、不同尺寸，未出现「像两套美术」的观感。
若后续要求严格一致，正确的做法是**让 hero 也走平着色重生成**，而不是把 forge 换回超预算的那张。

---

## 5. 动效（AC-153 / AC-154 / AC-161 / AC-162）

### 5.1 白名单与归属（AC-153，双向）

落地页实际出现的 `animate-*` **恰好 6 项**，每项只在 `OWNER` 表指定的那一个文件里：

| 类 | 归属文件 | 施加元素 |
| --- | --- | --- |
| `animate-fade-in` | `LandingHero.tsx` | `<h1>` 与 `<figure>` |
| `animate-rise-in` | `LandingHero.tsx` | lead / 正文 / CTA 组 / note / HUD 卡 |
| `animate-breathe` | `LandingHero.tsx` | 舞台外圈径向光晕（`-inset-10`） |
| `animate-seam-sweep` | `LandingHero.tsx` | 舞台内层第一条 `aria-hidden` 叠层 |
| `animate-plate-glint` | `LandingHero.tsx` | 舞台内层第二条 `aria-hidden` 叠层 |
| `animate-ignite` | `LandingHexagon.tsx` | 三联图 figcaption 的三个 `<li>` |

旧的硬编码正则 `/animate-(fade-in|rise-in|breathe)\b/` **已删除**，改为遍历 `OWNER` 的反向校验
（对每个类扫全部落地页文件，命中集合必须恰好等于 `[OWNER[类]]`）。`structure.test.ts` 全绿。

### 5.2 叠层不改布局盒（AC-161）

两个叠层的 `className` 均为 `... pointer-events-none absolute inset-0`，不含任何布局工具类；
`transform` 只出现在 `tailwind.config.ts` 的关键帧里，落地页源码中无内联位移。

### 5.3 `WARRIOR_STAGES` 真的驱动渲染（AC-162）

`LandingHexagon.tsx` 含 `WARRIOR_STAGES.map(`，figcaption 内只有**一个** `<li>`（`map` 返回的那一个）。
`labelKey` 依次为 `landing.hexagon.before` / `landing.hexagon.stage.powered` / `landing.hexagon.after`，
`delayMs` 为 `0 / 140 / 280`，`emphasis === 'end'` 的恰好是首尾两项。

---

## 6. 浏览器走查矩阵（AC-160）

起服务：`npx next start -p 3123`（生产构建）。

### 6.1 截图清单（26 张，均在本目录）

`{dark,light} × {1440,390,320} × {top,hero,hexagon,benchmarks}` = 24 张，
外加 `no-js-1440-hexagon.png` 与 `reduced-motion-1440-hero.png` 两张。

### 6.2 320px 无横向滚动（AC-125 继续有效）

```
320px overflow: scrollWidth=320 clientWidth=320
```

### 6.3 减弱动效：三段标签与两个叠层**首帧即终态**（AC-160 收紧后的判据）

`prefers-reduced-motion: reduce` 上下文实测：

```
reduced-motion overlays:
  [{cls: 'animate-seam-sweep pointer-events-none absolute inset-0',  opacity: '0'},
   {cls: 'animate-plate-glint pointer-events-none absolute inset-0',  opacity: '0'}]
reduced-motion captions:
  [{text: 'Stock model',  opacity: '1'},
   {text: 'Charging',     opacity: '1'},
   {text: 'Fully armed',  opacity: '1'}]
```

两个叠层终态 `0`、三段标签终态 `1`，**没有出现「先停在 0.25 再跳变」的中间态**。
这依赖本轮在 `globals.css` 的 `@media (prefers-reduced-motion: reduce)` 块里追加的
`animation-delay: 0.001ms !important`——原规则只归零了 `animation-duration` /
`animation-iteration-count` / `transition-duration`，**没有归零 `animation-delay`**，
而 `ignite` 带 140/280ms 延迟、`plate-glint` 带 2000ms 延迟且用了 `both` 填充。

### 6.4 无 JS：三段标签全部可见

```
no-js captions:
  [{text: 'Stock model', opacity: '1',       height: 18},
   {text: 'Charging',    opacity: '0.999541', height: 18},
   {text: 'Fully armed', opacity: '0.970443', height: 18}]
```

三条都有实际高度（18px）与约等于 1 的不透明度——它们是服务端渲染的终态，不是被 CSS 藏起来等 JS。
后两条的 0.9995 / 0.9704 是截图瞬间 CSS 动画尚未完全收敛的读数，不是中间态设计。

### 6.5 首屏体积增量（P2-3 要求的两个数）

| 时点 | `/` 的 First Load JS | 页面自身 Size |
| --- | --- | --- |
| 本轮改动前（`git checkout HEAD` 后构建） | **280 kB** | 4.49 kB |
| 本轮改动后 | **280 kB** | 4.49 kB |
| **增量** | **0 kB** | 0 kB |

判据是「增量 ≤ 20 KB（gzip）」，实测 **0**——本轮新增的动效全部是 CSS 关键帧，没有新增任何
JavaScript，也没有新增客户端孤岛（仍然是恰好 3 个）。

---

## 7. 测试与构建实录

```
npx vitest run
  Test Files  388 passed | 1 skipped (389)
       Tests  7273 passed | 5 skipped (7278)

npx tsc --noEmit
  （无输出，退出码 0）

npm run build
  ✓ 编译成功；┌ ƒ /   4.49 kB   280 kB
```

`python design/build-landing-assets.py --check-only` → `all 6 landing assets satisfy the contract`。

`git status --short` 的改动集合与 `spec.md` 附录 B 一致（13 个改动 + 4 个新增母版/提示词文件），
**无 git commit**（按任务约束，由评审节点负责）。

---

## 8. 方案缺陷与偏离（摘要）

逐条详情见 `spec.md` 的 `## 实施过程发现的方案缺陷`。这里只列会影响复现的三条：

1. **`[animation-delay:${...}ms]` 不能用于 Tailwind 的任意值**。§5.8 的代码契约用了插值任意值类名，
   但 Tailwind 3 靠**扫描源码文本**生成 CSS，插值出来的类名不会产生任何规则——错峰会静默失效。
   实现改用内联 `style={{ animationDelay: ... }}`。
2. **生图工具会主动放大**。必须显式禁止并取回原生件，否则母版尺寸登记就是假的（见 4.3）。
3. **`smooth_rendered_texture` 单靠参数加强不够**。§5.6 把「加强这个函数」当作唯一字节杠杆，
   但它最多只能把 forge 从 323.4 KB 推到 308.9 KB，仍差 1.7 KB。真正有效的是第 1.5 步里提到的
   「降低装甲高光面积」，实现方式是改提示词重生成（4.2）。

---

## 9. 评审节点复核（评审 + 提交节点）

> 本节由评审节点追加。上表的数字是**实现节点**自己跑的；这一节是评审节点在提交前**独立复跑**的结论，
> 以及复核中发现并当场修掉的四个问题。凡是与上表数字不一致的，以本节为准。

### 9.1 独立复跑（与上表逐项一致）

| 项 | 复跑命令 | 结果 |
| --- | --- | --- |
| 资产契约 | `python design/build-landing-assets.py --check-only` | `all 6 landing assets satisfy the contract` |
| 落地页测试 | `npx vitest run tests/unit/landing` | **9 个文件 / 161 用例全绿**（比上表多 1 条，见 9.2 第 1 条） |
| 类型检查 | `npx tsc --noEmit` | 无输出，退出码 0 |
| 生产构建 | `npm run build` | `Compiled successfully`，`/` 仍为 280 kB |
| 母版原生尺寸 | 读 PNG 头 | hero **1586×992**、forge **1774×887**，与 2.1 一致 |
| 发布文件字节 | 遍历 `public/landing/` | hero 229,693 B、forge 243,257 B，合计 **726,535 B**，与 2.2 一致 |

### 9.2 复核中发现并已修掉的问题

1. **`animate-plate-glint` 叠层此前不产生任何可见像素（真缺陷，已修）。**
   该叠层只有 `animate-plate-glint pointer-events-none absolute inset-0` 三个类，**没有任何背景**；
   而 `plate-glint` 关键帧只动画 `opacity`。给一个空元素动画不透明度，屏幕上什么都不会发生——
   格子、关键帧、AC-161 三条全绿，效果却是零。这正是本项目最该防的一类缺陷。
   修法：在 `globals.css` 补 `.animate-plate-glint` 的绘制（与 `.animate-seam-sweep` 同族的窄带渐变），
   并新增一条断言（`structure.test.ts`「gives every overlay class a paint rule」）——
   对白名单里每个需要绘制的叠层类，要求样式表内存在带 `background:` 的规则，防止两半再次脱节。
   构建产物已确认该规则落到 `.next/static/css/*.css`。

2. **字典改写条数的注释写错了（数字失实，已修）。**
   `en` / `zh-CN` 两份字典的文件头与 README 都写「本轮改写 15 条值」。按 `git diff` 逐键核对，
   实际改写的是 **en 19 条 / zh-CN 23 条**（两者不等是因为中文另有若干句按新语感单独润色）。
   键数 129 无误，错的只是「改写条数」这一个派生数字。已把三处改为实测值。

3. **README 的行尾被整文件重写（无意义的大 diff，已修）。**
   工作区那份 `README.md` 是 LF，仓库里的 blob 是 CRLF，直接 `git add` 会把 **3,476 行**全部算作改动、
   把真正的 17 行内容改动淹没。已把工作区恢复为 CRLF，现在 `git diff --stat README.md` 只有 17 行。

4. **`CREDITS.md` 仍引着旧板的字节数（数字过期，已修）。**
   「Two passes bring it to 241 KB and 283 KB」写的是被替换掉那两张板的尺寸，新板是 224 KB / 238 KB。已订正。

> 两条**判定为不阻断**、故未改动：`tests/unit/landing/copy.test.ts` 有 1 行超 100 列，
> 但那一行在 HEAD 里就已经是 105 列（既有技术债，不属于本轮）；`CREDITS.md` 的表格行同样本来就长，
> 本轮只换了母版文件名。为了不把评审节点变成顺手重构，两者都留给出题人决定。

### 9.3 全仓测试：7 个失败与本次改动无关（已证）

`npx vitest run`（全仓并行）报了 7 个失败。逐个复核后确认**全部与落地页无关**，且都是并行负载导致的：

| 失败 | 性质 |
| --- | --- |
| `status-invariant` / `agent/capability/chain` / `agent/capability/plan` / `media/api/ingest` 共 4 条 | `scrypt` 报 `Deriving bits failed`（并行时内存压力过大），与代码无关 |
| `agent/hotpath-budget` 2 条 | p95 实测 72.7 / 92.7 ms，上限 60 ms——机器被别人占用时的计时抖动 |
| `api-docs/connected-installer` 1 条 | 该文件本身要跑 283 秒的进程崩溃恢复矩阵，并行下超时 |

**证据**：把这 5 个文件单独串行复跑（`--no-file-parallelism`）→ **5 个文件 / 121 用例全绿，26.5 秒**。
本轮改动只碰落地页组件、两份字典、两个样式配置、三个落地页测试与 `public/landing/` 的位图，
不可能影响 `scrypt`、热路径计时或安装器的进程崩溃恢复。
