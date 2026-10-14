// Canonical JSON, the exact text a call seal hashes: object keys sorted by UTF-16 code
// units, no whitespace, strings as JSON.stringify writes them, and safe integers as the
// only numbers, so decimals travel as strings and no float can move a hash. Anything
// else (a fraction, undefined, a BigInt, a function) is refused, never dropped.
import { ContractError } from './errors.js';

/** The canonical JSON text of plain data. */
export function canonicalJson(value, path = 'value') {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (Array.isArray(value)) return `[${value.map((v, i) => canonicalJson(v, `${path}[${i}]`)).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k], `${path}.${k}`)}`).join(',')}}`;
  }
  throw new ContractError({ kind: 'canonicalJson', field: path, code: 'bad_type', problem: `${typeof value} is not canonical JSON`, got: typeof value === 'number' ? value : typeof value,
    expected: 'null, a boolean, a string, a safe integer, an array or a plain object', hint: 'Write decimals as strings and integers as safe integers.' });
}
