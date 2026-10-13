// Kite REST /quote client for the live lookup: the startup seed, the fallback while the
// WebSocket is down, and the near-month futures poll. Read-only GETs on the user's own
// session. Requests run one at a time, at least 1.1 s apart (Kite reportedly allows about
// one quote request a second), and a 429 pushes the next request 2 s past its answer. The
// access token travels only in the Authorization header; it is never logged, returned or
// put in a message. Nothing is stored.
import { sanitize } from '../../src/errors.js';
import { redact } from '../errors.js';
import { kiteGet } from './session.js';

/** Request limits: keys per request, spacing between requests, and the pause after a 429. */
export const QUOTE_LIMITS = Object.freeze({ maxKeys: 500, minIntervalMs: 1100, after429Ms: 2000 });

const MESSAGE_CAP = 200;

/**
 * The /quote path for instrument keys such as 'NSE:M&M' or 'NFO:HINDALCO26OCTFUT':
 * '/quote?i=' + each key through encodeURIComponent, joined by '&i='.
 * @param {string[]} keys
 * @returns {string}
 */
export function quotePath(keys) {
  return `/quote?i=${keys.map((key) => encodeURIComponent(key)).join('&i=')}`;
}

function checkKeys(keys, limits) {
  if (!Array.isArray(keys) || keys.some((key) => typeof key !== 'string' || key === '')) {
    throw new TypeError('fetchQuotes needs a list of instrument keys such as "NSE:HINDALCO"');
  }
  if (keys.length === 0) throw new TypeError('fetchQuotes needs at least one instrument key');
  if (keys.length > limits.maxKeys) {
    throw new Error(`too_many_instruments: ${keys.length} quote keys in one request; Kite takes at most ${limits.maxKeys}`);
  }
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Epoch milliseconds of the response's Date header, or null when it is missing or unreadable. */
function dateHeaderMs(headers) {
  const text = headers && typeof headers.get === 'function' ? headers.get('date') : null;
  if (typeof text !== 'string' || text === '') return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * A client for Kite's /quote endpoint.
 * @param {{ apiKey: string, accessToken: string, fetchImpl?: typeof fetch,
 *   clock?: { now: () => number, setTimeout: (fn: () => void, ms: number) => unknown }, limits?: typeof QUOTE_LIMITS }} options
 * @returns {{ fetchQuotes: (keys: string[]) => Promise<QuoteResult> }}
 *
 * @typedef {{ ok: boolean, httpStatus: number | null, receiveMs: number, data: Record<string, any>, missing: string[],
 *   kiteDateMs: number | null, sessionExpired: boolean, permissionDenied: boolean, message: string | null }} QuoteResult
 *   receiveMs is read after the body is parsed; missing lists the requested keys absent from an ok answer;
 *   message is Kite's own error text (sanitised, without the key or token), or null.
 */
export function createQuoteClient({ apiKey, accessToken, fetchImpl = globalThis.fetch, clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms) }, limits = QUOTE_LIMITS } = /** @type {any} */ ({})) {
  if (typeof apiKey !== 'string' || apiKey === '' || typeof accessToken !== 'string' || accessToken === '') {
    throw new TypeError('createQuoteClient needs the Kite api key and the access token');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('createQuoteClient needs a fetch function');
  // The key and token become ***; any other key-shaped text is redacted as well.
  const clean = (text) => sanitize(redact(String(text).split(apiKey).join('***').split(accessToken).join('***')), MESSAGE_CAP);
  const sleep = (ms) => new Promise((resolve) => { clock.setTimeout(resolve, ms); });
  let nextAllowedAt = -Infinity;
  let queue = Promise.resolve();

  async function request(keys) {
    const wait = nextAllowedAt - clock.now();
    if (wait > 0) await sleep(wait);
    nextAllowedAt = clock.now() + limits.minIntervalMs;
    const failed = (httpStatus, message) => ({
      ok: false, httpStatus, receiveMs: clock.now(), data: {}, missing: [], kiteDateMs: null, sessionExpired: false, permissionDenied: false, message,
    });
    let res;
    try {
      res = await kiteGet(quotePath(keys), { apiKey, accessToken, fetchImpl });
    } catch (error) {
      return failed(null, clean(`network error: ${error && error.message ? error.message : 'no response'}`));
    }
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    const receiveMs = clock.now();
    const httpStatus = Number.isSafeInteger(res.status) ? res.status : null;
    if (httpStatus === 429) nextAllowedAt = Math.max(nextAllowedAt, receiveMs + limits.after429Ms);
    const errorType = isObject(json) && typeof json.error_type === 'string' ? json.error_type : null;
    const sessionExpired = httpStatus === 403 && errorType === 'TokenException';
    const ok = Boolean(res.ok) && isObject(json) && json.status === 'success' && isObject(json.data);
    const data = ok ? json.data : {};
    return {
      ok, httpStatus, receiveMs, data,
      missing: ok ? keys.filter((key) => !Object.hasOwn(data, key)) : [],
      kiteDateMs: dateHeaderMs(res.headers),
      sessionExpired,
      permissionDenied: httpStatus === 403 && !sessionExpired,
      message: ok ? null : clean(isObject(json) && typeof json.message === 'string' ? json.message : `HTTP ${httpStatus ?? 'error'} without a Kite message`),
    };
  }

  /**
   * Fetch quotes for at most 500 keys. Throws at once for a bad key list; otherwise
   * resolves (never rejects) after any wait the spacing rule needs.
   * @param {string[]} keys
   * @returns {Promise<QuoteResult>}
   */
  function fetchQuotes(keys) {
    checkKeys(keys, limits);
    const list = [...keys];
    const run = () => request(list);
    const result = queue.then(run, run);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  return Object.freeze({ fetchQuotes });
}
