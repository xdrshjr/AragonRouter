# 落地页美术走查（landing-artwork-polish · §6.6）

> 本轮改的是**接缝方式**（黑底 → 透明板）、**披露形态**（胶囊 → 出处短标签）、**页脚署名**、
> 以及**首屏呼吸光**。下面每条都给出可复跑的判据，而不是"看着还行"。

## 1. 插画四周没有矩形边界（需求 1）

`verify/*.png` 是本目录的机械证据：每张 alpha 板合成到**真实的** `--bg` 值上——深色
`#121212`、浅色 `#ffffff`——然后半尺寸导出。八个文件：

| 深色主题 | 浅色主题 |
| --- | --- |
| `hero-dark.png` | `hero-light.png` |
| `rsi-forge-dark.png` | `rsi-forge-light.png` |
| `rsi-loop-dark.png` | `rsi-loop-light.png` |
| `closing-band-dark.png` | `closing-band-light.png` |

复跑：`python design/render-verify-previews.py`。

判据不是"看起来融合"，而是三条可断言的像素事实（`design/build-landing-assets.py` 与
`tests/unit/landing/assets.test.ts` 各验一遍）：

- 八个周界探针 alpha 全为 0（A2）——图的边界不存在，所以贴不出方块；
- `alpha == 0` 的像素 RGB 精确为 `(0,0,0)`（A3）——没有半透明脏边；
- 中性色上限 `0x72`（A4）——所以同一张板在白底不消失、在黑底不糊掉：`#727272` 在白底
  4.6:1、在 `#121212` 上 3.9:1。

## 2. 首屏呼吸光（需求 7）

两层，`hero-aura`（10s）/ `hero-aura-drift`（18s），互质周期让叠加包络 90s 才重复一次。

- **浅色主题下也可见**：两条画笔规则用普通 `normal` 合成，**没有** `mix-blend-mode: screen`。
  `screen` 的公式 `1-(1-a)(1-b)` 在纯白 `--bg` 上恒为 1，会让需求在两种主题里静默失效一半。
  `structure.test.ts` 有一条断言专门守着"不得出现 `mix-blend-mode`"。
- **在标题背后而不是盖住标题**：左列容器 `relative isolate` + 叠层 `-z-10`。少了 `relative`
  光会铺满整个 hero（含右列插画）；少了 `isolate`，负层级会沉到页面底色之下彻底消失。
- **reduced-motion 终态**：两条 animation 简写都带 `both`，画笔规则也各写了兜底
  `opacity`（0.35 / 0.3，与 100% 关键帧一致）。缺 `both` 会回落到 `opacity: 1`，
  一层满强度柔光糊在主标题上——这是 v1 的真实缺陷（P1-3）。

## 3. 收尾带（需求 4）

`closing-band.png` 是 alpha 柔光带（2048×768，母版原生尺寸，未放大），页面上只有三层：

```
<img>（alpha 带 + mask-image） → <div class="bg-bg opacity-50"> → <div class="relative">文字</div>
```

- `mask-image` 让 26%–62% 之外淡出，于是文案坐在真正的 `--bg` 上；
- 旧的 `opacity-70` 降为 50：底图不再是亮到 241/255 的照片，70% 只会压成一层灰雾；
- 旧的第二条 `var(--bg)` 上下渐变层**已删除**（P2-4）；两条同时存在会把淡出叠两次、把光带压细。

## 4. 披露（需求 2）

- 胶囊徽标与"图上数值用于展示版式…"整句删除；
- 坐标轴下方一枚四字短标签：未实测「参考值」、实测后「实测值」；
- **它仍由数据决定**：`LandingBenchmarks.tsx` 不得出现三个键名的字面量，只能渲染
  `t(section.sourceKey)`（AC-185）。组件没有能力把 `illustrative` 说成 `measured`。
- 未实测时**不渲染**实测句：`methodKey` 的类型是 `MessageKey | null`，`null` 就是
  "没有这句话"，而不是渲染一句"参考值 + 空参数"的半成品。

## 5. 页脚署名（需求 5 + 6）

- 技术栈行（框架 / 语言 / 存储）已删除，字典键也删除（`copy.test.ts` 守两处）；
- 底栏改为署名行：`Aragon AI Team · 总部位于纽约`。公司名是专有名词，放 `COMPANY` 常量
  （两种语言同值，进字典会被 `i18n-dictionary.test.ts` 判为"未翻译"）；"总部位于纽约"
  是可翻译键 `landing.footer.hq`；
- **不写 `© <年份>`**：写死会过期，动态取年份会破坏服务端组件的缓存假设。

## 6. 禁用 JS / 键盘 / 网络

- **禁用 JS**：四张插画（`ThemedImage` 两片都是 `<img>`，CSS 选一片）、短标签、署名全部可见；
  没有内容依赖 `transform` 被应用（AC-135/AC-138 的既有断言仍在）。
- **键盘**：页脚语言切换两个按钮 `aria-pressed` 正确；署名行是文本，不进 tab 序。
- **网络**：首屏两张 eager 板合计 413 KB（预算 480 KB）；八张合计 808 KB（上限 1.5 MB）；
  页面零第三方请求（AC-112/AC-144 的既有断言仍在）。

## 7. 证据截图不在本轮范围内

`public/screenshot-01.png`（`#proof`）是本项目自己跑起来的控制台截图，它的深色来自控制台
自己的深色主题。**不重绘、不改色**——改了就不再是证据。本轮只换画框：去掉 `shadow-pop`，
保留 `bg-surface` 标题条与发丝线边框。
