# 设计静态核对记录

本记录针对方案设计节点，未实施业务功能，不代表产品测试通过。

## 产物与范围

- 方案：`docs/plans/agent-skill-onboarding/spec.md`。
- 基线：`fad42df53f5f9bd3c9d7652c11cecc284f12e870`。
- SHA-256：`f0251d7ee5a51c91a489293840cafdc7a671d3ffb3f6371979d1b49e66a39c9a`。
- 实际统计：852 行、33686 字符、3681 个按空白分隔的词项；达到至少 800 字/词要求。
- 十二个一级设计章节覆盖概述、技术设计、文件计划、接口、数据、测试、风险及回退。
- 58 项实施文件：25 个既有路径全部存在，33 个新增路径当前均不存在，无重复路径。
- 25 条可观察验收条件；18 个代码围栏标记成对，无替换字符、无行尾空格。

## 已执行的验证

1. Python UTF-8 读取并解析文件表，断言条目数、既有路径、计划新增路径、重复路径、
   章节、篇幅、围栏与空白，退出码 0。
2. 从 spec 的 SQL 代码块提取 DDL，在 Python 内存 SQLite 上启用外键，
   建立最小 users/api_keys 依赖后连续初始化两次，退出码 0。
3. 同一内存库执行 issued→claimed→completed，验证正常状态转换可满足 CHECK；
   无效状态、无效有效期、外部 owner、issued 携带密文四种记录均被约束拒绝。
4. 实际生成三个索引：`idx_skill_installations_expiry`、
   `idx_skill_installations_key`、`idx_skill_installations_owner`。
5. `git diff --check` 退出码 0；另以 Python 检查未跟踪方案的行尾空格，结果为空。
6. `git diff --stat` 输出为空：没有跟踪文件的业务变更。
   新设计产物在 `git status --short --untracked-files=all` 中可见。
   原有未跟踪 `deploy/ha/` 为会话开始时已存在的内容，未改写。

SQL 验证只证明文档所给 DDL 的语法、幂等性和所列约束，
不是 Next.js 应用迁移测试，也未验证尚未实现的仓储、原生 ACL 或完整安装器。
未运行单元全量、UI 全量、集成全量、typecheck、生产构建和浏览器验收；
这些门禁由下游按 spec 第十节执行，不能沿用前一轮的通过结果。
本节点未运行 git commit，也没有修改 README、CLAUDE 或任何业务源码。

## 依据核对

已核对 README、CLAUDE、索引、现有安装器、Skill 渲染、命令生成、导航权限、
个人 Key API、客户端认证、SQLite 事务、心跳与密钥轮换代码。
Windows chmod、原生 ACL 与 Git 跟踪行为另查官方文档，链接位于 spec 第 7.5 节。
评审时修正了确认接口 401/410 的竞争语义，并明确终态重复 DELETE 不改变原时间。

## 黑板与上报限制

本轮开始阶段连续三次执行 `put --kind plan --id current`，均退出码 1，
错误为 `environment variable TASK_SERVER_URL is not set`，未到达远端。
备用定位记录为本目录 `blackboard-fallback.json`，`remoteConfirmed=false`。
progress 同样因环境变量缺失失败，实际进展已通过交互更新说明。

完成上报是本节点最终步骤；其实际结果及本地兜底状态写入任务板 Subtask #0。
下游应使用此明确路径定位本轮方案，不扫描历史方案，不把本地兜底写成远端已确认。
