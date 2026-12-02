<p align="center">
  <img src="public/brand-mark.png" width="96" height="96" alt="AragonRouter 应用图标" />
</p>

<h1 align="center">AragonRouter</h1>

<p align="center">
  <strong>AI 协同进化路由平台</strong><br />
  一个入口，连接模型与记忆<br />
  通过同一个自托管网关转发 Anthropic 与 OpenAI 兼容请求。模型支持 Agent 记忆且账号已启用时，后续请求可复用你保存的笔记和偏好。单进程部署（Next.js 15 + Node.js 内置 SQLite），内含会话管理、Key 生命周期管理、上游凭证加密与用量观测。
</p>

<p align="center">
  <sub><b>适合</b>：想给一堆客户端一个统一出口、上游 Key 自己攥着、又要看用量的人 ·
  <b>不适合</b>：需要多租户、多实例共享同一份数据、或跨协议互转（见
  <a href="#13-已知限制">已知限制</a>）</sub>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-15-3ecf8e?style=flat-square" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square" alt="TypeScript strict" />
  <img src="https://img.shields.io/badge/Node.js-22.5%2B-339933?style=flat-square" alt="Node.js 22.5 以上" />
  <img src="https://img.shields.io/badge/SQLite-node%3Asqlite-2f6f9f?style=flat-square" alt="node:sqlite" />
  <img src="https://img.shields.io/badge/Tailwind-3.4-38bdf8?style=flat-square" alt="Tailwind 3.4" />
  <img src="https://img.shields.io/badge/%E9%83%A8%E7%BD%B2-%E5%8D%95%E8%BF%9B%E7%A8%8B%E5%8D%95%E6%96%87%E4%BB%B6-3ecf8e?style=flat-square" alt="部署：单进程单文件" />
</p>

<p align="center">
  <sub>离线纯文本徽标（徽标图裂时以此为准）：<code>Next.js 15</code> · <code>TypeScript strict</code> ·
  <code>Node.js &gt;= 22.5</code> · <code>node:sqlite</code> · <code>Tailwind 3.4</code> ·
  <code>部署：单进程单文件</code></sub>
</p>

<p align="center">
  <a href="#截图"><b>先看截图</b></a> ·
  <a href="#快速开始">三条命令跑起来</a> ·
  <a href="#功能特性">功能特性</a> ·
  <a href="#6-api-与-curl-示例">API 示例</a> ·
  <a href="#7-用户系统">用户系统</a> ·
  <a href="#8-用户档位与模型授权">档位</a> ·
  <a href="#9-模型路由虚拟模型--聚合模型">模型路由</a> ·
  <a href="#10-故障排查">故障排查</a>
</p>

**能力速览**（逐条说明见「功能特性」表）：

- 客户侧（兼容两种 SDK）：`POST /api/v1/messages`（Anthropic）、
  `POST /api/v1/chat/completions`（OpenAI 兼容）、`GET /api/v1/models`
- 管理侧（控制台 + REST）：登录会话、Key 增查吊销、Provider 增删改查/连通性测试、
  日志分页、用量统计
- 模型路由（虚拟模型 / 聚合模型）：给客户端**一个对外模型名**，背后是多个
  「provider + 上游真实模型名」组成的目标池；三种选路策略、失败切换与冷却、可选的系统
  提示词注入、响应里的模型名回写。对外模型名同样受档位矩阵管辖（见
  [9. 模型路由](#9-模型路由虚拟模型--聚合模型)）
- 用户系统：游客可浏览控制台外壳，注册/登录强制图形验证码，管理员在
  `/console/users` 管理账号（角色、状态、重置口令、删除）并开关注册
- `stream: true` 时按 SSE 逐块透传，不整体缓冲

> 第一次接触本项目？直接跳到「快速开始」三条命令；只想知道能做什么，看「功能特性」表格。

---

## 调用文档与 Agent Skill

打开 `/console/docs` 即可查看完整调用文档，游客、成员、管理员都能阅读；
会话正在探测或已失效时正文也不会被登录遮罩挡住。「调用文档」和「设置」位于
侧栏底部，其他页面继续遵守原有权限。文档覆盖双协议 LLM、全部六类媒体能力、
任务、资产、配额及错误处理，支持中英文、四语言示例、本地搜索和一键复制。

公开下载无需登录，不读取实例配置：

| 路径 | 内容 |
| --- | --- |
| `GET /api/docs/reference?lang=zh-CN` | 完整 Markdown 参考 |
| `GET /api/docs/skill?lang=zh-CN` | 标准 `SKILL.md` |
| `GET /api/docs/manifest?lang=zh-CN` | 文档版本、UTF-8 字节数和 SHA-256 |
| `GET /api/docs/runtime` | 确定性自动读取连接的 Node 调用工具 |
| `/api-docs/install.mjs` | 可审阅的无依赖项目级安装器 |

省略 `lang` 时使用 `en`；Markdown 下载可加 `download=1`。
在自己的项目目录执行文档页复制的安装命令，或先下载安装器并审阅后运行：

```text
node install.mjs --base-url https://your-router.example --target codex --lang zh-CN --dry-run
node install.mjs --base-url https://your-router.example --target codex --lang zh-CN
```

Codex、Claude Code、Cursor 分别安装到 `.agents/skills`、`.claude/skills`、
`.cursor/skills` 下的 `aragon-router-api`；`generic` 使用 `.aragon/skills`。
安装器校验大小与摘要，拒绝符号链接和覆盖冲突，重复安装一致内容保持文件不变。
公开包包含两份文档、本地调用工具及不含密钥的 `connection.json`；不修改 Agent 的全局设置。
本地安装不会自动同步到远程托管 Agent，可直接复制指令或交付 Markdown。

自动配置请打开侧栏「安装」（`/console/install`），选择 Agent 和终端，登录后复制指令。
Agent 在当前项目执行时，十分钟票据会兑换一把本人专属 Key，与网关地址一起保存到
Skill 的 `.local/credentials.json`；无需另设环境变量。调用工具
`node <Skill目录>/scripts/aragon.mjs doctor` 自动读取连接，只做发现检查、不执行付费生成。
四种目标为 Codex、Claude Code、Cursor 和通用目录；不会改写 Agent 全局供应商配置。

票据仅可发给可信 Agent；确认完成后不可再次兑换。网络中断时重跑原指令会恢复同一 Key，
不重复创建；已确认安装重跑不会下载新版或重写完整文件。`--upgrade` 只升级摘要未变的
支持版本；已有其他连接需明确勾选「替换本项目已有连接」。替换不自动吊销旧 Key，
请在安装页最近连接或个人密钥页单独吊销。历史保留 30 天，Key 仍可长期在个人密钥页管理。
专属 Key 共享本人权限与配额，不提供额外额度。凭据与恢复区均被 Git 忽略，已跟踪的
秘密路径会拒绝安装；Windows 使用原生账号 ACL，保护失败时停止，不降级为明文共享。

旧版无本地调用工具的纯文档安装仍可配置自己的 `ARAGON_API_KEY`；地址优先读取
`ARAGON_BASE_URL`，其次读取
安装目录的 `connection.json.baseUrl`。调用前通过鉴权的 `/api/v1/models` 或
`/api/v1/capabilities` 发现实际可用模型、音色、限额和配额。安装过程不发起生成。
如需卸载，只移除自己项目里对应的 `aragon-router-api` 文件夹。

## 截图

两张图都取自本仓库自己跑起来的控制台：数据由 `scripts\test-api.ps1` 的本地桩上游产生
（`127.0.0.1` 上的随机端口、暗色主题）。点击图片可查看原始分辨率（3055×1622 / 3061×1625）。

<p align="center">
  <a href="public/screenshot-01.png"><img src="public/screenshot-01.png" width="100%"
    alt="AragonRouter 控制台概览页：请求数 / 错误率 / 平均延迟 / Token 用量卡片、用量折线与最近转发记录" /></a>
</p>

<p align="center">
  <sub><b>概览</b> <code>/console</code> —— 请求数、错误率、平均延迟、Token 用量四张卡片，
  按 <code>24h</code> / <code>7d</code> / <code>30d</code> 切换的用量折线，下方是最近 6 条转发记录
  （时间 / 模型 / 延迟 / Token / Key 前缀）与 <b>View all logs</b> 入口</sub>
</p>

<p align="center">
  <a href="public/screenshot-02.png"><img src="public/screenshot-02.png" width="100%"
    alt="AragonRouter 控制台 Provider 页：上游列表、协议、BaseURL、脱敏 Key、启用开关、健康状态与 Test / Edit / Delete" /></a>
</p>

<p align="center">
  <sub><b>Provider</b> <code>/console/providers</code> —— 每个上游的协议、BaseURL、脱敏后的 Key
  （<code>192d….aqjT</code> 这种形态，明文在入库前已加密）、启用开关、健康状态，以及逐行的
  <b>Test</b> / <b>Edit</b> / <b>Delete</b>；顶部一行说明「同一协议有多个上游时，最早启用的那个承接流量」</sub>
</p>

> 截图维护：控制台 UI 有改动时，用同一套桩上游数据重截概览页与 Provider 页，覆盖
> `public/screenshot-01.png` / `public/screenshot-02.png`，保持暗色主题与相近分辨率即可。

---

## 目录

| 章节 | 内容 |
| --- | --- |
| [截图](#截图) | 控制台概览页与 Provider 页 |
| [快速开始](#快速开始) | 三条命令：启动 → 打开控制台 → 关闭 |
| [功能特性](#功能特性) | 能力清单与实现状态 |
| [1. 架构](#1-架构) | 一次转发在网关里经过哪几层 |
| [2. 目录结构](#2-目录结构) | 每个目录放什么、运行期产物落在哪 |
| [3. 环境要求](#3-环境要求) | Node.js >= 22.5、PowerShell |
| [4. 环境变量](#4-环境变量) | 必填与可选变量、口令强度要求 |
| [5. 一键启停](#5-一键启停) | 启动 / 停止 / 端到端验证 / 单元与集成测试 |
| [6. API 与 curl 示例](#6-api-与-curl-示例) | 管理侧与客户侧可直接粘贴的调用 |
| [7. 用户系统](#7-用户系统) | 角色模型、`/api/auth/**` 与 `/api/admin/users/**`、验证码与注册开关 |
| [8. 用户档位与模型授权](#8-用户档位与模型授权) | 三档语义、模型目录与授权矩阵、转发 403、自助凭证 |
| [9. 模型路由（虚拟模型 / 聚合模型）](#9-模型路由虚拟模型--聚合模型) | 对外模型名与上游模型名、三种策略、故障切换与冷却、提示词注入、模型名回写、协议边界、四张新表与端点 |
| [10. 故障排查](#10-故障排查) | 报错原文 → 原因与处理 |
| [11. 安全说明](#11-安全说明) | 凭证、会话与请求上限 |
| [12. 品牌资源与图标流水线](#12-品牌资源与图标流水线) | `public/brand/` 资产、生成通道与 `design/README.md` |
| [13. 已知限制](#13-已知限制) | 明确不做、自动化覆盖不到的部分 |
| [14. 机场节点池与出网 Egress](#14-机场节点池与出网-egress) | 订阅导入、机场/节点树、健康体检、出网引擎与同步报告 |
| [15. 界面语言与中英双语](#15-界面语言与中英双语i18n) | 中文优先的语序、语言 Cookie、Header 三个动作按钮的几何规格、词典结构、如何加一门语言与已知限制 |
| [16. AI 媒体能力](#16-ai-媒体能力图片--视频--语音--检索) | 六个能力、三级模型与就绪度、三层测试、客户侧 API 速查、28 个错误码、安全模型、17 个环境变量、加一家上游的配方、主备部署 |
| [17. RSI进化](#17-rsi进化反思--基因--记忆) | 反思 / 基因 / 记忆、信封与预算、能力感知、私有数据的边界 |
| [18. 订阅与支付](#18-订阅与支付四档套餐--模拟支付--zpay) | 四档套餐、默认模拟支付（上线前先切真实支付）、ZPay 接入与自检清单、套餐如何限制 API 调用、回填与回滚 |
| [19. 落地页与 RSI进化 命名](#19-落地页与-rsi进化-命名) | 站点根路径的页面、视觉资产流水线与命名迁移 |
| [20. 技能库](#20-技能库) | 平台侧技能（SKILL）：尾部卡片、客户端发现面、上传与网页导入、共享与分享链接、设置与排障 |

---

## 快速开始

前提：Node.js >= 22.5、Windows 自带的 PowerShell 5.1+（见「环境要求」）。下面三条命令在
`cmd.exe` 里直接粘贴即可，脚本参数全部是 `scripts\*.ps1` 实际支持的那几个。

第一条 —— 一键启动（装依赖 → 生成 `.env.local` → 挑空闲端口 → 后台启动 → 等就绪 → 打印
URL / PID / 端口 / 日志路径 / 管理员口令）：

```cmd
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start-dev.ps1
```

第二条 —— 打开控制台。端口从 `.dev-server.port` 读取，脚本从 3000 起递增挑空闲端口，
**一切以脚本实际打印的端口为准**，不要写死 3000：

```cmd
powershell -NoProfile -Command "start ('http://127.0.0.1:' + (Get-Content .dev-server.port -Raw).Trim() + '/console')"
```

（也可以直接把启动横幅里打印的 URL 粘进浏览器；用 `.env.local` 里的 `ADMIN_PASSWORD` 登录。）

第三条 —— 一键关闭（按 PID 结束整棵进程树 → 端口兜底 + 区间扫描 → 清理运行期记录）：

```cmd
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\stop-dev.ps1
```

**首次运行会自动生成 `.env.local` 并打印管理员口令**，具体是：

1. `.env.local` 由脚本用真实随机值生成（`ADMIN_PASSWORD` / `SESSION_SECRET` /
   `ENCRYPTION_KEY` / `DATABASE_PATH`）；已存在的文件只在字段缺失、仍是模板占位值、
   或不满足强度要求时才修补，并写明修补原因；
2. 脚本生成（或重新生成）口令时，控制台横幅会打印本次生效的管理员口令
   （18 字节 base64url = 24 位随机串）——它**只在这一处出现**；沿用 `.env.local` 里
   已有口令时横幅只提示「沿用 .env.local 中已有值」，不再重复打印。`.env.local` 是唯一
   持久副本（`data/`、`.dev-logs/` 都在 `.gitignore` 里，写进 `.dev-logs/child-*.log`
   的口令行已脱敏）。请立即存到密码管理器；
3. `node_modules\next` 不存在时自动执行 `npm install`；Node 版本或 `node:sqlite`
   探活不通过会直接报错并给升级指引，不会带着坏环境启动。

> 口令忘了或对不上：删掉 `.env.local`，重新运行 `scripts\start-dev.ps1`，会重新生成并打印新口令。
> 只想验证链路是否通：`powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-api.ps1`
> （自带离线桩上游，见「一键启停 → 端到端验证」）。

---

## 功能特性

| 能力 | 状态 | 说明与入口 |
| --- | --- | --- |
| 双协议转发 | 已实现 | Anthropic `POST /api/v1/messages` 与 OpenAI 兼容 `POST /api/v1/chat/completions` 各自独立转发，`GET /api/v1/models` 聚合可用模型；按 provider 行上的 `protocol` 选路，**不做协议互转** |
| SSE 流式 | 已实现 | 请求带 `stream: true` 时用 `TransformStream` 逐块透传，不整体缓冲；旁路解析 SSE 只为统计 input/output tokens，连接断开也会补写日志 |
| Key 生命周期 | 已实现 | 创建时明文只返回一次（`ar-` + 32 位十六进制），列表不含明文，软吊销保留行（`revokedAt`），并记录 `lastUsedAt`、`keyPrefix`；库里只存 SHA-256（`src/lib/apikeys.ts`） |
| 凭证 AES-256-GCM 加密 | 已实现 | 上游 Key 加密存 SQLite，接口只回 `maskedKey`（如 `sk-a…a1b2`）；换过 `ENCRYPTION_KEY` 后旧密文无法解密，需在控制台重存（`src/lib/crypto.ts`） |
| 请求日志 | 已实现 | 每次转发落 `request_logs`（状态码、耗时、tokens、模型），`GET /api/admin/logs` 支持 `limit` / 游标 / `status` / `model` 过滤，控制台「日志」页同一份数据 |
| 用量统计 | 已实现 | `GET /api/admin/stats?range=24h\|7d\|30d` 聚合请求数与 tokens，`series` 为等宽时间桶可直接画图；控制台「概览」页内联 SVG 折线 |
| 一键启停脚本 | 已实现 | `scripts\start-dev.ps1`（自动挑端口、依赖缺失自动装、命名互斥量防并发、就绪后复查端口归属）与 `scripts\stop-dev.ps1`（按 PID 结束进程树、只杀**能证明属于本仓库**的进程），幂等可重复执行 |
| 离线端到端测试 | 已实现 | `scripts\test-api.ps1` 自带本地桩上游（`tests/integration/stub-upstream.mjs`），无网络也能跑通「401 → 登录 → 建 Key → 建 Provider → 非流式 → SSE → OpenAI → models → 坏 key → 凭证注入/剥离 → 日志 → 统计 → 停机」并逐条打印 `PASS`/`FAIL` |
| 管理控制台 | 已实现 | 暗色优先 UI（`/console`）：概览、Key、Provider（含「Test」连通性按钮）、模型、Routes（虚拟模型）、日志、用户（仅管理员）、设置，以及成员自己的我的凭据页；账号会话为数据库行 + HttpOnly Cookie，登录失败限流。长相见[截图](#截图) |
| 用户系统 | 已实现 | 游客可浏览控制台外壳；登录/注册走同一个弹窗并强制图形验证码；注册出来的 `member` 可登录但调不动 `/api/admin/**`；管理员在 `/console/users` 搜索/过滤/分页、创建账号、改角色与状态、重置口令、删除账号，最后一个管理员与自我锁定由服务端拒绝并在界面内联显示。详见[用户系统](#7-用户系统) |
| 模型路由（虚拟模型） | 已实现 | 客户端只发一个**对外模型名**（`model_routes.public_model_id`），网关按策略从目标池里挑一个「provider + 上游真实模型名」并发出去；`failover` / `round-robin` / `weighted` 三种策略，每个请求的尝试次数 1–5；可选系统提示词按协议注入；响应里的 `model`（含 Anthropic 的 `message.model` 与 SSE 的 `data:` 行）回写成对外名。管理界面 `/console/routes`（仅管理员）。详见[模型路由](#9-模型路由虚拟模型--聚合模型) |
| 路由健康与试运行 | 已实现 | 每次尝试都写一条健康记录：连续失败按 30 秒 → 2 分钟 → 5 分钟递增冷却（上限 5 分钟，一次成功即清零），冷却中的目标只是被排到队尾、绝不会被移出池子；`POST /api/admin/model-routes/[id]/preview?protocol=…` 是零副作用的试运行（不推进轮转游标、不写计数器、不碰上游） |
| 成员自助数据面 | 已实现 | `member` 登录后 `/console` 看自己的用量、`/console/logs` 看自己的请求、`/console/models` 看**自己档位可用的模型**（含「Route / aggregate」徽标）、`/console/my-keys` 管自己的 Key、`/console/settings` 只读；这些页面读 `/api/me/**`，作用域恒为本人，管理整个实例的页面仍对 `member` 遮罩 |

---

## 1. 架构

```
客户端 (Anthropic / OpenAI SDK)
   │  x-api-key: ar-...  或  Authorization: Bearer ar-...
   ▼
┌──────────────────────────── Next.js (Node.js runtime) ────────────────────────────┐
│  客户侧路由  /api/v1/messages · /api/v1/chat/completions · /api/v1/models         │
│      │                                                                            │
│      ├─ 鉴权      src/lib/apikeys.ts    只比较 sha256，库里不存明文               │
│      ├─ 转发      src/lib/proxy.ts      选 provider → 剥离入站凭证 → 注入上游凭证 │
│      │                                  → 流式/非流式透传 → 写 request_logs       │
│      ├─ 路由      src/lib/model-routes/  对外名 → 目标池：策略/冷却/提示词/回写   │
│      │                                   每次尝试写健康记录，失败就换下一个目标   │
│      └─ 上游路径  src/lib/upstream.ts   /v1/messages · /v1/chat/completions       │
│                                          · /v1/models                             │
│                                                                                   │
│  管理侧路由  /api/admin/**  →  数据库行会话（src/lib/sessions.ts）                │
│    Cookie 值为不透明 <sessionId>.<secret>，库里只存 sha256，可按设备吊销          │
│  数据层      src/lib/db.ts  →  node:sqlite（内联幂等 DDL）                        │
│  凭证加密    src/lib/crypto.ts → AES-256-GCM，控制台只回 maskedKey                │
│  观测        src/lib/logs.ts / stats.ts → 日志分页 + 用量聚合                     │
└───────────────────────────────────────────────────────────────────────────────────┘
   │  上游凭证（x-api-key / Authorization: Bearer，来自 provider 行，AES 加密存储）
   ▼
上游（Anthropic 官方、OpenAI 官方或任何兼容网关）
```

设计要点：

- **双协议独立转发**：每个 provider 自带 `protocol`，网关按协议选路，不做协议转换；
  Anthropic 请求带 `anthropic-version`（缺省 `2023-06-01`），OpenAI 请求用 `Bearer`。
- **对外一个名，背后一个池**：入站 `body.model` 先按**对外模型名**解析到一条路由
  （`model_routes`）；命中就由目标池承接（选路 → 注入提示词 → 失败切换 → 模型名回写），
  未命中就走原来的 provider 直连路径。没有配置任何路由时，转发行为与引入路由之前逐字节一致。
  协议边界不变：目标必须与入站端点同协议，**不做跨协议互转**（见
  [9. 模型路由](#9-模型路由虚拟模型--聚合模型)）。
- **凭证不出网关**：入站的 `authorization` / `x-api-key` / `cookie` 一律剥离后才发往
  上游；上游错误体回传客户端前会做凭证脱敏，避免运维 Key 泄漏给低权限的 `ar-` 持有者。
- **流式不缓冲**：`stream: true` 走 `TransformStream` 逐块透传，仅旁路解析 SSE 以统计
  input/output tokens；连接断开时也会补写日志。
- **凭证池不做的事**：不回显或导出 Key 明文；没有按 Key 的用量配额与计费；Key 不能跨 Provider 共享；流式响应中途不会换 Key；池状态（冷却、轮转游标）是单实例的；检测是两腿（`GET /v1/models` + 一次 `max_tokens: 1` 的真实调用，默认开，见 §6.9），但仍只是一次 1 token 的探针、不是完整对话的深度探测；上游把配额错误放在**已经开始透传**的 200 流里时仍无法换 Key；
- **无 Mock 模式**：没有可用 provider 时，转发返回可读的结构化错误 JSON
  （`{"type":"error","error":{"type":...,"message":...}}`），不会假装成功。

---

## 2. 目录结构

```
.
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── v1/messages/route.ts            Anthropic 协议转发（命中路由时由目标池承接）
│   │   │   ├── v1/chat/completions/route.ts    OpenAI 兼容转发（命中路由时由目标池承接）
│   │   │   ├── v1/models/route.ts              聚合模型列表（上游 ∪ 启用的路由，再按档位过滤）
│   │   │   ├── auth/                           session / captcha / login / register / logout / password
│   │   │   ├── me/                             keys / usage / logs / models / sessions（作用域恒为本人）
│   │   │   └── admin/                          会话 / keys / providers / models / model-routes / logs /
│   │   │                                       stats / users / settings
│   │   ├── login/                              登录页（弹窗表单的直链兜底，服务端校验 next）
│   │   ├── console/                            控制台页面（概览 / Key / Provider / 模型 / Routes / 日志 /
│   │   │                                       用户 / 我的凭据 / 设置）
│   │   ├── page.tsx                            落地页 `/`（服务端渲染，8 个 section，见 §19）
│   │   ├── icon.png · apple-icon.png           图标路由（App Router 文件约定，构建产物见 brand-mark）
│   │   └── layout.tsx · globals.css            全局布局与样式（`GET /` 由 page.tsx 承接，不再重定向到控制台）
│   ├── components/                             控制台组件
│   │   ├── auth/                               登录弹窗、注册表单、AuthProvider、图形验证码
│   │   ├── console/                            面板、api/（唯一 HTTP 客户端）、导航与格式化
│   │   │   ├── api/                            transport + shapes + admin / routes / auth / me + barrel
│   │   │   ├── routes/                         模型路由面板：列表、编辑器、目标池、试运行对话框
│   │   │   ├── me/                             成员自助面板（自己的用量 / 自己的模型 / 账号）
│   │   │   └── users/                          用户管理的表格、列表状态机与三个对话框
│   │   ├── landing/                            落地页组件（header / hero / platform / rsi / proof /
│   │   │                                       quickstart / closing / footer + landing-content.ts）
│   │   ├── ui/                                 自建设计系统（按钮/表格/弹窗/Toast…）
│   │   └── brand/BrandMark.tsx                 品牌标识（消费 public/brand-mark.png）
│   └── lib/                                    db / env / crypto / auth / sessions / users / settings /
│                                               captcha / password / apikeys / providers / upstream /
│                                               proxy / logs / stats / model-catalog
│       └── model-routes/                       validation / repository / crud / state / selection +
│                                               只做重导出的 index.ts（对外仍是 @/lib/model-routes）
├── public/
│   ├── landing/                                落地页图片（八张 alpha 板：hero-evolution / rsi-forge /
│   │                                           rsi-loop 各带 -on-light 双板，closing-band.png +
│   │                                           open-graph.jpg，与 CREDITS.md）
│   ├── brand-mark.png                          512×512 品牌母版（页面内使用）
│   ├── brand/                                  多尺寸位图与矢量品牌资产（由 design/ 流水线生成）
│   │   ├── brand-mark-1024.png · -256.png · -64.png
│   │   ├── brand-mark-on-light.png             亮色主题用的透明底板版本（品牌绿墨）
│   │   └── wordmark.svg · wordmark-on-light.svg · lockup.svg
│   ├── screenshot-01.png                       README 截图：概览页（/console）
│   └── screenshot-02.png                       README 截图：Provider 页（/console/providers）
├── design/                                     品牌美术资产与可复现流水线（生成通道见 design/README.md）
│   ├── README.md                               资产清单、生成通道取舍、流水线原理与阈值
│   ├── ai/                                     AI 生成的候选母版（含随仓库提交的 codex-fork.png）
│   ├── ai-logo.py                              MaaS 通道：生成候选（提示词按 motif 拆分，负面词统一）
│   ├── score-logos.py                          客观打分：覆盖率/完整度/对称/居中/留白/色板
│   ├── contact-sheet.py                        拼对比图（原始 / 双色 / 16px / 32px）
│   ├── build-brand-assets.py                   投影到 C10 双色 → 派生全部尺寸与矢量资产（唯一写盘者）
│   ├── inspect-logo.py                         像素自检（出血 / 主色板 / 包围盒 / 居中）
│   ├── preview-ascii.py                        把 PNG 的强调色掩膜渲成终端 ASCII（16px 可读性）
│   └── preview-svg.py                          把生成的 SVG 路径渲成 ASCII（字形是否读得出来）
├── tests/
│   ├── unit/                                   Vitest 单元测试（根 vitest.config.ts 唯一 include）
│   │   ├── routing/                            路由内核：CRUD / 校验 / 选路 / 冷却 / 四张表与迁移
│   │   ├── relay-routing/                      转发侧：失败切换、策略分布、提示词注入、模型名回写、日志列
│   │   ├── model-routes-api/                   管理端 /api/admin/model-routes 的 CRUD、守卫、试运行、凭证卫生
│   │   ├── member-api/                         成员自助数据面 /api/me/**
│   │   ├── model-tier/ · user-core/ · user-api/  档位授权 / 账号内核 / 账号与认证接口
│   │   └── *.test.ts                           转发、日志统计、安全边界、品牌资产、工具链等横切用例
│   ├── ui/                                     控制台 UI 测试（独立配置，需 --config 显式运行）
│   │   ├── vitest.config.ts                    含 .tsx、esbuild jsx=automatic、node 环境
│   │   ├── support/admin-harness.ts             把 fetch 接到真实路由处理器并维护 cookie jar
│   │   ├── support/console-client-source.ts     读取整个 components/console/api 目录做静态断言
│   │   ├── model-routes-*.test.ts(x)           路由面板：抓取/表单/试运行/外壳/静态渲染
│   │   ├── me-*.test.ts(x) · member-*.test.ts(x) 成员自助面板、模型徽标与外壳访问
│   │   ├── users-panel.test.tsx                 /console/users：入口 / 守卫 / 表格 / 过滤 / 创建校验
│   │   └── *.test.ts · *.test.tsx              查询构建 / 格式化 / SVG 几何 / 渲染与 a11y
│   ├── users-admin-ui/                          用户管理测试（与 tests/ui 同一份配置，同样需 --config）
│   │   ├── users-list-state.test.tsx            keyset 列表状态机（替换 vs 追加失败）
│   │   ├── settings-switch.test.tsx             注册开关的读写与只读态
│   │   ├── users-shell-access.test.tsx          真实 AuthGuard：游客/成员/管理员三态
│   │   ├── users-boundary.test.ts               面板 ↔ 真实 /api/admin/users 处理器
│   │   ├── users-pagination-races.test.ts       并发写入下的游标分页与幂等重试
│   │   └── readme-contract.test.ts              README 用户系统章节的契约断言
│   └── integration/
│       ├── vitest.config.ts                    集成测试专用配置（串行执行、别名 @、node 环境）
│       ├── stub-upstream.mjs                   本地桩上游（离线端到端验证用）
│       ├── stub-upstream.test.ts               桩上游自身的行为测试
│       ├── stub-harness.ts                     桩上游进程的共享测试驱动（同一 stdout 端口契约）
│       ├── gateway-stub.integration.test.ts    真实路由 → 桩上游的跨模块集成测试（C2/C5–C9）
│       ├── scripts-contract.test.ts            脚本产物与契约的静态校验
│       ├── scripts-races.test.ts               并发启动 / 孤儿进程扫描的回归测试（沙箱 + 假 dev server）
│       ├── scripts-readiness.test.ts           就绪预算 / 运行期记录完整性回归（桩 dev server 跑真实 start-dev.ps1）
│       ├── scripts-resilience.test.ts          损坏的运行期记录 + README/路由契约边界测试
│       ├── scripts-runtime.test.ts             启停脚本运行时行为、test-api.ps1 失败语义（每例自带隔离
│       │                                       与清理：独立端口、独立运行期记录目录、必清 .dev-server.*）
│       └── port-listener.ps1                   测试用的端口占用辅助进程（验证端口兜底不误杀外部进程）
├── scripts/
│   ├── lib/dev-common.ps1                      启停脚本公共函数库
│   ├── lib/child-process.ps1                   子进程启动与输出收集（cmd 包裹、退出码、口令行脱敏）
│   ├── lib/api-assert.ps1                      test-api.ps1 的断言助手（Assert-True / Assert-Equal 等）
│   ├── start-dev.ps1                           一键启动
│   ├── stop-dev.ps1                            一键停止
│   ├── test-api.ps1                            端到端验证（自带桩上游）
│   ├── rotate-encryption-key.mjs               离线轮换 ENCRYPTION_KEY（重加密 + 重算指纹 + 备份，见 §6.12）
│   ├── seed-credential-demo.mjs                往独立开发实例灌演示凭证池（只用 stub-* 假 Key，拒绝非回环目标）
│   └── bench-pool.mjs                          凭证池热路径基准（:memory:，输出 p50/p95/p99）
├── data/                                       SQLite 数据库目录（运行时生成，已 gitignore）
├── .env.example                                环境变量模板
└── package.json
```

运行期产物（均已被 `.gitignore` 覆盖）：

| 文件 | 说明 |
| --- | --- |
| `.dev-server.pid` | dev server 的 PID（后台模式与 `-Foreground` 都会写；`stop-dev.ps1` 据此结束进程树） |
| `.dev-server.port` | 实际监听端口，脚本只从这里读端口，不硬编码 3000 |
| `.dev-logs/dev.log` | dev server 标准输出 |
| `.dev-logs/dev.err.log` | dev server 标准错误（Node 实验特性警告等） |
| `.dev-logs/stub-upstream*.log` | 桩上游输出 |
| `data/aragon.db` | SQLite 数据库（含 WAL 边文件） |

并发互斥用的是 Windows 内核命名对象（`System.Threading.Mutex`），不是锁文件，因此不会产生
额外的、需要 `.gitignore` 覆盖的运行期文件；锁随持有它的 PowerShell 进程退出自动释放，
即使进程被 `taskkill /F` 强杀，下一次调用也会立即接管（并提示记录可能已过期）。

---

## 3. 环境要求

- **Node.js >= 22.5**（必需）：数据层使用内置 `node:sqlite`。版本过低时
  `scripts/start-dev.ps1` 会直接报错并给出升级指引。
- **PowerShell 5.1+**（Windows 自带）或 PowerShell 7+：运行启停脚本。
- 首次安装依赖需要网络；端到端验证完全离线（自带桩上游）。

```cmd
node --version
npm install
```

---

## 4. 环境变量

模板见 `.env.example`；**首次运行 `scripts/start-dev.ps1` 会自动生成 `.env.local`**
（真实随机值）并打印管理口令。`.env.local` 永不提交。

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | 是 | 控制台登录口令。脚本要求 **≥ 12 个字符**，不得含 `"` `#` `'` `=` 或首尾空白；首个脚本运行会随机生成 24 位并打印 |
| `SESSION_SECRET` | 否 | **遗留项，当前对会话无作用**：会话是 `user_sessions` 行（Cookie 值 `<sessionId>.<secret>`，库里只存 `sha256(secret)`），不再做 HMAC 签名。只保留给旧 `.env.local` 与脚本兼容，留空不影响登录；若填写仍需 ≥ 32 个字符 |
| `ENCRYPTION_KEY` | 是 | 上游凭证的 AES-256-GCM 密钥，恰好 64 位十六进制（32 字节） |
| `DATABASE_PATH` | 否 | SQLite 路径，默认 `./data/aragon.db`（相对仓库根目录，`data/` 自动创建） |
| `MAX_REQUEST_BODY_BYTES` | 否 | 入站请求体上限，默认 32 MiB，超出返回 413 |
| `MAX_BUFFERED_RESPONSE_BYTES` | 否 | 非流式上游响应缓冲上限，默认 64 MiB，超出改为透传 |
| `AGENT_LAYER` | 否 | `on`（默认）/ `off`：Agent 加持总闸，**每个请求时读取**，改完无需重启；`off` = 完全不加持（§17） |
| `AGENT_JOBS` | 否 | `on`（默认）/ `off`：`off` 时本机不启动 Agent 维护拍（去重、封顶、清理）；**主备部署的备机应设为 `off`**（§17） |
| `BILLING_JOBS` | 否 | `on`（默认）/ `off`：`off` 时本机不启动 60 秒计费维护拍（到期降级、订单过期、ZPay 兜底查询、留存清理）；功能仍正确（过期是惰性的）；**主备部署的备机应设为 `off`**（§18）。支付方式与 ZPay 商户信息在设置页，不在环境变量里 |
| `AGENT_QUEUE_CONCURRENCY` | 否 | 后台评审 / 学习作业并发数，1–8，默认 2（§17） |
| `RELAY_TIMEOUT_MS` | 否 | 单次转发超时，默认 600000（10 分钟） |
| `RELAY_MAX_UPSTREAM_ATTEMPTS` | 否 | 一次客户端请求最多发出的上游调用数（路由目标数与凭证池换 Key 次数共用），默认 `8`，范围 1–32 |
| `RELAY_ATTEMPT_HEADERS_TIMEOUT_MS` | 否 | 非最后一次尝试等待**响应头**的上限，默认 60000；超时即换下一把 Key。最后一次尝试沿用 `RELAY_TIMEOUT_MS` |
| `CREDENTIAL_PATROL` | 否 | `off` 时不启动后台巡检调度器（默认 `on`；巡检本身仍需在 Provider 上逐个开启，“立即巡检”不受影响），见 §6.10 |
| `POOL_ALERTS` | 否 | `off` 时不评估池预警、不发 Webhook（默认 `on`；没配置 Webhook 时本来就零开销），见 §6.13 |
| `ALERT_WEBHOOK_ALLOW_PRIVATE` | 否 | `1`/`true` 时告警 Webhook 额外允许 `http:` 与内网 / 回环接收端；`169.254/16`（含云元数据）与 `fe80::/10` 永远拒绝，见 §6.13 |
| `COOKIE_SECURE` | 否 | 设为 `1`/`true` 时 Cookie 带 `Secure`（反代 HTTPS 场景） |

手动生成密钥：

```cmd
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

> 重置口令：删除 `.env.local` 后重新运行 `scripts\start-dev.ps1`，会重新生成并打印新口令。
>
> 口令校验按**强度与结构**判断，不是只比对一份占位符名单：`.env.local` 里已有的口令如果
> 少于 12 个字符、含 `"` `#` `'` `=`、含首尾空白或控制字符、或者仍是模板占位值，脚本会
> **重新生成并在横幅里写明原因**（`原口令不可用，原因：…`）。写入后还会把文件读回来核对，
> 确保 dotenv 看到的就是脚本生成的值 —— 否则登录会以 `400 password is required` /
> `401 invalid password` 这种看不出根因的方式失败。

### 4.1 测试环境的固定管理员口令

测试机 `inkclaw-test` 的口令是一个**固定的运维值**，配置在每台机器自己的
`deploy/test-env.env` 里（只有 `ADMIN_PASSWORD` 一个变量；该文件含真实口令，被 `.gitignore`
忽略，**不进版本库**；**不要**把它 `cp` 成 `.env.local`，那会丢掉 `ENCRYPTION_KEY`，已加密的
上游凭证将无法解密）。

改口令要用脚本，不要只改 `.env.local`：

```bash
node scripts/set-admin-password.mjs --config deploy/test-env.env --db data/aragon.db --dry-run
node scripts/set-admin-password.mjs --config deploy/test-env.env --db data/aragon.db --apply
```

原因是**两处凭据面**：`users` 表里的 admin 行一旦存在就是唯一判据，`ADMIN_PASSWORD` 只在
首次建号时被读取（§13 也记了这条）。所以「每次部署都是这个口令」必须由脚本写库来实现，
只改环境变量只对新装环境生效。脚本是幂等的（已一致时输出 `already set` 且不写库），
写入时会顺带撤销该账号的既有会话，与 `setUserPassword` 的语义一致。

⚠️ **`#` 必须加引号。** `@next/env` 把裸 `#` 当注释起点：

| 配置文件里的写法 | 加载器读到的值 |
| --- | --- |
| `ADMIN_PASSWORD=sample#pw` | `sample` |
| `ADMIN_PASSWORD="sample#pw"` | `sample#pw` |

不加引号时，加载器只读到 `#` 之前的那半截，新装环境会拿这个残值去建号，被口令策略判太短，
表现为引导失败，而报错完全看不出是引号问题。`deploy/test-env.env` 与上文示例都带双引号。

`.env.example` 里没有这一项，也**不要**把真口令写进任何入库文件：口令的权威位置是 `users`
表的 admin 行，`deploy/test-env.env` 只是那台机器的输入。

> `scripts/start-dev.ps1` 的两条判据（≥ 12 字符、禁止 `#`）会**替换**这个 8 位且含 `#` 的
> 口令，因此由该脚本生成/修补的 `.env.local` 拿不到它；`set-admin-password.mjs` 不受影响
> （它按 §4 的强度规则校验：8 位 + 含字母 + 含数字即可）。

---

## 5. 一键启停

### 启动

```cmd
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start-dev.ps1
```

脚本行为：

1. 硬校验 Node.js >= 22.5，并探活 `node:sqlite`（不满足直接报错并给升级指引）；
2. **获取本仓库的开发脚本互斥量**（`System.Threading.Mutex`，名字由仓库根目录路径的 SHA-256
   派生），把「依赖安装 → `.env.local` 初始化 → 是否已在运行 → 选端口 → 启动 → 写记录 → 就绪确认」
   整段变成临界区，见下面的「并发安全」；
3. 首次运行生成 `.env.local`，修补缺失/不安全的字段，并打印管理口令；
4. 依赖缺失（`node_modules\next` 不存在）时自动 `npm install`；
5. 未指定 `-Port` 时**从 3000 起递增挑空闲端口**（3001、3002…），不硬编码；
6. 后台启动 `npm run dev -- -p <port> -H 127.0.0.1`，写 `.dev-server.pid`、
   `.dev-server.port`，输出重定向到 `.dev-logs/dev.log`；
7. 轮询 `GET /api/admin/session` 直到拿到 HTTP 响应（默认最长 120 秒），再**复查端口归属**
   （记录端口上的监听者必须位于刚启动的进程树内，或能给出属于本仓库的证据），
   然后打印 URL / PID / 端口 / 日志路径；已在运行时直接复用，不重复启动。

参数：

| 参数 | 说明 |
| --- | --- |
| `-Port <n>` | 指定端口；被占用则报错退出（省略即自动挑选） |
| `-SkipInstall` | 依赖缺失时不自动 `npm install`，直接报错（CI / 离线） |
| `-Foreground` | 前台运行，Ctrl+C 停止。**仍然写** `.dev-server.pid` / `.dev-server.port`，dev 输出照旧落 `.dev-logs/dev.log`（并实时回显到控制台），因此另一个窗口也能用 `stop-dev.ps1` 按 PID 停掉它。就绪后**立即释放互斥量**，不阻塞另一个窗口的停止操作 |
| `-TimeoutSeconds <n>` | 就绪等待上限，默认 120 |
| `-LockTimeoutSeconds <n>` | 等待启动互斥量的上限，默认 300；超时**报错退出（退出码 1）**，绝不启动第二个实例 |

启动后打开 <http://127.0.0.1:3001/console>（端口以实际打印为准），用 `.env.local` 中的
`ADMIN_PASSWORD` 登录。

#### 并发安全（同一仓库只允许一台 dev server）

旧版本只用 `.dev-server.pid` / `.dev-server.port` 判断「是否已在运行」，而这两个文件要等服务
就绪后才写，也没有任何互斥。于是**两次并发调用**（或 120 秒就绪窗口里重复点击）会各自拉起一个
`next dev`：后完成的那次覆盖记录，先前那个变成无人管理的孤儿进程 —— 它仍在监听端口、仍占用
`.next` 目录，而 `stop-dev.ps1` 只按记录去杀，于是打印「开发服务器已停止」并退出 0，运维无法从
退出码或输出里发现还有服务在跑。

现在的行为：

- `start-dev.ps1` 与 `stop-dev.ps1` **共用一把命名互斥量**（`Global\` 前缀，创建失败退回
  `Local\`），同一仓库路径的任意数量终端窗口串行执行；
- 后到的启动调用会在锁上等待，拿到锁后读到先到者写下的记录，直接复用并打印
  「开发服务器已在运行」（以及等待耗时）；等锁超时则明确报错退出，**不会**启动第二个实例；
- 写记录前后各复查一次端口归属：只有确认记录端口上的监听者确实是刚启动的进程树，才认为启动
  成功，否则结束本次进程、删除记录并以退出码 1 结束（避免把记录写在别人的服务上）；
- 启动脚本还会扫描 3000–3049 区间，若发现**未记录**但属于本仓库的监听进程（典型是上次崩溃
  留下的孤儿），会明确打印端口 / PID 与归属证据，并提示 `stop-dev.ps1` 会一并清理。

> **环境变量以 `.env.local` 为唯一来源**：脚本启动 dev server 之前会清掉从父进程继承的
> `NODE_ENV` 以及 `ADMIN_PASSWORD` / `SESSION_SECRET` / `ENCRYPTION_KEY` / `DATABASE_PATH`，
> 并打印「已忽略从父进程继承的变量」。原因是从测试运行器或 CI 继承的 `NODE_ENV=test` 会让
> Next.js **跳过 `.env.local`**，管理口令因此变成未定义，所有登录都返回 401。
> 复用已运行的实例之前，脚本还会用当前口令做一次登录自检，口令对不上会直接提示重启。

### 停止

```cmd
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\stop-dev.ps1
```

- 先获取同一把启动互斥量（最多等 120 秒），避免与正在进行的启动互相穿插；
- 读 `.dev-server.pid`，执行 `taskkill /PID <pid> /T /F` 结束整棵进程树
  （`npm.cmd` → `node` → `next dev`），并轮询确认进程消失；
- 读 `.dev-server.port` 兜底：端口仍被监听时找出占用进程，**先确认它属于本仓库**再结束，
  并等待端口释放。判定依据（任一命中即视为本仓库的进程，命中证据会打印出来）：
  1. 该进程自身的命令行包含本仓库根目录（`node <仓库>/node_modules/next/...` 就是这样）；
  2. 它的任一祖先进程命令行包含本仓库根目录，或它就是已知 dev PID 的后代；
  3. 它就是 `.dev-server.port` 上服务的进程（`npm.cmd` 的命令行只有 nodejs 安装目录，
     看不到仓库路径，但它正是端口服务的祖先）。
- **未记录监听者兜底扫描**：按端口区间（默认 3000 起 50 个，`-ScanStartPort` / `-ScanSpan` 可调）
  反查监听者，凡是**能证明属于本仓库**的 dev 进程一并结束（孤儿 dev server 就是这么被清掉的）。
  不属于本仓库的监听者只报告、绝不动手，也不计入失败（另一个项目的 `next start` 同样是 `node.exe`）；
- 拿不到归属证据时**不杀**，只报告冲突并以退出码 1 结束；`.dev-server.pid` 里的 PID 如果已被
  系统回收复用（进程名不是 node/cmd/npm，或命令行指不回本仓库），同样跳过击杀。所以本脚本
  不会误杀另一个项目同端口的 `next start`；
- 清理 `.dev-server.pid`、`.dev-server.port`；`-PurgeLogs` 时连 `.dev-logs/` 一起删除；
- **收尾复查**：`taskkill` 结束一棵进程树后，内核回收监听套接字有延迟，而紧接着的区间扫描还会
  清掉未记录的孤儿 dev 进程 —— 这两件事都可能让「杀完之后立刻」的那次端口轮询失败。所以最终的
  退出码以复查时的真实监听者为准：端口上没有监听者、或监听者**能证明不属于本仓库**（例如另一个
  项目的 `next start` 刚好占了这个端口）都算已释放；仍有属于本仓库的 dev 监听者、或归属无法判定
  才以退出码 1 结束。这样既不会误报成功，也不会因为别人的进程而永远返回非 0；
- **幂等**：没有实例在跑时打印说明并退出码 0，重复执行安全。

参数：`-Port <n>`（额外兜底端口）、`-PurgeLogs`、`-Quiet`、`-ScanStartPort <n>`、
`-ScanSpan <n>`、`-NoPortScan`（跳过区间扫描）、`-LockTimeoutSeconds <n>`。

### 端到端验证

```cmd
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-api.ps1
```

自带本地桩上游（`tests/integration/stub-upstream.mjs`，Node 内置 `http`，监听随机端口），
**完全离线**跑通整条链路，逐条打印 `PASS`/`FAIL`：

```
401（无 key）→ 管理员登录 → 建 API Key → 建 Provider（指向桩上游）
→ /v1/messages 非流式 200 → SSE 流式 → /v1/chat/completions 200 → /v1/models 200
→ 坏 key 401（error.type=authentication_error）→ C9 凭证注入/剥离 → 日志有记录
→ stats totals.requests > 0 → 清理测试数据 → 停机端口释放 → 重复停机幂等
```

- 结束时**必定**调用 `stop-dev.ps1` 并**验证**收尾结果：端口确已关闭、`.dev-server.pid` /
  `.dev-server.port` 确已清理，然后再跑一次验证停机幂等；验证不通过同样以退出码 1 结束，
  并打印「收尾停机验证失败」与手动处理命令；
- 失败语义覆盖三种路径，任何一种都以退出码 1 结束：
  1. 首条断言就失败（例如端口被别的程序占用，`start-dev.ps1` 拒绝启动）；
  2. 中途断言失败（例如桩上游中途退出，后续转发全部失败），脚本仍会跑完停机步骤；
  3. 运行被致命错误打断（`-AbortAfterStep <n>` 自检钩子注入，见下），由 finally 兜底停机；
- 指定 `-KeepServer` 时停机这几步**整体跳过**（而不是只跳过兜底停机），改为断言现场确实保留：
  服务仍可访问、`.dev-server.pid` / `.dev-server.port` 仍在、管理员口令仍可登录；脚本结束会打印停止命令；
- 任一断言失败退出码为 1；
- 会临时禁用历史 provider 以保证转发命中本次桩上游，结束后恢复并删除本次测试数据（`-KeepServer` 下也如此）；
- 子脚本（`start-dev.ps1` / `stop-dev.ps1`）的完整输出会落到 `.dev-logs/child-*.log`，便于事后排查；
  其中的 `ADMIN_PASSWORD` 行在写入磁盘前已被脱敏为 `***（已脱敏，见 .env.local）` —— 一次性口令
  仍然只在控制台出现一次，不会在 `.dev-logs` 里留下第二份明文副本（C11 产物目录仍可 gitignore 覆盖）。

参数：`-Port <n>`（透传）、`-SkipInstall`、`-KeepServer`、`-StartTimeoutSeconds <n>`、
`-AbortAfterStep <n>`。

> `-AbortAfterStep <n>` 是**回归自检钩子**（生产使用保持默认 0）：在第 `n` 条断言之后抛出一条
> 致命错误，用来证明「运行被中途打断」时 finally 仍会停止服务、释放端口并清理运行期产物。
> `tests/integration/scripts-runtime.test.ts` 用它驱动真实服务器做回归；桩上游也提供了
> `STUB_EXIT_AFTER_REQUESTS=<n>` 环境变量（记录到第 n 个上游请求后退出），用于复现「桩上游中途
> 挂掉」的故障演练。两者默认都不启用。

### 单元测试与集成测试

```cmd
npm test          # vitest run（tests/unit/**）
npm run typecheck # tsc --noEmit
```

集成测试（桩上游、真实 Next 路由转发、以及本工作包的 PowerShell 脚本行为）有自己的
Vitest 配置，不修改仓库根配置：

```cmd
npx vitest run --config tests/integration/vitest.config.ts
```

> 集成测试文件**串行**执行（`fileParallelism: false`）：`tests/integration/scripts-*.test.ts`
> 驱动的是同一个真实仓库根目录 —— 一台 dev server、同一把命名互斥量、共享的
> `.dev-server.pid` / `.dev-server.port`，以及 `stop-dev.ps1` 的 3000–3049 区间扫描。
> 并行跑两个这类文件时，一个文件的停机/扫描会杀掉或清掉另一个文件正在用的服务与记录。
> 串行多花几分钟，但结果是确定的。

控制台 UI 测试（`tests/ui/**` 与 `tests/users-admin-ui/**`，含 `.tsx`）同样不在根配置的
include 里，要显式指定它自己的配置：

```cmd
npx vitest run --config tests/ui/vitest.config.ts
```

> 记住这条边界：`npm test` 只跑 `tests/unit/**`（根 `vitest.config.ts` 的 include 仅此一条），
> `tests/ui/**`、`tests/users-admin-ui/**` 与 `tests/integration/**` 都必须带 `--config` 才会运行，
> 详见「已知限制」。

---

## 6. API 与 curl 示例

响应包裹约定：成功 `{"data": ...}`；失败 `{"error":{"message":"..."}}`；
列表 `{"data":[...], "nextCursor": string|null}`。客户侧错误体为 Anthropic 形状
`{"type":"error","error":{"type":"...","message":"..."}}`。

### 6.1 管理侧：登录（拿到会话 Cookie）

```cmd
curl -i -c cookies.txt -X POST http://127.0.0.1:3001/api/admin/session ^
  -H "content-type: application/json" ^
  -d "{\"password\":\"<ADMIN_PASSWORD>\"}"
```

`200 {"data":{"ok":true}}` + `Set-Cookie: aragon_session=<exp>.<hmacHex>; Path=/; HttpOnly; SameSite=Lax`。
错误 `401 {"error":{"message":"invalid password"}}`；未带会话访问其它 `/api/admin/**` 时为
`401 {"error":{"message":"unauthorized"}}`。

```cmd
rem 会话探活
curl -b cookies.txt http://127.0.0.1:3001/api/admin/session
rem 退出登录（清 Cookie）
curl -b cookies.txt -X DELETE http://127.0.0.1:3001/api/admin/session
```

### 6.2 创建 API Key（明文只返回一次）

```cmd
curl -b cookies.txt -X POST http://127.0.0.1:3001/api/admin/keys ^
  -H "content-type: application/json" -d "{\"name\":\"my-app\"}"
```

```json
{"data":{"id":"...","name":"my-app","keyPrefix":"ar-1a2b3c4","createdAt":"2026-01-01T00:00:00.000Z",
         "lastUsedAt":null,"revokedAt":null,"key":"ar-0123456789abcdef0123456789abcdef"}}
```

```cmd
rem 列表（不含明文）
curl -b cookies.txt http://127.0.0.1:3001/api/admin/keys
rem 软吊销
curl -b cookies.txt -X DELETE http://127.0.0.1:3001/api/admin/keys/<id>
```

### 6.3 配置 Provider（上游凭证 AES 加密入库，只回 maskedKey）

```cmd
curl -b cookies.txt -X POST http://127.0.0.1:3001/api/admin/providers ^
  -H "content-type: application/json" ^
  -d "{\"name\":\"anthropic-official\",\"protocol\":\"anthropic\",\"baseUrl\":\"https://api.anthropic.com\",\"apiKey\":\"sk-ant-...\"}"

curl -b cookies.txt -X POST http://127.0.0.1:3001/api/admin/providers ^
  -H "content-type: application/json" ^
  -d "{\"name\":\"openai-official\",\"protocol\":\"openai\",\"baseUrl\":\"https://api.openai.com\",\"apiKey\":\"sk-...\"}"

rem 列表
curl -b cookies.txt http://127.0.0.1:3001/api/admin/providers
rem 停用（不传 apiKey 则保留原凭证）
curl -b cookies.txt -X PATCH http://127.0.0.1:3001/api/admin/providers/<id> ^
  -H "content-type: application/json" -d "{\"enabled\":false}"
rem 连通性测试（5s 超时探测 /v1/models）
curl -b cookies.txt -X POST http://127.0.0.1:3001/api/admin/providers/<id>/test
curl -b cookies.txt -X DELETE http://127.0.0.1:3001/api/admin/providers/<id>
```

### 6.4 Anthropic 协议调用

```cmd
curl -s http://127.0.0.1:3001/api/v1/messages ^
  -H "x-api-key: ar-0123456789abcdef0123456789abcdef" ^
  -H "anthropic-version: 2023-06-01" ^
  -H "content-type: application/json" ^
  -d "{\"model\":\"claude-3-5-sonnet-latest\",\"max_tokens\":64,\"messages\":[{\"role\":\"user\",\"content\":\"你好\"}]}"
```

流式（SSE 逐块透传）：

```cmd
curl -N http://127.0.0.1:3001/api/v1/messages ^
  -H "x-api-key: ar-0123456789abcdef0123456789abcdef" ^
  -H "content-type: application/json" ^
  -d "{\"model\":\"claude-3-5-sonnet-latest\",\"max_tokens\":64,\"stream\":true,\"messages\":[{\"role\":\"user\",\"content\":\"你好\"}]}"
```

### 6.5 OpenAI 兼容调用

```cmd
curl -s http://127.0.0.1:3001/api/v1/chat/completions ^
  -H "authorization: Bearer ar-0123456789abcdef0123456789abcdef" ^
  -H "content-type: application/json" ^
  -d "{\"model\":\"gpt-4o-mini\",\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}"

curl -s http://127.0.0.1:3001/api/v1/models ^
  -H "x-api-key: ar-0123456789abcdef0123456789abcdef"
```

### 6.5.1 两个 BASEURL：填错了会 404

控制台的**概览页**（`/console`）与**调用文档页**（`/console/docs`）顶部的「网关地址」
卡片会按当前访问地址自动推导出两个 BASEURL。它们不一样，因为两套官方 SDK 在 `baseURL`
之后追加的路径不同：

| 客户端 | 应填的 BASEURL | SDK 追加后实际请求 |
| --- | --- | --- |
| Anthropic SDK / Claude Code | `{origin}/api` | `{origin}/api/v1/messages` |
| OpenAI 兼容 SDK | `{origin}/api/v1` | `{origin}/api/v1/chat/completions` |
| curl / 自研客户端 | 不是 BASEURL，而是完整端点 `{origin}/api/v1/messages` | 原样 |

只把 `{origin}` 填进 Anthropic SDK，请求会打到 `{origin}/v1/messages`；填进 OpenAI SDK
会打到 `{origin}/chat/completions` —— 两者都是 404，且在网关侧看不出原因。所以卡片直接
给出拼接好的完整地址与一键复制，文档页还额外列出三条完整端点与它们对应的环境变量名
（`ANTHROPIC_BASE_URL` / `base_url`），模型发现地址是 `{origin}/api/v1/models`。

**地址来源**：浏览器地址栏优先（挂载后校正），服务端首帧则依次取 `PUBLIC_BASE_URL`、
`X-Forwarded-Host`/`Host` 与 `X-Forwarded-Proto`，因此首屏不会先闪一个占位符。只有当
**对外域名与服务器看到的 Host 不同**时才需要设置 `PUBLIC_BASE_URL`（CDN、多层反代、
内网穿透）：

```cmd
rem .env.local，只写 origin：http(s) + 主机 + 可选端口，不要带路径或查询串
PUBLIC_BASE_URL=https://router.example.com
```

填了带路径、带凭据或非 http(s) 的值不会让控制台崩掉，而是**被忽略并回落到请求头**；
文档页会在两个值不一致时把 `PUBLIC_BASE_URL` 的值也列出来，避免真实配置错误被静默
掩盖。内网地址（`localhost`、`127.0.0.1`、`10/172.16-31/192.168`、`::1`、`*.local`）
会额外提示「对外请以你的域名为准」。这两张卡片**不发任何网络请求**，也不消耗任何配额。

### 6.6 观测接口

```cmd
rem 日志分页
curl -b cookies.txt "http://127.0.0.1:3001/api/admin/logs?limit=50"
rem 带游标 / 状态 / 模型过滤
curl -b cookies.txt "http://127.0.0.1:3001/api/admin/logs?limit=50&cursor=<created_at>|<id>&status=200&model=gpt-4o-mini"
rem 用量统计（range=24h / 7d / 30d）
curl -b cookies.txt "http://127.0.0.1:3001/api/admin/stats?range=24h"
```

`stats.data.totals.requests` 等于该区间内 `request_logs` 的行数；`series` 为等宽时间桶，
可直接内联 SVG 绘图。

### 6.7 模型路由（虚拟模型）

一条路由就是「一个对外模型名 + 一个目标池」。下面的 `deepseek-chat` 只是示例对外名，
池里的两个目标分别是同一协议的两个上游（详见 [9. 模型路由](#9-模型路由虚拟模型--聚合模型)）。

```cmd
rem 1) 建路由：对外名 + 目标池（providerId 来自 /api/admin/providers 的 id）
curl -b cookies.txt -X POST http://127.0.0.1:3001/api/admin/model-routes ^
  -H "content-type: application/json" ^
  -d "{\"publicModelId\":\"deepseek-chat\",\"displayName\":\"DeepSeek (aggregate)\",\"strategy\":\"failover\",\"maxAttempts\":2,\"targets\":[{\"providerId\":\"<providerA>\",\"upstreamModelId\":\"deepseek-chat\",\"weight\":3},{\"providerId\":\"<providerB>\",\"upstreamModelId\":\"deepseek-chat-v3\",\"weight\":1}]}"

rem 2) 列表（按 updatedAt 倒序，每条带完整目标池）
curl -b cookies.txt http://127.0.0.1:3001/api/admin/model-routes

rem 3) 试运行：这一秒会先试哪个上游（零副作用，不推进轮转游标）
curl -b cookies.txt -X POST ^
  "http://127.0.0.1:3001/api/admin/model-routes/deepseek-chat/preview?protocol=openai"

rem 4) 改策略 / 换池子（targets 出现即整体替换，未提及的目标被删除）
curl -b cookies.txt -X PATCH http://127.0.0.1:3001/api/admin/model-routes/deepseek-chat ^
  -H "content-type: application/json" ^
  -d "{\"strategy\":\"weighted\",\"systemPrompt\":\"Answer as a terse SRE.\"}"

rem 5) 删除（204，且对不存在的 id 也是 204）
curl -b cookies.txt -X DELETE http://127.0.0.1:3001/api/admin/model-routes/deepseek-chat
```

客户端只认对外名，发出去的就是它：

```cmd
curl -s http://127.0.0.1:3001/api/v1/chat/completions ^
  -H "authorization: Bearer ar-0123456789abcdef0123456789abcdef" ^
  -H "content-type: application/json" ^
  -d "{\"model\":\"deepseek-chat\",\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}"
```

### 6.8 鉴权失败示例

```json
HTTP/1.1 401 Unauthorized
{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}
```

客户端的 Key 只会以 `ar-` + 32 位十六进制存在，库里只保存其 SHA-256。

### 6.9 凭证池（一个 Provider 挂多把 Key）

一个 Provider（含自定义的 `baseUrl + protocol`）下可以挂最多 **2000** 把上游 Key。控制台入口：
`/console/providers` → 点某个 Provider 的 **Keys**（`/console/providers/<id>`）。所有接口都需要管理员会话，
响应里**只有掩码**（`maskedKey`），任何接口、日志、错误消息都不会出现 Key 明文。

| 方法 路径 | 说明 |
| --- | --- |
| `GET /api/admin/providers/<id>/credentials?search=&status=&limit=&cursor=` | 列表（游标分页，`limit` 1–500，默认 50）；`status` = `all` `enabled` `disabled` `healthy` `problem` `cooling` `attention`；附 `summary` |
| `POST …/credentials` | 新增一把：`{apiKey, label?, enabled?}`（重复 Key 返回 400） |
| `PATCH …/credentials/<cid>` | 改 `label` / `apiKey`（换 Key 会清空健康状态）/ `enabled`（启停）/ `makePrimary` / `resetHealth` |
| `DELETE …/credentials/<cid>` | 删除 |
| `POST …/credentials/<cid>/test` | 单个检测：`GET /v1/models`（5 秒）**加一次 1 token 真实调用**（≤15 秒总预算，最多 3 次 POST）。真实调用失败即判失败，欠费会落 `exhausted`；同一把在途再测返回 409。请求体可选 `{inference?: boolean}`，省略 = 按 `CREDENTIAL_PROBE_INFERENCE` 决定 |
| `POST …/credentials/test` | 脚本用批量检测：`{ids(≤25), mode: sequential\|parallel, concurrency?(1-10), inference?(布尔)}`；响应 `summary` 增加 `exhausted`（这批里有多少把没余额）；控制台自己按队列逐个调用单个检测 |
| `POST …/credentials/bulk` | `{action: enable\|disable\|delete\|reset-health, ids(≤500)}` |
| `POST …/credentials/import` | 导入 `.txt`：`{text 或 keys[], labelPrefix?, enabled?, dryRun?}`，请求体 ≤ 2 MiB；`dryRun` 只出报告 |
| `PATCH /api/admin/providers/<id>` | 池策略：`keyStrategy`（`round-robin`/`failover`/`random`）与 `keyMaxAttempts`（1–10，默认 3） |

```cmd
:: 一行一把的 keys.txt（空行与 # 注释会被忽略，可带引号和行尾逗号）；先预演再导入
curl -s -b cookies.txt -X POST http://127.0.0.1:3001/api/admin/providers/<id>/credentials/import ^
  -H "content-type: application/json" ^
  -d "{\"text\":\"sk-aaaa...
sk-bbbb...\",\"dryRun\":true}"
```

**导入规则**：按 `

` / `
` / `
` 切行，首行去 BOM；去掉一对包裹引号与行尾 `,` `;`；长度 8–4096，含空白
（例如 `Bearer sk-…`）或控制字符的行被跳过；文件内重复保留首条，与池内已有 Key 重复的跳过；一次最多 1000 把。
报告里只有**行号与原因**，不回显任何行内容；所有有效行在**一个事务**里写入，要么全进要么全不进。

**自动轮换**：请求命中某个 Provider 后，网关在它的池里按策略挑 Key，遇到限流 / 欠费 / 失效 / 上游故障就在**同一次
客户端请求内**换下一把，客户端无感；一次请求最多尝试 `keyMaxAttempts` 把。失败的 Key 进入按原因分级的冷却，**冷却只排序、
不摘除**，一次成功清零：

| 上游答案 | 处理 | 冷却 |
| --- | --- | --- |
| 429 | 换 Key | 优先 `Retry-After`（夹到 1 秒–10 分钟），否则 30 秒 → 2 分钟 → 5 分钟 |
| 401 / 403 / 400 且正文说 Key 无效 | 换 Key（`invalid`） | 5 分钟 → 30 分钟 |
| 402，或 429/403 且正文说额度/计费（`exhausted`） | 换 Key | 30 分钟 → 2 小时 |
| 408 / 5xx / 网络错误 / 超时 | 换 Key（`error`） | 30 秒 → 2 分钟 → 5 分钟 |
| 其他 4xx（请求本身有问题） | 不换 Key、不惩罚 Key，原样回给客户端 | — |

选择顺序分三层：**正常层**（未冷却、且最近不是 `invalid/exhausted`）按策略排；**观察层**（冷却已过但最近为
`invalid/exhausted`，只有一次真实成功或手动检测通过才回到正常层）和**冷却层**（最早到期的先试）依次排在后面。
所以 100 把失效 Key 加 20 把好 Key 的池不会把 `keyMaxAttempts` 浪费在死 Key 上。

约定：只在**拿到响应头之前**换 Key，流式响应一旦开始透传不再切换；客户端中断不记账。路由（§9）的每个目标
自己带一个池，目标之间与池内换 Key **共用** `RELAY_MAX_UPSTREAM_ATTEMPTS` 预算，并且每个目标开始前会为后面
尚未尝试的目标各留 1 次，靠前的目标吃不光预算。一个目标整池被拒（401/402/403/无可用 Key）时，路由会换下一个目标。
探测遇到 404/405/501（Provider 没有 `/v1/models`）时腿 A 记为 **Inconclusive**：既不算健康也不算失败，但它只说明这个 Provider 没有 `/v1/models`，**真实调用腿仍会跑**——腿 B 给出结论就以腿 B 为准（余额正常判通过，欠费落 `exhausted`），两条腿都决定不了才真的不改状态、不冷却。

**检测为什么要有第二次调用**：`GET /v1/models` 是**免费元数据**，绝大多数上游（含各类中转站）对"余额为 0 / 额度耗尽"的 Key
照样回 200 和一份模型列表，于是池子显示全绿、真实请求一打就 402。所以检测是**两条腿**：腿 A 连通性（`GET /v1/models`，5 秒）+
腿 B 真实调用（发一条 `ping`、`max_tokens: 1` 的最小消息，抓 `GET /v1/models` 拉回的便宜模型前 2 个，没有同族模型时用
`PROBE_MODEL_ANTHROPIC` / `PROBE_MODEL_OPENAI` 兜底）。两条腿的答案由纯函数合成一个结论、只记一次账，所以健康、冷却、事件、
巡检连击、池计数、池预警全部沿用既有语义：真实调用判欠费时 Key 落 `exhausted`、冷却 30 分钟 → 2 小时、`usable` 立刻减一。

判定口径（`error` 只能来自状态码或传输层，绝不由 HTTP 200 的正文推出，否则上游把 5xx 包成 200 会误杀好 Key）：
`2xx` 且真有内容 → 通过；`2xx` 且正文含欠费词（含中文"余额/额度不足"）→ `exhausted`；`2xx` 且正文说 Key 无效 → `invalid`；
`2xx` 且正文是别的错误（`model overloaded`、`internal error`、空 `{}`）→ **不确定**，不记账；401 → `invalid`；402 → `exhausted`；
429/403 看欠费词 / 模型权限词；408/5xx/超时/网络 → `error`；模型无权限、参数不被接受、端点不存在 → 换候选，耗尽后**不确定**。
成本上限：每把 Key 最多 3 次 POST（2 个候选 + 1 次载荷降级）、每次输出 1 token；腿 B 全体共享**一条** 15 秒 deadline，
所以单把 Key 的墙钟上限是 **20 秒**（腿 A 5 s + 腿 B 15 s），与发了几次 POST 无关。已停用的 Key 手工点 Test 默认**不花钱**
（只有显式 `{inference:true}` 才跑腿 B）。`CREDENTIAL_PROBE_INFERENCE=off` 一键退回"只测连通性"。

最坏耗时约为 `(尝试数-1) × RELAY_ATTEMPT_HEADERS_TIMEOUT_MS + RELAY_TIMEOUT_MS`。

**升级说明**：首次启动新版本会把每个 Provider 原有的单把 Key 复制为池内第一把（标签 `Primary key`，密文原样复制，
只做一次，由 `settings.provider_credentials_migrated_v1` 记录，之后删光凭证也不会“复活”）。`providers.api_key_enc`
列保留不动。回退到旧版本时，升级后新建的 Provider 或已在池里换过 Key 的 Provider 需要在旧版控制台重新保存 Key；
升级前建议备份 `data/aragon.db`。池里没有任何已启用 Key 的 Provider 不会被转发选中。


### 6.10 凭证池运维（时间线 / 巡检 / 用量 / 元数据 / 大池管理）

§6.9 回答“池能不能工作”；这一节是运维每天会问的问题：**这把 Key 发生过什么？池会不会悄悄烂掉？每把 Key 扛了多少活？
千把 Key 好不好管？** 全部是增量、默认等价：不开巡检、不填备注/到期日/RPM 上限的部署，转发行为与上一版逐字节一致，
所有新接口仍是管理员会话保护、响应里没有 Key 明文。

| 方法 路径 | 说明 |
| --- | --- |
| `GET …/credentials?sort=&order=&offset=` | `sort` = `priority`（默认，游标分页）`label` `health` `lastUsed` `lastChecked` `latency` `failures` `expires` `created`，`order` = `asc`/`desc`；非 `priority` 用 `offset`（≤ 5000）翻页；响应带 `total`；`status` 另增 `expiring`（7 天内到期）`expired` |
| `GET …/credentials/ids?status=&search=` | 返回匹配筛选的全部 id（“选中全部 N 条”用），`{ids,total,truncated}` |
| `POST …/credentials/bulk` | `action` 增加 `set-expiry`（需 `expiresAt`）与 `clear-expiry`；除 `ids` 外可用 `filter:{status,search}`——此时**必须**带用户确认时看到的 `expectedTotal`，数量对不上返回 `409 {error:{code:'scope_changed',actual}}` 且一行不改 |
| `GET …/credentials/<cid>/events`、`GET …/credentials/events` | 单把 Key / 整池时间线（`limit` ≤ 200、`cursor`、`kind`），新到旧；Key 删除后事件仍在，标签是事件发生时的快照 |
| `GET …/credentials/usage?window=1h\|24h\|7d&credentialId=&fresh=1` | 从 `request_logs` 聚合的请求数 / 失败数 / 故障转移数 / 平均延迟 / token，加池级时间序列；15 秒缓存，`fresh=1` 绕过 |
| `GET …/credentials/export?status=&search=` | 元数据 CSV 附件（UTF-8 BOM，≤ 2000 行，只含掩码；以 `= + - @` 开头的单元格会被加 `'` 防公式注入） |
| `POST …/credentials/import` | 增加 `format`：`keys`（默认，一行一把）或 `key-label`（`KEY,标签` 或 `KEY<TAB>标签`，标签 ≤ 64，取第一个分隔符之后的全部）；报告增加 `duplicates:[{line,existingLabel}]`，指向既有 Key 的**标签**而不是 Key 片段 |
| `POST/PATCH …/credentials[/<cid>]` | 增加 `note`（≤ 200）、`expiresAt`（ISO 8601 或 `YYYY-MM-DD`，后者按 UTC 当日 23:59:59.999 到期；必须在未来；`null` 清除）、`rpmLimit`（1–100000，`null` 清除） |
| `PATCH /api/admin/providers/<id>` | 增加 `patrolEnabled`、`patrolIntervalMin`（5–1440，默认 30）、`autoDisableAfter`（0–20，0 = 关） |
| `POST /api/admin/providers/<id>/patrol/run` | “立即巡检”：忽略开关与间隔，仍受批大小与并发限制；该 Provider 已有巡检在跑返回 409 |
| `GET /api/admin/stats` | 追加 `poolAlerts`：池为 `low`/`depleted` 的**已启用** Provider |

**事件时间线**：只记状态变化与管理动作（创建、导入、改字段、换 Key、启停、删除、重置健康、设为首选、健康变化、自动停用），
**不**记每次成功/失败请求；批量动作与导入各记一条汇总。同一把 Key 一分钟内最多写 6 条健康变化，超出的丢弃并在下一条写入的事件里
注明 `(+N suppressed)`。保留每个 Provider 最近 5000 条且不超过 30 天。`actor` 是 `admin:<用户 id>` 或
`system:traffic|probe|patrol|import`；`detail` 写入前一律脱敏并截断到 200 字符。

**后台巡检（默认关闭）**：每个 Provider 单独开关。开启后每隔间隔（默认 30 分钟）用两腿检测（`GET /v1/models` + 一次 `max_tokens: 1` 的真实调用，默认开，`CREDENTIAL_PATROL_INFERENCE=off` 退回只测连通性）检查最多 **10** 把 Key
（全局并发 ≤ 3）：其中至多 7 个名额复验“最近为 invalid/exhausted 且冷却已过”的 Key（让它们不必等真实用户来试），保底 3 个名额巡视
其余 Key（先 `unknown`，再最久未检查的），所以一池死 Key 不会饿死对好 Key 的巡视。冷却中、已禁用、已过期、正在被检测的 Key 不会被选中。
覆盖整个池约需 `ceil(Key 数 / 10) × 间隔`（1000 把、30 分钟 ≈ 50 小时），想更快请用批量检测。一轮里至少 3 把 Key 全部回 404/405/501
时记为 `unsupported`，之后整体跳过该 Provider，直到点“立即巡检”、改了 `baseUrl`/`protocol` 或手动检测得到明确结果。
`autoDisableAfter = N` 时，**巡检**连续 N 次得到 `invalid`（401/403）的 Key 会被自动停用并写 `auto_disabled` 事件；任何来源的成功、
巡检得到的其它失败都会把计数清零，线上流量里的 401 既不累加也不触发（线上 403 可能只是模型权限）。重新启用一把 Key 会清零计数。
巡检由 `src/instrumentation.ts` 在 Node 服务启动时拉起一个 60 秒心跳（`next build`、Edge、无常驻进程的运行形态不会巡检）；
多进程同时运行时靠数据库里“先认领再探测”串行化。`CREDENTIAL_PATROL=off` 可整体关闭调度器，“立即巡检”仍可用。

**巡检与真实调用腿的预算**：巡检走同一个两腿检测，所以默认每把 Key 的最坏耗时从 5 秒变成 **20 秒**（5 + 15），
而 `PATROL_TICK_BUDGET_MS = 45 s` 只在一把 Key **开跑前**判断预算、不打断在途的那一把：

| 配置 | 单把最坏 | 45 s 预算内可**起跑**几把（并发 3） | 一轮 10 把的**最坏时长** | 落到下一拍 |
| --- | --- | --- | --- | --- |
| 腿 A + 腿 B（默认） | 5 + 15 = 20 s | 45 / 20 → 2 批 × 3 ≈ **6–7 把** | 10 把 / 并发 3 × 20 s ≈ **67 s** | 约 3 把（`summary.partial = true`） |
| 只跑腿 A（`CREDENTIAL_PATROL_INFERENCE=off`） | 5 s | **10 把**（≈ 17 s） | ≈ **17 s** | 0 |

所以默认配置下这一拍可能跑到约 60–70 秒（上表最坏 67 秒），而下一次 60 秒心跳会因为该 Provider 已在跑而**直接跳过**，实质上变成约 2 分钟一拍。
这不是故障：目标排序把 `last_checked_at` 最旧的排在最前，被跳过的下一拍优先，**顺延不丢**。想在同样的心跳里换回覆盖率，
用 `CREDENTIAL_PATROL_INFERENCE=off`（只影响巡检，不影响手工检测；总开关 `CREDENTIAL_PROBE_INFERENCE=off` 时它也无条件关闭）。
代价是：关掉之后巡检会把"没余额"的 Key 读回 `ok`，等于让后台悄悄推翻这套修复。

**池预警**：`usable`（启用、未过期、未冷却、最近不是 invalid/exhausted）低于 `min(启用数, max(2, ceil(启用数 × 20%)))` 为 `low`，
为 0 且仍有启用的 Key 为 `depleted`。只有一把启用 Key 且健康、全未启用（`empty`）、或 Provider 本身被停用，都不告警。概览页顶部显示横幅，
Provider 行显示 `Pool low` / `Pool depleted`。外发通知见 §6.13（Webhook，默认关闭；没有邮件 / 短信）。

**到期与 RPM 软上限**：过期的 Key 在选择阶段等同禁用（不会改 `enabled`，把日期延后即自动恢复）；全部过期时 503 的原因文案会写明
`all credentials expired`。`rpmLimit` 是**每进程**的软上限：本进程一分钟内发出的尝试数达到上限的 Key 被排到“正常层之后、观察层之前”，
只改变顺序、不摘除；重启或多实例之间不共享计数，真正的限流仍由上游 429 加轮换兜底。

**用量口径**：一次请求只算在**最终服务（或最后失败）的那把 Key** 上，被换掉的中间 Key 看不到这次请求（时间线补足）；没有 `credential_id` 的请求
（如 `no_credential` 503）与已删除 Key 的日志不计入；`failures` = 最终状态 401/402/403/429 或 ≥ 500。

**升级说明（本节功能）**：全部列均为 additive，旧库启动后取默认值（新表 `credential_events`，库里共 15 张表）。首次启动会在 `request_logs`
上建 `(credential_id, created_at)` 索引，日志很大的库会让**那一次**启动多等几秒到数十秒。

### 6.11 Operating a credential pool（日常运维手册）

这一节把 §6.9 / §6.10 的能力串成**一份每天能照着做的清单**。池是为“Key 很多”设计的：下面每一步都对 5 把和 2000 把 Key 成立。

**每天（30 秒）**

1. 打开 **Overview**：顶部有预警横幅 = 某个已启用的 Provider 的池 `low` / `depleted`；点横幅进入该池的 Keys 页。
2. 在 Keys 页看顶部六个计数：`Usable now` 才是“现在能服务多少把”（已启用、未过期、未冷却、最近不是 invalid / exhausted）。
   Providers 列表里的 `7 / 12 usable` 与它同口径；`Needs attention` 是被判 invalid / exhausted 的启用 Key。
3. 有 `Needs attention`：筛选 **Problems** → 逐把看抽屉里的 **Activity**（时间线）与 **Usage** → 需要的话 **Test** 单把复核。

**导入一批 Key**：Keys 页 → **Import .txt**。一行一把；也可用 `KEY,标签` / `KEY<TAB>标签`（切到 “Key and label” 格式）。
UTF-8（含 BOM）、UTF-16LE（记事本“Unicode”）、CRLF / LF 混合都能识别；空行与 `#` 开头的行忽略。**先预览再写入**：预览给出
“发现 N 把 / 无效 M 把 / 文件内重复 K 把”，无效行只报行号与原因，**不回显行内容**。一次最多 1000 把，整批要么全写要么都不写；
池上限 2000 把。已在池里的 Key 按指纹去重，不会重复添加。

**批量检测**：`Test all` / `Test selected`。**One by one**（排队逐个）对上游最友好，也是最慢的：每把 Key 现在是
“连通性 + 一次真实调用”，单把最坏 **20 秒**，所以顺序模式的耗时约 `把数 × 20 s / 60`（300 把 ≈ 100 分钟，500 把 ≈ 2.8 小时；
多数上游远快于此，想快点用 **At once** 或调小 `PROBE_INFERENCE_TIMEOUT_MS`）。**At once**（同步并发，默认 5 个并发）快得多，
但可能触发上游限流。进度条显示“已测 / 总数、OK、Failed、Remaining”，欠费的 Key 会被判 **Failed** 并额外标出 **No credit N**，
可随时 **Cancel**（取消后不再发请求），结束后可 **Retry failed**。检测只改健康状态与“最后检测”，不改启用开关。
开关 `CREDENTIAL_PROBE_INFERENCE=off` 之后回到“只测连通性”，每把 5 秒。

**批量操作与撤销**：勾选行 → Enable / Disable / Test selected / Set expiry / Reset health / Delete。筛选后可点 **Select all N matching keys**
把整个筛选结果选中（服务端按筛选执行；列表在你确认期间变了会返回 `409 scope_changed` 并**零修改**）。删除 1–19 把免打字，
**删除 ≥ 20 把或“按筛选全选”需要输入 `DELETE <数量>` 确认**。

**删除是立即生效的，撤销也不靠“请求还没发”**：删除确认后请求**立刻**发出，界面上说删了，库里就已经删了——刷新、换标签页、
重新登录都不会再看到那把 Key。删除时服务端在**同一个事务**里把整行快照写进回收站 `credential_trash`，所以
**Undo** 走的是 `POST /api/admin/providers/<id>/credentials/restore`（`{batchId}`，或脚本用 `{ids}`）：
按钮只存活 8 秒（`UNDO_DELETE_MS`），而回收站保留 **≤ 24 小时**（`TRASH_TTL_MS`），过期行会在**下一次删除或撤销**时被清掉，
不做定时任务。快照里的密文放在**真实列** `key_enc` / `key_fingerprint` 上，所以 §6.12 的密钥轮换会一并重加密，
轮换之后撤销依然有效。撤销是逐行报告（`not_found` / `expired` / `already_present` / `pool_full` / `corrupt`），一把失败不会连累整批。

**一键清掉“测试失败”的 Key**：两个入口，同一个确认框。

1. 刚测完的那一批：检测横幅上 **Retest failed (N)** 右侧的 **Delete failed (N)**。这里的 N 是**本轮真正拿到判定**且判为失败的把数；
   “我们自己的请求失败”（网络错误、会话过期、同一把还在测）不算判定，会被排除并在确认框里写一行
   `M keys could not be tested and are left alone.`。
2. 事后清理：状态筛选切到 **Failed tests**（`?status=failed`），工具栏出现 **Delete failed (N)**，N 取服务端计数，
   **包含未加载、不在当前页、被巡检自动停用的那些**（走 `/credentials/ids?status=failed` 再按 `{filter, expectedTotal}` 执行）。

`status=failed` = `health IN ('invalid','exhausted','error')`，**故意不含 `rate_limited`**（429 是 30 s–2 h 自愈的限流，
删掉等于烧掉好 Key），**故意不加 `enabled=1`**（巡检自动停用的死 Key 正是最该清掉的那批）。确认框会显示分项计数
（`42 dead · 8 out of credit · 3 with errors`），并把 `rate_limited` 永不入列写在提示里。

**写失败不会只闪一下**：开关 / 改元数据 / 删除被服务端拒绝时，除 toast 外那一行会留下 **Not saved** 徽标（`title` 与
`aria-describedby` 指向失败原因，读屏软件也读得到），并**立刻用服务端真值回读一次**列表；从历史/bfcache 回到页面
（`pageshow` 的 `persisted`）必定重读，只是切回标签页则仅在“期间写过”时才重读，没写过不发请求。

**自动停用与预警**：Provider 的 **Patrol** 卡片可开启后台巡检与“连续 N 次 invalid 自动停用”；`Pool low` / `Pool depleted` 来自池预警；两者都可以
通过 §6.13 的 Webhook 推送给你，不必开着页面。

**导出**：**Export metadata** 导出 Key 元数据 CSV（只有掩码）；**Export activity** 与抽屉 Activity 里的 **Export CSV** 导出事件时间线
（`createdAt,kind,actor,label,fromHealth,toHealth,detail`，≤ 2000 行，文件名只含日期，`detail` 导出时再次脱敏，`= + - @` 开头的单元格加 `'`）。
对应接口：`GET /api/admin/providers/<id>/credentials/events/export?credentialId=&kind=`。

**快捷键**：在 Keys 页按 `?` 查看。

### 6.12 Rotating `ENCRYPTION_KEY`（主密钥轮换）

`ENCRYPTION_KEY` 同时加密上游凭证（`providers.api_key_enc`、`provider_credentials.key_enc`、Webhook 签名密钥 `settings.alerts.webhook.secret_enc`、机场订阅 URL `airports.subscription_url_enc` 与节点凭据 `airport_nodes.credential_enc`），
并且是去重指纹 `key_fingerprint = HMAC-SHA256(ENCRYPTION_KEY 这个 64 位十六进制字符串, "credential:" + Key)` 的密钥。怀疑泄漏或迁移机器时
**不必重录所有 Key**，用离线脚本轮换：它在一个事务里重加密所有敏感列**并重算指纹**（只重加密不重算指纹，之后的去重与导入会全部失灵），
提交前用新密钥把每一行读回校验，任何不一致整体回滚。

```text
# 1. 停止网关（脚本不会、也无法替你确认；见下方说明）。
# 2. 生成新密钥（输出即小写十六进制，必须保持小写）：
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" > new.key
# 3. 先干跑（默认，什么都不写）：旧密钥取自环境变量 ENCRYPTION_KEY，未设置则读 .env.local
node scripts/rotate-encryption-key.mjs --db data/aragon.db --new-key-file new.key
# 4. 正式轮换：
node scripts/rotate-encryption-key.mjs --db data/aragon.db --new-key-file new.key --apply --confirm-gateway-stopped
# 5. 把 ENCRYPTION_KEY 改成 new.key 里的那串字符（原样、小写），再启动网关。
```

- **能力通行证**：§17.11 的 `arp1.` 通行证以 `ENCRYPTION_KEY` 域隔离派生的密钥签名，轮换后所有在途通行证立即失效（TTL ≤ 1 小时，无需迁移）。
- **网关必须已停**：`--apply` 必须同时带 `--confirm-gateway-stopped`，这是主要保障。脚本另外尽力检查两件事（命中即退出码 4）：
  回环地址上网关端口（`PORT`，默认 3000）是否可连、能否取得数据库写锁。**注意**：WAL 模式下一个空闲的网关进程不持有写锁，
  所以“取得写锁”只能挡住正在写的进程，**不能证明网关已停**。
- **新密钥必须是 64 位小写十六进制**：指纹的 HMAC 密钥就是这串字符本身（区分大小写）。含大写会被拒绝（退出码 2），请先 `toLowerCase()`。
  网关读取 `ENCRYPTION_KEY` 时会统一转成小写，所以旧密钥大小写写法不影响。
- **备份**：写入前先 `VACUUM INTO` 到 `<db>.pre-rotate-<UTC 时间戳>.bak`（已被 `.gitignore` 忽略）。它含旧密钥加密的数据，确认无误后请自行安全销毁。
- **不可解的行**（密文被改动、来自别的密钥，或旧版迁移遗留）：干跑与 `--apply` 都会列出并以退出码 3 中止，不做部分轮换；
  `--skip-unreadable` 可显式跳过（这些行保持原样，之后仍不可用，需要重录）。
- **输出只有计数**（`providers: N, credentials: N, settings: N` / `airports: N, nodes: N` / `fingerprints repaired: N`）与备份路径，永远没有明文 Key、订阅 URL、节点凭据、新旧密钥或密文。
- **退出码**：0 成功 / 干跑通过；2 参数错误（含缺 `--confirm-gateway-stopped`、新密钥非小写十六进制、使用了 `--new-key` 明文参数）；
  3 存在不可解行；4 数据库被占用或网关端口可连；5 校验失败（已回滚）。
- **回滚**：停止网关 → 用备份文件覆盖 `DATABASE_PATH` → 把 `ENCRYPTION_KEY` 换回旧值 → 启动。
- **以后新增加密列**：必须同时登记到脚本顶部的 `SEALED_COLUMNS`；`rotate-key.test.ts` 会静态扫描 `SCHEMA_DDL`，漏登记会让测试失败，
  且它把清单**逐项 pin 死**（当前 5 项，含删除回收站 `credential_trash.key_enc` + `key_fingerprint`）。

### 6.13 Alert webhooks（告警 Webhook）

不开页面也能知道池出问题：**Settings → Alerts → Alert webhook**。单端点、全局一个、默认关闭（没配置就**零行为变化**，也不查任何表）。

| 事件 | 何时发送 |
| --- | --- |
| `pool.low` / `pool.depleted` | 某个已启用 Provider 的池级别变为 `low` / `depleted` |
| `pool.recovered` | 回到 `ok`（只发一次） |
| `credential.auto_disabled` | 巡检自动停用了 Key（同一拍内同一 Provider 合并为一条，最多列 10 个标签） |

**载荷**（`Content-Type: application/json`，≤ 4 KiB，不含 Key 明文 / 掩码 / `last_error` / `baseUrl`；`text` 字段兼容 Slack / 飞书类“text 即消息”的入口）：

```json
{ "id": "evt_8f3a…", "event": "pool.low", "createdAt": "2026-10-30T08:12:00.000Z",
  "provider": { "id": "…", "name": "Anthropic main" },
  "pool": { "enabled": 40, "usable": 7, "level": "low" },
  "text": "[AragonRouter] Anthropic main pool is low: 7 of 40 keys usable." }
```

**媒体能力池（图片 / 视频 / 语音 / 检索的上游）共用同一个 Webhook、同一个密钥、同一组 `pool.*` 事件名**，订阅过「池告警」的接收端无需改配置。
区别只有三点：① 载荷多一个**可选**字段 `capability`（能力 id，如 `ai_image`），LLM 池的载荷没有它，`provider` / `pool` 形状不变，`text` 形如
`[AragonRouter] Seedream main (ai_image) pool is depleted: 0 of 1 keys usable.`；② 评估对象是**已启用的上游**且其能力也已启用（管理员有意关掉的不告警；还没有任何启用凭证的池是「未配置」状态，静默）；
③ **「可用」的口径与 LLM 池不同**：媒体池的 `usable` 把冷却中的 `rate_limited` Key 仍算可用，只把持久失效的 `invalid` / `exhausted` 排除。预设出厂都是**单 Key 池**，
Unsplash 演示档每小时只有 50 次，若限流也算「不可用」，每次 429 都会变成一条 `depleted` 加一条 `recovered`；限流会自愈，真正需要人处理的是失效与欠费。
重试退避、15 分钟抑制（含 `recovered`）、每拍 3 次投递的预算与 LLM 池**共用**；两类池的状态各存各的（`capability_providers.alert_*` 三列），互不影响。
同样的告警也显示在管理总览的横幅里（**不依赖 Webhook 是否配置**）。升级后的**第一拍**，已处于 `low` / `depleted` 的媒体池会各通知一次，这是预期行为。
**如实说明的限制**：LLM 面有 `runPatrolTick` 定时探活，**媒体池没有**——凭证健康只来自真实调用与管理员的手动探针 / 实测，所以「Key 失效」要等**第一次失败的调用**才会进入告警，
一个闲置的上游即使 Key 早已过期也不会提醒（登记为 D-41）。

**验签**：请求头 `X-Aragon-Signature: t=<unix 秒>,v1=<hex>`，其中 `v1 = HMAC-SHA256(签名密钥, t + "." + 原始请求体)`。接收方应校验并拒绝过旧的 `t`（防重放）：

```js
const crypto = require('node:crypto');
function verify(secret, header, rawBody, toleranceSeconds = 300) {
  const [t, v1] = header.split(',').map((part) => part.split('=')[1]);
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const fresh = Math.abs(Date.now() / 1000 - Number(t)) <= toleranceSeconds;
  return fresh && expected.length === v1.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}
```

**去重与抖动**：只在**级别变化**时发送；同一 Provider 两次通知至少隔 15 分钟（窗口内的变化不丢：窗口结束时按**当前**级别与已通知级别比较，不同才补发一条）。
投递失败不改已通知级别，按 1 → 5 → 15 分钟重试，连续 3 次失败后停止并写一条 `alert_failed` 池级事件，直到级别再次变化或你更新 / 清除 Webhook 配置。
告警评估与巡检共用 60 秒心跳，但互不占用：接收端变慢**不会**拖住巡检，每拍最多发起 3 次投递（每次 5 秒超时）。`credential.auto_disabled`
只报告**开启之后**新发生的事件，不回灌历史。

**SSRF 防护**（这是网关第一个“代管理员向任意 URL 发请求”的功能，所以默认锁死）：只允许 `https:`；连接**当次解析**出的每个地址都会被检查，
回环、私网（10/8、172.16/12、192.168/16）、`100.64/10`、`169.254/16`（含云元数据 `169.254.169.254`）、`fe80::/10`、`fc00::/7`、`0.0.0.0` / `::`、
IPv4 映射 IPv6 都被拒绝，且只要解析结果里有一个被拒地址就整体失败；IP 字面量主机（含 `0x7f.1`、`2130706433` 等写法）在建连前就被拒；不跟随重定向；
5 秒超时；应答只读 4 KiB。内网接收端请设 `ALERT_WEBHOOK_ALLOW_PRIVATE=1`：它**只**额外放开 `http:` 与回环 / 私网 / `100.64/10` / `fc00::/7`，
`169.254/16`、`fe80::/10`、`0.0.0.0` 永远拒绝。`POOL_ALERTS=off` 整体关闭告警评估。

**接口**（均需管理员会话；响应与错误里没有签名密钥或其密文）：`GET|PUT|DELETE /api/admin/alerts/webhook`、`POST /api/admin/alerts/webhook/test`
（同步发一条 `test` 事件并返回 `{ok,status,reason}`；每个管理员每分钟最多 3 次，超出 `429 rate_limited`；未配置 `409 not_configured`）。
签名密钥只写不读：保存后界面只显示 “Secret set”。

### 6.14 Troubleshooting（状态 → 原因 → 处理）

| 你看到的 | 通常是 | 怎么处理 |
| --- | --- | --- |
| Key 状态 `Invalid`（401 / 403） | 上游认为这把 Key 无效（吊销、写错、被封） | 抽屉 Activity 看第一次出现的时间与状态码 → **Test** 复核 → 确认失效就 Delete 或 Disable；换成新 Key 用 **Edit**，在 API key 栏填入新值（留空 = 保留原 Key；换 Key 会重置健康，位置与历史保留） |
| `Quota exhausted`（402 / 额度类 403 / 429） | 额度或余额用尽 | 冷却 30 分钟起，之后第一次成功即恢复；长期没钱就停用，别让它占用 `keyMaxAttempts` |
| `Rate limited`（429） | 上游限流（可能只是这把 Key 太忙） | 自动冷却（优先用 `Retry-After`）；常发生就给 Key 设 `rpmLimit` 软上限，或改用 `round-robin` / `random` 分摊 |
| `Error`（5xx、超时、网络） | 上游或网络问题 | 30 秒 → 2 分钟 → 5 分钟冷却；整批 Key 同时出现多半是上游故障而不是 Key 的问题 |
| **没有这个模型的权限**（`model_denied`，不改变 Key 状态） | 403 / JSON 404 的正文明确说该 Key 无权使用**这个模型** | **不**惩罚 Key（健康、冷却、事件、`last_*` 全不变）：网关换下一把 Key 重试。已识别的措辞见下；若池里**所有**Key 都无权限，客户端看到的就是最后一次（已脱敏）的上游 403 / 404 |
| 503 `no_credential` | 池里没有可用 Key：全部停用、全部过期、或池为空 | 消息会区分 `all credentials expired`；Keys 页看 Enabled / Expired 计数 |
| Overview 横幅 `Pool low` / `Pool depleted` | `usable` 低于 `min(启用数, max(2, ceil(启用数 × 20%)))`（low）或为 0（depleted） | 筛选 Problems 修复 / 补 Key；配置 §6.13 的 Webhook 就不必盯页面 |
| 巡检不工作 | ① Provider 的 Patrol 开关没开（默认关）；② `CREDENTIAL_PATROL=off`；③ 被标 `unsupported`（上游没有 `/v1/models`）；④ 服务不是常驻 Node 进程 | Patrol 卡片看 “Last run”；“Run patrol now” 可手动触发并给出汇总 |
| 池里全绿但请求全 402 | 该部署跑了 `CREDENTIAL_PROBE_INFERENCE=off`，或上游对 `/v1/models` 免检（欠费 Key 也回 200）；也可能整池 Key 只被巡检看过连通性 | 去掉 `CREDENTIAL_PROBE_INFERENCE=off` 重启，再 **Test** 一把对照：真实调用欠费会立刻落 `Quota exhausted`（`No credit`）；也检查 `CREDENTIAL_PATROL_INFERENCE` 没被设成 `off` |
| 告警没收到 | 未配置 / 事件没勾选 / 接收端失败 | **Send test** 看 HTTP 状态与原因（`blocked_address` = 地址不被允许，`timeout`，`http_5xx`…）；池时间线里有 `Alert not delivered` = 已重试 3 次放弃 |

**`model_denied` 的已识别措辞**（只列有 `documented` / `observed` 证据的；其余只是代码路径测试，不代表“覆盖了某厂商”）：
`The model … does not exist or you do not have access to it`（OpenAI 文档化的 `model_not_found`）。Anthropic 通用的
`permission_error … permission to use the specified resource` **不**识别为 `model_denied`（正文没有 `model`，也可能是别的资源或被停用的组织），
它保持 `Invalid`，直到拿到可核实的真实样本再扩充。与 `Invalid` 的区别：`Invalid` 惩罚 Key；`model_denied` 不惩罚。

已知代价（写明，不隐藏）：① OpenAI 对“拼错的模型名”与“无权访问”返回同一句话，无法区分，所以请求一个**不存在**的模型会多花至多
`keyMaxAttempts` 次上游调用才把 404 交回客户端；② `failover` 池里排在前面的无权限 Key 会让**每个**请求该模型的调用多花一次上游调用，并占用
`keyMaxAttempts`——若前面有 ≥ `keyMaxAttempts` 把无权限 Key，后面有权限的 Key 在该模型上永远排不上。缓解：把受限 Key 拆到单独的 Provider、
对权限不一的池改用 `random` / `round-robin`，或调高 `keyMaxAttempts`。请求日志的 `credential_attempts` 能看出这类请求的尝试次数。

### 6.15 Upgrade & rollback（升级与回滚）

- **升级到本版**：只有一类 schema 变化，且全部 additive：`providers` 表三列 `alert_level`（默认 `ok`）、`alert_notified_at`、`alert_failures`（默认 0）。
  老库启动时自动补列（`ADDITIVE_COLUMNS`），新库一次建全；`settings` 表新增的键只有配置了 Webhook 才会出现；**没有新表、没有新依赖**。
  未配置 Webhook 的部署行为与上一版一致（唯一的运行期差别：60 秒心跳现在同时承载告警评估，`CREDENTIAL_PATROL=off` 时心跳照常启动，
  只有 `POOL_ALERTS=off` 与 `CREDENTIAL_PATROL=off` 同时设置才完全不启动）。
- **本版的行为修正**：① 选择热路径不再做 O(n²) 的集合差，`failover` / `random` 策略不再开写事务；② “无权使用该模型”不再把 Key 打成 `Invalid`；
  ③ `src/instrumentation.ts` 改为正向 `NEXT_RUNTIME === 'nodejs'` 分支（此前 `next dev` 会因 `node:crypto` 打进 Edge 编译而让所有页面 500，`next build` 不受影响）。
- **回滚到 `1912c4d`（迭代 2）或 `d9f608e`（迭代 1）**：回到旧代码即可，不需要反向迁移。`providers` 多出的三列被旧代码忽略，`settings` 的新键无人读取。
  若已执行过 §6.12 的密钥轮换，回滚时请同时使用轮换后的 `ENCRYPTION_KEY`（或还原轮换前的备份文件与旧密钥）。
- **相关环境变量**：`POOL_ALERTS`（`off` 关闭告警评估）、`ALERT_WEBHOOK_ALLOW_PRIVATE`（`1` 允许 `http:` 与内网接收端），见 `.env.example`。
- **验证**：`npm run typecheck`、`npm test`、`npx vitest run --config tests/ui/vitest.config.ts`、`npx vitest run --config tests/integration/vitest.config.ts`，
  以及**在没有 `next dev` 运行时**执行 `npx next build`（两者共用 `.next`，同时存在会互相破坏）。

---


## 7. 用户系统

> **订阅（§18）**：删除账号会清掉其订阅行与用量窗口，但**保留订单与审计事件**（财务记录，冗余保存用户名快照）。新注册账号的初始档位取自免费版套餐的 `tier`（默认 `basic`，行为不变）。

控制台不再是「一个口令换一个 Cookie」的单人后台：账号存在 `users` 表里，登录与注册走同一个
弹窗并强制图形验证码；游客照样能进控制台外壳看结构，只有面板数据需要账号。

### 7.1 角色模型

| 角色 | 怎么来的 | 能做什么 | 不能做什么 |
| --- | --- | --- | --- |
| 游客（无会话） | 默认状态，没有登录 | 可直接阅读 `/console/docs`；其余 `/console/**` 显示外壳与「登录后查看」遮罩，受保护操作弹出登录框 | 读不到账号或管理面板数据；所有 `/api/admin/**` 一律 `401` |
| `member` | 自助注册（`POST /api/auth/register`）或被管理员创建 | 登录、看控制台外壳、改自己的口令（`POST /api/auth/password`）、在 `/console/my-keys` 管理**自己**的客户端 key；六个页面里五个读的是 `/api/me/**`（作用域恒为本人）：`/console`（自己的用量）、`/console/logs`（自己的请求）、`/console/models`（**我能用的模型**，含 `Route / aggregate` 徽标）、`/console/my-keys`、`/console/settings`（只读）；第六个 `/console/media`（创作室，§16）调用 `/api/v1/capabilities` 与 `/api/v1/media/**`（会话 Cookie 认证）并读 `/api/me/media/**`，同样只见本人的产物与任务；第七个 `/console/agent`（RSI进化，§17）读 `/api/me/agent/**`，只管本人的基因、记忆与活动；第八个 `/console/billing`（订阅与账单，§18）读 `/api/me/subscription` 与 `/api/me/orders`，只管本人的套餐、用量与订单；第九个 `/console/skills`（技能库，§20）读 `/api/me/skills/**`，维护本人技能库并把已发布的提交给管理员审核；第十个 `/console/graphs`（图工作流，§21）读 `/api/me/graphs/**`，配置自己的多步流程，并让平台在转发时把「当前该走哪一步」注入给本人的 Agent；默认 `basic` 档，能调的模型与对外模型名都由档位决定 | 调不动 `/api/admin/**`（`403`）；侧边栏看不到 API keys、Providers、Routes 与 Users 入口，直接访问 `/console/keys`、`/console/providers`、`/console/routes`、`/console/capabilities`、`/console/airports`、`/console/users`、`/console/intelligence`、`/console/subscriptions` 会显示「需要管理员权限」遮罩 |
| `admin` | 首次启动用 `ADMIN_PASSWORD` 建出的 `admin` 账号，或被另一个管理员提权 | 全部管理动作：账号与注册开关、模型目录与档位矩阵、**模型路由（虚拟模型）与目标池**、上游与 Key；不受档位限制 | 不能停用/降级/删除自己；不能让实例失去最后一个可用管理员（服务端一律 `400`） |

字段规则（服务端是唯一权威，前端只是提前拦一遍）：

- `username`：3–32 字符，字母/数字/`.`/`-`/`_`，必须以字母或数字开头，**创建后不可修改**，
  大小写不敏感地唯一。
- `displayName`：可空，清理控制字符后最长 64。
- 口令：8–200 字符，必须含至少一个字母与一个数字，且不得包含用户名片段。
- 只有 `status=active` 的账号能登录；把账号停用会立刻吊销它的所有会话。

### 7.2 端点表

**`/api/auth/**`（游客可调，`src/app/api/auth/`）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/auth/captcha` | 发一张新验证码：`{data:{challengeId, imageDataUrl, expiresAt}}`，`imageDataUrl` 是 `data:image/svg+xml` 前缀的图片 |
| `GET` | `/api/auth/session` | 读身份：`{data:{user, registration:{enabled}}}`；**游客也是 200**（`user:null`），不是 401 |
| `POST` | `/api/auth/login` | `{username,password,challengeId,captchaAnswer}` → `200 {data:{user}}` + `Set-Cookie: aragon_session`；错误 `400`/`401`/`429` |
| `POST` | `/api/auth/register` | `{username,password,displayName?,challengeId,captchaAnswer}` → `201 {data:{user}}`；注册被关闭时 `403` |
| `POST` | `/api/auth/logout` | `200 {data:{ok:true}}` 并清 Cookie；游客同样 `200`。**唯一例外**：带着会话 Cookie、但 `Sec-Fetch-Site` 不是 `same-origin` / `none` 的请求得 `401`，会话**不会**被吊销（防止被兄弟子域页面登出），见 §16.6 |
| `POST` | `/api/auth/password` | `{currentPassword,newPassword}` → `200 {data:{ok:true}}` |

**`/api/admin/users/**` 与注册开关（仅 `admin`）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/users` | `?limit&cursor&search&role&status` → `{data:UserPublic[], nextCursor}`；keyset 游标是 `<created_at>|<id>`，`limit` 上限 100，`search` 同时匹配用户名与显示名 |
| `POST` | `/api/admin/users` | `{username,password,role?,displayName?}` → `201 {data:UserPublic}` |
| `GET` | `/api/admin/users/[id]` | 账号详情 + 在线会话：`{data:UserDetailPublic}` |
| `PATCH` | `/api/admin/users/[id]` | `{displayName?,role?,status?}` → `{data:UserPublic}`；`displayName:null` 表示清空 |
| `DELETE` | `/api/admin/users/[id]` | `{data:{ok:true}}`；该账号的会话一并删除，**它名下的 `ar-` Key 立即撤销**（行保留，日志仍能看到 Key 名），其媒体文件、视频任务与配额覆盖同步回收（见 §16.5）。要可逆地收回权限，用 `PATCH` 把 `status` 置为 `disabled` |
| `POST` | `/api/admin/users/[id]/password` | `{password}` → `{data:{ok:true}}`，同时吊销该账号其它设备会话 |
| `DELETE` | `/api/admin/users/[id]/sessions/[sessionId]` | 吊销某个设备会话 |
| `GET` | `/api/admin/settings` | `{data:{registration:{enabled}}}` |
| `PATCH` | `/api/admin/settings` | `{registration:{enabled}}` → 同形状；写入后 `/api/auth/register` 立刻按新状态执行 |

失败统一 `{error:{message}}`：游客 `401 unauthorized`、`member` `403 forbidden`、规则冲突 `400`
（例如 `at least one active admin must remain`）、未知 id `404 user not found`。
控制台把这些服务端文案翻成可读句子再内联显示，绝不静默吞掉。

其余端点分章列出，避免一张表越拉越长：模型目录与档位矩阵见 §8.4，成员自助
`/api/me/**` 见 §8.5，模型路由（`/api/admin/model-routes` 的 CRUD + 试运行）见 §9.9。
控制台侧只有一处 HTTP 客户端（`src/components/console/api/`，四套 scope 共用一条 transport）。

### 7.3 验证码策略

- **登录与注册都强制**图形验证码：请求里没有 `challengeId` / `captchaAnswer` 一律 `400`。
- 验证码是自绘 SVG（`src/lib/captcha.ts`，5 个字形，不引第三方库、不依赖字体）；服务端只存
  `sha256(id:answer)` 与过期时间/尝试次数，**有效期 5 分钟**、**最多尝试 5 次**、**成功即消费**
  ——重试必须重新取一张。
- 前端把 `imageDataUrl` 直接绑到 `<img src>`，点图即换一张；提交失败会自动刷新验证码，
  并把「验证码不对」和「用户名口令不对」分开提示。
- 验证码通过之前不做任何口令比对，因此爆破者拿不到「口令对不对」的信号；登录失败仍按客户端
  指纹限流（30 次窗口）。

### 7.4 `/api/admin/session`：给自动化留的例外

`POST /api/admin/session`（`{password}` → Cookie）是上一轮就存在的管理入口，**不带验证码**。
这是刻意保留的例外：`scripts/test-api.ps1`、CI 与 curl 脚本需要一个可编排的登录路径，而自动化
没法「看图填字」。它仍然要过 `ADMIN_PASSWORD` 校验、失败限流，并且只签发 `admin` 会话（用
`member` 口令打这个门会拿到 `403`）。

浏览器里的产品路径是 `/api/auth/login` + 登录弹窗；`/api/admin/session` 不参与浏览器流程，
只作为自动化入口存在。两者签发的是同一种 Cookie（`aragon_session`），因此拿到 Cookie 之后的
所有 `/api/admin/**` 调用完全一样。

### 7.5 注册开关

> 同一页（`/console/settings`）的管理员视图还有「支付与订阅」卡片（§18）；订阅管理在仅管理员可见的 `/console/subscriptions`。

- 默认**开启**：`settings` 表缺行即视为开启，装好就能注册。
- 管理员在 `/console/settings` 拨动「Allow self-registration」，前端走
  `PATCH /api/admin/settings`，随后**重新 `GET` 一次确认**并弹 Toast，再刷新会话上下文，让
  登录弹窗的「Create account」页签立刻同步。
- 关闭后：`/api/auth/register` 返回 `403`，弹窗隐藏注册页签；管理员仍可在 `/console/users`
  创建账号。
- **`member` 也有设置页，但只有只读分支**：`/console/settings` 是「登录即可进入」的页面
  （`requiresAuth`），`AuthGuard` 的 `ConsoleBody` 会真的把 `SettingsPanel` 挂给 `member`，
  他看到的是 `read-only: open/closed` 徽标，而不是一只按下去只会 `403` 的开关；这条路径也不会替
  账号去发 `/api/admin/settings`、`/api/admin/keys`、`/api/admin/providers` 任何一条请求
  （`summarizeDeployment(false)` 直接返回空摘要）。
- **成员自己的页面**（`requiresAuth`）：`/console`、`/console/logs`、`/console/models`、
  `/console/media`、`/console/agent`、`/console/skills`、`/console/graphs`、`/console/my-keys`、
  `/console/billing`、`/console/settings` —— 其中 `/console/graphs`（图工作流，§21）既是成员
  工作台，也是管理员维护平台模板与开关的入口，所以它只要求登录、不要求管理员。
- **仍然被遮罩的是真正管理整个实例的页面**：`/console/keys`、`/console/providers`、
  `/console/routes`、`/console/capabilities`、`/console/airports`、`/console/intelligence`、`/console/users`，以及任何未登记的 `/console/**` 路径 —— `AuthGuard` 把主区换成
  「需要管理员权限」遮罩（`Administrator access required`），并在遮罩里列出 `member` 自己
  可用的页面（概览、日志、可用模型、我的凭据、设置），所以成员不会撞上一块只讲原因的空白。
  遮罩清单与 `nav.ts` 的 `adminOnly` 标记是同一份真相：`/console/models` 对 `member` 是
  **放开**的，他看到的是 `GET /api/me/models` 返回的「我能用的模型」，而不是管理员遮罩。
- `SettingsPanel` 内部的只读降级因此不再只是纵深防御，它就是成员看到的界面。
  `tests/users-admin-ui/users-shell-access.test.tsx` 与 `tests/ui/member-shell.test.tsx`
  钉住外壳行为，`tests/users-admin-ui/readme-contract.test.ts` 钉住这段文案本身。

### 7.6 控制台里的用户管理

`/console/users`（侧边栏 Users，**仅管理员可见**）：

- 表格列：用户名、显示名、角色、状态、最后登录、创建时间与行内操作；自己的那一行带 `you` 标记。
- 搜索框**防抖 300ms**，角色/状态两个下拉直接作为查询参数；「Load more」用上一页返回的
  `nextCursor` 追加并按 id 去重，并发写入不会把同一行渲染两次。
- 「Create account」按服务端规则前置校验（用户名格式、弱口令、口令含用户名），重名之类的服务端
  规则错误在对话框内联展示；成功后刷新列表并 Toast。
- 行内「Edit」改显示名/角色/状态，「Reset」设置新口令（吊销该账号其它设备），「Delete」走
  `ConfirmDialog` 二次确认。所有 `400` 规则文案内联展示，例如
  `At least one active admin must remain. Promote another account to admin first.`
- 「Load more」失败时**不会**把已经翻到的行换成整页错误：已加载的行与 `nextCursor` 都保留，
  列表底部出现内联错误与「Retry this page」，重试只重发刚才失败的那一页；只有首页就失败
  （屏幕上还没有任何行）时才用整块 `ErrorState`。
- 换过滤器/改搜索词/手动刷新（即「替换式」加载）失败时，屏幕上的行保留，但**游标作废**：
  那枚 `nextCursor` 是为*上一套*过滤器签发的，拿它继续追加会把两套过滤器的结果混在一屏。
  此时「Load more」禁用，底部提示变成 `Pagination resumes when the list loads again.`，
  等「Try again」成功拿到新游标才恢复分页。
- 实现拆在 `src/components/console/users/`（表格、列表状态机 `users-list-state.ts`、创建/编辑/
  重置口令三个对话框、共享字段），`UsersPanel.tsx` 只保留编排、过滤器与 Toast；面板接线/表格/
  创建校验的验收测试就是验收项点名的 `tests/ui/users-panel.test.tsx`，其余职责各有一份
  （`tests/users-admin-ui/`：列表状态机 / 注册开关 / 真实路由边界 / 分页竞态 / 外壳访问 /
  只读态 / README 契约），两处共用同一份 vitest 配置。
- 游客点任何受保护操作会弹登录弹窗；`member` 直接打开 `/console/users`，或另外三个管理整个实例的
  `/console/keys`、`/console/providers`、`/console/routes`，看到的是「Administrator access required」
  提示，不会白屏也不会崩溃，也不会发出任何管理员请求。`/console`、`/console/logs`、`/console/models`、
  `/console/settings`、`/console/my-keys` 是 `member` 自己的页面（见 §7.5 与 §8.6），不再被遮罩；
  其中 `/console/models` 显示的是「我能用的模型」（`GET /api/me/models`），不是管理员的三档矩阵。

### 7.7 curl 示例

```cmd
rem 1) 取一张验证码：返回 challengeId 与 data:image/svg+xml 图片
curl -s http://127.0.0.1:3001/api/auth/captcha

rem 2) 注册一个 member（challengeId 用上一步的返回值，captchaAnswer 填图里的字符）
curl -i -c cookies.txt -X POST http://127.0.0.1:3001/api/auth/register ^
  -H "content-type: application/json" ^
  -d "{\"username\":\"alice\",\"password\":\"Quiet-H4rbour-1\",\"displayName\":\"Alice\",\"challengeId\":\"<challengeId>\",\"captchaAnswer\":\"ABCDE\"}"

rem 3) 登录（同样要验证码；成功后 Cookie 落在 cookies.txt）
curl -i -c cookies.txt -X POST http://127.0.0.1:3001/api/auth/login ^
  -H "content-type: application/json" ^
  -d "{\"username\":\"alice\",\"password\":\"Quiet-H4rbour-1\",\"challengeId\":\"<challengeId>\",\"captchaAnswer\":\"ABCDE\"}"

rem 4) 读身份（游客也是 200，user 为 null）
curl -b cookies.txt http://127.0.0.1:3001/api/auth/session

rem 5) 改自己的口令，然后登出
curl -b cookies.txt -X POST http://127.0.0.1:3001/api/auth/password ^
  -H "content-type: application/json" ^
  -d "{\"currentPassword\":\"Quiet-H4rbour-1\",\"newPassword\":\"Quiet-H4rbour-2\"}"
curl -b cookies.txt -X POST http://127.0.0.1:3001/api/auth/logout

rem 6) 管理员列表：分页、按角色/状态过滤、按关键字搜索
curl -b admin-cookies.txt "http://127.0.0.1:3001/api/admin/users?limit=20&role=member"
curl -b admin-cookies.txt "http://127.0.0.1:3001/api/admin/users?status=active&search=ali"

rem 7) 创建账号、改角色、重置口令、删除账号
curl -b admin-cookies.txt -X POST http://127.0.0.1:3001/api/admin/users ^
  -H "content-type: application/json" ^
  -d "{\"username\":\"bob\",\"password\":\"Quiet-H4rbour-3\",\"role\":\"member\"}"
curl -b admin-cookies.txt -X PATCH http://127.0.0.1:3001/api/admin/users/<id> ^
  -H "content-type: application/json" -d "{\"role\":\"admin\"}"
curl -b admin-cookies.txt -X POST http://127.0.0.1:3001/api/admin/users/<id>/password ^
  -H "content-type: application/json" -d "{\"password\":\"Quiet-H4rbour-4\"}"
curl -b admin-cookies.txt -X DELETE http://127.0.0.1:3001/api/admin/users/<id>

rem 8) 注册开关：读 → 关 → 再读
curl -b admin-cookies.txt http://127.0.0.1:3001/api/admin/settings
curl -b admin-cookies.txt -X PATCH http://127.0.0.1:3001/api/admin/settings ^
  -H "content-type: application/json" -d "{\"registration\":{\"enabled\":false}}"
```

> `admin-cookies.txt` 用「6.1 管理侧：登录」那条命令生成（`POST /api/admin/session`，自动化入口，
> 不需要验证码）。用 `/api/auth/login` 登录的浏览器场景，Cookie 名称与后续调用完全一致。

---

## 8. 用户档位与模型授权

> **订阅与档位（§18）**：`users.tier` 现在是**订阅的投影**：购买 / 续费 / 到期 / 管理员授予都会在同一事务里把套餐的 `tier` 写到 `users.tier`，本章的三张授权矩阵与转发 403 零改动地跟随订阅。账号管理页的档位下拉已改为只读的套餐徽标；`PATCH /api/admin/users/{id}` 直改 `tier` 是应急覆盖，会被下一次订阅事件覆盖。

在用户系统之上再加一层「三档用户类型 × 模型授权」：**谁能用哪个模型**由 `users.tier` 与
`model_tier_grants` 决定，强制点在两个转发入口与 `/api/v1/models` 列表，管理界面在
`/console/models`，普通用户的自助凭证页在 `/console/my-keys`。

数据层这一层只有四处变化（全部幂等迁移，旧库直接升级；模型路由另加了四张表与
`request_logs` 四列，见 §9.8）：

| 位置 | 变化 |
| --- | --- |
| `users` | 新增 `tier TEXT NOT NULL DEFAULT 'basic'` |
| `models` | 新增模型目录表（`modelId` 唯一、`provider`/`note` 可空、`enabled` 默认 1） |
| `model_tier_grants` | 新增授权表，主键 `(model_id, tier)`，`allowed` 为 0/1 |
| `api_keys` | 新增 `owner_user_id TEXT NULL`；**旧 key 的该列为 NULL，即「系统级 key」** |

### 8.1 三档语义

| 档位 | 语义（由低到高） | 典型用途 |
| --- | --- | --- |
| `basic` | 入门档。注册出来的账号一律是这一档，未显式授权的模型都调不到 | 试用、外部小流量客户端 |
| `standard` | 中档。在 basic 之上再放开一批模型 | 团队日常开发 |
| `premium` | 最高档。放开最贵的模型 | 生产、内部重负载 |

- 只有这三个值。任何写入路径收到别的值都是 `400`（`tier must be one of basic, standard, premium`）。
- 档位**不是继承关系**，而是「模型 × 档位」矩阵里的三个独立布尔格：把 premium 打开不会顺带
  打开 basic。管理界面把它们渲染成三列开关，就是为了让这件事一眼可见。
- 档位属于**账号**，不属于 key：key 的可用范围由它的持有者（`api_keys.owner_user_id`）决定，
  所以给账号改档位**不需要重新签发 key**，下一次请求就按新档位判定。
- `admin` 账号本身不受档位限制（它是运维身份）；档位字段仍然照常保存，降级成 `member` 时立刻生效。

### 8.2 新增模型默认三档全开

`listModels()` 对没有授权行的 `(modelId, tier)` 组合一律按 `allowed = true` 处理，`upsertModel`
首次插入时也直接写满三档。因此：

- 手工添加（`POST /api/admin/models`）的模型，`basic`/`standard`/`premium` 三列开关初始都是**开**；
- 从上游同步进来的模型同样是全开；
- 「加入目录」这一步永远不会成为「不小心把某档锁死」的那一步；要收紧权限必须显式关掉某一格，
  界面在新增对话框里也写明了这条默认行为（`NEW_MODEL_NOTE`）。

### 8.3 转发 403 与列表过滤

- **越权模型直接 `403`**：`/api/v1/messages`、`/api/v1/chat/completions` 在选上游之前先比对
  「该 key 的档位 × 该模型」，不允许就立刻返回 `403`，**不碰上游、不消耗上游额度**，并写一条
  `status = 403` 的 `request_logs`（审计：谁、用哪个 key、想调哪个模型）。
- **`/api/v1/models` 按档过滤**：列表 = 上游聚合结果 ∩ 该 key 的档位授权 ∩ 目录里 `enabled = 1`
  的模型。客户端拿到的就是「你真能调的模型」，不会有「列表里有、一调就 403」的错位。
  目录里被关掉的模型（`PATCH /api/admin/models/[id] {enabled:false}`）对任何 key 都不再出现。
- **系统级 key 例外**：`owner_user_id IS NULL` 的 key 不受档位限制。所有在这次改动之前创建的 key
  都属于这一类，所以升级不会静默掐断既有客户端；`admin` 持有的 key 同样不受限。
- **fail-closed 边界**：owner 账号已被删除、或 owner 值不是可用账号 id 时，该 key 按
  `basic` 且「受限」处理，绝不放行。

### 8.4 管理员接口 `/api/admin/models/**`

全部走 `withAdmin`（游客 `401`、`member` `403`）。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/models` | `{data:ModelPublic[]}`，每条带 `grants:{basic,standard,premium}` |
| `POST` | `/api/admin/models` | `{modelId, provider?, note?}` → `201 {data:ModelPublic}`，三档全开 |
| `PATCH` | `/api/admin/models/[id]` | `{enabled:boolean}` → `{data:ModelPublic}`；关掉不重置授权 |
| `PUT` | `/api/admin/models/[id]/grants` | `{tier, allowed}` → `{data:{modelId,tier,allowed}}` |
| `GET` | `/api/admin/models/grants` | `{data:{basic:string[], standard:string[], premium:string[]}}` |
| `POST` | `/api/admin/models/sync` | `{data:{added, updated, failedProviders:string[]}}` |

- `POST /api/admin/models` 以 `modelId` 幂等：重复添加同一个 `modelId` 返回既有行，只更新这次真正
  传了的 `provider`/`note`，**不会重置三档授权，也不会把 `enabled` 打开**。
- `POST /api/admin/models/sync` **并发**拉取每个 `enabled` 上游的 `/v1/models` 入库：已存在的模型
  只刷新 `provider` 标签，**三档授权与 `enabled` 原样保留**，手写 `note` 也不覆盖；单个上游超时/
  报错只把它自己的名字放进 `failedProviders`，其余上游照常入库，同步整体不失败。
- `[id]` 既接受目录行 id（`GET` 返回的 `id`），也接受上游 `modelId` 本身；未知 id 是 `404`。
- 校验失败统一 `400`（`modelId` 为空或超过 200 字符、`tier` 不在三档内、`allowed` 不是布尔）。

### 8.5 普通用户自助凭证 `/api/me/keys/**`

走 `withAuth`：游客 `401`，`member` 与 `admin` 都能用，但**只能操作自己的 key**。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/me/keys` | `{data:ApiKeyPublic[]}`，只有当前账号自己的 key |
| `POST` | `/api/me/keys` | `{name}` → `201 {data:ApiKeyCreated}`，`owner` 固定为调用者，明文只在这一条响应里 |
| `DELETE` | `/api/me/keys/[id]` | `{data:{ok:true}}`；别人的 key 与不存在的 key 一律 `404`，不泄露存在性 |

- 与 `/api/admin/keys` 的分工：管理员那侧看全实例、还能建 `ownerUserId: null` 的系统级 key；
  `/api/me/keys` 永远 `owner = 自己`，即使调用者是管理员也一样（否则这个页面会显示别人的 key）。
- 普通 key 的 `ApiKeyPublic` 只**新增**了 `ownerUserId` / `ownerUsername` 两个字段，旧字段一个没删；
  旧客户端按原字段渲染不会坏。

成员自助数据面 `/api/me/{usage,logs,models,sessions}`：同一个 `withAuth` 守卫与信封，
**作用域恒为「调用者本人名下的 `api_keys`」**（含已吊销的 key，历史用量仍归属本人）；
管理员调这组端点同样只看到自己的数据，全实例视角仍归 `/api/admin/**`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/me/usage` | `range`（`24h`/`7d`/`30d`）→ `{data:StatsPayload}`；缺省或非法 `range` 回落 `7d` |
| `GET` | `/api/me/logs` | `limit`/`cursor`/`status`/`model` → `{data:RequestLogPublic[], nextCursor}`；`limit` 缺省 50、上限 200 |
| `GET` | `/api/me/models` | `{data:MyModelPublic[]}`，只有本账号档位被授权且 `enabled` 的模型 |
| `GET` | `/api/me/sessions` | `{data:UserSessionPublic[]}`，只有本人设备，发起本次请求的会话带 `current:true` |
| `DELETE` | `/api/me/sessions/[id]` | `{data:{ok:true}}`；他人的与不存在的 id 一律 `404`，重复删除仍是 `200` |

- `MyModelPublic = {modelId, displayName, provider, note, kind?}`：没有目录行 id、`enabled`、授权矩阵，
  也没有任何上游密钥或 `base_url`。普通目录行的 `displayName` 是 `null`（目录没有显示名列），
  控制台回落显示 `modelId`；路由行则由路由自己提供 `displayName`（默认等于对外模型名）、
  `provider: 'route'`，并带上 `kind: 'route'`，控制台据此渲染 `Route / aggregate` 徽标。
  `kind` 缺省等价于 `'upstream'`，所以旧生产者写出的四个键仍然成立。
- `model` 过滤**默认全等**（沿用 `src/lib/logs.ts` 的既有语义）；`modelMatch=prefix` 或
  `modelMatch=contains` 才切换成前缀/子串匹配，且 `%` 与 `_` 按字面量处理。`model` 超过 200 字符、
  `status` 不是整数、`cursor` 形状不对都是 `400`；`limit` 不可用则回落缺省而不是报错。
- 参数只从 URL 读取：`protocol`/`path`/`apiKeyId` 不接受，避免把「按别人的 key 过滤」变成探测面。
- 作用域为空（账号名下没有 key）时走显式「无匹配」短路：返回全零，而不是退化成全实例数据。

### 8.6 控制台界面

- `/console/models`（侧边栏 `Models`，**登录即可见**）：`member` 看到的是自己档位可用的模型列表
  （只读，没有开关与写操作）—— 也就是 `GET /api/me/models` 的「我能用的模型」，其中路由行带
  `Route / aggregate` 徽标与一句 `title` 说明；`admin` 看到行=模型，列=`basic`/`standard`/`premium`
  三个 `Switch`，切换立即写 `PUT .../grants` 并 Toast；顶部有「Sync from upstream」与「Add model」；
  每行还有一个 `enabled` 开关（关掉不动授权）。真正管理整个实例的 `/console/users`、
  `/console/keys`、`/console/providers`、`/console/routes` 对 `member` 显示
  「Administrator access required」遮罩，不会白屏也不会发出管理员请求。
- `/console/routes`（侧边栏 `Routes`，**仅管理员**）：虚拟模型的列表与编辑器（对外模型名、
  描述、系统提示词、策略、尝试次数、目标池），行内 `enabled` 开关、`Preview` 试运行与删除
  `ConfirmDialog`；对外模型名创建后锁定（它就是客户端发的那串名字）。细节见 §9.10。
- `/console/my-keys`（侧边栏 `My credentials`，**登录即可见**）：自己的 key 列表（名称、前缀、创建时间、
  最后一次使用）、创建对话框（明文只在创建后弹一次，带 `CopyButton`）、吊销走 `ConfirmDialog`；
  游客打开显示登录遮罩。
- `/console/users`：表格新增 `Tier` 列，创建/编辑对话框都能设置档位，并说明「档位决定可用模型」
  （`TIER_HINT`）；保存后列表立即反映。
- 界面只复用 `src/components/ui` 与既有 tailwind 令牌（无新颜色/字体/依赖），暗亮主题都成立；
  所有请求仍然只经 `src/components/console/api/` 这一个客户端（barrel 下的四套 scope），
  没有第二套 HTTP 管线。

### 8.7 curl 示例

```cmd
rem 1) 手工加一个模型（三档默认全开），再读一次目录看 grants
curl -b admin-cookies.txt -X POST http://127.0.0.1:3001/api/admin/models ^
  -H "content-type: application/json" -d "{\"modelId\":\"claude-sonnet-4\",\"provider\":\"Anthropic\"}"
curl -b admin-cookies.txt http://127.0.0.1:3001/api/admin/models

rem 2) 把 basic 档关掉（其余两档保持开启），再读按档视图
curl -b admin-cookies.txt -X PUT ^
  http://127.0.0.1:3001/api/admin/models/claude-sonnet-4/grants ^
  -H "content-type: application/json" -d "{\"tier\":\"basic\",\"allowed\":false}"
curl -b admin-cookies.txt http://127.0.0.1:3001/api/admin/models/grants

rem 3) 从所有启用上游同步（已存在模型只刷新 provider，授权不动）
curl -b admin-cookies.txt -X POST http://127.0.0.1:3001/api/admin/models/sync

rem 4) 给账号换档位：立刻对它的 key 生效，无需重新签发 key
curl -b admin-cookies.txt -X PATCH http://127.0.0.1:3001/api/admin/users/<id> ^
  -H "content-type: application/json" -d "{\"tier\":\"premium\"}"

rem 5) 普通用户自助凭证：列表、创建（明文只回一次）、吊销
curl -b user-cookies.txt http://127.0.0.1:3001/api/me/keys
curl -b user-cookies.txt -X POST http://127.0.0.1:3001/api/me/keys ^
  -H "content-type: application/json" -d "{\"name\":\"laptop\"}"
curl -b user-cookies.txt -X DELETE http://127.0.0.1:3001/api/me/keys/<keyId>

rem 6) 越权模型：该 key 的档位没被授权时直接 403，且不会打到上游
curl -i -H "x-api-key: ar-..." -H "content-type: application/json" ^
  -d "{\"model\":\"claude-sonnet-4\",\"messages\":[]}" ^
  http://127.0.0.1:3001/api/v1/messages
```

> `admin-cookies.txt` / `user-cookies.txt` 分别用 `/api/admin/session` 与 `/api/auth/login` 拿到
> （见「6.1」与「7.7」）。`/api/me/keys` 只认当前账号，用管理员的 Cookie 调它同样只看到管理员自己的 key。

### 8.8 验收与测试落点

- 数据层与授权矩阵：`tests/unit/model-tier/**`（档位读写、默认全开、幂等 upsert、同步不重置授权、
  凭证归属与 fail-closed 解析）。
- 路由清单：`tests/unit/toolchain.test.ts` 逐条比对 `src/app/api` 下 **37** 个 `route.ts`
  （档位 7 条、成员自助 5 条、模型路由 3 条都是在原先 22 条之上新增的）。
- 接口契约：`tests/unit/model-tier/wire.test.ts`（目录 / 授权 / 同步 / 自助凭证的信封与状态码）、
  `tests/unit/model-tier/wire-hardening.test.ts`（入参边界、同步语义、自助作用域、凭证不外泄）。
- 界面：`tests/ui/tier-nav.test.ts`（导航可见性与外壳判定、表单校验）、
  `tests/ui/tier-client.test.ts`（C-MODELS-WIRE / C-ME-KEYS-WIRE 的 URL、方法、信封与 401 策略）、
  `tests/ui/tier-ui-render.test.tsx`（矩阵三档开关、默认全开、Tier 列、游客拿不到凭证表）。

---

## 9. 模型路由（虚拟模型 / 聚合模型）

「路由」= 一个**对外模型名** + 一个**目标池**。客户端 SDK 里写的仍然只是 `model: "..."`，
但这个名字不再直接等于某个上游的模型名：网关把它解析成一条路由，再从池子里挑一个
「provider + 上游真实模型名」把请求发出去。对客户端来说，改的只是名字背后的东西 ——
协议、流式行为与错误形状都保持不变。

它也不是一层抽象税：**没有配置任何路由时，两个转发入口的行为与引入路由之前逐字节一致。**

### 9.1 对外模型名 vs 上游真实模型名

| 概念 | 存在哪 | 谁看得见 |
| --- | --- | --- |
| 对外模型名 | `model_routes.public_model_id` | 客户端（`body.model`）、控制台、`/api/v1/models` 与 `/api/me/models` 里的 `id` |
| 上游真实模型名 | `model_route_targets.upstream_model_id` | 只出现在出站请求体、管理员视图与 `request_logs.upstream_model` |
| 目标 | `(provider_id, upstream_model_id)` | 控制台的目标池编辑区；每条目标带 `weight` / `enabled` / `position` |

- **匹配是精确的，唯一性不区分大小写**：`body.model` 去掉控制字符与首尾空白后与 `public_model_id`
  逐字比较；`public_model_id_lower` 上有 UNIQUE 约束，所以 `DeepSeek-Chat` 建不了第二条。
- **对外模型名创建后不可修改**：`PATCH` 里重复同一个值可以（控制台会把读到的对象原样回传），
  换成别的值直接 `400 publicModelId cannot be changed after a route is created` —— 改它会静默
  打断所有已经指向这个名字的客户端。
- **停用 = 假装不存在**：`enabled = 0` 的路由在网关侧完全不可见，请求回落到「provider 直连」路径；
  管理员视图仍然看得到它（先检查、再打开）。
- **目录行是自动的**：创建/更新路由会给对外名 upsert 一行 `models`（`provider='route'`、
  `note=displayName`），所以档位矩阵、`/api/v1/models` 与 `/api/me/models` 不需要第二套逻辑就能
  覆盖到它（见 §9.7）。
- 约束：目标 1–16 个、权重 1–100（默认 1）、尝试次数 1–5（默认 2）、`systemPrompt` ≤ 8000 字符、
  `description` ≤ 2000、`displayName` ≤ 120（缺省等于对外模型名）、对外模型名 ≤ 200。

### 9.2 三种策略

`strategy` 三选一。DDL 的 CHECK 约束、后端守卫与前端下拉共用同一份常量（`ROUTING_STRATEGIES`）：

| 策略 | 语义 | 状态 |
| --- | --- | --- |
| `failover`（默认） | 主备：按 `position` 挑**第一个可用**目标，失败才试下一个 | 无（纯顺序） |
| `round-robin` | 轮转：按 `(route, protocol)` 持久化游标，让健康目标逐个接 | `model_route_cursor.cursor` |
| `weighted` | 平滑加权轮询：权重大的按比例多接，而且均匀铺开，不是先集中后稀疏 | `model_route_cursor.state`（JSON 权重量） |

- 权重 1 与 3 的两个目标，连续四次的顺序是 `B, A, B, B` —— 任意四连窗都是 1:3，轻的那个也不会被
  挤到一段里。平手按 `position` 决胜，所以同样的输入永远给同样的顺序。
- **冷却优先于策略**（§9.3）：三种策略都只对「健康目标」执行各自的算法，冷却中的目标统一排到队尾。
  于是「所有目标都在冷却」时路由仍然可用，只是退化为 `position` 顺序的兜底。
- `maxAttempts`（1–5，默认 2）是**单个请求**最多能烧掉几个目标；它只截断候选列表，不改写策略。
- 选路读的是 provider 的**当前** `enabled` 与 `protocol`，所以停用一个上游对下一次请求立即生效，
  不需要回去编辑路由。

### 9.3 故障切换与冷却

候选顺序由策略给出，然后逐个尝试，直到「有人接住」「拿到不可重试的答案」或 `maxAttempts` 用完：

| 上游给的答案 | 处理 |
| --- | --- |
| 2xx，或 204/205/304 这类无 body 状态 | 成功，立刻返回 |
| 408 / 429 / 5xx | 可重试：记一次失败，换下一个目标 |
| 401 / 402 / 403，或该目标的池里没有可用 Key | 先在目标自己的凭证池里逐把换 Key（见 [6.9](#69-凭证池一个-provider-挂多把-key)）；整池都被拒时才算目标失败并换下一个目标。单目标路由没有下一个目标，客户端仍拿到 401 |
| 非 429 的 4xx（上一行的 401 / 402 / 403 除外） | 最终失败：请求本身错了，换目标只会把同一个错误重放一遍 |
| 网络错误、超时、`Response` 表达不了的状态码 | 可重试 |

失败链走到底时，客户端拿到的是**最后一次**上游错误（错误体按已知凭证脱敏后再转，取不到就回
结构化错误 JSON），而这一次请求只写**一行** `request_logs`（`attempts` 记烧掉了几个目标）。

冷却阶梯（`routeCooldownForFailures`）：连续第 1 次失败 → **30 秒**，第 2 次 → **2 分钟**，
第 3 次及以后 → **5 分钟**（封顶，长时间故障不会无限增长）；**一次成功就把计数与冷却一起清零**。
冷却中的目标**只是被排到队尾，永远不会被摘下** —— 健康全灭时它仍然会被尝试。

- 每次尝试都写一条 `recordRouteOutcome`：成功刷新 `last_success_at`；失败累加
  `consecutive_failures` 并把 `cooldown_until` 推到 `now + 阶梯值`（已在冷却的目标从新的 `now`
  往后延，这就是「冷却递增」）。
- 健康落在 `model_route_state`（主键 `(route_id, target_id)`），轮转游标落在 `model_route_cursor`
  （主键 `(route_id, protocol)`）。没有状态行的目标按健康处理；读路径遇到坏数据只会开一轮新的
  确定性循环，绝不会让客户端请求失败。
- 复位：删除路由会级联清掉它的池、健康行与游标；库层另有 `resetRouteState(identifier)` 用于
  「从干净的池子开始」，目前**没有**对应的 HTTP 端点（控制台不暴露它）。

### 9.4 系统提示词注入

路由可以带一段 `systemPrompt`（≤ 8000 字符，空值 = **不碰请求体**）。每次尝试都从**客户端的
原始 body** 重新构造出站 body，所以失败切换不会叠加多段提示词：

| 协议 | 注入位置 | 具体形状 |
| --- | --- | --- |
| Anthropic | 顶层 `system` | 原本是字符串 → 路由提示词在前、客户端原文在后，中间空一行；原本是内容块数组 → 最前面插入一个 `{type:"text", text:"..."}` 块；原本没有 `system` → 直接作为 `system` |
| OpenAI 兼容 | `messages` 的第一条 | 最前面插入 `{role:"system", content:"..."}`；`messages` 不是数组时原样不动 |

两条原则：**只增不替换**（客户端自己的提示词一律留在原处，从不被覆盖或重排），
**不做跨协议翻译**（Anthropic 的 `system` 永远注入成 Anthropic 的形状，反之亦然）。

### 9.5 响应里的模型名回写

客户端只应该看见自己发的那个名字，所以成功响应会把上游真实模型名改回对外名：

- 非流式：解析响应 JSON，改写顶层 `model` 与 Anthropic `message_start` 信封里的 `message.model`，
  再重新序列化；解析不了、没有 `model` 字段、或响应体超过缓冲预算（默认 64 MiB）时**按原字节透传**
  —— 少改一个字段名，远好过破坏一份响应。
- 流式：逐条 `data:` 行改写，`data:` 前缀与两端空白保持原样；注释行、`event:`/`id:` 行、`[DONE]`
  以及解析不出的 JSON 一律按原字节透传，也从不重新分帧 —— 改写不能把流拖住。
- `request_logs` 用两列分开记：`route_model` 是对外名，`upstream_model` 是这次真正服务请求的那串
  名字，`model` 仍然写客户端发的名字，`route_id` 把整行挂回路由。

### 9.6 协议边界：目标必须同协议

**不做跨协议互转。** `/api/v1/messages` 只会用 `protocol = anthropic` 的 provider 上的目标，
`/api/v1/chat/completions` 只会用 `openai` 的。一个目标能不能服务这次请求，在选路时就判掉，
并且**给出原因**而不是悄悄跳过：

| 排除原因 | 含义 |
| --- | --- |
| `target_disabled` | 这个目标在池子里被关掉了 |
| `provider_disabled` | 目标所属的上游被停用 |
| `provider_missing` | 目标指向的 provider 已不存在（外键也会拦住新配置） |
| `protocol_mismatch` | 这个 provider 说的是另一种协议 —— 它不是坏了，只是属于另一个入口 |

一个协议池里**没有可用目标**时，答案是 `503 route "<对外名>" has no usable <protocol> target`：
这是「这条路由服务不了你」，不是上游故障，所以不会伪造成 `502`。

### 9.7 档位矩阵同样作用于对外模型名

- 路由的对外名就是 `models.model_id`，所以 `model_tier_grants` 的三档布尔格对它**同等生效**：
  越权在**选上游之前**就 `403`，不碰上游、不消耗额度，并写一条 `status = 403` 的审计行。
- `/api/v1/models` = 上游聚合 ∪ 启用的路由，再按目录 `enabled` 与该 Key 的档位过滤；路由条目用
  `provider: "route"` 与 `display_name`（= 路由的显示名）标识，撞名时**路由优先** —— 它才是我们
  让客户端用的名字。
- `/api/me/models` 的成员视图同样包含路由行，并带 `kind: "route"`，控制台据此渲染
  `Route / aggregate` 徽标（见 §8.5 与 §8.6）。
- 删掉路由只把目录行置为 `enabled = 0`（**不删行**），所以三档授权原样保留；重建同名路由时它会
  重新出现，不需要再配一遍授权。

### 9.8 数据模型：四张新表 + `request_logs` 四列

四张表由 `src/lib/db.ts` 的内联幂等 DDL 建出（`CREATE TABLE IF NOT EXISTS` + 外键级联）：

| 表 | 关键列 | 作用 |
| --- | --- | --- |
| `model_routes` | `public_model_id`、`public_model_id_lower`（UNIQUE）、`display_name`、`description`、`system_prompt`、`strategy`（CHECK 三选一）、`enabled`、`max_attempts`（CHECK 1–5）、`created_at`、`updated_at` | 一条路由 = 一个对外模型名 + 元数据 |
| `model_route_targets` | `route_id`→`model_routes`、`provider_id`→`providers`、`upstream_model_id`、`weight`（1–100）、`enabled`、`position` | 目标池；`(route_id, position)` 与 `provider_id` 各有索引 |
| `model_route_state` | 主键 `(route_id, target_id)`、`consecutive_failures`、`cooldown_until`、`last_failure_at`、`last_success_at`、`updated_at` | 每个目标的健康与冷却 |
| `model_route_cursor` | 主键 `(route_id, protocol)`、`cursor`、`state`（加权状态 JSON）、`updated_at` | `round-robin` / `weighted` 的轮转位置，按协议各一份 |

`request_logs` 的路由部分是四列（凭证池另加 `credential_id` / `credential_attempts` 两列，见 [6.9](#69-凭证池一个-provider-挂多把-key)），全部在 `ADDITIVE_COLUMNS` 里，旧库启动时用 `ALTER TABLE` 补上，
并建索引 `idx_request_logs_route_id (route_id, created_at DESC)`：

| 列 | 含义 |
| --- | --- |
| `route_id` | 这次请求命中的路由行 id（非路由请求为 `NULL`） |
| `route_model` | 对外模型名 |
| `upstream_model` | 本次真正服务请求的上游模型名 |
| `attempts` | 这次请求烧掉的尝试次数 |
| `credential_id` | 凭证池：最终服务（或最后尝试）的那把 Key 的 id，仅管理端日志可见 |
| `credential_attempts` | 凭证池：这次请求实际发出的上游调用总数（含换 Key） |
| `trace_id` | C-TRACE：这次请求的取证 id（32 hex）；`NULL` = 未采集，见 [21](#21-请求取证request-log-forensics) |

四列都**可空**：路由之前写下的历史行没有路由、也没有重试预算，`NULL` 就是「不适用」，
不编造默认值。迁移全部幂等，重复启动不会报 `duplicate column`。

### 9.9 管理端端点表（`/api/admin/model-routes/**`）

全部走 `withAdmin`：游客 `401 unauthorized`，`member` `403 forbidden`，而且守卫在任何路由代码
之前执行 —— 两种拒绝都**不含任何路由字段**。响应里没有上游凭证，也没有 `base_url`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/model-routes` | `{data:ModelRoutePublic[]}`，按 `updatedAt` 倒序，每条带完整目标池（`position` 序） |
| `POST` | `/api/admin/model-routes` | `{publicModelId, targets:[{providerId, upstreamModelId, weight?, enabled?}], displayName?, description?, systemPrompt?, strategy?, enabled?, maxAttempts?}` → `201 {data:ModelRoutePublic}`；同时 upsert 目录行（三档全开） |
| `GET` | `/api/admin/model-routes/[id]` | `{data:ModelRoutePublic}`；`[id]` 既可以是行 id 也可以是**对外模型名**；未知 `404 route not found` |
| `PATCH` | `/api/admin/model-routes/[id]` | 局部更新，省略的字段保留原值；`description`/`systemPrompt` 传 `null` 表示清空；`targets` 出现即**整体替换**池子（同 `(providerId, upstreamModelId)` 的目标保住行 id，失败计数/冷却/权重不丢），未提及的目标被删除 |
| `DELETE` | `/api/admin/model-routes/[id]` | **恒 `204`**（无 body）：连池、健康行、游标一起删，目录行改为 `enabled = 0`；未知 id 也是 `204`，幂等 |
| `POST` | `/api/admin/model-routes/[id]/preview?protocol=anthropic\|openai` | 零副作用试运行：返回 `selected`（接下来会试的目标顺序）、`candidates`（含被排除的，带 `reason` 与 `message`）与 `effectiveSystemPrompt`；**不推进游标、不写计数器、不碰上游**；`protocol` 不合法是 `400`，省略则描述池子里第一个目标的协议 |

错误一律是 `{error:{message}}`：任一字段非法 `400`（例如 `publicModelId "…" is already in use`、
`targets[0].providerId is an unknown provider`、池子为空或超过 16 个），未知 id `404`，
请求体超限 `413`。curl 示例见 [6.7](#67-模型路由虚拟模型)。

### 9.10 控制台 `/console/routes`

侧边栏 `Routes`（**仅管理员**，`adminOnly`）：`member` 直接敲这个 URL 会得到
「Administrator access required」遮罩，也不会发出任何管理员请求。

- 列表：对外模型名（等宽字体）、显示名、策略徽标、目标数（含「不可用」计数）、`enabled` 开关、
  最后编辑时间；按最后编辑倒序（由服务端 `updatedAt` 排序保证）。
- 编辑器：对外模型名（创建后锁定，并说明原因）、显示名、描述、系统提示词（带字符计数，空值提示
  「不碰请求体」）、策略下拉（每种策略附一句说明）、尝试次数、目标池（顺序 = `failover` 优先级，
  权重只被 `weighted` 使用）。
- 试运行对话框：把 `selected` 按尝试顺序列出来，被排除的目标单独列出原因（`Other protocol`、
  `Provider switched off` …）与服务器给的原句；提示词块并排显示字符数与正文，空值显示
  `None: the forwarded body is left untouched.`（即不碰请求体）。注入**位置**（Anthropic 顶层
  `system` / OpenAI 首条 `messages`）见 §9.4。
- 删除走 `ConfirmDialog` 二次确认；保存与删除成功都弹 Toast。
- 请求仍然只经 `src/components/console/api/` 的 `routes` scope（`listModelRoutes` /
  `getModelRoute` / `createModelRoute` / `updateModelRoute` / `deleteModelRoute` /
  `previewModelRoute`）。

### 9.11 验收与测试落点

- 路由内核：`tests/unit/routing/**` —— CRUD 与校验、四种排除原因、三种策略的确定性顺序、
  冷却阶梯与复位、四张表与旧库迁移。
- 转发侧：`tests/unit/relay-routing/**` —— 失败切换与尝试上限、策略在真 socket 上的分布、
  提示词注入到真正的请求体、响应与 SSE 的模型名回写、`request_logs` 四列、
  `/api/v1/models` 与 `/api/me/models` 的视图。
- 管理端接口：`tests/unit/model-routes-api/**` —— 信封与状态码、401/403 矩阵且不带路由数据、
  `targets` 整体替换语义、试运行的三条非副作用、凭证与 `base_url` 从不回显。
- 界面：`tests/ui/model-routes-*.test.ts(x)`（客户端 scope、表单校验与 payload、试运行渲染、
  外壳访问），`tests/ui/me-models-kind*.test.ts(x)` 与 `tests/ui/member-panels.test.tsx` 钉住
  成员侧的 `Route / aggregate` 徽标与只读态。

---

## 10. 故障排查

| 现象 | 原因与处理 |
| --- | --- |
| `Node.js 版本过低：当前 18.x，要求 >= 22.5` | 升级 Node（官网安装包 / `winget upgrade --id OpenJS.NodeJS.LTS` / `nvm use 22.5.0`），重开终端 |
| `无法加载内置模块 node:sqlite` | Node 版本过旧或该构建仍门控该模块：升级到 22.13+/23+，或 `set NODE_OPTIONS=--experimental-sqlite` 后重启 |
| 转发返回 `503 … has no usable credential`，或控制台 Key 池里是 `Error` / `stored key cannot be decrypted` | 池里的 Key 解密失败（`ENCRYPTION_KEY` 与加密时不一致）或没有启用的 Key。先配置正确的 `ENCRYPTION_KEY` 再重启（升级迁移也在它缺失时被推迟），再到 Provider 的 Keys 页重存这把 Key |
| `端口 <n> 已被占用` | 省略 `-Port` 让脚本自动挑空闲端口，或换一个端口；也可先 `stop-dev.ps1` 清掉旧实例 |
| 启动卡在「等待服务就绪」然后失败 | 看 `.dev-logs/dev.log` 与 `.dev-logs/dev.err.log` 末尾；常见原因是 `.env.local` 缺字段或依赖装了一半，删掉 `node_modules` 重装 |
| `等待超过 120 秒仍未就绪` | 就绪等待上限是 `-TimeoutSeconds <n>`（默认 **120 秒**，例如 `scripts\start-dev.ps1 -TimeoutSeconds 300`）；`test-api.ps1` 用 `-StartTimeoutSeconds <n>` 透传同一个上限。超时后脚本会自动打印 `.dev-logs/dev.log` / `dev.err.log` 的最后 30 行，先据此判断是编译慢还是端口/环境问题 |
| `test-api.ps1` 第一条断言就超时，或刚启动时首条 `FAIL` | 首次 `next dev` 是**冷编译**（路由与页面要现编译），就绪探测拿到 HTTP 响应之后，第一条断言仍可能正好撞上这段编译时间——这是首次编译慢，不是功能坏了：**直接重跑一次** `scripts\test-api.ps1` 即可（此时 `.next` 已热，通常很快通过）；机器确实慢就加大 `-StartTimeoutSeconds` |
| `依赖缺失…已指定 -SkipInstall` | 手动执行 `npm install`，然后重新启动 |
| 端口释放不掉 | `scripts\stop-dev.ps1 -PurgeLogs` 再试；仍占用时用 `netstat -ano \| findstr :<port>` 找到 PID 后 `taskkill /PID <pid> /T /F` |
| `端口 <n> 被不属于本仓库的进程占用（PID=…）` | 端口是别的项目在用（例如另一仓库的 `next start -p <同一端口>`）。脚本**故意不杀**它，只报告冲突并退出 1：确认那个项目的归属后自行处理，或删掉过期的 `.dev-server.port` 让本仓库重新选端口 |
| `PID 文件里的 PID <n> 现在是 xxx，不是本仓库的 dev 进程` | `.dev-server.pid` 过期且 PID 已被系统回收复用；脚本只清产物不杀进程。直接重新运行 `scripts\start-dev.ps1` 即可 |
| `等待启动互斥量超时（… 锁名 Global\AragonRouter-dev-lock-…）` | 同一仓库还有另一个 `start-dev.ps1` / `stop-dev.ps1` 正在处理开发服务器（锁在 300 秒内没等到）。等它结束后重试；确认没有别的脚本在跑时可加大 `-LockTimeoutSeconds`，或先运行 `scripts\stop-dev.ps1` |
| `检测到 N 个未记录（不在 .dev-server.pid / .dev-server.port 里）的监听进程可能属于本仓库` | 上一次运行留下了孤儿 dev server（旧版本的并发启动、或进程树被打断后记录被删）。运行 `scripts\stop-dev.ps1`：它会扫描端口区间、确认归属后把这些进程一并结束，并打印每个 PID 的证据 |
| 停止后仍提示「扫描到端口 <n> 的监听者 PID … 跳过」 | 那个端口属于**别的**项目（没有归属证据：命令行不含本仓库路径），脚本故意不杀。要彻底安静可改用 `-ScanSpan 1` / `-NoPortScan`，或把该项目的服务挪到别的端口 |
| `DEV server 已停止` 但 `Get-NetTCPConnection` 还显示本仓库端口在监听 | 只可能发生在旧版本脚本上。新版 `stop-dev.ps1` 会扫描 3000–3049、结束未记录的归属 dev 进程，若仍有本仓库的监听者则以退出码 1 结束并打印 PID；先看退出码与「未记录的 dev 进程」日志，再 `netstat -ano \| findstr :<port>` 定位 |
| `test-api.ps1` 中途大量 `FAIL` 但端口仍然被释放 | 这是设计行为：断言失败不中断脚本，停机步骤照常执行，收尾还会打印「收尾停机完成：端口 … 已释放」；退出码仍是 1，按失败明细逐条处理 |
| `test-api.ps1` 打印 `FATAL 运行被中断` | 运行被致命错误打断（例如开了 `-AbortAfterStep` 自检钩子，或某个非断言环节抛异常）。finally 已执行停机并验证端口释放；退出码 1 |
| `收尾停机验证失败（服务可能仍在运行…）` | finally 调用了 `stop-dev.ps1` 但端口/运行期产物没清干净。按提示手动运行 `scripts\stop-dev.ps1`（必要时 `-PurgeLogs`），再用 `netstat -ano` 定位残留进程 |
| 停机打印 `停止过程中出现问题：- 端口 <n> 仍在监听，未能释放` | 该端口上仍有**本仓库**的 dev 进程在监听，或归属无法判定（读不到命令行）。脚本已尝试 `taskkill /PID /T /F` 与区间扫描；按提示用 `netstat -ano \| findstr :<port>` 取 PID 后手动结束。脚本不会对没有归属证据的进程动手 |
| 停机打印 `复查：端口 <n> 的监听者不属于本仓库，已跳过` | 收尾复查发现端口被别人的程序占用（另一个项目的 `next start` 等）。这是报告而非失败，退出码仍为 0；要彻底安静请把该程序挪到别的端口 |
| 登录返回 `400 password is required` / `401 invalid password` | 口令与 `.env.local` 里存的不一致，或该口令不满足强度要求（< 12 字符 / 含 `#` `"` 等）。删掉 `.env.local` 后重新运行 `scripts\start-dev.ps1`，用横幅里打印的新口令登录；连续失败会触发限流，等一分钟再试 |
| 口令正确却一直 `401`，且脚本提示「这个实例不接受当前 .env.local 里的 ADMIN_PASSWORD」 | 跑着的 dev server 是用旧环境启动的：从测试运行器 / CI 继承的 `NODE_ENV=test` 会让 Next.js **跳过 `.env.local`**（`@next/env` 在 test 环境不加载该文件），管理口令因此为空或为旧值。`scripts\start-dev.ps1` 现在会清掉继承的 `NODE_ENV` 与 `ADMIN_PASSWORD`/`SESSION_SECRET`/`ENCRYPTION_KEY`/`DATABASE_PATH` 并打印「已忽略从父进程继承的变量」，按提示 `stop-dev.ps1` 后重启即可 |
| 登录后接口仍 `401 unauthorized` | Cookie 未带上：确认用 `-b cookies.txt` 或浏览器已登录；`COOKIE_SECURE=1` 时纯 HTTP 访问不会生效 |
| `SESSION_SECRET is not set` / `must be at least 32 characters` | 只有遗留校验器 `getSessionSecret()` 会抛这个错（已无生产调用方：会话是 `user_sessions` 行，不再签名）。补齐 32+ 字符即可，或直接忽略该变量 |
| `ENCRYPTION_KEY must be exactly 64 hex characters` | 换成 64 位十六进制；注意全零样例等于没有加密 |
| 转发 `503 no enabled <protocol> provider is configured` | 去 `/console/providers` 新建并启用对应协议的 provider |
| 转发 `503 route "<对外名>" has no usable <protocol> target` | 这条路由在该协议下没有可用目标：目标被关掉、其 provider 被停用/删除，或它属于**另一种协议**。在 `/console/routes` 打开该路由点 `Preview`（可切协议）逐条看 `reason` 与 `message` |
| 试运行报 `400 protocol must be 'anthropic' or 'openai'` | `?protocol=` 只接受这两个值；省略时描述池子里第一个目标的协议 |
| `400 publicModelId "x" is already in use` | 对外模型名**唯一性**不区分大小写：换一个名字，或先删除旧路由（重复大小写也算重名） |
| `400 publicModelId cannot be changed after a route is created` | 对外模型名不可改：新建一条新名字的路由，再把客户端切过去 |
| `400 targets[0].providerId is an unknown provider` | 目标必须指向**已存在**的 provider：先去 `/console/providers` 建上游，再把它加进池子 |
| `/api/v1/models` 里看不到刚建的路由 | 三个开关都要过：路由 `enabled`、目录行 `enabled`（`PATCH /api/admin/models/[id]`）与 Key 的档位授权；路由创建时会自动写目录行并三档全开，但如果曾被关掉就要重新打开 |
| 客户端拿到的 `model` 仍是上游真名 | 只有**命中路由**的请求才回写。检查 `body.model` 是否与对外名**逐字**相同（唯一性不区分大小写，匹配是精确比较），以及该路由是否 `enabled` |
| 转发 `500 provider "x" cannot be used: …` | 更换过 `ENCRYPTION_KEY`，旧密文无法解密：在控制台重新保存该 provider 的上游 Key |
| 转发 `502 upstream request failed: …` | 上游不可达 / BaseURL 写错 / 需要代理；先用 provider 的「测试连通性」定位 |
| 转发 `504 upstream request timed out` | 上游过慢或被网络拦截；可调大 `RELAY_TIMEOUT_MS` |
| 请求 `413 request body is too large` | 请求体超过 `MAX_REQUEST_BODY_BYTES`（默认 32 MiB），按需调大 |
| 日志/统计看不到数据 | 只统计真实转发请求；`stats` 按区间过滤，刚建立的 Key 用 `?range=24h` 查看 |
| 想清空全部数据 | 停服后删除 `data/` 目录，再启动（DDL 自动重建） |
| PowerShell 报「无法加载文件…未数字签名」 | 用 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\xxx.ps1` 运行 |

---

## 11. 安全说明

- 上游凭证以 AES-256-GCM 加密存 SQLite，接口只返回 `maskedKey`（如 `sk-a…a1b2`）；
- 入站凭证（`authorization`、`x-api-key`、`cookie`）在下发上游前被剥离，上游错误体
  回传前按已知密钥脱敏，避免运维凭证泄漏给低权限客户端；
- 会话是**数据库行会话**（`user_sessions`，`src/lib/sessions.ts`）：Cookie `aragon_session`
  的值是不透明 `<sessionId>.<secret>`，库里只保存 `sha256(secret)`，因此拿到 SQLite 文件也无法
  重放成本次登录；Cookie 带 `HttpOnly`、`SameSite=Lax`、`Path=/`，TTL 7 天，`COOKIE_SECURE=1`
  时再加 `Secure`。口令用常量时间比较，失败登录按 IP 指纹限流，改密或吊销后旧会话立即失效
  （按设备吊销就是给对应的 `user_sessions` 行写 `revoked_at`）；`SESSION_SECRET` 不再参与
  会话，属遗留配置项；
- 请求体与缓冲响应都有硬上限，防止单个低权限 Key 或恶意上游耗尽内存；
- 模型路由的管理端接口（`/api/admin/model-routes/**`）只回 provider 的**标签与协议**，从不回显
  上游凭证或 `base_url`；试运行也不联网、不写状态，因此它不是一条新的外泄面；
  `.env.local`、`data/`、`.dev-logs/` 与运行期 PID/端口文件均在 `.gitignore` 中。

---

## 12. 品牌资源与图标流水线

品牌美术全部从**一张母版**出发，由 `design/build-brand-assets.py` 离线生成，仓库里没有任何外链
图片或构建期的网络依赖。它的完整说明（资产清单、生成通道的取舍、流水线原理与数值阈值）在
[`design/README.md`](design/README.md)，本节只讲「产物在哪、怎么重新生成」。

脚本把画面投影到 C10 双色（`#121212` 底板 → `#3ecf8e` 品牌绿）再逐级下采样，因此图标里的绿与
控制台的强调色是同一个色值。同一张母版派生出下面这些产物：

| 文件 | 尺寸 | 用途 |
| --- | --- | --- |
| `public/brand-mark.png` | 512×512 | 页面内品牌标识的稳定 `src` 锚点 |
| `public/brand/brand-mark-256.png` | 256×256 | `srcSet` 的小档（12–40px 的 UI 尺寸） |
| `public/brand/brand-mark-1024.png` | 1024×1024 | `srcSet` 的大档（高分屏与首屏大图） |
| `public/brand/brand-mark-64.png` | 64×64 | 更小的 chrome（面板图标等） |
| `public/brand/brand-mark-on-light.png` | 512×512 | 亮色主题的透明底板版本 |
| `public/brand/wordmark.svg` | 矢量 | 文字标，暗底墨色 `#f5f5f5` |
| `public/brand/wordmark-on-light.svg` | 矢量 | 同一组路径，亮底墨色 `#121212` |
| `public/brand/lockup.svg` | 矢量 | 图形标 + 文字标的横向组合（路径从**已发布的 512 图标**描出） |
| `src/app/icon.png` | 256×256 | 浏览器标签页 favicon（Next.js 文件约定自动注入 `<link rel="icon">`） |
| `src/app/apple-icon.png` | 180×180 | iOS 主屏图标（`<link rel="apple-touch-icon" sizes="180x180">`） |

`BrandMark` 只消费这些文件（`src` / `srcSet` / 亮色切换 / 可选文字标），不 import `next/image`，
也不在运行时做任何图像处理。

落地页的主视觉与收尾色带走同一套纪律，但由另一个脚本产出：`design/build-landing-assets.py` 从
`design/ai/landing-hero.png`（2400×1500）、`design/ai/landing-loop.png`（1200×800）与
`design/ai/unsplash-closing-band.jpg` 生成 `public/landing/` 下的七个位图（尺寸、体积、色线与四角
对缝的数值契约见 §19 与 `public/landing/CREDITS.md`）。两张插图是 codex CLI 内置生图工具画出来的，
照片是从 Unsplash 下载后入库的 —— 运行时不访问任何第三方，落地页上的每张图都在仓库里。

### 生成通道与重新生成

母版 `design/ai/codex-fork.png` 是**随仓库提交**的，所以一次全新的 clone 在**完全离线**的情况下
就能重建全部资产。`design/README.md` 记录了三条通道的取舍（codex CLI 的 `image_generation` 工具
→ 实际使用；阿里云 MaaS `qwen-image-3.0-pro` → 有 `MAAS_API_KEY` 时的备选；纯 Python 几何绘制
`--channel geometric` → 无网无 key 也能跑的兜底）。

```bash
python design/build-brand-assets.py               # 重建全部产物（离线，唯一写盘者）
python design/build-brand-assets.py --check-only  # 只校验磁盘上的文件，不写盘
python design/build-brand-assets.py --report      # 追加 16px 可读性诊断
python design/build-brand-assets.py --master design/ai/<新母版>.png   # 换一版美术母版
python design/build-brand-assets.py --channel geometric   # 跳过母版，直接用几何通道
```

脚本写完文件后会自己跑一遍资产契约的全部数值规则（正方形、8bit 真彩、非交错、四角与边中点恰好
`#121212`、所有像素都在 `#121212`→`#3ecf8e` 线段 12 个单位内、峰值绿度 ≥ 135、水平居中偏差 < 6%、
留白 > 5%、16px 可读性、每个 SVG 都是合法 XML），任一条不满足就以非零退出码结束。同一批规则在
`tests/unit/brand-assets.test.ts` 里被独立断言一遍，`tests/unit/brand-wire.test.ts` 再钉住
`BrandMark` 的 `srcSet`、亮色切换与尺寸钳制 —— 一次回归必须同时骗过脚本和两份测试才能发版。

`--check-only` 还会把描出来的矢量路径重新栅格化并与 512 图标比对，IoU 低于 90% 即失败（当前
98.8%），所以 lockup 与位图图标不会各走各的。

`design/` 下另有 `score-logos.py`（按覆盖率/完整度/对称/居中/留白打分排序候选）、
`contact-sheet.py`（拼对比图）、`inspect-logo.py`（出血/主色板/包围盒/居中自检），以及
`preview-ascii.py` / `preview-svg.py` 两个把掩膜或矢量路径渲成终端 ASCII 的肉眼检查工具 ——
流水线是跑在无头环境里的，「16px 之下还是一个形状吗」这类问题统计量答不了。生成用的端点与 Key
放在 `design/.env`，该文件被 `.gitignore` 覆盖，不会进仓库。

---

## 13. 已知限制

> **订阅与支付的限制**集中写在 [§18.6.1](#1861-软上限与已知局限)：Token 额度是事后计量的软上限、RPM 窗口在进程内存里、真实 ZPay 未经真实商户账号联调（真实环境待验证）、不做自动续费 / 真实退款 / 发票。

诚实划界：下面是当前实现**明确不做**或**覆盖不到**的部分。按现状规划使用方式，不要指望它们。

> 编号说明：本轮新增了「[9. 模型路由](#9-模型路由虚拟模型--聚合模型)」一章，本章因此从上一版的
> §12 顺延为 §13。上一版这一章曾把「模型名映射 / 别名」列为不做项，那条声明已经**失效并被删除** ——
> 模型路由提供的正是「对外模型名 → 上游真实模型名」的映射。仍然成立、也仍然不做的是**跨协议互转**。
> 下面列的是现在的真相。

### 测试覆盖的边界

| 限制 | 现状 | 影响与做法 |
| --- | --- | --- |
| `tests/ui/**` 与 `tests/users-admin-ui/**` 不在 `npx vitest run` 的 include 里 | 根 `vitest.config.ts` 的 include 只有 `tests/unit/**/*.test.ts`，所以 `npm test` **不会**执行 `tests/ui/**`（含 `.tsx`）、`tests/users-admin-ui/**` 与 `tests/integration/**` | 改了控制台请显式跑 `npx vitest run --config tests/ui/vitest.config.ts`（它的 include 已同时覆盖 `tests/ui/**` 与 `tests/users-admin-ui/**`）；改了转发/脚本请跑 `npx vitest run --config tests/integration/vitest.config.ts`。`npm test` 全绿**不等于** UI 与脚本回归通过 |
| 端到端链路由 `scripts/test-api.ps1` 承担 | 它要真实起 dev server、真实端口、真实进程树，还要拉起桩上游，因此**不在** `npm test` 里，只能手工运行 | 改动转发逻辑前后运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-api.ps1`，以退出码与 `PASS`/`FAIL` 明细为准。它完全离线，但要占端口与那把命名互斥量，且首次运行受冷编译影响（见「故障排查」） |
| 上游真实连通性需人工确认 | 桩上游只验证协议形状、鉴权与凭证注入/剥离，**不校验**真实上游：Key 是否有效、模型名是否存在、网络是否可达，都不在自动化覆盖范围内 | 在控制台「Provider」页对每个 provider 点「Test」（等价于 `POST /api/admin/providers/<id>/test`，5 秒超时探测 `/v1/models`）手工确认；接真实上游前这一步不能省 |

### 运行时与产品边界

- **单租户、无通用操作人审计**（例外：凭证池的事件时间线会记录动作人，见 §6.10，只覆盖凭证）：账号体系是单实例单租户；`request_logs` 不记录操作人（没有审计
  日志），因此「谁改了这条路由 / 谁吊销了这个 Key」查不到；客户端 Key **可以**归属账号
  （`api_keys.owner_user_id`，系统的自动 Key 为 `NULL`），归属决定它的档位上限，但日志仍按
  Key 归属而不是按「本次是谁点的」记账；`ADMIN_PASSWORD` 只在 `users` 表还没有 admin 行时生效，
  此后以库内记录为准（改它不会改口令）；
- **不做协议互转**：provider 行上的 `protocol` 决定上游路径，OpenAI 形状的请求不会被翻译成
  Anthropic 形状（反之亦然）；模型路由也一样 —— **目标必须与入站端点同协议**，跨协议的池成员
  在选路时被排除（原因 `protocol_mismatch`）。路由做的是「名字映射 + 多上游聚合」，不是协议网关；
- **路由状态是单实例的**：健康计数、冷却与轮转游标都存在同一个 SQLite 文件里，语义默认「一个
  实例独占一份数据」。多实例共享同一份数据不在支持范围内（见下一条），所以冷却也不会跨进程协商；
- **冷却只是排序，不是熔断**：没有「连续失败 N 次后彻底摘下目标」的开关，也没有半开探测；
  冷却中的目标在健康目标全灭时仍会被尝试 —— 这是刻意的，代价是一次故障期间可能多打几次失败的上游；
- **单机单进程**：数据层是 `node:sqlite` 本地单文件（WAL），启停互斥量是按仓库路径派生的 Windows 命名 Mutex，因此不支持多机/多实例共享同一份数据，也不适合水平扩展；
- **无 Mock 模式**：没有可用 provider 时转发直接返回结构化错误 JSON，不会伪造成功响应；
- **启停脚本仅 Windows PowerShell**：`scripts/*.ps1` 依赖 Windows 的进程/端口内核对象，Linux/macOS 上请自行 `npm run dev -- -p <port> -H 127.0.0.1` 并用 `curl` 等工具验证。
- **出网只回答"从哪个节点出去"**：不做规则分流 / DNS 拦截 / 广告屏蔽，也不做多机场带宽叠加（一个请求只走一个节点）；不在网关里实现代理协议，订阅永不转发给客户端。完整清单见 [14. 机场节点池与出网 Egress](#14-机场节点池与出网-egress)。

---

## 14. 机场节点池与出网 Egress

出网（egress）回答的是「这次上游调用从**哪个网络位置**出去」。凭证池（§6.9）决定用哪把 Key，
模型路由（§9）决定用哪个上游模型，两者都没有回答出口在哪 —— 而对国内/受限网络下的上游
（Anthropic、OpenAI 及各类中转）来说，这恰恰是可用性的第一瓶颈：同一把 Key 从机房 IP 调用会被
风控或直接超时，从机场节点调用则一切正常。

本节引入 **Airport Egress Pool（机场节点池）**：管理员粘贴一条机场订阅链接，网关抓取、解析、
去重并落库成一棵「机场 → 节点」的树；节点带健康、延迟、冷却与最近检查时间，可手动或定期体检；
转发时**每次上游调用**从健康节点里取一个出口，与密钥轮动正交 —— 于是一个客户端请求的第一次调用
从香港 01 出去、第二次调用从日本 02 出去是默认行为，而不是把所有请求都压在服务器 IP 上。

### 14.1 做什么、不做什么

做：

- **订阅导入**：整段 base64 / 换行分享链接 / Clash YAML 三种正文形态；`vless`（含 `security=reality`
  + `flow=xtls-rprx-vision`）、`vmess`、`trojan`、`ss`、`hysteria2`、`tuic` 六种分享链接，外加手工
  添加的 `socks5` / `http` 节点；
- **去重与清洗**：按端点指纹（协议 + `server:port` + 凭据段 + 传输参数，不含名字）去重，同一台机器
  不会变成两个节点；「剩余流量：364.71 GB」「套餐到期：…」这类信息型伪节点直接跳过并计入 `skipped`；
- **节点健康**：`ok` / `degraded` / `failing` / `unsupported` / `unknown` 五档，冷却阶梯、延迟、
  最后检查时间；单节点测试、整机场测速（带时间预算）、定期巡检；
- **按 provider 绑定出网**：`direct`（服务器 IP，默认）或 `airport`（从机场池里选），策略
  `failover` / `round-robin` / `random`，可 `pinnedNodeId` 钉住一个节点，可显式允许「池子全空时回落
  直连」；
- **观测**：一次客户端请求的每次上游调用用了哪个节点，落在 `request_logs` 的 `egress_airport_id` /
  `egress_node_id` / `egress_node_name` / `egress_attempts` 四列（**仅 admin DTO 携带**，`/api/me/logs`
  不返回）；日志页多一列 "Egress"，可按机场过滤；机场列表每一行自带健康汇总
  （`summary.healthy / degraded / failing / unsupported / cooling`），`healthy = 0` 且 `nodes > 0`
  的机场在表里直接显示为「没有可用节点」，出网引擎卡则说明缺的是哪个引擎。**不做**独立
  `egressAlerts` 横幅（原计划的 §3.10 项，见 §14.9）——同一份信息在机场行里已经可读，再加一条
  横幅只会重复。

不做（完整清单见 §14.9 与 §13）：

- 不做规则分流 / DNS 拦截 / 广告屏蔽 —— 网关只需要「这一请求从哪个节点出去」；
- 不做多机场带宽叠加或链路聚合 —— 一个请求只走一个节点；
- 不在网关里实现代理协议（见下面的两个引擎）；
- **不把订阅转发给客户端** —— 网关是服务端，`ar-` Key 持有者永远不知道出口 IP；
- 不做订阅的自动续订/商业化动作，只做只读同步；
- **不做**独立的 `egressAlerts` 横幅（原设计 §3.10 的可选观察项）：机场行的健康汇总已经表达同一件事。

### 14.2 两个出网引擎（先读这段，它是本功能最重要的一次取舍）

Node.js 无法手写 `vless-reality` 或 `hysteria2`（前者要完整 TLS + REALITY + XTLS，后者是 QUIC），
而本仓库的原则是「不为一个可选能力新增运行时依赖」（`package.json` 只有 6 个运行时依赖，连 HTTP
客户端都是 `node:https` 手写）。因此出网拆成两个引擎，共享同一张节点表、同一套健康/冷却/轮动脉络，
对上层转发代码、日志列与控制台界面完全透明（协议→内核字段的映射由
`tests/unit/egress-core/config.test.ts` 逐协议断言；**真机拨号未在本环境验收**，见 §14.9）：

| 引擎 | 覆盖协议 | 怎么实现 | 依赖 |
| --- | --- | --- | --- |
| `builtin`（内置拨号器） | `socks5`、`http`（`https` 目标走 `CONNECT`） | `node:net` + `node:tls` + 自建 `Agent.createConnection` + `node:http(s).request` | **零新增依赖** |
| `core`（外部内核） | 订阅里的**全部**协议：`vless`(reality)、`hysteria2`、`vmess`、`trojan`、`ss`、`tuic` | 网关生成 mihomo（Clash.Meta）配置、监督子进程、用 Clash RESTful API 选节点，再经内核的本地 SOCKS 入站拨号 | 需要运维自备 `mihomo` 可执行文件；**可选能力** |

`builtin` 的默认可用性就是它的价值：只要有一条自建 `socks5` / `http` 节点，装好就能用，不需要任何
外部二进制。

> ⚠️ **诚实边界（`core` 可以整项后置）**：`core` 是工作包 WP-7，按设计文档 §11 的砍序**可以整项延后**。
> 内核未启用（`AIRPORT_CORE=none`，默认）或未运行时，网关只能服务 `socks5` / `http` 节点；`vless` /
> `vmess` / `trojan` / `ss` / `hysteria2` / `tuic` 节点一律是 **`unsupported`** —— 面板会写
> `needs the core engine`，它们**不会被标成 `failing`**（节点没坏，是引擎没跑），也**不会**被选进
> 轮动顺序。示例机场 100% 是 vless-reality/hysteria2，所以在那种订阅上做端到端验收**必须先装 core**。
> 没有 core 时，本节其余部分（导入、去重、健康、绑定、观测）照常工作，只是可选节点集合变小。

### 14.3 环境变量（18 条）

全部可选。一条都不设时，出网是「直连」，行为与没有本功能时逐字节一致。源码是唯一真相：
`src/lib/env.ts` 末尾的 `C-EGRESS` 段；模板见 `.env.example`。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `AIRPORT_SYNC_ENABLED` | `on` | 订阅定期同步总开关。`off` 时只剩手动「Sync now」 |
| `AIRPORT_PATROL` | `on` | 节点定期体检总开关。`off` 时只跳过 egress 这一段，**凭证巡检与池告警照常运行**（`shouldStartPatrol()` 是「任一开启即启动」，不是「与」） |
| `AIRPORT_PATROL_BATCH` | `12` | 每拍最多体检几个节点（1–50） |
| `AIRPORT_PATROL_CONCURRENCY` | `4` | 体检并发（1–16） |
| `AIRPORT_PATROL_BUDGET_MS` | `25000` | 一拍体检的墙钟预算（1000–120000），必须明显小于 60 秒心跳；没做完的留给下一拍 |
| `AIRPORT_PROBE_URL` | `https://www.gstatic.com/generate_204` | 体检目标。只接受 `http`/`https`（它会进一次请求，`file:`/`data:` 会让体检变成读本地文件）；core 的 `delay` 探测用同一个 |
| `AIRPORT_PROBE_TIMEOUT_MS` | `8000` | 单次体检超时（500–60000） |
| `AIRPORT_SLOW_MS` | `1500` | 成功但慢于此值的节点标 `degraded`（100–60000） |
| `AIRPORT_SYNC_TIMEOUT_MS` | `15000` | 订阅抓取超时（1000–300000） |
| `AIRPORT_SUBSCRIPTION_MAX_BYTES` | `2097152` | 订阅响应体硬上限（1024–64 MiB）。增量读取，无限流也涨不爆内存 |
| `AIRPORT_ALLOW_PRIVATE` | `0` | `1`/`true` 时允许订阅与节点指向私网/回环（自建面板场景）。`169.254/16`（含云元数据）与 `fe80::/10` 永远拒绝 |
| `AIRPORT_MAX_NODE_ATTEMPTS` | `2` | 一次上游调用内最多换几个节点（1–4）。它与 `RELAY_MAX_UPSTREAM_ATTEMPTS` 相乘，是「一次请求最多打几次上游」的放大器 |
| `AIRPORT_CORE` | `none` | `none` / `mihomo`：是否启用外部内核 |
| `AIRPORT_CORE_BIN` | 空 | mihomo 可执行文件绝对路径；空则从 `PATH` 探测 |
| `AIRPORT_CORE_WORK_DIR` | `<数据库同级>/egress`（默认部署即 `data/egress`） | 内核工作目录（生成的配置、缓存）。相对路径按项目根目录解析，与 `DATABASE_PATH` 同口径 |
| `AIRPORT_CORE_API_PORT` | `19090` | Clash API 端口（1024–65000），只绑 `127.0.0.1` 并带随机 secret；lane 端口跟在它后面：`+1 … +AIRPORT_CORE_LANES` |
| `AIRPORT_CORE_LANES` | `4` | 内核并发出口数（1–8）。一个 lane = 一个 `select` 组 + 一个 `mixed` listener，所以它**同时是「同时走不同节点」的上限** |
| `AIRPORT_PRUNE_MISSING` | `mark` | 订阅里消失的节点：`mark`（保留行、`enabled=0` + `missing_since`）或 `delete`（硬删） |

`node:sqlite` 的旧库启动时会自动补 6 张表（`airports`、`airport_nodes`、`airport_sync_runs`、
`airport_cursor`、`provider_egress`、`provider_egress_airports`）与 `request_logs` 的 4 列，无需手工迁移；
`airports` 表含加密的订阅 URL，换 `ENCRYPTION_KEY` 必须走 §6.12 的轮换脚本（两个新加密列已登记在
`SEALED_COLUMNS`）。

### 14.4 端点表

全部走 `withAdmin`：游客 `401 unauthorized`、`member` `403 forbidden`，且守卫在任何路由代码之前执行 ——
两种拒绝都**不含任何节点字段**（不泄露存在性，也不泄露出口拓扑）。响应里永远没有订阅 URL 明文与节点
凭据明文（只有掩码 `subscriptionUrlHint` / `credentialHint`）。统一信封 `{data}` / `{data, nextCursor}` /
`{error:{message}}`；时间戳是 ISO 字符串；列表 `limit` 默认 50、上限 200，游标是 `"<created_at>|<id>"`。

**机场 `airports`（控制台 `/console/airports`）**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/airports` | `?search=&enabled=&limit=&cursor=` → 每项带 `summary:{nodes,healthy,degraded,failing,unsupported,cooling}` |
| `POST` | `/api/admin/airports` | `{name, subscriptionUrl, autoSync?, syncIntervalMin?, enabled?, syncNow?}` → `201 {data:{airport, sync?}}`；`syncNow` 时附带首次同步报告 |
| `GET` | `/api/admin/airports/[id]` | 单个机场（含流量与到期快照） |
| `PATCH` | `/api/admin/airports/[id]` | 任意子集 `{name, subscriptionUrl, enabled, autoSync, syncIntervalMin}`；**省略 `subscriptionUrl` 即保留原值**（与 provider 的 `apiKey` 同款约定）；`syncIntervalMin` 范围 15–10080（默认 360） |
| `DELETE` | `/api/admin/airports/[id]` | `204`：节点级联删除，provider 上的绑定同时清理 |
| `POST` | `/api/admin/airports/[id]/sync` | `{dryRun?}` → `SyncReport`；`dryRun` 不写节点但留一条 run 记录 |
| `GET` | `/api/admin/airports/[id]/runs` | `?limit=` → 同步历史（新到旧，只有计数） |
| `GET` | `/api/admin/airports/[id]/nodes` | `?search=&health=&protocol=&enabled=&limit=&cursor=` |
| `POST` | `/api/admin/airports/[id]/nodes` | 手工加一条节点（`source='manual'`），同步时**不动**它 |
| `POST` | `/api/admin/airports/[id]/test` | 整机场测速：`{limit?, onlyEnabled?, onlyUnhealthy?, budgetMs?}`（`budgetMs` 默认 20000、上限 30000）；到点即返回 `truncated:true` + 剩余条数 `pending`，不抛错 |
| `GET` | `/api/admin/airports/[id]/egress-preview?providerId=` | 这一秒会按什么顺序试哪些节点、被排除的按原因计数（`ordered` / `excluded` / `allowDirectFallback`），**零副作用** |

**节点 `nodes`**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/nodes/[nodeId]` | 单个节点（含 `engine`、`health`、`lastError`） |
| `PATCH` | `/api/admin/nodes/[nodeId]` | `{name?, enabled?, note?, position?}`；改 `enabled`/删节点会精确失效该节点的代理连接并重载 core 配置 |
| `DELETE` | `/api/admin/nodes/[nodeId]` | `204` |
| `POST` | `/api/admin/nodes/[nodeId]/test` | 单节点测速 → `{ok, latencyMs, health, message, checkedAt}`；同一节点在途再测 `409` |
| `POST` | `/api/admin/nodes/bulk` | `{action:'enable'\|'disable'\|'delete', ids}`（≤ 500，超限 `400`） |
| `GET` | `/api/admin/nodes/ids` | 与节点列表同款筛选，返回 `{ids, total, truncated}`（给「选中全部匹配项」用） |

**出网引擎与绑定 `egress`**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/egress/status` | `{engine, core:{enabled,running,version,binPath,pid,startedAt,restarts,lastError,lanes[]}, builtin:{protocols}, probe:{url,timeoutMs}, nodes:{total,supported,unsupported}}` |
| `POST` | `/api/admin/egress/restart` | `{reason?}` → 重启内核并返回同一份状态；未启用 core 时 `409 egress core is not enabled` |
| `GET` | `/api/admin/providers/[id]/egress` | 这个 provider 的出网配置：`{mode, strategy, airports[], pinnedNodeId, allowDirectFallback}` |
| `PUT` | `/api/admin/providers/[id]/egress` | `{mode, strategy?, airportIds?, pinnedNodeId?, allowDirectFallback?}`；`mode='airport'` 时 `airportIds` 必须非空且全部存在，否则 `400` |

失败语义（与既有接口一致的部分不重复）：订阅抓取失败 `502 subscription fetch failed: <已脱敏原因>`
（上游问题，不是网关 bug）；格式无法识别 `400 unrecognized subscription format`；机场重名
`400 an airport with that name already exists`（唯一性**不区分大小写**）；同一机场已有同步在跑
`409 a sync for this airport is already running`；协议当前引擎不支持时创建/导入**成功**（标
`unsupported`），不报错 —— 订阅里混着协议是常态。

> 与 `/api/v1` 的关系：**完全不变**。客户端协议、鉴权、模型列表、错误信封、SSE 分帧全都不动；出网只
> 影响「上游请求从哪个 socket 出去」，对客户端不可观测（除了延迟与可用性变好）。

### 14.5 手工验收（PowerShell，对应设计文档 §9.3）

先按 §5 起服务、按 §6.1 拿到管理员会话。下面的 `$jar` 就是那份 Cookie。

```powershell
# 1) 准备：管理员登录（口令见启动横幅）
$base = "http://127.0.0.1:3000"
$jar = New-Object Microsoft.PowerShell.Commands.WebRequestSession
Invoke-RestMethod -Method POST "$base/api/admin/session" -WebSession $jar `
  -ContentType 'application/json' -Body '{"username":"admin","password":"<ADMIN_PASSWORD>"}'

# 2) 建机场并立刻同步（真订阅；syncIntervalMin 默认 360 分钟）
$body = @{ name='demo'; subscriptionUrl='https://<机场域名>/<路径>?token=<token>'; syncNow=$true } |
        ConvertTo-Json
$airport = (Invoke-RestMethod -Method POST "$base/api/admin/airports" -WebSession $jar `
            -ContentType 'application/json' -Body $body).data.airport
$airport.id

# 3) 节点与健康：数量、徽标、协议分布
(Invoke-RestMethod "$base/api/admin/airports/$($airport.id)/nodes" -WebSession $jar).data |
  Group-Object protocol | Select-Object Name, Count

# 4) 整机场测速（需要 core；limit 只是为了让输出短一点）
Invoke-RestMethod -Method POST "$base/api/admin/airports/$($airport.id)/test" -WebSession $jar `
  -ContentType 'application/json' -Body '{"limit":8}'

# 5) 绑定到 provider：从这一刻起它的上游调用走机场，不回落直连
Invoke-RestMethod -Method PUT "$base/api/admin/providers/<providerId>/egress" -WebSession $jar `
  -ContentType 'application/json' `
  -Body (@{ mode='airport'; strategy='round-robin'; airportIds=@($airport.id) } | ConvertTo-Json)

# 6) 发一次真实转发，再读日志里的出口列
Invoke-RestMethod -Method POST "$base/api/v1/messages" -Headers @{ 'x-api-key'='ar-…' } `
  -ContentType 'application/json' `
  -Body '{"model":"claude-3-5-sonnet","max_tokens":8,"messages":[{"role":"user","content":"hi"}]}'
(Invoke-RestMethod "$base/api/admin/logs?limit=1" -WebSession $jar).data[0] |
  Select-Object egressNodeName, egressAirportId, egressAttempts
```

在 cmd 里用 `curl` 等价：

```cmd
curl -s -X PUT http://127.0.0.1:3000/api/admin/providers/<providerId>/egress ^
  -b cookies.txt -H "content-type: application/json" ^
  -d "{\"mode\":\"airport\",\"strategy\":\"round-robin\",\"airportIds\":[\"<airportId>\"]}"

curl -s http://127.0.0.1:3000/api/admin/logs?limit=1 -b cookies.txt
```

判定标准（对应设计文档 AC）：`egressNodeName` 非空且是**节点名**（不是服务器 IP）；连续发几次请求、
或让凭证池换 Key 时，同一时间窗内应出现**不同**的 `egressNodeName`；全部节点失联且没开
`allowDirectFallback` 时，客户端拿到 `503 no healthy egress node for provider "<id>"`（`code: no_egress_node`），
且日志的 `egress_attempts` 大于 0。

### 14.6 怎么确认出口不是服务器 IP

「返回 200」不等于「走的是节点」—— 服务器 IP 直连也能返回 200。唯一可信的验证是**看出口 IP**：

1. 在节点表里挑一个 `health=ok` 的节点，用 `/api/admin/airports/<id>/egress-preview?providerId=<id>`
   确认它排在计划里（或直接用 `pinnedNodeId` 钉住它）；
2. 新建一个只用于核验的 provider，`baseUrl` 指向会回显来源 IP 的服务（例如 `https://api.ipify.org`
   之类的 echo-IP 端点），把它绑到同一个机场；
3. 通过网关向它发一次请求，记下回显 IP；与 `curl https://api.ipify.org`（直连，即服务器 IP）比对 ——
   **两者必须不同**；
4. 再把这个「核验 provider」删掉或改回 `mode='direct'`，避免它留在池子里被客户端调用。

如果两者相同（或回显的是机场自己的地址），说明出网没生效：检查 provider 的 `mode` 是否真是
`airport`、`allowDirectFallback` 是否把请求落回了直连、以及该节点的 `engine` 是不是 `unsupported`。

### 14.7 巡检与间隔（每次体检都是一次真实连接）

- 体检会**消耗机场流量**，也会被机场风控看见：每拍默认只查 12 个节点、并发 4、墙钟预算 25 秒，
  并且优先查「最久没查过」和「`failing` 且冷却已过」两类；没查完的留给下一拍，不会无限膨胀。
- **建议把每台机场的同步间隔设在 ≥ 5 分钟**（`syncIntervalMin` 下限 15，默认 360 = 6 小时），
  体检频率由 60 秒心跳与本节的 `AIRPORT_PATROL_*` 共同决定 —— 节点多的机场请调小
  `AIRPORT_PATROL_BATCH` 或直接 `AIRPORT_PATROL=off`（手动「Test」仍然可用）。
- 同步与体检共用 60 秒心跳，但**与凭证巡检、池告警互不占用**：`AIRPORT_PATROL=off` 只跳过 egress
  这一段，`CREDENTIAL_PATROL=off` 也不会影响节点体检。
- 同一机场并发同步返回 `409`（不排队、不合并）；同步明细（哪些节点新增/更新/跳过）**只在当次响应里**
  提供，`airport_sync_runs` 只落计数 —— 需要留痕请在页面上把报告存下来。

### 14.8 Troubleshooting

| 你看到的 | 通常是 | 怎么处理 |
| --- | --- | --- |
| 引擎卡片 `running: false`，`lastError` 有值 | core 没起来：`AIRPORT_CORE_BIN` 路径错 / 不可执行 / 架构不符，或 `AIRPORT_CORE` 还是 `none` | 先看 `GET /api/admin/egress/status` 的 `binPath` 与 `lastError`；手工跑 `mihomo -t -f <workDir>/config.yaml` 校验生成的配置；确认 `AIRPORT_CORE=mihomo` 后 `POST /api/admin/egress/restart`。连续崩溃 6 次后内核进入 `running:false`，core 节点转为 `unsupported`（不是 `failing`） |
| 启动失败并提示端口被占用 | `AIRPORT_CORE_API_PORT`（默认 **19090**）以及紧随其后的 `AIRPORT_CORE_LANES` 个端口（默认 **19091–19094**）必须全部空闲 | 换一个 `AIRPORT_CORE_API_PORT`，或把 `AIRPORT_CORE_LANES` 调小（1–8）。这些端口只绑 `127.0.0.1`，占用多半来自上一次没清理干净的 mihomo 或另一个代理客户端 |
| 节点显示 `unsupported` | 当前引擎不支持该协议：`AIRPORT_CORE=none` 时的 `vless`/`hysteria2`/`vmess`/`trojan`/`ss`/`tuic`，或 core 没在跑 | 装 core 并重启（§14.2）。**不要**当成故障：`unsupported` 不是 `failing`，它不进轮动、不带冷却，启用 core 后一次成功探测就会回到 `ok` |
| 节点显示 `failing` | 真的拨不通：节点过期、机场换了端口、凭据错、网络被拦 | 单节点 `POST /api/admin/nodes/{id}/test` 看 `message`；`lastError` 会写明是 DNS、握手还是 SOCKS5 应答码。冷却阶梯是 60 秒 → 5 分钟 → 15 分钟封顶，一次成功即清零 |
| 客户端 `503 no healthy egress node for provider "<id>"` | 池子里没有可拨号的节点，且**没有**允许回落直连（默认就不允许） | 这是刻意行为：静默回落会破坏「不要用服务器 IP」的诉求。用 `GET /api/admin/airports/<id>/egress-preview?providerId=<id>` 看 `excluded` 里每条原因（`node_disabled` / `airport_disabled` / `protocol_unsupported` / `core_unavailable` / `no_nodes` / `pinned_node_missing`），修好节点、或临时把 `allowDirectFallback` 打开 |
| 台账里 `egressAttempts > 1` 但都失败 | `AIRPORT_MAX_NODE_ATTEMPTS` 允许换节点，两次都不通 | 这是设计行为（保证「整池冷却时仍能试」）；节点坏了就修/停用，别靠调大重试数掩盖 |
| 改了节点/机场，引擎在跑但轮动永远不选新节点 | 新配置没进内核：内核进程其实没在跑，或新生成的配置被 mihomo 拒了 | `GET /api/admin/egress/status` 的 `lastError` 会写明（`the core is not running, so "…" is not live yet` 或 `hot reload failed: …`）；`config.yaml` 与它的备份 `config.yaml.prev` 都在 `AIRPORT_CORE_WORK_DIR` 下，可手工 `mihomo -t -f <config.yaml>` 校验；必要时 `POST /api/admin/egress/restart` |
| 升级 Node 后代理路径异常（`ECONNREFUSED`、TLS 握手失败、请求看起来没走代理） | 内置拨号器依赖 `https.Agent.createConnection` 覆写 —— Node 的**未文档化但稳定**约定（风险 R-2） | 先用单个节点测试确认是不是**所有**节点都坏：全部坏才是这条；Node 已要求 ≥ 22.5，回退到 22.x LTS 验证一次。已知失效时的兜底方案是「自建 socket + 手写 HTTP/1.1 请求头」，实现在 `http-connect.ts` 里已有同款逻辑 |
| 回滚到旧版本后机器上还挂着一个 mihomo | 旧的网关二进制不认识 `airports` 表，也不会去管这个子进程（风险 R-9） | 停网关前先确认没有 core 在跑；回滚后检查 `data/egress/` 下的 pid 文件与进程列表，残留就 `taskkill /PID <pid> /T /F`。旧版本不认识新表/新列，但**不会删除它们**，数据不会丢 |

### 14.9 已知限制

诚实划界：下面是本功能**明确不做**或**覆盖不到**的部分。

- **不做规则分流 / DNS 拦截 / 广告屏蔽**：那是 Clash 客户端的事。网关只回答「这一请求从哪个节点
  出去」，没有 `rules:`、没有 DNS 策略、没有广告列表；
- **不做带宽叠加 / 链路聚合**：一个请求只走一个节点，多个节点的吞吐不会被相加；
- **不在网关里实现代理协议**：`vless-reality`、`hysteria2`、`vmess`、`trojan`、`ss`、`tuic` 全部由
  外部 `mihomo` 承担；不装 core 就是 `unsupported`，不会「顺手实现一下」；
- **订阅永不转发给客户端**：`ar-` Key 持有者拿不到订阅内容、节点列表或出口 IP，也不该拿到
  （日志只记节点名与机场 id，**不记节点 IP**）；
- **只用 HTTP/1.1**：内置拨号器经隧道发的是 HTTP/1.1（`CONNECT` + 手写请求），不协商 HTTP/2；
  上游若强制 h2 会失败，需走 core 引擎；
- **同步报告只在响应里**：`airport_sync_runs` 只落计数（新增/更新/删除/跳过），逐节点的明细不落库；
  需要留痕请把当次响应保存下来；
- **不支持多实例共享同一份 SQLite**：与既有架构一致（`node:sqlite` 单文件 + 进程内单例）。同步锁与
  巡检认领都是**进程内**锁，真要多实例得换成数据库级租约；
- **core 的并发出口数 = `AIRPORT_CORE_LANES`**：一个 lane 同一时刻只服务一个节点选择，想让 8 个
  请求同时走 8 个不同节点就得有 8 个 lane（上限 8）；
- **体检是真实连接**：每轮都会消耗机场流量并可能触发风控，间隔与批量见 §14.7；
- **示例机场开箱可拨 = 0**：用任务书里的示例订阅实测，正文 48 条分享链接按端点指纹去重后
  **40** 条入库（`vless 33 / hysteria2 7`：7 条是同端点的重名条目、1 条被干净名字替换），而
  `AIRPORT_CORE=none` 时这 40 条**全部** `unsupported`。也就是说，不装 core 打开面板看到的是
  「0/40 healthy · 40 unsupported」，这不是故障，而是协议覆盖的现实（§14.2）；
- **SOCKS5 只实现 `CONNECT`，不支持 `UDP ASSOCIATE`**：本网关只做 TCP 上游调用，core 侧生成的
  每条 proxy 也显式 `udp: false`。需要 UDP 的场景不在覆盖范围内；
- **`core_name` 撞名会一次带走整个内核**：mihomo 对重名 proxy 是整份配置拒绝。当前用部分唯一索引
  加四字符后缀去重来缓解，但「永不撞名」不是强保证——新增节点后若引擎卡 `lastError` 变成配置错误，
  先查是不是撞名；
- **`config.yaml.prev` 是诊断副本，不是数据回滚**：热重载被拒时会把上一份被内核接受的配置恢复成
  `config.yaml`，并把原因写进 `lastError`；紧随其后的重启仍会**从数据库重新生成**配置，所以真正的
  回滚手段是改数据库（或点「重启引擎」让它按当前表生成）。

---

## 15. 界面语言与中英双语（i18n）

控制台从这一轮起是**双语**的：浏览器语言的 `Accept-Language` 首选中文时，第一次请求返回的就是中文
HTML（不是先英文再闪一下中文）；Header 最右侧的主题按钮旁边多了一个语言按钮，点一次整站换语言、
刷新后保持；这两个按钮与「退出登录」共用同一套几何规格。

### 15.1 用户可见的行为

- **首次访问**：`aragon_locale` Cookie 优先，其次 `Accept-Language`，都没有则英文。中文浏览器
  （`zh`、`zh-CN`、`zh-TW`、`zh-Hans`… 一律归一为 `zh-CN`）打开 `/console` 或 `/login` 时，
  响应里的 `<html lang="zh-CN">` 与首屏文案都是中文，**没有 JavaScript 也成立**；
- **切换**：Header 的语言按钮显示「点了会变成什么」——英文界面显示 `中文`，中文界面显示 `EN`，
  与它的 `aria-label`（"Switch to Chinese"）说的是同一件事。切换是同步的：写 Cookie、改
  `<html lang>`、其它标签页收到信号后重读 Cookie，全程不刷新页面；
- **持久化**：选择写进 `aragon_locale`（`Path=/`、`Max-Age` 一年、`SameSite=Lax`，HTTPS 下加
  `Secure`，不是 `HttpOnly`——它不含任何机密，浏览器要写、服务端要读）。清 Cookie 即回到
  浏览器语言；
- **排版**：`html[lang^='zh']` 下正文行距 1.7、字距 +0.01em，`.label-caps` 的字距从 0.08em 收到
  0.04em，`.mono` 的字体栈在等宽族之后追加了 CJK 家族——Han 字形在同样的字号下比拉丁字母更「重」，
  这三条是「中文界面不显得拥挤」的全部代价。

### 15.2 做什么 / 不做什么

做：

- 自建运行时 `src/i18n/**`（约 700 行）+ 静态词典 `src/i18n/messages/{en,zh-CN}/<namespace>.ts`，
  **零新增依赖**（`package.json` 的 6 个运行时依赖一个没动）；
- 服务端解析语言（`src/i18n/server.ts` 的 `resolveRequestLocale()`），客户端用 Context 下发
  （`LocaleProvider`）。首帧由服务端决定，因此没有英文闪光、没有 hydration 不匹配；
- 设计系统的默认标签（`Loading`、`Notifications`、`Close dialog`、`Copy to clipboard`…）与
  13 处页面 `<title>` 一并本地化：组件内部 `useI18n()` 取词，**props 签名不变**，所以既有的
  150 多处 `renderToStaticMarkup` 一行都不用改。

不做（连理由一起登记，避免下轮重复讨论）：

- **不翻译 `/api/**` 的报文**：同一个错误体同时被 curl 脚本、集成测试与外部客户端消费，按请求语言
  改文案等于让同一状态码有多种 body。UI 侧只把两个已知常量（会话过期、需要管理员）映射成词典键，
  其余原样显示——这是**已知并接受**的残留，见 15.4；
- 不做 URL 语言前缀（`/zh/console/...`）：语言是设备偏好不是内容，复制 10 条路由与几十处字面量的
  成本远大于收益；
- 不用 `localStorage` + 首屏脚本（主题那套）：脚本改得了 `class`，改不了文本节点，只能做到「先英文
  再中文」；
- 不引 `next-intl` / `i18next`、不引 `Intl` 数字/日期本地化（ICU 版本差异会让服务端与浏览器输出
  不同，既是 hydration 风险也破坏可测性）、不做 `zh-TW` 独立词表（一律归一为 `zh-CN`，简体对繁体
  读者可读）、不做语言快捷键与 `/login` 页的语言开关（该页没有 Header，登录后即可切换）。

### 15.3 词典怎么组织

- **扁平点号键**，`<namespace>.<area>.<leaf>`，18 个命名空间一文件（`common` / `nav` / `shell` /
  `auth` / `api` / `meta` / `overview` / `logs` / `keys` / `models` / `providers` / `credentials` /
  `routes` / `users` / `settings` / `me` / `airports` / `alerts`）。本轮落地的是外壳侧 6 个；
  面板侧的 12 个随各自工作包加入，未迁移的组件**保持英文照常工作**，并且必须登记在
  `tests/ui/i18n-coverage.test.ts` 的 `COPY_DEBT_ALLOWLIST` 里——那份清单只准变短：
- **键集由类型锁死**：`MessageKey = keyof typeof en`，中文词典是 `Record<MessageKey, string>`。
  漏一个键、多一个键、拼错一个键都是 `tsc --noEmit` 的错误，不靠测试兜；
- **英文文案逐字节不变**：`en/**` 的每一个值都是迁移前的原文，所以所有渲染型英文断言继续绿——
  「加了中文」不等于「改了英文」，这是本轮唯一的兼容承诺。

### 15.4 已知限制

- 上游返回的错误体、服务端校验失败时的原始句子在中文界面里仍是英文（例如密码策略被网关拒绝时，
  中文标题下面跟一句英文原文）。这是 §15.2 第一条的直接结果，不是漏译；
- `zh-TW` 用户看到的是简体；
- 面板层（WP-4…WP-7）尚未迁移：Keys / Providers / Routes / Airports / Users / Settings / Logs /
  Overview 等面板的正文仍是英文，覆盖清单见 `COPY_DEBT_ALLOWLIST` 的 68 行登记，
  每行都写着归属工作包。

### 15.5 怎么再加一门语言

1. `src/i18n/types.ts`：`Locale` 联合加成员、`LOCALES` 加一项、`normalizeLocale` 认它的主语言子标签；
2. `src/i18n/messages/<locale>/`：复制 `en/` 的 18 个文件，按命名空间翻译（类型会告诉你缺哪个键）；
3. `src/i18n/messages/index.ts`：`MESSAGES` 加一项；
4. 复核 `pluralSuffix`（有复数变化的语言必须加分支）与 `parseAcceptLanguage` 的权重表，然后跑
   `npx vitest run --config tests/ui/vitest.config.ts`——`i18n-dictionary.test.ts` 会替你查出
   忘译的键、残缺的占位符和超长的标签。

---

## 16. AI 媒体能力（图片 / 视频 / 语音 / 检索）

网关除了转发文本大模型，现在还把另外六类 AI 能力接到同一个入口：**AI 图片生成**（火山方舟 Seedream）、
**AI 视频生成**（火山方舟 Seedance，异步任务）、**语音合成**（火山引擎 TTS V3）、**图片检索**（Unsplash）、
**视频检索**（Pexels）、**音效库**（Freesound）。它们与 LLM **平行**：有自己的上游表、凭证池、配额、任务与资产库，
**复用**账号、档位、`ar-` Key、出网（机场）、日志与加密；LLM 一侧没有任何一个字节被改动。

### 16.1 模型：能力 → 上游实例 → 凭证

| 能力 id | 形态 | 参考上游（预设） | 配额单位 |
| --- | --- | --- | --- |
| `ai_image` | 同步生成 | 火山方舟 Seedream（`ark-seedream`） | 张 |
| `ai_video` | 异步任务（提交 + 轮询） | 火山方舟 Seedance（`ark-seedance`） | 条 |
| `tts` | 流式 / 落资产 | 火山引擎 TTS V3（`volcano-tts`） | 千字（`ceil(字数/1000)`） |
| `image_search` | 分页检索 | Unsplash（`unsplash`） | 次 |
| `video_search` | 分页检索 | Pexels（`pexels`） | 次 |
| `audio_search` | 分页检索 | Freesound（`freesound`） | 次 |

- **能力**由代码固定（管理员只能开 / 关、设额度、设档位）；**上游实例**由管理员按「预设」创建，同一能力下可建多个并按位置做故障转移；
  **凭证**挂在上游实例上（图片与视频用**不同**的 ARK Key），每个上游独立的轮换策略、健康、冷却与出网绑定。
- **就绪度**（`GET /api/v1/capabilities` 与管理台共用一份计算）：`off` 已关闭 → `no_provider` 未配置上游 → `no_credential` 没有可用凭证 →
  `down` 全部凭证失效且仍在冷却 → `degraded` 部分异常（含「全部失效但冷却已过，等待重新验证」：下一个请求会真的去试它们，充值后自愈）→ `ready`。
- 上线当天对成员**零可见变化**：能力出厂 `enabled=1` 但没有上游就没有就绪，直到管理员配好第一个上游。

### 16.2 管理员 10 分钟上手（`/console/capabilities`）

1. 打开「能力管理」，首次进入有引导卡：选能力 → 添加上游（按预设渲染表单，不手填端点）→ 贴入 Key → 点「测试」。
2. **测试有三层**，每层都给出可行动的诊断（结果 + 原因 + 下一步），不是一个 ✓ / ✗：
   - **凭证探针**（零成本）：只证明「密钥被接受」。七种结果：`ok` / `invalid_credentials` / `not_entitled` / `rate_limited` / `unreachable` / `upstream_error` / `unverifiable`，**绝不返回假的 ok**；
   - **上游探针**：缺省取排序第一的可服务凭证，结果喂就绪度；
   - **实测**（Live test）：真的跑一遍最小样例（出一张 1024² 的图、4 秒 480p 的视频、合成一句话、检索 3 条）。计费样例必须勾选确认，否则 `400 confirm_required`。
     **实测是 ARK 两个预设「模型是否真的开通」的唯一证明**。探针与实测可以作用于**还没启用**的能力 / 上游 / 凭证（先建后测再启用），不占并发槽、不计配额，产物 24 小时后过期。
3. 档位矩阵、每人日额度（`0` = 不限，UTC 零点重置）、配额覆盖、任务、资产与活动时间线都在同一页的六个页签里。
   「活动」页签先选能力，再按上游（或「仅能力级」）与事件类型筛选：开关、档位、额度的改动与谁改的（操作人账号名）、各上游的健康 / 凭证 / 测试事件、
   **已删除上游的历史**都在这一条时间线里，一次请求一条游标（`GET /api/admin/capabilities/{id}/events`）。
4. Unsplash / Pexels / Freesound 是境外服务，部署在大陆时在上游抽屉的「出网」里绑定机场池（沿用 §14，**池空不会悄悄回落直连**）。
5. **接入示例**：成员在 Studio 的图片 / 视频 / 语音 / 检索四个页签表单下方都有可折叠的「代码示例」（curl · Python · Node.js，带复制按钮），内容是**该表单当前取值对应的真实请求**，
   由 Studio 自己的请求构造器生成（示例与真实调用不会漂移）；认证头固定写 `Authorization: Bearer $ARAGON_API_KEY`，示例里**永远没有真实密钥**，超过 200 字符的内联 `data:` URI（例如参考图）折叠成 `<omitted N chars>`，**提示词与朗读文本永远原样完整写出**（占位符会被服务端当成提示词收下并白白扣一次额度）；
   提示词里的引号 / `$(…)` / 反引号 / 换行经 heredoc、`json.loads(r"""…""")` 与 JSON 字面量安全处理，可原样粘进终端。视频示例含「提交 + 轮询」两步。

### 16.3 客户侧 API 速查

认证：`x-api-key: ar-…` / `Authorization: Bearer ar-…`，**或**控制台会话 Cookie（`<img>` / `<video>` 不能带头，所以资产读取必须能用 Cookie）。
成功 `{data}`，失败 `{error:{message,code}}`，时间一律 epoch 毫秒，资产 URL 是相对路径 `/api/v1/media/assets/{id}`。

```bash
KEY=ar-xxxxxxxx

# 能力清单：可用性、limits（表单枚举的唯一来源，客户端不要硬编码）、自己的配额
curl -s http://localhost:3000/api/v1/capabilities -H "x-api-key: $KEY"

# 图片（count 1-4，部分成功是 200 + failed>0）；referenceImage 可以是 URL、data: URI，或自己资产的 /api/v1/media/assets/{id}
curl -s http://localhost:3000/api/v1/media/images/generations -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{"prompt":"a red apple on a white table","size":"1024x1024","count":2}'

# 视频：202 + job；轮询 GET /media/jobs/{id}；firstFrameUrl 同样接受自己资产的引用（图生视频）
curl -s http://localhost:3000/api/v1/media/videos/generations -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{"prompt":"a calm lake at sunrise","duration":5,"resolution":"720p","aspectRatio":"16:9"}'
curl -s http://localhost:3000/api/v1/media/jobs/JOB_ID -H "x-api-key: $KEY"
curl -s -X POST http://localhost:3000/api/v1/media/jobs/JOB_ID/cancel -H "x-api-key: $KEY"   # 只是本地取消，见 16.5

# 语音：response=url（默认，落资产）或 stream（audio/mpeg 分块）
curl -s http://localhost:3000/api/v1/media/audio/speech -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{"text":"你好，世界","speed":1.0}'

# 检索（images / videos / sounds）；续页用返回的 nextCursor，它绑定产出该页的上游；结果带必填的 attribution
curl -s http://localhost:3000/api/v1/media/search/images -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{"query":"ocean","perPage":20}'
# 把检索结果存进「我的产物」（sourceUrl 必须来自已启用检索上游的素材 CDN）
curl -s http://localhost:3000/api/v1/media/ingest -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{"sourceUrl":"https://images.unsplash.com/photo-…","attribution":{"text":"Photo by …","url":"https://unsplash.com/@…"}}'

# 读取 / 删除资产（支持 Range、ETag；越权一律 404，包括 DELETE）
curl -s -H "x-api-key: $KEY" -H "Range: bytes=0-1023" http://localhost:3000/api/v1/media/assets/ASSET_ID -o part.bin
curl -s -X DELETE -H "x-api-key: $KEY" http://localhost:3000/api/v1/media/assets/ASSET_ID
```

### 16.4 错误码（28 个，只增不改）

| 状态 | `code` |
| --- | --- |
| 400 | `invalid_request`、`text_too_long`、`invalid_cursor`、`no_credential`、`confirm_required` |
| 401 | `authentication_error` |
| 403 | `capability_disabled`、`tier_denied` |
| 404 | `not_found`（不存在**或不属于你**，不做存在性预言机） |
| 409 | `job_already_finished`、`scope_changed`、`conflict` |
| 413 | `request_too_large`、`asset_too_large`、`storage_quota_exceeded` |
| 415 | `unsupported_media` |
| 422 | `content_rejected` |
| 429 | `quota_exceeded`、`too_many_inflight`、`too_many_jobs`、`upstream_rate_limited`、`probe_throttled`（均带 `Retry-After`） |
| 502 | `upstream_unavailable`、`invalid_provider_response` |
| 503 | `capability_not_configured`、`capability_unavailable`、`egress_unavailable` |
| 504 | `upstream_timeout` |

视频任务另有 6 个**任务级**错误码（写在 `job.error.code`）：`submission_unknown`、`upstream_generation_failed`、`upstream_task_expired`、
`local_deadline_exceeded`、`asset_download_failed`、`invalid_provider_response`。

### 16.5 任务、资产与配额的语义

- **取消视频是本地取消**：上游没有取消接口，任务继续运行并**继续计费**；响应与控制台确认框都明说，取消也不退额度。
- **提交结果未知**（创建请求已发出、响应没回来，包括网关层的 502 / 504）：**绝不换 Key 重试**（会重复扣费），任务直接 `failed` + `submission_unknown`。
- **资产内容寻址**（`sha256`），同一张图两个人各生成一次 = 两行、一个文件；成员或管理员**显式删除**会立即回收文件（同 sha 还有别的行引用时保留，等最后一个引用走后才删）；
  只有「保留期到期」的软删才走 `MEDIA_PURGE_GRACE_DAYS` 宽限期。
  保留期：图片 / 视频 30 天、音频 7 天、管理员实测 24 小时；每用户累计存储上限 `MEDIA_USER_STORAGE_MB`（管理员免）。
- **配额窗口是 UTC 自然日**，预占原子、失败回滚、跨零点不回退（Studio 按成员**本地时区**写「今日额度将于 08:00 重置」，UTC 零点只是悬停说明）；管理员免配额，**系统级 Key 不免**；「恢复继承」只是把覆盖值置空，**不会重置当天已用量**。
- **视频的首帧 / 尾帧 / 参考图若是本站资产**，提交前先按 Seedance 的约束预检（每边 300–6000 px、宽高比 0.4–2.5），不合规直接 `400 invalid_request` 并说明尺寸，
  不会先扣费再被上游拒绝；外部 URL 的尺寸无法预知，仍交给上游。
- **ingest 与生成共用并发槽**：`ingest` 最多流式下载 256 MiB 到临时文件，所以它占一个 `generate` 类并发槽（`MEDIA_MAX_INFLIGHT_PER_CALLER`，出厂 2），满槽得 `429 too_many_inflight` 且额度已退回。
  槽是**按调用方**的计数、不分能力，一个调用方同时下载与生成的总量受同一个上限约束，这是有意的取舍。Studio 的「保存」因此是**串行**提交的（一次一条，失败不拖住后面的），连点多条不会撞 429，保存期间仍能出图；
  脚本若并发 `ingest` 会收到 `429 + Retry-After`，属预期。
- **流式语音有总时限**：`response:'stream'` 的流最长 300 秒（代码常量 `TTS_STREAM_BUDGET_MS`，不是环境变量），并响应调用方中止；超时或中止后流出错、日志 `error='stream_truncated'`、并发槽释放。`url` 模式不变。
- **Seedream 的模型被收口**：图片请求里的 `model` 必须等于被选中上游实例配置的模型（实例必填 `defaultModel`），不符得既有的 `400 invalid_request` 且不会连上游；不传 `model` 行为不变；
  同一能力下多个实例配了不同模型时，请求按 `model` 路由到服务该模型的实例。成员因此不能指向运营方在 ARK 上开通的其它模型而被按那个模型计费。
- **用量单位入日志**：每次媒体调用最终消耗的配额单位写进 `request_logs.capability_units`（成功 = 预占、可退的失败 = 0、不可退的失败 = 预占、批量 = 成功项数、TTS = `ceil(字数/1000)`、管理员免配额也计），
  管理总览的「用量」列按能力取单位名（张 / 条 / 千字 / 次）；窗口内全是旧行（升级前）显示「—」而不是一个误导的 0。该列是**运营口径**，日志列表与成员接口都不暴露。管理总览的「平均延迟」只算 LLM 行，媒体延迟看各能力的 P50。
  小时拍同时裁剪事件时间线（30 天 / 5000 行，含已删除上游与安静范围）。
- **失败句子入日志**：媒体调用失败时 `request_logs.error` 仍是稳定可枚举的失败码（日志过滤与文档错误码表都依赖它），具体句子写在新列 `request_logs.error_detail`——上游答过就是 `HTTP 502: …`，一个字节都没发出就是 `no HTTP answer: fetch failed: connect ETIMEDOUT <ip>:443 | connect ENETUNREACH …`。两者一眼可辨，「这次是不是真的付了钱」不必再上主机跑探针（`media_jobs.error_message` 保持固定文案，靠 `job_id` 与日志行关联）。
  这一列由**管理员**的 `GET /api/admin/logs` 以 `errorDetail` 字段透出（有句子才出现，普通 LLM 转发行不会有这个键），控制台的日志详情里也有一条「Error detail」行（同样只在有句子时出现）；成员的 `GET /api/me/logs` 与成员自己的日志详情**都不显示**——句子会带上游地址与运营侧的出网拓扑。六个能力的失败都会写，不只视频提交；管理员手点「实测」失败时也写（一次跑不通的探针同样需要一个地址）。
- 检索结果**不落资产库**（版权与成本）；要保存走 `ingest`，且必须带署名。音效只提供预览音质（Freesound 原文件需要 OAuth2）。
- **账号被删后的产物与任务**：管理员删除账号时，路由在返回前回收它的媒体——每条存活资产走与「成员自己删除」同一条路径（同 sha 还有别的账号引用就保留文件），存活任务本地取消后连同该账号的全部任务行删除（提示词原文也就不再留存），账号与其 Key 的配额覆盖行清空。
  一次请求内最多处理 500 条资产（`INLINE_RECLAIM_ASSET_LIMIT`），余下的与**历史遗留的孤儿**一并由每小时的小时拍回收：小时拍对「库里不存在的账号」只做**软删**并沿用 `MEDIA_PURGE_GRACE_DAYS` 的宽限期
  （「还原了一份较旧的 `users` 表」不应把用户文件一次扫光），`users` 表为空时不扫，每拍最多 20 个账号并打日志，只在 `MEDIA_JOBS=on` 的主机上运行。回收失败不会让删除账号的响应变成 500。

### 16.6 安全模型

- **SSRF 守卫**覆盖五类 URL：上游返回的产物 URL、`ingest.sourceUrl`、客户端传的参考图 / 首尾帧、管理员填的 `base_url`、`ingest.downloadLocation`。
  私网 / 回环 / 链路本地 / 元数据地址一律拒绝；**带凭证的请求只会发往该上游 `base_url` 的同源地址**，且不跟随重定向。
  `MEDIA_ALLOW_PRIVATE_UPSTREAM=on` 只放开管理员配置的 `base_url` 与上游返回的 URL，**从不放开客户端提交的 URL**。
- **归属单一判定**：资产与任务共用 `ownsRecord`；系统级 Key 不是管理员，只能读 / 查 / 取消自己产生的记录；id 都是 `randomUUID()`。
- **账号删除会收回一切它能花钱的东西**：删除账号时，它名下的 `ar-` Key 在同一个事务里先被撤销（行保留，日志仍能 `JOIN` 出 Key 名）；
  认证层同时把「Key 有 owner id 但账号不存在」判成与未知 Key 同一个 `401`，所以**更早之前**删除账号留下的悬空 Key 也一并失效（LLM 中转与媒体面同受益）。
  这是一处**有意的行为收紧**：悬空 owner 的 Key 过去按最低档放行，现在是 `401`。要可逆地收回权限，把账号置为 `disabled`（Key 同样立即 `401`，恢复即可用）。
- **跨站写防线在包装器里，覆盖全站**：`withAdmin`（`/api/admin/**`）与 `withAuth`（`/api/me/**`）以及媒体客户侧的 `authorizeMediaCaller` 共用同一个判定。
  会话令牌取自 **Cookie** 的非 GET / HEAD 请求，只放行 `Sec-Fetch-Site` 为 `same-origin` / `none`（或不带该头的非浏览器客户端）；
  `same-site`（兄弟子域页面发出的就是它）、`cross-site` 与未知取值得到 `401`，状态不变。**带请求体**的 Cookie 写请求还须声明 `Content-Type: application/json`，否则 `400`
  （`text/plain` 的跨源 `POST` 是不触发预检的「简单请求」；管理 / 成员侧信封是 `{error:{message}}`，媒体客户侧是 `invalid_request`）；该判定在认证之后，游客只会得到 `401`。
  `Authorization: Bearer` 携带的会话令牌与 `ar-` Key **不受影响**（跨站页面无法在不预检的情况下夹带请求头，PowerShell / curl 脚本照常）。
  新增路由忘了包装器会让 `tests/unit/api-guard/route-guards.test.ts` 变红（`admin` / `me` 下每个导出非 `GET` 处理器的路由都必须经由包装器）。
  登录 / 注册是未认证端点，不在此列（登录 CSRF 登记为 D-40）。
- 凭证 `AES-256-GCM` 入库，列表只回掩码；`scripts/rotate-encryption-key.mjs` 已覆盖 `capability_credentials.key_enc`；
  任何响应、事件、`last_error`、`params_json` 都不含明文 Key；管理台任务列表**不回显提示词原文**（只有长度）。

### 16.7 环境变量（17 条，全部可缺省）

| 变量 | 默认 | 范围 / 语义 |
| --- | --- | --- |
| `MEDIA_ASSETS_DIR` | `./data/media` | 资产根目录（建议放在有足够空间的盘） |
| `MEDIA_ASSET_MAX_BYTES_MB` | `256` | 1–2048，单个产物上限（按实际写入字节判定，不信 `Content-Length`） |
| `MEDIA_USER_STORAGE_MB` | `2048` | 0–1048576，每用户累计存储上限；`0` 不限；管理员免 |
| `MEDIA_ASSET_RETENTION_DAYS` | `30` | 0–3650，图片 / 视频保留期；`0` 永久 |
| `MEDIA_AUDIO_RETENTION_DAYS` | `7` | 0–3650，音频保留期 |
| `MEDIA_PURGE_GRACE_DAYS` | `7` | 0–365，**保留期到期**的软删到物理删除的缓冲窗口；显式删除不经过它 |
| `MEDIA_JOB_RETENTION_DAYS` | `30` | 1–3650，终态任务行保留期 |
| `MEDIA_MAX_PROVIDER_ATTEMPTS` | `3` | 1–6，一次请求最多尝试几个上游实例 |
| `MEDIA_MAX_INFLIGHT_PER_CALLER` | `2` | 1–10，图片 / 语音的并发在飞上限 |
| `MEDIA_MAX_LIVE_JOBS_PER_CALLER` | `3` | 1–20，视频活跃任务上限（含「提交中」） |
| `MEDIA_TTS_MAX_CHARS` | `1000` | 50–10000，单次合成字数上限（默认 1000 使一次调用恰好一个配额单位） |
| `MEDIA_JOB_POLL_INTERVAL_MS` | `2000` | 500–30000，有活跃任务时的调度心跳 |
| `MEDIA_VIDEO_TIMEOUT_MINUTES` | `15` | 1–120，视频任务本地期限 |
| `MEDIA_REQUEST_MAX_BYTES_MB` | `8` | 1–32，媒体 POST 体上限（含 data URI 参考图） |
| `MEDIA_ALLOW_PRIVATE_UPSTREAM` | `off` | `on` 放开 `base_url` 与上游返回 URL 的私网 / `http`，仅供本地桩 |
| `MEDIA_PROBE_THROTTLE_MS` | `5000` | 0–60000，同一凭证两次测试的最小间隔 |
| `MEDIA_JOBS` | `on` | `off` 不启动任务调度器；**主备部署的备机必须设为 `off`** |

### 16.8 怎么再加一家上游（配方）

1. 新建 `src/lib/media/adapters/<vendor>-<capability>.ts`，实现 `CapabilityAdapter`（纯函数：只翻译报文，不碰数据库 / 网络 / 时钟 / 环境）；
2. 在 `adapters/registry.ts` 与 `presets.ts` 各加一行，在预设里写好端点、认证形态、参数字段、探针配方与 `assetHostSuffixes`；
3. 补 `tests/unit/media/adapters/<vendor>.test.ts`（用真实响应样本做契约夹具）与两个语言的 `capability.preset.*` 词条。

**不改数据库、不改网关、不改控制台**：预设表驱动的表单与探针自动覆盖。

### 16.9 迁移、回滚与主备部署

- **迁移**纯增量：10 张新表 `CREATE TABLE IF NOT EXISTS`，`request_logs` 七个可空列（`capability`、`capability_provider_id`、`job_id`、`asset_id`、`user_id`、`capability_units`、`error_detail`）走 `ADDITIVE_COLUMNS`；
  `capability_providers` 另有三列告警状态（`alert_level` 默认 `ok`、`alert_notified_at`、`alert_failures` 默认 `0`，见 §6.13），同样在旧库上自动补齐、二次启动不报 `duplicate column`；对外没有任何既有端点、信封或字段语义改变。
- **回滚**：把六个能力全部关掉 → 媒体门面立即 `403 capability_disabled`，LLM 路径不受影响。**回滚前先设 `MEDIA_JOBS=off`**。
  清理：先 `DELETE FROM media_jobs; DELETE FROM media_assets;`，再删 `data/media/`。
- **主备部署**（`deploy/ha/` 只同步 `aragon.db` 快照）：① 备机的 `standby.env` 必须带 `MEDIA_JOBS=off`，提升（promote）时与 `CREDENTIAL_PATROL` / `AIRPORT_PATROL` 一同翻成 `on`；
  ② **快照不含资产文件**：推荐在同步脚本里追加 `rsync -a --ignore-existing <MEDIA_ASSETS_DIR>/ <备机>:<同路径>/`（文件名即 sha256，只增不改，**不加 `--delete`**），
  或在 RPO 里写明「已生成产物不在保证内」；应用侧对「行在、文件缺失」回 `404 not_found`，不会 500。
- 反向代理的读超时需大于 `RELAY_TIMEOUT_MS`（默认 10 分钟），足以覆盖 `count=4` 的同步出图。

### 16.10 已知限制

- 不做：协议转换、客户端直连上游、视频合成 / 剪辑 / 抽帧、`custom-http` 声明式上游、价格表与成本看板（只记用量）、`asr` 与声音复刻（二期）。
- DNS rebinding 的 TOCTOU 窗口是已登记的残留风险（校验时解析 + 手工重定向逐跳重检 + 经机场时在节点侧解析）。
- 提交类端点没有幂等键：网络重试可能重复扣一次额度，客户端应自己防重。
- 凭证没有回收站：删除即时生效，控制台用二次确认、「清理失败」与探针覆盖主要场景。
- Seedream 的多参考图不是上游的能力（只接受一个 `image`）；多图请先自行合成。
- 经机场节点的付费 POST：请求体写完后节点断连，**不会**换节点或换上游重发，调用按「提交结果未知」落 `submission_unknown`（该节点照常记失败）；幂等的检索 / 轮询不受影响，仍会换节点。
- TTS 流式模式不窥探首帧：对「HTTP 200 + 失败帧」的 Key 仍先记为健康（登记为 D-21）。
- 调度器一拍内等待完整下载，大文件下载期间其他任务延后轮询（登记为 D-22）。
- **媒体池没有定时探活**：凭证健康只来自真实调用与手动探针 / 实测，闲置上游的 Key 失效要等第一次失败的调用才会进入告警（登记为 D-41，见 §6.13）。
- 登录 / 注册没有跨站写防线（未认证端点，已有验证码；登记为 D-40）；无请求体的 Cookie `POST`（如「立即同步」「清理过期」）在**不发 `Sec-Fetch-Site` 的旧浏览器**上只能靠该头，兄弟子域威胁在那类浏览器上仍有残余（登记为 D-44）；`asr`、`voice_clone`、`custom-http`、幂等键、价格与成本、任务完成回调、签名资产直链都不在本期（有重启条件，见设计文档 §16.6）。
- 本期所有结论只在**桩上游**上验证过：Seedream / Seedance / 火山 TTS / Unsplash / Pexels / Freesound 六个真实上游的行为（`n > 1`、轮询换 Key 的状态码、Freesound 预览直链、TTS 非 `mp3` 格式、Seedance 参考图尺寸线）需要上线后按 §10.3 的手工验收用真实凭证确认。

## 17. RSI进化（反思 / 基因 / 记忆）

网关除了转发，现在还能把**终端 Agent 的三种能力**搬到路由站：上游模型经过路由站后，变成「被 Agent 加持过的模型」。
三件事都由管理员**按对外模型名**逐个点名开启，客户端**零改动**（仍然是 `ar-` Key 打 `/v1/messages` 或 `/v1/chat/completions`）：

| 能力 | 做什么 | 谁的数据 |
| --- | --- | --- |
| **反思矫正（reflection）** | 后台用一个便宜的「快速模型」审视该会话最近几轮（目标、调用了哪些工具、是否失败），发现跑偏 / 忽略失败 / 原地打转时给出一句建议，**在该会话的下一次请求**里作为 `<agent_review>` 追加 | 无（只存进程内的待注入建议，默认 10 分钟过期） |
| **基因（gene）** | 用户私有的经验库（`knowledge` / `skill`）：本地检索（256 维哈希向量 + 词法，**不调用模型**）挑出最相关的 1–3 条注入；学习器从对话里提炼的新条目先进**收件箱**，用户确认才生效 | 按用户隔离 |
| **记忆（memory）** | 用户私有的笔记（事实与偏好）：置顶全文常驻，其余按相关度注入；聊天里用 `#记住 …` / `#remember …` 一句话存入 | 按用户隔离 |

### 17.1 不变量（改动时别破坏）

- **全关即现状**：`AGENT_LAYER=off`、总开关关、或模型没被点名时，转发给上游的请求字节、返回给客户端的响应字节与响应头都与引入本功能之前**逐字节相同**，也不写任何 `agent_*` 表。
- **失败不打扰（fail-open）**：配置 / 偏好读取失败、会话解析失败、注入构造失败、旁路解析失败——一律原样转发并照常返回 2xx；错误只进 `console.error`（每分钟至多一行）与管理员统计。
- **尾部注入，不改 system**：块追加在**最后一条 user 消息的末尾**（Anthropic 的 `tool_result` 之后追加文本块；OpenAI 的 `tool` 之后追加一条 `user`），不触碰任何已缓存前缀，所以不破坏 Anthropic 的 prompt cache；预填充（最后一条是 `assistant`）的请求不注入。响应**一个字节都不改写**，旁路只读。
- **用户隔离是结构性的**：仓储层每个读写函数的第一个参数都是 `userId`，SQL 恒带 `user_id`；越权访问一律 `404`；**系统级 Key（`owner_user_id IS NULL`）没有主体，永不加持**。
- **学习要用户点头**：用户完成首次引导（欢迎卡「确认并开始」或写过任一学习模式）之前，学习一律为 `off`；学到的内容默认进收件箱，`skill` 类基因在任何模式下都先进收件箱；自动发布的基因有 7 天试用期，被判误导 2 次自动归档。
- **快速模型不重入**：评审与学习的调用走凭证池与出网（机场）这条现成路径，但**绝不**经过 `relay()`，所以自己不会被加持，也**不写** `request_logs`（它们记在活动流 `agent_runs` 里）。

### 17.2 管理员 10 分钟上手（`/console/intelligence`）

1. 打开「智能能力」，首次进入有引导清单：**选择快速模型 → 为至少一个模型开启功能 → 打开总开关**。**总开关放最后**，前面所有配置都不会提前生效。
2. 「快速模型」页签：选「上游 + 模型」或「模型路由」（推荐路由，自带故障转移与冷却），点「测试快速模型」看延迟 / token / 样例回复（测试不计额度、不喂熔断器）。
3. 「模型」页签：逐个对外模型名（含路由名）开关「反思 / 基因 / 记忆」；批量预设「关闭 / 轻量（记忆+基因）/ 完整」。开了反思却没配快速模型会有内联提示。模型键是**客户端发来的对外名**，大小写不敏感。
4. 「档位与额度」：3×3 矩阵（功能 × basic/standard/premium，管理员不受限）；每用户每日评审次数（默认 300，0 = 不限）与学习次数（默认 20）。
5. 「用户」：逐用户暂停 / 恢复加持；「查看内容」需勾选确认并**留审计**（用户在「RSI进化 → 设置」里能看到被查看的时间）；「清除全部数据」要输入用户名确认。
6. 「高级」：放置方式（`tail` 推荐；`system` 会让 Anthropic 提示缓存失效）、总注入预算（默认 3200 单位）、记忆 / 基因预算与上限、熔断阈值、活动保留天数、新用户学习默认（默认「需确认」）。
7. 熔断器：连续 5 次通道类失败 → 暂停反思与学习 5 分钟（**注入照常**），可在页头手动复位。熔断从关到开的那一次可推送 Webhook 事件 **`agent.breaker_open`**（在 设置 → 告警 Webhook 里勾选；**默认不订阅**，升级零行为变化）。

### 17.3 成员使用（`/console/agent`）

七个页签：**概览**（欢迎卡 + 状态横幅）· **基因**（草稿箱 → 发布 → 归档，版本历史与回退，👍/👎 反馈）· **记忆**（快速记一笔、置顶 ≤ 10 条、导入导出 JSON / Markdown）· **收件箱**（Agent 学到的候选：采纳 / 编辑后采纳 / 拒绝，拒绝后 30 天内不再提议）· **活动**（每次加持、评审、学习的一行记录，**不含对话内容**）· **预览**（「下一条消息会被加什么料」，与真实请求同一段代码，不写库、不调模型）· **设置**（总开关与三项使用开关、学习模式、聊天命令、隐私卡、导出 / 清除全部数据）。

- 聊天里 `#记住 我用 pnpm` / `#remember I use pnpm`：同步存一条记忆，不调用任何模型，用户消息**原样转发**，模型会被告知「已保存」；同样内容重试不会重复存；命中密钥特征（`sk-…`、私钥、口令等）**拒绝保存**。
- 单次请求不想被加持：带请求头 `x-aragon-agent: off`（只能降级，不能升级）。

### 17.4 客户端契约

| 项 | 说明 |
| --- | --- |
| `x-aragon-agent: off` | 请求头：本次请求退出加持 |
| `x-aragon-conversation: <id>` | 请求头（可选，≤ 64 字符 `[A-Za-z0-9._-]`）：显式区分会话；不带也能工作（会话键由首条用户消息推导） |
| 响应头 `x-aragon-agent` | 仅在请求被加持时出现，**只含计数**，如 `reflection; gene=2; memory=3`；发生预检等待时以 `; wait=<毫秒>` 结尾（日志耗时包含这段等待）；不含 ID、内容与模型名；对错误响应也会带 |
| `GET /api/v1/agent` | `ar-` Key 自检：层开关、总开关、是否有主体（系统 Key 为 `subject:false`）、逐模型三开关、条目计数 |
| `request_logs.agent_applied` | 可空列，如 `r1g2m3`（反思 1 · 基因 2 · 记忆 3），日志页显示为小徽标；旧库启动时自动补列 |

管理 API：`/api/admin/agent/{config,models,tiers,fast-model,fast-model/test,breaker,stats,runs,users,users/[id],users/[id]/content,probe,effect}`；成员 API：`/api/me/agent/{prefs,overview,genes,memories,inbox,runs,preview,data}` 及其子路径（二期新增 `inbox/count`、`runs/[id]/feedback`、`genes/export`、`genes/import`）。新增错误码：`AGENT_BUSY`(409)、`AGENT_UNPROBEABLE`(422)、`AGENT_PAYLOAD_TOO_LARGE`(413)。成功 `{data}`，失败 `{error:{message,code}}`，错误码稳定（`AGENT_VALIDATION` / `AGENT_SECRET_DETECTED` / `AGENT_NOT_FOUND` / `AGENT_CONFLICT` / `AGENT_LIMIT_REACHED` / `AGENT_FAST_UNAVAILABLE` / `AGENT_FAST_FAILED` / `AGENT_DISABLED` / `AGENT_CONFIRM_REQUIRED`）。`/api/me/agent/**` 的所有响应带 `Cache-Control: no-store`。

### 17.5 环境变量

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `AGENT_LAYER` | `on` | `off` = 完全不加持（紧急总闸，运行时读取，下一次请求即生效） |
| `AGENT_JOBS` | `on` | `off` 时不启动 10 分钟维护拍；**备机设为 `off`**（请求记账缓冲仍会落库） |
| `AGENT_QUEUE_CONCURRENCY` | `2` | 后台评审 / 学习并发数（1–8） |

其余旋钮都在管理台（存在 `settings` 表键 `agent_config`，读写都经同一道 `clamp`，缺键 = 默认，升级无需迁移）。

### 17.6 成本、隐私与数据

- **成本**：每个被加持的请求会多带约 800–1600 个输入 token（总预算默认 3200 单位，中文按 2 单位计），日志里的 `input_tokens` 会相应偏高、极端情形可能顶破上下文窗口；预算是硬顶，可在「高级」里调小或对该模型关闭。快速模型只收有界摘要（≤ 4000 字符，与会话长度无关），只报 token 不报金额（网关没有价目表）。
- **数据流向**：评审与学习会把**有界的会话摘要**发给快速模型所属的上游，它可能与用户的主模型属于不同厂商；摘要不含 `tool_result` 正文，学习输入**也不含助手文本**（只含用户自己的文本与工具名 / 失败标记）。管理台与成员「隐私」卡都明示这一点。
- **管理员边界**：默认只看到聚合与元数据；查看内容必须确认并写 `agent_audit`；管理员不能编辑用户内容；停用某用户只拦「新增 / 采纳内容」，该用户随时仍能读取、导出、删除自己的数据。
- **导出 / 清除**：「设置 → 数据」或 `GET /api/me/agent/data`（全量 JSON）、`DELETE /api/me/agent/data {confirm:true, scope?}`；清除不会重置每日额度或解除管理员的暂停。用户被删除时其 Agent 数据随外键级联清空，`agent_audit` 保留。
- **新增 9 张表**（一期共 42 张；二期再加 `agent_effect_daily`，共 43 张）：`agent_model_policies`、`agent_tier_grants`、`agent_user_prefs`、`agent_genes`、`agent_gene_revisions`、`agent_memories`、`agent_runs`、`agent_usage_daily`、`agent_audit`；`request_logs` 增加可空列 `agent_applied`。表与列都是增量，**回滚代码无需删除**。

### 17.7 故障排查

| 现象 | 原因与处理 |
| --- | --- |
| 开了模型却没有任何加持 | 依次检查：`AGENT_LAYER`、总开关、该**对外模型名**是否被点名（路由名与上游真实模型名是两回事）、用户总开关与档位矩阵、请求头是否带了 `x-aragon-agent: off`；「概览 → 跳过原因」（自进程启动起累计，重启清零）会给出分布 |
| 有记忆 / 基因注入，但没有反思 | 没配快速模型（`no_fast_model`）、熔断器已打开（`breaker_open`）或今日评审额度用尽（`quota_exhausted`）；反思只在「会话还在继续」（模型调了工具）且命中节奏时触发 |
| 学习从不产出 | 用户没有完成首次引导（`not_onboarded`），或学习模式为「不学习」；先在「RSI进化」点「确认并开始」 |
| 评审建议没有出现在下一轮 | 客户端压缩 / 改写了历史（前缀不匹配，活动流记 `prefix_mismatch`），或建议已过期（默认 10 分钟） |
| 上游对注入后的请求报 4xx | 个别兼容网关拒绝「tool 之后追加 user」：到「模型」页签打开该模型，运行**兼容性自检**，按建议把该模型的「放置方式」改为 `system`（会削弱提示缓存），或对该模型关闭加持；概览「兼容性」卡会把 400/422 占比高的模型标为「疑似」（网关永不自动改配置、永不去掉加持后重发） |
| 日志里 `input_tokens` 变大 | 预期内（见成本一条）；调小总注入预算即可 |

### 17.8 已知限制

- **预检只管 Agent 循环中途**：`reflection.mode='preflight'` 只在以 `tool_result` 结尾的请求前等待，最长 `fast.preflightTimeoutMs`；第一轮与纯文本请求不等待，也不会为「其实是最后一轮」的请求省掉那一次等待。
- 不改写响应、不自动重试 / 重新生成、不在路由站里执行工具、不注入 `tools` / `tool_choice`；基因没有 `tool` 类型，没有团队共享库。
- 单实例：待注入评审、检索索引缓存与会话计数都在进程内存里（README §13 既定边界）；多实例部署时它们不共享，最坏结果是少一次评审，不会串用户。
- 检索用 256 维哈希向量 + 词法混合，没有嵌入模型；中文用二元组分词，命中质量以「预览」页为准。
- `CLIENT_ENVELOPE_TAGS`（整段剥除）与 `CLIENT_UNWRAP_TAGS`（只去标记、保留用户的话）来自对各客户端**公开格式**的了解，**不是**真实抓包；表外的标签只会让检索质量略降，不影响正确性。概览「兼容性」卡会列出出现 ≥ 3 次、成对出现的未知标签名（只存标签名与次数，不存内容与用户）。用你自己的客户端补表：看卡片里的标签名，若它包着用户的话，把它加进 `CLIENT_UNWRAP_TAGS`；若它是客户端注入的上下文，加进 `CLIENT_ENVELOPE_TAGS`（`src/lib/agent/limits.ts` 两行常量）。

### 17.9 二期：可信、可量化、可运营

- **预检反思（`reflection.mode='preflight'`）**：「智能能力 → 快速模型」里选「预检」。同一个 `runReview`，只是请求转发前**有界等待**（`preflightTimeoutMs`，默认 2.5 s）。只在 `tool_result` 结尾、节奏命中、熔断未开、并发 < 8、额度够、护栏未冷却时等待；客户端断开立即中止。**预检超时不喂共享熔断器**（否则体验开关会拖垮学习与异步反思）；连续 5 次超时进入 60 s 冷却，最坏情形收敛为每分钟至多 5 次白等。概览页常驻 `p50 / p95` 与超时数。预检**不可在「预览」页预览**（会真实花钱）。
- **放置方式覆盖与兼容性自检**：每个模型可单独设「放置方式」（继承 / 尾部 / system）。抽屉里的「兼容性自检」会按流量**真实的选路**对上游发 1–2 次约 150 token 的请求（路由：第一个可用目标；普通模型：流量真正会走的那个——每个协议下最老的已启用提供商），像真实请求一样用凭证池；若两种形状都被拒，会再发一次不带信封的对照请求，对照也被拒就不下结论；结论只是**建议**，由你点「应用建议」。全局只允许同时跑一个自检。
- **被动告警**：被加持的请求被上游 `400/422` 拒收时，活动流记 `inject_rejected`，概览「兼容性」卡列出「疑似」模型（≥ 5 次且 ≥ 20%）。已知误报来源：客户端自己的 400（如上下文超长）。
- **效果度量（可选）**：「设置 → 反思 → 对照组」设 5–20%：该比例的会话**不获得反思**（基因/记忆照常），概览页「反思有用吗？」比较两臂的工具失败率，用设计效应 ×4 的**保守区间**与「每臂 ≥ 300 个工具结果且 ≥ 30 个会话」的门槛；成员概览会披露对照组。表 `agent_effect_daily` **没有 user_id**，只存聚合计数。默认 0 = 关闭。
- **建议反馈**：活动流里每条反思建议可点 👍/👎（`POST /api/me/agent/runs/[id]/feedback`）；管理员统计显示有帮助率（样本 < 10 显示「样本不足」）。不据此自动调任何设置。
- **基因包**：基因页「导出 / 导入」。导出只含 `published` 基因的 `type/name/purpose/trigger/body/tags`；导入逐条校验与密钥筛查，一律进**收件箱**（`signal='import'`，永不直接发布）。
- **侧栏徽标**：`GET /api/me/agent/inbox/count`，「RSI进化」旁显示待确认条数；不改 `/api/auth/session`。
- **建议的灰度顺序**：部署 → 对一个模型跑自检并按需设放置方式 → 在低流量模型把反思切到预检、看一天 `p95` → 开 10% 对照组跑两周 → 通知成员基因包与反馈。
- **热路径基准**：`AGENT_BENCH=1 npx vitest run tests/unit/agent/hotpath-budget.test.ts` 打印 p50/p95/p99；常开断言只要求 P95 < 60 ms。
- 未做（留给后续）：自适应降频、逐模型预检开关。组织指引已在三期（§17.10）交付。

### 17.10 三期：组织指引、试算与「建议是否真的送达」

- **组织指引（管理员发布的只读共享知识）**：「智能能力 → 组织指引」页签。管理员写「代码规范 / 术语 / 提交格式」这类条目，按**模型**与**档位**生效（留空 = 全部；管理员账号不按档位过滤），经与基因/记忆**同一个信封**送达，信封头在有指引时为 `v1-2026-11+org`，`<org_guidance>` 小节排在 `<memory>` 之前。成员在「RSI进化 → 概览」只读地看到适用于自己的条目，不能改。默认关闭（`agent_config.guidance.enabled=false`），关闭时对请求与响应**逐字节零影响**。
- **三条边界（界面与文档都这样写）**：① 成员关闭总开关、管理员停用该成员、请求带 `x-aragon-agent: off`，指引**也不送**；② 该模型没有任何加持（模型未启用）时指引**也不送**——指引只搭已被加持的请求的便车；③ 放不下预算的条目**整条跳过并记录，绝不截断**。**必须永远生效的文本请继续用路由的 `systemPrompt`，不要用组织指引。**
- **预算**：指引有自己的子预算（默认 `budgetUnits=800`，`retrieveTopK=2`），排在审阅之后、置顶记忆之前，并先为置顶记忆预留额度，所以把它调到 2000 也挤不掉成员置顶的记忆。默认三池之和（记忆 1200 + 基因 1600 + 指引 800 = 3600）大于总预算 3200：满载时相关记忆与基因预览会先被挤；页签里在开启指引后会提示并给出「把总预算调到 N」的一键建议（只填表单，不自动保存）。默认值不动，否则「全部关闭 = 与现状逐字节一致」就不成立。
- **试算**：页签右上「试算」。选模型、档位、写一句话，看到会送达哪几条、没送达的是为什么（已停用 / 模型不符 / 档位不符 / 与这句话不相关 / 预算放不下）。试算与真实请求共用同一个选择与组合函数，且不写库、不审计、不调用任何模型；它给出的是「只看指引」的上界（没有某个成员的置顶记忆与待送审阅）。
- **导入 / 导出**：`format: 'aragon-guidance'`；导出不含 id、统计、作者与启用状态；导入（≤ 50 条、≤ 512 KiB）**一律建为草稿**（`enabled=0`），逐条校验与密钥筛查，命中密钥返回 `422 AGENT_SECRET_DETECTED` 且不回显。写入、导入都过同一个 `validateGuidanceInput`。
- **透明**：响应头 `x-aragon-agent` 多一段 `guidance=<n>`（只有计数），日志的 `agent_applied` 多一段 `o<n>`（如 `r1o2g3m1`），活动流的注入行展开可见指引标题，成员「预览」页的依据表有 `org` 来源。条目的 `served_count` 是全局累计「注入即记」，不是 2xx。
- **建议送达真相**：反思建议现在分三态——已送达 / 等待送达（异步建议还在等该会话的下一次请求）/ 未送达（过期未送、被更新的评审覆盖、预算放不下或上游失败）。只有**上游返回 2xx 之后**才会翻转为「已送达」，且只有已送达（或三期之前的旧行）才能 👍/👎，「有帮助率」的分母同步收窄。记账缓冲丢项时偏保守（显示未送达），不会反向。
- **灰度顺序**：部署 → 在页签里先**不开总开关**，建 2–3 条 → 用**试算**对几个真实模型/档位逐条验证 → 打开 `enabled`，条目 `models` 先收窄到低流量模型 → 观察 `served_count` 与活动流 → 逐步放宽。
- **环境缺口（本仓库的验证无法替代）**：真实上游的兼容性自检、Anthropic 对「带 `tool_use` 历史是否要求声明 `tools`」、真实客户端抓包校对信封标签表、真实预检 p95 都**没有**在有真实上游与客户端的环境里验证过，见设计文档 P3-21 的上线前人工清单；在做完之前不要对外宣称它们已验证。
- 未做（留给后续）：指引的版本历史（导出包 + 导入是现成的回滚手段）、按用户/按组的指引、指引的 A/B 对照、LLM 自动改写指引、成员逐条关闭指引。

### 17.11 四期：能力感知（不装 Skill，也让 Agent 知道路由站能画图 / 配音 / 做视频 / 找素材）

- **解决什么**：用户只把 AragonRouter 当 LLM API（Base URL + `ar-` Key）接进 Claude Code / Codex / Cline / Cursor，没装任何 Skill。当用户说「画一张猫的海报」「给这段文案配音」「找几张海边的图」时，路由站在转发这次 LLM 调用的同时，**在发给上游模型的那一份请求里**用最小代价告诉主 Agent：用哪个能力、调哪个端点、怎么认证、结果怎么取。增强发生在路由站这一侧，客户端什么都不用装。默认关闭（`agent_config.capability.enabled=false`），关闭时请求体、响应头、`agent_runs`、DB 写入与升级前**逐字节一致**。
- **挂在「反思」之下，不新增功能开关**：沿用反思的档位矩阵、逐模型开关与成员开关，外加总闸 `capability.enabled`。所以成员的「反思」关闭、或该模型没开反思时，能力提示也不会出现（成员页会灰显并写明）。快速模型**不是必需的**：词表与缺口检测不需要它。
- **三层渐进披露（上下文占用的硬约束）**：L0 无意图时注入 **0 字节**；L1 意图命中时注入一张能力卡（单卡约 320–460 字符，公共头约 550 字符 + 一枚约 170 字符的通行证，整块默认预算 2000 单位，装不下先降为压缩形、再装不下**整张丢弃并记 `degraded`，绝不截断**）；L1b 是卡片之后同一任务内 ≤ 360 字符的续接提醒（视频轮询默认 12 个轮次，其他 4 个）；L2 是 `GET /api/v1/capabilities/{id}/guide`（Markdown，≤ 6 KB），只在 Agent 自己去取时才出现，**不进请求体**。
- **三个触发来源**：① **词表**（中英，带反例与代码上下文过滤，微秒级、无网络，只读**用户新输入**，从不读工具结果）——第一轮没有工具调用、反思根本不会触发，所以必须有它；② **快速模型的第二个职责**：同一次反思调用多回答一问「完成目标是否明显需要路由站的某项能力」，用末行 `NEED: ai_image` 回报（不新增模型调用；解析只认目录内 id，忽略一切理由文字；独占一行或跟在 `OK - on track.` 后同一行都识别），需求经独立的 `NeedStore` 送到该会话下一个请求，对照臂 / 无快速模型 / 预检模式下同样生效；③ **缺口检测**：模型自己说「我无法生成图片」时（零模型成本、同会话同能力 10 分钟 1 次）为下一个请求排队一张卡。
- **只在 Agent 真有手的时候才给「怎么调」**：从请求的 `tools` 分出执行器（shell / 脚本 / 仅 GET 抓取 / 无）。有 shell 才发 HTTP 调用卡；只有抓取工具或没有工具的客户端只收到**一句**指向 `/console/media`（Studio）的指针，不骗 Agent 去做它做不到的事。检索类能力带「保留署名」条款，视频带「先向用户确认」条款。
- **能力通行证（`arp1.`）**：Agent 通常读不到自己的 Key，也不该把 Key 放进上下文，所以卡片里带一枚 HMAC 无状态通行证：默认 20 分钟、只含卡内能力、只能用于生成 / 检索 / 导入 / 读任务 / 读资产（**不能**调 LLM 转发、`/api/me/**`、`/api/admin/**`、删除资产、取消任务），且**只能读写同一把 Key 产出的资产与任务——管理员 Key 铸造的通行证也一样**（归属收窄发生在管理员短路之前，`ownsRecord`）。配额与并发闸与直接用 Key 完全一致。**残余风险**：通行证在 TTL 内无法单独吊销（只能吊销 Key / 禁用账号），被提示注入诱导泄露后可在 ≤ 20 分钟内于该 Key 的配额内调用卡内能力；它也会出现在你的模型供应商的请求日志里（与请求的其余部分一样）。管理员可关 `pass.enabled`，卡片改为「使用与本次 LLM 连接相同的 Key」。通行证密钥由 `ENCRYPTION_KEY` 域隔离派生，**§6.12 轮换 `ENCRYPTION_KEY` 后所有在途通行证立即失效**（TTL ≤ 1 小时，无需迁移）。
- **启用顺序（运维手册）**：① 在 `/console/capabilities` 确认至少一项能力 `ready`；② 确认某个模型已开启「反思」且档位允许；③ 在「智能能力 → 能力感知」设置**对外 Origin**（生产强烈建议；留空则取请求的 `Host` 与 `X-Forwarded-Proto`，非 HTTPS 的非环回地址会告警，Origin 无法确定时**不发卡**）；④ 用「演练」卡验证一句中文、一句英文；⑤ 打开总开关；⑥ 观察 7 天的「提示 / 采纳 / 未满足」。灰度：先只对一个主力模型开反思；**不要给小模型 / 旁路模型（标题生成等）开反思**，否则它们会收到指针。
- **控制与透明**：请求头 `x-aragon-capabilities: off` 只关能力感知，`x-aragon-agent: off` 一并关闭；成员在「RSI进化 → 设置」有「能力提示」开关；响应头 `x-aragon-agent` 追加 `capability=<n>`、日志 `agent_applied` 追加 `c<n>`（如 `r1c1g2m1`）；活动流的注入行 `detail.capability` 只存能力 id、来源、形态与单位数，**不存卡片文本，更不存通行证**；`GET /api/v1/agent` 的 `capability` 块报告这把 Key 会不会被提示；成员「预览」与真实注入共用同一个组装函数（通行证显示为 `arp1.preview`，不铸造、不写库）。
- **观测与运营**：聚合表 `agent_capability_daily`（只有计数，**没有 user_id**，保留 180 天）按能力 × 来源记「展示 / 采纳 / 未满足」。「未满足」= 用户想要、但该能力对此调用者不可用（未开 / 无档位 / 未配置 / 配额耗尽），是给管理员的补货信号。**采纳率**（展示后 30 分钟内同一把 Key 成功调用了同一能力）是**上界估计**，不是因果，页面在展示 < 30 时写「样本不足」；它与「提示」并列展示，不拿它去证明「反思有效」。管理员页还有一句话**演练**与「未分类工具名」小表（用真实流量扩充执行器表）。
- **成本（本仓库实测，`AGENT_BENCH=1 npx vitest run tests/unit/agent/capability-bench.test.ts`，400 次，单位 ms，p50/p95）**：升级前的直通（计划 `ok:false`）0.056 / 0.152；仅能力有效的计划、请求无意图（含 `parseConversation` 与响应 `tap` 装配）0.096 / 0.243，**p95 比升级前直通多约 0.09 ms**，超出设计目标（增量 < 0.05 ms）；强意图、可用性缓存冷启动（含一次 HMAC 与卡片渲染）0.519 / 1.240（p95 增量约 +1.1 ms，在 < 1.5 ms 目标内）；缓存命中 0.280 / 0.631。无意图路径超标的原因是「只有能力有效」的计划以前零解析直通、现在要解析会话并装 `tap`；**后续优化方向**是「无意图时提前直通、不装 tap」，而不是放宽目标。触发时额外的上下文约 **300–450 token**（实测：公共头 + 单卡约 900–1100 字符），未触发时为 0。
- **环境缺口（本仓库的验证无法替代）**：真实客户端（Claude Code / Codex / Cline / Cursor）会不会照着卡片去调、各客户端工具名表是否完整、真实上游是否拒收尾部追加的文本、真实快速模型是否稳定遵守 `NEED` 末行协议、真实部署上 `Host` / `X-Forwarded-Proto` 是否正确转发，都**没有**在真实客户端与上游里验证过；在做完之前不要对外宣称它们已验证。浏览器走查见设计文档的「实施过程发现的方案缺陷」一节对验证范围的说明。
- **未做（留给后续，均已在设计文档登记）**：**网页文本搜索**（路由站的媒体面里不存在这项能力，需求里的「搜索」按**素材检索**解释；要做请先在媒体面新增 `web_search` 能力，然后感知层补一行 `HintSpec` 与一组词表，编译器会指出所有遗漏）、MCP / 无 shell 客户端的原生工具、日 / 韩 / 西等其他语言词表（目前由快速模型覆盖）、`request_logs` 标记「经通行证调用」、管理员自定义词表或卡片文案（会破坏「卡片全部由代码生成」，需要组织规范请用组织指引）。

#### 17.11.1 第二轮：任务入口分诊（Task Intake）与任务账本

- **要解决的问题**：第一轮里，任务刚到达的那个请求只靠词表，词表对「做个咖啡店落地页」这种隐性需求是盲的；快速模型的建议最早也要几个请求之后才送达，那时 Agent 往往已经用 CSS 渐变把主视觉「做完」了。第二轮让快速模型在任务到达的**同一个请求**里就判断一次，并在之后的请求里把调用形状补回来。设计见 `docs/plans/agent-capability-awareness/spec.md` 第 15 章。
- **入口分诊（Task Intake）**：用户的新输入到达（尾部是用户文字、不是斜杠命令、不是纯确认词）时，路由站把任务文本（头 1600 + 尾 800 字符，只含**用户**文字，从不含工具结果或助手文本）交给快速模型，让它回答「要不要、要哪些能力、一句针对该任务的 `USE` 说明」。快速模型**不**回答怎么调：调用形状、认证、通行证仍由代码从媒体面的操作表生成。`USE` 是唯一新增的自由文本，必须过白名单净化器（无 URL / 命令 / 密钥 / 标签 / 反引号 / 删除、上传、安装一类动词），不过关就整句丢弃、卡片照发；它固定出现在 `Task note:` 标签之后，信封规则句声明它不能覆盖用户指令。只有带 shell 或脚本执行器的客户端才分诊（做不到 HTTP 的客户端分诊了也只能发指针，不值得花钱和等待）；同一任务文本在会话内只分诊一次，每会话至多 6 次，同一把 Key 每分钟至多发起 6 次。
- **同请求注入与有界等待**：词表**没有**命中时，路由站最多等快速模型 `waitMs`（默认 2500 ms，钳制在 500–6000 且不超过快速模型自己的超时），按时返回就把指令式卡注入**这个请求**；词表**有**命中时（`detachOnLexiconHit`，默认开）不等待，词表卡照发，分诊转后台，结论随**下一个请求**送达。超时不丢结果：请求照常转发，调用继续跑到上限，结论晚到后寄存给下一个请求。连续 3 次等待超时会让该快速模型冷却 60 秒（其间不再等待），避免把 `waitMs` 调得低于快速模型正常延迟时每个首轮请求都白等。响应头 `x-aragon-agent` 追加 `triage=<结果>` 段，**只有五个枚举值、不含任何文本**：`hit`（等待模式按时返回并注入）、`none`（分诊认为不需要）、`timeout`（超时，结论将晚到）、`late`（本请求带了上一请求晚到的结论）、`detached`（后台模式已发起）。`NEED: none` 不是错误；快速模型不遵守协议（无 `NEED` 行）时计 `intake_unparsed` 且**不注入**，路由站不去猜。
- **任务账本与补发（`followThrough`）**：卡片只存在于发给上游的那一份请求里，客户端的历史里没有它；Agent 第 1 轮在读文件、第 2 轮想调用时，已经看不到调用形状。所以路由站为每个任务记一本账：只要 Agent 的历史里还没有对该能力的调用痕迹，就在后续的 `tool_result` 请求里补发一块**压缩调用卡**（`mode="reminder"`，含调用形状、通行证和 `Task note`）——前 3 个请求每个都补，之后每 3 个请求补一次，**至多 5 次、跨度至多 12 个请求**，Agent 一旦调用过该能力就停止。调用痕迹在解析期从**未截断**的工具输入里取（含 `Write` 写出的脚本），所以通行证很长、端点落在 120 字符之后的 `curl` 也认得出来。每次新任务到达都会先让旧账本失效（用户说「别生成图片了」之后不会再补发旧任务），晚到的旧分诊结论按任务哈希判新鲜度，过期的丢弃并计 `intake_stale`。已调用的异步能力（视频）仍按第一轮发轮询提醒。补发块在统计里记为 `sticky` 来源，所以「新卡」与「重复提醒」在来源分布与采纳率里是分开的。
- **指令式卡 `cap-v2` 与 PowerShell**：分诊开启时，**所有**能力卡（含纯词表命中的）改用指令式头 `cap-v2`：「网关已判断本任务需要下面的能力，请把它用在工作里，而不是手画、做样稿或跳过，除非用户另有说明」，并换用不再自称「可选文档」的规则句；`cap-v1` 的卡与规则句保持原样。卡片的「Call from」一行跟随客户端暴露的 shell：只有 PowerShell / pwsh 时改为「使用 `curl.exe`（不是 `curl` 别名）或 `Invoke-RestMethod`，把 JSON 写进文件后用 `--data-binary "@file.json"`」，因为 `curl` 在 PowerShell 里是 `Invoke-WebRequest` 的别名；bash 与 PowerShell 同时存在时按 bash。调用行与结果行不变。指令式卡比第一轮的卡略大（含满额 `Task note` 时更大）；整块默认预算目前仍是 2000 单位（设计文档规定：若单卡加满额 note 超过子池的 95%，只抬高默认值到 2400、不动已保存的配置），装不下的规则不变：先降为压缩形、再装不下整张丢弃并记 `degraded`。
- **成本与延迟**：每个被分诊的任务多**一次快速模型调用**，计入 `fastCallsPerUserPerDay`（默认 300，管理员与额度 0 免计），不占评审的 `maxPerConversation`；快速调用发出前被丢弃会退还额度。**隐私**：任务文本会发给你配置的快速模型的供应商；文本里出现疑似密钥（`sk-`、`AKIA…` 等）时整次跳过、不发起调用。词表盲的首轮请求会多等至多 `waitMs`——这是本轮的目的；想保持旧延迟，调小 `waitMs` 或关掉 `intake.enabled`。分诊的活动行写在 `agent_runs`（`kind='reflection'`、`detail.mode='intake'`，不存任务文本与模型原话），评审条数、`advice` 率、送达率与成员页评审计数**不含**分诊行。**已知行为**：分诊等待超时（`timeout`）与失败（`failed`）的活动行会计入成员页 / 管理员页的**失败数**（失败数按状态统计、不分 `kind`，与预检等待超时的行为一致）——等待超时本来就是管理员要看到的信号，不要把它当成评审出了故障。**实测数字**：① **卡片预算**（`tests/unit/agent/capability/card-budget.test.ts`，主工程师实测）：指令式卡带满额 240 单位的 `Task note`（全 ASCII 或全汉字），单卡与双卡都低于默认子池 2000 单位的 95%，所以 `capability.budgetUnits` 的默认值**保持 2000**，没有抬到 2400。② **热路径基准**（`AGENT_BENCH=1 npx vitest run tests/unit/agent/intake-bench.test.ts`）：在一台有负载的开发机上，「非到达」与「闸门早退」两条路径相对第一轮的 p95 增量大约在 -0.14 到 +0.09 ms 之间，等待路径的**同步部分**（到返回票据为止）约为 0 到 +0.2 ms，都在测量噪声之内。设计目标（非到达路径 < 0.02 ms、早退路径 < 0.05 ms）**没有被证明达成**：这台机器的噪声底比目标还高，所以这组数字只能说明「没有可观察的回归」，不能说明目标已满足；上文第一轮的成本数字不代表第二轮。③ **等待延迟**：真实的等待延迟（快速模型的往返时间）**没有测量**，要看上线后管理员页的 `p50 / p95 WaitMs`（见下）。
- **启用顺序（接第一轮 ①–⑥ 之后）**：⑦ 在「为什么没收到提示？」面板里对一个真实的（Key，模型）跑一次链路检查，确认 14 步全部通过；⑧ 用「试跑」对 3 句中文与 3 句英文（含 1 句反例）各点一次，确认 `needs` 合理、`note` 没被丢弃（试跑会调用一次真实快速模型，不占额度、不写活动行，但反映熔断状态）；⑨ 灰度：先对一个模型开反思、只让内部用户使用；⑩ 观察 7 天：`hit / timeout / late` 比例、延迟 p50 / p95、采纳率、`noteRejected`。延迟不可接受就调小 `waitMs`（最低 500）或关 `intake.enabled`；`p50 > waitMs` 时冷却器会自动让位，根治办法是换更快的快速模型。
- **回滚（两步，不是一步）**：① 把 `intake.enabled` **和** `intake.followThrough` **都**关掉，请求体、响应头与 `agent_runs` 写入逐字节回到第一轮行为（只关其中一个只关掉对应的那一半：只关 `intake.enabled` 时首个请求与第一轮相同、仅 `tool_result` 续接把 `continue` 换成 `reminder`；只关 `followThrough` 时续接回到第一轮的 sticky）；② 再关 `capability.enabled` 回到升级前。本轮**没有** DDL、没有新路由、没有新依赖，无需回滚任何迁移；`capability.enabled=false` 的部署（默认）完全不受影响，`x-aragon-capabilities: off` 仍会单次关闭包括分诊与账本在内的一切。多实例部署下分诊记忆、账本与冷却器都是进程内的：最坏是同一任务被各实例各分诊一次（受额度约束）；通行证仍是无状态的、跨实例有效。
- **第二轮的环境缺口（本仓库的验证无法替代，未验证）**：① **真实客户端**（Claude Code 的 PowerShell / Git Bash 两种形态、Codex CLI、Cline、Cursor）是否按 `cap-v2` 卡与补发块真的去调 `images/generations`——没有在任何真实客户端里跑过；② **真实快速模型**对分诊协议（末行 `NEED:`、`USE:`）的遵守率、`unparsed` 率与误报率——自动化测试只用脚本化桩模型，管理员需用「试跑」对一批真实任务句点一遍；③ **真实上游是否接受**尾部追加的文本，以及反代后 `Host` / `X-Forwarded-Proto` 是否正确；④ **等待模式的真实延迟**——上线后看 `p50 / p95 WaitMs`，再决定 `waitMs`。在这些做完之前不要对外宣称第二轮已经在真实客户端里生效。

#### 17.11.2 第三轮：能力调用闭环（到达菜单 · 失败恢复 · 采纳抑制）

- **要解决什么**：第二轮的干预只发生在「快速模型可用 + 词表命中或分诊说需要」这条窄缝里；缝外的三种情形——没配快速模型（默认值就是 `fast.target = null`）、词表为了精确率放走的隐性需求（「做个咖啡店落地页」「配个图」）、以及 Agent 真的调了但撞上 401/429/400 之后拿不到新信息——全是零字节。本轮把这三处补上，且**零 DDL、零新路由、零新依赖、零新增模型调用**（路由仍 174、表仍 50）。
- **到达菜单（`mode="menu"`）**：任务到达且没有更具体的内容替它说话时，网关附一块**确定性**文本：`ai_image POST /api/v1/media/images/generations; …` 这样的若干行 + 一句「认证用这条 LLM 连接的同一把 Key」+ 一句「需要时再调用」。实测 **306 字符（三个生成能力）/ 316 字符（穷举 20 种三连的最大值，`ai_image + ai_video + image_search`）**，硬上限 320，超限时**删 id 而不是截文本**；与 `capabilityUnits` 的最小值 400 之间留 84 单位余量，并有「`budgetUnits=400` 时菜单仍发出」的用例。**不铸通行证**：菜单是背景知识，不是「网关判定这个任务需要它」，无差别发证等于把凭证发给每个任务。
- **9 道门**（全部满足才发）：`menu.enabled` 开；分诊**没有替这次到达说话**（`triage` 为 `null` 或 `none`，`hit` / `timeout` / `detached` 都不发）；有会话键；到达（菜单自己的阈值 `minCjkChars=3` / `minChars=8`，「画只猫」也算任务）；客户端有 shell 或脚本工具；`listUsableCapabilities` 非空；能解析出 ORIGIN；本任务还没发过菜单；`exclude` 之后仍 ≥ 1 个。任一不满足只进内存计数器（`capability_menu_*`），不写 `agent_runs`。
- **失败闭环**：把 `MEDIA_ERROR_CODES` 的 **28 个码穷举**映射成 5 种动作——`recover`（1：`authentication_error`，重铸通行证，≤3 次）、`escalate`（7：请求体形状错，换一次**字段级块**，字段从 `MEDIA_OPERATIONS` 派生、每任务 1 次、整块 ≤ 900 字符）、`wait`（8：限流 / 配额 / 上游忙，一行「稍后重试」+ 静默 2 轮，每任务 ≤ 3 次）、`terminal`（6：这枚 Key 永远调不通，一句终态 + Studio 出口，每任务 1 次并清空账本该项）、`silent`（6：其中 4 个只有管理端能触发，客户端路径上**不产生任何注入**）。
- **错误码怎么读得到**：工具结果预览固定裁到 160 字符且只留头部，而 `{ error: { message, code } }` 里的 `code` 排在 `message` 之后。因此 digest 解析期新增 `ToolResultSketch.mediaCode`，从未截断的原文抽取（上限 2000 字符，与既有 `mediaTraceOf` 同一位置、同一量级）；分类器先读它，读不到才回退扫预览。
- **账本 v2**：`TaskLedger` 从 7 个字段扩到 12 个（`escalations` / `waits` / `terminal` / `lastError` / `mutedUntilTurn`），`carryLedger` 保证升级块**不清零**已有计数；账本仍只由卡片打开，但**失败会惰性开账**——只收到过菜单的会话因此也能拿到终态，这是本轮最关键的一处修正。
- **采纳抑制**：客户端压缩历史后「已调用」判定会失效，于是用一条**只读**索引查询（`request_logs` 的 `api_key_id + capability + status < 400 + created_at >= 任务起点`）把事实查回来，命中即静默并从账本删该 id；每请求至多查 `maxCards` 次，数据库异常一律 fail-open（最多多提醒一次，绝不抛错）。
- **透明与观测**：响应头 `x-aragon-agent` 的 **`capability=<n>` 语义不变**（`n` 恒为 1，按「块」计，不改已发布契约）；`agent_runs.detail.capability` 增加 `reactsTo`（失败响应块专有）与 `mode=menu`；链路解释从 14 步扩到 **15 步**（第 15 步 `menu`，code 取 `ok / off / superseded / no_arrival / no_executor / no_usable / no_origin / already_shown / empty`）；日聚合新增 `source='menu'`，`stats.ts` 同时对**未知来源**兜底成 0，回滚后旧代码也不会把分布算成 `NaN`。
- **开关与回滚（三步任一）**：① 关 `capability.menu.enabled` 与 `capability.failureRecovery.enabled` → 逐字节回到第二轮；② 关 `capability.enabled` → 回到第一轮之前；③ `git revert`（无 DDL / 无路由 / 无依赖）。灰度建议：先在「能力感知 → 设置」确认两个新开关为默认开、`maxIds=3`，用「演练」跑 3 句中英任务看 `menu.wouldShow=true`，再对一个主力模型 + 一把真实 `ar-` Key 观察 24 h 的 `agent_capability_daily.source='menu'` 与 `capability_failure_*` 计数，最后看 7 天采纳率（样本 < 30 显示「样本不足」）。
- **成本**：菜单 306–316 字符（≈ 80–100 token）/任务，每任务至多一次；升级块 ≤ 900 字符且每任务一次；终态一句 ≤ 300 字符（实测 210）；`wait` 只发一行 ≤ 200 字符。**不触发时 0 字节。**
- **热路径**：`AGENT_BENCH=1 npx vitest run tests/unit/agent/capability-bench.test.ts` 的三条基准照旧，常开断言只有「非到达路径 p95 < 60 ms」；本轮相对第二轮的增量是**观测值、只打印、不做门禁**（第二轮把目标定在 0.05 ms 未达成，如实登记，不在同一噪声带里立新规矩）。
#### 17.11.3 第四轮：可重试判定、任务级错误与平台化指南（第二批）

- **要解决什么**：第三轮让失败第一次会被回答，但回答的依据是**码**，而「能不能重试」不是码的属性——`502 upstream_unavailable` 同时表示「地址连不上，一个字节都没发（重试免费）」和「上游已处理（重试可能重复计费）」。于是修复后 Agent 收到的第一句反而是「rate limited or busy，别重试，或者告诉用户」，比没人说话更糟：它会把结论写进 TODO 后结束任务。本轮把「这一字节发出去了吗」变成**服务端判定**，并让任务级失败第一次能被认出。
- **`retryable` 进错误信封**：`respondToCapabilityFailure` 对 `unreachable` 写 `retryable: true`、其余写 `false`；`egress_unavailable`（机场链路）走另一条出口，用 `EgressError.requestSent === false` 判定。旧客户端忽略多余字段即可，无破坏性。
- **`retry` 是第六种动作**：失败动作表从「28 个请求级码」扩为「28 + 6 = 33 个码的并集」（`invalid_provider_response` 两边都有，只出现一次）。`retryable: true` 时动作改为 `retry`，注入一句「这次没发出去、没计费，现在免费，重试一次再读结果」；**不设静默**（一个可证明没发出的失败不该被静音），改用两道上限防重放：每任务 `retryPerTaskMax = 2`，外加按失败结果的 `tool_use_id` 去重（同一段工具结果被重放只回答一次，`AC-CG-11` 仍然成立）。
- **任务级码不再哑火，且归得到能力**：`JOB_ERROR_CODES` 的 6 个码进入同一张表——`submission_unknown` 的默认动作是终态（「可能已到上游，先读 `/media/jobs` 再决定，别盲目重提」）；`upstream_generation_failed` / `upstream_task_expired` / `local_deadline_exceeded` 升级到字段级块；`asset_download_failed` 只说「文件已生成、下载失败，重新取资产，**不要**再提交一次生成」（避免一份视频付两次钱）。归属不再靠 `/media/jobs/` 这个共享路径（第二个异步能力上线即归错），第一来源改为响应体自带的 `capability` 字段，其次才是提交路径。
- **`retryable` 与 `capability` 在解析期提取**：错误信封写的是 `{ message, code, ...extra }`，`retryable` 排在最后；`ToolResultSketch` 只留 160 字符预览，真实会话里光是命令回显就超过 160 字符。所以 `ToolResultSketch` 新增 `mediaRetryable` / `mediaCapability`，与 `mediaCode` 一样从未截断的原文（2000 字符预算）提取——否则 `retry` 分支会永远不触发，且**静默**。
- **指南平台化（`?shell=`）**：`GET /api/v1/capabilities/{id}/guide` 新增 `?shell=posix|powershell`（非法值 400，与 `lang` 同风格）。PowerShell 下示例改教 `curl.exe … --data-binary '@body.json'`（裸 PowerShell 里 `curl` 是 `Invoke-WebRequest` 的别名），并明确写出「非 ASCII 请写 UTF-8 文件，不要内联」——这正是本次事故里 Agent 自己摸出来的做法。错误表新增 `upstream_unavailable`（讲 `retryable` 语义）、`too_many_jobs` / `too_many_inflight`（按 `Retry-After` 等待），异步能力再加一句任务级码总述。API 参考升到 `docsVersion 1.9.0`，`capability-guide` 操作补登记 `shell` 参数；错误码参考表里的 `upstream_unavailable` 与 `egress_unavailable` 也写明了 `retryable` 的判据。
- **字节预算**：指南仍在 `guideMaxBytes` 6144 之内，超预算时先丢整段 `Limits:`，所以验收改成 **6 能力 × {en, zh-CN} × {posix, powershell} = 24 组合**逐个断言「≤ 6144 且 `Limits:` 一项不少」。评审节点补一句 `retryable` 的判据说明后实测最大一组 3058 B（ai_video / zh-CN / powershell），余量 3086 B。
- **明确不做**：自动重发（`F3′b`，付费 POST 的双计费红线）、`U+FFFD` 编码守卫（`F9`，本次 GBK 字节恰好构成合法 UTF-8，守卫拦不住同类只会给假安全感）。
- **仍未验证（诚实标注）**：真实 `aragonagent-cli` 端到端复跑需要先把这两批部署到 `skillrouter.net`，本轮只在仓库内用真实响应字节验证了分类与文案；真实客户端是否会读到信封尾部、以及机场链路（生产 `capability_provider_egress` 为空）都还没有线上实测。
- **已知限制 L-CG-1..L-CG-8**（原样保留，不粉饰）：① 菜单不铸通行证，读不到自己 Key 的客户端拿到菜单后仍需走 `GET /api/v1/capabilities/*/guide` 或 Studio，或**真的去调一次并失败**——后者由失败闭环接管；② 管理员不能重排或编辑菜单文本（顺序 = `CAPABILITY_IDS`），`menu.maxIds` 只能调小且与 `maxCards` 互相独立；③ 分类器只认**工具结果里**的错误码，客户端只回 `exit code 22` 时它看不到；④ 账本、菜单 hash、静默计数都在进程内存里，重启即清空、多实例不共享；⑤ **未验证**：真实客户端会不会照着菜单去 `GET /api/v1/capabilities`、真实快速模型与「分诊 none 后菜单接手」的组合体验、真实媒体上游的错误体是否与文档一致（本地只对桩响应验证）、反代下 `Host` / `X-Forwarded-Proto` 的 ORIGIN 推导；⑥ `request_logs.capability` 只记媒体调用，用户手工在 Studio 里做的不算；⑦ 28 个码里 4 个只有管理端能触发，`AC-CG-07` 证明的是**枚举完备性**而不是路径覆盖度；⑧ `wait` 那一行给不出准确秒数（`Retry-After` 是响应头，不进工具结果）。

---

## 18. 订阅与支付（四档套餐 · 模拟支付 · ZPay）

> **上线前必读：默认是「模拟支付」。** 全新部署下，任何成员走完一遍收银流程就能**免费**开通任意套餐（包括企业版）。这是为了让整套流程开箱即可演示与联调；**任何面向公网的部署，请先在 `/console/settings` 的「支付与订阅」卡片把支付方式切到「真实支付 · ZPay」**。管理员页顶部在模拟模式下有常驻警示条，概览接口 `GET /api/admin/billing/overview` 的 `mockModeOn` 可供运维探测（公开的 `GET /api/billing/plans` **不会**暴露支付模式）。

### 18.1 它是什么

- **四个套餐**：免费版 `free` / 基础版 `basic` / 高级版 `advanced` / 企业版 `enterprise`，默认标价 **0 / 0.10 / 0.20 / 0.50 元（每 30 天）**。价格与全部限额是 `billing_plans` 表里的**数据**，管理员在 `/console/subscriptions` 的「套餐」页改，不改代码。套餐固定为这四个 id（属性可改，不增不删）。
- **订阅即权限**：套餐决定该成员 `ar-` Key 的 ① 模型档位（经 `billing_plans.tier` 投影到 `users.tier`，现有三张授权矩阵零改动）② 每月请求数 ③ 每月 Token 数 ④ 每分钟请求数（RPM）⑤ 可持有的有效 Key 数 ⑥ AI 媒体能力日配额倍率。网关在转发**之前**一次性判定，超额直接 `429`，**不触达上游、不扣额度**。
- **预付费、无自动续费**：ZPay 是一次性扫码支付。订阅 = 买一段时长（1–12 个 30 天周期）；到期自动回到免费版；到期前可续费叠加。同档续费顺延；**升级**（目标现价更高）立即切换，已付剩余价值按天折抵；付费期内**不能降级**（可取消订阅后再买低档，或等到期）。
- **管理员与系统级 Key 不受套餐限制**（与既有的档位 / 媒体配额语义一致）。「根管理员」在本仓库里就是所有 `admin`（只有 `admin` / `member` 两种角色），支付配置检查集中在 `assertBillingConfigAdmin` 一个函数，将来引入 root 标记只改这一处。

### 18.2 默认套餐

| | 免费版 | 基础版 | 高级版 | 企业版 |
| --- | --- | --- | --- | --- |
| 标价 / 30 天 | 0 | 0.10 元 | 0.20 元 | 0.50 元 |
| 模型档位 | basic | standard | premium | premium |
| 月请求数 | 1,000 | 10,000 | 50,000 | 不限 |
| 月 Token 数（输入+输出） | 200,000 | 2,000,000 | 10,000,000 | 不限 |
| 每分钟请求数 | 10 | 30 | 60 | 300 |
| 有效 Key 数 | 2 | 5 | 10 | 50 |
| 媒体日配额倍率 | ×0.5 | ×1 | ×2 | ×5 |

需求里写的是「0.1 / 0.2 / 0.5 元」三个价格对应四个版本：按顺序取 基础 0.10、高级 0.20、企业 0.50，免费为 0。这是纯数据，改价不改代码。

### 18.3 管理员：配置与日常

- **设置页「支付与订阅」卡片**（仅管理员）：支付方式（模拟 / 真实）、ZPay 接口地址 / 商户 ID / 商户密钥、站点公网地址（决定回调地址）、渠道（支付宝 / 微信）、回调后二次查询确认、订单有效期、套餐限额执行总开关。商户密钥用 `seal()`（AES-256-GCM）加密入库，**任何响应都不回显**，只显示 `••••` + 末四位；`scripts/rotate-encryption-key.mjs` 的 `SEALED_SETTINGS` 已包含 `billing.zpay.key_enc`。
- **切到真实支付**：配置不完整时被拦并列出缺项；填全后还需输入确认词 `ZPAY`。**永不静默回落到模拟**：真实模式下 ZPay 不可达只会让下单失败（`502 payment_gateway_unavailable`），绝不会"顺手"开通订阅。
- **切回模拟 / 清除密钥**：回调、主动查询、重查与节拍兜底**只依赖 ZPay 凭证是否完整，不看当前模式**，所以切回模拟后在途的真实付款仍会被正常处理；存在在途 ZPay 订单时，清除密钥被拒（`409 key_in_use`）。换成**另一个**密钥不受限，但要先在商户后台同步更换。
- **订阅管理 `/console/subscriptions`**：订阅（增 / 删 / 改 / 查：授予、改套餐、改到期日、延长天数、清零用量、撤销）· 订单（重新查询、标记退款）· 套餐（价格 / 限额 / 文案 / 映射档位 / 启用）· 事件（审计时间线）。管理员授予的订阅可以**没有到期时间**（永久）；管理员授予不产生订单、不折抵。
- **需人工处理的订单**：履约时用户状态可能已变（又买了别的套餐、被管理员改过、迟到的付款）。系统**永不降级、永不抛错**：钱已收则订单置 `paid`，但若无法安全地改订阅，则 `fulfilled_at` 保持空并记 `fulfillment_skipped`，订单出现在订单页「需人工处理」筛选与概览计数里；处置方式是标记退款，或手工补偿订阅后在订阅 PATCH 里带 `resolveOrderId`。
- **账号管理页**：档位下拉改为只读的「套餐」徽标 + 「管理订阅」按钮。`PATCH /api/admin/users/{id}` 的 `tier` 仍可用（既有契约），但它是**应急覆盖**：会记 `tier_manual_override` 事件，并在下一次订阅事件时被投影覆盖——**以订阅为准**。

### 18.4 接入 ZPay（协议要点与自检清单）

协议按 `Z-PAY-Install` 技能实现（易支付 EPay 协议）：`POST {apiUrl}/mapi.php`（表单，**不是 JSON**，不带 `return_url`）下单；MD5 签名（过滤空值与 `sign`/`sign_type`、键名 ASCII 升序、`k=v&` 拼接、**值不做 URL 编码**、末尾直接拼密钥）；异步通知是 **GET**，应答纯文本 `success`/`fail`；`GET {apiUrl}/api.php?act=order` 主动查询兜底。回调固定顺序：取参数 → 凭证完整 → **验签（先于任何数据库访问）** → `pid` → `trade_status` → 订单 → provider → **金额（整数分比较）** → 回调后二次查询（默认开，3 秒超时）→ 幂等履约。`clientip` 取校验过的 `x-forwarded-for` 首项 / `x-real-ip`，不合法回落 `127.0.0.1`。

上线清单：① 公网 HTTPS 的站点地址；② 在 ZPay 商户后台配置回调地址（设置页只读展示并可复制），`curl` 该地址应返回 `fail` 而非 404；③ `ENCRYPTION_KEY` 已备份；④ 先用 0.01–0.10 元真实小额跑一遍；⑤ 确认回调可达后再对外开放。

> **真实环境待验证：** ZPay 协议依据技能文档与固定签名测试向量（`177c92cb30cabf260c9a49ad69cbe62c`）实现，并用 loopback 桩在单元 / 集成测试中覆盖了下单、验签、回调、查询、超时与宕机；**没有**用真实商户账号做过联调。不同易支付实现的 `status` 类型（整数 / 字符串）、`msg` 文案与 `img` 字段可能略有差异（解析层已对 `status`、`payurl/qrcode/img` 做兼容），设置页「测试连接」的分类只用于提示。移动端 H5 支付流程也未在真机验证。在做完之前不要对外宣称真实支付已验证。

### 18.5 成员：订阅与使用

`/console/billing`：当前套餐 / 到期 / 用量进度（请求、Token、Key 数，80% 起 warning、100% danger）、四张套餐卡（按钮随报价：购买 / 续费 / 升级 / 不可降级）、订单记录。结账弹窗三步：确认订单（周期、渠道、报价明细）→ 支付（模拟收银台，或 ZPay 二维码 + 每 3 秒轮询 ≤ 5 分钟）→ 结果。关闭弹窗不丢订单（保留订单有效期），回到页面可「继续支付 / 取消订单」；若已经付款，系统仍会为该订单开通，无需重复支付。同一用户同一时刻至多一张 `pending` 订单，每小时最多创建订单数按当前支付方式分档：模拟支付 30 张、ZPay 10 张（限流本是为保护真实网关，所以演示用的模拟模式更宽松；计数含已取消与被取代的订单）。

### 18.6 套餐如何作用于 API 调用

- **闸门位置**：`/api/v1/messages` 与 `/api/v1/chat/completions` 在模型授权之后、`relay` 之前调用 `authorizePlanUsage`；转发主路径不改。`/api/v1/agent`、`/api/v1/capabilities*`、`/api/v1/media/*` **不计入**套餐请求数 / RPM（媒体有自己的日配额与倍率）。
- **判定顺序**：RPM（只读）→ 月请求数 + 月 Token 数（一条原子 `UPDATE`，N 个并发请求对限额 M 恰好放行 M 个）→ 两关都过才写入 RPM 窗口，被月额度拒绝的请求不占 RPM。
- **拒绝形状**：`429`，`error.type=rate_limit_error`，消息以稳定前缀开头：`plan_rate_limited:`（带 `Retry-After`）/ `plan_quota_exceeded:`（带 `x-aragon-plan`、`x-aragon-plan-resets-at` 与 `x-should-retry: false`）；响应体另含结构化字段 `error.code / plan / limit / window / resets_at | retry_after_s / upgrade_url`，Agent 与 SDK 不必解析自然语言（详见 18.10）；写一行 `status=429` 的审计日志（`request_logs.error` = `plan_rate_limited` / `plan_quota_exceeded`）。上游 5xx 退还请求额度，4xx 不退。
- **用量窗口**：免费版为 UTC 自然月；付费订阅（含永久授权）为**自 `period_start` 起每 30 天滚动的计量周期**，买 12 期的用户每 30 天获得一份新额度；续费不重置，升级 / 管理员改套餐重置。重置时刻见 `usage.resetsAt`。
- **自查**：`GET /api/v1/plan`（`ar-` Key）返回 `{plan, period, limits, usage, exempt}`，CLI / Agent 可在撞墙前读余量。
- **Key 数上限**：成员自助创建与 Skill 安装票据受限（`400`，消息以 `plan_key_limit:` 开头）；管理员经 `/api/admin/keys` 代建不受限但计入数量；降级后已超出上限的存量 Key **不会被吊销**，只是不能再新建。
- **失败即关闭**：套餐读取异常时按免费版限额处理（不放行）；`billing.enforcement=off`（设置页「套餐限额执行」）一键旁路，此时只保留订阅 / 订单 / 档位投影，不再拦截请求（用量仍在计数）。

### 18.6.1 软上限与已知局限

- **Token 额度是事后计量的软上限**：预占只数请求，不估算 Token；一次放行的请求最多使该窗口超出"该请求自身的 Token 数"。流式请求中途断开没有 Token 数则不计。请求数是硬上限。
- **成本（本仓库实测，`BILLING_BENCH=1 npx vitest run tests/unit/billing/gate-bench.test.ts`，400 次放行请求，内存库）**：闸门 p50 0.046 ms / p95 0.139 ms，在 < 0.3 ms 的设计目标内；转发主路径不改，被拒请求不触达上游。
- **RPM 窗口在进程内存里**：重启清零、多实例不共享（项目本就声明单进程单实例）。
- **回填覆盖不到 RPM 与 Key 数**（见 18.8）：免费版默认 RPM = 10 对 Agent 类客户端偏紧，可直接在「套餐」页调高（数据，无需发版）。
- **不做**：自动续费 / 代扣、套餐新增删除与年付优惠、向 ZPay 发起真实退款（「标记退款」只记账，请在 ZPay 后台手工退款）、发票、邮件 / 站内信通知、多实例共享 RPM。

### 18.7 API 速查

| 路由 | 守卫 | 说明 |
| --- | --- | --- |
| `GET /api/billing/plans` | 公开 | 套餐目录（不含支付模式） |
| `GET /api/billing/zpay/notify` | 外部（验签） | ZPay 异步通知，纯文本应答 |
| `GET /api/v1/plan` | `ar-` Key | Key 持有者自查套餐与余量 |
| `GET /api/me/subscription` · `GET …/quote` · `POST …/cancel` | 会话 | 当前订阅 / 报价 / 取消 |
| `GET·POST /api/me/orders` · `GET·DELETE /api/me/orders/{id}` · `POST …/{id}/mock-pay` | 会话 | 订单与模拟收银台 |
| `GET·PATCH /api/admin/billing/config` · `POST …/config/test` | 管理员 | 支付配置与连通性测试 |
| `GET /api/admin/billing/plans` · `PATCH …/plans/{id}` | 管理员 | 套餐 |
| `GET·POST /api/admin/billing/subscriptions` · `GET·PATCH·DELETE …/subscriptions/{userId}` | 管理员 | 订阅增删改查 |
| `GET /api/admin/billing/orders` · `GET …/orders/{id}` · `POST …/requery` · `POST …/mark-refunded` | 管理员 | 订单、重查、标记退款 |
| `GET /api/admin/billing/overview` · `GET …/events` | 管理员 | 概览（含支付通道健康与 30 天趋势）与审计时间线 |
| `GET /api/admin/billing/orders/export` · `GET …/subscriptions/export` | 管理员 | CSV 导出（≤ 5000 行，写审计事件） |

信封沿用 `{data}` / `{error:{message,code}}`；金额一律**整数分**（字段名以 `Cents` 结尾），时间为 epoch 毫秒。稳定错误码：`invalid_plan` `invalid_periods` `invalid_pay_type` `downgrade_not_allowed` `permanent_grant_no_renew` `plan_not_purchasable` `order_rate_limited` `payment_gateway_unavailable` `billing_not_configured` `confirmation_required` `key_in_use` `admin_not_billable` `nothing_to_cancel` `order_not_cancellable` `not_a_mock_order` `mock_mode_off` `order_not_pending` `not_a_zpay_order` `order_not_refundable` `subscription_exists` `no_subscription` `free_plan_immutable_field` `order_superseded` `order_not_pending_attention`（改名即破坏性变更）。

### 18.8 升级、回填与回滚

- **升级**：首次启动自动建 5 张表（`billing_plans` / `subscriptions` / `payment_orders` / `subscription_events` / `plan_usage`）、写入默认套餐（`INSERT OR IGNORE`，重启不覆盖管理员改动），并做一次**存量用户回填**：以 `users.tier` 映射基线套餐（basic→免费、standard→基础、premium→高级），再向上取第一个能容纳其近 30 天请求数与 Token 数的套餐，授予**永久**授权（`source='legacy'`）；免费且容得下的用户不建行。以设置键 `billing.backfill_done` 标记完成，之后清空订阅表也不会重复回填。**回填不覆盖 RPM 与 Key 数**（存量 Key 不吊销，只禁新建）。可先把「套餐限额执行」设为关观察一段时间。
- **环境变量**：仅 `BILLING_JOBS=on|off`（默认 on）。`off` 不起 60 秒维护节拍（到期降级、订单过期、ZPay 兜底查询、迟到付款清扫、留存清理）；功能仍然正确，因为过期是**惰性 + 节拍双保险**，读到 `period_end <= now` 即当场降级。其余配置都在设置页，不在环境变量里。
- **留存**：用量窗口 400 天、事件 730 天、终态非财务订单（失败 / 取消 / 过期）400 天；`paid` / `refunded` 订单与事件**不随账号删除而删除**（只删当前态订阅与用量，订单冗余保存 `username_snapshot`）。
- **回滚**：删除 5 张表与 `billing.*` 设置键即可还原；`users.tier` 保留当前值（本来就是合法 tier）。软回滚：`billing.enforcement=off` + `BILLING_JOBS=off`。

### 18.9 验证与范围

单元 / 集成 / UI 测试覆盖：定价与折抵表驱动、签名固定向量、回调十步、并发履约只开通一次、履约漂移五种分支、下单并发协议（`order_superseded`）、用量窗口滚动、闸门原子预占与失败即关闭、Key 数上限、媒体倍率、回填、维护节拍、密钥泄漏扫描、路由鉴权矩阵；集成测试用真实 socket 与 loopback 桩 ZPay 走完「模拟支付全流程」「真实支付全流程（含重复回调、篡改金额、网关宕机）」「升级折抵与到期」。**未覆盖**：真实 ZPay 商户账号联调、真机 H5 支付、真实客户端（Claude Code / Codex 等）在 429 下的行为；第 2 轮新增的未验证项见 18.10。

### 18.10 第 2 轮增量：加固、运营与走查

设计见 `docs/plans/subscription-billing/spec.md` §15（W2-1…W2-9，RD-1…RD-9，AC-15…AC-26）。本轮不引入新表 / 新列 / 新错误码；新增 2 条路由（路由总数 174）、1 条幂等索引 `idx_sub_events_order`、1 个事件种类 `admin_export`、4 个明文设置键 `billing.health.*`。

- **迟到付款清扫**（W2-1）：ZPay 二维码可能比我方 30 分钟订单窗口活得更久，自托管常在内网 / NAT 后，GET 回调到不了。维护节拍对 `expired / cancelled` 的 ZPay 订单在创建后 **24 小时内**按阶梯主动查询（关闭后 10 分钟内每分钟，之后每 5 分钟，2 小时后每 30 分钟；每拍至多 10 单）。**只有"网关报告已付且金额（整数分）相等"才履约**；金额不符只写一条 `amount_mismatch` 事件（每单至多一条）且不再查询；网关不可达 / 超时 = "未知"，订单保持原状，之后仍可入账。`mock` 与 `failed` 订单从不清扫。清扫只依赖 ZPay 凭证完整，不看当前模式。`BILLING_JOBS=off` 时不跑清扫，此时迟到付款只能靠回调与管理员「重新查询」。
- **节拍熔断**（W2-2）：网关查询单次 5 秒超时，同一拍内第一次失败或累计超过 20 秒即熔断（之后的订单本拍直接视为"未知"，不发请求、不推迟其 `last_queried_at`）。订阅到期与留存清理排在网关工作之前，不受慢网关影响。单拍耗时超 30 秒会 `console.warn('[billing] beat took Nms')`。
- **成员可见的交付状态**（W2-3）：`OrderView` 增 `tradeNo`（仅本人订单与收据）、`delivery`（`delivered / pending_review / not_applicable`）、`paidLate`。已收款但订阅未变更（`fulfilled_at` 为空，例如已有永久授权）的订单，结账页显示中性的"已收到付款，待处理"而不是成功，订单历史标"已支付 · 待处理"；管理员标记已处理后只写"已支付"。内部原因文本不外露给成员。
- **结构化 429 与额度横幅**（W2-4）：429 体含 `error.code`（`plan_quota_exceeded` / `plan_rate_limited`）、`plan`、`limit`、`window`（`cycle` / `minute`）、`resets_at`（额度）或 `retry_after_s`（每分钟）、`upgrade_url`（配置了站点地址时为绝对地址）。额度用尽带 `x-should-retry: false`（官方 SDK 对 429 默认重试 2 次，与有无 `Retry-After` 无关）且**不带** `Retry-After`；每分钟限流带 `Retry-After`、不带该头。`message` 前缀不变。参考文档 `DOCS_VERSION` 升到 1.6.0。成员页在用量 ≥ 80% 显示可按周期关闭的提示、100% 显示不可关闭的危险横幅；顶栏套餐徽标有圆点与 `aria-label`；价格最高的套餐用尽后 CTA 改为"联系管理员调整额度"（默认企业版不限量，仅在管理员给它设了上限后出现）。
- **管理员 CSV 导出**（W2-5）：订单与订阅各一条 `GET`（`withAdmin`，≤ 5000 行，超出带 `x-aragon-export-truncated: true`），过滤参数与列表一致；UTF-8 BOM、RFC 4180、公式前缀（`= + - @ 	 
`）加 `'`；文件名只含日期；不含密钥 / 支付链接；每次导出写一条 `admin_export` 事件。管理员账号不导出。
- **支付通道健康与趋势**（W2-6）：概览新增"支付通道"卡（最近回调 / 网关最近成功 / 失败原因）与 30 天收入趋势（真实收入实心柱，模拟收入描边空心柱，永不相加；有文本等价表）。**"网关可达"只代表 HTTP 可达且返回可解析 JSON，不代表凭证有效**（商户号 / 密钥错误时 ZPay 返回 200 + 业务错误码）；凭证是否有效只看设置页「测试连接」。"用量已达上限的成员"计数可点击，跳到订阅列表的 `usage=exhausted` 过滤（计数与过滤共用同一段 SQL，窗口算术与 `windowStartOf` 逐点一致）。
- **成员收据**（W2-7）：已支付 / 已退款订单可打开收据并打印（`@media print` 单页 A4）；模拟订单带"模拟支付 · 非真实交易凭证"水印。
- **限流分档**（W2-8）：见 18.5。

- **浏览器走查**（W2-9）：2026-11-22 用生产构建 + Edge 走查了成员页、管理员页与设置卡（亮 / 暗 × 1280 / 360 px × 中 / 英，对比度、溢出、焦点陷阱、打印单页），结果与发现的 5 个缺陷（含一个会让成员无法下单的 P1）见 `docs/plans/subscription-billing/verify/walkthrough.md`，均已修复并有回归测试。

**仍未验证（诚实清单）：**

1. 真实 ZPay 商户联调（沿用 18.4）：迟到付款清扫、金额不符处理、健康信号都只用 loopback 桩验证过。
2. **ZPay 二维码的有效期**：本轮按"订单窗口之后可能仍可支付"的最坏情形设计，24 小时窗口是常量 `LATE_SWEEP_WINDOW_MS`，联调后按实际调整；若二维码更早失效，清扫只是多发几次无效查询，无资金风险。
3. 真实 SDK / 客户端对 `x-should-retry: false` 的行为只按两家官方 SDK 的文档约定实现，未做真实客户端回归。
4. 真机 H5 支付仍未验证。

## 19. 落地页（`/`）与 RSI进化 命名

站点根路径是一个**真正的页面**，不再是重定向：`GET /` 返回 200，由 `src/app/page.tsx` 服务端渲染。
它讲清三件事——这是一个什么产品、为什么可信、怎么接进来——并且**从落地页可以进入功能界面**：
主 CTA「进入 RSI进化」直达 `/console/agent`，次 CTA「进入控制台」到 `/console`，头部另有两个
**无需登录**的公开入口 `/console/docs` 与 `/console/install`。

### 19.1 这一轮改了什么（2026-11-30 大改）

表里每一行都已经落地，测试与走查证据见 `docs/plans/landing-benchmark-rsi-redesign/verify/walkthrough.md`。

| 变更 | 位置 | 说明 |
| --- | --- | --- |
| 页面从 8 个区块变成 **10 个** | `src/app/page.tsx` | header / hero / **benchmarks** / **hexagon** / rsi / platform / proof / quickstart / closing / footer；顺序就是论证顺序：先给证据，再讲加持了什么，最后讲它怎么发生 |
| 新增 `#benchmarks`（基准对比） | `LandingBenchmarks.tsx` + `landing-benchmark*.ts` + `LandingBenchmarkChart.tsx` | 五套主流基准上「同一个模型进化前 vs 进化后 + 参照模型 + 其他主流模型」；一张哑铃图 + 一张精确分数表 |
| 新增 `#hexagon`（六边形战士） | `LandingHexagon.tsx` + `LandingHexagonChart.tsx` | 三联渲染图 + 能力覆盖雷达 + 六条边（每条都对应仓库里已发布的机制） |
| **基准数字受出处闸门约束** | `landing-benchmark-view.ts` | 标题里的「追平 / 接近 / 对标」由数据算出来；没有实测记录时**无条件**显示「示意数据」徽标与说明；首屏不出现任何未实测数字 |
| 首屏重做 | `LandingHero.tsx` + `public/landing/hero-evolution.png` | 新 `h1`「把一个模型，接成一支队伍」、装甲方块机器人主视觉、深色舞台、HUD 小卡、入场序列；图下新增对照图注（原始模型 / RSI进化加持）与一句诚实性披露「示意图，不是效果截图」 |
| 动效系统 | `tailwind.config.ts` + `globals.css` + `landing-motion.ts` | 关键帧只住在 Tailwind 配置里；滚动揭示、连线生长、数字计数、雷达展开；无 JS 与减弱动效下都是终态 |
| 三个客户端孤岛 | `LandingReveal.tsx` / `LandingBenchmarkChart.tsx` / `LandingHexagonChart.tsx` | 加上既有的 `CopyButton`，全页 4 个客户端模块；`/` 的 First Load JS 从 274 kB 升到 280 kB（+6 kB） |
| 去模板味 | 五个既有 section + 两个新区块 | 删掉每节标题上方的大写小标签、平台卡的 `01`–`06` 编号；六条能力边改为发丝线分隔的列表 |
| 锚点从 3 个变 5 个 | `landing-content.ts` / `LandingHeader.tsx` | 顺序 `benchmarks → hexagon → rsi → platform → quickstart`；锚点行并入主行的断点从 `md` 推迟到 `xl` |
| 两张渲染图 | `public/landing/{hero-evolution,rsi-forge}.png` + `design/ai/landing-warrior-{hero,forge}-v1.{txt,png}` | codex CLI 内置生图工具生成；走「色相带」契约（见 19.3）。本轮把抽象几何换成角色化机器人：首屏一台成甲战士，三联图是「素体 → 通电 → 成甲」三段同一台机器 |
| 四个扁平首屏板退役 | `public/landing/hero-rsi*.png` | 收尾带与分享卡继续从 `landing-hero-v2.png` 裁切，逐字节未变 |
| 双语字典 | `src/i18n/messages/{en,zh-CN}/landing.ts` | `landing` 命名空间 83 → 125 → **129 键**（本轮改写既有值 19 条英文 / 23 条中文、新增 4 条，每条新键都有真实渲染点）；四个 `eyebrow` 键已下线 |

**为什么基准区要受闸门约束**：仓库里没有任何实测基准记录。与其编一组数字印在页面上，不如让
组件**没有能力**把「示意」说成「实测」——标题、徽标、出处说明三个键都由
`buildBenchmarkSection` 选，`LandingBenchmarks.tsx` 只渲染它拿到的键，测试禁止该组件出现那四个
键名的字面量。补录实测数据只需要改数据文件并加一份 `docs/benchmarks/<run>.md` 账本，徽标会自动
变成「实测」，不需要改任何组件（流程见 spec §5.2.6）。

**路由行为不变**：`GET /` 仍然由 `src/app/page.tsx` 服务并返回 200。`/` → `/console` 的 307
重定向在上一轮落地页就已经删除，本轮**没有**把它加回来，也没有新增任何路由。

### 19.2 页面结构与实现约束

| 约束 | 落实方式 |
| --- | --- |
| 零数据访问、零上游请求 | 页面不调 `fetch`、不碰 `@/lib/db`、不探测 `/api/auth/session`；游客打开首页不产生任何 `/api/**` 请求 |
| **四个**客户端模块 | `CopyButton`（既有）+ `LandingReveal` / `LandingBenchmarkChart` / `LandingHexagonChart`（本轮新增）；其余组件全是服务端组件，结构测试逐名钉死 |
| 服务端渲染的就是终态 | 孤岛的初始 state 就是动画结束态（`data-stage="2"`、`data-reveal="static"`、雷达是完整六边形）；无 JS 的访客与爬虫拿到完整内容 |
| 视觉不另起一套 | 只用 `globals.css` 的 C10 令牌与 `tailwind.config.ts` 的映射：`max-w-console`(1200px)、`rounded-card`(8px)、`--brand`(#3ecf8e)；不新增颜色令牌 |
| 动效是一张白名单，共六种 | `animate-fade-in` / `animate-rise-in` / `animate-breathe` / `animate-seam-sweep` / `animate-plate-glint`（首屏）+ `animate-ignite`（`#hexagon` 三段标签）。每个类只许出现在 `structure.test.ts` 的 `OWNER` 表指定的那一个文件里，双向校验；关键帧只在 `tailwind.config.ts`，`globals.css` 仍然没有 `@keyframes` |
| 无 JS 可读 | 滚动揭示只在元素位于首屏之下时才 arm，且减弱动效下永不 arm；图表与雷达的入场在减弱动效下不播 |
| 图片不用 `next/image` | 沿用 `BrandMark` 的先例：全部显式写 `width`/`height`，只有首屏是 `loading="eager"` |
| 窄屏不丢导航 | 五个锚点在任何宽度都在页头第二行（可横向滚动）；320px 下 `scrollWidth == clientWidth`（走查实测，见 walkthrough C-6 修掉的溢出） |
| 可索引 | 根布局给全站 `robots: { index: false }`，只有落地页在 `generateMetadata` 里覆盖为 `index: true` |
| 数据在源码里 | 基准数据、模型名、基准名、分数全在 `src/components/landing/landing-benchmarks.ts`，带 `illustrative` 出处；字典只放需要翻译的句子 |

页面渲染是**继承来的动态**，不是刻意选择：根布局读 `cookies()` 决定语言，整棵树本来就每请求渲染
一次，所以落地页不写 `export const dynamic = 'force-static'`（写了只会误导读者）。

### 19.3 资产与体量（六个位图，两种契约）

| 文件 | 尺寸 | 预算 | 实测 | 契约 |
| --- | --- | --- | --- | --- |
| `public/landing/hero-evolution.png` | 1440×900 | ≤ 220 KB | **215 KB** | alpha 板（A1–A7） |
| `public/landing/hero-evolution-on-light.png` | 1440×900 | ≤ 220 KB | **200 KB** | 同上（浅色板） |
| `public/landing/rsi-forge.png` | 1600×800 | ≤ 230 KB | **220 KB** | 同上 |
| `public/landing/rsi-forge-on-light.png` | 1600×800 | ≤ 230 KB | **195 KB** | 同上（浅色板） |
| `public/landing/rsi-loop.png` | 1200×800 | ≤ 110 KB | 43 KB | 同上 |
| `public/landing/rsi-loop-on-light.png` | 1200×800 | ≤ 110 KB | 37 KB | 同上（浅色板） |
| `public/landing/closing-band.png` | 2048×768 | ≤ 200 KB | 73 KB | 同上（柔光带，两主题共用） |
| `public/landing/open-graph.jpg` | 1200×630 | ≤ 180 KB | 33 KB | 无（分享卡，故意不透明） |

八个位图合计约 **1016 KB**（1,040,560 字节，上限 1.5 MB）；首屏两张 eager 板单独钉住
≤ 480 KB（`215 + 200 = 415 KB`）——两张都会下载（CSS 选一张，不是按需换），
把这个事实写成预算比假装不存在诚实。预算表在 `tests/unit/landing/assets.test.ts`，遍历累加，新加的图
自动计入；同时逐名核对「磁盘上的位图集合 == 预算表的键集合」，孤儿文件会红。

**一套 alpha 板契约（A1–A7），取代原来两套颜色契约**：

八张（`open-graph.jpg` 除外）都是 `colour type 6` 的 PNG，且**场（field）严格透明**：八个周界探针
alpha 必须为 0（A2），`alpha == 0` 的像素 RGB 必须是 `(0,0,0)`（A3）。于是插画天然落在 `--bg` 上——
深色主题是 `#121212`，浅色主题是 `#ffffff`——两种主题**都不再需要深色舞台**。这是本轮的核心改动：
把黑场从**像素**里删掉，而不是继续用 CSS 盖住它。

- **A4**：`alpha ≥ 32` 的像素要么是灰（三通道极差 ≤ 6）且 `max ≤ 0x72`，要么色相落在 140°–165°。
  上限 `0x72` 是「一块板在两种背景上都读得出来」的机器表述：`#727272` 在白底是 4.6:1、在 `#121212`
  上是 3.9:1，而近白高光（`0xE0+`）在白底上会彻底消失。
- **为什么阈值是 `alpha ≥ 32`**：1.5px 羽化必然在主体边缘产出「主体色 × 场色」的混合像素，其色相
  不确定、`max` 也可能略高于 `0x72`。对全部 `alpha > 0` 判定，任何**诚实**输出都会在第一条羽化边
  就抛 `AssetError`。A2/A3 仍然覆盖全部像素——透明区干不干净不受这件事影响。
- **A5/A6 逐资产给区间**（`ASSET_BOUNDS`）：收尾带是大量留白的柔光带、回路图是稀疏线稿，一套全局
  阈值会把它们判死。
- **A7**：深色板翡翠 `max ≥ 0xA0`，浅色板翡翠 `max ≤ 0x50`。`#3ecf8e` 在白底只有 1.9:1，浅色板必须
  换成浅色主题的 `--brand`（`#0a7448`，5.83:1）。
- **两个 0x7x 常数不能混**：`0x72` 是调色板上限（A4），`INK_CEILING = 0x70` 是 `clamp_ink_neutral`
  的钳制目标，差的 2 个字节是留给 LANCZOS 重采样涟漪的余量。

**浅色板只换翡翠，不是第二次生成**：alpha 与每个灰像素原样复制（`0x72` 上限让它们天然是「深墨画在
白纸上」），只有翡翠被重映射到色相 155、值 0x30–0x50。两张板因此不可能漂移，A7 也可断言。

两条规则都由 `design/build-landing-assets.py` 在写盘时断言，并由 `assets.test.ts` 在 Node 里
**独立**再验一遍（含一个「守卫没有睡着」的反例：饱和红/青必须被判失败）。

**渲染图为什么要四步压熵**：alpha 板要为「渐变的面」付两次钱（RGB 一次，羽化过的 alpha 一次）。
`knockout_dark_field` 先把近黑场变成 alpha（亮度 ≤18 → alpha 0、≥22 保留、之间羽化；阈值是量出来的：
颗粒在 13–16，石墨板最暗的面在 24–29——第一版取 26 把首屏六边形的下半张脸压没了），
`smooth_rendered_texture` 再把灰面上的残余颗粒做选择性中值。之后两步纯粹是体积，都记在
`docs/plans/landing-artwork-polish/spec.md` 的实施缺陷章节（D-2 / D-3）：

- `quantise_render_neutrals(step=4)`：中性面落到 4 级灰阶梯。实测三联图 236 → 217 KB（预算 230）、
  首屏 227 → 214 KB（预算 220）。翡翠不动（极差把它挡在中性分支外），alpha 原样，且只向下取整，
  所以阶梯不可能把中性色推过 `INK_CEILING`。
- `quantise_alpha_ramp(step=8)`：把羽化出的 alpha 斜坡量化到 8 级，`0`/`255` 两端保持精确。每张约省
  13 KB，中间每一级是 3% 覆盖度，看不出边。

JPEG 从来不是这些文件的选项：它不能带 alpha，而把 alpha 板转成 JPEG 再测必然引入 A4 拒绝的振铃。

**渲染图也出浅色板**：上一轮的理由是「3D 渲染无法重投影，所以放在深浅共用的深色舞台里」。黑场从
像素里删掉之后，那个舞台没有了，两条板也就必须都出——现在浅色板只换翡翠一种颜色，不再是整块重投影。
母版提交的是生图工具的**原生渲染**（`landing-warrior-hero-v1.png` 1586×992、
`landing-warrior-forge-v1.png` 1774×887），不是提示词里要求的 2560 宽：放大不增加细节，只会掩盖
哪些像素是模型真正画出来的。

**两张新母版（本轮重绘）**：`design/ai/landing-loop-v3.png`（1440×960，`#rsi` 回路图，纯白场四槽
环形 + 单条翡翠缎带 + 右上抬起描边）与 `design/ai/landing-ribbon-v1.png`（2048×768，收尾柔光带）。
提示词全文提交在 `design/ai/*.txt`。收尾带的发布尺寸就等于母版原生尺寸，**没有放大**：生图工具自己
产出的 2400×900 是它把 2048×768 放大后的件，已丢弃（design AC-170 / Q-1：母版永不放大）。

**`closing-band.jpg` 已删除**：收尾带是 alpha PNG，保留两份会让一个区块付双倍流量。

### 19.4 不做什么（以及为什么）

- **不加 `NAV_ITEMS` 条目**：条目数被四处测试钉死，落地页也不需要进侧栏。
- **不做 CMS / 后台可编辑文案**：文案是 i18n 字典的一部分，编译期校验；营销页开一张表是过度设计。
- **不做 A/B、埋点、第三方分析脚本**：本项目的定位是「数据留在自己机器上」，页面也不发起任何第三方请求。
- **不加 REST / WebSocket / CLI 接口**：落地页唯一的服务端入口是页脚语言的 Server Action。
- **不做 JSON-LD 结构化数据**：`SoftwareApplication` 之类要求**绝对 URL**，而本项目是自托管、单实例、没有已知对外域名。
- **不做滚动进度条、视差、打字机、轮播、页头滚动态、飘浮粒子**：它们不解释任何产品机制。每一种留下的动效都对应一个机制——连线生长是「进化增益」，多边形展开是「能力覆盖」，依次浮现是「回路」。
- **不把未实测的数字放到首屏**：基准数字只在 `#benchmarks`，坐标轴下方一枚四字出处短标签
  （「参考值」/「实测值」）说明它们从哪来，且这个标签由数据决定、组件关不掉。
- **第三方模型只用文字名称**，不用厂商 logo，并配商标说明（`landing.benchmarks.trademark`）。

### 19.5 验收与回滚

- 闸门在 `tests/unit/landing/*.test.ts`（结构 / 文案 / 资产 / 对比度 / 基准数据 / 动效算术）、
  `tests/ui/landing-showcase.test.tsx`（四个孤岛的服务端标记）与 `tests/ui/i18n-*.test.ts`。
  它们读源码文本与图片文件头，不起服务、不需要 jsdom、不联网，`npm test` 一条命令挡住回归。
- 手工验收（五个宽度 × 深/浅主题 × 中/英、减弱动效、禁用 JS、键盘走查）与实测数值见
  `docs/plans/landing-benchmark-rsi-redesign/verify/walkthrough.md`。
- 可复跑的三个只读脚本：`tools/check_rendered.py`（服务端下发的 HTML 逐项核对）、
  `tools/contrast_pairs.py`（图形对比度）、`tools/measure_rendered.py`（母版几何）。
- **回滚**：两个新区块是独立文件，从 `page.tsx` 摘掉即可；基准数据与闸门随之变成无死键的孤儿
  （「无死文案」测试会抓到，删掉即可）。位图回滚 = 恢复 `hero-rsi*.png` 并把 `ASSETS` 的
  四条改回来。**不需要**回滚数据库：本轮没有迁移、没有新环境变量、没有新表。

---

## 20. 技能库

**解决的问题**：客户端的 Agent（Claude Code / Codex / Cline / Cursor）各自装一遍 `SKILL.md`，每台机器再装一遍，
团队里谁都不共享。而网关看得见每一次 LLM 调用，却无法把「这件事该怎么做」送到那一次调用里。
本轮把技能变成**平台侧一等公民**：转发时以紧凑卡片追加在尾部信封里，拿不到卡片的客户端仍可用 `ar-` Key
主动拉取完整技能——**用户侧不需要安装任何 Skill**。

设计契约：`docs/plans/platform-skill-library/spec.md`（v2）；领域层：`src/lib/agent/skills/`；页面：`/console/skills`。

### 20.1 三条使用路径

| 层级 | 触发 | 载体 | 体量 | 客户端需要什么 |
| --- | --- | --- | --- | --- |
| **L1 卡片（被动）** | 每次请求，相关度命中 | 尾部信封 `<aragon_skills v="sk-v1">` | 单卡 ≤ 1400 单位；默认子池 900 单位 | 无（不需要 shell，也不需要快速模型） |
| **L2 摊开（主动）** | Agent 自己判断需要完整步骤 | `GET /api/v1/skills/{slug}` → `text/markdown` | ≤ 64 KiB（正文 ≤ 20000 字符 + 附件索引） | 能发 HTTP 且持 `ar-` Key（客户端本来就有） |
| **L3 人读（控制台）** | 成员 / 管理员维护与审核 | `/console/skills` 抽屉与编辑器 | 全文 + 附件 | 浏览器会话 |

L1 之所以必须「自己够用」：多数客户端读不到自己的 Key，只能看到信封里的文字，所以紧凑卡里放的是
`when`（触发条件）+ 3~5 个步骤动词短语 + 一行 `more:`（完整文本入口，能解析出对外 Origin 时给绝对地址，
否则给相对路径）。卡片里的全部动态值都过 `singleLine()` + `escapeFence()`，slug 另过
`^[a-z0-9][a-z0-9-]{1,63}$` 白名单。

### 20.2 注入：默认全关，全关即现状

- **三层总闸**：`AGENT_LAYER=off`（最高级）、`agent_config.enabled`、「技能」总开关 `agent_config.skill.enabled`
  （默认 **false**）。三者任一成立，发给上游的请求体、返回给客户端的响应头与日志行与引入本功能之前**逐字节相同**，
  且不写任何技能表。
- **每次请求的开关**：`x-aragon-skills: off` 只关本次技能；`x-aragon-skills: slug-a,slug-b` **只提升排序**
  （最多 3 个，仍受 `enabled` / 状态 / 作用域 / `tiers_json` / `models_json` / `retrieveTopK` / 预算约束，
  不存在或别人的 slug 静默忽略，不做存在性预言机）。`x-aragon-agent: off` 是整层总闸，命中时连该头都不读。
- **成员自己的开关**：`/console/agent` 的「技能」一行（`PATCH /api/me/agent/prefs {"skillUse":false}`）；
  它与其它偏好写在同一条 `INSERT ... ON CONFLICT` 里，所以**再改别的偏好不会把它重置**。
- **信封**：技能段插在 `<aragon_capabilities>` 之后、`<agent_notice>` 之前，既有段落的相对顺序与字节不变；
  版本标签按固定顺序追加 `+org` → `+cap` → `+sk`（因此 `skill=false` 的四种组合与上一版逐字相同）。
- **预算**：`review → capability → skill → guidance → 置顶记忆 → 基因正文 → 相关记忆 → 基因一行`。
  技能子池排在能力卡之后、指引之前，并且**先为置顶记忆预留**；一条技能先试完整卡，超 `bodyMaxUnits`
  或放不下就降紧凑卡，**仍放不下则整条跳过**并记 `degraded{kind:'skill'}`——从不截断半条。
- **失败不打扰**：选择、渲染、缓存、统计任一失败 → 照常转发、照常 2xx，只记 `skill_error` 与一行 `console.error`。

### 20.3 发现面（给客户端）

```
GET /api/v1/skills
  x-api-key: ar-…            （或 Authorization: Bearer ar-…）
  ?q=周报&limit=20
→ 200 { "object": "list",
        "data": [{ "slug":"report-weekly", "name":"周报（公司模板）",
                   "description":"按公司模板写周报", "when":"用户要求写周报",
                   "tags":["写作"], "version":3, "scope":"platform", "units":412 }],
        "has_more": false }
```

`units` 是该技能**完整卡**的单位数，让客户端自己判断要不要摊开。过滤规则：`enabled=1` 且 `status='published'`，
`tiers_json`（非管理员）与 `models_json` 匹配；系统级 Key（`owner_user_id IS NULL`）只看到平台库。

```
GET /api/v1/skills/report-weekly
→ 200 text/markdown; charset=utf-8
  ETag: "<sha256 前 16 位>"   Cache-Control: private, max-age=60
→ 404 {"error":{"message":"skill not found","code":"SKILL_NOT_FOUND"}}
```

**别人的私有技能与不存在的 slug 返回完全相同的 404**。`If-None-Match` 命中回 `304`，200 与 304 各计一次 `fetched`
（都是真实的「要看」）。正文含 frontmatter 与 body，**不含** owner、内部 id 与统计。

### 20.4 控制台 `/console/skills`

- **成员工作台**：工具栏（`/` 聚焦搜索、状态 / 来源筛选、排序、视图切换）+ 列表 + 空状态三个入口
  （从网页导入 / 上传 `SKILL.md` / 手写一个）。抽屉六个页签：概览 · 内容 · 附件 · 版本 · 作用域 · 统计；
  `Esc` 关抽屉、`Cmd/Ctrl+Enter` 保存、每个开关带 `aria-label`（含技能名）。
- **管理员面板**五个页签：
  - **平台库**：平台技能（全员可用，按模型与档位收窄）、所有者筛选、批量启停、导出 / 导入；
  - **共享队列**：成员「提交到平台」的已发布技能，并排 diff 预览，采纳或**带理由**拒绝；
  - **设置**：总闸、子池单位、每次张数、单卡上限、快速模型状态、容量看板（条数与字节）、`poolWarning`
    （当记忆 + 基因 + 指引 + 能力 + 技能子池之和超过总预算时给一句提示与一键建议，只填表单不自动保存）；
  - **试算**：「模型 + 档位 + 一句话」→ 哪些技能会生效、其余为什么没生效。它调用的是**与真实请求同一个**
    `explainSkills`，所以试算与线上不会给出两种答案；
  - **统计**：7 / 30 / 90 天的 `hints` / `fetched` / `unmet`（内联 SVG 柱状图，不引图表库），样本 < 30 显示「样本不足」。
- **置顶是优先级，不是豁免**：一次最多 `retrieveTopK` 张卡（默认 2），而置顶上限是 3，所以默认情况下第 3 条置顶不会进场。
  设置页与技能详情都写着这句话。
- 文案原则：不承诺未验证的结果（不写「提升 30% 准确率」），只写机制——何时送达、送达什么、怎么关掉。

### 20.5 上传、网页导入与共享

- **上传**：`POST /api/me/skills/upload {filename, content}`，**JSON 文本**而不是 multipart（仓库没有 multipart 先例，
  也不为它新写解析与上限）。服务端用 `readCappedBytes` 读原始字节（≤ 64 KiB），再 `TextDecoder{fatal:true}` 严格解码，
  **非 UTF-8 即 400**（不能用 `readCappedText`：它已经用有损 `toString('utf8')` 把非法字节换成 U+FFFD，之后再判永远不报错）。
  解析 `---` frontmatter（`name` / `description` / `version` / `license` / `metadata.*` / `allowed-tools`）与正文，
  返回 `{draft, warnings}`——**不落库**，用户在编辑器里确认后才保存。
- **网页导入**（平台 Agent 参与）：`POST /api/me/skills/imports {url}` → 202 + job id，然后**在响应之后**跑
  「抓取 → 抽正文 → 快速模型编译 → 校验」。抓取用 `fetchWithGuard`（`allowPrivate:false`、重定向 ≤ 2 且逐跳复检、
  响应头 12 s + 正文 20 s 超时、≤ 256 KiB），出网走 `SKILL_DIRECT_PLAN`（**服务器直连，不接机场**）；
  编译用 `callFastModelUnguarded`（一次导入失败不该暂停全站反思），提示词版本 `skill-compile-v1-2026-11`。
  失败分类：`url_rejected` / `fetch_failed` / `fetch_too_large` / `unsupported_content_type` / `no_fast_model` /
  `model_failed` / `model_invalid_output` / `secret_detected` / `tag_rejected` / `timeout` / `interrupted`。
  **导入是快照，之后永不重新抓取**；结果一律是 **draft**，不自动发布。
  设置页未配快速模型时 `POST` 直接 `503 SKILL_IMPORT_UNAVAILABLE`，消息里写去处（`/console/intelligence` 的快速模型页）；
  当天的快速模型额度已用尽时 `POST` 直接 `409 SKILL_LIMIT_REACHED`（**不排队**——一单注定编译不了的任务，排队只会让人等一个可预知的失败），
  取消一单尚未调用模型的导入会把那一天的那次额度退回。
- **提交与采纳**：成员对**已发布**的技能点「提交到平台」（`share_state: none → offered`）；管理员采纳会**复制**成
  `scope='platform'` 的新行（文案如实说明「此后属主编辑原技能不会影响平台副本」，附件不复制），拒绝必须写理由（≤ 200 字符）。
- **分享链接**：`arsk_<32hex>`，明文**只在铸造响应里出现一次**，库里只有 `sha256` 与末四位提示；
  TTL ≤ 30 天、可限次（≤ 1000）、可吊销；读取路由 `GET /api/skills/share/{token}` 是公开的，只回已发布技能的 Markdown
  （`no-store`、`no-referrer`、`noindex`、**不含附件**）；过期 / 吊销 / 次数用尽 / 已归档 / 不存在一律**同一个 404**。

### 20.6 排障对照表

| 现象 | 先看什么 |
| --- | --- |
| 响应头没有 `skill=n` | 总闸（`skill.enabled`）、`AGENT_LAYER`、技能状态是否 `published`、`enabled` 是否为 1、`tiers_json` / `models_json` 是否把它挡住了、`x-aragon-skills` 是不是 `off`、预算是否太小 |
| 有卡片但 Agent 不照着做 | `fetched` 是否为 0（说明它没去拉全文），以及卡片 `steps` 是否够具体（20 步流程只能靠 L2） |
| 成员说自己关了技能但还在注入 | `agent_user_prefs.skill_use` 是否为 0（本轮修过一个「只读不写」的坑：偏好链 6 处 + 白名单 + `prefsDto` + 控制台开关，缺一处就存不下来） |
| 导入一直失败 | 快速模型是否配置（`/console/intelligence`）、目标 URL 是否被 SSRF 规则拒、站点是否被墙（导入不接机场） |
| 「我置顶了却没生效」 | `retrieveTopK` 是硬闸，置顶只是排序优先；默认 2 张卡，第 3 条置顶不会进场 |
| 技能保存报 `SKILL_SECRET_DETECTED` | 正文里有像密钥的串（含「40 位以上不透明串」规则），示例请用 `sk-xxxx` 占位符 |

### 20.7 权限、上限与错误码

| 面 | 游客 | 成员 | 管理员 |
| --- | --- | --- | --- |
| `/console/skills` | 遮罩 | 自己的库 | 平台库 + 共享队列 + 设置 + 试算 + 统计 |
| `/api/me/skills/**` | 401 | 本人作用域 | 本人作用域（管他人走 admin 面） |
| `/api/admin/skills/**` | 401 | 403 | 全部 |
| `GET /api/v1/skills{,/{slug}}` | 需 `ar-` Key | 按档位 / 模型过滤 | 不过滤 |
| `POST /api/v1/skills/{slug}/feedback` | 需 `ar-` Key | 与上一条同一可见性判定（不可见 = 不存在 = 同一 404） | 不过滤 |
| `GET /api/skills/share/{token}` | 有效 token 即可 | 同左 | 同左 |

上限：上传正文 64 KiB · 单技能正文 20000 字符 · 附件 8 个 / 单个 32 KiB / 合计 128 KiB · 个人 100 条 · 平台 300 条 ·
置顶 3 条 · 版本保留 10 版 · 导入每人每日 20 次、并发 2、连续 3 次失败冷却 10 分钟 · 分享链接 ≤ 30 天且 ≤ 1000 次 ·
聚合保留 180 天 · 索引缓存 60 s · **判定每人每技能每日 3 次**（第四次 409 `SKILL_LIMIT_REACHED`）·
**归因痕迹保留 3 天**（全库最短，因为它存的是 `api_key_id`）。

错误码（`skills/errors.ts` 的 `SKILL_ERROR_STATUS` 是唯一事实来源，**与 `AGENT_ERROR_STATUS` 刻意不同表**）：
`SKILL_VALIDATION` 400 · `SKILL_TAG_REJECTED` 400 · `SKILL_SECRET_DETECTED` 422 · `SKILL_NOT_FOUND` 404 ·
`SKILL_CONFLICT` 409 · `SKILL_LIMIT_REACHED` 409 · `SKILL_PAYLOAD_TOO_LARGE` 413 · `SKILL_URL_REJECTED` 400 ·
`SKILL_IMPORT_UNAVAILABLE` 503 · `SKILL_IMPORT_FAILED` 502 · `SKILL_DISABLED` 403。
成员的越权一律 **404**，不返回 403。

### 20.8 数据与回滚

七张新表：`platform_skills` / `skill_revisions` / `skill_files` / `skill_events` / `skill_share_links` /
`skill_import_jobs` / `skill_usage_daily`（表数 50 → **57**），外加一列增量列 `agent_user_prefs.skill_use`。
路由处理器 174 → **202**，侧栏 18 → **19** 项。

第三轮（效能闭环）再加一张 `skill_fetch_events`（表数 57 → **58**）、六个增量列
（`skill_usage_daily.escalated/continued`、`platform_skills.helped_count/misleading_count/needs_review`、
`agent_genes.promoted_skill_id`）与四个路由（202 → **206**，侧栏仍是 **19** 项），详见 §20.12。

**回滚三步，任一即可**：① 关 `skill.enabled`（请求体、响应头、注入行立刻回到升级前，数据全部留着）；
② `git revert` 代码（表与列都是增量的，旧代码不读它们，**无需删表**）；③ `AGENT_LAYER=off`（最高级总闸，下一个请求即生效）。
已吊销的分享链接与已删除的技能在回滚后不会复活。

### 20.9 已知限制（如实登记，不宣称已验证）

- **L-SK-1 卡片容量**：紧凑卡只能给 3~5 条短语级步骤，20 步流程必须靠 L2；而部分客户端读不到自己的 Key，
  做不到带 Key 的 HTTP 请求。
- **L-SK-2 没有技能专用通行证**：本轮不复制媒体面的 `arp1.` HMAC 凭证，避免第二套凭证与第二套吊销语义。
- **L-SK-3 检索是哈希近似**：256 维哈希向量 + 词法（中文二元组），没有嵌入模型；命中质量以「试算」页为准，不保证召回。
- **L-SK-4 密钥筛查会误伤**：正文里贴真实的长哈希 / 长 ID 会被拒，示例请用占位符。
- **L-SK-5 导入是快照**：网页更新后需重新导入；不做定时重抓。**正文会发给你配置的快速模型供应商**——这条也写在导入弹窗里。
- **L-SK-6 单实例假设**：索引缓存、导入队列、冷却器都在进程内；多实例最坏是短时不一致，但**不会**跨用户串数据（隔离在 SQL 层）。
- **L-SK-8 导入不接机场**：走服务器直连，被墙的文档站抓不到（报 `fetch_failed`）；好处是成员贴的 URL 不会用掉管理员的出口信誉。
- **L-SK-7（未验证清单）**：① 真实客户端会不会照卡片去拉 `GET /api/v1/skills/{slug}`；② 真实上游是否接受新增的
  `<aragon_skills>` 段落（仓库内只用桩响应验证过）；③ 真实快速模型对 `skill-compile-v1-2026-11` 的 JSON 遵守率；
  ④ 真实网页的抽正文质量（本仓库只用离线 HTML 夹具）；⑤ 真实部署上 `Host` / `X-Forwarded-Proto` 能否正确推出 `more` 行的 Origin。
  这五条**在本仓库内无法验证**，不得写成「已验证」。

### 20.10 闸门与文件

- 单测：`tests/unit/skills/**`（`frontmatter` / `validate` / `repository` / `select` / `render` / `budget-skill` /
  `shares` / `import-source` / `import-compile` / `api/*`），全部用 `:memory:` 的真实 SQLite，不 mock 迁移与鉴权。
- 热路径基准：`AGENT_BENCH=1 npx vitest run tests/unit/skills/skill-bench.test.ts` 打印三条路径的 p50/p95/p99；
  常开断言只有一条——`skill.enabled=false` 时计划阶段即短路，不写卡片、不写 `s<n>`。技能开启后的增量**只打印、不做门禁**
  （前两轮把目标定在 0.05 ms 未达成，不在同一噪声带里立新规矩）。
  **本仓库实测（400 次，单位 ms，p50/p95/p99）**：全关 `0.072 / 0.271 / 0.412`；命中且索引缓存冷启动（含打分、卡片渲染与信封写入）
  `0.617 / 1.132 / 4.103`，p95 比全关多 **+0.86 ms**；同一句再次命中（缓存热）`0.192 / 0.530 / 2.077`，p95 多 **+0.26 ms**。
  这组数字只能说明「没有可观察的回归」，**不能**说明它在真实流量下的延迟，真实客户端与真实上游仍未验证（见 20.9 的 L-SK-7）。
- 控制台：`tests/ui/skills/**`；计数契约：`tests/unit/toolchain.test.ts`（202）、`tests/unit/airport-api/inventory.test.ts`、
  `tests/unit/media/api/admin-route-inventory.test.ts`、`tests/users-admin-ui/airports-readme-contract.test.ts`、
  以及四处 `NAV_ITEMS` 长度断言（19）。
- 领域层文件清单见 `.claude-index/index.md` 的 `src/lib/agent/skills/` 一节。

### 20.11 第二轮加固（`docs/plans/skill-library-integrity-pass/spec.md`）

第一轮把技能库从零建成，骨架完整；这一轮不加功能，只把「说做了但没做」和「做了但做错」的接缝接上。
**0 张新表 / 0 个新路由 / 0 个新依赖 / 1 个可空增量列**（`skill_import_jobs.applied_skill_id`）。

**两个 100% 失败的按钮（本轮的主线）**

| 症状 | 根因 | 现在 |
| --- | --- | --- |
| 行内「编辑」必报 `body is required` | 列表 DTO 刻意不带正文（100 行 × 20 000 字符会是 2 MB 响应），编辑器却从列表行取 `body`，`?? ''` 兜成空串后又原样 PATCH 回去 | 编辑器先取详情（`getMySkill` / `getAdminSkill`），`?? ''` 已删除，类型收紧到 `SkillDetail`：以后传列表行直接编译失败 |
| 管理台「启用 / 停用」必报 `state must be one of draft, published, archived` | 客户端发 `{ enabled }` / `{ pinned }`，而 `POST /api/admin/skills/{id}/state` 只认 `{ state }` | 管理侧补齐 `{ enabled }` / `{ pinned }` 两个分支（与成员侧同一套「恰好一个键」语义），新增 `pinAdminSkill` |

两处都是同一类错误：**两块各自合理的设计在接缝上互相矛盾**，而三方审计都在看「界面怎么调」，没有一条去校验
「那个端点是否接受这个身体」。所以本轮把审计的覆盖面本身也纳入了验收。

**写入语义与容量**

- **发布不再产生版本**：`setMemberSkillState` 的 `published` 分支不再 `revision + 1` + 写快照。
  版本只由 `snapshotContent()` 在 `fingerprint` 变化时推进；发布这件事的证据在 `skill_events`（`state:published`），
  那里不会把 10 版内容历史挤干净。既有库里已经产生的重复快照不清理（删除历史不可逆），登记为已知限制。
- **配额按「活行」计**：`countLiveSkills` = `draft + published`，归档不再占活配额；归档区有独立上限
  （成员 30 / 平台 90），**只拦新归档**，既有超限库仍可读、可恢复、可删除。
- **两个方向不对称**：`archived → draft`（恢复）不查归档预算（否则归档满了就永远恢复不出来），
  但**必须**查活配额（否则活行会被推到 101）。
- **置顶幂等**：对已置顶的技能再置顶是 200 + 无变化，不再回 `SKILL_CONFLICT`「最多 3 个」——
  那句话说的是一个正好属于这三条之一的技能，读起来像 bug。

**度量诚实**

- `skill_usage_daily.unmet` 过去两个写入点都硬编码 0（`source='fetch'` 那个 0 是对的，拉了全文不等于落空，
  只有 `source='card'` 是缺陷），所以管理台的头条指标在数学上永远等于 0。现在它的语义是
  **「选择器选中了这张卡，但预算装不下它」**，写入点是 `plan.degraded`（`source='budget'`，每张被挤掉的卡 1 行），
  同一张卡只落在 `placed` 或 `degraded` 其中一边，不会重复计数。DTO 与界面字段随之改名 `dropped`（列名不动，不迁库）。
- 统计页新增 **24 小时跳过原因**（`bySkip`，四个 `skill_*` 原因）：**进程内计数，重启归零，多实例各记一份**，
  它不覆盖「检索没命中」与「作用域过滤掉了」，不能反推「技能不够用」。

**控制台完备性**

分页（成员与管理员两个面板都有「加载更多」+「已加载 N 条」，状态芯片按**已加载行**计算，不假装知道总数）、
导入轮询指数退避 + 到期显式提示 + 「重新查看」+「取消这次导入」（取消撞上「已完成」不报错，刷新为已完成）、
列表行直接置顶（上限由服务端 409 原样呈现，不做自己算不准的本地禁用）、
成员来源过滤器收窄为「全部 / 等待审核」（`offered` 只匹配 `shareState === 'offered'`）、
错误通道分离（行级失败进页面告警条，保存失败进弹窗错误槽，字段级错误由 `details.field` 点亮）、
批量启停改 `allSettled` 并逐条报结果、被拒技能在抽屉里显示审核意见与时间并可「再次提交审核」、
设置页容量卡补「归档 N/M」「平台归档 N/M」「孤儿行 N」。

**留存与卫生**

`skill_events` 进维护拍（180 天，与 `skill_usage_daily` 同口径；该表刻意无外键，所以没有别的东西会删它）、
`countOrphanRows()` 从死代码接进维护拍并出现在设置页、导入幂等键从 URL 改为**任务**
（`skill_import_jobs.applied_skill_id`）：同一任务二次应用 409，同一网页再导入一次可 `mode='refresh'`
把内容写进那条既有技能（旧文本成为一个可回退版本），目标已删除时退化为 `create`。
`create` 回 201、`refresh` 回 200。

**排障对照（本轮新增）**

| 现象 | 先看什么 |
| --- | --- |
| 「一张卡都没进去」 | 统计页 24 小时跳过原因：总闸关闭 / 成员关闭 / 请求头关闭 / 选择异常，以及 `skill.enabled` 与 `AGENT_LAYER` |
| 「卡片出现了但被挤掉」 | 统计页 `dropped`（被预算挤掉）：提高 `skill.budgetUnits`，或少置顶几条记忆 |
| 「卡片出现了、模型不用」 | `fetched` 为 0 说明模型没去拉全文，当次卡片不够具体 |
| 想再导同一个网页 | 导入弹窗顶部「已应用」→「刷新内容」走 `refresh`（产生一个版本）或「打开技能」 |
| 归档报「归档区已满」 | 设置页「归档 N/M」：删一条归档再归档下一条；恢复不受此限，但恢复要过活配额 |
| 管理台行内开关没反应 | 先确认本轮之后（`{ enabled }` 分支已补）；旧版本一律 400 `state must be one of …` |

**已知限制（本轮如实登记，详见设计 §13）**

- 老库里已产生的重复发布快照不清理，界面用「同一正文」合并显示，不删历史。
- 归档预算改变可观察行为：已有归档数可能超过 30，他们仍能查看 / 恢复 / 删除，只是不能再新增归档。
- `dropped` 只覆盖预算，不覆盖「检索没命中」。
- 并发编辑仍是「后保存的赢」（乐观并发令牌 `expectedUpdatedAt` 判定超出本轮范围，落地清单在设计 §13 `L-R2-9`）。
- 列表响应没有 `pinnedCap`，所以置顶按钮不做前置禁用。

**闸门**：`npm run typecheck` / `npm test` / `npx vitest run --config tests/ui/vitest.config.ts`。
本轮新增 `tests/unit/skills/{history,capacity,metrics,retention,import-refresh}.test.ts`，
并扩写 `tests/unit/skills/api/{admin,me}-routes.test.ts` 与 `tests/ui/skills/{skills-view,skills-wire}.test.*`。

### 20.12 第三轮：效能闭环（`docs/plans/skill-efficacy-loop/spec.md` v2）

第二轮让每个按钮真的能用，这一轮让每个数字真的能读：回答「一张卡片送进请求之后，到底有没有用」。

**归因（投递后）**：`skill_fetch_events` 记一次 L2 拉全文（`at` / `skill_id` / `api_key_id` / `etag_hit`，
无外键无 user_id，3 天 TTL）；维护拍每 10 分钟按 30 分钟窗口重算两个数，写进
`skill_usage_daily` 的 `source='outcome'` 行：`escalated`（同一把 Key 在送达后拉了全文）与
`continued`（同一把 Key 在送达后又有一次成功调用、且没拉全文）。两者互斥，一张卡只落一边。
**「续跑」必须先排除注入请求自己**：注入行在请求开头写、`request_logs` 在应答结束才写、两者共享同一个
`api_key_id`，所以条件是 `l.created_at - l.latency_ms > r.created_at`（这次请求必须在卡片送达之后
**开始**）；否则每次成功转发都把自己记成续跑，自足率恒等于 100%。重算幂等（先清零再写入），
窗口覆盖最近 3 个 UTC 日，漏一拍可补。两条 SQL 都走索引，`EXPLAIN QUERY PLAN` 有断言钉住。

**人工信号**：四个判定沿用基因的词表（`helped` / `misleading` / `not_applicable` / `outdated`），
但**语义不照抄**：`outdated` 只打「待复核」标记，绝不把技能打回草稿——平台技能为所有人服务。
计数落在 `platform_skills.helped_count` / `misleading_count`，证据落在 `skill_events`
（`kind='feedback'`，`detail` 带 `keyId` / `userId` / `note`）。限频每人每技能每日 3 次。
自动打标默认**关**（`skill.autoFlag`）；打开后需 `misleading_count ≥ 5` 且大于 `helped × 2`，
后果只有两个：打标 + 摘掉置顶，**服务不受影响**（选择器不读这个标记，这是安全边界）。
**标记有两条出口**：内容一改就清（与写版本同一事务）、或两个 state 路由的 `reviewCleared` 动词
（`POST /api/me/skills/{id}/state {reviewCleared:true}`，幂等）。没有出口的状态位就是一条单向锁。

**就绪清单**：六项检查（触发条件 / 步骤 / 完整卡预算 / 标签 / 作用域 / 紧凑卡预算），
规则只写在 `src/shared/skills/readiness.ts` 一份，`render.ts` import 同一批常量
（`STEPS_HEADING_RE` / `LIST_ITEM_RE` / `whenSourceOf` / `stepsOfBody`），所以「清单说没问题」
和「卡片真的没问题」不可能给出两种答案；卡片字节在抽出前后逐字不变。等级三档
（ready / advisory / weak），不写 0–100 分。发布时把等级与失败项写进 `skill_events.detail`，
**不阻断发布**。

**供给闭环**：`POST /api/me/skills/from-gene {geneId}` 把本人已接受的 `type='skill'` 基因落成技能草稿
（基因正文的 `Steps:` / `Done when:` 骨架正好是卡片要的）。基因未接受 → 409；非 skill 型 → 400；
slug 或指纹冲突 → 409 且 `details.existingId`；二次调用回 200 与同一个技能。正文仍走
`validateSkillInput`（信封标签与密钥筛查），所以模型学到的东西不能把标签或密钥带进全站库。

**控制台**：管理台第 6 个页签「效能」（7/30/90 天窗口、四个信号头、每张技能一行、表头可点排序
且带 `aria-sort`、只看需要关注、截断提示；比率在样本 < 30 次提示时显示 `—` 而不是 `0%`；三种空态
分开说——从未投放 / 没有任何卡片进请求 / 结果行还没算出来；点一行直接打开该技能的抽屉并落在「效能」页）；
抽屉第 7 个页签「效能」（这张技能自己的四个计数、四值打分、就绪清单、被标记时的销案按钮）；
列表行加就绪等级与「需要关注」芯片；基因抽屉对已发布的 skill 型基因提供「提升为技能」，提升过就换成
「已提升为技能」徽标（指针 `agent_genes.promoted_skill_id` 由基因 DTO 带出）。
**归档要写理由**：抽屉的「归档」打开一个 note 对话框，预填这张技能自己的四个数
（`送达 128 · 客户端拉取 12 · 有帮助 4 · 误导 1`），人改成一句话后随 `{state:'archived', note}` 落进
`skill_events`——**人是作者，平台只提供素材**。就绪清单里渲染器的机器证据（`1432 / 1400`、`heading, 3`）
只出现在 tooltip 里，可见的一行永远是词典里的中文/英文句子，不会把英文内部记法漏到中文界面上。

**排障对照**

| 现象 | 先看什么 |
| --- | --- |
| 效能页三个数都是 0，但统计页有提示 | 归因只在维护拍里跑：确认 `AGENT_JOBS` 没关（备机不跑拍子） |
| 摊开数远大于预期 | 有些客户端每次请求后都拉全文；看 `skill_fetch_events.etag_hit`（304 占比） |
| 自足率接近 100% | `continued` 是上界：同一把 Key 的任何后续成功调用都算 |
| 刚投放的卡自足率偏低 | 正常：分母是投放次数，分子只统计 30 分钟窗口已闭合的部分 |
| 效能页显示「等待第一次重算」而不是三个 0 | 有提示但没有 `escalated` / `continued` 行：维护拍还没跑，或 `AGENT_JOBS` 关着 |
| 抽屉里的数和管理台不一样 | 抽屉显示的是这张技能自己的**生命周期**计数（送达 / 拉取 / 有帮助 / 误导），管理台显示的是**窗口内**的归因；两个口径，页面上各自写明 |
| 排序点不动 | 表头是 `<button>`：点一次按该列降序，再点一次升序。比率在样本不足时恒排在最后，不会被当成 0 |
| 打了标但技能照常在用 | 设计如此：打标只影响置顶与提示 |
| 置顶回 409 说「clear the review flag」 | 技能被 `outdated` 或自动打标置了标，用抽屉里的「已复核，清除标记」 |
| 提升报 409 | `details.existingId` 指向已有技能；或基因还没接受（先接受再提升） |
| 升级后进程起不来、日志 `no such column` | 依赖增量列的索引被写进了 DDL 而不是 `AGENT_ADDITIVE_COLUMN_INDEXES` |

**已知限制**：`escalated` / `continued` 都不是因果量（没有对照组）；一次注入多张卡时归因不分离；
归因只在维护拍存在时前进；反馈限频是「先数后写」，单进程安全、多写进程可被并发击穿；
`source` 没有 `'agent'`，提升出来的行记 `manual`（改 CHECK 要重建表）；`compactCardUnits` 现在只作用于
清单判定、不作用于预算；成员端还没有平台库浏览，所以平台技能的反馈实际来自客户端 Key、管理员与拿到
分享链接的成员。完整清单见设计文档 §14。

---

## 21. 图工作流

> 设计文档：`docs/plans/graph-workflow/spec.md`（v2，12 章 / 37 条 AC-GW / 13 条 R-GW / 14 条 V-GW）。
> 控制台：`/console/graphs`。领域层：`src/lib/agent/graph/`（22 个模块，8 张表）。

### 21.1 它解决什么

AragonRouter 在此之前已能给转发「加提示」：组织指引、技能卡片、能力菜单。缺的是**过程**——
一件事要分五步、中途要判条件、某一步要人确认时，平台只能给一句建议，给不了流程。

图工作流补的就是这一层：成员在网页端配置一张有向图，平台在转发时把「你现在在第几步、这步做什么、
什么算做完、下一步可能是哪两个」编译成一段极小的信封注入请求体，客户端自己的 Agent 因此
**自动按图执行，不需要装任何 SDK**。

触发权留在平台侧，这是刻意的：客户端的提示词若能自己决定「现在该进入流程第 3 步」，那就不再可审计。
平台先用确定性检索提名候选，再由**监察 Agent**（快速模型）给出「命中 / 未命中 + 置信度」的结构化判决，
判决与推进全部落 `graph_events` / `graph_run_steps`，**只存 id、分数与枚举，不存对话正文**。

### 21.2 三种开关，缺一不可

| 层 | 处 | 默认 | 说明 |
| --- | --- | --- | --- |
| 全局 | `agent_config.graph.enabled` | `false` | 关闭时请求体、响应头、DB 写入与升级前逐字节相同 |
| 成员 | `agent_user_prefs.graph_use` | `1` | `1` 读作「没有拒绝」，**不是**「已开启」；与全局是 AND |
| 单次请求 | `x-aragon-graph: off` | — | 只作用于本次请求；`off` 先于 slug 列表判定 |

`x-aragon-graph: a,b` 只改变排序（最多 3 个 slug），**不豁免**任何闸门：enabled / 档位 / 预算一个都不跳。

### 21.3 一张图怎么写

三个必填句子决定一个节点能不能用：

- `purpose`：一句话目标，进信封的 `goal:` 行；
- `instruction`：节点正文，**只有前 600 字符**会进信封的 `do:` 行（库里最多存 1200）；
- `doneWhen`：验收句，进 `done-when:` 行，也是平台判定「这步做完了吗」的判据。

为什么只送一个节点、不送整张图：一张 8 节点的图编译后约 3–5 KB，塞进每一轮既超预算，
也会让模型跳步。只送**当前节点 + 下一跳的名字**，是这套设计的核心取舍。

**预算口径**（`AGENT_LIMITS.NON_ASCII_UNITS = 2`）：非 ASCII 字符按 2 分计，所以中文的最坏情况是
一半额度。`graphUnits` 默认 **1600**（≈800 汉字），紧凑形 320，正常形装不下时先截 `instruction`、
再降紧凑形、最后才整段丢弃——顺序写死，不允许直接丢。

### 21.4 触发与推进

```
relay() → beginAgentTurn()（同步）
            ├─ 本轮有已 parked 的节点 → 立即注入（零模型调用）
            └─ 没有 → 响应返回后，确定性提名
                  ├─ 分数 < triggerImmediateScore(55) → 只记 nominated，下一轮再判
                  └─ 分数够 → 监察 Agent 判决（2s 硬超时，fail-open）
                        └─ 命中 → claimRun() 开跑，节点 park 给下一轮

tap() → 上游 2xx → finishAgentTurn()
            └─ 监察 Agent 判「这步做完了吗」→ advanceRun() 条件 UPDATE，一轮最多一个节点
```

**推进的四个硬约束**（每条都对应一个已修的真实缺陷）：

1. **一轮只走一步**，客户端说「做完三步」也只 +1；
2. **条件写**，靠 `changes` 判输赢，两个并发上报只有一个推进；
3. **硬上限** `maxTurnsPerRun`（40），触顶标 `abandoned` + `run_capped`，该轮请求照常返回；
4. **开新 run 前先收敛旧 run**（`end_reason='superseded'`）。只靠唯一索引挡不住僵尸 run——
   客户端不理会注入时旧 run 会停在 `active`，那张图从此再也开不起来，而 fail-open 会让这个错误**静默**。

### 21.5 客户端的快速通道

能调 HTTP 的 Agent 不必解析信封：

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| `GET` | `/api/v1/graphs` | 此刻可用的图（名称 / 状态 / 上次运行），**不含定义与凭证** |
| `GET` | `/api/v1/graphs/runs/{runId}` | 当前节点 + 已完成步数 + 下一跳 |
| `POST` | `/api/v1/graphs/runs/{runId}/events` | `{outcome: ok\|blocked\|skipped}` → 推进（同 `(runId,nodeId,outcome)` 幂等） |
| `POST` | `/api/v1/graphs/runs/{runId}/abandon` | 显式放弃（`end_reason='user'`） |

```bash
curl -s https://<host>/api/v1/graphs/runs/r_3f9c1b2a \
  -H "x-api-key: ar-..."
# → {"data":{"runId":"r_3f9c1b2a","status":"active","currentNode":{...},"stepsDone":2,"next":[...]}}
```

### 21.6 自动规划

`POST /api/me/graphs/plan {intent}` → 202 + `jobId`，快速模型起草 → `validateGraph` 校验 →
不合格时**回喂错误自修一次** → 仍不合格 `GRAPH_PLAN_FAILED`。草稿只落 `graph_plan_jobs`，
`apply` 是唯一把它变成数据行的入口，而且落地仍是 **draft**：发布永远要人点。

### 21.7 控制台 `/console/graphs`

成员工作台，四个页签：我的图 / 运行记录 / 平台模板 / 设置。

- **画布是手写的**（不引第三方库）：`viewBox` + `translate/scale`，贝塞尔边、条件边胶囊、框选、
  缩放平移；节点卡是 `role="button"` 并带完整 aria 标签，连接线另有一份可键盘编辑的表格视图。
- **不给自由文本的地方就不给输入框**：条件边用 `op + 左值 + 右值` 的确定性下拉，想「让模型判断」
  就选 `judge` 并写一句边名。
- **校验即时但不打断**：编辑 400 ms 后跑服务端的 `validateGraph`（纯函数），编辑期只显示「N 处待修」，
  只有发布才阻断。
- **预览是真相**：输入一句话，看到的是线上同一个 `compileNode` + `renderEnvelope` 产出的**真实信封文本**，
  以及实际单位数与是否被预算丢弃。
- **乐观并发**：每次保存带 `revision`，冲突不覆盖；只拖坐标不涨版本。

### 21.8 已知限制（如实标注，不粉饰）

1. **客户端完全不理会注入时，平台无法强制**。图就只是「一份没人执行的计划」，平台只能观测——
   `graph_run_steps.outcome='deviated'`（客户端声称完成但验收句不满足）就是为这种情况准备的。
   这是本方案**固有的能力边界**，不是实现缺陷。
2. **推进依赖快速模型**。模型不可用、熔断打开或超时（2 s）时，只有客户端显式上报
   （`POST .../events`）这一条路能推进；否则本轮不前进。
3. **不支持并行分支同时执行**。`join` 只做汇聚语义，不做并行派发。
4. **不支持图内文件上传**（EA 的 `uploads/*` 刻意不搬）。

> 这四条在测试里用桩验证过路径，但**没有**在真实客户端生态里验证过效果；不要读成「已验证」。

### 21.9 排障对照

| 现象 | 先看什么 |
| --- | --- |
| 图配好了但从不触发 | `agent_config.graph.enabled` 是否为真、图是否 published+enabled、`graph_triggers` 是否有词 |
| 触发了但请求里没有 `<aragon_graph>` | 预算：`graph_units` 是否被压到 320 以下；`graph_events` 里找 `degraded{kind:'graph'}` 与 `graph_usage_daily.unmet` |
| 同一张图「再也跑不起来」 | 旧 run 卡在 `active`：看 `graph_runs.status`；新代码会先收敛（`superseded`）再插，老库里手工收一次 |
| 运行停在第二步不动 | 快速模型不可用或判「未完成」；看 `graph_events(kind='advanced', stage='inspected')` 的 `done` |
| 客户端上报 200 但没推进 | 回报的 `outcome` 是 `blocked` / `skipped`（不推进是设计），或该节点已被别的请求推进 |
| 成员看不到 `/console/graphs` | 导航项是 `requiresAuth`：需要登录；管理员才看得到设置页签里的全局开关 |


---

## 22. 请求取证（C-TRACE）

`/console/logs`（**Your request history**）此前只回答「谁、何时、哪把 Key、哪个模型、什么状态码、烧了多少 token」。
它不回答这次请求**里面**发生了什么：用户写了什么、模型回了什么、检查者 agent 看到了什么又回了什么、
RSI 层往提示词里塞了哪几条基因与记忆、塞在什么位置、占了多少预算、哪几条因为装不下被丢掉。

C-TRACE 在元数据（`request_logs`）与活动流（`agent_runs`）之上加第三层：**按 `trace_id` 串起来的分阶段、
带正文的取证链**。管理员点开任意一条日志行，就能按时间顺序看到请求体 → 路由与每次上游尝试 → 注入的 RSI 正文
（逐条、带来源与预算）→ 检查者的提示词与原始回复 → 响应的解析结果 → 落库收尾。

设计文档：`docs/plans/request-log-forensics/spec.md`（v2，含评审记录与「实施过程发现的方案缺陷」）。

### 22.1 三层结构

```
trace_id  ──┬── request_traces          1 行：这次请求的取证头（谁/什么模型/多大/存了多少/何时过期）
            ├── request_trace_spans     N 行：按 seq 排序的阶段事件，带耗时与尝试序号
            └── request_trace_bodies    M 行：分片正文，写入即脱敏
```

三张表**一律不建外键**，与 `agent_audit` / `graph_events` / `credential_events` 的取舍一致：
取证要比被取证的对象活得久，删日志行不该连带删掉审计。

### 22.2 三条不变量（实现时被测试守住）

1. **不得改变被观测请求的行为**。采集全程 fail-open：任何采集异常只损失证据，不让请求变慢、变形、变红。
   日志行优先于 trace —— `request_logs` 是计费与用量的真相来源，trace 写失败也绝不连累它。
2. **不静默截断**。任何因为体积、脱敏、抽样或预算而没存下来的内容，界面都必须显式标出「未存 / 已截断」，
   并给出原始字节数与 `sha256`，让管理员知道「这不是全部」。
3. **正文写入前脱敏**。上游密钥、`ar-` 客户端 Key、Bearer、Cookie 一律在落库前替换为 `[redacted]`，
   命中次数记在 `redaction_hits` 里，界面显示为「已脱敏 N 处」。

### 22.3 三档采集模式

| 模式 | 含义 | 落库 |
| --- | --- | --- |
| `off` | 完全不采集（请求路径上零分配） | 不建 trace，`request_logs.trace_id` 为 NULL |
| `meta` | 只采阶段与计数，不采正文 | `request_traces` + `request_trace_spans` |
| `full` | 阶段 + 正文（默认） | 三张表 |

判定顺序固定为：全局 `TRACE_CAPTURE_MODE` → 模型级覆盖 `agent_model_policies.trace_capture` → 抽样率
`TRACE_SAMPLE_PERCENT`。抽样对 `trace_id` 的前两位十六进制取模，因此均匀且对同一条请求可复现
（用毫秒时间戳取模会在同一秒内高度相关，既不均匀也谈不上复现）。

**守卫拒绝的请求不产生 trace**：`authorizeClientRequest` / `authorizeModelAccess` / `authorizePlanUsage`
三道守卫都在 `relay()` 之前返回，被拒请求根本到不了采集点，`request_logs.trace_id` 保持 NULL。

### 22.4 七个环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `TRACE_CAPTURE_MODE` | `full` | `off` / `meta` / `full`；非法值回落 `full` 并警告一次 |
| `TRACE_SAMPLE_PERCENT` | `100` | 0–100，越界夹取 |
| `TRACE_RETENTION_DAYS` | `7` | 1–365；写入 `expires_at`，`maintenance` 心跳按此清理 |
| `TRACE_BODY_MAX_BYTES` | `65536` | 单段正文上限（4096–1048576），超出截断并标记 |
| `TRACE_TOTAL_MAX_BYTES` | `262144` | 单条 trace 正文总预算（65536–4194304），超出后续正文记 `skipped` |
| `TRACE_INLINE_BODY_BYTES` | `4096` | 超过即 `gzip+base64`（0 = 全部压缩） |
| `TRACE_MAX_SPANS` | `200` | 防御性上限（20–1000），防止病态重试把 span 表撑爆 |

全部在 `src/lib/env.ts` 一次性夹取与校验，非法值回默认值并只警告一次。

### 22.5 六个管理员 API

全部走 `withAdmin`（`role='admin' && status='active'`），错误信封 `{ error: { message } }`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/traces` | 分页检索：`limit`、`cursor`、`userId`、`apiKeyId`、`model`、`status`、`captureState`、`agentApplied`、`hasBodies` |
| `GET` | `/api/admin/traces/{traceId}` | 取证全文（**不含正文**，只给 `bodyRef` 与字节数） |
| `GET` | `/api/admin/traces/{traceId}/bodies` | 按需取正文：`?seq=&role=&part=` |
| `POST` | `/api/admin/traces/{traceId}/reveal` | 记录「展开原文」审计（`agent_audit(action='trace_reveal')`） |
| `DELETE` | `/api/admin/traces/{traceId}` | 立即擦除（合规），写 `trace_erase` 审计；日志行与活动流**保留** |
| `GET` | `/api/admin/traces/stats?window=24h` | 采集健康度：`traces`、`bodiesBytes`、`truncatedTraces`、`flushFailures`、`oldestAt` |

另有 `GET /api/admin/logs/{id}/trace` 做日志行 → trace 的兜底反查；`GET /api/admin/logs` 每行新增 `traceId`。

**成员侧不可见**：`GET /api/me/logs` 不返回 `traceId`、不返回正文，只多一个布尔 `traceAvailable`
（仅由 `trace_id IS NOT NULL` 推出，不含 id 的任何片段，无法用来枚举 trace）。成员页据此显示
「本请求的完整取证仅管理员可见」。

### 22.6 界面

`/console/logs` 每行新增「查看取证」入口（`traceId` 非空才出现），点开是右侧抽屉
（宽 `min(1120px, 92vw)`），同时把 URL 换成 `/console/logs/{logId}?trace={traceId}`；
直接访问该 URL 渲染为整页，保证可分享、可刷新、可回退。

七个标签：**概览** / **请求** / **注入 RSI** / **检查者** / **上游** / **响应** / **时间线**。

其中「注入 RSI」是核心：左边是**真实注入全文**，右边是逐条清单（基因 / 记忆 / 技能卡 / 组织指引 / 能力卡 /
工作流节点），每条带分数、预算单位与字符区间，点击互相高亮。全文与真实注入**逐字节相等**，
因为两侧读的是同一个 `renderEnvelopeLines()`。

空态是硬性要求：任何「没采到」都渲染为独立的哑色状态行并写明原因（`capture_mode=meta` / `truncated` /
`budget` / `flush_failed`），**禁止渲染成空白格子** —— 管理员必须能一眼分辨「没有」和「没记」。

### 22.7 五条已知限制

- **L-TRACE-1**：正文含用户隐私，库文件被拿走即等于被读走。缓解：保留期默认 7 天、可 `meta` 模式降级、
  可单条擦除；**没有**做到字段级加密（与 `agent_memories.body` 明文一致）。
- **L-TRACE-2**：`gzip+base64` 的正文不能在不反序列化的情况下被 `grep`。缓解：关键判据（状态、错误码、id）
  都在明文列与 `detail_json` 里，检索不需要解压。
- **L-TRACE-3**：`truncated=1` 时管理员看到的是**部分证据**。缓解：截断位置、原始字节数、`sha256` 全部标注，
  UI 用醒目条幅声明；且 `content` 只是截断后的部分，**不得**用重算摘要去校验它。
- **L-TRACE-4**：多实例 / 重启不共享。与全站一致（不做多实例）。
- **L-TRACE-5**：脱敏是**模式匹配**，用户自己贴在正文里的自定义密钥（不在已知密钥集合内）无法识别。
  缓解：`redaction_hits` 与本节明确声明边界。

### 22.8 请求正文是「重序列化视图」，不是原始字节

`request` 正文**不是**逐字节原文：`src/app/api/v1/**/route.ts` 先用 `parseJsonBody()` 消费了请求流，
原始字节在 `relay()` 拿到控制权时已不存在。因此取证层存的是 `JSON.stringify(parsed.body)` 的规范化结果，
`bytes` 与 `sha256` 都按这个串计算，界面明确标注。这是取证工具最大的风险所在：**让人以为采到的是原始字节**，
所以宁可显式声明。

同理，响应侧存的是 `TurnOutcome.textTail`（网关解析后的文本），**不是**上游原始字节 —— `tap.ts` 的字节路径
不为取证做任何改动（`clone()` 会无界缓冲，禁止）。

### 22.9 回滚

三张表与两处增量列全部**纯增量**，回滚代码无需删表删列：旧代码启动时 `CREATE TABLE IF NOT EXISTS` 变成 no-op，
`trace_id` 留空，`/api/admin/traces/**` 不存在即 404，列表页的取证入口按 `traceId` 缺失自动隐藏。
`TRACE_CAPTURE_MODE=off` 是**运行期**开关，可在不回滚代码的前提下立刻止血。
