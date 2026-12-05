/**
 * Redaction for cell values before they are handed to the AI provider.
 * Only string values that match common sensitive patterns are masked; numbers
 * and booleans are preserved because they are needed for numeric analysis.
 * Numeric storage of identifiers (for example an ID card kept as a number) is
 * a known limitation and is documented in the stage-four report.
 */

const idCard15 = /^\d{15}$/;
const idCard18 = /^\d{17}[\dXx]$/;
const phone = /^1[3-9]\d{9}$/;
const bankCard = /^\d{13,19}$/;
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** @param {string} text @param {number} keepHead @param {number} keepTail */
function mask(text, keepHead, keepTail) {
  if (text.length <= keepHead + keepTail) return '*'.repeat(text.length);
  return text.slice(0, keepHead) + '*'.repeat(text.length - keepHead - keepTail) + text.slice(-keepTail);
}

/** @param {string} raw */
export function redactText(raw) {
  const value = String(raw);
  const compact = value.replace(/[\s-]/g, '');
  if (idCard18.test(compact) || idCard15.test(compact)) return mask(compact, 4, 4);
  if (phone.test(compact)) return mask(compact, 3, 4);
  if (bankCard.test(compact)) return mask(compact, 4, 4);
  const trimmed = value.trim();
  if (email.test(trimmed)) {
    const at = trimmed.lastIndexOf('@');
    const local = trimmed.slice(0, at);
    const domain = trimmed.slice(at + 1);
    const head = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
    return `${head}***@${domain}`;
  }
  return value;
}

/** @param {unknown} value @returns {string | number | boolean | null} */
export function redactValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return redactText(value);
  return redactText(String(value));
}

/** @param {readonly (readonly unknown[])[]} rows */
export function redactGrid(rows) {
  return rows.map(row => row.map(redactValue));
}
