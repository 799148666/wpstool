import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Local DeepSeek proxy. It is the only process that reads or holds the API key,
 * which is stored in a JSON file under the user profile (never shipped with the
 * client bundle). The task pane talks to `/api/ai/*` on the same local origin.
 */

export const DEFAULTS = Object.freeze({
  apiKey: '',
  model: 'deepseek-flash',
  baseUrl: 'https://api.deepseek.com',
  timeoutMs: 60_000,
  maxTokens: 1000,
  retries: 2,
  maxInputChars: 120_000,
});

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const CONFIG_KEYS = ['apiKey', 'model', 'baseUrl', 'timeoutMs', 'maxTokens', 'retries', 'maxInputChars'];
const AI_PREFIX = '/api/ai';

export class AiError extends Error {
  /** @param {string} message @param {{status?: number, code?: string, retryable?: boolean}} [meta] */
  constructor(message, meta = {}) {
    super(message);
    this.name = 'AiError';
    this.status = meta.status ?? 502;
    this.code = meta.code ?? 'upstream';
    this.retryable = meta.retryable ?? false;
  }
}

/** @param {NodeJS.ProcessEnv} [env] */
export function configFile(env = process.env) {
  const override = env.WPS_TOOLBOX_CONFIG;
  if (override) return path.resolve(override);
  const base = env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(base, 'wps-toolbox', 'config.json');
}

/** @param {unknown} value @param {number} fallback @param {number} min @param {number} max */
function integer(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) return fallback;
  return number;
}

/** @param {unknown} input @returns {{apiKey: string, model: string, baseUrl: string, timeoutMs: number, maxTokens: number, retries: number, maxInputChars: number}} */
export function normalizeConfig(input) {
  const value = input && typeof input === 'object' ? /** @type {Record<string, unknown>} */ (input) : {};
  const apiKey = typeof value.apiKey === 'string' ? value.apiKey.trim() : '';
  if (apiKey.includes('\n') || apiKey.includes('\r')) throw new AiError('API Key 不能包含换行。', { code: 'invalid-request', status: 400, retryable: false });
  const model = typeof value.model === 'string' && value.model.trim() ? value.model.trim() : DEFAULTS.model;
  const baseUrl = typeof value.baseUrl === 'string' && value.baseUrl.trim() ? value.baseUrl.trim() : DEFAULTS.baseUrl;
  if (!/^https:\/\//i.test(baseUrl)) throw new AiError('接口地址必须以 https:// 开头。', { code: 'invalid-request', status: 400, retryable: false });
  return {
    apiKey,
    model,
    baseUrl,
    timeoutMs: integer(value.timeoutMs, DEFAULTS.timeoutMs, 5_000, 300_000),
    maxTokens: integer(value.maxTokens, DEFAULTS.maxTokens, 1, 8000),
    retries: integer(value.retries, DEFAULTS.retries, 0, 5),
    maxInputChars: integer(value.maxInputChars, DEFAULTS.maxInputChars, 1000, 500_000),
  };
}

/** @param {string} file */
export function loadConfig(file) {
  try {
    return normalizeConfig(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return { ...DEFAULTS };
    throw new AiError(`无法读取本地配置：${error instanceof Error ? error.message : String(error)}`, { code: 'config', status: 500 });
  }
}

/** @param {Record<string, unknown>} config */
export function sanitizeConfig(config) {
  return Object.freeze({
    configured: Boolean(config.apiKey),
    model: config.model,
    baseUrl: config.baseUrl,
    timeoutMs: config.timeoutMs,
    maxTokens: config.maxTokens,
    retries: config.retries,
    maxInputChars: config.maxInputChars,
  });
}

/** @param {string} file */
function writeFileExclusive(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(temp, text, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.rmSync(temp, { force: true });
  }
}

/** @param {string} file @param {unknown} updates */
export function saveConfig(file, updates) {
  const current = loadConfig(file);
  const patch = updates && typeof updates === 'object' ? /** @type {Record<string, unknown>} */ (updates) : {};
  const merged = { ...current };
  for (const key of CONFIG_KEYS) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) merged[key] = patch[key];
  }
  const next = normalizeConfig(merged);
  writeFileExclusive(file, JSON.stringify(next, null, 2) + '\n');
  return sanitizeConfig(next);
}

/** @param {{apiKey: string, model: string, baseUrl: string, timeoutMs: number, maxTokens: number, retries: number, maxInputChars: number}} config @param {unknown} messages */
function validateChat(config, messages) {
  if (!config.apiKey) throw new AiError('尚未配置 API Key。', { code: 'no-key', status: 400, retryable: false });
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 50) {
    throw new AiError('消息列表为空或超出长度限制。', { code: 'invalid-request', status: 400, retryable: false });
  }
  let total = 0;
  for (const message of messages) {
    if (!message || typeof message !== 'object' || !['system', 'user', 'assistant'].includes(message.role)
      || typeof message.content !== 'string') {
      throw new AiError('消息格式不受支持。', { code: 'invalid-request', status: 400, retryable: false });
    }
    total += message.content.length;
  }
  if (total > config.maxInputChars) throw new AiError('请求内容过长，请缩小范围后重试。', { code: 'too-large', status: 413, retryable: false });
  if (!messages.some(message => message.role === 'user')) throw new AiError('缺少用户消息。', { code: 'invalid-request', status: 400, retryable: false });
}

/** @param {number} status @param {unknown} data */
function mapHttpError(status, data) {
  const detail = data && typeof data === 'object' && /** @type {{error?: {message?: unknown}}} */ (data).error
    && typeof /** @type {{error?: {message?: unknown}}} */ (data).error.message === 'string'
    ? /** @type {{error: {message: string}}} */ (data).error.message : '';
  const hint = detail ? `：${detail}` : '';
  switch (status) {
    case 401: return new AiError(`鉴权失败，请检查 API Key${hint}`, { code: 'auth', status: 401 });
    case 402: return new AiError(`账户余额不足${hint}`, { code: 'balance', status: 402 });
    case 400: case 422: return new AiError(`请求参数无效${hint}`, { code: 'invalid-request', status: 400 });
    case 413: return new AiError(`请求过大${hint}`, { code: 'too-large', status: 413 });
    case 429: return new AiError(`请求过于频繁，已自动重试${hint}`, { code: 'rate-limit', status: 429, retryable: true });
    case 408: case 500: case 502: case 503: case 504:
      return new AiError(`DeepSeek 服务暂不可用（${status}）${hint}`, { code: 'server', status: 502, retryable: true });
    default: return new AiError(`请求失败（${status}）${hint}`, { code: 'server', status: 502 });
  }
}

/**
 * @param {ReturnType<typeof normalizeConfig>} config
 * @param {unknown} messages
 * @param {{fetchImpl?: typeof fetch, signal?: AbortSignal, structured?: boolean}} [options]
 */
async function callOnce(config, messages, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const signal = options.signal;
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  const forwardAbort = () => controller.abort();
  if (signal) {
    signal.addEventListener('abort', forwardAbort);
    if (signal.aborted) forwardAbort();
  }

  /** @type {Record<string, unknown>} */
  const body = { model: config.model, messages, max_tokens: config.maxTokens, stream: false };
  if (options.structured === true) {
    body.response_format = { type: 'json_object' };
    body.temperature = 0;
  }

  /** @type {Response} */
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (signal?.aborted) throw new AiError('请求已取消。', { code: 'cancelled', status: 499 });
    if (controller.signal.aborted) throw new AiError(`请求超时（${config.timeoutMs}ms）。`, { code: 'timeout', retryable: true });
    throw new AiError(`网络错误：${error instanceof Error ? error.message : String(error)}`, { code: 'network', retryable: true });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', forwardAbort);
  }

  const text = await response.text();
  /** @type {unknown} */
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!response.ok) throw mapHttpError(response.status, data);

  const upstream = /** @type {{choices?: Array<{message?: {content?: unknown}}>, usage?: unknown, model?: unknown}} */ (data);
  const content = upstream.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new AiError('DeepSeek 返回了空的回答。', { code: 'empty', status: 502 });

  const usage = upstream.usage && typeof upstream.usage === 'object' ? /** @type {Record<string, unknown>} */ (upstream.usage) : undefined;
  return {
    content: content.trim(),
    model: typeof upstream.model === 'string' && upstream.model ? upstream.model : config.model,
    ...(usage ? {
      usage: {
        promptTokens: Number(usage.prompt_tokens) || 0,
        completionTokens: Number(usage.completion_tokens) || 0,
        totalTokens: Number(usage.total_tokens) || 0,
      },
    } : {}),
  };
}

/** @param {string} content */
function parseStructured(content) {
  /** @type {unknown} */
  let data;
  try { data = JSON.parse(content); } catch { throw new AiError('模型未返回有效 JSON。', { code: 'empty', status: 502 }); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new AiError('模型返回的 JSON 结构不受支持。', { code: 'empty', status: 502 });
  const record = /** @type {Record<string, unknown>} */ (data);
  const answer = typeof record.answer === 'string' && record.answer.trim() ? record.answer.trim() : null;
  if (!answer || answer.length > 16_000) throw new AiError('模型未返回有效的回答文本。', { code: 'empty', status: 502 });
  const operations = Array.isArray(record.operations) ? record.operations : undefined;
  return { answer, ...(operations ? { operations } : {}) };
}

/** @param {number} attempt @param {AbortSignal} [signal] */
function delay(attempt, signal) {
  const base = Math.min(2000, 250 * (2 ** attempt));
  const ms = base + Math.floor(Math.random() * 200);
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new AiError('请求已取消。', { code: 'cancelled', status: 499 })); return; }
    const timer = setTimeout(resolve, ms);
    const onAbort = () => { clearTimeout(timer); reject(new AiError('请求已取消。', { code: 'cancelled', status: 499 })); };
    signal?.addEventListener('abort', onAbort, { once: true });
    timer.unref?.();
  });
}

/**
 * @param {ReturnType<typeof normalizeConfig>} config
 * @param {unknown} messages
 * @param {{fetchImpl?: typeof fetch, signal?: AbortSignal, structured?: boolean}} [options]
 */
export async function chat(config, messages, options = {}) {
  validateChat(config, messages);
  const attempts = config.retries + 1;
  /** @type {AiError} */
  let lastError = new AiError('未知错误。', { code: 'server', status: 502 });
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (options.signal?.aborted) throw new AiError('请求已取消。', { code: 'cancelled', status: 499 });
    try {
      const result = await callOnce(config, messages, options);
      if (options.structured === true) {
        const parsed = parseStructured(result.content);
        return {
          answer: parsed.answer,
          ...(parsed.operations ? { operations: parsed.operations } : {}),
          model: result.model,
          ...(result.usage ? { usage: result.usage } : {}),
        };
      }
      return { answer: result.content, model: result.model, ...(result.usage ? { usage: result.usage } : {}) };
    } catch (error) {
      lastError = error instanceof AiError ? error : new AiError(String(error), { code: 'server', retryable: true });
      if (!lastError.retryable || attempt === attempts - 1 || options.signal?.aborted) throw lastError;
      await delay(attempt, options.signal);
    }
  }
  throw lastError;
}

/** @param {NodeJS.ReadableStream} req */
export function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new AiError('请求体过大。', { code: 'too-large', status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) { resolve(undefined); return; }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new AiError('请求体不是有效 JSON。', { code: 'invalid-request', status: 400 })); }
    });
    req.on('error', reject);
  });
}

/**
 * @param {{method: string, pathname: string, body: unknown, configFile: string, fetchImpl?: typeof fetch, signal?: AbortSignal}} request
 */
export async function handleRequest(request) {
  const { method, pathname, body, configFile, fetchImpl = fetch, signal } = request;
  if (pathname === `${AI_PREFIX}/config`) {
    if (method === 'GET') return { status: 200, json: sanitizeConfig(loadConfig(configFile)) };
    if (method === 'POST') return { status: 200, json: saveConfig(configFile, body) };
  }
  if (pathname === `${AI_PREFIX}/chat` && method === 'POST') {
    const config = loadConfig(configFile);
    if (!config.apiKey) return { status: 400, json: { error: '尚未配置 API Key，请在“AI 助手”设置中保存。', code: 'no-key' } };
    try {
      const payload = body && typeof body === 'object' ? /** @type {{messages?: unknown, structured?: unknown}} */ (body) : {};
      const structured = payload.structured === true;
      const result = await chat(config, payload.messages, { fetchImpl, signal, structured });
      return { status: 200, json: result };
    } catch (error) {
      const aiError = error instanceof AiError ? error : new AiError(String(error), { code: 'server', status: 502 });
      return { status: aiError.status || 502, json: { error: aiError.message, code: aiError.code } };
    }
  }
  return { status: 404, json: { error: '未找到该 AI 接口。', code: 'not-found' } };
}

/**
 * Connect-style middleware shared by the local server and Vite.
 * @param {string} configFile
 * @param {{fetchImpl?: typeof fetch}} [options]
 */
export function createAiMiddleware(configFile, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  return function aiMiddleware(req, res, next) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith(`${AI_PREFIX}/`)) { next(); return; }
    const controller = new AbortController();
    req.once('aborted', () => controller.abort());
    res.once('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    readJsonBody(req)
      .then(body => handleRequest({
        method: (req.method ?? 'GET').toUpperCase(),
        pathname: url.pathname,
        body,
        configFile,
        fetchImpl,
        signal: controller.signal,
      }))
      .then(({ status, json }) => sendJson(res, status, json))
      .catch(error => {
        const aiError = error instanceof AiError ? error : new AiError(String(error), { code: 'server', status: 500 });
        sendJson(res, aiError.status || 500, { error: aiError.message, code: aiError.code });
      });
  };
}

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} json */
function sendJson(res, status, json) {
  if (res.destroyed) return;
  const payload = Buffer.from(JSON.stringify(json), 'utf8');
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', String(payload.length));
  res.setHeader('Cache-Control', 'no-store');
  res.end(payload);
}
