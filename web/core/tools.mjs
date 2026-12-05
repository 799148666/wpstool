import { createApprovalGate } from './permissions.mjs';
import { executeTestWrite, isBlank } from './executor.mjs';

/**
 * Composition root for the current manual tool. Later tools get their own commands.
 * @param {import('../../types/contracts').TestWorkbookSession} session
 * @param {(record: import('../../types/contracts').JournalRecord) => void} append
 * @param {() => number} [clock]
 */
export function createTestTool(session, append, clock) {
  const approval = createApprovalGate(clock);
  return {
    create() {
      approval.cancel();
      return session.create();
    },
    getPreview() {
      approval.cancel();
      const target = session.target();
      if (!isBlank(session.cell().snapshot())) throw new Error('A1 已有内容或公式，拒绝覆盖。');
      return approval.issue(target);
    },
    cancel: approval.cancel,
    /** @param {string | null} id @param {boolean} confirmed */
    execute(id, confirmed) {
      return executeTestWrite(session, approval.consume(id, confirmed), append);
    },
  };
}
