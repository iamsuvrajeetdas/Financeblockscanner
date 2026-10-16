// Kite day candles and the /quote/ohlc close check, read-only. Every request goes
// through kiteGet, spaced by a pacer and retried on 429 and 5xx as documented. A
// float becomes the exact decimal of its shortest round-trip text (decimalFromFloat,
// never rounded), and a candle is kept only when it is final (dated at or before the
// run's endDate). Nothing here prints the API key or the access token, and oi and
// continuous are never sent: a stock has no continuous series in this contract.
import { ContractError } from '../../src/errors.js';
import { comparePrice, toPrice } from '../../src/price.js';
import { istDate, parseDate, parseInstant } from '../../src/time.js';
import { addDays } from '../../src/exact.js';
import { decimalFromFloat, MAX_BAR_SCALE } from '../../src/bars.js';
import { HISTORY_ERROR_CODES } from '../../src/history-codes.js';
import { AdapterError } from '../errors.js';
import { kiteGet } from './session.js';

/** Historical candles: about 3 requests a second at most, 1,800-day chunks (2,000 is reported), 4 attempts. */
export const KITE_HIST_LIMITS = Object.freeze({ minIntervalMs: 340, dayChunkDays: 1800, maxAttempts: 4, backoffMs: Object.freeze([1000, 2000, 4000]) });
/** /quote/ohlc: at most 1,000 instruments a request and about one request a second. */
export const QUOTE_OHLC_LIMITS = Object.freeze({ maxKeys: 1000, minIntervalMs: 1100 });

const CANDLE_TIME = /^([0-9]{4}-[0-9]{2}-[0-9]{2})T00:00:00\+0530$/;
const PENDING_CODE = /^Unknown error code ([a-z_]+)$/;
const AREA_HISTORICAL = 'Kite historical candles';
const AREA_OHLC = 'Kite quote ohlc';

const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The path of one day-candle request; the + signs are Kite's documented separator between date and time. */
export function historicalDayPath(token, from, to) {
  if (!Number.isSafeInteger(token) || token < 1) throw new TypeError('the instrument token must be a positive whole number');
  parseDate(from, { kind: 'historicalDayPath', field: 'from' });
  parseDate(to, { kind: 'historicalDayPath', field: 'to' });
  return `/instruments/historical/${token}/day?from=${from}+00:00:00&to=${to}+23:59:59`;
}

/**
 * Contiguous, inclusive, non-overlapping chunks of at most maxDays calendar days
 * covering from..to. An empty range (from after to) has no chunks.
 * @returns {{ from: string, to: string }[]}
 */
export function dayChunks(from, to, maxDays = KITE_HIST_LIMITS.dayChunkDays) {
  parseDate(from, { kind: 'dayChunks', field: 'from' });
  parseDate(to, { kind: 'dayChunks', field: 'to' });
  if (!Number.isSafeInteger(maxDays) || maxDays < 1) throw new TypeError('maxDays must be a whole number of at least 1');
  const out = [];
  for (let start = from; start <= to;) {
    const last = addDays(start, maxDays - 1);
    const end = last < to ? last : to;
    out.push(Object.freeze({ from: start, to: end }));
    start = addDays(end, 1);
  }
  return out;
}

/**
 * Space requests at least minIntervalMs apart, measured between request starts.
 * @param {{ minIntervalMs: number, now?: () => number, sleep?: (ms: number) => Promise<unknown> }} options
 */
export function makePacer({ minIntervalMs, now = Date.now, sleep = defaultSleep }) {
  if (!Number.isSafeInteger(minIntervalMs) || minIntervalMs < 0) throw new TypeError('minIntervalMs must be a whole number of at least 0');
  let last = null;
  return Object.freeze({
    async wait() {
      if (last !== null) {
        const gap = now() - last;
        if (gap < minIntervalMs) await sleep(minIntervalMs - gap);
      }
      last = now();
    },
  });
}

/**
 * The AdapterError for a Kite error answer. 403 with TokenException is an ended
 * session; any other 403 a missing permission; 400 or InputException a refused
 * parameter; anything else http_error.
 * @param {number} status
 * @param {any} body the parsed JSON body, or null
 */
export function kiteErrorFor(status, body) {
  const type = body && typeof body === 'object' && typeof body.error_type === 'string' ? body.error_type : null;
  const message = body && typeof body === 'object' && typeof body.message === 'string' ? body.message : null;
  const problem = `Kite refused the request${type ? ` (${type})` : ''}${message ? `: ${message}` : ''}`;
  if (status === 403 && type === 'TokenException') {
    return new AdapterError({ code: 'kite_session', area: 'Kite API', problem, status, hint: 'Log in again yourself with npm run kite:login (Kite sessions end at 06:00 IST), then run again.' });
  }
  if (status === 403) {
    return new AdapterError({ code: 'kite_permission', area: 'Kite API', problem, status, hint: 'Check that the Kite Connect app and its subscription allow this request.' });
  }
  if (status === 400 || type === 'InputException') {
    return new AdapterError({ code: 'kite_rejected', area: 'Kite API', problem, status, hint: 'Check the instrument token and the date range.' });
  }
  return new AdapterError({ code: 'http_error', area: 'Kite API', problem, status });
}

async function readJson(res) {
  try { return await res.json(); } catch { return null; }
}

/**
 * One paced GET with Kite's retry rule: 429 and 5xx are retried after 1 s, 2 s and
 * 4 s when `retry` is true, then retry_exhausted. A request that cannot reach
 * Kite is network_error and is not retried (the rerun resumes it).
 */
async function kiteJson(path, { auth, fetchImpl, pacer, sleep, retry, area }) {
  const secrets = [auth.accessToken, auth.apiKey];
  for (let attempt = 1; ; attempt += 1) {
    await pacer.wait();
    let res;
    try {
      res = await kiteGet(path, { apiKey: auth.apiKey, accessToken: auth.accessToken, fetchImpl });
    } catch (error) {
      throw new AdapterError({ code: 'network_error', area, problem: `Kite could not be reached (${error instanceof Error ? error.message : String(error)})`, secrets });
    }
    const body = await readJson(res);
    if (res.status === 429 || res.status >= 500) {
      if (retry && attempt < KITE_HIST_LIMITS.maxAttempts) {
        await sleep(KITE_HIST_LIMITS.backoffMs[attempt - 1]);
        continue;
      }
      if (retry) {
        throw new AdapterError({ code: 'retry_exhausted', area, problem: `Kite answered HTTP ${res.status} to ${attempt} attempts`, status: res.status,
          hint: 'Kite is rate limiting or failing; run again later, and the run resumes where it stopped.' });
      }
    }
    if (!res.ok) throw kiteErrorFor(res.status, body);
    return body;
  }
}

/**
 * Day candles for one instrument over from..to: one request per chunk of at most
 * 1,800 days, paced and retried. Returns the raw candles, the number of requests
 * that succeeded and the instant of the last answer.
 * @param {{ token: number, from: string, to: string, auth: { apiKey: string, accessToken: string }, fetchImpl?: typeof fetch,
 *   pacer: { wait: () => Promise<void> }, sleep?: (ms: number) => Promise<unknown>, now?: () => number }} args
 */
export async function fetchDayCandles({ token, from, to, auth, fetchImpl = globalThis.fetch, pacer, sleep = defaultSleep, now = Date.now }) {
  const candles = [];
  let requests = 0;
  for (const chunk of dayChunks(from, to, KITE_HIST_LIMITS.dayChunkDays)) {
    const body = await kiteJson(historicalDayPath(token, chunk.from, chunk.to), { auth, fetchImpl, pacer, sleep, retry: true, area: AREA_HISTORICAL });
    requests += 1;
    if (!body || body.status !== 'success' || !body.data || typeof body.data !== 'object' || !Array.isArray(body.data.candles)) {
      throw new AdapterError({ code: 'http_error', area: AREA_HISTORICAL, problem: 'Kite answered without {status: success, data: {candles: [...]}}', status: 200 });
    }
    for (const candle of body.data.candles) candles.push(candle);
  }
  return { candles, requests, retrievedAtMs: now() };
}

/** The path of one instrument's one-minute candles from 09:30 to 09:35 IST on a date. */
export function historicalEntryPath(token, date) {
  if (!Number.isSafeInteger(token) || token < 1) throw new TypeError('the instrument token must be a positive whole number');
  parseDate(date, { kind: 'historicalEntryPath', field: 'date' });
  return `/instruments/historical/${token}/minute?from=${date}+09:30:00&to=${date}+09:35:00`;
}

/**
 * The 09:30 IST entry price of one stock on a session: the open of its first one-minute candle at or after
 * 09:30 (Kite sends none for a minute without a trade), as exact decimal text with that minute as its
 * auction, or null when Kite has no candle from 09:30 to 09:35 that day. Paced and retried like day candles.
 * @param {{ token: number, date: string, auth: { apiKey: string, accessToken: string }, fetchImpl?: typeof fetch,
 *   pacer: { wait: () => Promise<void> }, sleep?: (ms: number) => Promise<unknown> }} args
 * @returns {Promise<{ price: string, auction: string } | null>}
 */
export async function fetchEntryPrice({ token, date, auth, fetchImpl = globalThis.fetch, pacer, sleep = defaultSleep }) {
  const body = await kiteJson(historicalEntryPath(token, date), { auth, fetchImpl, pacer, sleep, retry: true, area: AREA_HISTORICAL });
  if (!body || body.status !== 'success' || !body.data || typeof body.data !== 'object' || !Array.isArray(body.data.candles)) {
    throw new AdapterError({ code: 'http_error', area: AREA_HISTORICAL, problem: 'Kite answered without {status: success, data: {candles: [...]}}', status: 200 });
  }
  for (const candle of body.data.candles) {
    const at = Array.isArray(candle) ? String(candle[0]) : '';
    if (at.slice(0, 10) === date && at.slice(11, 16) >= '09:30') return { price: decimalFromFloat(candle[1]), auction: at.slice(11, 16) };
  }
  return null;
}

/** The code and wording of an error from a src/ check; while INTEGRATE has not added a history code, ContractError refuses it with a TypeError (decision D02). */
function innerError(error) {
  if (error instanceof ContractError) return { code: error.code, message: error.message };
  const pending = error instanceof TypeError ? PENDING_CODE.exec(error.message) : null;
  if (pending) return { code: pending[1], message: HISTORY_ERROR_CODES[pending[1]] ?? pending[1] };
  throw error;
}

const decimals = (text) => (text.includes('.') ? text.length - text.indexOf('.') - 1 : 0);
const shown = (value) => {
  try { return String(typeof value === 'string' ? value : JSON.stringify(value)).slice(0, 40); } catch { return typeof value; }
};

/**
 * Validate Kite day candles and turn them into bar rows of exact decimal text.
 * Any failure refuses the whole list with bad_candle 'candle <i>: <inner code> <message>'.
 * Candles dated after endDate are not final yet: they are dropped and counted.
 * @param {unknown} candles
 * @param {{ endDate: string }} options
 * @returns {{ rows: { date: string, open: string, high: string, low: string, close: string, volume: number }[], droppedNotFinal: number, maxScale: number }}
 */
export function parseDayCandles(candles, { endDate } = /** @type {any} */ ({})) {
  parseDate(endDate, { kind: 'parseDayCandles', field: 'endDate' });
  const refuse = (where, code, message) => new AdapterError({
    code: 'bad_candle', area: AREA_HISTORICAL, problem: `${where}: ${code} ${message}`,
    hint: 'Nothing was stored for this stock; its candles are refused whole until the source data is fixed.',
  });
  if (!Array.isArray(candles)) throw refuse('candles', 'bad_type', 'the candle list is not an array');
  const rows = [];
  let droppedNotFinal = 0;
  let maxScale = 0;
  let previous = null;
  candles.forEach((candle, i) => {
    const fail = (code, message) => refuse(`candle ${i}`, code, message);
    if (!Array.isArray(candle) || candle.length !== 6) {
      throw fail('bad_type', `a candle is [time, open, high, low, close, volume] (got ${Array.isArray(candle) ? `${candle.length} values` : typeof candle})`);
    }
    const [time, ...values] = candle;
    const m = typeof time === 'string' ? CANDLE_TIME.exec(time) : null;
    if (!m) throw fail('bad_timestamp', `time ${shown(time)} is not YYYY-MM-DDT00:00:00+0530`);
    let date;
    try {
      date = istDate(parseInstant(`${m[1]}T00:00:00+05:30`));
    } catch {
      throw fail('bad_timestamp', `time ${shown(time)} is not a real date`);
    }
    if (date !== m[1]) throw fail('bad_timestamp', `time ${shown(time)} falls on ${date} in IST`);
    if (previous !== null && date <= previous) throw fail('time_order', `date ${date} is not after ${previous}`);
    previous = date;
    const text = {};
    ['open', 'high', 'low', 'close'].forEach((name, k) => {
      try {
        text[name] = decimalFromFloat(values[k], { maxScale: MAX_BAR_SCALE });
      } catch (error) {
        const inner = innerError(error);
        throw fail(inner.code, `${name}: ${inner.message}`);
      }
    });
    const [open, high, low, close] = ['open', 'high', 'low', 'close'].map((name) => toPrice(text[name]));
    const bodyLow = comparePrice(open, close) <= 0 ? open : close;
    const bodyHigh = bodyLow === open ? close : open;
    if (comparePrice(low, bodyLow) > 0 || comparePrice(high, bodyHigh) < 0) {
      throw fail('bar_invalid', `low is above the open or close, or high is below them (O ${text.open} H ${text.high} L ${text.low} C ${text.close})`);
    }
    const volume = values[4];
    if (!Number.isSafeInteger(volume) || volume < 0) throw fail('bad_quantity', `volume ${shown(volume)} is not a whole number of at least 0`);
    if (date > endDate) {
      droppedNotFinal += 1;
      return;
    }
    for (const name of ['open', 'high', 'low', 'close']) maxScale = Math.max(maxScale, decimals(text[name]));
    rows.push(Object.freeze({ date, open: text.open, high: text.high, low: text.low, close: text.close, volume }));
  });
  return { rows, droppedNotFinal, maxScale };
}

/**
 * Kite's previous close for each key ('NSE:<symbol>'), at most 1,000 keys a request.
 * A missing close, or one that is not an exact price of at most 2 decimals, is null.
 * @param {{ keys: string[], auth: { apiKey: string, accessToken: string }, fetchImpl?: typeof fetch, pacer: { wait: () => Promise<void> } }} args
 * @returns {Promise<Map<string, { close: string | null }>>}
 */
export async function fetchQuoteOhlc({ keys, auth, fetchImpl = globalThis.fetch, pacer }) {
  if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string' || k === '')) throw new TypeError('keys must be a list of exchange:tradingsymbol strings');
  const out = new Map();
  for (let i = 0; i < keys.length; i += QUOTE_OHLC_LIMITS.maxKeys) {
    const batch = keys.slice(i, i + QUOTE_OHLC_LIMITS.maxKeys);
    const path = `/quote/ohlc?${batch.map((key) => `i=${encodeURIComponent(key)}`).join('&')}`;
    const body = await kiteJson(path, { auth, fetchImpl, pacer, sleep: defaultSleep, retry: false, area: AREA_OHLC });
    if (!body || body.status !== 'success' || !body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
      throw new AdapterError({ code: 'http_error', area: AREA_OHLC, problem: 'Kite answered without {status: success, data: {...}}', status: 200 });
    }
    for (const key of batch) {
      const entry = Object.hasOwn(body.data, key) ? body.data[key] : null;
      const value = entry && typeof entry === 'object' && entry.ohlc && typeof entry.ohlc === 'object' ? entry.ohlc.close : undefined;
      let close = null;
      if (value !== undefined && value !== null) {
        try {
          close = decimalFromFloat(value, { maxScale: 2 });
        } catch (error) {
          innerError(error);
          close = null;
        }
      }
      out.set(key, Object.freeze({ close }));
    }
  }
  return out;
}

/**
 * Compare the latest stored close S with Kite's previous close. Null when Kite gave
 * no close. 'matches' when equal to S; 'unchecked' when equal to the bar before S
 * (Kite has not rolled over to S yet). Otherwise Kite's close is either S's official
 * close or, when Kite has not rolled over, the official close of the bar before S
 * that its candle missed. Only a bar before S whose own close is known to match
 * (closeCheck 'matches') rules the second case out, so only then is S 'differs';
 * with that bar unchecked, differing or absent, S stays 'unchecked'.
 * @param {{ sessionDate?: string, date?: string, close: string, closeCheck?: string }[]} bars ascending by date
 * @param {string | null} ohlcClose
 * @returns {{ sessionDate: string, closeCheck: 'matches'|'unchecked'|'differs' } | null}
 */
export function closeCheckFor(bars, ohlcClose) {
  if (ohlcClose === null || ohlcClose === undefined) return null;
  if (!Array.isArray(bars) || bars.length === 0) return null;
  const last = bars[bars.length - 1];
  const sessionDate = last.sessionDate ?? last.date;
  if (typeof sessionDate !== 'string') throw new TypeError('each bar needs a sessionDate or date');
  const close = toPrice(ohlcClose);
  if (comparePrice(close, toPrice(last.close)) === 0) return Object.freeze({ sessionDate, closeCheck: 'matches' });
  const before = bars.length > 1 ? bars[bars.length - 2] : null;
  if (before !== null && comparePrice(close, toPrice(before.close)) === 0) return Object.freeze({ sessionDate, closeCheck: 'unchecked' });
  if (before !== null && before.closeCheck === 'matches') return Object.freeze({ sessionDate, closeCheck: 'differs' });
  return Object.freeze({ sessionDate, closeCheck: 'unchecked' });
}
