// Prices are exact decimals: { minor, scale } means minor / 10^scale.
// "686.40" parses to { minor: 68640, scale: 2 } and formats back to "686.40".
// minor is a safe-integer Number so records survive JSON; BigInt is used only
// transiently inside comparisons and never stored.
import { ContractError, PriceFormatError } from './errors.js';

export const MAX_SCALE = 8;

/**
 * @typedef {{ minor: number, scale: number }} Price
 */

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

/**
 * Parse a plain positive decimal string. Rejects zero, signs, leading zeros
 * (except one 0 before the dot), commas, a trailing dot, exponents and empty input.
 * @param {string} text
 * @param {{ kind?: string, field?: string, id?: string }} [where]
 * @returns {Price}
 */
export function parsePrice(text, where = {}) {
  const kind = where.kind ?? 'Price';
  const field = where.field ?? 'value';
  const fail = (problem) => new PriceFormatError({
    kind, field, problem, got: text, id: where.id,
    expected: 'a plain positive decimal such as "686.40"',
    hint: 'Pass the price as a decimal string with digits and at most one dot, no sign, commas or exponent.',
  });
  if (typeof text !== 'string' || text.length === 0) throw fail('price is not a non-empty string');
  let intPart = '';
  let fracPart = '';
  let seenDot = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '.') {
      if (seenDot) throw fail('price has more than one dot');
      seenDot = true;
    } else if (isDigit(ch)) {
      if (seenDot) fracPart += ch; else intPart += ch;
    } else {
      throw fail(`price has an invalid character at position ${i}`);
    }
  }
  if (intPart.length === 0) throw fail('price has no digits before the dot');
  if (seenDot && fracPart.length === 0) throw fail('price ends with a dot');
  if (intPart.length > 1 && intPart[0] === '0') throw fail('price has a leading zero');
  if (fracPart.length > MAX_SCALE) {
    throw new ContractError({
      kind, field, code: 'price_bounds', problem: `price has more than ${MAX_SCALE} decimal places`,
      got: text, expected: `at most ${MAX_SCALE} decimals`, hint: 'Round at the source or keep the source text outside the price field.', id: where.id,
    });
  }
  const digits = intPart + fracPart;
  const minor = Number(digits);
  if (!Number.isSafeInteger(minor)) {
    throw new ContractError({
      kind, field, code: 'price_bounds', problem: 'price has too many digits to represent exactly',
      got: text, expected: 'at most 15 significant digits', hint: 'Check the source value; prices this large are not stock prices.', id: where.id,
    });
  }
  if (minor === 0) throw fail('price is zero');
  return Object.freeze({ minor, scale: fracPart.length });
}

function priceParts(value) {
  if (typeof value !== 'object' || value === null) return null;
  const keys = Object.keys(value);
  if (keys.length !== 2 || !keys.includes('minor') || !keys.includes('scale')) return null;
  const minor = value.minor;
  const scale = value.scale;
  if (!Number.isSafeInteger(minor) || minor <= 0 || !Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) return null;
  return { minor, scale };
}

export function isPrice(value) {
  return priceParts(value) !== null;
}

/**
 * Accept a decimal string or a Price-shaped object and return a frozen Price.
 * Each field is read once, so a getter cannot pass validation with one value and store another.
 * @param {string | Price} input
 */
export function toPrice(input, where = {}) {
  if (typeof input === 'string') return parsePrice(input, where);
  const parts = priceParts(input);
  if (parts !== null) return Object.freeze(parts);
  throw new PriceFormatError({
    kind: where.kind ?? 'Price', field: where.field ?? 'value', id: where.id,
    problem: 'price is neither a decimal string nor a valid { minor, scale } object', got: input,
    expected: 'a decimal string such as "686.40" or { minor, scale }',
    hint: 'Pass the source price as a string.',
  });
}

function requirePrice(value, where) {
  const parts = priceParts(value);
  if (parts === null) {
    throw new PriceFormatError({ kind: 'Price', field: where, problem: 'argument is not a Price', got: value,
      expected: '{ minor, scale } from parsePrice() or toPrice()', hint: 'Convert strings with toPrice() first.' });
  }
  return parts;
}

/** Canonical string: exactly `scale` decimals. */
export function formatPrice(price) {
  const p = requirePrice(price, 'formatPrice');
  return formatPriceAt(p, p.scale);
}

/** Format with at least `minScale` decimals (pads with zeros, never rounds). */
export function formatPriceAt(input, minScale) {
  const price = requirePrice(input, 'formatPriceAt');
  const scale = Math.max(price.scale, minScale);
  const digits = String(price.minor) + '0'.repeat(scale - price.scale);
  if (scale === 0) return digits;
  const padded = digits.padStart(scale + 1, '0');
  return padded.slice(0, padded.length - scale) + '.' + padded.slice(padded.length - scale);
}

function bigAt(price, scale) {
  return BigInt(price.minor) * 10n ** BigInt(scale - price.scale);
}

/** Compare two prices across scales. Returns -1, 0 or 1. */
export function comparePrice(left, right) {
  const a = requirePrice(left, 'comparePrice');
  const b = requirePrice(right, 'comparePrice');
  const scale = Math.max(a.scale, b.scale);
  const x = bigAt(a, scale);
  const y = bigAt(b, scale);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function priceEquals(a, b) {
  return comparePrice(a, b) === 0;
}

/** True when `price` is a whole multiple of `tick`. */
export function isMultipleOf(value, tickValue) {
  const price = requirePrice(value, 'isMultipleOf');
  const tick = requirePrice(tickValue, 'isMultipleOf');
  const scale = Math.max(price.scale, tick.scale);
  return bigAt(price, scale) % bigAt(tick, scale) === 0n;
}

/** The nearest valid prices below and above `price` on the tick grid. */
export function nearestMultiples(value, tickValue) {
  const price = requirePrice(value, 'nearestMultiples');
  const tick = requirePrice(tickValue, 'nearestMultiples');
  const scale = Math.max(price.scale, tick.scale);
  const p = bigAt(price, scale);
  const t = bigAt(tick, scale);
  const lower = (p / t) * t;
  const upper = lower === p ? p : lower + t;
  const toText = (v) => formatPriceAt({ minor: Number(v), scale }, tick.scale);
  return [lower > 0n ? toText(lower) : null, toText(upper)];
}
