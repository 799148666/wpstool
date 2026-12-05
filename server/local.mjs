import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { configFile, createAiMiddleware } from './ai-proxy.mjs';

const origin = 'http://127.0.0.1:3889';
const site = new URL('../wps-addon-build/', import.meta.url);
const assetTypes = new Map([
  ['html', 'text/html; charset=utf-8'],
  ['xml', 'text/xml; charset=utf-8'],
  ['js', 'text/javascript; charset=utf-8'],
  ['mjs', 'text/javascript; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['svg', 'image/svg+xml'],
]);

function reply(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

export function createLocalService({ ai = createAiMiddleware(configFile(process.env)), address = origin } = {}) {
  const { host } = new URL(address);
  return createServer({ keepAliveTimeout: 1000, requestTimeout: 15000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== address)
        || req.headers['sec-fetch-site'] === 'cross-site') {
      reply(res, 403, 'Forbidden');
      return;
    }

    const pathname = (req.url ?? '').split('?', 1)[0];
    if (pathname.startsWith('/api/ai/')) {
      if (req.method === 'POST' && !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
        reply(res, 415, 'Expected application/json');
        return;
      }
      ai(req, res, () => reply(res, 404, 'Not found'));
      return;
    }

    const asset = pathname === '/' ? '/index.html' : pathname;
    const type = assetTypes.get(asset.slice(asset.lastIndexOf('.') + 1));
    // Resolve only plain asset names. Encoded separators, dot segments and queries are never filesystem input.
    if (!type || !/^\/(?:[A-Za-z0-9][\w-]*\/)*[A-Za-z0-9][\w.-]*$/.test(asset)) {
      reply(res, 404, 'Not found');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      reply(res, 405, 'Method not allowed');
      return;
    }
    readFile(new URL(asset.slice(1), site)).then(data => {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length });
      res.end(req.method === 'HEAD' ? undefined : data);
    }, () => reply(res, 404, 'Not found'));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createLocalService().listen(3889, '127.0.0.1');
  if (process.argv.includes('--managed')) {
    // Task Scheduler can end the hidden launcher without ending its child process.
    const launcherPid = process.ppid;
    setInterval(() => {
      try { process.kill(launcherPid, 0); }
      catch (error) { if (error.code === 'ESRCH') process.exit(0); }
    }, 500).unref();
  }
}
