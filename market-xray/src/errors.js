// Typed, explainable errors. Every message says what failed, what was given,
// what was expected, how to fix it, and where the rule is documented.
import { ERROR_CODES } from './codes.js';

export { ERROR_CODES };

const MAX_ECHO = 80;
const MAX_PROSE = 200;

/**
 * True for code points that must never reach a log line or a display string raw:
 * controls, line separators, bidi and zero-width or invisible format marks,
 * lone surrogates and Unicode tag characters. ZWJ/ZWNJ (U+200C/U+200D) stay
 * allowed because Indic names need them.
 */
export function isUnsafeChar(cp) {
  return cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029 ||
    cp === 0x200b || cp === 0x200e || cp === 0x200f || cp === 0x061c || cp === 0xfeff || cp === 0x180e ||
    (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x2064) || (cp >= 0x2066 && cp <= 0x206f) ||
    (cp >= 0xfff9 && cp <= 0xfffb) || (cp >= 0xd800 && cp <= 0xdfff) || (cp >= 0xe0000 && cp <= 0xe007f);
}

/** Escape unsafe characters as \u{…} and cap the length, so input can neither flood nor forge log lines. */
export function sanitize(text, cap = MAX_ECHO) {
  const raw = safeString(text);
  let out = '';
  let complete = true;
  for (const ch of raw) {
    const cp = ch.codePointAt(0);
    const piece = isUnsafeChar(cp) ? `\\u{${cp.toString(16)}}` : ch;
    if (out.length + piece.length > cap) { complete = false; break; }
    out += piece;
  }
  return complete ? out : out.slice(0, cap - 3) + '...';
}

function safeString(value) {
  if (typeof value === 'string') return value;
  try { return String(value); } catch { return Object.prototype.toString.call(value); }
}

/** Render a value for an error message, sanitized and truncated. Never throws. */
export function echo(value) {
  let text;
  if (value === undefined) text = 'undefined';
  else {
    try { text = JSON.stringify(value); } catch { text = undefined; }
    if (text === undefined) text = safeString(value);
  }
  return sanitize(text);
}

/**
 * @typedef {object} ContractErrorDetails
 * @property {string} kind      record kind or module, e.g. 'ChartZone' or 'Price'
 * @property {string} field     field path, e.g. 'bids[0].price'
 * @property {string} code      a key of ERROR_CODES
 * @property {string} problem   what is wrong, in plain words
 * @property {unknown} [got]    the offending value
 * @property {string} [expected] the rule the value must meet
 * @property {string} [hint]    how to fix it
 * @property {string} [id]      record or fixture id, when known
 */

export class ContractError extends Error {
  /** @param {ContractErrorDetails} details */
  constructor(details) {
    const { kind, field, code, problem, got, expected, hint, id } = details;
    if (!Object.prototype.hasOwnProperty.call(ERROR_CODES, code)) {
      throw new TypeError(`Unknown error code ${code}`);
    }
    const gotText = 'got' in details ? echo(got) : 'nothing';
    // Every part can carry caller input (unknown keys, ids, kinds), so every part is escaped and capped:
    // the value, field path and id at 80 characters, the prose at 200.
    const prose = (text) => sanitize(text, MAX_PROSE);
    const message = `${sanitize(`${kind}.${field}`)}: ${prose(problem)} (got ${gotText}, expected ${prose(expected ?? 'see SPEC.md')}). ` +
      `Fix: ${prose(hint ?? ERROR_CODES[code])} See SPEC.md#err-${code}` + (id ? ` [id ${sanitize(id)}]` : '');
    super(message);
    this.name = 'ContractError';
    this.kind = prose(kind);
    this.field = prose(field);
    this.code = code;
    this.id = id === undefined ? undefined : prose(id);
    /** @deprecated alias of `id`, kept for callers written against the first draft. */
    this.recordId = this.id;
  }
}

export class NotALevel extends ContractError {
  constructor(details) { super({ code: 'not_a_level', ...details }); this.name = 'NotALevel'; }
}

export class UnitMismatch extends ContractError {
  constructor(details) { super({ code: 'unit_mismatch', ...details }); this.name = 'UnitMismatch'; }
}

export class TickMisaligned extends ContractError {
  constructor(details) { super({ code: 'tick_misaligned', ...details }); this.name = 'TickMisaligned'; }
}

export class PriceFormatError extends ContractError {
  constructor(details) { super({ code: 'bad_price', ...details }); this.name = 'PriceFormatError'; }
}
