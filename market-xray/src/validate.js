// Shared input checks used by every constructor. Constructors never spread input:
// they read declared fields only, reject unknown keys (including "__proto__"),
// and reject display text with control or bidi-override characters.
import { ContractError, isUnsafeChar } from './errors.js';
import { parseInstant, parseDate } from './time.js';
import { RECORD_FIELDS } from './codes.js';
import { isRegistered } from './registry.js';

export const MAX_TEXT = 200;
const MAX_DEPTH = 32;

/**
 * Copy caller input into plain data, reading every property exactly once, so a
 * getter cannot return one value to a check and another to the stored record.
 * Registered records are kept by reference (they are already frozen and valid).
 * Own `__proto__` keys are kept as data so checkShape can reject them. Shared
 * sub-objects are copied once, cycles and runaway nesting are refused, and the
 * error names the record kind, the path reached and the top-level id.
 * @param {unknown} value
 * @param {{ kind?: string }} [where]
 */
export function plainInput(value, where = {}) {
  if (typeof value !== 'object' || value === null || isRegistered(value)) return value;
  const kind = where.kind ?? 'input';
  const done = new Map();
  const active = new Set();
  let rootId;
  const fail = (path, problem) => new ContractError({ kind, field: path || 'input', code: 'bad_type', problem, id: rootId,
    got: '(object graph)', expected: 'plain record data', hint: 'Pass plain data: no cycles and no runaway nesting.' });
  const copy = (v, depth, path) => {
    if (typeof v !== 'object' || v === null || isRegistered(v)) return v;
    if (done.has(v)) return done.get(v);
    if (active.has(v)) throw fail(path, 'input contains a cycle');
    if (depth > MAX_DEPTH) throw fail(path, `input is nested more than ${MAX_DEPTH} levels deep`);
    active.add(v);
    let out;
    if (Array.isArray(v)) {
      const length = v.length;
      const items = [];
      for (let i = 0; i < length; i++) items.push(v[i]);
      out = items.map((item, i) => copy(item, depth + 1, `${path}[${i}]`));
    } else {
      const pairs = Object.keys(v).map((key) => [key, v[key]]);
      if (depth === 0) {
        const idPair = pairs.find(([key, val]) => key === 'id' && typeof val === 'string');
        if (idPair) rootId = idPair[1];
      }
      out = {};
      for (const [key, val] of pairs) {
        Object.defineProperty(out, key, { value: copy(val, depth + 1, path ? `${path}.${key}` : key), enumerable: true, writable: true, configurable: true });
      }
    }
    active.delete(v);
    done.set(v, out);
    return out;
  };
  return copy(value, 0, '');
}

/** Make one component of a colon-joined key unambiguous: "%" and ":" are percent-encoded. */
export function keyPart(text) {
  return String(text).split('%').join('%25').split(':').join('%3A');
}

/** Where the fields of a shape are documented: a record row, or the Public API table. */
function docPointer(kind) {
  const root = kind.split('.')[0];
  return Object.hasOwn(RECORD_FIELDS, root) ? `the ${root} row in DATA_CONTRACT.md` : `${root} in the SPEC.md Public API table`;
}

/**
 * Reject non-objects, unknown keys and missing required keys. Only a top-level record input may carry `kind`.
 * Nested shapes pass `parentId` so their errors still name the record.
 */
export function checkShape(kind, input, required, optional = [], parentId = undefined) {
  // A nested shape always reports its parent record, even if it carries an `id` key of its own.
  const ownId = typeof input === 'object' && input !== null && typeof input.id === 'string' ? input.id : undefined;
  const id = parentId ?? ownId;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ContractError({ kind, field: 'input', code: 'bad_type', problem: 'input is not a plain object', got: input, id,
      expected: 'an object with the documented fields', hint: `See ${docPointer(kind)}.` });
  }
  const topLevelRecord = Object.hasOwn(RECORD_FIELDS, kind) || kind === 'Unavailable';
  const allowed = new Set([...(topLevelRecord ? ['kind'] : []), ...required, ...optional]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) {
      throw new ContractError({ kind, field: key, code: 'unknown_field', problem: 'field is not part of this record', got: key, id,
        expected: [...allowed].join(', '), hint: 'Remove the field or check its spelling.' });
    }
  }
  if ('kind' in input && input.kind !== kind) {
    throw new ContractError({ kind, field: 'kind', code: 'bad_enum', problem: 'input kind does not match the constructor', got: input.kind, id,
      expected: kind, hint: `Use the make${kind}() constructor for this input.` });
  }
  for (const key of required) {
    if (input[key] === undefined) {
      throw new ContractError({ kind, field: key, code: 'missing_field', problem: 'required field is missing', got: undefined, id,
        expected: `a value for ${key}`, hint: `Add ${key}; see ${docPointer(kind)}.` });
    }
  }
  return id;
}

/** Validate free text that may be displayed. */
/** Characters that are allowed inside text but draw nothing on their own (joiners, fillers, blank patterns, selectors). */
function isInvisible(cp) {
  return cp === 0x20 || cp === 0xa0 || cp === 0x1680 || (cp >= 0x2000 && cp <= 0x200a) || cp === 0x202f || cp === 0x205f || cp === 0x3000 ||
    cp === 0x200c || cp === 0x200d || cp === 0x00ad || cp === 0x034f || cp === 0x115f || cp === 0x1160 || cp === 0x17b4 || cp === 0x17b5 ||
    (cp >= 0x180b && cp <= 0x180d) || cp === 0x3164 || cp === 0xffa0 || cp === 0x2800 || (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef);
}

export function safeText(kind, field, value, id) {
  if (typeof value !== 'string') {
    throw new ContractError({ kind, field, code: 'bad_type', problem: 'value is not a string', got: value, id,
      expected: 'a string with visible text', hint: 'Provide the text as a string.' });
  }
  if (value.length > MAX_TEXT) {
    throw new ContractError({ kind, field, code: 'unsafe_text', problem: `text is longer than ${MAX_TEXT} characters`, got: value, id,
      expected: `at most ${MAX_TEXT} characters`, hint: 'Shorten the text at the adapter.' });
  }
  let visible = false;
  let position = 0;
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (isUnsafeChar(cp)) {
      throw new ContractError({ kind, field, code: 'unsafe_text', problem: `text has a control, line-separator, bidi or invisible format character at position ${position}`,
        got: value, id, expected: 'printable text without direction or invisible marks', hint: 'Strip control, bidi and format characters at the adapter.' });
    }
    if (!isInvisible(cp)) visible = true;
    position += ch.length;
  }
  if (!visible) {
    throw new ContractError({ kind, field, code: 'bad_type', problem: 'text has no visible character', got: value, id,
      expected: 'a string with visible text', hint: 'Provide the text the source shows.' });
  }
  return value;
}

export function oneOf(kind, field, value, allowed, id) {
  if (!allowed.includes(value)) {
    throw new ContractError({ kind, field, code: 'bad_enum', problem: 'value is not one of the allowed values', got: value, id,
      expected: allowed.map(String).join(' | '), hint: 'Use one of the listed values.' });
  }
  return value;
}

export function instant(kind, field, value, id) {
  parseInstant(value, { kind, field, id });
  return value;
}

export function date(kind, field, value, id) {
  return parseDate(value, { kind, field, id });
}

export function safeInt(kind, field, value, id, { min = 0 } = {}) {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new ContractError({ kind, field, code: 'bad_quantity', problem: `value is not a safe integer of at least ${min}`, got: value, id,
      expected: `an integer >= ${min}`, hint: 'Use a whole number.' });
  }
  return value;
}

/** An https URL with no embedded credentials, stored in its canonical form so the shown host is the real host. */
export function httpsLink(kind, field, value, id) {
  safeText(kind, field, value, id);
  let url = null;
  try { url = new URL(value); } catch { url = null; }
  if (url === null || url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw new ContractError({ kind, field, code: 'bad_link', problem: 'link is not an https URL without credentials', got: value, id,
      expected: 'https://host/path', hint: 'Use the plain https address of the source document.' });
  }
  // The stored form must pass the same checks, so a record can always be rebuilt from its own output.
  return safeText(kind, field, url.href, id);
}

/** Require a <= b for two instants given as strings. */
export function inOrder(kind, field, earlier, later, id, problem) {
  if (parseInstant(earlier) > parseInstant(later)) {
    throw new ContractError({ kind, field, code: 'time_order', problem, got: `${earlier} > ${later}`, id,
      expected: `${earlier} at or before ${later}`, hint: 'Check the source timestamps.' });
  }
}

/** Require availability at or after the event time. */
export function availableAfter(kind, field, eventTime, availableAt, id, what) {
  if (parseInstant(availableAt) < parseInstant(eventTime)) {
    throw new ContractError({ kind, field, code: 'availability_before_event', problem: `available before ${what}`, id,
      got: availableAt, expected: `at or after ${eventTime}`, hint: 'Availability is when the data reached us; it cannot precede the event.' });
  }
}

/** Optional source reference kept for lineage, never displayed. */
export function sourceRef(kind, value, id) {
  if (value === undefined) return undefined;
  checkShape(`${kind}.sourceRef`, value, [], ['url', 'file', 'row', 'retrievedAt'], id);
  const out = {};
  if (value.url !== undefined) out.url = httpsLink(kind, 'sourceRef.url', value.url, id);
  if (value.file !== undefined) out.file = safeText(kind, 'sourceRef.file', value.file, id);
  if (value.row !== undefined) out.row = safeInt(kind, 'sourceRef.row', value.row, id, { min: 0 });
  if (value.retrievedAt !== undefined) out.retrievedAt = instant(kind, 'sourceRef.retrievedAt', value.retrievedAt, id);
  return out;
}
