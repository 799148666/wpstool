import { COLORS, validateOperations } from './ai-actions.mjs';
import { addressAt, parseArea } from './addresses.mjs';
import { settings } from './config.mjs';
import { errorMessage } from './executor.mjs';

/** @typedef {import('../../types/ai-actions').AiOperation} AiOperation */
/** @typedef {import('../../types/ai-actions').HighlightCellsOp} HighlightCellsOp */
/** @typedef {import('../../types/ai-actions').CreateSummaryOp} CreateSummaryOp */
/** @typedef {import('../../types/ai-actions').AiOperationRecord} AiOperationRecord */
/** @typedef {import('../../types/ai-actions').AiOperationPlan} AiOperationPlan */
/** @typedef {import('../../types/sheet').Sheet} Sheet */
/** @typedef {ReturnType<typeof import('./ai-session.mjs').createAiWriteSession>} AiWriteSession */

/** @typedef {{kind: 'highlight', cells: Array<{address: string, color: number | null}>}} HighlightSnap */
/** @typedef {{kind: 'summary'}} SummarySnap */
/** @typedef {HighlightSnap | SummarySnap} OpSnapshot */
/** @typedef {{kind: 'highlight', color: import('../../types/ai-actions').HighlightColor, cells: number}} HighlightResult */
/** @typedef {{kind: 'summary', sheet: Sheet, name: string, stats: {count: number, sum: number, average: number, min: number, max: number}}} SummaryResult */
/** @typedef {HighlightResult | SummaryResult} OpResult */

/** @param {AiOperation} op */
function describe(op) {
  return op.action === 'highlight_cells'
    ? `${op.sheet}!${op.range} 标记为${op.color}`
    : `${op.sheet}!${op.range} 生成汇总表`;
}

/** @param {AiWriteSession} session @param {AiOperation} op */
function verifyTarget(session, op) {
  if (op.sheet !== session.worksheet) {
    throw new Error(`工作表「${op.sheet}」不在授权范围内（当前为 ${session.worksheet}）。`);
  }
  session.check();
  session.range(op.range);
}

/** @param {AiWriteSession} session @param {HighlightCellsOp} op @returns {HighlightSnap} */
function snapshotHighlight(session, op) {
  const box = parseArea(op.range);
  /** @type {Array<{address: string, color: number | null}>} */
  const cells = [];
  for (let r = box.top; r <= box.bottom; r++) {
    for (let c = box.left; c <= box.right; c++) {
      const address = addressAt(r, c);
      const range = session.range(address);
      cells.push({ address, color: range.Interior ? range.Interior.Color : null });
    }
  }
  return { kind: 'highlight', cells };
}

/** @param {AiWriteSession} session @param {HighlightCellsOp} op @returns {HighlightResult} */
function applyHighlight(session, op) {
  const box = parseArea(op.range);
  const expected = COLORS[op.color];
  let count = 0;
  for (let r = box.top; r <= box.bottom; r++) {
    for (let c = box.left; c <= box.right; c++) {
      const address = addressAt(r, c);
      const range = session.range(address);
      if (!range.Interior) throw new Error(`${address} 不支持单元格填充色。`);
      range.Interior.Color = expected;
      if (range.Interior.Color !== expected) throw new Error(`${address} 写入后读回不一致。`);
      count++;
    }
  }
  return { kind: 'highlight', color: op.color, cells: count };
}

/** @param {unknown[][]} values */
function summarizeValues(values) {
  /** @type {number[]} */
  const numbers = [];
  for (const row of values) {
    for (const value of row) {
      if (typeof value === 'number' && Number.isFinite(value)) numbers.push(value);
    }
  }
  if (!numbers.length) throw new Error('源区域没有可汇总的数值。');
  const sum = numbers.reduce((a, b) => a + b, 0);
  return { count: numbers.length, sum, average: sum / numbers.length, min: Math.min(...numbers), max: Math.max(...numbers) };
}

/** @param {Sheet} created @param {{count: number, sum: number, average: number, min: number, max: number}} stats */
function writeSummarySheet(created, stats) {
  /** @type {Array<[string, string | number]>} */
  const rows = [
    ['指标', '数值'], ['计数', stats.count], ['求和', stats.sum],
    ['平均值', stats.average], ['最大值', stats.max], ['最小值', stats.min],
  ];
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < 2; j++) {
      created.Range(addressAt(i + 1, j + 1)).Value2 = rows[i][j];
    }
  }
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < 2; j++) {
      const actual = created.Range(addressAt(i + 1, j + 1)).Value2;
      if (actual !== rows[i][j]) throw new Error('汇总表写入后读回不一致。');
    }
  }
}

/**
 * @param {AiWriteSession} session @param {AiOperation} op @param {OpSnapshot} snap @param {OpResult | null} result
 */
function recover(session, op, snap, result) {
  if (op.action === 'highlight_cells') {
    const highlightSnap = /** @type {HighlightSnap} */ (snap);
    const errors = [];
    for (const { address, color } of highlightSnap.cells) {
      try {
        const range = session.range(address);
        if (range.Interior) range.Interior.Color = color;
      } catch (cause) {
        errors.push(`${address}：${errorMessage(cause)}`);
      }
    }
    if (errors.length) throw new Error(errors.join('；'));
    return;
  }
  const summaryResult = /** @type {SummaryResult | null} */ (result);
  if (!summaryResult) return; // 新建工作表尚未创建，无需恢复。
  if (summaryResult.sheet.Name !== summaryResult.name) throw new Error('新建工作表已被改名，需人工核对。');
  session.deleteSheet(summaryResult.sheet);
}

/**
 * AI 安全执行器：接收已校验的操作计划，确认后按快照→写入→读回→失败恢复的流程执行，
 * 并把每一步记入本地日志。写入只通过受限会话完成，模型文本永远不能直接驱动执行。
 * @param {AiWriteSession} session
 * @param {(record: AiOperationRecord) => void} append
 * @param {() => number} [clock]
 */
export function createAiExecutor(session, append, clock = Date.now) {
  let sequence = 0;
  /** @type {{plan: AiOperationPlan} | null} */
  let pending = null;

  return {
    /** @param {unknown} operations */
    preview(operations) {
      pending = null;
      const ops = validateOperations(operations);
      if (!ops.length) throw new Error('没有可执行的操作。');
      ops.forEach(op => verifyTarget(session, op));
      const now = clock();
      /** @type {AiOperationPlan} */
      const plan = {
        id: `ai-${now}-${++sequence}-${Math.random().toString(36).slice(2)}`,
        time: new Date(now).toISOString(),
        source: 'assistant',
        workbook: session.workbook,
        worksheet: session.worksheet,
        operations: ops,
      };
      pending = { plan };
      return plan;
    },
    cancel() { pending = null; },
    /** @param {string | null} id @param {boolean} confirmed */
    execute(id, confirmed) {
      const current = pending;
      pending = null;
      if (!current || confirmed !== true || current.plan.id !== id) throw new Error('请预览并确认当前 AI 操作。');
      const now = clock();
      const age = now - Date.parse(current.plan.time);
      if (age < 0 || age > settings.confirmationLifetimeMs) throw new Error('操作计划已过期，请重新生成。');
      return commit(session, current.plan, append, now);
    },
  };
}

/**
 * @param {AiWriteSession} session
 * @param {AiOperationPlan} plan
 * @param {(record: AiOperationRecord) => void} append
 * @param {number} now
 */
function commit(session, plan, append, now) {
  const base = { ...plan, confirmedAt: new Date(now).toISOString() };
  session.check();
  plan.operations.forEach(op => verifyTarget(session, op));
  /** @type {Array<{op: AiOperation, snap: OpSnapshot, result: OpResult | null}>} */
  const attempted = [];
  append({ ...base, result: 'prepared' });

  try {
    for (const op of plan.operations) {
      session.check();
      verifyTarget(session, op);
      if (op.action === 'highlight_cells') {
        const snap = snapshotHighlight(session, op);
        attempted.push({ op, snap, result: null });
        attempted[attempted.length - 1].result = applyHighlight(session, op);
      } else {
        const stats = summarizeValues(session.readValues(op.range));
        const created = session.addSheet(op.targetSheet);
        attempted.push({ op, snap: { kind: 'summary' }, result: { kind: 'summary', sheet: created, name: created.Name, stats } });
        writeSummarySheet(created, stats);
      }
    }
    const actual = attempted.map(({ op, result }) => ({
      op: describe(op),
      result: /** @type {OpResult} */ (result).kind === 'highlight'
        ? { color: /** @type {HighlightResult} */ (result).color, cells: /** @type {HighlightResult} */ (result).cells }
        : { sheet: /** @type {SummaryResult} */ (result).name, stats: /** @type {SummaryResult} */ (result).stats },
    }));
    append({ ...base, result: 'verified', actual });
    return actual;
  } catch (cause) {
    const error = errorMessage(cause);
    const recoveryErrors = [];
    for (const item of attempted.reverse()) {
      try { recover(session, item.op, item.snap, item.result); }
      catch (restoreCause) { recoveryErrors.push(`${describe(item.op)}：${errorMessage(restoreCause)}`); }
    }
    const result = recoveryErrors.length ? 'recovery-failed' : attempted.length ? 'rolled-back' : 'aborted';
    try { append({ ...base, result, error, recoveryErrors }); }
    catch (journalCause) { throw new Error(`${error}；状态 ${result}；无法保存最终日志：${errorMessage(journalCause)}`); }
    const description = { 'recovery-failed': '部分改动需人工核对', 'rolled-back': '已恢复本次改动', aborted: '未执行任何写入' };
    throw new Error(`${error}；${description[result]}${recoveryErrors.length ? `：${recoveryErrors.join('、')}` : '。'}`);
  }
}
