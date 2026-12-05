const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const project = require('../package.json');
const base = process.argv[2] || 'http://127.0.0.1:3889/';
const url = new URL(base);
if (!['http:', 'https:'].includes(url.protocol) || !base.endsWith('/') || url.search || url.hash || url.username || url.password) {
  throw new Error('发布地址须为以 / 结尾的 HTTP(S) 目录地址。');
}
if (!fs.existsSync(path.join(root, 'wps-addon-build', 'ribbon.xml'))) throw new Error('请先运行 npm run build。');

const cli = path.join(root, 'node_modules', 'wpsjs', 'src', 'index.js');
execFileSync(process.execPath, [cli, 'publish', '-s', base], {cwd: root, stdio: 'inherit'});

// wpsjs 2.2.3 ships with a demo entry in its publish list. Keep this page scoped to this project.
const output = path.join(root, 'wps-addon-publish', 'publish.html');
const html = fs.readFileSync(output, 'utf8');
const publishList = /(function LoadPublishAddons\(\)\s*\{[\s\S]*?var curList = )(\[[^\r\n]*\])(\s*;)/;
const entryList = html.match(publishList);
if (!entryList) throw new Error('未找到官方页面的发布清单，请检查 wpsjs 版本。');
const ownEntry = JSON.parse(entryList[2]).find(entry => entry.name === project.name && entry.addonType === project.addonType && entry.url === base);
if (!ownEntry) throw new Error('官方发布清单未包含当前项目。');
const projectOnlyPage = html
  .replace(publishList, (_, start, list, end) => start + JSON.stringify([ownEntry]).replace(/</g, '\\u003c') + end)
  .replace('if (element.enable === "false")', 'if (element.name !== ' + JSON.stringify(project.name) + ' || element.enable === "false")')
  .replace(/<div class="ClearAll"[^\n]+<\/div>/, '<div class="ClearAll" id="ClearAll"><a href="ksoWPSCloudSvr://start=RelayHttpServer">连接 WPS 安装服务</a> · 连接后刷新页面</div>');
fs.writeFileSync(output, projectOnlyPage);
