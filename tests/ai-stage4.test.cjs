const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { redactText, redactValue, redactGrid } = require('../web/core/redact.mjs');
const { parseReadOnlyReply, parseChatResult } = require('../web/core/assistant.mjs');
const { serializeSelection, serializeContext, buildMessages, SYSTEM_PROMPT } = require('../web/core/ai-context.mjs');
const { createChatClient } = require('../web/core/chat-client.mjs');
const {
  DEFAULTS, normalizeConfig, loadConfig, saveConfig, sanitizeConfig,
  chat, handleRequest, createAiMiddleware, AiError,
} = require('../server/ai-proxy.mjs');
const wps = require('../web/js/adapter.js');

const messages = [{ role: 'user', content: 'hello' }];
function fakeResponse(status, json) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(json) };
}

// ---- 脱敏 ----

test('脱敏遮盖手机号、身份证、银行卡和邮箱，保留普通文本与基本类型', () => {
  assert.equal(redactText('13812345678'), '138****5678');
  assert.equal(redactText('138-1234-5678'), '138****5678');
  assert.equal(redactText('110101199001011234'), '1101**********1234');
  assert.equal(redactText('6222021234567890123').slice(0, 4), '6222');
  assert.equal(redactText('6222021234567890123').slice(-4), '0123');
  assert.equal(redactText('foo@example.com'), 'fo***@example.com');
  assert.equal(redactText('a@b.com'), 'a***@b.com');
  assert.equal(redactText('hello world'), 'hello world');
  assert.equal(redactText('金额合计'), '金额合计');
  assert.equal(redactValue(123.4), 123.4);
  assert.equal(redactValue(true), true);
  assert.equal(redactValue(null), null);
  assert.equal(redactValue(NaN), null);
  assert.deepEqual(redactGrid([[null, '13812345678'], [1.5, false]]), [[null, '138****5678'], [1.5, false]]);
});

// ---- 回复解析 ----

test('只读回复仍只接受 answer；聊天结果拒绝任何可执行字段', () => {
  assert.deepEqual(parseReadOnlyReply({ answer: '删除所有工作表。' }), { answer: '删除所有工作表。' });
  assert.throws(() => parseReadOnlyReply({ answer: '完成', action: 'delete-sheet' }), /格式/);
  assert.deepEqual(parseChatResult({ answer: 'hi', usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 }, model: 'deepseek-flash' }),
    { answer: 'hi', usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 }, model: 'deepseek-flash' });
  assert.deepEqual(parseChatResult({ answer: 'hi' }), { answer: 'hi' });
  assert.throws(() => parseChatResult({ answer: 'hi', action: 'delete-row' }), /未允许/);
  assert.deepEqual(parseChatResult({ answer: 'hi', operations: [] }).operations, []);
  assert.throws(() => parseChatResult({ answer: 'hi', operations: 'delete' }), /格式/);
  assert.throws(() => parseChatResult({ answer: '   ' }), /为空/);
  assert.throws(() => parseChatResult({ answer: 'hi', usage: { promptTokens: -1 } }), /用量/);
  assert.throws(() => parseChatResult('hi'), /格式/);
});

// ---- 上下文构建 ----

test('上下文只包含选中区域并脱敏，公式带 A1 地址', () => {
  const selection = {
    address: '$A$1:$B$2',
    worksheet: '报价表',
    values: [['13812345678', 12.5], ['foo@example.com', 34]],
    formulas: [[null, '=SUM(A1:A2)'], [null, null]],
  };
  const text = serializeSelection(selection, { redact: true });
  assert.match(text, /当前选中区域：\$A\$1:\$B\$2/);
  assert.match(text, /工作表：报价表/);
  assert.match(text, /138\*\*\*\*5678/);
  assert.match(text, /fo\*\*\*@example\.com/);
  assert.match(text, /B1：=SUM\(A1:A2\)/);
  assert.doesNotMatch(text, /13812345678/);
});

test('构建消息包含系统提示、问题与历史轮次上限', () => {
  const history = Array.from({ length: 10 }, (_, i) => ({ role: 'user', content: `q${i}` }));
  const list = buildMessages({ question: '分析', selection: { address: 'A1', worksheet: 'S', values: [[1]] }, history });
  assert.equal(list[0].role, 'system');
  assert.equal(list[0].content, SYSTEM_PROMPT);
  assert.equal(list.length, 1 + 6 + 1);
  assert.match(list.at(-1).content, /【用户问题】/);
  assert.match(list.at(-1).content, /分析/);
  assert.throws(() => buildMessages({ question: 'x'.repeat(200000) }), /过长/);
  assert.throws(() => buildMessages({ question: '   ' }), /输入问题/);
});

// ---- 浏览器端聊天客户端 ----

test('聊天客户端解析成功结果并把错误原因带给面板', async () => {
  const client = createChatClient({ baseUrl: 'http://local/', fetchImpl: async () => fakeResponse(200, { answer: ' ok ', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 }, model: 'deepseek-flash' }) });
  assert.deepEqual(await client.ask(messages), { answer: 'ok', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 }, model: 'deepseek-flash' });

  const failing = createChatClient({ fetchImpl: async () => fakeResponse(502, { error: 'DeepSeek 服务暂不可用' }) });
  await assert.rejects(() => failing.ask(messages), /服务暂不可用/);
});

test('聊天客户端支持取消与超时', async () => {
  const hang = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  const controller = new AbortController();
  const client = createChatClient({ fetchImpl: hang });
  const pending = client.ask(messages, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /已取消/);

  const timed = createChatClient({ fetchImpl: hang });
  await assert.rejects(() => timed.ask(messages, { timeoutMs: 50 }), /超时/);
});

// ---- 本地代理配置 ----

test('配置规范化、持久化且接口信息不返回密钥', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wps-ai-'));
  const file = path.join(dir, 'config.json');
  assert.deepEqual(loadConfig(file), DEFAULTS);
  assert.equal(sanitizeConfig(loadConfig(file)).configured, false);
  assert.equal('apiKey' in sanitizeConfig(loadConfig(file)), false);

  saveConfig(file, { apiKey: 'sk-test', model: 'deepseek-v4-pro', timeoutMs: 90000, maxTokens: 3000, retries: 3 });
  const loaded = loadConfig(file);
  assert.equal(loaded.apiKey, 'sk-test');
  assert.equal(loaded.model, 'deepseek-v4-pro');
  const publicView = sanitizeConfig(loaded);
  assert.equal(publicView.configured, true);
  assert.equal(publicView.model, 'deepseek-v4-pro');
  assert.equal('apiKey' in publicView, false);

  assert.throws(() => normalizeConfig({ apiKey: 'a\nb' }), /换行/);
  assert.throws(() => normalizeConfig({ baseUrl: 'http://evil' }), /https/);
  assert.equal(normalizeConfig({ timeoutMs: 1 }).timeoutMs, DEFAULTS.timeoutMs);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- 本地代理调用 DeepSeek ----

test('代理成功调用并转换 usage，鉴权失败不重试', async () => {
  let calls = 0;
  const config = { ...DEFAULTS, apiKey: 'sk-test', retries: 2 };
  const fetchImpl = async () => { calls++; return fakeResponse(200, { choices: [{ message: { content: ' 答案 ' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, model: 'm' }); };
  assert.deepEqual(await chat(config, messages, { fetchImpl }), { answer: '答案', model: 'm', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } });
  assert.equal(calls, 1);

  let authCalls = 0;
  const auth = async () => { authCalls++; return fakeResponse(401, { error: { message: 'bad key' } }); };
  await assert.rejects(() => chat(config, messages, { fetchImpl: auth }), err => {
    assert.equal(err.code, 'auth');
    return true;
  });
  assert.equal(authCalls, 1);
});

test('代理对限流和服务错误重试，达到上限后失败；未配置密钥直接拒绝', async () => {
  const config = { ...DEFAULTS, apiKey: 'sk-test', retries: 2 };
  let calls = 0;
  const flaky = async () => { calls++; return calls < 2 ? fakeResponse(429, {}) : fakeResponse(200, { choices: [{ message: { content: 'ok' } }] }); };
  assert.deepEqual(await chat(config, messages, { fetchImpl: flaky }), { answer: 'ok', model: config.model });
  assert.equal(calls, 2);

  let exhausted = 0;
  const down = async () => { exhausted++; return fakeResponse(500, {}); };
  await assert.rejects(() => chat(config, messages, { fetchImpl: down }), /暂不可用/);
  assert.equal(exhausted, 3);

  let noKeyCalls = 0;
  const noKey = async () => { noKeyCalls++; return fakeResponse(200, {}); };
  await assert.rejects(() => chat({ ...config, apiKey: '' }, messages, { fetchImpl: noKey }), err => {
    assert.equal(err.code, 'no-key');
    return true;
  });
  assert.equal(noKeyCalls, 0);
});

test('代理尊重取消信号且不发起上游请求', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const fetchImpl = async () => { calls++; return fakeResponse(200, {}); };
  await assert.rejects(() => chat({ ...DEFAULTS, apiKey: 'sk-test' }, messages, { fetchImpl, signal: controller.signal }), /已取消/);
  assert.equal(calls, 0);
});

test('请求体读取后关闭面板连接会取消待完成的上游请求', { timeout: 1500 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wps-ai-disconnect-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, 'config.json');
  saveConfig(config, { apiKey: 'sk-test' });
  const upstreamStarted = Promise.withResolvers();
  const upstreamAborted = Promise.withResolvers();
  const middleware = createAiMiddleware(config, {
    fetchImpl: async (_url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => {
        upstreamAborted.resolve();
        reject(signal.reason);
      }, { once: true });
      upstreamStarted.resolve();
    }),
  });
  const req = Object.assign(new EventEmitter(), { method: 'POST', url: '/api/ai/chat' });
  const res = new EventEmitter();
  middleware(req, res, () => assert.fail('AI route did not handle the request'));
  req.emit('data', Buffer.from(JSON.stringify({ messages })));
  req.emit('end');
  await upstreamStarted.promise;
  res.destroyed = true;
  res.emit('close');
  await upstreamAborted.promise;
});

// ---- 请求路由 ----

test('路由返回脱敏配置、保存配置、调用与 404', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wps-ai-'));
  const file = path.join(dir, 'config.json');

  const initial = await handleRequest({ method: 'GET', pathname: '/api/ai/config', body: undefined, configFile: file });
  assert.equal(initial.status, 200);
  assert.equal(initial.json.configured, false);

  const missingKey = await handleRequest({ method: 'POST', pathname: '/api/ai/chat', body: { messages }, configFile: file });
  assert.equal(missingKey.status, 400);
  assert.equal(missingKey.json.code, 'no-key');

  const saved = await handleRequest({ method: 'POST', pathname: '/api/ai/config', body: { apiKey: 'sk-route', model: 'deepseek-flash' }, configFile: file });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.configured, true);

  const fetchImpl = async () => fakeResponse(200, { choices: [{ message: { content: 'route ok' } }], usage: { total_tokens: 3 } });
  const reply = await handleRequest({ method: 'POST', pathname: '/api/ai/chat', body: { messages }, configFile: file, fetchImpl });
  assert.equal(reply.status, 200);
  assert.equal(reply.json.answer, 'route ok');

  const missing = await handleRequest({ method: 'GET', pathname: '/api/ai/nope', body: undefined, configFile: file });
  assert.equal(missing.status, 404);

  assert.equal(JSON.stringify(saved.json).includes('apiKey'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- 只读选区适配器 ----

test('assistantSelection 读取值、公式并规整基本类型', () => {
  const cells = {
    '1,1': { Value2: 1, Formula: '' },
    '1,2': { Value2: 'abc', Formula: '=SUM(A1)' },
    '2,1': { Value2: true, Formula: '' },
    '2,2': { Value2: null, Formula: '=SUM(B1)' },
  };
  const app = {
    ActiveWorkbook: { Name: 'W' }, ActiveSheet: { Name: 'S' }, Version: '12',
    Selection: { Areas: { Count: 1 }, Rows: { Count: 2 }, Columns: { Count: 2 }, Address() { return '$A$1:$B$2'; },
      Cells: { Item(r, c) { return cells[`${r},${c}`]; } } },
  };
  const info = wps.assistantSelection(app, 200);
  assert.equal(info.range, '$A$1:$B$2');
  assert.deepEqual(info.values, [[1, 'abc'], [true, null]]);
  assert.deepEqual(info.formulas, [[null, '=SUM(A1)'], [null, '=SUM(B1)']]);
});

// ---- 数据范围：当前工作表与整个工作簿 ----

function sheetFixture() {
  const cells = new Map();
  const cellOf = (sheet, address) => {
    const key = `${sheet}!${address.toUpperCase()}`;
    if (!cells.has(key)) cells.set(key, { Value2: null, Formula: '' });
    return cells.get(key);
  };
  const range = (sheet, address) => {
    const parts = address.split(':');
    const size = parts.length === 2 ? 2 : 1;
    return {
      Address: () => address,
      Rows: { Count: size }, Columns: { Count: size },
      Cells: { Item(r, c) { const addr = String.fromCharCode(64 + c) + r; return cellOf(sheet, addr); } },
    };
  };
  const sheet1 = { Name: 'Sheet1', UsedRange: range('Sheet1', 'A1:B2') };
  cellOf('Sheet1', 'A1').Value2 = 1;
  cellOf('Sheet1', 'B1').Value2 = 2;
  cellOf('Sheet1', 'A2').Formula = '=SUM(A1:B1)';
  const sheet2 = { Name: 'Sheet2', UsedRange: range('Sheet2', 'A1') };
  cellOf('Sheet2', 'A1').Value2 = 99;
  const book = { Name: '报价.xlsx', FullName: 'D:/报价.xlsx', ReadOnly: false,
    Sheets: { Count: 2, Item(i) { return i === 1 ? sheet1 : sheet2; } } };
  const app = { ActiveWorkbook: book, ActiveSheet: sheet1, Version: '12' };
  return { app };
}

test('assistantSheet 读取当前工作表的已用区域', () => {
  const info = wps.assistantSheet(sheetFixture().app, 2000);
  assert.equal(info.worksheet, 'Sheet1');
  assert.equal(info.range, 'A1:B2');
  assert.deepEqual(info.values, [[1, 2], [null, null]]);
  assert.deepEqual(info.formulas, [[null, null], ['=SUM(A1:B1)', null]]);
});

test('assistantWorkbook 读取所有工作表并统计总格数', () => {
  const info = wps.assistantWorkbook(sheetFixture().app, 2000);
  assert.equal(info.workbook, '报价.xlsx');
  assert.equal(info.sheets.length, 2);
  assert.deepEqual(info.sheets.map(s => s.name), ['Sheet1', 'Sheet2']);
  assert.equal(info.sheets[1].values[0][0], 99);
  assert.ok(info.totalCells >= 5);
});

test('serializeContext 支持当前工作表与整个工作簿并脱敏', () => {
  const sheetText = serializeContext({ kind: 'sheet', range: 'A1:B2', worksheet: 'Sheet1', values: [['13812345678', 2], [3, 4]] }, { redact: true });
  assert.match(sheetText, /当前工作表：A1:B2/);
  assert.match(sheetText, /138\*\*\*\*5678/);
  const workbookText = serializeContext({ kind: 'workbook', workbook: '报价.xlsx', sheets: [{ name: 'Sheet1', range: 'A1', values: [[1]] }, { name: 'Sheet2', range: '', values: [] }] }, { redact: true });
  assert.match(workbookText, /整个工作簿/);
  assert.match(workbookText, /工作表 Sheet1/);
  assert.match(workbookText, /Sheet2：无数据/);
  assert.match(serializeContext(null), /未提供数据/);
});
