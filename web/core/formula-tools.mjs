import { addressAt, parseArea, parseCell } from './addresses.mjs';
import { settings } from './config.mjs';
import { errorMessage } from './executor.mjs';
import { bindWriteTarget, rangeBounds, readCell, selectedArea } from './sheet-tools.mjs';
import { createJournal } from './journal.mjs';

/** @typedef {import('../../types/sheet').App} App */
/** @typedef {import('../../types/sheet').ScalarCell} ScalarCell */
/** @typedef {import('../../types/sheet').FormulaPlan} FormulaPlan */
/** @typedef {import('../../types/sheet').FormulaRecord} FormulaRecord */
/** @typedef {import('../../types/sheet').Change} Change */
/** @typedef {ReturnType<typeof bindWriteTarget>} BoundTarget */

const functions = new Set(['SUM', 'AVERAGE', 'MAX', 'MIN', 'COUNT', 'COUNTA', 'MEDIAN', 'PRODUCT']);
const reference = '\\$?[A-Z]{1,3}\\$?[1-9]\\d{0,6}';
const scalarTerm = `(?:${reference}|(?:\\d+(?:\\.\\d+)?|\\.\\d+))`;
const scalarArithmetic = new RegExp(`^=[+-]?${scalarTerm}(?:[+*/^%-]${scalarTerm})*$`, 'i');
const scalarAggregate = new RegExp(`^=([A-Z]+)\\((${reference})(?::(${reference}))?\\)$`, 'i');

/** @param {string} formula */
function safeScalar(formula) {
  const normalized = formula.replace(/\s/g, '').toUpperCase();
  const aggregate = scalarAggregate.exec(normalized);
  return aggregate ? functions.has(aggregate[1]) : scalarArithmetic.test(normalized);
}

/** @param {ScalarCell} a @param {ScalarCell} b */
const sameSnapshot = (a, b) => a.formula === b.formula && a.value === b.value && a.calculationError === b.calculationError;

/** @param {Change} change @param {ScalarCell} current */
function isApplied(change, current) {
  return change.after.kind === 'formula'
    ? current.formula?.toUpperCase() === change.after.value.toUpperCase()
    : current.formula === null && current.value === change.after.value;
}

/** @param {BoundTarget} target @param {FormulaPlan} plan @param {(record: FormulaRecord) => void} append @param {number} now */
function commit(target, plan, append, now, useCapturedResults = false) {
  const base = { ...plan, confirmedAt: new Date(now).toISOString() };
  /** @param {Change} change */
  function assertUnchanged(change) {
    const cell = target.cell(change.address);
    const current = readCell(cell);
    if (cell.NumberFormat === '@' || (useCapturedResults
      ? current.formula !== change.before.formula : !sameSnapshot(change.before, current))) {
      throw new Error(`${change.address} 的内容已发生变化，请重新操作。`);
    }
  }

  plan.changes.forEach(assertUnchanged);
  append({ ...base, result: 'prepared' });
  /** @type {Change[]} */
  const attempted = [];
  try {
    plan.changes.forEach(assertUnchanged);
    for (const change of plan.changes) {
      assertUnchanged(change);
      const cell = target.cell(change.address);
      attempted.push(change);
      if (change.after.kind === 'formula') cell.Formula = change.after.value;
      else cell.Value2 = change.after.value;
      const readback = readCell(target.cell(change.address));
      if (!isApplied(change, readback)) throw new Error(`${change.address} 写入后读回不一致。`);
      if (readback.calculationError) throw new Error(`${change.address} 公式返回 ${readback.calculationError}。`);
    }
    const actual = plan.changes.map(change => {
      const snapshot = readCell(target.cell(change.address));
      if (!isApplied(change, snapshot) || snapshot.calculationError) throw new Error(`${change.address} 在最终核验时发生变化或计算失败。`);
      return { address: change.address, snapshot };
    });
    append({ ...base, result: 'verified', actual });
    return actual;
  } catch (cause) {
    const error = errorMessage(cause);
    const recoveryErrors = [];
    for (const change of attempted.reverse()) {
      try {
        const cell = target.cell(change.address);
        const current = readCell(cell);
        if (sameSnapshot(change.before, current) || (useCapturedResults && change.before.formula === current.formula)) continue;
        if (!isApplied(change, current)) throw new Error('发现未知内容，已保留当前值。');
        if (change.before.formula !== null) cell.Formula = change.before.formula;
        else cell.ClearContents();
        const restored = readCell(target.cell(change.address));
        if (useCapturedResults ? change.before.formula !== restored.formula : !sameSnapshot(change.before, restored)) {
          throw new Error('恢复后的内容与原记录不一致。');
        }
      } catch (restoration) { recoveryErrors.push(`${change.address}：${errorMessage(restoration)}`); }
    }
    const result = recoveryErrors.length ? 'recovery-failed' : attempted.length ? 'rolled-back' : 'aborted';
    try { append({ ...base, result, error, recoveryErrors }); }
    catch (journalCause) { throw new Error(`${error}；状态 ${result}；无法保存最终日志：${errorMessage(journalCause)}`); }
    const description = { 'recovery-failed': '需人工核对', 'rolled-back': '已恢复已改动的单元格', aborted: '写入已停止' };
    throw new Error(`${error}；${description[result]}${recoveryErrors.length ? `：${recoveryErrors.join('、')}` : '。'}`);
  }
}

/** @typedef {import('../../types/sheet').Range} Range */

/** @param {Range | null | undefined} range */
function areas(range) {
  if (!range?.Areas?.Count) throw new Error('请选择单元格区域。');
  const collection = range.Areas;
  if (Number(collection.Count) === 1) return [range];
  if (!collection.Item) throw new Error('WPS 无法读取所选的多个区域。');
  return Array.from({ length: Number(collection.Count) }, (_, i) => collection.Item?.(i + 1)).filter(item => item != null);
}

/** @param {Range} range @param {ReturnType<typeof parseArea>} selection @param {ReturnType<typeof parseArea>} used */
function* candidateAddresses(range, selection, used) {
  /** @type {ReturnType<typeof parseArea>[]} */
  let matches = [selection];
  if (selection.size > 1 && range.SpecialCells) {
    try {
      // xlCellTypeFormulas = -4123, xlNumbers = 1.
      const found = range.SpecialCells(-4123, 1);
      if (found) matches = areas(found).map(rangeBounds);
    } catch { /* Some WPS versions throw when no cells match. Scan the used part as a fallback. */ }
  }
  for (const area of matches) {
    const right = Math.min(area.right, selection.right, used.right);
    const bottom = Math.min(area.bottom, selection.bottom, used.bottom);
    const left = Math.max(area.left, selection.left, used.left);
    const top = Math.max(area.top, selection.top, used.top);
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) yield addressAt(row, column);
    }
  }
}

/** @param {App} app @param {Pick<Storage, 'getItem' | 'setItem'>} storage */
export function freezeSelectedFormulas(app, storage) {
  const target = bindWriteTarget(app);
  target.check();
  const sheet = app.ActiveSheet;
  if (!sheet || typeof app.InputBox !== 'function' || !app.WorksheetFunction?.Round) {
    throw new Error('此版本的 WPS 未提供转换所需的接口。');
  }
  const sourceRange = areas(app.Selection).map(rangeBounds).map(box => box.address).join(',');
  const response = app.InputBox('转换选区内的数值公式。保留几位小数？请输入 0 到 30 的整数。', '公式转数值', 2,
    undefined, undefined, undefined, undefined, 1);
  if (response === false || response == null) return;
  if (response === '') throw new Error('请输入 0 到 30 的整数。');
  const digits = Number(response);
  if (!Number.isInteger(digits) || digits < 0 || digits > 30) throw new Error('请输入 0 到 30 的整数。');
  target.check();
  const selected = areas(app.Selection).map(range => ({ range, bounds: rangeBounds(range) }));
  if (selected.map(({ bounds }) => bounds.address).join(',') !== sourceRange) throw new Error('选区已改变，请重新操作。');
  if (!sheet.UsedRange) return;
  const used = rangeBounds(sheet.UsedRange);
  /** @type {Change[]} */
  const changes = [];
  const seen = new Set();
  for (const { range, bounds } of selected) {
    for (const address of candidateAddresses(range, bounds, used)) {
      if (seen.has(address)) continue;
      seen.add(address);
      const candidate = sheet.Range(address);
      if (candidate.HasFormula === false || candidate.HasFormula === 0 || candidate.MergeCells || candidate.HasArray
        || candidate.HasSpill || candidate.ListObject || candidate.NumberFormat === '@') continue;
      const before = readCell(candidate);
      if (!before.formula || before.calculationError || typeof before.value !== 'number') continue;
      const value = app.WorksheetFunction.Round(before.value, digits);
      if (!Number.isFinite(value)) throw new Error(`${address} 的舍入结果无效。`);
      changes.push({ address, before, after: { kind: 'number', value } });
    }
  }
  if (!changes.length) return [];

  const now = Date.now();
  const plan = /** @type {FormulaPlan} */ ({
    id: `formula-${now}-${Math.random().toString(36).slice(2)}`, time: new Date(now).toISOString(),
    action: 'freeze-formulas', workbook: target.workbook, worksheet: target.worksheet,
    source: 'manual-toolbox', sourceRange, skipped: seen.size - changes.length, changes,
  });
  return commit(target, plan, createJournal(storage).append, now, true);
}

/** @param {App} app @param {(record: FormulaRecord) => void} append */
export function createFormulaTools(app, append, clock = Date.now) {
  /** @type {{plan: FormulaPlan, target: BoundTarget} | null} */
  let pending = null;
  let sequence = 0;

  return {
    /** @param {string} operation @param {string} output */
    preview(operation, output) {
      pending = null;
      const selection = selectedArea(app);
      if (selection.size > settings.maxSelectionCells) throw new Error(`请选择不超过 ${settings.maxSelectionCells} 格的区域。`);
      const target = bindWriteTarget(app);
      /** @type {Change[]} */
      const changes = [];
      let skipped = 0;
      if (operation === 'freeze') {
        for (let row = selection.top; row <= selection.bottom; row++) {
          for (let col = selection.left; col <= selection.right; col++) {
            const address = addressAt(row, col);
            const cell = target.cell(address);
            const before = readCell(cell);
            if (before.formula === null || typeof before.value !== 'number' || before.calculationError
              || cell.NumberFormat === '@' || !safeScalar(before.formula)) { skipped++; continue; }
            changes.push({ address, before, after: { kind: 'number', value: before.value } });
          }
        }
        if (!changes.length) throw new Error('选区没有可转换的数值公式。本版本支持普通算术及内置统计公式。');
      } else {
        if (!functions.has(operation)) throw new Error('选择的函数不在允许范围。');
        const address = parseCell(output.trim() || addressAt(selection.bottom + 1, selection.left));
        if (address.row >= selection.top && address.row <= selection.bottom && address.column >= selection.left && address.column <= selection.right) {
          throw new Error('输出位置位于源选区内，可能产生循环引用。');
        }
        const cell = target.cell(address.address);
        if (cell.NumberFormat === '@') throw new Error(`${address.address} 为文本格式，请指定普通空白单元格。`);
        const before = readCell(cell);
        if (before.formula !== null || (before.value !== null && before.value !== '')) throw new Error(`${address.address} 已有内容，请指定空白目标。`);
        changes.push({ address: address.address, before, after: { kind: 'formula', value: `=${operation}(${selection.address})` } });
      }
      const now = clock();
      /** @type {FormulaPlan} */
      const plan = { id: `formula-${now}-${++sequence}-${Math.random().toString(36).slice(2)}`,
        time: new Date(now).toISOString(), action: operation === 'freeze' ? 'freeze-formulas' : 'insert-formula',
        workbook: target.workbook, worksheet: target.worksheet, source: 'manual-toolbox', sourceRange: selection.address, skipped, changes };
      pending = { plan, target };
      return /** @type {FormulaPlan} */ (JSON.parse(JSON.stringify(plan)));
    },
    cancel() { pending = null; },
    /** @param {string | null} id @param {boolean} confirmed */
    execute(id, confirmed) {
      const current = pending;
      pending = null;
      if (!current || confirmed !== true || current.plan.id !== id) throw new Error('请预览并确认当前操作。');
      const now = clock();
      const age = now - Date.parse(current.plan.time);
      if (age < 0 || age > settings.confirmationLifetimeMs) throw new Error('预览已失效，请重新预览。');
      if (selectedArea(app).address !== current.plan.sourceRange) throw new Error('源选区已变化，请重新预览。');
      return commit(current.target, current.plan, append, now);
    },
  };
}
