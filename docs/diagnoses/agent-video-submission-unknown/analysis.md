# 诊断报告：Agent 通过 API 生成 AI 视频失败（`submission_unknown` 死胡同）

| 项 | 值 |
| --- | --- |
| Bug slug | `agent-video-submission-unknown` |
| 现象 | 本机 aragonagent-cli 通过 `skillrouter.net` 生成 5 秒视频，任务提交后立刻 `failed`（`submission_unknown`），Agent 认为「可能已计费，不能重发」而停在原地；人工在【创作室】里重试同一请求却能成功 |
| 影响能力 | `ai_video`（提交阶段）、`ai_image`（同一上游主机）、视频任务轮询、API 凭证池健康 |
| 结论级别 | 已定位到行，根因可复现（传输层探针 100% 稳定复现机制） |
| 生产环境 | 主 `47.84.198.68`（`skillrouter.net`）、备 `47.82.166.177`（DB 快照） |
| 诊断日期 | 2026-11-24 |

---

## 1. 问题描述

用户报告（原文摘录）：

> 网页项目，部署在 https://www.skillrouter.net/console/media 以后，其中的 AI 视频生成，对外暴露的 API，本地 Agent 在使用的时候，无法正确的生成视频，但手工在【创作室】中，生成视频是没问题的。

Agent 日志给出了关键证据（用户提供）：

```
POST /api/v1/media/videos/generations  →  HTTP 202
{"data":{"job":{"id":"988274a2-…","capability":"ai_video","status":"failed","phase":null,
  "model":"doubao-seedance-2-0-mini-260615",
  "error":{"code":"submission_unknown",
           "message":"the submission may or may not have reached the upstream"},
  "asset":null,"createdAt":1795518252536,"finishedAt":1795518252536,"deadlineAt":1795519152536}}}
```

以及 Agent 随后的反应：

```
● 视频任务返回 submission_unknown（可能已到上游也可能没到）。我先轮询两个 job 确认实际状态，不重复提交。
```

客户端**没有**拿到一个"能不能重试"的答案：状态码是 202（"已受理"），但任务已经终态 `failed`；错误码是任务级的 `submission_unknown`，语义是"可能已计费"。按网关自己的文档，Agent 此时唯一正确的动作就是**停下来交给用户**——于是"Agent 生成不了视频"这个用户可见的结论就产生了。

数据库里的客观事实（生产库，`media_jobs` × `request_logs` 关联，见 §8 证据 E2）：

| 时间(UTC+8) | 能力 | 客户端状态 | 网关耗时 | 结果 |
| --- | --- | --- | --- | --- |
| 11-19 17:39:11 | ai_video | 202 | **271 ms** | failed / `submission_unknown` |
| 11-19 17:40:53 | ai_video | 202 | **268 ms** | failed / `submission_unknown` |
| 11-19 17:41:37 | ai_video | 202 | **272 ms** | failed / `submission_unknown` |
| 11-24 19:04:12 | ai_video | 202 | **263 ms** | failed / `submission_unknown` |
| 11-24 19:09:51 | ai_video | 202 | **261 ms** | failed / `submission_unknown` |
| 11-24 19:10:15 | ai_video | 202 | **290 ms** | failed / `submission_unknown` |
| 11-24 19:10:29 | ai_video | 202 | **258 ms** | failed / `submission_unknown` |

`ai_video` 历史总调用 18 次，其中 **7 次在提交阶段就死了（38.9%）**，每次还各消耗 1 个配额单位（`capability_units=1`，见 `admission.ts:31-34` 的 `MAY_BE_BILLED`，`submission_unknown` 不退额度）。

> 关键观察：**所有失败都发生在 250–290 ms**，而成功的提交需要 0.9–16 s。两百多毫秒根本不够把请求发到上游再等回答——这是一个"连接都没连上"的时间尺度，不是一个"上游处理失败"的时间尺度。这条线索直接指向传输层，而不是 Seedance 模型或提示词。

---

## 2. 复现步骤

以下命令可在任意一台装 Python 3.9+ / Node 22 的机器上原样执行。命令里的 `$SR_KEY` 是你的调试 Key（`ar-` 开头的那个，见你的 Key 页面）——**不要把它写进文档或仓库**，导出到环境变量即可：`export SR_KEY=ar-...`（PowerShell：`$env:SR_KEY="ar-..."`）。

### 2.1 端到端：看 Agent 看到的东西（不花钱）

```bash
# 1) Agent 第一步读到的 L2 指南
curl -s -H "Authorization: Bearer $SR_KEY" \
  "https://skillrouter.net/api/v1/capabilities/ai_video/guide?lang=zh-CN"
```

预期（实测输出见 `evidence/guide-ai_video-zh.txt`）：`## 错误处理` 一节只列了 5 个 **HTTP** 错误码，**没有任何任务级错误码**，也没有"202 可能带回一个已经 failed 的任务"这句话。

### 2.2 端到端：提交若干次视频（会消耗配额）

```bash
# 仓库根目录执行；--submits 3 表示连发 3 次，--skip-poll 只测提交阶段
python docs/diagnoses/agent-video-submission-unknown/evidence/repro/repro.py \
  --key "$SR_KEY" --submits 3 --out trace.json
```

`repro.py` 会打印每次提交的 HTTP 码、耗时、`job.status`、`error.code`，并把全部原始响应写进 trace。
本次诊断的实测结果（`evidence/repro/trace-burst1.json`、`trace-burst3.json`）：提交全部成功进入 `queued`，但**单次提交耗时从 2.5 s 漂移到 6.4 s / 16.4 s**，同一时段 guide 从 3.9 s 漂到 11.4 s——这就是坏地址在拖慢整条链路（见 §3.2）。

继续追并发上限（Agent 在失败后反复重试时必然撞到）：

```bash
python docs/diagnoses/agent-video-submission-unknown/evidence/repro/repro.py \
  --key "$SR_KEY" --submits 3 --skip-poll
# 实测：HTTP 429 {"error":{"code":"too_many_jobs","message":"too many jobs are already running; wait for one to finish"}}
#       HTTP 429 {"error":{"code":"too_many_inflight", …}}
```

这两个 429 码**同样没有出现在 guide 的错误处理一节**（见 §3.5）。

### 2.3 传输层：稳定复现机制（推荐给运维/开发，零成本）

三个脚本都在 `evidence/probe/`，需在**路由器主机**上执行（Node 版本与线上一致，`/opt/node22/bin/node`）：

```bash
# ① 每个 A 记录的连通性与抖动 —— 找出"慢地址"
bash address-tcp-repeat.sh 8
# 实测：180.184.47.154  connected=8  mean=736 ms
#       101.126.13.31  connected=8  mean=467 ms
#       101.126.7.76   connected=8  mean=215 ms

# ② 300 行不到的 fetch 探针，重复"全新进程 + 冷连接池"，复现 250 ms 级失败
bash repeat-fresh-process.sh
# 实测（run 1-3，DNS 恰好返回 180.184.47.154）：
#   #1  304 ms FAILED {"message":"fetch failed","cause":{"name":"AggregateError","code":"ETIMEDOUT",
#        "errors":[{"message":"connect ETIMEDOUT 180.184.47.154:443","code":"ETIMEDOUT","syscall":"connect"},
#                   {"message":"connect ENETUNREACH 2406:d440:…:443","code":"ENETUNREACH","syscall":"connect"}]}}
# run 4-6（DNS 换成 101.126.13.31）：全部 HTTP 401，216 ms

# ③ 证明是 Node happy-eyeballs 的 250 ms 窗口在"提前弃用"一个 700 ms 才能连通的地址
node connect-window-probe.mjs 180.184.47.154 443
# 实测：default autoSelectFamilyAttemptTimeout: 250 ms
```

### 2.4 用真实 Agent 复现（用户侧）

把同样的请求交给 aragonagent-cli，让它自己读 guide、自己提交、自己轮询：

```
生成一个5S的AI视频，介绍约克夏小狗
```

在坏地址窗口内（连接池冷、DNS 恰好返回 180.184.47.154）必然得到 §1 中那条 `202 + failed/submission_unknown`；在健康窗口内则成功产出 `asset.url`（本次诊断的实测成功样本：`evidence/repro/job-a7a99cb7-final.json`，2.97 MB mp4）。

---

## 3. 根因分析

### 3.1 证据链（一句话版）

> 上游域名 `ark.cn-beijing.volces.com` 的 DNS 轮转会返回一个**需要约 700 ms 才能建连**的 CDN 地址；同时它还有 AAAA 记录，而本机没有全局 IPv6（立即 `ENETUNREACH`）。Node 20+ 默认开启 happy-eyeballs，`autoSelectFamilyAttemptTimeout = 250 ms`：慢地址在 250 ms 时被弃用，转去试 IPv6，IPv6 立刻失败，于是**整次连接在约 250–340 ms 内以 `ETIMEDOUT`（`syscall=connect`）告终**——请求一个字节都没发出去。路由器把这种"连接阶段"的失败判成 **"可能已经发出去了"**（`networkPhaseOf` 只看错误 code，不看 `syscall`，而 `ETIMEDOUT` 不在"确定未发出"名单里），于是：付费 POST 不做任何重试、视频任务落成终态失败的 `submission_unknown`、配额不退、凭证健康被记成 error、日志里连上游状态码都不留。

### 3.2 传输层事实（可复现）

**① 上游有多个 A 记录，其中一个明显慢**

```
$ bash address-tcp-repeat.sh 8
180.184.47.154  rounds=8  connected=8  failed=0  mean=736 ms
101.126.13.31   rounds=8  connected=8  failed=0  mean=467 ms
101.126.7.76    rounds=8  connected=8  failed=0  mean=215 ms
```

**② 域名同时有 AAAA，而主机没有全局 IPv6**

```
$ ip -brief addr | head
eth0   UP  172.17.50.106/18  fe80::216:3eff:fe06:f8ed/64      # 只有链路本地 v6
$ getent ahostsv6 ark.cn-beijing.volces.com
2406:d440:104:e717:0:ea35:c4f7:6e2
```

**③ Node 的 happy-eyeballs 窗口是 250 ms，慢地址被提前放弃**

```
$ node connect-window-probe.mjs 180.184.47.154 443
default autoSelectFamilyAttemptTimeout: 250 ms
```

因此一次"冷连接"（连接池里没有可复用 socket）会这样走：v4 慢地址 250 ms 还没握完手 → 记 `ETIMEDOUT` → 换 v6 → 立即 `ENETUNREACH` → 无地址可试 → 整体失败。抓到的原始错误（`evidence/probe` 输出，§2.3 ②）：

```json
{"name":"TypeError","message":"fetch failed","cause":{
  "name":"AggregateError","code":"ETIMEDOUT","errors":[
    {"message":"connect ETIMEDOUT 180.184.47.154:443","code":"ETIMEDOUT","errno":-110,"syscall":"connect","address":"180.184.47.154","port":443},
    {"message":"connect ENETUNREACH 2406:d440:…:443","code":"ENETUNREACH","errno":-101,"syscall":"connect"}]}}
```

耗时 254–366 ms，与生产日志的 258 / 261 / 263 / 268 / 271 / 272 / 290 ms **完全同量级**。

**④ 这条路径就是媒体面付费 POST 实际走的路径**

`src/lib/egress/dispatch.ts:56-61`：未绑定机场的出网走全局 `fetch`（undici）：

```ts
const attempt = options.egress ?? DIRECT_ATTEMPT;
...
if (attempt.kind === 'direct') {
  const fetchImpl = options.fetchImpl ?? fetch;
  return fetchImpl(url, { ...init, signal });
}
```

生产库 `capability_provider_egress` 表为空（`evidence/query-media-config.mjs` 输出：`=== capability_provider_egress ===` 无行），即 AI 视频上游走的是直连 → 全局 `fetch` → 上面的失败机制。

**⑤ 为什么"创作室"能成功**：同一条链路、同一个 Key、同一段代码——创作室的提交就是 `src/components/console/api/media.ts:65-70` 调 `POST /media/videos/generations`，最终同样落到 `submitVideo()`。差别只在**时机**：人再点一次时，连接池里可能已经有 warm socket（复用后 216 ms 直接成功），或 DNS 已经轮转回健康地址。本次诊断的实测：连接池冷 + 坏地址 = 必失败（run 1/2/3，共 6 次尝试全部 250–340 ms 失败）；一旦 warm 或轮转（run 4/5/6）= 全部成功。**所以"手工可以、Agent 不行"不是能力差异，是重试策略差异。**

### 3.3 代码根因：把"连接失败"判成"可能已发出"

`src/lib/media/gateway/attempt.ts:124-131`，只有 5 个 code 被认为"确定未发出"：

```ts
/** Network error codes that prove the request never left this machine. */
const NOT_SENT_CODES: ReadonlySet<string> = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH',
]);
```

`src/lib/media/gateway/attempt.ts:133-156`，判定只看 `code`，**不看 `syscall`**，也不看 `AggregateError.errors`：

```ts
function errorCodeOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    const code = (current as { code?: unknown }).code;   // ← 拿到 AggregateError 的 'ETIMEDOUT'
    ...
  }
}

export function networkPhaseOf(error: unknown): 'not_sent' | 'maybe_sent' {
  const code = errorCodeOf(error);
  if (code && (NOT_SENT_CODES.has(code) || isTlsFailure(code))) return 'not_sent';
  return 'maybe_sent';                                   // ← connect ETIMEDOUT 落到这里
}
```

- `src/lib/media/classify.ts:339-345`：`maybe_sent` + 非幂等（付费 POST） → `SUBMISSION_UNKNOWN`。
- `src/lib/media/classify.ts:139`：`SUBMISSION_UNKNOWN` 的 `retry: 'none'`、`kind: 'aborted'` → **不重试、不记账**。
- `src/lib/media/gateway/attempt.ts:13-15`（文件头注释，设计意图明确）："a paid POST that may already have reached the upstream is never retried on another key, another node or another upstream"。这条**对真正未知的情况是正确且必要的**，但它被一个错误的输入喂了一把。

**这个行为是被测试锁定的**（所以这是"设计取舍"，不是笔误）：

`tests/unit/media/gateway/attempt.test.ts:335-337`
```ts
['ECONNRESET', 'maybe_sent'],
['ETIMEDOUT', 'maybe_sent'],
['UND_ERR_BODY_TIMEOUT', 'maybe_sent'],
```

即：`ETIMEDOUT` 无差别算 `maybe_sent`。但 `connect ETIMEDOUT` 与"读完 header 后读 body 超时"是两件完全不同的事——前者**一个字节都没发**。修复必须动这张表，并把 `syscall` 纳入判据（见 §6）。

### 3.4 后果放大（同一条错误判定的四个次生伤害）

| # | 位置 | 后果 | 证据 |
| --- | --- | --- | --- |
| A | `src/app/api/v1/media/videos/generations/route.ts:15-16,29` + `src/lib/media/gateway/submit-video.ts:176-181` | 提交失败被包装成 **202 + 已 failed 的 job**，与"排队中"共用同一状态码，客户端无法从 HTTP 层区分 | `evidence/repro/submit-*.json`、DB 7 行 |
| B | `src/lib/media/gateway/admission.ts:31-34`（`MAY_BE_BILLED` 含 `submission_unknown`）、`admission.ts:44-55` | 明明一个字节都没发，配额照扣不退 | 7 条视频 + 6 条图片调用共消耗 15 单位 |
| C | `src/lib/media/gateway/submit-video.ts:121-141`（`logSubmission` 在 unknown 分支只写 `status:202` + `error:'submission_unknown'`，丢弃 `CapabilityRequestError.upstreamStatus` 与 message） | **本次排查最痛的地方**：日志里既没有上游状态码，也没有具体错误（`ETIMEDOUT 180.184.47.154:443`），只能靠事后跑探针反推 | `media_jobs.error_message` 是固定文案；`request_logs.error` 只有分类名 |
| D | `src/lib/media/classify.ts:136`（`TIMEOUT` 的 `kind:'error'`）+ `src/lib/media/credentials/booking.ts:174` + `src/lib/provider-credentials/health.ts:195-197`（`'error'` 是凭证失败） | 轮询（幂等 GET）遇到同一个坏地址 → 判 `maybe_sent` → `TIMEOUT` → **记账到 API Key 的 health**，把 CDN 的锅扣在客户密钥头上，触发冷却 | `capability_events` 中 13 次 `ok→error` / `error→ok` 抖动，`detail` 全是 "the upstream did not answer in time"，`actor=system:traffic` |
| E | `src/lib/media/view.ts:190-203`（`JobDto` 只有 `error:{code,message}`） | 客户端拿不到任何"可不可以重试"的机器可读信息 | — |

### 3.5 "监察者 Agent"（引导/加持层）为什么帮不上忙

这是用户第二个诉求的核心。责任链完全在代码里：

1. **注入层的能力词表里没有"任务级错误码"**
   `src/lib/media/types.ts:146-156` 定义了 6 个任务级码（`submission_unknown` / `upstream_generation_failed` / `upstream_task_expired` / `local_deadline_exceeded` / `asset_download_failed` / `invalid_provider_response`），但注入层的正则词表只有 28 个 HTTP 码：
   `src/lib/media/types.ts:381-410`（`MEDIA_ERROR_CODES`，不含任何 job 码）
   `src/lib/agent/capability/failure.ts:72`
   ```ts
   const CODE_PATTERN = new RegExp(`"code"\\s*:\\s*"(${MEDIA_ERROR_CODES.join('|')})"`);
   ```
   于是 `"code":"submission_unknown"` **匹配不上**，`classifyMediaFailure()`（`failure.ts:119-135`）返回 `null`。

2. **没有分类 → 没有动作 → 没有任何注入**
   `src/lib/agent/capability/plan.ts:757-781`：`planContinuation()` 首行就是
   ```ts
   const failure = !muted && config.capability.failureRecovery.enabled
     ? classifyMediaFailure(conv) : null;
   const reacted = failure ? planFailureResponse(...) : null;
   if (reacted) return reacted;
   ```
   `failure` 为 `null` → 既不 `recover`、也不 `wait`、也不 `escalate`、也不 `terminal`；`FAILURE_ACTIONS`（`failure.ts:36-65`）是 `Record<MediaErrorCode, …>`，**类型上就装不下 job 码**。

3. **L2 guide 只说 HTTP 错误，不说任务错误**
   `src/lib/agent/capability/guide.ts:50-57` 的 `ERROR_LINES` 只有 5 行（quota / rate_limited / timeout / content_rejected / authentication / disabled）；`src/lib/agent/capability/catalog.ts:61-64` 的 video `resultLine` 只说"轮询直到 succeeded 或 failed"。
   → 即使 Agent 老老实实读了 guide，也学不到"202 回来就可能已经 failed""`submission_unknown` 时该做什么""资产 URL 在哪里、怎么下载"。

4. **相反，文档明确指示 Agent 放弃**
   `src/i18n/messages/zh-CN/docs.ts:225-228`：
   > 生成请求发送后超时、断线、502/504 或 submission_unknown 不盲目重发，可能已计费；保留请求/任务信息，需要再次付费操作时交用户决定。
   `src/i18n/messages/zh-CN/docs.ts:324`（`docs.job.unknown`）：
   > 保留 id，可能已提交并计费，停止轮询此失败任务。

   **这两句在"真的可能已计费"时是对的**。问题在于本次的失败根本不可能计费（`syscall=connect`）。网关把"确定没发"说成了"可能发了"，再自己教 Agent "别重试"——一个闭环的自证失败。

5. **两个高频 429 码不在任何提示里**
   `too_many_inflight` / `too_many_jobs`（`admission.ts:21-28`）在 guide 的错误处理一节、在 `FAILURE_ACTIONS` 里都存在（动作是 `wait`），但 guide 不写、卡片不写。Agent 失败重试时撞到 429 会当成"又一个失败"，而不是"等 10 秒"。

一句话：**"监察者"不是没写，是它的词表里没有本次错误的词。**

### 3.6 次生问题：GBK 乱码提示词被静默接受并计费

用户日志第 173–178 行：Agent 第一次在 `cmd.exe` 里内联中文 JSON，网关落库的 `params.prompt` 是乱码（`һֻ���ÿɰ���Լ���Ĺ���Ȯ…`），而这次提交**成功生成了一条 5 秒视频**（DB: `c49aaad3-…` `succeeded`）。也就是说：

- Agent 花了 1 个配额单位、上游花了算力，产出一段"提示词是乱码"的视频；
- 网关没有对 body 做 UTF-8 合法性检查，也不提示"请用 `--data-binary @file` 提交中文"；
- 事后 Agent 自己发现乱码、重发，又撞上 §3.2 的坏地址窗口 → 正是那一串 `submission_unknown`。

这不是本次致命根因，但它显著放大了本次事故（一次无效生成 + 三次无效提交），也完全属于"让 Agent 用得更顺"的范围。

---

## 4. 影响面

| 面向 | 影响 |
| --- | --- |
| 受影响功能 | `ai_video` 提交（38.9% 失败率实测）、`ai_image`（同一 ARK 主机，实测 6 次 `submission_unknown` + 客户端 502）、所有异步任务的**轮询**（同一坏地址会打断 poll，`deadlineAt` 预算被吃掉）、图片/视频/TTS 全链路的延迟 |
| 受影响用户 | 全部走 API 的调用方；**Agent 类调用方受害最重**（因为文档要求它在 `submission_unknown` 时停手，人不会停）；管理员会被"凭证 health 抖动"误导去查 Key |
| 资损/额度 | 每次"确定没发出"的失败仍扣 1 单位：视频 7 单位、图片 8 单位（生产库统计），且不退款 |
| 可观测性 | `request_logs` 丢失上游状态与具体错误，`media_jobs.error_message` 是固定文案 → 任何类似事故都**无法从数据上定位**，这次是靠现场探针反推的 |
| 不是问题的地方 | 提示词长度/字段/编码合规性、额度与档位闸门、任务轮询与下载、资产入库、鉴权、指南接口可用性（均已在本次实测中走通：成功样本 `job-a7a99cb7` 产出 2.97 MB mp4） |

**结论：不是"AI 视频生成坏了"，而是"一次连接失败被误判成计费未知，并被产品化成死胡同"。**

---

## 5. 候选修复方案

| 方案 | 做法 | 侵入性 | 风险 | 工作量 | 解决什么 |
| --- | --- | --- | --- | --- | --- |
| **F1 判据修正**（推荐，底层必修） | `networkPhaseOf()` 检查 cause 链的 `syscall` 与 `AggregateError.errors`：`syscall ∈ {connect, lookup}` 或全部子错误都是连接阶段失败 ⇒ `not_sent`；仅"发出后读超时"保留 `maybe_sent`。同步改 `tests/unit/media/gateway/attempt.test.ts:325-345` 的表（拆成 `connect ETIMEDOUT → not_sent`、`socket ETIMEDOUT → maybe_sent`） | 小（1 文件 + 1 测试） | 极低：只会把"确定没发"的那一类从 unknown 里挪出来，真正的未知仍然不重试 | 0.5 人日 | 让"没发出"回到可重试轨道；顺带修掉凭证 health 污染（`not_sent` 是 `kind:'aborted'`，不记账） |
| **F2 连接策略**（推荐，直接消除诱因） | 付费媒体调用的 `autoSelectFamilyAttemptTimeout` 从 250 ms 提到 1500 ms（或对该路径关掉 happy-eyeballs、自己按地址顺序重试）；同时让 `ENETUNREACH` 的 v6 分支不参与"整体失败"的判定 | 中：需要给 `upstreamFetch` 增加"连接策略"选项并接到 `attempt.ts` | 低-中：连接变慢一些（最坏 +1.3 s）——但付费媒体调用本来就要 1–16 s | 1–2 人日 | 700 ms 才连通的地址不再被误杀；轮询延迟回落 |
| **F3 提交可恢复**（推荐，产品面必修） | `not_sent` 的付费 POST 允许**同一上游重试一次**（新 `RetryKind`，如 `'again'`），并在 `JobDto` 增加 `retryable: true|false` + `retryAfterMs`；`MAY_BE_BILLED` 不再包含"可证明未发出"的情形（退额度） | 中：动 `attempt.ts`/`submit-video.ts`/`view.ts`/`admission.ts` | 中：必须严格只对"未发出"放行，否则双计费；需要 contract test | 2–3 人日 | Agent 不再拿到死胡同；额度不再白扣 |
| **F4 监察者词表扩容**（推荐，用户第二诉求） | 把 `JOB_ERROR_CODES` 纳入注入词表；`FAILURE_ACTIONS` 扩展为 `MediaErrorCode ∪ JobErrorCode`；为 6 个 job 码各写一条动作与一句提示；guide 的 `ERROR_LINES` 增补 job 码、`too_many_inflight/jobs`、以及"202 可能已 failed""资产在同源受保护路径、需带同一 Auth 下载" | 小-中：`failure.ts` / `catalog.ts` / `guide.ts` + 快照测试 | 低：纯提示文本 + 分类表，有预算上限与 golden 测试保护 | 1–2 人日 | Agent 拿到"下一步做什么"而不是"停手" |
| **F5 可观测性** | `submit-video.ts:121-141` 的 unknown 分支把分类 message（含 `syscall`/地址）写进 `request_logs.error`（或新增列）；`media_jobs.error_message` 保留固定文案但加 `error_detail` | 小 | 低（注意脱敏：地址不是密钥；`redactPreview` 已有） | 0.5 人日 | 下次同类事故 5 分钟定位，不用跑探针 |
| **F6 运维侧兜底**（非代码） | 给媒体上游绑定一个稳定的机场/出网节点（`capability_provider_egress`，表为空即直连）；或在 `/etc/hosts` 固定健康地址（脆弱，不推荐长期） | 无 | 低，但引入依赖 | 0.5 人日 | 绕开坏 CDN 地址 |

---

## 6. 推荐修复

### 6.1 推荐组合

**F1 + F2 + F3 修"能不能生成"，F4 + F5 修"Agent 会不会用、出事能不能查"，F6 作为止血。**

理由：

1. **F1 是根因级正确性修复**，改动最小、风险最低，且能顺带解决凭证 health 抖动（轮询超时不再诬陷 Key）。它必须先把"未发出"这件事说对，F3 才有安全的放行依据。
   仅做 F1 时的可见变化（供验收参考）：`not_sent` 走 `classifyNetworkError` 的 `unreachable` 分支（`classify.ts:340-342`），于是视频提交**不再**产出"202 + 已 failed 的 `submission_unknown`"，而是明确的 502 `unreachable`（"the provider could not be reached; try again later"），配额不再扣、凭证不再被记账。注意 `retry` 仍是 `'provider'`，而媒体上游只有一个 provider，所以**路由器自身仍不会重试**——这就是为什么 F2/F3 必须一起做。
2. **F2 才是"让 38.9% 变成 ~0"的那一刀**：慢地址本身是可达的（736 ms 能连上），是 250 ms 的窗口杀掉了它。只做 F1 时，坏地址窗口内的重试仍可能连着撞同一个地址（实测 run 1/2/3 同进程连续两次都是 250 ms 失败），所以要同时把连接窗口放宽，让"慢但能用"的地址真正被用上。
3. **F3 是产品契约层**：即使再出现别的"未发出"失败（DNS、TLS、跨洋抖动），Agent 也应该拿到 `retryable:true` 与"重试一次"的许可，而不是被文档教育成"停手"。放行条件严格限定为"可证明未发出"，双计费风险可控。
4. **F4 是用户明确点名的"监察者"改造**，且成本低、收益面广（不只为这一次 bug）。
5. **F5 保证下次不靠猜**：本次最大教训是"日志里连上游状态码都没有"。

### 6.2 落地要点（给实施节点的精确锚点）

| # | 文件 | 具体改动 |
| --- | --- | --- |
| 1 | `src/lib/media/gateway/attempt.ts:133-156` | `errorCodeOf` → 新增 `failurePhaseOf(error)`：扫描 cause 链 + `AggregateError.errors`，只要出现 `syscall === 'connect' \| 'lookup'`，或所有子错误都是 `NOT_SENT_CODES`/TLS 类，即 `not_sent`；`ETIMEDOUT` 单独出现（无 connect 语义）仍 `maybe_sent` |
| 2 | `tests/unit/media/gateway/attempt.test.ts:325-345` | 把 `['ETIMEDOUT','maybe_sent']` 拆成两条：`connect ETIMEDOUT → not_sent`、`socket ETIMEDOUT → maybe_sent`；补一条真实 `AggregateError`（v4 ETIMEDOUT + v6 ENETUNREACH）的用例 |
| 3 | `src/lib/media/gateway/attempt.ts:438-440,443-488` | `canHaveBeenBilled` / `failedCall` 之后新增"未发出 ⇒ 同一上游重试一次"的判定（新 `RetryKind`），并对 `idempotent:false` 限定**只重试一次、只换连接不换凭据** |
| 4 | `src/lib/egress/dispatch.ts:56-61` | 直连分支支持连接策略参数（`connectDeadlineMs` / `autoSelectFamily`），由媒体面付费调用传入 1500 ms |
| 5 | `src/lib/media/gateway/submit-video.ts:121-141`、`224-258` | unknown 分支记录真实分类信息（`syscall` + 目标地址 + 失败阶段）到 `request_logs.error`/新列；`error_message` 保持既有文案以兼容 |
| 6 | `src/lib/media/gateway/admission.ts:31-34` | `MAY_BE_BILLED` 改由"分类是否可证明未发出"驱动：`not_sent` 退额度，真未知不退 |
| 7 | `src/lib/media/view.ts:190-203` | `JobDto` 增加 `retryable`（bool）与可选 `retryAfterMs`，来源仅限服务端判定，绝不由客户端推断 |
| 8 | `src/lib/agent/capability/failure.ts:36-135` | 词表并集 `MediaErrorCode ∪ JobErrorCode`；`submission_unknown` → `recover`（当且仅当 `retryable`）、`upstream_task_expired`/`local_deadline_exceeded` → `escalate`（可直接重提）、`asset_download_failed` → `recover`（只重试下载）、`upstream_generation_failed` → `escalate`（改提示词） |
| 9 | `src/lib/agent/capability/catalog.ts:57-70`、`guide.ts:50-57` | video 的 `resultLine` 增补"202 可能带回已 failed 的任务，先看 `job.error.code`"；`ERROR_LINES` 增补 6 个 job 码 + `too_many_inflight`/`too_many_jobs`（都附 `Retry-After` 的说法） |
| 10 | `src/i18n/messages/{zh-CN,en}/docs.ts:225-228,324` | 把"不盲目重发"改成条件句：**"`submission_unknown` 且响应里 `retryable:true` 时可重试一次；否则不要重发"**（与第 7 项配套，避免旧文案与新行为打架） |
| 11 | `tests/unit/agent/capability/failure.test.ts`、`tests/unit/media/gateway/video.test.ts` | 补 job 码分类、`retryable`、未发出重试一次的用例；`guide`/`card` 有 golden/预算测试，注意字符上限 |

### 6.3 验收标准（供后续节点复用）

1. 在坏地址窗口内（`connect-window-probe` 可见慢地址）连续提交视频 **10 次，0 次** 返回"已 failed 的 `submission_unknown`"；要么 `queued`，要么 `retryable:true` 且明确可重试。
2. `submission_unknown` 且 `retryable:false` 时，`capability_units` 不扣（或按同样条件退款）。
3. 一次"连接阶段失败"不产生 `capability_events` 的 `health_changed` 记录。
4. `request_logs` 能读到失败阶段（`connect`/`read`）与目标地址。
5. Agent 侧：`aragonagent-cli` 走同一任务，日志里应出现一条明确的"可重试/不可重试 + 下一步"提示，不再以"我不重复提交"结束。

---

## 7. 风险与未验证项（诚实标注）

- **坏地址是外部因素**：`180.184.47.154` 的慢/丢包会不会自愈、是否只影响阿里云新加坡 → 火山北京这条路径，本次只能确认"当前可观测如此"，无法确认成因（CDN 侧策略/运营商丢包）。修复应把它当成必然会发生的外部抖动来设计，而不是期望它消失。
- **`autoSelectFamilyAttemptTimeout` 与 undici 的交互**：本次通过 `net.connect` 与真实 `fetch` 两条路径都观察到了 250 ms 级的 `ETIMEDOUT`，但"250 ms 窗口 + 竞争地址失败 ⇒ 整体立刻失败"这一精确路径是依据 Node 22 的行为与抓到的 AggregateError 推断的；F2 实施后应复跑 `repeat-fresh-process.sh` 验证窗口确实被放宽。
- **F3 的双计费风险**：只在"可证明未发出"时放行，是本方案的红线。任何"猜"的判定都不能放行。
- **备份库的时点**：`47.82.166.177` 的 DB 是 21:11 的快照，本次实时实验产生的行只在主库 `47.84.198.68` 上（已在 §8 列出查询脚本，两个库都可跑）。
- **未做的事**：本次为诊断节点，未改动任何业务代码；未 `git commit`；未在线上重启服务；所有数据库访问均为 `readOnly` 句柄。

---

## 8. 证据与脚本索引

全部位于 `docs/diagnoses/agent-video-submission-unknown/`：

| 文件 | 用途 |
| --- | --- |
| `evidence/query-media-jobs.mjs` | 只读导出最近 `media_jobs` / `request_logs` / `capability_events`（E2 数据来源） |
| `evidence/query-media-config.mjs` | 只读导出 `capability_providers` / `capability_credentials` / `capability_provider_egress`（证明"直连、单 Key"） |
| `evidence/submission-unknown-summary.mjs` | 汇总 7 次视频提交失败、6 次图片失败、13 次凭证 health 抖动 |
| `evidence/guide-ai_video-zh.txt` | Agent 实际读到的 L2 指南原文（错误处理一节只有 5 个 HTTP 码） |
| `evidence/repro/repro.py` + `video_body.json` | 端到端复现器（提交 + 轮询 + trace），零依赖 |
| `evidence/repro/trace-burst1.json`、`trace-burst2.json`、`trace-burst3.json` | 实测 trace：429 `too_many_jobs` / `too_many_inflight`；提交延迟 2.5 s → 16.4 s 漂移 |
| `evidence/repro/submit-1.json`、`submit-2-while-running.json`、`job-a7a99cb7-final.json`、`job-5c9387f3-final.json` | 成功路径样本（`asset.url`、2.97 MB mp4），证明链路本身可用 |
| `evidence/probe/upstream-keepalive-probe.mjs` | 冷/热连接对比，第一次发现 255 ms 级 `fetch failed` |
| `evidence/probe/upstream-failure-detail.mjs` | 打印完整 cause 链（`ETIMEDOUT` + `syscall:connect` + `ENETUNREACH` 并存） |
| `evidence/probe/upstream-address-probe.mjs` | 逐地址连通性（A/AAAA） |
| `evidence/probe/address-tcp-check.sh` / `address-tcp-repeat.sh` | 逐地址 TCP 连通的成功率与均值（736 ms vs 215 ms） |
| `evidence/probe/connect-window-probe.mjs` | 证明 `autoSelectFamilyAttemptTimeout` = 250 ms |
| `evidence/probe/repeat-fresh-process.sh` | 6 次全新进程复现：3 次全败（坏地址）、3 次全成（好地址） |

复现环境：主库主机 `47.84.198.68`（Ubuntu 24.04 / Node v22.23.4 / next 15.5.28），客户端为本机 Windows + Python 3.11 + curl。

---

## 9. 评审补强：证据链闭合、反例排除与引用更正

> 本节由评审节点追加。§1–§8 的结论被复核为**成立**，但有 7 处引用偏差、5 处证据缺口、2 条结构性缺陷需要补进来，否则实施节点会照着一份"差一点就对"的清单去改代码。

### 9.1 代码执行链逐跳复核（静态可验证，非推测）

付费 POST 的一次连接失败，从抛错到落库**只有这一条路**，逐跳如下（全部在当前源码中逐行核对过）：

| # | 文件:行 | 发生什么 |
| --- | --- | --- |
| 1 | `src/lib/media/gateway/attempt.ts:324-334` | `tryCredential` 调 `sendOnce`，异常进 `failedCall(ctx, {target, error, secret})` |
| 2 | `src/lib/media/gateway/attempt.ts:438-440` | `canHaveBeenBilled()` 只看 `error.requestSent`——**这是 `EgressError` 才有的字段**，全局 `fetch` 抛的 `TypeError` 不是 `EgressError` |
| 3 | `src/lib/egress/attempts.ts:57-67` | `sendThroughPlan` 的 `catch`：`if (!(error instanceof EgressError)) throw error;`（第 63 行）→ **原始 `TypeError` 原样穿透**，没有被包装、也没有被记节点失败 |
| 4 | `src/lib/egress/binding.ts:492-498` | 没有机场绑定时 `resolveEgressPlan` 直接返回 `{mode:'direct', attemptAt: () => ({kind:'direct'})}` |
| 5 | `src/lib/egress/dispatch.ts:56-61` | 直连分支 `fetchImpl(url, {...init, signal})`——就是 Node 内置 undici 的全局 `fetch` |
| 6 | `attempt.ts:443-457` | `failedCall` 三个前置分支全部不命中（非 `EgressEngineError`、非 `EgressError`、非 `CapabilityRequestError`）→ 落到第 459 行 |
| 7 | `attempt.ts:459-467` | `classifyCapabilityOutcome({... networkPhase: networkPhaseOf(error) ...})` —— **根因判据的唯一入口** |
| 8 | `attempt.ts:133-141` | `errorCodeOf`：`TypeError`（无 `code`）→ `current = error.cause`（undici 的 `AggregateError`）→ 取其 `code` = `'ETIMEDOUT'`，**第一个命中的 code 就返回，`errors[]` 与 `syscall` 从未被看过** |
| 9 | `attempt.ts:152-156` | `ETIMEDOUT` 不在 `NOT_SENT_CODES`（125-131）、不匹配 `isTlsFailure`（144-146）→ `'maybe_sent'` |
| 10 | `src/lib/media/classify.ts:339-345` | `maybe_sent` + `idempotent:false`（`submit-video.ts:170` 显式传 `false`）→ `SUBMISSION_UNKNOWN` |
| 11 | `classify.ts:139` | `SUBMISSION_UNKNOWN = { failure:'submission_unknown', retry:'none', kind:'aborted' }` → `NEXT_BY_RETRY.none = 'stop'`（`attempt.ts:113-118`） |
| 12 | `attempt.ts:530` | `step.next === 'stop'` → `shouldStop = true` → `runAttempts` 在第 569-572 行直接抛出，**没有第二个 provider 被尝试** |
| 13 | `src/lib/media/gateway/submit-video.ts:177-179` | `failure === 'submission_unknown'` → `recordUnknownSubmission` |
| 14 | `submit-video.ts:234-254` | `insertFailedJob(errorCode:'submission_unknown', errorMessage:'…may or may not…')` + `logSubmission({note:'submission_unknown'})` → 路由 `ok(..., 202)`（`videos/generations/route.ts:29`） |

**结论：§3.1 的一句话根因不是推断，而是一条闭合的、可静态验证的调用链。这条审计通过。**

### 9.2 原报告漏用的三条「机器可判别证据」

这三条能把"这是传输层问题"从"时间尺度像"升级成"数据上可判别"，建议在实施时直接用作回归断言：

1. **`upstreamStatus` 为空 ⇒ 失败不是上游返回的 502/504。**
   `attempt.ts:475-486` 构造 `CapabilityRequestError` 时只传了 `attempts / providerId / credentialId`，**没有 `upstreamStatus`**（对比：真正的 HTTP 应答失败在 `attempt.ts:375-386` 会传 `upstreamStatus: response.status`）。
   → 7 条 `submission_unknown` 里若有任何一条是"上游真的回了 502/504"，它必然带 `upstreamStatus`。**这条现在没被记录，所以修 F5 时应把这个字段一起落库**，它就是"传输层 vs 网关层"的判别位。

2. **每次凭据尝试只有一个网络尝试。**
   直连计划的 `attemptAt()` 恒返回 `{kind:'direct'}`（`binding.ts:496`），而 `TypeError` 在 `attempts.ts:63` 就穿透了 `sendThroughPlan` 的重试 `for` 循环——所以**连"换个地址再试"这件事都不存在**。这与 §3.2 ④"paid POST 不走机场"叠加，说明慢地址窗口内没有任何逃生路径。

3. **`latency_ms` 的口径确认了 271 ms 的含义。**
   `logSubmission` 的 `latencyMs = (request.now ?? Date.now)() - context.startedAt`（`submit-video.ts:130`），而 `startedAt` 取在 `admit()` 之后（`submit-video.ts:156`）。所以 258–290 ms **包含了 admission、取帧、以及整个连接尝试**——能在这个窗口内结束，唯一可能是"连接阶段就死了"。

### 9.3 两条结构性缺陷（原报告未发现，直接影响修复方案）

**缺陷 1：`hasOtherNodes` 从未被接线，`'node'` 是死路径。**
`ClassifyInput` 定义了 `hasOtherNodes`（`classify.ts:315`），`classifyNetworkError` 用它决定失败后是换节点还是换上游（`classify.ts:341`）。但唯一的调用方 `failedCall` 在 `attempt.ts:459-467` 传参时**没有传 `hasOtherNodes`** → 恒为 `undefined` → 永远返回 `retry:'provider'`。
→ 后果：即使媒体上游绑了机场池、即使失败被正确判成 `unreachable`，路由器也只会去找"下一个 provider 行"，不会换节点。**这是 F1 落地时必须一起修的一行**，否则验收标准 §6.3-1 达不到。

**缺陷 2：直连路径与机场路径对同一次"连不上"的判定完全相反。**

| 路径 | 抛出的错误 | 判定位置 | 结果 |
| --- | --- | --- | --- |
| 直连（当前生产） | `TypeError`（undici） | `attempt.ts:459-467` → `networkPhaseOf` | `maybe_sent` → `submission_unknown` → **不重试、不退款** |
| 机场/节点 | `EgressError`（`requestSent=false`） | `attempt.ts:452-454` → `canHaveBeenBilled` 为假 | 换下一个节点重试 → **重试、不冤枉凭据** |

同一个"TCP 连不上"，走了两条语义相反的判断。这意味着：

- **F6（绑机场）单独上线不会改变 `submission_unknown` 的产生条件**——它只是换了一条"本来就会正确处理连接失败"的路径。原报告把 F6 描述成"绕开坏 CDN 地址"，是低估了它的价值（它其实顺带绕开了错误的判据）；但也高估了它（它并不能直接证明 F1 可以不做）。
- **F1 的正确目标不是"新发明一套判据"，而是"让直连路径的判据与 dialer 路径对齐"**。这句话可以直接当实现验收口径：两条路径对同一种失败必须给出同一个 `(failure, retry)`。

### 9.4 happy-eyeballs 250 ms 的独立复核（不依赖未落盘的探针输出）

§3.2 ③ 引用的探针输出在仓库里**没有落盘**（见 §9.6），所以评审在本机用一行命令独立复核了这条前提：

```
$ node -e "const net=require('net');console.log(process.version,
    net.getDefaultAutoSelectFamily(), net.getDefaultAutoSelectFamilyAttemptTimeout(),
    typeof net.setDefaultAutoSelectFamilyAttemptTimeout)"
v22.18.0 true 250 function

$ node -e "const net=require('net');net.setDefaultAutoSelectFamilyAttemptTimeout(1500);
    console.log(net.getDefaultAutoSelectFamilyAttemptTimeout())"
1500
```

三件事被坐实：

1. **250 ms 是 Node 22 的运行时默认值，`autoSelectFamily` 默认开启**——不需要相信任何脚本输出。
2. **`net.setDefaultAutoSelectFamilyAttemptTimeout` 存在、可写、可读回**（`1500` 生效）。这直接决定了 F2 的可行实现方式（见 §10.3）。
3. 线上没有用环境变量覆盖它：`deploy/ha/aragon-router.service` 的 `[Service]` 只设了 `NODE_ENV / PORT / HOSTNAME / PATH`，**没有 `NODE_OPTIONS`**，所以生产跑的就是默认 250 ms。

同时必须补一个**原报告没说准的机理约束**：Node 的 happy-eyeballs 只有在"**名单里没有任何地址能连上**"时才抛 `AggregateError`。抓到的聚合错误只有 **2 条子错误**（1 个 v4 `ETIMEDOUT` + 1 个 v6 `ENETUNREACH`），这反过来证明：

> **那一次 DNS 解析只返回了 1 个 A 记录，而它恰好是慢地址。** 如果 3 个 A 记录同时返回，250 ms 窗口只会放弃慢的那个，`101.126.7.76`（215 ms）就会赢——这正是"手工能成、Agent 不能成"的另一半解释（时机而非能力）。

这条约束有两个用处：一是让 §3.1 的"DNS 轮转"从"可能"变成"有证据"；二是它给了 F2 的收益上限——**窗口放宽到 1500 ms 后，即使 DNS 只返回慢地址，736 ms 也能连上，失败面直接归零**。

### 9.5 反例排除（原报告缺失的一节）

| 替代解释 | 能否解释"258–290 ms + `submission_unknown` + 手工能成" | 排除依据 |
| --- | --- | --- |
| 上游真的返回了 502/504 | 不能 | 那会带 `upstreamStatus`（`attempt.ts:375-386`），且耗时是秒级；网络分支不设该字段（`attempt.ts:475-486`） |
| 客户端（Agent/curl）中途断开 | 不能 | `signal?.aborted` 会走 `abortedFailure`（`attempt.ts:448-449`），且**不会**写入 `media_jobs` 行；现象里 job 行是写了且是 `failed` |
| 凭据全部不可用/被冷却 | 不能 | 会给 `no_credential` / `upstream_misconfigured`，且 admission 之后就失败，不产生 job 行 |
| 额度/档位/并发闸门 | 不能 | 那些是 `MediaError`（429/403），不会产出 `submission_unknown`；`trace-burst2.json` 里 429 的 `code` 明确是 `too_many_jobs` |
| 参数不合法（模型/时长/比例） | 不能 | 400 `invalid_request`；日志里 `params.promptChars:181/118` 与 `duration/resolution/aspectRatio` 都正常入库，说明已过校验与 admission |
| GBK 乱码提示词 | 不是致命原因，但是放大器 | §3.6 结论正确：它浪费了 1 单位并造出"重发"动机，然后把 Agent 推进了 §3.2 的坏地址窗口 |
| 上游任务真的生成失败 | 不能 | 那种失败发生在**轮询阶段**（`upstream_generation_failed`），而本次 7 条全部死在**提交阶段**（`finishedAt === createdAt`，见 §1 的响应快照） |

**没有找到第二种能同时解释"时间尺度 + 错误码 + 手工可成"的机制。根因唯一。**

### 9.6 证据完整性缺口（诚实标注，必须补落盘）

评审逐份打开了 `docs/diagnoses/agent-video-submission-unknown/` 下全部 20 个文件，结论是：**脚本齐全，运行输出几乎全部缺席**。

| 证据 | 状态 | 影响 |
| --- | --- | --- |
| `evidence/repro/trace-burst{1,2,3}.json`、`submit-1.json`、`submit-2-while-running.json`、`job-*-final.json` | ✅ 真实响应快照 | 可用 |
| `evidence/probe/address-tcp-repeat.sh`、`connect-window-probe.mjs`、`repeat-fresh-process.sh`、`upstream-failure-detail.mjs` | ⚠️ 只有脚本，**没有一份落盘输出** | 正文的 `736/467/215 ms`、`304 ms FAILED {…}`、`216 ms 401`、`default autoSelectFamilyAttemptTimeout: 250 ms` **只能自证** |
| DB 证据 E2（7 条 258–290 ms、13 次 health 抖动、15 单位） | ⚠️ 只有查询脚本，无落盘结果 | 无法离线复核，必须重跑并需要生产库只读凭据 |
| `evidence/probe/repeat-fresh-process.sh:7` | ⚠️ 用的是 `/tmp/upstream-failure-detail.mjs` | **证据树无法自证**：重跑依赖一份不在仓库里的临时副本 |
| `evidence/guide-ai_video_zh.txt` | ⚠️ 2055 B，而 trace 记录 guide 体是 `2027 B`；文件内中文标题目录已损坏（`## ״̬`） | "Agent 实际读到的原文"是**经 GBK 往返损坏**后的快照；结论（无 job 级错误码）仍成立，但不能再当逐字引用 |
| §2.2 的 "提交全部成功进入 queued，耗时从 2.5 s 漂移" | ❌ 与快照不符 | `trace-burst1.json` 是 `13.328 s(202) + 5.844 s(429) + 6.25 s(429)`；`trace-burst2.json` 只有一条 `429 too_many_jobs 5.547 s`；`trace-burst3.json` 是 `16.438 s / 6.406 s`。"2.5 s" 在任何文件里都不存在 |

**顺带把一组被浪费的强证据补进 §3.2**：成功提交要 `13.3 / 16.4 / 6.4 s`，同一时段的 `guide` 要 `8.3 / 11.4 / 6.6 s`，而一次健康的 TCP connect 只要 `215 ms`、一次新 TLS 约 `650 ms`。**8 秒到 16 秒的 `guide`（一个只读的短文本接口）本身就是"新连接代价被放大到秒级"的独立证据**，比"漂移"这个说法有力得多。

**补落盘要求**（给实施/运维节点的验收项，不阻塞本评审结论）：
1. 四个探针各跑一次，输出重定向到 `evidence/probe/out-<name>.txt` 并入库；
2. `repeat-fresh-process.sh` 的 `PROBE=` 改成 `$(dirname "$0")/upstream-failure-detail.mjs`；
3. `query-media-jobs.mjs` 的输出固化到 `evidence/db-media-jobs.txt`；
4. guide 快照改用 `curl --compressed -o` 直接落盘，不经控制台回显。

### 9.7 引用更正表（实施节点请按右列行号改）

| § / 位置 | 原文引用 | 实际 |
| --- | --- | --- |
| §3.3、§6.2-1 | `attempt.ts:133-156` 是"判定" | `133-141` 是 `errorCodeOf`，`144-146` 是 `isTlsFailure`（**它也参与判定**：TLS 类 → `not_sent`），`152-156` 才是 `networkPhaseOf`。说"只看 code、不看 syscall"对，但别忘了 TLS 分支存在 |
| §3.3、§6.2-2 | `NOT_SENT_CODES`（`124-131`） | 注释在 124，`const` 在 **125-131**（5 个 code，正确） |
| §3.5-1、§6.2-8 | `MEDIA_ERROR_CODES`（`types.ts:381-410`）"不含任何 job 码" | **错**：`invalid_provider_response` 同时出现在 `MEDIA_ERROR_CODES:405` 与 `JOB_ERROR_CODES:153`。注入层正则**能**匹配这一个 job 码（动作 `wait`，`failure.ts:51`）。其余 5 个确实匹配不上——结论不变，但 F4 实现时**不要重复加这个成员** |
| §3.5-1 | `failure.ts:72` 的 `CODE_PATTERN` 引用形式 | 实际是模板字符串：``new RegExp(`"code"\\s*:\\s*"(${MEDIA_ERROR_CODES.join('\|')})"`)``；原引用多出一个 `)` 且转义形态不对，语义相同但作为逐字引用不成立 |
| §3.5-2 | `plan.ts:757-781`"首行就是 failure 判定" | `757` 是函数签名，签名后还有 6 行前置；failure 判定在 **766-768**。整函数范围 757-781 覆盖正确 |
| §3.6 | `catalog.ts:61-64` | `resultLine` 实际是 **61-63**（64 是 `rules`） |
| §3.5-3 | `guide.ts:50-57`"只有 5 行（quota / rate_limited / timeout / content_rejected / authentication / disabled）" | 5 **行**、6 **个码**（`upstream_rate_limited` 与 `upstream_timeout` 同一行，第 52 行）。正文 §2.1/§8 的"只有 5 个 HTTP 错误码"应改为"5 行 / 6 个码" |
| §3.4-D | `booking.ts:174` + `health.ts:195-197` | ✔ 准确（`isCredentialFailure('error') === true` → 记在凭据头上） |
| §3.4-A、§3.4-C | `route.ts:15-16,29`、`submit-video.ts:121-141`、`224-258` | ✔ 准确 |
| §3.5-5 | "`too_many_inflight/jobs` … 都附 `Retry-After` 的说法" | `DENIAL_SPECS` 提供 `retryAfterSeconds`，但**没有核实客户端是否真收到 `Retry-After` 头**；提示语应写"按响应的 `Retry-After` 等待"，不要写死秒数 |

---

## 评审结论

### 一、根因证据审计：通过（引用细节按 §9.7 更正，结论不动）

**1. 被引用的代码确实在失败路径上。** §9.1 的 14 跳全部在当前源码中逐行成立；这不是"可能相关"，而是唯一通路。
**2. 被引用的证据确实能解释现象。** 258–290 ms 与探针的 254–366 ms 同量级；`latency_ms` 的口径（§9.2-3）证明这个尺度只能容下连接失败；成功样本 `job-a7a99cb7`（2.97 MB mp4）证明链路本身可用。
**3. 反例已排除。** §9.5 逐条排除了 6 种替代解释（另有 1 种是放大器而非原因），没有第二种能同时解释"时间尺度 + 错误码 + 手工可成"。
**4. 结论正确但表述需修正 3 处：** ①`MEDIA_ERROR_CODES` 并非"不含任何 job 码"（`invalid_provider_response` 两边都有）；②`isTlsFailure` 也参与判定；③"DNS 轮转"要收紧为"**那一次解析只返回 1 条 A 记录**，而它恰是慢地址"（依据：聚合错误只有 2 条子错误，见 §9.4）。

**新增的、原报告没有的两条结构性发现**（§9.3）必须并入根因：`hasOtherNodes` 从未接线（`node` 重试是死路径），以及**直连路径与机场路径对"连不上"给出相反判定**。后者是本次 bug 的**结构性成因**——不是判据写错了一个 code，而是同一件事在两条路径上有两套语义。

### 二、候选修复审计

| 方案 | 判断 | 必须收紧或改正 |
| --- | --- | --- |
| **F1** 判据修正 | ✅ 方向正确、最小、风险最低 | ①**`ETIMEDOUT` 本身绝不能进 `NOT_SENT_CODES`**（否则"读完 header 后读 body 超时"变 `not_sent`，付费后重试 = 双计费）。必须先扫 `errors[]` + `syscall`，再让 `ETIMEDOUT` 单独出现时仍为 `maybe_sent`；②补 `UND_ERR_CONNECT_TIMEOUT`（undici 的连接超时）→ `not_sent`；`UND_ERR_HEADERS_TIMEOUT`/`UND_ERR_BODY_TIMEOUT` 保持 `maybe_sent`；③补 `syscall ∈ {connect, lookup, getaddrinfo}`；④**顺手接上 `hasOtherNodes`**（`attempt.ts:459-467`），否则 `node` 分支永远是死代码；⑤测试影响面是 **8 个文件**（见下），不是 2 个 |
| **F2** 连接策略 | ✅ 是"把 38.9% 打到 0"的那一刀，但**原报告的落地方式不可行，必须改** | 直连分支用的是**全局 `fetch`（Node 内置 undici）**：①undici 的 connector **不暴露** `autoSelectFamilyAttemptTimeout`，给 `upstreamFetch` 加参数只会得到一个被忽略的字段；②本项目**没有 `undici` 依赖**（`package.json` 只有 next/react/clsx/lucide/tailwind-merge，`require('undici/package.json')` 直接失败）。→ 改为**进程级一次设置**：`net.setDefaultAutoSelectFamilyAttemptTimeout(1500)`（已实测可写可读回）放在已有的 `src/instrumentation.ts` `register()` 的 nodejs 分支里；③"让 `ENETUNREACH` 的 v6 分支不参与整体失败"**应删除**：那是 Node 的聚合语义，窗口放宽后 v4 会在 736 ms 连上、v6 自动被弃，动它只能靠自定义 connector，收益为 0 |
| **F3** 提交可恢复 | ⚠️ 方向对，但**重点对象选错了** | ①F1 之后 `not_sent` 会变成 502 `unreachable`，**根本不会写 job 行** → 挂在 `JobDto` 上的 `retryable` 将**恒为 false**，是个装饰品；真正需要 `retryable` 的是**同步错误信封**（`submission_unknown` 剩下来的两种来源都是真未知，永远 false；`unreachable` 才是 true）；②重试必须在 `tryCredential` 内部"同上游同凭据重发一次"，**不能**新增 `RetryKind` 让 `tryProvider` 循环——那个循环是"换凭据"，等于在另一把 Key 上再花一次钱，风险等级完全不同；③不要为了退额度拆掉 `isRefundableFailure` 的 `signal?.aborted` 前置（`admission.ts:49`），那是防"发完就断线白嫖"的闸门 |
| **F4** 监察者词表 | ⚠️ 方向对、成本低，但**有 4 个错映射会害了 Agent** | ①`submission_unknown → recover` 危险：`retryable` 缺失时必须默认 **terminal/escalate + "停手交用户"**，只有 `retryable === true` 才 recover；②`local_deadline_exceeded → escalate（可直接重提）` 也危险：`worker.ts:110` 是在 `deadline_at` 之后才判它，**上游任务可能仍在跑**，话术必须是"先 GET 一次确认终态"；③`asset_download_failed → recover（只重试下载）` **没有端点**：路由只有 `GET /media/jobs/{id}`、`POST /media/jobs/{id}/cancel`、`GET /media/assets/{id}`，worker 的下载失败是终态（`worker.ts:302/306`）→ 要么新增一个免费幂等的 `retry-download`，要么改成 escalate + 说明"需重新提交（付费）"；④往 `ERROR_LINES` 硬塞 8 行会触发 `renderGuide` 的**尾部截断**（`guide.ts:108-112`，上限 `CAPABILITY_LIMITS.guideMaxBytes = 6144`，当前约 2.0 KB），被丢掉的正是 `limits`（models/duration/aspectRatios/promptMaxChars）——那是 Agent 生成合法请求必需的。job 码只加在 `isAsync` 能力的 guide 里，且一句带过 |
| **F5** 可观测性 | ✅ 性价比最高 | ①**不要往 `request_logs.error` 塞长文本**：该列是分类码（UI 过滤、`failureLogFields` 契约、文档错误码表都依赖它），塞进去会破坏可枚举性；正确做法是走既有的增量列机制：`src/lib/media/schema.ts:221-252` 的 `MEDIA_ADDITIVE_COLUMNS` 增加 `request_logs.error_detail TEXT`（`db.ts` 已有幂等 ALTER 通路）；②`media_jobs.error_message` 保持固定文案（UI 有 `jobErrorKey` 映射与 golden 测试），靠 `job_id` 关联即可；③**顺带把 `upstreamStatus` 落进去**（§9.2-1），它是"传输层 vs 网关层"的判别位；④新增列要同步 README 的 `request_logs` 29 列说明与 `.claude-index` |
| **F6** 运维兜底 | ✅ 可做，但定位要改 | 单独上线**不会**改变 `submission_unknown` 的产生条件（§9.3 缺陷 2）；它的真实价值是"把媒体面挪到一条本来就会正确处理连接失败的路径上"。因此 F6 **不能替代 F1**，只能作为 F1+F2 之后的加固 |

**测试影响面（原报告只列了 2 个文件，实际 8 个，必须一起改）：**
`tests/unit/media/gateway/attempt.test.ts:324-341`（判据表）、`tests/unit/media/gateway/video.test.ts:324-355`（`a_connection_reset` 那条断言 202+failed+不退款，F1 后会变成 502+退款）、`tests/unit/media/gateway/invariants/verdict-rows.ts:369-384, 536-552`（"unit is not refunded: submission_unknown" 矩阵行）、`tests/unit/media/gateway/units.test.ts:308`、`tests/integration/media-resilience.integration.test.ts:341-346`、`tests/unit/media/classify.test.ts:512, 617`、`tests/unit/media/api/error-mapping.test.ts:210`、`tests/unit/media/logging.test.ts:297, 318`。

**一个必须承认的对外契约变更：** F1 之后，坏地址窗口内的视频提交从 `202 + 已 failed 的 job` 变成 `502 + {code:'upstream_unavailable'}`。这会同时影响 `videos/generations/route.ts` 的返回值集合、guide 里"提交一定返回 202"的表述、`docs.errors.*` 文案、以及 README/API 示例。**原报告只提了 i18n 的 `docs.ts`，这不够。**

### 三、最终推荐修复（唯一）

> **第一批 = F1′ + F2′ + F5，作为一次交付（一个 PR）。F1′ 与 F2′ 的定义按上表收紧；F2′ 的实现方式改为进程级设置。**
> **第二批 = F3′ + F4′（按上表收紧），单独一个 PR，不与止血混在一起。**

**F1′（判据对齐，约 0.5 人日）** — 唯一入口 `src/lib/media/gateway/attempt.ts:152-156`：

```
networkPhaseOf(error):
  遍历 error 链（含 cause，深度 ≤4）：
    1) 若某层是 AggregateError/有 errors[]：只要能找到一条子错误的 syscall ∈ {connect, lookup, getaddrinfo}
       或 code ∈ NOT_SENT_CODES ∪ TLS 类 ∪ {UND_ERR_CONNECT_TIMEOUT}  → not_sent
       （安全前提：Node 只有在"所有地址都失败"时才抛 AggregateError，所以"有一处连不上"等价于"一处都没连上"）
    2) 单层：syscall ∈ {connect, lookup, getaddrinfo} → not_sent
              code ∈ NOT_SENT_CODES ∪ TLS 类 ∪ {UND_ERR_CONNECT_TIMEOUT} → not_sent
  其余（含单独出现的 ETIMEDOUT、ECONNRESET、UND_ERR_*_TIMEOUT）→ maybe_sent
```
并且 `failedCall` 的 `classifyCapabilityOutcome(...)` 补传 `hasOtherNodes`（`attempt.ts:459-467`）。
**为什么它必须第一批：** 它同时止住 4 个次生伤害——7 单位白扣、13 次凭证 health 抖动、日志丢上游状态、以及"把没发出说成可能已计费再教 Agent 别重试"的自证闭环。
**为什么它单独不够：** 失败从 `202+failed` 变成 `502 unreachable`，用户**仍然拿不到视频**（`retry:'provider'` 而媒体上游只有 1 个候选，`runAttempts` 不会重试）。

**F2′（进程级连接窗口，约 0.2 人日）** — 唯一入口 `src/instrumentation.ts` 的 `register()` nodejs 分支：

```ts
const net = await import('node:net');
// A paid media call takes 1-16 s; a CDN address that needs 700 ms to connect must not be
// abandoned at Node's 250 ms happy-eyeballs window (see docs/diagnoses/agent-video-submission-unknown).
net.setDefaultAutoSelectFamilyAttemptTimeout(1500);
```
**为什么它才是"把 38.9% 打成 0"的那一刀：** 慢地址本身是可达的（736 ms 就能连上），是 250 ms 的窗口杀掉了它；窗口放宽后连"DNS 只返回慢地址"这一半也不需要靠运气（§9.4）。
**为什么不给 `upstreamFetch` 加参数：** 直连分支是全局 `fetch`（Node 内置 undici），没有这个可编程面；项目也没有 `undici` 依赖。加参数是无效改动。
**已知代价：** 全局生效（LLM 转发切换地址也会等到 1500 ms），但 relay 的超时是 600 s 级，差异只在"多地址竞速"时出现，可接受；若要精确到调用，唯一干净的路是给媒体上游绑机场（F6）。

**F5′（可观测性，约 0.5 人日）** — `MEDIA_ADDITIVE_COLUMNS` 增 `request_logs.error_detail TEXT`；`logMediaRequest` 写入 `summarise()` 后的 message（已过 `redactPreview`，不含密钥）**与 `upstreamStatus`**；`media_jobs.error_message` 不动。
**为什么必须同批：** 本次排查最痛的地方就是"日志里连 `ETIMEDOUT 180.184.47.154:443` 都没有"，下次同类事故不该再靠现场跑探针反推。

**第二批（F3′/F4′）为什么可以等：** 它们改的是产品契约与提示层（`retryable` 的落点在**错误信封**而非 `JobDto`；`submission_unknown` 默认 terminal；`local_deadline_exceeded` 不许"直接重提"；`asset_download_failed` 先补端点或改 escalate）。这批一上，`202+failed` 的二次出现才真正无害——但前提是 F1′+F2′ 已经把"确定没发出"从死胡同里救出来。

### 四、验收（替身 §6.3，可执行）

1. **判据**：新增单测——`connect ETIMEDOUT`（含 `syscall:'connect'` 与真实 `AggregateError`(v4 ETIMEDOUT + v6 ENETUNREACH)）、`UND_ERR_CONNECT_TIMEOUT` → `not_sent`；`socket ETIMEDOUT`（无 syscall）、`UND_ERR_BODY_TIMEOUT`、`ECONNRESET` → `maybe_sent`。**`attempt.test.ts:336` 现有那一行 `['ETIMEDOUT','maybe_sent']` 必须拆成两条，不能删。**
2. **连接窗口**：进程启动后 `net.getDefaultAutoSelectFamilyAttemptTimeout() === 1500`（一个 startup 单测即可，无需网络）。
3. **端到端**：坏地址窗口内连续提交视频 10 次，**0 次**返回"已 failed 的 `submission_unknown`"；结果只能是 `queued`，或 `502 upstream_unavailable + retryable:true`（若 F3′ 已上）。
4. **额度与凭据**：一次连接阶段失败**不产生** `capability_events` 的 `health_changed`；配额单位退回（`capability_units` 记为 0）。
5. **可观测**：`request_logs.error_detail` 能读到 `connect ETIMEDOUT <ip>:443`，`upstreamStatus` 为 NULL（正是"没拿到 HTTP 应答"的证明）。
6. **Agent 侧**：`aragonagent-cli` 走同一任务，日志里出现一条明确的"可重试/不可重试 + 下一步"，不再以"我不重复提交"结束。

### 五、遗留项（不属于本节点）

- §9.6 的证据落盘 4 项；§9.7 的引用更正 7 条；批次外的 F3′/F4′ 收紧条件与 8 个测试文件。
- 未做的事：本节点**只修改了 `analysis.md`**，未改任何业务代码，未 `git commit`，未触碰线上服务。

---

## 实施过程发现的方案缺陷

> 本节由实施节点追加。第一批（F1′ + F2′ + F5′）已按 §评审结论·三 落地；以下 4 条是把方案变成代码时才暴露出来的偏差，均已在本节点的实现中改正，但后续节点（尤其是第二批 F3′/F4′）必须知道。

### 缺陷 1：F5′ 只加一列不足以"下次五分钟定位"——错误句子本身也不存在

§6.2-5 与 F5′ 只说"把 `summarise()` 后的 message 写进 `error_detail`"。实施时发现：网络失败走到 `failedCall` 时，`message` 取的是 `error.message`，而 undici 抛的只是一个 `TypeError('fetch failed')`——真正的 `connect ETIMEDOUT 180.184.47.154:443` 在 `error.cause` 与 `cause.errors[]` 里，**从来没被取出来过**。也就是说，照原文实现，新列里只会存下 `no HTTP answer: fetch failed`，验收标准 5（能读到地址）依然不达标。

**改正**：`src/lib/media/gateway/attempt.ts` 增加 `describeTransportError(error)`：沿 cause 链（深度 ≤4）收集每一层的 message，遇到 `errors[]` 时改用各子错误的 message（happy-eyeballs 每个地址一条），拼成 `fetch failed: connect ETIMEDOUT 180.184.47.154:443 | connect ENETUNREACH 2406:…`。这条句子随后才经过既有的 `summarise()`（脱敏 + 300 字截断）进入 `CapabilityRequestError.message`，`error_detail` 再从那里取。**顺序很重要：先描述、再脱敏。**

### 缺陷 2：`error_detail` 不能无条件加状态前缀，会与分类器的句子重复

F5′ 的措辞是"写入 message 与 `upstreamStatus`"。直接拼 `HTTP <status>: <message>` 会得到 `HTTP 502: HTTP 502: the request may or may not have reached the upstream`——因为 `classify.ts` 的 `describeAnswer()` 在**有 HTTP 应答**时已经用 `HTTP <status>:` 开头了。

**改正**：`failureDetailField()` 只在 `upstreamStatus === null`（没有应答）时补前缀 `no HTTP answer: `，有应答时原样返回 message。判别位仍然存在，且不重复。

### 缺陷 3：F2′ 需要一个可测的接缝，否则验收标准 2 无法自动验证

F2′ 要求"进程启动后 `getDefaultAutoSelectFamilyAttemptTimeout() === 1500`"。但这条设置写在 `register()` 的 `NEXT_RUNTIME === 'nodejs'` 分支里，直接调用 `register()` 会连带启动凭证巡检、媒体调度器、计费拍与 Agent 维护拍——单测里不可接受（定时器不停、会写库）。

**改正**：把设置本身抽成 `export async function applyConnectWindow()`（仍在 `register()` 里作为 nodejs 分支的第一句被 await），单测只调它，并断言 1500；`register()` 的其余副作用不进入测试。`node:net` 依旧是**函数内动态 import**，Edge 编译看不到它（这是原文件头注释里那条 500 错误的教训，必须保留）。

### 缺陷 4：给 `request_logs` 末尾加列时，DDL 注释只能写一行

这是本节点唯一一次把测试跑成红色、且与缺陷 1–3 无关的硬故障。`tests/unit/media/schema.test.ts` 用"把新列从新库上 `DROP COLUMN`"的方式模拟旧库，而 SQLite 的 `ALTER TABLE … DROP COLUMN` 在**被删的列是最后一列、且它前面有多行 `--` 注释**时会失败：

```
Error: error in table request_logs after drop column: incomplete input
```

（对照试验：同行注释、无注释、以及"注释 + 该列不在最后"三种写法都能通过；只有"两行注释 + 该列在最后"失败。）本节点最初的 DDL 注释写了两行，于是 `buildLegacyDatabase()` 中途抛错、留下未关闭的句柄，`afterEach` 的 `rmSync` 再报 `EBUSY`，一次性带红 5 个迁移测试。

**改正**：`src/lib/db.ts` 里 `error_detail` 的注释压成一行。**后续任何"在表尾追加列"的改动都要守这条**，否则迁移测试会以一个完全无关的错误信息失败。

### 顺带记录的三条实现事实（非缺陷）

1. **`hasOtherNodes` 的口径**：实施时取 `target.plan.summary.nodes > 1`（计划里还有第二个可用节点），而不是"计划模式是 airport"。`node` 重试在 `NEXT_BY_RETRY` 里映射到 `'credential'`，即"换下一个凭据 → `attemptAt` 给出下一个节点"，正是 `attempt.ts` 文件头注释里写的那条设计，不需要新增 `RetryKind`。
2. **`ETIMEDOUT` 单独出现仍是 `maybe_sent`**：新判据只认 `syscall ∈ {connect, lookup, getaddrinfo}` 或 `code ∈ NOT_SENT_CODES ∪ TLS ∪ {UND_ERR_CONNECT_TIMEOUT}`。`attempt.test.ts` 原来那行 `['ETIMEDOUT','maybe_sent']` **保留**（它模拟的是无 syscall 的裸码），新增 `connect ETIMEDOUT`、`lookup`/`getaddrinfo`、真实 `AggregateError`（v4 ETIMEDOUT + v6 ENETUNREACH）、`UND_ERR_CONNECT_TIMEOUT` 五条，`UND_ERR_HEADERS_TIMEOUT` 明确留在 `maybe_sent`。
3. **`AggregateError` 判据的安全性**依赖一个已核实的 Node 语义：happy-eyeballs 只在"名单里所有地址都失败"时抛聚合错误，所以"某一条子错误是 connect 阶段失败"⇒"这次连接没有建立"⇒"一个字节都没发"。这条前提写进了 `failureLinksOf()` 的注释，若将来 Node 改变聚合语义，需要重新审视。

### 第二批实施（F3′a′ + F4′a + F4′b′ + F8′ + F7′）发现的方案缺陷与收紧

实施节点按 §评审结论·三 的唯一定义落地第二批时，又发现 4 处「照字面实施会出错或会误导」的地方。全部**按修正后的做法实现**，并把理由写进代码注释。

#### 缺陷 5：`wait` 那一句话对 4 个任务级码都是错的，而方案只规定了「各给一条动作」

§评审结论·二 缺陷 1 要求「6 个 job 码各一条动作」，但没说**动作模板的句子**也得对。`waitLine` 的句式是 `is rate limited or busy (code: …). Retrying now would likely hit the same state`，而这恰好是 `asset_download_failed` 最危险的一句：

- 该码的真实语义是「**视频已经生成好了，只是文件没取回来**」；
- 「别重试，等一等」会推着 Agent 重新提交一次生成 → **一份视频付两次钱**，正是本轮红线里的那一条；
- 它也不该走 `escalate`（那块会列 `The request body takes: …`，等于教它改写请求体再提交）。

**改正**：`wait` 动作保持「一行 + 静默」的预算，但 `waitLine` 对 `asset_download_failed` 单独给一句：「文件已生成、下载失败，重新取资产，**不要**再提交一次生成」。其余 5 个 job 码按语义分流：`upstream_generation_failed` / `upstream_task_expired` / `local_deadline_exceeded` → `escalate`（该任务确实结束了，请求体可能要改），`submission_unknown` → 见缺陷 6，`invalid_provider_response` 沿用既有的 `wait`（与请求级同名码语义一致）。

#### 缺陷 6：`submission_unknown` 的「非可重试」兜底动作，方案给的是二选一，而两个候选句都是错的

§评审结论·三 F4′a 写「`retryable:true` 才 `retry`，否则 `terminal`/`escalate` 的『停手交用户』」。直接取任一候选都错：

- `terminal` 的原句是 `is not available for this API key (code: …), so retrying will not work` —— 对「可能已到上游」的提交，第一句**是假的**（不是权限问题），而「别重试」也没说清该做什么；
- `escalate` 的原句会摆出 `The request body takes: …`，把 Agent 推向**重新提交**，而这正是该码最不该做的事。

**改正**：动作仍取 `terminal`（它自带一次性墓碑，不会重复自己），但 `terminalBlock` 对该码给专属的一句：「这次调用可能已到上游（`submission_unknown`），先读 `GET /api/v1/media/jobs` 再决定，不要盲目重提」。实测 185 字符，仍在 `terminalMaxChars` 300 之内，`closure.test.ts` 断言了这条上界。

#### 缺陷 7：`retryable` 必须在**解析期**提取，`mediaCode` 的先例本身就是证据（§11.4 的加强版）

§11.4 只算了信封裸长度（121 / 147 字符），结论「带前缀就出界」。实施时又确认了一条更强的事实：`mediaFail` 把 `...extra` 排在最末，所以**信封里 `retryable` 永远是最后一个字段**，而 `code` 能读到恰恰是因为它被提前到 `sketchResult` 里提取（`digest/messages-anthropic.ts`）。`capability` 同理：

- 若从 `preview` 读 `retryable`：带命令行前缀必然读不到 → `action` 恒为表值 → **`retry` 分支永远是死代码，且完全静默**（这正是 §11.4 说的后果）。
- 若从 `preview` 读 `capability`：`GET /api/v1/media/jobs/<id>` 的失败结果前 160 字符里**恰好**通常包含 `"capability":"ai_video"`（它排在 `job.id` 之后），但一旦客户端在正文前加了命令回显就会丢——与 `retryable` 同一个病。

**改正**：`ToolResultSketch` 一次加两个解析期字段 `mediaRetryable` / `mediaCapability`，与 `mediaCode` 共用 2000 字符预算与同一套反转义。三者在两个协议解析器里都只在「找到了 code」时才读，因此没有 code 的普通工具结果零成本。

#### 缺陷 8：`egress_unavailable` 的 `retryable` 会覆盖「引擎/配置坏掉」这一类，方案里那句解释与它的判据自相矛盾

§11.3 同时说了两件事：判据必须是 `EgressError.requestSent`（不是错误类型）；以及「空机场池 + 关直连回落是配置问题，重试无意义，那里 `requestSent` 也是 false」。**这两句在同一个实现里不可能同时成立** —— 只要照字面写 `requestSent === false ⇒ retryable: true`，配置类失败也会得到 `retryable: true`。

**本节点按判据（`requestSent === false`）实现，不额外排除 `EgressEngineError`**，理由有两条，并记录在此供下一轮裁决：

1. 对待发字节而言它**是**真的：「一个字节都没出去、也没计费」，与 `retry` 那句文案完全一致，不是假话；
2. 代价被两道上限兜住：`retryPerTaskMax = 2`，且同一 `tool_use_id` 只答一次；最坏情况是 Agent 多试一次、拿到同一个 503，然后落回 `wait`。

**代价与后续动作**：`egress_unavailable` 在「引擎关掉 / 池子空且关回落」时会给一次免费重试的机会。若运维上认为这种噪声不能接受，下一轮的最小改法是给 `EgressEngineError` 一个 `retryable: false` 的独立映射行（一行），而不是改判据——判据是这份修复的地基。

### 缺陷 9（**P0，第一批遗留，本节点不修**）：`next dev` 已被第一批量化的 `node:net` 打坏，两个集成套件因此整片变红

复跑门禁时发现 `npm run dev`（以及 `scripts/start-dev.ps1`、两个靠它起服务的集成套件）整体不可用：

```
⨯ ./src/instrumentation.ts
node:net
Module build failed: UnhandledSchemeError: Reading from "node:net" is not handled by plugins
POST /api/admin/session 500
```

- **来源**：第一批的 F2′ 在 `src/instrumentation.ts` 里新增了 `applyConnectWindow()`，其函数体是 `await import('node:net')`。该函数在模块作用域被 `export`，于是 Edge 编译也会看到它并直接报 `UnhandledSchemeError`——与该文件注释里记录的旧事故（`node:crypto`）**是同一类问题，只是换了个模块**：那次把 import 挪进了 `register()` 的 `NEXT_RUNTIME === 'nodejs'` 正分支，这次却把新的 `node:net` 动态 import 放在了一个导出函数里，绕过了这层保护。
- **证据**：`npm run build` 与 `npx next start` 均正常（生产模式 `/api/admin/session` 回 401 而不是 500，说明服务能起来）；只有 `next dev` 的 Edge 编译失败 → 所有路由 500。集成套件 `scripts-runtime`（4 failed）与 `skill-install`（5 failed）靠 `start-dev.ps1` 起 dev server，因此整片红；**把本节点的改动 `git stash` 后在干净 HEAD 上复跑 `skill-install.integration.test.ts`，同样是 5 failed / 5 passed**，所以这不是本批引入的。
- **为什么本节点不修**：它属于第一批的文件（`src/instrumentation.ts`），修法要么是 webpack magic comment（运行时行为不确定），要么是把 `applyConnectWindow` 挪进 `src/lib/net-window.ts` 并让 `register()` 在 nodejs 分支里动态 import（同时要迁移 `tests/unit/instrumentation.test.ts` 的引用）。两者都超出「只实现推荐修复」的范围，且直接决定线上 1500 ms 连接窗口，应当由下一个修复节点带着不变量证明单独做。
- **下一轮的最小修法（建议，未实施）**：把 `applyConnectWindow` 移到 `src/lib/net-window.ts`，`instrumentation.ts` 的 `register()` 在 `NEXT_RUNTIME === 'nodejs'` 分支里 `await import('@/lib/net-window')` 后调用；`tests/unit/instrumentation.test.ts` 改为从新模块导入。验收：`npm run dev` 启动、`POST /api/admin/session` 非 500、`grep -c applyConnectWindow` 仍 ≥ 1（运维那条验收不变）。

### 顺带记录的两条实施事实（非缺陷）

0. **`bad port` 不是 `not_sent`（实测，值得记住）**：端到端复现最初把上游指向 `http://127.0.0.1:1`，拿到的是 `retryable: false` 的 `submission_unknown` 而不是 `unreachable`。原因不是判据错，而是 undici 会**在本地拒掉 RFC 1700 的保留端口**（1、7、9、11…），抛出的 `TypeError: fetch failed` 只有 `cause.message = 'bad port'`，既无 `code` 也无 `syscall`，于是按第一批的规则（只认可证明的情况）落到 `maybe_sent`。改用关闭的高端口（45999）后 `cause` 是 `code: ECONNREFUSED, syscall: connect` → `not_sent` → 502 + `retryable: true`，所以集成用例用 45999 而不是 1。**这条不改代码**：本地被拒的端口确实「一个字节都没发」，但保守算 `maybe_sent` 只损失一次免费重试，错判成 `not_sent` 却是双计费。

0b. **本批实测得到的字节与端到端证据**：guide 的 24 组合最大一组 **2956 B**（ai_video / zh-CN / powershell，旧版 2051 B 是 ai_video / en / posix），距 `guideMaxBytes` 6144 尚有 3188 B；集成用例「上游指向关闭的高端口 45999」拿到 `502 upstream_unavailable` + `retryable: true`，`classifyMediaFailure` 给出 `action: 'retry'`——即本次事故的失败形态在真实路由上已经变成「可以免费重试一次」。

1. **`TerminalBlock` 的专属句只按码分支，不按动作分支**：`submission_unknown` 是唯一一个「终态但不是拒绝」的码，所以分支写在 `terminalBlock` 里（读 `parts.code`），而不是给 `FailureAction` 再加一个第七动作。多一个动作会牵动 `FAILURE_ACTIONS` 的穷举断言、`planFailureResponse` 的分发与 `reactsTo` 的口径，收益却只是同一个一次性墓碑。
2. **`retry` 不写 `mutedUntilTurn`，但账本多两个字段**：`TaskLedger` 从 12 个字段扩到 14 个（`retries` / `retriedResultIds`），`copyOf` 与 `carryLedger` 都同步拷贝，`closure.test.ts` / `usage-trace.test.ts` 的夹具也补齐——否则 `carryLedger` 会让「升级块」把重试计数清零，那正是 §11.7 担心的重放面。
---

## 评审节点的复核与改动（第一批 F1′/F2′/F5′ 收尾）

> 本节由评审节点追加。结论：**第一批的根因修复成立，可以提交**；评审另发现 3 处不完整或多写的实现，已在源码中改正（不留 TODO）。

### 一、逐项复核结论（对 §评审结论·三 的每一项）

| 项 | 复核方式 | 结论 |
| --- | --- | --- |
| F1′ 判据 | 读 `failureLinksOf`/`isProvablyNotSent`/`networkPhaseOf` 全量实现；确认 `ETIMEDOUT` 裸码仍走 `maybe_sent`，`connect/lookup/getaddrinfo` 与 `AggregateError.errors` 全扫，`UND_ERR_CONNECT_TIMEOUT` 入表而 `UND_ERR_HEADERS/BODY_TIMEOUT` 留在 `maybe_sent` | **对**，且是根因级修复，不是掩盖症状：上游 502 从"已 failed 的 202"变成可重试的 `502 unreachable`，配额退回、凭证不记账 |
| `hasOtherNodes` 接线 | 读 `failedCall` 传参与 `classify.ts:341`：`hasOtherNodes` **只在 `not_sent` 分支**决定 `node` 还是 `provider`，且直连计划 `summary.nodes===0`（`egress/binding.ts:496`） | **对且安全**：放行只发生在"可证明未发出"，不存在"换节点重发已计费请求"的双计费面 |
| 客户端是否被泄漏地址 | 读 `logging.ts:137-150`：`failureClientFields` 一律用 `CLIENT_FAILURE_MESSAGES` 表面措辞，`CapabilityRequestError.message` 不上线 | **无泄漏**：`connect ETIMEDOUT <ip>:443` 只进日志与管理端，API 客户端仍收到中性句子 |
| F2′ 连接窗口 | 读 `applyConnectWindow` + `register()` 首句 await + `node:net` 函数内动态 import（Edge 编译不受影响） | **对**：可测接缝（`tests/unit/instrumentation.test.ts`）正是原方案缺口 3 的补丁 |
| F5′ 可观测性 | 读 `MEDIA_ADDITIVE_COLUMNS`、`db.ts` 单行注释、`failureDetailField` 前缀判据、`listRequestLogs` 的管理端门 | **对**：`error` 保持可枚举，句子进新列，成员 DTO 不含 |

### 二、评审发现并改正的 3 处（本节点改动）

1. **同一段三行注释被复制到四个能力**（`generate-image` / `ingest` / `search` / `speak`）。违反 `.claude-index/CLAUDE.md` §四「行级注释稀缺即珍贵」——四份逐字重复的说明只会挤占阅读带宽。**改成每个文件一行**（`The transport sentence behind the failure that dead-ends 'submission_unknown' on video.`）。
2. **管理员"实测"（live test）失败行没有句子**，与 README 里"六个能力的失败都会写"自相矛盾：探针恰恰是运维问"这台上游到底能不能连"的第一现场。**`runLiveTest` 把失败对象带进内部 `LiveRecord`（不进 DTO 契约），`recordLiveTest` 写 `failureDetailField`**；`tests/unit/media/livetest.test.ts` 新增一条断言，去掉该行即红（已验证）。
3. **句子只到 API、不到控制台**，而"下次五分钟定位"的人是管理员，他读的是日志详情弹窗。**`LogDetailList` 增一条「Error detail」行**（仅在字段存在时出现 → 成员行天然没有），`console/types.ts` 的 `RequestLogPublic` 补可选 `errorDetail`，README 同步。`tests/ui/media/logs-integration.test.tsx` 新增一条断言，去掉该行即红（已验证）。

### 三、判定"不改"的两项（附理由，避免后续节点重复讨论）

- **不把句子塞进 `request_logs.error`**：该列是分类码，日志过滤、`failureLogFields` 契约与文档错误码表都依赖它的可枚举性（§评审结论·二 F5 ① 已明确），本节点维持新列方案。
- **不给 `JobDto` 加 `retryable`**：属第二批 F3′，且 §评审结论·二 F3 ① 已指出 F1′ 之后 `not_sent` 根本不写 job 行，挂在 `JobDto` 上会恒为 false。第一批交付保持"不猜"的红线。

### 四、本节点门禁（全部实跑）

| 门禁 | 命令 | 结果 |
| --- | --- | --- |
| 类型 | `npm run typecheck` | 通过 |
| 单测（媒体面 + 启动接缝 + 日志） | `npx vitest run tests/unit/media tests/unit/instrumentation.test.ts tests/unit/logs.test.ts` | 97 文件 / 3077 用例全通过 |
| 控制台与文档契约 | `npx vitest run --config tests/ui/vitest.config.ts` | 168 文件 / 3137 用例通过（并行占满 CPU 时 `api-docs/snippets` 的 3 条 powershell 执行用例会超时，单独跑 51/51 通过，与本次改动无关） |
| 回归力 | 临时把 `errorDetail` 写回 `null`、删掉详情行后重跑 | 两条新断言各自变红，恢复后转绿 |

**未做（仍属第二批 F3′/F4′）**：`retryable` 信封字段、`submission_unknown` 的动作表收紧、`ERROR_LINES` 扩写与 `docs.ts` 条件句、`asset_download_failed` 的端点或改判。

---

## 10. 第二轮诊断（迭代 2/2）：第一批尚未上线，而监察者的"下一步"仍然说错

> 本节由第 2 轮诊断节点追加。前提：迭代 1 已把第一批（F1′ 判据 / F2′ 连接窗口 / F5′ 日志可读）**提交进仓库**（`6e9ea3e`，49 文件，见「评审结论·三」）。本轮**不重述**已闭合的根因（§3、§9），只回答两个新问题：
>
> **Q1** 第一批之后，"客户端与监察者"眼里的失败长什么样？
> **Q2** 遗留的第二批（F3′/F4′）要落成什么形状，才不会把 Agent 从"无提示"改成"错误提示"？

### 10.1 问题描述（Problem description）

1. **生产仍是第一批之前的版本。** `skillrouter.net`（`47.82.166.177` / `/opt/aragon-router`）的源码里没有 `applyConnectWindow`，也没有 `request_logs.error_detail`，构建时间早于修复提交 6 小时（§10.2-A）。现网视频提交依然是"`202` + 已 `failed` 的 `submission_unknown`"：实测 19 次提交 7 次失败（36.8%），最后一条 `2026-11-24 11:10:29 UTC`（§10.2-C）。**第一批修在仓库里，用户还在一分钱一分钱地撞它。**
2. **即使把第一批部署上去，视频失败会从一个死胡同换成一个误导。** `not_sent` 失败在客户端变成 `502 upstream_unavailable`（`classify.ts:434`），而监察者把这个码映射成 `wait`（`failure.ts:49`），注入的句子是"rate limited or busy … Retrying now would likely hit the same state; wait, or tell the user."（`card.ts:262-272`），之后静默 2 轮（`plan.ts:674-680` + `limits.ts:161`）。**一个"一个字节都没发出、重试免费且大概率成功"的失败，会被系统亲口劝退。**
3. **用户点名的"监察者指导"在任务级失败上仍然完全哑火**：6 个任务级码里 5 个不在注入词表（§10.2-E 的实测输出），而即便补齐词表，`capabilityOf()` 也只认提交路径（`failure.ts:107-109`）——任务级码只出现在 `GET /api/v1/media/jobs/<id>` 的结果里，那里没有提交路径。**"扩词表"单独上线是无效改动。**

一句话：`202 submission_unknown` → `502 upstream_unavailable` 只是一次**错误口径搬家**，如果客户端的"下一步"仍然只能从散文里猜、监察者仍然按码说话，Agent 侧体感不会变好。

### 10.2 复现步骤（Reproduction steps）

四步全部只读、可复跑，预期输出均为本机实测值。

**A. 版本核查（30 秒）**

```bash
ssh -i ~/.ssh/inkclaw.pem root@47.82.166.177 \
  "grep -c applyConnectWindow /opt/aragon-router/src/instrumentation.ts; \
   grep -c error_detail /opt/aragon-router/src/lib/media/schema.ts; \
   cat /opt/aragon-router/.next/BUILD_ID"
# 实测：0 / 0 / laAB7QtzgivVlokiIG3f4      （BUILD_ID 的 mtime = Nov 24 17:22 UTC+8）
# 对照：第一批提交 6e9ea3e 的时间 = Nov 24 10:06 -0500 = 23:06 UTC+8 → 构建早于修复
```
落盘：`evidence/round2/prod-version-check.txt`

**B. 线上 L2 guide 原文（一次免费 GET，不消耗生成配额）**

```bash
curl -s --max-time 25 -H "Authorization: Bearer $SR_KEY" \
  https://skillrouter.net/api/v1/capabilities/ai_video/guide \
  -o evidence/round2/live-guide-ai_video-en-2026-11-24.txt
# 实测：2051 B；第 17 行 `-d '{"prompt":"…","duration":5}'`（POSIX 单引号）；
#       "## Errors" 一节 5 行 / 6 个码，没有 upstream_unavailable，没有任何 job 级码
```
落盘：`evidence/round2/live-guide-ai_video-en-2026-11-24.txt`

**C. 线上真实失败分布（只读 SQL）**

```bash
ssh -i ~/.ssh/inkclaw.pem root@47.82.166.177 "/opt/node22/bin/node /tmp/prod-query.mjs"
# 脚本 = evidence/round2/prod-query.mjs（new DatabaseSync(path, { readOnly: true })）
# 实测：VIDEO_BY_STATUS succeeded 12 / failed 7（error_code 全为 submission_unknown）
#       JOB_ERRORS 只有 submission_unknown 一种值，last_at 2026-11-24 11:10:29
#       ai_image 另有 6 次 submission_unknown（last_at 11:15:29）→ 同一根因的另一个出口
```
落盘：`evidence/round2/prod-media-jobs.txt`

**D. 四条"不变量"（不需要网络，任何人可复跑；本节每条引用都由此可查）**

```bash
findstr /n /c:"upstream_unavailable: 'wait'" src\lib\agent\capability\failure.ts   # → 49
findstr /n /c:"Retrying now would likely"     src\lib\agent\capability\card.ts       # → 270
findstr /n /c:"const POLL_LINE"               src\lib\agent\capability\card.ts       # → 153
findstr /n /c:"waitMuteTurns"                 src\lib\agent\limits.ts                # → 161（值 2）
```

**E. 词表交集（证明"5 个任务级码进不了注入层"）**

> 这条是多行命令，请在 Git Bash / WSL 下执行（`cmd.exe` 不支持行尾反斜杠续行；`cmd.exe` 版的等价检查见 D）。

```bash
python -c "import re;t=open('src/lib/media/types.ts',encoding='utf-8').read();\
m=re.findall(r\"'([a-z_]+)'\",re.search(r'MEDIA_ERROR_CODES = \[(.*?)\] as const',t,re.S).group(1));\
j=re.findall(r\"'([a-z_]+)'\",re.search(r'JOB_ERROR_CODES = \[(.*?)\] as const',t,re.S).group(1));\
print(len(m),len(j),[c for c in j if c not in m])"
# 实测：28 6 ['submission_unknown', 'upstream_generation_failed', 'upstream_task_expired',
#              'local_deadline_exceeded', 'asset_download_failed']
# 交集只有 invalid_provider_response（types.ts:405 与 :153）——与 §9.7 的更正一致
```

### 10.3 根因分析（Root cause analysis）

#### 10.3.1 客户端码空间描述"失败原因"，不描述"下一步动作"

| 客户端看到的码 | 服务端 `CapabilityFailure` | 真实语义 | Agent 此刻正确的动作 |
| --- | --- | --- | --- |
| `502 upstream_unavailable` | `unreachable`（`not_sent`） | 地址连不上，**一个字节都没发** | 立刻重试（免费、大概率成功） |
| `502 upstream_unavailable` | `upstream_error` | 上游 5xx，请求**已被处理** | 停手 / 问用户 |
| `502 upstream_unavailable` | `aborted` | 调用方自己断开 | 无意义 |
| `502 upstream_unavailable` | `submission_unknown`（旧行为，现网） | 可能已提交、可能已计费 | 停手（保留 job id） |

证据：`src/lib/media/classify.ts:424-438`（四者同归 `httpFor('upstream_unavailable')`）、`src/app/api/v1/media/_shared.ts:51-60`（信封只回 `{code, message}`）、`src/lib/media/view-types.ts:61-68`（`JobDto.error` 同样只有 `{code, message}`）。

**结论：同一串字节承载 4 种语义，任何"按码说话"的句子必然有一半是错的。** 这就是 F3′ 的实质：把"能不能重试"作为**服务端判定**写进信封，而不是让客户端与监察者从码上反推。

#### 10.3.2 第一批把"没发出"翻译成了一个监察者会误读的码（本轮最重要的一条，P1）

一次 `not_sent` 的视频提交，从上游抛错到 Agent 看到的那句话，逐跳如下（全部在当前源码逐行核对过）：

| # | 文件:行 | 发生什么 |
| --- | --- | --- |
| 1 | `attempt.ts` `networkPhaseOf`（F1′ 已改） | `syscall ∈ {connect,lookup,getaddrinfo}` → `not_sent` |
| 2 | `classify.ts:339-345` | `not_sent` → `failure:'unreachable'`、`kind:'aborted'`、`retry:'provider'/'node'` |
| 3 | `classify.ts:434` | `unreachable` → `502` + `upstream_unavailable` |
| 4 | `_shared.ts:51-60` | 客户端信封 `{"error":{"code":"upstream_unavailable","message":…}}` |
| 5 | `digest/messages-anthropic.ts:60-68`（+ `failure.ts:82-90`） | 工具结果里扫到 `"code":"upstream_unavailable"` → `ToolResultSketch.mediaCode` |
| 6 | `failure.ts:119-135` + `failure.ts:49` | `classifyMediaFailure` → `{code:'upstream_unavailable', action:'wait'}` |
| 7 | `plan.ts:663-684` | `waitFailure`：注入一句 + `mutedUntilTurn = turn + muteTurns`（默认 2，`limits.ts:161`） |
| 8 | `card.ts:262-272` | 句子：`AragonRouter: ai_video is rate limited or busy (code: upstream_unavailable). Retrying now would likely hit the same state; wait, or tell the user.` |

另外 `waitPerTaskMax: 3`（`limits.ts:160`）：同一个任务最多说 3 次，之后彻底沉默。

**反差就是风险：** 修复前，这个失败根本没被分类（§3.5-1），监察者一个字都不说；修复后，它只说一句错话，然后闭嘴 2 轮。对 Agent 来说"系统说别重试"比"没人说话"更糟——它会把结论写进 TODO 并结束任务。用户日志第 233 行正是这个动作：

> `● 视频任务返回 submission_unknown（可能已到上游也可能没到）。我先轮询两个 job 确认实际状态，不重复提交。`

**这不是文案问题，是判据错位**：`FAILURE_ACTIONS` 以码为键（`failure.ts:36-65`），而"能不能重试"是逐次判定的服务端结论（`kind:'aborted'` + `not_sent`），二者不是同一个维度。

#### 10.3.3 任务级失败仍然哑火，而且"扩词表"单独上线是无效改动

**(a) 词表缺 5 个码。** `JOB_ERROR_CODES`（`types.ts:147-154`）6 个码 vs `MEDIA_ERROR_CODES`（`types.ts:381-410`）28 个码，交集只有 `invalid_provider_response`（§10.2-E 实测）。`CODE_PATTERN`（`failure.ts:72`）只按后者建正则 → `"code":"submission_unknown"` 匹配不上 → `classifyMediaFailure()` 返回 `null`（`failure.ts:119-135`）→ `planContinuation` 的 failure 分支不触发（`plan.ts:766-768`）。

**(b) 归属依赖提交路径。** `capabilityOf()`（`failure.ts:107-109`）只在结果文本里找 `CAPABILITY_HINTS[id].pathFragment`（`catalog.ts:44-121`；video 是 `/media/videos/generations`）。任务级码只出现在 `GET /api/v1/media/jobs/<id>` 的响应里，那里没有提交路径 → `failure.id = null` → `ledgerForFailure`（`plan.ts:554-582`）只能兜底到 `calledIds`（`plan.ts:540-547`，读 tool **input** 的 media 痕迹，`digest/messages-anthropic.ts:79-85`）或 `state.shown`。

**(c) 兜底会空的三条真实路径（都会导致"依然不注入"）：**

1. 客户端只回传 `tool_result`、不回传 `tool_use`（部分 CLI/网关会这样裁剪），`calledIds` 为空；
2. Agent 开新会话继续轮询（这是它面对长任务时的常见动作），`capabilityStates` 里没有 task ledger、也没有 `shown`；
3. 读 guide → 直接 curl → 从没收到过卡片：`state.shown` 为空、`state.task` 为空（`ledgerForFailure` 是**只在有失败结果时**才建 ledger，见 `plan.ts:554-582`）。

→ **F4′ 必须同时做"词表"与"归属"**：只补词表，会得到一个"认得出码、认不出能力"的分支，`id` 为空时 `waitFailure/terminalFailure` 依然 `return null`（`plan.ts:671-672`、`698-700`）。这条是第一轮没有写出来的实施前提。

#### 10.3.4 L2 guide 是 POSIX-only，且没有一个字讲编码

- `renderGuide` 的入参 `GuideInput`（`guide.ts:16-22`）**没有 shell 字段**；`exampleLine`（`guide.ts:67-77`）拼的是 `-d '<body>'`（线上原文 §10.2-B 第 17 行）。
- 项目其实**已经有** shell 判定：`shellFlavorOf`（`shell.ts:23-27`）+ `CALL_FROM_POWERSHELL`（`card.ts:63-65`），但只被卡片用（`card.ts:103`），guide 不用。
- 后果两连击，都在用户日志里出现了：`cmd.exe` 里单引号不合法（照抄 → `400 invalid_request`）；改成双引号内联中文 → GBK 字节被当 UTF-8 收下（§3.6 的 `һֻ���…`，其中确实含 U+FFFD）。而 `--data-binary @file.json` 是 Agent **自己**想到的（用户日志第 210-222 行），不是我们教的。
- `guideLine()`（`card.ts:118-120`）不带 `lang`，而 guide 路由默认 `en`（`src/app/api/v1/capabilities/[id]/guide/route.ts:17-21`：`if (raw === null) return 'en'`）→ 中文用户的卡片把 Agent 引到英文 guide（低危，一行可改）。

#### 10.3.5 机器可读的"下一步"不存在

`JobDto.error` 只有 `{code, message}`（`view-types.ts:61-68`，`view.ts:197`）：没有 `retryable`，没有 `poll: {url, afterMs}`，没有 `next`。Agent 只能从 guide 的散文里猜；它猜对了轮询 URL（`catalog.ts:61-63`），但**猜不出"这次能不能重试"**——而这恰好是本次事故里唯一需要判断的事。

### 10.4 影响面（Impact surface）

| 面向 | 影响 | 严重度 |
| --- | --- | --- |
| 现网用户（第一批未部署） | 视频 36.8% 提交返回 `202` + 已 failed；图片同样 6 次 `submission_unknown`；配额白扣、凭证 health 抖动照旧 | **P0（运营动作，非代码）** |
| 部署第一批之后的 Agent 调用方 | 失败变成 `502 upstream_unavailable`，然后被"rate limited or busy / 别重试"劝退，且静默 2 轮 → Agent 结束任务、用户拿到"生成失败" | **P1** |
| 异步任务（视频/旁白组合，正是用户日志里的任务形态） | 轮询阶段的任务级失败（`upstream_task_expired` / `asset_download_failed` / `local_deadline_exceeded`）永远不产生注入 | P1 |
| 非 Windows 之外的平台 | guide 的单引号 curl 在 POSIX shell 下**是对的**；只有 Windows/`cmd.exe` 客户端受害——而本项目的调试客户端恰好在 Windows 上 | P2 |
| 中文用户 | 卡片把 Agent 引到英文 guide（无 `lang`） | P3 |
| 不是问题的地方 | 上游链路、轮询与下载、资产入库、鉴权、配额闸门（本轮唯一一次真实 `GET` 与只读 SQL 都正常；生产 12 次成功视频即证明链路可用） | — |

### 10.5 候选修复（Candidate fixes）

| 编号 | 做法 | 侵入性 | 风险 | 工作量 | 解决什么 |
| --- | --- | --- | --- | --- | --- |
| **F3′a 信封带判定**（推荐） | `respondToCapabilityFailure`（`_shared.ts:51-60`）给信封加 `retryable: boolean`，取 `failure === 'unreachable'`（= `not_sent`）；`mediaFail` 已有 `extra` 通道（`api-helpers.ts:588-599`），零新机制 | 极小：1 文件 + 3 行 | 极低：纯增量字段，旧客户端忽略 | 0.1 人日 | 让"能不能重试"变成服务端判定，而不是 4 种语义挤一个码（§10.3.1） |
| **F3′b 未发出自动重发一次** | `tryCredential` 内部对 `not_sent` 的付费 POST 同上游同凭据重发一次 | 中：动 `attempt.ts` 重试骨架 | 中：任何误判 = 双计费（红线） | 2-3 人日 | 少一次用户可见失败 |
| **F4′a 词表并集**（推荐） | `FAILURE_ACTIONS` 扩为 `Record<MediaErrorCode \| JobErrorCode, FailureAction>`，6 个 job 码各有动作与一句提示；`CODE_PATTERN` 改为并集 | 小：`failure.ts:36-135` + 测试 | 低：类型系统会强制补全（`failure.test.ts` 已有穷举断言） | 0.5 人日 | 任务级失败第一次能被分类 |
| **F4′b 失败归属**（推荐） | 结果侧无法归因时，用 `capabilityStates` 的 task ledger / 最近的提交调用回填 `failure.id`；`catalog.ts` 的 `HintSpec` 增加 `pollPathFragment`（`/media/jobs/`）作为"这是异步任务的后续"信号 | 中：`failure.ts` + `plan.ts` + `catalog.ts` | 中：归错能力会注入错卡；必须"宁可不说，不可说错" | 1 人日 | §10.3.3(c) 的三条哑火路径 |
| **F8 wait 语义拆分**（推荐） | 新增 `'retry'` 动作：`retryable === true`（或 `failure === 'unreachable'`）时注入"未发出，可立即重试一次"，**不设 mute**、不消耗 `waitPerTaskMax` | 小：`failure.ts` + `plan.ts:663-684` + `card.ts:262-272` | 低：只改文案与静默策略 | 0.5 人日 | §10.3.2 的劝退 |
| **F7 guide 平台化**（推荐） | `renderGuide` 增加 `shell` 输入（`?shell=powershell` 或从 `resolveOrigin` 同级判定），示例给"写 UTF-8 文件 + `--data-binary @body.json`"这条**跨平台安全式**，并在 Errors 前加一行"非 ASCII 请勿内联"；错误表补 `upstream_unavailable`（`retryable` 语义）、`too_many_jobs/inflight`、6 个 job 码（只加在 `isAsync` 能力上） | 小：`guide.ts` + guide 路由 + 集成测试 | 低：`guideMaxBytes` 6144、现用 2051 B，余量足够；截断逻辑在 `guide.ts:109-112`，`limits` 不会被挤掉 | 1 人日 | §10.3.4 + §3.6 的编码墙 |
| **F9 编码守卫** | 拒绝含 U+FFFD 的 `prompt`（`fields.ts:60-73` 加一条），回 `400` + "写 UTF-8 文件用 `--data-binary`" | 小 | **中：给出假安全感**——GBK 字节常常恰好构成合法 UTF-8（本次 `һֻ` 就是 `D2BB D6BB` 解成 U+04BB U+05BB），只有一部分留下 U+FFFD。能拦住本次，拦不住同类 | 0.5 人日 | 部分止血 |

### 10.6 推荐修复（Recommended fix）

> **第二批 = F3′a + F4′a + F4′b + F8 + F7（一次交付，5 个源文件 + 4 个测试文件）。**
> **不做 F3′b（自动重发），不做 F9（编码守卫）。**
> **上线顺序：先部署第一批（现在就在生效的那一半），再上第二批。** 单独上第二批没有意义：现网连 `retryable` 的产地（`not_sent` 判据）都还没有。

**为什么是这五项**

1. **F3′a 是这批的地基**：它把"能不能重试"从"码的字面"挪到"服务端的判定"，是 F8 与 F4′a 唯一可靠的输入。改动最小（一个 `extra` 字段），旧客户端读到多余字段无副作用。
2. **F8 修的是第一批引入的行为反转**（§10.3.2）。如果不做，第一批上线后 Agent 的体感会比现在更差——现在至少是"没人说话"，之后是"系统说别重试"。
3. **F4′a + F4′b 必须成对**（§10.3.3）：词表让码能被认出，归属让能力能被认出；只做一半，分支会 `return null`（`plan.ts:671-672`、`698-700`），等于没做。
4. **F7 是用户第二个诉求的直接答案**（"指导系统提示词"）：guide 是 Agent 唯一真正读到的文档（用户日志第 132 行），而它现在教的是 Windows 上用不了的命令，且一个字不提编码。修它的一次投入覆盖图片/视频/TTS/检索全部六个能力。
5. **不做 F3′b**：第一批的 1500 ms 连接窗口已经把"慢地址被杀"这个主要诱因消掉（§评审结论 F2′），自动重发的收益只剩"边缘网络抖动"；而它触碰的是付费 POST 的双计费红线，需要新的不变量证明。**等 `error_detail`（F5′）上线后按数据决定**：如果 `no HTTP answer:` 且 `connect` 的记录仍高频，再做。
6. **不做 F9**：见上表"假安全感"一列。它会把一个系统性文档问题降级成一个偶发 400，反而掩盖 F7。

**落地锚点（给实施节点的精确位置）**

| # | 文件:行 | 具体改动 |
| --- | --- | --- |
| 1 | `src/app/api/v1/media/_shared.ts:51-60` | 在 `mediaFail(..., { retryAfterSeconds })` 的选项里加 `extra: { retryable: error.failure === 'unreachable' }`；注释写明"只有 `not_sent` 才是真重试免费，`upstream_error` 不是" |
| 2 | `src/lib/agent/capability/failure.ts:36-65` | 动作表并集 `MediaErrorCode \| JobErrorCode`；新增 `'retry'` 动作；`upstream_unavailable` 保留 `wait`（上游 5xx 走它），`unreachable` 由信封的 `retryable` 决定 → 见 #3 |
| 3 | `src/lib/agent/capability/failure.ts:119-135` | `classifyMediaFailure` 增加从结果文本读 `"retryable":true` 的判定（与 `mediaCodeOf` 同风格，`failureScanChars` 2000 内），命中则 `action:'retry'`；`MediaFailure` 增加 `retryable: boolean` |
| 4 | `src/lib/agent/capability/plan.ts:663-684`（`waitFailure`） | 新增 `retryFailure`：`textPlan('continue', …)` 注入 `retryLine`，**不写** `mutedUntilTurn`、**不**`waits+1`；`planFailureResponse`（`plan.ts:728-749`）加 `case 'retry'` |
| 5 | `src/lib/agent/capability/card.ts:262-272` | 新增 `retryLine(id, code)`：`AragonRouter: the ${id} call never reached the upstream (code: ${code}); nothing was billed, so you can retry it once now.` |
| 6 | `src/lib/agent/capability/failure.ts:107-109` | `capabilityOf` 之外的归因：`plan.ts:554-582` 的 `ledgerForFailure` 在 `failure.id === null` 时，用 `state.task?.ids[0] ?? calledIds(conv)[0]` 回填；仍为空则**不注入**（宁可不说，不可说错） |
| 7 | `src/lib/agent/capability/catalog.ts:44-121` | `HintSpec` 增 `pollPathFragment`（video: `/media/jobs/`），供 #6 判断"这是异步任务的后续结果" |
| 8 | `src/lib/agent/capability/guide.ts:16-22, 50-57, 67-77` | `GuideInput` 增 `shell: ShellFlavor`（默认 `posix`）；`exampleLine` 在 `powershell` 下改教 `--data-binary '@body.json'`；`ERROR_LINES` 增 `upstream_unavailable`（含 `retryable` 的说法）、`too_many_jobs`/`too_many_inflight`（"按响应的 `Retry-After` 等待"）；`isAsync` 能力追加一行 job 码总述（**一句带过**，勿逐码成段，避免挤掉 `Limits`） |
| 9 | `src/app/api/v1/capabilities/[id]/guide/route.ts:17-21` | 读 `?shell=posix\|powershell`（非法值回 400，与 `lang` 同风格），透传给 `renderGuide` |
| 10 | `src/lib/agent/capability/card.ts:118-120` | `guideLine(id, locale)` 带上 `?lang=zh-CN`（卡片头部已有 locale 语义时），或维持英文但至少不再误导 |
| 11 | `tests/unit/agent/capability/failure.test.ts`、`plan.test.ts`、`tests/integration/agent-capability.integration.test.ts:135-150`、`tests/unit/media/api/error-mapping.test.ts` | 补：job 码分类、`retryable` 透传、`retry` 动作不静默、guide 的 `?shell=powershell` 分支、错误表新增行的字节上限（`guideMaxBytes` 6144 断言仍在） |

**为什么这些改动"足够小"**：五个源文件里三个是**纯数据表**（动作表、`ERROR_LINES`、`HintSpec`），两个是一句话的注入文案；唯一带逻辑的是 #3 的 `retryable` 读取与 #6 的回填，二者都有"为空就不说话"的安全阀。

### 10.7 验收标准（可执行）

1. **信封**：`curl` 一次必然连不上的媒体调用（把上游 `base_url` 临时指向 `https://127.0.0.1:1`），响应体必须含 `"retryable":true` 且 `code` 为 `upstream_unavailable`；把上游指向一个返回 500 的地址，`"retryable":false`。
2. **劝退已消除**：构造一个 `not_sent` 失败的工具结果（或用 `failure.test.ts` 的会话夹具），`planCapabilityHints` 的输出必须包含"never reached the upstream … retry it once"，且 `capabilityStates` 的 `mutedUntilTurn` **不前进**。
3. **任务级失败不再哑火**：夹具里放一条 `GET /api/v1/media/jobs/<id>` 的失败结果（`"code":"submission_unknown"`），必须产生一次注入；把 `state.task` 与 `calledIds` 都清空时，必须产生**零**注入（宁可不说）。
4. **guide 平台化**：`GET /api/v1/capabilities/ai_video/guide?shell=powershell` 的正文含 `--data-binary`，不含 `-d '`；`?shell=fr` 回 400；正文仍 ≤ `guideMaxBytes`（6144），且 `Limits:` 一节四项（models / duration / aspectRatios / promptMaxChars）一个不少。
5. **回归**：`npx vitest run tests/unit/agent tests/unit/media tests/integration/agent-capability.integration.test.ts` 全绿；`npm run typecheck` / `npm run build` 通过。
6. **线上端到端**（需要先部署，非本节点）：`aragonagent-cli` 跑"生成一个 5 秒约克夏小狗视频"，日志里必须出现一条明确的"可重试/不可重试 + 下一步"，且**不再**以"我不重复提交"结束；`request_logs.error_detail` 能读到 `<ip>:443` 与失败阶段。
7. **运营**：生产 `grep -c applyConnectWindow` ≥ 1、`grep -c error_detail` ≥ 1（当前都是 0），且部署后 24 小时内 `media_jobs.error_code='submission_unknown'` 的新增数为 0。

### 10.8 风险与未验证项（诚实标注）

- **本节点未改任何业务代码、未 `git commit`、未部署**（约束：诊断节点不写修复代码）。生产 DB 全部只读句柄。
- **最重要的一条运营事实**：第一批已在仓库、未在生产。任何"已经修好了"的结论都不成立，直到 §10.2-A 的两个 `grep -c` 变成 1。本报告把它标成 P0，因为它不需要写代码，只需要一次发布。
- **`retryable` 的判据只有一个人证**：`failure === 'unreachable'` ⇔ `not_sent` ⇔ "一个字节都没发"。这条依赖第一批的 `networkPhaseOf` 判据（§9.3 的 `AggregateError` 语义前提）；若将来 Node 改变聚合语义，`retryable:true` 会变成双计费风险，必须同时复审 `attempt.ts` 的注释。
- **F4′b 的"宁可不说"是刻意的**：注入错卡比不注入更伤（Agent 会去调一个不相关的能力）。如果实施节点发现回填率过低（验收 3 的第二半总是成立），应当先看 `capabilityStates` 的 key（`convKey`）是否在客户端换会话后失效，而不是放宽归因。
- **未做端到端复跑**：需要先部署第一批 + 第二批，并装 `aragonagent-cli`；本节点没有在 Windows 客户端上重跑那个 5 秒视频任务，因此"Agent 侧体感变好"这条只能给到验收标准，不能给到实测。
- **`upstream_unavailable` 的语义仍有残留模糊**：`aborted` 也映射到它（`classify.ts:437`），此时"能不能重试"其实无意义。F3′a 里 `aborted` 会得到 `retryable:false`，这是保守但正确的选择。
- **"1500 ms 窗口消掉主要诱因"仍是推理，不是线上实测**（§评审结论 F2′ 的结论，本轮无法证伪也无法证实：第一批未部署，生产上不存在这段代码路径）。第一批上线后必须用 `evidence/probe/repeat-fresh-process.sh` 复跑一次，把"窗口确实放宽了"落盘，再决定要不要做 F3′b。
- **未验证**：`?shell` 是新增的公开查询参数，需要在 API 文档（`src/shared/api-docs/`）与 README §16 同步一行，否则契约测试会漏。

---

## 11. 第二轮评审补强（迭代 2/2）：对 §10 的逐项审计

> 本节由评审节点追加。**结论先行：§10 的根因判断成立，"第二批 = F3′a + F4′a + F4′b + F8 + F7"的方向可以照做；但其中 3 处会在实施时把「错误提示」换成「永远不触发」，另有 2 处判断需要收紧。** 下面每条都给出可在当前源码逐行核对的锚点。本节点只修改 `analysis.md`：未改业务代码、未 `git commit`、未触碰线上服务。

### 11.1 引用复核：19 条命中，2 处需收紧

§10 只挑最关键的 19 处引用逐一开文件核对（不改结论，改细节，避免实施节点照着偏差清单动手）：

| §10 引用 | 实测 | 判定 |
| --- | --- | --- |
| `failure.ts:36-65` 动作表键是 `MediaErrorCode` | `export const FAILURE_ACTIONS: Record<MediaErrorCode, FailureAction>`（`:36`），`upstream_unavailable: 'wait'` 在 **`:49`** | ✔ 准确 |
| `failure.ts:72` 的 `CODE_PATTERN` | 模板字符串，`MEDIA_ERROR_CODES.join('|')`，单一 alternation | ✔ 准确 |
| `failure.ts:107-109` `capabilityOf` | `CAPABILITY_IDS.find((id) => text.includes(CAPABILITY_HINTS[id].pathFragment))`，只看提交路径 | ✔ 准确 |
| `failure.ts:119-135` `classifyMediaFailure` | 只拿到 `result.mediaCode ?? mediaCodeOf(result.preview)`；`retryAfterS` 从 **`preview`** 读 | ✔ 准确（也正是 §11.4 的病根） |
| `types.ts:147-154` `JOB_ERROR_CODES` | 6 个码，`submission_unknown` 在 `:148` | ✔ 准确 |
| `classify.ts:339-345` 网络判据 | `not_sent` → `failure:'unreachable'`, `retry: hasOtherNodes?'node':'provider'`, `kind:'aborted'` | ✔ 准确 |
| `classify.ts:434` `unreachable → upstream_unavailable` | `unreachable: httpFor('upstream_unavailable')` 就在 `:434` | ✔ 准确 |
| `_shared.ts:51-60` 信封 | `respondToCapabilityFailure` = 51-60，只回 `{code, message}`（+`Retry-After` 头） | ✔ 准确 |
| `_shared.ts` 的 `extra` 通道 | `mediaFail(code, message, status, {retryAfterSeconds, extra})`（`api-helpers.ts:588-599`），信封是 `{ error: { message, code, ...extra } }`（`:598`） | ✔ 准确（F3′a 可实现） |
| `submit-video.ts` 只有 unknown 建 job 行 | `:179-184` 只拦 `CapabilityRequestError.failure==='submission_unknown'`，其余 `throw` | ✔ 准确（第一批后的 502 由此成立） |
| `admission.ts:31-34` `MAY_BE_BILLED` | `:34` 一行：`new Set(['aborted','submission_unknown'])`；`isRefundableFailure` 在 `:44-55` | ✔ 结论对，行号收紧为 **34 / 44-55** |
| `card.ts:262-272` `waitLine` | 函数 262-272，句子在 `:269-270`：`is rate limited or busy (code: …). Retrying now would likely hit the same state; wait, or tell the user.` | ✔ 准确 |
| `plan.ts:663-684` `waitFailure` | 671 取 `failure.id ?? task.ids[0]`；674-681 写 `waits+1` 与 `mutedUntilTurn = turn + mute` | ✔ 准确（写库块到 681） |
| `plan.ts:674-680` 静默 | 同上一行，`mutedUntilTurn` 在 `:678` | ✔ 范围微调为 **674-681** |
| `plan.ts:690-721` `terminalFailure` | 697 `if (task.terminal) return null`；713-717 写墓碑 `{terminal:true, ids:[]}` | ✔ 准确 |
| `plan.ts:728-749` 动作分发 | `switch (failure.action)`，`default` 落 `silent`（745-747） | ✔ 准确 |
| `plan.ts:766-768` failure 分支 | 765 `muted`、766 `classifyMediaFailure`、767 `planFailureResponse` | ✔ 准确 |
| `limits.ts:160-161` | `waitPerTaskMax: 3`（`:160`）、`waitMuteTurns: 2`（`:161`）；`failureScanChars: 2000`（`:157`） | ✔ 准确 |
| `guide.ts:50-57` 与 `67-77` | `ERROR_LINES` 5 行 / 6 个码；`exampleLine` 拼 `-d '<body>'`；`GuideInput`（16-22）无 shell 字段 | ✔ 准确 |

**新增一条本轮才核到的关键事实**：`toolResultPreviewChars: 160`（`limits.ts`）与 `ToolResultSketch.mediaCode` 的注释（`agent/types.ts`）把 §11.4 的问题已经写死在代码里了 —— 注释原文：`preview` keeps only the first 160 characters, and the code sits *after* `message` in `{ error: { message, code } }`, so it would otherwise be invisible。

### 11.2 §10.3.2 的"劝退链"复核：成立，并补上它为什么是唯一通路

§10.3.2 的 8 跳全部核对通过，且比原文更强：**第一批之后，坏地址窗口内的视频提交不再有 job 行** —— `submit-video.ts:179-184` 只对 `submission_unknown` 调用 `recordUnknownSubmission`，`unreachable` 会走到 `:185-189`（退额度 + 写日志）后原样 `throw`，再由 `_shared.ts:120-126` 的映射表给出 502。所以"客户端只能看到 502 `upstream_unavailable`、监察者按码说话必然说错"不是一种可能，是**这一条路径上唯一的结果**。

顺带确认一个对验收有用的细节：`MAY_BE_BILLED` 只含 `aborted` 与 `submission_unknown`，所以第一批之后 `not_sent` 的付费 POST **确实会退额度** —— §10 的"配额不再白扣"可以按事实写，不必写成"应当"。

### 11.3 新发现 1（P1，§10 未覆盖）：劝退不止一条来路 —— `egress_unavailable` 说同一句错话，而 F3′a 够不到它

F3′a 只改 `respondToCapabilityFailure`（`_shared.ts:51-60`），即只覆盖 `CapabilityRequestError`。但**同一次"连不上"还有第二条出口**，它不走这个函数：

| # | 文件:行 | 发生什么 |
| --- | --- | --- |
| 1 | `attempt.ts:520-522` | `canHaveBeenBilled = error.requestSent && !idempotent` |
| 2 | `attempt.ts:534-535` | `EgressError && !canHaveBeenBilled` → `{ next:'provider', failure: error }`，**携带的是原始 `EgressError`，不是 `CapabilityRequestError`** |
| 3 | `attempt.ts:655-658` | provider 用尽后 `throw state.lastFailure`，于是客户端拿到的是 `EgressError` |
| 4 | `_shared.ts:103-106` | `EgressError → mediaFail('egress_unavailable', …, 503)`，**没有 `extra`、没有 `retryable`** |
| 5 | `failure.ts:52` | `egress_unavailable: 'wait'` |
| 6 | `card.ts:269-270` | 同一句 `is rate limited or busy … Retrying now would likely hit the same state` |

也就是说：**机场/节点路径上的"请求一个字节都没发"（`requestSent === false`）同样被劝退，而且拿不到 `retryable`。** 今天这条路径是死代码（生产 `capability_provider_egress` 为空，只有直连），但 §评审结论·二 F6 明确建议"给媒体上游绑机场作为加固"——**F6 一落地，这条路径立刻变成主路径，而 F3′a 恰好照不到它。** 这是"加固措施反而打开新的误导面"的典型，必须在第二批一起处理。

**最小改法（不新增机制）**：`_shared.ts` 的 `EgressError` 映射行改为 `mediaFail('egress_unavailable', …, 503, { extra: { retryable: error.requestSent === false } })`；同时 `FAILURE_ACTIONS.egress_unavailable` 从 `wait` 改成"由信封决定"（与 `upstream_unavailable` 同一条路径，见 §11.9 的 F3′a 处置）。**不要**把 `egress_unavailable` 整体改成 `'retry'`：空机场池 + 关直连回落（`attempt.ts:602-604` 注释写明）是配置问题，重试无意义，那里 `requestSent` 也是 false —— 这正是为什么判据必须是 `requestSent`，而不是错误类型。

### 11.4 新发现 2（P1，§10 未覆盖）：`retryable` 极可能读不到 —— 它落在 160 字预览的尾部

§10.6 锚点 #3 写"从结果文本读 `"retryable":true`（与 `mediaCodeOf` 同风格，`failureScanChars` 2000 内）"。**照字面实现会读不到**，因为 `classifyMediaFailure` 手上只有两样东西（`failure.ts:122-132`）：`result.mediaCode`（解析期提取）与 `result.preview`（**160 字符**）。没有"整段文本"可用。

实测两个真实信封的长度（`CLIENT_FAILURE_MESSAGES` 是固定文案，长度可算）：

```
unreachable          121 字符，  "retryable" 从第 103 字符开始   → 余量 39
submission_unknown   147 字符，  "retryable" 从第 128 字符开始   → 余量 32
```

裸信封刚好塞得进 160，但**只要客户端在正文前带一点前缀就出界**——而这不是假设：用户日志第 191-196 行的工具结果，`$ curl -s -X POST …` 的命令回显本身就超过 160 字符。`code` 之所以能读到，正是因为它被提前到解析期提取（`digest/messages-anthropic.ts:60-68` 的 `sketchResult`），而 `retryable` 在信封里排在 `code` **之后**（`api-helpers.ts:598` 的 `{ message, code, ...extra }`），位置最差。

**最小改法**：在 `ToolResultSketch` 增加 `mediaRetryable?: boolean`（`agent/types.ts:148-157`，紧邻 `mediaCode`），由 `sketchResult` 用同一个 `failureScanChars` 预算提取；`classifyMediaFailure` 读该字段而不是 `preview`。**若跳过这一步，后果是静默的**：`retryable` 恒为 undefined → `action` 永远是 `wait` → F8 的 `retry` 分支成为死代码，而 §10.7 验收 2 的"注入必须包含 can retry"会永远红（或者被实施者用预览文本凑绿，线上再翻车）。

### 11.5 新发现 3（P2，§10 的方案本身有缺陷）：F4′b 的 `pollPathFragment` 归不到能力

§10.6 锚点 #7 建议给 `HintSpec` 增加 `pollPathFragment`（video：`/media/jobs/`），供归因判断。**这个判据无法区分能力**：`/api/v1/media/jobs/<id>` 是所有异步能力共用的路径，而 `capabilityOf` 是 `CAPABILITY_IDS.find(...)`——取**第一个**命中。今天只有 `ai_video` 是 `isAsync`（`catalog.ts:65`），所以看起来能用；将来第二个异步能力上线（音频长任务、视频检索任务）就会**稳定归错**，属于"今天正确、明天错"的判据。

**更好的、且更省事的判据已经在响应体里**：`JobDto` 自带 `capability: string`（`view-types.ts:63` 与 `:68` 的 `error`），用户日志第 197-202 行的实拍响应就是 `{"data":{"job":{"id":"c49aaad3-…","capability":"ai_video",…}}}`。它出现在**同一个 tool result 文本里**，与码同源，不需要新字段、不需要猜路径：

```
归因顺序（建议写进 F4′b）：
 1) 结果文本里的 "capability":"<id>"   ← JobDto 自带，最可靠
 2) 提交路径 pathFragment（现状，:107-109）
 3) ledger / calledIds 回填（现状，plan.ts:671/698）
 4) 全空 → 不注入（宁可不说）
```

这也顺带把 `HintSpec` 的改动从方案里去掉一项（少一个"明天会错"的常量）。

### 11.6 两处判断需要收紧

**(a) §10.3.3 说"`id` 为空时 `waitFailure/terminalFailure` 依然 `return null`"，把缺口说宽了。**
真正的判决是 `const id = failure.id ?? task.ids[0]`（`plan.ts:671`）、`failure.id ? [failure.id] : task.ids.slice(0,1)`（`plan.ts:698`）——**ledger 回填已经存在**。所以 F4′b 不需要"再造一个回填"，它真正要解决的是 `task.ids` 也为空的那三种路径（`ledgerForFailure` 的 `called.length>0 ? called : shown`，`plan.ts:567`）。结论不变（这三条路径真实存在，新会话轮询尤其常见），但**改法应该从"改 ledgerForFailure"改为"给 `capabilityOf` 加 §11.5 的第一来源"**，否则就是重复劳动 + 多一处状态写入。

**(b) F4′a 的类型影响面是 12 处 / 6 文件，不是 §10 列的 5 个源文件。**
`MediaErrorCode` 在 agent 层被显式引用的位置（实测）：

| 文件:行 | 签名 |
| --- | --- |
| `agent/types.ts:157` | `mediaCode?: MediaErrorCode`（+ §11.4 要加的 `mediaRetryable`） |
| `agent/capability/types.ts:50` | `reactsTo?: MediaErrorCode` |
| `agent/capability/state.ts:20` | `lastError: MediaErrorCode \| null` |
| `agent/capability/failure.ts:17,36,82,89` | `MediaFailure.code` / 动作表 / `mediaCodeOf` 返回与断言 |
| `agent/capability/plan.ts:585` | `rememberError(code: MediaErrorCode)` |
| `agent/capability/card.ts:233,264,280` | `escalatedHead` / `waitLine` / `terminalBlock` 的 `code` |

以及 `tests/unit/agent/capability/failure.test.ts` 的穷举断言：`expect(flat).toHaveLength(MEDIA_ERROR_CODES.length)` + `for (const code of MEDIA_ERROR_CODES)` —— **改成并集后这两条会直接变红**。这不是坏事（说明护栏在工作），但实施节点必须知道"改 5 个源文件"会变成"改 11 处签名 + 改穷举测试"，否则会在中途把 `as` 断言塞进去绕过 tsc（那是把类型护栏拆掉，禁止）。

### 11.7 F8 的边界：不设 mute，就必须换一个上限

§10.5 的 F8 写"**不设 mute**、不消耗 `waitPerTaskMax`"。方向对（一个可免费重试的失败不该被静音），但**不能无限量**：`wait` 有 `waitMuteTurns=2` 挡重复，`terminal` 有墓碑（`plan.ts:697,715`）挡重复，`recover` 有 `refreshes` 计数（`:601`）挡重复——**每一个动作都自带防重放**，`plan.ts:764-765` 的注释与 `AC-CG-11` 也明说了"同一个失败结果不能被回答两次"。F8 若什么都不设，同一段 `tool_result` 被重复规划时（客户端重发同一请求、流中断重试、harness 重放）就会把同一句话反复注入，每次还占掉一个注入块预算。

**最小改法**：新增 `retryPerTaskMax`（建议 2，`limits.ts` 与 `waitPerTaskMax` 并列），并以失败结果的 `tool_use_id`（`ToolResultSketch.id` 已有）去重；测试写一条"同一 tail 连发 3 次，只注入 1 次"。**这条不是洁癖**：注入层是"每请求最多一块"的预算制（`planContinuation` 只返回一个 `reacted`），一句重复的话会把本该出现的 card/reminder 挤掉。

### 11.8 F7 的字节预算：断言矩阵必须是 6 能力 × 2 语言 × 2 shell

`renderGuide` 的截断是 `while (… > guideMaxBytes) fitting.pop()`（`guide.ts:109-112`），而 `fitting` **只装 `Limits`**。所以"超预算"的后果不是文字被截断，而是**`Limits:` 一节整段消失**——正是 §评审结论·二 F4 ④ 担心的那件事。§10.7 验收 4 只验 `ai_video` 一条，不够：

- `ERROR_LINES` 是**不分语言**的常量（`guide.ts:50-57`），所以中英文增长的字节数相同；
- 但中文标题与 `statusLine` / `fieldLines` 的字节基数不同，`limits` 的 JSON 也不同（`aspectRatios` 数组很长）；
- `?shell=powershell` 的示例行更长（`--data-binary '@body.json'` vs `-d '…'`）。

验收应断言：**6 个能力 × {en, zh-CN} × {posix, powershell} = 24 组合，每个都满足 `byteLength ≤ 6144` 且 `Limits:` 四项（models / duration / aspectRatios / promptMaxChars，随能力而变）一个不少。** 现用约 2051 B 只是 `ai_video/en/posix` 组合的实测值，不能当其余 23 组的证据。

### 11.9 逐项边界审计（覆盖、最小性、新回归）

| 项 | 覆盖全部边界？ | 是不是最小改动？ | 会不会引入新回归？ |
| --- | --- | --- | --- |
| **F3′a 信封 `retryable`** | ✘ 只覆盖 `CapabilityRequestError`；`EgressError → egress_unavailable`（`_shared.ts:103-106`）与 `MediaError`（429/403 等，本来就不该 retryable）不同源 → **必须按 §11.3 一并覆盖 EgressError** | ✔ `extra` 通道已存在 | 低。但它是**对外契约的新字段**：`src/shared/api-docs/` 与 README §16 的错误信封说明要同步，否则契约测试漏检（§10.8 已提到 `?shell`，`retryable` 同理） |
| **F4′a 词表并集** | ✔ 6 个 job 码各有动作后类型完整 | ✔ 纯数据表 | **中**：12 处签名（§11.6b）+ 穷举测试变红；另外 `mediaCodeOf` 的正则变长，需确认 `CODE_PATTERN` 的 alternation 仍无前缀歧义（`invalid_provider_response` 两边都有，**只能出现一次**，否则 `join` 出重复分支） |
| **F4′b 归因** | ✘ 用 `pollPathFragment` 会在第二个异步能力上线后稳定归错（§11.5）→ 改用 `"capability":"…"` | ✘ 计划里"改 `ledgerForFailure` + 加 `HintSpec` 字段"是两处多余改动（§11.6a） | 中：归错能力会注入错卡，比不注入更伤 → 保留"全空就不注入"的安全阀 |
| **F8 `retry` 动作** | ✘ 无防重放（§11.7） | ✔ 一句话文案 + 一个 switch 分支 | 低-中：**必须补上限**，否则与 `AC-CG-11`（同一失败不回答两次）冲突，属于把旧护栏拆掉 |
| **F7 guide 平台化** | ✘ 验收只验一条（§11.8） | ✔ 一个入参 + 一个查询参数 | 中：`ERROR_LINES` 变长会挤掉 `Limits`（`guide.ts:111` 先丢 `Limits`）→ 必须 24 组合断言；`?shell` 非法值要和 `lang` 一样回 400（`guide/route.ts:17-21` 同风格） |
| **不做 F3′b（自动重发）** | — | — | **认可不做的理由**，但要把判断依据落到数据上：`error_detail` 里 `no HTTP answer:` 且含 `connect` 的行数（F5′ 已上线到仓库），而不是"主要诱因已消"这一推理 |
| **不做 F9（U+FFFD 守卫）** | — | — | **认可**。补一条实证支持：本次 `һֻ` = `D2BB D6BB` 在 UTF-8 下是 **两个合法的双字节字符**（U+04BB / U+05BB），一个 U+FFFD 都不产生 → 守卫拦不住同类，只会给假安全感 |

### 11.10 仍然薄弱、本轮无法验证的点（诚实标注）

- **§11.3 的 `egress_unavailable` 路径是静态推导**（读 `attempt.ts:534-535` → `:655-658` → `_shared.ts:103-106`），本轮没有绑机场做端到端实测（生产 `capability_provider_egress` 为空，改配置属于运维动作，不在诊断节点权限内）。它的"是否真的走到 `wait`"由 `failure.ts:52` 的常量决定，这一点是确定的。
- **§11.4 的 160 字符余量是算出来的**（121/147 字符），不是抓到的线上 tool result 原文长度；结论"必须解析期提取"不依赖这个精确值 —— 它依赖的是"`retryable` 排在 `code` 之后"这一结构事实（`api-helpers.ts:598`）。
- **仍未做端到端复跑**：需要在 Windows 客户端上用 `aragonagent-cli` 跑一次"5 秒约克夏小狗视频"，且**必须先部署第一批**（`grep -c applyConnectWindow` 与 `grep -c error_detail` ≥ 1）。在此之前，"Agent 体感变好"只能给验收标准，不能给实测。
- **本节点未验证 `src/shared/api-docs/` 是否已有"媒体错误信封"的字段清单**（未打开该目录）：若已有，`retryable` 与 `?shell` 两处要一起补；若没有，则需新增一节，工作量要算进第二批。

---

## 评审结论（迭代 2 · 第二轮评审）

### 一、根因证据审计：通过（§10 的判据成立，链路唯一）

1. **被引用的代码确实在失败路径上。** §10.3.2 的 8 跳 + §11.2 的补充核对全部逐行成立，且比原文更强：第一批之后 `unreachable` 在 `submit-video.ts:179-184` 就被 `throw` 出去，**不写 job 行**，唯一出口是 `_shared.ts:120-126` 的 502。这不是"可能相关"，是唯一通路。
2. **证据确实解释现象。** `wait` 的注入句（`card.ts:269-270`）与用户日志第 233 行的自述（"我先轮询两个 job 确认实际状态，不重复提交"）在语义上完全对应；`waitPerTaskMax=3` / `waitMuteTurns=2`（`limits.ts:160-161`）解释了"为什么之后就不说话了"。§10.3.2 的结论"这不是文案问题，是判据错位"**成立**：`FAILURE_ACTIONS` 以码为键，而"能不能重试"是逐次的 `kind:'aborted'` + `not_sent` 结论，两者不是同一维度。
3. **反例已排除，且我另排除了一个。** §10 排除了"任务级码只是没扩词表"这一单点解释（`capabilityOf` 只认提交路径）。我另外确认：把 `retryable` 挂到 `JobDto` 上（第一轮 F3 的原方案）确实恒为 false —— `submit-video.ts:179-184` 决定了 `not_sent` 根本不产生 job 行。**第一轮评审对 F3 的这一条改正，本轮复核为正确。**
4. **§10 的两处判断需要收紧**（§11.6）：ledger 回填已存在（`plan.ts:671/698`），F4′b 的缺口比它说的窄、改法比它说的更简单；`MediaErrorCode` 的类型影响面是 12 处 / 6 文件 + 1 个穷举测试，不是 5 个源文件。

### 二、三处必须补进方案的缺陷（本轮新增，均为实施阻断项）

| # | 缺陷 | 不修的后果 | 修法（最小） |
| --- | --- | --- | --- |
| 1 | **`egress_unavailable` 说同一句错话，F3′a 照不到**（§11.3） | 一旦按 §评审结论·二 F6 给媒体上游绑机场，劝退从"没有"变成"主路径"，且客户端连 `retryable` 都拿不到 | `_shared.ts:103-106` 用 `requestSent === false` 判 `retryable`；`FAILURE_ACTIONS.egress_unavailable` 与 `upstream_unavailable` 同路 |
| 2 | **`retryable` 落在 160 字预览之外**（§11.4） | F8 的 `retry` 分支成为死代码，`action` 永远是 `wait` —— **改完比不改更糟，因为静默** | `ToolResultSketch` 增 `mediaRetryable`，`sketchResult` 解析期提取，`classifyMediaFailure` 读该字段 |
| 3 | **`pollPathFragment` 归不到能力 + F8 无防重放**（§11.5、§11.7） | 第二个异步能力上线即归错；同一 tail 重放会把同一句注入无限次，挤掉 card/reminder | 归因改读 `"capability":"…"`（`JobDto` 自带）；`retry` 动作加 `retryPerTaskMax`（建议 2）+ 按失败结果 `tool_use_id` 去重 |

### 三、最终推荐修复（唯一）

> **第二批 = F3′a′ + F4′a + F4′b′ + F8′ + F7′，一次交付。**
> 五个字母项与 §10.6 同名，但按本轮收紧后的定义实施（带 ′ 的三个是**改法变了**，不是加了活）：
>
> - **F3′a′（信封判定，含 EgressError）** —— `_shared.ts:51-60` 与 `:103-106` 两处都写 `retryable`：`CapabilityRequestError` 取 `failure === 'unreachable'`；`EgressError` 取 `requestSent === false`。判据只有一个问题：**"这一字节发出去了吗"**，不是"错误是什么类型"。
> - **F4′a（词表并集）** —— `FAILURE_ACTIONS: Record<MediaErrorCode | JobErrorCode, FailureAction>`；6 个 job 码各一条动作；`submission_unknown` 的动作是 `wait`→**必须改为由信封决定**（`retryable:true` 才 `retry`，否则 `terminal`/`escalate` 的"停手交用户"）；`invalid_provider_response` **只在并集里出现一次**。同步改 12 处签名与穷举测试。
> - **F4′b′（归因，改判据）** —— `capabilityOf` 的第一来源改为结果文本里的 `"capability":"<id>"`，第二来源才是 `pathFragment`；**不给 `HintSpec` 加 `pollPathFragment`**，**不改 `ledgerForFailure`**；全空则不注入。
> - **F8′（retry 动作，带上限）** —— 新增 `'retry'`：注入"未发出、免费、可重试一次"，**不写 `mutedUntilTurn`**；同时新增 `retryPerTaskMax`（建议 2）与按 `tool_use_id` 去重，防同一 tail 重放。
> - **F7′（guide 平台化）** —— `GuideInput.shell` + `?shell=posix|powershell`（非法值 400，与 `lang` 同风格）；PowerShell 下示例改教 `--data-binary '@body.json'`；`ERROR_LINES` 增 `upstream_unavailable`（讲 `retryable` 语义）、`too_many_jobs`/`too_many_inflight`（"按响应的 `Retry-After` 等待"）、job 码**一句带过**（只加在 `isAsync` 能力上）；验收必须是 24 组合的字节断言。
>
> **明确不做**：F3′b（自动重发，双计费红线）、F9（U+FFFD 守卫，假安全感 —— §11.9 给出了 `һֻ` = 两个合法双字节字符的实证）。
>
> **顺序不可颠倒**：先部署第一批（现网仍是第一批之前，`grep -c applyConnectWindow` = 0），再上第二批。单独上第二批没有意义：`retryable` 的产地（`not_sent` 判据）在第一批里。

**为什么是"这五项 + 三处修正"而不是更多**

1. **这五项覆盖了用户两个诉求的全部**：第一个诉求（Agent 生成不了视频）由第一批止血、由 F3′a′ + F8′ 让失败变成"可重试的一次尝试"；第二个诉求（监察者指导）由 F4′a + F4′b′ + F7′ 构成 —— 认得出码、归得到能力、说得出下一步、给得出能跑的命令。
2. **每一项都是"一句话或一张表"**：F3′a′ 是三行、F8′ 是一句文案加一个分支、F7′ 是一个入参加几行常量；唯一带逻辑的是 §11.4 的解析期提取与 §11.5 的归因顺序，二者都有"读不到就不说话"的安全阀。
3. **三处修正的共同点是"防止静默失效"**：它们都不新增功能，只是让新功能在有前缀、有第二个异步能力、有重放时仍然成立。这正是本轮审计发现的全部风险形态。
4. **不扩大红线**：整批不触碰 `attempt.ts` 的重试骨架、不新增 `RetryKind`、不动 `MAY_BE_BILLED`、不在 `request_logs.error` 里塞长文本 —— 第一轮定的三条红线全部保留。

### 四、验收（在 §10.7 之上补齐三组，缺一不可）

§10.7 的 7 条继续有效，另加：

8. **`egress_unavailable` 也带判定**：单元测试直接构造 `EgressError(requestSent:false)` 走 `respondToMediaError`，信封必须含 `"retryable":true`；`requestSent:true` 必须为 `false`（同一个错误类、两种结论）。
9. **`retryable` 读得到（含前缀）**：夹具里放一条**带命令行前缀**的 502 结果（复刻用户日志 191-196 行的形态），`planCapabilityHints` 必须产生 `retry` 注入；把 `mediaRetryable` 去掉即红（证明它走的是解析期字段，不是 `preview`）。
10. **归因与防重放**：`GET /media/jobs/<id>` 的失败结果（文本内 `"capability":"ai_video"` + `"code":"submission_unknown"`）必须归到 `ai_video`；把 `"capability"` 删掉且无提交路径时，**零注入**；同一 tail 连发 3 次，`retry` 注入 1 次。
11. **guide 的 24 组合**：6 能力 × {en, zh-CN} × {posix, powershell}，逐个 `≤ 6144` 且 `Limits:` 一项不少。

### 五、本节点边界

**只修改了 `docs/diagnoses/agent-video-submission-unknown/analysis.md`**（新增 §11 与本结论）。未改任何业务代码（约束：修复是下一节点的活）、未 `git commit`、未触碰线上服务与生产库。上面全部代码引用均为当前工作区源码逐行核对的结果，行号以本文件写入时的工作区为准。

## 评审节点的复核与改动（第二批 F3′a′ / F4′a / F4′b′ / F8′ / F7′ 收尾）

> 本节由评审节点追加。结论：**第二批的五项都落在根因上，可以提交**；评审另发现 4 处（3 处实现不完整 + 1 处第一批遗留的 P0），已在源码中改正并补上护栏，不留 TODO。本节只记录复核与改动，不改上面任何诊断结论。

### 一、逐项复核结论（对 §评审结论（迭代 2）· 三 的每一项）

| 项 | 复核方式（当前工作区逐行核对） | 结论 |
| --- | --- | --- |
| **F3′a′ 信封判定（含 EgressError）** | `_shared.ts:51-66` 对 `CapabilityRequestError` 写 `retryable: error.failure === 'unreachable'`；`:109-118` 对 `EgressError` 单独一行写 `retryable: error.requestSent === false`。判据是「这一字节发出去了吗」，不是错误类型；两处都经 `extra` 追加，所以字段排在 `{ message, code }` 之后 | **对，且覆盖了 §11.3 的第二条出口**（机场链路）。`error-mapping.test.ts` 用四个 `CapabilityFailure`（unreachable / upstream_error / submission_unknown / aborted）证明同一码四种结论，再用 `EgressError` 的 `requestSent` 两种取值证明同一个类两种结论；`guards.test.ts:752-756` 把 `capability_unavailable` 的信封也钉到 `retryable:false`（同一条函数、另一种码） |
| **F4′a 词表并集（33 码）** | `media/types.ts:414-423` 新增 `MediaFailureCode = MediaErrorCode \| JobErrorCode`；`failure.ts:58-99` 的表 33 键；`:102-105` 的 `MATCHABLE_CODES` 用 `new Set` 去重，`invalid_provider_response` 只出现一次（§11.9 担心的重复 alternation 不存在）。`retry` 的表值为空（由信封决定），`submission_unknown → terminal`、`asset_download_failed → wait`、三个「任务已结束」码 → `escalate` | **对**。§11.6(b) 说的 12 处签名全部改到（`types.ts:158`、`capability/types.ts:50`、`state.ts:20,28`、`failure.ts:25,58,138`、`plan.ts:54,592`、`card.ts:233,268,289,302`），没有用 `as` 绕过 tsc。`failure.test.ts` 的穷举断言被加强为「33 码各一次 + `Object.keys(FAILURE_ACTIONS)` 与码表排序相等」，比方案更难被悄悄放宽 |
| **F4′b′ 归因（改判据）** | `failure.ts:193-196` 的 `capabilityOf` 第一来源是 `mediaCapabilityOf`（结果文本里的 `"capability":"<id>"`），第二来源才是 `pathFragment`；`catalog.ts` 与 `ledgerForFailure` 都没改（§11.5 / §11.6a 要求的正是「不加 `pollPathFragment`、不改 ledger」） | **对**。`mediaCapability` 与 `mediaRetryable` 都在两个协议解析器的 `sketchResult` 里解析期提取（`agent/types.ts:158-170`），因此带命令行前缀的真实结果也读得到；`failure.test.ts` 的 poll 夹具归到 `ai_video`，把 `"capability"` 删掉且无提交路径时零注入（「宁可不说」的安全阀仍在） |
| **F8′ retry 动作（带上限）** | `plan.ts:703-733` 的 `retryFailure`：不写 `mutedUntilTurn`，双上限 = `retries >= retryPerTaskMax`（`limits.ts:167` = 2）+ `retriedResultIds` 按 `tool_use_id` 去重；`card.ts:289-294` 的一句文案明说「没到上游、没计费、现在免费、只做一次」。`TaskLedger` 的 14 个字段在 `copyOf`（`state.ts:63`）与 `carryLedger`（`plan.ts:219`）里都拷贝了 | **对**。§11.7 的两条防重放都实现了，且 `closure.test.ts` 用「同一 tail 连发 3 次只注入 1 次」把 `AC-CG-11` 钉住；`usage-trace.test.ts` 的夹具同步补齐，否则 `carryLedger` 会把重试计数清零 |
| **F7′ guide 平台化** | `guide.ts:30-36` 的 `GUIDE_SHELLS`、`:92-99` 的 `BODY_NOTE`、`:113-124` 的 `exampleLine`（powershell 走 `curl.exe … --data-binary '@body.json'`）、`:65-88` 的 `ERROR_LINES` 三条新增 + `JOB_CODE_LINE`（`:128-130` 只给 `isAsync`）；`guide/route.ts:30-33,55` 的 `?shell` 非法值 400（与 `lang` 同形） | **对**。§11.8 要求的 24 组合由新文件 `tests/unit/agent/capability/guide.test.ts` 逐组断言「≤ `guideMaxBytes` 且 `Limits:` 一项不少」；集成用例另外证明 `?shell=powershell` 有 `--data-binary`、无 `-d '`，`?shell=cmd` 回 400 |
| **契约与文档同步** | `DOCS_VERSION` 1.9.0、`capability-guide` 的 `shell` 字段（默认 posix）、`docs.field.shell` 中英、README §17.11.3、`.claude-index` 两处行数登记（2862） | **对**，`readme-contract` 与 `docs-contract` 都按同一口径复算并通过 |

### 二、评审发现并改正的 4 处

1. **P0（§缺陷 9 落地）：`next dev` 被 `node:net` 打坏。** 评审先复现再动手：`npx next dev` 的日志是 `Module build failed: UnhandledSchemeError: Reading from "node:net" is not handled by plugins`，`POST /api/admin/session` 回 **500**（`src/instrumentation.ts` 本批未改动，所以这不可能是第二批引入的）。修法完全按 §缺陷 9 的「下一轮最小修法」：`applyConnectWindow` 与 `FAMILY_ATTEMPT_TIMEOUT_MS` 挪到新文件 `src/lib/net-window.ts`（那个文件自己说明「只能从 nodejs 正分支动态加载」），`instrumentation.ts:12-16` 在 `NEXT_RUNTIME === 'nodejs'` 分支里 `await import('@/lib/net-window')` 后调用；`tests/unit/instrumentation.test.ts` 改从新模块导入，并新增一条护栏——**`src/instrumentation.ts` 的源码不得出现任何 `node:` 说明符**（这正是两次事故的共同形态，文字注释里的 `node:net` 不触发该断言）。生产行为逐字不变：仍是 nodejs 分支第一句、仍设 1500 ms；运维的 `grep -c applyConnectWindow src/instrumentation.ts` 仍为 2（解构 + 调用），§10.7 验收 7 不受影响。修后 dev 日志为 `Compiled /instrumentation in 1512ms`，同一个 `POST` 回 **400**。
2. **`retry` 动作没有写 `lastError`。** `TaskLedger.lastError` 的注释语义是「本任务最近回答的码」，`wait`（`plan.ts:685`）与 `escalate`（`:658`）都写，`retry` 原先只写计数，会让账本停在上一次失败上。已在 `plan.ts:722-733` 补 `lastError: failure.code`，并把这句理由写进注释（只解释为什么）。
3. **`capabilityOf` 重复实现了 `"capability":"…"` 的匹配。** 第二处实现既不看 2000 字符预算也不反转义，与解析期的三个提取器不一致。改为直接复用 `mediaCapabilityOf`（`failure.ts:193-196`），一条正则只留一处实现。
4. **公开错误参考没写 `retryable`。** §10.8 把这件事列为「未验证」、§11.10 又要求 `?shell` 与 `retryable` 一起补；上一节点只补了 `?shell`，`retryable` 仅出现在 guide 的散文里。已在 `docs.error.upstream` / `docs.error.egress` 的中英各补一句判据，并在 `docs-contract.test.ts` 加断言：两个携带该字段的码在两种语言里都必须提到 `retryable: true`。顺带给 guide 的 `upstream_unavailable` 一行补了收尾一句「它只回答一个问题：原样重发这一次现在是否免费」，因为 `429 upstream_rate_limited` 上该字段是 `false`（见下）。补完之后 24 组合的最大一组从 2956 B 变为 **3058 B**（ai_video / zh-CN / powershell），余量 3086 B，README 的实测数字已同步。

### 三、判定「不改」的两处（附理由）

- **`429 upstream_rate_limited` / `upstream_timeout` 的信封带 `retryable:false`。** 字段的判据是「这一字节发出去了吗」，被限流的请求确实到了上游，所以 `false` 是正确的值；「按 `Retry-After` 再试一次」由码自己的句子承担。让两种读法不打架的办法是**把判据写清楚**（guide 与错误码参考各补一句），而不是让 `retryable` 随码分叉——那等于把它重新变回「码的属性」，正是本批要治的病。
- **`wait` 的静默窗口仍会吞掉紧随其后的 `retry`。** `plan.ts:816-817` 的 mute 判定发生在分类之前，所以一次 `wait` 之后的两轮内，即使下一条结果是 `retryable:true` 也不会注入。§11.7 只要求「`retry` 自身不设 mute」，动这里会牵动 `AC-CG-11` 的「每请求最多一块」预算，而线上目前没有「连续两种失败」的证据，留待下一轮按数据决定。

### 四、本节点门禁（全部实跑，日志在 `.dev-logs/`）

| 门禁 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `npm run typecheck` | 通过（0 错误） |
| 生产构建 | `npm run build` | 通过，全部路由编译成功 |
| 单元 + 组件 | `npx vitest run tests/unit/agent tests/unit/media tests/unit/api-docs tests/unit/instrumentation.test.ts` | 168 文件 / 3974 通过 / 3 跳过 |
| 集成（能力面） | `npx vitest run --config tests/integration/vitest.config.ts tests/integration/agent-capability.integration.test.ts` | 10 通过（含「上游指向关闭的高端口 45999 → 502 + retryable:true → action:retry」与 `?shell` 三个断言） |
| UI / 文档契约 | `npx vitest run --config tests/ui/vitest.config.ts` | 168 文件 / 3139 通过 / 2 跳过（含 README 2862 行的复算） |
| 开发服务器 | `npx next dev -p 3124` + `POST /api/admin/session` | `Compiled /instrumentation in 1512ms`；`POST` 由 500 变 400 |

> 补充：上表的 UI 一行跑在评审最后两处字符串改动之前（README §17.11.3 的实测数字、guide 里 `retryable` 的判据说明），提交前又单独复跑了受影响的两个文件：`npx vitest run --config tests/ui/vitest.config.ts tests/users-admin-ui/readme-contract.test.ts tests/ui/pages.test.ts` → 2 文件 / 112 通过（README 2862 行的复算就在其中）。

> 说明：`npm test` 的 include 只有 `tests/unit/**`，集成与 UI 两套各有自己的 `vitest.config.ts`，所以上表分开列命令；这也解释了为什么「改了源码、`npm test` 仍全绿」不能单独当证据。

