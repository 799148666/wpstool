import { settings } from './config.mjs';

/** @typedef {{Value2: unknown, Formula: unknown, ClearContents(): void}} WpsCell */
/** @typedef {{Name: string, Range(address: string): WpsCell}} WpsSheet */
/** @typedef {{Name: string, Path: unknown, ActiveSheet?: WpsSheet | null}} WpsBook */
/** @typedef {{ActiveWorkbook?: WpsBook | null, ActiveSheet?: WpsSheet | null, Workbooks: {Add(): WpsBook | null}}} WpsApp */
/** @typedef {import('../../types/contracts').TestTarget} TestTarget */

/** @param {WpsApp} app @returns {import('../../types/contracts').TestWorkbookSession} */
export function createWpsTestSession(app) {
  /** @type {{book: WpsBook, sheet: WpsSheet, target: TestTarget} | null} */
  let owned = null;
  const usedNames = new Set();

  function requireOwned() {
    if (!owned) throw new Error('请先通过本面板新建测试工作簿。');
    const { book, sheet, target } = owned;
    const activeBook = app.ActiveWorkbook;
    if (String(book.Path ?? '') !== '' || book.Name !== target.workbook || sheet.Name !== target.worksheet
      || !activeBook || String(activeBook.Path ?? '') !== '' || activeBook.Name !== target.workbook
      || app.ActiveSheet?.Name !== target.worksheet) {
      throw new Error('测试工作簿已切换、重命名或保存，请重新新建测试工作簿。');
    }
    return owned;
  }

  return {
    create() {
      owned = null;
      const book = app.Workbooks.Add();
      const sheet = book?.ActiveSheet;
      if (!book?.Name || String(book.Path ?? '') !== '' || !sheet?.Name) {
        throw new Error('未获得新建的未保存测试工作簿及工作表，禁止写入。');
      }
      if (usedNames.has(book.Name)) throw new Error('测试名称被重复使用，请重新打开面板后新建。');
      usedNames.add(book.Name);
      const target = Object.freeze({ workbook: book.Name, worksheet: sheet.Name, range: settings.testCell });
      owned = { book, sheet, target };
      return target;
    },
    target() {
      return requireOwned().target;
    },
    cell() {
      const session = requireOwned();
      function range() {
        if (requireOwned() !== session) throw new Error('测试工作簿会话已变更。');
        // Use the original worksheet handle. Never resolve a writable target from a supplied name.
        return session.sheet.Range(settings.testCell);
      }
      return {
        snapshot() {
          const cell = range();
          return { value: cell.Value2, formula: cell.Formula };
        },
        write(value) {
          range().Value2 = value;
        },
        clear() {
          range().ClearContents();
        },
      };
    },
  };
}
