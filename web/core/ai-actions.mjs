import { parseArea } from './addresses.mjs';
import { settings } from './config.mjs';

/**
 * AI 结构化操作的权限分级与白名单校验。模型返回的自然语言或 JSON 都只是数据；
 * 只有通过本模块校验的操作才能进入"待确认计划"，且永远不会被自动执行。
 */

export const LEVELS = Object.freeze({ L1: 'L1', L2: 'L2', L3: 'L3' });

/** 当前版本允许的 L2（受控写入）动作。 */
export const L2_ACTIONS = new Set(['highlight_cells', 'create_summary']);

/** 已识别但当前版本默认禁用的 L3（高风险）动作。 */
export const L3_ACTIONS = new Set([
  'delete_rows', 'delete_columns', 'overwrite_cells', 'set_formula',
  'sort_range', 'save_workbook', 'close_workbook',
]);

/** 标记颜色白名单（名称 → Excel BGR 颜色值）。 */
export const COLORS = Object.freeze({
  yellow: 65535,
  red: 255,
  orange: 42495,
  green: 65280,
  blue: 16711680,
});

const INVALID_SHEET_CHARS = /[\[\]:*?/\\]/;

/** @param {string} action */
export function permissionLevelFor(action) {
  if (L2_ACTIONS.has(action)) return LEVELS.L2;
  if (L3_ACTIONS.has(action)) return LEVELS.L3;
  return null;
}

/** @param {unknown} value @param {string} name @param {number} max */
function requireString(value, name, max) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`操作缺少有效的${name}。`);
  const text = value.trim();
  if (text.length > max) throw new Error(`${name}超出长度限制。`);
  return text;
}

/** @param {unknown} value */
function requireSheetName(value) {
  const name = requireString(value, '工作表名称', 31);
  if (INVALID_SHEET_CHARS.test(name)) throw new Error(`工作表名称「${name}」包含非法字符。`);
  return name;
}

/** @param {Record<string, unknown>} raw */
function validateHighlight(raw) {
  const sheet = requireString(raw.sheet, '工作表', 31);
  const range = parseArea(requireString(raw.range, '区域', 30));
  if (range.size > settings.maxSelectionCells) throw new Error(`标记区域超过 ${settings.maxSelectionCells} 格，已拒绝。`);
  const color = raw.color;
  if (typeof color !== 'string' || !Object.prototype.hasOwnProperty.call(COLORS, color)) {
    throw new Error(`标记颜色「${String(color)}」不在允许范围内。`);
  }
  const reason = requireString(raw.reason, '原因', 200);
  return Object.freeze({
    action: /** @type {const} */ ('highlight_cells'),
    sheet,
    range: range.address,
    color: /** @type {import('../../types/ai-actions').HighlightColor} */ (color),
    reason,
  });
}

/** @param {Record<string, unknown>} raw */
function validateSummary(raw) {
  const sheet = requireString(raw.sheet, '工作表', 31);
  const range = parseArea(requireString(raw.range, '区域', 30));
  if (range.size > settings.maxSelectionCells) throw new Error(`汇总区域超过 ${settings.maxSelectionCells} 格，已拒绝。`);
  const targetSheet = raw.targetSheet === undefined || raw.targetSheet === '' ? undefined : requireSheetName(raw.targetSheet);
  return Object.freeze({ action: /** @type {const} */ ('create_summary'), sheet, range: range.address, ...(targetSheet ? { targetSheet } : {}) });
}

/**
 * 校验单个操作。返回规范化后的冻结对象，任何不通过项都直接抛错拒绝。
 * @param {unknown} op
 * @returns {import('../../types/ai-actions').AiOperation}
 */
export function validateOperation(op) {
  if (!op || typeof op !== 'object' || Array.isArray(op)) throw new Error('操作项格式不受支持。');
  const raw = /** @type {Record<string, unknown>} */ (op);
  const action = raw.action;
  const level = typeof action === 'string' ? permissionLevelFor(action) : null;
  if (level === null) throw new Error(`操作「${String(action)}」不在允许列表中，已拒绝。`);
  if (level === LEVELS.L3) throw new Error(`操作「${String(action)}」属于高风险（L3），当前版本已默认禁用。`);
  if (action === 'highlight_cells') return validateHighlight(raw);
  if (action === 'create_summary') return validateSummary(raw);
  throw new Error('不支持的操作。');
}

/**
 * 校验操作数组。空数组表示"无操作"。
 * @param {unknown} ops
 * @returns {readonly import('../../types/ai-actions').AiOperation[]}
 */
export function validateOperations(ops) {
  if (ops === undefined || ops === null) return Object.freeze([]);
  if (!Array.isArray(ops)) throw new Error('操作列表格式不受支持。');
  if (ops.length > 20) throw new Error('单次操作数量过多，已拒绝。');
  return Object.freeze(ops.map(validateOperation));
}
