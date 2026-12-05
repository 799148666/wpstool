import { settings } from './config.mjs';

/** @typedef {import('../../types/contracts').TestWritePlan} TestWritePlan */
/** @typedef {import('../../types/contracts').TestTarget} TestTarget */

/** A single-use approval gate scoped to one task pane. */
export function createApprovalGate(clock = Date.now) {
  /** @type {TestWritePlan | null} */
  let pending = null;
  let sequence = 0;

  return {
    /** @param {TestTarget} target */
    issue(target) {
      const now = clock();
      pending = Object.freeze({
        ...target,
        id: `${now}-${++sequence}-${Math.random().toString(36).slice(2)}`,
        time: new Date(now).toISOString(),
        action: 'write-test-cell',
        before: null,
        after: settings.testValue,
        source: 'manual-toolbox',
      });
      return pending;
    },
    cancel() {
      pending = null;
    },
    /** @param {string | null} id @param {boolean} confirmed */
    consume(id, confirmed) {
      const plan = pending;
      pending = null;
      if (confirmed !== true || !plan || plan.id !== id) throw new Error('缺少有效的一次性确认。');
      const age = clock() - Date.parse(plan.time);
      if (age < 0 || age > settings.confirmationLifetimeMs) throw new Error('预览已过期，请重新预览。');
      return plan;
    },
  };
}
