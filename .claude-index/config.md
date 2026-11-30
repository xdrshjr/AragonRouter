# Index Configuration

## Excluded Directories
- node_modules
- .git
- .next
- dist
- build
- data
- .dev-logs
- coverage
- __pycache__
- .venv
- vendor
- %MUT%

> `data/` 与 `.dev-logs/` 是本项目的运行期产物（SQLite 库、dev server 日志），不参与索引。
> `%MUT%/` 是变异测试沙箱（被 `.gitignore` 忽略的整仓副本），扫描时必须排除，否则会把同一份代码重复登记一遍。
> `design/ai/` 中的候选母版图片属于美术资产，只在索引里概要提及，不逐个登记。

## Priority Directories
- src/lib/
- src/lib/media/
- src/app/api/
- src/components/console/
- src/components/auth/
- src/components/ui/
- src/i18n/
- src/app/

## Tech Stack
- Frontend: Next.js 15.5 App Router + React 19 + Tailwind CSS 3.4（无 UI 框架，自建 design system）
- Backend: Next.js Route Handlers（Node.js runtime，单进程）+ node:sqlite（SQLite，无外部数据库）
- Language: TypeScript（strict）+ PowerShell 5.1+（`scripts/` 3 个入口脚本 + `scripts/lib/` 3 个库文件）+ Python 3（`design/` 图标流水线 8 个脚本）
- Test: Vitest 2（三套独立配置：根 `vitest.config.ts` / `tests/ui/vitest.config.ts` / `tests/integration/vitest.config.ts`）
- 图工作流（C-GRAPH）：`src/lib/agent/graph/` 32 个模块 / 8 张表 / 26 个路由，窄 barrel 只导出纯函数与类型（README §21）
- 请求取证（C-TRACE）：`src/lib/trace/` 10 个模块 / 3 张表（无外键）/ 6 个路由，采集全程 fail-open（README §22）
- Runtime Requirement: Node.js >= 22.5（`node:sqlite` 内置模块）
- 领域模型: 三角色（guest / member / admin）+ 数据库行会话（`user_sessions`）+ 三档模型授权（basic / standard / premium，`model_tier_grants`）+ AI 媒体能力面（6 个能力 → 上游实例 → 凭证，三档能力矩阵 `capability_tier_grants`，日配额 `capability_quotas`，异步任务 `media_jobs`，资产库 `media_assets`）

## Index Settings
- Generated: 2026-11-29（第四轮重新生成：69 张表 / 238 个路由处理器；新增图工作流 C-GRAPH 与请求取证 C-TRACE 两套子系统入库）
- Project Root: F:\TMP-PROJECTS\aragon-router
- Index Version: 1.0
- Environments Configured: No
- Project Size: 大型（2585 个文本文件，含 ts / tsx / mjs / ps1 / py / json / md / sh，排除运行期目录；源码 src/lib 427 · src/app 270 · src/components 548 · src/i18n 52，测试 645；详细索引覆盖 src/lib · src/app · src/components · src/i18n · src/shared，测试按目录概要登记）

## Clean Code Settings
- Enabled: Yes
- Preset: strict
- MAX_FILE_LINES: 1000
- MAX_METHOD_LINES: 60
- MAX_FUNCTION_PARAMS: 5
- MAX_CYCLOMATIC: 10
- MAX_LINE_LENGTH: 100
- MAX_NESTING_DEPTH: 4
- Languages Applied: TypeScript（1508 个 .ts + 461 个 .tsx，占源码 > 90%，远超 10% 门槛）。PowerShell 8 个 / Python 9 个 `design/` 脚本，均 < 10%，不参与 override；语言表 TypeScript 行与 strict preset 取最小值后数值不变（1000 / 60 / 5 / 100）。
- Last Rendered: 2026-11-29（模板 `cleancode-template.md` v1.1.0 重新渲染；无 `{{placeholder}}` 残留，markers 仍为 `v1.1.0`）

## 超阈值文件处置登记

本节登记每一处曾经超过 `MAX_FILE_LINES` 的文件与它的处置结论，避免下次再以「未登记 override」为由重复升级。
登记人：refactor-split 工作包（2026-10-29），docs-sync 工作包补登测试文件并统一计数口径（同日，评审 rev1）。
阈值本身**未调整**。

**计数口径（全文档唯一）**：行数 = **换行符个数**，即 `wc -l` 等价口径（`split('\n').length - 1`；只有末行不带换行符时才 +1）。本仓库所有登记过的行数都按这一口径：`README.md` 3475 行、下表 `tests/**` 各行、`scripts/lib/dev-common.ps1` 1416 行都是换行符个数。评审 rev1 指出过本表混用了 `split('\n').length`（拆分后的 13 个源文件行各多 1 行），现已全部改回换行符口径；`tests/users-admin-ui/readme-contract.test.ts` 会按同一口径复算本文件的每一处登记，混用或过期即红。

| 文件（拆分前） | 实测行数 | 处置 | 拆分后位置 | 拆分后最大文件 |
|---|---|---|---|---|
| `src/lib/model-routes.ts` | 1408 | 已等价拆分，原文件删除 | `src/lib/model-routes/`：`validation.ts` 297 · `repository.ts` 198 · `crud.ts` 291 · `state.ts` 264 · `selection.ts` 414 · `index.ts` 88 | 414 行 |
| `src/components/console/api.ts` | 1365 | 已等价拆分，原文件删除 | `src/components/console/api/`：`admin.ts` 414 · `agent.ts` 340 · `agent-feedback.ts` 21 · `agent-shapes.ts` 405 · `airports.ts` 267 · `airports-shapes.ts` 328 · `alerts.ts` 77 · `auth.ts` 128 · `billing.ts` 171 · `billing-admin.ts` 318 · `billing-admin-shapes.ts` 449 · `billing-readers.ts` 54 · `billing-shapes.ts` 395 · `capability.ts` 288 · `capability-media.ts` 121 · `capability-media-shapes.ts` 192 · `capability-pool-shapes.ts` 232 · `capability-query.ts` 32 · `capability-shapes.ts` 270 · `credential-ops.ts` 261 · `credentials.ts` 483 · `guidance.ts` 211 · `intelligence.ts` 242 · `intelligence-capability.ts` 212 · `intelligence-effect.ts` 97 · `intelligence-probe.ts` 28 · `intelligence-shapes.ts` 463 · `intelligence-user-shapes.ts` 116 · `me.ts` 324 · `media.ts` 183 · `media-shapes.ts` 342 · `media-types.ts` 128 · `routes.ts` 253 · `shapes.ts` 40 · `skill-install.ts` 78 · `skills.ts` 589 · `skills-shapes.ts` 815 · `transport.ts` 441 · `trace-shapes.ts` 270 · `trace.ts` 112 · `index.ts` 659 | 815 行 |

> 「实测行数」列的两个拆分前数值按裁决记录原样保留（源文件已删除，无法复算）；可复算的是「拆分后位置」与「拆分后最大文件」两列，它们与上表其余登记一样按换行符口径计。

### 阈值结论

- `MAX_FILE_LINES: 1000` **保持 1000，不调整**：两处超阈值文件都按职责拆开，拆分后最大单文件 815 行（`skills-shapes.ts`，本轮技能库新增，见下方「技能库」一段的登记），全部远低于硬上限；没有任何文件获得 override。
- 「拆分后单文件建议 ≤ 400 行」的结论：`src/components/console/api/` 里超过 400 行的只有 `src/components/console/api/credentials.ts`（483 行，C-CRED-DELETE 在 live 行上加了 restore 与 batchId 读取）、`src/components/console/api/skills-shapes.ts`（815 行，技能库三套 DTO 的逐字段读取器）与 `src/components/console/api/skills.ts`（589 行，技能库的 me + admin 两个 scope）与 `src/components/console/api/admin.ts`（414 行），其余全部 ≤ 400。理由是本次裁决把 `src/components/console/api/` 的目录形状固定为 「一套 scope 一个文件」，而 admin scope 本身承载 8 组端点（C3 会话、C5 Key、C6 上游、C7 统计、C8 日志、C-MODELS-WIRE、C-USERS-WIRE、C-SETTINGS-WIRE）。再往下切分就会与该裁决冲突，因此保留这两份文件并在此显式登记：**这是已登记的个案，不是阈值放宽**。订阅与计费二期（第 2 轮）使 `billing-admin-shapes.ts`（`src/components/console/api/billing-admin-shapes.ts`）升到 449 行（概览新增支付通道健康与 30 天趋势的读取器），超过 400 行的建议值，同样在此登记；它仍远低于 1000 行的硬上限，且与 `billing-shapes.ts` 同属「订阅与计费」一个 scope，不再拆分，若继续增长优先把概览读取器单独成文件。若将来 admin scope 继续增长，优先把 C-USERS-WIRE 单独成文件（届时须同步更新本表与裁决记录）。
- 其余阈值（`MAX_METHOD_LINES` 60 / `MAX_FUNCTION_PARAMS` 5 / `MAX_CYCLOMATIC` 10 / `MAX_LINE_LENGTH` 100 / `MAX_NESTING_DEPTH` 4）沿用 strict preset，未调整。
- **AI 媒体能力面一期（2026-11-17）没有产生任何新的超阈值条目，也没有 override**：`src/lib/media/`（70 个文件）、媒体路由（33 个处理器与两份 `_shared.ts`）、`src/components/console/capabilities/` 与 `media/`（105 个文件）、两个 i18n 命名空间与对应测试都在 1000 行之内（最大的新源文件是 `credentials/probe.ts`，约 670 行；最大的新测试是 `tests/unit/media/credentials/probe.test.ts`，约 920 行）。为了不越线而做的结构选择，登记在这里供后继维护：媒体 DDL 放在 `src/lib/media/schema.ts` 由 `db.ts` 拼接（否则 `db.ts` 会逼近上限，`schema.ts` 因此**从不** import `db.ts`）；控制台的媒体 DTO 镜像单独成 `src/components/console/capability-types.ts`，而不是塞进 `types.ts`；`src/components/console/api/` 沿用「一套 scope 一个文件」，管理员能力 scope 因体量拆成 `capability.ts` / `capability-media.ts` 与三份形状读取器，成员 Studio scope 是 `media.ts` / `media-types.ts` / `media-shapes.ts`；管理侧路由的共享管线放在 `src/app/api/admin/capabilities/_shared.ts`，一次，不在每个处理器里各抄一份。观察名单：`src/lib/db.ts` 与 `src/lib/types.ts` 都在 900 行上下，下一次再往里加东西就先拆。
- **第三轮（Iteration 3/3）同样没有产生新的超阈值条目，也没有 override**：新增的 `src/lib/media/assets/orphans.ts`、`src/lib/alerts/common.ts`、`src/lib/alerts/capability-evaluator.ts`、`src/components/console/media/snippets/` 都远低于 1000 行；计费不变量矩阵按 `tests/unit/media/gateway/invariants/` 拆成多个文件（判决表、夹具、观测、五个能力文件），五个能力测试文件各自极短，最大的是判决表数据文件 `tests/unit/media/gateway/invariants/verdict-rows.ts`（810 行，仍在 1000 行之内；它是逐行手写的数据表，拆开只会让评审更难对照）；仍在观察名单上的是 `src/lib/db.ts` 与 `src/lib/types.ts`（本轮各加了一两行，没有越线）。

### 测试文件超阈值登记（docs-sync 工作包补登，2026-10-29）

同一轮扫描里还有 5 个 TypeScript **测试**文件超过 1000 行。它们此前没有任何登记，正是下次评审最容易以「未登记 override」为由再升级一次的那类条目，因此在这里一次性登记清楚：**阈值不变、没有 override，只是记录现状与处置**。本 run 的裁决范围只包含"两处源文件等价拆分"，没有授权拆测试文件，所以这些文件保持原样。

| 文件 | 实测行数 | 处置 | 说明 |
|---|---|---|---|
| `tests/integration/scripts-runtime.test.ts` | 2133 | 未拆分，已登记 | 用例覆盖 `start-dev.ps1` / `stop-dev.ps1` / `test-api.ps1` 的全部失败路径；本 run 由脚本隔离工作包（C-TEST-ISOLATION）改造为"每例自带独立端口 + 独立运行期记录目录 + 收尾断言 `.dev-server.*` 已清"，行数因此略微上升。再往下拆需要把共享夹具（`tests/integration/stub-harness.ts`）一并重组，属于独立工作包的裁决范围 |
| `tests/ui/member-panels.test.tsx` | 1786 | 未拆分，已登记 | 成员三块面板 + 成员日志面板的渲染与请求范围，集中在同一份 `fetch` 桩上；按面板再拆会重复桩代码 |
| `tests/ui/me-client.test.ts` | 1696 | 未拆分，已登记 | `/api/me/**` 客户端契约（URL / 方法 / 信封 / 401 / 作用域参数），一个域一份断言块 |
| `tests/unit/user-api/auth-routes.test.ts` | 1363 | 未拆分，已登记 | 六个 `/api/auth/**` 端点的守卫矩阵与限流/验证码分支 |
| `tests/ui/pages.test.ts` | 1643 | 未拆分，已登记 | 路由文件清单、模块边界与每页预期间的交叉断言，强耦合于目录形状 |

补充：`scripts/lib/dev-common.ps1`（1416 行）与 `design/build-brand-assets.py`（1295 行）也超过 1000 行，但 PowerShell 与 Python 在本仓库的占比都 < 10%（见上一节 `Languages Applied`），`MAX_FILE_LINES` 只作用于 TypeScript，故这两者**不构成超阈值条目**，无需 override。`src/lib/upstream.ts`（952 行）在拆分后仍接近但未超过上限，属于"下次再动就要拆"的观察对象；`src/lib/proxy.ts` 经凭证池改造时抽出路由段（`route-relay.ts`）后降到 414 行。

### 拆分约束（供后继维护）

- 两个 `index.ts` 都只做重导出，不承载逻辑、不 import 目录内的兄弟模块，模块图保持 DAG（`validation → repository → {crud, state, selection}` / `transport → {shapes, admin, routes, auth, me, credentials, credential-ops, alerts, airports, capability, capability-media, media}`；形状读取器各自只依赖 `shapes` / `airports-shapes`，`capability-pool-shapes` 与 `capability-media-shapes` 再依赖 `capability-shapes`，`media-shapes` 依赖 `media-types`，仍是 DAG）。
- 目录内的深路径（`@/lib/model-routes/validation`、`@/components/console/api/transport` 等）属于内部实现，不构成对外契约；调用方只允许使用 `@/lib/model-routes` 与 `@/components/console/api` 两个模块路径。
- 原先以「读取 `components/console/api.ts` 单文件」为证据的静态 UI 用例，改为通过
  `tests/ui/support/console-client-source.ts` 读取整个 client 目录；断言语义不变（整个 console
  仍然只有一处 `fetch`，位于 `api/transport.ts`）。被迁移的既有用例共 7 个：
  `tests/ui/pages.test.ts`、`tests/ui/tier-client.test.ts`、`tests/ui/mutation-401.test.ts`、
  `tests/ui/auth-flow.test.tsx`、`tests/ui/me-client.test.ts`、`tests/ui/me-models-page.test.tsx`、
  `tests/ui/model-routes-ui.test.tsx`，另加新文件 `tests/ui/support/console-client-source.ts`。
  其中 `tests/ui/me-models-page.test.tsx` 同时落在 member-badge 工作包的 glob 内，本包只做这一处
  读取方式的迁移，不做其它改动。
- **唯一一处源码级行为改写（评审 rev1 · attempt 2 · RS-1）**：`src/components/console/api/transport.ts:220`
  的 401 豁免由 `!(path === '/session' && method === 'POST')` 改成
  `scope === 'admin' && path === '/session' && method === 'POST'`。`src/app/api/me/**` 目前只有
  `keys` / `logs` / `media` / `models` / `sessions` / `usage`，没有 `/session` 端点，媒体 Studio 的
  `capability` scope（`/api/v1/**`）同样没有，因此对所有现存端点的运行时行为完全不变；但若将来新增
  `POST /api/me/session`，该分支会改为触发会话过期信号，届时须复核本行。

## CLAUDE.md Budget

- Measured: 3210 chars / 6424 bytes / 96 lines / 2 units（2026-11-29 自测：`string.length`，不含 CR）
- Tier: lean（lean <= 40000 < watch <= 60000 < over）
- Compaction: Enabled（未被 `Compaction: Disabled` 关闭）
- Compaction Run: 未执行 —— lean 层按要求只维护两个受管小节，正文一字未改；`over` 层的 12 单元/门禁流程本轮不适用
- 说明：受管小节之外的正文保持原样；下次若总长超过 40000，先按 Step 6b 排序再压缩，并把原文逐字落到 `.claude-index/notes/<slug>.md`

## 本轮（2026-11-29）索引更新登记

- 新增 Feature Map 两节：图工作流（C-GRAPH）与请求取证（C-TRACE），含触发/推进链路、预算口径、不变量与路由清单。
- 新增 File Index 三节：`src/lib/agent/graph/`（32 个模块）、`src/lib/trace/`（10 个模块）、`src/components/landing/`（10 个文件）与 `src/shared/`（22 个文件）。
- 体量快照按 2026-11-29 实测更新：238 个路由处理器 / 69 张表 / 2585 个文本文件。
- 超阈值文件无新增：本轮最大源文件为 `src/lib/agent/skills/service.ts`（973 行）与 `src/lib/db.ts`（965 行），仍在 1000 行硬上限内；两个观察对象（`db.ts` / `types.ts`）仍未越线。
