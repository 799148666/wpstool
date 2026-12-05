# 开发环境与安装使用

## 本机检查

用户当地日期：2026-12-04，Asia/Shanghai。

| 项目 | 实测结果 |
| --- | --- |
| 工作目录 | D:\平阴；已有无关项目与文件保持原样，新项目在 wps-toolbox 子目录 |
| 系统 | Microsoft Windows 11 教育版，10.0.26200，64 位 |
| WPS | 12.8.2.18205；注册表安装名称为 WPS Office 2023 专业版 |
| 授权 | 尚未核实；安装名称与 Administrator 均不能证明许可权益 |
| 安装目录 | D:\Program Files (x86)\Kingsoft\WPS Office\12.8.2.18205\office6 |
| 组件 | et.exe、wps.exe、wpp.exe 均为 12.8.2.18205；存在 jsapiservice.dll |
| setup.cfg | FirstVersion=8，Version=18205，BuildId=240911-ARE600；仅读取 |
| Node.js | 24.14.1，D:\Program Files\nodejs\node.exe |
| npm | 11.11.0 |
| Git | 2.53.0.windows.2 |
| Python | 发现 miniconda3\python.exe；本阶段不需要，未执行版本检查 |
| wpsjs | 原先未安装；用户授权后安装到项目开发依赖，固定 2.2.3 |
| Vite / wps-jsapi | 8.4.1 / 1.0.5，package-lock.json 锁定依赖 |
| TypeScript | 5.9.3，第二阶段将环境中已有的编译器锁定为直接开发依赖，用于核心模块静态检查 |

项目 overrides 将间接依赖 tmp 固定到 0.2.7，修复初次审计发现的漏洞。external-editor 所需 tmpNameSync 接口和官方 publish 命令已回归验证；当前 npm audit 为 0 项漏洞。

## 选择依据

第一阶段采用原生 HTML/CSS/JavaScript + Vite 开发服务 + wpsjs。避免在尚未验证宿主兼容性时引入完整 Vue UI；后续迁移 Vue 3/TypeScript 时保留接口适配与安全执行边界。未安装 Python 库、SQLite、本地 AI 服务或全局 npm 工具。

已审查 wpsjs 2.2.3 的 debug.js、debug_publish.js、debug_xmlplugin.js、publish.js 及官方电子表格模板：

- 项目的 `dev` 脚本以 Vite 开头，官方工具在此配置下选择 publish 调试分支；已实际观察到 publish.xml 注册。
- `vite.config.mjs` 只监听 127.0.0.1，实际 TCP 检查确认端口 3889 没有绑定 0.0.0.0 或 ::。
- 不采用示例里的全网卡监听设置，不采用旧式修改 oem.ini 的路径。
- 官方工具写入 `%APPDATA%\kingsoft\wps\jsaddons\publish.xml`，新增 wps-toolbox / et / http://127.0.0.1:3889/ / enable_dev 条目。
- 注册前该目录未发现已有加载项文件。本次没有手动编辑注册表、oem.ini、PATH 或防火墙。
- 没有修改 node_modules 中的官方工具代码。

## 维护本机服务

若 WPS 已注册 Toolbox 的本机地址，运行下面的命令可构建并注册当前用户的登录任务。本机已注册并启动该任务。以后更新网页资源时，运行 `npm run build`，再重新打开 WPS。修改服务端代码后，同时重启任务。

```powershell
Set-Location 'D:\平阴\wps-toolbox'
.\scripts\register-local-service.ps1
```

Windows 任务计划程序中可找到 `WPS Toolbox Local Service`。需要开发调试时先结束该任务以腾出端口，退出调试后重新运行任务。任务只使用现有的 Node.js、构建目录、本机端口和 AI 配置文件。

## 开发命令

```powershell
Set-Location 'D:\平阴\wps-toolbox'
npm run typecheck
npm test
npm run debug
```

调试命令保持运行，为 WPS 提供开发网页。日常使用由登录任务提供构建后的网页。

构建与生成发布页面：

```powershell
npm run build
npm run publish
```

先构建，再生成 `wps-addon-publish/publish.html`。命令默认使用本机验证地址。正式部署可通过 `npm run publish -- https://your-host/toolbox/` 传入实际地址。脚本调用官方 `wpsjs publish`，将生成页面限定为本项目，并保留官方本机服务的连接入口。
当前调试服务提供 `web/` 内容，构建目录内容与它对应。正式分发时需将构建目录部署到选定服务器，再用该地址重新生成官方发布页面。不要向同事分发 localhost 地址。

退出开发服务可在启动它的终端按 Ctrl+C，随后启动日常服务任务，为 WPS 注册的地址继续提供资源。
本机正式安装与卸载流程尚待验证。发布页需要浏览器连接 WPS 本机安装服务，Edge 此次显示了“此站点正在尝试打开 WPS Office”的提示。

## 官方资料

- [加载项概述](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/wps-integration-mode/wps-addin-development/addin-overview)
- [生成首个加载项](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/wps-integration-mode/wps-addin-development/generate-the-first-wps-addin)
- [加载项开发和 publish 部署说明](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/wps-integration-mode/wps-addin-development/wps-addin-development-instructions)
- [自定义功能区](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/jsapi/addin-api/customize-ribbon/overview)
- [任务窗格](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/jsapi/addin-api/TaskPane/task-pane-overview)
- [ET Application](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/jsapi/et/Application/obj)
- [Workbooks.Add 所属对象](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/jsapi/et/Workbooks/obj)
- [Range.Value2](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/jsapi/et/Range/member/Value2)
- [Range.Address](https://open.wps.cn/documents/app-integration-dev/wps365/client/wpsoffice/jsapi/et/Range/member/Address)

官方不同年代页面存在冲突：可用性旧页仍展示 oem.ini 方法，而开发说明明确说明新版本限制并推荐 publish。本项目遵循后一条路线。在线 WebOffice 与 AirScript 文档没有用作桌面加载项接口依据。
