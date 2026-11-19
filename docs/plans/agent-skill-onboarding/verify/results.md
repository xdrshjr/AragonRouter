# Agent Skill 安装与自动连接：实施及验收记录

日期：2026-11-19。对应本轮代码开发节点 #2，基于 `../spec.md` 的 v2 方案。
基线 HEAD：`fad42df53f5f9bd3c9d7652c11cecc284f12e870`。

## 交付范围

- 增加公开的 `/console/install`，桌面和移动导航均位于「调用文档」上方；
  提供中英文、四种 Agent 目录、两种终端、项目名称、连接状态及最近连接管理。
- 登录后发放十分钟票据。安装器通过 stdin 接收票据，兑换本人专属个人 Key，
  将网关地址和凭据写入项目 Skill 的私有目录，不要求用户另设环境变量。
- 本地 `scripts/aragon.mjs` 自动读取配置；支持发现检查、规范 API 请求、
  JSON/SSE/二进制响应及输出文件，执行请求前校验方法和路径白名单。
- 新增一张安装表和五个路由文件；本人归属、事务内幂等兑换、确认清密文、
  超期同步鉴权、会话失效、取消/吊销、限额、后台对账和密钥轮换均接入既有机制。
- 保留旧公开文档和无票据安装；安装器提供摘要校验、原生 ACL、Git 保护、
  stage/backup/journal 恢复、明确的连接替换及 Windows 临时文件锁有限重试。

原 58 项文件计划全部落实。实施发现的遗漏与平台行为先记录于方案 IM-01–IM-08，
再补齐必要的契约测试和登记文件，最终计划为 73 项；未增加依赖。
`file-plan-coverage.json` 确认 73 项均存在并修改、无计划外业务路径；
`source-sizes.mjs` 检查新增/修改行、函数和文件尺寸，输出无问题。
最终安装器 998 行。README 保留原文件既有行尾，差异限于功能说明。

## 自动化门禁

每项长任务由 `run-check.mjs` 输出 20 秒心跳，将 UTF-8 输出和真实退出码
分别保存为同名前缀的 `.log`、`.json`。以下不是依据日志中个别 PASS 推断的结果。

| 检查 | 真实结果 | 证据 |
| --- | --- | --- |
| 类型检查 | 退出码 0 | `typecheck-verified.json`、`typecheck-verified.log` |
| 生产构建，最终 | 退出码 0，静态页面与路由生成成功 | `build-gate.json`、`build-gate.log` |
| 全量单元，最终 | 247 文件、5394 项通过，退出码 0 | `unit-gate.json`、`unit-gate.log` |
| 全量 UI | 125 文件、2431 项通过、2 项既有跳过，退出码 0 | `ui-gate.json`、`ui-gate.log` |
| 旧文档及本功能最终集成 | 2 文件、28 项通过，退出码 0 | `integration-rerun.json`、`integration-rerun.log` |
| 全量集成 | 19 文件通过、1 文件失败；299 项通过、1 项失败，退出码 1 | `integration.json`、`integration.log` |
| Windows 临时 rename 故障注入 | 两次 EPERM 后第三次成功，只兑换一把 Key；退出码 0 | `rename-retry.json`、`rename-retry.log` |
| 本地调用工具 | 7 项通过，含真实短写回归；退出码 0 | `runtime-final.json`、`runtime-final.log` |

可复现命令（从项目根目录执行；最终门禁完整输出见对应日志）：

```text
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vitest/vitest.mjs run --maxWorkers=2 --minWorkers=1
node node_modules/vitest/vitest.mjs run --config tests/ui/vitest.config.ts
node node_modules/vitest/vitest.mjs run --config tests/integration/vitest.config.ts
node node_modules/vitest/vitest.mjs run --config tests/integration/vitest.config.ts tests/integration/api-docs.integration.test.ts tests/integration/skill-install.integration.test.ts --maxWorkers=1 --minWorkers=1
node node_modules/next/dist/bin/next build
node --check public/api-docs/install.mjs
node docs/plans/agent-skill-onboarding/verify/source-sizes.mjs
git -c core.safecrlf=false diff --check
```

构建和浏览器运行均使用独立测试数据库、测试密码和禁用后台上游工作的环境；
未读取开发者的业务数据库或调用真实付费生成。测试服务器仅监听本机。

## 关键回归证据

- 仓储测试验证管理员也只能得到个人 Key、未兑换不创建 Key、重复兑换同 Key、
  确认清密文、确认幂等、到期 410 真正提交吊销、无效票据不竞争写锁、
  五张活动票据限额、名称 64/65 边界、origin 和本人权限。
- 真实会话集成验证四个目标目录均无需环境变量即可由本地工具发现能力并调用；
  复制出的 PowerShell 和 POSIX 指令均实际执行，票据通过 stdin 输入。
  另验证并发兑换、取消/确认竞争、跨用户 404、双凭据拒绝及 HTTP 安全响应头。
- 子进程安装回归覆盖 19 个 journal/备份/提升/确认/清理崩溃窗口，
  包括部分凭据、确认临时文件和部分备份清理；重新运行保持同一 Key。
  完整 stage 可在清单不可用时恢复；确认未知保留私有备份，明确拒绝恢复旧连接。
- 增补纯文档 journal 恢复、纯文档模式拒绝触碰待确认连接、
  同票据确认后重跑不下载、不改 mtime，以及完整私有配置的替换/回滚回归。
- 在真实 Git 仓库执行 `git add .`，凭据及恢复材料未入 index；
  正常暂存公开 ignore 后可以重跑；强制跟踪秘密路径则退出 4。
  项目路径含方括号及中文，路径查询使用 literal pathspec 与 NUL 分隔。
- 调用工具拒绝损坏配置、环境变量串改、绝对 URL、管理接口及重定向；
  HTTP 200 下的 HTML、非法 JSON/UTF-8、SSE 错误和断流也返回失败。
  304 无正文成功；输出冲突在请求前拒绝；真实短写钩子验证输出完整。
- 独立实施评审发现并修复：无效票据写锁、部分备份清理恢复、完整暂存恢复、
  创建响应未知后的无路可退、完成后残留复制状态、200 协议失败及文件短写。

## 真实浏览器验收

使用 ego-browser 独立任务空间和动态本机端口，运行脚本为 `browser-01.mjs`
至 `browser-22-finish.mjs`。实际从安装页复制指令，在临时项目中执行 PowerShell，
等待服务端确认后检查页面；没有用静态渲染替代交互验收。

| 场景 | 结果及证据 |
| --- | --- |
| 游客访问与登录入口 | 页面可阅读，打开登录弹窗；`install-guest-en-1440.png` |
| 实际安装后的确认 | 真实 Key 和票据均不在普通 DOM，复制按钮禁用；`browser-checks.json`、`install-confirmed-1440.png` |
| 完成后修改目标/语言 | 未发送 DELETE，旧连接保持有效；`browser-checks.json` |
| 移动布局及导航 | 375px 无横向溢出，安装/文档/设置顺序正确；`install-zh-mobile-375.png`、`install-mobile-navigation.png` |
| 中英文桌面 | 通过 CDP 设置实际 CSS 宽度 1440；`install-zh-1440-final.png`、`install-guest-en-1440.png` |
| 剪贴板失败 | 复用同一票据、仅一次 POST；手动框聚焦全选，关闭清除票据 |
| 键盘焦点 | 首次记录发现关闭后未归还焦点；修复后 `browser-18.mjs` 的等待断言通过并输出 focusRestored=true |
| 取消及吊销 | 无正文 DELETE 实际成功，专属 Key 吊销后本地工具退出 3；`browser-recovery-checks.json` |
| 创建响应丢失 | 历史查询恢复孤立安装，取消后可重新生成，未重复 POST；`browser-recovery-checks.json` |
| 隐藏页、过期及退出 | 隐藏时停止查询，服务端到期后禁用复制；退出清空历史与票据；`browser-lifecycle-checks.json`、`install-expired.png` |
| 本地时钟前跳一天 | 剩余 600 秒到 599 秒，未提前过期；`browser-clock-checks.json` |

`install-confirmed-1440.png` 是较早截图，实际窗口更宽，文件名不代表测量值；
1440px 结论使用上述最终 CDP 截图与 `browser-clock-checks.json`。
`browser-copy-checks.json` 保留首次焦点失败记录；修复后结论来自脚本 18 的实际断言。
`browser-lifecycle-checks.json` 的早期 clock 字段误选了侧栏文字，
不能作为时钟证据，最终时钟证据为单独的 `browser-clock-checks.json`。

## 失败、修复及仍有的限制

1. 全量集成失败位于未修改的 `tests/integration/scripts-runtime.test.ts:2019`，
   stats-history 场景的 `test-api.ps1` 收尾检查报告端口 3000 仍在监听。
   不是本功能断言失败，也不是上轮的 stub dies 用例；本次未改动启停脚本，
   未跳过失败测试，未将全量集成写成全绿。随后只读核对 3000 已无监听。
2. 中间安装测试曾在并发构建/测试负载下超过 15/30 秒，并真实遇到目录 rename EPERM。
   在方案 IM-08 记录后实现最多三次的 EPERM/EBUSY 重试，不复制降级或放宽 ACL；
   注入两次拒绝的真实子进程回归通过，最终旧文档及本功能集成 28/28 通过。
   初次失败日志 `connected-verified.log`、`feature-integration-final.log` 保留。
3. 首次最终集成命令写错配置路径，未执行用例即退出 1，记录在
   `integration-verified.log`；改为仓库真实配置路径后使用 `integration-rerun` 完整复跑。
4. Windows 原生 SID/DACL 已通过实际安装验证；POSIX shell 已通过 Git Bash 实际执行。
   但本机 WSL 的 Ubuntu 缺少 ext4.vhdx，启动报 Wsl/MountDisk/ERROR_FILE_NOT_FOUND，
   且无可用 Docker；原生 POSIX 文件系统的 0700/0600 尚无运行证据。
   因此 AC-18 的 POSIX 权限部分仍需下游在 Linux/macOS 验证，不能声称 33 项全部通过。

最终完整单元门禁包含新增的第 29 个 connected-installer 用例，全部通过；
此前 `unit-verified.log` 的 5393 项是在该用例加入之前采集，不作为最终数量。

## 交接与提交边界

未暂存、未执行 git commit；提交由下一节点负责。既有未跟踪 `deploy/` 保持原样。
本目录的截图、运行脚本、日志和退出码为验收资料，业务提交应精确选取方案涉及的文件，
不要把运行产物、`.agentmesh` 或测试凭据纳入提交。
前序 `../verification.md` 和 `../blackboard-fallback.json` 保持不变，前者仍为 v1 证据。

浏览器任务空间已用 `browser-22-finish.mjs` 结束，独立服务进程及其子进程已停止；
最终只读核对端口 50628 和 3000 均无监听，三个已知浏览器服务 PID 均不存在。
日志/脚本的文本扫描未发现完整 `ar-` Key 或完整安装票据。

清理有平台限制：自动审批两次以 `blocked by policy` 拒绝递归删除测试项目，
第二次使用事先逐一核实且无链接的固定绝对路径仍被拒绝。未改用其他工具绕过拒绝。
因此 `browser-project-UsckLa/`、`connected-5pEvDN/`、`connected-wyPWMR/`
及 `browser-test.db`、`browser-test.db-wal`、`browser-test.db-shm` 保留在本目录。
它们仅属于隔离测试，浏览器连接已吊销；请勿暂存或提交这些项目和数据库。

最终 `git diff --check` 退出码 0，暂存区为空，HEAD 保持上述基线。
后续仅按任务文件的完成上报流程处理 Subtask #2，不改写其他节点。
