# Agent Skill 安装与自动连接：最终代码评审

基线：`fad42df53f5f9bd3c9d7652c11cecc284f12e870`。评审日期：2026-11-19。
对应任务节点 #3；功能契约为本目录 `spec.md` v2，含实施纠偏与最终评审修订。

## 范围与覆盖

逐项核对原 58 项文件计划及实施补充的 15 项契约文件；评审增加一项轮询竞态测试，
最终为 74 项源码、测试和项目文档路径。检查公开导航、游客权限、本人安装记录、
票据与 Key 生命周期、加密轮换、四目标两终端安装、恢复文件与调用工具。
未修改业务范围外的启停脚本、部署目录、测试配置或依赖。

独立审查分别覆盖服务端、安装器、页面和调用工具。根节点核对差异、方案文件清单、
回归证据、尺寸限制和最终提交边界；所有发现直接修复，无遗留 TODO。

## 发现与修复

| 编号 | 级别 | 问题与修复 | 行为回归 |
| --- | --- | --- | --- |
| CR-01 | P2 | 外部已吊销 Key 在对账前占活动票据名额；创建事务直接查询真实 Key 状态 | 发放并兑换五张票据，从个人 Key 路径吊销，再立即创建成功 |
| CR-02 | P2 | 完整 SSE 事件与分隔符同块到达可绕过大小上限；解析前按 UTF-8 字节数检查 | 单块、跨块、65536/65537 字节、多字节边界 |
| CR-03 | P2 | 旧轮询失败可覆盖较新的吊销操作状态；失败响应同样校验请求版本 | Hook 生成、轮询、开始吊销后拒绝旧 Promise，新状态不变 |
| CR-04 | P3 | 安装入口 docstring 与索引旧段落描述过期；改为实际受控升级、纯文档与自动连接行为 | 注释和文档修正；原安装器行为回归继续执行 |

前三项均先运行新增测试确认失败，再最小修复并确认通过。
证据分别为 `verify/review-slots-red/green.*`、`verify/review-runtime-red/green.*`、
`verify/review-poll-red/green.*`；JSON 保存真实退出码，日志保留完整 UTF-8 输出。

## 验证方式与证据归属

本节点重新运行单元、UI、集成全量、类型检查及生产构建。
命令通过前序 `verify/run-check.mjs` 执行，每 20 秒输出心跳，记录日志、耗时及退出码。
命令使用仓库真实的三套配置，未跳过用例、关闭 Git hooks 或放宽断言。

| 门禁 | 最终结果 | 日志与退出码前缀 |
| --- | --- | --- |
| 单元全量 | 247 文件、5399 项通过，退出码 0 | `verify/review-unit-final` |
| UI 全量 | 126 文件、2432 项通过、2 项既有跳过，退出码 0 | `verify/review-ui-final` |
| 旧文档与本功能集成 | 2 文件、28 项通过，退出码 0 | `verify/review-feature-integration` |
| 集成全量 | 19 文件通过、1 文件失败；300 项通过、1 项失败，退出码 1 | `verify/review-integration` |
| 类型检查 | 退出码 0 | `verify/review-typecheck-final` |
| 生产构建 | 编译、类型验证与静态页面生成成功，退出码 0 | `verify/build-review` |
| README/索引最终复查 | 2 文件、68 项通过，退出码 0 | `verify/review-index-final` |

最终命令（从项目根目录逐条执行）：

```text
node node_modules/vitest/vitest.mjs run --maxWorkers=1 --minWorkers=1
node node_modules/vitest/vitest.mjs run --config tests/ui/vitest.config.ts
node node_modules/vitest/vitest.mjs run --config tests/integration/vitest.config.ts --maxWorkers=1 --minWorkers=1
node node_modules/typescript/bin/tsc --noEmit
node node_modules/next/dist/bin/next build
node --check public/api-docs/install.mjs
node docs/plans/agent-skill-onboarding/verify/source-sizes.mjs
git -c core.safecrlf=false diff --check
```

首轮单元全量并行于审查修复，记录 4 项失败：1 项使用尚未修复的安装名额逻辑，
以及安装器的 1 项 Windows rename EPERM 和 2 项 15 秒超时。保留 `review-unit.*`，
固定最终代码后改为单工作进程全量复跑，5399 项全部通过；未扩大生产重试次数或跳过用例。
额外 README 定向命令曾误用不存在的 `tests/users-admin-ui/vitest.config.ts`，未收集测试；
该目录实际由 UI 配置覆盖。最终使用正确配置全量通过，索引修订后再次定向通过 68 项。

浏览器证据来自实施节点，本节点只读复核其报告和 375px/1440px 截图，
没有把前序浏览器验收表述为本次重新执行。详细交互记录见 `verify/results.md`。
本节点新增的 SSE 和旧轮询缺陷分别用真实工具子进程与 Hook 回归验证。

## 平台与运行限制

- Windows 原生 ACL、真实 PowerShell 安装及 Git Bash 指令证据已由实施节点提供。
  本机 WSL 缺失系统盘、无 Docker，原生 Linux/macOS 的 0700/0600 验证仍未完成；
  不声称 AC-18 的 POSIX 权限部分通过。
- 本次全量集成失败为未修改的 `tests/integration/scripts-runtime.test.ts:1423`：
  stub upstream dies mid-run 场景在子脚本停机后仍报告端口 3000 监听，
  缺少测试期待的“收尾停机完成”。它与前序实施节点的 stats-history 失败不同，
  与更早轮次已有的中途停机失败一致。本功能相关集成全部通过，未修改启停脚本、
  未跳过失败，也不称全量集成全绿。全量结束后只读检查 3000 已无监听。
- `TASK_SERVER_URL` 未注入；黑板读取、三次 plan/current 写入和 progress 均未到达远端。
  按任务文件明确授权，在全部工作完成后使用 CLI 上报、检查重试结果，必要时仅回写
  本地任务板 Subtask #3。远端状态不能视作已确认。
- 前序自动审批已拒绝删除部分隔离测试项目和数据库；保留这些运行资料，不绕过拒绝，
  不将它们纳入提交。此前的 `verification.md` 和 `blackboard-fallback.json` 保持原样。

## 提交边界

提交范围为 74 项计划文件加 5 份方案与验收文档，共 79 个明确路径；逐个具体路径暂存，
再比较暂存清单与预期清单。`verify/review-file-coverage.json` 保存完整预期清单，
源码尺寸核对无遗漏、无新增文件/函数行数超限。排除 `.agentmesh`、`.next`、日志、截图、数据库、
临时脚本、测试连接和既有 `deploy/`。提交使用 `feat:` 前缀并执行 `git log -1 --stat` 核对。
索引目录受既有 ignore 规则影响，普通暂存被拒绝；仅对方案明确列出的两个索引文件
使用具体文件路径的 `git add -f`，不放开目录、不修改 ignore 规则。

## 结论

本功能代码审查通过：3 项 P2 和 1 项 P3 已修复，没有尚未处理的 P0/P1/P2。
单元、UI、功能集成、类型检查及生产构建均有本节点新证据；整体集成仍有上述既有失败，
原生 POSIX 权限尚待 Linux/macOS 验证，因此不声称全量发布验收全部通过。
