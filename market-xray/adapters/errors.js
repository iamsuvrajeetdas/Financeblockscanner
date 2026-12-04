// Adapter errors: typed, explainable and key-safe. Every message names the area,
// the problem, any HTTP status and database code, how to fix it, and the SPEC.md
// anchor. Keys and tokens are redacted before anything is composed or capped,
// and the error never carries request headers or response bodies.
import { sanitize } from '../src/errors.js';

/** Adapter error codes. SPEC.md §14 has one row per code with an `adp-<code>` anchor. */
export const ADAPTER_ERROR_CODES = Object.freeze({
  config_missing: 'A required setting is missing from the private settings file and the environment.',
  config_invalid: 'A setting has the wrong form.',
  config_insecure: 'The private settings file can be read by other users.',
  test_guard: 'A test tried to reach real settings or a real service.',
  not_a_terminal: 'A secret or acknowledgement can only be entered in an interactive terminal.',
  cancelled: 'The prompt was cancelled.',
  http_error: 'The service refused the request.',
  retry_exhausted: 'The service kept failing after every retry.',
  network_error: 'The service could not be reached.',
  auth_rejected: 'The service rejected the key.',
  schema_not_exposed: 'The market_xray schema is not in the Data API exposed schemas.',
  table_missing: 'A storage table is missing; the migration has not run.',
  migration_mismatch: 'The database schema version or columns differ from the code.',
  permission_denied: 'The key lacks privileges on a storage table.',
  read_only: 'The database is read-only, as on the free plan above 500 MB.',
  row_count_mismatch: 'A read returned a different number of rows than the service counted.',
  store_locked: 'Another run holds the storage lock.',
  store_corrupt: 'A local store file cannot be read as written.',
  duplicate_snapshot: 'A universe snapshot with different content already exists for that date.',
  series_conflict: 'A bar series write does not follow the stored series version.',
  terms_not_acknowledged: 'Storing Kite data needs a one-time acknowledgement of the storage caveat.',
  region_not_india: 'The Supabase project region is not recorded as an Indian region.',
  insecure_database: 'The database grants access beyond the secret key.',
  kite_session: 'The Kite session is missing or expired.',
  kite_permission: 'Kite refused a request for lack of permission or subscription.',
  kite_rejected: 'Kite refused a request parameter.',
  bad_candle: 'A Kite candle failed validation.',
  already_sealed: 'A seal for that rule set and data day, or on the same previous hash, is already stored.',
  nse_file_invalid: 'An NSE archive file is damaged, lacks a required column or is for another day.',
  missed_cutoff: 'A seal arrived after its data day\'s 08:45 IST cutoff and was refused.',
});

const MESSAGE_CAP = 300;

/** Key shapes that are redacted even when the exact value is not known to the caller. */
const KEY_PATTERNS = Object.freeze([
  /sb_secret_[A-Za-z0-9_-]+/g,
  /sb_publishable_[A-Za-z0-9_-]+/g,
  /eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+/g,
  /token [A-Za-z0-9]+:[A-Za-z0-9]+/g,
]);

/**
 * Replace every exact secret and every key-shaped substring with '[redacted]'.
 * @param {unknown} text
 * @param {readonly unknown[]} [secrets]
 */
export function redact(text, secrets = []) {
  let out = typeof text === 'string' ? text : String(text);
  const exact = [...secrets].filter((s) => typeof s === 'string' && s.length > 0).sort((a, b) => b.length - a.length);
  for (const secret of exact) out = out.split(secret).join('[redacted]');
  for (const pattern of KEY_PATTERNS) out = out.replace(pattern, '[redacted]');
  return out;
}

/**
 * @typedef {object} AdapterErrorDetails
 * @property {string} code      a key of ADAPTER_ERROR_CODES
 * @property {string} area      where it failed, e.g. 'Supabase GET daily_bars'
 * @property {string} problem   what is wrong, in plain words; never a key
 * @property {string} [hint]    how to fix it; the code's meaning when absent
 * @property {number} [status]  HTTP status, when a service answered
 * @property {string} [pgCode]  PostgreSQL or PostgREST error code, when given
 * @property {readonly string[]} [secrets] exact values to redact
 */

export class AdapterError extends Error {
  /** @param {AdapterErrorDetails} details */
  constructor(details) {
    const { code, area, problem, hint, status, pgCode, secrets = [] } = details;
    if (!Object.prototype.hasOwnProperty.call(ADAPTER_ERROR_CODES, code)) {
      throw new TypeError(`Unknown adapter error code ${code}`);
    }
    const clean = (text, cap) => sanitize(redact(text, secrets), cap);
    const areaText = clean(area ?? 'adapter', 60);
    const hintText = clean(hint ?? ADAPTER_ERROR_CODES[code], 160);
    const statusText = status ? ` (HTTP ${clean(status, 8)}${pgCode ? `, ${clean(pgCode, 12)}` : ''})` : '';
    // The problem gets what is left, so the fix and the anchor always survive the cap.
    const fixed = `${areaText}: ${statusText}. Fix: ${hintText} See SPEC.md#adp-${code}`;
    const problemText = clean(problem ?? ADAPTER_ERROR_CODES[code], Math.max(40, MESSAGE_CAP - fixed.length));
    const message = `${areaText}: ${problemText}${statusText}. Fix: ${hintText} See SPEC.md#adp-${code}`;
    super(sanitize(redact(message, secrets), MESSAGE_CAP));
    this.name = 'AdapterError';
    this.code = code;
    this.area = areaText;
    this.status = typeof status === 'number' ? status : null;
    this.pgCode = pgCode ? clean(pgCode, 12) : null;
    this.hint = hintText;
  }
}

/** True when `error` is an AdapterError with one of the given codes. */
export function isAdapterError(error, ...codes) {
  return error instanceof AdapterError && (codes.length === 0 || codes.includes(error.code));
}
