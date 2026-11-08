# 凭证检测补上「真实调用」腿（Credential Probe Inference Leg）— 设计文档

> 状态：**v2（已评审，可直接实施）**。本文件是本次规划的唯一交付物，只描述"要建什么、建在哪里、怎么验"，
> 不包含实现代码。读完即可逐文件落地，凡仍需拍板处，§12 已给出**默认答案**。
> v1 → v2：按 §0.0「评审记录」修掉 2 条 P0 与 5 条 P1（判定矩阵的 200-正文分支、腿 B 的预算自相矛盾、
> 消息截断顺序、存量测试迁移清单、腿类型的循环引用、`readModelList` 的 count 语义、巡检心跳预算），
> 并就地订正 11 条 P2（行号、脱敏口径、成本上限、模块归属、命名重复）。所有改动点都标了 `v2 修订`。
> 目标读者：下游实现工程师、测试工程师、评审。
> 约定：文档用中文；代码标识符、API 字段、控制台 UI 文案沿用仓库现状（**英文**），因为
> `src/components/**` 全站英文单语。
> 代码规范以 `CLAUDE.md`「Clean Code Guidelines」为准：单文件 ≤ 1000 行、单方法 ≤ 60 行、形参 ≤ 5、
> 嵌套 ≤ 4、行宽 ≤ 100、圈复杂度 ≤ 10。本轮改动全部落在这套阈值之内（新增文件最大约 300 行）。
> 基线：`git log -1` 在此工作副本上无未提交改动，规划基于当前 HEAD（`.claude-index/index.md` 标注
> 最后更新 2026-10-31，含 C-EGRESS 收口；本文件涉及的事实一律以 `src/**` 现码为准，不以索引为准）。

---

## 0.0 评审记录（Review Notes）

**评审对象**：本文件 v1。**方法**：逐节对读 `src/**` 现码、`tests/**` 现有断言、`README.md`
§6.9–§6.11 / §10 与 `CLAUDE.md`「Clean Code Guidelines」；每条都给出可复核的 `文件:行` 证据。
**口径**：**P0** = 按 v1 实施会做出错误系统，或文档自相矛盾到无法开工；**P1** = 会在实施第一步就红一片、
把好 Key 判红、或让运维读到假数字；**P2** = 措辞不准 / 口径重复 / 可延后，不阻塞。
**结果**：P0 2 条、P1 5 条**已全部在正文改掉**（下表「去向」即改后位置），P2 11 条已就地订正或显式标注。
评审结论见文末。

### 0.0.1 可行性（Feasibility）

| # | 严重度 | 问题 | 证据 | 去向 |
|---|---|---|---|---|
| F-1 | **P0** | **预算自相矛盾**：§1.3 G-2 承诺"总超时 ≤ 20 s（5 + 15）"，但 §3.3.5 的阶梯允许一次腿 B 连发 **3 次** POST，每次各 `PROBE_INFERENCE_TIMEOUT_MS`(15 s) → 最坏 5 + 45 = **50 s/把**。连带 §3.6 的巡检覆盖、§8.5 的 README 估算、`estimateSequentialMinutes` 全部失真 | §1.3 G-2 vs §3.3.5；`src/components/console/credential-copy.ts:139-142`（5 s 硬编码） | §3.3.5 改为**腿 B 一条总 deadline（15 s）跨 ≤3 次 POST**，每次 POST 用 `remaining`、下限 3 s；§1.3 G-2、§3.3.6、§3.6、§8.5、§4 第 17 行同步 |
| F-2 | P1 | 腿的类型放在 `probe.ts`（`UpstreamProbe`）里，而新模块 `probe-combine.ts` 既要它又要 `InferenceProbe` → `probe.ts ↔ probe-combine.ts` 静态循环；仓库同类问题已有既有解法（把共享形状下沉成 `node-shape.ts`） | `probe.ts:39-47`；`.claude-index/index.md:239`（`egress/subscribe/node-shape.ts` 的由来）；`provider-credentials/index.ts` 全量 `export *` | 新增 `probe-legs.ts`（纯类型 + 小常量、零依赖），三处都从它取类型；§4 第 3 行、§5.2 |
| F-3 | P1 | `readModelList` 把"正文不是数组"的 `count` 从 `null` 改成 `0`，`successMessage` 的输出随之从 `returned 200` 变成 `returned 0 models`——§3.2 声称"成功文案不变、断言不用改"因此不成立 | `probe.ts:83-96`（`count: number \| null` 与两个分支的不同文案） | §3.2 代码块改回 `count: number \| null`（非数组仍 `null`） |
| F-4 | P2 | `bufferErrorBody` **不做脱敏**：`redactReason` 只用于 `console.error`，正文原样返回，脱敏是调用方的事 | `src/lib/upstream.ts:643-679`（签名 643-646，返回 `{text, complete}`） | §3.3.6 措辞改为"截断 + `complete` 标志由它负责，**脱敏由本模块自己做**" |
| F-5 | P2 | 行号漂移 5 处（不影响设计，但实施者按行号找会空手）：①`credential-types.ts` 的 DTO 实为 **208-217**；②`credential-test-queue.ts:74-79` 是 `resolveConcurrency`，并发常量在 **24-28**；③`stub-upstream.mjs:70-73` 是 `MODELS` 数组，`checkCredentials` 在 **174-223**；④`bufferErrorBody` 签名在 643-646；⑤`summary` 深相等断言不在 `ops-api.test.ts` 而在 `api.test.ts:247` 与 `probe.test.ts:167,185` | 各文件现码 | 正文各处行号已订正（`v2 修订` 标注处） |

### 0.0.2 完整性（Completeness）

| # | 严重度 | 问题 | 证据 | 去向 |
|---|---|---|---|---|
| C-1 | **P0** | **200 + 错误正文的判定没闭合，且会误杀好 Key**：判定矩阵第 2 行只写"`exhausted`/`invalid`/`error`（按正文关键词）"，对"既不欠费也不是坏 Key"的正文（中转站把上游 5xx 包成 200，如 `model overloaded`）无规则，字面上落到 decisive 的 `error` → 一把好的 Key 被冷却 30 s–5 min，直接违反 §3.1 的 INV-3 | `health.ts:55-57`（词表只有 QUOTA/BAD_KEY）、`health.ts:128`（任何 2xx 一律 `ok`，故无法复用状态分类）、§3.1 INV-3 与 §3.3.3 第 2 行互相矛盾 | §3.3.3 第 2 行拆成两行并新增 §3.3.4 的四级判定顺序：`answered` → `ok`；欠费词 → `exhausted`；坏 Key 词 → `invalid`；**其余一律 `request`（非 decisive）**；并写死"`error` 只能来自状态码/传输层，绝不来自 200 正文" |
| C-2 | P1 | 合成消息的拼接顺序会让**"没余额"这个理由被截掉**：`message = 腿A + '; ' + 腿B` clip 到 400，而腿 A 的文案可长到 400（含上游正文预览）；`last_error` 再按 `LAST_ERROR_MAX=300` 二次截断 → 决定结论的那条腿的文案正好落在被切掉的尾部，R-2「原因可见」落空 | `health.ts:191-195`（`clipError` → 300）、`health.ts:211-212`（每次 outcome 重写 `last_error`）、`probe.ts:113-118`（腿 A 文案带 400 字符预览） | §3.4 消息合成改为"**决定结论的那条腿在最前**"、腿 A 在有腿 B 时截到 120、腿 B 截到 200、合成上限 300 |
| C-3 | P1 | 存量测试迁移清单**漏 5 处**（§8.3 自称"必须先做，否则红一片"）：`probe.test.ts:167,185` 与 `api.test.ts:247` 对 `summary` 深相等；`tests/ui/credential-pool-panel.test.tsx:461` 断言横幅全串；`tests/ui/credential-forms.test.tsx:337-338` 断言 `estimateSequentialMinutes(120)===10`；`patrol.test.ts:88,100,127,137,243` 断言 fetch 次数且辅助桩返回 `'{"data":[]}'`（腿 A 恒 ok → 腿 B 必跑，次数翻倍）；`probe.test.ts:162-182` 的 batch 调用点 | 各测试文件现码 | §8.3 逐条补齐，并区分"改 `toMatchObject`"与"次数 ×2"两类 |
| C-4 | P1 | 巡检预算写错口径，而且**心跳会被顶穿**：`PATROL_TICK_BUDGET_MS = 45 000` 只在**任务开跑前**判断，不打断在途探针；腿 B 让单把从 5 s 变最坏 20 s，于是"45 s 内覆盖 6–7 把"这一格把"预算内能起跑几把"与"一轮 10 把要多久"混成同一列 | `patrol.ts:200-214`（`if (Date.now() > deadline)` 之后 `await task.run()`）、`patrol.ts:281-299`（下一拍因 `running` 直接跳过）、`validation.ts:35` | §3.6 表格拆成两列（45 s 内可起跑 / 一轮 10 把最坏时长），并明写"本拍可能跑到 ~60 s、下一拍被 `running` 跳过；顺延不丢" |
| C-5 | P2 | 控制台顺序模式的时长估算硬编码 5 s，两腿后应约 4 倍；§4 文件表没有它，实施者会漏，且确认弹窗会说谎 | `credential-copy.ts:139-142`、`use-test-runner.ts:112`（`needsSequentialConfirmation`） | §4 第 17 行扩写 + §8.3(d) 补该测试 |
| C-6 | P2 | **禁用的 Key 手工点 Test 现在会真的花钱**：`probeCredential` 用 `includeDisabled: true`；只有 "Test all" 会过滤 `enabled` | `probe.ts:306`、`use-test-runner.ts:54` | §3.5 增加条件：腿 B 只在 `enabled = 1` 或调用方显式 `inference: true` 时执行 |

### 0.0.3 一致性（Consistency）

| # | 严重度 | 问题 | 证据 | 去向 |
|---|---|---|---|---|
| X-1 | P2 | §4 第 17/18 行把 `describeProbeCoverage` 同时放在 `credential-copy.ts` 与 `credential-view.ts`；`describeQueueProgress` 也被写成新函数，实际已存在于 `TestQueueBanner.tsx:19-27` | 现码 | §4 两行与 §7.1/§7.2 改为唯一归属（纯函数进 `credential-view.ts`，文案常量进 `credential-copy.ts`，`describeQueueProgress` 原地扩展） |
| X-2 | P2 | `PROBE_MODEL_ID_MAX = 200` 与 `model-catalog.ts` 的 `MODEL_ID_MAX_LENGTH`(=200) 重复定义；新常量与既有 `PROBE_BATCH_IDS_MAX`/`PROBE_CONCURRENCY_*`（`validation.ts:14-16`，都是**模块常量不是环境变量**）同前缀易混 | `validation.ts:14-16`、`model-catalog.ts` | §3.3.1 改为复用 `MODEL_ID_MAX_LENGTH`，并加一句前缀说明 |
| X-3 | P2 | §5.2 写 `legs` "Always two entries, never null"，§5.2 兼容段又要求旧服务端下归一为 `[]` | 文内 | §5.2 改为"服务端恒两段；客户端在缺字段时归一为 `[]`" |
| X-4 | P2 | 把 `QUOTA_PATTERN` 改成 `branches.join('|')` 时，若某支自带 `^`/`$` 或分组会拼坏；且 `billing` 这一支**早已存在**，扩词表等于改线上流量分类，必须有"既有英文判定不变"的回归 | `health.ts:55-57` vs `health.ts:67-79`（`MODEL_ACCESS_BRANCHES` 用 `(?:)` 无关的扁平写法） | §3.3.4 代码块改为逐支 `(?:...)` 包裹，并在 §8.1 增加一条"英文词表回归"用例 |
| X-5 | P2 | 仓库有强约定：`.env.example` 里出现的变量必须由 `env.ts` 的**惰性访问器**读取，且 README §4 与环境表要同步（现成契约测试范式） | `tests/users-admin-ui/airports-readme-contract.test.ts:63-85`（并逐文件禁止 `process.env.AIRPORT_*` 绕过） | §3.7 补一句"照 `readToggle`/`readBoundedInteger` 写，且不得在 `env.ts` 之外读 `process.env.*`"，§8.4 增加对应 AC |

### 0.0.4 规模与取舍（Right-sizing）

| # | 严重度 | 问题 | 证据 | 去向 |
|---|---|---|---|---|
| S-1 | P2 | 控制台 polish 面（`legs` 抽屉、`Credit unverified` 徽标、横幅 `No credit N`、单把 toast 文案、5 个新文案常量）共 7 个文件，对 R-2 不是必需的：`health='exhausted'` + `last_error` 已经把"没余额"显示在现有状态列与抽屉里 | §1.1 R-2；`CredentialStatus.tsx:59-66` 已有 Inconclusive 徽标范式 | §7 开头把这一组标为 **P2/stretch**，WP-4 改为"可与主线并行、不阻塞验收"，并保留 AC-13 的向后兼容要求 |
| S-2 | P2 | 成本口径按"每次探测 1 次真实调用"写，实际 ≤3 次 POST/把，K-3 的上限少算 3 倍；1000 把一轮应是 ≤3000 次调用 | §9 K-3、§1.3 G-2 | §9 K-3 与 §1.3 同步为"≤3 次 POST/把、输出 token ≤3" |

---

## 0. 一页结论（TL;DR）

1. 现状：控制台的「Test key」/「Test all」/「Test selected」与 `POST …/credentials/test` 批量检测，
   **只发一个 `GET {baseUrl}/v1/models`**（`src/lib/provider-credentials/probe.ts:148-197`）。
   这个端点返回的是**静态元数据**，绝大多数上游（含各类中转站）对"余额为 0 / 额度耗尽 / 套餐到期"的 Key
   仍然回 200 + 一份模型列表，于是池子里显示"Healthy"，而真实请求一打就 402/欠费。
2. 本轮把探针从"一条腿"改成"两条腿"：**腿 A 连通性**（不变）+ **腿 B 真实调用**（新增，发一条 1 token 的
   最小消息）。两条腿各出一份证据，由一个**纯函数**合成唯一记账结论；腿 B 决定性失败时，这把 Key 就判失败，
   `health` 落 `exhausted`/`invalid`/`error`，冷却阶梯与线上流量完全一致（`health.ts:148-165`）。
3. 关键设计取舍（详见 §3）：
   - **不新增表、不新增列**（§6）。记账仍走 `bookCredentialOutcome`，健康语义不变。
   - **调用哪个模型**：先用腿 A 拉回的模型列表按"便宜优先 / 协议同族优先"打分取前 2 个，再用
     `PROBE_MODEL_ANTHROPIC` / `PROBE_MODEL_OPENAI` 兜底（§3.3.1）。挑不到模型 → **不确定**，不冤枉好 Key。
   - **200 但正文是错误**（中转站高频）必须判失败，且要认中文"余额不足 / 额度不足"（§3.3.4）。
     **v2 修订**：只认"欠费"与"坏 Key"两类词；其余 200-错误正文（如 `model overloaded`）判**不确定**，
     绝不 decisive —— 否则一把好 Key 会被上游的 5xx 包装误杀（评审记录 C-1）。
   - **v2 修订：腿 B 只有一条总 deadline**（默认 15 s），跨"2 个候选 + 1 次载荷降级"共享，因此"单把 ≤ 20 s"
     是真的上限；v1 里"每次 POST 各 15 s"叠加会到 50 s（评审记录 F-1，§3.3.5）。
   - **一条总开关** `CREDENTIAL_PROBE_INFERENCE=off` 即可退回今天的行为（§3.7、§11），
     因此上线与回滚都不需要改数据库、不需要发版迁移。
4. 交付物：`docs/plans/credential-probe-inference/spec.md`（本文件）。实施工作包见 §10，验收标准见 §8.4。

---

## 1. Overview

### 1.1 用户诉求（原始描述）

> 这个项目现在对应的 providers 里面，用户导入的多个这样的一个 key，在进行批量化测试的时候，
> 它不光要进行这样的一个连通性测试，还应该进行实际的一个接口调用测试，因为它可能存在这个 key
> 已经不够余额的这种情况。对于实际调用，随便发送一条消息测试，如果它也是失败的话，
> 那它也要判定为失败，这个需要修复一下，完善一下。

拆成三条可验收的要求：

- **R-1 批量检测必须真的调用一次上游**（不是只看 `/v1/models`）。
- **R-2 真实调用失败 = 这把 Key 判失败**，并在控制台上看得见（状态、原因、池计数）。
- **R-3 载荷"随便一条消息"即可**：成本可忽略、耗时可控、不污染用量统计。

### 1.2 为什么现在会骗人（代码事实）

| 事实 | 证据 |
|---|---|
| 池里每把 Key 的检测只发 `GET /v1/models`，5 s 预算 | `src/lib/provider-credentials/probe.ts:148-197`（`probeUpstream`）、`src/lib/env.ts:90-92` |
| 只要该端点是 2xx 就判 `ok`，并清掉冷却/失败计数 | `probe.ts:170-182`；`health.ts:310-320` |
| `/v1/models` 是**免费元数据**：欠费 Key 也常常回 200 | 上游行为，非本仓库代码；桩上游同样如此——`tests/integration/stub-upstream.mjs:411-414` 对 `MODELS_PATH` 无条件 `200 + {object:'list',data:MODELS}`，不看这把 Key 有没有余额 |
| 因此"余额耗尽"只能靠**线上流量**发现，或者巡检也发现不了 | `health.ts:119-141` 的分类只在真的被调用时才有机会执行 |
| 控制台批量检测就是逐把打这个端点 | `src/components/console/credential-test-queue.ts:153-169` → `api/credentials.ts:300-317` |

结论：**这是检测口径的漏洞，不是上游的错**。一个 200 把 Key 的池子可以全部显示 Healthy，而一把都跑不动。

### 1.3 目标

- G-1（对应 R-1/R-2）单把检测、批量检测、脚本批量检测三条入口，都走"连通性 + 真实调用"两段式；
  真实调用决定性失败即判失败，`health`、冷却、`last_error`、池计数（`usable`/`attention`）、
  池预警（`low`/`depleted`）、巡检的 `invalid` 连击与自动停用，全部按既有语义联动。
- G-2（对应 R-3）真实调用的成本与延迟有硬上限：每次 POST 输出 1 token，一把 Key 最多 2 个候选模型 +
  1 次载荷降级重试（**≤ 3 次 POST**）；**腿 B 全体共享一条 15 s 总 deadline**，因此单把 Key 的墙钟上限
  是 **20 s（腿 A 5 s + 腿 B 15 s）**，与"发了几次 POST"无关（`v2 修订`：v1 写的是"每次 POST 各 15 s"，
  3 次叠加最坏 50 s，与本节承诺矛盾，见评审记录 F-1）。
- G-2b（`v2 修订`）判定口径的硬约束：**`error` 只能来自状态码或传输层**（408/5xx/超时/网络），
  绝不由 HTTP 200 的正文推出；200 正文里只有"欠费"和"坏 Key"两类词可以定罪，其余一律不确定
  （评审记录 C-1，§3.3.3/§3.3.4）。
- G-3 不破坏任何既有能力：转发、路由、出网、档位、时间线、CSV 导出、README 契约测试一个都不回退；
  旧客户端（不认识新字段）继续可用。
- G-4 可一键回退到"只测连通性"（环境变量），无需迁移、无需发版数据修补。

### 1.4 非目标（明确不做，附理由）

- **不做真正的"业务级"调用**（不自造长 prompt、不验证 JSON 输出、不跑模型能力评测）。检测的目的只是
  "这把 Key 现在能不能出字"，不是回归模型质量。理由：成本与误判都会爆炸。
- **不改 Provider 级「Test」按钮**（`POST /api/admin/providers/<id>/test` → `testProviderPool`，
  `src/lib/providers.ts:523-549`）。它回答的是"这个上游此刻能不能通过池子访问"，其失败语义已被脚本与
  README 大量引用；本轮不动，见 §12 Q-4 的默认答案。
- **不新增 `providers.probe_model` 列**（按 provider 指定探针模型）。本文件把它列为 Phase 2 可选增量（§6.2），
  不属于本轮验收项。理由：本轮用"列表打分 + 全局兜底"已覆盖绝大多数场景，加列会牵动 DDL、
  `ADDITIVE_COLUMNS`、`PATCH` 校验、控制台表单与 4 处测试，性价比不足。
- **不把探针写进 `request_logs` / 用量统计**。探针不是客户端流量，`/v1/models` 今天也不写（`probe.ts` 无
  `insertRequestLog`），沿用。
- **不做"余额查询"专用协议**（各家中转的 `/api/user/self` 之类）。它们千差万别，且需要另一套凭证，
  一旦失败又会变成新的误判源。

---

## 2. 现状取证（实施者必须先读的 8 条事实）

| # | 事实 | 位置 |
|---|---|---|
| F-1 | `probeUpstream(target, fetchImpl, egress)` 返回 `UpstreamProbe`（`ok`/`inconclusive`/`kind`/`status`/`latencyMs`/`message`/`verdict`） | `probe.ts:31-197` |
| F-2 | `probeCredential()` 是唯一"探测 + 记账"入口：解密 Key → 探测 → `recordCredentialOutcome` → 读回 `health` | `probe.ts:290-335` |
| F-3 | `bookCredentialOutcome` 只认 `verdict.kind`：`invalid/exhausted/rate_limited/error` 记账并进冷却（30 s→2 min→5 min / 5 min→30 min / 30 min→2 h）；`request`/`model_denied`/`aborted` **不碰 Key**；`inconclusive:true` 只写 `last_*` 列 | `health.ts:143-165`、`294-338` |
| F-4 | 上下文的英文文案与分类词表已存在：`QUOTA_PATTERN`、`BAD_KEY_PATTERN`、`MODEL_ACCESS_BRANCHES` | `health.ts:55-84` |
| F-5 | 探测走 `upstreamFetch`（唯一出网入口），带 `{fetchImpl, egress}`，因此"从哪个节点出去"与线上流量一致 | `probe.ts:159-169`、`src/lib/egress/dispatch.ts:51-88` |
| F-6 | 批量检测有两条独立通道：服务端 `runProbeBatch`（≤25 把，`PROBE_BATCH_IDS_MAX=25`，并发 ≤10）与控制台队列（逐把打单把端点，并发 ≤10） | `probe.ts:397-427`、`validation.ts:14-16`、`credential-test-queue.ts:74-79` |
| F-7 | 巡检每 60 s 一拍、每拍预算 45 s、每 Provider 每轮最多 10 把、并发 ≤3，`inconclusive` 不计入`decisive` | `validation.ts:35`、`patrol.ts:199-249`、`patrol.ts:180-191` |
| F-8 | 结果为 DTO `CredentialProbeResult`（服务端 `src/lib/types.ts:170-180`；控制台 `src/components/console/credential-types.ts:207-217`；反序列化 `api/credentials.ts:135-147`） | 同左 |

---

## 3. 技术设计

### 3.1 总体：两腿探针（Two-leg probe）

```
probeCredential(providerId, credentialId, options)
  ├─ 解密 Key（不变）
  ├─ 腿 A  probeUpstream()            GET  {base}/v1/models       预算 5 s     证据：Key 被上游接受
  ├─ 腿 B  probeInference()           POST {base}/v1/messages 或 /v1/chat/completions
  │                                   （仅在腿 A 为 ok 或 inconclusive 时执行）   预算 15 s
  │                                                                证据：这把 Key 现在能不能出字
  ├─ combineProbeOutcome(腿 A, 腿 B) 纯函数 → 唯一记账结论（§3.4 真值表）
  └─ recordCredentialOutcome(结论)   ← 记账路径零改动（健康/冷却/事件/巡检连击）
```

三条不变式（实现时必须守住）：

- **INV-1 一次探测只写一行账。** 两条腿的证据合成**一个** verdict，绝不 `recordCredentialOutcome` 两次
  （两次会连跳两级冷却阶梯，`FAILURE_DEBOUNCE_MS=5 s` 也挡不住）。
- **INV-2 腿 B 的失败原因沿用 `health.ts` 的分类**，不另起一套词表。否则"检测判 exhausted、流量判
  rate_limited"会让同一把 Key 在池里两种身份。
- **INV-3 腿 B 绝不产生"Key 坏"的结论，除非上游明确说 Key/额度有问题，或者整条传输链真的断了。**
  三档分清（`v2 修订`，原文把"5xx/超时也算 decisive"与"只有上游说 Key 有问题才定罪"混在一句里，
  实施者会二选一，见评审记录 C-1）：
  ①**Key/额度证据** → `invalid` / `exhausted` / `rate_limited`（记账，冷却阶梯同线上流量）；
  ②**传输层失败** → `error`（记账；408/5xx/超时/网络错误，与 `health.ts:139` 和线上转发逐条一致）；
  ③**说不清**（挑不到模型、参数不被接受、模型无权限、端点不存在、200 正文里的非欠费类错误）→
  `inconclusive`，不记账、不冤枉。
  换句话说：**`error` 只能由状态码或传输层产生，不能由 200 的正文产生**（G-2b）。

### 3.2 腿 A：连通性（完全不变）

`probeUpstream` 的行为、文案、5 s 预算、404/405/501 → `inconclusive` 的判定**一律不改**，
只在内部把 `readModelCount` 换成 `readModelList`，额外带出模型 id 给腿 B 用：

```ts
// probe.ts（替换 readModelCount）
// v2 修订：`count` 必须保持 `number | null`。今天的 `readModelCount`（probe.ts:88-96）在
// 正文不是 JSON 数组时返回 null，successMessage（probe.ts:83-86）据此输出
// "returned <status>" 而不是 "returned 0 models"。改成 0 会悄悄改掉两处既有文案，
// 与本节"成功文案不变、probe.test.ts 的 toBe 断言不用改"的承诺相反（评审记录 F-3）。
interface ModelList { count: number | null; ids: string[] }

async function readModelList(response: Response): Promise<ModelList> {
  try {
    const payload = (await response.json()) as { data?: unknown[] };
    if (!Array.isArray(payload?.data)) return { count: null, ids: [] };
    const ids: string[] = [];
    for (const entry of payload.data) {
      if (ids.length >= PROBE_MODEL_LIST_MAX) break;
      const id = (entry as { id?: unknown } | null)?.id;
      if (typeof id !== 'string') continue;
      const trimmed = id.trim();
      if (trimmed.length === 0 || trimmed.length > MODEL_ID_MAX_LENGTH) continue;
      if (!ids.includes(trimmed)) ids.push(trimmed);
    }
    return { count: payload.data.length, ids };
  } catch {
    return { count: null, ids: [] };   // 无 body / 非 JSON 仍然只说明"Key 被接受了"
  }
}
```

`UpstreamProbe` 的 `models: string[]` 来自 `probe-legs.ts`（见 §4 第 3 行与 §5.2），三个构造点
（`probe.ts:53-63` 的 `egressInconclusive`、`72-80` 的 `failedProbe`、`173-181` 的成功分支）都要补
`models: []` / `models: list.ids`，否则 `npm run typecheck` 不过。

`UpstreamProbe` 增加一个字段 `models: string[]`（腿 B 的候选来源）；成功文案仍用 `count`，
因此 `tests/unit/provider-credentials/probe.test.ts:29` 的 `toBe(...)` 断言**不用改**。

### 3.3 腿 B：真实调用（新增）

新文件 `src/lib/provider-credentials/inference.ts`（I/O）+ `inference-payload.ts`（纯函数）。
两者都不碰 `db`、不写日志、不记账。

#### 3.3.1 候选模型怎么来（`inference-payload.ts`）

输入：腿 A 拉回的 `models: string[]`，加上兜底模型。输出：**有序**候选（最多
`PROBE_MODEL_CANDIDATES_MAX = 2`）。

打分规则（纯函数、可单测、无正则回溯风险——全部 `i` 标志、无嵌套量词）：

```
EXCLUDED       = /embed|whisper|\btts\b|dall-?e|moderation|rerank|stable-diffusion|sora|
                 transcribe|realtime|audio|search-preview|-image$|^image-|-image-/i
CHEAP_HINT     = /haiku|mini|nano|flash|small|instant|lite|turbo|4o-mini/i
PROTOCOL_HINT  = anthropic: /claude|anthropic/i    openai: /gpt|openai|\bo[134]\b/i
CHAT_HINT      = /chat|claude|gpt|gemini|deepseek|qwen|glm|llama|mistral|grok|kimi|
                 sonnet|opus|codestral|command/i
```

排序键（稳定、字典序兜底，保证同一份列表每次都选同一个模型）：

1. 假 = 排除项（`EXCLUDED` 命中）→ 直接丢弃，不占候选位。
2. 分档：`tier1` = `CHEAP_HINT && PROTOCOL_HINT`；`tier2` = `PROTOCOL_HINT`；`tier3` = `CHAT_HINT`；
   其余 = `tier4`（放在最后，只在前面都没命中时使用）。
3. 档内按"列表原序"（上游通常把主推模型排前面），不按字典序重排。
4. 兜底模型（`PROBE_MODEL_ANTHROPIC` / `PROBE_MODEL_OPENAI`）始终**追加在候选末尾**，
   且只在 `tier1/tier2` 一个都没有时才使用（避免"列表明明有便宜模型，却去打官方兜底模型"产生 404）。

```ts
export const PROBE_MODEL_CANDIDATES_MAX = 2;
export const PROBE_MODEL_LIST_MAX = 50;
// v2 修订：不再新造 PROBE_MODEL_ID_MAX，直接复用 model-catalog.ts 的 MODEL_ID_MAX_LENGTH(200)。
// 两个 200 会漂移，而"模型 id 上限"本来就只该有一个数字（评审记录 X-2）。
export const PROBE_PROMPT_TEXT = 'ping';
export const PROBE_MAX_TOKENS = 1;

export interface ProbeModelChoice {
  modelId: string;
  source: 'listed' | 'default';
}

export function rankProbeModels(modelIds: readonly string[], protocol: Protocol): string[];
export function chooseProbeModels(
  listed: readonly string[],
  protocol: Protocol,
  fallbackModel: string | null,
): ProbeModelChoice[];
```

**为什么只取 2 个**：一次批量检测 500 把 Key，每多一个候选就多一次真实调用（真的花钱）。
2 个足以覆盖"列表第一条是 embedding / 无权限模型"的现实，而最坏情况 3 次 POST/Key（2 候选 + 1 载荷降级）
仍在 §1.3 的成本上限内。

#### 3.3.2 请求怎么发（两种协议的确切体）

复用既有常量与助手：`RELAY_PATHS`、`joinUpstreamUrl`、`upstreamAuthHeaders`（`src/lib/upstream.ts:5-77`），
因此路径拼接（`baseUrl` 末尾 `/v1` 去重）、`anthropic-version` 注入、`authorization: Bearer` 的形态与线上
转发逐字节一致。

```ts
// inference-payload.ts
export function buildProbeMessagesBody(modelId: string): Record<string, unknown> {
  return { model: modelId, max_tokens: PROBE_MAX_TOKENS,
           messages: [{ role: 'user', content: PROBE_PROMPT_TEXT }] };
}

export function buildProbeChatBody(modelId: string): Record<string, unknown> {
  return { model: modelId, max_tokens: PROBE_MAX_TOKENS, stream: false,
           messages: [{ role: 'user', content: PROBE_PROMPT_TEXT }] };
}

/** 降级载荷：某些 OpenAI 兼容上游只认 `max_completion_tokens`（o 系模型）。 */
export function buildProbeChatAltBody(modelId: string): Record<string, unknown> {
  return { model: modelId, max_completion_tokens: PROBE_MAX_TOKENS, stream: false,
           messages: [{ role: 'user', content: PROBE_PROMPT_TEXT }] };
}
```

实际请求（`inference.ts`）：

```ts
const method = 'POST';
const path = RELAY_PATHS[target.protocol];                 // '/v1/messages' | '/v1/chat/completions'
const url = joinUpstreamUrl(target.baseUrl, path);
const headers = {
  accept: 'application/json',
  'content-type': 'application/json',
  ...upstreamAuthHeaders(target.protocol, target.apiKey),
};
const body = protocol === 'anthropic' ? buildProbeMessagesBody(modelId) : buildProbeChatBody(modelId);
const response = await upstreamFetch(
  url,
  { method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store' },
  { fetchImpl, egress },
);
```

硬性要求（评审逐条核）：

- 请求头**只**带 `accept` / `content-type` / 凭证头；绝不带 `cookie`、`origin`、客户端 `ar-` Key。
- 请求体字段只有 `model` / `max_tokens`(或 `max_completion_tokens`) / `messages` /
  `stream:false`；**不带** `temperature`、`system`、`tools`（少一个字段就少一种 400）。
- `messages` 只有一条 `{role:'user', content:'ping'}`（不引中文，避免编码类参数问题）。
- 每次 POST 的 `signal` 用 `AbortSignal.timeout(remaining)` 构造，`remaining` 是**共享 deadline 的剩余量**
  （§3.3.5），不是每次都重新给满 15 s；腿 A 与腿 B 各自独立计时（腿 A 的 5 s 不受影响）。

#### 3.3.3 响应怎么判（判定矩阵）

判定入口是一个纯函数（`inference-payload.ts`），输入 `{protocol, status, bodyText, retryAfter, now}`，
输出 `{kind, decisive, message}`，其中 `kind` 就是 `health.ts` 的 `CredentialOutcomeKind`：

```ts
export interface ProbeAnswer {
  kind: CredentialOutcomeKind;
  /** true = 这条答案足以给这把 Key 定罪（invalid/exhausted/rate_limited/error）。 */
  decisive: boolean;
  /** true = 上游确实产出了内容（可以判 ok）。 */
  answered: boolean;
  message: string;
}

export function classifyProbeAnswer(input: {
  protocol: Protocol; status: number; bodyText: string;
  retryAfter?: string | null; now?: number;
}): ProbeAnswer;
```

| HTTP | 正文线索 | `kind` | `decisive` | 处理 | 依据 |
|---|---|---|---|---|---|
| 2xx | 有 `content[]`（anthropic）或 `choices[0]`（openai） | `ok` | — | **通过** | 真的出字了 |
| 2xx | 无可用内容，正文含**欠费/计费**词 | `exhausted` | 是 | **失败** | §3.3.4 步骤 3a，中转站高频 |
| 2xx | 无可用内容，正文含**坏 Key**词 | `invalid` | 是 | **失败** | §3.3.4 步骤 3b |
| 2xx | 无可用内容，正文是**其它**错误，或既无内容也无 `error`（如 `{}`） | `request` | 否 | 换下一个候选；耗尽 → 不确定 | §3.3.4 步骤 3c：`error` 不得由 200 正文产生（G-2b），否则上游把 5xx 包成 200 就会误杀好 Key |
| 401 | — | `invalid` | 是 | 失败 | `health.ts:130` |
| 402 | — | `exhausted` | 是 | 失败 | `health.ts:129` |
| 429 | 含额度/计费词 | `exhausted` | 是 | 失败（冷却 30 min→2 h） | `health.ts:131` |
| 429 | 其它 | `rate_limited` | 是 | 失败（冷却按 `Retry-After` 或 30 s→5 min） | `health.ts:134-137` |
| 403 | 含额度/计费词 | `exhausted` | 是 | 失败 | `health.ts:131` |
| 403/404 | 含"无权使用该模型"一类的措辞 | `model_denied` | 否 | **换下一个候选**；耗尽 → 不确定 | `health.ts:82-84`（`isModelAccessProblem`）、`120-141` |
| 403 | 其它 | `invalid` | 是 | 失败 | `health.ts:133` |
| 400 | 提到 `max_tokens`/`max_completion_tokens`/`unsupported parameter` | `request` | 否 | **载荷降级重试一次**（§3.3.5） | 参数不被接受，与 Key 无关 |
| 400 | 提到 Key 无效 | `invalid` | 是 | 失败 | `health.ts:138` |
| 400 | 其它 | `request` | 否 | 换候选；耗尽 → 不确定 | `health.ts:140` |
| 404 | JSON 正文且含模型措辞 | `model_denied` | 否 | 换候选 | 同上 |
| 404 | 其它（HTML 404 / 空） | `request` | 否 | 不确定，文案写"端点不存在" | baseUrl 前缀写错是运维问题 |
| 405 / 501 | — | `request` | 否 | 不确定，文案写"端点不被支持" | 与腿 A 的口径一致 |
| 408 / 5xx | — | `error` | 是 | 失败（冷却 30 s→5 min） | `health.ts:139` |
| 网络错误 / 超时 | — | `error` | 是 | 失败 | `probe.ts:185-196` 同款文案 |
| 隧道拨号失败（`EgressError`） | — | — | 否 | **不确定**，不记账 | `probe.ts:186-188` 同款，避免"节点坏了怪 Key" |

`v2 修订`：v1 把第 2 行写成"`exhausted`/`invalid`/`error`（按正文关键词）"，等于允许 200 正文推出
`error`——那会把"上游把 5xx 包成 200"的中转站误判成 Key 故障并冷却它（评审记录 C-1）。现在拆成三行，
并由 §3.3.4 的四级顺序唯一决定；**`error` 只出现在 408/5xx/传输层三行**。

未列出的状态码：`status < 200 || status > 599 || 其它 4xx` → 走 `classifyCredentialStatus` 的兜底
（`request`），**永远不 decisive**。判定顺序必须与 `classifyCredentialStatus`（`health.ts:120-141`）一致：
402 → 401 → 429/403 看欠费词 → 模型权限 → 403 → 429 → 400 看坏 Key 词 → 408/5xx，**不要自己重排**
（`isModelAccessProblem` 在 403 上先于 `invalid`，这正是"模型无权限不判死 Key"的依据）。

#### 3.3.4 200 但正文是错误（中转站高频，必须支持）

现实中大量中转/聚合站把上游错误包成 HTTP 200：

```json
{"error":{"code":"insufficient_user_quota","message":"用户额度不足，请充值"}}
{"type":"error","error":{"type":"billing_error","message":"credit balance is too low"}}
```

判定顺序（纯函数 `readCompletion` + `classifyProbeAnswer`，`v2 修订`：补上第 3c 步，把"其余错误正文"
钉死在 `request`，这是评审记录 C-1 的另一半）：

1. `JSON.parse(bodyText)` 失败 → `{answered:false, errorMessage:null}`（下行按状态码判）。
2. 产物判定：anthropic `Array.isArray(payload.content)` 且至少一项 → `answered:true`；
   openai `Array.isArray(payload.choices)` 且非空 → `answered:true`。
3. 没有产物时按正文定罪，顺序**不可调换**：
   - **3a 欠费/计费** → `exhausted`，decisive。词表见下（含中文）。
   - **3b 坏 Key** → `invalid`，decisive。词表见下（含中文）。
   - **3c 其它一切**（含 `type:'error'` 但两类词都没命中，如 `model overloaded`、
     `internal error`、空 `{}`）→ `request`，**非 decisive**。理由是硬的：200 只能证明"HTTP 层通了"，
     正文里的错误是上游自己的事，把 `error` 判给 Key 会让一份好 Key 冷却 30 s–5 min（G-2b、INV-3）。
4. `answered === true` **优先于** `errorMessage`（有些上游在成功响应里也回一个 `error: null`）。
5. `errorMessage` 只用于文案与 3a/3b 的取证，**长度 ≤ 200 字符**（与腿 A 的预览上限一致）。

`v2 修订`：`QUOTA_PATTERN` / `BAD_KEY_PATTERN` 现在**未导出**（`health.ts:55-57`），扩展后仍不导出，
只对外暴露两个具名判定函数，避免第三处再各写一套词表。分支写法照 `MODEL_ACCESS_BRANCHES`
（`health.ts:67-79`）的既有范式，每个分支用 `(?:...)` 包裹后再 `join('|')`，否则某支自带 `^`/`$`/分组
会拼坏整个正则（评审记录 X-4）。**`billing` 这一支今天已经存在**，扩词表等于改线上流量对 429/403 的
分类，所以 §8.1 增加一条"既有英文判定逐条不变"的回归用例。

```ts
// health.ts：把 QUOTA_PATTERN 改成"分支数组 + 拼一次"，与同文件 MODEL_ACCESS_BRANCHES
// （health.ts:67-79）同一写法。ECMAScript 没有 /x 标志，所以不要在源码里写多行正则字面量；
// 每个分支都只用有界量词，256 KiB 正文上无回溯放大。
const QUOTA_BRANCHES: readonly RegExp[] = [
  /insufficient_quota/i,
  /billing/i,
  /credit balance/i,
  /quota (?:exceeded|exhausted)/i,
  /exceeded your current quota/i,
  /balance is too low/i,
  /out of credit/i,
  /(?:余额|额度|配额|点数|计费|欠费)[^\n]{0,12}(?:不足|用完|耗尽|为 ?0|超限)/,
  /(?:不足|用完|耗尽)[^\n]{0,12}(?:余额|额度|配额)/,
];
const QUOTA_PATTERN = new RegExp(QUOTA_BRANCHES.map((b) => `(?:${b.source})`).join('|'), 'i');
const BAD_KEY_BRANCHES: readonly RegExp[] = [
  /api[ _-]?key.*(?:invalid|not valid|incorrect)/i,
  /invalid.*api[ _-]?key/i,
  /(?:密钥|令牌|api ?key)[^\n]{0,12}(?:无效|失效|不正确|已过期|被禁用)/,
];
const BAD_KEY_PATTERN = new RegExp(BAD_KEY_BRANCHES.map((b) => `(?:${b.source})`).join('|'), 'i');
```

```ts
// health.ts：新增两个具名导出，供腿 B 与未来其它调用方复用（不改变既有函数语义；
// 两个既有词表本身仍然不导出——上面片段里的 const 就是最终形态）
export function isQuotaOrBillingProblem(text: string): boolean;   // QUOTA_PATTERN.test
export function isBadKeyProblem(text: string): boolean;           // BAD_KEY_PATTERN.test
```

**注意（写进实现注释）**：`isModelAccessProblem`（`health.ts:82-84`）在 `status === 403` 时**先于**
`invalid` 判定，所以"模型无权限"仍然不会被判成死 Key。腿 B 的判定顺序必须与 `classifyCredentialStatus`
一致，不要自己重排。

#### 3.3.5 重试阶梯与调用上限

一次腿 B 的运行最多发 `PROBE_INFERENCE_CALLS_MAX = 3` 次 POST，而且**这 3 次 POST 共享一条总 deadline**
（`v2 修订`，这是评审记录 F-1 的修复点）：

```
deadline = startedAt + getProbeInferenceTimeoutMs()     # 默认 15 000 ms
perCall(payload, budget = deadline - Date.now())        # budget < 3 000 时不再发新请求
for choice of candidates:                               # ≤ 2 个
    if deadline - Date.now() < MIN_CALL_BUDGET_MS: break
    send(payload = primary(choice))                     # 第 1..2 次
    answer = classifyProbeAnswer(...)
    if answer.answered or answer.decisive: break
    if needsParameterRetry(answer, bodyText) and calls < MAX:
        if deadline - Date.now() < MIN_CALL_BUDGET_MS: break
        send(payload = alt(choice))                     # 第 3 次（仅 openai 协议）
        answer = classifyProbeAnswer(...)
        if answer.answered or answer.decisive: break
    # 否则换下一个候选
# 循环结束时若一个候选都没发出去（deadline 已耗尽）→ inconclusive(reason:'timeout')
```

```ts
/** 剩余预算不足以再发一次时就不要发：半个请求比不发更贵。 */
export const MIN_CALL_BUDGET_MS = 3_000;

function isParameterComplaint(bodyText: string): boolean {
  return /(max_tokens|max_completion_tokens|unsupported (parameter|value)|unknown (parameter|field))/i
    .test(bodyText);
}
```

- **为什么必须共享 deadline**：v1 写的是"每次 POST 各 15 s"，2 候选 + 1 降级最坏 45 s，加上腿 A 的
  5 s 就是 **50 s/把**，与 §1.3 G-2 承诺的 20 s 直接矛盾，也会让 §3.6 的巡检覆盖、§8.5 的 README
  估算、"顺序模式 500 把 ≈ 2.8 h"全部失真。共享 deadline 之后，`getProbeInferenceTimeoutMs()` 就是
  "腿 B 最多花多久"，实施者不需要做算术。
- `AbortSignal.timeout()` 每次 POST 用**剩余预算**构造（`Math.min(remaining, perCallCap)`），不叠加。
- 只对 **400 + 正文点名参数** 做降级重试，且只在 `protocol === 'openai'` 时把
  `max_tokens` 换成 `max_completion_tokens`（anthropic 没有第二个参数形态，400 一律换候选/不确定）。
- 参数降级仍 400 → 换候选；候选耗尽 → `inconclusive`（`request`）。
- 有任何一个候选 decisive 失败 → **立刻停止**（不再试下一个模型），因为它已经足以给 Key 定罪。

#### 3.3.6 超时、脱敏与体积上限

- 超时（`v2 修订`）：`getProbeInferenceTimeoutMs()`，默认 **15 000 ms**，`env.ts` 里夹到 `1 000..60 000`
  （用既有的 `readBoundedInteger`，`env.ts:186-191`）。它是**腿 B 整条腿的总预算**（§3.3.5 的共享
  deadline），不是单次 POST 的预算。腿 A 仍是硬编码 5 s（`getProviderTestTimeoutMs()` 是
  `env.ts:90-92` 的裸字面量，**不动、也不加可配置项**，`tests/unit/env.test.ts:118-120` 钉着它），
  所以单把 Key 最坏 20 s。控制台默认并发 5 → 500 把的顺序最坏 500×20 s，README 的估算要同步更新
  （§8.5）。
- 体积与脱敏（`v2 修订`，订正 v1 对 `bufferErrorBody` 的描述）：读 body 复用
  `bufferErrorBody(response.body, redactFn)`（`src/lib/upstream.ts:643-679`）。它只负责**上限 256 KiB +
  `{text, complete}` 标志**——超限即停读并 `cancel()`，`complete === false`；它**不做脱敏**，
  `redactReason` 只用于它自己的 `console.error`。所以腿 B 必须自己对 `text` 调
  `redactPreview(text, [apiKey], limit)`（`upstream.ts:197-206`，注意形参顺序是
  **text → secrets → limit**），与腿 A 的做法一致（`probe.ts:98-104`）。
  `complete === false` 时**不据此判失败**（正文被截断不是 Key 的错）。
- 本方法内**任何**回传给前端的字符串（`legs[].message`、合成 `message`）都必须已脱敏；
  长度见 §3.4 的分段上限（腿 B ≤ 200、合成 ≤ 300），记账时 `last_error` 再被
  `LAST_ERROR_MAX=300` 截断（`health.ts:25`）。

### 3.4 组合规则（唯一真值表）

`combineProbeOutcome(models: UpstreamProbe, inference: InferenceProbe | null) → CombinedProbe`，
纯函数，位于 `src/lib/provider-credentials/probe-combine.ts`。**全表穷举，不允许实现者再自行判断**：

| # | 腿 A（models） | 腿 B（inference） | 记账 verdict | `ok` | `inconclusive` | `decidedBy` |
|---|---|---|---|---|---|---|
| 1 | 决定性失败（`invalid`/`exhausted`/`rate_limited`/`error`） | 未执行（`attempted:false`，`reason:'models_failed'`） | 腿 A 的 verdict | false | false | `models` |
| 2 | `ok` | 未执行（全局开关 off） | `{kind:'ok', status: A.status}` | true | false | `models` |
| 3 | `ok` | 决定性失败 | **腿 B 的 verdict** | false | false | `inference` |
| 4 | `ok` | 通过（`answered`） | `{kind:'ok', status: B.status}` | true | false | `inference` |
| 5 | `ok` | 不确定（`no_model`/参数/模型无权限耗尽/隧道坏） | `{kind:'ok', status: A.status}` | true | false | `models` |
| 6 | 不确定（404/405/501/`request`） | 决定性失败 | **腿 B 的 verdict** | false | false | `inference` |
| 7 | 不确定 | 通过 | `{kind:'ok', status: B.status}` | true | false | `inference` |
| 8 | 不确定 | 不确定 / 未执行（off） | `{kind:'request', status: A.status}` | false | true | `none` |
| 9 | 不确定 | 未执行（`reason:'no_model'`） | `{kind:'request', status: A.status}` | false | true | `none` |

三条读表提醒：

- 第 2/5 行：**腿 B 缺席或不确定时，腿 A 的结论原样生效**——这一格正是"行为等价"的保证（G-3）。
- 第 7 行是本次的**净增益**：不提供 `/v1/models` 的上游（今天永远 Inconclusive）从此可以被**判 ok 或判死**。
- 第 3/6 行是本次的**核心修复**：`402/欠费` 从此在批量检测里可见。

`latencyMs`：一次探测的墙钟总耗时（`Date.now() - startedAt`），不是两条腿相加的估计值。
`status`：决定 `ok`/失败的那条腿的 status；`inconclusive` 时取腿 A 的 status（与今天 `last_status` 的
可解释性一致，`credential-view.ts:68-76` 的"404/405/501 = 不确定"推断继续成立）。

`message` 合成（英文，供 toast / `last_error` / 抽屉使用）——`v2 修订`：**决定结论的那条腿排在最前**：

```
deciding = decidedBy === 'inference' ? inference : models
other    = decidedBy === 'inference' ? models : inference
parts    = [ clip(deciding.message, 200),
             other?.attempted ? clip(other.message, 120) : null ].filter(Boolean)
message  = clip(parts.join('; '), 300)
```

v1 写的是"腿 A 在前、整体 clip 到 400"，有两个真实故障（评审记录 C-2）：

1. 腿 A 的文案本身就带上游正文预览，最长 400（`probe.ts:113-118`）；腿 B 的结论被挤到后面，
   整体 clip 到 400 时**先切掉的正是"no credit left"那句**。
2. 记账时 `clipError` 还要再按 `LAST_ERROR_MAX=300` 截一次（`health.ts:191-195`），而每次 outcome
   都会重写 `last_error`（`health.ts:211-212`）——所以尾巴一定丢。

因此：`deciding` 段 ≤ 200、`other` 段 ≤ 120、总和 ≤ 300（正好等于 `LAST_ERROR_MAX`，不会再被切）；
`inconclusive` 时 `decidedBy === 'none'`，`deciding` 取腿 A（此时的措辞与今天一致）。

腿 B 的文案模板（`describeInferenceMessage`）：

| 情形 | 文案 |
|---|---|
| 通过 | `chat check ok: 1-token reply via "<model>" in <n> ms` |
| 决定性失败 | `chat check failed: <status> <statusText>` + （有正文时）`: <preview>`；`exhausted` 前缀改为 `no credit left: ` |
| 模型无权限（耗尽候选） | `chat check skipped: the key may not use <lastModel>` |
| 没有候选模型 | `chat check skipped: no chat-capable model was listed and no default is configured` |
| 参数不被接受（耗尽） | `chat check skipped: the provider rejected the probe payload (<status>)` |
| 隧道失败 | `chat check skipped: the egress node could not be dialed` |
| 开关关闭 | `chat check off` |

### 3.5 记账不变式（`probeCredential` 的改动范围）

```ts
export interface ProbeOptions {
  fetchImpl?: typeof fetch;
  actor?: string;
  egress?: EgressAttempt;
  /** NEW：是否跑真实调用腿；缺省取 getCredentialProbeInferenceMode()，'off' 恒不跑。 */
  inference?: boolean;
}
```

函数体（相对 `probe.ts:290-335` 的增量，仅 4 处）：

1. 记 `startedAt = Date.now()`。
2. `const modelsLeg = await probeUpstream(target, fetchImpl, egress)` → 内含 `models: string[]`。
3. 条件（`v2 修订`：第三行是新增的**成本闸门**，评审记录 C-6）：
   ```ts
   const runInference =
     (options.inference ?? (getCredentialProbeInferenceMode() === 'on')) &&
     (modelsLeg.ok || modelsLeg.inconclusive) &&
     // A disabled key is only ever probed by hand. Firing a paid call at it - or at 200
     // disabled keys via "Test all"'s unchecked sibling paths - is money for nothing.
     (options.inference === true || Number(row.enabled) === 1);
   const inferenceLeg = runInference ? await probeInference(...) : skippedInference(reason);
   ```
   `reason` ∈ `'models_failed'`（腿 A 已定罪）| `'switch_off'`（总开关 off 或调用方 `inference:false`）|
   `'disabled'`（这把 Key 已停用且调用方没显式要求）。三种原因都让 `legs[1].attempted === false`，
   文案见 §3.4 的 `describeInferenceMessage`。
4. `const combined = combineProbeOutcome(modelsLeg, inferenceLeg)`，然后
   `recordCredentialOutcome({ credentialId, verdict: combined.verdict, source: 'probe',
   latencyMs: Date.now() - startedAt, secrets: [opened.apiKey], inconclusive: combined.inconclusive,
   actor: options.actor, now: checkedAt })`，`clearPatrolUnsupported` 的条件改为
   `!combined.inconclusive`（与今天等价），最后 `resultFor(combined, inferenceLeg, current.health, checkedAt)`。

**`recordCredentialOutcome`、`bookCredentialOutcome`、冷却阶梯、事件表、`patrol_invalid_streak` 一行都不改**
（INV-1/INV-2）。这保证：欠费 Key 进 `exhausted` 冷却 30 min→2 h，池 `usable` 立刻减一，
`listPoolAlerts` 可能当场变 `low`/`depleted`，webhook 按既有 `evaluator` 逻辑发通知——全部是既有能力。

`runProbeBatch`（`probe.ts:397-427`）只改一处：summary 增加一个计数

```ts
export interface ProbeBatchResult {
  results: ProbedCredential[];
  summary: { ok: number; failed: number; inconclusive: number; exhausted: number };
}
```

`exhausted` = 记账后 `health === 'exhausted'` 的结果数（不论该结论来自哪条腿）。它是运维最关心的那个数：
"这批 Key 里有 N 把没余额了"。

### 3.6 巡检接入与预算

巡检走的是同一个 `probeCredential`（`patrol.ts:162-192`），因此**默认**自动获得腿 B。为守住 45 s/60 s 的
心跳预算，加一个**巡检专用子开关**（§3.7）：`CREDENTIAL_PATROL_INFERENCE=off` 时巡检只跑腿 A。

预算算术（写进 README §6.10 与本文件，别让运维猜）。`v2 修订`：v1 的一列把"45 s 内能起跑几把"与
"一轮 10 把要多久"混成同一个数，两个问题两个答案（评审记录 C-4）：

| 配置 | 单把最坏 | 45 s 预算内可**起跑**几把（并发 3） | 一轮 10 把的**最坏时长** | 落到下一拍的量 |
|---|---|---|---|---|
| 腿 A + 腿 B（默认） | 5 + 15 = 20 s | 45 / 20 → **2 批 × 3 ≈ 6–7 把** | 10 把 / 并发 3 × 20 s ≈ **67 s** | 约 3 把（`summary.partial = true`） |
| 只跑腿 A（`CREDENTIAL_PATROL_INFERENCE=off`） | 5 s | **10 把**（10 × 5 / 3 ≈ 17 s） | ≈ **17 s** | 0 |

`PATROL_TICK_BUDGET_MS = 45 000`（`validation.ts:35`）只在**任务开跑前**检查 `Date.now() > deadline`
（`patrol.ts:200-214`），**不打断在途探针**。所以默认配置下这一拍可能跑到约 60 s，而下一次 60 s 心跳
会因为 `runningProviders()` 里已有该 Provider 而**直接跳过**（`patrol.ts:281-292`），实质上变成约 2 分钟
一拍。这不是 bug，但要写在 README 里，别让运维以为"坏了"。

结论：默认仍开腿 B（否则巡检又会把欠费 Key 读回 `ok`，等于把本轮修复在后台推翻），运维若在乎覆盖率，
用 `CREDENTIAL_PATROL_INFERENCE=off` 显式换取。**顺延不丢**：`pickPatrolTargets` 的目标排序就是把
`last_checked_at` 最旧的排在前面（`patrol.ts:57-69`），被跳过的下一拍优先。

### 3.7 开关与优先级

| 变量 | 默认 | 访问器 | 生效范围 |
|---|---|---|---|
| `CREDENTIAL_PROBE_INFERENCE` | `on` | `getCredentialProbeInferenceMode(): 'on' \| 'off'` | **总开关**：单把检测、批量检测、巡检全部 |
| `CREDENTIAL_PATROL_INFERENCE` | `on` | `getCredentialPatrolInferenceMode(): 'on' \| 'off'` | 仅巡检；总开关 `off` 时恒 `off` |
| `PROBE_INFERENCE_TIMEOUT_MS` | `15000` | `getProbeInferenceTimeoutMs()`（夹 1 000–60 000） | 腿 B 单次预算 |
| `PROBE_MODEL_ANTHROPIC` | `claude-3-5-haiku-latest` | `getProbeDefaultModel(protocol)` | 候选兜底（`anthropic`） |
| `PROBE_MODEL_OPENAI` | `gpt-4o-mini` | 同上 | 候选兜底（`openai`） |

优先级（实现时写成一行注释即可）：

```
单次请求显式 inference=false  >  env 总开关 off  >  默认 on
巡检: 总开关 on && CREDENTIAL_PATROL_INFERENCE !== 'off'
```

访问器写法沿用 `env.ts` 的既有风格，这点是**硬约定**（评审记录 X-5）：仓库有现成契约测试要求
"`.env.example` 里出现的每个变量都必须由 `src/lib/env.ts` 的**惰性**访问器读取，且 `env.ts` 之外的
文件不得直接读 `process.env.<名字>`"（样板：`tests/users-admin-ui/airports-readme-contract.test.ts:63-85`）。
所以：

- 两个开关用 `readToggle(name, 'on')`（`env.ts:193-198`），**不要**照 `getCredentialPatrolMode`
  手写三元式（那一处是历史写法，`readToggle` 是后来的统一入口）；语义等价：
  `off` → `off`，`on` 或缺省 → `on`，其它值 → 缺省。
- 两个数字用 `readBoundedInteger(name, fallback, min, max)`（`env.ts:186-191`）。
- 两个模型名是字符串：缺省返回 `DEFAULT_PROBE_MODEL_ANTHROPIC/-OPENAI` 常量；空串/nonsense 回落到
  常量；超过 `MODEL_ID_MAX_LENGTH` 视为 nonsense。
- **不要**在 `env.ts` 之外出现 `process.env.CREDENTIAL_PROBE_INFERENCE` 之类的直接读取。
- 已知的重名隐患：`PROBE_BATCH_IDS_MAX` / `PROBE_CONCURRENCY_MAX` / `PROBE_CONCURRENCY_DEFAULT`
  是 `validation.ts:14-16` 里的**模块常量、不是环境变量**（控制台的 `TEST_CONCURRENCY_*` 另有一套，
  `credential-test-queue.ts:24-28`）。新增的 5 个名字都是环境变量，写注释点明这一点，避免下一个人
  以为 `PROBE_*` 全是 env。

### 3.8 一次批量检测的时序（控制台「Test all」500 把）

```
[浏览器] createTestQueue(concurrency=5)
   └─ 5 个 worker 并发：
        POST /api/admin/providers/:id/credentials/:cid/test        （withAdmin，无 body）
        → probeCredential()
             ├─ 解密 Key
             ├─ 腿 A  GET  /v1/models             ≤5 s
             ├─ 腿 B  POST /v1/messages           ≤15 s 总预算（≤3 次 POST 共享，§3.3.5）
             ├─ combineProbeOutcome()
             └─ recordCredentialOutcome()      → provider_credentials.health/cooldown/last_*
        响应 {credential, result{ok,inconclusive,health,decidedBy,legs[],message,...}}
   └─ 每个结果回填表格行、计数、横幅（OK / Failed / No credit / Inconclusive / Remaining）
```

服务端脚本通道（`POST …/credentials/test`，≤25 把）走 `runProbeBatch`，结果形状相同，summary 多一个
`exhausted` 计数（§3.5）。

---

## 4. 文件 / 模块改动计划

| # | 文件 | 动作 | 意图 | 估行 |
|---|---|---|---|---|
| 1 | `src/lib/provider-credentials/inference-payload.ts` | **新建** | 纯函数：模型打分、请求体构造、`readCompletion`、`classifyProbeAnswer`、参数投诉判定 | ~230 |
| 2 | `src/lib/provider-credentials/inference.ts` | **新建** | 腿 B 的 I/O：候选循环、共享 deadline、`upstreamFetch`、脱敏、`InferenceProbe` 组装 | ~260 |
| 3 | `src/lib/provider-credentials/probe-legs.ts` | **新建**（`v2 修订`） | 两腿共用的纯类型与常量：`ProbeLeg`/`ProbeLegName`/`ProbeDecider`/`InferenceSkipReason`/`InferenceProbe`、`PROBE_INFERENCE_CALLS_MAX`、`MIN_CALL_BUDGET_MS`、`PROBE_LEG_MESSAGE_MAX`。**零依赖、不 import 任何同目录模块** | ~70 |
| 4 | `src/lib/provider-credentials/probe-combine.ts` | **新建** | §3.4 真值表的唯一实现 + `describeInferenceMessage`；只 import `probe-legs` 与 `health`（类型） | ~140 |
| 5 | `src/lib/provider-credentials/probe.ts` | 修改 | `readModelList`；`UpstreamProbe.models`；`ProbeOptions.inference`；两腿编排；`CredentialProbeResult.legs/decidedBy`；summary 加 `exhausted` | +90/−25 |
| 6 | `src/lib/provider-credentials/health.ts` | 修改 | `QUOTA_PATTERN`/`BAD_KEY_PATTERN` 改成分支数组并补中文；导出 `isQuotaOrBillingProblem`/`isBadKeyProblem` | +25 |
| 7 | `src/lib/provider-credentials/patrol.ts` | 修改 | `probeTarget` 传 `inference: getCredentialPatrolInferenceMode() === 'on'`（`patrol.ts:174-179`） | +3 |
| 8 | `src/lib/provider-credentials/index.ts` | 修改 | barrel 追加 `export * from './probe-legs'; './inference'; './inference-payload';`（`probe-combine` 只给 probe 内部用，不导出） | +3 |
| 9 | `src/lib/env.ts` | 修改 | 5 个访问器（§3.7），用 `readToggle`/`readBoundedInteger` | +45 |
| 10 | `src/lib/types.ts` | 修改 | `CredentialProbeResult`（`types.ts:171-180`）追加 `decidedBy`/`legs`；`CredentialProbeLeg` 复用 `probe-legs` 的 `ProbeLeg` 或就地声明并 re-export（二选一，见 §5.2） | +25 |
| 11 | `src/app/api/admin/providers/[id]/credentials/_shared.ts` | 修改 | 新增 `parseOptionalBody(request)`（空 body → `{}`），与 `airports/_shared.ts` 同款 | +25 |
| 12 | `src/app/api/admin/providers/[id]/credentials/[credentialId]/test/route.ts` | 修改 | 读可选 body `{inference?: boolean}` 并透传；其它行为不变 | +8 |
| 13 | `src/app/api/admin/providers/[id]/credentials/test/route.ts` | 修改 | body 增加 `inference?: boolean`（批量通道） | +4 |
| 14 | `src/components/console/credential-types.ts` | 修改 | 客户端镜像 DTO（`credential-types.ts:208-217` 增 `legs`、`decidedBy`） | +20 |
| 15 | `src/components/console/api/credentials.ts` | 修改 | `normalizeProbeResult`（`135-147`）兼容新字段；新增 `normalizeProbeLeg`（缺字段 → `[]`/`'models'`） | +40 |
| 16 | `src/components/console/credential-test-queue.ts` | 修改 | `QueueProgress`（`39-45`）/`QueueSummary`（`47-54`）增加 `noCredit`；计数在 `settle`（`135-145`）里加，`verdictOf`（`148-151`）保持纯函数 | +15 |
| 17 | `src/components/console/credential-copy.ts` | 修改 | **必须**：`estimateSequentialMinutes`（`139-142`）的每把预算 5 s → 20 s（`v2 修订`，评审记录 C-5，否则确认弹窗会说谎且 `tests/ui/credential-forms.test.tsx:337` 的期望要改）；另加 `NO_CREDIT_TOAST_TITLE` / `CREDIT_UNVERIFIED_BADGE` / `CREDIT_UNVERIFIED_HINT` | +20/−2 |
| 18 | `src/components/console/credential-view.ts` | 修改 | **唯一归属**（`v2 修订`，评审记录 X-1）纯函数 `describeProbeCoverage(latest, credential)` → `verified`/`connectivity`/`unknown`；与 `isInconclusiveCheck`（`68-76`）同文件 | +25 |
| 19 | `src/components/console/providers/TestQueueBanner.tsx` | 修改 | 就地扩展 `describeQueueProgress`（`TestQueueBanner.tsx:19-27`，**不是**新函数）追加 ` · No credit N` | +5 |
| 20 | `src/components/console/providers/CredentialStatus.tsx` | 修改 | `latest` 的入参类型（`33-40` 的 `Pick<…>`）放宽到 `legs`/`decidedBy`；`Credit unverified` 徽标 | +15 |
| 21 | `src/components/console/providers/use-test-runner.ts` | 修改 | 单把检测的 toast 标题（`79-83`）：`exhausted` → `NO_CREDIT_TOAST_TITLE` | +8 |
| 22 | `tests/integration/stub-upstream.mjs` | 修改 | 两个新 Key 前缀分支（§8.2），插在 `checkCredentials`（`174-223`）的 `return true`（`222`）之前 | +30 |
| 23 | `tests/unit/provider-credentials/inference-payload.test.ts` | **新建** | 打分/载荷/判定矩阵/200-错误正文/词表回归 | ~220 |
| 24 | `tests/unit/provider-credentials/inference.test.ts` | **新建** | 腿 B 的 I/O：候选循环、调用上限、**共享 deadline**、脱敏、`EgressError` | ~210 |
| 25 | `tests/unit/provider-credentials/probe-combine.test.ts` | **新建** | §3.4 真值表逐行断言 + 消息合成顺序 | ~130 |
| 26 | `tests/unit/provider-credentials/probe.test.ts` | 修改 | 现有用例显式 `{inference:false}`；`expect` 里补 `exhausted: 0`（`167`、`185`）；新增 4 条两腿用例（§8.1） | +90 |
| 27 | `tests/integration/pool-inference-probe.integration.test.ts` | **新建** | 真 socket + 真 `fetch`：402-only 与 200-错误正文两条端到端 | ~150 |
| 28 | `tests/unit/provider-credentials/{api,patrol,ops-api,model-denied,events}.test.ts` + `tests/ui/{credential-pool-panel,credential-forms,credential-test-queue}.test.*` | 修改 | §8.3 的存量迁移清单（v1 漏了 5 处） | +40 |
| 29 | `README.md` | 修改 | §6.9 表格两行、§6.11「批量检测」段、§6.10 巡检预算、§10 故障排查加一行 | +20/−6 |
| 30 | `.env.example` | 修改 | 5 个新变量（§3.7），带说明与默认值 | +22 |

`v2 修订`（评审记录 F-2）：v1 把 `UpstreamProbe`（在 `probe.ts`）和 `InferenceProbe`（在 `inference.ts`）
都塞给 `probe-combine.ts`，而 `probe.ts` 反过来要 import `combineProbeOutcome` → `probe.ts ↔
probe-combine.ts` 静态循环，`index.ts` 全量 `export *` 会把循环带进 bundle。第 3 行的
`probe-legs.ts` 就是为此下沉的形状模块——仓库里同一个坑已经踩过并这样解决（`egress/subscribe/`
把两种解析器共用的行形状抽成 `node-shape.ts`，见 `.claude-index/index.md:239`）。依赖方向：
`probe-legs`（零依赖）← `inference-payload` / `inference` / `probe-combine` / `probe`。

约束：本轮**不触碰**任何 `src/app/api/v1/**`、`src/lib/proxy.ts`、`src/lib/route-relay.ts`、
`src/lib/egress/**`、`src/lib/db.ts`（无 schema 变更）。改动面只落在"探针"这一条竖切里。

---

## 5. 接口设计

### 5.1 REST（两个端点，均 `withAdmin`，恒夹在同一信封里）

#### 5.1.1 `POST /api/admin/providers/:id/credentials/:credentialId/test`

请求体**可选**（空 body 与 `{}` 等价，绝不允许因此 400 —— 这是对现有控制台调用方的兼容要求）：

```json
{ "inference": false }     // 可选；省略 = 按环境变量决定
```

响应 `200`：

```json
{
  "data": {
    "credential": {
      "id": "cred_...", "label": "batch-01", "maskedKey": "sk-…abcd",
      "health": "exhausted", "availability": "cooling",
      "cooldownUntil": "2026-11-02T09:41:00.000Z",
      "consecutiveFailures": 1, "lastStatus": 402,
      "lastError": "no credit left: chat check failed: 402 Payment Required: {\"error\":…}",
      "lastCheckedAt": "2026-11-02T09:11:00.000Z", "lastCheckLatencyMs": 1180,
      "expiry": "none", "rpmLimit": null
    },
    "result": {
      "ok": false,
      "inconclusive": false,
      "health": "exhausted",
      "status": 402,
      "latencyMs": 1180,
      "message": "upstream reachable: GET /v1/models returned 12 models; no credit left: chat check failed: 402 …",
      "checkedAt": "2026-11-02T09:11:00.000Z",
      "decidedBy": "inference",
      "legs": [
        { "name": "models", "attempted": true, "ok": true, "inconclusive": false,
          "status": 200, "latencyMs": 121, "model": null,
          "message": "upstream reachable: GET /v1/models returned 12 models" },
        { "name": "inference", "attempted": true, "ok": false, "inconclusive": false,
          "status": 402, "latencyMs": 1059, "model": "claude-3-5-haiku-latest",
          "message": "no credit left: chat check failed: 402 Payment Required: …" }
      ]
    }
  }
}
```

错误：`404 credential not found`、`409 a test for this credential is already running`、
`503 no healthy egress node for provider "…"`（既有语义，不变）。

#### 5.1.2 `POST /api/admin/providers/:id/credentials/test`（脚本批量）

请求体在既有基础上只多一个可选字段：

```json
{ "ids": ["cred_a", "cred_b"], "mode": "parallel", "concurrency": 5, "inference": true }
```

响应 `200`：

```json
{
  "data": {
    "results": [
      { "credentialId": "cred_a", "result": { "ok": false, "inconclusive": false,
        "health": "exhausted", "status": 402, "decidedBy": "inference", "legs": [ … ] } }
    ],
    "summary": { "ok": 8, "failed": 4, "inconclusive": 1, "exhausted": 4 }
  }
}
```

`ids` 仍限 1–25（`PROBE_BATCH_IDS_MAX`）、`mode` 仍只有 `sequential|parallel`、`concurrency` 仍 1–10；
`inference` 非布尔值一律忽略（与 `mode` 的宽松校验风格一致）。

### 5.2 DTO

服务端：**腿的形状先落在 `probe-legs.ts`**（§4 第 3 行，零依赖模块，专为避免
`probe.ts ↔ probe-combine.ts` 循环），`types.ts` 再把它接进 `CredentialProbeResult`（`v2 修订`，
评审记录 F-2）：

```ts
// src/lib/provider-credentials/probe-legs.ts  —— 纯类型 + 常量，不 import 任何同目录模块
export type ProbeLegName = 'models' | 'inference';
export type ProbeDecider = ProbeLegName | 'none';
/** Why the inference leg did not run; never a verdict on the key. */
export type InferenceSkipReason = 'models_failed' | 'switch_off' | 'disabled' | 'no_model';

/** One leg of a two-leg probe; `attempted:false` means "not run", never "failed". */
export interface ProbeLeg {
  name: ProbeLegName;
  attempted: boolean;
  ok: boolean;
  inconclusive: boolean;
  status: number | null;
  latencyMs: number | null;
  /** The upstream model id the inference leg called; `null` for the models leg. */
  model: string | null;
  /** Already redacted (see §3.3.6) and clipped to 200 characters. */
  message: string;
}

/** Raw result of one real call, before it is combined with the models leg. */
export interface InferenceProbe extends ProbeLeg {
  name: 'inference';
  truncated: boolean;
}
```

```ts
// src/lib/types.ts（追加，不改既有字段；CredentialProbeLeg/Decider 只是对外别名，
// 控制台与 API 文档沿用带 Credential 前缀的名字）
import type { ProbeDecider, ProbeLeg } from '@/lib/provider-credentials/probe-legs';

export type CredentialProbeDecider = ProbeDecider;
export type CredentialProbeLegName = ProbeLeg['name'];
export type CredentialProbeLeg = ProbeLeg;

export interface CredentialProbeResult {
  ok: boolean;
  inconclusive: boolean;
  health: CredentialHealth;
  status: number | null;
  latencyMs: number;
  message: string;
  checkedAt: string;
  /** Which leg decided the booked verdict (table in §3.4). */
  decidedBy: CredentialProbeDecider;
  /** Server always returns two entries, `models` first. */
  legs: CredentialProbeLeg[];
}
```

控制台（`src/components/console/credential-types.ts:208-217`）逐字段镜像（自建同名接口，
**不** import 服务端模块），`latencyMs`/`checkedAt` 允许 `null`（沿用该文件既有风格）。

**向后兼容**（硬要求，`v2 修订` 明确"服务端恒两段、客户端可空"，评审记录 X-3）：
服务端**永远**返回两条腿；但客户端必须容忍**旧服务端**（没有这两个字段）与**未来的三段**：

- 缺失/非法的 `decidedBy` → `'models'`；
- 缺失/非数组的 `legs` → `[]`；`legs` 里单条不合法就丢弃该条（不抛错）；
- 因此旧断言（`tests/unit/provider-credentials/ops-api.test.ts` 等只比对旧字段的地方）无需改，
  而 `summary` 的深相等断言要补 `exhausted`（§8.3）。

### 5.3 环境变量

见 §3.7 的表格（`.env.example` 与 `env.ts` 必须一一对应；可加一条单测把
`CREDENTIAL_PROBE_INFERENCE|CREDENTIAL_PATROL_INFERENCE|PROBE_INFERENCE_TIMEOUT_MS|
PROBE_MODEL_ANTHROPIC|PROBE_MODEL_OPENAI` 五个名字逐个断言存在于 `.env.example`，
样板照抄 `tests/users-admin-ui/airports-readme-contract.test.ts:54-61` 的写法）。

---

## 6. 数据模型

### 6.1 本轮：**无 schema 变更**

- 不新增表、不新增列、不改索引。`provider_credentials` 的既有列（`health`、`cooldown_until`、
  `last_status`、`last_error`、`last_checked_at`、`last_check_latency_ms`、`consecutive_failures`、
  `patrol_invalid_streak`）承载全部新信息：
  - `health = 'exhausted'` 是"真实调用判欠费"的持久痕迹；
  - `last_error` 里带着合成消息（含 `chat check failed: 402 …`），抽屉里能直接读到；
  - `last_status = 402 / 401 / 429 …` 来自决定结论的那条腿。
- 因此**没有迁移、没有回滚脚本**，`scripts/rotate-encryption-key.mjs` 的 `SEALED_COLUMNS` 也不用动。
- 事件表：`health_changed` 事件照旧由 `bookCredentialOutcome` 写入（`health.ts:322-336`），
  `detail` 是 `last_error` 的同一串（已脱敏、≤200）。

### 6.2 Phase 2（可选，不在本轮验收内）：`providers.probe_model`

若运维反馈"某个 provider 的模型列表完全不可用（空 / 全是 embedding / 全是无权限模型）"，再按下述方式落地
（**现在不写**，只登记口径，避免实施者临时发明列名）：

- `db.ts`：`SCHEMA_DDL` 的 `providers` 增加 `probe_model TEXT`，并在 `ADDITIVE_COLUMNS` 追加
  `{ table: 'providers', column: 'probe_model', definition: 'probe_model TEXT' }`。
- `PATCH /api/admin/providers/[id]`：接受 `probeModel`（字符串 ≤200 或 `null`），校验复用
  `model-catalog.ts` 的 `MODEL_ID_MAX_LENGTH`。
- `ProviderPublic` 增加 `probeModel: string | null`；控制台 `ProviderFormDialog` 增加一个可选输入框。
- `chooseProbeModels` 的兜底来源改成"provider.probe_model ?? env 兜底"。
- 迁移风险：纯 additive，旧库自动补列，无回填。

---

## 7. 控制台变更（英文单语，逐条可核）

`v2 修订`（评审记录 S-1）：本节 5 条都是**呈现层 polish，优先级 P2**，不是 R-1/R-2 的必要条件——
欠费 Key 的结论已经落在 `health='exhausted'`、`last_error`、池计数与池预警上，**现有界面直接就能看见**。
因此：第 1、2、3 条与 WP-4 一起作为"可与主线并行、不阻塞验收"的增量；第 4 条的常量是前三者的依赖，
跟着一起做；第 5 条（抽屉两条腿）为可选。若进度紧张，砍掉本节不影响 §8.4 的任何 AC。

1. **行状态徽标**（`CredentialStatus.tsx`）：当 `latest.decidedBy === 'models'` 且 `legs` 里没有
   `attempted: true` 的 inference 腿时，在状态徽标后追加 `<Badge tone="neutral">Credit unverified</Badge>`，
   `title="The key was not verified with a real call, so its credit is unknown."`。
   判定用纯函数 `describeProbeCoverage()`（**唯一归属 `credential-view.ts`**，与同文件的
   `isInconclusiveCheck`（`68-76`）放一起，便于单测；`v2 修订`：v1 在 §4 里把它同时放进了
   `credential-copy.ts`，评审记录 X-1 已订正）：
   `latest === null` → 由 `isInconclusiveCheck` 的旧逻辑兜底（返回 `'unknown'`）。
   `latencyMs`/`checkedAt` 的镜像字段允许 `null`，不要在这里做非空断言。
2. **批量横幅**（`TestQueueBanner.tsx` + `credential-test-queue.ts`）：
   `QueueProgress`（`39-45`）增加 `noCredit`；计数加在 `QueueRun.settle`（`135-145`）里
   （`verdictOf`（`148-151`）是**已有的私有纯函数**，保持纯，不要让它带副作用）。
   **`describeQueueProgress` 已存在于 `TestQueueBanner.tsx:19-27`**（`v2 修订`）：在**原处**扩展，
   不要新建同名函数；`noCredit > 0` 时追加 ` · No credit N`（保留既有 ` · Inconclusive N`/
   ` · Skipped N`）。注意 `tests/ui/credential-pool-panel.test.tsx:461` 逐字断言了这条串（§8.3）。
3. **单把 toast**（`use-test-runner.ts`）：`result.health === 'exhausted'` 时标题用
   `NO_CREDIT_TOAST_TITLE = 'Key has no credit left'`（tone 仍 `danger`），描述仍是 `result.message`。
   改动点是 `useSingleTest` 的 `toast.push`（`use-test-runner.ts:79-83`）。
4. **文案常量**（`credential-copy.ts`，供组件与测试共用）：
   ```ts
   export const NO_CREDIT_TOAST_TITLE = 'Key has no credit left';
   export const CREDIT_UNVERIFIED_BADGE = 'Credit unverified';
   export const CREDIT_UNVERIFIED_HINT =
     'The key was not verified with a real call, so its credit is unknown.';
   export function describeBatchOutcome(summary: QueueSummary): string;
   // 'Finished: 8 ok · 4 failed (4 out of credit) · 1 inconclusive'
   ```
   同文件还有一处**必须**改（见 §4 第 17 行）：`estimateSequentialMinutes`（`139-142`）按每把 5 s
   估算，腿上 B 之后应改 20 s，否则顺序模式的确认弹窗（`use-test-runner.ts:112` →
   `describeSequentialWarning`）会说谎。
5. **抽屉**（`CredentialDrawer.tsx`）：在既有"上次检查"区域下方渲染两条腿（名字、状态码、延迟、模型、
   消息），标签复用英文：`Connectivity` / `Real call`。`legs` 为空时不渲染该区块（旧服务端兼容）。

无障碍：新徽标与横幅文字都必须是可读文本（不靠颜色），`title`/`sr-only` 双份说明照既有模式
（参考 `ModelsPanel` 的 `Route / aggregate` 徽标做法）。

---

## 8. 测试与验收

### 8.1 单测矩阵（`npx vitest run tests/unit/provider-credentials`）

| 文件 | 用例 | 断言要点 |
|---|---|---|
| `inference-payload.test.ts` | 打分：embedding 被排除 / haiku 优先 / 协议同族优先 / 兜底只在无同族时使用 / 超长 id 丢弃 / 去重 | `chooseProbeModels` 的返回顺序逐元素相等 |
| 同上 | 载荷：两协议请求体字段集合恰为 `{model,max_tokens,messages}`(+`stream`) | `Object.keys(body).sort()` |
| 同上 | `readCompletion`：anthropic `content` / openai `choices` / `error` 正文 / 空 JSON | `answered` 与 `errorMessage` |
| 同上 | 判定矩阵逐行（§3.3.3 的 **20 行**各一条） | `kind`/`decisive`/`answered` |
| 同上 | **200 + 非欠费错误正文**（`{"error":{"message":"model overloaded"}}`）→ `request`、`decisive:false`；**同一正文配 500 → `error`** | 评审记录 C-1、G-2b：`error` 不得来自 200 |
| 同上 | 中文欠费正文 → `exhausted`；`模型无权限` → `model_denied` 且 `decisive:false` | 覆盖 §3.3.4 两个新词表分支 |
| 同上 | **英文词表回归**：`insufficient_quota` / `billing` / `credit balance` / `quota exceeded` 的 429 判定与改造前逐条一致 | 评审记录 X-4：扩词表不能改既有英文分类 |
| `inference.test.ts` | 一次成功：1 次 POST，`attempted:true`，`model` 为第一候选 | `fetchImpl` 调用次数 === 1 |
| 同上 | 候选 1 返回 `model_denied` → 候选 2 成功 → `ok:true`，2 次 POST | 候选顺序 |
| 同上 | 两个候选都 denied → `inconclusive:true`，`kind:'model_denied'`，**不** decisive | 不冤枉 Key |
| 同上 | 400 点名 `max_tokens` → 降级重试 1 次（openai），总 POST ≤ 3 | 第三次载荷含 `max_completion_tokens` |
| 同上 | **共享 deadline**：桩每次 POST 各耗 8 s、`PROBE_INFERENCE_TIMEOUT_MS=15000` → 总耗时 ≤ 16 s 且第 3 次请求**不会**发出 | 评审记录 F-1：预算必须共享，不能叠加 |
| 同上 | 剩余预算 < `MIN_CALL_BUDGET_MS` 一个候选都没发 → `attempted:false, reason:'timeout'`（不记账） | §3.3.5 |
| 同上 | 401/402/429/500 → decisive，`kind` 正确；`Retry-After` 解析进 `verdict.retryAfterMs` | 与 `health.ts` 一致 |
| 同上 | 超时（`TimeoutError`）与网络错误 → `error` + 脱敏文案 | 文案不含 Key 明文 |
| 同上 | `EgressError` → `inconclusive:true`，不 decisive | 节点坏 ≠ Key 坏 |
| 同上 | 无候选模型 → `attempted:true, inconclusive:true, reason:'no_model'`，0 次 POST | 0 次调用 |
| `probe-combine.test.ts` | §3.4 真值表 9 行逐行 | `verdict.kind`/`ok`/`inconclusive`/`decidedBy` |
| 同上 | 消息合成：单腿 / 双腿 / 400 字符截断 | 长度与分隔符 |
| `probe.test.ts`（增量） | 腿 A `invalid` → **只 1 次上游调用**（腿 B 不跑） | 省一次真实调用 |
| 同上 | 腿 A ok + 腿 B `exhausted` → 记账 `health:'exhausted'`、`cooldown ≈ 30 min`、`failureCount` 仍 0（probe 不涨流量计数） | 既有语义 |
| 同上 | 腿 A `404` + 腿 B ok → `ok:true, decidedBy:'inference'`（净增益） | 新增能力 |
| 同上 | `{inference:false}` → `legs[1].attempted === false`，1 次调用 | 回退路径 |
| 同上 | Key 明文不出现在 `result.message`/`legs[].message`/`last_error` | 脱敏 |

### 8.2 集成测试（真 socket，`npx vitest run --config tests/integration/vitest.config.ts`）

桩上游扩展（`tests/integration/stub-upstream.mjs`；`v2 修订`：分支插在 `checkCredentials`（`174-223`）
的 `return true`（`222`）**之前**，v1 写的 `70-73` 其实是 `MODELS` 数组）—— **只对非 `/v1/models`
路径生效**（`MODELS_PATH` 定义在 `38` 行，`request.url` 在 `180` 行已可读）：

```js
// 元数据免费、真实调用欠费——这就是用户描述的现场
if (presented.startsWith('stub-chat-exhausted-')) {
  if (request.url.startsWith(MODELS_PATH)) return true;
  sendJson(response, 402, { type: 'error', error: { type: 'billing_error',
    message: 'Your credit balance is too low to access the API' } });
  return false;
}
// 中转站高频：HTTP 200 + 错误正文（中文欠费）
if (presented.startsWith('stub-chat-error-body-')) {
  if (request.url.startsWith(MODELS_PATH)) return true;
  sendJson(response, 200, { error: { code: 'insufficient_user_quota', message: '用户额度不足，请充值' } });
  return false;
}
```

`tests/integration/pool-inference-probe.integration.test.ts`（新建）用例：

1. 池里放一把 `stub-chat-exhausted-0001`：`probeCredential`（真 `fetch`，不注入 `fetchImpl`）→
   `health:'exhausted'`、`decidedBy:'inference'`；桩上游记录里恰好两条：`GET /v1/models` + `POST /v1/messages`，
   后者 `model` 非空、body 里 `max_tokens === 1`、`messages.length === 1`、**没有** `ar-` 前缀 Key。
2. 池里放一把 `stub-chat-error-body-0001`：HTTP 200 + `用户额度不足` → 同样 `exhausted`（证明 §3.3.4）。
3. 池里放一把正常 Key：两条腿都过，`health:'ok'`，`pool.usable` 不减。
4. 一把 `stub-invalid-…`：腿 A 就 401 → 上游只收到 1 条请求（腿 B 被跳过）。

### 8.3 存量测试迁移（必须先做，否则红一片）

`v2 修订`：v1 的清单漏了 5 处真实断言，实施者会在"改完代码跑测试"时才撞上（评审记录 C-3）。
下面按"红的原因"分类，逐条可勾。

**(a) `probeCredential` / `runProbeBatch` 的调用点要显式关掉腿 B**

- `tests/unit/provider-credentials/probe.test.ts`：`probeCredential` 的 10 个调用点（`69`、`85`、`86`、
  `94`、`96`、`112`、`117`、`122`、`130`、`139`）统一补 `{ inference: false }`（原本已带
  `{ fetchImpl }`，就地加一个字段即可，**没有无参调用**）。
- 同文件的 `runProbeBatch` 调用点（`162-165`、`170-174`、`180-182`）也要补，因为 batch 会把自己的
  options 透传给每一把 Key。
- `tests/unit/provider-credentials/model-denied.test.ts:153`、`events.test.ts:159` 同理。
- `tests/unit/test-helpers.ts` 的 `prepareTestEnv()`（`26-33`）**不加**默认关断（避免新用例漏测），
  改为在 `probe.test.ts` / `patrol.test.ts` / `ops-api.test.ts` 的 `beforeEach` 里显式
  `process.env.CREDENTIAL_PROBE_INFERENCE = 'off'`，需要两腿的用例自己在调用时传 `{inference:true}`。
  这能成立的前提是 `env.ts` **逐调用读** `process.env`（已确认：`env.ts:16-21` 的 `readRaw`，
  没有任何模块级缓存），所以不需要给测试加 mock。

**(b) `summary` 的深相等断言要补 `exhausted`**

- `tests/unit/provider-credentials/probe.test.ts:167` 与 `:185`：`toEqual({ ok, failed, inconclusive })`
  → 补 `exhausted: 0`（或改 `toMatchObject`）。
- `tests/unit/provider-credentials/api.test.ts:247-251`：同上。
- `tests/unit/provider-credentials/ops-api.test.ts` **没有**对 `summary` 的深相等断言
  （`232` 是 `toMatchObject({ checked: 2, failed: 2 })`，`244` 比的是 `stats.data.poolAlerts`）——
  v1 把它列错了，仍然建议全仓 grep 一次 `toEqual({ ok:` 兜底。

**(c) 请求次数断言：腿 A 恒 ok 的桩会让腿 B 必跑，次数翻倍**

- `tests/unit/provider-credentials/patrol.test.ts`：辅助桩 `answering(200)` 返回 `'{"data":[]}'`
  （`22-26`），即腿 A 成功 → 腿 B 会发第二次请求。受影响断言：`88`（3 次）、`100`
  （`PATROL_BATCH`）、`127`（16）、`137`（5）、`243`（4）。两个做法二选一：
  ①在 `beforeEach` 设 `CREDENTIAL_PATROL_INFERENCE=off`，让这些用例回到 1 次/Key（**推荐**，
  v1 的意图就是这个）；②保留默认，把期望值 ×2。`128` 的"峰值 ≤3"不受影响。
- 新增的 AC-12 用例则必须**两种配置各测一次**，否则"巡检开关有没有接上"没人钉。

**(d) 逐字字符串断言**

- `tests/ui/credential-pool-panel.test.tsx:461`：`describeQueueProgress(view())` 期望
  `'OK 9 · Failed 2 · Inconclusive 1 · Remaining 28'`；加了 ` · No credit N` 之后要改成新串
  （并补一条 `noCredit > 0` 的用例）。
- `tests/ui/credential-forms.test.tsx:337-338`：`estimateSequentialMinutes(120) === 10` 与 `(1) === 1`。
  每把预算 5 s → 20 s 后，前者变 `40`；后者仍是 `1`（`Math.max(1, …)`）。**必须与 §4 第 17 行同一次提交改**。

**(e) 不需要动的**

- `tests/integration/pool-failover.integration.test.ts` / `pool-model-denied.integration.test.ts`：
  它们打的是**转发**链路，不受探针改动影响；只需确认桩上游新分支不改变既有前缀的行为。
- `tests/integration/stub-upstream.mjs` 的新分支只对**非** `/v1/models` 路径生效，因此
  `scripts-*`、`gateway-stub` 等复用同一桩的用例不受影响（这也是 §8.2 必须写
  `if (request.url.startsWith(MODELS_PATH)) return true;` 的原因）。

### 8.4 验收标准（AC，逐条可判定）

| # | 判定方式 | 期望 |
|---|---|---|
| AC-1 | 单测：腿 A `200 {"data":[…]} ` + 腿 B `402` | `result.ok===false`、`health==='exhausted'`、`decidedBy==='inference'`、`cooldown_until ≈ now+30min` |
| AC-2 | 单测：腿 A `200` + 腿 B `200 {"choices":[…]}` | `health==='ok'`、`decidedBy==='inference'`、`legs` 两条都 `attempted:true` |
| AC-3 | 单测：腿 A `401` | `fetchImpl` 只被调用 **1** 次；`health==='invalid'` |
| AC-4 | 单测：腿 A `404` + 腿 B `200` | `ok===true`、`decidedBy==='inference'`（今天恒 Inconclusive 的净增益） |
| AC-5 | 单测：腿 A `200` + 无候选模型 | `ok===true`、`legs[1].attempted===false`（或 `reason:'no_model'`）、**没有** 402/记账失败 |
| AC-6 | 单测：腿 B `200 {"error":{"message":"用户额度不足"}}` | `kind==='exhausted'`、`decisive===true` |
| AC-7 | 单测 + 集成：`CREDENTIAL_PROBE_INFERENCE=off` | 每把 Key 恰好 1 次上游调用；`legs[1].attempted===false` |
| AC-8 | 集成（真 socket）：池含 `stub-chat-exhausted-0001` | 桩记录 2 条（`/v1/models` + `/v1/messages`），`health==='exhausted'` |
| AC-9 | 集成：请求体检查 | `max_tokens===1`、`messages` 长度 1、`stream` 不出现在 anthropic 体、无 `ar-` Key 泄漏 |
| AC-10 | 单测：`grep` 型断言 | `result.message` / `legs[].message` / `last_error` / 事件 `detail` 中都不含 Key 明文 |
| AC-11 | 单测：`runProbeBatch` 5 把（3 把 402） | `summary === {ok:1, failed:3, inconclusive:1, exhausted:3}`（顺序无关） |
| AC-12 | 单测：巡检 `CREDENTIAL_PATROL_INFERENCE=off` / `on` | 每 Key 1 次 / 2 次上游调用 |
| AC-13 | 单测：`normalizeProbeResult({...旧字段})` | `decidedBy==='models'`、`legs===[]`，不抛错 |
| AC-14 | 命令 | `npm run typecheck` 与 `npm test` 全绿；`npx vitest run --config tests/integration/vitest.config.ts` 全绿 |
| AC-15 | 人工对读 | README §6.9/§6.10/§6.11 与 `.env.example` 已按 §8.5 更新；`git status` 只出现 §4 列出的文件 |
| AC-16 | 依赖 | `package.json` 无新增依赖（`git diff package.json` 为空） |
| AC-17 | 单测：腿 B **共享 deadline**（桩每次 8 s、预算 15 s） | 总墙钟 ≤ 16 s；`fetchImpl` 调用次数 ≤ 2（评审 F-1） |
| AC-18 | 单测：**200 + 非欠费错误正文** | `kind==='request'`、`decisive===false`、`health` 不变、**无冷却**（评审 C-1） |
| AC-19 | 单测：`result.message`（以及 `legs[].message`）在"腿 A 长预览 + 腿 B 402"时仍**包含** `no credit left` | 评审 C-2：决定结论的那条腿不能被截掉 |
| AC-20 | 契约测试：`CREDENTIAL_PROBE_INFERENCE`、`CREDENTIAL_PATROL_INFERENCE`、`PROBE_INFERENCE_TIMEOUT_MS`、`PROBE_MODEL_ANTHROPIC`、`PROBE_MODEL_OPENAI` 五个名字同时出现在 `.env.example` 与 `src/lib/env.ts`，且 `src/**` 没有第二个文件直接读 `process.env.<它们>` | 照 `tests/users-admin-ui/airports-readme-contract.test.ts:63-85` 的写法（评审 X-5） |
| AC-21 | 单测：已停用（`enabled=0`）的 Key 走默认路径 | `legs[1].attempted===false`、0 次 POST；显式 `{inference:true}` 时才 1 次（评审 C-6） |

### 8.5 文档同步清单（与代码同一次提交）

- `README.md` §6.9 表：`POST …/credentials/<cid>/test` 行改为"单把检测：`GET /v1/models`（5 s）+ 一次
  1 token 真实调用（≤15 s，≤3 次 POST）；真实调用失败即判失败"；`POST …/credentials/test` 行补
  `inference?` 与 `summary.exhausted`。
- `README.md` §6.10 巡检段落：补"腿 B 与 45 s 预算"的两行算术（§3.6 的表：**45 s 内可起跑 6–7 把 /
  一轮 10 把最坏约 67 s / 下一拍会被 `running` 跳过**）与 `CREDENTIAL_PATROL_INFERENCE` 的取舍。
- `README.md` §6.11「批量检测」段：补一句"欠费 Key 会被判 Failed 并标明 No credit"，并把
  "300 把大约 25 分钟"的估算按 `v2 修订` 的口径重算：单把最坏 **20 s**（腿 A 5 s + 腿 B 一根 15 s 总预算），
  顺序模式 ≈ `把数 × 20 s / 60`（300 把 ≈ 100 分钟，500 把 ≈ 2.8 小时），并注明"取决于上游延迟，
  多数上游远快于此；想快点用 At once 或调小 `PROBE_INFERENCE_TIMEOUT_MS`"。
- `README.md` §10 故障排查：新增一行"池里全绿但请求全 402 → 该部署跑了 `CREDENTIAL_PROBE_INFERENCE=off`，
  或上游 `/v1/models` 免检；重新开启后 Test 一次"。
- `.env.example`：5 个变量（§3.7），每个带一行注释与默认值。

---

## 9. 风险与缓解

| # | 风险 | 影响 | 缓解 |
|---|---|---|---|
| K-1 | **误判好 Key**：上游对探针模型返回 400/404（模型下架、参数不认、区域限制） | 一片 Key 被误标红，运维失去信任 | INV-3：只有 `invalid/exhausted/rate_limited/error` 才 decisive；400/404/参数错误 → 换候选 → 不确定；AC-5 钉住 |
| K-2 | **自造限流**：批量 500 把 × 2 次调用撞上游 RPM | 一批 `rate_limited`，冷却 30 s 起 | 控制台并发默认 5、上限 10（既有）；文档写清"顺序模式对上游最友好"；`CREDENTIAL_PROBE_INFERENCE=off` 立即降为一次调用 |
| K-3 | **成本**：每把 Key 多一次真实调用 | `v2 修订`（评审 S-2）：其实是 **≤3 次 POST/把**（2 候选 + 1 降级），输出 token ≤ 3；1000 把一轮 ≈ 3000 次调用 ×（约 10 输入 + 1 输出）token | §1.3 G-2 的硬上限（1 token/POST、≤3 POST、共享 15 s）；成本量级写在 README；不做长 prompt/评测；`CREDENTIAL_PROBE_INFERENCE=off` 归零 |
| K-4 | **延迟翻倍**：单把 5 s → 最坏 20 s | 顺序批量耗时可观 | 横幅已显示进度与可取消；默认并发 5；`PROBE_INFERENCE_TIMEOUT_MS` 可调（它是**总预算**，调小会同时压缩候选数）；`estimateSequentialMinutes` 与 README 同步改（§4 第 17 行、§8.3(d)） |
| K-5 | **巡检覆盖下降**：一轮 10 把变 6–7 把，且这一拍可能跑到 ~60 s、下一拍被 `running` 跳过（≈2 分钟一拍） | "池会不会悄悄烂掉"回答变慢 | 顺延不丢（下一拍优先）；`CREDENTIAL_PATROL_INFERENCE=off` 可换回覆盖；§3.6 表格公开算术，README 同步 |
| K-6 | **200 错误正文的词表误命中**：正文里恰好出现"余额"等词 | 误判 exhausted（冷却 30 min–2 h） | 词表限定 `(余额|额度|…)[^\n]{0,12}(不足|用完|…)` 的双向紧邻模式；且**只在该响应没有任何可用内容时**才据此定罪（§3.3.4 第 2–3 步）；非欠费类错误正文一律 `request`（AC-18） |
| K-7 | **旧客户端**不认识新字段 | 前端崩溃/`undefined` | `normalizeProbeResult` 全部字段兜底（AC-13）；`legs` 为空时抽屉不渲染 |
| K-8 | **一条腿两次记账** | 冷却跳级、事件抖动 | INV-1 + `probe-combine.test.ts` 断言"只调用一次 `recordCredentialOutcome`"（用 spy） |
| K-9 | **`/v1/models` 列表被截断**（`PROBE_MODEL_LIST_MAX=50`） | 便宜模型排在第 51 位之后，可能选中贵模型 | 只影响成本不影响判定；`count` 仍报真实总数；兜底模型兜住"列表不可用" |
| K-10 | **测试环境误触真实网络** | CI 打真上游 | 单测一律注入 `fetchImpl`；集成测试只连 `127.0.0.1` 桩（既有 C-TEST-ISOLATION 约定） |
| K-11 | **对已停用的 Key 花钱**（`v2 修订`，评审 C-6） | 200 把 disabled Key 逐把点一遍 = 200 次真实调用 | §3.5 的成本闸门：只有 `enabled=1` 或调用方显式 `inference:true` 才跑腿 B；AC-21 钉住 |
| K-12 | **腿模块循环依赖**（`v2 修订`，评审 F-2） | `probe.ts ↔ probe-combine.ts` 循环，`index.ts` 的 `export *` 把它带进 bundle，表现为 `undefined is not a function` 或编译警告 | 类型与常量下沉到零依赖的 `probe-legs.ts`；依赖方向单向（§4 末尾） |
| K-13 | **判定矩阵"其它状态码"漏网**（`v2 修订`） | 实现者自创分类，与线上流量出现两套口径（INV-2 破裂） | 未列出的一律走 `classifyCredentialStatus` 兜底（`request`），且 §3.3.3 末尾钉死了判定顺序 |

---

## 10. 实施顺序（工作包）

| WP | 内容 | 依赖 | 预估 |
|---|---|---|---|
| WP-1 | 纯内核：`probe-legs.ts`（新，先落地，§4 第 3 行）+ `inference-payload.ts` + `probe-combine.ts` + `health.ts` 词表扩展 + `env.ts` 访问器 + `types.ts` DTO（含三个新单测） | — | 0.5 天 |
| WP-2 | `inference.ts` 的 I/O 腿（含 §3.3.5 的**共享 deadline**）+ `probe.ts` 两腿编排 + `probe.test.ts` 增量/迁移（§8.3 a/b） | WP-1 | 0.5 天 |
| WP-3 | 两条路由（可选 body、`parseOptionalBody`）+ `patrol.ts` 接入 | WP-2 | 0.25 天 |
| WP-4 | **（P2，可并行、不阻塞验收）** 控制台：DTO 归一、队列 `noCredit`、徽标/横幅/toast 文案；`credential-view` 纯函数测试；**`estimateSequentialMinutes` 5 s → 20 s 必做**（它属于正确性，不属于 polish） | WP-2（可与 WP-3/WP-5 并行） | 0.5 天 |
| WP-5 | 桩上游扩展 + 集成测试 + 存量测试全量跑绿（§8.3 的 5 类，含 `npm run typecheck`） | WP-2/WP-3 | 0.5 天 |
| WP-6 | README + `.env.example` 同步（§8.5）+ AC-20 的契约测试 | WP-3 | 0.25 天 |

提交顺序建议：WP-1 → WP-2（一个可独立评审的"内核 + 编排"提交）→ WP-3+WP-5 → WP-6 →（WP-4 可插在
任意位置，最后落地也不违反任何 AC）。每个 WP 结束都必须 `npm run typecheck && npm test` 绿。

`v2 修订`：WP-4 从"必做的验收前置"降为 P2（评审 S-1）——`health='exhausted'` 与 `last_error` 已经把
结论显示在现有状态列与抽屉里，控制台那 5 项是锦上添花；但 `estimateSequentialMinutes` 的 5 s → 20 s
是**勘误级**改动，必须跟 WP-2 或 WP-3 一起进，否则控制台的时长承诺与实际不符（评审 C-5）。

---

## 11. 回滚

- **软回滚（首选，秒级）**：`CREDENTIAL_PROBE_INFERENCE=off` 重启。行为与今天**逐字节一致**：
  每把 Key 只发一次 `GET /v1/models`，`legs[1].attempted === false`，记账结论来自腿 A。
- **硬回滚**：revert 本功能的提交。因为**没有 schema 变更**，旧代码读新库不会报错
  （`health` 仍是六个合法值之一，`last_error` 只是文本）。
- **数据修补（仅在确曾误判时）**：控制台的 **Reset health**（`POST …/credentials/bulk`
  的 `reset-health`）把 `health='unknown'`、清冷却、清 `patrol_invalid_streak`；已有接口，无需新代码。

---

## 12. 待决问题（每条已给默认答案，实施者按默认走，不必再问）

| # | 问题 | 默认答案 | 理由 |
|---|---|---|---|
| Q-1 | 腿 B 用哪条协议路径？ | `RELAY_PATHS[protocol]`（`/v1/messages` / `/v1/chat/completions`） | 与线上转发完全同路径，路径拼接规则只有一份（`joinUpstreamUrl`） |
| Q-2 | 腿 B 用哪个模型？ | 列表打分前 2 + `PROBE_MODEL_*` 兜底 | §3.3.1；无需运维配置即可工作 |
| Q-3 | 一次探测最多几次真实调用？ | 3（2 候选 + 1 载荷降级），且**共享一条 15 s 总预算**（§3.3.5） | 成本与误判的平衡点；共享预算才能兑现"单把 ≤ 20 s" |
| Q-4 | Provider 的「Test」按钮也改成两腿吗？ | **不**。它回答"上游此刻可达吗"，且其文案被脚本/README 引用 | 缩小爆炸半径；单把/批量/巡检三条入口已覆盖诉求 |
| Q-5 | 巡检默认开腿 B 吗？ | **开**，并给 `CREDENTIAL_PATROL_INFERENCE=off` 退出 | 否则巡检会把欠费 Key 读回 `ok`，等于后台推翻本修复 |
| Q-6 | 200 但正文是错误算失败吗？ | **算**（有错误正文且无可用内容时） | 中转站高频；AC-6 钉住 |
| Q-7 | 中文欠费文案要识别吗？ | **要**（§3.3.4 的词表扩展，同时修复线上流量的 429 误分类） | 本项目用户群大量使用中文中转站 |
| Q-8 | 探针消息内容？ | 固定 `ping`，`max_tokens: 1`，无 `system`/`temperature` | 成本最低、字段最少、误判来源最少 |
| Q-9 | 两条腿的耗时记哪个？ | 墙钟总耗时（`last_check_latency_ms`） | 运维关心"点一下要等多久" |
| Q-10 | 需要新增数据库列吗？ | **不需要**（Phase 2 才考虑 `providers.probe_model`） | 回滚零成本、迁移零风险 |
| Q-11 | 200 但正文是"非欠费类错误"（如 `model overloaded`）怎么办？ | `request` + **不确定**，绝不判 `error` | 评审 C-1、G-2b：`error` 只由状态码/传输层产生，否则误杀好 Key |
| Q-12 | 已停用（`enabled=0`）的 Key 手工点 Test，跑腿 B 吗？ | **默认不跑**；只有调用方显式 `{inference:true}` 才跑 | 评审 C-6：给停用的 Key 花钱没有意义 |
| Q-13 | 腿的公共类型放哪？ | 新文件 `probe-legs.ts`（零依赖），`types.ts` 只做别名 | 评审 F-2：避免 `probe.ts ↔ probe-combine.ts` 循环 |
| Q-14 | 腿 A 的 `count` 语义能动吗？ | **不能**：非数组正文仍返回 `null` | 评审 F-3：动它会改掉既有成功文案与断言 |

---

## 附：本文件与既有文档的关系

- `docs/plans/provider-credential-pool/`（上一代凭证池设计）与
  `docs/plans/airport-egress-pool/`（出网设计）描述的能力**一律不回退**；本文件只在其上追加"腿 B"，
  并复用它们的既有机制（`bookCredentialOutcome`、巡检心跳、出网 `upstreamFetch`、控制台队列）。
- 与 `.claude-index/index.md` 的关系：索引的「凭证池运维（迭代 2）」一节（第 219–233 行）描述的选择热路径、
  巡检与事件时间线，本轮**一条都不改**；实施完成后如需刷新索引，按仓库约定说「regenerate index」，
  不在本文件范围内。

---

## 评审结论（Review Verdict）

**结论：有条件通过（approved with conditions）。**

### 一句话判断

方向是对的，而且抓到了真问题：`GET /v1/models` 是**免费元数据**，欠费 Key 照样回 200，所以"池子全绿、
一把都跑不动"是当前代码的必然结果（`probe.ts:148-197` + `health.ts:128`）。两腿探针 + 纯函数合成 +
零 schema 变更 + 一条开关回退，这套结构本身我认可，评审后可以进入实施。

但 v1 有 **2 条 P0** 必须修掉才能开工，而且两条都不是"风格问题"：

1. **预算自相矛盾（F-1）**：承诺"单把 ≤ 20 s"，实现阶梯却允许 3 次各 15 s 的 POST → 最坏 50 s。
   巡检覆盖、README 估算、控制台时长提示三处都建立在那个 20 s 上，不改就是文档骗人。
2. **200 错误正文的判定没闭合（C-1）**：矩阵只写"按正文关键词"，等于允许 200 正文推出 `error`，
   而 `error` 是 decisive —— 上游把 5xx 包成 200 的中转站会因此**误杀好 Key**（冷却 30 s–5 min），
   直接违反本文件自己的 INV-3，也违背"检测不能冤枉好 Key"这条底线。

两条都已在正文修掉（§3.3.3 拆行 + §3.3.4 四级顺序 + §3.3.5 共享 deadline），并各配了可执行的 AC
（AC-17 / AC-18 / AC-19）。

### 已修复项对照

| 严重度 | 编号 | 状态 | 验证方式 |
|---|---|---|---|
| P0 | F-1 预算自相矛盾 | **已修**：腿 B 一条 15 s 总 deadline，跨 ≤3 次 POST 共享 | AC-17（桩每次 8 s、预算 15 s → ≤16 s、≤2 次请求） |
| P0 | C-1 200 正文可推出 `error` | **已修**：3a 欠费 / 3b 坏 Key / 3c 其余一律 `request`；`error` 只来自 408/5xx/传输层 | AC-18 + §8.1 的"同一正文配 500 → `error`" |
| P1 | F-2 腿类型引发循环依赖 | **已修**：新增零依赖 `probe-legs.ts` | AC-14（`npm run typecheck`）+ 代码评审 |
| P1 | F-3 `readModelList` 改了 `count` 语义 | **已修**：非数组仍返回 `null` | 既有 `probe.test.ts:29` 不变 |
| P1 | C-2 合成消息把"没余额"截掉 | **已修**：决定结论的腿排最前，200/120/300 分段上限 | AC-19 |
| P1 | C-3 存量测试迁移清单漏 5 处 | **已修**：§8.3 按 (a)–(e) 分类逐条列出真实行号 | WP-5 跑全量绿 |
| P1 | C-4 巡检预算口径混淆 | **已修**：拆成"可起跑几把 / 一轮最坏多久"，并写明 45 s 预算不打断在途探针 | AC-12 + README §6.10 |
| P2 | F-4/F-5、C-5、C-6、X-1…X-5、S-1、S-2 | 已就地订正或显式标注为可选 | §0.0 各表「去向」列 |

### 通过条件（实施必须满足）

1. **先落 `probe-legs.ts`，再写别的**：类型与常量的依赖方向必须是单向
   （`probe-legs` ← `inference-payload` / `inference` / `probe-combine` / `probe`）；
   任何 `probe.ts ↔ probe-combine.ts` 的互相 import 都视为不通过。
2. **腿 B 只能有一条 deadline**：任何"每次 POST 各自超时"的实现都视为不通过（AC-17 会红）。
3. **200 正文永不产生 decisive 的 `error`**：AC-18 必须存在且为绿；这是本设计的安全底线。
4. **先做 §8.3 的存量测试迁移（a）(b)，再动 `probe.ts`**：仓库自己的规矩是"修 bug 先写能复现的测试"，
   这里等价于"改公共返回形状先把旧断言改成显式"。`patrol.test.ts` 的次数断言任选 ①/② 但要写注释说明。
5. **`estimateSequentialMinutes` 与 README 的时长数字必须同批改**：5 s → 20 s，
   否则运营手册与确认弹窗会说谎（C-5、§8.5）。
6. **AC-20 的 env 契约测试必须进**：`.env.example` 出现的 5 个新名字都要由 `env.ts` 的惰性访问器读取，
   且 `src/` 里没有第二处直接读 `process.env`——这是本仓库已经用测试钉住的约定，新增变量不能例外。
7. **控制台呈现层（WP-4 的徽标/横幅/toast/抽屉）可以后置**，但一旦做了，
   `normalizeProbeResult` 的向后兼容（AC-13）与逐字字符串测试（§8.3(d)）必须同时更新。
8. **不做的事不要顺手做**：不改 `providers` 的 Test 按钮（Q-4）、不加数据库列（Q-10）、
   不改 `request_logs` 与用量口径、不在 `env.ts` 之外读 `process.env`。

### 附：评审未覆盖的部分

- 本轮只读代码与测试，**没有实际运行** `npm test` / `npm run typecheck`（评审节点不改代码，也无必要
  在 v2 阶段跑基线）。文中的行号是对当前工作副本逐文件核对的结果，若实施前 HEAD 又变了，
  以**行为契约**为准、行号只作导航。
- 三个并行取证子任务都只做只读核对，没有改动任何文件；本节点只改 `spec.md` 一个文件，未触碰源码，
  未执行 `git commit`。

---

## 实施过程发现的方案缺陷（Issues Found During Implementation）

实施节点（WP-1 → WP-6）逐条落地时撞到 7 处设计缺口与 2 处不可达/不精确的验收项。每一条都按"就地修正 + 记录"处理，
**没有一条改变 §3.4 真值表、§8.4 的验收结论或 §1.3 的成本上限**。

| # | 严重度 | 设计里的问题 | 证据 | 实施时的处理 |
|---|---|---|---|---|
| I-1 | P1 | 判定矩阵把 405/501 写成 `request`（非 decisive），但同节又要求"一律走 `classifyCredentialStatus` 的兜底、不要自己重排"——两者不可能同时成立：`health.ts:139` 的 `status >= 500` 让 **501 变成 `error`（decisive）**，一把没有该端点的好 Key 会被冷却 30 s–5 min | §3.3.3「405 / 501」行 vs 同节末段；`health.ts:139` | `classifyProbeAnswer` 在调用通用分类器**之前**单独拦下 405/501 → `request`，并在代码里写明"只有这两个状态码例外，理由是与腿 A 的 `INCONCLUSIVE_STATUSES` 一致"。回归用例：`inference-payload.test.ts`「405 and 501 are unsupported endpoints」 |
| I-2 | P2 | `InferenceSkipReason`（§5.2）只有 4 个值，但 §3.3.5 要求"deadline 耗尽 → `reason:'timeout'`"，矩阵还要求"隧道拨号失败 → 不确定、`attempted:false`" | §5.2 的联合类型 vs §3.3.5/§3.3.6 | 联合类型补 `'timeout'`；隧道失败用 `reason: null`（不谎称是某一种 skip），文案 `chat check skipped: the egress node could not be dialed` |
| I-3 | P2 | `InferenceProbe`（§5.2）只有 `truncated`，但 §3.4 的合成需要腿 B 的 `verdict`，§3.5 需要把"为什么没跑"带到 DTO 上 | §3.4 第 3/6 行 vs §5.2 的接口 | `InferenceProbe` 增加 `reason`；**带 verdict 的版本另起一名 `InferenceOutcome`，落在 `probe-combine.ts`**（原因见 I-4 的修正）。`combineProbeOutcome` 导出 `toLeg()`，只把 §5.2 列出的字段送上线（服务端 DTO 与 §5.2 逐字段一致） |
| I-4 | P1 | §4 第 3 行要求 `probe-legs.ts`"零依赖、不 import 任何同目录模块"，但腿的类型必须带 `CredentialVerdict`（在 `health.ts`）：**照字面加 `import type` 会破环**——`types.ts` 已经 import `probe-legs`，而 `health.ts` 又 import `types.ts`，于是 `types → probe-legs → health → types` 成环，`tests/ui/pages.test.ts` 的"源码图无环"断言当场变红（实施中真的红过） | §4 第 3 行、§5.2；`tests/ui/pages.test.ts`「leaves the whole source graph acyclic」 | `probe-legs.ts` **一个 import 都没有**（连类型也不 import）；`InferenceProbe` 只描述腿本身，带 verdict 的 `InferenceOutcome` 放在 `probe-combine.ts`（它可以合法 import `health`）。依赖仍是单向的：`probe-legs` ← `inference-payload` / `inference` / `probe-combine` ← `probe` |
| I-5 | P1 | **AC-5 / §3.5 第 9 行的 `no_model` 分支在 `probeCredential` 上不可达**：`chooseProbeModels` 总会拿到 `PROBE_MODEL_*` 兜底（`getProbeDefaultModel` 永远不会返回空串），所以"腿 A 200 + 无候选模型"造不出来 | `chooseProbeModels` 的 `usableFallback`；`env.ts` 的 `readRaw`（空串视为未设置） | `InferenceInput` 增加 `fallbackModel?: string \| null`（缺省仍取 `getProbeDefaultModel`），`null` 表示"没有兜底"。AC-5 因此可测：`inference.test.ts`「makes no call at all without a candidate model」0 次 POST + `reason:'no_model'`；合成侧由 `probe-combine.test.ts` 第 9 行覆盖 |
| I-6 | P2 | AC-8/AC-9 要求"桩记录里能看到 `max_tokens === 1`、`messages.length === 1`"，但桩上游在 `checkCredentials` 里就回了 402 / 200-错误正文，**根本没有读请求体**，记录里 `model` 只能是 `null` | `stub-upstream.mjs:174-241`（鉴权先于 `readBody`） | 不为一条断言改写桩的鉴权顺序（会牵动 4 个既有集成套件的时序）。集成测试改证"恰好两次上游调用 + 腿报告了它用的模型 + 没有 `ar-` Key 泄漏 + `stream:false`"；`max_tokens`/`messages` 的精确形状由 `inference-payload.test.ts`（`Object.keys(body).sort()`）与 `inference.test.ts`（首次 POST 的 body）逐字钉住 |
| I-7 | P2 | §7 第 5 条（抽屉渲染两条腿）没有消费方约束，而 §7 整体被标 P2；`describeBatchOutcome`（§7.4）也没有指定渲染位置，容易变成死代码 | §7 开头、§7.4 | 抽屉**本轮不做**（符合 §7 的 P2 定位）。`describeBatchOutcome` 接在队列横幅的"已结束"状态下，所以"4 out of credit"在跑完之后仍留在屏幕上；`credential-pool-panel.test.tsx` 钉住该串 |
| I-8 | P2 | §3.5 把 `skippedInference(...)` 写在 `probe.ts` 的增量里，但它的文案模板由 `probe-combine.ts` 的 `describeInferenceMessage` 决定 | §3.5 vs §3.4 文案表 | `skippedInference` / `describeInferenceMessage` / `toLeg` 都落在 `probe-combine.ts`，`probe.ts` 与 `inference.ts` 各自从它 import；依赖方向仍是单向（`probe-legs` ← `probe-combine` / `inference` ← `probe`），没有循环 |
| I-9 | P2 | §8.3(d) 只点了两处逐字断言，实际还有两处夹具会因为新字段被 `tsc` 判红 | 实施时 `npx tsc --noEmit`：`credential-pool-panel.test.tsx:438`、`credential-test-queue.test.ts:21` | `view()` 补 `noCredit`、`result()` 补 `decidedBy`/`legs`，与 §8.3(d) 同批改 |

**实施与验收的对应关系**（全部实际跑过，不是纸面声明）：

- `npm run typecheck`（`tsc --noEmit`）：0 error。
- `npx vitest run`：138 个文件 / 1963 条用例全绿（含新增 `inference-payload` / `inference` / `probe-combine` 三个单测文件
  与迁移后的存量断言）。
- `npx vitest run --config tests/integration/vitest.config.ts`：全绿（含新增 `pool-inference-probe.integration.test.ts`）。
- AC-17 的"共享 deadline"用 `timeoutMs: 5000` + 每次 1.6 s 的桩实现（2 次调用后剩余 < `MIN_CALL_BUDGET_MS`，第 3 次不发），
  运行耗时约 3.2 s 而不是设计里举例的 16 s——**判据相同**（不会再有第 3 次 POST，总耗时小于预算），只是把用例从"慢 16 秒"
  压到"慢 3 秒"，不影响结论。
- 控制台呈现层（§7）：第 1–4 条已做（徽标 / 横幅 `No credit N` / 单把 toast / 文案常量 + `describeBatchOutcome`），
  第 5 条（抽屉两条腿）按 §7 的 P2 定位**未做**，不影响 §8.4 的任何 AC。
