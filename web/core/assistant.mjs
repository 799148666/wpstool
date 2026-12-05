/** @typedef {import('../../types/assistant').AssistantReply} AssistantReply */
/** @typedef {import('../../types/assistant').ChatResult} ChatResult */

/**
 * Provider replies are data. Only the read-only reply format is accepted here;
 * any payload that carries an executable action field is rejected.
 * @param {unknown} payload
 * @returns {AssistantReply}
 */
export function parseReadOnlyReply(payload) {
  if (!payload || typeof payload !== 'object' || Object.keys(payload).length !== 1
      || !Object.prototype.hasOwnProperty.call(payload, 'answer')) {
    throw new Error('助手返回格式不受支持。');
  }
  const { answer } = /** @type {{answer?: unknown}} */ (payload);
  if (typeof answer !== 'string' || !answer.trim() || answer.length > 16_000) {
    throw new Error('助手回答为空或超出长度限制。');
  }
  return Object.freeze({ answer });
}

/**
 * Parses the chat result returned by the local DeepSeek proxy. The only allowed
 * keys are `answer`, `usage` and `model`; anything else (notably `action`,
 * `operations` or similar) is rejected so model text can never become commands.
 * @param {unknown} payload
 * @returns {ChatResult}
 */
export function parseChatResult(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('助手返回格式不受支持。');
  }
  const allowed = new Set(['answer', 'usage', 'model', 'operations']);
  for (const key of Object.keys(payload)) {
    if (!allowed.has(key)) throw new Error('助手返回了未允许的字段。');
  }
  const { answer, usage, model, operations } = /** @type {{answer?: unknown, usage?: unknown, model?: unknown, operations?: unknown}} */ (payload);
  if (typeof answer !== 'string' || !answer.trim() || answer.length > 16_000) {
    throw new Error('助手回答为空或超出长度限制。');
  }
  if (usage !== undefined && (typeof usage !== 'object' || usage === null || Array.isArray(usage))) {
    throw new Error('助手用量信息格式不受支持。');
  }
  if (model !== undefined && (typeof model !== 'string' || !model.trim())) {
    throw new Error('助手模型信息格式不受支持。');
  }
  if (operations !== undefined) {
    if (!Array.isArray(operations) || operations.some(op => !op || typeof op !== 'object' || Array.isArray(op))) {
      throw new Error('助手操作列表格式不受支持。');
    }
  }
  /** @type {{answer: string, usage?: Record<string, number>, model?: string, operations?: readonly unknown[]}} */
  const result = { answer: answer.trim() };
  if (usage) {
    const usageRecord = /** @type {Record<string, unknown>} */ (usage);
    /** @type {Record<string, number>} */
    const tokens = {};
    for (const key of ['promptTokens', 'completionTokens', 'totalTokens']) {
      const value = usageRecord[key];
      if (value !== undefined) {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('助手用量信息格式不受支持。');
        tokens[key] = value;
      }
    }
    if (Object.keys(tokens).length) result.usage = tokens;
  }
  if (model) result.model = model;
  if (operations !== undefined) result.operations = Object.freeze(operations.map(op => Object.freeze({ .../** @type {Record<string, unknown>} */ (op) })));
  return Object.freeze(/** @type {ChatResult} */ (result));
}
