import test from 'node:test';
import assert from 'node:assert/strict';
import { makeQuantity, addQuantity } from '../src/quantity.js';
import { UnitMismatch } from '../src/errors.js';
import { expectCode } from './_support/date-guard.js';

test('QTY-1 builds frozen quantities with unit and segment', () => {
  const q = makeQuantity({ value: 24000, unit: 'shares', segment: 'EQ' });
  assert.deepEqual(q, { value: 24000, unit: 'shares', segment: 'EQ' });
  assert.ok(Object.isFrozen(q));
  assert.equal(makeQuantity({ value: 0, unit: 'contracts', segment: 'FUT' }).value, 0);
});

test('QTY-2 rejects negative, fractional and unsafe values, unknown units and extra keys', () => {
  expectCode(assert, () => makeQuantity({ value: -1, unit: 'shares', segment: 'EQ' }), 'bad_quantity');
  expectCode(assert, () => makeQuantity({ value: 1.5, unit: 'shares', segment: 'EQ' }), 'bad_quantity');
  expectCode(assert, () => makeQuantity({ value: 2 ** 53, unit: 'shares', segment: 'EQ' }), 'bad_quantity');
  expectCode(assert, () => makeQuantity({ value: 1, unit: 'lots', segment: 'EQ' }), 'bad_enum');
  expectCode(assert, () => makeQuantity({ value: 1, unit: 'shares', segment: 'OPT' }), 'bad_enum');
  expectCode(assert, () => makeQuantity({ value: 1, unit: 'shares', segment: 'EQ', note: 'x' }), 'unknown_field');
});

test('QTY-3 adds only matching unit and segment', () => {
  const a = makeQuantity({ value: 10, unit: 'shares', segment: 'EQ' });
  assert.equal(addQuantity(a, a).value, 20);
  const futShares = makeQuantity({ value: 5, unit: 'shares', segment: 'FUT' });
  const futContracts = makeQuantity({ value: 5, unit: 'contracts', segment: 'FUT' });
  assert.throws(() => addQuantity(a, futShares), UnitMismatch, 'futures volume in underlying shares must not add to cash shares');
  assert.throws(() => addQuantity(a, futContracts), UnitMismatch);
  expectCode(assert, () => addQuantity(a, futShares), 'unit_mismatch');
});
