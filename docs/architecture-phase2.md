# WPS Toolbox 第二阶段架构与验收

0.2.0 于 2026-12-05 在 Windows 11 和 WPS 表格 12.8.2.18205 上完成本机验证。架构继续使用现有本机开发入口，面板保持原生页面，使用 TypeScript 检查核心 JavaScript 模块。本次使用已有 TypeScript 5.9.3，无需新增运行时或全局软件。

| 模块 | 文件 | 边界 |
| --- | --- | --- |
| WPS 接口 | `web/js/adapter.js`、`web/core/wps-test-session.mjs` | 读工作簿、工作表和选区。写入会话只持有本面板创建的未保存测试工作簿和原始工作表句柄 |
| 前端 | `web/taskpane.html`、`web/panel.mjs` | 展示数据、预览、确认和结果。功能区与任务窗格继续沿用既有入口 |
| 传统工具 | `web/core/tools.mjs` | 接通面板和受限执行器。本版本注册固定的测试写入 |
| 助手 | `types/assistant.d.ts`、`web/core/assistant.mjs` | 定义未来请求的数据契约与只读回复解析。回复只接受 `answer` 文本，执行器拒绝助手来源 |
| 权限与执行 | `web/core/permissions.mjs`、`web/core/executor.mjs` | 验证一次性确认、动作、来源、目标和固定值。记录快照后重新检查目标，写入后读回 |
| 日志与恢复 | `web/core/journal.mjs`、`web/core/executor.mjs` | 读取旧版日志，追加操作记录并识别未完成的写入。只有当前内容可归属于本次写入时才自动恢复 |
| 配置 | `web/core/config.mjs`、`vite.config.mjs` | 集中管理选区、预览和日志参数，Vite 负责本机监听设置 |

一次写入先生成预览，确认只在同一面板内有效，且最多保留两分钟。执行器验证计划和活动工作簿，再将 `prepared` 记入本地日志。写入之后重新读取 A1，只有值一致且最终日志保存成功才报告 `verified`。若写入前目标已变化，记录 `aborted`。恢复时若 A1 的值或公式已无法归属于本次操作，保留当前内容并将该项列为需要人工核对。

本地日志沿用第一阶段的存储键。历史记录的字段原样保留。`prepared` 缺少终态或 `recovery-failed` 会提示人工核对。清除 WPS 网页缓存可能移除日志。当前没有跨进程事务、崩溃自动恢复或适用于普通工作簿的写入权限。

## 验收结果

- `npm run typecheck` 通过。核心模块采用严格类型检查。
- `npm test` 共 19 项通过。包含一次性与过期确认、日志不可用、目标变化、保留未知内容、恢复失败、助手协议与旧日志兼容。
- WPS 本机实测通过。功能区和新版右侧窗格可用，第一阶段日志仍可查看。通过面板新建“工作簿1”，确认后写入 `Sheet1!A1`，再次读取得到 `WPS Toolbox 测试成功`。第二次预览明确拒绝覆盖已有内容。
- 按同一操作 ID 从 WPS 本地日志核对了 `prepared` 和 `verified`，确认时间为北京时间 00:08:05。证据见 `evidence/phase2-wps-journal.json` 和 `evidence/phase2-checks.txt`。
- 开发服务仅监听 `127.0.0.1:3889`，模块请求和静态构建通过。官方发布页生成通过。

## 改动文件与后续范围

新增 `web/core/`、`web/panel.mjs`、`types/`、`tsconfig.json` 和 `tests/architecture.test.cjs`。更新 `web/js/adapter.js`、`web/taskpane.html`、`tests/probe.test.cjs`、依赖清单与文档。原来合并权限、执行与日志的 `web/js/probe.js` 及旧面板脚本由新模块替代。

正式安装、卸载、多用户和内网分发仍待实测。第三阶段从传统公式和定位工具开始。DeepSeek 的网络请求、密钥、脱敏和模型设置安排在后续阶段。
