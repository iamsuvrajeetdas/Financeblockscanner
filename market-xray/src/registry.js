// Only objects built by a Market X-Ray constructor are trusted. A hand-written
// object, a JSON copy or a structured clone is not registered and is refused.
import { ContractError } from './errors.js';

const validated = new WeakSet();

/** Deep-freeze a value and record it as validated. Returns the same value. */
export function register(value) {
  deepFreeze(value);
  validated.add(value);
  return value;
}

export function isRegistered(value) {
  return typeof value === 'object' && value !== null && validated.has(value);
}

/** Throw unless `value` came from a constructor. */
export function assertRegistered(value, where) {
  if (!isRegistered(value)) {
    throw new ContractError({
      kind: where, field: 'subject', code: 'unvalidated_record',
      problem: 'object was not created by a constructor',
      got: value && typeof value === 'object' ? value.kind ?? 'object' : value,
      expected: 'a record returned by make<Kind>() or reviveRecord()',
      hint: 'Build it with the matching make<Kind>() function, or pass JSON through reviveRecord().',
    });
  }
  return value;
}

export function deepFreeze(value) {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}
