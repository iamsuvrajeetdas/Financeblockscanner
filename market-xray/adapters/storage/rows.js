// Value constructors for stored rows, and converters between camelCase values
// and the snake_case rows of migrations 001 and 002. Every constructor mirrors the SQL
// checks, throws ContractError with an existing code, and returns a frozen
// value with instants in one canonical form (UTC, milliseconds, 'Z'), so the
// local store and Supabase return identical values. jsonb values are copied
// with jsonb's key order (shorter keys first, then bytewise) for the same reason.
import { ContractError, sanitize } from '../../src/errors.js';
import { checkShape, oneOf, safeInt } from '../../src/validate.js';
import { istDate, istInstant, parseDate, parseInstant } from '../../src/time.js';
import { comparePrice, formatPrice, parsePrice } from '../../src/price.js';
import { deepFreeze } from '../../src/registry.js';
import { AdapterError, redact } from '../errors.js';
import { barFinalAt } from '../../src/bars.js';
import { NSE_TABLES, columnsOf } from './schema.js';

export const CLOSE_CHECKS = Object.freeze(['matches', 'differs', 'unchecked']);
export const PROVENANCES = Object.freeze(['observed', 'synthetic']);
export const SERIES_OUTCOMES = Object.freeze(['ok', 'no_new_session', 'restated', 'error']);
export const LOG_MODES = Object.freeze(['backfill', 'incremental', 'reconcile', 'skip']);
export const LOG_OUTCOMES = Object.freeze(['ok', 'up_to_date', 'no_new_session', 'restated', 'error']);
export const RUN_JOBS = Object.freeze(['daily-bars', 'history']);
export const RUN_STATUSES = Object.freeze(['running', 'ok', 'partial', 'failed', 'abandoned']);
export const RESULT_KINDS = Object.freeze(['comparison', 'counts']);
export const BAR_SOURCE = 'kite-day';
export const BAR_SOURCE_VERSION = 'kite-day-1';
/** Each bar source: its default source version and its finality rule (src/bars.js BAR_FINALITY, eng review D14). */
export const BAR_SOURCES = Object.freeze({
  'kite-day': Object.freeze({ sourceVersion: BAR_SOURCE_VERSION, finality: 'next_day_0800' }),
  'nse-udiff': Object.freeze({ sourceVersion: 'nse-udiff-1', finality: 'close_1530' }),
});
export const MAX_RESULT_BYTES = 262144;
export const MAX_ERROR_MESSAGE = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INSTRUMENT_KEY = /^NSE:EQ:[A-Z0-9&-]{1,40}:EQ$/;
const SYMBOL = /^[A-Z0-9&-]{1,40}$/;
const FINGERPRINT = /^[0-9a-f]{16}$/;
const RULE_TEXT = /^[A-Za-z0-9._-]{1,40}$/;
const SOURCE_VERSION = /^[a-z0-9.-]{1,40}$/;
const ERROR_CODE = /^[a-z_]{1,40}$/;
const UNIVERSE_RULE = /^[a-z0-9:._-]{1,60}$/;
const CONTENT_HASH = /^[0-9a-f]{64}$/;
const INT4_MAX = 2147483647;
const SMALLINT_MAX = 32767;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_JSON_DEPTH = 64;

const fail = (kind, field, code, problem, got, expected, hint) => new ContractError({ kind, field, code, problem, got, expected, hint });

/** The calendar date `n` days after a YYYY-MM-DD date. */
export function addDays(date, n) {
  return istDate(istInstant(date, 12, 0) + n * DAY_MS);
}

/**
 * One canonical instant: UTC with milliseconds and 'Z'. Accepts the strict
 * contract form and PostgREST's timestamptz form ('+00:00', up to 6 fraction
 * digits; digits past milliseconds are dropped, as nothing here writes them).
 */
export function canonicalInstant(text, where = {}) {
  let value = text;
  if (typeof value === 'string') {
    const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(value);
    if (m) {
      const fraction = m[3] ? `.${m[3].slice(0, 3)}` : '';
      let offset = m[4];
      if (offset !== 'Z' && offset.length === 3) offset += ':00';
      else if (offset !== 'Z' && !offset.includes(':')) offset = `${offset.slice(0, 3)}:${offset.slice(3)}`;
      value = `${m[1]}T${m[2]}${fraction}${offset}`;
    }
  }
  return new Date(parseInstant(value, where)).toISOString();
}

function instantField(kind, field, value) {
  return canonicalInstant(value, { kind, field });
}

function dateField(kind, field, value) {
  return parseDate(value, { kind, field });
}

function nullableDate(kind, field, value) {
  return value === undefined || value === null ? null : dateField(kind, field, value);
}

function pattern(kind, field, value, re, expected) {
  if (typeof value !== 'string' || !re.test(value)) throw fail(kind, field, 'bad_type', 'value has the wrong form', value, expected, 'Check the value against migration 001.');
  return value;
}

function intIn(kind, field, value, min, max, code = 'bad_type') {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw fail(kind, field, code, `value is not a whole number from ${min} to ${max}`, value, `an integer in ${min}..${max}`, 'Use a whole number in range.');
  }
  return value;
}

/**
 * A canonical decimal price string that the market_xray.price_text domain accepts.
 * @returns {{ text: string, price: import('../../src/price.js').Price }}
 */
function priceText(kind, field, value, hint = 'Store prices as canonical decimal text such as "686.40".') {
  if (typeof value !== 'string') throw fail(kind, field, 'bad_price', 'price is not a decimal string', value, 'canonical decimal text such as "686.40"', hint);
  const price = parsePrice(value, { kind, field });
  if (formatPrice(price) !== value) throw fail(kind, field, 'bad_price', 'price is not in canonical form', value, formatPrice(price), hint);
  if (value.split('.')[0].length > 12) throw fail(kind, field, 'price_bounds', 'price has more than 12 digits before the dot', value, 'at most 12 integer digits', 'Check the source value.');
  return { text: value, price };
}

function uuid(kind, field, value) {
  return pattern(kind, field, value, UUID, 'a lower-case UUID such as 8c0b1a7e-0000-4000-8000-000000000000');
}

function byteCompare(a, b) {
  return Buffer.byteLength(a) - Buffer.byteLength(b) || Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * Deep-copy plain JSON with jsonb's key order. Undefined members are dropped (as
 * JSON does); functions, symbols, bigints, non-finite numbers, NUL characters
 * (jsonb rejects them), cycles and runaway nesting are refused.
 */
export function jsonCopy(value, kind = 'json', field = 'value') {
  const seen = new Set();
  const copy = (v, path, depth) => {
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw fail(kind, path, 'bad_type', 'number is not finite', String(v), 'a finite number', 'Store finite numbers only.');
      return v;
    }
    if (typeof v === 'string') {
      if (v.includes('\u0000')) throw fail(kind, path, 'bad_type', 'text holds a NUL character, which jsonb refuses', '(text)', 'text without NUL', 'Strip NUL characters.');
      return v;
    }
    if (typeof v !== 'object') throw fail(kind, path, 'bad_type', `${typeof v} is not JSON`, typeof v, 'plain JSON data', 'Store plain JSON only.');
    if (depth > MAX_JSON_DEPTH) throw fail(kind, path, 'bad_type', `value is nested more than ${MAX_JSON_DEPTH} levels deep`, '(object graph)', 'plain JSON data', 'Flatten the value.');
    if (seen.has(v)) throw fail(kind, path, 'bad_type', 'value contains a cycle', '(object graph)', 'plain JSON data', 'Remove the cycle.');
    seen.add(v);
    let out;
    if (Array.isArray(v)) {
      out = [];
      for (let i = 0; i < v.length; i += 1) {
        const item = v[i];
        out.push(item === undefined ? null : copy(item, `${path}[${i}]`, depth + 1));
      }
    } else {
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) throw fail(kind, path, 'bad_type', 'value is not a plain object', '(object)', 'plain JSON data', 'Store plain JSON only.');
      out = {};
      for (const key of Object.keys(v).sort(byteCompare)) {
        const item = v[key];
        if (item === undefined) continue;
        if (key.includes('\u0000')) throw fail(kind, path, 'bad_type', 'a key holds a NUL character', '(key)', 'keys without NUL', 'Strip NUL characters.');
        Object.defineProperty(out, key, { value: copy(item, `${path}.${key}`, depth + 1), enumerable: true, writable: true, configurable: true });
      }
    }
    seen.delete(v);
    return out;
  };
  return copy(value, field, 0);
}

function jsonObject(kind, field, value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw fail(kind, field, 'bad_type', 'value is not a JSON object', value, 'a plain object', 'Pass a plain object.');
  return jsonCopy(value, kind, field);
}

/** Throw bad_type at the first number that is not a safe integer. */
export function assertNoFloats(value, path = 'value', kind = 'CachedResult') {
  const walk = (v, p, depth) => {
    if (typeof v === 'number') {
      if (!Number.isSafeInteger(v)) throw fail(kind, p, 'bad_type', 'number is not a safe integer; store exact decimals as text', v, 'an integer or decimal text', 'Convert the number to integer units or decimal text.');
      return;
    }
    if (typeof v !== 'object' || v === null || depth > MAX_JSON_DEPTH) return;
    if (Array.isArray(v)) v.forEach((item, i) => walk(item, `${p}[${i}]`, depth + 1));
    else for (const key of Object.keys(v)) walk(v[key], `${p}.${key}`, depth + 1);
  };
  walk(value, path, 0);
}

/** Bytes of a value as PostgreSQL prints jsonb (', ' and ': ' separators). */
export function jsonbTextBytes(value) {
  if (Array.isArray(value)) {
    return 2 + value.reduce((n, v) => n + jsonbTextBytes(v), 0) + Math.max(0, value.length - 1) * 2;
  }
  if (typeof value === 'object' && value !== null) {
    const keys = Object.keys(value);
    return 2 + keys.reduce((n, k) => n + Buffer.byteLength(JSON.stringify(k)) + 2 + jsonbTextBytes(value[k]), 0) + Math.max(0, keys.length - 1) * 2;
  }
  return Buffer.byteLength(JSON.stringify(value) ?? 'null');
}

// ---------- StoredBar ----------

const BAR_REQUIRED = Object.freeze(['sessionDate', 'open', 'high', 'low', 'close', 'volume', 'closeCheck', 'revision', 'firstRetrievedAt', 'retrievedAt', 'runId', 'provenance']);
const BAR_OPTIONAL = Object.freeze(['missingInSourceSince']);

/**
 * @typedef {Readonly<{ sessionDate: string, open: string, high: string, low: string, close: string, volume: number,
 *   closeCheck: 'matches'|'differs'|'unchecked', missingInSourceSince: string | null, revision: number,
 *   firstRetrievedAt: string, retrievedAt: string, runId: string, provenance: 'observed'|'synthetic' }>} StoredBar
 */

/**
 * @param {object} input
 * @param {{ priceHint?: string, finality?: string }} [options] finality: the source's rule (BAR_SOURCES); next_day_0800 by default
 * @returns {StoredBar}
 */
export function makeStoredBar(input, { priceHint, finality = BAR_SOURCES['kite-day'].finality } = {}) {
  const kind = 'StoredBar';
  checkShape(kind, input, BAR_REQUIRED, BAR_OPTIONAL);
  const sessionDate = dateField(kind, 'sessionDate', input.sessionDate);
  const open = priceText(kind, 'open', input.open, priceHint);
  const high = priceText(kind, 'high', input.high, priceHint);
  const low = priceText(kind, 'low', input.low, priceHint);
  const close = priceText(kind, 'close', input.close, priceHint);
  for (const [name, side] of [['open', open], ['close', close]]) {
    if (comparePrice(low.price, side.price) > 0 || comparePrice(high.price, side.price) < 0) {
      throw fail(kind, name, 'inverted_range', `${name} lies outside low..high`, `low ${low.text}, ${name} ${side.text}, high ${high.text}`, 'low <= open, close <= high', 'Check the candle.');
    }
  }
  const volume = safeInt(kind, 'volume', input.volume, undefined, { min: 0 });
  const closeCheck = oneOf(kind, 'closeCheck', input.closeCheck, CLOSE_CHECKS);
  const missingInSourceSince = nullableDate(kind, 'missingInSourceSince', input.missingInSourceSince);
  if (missingInSourceSince !== null && missingInSourceSince <= sessionDate) {
    throw fail(kind, 'missingInSourceSince', 'time_order', 'a bar cannot go missing on or before its own session', missingInSourceSince, `a date after ${sessionDate}`, 'Use the date the source stopped returning the bar.');
  }
  const revision = intIn(kind, 'revision', input.revision, 1, INT4_MAX);
  const firstRetrievedAt = instantField(kind, 'firstRetrievedAt', input.firstRetrievedAt);
  const finalFrom = barFinalAt(sessionDate, finality);
  if (Date.parse(firstRetrievedAt) < finalFrom) {
    const when = finality === 'close_1530' ? 'from 15:30 IST on its own session (NSE end-of-day file)' : 'from 08:00 IST on the next calendar day';
    throw fail(kind, 'firstRetrievedAt', 'availability_before_event', `a bar is final only ${when}`, firstRetrievedAt,
      `at or after ${new Date(finalFrom).toISOString()}`, 'Keep only candles retrieved after they became final.');
  }
  const retrievedAt = instantField(kind, 'retrievedAt', input.retrievedAt);
  if (Date.parse(retrievedAt) < Date.parse(firstRetrievedAt)) {
    throw fail(kind, 'retrievedAt', 'time_order', 'retrievedAt is before firstRetrievedAt', retrievedAt, `at or after ${firstRetrievedAt}`, 'Keep the first retrieval time and update only the latest.');
  }
  const runId = uuid(kind, 'runId', input.runId);
  const provenance = oneOf(kind, 'provenance', input.provenance, PROVENANCES);
  return Object.freeze({
    sessionDate, open: open.text, high: high.text, low: low.text, close: close.text, volume, closeCheck, missingInSourceSince,
    revision, firstRetrievedAt, retrievedAt, runId, provenance,
  });
}

// ---------- SeriesState ----------

const SERIES_REQUIRED = Object.freeze(['instrumentKey', 'symbol', 'instrumentToken', 'currentVersion', 'fingerprint', 'firstSession', 'lastSession',
  'fetchedThrough', 'fetchedAt', 'lastRunId', 'lastOutcome', 'provenance']);
const SERIES_OPTIONAL = Object.freeze(['lastReconcileAt']);

/**
 * @typedef {Readonly<{ instrumentKey: string, symbol: string, instrumentToken: number, currentVersion: number, fingerprint: string,
 *   firstSession: string, lastSession: string, fetchedThrough: string, fetchedAt: string, lastReconcileAt: string | null,
 *   lastRunId: string, lastOutcome: 'ok'|'no_new_session'|'restated'|'error', provenance: 'observed'|'synthetic' }>} SeriesState
 */

/** The instrument key of an NSE equity: 'NSE:EQ:<symbol>:EQ'. */
export function equityKey(symbol) {
  return `NSE:EQ:${symbol}:EQ`;
}

/** @returns {SeriesState} */
export function makeSeriesState(input) {
  const kind = 'SeriesState';
  checkShape(kind, input, SERIES_REQUIRED, SERIES_OPTIONAL);
  const instrumentKey = pattern(kind, 'instrumentKey', input.instrumentKey, INSTRUMENT_KEY, "'NSE:EQ:<symbol>:EQ'");
  const symbol = pattern(kind, 'symbol', input.symbol, SYMBOL, 'an NSE symbol of A-Z, 0-9, & and -');
  if (instrumentKey !== equityKey(symbol)) throw fail(kind, 'instrumentKey', 'bad_type', 'instrumentKey does not name the symbol', instrumentKey, equityKey(symbol), 'Build the key from the symbol.');
  const instrumentToken = intIn(kind, 'instrumentToken', input.instrumentToken, 1, Number.MAX_SAFE_INTEGER);
  const currentVersion = intIn(kind, 'currentVersion', input.currentVersion, 1, INT4_MAX);
  const fingerprint = pattern(kind, 'fingerprint', input.fingerprint, FINGERPRINT, '16 lower-case hex characters');
  const firstSession = dateField(kind, 'firstSession', input.firstSession);
  const lastSession = dateField(kind, 'lastSession', input.lastSession);
  const fetchedThrough = dateField(kind, 'fetchedThrough', input.fetchedThrough);
  if (!(firstSession <= lastSession && lastSession <= fetchedThrough)) {
    throw fail(kind, 'lastSession', 'time_order', 'sessions are out of order', `${firstSession} / ${lastSession} / ${fetchedThrough}`, 'firstSession <= lastSession <= fetchedThrough', 'Check the series bounds.');
  }
  const fetchedAt = instantField(kind, 'fetchedAt', input.fetchedAt);
  const lastReconcileAt = input.lastReconcileAt === undefined || input.lastReconcileAt === null ? null : instantField(kind, 'lastReconcileAt', input.lastReconcileAt);
  const lastRunId = uuid(kind, 'lastRunId', input.lastRunId);
  const lastOutcome = oneOf(kind, 'lastOutcome', input.lastOutcome, SERIES_OUTCOMES);
  const provenance = oneOf(kind, 'provenance', input.provenance, PROVENANCES);
  return Object.freeze({ instrumentKey, symbol, instrumentToken, currentVersion, fingerprint, firstSession, lastSession, fetchedThrough, fetchedAt, lastReconcileAt, lastRunId, lastOutcome, provenance });
}

// ---------- FetchLogEntry ----------

const LOG_REQUIRED = Object.freeze(['runId', 'instrumentKey', 'mode', 'outcome', 'startedAt', 'finishedAt']);
const LOG_OPTIONAL = Object.freeze(['requestedFrom', 'requestedTo', 'kiteRequests', 'barsNew', 'barsRestated', 'barsMissingInSource', 'barsDroppedNotFinal',
  'maxPriceScale', 'closeCheck', 'restatement', 'errorCode', 'errorMessage']);

/**
 * One member's line in a run's fetch log. Counts default to 0 and the optional
 * texts to null. errorMessage is redacted, escaped and capped at 300 characters.
 */
export function makeFetchLogEntry(input) {
  const kind = 'FetchLogEntry';
  checkShape(kind, input, LOG_REQUIRED, LOG_OPTIONAL);
  const runId = uuid(kind, 'runId', input.runId);
  const instrumentKey = pattern(kind, 'instrumentKey', input.instrumentKey, INSTRUMENT_KEY, "'NSE:EQ:<symbol>:EQ'");
  const mode = oneOf(kind, 'mode', input.mode, LOG_MODES);
  const outcome = oneOf(kind, 'outcome', input.outcome, LOG_OUTCOMES);
  if ((mode === 'skip') !== (outcome === 'up_to_date')) throw fail(kind, 'outcome', 'bad_enum', 'mode skip goes with outcome up_to_date, and only with it', `${mode} / ${outcome}`, 'skip with up_to_date', 'Log a skipped member as up_to_date.');
  const requestedFrom = nullableDate(kind, 'requestedFrom', input.requestedFrom);
  const requestedTo = nullableDate(kind, 'requestedTo', input.requestedTo);
  if ((mode === 'skip') !== (requestedFrom === null)) throw fail(kind, 'requestedFrom', 'bad_type', 'a skipped member has no requested range, and every other mode has one', requestedFrom, mode === 'skip' ? 'null' : 'a date', 'Set the range only when Kite is asked.');
  if (requestedFrom !== null && (requestedTo === null || requestedFrom > requestedTo)) throw fail(kind, 'requestedTo', 'time_order', 'the requested range is empty or open', `${requestedFrom}..${requestedTo}`, 'requestedFrom <= requestedTo', 'Check the plan.');
  const count = (field, max = INT4_MAX) => intIn(kind, field, input[field] ?? 0, 0, max, 'bad_quantity');
  const kiteRequests = count('kiteRequests', SMALLINT_MAX);
  const barsNew = count('barsNew');
  const barsRestated = count('barsRestated');
  const barsMissingInSource = count('barsMissingInSource');
  const barsDroppedNotFinal = count('barsDroppedNotFinal');
  const maxPriceScale = intIn(kind, 'maxPriceScale', input.maxPriceScale ?? 0, 0, 8);
  const closeCheck = input.closeCheck === undefined || input.closeCheck === null ? null : oneOf(kind, 'closeCheck', input.closeCheck, CLOSE_CHECKS);
  const restatement = input.restatement === undefined || input.restatement === null ? null : jsonObject(kind, 'restatement', input.restatement);
  const errorCode = input.errorCode === undefined || input.errorCode === null ? null : pattern(kind, 'errorCode', input.errorCode, ERROR_CODE, 'a code of a-z and _');
  if ((outcome === 'error') !== (errorCode !== null)) throw fail(kind, 'errorCode', 'bad_type', 'an error outcome needs an error code, and only it has one', errorCode, outcome === 'error' ? 'a code' : 'null', 'Log the error code with outcome error.');
  let errorMessage = null;
  if (input.errorMessage !== undefined && input.errorMessage !== null) {
    if (typeof input.errorMessage !== 'string') throw fail(kind, 'errorMessage', 'bad_type', 'value is not a string', typeof input.errorMessage, 'text', 'Log the error message as text.');
    errorMessage = sanitize(redact(input.errorMessage), MAX_ERROR_MESSAGE);
  }
  const startedAt = instantField(kind, 'startedAt', input.startedAt);
  const finishedAt = instantField(kind, 'finishedAt', input.finishedAt);
  if (Date.parse(finishedAt) < Date.parse(startedAt)) throw fail(kind, 'finishedAt', 'time_order', 'finished before it started', finishedAt, `at or after ${startedAt}`, 'Check the clock reads.');
  return deepFreeze({
    runId, instrumentKey, mode, requestedFrom, requestedTo, kiteRequests, outcome, barsNew, barsRestated, barsMissingInSource, barsDroppedNotFinal,
    maxPriceScale, closeCheck, restatement, errorCode, errorMessage, startedAt, finishedAt,
  });
}

// ---------- UniverseRow ----------

const UNIVERSE_FIELDS = Object.freeze(['snapshotDate', 'universeRule', 'contentHash', 'memberCount', 'document', 'builtAt', 'availableAt', 'provenance']);

/** A sealed daily universe snapshot as stored: one row per date, the document as jsonb. */
export function makeUniverseRow(input) {
  const kind = 'UniverseRow';
  checkShape(kind, input, UNIVERSE_FIELDS);
  const snapshotDate = dateField(kind, 'snapshotDate', input.snapshotDate);
  const universeRule = pattern(kind, 'universeRule', input.universeRule, UNIVERSE_RULE, 'a rule id of a-z, 0-9, :, ., _ and -');
  const contentHash = pattern(kind, 'contentHash', input.contentHash, CONTENT_HASH, '64 lower-case hex characters (SHA-256)');
  const memberCount = intIn(kind, 'memberCount', input.memberCount, 1, INT4_MAX, 'bad_quantity');
  const document = jsonObject(kind, 'document', input.document);
  const builtAt = instantField(kind, 'builtAt', input.builtAt);
  const availableAt = instantField(kind, 'availableAt', input.availableAt);
  if (Date.parse(builtAt) < Date.parse(availableAt)) throw fail(kind, 'builtAt', 'time_order', 'a universe cannot be built before its lists were available', builtAt, `at or after ${availableAt}`, 'Check the build and list times.');
  const provenance = oneOf(kind, 'provenance', input.provenance, PROVENANCES);
  return deepFreeze({ snapshotDate, universeRule, contentHash, memberCount, document, builtAt, availableAt, provenance });
}

// ---------- CachedResult ----------

const RESULT_REQUIRED = Object.freeze(['instrumentKey', 'ruleVersion', 'resultKind', 'asOfDate', 'seriesFingerprint', 'calendarFingerprint', 'cacheKey',
  'engineVersion', 'result', 'computedAt', 'provenance']);
const RESULT_OPTIONAL = Object.freeze(['referenceDate']);

/** A cached history result: integers and text only, at most 256 KiB as jsonb text. */
export function makeCachedResult(input) {
  const kind = 'CachedResult';
  checkShape(kind, input, RESULT_REQUIRED, RESULT_OPTIONAL);
  const instrumentKey = pattern(kind, 'instrumentKey', input.instrumentKey, INSTRUMENT_KEY, "'NSE:EQ:<symbol>:EQ'");
  const ruleVersion = pattern(kind, 'ruleVersion', input.ruleVersion, RULE_TEXT, 'a version of A-Z, a-z, 0-9, ., _ and -');
  const resultKind = oneOf(kind, 'resultKind', input.resultKind, RESULT_KINDS);
  const asOfDate = dateField(kind, 'asOfDate', input.asOfDate);
  const referenceDate = nullableDate(kind, 'referenceDate', input.referenceDate);
  if (referenceDate !== null && referenceDate > asOfDate) throw fail(kind, 'referenceDate', 'time_order', 'the reference session is after the as-of date', referenceDate, `on or before ${asOfDate}`, 'Check the dates.');
  const seriesFingerprint = pattern(kind, 'seriesFingerprint', input.seriesFingerprint, FINGERPRINT, '16 lower-case hex characters');
  const calendarFingerprint = pattern(kind, 'calendarFingerprint', input.calendarFingerprint, FINGERPRINT, '16 lower-case hex characters');
  const cacheKey = input.cacheKey;
  if (typeof cacheKey !== 'string' || cacheKey.length === 0 || cacheKey.length > 300 || sanitize(cacheKey, 300) !== cacheKey) {
    throw fail(kind, 'cacheKey', 'unsafe_text', 'cache key is empty, longer than 300 characters or has control characters', cacheKey, 'printable text of 1 to 300 characters', 'Build the key with historyCacheKey.');
  }
  const engineVersion = pattern(kind, 'engineVersion', input.engineVersion, RULE_TEXT, 'a version of A-Z, a-z, 0-9, ., _ and -');
  const result = jsonObject(kind, 'result', input.result);
  assertNoFloats(result, 'result', kind);
  const bytes = jsonbTextBytes(result);
  if (bytes > MAX_RESULT_BYTES) throw fail(kind, 'result', 'unsafe_text', `result is ${bytes} bytes as jsonb text`, bytes, `at most ${MAX_RESULT_BYTES} bytes`, 'Store a smaller result.');
  const computedAt = instantField(kind, 'computedAt', input.computedAt);
  const provenance = oneOf(kind, 'provenance', input.provenance, PROVENANCES);
  return deepFreeze({ instrumentKey, ruleVersion, resultKind, asOfDate, referenceDate, seriesFingerprint, calendarFingerprint, cacheKey, engineVersion, result, computedAt, provenance });
}

// ---------- CallSeal ----------

const RULE_SET_ID = /^rs-[0-9a-f]{12}$/;

/** A rule set id: 'rs-' and the first 12 hex characters of its constants hash. */
export function checkRuleSetId(value, kind = 'Store') {
  return pattern(kind, 'ruleSetId', value, RULE_SET_ID, "'rs-' and 12 lower-case hex characters");
}

/**
 * One write-once call seal: the canonical seal text exactly as hashed, its SHA-256 and the
 * previous seal's hash. insertedAt is set by the store when the seal is written. cutoffAt, NSE
 * chain only (eng review D9, D21), is 08:45 IST on a day 1 to 7 days after the data day; no seal
 * is stored after it.
 */
export function makeSeal(input) {
  const kind = 'CallSeal';
  checkShape(kind, input, ['ruleSetId', 'dataDate', 'sealJson', 'hash', 'prevHash', 'sealedAt'], ['insertedAt', 'cutoffAt']);
  if (typeof input.sealJson !== 'string' || !input.sealJson.startsWith('{')) {
    throw fail(kind, 'sealJson', 'bad_type', 'seal is not the text of a JSON object', typeof input.sealJson, 'canonical JSON text', 'Store the exact text the hash was computed over.');
  }
  const hex = '64 lower-case hex characters (SHA-256)';
  return deepFreeze({
    ruleSetId: checkRuleSetId(input.ruleSetId, kind), dataDate: dateField(kind, 'dataDate', input.dataDate), sealJson: input.sealJson,
    hash: pattern(kind, 'hash', input.hash, CONTENT_HASH, hex), prevHash: pattern(kind, 'prevHash', input.prevHash, CONTENT_HASH, hex),
    sealedAt: instantField(kind, 'sealedAt', input.sealedAt),
    insertedAt: input.insertedAt === undefined || input.insertedAt === null ? null : instantField(kind, 'insertedAt', input.insertedAt),
    ...(input.cutoffAt === undefined ? {} : { cutoffAt: sealCutoff(kind, input.cutoffAt, input.dataDate) }),
  });
}

/** The cutoff check of migration 003's trigger (D21): 08:45 IST, 1 to 7 days after the data day. */
function sealCutoff(kind, value, dataDate) {
  const cutoff = instantField(kind, 'cutoffAt', value);
  const ms = Date.parse(cutoff);
  const day = istDate(ms);
  if (istInstant(day, 8, 45) !== ms || day <= dataDate || day > addDays(dataDate, 7)) {
    throw fail(kind, 'cutoffAt', 'time_order', 'the cutoff is not 08:45 IST on a day 1 to 7 days after the data day', cutoff,
      `08:45 IST between ${addDays(dataDate, 1)} and ${addDays(dataDate, 7)}`, 'Compute it from the calendar: 08:45 IST of the session after the data day.');
  }
  return cutoff;
}

/** A seal as a call_seals row, without inserted_at, which the database sets. */
export function sealToRow(input) {
  const s = makeSeal(input);
  return { rule_set_id: s.ruleSetId, data_date: s.dataDate, seal_json: s.sealJson, hash: s.hash, prev_hash: s.prevHash, sealed_at: s.sealedAt,
    ...(s.cutoffAt === undefined ? {} : { cutoff_at: s.cutoffAt }) };
}

export function rowToSeal(row) {
  const kind = 'CallSeal';
  checkShape(kind, row, Object.hasOwn(row ?? {}, 'cutoff_at') ? NSE_TABLES.call_seals.columns : columnsOf('call_seals'));
  return makeSeal({
    ruleSetId: row.rule_set_id, dataDate: row.data_date, sealJson: row.seal_json, hash: row.hash, prevHash: row.prev_hash,
    sealedAt: canonicalInstant(row.sealed_at, { kind, field: 'sealed_at' }), insertedAt: canonicalInstant(row.inserted_at, { kind, field: 'inserted_at' }),
    ...(Object.hasOwn(row, 'cutoff_at') ? { cutoffAt: canonicalInstant(row.cutoff_at, { kind, field: 'cutoff_at' }) } : {}),
  });
}

// ---------- JobStep (NSE chain, migration 003) ----------

export const JOB_STEP_JOBS = Object.freeze(['daily', 'heartbeat']);
const JOB_STEP = /^[a-z-]{1,20}$/;
const JOB_STEP_DETAIL_BYTES = 4096;

/** One done step of the daily job, or a calendar day's heartbeat: write-once, keyed by (job, day, step). */
export function makeJobStep(input) {
  const kind = 'JobStep';
  checkShape(kind, input, ['job', 'day', 'step', 'detail'], ['doneAt']);
  const job = oneOf(kind, 'job', input.job, JOB_STEP_JOBS);
  const day = dateField(kind, 'day', input.day);
  const step = pattern(kind, 'step', input.step, JOB_STEP, 'a step of a-z and -, at most 20 characters');
  const detail = jsonObject(kind, 'detail', input.detail);
  if (Buffer.byteLength(JSON.stringify(detail)) > JOB_STEP_DETAIL_BYTES) {
    throw fail(kind, 'detail', 'bad_quantity', `detail is over ${JOB_STEP_DETAIL_BYTES} bytes`, Buffer.byteLength(JSON.stringify(detail)), `at most ${JOB_STEP_DETAIL_BYTES}`, 'Record counts and the few names that matter.');
  }
  return deepFreeze({ job, day, step, detail, ...(input.doneAt === undefined ? {} : { doneAt: instantField(kind, 'doneAt', input.doneAt) }) });
}

export const jobStepToRow = (s) => ({ job: s.job, day: s.day, step: s.step, detail: s.detail });
export const rowToJobStep = (row) => makeJobStep({ job: row.job, day: row.day, step: row.step, detail: row.detail, doneAt: canonicalInstant(row.done_at, { kind: 'JobStep', field: 'done_at' }) });

export function stepAlreadyDone(s) {
  return new AdapterError({ code: 'already_sealed', area: 'storage', problem: `job step ${s.job} ${s.day} ${s.step} is already recorded`,
    hint: 'A job step is write-once; the daily job skips steps already done.' });
}

/** job_steps exists on the NSE chain only (migration 003). */
export function noJobSteps() {
  return new TypeError('job_steps exist on the NSE chain only (migration 003)');
}

/** purgeAll on the NSE chain: the job has no delete grant there (D11); the owner deletes in the SQL editor. */
export function purgeRefused() {
  return new AdapterError({ code: 'permission_denied', area: 'storage purge', problem: 'the NSE chain (market_xray_nse) is never purged by code',
    hint: 'Delete in the Supabase SQL editor yourself, or drop it with storage/migrations/903_drop_nse.sql.' });
}

/** The refusal of a seal stored after its cutoff (migration 003's trigger raises the same words). */
export function missedCutoff(dataDate, cutoffAt) {
  return new AdapterError({ code: 'missed_cutoff', area: 'storage', problem: `Data day ${dataDate} missed the cutoff ${cutoffAt}`,
    hint: 'Nothing is sealed after the cutoff; the day stays unsealed and the job alerts.' });
}

export function alreadySealed(ruleSetId, dataDate) {
  return new AdapterError({
    code: 'already_sealed', area: 'storage', problem: `rule set ${ruleSetId} already has a seal for ${dataDate}, or one on the same previous hash`,
    hint: 'A seal is write-once; npm run scan prints the stored one.',
  });
}

// ---------- Runs ----------

const RUN_REQUIRED = Object.freeze(['runId', 'job', 'status', 'startedAt', 'leaseUntil', 'sourceVersion']);
const RUN_OPTIONAL = Object.freeze(['finishedAt', 'args', 'counts', 'errorCode']);

/** One row of the run log (fetch_runs). */
export function makeRun(input) {
  const kind = 'Run';
  checkShape(kind, input, RUN_REQUIRED, RUN_OPTIONAL);
  const runId = uuid(kind, 'runId', input.runId);
  const job = oneOf(kind, 'job', input.job, RUN_JOBS);
  const status = oneOf(kind, 'status', input.status, RUN_STATUSES);
  const startedAt = instantField(kind, 'startedAt', input.startedAt);
  const leaseUntil = instantField(kind, 'leaseUntil', input.leaseUntil);
  if (Date.parse(leaseUntil) <= Date.parse(startedAt)) throw fail(kind, 'leaseUntil', 'time_order', 'the lease ends before the run starts', leaseUntil, `after ${startedAt}`, 'Give the run a lease in the future.');
  const finishedAt = input.finishedAt === undefined || input.finishedAt === null ? null : instantField(kind, 'finishedAt', input.finishedAt);
  if ((status === 'running') !== (finishedAt === null)) throw fail(kind, 'finishedAt', 'time_order', 'a running run has no finish time, and every other run has one', finishedAt, status === 'running' ? 'null' : 'an instant', 'Set finishedAt when the run ends.');
  if (finishedAt !== null && Date.parse(finishedAt) < Date.parse(startedAt)) throw fail(kind, 'finishedAt', 'time_order', 'finished before it started', finishedAt, `at or after ${startedAt}`, 'Check the clock reads.');
  const sourceVersion = pattern(kind, 'sourceVersion', input.sourceVersion, SOURCE_VERSION, 'a version of a-z, 0-9, . and -');
  const args = jsonObject(kind, 'args', input.args ?? {});
  const counts = jsonObject(kind, 'counts', input.counts ?? {});
  const errorCode = input.errorCode === undefined || input.errorCode === null ? null : pattern(kind, 'errorCode', input.errorCode, ERROR_CODE, 'a code of a-z and _');
  return deepFreeze({ runId, job, status, startedAt, leaseUntil, finishedAt, sourceVersion, args, counts, errorCode });
}

// ---------- Converters ----------

function rowShape(kind, table, row) {
  checkShape(kind, row, columnsOf(table));
  return row;
}

/** A stored bar as a daily_bars row of one series version. */
export function barToRow(key, version, bar, { source = BAR_SOURCE, sourceVersion } = {}) {
  pattern('StoredBar', 'instrumentKey', key, INSTRUMENT_KEY, "'NSE:EQ:<symbol>:EQ'");
  intIn('StoredBar', 'seriesVersion', version, 1, INT4_MAX);
  if (!Object.hasOwn(BAR_SOURCES, source)) {
    throw fail('StoredBar', 'source', 'bad_enum', 'unknown bar source', source, Object.keys(BAR_SOURCES).join(' or '), 'Use the store\'s own source.');
  }
  sourceVersion ??= BAR_SOURCES[source].sourceVersion;
  pattern('StoredBar', 'sourceVersion', sourceVersion, SOURCE_VERSION, 'a version of a-z, 0-9, . and -');
  const b = makeStoredBar(bar, { finality: BAR_SOURCES[source].finality });
  return {
    instrument_key: key, series_version: version, session_date: b.sessionDate, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume,
    close_check: b.closeCheck, missing_in_source_since: b.missingInSourceSince, source, source_version: sourceVersion,
    first_retrieved_at: b.firstRetrievedAt, retrieved_at: b.retrievedAt, revision: b.revision, run_id: b.runId, provenance: b.provenance,
  };
}

/** A daily_bars row as a StoredBar. Price columns must arrive as JSON strings. */
export function rowToBar(row) {
  const kind = 'StoredBar';
  rowShape(kind, 'daily_bars', row);
  for (const column of ['open', 'high', 'low', 'close']) {
    if (typeof row[column] !== 'string') {
      throw fail(kind, column, 'bad_price', 'a price column did not arrive as text', row[column], 'a JSON string such as "686.40"', 'price columns are text');
    }
  }
  if (!Object.hasOwn(BAR_SOURCES, row.source)) throw fail(kind, 'source', 'bad_enum', 'unknown bar source', row.source, Object.keys(BAR_SOURCES).join(' or '), 'Check the stored row.');
  return makeStoredBar({
    sessionDate: row.session_date, open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume,
    closeCheck: row.close_check, missingInSourceSince: row.missing_in_source_since, revision: row.revision,
    firstRetrievedAt: canonicalInstant(row.first_retrieved_at, { kind, field: 'first_retrieved_at' }),
    retrievedAt: canonicalInstant(row.retrieved_at, { kind, field: 'retrieved_at' }), runId: row.run_id, provenance: row.provenance,
  }, { priceHint: 'price columns are text', finality: BAR_SOURCES[row.source].finality });
}

export function seriesToRow(state) {
  const s = makeSeriesState(state);
  return {
    instrument_key: s.instrumentKey, symbol: s.symbol, instrument_token: s.instrumentToken, current_version: s.currentVersion, fingerprint: s.fingerprint,
    first_session: s.firstSession, last_session: s.lastSession, fetched_through: s.fetchedThrough, fetched_at: s.fetchedAt,
    last_reconcile_at: s.lastReconcileAt, last_run_id: s.lastRunId, last_outcome: s.lastOutcome, provenance: s.provenance,
  };
}

export function rowToSeries(row) {
  const kind = 'SeriesState';
  rowShape(kind, 'bar_series', row);
  return makeSeriesState({
    instrumentKey: row.instrument_key, symbol: row.symbol, instrumentToken: row.instrument_token, currentVersion: row.current_version,
    fingerprint: row.fingerprint, firstSession: row.first_session, lastSession: row.last_session, fetchedThrough: row.fetched_through,
    fetchedAt: canonicalInstant(row.fetched_at, { kind, field: 'fetched_at' }),
    lastReconcileAt: row.last_reconcile_at === null ? null : canonicalInstant(row.last_reconcile_at, { kind, field: 'last_reconcile_at' }),
    lastRunId: row.last_run_id, lastOutcome: row.last_outcome, provenance: row.provenance,
  });
}

export function logToRow(entry) {
  const e = makeFetchLogEntry(entry);
  return {
    run_id: e.runId, instrument_key: e.instrumentKey, mode: e.mode, requested_from: e.requestedFrom, requested_to: e.requestedTo,
    kite_requests: e.kiteRequests, outcome: e.outcome, bars_new: e.barsNew, bars_restated: e.barsRestated,
    bars_missing_in_source: e.barsMissingInSource, bars_dropped_not_final: e.barsDroppedNotFinal, max_price_scale: e.maxPriceScale,
    close_check: e.closeCheck, restatement: e.restatement === null ? null : jsonCopy(e.restatement), error_code: e.errorCode,
    error_message: e.errorMessage, started_at: e.startedAt, finished_at: e.finishedAt,
  };
}

export function rowToLog(row) {
  const kind = 'FetchLogEntry';
  rowShape(kind, 'fetch_log', row);
  return makeFetchLogEntry({
    runId: row.run_id, instrumentKey: row.instrument_key, mode: row.mode, requestedFrom: row.requested_from, requestedTo: row.requested_to,
    kiteRequests: row.kite_requests, outcome: row.outcome, barsNew: row.bars_new, barsRestated: row.bars_restated,
    barsMissingInSource: row.bars_missing_in_source, barsDroppedNotFinal: row.bars_dropped_not_final, maxPriceScale: row.max_price_scale,
    closeCheck: row.close_check, restatement: row.restatement, errorCode: row.error_code, errorMessage: row.error_message,
    startedAt: canonicalInstant(row.started_at, { kind, field: 'started_at' }), finishedAt: canonicalInstant(row.finished_at, { kind, field: 'finished_at' }),
  });
}

export function universeToRow(input) {
  const u = makeUniverseRow(input);
  return {
    snapshot_date: u.snapshotDate, universe_rule: u.universeRule, content_hash: u.contentHash, member_count: u.memberCount,
    document: jsonCopy(u.document), built_at: u.builtAt, available_at: u.availableAt, provenance: u.provenance,
  };
}

export function rowToUniverse(row) {
  const kind = 'UniverseRow';
  rowShape(kind, 'universe_snapshots', row);
  return makeUniverseRow({
    snapshotDate: row.snapshot_date, universeRule: row.universe_rule, contentHash: row.content_hash, memberCount: row.member_count,
    document: row.document, builtAt: canonicalInstant(row.built_at, { kind, field: 'built_at' }),
    availableAt: canonicalInstant(row.available_at, { kind, field: 'available_at' }), provenance: row.provenance,
  });
}

export function resultToRow(input) {
  const r = makeCachedResult(input);
  return {
    instrument_key: r.instrumentKey, rule_version: r.ruleVersion, result_kind: r.resultKind, as_of_date: r.asOfDate, reference_date: r.referenceDate,
    series_fingerprint: r.seriesFingerprint, calendar_fingerprint: r.calendarFingerprint, cache_key: r.cacheKey, engine_version: r.engineVersion,
    result: jsonCopy(r.result), computed_at: r.computedAt, provenance: r.provenance,
  };
}

export function rowToResult(row) {
  const kind = 'CachedResult';
  rowShape(kind, 'computed_results', row);
  return makeCachedResult({
    instrumentKey: row.instrument_key, ruleVersion: row.rule_version, resultKind: row.result_kind, asOfDate: row.as_of_date,
    referenceDate: row.reference_date, seriesFingerprint: row.series_fingerprint, calendarFingerprint: row.calendar_fingerprint,
    cacheKey: row.cache_key, engineVersion: row.engine_version, result: row.result,
    computedAt: canonicalInstant(row.computed_at, { kind, field: 'computed_at' }), provenance: row.provenance,
  });
}

export function runToRow(input) {
  const r = makeRun(input);
  return {
    run_id: r.runId, job: r.job, status: r.status, started_at: r.startedAt, lease_until: r.leaseUntil, finished_at: r.finishedAt,
    source_version: r.sourceVersion, args: jsonCopy(r.args), counts: jsonCopy(r.counts), error_code: r.errorCode,
  };
}

export function rowToRun(row) {
  const kind = 'Run';
  rowShape(kind, 'fetch_runs', row);
  return makeRun({
    runId: row.run_id, job: row.job, status: row.status, startedAt: canonicalInstant(row.started_at, { kind, field: 'started_at' }),
    leaseUntil: canonicalInstant(row.lease_until, { kind, field: 'lease_until' }),
    finishedAt: row.finished_at === null ? null : canonicalInstant(row.finished_at, { kind, field: 'finished_at' }),
    sourceVersion: row.source_version, args: row.args, counts: row.counts, errorCode: row.error_code,
  });
}

// ---------- Store helpers shared by the local and Supabase stores ----------

/** An instant given as epoch milliseconds or text, in canonical form. */
export function toInstant(value, kind = 'Store', field = 'instant') {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  return canonicalInstant(value, { kind, field });
}

/** A prune cut-off for runs: a date means 00:00 IST that day; an instant is used as is. */
export function cutoffInstant(value, field) {
  if (typeof value === 'string' && value.length === 10) return new Date(istInstant(parseDate(value, { kind: 'Store', field }), 0, 0)).toISOString();
  return toInstant(value, 'Store', field);
}

/** True when a value is an NSE equity instrument key ('NSE:EQ:<symbol>:EQ'). */
export function isInstrumentKey(value) {
  return typeof value === 'string' && INSTRUMENT_KEY.test(value);
}

export function checkInstrumentKey(key, field = 'instrumentKey') {
  return pattern('Store', field, key, INSTRUMENT_KEY, "'NSE:EQ:<symbol>:EQ'");
}

/**
 * The key of a cached result, checked before any read so both stores refuse a
 * bad key with the same ContractError: bad_type for the instrument key or rule
 * version, bad_enum for the result kind.
 */
export function checkResultKey({ instrumentKey, ruleVersion, resultKind } = /** @type {any} */ ({})) {
  return {
    instrumentKey: checkInstrumentKey(instrumentKey),
    ruleVersion: pattern('Store', 'ruleVersion', ruleVersion, RULE_TEXT, 'a version of A-Z, a-z, 0-9, ., _ and -'),
    resultKind: oneOf('Store', 'resultKind', resultKind, RESULT_KINDS),
  };
}

/** The error both stores throw for a fetch log entry whose run is not in the run log. */
export function unknownRun(runId) {
  return new TypeError(`fetch log entry for run ${runId}, which is not in the run log; call beginRun first`);
}

export function checkVersion(version, field = 'version') {
  return intIn('Store', field, version, 1, INT4_MAX);
}

export function checkInclude(include) {
  return oneOf('Store', 'include', include, ['usable', 'all']);
}

/** Bars as StoredBar values, refusing two bars for one session. */
export function storedBars(bars, { source = BAR_SOURCE } = {}) {
  if (!Array.isArray(bars)) throw new TypeError('bars must be an array of StoredBar values');
  const list = bars.map((bar) => makeStoredBar(bar, { finality: BAR_SOURCES[source].finality }));
  const seen = new Set();
  for (const bar of list) {
    if (seen.has(bar.sessionDate)) throw new TypeError(`two bars share session ${bar.sessionDate}`);
    seen.add(bar.sessionDate);
  }
  return list;
}

/**
 * markBars updates as [{sessionDate, values}] with snake_case column values, one
 * per session date. Each update sets closeCheck, missingInSourceSince or both.
 * Updates that repeat a date are merged in order (a later value of a field wins),
 * so both stores count each date once.
 */
export function markUpdates(updates) {
  if (!Array.isArray(updates)) throw new TypeError('updates must be an array');
  const merged = new Map();
  for (const u of updates.map(markUpdate)) {
    const earlier = merged.get(u.sessionDate)?.values ?? {};
    merged.set(u.sessionDate, { sessionDate: u.sessionDate, values: { ...earlier, ...u.values } });
  }
  return [...merged.values()];
}

/** One checked markBars update. */
function markUpdate(u, i) {
  const kind = 'StoredBar';
  checkShape(kind, u, ['sessionDate'], ['closeCheck', 'missingInSourceSince']);
  const sessionDate = dateField(kind, `updates[${i}].sessionDate`, u.sessionDate);
  const values = {};
  if (u.closeCheck !== undefined) values.close_check = oneOf(kind, `updates[${i}].closeCheck`, u.closeCheck, CLOSE_CHECKS);
  if (u.missingInSourceSince !== undefined) {
    const since = nullableDate(kind, `updates[${i}].missingInSourceSince`, u.missingInSourceSince);
    if (since !== null && since <= sessionDate) {
      throw fail(kind, `updates[${i}].missingInSourceSince`, 'time_order', 'a bar cannot go missing on or before its own session', since, `a date after ${sessionDate}`, 'Use the date the source stopped returning the bar.');
    }
    values.missing_in_source_since = since;
  }
  if (Object.keys(values).length === 0) throw new TypeError(`updates[${i}] sets neither closeCheck nor missingInSourceSince`);
  return { sessionDate, values };
}

/** The fields of a finishRun call, checked. */
export function finishFields({ finishedAt, status, counts = {}, errorCode = null }, nowMs) {
  const kind = 'Run';
  return {
    status: oneOf(kind, 'status', status, ['ok', 'partial', 'failed']),
    finishedAt: finishedAt === undefined ? new Date(nowMs).toISOString() : toInstant(finishedAt, kind, 'finishedAt'),
    counts: jsonObject(kind, 'counts', counts),
    errorCode: errorCode === null ? null : pattern(kind, 'errorCode', errorCode, ERROR_CODE, 'a code of a-z and _'),
  };
}

/** The lease a run gets when beginRun names none: 30 minutes from now. */
export const DEFAULT_LEASE_MS = 30 * 60 * 1000;
/** The source version a run gets when beginRun names none, per job. */
export const DEFAULT_SOURCE_VERSIONS = Object.freeze({ 'daily-bars': 'daily-bars-1', history: 'history-1' });

/**
 * A beginRun call as a running Run. Missing runId and startedAt default to a
 * new UUID and now, a missing leaseUntil to now + 30 minutes, and a missing
 * sourceVersion to the job's default ('daily-bars-1' or 'history-1'), so
 * beginRun({job:'history'}) works on both stores.
 */
export function runningRun({ runId, job, startedAt, leaseUntil, sourceVersion, args = {} } = /** @type {any} */ ({}), nowMs, newId) {
  const knownJob = typeof job === 'string' && Object.hasOwn(DEFAULT_SOURCE_VERSIONS, job);
  if (job !== undefined && !knownJob) oneOf('Run', 'job', job, RUN_JOBS);
  return makeRun({
    runId: runId ?? newId(), job, status: 'running', startedAt: toInstant(startedAt ?? nowMs, 'Run', 'startedAt'),
    leaseUntil: toInstant(leaseUntil ?? nowMs + DEFAULT_LEASE_MS, 'Run', 'leaseUntil'),
    sourceVersion: sourceVersion ?? (knownJob ? DEFAULT_SOURCE_VERSIONS[job] : undefined), args,
  });
}

/** True when two universe rows hold the same content and metadata. */
export function sameUniverse(a, b) {
  return a.universeRule === b.universeRule && a.contentHash === b.contentHash && a.memberCount === b.memberCount && a.builtAt === b.builtAt
    && a.availableAt === b.availableAt && a.provenance === b.provenance && JSON.stringify(a.document) === JSON.stringify(b.document);
}

export function seriesConflict(problem) {
  return new AdapterError({ code: 'series_conflict', area: 'storage', problem, hint: 'Read the stored series again and write the next version; another write may have happened.' });
}

export function storeLocked(job, holder) {
  return new AdapterError({
    code: 'store_locked', area: 'storage', problem: `another ${job} run holds the lock (started ${holder.startedAt}, lease until ${holder.leaseUntil})`,
    hint: 'Wait for it to finish or for its lease to end, then run again.',
  });
}

export function duplicateSnapshot(date) {
  return new AdapterError({
    code: 'duplicate_snapshot', area: 'storage', problem: `the universe snapshot for ${date} is already stored with different content`,
    hint: 'A sealed snapshot never changes; check the instrument lists for that date.',
  });
}

/** storage_sizes rows as { databaseBytes, schemaBytes, tables }. */
export function summarizeSizes(rows) {
  if (!Array.isArray(rows)) return null;
  const tables = {};
  let databaseBytes = null;
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    const bytes = Number(row.total_bytes);
    if (!Number.isFinite(bytes)) continue;
    if (row.object_name === 'database') databaseBytes = bytes; else tables[String(row.object_name)] = bytes;
  }
  return { databaseBytes, schemaBytes: Object.values(tables).reduce((a, b) => a + b, 0), tables };
}
