import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePrice, toPrice, formatPrice, formatPriceAt, comparePrice, priceEquals, isMultipleOf, nearestMultiples } from '../src/price.js';
import { ContractError, PriceFormatError } from '../src/errors.js';
import { expectCode } from './_support/date-guard.js';

test('PRICE-1 parses and formats canonical decimals without losing digits', () => {
  assert.deepEqual(parsePrice('686.40'), { minor: 68640, scale: 2 });
  for (const text of ['686.40', '0.95', '1234.5678', '1', '100', '12345678.12345678', '0.00000001']) {
    assert.equal(formatPrice(parsePrice(text)), text);
  }
});

test('PRICE-2 rejects signs, zero, leading zeros, commas, trailing dots, exponents and junk', () => {
  for (const bad of ['', '+1', '-1', '1e3', '1,000', '0', '0.0', '01.5', '00.5', '1.', '.5', 'NaN', '1.2.3', ' 1', '1 ', '١٢٣']) {
    expectCode(assert, () => parsePrice(bad), 'bad_price', `"${bad}"`);
  }
  expectCode(assert, () => parsePrice(686.4), 'bad_price', 'number input');
});

test('PRICE-3 bounds scale and digits so minor stays a safe integer', () => {
  expectCode(assert, () => parsePrice('1.123456789'), 'price_bounds');
  expectCode(assert, () => parsePrice('99999999999999999'), 'price_bounds');
  assert.equal(JSON.stringify(parsePrice('686.40')), '{"minor":68640,"scale":2}');
});

test('PRICE-4 errors are typed and point at the SPEC anchor', () => {
  try {
    parsePrice('1e3', { kind: 'Quote', field: 'lastPrice', id: 'q-1' });
    assert.fail('should throw');
  } catch (error) {
    assert.ok(error instanceof PriceFormatError);
    assert.ok(error instanceof ContractError);
    assert.match(error.message, /^Quote\.lastPrice: /);
    assert.match(error.message, /\(got "1e3", expected /);
    assert.match(error.message, /Fix: .*See SPEC\.md#err-bad_price \[id q-1\]$/);
  }
});

test('PRICE-5 compares across scales', () => {
  assert.equal(comparePrice(parsePrice('686.4'), parsePrice('686.40')), 0);
  assert.ok(priceEquals(parsePrice('686.4'), parsePrice('686.400')));
  assert.equal(comparePrice(parsePrice('686.41'), parsePrice('686.4')), 1);
  assert.equal(comparePrice(parsePrice('9.99'), parsePrice('10')), -1);
});

test('PRICE-6 checks tick multiples and names the nearest valid prices', () => {
  const tick = parsePrice('0.05');
  assert.ok(isMultipleOf(parsePrice('686.40'), tick));
  assert.ok(isMultipleOf(parsePrice('686.4'), tick));
  assert.ok(!isMultipleOf(parsePrice('686.43'), tick));
  assert.ok(!isMultipleOf(parsePrice('1234.5678'), tick));
  assert.deepEqual(nearestMultiples(parsePrice('686.43'), tick), ['686.40', '686.45']);
});

test('PRICE-7 formatPriceAt pads to a minimum scale and never rounds', () => {
  assert.equal(formatPriceAt(parsePrice('686.4'), 2), '686.40');
  assert.equal(formatPriceAt(parsePrice('1234.5678'), 2), '1234.5678');
  assert.equal(formatPriceAt(parsePrice('5'), 2), '5.00');
});

test('PRICE-8 toPrice accepts strings and { minor, scale } and rejects malformed objects', () => {
  assert.deepEqual(toPrice({ minor: 68640, scale: 2 }), { minor: 68640, scale: 2 });
  for (const bad of [{ minor: -1, scale: 2 }, { minor: 1, scale: 9 }, { minor: 1.5, scale: 1 }, { minor: 1, scale: 1, extra: true }, null, 5]) {
    expectCode(assert, () => toPrice(bad), 'bad_price');
  }
});

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('PRICE-9 seeded fuzz: canonical strings round-trip, junk is rejected', () => {
  const rand = mulberry32(20261011);
  const digit = () => String(Math.floor(rand() * 10));
  for (let n = 0; n < 500; n++) {
    let intPart = String(1 + Math.floor(rand() * 9));
    const intLen = Math.floor(rand() * 7);
    for (let i = 0; i < intLen; i++) intPart += digit();
    const fracLen = Math.floor(rand() * 9);
    let frac = '';
    for (let i = 0; i < fracLen; i++) frac += digit();
    const text = fracLen ? `${intPart}.${frac}` : intPart;
    assert.equal(formatPrice(parsePrice(text)), text, text);
  }
  const alphabet = '0123456789.+-e, x';
  for (let n = 0; n < 500; n++) {
    let text = '';
    const len = 1 + Math.floor(rand() * 8);
    for (let i = 0; i < len; i++) text += alphabet[Math.floor(rand() * alphabet.length)];
    try {
      const price = parsePrice(text);
      assert.equal(formatPrice(price), text, `accepted junk must be canonical: ${text}`);
    } catch (error) {
      assert.ok(error instanceof ContractError, `${text} threw ${error}`);
    }
  }
});
