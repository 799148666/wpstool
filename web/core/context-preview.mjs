import { addressAt } from './addresses.mjs';
import { rangeBounds } from './sheet-tools.mjs';

/** @typedef {import('../../types/sheet').App} App */
/** @typedef {import('../../types/sheet').Sheet} Sheet */

const cellsPerPage = 512;
const columnsPerPage = 32;

/** @param {App} app @param {'sheet' | 'workbook' | 'selection'} scope @param {string} [preferredSheet] */
export function contextSource(app, scope, preferredSheet = '') {
  const book = app.ActiveWorkbook;
  const activeSheet = app.ActiveSheet;
  if (!book || !activeSheet) throw new Error('请先打开一个工作簿和工作表。');

  let sheet = activeSheet;
  /** @type {string[]} */
  const sheetNames = [];
  if (scope === 'workbook') {
    const worksheets = book.Worksheets ?? book.Sheets;
    if (!worksheets || typeof worksheets.Item !== 'function') throw new Error('WPS 未提供工作表集合。');
    /** @type {Sheet[]} */
    const candidates = [];
    for (let i = 1; i <= worksheets.Count; i++) {
      const candidate = worksheets.Item(i);
      if (candidate && typeof candidate.Range === 'function') candidates.push(candidate);
    }
    sheetNames.push(...candidates.map(candidate => candidate.Name));
    const chosen = candidates.find(candidate => candidate.Name === (preferredSheet || activeSheet.Name))
      ?? candidates.find(candidate => candidate.Name === activeSheet.Name) ?? candidates[0];
    if (!chosen) throw new Error('当前工作簿没有可读取的工作表。');
    sheet = chosen;
  }

  const range = scope === 'selection' ? app.Selection : sheet.UsedRange;
  if (scope === 'selection' && Number(range?.Areas?.Count) !== 1) throw new Error('请选中一个连续的单元格区域。');
  return { workbook: book.Name, bookPath: book.FullName, sheet, sheetNames, bounds: range ? rangeBounds(range) : null };
}

/** @param {unknown} value */
function cellValue(value) {
  if (value == null) return null;
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : String(value);
}

/** @param {ReturnType<typeof contextSource>} source @param {number} page */
export function readContextPage({ sheet, bounds }, page) {
  if (!bounds) return { page: 1, totalPages: 0, address: '', values: [] };
  const width = bounds.right - bounds.left + 1;
  const height = bounds.bottom - bounds.top + 1;
  const tileWidth = Math.min(width, columnsPerPage);
  const tileHeight = Math.floor(cellsPerPage / tileWidth);
  const horizontalPages = Math.ceil(width / tileWidth);
  const totalPages = Math.ceil(height / tileHeight) * horizontalPages;
  page = Math.min(Math.max(1, page), totalPages);
  const top = bounds.top + Math.floor((page - 1) / horizontalPages) * tileHeight;
  const left = bounds.left + ((page - 1) % horizontalPages) * tileWidth;
  const rows = Math.min(tileHeight, bounds.bottom - top + 1);
  const columns = Math.min(tileWidth, bounds.right - left + 1);
  const start = addressAt(top, left);
  const end = addressAt(top + rows - 1, left + columns - 1);
  const address = start === end ? start : `${start}:${end}`;
  const range = sheet.Range(address);
  const raw = range.Value2;

  if (rows === 1 && columns === 1 && !Array.isArray(raw)) {
    return { page, totalPages, address, values: [[cellValue(raw)]] };
  }
  if (Array.isArray(raw) && raw.length === rows && raw.every(row => Array.isArray(row) && row.length === columns)) {
    return { page, totalPages, address, values: raw.map(row => row.map(cellValue)) };
  }
  const values = Array.from({ length: rows }, (_, row) => Array.from({ length: columns }, (_, col) => {
    const cell = range.Cells?.Item(row + 1, col + 1) ?? sheet.Range(addressAt(top + row, left + col));
    return cellValue(cell.Value2);
  }));
  return { page, totalPages, address, values };
}
