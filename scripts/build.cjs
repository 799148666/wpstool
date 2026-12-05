const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'wps-addon-build');
// 无打包运行时：原生脚本适配旧版 WPS 内嵌浏览器，只复制明确的网页目录。
fs.mkdirSync(out, {recursive:true});
// 本机 Node 24.14.1 的 fs.cpSync 触发原生崩溃（0xC0000409），使用逐文件复制。
function copyTree(source, target) {
  fs.mkdirSync(target, {recursive:true});
  for (const entry of fs.readdirSync(source, {withFileTypes:true})) {
    const from = path.join(source, entry.name), to = path.join(target, entry.name);
    if (entry.isSymbolicLink()) throw new Error('不允许构建目录中出现符号链接');
    if (entry.isDirectory()) copyTree(from, to);
    else fs.copyFileSync(from, to);
  }
}
copyTree(path.join(root, 'web'), out);
console.log('Built static add-in: ' + out);
