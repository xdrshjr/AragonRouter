# Agent Skill 安装与连接自动配置实施方案

> **面向下游实施节点：** 使用 `superpowers:executing-plans` 按本文工作包执行；
> 遵循本任务图的开发、评审和提交职责。本设计节点只交付方案，不修改业务源码、不提交代码。

**目标：** 用户从“安装”页面复制一次指令，Agent 完成项目级 Skill 安装、
网关地址与个人 API Key 配置，随后直接调用网关，无需用户另设环境变量。

**架构：** 延续现有公开文档与无依赖 Node 安装器，增加短时安装票据和专属个人凭据。
长期 Key 仅由安装器兑换后保存到项目内忽略目录，由随 Skill 安装的调用工具自动读取。
安装页面负责生成指令、展示服务端确认状态和吊销连接，不声称能够观察用户本地文件。

**技术栈：** Next.js 15.5 App Router、React 19、TypeScript strict、Tailwind CSS 3.4、
Node.js >= 22.5、`node:sqlite`、Vitest 2；不增加第三方运行时依赖。

**版本：** v2（设计评审修订）。**核对基线：** 当前 HEAD `fad42df53f5f9bd3c9d7652c11cecc284f12e870`。
**产物定位：** `plan/current` 的预期值见同目录 `blackboard-fallback.json`。
本环境缺少 `TASK_SERVER_URL`，三次写入均失败；备用记录不代表远端已成功登记。

## 评审记录

对 v1 逐节核对现有源码与项目规范，发现 **0 项 P0、15 项 P1、6 项 P2**。
以下问题均已直接修入本文正文；“已修复”指设计契约已明确，不代表业务实现或运行验收已完成。

| 编号 | 级别 | 发现的问题与影响 | 正文修复位置 | 状态 |
| --- | --- | --- | --- | --- |
| DR-01 | P1 | 名称允许 80 字，但 `normalizeKeyName` 上限为 64，生成票据成功后兑换必然失败 | §3.2、§5.1 | 已修复 |
| DR-02 | P1 | 表单变更一律 DELETE，会意外吊销已完成连接；替换连接开关没有交互定义 | §3.2–3.3 | 已修复 |
| DR-03 | P1 | complete 后票据失效，页面仍可能复制它并让另一项目安装，必然失败 | §3.3–3.4 | 已修复 |
| DR-04 | P1 | complete 将数据库等 5xx 误报 401，且复用鉴权时 `x-api-key` 优先于 Bearer | §5.2、§5.4 | 已修复 |
| DR-05 | P1 | 每次公开请求全库对账可阻塞同步 SQLite；事务内抛错可能回滚刚执行的过期吊销 | §6.2–6.3 | 已修复 |
| DR-06 | P1 | stage/backup 位于 Skill 扫描目录且包含入口文件，可能被发现为重复 Skill | §7.5–7.6 | 已修复 |
| DR-07 | P1 | journal 未定义崩溃窗口；成功即删 backup 与确认失败可恢复旧连接互相冲突 | §7.6 | 已修复 |
| DR-08 | P1 | 重跑先下载最新清单，会把响应丢失恢复变成文档升级冲突 | §7.6 | 已修复 |
| DR-09 | P1 | 私有文件损坏与文件不存在未区分，可能静默退回环境变量而串用账号 | §7.4、§7.7 | 已修复 |
| DR-10 | P1 | 仅凭 HTTP 状态判断流式成功会漏掉 200 SSE 错误；304 也被误判为失败 | §7.7 | 已修复 |
| DR-11 | P1 | 兑换/确认响应的大小、形状、期限与重试次数未固定，恶劣网络下可能挂起或误写凭据 | §5.2、§7.2、§7.6 | 已修复 |
| DR-12 | P1 | no-store 只约束正常响应，`withAuth` 提前拒绝与异常响应可能遗漏；Content-Type 规则不完整 | §5.1、§5.4 | 已修复 |
| DR-13 | P1 | completed 元数据 30 天后清除，本地没有确认标记，重跑会再次确认并得到 404 | §6.3、§7.4、§7.6 | 已修复 |
| DR-14 | P1 | 远程 HTTP 的限制仅写在页面与 CLI，服务端创建入口仍可能接受不安全 origin | §4.3、§5.1 | 已修复 |
| DR-15 | P2 | 手动复制需要短暂显示票据，与“票据永不进入 DOM”的绝对约束矛盾 | §3.4、AC-05 | 已修复 |
| DR-16 | P2 | 浏览器本地时钟与过期最后查询失败可能把已完成连接误报为过期 | §3.4、AC-23 | 已修复 |
| DR-17 | P2 | “仅当前账号使用”易误解为票据持有者仍需登录，而它实际是短时 Bearer 凭据 | §3.2、§7.3、§11 | 已修复 |
| DR-18 | P2 | 专属 Key 可能被误解为独立配额或细粒度权限，实际共享本人账号的既有权限与配额 | §3.3、§6.3 | 已修复 |
| DR-19 | P2 | 30 天历史消失后缺少长期 Key 管理去向，终态记录筛选时间基准也不清楚 | §3.3、§5.2、§6.3 | 已修复 |
| DR-20 | P2 | 文件计划缺少 runtime 安全参数和规范完整约束，静态渲染也不能证明新 Hook 行为 | §7.7、§8–10 | 已修复 |
| DR-21 | P1 | “全部公开文件摘要”包含 connection.json 自身会形成无法计算的自引用，升级字段集也未固定 | §7.4、§7.6 | 已修复 |

逐节结论：§1–2 的一次复制目标、短时票据与项目级范围可行，保留原设计；
§3 修正连接生命周期及交互；§4–6 补齐服务端边界、错误和事务语义；
§7 明确跨平台安装与恢复顺序；§8–10 保留 58 项文件计划并补充职责和验收；
§11–12 补齐风险、回退和节点完成边界。没有需要用户另行决策的设计分叉。

---

## 1. 概述

现有 `/console/docs` 已向游客、成员和管理员公开完整调用文档，覆盖双协议 LLM、
六类媒体能力与十五个客户端操作。用户可以复制指令，将两份 Markdown 与
`connection.json` 安装进 Codex、Claude Code、Cursor 或通用项目目录。
问题在于安装只配置了 BaseURL，`SKILL.md` 仍要求事后设置 `ARAGON_API_KEY`。
Agent 读懂文档后仍缺少可用凭据，安装成功与能实际调用之间存在断点。

本轮在侧栏底部增加位于“调用文档”正上方的“安装”，打开独立页面
`/console/install`。用户选择 Agent 与终端，登录后生成并复制安装指令；
Agent 在当前项目执行指令时，自动取得这一用户的一把专属客户端 Key，
将 BaseURL、Key 和安装元信息作为一个连接整体保存，并安装自动读取它的调用工具。
页面展示票据有效期、确认结果、重试与吊销入口；游客继续可以了解功能和下载公开资料。

本轮沿用现有 UI 的暗色表面、浅边框、克制的品牌绿、紧凑排版和中英双语。
核心体验是“选择 Agent → 复制给 Agent → 连接就绪”，不要求用户理解环境变量、
服务器加密或内部鉴权类型。项目内连接只控制 AragonRouter API 的调用，
不改写 Agent 自身的模型供应商、全局设置或其他项目的凭据。

## 2. 现状、范围与设计选择

### 2.1 已核对的源码事实

| 位置 | 当前行为 | 本轮衔接方式 |
| --- | --- | --- |
| `src/shared/api-docs/install-command.ts` | 四目标、POSIX / PowerShell、纯 origin 校验 | 保留旧签名，另增带票据指令生成函数 |
| `public/api-docs/install.mjs` | 无依赖、校验摘要、只装文档、已有内容不同即冲突 | 添加受控升级、凭据配置与确认；保留原有无票据模式 |
| `src/shared/api-docs/skill.ts` | 文档入口依赖手工配置环境变量 | 优先指导调用本地工具；旧安装保留环境变量路径 |
| `src/components/console/docs/AgentSkillCard.tsx` | 在文档页独立生成旧安装指令 | 改为链接新安装页面，保留公开下载 |
| `src/components/console/nav.ts` | 文档与设置位于 bottom，文档 exact/public | 在文档之前插入 exact/public 安装项 |
| `src/app/api/me/keys/route.ts` | 强制个人作用域，管理员也只管理本人 Key | 安装凭据同样强制本人归属，不创建系统 Key |
| `src/lib/apikeys.ts` | 客户 Key 只存 SHA-256，不可恢复明文 | 不尝试从列表恢复旧 Key；兑换时新建专属 Key |
| `src/lib/api-helpers.ts` | 会话写操作有全站 Cookie 防线；客户端 Key 校验账号状态 | 新会话接口用 `withAuth`，CLI 接口显式拒绝 Cookie 鉴权 |
| `src/lib/db.ts` | 内联幂等 DDL、同步事务 `withTransaction` | 增加一张独立表，复用事务，不改变原表语义 |
| `scripts/rotate-encryption-key.mjs` | `SEALED_COLUMNS` 明确列出加密列 | 覆盖安装兑换短期密文并增加真实轮换回归 |
| `src/instrumentation.ts` | Node 分支启动后台任务，构建阶段须隔离 | 新增独立、可停止的票据清理心跳 |

已读取 `README.md`、`CLAUDE.md` 和项目索引；README 中“安装后配置自己的
ARAGON_API_KEY”是本轮需要更新的旧行为。索引仅作导航，以当前源码为准。
不读取或输出开发环境 `.env.local`、真实数据库或任何实际凭据。

### 2.2 三种候选方案

| 方案 | 用户体验 | 成本与问题 | 结论 |
| --- | --- | --- | --- |
| 短时票据，安装器兑换专属 Key | 一次复制即可配置，长期 Key 不经过页面或聊天指令 | 一张票据表、兑换/确认接口与回收逻辑 | **采用** |
| 把新建 Key 直接拼入复制指令 | 开发成本低，同样一次完成 | 长期 Key 进入剪贴板、聊天记录、命令历史 | 不采用 |
| 只教 Agent 设置变量或让用户粘贴旧 Key | 几乎沿用旧代码 | 继续要求额外配置，无法从 Key 列表恢复明文 | 不满足本轮目标 |

“短时”指票据有效十分钟；在确认前允许重试兑换同一把 Key，确认后票据失效。
不得将其描述成“任意重复请求都被拒绝”的严格单次 HTTP 请求。

### 2.3 本轮边界

必须覆盖四种目标、两种终端、中英双语、首次安装、受控旧版升级、同指令重跑、
中断恢复、失效提示、连接吊销与真实调用验证。公开文档继续免登录。
不引入 OAuth 设备授权、MCP、WebSocket、系统凭据链、第三方托管登录或新计费规则。
不自动扫描用户电脑，不在页面上配置任意第三方 Agent 的全局模型设置。
Generic 目标保证可读文件和显式调用方式；不承诺每种 Agent 会自动发现 Skill。

## 3. 界面与交互设计

### 3.1 导航和布局

侧栏底部固定顺序为“安装”“调用文档”“设置”，其中设置仍按现有登录规则显示。
安装使用 `Download` 图标，标签 `nav.install.label`，说明 `nav.install.hint`；
`href=/console/install`、`exact=true`、`public=true`、`placement=bottom`。
禁止将 `/console/install/anything` 也认定为公开路径。现有可见性与标题解析函数保持单一来源。
桌面侧栏、移动抽屉、顶部标题全部从同一 `NAV_ITEMS` 推导。

主内容最大宽度 1120px，桌面两列为约 2:1，间距 24px；小于 1024px 改为单列。
左栏是配置与指令，右栏是安装状态和帮助，不复制文档目录布局。
顶部标题“安装 Agent Skill”，副标题“配置一次，让 Agent 直接调用你的网关。”
沿用现有 `bg-bg`、`bg-surface`、`border-border`、`text-muted`、`text-brand` token，
不增加新主题、字体依赖或大面积渐变。代码块可横向滚动，不导致整个页面溢出。

### 3.2 左栏内容

1. **Agent**：Codex / Claude Code / Cursor / 通用，默认 Codex。
2. **终端**：PowerShell / POSIX，首屏稳定默认 POSIX，挂载后在 Windows 上切到 PowerShell。
   已有票据生成后切换终端只重新渲染同一票据的命令，不新建票据。
3. **连接地址**：只读当前 `window.location.origin`，展示复制地址动作；未挂载时显示骨架。
   说明“请从 Agent 能访问的网关地址打开此页面”。本轮不支持子路径部署或手工更换 origin。
4. **连接名称**：可选，默认 `Agent Skill · <target>`，去控制字符并 trim 后须为 1–64 个
   JavaScript UTF-16 code units，与现有 `normalizeKeyName` 完全一致，不另设 80 字规则。
5. 主按钮 **“生成并复制给 Agent”**，次按钮 **“复制终端命令”**。
   首次点击任一动作都生成票据，再复制对应内容；后续复制复用内存中有效票据。
6. 指令预览在票据生成前展示无秘密模板，之后仍使用 `<安装票据>` 遮罩。
   复制才放入真实票据，不在 DOM、截图、Toast 或错误详情中展示真实值。
7. 默认关闭的复选框 **“替换本项目已有连接”**，解释仅替换当前目标目录，旧远端 Key
   仍需在历史记录或个人密钥页吊销；该选项只影响 CLI 参数，不新建或改变票据。

票据绑定 target、locale、baseUrl、规范化 name；生成后使用不可变快照构造命令。
issued/claimed 时修改 Agent 或名称，先用确认对话框说明会取消正在进行的安装；
确认且 DELETE 成功后才清票据、停轮询并应用变更。删除失败保留旧快照并内联重试。
全局语言切换只翻译页面，已有命令保持票据的 locale，不触发 DELETE；下次新票据使用新语言。
completed/expired/revoked 时改变表单只配置下一次安装，绝不自动 DELETE 或吊销旧 Key。
切换 shell 和替换选项均不影响票据绑定。生成 POST 不自动重试；结果丢失时查询本人列表，
让用户取消无法恢复秘密的记录后再生成，不能因复制失败不断创建票据。
用户无需选择 API Key，也无需输入 `ARAGON_API_KEY`；本轮不提供“选已有 Key”伪功能，
因为服务器无法恢复其明文。

### 3.3 右栏状态与动作

使用简洁步骤列表“指令已生成 → 正在配置 → 已确认安装”。复制成功只表示剪贴板写入成功。
初始态说明安装范围为当前项目；生成后显示票据剩余时间，领取后显示“正在写入连接”，
服务端 complete 后显示“Agent 已确认连接”，并附 Key 前缀、目标目录、确认时间。
浏览器不得将这项确认描述为持续监测本地 Skill 是否存在。

| 状态 | 文案与动作 |
| --- | --- |
| 会话探测中 | 可阅读页面；生成动作禁用，无账号请求 |
| 游客 | 主按钮“登录并生成安装指令”，调用已有 `openLogin`；保留说明和公开下载 |
| issued | “等待 Agent 执行，有效期 10 分钟”，可复制、取消；轮询当前票据 |
| claimed | “Agent 已领取连接，等待确认”，可重跑原指令、取消；不产生第二把 Key |
| completed 且 Key 有效 | “Agent 已确认连接”，提供“查看调用文档”“安装到另一个项目”“吊销此连接” |
| expired / revoked | 停止轮询和复制；显示原因与“重新生成安装指令” |
| 网络或未知结果 | 显示“暂时无法确认”，保留当前 id；重查状态，不直接宣告失败或另建 Key |
| Key 已被外部吊销 | “此连接已吊销”，指向重新安装；历史确认时间仍保留 |

页面底部“最近的连接”展示本人最近 20 条，按服务端创建时间与 id 倒序；
只展示有效票据和最近 30 天记录，不显示 token、明文 Key、密文或完整用户设备信息。
管理员在该页也只见自己的安装记录。未完成记录的按钮叫“取消安装”，
已完成记录的按钮叫“吊销此连接”，点击使用现有确认对话框，明确会使该项目 Key 失效。
只作用于该记录关联的专属 Key，不触碰用户其他 Key、上游 Provider 凭据或账号会话。
确认后立即清除票据与真实命令并禁用原复制动作；“安装到另一个项目”明确生成新票据，
原已完成连接保持有效。同项目恢复由本地已保存凭据完成，不承诺再次分发已失效票据。
页面说明每个连接使用本人权限并共享本人额度，专属 Key 便于独立吊销，不提供额外额度。
历史只保留 30 天；超过期限仍可到 `/console/my-keys` 按名称/前缀吊销，提供对应入口。

### 3.4 剪贴板、会话和可访问性

`navigator.clipboard.writeText` 失败时不显示成功 Toast；保留票据并显示“复制失败，点击重试”。
只有用户点击“手动复制”才打开只含当前指令的临时只读文本框，聚焦并选中，关闭立即清空；
此显式回退是票据短暂进入 DOM 的唯一例外，不保存到页面存储，截图和验收不得记录它。
账户退出、过期、切换用户、页面卸载都立即清空票据和命令。
禁止存入 localStorage、sessionStorage、URL、分析事件、错误上报或 React 调试日志。

轮询使用 2 秒间隔、串行请求与 `AbortController`；隐藏标签页暂停，恢复可见立即查一次。
倒计时用响应 serverNow 与 expiresAt 的差值减去本地单调经过时间，不直接用浏览器墙钟相减；
它只作提示，到零后停用旧指令复制并重查服务端，不能覆盖已返回的 completed。
最终查询失败显示“暂时无法确认”，保留 id 与“重新检查”；不根据本地时钟写终态或吊销。
服务端 status 为唯一终态依据。请求失败按 2/4/8/10 秒退避，自动轮询最多持续十分钟，
到预算后停止自动请求并允许手动重查，不以计时器延长服务端票据有效期。
卸载、目标切换、账号切换取消在途请求；使用递增 requestId 防止旧结果覆盖新用户状态。
相对时间不要每个组件单独启动计时器，页面只用一个时钟。

按钮有可见 focus ring；选项带 label；进度用 `aria-live=polite`，不每秒朗读倒计时。
错误关联字段，取消对话框可 Escape 关闭并归还焦点。375px 下无页面横向滚动；
终端代码是有标签的 `pre/code`，移动抽屉遵循原有 AuthGuard 关闭和焦点行为。

## 4. 技术架构与时序

### 4.1 模块边界

- `src/shared/skill-install`：DTO、状态推导、命令生成；不导入 `src/lib`、Node 内置模块或环境配置。
- `src/lib/skill-install`：表定义、验证、事务仓储、票据兑换、失效与清理；只在 Node 服务端使用。
- `src/components/console/install`：纯展示与状态 Hook，网络统一经过现有 console transport。
- `public/api-docs/install.mjs`：下载安装、校验、项目目录写入、兑换与确认；可 import 测试。
- `src/shared/api-docs/runtime-source.ts`：供服务端导出的确定性 `.mjs` 源文本，随包安装成
  `scripts/aragon.mjs`；不在浏览器运行，不包含实例信息或凭据。

```mermaid
sequenceDiagram
  participant U as 用户与页面
  participant S as 安装会话接口
  participant A as Agent/安装器
  participant D as SQLite
  participant L as 项目本地文件
  U->>S: POST /api/me/skill-installs（已登录）
  S->>D: 保存票据摘要、本人、会话、目标、到期时间
  S-->>U: id + 短时票据（仅此次）
  U->>A: 粘贴安装指令
  A->>S: 下载公开 manifest / Skill / 参考 / 调用工具
  A->>A: 校验内容、路径、Git 与升级前提
  A->>S: POST /api/skill/install/redeem（票据）
  S->>D: 事务内新建本人专属 Key，暂存加密回放副本
  S-->>A: baseUrl + apiKey（仅 CLI）
  A->>L: 写受限暂存包并可恢复替换本地连接
  A->>S: POST /api/skill/install/complete（该 Key）
  S->>D: 确认并清空密文，票据停止兑换
  S-->>A: confirmed
  A->>S: GET /api/v1/capabilities（该 Key，无生成）
  A-->>U: 脱敏安装结果
  U->>S: GET 当前安装记录
  S-->>U: completed + 前缀 + 确认时间
```

### 4.2 关键契约

安装指令携带 `id.secret` 格式的十分钟票据，不携带长期 API Key。
`id` 使用现有 `newId()` 的 32 位十六进制；secret 为 32 个随机字节的 base64url，
整票据严格匹配 `^[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$`。
数据库只保存 `sha256Hex(完整票据)`，任何列表或状态查询都不能再次获得票据。
浏览器刷新后只能查看记录；未完成安装须取消原记录、重新生成，不尝试恢复秘密。

票据有效期 `created_at + 600_000`，重放和领取不延长。兑换接口每次先校验到期、
原账号 active、原登录会话未吊销且未过期；新 Key 永远属于发起账号。
`createApiKeyForActor` 必须传 `{userId: owner, role: 'member'}`，即使本人是管理员，
也不得省略归属或产生 `owner_user_id IS NULL` 的系统级 Key。
管理员账号自身已有的正常权限由既有访问控制继续判定，不由安装器升级权限。

issued 第一次兑换在 `withTransaction` 内同时创建 Key、保存 key_id、
加密回放副本并转为 claimed。重复兑换 claimed 返回同一把 Key，
不会创建第二把；事务中不执行网络请求、不 `await`。
回放密文只为处理响应丢失或写盘中断，使用现有 AES-GCM `seal/open`。
complete 后立即清为 NULL；过期、取消、关联 Key 被吊销也清空并结束兑换。
现有 `api_keys` 表仍只存 Key 摘要，不能据此向页面新增“查看明文”接口。

### 4.3 发放 origin 与网络边界

浏览器从已有 `use-doc-origin.ts` 得到纯 origin，不附加 `/api`、`/v1`、query 或 fragment。
POST 的 `baseUrl` 通过现有 `normalizeDocOrigin` 同规则验证后保存；
服务端、页面与 CLI 均额外执行相同的安全协议校验，不能只依赖调用方检查。
若存在浏览器 `Origin`，要求其规范化结果等于 baseUrl，并由既有 Cookie 写防线检查
`Sec-Fetch-Site`；缺少 Origin 的会话 Bearer 脚本调用要求 baseUrl 等于 `request.url.origin`。
浏览器反向代理场景以实际 Origin 为准，后端不使用可任意伪造的转发头推导新目的地。
此处只做绑定与比较，服务器绝不向 baseUrl 发请求。

安装器请求发往命令内已验证的 baseUrl，redeem body 再携带相同值；
服务端要求与票据中的值一致。兑换返回 origin 也须完全相同，否则拒绝写盘。
不允许重定向，不把票据或 Key 跟随 30x 发给其他主机。
HTTPS 正常允许；HTTP 只允许 `localhost`、`127.0.0.1`、`[::1]` 的回环开发地址。
远程 HTTP 的新带凭据安装在服务端创建/兑换、页面与 CLI 均拒绝并说明使用 HTTPS；
回环地址以 URL 解析后的精确 hostname 比较，不接受后缀伪装；旧纯文档模式保持兼容。
这是新凭据传输的明确约束，不默认扩大到内网任意明文地址。

## 5. REST 接口设计

### 5.1 共用规则

新增接口均为 Node、`force-dynamic`；JSON envelope 为 `{data: ...}` / `{error:{code,message}}`。
响应统一 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；不设置 CORS 通配许可。
本模块 HTTP wrapper 必须装饰最终 Response，包括 `withAuth` 的提前 401/400、CSRF 拒绝、
正文校验失败与内部 500，不能只在正常 handler 的返回值加 header；不修改全站 wrapper。
JSON body 最大 4096 UTF-8 字节，通过流式上限校验；拒绝重复字段无法从 JSON.parse 检出的
情况无需另建 JSON 解析器，但未知字段、类型、枚举、长度必须严格校验。
所有有 JSON 正文的 POST 均必须声明 `application/json`（允许 charset）；错误类型返回
400 `invalid_request`，超过流式字节上限返回 413 `invalid_request`，不能以表单、query、
Cookie 或路径段传秘密。GET/DELETE 不允许额外 query 或正文。
所有错误不回显原 body、header、票据、Key、密文或上游响应原文。
创建时在生成票据前调用现有 `normalizeKeyName`，规范化后的值和默认值均持久化；
创建、兑换与 CLI 均使用封闭枚举与 origin 规则，不能等到兑换才发现名称无效。

### 5.2 接口清单

| 方法与路径 | 鉴权 | 输入 | 成功输出 |
| --- | --- | --- | --- |
| GET `/api/me/skill-installs` | `withAuth` 本人 | 无 query | 200 `{data: InstallSummary[最多20]}` |
| POST `/api/me/skill-installs` | `withAuth` 本人 | `{target,locale,baseUrl,name?}` | 201 `{data:{installation,ticket}}` |
| GET `/api/me/skill-installs/[id]` | `withAuth` 本人 | 32hex id | 200 `{data:InstallSummary}` |
| DELETE `/api/me/skill-installs/[id]` | `withAuth` 本人 | 无 body | 200 `{data:{ok:true}}` |
| POST `/api/skill/install/redeem` | `X-Aragon-Install-Ticket` | `{target,locale,baseUrl}` | 200 `{data:InstallConnection}` |
| POST `/api/skill/install/complete` | 专属 Key Bearer | `{installationId}` | 200 `{data:{status:'completed',confirmedAt}}` |
| GET `/api/docs/runtime` | 公开 | 无参数 | 200 `text/javascript; charset=utf-8` 的确定性工具源码 |

列表只读本人且管理员不扩权；未知或他人 id 一律相同 404。
POST 只有生成票据的副作用，不提前生成 Key。相同用户最多五条 issued/claimed 未过期记录，
达到上限返回 429 `install_limit_reached`，`Retry-After` 为最近一条有效期剩余秒数，最小 1。
不自动吊销另一个项目的未完成安装来腾位置。历史记录也不得超过本节展示上限。
本人列表在归属过滤后按 created_at/id 倒序 LIMIT 20：包含有效 issued/claimed、
confirmed_at 在 30 天内的 completed、ended_at 在 30 天内的 expired/revoked。
不同记录不能因 JOIN 重复；超出列表上限仍可凭已知 id 查询/取消本人记录。

DELETE 在事务中结束该记录、清空密文，若有关联专属 Key 则软吊销。
对已取消、过期或已吊销记录重复 DELETE 返回成功且不改原吊销时间。
对 completed 的 DELETE 明确代表吊销专属连接。它与用户关闭网页、退出登录是不同动作。

redeem 不使用 `withAuth`，Cookie 不赋予任何权限；只有正确短时票据能兑换。
complete 同样只接收符合 `ar-` 客户 Key 格式的 Bearer，调用
`authorizeClientRequest` 后还须比对记录 `api_key_id` 与账号归属。
调用前严格解析唯一 Bearer 并拒绝任何 `x-api-key`，不允许其覆盖 Bearer；
不能用 Cookie、会话 Bearer 或其他认证方式兜底。
会话 Bearer、Cookie、其他本人的 Key、系统 Key都不能代替这把 Key 完成确认。
确认同一 completed 记录幂等返回原 confirmedAt，不再延长或恢复票据。
客户端 Key 的真实鉴权失败映射为 401 `authentication_error`；底层鉴权返回 5xx 时
保留 500 `installation_failed`，CLI 保留凭据并允许恢复，不能诱导丢弃有效 Key。
不直接透传 LLM 的 Anthropic 错误形状。账号和 Key 均有效后的归属不匹配统一 404。
兑换/确认成功响应须为 application/json、无重定向、有限长的封闭 DTO；
CLI 校验 apiKey 为 `ar-` 加 32hex、所有 id 为 32hex、keyPrefix 等于 key 的前十字符，
target/locale/baseUrl/installationId 等于命令绑定值，expiresAt 为有效 ISO 时间。
CLI 不信任服务端额外提供的路径、命令或可执行内容；确认时间须为有效 ISO 时间且不改旧值。

### 5.3 DTO

```ts
export interface InstallSummary {
  id: string;
  target: 'codex' | 'claude' | 'cursor' | 'generic';
  locale: 'en' | 'zh-CN';
  baseUrl: string;
  name: string;
  status: 'issued' | 'claimed' | 'completed' | 'expired' | 'revoked';
  serverNow: string;
  createdAt: string;
  expiresAt: string;
  claimedAt: string | null;
  confirmedAt: string | null;
  key: { id: string; prefix: string; revokedAt: string | null } | null;
}

export interface InstallConnection {
  installationId: string;
  target: InstallSummary['target'];
  locale: InstallSummary['locale'];
  baseUrl: string;
  apiKey: string;
  keyId: string;
  keyPrefix: string;
  expiresAt: string;
}
```

InstallConnection 只在 CLI 内存与私有本地文件中出现，不能被 console client 的
DTO 导出成可调用的“查询凭据”。公开 DTO 定义可共享，但浏览器 API 模块只暴露会话端点。
serverNow 为响应时生成的 ISO 时间，不是数据库列；客户端用它计算有效期提示，
不能将它持久化为状态或把本地时间当作服务端过期依据。

### 5.4 错误语义

| code | HTTP | 使用位置与恢复动作 |
| --- | --- | --- |
| `invalid_request` | 400 / 413 | 字段、id、JSON、Content-Type 不合法为 400，超过正文上限为 413 |
| `insecure_origin` | 400 | 新凭据安装使用远程 HTTP，改用 HTTPS |
| `origin_mismatch` | 400 | 创建或兑换与票据 origin 不符，重新从正确地址生成 |
| `invalid_install_ticket` | 401 | 缺失、格式错误、摘要不匹配；不泄露 id 是否存在 |
| `authentication_error` | 401 | complete 的客户端 Key 缺失、失效或账号不可用；不确认安装 |
| `installation_expired` | 410 | 正确票据但超时，取消并重新生成 |
| `installation_unavailable` | 410 | 正确票据对应已结束或原会话/账号失效 |
| `installation_mismatch` | 409 | 正确票据的 target/locale 与 CLI 不符，不写盘 |
| `install_limit_reached` | 429 | 本人的活动票据达到五条 |
| `installation_not_found` | 404 | 会话查询/删除未知或他人记录；Key 确认未知或不匹配 |
| `installation_failed` | 500 | 事务、加密或鉴权基础设施失败，先重新检查，不回显底层秘密 |

会话失效、Cookie CSRF 和 JSON Content-Type 的拒绝继续使用 `withAuth` 的既有
401/403/400 envelope，客户端不得假设所有错误均有新增 code。
所有错误 code 先作为常量表收口；页面经 i18n 映射，不把底层英文错误当作产品主文案。
complete 在仓储阶段发现已过期/结束时使用上表 410；鉴权基础设施故障使用 500，
此类故障应先重试/重新检查，不将所有 `installation_failed` 都解释为必须重新生成。

## 6. 数据模型与生命周期

### 6.1 唯一新表

新增 `src/lib/skill-install/schema.ts` 导出纯 DDL 常量，由 `db.ts` 追加到
`SCHEMA_DDL`，模块本身不得 import db，避免初始化循环。全库由 32 张变为 33 张。
现有表不加列，不回填历史 Key，不改媒体或路由表。

```sql
CREATE TABLE IF NOT EXISTS skill_installations (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  target TEXT NOT NULL CHECK (target IN ('codex','claude','cursor','generic')),
  locale TEXT NOT NULL CHECK (locale IN ('en','zh-CN')),
  base_url TEXT NOT NULL,
  name TEXT NOT NULL,
  state TEXT NOT NULL
    CHECK (state IN ('issued','claimed','completed','expired','revoked')),
  api_key_id TEXT REFERENCES api_keys(id),
  credential_enc TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claimed_at INTEGER,
  confirmed_at INTEGER,
  ended_at INTEGER,
  CHECK (expires_at > created_at),
  CHECK (
    (state = 'issued' AND api_key_id IS NULL AND credential_enc IS NULL)
    OR (state = 'claimed' AND api_key_id IS NOT NULL AND credential_enc IS NOT NULL)
    OR (state = 'completed' AND api_key_id IS NOT NULL AND credential_enc IS NULL)
    OR (state IN ('expired','revoked') AND credential_enc IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_skill_installations_owner
  ON skill_installations(owner_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_skill_installations_expiry
  ON skill_installations(state, expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_installations_key
  ON skill_installations(api_key_id) WHERE api_key_id IS NOT NULL;
```

`session_id` 故意不声明级联外键：后台清理原会话行不应删除已完成的连接记录，
也不应绕过未完成 Key 的吊销。issued/claimed 的逻辑校验仍强制读取原会话。
`api_key_id` 唯一保证一票据一专属 Key，不将用户已有 Key 混入生命周期管理。
`credential_enc` 只密封 API Key 字符串，不把秘密藏在 JSON 的未登记加密字段。
表定义、字段与函数名固定按本节实施，不改成内存 Map；服务重启后票据状态必须一致。

### 6.2 状态转换与事务

| 当前状态 | 事件 | 下一状态 | Key 与密文动作 |
| --- | --- | --- | --- |
| issued | 正确兑换 | claimed | 同事务新建个人 Key 并保存短期密文 |
| claimed | 有效期内再次兑换 | claimed | 解密同一 Key，无新建，无续期 |
| claimed | 该 Key 完成确认 | completed | 清空 credential_enc，记录 confirmed_at |
| completed | 同 Key 重复确认 | completed | 原时间不变，无密文返回 |
| issued / claimed | 超时或原会话无效 | expired | 清密文；若有 Key 则软吊销 |
| issued / claimed / completed | 本人 DELETE | revoked | 清密文并软吊销专属 Key；重复操作幂等 |
| expired / revoked | 本人 DELETE | 原状态 | 返回成功，不修改原结束与吊销时间 |
| claimed / completed | Key 已被其他入口吊销 | revoked | 清密文，保留时间和关联 id |

事务内做规范化后的创建、条件更新与结果读取。并发兑换同一票据只产生一行 api_keys；
创建的五条活动上限计数与 INSERT 在同一事务完成；活动计数只包含未过期且原会话有效的
issued/claimed，不依赖后台对账是否已扫描到这些行。兑换/确认在事务内重读状态、
账号、Key 归属/吊销时间和 now，claimed 还须重读原会话；
completed 的幂等确认不再要求原会话有效，不能仅凭事务外鉴权决定状态转换。
complete 与 cancel/expire 竞争时，先获得事务且符合状态的操作决定结果：
complete 先成功后 cancel 仍能吊销；cancel/expire 先成功时，complete 若在鉴权层
发现 Key 已被吊销则返回 401，若鉴权刚通过、随后仓储发现终态则返回 410。
两条路径均不能确认或复活该 Key。
除 issued→claimed 外，不存在任何状态重新回 issued；吊销与过期的 Key 不能被确认复活。
Key 名称来自票据 `name`，不使用用户提供的 owner 或角色。
过期/失效分支若需同时保存吊销结果与返回 410，必须让事务返回判别结果再映射 HTTP，
不能更新后抛出异常使 `withTransaction` 回滚这些变更。真正的创建/加密失败则整体回滚。

### 6.3 清理、认证和账号生命周期

`reconcileInstallations({now,ownerUserId?,installationId?,limit})` 处理到期、会话失效、外部吊销。
会话接口先完成认证/本人归属校验，再只对账本人相关记录；兑换先核验票据摘要，
再仅对账该记录。错误/未知票据不触发全库写事务，公开 runtime 接口完全不对账。
后台 `startSkillInstallMaintenance` 以 30 秒心跳分页对账，每批至多 100 条，
批间归还事件循环；扫描使用游标避免有效的前 100 条长期阻挡后续记录，并删除 ended/completed
超过 30 天的非活动记录；completed 的保留截止以 confirmed_at 计，
其他终态以 ended_at 计。删除元数据绝不自动吊销已完成且仍有效的 Key。
清理仅删除规定的终态；issued/claimed 必须先完成失效与吊销事务才能清理，
不能先删安装行让认证入口把它误认为普通 Key。历史清理后专属 Key 仍由个人 Key 管理入口负责。

关键补丁位于 `findActiveApiKeyRecord`：查到 Key 行后调用仅依赖 db 的
`expireUnconfirmedInstallKey(keyId, now)`。如果存在 claimed 记录且超时或原会话已失效，
在同步事务中吊销 Key、清空密文、标记 expired，然后本次鉴权直接失败。
此检查不 import `api-helpers` 或完整仓储，避免 apikeys→repository→apikeys 循环。
没有安装记录或已 completed 的 Key 走原有逻辑，不能新增角色旁路。
因此即使心跳停止、进程重启或清理尚未来得及执行，过期未确认 Key 也不能继续调用。

新心跳在 `instrumentation.ts` 的正向 Node 分支动态 import，复用项目的 global symbol、
幂等 start/stop、`unref` 与构建阶段禁启模式；不依赖 `MEDIA_JOBS` 或凭据巡检开关。
测试显式 stop。后台错误只记固定标签和错误类型，不打印对象、SQL 参数或密文。

账号禁用/删除继续受现有客户端鉴权拦截；删除流程已先吊销本人 Key，
新增 owner FK 随后清理安装记录。原会话失效只影响未完成票据，
已确认安装的 Key 与现有个人 Key 一样，不因浏览器退出而自动消失。
更改档位继续通过正常 Key owner 解析生效；不在 Skill 内缓存档位授权结果。
安装不新增 Key 权限范围：member 继承本人档位，admin 所有者仍按既有管理员规则判定，
媒体额度按既有 user 维度共享，多建专属 Key 不会增加本人配额。

### 6.4 密钥轮换与可观测性

向 `SEALED_COLUMNS` 加入
`{table:'skill_installations',column:'credential_enc',labelColumn:'name',fingerprint:null}`。
现有脚本已跳过 NULL/空密文；新增测试必须证明 claimed 可轮换且仍能兑换同一 Key，
completed/expired 的 NULL 不参与轮换，也不会出现“缺表”或错误指纹更新。
轮换程序仍要求停机、备份和事务，安装功能不重写其操作规约。

记录可定位的 installation id、状态、固定错误码、耗时即可；
不记录票据摘要、秘密 header、apiKey 或 credential_enc，也不新增包含命令内容的埋点。
页面和 CLI 只显示 `keyPrefix`，不会返回 hash。备份仍属于含短期加密凭据的敏感文件，
清空在线列不宣称可擦除历史备份或 SQLite WAL 中的旧字节。

## 7. 安装器、工具包与本地配置

### 7.1 公开产物与向后兼容

`DOCS_VERSION` 从 `1.0.0` 升到 `1.1.0`。现有三个公开导出端点的查询规则和
manifest `schemaVersion=1` 保持不变，`artifacts` 仍严格只有 skill/reference 两项。
manifest 根节点新增可选字段 `runtime`，形状如下；老安装器忽略这个附加根字段。

```ts
export interface SkillRuntimeArtifact {
  file: 'scripts/aragon.mjs';
  path: '/api/docs/runtime';
  bytes: number;
  sha256: string;
  schemaVersion: 1;
}
```

`renderSkillRuntimeSource()` 返回固定 LF、UTF-8、结尾单换行的源码文本，
`buildDocManifest` 对同一实际文本计算字节数和 SHA-256，GET runtime 原样返回。
源码大小上限 65536 字节，必须有独立版本标记 `ARAGON_RUNTIME_VERSION = 1`。
runtime 接口拒绝任何 query；公开接口和产物不得读取数据库、会话或实例环境。
生产打包由 TypeScript import 带入源码，不能依赖读取开发机 `public/` 文件的路径。

新安装器在有 runtime 描述时固定从 baseUrl 加 `/api/docs/runtime` 下载，
验证 MIME、字节数、摘要、UTF-8、版本与固定路径；不执行 manifest 指定的任意 URL。
带票据安装缺少 runtime 描述时失败，提示服务器版本不支持自动连接；
无票据旧模式仍允许旧清单，保持现有旧服务端和测试夹具可用。
无 runtime 的旧清单只生成原有 schemaVersion 1 的三文件包；有 runtime 才生成 §7.4
的 schemaVersion 2。无票据模式遇到已连接的 v2 目录返回冲突，不删除、降级或改写私有配置。
下载两个文档的大小与格式校验继续保留，校验失败前不能创建 Key 或写入秘密。

旧安装器仍可获取新文档，`SKILL.md` 保留“没有本地工具时使用现有环境变量示例，
或前往安装页升级”的兼容说明；不把只有新工具才可执行的指令当作旧安装的唯一入口。
新页面的主入口永远使用本轮带连接模式，纯文档安装只是公开兼容路径。

### 7.2 CLI 签名与返回码

```text
node install.mjs --base-url <origin> --target <codex|claude|cursor|generic>
  [--lang <en|zh-CN>] [--project-dir <directory>] [--dry-run]
  [--ticket-stdin] [--upgrade] [--replace-credentials] [--help]
```

以上为签名排版，复制命令由现有 shell renderer 输出真实可执行的多行命令。
所有选项必须显式登记，未知、重复或缺值依旧报错。
`--ticket-stdin` 从 stdin 读取最多 256 字节，允许结尾一个 LF 或 CRLF，
除此之外不得 strip 任意内部空白或接受多行。不给票据则沿用纯文档模式。
不引入 `--api-key`，不将 Key 放入 argv、用户 profile 或全局 Agent 配置。
`--replace-credentials` 只能和 `--ticket-stdin` 同用；`--dry-run` 不兑换、不确认、不写盘。
票据 stdin 的读取设 10 秒超时，不能等待无人关闭的管道。兑换/确认请求各设 15 秒总超时，
成功与错误响应均按流最多读取 4096 字节并验证 UTF-8，超限取消流；成功还须验证 MIME、
JSON 与 §5.2 DTO。畸形/丢失兑换响应按结果未知处理，在票据窗口内用原票据恢复同一 Key。
每次 CLI 执行最多自动重试兑换、确认各一次（退避 1 秒，只限网络/408/429/5xx），
每次操作连同重试的总预算最多 31 秒，429 按 Retry-After 等待且不能越过此预算；
已知 expiresAt 时兑换重试不得越界，未知时由服务端严格拒绝过期票据；其他 4xx 不自动重试。

| 返回码 | 含义 |
| --- | --- |
| 0 | 成功、相同安装未改变、或 dry-run 验证成功 |
| 1 | 无法恢复的内部/IO 错误，保留明确脱敏上下文 |
| 2 | 参数、内容校验、目录冲突或不支持的升级 |
| 3 | 票据失效、目标不匹配、会话无效或专属 Key 不可用 |
| 4 | 无法确保秘密文件保护或文件已被 Git 跟踪 |
| 5 | 本地配置已写入，但网络中断导致尚未确认；重跑原指令 |

成功输出单行 JSON，例如 `{status:'installed',connection:'confirmed',target,path,
docsVersion,keyPrefix,installationId}`；不得包含 apiKey、ticket、请求 header 或原始响应。
纯文档模式输出 `connection:'not-configured'`，不能冒充已配置。
错误使用固定 code 和本地化可执行建议，底层异常不能原样包含秘密 URL 或 body。

### 7.3 命令和 Agent 指令的生成

保持旧 `buildSkillInstallCommand` 与 `buildAgentInstallPrompt` 兼容，新增
`buildConnectedInstallCommand({target,shell,locale,origin,ticket,replaceCredentials})`
和 `buildConnectedAgentPrompt`。签名用一个对象，统一验证枚举、票据、origin。
引用已有 shell quoting，先在临时目录下载可审阅安装器，再通过 Node 运行。
下载不带秘密，HTTP 状态必须为 200、超时 30 秒、禁止重定向。

票据通过 stdin 交给 Node：POSIX 使用内建 `printf '%s' <quoted-ticket> | node ...`，
PowerShell 使用字符串管道到 `& node ...`。保存 Node 的真实退出码，外层清理不能覆盖它。
生成命令默认含 `--upgrade`；只有界面显式勾选“替换本项目已有连接”才含
`--replace-credentials`。下载临时文件只含安装器，绝不写票据或长期 Key。
Shell 执行历史/聊天中仍含短时票据，页面说明“此指令关联你的账号，持有者可在有效期内
取得连接；请只发给你信任的 Agent，10 分钟有效”。票据持有者无需再次登录，
服务端核验的是发起会话仍有效，而非 Agent 的网页会话。
这不是零秘密传播，安全边界是票据短时、可取消且完成后不能再兑换。

给 Agent 的自然语言指令固定包含：在当前项目执行、先阅读安装器、选定 target、
运行真实命令、不要输出秘密、成功后读取 Skill 并运行 doctor、报告脱敏结果。
不包含“请再让用户设置 APIKEY”，也不授权调用付费生成来测试安装。
若 Agent 无法执行终端，指令应明确报告执行能力限制，不能只下载文件就称连接成功。

### 7.4 项目内文件形状

四目标的根路径保持原样，不改自动发现约定；它们均为当前项目局部目录。

```text
<target>/skills/aragon-router-api/
  SKILL.md
  references/api-reference.md
  scripts/aragon.mjs
  connection.json
  .gitignore
  .local/
    credentials.json
```

`<target>` 为 `.agents` / `.claude` / `.cursor` / `.aragon`。
公开 `.gitignore` 的固定内容为 `/.local/` 加末尾换行。
`connection.json` 为 schemaVersion 2，含 baseUrl、locale、docsVersion、target、
credentialsFile=`.local/credentials.json` 及 artifactSha256；不含秘密或用户会话。
artifactSha256 的封闭键集固定为 skill、reference、runtime、gitignore，分别对应两个
Markdown、scripts/aragon.mjs 与 .gitignore 的实际字节摘要，**不包含 connection.json 自身**。
无票据新安装将 credentialsFile 设为 null，不创建私有文件；旧 schemaVersion 1
仍只含原有字段及 skill/reference 两个摘要，不要求它包含后来新增的 target/runtime 字段。
`.local/credentials.json` 的 schemaVersion 1 形状如下；示例不是实际凭据。

```json
{
  "schemaVersion": 1,
  "installationId": "<32hex>",
  "baseUrl": "https://router.example",
  "apiKey": "<专属客户端Key>",
  "keyId": "<Key记录id>",
  "keyPrefix": "<前缀>",
  "target": "codex",
  "confirmedAt": null
}
```

baseUrl 与 Key 在同一私有 JSON 中原子写入，调用时二者必须作为一对使用。
公共 connection 的 baseUrl/target 必须与私有配置一致，不允许把旧 Key 静默发往新地址。
秘密文件上限 4096 字节，只按封闭字段集解析；不保存 token、Cookie 或加密主密钥。
confirmedAt 初始为 null，complete 返回并校验成功后，按同样权限保护用同目录受限临时文件
原子替换为服务端确认时间；该标记不授权请求，调用始终由服务端实际 Key 鉴权决定。

### 7.5 凭据文件保护与 Git

在兑换前完成 Node 版本、目录边界、写权限、Git 跟踪和 Windows 工具可用性检查。
恢复区固定为 `<agent-root>/.aragon-router-api-install/`，位于 `skills/` 之外；
其根目录同样使用 0700 或受限 Windows ACL，不能把 staging/backup 暴露为可发现的 Skill。
所有父目录、目标、stage、backup、`.local` 与最终文件均延续 lstat/realpath 检查，
拒绝符号链接、junction、非普通文件和越界；打开后核对 inode/dev，秘密文件拒绝多硬链接。
这些检查防止意外路径重定向，不宣称能对抗同一 OS 用户在检查之间恶意抢占文件。

POSIX `.local` 为 0700、秘密文件为 0600，先建受限目录再写内容。
Windows 不能用 chmod(0600) 声称实现用户隔离：Node 的 Windows 权限模型不区分
owner/group/other，见 [Node 文件系统文档](https://nodejs.org/api/fs.html#fschmodpath-mode-callback)。
Windows 在新建、尚未写秘密的 `.local` 和恢复区上使用系统 ACL：
`whoami.exe /user /fo csv /nh` 提取唯一合法 SID，
再以 `execFile`、参数数组、`windowsHide:true`、10 秒超时调用
`icacls.exe <privateDir> /inheritance:r /grant:r *<SID>:(OI)(CI)F`。
不使用 shell 拼接，不对父项目或用户目录批量改权限；ACL 步骤失败返回 4，不能降级写明文。
该目录全新创建、无额外显式 ACE，子文件继承限定 ACL；旧私有目录升级时改为新建受限
stage 私有目录后复制，不能假设原目录安全。参数语义依据
[Microsoft icacls 文档](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/icacls)。
命令成功后检查实际 DACL/SID 与子文件继承，不能只验证进程存在或退出码；
如文件系统不支持所需保护，兑换前停止。验收须使用 Windows 原生 ACL 和 POSIX 实机结果。

Git 仓库内使用不经 shell 的 `git -C <project> ls-files -- <credential-relative-path>`
检查目标秘密路径及恢复区是否已经受跟踪；若有结果，兑换前失败，不自动执行 git rm。
识别 `.git` 目录和 worktree 的 `.git` 文件，支持项目位于仓库子目录。
仓库内 Git 不可调用时不能验证跟踪状态，返回 4；非 Git 项目无需 Git。
已跟踪文件不会因新增 ignore 规则自动停止跟踪，见
[Git ignore 文档](https://git-scm.com/docs/gitignore)。
写完公开 ignore、写秘密前，再用 `git check-ignore --no-index` 分别验证最终秘密路径、
stage/backup 秘密路径有效忽略，不能靠一次调用“至少一个匹配”的退出码判定全部安全。
恢复区先创建固定 .gitignore（`/*` 与 `!/.gitignore` 各一行）再写任何内容，整区不提交；
无仓库时检查本地 ignore 内容即可。Git 致命错误与不忽略均返回 4，不能当作无跟踪。
`--no-index` 的含义见 [Git check-ignore 文档](https://git-scm.com/docs/git-check-ignore)。
实际集成测试执行 `git add .`，断言凭据未进入 index，而不是只断言 ignore 字符串存在。

### 7.6 首装、升级、可恢复替换与重跑

安装器顺序固定为：解析与只读预检 → dry-run 分支 → 建立受限恢复区/Git ignore →
获取锁 → 重查本地并恢复 journal → 判断同安装重跑 → 必要时下载校验 → 建立受限 stage →
兑换 → 写入并校验 stage → 替换 → complete → 保存 confirmedAt → doctor → 脱敏输出。
首装/升级必须在兑换前完成所有产物下载、目录冲突、ACL 与 Git 校验。
dry-run 只读现状并下载校验需要安装的包，在创建恢复区/获取锁前结束；
若有未恢复 journal，则返回冲突且提示先正常重跑，不能以 dry-run 修改恢复现场。

锁位于恢复区 `install.lock`，exclusive open，保存 pid 与安装 id，不含秘密。
活进程或无权探测的 pid 均视为持锁；只有明确不存在才允许回收，删除前重核 inode/dev。
同一目标最多一个实际写入，其他 Agent 根目录互不影响。完整重跑也经过锁，
但不重写目标目录文件或已存在的 ignore；进程退出总是释放自己持有的锁。

stage/backup 为恢复区 `stage-<32hex>` / `backup-<32hex>`；内容不放在 skills/ 下。
恢复区与最终目标必须支持同文件系统 rename，不能在跨设备失败后降级为复制覆盖；
预检核对实际设备/卷，且任何 rename 失败都保留旧副本。先写入口外文件，再写 SKILL.md。
journal 固定 `journal.json`，只含 schemaVersion、安装 id、target、受控相对目录名、
新旧公开摘要和阶段，绝不含 Key/票据；每次通过临时文件+rename 原子更新，写入后关闭句柄。
分配 stage 后、兑换前先写 staging 阶段，记录本次可清理文件集合；
因此兑换响应丢失或私有文件只写一半时仍能识别恢复现场，不留下无法归属的秘密目录。

| journal 阶段 | 已执行动作与重启恢复 |
| --- | --- |
| staging | stage 尚未完整；旧 target 不动，只清理/重建本次已登记的部分文件，并用原票据重试兑换 |
| prepared | stage 已完整校验，旧 target 尚未移动；可继续升级；无旧 target 则继续首装 |
| backed-up | target→backup 已成功；若 target 缺失，校验 stage 后继续提升，stage 不完整则恢复 backup |
| promoted | stage→target 已成功，新配置未获持久确认；保留 backup，优先以新 Key 重试 complete |
| confirmed | 服务端确认且本地 confirmedAt 已保存；新 target 校验成功后清理本次 backup/journal |

每次目录 rename 前写持久意图、成功后更新阶段；若在 rename 和阶段更新之间中断，
必须用 target/stage/backup 的实际存在性、installationId 和摘要共同判断，不能只相信阶段字符串。
target→backup 与 stage→target 是两个有顺序的操作，中间可短暂缺少 target；
这是可恢复替换，不声称跨两次 rename 的零间隙原子事务或跨机器断电的持久性保证。
promote 失败立即恢复经验证的 backup；遇到未知目录、符号链接、摘要差异或多个不一致候选
则报冲突保留现场，不猜测删除。参考 [Node rename 文档](https://nodejs.org/docs/latest-v22.x/api/fs.html#fspromisesrenameoldpath-newpath)。
清理前解析绝对路径并验证位于项目内固定恢复区/target，只删 journal 记录的本次创建物。
确认结果未知（退出码 5）时保留新 target、backup 与 journal，释放锁后供原指令继续；
确定的确认拒绝且存在 backup 时恢复旧 target，并保留脱敏失败原因；无旧配置则保留新文件
标记未确认，不称成功。只有确认已持久保存或明确恢复完成后才清理可丢弃副本。
新票据遇到旧 journal 时先收敛旧操作：已有完整新配置则用其 Key 确认/判断失效，
不能拿新票据兑换旧 installationId；若结果仍未知则返回 5 并保留原材料，不开始第二次替换。
旧 staging 只含部分文件且没有可用 Key 时，显式 --replace-credentials 才允许放弃并清理
已登记的本次文件；旧远端未确认 Key 由到期闸门回收，不猜测吊销其他 Key。
旧操作已明确结束后才处理新票据。新票据的活动期不会因等待本地恢复而续期。

已有公开文件只有在与 `connection.json.artifactSha256` 中记录的旧摘要完全一致、
且 schema/version 是已支持版本时才允许 `--upgrade` 替换；
还须拒绝未知额外文件，避免误吞用户自定义脚本。v1 已知集合为原来三个文件，
v2 集合为本节清单，正常 `.local` 只允许 credentials.json；
确认标记写入期间可有 `.credentials-<installationId>.tmp`，必须登记在当前 journal 中，
重启只验证并清理这一受限临时文件，不把任意额外文件视为可删除的安装遗留物。
现有 SKILL 或 reference 被用户修改时，失败且保持原文件及凭据不变。
没有 `--upgrade` 则维持原有内容不同即冲突语义；不新增无条件 `--force`。

同一票据重跑且本地 installationId 相同：不重新兑换，保留同一 Key，
先按本地 connection 的支持版本及所存摘要验证完整性；通过后不下载最新 manifest，
不因服务器文档已升级而阻断恢复。同 installationId 的恢复优先于 --upgrade，
该标志只允许兼容升级，不强制重装；新票据安装才取当前包并执行必要升级。
confirmedAt 为 null 时重试 complete 并持久保存确认；非 null 时只执行 doctor，
不重复调用 complete，因此服务端 30 天后清理元数据也不影响已确认连接。
公开内容、凭据和确认状态均一致时不改目标文件 mtime，输出 unchanged。
若本地内容完整但服务端仍 claimed，complete 成功后才报 confirmed。
新的票据遇到现有不同 installationId 默认在兑换前退出；
显式 `--replace-credentials` 才允许可恢复替换，旧远端 Key 不自动吊销，
提示从安装页对应记录吊销。旧连接在新连接确认失败时仍按上述 journal 契约从 backup 恢复。
旧 v1 无秘密安装可直接受控升级，不需要用户手工补 Key。

兑换响应/写盘丢失：十分钟内用同票据重跑，服务器回放同一 Key。
complete 响应丢失：本地保留配置，使用该 Key 幂等确认；不再次兑换已完成票据。
网络/5xx/畸形确认响应导致结果未知：返回 5 并保留完整恢复材料供重跑；
过期后 Key 被认证闸门即时拒绝，
由页面取消/重新生成，再用显式替换完成恢复。
确认成功后 doctor 仅网络失败时输出 confirmed + discovery_warning，不回退或吊销 Key；
发现 401 则 connection invalid 返回 3，不能以已写文件当作可用连接；
doctor 的其他 HTTP/协议错误属于 discovery_warning，不把 5xx 当作凭据失效。

### 7.7 自动读取连接的调用工具

```text
node <skill>/scripts/aragon.mjs doctor
node <skill>/scripts/aragon.mjs request --method <GET|POST|DELETE>
  --path </api/v1/...> [--json-file <file> | --json-stdin] [--output <file>]
  [--range <bytes-range>] [--if-none-match <etag>]
```

工具相对自身路径定位 connection 和私有文件，不能依赖 Agent 的当前工作目录。
有本地私有配置时总是使用该 baseUrl/apiKey 对，忽略外部 ARAGON 变量，防止环境串号。
只有旧 schemaVersion 1 或明确 credentialsFile=null 的纯文档安装才允许兼容回退：
从 `ARAGON_API_KEY` 和 `ARAGON_BASE_URL ?? connection.baseUrl` 取一对。
schemaVersion 2 声明私有文件时，文件缺失、无权限、JSON 损坏、未知字段、路径/链接异常、
baseUrl/target 不匹配均立即失败，绝不以环境变量掩盖；有效 JSON 也须校验 Key/id/前缀/确认时间。
不能接受 connection.json 指定的任意文件路径，credentialsFile 只允许固定值或 null。
有私有文件却声明 null 同样视为冲突。runtime 用 lstat、句柄 stat 和边界检查读取配置，
禁止链接/多硬链接秘密；不需要每次调用外部 ACL 命令。兼容模式缺 Key 时才提示前往安装页。
不提供打印、导出或 reveal 凭据命令。每次调用重新读取文件，明确吊销后不能使用缓存续命。

`doctor` 调用 `GET /api/v1/capabilities`，只校验凭据与返回目录，
可用能力为零时仍区分“连接正常”和“当前未启用能力”。它不生成图片/视频/语音，不扣配额。
输出 origin、keyPrefix、能力标识与可用性，不输出原始请求或密钥。
模型名/音色/额度由 Skill 在实际任务前通过正常发现接口获取，不硬编码成永久可用。

`request` 的方法与路径白名单从现有十五项 `getDocOperations()` 注入生成源码，
动态 id 按目录声明匹配；只接受站内 `/api/v1/` 路径。
拒绝协议、`//`、反斜线、dot segment、query 中的凭据字段、编码后越界和 `/api/admin`。
不能对任意用户 URL 自动附加 Key。Authorization 固定由工具设置，
Anthropic messages 自动带 `anthropic-version: 2023-06-01`；JSON body 不允许额外 header 注入。
方法与规范路径必须成对匹配，动态 job/asset id 固定 32hex；本轮操作没有 query 参数，
因此 request 路径拒绝全部 query/fragment，不把“同属 /api/v1”当作通过白名单。
未知、重复、缺值参数全部拒绝，--json-file 与 --json-stdin 互斥；GET/DELETE 不接收 JSON body。
只为 GET asset 开放 --range / --if-none-match，严格校验并拒绝 CR/LF；不提供通用 --header。
有 JSON 时设置 Content-Type，LLM 的 stream=true 时设置相应 Accept；其余沿用操作响应类型。
所有请求禁止重定向；连接/请求超时 120 秒，用户中断直接 abort。
不自动重试 POST 或生成请求，避免重复计费；重试策略遵循原文档的状态码与幂等约束。

JSON 输入上限与现有网关文档一致；CLI 对文件和 stdin 均按流限制不超过 32 MiB，
解析前截断即拒绝，不能先 readFile/收齐 stdin 再检查大小。stdin 同样受 120 秒期限和取消约束。
JSON 回复输出 UTF-8；SSE 和二进制直接按流写 stdout 或 `--output`，不整体缓冲；
输出文件在发起网络请求前 exclusive create，提前发现冲突，避免生成已扣费才因本地路径失败。
正常结束才保留文件；网络中断/非成功状态/协议错误只删除本次创建的未完成文件，不能删旧文件。
HTTP 204 和 asset 的 304 无正文均成功，206 按字节流成功；其他状态按操作定义判定。
SSE 保留原始字节输出，同时以最多 64 KiB 的事件缓冲识别 LF/CRLF/CR 与跨 chunk 分隔，
忽略注释心跳，识别 OpenAI 的 data.error 和 Anthropic 的 event:error/type:error；
流内错误、无合法终止事件的中断、解析/大小错误均返回非零，不能因 HTTP 200 报成功。
识别 [DONE] 或 message_stop 作为对应协议正常终止；不重新执行已发送的生成请求。
失败 stderr 只输出固定诊断与最多 4 KiB 脱敏消息，不盲打上游原文；已流向 stdout 的部分内容
无法撤回，退出码是失败依据。对已知 apiKey 的精确值及认证 header 作脱敏。
禁止在日志/错误中打印 Authorization、票据或整个私有 JSON。

Skill 正文优先展示 doctor 与工具调用流程，覆盖 LLM、六类能力、任务轮询和资产下载；
继续链接既有 Markdown 参考，不重写十五个操作的接口语义。
没有自动发现能力的 Agent 由复制指令明确指出 `SKILL.md` 的实际目标路径。

## 8. 文件与模块变更计划

下表是下游实施的完整清单，新增/修改均为本轮计划；本节点只创建本目录内的设计产物。
既有文件已按仓库实际路径核对。需要拆分实现时只能按职责新增并同步本表，不能隐式漏报。

| 编号 | 操作 | 文件 | 目的 |
| --- | --- | --- | --- |
| 01 | 新增 | `src/shared/skill-install/types.ts` | 安装 DTO 与枚举，不含运行时依赖 |
| 02 | 新增 | `src/shared/skill-install/state.ts` | UI 状态、有效期与请求版本纯函数 |
| 03 | 新增 | `src/shared/skill-install/commands.ts` | 带票据命令与 Agent 指令的纯生成 |
| 04 | 新增 | `src/lib/skill-install/schema.ts` | 幂等表和索引 DDL |
| 05 | 新增 | `src/lib/skill-install/validation.ts` | origin、票据、body 和枚举校验 |
| 06 | 新增 | `src/lib/skill-install/repository.ts` | 本人记录、事务兑换、确认、取消 |
| 07 | 新增 | `src/lib/skill-install/key-lifecycle.ts` | 只依赖 db 的未确认 Key 到期拒绝与吊销 |
| 08 | 新增 | `src/lib/skill-install/maintenance.ts` | 状态对账、终态记录清理、可停止心跳 |
| 09 | 新增 | `src/lib/skill-install/http.ts` | 脱敏 envelope、4096 字节 body 与两类 CLI 鉴权 |
| 10 | 修改 | `src/lib/db.ts` | 追加安装表 DDL，保留原迁移流程 |
| 11 | 修改 | `src/lib/apikeys.ts` | 鉴权入口拒绝过期未确认 Key，允许可选 now 参数测试 |
| 12 | 修改 | `src/instrumentation.ts` | 在 Node 非构建分支启动独立维护 |
| 13 | 修改 | `scripts/rotate-encryption-key.mjs` | 注册短期 credential_enc |
| 14 | 新增 | `src/app/api/me/skill-installs/route.ts` | 本人列表与创建票据 |
| 15 | 新增 | `src/app/api/me/skill-installs/[id]/route.ts` | 本人状态与取消/吊销 |
| 16 | 新增 | `src/app/api/skill/install/redeem/route.ts` | 仅票据兑换和幂等回放 |
| 17 | 新增 | `src/app/api/skill/install/complete/route.ts` | 仅专属客户端 Key 确认 |
| 18 | 新增 | `src/app/api/docs/runtime/route.ts` | 公开无实例数据工具源码 |
| 19 | 新增 | `src/shared/api-docs/runtime-source.ts` | 确定性工具、配置校验、方法白名单、流式错误与安全资产 header |
| 20 | 修改 | `src/shared/api-docs/types.ts` | manifest 根节点的可选 runtime 描述 |
| 21 | 修改 | `src/lib/api-docs/artifacts.ts` | runtime 的实际字节与摘要 |
| 22 | 修改 | `src/shared/api-docs/catalog.ts` | 文档版本 1.1.0 |
| 23 | 修改 | `src/shared/api-docs/skill.ts` | 新本地调用与旧安装兼容说明 |
| 24 | 修改 | `public/api-docs/install.mjs` | 新 CLI、受限恢复区、阶段 journal、幂等确认与旧连接恢复 |
| 25 | 新增 | `src/app/console/install/page.tsx` | 与文档页一致的 i18n metadata 和公开入口 |
| 26 | 新增 | `src/components/console/install/InstallWorkbench.tsx` | 页面布局、身份分支、目标与连接表单 |
| 27 | 新增 | `src/components/console/install/use-skill-install.ts` | 票据快照、表单/确认终态、轮询与会话清理 |
| 28 | 新增 | `src/components/console/install/InstallCommandCard.tsx` | 遮罩预览、两类复制与手动回退 |
| 29 | 新增 | `src/components/console/install/InstallStatusCard.tsx` | 进度、失效和确认状态 |
| 30 | 新增 | `src/components/console/install/InstallHistory.tsx` | 本人最近记录与精确吊销 |
| 31 | 新增 | `src/components/console/api/skill-install.ts` | 会话接口 transport 封装及严格 DTO 解析 |
| 32 | 修改 | `src/components/console/api/index.ts` | 导出会话安装函数，不导出明文兑换客户端 |
| 33 | 修改 | `src/components/console/nav.ts` | 安装入口、底部顺序与公开权限说明 |
| 34 | 修改 | `src/components/console/docs/AgentSkillCard.tsx` | 转为新页面入口，保留公开下载 |
| 35 | 新增 | `src/i18n/messages/en/install.ts` | 新页面完整英文词典 |
| 36 | 新增 | `src/i18n/messages/zh-CN/install.ts` | 等键中文词典 |
| 37 | 修改 | `src/i18n/messages/en/index.ts` | 合并 install 命名空间 |
| 38 | 修改 | `src/i18n/messages/zh-CN/index.ts` | 合并 install 命名空间并保持类型约束 |
| 39 | 修改 | `src/i18n/messages/en/nav.ts` | 导航标签与提示 |
| 40 | 修改 | `src/i18n/messages/zh-CN/nav.ts` | 导航标签与提示 |
| 41 | 修改 | `src/i18n/messages/en/docs.ts` | 更新旧安装文案、Skill 指南和兼容分支 |
| 42 | 修改 | `src/i18n/messages/zh-CN/docs.ts` | 对等中文文案 |
| 43 | 新增 | `tests/unit/skill-install/repository.test.ts` | 真实 SQLite 状态机、归属、并发和失效 |
| 44 | 新增 | `tests/unit/skill-install/maintenance.test.ts` | 清理、启停和后台关闭时的认证拒绝 |
| 45 | 新增 | `tests/unit/api-docs/connected-installer.test.ts` | 子进程安装、逐阶段故障恢复、版本变化重跑与文件保护 |
| 46 | 新增 | `tests/unit/api-docs/runtime.test.ts` | 真实工具、损坏配置拒绝、SSE 错误、304 与输出失败 |
| 47 | 修改 | `tests/unit/api-docs/installer.test.ts` | 保留旧无票据、无 runtime 清单兼容测试 |
| 48 | 修改 | `tests/unit/api-docs/artifacts.test.ts` | runtime 实际摘要、公开不受会话影响 |
| 49 | 修改 | `tests/unit/provider-credentials/rotate-key.test.ts` | 安装短期密文真实轮换与 NULL 行 |
| 50 | 新增 | `tests/ui/skill-install/workbench.test.tsx` | 游客/登录/加载、状态和两语言静态输出 |
| 51 | 新增 | `tests/ui/skill-install/commands.test.ts` | 两终端、票据 stdin、遮罩与退出码 |
| 52 | 新增 | `tests/ui/skill-install/state.test.ts` | 轮询状态、过期、旧响应与身份切换 |
| 53 | 新增 | `tests/ui/skill-install/api.test.ts` | DTO 解析、错误 code、同源 transport |
| 54 | 修改 | `tests/ui/api-docs/public-access.test.tsx` | 两个公开页、底部顺序、精确路径和旧卡片导流 |
| 55 | 新增 | `tests/integration/skill-install.integration.test.ts` | 真实会话→票据→安装器→自动读取凭据调用 |
| 56 | 修改 | `tests/integration/api-docs.integration.test.ts` | 增量覆盖公开 runtime 和原下载无回归 |
| 57 | 修改 | `README.md` | 替换事后配置指引，补安装/重试/吊销/Windows 行为 |
| 58 | 修改 | `.claude-index/index.md` | 下游更新功能图、33 表与调用链，注意该目录被忽略 |
| 59 | 修改 | `.claude-index/config.md` | 同步真实文件行数和新 DTO 客户端依赖 |
| 60 | 修改 | `tests/ui/airports-nav.test.ts` | 保留机场权限断言，同步两个公开入口 |
| 61 | 修改 | `tests/ui/media/member-access.test.tsx` | 保留工作室权限断言，同步 14 项导航 |
| 62 | 修改 | `tests/ui/tier-nav.test.ts` | 同步公开安装入口，维持互斥权限分组 |
| 63 | 修改 | `tests/ui/users-panel.test.tsx` | 成员和游客导航集合纳入安装页 |
| 64 | 修改 | `tests/ui/member-shell.test.tsx` | 成员可见导航由 7 项增为 8 项 |
| 65 | 修改 | `tests/ui/pages.test.ts` | API barrel 明确登记新增四个会话函数 |
| 66 | 修改 | `tests/users-admin-ui/airports-readme-contract.test.ts` | 路由文件总数增加五个 |
| 67 | 修改 | `tests/users-admin-ui/readme-contract.test.ts` | 精确允许设计规定的两个 shared 纯模块依赖 |
| 68 | 修改 | `src/lib/media/assets/orphans.ts` | 账号删除处置清单登记安装表的 owner FK 级联 |
| 69 | 修改 | `tests/unit/toolchain.test.ts` | 完整路由清单新增五个处理器与两个本人路由 |
| 70 | 修改 | `tests/unit/airport-api/inventory.test.ts` | 路由总数 108、本人路由数 11，机场权限断言保持 |
| 71 | 修改 | `tests/unit/media/api/admin-route-inventory.test.ts` | 安装路由独立列入增量清单，不计入媒体 33 项 |
| 72 | 修改 | `tests/unit/model-tier/schema.test.ts` | 旧库夹具排除新版安装表，不误删其必填 owner 列 |
| 73 | 修改 | `tests/unit/api-guard/route-guards.test.ts` | 识别新安装 wrapper，并验证其实际委托 withAuth |
| 74 | 新增 | `tests/ui/skill-install/polling.test.ts` | 复现旧轮询失败与吊销竞态，验证请求版本隔离 |

新源码不允许在组件/app 的注释或字面量混入中文，界面文案只放双语词典；
沿用 i18n 扫描器，不新增豁免清单，不登记未使用词条。
单源码文件上限 1000 行、函数上限 60 行、参数上限五个，安装器必须在新增复杂度后仍满足。
同时遵守 `CLAUDE.md` 的圈复杂度不超过 10、嵌套不超过四层、单行不超过 100 列；
本方案不授权通过修改规则阈值或测试配置消除超限。
必要内部 helper 应明确职责，不用同一函数包揽网络、ACL、升级和 UI。

## 9. 实施工作包与接口归属

按依赖顺序执行，每个包先补能证明行为的测试，再完成对应实现；
设计评审先修正文档，实施不得凭“已计划”填写测试通过。提交由本任务图最终评审节点负责。

| 包 | 文件编号 | 明确步骤与完成门槛 |
| --- | --- | --- |
| WP-1 数据和票据 | 01、04–17、43–44、49 | 建表/DTO；补本人边界与重放失败测试；实现事务、CLI 鉴权、过期闸门；真实轮换通过 |
| WP-2 工具产物 | 18–23、46、48、56 | 先用无 ARAGON 环境变量的子进程复现缺凭据；实现 runtime、清单根字段、旧 Skill fallback；公开内容稳定 |
| WP-3 安装和恢复 | 24、45、47 | 先测响应丢失与升级冲突；实现锁/保护/stage/兑换/确认；四目标真实目录和命令重跑通过 |
| WP-4 页面和文案 | 02–03、25–42、50–54 | 接入 NAV、transport、双语、身份状态；实现复制与轮询；游客不发账号请求，旧文档不回归 |
| WP-5 全链路验收 | 55、57–58 | 真实 SQLite/HTTP/CLI 集成、全部测试、typecheck/build、浏览器交互与截图；记录限制后交评审 |

WP-1 提供 `issueInstallation`、`listOwnInstallations`、`getOwnInstallation`、
`revokeOwnInstallation`、`redeemInstallation`、`completeInstallation` 六个对象参数入口。
Repository 返回内部结果，由 http 模块映射 code，不直接依赖 React/console DTO 解析器。
WP-2 提供 `renderSkillRuntimeSource`；WP-3 保持 `parseOptions` / `installSkill` 可 import，
CLI main 只有在入口执行时运行。WP-4 不手工 fetch，全部走已存在的 transport。
网络请求有超时、取消、脱敏和必要重试，生成 API 不增加自动重试。
新增会话 transport 调用每次 10 秒超时，组合页面取消信号并在结束时清除计时器；
生成 POST 不自动重试，查询重试只由 Hook 串行退避负责，不叠加两套重试器。

## 10. 测试与验收标准

### 10.1 按层测试

单元层使用真实内存 SQLite 检验迁移、事务与角色边界；允许 fake clock，
不 mock 数据库迁移、会话验证、加密轮换或票据摘要。
安装器和工具使用项目内临时目录、随机回环 HTTP 端口与真实子进程；
专门移除 `ARAGON_BASE_URL` / `ARAGON_API_KEY` 后验证自动配置。
测试产生的所有磁盘文件均放在本仓库 `docs/plans/agent-skill-onboarding/verify/`，
结束后精确清理；不要读取用户当前 data 数据库或向真实模型服务发生成请求。

UI suite 现为 Node + React 静态渲染，静态 HTML 只证明首屏结构，不能证明复制和 Hook 行为。
状态逻辑抽纯函数测试，真实点击、剪贴板、失效、移动抽屉和旧请求取消须另做浏览器验收。
不为此引入 jsdom 或修改 Vitest 根配置来隐藏测试。
针对性回归必须覆盖：名称 64/65 边界；已完成连接切换 target/语言不被 DELETE；
确认后不能复制失效票据；本地快/慢时钟及最后查询失败；create POST 响应丢失后的列表恢复；
鉴权 500 不降为 401；所有错误响应 no-store；非法票据不触发全库对账。
安装器逐一在两次 rename 前后、阶段写入前后、complete 响应丢失与 confirmedAt 写入前后
终止子进程并重跑；校验旧连接可恢复、无第二把 Key、暂存目录不在 skills 下、秘密未被 Git 跟踪。
另测服务端文档版本改变后原票据恢复、30 天 completed 清理后重跑、确认未知时 backup 保留、
公私配置损坏时拒绝环境变量兜底、全部四目标的真实调用和 Windows 原生 ACL。

集成层把真实 Next route handlers 挂到随机回环服务器，创建实际账号/登录会话，
完成 POST 创建票据→执行命令→兑换→写文件→确认→独立 runtime discovery 的完整链路。
LLM 调用用本地 stub 模型响应，证明只靠新文件能带正确 Key、BaseURL 和协议 header；
至少验证一次媒体目录与一次 LLM 请求，不把读取 JSON 文件当作实际调用成功。

### 10.2 可逐项判断的验收矩阵

| 编号 | 可观察结果 |
| --- | --- |
| AC-01 | 桌面与移动侧栏中“安装”紧邻并位于“调用文档”上方，设置顺序和权限保持正确 |
| AC-02 | 两个公开页面在 guest/loading/expired 都可阅读；安装子路径不公开，受保护页面不被绕过 |
| AC-03 | member/admin 都只能列出、查询、删除本人安装记录；他人和未知记录均为相同 404 |
| AC-04 | 首次完整安装后不设置任何 ARAGON 环境变量，四目标均能由工具自动读取连接并调用 |
| AC-05 | 浏览器接口、DOM、日志、下载文档、预览均无长期 Key；票据仅在复制内容或显式手动复制框短暂出现 |
| AC-06 | 未兑换票据不产生 Key；成功兑换恰好一把本人 Key，重试无增量，管理员也不创建系统级 Key |
| AC-07 | 并发兑换、兑换响应丢失后重跑得到同一 Key；claimed 状态和密文在同一事务落盘 |
| AC-08 | complete 后清空密文并拒绝票据再兑换；重试 complete 幂等且 confirmedAt 不变 |
| AC-09 | 心跳关闭后，未确认连接在十分钟边界依然立即鉴权失败；重启也不能延长有效期 |
| AC-10 | 原会话吊销/过期、账号禁用/删除在未完成时终止安装；已确认 Key 退出网页后仍遵循正常生命周期 |
| AC-11 | 取消或吊销只影响该安装 Key；并发取消/确认不会复活 Key；外部吊销实时反映在状态 |
| AC-12 | 第六张活动票据返回带 Retry-After 的 429；结束/过期票据不占活动名额 |
| AC-13 | POSIX/PowerShell 真正运行成功、stdin 传票据、失败状态可见；切换终端不重新建票据 |
| AC-14 | dry-run/校验错误不创建 Key 或写凭据；可提前识别的错误不发兑换请求，服务端拒绝绑定错误 |
| AC-15 | 旧 v1 未改文件可升级，自定义文件冲突保持原样；已确认完整安装重跑无 Key 增量、无目标 mtime 改动 |
| AC-16 | 不同安装 id 默认不覆盖；显式替换才切换本地连接；途中失败与 journal 重启恢复保住完整旧配置 |
| AC-17 | 符号链接、junction、越界、硬链接秘密、未知附加文件、活锁均被拒绝，不改任何目标外文件 |
| AC-18 | POSIX mode 与 Windows 原生 ACL 都验证通过；保护失败停止；git add . 后 index 不含凭据 |
| AC-19 | runtime 不因 cwd 改变失效、不接受绝对 URL/管理路径、不跟随重定向；环境变量不能串改已装连接 |
| AC-20 | JSON、SSE、二进制、204、非2xx、超时/中断可正确处理；POST 无自动重试，无秘密输出 |
| AC-21 | doctor 不调用生成接口、不扣配额；零可用能力显示连接正常与功能不可用的差别 |
| AC-22 | 短期密文参与真实加密轮换，NULL 终态不误报；schema 重复初始化不丢原数据 |
| AC-23 | 剪贴板失败不显示成功，刷新/退出/确认清掉票据；隐藏页暂停轮询，时钟偏差或旧响应不改写终态 |
| AC-24 | 双语、375px/1440px、键盘/焦点、加载/空态/错误态验收通过；未新增 CJK 与死词条豁免 |
| AC-25 | 旧公开文档、旧无票据安装、旧清单兼容测试通过；全量三套测试、类型检查和生产构建有真实记录 |
| AC-26 | 名称 64/65 按现有 UTF-16 规则接受/拒绝；错误名称不生成票据；远程 HTTP 在服务端同样拒绝 |
| AC-27 | 修改已完成连接的表单/语言不吊销旧 Key；新项目安装产生新票据，不能复用 completed 的命令 |
| AC-28 | complete 的 x-api-key/双凭据被拒绝；认证 500、提前拒绝和 413 均有正确 envelope 与 no-store |
| AC-29 | 非法票据不全库写入；100 条以上对账不会饿死后续行；返回 410 后吊销结果真实提交而非回滚 |
| AC-30 | journal 各崩溃窗口可重跑；确认未知保留旧副本；恢复区在 skills 外且凭据全部有效忽略 |
| AC-31 | 新文档上线不阻断相同安装恢复；completed 清理后凭本地确认标记仍可 doctor，无无效 complete 请求 |
| AC-32 | schema 1/2 摘要字段集符合定义且无自引用；schema 2 私有配置异常时绝不使用环境变量 |
| AC-33 | HTTP 200 SSE 错误/断流返回非零、304 无正文成功；输出冲突在发请求前拒绝，失败只清本次文件 |

### 10.3 下游验证命令

从项目根目录逐条执行，命令之间不拼接 shell 控制符。先跑针对性测试，修正后跑全量门禁。
每条保存 UTF-8 日志、真实退出码；不要只报告 grep 到的 PASS。

```text
npx vitest run tests/unit/skill-install tests/unit/api-docs
npx vitest run tests/unit/provider-credentials/rotate-key.test.ts
npx vitest run --config tests/ui/vitest.config.ts tests/ui/skill-install
npx vitest run --config tests/integration/vitest.config.ts tests/integration/skill-install.integration.test.ts
npm run test
npx vitest run --config tests/ui/vitest.config.ts
npx vitest run --config tests/integration/vitest.config.ts
npm run typecheck
npm run build
```

浏览器验收使用隔离数据库和动态端口，至少记录：游客安装页、登录生成指令、
剪贴板成功/失败、终端实际执行后的确认、票据过期、吊销、中文/英文、375px 移动抽屉。
截图前确保命令使用遮罩、私有 JSON 不可见。运行资料保存到本功能 verify，
不要把截图、日志、临时数据库或运行时 .agentmesh 纳入业务提交。
历史全量 integration 的 scripts-runtime 启停收尾失败必须与本功能分开记录，
可以隔离复跑定位，但不得将未通过结果写成全绿或靠跳过用例消除失败。

## 11. 风险与缓解

| 风险 | 影响 | 固定缓解与验收 |
| --- | --- | --- |
| 安装指令进入聊天记录 | 持有者无需登录即可在短窗口内取得 Key | 十分钟、不续期、绑定发起账号、确认失效、可取消；只分享给信任的 Agent |
| 兑换后响应或写盘丢失 | 新 Key 已创建但项目未能使用 | claimed 加密回放、同票据同 Key、鉴权到期闸门、取消吊销 |
| 长期密钥复制到公开文档 | 永久泄露或误提交 | 浏览器无明文、公开产物纯函数、忽略路径、Git 跟踪检查、真实 git add 验证 |
| 升级覆盖自定义文件 | 用户数据丢失、旧连接不可用 | 旧摘要校验、额外文件冲突、stage/backup/journal、显式连接替换 |
| Windows chmod 被误当 ACL | 其他账号可读秘密 | 原生 SID 与 ACL，失败停止，不声称 Node mode 提供 Windows 用户隔离 |
| 反向代理/localhost 地址误用 | Agent 无法访问网关 | 当前实际 Origin、纯 origin 绑定、只读提示；不能承诺远程 Agent 能访问本机回环地址 |
| 30x / 任意 URL 附加凭据 | Key 或票据泄露 | 固定同源端点、runtime 方法路径白名单、所有凭据请求 redirect error |
| 角色与 Key 归属错误 | 系统级权限或跨用户吊销 | 强制本人 actor，个人页面管理员不扩权，真实 SQLite 权限测试 |
| 后台清理停摆 | 未确认 Key 超时仍生效 | 认证路径同步校验，不把心跳当唯一安全边界 |
| 加密轮换遗漏 | claimed 票据无法恢复 | 显式 SEALED_COLUMNS 登记，轮换/NULL 回归与现有扫描护栏 |
| UI 错称本地安装完成 | 复制后误导用户 | 只有 complete 才显示 Agent 已确认，doctor 区分网络告警和认证失败 |
| Agent 未自动发现目录 | 文件存在但不使用 | 保留四目标路径，复制指令明确读 Skill，Generic 不作自动发现承诺 |

## 12. 发布、回退与本节点完成边界

先部署服务端表/接口、runtime 和新安装器，再发布页面新入口；同一次发布中亦按此依赖验收。
DDL 仅追加，无数据破坏。无票据模式与旧清单保持可用，既有文档 URL 和锚点不变。
只回退页面时保留兑换/确认和过期鉴权逻辑，直至所有未完成票据结束。
若需整体回退服务端，先事务性吊销全部 issued/claimed 关联 Key并清空密文，
完成状态不变；保留新增表，不主动删数据。否则旧认证代码可能接受超时未确认 Key。

本设计评审节点完成条件为：版本 v2、顶部逐项评审记录、文末评审结论、
全部 P0/P1 已修入正文、实施路径与接口约定静态核对通过；只修改 spec.md，不改业务源码、
不执行 git commit。任务 CLI 不可用时，按任务文件显式授权仅更新本地 Subtask #1 上报字段。
本节点只做设计静态核对，不运行/预填业务测试、构建或浏览器验收结果。
原 verification.md 仍是前序 v1 证据，其旧 SHA/行数不能作为本次 v2 的验证结果；
blackboard-fallback.json 仍仅用于明确路径，远端未确认。本评审不改写这两份既有产物。
不存在等待用户拍板的实现分叉；下游发现新证据时先更新本文并说明理由，再调整实施。

## 评审结论

**有条件通过。** 发现的 15 项 P1 与 6 项 P2 均已在正文中修复，未发现 P0，
没有悬而未决的 P0/P1 设计项。方案与当前 Node/Next.js/SQLite 技术栈和既有权限、
文档、i18n、加密轮换约定相容；采用一张表、现有 transport 和无依赖安装器，范围可控。

通过条件为下游实施与发布验收，不是等待用户确认：

1. 按 58 项文件计划实现；完成 AC-01–AC-33，重点验证真实自动配置调用、
   并发兑换/取消、认证失效、逐阶段中断恢复、版本变化重跑及 SSE 流内失败。
2. 提供 Windows 原生 ACL、POSIX 权限和两种终端实际执行证据；
   浏览器验证剪贴板、登录切换、确认清票据、语言切换及 375px/1440px 布局。
3. 分别执行单元、UI、集成三套全量、typecheck 与生产构建，保留真实退出码；
   历史 scripts-runtime 失败与本功能结果分别披露，不以旧日志或静态渲染代替实际门禁。
4. 发布/回退遵循 §12，保留未确认 Key 的同步鉴权闸门，不先清元数据再回退安全逻辑。

本次已执行静态核对（Python 内联检查，退出码 0）：十二个设计章节、21 条评审记录、
58 个无重复实施路径（25 个既有路径存在、33 个新增路径尚未创建）、33 条连续验收编号、
JSON 示例、成对代码围栏、UTF-8 与行尾空白均通过。提取正文 DDL，在内存 SQLite 启用
外键后连续初始化两次，验证 issued→claimed→completed、三个索引、七种非法输入/重复 Key
关联被拒绝，以及 owner 级联只删除安装元数据而不删除 Key 行。
`git diff --check` 无输出，跟踪文件差异为空，HEAD 仍为本文基线；源码未修改、未提交。
这些检查验证设计结构与 SQL 约束，不证明尚未实施的状态仓储、原生 ACL 或端到端安装行为。

上述运行条件由代码实施和最终代码评审节点执行；本次仅交付经静态核对的 v2 设计。

## 实施过程发现的方案缺陷

- IM-01：首装时最终目标目录尚不存在，Git 无法读取尚未提升的目标 `.gitignore`。
  若为了检查先写目标，会引入方案未定义的半成品目录和额外恢复窗口。实施改为兑换前
  分别检查最终路径未跟踪、stage/backup 路径有效忽略；完整 stage 自带固定 `.gitignore`，
  rename 同时提升该规则和私有目录，提升后立即单独核验最终路径的有效忽略。
  任一失败保留恢复材料并停止，不通过修改仓库全局 exclude 或自动 git rm 绕过检查。
- IM-02：全量 UI 门禁发现原文件计划遗漏了导航数、公开入口集合、barrel 导出和索引行数的
  既有契约测试。按实际新增一个导航项、五个 route.ts 文件及四个会话客户端函数，同步这些
  确定性断言；客户端只精确允许设计指定的 shared DTO 和 origin 纯模块，不放开服务端依赖。
  追加文件计划 59–67；原 58 项继续逐项执行，不用跳过或扩大扫描豁免掩盖失败。
- IM-03：Git Bash 的 PATH 可能将 whoami.exe 解析到 Git 的 Unix 工具。安装器改为从
  Windows SystemRoot/System32 显式定位 whoami、icacls 和 Windows PowerShell，
  仍使用 execFile 参数数组和原生 DACL 检查，不改用 chmod 或绕过权限失败。
- IM-04：全量单元门禁补充发现路由/守卫清单及账号删除处置清单需要同步；旧库测试夹具
  不能对新安装表一并删除 owner 列。追加文件计划 68–73，只更新实际新增模块的契约。
- IM-05：固定恢复区 ignore 使用 `!/.gitignore`，该公开规则文件会被正常 `git add .` 暂存；
  若把它当秘密拒绝，日常提交后就无法重跑。仅允许恢复区根目录这一个固定公开文件被跟踪，
  内容仍须精确验证；任何其他恢复物或凭据被跟踪继续返回 4。查询使用 literal pathspec
  和 NUL 分隔，避免项目名含括号或非 ASCII 字符时误判。
- IM-06：Next 给无正文 DELETE 也分配空 ReadableStream，不能以 stream 存在判定有正文。
  本模块改为异步确认流无字节后继续；有字节和 query 仍拒绝，不放宽全站会话写防线。
- IM-07：纯文档安装的 journal 也有随机 id，却没有票据可用于原 id 重跑。journal 增加
  非秘密布尔字段 `hasCredentials`：无凭据暂存可由纯文档模式恢复；带连接恢复则必须使用
  原连接指令，纯文档模式不得确认、丢弃或改写其私有配置。追加真实子进程回归。
- IM-08：Windows 实际验收遇到瞬时目录 rename `EPERM`；补充注入两次真实 fs.rename
  拒绝的子进程回归。只对 EPERM/EBUSY 最多尝试三次，间隔 100/200ms；所有其他错误
  原样停止，不降级为复制或绕过 ACL，耗尽后继续保留 journal/备份。

## 最终代码评审修订

最终评审继续使用 v2 契约，未扩大产品范围。代码审查补充修复以下四项：

- CR-01（P2）：已从个人密钥页吊销的 claimed Key 在后台对账前仍占活动名额。
  创建事务直接关联 Key 的真实吊销状态计数，不等待心跳释放名额；补真实 SQLite 回归。
- CR-02（P2）：SSE 完整事件和分隔符同块到达时，事件被清空后才检查 pending 大小，
  可能绕过 64 KiB 限制。改为每个事件解析前按 UTF-8 字节数检查；补单块、跨块、
  多字节与 65536/65537 字节边界的实际工具子进程回归。
- CR-03（P2）：轮询成功响应检查请求版本，失败分支没有同样的检查。
  旧查询在吊销开始后失败会错误显示“暂时无法确认”；失败也必须匹配当前请求版本。
  新增文件计划 74，以生成、轮询、发起吊销、拒绝旧查询的顺序稳定复现。
- CR-04（P3）：安装器公开 docstring 仍描述“仅两份文档、永不覆盖”，已更新为当前
  校验包、显式升级与可恢复连接的实际行为；同步修正索引旧段落“不安装凭证”的描述。

前三项均先确认新增回归失败，再实施最小修复并确认通过；原始红/绿日志留在 verify。
完整门禁、提交清单和平台限制由本目录 `review.md` 记录；不覆盖前序静态验证证据。
