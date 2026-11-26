# 概览与调用文档自动展示网关 BASEURL 设计文档

**版本**：v2（v1 = 初稿；v2 = 评审后修订，见 §0）

**日期**：2026-11

**文档路径**：`docs/plans/gateway-base-url-display/spec.md`

**约束**：本节点只产出设计，不改动任何业务源码；本文件之外不写入任何文件。

**基线**：以当前代码库实际状态为准（`src/app/console/page.tsx`、`src/app/console/docs/page.tsx`、`src/components/console/docs/*`、`src/components/console/OverviewPanel.tsx`、`src/shared/api-docs/*`、`src/lib/env.ts`、`src/i18n/messages/{en,zh-CN}/*`）。文中「已核实」条目均来自对上述文件的直接阅读，不是推测。

---

## 0. 评审记录

评审对象：本文件 v1（346 行）。评审方式：逐章对照代码实测——凡 v1 声称「已核实」的既有闸门，均回到源码或测试文件复核；凡引用既有组件能力（如复制按钮的降级行为），均打开其实现确认。下表是全部问题，**P0/P1 已在正文中改掉**，P2 已在对应章节落成明确约束。

### 0.1 问题清单

| 编号 | 级别 | 维度 | 问题 | 处置 |
| --- | --- | --- | --- | --- |
| P0-1 | P0 | 一致性 / 可行性 | v1 §2.4 要求把卡片「在 `OverviewPanel` 的角色分流之前渲染」以同时覆盖 admin 与 member，但该分流是**早返回**：`if (auth.user !== null && !auth.isAdmin) return <MeUsagePanel />;`。同时 `tests/ui/member-panels.test.tsx:378-380` 用 `toContain` 钉死了**这一行原文**。照 v1 实现只有两种结果：改这一行（测试变红，且 v1 未把它列入修改清单）或改动之后 member 永远看不到卡片（AC-14「admin 与 member 各一次」直接不成立）。v1 的内部矛盾。 | 改为**页面级包装组件** `OverviewLanding`，`OverviewPanel` 一个字符都不动。见 §2.4、§3.2、§4.4。 |
| P0-2 | P0 | 完整性 | v1 §8 第 8 步要求 `DOCS_VERSION` 由 `1.10.0` 升至 `1.11.0`，但 `tests/unit/agent/docs-contract.test.ts:25` 断言 `expect(DOCS_VERSION).toBe('1.10.0')`、`:48` 断言渲染文本含 `docsVersion: 1.10.0`。该文件既不在 v1 的修改清单（§3.2），也不在回归基线（§6.2），所以「§6.2 全绿」这一完成判据**按 v1 的计划不可能达成**。 | 升版本 + 同批更新该测试并纳入基线。见 §3.2、§6.2、§8。 |
| P1-1 | P1 | 完整性 | `useDocOrigin` 有**第二个调用点**：`src/components/console/install/InstallWorkbench.tsx:8,112`（`import { useDocOrigin } from '@/components/console/docs/use-doc-origin'`）。v1 §3.2 写「或在同一次改动中把引用点迁移后删除」，只提了文档页，删掉该 hook 会让安装页**类型检查直接失败**。 | 明确 `use-doc-origin.ts` **保持原样**，`InstallWorkbench` 本轮不改并写明理由。见 §2.2、§3.2。 |
| P1-2 | P1 | 一致性 | v1 §3.2 让 `use-doc-origin.ts` 变成 `useGatewayOrigin(null)` 的薄封装，又让 `DocsWorkbench` 「把 `useDocOrigin` 换成 `useGatewayOrigin`」。若 `DocsWorkbench` 也走这个封装，传进去的永远是 `null`，服务端取到的 origin 被丢掉，**闪烁照旧**——与新设计的核心目标自相矛盾；v1 还把这处「二选一必须实现时明确」推给了下游。 | 定死：`DocsWorkbench` 直接调 `useGatewayOrigin(initialOrigin)`；`use-doc-origin.ts` 原样保留给安装页。见 §2.2、§4.3。 |
| P1-3 | P1 | 可行性 | v1 §2.4 说复制「复用已有的 `CopyButton`，它在非 HTTPS 的局域网地址下会自动回退到 `execCommand('copy')`」（此句**为真**，`CopyButton.tsx:19,28-38`），但 AC-19 又要求「失败时出现可手动选择复制的 textarea 兜底」——`CopyButton` **没有这个兜底**：`CopyButton.tsx:70` 在复制失败时直接 `return`，既不提示也不渲染 textarea；也没有 `disabled` 属性（`CopyButtonProps` 只有 `value` / `label` / `ariaLabel` / `size` / `className` / `onResult`）。真正带 textarea 兜底 + Toast 的是 `DocCopyAction`（`DocCodeExample.tsx:31-52`）。v1 把两个组件的能力混成了一个。 | 直接复用 `DocCopyAction`，不重写复制逻辑。见 §2.4、§4.4。 |
| P1-4 | P1 | 一致性（i18n） | v1 为一个**共享组件**规划了两套词典命名空间（`overview.baseUrl.*` + `docs.baseUrl.*`，四个文件）。共享组件只能引用一套 key，另一套就是死文案；而 `tests/ui/i18n-coverage.test.ts:550-565`「references every dictionary key from src/**」会直接把它判红。另外新增命名空间还要改动 `messages/{en,zh-CN}/index.ts` 聚合文件，v1 未列入清单。 | 合并为**一个** `common.baseUrl.*`，落在已存在的 `common.ts`（两侧）里，零新增命名空间。见 §3.2、§4.5。 |
| P1-5 | P1 | 一致性 | v1 §2.5 第 2 条要求「扩展 `catalog.test.ts` 守卫把新目录纳入扫描」。实测该守卫只枚举两个**硬编码**目录（`catalog.test.ts:133-135` 与 `:145-149` 只走 `src/shared/api-docs`、`src/shared/skills`），所以新目录当前**根本不会被扫到**——v1 说「扩展」是对的，但没写清「扫谁、不能扫谁」：`visitDependencies` 自身断言 `expect(file).not.toMatch(/src\/lib\//)`（`:34`）与 `expect(name).not.toMatch(/^next\/(headers|server)$/)`（`:56`），所以把它套到 `server.ts` 上必然自相矛盾。v1 同时把服务端取址放在 `src/shared/` 下并让它 import `@/lib/env`，等于让 `src/shared/**` 的「零服务端依赖」不变量名存实亡。 | 只扫 `pure.ts`（写死单文件，不做目录遍历）；服务端模块移出 `src/shared/`，放到 `src/gateway-origin/server.ts`（与 `src/i18n/server.ts` 同级，那里本来就允许 server-only + `@/lib`）。见 §2.5、§3.1、§4.2。 |
| P2-1 | P2 | 一致性 | v1 §1 表格认为「直接 HTTP 的 BASEURL 是 `{origin}/api/v1/messages`」，但 §4.1 的 `GATEWAY_CLIENT_PATHS` 又给了 `http: '/api/v1'`，同一个词指了两种东西（BaseURL vs 完整端点），`gatewayClientOrder()` 还会返回一个没有 BaseURL 可言的 kind。 | 常量表只保留 `anthropic` / `openai`；完整端点单独由 `endpoints` 给出。见 §4.1。 |
| P2-2 | P2 | 完整性 | v1 的校验规则与 AC-3/AC-5 只覆盖主机名与端口，没有 IPv6。局域网自托管很常见 `http://[::1]:3100`，而既有 `ORIGIN` 正则（`snippets.ts:10`）**是支持方括号 IPv6** 的，新函数若更严就会与既有契约分叉。 | 规则与 AC 显式加入 IPv6，并与 `snippets.ts:10` 对齐。见 §4.1、AC-3。 |
| P2-3 | P2 | 一致性 | v1 §2.5 第 3 条对 `i18n-coverage` 的枚举不完整：该守卫除了 `aria-label|title|placeholder|label|hint|loadingLabel|alt`，还查对象属性形式 `description:` / `description=`（无 `alt`），且只在字面量 ≥4 字符**且**匹配「句子」（至少两个单词）时才判红。下游若照 v1 的清单自查，`description="Derived from the current address"` 这类会被漏掉。 | 补全枚举与判定阈值。见 §2.5 第 3 条。 |
| P2-4 | P2 | 右尺寸 / 可用性 | v1 让 `window.location.origin` 无条件覆盖 `PUBLIC_BASE_URL`，且两者不一致时**静默**处理。运维显式配了 `PUBLIC_BASE_URL` 恰恰说明请求 Host 与对外域名不同，静默偏向一边会掩盖真实配置错误。 | 仍以浏览器地址为准（权威性不变），但当两者不一致时在卡片上讲明，并给出 `PUBLIC_BASE_URL` 的值。见 §2.1、AC-23。 |
| P2-5 | P2 | 一致性 | v1 §2.4 写「`min-h-10` 满足 40px 触控目标，与仓库既有按钮一致」，读起来像 `CopyButton` 自带该尺寸。实测 `CopyButton.tsx:89` 只有 `h-7`(28px) / `h-9`(36px)，`min-h-10` 是**调用方**通过 `className` 补的（`DocCodeExample.tsx:38-39`）。 | 说明由调用方传 `min-h-10`。见 §2.4。 |
| P2-6 | P2 | 右尺寸 | `endpoints.models` 在两个界面上都没有消费者；`gatewayClientOrder()` 本可以是一个常量。多余的可调用面与未被引用的字段，都会被后续评审当成噪音。 | `models` 保留但在 docs 变体中真实使用（模型发现）；`gatewayClientOrder()` 改为常量 `GATEWAY_CLIENT_KINDS`。见 §4.1。 |
| P2-7 | P2 | 一致性 | 概览页的 pending 文案若新写一份，会与既有的 `docs.originPending`（`en/docs.ts:40`）语义重复。 | 共用同一 key，概览页只在无地址时复用。见 §3.2。 |
| P2-8 | P2 | 完整性 | v1 回归基线漏了会受影响的 `tests/unit/agent/docs-contract.test.ts` 与 `tests/ui/api-docs/public-access.test.tsx`。 | 基线补全。见 §6.2。 |

### 0.2 复核结论（对 v1 声称的「已核实」）

以下 v1 判断经复核**成立**，予以保留：`render.test.tsx:133` 的 `class="skeleton` **恰好 8** 次（`:134` 的 `aria-busy` 才是 ≥4 下界）；`pages.test.ts` 的 `@/lib` 禁令按文件自身源码正则匹配、不含传递依赖；`normalizeDocOrigin`（`install-command.ts:15-20`）与 `validateDocOrigin`（`snippets.ts:25-31`）确实抛错且无 try/catch；`nginx-dev02-domain.conf:78,81` 确实设置 `Host` 与 `X-Forwarded-Proto`（**但未设 `X-Forwarded-Host`**，故回落 `host` 是必需的）；`next.config.ts` 无 `basePath`/`assetPrefix`，origin 即够用；`/console/docs` 页面因 `getServerTranslator()` 已是动态渲染，新增 `headers()` 不会把静态页改成动态页。

---

## 1. 概述

本需求要求：在控制台的**概览页**（`/console`）与**调用文档页**（`/console/docs`）上，**自动获取当前部署域名**，拼接成**完整的 BASEURL**，并在这两个界面中直接展示，让用户配置自己的 Agent（Claude Code、OpenAI SDK 客户端、自定义脚本）时不必再去猜地址、也不必从代码片段里反向摘取。

这看似是「把 `window.location.origin` 打印出来」，但真正的价值在**拼接**二字，因为本网关的两套协议入口**并不是同一个前缀**。已核实的路由事实是：Anthropic 协议入口是 `POST /api/v1/messages`，OpenAI 兼容入口是 `POST /api/v1/chat/completions`。而两套官方 SDK 的路径拼接方式不同——Anthropic SDK 会在 `baseURL` 之后追加 `/v1/messages`，OpenAI SDK 会在 `baseURL` 之后追加 `/chat/completions`。于是同一台部署机器上，正确的配置是**两个不同的 BASEURL**：

| 客户端 | 正确的 BASEURL | SDK 追加后实际请求 |
| --- | --- | --- |
| Anthropic SDK / Claude Code | `{origin}/api` | `{origin}/api/v1/messages` ✓ |
| OpenAI 兼容 SDK | `{origin}/api/v1` | `{origin}/api/v1/chat/completions` ✓ |
| 直接 HTTP（curl / 自研） | 不是 BASEURL，而是完整端点 `{origin}/api/v1/messages` | 原样 |

如果只展示 `{origin}`，用户把它填进 Anthropic SDK，实际会打到 `{origin}/v1/messages`，得到 404；填进 OpenAI SDK 会打到 `{origin}/chat/completions`，同样 404。这正是当前文档页把 origin 只塞进代码示例、而不在页面显著位置给出「该填什么」所遗留的配置负担。因此本设计把「自动获取域名」和「按协议拼接完整 BASEURL」作为**同一个交付物**处理，而不是两件事。

第二个设计目标是**可信与不闪烁**。既有的 `/console/docs` 已经把 origin 下发给代码示例，但它是纯客户端探测的：`use-doc-origin.ts` 在 `useEffect` 里读 `window.location.origin`，服务端首帧只能渲染「正在确认当前网关地址…」（`docs.originPending`）。概览页则**完全没有**任何 BASEURL 概念（已核实：`OverviewPanel.tsx` 与 `MeUsagePanel.tsx` 中无 BASEURL 展示）。本设计把来源改为「服务端优先 + 客户端校正」的四级优先级：SSR 用 `PUBLIC_BASE_URL` 或反代转发头渲染出真值，挂载后用 `window.location.origin` 校正（浏览器才知道用户真正从哪个地址进来），两者都拿不到时才回落占位。这样既避免白屏等地址，又不会在 CDN / 多层反代 / 内网穿透场景下把内部地址当成对外地址展示出去。

第三，展示必须**优雅且可用**：地址是不可截断的机器字符串，任何 `truncate` 都会让它失去意义，因此改用等宽字体 + 允许折行 + 整段可选 + 一键复制。复制**直接复用仓库已有的 `DocCopyAction`**（`DocCodeExample.tsx:31-52`）：它在非安全上下文下由 `CopyButton` 回退到 `execCommand('copy')`（`CopyButton.tsx:19,28-38`），失败时还会渲染一个可选中的只读 `textarea` 并弹 Toast——这三件事 v1 误记成 `CopyButton` 自带，实际只有 `DocCopyAction` 一起提供。视觉上只使用仓库现有的设计令牌（`bg-surface`、`border-border`、`text-muted`、`brand`、`rounded-card`、`shadow-card`），克制、贴合 Anthropic 的留白与 Supabase 的细线分区感，**不引入任何新依赖**（仓库硬性约定）。

---

## 2. 技术与架构设计

### 2.1 数据来源与优先级（核心决策）

网关对外地址无法从单一来源可靠获得，四种来源各有盲区，因此定义为按序回落的优先级链，并把「命中了哪一级」做成可测试的纯函数输出，而不是散落在组件里的条件判断。

| 优先级 | 来源 | 适用场景 | 盲区 |
| --- | --- | --- | --- |
| 1 | `window.location.origin`（挂载后） | 任何场景，用户实际访问的地址 | 首帧不存在 |
| 2 | `PUBLIC_BASE_URL`（环境变量） | CDN / 多层反代 / 对外域名与请求 Host 不同 | 需运维显式配置 |
| 3 | 转发头 `x-forwarded-proto` + `x-forwarded-host`/`host` | 标准 nginx 反代（已核实的 `deploy/ha/nginx-dev02-domain.conf:78,81` 设置了 `Host` 与 `X-Forwarded-Proto`；**未设 `X-Forwarded-Host`**，所以必须有 `host` 回落） | 未配置反代时缺 proto |
| 4 | `null` | 静态渲染、测试环境 | 渲染占位符 |

关键约定：**优先级 1 覆盖 2 与 3**。浏览器地址栏是「用户此刻真正在用的地址」的唯一权威来源；服务端的推算只为了让首帧不说谎，任何与浏览器不一致的情况都以浏览器为准。这与仓库既有做法一致：`use-doc-origin.ts` 已经信任 `window.location.origin`，`src/i18n/locale-action.ts` 与 `src/lib/auth.ts` 已经用 `x-forwarded-proto` 的首值判定 HTTPS（已核实两处规则一致）。

**不一致必须可见，不能静默（P2-4）。** 优先级 1 压过 2 有一个必要的例外：当 `PUBLIC_BASE_URL` **存在且与浏览器 origin 不同**时，说明运维认定对外地址与请求 Host 不同，这本身就是一条值得暴露的事实。此时仍以浏览器地址为**主展示值**（用户此刻用它就一定能连通），但在卡片下方加一行次级说明，同时列出 `PUBLIC_BASE_URL` 的值与「两者不一致」的原因，让用户自己判断该抄哪一个。这条只在 `variant="docs"` 出现——概览页保持克制。

### 2.2 为什么不复用 `useDocOrigin` 而新增契约

`useDocOrigin` 只有「客户端探测」一个来源，且**没有 try/catch**（已核实：`normalizeDocOrigin(window.location.origin)` 在校验失败时会抛错）。这个抛错路径在既有代码里被掩盖了，因为浏览器 origin 永远合法；但一旦把 `PUBLIC_BASE_URL` 也当作来源，非法值就会在渲染期抛异常，而下游 `buildDocSnippet` 里的 `validateDocOrigin`（已核实 `src/shared/api-docs/snippets.ts:25-31`）同样会抛错——两个抛错点叠加会把整个文档页打成白屏。因此新增 `useGatewayOrigin(initialOrigin)` 作为唯一入口：内部 `try/catch` 兜底为 `null`，并把状态**初始化为 `initialOrigin`、仅在 `useEffect` 中更新**，避免 React 的 hydration 不匹配（服务端渲染 A、客户端首帧渲染 B 会被 React 判为 hydration 错误）。

**两个调用点必须分开处理（P1-1 / P1-2）。** 已核实 `useDocOrigin` 只有两个调用点：

| 调用点 | 本轮处置 |
| --- | --- |
| `src/components/console/docs/DocsWorkbench.tsx:17,44` | **改**为 `useGatewayOrigin(initialOrigin)`，这是服务端值真正落地的唯一位置。 |
| `src/components/console/install/InstallWorkbench.tsx:8,112` | **不改**。安装页没有服务端取址入口，且其 `buildSkillInstallCommand` 只接受合法 origin；沿用现有 hook，行为与本轮之前逐字节一致。 |

`use-doc-origin.ts` 因此**保持原样**（仍由安装页使用），既不做「薄封装」也不删除。v1 让 `useDocOrigin` 变成 `useGatewayOrigin(null)` 的封装再让文档页调用它是自相矛盾的：常量 `null` 会把服务端渲染出的地址丢回闪烁。等安装页也需要 SSR 首帧时，再单独做一次迁移——届时它同样只需换成 `useGatewayOrigin(initialOrigin)`。

### 2.3 序列（时序）

```
Server Component（/console 或 /console/docs）
  └─ resolveRequestOrigin()            // src/gateway-origin/server.ts
       ├─ getPublicBaseUrl()           // src/lib/env.ts，非法返回 null，绝不抛错
       └─ headers() → {x-forwarded-proto, x-forwarded-host, host}
       └─ resolveGatewayOriginFromHeaders(...)  // 纯函数，返回 string | null
  └─ <OverviewLanding initialOrigin={origin} />  或  <DocsWorkbench initialOrigin={origin} … />
        └─ 首帧：initialOrigin 有值 → 直接渲染完整 BASEURL（无闪烁）
                  initialOrigin 为 null → 渲染 pending 占位（aria-busy + role="status"）

Client（挂载后）
  └─ useGatewayOrigin(initialOrigin)
       └─ useEffect: try { normalize(window.location.origin) } catch { null }
       └─ 若与 initialOrigin 不同 → setState（静默校正，不产生 hydration 警告）
       └─ 复制按钮 value = 组装后的完整 BASEURL
```

### 2.4 展示形态

概览页与文档页共享同一个组件 `GatewayBaseUrlCard`，但**挂载点不同**，这是 v1 最大的结构错误被修正的地方：

- **概览页（`/console`）**：新增**页面级包装组件** `OverviewLanding`，由 `src/app/console/page.tsx` 渲染它，它先渲染卡片、再渲染 `<OverviewPanel />`。
  **`OverviewPanel` 不做任何修改（P0-1）**，理由有二：(a) 它的成员分流是早返回 `if (auth.user !== null && !auth.isAdmin) return <MeUsagePanel />;`，卡片若放在组件内部的分流之前就必须重写这一行，而 `tests/ui/member-panels.test.tsx:378-380` 用 `toContain` **钉死了该行原文**；(b) `tests/ui/render.test.tsx:126,140` 与 `member-panels.test.tsx:401,412` 都以**无 prop** 方式渲染 `OverviewPanel`，包装层让这些既有用法一个都不必改，`class="skeleton` 恰好 8 次的断言（`render.test.tsx:133`）也就继续成立。包装层天然覆盖 admin 与 member 两种角色。
- **文档页（`/console/docs`）**：放在页头票签与标题之下、`AgentSkillCard` 之上（`DocsWorkbench.tsx:75` 的 `</header>` 与 `:80` 的 `<AgentSkillCard>` 之间），采用同一组件但 `variant="docs"`，直出三行表格（含「填到哪里」的环境变量名）加一行模型发现地址，因为它服务于「照着抄」的场合。

两处均包含：等宽地址、整段可选（`select-all`）、逐行复制按钮、一行说明「由当前访问地址自动推导」。

**复制交互复用 `DocCopyAction`（P1-3）**，不另写复制逻辑。它已具备本需求需要的一切：`disabled` 时渲染一个真正禁用的 `Button`（`DocCodeExample.tsx:38`，这正是 `content.test.tsx:18` 依赖的 `disabled` 出现处）、成功后弹 Toast、失败时把值摊进一个 `role="status"` 的只读 `textarea` 供手动选择（`:45-50`）、并给按钮加 `min-h-10`。**注意 `min-h-10` 必须由调用方传入（P2-5）**：`CopyButton` 自身的尺寸只有 `h-7`/`h-9`（28px/36px，`CopyButton.tsx:89`），40px 触控目标是 `className` 补出来的，`BaseUrlRow` 必须照 `DocCodeExample.tsx:38-39` 的写法显式传。

**pending 态不复用 `skeleton` 类（硬性）**：`render.test.tsx:133` 对 `class="skeleton` 做的是**精确计数** `toBe(8)`，多一个就红。pending 用 `role="status"` + `aria-busy` + 独立类名，且**不得**把 `undefined` 渲染成文本（同文件 `:136` 断言 markup 不含 `NaN|undefined`）。pending 文案直接复用既有的 `docs.originPending`（P2-7），不新造同义 key。

### 2.5 硬性工程约束（设计必须绕开的既有闸门）

以下约束来自对测试源码的直接阅读，**任何实现若忽略会导致既有测试变红**，因此写入设计而非留给实现者踩坑：

1. **控制台组件与页面禁止 import `@/lib/**`**。`tests/ui/pages.test.ts:135-141`「never imports src/lib from a console component or page」用正则 `/from\s+['"](@\/lib|\.\.\/.*lib|src\/lib)/` 扫描 `src/components/**` 与 `src/app/{layout,page,login,console}/**`。该正则按**文件自身源码**匹配、不含传递依赖，所以 `@/shared/...` 与 `@/gateway-origin/...` 都不触发它；但页面不能直接写 `from '@/lib/env'`。
2. **`src/shared/**` 的纯模块禁止 `next/headers` 与 `node:` 内置模块**。`tests/unit/api-docs/catalog.test.ts` 的 `visitDependencies`（`:31-65`）会断言依赖链中无二者，其内联断言还包含 `expect(file).not.toMatch(/src\/lib\//)`（`:34`）。**该守卫当前只枚举两个硬编码目录**（`:133-135` 走 `src/shared/api-docs`，`:145-149` 走 `src/shared/api-docs` + `src/shared/skills`），新目录默认不被扫到（P1-5）。因此：
   - `src/shared/gateway-origin/pure.ts`（零 import）→ 把该**单文件**加入 `catalog.test.ts` 的扫描列表，不遍历目录；
   - 服务端取址模块**不放在 `src/shared/`**，改放 `src/gateway-origin/server.ts`（与 `src/i18n/server.ts` 同级，那一层本来就允许 server-only 且允许 import `@/lib`），从而让 `src/shared/**` 的「零服务端依赖」不变量保持字面成立，不需要任何豁免；
   - 新增一条反向断言：`src/gateway-origin/` 中只有 `server.ts` 引用 `next/headers`（源码读取式断言，不调用 `visitDependencies`）。
3. **新文案必须走 i18n key**。`tests/ui/i18n-coverage.test.ts` 会禁止 `src/components`、`src/app` 中出现的英文硬编码：属性形式 `aria-label|title|placeholder|label|hint|loadingLabel|alt`（`:59-62`，含模板字面量形式 `:64-68`）、**对象属性形式 `label:` / `title:` / `description:` / `hint:` / `loadingLabel:`（`:70-73`，注意包含 `description`，且不包含 `alt`）**、以及 JSX 文本节点（`:75`）。判定阈值是**字面量 ≥4 字符且匹配「句子」**（至少两个以空格分隔的英文词，`:55-57`），所以单个单词不会被抓——但这不构成放宽的理由。同文件 `:489-494` 还禁止 `src/components`、`src/app/{layout,page,login,console}` 与 `globals.css` 出现任何汉字。豁免清单 `COPY_DEBT_ALLOWLIST` 的既有行只允许减少（`:521-529` 要求每一行仍有 debt）。→ 所有新文案进词典，组件内只写 `t('...')`。
4. **词典校验**。`tests/ui/i18n-dictionary.test.ts` 要求：中英 key 集合完全一致（`:32-34`）；zh 值非空、含汉字且与英文不同（`:57-66`）；占位符集合一致（`:69-76`）；花括号成对（`:78-86`）；key 必须匹配 `^[a-z]+(\.[A-Za-z0-9]+)+$`（`:96-101`）；**按钮/徽章类 key（正则 `\.(toLight|toDark|signIn|signOut|action|admin|member|adminOnly)$`）≤6 汉字**（`:119-125`）；`nav.*.label` ≤5 汉字（`:127-132`）。→ 新增 key 必须中英成对、`{origin}` 占位符两侧一致。
5. **无死文案**。`i18n-coverage.test.ts:550-565` 要求每个词典 key 至少在 `src/**` 中被引用一次。→ 共享组件只能有一套 key（P1-4），不能规划两套。
6. **`OverviewPanel` 首帧断言是精确计数**。`tests/ui/render.test.tsx:133` 断言 `class="skeleton` 恰好 **8** 次（4 个 `StatCardSkeleton` × 2 条 shimmer），`:134` 的 `aria-busy="true"` 是 **≥4 下界**，`:136` 断言 markup 不含 `NaN|undefined`。→ 卡片不得使用 `skeleton` 类名；且因为卡片挂在页面级 `OverviewLanding` 上，`OverviewPanel` 的这条断言连统计口径都不受影响。
7. **`OverviewPanel` 的角色分流行被原文钉死**。`tests/ui/member-panels.test.tsx:378-380` 断言 `OverviewPanel` 源码**包含** `if (auth.user !== null && !auth.isAdmin) return <MeUsagePanel />;`。→ 该行必须一字不改（这也意味着不能给 `<MeUsagePanel />` 加 prop）。卡片走 `OverviewLanding` 即可两全。
8. **静态渲染必须仍出现 `disabled`**。`tests/ui/api-docs/content.test.tsx:10-21` 用无 `initialOrigin` 的 `<DocsWorkbench initialSections={...} />` 静态渲染，并断言 HTML 含 `disabled`（来自 `DocCopyAction` 在无 origin 时渲染的禁用按钮，`DocsWorkbench.tsx:65-67`）。→ `initialOrigin` 必须是**可选参数、默认 `null`**。
9. **member 分支的负向断言**。`member-panels.test.tsx:402-408` 要求 member 渲染结果含 `My usage`/`Your traffic` 且**不含** `Relay activity`/`/api/admin/stats`；admin 渲染结果含 `Relay activity` 且不含 `Your traffic`（`:413-416`）。→ 新卡片的文案与路径不得使用这些字串；卡片只显示 `{origin}/api...`，天然不含 `/api/admin`。
10. **唯一 `fetch` 调用点**。`pages.test.ts:143-149` 要求整个控制台只有 `components/console/api/transport.ts` 出现 `fetch(`。→ 取址流程**不发任何网络请求**（纯推导），这也是本设计「零请求、零配额」的前提。
11. **环境变量读取集中在 `src/lib/env.ts`**。`tests/unit/env.test.ts` 对 `.env.example` 的交叉校验（`:148-159`、`:238-243`）只点名既有变量，并向 `src/lib/env.ts` 之外的 `process.env.X` 用法开火（`:246-259`）；虽未把新变量列入，但仓库约定是「可选变量统一写成注释形 `# NAME=`」（已核实 `.env.example:114,123` 等）且 accessor 归 `env.ts`。→ `PUBLIC_BASE_URL` 的 accessor 写在 `src/lib/env.ts`，模板里以 `# PUBLIC_BASE_URL=` 登记。
12. **`DOCS_VERSION` 被两处硬编码钉住（P0-2）**。`tests/unit/agent/docs-contract.test.ts:25` 是 `expect(DOCS_VERSION).toBe('1.10.0')`，`:48` 是 `expect(text).toContain('docsVersion: 1.10.0')`。→ 升版本必须同批修改该文件的这两处，并把它纳入回归基线；否则「§6.2 全绿」无法成立。

---

## 3. 文件 / 模块变更计划

### 3.1 新增文件

| 文件 | 意图（一句话） |
| --- | --- |
| `src/shared/gateway-origin/pure.ts` | 纯函数：协议前缀常量、完整 BASEURL 组装、转发头解析、严格校验与内网判定；零 import，客户端安全。 |
| `src/gateway-origin/server.ts` | 服务器端取址：读 `PUBLIC_BASE_URL` 与 `next/headers`，返回 `string \| null`，绝不抛错。（**不放在 `src/shared/`**，见 §2.5 第 2 条） |
| `src/components/console/gateway/use-gateway-origin.ts` | 挂载期校正 Hook：以 `initialOrigin` 初始化、`useEffect` 内用 `window.location.origin` 覆盖，异常兜底 `null`。 |
| `src/components/console/gateway/GatewayBaseUrlCard.tsx` | 两页共享的 BASEURL 卡片：两行主 BASEURL + 完整端点折叠区 + 逐行复制 + 派生说明。 |
| `src/components/console/gateway/BaseUrlRow.tsx` | 单行呈现：标签、等宽地址、可选环境变量名、复制按钮（保持单文件职责与行数阈值）。 |
| `src/components/console/gateway/OverviewLanding.tsx` | 概览页包装层：先渲染卡片、再渲染 `<OverviewPanel />`，使 admin 与 member 都看到且不改动 `OverviewPanel`。 |
| `tests/unit/gateway-origin/pure.test.ts` | 纯函数单测：组装、协议差异、非法输入、IPv6、转发头优先级、内网判定。 |
| `tests/ui/gateway-base-url.test.tsx` | 静态渲染与源码断言：两页都出现 BASEURL、SSR 无闪烁、无 CJK、无新增依赖。 |

### 3.2 修改文件

| 文件 | 变更意图 |
| --- | --- |
| `src/lib/env.ts` | 新增 `getPublicBaseUrl(): string \| null`：懒读 `PUBLIC_BASE_URL`，非法/非 http(s)/含路径或凭据一律返回 `null`（不抛错，因为渲染期崩溃代价过大）。 |
| `.env.example` | 以注释登记 `# PUBLIC_BASE_URL=https://router.example.com`，说明仅当对外地址与请求 Host 不同时才需设置。 |
| `src/app/console/page.tsx` | 变为 async，`await resolveRequestOrigin()` 后渲染 `<OverviewLanding initialOrigin={origin} />`（**不再**把 prop 传给 `OverviewPanel`）。 |
| `src/app/console/docs/page.tsx` | 同上，把 `initialOrigin` 传给 `DocsWorkbench`。 |
| `src/components/console/docs/DocsWorkbench.tsx` | 新增可选 prop `initialOrigin?: string \| null`（默认 `null`）；把 `useDocOrigin()` 换成 `useGatewayOrigin(initialOrigin)`；在 `AgentSkillCard` 之前插入 `<GatewayBaseUrlCard variant="docs">`。 |
| `src/components/console/docs/AgentSkillCard.tsx` | 有地址时显示推导出的 `{origin}/api`，替代只显示 `docs.originPending` 的现状。 |
| `src/components/console/docs/use-doc-origin.ts` | **不改**（`InstallWorkbench` 仍在用，见 §2.2）。此处显式列出以说明「为什么不改」。 |
| `src/i18n/messages/en/common.ts` | 新增 `common.baseUrl.*` 英文 key（单一命名空间，见 P1-4）。 |
| `src/i18n/messages/zh-CN/common.ts` | 同上中文 key（含 `{origin}` 占位符，两侧一致）。 |
| `src/shared/api-docs/catalog.ts` | `DOCS_VERSION` 由 `1.10.0` 升至 `1.11.0`（文档页可见内容增加 BASEURL 卡片，版本号需自证）。 |
| `tests/unit/api-docs/catalog.test.ts` | 把 `src/shared/gateway-origin/pure.ts` 这一**单文件**纳入「零服务端依赖」守卫；并断言 `src/gateway-origin/` 中只有 `server.ts` 引用 `next/headers`。 |
| `tests/unit/agent/docs-contract.test.ts` | 把两处 `1.10.0` 常量改成 `1.11.0`（P0-2）。这是升版本的强制前提，不是可选清理。 |
| `README.md` | 在 §6.4 / §6.5（Anthropic 与 OpenAI 两段 curl 示例）之后补一小段：两个 BASEURL 的差异与 `PUBLIC_BASE_URL` 的用途；改动后必须跑 `tests/users-admin-ui/readme-contract.test.ts`。 |

> 明确不改：`src/components/console/OverviewPanel.tsx`、`src/components/console/me/**`、`src/components/console/install/InstallWorkbench.tsx`、`src/shared/api-docs/snippets.ts`（其 `validateDocOrigin` 与 `buildDocSnippet` 的既有契约保持不变）、任何 `src/lib/media/**`、数据库结构、路由处理器。本功能**不新增任何 API 路由、不新增数据表、不新增依赖**。

---

## 4. 接口设计

### 4.1 纯模块 `src/shared/gateway-origin/pure.ts`（零 import）

```ts
/** 两种 SDK 客户端；直接 HTTP 没有 BASEURL 概念，故不在其中（P2-1）。 */
export type GatewayClientKind = 'anthropic' | 'openai';

/** 顺序即展示顺序；常量而非函数，避免无谓的可调用面（P2-6）。 */
export const GATEWAY_CLIENT_KINDS: readonly GatewayClientKind[] = ['anthropic', 'openai'];

export interface GatewayBaseUrls {
  /** 浏览器地址栏给出的 origin，如 https://router.example.com 或 http://10.0.0.5:3100 */
  readonly origin: string;
  /** Anthropic SDK / Claude Code 的 ANTHROPIC_BASE_URL，指向 .../api */
  readonly anthropic: string;
  /** OpenAI 兼容 SDK 的 base_url，指向 .../api/v1 */
  readonly openai: string;
  /** 直接 HTTP 的三条完整端点，供 curl 与模型发现场景使用 */
  readonly endpoints: {
    readonly messages: string;
    readonly chatCompletions: string;
    readonly models: string;
  };
}

/**
 * 严格校验并归一化 origin：仅 http/https、必须有 host、无 userinfo、无 path/query/hash。
 * 与 `normalizeDocOrigin`、`validateDocOrigin` 的判定保持一致（含 IPv6 方括号形式），
 * 但不抛错。
 * @returns 归一化后的 origin，或 null（调用方据此渲染占位）
 */
export function normalizeGatewayOrigin(value: unknown): string | null;

/** 由原始 HTTP 头推导 origin；`forwardedProto` 取首值，缺 proto 时回落 http。 */
export function resolveGatewayOriginFromHeaders(input: {
  readonly forwardedProto?: string | null;
  readonly forwardedHost?: string | null;
  readonly host?: string | null;
}): string | null;

/** 组装完整 BASEURL；`origin` 非法时返回 null。纯函数，不读全局。 */
export function buildGatewayBaseUrls(origin: string | null): GatewayBaseUrls | null;

/** 是否为内网/回环/`.local` 地址，供 `variant="docs"` 追加温和提示（见 R-9）。 */
export function isPrivateGatewayOrigin(origin: string): boolean;
```

协议差异以**常量表**表达，避免散落的条件分支（同时满足「圈复杂度 ≤10」）：

```ts
export const GATEWAY_CLIENT_PATHS: Readonly<Record<GatewayClientKind, string>> = {
  anthropic: '/api',
  openai: '/api/v1',
};
```

端点由 `origin + '/api/v1' + <suffix>` 一次性拼出，与 `GATEWAY_CLIENT_PATHS` 不重叠：`messages` = `{origin}/api/v1/messages`、`chatCompletions` = `{origin}/api/v1/chat/completions`、`models` = `{origin}/api/v1/models`。`models` 在 `variant="docs"` 里真实展示（模型发现），不是死字段（P2-6）。

**校验规则（`normalizeGatewayOrigin`）**：与 `snippets.ts:10` 的 `ORIGIN` 正则同构——`^https?://(主机名|\[IPv6\])(:端口)?$`，端口 1–5 位；另拒绝 userinfo、path（除 `/`）、`?`、`#`、空白、反斜杠与控制字符；长度上限 512。IPv6 的方括号形式必须通过（P2-2）。

### 4.2 服务器模块 `src/gateway-origin/server.ts`

```ts
/**
 * 当前请求的部署 origin。仅供 Server Component 使用；
 * 客户端组件与 `src/shared/**` 都不得 import 本文件。
 */
export async function resolveRequestOrigin(): Promise<string | null>;
```

实现要点（按序）：先 `getPublicBaseUrl()`（环境变量显式指定，最高确定性）；否则 `await headers()` 取 `x-forwarded-proto`、`x-forwarded-host`、`host` 交给纯函数；`headers()` 在静态渲染下会抛，因此整体包在 `try/catch` 中回落 `null`——与 `src/i18n/server.ts:26-35` 的既有容错风格逐字一致。

> **为什么本文件不在 `src/shared/`（P1-5）**：`src/shared/**` 的不变量是「零服务端依赖、不得 import `@/lib`」（`catalog.test.ts:34,56`）。本模块两者都要碰（`next/headers` + `@/lib/env`），放进该目录会让守卫要么必须开豁免、要么形同虚设。放在 `src/gateway-origin/` 与 `src/i18n/server.ts` 同级是仓库已有的成熟做法（那层注释明确写了「只有 Server Component 或 route handler 可以 import」）。页面 import `@/gateway-origin/server` 不触发 `pages.test.ts` 的 `@/lib` 禁令。

### 4.3 客户端 Hook `use-gateway-origin.ts`

```ts
/**
 * 部署 origin：服务端首帧用 initialOrigin，挂载后以 window.location.origin 校正。
 * 校正只在 useEffect 中发生，因此不会产生 hydration 不匹配。
 */
export function useGatewayOrigin(initialOrigin?: string | null): string | null;
```

调用方契约（P1-2）：`DocsWorkbench` 传真实 `initialOrigin`；`use-doc-origin.ts` 与 `InstallWorkbench` 本轮不动。任何地方都**不要**写 `useGatewayOrigin(null)` 来代替既有 hook——那等于把服务端值丢掉。

### 4.4 组件契约

```ts
export interface GatewayBaseUrlCardProps {
  /** 服务端推算的 origin；缺失时渲染 pending 占位。 */
  readonly initialOrigin?: string | null;
  /** `compact` 用于概览页，`docs` 用于文档页（直出完整端点与环境变量名）。 */
  readonly variant?: 'compact' | 'docs';
}

export interface OverviewLandingProps {
  /** 服务端推算的 origin；透传给卡片。 */
  readonly initialOrigin?: string | null;
}

export interface BaseUrlRowProps {
  /** 行标签（i18n key 由调用方翻译后传入，组件内不写英文）。 */
  readonly label: string;
  /** 要展示并复制的完整地址。 */
  readonly value: string;
  /** 可选：该值应写进哪个环境变量 / 客户端字段（仅 docs 变体展示）。 */
  readonly targetName?: string;
}
```

`BaseUrlRow` 的复制动作使用 `DocCopyAction`（`value={value} label={t('…')} className="min-h-10"`），从而同时得到「禁用态按钮」「失败 textarea 兜底」「Toast」「40px 触控目标」四件事（P1-3 / P2-5）。

### 4.5 i18n 命名空间

全部新 key 落在**已存在**的 `common` 命名空间（`src/i18n/messages/en/common.ts` 与 `zh-CN/common.ts`），零新增命名空间、零 `index.ts` 改动：

| key | en | zh-CN |
| --- | --- | --- |
| `common.baseUrl.title` | Gateway base URLs | 网关地址 |
| `common.baseUrl.derived` | Derived from the address you opened | 由当前访问地址自动推导 |
| `common.baseUrl.anthropic` | Anthropic SDK | Anthropic SDK |
| `common.baseUrl.openai` | OpenAI-compatible | OpenAI 兼容 |
| `common.baseUrl.endpoints` | Full endpoints | 完整端点 |
| `common.baseUrl.differs` | Configured `PUBLIC_BASE_URL`: {origin} | 已配置 `PUBLIC_BASE_URL`：{origin} |
| `common.baseUrl.privateHint` | This is a private network address; use your public domain for others. | 当前为内网地址，对外请以你的域名为准。 |

`common.baseUrl.derived` 与 `common.baseUrl.privateHint` 是「句子」形态但**必须走词典**（§2.5 第 3 条），且中文值含汉字、与英文不同、占位符两侧一致（§2.5 第 4 条）。`docs.originPending` 直接复用，不新增同义 key（P2-7）。

---

## 5. 数据模型

**无数据库变更**。本功能是纯展示层推导，不新增表、不新增列、不写 `request_logs`、不触碰 `settings`。所有数据都在内存中，形状如下：

```ts
// 组装结果（见 §4.1 GatewayBaseUrls）
{
  origin: 'https://router.example.com',
  anthropic: 'https://router.example.com/api',
  openai: 'https://router.example.com/api/v1',
  endpoints: {
    messages: 'https://router.example.com/api/v1/messages',
    chatCompletions: 'https://router.example.com/api/v1/chat/completions',
    models: 'https://router.example.com/api/v1/models',
  },
}

// 环境变量（可选、非秘密、不参与鉴权）
PUBLIC_BASE_URL: string | undefined   // 例：https://router.example.com
```

`PUBLIC_BASE_URL` 的判定规则（与 `getSessionSecret` 等 accessor 的「懒读 + 校验 + 明确失败」风格一致，但**失败不抛错**）：

| 输入 | 结果 |
| --- | --- |
| 未设置 / 空串 / 纯空白 | `null`（回落到转发头） |
| `http://host[:port]`、`https://host[:port]`、`https://[2001:db8::1]:443` | 归一化后的 origin |
| 带路径（`https://a.test/x`）、带 `?`/`#`、含 userinfo、非 http(s) | `null`（丢弃而非崩溃） |
| 长度 > 512 | `null` |

---

## 6. 测试与验收标准

### 6.1 新增测试

**`tests/unit/gateway-origin/pure.test.ts`**（node 环境，纯函数，无 DOM）

- AC-1 组装正确性：`buildGatewayBaseUrls('https://r.test')` 的 `anthropic === 'https://r.test/api'`、`openai === 'https://r.test/api/v1'`，且 `endpoints.messages === 'https://r.test/api/v1/messages'`、`endpoints.chatCompletions === 'https://r.test/api/v1/chat/completions'`、`endpoints.models === 'https://r.test/api/v1/models'`。**这条断言就是防止把 Anthropic 写成 `/api/v1` 的护栏**。
- AC-2 端口与 IPv6：`http://localhost:3210` → `anthropic === 'http://localhost:3210/api'`；`http://[::1]:3100` 与 `https://[2001:db8::1]` 同样合法且保留方括号（P2-2）。
- AC-3 非法 origin 一律 `null`，不抛错：`'javascript:alert(1)'`、`'ftp://a.test'`、`'https://u:p@a.test'`、`'https://a.test/x'`、`'https://a.test?x=1'`、`'//a.test'`、`''`、`null`、`undefined`、`123`、超 512 字符者。
- AC-4 注入防护：含空格、换行、反斜杠、`$(...)`、反引号、控制字符的输入一律 `null`（这些值曾用于代码片段拼装，必须在此挡住）。
- AC-5 转发头优先级：`{forwardedProto:'https', forwardedHost:'a.test'}` → `https://a.test`；`x-forwarded-host` 缺省时回落 `host`（`nginx-dev02-domain.conf` 未设该头，属常态路径）；`forwardedProto:'https, http'` 取首值 `https`；全部缺失 → `null`；`host` 含非法字符 → `null`。
- AC-6 幂等与纯性：同一输入两次调用结果相同；函数不读写任何模块级可变状态。
- AC-21 内网判定：`isPrivateGatewayOrigin` 对 `localhost`、`127.0.0.1`、`[::1]`、`10.x`、`172.16–31.x`、`192.168.x`、`*.local` 返回 `true`，对 `router.example.com`、`47.82.166.177` 返回 `false`（供 R-9 的提示使用）。

**`tests/ui/gateway-base-url.test.tsx`**（静态渲染 + 源码断言，不新增测试依赖）

- AC-7 概览页可见：`renderToStaticMarkup(<OverviewLanding initialOrigin="https://r.test" />)` 包含 `https://r.test/api` 与 `https://r.test/api/v1`，且同时包含 `<OverviewPanel>` 会渲染的内容（证明包装层没有吞掉原面板）。
- AC-8 文档页可见：`<DocsWorkbench initialSections={getApiDocSections()} initialOrigin="https://r.test" />` 同样包含两个 BASEURL。
- AC-9 无地址时不渲染垃圾：无 `initialOrigin` 时两处都只出现 pending 文案，markup **不含** `undefined`、`null`、`NaN`。
- AC-10 SSR 不闪烁：`initialOrigin` 有值时，首帧 HTML 已含完整地址（不出现 pending 文案）。
- AC-11 兼容既有调用方式：无 prop 渲染 `OverviewLanding`、`DocsWorkbench` 均不抛错；且**源码断言** `OverviewPanel.tsx` 仍原样包含 `if (auth.user !== null && !auth.isAdmin) return <MeUsagePanel />;`（P0-1 的护栏）。
- AC-12 源码断言：新组件不含汉字、不含 `fetch(`、不 import 任何新依赖、不出现 `truncate` 包裹地址、复制按钮带 `min-h-10`。
- AC-13 复制值正确：组件传给 `DocCopyAction` 的值等于对应 BASEURL（源码断言 `value={urls.anthropic}` / `value={urls.openai}` 一类绑定）。
- AC-22 无 skeleton 类：新组件源码不含 `skeleton`，且 `render.test.tsx` 的 8 次计数不变（由既有测试覆盖）。
- AC-23 不一致可见：`initialOrigin` 与 `PUBLIC_BASE_URL` 不同时，`variant="docs"` 的 markup 同时含浏览器 origin 与 `PUBLIC_BASE_URL` 的值（P2-4）。

### 6.2 回归基线（实现完成后必须全绿）

```
npx tsc --noEmit
npx vitest run tests/ui/pages.test.ts
npx vitest run tests/ui/render.test.tsx
npx vitest run tests/ui/member-panels.test.tsx
npx vitest run tests/ui/i18n-coverage.test.ts
npx vitest run tests/ui/i18n-dictionary.test.ts
npx vitest run tests/ui/api-docs
npx vitest run tests/unit/env.test.ts
npx vitest run tests/unit/api-docs/catalog.test.ts
npx vitest run tests/unit/agent/docs-contract.test.ts
npx vitest run tests/unit/gateway-origin
npx vitest run tests/ui/gateway-base-url.test.tsx
```

`tests/users-admin-ui/readme-contract.test.ts` 仅在改动 README 时必跑。`tests/unit/agent/docs-contract.test.ts` 之所以在列，是因为 `DOCS_VERSION` 被它硬编码钉住（P0-2、P2-8）。

### 6.3 验收标准（人工可核对）

| 编号 | 标准 |
| --- | --- |
| AC-14 | 打开 `/console`（admin 与 member 各一次），页面顶部可见两行 BASEURL，且地址与浏览器地址栏一致（含端口）。member 一次是关键：卡片来自 `OverviewLanding`，不依赖 `OverviewPanel` 的角色分流。 |
| AC-15 | 打开 `/console/docs`，可见同样两行 BASEURL 及完整端点，一键复制得到的就是页面所显示的字串。 |
| AC-16 | 把复制到的值填进 Anthropic SDK（`ANTHROPIC_BASE_URL`）与 OpenAI SDK（`base_url`），各发一次真实请求，分别命中 `/api/v1/messages` 与 `/api/v1/chat/completions` 并成功返回。 |
| AC-17 | 通过 nginx（`deploy/ha/nginx-dev02-domain.conf`）以 https 访问时，页面显示 `https://域名`，**不是** `http://` 或内网 IP。 |
| AC-18 | 在 80x24 等效窄视口下，地址自动折行、不溢出、不横向滚动，复制按钮仍可点中（≥40px）。 |
| AC-19 | 键盘 Tab 可依次到达两个复制按钮，Enter/Space 触发复制并有 Toast 反馈；失败时出现可手动选择复制的 textarea 兜底（二者均由 `DocCopyAction` 提供）。 |
| AC-20 | `/console/docs` 与 `/console` 的加载**不产生任何额外网络请求**（Network 面板除既有接口外无新增条目），不消耗任何配额。 |

---

## 7. 风险与缓解

| 编号 | 风险 | 影响 | 缓解 |
| --- | --- | --- | --- |
| R-1 | 反代未透传 `X-Forwarded-Proto`，SSR 推成 `http://`，用户照抄后误用 | 配置错误、请求失败 | 客户端 `window.location.origin` 优先级最高，挂载后立即纠正；同时在 `.env.example` 与 README 记录 `PUBLIC_BASE_URL` 作为确定性兜底 |
| R-2 | `PUBLIC_BASE_URL` 填了带路径或末尾斜杠的值 | `buildDocSnippet` 抛错导致文档页白屏 | `getPublicBaseUrl()` 严格校验、非法即 `null`，**永不抛错**；新 hook 内再 `try/catch` 兜底 |
| R-3 | 服务端渲染值 A、客户端首帧渲染 B → React hydration 不匹配 | 控制台报错、页面闪烁 | hook 以 `initialOrigin` 初始化 state，仅在 `useEffect` 中校正（设计硬性要求，见 §2.2/§4.3） |
| R-4 | 概览页新增卡片改变首帧 DOM 计数 | `render.test.tsx:133` 的 `skeleton === 8` 断言失败 | 卡片挂在页面级 `OverviewLanding`，`OverviewPanel` 不动，统计口径完全不变（P0-1 的附带收益） |
| R-5 | 给 `OverviewPanel` / `MeUsagePanel` 加 prop | `member-panels.test.tsx:378-380` 的原文断言与 `render.test.tsx` 的无 prop 渲染失败 | 明确不改这两个组件；AC-11 用源码断言锁死该行 |
| R-6 | 新文案写成硬编码英文 | `i18n-coverage.test.ts` 变红 | 全部走 `t('...')`；每加 key 同批补 zh-CN；跑词典测试确认无死文案；注意 `description:` 形式也在扫描范围内（P2-3） |
| R-7 | Anthropic 与 OpenAI 前缀写反 | 用户配置全部 404，且很难自查 | AC-1 用断言锁死两个前缀；页面上把「填到哪里」的环境变量名并列展示，减少照抄错误 |
| R-8 | 服务器端取址模块被客户端 import，把 `next/headers` 拖进浏览器包 | 构建失败或运行期报错 | `pure.ts` 与 `server.ts` 分居两个顶层目录（`src/shared/gateway-origin/` 与 `src/gateway-origin/`）；`catalog.test.ts` 只扫 `pure.ts`，并断言 `server.ts` 是唯一 `next/headers` 消费者 |
| R-9 | 本机 IP / 内网地址被当作「对外地址」公示在文档页 | 误导外部用户 | `isPrivateGatewayOrigin()`（AC-21）判定后，`variant="docs"` 追加 `common.baseUrl.privateHint` 一行温和提示 |
| R-10 | 地址较长导致移动端横向滚动 | 交互缺陷 | 地址容器 `break-all` + `whitespace-normal`，禁用 `truncate`；AC-18 覆盖 |
| R-11 | `DOCS_VERSION` 升级撞上硬编码断言 | 回归基线不绿，发布被卡 | §2.5 第 12 条把该测试列入必改与必跑清单（P0-2） |
| R-12 | 运维配了 `PUBLIC_BASE_URL`，页面却静默显示另一个地址 | 真实配置错误被掩盖 | 两者不一致时 `variant="docs"` 同时展示两个值（P2-4、AC-23） |

---

## 8. 实施顺序（供下游工程节点逐条执行）

1. `src/shared/gateway-origin/pure.ts` + `tests/unit/gateway-origin/pure.test.ts`（先测试后实现，AC-1~AC-6、AC-21 全绿）。
2. `src/lib/env.ts` 的 `getPublicBaseUrl()` + `.env.example` 注释行；跑 `tests/unit/env.test.ts`。
3. `src/gateway-origin/server.ts`；扩展 `tests/unit/api-docs/catalog.test.ts` 守卫（只扫 `pure.ts` + 反向断言）。
4. i18n key 落进 `common.ts`（en 与 zh-CN 成对）先行，再写组件，避免「先硬编码再补翻译」；跑 `tests/ui/i18n-dictionary.test.ts`。
5. `use-gateway-origin.ts` → `BaseUrlRow.tsx` → `GatewayBaseUrlCard.tsx`（自底向上，每个文件保持单一职责与行数阈值；复制一律走 `DocCopyAction`）。
6. 接入 `/console`：`page.tsx` 取址 → 新增 `OverviewLanding` 包装层。**不要**改 `OverviewPanel`。
7. 接入 `/console/docs`：`page.tsx` 取值 → `DocsWorkbench` 新增可选 prop → `useDocOrigin()` 换 `useGatewayOrigin(initialOrigin)` → `AgentSkillCard` 显示地址。
8. `DOCS_VERSION` 升至 `1.11.0`，同批改 `tests/unit/agent/docs-contract.test.ts` 的两处常量。
9. 跑 §6.2 全部回归；再改 README（§6.4 / §6.5 之后）并跑 README 契约测试。
10. 人工走 AC-14~AC-20（含 nginx https 场景、member 身份、窄视口）。

**完成判据**：§6.2 全绿（含 `docs-contract.test.ts`）+ §6.3 的 AC-14~AC-20 全部人工确认通过 + `git status` 只显示本计划列出的文件。

---

## 评审结论

**有条件通过。**

v1 的方向、协议前缀判断（Anthropic 走 `/api`、OpenAI 走 `/api/v1`）、四级优先级链、以及「绕开既有测试闸门」的工程意识都是对的，多数「已核实」条目复核后成立。但 v1 有两处会让计划无法按自身判据完成的结构性错误（P0-1 卡片挂载点与被钉死的源码行冲突；P0-2 版本号升级必然打红一个未列入清单的测试），以及五处必须补齐的一致性问题（P1-1~P1-5）。

以上 **P0（2 项）与 P1（5 项）已全部在正文 v2 中修正**，P2（8 项）已落成明确约束或验收项。放行条件如下，缺一不可：

1. `OverviewPanel` 与 `MeUsagePanel` 一个字符都不改，卡片一律由新增的 `OverviewLanding` 承载（`tests/ui/member-panels.test.tsx:378-380` 的原文断言必须原样通过）。
2. 服务端取址模块落在 `src/gateway-origin/server.ts`，**不得**放进 `src/shared/`；`src/shared/gateway-origin/pure.ts` 保持零 import，并被 `catalog.test.ts` 以单文件方式纳入守卫。
3. 复制交互一律复用 `DocCopyAction`，不自造复制逻辑、不改 `CopyButton` 的导出面。
4. 新增 i18n 文案只落在已存在的 `common` 命名空间，且每个 key 在 `src/**` 中真实被引用。
5. `DOCS_VERSION` 升到 `1.11.0` 的同一次改动里，必须同步更新 `tests/unit/agent/docs-contract.test.ts:25,48`，并把该文件加入回归基线。
6. `use-doc-origin.ts` 与 `InstallWorkbench.tsx` 保持原样；`DocsWorkbench` 必须把真实 `initialOrigin` 传给 `useGatewayOrigin`，不得传常量 `null`。

满足以上六条后即可进入实现；实现完成后按 §6.2 全量回归、§6.3 人工验收，本次评审不再需要第二次设计轮。

---

## 实施过程发现的方案缺陷

按本文件的 Constraint 要求，实现期间发现下列与本文件不符或缺失之处，一律记录于此并采用
修正后的做法，未静默偏离。

| 编号 | 位置 | 问题 | 实际做法 |
| --- | --- | --- | --- |
| I-1 | §4.5 词条表 | `common.baseUrl.anthropic` 的中文值被写成与英文相同的 `Anthropic SDK`，`common.baseUrl.openai` 的 `OpenAI-compatible` 亦是纯 ASCII。`tests/ui/i18n-dictionary.test.ts` 的「translates every key it is supposed to translate」要求中文值**含汉字且与英文不同**（`NON_TRANSLATED_KEYS` 只豁免 3 个既有 key），照表落地必红。 | 改为 `Anthropic 客户端` / `OpenAI 兼容客户端`，另补 `common.baseUrl.messages` / `chat` / `models` / `copy` 四个 key（文档页三行端点与逐行复制按钮需要可翻译标签）。已跑词典测试确认 12/12 通过。 |
| I-2 | §4.4 组件契约 | 只定义了 `initialOrigin`，但 AC-23 要求「`initialOrigin` 与 `PUBLIC_BASE_URL` 不同时同时展示两者」。客户端组件无法读环境变量，契约里也没有把 `PUBLIC_BASE_URL` 送达客户端的通道，AC-23 按原契约不可实现。 | `src/gateway-origin/server.ts` 增出 `resolveConfiguredOrigin()`；`GatewayBaseUrlCard` 与 `DocsWorkbench` 各增一个可选 `configuredOrigin?: string \| null`，仅 `variant="docs"` 且两值不等时渲染 `common.baseUrl.differs`。 |
| I-3 | §3.2 README 行 | 只写了「补一小段并跑 `readme-contract`」，未提及 README 行数被**两处**登记：`.claude-index/index.md`（`README.md 3193 行`）与 `.claude-index/config.md`（同一口径说明里也引用了 3193）。`tests/users-admin-ui/readme-contract.test.ts` 会按换行符口径复算每一处登记，只改 README 必红。 | README 增 §6.5.1 后行数 3193 → 3225，同批更新上述两个索引文件；`readme-contract` 59/59 通过。 |
| I-4 | §4.1 校验规则 | 「拒绝 path（除 `/`）」与 `snippets.ts:10` 的 `ORIGIN` 正则存在张力：后者不接受结尾 `/`。严格照抄既有正则会把 `PUBLIC_BASE_URL=https://router.example.com/`（最常见的运维笔误）整条丢弃。 | `normalizeGatewayOrigin` 的 `ORIGIN` 允许**至多一个**结尾 `/` 并在 `new URL` 归一化后返回不带斜杠的 origin；`tests/unit/gateway-origin/pure.test.ts` 的 AC-6 锁定该行为。其余路径、查询串、片段、凭据仍一律 `null`。 |
| I-5 | §6.1 AC-9 | 「无 `initialOrigin` 时 markup 不含 `/api/v1`」若以**整页**为作用域则不成立：`OverviewPanel` 自身文案就含 `/api/v1`（`Traffic that passed through /api/v1 ...`）。 | AC-9 的作用域收窄为卡片本身（`<GatewayBaseUrlCard />` 渲染结果），整页只断言不含 `undefined` / `NaN` / 裸 `null`。这是断言口径问题，产品行为与设计一致。 |

**实现落点与 §8 顺序一致**：`pure.ts` → `getPublicBaseUrl()` → `server.ts` + 目录守卫 →
`common.baseUrl.*` → hook/`BaseUrlRow`/`GatewayBaseUrlCard`/`OverviewLanding` → `/console` →
`/console/docs` → `DOCS_VERSION 1.11.0`（同批改 `docs-contract.test.ts:25,48`）→ 回归 →
README。放行条件 1–6 全部满足：`OverviewPanel` 与 `MeUsagePanel` 零改动；服务端取址在
`src/gateway-origin/server.ts`，`src/shared/gateway-origin/pure.ts` 保持零 import 并以单文件
纳入 `catalog.test.ts` 守卫；复制只走 `DocCopyAction`；新 key 全在 `common` 命名空间且被真实
引用；版本号与测试同批更新；`use-doc-origin.ts` 与 `InstallWorkbench.tsx` 原样保留，
`DocsWorkbench` 传的是真实 `initialOrigin`。
