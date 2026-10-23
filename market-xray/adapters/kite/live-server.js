// The local server behind ui/live.html, bound to 127.0.0.1 only. It serves whitelisted
// files from ui/ and src/ and three same-origin JSON endpoints plus one event stream.
// With tailnetHost it also answers that one Tailscale name and its https origin, as
// `tailscale serve` forwards it, so the account holder's own devices reach it privately.
// With a callsProvider, payloads also carry the latest sealed calls, each with its Now price,
// and the stock's own result in that seal.
// With a login hook, /kite/login sends a click on the page's Log in link to Kite's login
// (only from this computer: Kite redirects to 127.0.0.1).
// Requests with a foreign Host (421) or Origin (403), cross-site fetches of /api/* and
// /kite/login (403) and any method but GET (405) are refused. Payloads carry observed records as JSON, the
// feed and coverage state, and the stock's cached past comparison and daily bars read through
// an injected history provider; they never carry a key or a token. Nothing is written.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROPOSED_POLICY, parseDate, istDate, evidenceState, formatPrice } from '../../src/index.js';
import { formatIstInstant } from '../../src/time.js';
import { addDays } from '../../src/exact.js';
import { isUnsafeChar } from '../../src/errors.js';

/** The only address the server binds. */
export const LIVE_HOST = '127.0.0.1';
/** The default port. */
export const LIVE_PORT = 4175;
/** A Tailscale MagicDNS name, '<machine>.<tailnet>.ts.net': never a public host. */
export const TAILNET_NAME = new RegExp('^[a-z0-9-]+([.][a-z0-9-]+)+[.]ts[.]net$');
/** Event-stream timings and the client limit. */
export const SSE = Object.freeze({ intervalMs: 1000, retryMs: 2000, maxClients: 8 });
/** A stock's past comparison (and the latest final bar date) is read from the store at most once per this many milliseconds. */
export const HISTORY_CACHE_MS = 300000;
/** The payload format version (the `v` key). */
export const LIVE_PAYLOAD_VERSION = 1;
/** A stock payload carries at most this many daily bars, the latest, read from this many calendar days back. */
export const CHART_BARS = 250;
export const CHART_SPAN_DAYS = 400;

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TEXT_CAP = 80;
const POLICY_KEYS = Object.freeze(['maxDepthAgeMs', 'maxQuoteAgeMs', 'maxFuturesAgeMs', 'maxVolumeContextAgeMs', 'latestSessionDate', 'latestFinalBarDate']);
const NAME = '[a-z0-9-]+';
/** Whitelisted files: a lower-case name of letters, digits and hyphens, in one folder, with one of these extensions. */
const STATIC_ROUTES = Object.freeze([
  { pattern: new RegExp(`^/ui/(${NAME})[.](html|js|css|svg)$`), dir: 'ui' },
  { pattern: new RegExp(`^/ui/fonts/(${NAME})[.](ttf)$`), dir: join('ui', 'fonts') },
  { pattern: new RegExp(`^/ui/vendor/(${NAME})[.](js)$`), dir: join('ui', 'vendor') },
  // The Calls tab's data (npm run calls writes it), so the lookup's nav opens ui/board.html from this server too.
  { pattern: new RegExp('^/data/(board)[.](json)$'), dir: 'data' },
  { pattern: new RegExp(`^/src/(${NAME})[.](js)$`), dir: 'src' },
]);
const CONTENT_TYPES = Object.freeze({
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', ttf: 'font/ttf', json: 'application/json; charset=utf-8',
});
const JSON_TYPE = 'application/json; charset=utf-8';
const BASE_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
});
const API_HEADERS = Object.freeze({ ...BASE_HEADERS, 'Cache-Control': 'no-store' });
const SAME_SITE = Object.freeze(['same-origin', 'none']);
/** The page's Log in link. */
export const LOGIN_PATH = '/kite/login';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const instantOrNull = (ms) => (Number.isSafeInteger(ms) && ms >= 0 ? formatIstInstant(ms) : null);

/**
 * Display text from adapter state: unsafe characters (controls, bidi, invisible marks)
 * removed and at most 80 characters kept. null for nothing left.
 * @param {unknown} value
 * @returns {string | null}
 */
export function cleanText(value) {
  if (value === null || value === undefined) return null;
  let out = '';
  for (const ch of String(value)) {
    if (isUnsafeChar(ch.codePointAt(0))) continue;
    if (out.length + ch.length > TEXT_CAP) break;
    out += ch;
  }
  return out === '' ? null : out;
}

/**
 * The Unavailable value sent when no past comparison is cached for the stock.
 * @param {boolean} connected whether a store is configured
 */
export function missingHistory(connected) {
  return { kind: 'Unavailable', missingKind: 'HistoricalMatchSet', record: null, reasonCode: connected ? 'not_loaded' : 'not_connected', provenance: 'observed' };
}

function checkJson(check, withSymbol) {
  const out = { kind: cleanText(check.kind), code: cleanText(check.code) ?? 'unknown', field: cleanText(check.field) };
  if (withSymbol) out.symbol = cleanText(check.symbol);
  return out;
}

/**
 * The feed part of a payload. `feed.status()` gives the stream status (logged_out before a Kite login) plus restOnly,
 * sessionExpiresAtMs, clockSkewMs and waitsForToday (prices have not started: the server switches to today's universe once built).
 */
function feedJson(feed, nowMs, dayStatus) {
  const f = feed && typeof feed.status === 'function' ? feed.status() : { state: 'idle' };
  const expiresMs = Number.isSafeInteger(f.sessionExpiresAtMs) ? f.sessionExpiresAtMs : null;
  return {
    state: f.state,
    since: instantOrNull(f.since),
    attempt: Number.isSafeInteger(f.attempt) && f.attempt >= 0 ? f.attempt : 0,
    nextRetryAt: instantOrNull(f.nextRetryAt),
    lastMessageAt: instantOrNull(f.lastMessageAt),
    lastError: cleanText(f.lastError),
    restOnly: f.restOnly === true,
    waitsForToday: f.waitsForToday === true,
    session: { expiresAt: instantOrNull(expiresMs), expired: f.state === 'session_expired' || (expiresMs !== null && nowMs >= expiresMs) },
    clockSkewMs: Number.isSafeInteger(f.clockSkewMs) ? f.clockSkewMs : null,
    dayStatus,
  };
}

/** Observed source ids of a registry, as { id: 'observed' }. */
function observedConnections(registry) {
  const out = {};
  for (const source of registry.sources) if (source.connection === 'observed') out[source.id] = 'observed';
  return out;
}

const toJson = (value) => JSON.parse(JSON.stringify(value));

/**
 * The number of watched stocks whose Quote is current at asOf under the payload's policy:
 * the same judgement the page makes for Now, so a stale or after-hours quote is not counted
 * as a current price. The store's own withQuote counts every kept quote, fresh or not.
 */
function currentQuoteCount(store, asOf, policy) {
  let count = 0;
  for (const symbol of store.symbols()) {
    const found = store.stock(symbol);
    const quote = found === null ? undefined : found.records.find((record) => record.kind === 'Quote');
    if (quote !== undefined && evidenceState(quote, { asOf, policy }).state === 'current') count += 1;
  }
  return count;
}

/**
 * One payload of the lookup, as plain JSON: { v, asOf, registry, policy, feed, universe, stock }.
 * Free text is capped at 80 characters without unsafe characters; records are sent as
 * their JSON and rebuilt by the page with reviveRecord. Never holds a key or a token.
 * universe.withQuote counts stocks whose Quote is current at asOf; universe.excludedTotal
 * counts every excluded record, of which excluded lists at most 50. stock.bars holds the stock's
 * latest CHART_BARS daily bars, oldest first, as decimal text and a volume count.
 * @param {{ store: object, feed: object, clock: { now: () => number }, symbol?: string | null, history?: object,
 *   registry: object, policy: object, calls?: object | null, bars?: object[] }} args store is a live store (createLiveStore) or the same interface
 */
export function livePayload({ store, feed, clock, symbol = null, history, registry, policy, calls = null, bars = [] }) {
  const nowMs = clock.now();
  const summary = store.summary();
  const asOf = formatIstInstant(nowMs);
  const sentPolicy = Object.fromEntries(POLICY_KEYS.filter((key) => policy[key] !== undefined).map((key) => [key, policy[key]]));
  const excluded = summary.excluded.map((entry) => checkJson(entry, true));
  const payload = {
    v: LIVE_PAYLOAD_VERSION,
    asOf,
    registry: { mode: 'live', connections: observedConnections(registry) },
    policy: sentPolicy,
    feed: feedJson(feed, nowMs, store.dayStatus()),
    universe: {
      date: summary.date, stocks: summary.stocks, withQuote: currentQuoteCount(store, asOf, sentPolicy), withBook: summary.withBook, withFutures: summary.withFutures,
      // The store lists at most 50 excluded records; the page shows the full count and how many are not listed.
      excluded, excludedTotal: Number.isSafeInteger(summary.excludedTotal) && summary.excludedTotal >= excluded.length ? summary.excludedTotal : excluded.length,
    },
    stock: null,
  };
  if (calls !== null) payload.calls = calls;
  if (symbol !== null && symbol !== undefined) {
    const found = store.stock(symbol);
    if (found !== null) {
      payload.stock = {
        symbol: cleanText(found.symbol),
        records: found.records.map(toJson),
        checks: found.checks.map((check) => checkJson(check, false)),
        history: history === undefined ? missingHistory(false) : toJson(history),
        bars: bars.slice(-CHART_BARS).map((b) => ({
          date: cleanText(b.date), open: cleanText(b.open), high: cleanText(b.high), low: cleanText(b.low), close: cleanText(b.close), volume: intOrNull(b.volume),
        })),
      };
    }
  }
  return payload;
}

const intOrNull = (value) => (Number.isSafeInteger(value) ? value : null);
const reasonJson = (r) => (isObject(r) ? { reason: cleanText(r.reason), ...(r.rank === undefined ? {} : { rank: intOrNull(r.rank) }) } : null);

/**
 * The latest seal's calls as plain JSON, each with its stock's last traded price from the live
 * store (null when it has none) and its recent daily bars, or null without a seal. With a symbol
 * the seal holds a result for, `reasons` carries that one stock's result on each side. Text is
 * cleaned like every payload string.
 * @param {object | null} seal the parsed seal JSON (jobs/scan.js)
 * @param {object} store the live store
 * @param {string | null} [symbol] the stock the payload is about
 */
export function callsJson(seal, store, symbol = null) {
  if (!isObject(seal) || !Array.isArray(seal.buying) || !Array.isArray(seal.selling)) return null;
  const row = (side) => (call) => {
    const found = store.stock(call.symbol);
    const quote = found === null ? undefined : found.records.find((record) => record.kind === 'Quote');
    return {
      side, rank: intOrNull(call.rank), symbol: cleanText(call.symbol), zoneLow: cleanText(call.zoneLow), zoneHigh: cleanText(call.zoneHigh),
      baseDate: cleanText(call.baseDate), zoneDay: intOrNull(call.zoneDay), close: cleanText(call.close), volumeRatioHundredths: intOrNull(call.volumeRatioHundredths),
      now: quote === undefined ? null : { price: formatPrice(quote.lastPrice), at: quote.exchangeTime },
      bars: (isObject(seal.bars) && Array.isArray(seal.bars[call.symbol]) ? seal.bars[call.symbol] : [])
        .map((b) => ({ date: cleanText(b.date), high: cleanText(b.high), low: cleanText(b.low), close: cleanText(b.close) })),
    };
  };
  const own = symbol !== null && isObject(seal.reasons) && Object.hasOwn(seal.reasons, symbol) ? seal.reasons[symbol] : null;
  return {
    dataDate: cleanText(seal.dataDate), sealedAt: cleanText(seal.sealedAt), insertedAt: cleanText(seal.insertedAt), ruleSetId: cleanText(seal.ruleSetId),
    rows: [...seal.buying.map(row('buying')), ...seal.selling.map(row('selling'))],
    ...(isObject(own) ? { reasons: { [cleanText(symbol)]: { buying: reasonJson(own.buying), selling: reasonJson(own.selling) } } } : {}),
  };
}

/** Replace every given secret in a text (a last guard: payloads never hold one). */
function withoutSecrets(text, secrets) {
  let out = text;
  for (const secret of secrets) if (typeof secret === 'string' && secret.length >= 6) out = out.split(secret).join('***');
  return out;
}

/**
 * Create the server. Nothing listens until listen().
 * @param {{ root?: string, store: object, feed?: object, clock?: { now: () => number }, registry: object,
 *   policyFor?: (nowMs: number) => object, historyProvider?: { connected: boolean, forSymbol: (symbol: string) => Promise<object | null>,
 *   latestFinalBarDate: () => Promise<string | null>, barsFor?: (symbol: string, from: string) => Promise<object[]> } | null,
 *   callsProvider?: { latest: () => Promise<object | null> } | null, login?: (() => Promise<string | null>) | null,
 *   host?: string, port?: number, tailnetHost?: string | null, sse?: typeof SSE,
 *   setIntervalImpl?: Function, clearIntervalImpl?: Function, secrets?: string[], log?: (line: string) => void }} options
 *   login gives where /kite/login sends the browser (Kite's login, or back to the page), or null when no login can complete.
 *   secrets is read on every response, so a token added later is stripped too.
 * @returns {{ listen: () => Promise<{ port: number }>, close: () => Promise<void> }}
 */
export function createLiveServer(options = /** @type {any} */ ({})) {
  const {
    root = ROOT, store, feed, clock = { now: () => Date.now() }, registry, policyFor = () => ({ ...PROPOSED_POLICY }), historyProvider = null, callsProvider = null, login = null,
    host = LIVE_HOST, port = LIVE_PORT, tailnetHost = null, sse = SSE, setIntervalImpl = (fn, ms) => setInterval(fn, ms),
    clearIntervalImpl = (id) => clearInterval(id), secrets = [], log = (line) => console.error(line),
  } = options;
  if (host !== LIVE_HOST) throw new Error(`the live server binds to ${LIVE_HOST} only, never ${String(host).slice(0, 40)}`);
  if (tailnetHost !== null && !TAILNET_NAME.test(String(tailnetHost))) {
    throw new TypeError(`tailnetHost must be a Tailscale name such as mac.tail1234.ts.net (got ${String(tailnetHost).slice(0, 40)})`);
  }
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new TypeError(`port must be an integer from 0 to 65535 (got ${port})`);
  if (!isObject(store) || typeof store.stock !== 'function' || typeof store.summary !== 'function' || typeof store.symbols !== 'function') {
    throw new TypeError('createLiveServer needs a live store');
  }
  if (!isObject(registry) || !Array.isArray(registry.sources)) throw new TypeError('createLiveServer needs the live source registry');
  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      log(`kite-live: request failed (${cleanText(error && error.message) ?? 'unknown error'})`);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' });
      else res.end();
    });
  });
  const clients = new Set();
  const historyCache = new Map();
  const barsCache = new Map();
  let finalCache = null;
  let callsSeal = null;
  let callsRead = null;
  let boundPort = null;

  // ---------------------------------------------------------------- history and policy

  function historyFor(symbol, nowMs) {
    if (historyProvider === null || historyProvider === undefined || historyProvider.connected !== true) return Promise.resolve(missingHistory(false));
    const hit = historyCache.get(symbol);
    if (hit !== undefined && nowMs - hit.at < HISTORY_CACHE_MS) return hit.promise;
    const promise = Promise.resolve()
      .then(() => historyProvider.forSymbol(symbol))
      .then((value) => (isObject(value) ? value : missingHistory(true)), (error) => {
        log(`kite-live: past comparison of ${cleanText(symbol)} not read (${cleanText(error && error.message) ?? 'unknown error'})`);
        return missingHistory(true);
      });
    historyCache.set(symbol, { at: nowMs, promise });
    return promise;
  }

  /** The stock's daily bars of the last CHART_SPAN_DAYS, read at most once per HISTORY_CACHE_MS; none without a store or on a failed read. */
  function barsFor(symbol, nowMs) {
    if (historyProvider === null || historyProvider.connected !== true || typeof historyProvider.barsFor !== 'function') return Promise.resolve([]);
    const hit = barsCache.get(symbol);
    if (hit !== undefined && nowMs - hit.at < HISTORY_CACHE_MS) return hit.promise;
    const promise = Promise.resolve()
      .then(() => historyProvider.barsFor(symbol, addDays(istDate(nowMs), -CHART_SPAN_DAYS)))
      .then((value) => (Array.isArray(value) ? value : []), (error) => {
        log(`kite-live: daily bars of ${cleanText(symbol)} not read (${cleanText(error && error.message) ?? 'unknown error'})`);
        return [];
      });
    barsCache.set(symbol, { at: nowMs, promise });
    return promise;
  }

  function finalDateFor(nowMs) {
    if (historyProvider === null || historyProvider === undefined || historyProvider.connected !== true) return Promise.resolve(null);
    if (finalCache !== null && nowMs - finalCache.at < HISTORY_CACHE_MS) return finalCache.promise;
    const promise = Promise.resolve()
      .then(() => historyProvider.latestFinalBarDate())
      .then((value) => {
        if (typeof value !== 'string') return null;
        try { return parseDate(value); } catch { return null; }
      }, (error) => {
        log(`kite-live: latest final bar date not read (${cleanText(error && error.message) ?? 'unknown error'})`);
        return null;
      });
    finalCache = { at: nowMs, promise };
    return promise;
  }

  async function policyAt(nowMs) {
    const policy = { ...policyFor(nowMs) };
    const finalDate = await finalDateFor(nowMs);
    // A final bar is never after today's IST date; a store that says otherwise is ignored.
    if (finalDate !== null && finalDate <= istDate(nowMs)) {
      policy.latestSessionDate = finalDate;
      policy.latestFinalBarDate = finalDate;
    }
    return policy;
  }

  async function payloadText(symbol) {
    const nowMs = clock.now();
    const [policy, history, calls, bars] = await Promise.all([
      policyAt(nowMs), symbol === null ? undefined : historyFor(symbol, nowMs), latestCalls(symbol), symbol === null ? [] : barsFor(symbol, nowMs),
    ]);
    return withoutSecrets(JSON.stringify(livePayload({ store, feed, clock: { now: () => nowMs }, symbol, history, registry, policy, calls, bars })), secrets);
  }

  /** Start a seal read unless one is running. A failed read keeps the last good seal. */
  function readCalls() {
    callsRead ??= Promise.resolve()
      .then(() => callsProvider.latest())
      .then((seal) => { callsSeal = seal; }, (error) => {
        log(`kite-live: sealed calls not loaded (${cleanText(error && error.message) ?? 'unknown error'})`);
      })
      .finally(() => { callsRead = null; });
  }

  /**
   * The latest sealed calls with Now prices (and the symbol's own result), or null. A payload never waits for the
   * store: it gets the last good seal while a read runs, so a slow store never stalls the prices.
   */
  function latestCalls(symbol = null) {
    if (callsProvider === null) return null;
    readCalls();
    return callsJson(callsSeal, store, symbol);
  }

  // ---------------------------------------------------------------- responses

  function sendJson(res, status, body, extra = {}) {
    const text = withoutSecrets(JSON.stringify(body), secrets);
    res.writeHead(status, { ...API_HEADERS, 'Content-Type': JSON_TYPE, ...extra });
    res.end(text);
  }

  async function sendFile(res, route, name, ext) {
    let body;
    try {
      body = await readFile(join(root, route.dir, `${name}.${ext}`));
    } catch {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': CONTENT_TYPES[ext] });
    res.end(body);
  }

  function dropClient(client) {
    if (!clients.has(client)) return;
    clients.delete(client);
    clearIntervalImpl(client.timer);
    try { client.res.end(); } catch { /* already closed */ }
  }

  function openEvents(req, res, symbol) {
    if (clients.size >= sse.maxClients) {
      sendJson(res, 503, { error: 'too_many_clients' });
      return;
    }
    res.writeHead(200, { ...API_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
    res.write(`retry: ${sse.retryMs}\n\n`);
    const client = { res, timer: null, busy: false };
    clients.add(client);
    const tick = () => {
      if (client.busy || !clients.has(client)) return;
      client.busy = true;
      payloadText(symbol).then((text) => {
        if (clients.has(client)) res.write(`event: stock\ndata: ${text}\n\n`);
      }, (error) => {
        log(`kite-live: event stream stopped (${cleanText(error && error.message) ?? 'unknown error'})`);
        dropClient(client);
      }).finally(() => { client.busy = false; });
    };
    client.timer = setIntervalImpl(tick, sse.intervalMs);
    res.on('close', () => dropClient(client));
    tick();
  }

  // ---------------------------------------------------------------- routing

  const allowedHosts = () => [`127.0.0.1:${boundPort}`, `localhost:${boundPort}`, ...(tailnetHost === null ? [] : [tailnetHost])];
  const allowedOrigins = () => [`http://127.0.0.1:${boundPort}`, `http://localhost:${boundPort}`, ...(tailnetHost === null ? [] : [`https://${tailnetHost}`])];

  async function handle(req, res) {
    const rawUrl = typeof req.url === 'string' ? req.url : '';
    const queryAt = rawUrl.indexOf('?');
    const path = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt);
    const query = new URLSearchParams(queryAt === -1 ? '' : rawUrl.slice(queryAt + 1));
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.toLowerCase() : '';
    if (!allowedHosts().includes(hostHeader)) return sendJson(res, 421, { error: 'misdirected_request' });
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedOrigins().includes(origin)) return sendJson(res, 403, { error: 'forbidden_origin' });
    if (path === '/') {
      res.writeHead(302, { ...BASE_HEADERS, Location: '/ui/live.html' });
      res.end();
      return undefined;
    }
    if (path === LOGIN_PATH && login !== null) return sendLogin(req, res, hostHeader);
    for (const route of STATIC_ROUTES) {
      const match = route.pattern.exec(path);
      if (match !== null) return sendFile(res, route, match[1], match[2]);
    }
    if (!path.startsWith('/api/')) return sendJson(res, 404, { error: 'not_found' });
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && !SAME_SITE.includes(site)) return sendJson(res, 403, { error: 'cross_site' });
    if (path === '/api/status') {
      res.writeHead(200, { ...API_HEADERS, 'Content-Type': JSON_TYPE });
      res.end(await payloadText(null));
      return undefined;
    }
    if (path === '/api/universe') {
      const nowMs = clock.now();
      const calls = latestCalls();
      return sendJson(res, 200, {
        v: LIVE_PAYLOAD_VERSION, asOf: formatIstInstant(nowMs), date: store.summary().date,
        symbols: store.symbols().map(cleanText).filter((s) => s !== null), feed: feedJson(feed, nowMs, store.dayStatus()),
        ...(calls === null ? {} : { calls }),
      });
    }
    if (path === '/api/stock' || path === '/api/events') {
      const symbol = query.get('symbol');
      if (symbol === null || !store.symbols().includes(symbol)) return sendJson(res, 404, { error: 'not_in_universe' });
      if (path === '/api/events') return openEvents(req, res, symbol);
      const text = await payloadText(symbol);
      res.writeHead(200, { ...API_HEADERS, 'Content-Type': JSON_TYPE });
      res.end(text);
      return undefined;
    }
    return sendJson(res, 404, { error: 'not_found' });
  }

  /**
   * A click on the page's Log in link: a top-level navigation from this page or typed in (never an image, a fetch or
   * another site), on this computer, since Kite redirects to 127.0.0.1. The answer is never cached.
   */
  async function sendLogin(req, res, hostHeader) {
    const site = req.headers['sec-fetch-site'];
    const mode = req.headers['sec-fetch-mode'];
    if ((site !== undefined && !SAME_SITE.includes(site)) || (mode !== undefined && mode !== 'navigate')) return sendJson(res, 403, { error: 'not_a_login_click' });
    if (hostHeader === tailnetHost) return sendJson(res, 403, { error: 'login_on_this_computer' });
    const location = await login();
    if (typeof location !== 'string') return sendJson(res, 503, { error: 'login_unavailable' });
    res.writeHead(302, { ...API_HEADERS, Location: location });
    res.end();
    return undefined;
  }

  /** Listen on 127.0.0.1 (port 0 picks a free port). */
  function listen() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, LIVE_HOST, () => {
        server.off('error', reject);
        boundPort = server.address().port;
        // The first seal read starts now, so it is usually done before the page asks.
        if (callsProvider !== null) readCalls();
        resolve({ port: boundPort });
      });
    });
  }

  /** End every event stream and stop listening. */
  function close() {
    for (const client of [...clients]) dropClient(client);
    return new Promise((resolve) => {
      if (!server.listening) { resolve(); return; }
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  return Object.freeze({ listen, close });
}
