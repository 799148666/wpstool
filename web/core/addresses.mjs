const MAX_ROW = 1048576;
const MAX_COLUMN = 16384;

/** @param {string} raw */
export function parseCell(raw) {
  const match = /^\$?([A-Z]{1,3})\$?([1-9][0-9]{0,6})$/i.exec(raw.trim());
  if (!match) throw new Error('请输入当前工作表上的 A1 地址。');
  const letters = match[1].toUpperCase();
  const column = [...letters].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0);
  const row = Number(match[2]);
  if (row > MAX_ROW || column > MAX_COLUMN) throw new Error('地址超出工作表范围。');
  return { row, column, address: letters + row };
}

/** @param {number} row @param {number} column */
export function addressAt(row, column) {
  if (row < 1 || row > MAX_ROW || column < 1 || column > MAX_COLUMN) throw new Error('地址超出工作表范围，请指定输出位置。');
  let letters = '';
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + (n - 1) % 26) + letters;
  return letters + row;
}

/** @param {string} raw */
export function parseArea(raw) {
  const parts = raw.split(':');
  if (parts.length > 2) throw new Error('仅支持同一工作表上的连续矩形区域。');
  const a = parseCell(parts[0]);
  const b = parts.length === 2 ? parseCell(parts[1]) : a;
  const top = Math.min(a.row, b.row), bottom = Math.max(a.row, b.row);
  const left = Math.min(a.column, b.column), right = Math.max(a.column, b.column);
  const start = addressAt(top, left), end = addressAt(bottom, right);
  return { top, bottom, left, right, address: start === end ? start : `${start}:${end}`, size: (bottom - top + 1) * (right - left + 1) };
}
