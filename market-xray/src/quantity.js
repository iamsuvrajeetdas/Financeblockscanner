// Quantities carry their unit and market segment, so cash-market shares can
// never be added to futures volume, even when both are counted in shares.
import { ContractError, UnitMismatch } from './errors.js';

export const UNITS = Object.freeze(['shares', 'contracts']);
export const SEGMENTS = Object.freeze(['EQ', 'FUT']);

/**
 * @typedef {{ value: number, unit: 'shares' | 'contracts', segment: 'EQ' | 'FUT' }} Quantity
 */

/**
 * @param {{ value: number, unit: string, segment: string }} input
 * @returns {Quantity}
 */
export function makeQuantity(input, where = {}) {
  const kind = where.kind ?? 'Quantity';
  const field = where.field ?? 'quantity';
  if (typeof input !== 'object' || input === null) {
    throw new ContractError({ kind, field, code: 'bad_type', problem: 'quantity is not an object', got: input,
      expected: '{ value, unit, segment }', hint: 'Pass { value: <integer>, unit: "shares", segment: "EQ" }.', id: where.id });
  }
  for (const key of Object.keys(input)) {
    if (!['value', 'unit', 'segment'].includes(key)) {
      throw new ContractError({ kind, field: `${field}.${key}`, code: 'unknown_field', problem: 'quantity has an unknown field',
        got: key, expected: 'value, unit, segment', hint: 'Remove the field.', id: where.id });
    }
  }
  const { value, unit, segment } = input;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContractError({ kind, field: `${field}.value`, code: 'bad_quantity', problem: 'quantity is not a non-negative safe integer',
      got: value, expected: 'an integer from 0 to 9007199254740991', hint: 'Use whole shares or contracts.', id: where.id });
  }
  if (!UNITS.includes(unit)) {
    throw new ContractError({ kind, field: `${field}.unit`, code: 'bad_enum', problem: 'unit is not recognised',
      got: unit, expected: UNITS.join(' or '), hint: 'Use "shares" or "contracts".', id: where.id });
  }
  if (!SEGMENTS.includes(segment)) {
    throw new ContractError({ kind, field: `${field}.segment`, code: 'bad_enum', problem: 'segment is not recognised',
      got: segment, expected: SEGMENTS.join(' or '), hint: 'Use "EQ" for cash stocks or "FUT" for futures.', id: where.id });
  }
  if (unit === 'contracts' && segment === 'EQ') {
    throw new UnitMismatch({ kind, field: `${field}.unit`, problem: 'contracts are a futures unit; cash-market quantities are in shares',
      got: 'contracts / EQ', expected: 'shares for EQ; shares or contracts for FUT', hint: 'Fix the unit or the segment at the adapter.', id: where.id });
  }
  return Object.freeze({ value, unit, segment });
}

export function isQuantity(value) {
  return typeof value === 'object' && value !== null && Number.isSafeInteger(value.value) && value.value >= 0 &&
    UNITS.includes(value.unit) && SEGMENTS.includes(value.segment) && !(value.unit === 'contracts' && value.segment === 'EQ');
}

/** Add two quantities. Throws UnitMismatch when units or segments differ. */
export function addQuantity(left, right) {
  const a = makeQuantity(left, { kind: 'Quantity', field: 'addQuantity.a' });
  const b = makeQuantity(right, { kind: 'Quantity', field: 'addQuantity.b' });
  if (a.unit !== b.unit || a.segment !== b.segment) {
    throw new UnitMismatch({
      kind: 'Quantity', field: 'addQuantity',
      problem: 'quantities with different units or segments cannot be added',
      got: `${a.segment} ${a.unit} + ${b.segment} ${b.unit}`, expected: 'the same unit and segment',
      hint: 'Keep cash shares and futures volume in separate totals.',
    });
  }
  const value = a.value + b.value;
  if (!Number.isSafeInteger(value)) {
    throw new ContractError({ kind: 'Quantity', field: 'addQuantity', code: 'bad_quantity', problem: 'sum exceeds the safe integer range',
      got: value, expected: 'at most 9007199254740991', hint: 'Check the inputs for corrupt values.' });
  }
  return Object.freeze({ value, unit: a.unit, segment: a.segment });
}
