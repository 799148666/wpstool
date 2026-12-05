import { settings } from './core/config.mjs';
import { errorMessage } from './core/executor.mjs';
import { createJournal } from './core/journal.mjs';
import { createTestTool } from './core/tools.mjs';
import { createWpsTestSession } from './core/wps-test-session.mjs';
import { navigate } from './core/sheet-tools.mjs';
import { contextSource, readContextPage } from './core/context-preview.mjs';
import { buildMessages } from './core/ai-context.mjs';
import { createChatClient } from './core/chat-client.mjs';
import { validateOperations } from './core/ai-actions.mjs';
import { createAiExecutor } from './core/ai-executor.mjs';
import { createAiWriteSession } from './core/ai-session.mjs';

const element = id => document.getElementById(id);
const checkbox = element('consent');
const execute = element('execute');
const status = element('status');
const log = element('log');
const wps = window.ToolboxWps;

let app;
let journal;
let tool;
let previewId = null;
let contextScope = 'sheet';
let contextBook = '';
let contextSheet = '';
let contextKey = '';
let contextPage = 1;

let chatClient;
let chatHistory = [];
let selectionContext = null;
let aiAbort = null;
let aiConfigured = false;
let aiBusy = false;
let aiModelName = null;
let aiExecutor = null;
let aiPlanId = null;
let aiScope = settings.ai.defaultScope;

const sections = ['home', 'formulas', 'navigation', 'data', 'compare', 'format', 'assistant', 'log', 'settings'];

function navigateTo(section) {
  invalidatePreview();
  for (const name of sections) {
    element(`page-${name}`).hidden = name !== section;
  }
  element('nav-home').hidden = section === 'home';
  if (section === 'home' && app) run(refresh);
  if (section === 'assistant' && app) loadAiConfig();
  if (section === 'log' && journal) renderLog();
}

for (const card of document.querySelectorAll('[data-nav]')) {
  card.onclick = () => {
    const target = card.getAttribute('data-nav');
    if (target) navigateTo(target);
  };
}
element('nav-home').onclick = () => navigateTo('home');

function show(id, value) {
  element(id).textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function invalidatePreview() {
  tool?.cancel();
  previewId = null;
  checkbox.checked = false;
  execute.disabled = true;
  show('plan', '尚未生成计划');
}

function displayStatus(message, isError = false) {
  status.textContent = message;
  status.className = isError ? 'error' : '';
}

function renderLog() {
  log.value = JSON.stringify(journal.list(), null, 2);
  const unresolved = journal.unresolved().length;
  show('pending-log', unresolved ? `有 ${unresolved} 项操作结果需人工核对。请查看下方日志。` : '');
}

function run(action) {
  try {
    action();
  } catch (error) {
    invalidatePreview();
    try { if (journal) renderLog(); } catch { /* Preserve the original error. */ }
    displayStatus(errorMessage(error), true);
  }
}

async function runAsync(action) {
  try {
    await action();
  } catch (error) {
    displayStatus(errorMessage(error), true);
  }
}

for (const [id, command] of [['goto-range', 'address'], ['goto-first', 'first'], ['goto-last-row', 'last-row'], ['goto-last-cell', 'last-cell']]) {
  element(id).onclick = () => run(() => {
    displayStatus(`已定位到 ${navigate(app, command, element('goto-address').value)}。`);
  });
}

function refresh() {
  const { workbook, worksheet } = wps.context(app);
  show('book', workbook);
  show('sheet', worksheet);
  if (element('context-card').open && !element('page-home').hidden) renderContext();
}

function renderContext() {
  const bookPath = app.ActiveWorkbook?.FullName;
  if (contextBook !== bookPath) contextSheet = '';
  contextBook = bookPath;
  const picker = element('context-worksheet');
  element('context-sheet-picker').hidden = contextScope !== 'workbook';
  element('context-pagination').hidden = true;
  show('range', '尚未读取');
  show('context-page', '');
  show('selection', '');
  try {
    const source = contextSource(app, contextScope, contextSheet);
    show('sheet', source.sheet.Name);
    if (contextScope === 'workbook') {
      contextSheet = source.sheet.Name;
      if (Array.from(picker.options, option => option.value).join('\n') !== source.sheetNames.join('\n')) {
        picker.replaceChildren(...source.sheetNames.map(name => new Option(name, name)));
      }
      picker.value = contextSheet;
    }
    const key = JSON.stringify([source.bookPath, source.sheet.Name, contextScope, source.bounds?.address]);
    if (contextKey !== key) contextPage = 1;
    contextKey = key;
    const result = readContextPage(source, contextPage);
    contextPage = result.page;
    show('range', source.bounds?.address ?? '空白');
    if (!result.totalPages) {
      show('selection', '当前工作表没有可预览的数据。');
      return;
    }
    show('context-page', `${result.address} · 第 ${result.page} / ${result.totalPages} 页`);
    show('selection', result.values);
    element('context-pagination').hidden = result.totalPages <= 1;
    element('context-prev').disabled = result.page <= 1;
    element('context-next').disabled = result.page >= result.totalPages;
  } catch (error) {
    picker.replaceChildren();
    show('selection', errorMessage(error));
  }
}

function setContextScope(scope) {
  contextScope = scope;
  contextSheet = '';
  contextPage = 1;
  show('context-scope', scope === 'workbook' ? '当前工作簿' : scope === 'selection' ? '当前选区' : '当前 Sheet');
  for (const [name, id] of [['sheet', 'read-sheet'], ['workbook', 'read-workbook'], ['selection', 'read']]) {
    const selected = name === scope;
    element(id).classList.toggle('secondary', !selected);
    element(id).setAttribute('aria-pressed', String(selected));
  }
  refresh();
}

element('refresh').onclick = () => run(() => {
  invalidatePreview();
  refresh();
});
element('context-card').ontoggle = () => {
  if (app && element('context-card').open) run(refresh);
};
element('read-sheet').onclick = () => run(() => setContextScope('sheet'));
element('read-workbook').onclick = () => run(() => setContextScope('workbook'));
element('read').onclick = () => run(() => setContextScope('selection'));
element('context-worksheet').onchange = () => run(() => {
  contextSheet = element('context-worksheet').value;
  refresh();
});
element('context-prev').onclick = () => run(() => { contextPage -= 1; refresh(); });
element('context-next').onclick = () => run(() => { contextPage += 1; refresh(); });

element('create').onclick = () => run(() => {
  invalidatePreview();
  const target = tool.create();
  refresh();
  show('plan', target);
  displayStatus('已新建测试工作簿，尚未写入数据。');
});

element('preview').onclick = () => run(() => {
  invalidatePreview();
  const plan = tool.getPreview();
  previewId = plan.id;
  show('plan', plan);
  displayStatus('请核对工作簿、工作表和 A1 的写入计划。');
});

checkbox.onchange = () => { execute.disabled = !previewId || !checkbox.checked; };
execute.onclick = () => run(() => {
  const record = tool.execute(previewId, checkbox.checked);
  invalidatePreview();
  renderLog();
  displayStatus(`写入通过：${record.workbook} / ${record.worksheet} / A1，已读回验证。`);
});

element('copy-log').onclick = () => {
  log.focus();
  log.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { /* Keep log selected. */ }
  displayStatus(copied ? '已复制操作日志 JSON。' : '已选中日志。按 Ctrl+C 复制，然后可另存为 JSON。');
};

// ---- AI 助手 ----

function estimateCost(model, usage) {
  if (!usage) return null;
  const pricing = settings.ai.pricing[model] || settings.ai.pricing.default;
  const input = (usage.promptTokens || 0) / 1e6 * pricing.inputPerM;
  const output = (usage.completionTokens || 0) / 1e6 * pricing.outputPerM;
  return (input + output).toFixed(4);
}

function updateAiSend() {
  element('ai-send').disabled = aiBusy || !aiConfigured || !element('ai-input').value.trim();
}

function setAiBusy(busy, message) {
  aiBusy = busy;
  element('ai-cancel').disabled = !busy;
  element('ai-input').disabled = busy;
  if (message) {
    element('ai-status').textContent = message;
    element('ai-status').className = '';
  }
  updateAiSend();
}

function renderBubble(kind, text, meta) {
  const bubble = document.createElement('div');
  bubble.className = `bubble ${kind}`;
  const label = document.createElement('div');
  label.className = 'bubble-role';
  label.textContent = kind === 'user' ? '你' : kind === 'error' ? '错误' : 'AI';
  const body = document.createElement('div');
  body.className = 'bubble-body';
  body.textContent = text;
  bubble.append(label, body);
  if (meta?.usage) {
    const cost = estimateCost(meta.model, meta.usage);
    const foot = document.createElement('div');
    foot.className = 'bubble-meta';
    foot.textContent = `tokens 入 ${meta.usage.promptTokens ?? 0} · 出 ${meta.usage.completionTokens ?? 0} · 合计 ${meta.usage.totalTokens ?? 0}`
      + (cost !== null ? ` · 估算费用 $${cost}` : '');
    bubble.append(foot);
  }
  element('chat-log').append(bubble);
  element('chat-log').scrollTop = element('chat-log').scrollHeight;
}

async function loadAiConfig() {
  try {
    const response = await fetch('/api/ai/config');
    const config = await response.json();
    if (!response.ok) throw new Error(config.error || '读取配置失败。');
    aiConfigured = config.configured;
    aiModelName = config.model;
    element('ai-model').textContent = config.configured ? config.model : '未配置';
    element('ai-model-input').value = config.model;
    element('ai-timeout').value = String(config.timeoutMs);
    element('ai-max-tokens').value = String(config.maxTokens);
    element('ai-config-state').textContent = config.configured
      ? `已配置：模型 ${config.model} · 超时 ${config.timeoutMs}ms · 最大输出 ${config.maxTokens} tokens`
      : '尚未配置 API Key，AI 功能不可用。请在下方填入并保存。';
    element('home-ai').textContent = config.configured
      ? `AI 助手：模型 ${config.model} · 已配置`
      : 'AI 助手：未配置 API Key，请在“设置”中填写。';
    updateAiSend();
  } catch (error) {
    aiConfigured = false;
    element('ai-model').textContent = '未连接';
    element('ai-config-state').textContent = `无法连接本机 AI 服务：${errorMessage(error)}`;
    element('home-ai').textContent = 'AI 助手：无法连接本机服务。';
    updateAiSend();
  }
}

function scopeLabel(scope) {
  return scope === 'selection' ? '当前选区' : scope === 'workbook' ? '本工作簿' : '当前 Sheet';
}

function readAiContext() {
  const max = settings.ai.maxContextCells;
  if (aiScope === 'selection') {
    const sel = wps.assistantSelection(app, max);
    selectionContext = { kind: 'selection', address: sel.range, worksheet: sel.worksheet, values: sel.values, formulas: sel.formulas };
    element('ai-range').textContent = `${sel.worksheet}!${sel.range}`;
  } else if (aiScope === 'workbook') {
    const wb = wps.assistantWorkbook(app, max);
    selectionContext = { kind: 'workbook', workbook: wb.workbook, sheets: wb.sheets.map(s => ({ name: s.name, range: s.range, values: s.values, formulas: s.formulas })) };
    element('ai-range').textContent = `${wb.workbook} · 共 ${wb.sheets.length} 张表`;
  } else {
    const sh = wps.assistantSheet(app, max);
    selectionContext = { kind: 'sheet', range: sh.range, worksheet: sh.worksheet, values: sh.values, formulas: sh.formulas };
    element('ai-range').textContent = `${sh.worksheet}!${sh.range}`;
  }
  element('ai-scope').textContent = scopeLabel(aiScope);
  element('ai-status').textContent = `已读取${scopeLabel(aiScope)}作为上下文（${element('ai-redact').checked ? '已脱敏' : '未脱敏'}）。`;
  element('ai-status').className = '';
}

function setAiScope(scope) {
  aiScope = scope;
  selectionContext = null;
  for (const [name, id] of [['selection', 'ai-scope-selection'], ['sheet', 'ai-scope-sheet'], ['workbook', 'ai-scope-workbook']]) {
    element(id).classList.toggle('secondary', name !== scope);
  }
  element('ai-scope').textContent = scopeLabel(scope);
  element('ai-range').textContent = '尚未读取';
  readAiContext();
}

async function sendAi() {
  const question = element('ai-input').value;
  if (!question.trim()) return;
  const redact = element('ai-redact').checked;
  /** @type {Array<{role: string, content: string}>} */
  let messages;
  try {
    if (!selectionContext) readAiContext();
    messages = buildMessages({ question, context: selectionContext, history: chatHistory, redact });
  } catch (error) {
    const message = errorMessage(error);
    renderBubble('error', message, null);
    element('ai-status').textContent = message;
    element('ai-status').className = 'error';
    return;
  }
  const userContent = messages[messages.length - 1].content;
  renderBubble('user', question.trim(), null);
  element('ai-input').value = '';
  updateAiSend();
  setAiBusy(true, `正在请求 ${aiModelName || 'DeepSeek'}…`);
  const controller = new AbortController();
  aiAbort = controller;
  try {
    const result = await chatClient.ask(messages, { signal: controller.signal, structured: true });
    if (controller.signal.aborted) return;
    chatHistory.push({ role: 'user', content: userContent });
    chatHistory.push({ role: 'assistant', content: result.answer });
    renderBubble('assistant', result.answer, result.usage ? { usage: result.usage, model: result.model || aiModelName } : null);
    if (result.operations?.length) {
      try {
        previewOperations(result.operations);
        renderBubble('assistant', 'AI 提议了写入操作，已生成操作计划，请核对后确认执行。', null);
      } catch (planError) {
        renderBubble('error', `AI 提议的操作未通过安全校验，已拒绝执行：${errorMessage(planError)}`, null);
      }
    }
    element('ai-status').textContent = '已完成。';
    element('ai-status').className = '';
  } catch (error) {
    const message = errorMessage(error);
    renderBubble('error', message, null);
    element('ai-status').textContent = message;
    element('ai-status').className = 'error';
  } finally {
    aiAbort = null;
    setAiBusy(false, '');
    updateAiSend();
  }
}

function cancelAi() {
  if (aiAbort) {
    aiAbort.abort();
    aiAbort = null;
  }
}

window.addEventListener('pagehide', cancelAi);

function clearAi() {
  cancelAi();
  chatHistory = [];
  selectionContext = null;
  element('chat-log').textContent = '';
  element('ai-range').textContent = '尚未读取';
  element('ai-scope').textContent = scopeLabel(aiScope);
  element('ai-status').textContent = '';
  element('ai-status').className = '';
  dismissAiPlan();
}

async function saveAiConfig() {
  const body = {
    model: element('ai-model-input').value.trim(),
    timeoutMs: Number(element('ai-timeout').value),
    maxTokens: Number(element('ai-max-tokens').value),
  };
  const key = element('ai-key').value.trim();
  if (key) body.apiKey = key;
  const response = await fetch('/api/ai/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '保存失败。');
  element('ai-key').value = '';
  await loadAiConfig();
  element('ai-status').textContent = '设置已保存。';
  element('ai-status').className = '';
}

function updateAiPlanExecute() {
  element('ai-plan-execute').disabled = !aiPlanId || !element('ai-plan-confirm').checked;
}

function previewOperations(operations) {
  const ops = validateOperations(operations);
  const session = createAiWriteSession(app);
  aiExecutor = createAiExecutor(session, journal.append);
  const plan = aiExecutor.preview(ops);
  aiPlanId = plan.id;
  element('ai-plan').textContent = JSON.stringify(plan, null, 2);
  element('ai-plan-box').hidden = false;
  element('ai-plan-confirm').checked = false;
  element('ai-permission').textContent = 'L2 · 受控写入（待确认）';
  updateAiPlanExecute();
}

function dismissAiPlan() {
  aiExecutor?.cancel();
  aiExecutor = null;
  aiPlanId = null;
  element('ai-plan-box').hidden = true;
  element('ai-plan-confirm').checked = false;
  element('ai-plan-execute').disabled = true;
  element('ai-permission').textContent = 'L1 · 只读分析';
}

function executeAiPlan() {
  if (!aiExecutor || !aiPlanId) throw new Error('没有待执行的操作计划。');
  try {
    const actual = aiExecutor.execute(aiPlanId, element('ai-plan-confirm').checked);
    renderLog();
    return actual;
  } finally {
    dismissAiPlan();
  }
}

function runAi(action) {
  try {
    action();
  } catch (error) {
    element('ai-status').textContent = errorMessage(error);
    element('ai-status').className = 'error';
  }
}

element('ai-scope-selection').onclick = () => runAi(() => setAiScope('selection'));
element('ai-scope-sheet').onclick = () => runAi(() => setAiScope('sheet'));
element('ai-scope-workbook').onclick = () => runAi(() => setAiScope('workbook'));
element('ai-input').oninput = updateAiSend;
element('ai-send').onclick = () => runAsync(sendAi);
element('ai-cancel').onclick = () => { cancelAi(); };
element('ai-clear').onclick = clearAi;
element('ai-save-config').onclick = () => runAsync(saveAiConfig);
element('ai-plan-confirm').onchange = updateAiPlanExecute;
element('ai-plan-execute').onclick = () => run(() => {
  const actual = executeAiPlan();
  displayStatus(`AI 操作已执行并核验 ${actual.length} 项，详见运行记录。`);
});
element('ai-plan-dismiss').onclick = dismissAiPlan;

run(() => {
  app = wps.application();
  journal = createJournal(window.localStorage);
  tool = createTestTool(createWpsTestSession(app), journal.append);
  chatClient = createChatClient();
  for (const id of ['refresh', 'read', 'read-sheet', 'read-workbook', 'create', 'preview',
    'goto-address', 'goto-range', 'goto-first', 'goto-last-row', 'goto-last-cell']) element(id).disabled = false;
  for (const id of ['ai-clear', 'ai-input', 'ai-key', 'ai-model-input', 'ai-timeout', 'ai-max-tokens', 'ai-save-config', 'ai-scope-selection', 'ai-scope-sheet', 'ai-scope-workbook']) {
    element(id).disabled = false;
  }
  element('ai-scope').textContent = scopeLabel(aiScope);
  refresh();
  renderLog();
  displayStatus('已连接 WPS。从首页选择工具，或在“AI 助手”中提问。');
  loadAiConfig();
});
