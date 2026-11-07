# 复核探针（verify/）

本目录是 `../spec.md` 的**证据来源**，不是产品代码，也不属于 `src/` 或 `tests/`。

| 文件 | 作用 | 对应验收项 |
|---|---|---|
| `live-subscription-probe.ts` | 用**已交付**的 `fetchSubscription` + `parseSubscription` + `engineForProtocol` 打真实订阅，输出传输体积、`subscription-userinfo`、格式探测结果、协议分布、唯一指纹数、引擎可拨性、去重记账（`kept/duplicateEndpoint/informationalEntry/superseded`） | AC-1、AC-18、附录 A |
| `sync-probe.ts` | 在 `:memory:` 数据库上跑**已交付**的 `createAirport` + `syncAirport`（dry-run → apply → 再 apply），再建一个 provider、绑定机场并取 `previewEgressPlan`；同时用 `assertSubscriptionUrl` 跑 6 组封禁地址 | AC-1、AC-2、AC-12、AC-18 |
| `results/live-subscription.json` | 上面第一个探针在 2026-11 复核轮的真实输出（URL 已打码），`spec.md` §B 的数字出自它 | 证据留痕 |
| `results/sync.json` | 第二个探针的真实输出（**v3 轮次**：`dry-run added=0`、`summary healthy=40/unsupported=0`）。这两组数字正是被 C-1／C-2 修掉的旧行为，保留它是为了让 §B-7 与 §C-D-1 的更正有据可查；今天重跑同一个探针会得到 `dry-run added=40` 与 `healthy=0/unsupported=40`。**不要把本文件当作当前行为的判据**，当前行为的判据是 `tests/unit/airports/sync.test.ts` 与 `tests/unit/airports/engine.test.ts` | 证据留痕（历史）|

| `doc-check.py` | 文档体检：每张表的列数是否与表头一致（忽略 `\|` 转义）、必填章节是否齐全；输出写 `results/doc-check.txt` | 文档完整性 |

## 为什么放在这里

- 这两个探针会访问真实订阅、会临时建库，不适合进 `tests/`（会改变评审门槛里"三套测试"的计数），但它们证明的是**设计文档里的数字**，所以随文档一起版本化。
- 订阅 token **不写进任何文件**：`SUBSCRIPTION_URL` 从环境变量读，输出里的 hint 一律经过 `redactSubscriptionUrl()`。

## 复现方法（PowerShell，仓库根目录）

```powershell
npx esbuild docs/plans/airport-egress-pool/verify/live-subscription-probe.ts `
  --bundle --platform=node --format=esm `
  --outfile=docs/plans/airport-egress-pool/verify/.build/live-subscription-probe.mjs

npx esbuild docs/plans/airport-egress-pool/verify/sync-probe.ts `
  --bundle --platform=node --format=esm --external:node:sqlite `
  --outfile=docs/plans/airport-egress-pool/verify/.build/sync-probe.mjs

$env:SUBSCRIPTION_URL = 'https://<airport-host>/<path>?token=<token>'
$env:ENCRYPTION_KEY   = -join ((1..64) | ForEach-Object { '{0:x}' -f (Get-Random -Max 16) })
$env:DATABASE_PATH    = ':memory:'

node docs/plans/airport-egress-pool/verify/.build/live-subscription-probe.mjs
node docs/plans/airport-egress-pool/verify/.build/sync-probe.mjs
```

> Windows 控制台是 GBK，直接 `echo` 含 emoji 的节点名会抛 `UnicodeEncodeError`。要落盘就用
> `node ... > report.json`（PowerShell 用 `| Out-File -Encoding utf8 report.json`），不要经 `python -c print`。

`.build/` 是构建产物目录，已在本目录 `.gitignore` 里忽略。
