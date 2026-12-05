import { settings } from './config.mjs';

/** @typedef {import('../../types/contracts').Journal} Journal */
/** @typedef {import('../../types/contracts').JournalEntry} JournalEntry */
/** @typedef {import('../../types/contracts').JournalRecord} JournalRecord */

/** @param {Pick<Storage, 'getItem' | 'setItem'>} storage @returns {Journal} */
export function createJournal(storage) {
  /** @returns {JournalEntry[]} */
  function list() {
    const data = storage.getItem(settings.journalKey);
    if (data === null) return [];
    /** @type {unknown} */
    const entries = JSON.parse(data);
    if (!Array.isArray(entries) || entries.some(entry => !entry || typeof entry !== 'object' || typeof entry.id !== 'string'
      || !['prepared', 'verified', 'aborted', 'rolled-back', 'recovery-failed'].includes(entry.result))) {
      throw new Error('本地操作日志格式异常。请先备份日志，再恢复测试写入。');
    }
    return entries;
  }

  return {
    list,
    /** @param {JournalRecord | import('../../types/sheet').FormulaRecord} record */
    append(record) {
      const entries = list();
      entries.push({ ...record });
      storage.setItem(settings.journalKey, JSON.stringify(entries));
    },
    unresolved() {
      const latest = new Map(list().map(entry => [entry.id, entry]));
      return [...latest.values()].filter(entry => entry.result === 'prepared' || entry.result === 'recovery-failed');
    },
  };
}
