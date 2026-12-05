# WPS Toolbox

当前版本 0.6.3。顶部 Toolbox 功能区提供公式按钮，右侧面板提供定位、AI 助手、操作记录和设置等入口。AI 默认只读分析（L1）。标记异常单元格和生成汇总表属于受控写入（L2），需用户确认后通过独立执行器执行并核验。高风险操作（L3）默认禁用。DeepSeek API Key 保存在本机。

前序能力：桌面面板提供八种常用公式、选区内公式转数值、四种定位命令和本机写入验证。已在 WPS 表格 12.8.2.18205 验证公式写入、公式转数值、四种定位，以及加载项冷启动。正式安装和内网分发仍待验证。

## 日常使用

直接打开 WPS 表格和任意工作簿，在功能区选择 **Toolbox → Toolbox**。本机的 `WPS Toolbox Local Service` 计划任务随当前 Windows 用户登录启动，并在 `127.0.0.1:3889` 提供面板与 AI 代理。详见 [维护本机服务](docs/setup.md#维护本机服务)。

首页“当前表格”默认折叠，展开后预览当前 Sheet 的已用区域。可切换到当前工作簿或当前选区，本地预览按页读取。

## 开发调试

在 PowerShell 中：

```powershell
Set-Location 'D:\平阴\wps-toolbox'
npm ci --ignore-scripts
npm run typecheck
npm test
npm run debug
```

只在首次搭建时运行 `npm ci`。开发调试和日常服务共用 `127.0.0.1:3889`。调试前先在任务计划程序中结束日常服务，结束调试后重新启动该任务。运行 `debug` 会在用户目录注册测试加载项并启动 WPS。首次信任提示由用户本人确认。

### 公式与定位

1. 选中空白单元格，在顶部 Toolbox 功能区点击公式按钮，然后在括号内输入参数。ROUND 默认保留两位小数。
2. 选中要转换的单元格，点击“公式转数值”，输入 0–30 位小数并确定。工具把选区内可转换的数值公式原位替换为四舍五入后的固定数值。可在“操作记录”复制转换日志。
3. “定位”页可跳到第一行数据、最后一行数据、最后一个有效单元格，或输入当前工作表内的地址，例如 `B2:D12`。
4. “本机验证”页可读取当前选区。若要重做第一阶段的 A1 验证，点击“新建专用测试工作簿”，预览并确认后，工具在这本新建工作簿的空白 A1 写入固定测试文本。

### AI 助手

1. 打开“AI 助手”页，展开“数据范围”选择分析范围：**当前选区 / 当前 Sheet / 本工作簿**（默认当前 Sheet，上限 2 万格）。发送前默认脱敏手机号、证件号、银行卡和邮箱；可取消勾选。选“本工作簿”会把全部工作表发送给 AI，请先确认不涉密。
2. 在“设置”里粘贴 API Key、选择模型（`deepseek-flash` 或 `deepseek-v4-pro`）并保存。密钥写入本机 `%APPDATA%\wps-toolbox\config.json`，由本地代理服务独占读取，页面永远拿不到密钥，也不会打包进客户端。
3. 输入问题（例如“解释 B2 的公式 / 检查这组数据有没有异常 / 汇总这个区域”）后发送。面板显示模型、数据范围、运行状态、tokens 用量和估算费用；支持取消、超时和自动重试（只读请求，不会重复写入）。
4. 当 AI 提议写入操作（例如标记异常单元格、生成汇总表）时，面板会弹出“AI 操作计划”预览，勾选确认并点击“执行并核验”后才会写入；每次写入都会快照、读回核验、失败恢复并记入运行记录。AI 不会自动修改数据，删除行列等高风险操作默认禁用。

## 项目结构

| 路径 | 用途 |
| --- | --- |
| `web/ribbon.xml` | Toolbox 功能区与按钮 |
| `web/index.html`、`web/main.js`、`web/js/ribbon.js` | 加载项入口与任务窗格回调 |
| `web/js/adapter.js`、`web/core/wps-test-session.mjs` | 读取 WPS 上下文和选区，并为测试工作簿提供受限写入句柄；`assistantSelection`/`assistantSheet`/`assistantWorkbook` 只读读取选区、单表或整簿 |
| `web/taskpane.html`、`web/style.css`、`web/panel.mjs` | 公式、定位、AI 助手、本机验证与日志面板 |
| `web/core/tools.mjs`、`permissions.mjs`、`executor.mjs` | 传统工具入口、一次性批准、执行与恢复 |
| `web/core/addresses.mjs`、`sheet-tools.mjs`、`formula-tools.mjs` | 工作表内地址、定位及公式写入流程 |
| `web/core/redact.mjs`、`ai-context.mjs`、`chat-client.mjs` | AI 脱敏、上下文构建与本地代理客户端 |
| `web/core/ai-actions.mjs`、`ai-session.mjs`、`ai-executor.mjs` | AI 操作白名单/分级校验、受限写入会话与安全执行器 |
| `web/core/assistant.mjs`、`types/assistant.d.ts` | 只读助手协议与回复解析（拒绝任何可执行字段） |
| `web/core/journal.mjs`、`config.mjs` | 本地日志及集中配置 |
| `server/ai-proxy.mjs` | 本地 DeepSeek 代理：独占密钥、请求超时、重试、取消、结构化输出与费用上限 |
| `server/local.mjs`、`scripts/register-local-service.ps1` | 本机运行静态构建和 AI 代理，并配置当前用户登录启动 |
| `scripts/build.cjs`、`scripts/publish.cjs`、`scripts/ai-smoke.cjs` | 静态构建、发布页面生成、AI 代理冒烟测试 |
| `tests/` | 公式、定位、权限、选区、日志、恢复、AI 代理、脱敏、协议与安全机制测试 |
| `vite.config.mjs` | 本机开发服务并挂载 AI 代理中间件 |
| `docs/` | 搭建方案、兼容性报告、阶段验收与后续计划 |
| `evidence/` | 自动测试、HTTP 检查、依赖审计证据 |
| `wps-addon-build/` | 构建后的静态加载项，可重新生成 |
| `wps-addon-publish/publish.html` | 官方 wpsjs 生成的发布管理页面 |

详见 [第六阶段 UI 验收](docs/phase6-ui.md)、[第五阶段 AI 安全机制验收](docs/phase5-ai-security.md)、[第四阶段 AI 助手验收](docs/phase4-ai-assistant.md)、[第三阶段公式与定位验收](docs/phase3-formulas-navigation.md)、[第二阶段架构与验收](docs/architecture-phase2.md)、[环境与安装](docs/setup.md)、[第一阶段兼容性报告](docs/compatibility-report.md)、[问题与下一步](docs/next-steps.md)。

## 边界

这是兼容性验证项目，不应直接用于同事生产分发。AI 助手默认只读（L1）；L2 受控写入（标记、汇总）必须经操作计划预览与用户确认后执行；删除行列、覆盖数据、修改公式、排序、自动保存/关闭等 L3 操作默认完全禁用。
AI 写入会记录操作时间、工作簿、工作表、范围、来源、确认记录与结果，并做快照、读回核验与失败恢复；不依赖 Ctrl+Z。操作日志仅记录传统工具与 AI 的写入，不含 AI 对话文本。
DeepSeek API Key 保存在本机 `%APPDATA%\wps-toolbox\config.json`（明文文件），未使用系统凭据库加密；多人分发时应迁移到统一 API 网关（见第七阶段）。密钥文件请自行限制访问权限。
本机服务在 `127.0.0.1` 上提供 AI 代理。正式分发时需单独部署代理或网关。
普通浏览器没有 WPS JS 对象，只会提示未连接；浏览器页面无法预览 WPS API 验收效果。成本估算按本地配置的单价计算，仅作参考，以 DeepSeek 官方账单为准。
日志与配置清除网页缓存可能丢失，不能视为生产级持久化或灾难恢复。
