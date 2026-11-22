# 用户订阅与支付（Subscription & Billing）设计文档

> 版本：**v4**（= v3 的 §15 第 2 轮加固设计 + 第 2 轮设计评审修订，即 §15 的"v2"；第 1 轮 v1→v2 见下方「评审记录」与文末「评审结论」，第 2 轮见「评审记录（第 2 轮）」与文末「评审结论（第 2 轮）」）　·　日期：2026-11-22　·　slug：`subscription-billing`
> 适用仓库：AragonRouter（Next.js 15 App Router + `node:sqlite` 单进程自托管网关）
> 语言：中文（与任务描述一致）；代码标识符、错误码、路由、列名保持英文，界面文案走 `billing.*` 中英双语 i18n。
> 本文只含设计，不含实现代码；所有"现状"断言均已在 2026-11-22 对照仓库源码核实（引用处标了文件）。

---

## 评审记录（第 2 轮：§15，设计评审节点，v3 → v4）

评审方式：逐节通读 §15（W2-1…W2-9、不变量、接口、测试、风险），并把其"现状"断言对照**已提交源码**（`a0c3371`）逐条核实：`maintenance.ts`、`orders.ts`（含 `listQueryCandidates` / `touchQueried` / `updated_at` 写入点）、`settle.ts`（`payableFrom` / `applyPaidOrder` / `recordOutcome`）、`providers/{index,zpay,notify}.ts`、`entitlement.ts`（`deny`、`reserveRequest`、`resetIso`）、`pricing.ts::windowStartOf`、`subscription-admin.ts::listSubscriptions`、`views.ts`、`overview.ts`、`events.ts`、`schema.ts`、`checkout-state.ts`、`billing-admin-shapes.ts` / `event-copy.ts`，以及 `Z-PAY-Install` 技能的回调重试表。结论：**无 P0**；发现 **3 个 P1、11 个 P2、2 个 P3**，P1 / P2 均已在 §15 正文修订（右列给出落点）。

已核实无误（不再赘述）：RD-1（队列只查 `pending`，到期时只问一次网关）、RD-2（`paidAccordingToGateway` 无超时参数，串行 await，≈ 17.5 min 上界成立）、RD-3（`OrderView` 无交付状态、`checkout-state` 把 `paid` 一律映成 `success`）、`settleOrder` 对 `expired / cancelled` 已可入账、`touchQueried` 不写 `updated_at`（故 `updatedAt` 可作"关闭时刻"）、`subscription_events.user_id` 可空（`admin_export` 无需绑定用户）、`settings` 表为自由键值（无白名单，`billing.health.*` 无需注册；`SEALED_SETTINGS` 是轮换脚本里的密文键清单，健康键不得进入）、`/api/admin/billing/orders/[id]` 与静态段 `export` 在 Next 路由里不冲突、`idx_orders_created` 足以支撑清扫查询、`csvCell` 当前只在 `provider-credentials/export.ts` 内。

| ID | 严重度 | 位置 | 问题（依据） | 处置（落点） |
|----|--------|------|--------------|--------------|
| RW2-1 | **P1** | W2-6 `exhaustedMembers` 与"用量 ≥ 100%"过滤 | 原文"一条联表 SQL，走 `plan_usage` 主键"**不可实现**：`plan_usage` 主键是 `(user_id, window_start)`，而 `window_start` 是**计算值**（付费：`period_start + floor((now − period_start)/30d) × 30d`；免费 / 无行 / 已过期：UTC 自然月，见 `windowStartOf`）；免费成员**没有 `subscriptions` 行**，其上限来自默认套餐。按"当前月"直接联表会让所有付费成员的用量读成 0，横幅 / 计数 / 过滤静默失真。且 `listSubscriptions` 是 `users LEFT JOIN subscriptions` 的游标分页，没有任何 `plan_usage` 连接。 | W2-6 改为：一个共用 SQL 片段 `EXHAUSTED_WHERE`（整数算术算出窗口起点，LEFT JOIN 套餐与默认免费套餐），同时被概览计数与列表过滤使用，并加"计数 = 过滤结果集"一致性测试 |
| RW2-2 | **P1** | W2-1 / W2-2 三态 `ask` | `ask(): 'paid' \| 'unpaid' \| 'unknown'` 无法表达"网关说已付但金额不符"（现 `paidAccordingToGateway` 把它并入 `false`，**什么事件都不写**）；W2-1 与测试表却要求"金额不符 ⇒ `amount_mismatch`、不履约"——设计自相矛盾，按字面实现会把金额不符判成 `unpaid` 并在迟到窗口内被反复查询、永不告警。另外清扫按 1/5/30 分钟阶梯重复查询同一单，若每次都写事件，单单最多约 76 条（10×1 min + 22×5 min + 44×30 min）。 | `ask` 改四态（加 `mismatch`，带网关金额）；`amount_mismatch` 每单**至多写一次**（写前查是否已有该订单的同类事件）；之后该单不再进入清扫候选（W2-1、W2-2、测试） |
| RW2-3 | **P1** | W2-4 额度用尽不加 `Retry-After` 的理由 | 理由"官方 SDK 会对 429 自动重试，数天的等待只会制造无效重试风暴"**技术前提不成立**：Anthropic / OpenAI 官方 SDK 对 429 **无论有无 `Retry-After`** 都默认重试 2 次（`Retry-After` 只影响间隔，且只认 ≤ 60 s）。去掉头并不能阻止重试；每次重试都会再写一行 `plan_quota_exceeded` 429 审计日志（`recordPlanDenial`），一次调用 = 3 行。两家 SDK 都支持响应头 `x-should-retry: false` 来关闭重试。 | 额度用尽的 429 增加 `x-should-retry: false`（RPM 的 429 不加，重试是期望行为）；仍不加 `Retry-After`；AC-18 与测试同步（W2-4） |
| RW2-4 | P2 | W2-1 编排 | "逐个 `touchQueried` → 经熔断器查询"：熔断后被跳过的候选也已被 `touch`，下次清扫要等 `lateSweepIntervalMs`（最长 30 min）——网关恢复后迟到付款者白白多等最多 30 分钟。 | 只在**真正发出请求**时 `touchQueried`（W2-1） |
| RW2-5 | P2 | W2-3 `received` 终态 | `checkout-state.ts` 的 `outcomeOfStatus(status)` 只看状态，`settle()` 是轮询、`mock-pay` 响应、`resume` 三条路径的**唯一汇合点**；只在"轮询"处特判会让 `mock-pay`（默认模式！）的 `paid + skipped` 仍显示成功，B-15 不成立。另外 `CheckoutResult.tsx` 的 `OUTCOMES: Record<CheckoutOutcome, …>` 与 `billing-copy.ts` 的状态语气表是穷尽 Record，加成员会编译失败，需列入文件计划。管理员"标记已处理"（`fulfillment_resolved`）会把 `fulfilled_at` 置位，此后 `delivery='delivered'`，语义应是"已处理"而非"已开通"。 | W2-3 补实现说明：`outcomeOfStatus` 改为接收 `OrderView`；三条路径共用；`received` 加入两个 Record；已处理文案 |
| RW2-6 | P2 | W2-6 健康键节流 | "每键至多 1 次 / 60 s"会让状态翻转滞后：`ok@t0`（已写）→ `fail@t0+10 s`（写）→ `ok@t0+20 s`（被节流）⇒ 卡片显示 `lastGatewayFailAt > lastGatewayOkAt` 的警告，直到下一次成功调用且过了节流窗；低流量时可长达数分钟。 | 状态**翻转**（ok↔fail）立即写，同态重复才节流（W2-6） |
| RW2-7 | P2 | W2-5 事件种类同步 | 事件种类在**三处**各有一份清单：`types.ts::EVENT_KINDS`、`components/console/api/billing-admin-shapes.ts::BILLING_EVENT_KINDS`、`event-copy.ts::EVENT_KIND_KEYS`（穷尽 Record）。设计只列了前者与 `event-copy`；漏改 `billing-admin-shapes.ts` 时前端读取器会把 `admin_export` 当作未知种类。 | §15.4 文件计划与 W2-5 补上第三处 |
| RW2-8 | P2 | W2-4 文档同步"实施节点先 grep 再定" | 已核实：`src/i18n/messages/{zh-CN,en}/docs.ts` 明确写了"429（`plan_quota_exceeded` 或 `plan_rate_limited`）"。新增 `error.code/…` 与 `x-should-retry` 属参考文档内容变化，不是"可能"。 | 定为必须更新中英文文案，`DOCS_VERSION` 1.5.0 → 1.6.0，同步两处钉子（W2-4） |
| RW2-9 | P2 | §15.1 RD-1 前提 | "二维码在订单有效期之后**仍可扫码支付**"被写成已核实事实。`Z-PAY-Install` 技能与协议文档**没有**给出二维码 / 订单有效期；已知的只有回调重试表（0/15/15/30/180/1800×4/3600 s，累计约 3.1 小时；第 1 轮 RV-2 写的"约 2 小时"偏短）。 | 改写为"未验证，按最坏情形设计"，新增 R-22；24 小时窗口保留为保守常量（W2-1、§15.8） |
| RW2-10 | P2 | W2-5 订阅导出 | `listSubscriptions` 的 `limit` 被钳到 ≤ 100（游标分页），5000 行导出必须循环取页；"过滤与列表一致"与"管理员不导出"需明确是先过滤后剔除。 | W2-5 写明游标循环、剔除管理员后再计数与截断 |
| RW2-11 | P2 | W2-7 打印 | "用 Tailwind `print:` 变体隐藏其余内容"对**门户渲染**的对话框不成立（页面根与弹窗是兄弟节点，无法从弹窗内部给兄弟加变体）。 | 改为一条全局 `@media print` 规则（`globals.css`）+ `data-print-root` 白名单；列入文件计划与走查（W2-7） |
| RW2-12 | P2 | W2-2 / `listQueryCandidates` | 慢网关下预算每拍只够问前几单；现有 `ORDER BY created_at ASC` 让最老的几单每拍都先被问（15 s 节流一过又合格），**较新的待支付单饿死**。清扫查询已按 `COALESCE(last_queried_at,0)` 排序，待支付查询没有。 | 待支付候选改为 `ORDER BY COALESCE(last_queried_at,0) ASC, created_at ASC`（W2-2） |
| RW2-13 | P2 | W2-6 "网关最近成功" | `queryOrder` 对 HTTP 200 + `code≠1`（如商户号 / 密钥错误）只返回 `paid=false`，装饰器会记为"成功"；清扫也会把一切判成 `unpaid`。"成功"只代表**网关可达**，不代表凭证有效。 | 卡片文案用"网关可达"；凭证有效性仍由设置页"测试连接"（`ping` 的 `bad_credentials`）判定，写明（W2-6） |
| RW2-14 | P2 | W2-1 / RV-2 | 未写明清扫是否依赖当前支付模式。 | 明确：**只依赖 ZPay 凭证完整，不看模式**（沿 RV-2）；凭证不完整时整段跳过（W2-1） |
| RW2-15 | P3 | W2-4 "最高档死胡同" | 企业版默认 `monthly_*_limit = 0`（不限量），默认配置下**不会用尽**；该分支仅在管理员给企业版设了上限后出现。 | 保留（成本仅一个文案分支），在 W2-4 注明触发条件，避免走查时按默认数据找不到该场景（W2-9 场景 4 需先改企业版上限造数据） |
| RW2-16 | P3 | W2-9 | 走查工具脚本放暂存目录不入库是对的，但仓库里 `docs/plans/**/verify/` 已有他处遗留的未跟踪脚本；本功能只提交 `walkthrough.md`，不得顺手 `git add` 目录。 | 在 W2-9 加一句 |

**范围与规模评估（right-sizing）**：9 个工作包相对"顶级产品"目标合理——3 个 P1 稳健性缺陷（RD-1…3）与验证债务（RD-8）是必须项；W2-5…W2-7（导出 / 健康与趋势 / 收据）属运营刚需或低成本补全，且都不新增表 / 列 / 错误码；"加量包"继续延后的理由成立。最重的两块是 `RevenueTrend` SVG 与 `ReceiptDialog` 打印，均为纯前端、可独立降级，不拖累后端 AC。未发现过度设计。

---

## 评审记录（v1 → v2，设计评审节点）

评审方式：逐节通读 v1 全文，并对照仓库源码核实其"现状"断言（`relay` 调用点、`persistLog`、`createApiKeyForActor` 与全部调用方、`resolveDailyLimit`、`withTransaction`、`withAuth`、`clientFingerprint`、`instrumentation.ts`、路由数钉子的计数方式、`request_logs` 列）以及 `Z-PAY-Install` 技能的协议要点。结论：**无 P0**；发现 **6 个 P1、7 个 P2**，全部已在正文修订（右列给出落点章节）。已核实无误的断言（不再赘述）：转发只有 `messages` 与 `chat/completions` 两个入口调用 `relay()`（`agent/fast/call.ts` 不经 `relay`、不写 `request_logs`）；`persistLog` 是日志唯一出口；`withTransaction` 为同步 `BEGIN IMMEDIATE` 且可嵌套；路由数钉子按 `route.ts` 文件计数，21 个新文件 ⇒ 151 → 172 成立；`request_logs` 含 `input_tokens / output_tokens / api_key_id` 与 `created_at` 索引，足以支撑回填统计。

| ID | 严重度 | 位置 | 问题 | 处置（v2 落点） |
|----|--------|------|------|----------------|
| RV-1 | **P1** | §5.3 用量窗口 / §5.6 | v1 把付费用量窗口定为整个订阅区间 `[period_start, period_end)`：买 12 期的用户全年只有"1 个月"的额度；管理员授予的**永久**订阅（`period_end NULL`）窗口永不滚动，"月额度"一旦用完就永远用完。与"月请求数 / 月 token 数"的产品语义矛盾。 | 改为"计量周期"：自 `period_start` 起每 30 天一个周期（常量 `USAGE_CYCLE_DAYS`），免费版仍为 UTC 自然月；新增 `resetsAt` 字段（§5.3、§5.6、§7.1、§7.2、R-16） |
| RV-2 | **P1** | §5.8.2 回调步骤 2 / `key_in_use` | 回调要求"当前模式为 zpay"，否则 `fail`。管理员把模式切回模拟（或清除密钥）后，**在途的真实付款回调会被拒绝**，ZPay 重试约 2 小时后放弃 ⇒ 用户付了钱不开通，直接违反红线 R2。 | 回调 / 重查 / 节拍兜底只依赖"ZPay 凭证完整"，**不看当前模式**；清除密钥在存在在途 zpay 订单时同样 `409 key_in_use`；设置页切回模拟时提示在途订单数（§5.8.2、§7.3、§9.3、§5.9） |
| RV-3 | **P1** | §5.2 / §5.3 | R2 规定"迟到的付款仍履约"，但 v1 没定义**履约时用户状态已变化**怎么办（旧订单被"新建订单取消旧 pending"后用户又买了别的套餐、或迟到的 `new` 订单到达时用户已是同档 / 更高档）。未定义 = 实现者各写各的，可能降级、重复折抵或抛错回滚（回滚 ⇒ ZPay 反复重试 ⇒ 永不收敛）。 | 新增 §5.3.1「履约时的状态漂移」：履约**永不抛业务异常**，按当前状态确定性地落到 激活 / 顺延 / 切换 / "已收款待人工处理（不降级）" 四种之一，并有事件与管理员待办入口（§5.3.1、§7.3、附录 C/D） |
| RV-4 | **P1** | §5.8.2 `clientip` | v1 写"取 `clientFingerprint(request)`，取不到回落 `127.0.0.1`"。核实源码：`clientFingerprint` 在无代理头时返回字符串 `'local'`，有代理头时返回**未校验**的首个 XFF 片段——都不一定是 IP。技能明确 `mapi.php` **要求** `clientip` 为用户 IP，非 IP 值可能被商户通道拒绝，导致真实支付无法下单（模拟模式测不出来）。 | 新增 `resolveClientIp(request)`：取 XFF 首项 / `x-real-ip`，经 `net.isIP()`（走 `alerts/node-builtins.ts`）校验，不合法回落 `127.0.0.1`（§5.8.2 表、§10.2） |
| RV-5 | **P1** | §5.10 A/B、`createOrder` | `createOrder` 既要"取消旧 pending + 插入新单"又要 `await` 外部 `createPayment`。`withTransaction` 是同步事务，**不能跨 `await`**；若把 HTTP 放进事务外而不加条件更新，同一用户并发下单会让先发的请求把二维码写到已被取消的订单上，并把一张已作废的单展示给用户。 | 新增 §5.2 末「`createOrder` 并发协议」：同步事务建单 → 事务外 `await` → 条件 `UPDATE … WHERE status='pending'`，丢失则 `409 order_superseded`（§5.2、§7.2、附录 D） |
| RV-6 | **P1** | PD-8 / §12.1 回填 | v1 只对 `tier=basic` 的重度用户补永久套餐；但 `standard → basic`（月 1 万次）、`premium → advanced`（月 5 万次）的存量重度用户同样可能一上线就被限额截断，且 v1 只看请求数、忽略 token 上限。"存量用户不掉档"（AC-11）因此不成立。 | 回填改为统一规则：以档位映射出基线套餐，再向上取**第一个能容纳其近 30 天请求数与 token 数**的套餐，永久授权；RPM 无法回填，写入发布说明（PD-8、§12.1、§10.2） |
| RV-7 | P2 | §5.6 步骤 3/4 | 注释"只记录被放行的请求"，但步骤顺序是先查 RPM、后原子预占请求额度；若 RPM 通过就记入窗口、随后月额度拒绝，被拒请求也消耗了 RPM。 | 明确：RPM 检查只读，**两关都通过后才写入滑窗**（同步代码块内，无竞态）（§5.6） |
| RV-8 | P2 | §7.1 `GET /api/billing/plans` | 公开接口返回 `paymentMode`，等于向公网广播"模拟支付开着，注册即可免费企业版"。 | 去掉该字段；运维探测改看管理员概览 `mockModeOn`（§7.1、R-1） |
| RV-9 | P2 | §5.3 `quote` | 管理员可改价后出现"价格相等的不同套餐"，v1 的 `>` 比较会把它判成降级而 409，用户无路可走。 | "更高档"= 现价更高，价格相等时 `sort_order` 更大（§5.3） |
| RV-10 | P2 | §5.6 Key 数上限 | 未说明管理员经 `/api/admin/keys` 为成员代建 Key 是否受限（核实：该路径同样调用 `createApiKeyForActor`）。 | 明确：成员自助与 Skill 安装受限；管理员代建不受限但计入数量（§5.6） |
| RV-11 | P2 | §2.2 / §5.6 | 未声明 `/api/v1/agent`、`/api/v1/capabilities*`、`/api/v1/media/*` 是否计入套餐请求数 / RPM。 | 明确：不计入（媒体走自己的日配额；其余不触达 LLM 上游成本），并在 `/api/v1/plan` 文档说明（§2.2、§5.7） |
| RV-12 | P2 | §5.2 / B-2 | 未写明 `settleOrder` 事务内不得 `await`（二次主动查询必须在事务之前完成）。 | 写入 §5.2 与 B-2 守护手段 |
| RV-13 | P2 | §10 | 针对以上修订补测试用例。 | §10.2 各文件追加用例（见各行"v2 增"） |
| RV-14 | P2 | §12.1 | 免费版默认 `rpm_limit=10` 对 Agent 类客户端偏紧，且无法回填。 | 不改默认值（数据，管理员可调）；写入发布说明与 §12.1 |

---

## 0. 一页纸摘要（先读这个）

**做什么。** 给网关加一层「订阅 + 支付」：

1. 四个套餐：**免费版 `free` / 基础版 `basic` / 高级版 `advanced` / 企业版 `enterprise`**，默认标价 **0 / 0.10 / 0.20 / 0.50 元（每 30 天）**，价格与全部限额由管理员在界面里改，不写死在代码里。
2. 支付走 **ZPay（易支付 EPayAPI 协议）**，但**默认是「模拟支付」**：用户走完一遍完整的收银流程（选套餐 → 确认订单 → 模拟收银台 → 成功页）即开通订阅，不扣真钱。管理员在 **设置页** 把支付方式切到「真实支付（ZPay）」并填商户信息后，同一套流程改走 ZPay 的扫码支付 + 异步回调。
3. 用户有「订阅」界面：看当前套餐 / 用量 / 到期时间，购买 · 续费 · 升级 · 取消，看订单历史。管理员有「订阅管理」界面：**增 / 删 / 改 / 查**任意用户的订阅，查订单、重新查询支付状态、标记退款、改套餐属性。
4. **订阅与 API 调用硬绑定**：套餐决定该用户 `ar-` Key 的 ① 可用模型档位（复用现有 tier 授权矩阵）② 月请求数 ③ 月 token 数 ④ 每分钟请求数 ⑤ 可持有的 Key 数 ⑥ AI 媒体能力的日配额倍率。网关在转发前一次性判定，超额直接 `429` 且不触达上游。

**怎么落地（一句话架构）。** 新增 `src/lib/billing/`（纯逻辑 + 仓储 + 支付提供方）、5 张表（45 → 50）、**21 个路由处理器（151 → 172）**、2 个页面（`/console/billing` 成员、`/console/subscriptions` 管理员）+ 设置页一张「支付与订阅」卡片、`billing` i18n 命名空间；对既有代码只有 **6 处最小接缝**（两个转发入口加一次 `authorizePlanUsage`、`persistLog` 记 token、`createApiKeyForActor` 查 Key 数、`resolveDailyLimit` 乘倍率、`users` 删除钩子、`instrumentation.ts` 起维护节拍）。LLM 转发主路径（`proxy.ts` / `route-relay.ts`）**不改**。

**三条红线（任何实现都不得违反）：**

- **R1 永不静默回落到模拟支付。** 管理员选了「真实支付」后，ZPay 不可达或配置错误只会让下单失败（`502 payment_gateway_unavailable`），绝不会"顺手"开通订阅。
- **R2 一笔付款最多开通一次，且付款必到账。** 回调 / 主动查询 / 管理员重查三条路径共用一个幂等的"订单 → 已支付 → 履约"事务；已过期或已取消的订单在 ZPay 报告已付款时仍然履约（钱已经收了）。
- **R3 套餐校验在上游调用之前，且失败即关闭。** 套餐闸门解析异常时按"最低套餐的限额"处理而不是放行；被拒请求不消耗配额、不触达上游。

---

## 1. Overview（概述）

### 1.1 背景与现状

AragonRouter 是单进程自托管 LLM / 媒体网关：账号（`admin` / `member` 两种有效角色）、`ar-` 客户端 Key、用户档位 `users.tier ∈ {basic, standard, premium}` → 模型授权矩阵、AI 媒体能力的日配额、Agent 智能加持层。**目前没有任何计费、订阅或支付代码**（全仓库仅有的 "subscription" 字样属于机场节点池的订阅源，与本功能无关；本文一律称"套餐订阅"以示区别）。档位今天只能由管理员在账号管理里手动改，没有额度概念，成员想"升级"只能找管理员。

### 1.2 要建什么、为什么

用户要的是一个"顶级产品"级的订阅与支付闭环，而不是一个收款按钮：

- **闭环**：看到套餐 → 下单 → 付款 → 立即生效 → 用量可见 → 到期 / 续费 / 升级 → 管理员可干预、可审计。
- **可演示、可上线两用**：默认模拟支付让整套流程今天就能完整走通（含失败、取消、超时分支）；真实支付只是"换一个 provider"，不改业务流程。ZPay 对接严格按 `Z-PAY-Install` 技能的协议（`mapi.php` 下单、MD5 签名、GET 异步回调、`api.php?act=order` 主动查询兜底、金额与幂等校验）。
- **订阅即权限**：这是和普通"收款页"最大的区别。套餐不是一个展示标签，而是网关实时执行的授权与限额。因此订阅状态变化（购买、到期、管理员改动）必须**原子地**同步到 `users.tier`，让现有的模型档位闸门、媒体能力档位闸门、Agent 功能档位闸门**零改动**地跟随订阅。

### 1.3 设计原则

1. **订阅是真相之源，`users.tier` 是它的投影。** 所有读取 `users.tier` 的既有代码保持不变；只有订阅服务在同一事务内写它。
2. **复用优先，接缝最小。** 复用 `settings` 键值表、`seal/open` AES-256-GCM、`withAdmin/withAuth` 守卫（含 RW-1 Cookie 写防线）、`withTransaction`、`capability_quotas` 的"原子 UPDATE 预占"手法、`instrumentation.ts` 的维护节拍、`components/ui` 设计系统。
3. **金额一律整数分。** 数据库、业务逻辑、比较全部用整数分（`price_cents`）；只在与 ZPay 交互与界面展示处转换成 `"0.10"`。杜绝浮点。
4. **状态机显式、转换幂等。** 订单与订阅各有一张转换表（§5.2、§5.3）；每个转换是带 `WHERE status IN (...)` 的条件 `UPDATE`，靠 `changes` 判输赢。
5. **默认安全。** 密钥只入库加密、永不回显；回调先验签再碰库；管理员的危险动作（切换到真实支付、删除订阅）有二次确认与审计。

### 1.4 关键产品决策（含对需求歧义的处理）

| # | 决策 | 理由 / 可回退性 |
|---|------|----------------|
| PD-1 | **价格歧义**：需求写"免费版/基础版/高级版/企业版 … 价格分别为 0.1/0.2/0.5 元"，四个版本三个价格。取 **免费 0.00、基础 0.10、高级 0.20、企业 0.50**（元 / 30 天）。 | 免费版天然为 0；其余三档与三个价格按顺序对应；全部是 `billing_plans.price_cents` 数据，管理员在界面改，不是代码改动。 |
| PD-2 | **"根管理员" = 现有的 `admin` 角色。** 仓库只有 `admin` / `member` 两种角色，没有"根"标记；支付配置与订阅管理沿用 `withAdmin`。所有"仅根管理员"检查集中在一个函数 `assertBillingConfigAdmin(context)`，将来引入 root 标记只改这一处。 | 不为一个措辞新增角色体系；风险与缓解见 §11 R-3。 |
| PD-3 | **套餐固定为四个 id**（`free` `basic` `advanced` `enterprise`），属性可编辑，**不支持新增 / 删除套餐**。 | 把 `PlanId` 做成 TS 联合类型，全链路类型安全；需求里的"增删改查"指**用户的订阅**，不是套餐目录。扩展路径见 §14。 |
| PD-4 | **预付费、无自动续费。** ZPay 是一次性扫码支付，不能代扣。订阅 = 买一段时长（`periods` × `period_days`，默认 30 天，`periods` 1–12）；到期自动降为免费版；可在到期前续费叠加时长。 | 诚实反映支付能力；界面在到期前 7 天 / 3 天提醒。 |
| PD-5 | **变更策略**：同档续费 = 顺延；**升级**（目标价格更高）= 立即切换，已付剩余价值按天折抵；**降级**不允许在付费期内直接做（`409 downgrade_not_allowed`），用户可"取消订阅（放弃剩余时长，回到免费版）"后再买低档，或等到期。 | 折抵+立即生效是 SaaS 通行做法；禁止付费期内降级避免"先买贵的、折抵后退成便宜的"套利与复杂的反向折抵。 |
| PD-6 | **管理员授予的订阅**可以没有到期时间（`period_end IS NULL` = 永不过期），也可以带到期时间；管理员授予不产生订单、不参与折抵（`price_paid_cents = 0`）。 | 满足"管理员增删改查订阅"；也用于存量用户迁移。 |
| PD-7 | **管理员账号不受套餐限制**（与现有"管理员不受档位 / 媒体配额限制"一致）；系统级 Key（`owner_user_id IS NULL`）同样不受套餐闸门约束。 | 保持既有语义，见 `resolveKeyAccess`。 |
| PD-8 | **存量用户迁移（v2 统一规则）**：升级后首次启动做一次幂等回填，对每个无订阅行的非管理员：① 由 `users.tier` 得到**基线套餐**（`basic`→`free`，`standard`→`basic`，`premium`→`advanced`）；② 统计其名下 Key 近 30 天 `status<400` 的请求数 `r` 与 token 数 `t`（`request_logs ⋈ api_keys`，走 `idx_request_logs_created_at`，一条 `GROUP BY`）；③ 自基线起按 `sort_order` 向上取**第一个**满足（`monthly_request_limit=0 或 ≥ r`）且（`monthly_token_limit=0 或 ≥ t`）的套餐，取不到则取 `enterprise`；④ 若结果是 `free` 不建行，否则建 `source='legacy'`、`period_end NULL`（永不过期）的订阅行。 | 不让任何存量用户因为上线计费而"掉档"或被截断（AC-11）；回填失败不影响启动（仅 warn）。RPM 与 Key 数无法按历史回填，见 §12.1 发布说明。 |

---

## 2. Scope（范围）

### 2.1 本期要做

- 四个套餐的数据模型、管理员编辑、用户端展示与对比。
- 订阅生命周期：开通 / 续费 / 升级 / 取消 / 到期降级 / 管理员授予-修改-撤销。
- 订单与支付：模拟支付提供方（含成功 / 失败 / 取消分支）、ZPay 提供方（下单、验签、回调、主动查询、重查）、订单状态机、过期清理。
- 套餐 ↔ API 调用绑定：模型档位投影、月请求数、月 token 数、RPM、Key 数上限、媒体日配额倍率；`GET /api/v1/plan` 给 Key 持有者自查。
- 设置页支付配置（模式切换、ZPay 商户信息、站点公网地址、渠道开关、订单有效期、套餐限额执行总开关）。
- 成员页 `/console/billing`、管理员页 `/console/subscriptions`、账号管理里的"订阅"列与抽屉、顶栏套餐徽标。
- 审计时间线、概览统计、维护节拍、i18n 中英双语、README 新章节、测试与验收。

### 2.2 本期明确不做（及扩展路径）

| 不做 | 原因 | 扩展路径 |
|------|------|----------|
| 自动续费 / 代扣 | ZPay 无此能力 | 换 provider 时在 `PaymentProvider` 增加 `charge()` |
| 套餐新增 / 删除、套餐内多价格（年付折扣、优惠券） | 见 PD-3 | `billing_plans` 去掉 id 枚举 + 增加 `price_tiers` |
| 向 ZPay 发起真实退款 | skill 明确"默认不实现"；金额小 | `mark-refunded` 之后接 `api.php?act=refund`（接口已预留 provider 方法） |
| 发票 / 税务 | 无需求 | 订单表已含全部字段，另做导出 |
| 多实例共享 RPM 窗口 | 项目声明"不做多实例" | RPM 窗口换成 SQLite 表或外部缓存 |
| 逐请求响应头回显余量（`x-aragon-plan-*`） | 要改转发响应路径，违反"主路径不改" | 由 `GET /api/v1/plan` 提供，已够用 |
| 把 `/api/v1/agent`、`/api/v1/capabilities*`、`/api/v1/media/*` 计入套餐请求数 / RPM（RV-11） | 它们不经 `relay()`、不产生 LLM 上游成本；媒体已有自己的日配额与倍率 | 如需，在对应路由补 `authorizePlanUsage` 一行即可 |
| 把套餐限额写进 `request_logs` 新列 | 该表列数被测试钉住（29 列） | 被拒请求用 `error` 值 `plan_quota_exceeded` / `plan_rate_limited` 留痕 |
| 邮件 / 站内信通知 | 项目没有通知渠道 | 复用 `alerts` webhook，另迭代 |

---

## 3. 产品模型与体验原则

### 3.1 默认套餐目录（种子数据，`INSERT OR IGNORE`，管理员改动重启不丢）

| 字段 | 免费版 `free` | 基础版 `basic` | 高级版 `advanced` | 企业版 `enterprise` |
|------|--------------|---------------|-------------------|---------------------|
| 标价 `price_cents` / 周期 | 0 / — | **10**（0.10 元）/ 30 天 | **20**（0.20 元）/ 30 天 | **50**（0.50 元）/ 30 天 |
| 模型档位 `tier`（投影到 `users.tier`） | `basic` | `standard` | `premium` | `premium` |
| 月请求数 `monthly_request_limit`（0 = 不限） | 1 000 | 10 000 | 50 000 | 0（不限） |
| 月 token 数 `monthly_token_limit`（输入+输出，0 = 不限） | 200 000 | 2 000 000 | 10 000 000 | 0（不限） |
| 每分钟请求数 `rpm_limit`（0 = 不限） | 10 | 30 | 60 | 300 |
| 有效 Key 数上限 `max_active_keys` | 2 | 5 | 10 | 50 |
| 媒体日配额倍率 `media_quota_pct`（100 = 能力默认值） | 50 | 100 | 200 | 500 |
| 推荐徽标 `highlight` | 否 | 否 | **是** | 否 |
| 可购买 `enabled` | 否（不可购买） | 是 | 是 | 是 |

> 套餐名称与简介默认值（`name_zh/en`、`description_zh/en`）：免费版 Free「个人试用与小流量验证」；基础版 Basic「日常开发与轻量自动化」；高级版 Advanced「团队协作与高频调用」；企业版 Enterprise「不限量调用与更高并发」。名称/简介为管理员可编辑文案，特性列表（bullet）**由限额字段自动生成**，不手写，避免文案与实际限额漂移。
> "免费版"价格恒为 0、`enabled=0`（不可购买）、`is_default=1`（无订阅 / 订阅过期时落到它）；这三条由服务层强制，PATCH 不能改。

### 3.2 套餐 ↔ 既有档位的关系

现有授权矩阵（`model_tier_grants`、`capability_tier_grants`、`agent_tier_grants`）按 3 个 tier 授权，**本期不新增 tier、不改矩阵**。四个套餐通过 `billing_plans.tier` 映射到三档（企业版与高级版共享 `premium` 模型授权，差异体现在限额上）。映射管理员可改（PATCH 套餐的 `tier`）。这样现有三张矩阵、`GET /api/v1/models`、`authorizeModelAccess`、`authorizeCapabilityAccess` 全部自动跟随订阅。

### 3.3 体验原则（Anthropic 的克制 + Supabase 的信息密度）

1. **克制、安静、确定。** 沿用现有设计令牌（`tailwind.config.ts` 的 `bg/surface/surface-2/border/text/muted/brand/success/warning/danger`，亮 / 暗双主题）；不引入新色板、不用渐变大色块。强调靠**排版层级、细边框、等宽数字**，不靠装饰。
2. **一屏回答三个问题**：我现在是什么套餐？用了多少、还剩多少？下一步最合理的动作是什么（升级 / 续费 / 无）？
3. **用量用进度条 + 阈值语义色**：< 80% 中性；80–99% `warning`；100% `danger`；文字同时给出绝对值（`7,420 / 10,000`）与剩余，数字等宽、千分位。
4. **危险动作要摩擦，普通动作零摩擦**：购买 / 续费一次确认；取消订阅、删除订阅、切换到真实支付需要二次确认（后者需输入 `ZPAY`）。
5. **模拟支付要"看得出来是模拟"**：成员侧收银台与管理员侧都有固定的「模拟支付 · 不会产生真实扣款」徽标；管理员页顶部在模拟模式下有常驻警示条（"任何成员都可免费开通任意套餐"）。
6. **永远可恢复**：支付中关闭弹窗不丢订单——订单保留 30 分钟，回到页面能"继续支付 / 取消订单"。
7. **无障碍**：弹窗用现有 `Modal`（焦点陷阱 / Esc）；支付状态变化放进 `aria-live="polite"`；所有图标按钮有 `aria-label`；颜色不是唯一信息载体（状态徽标带文字）；`prefers-reduced-motion` 下关闭进度条动画。
8. **双语完整**：每个新文案同时给 `en` 与 `zh-CN`（类型系统强制键集合一致）。

---

## 4. 不变量（与既有 I-1…I-5 并列，前缀 `B-`）

| 编号 | 不变量 | 守护手段 |
|------|--------|----------|
| B-1 | `users.tier` 只由订阅服务写（以及遗留的管理员 PATCH 通道，见 §5.4）；订阅变更与 tier 投影**同一事务** | 单一函数 `applySubscriptionChange`；测试：事务中途抛错 → 订阅与 tier 都不变 |
| B-2 | 订单 `paid` 转换幂等：同一订单并发 N 次回调 / 查询，只履约一次 | 条件 `UPDATE … WHERE status IN (…)` + `changes===1` 才履约；`settleOrder` 事务体**同步、不含 `await`**（二次主动查询必须在进入事务之前完成）；测试并发回调 |
| B-3 | 模拟支付只能完成 `provider='mock'` 的订单，且仅当当前模式为 `mock` | `mock-pay` 路由双重校验；测试：zpay 订单调 mock-pay → 409 |
| B-4 | ZPay 密钥永不出现在任何响应、日志、审计 `detail`、错误信息里 | `seal()` 入库；GET 只回 `keyConfigured` + `keyHint`；测试扫描响应；轮换脚本覆盖该设置键（§8.4） |
| B-5 | 回调**先验签再访问数据库**；验签失败返回 `fail` 且不写库 | notify 处理器第一步；测试：坏签名时 0 次 DB 调用 |
| B-6 | 金额只比较整数分；回调 `money` 与订单 `amount_cents` 不等 → 拒绝（`fail`）并留痕 | `parseMoneyToCents` 严格正则；测试多种畸形金额 |
| B-7 | 套餐闸门**失败即关闭**；管理员与系统级 Key 豁免 | 见 §5.6；测试：闸门内部抛错 → 429 / 500 而非放行 |
| B-8 | 被套餐闸门拒绝的请求：不触达上游、不扣请求额度、写一行 `status=429` 审计日志 | 与 `tier_denied` 同构；测试 |
| B-9 | 请求额度预占是单条原子 `UPDATE`：N 个并发请求对限额 M 恰好放行 M 个 | 复用 `reserveQuota` 的写法；测试循环 50 次 |
| B-10 | 过期是**惰性 + 节拍**双保险：读到 `period_end <= now` 即当场降级，不依赖后台任务存活 | 测试：不启动节拍也会降级 |
| B-11 | 一个用户同一时刻至多 1 张 `pending` 订单 | 部分唯一索引 `ux_orders_one_pending`；新建订单先取消旧的 pending |
| B-12 | 订单与审计事件**不随账号删除而删除**（财务记录），只冗余保存 `username_snapshot` | 无外键；删除账号只清订阅与用量 |

---

## 5. Technical Design（技术设计）

### 5.1 总体架构与模块分层

```
                 ┌──────────── 成员 / 管理员浏览器 ────────────┐
                 │ /console/billing   /console/subscriptions   │
                 │ /console/settings(支付卡片) /console/users   │
                 └───────────────┬─────────────────────────────┘
                                 │ 会话 Cookie（withAuth / withAdmin，含 RW-1 写防线）
   ar- Key 客户端                 ▼
 ┌───────────────┐   ┌──────────────────────── src/app/api ───────────────────────────┐
 │ /api/v1/*     │   │ me/subscription · me/orders · billing/plans · billing/zpay/notify │
 │ messages      │   │ admin/billing/{config,plans,subscriptions,orders,overview,events}  │
 │ chat/compl.   │   └───────────────┬────────────────────────────────────────────────┘
 │ plan(新)      │                   ▼
 └──────┬────────┘   ┌────────── src/lib/billing/（新，纯逻辑 + 仓储）────────────┐
        │            │ plans.ts      套餐仓储、种子、校验                          │
        │ 闸门接缝    │ pricing.ts    报价（续费 / 升级折抵）纯函数                 │
        ▼            │ subscriptions.ts  订阅仓储 + 生命周期（唯一写 users.tier）  │
 authorizePlanUsage  │ orders.ts     订单仓储 + 状态机 + settleOrder（幂等履约）   │
 (entitlement.ts)    │ entitlement.ts 套餐闸门（请求额 / token / RPM / Key / 媒体）│
        │            │ usage.ts      plan_usage 计数器                             │
        │            │ config.ts     settings 读写、校验、密钥加密                  │
        │            │ providers/    mock.ts · zpay.ts · sign.ts · types.ts        │
        │            │ events.ts     subscription_events 审计                      │
        │            │ maintenance.ts 60 s 节拍：到期降级 / 订单过期 / 兜底查单    │
        │            │ schema.ts     DDL + 种子（与 agent/media 同构，db.ts 接入） │
        ▼            └───────────────────────────────────────────────────────────┘
 既有：relay()（不改）· users.tier（投影）· capability_quotas（倍率接缝）· settings · crypto.seal
```

**分层规则**：`providers/*` 只做"翻译与 HTTP"，不读写数据库；`orders.ts` / `subscriptions.ts` 是仅有的写入口；路由处理器只做"守卫 → 解析 → 调服务 → 信封"，不含业务判断（与 C-GUARD / lesson L-3 一致：拒绝原因集中在一张表，路由不各写各的）。

### 5.2 订单状态机

```
            create                 settle(paid)
 (none) ───────────► pending ───────────────────────► paid ──mark-refunded──► refunded
                      │  │  │                          ▲
        user cancel   │  │  └─ provider failure ► failed   (mock "失败" / ZPay 下单失败)
         DELETE       │  └──── ttl 到期 ► expired ──────┘   ← ZPay 迟到的付款回调：expired/cancelled/failed → paid
                      └──────► cancelled ───────────────┘
```

- 终态：`paid`（可再进 `refunded`）、`failed`、`cancelled`、`expired`。**`expired` / `cancelled` / `failed` 在收到"确已付款"的证据时仍可进入 `paid`**（R2）；`mock` 订单例外：只能从 `pending` 进入 `paid`（模拟没有"迟到的钱"）。
- 每个转换都是条件 `UPDATE`：`… SET status=? WHERE id=? AND status IN (<允许的来源>)`，`changes===1` 才算成功并继续后续动作。
- `settleOrder(order, evidence)`（唯一履约入口，回调 / 主动查询 / 重查 / 模拟支付都调它）：

```
withTransaction:
  1. UPDATE payment_orders SET status='paid', paid_at=?, trade_no=?, notified_at=? 
        WHERE id=? AND status IN ('pending','expired','cancelled','failed')   -- mock 仅 'pending'
     changes===0 → 返回 {already:true}（幂等：不再履约）
  2. applyPaidOrder(order)         -- 见 §5.3.1：按"履约时的当前状态"确定动作，写 subscriptions + users.tier；永不抛业务异常
  3. UPDATE payment_orders SET fulfilled_at=? WHERE id=?   -- §5.3.1 的"不降级"分支跳过本步（fulfilled_at 保持 NULL）
  4. appendEvent('order_paid' + 'activated'|'renewed'|'upgraded'|'fulfillment_skipped'|'fulfillment_drift')
仅基础设施故障（SQLite 异常）才会抛错 → ROLLBACK → 订单仍是原状态 → notify 返回 'fail' → ZPay 按 0/15/15/30/180/1800… 秒重试
事务体是同步的（`withTransaction` = `BEGIN IMMEDIATE`，不可跨 await）：回调里的二次主动查询必须在进入事务之前完成。
```

**`createOrder` 并发协议（v2，RV-5）**：下单要"取消旧 pending + 建新单"又要调用外部网关，而事务不能跨 `await`，因此分三段：

1. **同步事务**：限频检查（每小时 10 张）→ 报价 → 把该用户已有的 `pending` 订单置 `cancelled`（`order_cancelled`，detail 记"被新订单取代"）→ 插入新 `pending` 订单（`ux_orders_one_pending` 保证并发下最多一张）。
2. **事务外 `await provider.createPayment(...)`**（mock 直接返回；zpay 走 15 s 超时的 HTTP）。
3. **同步条件写回**：成功 → `UPDATE … SET pay_url=?, qr_code_url=?, img_url=?, trade_no=? WHERE id=? AND status='pending'`；`changes===0`（期间被同一用户的另一次下单取代）→ 返回 `409 order_superseded`，不展示二维码；失败 → `failOrder` 同样是条件更新（`WHERE status='pending'`），并返回 `502 payment_gateway_unavailable`。
被取代的 zpay 订单若稍后仍收到付款，按 R2 与 §5.3.1 履约（界面在"取消订单 / 重新下单"处提示："若您已经完成付款，系统仍会为该订单开通，无需重复支付"）。

### 5.3 订阅数据与生命周期

**订阅行**（`subscriptions`，每用户至多 1 行；**缺行 = 免费版**，不为每个用户预建行，与 `agent_user_prefs` 约定一致）：

| 状态 | 判定 | 说明 |
|------|------|------|
| 免费 | 无行，或 `plan_id='free'` | 用量窗口 = UTC 自然月 |
| 生效中 | `plan_id≠'free'` 且（`period_end IS NULL` 或 `period_end > now`） | 用量窗口 = `[period_start, period_end)`；`period_end NULL` = 永不过期 |
| 已过期 | `plan_id≠'free'` 且 `period_end <= now` | **瞬时状态**：任何读取路径（闸门、API、界面）遇到即调用 `expireIfDue` 当场降级回免费并写事件；节拍只是兜底 |

**写入函数（全部经 `applySubscriptionChange(change, actor)` 一个入口，单事务内完成 订阅行 + `users.tier` + 事件 三件事）：**

| 动作 | 触发 | 效果 |
|------|------|------|
| `activate` | 付款成功（当前免费 / 已过期 / 不同套餐的升级） | `plan=目标`，`period_start=now`，`period_end=now+periods×period_days`，`price_paid_cents=订单应付`（升级时 = 订单应付 + 折抵额，即"这一期的总价值"） |
| `renew` | 付款成功且目标 == 当前套餐且未过期 | `period_end = max(now, period_end) + periods×period_days`（`period_end NULL` 的永久授权不允许续费 → 下单阶段 409）；`price_paid_cents += 应付` |
| `cancel` | 用户取消 / 管理员撤销 | 删除订阅行（回到缺行 = 免费），`users.tier = free.tier`；不退款；用量窗口回到自然月 |
| `expire` | `expireIfDue` | 同 `cancel`，事件类型 `expired`，actor=`system` |
| `admin_grant` / `admin_update` | 管理员 | 见 §7.5；可设 `plan`、`period_end`（日期 / null=永久）、`extend_days`；`price_paid_cents=0` |

**折抵（升级报价，`pricing.ts` 纯函数，可单测）：**

```
remainingCreditCents(sub, now) =
    0                                   若 sub 无行 / plan=free / period_end NULL / price_paid_cents=0 / period_end<=now
    floor( price_paid_cents × (period_end − now) / (period_end − period_start) )   否则

quote(userSub, target, periods, now):
    listCents  = target.price_cents × periods
    if target == current plan:                action='renew',   creditCents=0,       payableCents=listCents
    elif current is free/expired/no-row:      action='new',     creditCents=0,       payableCents=listCents
    elif isHigherTier(target, current):       action='upgrade', creditCents=min(credit, listCents−1)
                                                                payableCents=listCents − creditCents   (≥ 1 分，ZPay 最小 0.01)
    else:                                     抛 DowngradeNotAllowed (409)
    其中"更高档" isHigherTier = 现价更高；现价相等时 sort_order 更大者更高（RV-9：管理员改价后可能出现
    等价的不同套餐，不能把它们判成死路）。比较一律取套餐的现价，套餐被改价后以现价为准（避免老订阅与新价格错位）
```

约定：`payableCents` 必须 ≥ 1（ZPay 不收 0 元单）；`target.enabled=0` 或 `price_cents=0` → 422 `plan_not_purchasable`；`periods ∈ [1,12]`。报价结果写进订单快照（`snapshot_json`），**履约不重新报价**——用户付的是下单那一刻显示的价格。

**用量窗口（v2，RV-1）**：套餐里的"月请求数 / 月 token 数"按**计量周期**执行，而不是整个订阅区间——否则买 12 期的用户全年只有 1 个月额度，管理员授予的永久订阅（`period_end NULL`）额度用完即永久耗尽。

```
USAGE_CYCLE_DAYS = 30                                   // 常量，不随套餐 period_days 变化（改价期不应让额度窗口错位）
windowStartOf(sub, now) =
    当月 1 日 00:00 UTC                                  若 sub 无行 / plan=free / 已过期
    sub.period_start + floor((now − sub.period_start) / 30d) × 30d    否则（含永久授权：周期照常滚动）
resetsAtOf(sub, now)   = windowStartOf + 30d（付费）｜ 下月 1 日 00:00 UTC（免费）
```

- 升级 / 管理员改套餐：`period_start=now` → 新窗口，用量清零；续费 / `extendDays` / 改 `periodEnd`：**不动** `period_start` → 周期延续、用量继续累计。管理员可 `reset_usage`（清零当前窗口）。
- `plan_usage` 以 `window_start` 为键，周期滚动后旧行自然成为历史（400 天留存，§5.9）；闸门、`recordPlanTokens`、`GET /api/me/subscription`、`GET /api/v1/plan` 全部通过同一个 `windowStartOf` 取窗口，**禁止各处自己算**。
- 界面与错误文案里的"重置时间"统一取 `resetsAtOf`。

#### 5.3.1 履约时的状态漂移（v2，RV-3）

订单是按**下单时**的状态报价的，但履约发生在**付款时**——中间用户可能又买了别的套餐、被管理员改过订阅，或订单已被"新建订单取消旧 pending"作废后才收到钱（R2）。`applyPaidOrder` 因此**不信任** `order.action`，而是按订单快照（套餐、`periods`、`period_days`）与**履约时的当前订阅**重新确定动作；**它永不抛业务异常**（抛错会回滚事务 → 回调返回 `fail` → ZPay 反复重试永不收敛）：

| 履约时当前状态 | 实际动作 | 事件 |
|---------------|---------|------|
| 无行 / 免费 / 已过期 | `activate`：订单套餐，`period_start=now`，`period_end=now+periods×period_days` | `activated` |
| 生效中且**同套餐** | `renew`：`period_end = max(now, period_end) + periods×period_days` | `renewed` |
| 生效中、**订单套餐更高档**（`isHigherTier`） | `upgrade`：切换到订单套餐，`period_start=now`，`period_end=now+periods×period_days`；若订单并非按升级报价（即 `order.action≠'upgrade'`），原套餐剩余价值**不再折抵**（下单时未收折抵即未承诺），额外记 `fulfillment_drift` | `upgraded`（+`fulfillment_drift`） |
| 生效中、**订单套餐更低档或同档不同套餐** | **不降级、不覆盖**：订单仍置 `paid`（钱已收），但 `fulfilled_at` 保持 `NULL`，记事件 `fulfillment_skipped`；订单进入管理员"待人工处理"列表（`paid ∧ fulfilled_at IS NULL`） | `fulfillment_skipped` |
| 生效中且 `period_end IS NULL`（永久授权） | 同上一行：不覆盖、待人工处理 | `fulfillment_skipped` |

- **待人工处理**（`paid ∧ fulfilled_at IS NULL`）有两个出口：① 管理员"标记退款"（§7.3，仅记账，线下到 ZPay 后台退款）；② 管理员按需用订阅 CRUD 手工补偿后，在 `PATCH /api/admin/billing/subscriptions/{userId}` 里带 `resolveOrderId`，服务端把该订单 `fulfilled_at` 置为当前时间并记 `fulfillment_resolved` 事件（**不新增路由**，路由数仍为 172）。在处置前它显示在概览 `ordersNeedingAttention`、订单列表筛选 `needsAttention=1`，订单行带红色徽标"需人工处理"。
- 该规则让"迟到付款""重复付款""下单后又被管理员改订阅"三种情形都落在确定性的、有审计的结果上，并保证 R2（钱必到账）不会和 PD-5（付费期内禁降级）互相打架。
- `mock` 订单没有迟到的钱（只能从 `pending` 完成，B-3），此表对它同样适用，只是几乎触发不到。

### 5.4 `users.tier` 的单一写入与遗留通道

- `applySubscriptionChange` 在同一事务里 `UPDATE users SET tier = plan.tier, updated_at = ?`。管理员账号不写（保持其 tier 语义）。
- **遗留通道**：`PATCH /api/admin/users/[id]` 仍接受 `tier`（既有测试与客户端钉住该契约，不破坏）。但账号管理界面的档位下拉**改为只读的"套餐"徽标 + 「管理订阅」按钮**；API 层的 `tier` 直改被定义为"应急覆盖"：写入后记一条 `subscription_events(kind='tier_manual_override')`，并在下一次订阅事件时被投影覆盖。文档（README §18）明确写出该行为。
- 套餐的 `tier` 字段被管理员修改后，对该套餐的**全部在订用户**批量重投影（单事务，`UPDATE users SET tier=? WHERE id IN (SELECT user_id FROM subscriptions WHERE plan_id=?)`，免费版则对"缺行用户"——见 §5.5）。

### 5.5 免费版对缺行用户的 tier 投影

缺行用户的 `users.tier` 由注册时写入（默认 `basic`）。管理员把免费版的 `tier` 改成别的值时，对"没有订阅行且非管理员"的用户批量重投影；新注册用户的初始 tier 取自免费套餐的 `tier`（`createUser` 调用点读 `getDefaultPlan().tier`，缺省仍是 `basic`，因此不改变既有行为）。

### 5.6 套餐闸门（Entitlement Gate）——"订阅与 API 调用融合"的核心

**接缝位置**（两个转发入口，各加一次调用，其余不动）：

```
POST /api/v1/messages | /api/v1/chat/completions
  authorizeClientRequest        (既有) 401
  parseJsonBody                 (既有) 400/413
  authorizeModelAccess          (既有) 403 tier_denied
  authorizePlanUsage(auth.apiKey)   ← 新增：429 plan_rate_limited / plan_quota_exceeded
  relay(...)                    (既有，不改)
  finalizePlanRequest(reservation, result.response.status)   ← 新增：5xx 退还请求额度
```

`authorizePlanUsage(apiKey) → { ok:true, reservation|null } | { ok:false, response }`，判定顺序固定（与媒体 `authorizeCapabilityAccess` 同理：**唯一写库的预占放最后**，被拒的请求不消耗任何额度）：

1. **豁免**：`ownerUserId === null`（系统级 Key）或所有者 `role==='admin'` → `ok`（无预占）。`billing.enforcement=off`（总开关）→ `ok`。
2. 解析订阅与套餐：`resolveEntitlement(userId, now)`（含 `expireIfDue`）。读取失败 / 套餐行缺失 → **按免费版限额**（B-7，失败即关闭；同时 `console.error`）。
3. **RPM（只读检查）**：进程内滑动窗口（`Map<userId, number[]>`，窗口 60 s，惰性清理，Map 上限 10 000 项 LRU 式淘汰）。`rpm_limit>0` 且窗口内已有 ≥ limit 次 → 拒绝，`Retry-After` = 最早一次到窗口末的秒数（≥1）。**此步不写窗口**；时间戳在第 4 步月额度预占也通过之后才写入（v2，RV-7），这样被月额度拒绝的请求不会消耗 RPM。三步在同一同步代码块内，无竞态。
4. **月请求数 + 月 token 数（一条原子 UPDATE）**：
```sql
INSERT OR IGNORE INTO plan_usage (user_id, window_start, requests, input_tokens, output_tokens, updated_at)
VALUES (?, ?, 0, 0, 0, ?);
UPDATE plan_usage SET requests = requests + 1, updated_at = ?
 WHERE user_id = ? AND window_start = ?
   AND (? = 0 OR requests + 1 <= ?)                    -- monthly_request_limit
   AND (? = 0 OR input_tokens + output_tokens < ?);    -- monthly_token_limit：已用 < 限额才放行
```
   `changes !== 1` → 拒绝（区分原因：再 `SELECT` 一次判定是请求数还是 token 触顶，仅用于错误文案）。**token 为事后计量**：一次放行的请求最多使该窗口超出"该请求自身的 token 数"，这是有意的权衡并写进 README；预占不估算 token。
5. 通过 → 把时间戳写入 RPM 窗口，返回 `reservation = {userId, windowStart}`。

**拒绝的对外形状**（沿用 `clientError`，Anthropic 与 OpenAI 两个入口同一 JSON 结构，与 `tier_denied` 同构）：

| 原因 | HTTP | `error.type` | `message`（稳定前缀，后接人话） | 头 | `request_logs.error` |
|------|------|--------------|--------------------------------|-----|----------------------|
| RPM | 429 | `rate_limit_error` | `plan_rate_limited: your plan allows {n} requests per minute` | `Retry-After` | `plan_rate_limited` |
| 月请求数 | 429 | `rate_limit_error` | `plan_quota_exceeded: monthly request limit of {n} reached; upgrade or wait until {ISO}` | `x-aragon-plan: <id>` | `plan_quota_exceeded` |
| 月 token 数 | 429 | `rate_limit_error` | `plan_quota_exceeded: monthly token limit of {n} reached; …` | 同上 | `plan_quota_exceeded` |

被拒请求写一行 `status=429`、token 两列 NULL 的日志（best effort，同 `recordTierDenial`）。

**token 计量接缝**：`persistLog(draft)`（`logs.ts`，所有转发路径落日志的唯一出口）在成功插入后调用 `recordPlanTokens(apiKeyId, input, output)`：`api_keys.id → owner_user_id` 一次主键查询；系统级 / 管理员跳过；`UPDATE plan_usage SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ? WHERE user_id = ? AND window_start = <当前窗口>`（行不存在则 `INSERT OR IGNORE` 后再更新）。整个调用 `try/catch` 吞掉并 `console.warn`：计量失败绝不能影响转发响应。仅当 `status<400` 且 token 非空时计数。

**5xx 退还**：`finalizePlanRequest` 在上游 / 网关错误（`status>=500` 或 `502`）时 `requests = requests - 1`（不低于 0，且仅当窗口未变）。4xx（含客户端 400/401/403/429）不退——与媒体配额"只有可证明没开工的失败才退"一致。

**Key 数上限**：`createApiKeyForActor` 在非"系统级创建"路径（`ownerUserId` 为成员自己）里，创建前调用 `assertKeyAllowance(userId)`：所有者非管理员且 `max_active_keys>0` 且 `COUNT(active keys) >= limit` → 抛 `ApiKeyValidationError`（经 `mapDomainError` → 400，`message` 以 `plan_key_limit:` 起头）。Skill 安装票据创建专属 Key（`skill-install/repository.ts`）走同一函数，因此同样受限。**降级后已超出上限的存量 Key 不被吊销**，只是不能再新建（文案写明）。**适用范围（v2，RV-10）**：成员自助创建（`/api/me/keys`）与 Skill 安装票据受限；管理员经 `/api/admin/keys` 为成员代建属于有意的运维覆盖，**不受限但计入该成员的有效 Key 数**；系统级 Key 不计入。

**媒体日配额倍率**：`resolveDailyLimit(scope, capabilityId)`（`media/quota.ts`）的解析链改为：个人覆盖值 > **套餐倍率 × 能力默认值** > 能力默认值。仅当 `scope.scopeType==='user'` 且无覆盖且能力默认值 > 0 时：`ceil(default × media_quota_pct / 100)`；默认 0（不限）保持不限。`getQuotaView` 复用该函数，所以 `GET /api/v1/capabilities` 与 Studio 的配额显示自动一致。

**性能**：每次放行的转发多 2 次轻量查询（订阅+套餐联表、一次 UPDATE）+ 1 次 RPM 内存操作；失败路径不触上游。需要在 `tests/unit/billing/gate-bench.test.ts`（`BILLING_BENCH=1` 才跑，仿 `agent/capability-bench`）里记录 p95 增量，目标 < 0.3 ms（与媒体闸门同量级）。

### 5.7 `GET /api/v1/plan`（给 Key 持有者 / Agent 自查）

`ar-` Key 认证，返回 `{ plan:{id,name,tier}, period:{start,end|null}, limits:{requests,tokens,rpm,keys,mediaQuotaPct}, usage:{windowStart,resetsAt,requests,inputTokens,outputTokens,activeKeys}, exempt:boolean }`（窗口语义见 §5.3 用量窗口）。管理员 / 系统级 Key 返回 `exempt:true` 与全 0 限额。**范围说明（RV-11）**：套餐请求数 / RPM 只计 `messages` 与 `chat/completions` 两个 LLM 转发入口；`/api/v1/agent`、`/api/v1/capabilities*`、`/api/v1/media/*` 不计入（媒体有自己的日配额与倍率）。这让 CLI / Agent 能在撞墙前读到余量，也方便 Agent 能力感知层以后引用。

### 5.8 支付提供方抽象

```ts
interface PaymentProvider {
  readonly id: 'mock' | 'zpay';
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;   // 下单
  queryOrder(outTradeNo: string): Promise<ProviderOrderState>;              // 主动查询
}
// CreatePaymentInput  = { outTradeNo, name, amountCents, payType, clientIp, device, notifyUrl }
// CreatePaymentResult = { kind:'redirect'|'qr'|'mock', payUrl?, qrCodeUrl?, imgUrl?, tradeNo? }
// ProviderOrderState  = { paid:boolean, tradeNo?:string, amountCents?:number, raw?:never }  // raw 永不外传
```

`getProvider(config)` 按 `billing.payment_mode` 取实例；**订单创建时把 `provider` 写进订单**，之后该订单的所有动作（查询、重查、回调）都按订单自己的 provider 处理，与"当前模式"无关（模式切换不会让在途订单悬空；mock 订单的完成额外要求当前模式仍为 mock，见 B-3）。

#### 5.8.1 Mock 提供方

- `createPayment` 不做任何网络调用，返回 `{kind:'mock'}`；订单 `pay_type='mock'`。
- 成员 UI 渲染"模拟收银台"：订单摘要 + 三个按钮 **「模拟支付成功」/「模拟支付失败」/「取消」**，对应 `POST /api/me/orders/[id]/mock-pay {outcome:'success'|'fail'}` 与 `DELETE /api/me/orders/[id]`。`success` → `settleOrder`；`fail` → 订单 `failed`（用户可"重新支付"= 新建订单）。
- 为了让"走完流程"真实可感，`mock-pay success` 不额外延迟；收银台里有一个 1.2 s 的"处理中"过渡动画（纯前端，`prefers-reduced-motion` 下跳过）。
- 订单与订阅事件里 `provider='mock'`；管理员概览把"模拟收入"与"真实收入"分开统计，**绝不混算**。

#### 5.8.2 ZPay 提供方（严格按 `Z-PAY-Install` 技能协议）

**签名**（`providers/sign.ts`，纯函数，两个导出 `generateSign` / `verifySign`）：
1. 过滤掉 `sign`、`sign_type` 和值为空串 / `null` / `undefined` 的参数；2. 键名 ASCII 升序；3. 以 `k=v&k=v` 拼接，**值不做 URL 编码**；4. 末尾直接拼接商户密钥（无分隔符）；5. `md5` → 32 位小写 hex。`verifySign` 用 `crypto.timingSafeEqual`（长度不等先返回 false，大小写不敏感）。
**固定测试向量（本文已用 Node 校验）**：参数 `{money:'0.10', name:'Test Package', notify_url:'https://example.com/notify', out_trade_no:'PAY20260101120000123456', pid:'TEST_PID', type:'alipay', sign:'x', sign_type:'MD5', empty:''}`、密钥 `TEST_KEY` → 待签串 `money=0.10&name=Test Package&notify_url=https://example.com/notify&out_trade_no=PAY20260101120000123456&pid=TEST_PID&type=alipay` → **`177c92cb30cabf260c9a49ad69cbe62c`**。

**下单**（`POST {api_url}/mapi.php`，`application/x-www-form-urlencoded` 表单，**不是 JSON**）：

| 参数 | 值 |
|------|----|
| `pid` | 配置的商户 ID |
| `type` | `alipay` / `wxpay`（来自用户选择，且必须在管理员启用的渠道内） |
| `out_trade_no` | 订单商户单号（见下） |
| `notify_url` | `{site_url}/api/billing/zpay/notify`（**不得带 query**） |
| `name` | `AragonRouter {planName} × {periods}` ≤ 60 字符，去控制字符 |
| `money` | `(amountCents/100).toFixed(2)` |
| `clientip` | `resolveClientIp(request)`（v2，RV-4）：取 `x-forwarded-for` 首项，其次 `x-real-ip`，经 `net.isIP()`（走 `alerts/node-builtins.ts`，不得静态 import `node:*`）校验；**不合法或缺失一律回落 `127.0.0.1`**。不得直接用 `clientFingerprint`——它在无代理头时返回 `'local'`、有代理头时返回未校验的片段，都不保证是 IP，而 `mapi.php` 要求真实 IP 形态 |
| `device` | 前端传 `pc` / `mobile`（默认 `pc`） |
| `sign` / `sign_type` | `generateSign(...)` / `MD5` |

**不**向 `mapi.php` 发送 `return_url`（只有 `submit.php` 接受）。响应 JSON：`code===1` 成功，取 `trade_no`、`payurl`、`qrcode`、`img`（任一可用即可）；`code!==1` → `ZPayError(msg)` → 路由 `502 payment_gateway_unavailable`，订单标 `failed` 并记 `failure_reason`（已脱敏、≤200 字符）。HTTP：`AbortSignal.timeout(15_000)`，`redirect:'manual'`，响应体上限 64 KB，非 2xx / 非 JSON 一律视为网关错误。若 `payurl` / `qrcode` / `img` 均缺失 → 同样 502。

**商户单号** `out_trade_no`：`AR` + `YYYYMMDDHHmmss`（UTC）+ 8 位大写 base32 随机 = 24 字符（≤32，满足 ZPay 上限），`UNIQUE`；冲突重试 3 次。

**异步回调** `GET /api/billing/zpay/notify`（无会话、无 Cookie，**只导出 GET**）。按下列固定顺序，任何一步不满足即返回对应纯文本（`text/plain`，**不是 JSON**），`success` 仅在"已确认处理完毕"时返回：

```
1. 取全部 query 参数                                   （最多 30 个键，值各 ≤ 512 字符，超限 → fail）
2. 读配置；ZPay 凭证（apiUrl + pid + 密钥）不完整 → fail   （不查库；**不检查当前支付模式**，v2 RV-2）
3. verifySign(params, key)  失败 → fail                （B-5：此前不碰数据库）
4. params.pid !== 配置 pid → fail
5. trade_status !== 'TRADE_SUCCESS' → success          （确认收到，不处理）
6. 按 out_trade_no 查订单；无 → fail（并 console.warn，不含密钥）
7. order.provider !== 'zpay' → fail
8. parseMoneyToCents(params.money) !== order.amount_cents → fail + 事件 'amount_mismatch'（B-6）
9. 若 verify_query 开启：queryOrder(out_trade_no) 必须 paid 且金额一致；查询失败（网络 / 超时 3 s）→ fail（让 ZPay 稍后重试，不冒险履约）
10. settleOrder(order, evidence)；已履约（already）→ success；事务异常 → fail
```

> **为什么回调不看"当前模式"（v2，RV-2）**：订单自带 `provider`（§5.8），模式只决定"新订单走谁"。若管理员在用户扫码之后把模式切回模拟，在途的真实付款回调仍必须被接受——否则 ZPay 重试约 2 小时后放弃，用户付了钱却没有订阅（违反 R2）。因此回调、`refreshPendingOrder`、管理员重查、节拍兜底四条路径都只依赖"ZPay 凭证完整"。对称地，**清除 / 置空密钥**在模式为 zpay **或存在任何 `pending`（及 TTL 内刚过期的）zpay 订单**时一律 `409 key_in_use`；改成**另一个**密钥不受限（商户后台同步换密钥是管理员的责任，README 写明先清空在途订单再换）。
>
> 步骤 9 是对 MD5 签名强度的纵深防御：即使密钥泄漏或签名被重放，也必须与 ZPay 服务端状态一致才履约。代价是 notify 内多一次 ≤3 s 的出站请求，ZPay 的 5 s 响应窗口内可接受；管理员可在设置里关掉（`verify_query`，默认开）。

**主动查询**：`GET {api_url}/api.php?act=order&pid=…&key=…&out_trade_no=…`（以 `key` 参数认证，**不是签名**）。返回的 `status` 可能是整数 `1` / 字符串 `"1"` 表示已付；两种都识别；同时读取 `money` 做金额校验。查询 URL 含密钥 → **日志与错误信息一律经 `redactSecrets`**；请求不走重定向。调用点：订单状态轮询（订单仍 `pending` 且距上次查询 ≥ 3 s 时）、管理员重查、节拍兜底。竞态保护：履约前在事务内重新读订单（条件 UPDATE 已保证）。

**连通性测试**（管理员设置页「测试连接」）：以配置的 `pid/key` 查询一个不存在的单号 `AR-CONNECTIVITY-PROBE`，只据"能否收到 JSON 响应 + `msg` 文案"分类为 `reachable` / `bad_credentials`（`msg` 含"密钥"/"商户"字样）/ `unreachable`。**未经真实商户账号验证**：不同易支付实现的 `msg` 文案不一，分类仅用于提示，不作为是否允许保存的依据（见 §11 R-5）。

### 5.9 维护节拍（`maintenance.ts`，60 s，`BILLING_JOBS=off` 关闭）

每拍做四件事，各自 `try/catch` 互不影响，`beating` 标志防重入（仿 `agent/maintenance.ts`）：

1. **到期降级**：`SELECT user_id FROM subscriptions WHERE period_end IS NOT NULL AND period_end <= ? LIMIT 200` → 逐个 `expireIfDue`。
2. **订单过期**：`pending` 且 `expires_at <= now` → 先（zpay）主动查一次，已付则 `settleOrder`，否则置 `expired`；每拍最多处理 50 张。
3. **回调兜底**：`provider='zpay'`、`pending`、`created_at < now-20s` 的订单，每拍最多主动查 20 张（节流：同一订单两次查询 ≥ 15 s）。**不看当前模式**（RV-2）；ZPay 凭证不完整时本项整体跳过并 `console.warn`。
4. **留存清理**：`plan_usage` 删除 `window_start` 早于 400 天的行；`subscription_events` 保留 730 天；已终态且 > 400 天的 `failed/cancelled/expired` 订单删除（`paid/refunded` 财务记录**永久保留**）。

`instrumentation.ts` 在 `NEXT_RUNTIME==='nodejs'` 正向分支内 `await import('@/lib/billing/maintenance')` 并 `startBillingMaintenance()`，包在 `try/catch` 里只 warn（沿用 memory 记录的写法，**不得**改成负向 return 形式）；模块不得静态 import `node:*`（走 `alerts/node-builtins.ts`）。同时在首次启动时调用 `ensureBillingSeed()`（种子套餐）与 `backfillLegacySubscriptions()`（PD-8）。

### 5.10 关键时序

**A. 模拟支付购买（默认路径）**

```
成员 UI            POST /api/me/orders                      服务                        DB
  │  选 advanced×1 ───────────────►  withAuth → quote()  ──► 事务: 取消旧 pending
  │                                  getProvider(mock).createPayment ─► INSERT payment_orders(pending, provider=mock)
  │ ◄──── 201 {order:{id,status:'pending',provider:'mock',amountCents,…}}
  │  渲染模拟收银台
  │  点「模拟支付成功」 POST /api/me/orders/{id}/mock-pay {outcome:'success'}
  │                                  校验 provider=mock && 当前模式=mock && 所有权
  │                                  settleOrder ──► 事务: orders→paid, subscriptions upsert, users.tier, plan_usage 窗口, events
  │ ◄──── 200 {order:{status:'paid'}, subscription:{…}}
  │  成功页 + 刷新订阅卡片 / 顶栏徽标
```

**B. ZPay 真实支付**

```
成员 UI        POST /api/me/orders           服务                 ZPay             用户手机
  │ ──────────►  quote + 创建 pending(zpay) ─► POST mapi.php ────► code=1,img,payurl
  │ ◄── 201 {order, pay:{qrCodeUrl,imgUrl,payUrl}}
  │ 展示二维码；每 3 s GET /api/me/orders/{id}（≤5 min；之后改为"稍后查看"）
  │                                                              ◄─── 扫码支付
  │                                  GET /api/billing/zpay/notify ◄── ZPay（验签→pid→状态→金额→可选主动查询）
  │                                  settleOrder（幂等）→ 'success'
  │ 轮询读到 status=paid → 成功页
  │ （若回调延迟：轮询路径对 pending 订单主动 queryOrder，已付则同一 settleOrder）
```

**C. 升级折抵**：高级版（0.20，已用 10 天 / 30 天，`price_paid=20`）→ 企业版（0.50）：`credit=floor(20×20/30)=13`，`payable=50−13=37` 分（0.37 元）；付款后企业版 `period_start=now`、`period_end=now+30d`，用量窗口重置。

**D. 到期**：`period_end <= now` 的第一次读（闸门 / `GET /api/me/subscription` / 节拍，谁先到谁做）→ `expireIfDue`：事务内删订阅行、`users.tier=free.tier`、写 `expired` 事件；该用户的 Key 立即按免费版限额执行。已超出免费版 Key 数上限的存量 Key 保留。

---

## 6. File / Module Change Plan（文件与模块变更计划）

> 图例：**N** = 新建，**M** = 修改（改动面都很小，见"接缝"列）。路径相对仓库根。所有新文件遵守 CLAUDE.md：单文件 ≤ 1000 行、函数 ≤ 60 行、形参 ≤ 5（多了用对象）、嵌套 ≤ 4 层、行宽 ≤ 100、公开 API 写 docstring。

### 6.1 业务内核 `src/lib/billing/`（全 N）

| 文件 | 意图 |
|------|------|
| `types.ts` | `PlanId`、`BillingPlan`、`Subscription`、`PaymentOrder`、`OrderStatus`、`SubscriptionEventKind`、`BillingConfigPublic`、稳定错误码常量（附录 D） |
| `schema.ts` | `BILLING_SCHEMA_DDL`（5 张表 + 索引，`IF NOT EXISTS`）、`BILLING_ADDITIVE_COLUMNS`（本期为空数组，占位保持与 agent/media 同构）、`BILLING_ADDITIVE_COLUMN_INDEXES` |
| `errors.ts` | `BillingError`（带 `code` / `status`）及子类：`PlanNotPurchasableError`、`DowngradeNotAllowedError`、`OrderStateError`、`PaymentGatewayError`、`BillingNotConfiguredError`；`mapBillingError(error): Response \| null`（接入 `mapDomainError`） |
| `plans.ts` | `ensureBillingSeed()`、`listPlans()`、`getPlan(id)`、`getDefaultPlan()`、`updatePlan(id, patch)`（校验 + 套餐 tier 变更时批量重投影）、`planFeatureLines(plan)`（由限额生成特性 bullet，供 UI / API 复用） |
| `pricing.ts` | **纯函数**：`remainingCreditCents`、`quoteOrder`、`formatCents`、`parseMoneyToCents`、`windowStartOf`（无 IO，便于表驱动测试） |
| `subscriptions.ts` | `getSubscription(userId)`、`resolveEntitlement(userId, now)`、`expireIfDue`、`applySubscriptionChange`（唯一写 `users.tier`）、`grantSubscription` / `updateSubscription` / `revokeSubscription`（管理员）、`cancelOwnSubscription`、`listSubscriptions(filter)`、`backfillLegacySubscriptions()` |
| `orders.ts` | `createOrder`（报价 + 限频 + 取消旧 pending + provider 下单）、`getOrderForUser`、`listOrders`、`cancelOrder`、`settleOrder`（唯一履约入口）、`failOrder`、`expireOrder`、`markRefunded`、`refreshPendingOrder`（主动查询 + 节流） |
| `entitlement.ts` | `authorizePlanUsage`、`finalizePlanRequest`、`recordPlanTokens`、`assertKeyAllowance`、`resolveMediaQuotaPct`、RPM 滑动窗口 |
| `usage.ts` | `plan_usage` 读写：`getUsage(userId, windowStart)`、`resetUsage`、`pruneUsage` |
| `config.ts` | `readBillingConfig()`、`updateBillingConfig(patch, actor)`（校验、`seal`、"切到 zpay 需配置完整"、审计）、`toPublicConfig()`（只回 hint）、`isEnforcementOn()` |
| `events.ts` | `appendEvent`、`listEvents(filter)`、`pruneEvents` |
| `maintenance.ts` | `runBillingBeat(now)`、`startBillingMaintenance()`（见 §5.9） |
| `providers/types.ts` | `PaymentProvider` 接口与入参 / 结果类型 |
| `providers/index.ts` | `getProviderFor(order \| mode)` |
| `providers/mock.ts` | 模拟提供方（§5.8.1） |
| `providers/zpay.ts` | ZPay 提供方：`createPayment` / `queryOrder` / `buildNotifyUrl` / `ping`，注入式 `fetchImpl`（测试永不联网） |
| `providers/sign.ts` | `generateSign` / `verifySign`（§5.8.2） |
| `providers/notify.ts` | `handleZPayNotify(params, deps): { body: 'success'\|'fail' }`，把回调十步流程做成可注入 / 可单测的纯编排，路由只做 query 抽取与 `text/plain` 包装 |
| `index.ts` | 对外统一导出面（其他模块只从这里 import，避免深层耦合） |

### 6.2 路由处理器（全 N，共 21 个，151 → 172）

| 文件 | 方法 | 守卫 | 意图 |
|------|------|------|------|
| `src/app/api/billing/plans/route.ts` | GET | 无（公开） | 套餐目录（仅启用且可展示的字段） |
| `src/app/api/billing/zpay/notify/route.ts` | GET | 无（外部回调） | ZPay 异步通知（纯文本应答） |
| `src/app/api/v1/plan/route.ts` | GET | `ar-` Key | Key 持有者自查套餐与余量 |
| `src/app/api/me/subscription/route.ts` | GET | `withAuth` | 当前订阅 + 套餐 + 用量 + 可执行动作 |
| `src/app/api/me/subscription/quote/route.ts` | GET | `withAuth` | 报价（`?plan=&periods=`） |
| `src/app/api/me/subscription/cancel/route.ts` | POST | `withAuth` | 取消订阅（放弃剩余时长） |
| `src/app/api/me/orders/route.ts` | GET / POST | `withAuth` | 订单列表 / 创建订单 |
| `src/app/api/me/orders/[id]/route.ts` | GET / DELETE | `withAuth` | 订单详情（含状态轮询 + 主动查询）/ 取消待支付订单 |
| `src/app/api/me/orders/[id]/mock-pay/route.ts` | POST | `withAuth` | 模拟收银台提交结果 |
| `src/app/api/admin/billing/config/route.ts` | GET / PATCH | `withAdmin` | 支付与订阅配置 |
| `src/app/api/admin/billing/config/test/route.ts` | POST | `withAdmin` | ZPay 连通性检查 |
| `src/app/api/admin/billing/plans/route.ts` | GET | `withAdmin` | 套餐列表（含全部字段与在订人数） |
| `src/app/api/admin/billing/plans/[id]/route.ts` | PATCH | `withAdmin` | 修改套餐属性 |
| `src/app/api/admin/billing/subscriptions/route.ts` | GET / POST | `withAdmin` | 订阅列表 / 授予订阅 |
| `src/app/api/admin/billing/subscriptions/[userId]/route.ts` | GET / PATCH / DELETE | `withAdmin` | 查看 / 修改 / 撤销某用户订阅 |
| `src/app/api/admin/billing/orders/route.ts` | GET | `withAdmin` | 订单列表（分页 + 筛选） |
| `src/app/api/admin/billing/orders/[id]/route.ts` | GET | `withAdmin` | 订单详情（含事件） |
| `src/app/api/admin/billing/orders/[id]/requery/route.ts` | POST | `withAdmin` | 向 ZPay 重查并按结果履约 |
| `src/app/api/admin/billing/orders/[id]/mark-refunded/route.ts` | POST | `withAdmin` | 标记已退款（并选择是否同时撤销订阅） |
| `src/app/api/admin/billing/overview/route.ts` | GET | `withAdmin` | 概览统计 |
| `src/app/api/admin/billing/events/route.ts` | GET | `withAdmin` | 审计时间线（分页） |

### 6.3 既有文件的最小接缝（全 M）

| 文件 | 改动（一两句话，其余不碰） |
|------|--------------------------|
| `src/lib/db.ts` | 引入 `BILLING_SCHEMA_DDL` 拼进启动 DDL（与 `AGENT_SCHEMA_DDL` 同位置）；表数 45 → 50 |
| `src/lib/env.ts` | 新增 `getBillingJobsMode()`（`BILLING_JOBS=on\|off`，默认 on，仿 `getAgentJobsMode`） |
| `src/app/api/v1/messages/route.ts`、`src/app/api/v1/chat/completions/route.ts` | 在 `authorizeModelAccess` 之后加 `authorizePlanUsage`，`relay` 返回后加 `finalizePlanRequest`（各 +6 行） |
| `src/lib/logs.ts` | `persistLog` 成功插入后 `try { recordPlanTokens(...) } catch {}`（+4 行） |
| `src/lib/apikeys.ts` | `createApiKeyForActor` 成员分支创建前 `assertKeyAllowance(ownerUserId)` |
| `src/lib/media/quota.ts` | `resolveDailyLimit` 解析链加"套餐倍率"一步 |
| `src/lib/api-helpers.ts` | `mapDomainError` 加 `BillingError` 分支（经 `mapBillingError`）；新增常量 `PLAN_DENIED_LOG_ERRORS` |
| `src/app/api/admin/users/[id]/route.ts` | 删除账号时调用 `purgeAccountBilling(userId)`（删订阅行与 `plan_usage`，**不删订单与事件**，B-12），与 `reclaimAccountMedia` 相邻 |
| `src/lib/users.ts` | `updateUser` 改 tier 时写 `tier_manual_override` 事件；`createUser` 的默认 tier 取 `getDefaultPlan().tier`（缺省 `basic`） |
| `src/instrumentation.ts` | 正向分支内起 `ensureBillingSeed` / `backfillLegacySubscriptions` / `startBillingMaintenance`（try/catch 只 warn） |
| `scripts/rotate-encryption-key.mjs` | `SEALED_SETTINGS` 追加 `'billing.zpay.key_enc'`（`rotate-key.test.ts` 会扫描，漏了会失败） |
| `.env.example` | 新增 `BILLING_JOBS=on` 说明 |
| `src/components/console/nav.ts` | 新增两个导航项：`/console/billing`（`requiresAuth`，`CreditCard`）、`/console/subscriptions`（`adminOnly`，`Receipt`） |
| `src/components/console/SettingsPanel.tsx` | 管理员视图追加 `<PaymentSettingsCard />`（成员视图不渲染，且不发任何 admin 请求） |
| `src/components/console/Topbar.tsx` | 成员 / 管理员登录态下显示 `PlanChip`（点击进 `/console/billing`；管理员显示「管理员」） |
| `src/components/console/users/UsersTable.tsx`、`EditUserDialog.tsx`、`user-copy.ts` | 表格加"套餐"列；编辑对话框的档位下拉改只读 + 「管理订阅」按钮；新增套餐徽标文案 |
| `src/components/console/api/index.ts` | 导出新的 `billing` 客户端（唯一 HTTP 客户端约定，C-TRIVIAL-EXPORTS） |
| `src/i18n/messages/{en,zh-CN}/index.ts` | 注册 `billing` 命名空间（README §15 四步） |
| `README.md` | 新增 §18「订阅与支付」；§7/§8/§13 加交叉引用；目录与环境变量表更新 |
| `.claude-index/index.md`、`config.md` | 由后续"regenerate index"节点更新（本节点不动） |

### 6.4 前端新增（全 N）

| 文件 | 意图 |
|------|------|
| `src/app/console/billing/page.tsx` | 成员订阅页壳（`generateMetadata` 走 i18n） |
| `src/app/console/subscriptions/page.tsx` | 管理员订阅管理页壳 |
| `src/components/console/billing/BillingPanel.tsx` | 成员页容器：数据加载、守卫（游客遮罩 / 成员 / 管理员提示） |
| `src/components/console/billing/CurrentPlanCard.tsx` | 当前套餐英雄卡：套餐名、状态徽标、周期、倒计时、四条用量进度、动作按钮 |
| `src/components/console/billing/UsageMeter.tsx` | 单条用量进度（值 / 限额 / 剩余 / 阈值语义色 / `role="progressbar"`） |
| `src/components/console/billing/PlanGrid.tsx` | 四个套餐卡（对比网格，推荐徽标，当前态，按钮文案由 `quote` 的 action 决定） |
| `src/components/console/billing/CheckoutDialog.tsx` | 结账弹窗（步骤：确认 → 支付 → 结果），内含周期选择、渠道选择 |
| `src/components/console/billing/MockCashier.tsx` | 模拟收银台 |
| `src/components/console/billing/QrPayment.tsx` | ZPay 二维码 + 轮询 + 倒计时 + 备用 `payurl` 链接 |
| `src/components/console/billing/OrderHistory.tsx` | 订单历史表（状态徽标、继续支付、取消） |
| `src/components/console/billing/use-billing.ts` | 数据钩子（订阅 / 套餐 / 订单，刷新事件 `billing:changed`） |
| `src/components/console/billing/use-order-polling.ts` | 订单轮询钩子（3 s，≤ 5 min，卸载清理，`aria-live` 文案） |
| `src/components/console/billing/billing-copy.ts` | 状态 → 文案 / 徽标色 / 动作的纯函数表 |
| `src/components/console/billing/PlanChip.tsx` | 顶栏套餐徽标 |
| `src/components/console/subscriptions/SubscriptionsPanel.tsx` | 管理员页容器：顶部统计 + 模拟模式警示条 + Tabs |
| `src/components/console/subscriptions/OverviewStrip.tsx` | 统计条（在订人数按套餐、30 天真实 / 模拟收入、待支付、7 天内到期） |
| `src/components/console/subscriptions/SubscriptionsTab.tsx` | 订阅列表 + 筛选 + 授予按钮 |
| `src/components/console/subscriptions/SubscriptionDrawer.tsx` | 单用户抽屉：订阅详情、改套餐 / 到期 / 延长 / 清零用量、撤销、该用户订单与事件 |
| `src/components/console/subscriptions/GrantDialog.tsx` | 授予订阅对话框（用户搜索 + 套餐 + 到期） |
| `src/components/console/subscriptions/OrdersTab.tsx` | 订单列表 + 重查 / 标记退款 |
| `src/components/console/subscriptions/PlansTab.tsx` | 套餐编辑（行内编辑 + 保存，价格 / 限额 / 文案 / 映射 tier / 启用） |
| `src/components/console/subscriptions/EventsTab.tsx` | 审计时间线 |
| `src/components/console/settings/PaymentSettingsCard.tsx` | 设置页「支付与订阅」卡片（模式、ZPay、站点地址、渠道、有效期、限额总开关、测试连接） |
| `src/components/console/api/billing.ts` · `billing-shapes.ts` | HTTP 客户端与响应形状（金额一律以整数分传输） |
| `src/i18n/messages/en/billing.ts` · `src/i18n/messages/zh-CN/billing.ts` | 双语文案（键前缀 `billing.`，约 220 键） |

### 6.5 测试与文档（全 N，见 §10）

`tests/unit/billing/*`（约 22 个文件）、`tests/integration/billing-*.test.ts`（3 个）、`tests/ui/billing/*`（约 8 个）、`docs/plans/subscription-billing/verify/`（实施节点的验收脚本与截图，沿用既有目录约定）。

---

## 7. Interface Design（接口设计）

### 7.0 约定

- **信封**：沿用现有——成功 `{ data: … }`（列表 `{ data:[…], nextCursor? }`），失败 `{ error:{ message, code? } }`；`/api/v1/*`（Key 面）失败用 C2 的 `{type:'error',error:{type,message}}`。
- **金额**：所有金额字段是**整数分**，字段名以 `Cents` 结尾；界面用 `formatCents` 展示。
- **时间**：epoch 毫秒（与全仓一致）。
- **错误码**：`error.code` 为稳定字符串（附录 D，改名即破坏性变更）。
- **守卫**：写请求都经 `withAuth` / `withAdmin`，自动带 RW-1 Cookie 写防线与"非 JSON Cookie 请求体"拒绝；notify 是 GET，不涉及。
- 所有路由 `export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';`。

### 7.1 公开 / Key 面

**`GET /api/billing/plans`**（公开，供未来落地页 / 游客预览）→ `200 {data:{ plans: PlanCard[], currency:'CNY' }}`（v2，RV-8：**不含**支付模式——公开接口不应向外界宣告"模拟支付开着"；成员结账界面需要的模式 / 渠道由登录态的 `GET /api/me/subscription` 的 `payment` 字段提供）
`PlanCard = { id, name:{zh,en}, description:{zh,en}, priceCents, periodDays, highlight, purchasable, tier, limits:{requests,tokens,rpm,keys,mediaQuotaPct}, features:{zh:string[],en:string[]} }`。不含任何内部字段。

**`GET /api/billing/zpay/notify`**（外部）→ `200 text/plain` 的 `success` 或 `fail`。详见 §5.8.2。

**`GET /api/v1/plan`**（Key）→ `200 {data:{ plan:{id,name,tier}, period:{start:number|null,end:number|null}, limits:{…}, usage:{windowStart,resetsAt,requests,inputTokens,outputTokens,activeKeys}, exempt:boolean }}`；无效 Key → C2 401。

### 7.2 成员面（会话 Cookie）

**`GET /api/me/subscription`** → `200`
```json
{ "data": {
  "plan": { "id":"advanced", "name":{"zh":"高级版","en":"Advanced"}, "tier":"premium", "priceCents":20, "periodDays":30 },
  "subscription": { "status":"active", "source":"purchase", "periodStart":1795000000000, "periodEnd":1797592000000,
                    "daysLeft": 21, "pricePaidCents": 20 },
  "usage": { "windowStart":1795000000000, "resetsAt":1797592000000, "requests":7420, "inputTokens":812345, "outputTokens":402110, "activeKeys":3 },
  "payment": { "mode":"mock", "channels":["alipay","wxpay"] },
  "limits": { "requests":50000, "tokens":10000000, "rpm":60, "keys":10, "mediaQuotaPct":200 },
  "exempt": false,
  "actions": { "canRenew":true, "canUpgradeTo":["enterprise"], "canCancel":true, "downgradeBlocked":["basic","free"] },
  "pendingOrder": null
}}
```
`subscription` 对免费 / 缺行用户为 `{status:'free', periodEnd:null, …}`；管理员 `exempt:true`。`pendingOrder` 为该用户当前 pending 订单摘要（让刷新页面后能"继续支付"）。

**`GET /api/me/subscription/quote?plan=advanced&periods=1`** → `200 {data:{ planId, periods, action:'new'|'renew'|'upgrade', listCents, creditCents, payableCents, newPeriodEnd, currency:'CNY' }}`；错误：`400 invalid_plan|invalid_periods`、`409 downgrade_not_allowed`、`409 permanent_grant_no_renew`、`422 plan_not_purchasable`。

**`POST /api/me/subscription/cancel`** body `{ "confirm": true }` → `200 {data:{ subscription:{status:'free'} }}`；`409 nothing_to_cancel`；缺 `confirm:true` → `400`。

**`POST /api/me/orders`** body `{ "planId":"advanced", "periods":1, "payType":"alipay", "device":"pc" }`
- `payType` 在 mock 模式下**忽略**（订单记 `mock`）；zpay 模式必须是管理员启用的渠道。
- 成功 `201 {data:{ order: OrderView, pay: PayInstruction }}`，`PayInstruction = {kind:'mock'} | {kind:'qr', qrCodeUrl?, imgUrl?, payUrl?}`。
- 错误：`400 invalid_plan|invalid_periods|invalid_pay_type`、`409 downgrade_not_allowed|permanent_grant_no_renew`、`409 order_superseded`（同一用户并发下单，本单已被新单取代，见 §5.2 并发协议）、`422 plan_not_purchasable`、`429 order_rate_limited`（每用户每小时最多创建 10 张）、`502 payment_gateway_unavailable`（订单已记 `failed`，响应带 `order`）、`503 billing_not_configured`（模式=zpay 但配置不完整——正常情况下切换时已被拦，这是配置被外部破坏时的兜底）。
- 管理员账号调用 → `403 admin_not_billable`（管理员无需订阅）。

`OrderView = { id, outTradeNo, planId, planName:{zh,en}, periods, action, amountCents, listCents, creditCents, provider, payType, status, createdAt, expiresAt, paidAt|null, failureReason|null }`。

**`GET /api/me/orders?status=&limit=&cursor=`** → `okList(OrderView[])`，仅本人，按 `created_at DESC`，`limit` 默认 20、最大 50。
**`GET /api/me/orders/{id}`** → `200 {data:{ order, pay?, subscription? }}`；他人订单一律 `404`（不暴露存在性）。对 `pending` 的 zpay 订单且距上次主动查询 ≥ 3 s 时先 `refreshPendingOrder`，已付则同一 `settleOrder`。
**`DELETE /api/me/orders/{id}`** → 仅 `pending` 可取消：`200 {data:{order}}`；已终态 `409 order_not_cancellable`。（zpay 订单取消后若 ZPay 仍报已付，R2 规则让它进入 `paid` 并履约。）
**`POST /api/me/orders/{id}/mock-pay`** body `{ "outcome":"success"|"fail" }` → `200 {data:{ order, subscription? }}`；`409 not_a_mock_order`（B-3）、`409 mock_mode_off`、`409 order_not_pending`。

### 7.3 管理员面（`withAdmin`；写操作都落 `subscription_events`，`actor='admin:<userId>'`）

**`GET /api/admin/billing/config`** → `200`
```json
{ "data": {
  "paymentMode": "mock",
  "enforcement": "on",
  "siteUrl": "https://router.example.com",
  "orderTtlMinutes": 30,
  "zpay": { "apiUrl":"https://zpayz.cn", "pid":"2025…", "keyConfigured":true, "keyHint":"••••ab12",
            "channels":["alipay","wxpay"], "verifyWithQuery":true },
  "notifyUrl": "https://router.example.com/api/billing/zpay/notify",
  "readiness": { "zpayReady": false, "missing": ["siteUrl"] },
  "updatedAt": 1795000000000
}}
```
**`PATCH /api/admin/billing/config`** body 为上述字段的**部分**子集，`zpay.key` 为明文输入（仅此一处）：
- `paymentMode:'zpay'` 时服务端用"合并后的配置"校验 `readiness`，不完整 → `400 billing_not_configured` 并列出 `missing`；切换为 `zpay` 还必须带 `confirm:'ZPAY'`（防误触，缺失 → `400 confirmation_required`）。
- `zpay.key` 缺省 = 保留旧值；`null` = 清除（若当前模式为 zpay、**或存在 `pending` / TTL 内刚过期的 zpay 订单**，则拒绝：`409 key_in_use`，RV-2）；非空 = 用 `seal()` 加密覆盖。
- 校验：`siteUrl` 必须 `http(s)://host[:port]`，无 path 之外的 query / hash，去尾斜杠；生产（`NODE_ENV=production`）下 `siteUrl` 非 https → 仅警告字段 `warnings:['siteUrl_not_https']`（不阻断，内网自托管常见）；`apiUrl` 必须 http(s) 且 host 非空；`pid` 1–32 位 `[A-Za-z0-9_-]`；`channels ⊆ {alipay,wxpay}` 且非空；`orderTtlMinutes ∈ [5,1440]`；`enforcement ∈ {on,off}`。
- 响应同 GET；写入 `config_updated` / `mode_changed` 事件（`detail` 只记变更的字段名，不记值）。

**`POST /api/admin/billing/config/test`** → `200 {data:{ result:'reachable'|'bad_credentials'|'unreachable', httpStatus?, message }}`；未配置 → `400 billing_not_configured`。服务端限频：每分钟 6 次。

**`GET /api/admin/billing/plans`** → `okList(AdminPlan[])`（全字段 + `activeSubscribers`）。
**`PATCH /api/admin/billing/plans/{id}`** body 为部分字段：`nameZh,nameEn,descriptionZh,descriptionEn,priceCents,periodDays,tier,monthlyRequestLimit,monthlyTokenLimit,rpmLimit,maxActiveKeys,mediaQuotaPct,highlight,enabled,sortOrder`。
- 规则：`free` 的 `priceCents` 恒 0、`enabled` 恒 false（传入其他值 → `400 free_plan_immutable_field`）；其余套餐 `priceCents ∈ [1, 100_000_00]`（上限 100 万元，防手滑）；`periodDays ∈ [1,366]`；限额 `∈ [0, 2^31)`；`mediaQuotaPct ∈ [1,10000]`；`tier ∈ USER_TIERS`；**至多一个** `highlight=true`（设新的自动清旧的）。
- **改价不影响在途订单与已订阅用户的当期权益**（订单快照 + `price_paid_cents`）；改限额**立即**对所有在订用户生效（闸门每次读套餐行）；改 `tier` 触发批量重投影（§5.4）。写 `plan_updated` 事件，`detail` 记 `field: old→new`（仅数值 / 布尔，不含文案）。

**`GET /api/admin/billing/subscriptions?plan=&status=active|free|expired|expiring|permanent&q=&limit=&cursor=`** → `okList(AdminSubscriptionRow[])`，`AdminSubscriptionRow = { userId, username, displayName, role, accountStatus, planId, status, source, periodStart, periodEnd, daysLeft, usage:{requests,tokens}, limits }`。`q` 对 `username_lower` 前缀 / 子串匹配（参数化 `LIKE`，转义 `%` `_`）。`status=free` 包含缺行用户（实现用 `users LEFT JOIN subscriptions`）。`limit` 默认 25 / 最大 100；游标为 `(username_lower, id)` 的不透明 base64。
**`POST /api/admin/billing/subscriptions`**（授予 / 创建）body `{ userId, planId, periodEnd: number|null, note? }` → `201 {data:AdminSubscriptionRow}`；用户已有订阅 → `409 subscription_exists`（用 PATCH）；目标是管理员账号 → `409 admin_not_billable`；`planId='free'` → `400`（授予免费版等于删除，用 DELETE）；`periodEnd` 非 null 时必须 `> now`。
**`GET /api/admin/billing/subscriptions/{userId}`** → `200 {data:{ subscription:AdminSubscriptionRow, orders:OrderView[≤20], events:EventView[≤50], usage, limits }}`；用户不存在 `404`，用户存在但无订阅行 → 返回免费态（`status:'free'`）。
**`PATCH /api/admin/billing/subscriptions/{userId}`**（修改）body 任意子集：`{ planId?, periodEnd?: number|null, extendDays?: int(−3650..3650), resetUsage?: true, note?, resolveOrderId? }`；`resolveOrderId` 把该用户一张"已收款待人工处理"的订单（§5.3.1）标为已处理（`fulfilled_at=now`，事件 `fulfillment_resolved`），订单不属于该用户或不在待处理态 → `409 order_not_pending_attention`；`periodEnd` 与 `extendDays` 互斥（同传 → `400`）；`planId` 变化 = 立即切换（`period_start=now`，`price_paid_cents=0`，用量窗口重置，不折抵）；结果 `period_end` 必须 `> now`（想结束请 DELETE）；对缺行用户 PATCH → `404`（用 POST）。
**`DELETE /api/admin/billing/subscriptions/{userId}`**（撤销）→ `200 {data:{ subscription:{status:'free'} }}`；无订阅行 → `404 no_subscription`；记 `admin_revoke` 事件；**不退款、不改订单**。
**`GET /api/admin/billing/orders?status=&provider=&userId=&q=&from=&to=&needsAttention=&limit=&cursor=`** → `okList(AdminOrderRow[])`（`OrderView` + `username`、`tradeNo`、`needsAttention:boolean`）。`needsAttention=1` 只列 `paid ∧ fulfilled_at IS NULL` 的订单（§5.3.1）。`q` 匹配 `out_trade_no` 前缀或 `trade_no`。
**`GET /api/admin/billing/orders/{id}`** → `200 {data:{ order, events }}`（含 `failureReason`、`notifiedAt`、`fulfilledAt`；**不含** `pay_url` 以外的敏感项——本来也不存密钥）。
**`POST /api/admin/billing/orders/{id}/requery`** → `200 {data:{ order, changed:boolean, subscription? }}`；非 zpay 订单 → `409 not_a_zpay_order`；ZPay 不可达 → `502 payment_gateway_unavailable`。已付则走 `settleOrder`（与回调同一条幂等路径）。
**`POST /api/admin/billing/orders/{id}/mark-refunded`** body `{ revokeSubscription?: boolean, note?: string }` → 仅 `paid` 订单：`200 {data:{ order }}`；`409 order_not_refundable`。本期**只记账**（不调 ZPay 退款接口，管理员需在 ZPay 后台手工退款）；`revokeSubscription:true` 且该订单是用户当前订阅的最近一笔 → 同时撤销订阅。
**`GET /api/admin/billing/overview`** → `200 {data:{ subscribersByPlan:Record<PlanId,number>, expiringIn7d:number, pendingOrders:number, revenue30d:{ realCents, mockCents, paidOrders }, mockModeOn:boolean, usersWithoutSubscription:number, ordersNeedingAttention:number }}`（单次只读聚合，≤ 7 条 SQL，无 N+1）。
**`GET /api/admin/billing/events?kind=&userId=&limit=&cursor=`** → `okList(EventView[])`，`EventView = { id, userId, username?, kind, fromPlan, toPlan, periodEnd, orderId, actor, detail, createdAt }`。

### 7.4 状态码与错误码速查

见附录 D。统一规则：**权限错误**走既有 `401 unauthorized` / `403 forbidden`；**校验错误** 400；**业务冲突** 409；**业务不可执行** 422；**限频** 429；**上游支付网关故障** 502；**配置缺失** 503（成员路径）/ 400（管理员保存路径）。

---

## 8. Data Model（数据模型）

### 8.1 新表（5 张，`src/lib/billing/schema.ts`，`CREATE TABLE IF NOT EXISTS`，幂等；所有时间为 epoch ms `INTEGER`）

```sql
-- 套餐：固定四行，id 即套餐码；属性可编辑，不增不删（PD-3）
CREATE TABLE IF NOT EXISTS billing_plans (
  id                    TEXT PRIMARY KEY CHECK (id IN ('free','basic','advanced','enterprise')),
  name_zh               TEXT NOT NULL,
  name_en               TEXT NOT NULL,
  description_zh        TEXT NOT NULL DEFAULT '',
  description_en        TEXT NOT NULL DEFAULT '',
  price_cents           INTEGER NOT NULL CHECK (price_cents >= 0),
  period_days           INTEGER NOT NULL DEFAULT 30 CHECK (period_days BETWEEN 1 AND 366),
  tier                  TEXT NOT NULL CHECK (tier IN ('basic','standard','premium')),
  monthly_request_limit INTEGER NOT NULL DEFAULT 0 CHECK (monthly_request_limit >= 0),  -- 0 = 不限
  monthly_token_limit   INTEGER NOT NULL DEFAULT 0 CHECK (monthly_token_limit   >= 0),  -- 输入+输出
  rpm_limit             INTEGER NOT NULL DEFAULT 0 CHECK (rpm_limit             >= 0),
  max_active_keys       INTEGER NOT NULL DEFAULT 0 CHECK (max_active_keys       >= 0),
  media_quota_pct       INTEGER NOT NULL DEFAULT 100 CHECK (media_quota_pct BETWEEN 1 AND 10000),
  highlight             INTEGER NOT NULL DEFAULT 0,
  enabled               INTEGER NOT NULL DEFAULT 1,          -- 可购买
  is_default            INTEGER NOT NULL DEFAULT 0,          -- 仅 free = 1
  sort_order            INTEGER NOT NULL DEFAULT 0,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);

-- 订阅：每用户至多一行；缺行 = 免费版。刻意不建到 users 的外键（删除账号由 purgeAccountBilling 显式清理，与 agent_audit 的"可独立存活"思路区分：这里是当前态，应随账号清理）
CREATE TABLE IF NOT EXISTS subscriptions (
  user_id            TEXT PRIMARY KEY,
  plan_id            TEXT NOT NULL REFERENCES billing_plans(id),
  source             TEXT NOT NULL CHECK (source IN ('purchase','admin','legacy')),
  period_start       INTEGER NOT NULL,
  period_end         INTEGER,                                 -- NULL = 永不过期
  price_paid_cents   INTEGER NOT NULL DEFAULT 0 CHECK (price_paid_cents >= 0),
  last_order_id      TEXT,                                    -- 最近一笔履约订单（mark-refunded 判定用）
  note               TEXT,                                    -- 管理员备注 ≤ 200
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_period_end ON subscriptions (period_end) WHERE period_end IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_subscriptions_plan ON subscriptions (plan_id);

-- 订单（财务记录：不随账号删除，B-12）
CREATE TABLE IF NOT EXISTS payment_orders (
  id                 TEXT PRIMARY KEY,                        -- 32 hex（newId）
  out_trade_no       TEXT NOT NULL UNIQUE,                    -- ≤ 32，发给 ZPay 的商户单号
  user_id            TEXT NOT NULL,
  username_snapshot  TEXT NOT NULL,
  plan_id            TEXT NOT NULL,                           -- 不加外键约束到套餐之外的语义：仍引用 billing_plans(id)
  periods            INTEGER NOT NULL CHECK (periods BETWEEN 1 AND 12),
  action             TEXT NOT NULL CHECK (action IN ('new','renew','upgrade')),
  list_cents         INTEGER NOT NULL CHECK (list_cents >= 1),
  credit_cents       INTEGER NOT NULL DEFAULT 0 CHECK (credit_cents >= 0),
  amount_cents       INTEGER NOT NULL CHECK (amount_cents >= 1),   -- 应付 = list − credit
  provider           TEXT NOT NULL CHECK (provider IN ('mock','zpay')),
  pay_type           TEXT NOT NULL CHECK (pay_type IN ('mock','alipay','wxpay')),
  status             TEXT NOT NULL CHECK (status IN ('pending','paid','failed','cancelled','expired','refunded')),
  trade_no           TEXT,                                    -- ZPay 平台单号
  pay_url            TEXT,
  qr_code_url        TEXT,
  img_url            TEXT,
  snapshot_json      TEXT NOT NULL,                           -- 下单时的套餐名 / tier / 限额 / period_days / 价格，履约与展示依据
  failure_reason     TEXT,                                    -- ≤ 200，已脱敏
  last_queried_at    INTEGER,                                 -- 主动查询节流
  expires_at         INTEGER NOT NULL,
  paid_at            INTEGER,
  notified_at        INTEGER,
  fulfilled_at       INTEGER,
  refunded_at        INTEGER,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user_created ON payment_orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_expires ON payment_orders (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_orders_created ON payment_orders (created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ux_orders_one_pending ON payment_orders (user_id) WHERE status = 'pending';   -- B-11

-- 订阅事件时间线：故意无外键（审计要比被审计对象活得久）
CREATE TABLE IF NOT EXISTS subscription_events (
  id          TEXT PRIMARY KEY,
  user_id     TEXT,                                           -- NULL = 全局事件（配置变更）
  kind        TEXT NOT NULL,                                  -- 见附录 D 的事件种类
  from_plan   TEXT,
  to_plan     TEXT,
  period_end  INTEGER,
  order_id    TEXT,
  actor       TEXT NOT NULL,                                  -- system | user:<id> | admin:<id> | zpay
  detail      TEXT,                                           -- ≤ 500，已脱敏，不含密钥与对话内容
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sub_events_user ON subscription_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sub_events_created ON subscription_events (created_at DESC);

-- 套餐用量窗口计数器（仅 LLM 转发；媒体仍用 capability_quotas）
CREATE TABLE IF NOT EXISTS plan_usage (
  user_id        TEXT NOT NULL,
  window_start   INTEGER NOT NULL,
  requests       INTEGER NOT NULL DEFAULT 0,
  input_tokens   INTEGER NOT NULL DEFAULT 0,
  output_tokens  INTEGER NOT NULL DEFAULT 0,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (user_id, window_start)
);
```

> 新增表后 `db.ts` 的"表数"断言（现为 45）与索引文档同步为 50；`tests/unit/db.test.ts` / `schema` 相关测试需更新计数（实施节点用 `grep -rn "45" tests` 之类定位，见 §10.6 的钉子清单）。

### 8.2 `settings` 新键（沿用 `readSetting` / `writeSetting`，缺行 = 默认值）

| 键 | 值 | 默认（缺行） |
|----|----|-------------|
| `billing.payment_mode` | `mock` \| `zpay` | `mock` |
| `billing.enforcement` | `on` \| `off` | `on` |
| `billing.site_url` | `https://host[:port][/base]` | 空（zpay 模式必填） |
| `billing.order_ttl_minutes` | 整数 | `30` |
| `billing.zpay.api_url` | URL | 空 |
| `billing.zpay.pid` | 字符串 | 空 |
| `billing.zpay.key_enc` | `seal()` 密文 | 空（**唯一密文键**，进 `SEALED_SETTINGS`） |
| `billing.zpay.key_hint` | `••••` + 末 4 位 | 空 |
| `billing.zpay.channels` | `alipay,wxpay` 子集（逗号分隔） | `alipay,wxpay` |
| `billing.zpay.verify_query` | `1` \| `0` | `1` |
| `billing.updated_at` | epoch ms | — |

**为什么写 `settings` 而不是环境变量？** 需求明确要求"根管理员能在设置页面配置"；技能默认用 env 是为了"凭证不进代码"，这里用 `seal()` 加密入库达到同样目标，并且不需要重启。

### 8.3 内存形状

```ts
type PlanId = 'free' | 'basic' | 'advanced' | 'enterprise';
type OrderStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired' | 'refunded';
interface Entitlement {
  plan: BillingPlan; subscription: Subscription | null;   // null = 缺行（免费）
  exempt: boolean; windowStart: number; failedClosed: boolean;
}
```

### 8.4 迁移与兼容

- 全部是**新表 + 幂等 DDL**，旧库启动自动建表，不改任何既有表结构（`ADDITIVE_COLUMNS` 本期无新增 → 不触发 `request_logs` 29 列与 `capability_providers` 23 列等钉子）。
- 种子：`INSERT OR IGNORE` 四个套餐（重启不覆盖管理员改动）。
- 回填（PD-8）：先一条 `GROUP BY` 统计近 30 天用量，再在同一事务内逐用户按 PD-8 规则 `INSERT OR IGNORE INTO subscriptions`（存量用户规模小，逐行即可）；以 `settings('billing.backfill_done')='1'` 标记完成，**不是**靠"表为空"判断，避免日后清空订阅表时被重复回填。
- 回滚：删除 5 张表与 `billing.*` 设置键即可还原；`users.tier` 保留当前值（本来就是合法 tier），不会损坏旧版本行为。
- 密钥轮换：`scripts/rotate-encryption-key.mjs` 的 `SEALED_SETTINGS` 加入 `billing.zpay.key_enc`；`key_hint` 不需要重算（它只是末 4 位掩码，不随主密钥变化）。

---

## 9. 界面设计（Anthropic 的克制 × Supabase 的信息密度）

> 实施前先读 `src/app/globals.css` 与 `tailwind.config.ts` 的令牌，**只用现有令牌与 `components/ui`**（`Card Badge Button Table Tabs Modal Drawer Progress Switch Select Input Toast EmptyState Spinner`）。缺一个组件时先在 `components/ui` 补通用件，不在业务面板里手写。

### 9.1 成员页 `/console/billing`（`requiresAuth`，游客见现有登录遮罩 `GuestMask`）

```
┌ 订阅与账单 ─────────────────────────────────────────────────────────────┐
│ [当前套餐 · 高级版  ● 生效中]        到期 2026-12-22 · 还剩 21 天    [续费] [升级▾]│
│  请求   ▓▓▓▓▓░░░░░  7,420 / 50,000     (剩余 42,580)                         │
│  Token  ▓▓░░░░░░░░  1.21M / 10M                                             │
│  Key    ▓▓▓░░░░░░░  3 / 10      RPM 60      媒体配额 ×2                       │
│  ⚠ 到期前 7 天出现的提醒条（≤3 天变 warning 色）                              │
├ 选择套餐 ───────────────────────────────────────────────────────────────┤
│ ┌免费版┐ ┌基础版┐ ┌高级版 ★推荐┐ ┌企业版┐       周期：[1个月 ▾]               │
│ │¥0   │ │¥0.10│ │¥0.20/30天  │ │¥0.50│  每张卡：价格、一句话、由限额生成的    │
│ │当前  │ │购买  │ │当前·续费    │ │升级  │  ✓ 列表（模型档位/请求/Token/RPM/Key/媒体）│
│ └─────┘ └─────┘ └───────────┘ └─────┘  按钮文案随报价 action：购买/续费/升级/  │
│                                          不可降级（悬浮说明为什么）           │
├ 订单记录 ───────────────────────────────────────────────────────────────┤
│ 时间 │ 套餐×周期 │ 金额 │ 方式 │ 状态徽标 │ 操作（继续支付 / 取消）          │
└─────────────────────────────────────────────────────────────────────────┘
```

要点：
- **英雄卡**用 `Card` + 细边框，套餐名用 `text-lg font-semibold`，状态用 `Badge`（`生效中`=success、`免费`=neutral、`即将到期`=warning、`已过期`=danger）。数字用 `mono` 字体族 + `tabular-nums`。
- **用量条**：`UsageMeter` 渲染 `role="progressbar" aria-valuenow/min/max` + 文本替代；`限额=0` 时显示"不限"与一条满的、虚线、无色条而不是 0%。
- **套餐卡**：四列网格，`<md` 变单列堆叠；当前套餐卡带 `ring`（沿用 brand 令牌，注意 memory 里的 `ring-brand/25` 对比度陷阱——实施时在亮色主题截图核对）；推荐卡顶部小徽标；禁用态按钮用 `aria-disabled` + 说明文案，不用单纯变灰。
- **管理员访问本页**：显示一块说明卡"管理员不受套餐限制"，并链接到 `/console/subscriptions`，不渲染购买入口。
- **空 / 错 / 载入**：骨架屏（沿用 `LoadingBlock`）、`ErrorState` 带重试、订单为空用 `EmptyState`。
- **到期提醒**：`daysLeft ≤ 7` → 提醒条；`≤ 3` → warning 语义色；已过期当次进入页面给一条 Toast"订阅已到期，已切换为免费版"。

**结账弹窗（`CheckoutDialog`，三步，`Modal`）**

1. **确认订单**：套餐、周期（1/3/6/12 个月，下拉）、报价明细（原价 / 折抵 / 应付，应付大号等宽）、新到期日；ZPay 模式多一排渠道单选（支付宝 / 微信，仅显示管理员启用的）；mock 模式显示固定徽标「模拟支付 · 不会产生真实扣款」。主按钮「去支付 ¥0.20」。
2. **支付**：
   - mock → `MockCashier`：订单摘要 + 三按钮（模拟支付成功 / 模拟支付失败 / 取消订单），点成功先 1.2 s "处理中"（`aria-live`），`prefers-reduced-motion` 跳过动画。
   - zpay → `QrPayment`：二维码（`<img src={imgUrl}>`，无需前端二维码库）、金额、订单号（可复制）、剩余有效时间倒计时、`payUrl` 备用链接（新窗口，`rel="noopener noreferrer"`）、每 3 s 轮询、5 分钟后提示"仍未收到付款——继续等待 / 稍后在订单记录查看"。关闭弹窗不取消订单（页面上有"继续支付"）。
3. **结果**：成功（新套餐、到期日、"立即生效"，主按钮「完成」并触发 `billing:changed` 刷新订阅卡与顶栏徽标）/ 失败（原因 + 「重新支付」）/ 已取消 / 已过期。

### 9.2 管理员页 `/console/subscriptions`（`adminOnly`）

- 顶部 `OverviewStrip`：四个小统计卡（在订人数按套餐的分段条、近 30 天真实收入 / 模拟收入分开显示、待支付订单、7 天内到期）。**模拟模式开启时**整页顶部常驻 `warning` 警示条：「当前为模拟支付：任何成员都可以免费开通任意套餐。」+ 按钮「前往设置」。
- `Tabs`：**订阅 · 订单 · 套餐 · 事件**。
  - **订阅**：表格（用户、套餐徽标、状态、来源、到期、用量迷你条、操作）；筛选（套餐 / 状态 / 搜索用户名）；右上「授予订阅」；行点击或「管理」开 `SubscriptionDrawer`（右侧抽屉，移动端全屏）：顶部摘要；表单"套餐 / 到期日（日期 + 「永不过期」开关）/ 延长天数 / 清零用量 / 备注"；危险区「撤销订阅」（`ConfirmDialog`，说明"不退款，用户回到免费版"）；下方两个折叠段"该用户订单""该用户事件"。
  - **订单**：筛选（状态 / 方式 / 用户 / 日期 / 「需人工处理」，§5.3.1；待处理订单行带红色徽标并在统计条 `ordersNeedingAttention` 计数）；行操作：「重新查询」（仅 zpay 且 pending/expired/failed）、「标记退款」（仅 paid，弹窗说明"仅记账，请在 ZPay 后台手工退款"，复选"同时撤销订阅"）。
  - **套餐**：四张可编辑卡片（或紧凑表）：文案中英、价格（元，输入时转分，校验 ≤2 位小数）、周期、模型档位映射下拉（带说明：套餐 → 档位 → 模型授权矩阵）、限额五项（0 = 不限，旁注）、倍率、推荐 / 可购买开关；保存按钮仅在有改动时可用；`free` 的价格与可购买为只读并带 tooltip。保存时显示"将影响 N 位在订用户"。
  - **事件**：时间线表，种类徽标 + 操作者 + 详情，游标分页「加载更多」。
- **账号管理页**：`UsersTable` 增"套餐"列（徽标，缺行显示"免费版"）；`EditUserDialog` 档位下拉改为只读展示"模型档位：高级（来自 高级版 套餐）"+ 次要按钮「管理订阅」→ 打开同一 `SubscriptionDrawer`。

### 9.3 设置页「支付与订阅」卡片（仅管理员；`PaymentSettingsCard`）

```
支付与订阅
 支付方式   (●) 模拟支付（默认）  ( ) 真实支付 · ZPay
            ┌ 警示（模拟时）┐ 任何成员都可免费开通套餐，仅用于演示与联调。
 [ZPay 商户信息]（选择真实支付后展开；模拟模式下可预填但置灰提示"未启用"）
   接口地址  [https://zpayz.cn      ]   商户 ID(PID) [        ]
   商户密钥  [••••ab12  已设置  更换…]   站点公网地址 [https://router.example.com]
   回调地址  https://router.example.com/api/billing/zpay/notify  [复制]
   渠道      [x]支付宝 [x]微信        回调后二次查询确认 [开]
   订单有效期 [30] 分钟               [测试连接]  结果：可连通 / 密钥或商户有误 / 无法连接
 套餐限额执行  [开]   关闭后仅保留档位授权，不再限制请求数 / Token / RPM / Key 数
                                                        [保存更改]
```
- 密钥输入框 `type="password"`、`autocomplete="new-password"`、保存后清空并只显示 `keyHint`；"更换…"才出现输入框；永不把明文放进 React 状态之外（提交后立刻清零）。
- 切换到「真实支付」点保存 → `ConfirmDialog`：说明"用户将通过 ZPay 真实付款"，要求输入 `ZPAY` 才能确认（对应 API 的 `confirm:'ZPAY'`）；配置不完整时保存按钮旁就地列出缺项（`readiness.missing`），不等服务端 400。
- 把模式从「真实支付」切回「模拟」时，若仍有在途 zpay 订单，确认框就地提示"仍有 N 张真实支付订单在途，它们的付款回调仍会被正常处理"（RV-2；不阻止切换）。
- 回调地址只读 + 复制按钮，旁注"请把该地址配置到 ZPay 商户后台并确保公网可达（HTTPS 推荐）"。

### 9.4 顶栏 `PlanChip`

成员：`[高级版 ▾]` 小徽标，点击进入 `/console/billing`；免费版用中性色并带"升级"文字；到期 ≤3 天变 warning。管理员：中性徽标「管理员」。游客不显示。数据来自 `GET /api/me/subscription`（与页面共用 `use-billing`，`billing:changed` 事件刷新，不额外轮询）。

### 9.5 文案与可达性清单（实施自检）

- 中英文键集合一致（编译期保证）；金额、日期通过 `Intl` 按 locale 格式化；`¥` 前缀，币种 CNY。
- 所有状态徽标 = 颜色 + 文字；所有图标按钮有 `aria-label`；表格有 `caption`/`aria-label`；弹窗标题与描述关联；Tab 键顺序合理；对比度在亮 / 暗主题下都 ≥ 4.5:1（沿用 memory 里 walkthrough 的"contrast-transition"检查方法）。
- 移动端（≥ 360 px）：套餐网格单列、表格横向滚动容器内且首列粘性、抽屉全屏、底部固定主按钮。

---

## 10. Testing & Acceptance Criteria（测试与验收标准）

### 10.1 测试原则（遵循 CLAUDE.md §七）

- 修 bug 先写复现用例；公开行为至少一条正常 + 一条异常路径；测试名描述行为（如 `rejects_notify_with_tampered_amount`）。
- **不 mock 数据库迁移与签名**：单测用真实内存 SQLite（沿用 `prepareTestEnv`）与真实 `seal/open`、真实 MD5；只有 HTTP 出站用注入的 `fetchImpl` 桩（**测试永不联网**），时钟注入。
- 单元测试 `vitest.config.ts` 默认 include；UI 测试走 `--config tests/ui/vitest.config.ts`；集成测试走真 socket（`fileParallelism:false`）。

### 10.2 单元测试清单（`tests/unit/billing/`）

| 文件 | 覆盖 |
|------|------|
| `pricing.test.ts` | 表驱动：折抵 `floor` 取整、`payable≥1`、降级抛错、永久授权不可续费、`periods` 边界 0/1/12/13、`parseMoneyToCents`（`"0.1"`、`"0.10"`、`"1e2"`、`" 0.10"`、`"0.101"`、负数、空）、`windowStartOf` 跨月 / 跨 UTC 零点 |
| `zpay-sign.test.ts` | 固定向量 `177c92cb30cabf260c9a49ad69cbe62c`；过滤空值 / `sign` / `sign_type`；乱序输入；大小写不敏感比较；长度不等；Unicode 值 |
| `zpay-provider.test.ts` | 表单体（不是 JSON）、**不带 return_url**、`money` 两位小数、`resolveClientIp`（`'local'`、非 IP 的 XFF、IPv6、合法 IPv4 → 取值 / 回落 `127.0.0.1`，RV-4）、`code!==1`、无 payurl、超时、非 JSON、响应体超限、`redirect:'manual'`、日志不含 key |
| `zpay-notify.test.ts` | 十步流程逐步：坏签名（0 次 DB 访问）、**当前模式为 mock 时有效回调仍履约（RV-2）**、pid 不符、非成功状态→success 不履约、未知订单、provider 不符、金额不符（含 `0.1` vs `0.10` 等价、`0.11` 拒绝）、二次查询不一致 / 失败→fail、重复回调幂等、`expired`/`cancelled` 订单迟到付款仍履约（R2）、响应 `text/plain` |
| `mock-provider.test.ts` | 成功 / 失败 / 取消；`zpay` 订单调 mock-pay → 409（B-3）；模式切到 zpay 后 mock 订单 → `mock_mode_off`；他人订单 → 404 |
| `order-lifecycle.test.ts` | 状态机全转换表；每个非法转换被拒；并发（循环 50 次）`settleOrder` 只履约一次（B-2）；履约事务中途抛错整体回滚（B-1）；一用户一张 pending（B-11）、新建取消旧单；限频 10/小时；**v2 增**：并发下单时先发请求写回返回 `order_superseded`（RV-5）、`createOrder` 事务内无 await；§5.3.1 五种履约漂移分支（含"不降级、`fulfilled_at` 保持 NULL、`resolveOrderId` 可处置"，RV-3） |
| `subscription-lifecycle.test.ts` | `activate / renew / upgrade / cancel / expire`；**v2 增**：`windowStartOf` 在 12 期订阅与永久授权下每 30 天滚动、续费不重置、升级重置（RV-1），等价价格套餐的升级判定（RV-9）；升级折抵 + 新窗口；降级 409；`users.tier` 同事务投影；管理员账号 tier 不被写；惰性过期无需节拍（B-10）；永久授权；撤销后用量窗口回自然月 |
| `admin-subscriptions.test.ts` | 授予 / 修改 / 延长 / 撤销 / 重复授予 409 / 对管理员 409 / `periodEnd` 与 `extendDays` 互斥 / 过去时间 400 / 列表筛选与分页游标 / `LIKE` 通配符转义 |
| `plans.test.ts` | 种子不覆盖改动；`free` 不可改价 / 不可购买；`highlight` 唯一；改 `tier` 批量重投影；改限额立即生效；改价不影响在订用户当期权益 |
| `config.test.ts` | 切 zpay 缺配置 400；缺 `confirm` 400；密钥加密落库、GET 不回明文、`keyHint`；`null` 清除在 zpay 模式被拒、存在在途 zpay 订单时被拒（RV-2）；URL / pid / channels / ttl 校验；`readiness.missing` |
| `entitlement-gate.test.ts` | 豁免（系统 Key、管理员、总开关 off）；请求数恰好放行 M 个（B-9）；token 触顶后拒绝；RPM 滑窗与 `Retry-After`；被拒不扣额度且写 429 日志（B-8）；被月额度拒绝的请求不占 RPM 窗口（RV-7）；**闸门内部异常 → 失败即关闭按免费版限额**（B-7）；5xx 退还、4xx 不退；窗口切换后不误退 |
| `token-metering.test.ts` | `persistLog` 钩子累加；失败状态不计；系统 Key 不计；钩子抛错不影响日志写入与响应 |
| `key-allowance.test.ts` | 达到上限拒绝（`plan_key_limit`）；吊销后可再建；系统级不受限；降级后存量 Key 保留；Skill 安装路径同样受限；管理员代建不受限但计数（RV-10） |
| `media-quota-pct.test.ts` | 倍率 ceil；个人覆盖优先；默认 0（不限）保持不限；`getQuotaView` 一致 |
| `v1-plan.test.ts` | Key 自查形状；无效 Key 401；管理员 / 系统级 `exempt` |
| `account-delete.test.ts` | 删账号清订阅与 `plan_usage`，**保留订单与事件**（B-12），`username_snapshot` 仍在 |
| `migration-backfill.test.ts` | 旧库（无 billing 表）启动建表；回填 `standard→basic`、`premium→advanced`、`basic` 不建行；重复启动不重复回填；清空订阅表后不再回填（`backfill_done` 标记）；**v2 增**：`standard`/`premium` 重度用户（请求数或 token 超过基线套餐上限）被抬到能容纳的套餐，取不到则 `enterprise`（RV-6） |
| `maintenance.test.ts` | 到期降级、订单过期、zpay 兜底查询节流、留存清理保留 `paid/refunded`；`BILLING_JOBS=off` 不起定时器；防重入 |
| `secrets-leak.test.ts` | 扫描所有 billing 路由响应、错误体、事件 `detail`、控制台日志：不含 `ZPAY` 密钥明文；`redactSecrets` 覆盖 `key=` 查询串 |
| `route-guards.test.ts` | 每个路由的鉴权矩阵（游客 401 / 成员 403 / 管理员 200；notify 无需鉴权；`/api/v1/plan` Key 认证）；Cookie 写防线（跨站 text/plain POST → 401）；信封与错误码稳定 |
| `rotate-key.test.ts`（既有，需扩） | `billing.zpay.key_enc` 在 `SEALED_SETTINGS`；轮换后可解密 |
| `gate-bench.test.ts` | `BILLING_BENCH=1` 才跑，记录闸门 p95 增量 |

### 10.3 集成测试（`tests/integration/billing-*.test.ts`，真 socket + 真 handler + loopback 桩 ZPay）

1. `billing-mock-flow`：注册成员 → 登录 → 报价 → 下单 → mock-pay 成功 → `GET /api/me/subscription` 显示 `advanced` → 用该成员的 `ar-` Key 调 `/v1/messages`（桩上游）并读到 `GET /api/v1/plan` 用量 +1；撞月请求上限后得到 429 且桩上游**零调用**。
2. `billing-zpay-flow`：管理员配置 ZPay（指向 loopback 桩 `mapi.php` / `api.php`）→ 切模式 → 成员下单拿到二维码 → 桩按协议用 GET 打回调（带真实签名）→ 订阅生效；重复回调幂等；篡改金额被拒；桩宕机时下单 502 且**没有开通订阅**（R1）。
3. `billing-expiry-and-upgrade`：注入时钟：升级折抵金额与手算一致；到期后惰性降级、闸门立即按免费版执行。

### 10.4 UI 测试（`tests/ui/billing/`，无 jsdom，沿用 `hook-host` 与纯函数测试方式）

`billing-copy`（状态 → 文案 / 徽标 / 动作表）、`usage-meter`（0 / 79 / 80 / 100 / 不限 的语义色与 aria）、`checkout-state`（步骤状态机）、`order-polling`（3 s / 5 min 上限 / 卸载清理）、`billing-client`（URL、方法、信封、整数分）、`payment-settings-form`（密钥不回显、确认词、缺项提示）、`subscription-filters`、`nav-and-gates`（新增两个导航项的 `requiresAuth` / `adminOnly` 标记、成员不发 admin 请求）。

### 10.5 验收标准（逐条可勾选）

| # | 验收项 |
|---|--------|
| AC-1 | 全新库启动后 `billing_plans` 恰有 4 行，默认价 0 / 10 / 20 / 50 分，`free` 不可购买 |
| AC-2 | 默认模式为 `mock`；成员无需任何配置即可：选套餐 → 结账 → 模拟收银台成功 → 订阅生效、`users.tier` 变化、模型列表随之变化 |
| AC-3 | mock 的「失败」「取消」分支可走通，不产生订阅，订单状态正确 |
| AC-4 | 管理员在设置页把模式切到 ZPay：缺配置时被拦并列出缺项；填全后需输入 `ZPAY` 确认；保存后密钥只显示 hint |
| AC-5 | ZPay 协议：签名向量通过；`mapi.php` 表单下单不含 `return_url`；回调为 GET、纯文本应答；金额 / pid / 状态 / 验签任一不符都不履约 |
| AC-6 | 同一回调或查询重复 N 次只开通一次；迟到付款（订单已过期）仍开通（R2）；ZPay 不可达时**不会**开通（R1） |
| AC-7 | 升级折抵与 §5.3 公式一致；付费期内降级被拒；取消订阅后回到免费版且不退款 |
| AC-8 | 管理员可对任意用户 **增（授予）/ 删（撤销）/ 改（套餐、到期、延长、清零用量）/ 查（列表、详情、订单、事件）** 订阅，所有动作有审计事件 |
| AC-9 | 订阅与 API 绑定：套餐限额变化后，用户 `ar-` Key 的请求数 / token / RPM / Key 数 / 媒体倍率立即按新套餐执行；超额返回 429 且上游零调用、不扣额度 |
| AC-10 | 订阅到期后无需后台任务即降级；`BILLING_JOBS=off` 时功能仍正确 |
| AC-11 | 管理员与系统级 Key 不受套餐限制；存量用户升级后无人掉档 |
| AC-12 | 任何响应 / 日志 / 事件中检索不到 ZPay 密钥明文；`rotate-encryption-key` 后密钥仍可用 |
| AC-13 | 界面：中英双语无缺键；亮 / 暗主题对比度达标；360 px 宽度无横向溢出；键盘可完成整个结账流程；弹窗焦点陷阱与 Esc 正常 |
| AC-14 | 全量回归绿：`tsc --noEmit`、单测、UI 测、集成测、`next build`（先 `Remove-Item Env:\NODE_ENV`）、运行期冒烟（`next start` + curl/浏览器）；README §18 与 `.claude-index` 同步 |

### 10.6 会被本功能移动的"钉子"（实施节点必须同步更新，别当回归处理）

- 路由数 151 → 172：`tests/unit/toolchain.test.ts`、`tests/unit/airport-api/inventory.test.ts`、`tests/unit/media/api/admin-route-inventory.test.ts`、`tests/users-admin-ui/airports-readme-contract.test.ts`（先 `grep` 实际断言再改，别凭记忆）。
- 表数 45 → 50（`db` 相关断言与 README / 索引中的表数）；`request_logs` 仍为 29 列、`capability_providers` 仍 23 列（本功能**不**新增列，若发现被动了说明偏离设计）。
- 导航项数与 `requiresAuth` 页面数（成员页 7 → 8）：`tests/ui/pages.test.ts`、`tests/ui/airports-nav.test.ts` 一类。
- README 行数记录在 `.claude-index/{index,config}.md`。
- `rotate-key.test.ts` 的 `_enc` 扫描（设置键清单）。
- i18n 键集合一致性测试（新增 `billing` 命名空间）。

---

## 11. Risks & Mitigations（风险与缓解）

| # | 风险 | 影响 | 缓解 |
|---|------|------|------|
| R-1 | 模拟模式默认开启 → 任何成员可免费自开最高套餐 | 若误带到公网生产，变成"免费企业版" | 这是需求的默认值，故：管理页 / 订单 / 概览处处标"模拟"；`mock` 与真实收入分账；切 ZPay 有确认词；README §18 首屏写明"上线前先切换支付方式"；运维探测改看管理员概览 `mockModeOn`（公开接口不暴露支付模式，RV-8） |
| R-2 | 回调伪造 / 重放（MD5 签名较弱） | 无付款开通订阅 | 先验签、核对 `pid`、金额整数分比较、**回调后二次主动查询**（默认开）、订单幂等；密钥泄漏应急：管理员改密钥即失效旧签名 |
| R-3 | "根管理员"不存在，任何 `admin` 都能改支付配置 | 多管理员场景下权限过宽 | PD-2：集中到 `assertBillingConfigAdmin` 一个函数；配置变更写审计；README 注明；后续引入 root 标记仅改一处 |
| R-4 | 重复履约或漏履约（回调丢失 / 并发） | 多开通 / 付了不开通 | 条件 UPDATE + 事务（B-2）；节拍兜底主动查询；管理员「重新查询」；`expired/cancelled/failed` 迟到付款仍履约（R2） |
| R-5 | ZPay 响应字段与不同易支付实现略有差异（`status` 整数 / 字符串、`msg` 文案、`img` 缺失） | 对接联调失败 | 解析层对 `status` 数字 / 字符串、`payurl/qrcode/img` 任一可用都兼容；连通性测试的分类只用于提示；**本设计未经真实商户账号验证**，实施节点须在桩上覆盖协议细节，并在 README 标"真实环境待验证"（沿用项目对"未验证项"诚实记录的习惯） |
| R-6 | 套餐闸门成为转发热路径的新故障点 | 闸门异常拖垮全部调用 | 失败即关闭到免费版限额而不是放行或 500（B-7）；`billing.enforcement=off` 一键旁路；闸门只做 2 次轻查询；基准测试记录开销 |
| R-7 | token 事后计量 → 限额可被一次大请求略微超出；流式请求中途断开无 token | 用量不绝对精确 | 文档化为"软上限"；请求数是硬上限；管理员可看实际用量 |
| R-8 | RPM 窗口是进程内内存 | 重启清零、多实例不共享 | 项目声明单进程单实例；README 写明；Map 有上限防内存增长 |
| R-9 | 降级后存量 Key 数超过新上限 | 用户困惑 | 不吊销存量，只禁新建，UI 在 Key 页与账单页提示 |
| R-10 | 浮点 / 金额格式错误 | 少收 / 拒收 | 全程整数分；严格 `parseMoneyToCents`；表驱动测试 |
| R-11 | 订单表膨胀 | 查询变慢 | 索引 + 终态非财务订单 400 天清理 + 分页上限 |
| R-12 | `users.tier` 遗留直改通道与订阅投影互相覆盖 | 管理员改的 tier 被订阅事件悄悄覆盖 | UI 去掉直改入口；API 直改记 `tier_manual_override` 事件；README 说明"以订阅为准" |
| R-13 | `settings` 表里存了密文，轮换密钥脚本漏掉 | 轮换后 ZPay 失效 | `SEALED_SETTINGS` 追加 + 既有扫描测试守护 |
| R-14 | 管理员误删 / 误改订阅 | 用户权益丢失 | 二次确认 + 事件审计（含修改前后值）+ 订阅详情抽屉可见历史，可手动恢复 |
| R-15 | 出站请求被滥用为 SSRF（`apiUrl` 管理员可配） | 内网探测 | 仅管理员可配；限 http(s)；`redirect:'manual'`；响应体 64 KB 上限；超时；连通性测试限频 |
| R-16 | 时钟 / 时区：UTC 自然月与用户感知不一致 | 免费用户月初重置时间困惑 | UI 明示"每月 1 日 00:00 UTC 重置"；付费用户按自 `period_start` 起每 30 天的计量周期（§5.3），界面显示具体重置时刻 `resetsAt` |

---

## 12. Rollout / Migration / Rollback

1. **发布**：合并后首次启动自动建表 + 种子 + 回填；默认模拟支付、限额执行 `on`。**风险提示**：限额执行默认开启会让免费版用户立刻受 1 000 次 / 月限制——存量非管理员用户若 `tier=basic` 且用量大，会被限。缓解（v2，RV-6）：回填按 PD-8 的统一规则——以档位映射基线套餐，再向上取第一个能容纳该用户近 30 天请求数与 token 数的套餐，授予**永久**授权（`source='legacy'`）；规则写进 `backfillLegacySubscriptions`。**回填覆盖不到的两项要写进发布说明（RV-14）**：RPM（免费版默认 10 次/分钟，对 Agent 类客户端偏紧）与 Key 数（存量 Key 不吊销，只禁新建）。管理员可先把 `billing.enforcement` 设为 `off` 观察一段时间，或直接调高免费版 `rpm_limit`（均为数据，无需发版）。
2. **灰度**：`billing.enforcement=off` 时只有"订阅 / 订单 / 档位投影"生效，不拦截请求。
3. **回滚**：见 §8.4；或仅关 `enforcement` 与 `BILLING_JOBS=off` 作为软回滚。
4. **生产启用真实支付清单**：公网 HTTPS 的 `siteUrl`、ZPay 商户后台配置回调地址、`ENCRYPTION_KEY` 已备份、先用 0.01~0.10 元真实小额跑一遍（技能 Phase 6.4）、确认回调可达（`curl` notify 应返回 `fail` 而非 404）。

---

## 13. Implementation Work Packages（工作包，按序，供实施节点领取）

| WP | 内容 | 依赖 | 完成判据 |
|----|------|------|----------|
| WP1 | `types/errors/schema/pricing/plans/events` + db 接入 + 种子 + 单测（pricing、plans、migration-backfill） | — | `tsc` + 对应单测绿，表数=50 |
| WP2 | `subscriptions.ts`（生命周期 + tier 投影 + 管理员操作 + 回填）+ 单测 | WP1 | B-1、B-10 通过 |
| WP3 | `config.ts` + `providers/{types,mock,sign,zpay,notify,index}` + `orders.ts`（含 `settleOrder`）+ 单测（含固定签名向量、回调十步、并发履约） | WP1–2 | AC-5、AC-6 单测绿 |
| WP4 | 闸门接缝：`entitlement.ts`、`usage.ts`、两个转发入口、`persistLog`、`createApiKeyForActor`、`resolveDailyLimit`、`/api/v1/plan` + 单测 + bench | WP2 | AC-9、B-7～B-9 |
| WP5 | 其余 20 个路由 + 守卫矩阵测试 + `mapDomainError` 接入 + `purgeAccountBilling` + 钉子更新 | WP2–4 | 路由数 172，`route-guards` 绿 |
| WP6 | i18n `billing` 命名空间、`api/billing.ts` 客户端、成员页全部组件、`PlanChip`、nav | WP5 | AC-2、AC-3、AC-13（成员侧） |
| WP7 | 管理员页（四个 Tab + 抽屉 + 授予）、设置页卡片、账号管理列 / 抽屉入口 | WP5–6 | AC-4、AC-8 |
| WP8 | `maintenance.ts` + `instrumentation.ts` + `rotate-encryption-key` + `.env.example` + 泄漏扫描 | WP3 | AC-10、AC-12 |
| WP9 | 集成测试 3 个、UI 测试、README §18、浏览器走查（`next start` + Edge 截图，亮 / 暗 / 360 px）、全量回归 | 全部 | AC-14 |

每个 WP 完成后先跑自己的单测，再跑 `npx tsc --noEmit`；WP9 才跑全量（单测 / UI 套件 / 集成 / `next build`）。

---

## 14. 已知延后项、开放问题与默认答案

| 问题 | 默认答案（已写进设计，评审可推翻） |
|------|----------------------------------|
| "0.1/0.2/0.5 元"对应哪三个版本 | 基础 / 高级 / 企业，免费为 0（PD-1）；纯数据，改价不改代码 |
| 价格周期 | 30 天；`periods` 1–12 可叠买；无年付折扣 |
| "根管理员"是谁 | 所有 `admin`（PD-2） |
| 免费版是否需要"订阅"动作 | 否，缺行即免费；"订阅"指付费套餐 |
| 升级 / 降级策略 | 升级折抵立即生效；付费期内禁降级，可取消后重买（PD-5） |
| 限额是否对管理员生效 | 不生效（PD-7） |
| 真实退款 | 只记账，不调 ZPay（§2.2） |
| 企业版是否需要额外"联系销售"流程 | 否，当前就是 0.50 元的普通套餐；差异在限额 |
| 套餐增删 | 延后（PD-3） |
| 发票 / 通知 | 延后（§2.2） |
| ZPay 子渠道 `cid` 选择 | 不传，由 ZPay 随机（技能默认）；如需指定，后续在 `zpay` 配置加 `cid` 字段 |
| 移动端 H5 支付 | `device=mobile` 时 UI 额外突出 `payUrl` 跳转按钮；真实手机支付流程未在真机验证 |

---

## 附录 A · 用户可见文案要点（i18n 键前缀 `billing.`，实施时中英同时给）

- 状态：生效中 / 免费 / 即将到期 / 已过期；订单：待支付 / 已支付 / 支付失败 / 已取消 / 已过期 / 已退款。
- 动作：购买 / 续费 / 升级 / 取消订阅 / 继续支付 / 取消订单 / 模拟支付成功 / 模拟支付失败。
- 提示：`模拟支付 · 不会产生真实扣款`、`付费期内不能直接降级：可等到期，或取消订阅后购买较低套餐`、`取消订阅将放弃剩余时长，且不退款`、`已超出套餐的请求额度，将于 {date} 重置，或升级套餐`、`管理员不受套餐限制`。
- 错误：`payment_gateway_unavailable` →「支付通道暂时不可用，请稍后重试，未产生扣款」。

## 附录 B · `GET /api/v1/models` 与套餐的关系

模型列表 = 上游聚合 ∩ 档位授权 ∩ `enabled`，档位来自 `users.tier`，后者来自订阅投影；因此订阅生效 / 到期后，该用户下一次调用 `GET /api/v1/models` 即可见 / 不可见对应模型，**无需改动 `model-catalog.ts`**。

## 附录 C · 事件种类（`subscription_events.kind`）

`activated` `renewed` `upgraded` `canceled` `expired` `admin_grant` `admin_update` `admin_revoke` `order_created` `order_paid` `order_failed` `order_cancelled` `order_expired` `order_refunded` `amount_mismatch` `plan_updated` `config_updated` `mode_changed` `tier_manual_override` `legacy_backfill` `fulfillment_drift` `fulfillment_skipped` `fulfillment_resolved`（后三者见 §5.3.1）；第 2 轮新增 `admin_export`（§15.3 W2-5）。

## 附录 D · 稳定码（改名即破坏性变更，必须写进变更日志）

**错误码（`error.code`）**：`invalid_plan` `invalid_periods` `invalid_pay_type` `downgrade_not_allowed` `permanent_grant_no_renew` `plan_not_purchasable` `order_rate_limited` `payment_gateway_unavailable` `billing_not_configured` `confirmation_required` `key_in_use` `admin_not_billable` `nothing_to_cancel` `order_not_cancellable` `not_a_mock_order` `mock_mode_off` `order_not_pending` `not_a_zpay_order` `order_not_refundable` `subscription_exists` `no_subscription` `free_plan_immutable_field` `order_superseded` `order_not_pending_attention`。
**日志 `request_logs.error` 值**：`plan_rate_limited` `plan_quota_exceeded`。
**Key 创建拒绝前缀**：`plan_key_limit:`。
**设置键**：见 §8.2。**环境变量**：`BILLING_JOBS`。

## 附录 E · 关键默认值速查

订单有效期 30 min · 每用户每小时最多 10 张订单 · 轮询 3 s / 上限 5 min · 节拍 60 s · 回调二次查询超时 3 s · ZPay 出站超时 15 s · 响应体上限 64 KB · RPM 窗口 60 s · 事件保留 730 天 · 用量保留 400 天 · 默认支付模式 `mock` · 默认执行总开关 `on` · 套餐默认值见 §3.1 · 测试向量签名 `177c92cb30cabf260c9a49ad69cbe62c`。

---

## 评审结论

**结论：有条件通过**（设计评审节点，v1 → v2）。

v1 的整体方向、分层、红线（R1–R3）、状态机与协议细节（ZPay 签名向量、`mapi.php` 表单下单、GET 回调十步、主动查询兜底）经对照源码与 `Z-PAY-Install` 技能核实，**可行、完整度高、范围与"顶级产品"目标匹配，无 P0**。评审发现的 6 个 P1（RV-1 用量窗口、RV-2 回调与模式耦合、RV-3 履约状态漂移、RV-4 `clientip`、RV-5 下单并发协议、RV-6 存量回填）与 7 个 P2（RV-7…RV-14）**均已在 v2 正文修订**，文档内不存在未解决的 P0 / P1。

"有条件"指下列须在**实施 / 验收阶段**满足的条件（均为设计无法在纸面上消除的事项，而非设计缺陷）：

1. **ZPay 真实环境联调是未验证项**：协议依据技能文档与固定签名向量，未经真实商户账号验证（R-5、§14）。实施节点必须用 loopback 桩覆盖协议细节，并在 README §18 标注"真实环境待验证"，不得宣称真实支付已验证。
2. **RV-1 / RV-3 / RV-5 是实施最易出错的三处**：对应测试（`subscription-lifecycle` 的窗口滚动、`order-lifecycle` 的五种履约漂移与 `order_superseded`、`zpay-notify` 的"模式已切回 mock 仍履约"）必须先于实现编写并在 WP3 / WP4 验收前通过（CLAUDE.md §七）。
3. **默认模拟支付仅用于演示与联调**：任何面向公网的部署须先切换到真实支付（R-1）；README §18 首屏、管理员页常驻警示条与概览 `mockModeOn` 三处提示缺一不可。
4. **"钉子"同步更新**（§10.6）：路由 151 → 172、表 45 → 50、成员导航 7 → 8、`SEALED_SETTINGS`、i18n 键集合一致性；实施节点先 `grep` 实际断言再改，不得当作回归处理。
5. **发布说明必须写明**：RPM 与 Key 数不按历史回填（RV-14）、token 额度为事后计量的软上限（R-7）、RPM 窗口为进程内存（R-8）、"根管理员"即所有 `admin`（PD-2 / R-3）。

评审未改动任何源码，未执行 `git commit`；本文件是本节点唯一的修改对象。

---

## 实施过程发现的方案缺陷

> 实施节点（迭代 1）在落地 v2 设计时发现的、设计未覆盖或与现状不符的事项。每条都已按"修正后的做法"实施，没有静默偏离。

| ID | 类型 | 发现 | 处置（已实施） |
|----|------|------|----------------|
| IM-1 | 遗漏的钉子 | §10.6 钉子清单没有列出 **媒体日配额倍率**：免费版 `media_quota_pct=50` 使"成员的能力默认日限额"从 20 变成 10，既有 14 个媒体 / Agent 测试（`media/quota`、`media/access`、`media/view`、`media/gateway/search`、`media/api/search-capabilities`、`agent/capability/{availability,plan}`）断言的正是"成员 = 能力默认值"。 | 没有改这些断言：在共用的 `pool-fixtures.ts::resetMediaPool` 与 `quota/access` 两个测试的 setup 里调用新增的 `useDefaultMediaQuota()`（把倍率钉回 100），倍率本身由 `tests/unit/billing/entitlement-gate.test.ts` 的"media quota multiplier"覆盖。产品含义不变：免费成员的媒体日配额是能力默认值的一半（§3.1 的既定值），README §18.2 已写明。 |
| IM-2 | 遗漏的文件 | `GET /api/v1/plan` 是新的**客户端操作**，公共 API 参考目录（`src/shared/api-docs/`）要求"每个真实客户端操作恰好登记一次"（`tests/unit/api-docs/catalog.test.ts`），且 `snippets.ts` 的 `PATHS` 白名单会拒绝未登记路径（否则生成示例代码时抛 `Unregistered documentation path`）。§6.3 没有列这些文件。 | 在 `llm-operations.ts` 登记 `plan` 操作（17 → 18 个），挂到"发现"章节；`snippets.ts` 的 `PATHS` 加入 `/api/v1/plan`；新增中英文键 `docs.discovery.plan`；因参考文档内容变化，`DOCS_VERSION` 由 `1.4.0` 升到 `1.5.0`，并同步 `docs-contract.test.ts` / `catalog.test.ts` 的钉子。 |
| IM-3 | 遗漏的钉子 | `src/lib/media/assets/orphans.ts` 的 `ACCOUNT_REFERENCES` 是 L-19 的结构性测试：任何带 `user_id` 的表都必须声明"删除账号时怎么办"。四张新表（`subscriptions`、`plan_usage`、`payment_orders`、`subscription_events`）被该测试拦下。 | 登记：`subscriptions` / `plan_usage` = `reclaimed`（`purgeAccountBilling` 清理），`payment_orders` / `subscription_events` = `kept_for_audit`（B-12）。 |
| IM-4 | 与现状不符 | §10.6 写"`request_logs` 仍为 29 列"。仓库现状已是 **30 列**（Agent 层加了 `agent_applied`）。 | 本功能确实没有新增任何列（`BILLING_ADDITIVE_COLUMNS` 为空）；测试改为断言"没有 plan / subscription / billing 相关列"，而不是钉死总数。 |
| IM-5 | 签名与依赖环 | §5.6 写 `authorizePlanUsage(apiKey)`。被拒请求要写一行 429 审计日志（需要请求路径推导协议与 `body.model`），且 `persistLog → recordPlanTokens`、`createApiKeyForActor → assertKeyAllowance` 若直接 import 闸门模块会形成 `logs ↔ entitlement`、`apikeys ↔ api-helpers` 的循环依赖。 | `authorizePlanUsage(request, apiKey, model, now?)`（与 `authorizeModelAccess` 对称）；`recordPlanTokens` 拆到 `token-metering.ts`（不 import `logs`）；Key 数上限拆到 `key-allowance.ts`，返回拒绝消息，由 `apikeys.ts` 自己抛 `ApiKeyValidationError`；`BillingError` 的响应由 `mapBillingError` 手工构造（不 import `api-helpers`）。 |
| IM-6 | 顺序缺陷 | §7.3 写"清除密钥在模式为 zpay 时 `409 key_in_use`"，同时写"切 zpay 需 readiness 完整"。若先做 readiness 校验，模式为 zpay 时清除密钥会先报 `400 billing_not_configured`，而不是约定的 `409 key_in_use`。 | `assertSwitchAllowed` 先检查"清除密钥是否被占用"，再检查 readiness 与确认词；测试 `refuses to clear the key while in zpay mode (key_in_use)` 守护。 |
| IM-7 | 细节补全 | §5.6 对 `billing.enforcement=off` 只写"放行（无预占）"。完全不计数会让用量页在观察期（README 建议先关闭执行观察）里一直是 0，失去观察意义。 | 总开关为 off 时仍做请求数预占，但所有限额按 0（不限）处理、跳过 RPM；系统级 Key 与管理员仍不预占。测试 `enforcement off ignores limits but still counts requests`。 |
| IM-8 | 细节补全 | §5.8 写 mock 订单"只能从 `pending` 进入 `paid`"。被"新建订单取代"（`cancelled`）的 mock 订单因此不会再被履约——这与 R2（迟到的钱）并不冲突，因为模拟支付没有钱；只是 UI 上"被取代的模拟订单"不应再显示可点击的收银台。 | 行为按设计实施（`settleOrder` 对 mock 仅允许 `pending`）；`mock-pay` 对非 `pending` 返回 `409 order_not_pending`。 |
| IM-9 | 种子位置 | §8.4 写种子由 `ensureBillingSeed()` 在 `instrumentation.ts` 里执行。测试库与"全新库启动"（AC-1）都不经过 `instrumentation`，`users.tier` 的默认值 `getDefaultPlanTier()` 与闸门读套餐时会遇到空目录。 | 种子 `INSERT OR IGNORE` 同样拼进启动 DDL（`SCHEMA_DDL`），任何一次 `getDb()` 之后目录必在；`ensureBillingSeed()` 仍导出并由 `startBillingMaintenance()` 调用（幂等，覆盖"管理员误删行"的自愈）。 |
| IM-10 | 响应形状 | §7.2 "`502 payment_gateway_unavailable`（订单已记 `failed`，响应带 `order`）" 未规定字段位置。 | 放在 `error.order`（`BillingError.extra` 展开进 `error` 对象），其余错误码的形状不变。 |
| IM-11 | RPM 取整 | `Retry-After` = 最早一次到窗口末的秒数（向上取整）。 | 实现为 `ceil((oldest + 60s − now)/1000)`，下限 1；测试按此公式断言。 |

**前端补充（WP6/WP7）**：

| ID | 发现 | 处置 |
|----|------|------|
| IM-12 | §7.2 `pendingOrder`、订单详情 / `mock-pay` 的 `subscription` 形状未规定。 | `pendingOrder` 返回 `OrderView`（继续支付时再 `GET /api/me/orders/{id}` 取支付指引）；订单详情、`mock-pay`、管理员重查里的 `subscription` 是紧凑的订阅状态（`status/source/periodStart/periodEnd/daysLeft/pricePaidCents`）；管理员订阅详情的 `usage` 是完整用量快照。 |
| IM-13 | `GET /api/admin/users` 不带套餐，账号管理页"套餐"列无法一次取到。 | 前端按付费套餐各读一次 `GET /api/admin/billing/subscriptions?plan=…`（每套餐最多 5 页 × 100），超上限显示"—"而不是猜"免费版"。 |
| IM-14 | `OrderView` 没有 `fulfilledAt`，抽屉里"标记已处理"找不到需人工处理的订单。 | 前端从 `fulfillment_skipped` 事件定位订单；管理员订单列表的 `needsAttention` 仍是权威来源。 |
| IM-15 | 管理员的顶栏 `PlanChip`：顶栏已有角色徽标。 | 管理员不渲染 `PlanChip`（偏离 §9.4 的"管理员显示『管理员』"，信息等价）。 |
| IM-16 | 账号编辑对话框保存时会把表单里的旧 `tier` 一并提交，可能覆盖订阅投影。 | 编辑对话框改为只读 `TierReadout`，保存不再发送 `tier`；创建账号仍可选档位。 |

**未完成 / 未验证（诚实记录）**：真实 ZPay 商户联调、真机 H5 支付、浏览器走查（亮 / 暗 / 360 px 截图，AC-13 的视觉部分）**未执行**，仅有 UI 纯逻辑 / 渲染测试与 `next start` 运行期冒烟（公开接口、守卫 401、两个页面 200）。`.claude-index` 未更新（由后续 regenerate index 节点负责），UI 套件中 `tests/users-admin-ui/readme-contract.test.ts` 的 7 条 index/config 契约因此仍失败，须在该节点之后转绿。

---

## 15. 第 2 轮（迭代 2）：加固、运营与走查（v3）

> 版本 v3 · 2026-11-22。第 1 轮（§1–§14 + IM-1…IM-16）已实现并提交（`a0c3371`，189 个文件）。本节只写**第 2 轮的增量**：不重述 §1–§14，也不推翻其中任何决定。所有"现状"断言都已对照提交后的源码核实，每条缺陷都带文件依据。
> 约定：本轮缺陷编号 `RD-n`，工作包 `W2-n`，验收 `AC-15…AC-26`，新增风险 `R-17…R-21`，新增不变量 `B-13…B-15`。

### 15.0 本轮摘要

第 1 轮交付了完整闭环（4 套餐、mock / ZPay、订单与订阅状态机、闸门、成员页、管理员页、设置卡片）。本轮不再加"新大功能"，目标是把它从"设计与单测正确"推到"真实环境下稳、可运营、看得见"：

1. **补掉 3 个已核实的稳健性缺陷**：迟到付款在回调不可达时会丢（RD-1）；ZPay 抖动会把维护节拍拖到十几分钟（RD-2）；订单"已收款但未履约"时成员看到的却是"订阅已生效"（RD-3）。
2. **让额度可感知、可行动**：被拒请求带结构化字段，控制台在 80% / 100% 时提示，企业版（最高档）用完额度不再是死胡同（RD-4）。
3. **补上运营所需**：订单 / 订阅 CSV 导出、支付通道健康（最近回调 / 最近网关成功或失败）、30 天收入趋势、成员收据（RD-5…RD-7）。
4. **清偿验证债务**：第 1 轮从未做过的浏览器走查（亮 / 暗 / 360 px、键盘、中英）、`.claude-index` 完整重生成、钉子同步（RD-8）。

**本轮明确不做**：用户自助"加量包"（见 §15.10，含扩展草案）、向 ZPay 发起真实退款、自动续费、套餐增删、邮件 / 站内信通知、真实 ZPay 商户联调（仍是未验证项，诚实标注，R-5 不变）。

**红线沿用**：R1–R3 不变；本轮新增的清扫与熔断**不得**改变"ZPay 不可达时绝不开通"（R1）——任何"查询失败 / 超时"都按"未知"处理，既不履约也不把订单判为已付。

### 15.1 对第 1 轮实现的核查结论

| ID | 严重度 | 位置（已读源码） | 问题 | 处置 |
|----|--------|------------------|------|------|
| RD-1 | **P1** | `maintenance.ts::queryOpenOrders` 只查 `status='pending'`（`orders.ts::listQueryCandidates`）；`expireDueOrders` 在订单到期那一刻查一次网关后即判 `expired` | ZPay 的二维码在我方 30 分钟订单有效期之后（以及订单被新单取代 / 取消之后）**可能仍可扫码支付**（评审 RW2-9：技能 / 协议文档未给出二维码有效期，**此前提未验证**，按最坏情形设计，见 R-22；已知的只有回调重试表，累计约 3.1 小时）。自托管常在内网 / NAT 后，ZPay 的 GET 回调到不了（这是最常见的部署形态）。此时过期订单的付款只能靠回调，回调不到 ⇒ 钱已收、订阅不开，只能等管理员发现并点"重新查询"。违背 R2 的精神（"付款必到账"）。`settleOrder` 本身已允许 `expired / cancelled` 入账（`payableFrom`），缺的是"主动去问"。 | **W2-1** 迟到付款清扫 |
| RD-2 | **P1** | `maintenance.ts::paidAccordingToGateway` 无超时参数 ⇒ 落到 `ZPAY_QUERY_TIMEOUT_MS = 15 s`；`expireDueOrders` 最多 50 单、`queryOpenOrders` 最多 20 单，**串行 await** | ZPay 不可达或变慢时，一拍最长 ≈ (50 + 20) × 15 s ≈ 17 分钟；`beating` 守卫使后续节拍被跳过，订阅到期、清理、订单过期全部被拖住（订阅到期还有惰性兜底，订单过期与清理没有）。 | **W2-2** 节拍熔断与时限 |
| RD-3 | **P1** | `views.ts::OrderView` 无 `fulfilledAt`；`checkout-state.ts` 中 `paid → 'success'`；`settle.ts::applyPaidOrder` 在"永久授予生效 / 已持有更高档"时返回 `skipped`，订单为 `paid` 而 `fulfilled_at IS NULL` | 成员付了款，订阅未变更（被跳过），结账页却显示"成功"，订单列表显示"已支付"，没有任何"待处理"提示。管理员页有 `needsAttention`，成员侧没有。IM-14 的描述（"`OrderView` 没有 `fulfilledAt`"）至今成立，只在管理员行（`AdminOrderRow`）补了字段。 | **W2-3** 成员可见的交付状态 |
| RD-4 | P2 | `entitlement.ts::deny` 的响应体仅 `{type:'error', error:{type,message}}`；`resetIso` 只拼进 message 文本 | Agent / SDK 无法程序化区分"配额用尽"与"RPM"，也拿不到重置时间与升级入口，只能解析自然语言。最高档（企业版）用尽额度后，界面既无提示也无出路。 | **W2-4** 结构化拒绝 + 额度横幅 |
| RD-5 | P2 | 全仓库 `admin/billing/**` 无导出路由；`provider-credentials/export.ts` 已有防公式注入的 `csvCell`，但只能在该模块内用 | 财务对账、月度核对都靠截图 / 手抄。 | **W2-5** 管理员 CSV 导出 |
| RD-6 | P2 | `overview.ts` 只有 30 天合计与待处理数；回调是否到达、网关最近是否可达**没有任何持久化信号** | 管理员无法判断"回调为什么没来"（RD-1 的根因诊断）；没有趋势。 | **W2-6** 支付健康 + 收入趋势 |
| RD-7 | P3 | `components/console/billing/OrderHistory.tsx` 只有列表，无可打印的单据 | "订单历史"在产品上缺最后一环：收据。 | **W2-7** 成员收据 |
| RD-8 | P2 | 记忆与 §"未完成"：浏览器走查、真机 H5、`.claude-index` 完整重生成均未做；`index.md` / `config.md` 为手工补丁 | 视觉与交互缺陷（对比度、折行、360 px、键盘、焦点）只靠纯逻辑测试发现不了。 | **W2-9** 走查与债务清零 |
| RD-9 | P3 | `orders.ts::ORDERS_PER_HOUR = 10`，对 mock 同样生效；计数含已取消 / 已被取代的单 | 默认就是模拟支付——演示 / 验收时反复"选套餐 → 取消"十次即 429 `order_rate_limited`，像是产品坏了。限流本是为了保护真实网关。 | **W2-8** 分档限流 |

**已核实无误、本轮不改的第 1 轮行为**（避免重复劳动）：`settleOrder` 单事务 + 条件 `UPDATE`；回调十步且模式无关（RV-2）；`reserveRequest` 原子预占；`finalizePlanRequest` 5xx 退还；`windowStartOf` 周期；`applySubscriptionChange` 同事务投影 `users.tier`；管理员 `updateSubscription` 的 `resolveOrderId`；`clientip` 校验；ZPay 请求不含 `return_url`、查询用 `key` 参数而非签名（与 `Z-PAY-Install` 技能一致）。

**已知且接受的语义（写进 README §18，不当缺陷）**：升级会重置计量窗口（新 `period_start` ⇒ 新 `plan_usage` 行，用户升级后额度从零计）；管理员改套餐同理；免费用户购买后额度重新计；取消订阅回到免费版的 UTC 自然月窗口（该窗口的旧计数保留）。

### 15.2 新增不变量

| # | 不变量 | 守护手段 |
|---|--------|----------|
| B-13 | **"未知"永远不等于"已付"，也不等于"未付"**：网关查询失败 / 超时 / 熔断跳过，只能让订单保持当前状态并留待下次清扫；不得因此履约，也不得把迟到窗口内的订单永久判死 | `late-sweep.test`：网关抛错 / 挂起 ⇒ 订单不变、无事件 |
| B-14 | **迟到清扫只对 `provider='zpay'` 且 `status IN ('expired','cancelled')` 且在窗口内的订单发起查询**；`failed`（从未拿到支付指引）与 `mock` 订单永不被清扫履约 | 同上，表驱动 |
| B-15 | **成员面不得把"已收款但未交付"呈现为成功**：成功页 / 成功文案只由 `delivery==='delivered'` 触发 | UI 状态机测试 |

### 15.3 工作包设计

#### W2-1 迟到付款清扫（RD-1）

新文件 `src/lib/billing/late-sweep.ts`（纯函数 + 一个编排函数，行数 < 150）：

- 常量：`LATE_SWEEP_WINDOW_MS = 24 * 3_600_000`（自 `created_at` 起算）；`LATE_SWEEP_BATCH = 10`；`LATE_SWEEP_CANDIDATE_CAP = 50`。
- **纯函数** `lateSweepIntervalMs(sinceClosedMs: number): number`：`< 10 min → 60_000`；`< 2 h → 300_000`；其余 `1_800_000`。
- **纯函数** `isLateSweepDue(order, now): boolean`：`provider==='zpay'` 且 `status ∈ {expired, cancelled}` 且 `now - createdAt < WINDOW` 且（`lastQueriedAt===null` 或 `now - lastQueriedAt >= lateSweepIntervalMs(now - order.updatedAt)`）。`updatedAt` 即订单被关闭的时刻（`expireOrder` / `cancelOrder` / `supersedePendingOrder` 都写它；`touchQueried` 只写 `last_queried_at`，不会污染它）。
- 仓储 `orders.ts` 新增 `listLateSweepCandidates(now, cap)`：`SELECT * FROM payment_orders o WHERE provider='zpay' AND status IN ('expired','cancelled') AND created_at >= ? AND NOT EXISTS (SELECT 1 FROM subscription_events e WHERE e.order_id = o.id AND e.kind = 'amount_mismatch') ORDER BY COALESCE(last_queried_at,0) ASC LIMIT ?`。订单侧走既有 `idx_orders_created`（24 小时窗口内行数很小）。`subscription_events` 现有索引只有 `(user_id, created_at)` 与 `(created_at)`，**没有 `order_id` 索引**（已核对 `schema.ts`；管理员事件页按订单过滤同样是全表扫描），而 `NOT EXISTS` 每拍最多对 50 个候选各探一次、保留期 730 天的事件表会让它退化成 50 次全表扫描。因此本轮**新增一条幂等的部分索引** `CREATE INDEX IF NOT EXISTS idx_sub_events_order ON subscription_events (order_id, kind) WHERE order_id IS NOT NULL`（进 `BILLING_SCHEMA_DDL`，纯加法、可回滚——旧代码忽略它），同时顺带加速既有的"按订单过滤事件"（评审 RW2-2 的伴生修订，见 §15.6）。
- 编排 `sweepLateOrders(now, breaker)`：取候选 → `isLateSweepDue` 过滤 → 取前 `LATE_SWEEP_BATCH` 个 → 逐个经熔断器（W2-2）`ask`。`touchQueried` **只在熔断器真正发出请求时**调用（评审 RW2-4：熔断后被跳过的候选不得被 `touch`，否则其下一次清扫会被 `lateSweepIntervalMs` 白白推迟至多 30 分钟）。结果分派：
  - `paid` → `settleOrder(id, {source:'maintenance', actor:'system', tradeNo})`；
  - `mismatch`（网关已付但金额不等）→ **不履约**，写一条 `amount_mismatch` 事件（`detail` 含双方金额，沿用 `notify.ts` 的 `recordMismatch` 文案）；**每单至多写一次**——写前 `SELECT 1 FROM subscription_events WHERE order_id=? AND kind='amount_mismatch' LIMIT 1`，已有则只静默（评审 RW2-2：否则阶梯清扫会让单单最多约 76 条事件）；且 `listLateSweepCandidates` 用 `NOT EXISTS (… amount_mismatch …)` 排除已告警的订单，不再反复查询；
  - `unpaid` → 无事；`unknown` → 无事（B-13）。
  返回 `{ checked, settled, mismatched }`。
- 清扫**只依赖 ZPay 凭证完整，不看当前支付模式**（沿 RV-2：模式切回模拟后，在途真实付款仍须入账）；凭证不完整时整段跳过。
- `settleOrder` 无需改动：`payableFrom` 已含 `expired / cancelled`，事件 `order_paid` 的 `detail` 已写 `maintenance; was expired`。
- `maintenance.ts::runBillingBeat` 在 `queryOpenOrders` 之后调用，`BeatSummary` 增 `lateSettled: number`。`BILLING_JOBS=off` 时同样不跑（与其它节拍一致）；此时迟到付款仍可由回调与管理员"重新查询"处理。
- 管理员订单"重新查询"（`requeryOrder`）已支持任意 ZPay 订单，不改。
- **UI 文案**：`QrPayment` 倒计时旁加一句"请在有效期内完成支付；超时后如已付款，系统会在数分钟内自动开通"；过期 / 已取消订单行加同义提示。成员订单行对迟到到账的单显示"迟到到账"标签（见 W2-3 的 `paidLate`）。

#### W2-2 节拍熔断与时限（RD-2）

只改 `maintenance.ts`（拆出 `gateway-breaker.ts` 保持文件 < 1000 行与函数 < 60 行）：

- `MAINTENANCE_QUERY_TIMEOUT_MS = 5_000`，所有节拍内的网关查询都传 `{ timeoutMs }`（`QueryOptions` 已支持）。
- `createGatewayBreaker(budgetMs = 20_000, now = Date.now)`：`tripped` 在**第一次**网关异常（不可达 / 超时 / 非 2xx，即 `queryOrder` 抛错）后置位；`elapsed > budgetMs` 也置位。注意 HTTP 200 + 业务 `code≠1`（"订单不存在"等）**不是异常**——`queryOrder` 返回 `paid=false`，只算 `unpaid`，不熔断（否则每拍遇到第一张未付单就熔断，清扫形同虚设）。`ask(order): Promise<GatewayAnswer>`，其中 `GatewayAnswer = { state: 'paid'; tradeNo: string \| null } \| { state: 'mismatch'; gatewayCents: number \| null } \| { state: 'unpaid' } \| { state: 'unknown' }`：已熔断直接返回 `unknown`（不发请求，也不 `touchQueried`）；`paid` = 网关 `paid` 且金额整数分相等；`mismatch` = 网关 `paid` 但金额不等（评审 RW2-2）。**一个熔断器只服务一拍。**
- `expireDueOrders`：`paid` ⇒ 履约；`mismatch` ⇒ 写一次 `amount_mismatch`（规则同 W2-1）并仍按 TTL 本地置 `expired`；`unpaid` / `unknown` ⇒ 仍按 TTL 本地置 `expired`（B-13：之后由 W2-1 清扫补救）。`queryOpenOrders` / `sweepLateOrders`：`unknown` ⇒ 跳过，不改状态。
- `listQueryCandidates` 的排序由 `ORDER BY created_at ASC` 改为 `ORDER BY COALESCE(last_queried_at,0) ASC, created_at ASC`（评审 RW2-12：慢网关下预算每拍只够问前几单，旧排序会让最老的几单每拍先被问、较新的待支付单饿死）。
- 单拍耗时超过 30 s 记一条 `console.warn('[billing] beat took Nms')`，供运维发现。
- `runBillingBeat(now?, deps?)`：`deps = { gateway?: PaymentProvider; clock?: () => number }` 仅供测试注入（形参 2 个，符合 ≤ 5）。
- 注意：`prune`、订阅到期两项**与网关无关**，必须排在网关相关工作之前或独立 `guarded`，保证网关再慢也不影响它们（现顺序已是订阅到期在前、清理在后；改为清理也在网关工作之前）。

#### W2-3 成员可见的交付状态（RD-3，B-15）

- `views.ts`：`OrderView` 增 `tradeNo: string | null`（成员自己的订单，收据需要；`AdminOrderRow` 去掉重复字段）、`delivery: 'delivered' | 'pending_review' | 'not_applicable'`、`paidLate: boolean`。纯函数 `deliveryOf(order)`：`status==='paid'`：`fulfilledAt!==null → delivered`，否则 `pending_review`；其它状态 `not_applicable`（含 `refunded`）。`paidLate = paidAt !== null && paidAt > expiresAt`。
- 前端 `api/billing.ts` 解析与 `OrderView` 类型同步（缺省值：`delivery='not_applicable'`、`paidLate=false`，对旧响应宽容）。
- `checkout-state.ts`：轮询得到 `paid` 且 `delivery==='pending_review'` ⇒ 进入新的 `received` 终态（文案"已收到付款，订阅暂未变更，管理员会尽快处理"，中性色而非成功色，带"复制订单号"按钮与指向订单历史的链接）；只有 `delivered` 才进 `success`。`OrderHistory` 状态标签同理：`已支付 · 待处理`（warning）。
- **实现要点（评审 RW2-5）**：`checkout-state.ts::settle()` 是轮询（`orderSettled`）、`mock-pay` 响应（同一事件）与 `resume` 三条路径的**唯一汇合点**，所以特判必须放在这里而不是轮询处：`outcomeOfStatus(status)` 改为 `outcomeOfOrder(order: OrderView)`（`paid` 时看 `order.delivery`），`CheckoutOutcome` 增加 `'received'`；穷尽 Record 必须同步——`checkout-state.ts::OUTCOMES`、`CheckoutResult.tsx::OUTCOMES`、`billing-copy.ts` 的状态语气表（编译期会拦住漏项）。默认的模拟支付流程同样会走到这里（例如：先开订单、管理员随后授予永久订阅、成员再点"支付成功" ⇒ `paid` + `skipped`），不能只覆盖 ZPay。
- 管理员"标记已处理"（`fulfillment_resolved`）会置 `fulfilled_at`，此后 `delivery==='delivered'`；订单历史对该态只写"已支付"，**不**写"已开通"（订阅并非由本单开通），避免误导。
- **不**向成员泄漏 `fulfillment_skipped` 的内部原因文本（"a permanent grant is active"），统一用"原因：当前订阅状态与此订单不匹配"一句，细节只给管理员。
- 管理员页：`OrdersTab` 的 `needsAttention` 行为不变；订阅抽屉里"标记已处理"沿用 `resolveOrderId`。

#### W2-4 结构化拒绝与额度横幅（RD-4）

**服务端（`entitlement.ts`）**：`deny()` 新增可选 `fields`，响应体变为 `{ type:'error', error:{ type, message, code, plan, limit, resets_at?, retry_after_s?, upgrade_url } }`：

| 场景 | `code` | 其它字段 |
|------|--------|----------|
| 请求数 / token 额度用尽 | `plan_quota_exceeded` | `plan`（失败即关闭时为 `free`）、`limit`（触发的那个上限）、`window:'cycle'`、`resets_at`（ISO） |
| RPM | `plan_rate_limited` | `plan`、`limit`、`window:'minute'`、`retry_after_s`（与 `Retry-After` 头同值） |

- `message` 文本与 `plan_quota_exceeded:` / `plan_rate_limited:` 前缀**保持不变**（既有测试与日志检索依赖）。
- `upgrade_url`：配置了 `siteUrl` 时为 `<siteUrl>/console/billing`，否则相对路径 `/console/billing`。
- 响应头新增 `x-aragon-plan-resets-at`（仅额度用尽）；额度用尽**不加 `Retry-After`**（数天的等待对客户端没有意义，官方 SDK 也只认 ≤ 60 s 的值），**但加 `x-should-retry: false`**——评审 RW2-3 更正：官方 Anthropic / OpenAI SDK 对 429 默认重试 2 次，**与有无 `Retry-After` 无关**，去掉头并不能阻止重试；每次重试还会再写一行 `plan_quota_exceeded` 的 429 审计日志（一次调用 3 行）。`x-should-retry: false` 是这两家 SDK 都认的关闭重试头。RPM 的 429 **不加**该头（重试是期望行为），其 `Retry-After` 保持。
- `x-aragon-plan` 头目前只在额度用尽的响应上有、RPM 的没有；结构化体里的 `plan` 字段对两种拒绝都给，不再依赖该头。
- 两个协议共用同一形状（现状即如此）。不含任何内部 id / 计数以外的信息。
- **文档同步（评审 RW2-8，已核实为必做）**：`src/i18n/messages/{zh-CN,en}/docs.ts` 已写明"429（`plan_quota_exceeded` 或 `plan_rate_limited`）"。更新这两处说明：429 体含 `error.code / plan / limit / window / resets_at | retry_after_s / upgrade_url`，额度用尽带 `x-should-retry: false`、RPM 带 `Retry-After`；`DOCS_VERSION` `1.5.0 → 1.6.0`，同步 `docs-contract.test.ts` / `catalog.test.ts` 的钉子（先 `grep` 实际断言再改）。

**客户端（成员页 / 顶栏）**：

- 新组件 `QuotaBanner`（`components/console/billing/`，纯展示 + 纯函数 `quotaBannerOf(subscription)` 决定级别）：取请求数与 token 两个计量中**更差**的一个，用既有 `describeUsage`：`warning`（≥ 80%）显示"本周期请求额度已用 {n}%，将于 {date} 重置"+ [升级套餐]；`exhausted` 显示危险色横幅，**不可关闭**，文案"额度已用尽，调用将返回 429，直到 {date}"+ [升级套餐]。
- **最高档死胡同**（评审 RW2-15：企业版默认上限为 0 = 不限量，默认数据下不会触发，仅在管理员给最高档设了上限后出现；走查造数据时须先改该上限）：当前计划已是价格最高的可购买套餐（`isHigherTier` 无更高目标）时，CTA 改为"联系管理员调整额度"（`mailto` 不使用；仅文案 + 复制 `upgrade` 信息按钮，不引入新联系渠道），并在管理员侧见 W2-6 的"额度用尽用户"计数。
- `warning` 横幅可按"周期"关闭：`localStorage` 键 `billing.quota.dismissed:<planId>:<resetsAt>`，读写全部 `try/catch`，失败即不记忆（B 要求：存储不可用时页面仍正确渲染）。
- `PlanChip`（顶栏）在 `warning / exhausted` 时加一个小圆点 + `aria-label` 补充"额度即将用尽 / 已用尽"，不依赖颜色单独传达。
- 管理员无横幅（不受限，PD-7）。

#### W2-5 管理员 CSV 导出（RD-5）

- **抽取共用 CSV 工具**：把 `provider-credentials/export.ts` 里的 `csvCell`、`FORMULA_LEAD` 与 BOM 常量**原样**移到 `src/lib/csv.ts`（纯函数），`provider-credentials/export.ts` 改为从中导入并保持原导出名（`export { csvCell } from '@/lib/csv'`），使既有测试不动。billing 不得 import `provider-credentials`（避免模块孤岛 / 环）。
- 新路由（均 `withAdmin`，GET，`cache-control: no-store`，`content-type: text/csv; charset=utf-8`，`content-disposition: attachment; filename="aragon-orders-<UTC日期>.csv"`，文件名只由日期生成，不含任何用户输入）：
  - `GET /api/admin/billing/orders/export`：过滤参数与列表一致（`status, provider, q, from, to, needsAttention, userId`），**最多 5000 行**，超出时返回前 5000 行并带头 `x-aragon-export-truncated: true`。列：`orderNo, username, plan, periods, action, list_yuan, credit_yuan, amount_yuan, provider, pay_type, status, trade_no, created_at, paid_at, expires_at, refunded_at, delivery, failure_reason`。金额用 `formatCents`，时间为 ISO-8601 UTC。
  - `GET /api/admin/billing/subscriptions/export`：过滤参数与订阅列表一致（`plan, status, source, q`）；列：`username, plan, status, source, period_start, period_end, days_left, requests_used, requests_limit, tokens_used, tokens_limit`；管理员账号不导出。
- 所有文本单元格经 `csvCell`（公式前缀 `=+-@\t\r` 被加 `'`）。**不含**任何密钥、`payUrl`、二维码链接。
- 审计：每次导出写一条 `subscription_events`，`kind='admin_export'`、`actor='admin:<id>'`、`detail='orders rows=N filters=…'`（过滤串截断 120 字符、已清洗）。新增事件种类需同步**三处**清单（评审 RW2-7）：`types.ts::EVENT_KINDS`、`components/console/api/billing-admin-shapes.ts::BILLING_EVENT_KINDS`、`components/console/subscriptions/event-copy.ts::EVENT_KIND_KEYS`（穷尽 Record，中英文案），以及附录 C 与"每个种类都有文案"的既有测试。`event-copy.ts::eventTone` 对 `admin_` 前缀已落到 `info`，无需改色。
- **订阅导出的取数（评审 RW2-10）**：`listSubscriptions` 把 `limit` 钳到 ≤ 100 且为游标分页，导出用同一过滤参数**循环取页**至多 50 页（5000 行），**先剔除管理员再计数与截断**，所以 `x-aragon-export-truncated` 以"剔除后仍有更多行"为准；每行的用量经 `buildAdminRow` 取（5000 行 × 2 次主键点查，同步执行在毫秒级，可接受）。订单导出同理按 `listOrders` 的游标取页。
- UI：`OrdersTab` / `SubscriptionsTab` 工具栏各加一个"导出 CSV"次级按钮，实现为 `<a href="…?<当前过滤>" download>`（同源 GET，Cookie 鉴权，不走 `fetch`，无需 Blob）；点击后在按钮旁 3 秒内显示"已开始下载"的 `aria-live` 提示。
- 路由数 **172 → 174**。

#### W2-6 支付健康与收入趋势（RD-6）

- **无新表。** 使用 `settings` 新键（明文，非密钥，不入 `SEALED_SETTINGS`）：`billing.health.last_notify_at`、`billing.health.last_gateway_ok_at`、`billing.health.last_gateway_fail_at`、`billing.health.last_gateway_fail_reason`（经 `scrubSecrets`，≤ 120 字符）。
- 写入口 `recordGateway(kind, now, reason?)`（`health.ts`）：进程内记住上一次落库的状态与时间；**状态翻转（ok↔fail）立即落库，同态重复每键至多 1 次 / 60 s**（避免高频回调 / 轮询写放大，同时不让翻转滞后——评审 RW2-6：纯节流会在"失败后很快恢复"时让卡片长时间显示 `failAt > okAt` 的过期警告）；失败只 `console.warn`，**永不抛**。
- **语义声明（评审 RW2-13）**："网关最近成功"= **HTTP 层可达且返回可解析 JSON**，**不**代表凭证有效（商户号 / 密钥错误时 ZPay 返回 HTTP 200 + 业务错误码，`queryOrder` 只得 `paid=false`，会记为成功）。卡片文案用"网关可达 / 网关不可达"，不写"支付正常"；凭证有效性仍只由设置页"测试连接"（`ping` → `bad_credentials`）判定，卡片旁放"去测试连接"链接。
- 钩子位置：`providers/index.ts::getProviderFor('zpay')` 返回的 provider 外包一层装饰器，记录 `createPayment` / `queryOrder` 的成功与失败（`zpay.ts` 保持"不读库"）；`providers/notify.ts` 在**验签通过之后**记 `last_notify_at`（验签失败不记，避免被伪造请求刷新）。
- `overview.ts`：`BillingOverview` 增 `health: { lastNotifyAt, lastGatewayOkAt, lastGatewayFailAt, lastGatewayFailReason, lateSettled7d, exhaustedMembers }` 与 `series30d: Array<{ day: 'YYYY-MM-DD'; realCents: number; mockCents: number; orders: number }>`（**稠密**30 项，UTC 日，缺日补 0；一条 `GROUP BY date(paid_at/1000,'unixepoch'), provider`）。`lateSettled7d` = 近 7 天 `paid_at > expires_at` 的已付单数；`exhaustedMembers` = 当前计量窗口内请求数或 token 已达上限的非管理员用户数（上限 0 视为不限）。**实现规约（评审 RW2-1，原"一条联表 SQL 走 `plan_usage` 主键"不可实现）**：`plan_usage` 主键是 `(user_id, window_start)`，`window_start` 是计算值，必须与 `windowStartOf` 逐位一致。新建 `src/lib/billing/exhaustion.ts`，导出**一个**共用 SQL 片段 `EXHAUSTED_FROM_WHERE`，被概览计数与列表过滤共同使用（二者永不分叉）：
    - 以 `users u LEFT JOIN subscriptions s ON s.user_id = u.id` 为底，`LEFT JOIN billing_plans bp ON bp.id = CASE WHEN s.user_id IS NOT NULL AND s.plan_id != 'free' AND (s.period_end IS NULL OR s.period_end > @now) THEN s.plan_id ELSE @freeId END`（`@freeId` = 默认套餐 id，取 `is_default=1`，与 `getDefaultPlan` 一致；无行 / 免费 / 已过期的成员都落到它）；
    - 窗口起点用整数算术：活跃付费 → `s.period_start + (MAX(0, @now - s.period_start) / 2592000000) * 2592000000`（SQLite 整数除法，对非负数等价于 `floor`；`MAX(0, …)` 对应 `windowStartOf` 的 `Math.max(0, elapsed)`，管理员把 `period_start` 设到未来时不出负窗口；常量即 `USAGE_CYCLE_DAYS × DAY_MS`，从 `pricing.ts` 导入后绑定，不手写）；其余 → `@monthStart`（TS 侧由 `monthStartUtc(now)` 算好后绑定）；再 `LEFT JOIN plan_usage pu ON pu.user_id = u.id AND pu.window_start = <上式>`；
    - 条件：`u.role != 'admin' AND ((bp.monthly_request_limit > 0 AND COALESCE(pu.requests,0) >= bp.monthly_request_limit) OR (bp.monthly_token_limit > 0 AND COALESCE(pu.input_tokens,0)+COALESCE(pu.output_tokens,0) >= bp.monthly_token_limit))`。
    - 测试（`overview.test.ts` / `subscription-filters`）：免费成员（无 `subscriptions` 行）用尽、付费成员在第 2 个 30 天周期用尽、永久授权成员用尽、上限 0 不计、管理员不计、**`windowStartOf` 与 SQL 窗口表达式在随机 `periodStart / now` 上逐点相等**、**计数 = 过滤结果集大小**。
- UI `OverviewStrip`：
  - 新"支付通道"卡：mock 模式显示"模拟支付"（沿用 `MockBadge`）；zpay 模式显示"最近回调 {相对时间 / 从未}"、"网关最近成功 {…}"，若 `lastGatewayFailAt > lastGatewayOkAt` 显示警告 + 失败原因；`lastNotifyAt` 为空且存在已付 ZPay 订单时显示提示"尚未收到过回调：请确认 ZPay 商户后台的回调地址是公网 HTTPS；未收到回调时，系统会通过主动查询与迟到清扫兜底"。
  - 30 天趋势：内联 SVG 柱状图（`role="img"` + `aria-label` 概述 + 一张 `sr-only` 的数据表）。真实收入用品牌实心柱，模拟收入用**描边空心柱**（不能只靠颜色区分，且两者永不叠加成一个总数）；零值日不画柱但保留刻度；暗色主题走既有 token。
- `exhaustedMembers > 0` 时概览卡显示一个可点击的计数，链接到订阅列表并预置"用量 ≥ 100%"过滤（过滤沿用 `subscription-filters.ts`，若无该维度则本轮新增 `usage=exhausted` 过滤参数，列表路由处理同一语义）。

#### W2-7 成员收据（RD-7）

- 新组件 `ReceiptDialog`（`components/console/billing/`）：对 `paid` / `refunded` 订单，在订单行提供"收据"按钮，弹窗内容来自 `OrderView`（订单号、套餐、期数、动作、原价、抵扣、实付、支付渠道、`tradeNo`、支付时间、状态）。零新增接口。
- **模拟订单**：弹窗顶部固定 `MockBadge` 的"模拟支付 · 非真实交易凭证"，并带斜向水印文字；真实订单无水印。
- 打印（评审 RW2-11）：弹窗经门户渲染，与页面根是**兄弟节点**，无法在弹窗内部用 Tailwind `print:` 变体隐藏页面其余部分。改为在全局样式（`src/app/globals.css`）加一条 `@media print` 规则：`body * { visibility: hidden }`，`[data-print-root], [data-print-root] * { visibility: visible }`，`[data-print-root] { position: absolute; inset: 0; margin: 0 }`，并隐藏弹窗遮罩与按钮（`[data-print-hide]`）。弹窗根节点带 `data-print-root`；纸面为单页 A4 竖版、黑白可读（走查用 `page.pdf()` 校验页数 = 1，含 360 px 视口下打开的情形）；按钮"打印 / 保存为 PDF"调用 `window.print()`。
- 可达性：焦点陷阱与 Esc 沿用 `Dialog`；金额为文本而非图片。
- 已退款订单显示"已退款 · {time}"，并注明"退款在支付渠道侧处理"。

#### W2-8 订单限流分档（RD-9）

- `orders.ts`：`ORDERS_PER_HOUR_REAL = 10`、`ORDERS_PER_HOUR_MOCK = 30`；`assertOrderRate(userId, now, provider)` 按当前模式取上限；计数口径不变（含已取消）。`ORDERS_PER_HOUR` 旧导出保留为 `REAL` 的别名，避免打断既有测试 / 文档引用；`order_rate_limited` 文案保持。
- README §18 与 §7.2 备注同步。

#### W2-9 走查与债务清零（RD-8）

本节是**验收条件**，不是可选项。沿用 `walkthrough-harness` 的做法：种子化的生产 `next start`（先 `Remove-Item Env:\NODE_ENV`）+ `playwright-core` 驱动 Edge；会话通过写入 `user_sessions` 行得到（登录需验证码）；种子经管理员 API 与直接写库完成。工具脚本放暂存目录，**不进仓库**，仓库里只保留结果清单 `docs/plans/subscription-billing/verify/walkthrough.md`（场景、视口、结论、缺陷与修复）。

场景矩阵（每项在 **亮 / 暗** × **1280 / 360 px** × **中 / 英** 中至少覆盖其代表性组合，并在清单里写明实际覆盖了哪些）：

1. 成员 · 免费版首次进入 `/console/billing`：套餐对比、当前套餐卡、用量条、横幅（无）。
2. 成员 · 买基础版：确认步骤 → 模拟收银台（成功）→ 成功页 → 当前套餐卡更新 → 顶栏 `PlanChip`；同一流程走"失败"与"取消"。
3. 成员 · 升级（折抵显示）、续费、取消订阅二次确认；付费期内降级被拒的提示。
4. 成员 · 额度 85% / 100% 横幅、最高档用尽的文案（用直接写 `plan_usage` 造数据）。
5. 成员 · 订单历史：待支付 / 已支付 / 失败 / 已取消 / 已过期 / `pending_review`（直接把一单 `fulfilled_at` 置空造出）/ 迟到到账；收据弹窗与打印（`page.pdf()` 检查为单页）。
6. 管理员 · `/console/subscriptions` 四个 Tab、概览条与趋势图、授予 / 修改 / 撤销、抽屉时间线、订单重新查询、标记退款、CSV 导出（下载文件内容抽检：BOM、公式前缀、行数）。
7. 管理员 · 设置页"支付与订阅"卡：mock → zpay 缺配置被拦、填全后确认词、密钥只显示 hint；`siteUrl` 非公网 HTTPS 的警示。
8. 键盘与可达性：全流程仅用键盘可完成结账；弹窗焦点陷阱与 Esc；`prefers-reduced-motion`；对比度在 150 ms 过渡之后读取（等待 ≥ 200 ms）；360 px 无横向溢出（`document.documentElement.scrollWidth <= clientWidth`）。

走查中发现的缺陷**必须在本轮修复**并补回归测试，清单里逐条记录；修不了的写进"未完成"，不得隐瞒。提交时只 `git add` 本功能的文件与 `verify/walkthrough.md`，**不要整目录添加**：`docs/plans/**/verify/` 下已有他处遗留的未跟踪脚本与截图（评审 RW2-16）。场景 4 的"最高档用尽"需先把企业版上限改为非 0（默认 0 = 不限量，RW2-15）。

债务清零：① 走查结论写入 `verify/walkthrough.md`；② 实施节点同步所有钉子（§15.7）；③ 实施与评审结束后由 `regenerate index` 节点完整重生成 `.claude-index`（本轮不再手工补丁，`index.md` / `config.md` 的手工段落由重生成覆盖）；④ README §18 增补 W2 各项与"仍未验证"清单。

### 15.4 文件 / 模块变更计划

| 动作 | 文件 | 意图 |
|------|------|------|
| N | `src/lib/billing/late-sweep.ts` | 迟到清扫：区间函数、到期判断、编排 |
| N | `src/lib/billing/gateway-breaker.ts` | 每拍熔断器与预算 |
| N | `src/lib/billing/health.ts` | 支付通道健康的节流写入与读取 |
| N | `src/lib/csv.ts` | 共用 CSV 单元格 / BOM（从 `provider-credentials/export.ts` 原样迁移） |
| N | `src/lib/billing/export.ts` | 订单 / 订阅 CSV 构建（纯函数 + 上限） |
| N | `src/app/api/admin/billing/orders/export/route.ts` | 订单 CSV |
| N | `src/app/api/admin/billing/subscriptions/export/route.ts` | 订阅 CSV |
| N | `src/components/console/billing/QuotaBanner.tsx`、`quota-banner-state.ts` | 额度横幅与纯函数 |
| N | `src/components/console/billing/ReceiptDialog.tsx` | 收据与打印 |
| N | `src/components/console/subscriptions/PaymentHealthCard.tsx`、`RevenueTrend.tsx` | 概览的通道健康与趋势图 |
| N | `src/lib/billing/exhaustion.ts` | 共用 `EXHAUSTED_FROM_WHERE`（概览计数与列表过滤同源，RW2-1） |
| N | `docs/plans/subscription-billing/verify/walkthrough.md` | 走查结论清单 |
| M | `src/lib/billing/schema.ts` | 追加幂等索引 `idx_sub_events_order`（RW2-2） |
| M | `src/components/console/api/billing-admin-shapes.ts` | `BILLING_EVENT_KINDS` 加 `admin_export`（RW2-7） |
| M | `src/app/globals.css` | `@media print` 规则（RW2-11） |
| M | `src/lib/billing/subscription-admin.ts` | 列表增 `usage=exhausted` 过滤，使用 `exhaustion.ts`（RW2-1） |
| M | `src/i18n/messages/{zh-CN,en}/docs.ts`、`src/shared/api-docs/catalog.ts` | 429 体 / 头说明与 `DOCS_VERSION` 1.6.0（RW2-8） |
| M | `src/lib/billing/maintenance.ts` | 熔断、超时、清扫接入、`BeatSummary.lateSettled`、可注入依赖 |
| M | `src/lib/billing/orders.ts` | `listLateSweepCandidates`、分档限流 |
| M | `src/lib/billing/views.ts` | `OrderView` 增 `tradeNo/delivery/paidLate` |
| M | `src/lib/billing/entitlement.ts` | 结构化拒绝体与头 |
| M | `src/lib/billing/overview.ts` | `health`、`series30d`、`exhaustedMembers` |
| M | `src/lib/billing/providers/index.ts`、`providers/notify.ts` | 健康装饰器与回调时间 |
| M | `src/lib/billing/types.ts`、`events.ts`、`index.ts` | `admin_export` 事件种类与导出 |
| M | `src/lib/provider-credentials/export.ts` | 改为从 `@/lib/csv` 导入并转导出（行为不变） |
| M | `src/components/console/billing/{checkout-state,CheckoutResult,OrderHistory,QrPayment,PlanChip,BillingPanel,billing-copy}.ts(x)` | `received` 终态、状态标签、提示文案、横幅、收据入口 |
| M | `src/components/console/subscriptions/{OverviewStrip,OrdersTab,SubscriptionsTab,subscription-filters,event-copy}.ts(x)` | 通道卡 / 趋势、导出按钮、用尽过滤、新事件文案 |
| M | `src/components/console/api/billing*.ts` | 新字段解析（宽容旧响应） |
| M | `src/i18n/messages/{zh-CN,en}/billing.ts`（及 docs 命名空间如需） | 中英文案同时给，键集合一致 |
| M | `README.md` §18、`docs/plans/subscription-billing/spec.md` | 文档与"实施过程发现的缺陷"追加 |
| M | 既有钉子（§15.7） | 路由数、事件种类、文档版本 |

### 15.5 接口设计增量

| 方法 | 路径 | 守卫 | 说明 |
|------|------|------|------|
| GET | `/api/admin/billing/orders/export` | `withAdmin` | CSV，≤ 5000 行，`x-aragon-export-truncated`；写 `admin_export` 事件 |
| GET | `/api/admin/billing/subscriptions/export` | `withAdmin` | CSV，≤ 5000 行 |

**响应形状的增量（均为加字段，不删不改旧字段）**：`OrderView` 增 `tradeNo`、`delivery`、`paidLate`；`GET /api/admin/billing/overview` 增 `health`、`series30d`、`exhaustedMembers`；LLM 转发 429 体增 `error.code/plan/limit/window/resets_at|retry_after_s/upgrade_url`。

**错误码**：无新增。**事件种类**：`admin_export`（附录 C）。**设置键**：四个 `billing.health.*`（附录 D 的"设置键"）。**不变**：表数 50、`request_logs` 列数；`BILLING_SCHEMA_DDL` 仅追加 `idx_sub_events_order` 一条索引（§15.6；`schema.ts` 的结构性测试若按 DDL 文本钉死需同步）。

### 15.6 数据模型

无新表、无新列。**新增 1 条幂等部分索引** `idx_sub_events_order ON subscription_events (order_id, kind) WHERE order_id IS NOT NULL`（W2-1 的 `amount_mismatch` 去重与候选排除所需；评审 RW2-2 修订，原稿"无新索引"作废）。`payment_orders` 的既有索引 `idx_orders_created` 支撑清扫查询；`settings` 新增 4 个明文键（见 W2-6）。迁移 / 回滚：新键缺省 = "从未"，回滚即忽略；索引由 `CREATE INDEX IF NOT EXISTS` 建立，旧代码不受影响；新代码对旧数据完全兼容。

### 15.7 测试与验收

**先写失败测试再改实现**（CLAUDE.md §七）。新增 / 扩展的测试：

| 文件 | 关键用例 |
|------|----------|
| `tests/unit/billing/late-sweep.test.ts` | `lateSweepIntervalMs` 三档边界；`isLateSweepDue` 表驱动（provider / status / 窗口 / 间隔）；过期单迟到付款被清扫履约；`cancelled`（被取代）单同样；**网关抛错 / 挂起 ⇒ 订单与订阅不变、无事件（B-13）**；金额不符 ⇒ `amount_mismatch` **仅写一次**、不履约、之后不再进入候选（RW2-2）；`mock` 与 `failed` 单永不被查询（B-14）；窗口外不查；熔断后被跳过的候选 `last_queried_at` 不变（RW2-4）；模式为 mock 但 ZPay 凭证完整时仍清扫（RW2-14） |
| `tests/unit/billing/gateway-breaker.test.ts` | 首次失败即熔断、后续 `ask` 不发请求；预算耗尽熔断；挂起的桩网关下 `runBillingBeat` 在 `预算 + 单次超时` 内返回，且订阅到期与清理仍执行；`unknown` 时到期订单仍本地过期且之后被清扫救回；HTTP 200 + 业务 `code≠1`（订单不存在）只算 `unpaid`、**不熔断**；待支付候选按 `last_queried_at` 轮转，慢网关下较新的单不被饿死（RW2-12） |
| `tests/unit/billing/order-view.test.ts` | `deliveryOf` 全状态；`paidLate`；`skipped` 履约的订单 `delivery==='pending_review'` |
| `tests/unit/billing/entitlement-gate.test.ts`（扩展） | 429 体字段齐全且 `message` 前缀未变；失败即关闭时 `plan==='free'`；额度用尽无 `Retry-After` 且带 `x-should-retry: false`、RPM 有 `Retry-After` 且**无** `x-should-retry`（RW2-3）；`upgrade_url` 随 `siteUrl` 变化；`plan` 字段两种拒绝都有 |
| `tests/unit/billing/export.test.ts` | 公式注入单元格被加 `'`；BOM；5000 行截断与头；过滤与列表一致；无密钥 / 链接列；`admin_export` 事件写入；成员访问 403、游客 401 |
| `tests/unit/csv.test.ts` + 既有 credentials 导出测试 | 迁移后行为字节级不变 |
| `tests/unit/billing/health.test.ts` | 同态节流（60 s 内不重复写）、**翻转立即写**（RW2-6）；写库失败不抛；伪造（验签失败）回调不更新 `last_notify_at`；装饰器记录成功 / 失败 |
| `tests/unit/billing/overview.test.ts`（扩展） | `series30d` 稠密 30 项、real / mock 分账、UTC 日边界；`lateSettled7d`；`exhaustedMembers`（上限 0 不计） |
| `tests/unit/billing/order-rate.test.ts` | mock 30 / zpay 10；切模式后立即按新档 |
| `tests/ui/billing/quota-banner.test.ts` | 80% / 99% / 100% 边界；两个计量取更差者；最高档文案；`localStorage` 抛错时仍渲染 |
| `tests/ui/billing/checkout-state.test.ts`（扩展） | `paid + pending_review ⇒ received` 而非 `success`（B-15），且**经 `orderSettled`（轮询 / `mock-pay` 响应）与 `resume` 三条路径各一例**（RW2-5） |
| `tests/ui/billing/receipt.test.ts` | mock 水印与徽标；退款状态；无 `tradeNo` 时不渲染该行 |
| `tests/integration/billing-late-payment.test.ts` | 真 socket + loopback ZPay 桩：下单 → 到期 → 桩改为已付 → 一拍内入账；桩全程不可达时订单保持过期且 `runBillingBeat` 不被拖住 |

**验收标准**

| # | 验收项 |
|---|--------|
| AC-15 | 订单过期 / 被取代后，若 ZPay 报告已付且金额相符，≤ 2 个节拍内自动开通；若网关不可达则保持原状且不丢（恢复后仍可入账）；24 小时窗口外不再查询 |
| AC-16 | ZPay 全部请求挂起时，一个节拍在 `20 s + 单次超时` 内返回，订阅到期与过期订单清理不受影响 |
| AC-17 | `paid` 但未履约的订单：成员结账页显示"已收到付款，待处理"而非成功；订单历史有"待处理"标签；管理员 `needsAttention` 可处理 |
| AC-18 | 额度用尽 / RPM 的 429 体含 `code/plan/limit/…/upgrade_url`，`message` 前缀不变；额度用尽带 `x-should-retry: false`、RPM 不带；上游零调用、不扣额度（沿 AC-9）；参考文档已同步（`DOCS_VERSION` 1.6.0） |
| AC-19 | 控制台在 80% 出现警示横幅、100% 出现不可关闭的危险横幅；最高档的 CTA 不是"升级" |
| AC-20 | 管理员可导出订单与订阅 CSV；含 `=cmd|…` 的用户名在文件中被转义；导出写审计事件；成员无法访问 |
| AC-21 | 概览显示通道健康（最近回调 / 网关成功 / 失败原因）与 30 天趋势；真实与模拟收入从不相加；趋势图有文本等价物 |
| AC-22 | 成员可打开并打印已付 / 已退款订单的收据；模拟订单带"非真实交易凭证"水印 |
| AC-23 | mock 模式下每小时可建 30 单，ZPay 仍为 10 单 |
| AC-24 | `verify/walkthrough.md` 覆盖 §W2-9 八个场景并含亮 / 暗、360 px、键盘、中英；发现的缺陷已修复并有回归测试 |
| AC-25 | 全量回归绿：`tsc --noEmit`、根单测、UI 套件、集成测试、`next build`、`next start` 运行期冒烟（含两个导出路由 401 / 403 / 200） |
| AC-26 | README §18 更新；`.claude-index` 已完整重生成并与代码一致（表 50、路由 174） |

**会被本轮移动的"钉子"（先 `grep` 实际断言再改）**：路由数 172 → 174（`tests/unit/toolchain.test.ts`、`tests/unit/airport-api/inventory.test.ts`、`tests/unit/media/api/admin-route-inventory.test.ts`、`tests/users-admin-ui/airports-readme-contract.test.ts` 与 README / 索引中的数字）；`subscription_events.kind` 枚举与 `event-copy` 完整性测试；`SETTINGS` 键清单类测试（新 `billing.health.*`；它们**不是**密钥，不得进 `SEALED_SETTINGS`）；i18n 键集合一致性；`DOCS_VERSION`（仅当文档文案变化）；`provider-credentials` 的导出测试（迁移后必须原样通过）；README 行数记录；若有按 `BILLING_SCHEMA_DDL` 文本 / 索引清单断言的结构性测试，同步新增的 `idx_sub_events_order`（先 `grep` 再改）。

### 15.8 风险与缓解

| # | 风险 | 缓解 |
|---|------|------|
| R-17 | 清扫误把"未付款"判成已付 | 只在 `paid===true` 且金额整数分相等时履约；`settleOrder` 条件 `UPDATE` 保证幂等；`mock` / `failed` 排除（B-14）；沿用回调同一金额校验 |
| R-18 | 清扫 / 查询放大对 ZPay 的请求量，触发其风控 | 单拍上限 10 个清扫 + 20 个待支付查询；阶梯间隔（1 / 5 / 30 分钟）；24 小时窗口；熔断一旦失败本拍即停 |
| R-19 | 熔断导致过期订单更多地走"本地过期"，用户在清扫之前看到"已过期" | 设计即如此（B-13）：UI 文案说明"如已付款会自动开通"；清扫间隔在刚过期的 10 分钟内是 60 秒 |
| R-20 | CSV 导出泄漏 PII / 被公式注入 | 仅管理员；固定文件名；上限 5000；`csvCell` 防注入；无密钥 / 链接；写审计事件 |
| R-21 | 健康键写入放大 / 被伪造刷新 | 进程内 60 s 节流；验签通过后才记回调；写失败不抛 |
| R-22 | "二维码在订单有效期后仍可支付"的前提未验证（RW2-9）；若 ZPay 二维码实际更早失效，清扫只是多发几次无效查询，无资金风险；若更晚失效（> 24 h），窗口外的迟到付款仍只能靠回调 / 管理员"重新查询" | 窗口 `LATE_SWEEP_WINDOW_MS` 是常量，联调确认后调整；`amount_mismatch` 每单一次、阶梯查询、熔断三重限制请求量；README 的"仍未验证"清单写明 |
| R-5（沿用） | 真实 ZPay 联调仍未验证 | README 继续标注"真实环境待验证"；本轮的清扫与健康信号正是为联调期的可观测性而设 |

### 15.9 实施工作包与顺序

| WP | 内容 | 依赖 | 完成判据 |
|----|------|------|----------|
| W2-A | `csv.ts` 迁移 + `export.ts` + 两个导出路由 + `admin_export` 事件 + 单测 + 钉子（路由 174） | — | AC-20 |
| W2-B | `gateway-breaker.ts` + `maintenance.ts` 改造 + `late-sweep.ts` + 仓储函数 + 单测 + 集成测 | — | AC-15、AC-16 |
| W2-C | `views.ts` 新字段 + 前端解析 + `checkout-state` / `CheckoutResult` / `OrderHistory` + UI 测 | — | AC-17 |
| W2-D | `entitlement.ts` 结构化拒绝 + `QuotaBanner` + `PlanChip` 提示 + 文档同步 | — | AC-18、AC-19 |
| W2-E | `health.ts` + 装饰器 + `overview.ts` + `PaymentHealthCard` + `RevenueTrend` | W2-B | AC-21 |
| W2-F | `ReceiptDialog` + 限流分档 + i18n 收尾 | W2-C | AC-22、AC-23 |
| W2-G | 走查 + 缺陷修复 + README §18 + 全量回归 + `next build` + 运行期冒烟 | 全部 | AC-24、AC-25；AC-26 在随后的 `regenerate index` 节点完成 |

每个 WP 先跑自己的单测，再跑 `npx tsc --noEmit`；W2-G 才跑全量。Windows 注意事项：长 heredoc / 反斜杠用 Write 写文件；构建前 `Remove-Item Env:\NODE_ENV`；仓库没有 prettier，格式化沿用第 1 轮的暂存安装做法（`--print-width 100 --single-quote --trailing-comma all`）。

### 15.10 已评估但本轮不做（及原因）

| 项 | 原因 | 扩展路径 |
|----|------|----------|
| **用户自助"加量包 / 充值"**（需求原文"订阅或者充值"） | 新增订单种类会触及 `settleOrder`、闸门预占 / 退还、报价与三处 UI，且与"套餐内多价格"同属 §2.2 已延后的商品模型；在最后一轮引入新的收款商品，风险高于收益。本轮以"充值 = 续费叠买 1–12 期"落地（界面按钮用词"续费 / 充值"，不新增概念），并用 W2-4 解决最高档用尽的死胡同感知 | 草案：`payment_orders.kind IN ('plan','boost')` + `plan_usage.bonus_requests/bonus_tokens`（窗口内加量，不结转）+ 闸门上限 = 套餐 + 加量；订单 `snapshot` 记录加量 |
| Webhook 告警（回调长期未到 / 待处理订单） | `alerts` 的事件集合是凭据池契约，扩展会改外部 Webhook 载荷 | W2-6 的健康信号已具备数据；后续迭代再接 |
| 向 ZPay 发起真实退款 | 沿用 §2.2 | `mark-refunded` 之后接 `api.php?act=refund` |
| 管理员代用户下单 | 无需求；授予订阅已覆盖运营诉求 | — |

### 15.11 评审关注点（给设计评审节点）

1. B-13 的"未知 ≠ 已付 ≠ 未付"在熔断场景下是否仍保证 R1 / R2（尤其 `expireDueOrders` 在 `unknown` 时仍本地过期，是否可接受）。
2. 迟到清扫的 24 小时窗口与 ZPay 二维码实际有效期的关系（未验证；窗口可配置为常量，若联调发现更长应上调）。
3. `OrderView` 新增 `tradeNo` 对成员暴露网关单号是否可接受（仅其自己的订单，且收据需要）。
4. 429 体新增字段与第三方 SDK 的兼容（只加字段，`message` 与 `type` 不变）。
5. `csv.ts` 迁移是否保持 `provider-credentials` 导出字节级一致。

---

## 评审结论（第 2 轮：§15，v3 → v4）

**结论：有条件通过**（设计评审节点，评审对象 §15；文档版本 v3 → v4，即 §15 的"v2"）。

§15 的方向正确、范围与"顶级产品"目标匹配：三个稳健性缺陷（RD-1 迟到付款、RD-2 节拍停摆、RD-3 成员侧交付状态）经对照已提交源码**全部属实**，修复路径可行、不动 R1 / R2 红线、不新增表 / 列 / 错误码。评审发现 **0 个 P0、3 个 P1、11 个 P2、2 个 P3**（见「评审记录（第 2 轮）」），P1 / P2 **均已在 §15 正文修订**，文档内不存在未解决的 P0 / P1：

- **RW2-1（P1）** `exhaustedMembers` 与"用量 ≥ 100%"过滤不可按原文实现——已给出共用 SQL 片段规约（整数窗口算术 + 默认套餐 LEFT JOIN），并要求"SQL 窗口与 `windowStartOf` 逐点相等""计数 = 过滤结果集"两类测试；
- **RW2-2（P1）** 三态 `ask` 无法表达金额不符——改四态，`amount_mismatch` 每单一次，伴生一条幂等部分索引 `idx_sub_events_order`（§15.6，"无新索引"的原稿表述已作废）；
- **RW2-3（P1）** "不加 `Retry-After` 即可阻止 SDK 重试"前提错误——改加 `x-should-retry: false`，并强制同步参考文档（`DOCS_VERSION` → 1.6.0）。

对 §15.11 五个评审关注点的回答：

1. **B-13 与 R1 / R2**：成立。`unknown` 时仍按 TTL 本地置 `expired` 可接受——`settleOrder` 本来就允许从 `expired / cancelled` 入账，且 W2-1 在刚过期的 10 分钟内每 60 秒复查；资金安全只取决于"只有 `paid` 且金额相等才履约"，与本地状态无关。前提是 RW2-2 / RW2-4 的修订（`touch` 时机、`mismatch` 态）到位。
2. **24 小时窗口**：保留为保守常量；前提"二维码过期后仍可支付"**未验证**（RW2-9、R-22），无资金风险，仅影响多发的无效查询量，联调后调整。
3. **`OrderView.tradeNo` 对成员可见**：可接受——仅限其本人订单，且是收据所需；不含 `payUrl` / 密钥。
4. **429 体新增字段**：兼容——只加字段，`type` 与 `message` 前缀不变；OpenAI / Anthropic 两种形状的错误对象都容纳 `code` 等额外键。
5. **`csv.ts` 迁移字节级一致**：可行——`csvCell` / `FORMULA_LEAD` / BOM 当前即 `provider-credentials/export.ts` 内的 3 个常量 / 函数，原样迁移并转导出即可，要求既有导出测试**不改一字**通过。

"有条件"指下列须在**实施 / 验收阶段**满足的条件（设计无法在纸面上消除）：

1. **先写失败测试再改实现**，尤其 RW2-1（窗口等价性）、RW2-2（`mismatch` 仅一次）、RW2-3（`x-should-retry`）、RW2-5（三条路径的 `received`）这四类最易写错的用例（CLAUDE.md §七）。
2. **真实 ZPay 联调仍是未验证项**（R-5、R-22）：不得宣称真实支付 / 迟到清扫已在真实环境验证；README §18 的"仍未验证"清单必须保留并补入"二维码有效期"一项。
3. **W2-9 浏览器走查是验收条件而非可选**：亮 / 暗 × 1280 / 360 px × 中 / 英、键盘、打印单页（`page.pdf()`）；走查发现的缺陷必须本轮修复并补回归测试，修不了的如实写入"未完成"。
4. **钉子同步**（§15.7）：路由 172 → 174、三处事件种类清单、`DOCS_VERSION` 1.6.0、`idx_sub_events_order`；先 `grep` 实际断言再改，不当作回归处理。
5. **`.claude-index` 由 `regenerate index` 节点完整重生成**（AC-26），不再手工补丁；走查提交只 `git add` 本功能文件。

评审未改动任何源码，未执行 `git commit`；本文件是本节点唯一的修改对象。


---

## 实施过程发现的方案缺陷（第 2 轮 · §15）

> 实施节点（迭代 2）在落地 §15（v4）时发现的、设计未覆盖或与现状不符的事项。每条都已按"修正后的做法"实施并带回归测试，没有静默偏离。

| ID | 类型 | 发现 | 处置（已实施） |
|----|------|------|----------------|
| IM2-1 | 设计缺陷（真实 bug） | W2-6 的 `EXHAUSTED_FROM_WHERE` 用整数除法重建计量窗口起点。`node:sqlite` 把**每个 JS number 都按 double 绑定**，于是 `MAX(0, ? - period_start) / 2592000000` 成了实数除法，`floor` 丢失，付费成员（含永久授权）的窗口起点算错、永远查不到 `plan_usage` 行，`exhaustedMembers` 与 `usage=exhausted` 对付费用户恒为 0。由"随机 `periodStart / now` 上 SQL 窗口与 `windowStartOf` 逐点相等"的测试（RW2-1 要求的那一条）当场抓到。 | 该参数改为 `CAST(? AS INTEGER)`，其余不变；`exhaustion.ts` 注释写明原因；`overview.test.ts` 保留 150 轮随机逐点对照与相邻窗口负例。 |
| IM2-2 | 与现状不符 | AC-20 / W2-5 用"含 `=cmd\|…` 的用户名"举例，但用户名校验（`validateUsername`）只允许字母、数字、点、短横与下划线且必须以字母数字开头，**用户名本身不可能以公式字符开头**。公式注入的真实面是自由文本列（`failure_reason` 含网关返回的 `msg`、`trade_no`）。 | `csvCell` 仍对所有文本单元格生效（纵深防御）；测试改为用 `failure_reason = '=HYPERLINK(…)'` 的订单验证被加 `'` 前缀与引号转义，并保留 `csv.test.ts` 的单元格表。 |
| IM2-3 | 测试陷阱 | `Response.text()` 按 UTF-8 解码会**吞掉 BOM**，"CSV 以 BOM 开头"无法用 `text()` 断言。 | 路由测试改读 `arrayBuffer()`，断言前 3 字节为 `EF BB BF`，再用 `text()` 取行。 |
| IM2-4 | 遗漏的钉子 | §15.7 的钉子清单没写 `tests/unit/billing/order-lifecycle.test.ts` 的"每小时 10 单"用例——W2-8 把默认（模拟）模式上限改为 30，该用例必红。 | 改为"模拟模式 30 张"；新增 `order-rate.test.ts` 覆盖 ZPay 10 张与切模式后立即按新档。 |
| IM2-5 | 遗漏的钉子 | `tests/unit/media/api/admin-route-inventory.test.ts` 的 `BASELINE_ROUTES`（130）含第 1 轮的 21 条 billing 路由，路由 +2 后"总数 − 基线 − 文档路由 = 媒体路由数"的算术钉子会失败；清单只提到了总数 172 → 174。 | `BASELINE_ROUTES` 130 → 132，并同步 `toolchain` 的精确路由集合（加入两条导出路由）、`airport-api/inventory`、`airports-readme-contract`。 |
| IM2-6 | 设计补全 | W2-2 把 `createGatewayBreaker` 写成 `(budgetMs, now)`，但"挂起的网关"在注入桩下**不会**触发 `fetch` 的 `AbortSignal` 超时（桩不理会信号），熔断器只靠它无法在 `预算 + 单次超时` 内返回。 | 熔断器自己对每次 `queryOrder` 加 `withDeadline(timeoutMs)`（Promise.race + `unref` 定时器），与 `fetch` 超时互为保险；选项改为对象 `{ budgetMs, timeoutMs, clock, gateway }`（形参数符合 ≤ 5），`runBillingBeat(now, deps)` 透传 `gateway / clock`。 |
| IM2-7 | 设计补全 | W2-1 / W2-2 的 `ask` 需要"仅在真正发出请求时 `touchQueried`"，但 `touchQueried` 的时刻应是**节拍的逻辑时间 `now`**（测试与排序都用它），而不是熔断器时钟的 `Date.now()`。 | `ask(order, { touchAt })`：由调用方传入节拍 `now`，熔断时不触碰（RW2-4 的测试 `does not push back candidates the open breaker skipped`）。 |
| IM2-8 | 设计补全 | W2-6 要求健康装饰器记录 `createPayment` / `queryOrder` 的成败，但 ZPay 对**商户配置错误**返回 HTTP 200 + 业务错误码，`zpay.ts` 把它抛成 `PaymentGatewayError('ZPay: …')`；若一律记失败，"网关可达"会被商户密钥错误误导为"不可达"（与 RW2-13 的语义声明冲突）。 | 装饰器 `observed()`：`PaymentGatewayError` 且消息以 `ZPay` 开头（网关亲自作答）记 `ok`，其余传输层故障（不可达 / 超时 / 非 JSON / 非 2xx）记 `fail`；`health.test.ts` 覆盖"`failCreate`（业务拒绝）不记失败"。 |
| IM2-9 | 测试基建 | 集成测试需要"接受连接但永不应答"的网关来验证 AC-16；`billing-harness.ts` 的 ZPay 桩只有 `down`（立即 500）。 | 桩加 `hang` 开关（纯加法）；`billing-late-payment.integration.test.ts` 在真 socket 上验证挂起网关下一拍在 `20 s + 单次超时` 内返回。 |
| IM2-10 | 与现状不符 | W2-7 要求收据显示"已退款 · {time}"，但 `OrderView` 没有 `refundedAt`（只有 `AdminOrderRow` 通过 `PaymentOrder` 拿得到），成员端读不到退款时间。 | `OrderView` 加 `refundedAt: number \| null`（纯加法，旧响应读作 `null`）；`ReceiptDialog` 有值时写"已退款 · 时间"，无值退回"该订单已退款"。 |
| IM2-11 | 设计补全 | W2-7 把收据设想为共用 `Modal`，但 `Modal` 面板是带 transform 的相对定位元素，无法被 `@media print` 拉到纸面原点。 | `ReceiptDialog` 自成一个带 `data-print-root` 的门户层（焦点陷阱与 Esc 自行实现，遮罩与按钮带 `data-print-hide`）；`globals.css` 的 `@media print` 规则按 RW2-11 实现。单页 A4 是否成立由走查的 `page.pdf()` 校验（见走查清单）。 |
| IM2-12 | 设计补全 | W2-3 写"`resume` 也走 `settle()`"，但既有 `resume` 事件直接把状态置为 `pay` 步，从不判断订单是否已结算。 | `resume` 对非 `pending` 订单同样经 `settle()`（`use-checkout` 把订阅随同一事件带入），`paid + pending_review` 得到 `received`；`checkout-state.test` 三条路径（`orderSettled`、模拟支付响应、`resume`）各一例。 |
| IM2-13 | 设计补全 | W2-6 "尚未收到过回调"提示的条件是"存在已付 ZPay 订单且 `lastNotifyAt` 为空"，但概览没有"已付 ZPay 订单数"字段。 | 以 `revenue30d.realCents > 0`（30 天内有真实收入）近似；概览不再为此多加字段。 |
| IM2-14 | 设计补全 | `adminOrderActions` 的"重新查询"按钮只对 `pending / expired / failed` 开放，而 W2-1 之后 `cancelled`（被新单取代）的 ZPay 订单同样会收到迟到付款，管理员需要手动兜底入口。 | `cancelled` 加入可重新查询状态；`subscription-filters.test` 同步。后端 `requeryOrder` 本来就接受任意 ZPay 订单。 |
| IM2-15 | **走查发现的真实缺陷（P1）** | 结账确认对话框的报价请求被 `useQuote` 自己的 effect 清理函数中止：`dispatch('quoteLoading')` 翻转了 effect 的依赖 `wantsQuote`，清理随即 `abort()`；`AbortError` 被静默忽略，对话框永远显示"正在计算价格…"，**成员无法下单**。第 1 轮因没有浏览器走查（§14 / README 的"未验证"项）而漏掉。 | effect 改为只依赖 `(step, planId, periods)`；`tests/ui/billing/quote-effect.test.ts` 用真实 React effect 生命周期复现（未修复时超时失败）。详见 `verify/walkthrough.md` W-1。 |
| IM2-16 | 设计缺陷 | W2-7 的打印规则"`body * { visibility: hidden }`"保留页面布局，打印出 3 页。 | 额外 `body > *:not([data-print-root]) { display: none }`、`html/body` 复位、收据根 `position: static`；`page.pdf()` 校验 4 例均为单页（W-2）。 |
| IM2-17 | 设计缺陷 | W2-6 要求趋势图带 `sr-only` 数据表，直接给 `<table>` 加 `sr-only` 会在 360 px 撑出横向滚动（393/360）。 | 包一层 `<div class="sr-only">`（W-3）。 |
| IM2-18 | 与现状不符 | 第 1 轮 `CurrentPlanCard` 里"额度用尽 · 升级后继续"的提示与 W2-4 的横幅重复，且对最高档矛盾。 | 删除卡内提示与两条 i18n 键，由横幅承担（W-4）。 |
| IM2-19 | 细节补全 | 模拟订单的失败原因是固定英文串，中文界面原样展示。 | 失败原因只对非 `mock` 订单展示（W-5）。 |

**本轮验证结论**：`tsc --noEmit` 干净；根单测 6306 通过、UI 套件 3090 通过、billing 集成测试 16 通过、`next build` 成功、`next start` 运行期冒烟（两个导出路由 guest 401 / member 403 / admin 200）。全量集成套件另有 6 个失败（`skill-install.integration` 5 个、`api-docs.integration` 1 个，"Redemption unknown"，真实安装器 / 本机运行时）——**在未改动的 `a0c3371` 干净检出上同样失败**，与本轮无关，未处理；浏览器走查清单见 `verify/walkthrough.md`。**仍未验证**：真实 ZPay 联调、二维码有效期（R-22）、真机 H5、真实 SDK 对 `x-should-retry: false` 的行为。
