const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseArea, parseCell } = require('../web/core/addresses.mjs');
const { createFormulaTools, freezeSelectedFormulas } = require('../web/core/formula-tools.mjs');
const { navigate } = require('../web/core/sheet-tools.mjs');

function fixture() {
  const cells = new Map();
  const findCalls = [];
  const book = { Name: 'fixture.xlsx', FullName: 'D:/fixture.xlsx', ReadOnly: false };
  const sheet = { Name: 'Sheet1', CodeName: 'Sheet1', ProtectContents: false, Range: range };
  sheet.UsedRange = range('A1:G10');
  const app = { ActiveWorkbook: book, ActiveSheet: sheet, Selection: range('A1:A2'), Goto(target) { this.Selection = target; } };
  const records = [];
  const tool = createFormulaTools(app, record => records.push(record));

  function range(address) {
    const box = parseArea(address);
    if (cells.has(box.address)) return cells.get(box.address);
    let value = null;
    let formula = null;
    const data = {
      Address: () => box.address,
      Areas: { Count: 1 },
      get Value2() { return value; },
      set Value2(next) { value = next; formula = null; },
      get Formula() { return formula ?? value ?? ''; },
      set Formula(next) { formula = next; value = next === '=1/0' ? 2007 : 55; },
      get HasFormula() { return formula !== null; },
      get Text() { return formula === '=1/0' ? '#DIV/0!' : String(value ?? ''); },
      ClearContents() { formula = value = null; },
      Find(what, after, lookIn, lookAt, order, direction, matchCase, matchByte, format) {
        findCalls.push([what, lookIn, lookAt, order, matchCase, matchByte, format]);
        const origin = parseCell(after.Address());
        const key = point => point.row * 16384 + point.column;
        const inRange = point => point.row >= box.top && point.row <= box.bottom && point.column >= box.left && point.column <= box.right;
        const contents = [...cells.values()].filter(cell => cell.Value2 !== null).map(cell => parseCell(cell.Address()))
          .filter(inRange).sort((a, b) => key(a) - key(b));
        const ordered = direction === 1 ? contents : contents.reverse();
        const match = ordered.find(point => direction === 1 ? key(point) > key(origin) : key(point) < key(origin)) ?? ordered[0];
        return match ? range(match.address) : null;
      },
    };
    if (box.size === 1) cells.set(box.address, data);
    return data;
  }
  return { app, book, sheet, tool, records, range, findCalls, select: address => { app.Selection = range(address); } };
}

test('所有公式模板只生成当前连续选区的引用，确认后写入单个空格并核验', () => {
  for (const fn of ['SUM', 'AVERAGE', 'MAX', 'MIN', 'COUNT', 'COUNTA', 'MEDIAN', 'PRODUCT']) {
    const f = fixture();
    const plan = f.tool.preview(fn, '');
    assert.equal(f.range('A3').Formula, '');
    assert.deepEqual(plan.changes[0].after, { kind: 'formula', value: `=${fn}(A1:A2)` });
    plan.changes[0].after.value = '=untrusted()';
    assert.equal(f.tool.execute(plan.id, true)[0].snapshot.formula, `=${fn}(A1:A2)`);
    assert.deepEqual(f.records.map(row => row.result), ['prepared', 'verified']);
    assert.throws(() => f.tool.execute(plan.id, true), /确认/);
  }
});

test('拒绝目标与选区重叠、非空、文本格式和跨表地址', () => {
  const f = fixture();
  f.range('B1').Value2 = 0;
  f.range('B2').NumberFormat = '@';
  assert.throws(() => f.tool.preview('SUM', 'A2'), /循环/);
  assert.throws(() => f.tool.preview('SUM', 'B1'), /已有内容/);
  assert.throws(() => f.tool.preview('SUM', 'B2'), /文本格式/);
  assert.throws(() => f.tool.preview('SUM', 'Sheet2!B1'), /A1 地址/);
  assert.throws(() => f.tool.preview('HYPERLINK', 'B3'), /允许/);
});

test('确认前切换源选区、工作簿或保护状态都不会写入', () => {
  for (const change of [f => f.select('B1'), f => { f.book.FullName = 'D:/other/fixture.xlsx'; }, f => { f.sheet.ProtectContents = true; }]) {
    const f = fixture();
    const plan = f.tool.preview('SUM', '');
    change(f);
    assert.throws(() => f.tool.execute(plan.id, true));
    assert.equal(f.range('A3').Value2, null);
    assert.equal(f.records.length, 0);
  }
});

test('公式转数值跳过常量、不支持函数和计算错误，记录原式与实际数值', () => {
  const f = fixture();
  f.select('A1:A4');
  f.range('A1').Formula = '=SUM(B1:B2)';
  f.range('A2').Value2 = 55;
  f.range('A3').Formula = '=1/0';
  f.range('A4').Formula = '=SEQUENCE(1)';
  const plan = f.tool.preview('freeze', '');
  assert.equal(plan.skipped, 3);
  assert.deepEqual(f.tool.execute(plan.id, true), [{ address: 'A1', snapshot: { formula: null, value: 55 } }]);
  assert.deepEqual(f.records[0].changes[0].before, { formula: '=SUM(B1:B2)', value: 55 });
  assert.equal(f.range('A3').Formula, '=1/0');
  assert.equal(f.range('A4').Formula, '=SEQUENCE(1)');
});

test('批量转换第二格失败后恢复第一格的原公式', () => {
  const f = fixture();
  f.range('A1').Formula = '=SUM(B1:B2)';
  f.range('A2').Formula = '=21+34';
  Object.defineProperty(f.range('A2'), 'Value2', { get: () => 55, set: () => { throw Error('simulated failure'); } });
  const plan = f.tool.preview('freeze', '');
  assert.throws(() => f.tool.execute(plan.id, true), /已恢复/);
  assert.equal(f.range('A1').Formula, '=SUM(B1:B2)');
  assert.equal(f.range('A2').Formula, '=21+34');
  assert.deepEqual(f.records.map(record => record.result), ['prepared', 'rolled-back']);
});

test('位数对话框提交后按计算快照转换，仅处理选区内的数值公式', () => {
  const f = fixture();
  f.select('A1:A4');
  f.range('A1').Formula = '=ROUND(B1,3)';
  f.range('A2').Formula = '=A1*100';
  f.range('A3').Value2 = 123.456;
  f.range('A4').Formula = '=1/0';
  f.range('A5').Formula = '=SUM(B1:B2)';
  Object.defineProperty(f.range('A1'), 'Value2', {
    configurable: true,
    get() { return this.HasFormula ? 1.235 : this.Formula; },
    set(value) { this.ClearContents(); Object.defineProperty(this, 'Value2', { value }); },
  });
  Object.defineProperty(f.range('A2'), 'Value2', {
    configurable: true,
    get() { return this.HasFormula ? f.range('A1').Value2 * 100 : this.Formula; },
    set(value) { this.ClearContents(); Object.defineProperty(this, 'Value2', { value }); },
  });
  f.app.InputBox = (message, title, initial) => { assert.equal(initial, 2); return 2; };
  f.app.WorksheetFunction = { Round: (value, digits) => Number(value.toFixed(digits)) };
  let data = null;
  const storage = { getItem: () => data, setItem: (_, content) => { data = content; } };
  const result = freezeSelectedFormulas(f.app, storage);
  assert.deepEqual(result.map(({snapshot}) => snapshot.value), [1.24, 123.5]);
  assert.equal(f.range('A3').Value2, 123.456);
  assert.equal(f.range('A4').Formula, '=1/0');
  assert.equal(f.range('A5').Formula, '=SUM(B1:B2)');
  assert.deepEqual(JSON.parse(data).map(record => record.result), ['prepared', 'verified']);
});

test('取消与非法位数不修改公式，零位小数会执行', () => {
  const f = fixture();
  f.range('A1').Formula = '=SUM(B1:B2)';
  let data = null;
  const storage = { getItem: () => data, setItem: (_, content) => { data = content; } };
  f.app.WorksheetFunction = { Round: (value, digits) => Number(value.toFixed(digits)) };
  f.app.InputBox = () => false;
  assert.equal(freezeSelectedFormulas(f.app, storage), undefined);
  f.app.InputBox = () => 1.5;
  assert.throws(() => freezeSelectedFormulas(f.app, storage), /整数/);
  assert.equal(data, null);
  assert.equal(f.range('A1').Formula, '=SUM(B1:B2)');
  f.app.InputBox = () => 0;
  assert.equal(freezeSelectedFormulas(f.app, storage)[0].snapshot.formula, null);
});

test('空白表、稀疏表及区域定位与读取顺序一致', () => {
  const f = fixture();
  assert.throws(() => navigate(f.app, 'first'), /没有可定位/);
  f.range('C2').Value2 = '首行';
  f.range('A7').Value2 = 0;
  f.range('D7').Formula = '=SUM(D1:D2)';
  assert.equal(navigate(f.app, 'first'), 'C2');
  assert.equal(navigate(f.app, 'last-row'), 'A7');
  assert.equal(navigate(f.app, 'last-cell'), 'D7');
  assert.equal(navigate(f.app, 'address', '$c$5:$a$3'), 'A3:C5');
  assert.deepEqual(f.findCalls[0], ['*', -4123, 2, 1, false, false, false]);
  assert.throws(() => navigate(f.app, 'address', 'XFE7'), /超出/);
});
