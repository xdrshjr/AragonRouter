# 凭证池 · 浏览器验收记录（迭代 3 / T3）

> 执行者：实现节点（同时是被验收代码的作者，所以这份记录既写通过项，也写**当轮发现并修掉的缺陷**与**没有做到的部分**）。
> 日期：2026-10-30。环境：Windows 11、Node 22.18、Next 15.5.28、`msedge` 通道的 Chromium（Playwright 1.58.2，headless）。
> 被测对象：**独立实例**（`DATABASE_PATH` 指向临时目录，不碰 `data/aragon.db`），上游是 `tests/integration/stub-upstream.mjs`，
> 演示数据由 `scripts/seed-credential-demo.mjs` 灌入（只有 `stub-*` 假 Key，截图里没有任何真实 Key）。
> 先在 `next dev` 上做发现与修复，**最终证据全部在最后一次 `next build` + `next start` 的生产构建上重跑**（B-12 的 6 个组合、B-5…B-14 专项、Alerts 卡片）。
> 截图在 `screenshots/`（41 张：3 个视口 × 2 个主题 × {空池、300 把池、抽屉、导入预览、批量检测、预警列表} + 专项截图）。

## 1. 结论

- **P0 × 1、P1 × 4 已当轮修复并复测通过**；P2 记录在 §4，未处理。
- B-1…B-15 里：**13 条在真实浏览器里执行**（其中 B-3、B-5、B-7、B-8 只做了一部分），**B-9 与 B-10 通过 HTTP 在同一实例上执行**（并另有端到端集成测试），
  B-15 的控制台 / 网络检查附在所有脚本化步骤上；**每条里没做到的部分逐项列在 §3 “未在浏览器里执行”**。不把“测试里有”说成“我看过了”。
- 预算：B-12 无横向溢出、无对比度失败（6 个组合 × 全部页面状态）；B-14 在生产构建上 1000 行复选框 **≈ 60–70 ms**（预算 100）、搜索 **≈ 200 ms**（预算 300，含防抖）。

## 2. 当轮发现并修复的缺陷

| 编号 | 级别 | 现象（怎么发现的） | 根因 | 修复 | 复测 |
|---|---|---|---|---|---|
| D-1 | **P0** | `next dev` 起来后**所有页面 500**：`UnhandledSchemeError: node:crypto`（起实例的第一步就撞上；`next build` 与 3 套测试都不会暴露） | `src/instrumentation.ts` 用 `if (NEXT_RUNTIME !== 'nodejs') return` 再 `import()`：开发模式的 Edge 编译不会剪掉这条导入，巡检调度器的依赖（`crypto.ts`）被带进 Edge 包。**基线 1912c4d 即有此缺陷**（用 HEAD 版 `patrol-scheduler` 复现） | 改为正向 `if (NEXT_RUNTIME === 'nodejs') { await import(...) }`；新增的告警模块也不再静态 `import 'node:*'`（`alerts/node-builtins.ts` 惰性加载） | dev 与 prod 均 200；全部浏览器步骤都在其上完成 |
| D-2 | P1 | 390 px 视口下 `/console/providers` 出现**横向滚动条**（`scrollWidth 444 > 390`，B-12） | `Table` 的滚动容器不是定位元素，`position:absolute` 的 `sr-only` 文本逃出 `overflow-x:auto` 的裁剪，撑宽整页 | `ui/Table.tsx` 滚动容器加 `relative` | 6 个组合全部 `scrollWidth <= innerWidth`；320 px 回流与 200 % 缩放同样无溢出 |
| D-3 | P1 | **浅色主题**强调色对比度 1.7–3.0:1（徽标 “admin / anthropic”、大数字、“Pool low”、“choose a file” 链接），B-12 要求 ≥ 4.5 / 3 | 浅色与深色共用同一组亮绿 / 红 / 琥珀 | 浅色强调色整体加深（`--brand #0a7448`、`--danger #c0261b`、`--warning #8a5a0b`、`--info #1a5fd0`，主按钮改白字）；`tests/ui/acceptance-fixes.test.tsx` 用 WCAG 公式钉住 | 浅色 0 处失败 |
| D-4 | P1 | 深色主题下**被选中行**的弱化文字 4.47:1、`Delete` 红字 3.85:1、`Invalid (401)` 徽标 4.14:1（B-12，只在选中 / 已检测的状态出现） | 选中行底色（`--brand-soft`）抬高了背景亮度；`--danger` 做文字色偏暗 | 新增派生 token `--select-tint`（更淡）与 `--danger-text`；`Badge` / 危险按钮改用后者（C10 契约里的深色 token 值未动） | 深色 0 处失败（含检测后含 invalid / rate_limited 徽标的状态） |
| D-5 | P1 | Providers 列表里 “Low pool demo” 写着 **`5 / 5 available`** 却同时挂着红色 `Pool low`（B-8） | 单元格用的是“未冷却”口径（`available`），池预警用的是“可用”口径（`usable`，扣掉 invalid / exhausted / 过期）——数字与徽标互相矛盾 | `ProviderPoolCell` 有 `usable` 时显示 `1 / 5 usable` | 截图 `alert-banner-*` 与 `tests/ui/acceptance-fixes.test.tsx` |
| D-6 | P1 | Settings → Alert webhook 的四个事件复选框**只有方框、没有文字**（截图里发现；新写的组件） | `Checkbox` 原语只带 `aria-label`，不渲染可见文字 | 每项包一层 `<label>` + 可见文字 + 事件名；测试断言每个标签文字出现在标记里 | 见 §3 B-16（重新截图） |
| D-7 | P2→已修 | 1000 行时搜索输入到列表更新的中位数 345 ms，**超出 300 ms 预算** | 搜索防抖本身就是 300 ms，预算不可能达成 | `SEARCH_DEBOUNCE_MS` 300 → 150 | 生产构建 4 次测量中位数 191–201 ms |

## 3. 逐条检查表

“环境”：**dev** = `next dev`，**prod** = `next build` + `next start`，**API** = 对同一实例直接调 HTTP。

| 编号 | 做了什么 | 结果 | 环境 / 证据 |
|---|---|---|---|
| B-1 | 空池页（添加最后一把后删除）；Add key 对话框键盘进出 | 通过：有明确的空状态与 “Add key”；`No keys` 徽标；对话框焦点进入 / 退出正确 | prod · `empty-pool-*` |
| B-2 | 导入对话框上传含 **BOM**、**CRLF**、空行、文件内重复、过短行、`逗号` 行的文件 | 通过：预览 “2 keys found, 2 invalid, 1 repeated in the file”，数字与文件一致；无乱码；无效原因可读；预览不回显完整 Key。**UTF-16LE 与超长行未在浏览器里试**（仅 `import-format.test.ts` 覆盖） | prod · `import-preview-*` |
| B-3 | 抽屉打开 / 关闭；单检、停用、编辑 **未逐项在浏览器里点**（“Test all” 的单把结果在 B-4 里看到） | 部分：抽屉与徽标 / 倒计时（`Rate limited · resumes in 36s`）正确；编辑 / 备注 / 到期 / RPM 表单仅有 `credential-forms.test.tsx` | prod · `drawer-*` |
| B-4 | 300 把池：全选 → Test all → 确认对话框 → **Run one by one** → 取消 | 通过：对话框如实写 “up to about 25 minutes”；运行中进度条 “Testing keys · 42 of 300 / OK 0 · Failed 42 / Remaining 258”；Cancel 可点，取消后 UI 回到空闲。**“取消后不再发请求”只看了界面状态，没有抓上游请求计数**；“重测失败项”未点 | prod · `batch-test-running-*` |
| B-5 | 筛选 Problems → 全选 → **Select all N matching** → Delete | 部分：已选 “75 selected”（比已加载的 50 行多，说明按筛选全选生效），对话框 “Delete 75 keys? … Type DELETE 75 to confirm”，确认按钮在未输入前禁用。**`expectedTotal` 漂移时的 “list changed” 提示未在浏览器里触发**（`bulk-filter.test.ts` 与迭代 2 的 AC2 覆盖） | prod · `bulk-delete-confirm-*` |
| B-6 | 选 3 把 → Delete → **Undo** | 通过：出现 Undo 提示；撤销后前 5 行与删除前逐行相同（位置不变） | prod · `undo-delete-*` |
| B-7 | 筛选 Problems + 刷新页面 | 通过：URL 为 `?status=problem`，刷新后 Problems 仍是激活项。**排序与抽屉的 URL 状态未逐项刷新验证**（`credential-sort-url.test.ts` 覆盖） | prod |
| B-8 | 预警：Providers 列表里 “Low pool demo”（5 把，4 把被真实探测判为 invalid）与 “Empty pool” | 通过（修 D-5 之后）：`1 / 5 usable` + `Pool low`；空池 `No keys`。**巡检设置 / “立即巡检”未在浏览器里点** | prod · `alert-banner-*` |
| B-9 | 对网关 `POST /api/v1/messages`，首选 Key 为 `stub-rate-limited-*` | 通过：客户端 **200**；池里 Key 1 `rate_limited/cooling`、Key 2 `ok`；时间线有 `health_changed → rate_limited (429, system:traffic)`。用量页 “failovers” 数字**没有在浏览器里看**（`usage.test.ts` 覆盖） | API · 另有 `pool-failover.integration.test.ts` |
| B-10 | `failover` 池 `[stub-model-denied-*, stub-ok-*]`，对网关发请求 | 通过：客户端 **200**；首选 Key 请求前后均为 `unknown / available / 0 次失败`、`lastStatus null`；**该 Key 零条 health_changed 事件** | API · 另有 `pool-model-denied.integration.test.ts` |
| B-11 | 纯键盘：Tab 45 次扫过 Keys 页；Add key → Enter → Esc | 通过：45 个停靠点**全部有可见焦点环**；Esc 关抽屉 / 对话框并把焦点还给触发元素；无键盘陷阱。**B-5 的纯键盘全流程没走** | prod |
| B-12 | 1440×900、1024×768、390×844 × 浅 / 深：空池、列表、300 把池、抽屉、导入预览、批量检测中、设置页 | 通过（修 D-2 / D-3 / D-4 之后）：`scrollWidth <= innerWidth` 全部成立；用脚本逐文本节点按 WCAG 公式扫描，**0 处低于 4.5:1（正文）/ 3:1（大字号）**；`prefers-reduced-motion: reduce` 下所有动画时长为 `1e-06s` | prod · 全部截图 |
| B-13 | 320 px 宽（≈400 % 回流）与 720×450 @200 %（宽度等效） | 通过：均无横向溢出、0 处对比度失败 | prod · `reflow-320-dark` `zoom-200-dark` |
| B-14 | 1200 把池加载到 **1000 行** | 通过（生产构建，3 次）：复选框切换 → 下一帧中位数 **59–73 ms**（预算 100；偶发单次 260–400 ms 毛刺，出现在首几次切换）；搜索输入 → 列表更新中位数 **191–201 ms**（预算 300，含 150 ms 防抖与往返）。`[data-large-list]` 的 `content-visibility` 已生效，**未需要虚拟列表**。dev 构建下同一测量是 160 ms / 516 ms——开发模式的 React 开销，不作为判据 | prod · `large-pool-1200-desktop-dark` |
| B-15 | 全部脚本化页面的控制台 / 网络 | 通过：全部步骤 `console.error` 0、`pageerror` 0、4xx/5xx 的非预期请求 0（B-5 的 Escape 取消等预期路径除外，也没有产生 4xx） | dev + prod |
| B-16 | （新增）Settings → Alert webhook：键入 URL 与签名密钥 → Save → Send test，用本机接收端验收 | 通过：保存后密钥输入框消失、只显示 “Secret set”，**页面源码不含密钥**；Send test 显示 “The receiver accepted the test alert (HTTP 204)”；接收端收到的 `X-Aragon-Signature` 经独立 HMAC 校验有效，载荷不含密钥；4 个视口 × 主题无溢出 / 无对比度失败。D-6 的复选框文字在修复后重新截图 | prod · `alerts-card-*` |

**未在浏览器里执行（诚实清单）**：UTF-16LE / 超长行导入（B-2）；单把编辑 / 备注 / 到期 / RPM、停用 / 启用（B-3）；“list changed” 提示、纯键盘跑 B-5（B-5 / B-11）；
排序与抽屉的 URL 恢复（B-7）；巡检设置与“立即巡检”（B-8）；用量页 failovers（B-9）；取消后上游请求计数、重测失败项（B-4）。这些都有单元 / UI / 集成测试，但没有浏览器证据。

## 4. 遗留 P2（未处理）

| 编号 | 描述 |
|---|---|
| P2-1 | Keys 页的信息顺序：汇总卡片、Rotation、Patrol 三块排在**列表之前**，管理员最常用的 Key 列表要滚一屏才看到。建议把设置类卡片折叠或移到列表之后（需要设计，不是补丁） |
| P2-2 | 创建 Provider 时随请求带入的 Key，其 `imported` 事件的 `actor` 是 `system:unknown`，界面显示 “the gateway” 而不是 “an administrator”（`createProvider` 走了默认的 `ActionContext`） |
| P2-3 | 1000 行时复选框切换在首几次会出现 350–400 ms 的单次毛刺（中位数达标）。若要根治需要虚拟列表，属于 Part III 之外的设计（T-13 的后续项） |
| P2-4 | 本验收的 Playwright 脚本不在仓库里（决策 F3-9：不引入依赖）；复现靠本文件 + `scripts/seed-credential-demo.mjs`，没有可一键重放的脚本 |
| P2-5 | 演示种子里 `stub-slow-*` 的 1.5 s 延迟在 “Run at once” 模式下才有观感差异；“One by one” 下 300 把会让演示变得很长（对话框已如实提示 ≈ 25 分钟） |

## 5. 自动化基准（`scripts/bench-pool.mjs`，2000 把 Key、50 % 冷却、300 次）

| 指标 | 1912c4d（旧） | 本迭代 |
|---|---|---|
| `orderCredentials`（纯函数）p50 / p95 / p99 | 0.473 / 1.196 / 1.461 ms | **0.081 / 0.130 / 0.694 ms**（≈ 5.8×） |
| `selectCredentialOrder` failover p50 / p95 / p99 | 3.155 / 4.039 / 4.785 ms | 2.563 / 3.671 / 4.244 ms |
| `selectCredentialOrder` round-robin p50 | 3.168 ms | 2.576 ms |
| `selectCredentialOrder` random p50 | 3.558 ms | 2.878 ms |
| `sendWithCredentialPool`（桩 fetch）p50 / p95 | 3.804 / 6.613 ms | 3.560 / 5.993 ms |

选择整体仍以 2000 行的读取为主（≈ 2.5 ms），这正是 T-3 不引入缓存的依据：排序本身已不是瓶颈。
