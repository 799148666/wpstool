import { addressAt, parseArea, parseCell } from './addresses.mjs';

/** @typedef {import('../../types/sheet').Range} Range */
/** @typedef {import('../../types/sheet').Sheet} Sheet */
/** @typedef {import('../../types/sheet').App} App */

/** @param {Range} range */
export function rangeAddress(range) {
  const address = typeof range.Address === 'function' ? range.Address() : range.Address;
  if (typeof address !== 'string') throw new Error('WPS 未返回选区地址。');
  return parseArea(address).address;
}

/** @param {Range} range */
export function rangeBounds(range) {
  const { Row: top, Column: left, Rows, Columns } = range;
  return top && left && Rows?.Count && Columns?.Count
    ? parseArea(`${addressAt(top, left)}:${addressAt(top + Rows.Count - 1, left + Columns.Count - 1)}`)
    : parseArea(rangeAddress(range));
}

/** @param {App} app */
export function selectedArea(app) {
  const selection = app.Selection;
  if (!selection?.Areas || Number(selection.Areas.Count) !== 1) throw new Error('请选择一个连续矩形区域。');
  return parseArea(rangeAddress(selection));
}

/** @param {App} app */
function active(app) {
  const book = app.ActiveWorkbook;
  const sheet = app.ActiveSheet;
  if (!book?.Name || !sheet?.Name || typeof sheet.Range !== 'function') throw new Error('请先打开普通工作表。');
  return { book, sheet };
}

/** @param {App} app */
export function bindWriteTarget(app) {
  const original = active(app);
  const workbook = original.book.Name;
  const fullName = original.book.FullName;
  const worksheet = original.sheet.Name;
  const codeName = original.sheet.CodeName;
  if (typeof fullName !== 'string' || !fullName) throw new Error('WPS 未提供工作簿身份，无法安全写入。');

  function check() {
    const { book, sheet } = active(app);
    if (book.Name !== workbook || book.FullName !== fullName || sheet.Name !== worksheet || sheet.CodeName !== codeName
      || original.book.FullName !== fullName || original.sheet.Name !== worksheet || original.sheet.CodeName !== codeName) {
      throw new Error('工作簿或工作表已切换、关闭或重命名，请重新操作。');
    }
    if (![false, 0].includes(/** @type {boolean | number} */ (book.ReadOnly))
      || ![false, 0].includes(/** @type {boolean | number} */ (sheet.ProtectContents))) {
      throw new Error('只读、受保护或无法确认权限的工作表不可写入。');
    }
  }

  return {
    workbook, worksheet, check,
    /** @param {string} address */
    cell(address) {
      check();
      const canonical = parseCell(address).address;
      const cell = original.sheet.Range(canonical);
      if (!cell || rangeAddress(cell) !== canonical || cell.MergeCells || cell.HasArray || cell.ListObject) {
        throw new Error(`${canonical} 属于合并区域、数组公式或结构化表格，无法安全写入。`);
      }
      return cell;
    },
  };
}

/** @param {Range} cell */
export function readCell(cell) {
  const value = cell.Value2 ?? null;
  if (Array.isArray(value) || (value !== null && !['string', 'number', 'boolean'].includes(typeof value))) {
    throw new Error('WPS 返回了此工具不支持的单元格值。');
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('单元格包含非有限数值。');
  const rawFormula = cell.Formula;
  const formula = cell.HasFormula === false || cell.HasFormula === 0 ? null
    : typeof rawFormula === 'string' && rawFormula.startsWith('=') ? rawFormula : null;
  if ((cell.HasFormula === true || cell.HasFormula === -1) && formula === null) throw new Error('WPS 未返回可验证的公式。');
  const text = formula ? cell.Text : undefined;
  const calculationError = typeof text === 'string' && /^#(?:DIV\/0!|N\/A|VALUE!|REF!|NAME\?|NUM!|NULL!|SPILL!|CALC!|CIRC!|GETTING_DATA|BLOCKED!|CONNECT!|FIELD!|UNKNOWN!)(?:$|\s)/i.test(text.trim()) ? text.trim() : undefined;
  return { value: /** @type {string | number | boolean | null} */ (value), formula, ...(calculationError ? { calculationError } : {}) };
}

/** @param {App} app @param {'address' | 'first' | 'last-row' | 'last-cell'} kind @param {string} [input] */
export function navigate(app, kind, input = '') {
  const { sheet } = active(app);
  const address = kind === 'address' ? parseArea(input).address : findData(sheet, kind);
  app.Goto(sheet.Range(address), true);
  const actual = selectedArea(app).address;
  if (actual !== address) throw new Error(`WPS 当前选区为 ${actual}，与请求的 ${address} 不一致。`);
  return actual;
}

// ET constants used by Range.Find: xlFormulas, xlPart, xlByRows, xlNext, xlPrevious.
const find = Object.freeze({ formulas: -4123, part: 2, byRows: 1, next: 1, previous: 2 });

/** @param {Sheet} sheet @param {'first' | 'last-row' | 'last-cell'} kind */
function findData(sheet, kind) {
  const used = sheet.UsedRange;
  if (!used) throw new Error('WPS 未返回已用区域。');
  const bounds = parseArea(rangeAddress(used));
  const search = (/** @type {Range} */ range, /** @type {string} */ after, /** @type {number} */ direction) =>
    range.Find('*', sheet.Range(after), find.formulas, find.part, find.byRows, direction, false, false, false);
  const first = addressAt(bounds.top, bounds.left), last = addressAt(bounds.bottom, bounds.right);
  const located = kind === 'first' ? search(used, last, find.next) : search(used, first, find.previous);
  if (!located) throw new Error('当前工作表没有可定位的数据或公式。');
  let address = parseCell(rangeAddress(located));
  if (kind === 'last-row') {
    const from = addressAt(address.row, bounds.left), to = addressAt(address.row, bounds.right);
    const leftmost = search(sheet.Range(`${from}:${to}`), to, find.next);
    if (!leftmost) throw new Error('无法定位最后一行中的数据。');
    address = parseCell(rangeAddress(leftmost));
  }
  return address.address;
}
