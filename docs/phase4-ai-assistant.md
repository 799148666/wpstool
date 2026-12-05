# 第四阶段验收 · DeepSeek AI 助手（只读分析）

版本 0.4.0，2026 年 12 月 5 日。此版本交付第四阶段的 AI 助手：右侧任务窗格新增只读分析对话面板，接入 DeepSeek 官方 API。环境与安装见 [本机搭建说明](setup.md)，安全机制（权限分级、结构化写入、防幻觉、防注入、写入日志与恢复）属于第五阶段。

## 已完成能力

| 要求 | 实现 |
| --- | --- |
| 自然语言提问 | AI 助手页输入问题即发送，多轮上下文保留 |
| 解释公式 / 分析选区 / 检查异常 / 汇总 | 读取当前选区（值与公式）作为上下文，交由模型分析 |
| API Key 可配置 | 面板设置中粘贴并保存；密钥只存本机，页面不持有 |
| 模型可配置 | 默认 `deepseek-flash`，可改为 `deepseek-v4-pro` 或其它 OpenAI 兼容模型 |
| 请求超时 | 浏览器与本地代理各设超时，可配置 |
| 错误重试（避免重复写入） | 代理对 429/5xx/网络错误指数退避重试；只读请求无写入，天然幂等 |
| 请求取消 | 面板“取消”经 AbortSignal 贯通到上游请求 |
| 调用状态与错误原因 | 面板显示运行状态、错误文案与错误码（鉴权/余额/限流/服务等） |
| 费用控制 | 单次最大输出 tokens 上限、输入长度上限、用量与估算费用展示 |
| 扩展其它模型 | `baseUrl`、`model` 均可在配置中调整 |
| 密钥不入前端 | 密钥写入 `%APPDATA%\wps-toolbox\config.json`，由 `server/ai-proxy.mjs` 独占读取 |
| 只读取指定范围 | 只发送当前选中区域；不读取、不上传整个工作簿 |
| 敏感字段脱敏 | 默认对手机号、证件号、银行卡、邮箱脱敏，可关闭 |

## 架构

```
WPS 任务窗格 (web/panel.mjs)
   └─ web/core/ai-context.mjs  构建系统提示 + 脱敏选区 + 历史
   └─ web/core/chat-client.mjs  POST /api/ai/chat（同源，无密钥）
        └─ server/ai-proxy.mjs  本地代理：独占密钥，POST https://api.deepseek.com/chat/completions
```

密钥只存在于本地代理进程读到的配置文件中，浏览器页面与静态构建产物中都不含密钥。代理只在 `127.0.0.1` 的现有开发服务内运行，不新开端口、不新增依赖（仅用 Node 内置模块）。

## 新增与改动文件

| 文件 | 职责 |
| --- | --- |
| `server/ai-proxy.mjs` | 配置读写、请求校验、超时、重试、取消、错误映射与 Connect 中间件 |
| `web/core/redact.mjs` | 敏感字段脱敏 |
| `web/core/ai-context.mjs` | 系统提示、选区序列化与消息构建 |
| `web/core/chat-client.mjs` | 浏览器端对话客户端 |
| `web/core/assistant.mjs`、`types/assistant.d.ts` | 回复解析与协议类型（拒绝任何可执行字段） |
| `web/js/adapter.js` | 新增 `assistantSelection` 只读读取选区值与公式 |
| `web/taskpane.html`、`web/panel.mjs`、`web/style.css` | AI 助手页与对话界面 |
| `vite.config.mjs` | 挂载 AI 代理中间件到 dev/preview 服务 |
| `tests/ai-stage4.test.cjs` | 脱敏、解析、上下文、客户端、代理、路由与适配器测试 |
| `scripts/ai-smoke.cjs` | 通过真实 Vite 服务验证代理端点的冒烟测试 |

## 测试结果

| 检查 | 结果 |
| --- | --- |
| 类型检查 | `npm run typecheck` 通过 |
| 自动化测试 | `npm test` 共 37 项通过；`tests/ai-stage4.test.cjs` 另 12 项通过 |
| 代理冒烟测试 | 临时端口 + 临时配置启动 Vite，验证配置查询、无密钥拒绝、保存配置与静态页面；响应不含 `apiKey` |
| 依赖审计 | `npm audit` 0 项漏洞 |
| 静态构建 | `npm run build` 成功 |

本机自动检查、AI 代理冒烟测试及依赖审计结果保存在项目的 `evidence/` 目录。

## 待 WPS 实测与已知限制

- **未使用真实 API Key 实测**：本次只做了模拟上游的单元与冒烟测试。首次真实调用需用户在面板保存 Key 后重启本机开发服务（`vite.config.mjs` 已变更，需重启 `npm run debug` 让新中间件生效），再在 WPS 中选一个区域提问。
- 脱敏按字符串模式匹配；以数值形式存储的证件号、手机号不会被识别，需在第五阶段补充按列（字段）脱敏。
- 密钥文件为明文，未加密；多人分发与统一 API 网关见 [问题与下一步](next-steps.md)。
- 构建出的静态加载项不含代理，正式部署需单独部署代理/网关。
