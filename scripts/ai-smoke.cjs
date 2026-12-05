const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('vite');

// 验证 vite.config.mjs 中挂载的 AI 代理中间件：临时端口 + 临时配置文件，不写入真实密钥。
async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wps-ai-smoke-'));
  process.env.WPS_TOOLBOX_CONFIG = path.join(dir, 'config.json');
  const server = await createServer({
    configFile: path.resolve(__dirname, '../vite.config.mjs'),
    server: { host: '127.0.0.1', port: 3890, strictPort: true },
  });
  await server.listen();
  const base = 'http://127.0.0.1:3890';
  const results = {};
  try {
    results.getConfigInitial = await (await fetch(`${base}/api/ai/config`)).json();
    results.chatNoKey = await (await fetch(`${base}/api/ai/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    })).json();
    const save = await fetch(`${base}/api/ai/config`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: 'sk-smoke', model: 'deepseek-flash' }),
    });
    results.saveStatus = save.status;
    results.getConfigAfter = await (await fetch(`${base}/api/ai/config`)).json();
    results.staticIndex = (await fetch(`${base}/taskpane.html`)).status;
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const out = path.resolve(__dirname, '../evidence/phase4-ai-smoke.json');
  fs.writeFileSync(out, JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify(results, null, 2));
}

main().catch(error => { console.error(error); process.exit(1); });
