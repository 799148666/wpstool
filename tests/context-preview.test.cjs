const { test } = require('node:test');
const assert = require('node:assert/strict');
const { contextSource, readContextPage } = require('../web/core/context-preview.mjs');
const { parseArea } = require('../web/core/addresses.mjs');

function sheet(name, usedAddress, calls, bulk = true) {
  return {
    Name: name,
    UsedRange: usedAddress && { Address: usedAddress },
    Range(address) {
      calls.push([name, address]);
      const { top, bottom, left, right } = parseArea(address);
      const values = Array.from({ length: bottom - top + 1 }, (_, row) =>
        Array.from({ length: right - left + 1 }, (_, column) => (top + row) * 100 + left + column));
      return {
        Value2: address.includes(':') ? (bulk ? values : null) : values[0][0],
        Cells: { Item(row, column) { return { Value2: values[row - 1][column - 1] }; } },
      };
    },
  };
}

test('超过 200 格的选区可翻到末页，按需读取各页且不读取选区之外', () => {
  const calls = [];
  const current = sheet('记录', 'A1:Z1500', calls);
  const app = {
    ActiveWorkbook: { Name: '本机测试' },
    ActiveSheet: current,
    Selection: { Address: '$D$5:$D$604', Areas: { Count: 1 } },
  };
  const source = contextSource(app, 'selection');
  assert.equal(source.bounds.size, 600);
  assert.deepEqual(calls, []);
  const first = readContextPage(source, 1);
  assert.equal(first.values.length, 512);
  assert.equal(first.totalPages, 2);
  assert.deepEqual(first.values[0], [504]);
  const last = readContextPage(source, 2);
  assert.equal(last.values.length, 88);
  assert.deepEqual(last.values.at(-1), [60404]);
  assert.deepEqual(calls, [['记录', 'D5:D516'], ['记录', 'D517:D604']]);
});

test('当前 Sheet 使用已用区域，整簿可浏览其他工作表，并兼容逐格读取', () => {
  const calls = [];
  const first = sheet('数据 1', 'A1', calls);
  const second = sheet('数据 2', 'B3:C4', calls, false);
  const worksheets = { Count: 2, Item: index => [first, second][index - 1] };
  const app = { ActiveWorkbook: { Name: '示例.xlsx', Worksheets: worksheets }, ActiveSheet: second };
  assert.equal(contextSource(app, 'sheet').bounds.address, 'B3:C4');
  assert.equal(contextSource(app, 'workbook').sheet.Name, '数据 2');
  const context = contextSource(app, 'workbook', '数据 1');
  assert.deepEqual(context.sheetNames, ['数据 1', '数据 2']);
  assert.deepEqual(readContextPage(context, 1).values, [[101]]);
  const secondPage = readContextPage(contextSource(app, 'sheet'), 1);
  assert.deepEqual(secondPage.values, [[302, 303], [402, 403]]);
  assert.deepEqual(calls, [['数据 1', 'A1'], ['数据 2', 'B3:C4']]);
});

test('整列和宽表以矩形分页，保留最右边的单元格', () => {
  const current = sheet('宽表', 'A1:AH17', []);
  const app = {
    ActiveWorkbook: { Name: '示例.xlsx' },
    ActiveSheet: current,
    Selection: { Address: 'A:A', Areas: { Count: 1 }, Row: 1, Column: 1, Rows: { Count: 1048576 }, Columns: { Count: 1 } },
  };
  assert.equal(contextSource(app, 'selection').bounds.size, 1048576);
  const last = readContextPage(contextSource(app, 'sheet'), 4);
  assert.equal(last.totalPages, 4);
  assert.equal(last.address, 'AG17:AH17');
  assert.deepEqual(last.values, [[1733, 1734]]);
});
