# 设计交付核对记录

本记录只覆盖方案设计节点，业务实现和实施测试由后续节点执行。

## 已交付

- 方案：`docs/plans/api-invocation-docs/spec.md`，v1。
- 本轮备用定位：`docs/plans/api-invocation-docs/blackboard-fallback.json`。
- 已阅读 README、CLAUDE、项目索引，并核对导航、外壳权限、现有示例生成器、媒体 DTO、适配器与实际客户端路由。

## 已实际执行的检查

| 检查 | 结果 |
| --- | --- |
| 文档 UTF-8 可读，无替换字符，代码围栏配对 | 通过 |
| 所需章节及完整设计内容 | 13 个主章节，包含概述、架构、接口、数据模型、文件计划、工作包、测试和风险 |
| 篇幅 | 754 行，43,956 字符，按空白拆分 4,363 词，超过任务最低要求 |
| 文件计划 | 58 个唯一条目；18 个拟修改的既有文件路径全部存在 |
| 当前客户端接口覆盖 | 实际扫描得到 14 个 route 文件、15 个显式操作，全部在方案中说明 |
| 六类能力集合 | 与 `CAPABILITY_IDS` 中六个 id 逐项核对通过 |
| 业务错误与任务错误 | `MEDIA_ERROR_CODES` 28 项、`JOB_ERROR_CODES` 六项全部覆盖 |
| 本轮定位 | JSON 中 path、slug、doc、deliverable 与实际方案一致；明确 remote_written=false |
| Markdown 表格形状和行尾空白 | 校验通过；修正了参数枚举中未转义的竖线和标题行尾空格 |
| Git 可见性 | `git status --short --untracked-files=all -- docs/plans/api-invocation-docs` 可见新增文档 |
| 修改范围 | `git diff --name-only` 无既有受跟踪源码改动；原有未跟踪 `deploy/` 未触碰 |

静态校验通过标记为 `DESIGN_VALIDATION_PASS`。核对使用 Python 从磁盘读取真实文档和源码，不生成业务实现文件。

额外运行了 `git diff --no-index --check -- NUL docs/plans/api-invocation-docs/spec.md`。修正行尾空白后没有 whitespace 错误输出；该命令因比较空文件与新增文件而退出 1，并提示 Git 的 LF/CRLF 转换，不能将它记为退出码 0 的构建或测试结果。

## 本节点未运行的检查

没有执行 typecheck、Vitest、production build、浏览器功能验收、Skill 安装或真实 API 调用。当前任务只允许编写设计；方案第 11 节已给下游列出相应命令和证据门槛。本记录不宣称功能已经实现或实施测试通过。

## 调度器运行限制

在开始阶段实际调用三次 `put --kind plan --id current`，均返回 `Error: environment variable TASK_SERVER_URL is not set.`；progress 也因相同原因失败。没有可恢复的 TASK 运行变量，不能凭空猜测服务器地址或冒充远端写入。

备用 JSON 保存明确定位。完成上报按任务文件要求进行重试；CLI 不可用时，仅允许更新当前任务板的 Subtask #0，其他子任务不变。最终完成状态与上报结果以任务板本节点字段为准，本记录不宣称服务端已经记录成功。
