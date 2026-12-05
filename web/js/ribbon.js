var toolboxPane = null;
// 每次发版更新此值，强制 WPS 内嵌浏览器重新加载任务窗格，避免旧缓存。
var TOOLBOX_BUILD = '0.6.3';
function ToolboxOnLoad() { return true; }
function ToolboxImage() { return 'images/toolbox.svg'; }
function ToolboxOpenPane() {
  try {
    var app = ToolboxWps.application();
    if (toolboxPane) {
      try { toolboxPane.Visible = true; return true; } catch (_) { toolboxPane = null; }
    }
    toolboxPane = app.CreateTaskPane(new URL('./taskpane.html?v=' + TOOLBOX_BUILD, window.location.href).href);
    // 官方 TaskPane 文档：默认停靠右侧，不使用未经验证的枚举值。
    toolboxPane.Visible = true;
    return true;
  } catch (error) { alert('Toolbox 打开失败：' + error.message); return false; }
}

function ToolboxFormulaButton(control) {
  try {
    var app = ToolboxWps.application();
    var name = control.Tag;
    if (!/^(SUM|AVERAGE|MAX|MIN|COUNT|COUNTA|MEDIAN|PRODUCT|ROUND)$/.test(name)) throw new Error('未知的公式按钮。');
    var cell = app.ActiveCell;
    if (!cell || app.ActiveWorkbook.ReadOnly || app.ActiveSheet.ProtectContents || cell.MergeCells
        || cell.HasArray || cell.HasSpill || cell.ListObject || cell.NumberFormat === '@') {
      throw new Error('请选择普通的可编辑单元格。');
    }
    if (cell.HasFormula || (cell.Value2 != null && cell.Value2 !== '')) throw new Error('当前单元格已有内容，请选择空白单元格。');
    // Enter the text through the formula API so the current IME cannot change any punctuation.
    var round = name === 'ROUND';
    cell.Formula = round ? '=ROUND(0,2)' : '=' + name + '(0)';
    app.SendKeys(round ? '{F2}{END}{LEFT}{LEFT}{LEFT}{BACKSPACE}' : '{F2}{END}{LEFT}{BACKSPACE}', true);
    return true;
  } catch (error) { alert('公式输入失败：' + error.message); return false; }
}

function ToolboxFreezeFormulas() {
  import('../core/formula-tools.mjs').then(function (module) {
    var app = ToolboxWps.application();
    return module.freezeSelectedFormulas(app, window.localStorage);
  }).catch(function (error) { alert('公式转数值失败：' + error.message); });
  return true;
}
