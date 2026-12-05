(function (root) {
  'use strict';
  function application() {
    var app = root.Application || (root.wps && root.wps.EtApplication && root.wps.EtApplication());
    if (!app) throw new Error('未连接 WPS 表格 JS API。请从 WPS 顶部 Toolbox 打开。');
    return app;
  }
  function context(app) {
    var book = app.ActiveWorkbook;
    var sheet = app.ActiveSheet;
    if (!book || !sheet) throw new Error('请先打开一个工作簿和工作表。');
    return { workbook: String(book.Name), worksheet: String(sheet.Name), version: String(app.Version) };
  }
  function scalar(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
    return String(value);
  }
  // 逐格读取一个矩形区域，避免不同版本二维数组方向差异；不读取区域以外的内容。
  function readArea(range, maxCells) {
    var rows = Number(range.Rows.Count), columns = Number(range.Columns.Count);
    if (!Number.isInteger(maxCells) || maxCells < 1 || !Number.isInteger(rows) || !Number.isInteger(columns)
      || rows < 1 || columns < 1 || rows * columns > maxCells) {
      throw new Error('数据量超过 ' + maxCells + ' 格，请缩小范围。');
    }
    var values = [], formulas = [];
    for (var r = 1; r <= rows; r++) {
      var rowValues = [], rowFormulas = [];
      for (var c = 1; c <= columns; c++) {
        var cell = range.Cells.Item(r, c);
        rowValues.push(scalar(cell.Value2));
        var formula = cell.Formula;
        rowFormulas.push(typeof formula === 'string' && formula.charAt(0) === '=' ? formula : null);
      }
      values.push(rowValues); formulas.push(rowFormulas);
    }
    return {
      range: typeof range.Address === 'function' ? range.Address() : String(range.Address),
      rows: rows, columns: columns, values: values, formulas: formulas,
    };
  }
  function selection(app, maxCells) {
    var info = context(app);
    var range = app.Selection;
    if (!range || !range.Areas || range.Areas.Count !== 1) throw new Error('请选中单个连续的单元格区域。');
    var data = readArea(range, maxCells);
    info.range = data.range; info.rows = data.rows; info.columns = data.columns;
    info.values = data.values;
    return info;
  }
  // AI 助手使用的只读上下文：选区、当前工作表或整个工作簿。
  function assistantSelection(app, maxCells) {
    var info = context(app);
    var range = app.Selection;
    if (!range || !range.Areas || range.Areas.Count !== 1) throw new Error('请选中单个连续的单元格区域。');
    var data = readArea(range, maxCells);
    return { workbook: info.workbook, worksheet: info.worksheet, range: data.range, rows: data.rows, columns: data.columns, values: data.values, formulas: data.formulas };
  }
  function assistantSheet(app, maxCells) {
    var info = context(app);
    var sheet = app.ActiveSheet;
    var used = sheet.UsedRange;
    if (!used) throw new Error('当前工作表没有数据。');
    var data = readArea(used, maxCells);
    return { workbook: info.workbook, worksheet: info.worksheet, range: data.range, rows: data.rows, columns: data.columns, values: data.values, formulas: data.formulas };
  }
  function assistantWorkbook(app, maxCells) {
    var book = app.ActiveWorkbook;
    if (!book || !book.Sheets || typeof book.Sheets.Item !== 'function') throw new Error('WPS 未提供工作表集合。');
    var count = Number(book.Sheets.Count);
    var sheets = [];
    var totalCells = 0;
    for (var i = 1; i <= count; i++) {
      var sheet = book.Sheets.Item(i);
      var name = sheet ? String(sheet.Name) : '';
      var used = sheet && sheet.UsedRange;
      if (!used) { sheets.push({ name: name, range: '', rows: 0, columns: 0, values: [], formulas: [] }); continue; }
      var data = readArea(used, maxCells);
      totalCells += data.rows * data.columns;
      if (totalCells > maxCells) throw new Error('整个工作簿数据量超过 ' + maxCells + ' 格，请选择单个工作表或选区。');
      sheets.push({ name: name, range: data.range, rows: data.rows, columns: data.columns, values: data.values, formulas: data.formulas });
    }
    return { workbook: String(book.Name), sheets: sheets, totalCells: totalCells };
  }
  root.ToolboxWps = {
    application: application, context: context, selection: selection,
    assistantSelection: assistantSelection, assistantSheet: assistantSheet, assistantWorkbook: assistantWorkbook,
  };
  if (typeof module !== 'undefined') module.exports = root.ToolboxWps;
})(typeof window !== 'undefined' ? window : globalThis);
