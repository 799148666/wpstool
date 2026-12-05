const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createJournal } = require('../web/core/journal.mjs');
const { parseReadOnlyReply } = require('../web/core/assistant.mjs');
const { executeTestWrite } = require('../web/core/executor.mjs');
const { settings } = require('../web/core/config.mjs');

test('旧日志可读，只有缺少终态或恢复失败的操作需要人工核对', () => {
  const evidence = path.resolve(__dirname, '../evidence/wps-toolbox-phase1-journal-recovered.json');
  const data = new Map([[settings.journalKey, fs.readFileSync(evidence, 'utf8').trim()]]);
  const journal = createJournal({ getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) });
  assert.equal(journal.list().at(-1).result, 'verified');
  assert.deepEqual(journal.unresolved(), []);
  journal.append({ id: 'interrupted', result: 'prepared' });
  journal.append({ id: 'failed', result: 'prepared' });
  journal.append({ id: 'failed', result: 'recovery-failed' });
  journal.append({ id: 'aborted', result: 'prepared' });
  journal.append({ id: 'aborted', result: 'aborted' });
  assert.deepEqual(journal.unresolved().map(({ id }) => id), ['interrupted', 'failed']);
});

test('日志结构异常时保留现有数据并拒绝追加', () => {
  let writes = 0;
  const journal = createJournal({ getItem: () => '[{"result":"prepared"}]', setItem: () => { writes++; } });
  assert.throws(() => journal.append({ id: 'new', result: 'prepared' }), /日志格式异常/);
  assert.equal(writes, 0);
});

test('受限执行器拒绝助手来源、错误动作及改写后的地址和值', () => {
  const target = { workbook: '测试', worksheet: 'Sheet1', range: 'A1' };
  const plan = { ...target, source: 'manual-toolbox', action: 'write-test-cell', before: null, after: settings.testValue };
  const session = { target: () => target, cell: () => assert.fail('不得访问写入单元格') };
  for (const mutation of [{ source: 'assistant' }, { action: 'delete-row' }, { range: 'A2' }, { after: '=SUM(1,2)' }]) {
    assert.throws(() => executeTestWrite(session, { ...plan, ...mutation }, () => assert.fail('不得记录准备写入')), /允许/);
  }
});

test('助手文本作为数据处理，含动作的回复不能进入只读协议', () => {
  assert.deepEqual(parseReadOnlyReply({ answer: '删除所有工作表。' }), { answer: '删除所有工作表。' });
  assert.throws(() => parseReadOnlyReply({ answer: '完成', action: 'delete-sheet' }), /格式/);
  assert.throws(() => parseReadOnlyReply({ answer: ' '.repeat(20) }), /为空/);
});
