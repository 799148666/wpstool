import { addressAt, parseArea } from './addresses.mjs';

/** @typedef {import('../../types/sheet').App} App */
/** @typedef {import('../../types/sheet').Workbook} Workbook */
/** @typedef {import('../../types/sheet').Sheet} Sheet */
/** @typedef {import('../../types/sheet').Range} Range */

/**
 * 绑定当前活动工作簿和工作表的只读+受限写入会话。AI 安全执行器只能通过这个
 * 会话访问 WPS；它只暴露目标明确的读写原语，不暴露任意脚本或整表句柄。
 * @param {App} app
 */
export function createAiWriteSession(app) {
  const appBook = app.ActiveWorkbook;
  const appSheet = app.ActiveSheet;
  if (!appBook || !appBook.Name || typeof appBook.FullName !== 'string' || !appBook.FullName) throw new Error('请先打开普通工作簿。');
  if (!appSheet || !appSheet.Name || typeof appSheet.Range !== 'function') throw new Error('请先打开普通工作表。');
  const book = /** @type {Workbook} */ (appBook);
  const sheet = /** @type {Sheet} */ (appSheet);
  const workbook = book.Name;
  const fullName = book.FullName;
  const worksheet = sheet.Name;
  const codeName = sheet.CodeName;

  /** @returns {Workbook} */
  function requireBook() {
    const current = app.ActiveWorkbook;
    if (!current || current.Name !== workbook || current.FullName !== fullName) {
      throw new Error('工作簿已切换、关闭或重命名，请重新预览。');
    }
    if (![false, 0].includes(/** @type {boolean | number} */ (current.ReadOnly))) {
      throw new Error('只读工作簿不可写入。');
    }
    return current;
  }

  function check() {
    requireBook();
    const active = app.ActiveSheet;
    if (!active || active.Name !== worksheet || active.CodeName !== codeName) {
      throw new Error('工作表已切换，请重新预览。');
    }
    if (![false, 0].includes(/** @type {boolean | number} */ (active.ProtectContents))) {
      throw new Error('当前工作表受保护，不可写入。');
    }
  }

  /** @param {string} address */
  function range(address) {
    check();
    const canonical = parseArea(address).address;
    const cell = sheet.Range(canonical);
    if (!cell) throw new Error('WPS 未返回目标区域。');
    return cell;
  }

  /** @param {string} name */
  function sheetExists(name) {
    const sheets = /** @type {{Item?: (name: string) => unknown}} */ (/** @type {unknown} */ (book.Sheets));
    if (!sheets || typeof sheets.Item !== 'function') return false;
    try {
      const found = sheets.Item(name);
      return Boolean(found && (/** @type {{Name?: unknown}} */ (found).Name === name));
    } catch {
      return false;
    }
  }

  return {
    workbook,
    worksheet,
    check,
    /** @param {string} address */
    range(address) { return range(address); },
    /** @param {string} address 读取活动工作表矩形区域的数值（逐格读取）。 */
    readValues(address) {
      check();
      const box = parseArea(address);
      /** @type {unknown[][]} */
      const rows = [];
      for (let r = box.top; r <= box.bottom; r++) {
        const row = [];
        for (let c = box.left; c <= box.right; c++) row.push(sheet.Range(addressAt(r, c)).Value2);
        rows.push(row);
      }
      return rows;
    },
    /** @param {string} [name] 新建工作表；如给出名称且已存在则拒绝。 */
    addSheet(name) {
      check();
      if (name && sheetExists(name)) throw new Error(`工作表「${name}」已存在，请换一个名称。`);
      const sheets = book.Sheets;
      const created = sheets.Add();
      if (!created?.Name) throw new Error('WPS 未返回新建工作表。');
      if (name) {
        created.Name = name;
        if (created.Name !== name) throw new Error('新建工作表命名失败。');
      }
      return created;
    },
    /** @param {Sheet} target 删除由本会话新建的工作表（用于失败恢复）。 */
    deleteSheet(target) {
      check();
      if (typeof target?.Delete !== 'function') throw new Error('WPS 不支持删除工作表。');
      target.Delete();
    },
  };
}
