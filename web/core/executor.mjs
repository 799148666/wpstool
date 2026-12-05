import { settings } from './config.mjs';

/** @typedef {import('../../types/contracts').CellSnapshot} CellSnapshot */
/** @typedef {import('../../types/contracts').JournalRecord} JournalRecord */
/** @typedef {import('../../types/contracts').TestWritePlan} TestWritePlan */
/** @typedef {import('../../types/contracts').TestWorkbookSession} TestWorkbookSession */

/** @param {unknown} value */
const empty = value => value === undefined || value === null || value === '';

/** @param {CellSnapshot} snapshot */
export const isBlank = snapshot => empty(snapshot.value) && empty(snapshot.formula);

/** @param {unknown} error */
export const errorMessage = error => error instanceof Error ? error.message : String(error);

/**
 * Internal executor for the fixed compatibility command. Callers consume an approval first.
 * @param {TestWorkbookSession} session
 * @param {TestWritePlan} plan
 * @param {(record: JournalRecord) => void} append
 * @returns {JournalRecord}
 */
export function executeTestWrite(session, plan, append) {
  const target = session.target();
  if (plan.action !== 'write-test-cell' || plan.source !== 'manual-toolbox' || plan.range !== settings.testCell
      || plan.after !== settings.testValue || plan.before !== null
      || plan.workbook !== target.workbook || plan.worksheet !== target.worksheet || plan.range !== target.range) {
    throw new Error('此操作不在允许的目标和动作范围内。');
  }

  const cell = session.cell();
  if (!isBlank(cell.snapshot())) throw new Error('预览后 A1 已发生变化，拒绝写入。');
  const base = { ...plan, confirmedAt: new Date().toISOString() };
  append({ ...base, result: 'prepared' });

  try {
    // Recheck the blank snapshot and workbook after journal persistence.
    if (!isBlank(cell.snapshot())) throw new Error('写入准备期间 A1 已发生变化。');
  } catch (cause) {
    // No write was attempted; do not clear somebody else's changes.
    append({ ...base, result: 'aborted', error: errorMessage(cause) });
    throw cause;
  }

  try {
    cell.write(plan.after);
    const actual = cell.snapshot().value;
    if (actual !== plan.after) throw new Error('写入后读回结果不一致。');
    /** @type {JournalRecord} */
    const record = { ...base, result: 'verified', actual };
    append(record);
    return record;
  } catch (cause) {
    const error = errorMessage(cause);
    /** @type {JournalRecord} */
    let record;
    try {
      const current = cell.snapshot();
      if (!isBlank(current)) {
        if (current.value !== plan.after || (!empty(current.formula) && current.formula !== plan.after)) {
          throw new Error('A1 当前内容与本次写入不匹配，请人工核对。');
        }
        cell.clear();
        if (!isBlank(cell.snapshot())) throw new Error('恢复空白后读回不一致。');
      }
      record = { ...base, result: 'rolled-back', error };
    } catch (recoveryCause) {
      record = { ...base, result: 'recovery-failed', error, recoveryError: errorMessage(recoveryCause) };
    }
    try {
      append(record);
    } catch (journalCause) {
      throw new Error(`${error}；恢复状态：${record.result}；无法记录最终状态：${errorMessage(journalCause)}`);
    }
    throw new Error(`${error}；恢复状态：${record.result}${record.recoveryError ? `（${record.recoveryError}）` : ''}`);
  }
}
