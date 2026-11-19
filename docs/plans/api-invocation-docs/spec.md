# API 调用文档与 Agent Skill：设计及实施方案

> 下游实施：使用 `superpowers:executing-plans` 按本文工作包逐项实现；本节点仅交付设计。

**版本**：v2

**目标**：让游客、成员和管理员都能在控制台阅读完整调用文档，复制可靠示例，并将接入知识安装到自己的 Agent。

**架构**：复用控制台外壳，以类型化文档目录作为网页、Markdown 和 Skill 的共同内容源；公开文档不读取实例配置。

**技术栈**：仓库现有 Next.js 15.5 App Router、React 19、TypeScript strict、Tailwind 3.4、Lucide、Vitest 2；安装器仅用 Node.js 内置模块。

**设计基线**：当前工作树 `28b92c8`；已阅读 `README.md`、`CLAUDE.md`、`.claude-index/index.md` 及下列实际源码。

**本轮路径**：`docs/plans/api-invocation-docs/spec.md`；禁止本节点修改业务源码或执行提交。

## 评审记录

本次逐节对照 `28b92c8` 的实际源码、`CLAUDE.md` 和既有测试评审 v1。
发现 **0 项 P0、11 项 P1、5 项 P2**；下表问题均已修入正文，无未解决的 P0/P1 设计问题。
“已修复”指设计修复，业务实现、测试和浏览器验收由后续实施节点完成。

| 编号 | 级别 | 问题、依据及影响 | 正文修复位置 / 状态 |
| --- | --- | --- | --- |
| R-01 | P1 | `tests/ui/pages.test.ts` 禁止页面与组件导入任何 `src/lib`；v1 将浏览器必需的目录、渲染器和类型都放在该目录，实施必然违反模块边界 | §3、§4.1、§8、§9、WP-1：纯内容移至 `src/shared/api-docs`，服务端模块分离；补 shared 图扫描与传递依赖检查。已修复 |
| R-02 | P1 | `DocExample` 没有协议头、路径变量或工作流类型，不能表达明确的 Anthropic 版本、动态 job/asset id 和视频轮询；HTTP 成功也不能代表生成成功 | §4.6、§8.1、§10、AC-09/10/11：补齐封闭头表、环境变量绑定及 workflowKind，锁定实际请求和响应。已修复 |
| R-03 | P1 | 四语言承诺没有落实 PowerShell 5.1 的 UTF-8 请求、SSE 消费及二进制失败处理；直接套用 JSON 请求模板会损坏中文或产物 | §4.6.1、§9、§11：按响应类型选实现，明确 UTF-8、流式消费、临时产物和中断处理。已修复 |
| R-04 | P1 | “图片配额最终按成功张数结算”与 `gateway/admission.ts`、`generate-image.ts` 的可能计费失败不退款规则冲突；另未说明 ingest 额外消耗检索额度 | §5.3、§5.7、§5.8、AC-10：明确扣量与可退款边界，不把产物数当最终扣量。已修复 |
| R-05 | P1 | ingest 的 `title` 未被 `gateway/ingest.ts` 读取；照此接入会静默忽略标题，署名字段长度也未定义 | §5.7：移除不存在的参数承诺，写清实际字段、限制和标题来源。已修复 |
| R-06 | P1 | 任务 / 资产“非本人一律 404”遗漏 `media/ownership.ts` 的管理员例外；会误导管理员 Key 的访问范围和用户 Key 更换后的归属判断 | §5.1、§5.4、§5.7：明确管理员、账号所属记录和系统级 Key 的统一访问规则。已修复 |
| R-07 | P1 | 轮询的总截止时间未约束单次 600 秒请求和 Retry-After；最后一次请求或等待可越过截止时间，GET 错误也缺少停止上限 | §5.4、§5.8、AC-11：限定剩余预算、连续失败次数、状态处理和禁止重提。已修复 |
| R-08 | P1 | 全局导航和文档目录分别维护私有状态，却要求互斥；既有 Drawer 关闭会回焦触发器，和章节聚焦存在竞争 | §4.5、§8.3、§9、WP-4/5：新增小型导航上下文，规定关闭与聚焦顺序及实际浏览器门槛。已修复 |
| R-09 | P1 | 文件清单漏登 `tests/ui/pages.test.ts` 和 `.claude-index/config.md`；readme-contract 会复算修改过的测试行数，v1 的三套测试承诺无法成立 | §9、WP-6、AC-19：登记真实受影响文件，同步 public 分类、README 行数和已登记文件计数，保留护栏强度。已修复 |
| R-10 | P1 | origin 未就绪时只禁用安装命令，仍可复制带示例域名的安装提示；环境变量地址与浏览器地址的使用也未分清 | §4.6、§6.2、§7.2/7.4：安装类复制统一等待可信 origin；下载保持可移植占位符，运行时只接受明确配置。已修复 |
| R-11 | P1 | 验证资产 URL 同源后，四种 HTTP 客户端的重定向策略仍未明确，不能据此保证凭据始终只发给选定网关 | §4.6.1、§5.7、AC-09：所有带 Key 请求拒绝自动重定向，外站素材单独无凭据访问。已修复 |
| R-12 | P2 | 稳定网页 id 不会自动成为中文 Markdown 标题的锚点 | §4.4、§6.2：输出固定 ASCII 锚点并验证链接。已修复 |
| R-13 | P2 | 已有安装目录中文件的符号链接、超大内容、版本不一致和下载期后的路径替换未有明确处理 | §7.3、AC-15：补普通文件 / 有界读取 / 版本检查及写入前复核，说明并发修改边界。已修复 |
| R-14 | P2 | 多处出现同一个 LLM 操作的流式示例，可能让“15 操作完全覆盖”退化成重复计数 | §8.1、WP-1、AC-04：以 method + path 建立唯一操作集合，工作流章节引用已有操作。已修复 |
| R-15 | P2 | `limits.voices` 为对象数组，视频模型也为描述对象；只写“取 voices/models”容易直接将对象当请求字符串 | §5.2/5.5：说明 `.id` 取值、按模型读取能力和未配置模型边界。已修复 |
| R-16 | P2 | 既有 Tabs 没有 tab / tabpanel id 关联，CopyButton 也不支持 disabled；单写“复用”不能满足本方案的无障碍和首屏禁用要求 | §4.5/4.6.1、WP-5：文档局部页签完成关联，安装类动作未就绪时渲染禁用 Button，复用 copyText。已修复 |

逐节审查结论：

| 章节 | 可行性、完整性、一致性及范围判断 |
| --- | --- |
| §1–2 目标与取舍 | 满足游客阅读与 Agent 接入；保留六类封闭能力目录，不扩展 CMS、调试器或鉴权业务 |
| §3 当前项目事实 | 以实际源码为准；补上控制台禁止 lib 导入及索引测试约束 |
| §4 页面与架构 | 现有 Next/React/UI 足以实现；修正共享模块位置、示例分支、抽屉与复制前置条件 |
| §5 客户端契约 | 对照 15 个操作、DTO、网关与适配器；修正配额、归属和 ingest，保留双 LLM 协议及六类能力 |
| §6 公开导出 | 纯内容构建、固定 query 与摘要可实现；不读取实例配置，补稳定 Markdown 锚点 |
| §7 Skill 安装 | 四个固定本地目标合理；用官方目录说明核对，补版本、文件和路径边界；不承诺远程自动发现 |
| §8 模型与函数 | 补足头、路径参数及工作流标识；保持类型化内容表，不新建通用请求执行框架 |
| §9–10 文件与工作包 | 文件清单和工作包已同步；新增少量流式 / 轮询模块以满足 1000 行上限和单一职责 |
| §11 验证 | 既有 node 环境可做纯函数 / 静态渲染 / 真 IO 测试；真实焦点、剪贴板、sticky 和脚本执行单独验收 |
| §12–13 风险与发布 | 无迁移、普通发布可回滚；调度器缺配置的本地上报兜底明确，不将其写成远端成功 |

## 1. 概述

AragonRouter 已提供 Anthropic 与 OpenAI 兼容 LLM 转发，以及 AI 图片、AI 视频、语音合成、图片检索、视频检索和音效检索六类能力。调用知识目前分散在 README 和登录后创作室的代码示例中，初次访问者需要先理解账号、密钥、模型、配额及异步任务，才能完成一次调用。本功能在控制台左侧底部增加「调用文档」，与「设置」组成固定的辅助导航区。右侧提供可检索的目录与正文，覆盖从获取凭证、发现能力到下载产物的完整路径。

文档对所有访问者开放，包括未登录游客、会话探测中、会话失效和账号无权限的访问者。公开的是产品接口契约及通用接入方法；实际模型、音色、能力可用性和个人配额仍通过现有鉴权接口查询。文档始终列出全部六类能力，即使当前实例没有配置或已关闭其中某项，也能阅读其调用方式。文档页没有真实密钥输入框，不自动发起试用或付费调用。

面向 Agent 的交付包含「复制给 Agent」、完整 Markdown、标准 `SKILL.md` 和项目级安装命令。网页、下载文档与 Skill 引用同一份结构化内容，避免维护三套接口说明。安装流程只交付接入知识和公开的实例地址，不申请凭证、不修改 Agent 的全局权限，也不把安装成功表述为已经完成 API 调用；真实调用仍需用户提供自己的 `ARAGON_API_KEY`。

## 2. 需求解释与方案取舍

### 2.1 已确定的产品决策

| 需求 | 本期确定的行为 |
| --- | --- |
| 左侧最下方入口 | 登录后底部依次为「调用文档」「设置」；游客底部保留「调用文档」，设置沿用原有权限 |
| 所有用户可看 | `/console/docs` 对游客直接呈现正文，加载和失效会话也不遮罩；三个公开文档 API 无需 Cookie 或 Key |
| 目录与正文 15% / 75% | 两列宽度按 1:5 归一化；两者合计占排版区 90% 的意图由外侧留白承担，不创建没有内容的第三列 |
| 所有能力可说明 | LLM 两种协议，加上 `CAPABILITY_IDS` 六项和关联任务、资产、保存接口；当前固定能力目录没有用户自定义能力 |
| 一键复制 | 每个请求示例、当前章节、全文、Agent 接入指令及安装命令分别可复制 |
| 多种 Agent | 项目级 Codex、Claude Code、Cursor 安装目标；不支持 Skill 发现的 Agent 可使用完整 Markdown / 接入指令 |
| 优雅可靠 | 复用项目色板、字体、按钮、抽屉和复制组件；支持两种语言、两种主题及手机 |
| 不确定的部署地址 | SSR 使用占位地址，挂载后从 `window.location.origin` 取得当前站点；不接受 URL 查询参数指定任意网关 |

### 2.2 三种方案比较

| 方案 | 收益 | 代价 | 决定 |
| --- | --- | --- | --- |
| 类型化内容 + 原生界面 + Markdown/Skill 导出 | 直接复用外壳、双语和组件；公开面不依赖数据库；导出内容一致 | 需要建立契约覆盖测试 | 采用 |
| 嵌入 Swagger / Scalar | 现成的 API 展示和调试能力 | 新依赖、主题及鉴权整合成本；仍需编写 Agent 工作流；误点可能计费 | 本期不采用 |
| 仅提供静态 README 链接 | 改动最少 | 无站内目录、缺少游客入口、安装闭环及移动适配 | 不满足需求 |

本期不引入新的数据库表、CMS、Markdown 执行器、在线调试控制台、SDK 代理层或 OpenAPI 生成链。以完整的类型化接口表和可下载 Markdown 满足机器阅读；OpenAPI 留待有外部工具消费需求时独立规划。不得把已有实现没有支持的 Responses API、embeddings、ASR、声音克隆、签名资产链接、幂等键或任务完成 Webhook 写成可用功能。

## 3. 项目事实与关键代码路径

| 位置 | 已核实事实 | 对本方案的影响 |
| --- | --- | --- |
| `src/app/console/layout.tsx` | 布局本身不做服务端重定向，统一挂载 Toast、AuthProvider、AuthGuard | 复用布局，不再建一套公开站点外壳 |
| `src/components/console/nav.ts` | 12 个现有导航项均为 `adminOnly` 或 `requiresAuth`；游客没有条目 | 引入明确 `public` 标记，保持其余页面权限 |
| `src/components/console/AuthGuard.tsx` | 正文先处理 loading / guest；侧栏所有游客点击都被拦截；侧栏容器未铺满高度 | 三处同步修正：正文、点击、铺满高度 |
| `src/components/console/Sidebar.tsx` | 设置与其他条目在同一列表，下面有 relay 信息卡 | 通过导航位置字段分组，把辅助区真正推到最下方 |
| `src/components/console/Topbar.tsx` | 从导航元数据读取标题及提示 | 增加文档导航词条即可复用标题，无需单独分支 |
| `src/lib/api-helpers.ts` | LLM 客户端鉴权使用 `ar-` Key；媒体鉴权另支持会话 | 文档不得把 Cookie 描述为 LLM 的认证方式 |
| `src/app/api/v1/capabilities/route.ts` | 需要媒体调用者身份；返回六项 `CapabilityClientDto` | 保留鉴权，不能为游客直接开放它 |
| `src/lib/media/types.ts`、`registry.ts` | 六项封闭目录及配额单位由代码固定 | 覆盖测试以真实 `CAPABILITY_IDS` 为集合基准 |
| `src/lib/media/limits.ts` | 某些 limits 随上游配置及环境变化；文件有服务端环境依赖 | 浏览器不直接导入此模块，Agent 运行时读取发现接口 |
| `src/lib/media/view-types.ts` | 媒体客户端信封、任务、资产和配额 DTO | 文档字段以此及实际 route 为准 |
| `src/components/console/media/snippets/snippet-builders.ts` | 已有 curl/Python/Node 序列化与 origin 校验，仅允许媒体路径且默认按 JSON 打印响应 | 复用现有媒体 JSON 示例；为 LLM、二进制和 PowerShell 单独定义渲染，不能直接放宽路径正则 |
| `tests/ui/i18n-coverage.test.ts` | 组件和页面连中文注释也被 CJK 护栏检查；字典键需可静态追踪 | 所有界面文案通过显式 MessageKey，禁止新增豁免 |
| `tests/ui/tier-nav.test.ts`、`member-shell.test.tsx` | 固定断言 12 项和游客没有链接 | 精确更新新增公开条目的断言，保留其他权限用例 |
| `tests/ui/pages.test.ts` | 页面 / 组件连类型导入也不得来自 `src/lib`；模块图当前扫描 lib / components / app / i18n | 浏览器纯文档模块放 `src/shared/api-docs`，图扫描补 shared，原组件边界断言不放宽 |
| `tests/users-admin-ui/readme-contract.test.ts`、`.claude-index/config.md` | 复算路由数、权限分类、README 行数及已登记文件行数 | 新增 public 分类，并同步实际修改文件的登记计数，不能只更新路由数量 |

索引仅用于定位。其时间、表列计数与 README 有历史差异时，以当前源码为准。工作区已有未跟踪 `deploy/`，它与本功能无关，后续提交不得包含。

## 4. 技术设计

### 4.1 模块边界

```text
明确的接口元数据 + 双语 docs 字典 + 固定示例夹具
                     |
             getApiDocSections()
              /              \
     DocsWorkbench        renderReferenceMarkdown(locale)
          |                      |
    网页、搜索、章节复制     /api/docs/reference
                                 |
                  renderSkillMarkdown(locale)
                                 |
                         /api/docs/skill
                                 |
                buildArtifactManifest(locale, hashes)
                                 |
                        /api/docs/manifest

public/api-docs/install.mjs --base-url ORIGIN --target TARGET
        -> 下载清单、Skill、完整参考 -> 校验 -> 仅写当前项目目标目录
```

纯内容、类型、搜索、示例及 Markdown / Skill 渲染放在 `src/shared/api-docs/`；目录不含 React、网络调用、文件 IO 或 Node 内置模块。网页与公开导出 route 都直接使用它，不能通过中间 barrel 绕回服务器模块。只有 `src/lib/api-docs/artifacts.ts`（crypto / 清单）和 `http.ts`（query / Response）属于服务器侧。组件和 console page 保持不导入 `src/lib`，包括 type import；`tests/ui/pages.test.ts` 的原断言保持。

shared 文档模块不得传递导入数据库、用户、会话、凭证库、网关执行器、调度器、媒体 `view.ts` 或 `limits.ts`。文档 DTO 类型采用 `src/components/console/capability-types.ts` 的现有客户端镜像；固定能力 / 状态 / 错误标识在 shared 表中显式列举，由 Node 契约测试与真实 `CAPABILITY_IDS`、`JOB_STATUSES`、`JOB_ERROR_CODES`、`MEDIA_ERROR_CODES` 双向比对。实际 HTTP 示例可复用现有纯 snippet builder；测试仍要遍历它的传递依赖，确认不触发鉴权、网络或服务端初始化。参数上限按「产品出厂值 + 实时发现位置」描述；公开模块不计算 `limitsFor` 或 `describeCapabilitiesFor`。

新增 `shared` 后，`tests/ui/pages.test.ts` 的 `SOURCE_GRAPH_FILES` 必须加入 `sourceFiles('shared')`，保留现有全源图无环与私有模块边界检查。`catalog.test.ts` 另从 shared 入口遍历 value/type import，禁止 Node / 服务器依赖进入浏览器路径；仅检查入口的字符串 import 不够。测试读取真实服务器常量和 DTO 不属于浏览器导入。

`page.tsx` 为服务器组件，通过 `getServerTranslator()` 确定初始语言并传入初始章节。`DocsWorkbench` 通过既有 `useI18n()` 响应语言切换，使用相同章节键以当前 translator 重新渲染。导出路由调用相同目录构造器。纯渲染器接收 `Locale` 和明确参数，不读 Cookie、请求头或环境变量，浏览器包不携带服务器凭据。

### 4.2 公开页面的权限规则

在 `NavItem` 增加 `public?: boolean`、`placement?: 'main' | 'bottom'`。每项恰好声明 `public`、`requiresAuth`、`adminOnly` 中一个，测试锁定互斥性。现有项原有权限原样保留；设置增加 `placement: 'bottom'`。新项使用 `/console/docs`、`BookOpen` 图标、`public: true`、`placement: 'bottom'`、`exact: true`。

新增纯函数 `isPublicConsolePath(pathname)`，只在 `findNavItemOrNull()` 命中的条目上检查 `public === true`。`resolveShellAccess` 先判断公开项，再执行原有游客、管理员、成员规则。禁止用 `/console/docs` 的字符串前缀直接放行；`/console/docs-extra`、`/console/docs/private` 和未知路径均不成为公开页。

`ConsoleBody` 在 loading / guest 分支前仅对 `isPublicConsolePath(pathname)` 返回 children。其余路径保持现有流程；不可把管理员 `open` 的结果直接提前返回而跳过会话 loading。AuthProvider 继续做唯一会话探测，即使该探测失败，文档正文也可呈现，不由文档页新增第二个探测。

`guardNavigation` 读取最近的 `a[href]`，使用当前 origin 解析链接，只对同源、已登记的公开 pathname 放行。其余游客控制台导航继续打开登录框。点击文档、键盘激活、移动抽屉内跳转都不触发登录框；文档内锚点不被侧栏代理误拦。新增辅助判定放入 `nav.ts` 并测试，不信任 `data-public` 属性。

### 4.3 导航布局

桌面侧栏与移动侧栏的 `Sidebar` 外层包装都增加 `h-full`；`nav` 使用 `flex h-full min-h-0 flex-col`。品牌区域 `shrink-0`，主导航为 `min-h-0 flex-1 overflow-y-auto`，relay 信息卡移至辅助区上方并保持紧凑，底部辅助导航使用 `mt-auto shrink-0 border-t border-border pt-3`。列表按 `placement ?? 'main'` 分组，权限过滤仍只调用 `visibleNavItems()`。

抽出 Sidebar 内部 `NavLink` 展示函数，主区和底部共用同一套选中态、图标、`aria-current`、焦点样式及 `onNavigate`。游客主区继续显示原有登录提示，底部能看见文档。手机在高度 667px 时，长主列表可以滚动，辅助区仍可访问；不可只在当前平铺列表末尾插入文档。

### 4.4 页面、目录和搜索

页面按以下稳定顺序呈现，章节 id 同时作为 URL hash、Markdown 锚点及复制定位键：

| 组 | 章节 id | 内容 |
| --- | --- | --- |
| 开始 | `quickstart`、`authentication`、`discovery` | 首次调用、取得网关 Key、环境变量、模型与能力发现 |
| 文本模型 | `llm-openai`、`llm-anthropic`、`llm-streaming` | 两种协议、SDK base URL、SSE、模型路由名 |
| AI 生成 | `ai-image`、`ai-video`、`tts` | 参数、最小请求、返回、局部成功、视频状态、音频两种响应 |
| 素材检索 | `image-search`、`video-search`、`audio-search` | 三个独立入口、筛选、游标、署名与预览 |
| 工作流 | `jobs`、`assets`、`ingest`、`quotas-errors` | 轮询、取消、下载、删除、保存、配额、错误与重试 |
| Agent 接入 | `agent-skill` | 复制接入指令、安装目标、完整文档、安装检查与移除 |

正文为全部章节的连续文档，目录点击为原生 `href="#section-id"`。每个章节用 `section` + `h2`，详情用 `h3`，本页标题为 `h1`。Markdown 在每个 `##` 前输出固定 `<a id="section-id"></a>`，章节目录链接引用同一个 ASCII id，不依赖不同渲染器对中文标题的自动 slug。id 只来自封闭目录，不接收用户 HTML；网页继续使用结构化 React DOM。`scroll-margin-top: 88px` 留出 56px 全局顶栏和间距。`IntersectionObserver` 以距顶栏最近的可见章节更新当前目录；不支持时仅以点击 / hashchange 更新，不影响阅读。滚动时只更新本地选中态，不反复写浏览器 history。

顶部提供页面标题、说明、版本号、完整文档下载和「复制给 Agent」主按钮；正文示例卡上方显示方法、路径、认证要求、响应类型。目录上方有带标签的搜索框，搜索仅在本地按 NFKC、trim、toLowerCase 处理标题、路径、摘要和字段名；最大输入 100 字符，不使用用户字符串构造 RegExp。结果按原章节顺序显示，每条链接到原章节，不过滤或销毁正文 DOM。空结果可清空搜索，`aria-live="polite"` 宣读结果数量；Escape 清空搜索但不挪走输入焦点。

语言切换时保留 hash、示例语言、Agent 目标及搜索字符串；重新用当前语言构造搜索索引。hash 初次存在且有效时在挂载后滚动到对应章节；未知 hash 显示全文和默认目录，不抛异常、不重定向。

### 4.5 视觉和响应式规格

沿用 `bg-bg`、`bg-surface`、`border-border`、`text-text`、`text-muted` 和 `brand`；不用新渐变、外部字体或展示性插画。保留系统字族、正文 14px、目录 13px、代码 12px、1px 边框、6px 控件及 8px 卡片圆角。绿仅用于主动作和当前定位，错误语义沿用现有 tone。

桌面 `min-width: 1024px` 使用 `grid-template-columns: minmax(168px, 1fr) minmax(0, 5fr)`，间距 24px，复用 1200px 的 console 最大宽度；正文列必须 `min-w-0`。目录 `sticky top-20`，最大高 `calc(100dvh - 112px)` 并独立滚动，正文随整页滚动。代码块 `overflow-x-auto`，长路径 `break-all`，不能撑宽页面。

低于 1024px 时隐藏文档侧栏，正文上方显示「文档目录」按钮，以现有 `Drawer` 打开目录和搜索。点击后关闭抽屉并定位章节；Escape、遮罩、焦点圈定、关闭后焦点返回触发按钮使用 `use-dialog-behavior` 既有实现。全局导航抽屉与文档目录不同时打开。动作行允许折行，320px 屏宽下无整页横向滚动；复制按钮与页签触达区至少 40px，图标按钮有可访问名称。

为落实互斥，在 `console-navigation-context.ts` 定义只含 `isNavOpen`、`closeNav` 的 context，由 `AuthGuard` 提供既有 navOpen 状态；不复制该状态，也不新增全局事件总线。DocsWorkbench 打开目录前调用 closeNav，且 isNavOpen 变为 true 时关闭文档目录。两种入口均须测试。文档目录以 Escape / 遮罩关闭时沿用触发器回焦；选择章节时先关闭 Drawer，待其 effect cleanup 归还焦点后，在下一 animation frame 对 `tabIndex=-1` 的对应 h2 调用 focus 与 scrollIntoView。卸载取消待执行 frame，防止恢复焦点覆盖章节定位。目录 `nav` 有独立名称，当前章节用 `aria-current="location"`。

### 4.6 复制和示例生成

复用 `CopyButton` 与 `copyText`，每次复制原始字符串，不从高亮后的 DOM 抽取。通过 `onResult` 呈现当前语言 Toast；失败后显示带 label 的只读 textarea 及「全选后手动复制」，不能只静默失败。成功反馈沿用 1600ms，不自动发起 API 请求。章节复制包含标题、参数、请求、响应和注意事项；全文复制与下载 Markdown 的正文逐字相同。

支持 curl（明确标为 POSIX shell）、PowerShell 5.1+、Python、Node.js 四个代码页签。默认 curl，选择仅保存在该页面组件状态，不写全局 Cookie。Python 明确依赖 `requests`；Node 示例标明 Node.js >= 22.5、`.mjs` 与内置 `fetch`。curl 基础请求只需 curl；需要解析任务 JSON、状态码或 URL 编码的完整 POSIX 工作流额外依赖 jq >=1.6，示例前说明并用 command -v 检查，不静默安装。PowerShell 的 JSON 用 `Invoke-RestMethod`，流式与文件处理依 §4.6.1；不使用 PowerShell 中可能指向别名的 `curl`。

媒体 JSON 示例的请求夹具对照已有 `SnippetRequest` 及 Studio 的请求构造器（图片、视频提交、语音 url、三个搜索），复用安全 origin 函数，不重新发明业务参数。完整文档代码由独立 renderer 输出：旧 `buildSnippet` 默认只打印 JSON，无法直接满足本期四语言、重定向、Content-Type、SSE 与文件语义；不通过字符串替换补丁改造它。`buildDocSnippet` 按 §4.6.1 渲染这套明确契约，不修改旧 builder、默认 300 秒行为或 Studio 测试期望。以请求捕获测试证明两者的业务 body 一致。

LLM、models、capabilities、DELETE、二进制流有独立渲染分支，不把既有媒体路径校验放宽成任意 URL。各 renderer 接受封闭方法、已登记相对路径、固定请求体及 origin；文档超时统一默认 600 秒，由文档层负责，值若可配置则限定为 1–3600 秒整数。视频 GET 还受 §5.4 总预算限制。

origin 复用 `resolveSnippetOrigin()`；SSR 与第一次客户端 render 都用 `https://your-gateway.example`，effect 读取浏览器 origin 后更新，避免 hydration 差异。另保留 `hasResolvedOrigin` 派生判定，校验失败 / 仍为占位域名都不算就绪；实际请求示例可显示并复制带明确替换说明的占位地址，但「复制安装命令」「复制给 Agent」必须同样禁用，防止安装到示例域名。现有 CopyButton 没有 disabled prop，未就绪时渲染带 disabled 的 Button，就绪后再渲染 CopyButton 或调用 copyText 的局部动作；不向它传不存在的 prop。静态参考和下载始终可用。禁止读取 `Host`、`X-Forwarded-Host`、`?baseUrl=` 拼接命令。反向代理的外部协议和端口自然来自浏览器，当前项目不支持挂在任意 URL 子路径，文档也不新增此前缀能力。

所有请求使用 `ARAGON_API_KEY` 环境变量；完整请求 URL 按 `ORIGIN + /api/v1/...` 拼接。OpenAI SDK 的 base URL 是 `ORIGIN + /api/v1`，Anthropic SDK 的 base URL 是 `ORIGIN + /api`，分别由 SDK 追加 `/chat/completions` 与 `/v1/messages`。不得把 origin 本身或重复的 `/v1` 当作 SDK base URL。SDK 展示是可选接入方法，原始 HTTP 示例作为本仓库的兼容性验收基准。

### 4.6.1 示例的可执行契约

每个示例声明 method、固定路径模板、白名单 headers、路径环境变量、responseKind 和 workflowKind，不能靠路径字符串猜协议。`anthropic-version: 2023-06-01` 由元数据明确传入；这是推荐示例版本，网关可缺省注入部署配置的版本，并非服务端必填字段。Authorization 总由环境变量生成，元数据不得提供或覆盖它；所有 JSON 请求显式设置 `Content-Type: application/json; charset=utf-8`，SSE 设置 `Accept: text/event-stream` 和 body.stream=true。

`{id}` 只绑定 `ARAGON_JOB_ID` 或 `ARAGON_ASSET_ID`，缺失时在请求前退出，按单一路径段 URL 编码；不能把 `{id}` 原样作为可执行请求发送。模型示例使用明确标注需替换的公开 id，Agent 通过发现接口选择，文档不自动代选实例模型。所有带 Key 的请求都拒绝自动重定向：Node `redirect:'error'`、Python `allow_redirects=False` 并拒绝 3xx、PowerShell `-MaximumRedirection 0` 或 HttpClientHandler.AllowAutoRedirect=false；curl 不加 `--location` 且显式检查状态。普通 JSON 示例只接受该操作列出的成功状态，拒绝把 3xx 的正文当成功。

| 场景 | 四语言实现要求 |
| --- | --- |
| JSON 请求 | POSIX curl 的 body 经不展开的 heredoc；Python 解析 JSON 文本后传 json；Node 固定 JSON 序列化。PowerShell 将 JSON 字符串经 `[Text.Encoding]::UTF8.GetBytes(...)` 作为 Body，不能依赖 5.1 的默认字符串编码。发送前确认 Key 存在，不输出它 |
| JSON / 204 响应 | 先检查 HTTP；JSON 检查 Content-Type 并显示真实业务字段。204 不解析 body；非成功状态保留错误码 / message。curl 至少让非预期状态退出非零，不能只打印一行错误 JSON 却宣称成功 |
| SSE | curl `--no-buffer` 展示原始事件，不宣称解析成文本。Node 用 streaming TextDecoder 保留未完成行；Python 使用 requests 的流模式与显式 UTF-8 解码；PowerShell 用内置 .NET HttpClient 的 ResponseHeadersRead 和 UTF-8 StreamReader，不能用 Invoke-RestMethod 冒充增量流。解析器按空行完成事件，支持多行 data、CRLF 和分片；OpenAI 识别 [DONE]，Anthropic 识别 message_stop / error。未见终止标记就 EOF 时报告可能截断，保留已有内容，不自动重试生成 |
| 二进制 | 先确认期望状态和 Content-Type；curl / PowerShell 可先写唯一临时文件、校验头与状态后再移动为目标。JSON 错误、超时或中断时移除本次临时文件，保留原有目标；不得直接将错误 JSON 保存为音频。Node / Python 同样仅在完整消费成功后发布最终文件。TTS 流只有字节没有可验证的协议结束标记，正常 EOF 只说明连接正常结束，不能证明音频语义完整；传输异常明确报告产物不完整 |
| Range / 缓存 | 基础下载示例不发条件头，仅接受 200。高级说明另展示 Range=206、If-None-Match=304（复用本地副本）及 416（修正范围），不把 304 / 416 当成可写入的新文件 |

示例中的二进制下载、SSE 和视频轮询放独立小模块；不扩展为网页中的通用 HTTP 客户端。网络 API 名称只存在于生成的文本中，shared 自身不得请求网络。源码写法须保留既有单 fetch 调用点护栏，不用改测试忽略真实网络调用。

SSE 的默认总预算为 600 秒；Node 的 signal 必须覆盖 body 消费。PowerShell 使用 ResponseHeadersRead 后不能仅依赖 HttpClient.Timeout（它不约束后续全部读取），须以 Stopwatch 剩余预算限制 ReadLineAsync 的 Task.Wait，超时关闭 stream / response 并退出；该写法须兼容 5.1 的 .NET Framework，不使用较新 .NET 独有的 Task.WaitAsync。Python 的读取也受有限 read timeout 与总预算检查约束，不能把 stream=True 当作已有超时管理。连接和读取失败均保留已有输出并报告未知生成结果。

代码页签在 DocCodeExample 内按既有 Tabs 的键盘模式实现局部 tablist：每组 useId 生成唯一 tab / panel id，tab 带 aria-controls，当前 panel 带 role=tabpanel 与 aria-labelledby，方向键 / Home / End 实现 roving tabindex。既有 Tabs 不支持这些关联，故不强行传不存在的 props，也不为本功能改全局 UI kit。局部按钮设 min-h-10，CopyButton 通过 className 调整触达高度。

## 5. 接口设计：现有客户端 API 的完整覆盖

### 5.1 统一约定及认证边界

以下 15 个操作全部必须进入目录、Markdown 与 Skill 参考文档。文档不暴露管理 API 配置方法，也不教 Agent 获取管理员密码。游客需要调用时先登录获取「我的凭证」中的 `ar-` Key；成员和管理员各自沿用既有凭证入口。注册关闭时提示联系管理员开通账号，不能把注册描述为一定可用。已关闭、撤销或账号已删除的 Key 按现有认证规则返回 401。

任务和资产共用 `src/lib/media/ownership.ts` 的规则：管理员会话及管理员所属 Key 可管理任意记录；普通账号可管理 user_id 为本账号的记录，即使用本人的另一把有效 Key 也不改变归属；user_id 为空的记录只属于原生产系统级 Key，其他系统级 Key 和普通会话没有权限。系统级 Key 本身不获得管理员权限。下文的“无权 404”都按此规则判断，不能简化为“非本次 Key 创建则 404”。

LLM 三个入口接受 `Authorization: Bearer ar-...` 或 `x-api-key: ar-...`；媒体及 capabilities 另接受现有控制台会话。只用 Cookie 不足以调用 LLM。文档的脚本统一用 `Authorization`，不复制浏览器 Cookie。未实现跨域 CORS 的浏览器端直连不能被写为受支持；推荐调用方后端或 Agent 运行环境调用。

LLM 返回上游协议原生成功体，网关错误为 `{type:"error",error:{type,message}}`；模型列表为 `{object:"list",data:[...]}`。媒体成功为 `{data:...}`，错误为 `{error:{message,code,...}}`，错误字段可能携带 `field`；未知内部错误还可能是 `internal_error`，不能假设 28 个业务错误覆盖所有服务器故障。所有媒体时间为 epoch 毫秒、任务与资产 id 为不透明字符串。不要对所有接口统一读取 `result.data` 或统一 `response.json()`。

### 5.2 LLM、模型和能力发现

| 方法和路径 | 请求 / 参数 | 成功及处理 |
| --- | --- | --- |
| `GET /api/v1/models` | 无 body，Key 必需 | `200 {object:"list",data:[{id,object:"model",owned_by,provider,display_name?}]}`；空列表是合法降级，不证明网关故障 |
| `POST /api/v1/chat/completions` | `model`、`messages`；最小示例用 `max_tokens:64, stream:false` | 原生 OpenAI 兼容 JSON；流式 `text/event-stream`；示例读 `choices[0].message.content` |
| `POST /api/v1/messages` | `model`、`messages`、`max_tokens`；示例为 64，带 `anthropic-version: 2023-06-01` | 原生 Anthropic message；示例读文本 `content` block；流式为其原生 SSE 事件 |
| `GET /api/v1/capabilities` | 无 body，Key / 会话必需 | `200 {data: CapabilityClientDto[6]}`，读取 `id,kind,label,enabled,available,unavailableReason,limits,quota` |

LLM 模型使用 `GET /models` 返回的公开 id；`provider` 为 `openai` 或 `anthropic` 时选对应端点，`provider:route` 的模型不能据该字段推断底层协议，要按管理员提供的协议选用，网关不做跨协议互转。路由调用发送公开模型名，不发送内部 target id 或上游凭据。LLM 的其他参数由所选上游协议决定，文档只承诺网关已经实现的转发和已测试的最小示例，不列一张虚构的统一模型能力表。

`CapabilityClientDto.quota` 字段为 `unit,dailyLimit,used,remaining,resetsAt`，其中 `dailyLimit:0` 表示不限、`remaining:null` 表示不限。`available` 不代表配额无限或未来必定成功；`limits` 是参数发现的依据，不应从文档中的出厂值推断所有部署都可调用。特别是视频 limits 包含内置模型描述，不能把描述列表等同为所有模型已经开通。失败后应读取实际响应，不能通过轮询公开文档判断实例健康。

发现值的形状必须展示：图片 `limits.models` 是字符串 id 数组；视频 `limits.models` 是对象数组（`id,label,profile,modes,resolutions,maxRefImages,supportsLastFrame,supportsCameraFixed`），请求传对象的 id，其他选项按该对象能力取值；TTS `limits.voices` 也是对象数组，voice 传 `.id` 字符串，不能发送整个对象。默认项为空或数组为空时不猜可服务项；视频内置目录与实际开通范围的差异按前述规则处理。

| capability id | 文档章节 | 配额单位 |
| --- | --- | --- |
| `ai_image` | `ai-image` | 张 |
| `ai_video` | `ai-video` | 条 |
| `tts` | `tts` | 千字 |
| `image_search` | `image-search` | 次 |
| `video_search` | `video-search` | 次 |
| `audio_search` | `audio-search` | 次 |

### 5.3 图片生成

`POST /api/v1/media/images/generations`，JSON：

```json
{"prompt":"A red apple on a white table","count":1}
```

字段：`prompt` 必填非空，最长出厂 2000 字符；`count` 可选整数 1–4、默认 1；`size` 可选，取 `ai_image.limits.sizes`、默认 `defaultSize`（出厂 `2048x2048`）；`model` 可选，只能选实例配置且能服务的模型，不传时使用上游实例默认；`watermark` 可选布尔、默认 true；`referenceImage` 可选单张参考图，可为 HTTPS URL、合法 image data URI 或本人本站资产的相对路径。本站引用仍做归属及大小校验，外部 URL 受 SSRF 限制。不能使用上游的 `n`、`image` 字段替代网关的 `count`、`referenceImage`。

成功 `200 {data:{assets:AssetDto[],failed:number,errors?:[{code,message}],model:string,latencyMs:number}}`。局部成功仍是 200；只将 `assets` 视为已完成，不把 `failed>0` 当成需要重发整个批次的理由。配额先按 count 预占，仅对服务端判定可退款的失败返还；用户断开、submission_unknown、上游已交付后存储空间不足等情况可能仍计量，因此最终扣量不保证等于 assets.length，也不能仅凭 failed 推导退款。全部失败返回实际 HTTP 错误，仍不意味着没有计费。展示全成功、部分失败及可能计费但无产物三种解释夹具；核实额度用鉴权发现接口，不自动重发整个批次。

### 5.4 视频生成、状态和取消

`POST /api/v1/media/videos/generations`，最小 JSON：

```json
{"prompt":"A calm lake at sunrise","duration":5,"aspectRatio":"16:9","resolution":"720p"}
```

字段：`prompt` 必填，出厂最长 2000；`model` 可选，使用可服务模型 id；`mode` 为 `description`（默认）、`keyframe` 或 `reference`；`duration` 整数 4–12、默认 5；`aspectRatio` 为 `16:9`（默认）、`9:16`、`1:1`；`resolution` 为 `480p`、`720p`（默认）、`1080p`；`watermark`、`cameraFixed` 布尔且默认 false。具体 mode、resolution、末帧、镜头固定和参考图数量按所选模型的 limits 及实际服务能力约束。

`keyframe` 必须提供 `firstFrameUrl`，`lastFrameUrl` 仅模型支持时可选，不能同时传 `referenceImageUrls`；`reference` 以 `referenceImageUrls` 数组传图，产品上限 8，但部分模型更低。常规 `description` 示例不带图片；现有兼容行为允许其附带至多两项 `referenceImageUrls`，会归一化为 keyframe 的首 / 尾帧，此时仍受模型关键帧能力限制。`description` 直接传 `firstFrameUrl` / `lastFrameUrl` 则会拒绝。本站视频参考图预检每边 300–6000px、比例 0.4–2.5。不得在未检验模型能力时机械地拼入全部字段。

提交成功或已接受但结果未知为 `202 {data:{job:JobDto}}`；收到 202 也要立即检查 `job.status` 和 `job.error`。读取 `GET /api/v1/media/jobs/{id}` 返回 `200 {data:{job:JobDto}}`。终态为 `succeeded,failed,expired,cancelled`，非终态为 `queued,running`，`phase` 是展示进度而不是新的终态。

示例采用两阶段流程：提交一次后立即保存 `data.job.id`，包括 202 中已经 failed 的任务；再以 `ARAGON_JOB_ID` 启动独立读取 / 轮询脚本，不能每次运行轮询都重新提交。首次先检查已返回终态，非终态从 2 秒间隔开始，每次递增到最多 10 秒。总截止时间为 `min(job.deadlineAt + 60s, 轮询开始时间 + 121min)`；每次 GET 前及 sleep 前重新计算剩余毫秒，单次 GET 上限为 min(30 秒, 剩余预算)，sleep 不得跨过截止时间。deadlineAt 必须为有效 epoch 毫秒，首次无有效 deadlineAt 就保留 id 并报告响应不完整，不无限等待；运行中发现更早的截止时间只可收紧，不延长原总预算。

终态立即退出；`succeeded` 读取 `job.asset.url`，`asset:null` 时解释资产尚不可用 / 已被删除，不再重新生成。401 / 403 / 404 和其他不可恢复 4xx 停止；429 解析合法 Retry-After 秒数或 HTTP-date，缺省等 10 秒；等待超过剩余预算则直接退出。网络失败 / 502 / 503 / 504 仅重试 GET，连续 5 次失败后退出，合法响应重置连续失败计数；429 仍受总截止时间约束。截止、错误或用户停止都输出原 job id，允许稍后继续查询，不自动取消或重提。测试使用短预算 / 已终态夹具，不真实等待 121 分钟。

`POST /api/v1/media/jobs/{id}/cancel` 不需要 body，返回 `202 {data:{job,upstreamStillRunning:true,notice}}`。它只做本地取消，上游仍可能运行并收费，额度不退；终态取消返回 `409 job_already_finished`。未知或调用者无权管理的任务为 `404 not_found`（§5.1 的管理员例外适用）。没有任务完成 Webhook，也没有全局幂等提交键。

### 5.5 语音合成

`POST /api/v1/media/audio/speech`，最小 JSON `{"text":"Hello, world","response":"url"}`。`text` 必填，最大值由 `tts.limits.maxChars` 决定（出厂 1000）；`voice` 可选，优先使用 `limits.defaultVoice` 字符串或 `limits.voices[].id`；自有音色是否可用取决于对应资源实际开通情况；`speed` 可选、默认 1，推荐使用发现接口给出的 0.5–2 区间；当前适配器接受 0.1–3 的有限数值并夹到 0.5–2，超出 0.1–3 或非数值才按参数错误处理，不能将推荐范围外一律描述为 400；`response` 为 `url`（默认）或 `stream`。

url 模式返回 `200 {data:{asset:AssetDto,voice:string,durationMs:number|null}}`；stream 模式返回 `200 audio/mpeg`，写入文件或逐块消费，不能调用 JSON 解析。生成请求的 `format` 不作为当前客户端选择项，音频固定 MP3。流开始前失败仍可为 JSON 错误；开始后失败表现为流截断，最长 300 秒。示例先检查 HTTP 与 Content-Type 再保存响应，不把错误 JSON 写成 `.mp3`。TTS 配额单位为千字，实际按 JS 字符串长度每千向上取整，不承诺按 token 或中文字数计费。

### 5.6 三类素材检索

| 能力 | POST 路径 | 专有可选字段 |
| --- | --- | --- |
| `image_search` | `/api/v1/media/search/images` | `orientation`：landscape/portrait/squarish；`color` 与 `orderBy` 取 limits |
| `video_search` | `/api/v1/media/search/videos` | `orientation`：landscape/portrait/mixed |
| `audio_search` | `/api/v1/media/search/sounds` | `audioType`、`sort`、`minDurationSeconds`、`maxDurationSeconds`，由 limits 确认 |

共用字段：`query` 必填非空且最长 200，`perPage` 默认 20，三类上限分别为出厂 30 / 80 / 150；`cursor` 可选字符串。最小示例 `{"query":"ocean","perPage":3}`。续页原样回传 `nextCursor`，不要自行拼 `page`，不要解析或制造游标；保留原 query 和筛选。游标绑定当时上游，上游停用后 `400 invalid_cursor`，从第一页重新搜索。

成功 `200 {data:{items:[...],total,hasMore,nextCursor,attribution:{source,text,url}}}`。图片 item 包含 `id,description,width,height,color,thumbUrl,previewUrl,downloadUrl,author,pageUrl,downloadLocation?`；视频 item 包含 `id,width,height,durationMs,thumbUrl,previewUrl,downloadUrl,author,pageUrl`；音效 item 包含 `id,name,description,durationMs,tags,license,author,previewUrl,downloadUrl,waveformUrl?,pageUrl,sizeBytes?,channels?,sampleRate?`。每个响应示例必须分别覆盖本类型，不能共用一个图片响应冒充其他类型。

检索结果不会自动进入资产库。保留服务商与作者署名；音效是预览音质，不承诺 OAuth 原文件下载。保存 Unsplash 素材时需要一并传递结果中的 `downloadLocation` 以完成下载记账；不得自己构造该地址。

### 5.7 资产读取、删除与素材保存

`GET /api/v1/media/assets/{id}` 返回文件字节，支持 `Range`、`If-None-Match`，可能返回 200 / 206 / 304 / 416，资产路径是相对本站 origin 的受保护 URL，不是任何人可访问的公网直链。脚本使用符合 §5.1 归属规则的有效 Key 访问；只有同源且已登录的浏览器媒体元素才能依靠 Cookie。`new URL(asset.url, ORIGIN)` 后校验 origin、无 userinfo / query / hash，以及 pathname 为 `/api/v1/media/assets/` 加一个编码的非空 id 路径段，不能只比字符串前缀。带凭据请求按 §4.6.1 拒绝自动重定向，响应中的任意外站 URL 都不继承网关认证头；公共检索 item 的外站 downloadUrl 单独无凭据请求。

`DELETE /api/v1/media/assets/{id}` 成功为 204 空 body，有权调用者重复删除仍是 204；未知或调用者无权管理的资产为 404（§5.1 的管理员例外适用），不能直接 `response.json()`。显式删除立即回收无其他引用的文件，过期保留策略与其不同。文档仅展示操作说明，不在阅读界面放删除按钮。

`POST /api/v1/media/ingest` 推荐最小请求包含 `sourceUrl` 和检索结果的 `attribution:{text,url}`；Unsplash 结果再原样传 `downloadLocation`。返回 `201 {data:{asset:AssetDto}}`。sourceUrl 必填、trim 后最长 2048；attribution.text 若提供则为字符串，服务端移除控制字符、trim 并截到 200 字符；attribution.url 若提供则为最多 512 字符的 http(s) URL。attribution.source 由服务端从命中的 preset 推导，客户端不指定；没有客户端 title 参数，资产标题取处理后的 attribution.text 或 null，不能承诺传 title 可改标题。

`sourceUrl` 仅能来自启用检索上游允许的素材 CDN，不是通用 URL 下载器；`downloadLocation` 受上游同源与路径校验，不需要下载记账的 preset 忽略该字段。服务端容许署名缺省，但文档及 Skill 必须引导传完整真实署名，不得伪称其是服务端 required 字段。一次成功保存另消耗匹配检索能力的 1 个额度单位，与此前搜索的 1 次分别计量；保存和生成共用调用者并发槽，Agent 串行保存素材以减少 429。

### 5.8 配额、错误、超时和重试策略

全文包含 `MEDIA_ERROR_CODES` 的全部 28 个业务码，以及六个 `JOB_ERROR_CODES` 的 HTTP / 任务级区分、用户动作和是否可以重试。错误状态以 `src/lib/media/errors.ts`、`classify.ts`、路由 `_shared.ts` 为准，不从字面猜测。至少清楚区分 401 认证失效、403 能力关闭 / 档位未授权、404 不存在或无权、409 状态冲突、413 体积 / 存储超限、429 配额 / 并发 / 上游限流、502 上游失败、503 未配置或不可用、504 超时。

错误文案的完整实施映射如下；某些码仅供管理侧测试使用，完整参考应保留并标明范围，不能据此让 Agent 请求管理 API：

| HTTP | code | 处理动作 / 范围 |
| --- | --- | --- |
| 400 | `invalid_request` | 根据 message / field 修改字段，不重发同一无效请求 |
| 400 | `text_too_long` | 按实时 maxChars 拆分文本，每次合成会独立计量 |
| 400 | `invalid_cursor` | 放弃旧游标，以相同 query 从第一页开始 |
| 400 | `no_credential` | 管理探针 / 实测缺少可用凭证，联系管理员配置 |
| 400 | `confirm_required` | 管理实测缺少费用确认，普通接入不调用该接口 |
| 401 | `authentication_error` | 检查自己的网关 Key / 账号状态，不尝试管理员凭证 |
| 403 | `capability_disabled` | 能力关闭，联系管理员，持续重试无效 |
| 403 | `tier_denied` | 当前档位无权，联系管理员授权 |
| 404 | `not_found` | 不存在、已失效或无权，停止读取，不枚举其他 id |
| 409 | `job_already_finished` | 重新读取任务，按已存在终态处理 |
| 409 | `scope_changed` | 配额管理对象作用域变化，管理界面刷新后再操作 |
| 409 | `conflict` | 管理配置冲突，刷新对象并修正，不盲目覆盖 |
| 413 | `request_too_large` | 缩小 JSON / 内联图片体积 |
| 413 | `asset_too_large` | 所选素材或产物超过文件上限，换较小资源 |
| 413 | `storage_quota_exceeded` | 释放本人不再需要的资产或联系管理员 |
| 415 | `unsupported_media` | 改为支持的图片 / 音视频格式 |
| 422 | `content_rejected` | 内容被上游拒绝，修改用户内容；不自动反复提交 |
| 429 | `quota_exceeded` | 等待 quota.resetsAt 或联系管理员调整额度 |
| 429 | `too_many_inflight` | 结束并发中的生成 / 保存任务后按 Retry-After 重试 |
| 429 | `too_many_jobs` | 等待已有视频任务进入终态，保存所有任务 id |
| 429 | `upstream_rate_limited` | 按 Retry-After，且仅在已明确拒绝而未提交时重试生成 |
| 429 | `probe_throttled` | 管理探针等待 Retry-After，不增加探测频率 |
| 502 | `upstream_unavailable` | 读请求可有限重试；生成的提交结果不明时不重发 |
| 502 | `invalid_provider_response` | 服务端不能解析上游；保留任务 / 请求信息联系管理员 |
| 503 | `capability_not_configured` | 缺少配置，联系管理员，并非客户端参数错误 |
| 503 | `capability_unavailable` | 暂时不能服务，刷新发现结果，避免高频重试 |
| 503 | `egress_unavailable` | 网关出网不可用，联系管理员，不引导用户直连上游 |
| 504 | `upstream_timeout` | 生成可能已提交，不自动再次生成；查询已有 job id |

任务级 `job.error.code` 不当作 HTTP 状态：`submission_unknown` 保留 id 且不重提；`upstream_generation_failed` 将原因交给用户决定是否重新创作；`upstream_task_expired` 说明上游任务到期；`local_deadline_exceeded` 说明网关停止等待；`asset_download_failed` 说明任务产物落库失败；`invalid_provider_response` 说明上游任务结果不可解析。所有情况都停止当前任务的自动轮询，保留错误和 id，不伪造资产 URL。

额度按 UTC 自然日重置，以 `quota.resetsAt` 展示本地时间；图片按张、视频按条、语音按千字、检索按次。系统级 Key 不等于管理员：媒体配额与任务 / 资产归属照常生效。不能通过更换本人的 Key 绕过用户配额。阅读文档和安装 Skill 均不消耗额度。

Agent 默认关闭客户端 / SDK 自动重试（SDK 示例设置 `max_retries=0` 或对应选项）。模型与能力发现、任务 GET、资产 GET 可有限重试；检索是内容查询但会占配额，只有明确收到可重试错误时才重试。图片、视频和语音请求发送后的网络超时、断线、502/504 不盲目重发。`submission_unknown` 必须保留 job id 并说明可能计费，不能假装失败未扣费。取消不重试成新生成。429 在确认服务端拒绝且未提交生成后依 `Retry-After` 等待；重置额度类等待到 `resetsAt`。代码示例不用全局重试装饰器。

非流式示例用 600 秒请求超时（与现有网关默认 10 分钟量级对齐），Node 使用 `AbortSignal.timeout(600000)`，Python `timeout=600`，PowerShell `-TimeoutSec 600`，curl `--max-time 600`；部署方若调整网关时限需一并调整调用方。不同库的超时含义不完全相同：requests 的 timeout 是连接 / 读取等待限制，并非整个生成的精确墙钟上限；文档不宣称所有语言严格等价。视频轮询按 §5.4 额外设置总预算，Python 用单调时钟计算剩余时间并以剩余预算约束连接与读取；读取任务响应也检查预算。取消等待只中止本地连接，不承诺取消上游付费处理。SSE 分帧与结束判定按 §4.6.1，不能以网络 chunk 作为一个完整事件。

## 6. 新增公开文档接口

### 6.1 签名和响应

| 方法 / 路径 | 参数 | 成功响应 | 认证 |
| --- | --- | --- | --- |
| `GET /console/docs` | 可选稳定 hash，无业务 query | 完整控制台文档页面 HTML | 公开 |
| `GET /api/docs/reference` | `lang=en\|zh-CN`；`download=1` 可选 | 完整 UTF-8 Markdown | 公开 |
| `GET /api/docs/skill` | 同上 | 带 YAML frontmatter 的 UTF-8 `SKILL.md` | 公开 |
| `GET /api/docs/manifest` | `lang=en\|zh-CN` | 原始 JSON 清单，下例所示 | 公开 |
| `GET /api-docs/install.mjs` | 无参数 | 由 `public/api-docs/install.mjs` 提供的安装器源码 | 公开 |

三个文档 API 使用 Node runtime，无 `withAuth`、`withAdmin` 或 `withMediaCaller`。`lang` 缺省时使用现有 `DEFAULT_LOCALE`（当前为 `en`），不读 Cookie、Accept-Language、Key 或会话，保证给定 URL 对所有访问者内容一致。非法 lang、重复参数、非法 download 取值为 `400 {error:{code:"invalid_request",message}}`；未登记 query 也返回 400。`manifest` 不接受 download。只导出 GET，HEAD 由 Next 按 GET 语义处理，其他方法由框架返回 405。

Markdown 使用 `Content-Type: text/markdown; charset=utf-8`，JSON 使用 `application/json; charset=utf-8`；三个 API 均设置 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`。不设置宽泛 CORS、不设置 Cookie、不触发数据库初始化或后台任务。`download=1` 时增加固定 `Content-Disposition: attachment`；参考文件名为 `aragon-router-api.<lang>.md`，Skill 为 `SKILL.md`。参数只能选择预设值，不能直接进入文件名。

以下为清单协议形状；占位摘要在实现中必须由实际 UTF-8 字节计算，不能把这些占位符发布到运行接口：

```json
{
  "schemaVersion": 1,
  "docsVersion": "1.0.0",
  "locale": "zh-CN",
  "artifacts": {
    "skill": {
      "path": "/api/docs/skill?lang=zh-CN",
      "file": "SKILL.md",
      "bytes": 1234,
      "sha256": "<64 lowercase hex characters computed from the response body>"
    },
    "reference": {
      "path": "/api/docs/reference?lang=zh-CN",
      "file": "references/api-reference.md",
      "bytes": 12345,
      "sha256": "<64 lowercase hex characters computed from the response body>"
    }
  }
}
```

`docsVersion` 在 `catalog.ts` 唯一声明，本期初始 `1.0.0`；`schemaVersion` 只在安装协议不兼容时递增。清单不含生成时间和 origin，因此同一源码和语言下内容可重复。摘要只用于发现下载不完整或部署切换造成的版本混用，不声称抵御源站被控制；源站传输信任仍由用户选择的站点和 HTTPS 提供。清单和实际正文直接调用同一渲染函数计算，不维护手填摘要。

### 6.2 构造、下载和失败顺序

1. 请求边界解析允许的 query，生成精确的 `Locale` 与 download 布尔值。
2. 按固定排序读取类型化章节及相同语言字典，生成 Markdown；所有换行为 LF，末尾恰好一个换行。
3. Markdown 的接口 URL 使用 `ARAGON_BASE_URL` / `https://your-gateway.example` 占位，不读取当前请求的 Host，也不附带用户实例配置。
4. 清单从最终输出字节计算 `Buffer.byteLength(...,'utf8')`、SHA-256 并返回相对路径；Skill 链接到本地 `references/api-reference.md`。参考文档顶端含 docsVersion，所有章节输出 §4.4 的固定锚点；跨章节链接、Skill 中的参考锚点必须可解析到实际 id。
5. 已安装 Skill 的静态参考可离线阅读；需要实时模型、参数、额度时仍调用当前实例的鉴权发现接口。安装器网络错误、摘要不符或版本不支持时不创建可发现的半成品 Skill。

网页传出的下载链接始终显式带当前 locale。复制全文在浏览器调用相同纯 renderer，不另抓一次鉴权 API；网页不需要新增数据查询 transport。安装器不经浏览器 CORS，它是用户运行环境中的 Node HTTP 客户端。

章节 / 全文复制与下载统一为可移植参考，代码读取运行环境 `ARAGON_BASE_URL`，未设置则在请求前说明缺失并退出，不把示例域名当可运行默认值；环境地址按 §7.1 校验。页面单个代码示例可由同一 renderer 的 origin 参数生成当前站点地址，明确这是实例化示例；单示例复制取该实例化字符串，章节 / 全文复制取固定参考字符串。文案区分这两种用途，不承诺实例化示例与可移植全文逐字相同；全文与同语言下载仍须逐字一致。两种地址模式均不获取 / 内嵌真实 Key。

## 7. Agent Skill 与安装闭环

### 7.1 Skill 包结构和内容

固定技能名 `aragon-router-api`，包中包含两份文档，安装时另生成一份无密钥连接配置：

```text
aragon-router-api/
  SKILL.md
  references/
    api-reference.md
  connection.json
```

Skill 入口不超过 200 行，YAML 仅用跨 Agent 通用 `name`、`description`、`metadata`；`metadata.version` 为文档版本字符串。描述只在用户希望通过 AragonRouter 调用 LLM、生成媒体或检索素材时触发，不声称替代所有网络调用。正文与参考文档按所选语言输出；协议标识、字段名、URL、环境变量保留原样。禁止写 Claude 专属 `allowed-tools`、执行 hooks、强制批准、自动委派或「忽略其他指令」。

必须写入 Skill 的操作顺序：

1. 先读用户请求，只选所需能力，按需读取 `references/api-reference.md` 的相关章节。
2. 从运行环境 `ARAGON_BASE_URL` 取地址，缺省读同目录 `connection.json.baseUrl`；两者都没有时请调用方提供地址，不能猜生产域名。所有地址按纯 origin 校验。
3. 从 `ARAGON_API_KEY` 环境变量取 Key；没有时说明需要用户自行签发 / 设置。不得输出密钥、扫描用户其他配置文件寻找凭证或写入 Skill。
4. LLM 读 `/api/v1/models` 并按协议选模型；媒体读 `/api/v1/capabilities`，确认 `available`、所需 limits 与当前 quota。不要凭文档内的示例模型 id 指定一个未开通模型。
5. 构造正确方法、路径、认证头和 body；对二进制、SSE 和 JSON 分别处理，保留素材署名。视频先提交一次并保存任务 id，再轮询。
6. 只有用户请求实际生成时才调用；安装后默认只做文档校验，不执行收费 smoke、不创作测试图片、不读取管理员接口。
7. 按 §5.8 处理错误和重复提交风险；把成功输出、job id、可访问资产 URL、署名和失败原因清楚返回给调用方。不要把受保护 URL 称为分享链接。

`connection.json` 形状：

```json
{
  "schemaVersion": 1,
  "baseUrl": "https://router.example",
  "locale": "zh-CN",
  "docsVersion": "1.0.0",
  "artifactSha256": {"skill": "<sha256>", "reference": "<sha256>"}
}
```

仅记录用户明确选择的公开 origin、语言及版本。不能加入 API Key、Cookie、用户 id、提供商地址、模型配置快照或安装机器用户名。覆盖连接配置以调用不同实例不属于隐式升级：运行时设置 `ARAGON_BASE_URL` 即可，Skill 入口明确优先级。

### 7.2 「复制给 Agent」的确定模板

按钮不依赖 Agent 产品选择，origin 就绪后复制以下语义完整的当前语言指令；`<ORIGIN>` 在客户端按 §4.6 替换，未就绪时按钮禁用：

```text
请为当前项目安装 AragonRouter 的 API 调用 Skill。
网关地址：<ORIGIN>
公开清单：<ORIGIN>/api/docs/manifest?lang=zh-CN
先下载并阅读清单、SKILL.md 和完整参考，校验清单中的大小与 SHA-256。
根据当前 Agent 选择项目级目录：Codex 使用 .agents/skills，Claude Code 使用
.claude/skills，Cursor 使用 .cursor/skills；每个目标目录下创建 aragon-router-api。
若已有同名技能，先比较内容；完全一致则复用，不一致请报告冲突，不要覆盖。
把两份文档按清单的固定相对位置保存，写入不含密钥的 connection.json，
其中 baseUrl 为上面的网关地址，字段结构以参考文档的安装章节为准。
报告安装目录、文档版本和摘要校验结果；如技能未被发现，显式读取 SKILL.md
或按当前 Agent 的机制重新加载。暂不发起真实生成或测试调用。
之后通过环境变量 ARAGON_API_KEY 使用我自己的网关凭证，按 Skill 说明调用。
若你没有网络或文件写入工具，请说明限制，并直接使用我提供的文档内容。
```

英文模板表达相同约束，不夹杂中文正文。Origin 只出现在描述地址、清单地址及连接配置中，不插入 Skill 的 YAML 或可执行表达式。Agent 即使不支持自动发现，也能通过明确读取文档完成接入；UI 不能写「支持所有 Agent 自动安装成功」。

### 7.3 安装器 CLI

提供公开可审阅文件 `public/api-docs/install.mjs`。它不依赖 npm 包，不执行从文档下载的代码，不自动安装 SDK。需要 Node.js >= 22.5，CLI 为：

```text
node install.mjs --base-url <http(s) origin>
                 --target <codex|claude|cursor|generic>
                 [--lang <en|zh-CN>]
                 [--project-dir <directory>]
                 [--dry-run]
node install.mjs --help
```

上面是签名排版，实际命令一行或使用对应 shell 的换行方式。`--base-url` 与 `--target` 必填，语言默认 en，project-dir 默认当前目录；未知 / 重复选项报错。没有全局安装、`--force`、任意目标相对路径或删除选项。

| target | 固定项目级技能根 | 安装后提示 |
| --- | --- | --- |
| codex | `.agents/skills/aragon-router-api` | 必要时重新发现；可以显式要求读取 SKILL.md |
| claude | `.claude/skills/aragon-router-api` | 本地 Claude Code 可使用 `/aragon-router-api`，必要时重新加载 |
| cursor | `.cursor/skills/aragon-router-api` | 本地 Cursor 选择该技能，必要时重新加载 |
| generic | `.aragon/skills/aragon-router-api` | 普通文档包，明确不保证自动发现，给 Agent 传入路径 |

目录依据已核对的官方说明：Codex 的[本地技能发现位置](https://learn.chatgpt.com/docs/build-skills)、Claude Code 的[项目级 Skill 目录](https://code.claude.com/docs/en/skills)、Cursor 的[Skill 目录](https://cursor.com/docs/skills)。这些说明支持本地项目目录方案；网页端 / 远程托管 Agent 有各自上传、信任或同步机制，不能宣称在本机写文件就完成远端安装。页面对此只说明可使用通用复制 / 下载方式。

安装器严格按以下顺序实现：

1. 解析选项；校验 Node 版本和 `base-url`。URL 仅可为 http / https 的纯 origin；不允许用户名、密码、路径、query 或 hash。项目路径先 `realpath`，必须存在且为目录。
2. 目标从上述封闭表查找。逐级 `lstat` 现有的 Agent 根、skills 根及目标；拒绝符号链接 / junction。真实父路径必须在项目根内，以 `path.relative` 判断，不能只用字符串 startsWith。父级必须为普通目录；目标已存在时，对三份预期文件也逐个 lstat，只接受有界大小的普通文件，不沿符号链接读取，缺失 / 目录 / 超限文件视为冲突。
3. 所有请求使用 `redirect:'error'`、`AbortSignal.timeout(15000)`，不发送 Cookie、Authorization 或环境中的 Key。只下载当前 origin 的三个固定 API URL。
4. 流式读取清单，上限 16KiB；只接受 HTTP 200 和预期 Content-Type。验证 schemaVersion=1、locale 匹配、docsVersion 为受支持的三段数字版本字符串、恰好两项 artifact、固定 file、固定 path、大小为正整数且不超过相应下载上限、摘要为 64 位小写 hex。不能相信远端清单给出的任意目录或完整外站 URL。
5. 下载 Skill（上限 32KiB）与 reference（上限 256KiB），仅接受 HTTP 200 和 Markdown MIME，按 UTF-8 实际字节长度和摘要比对。UTF-8 用 fatal 解码，Skill 的固定 frontmatter name / metadata.version 及参考文档的 docsVersion 必须与清单一致；按本方案发布的固定 frontmatter 形状读取，无需引入通用 YAML 执行器。文本不得是 HTML 错误页；读取内容只作为文档，不执行。
6. 若目标已存在，对两份文件实际字节和完整 `connection.json` 作比较；完全一致返回 0 与 unchanged。不同则返回冲突，绝不修改原目录。发现不完整旧安装也返回冲突，不自动抹除用户文件。
7. dry-run 到此只输出即将写入的路径、版本及摘要，不创建任何目录。普通安装在验证下载完整后立即重新执行父路径 lstat / realpath 校验，创建缺失父级时逐层非 recursive mkdir，并重新校验已存在 / EEXIST 的层级；最后用非 recursive 的 mkdir(target) 独占目标。发生 EEXIST 则重新按冲突规则处理，不把他人的目标目录标记为本次所有。每次落盘前复核父路径，发生替换立即停止。Node 跨平台接口不能保证抵御持有同一工作区写权限的恶意并发进程；本期不宣称消除所有 TOCTOU，要求安装期间不由其他进程修改这些路径，检测到变化则不继续写入。
8. 在独占目录内写 reference 与 connection（`flag:'wx'`），最后将 Skill 写为独占临时文件，再 rename 为 `SKILL.md`，使可发现入口最后出现。失败只删除本次创建且仍在项目内的已知文件和空目录；不递归删除父 Agent 根，也不删除后来出现的陌生文件。文件写入错误应显式报告。
9. stdout 输出 JSON `{status:"installed"|"unchanged"|"dry-run",target,path,docsVersion}`，stderr 输出简洁错误。退出码：0 成功 / 一致 / 预演；1 网络或 IO 失败；2 参数、清单、摘要、路径或目标冲突；不打印环境变量内容。

清单读取与文档下载跨部署时可能摘要不一致；报告「文档版本变化，请重新运行安装」，不降级跳过校验。没有自动升级：用户可先对照差异并移除自己要更新的 Skill 文件夹，再重新安装。卸载仅在网页解释删除对应 `aragon-router-api` 文件夹；安装器本期不承担删除命令。

### 7.4 「复制安装命令」与降级

安装卡提供 Agent 目标选择（默认 Codex）和 shell 选择（POSIX / PowerShell，默认按浏览器平台作为建议，始终可手动切换）。命令模板均先创建随机临时目录，下载当前 origin 的 `/api-docs/install.mjs` 到该目录，下载成功后才运行 Node，传入选中的 target、当前语言和 `--base-url`；当前工作目录即安装项目。

POSIX 模板在子 shell 内用 `mktemp -d`，捕获 curl 和 Node 的退出码；下载用 `--fail --show-error --silent --max-time 30`，不加 `--location`，另用 `--write-out` 检查最终 HTTP 为 200，因为 --fail 本身不会拒绝所有 3xx；不 `curl | sh`。PowerShell 模板用 `Join-Path`、Guid 和 `New-Item -ItemType Directory` 创建临时目录，下载用 `Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 -MaximumRedirection 0 -ErrorAction Stop` 并确认 200，用 `& node <literal path> ...` 执行并检查 `$LASTEXITCODE`。两个模板都在 finally / trap 中只清理自己创建的安装器和空临时目录，不删除项目技能文件；参数 / 下载 / Node 错误均传播为非零退出状态，不能让清理成功覆盖失败。Origin 仍需通过 §4.6 的严格式校验，并分别使用对应 shell 的字符串转义函数；不得用 JSON.stringify 当作 shell quoting。

界面明确命令需在用户项目目录执行。安装不修改 `AGENTS.md`、`CLAUDE.md`、`.gitignore` 或 Agent 全局配置；没有 Node / 网络 / 文件权限时，仍能「复制给 Agent」「复制全文」「下载 SKILL.md」「下载完整文档」。安装后在卡片里展示「下一步：配置自己的 ARAGON_API_KEY，再让 Agent 按需调用」，不弹出要求输入 Key 的表单。复制指令的反馈只说「已复制」，浏览器不显示未经验证的「安装成功」。

## 8. 数据模型与模块接口

### 8.1 运行时文档形状

以下接口放在 `src/shared/api-docs/types.ts`；它们是实施契约，不要求把 HTTP 参数校验抽象成新的通用 schema 引擎：

```ts
export interface DocField {
  name: string;
  type: string;
  required: boolean;
  descriptionKey: MessageKey;
  defaultValue?: string;
  discoveryPath?: string;
}

export interface DocExample {
  id: string;
  titleKey: MessageKey;
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  pathParameters?: Readonly<Record<string, 'ARAGON_JOB_ID' | 'ARAGON_ASSET_ID'>>;
  headers?: Readonly<Partial<Record<DocHeader, string>>>;
  body?: Readonly<Record<string, unknown>>;
  responseKind: 'json' | 'sse' | 'binary' | 'empty';
  workflowKind: 'request' | 'video-poll';
  successStatuses: readonly number[];
  responseContentTypes?: readonly string[];
  responseExample?: Readonly<Record<string, unknown>>;
  responseText?: string;
  noteKeys: readonly MessageKey[];
}

export type DocHeader =
  | 'anthropic-version' | 'Accept' | 'Content-Type' | 'Range' | 'If-None-Match';

export interface DocOperation {
  id: string;
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  auth: 'key' | 'key-or-session';
  capabilityId?: CapabilityId;
  fields: readonly DocField[];
  successStatuses: readonly number[];
  examples: readonly DocExample[];
  responseType: string;
  sourcePath: string;
}

export interface DocSection {
  id: string;
  groupKey: MessageKey;
  titleKey: MessageKey;
  summaryKey: MessageKey;
  paragraphKeys: readonly MessageKey[];
  operations: readonly DocOperation[];
  relatedOperationIds?: readonly string[];
}

export interface DocArtifact {
  path: string;
  file: 'SKILL.md' | 'references/api-reference.md';
  bytes: number;
  sha256: string;
}

export interface DocManifest {
  schemaVersion: 1;
  docsVersion: string;
  locale: Locale;
  artifacts: { skill: DocArtifact; reference: DocArtifact };
}
```

所有可见文字存 `src/i18n/messages/{en,zh-CN}/docs.ts`，中文用 `Record<keyof typeof EnDocs,string>` 对齐；两语言 index 显式合并。参数描述、错误解释、Skill 正文段落同样使用这些键，不能在 `src/shared/api-docs` 另写一套中文文案。固定协议值、path、header、JSON 字段及 ASCII 示例内容可直接进入元数据。

`DocHeader` 是封闭集合，生成器对值的 CR/LF 做边界校验，且不允许注入 Authorization / Cookie。路径模板的参数名和 pathParameters 必须恰好对应；video-poll 仅可绑定已有 GET jobs 操作，并产生 §5.4 的独立轮询代码。示例的 successStatuses 必须是所属操作成功状态的非空子集，响应 MIME 也由示例明确给出；empty 不要求 MIME，SSE 用 responseText 表示真实事件夹具，不用伪造 JSON 响应。`operations` 是 15 个规范操作的唯一归属，每个 method + path 恰好出现一次；流式 / 工作流章节用 relatedOperationIds 引用既有操作及其 examples，不复制操作记录。例子允许同一操作有 JSON / SSE 等多个变体，覆盖计数仍以规范操作为准。`DocField` 的 required 表达服务端必填性，推荐署名等产品建议放 descriptionKey，不伪造 required=true。

每个导出 renderer 接收明确 `Locale`，直接使用 `src/i18n/translate.ts` 已有的 `createTranslator(locale)`，不新增翻译运行时。章节元数据保留键，渲染时取当前 translator。禁止只用字符串拼接生成不可被字典护栏识别的动态 key；六类能力、错误码和章节键用显式映射表。

### 8.2 需要实现的函数边界

| 函数 | 输入 | 输出 / 约束 |
| --- | --- | --- |
| `getApiDocSections` | 无输入 | 稳定排序、只读 `DocSection[]`，包含全部 15 操作 |
| `buildDocSearchIndex` | sections、translator | 每章节 id 与归一化搜索文本 |
| `searchDocSections` | index、query | 顺序稳定的章节 id，不执行正则、不发请求 |
| `renderDocSectionMarkdown` | section、locale | 一章节 Markdown，与全文中该章节一致 |
| `renderReferenceMarkdown` | locale | 所有章节 UTF-8 文本，固定 LF |
| `renderSkillMarkdown` | locale | 短入口 + 相对参考链接 + 标准 frontmatter |
| `buildDocManifest` | locale | 两份实际正文的 bytes / SHA-256；仅服务器模块使用 crypto |
| `parseDocQuery` | URL、允许 download 布尔 | 精确 locale 与 download，错误为固定 400 |
| `buildDocSnippet` | example、language、origin | 四类语言代码；origin 为 null 时读运行环境，为有效 origin 时生成实例化示例；按 responseKind / workflowKind 分支 |
| `buildAgentInstallPrompt` | locale、origin | §7.2 完整指令 |
| `buildSkillInstallCommand` | target、shell、locale、origin | 下载及运行命令，无 Key |
| `isPublicConsolePath` | pathname | 只认可登记的公开路由 |
| `shouldGuardConsoleNavigation` | href、currentOrigin、isGuest | 游客点击判断，与公开路径定义共用 |

函数参数最多五个，需要更多设置时用具名对象。元数据数组采用 `satisfies` 对齐；公共 API 优先 `interface`。新业务代码文件控制在 1000 行以下，单函数最多 60 行，章节、样例、Markdown、命令渲染分文件，避免建立一个千行 `DocsPanel.tsx`。

### 8.3 页面内存状态

仅维护 `activeSectionId`、`searchQuery`、`snippetLanguage`、`agentTarget`、`installShell`、`isTocOpen`、`origin` 和复制失败降级文本。搜索结果、文档内容、章节复制、hasResolvedOrigin 与安装模板都是派生值，不写额外同步状态。全局导航状态从 §4.5 的 context 读取；待聚焦章节和 animation frame id 放 ref，不能与 hash 再建一份长期同步状态。没有文档数据库、阅读进度、用户追踪、localStorage Key 缓存或权限快照。

## 9. 文件 / 模块变更计划

本节列出下游实施需要创建或修改的全部文件。`新增` 是未来实施项，本设计节点只创建本目录文档；现有实现路径均已在工作树中核对，新增路径为本方案明确命名。

| 动作 | 文件 | 单一职责 / 修改意图 |
| --- | --- | --- |
| 新增 | `src/shared/api-docs/types.ts` | §8 公共接口、示例语言及安装目标类型 |
| 新增 | `src/shared/api-docs/catalog.ts` | 文档版本、章节固定顺序及三个操作模块的组合 |
| 新增 | `src/shared/api-docs/llm-operations.ts` | 模型列表、OpenAI、Anthropic 三个操作和 SSE 示例 |
| 新增 | `src/shared/api-docs/media-operations.ts` | capabilities 与六类能力的七个操作、字段和固定夹具 |
| 新增 | `src/shared/api-docs/resource-operations.ts` | 任务读取 / 取消、资产读取 / 删除、ingest 五个操作 |
| 新增 | `src/shared/api-docs/error-guide.ts` | 28 个业务错误和六个任务错误的显式词条与处理映射 |
| 新增 | `src/shared/api-docs/snippets.ts` | 四语言示例入口、LLM / GET / DELETE / binary / SSE 分支 |
| 新增 | `src/shared/api-docs/powershell-snippets.ts` | PowerShell 请求、二进制保存和安全 JSON 序列化 |
| 新增 | `src/shared/api-docs/streaming-snippets.ts` | SSE 解析及原始事件展示；Node / Python / PowerShell 流式分支 |
| 新增 | `src/shared/api-docs/workflow-snippets.ts` | 四语言视频只读轮询、剩余预算、终态与失败上限 |
| 新增 | `src/shared/api-docs/markdown.ts` | 单章节及全文 Markdown，字段 / 示例 / 警示统一渲染 |
| 新增 | `src/shared/api-docs/skill.ts` | 短 Skill 入口、标准 YAML、按需阅读与调用流程 |
| 新增 | `src/lib/api-docs/artifacts.ts` | 服务器侧 SHA-256、字节数及清单构建；禁止客户端导入 |
| 新增 | `src/lib/api-docs/http.ts` | 文档 API query 白名单、响应 MIME 与统一错误 |
| 新增 | `src/shared/api-docs/search.ts` | 本地搜索索引和纯匹配逻辑 |
| 新增 | `src/shared/api-docs/install-command.ts` | Agent 接入指令、两种 shell 安装命令与固定目标映射 |
| 新增 | `src/app/console/docs/page.tsx` | 文档页面、初始 locale、`docs.metaTitle` metadata |
| 新增 | `src/components/console/docs/DocsWorkbench.tsx` | 页面动作、状态、双栏布局及移动目录入口 |
| 新增 | `src/components/console/docs/DocsToc.tsx` | 目录、搜索、结果数量、激活和空结果 |
| 新增 | `src/components/console/docs/DocSectionView.tsx` | 章节标题、说明、参数和工作流，不执行 Markdown |
| 新增 | `src/components/console/docs/DocOperationView.tsx` | 方法 / 路径 / 认证 / 参数 / 响应表的可访问展示 |
| 新增 | `src/components/console/docs/DocCodeExample.tsx` | 四语言页签、原文复制和失败手动复制降级 |
| 新增 | `src/components/console/docs/AgentSkillCard.tsx` | Agent 目标、shell、安装预览、提示词和下载链接 |
| 新增 | `src/components/console/docs/use-doc-location.ts` | hash、滚动定位、IntersectionObserver 清理与移动聚焦 |
| 新增 | `src/components/console/docs/use-doc-origin.ts` | 稳定首帧占位和挂载后浏览器 origin |
| 新增 | `src/app/api/docs/reference/route.ts` | 公开 Markdown GET，固定参数和下载头 |
| 新增 | `src/app/api/docs/skill/route.ts` | 公开 Skill GET，固定参数和下载头 |
| 新增 | `src/app/api/docs/manifest/route.ts` | 公开安装清单 GET，纯文档摘要 |
| 新增 | `public/api-docs/install.mjs` | 无 npm 依赖的项目级 Skill 安装器，可作为 CLI 或测试导入 |
| 新增 | `src/i18n/messages/en/docs.ts` | 全部英文界面、字段说明、工作流与 Skill 文案 |
| 新增 | `src/i18n/messages/zh-CN/docs.ts` | 类型对齐的完整中文文案 |
| 修改 | `src/i18n/messages/en/index.ts` | 合并 docs 命名空间 |
| 修改 | `src/i18n/messages/zh-CN/index.ts` | 合并对应 docs 命名空间 |
| 修改 | `src/i18n/messages/en/nav.ts` | 新增 `nav.docs.label` 与 `nav.docs.hint` |
| 修改 | `src/i18n/messages/zh-CN/nav.ts` | 对应「调用文档」与「API 参考与 Agent 接入」 |
| 修改 | `src/components/console/nav.ts` | 公开及底部标记、精确路径和点击判定 |
| 修改 | `src/components/console/Sidebar.tsx` | 共用导航行，主列表与底部文档 / 设置分组 |
| 修改 | `src/components/console/AuthGuard.tsx` | 公开正文提前呈现、游客文档点击放行、两个侧栏容器 h-full |
| 新增 | `src/components/console/console-navigation-context.ts` | 共享已有全局抽屉状态与 closeNav，供文档目录互斥使用 |
| 新增 | `tests/unit/api-docs/catalog.test.ts` | 实际路由方法覆盖、六项能力、错误集合及源路径存在性 |
| 新增 | `tests/unit/api-docs/artifacts.test.ts` | Markdown / Skill 同源、UTF-8、清单摘要和 query / 响应约定 |
| 新增 | `tests/unit/api-docs/installer.test.ts` | 真实临时项目文件 IO、路径边界、冲突、失败清理、dry-run |
| 新增 | `tests/ui/api-docs/public-access.test.tsx` | loading / guest / member / admin 可读及原页面仍受限 |
| 新增 | `tests/ui/api-docs/content.test.tsx` | 双语实际渲染、15 操作、语义结构、搜索与正文完整性 |
| 新增 | `tests/ui/api-docs/snippets.test.ts` | 四语言请求、正确响应解析、shell 转义及真实 origin |
| 新增 | `tests/ui/api-docs/install-command.test.ts` | Agent 指令、两个 shell、四目标、没有凭证和正确下载顺序 |
| 新增 | `tests/integration/api-docs.integration.test.ts` | 真实 HTTP 文档下载、安装器及已有桩上游验证示例契约 |
| 修改 | `tests/ui/tier-nav.test.ts` | 新增公开项集合、三标记互斥及 13 项顺序，保留受限路径断言 |
| 修改 | `tests/ui/airports-nav.test.ts` | 总数更新，游客仅有 docs，机场仍对游客及成员隐藏 |
| 修改 | `tests/ui/media/member-access.test.tsx` | 更新总数及公开集合，Studio 权限保持 |
| 修改 | `tests/ui/users-panel.test.tsx` | 游客导航期望只包含文档，用户管理仍隐藏 |
| 修改 | `tests/ui/member-shell.test.tsx` | 公开页例外，未知及全部受限页原遮罩继续成立 |
| 修改 | `tests/ui/i18n-shell.test.tsx` | 游客出现双语文档标签的断言 |
| 修改 | `tests/ui/pages.test.ts` | 源图纳入 shared；保留组件 / 页面禁止 lib 导入、单 fetch 调用点及无环护栏 |
| 修改 | `tests/users-admin-ui/readme-contract.test.ts` | 明确公开页分类和新增文档端点的文档 / 索引追踪 |
| 修改 | `README.md` | 新增调用文档入口、游客语义、导出和安装使用，更新权限描述 |
| 修改 | `.claude-index/index.md` | 同步导航 / public 分类、三个 route、shared 文档模块与特性图，重算路由数及 README 行数 |
| 修改 | `.claude-index/config.md` | 同步实际修改过的已登记文件行数及本期导航 / 路由数量；不放宽阈值或清理无关债务 |
| 本节点新增 | `docs/plans/api-invocation-docs/spec.md` | 本次方案及可执行工作包 |
| 本节点新增 | `docs/plans/api-invocation-docs/blackboard-fallback.json` | 调度器不可用时保存本轮明确定位，不冒充远端写入 |
| 本节点新增 | `docs/plans/api-invocation-docs/verification.md` | 设计交付的实际核对结果和上报限制 |

不修改 `src/lib/db.ts`、现有业务 route、能力权限矩阵、API Key 存储、媒体网关或限额逻辑。新公共接口放在 `/api/docs/**`，不能为实现游客阅读给 `/api/v1/capabilities` 去掉鉴权。无需修改依赖锁文件、全局 CSS、Tailwind 配置或新增 server-only 包；页面样式直接使用现有类和必要的组件内 style 属性。

现有 `src/components/console/media/snippets/snippet-builders.ts` 和其测试不修改，继续运行以验证 Studio 原有输出。上表的三份“本节点新增”文档来自前序设计节点；本评审节点只修订 spec.md，不重写 blackboard-fallback.json / verification.md。任务板仅在任务工具连续失败时按明确授权更新本节点 Subtask #1。

## 10. 逐步实施工作包

顺序固定为内容契约 → 导出 → 安装器 → 公开导航 → 文档界面 → 整体验收。每一步只推进本功能，不顺带重构已有媒体业务。

### WP-1：内容和真实接口契约

1. 创建 `catalog.test.ts`：枚举 `src/app/api/v1/**/route.ts` 的导出方法（GET / POST / DELETE），将 `[id]` 归一成 `{id}`，与文档操作集合逐项比较；当前应为 15 操作，每项规范操作恰好一次，且六项 capability 集合精确一致。核对全部状态 / 错误集合、shared 传递依赖和唯一 relatedOperationIds 引用。
2. 先运行 `npx vitest run tests/unit/api-docs/catalog.test.ts`，确认因文档模块尚不存在而失败，不能以跳过测试代替失败记录。
3. 按 §8 在 `src/shared/api-docs` 创建 types、三个操作模块、catalog 和双语 docs 词条；每个操作填写真实 sourcePath、认证、字段、成功状态、headers、路径参数及至少一个请求 / 响应夹具。同时修改 pages.test 的图扫描范围，组件 / 页面禁止 lib 导入和无环断言保持。
4. 补 error-guide，全部业务码与任务码以显式键引用完整解释，并记录管理侧专用错误也不代表客户侧每条路径都会触发。
5. 重跑该测试并执行 `npm run typecheck`；通过后进入下一包。此时未接入导航，游客行为不变。

### WP-2：Markdown、Skill 和公开下载

1. 在 `artifacts.test.ts` 验证两语言的 15 操作都出现在完整 Markdown、Skill 含正确相对参考链接、无内部配置或凭据；先观察缺失实现失败。
2. 实现 markdown、skill、artifacts、http 和三个 GET 路由，按照 §6 固定 MIME、query 白名单与 no-store；Node crypto 仅进入服务器路径。
3. 覆盖长度 / 摘要 / 固定 LF、default locale、固定 Markdown 锚点和引用、400 非法参数、匿名访问及 Cookie / Authorization 不改变内容。用最终 UTF-8 字节验证 Skill ≤32KiB、每语言 reference ≤256KiB；超限须缩短重复解释，不能随意提高安装器上限。公开路由导入时不得启动数据库。
4. 运行 `npx vitest run tests/unit/api-docs/artifacts.test.ts`，确认两语言都通过；记录打印的 docsVersion 与摘要供安装测试使用。

### WP-3：项目级安装器

1. 在 `installer.test.ts` 建立临时项目与本地文档 HTTP 服务，分别验证四个目标、同包重复安装、不同包冲突、摘要错误、路径逃逸及半途下载失败。
2. 实现 §7.3 的参数 / 目标 / 下载 / 校验 / 写入模块函数。文件底部用 `import.meta.url` 和 `pathToFileURL(process.argv[1])` 判断是否 CLI 主入口；测试 import 不自动安装。
3. dry-run 后项目树零变化；成功时只有目标三份文件及必要父目录；原有同名文件的 bytes 和 mtime 不改变。以真实文件系统断言，不 mock path 与 fs。
4. 实现 `install-command.ts`；测试 shell 注入字符、随机临时目录、下载失败不执行 Node、失败退出码和清理范围。命令里永远没有真实 Key。
5. 运行安装器 unit 与对应 UI 纯函数测试，成功后才在网页启用安装卡。

### WP-4：公开权限和侧栏底部

1. 更新既有分类测试：`PUBLIC_HREFS=['/console/docs']`，原六个 member 页面和六个 admin 页面保留；三标记恰选一个、总数为 13。
2. 补公共路径、游客点击判断测试；`/console/docs/` 归一有效，假前缀及子路径无效。增加 AuthGuard 在 loading / guest 下确实呈现 children 的渲染测试。
3. 按 §4.2 修改 nav 和 AuthGuard，再按 §4.3 分组 Sidebar，两个包装容器铺满高度；接入 §4.5 的只读导航 context，状态仍由 AuthGuard 单点维护。不得将 `resolveShellAccess` 的其他路径改成默认 open。
4. 同步所有受影响的既有游客断言，仅把 docs 加到可见集合，不删「机场 / 创作室 / 用户仍被拒绝」等测试。
5. 运行 `npx vitest run --config tests/ui/vitest.config.ts tests/ui/api-docs/public-access.test.tsx tests/ui/tier-nav.test.ts tests/ui/airports-nav.test.ts tests/ui/media/member-access.test.tsx tests/ui/member-shell.test.tsx tests/ui/users-panel.test.tsx tests/ui/i18n-shell.test.tsx`。

### WP-5：文档阅读与复制

1. 实现 search、三个视图组件和四语言代码生成，先用固定目录 / 请求夹具验证语义渲染及 payload。按 §4.6.1 分离普通请求、SSE 和只读轮询，保持既有 buildSnippet 与 Studio 调用完全不动；不通过放宽路径校验来支持 LLM。
2. 实现 DocsWorkbench、Toc、hash hook、origin hook、Agent 卡和 page；首次渲染有可读正文，不等待用户会话或客户端 origin。
3. 使用 `<p>`、`<table>`、`<pre><code>`、`<a>` 展示自有结构化内容，不用 `dangerouslySetInnerHTML`、eval、MDX 或远程 Markdown 执行。复制只返回 renderer 的原始文本。
4. 接入主题、语言、Toast、Drawer 和复制失败 textarea；语言切换保持稳定 id。参数表提供 caption，文档局部页签完成 §4.6.1 的 tab/panel 关联与键盘模式，不修改全局 Tabs。验证未就绪安装类按钮禁用、目录 / 全局导航互斥，以及 Drawer 关闭后再聚焦章节的顺序。
5. 运行 `npx vitest run --config tests/ui/vitest.config.ts tests/ui/api-docs tests/ui/media/snippet-builders.test.ts tests/ui/i18n-coverage.test.ts tests/ui/i18n-dictionary.test.ts tests/ui/pages.test.ts`，修复未翻译文案、死键和新示例超时语义，不放宽扫描器。

### WP-6：集成、文档与交付

1. 建立 `api-docs.integration.test.ts`：由本地 HTTP 服务下载真实输出并调用真实 CLI，另用现有媒体桩验证图片、视频提交 / 查询、TTS、三个搜索和资产下载的请求 / 响应契约。
2. HTTP 验证按游客、成员、管理员分别访问，旧 admin / me / v1 认证维持；给三个公开文档 API 的数据库依赖及上游请求设计数探针，下载及安装期间都必须零调用。整页仍允许既有 AuthProvider 的一次会话探测及其正常会话维护，单独计数；文档不得增加自己的鉴权探测或业务读写。
3. 更新 README 与索引的明确条目；readme-contract 的权限分类增加独立 public 分支，旧 requiresAuth / adminOnly 继续比较。按实际修改结果重算 index 中 README 行数、路由数，以及 config 中已登记的测试文件行数（尤其修改后的 pages.test.ts），不得删掉这些动态护栏或只改期望数字掩盖分类错误。执行下面的三套测试、typecheck、build；不得只运行根 `npm test` 就宣布全部测试通过。
4. 启动本地应用，完成 §11.3 的交互与视口验收，将截图和命令结果保存在本方案目录的 `verify/`；截图不得出现真实凭证。
5. 下游代码评审节点再根据其任务要求提交；本方案节点不执行任何 git commit。

## 11. 测试与验收标准

### 11.1 自动化验收矩阵

| 编号 | 必须可观察的结果 | 覆盖位置 |
| --- | --- | --- |
| AC-01 | guest / loading / member / admin 均可读 `/console/docs`；旧受限路径和未知路径规则保持 | public-access、member-shell、tier-nav |
| AC-02 | 游客点击 / 键盘打开文档不弹登录；其他需登录导航仍弹登录 | public-access + 浏览器交互 |
| AC-03 | 全部导航中权限标记恰好一个；文档 / 设置在真正的底部辅助区 | tier-nav + Sidebar 结构 + 截图 |
| AC-04 | 真实 v1 路由方法集合与文档规范操作集合完全一致且无重复；六项能力、28 错误与六任务错误双向一致；shared 无服务端依赖 | catalog + pages 源图 |
| AC-05 | 章节 / 全文复制与同语言可移植下载对应内容一致；单示例复制等于当前实例化代码；稳定锚点与引用可解析 | artifacts、content |
| AC-06 | 三种公开 API 匿名成功，不读数据库、不调用上游、不泄露 Key / provider / quota 配置 | artifacts + integration |
| AC-07 | 中文 / 英文键齐全、无裸 key、无组件中文 / 裸英文文案，切换后保留章节 | content + 原 i18n 护栏 |
| AC-08 | 本地搜索匹配标题 / 路径 / 字段，空结果可恢复，恶意正则输入作为普通文本 | content + search 纯函数 |
| AC-09 | 四语言 method、URL、协议头及 UTF-8 body 一致；id 正确编码；所有带 Key 请求拒绝重定向；origin/body 无代码注入 | snippets + integration |
| AC-10 | JSON、204、SSE、二进制分别处理；局部失败、未知提交不误判；计费失败不保证退款；ingest 不虚构 title 且有独立额度 | snippets + media stub + DTO 契约 |
| AC-11 | 视频只提交一次并保存 id，轮询单次请求 / 等待受剩余预算限制，连续错误达限即停；未知结果不重发；本地取消可能继续收费 | snippets + integration |
| AC-12 | 复制成功有反馈、失败可手动复制且不执行请求；origin 未就绪时两类安装复制均禁用，不产生示例域名安装指令 | 浏览器交互 + UI handler 测试 |
| AC-13 | manifest byte length 和 SHA-256 对两语言正文准确；坏参数 400；三个 API 无身份差异 | artifacts + integration |
| AC-14 | 四目标安装正确；dry-run 无写入；一致重装不改动；冲突不覆盖；不写入全局目录 | installer 真 IO |
| AC-15 | 恶意清单路径、外站重定向、超长 / 截断下载、坏 UTF-8 / 摘要 / 版本、已有文件 symlink / junction 和检测到的父路径替换被拒绝 | installer 真 IO + 本地 HTTP |
| AC-16 | 安装仅下载公开文档，不携带 Key、不改 Agent 权限、不发收费请求 | installer + integration |
| AC-17 | 手机目录与全局导航互斥，Escape 回焦触发器、选章节关闭后聚焦 h2；tab/panel 关联、键盘与当前目录 aria 正确 | 渲染测试 + 浏览器交互 |
| AC-18 | 四种视口和两主题没有整页横向滚动；长表格 / 代码仅自身滚动，底部入口可见 | 浏览器截图与尺寸记录 |
| AC-19 | 三套测试、typecheck 与 production build 全部通过；旧 Studio 示例不改动；无 lib 导入边界、shared 源图及索引动态计数护栏通过 | §11.2 命令输出 |

需追加的边界夹具：空模型目录、所有能力不可用、配额 0 / remaining null、视频内置模型未配置、单张 / 局部图片失败及不可退款失败、已取消 / expired / submission_unknown 任务、轮询预算耗尽 / 非法 deadline / 5 次 GET 失败、过期资产 404、管理员 / 本人另一 Key / 他人 / 系统级 Key 归属差异、DELETE 204、带 Key 的同源 / 跨源 302、语音 JSON 错误及截断流、SSE 缺失终止标记、游标失效、带中文与 emoji 的字符数、带单引号 / 双引号 / 反引号 / `$(...)` / 换行 / `JSON` 独立行的文本。shell heredoc 分隔符不能与 body 的任一完整行相同；PowerShell here-string 终止行也必须避免碰撞。

代码示例至少以 Node 和 PowerShell 在本地捕获 HTTP 请求的 stub 上执行，比较捕获到的实际 payload；Python 用标准库 `ast.parse` 验证语法并核对 JSON payload，不要求为了运行文档测试安装额外 requests。POSIX curl 模板的词法与请求体边界用纯测试校验；如环境有 POSIX shell，再实际发到同一 stub。测试不声称仅看字符串就证明脚本执行成功，验证记录要区分已执行与只做语法 / 契约检查。

Node / PowerShell 执行夹具至少覆盖两种 LLM 的协议头、中文 JSON、视频已终态与短预算轮询、TTS / 资产二进制、分片 SSE 和拒绝 302；SSE 既校验发送的请求，也校验消费结果和截断行为，不能只比较 payload。PowerShell 5.1 与可用的较新版本分别记录，不能用一次 PowerShell 7 执行冒称已验证 5.1。symlink / junction 用本机可创建的真实链接测试，平台不支持的用例明确标注原因，不将跳过表述为通过。

### 11.2 实施节点必须执行的检查命令

在仓库根 PowerShell 中逐条执行并检查上一条退出码；命令不使用 `&&` 或 bash 续行：

```powershell
npm run typecheck
npx vitest run
npx vitest run --config tests/ui/vitest.config.ts
npx vitest run --config tests/integration/vitest.config.ts
npm run build
git diff --check
git status --short
```

集成套件与 build 顺序执行，因为项目共享 `.next/` 与启停脚本运行记录；不能并行启动两个 Next 构建。数据库测试沿用 `DATABASE_PATH=:memory:` 或现有 harness 隔离文件，真实 HTTP 测试使用单独端口及 `StateDir`，不连接开发者持久数据库，不改正在运行的服务配置。长任务按调度器要求先登记 wait_async，再持续输出 progress；不得预填测试通过。

仅在新的失败或代码变更需要时重复相关测试；文档目录中的本节点静态检查不代替这些实施检查。无真实媒体凭据时可用本地桩完成本功能验收，明确真实上游兼容性沿用项目已有未验证边界。

### 11.3 浏览器交互验收

依次使用 1440×900、1280×800、768×1024、390×844，另查 320px 最窄宽度；暗 / 亮主题至少各一套。使用项目启动脚本实际打印的端口，不能假定 3000。创建隔离测试账号与桩上游，记录每项结果：

1. 新无痕窗口直达 `/console/docs#ai-video`：无需登录，出现视频章节；会话接口延迟或失败时正文仍可读。点击其他受限入口仍出现原登录行为。
2. 管理员长导航及成员短导航中，文档和设置都位于侧栏底部；切换文档后不改变上方列表的权限。移动抽屉内点击文档能关闭抽屉并导航。
3. 搜索 `/audio/speech`、`count`、中文「视频」、无结果字符串；不销毁正文，清空后可恢复原目录，hash 历史前进 / 后退有效。
4. 切换中英与主题；标题、字段说明、动作和反馈全部切换，代码协议字段不翻译，当前章节和页签仍保留。
5. 复制各语言代码、章节、全文和 Agent 指令；对比下载文本。主动拒绝剪贴板权限，验证失败后的手动复制 textarea。复制后没有 API 生成请求。
6. 手机打开文档目录：Tab 不逃出抽屉，Escape 关闭并回焦；选择章节后正文标题可聚焦，代码横向滚动不挤宽页面。
7. 安装命令使用浏览器实际域名 / 端口，无内部提供商地址；分别跑 dry-run 和成功安装，检查项目内文件、版本及不覆盖行为；普通聊天 Agent 可直接消费下载 Markdown。
8. 查看 Network：文档只伴随既有一次 auth 探测，不请求 admin、me 或能力数据；下载 / 安装最多请求本方案公开文档资源。真实示例只在主动测试时发送到隔离 stub。

自动渲染测试不能证明真实 sticky、焦点、剪贴板或视口行为；浏览器证据是独立门槛。截图建议名 `verify/docs-guest-dark-desktop.png`、`docs-member-light-desktop.png`、`docs-mobile-toc.png`，并在 `verify/results.md` 记录键盘、剪贴板降级和实际脚本执行情况。

## 12. 风险与缓解

| 风险 | 具体后果 | 缓解 / 验收 |
| --- | --- | --- |
| 只增加导航但没修正文 / 点击 | 游客看到入口却被登录挡住 | 三处共用公开路径规则，loading / guest 都验证实际 children |
| 公开路径过宽 | 未登记页面也绕过遮罩 | exact 登记、三标记互斥，前缀 / 子路径 / 未知路径负例 |
| 误开放配置接口 | 向游客暴露上游、配额或其他用户信息 | 公开内容纯静态，现有 v1 鉴权完全保留，依赖图测试禁服务端配置模块 |
| 静态文档过度承诺可用性 | 所列模型、音色或尺寸当前不能调用 | 显式要求鉴权发现；不发布实例快照；成功仍以实际请求判定 |
| 三份说明漂移 | 网页能看但 Agent 接口写错 | 同源元数据与渲染；真实操作集合双向覆盖；响应夹具契约 |
| HTTP 成功被误当业务完成 | 局部图片失败或已失败视频被忽略 | 200 / 202 特例直接进示例和测试；下载只认资产字段 |
| SDK 默认自动重试 | 不明提交再次收费 | 示例关闭重试；付费提交保留 id，未知结果不重发 |
| 二进制 / SSE 被当 JSON | 音频损坏、输出截断或异常 | responseKind 明确分支，Content-Type 检查和分帧消费 |
| URL 拼接和 shell 注入 | 复制命令执行非预期代码 | 固定 origin 校验、封闭路径、各 shell 专用 quoting、恶意夹具 |
| 下载切换版本或被截断 | 安装内容不完整 | 清单摘要和大小校验，下载完再写，不跳过错误 |
| 安装覆盖或路径逃逸 | 用户现有技能丢失 / 写到项目外 | 固定目标表、真实路径 / symlink 校验、独占目录、冲突拒绝 |
| 远程 Agent 不读本机目录 | 用户以为安装成功但无法发现 | 明确本地发现范围，提供显式读取和通用 Markdown 降级 |
| 多语言护栏被绕过 | 新页面夹杂未翻译文本或死词条 | 完整字典、显式键、保持原扫描器和无新豁免 |
| 目录或代码挤宽页面 | 手机不可用，底部入口不可达 | min-w-0、代码自滚动、独立可滚动主导航、多视口验收 |
| 现有 snippet 输出回归 | 创作室接入示例改变 | 既有 builder 不修改，文档复用请求契约与独立渲染，完整旧测试继续通过 |
| 首屏文档体积过大 | 首次阅读慢、搜索卡顿 | 两语言正文各不超过 256KiB、Skill 不超过 32KiB；本地索引一次构建，不引入高亮包 |
| 调度器运行变量缺失 | 共享黑板及完成上报无法到达服务端 | 本轮显式备用定位、任务板本节点兜底、清楚标注远端状态未确认 |

## 实施过程发现的方案缺陷

1. v2 已将浏览器内容移入 `src/shared/api-docs`，但漏列
   `tests/ui/i18n-coverage.test.ts` 的死词条扫描范围更新。首次运行该护栏时，
   所有 shared 中实际使用的文案被误报未引用。实施将 shared 纳入扫描，
   保留原死词条规则和全部既有豁免清单，不新增豁免。
2. 实施范围要求同一工作目录交付且禁止提交，故沿用当前工作树，
   不执行执行计划技能中的另建工作树和提交步骤。
3. PowerShell 5.1 的 `Invoke-RestMethod` 没有新版本才提供的成功响应头 / 状态变量，
   无法同时满足严格 HTTP 状态和 MIME 校验。普通 JSON 示例改用
   `Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 600`，
   校验响应后再 `ConvertFrom-Json`；中文请求体继续按 UTF-8 bytes 发送。
4. 全套测试发现文件清单漏列四份独立路由清单护栏：
   `tests/unit/toolchain.test.ts`、`tests/unit/airport-api/inventory.test.ts`、
   `tests/unit/media/api/admin-route-inventory.test.ts` 和
   `tests/users-admin-ui/airports-readme-contract.test.ts`。
   三个新增公开文档处理器使全仓路由由 100 增至 103，实施同步精确清单和总数，
   媒体新增 33 项与机场新增 14 项的独立集合及方法断言保持不变。
5. 真实移动浏览器复现：既有 Drawer 在 document capture 阶段处理 Escape，
   input 的 React onKeyDown 来不及阻止关闭。文档目录在打开且有搜索词时，
   于 window capture 优先清空搜索，保持焦点；第二次 Escape 按原 Drawer 行为关闭。
6. 全套 UI 测试暴露既有 headless 测试宿主在 React 被调度的被动提交执行前删除
   window，四份媒体测试的断言通过但产生 6 项未捕获异常；单独串行复跑同样复现。
   为使发布门槛真实可用，修正 `tests/ui/media/support/hook-host.ts` 的释放边界，
   并在 asset-deletion、library-refresh、result-save-queue、result-save-keys
   四份测试等待异步清理；不修改对应媒体业务逻辑或屏蔽错误。
7. 本机慢速分片实测证明 requests 的空闲 timeout 和 PowerShell 5.1
   Invoke-WebRequest.TimeoutSec 无法单独约束整个读取的总预算。为落实原方案硬截止，
   Python SSE / 每次只读轮询 GET 使用同一 `.py` 文件的子进程与绝对 timeout，
   PowerShell 轮询使用禁止重定向的 HttpClient、ResponseContentRead 和
   CancellationTokenSource.CancelAfter，覆盖响应头与完整 body；不增加收费提交。
   Python 示例明确要求保存为 `.py` 再执行，依赖仍仅为 requests 与语言内置模块。
8. §4.6 的首帧示例域名与 §8.2 的 origin=null 从运行环境读取存在表达冲突。
   实施采用后者：SSR 与首个客户端帧均提供明确的 ARAGON_BASE_URL 环境变量示例，
   挂载后仅代码示例换成浏览器真实 origin；安装类复制按钮在此之前始终禁用。
   这样保持可移植复制契约，也不会把演示域名误写进用户连接配置。

## 13. 发布、回滚与设计交付范围

本功能没有 DB migration，也不改变已有数据格式。按普通应用发布交付新页面、三个文档 route 和静态安装器即可；反向代理必须允许这些公开路径通过。文档版本随相应契约变化更新；已安装版本不会暗中自动升级，Agent 执行时仍以实时鉴权发现为准。

回滚应用版本时移除公开导航及新增页面 / 文档 route，不需要回滚数据库，不影响既有媒体资产和任务。用户已经安装到自己项目中的 Skill 不由网关删除；其公开文档离线副本继续存在，旧契约不再支持时以 API 实际错误处理。已撤销的 Key 不会因保留 Skill 而重新生效。

设计节点已交付 v1。本评审节点的完成条件是：spec.md 标记 v2，顶部含全部分级评审记录，所有 P0/P1 设计问题已修入正文，文末给出评审结论，完成静态核对及任务上报流程。本节点仅修订 spec.md；不生成业务文件、不安装 Skill、不运行付费调用、不提交 git，也不声称网页功能已经实现。前序 verification.md 保留为 v1 设计检查记录，不冒充本轮或实施测试结果；WP-1 至 WP-6 和 §11.2 的实施测试由下游执行。

本轮读取 plan/current 和三次写入均因 `TASK_SERVER_URL is not set` 失败；使用前序任务输出与本地黑板备用记录共同确认的明确定位：`{"path":"docs/plans/api-invocation-docs","slug":"api-invocation-docs","doc":"spec.md","deliverable":"docs/plans/api-invocation-docs/spec.md"}`。不扫描历史 plans 猜路径。远端黑板未写入，前序 blackboard-fallback.json 不由本节点改写。全部工作完成后按任务要求重试 complete，并调用 status；若仍不可用，仅在任务板 **Subtask #1** 更新本地完成状态、输出和上报限制，不修改其他节点，也不宣称服务端已记录。

## 评审结论

**有条件通过**。

v2 已修复 11 项 P1 和 5 项 P2，未发现 P0，无未解决的 P0/P1 设计问题。方案可用当前技术栈实施，公开说明与现有调用鉴权分离，功能范围保持在文档阅读、示例复制及项目级 Skill 安装。允许后续实施节点按 v2 的文件清单和工作包推进。

以下是实施完成 / 发布的验收条件，不是未修复的设计缺陷：

1. 执行 §11.2 三套测试、typecheck、production build，保留原权限、模块边界、i18n 与索引动态校验；如发现偏差先修复并记录，不删护栏。
2. 在隔离 stub 上执行 Node / PowerShell 示例及真实安装器，覆盖中文编码、两种流式协议、轮询预算、二进制错误、重定向和不覆盖安装；其他语言按 §11.1 如实记录执行或静态验证范围。
3. 完成 §11.3 的游客 / 成员 / 管理员、双语双主题、移动抽屉、焦点、复制降级和多视口验收，留存实际证据；纯渲染测试不能替代浏览器检查。
4. 发布前确认代理可访问新增公开路径及所有实际导出体积限制；不凭无上游凭证的桩测试宣称真实上游兼容性已重新验证。

评审节点的验证范围仅为设计静态核对和当前源码对照；没有运行实施测试或构建，亦未修改业务源码。
