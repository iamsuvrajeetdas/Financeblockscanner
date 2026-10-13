// Exact integer arithmetic for the history engine, plus the small helpers every
// history module shares. Inputs and outputs are safe integers; BigInt is used
// only inside functions, so records stay plain JSON. Nothing here reads the clock.
import { ContractError } from './errors.js';
import { isRegistered } from './registry.js';
import { toPrice } from './price.js';
import { istDate, istInstant, parseDate, parseInstant, daysInMonth } from './time.js';
import { plainInput } from './validate.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function toBig(value, where) {
  if (typeof value === 'bigint') return value;
  if (Number.isSafeInteger(value)) return BigInt(value);
  throw new ContractError({ kind: 'Exact', field: where, code: 'bad_quantity', problem: 'value is not a safe integer', got: value,
    expected: 'a safe integer or a BigInt', hint: 'Exact arithmetic takes whole numbers only.' });
}

function toSafe(value, where) {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) {
    throw new ContractError({ kind: 'Exact', field: where, code: 'bad_quantity', problem: 'result is outside the safe integer range', got: String(value),
      expected: 'at most 9007199254740991 in size', hint: 'Check the inputs for corrupt values.' });
  }
  return n;
}

/** BigInt division rounded half away from zero. */
function divBig(n, d) {
  if (d === 0n) {
    throw new ContractError({ kind: 'Exact', field: 'divisor', code: 'bad_quantity', problem: 'division by zero', got: 0,
      expected: 'a non-zero divisor', hint: 'Check the inputs; a zero divisor means missing data.' });
  }
  const negative = (n < 0n) !== (d < 0n);
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  let q = an / ad;
  if (2n * (an % ad) >= ad) q += 1n;
  return negative ? -q : q;
}

/**
 * n / d rounded half away from zero: 5 / 2 is 3 and -5 / 2 is -3.
 * Returns a Number for two Numbers, else a BigInt.
 */
export function divRoundHalfAway(n, d) {
  const q = divBig(toBig(n, 'n'), toBig(d, 'd'));
  return typeof n === 'bigint' || typeof d === 'bigint' ? q : toSafe(q, 'divRoundHalfAway');
}

function isqrtBig(n) {
  if (n < 0n) {
    throw new ContractError({ kind: 'Exact', field: 'isqrt', code: 'bad_quantity', problem: 'square root of a negative number', got: String(n),
      expected: 'a value of at least 0', hint: 'Check the variance computation.' });
  }
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** Floor square root of a BigInt (returns a BigInt) or of a safe integer (returns a Number). */
export function isqrt(n) {
  if (typeof n === 'bigint') return isqrtBig(n);
  return toSafe(isqrtBig(toBig(n, 'isqrt')), 'isqrt');
}

/**
 * Change from price a to price b in parts per million, exact on minor units at a common
 * scale and rounded half away from zero: ratioPpm('900.35', '886.00') is -15938.
 */
export function ratioPpm(a, b) {
  const pa = toPrice(a, { kind: 'Exact', field: 'ratioPpm.a' });
  const pb = toPrice(b, { kind: 'Exact', field: 'ratioPpm.b' });
  const scale = Math.max(pa.scale, pb.scale);
  const A = BigInt(pa.minor) * 10n ** BigInt(scale - pa.scale);
  const B = BigInt(pb.minor) * 10n ** BigInt(scale - pb.scale);
  return toSafe(divBig((B - A) * 1000000n, A), 'ratioPpm');
}

/** Median of safe integers: the middle value, or for an even count the two middles averaged half away from zero. Null when empty. */
export function medianOfInts(values) {
  if (!Array.isArray(values)) {
    throw new ContractError({ kind: 'Exact', field: 'medianOfInts', code: 'bad_type', problem: 'values are not a list', got: values,
      expected: 'an array of safe integers', hint: 'Pass the values as an array.' });
  }
  if (values.length === 0) return null;
  const sorted = values.map((v) => toSafe(toBig(v, 'medianOfInts'), 'medianOfInts')).sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return toSafe(divBig(BigInt(sorted[mid - 1]) + BigInt(sorted[mid]), 2n), 'medianOfInts');
}

/** The calendar date n days after `date` (n may be negative), computed at IST noon. */
export function addDays(date, n) {
  parseDate(date, { kind: 'Exact', field: 'addDays' });
  if (!Number.isSafeInteger(n)) {
    throw new ContractError({ kind: 'Exact', field: 'addDays', code: 'bad_type', problem: 'day count is not a whole number', got: n,
      expected: 'an integer', hint: 'Pass a whole number of days.' });
  }
  return istDate(istInstant(date, 12, 0) + n * DAY_MS);
}

/** The same month and day `years` earlier; 29 Feb becomes 28 Feb when that year has none. */
export function yearsBefore(date, years) {
  parseDate(date, { kind: 'Exact', field: 'yearsBefore' });
  if (!Number.isSafeInteger(years) || years < 0) {
    throw new ContractError({ kind: 'Exact', field: 'yearsBefore', code: 'bad_type', problem: 'year count is not a whole number of at least 0', got: years,
      expected: 'an integer >= 0', hint: 'Pass whole years.' });
  }
  const year = Number(date.slice(0, 4)) - years;
  const month = Number(date.slice(5, 7));
  const day = Math.min(Number(date.slice(8, 10)), daysInMonth(year, month));
  return `${String(year).padStart(4, '0')}-${date.slice(5, 7)}-${String(day).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- shared helpers

/**
 * Two FNV-1a 32-bit lanes over UTF-16 code units, as 16 lowercase hex characters
 * (lane A, then lane B). The lanes differ only in their offset basis.
 */
export function fnvHex(text) {
  let a = 2166136261;
  let b = (2166136261 ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = Math.imul(b ^ c, 16777619) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

export const ZERO_FINGERPRINT = '0000000000000000';

function isHexChar(ch) {
  return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f');
}

/** Require a 16-character lowercase hex fingerprint. */
export function fingerprint(kind, field, value, id) {
  let ok = typeof value === 'string' && value.length === 16;
  if (ok) for (const ch of value) if (!isHexChar(ch)) ok = false;
  if (!ok) {
    throw new ContractError({ kind, field, code: 'bad_type', problem: 'value is not a 16-character lowercase hex fingerprint', got: value, id,
      expected: 'for example "3f2a9c0d81b4e675"', hint: 'Take fingerprints from barSeriesFingerprint() or the session calendar.' });
  }
  return value;
}

/**
 * Prepare constructor input: a registered record of the same kind is returned as
 * `{ record }`; otherwise the input is copied once into plain data, an optional
 * `kind` equal to `kind` is removed, and any other kind throws bad_enum.
 */
export function historyInput(rawInput, kind) {
  if (isRegistered(rawInput) && rawInput.kind === kind) return { record: rawInput, input: undefined };
  if (isRegistered(rawInput)) {
    throw new ContractError({ kind, field: 'kind', code: 'bad_enum', problem: 'input kind does not match the constructor', got: rawInput.kind,
      expected: kind, hint: `Use the make${rawInput.kind}() constructor for this input.` });
  }
  const input = plainInput(rawInput, { kind });
  if (typeof input === 'object' && input !== null && !Array.isArray(input) && Object.hasOwn(input, 'kind')) {
    if (input.kind !== kind) {
      throw new ContractError({ kind, field: 'kind', code: 'bad_enum', problem: 'input kind does not match the constructor', got: input.kind,
        id: typeof input.id === 'string' ? input.id : undefined, expected: kind, hint: `Use the make${kind}() constructor for this input.` });
    }
    delete input.kind;
  }
  return { record: undefined, input };
}

/**
 * Read an options object: unknown keys throw unknown_ctx_key and missing required
 * keys throw ctx_required. Returns a plain copy.
 */
export function readArgs(where, value, required, optional = []) {
  const args = plainInput(value ?? {}, { kind: where });
  if (typeof args !== 'object' || args === null || Array.isArray(args) || isRegistered(args)) {
    throw new ContractError({ kind: where, field: 'ctx', code: 'bad_type', problem: 'options are not a plain object', got: value,
      expected: `{ ${[...required, ...optional].join(', ')} }`, hint: 'Pass the options as one object.' });
  }
  const allowed = [...required, ...optional];
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) {
      throw new ContractError({ kind: where, field: `ctx.${key}`, code: 'unknown_ctx_key', problem: 'options have an unknown key', got: key,
        expected: allowed.join(', '), hint: 'Remove the key or check its spelling.' });
    }
  }
  for (const key of required) {
    if (args[key] === undefined) {
      throw new ContractError({ kind: where, field: `ctx.${key}`, code: 'ctx_required', problem: `ctx.${key} is required`, got: undefined,
        expected: `a value for ${key}`, hint: `Pass ${key}.` });
    }
  }
  return args;
}

/** Throw unvalidated_record unless `value` is a registered object of the given kind. */
export function assertKind(value, kind, where, field = 'subject') {
  if (!isRegistered(value) || value.kind !== kind) {
    throw new ContractError({ kind: where, field, code: 'unvalidated_record', problem: `value is not a ${kind} built by its constructor`,
      got: value && typeof value === 'object' ? value.kind ?? 'object' : value, expected: `a registered ${kind}`,
      hint: 'Build it with its constructor, or revive JSON with reviveHistoryRecord().' });
  }
  return value;
}

/** A whole number within [min, max]: bad_type for a non-integer, bad_enum outside the range. */
export function intIn(kind, field, value, min, max, id) {
  if (!Number.isSafeInteger(value)) {
    throw new ContractError({ kind, field, code: 'bad_type', problem: 'value is not a whole number', got: value, id,
      expected: 'a safe integer', hint: 'Use a whole number.' });
  }
  if (value < min || value > max) {
    throw new ContractError({ kind, field, code: 'bad_enum', problem: 'value is outside its allowed range', got: value, id,
      expected: max === Number.MAX_SAFE_INTEGER ? `at least ${min}` : `${min} to ${max}`, hint: 'Use a value inside the documented range.' });
  }
  return value;
}

const INDEXES = new WeakMap();

/** A cached Map from date to position for a frozen, sorted list of dates. */
export function dateIndex(dates) {
  let index = INDEXES.get(dates);
  if (index === undefined) {
    index = new Map(dates.map((d, i) => [d, i]));
    if (Object.isFrozen(dates)) INDEXES.set(dates, index);
  }
  return index;
}

/** The later of two instants, as given. */
export function laterInstant(a, b) {
  return parseInstant(a) >= parseInstant(b) ? a : b;
}

/** A plain, unfrozen deep copy of record data. */
export function toPlainData(value) {
  if (Array.isArray(value)) return value.map(toPlainData);
  if (typeof value === 'object' && value !== null) {
    const out = {};
    for (const key of Object.keys(value)) out[key] = toPlainData(value[key]);
    return out;
  }
  return value;
}

/** Deep equality of plain record data, ignoring key order. */
export function sameData(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.hasOwn(b, k) || !sameData(a[k], b[k])) return false;
  return true;
}
