// The local live server (adapters/kite/live-server.js) and the npm run live CLI
// (adapters/kite/live.js). Servers listen on 127.0.0.1 with an ephemeral port and are
// closed after each test; Kite is a fake fetch and a fake WebSocket class; settings and
// stores live in temporary folders (test/_support/no-network.js). Tests that need
// futures-quotes, phases in records or failed_validation skip until INTEGRATE lands the
// shared edits (decision D02).
import './_support/no-network.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { request } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SOURCE_IDS, PROPOSED_POLICY, makeInstrument, makeQuote, makeLiquiditySnapshot, makeInstrumentContext, makeSourceRegistry, unavailable, reviveRecord, formatPrice,
} from '../src/index.js';
import { formatIstInstant, dayDiff } from '../src/time.js';
import { addDays } from '../src/exact.js';
import { FIXTURE_HISTORY } from '../src/history-fixtures.js';
import { HISTORY_RULE_VERSION } from '../src/comparison-definition.js';
import {
  LIVE_HOST, LIVE_PORT, SSE, HISTORY_CACHE_MS, LIVE_PAYLOAD_VERSION, CHART_BARS, CHART_SPAN_DAYS, LOGIN_PATH, createLiveServer, livePayload, cleanText, missingHistory,
} from '../adapters/kite/live-server.js';
import { main, parseArgs, liveConnections, historyProviderFor, callsProviderFor, WAIT_CHECK_MS } from '../adapters/kite/live.js';
import { createLiveStore, BUILD } from '../adapters/kite/live-store.js';
import { readLivePayload, buildLiveView } from '../ui/live-model.js';
import { LIVE_COPY } from '../ui/live-copy.js';
import { sessionFile, loginUrl } from '../adapters/kite/config.js';
import { saveSession } from '../adapters/kite/session.js';
import { writeListFiles, readListDay, sealUniverse, writeUniverseSnapshot } from '../adapters/kite/files.js';
import { buildUniverse } from '../adapters/kite/universe.js';
import { makeLocalStore } from '../adapters/storage/local-store.js';
import { csvOf } from './_support/kite-lists.js';
import { restEntry, restAfterHours, restFuturesEntry } from './_support/kite-packets.js';
import { liveListRows, liveUniverse, fakeClock, LIVE_TOKENS, FIRST_NFO_TOKEN } from './_support/fake-kite-ws.js';
import { testTempDir } from './_support/no-network.js';

const NEEDS_INTEGRATION = !SOURCE_IDS.includes('futures-quotes') && 'needs INTEGRATE shared edits';

const KEY = 'kitekey0abc123';
const ACCESS = 'accesstoken0xyz789';
const DATE = '2026-10-13';
const NOW = Date.parse('2026-10-13T10:45:00+05:30');
const AFTER_HOURS = Date.parse('2026-10-13T17:33:00+05:30');
const EXPIRES = Date.parse('2026-10-14T06:00:00+05:30');
const REGISTRY = makeSourceRegistry({ mode: 'live', connections: { quotes: 'observed', depth: 'observed', 'instrument-master': 'observed' } });

// ---------------------------------------------------------------- a fake live store with constructed records

const instrument = (symbol, over = {}) => makeInstrument({
  id: `nse-eq-${symbol}`, exchange: 'NSE', segment: 'EQ', symbol, series: 'EQ', currency: 'INR', tickSchedule: [{ from: '2026-10-01', tick: '0.05' }],
  lotSize: 1, sourceId: 'instrument-master', provenance: 'observed', availableAt: '2026-10-13T09:01:00+05:30', ...over,
});
const STOCK = instrument('HINDALCO');
const MM = instrument('M&M');
const FUT = instrument('HINDALCO26OCTFUT', {
  id: 'nse-fut-HINDALCO26OCTFUT', segment: 'FUT', series: 'FUTSTK', lotSize: 700, underlying: 'HINDALCO', expiry: '2026-10-27', rollConvention: 'single-named-contract',
});
const price = (minor) => ({ minor, scale: 2 });
const QUOTE = makeQuote({
  id: 'kite:quote:HINDALCO:1', instrument: STOCK, lastPrice: price(68980), exchangeTime: '2026-10-13T10:44:58+05:30',
  availableAt: '2026-10-13T10:44:58.350+05:30', sourceId: 'kite:ws', provenance: 'observed',
});
const side = (observed) => ({ observed, expected: 5, unit: 'levels', truncated: false });
const BOOK = makeLiquiditySnapshot({
  id: 'kite:depth:HINDALCO:1', instrument: STOCK, venue: 'NSE', unit: 'shares',
  bids: [{ price: price(68975), quantity: 2400, orderCount: 3 }], asks: [{ price: price(68985), quantity: 1800, orderCount: 4 }],
  exchangeTime: '2026-10-13T10:44:58+05:30', receiveTime: '2026-10-13T10:44:58.350+05:30', snapshotSemantics: 'snapshot',
  coverage: { bid: side(1), ask: side(1) }, sourceId: 'kite:ws', provenance: 'observed',
});
const FUTURES = makeInstrumentContext({
  id: 'kite:futures:HINDALCO26OCTFUT:1', futures: FUT, stock: STOCK, volume: { value: 31500, unit: 'shares', segment: 'FUT' },
  openInterest: { value: 210000, unit: 'shares', segment: 'FUT' }, observedAt: '2026-10-13T10:44:00+05:30', coverage: { observed: 1, expected: 1, unit: 'quotes' },
  availableAt: '2026-10-13T10:44:01+05:30', sourceId: 'kite:rest-quote', provenance: 'observed',
});
const UNSAFE_FIELD = `bids[0].price‮${'x'.repeat(100)}`;

function fakeStore() {
  const stocks = {
    HINDALCO: { symbol: 'HINDALCO', records: [QUOTE, BOOK, FUTURES], checks: [] },
    'M&M': {
      symbol: 'M&M', checks: [],
      records: [unavailable('Quote', 'no_data_for_instrument', { registry: REGISTRY }), unavailable('LiquiditySnapshot', 'no_data_for_instrument', { registry: REGISTRY }), unavailable('InstrumentContext', 'not_connected')],
    },
  };
  return {
    symbols: () => Object.keys(stocks),
    stock: (symbol) => stocks[symbol] ?? null,
    dayStatus: () => 'session',
    summary: () => ({ date: DATE, stocks: 2, withQuote: 1, withBook: 1, withFutures: 1, excluded: [{ symbol: 'M&M', kind: 'LiquiditySnapshot', code: 'tick_misaligned', field: UNSAFE_FIELD }] }),
  };
}

const FEED = {
  status: () => ({
    state: 'open', since: NOW - 60000, attempt: 0, nextRetryAt: null, lastMessageAt: NOW - 500, lastError: `Kite said: bad token ${ACCESS}`,
    restOnly: false, sessionExpiresAtMs: EXPIRES, clockSkewMs: 120,
  }),
};

async function withServer(options, fn) {
  const server = createLiveServer({ store: fakeStore(), feed: FEED, clock: { now: () => NOW }, registry: REGISTRY, port: 0, secrets: [KEY, ACCESS], log: () => {}, ...options });
  const { port } = await server.listen();
  try {
    await fn(port);
  } finally {
    await server.close();
  }
}

/** How long one plain request may take before it fails the test instead of hanging the run. */
const REQUEST_TIMEOUT_MS = 5000;

/** One request with node:http (global fetch is disabled in tests). Fails after REQUEST_TIMEOUT_MS. */
function get(port, path, { headers = {}, method = 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(chunks), body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error(`no complete answer to ${path} within ${REQUEST_TIMEOUT_MS} ms`)));
    req.on('error', reject);
    req.end();
  });
}

async function waitFor(check, ms = 2000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error('condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** An event-stream request that collects text until close(). */
function openEvents(port, path) {
  const state = { text: '', res: null, status: null, ended: false };
  const req = request({ host: '127.0.0.1', port, path }, (res) => {
    state.res = res;
    state.status = res.statusCode;
    res.setEncoding('utf8');
    res.on('data', (chunk) => { state.text += chunk; });
    res.on('end', () => { state.ended = true; });
    res.on('error', () => {});
  });
  req.on('error', () => {});
  req.end();
  state.close = () => req.destroy();
  state.events = () => state.text.split('\n\n').filter((block) => block.startsWith('event: ')).map((block) => {
    const [event, data] = block.split('\n');
    return { event: event.slice('event: '.length), data: JSON.parse(data.slice('data: '.length)) };
  });
  return state;
}

/** Count net.Server listen calls (http servers included) while fn runs. */
async function countListens(fn) {
  const original = net.Server.prototype.listen;
  const calls = [];
  net.Server.prototype.listen = function listen(...args) {
    calls.push(args);
    return original.apply(this, args);
  };
  try {
    await fn();
  } finally {
    net.Server.prototype.listen = original;
  }
  return calls;
}

// ---------------------------------------------------------------- CLI folders

const cliEnv = () => ({ MARKET_XRAY_CONFIG_DIR: testTempDir('cfg-'), KITE_API_KEY: KEY });
const writeSession = (env, expiresAt) => saveSession(sessionFile(env), { userId: 'AB1234', userName: 'Test User', accessToken: ACCESS, loginTime: '2026-10-13T03:00:00.000Z', expiresAt });

/** Synthetic lists of `date` (13 Oct by default) and the sealed universe built from them, in fresh folders or the given ones. */
function cliFolders(date = DATE, { dataDir = testTempDir('kite-'), universeDir = testTempDir('universe-') } = {}) {
  const { nse, nfo } = liveListRows();
  for (const [exchange, rows] of [['NSE', nse], ['NFO', nfo]]) writeListFiles({ dir: dataDir, exchange, text: csvOf(rows), retrievedAt: `${date}T09:30:00+05:30` });
  const read = readListDay(dataDir, date);
  assert.ok(read.ok);
  writeUniverseSnapshot(sealUniverse(buildUniverse(read.day, { builtAt: `${date}T09:31:00+05:30` })), universeDir);
  return { dataDir, universeDir };
}

/** A port nothing listens on now, for the login helper (KITE_REDIRECT_PORT takes no 0). */
async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/** setIntervalImpl for main: every timer is kept, never run, so a test runs one when it wants. */
function heldIntervals() {
  const intervals = [];
  return { intervals, setIntervalImpl: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearIntervalImpl: () => {} };
}

function spyWebSocket() {
  const made = [];
  class SpyWebSocket {
    constructor(url) { made.push(url); throw new Error('no socket may be opened here'); }
  }
  return { SpyWebSocket, made };
}

/** REST /quote data at 17:33 IST: an after-hours book, an off-grid book, a whole-rupee book and three futures (one not in whole lots). */
const REST_AFTER_HOURS = Object.freeze({
  'NSE:SYNA': restAfterHours({ instrument_token: LIVE_TOKENS.SYNA }),
  'NSE:SYN&CO': restEntry({ instrument_token: LIVE_TOKENS['SYN&CO'], timestamp: `${DATE} 15:29:58`, last_trade_time: `${DATE} 15:29:57`, last_price: 689.8 }),
  'NSE:SYN-AUTO': restEntry({
    instrument_token: LIVE_TOKENS['SYN-AUTO'], timestamp: `${DATE} 15:29:59`, last_trade_time: `${DATE} 15:29:59`, last_price: 690,
    depth: { buy: [{ price: 689, quantity: 75, orders: 2 }], sell: [{ price: 691, quantity: 75, orders: 1 }] },
  }),
  'NFO:SYNA26OCTFUT': restFuturesEntry({ instrument_token: FIRST_NFO_TOKEN }),
  'NFO:SYN&CO26OCTFUT': restFuturesEntry({ instrument_token: FIRST_NFO_TOKEN + 256 * 3 }),
  'NFO:SYN-AUTO26OCTFUT': restFuturesEntry({ instrument_token: FIRST_NFO_TOKEN + 256 * 4, volume: 31550 }),
});

function fakeKiteFetch(fetches) {
  return async (url, init) => {
    fetches.push({ url, init });
    const keys = new URL(url).searchParams.getAll('i');
    const data = Object.fromEntries(keys.filter((k) => REST_AFTER_HOURS[k] !== undefined).map((k) => [k, REST_AFTER_HOURS[k]]));
    return { ok: true, status: 200, headers: new Headers({ date: new Date(AFTER_HOURS - 300).toUTCString() }), json: async () => ({ status: 'success', data }) };
  };
}

// ---------------------------------------------------------------- tests

test('SERVE-1 the server refuses any host but 127.0.0.1 and listens there', async () => {
  for (const host of ['0.0.0.0', 'localhost', '::', '192.168.1.5']) {
    assert.throws(() => createLiveServer({ store: fakeStore(), registry: REGISTRY, host }), /127\.0\.0\.1 only/, host);
  }
  assert.throws(() => createLiveServer({ store: fakeStore(), registry: REGISTRY, port: 70000 }), TypeError);
  assert.throws(() => createLiveServer({ store: {}, registry: REGISTRY }), TypeError);
  let port;
  const calls = await countListens(async () => {
    await withServer({}, async (p) => {
      port = p;
      assert.equal((await get(p, '/api/status')).status, 200);
    });
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), [0, '127.0.0.1']);
  assert.ok(port > 0);
  assert.equal(LIVE_HOST, '127.0.0.1');
  assert.equal(LIVE_PORT, 4175);
  assert.deepEqual(SSE, { intervalMs: 1000, retryMs: 2000, maxClients: 8 });
  assert.equal(HISTORY_CACHE_MS, 300000);
});

test('SERVE-2 a foreign Host is 421, a foreign Origin 403, a cross-site /api fetch 403, and localhost is served', async () => {
  await withServer({}, async (port) => {
    const status = async (path, headers) => (await get(port, path, { headers })).status;
    assert.equal(await status('/api/status', { Host: 'evil.test' }), 421);
    assert.equal(await status('/api/status', { Host: `evil.test:${port}` }), 421);
    assert.equal(await status('/api/status', { Host: `127.0.0.1:${port + 1}` }), 421);
    assert.equal(await status('/ui/live.html', { Host: 'evil.test' }), 421, 'files too');
    assert.equal(await status('/api/status', { Origin: 'http://evil.test' }), 403);
    assert.equal(await status('/api/status', { Origin: 'null' }), 403);
    assert.equal(await status('/api/status', { Origin: `http://127.0.0.1:${port}` }), 200);
    assert.equal(await status('/api/status', { Origin: `http://localhost:${port}` }), 200);
    assert.equal(await status('/api/stock?symbol=HINDALCO', { 'Sec-Fetch-Site': 'cross-site' }), 403);
    assert.equal(await status('/api/stock?symbol=HINDALCO', { 'Sec-Fetch-Site': 'same-site' }), 403);
    assert.equal(await status('/api/stock?symbol=HINDALCO', { 'Sec-Fetch-Site': 'same-origin' }), 200);
    assert.equal(await status('/api/stock?symbol=HINDALCO', { 'Sec-Fetch-Site': 'none' }), 200);
    assert.equal(await status('/api/stock?symbol=HINDALCO', { Host: `localhost:${port}` }), 200);
    assert.equal(await status('/api/stock?symbol=HINDALCO', { Host: `LOCALHOST:${port}` }), 200);
    const refused = await get(port, '/api/status', { headers: { Origin: 'http://evil.test' } });
    assert.deepEqual(JSON.parse(refused.body), { error: 'forbidden_origin' });
  });
});

test('SERVE-3 only whitelisted ui/ and src/ files are served, with their content types and security headers; GET only', async () => {
  const root = testTempDir('root-');
  for (const dir of ['ui/fonts', 'src', 'adapters/kite', 'data/kite']) mkdirSync(join(root, dir), { recursive: true });
  const files = {
    'ui/live.html': '<!doctype html><title>lookup</title>', 'ui/live-main.js': 'export {};\n', 'ui/live.css': 'body { margin: 0; }\n', 'ui/icon.svg': '<svg></svg>',
    'ui/Upper.html': 'no', 'ui/fonts/LICENSE.txt': 'licence', 'src/index.js': 'export const x = 1;\n', 'adapters/kite/config.js': 'never served',
    'package.json': '{}', 'data/kite/x.csv': 'a,b\n',
  };
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  const font = Buffer.from([0, 1, 0, 0, 0, 10, 0x80, 0xff]);
  writeFileSync(join(root, 'ui/fonts/archivo-400.ttf'), font);
  await withServer({ root }, async (port) => {
    const html = await get(port, '/ui/live.html');
    assert.equal(html.status, 200);
    assert.equal(html.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(html.headers['content-security-policy'], "frame-ancestors 'none'");
    assert.equal(html.headers['x-content-type-options'], 'nosniff');
    assert.equal(html.headers['referrer-policy'], 'no-referrer');
    assert.equal(html.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(html.body, files['ui/live.html']);
    assert.equal((await get(port, '/ui/live-main.js')).headers['content-type'], 'text/javascript; charset=utf-8');
    assert.equal((await get(port, '/ui/live.css')).headers['content-type'], 'text/css; charset=utf-8');
    assert.equal((await get(port, '/ui/icon.svg')).headers['content-type'], 'image/svg+xml');
    const ttf = await get(port, '/ui/fonts/archivo-400.ttf');
    assert.deepEqual([ttf.status, ttf.headers['content-type']], [200, 'font/ttf']);
    assert.deepEqual(ttf.raw, font);
    const src = await get(port, '/src/index.js');
    assert.deepEqual([src.status, src.headers['content-type'], src.body], [200, 'text/javascript; charset=utf-8', files['src/index.js']]);
    assert.equal((await get(port, '/ui/live.html?v=2')).status, 200, 'a query is ignored');
    for (const path of ['/src/../adapters/kite/config.js', '/ui/%2e%2e/package.json', '/data/kite/x.csv', '/package.json', '/adapters/kite/config.js',
      '/ui/Upper.html', '/ui/fonts/LICENSE.txt', '/ui/fonts/../live.html', '/ui//live.html', '/ui/live.html/', '/ui/missing.js', '/src/sub/x.js', '/ui/live.htm', '/favicon.ico']) {
      assert.equal((await get(port, path)).status, 404, path);
    }
    const post = await get(port, '/ui/live.html', { method: 'POST' });
    assert.deepEqual([post.status, post.headers.allow], [405, 'GET']);
    assert.equal((await get(port, '/api/status', { method: 'HEAD' })).status, 405);
    assert.equal((await get(port, '/api/status', { method: 'DELETE' })).status, 405);
  });
  await withServer({}, async (port) => {
    for (const path of ['/src/index.js', '/ui/index.html']) assert.equal((await get(port, path)).status, 200, `the repository's ${path}`);
    assert.equal((await get(port, '/ui/README.md')).status, 404);
  });
});

test('SERVE-4 /api/stock returns the payload with revivable records, no-store, 404 for an unknown symbol and no secret', async () => {
  await withServer({}, async (port) => {
    const res = await get(port, '/api/stock?symbol=HINDALCO');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(res.headers['cache-control'], 'no-store');
    for (const secret of [KEY, ACCESS]) assert.ok(!res.body.includes(secret), 'no key or token in the body');
    const body = JSON.parse(res.body);
    assert.deepEqual(Object.keys(body), ['v', 'asOf', 'registry', 'policy', 'feed', 'universe', 'stock']);
    assert.equal(body.v, LIVE_PAYLOAD_VERSION);
    assert.equal(body.v, 1);
    assert.equal(body.asOf, '2026-10-13T10:45:00+05:30');
    assert.deepEqual(body.registry, { mode: 'live', connections: { quotes: 'observed', depth: 'observed', 'instrument-master': 'observed' } });
    assert.deepEqual(body.policy, { ...PROPOSED_POLICY });
    assert.deepEqual(body.feed, {
      state: 'open', since: '2026-10-13T10:44:00+05:30', attempt: 0, nextRetryAt: null, lastMessageAt: '2026-10-13T10:44:59.500+05:30',
      lastError: 'Kite said: bad token ***', restOnly: false, waitsForToday: false, session: { expiresAt: '2026-10-14T06:00:00+05:30', expired: false }, clockSkewMs: 120, dayStatus: 'session',
    });
    assert.deepEqual(body.universe, {
      date: DATE, stocks: 2, withQuote: 1, withBook: 1, withFutures: 1,
      excluded: [{ kind: 'LiquiditySnapshot', code: 'tick_misaligned', field: cleanText(UNSAFE_FIELD), symbol: 'M&M' }], excludedTotal: 1,
    });
    assert.equal(body.universe.excluded[0].field.length, 80, 'free text is capped at 80 characters');
    assert.ok(!body.universe.excluded[0].field.includes('‮'), 'and stripped of unsafe characters');
    assert.equal(body.stock.symbol, 'HINDALCO');
    const records = body.stock.records.map((r) => reviveRecord(r));
    assert.deepEqual(records.map((r) => r.kind), ['Quote', 'LiquiditySnapshot', 'InstrumentContext']);
    assert.deepEqual(records[0].lastPrice, { minor: 68980, scale: 2 });
    assert.deepEqual(body.stock.checks, []);
    assert.deepEqual(body.stock.history, { kind: 'Unavailable', missingKind: 'HistoricalMatchSet', record: null, reasonCode: 'not_connected', provenance: 'observed' });
    assert.deepEqual(body.stock.history, missingHistory(false));
    assert.equal(missingHistory(true).reasonCode, 'not_loaded');

    const mm = JSON.parse((await get(port, '/api/stock?symbol=M%26M')).body);
    assert.equal(mm.stock.symbol, 'M&M');
    assert.deepEqual(mm.stock.records.map((r) => reviveRecord(r).reasonCode), ['no_data_for_instrument', 'no_data_for_instrument', 'not_connected']);
    for (const path of ['/api/stock?symbol=NOPE', '/api/stock', '/api/stock?symbol=hindalco', '/api/events?symbol=NOPE']) {
      const missing = await get(port, path);
      assert.deepEqual([missing.status, JSON.parse(missing.body)], [404, { error: 'not_in_universe' }], path);
      assert.equal(missing.headers['cache-control'], 'no-store');
    }
    assert.deepEqual(JSON.parse((await get(port, '/api/nothing')).body), { error: 'not_found' });
    const universe = JSON.parse((await get(port, '/api/universe')).body);
    assert.deepEqual(Object.keys(universe), ['v', 'asOf', 'date', 'symbols', 'feed']);
    assert.deepEqual([universe.v, universe.asOf, universe.date, universe.symbols], [1, '2026-10-13T10:45:00+05:30', DATE, ['HINDALCO', 'M&M']]);
    assert.equal(universe.feed.state, 'open');
    const status = JSON.parse((await get(port, '/api/status')).body);
    assert.equal(status.stock, null);
  });
  const plain = livePayload({ store: fakeStore(), feed: FEED, clock: { now: () => NOW }, registry: REGISTRY, policy: PROPOSED_POLICY });
  assert.equal(plain.stock, null);
  assert.equal(plain.asOf, formatIstInstant(NOW));
  assert.deepEqual([cleanText('a‮b\u0000c'), cleanText(''), cleanText(null), cleanText('x'.repeat(100)).length], ['abc', null, null, 80]);
});

test('SERVE-5 /api/events starts with retry: 2000, sends event: stock per tick, stops on close, and refuses a ninth client', async () => {
  const intervals = new Map();
  let seq = 0;
  const setIntervalImpl = (fn, ms) => { seq += 1; intervals.set(seq, { fn, ms }); return seq; };
  const clearIntervalImpl = (id) => { intervals.delete(id); };
  await withServer({ setIntervalImpl, clearIntervalImpl }, async (port) => {
    const one = openEvents(port, '/api/events?symbol=HINDALCO');
    await waitFor(() => one.events().length === 1);
    assert.ok(one.text.startsWith('retry: 2000\n\n'), 'the reconnect delay comes first');
    assert.equal(one.status, 200);
    assert.equal(one.res.headers['content-type'], 'text/event-stream; charset=utf-8');
    assert.equal(one.res.headers['cache-control'], 'no-store');
    assert.equal(intervals.size, 1);
    const [id, interval] = [...intervals][0];
    assert.equal(interval.ms, 1000);
    interval.fn();
    await waitFor(() => one.events().length === 2);
    interval.fn();
    await waitFor(() => one.events().length === 3);
    for (const event of one.events()) {
      assert.equal(event.event, 'stock');
      assert.deepEqual([event.data.v, event.data.stock.symbol], [1, 'HINDALCO']);
      assert.ok(!JSON.stringify(event.data).includes(ACCESS));
    }
    one.close();
    await waitFor(() => !intervals.has(id));

    const clients = [];
    for (let n = 0; n < 8; n += 1) {
      const client = openEvents(port, '/api/events?symbol=M%26M');
      clients.push(client);
      await waitFor(() => client.events().length === 1);
    }
    assert.equal(intervals.size, 8);
    // Read only the ninth answer's status first: a stream that is wrongly opened never ends, and must fail the test, not hang it.
    const ninth = openEvents(port, '/api/events?symbol=HINDALCO');
    await waitFor(() => ninth.status !== null);
    if (ninth.status !== 503) ninth.close();
    assert.equal(ninth.status, 503);
    await waitFor(() => ninth.ended);
    assert.deepEqual(JSON.parse(ninth.text), { error: 'too_many_clients' });
    clients.pop().close();
    await waitFor(() => intervals.size === 7);
    const again = openEvents(port, '/api/events?symbol=HINDALCO');
    await waitFor(() => again.events().length === 1);
    again.close();
    for (const client of clients) client.close();
    await waitFor(() => intervals.size === 0);
  });
});

test(`SERVE-6 '/' redirects to /ui/live.html`, async () => {
  await withServer({}, async (port) => {
    const res = await get(port, '/');
    assert.deepEqual([res.status, res.headers.location], [302, '/ui/live.html']);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
  });
});

test('SERVE-7 the CLI names npm run kite:login for --once, then kite:instruments and kite:universe, then unknown symbols, before any socket or server', async () => {
  assert.deepEqual(parseArgs([]), { symbols: [], port: 4175, stream: true, once: false, store: null, tailnetHost: null });
  assert.deepEqual(parseArgs(['--symbols', 'syna, m&m,,SYNA', '--port', '5000', '--no-stream', '--once', '--store', 'local']),
    { symbols: ['SYNA', 'M&M'], port: 5000, stream: false, once: true, store: 'local', tailnetHost: null });
  assert.throws(() => parseArgs(['--bogus']), /unknown flag --bogus\nusage: npm run live/);
  assert.throws(() => parseArgs(['--port', '80']), /--port must be a port from 1024 to 65535/);
  assert.throws(() => parseArgs(['--store', 'cloud']), /--store must be local or supabase/);
  assert.throws(() => parseArgs(['--symbols']), /missing value for --symbols/);
  assert.deepEqual(liveConnections(false), { quotes: 'observed', depth: 'observed', 'instrument-master': 'observed', 'futures-quotes': 'observed' });
  assert.deepEqual(liveConnections(true), { quotes: 'observed', depth: 'observed', 'instrument-master': 'observed', 'futures-quotes': 'observed', 'daily-bars': 'observed' });

  const { SpyWebSocket, made } = spyWebSocket();
  const fetches = [];
  const lines = [];
  const run = (env, folders, argv = []) => main({
    argv, env, print: (line) => lines.push(line), nowMs: AFTER_HOURS, fetchImpl: fakeKiteFetch(fetches), WebSocketImpl: SpyWebSocket, ...folders,
  });
  const empty = { dataDir: testTempDir('kite-'), universeDir: testTempDir('universe-') };
  const results = [];
  const listens = await countListens(async () => {
    const env = cliEnv();
    results.push(await run(env, empty, ['--once']));
    assert.ok(lines.at(-1).includes('run npm run kite:login'), lines.at(-1));
    writeSession(env, '2026-10-13T00:30:00.000Z');
    results.push(await run(env, empty, ['--once']));
    assert.match(lines.at(-1), /expired .*run npm run kite:login/);
    // Without --once no session is no reason to stop (the page opens logged out); no universe at all is.
    results.push(await run(env, empty));
    assert.match(lines.at(-3), /expired .*run npm run kite:login/);
    assert.deepEqual(lines.slice(-2), ['No watched universe for 2026-10-13.', 'run npm run kite:instruments, then npm run kite:universe']);
    writeSession(env, new Date(EXPIRES).toISOString());
    results.push(await run(env, empty));
    assert.equal(lines.at(-1), 'run npm run kite:instruments, then npm run kite:universe');
    assert.equal(lines.at(-2), 'No watched universe for 2026-10-13.');
    // --once reads today's prices, so the newest universe of another day does not do.
    results.push(await main({ argv: ['--once'], env, print: (line) => lines.push(line), nowMs: Date.parse('2026-10-14T05:00:00+05:30'),
      fetchImpl: fakeKiteFetch(fetches), WebSocketImpl: SpyWebSocket, ...cliFolders() }));
    assert.equal(lines.at(-2), 'No watched universe for 2026-10-14.');
    results.push(await run(env, cliFolders(), ['--symbols', 'SYNA,NOPE,zzz']));
    assert.equal(lines.at(-1), 'Not in the watched universe of 2026-10-13: NOPE, ZZZ');
  });
  assert.deepEqual(results, [
    { ok: false, reason: 'session' }, { ok: false, reason: 'session' }, { ok: false, reason: 'instruments' }, { ok: false, reason: 'instruments' },
    { ok: false, reason: 'instruments' }, { ok: false, reason: 'symbols', unknown: ['NOPE', 'ZZZ'] },
  ]);
  assert.deepEqual([listens.length, made.length, fetches.length], [0, 0, 0], 'no server, socket or Kite request');
  for (const line of lines) assert.ok(!line.includes(ACCESS) && !line.includes(KEY), 'no secret is printed');
});

test('SERVE-8 cached history reaches stock.history and the policy gains latestFinalBarDate; no store reads not_connected; one read per symbol per 300 s', async () => {
  const clock = fakeClock(NOW);
  const calls = { HINDALCO: 0, 'M&M': 0 };
  let finals = 0;
  const RESULT = JSON.parse(JSON.stringify(FIXTURE_HISTORY.HINDALCO));
  const provider = {
    connected: true,
    forSymbol: async (symbol) => { calls[symbol] += 1; return symbol === 'HINDALCO' ? RESULT : null; },
    latestFinalBarDate: async () => { finals += 1; return '2026-10-09'; },
  };
  await withServer({ clock, historyProvider: provider }, async (port) => {
    const stock = async (symbol) => JSON.parse((await get(port, `/api/stock?symbol=${encodeURIComponent(symbol)}`)).body);
    const first = await stock('HINDALCO');
    assert.deepEqual(first.stock.history, RESULT);
    assert.deepEqual(first.policy, { ...PROPOSED_POLICY, latestSessionDate: '2026-10-09', latestFinalBarDate: '2026-10-09' });
    assert.deepEqual((await stock('M&M')).stock.history, { kind: 'Unavailable', missingKind: 'HistoricalMatchSet', record: null, reasonCode: 'not_loaded', provenance: 'observed' });
    for (let n = 0; n < 3; n += 1) {
      clock.advance(60000);
      await stock('HINDALCO');
      await stock('M&M');
    }
    assert.deepEqual([calls.HINDALCO, calls['M&M'], finals], [1, 1, 1], 'one provider call per symbol within 300 s');
    clock.advance(HISTORY_CACHE_MS - 180000);
    assert.deepEqual((await stock('HINDALCO')).stock.history, RESULT);
    assert.deepEqual([calls.HINDALCO, finals], [2, 2], 'read again after 300 s');
    const status = JSON.parse((await get(port, '/api/status')).body);
    assert.equal(status.policy.latestFinalBarDate, '2026-10-09');
    assert.equal(calls.HINDALCO, 2, 'the status payload reads no history');
  });

  await withServer({ historyProvider: historyProviderFor(null, new Map()) }, async (port) => {
    const body = JSON.parse((await get(port, '/api/stock?symbol=HINDALCO')).body);
    assert.equal(body.stock.history.reasonCode, 'not_connected');
    assert.deepEqual(body.policy, { ...PROPOSED_POLICY });
  });

  const logged = [];
  const broken = { connected: true, forSymbol: async () => { throw new Error('store offline'); }, latestFinalBarDate: async () => '2026-10-14' };
  await withServer({ historyProvider: broken, log: (line) => logged.push(line) }, async (port) => {
    const body = JSON.parse((await get(port, '/api/stock?symbol=HINDALCO')).body);
    assert.equal(body.stock.history.reasonCode, 'not_loaded');
    assert.deepEqual(body.policy, { ...PROPOSED_POLICY }, 'a final bar date after today is ignored');
  });
  assert.deepEqual(logged, ['kite-live: past comparison of HINDALCO not read (store offline)']);

  const store = makeLocalStore({ dir: testTempDir('store-'), now: () => NOW });
  await store.putResult({
    instrumentKey: 'NSE:EQ:HINDALCO:EQ', ruleVersion: HISTORY_RULE_VERSION, resultKind: 'comparison', asOfDate: DATE, referenceDate: '2026-10-08',
    seriesFingerprint: RESULT.seriesFingerprint, calendarFingerprint: RESULT.calendarFingerprint, cacheKey: RESULT.cacheKey, engineVersion: RESULT.engineVersion,
    result: RESULT, computedAt: '2026-10-13T09:00:00+05:30', provenance: 'synthetic',
  });
  const wired = historyProviderFor(store, new Map([['HINDALCO', STOCK], ['M&M', MM]]));
  assert.equal(wired.connected, true);
  assert.deepEqual(await wired.forSymbol('HINDALCO'), RESULT);
  assert.equal(await wired.forSymbol('M&M'), null);
  assert.equal(await wired.forSymbol('NOPE'), null);
  assert.equal(await wired.latestFinalBarDate(), null);
  const none = historyProviderFor(null, new Map());
  assert.deepEqual([none.connected, await none.forSymbol('HINDALCO'), await none.latestFinalBarDate()], [false, null, null]);
});

test('SERVE-9 --once prints Now, book sides, futures lines and exclusions by code, and opens no socket or server', { skip: NEEDS_INTEGRATION }, async () => {
  const env = cliEnv();
  writeSession(env, new Date(EXPIRES).toISOString());
  const { SpyWebSocket, made } = spyWebSocket();
  const fetches = [];
  const lines = [];
  let result;
  const listens = await countListens(async () => {
    result = await main({
      argv: ['--once', '--symbols', 'SYNA,SYN-AUTO'], env, print: (line) => lines.push(line), nowMs: AFTER_HOURS,
      fetchImpl: fakeKiteFetch(fetches), WebSocketImpl: SpyWebSocket, ...cliFolders(),
    });
  });
  assert.deepEqual(result, { ok: true, port: null, once: true });
  assert.deepEqual([listens.length, made.length, fetches.length], [0, 0, 1], 'one REST request; no server or socket');
  assert.deepEqual(new URL(fetches[0].url).searchParams.getAll('i'), ['NSE:SYN&CO', 'NSE:SYN-AUTO', 'NSE:SYNA', 'NFO:SYN&CO26OCTFUT', 'NFO:SYN-AUTO26OCTFUT', 'NFO:SYNA26OCTFUT']);
  const has = (line) => assert.ok(lines.includes(line), `missing line: ${line}\n${lines.join('\n')}`);
  has('Live check 2026-10-13T17:33:00+05:30 · universe 2026-10-13 · 3 stocks watched · day session');
  has('REST quotes: 6 keys in 1 request(s) · 6 applied · 0 missing');
  has('Records: 3 with a quote · 2 with a book · 2 with futures');
  has("Clock skew: this computer is 1.0 s from Kite's Date header");
  has('Excluded tick_misaligned: 1');
  has('Excluded unit_contradiction: 1');
  has('SYNA');
  has('  Now ₹690.15 · as of 15:59:41 · Stale · as of 15:59:41');
  has('  Visible orders · Market closed · as of 17:32:44');
  has('    Sell orders ₹690.15 · Visible · 75 shares · as of 17:32:44');
  has('    No visible buy orders · Visible · as of 17:32:44');
  has('  Futures context · SYNA 27 Oct 2026 FUT · volume 31,500 shares · OI 2,10,000 shares · as of 16:53:09 · As of 16:53:09');
  has('SYN-AUTO');
  has('  Visible orders · Stale · as of 15:29:59');
  has('    Sell orders ₹691.00 · Visible · 75 shares · as of 15:29:59');
  has('    Buy orders ₹689.00 · Visible · 75 shares · as of 15:29:59');
  has('  Futures context · Unavailable · failed the record check');
  has('  record check: InstrumentContext unit_contradiction at volume.value');
  assert.ok(!lines.some((line) => line.startsWith('SYN&CO')), 'only the --symbols stocks are printed');
  for (const line of lines) assert.ok(!line.includes(ACCESS) && !line.includes(KEY), 'no secret is printed');
});

test('SERVE-10 a REST-seeded live store behind the server: revivable records, the failed book with its check, phases and the live registry', { skip: NEEDS_INTEGRATION }, async () => {
  const { universe, instruments } = liveUniverse(DATE);
  const registry = makeSourceRegistry({ mode: 'live', connections: liveConnections(false) });
  const clock = { now: () => AFTER_HOURS };
  const store = createLiveStore({ universe, instruments, registry, clock, log: () => {} });
  store.ingestRest({ ok: true, httpStatus: 200, receiveMs: AFTER_HOURS, data: { ...REST_AFTER_HOURS }, missing: [], kiteDateMs: null, sessionExpired: false, permissionDenied: false, message: null });
  store.buildCycle();
  await withServer({ store, clock, registry }, async (port) => {
    const co = JSON.parse((await get(port, '/api/stock?symbol=SYN%26CO')).body);
    const records = co.stock.records.map((r) => reviveRecord(r));
    assert.deepEqual(records.map((r) => r.kind), ['Quote', 'Unavailable', 'InstrumentContext']);
    assert.equal(records[1].reasonCode, 'failed_validation');
    assert.deepEqual(co.stock.checks, [{ kind: 'LiquiditySnapshot', code: 'tick_misaligned', field: 'bids[0].price' }]);
    assert.equal(co.registry.connections['futures-quotes'], 'observed');
    assert.deepEqual(co.universe.excluded, [
      { kind: 'LiquiditySnapshot', code: 'tick_misaligned', field: 'bids[0].price', symbol: 'SYN&CO' },
      { kind: 'InstrumentContext', code: 'unit_contradiction', field: 'volume.value', symbol: 'SYN-AUTO' },
    ]);
    // At 17:33 every quote is older than maxQuoteAgeMs: none is a current price, though the store keeps all three.
    assert.deepEqual([co.universe.stocks, co.universe.withQuote, co.universe.withBook, co.universe.withFutures, co.universe.excludedTotal], [3, 0, 2, 2, 2]);
    assert.equal(store.summary().withQuote, 3);
    assert.equal(co.feed.dayStatus, 'session');
    const syna = JSON.parse((await get(port, '/api/stock?symbol=SYNA')).body);
    assert.equal(reviveRecord(syna.stock.records[1]).sessionPhase, 'closed');
    assert.deepEqual(JSON.parse((await get(port, '/api/universe')).body).symbols, ['SYN&CO', 'SYN-AUTO', 'SYNA']);
  });
  assert.ok(readFileSync(new URL('../adapters/kite/live-server.js', import.meta.url), 'utf8').includes("'127.0.0.1'"));
});

test('SERVE-11 the coverage line counts only current quotes, and every excluded record including those not listed', { skip: NEEDS_INTEGRATION }, () => {
  const coverageOf = (plain) => buildLiveView(readLivePayload(JSON.parse(JSON.stringify(plain)))).coverage;
  const at = (nowMs, store = fakeStore(), registry = REGISTRY) => livePayload({ store, feed: FEED, clock: { now: () => nowMs }, registry, policy: PROPOSED_POLICY });
  // The quote's exchange time is 10:44:58; maxQuoteAgeMs is 60 s.
  assert.equal(at(NOW).universe.withQuote, 1);
  assert.equal(at(Date.parse('2026-10-13T10:45:58+05:30')).universe.withQuote, 1, 'exactly 60 s old is still current');
  assert.equal(at(Date.parse('2026-10-13T10:45:59+05:30')).universe.withQuote, 0, 'a stale quote is not a current price');
  assert.equal(coverageOf(at(Date.parse('2026-10-13T10:45:59+05:30'))).summary, '2 stocks watched · 0 with a current price · 1 excluded');

  // After hours every kept quote is stale: the store keeps three, the page counts none.
  const { universe, instruments } = liveUniverse(DATE);
  const registry = makeSourceRegistry({ mode: 'live', connections: liveConnections(false) });
  const store = createLiveStore({ universe, instruments, registry, clock: { now: () => AFTER_HOURS }, log: () => {} });
  store.ingestRest({ ok: true, httpStatus: 200, receiveMs: AFTER_HOURS, data: { ...REST_AFTER_HOURS }, missing: [], kiteDateMs: null, sessionExpired: false, permissionDenied: false, message: null });
  store.buildCycle();
  assert.equal(store.summary().withQuote, 3);
  const after = at(AFTER_HOURS, store, registry);
  assert.equal(after.universe.withQuote, 0);
  assert.equal(coverageOf(after).summary, '3 stocks watched · 0 with a current price · 2 excluded');

  // The store lists at most 50 excluded records; the total reaches the page.
  const failures = Array.from({ length: 213 }, (_, i) => ({ symbol: 'M&M', kind: 'LiquiditySnapshot', code: 'tick_misaligned', field: `bids[${i % 5}].price` }));
  const capped = { ...fakeStore(), summary: () => ({ date: DATE, stocks: 2, withQuote: 1, withBook: 1, withFutures: 1, excluded: failures.slice(0, 50), excludedTotal: 213 }) };
  const plain = at(NOW, capped);
  assert.deepEqual([plain.universe.excluded.length, plain.universe.excludedTotal], [50, 213]);
  const coverage = coverageOf(plain);
  assert.equal(coverage.summary, '2 stocks watched · 1 with a current price · 213 excluded');
  assert.equal(coverage.lines.at(-1), '193 more not listed');
});

test('SERVE-12 with --no-stream, a session Kite ends early stops the polling and the page says the session expired', { skip: NEEDS_INTEGRATION }, async () => {
  const env = cliEnv();
  writeSession(env, new Date(EXPIRES).toISOString());
  const { SpyWebSocket, made } = spyWebSocket();
  const fetches = [];
  const answer = fakeKiteFetch(fetches);
  let ended = false;
  const fetchImpl = async (url, init) => {
    if (!ended) return answer(url, init);
    fetches.push({ url, init });
    return { ok: false, status: 403, headers: new Headers(), json: async () => ({ status: 'error', error_type: 'TokenException', message: 'Incorrect api_key or access_token.' }) };
  };
  let now = AFTER_HOURS;
  const intervals = [];
  const lines = [];
  const result = await main({
    argv: ['--no-stream'], env, print: (line) => lines.push(line), nowMs: () => now, fetchImpl, WebSocketImpl: SpyWebSocket, ...cliFolders(),
    listenPort: 0, setIntervalImpl: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearIntervalImpl: () => {},
  });
  assert.equal(result.ok, true);
  try {
    const read = async () => {
      const text = (await get(result.port, '/api/stock?symbol=SYNA')).body;
      return { feed: JSON.parse(text).feed, line: buildLiveView(readLivePayload(text)).header.feed };
    };
    const before = await read();
    assert.deepEqual([before.feed.state, before.feed.restOnly, before.feed.session.expired], ['idle', true, false]);
    assert.equal(before.line, LIVE_COPY.feed.restOnly);
    ended = true;
    now += BUILD.restFallbackMs + 1000;
    const fallback = intervals.find((entry) => entry.ms === BUILD.restFallbackMs);
    fallback.fn();
    await waitFor(() => lines.some((line) => line.includes('REST polling stopped')));
    const after = await read();
    assert.deepEqual([after.feed.state, after.feed.restOnly, after.feed.session.expired], ['session_expired', true, true]);
    assert.equal(after.line, LIVE_COPY.feed.sessionExpired, 'never "prices from periodic quote requests" once polling has stopped');
    const requests = fetches.length;
    now += BUILD.restFallbackMs;
    fallback.fn();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(fetches.length, requests, 'no request after the session ended');
  } finally {
    await result.stop();
  }
  assert.equal(made.length, 0, 'no socket with --no-stream');
});

test('SERVE-13 --tailnet-host adds exactly one Tailscale name and its https origin, for tailscale serve; the server still binds 127.0.0.1', async () => {
  assert.equal(parseArgs(['--tailnet-host', ' Mac.Tail1234.TS.NET ']).tailnetHost, 'mac.tail1234.ts.net');
  for (const bad of ['evil.com', 'ts.net', 'mac.ts.net', 'mac.ts.net.evil.com', '0.0.0.0', 'mac.tail1234.ts.net:443']) {
    assert.throws(() => parseArgs(['--tailnet-host', bad]), /--tailnet-host must be/, bad);
    assert.throws(() => createLiveServer({ store: fakeStore(), registry: REGISTRY, tailnetHost: bad }), TypeError, bad);
  }
  const name = 'mac.tail1234.ts.net';
  const calls = await countListens(async () => {
    await withServer({ tailnetHost: name }, async (port) => {
      const status = async (path, headers) => (await get(port, path, { headers })).status;
      assert.equal(await status('/api/stock?symbol=HINDALCO', { Host: name, Origin: `https://${name}`, 'Sec-Fetch-Site': 'same-origin' }), 200);
      assert.equal(await status('/ui/live.html', { Host: name }), 200);
      assert.equal(await status('/api/status', { Host: 'other.tail1234.ts.net' }), 421);
      assert.equal(await status('/api/status', { Host: name, Origin: `http://${name}` }), 403, 'https only');
      assert.equal(await status('/api/status', { Origin: `http://127.0.0.1:${port}` }), 200, 'the local address still works');
    });
  });
  assert.deepEqual(calls[0].slice(0, 2), [0, '127.0.0.1']);
  await withServer({}, async (port) => assert.equal((await get(port, '/api/status', { headers: { Host: name } })).status, 421, 'refused unless asked for'));
});

test('SERVE-14 with a calls provider, /api/universe and every stock payload carry the latest sealed calls with Now prices; a failing provider only leaves them out', async () => {
  const seal = {
    dataDate: '2026-10-12', sealedAt: '2026-10-13T03:18:33.331Z', insertedAt: '2026-10-13T03:20:16.969Z', ruleSetId: 'rs-720102371efd', prevHash: '0'.repeat(64), reasons: {},
    bars: { HINDALCO: [{ date: '2026-10-12', high: '890', low: '880', close: '886' }] },
    buying: [{ rank: 1, symbol: 'HINDALCO', zoneLow: '880.00', zoneHigh: '889.00', baseDate: '2026-10-07', zoneDay: 3, close: '886', volumeRatioHundredths: 320 }],
    selling: [{ rank: 1, symbol: 'M&M', zoneLow: '1000.0', zoneHigh: '1010.0', baseDate: '2026-10-08', zoneDay: 2, close: '1001', volumeRatioHundredths: 210 }],
  };
  await withServer({ callsProvider: { latest: async () => seal } }, async (port) => {
    const universe = JSON.parse((await get(port, '/api/universe')).body);
    assert.deepEqual(universe.calls.rows.map((r) => [r.side, r.rank, r.symbol, r.now]), [
      ['buying', 1, 'HINDALCO', { price: formatPrice(QUOTE.lastPrice), at: QUOTE.exchangeTime }], ['selling', 1, 'M&M', null]]);
    assert.deepEqual([universe.calls.dataDate, universe.calls.insertedAt, universe.calls.ruleSetId], ['2026-10-12', '2026-10-13T03:20:16.969Z', 'rs-720102371efd']);
    assert.deepEqual(universe.calls.rows.map((r) => r.bars), [[{ date: '2026-10-12', high: '890', low: '880', close: '886' }], []]);
    assert.deepEqual(JSON.parse((await get(port, '/api/stock?symbol=HINDALCO')).body).calls, universe.calls);
  });
  await withServer({ callsProvider: { latest: async () => { throw new Error('store down'); } } }, async (port) => {
    const res = await get(port, '/api/stock?symbol=HINDALCO');
    assert.deepEqual([res.status, JSON.parse(res.body).calls], [200, undefined]);
  });
  await withServer({}, async (port) => assert.equal(JSON.parse((await get(port, '/api/universe')).body).calls, undefined));

  let reads = 0;
  let t = 0;
  let down = false;
  const sealJson = (date, symbol) => JSON.stringify({ dataDate: date, buying: [{ symbol }], selling: [] });
  const barQueries = [];
  const sealsStore = {
    getSeals: async ({ ruleSetId }) => {
      reads += 1;
      if (down) throw new Error('store down');
      assert.equal(ruleSetId, 'rs-720102371efd');
      return [{ sealJson: sealJson('2026-10-12', 'SYNA'), insertedAt: 'a' }, { sealJson: sealJson('2026-10-13', 'HINDALCO'), insertedAt: '2026-10-14T03:00:00.000Z' }];
    },
    getBars: async (q) => { barQueries.push(q); return { bars: [{ sessionDate: '2026-10-13', open: '880', high: '890', low: '879', close: '886', volume: 5 }] }; },
  };
  const provider = callsProviderFor(sealsStore, { now: () => t });
  assert.deepEqual(await provider.latest(), {
    dataDate: '2026-10-13', buying: [{ symbol: 'HINDALCO' }], selling: [], insertedAt: '2026-10-14T03:00:00.000Z',
    bars: { HINDALCO: [{ date: '2026-10-13', high: '890', low: '879', close: '886' }] },
  }, 'the newest seal, its insert time and each call\'s bars');
  assert.deepEqual(barQueries, [{ instrumentKey: 'NSE:EQ:HINDALCO:EQ', from: '2026-08-29', to: '2026-10-13' }]);
  t = 59999;
  await provider.latest();
  assert.equal(reads, 1, 'read at most once a minute');
  t = 60000;
  down = true;
  await assert.rejects(provider.latest(), /store down/);
  t = 60001;
  assert.equal((await provider.latest()).dataDate, '2026-10-13', 'after a failed read the last good seal is kept for a minute, with no new read');
  assert.equal(reads, 2);
  assert.equal(callsProviderFor(null), null);
  assert.equal(callsProviderFor(sealsStore, { ruleSet: { constantsHash: null } }), null, 'nothing before the freeze');
});

test('SERVE-15 a slow or failing seal read never holds up a payload: one read runs at a time, and the last good seal is served meanwhile', async () => {
  const sealOf = (symbol) => ({ dataDate: '2026-10-12', sealedAt: '2026-10-13T03:18:33.331Z', ruleSetId: 'rs-720102371efd', buying: [{ rank: 1, symbol }], selling: [] });
  const reads = [];
  const latest = () => new Promise((resolve, reject) => { reads.push({ resolve, reject }); });
  await withServer({ callsProvider: { latest } }, async (port) => {
    const shown = async (path = '/api/stock?symbol=HINDALCO') => (JSON.parse((await get(port, path)).body).calls?.rows ?? []).map((r) => r.symbol);
    assert.equal(reads.length, 1, 'the first read starts when the server listens');
    assert.deepEqual(await shown('/api/universe'), [], 'no seal yet, and the first read is not waited for');
    reads[0].resolve(sealOf('HINDALCO'));
    assert.deepEqual(await shown(), ['HINDALCO']);
    assert.deepEqual(await shown(), ['HINDALCO'], 'served while the next read hangs');
    assert.equal(reads.length, 2, 'one read at a time');
    reads[1].reject(new Error('store down'));
    assert.deepEqual(await shown('/api/universe'), ['HINDALCO'], 'a failed read keeps the last good seal');
    reads[2].resolve(sealOf('M&M'));
    assert.deepEqual(await shown(), ['M&M']);
  });
});


test('SERVE-16 the vendored chart engine is served from ui/vendor/ as JavaScript, pinned to KLineChart 10.0.3; its licence texts and deeper paths are not', async () => {
  const root = testTempDir('vendor-');
  mkdirSync(join(root, 'ui/vendor/sub'), { recursive: true });
  for (const name of ['klinecharts.js', 'klinecharts-LICENSE.txt', 'sub/x.js']) writeFileSync(join(root, 'ui/vendor', name), `// ${name}\n`);
  await withServer({ root }, async (port) => {
    const js = await get(port, '/ui/vendor/klinecharts.js');
    assert.deepEqual([js.status, js.headers['content-type'], js.headers['x-content-type-options'], js.body], [200, 'text/javascript; charset=utf-8', 'nosniff', '// klinecharts.js\n']);
    for (const path of ['/ui/vendor/klinecharts-LICENSE.txt', '/ui/vendor/sub/x.js', '/ui/vendor/../vendor/klinecharts.js', '/ui/vendor/Klinecharts.js', '/ui/vendor/']) {
      assert.equal((await get(port, path)).status, 404, path);
    }
  });
  await withServer({}, async (port) => {
    const real = await get(port, '/ui/vendor/klinecharts.js');
    assert.deepEqual([real.status, createHash('sha256').update(real.raw).digest('hex')], [200, 'c985a3b4a784ed526a1ab67d6021e385e532c80ae524a33c5a548abc38ab3818'],
      "the repository's copy is npm's klinecharts@10.0.3 dist/umd/klinecharts.min.js");
  });
});

/** n daily bars as the store keeps them, on consecutive weekdays up to 12 Oct 2026, closes rising by ₹1 from ₹600. */
function storedBars(n) {
  const dates = [];
  for (let d = '2026-10-12'; dates.length < n; d = addDays(d, -1)) if (dayDiff('1970-01-05', d) % 7 < 5) dates.unshift(d);
  return dates.map((date, i) => ({ date, open: `${599 + i}.50`, high: `${601 + i}`, low: `${598 + i}.05`, close: `${600 + i}`, volume: 1000 + i }));
}

test('SERVE-17 a stock payload carries its latest 250 daily bars, read once per 300 s, and its own result in the latest seal; /api/universe and /api/status carry neither', async () => {
  assert.deepEqual([CHART_BARS, CHART_SPAN_DAYS], [250, 400]);
  const clock = fakeClock(NOW);
  const reads = [];
  const bars = storedBars(260);
  const provider = {
    connected: true, forSymbol: async () => null, latestFinalBarDate: async () => null,
    barsFor: async (symbol, from) => { reads.push([symbol, from]); return symbol === 'HINDALCO' ? bars : []; },
  };
  const seal = {
    dataDate: '2026-10-12', sealedAt: '2026-10-13T03:18:33.331Z', insertedAt: '2026-10-13T03:20:16.969Z', ruleSetId: 'rs-720102371efd', bars: {},
    buying: [{ rank: 1, symbol: 'HINDALCO', zoneLow: '880.00', zoneHigh: '889.00', baseDate: '2026-10-07', zoneDay: 3, close: '886', volumeRatioHundredths: 320 }], selling: [],
    reasons: { HINDALCO: { buying: { reason: 'shortlisted', rank: 1 }, selling: { reason: 'no_zone' } }, 'M&M': { buying: { reason: 'volume' }, selling: { reason: 'volume' } } },
  };
  await withServer({ clock, historyProvider: provider, callsProvider: { latest: async () => seal } }, async (port) => {
    const stock = async (symbol) => JSON.parse((await get(port, `/api/stock?symbol=${encodeURIComponent(symbol)}`)).body);
    const first = await stock('HINDALCO');
    assert.equal(first.stock.bars.length, CHART_BARS, 'the latest 250 of 260');
    assert.deepEqual([first.stock.bars[0], first.stock.bars.at(-1)], [bars[10], bars[259]]);
    assert.deepEqual(reads, [['HINDALCO', addDays(DATE, -CHART_SPAN_DAYS)]], 'from 400 calendar days before the IST date');
    assert.deepEqual(first.calls.reasons, { HINDALCO: { buying: { reason: 'shortlisted', rank: 1 }, selling: { reason: 'no_zone' } } }, 'this stock\'s result only');
    // The fake store's book has no session phase, which the page refuses; the bars are what this reads back.
    const page = readLivePayload({ ...first, stock: { ...first.stock, records: first.stock.records.filter((r) => r.kind === 'Quote') } });
    assert.deepEqual(page.stock.bars.at(-1), { date: '2026-10-12', open: { minor: 85850, scale: 2 }, high: { minor: 860, scale: 0 }, low: { minor: 85705, scale: 2 }, close: { minor: 859, scale: 0 }, volume: 1259 });
    assert.equal(buildLiveView(page).stock.chart.candles.bars.length, CHART_BARS);
    assert.deepEqual((await stock('M&M')).calls.reasons, { 'M&M': { buying: { reason: 'volume' }, selling: { reason: 'volume' } } });
    for (let n = 0; n < 3; n += 1) {
      clock.advance(60000);
      await stock('HINDALCO');
    }
    assert.equal(reads.filter(([s]) => s === 'HINDALCO').length, 1, 'one read per symbol within 300 s');
    clock.advance(HISTORY_CACHE_MS - 180000);
    await stock('HINDALCO');
    assert.equal(reads.filter(([s]) => s === 'HINDALCO').length, 2, 'read again after 300 s');
    const universe = JSON.parse((await get(port, '/api/universe')).body);
    const status = JSON.parse((await get(port, '/api/status')).body);
    assert.deepEqual([universe.calls.reasons, status.calls.reasons, status.stock], [undefined, undefined, null]);
    assert.equal(reads.length, 3, 'neither reads bars');
  });

  const logged = [];
  const broken = { ...provider, barsFor: async () => { throw new Error('store offline'); } };
  await withServer({ historyProvider: broken, log: (line) => logged.push(line) }, async (port) => {
    assert.deepEqual(JSON.parse((await get(port, '/api/stock?symbol=HINDALCO')).body).stock.bars, []);
  });
  assert.deepEqual(logged, ['kite-live: daily bars of HINDALCO not read (store offline)']);
  await withServer({}, async (port) => assert.deepEqual(JSON.parse((await get(port, '/api/stock?symbol=HINDALCO')).body).stock.bars, [], 'no store, no bars'));

  const queries = [];
  const fakeStore = { getBars: async (q) => { queries.push(q); return { state: {}, bars: [{ sessionDate: '2026-10-12', open: '880', high: '890', low: '879', close: '886', volume: 5, closeCheck: 'matches' }] }; } };
  const wired = historyProviderFor(fakeStore, new Map([['HINDALCO', STOCK]]));
  assert.deepEqual(await wired.barsFor('HINDALCO', '2025-09-08'), [{ date: '2026-10-12', open: '880', high: '890', low: '879', close: '886', volume: 5 }]);
  assert.deepEqual(await wired.barsFor('NOPE', '2025-09-08'), []);
  assert.deepEqual(queries, [{ instrumentKey: 'NSE:EQ:HINDALCO:EQ', from: '2025-09-08' }], 'usable bars of the watched stock only');
  assert.deepEqual(await historyProviderFor(null, new Map()).barsFor('HINDALCO', '2025-09-08'), []);
});

test('SERVE-18 data/board.json, which npm run calls writes, is served as JSON, so the nav opens the Calls tab from the live page; nothing else in data/ is', async () => {
  const root = testTempDir('board-');
  mkdirSync(join(root, 'data/kite'), { recursive: true });
  for (const [path, text] of [['data/board.json', '{"v":1}'], ['data/other.json', '{}'], ['data/kite/x.csv', 'a,b\n']]) writeFileSync(join(root, path), text);
  await withServer({ root }, async (port) => {
    const board = await get(port, '/data/board.json');
    assert.deepEqual([board.status, board.headers['content-type'], board.headers['x-content-type-options'], board.body], [200, 'application/json; charset=utf-8', 'nosniff', '{"v":1}']);
    for (const path of ['/data/other.json', '/data/kite/x.csv', '/data/board.json/', '/data/Board.json', '/data/../data/board.json', '/ui/board.json']) {
      assert.equal((await get(port, path)).status, 404, path);
    }
  });
  await withServer({ root: testTempDir('no-board-') }, async (port) => assert.equal((await get(port, '/data/board.json')).status, 404, 'before npm run calls writes it'));
});

test('SERVE-19 /kite/login sends a click on the page\'s Log in link to where the login hook says, never cached; another site, a fetch or an image, the tailnet name and no hook are refused', async () => {
  assert.equal(LOGIN_PATH, '/kite/login');
  const html = readFileSync(new URL('../ui/live.html', import.meta.url), 'utf8');
  assert.ok(html.includes(`href="${LOGIN_PATH}"`), 'the page links to this route');
  const calls = [];
  let answer = 'https://kite.zerodha.com/connect/login?v=3&api_key=kitekey0abc123';
  const name = 'mac.tail1234.ts.net';
  await withServer({ tailnetHost: name, login: async () => { calls.push('login'); return answer; } }, async (port) => {
    const click = { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-User': '?1' };
    const res = await get(port, LOGIN_PATH, { headers: click });
    assert.deepEqual([res.status, res.headers.location, res.headers['cache-control'], res.headers['referrer-policy']], [302, answer, 'no-store', 'no-referrer']);
    assert.equal((await get(port, LOGIN_PATH)).status, 302, 'typed in, without Sec-Fetch headers');
    for (const headers of [
      { ...click, 'Sec-Fetch-Site': 'cross-site' }, { ...click, 'Sec-Fetch-Site': 'same-site' },
      { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' }, { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors' },
    ]) {
      assert.deepEqual([(await get(port, LOGIN_PATH, { headers })).status, calls.length], [403, 2], JSON.stringify(headers));
    }
    assert.equal((await get(port, LOGIN_PATH, { headers: { ...click, Host: name } })).status, 403, 'Kite redirects to 127.0.0.1: a login works on this computer only');
    assert.equal((await get(port, LOGIN_PATH, { headers: { Origin: 'http://evil.test' } })).status, 403);
    assert.equal((await get(port, LOGIN_PATH, { method: 'POST' })).status, 405);
    answer = null;
    assert.deepEqual(JSON.parse((await get(port, LOGIN_PATH)).body), { error: 'login_unavailable' });
    assert.equal(calls.length, 3);
  });
  await withServer({}, async (port) => assert.equal((await get(port, LOGIN_PATH)).status, 404, 'no login hook, no route'));
});

test('SERVE-20 without a session the page opens logged out with the sealed calls; its Log in link takes Kite\'s redirect in this process, and prices start without a restart', async () => {
  const storeDir = testTempDir('store-');
  const sealJson = JSON.stringify({
    dataDate: '2026-10-12', sealedAt: '2026-10-13T03:18:33.331Z', ruleSetId: 'rs-720102371efd', prevHash: '0'.repeat(64), reasons: {},
    buying: [{ rank: 1, symbol: 'SYNA', zoneLow: '680.00', zoneHigh: '689.00', baseDate: '2026-10-07', zoneDay: 3, close: '686', volumeRatioHundredths: 320 }], selling: [],
  });
  await makeLocalStore({ dir: storeDir, now: () => AFTER_HOURS }).putSeal({
    ruleSetId: 'rs-720102371efd', dataDate: '2026-10-12', sealJson, hash: 'a'.repeat(64), prevHash: '0'.repeat(64), sealedAt: '2026-10-13T03:18:33.331Z',
  });
  const SECRET = 'kitesecret0abc456';
  const env = { ...cliEnv(), KITE_API_SECRET: SECRET, KITE_REDIRECT_PORT: String(await freePort()), MX_STORE_DIR: storeDir };
  const fetches = [];
  const quote = fakeKiteFetch(fetches);
  const fetchImpl = async (url, init) => {
    if (url !== 'https://api.kite.trade/session/token') return quote(url, init);
    fetches.push({ url, init });
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ status: 'success', data: { access_token: ACCESS, user_id: 'AB1234', user_name: 'Test User' } }) };
  };
  const { SpyWebSocket, made } = spyWebSocket();
  const held = heldIntervals();
  const lines = [];
  const result = await main({
    argv: ['--no-stream', '--store', 'local'], env, print: (line) => lines.push(line), nowMs: AFTER_HOURS, fetchImpl, WebSocketImpl: SpyWebSocket, ...cliFolders(),
    listenPort: 0, setIntervalImpl: held.setIntervalImpl, clearIntervalImpl: held.clearIntervalImpl,
  });
  assert.equal(result.ok, true, lines.join('\n'));
  try {
    assert.ok(lines.includes('no Kite session yet: run npm run kite:login'), lines.join('\n'));
    assert.ok(lines.some((line) => line.startsWith('Not logged in to Kite: use the page\'s Log in to Kite link')), lines.join('\n'));
    const status = async () => {
      const text = (await get(result.port, '/api/status')).body;
      return { text, feed: JSON.parse(text).feed, header: buildLiveView(readLivePayload(text)).header };
    };
    const before = await status();
    assert.deepEqual([before.feed.state, before.feed.waitsForToday, before.header.feed, before.header.login, before.header.outdated],
      ['logged_out', true, LIVE_COPY.feed.loggedOut, true, null]);
    const unasked = JSON.parse((await get(result.port, '/api/stock?symbol=SYNA')).body);
    assert.deepEqual(unasked.registry.connections, { 'instrument-master': 'observed', 'daily-bars': 'observed' }, 'Kite is not asked before a login');
    assert.deepEqual(unasked.stock.records.map((r) => r.reasonCode), ['not_connected', 'not_connected', 'not_connected'], 'source not connected, never no data');
    assert.equal(buildLiveView(readLivePayload(unasked)).stock.chart.candles, null, 'no bars stored in this test');
    let universe;
    for (let n = 0; n < 200 && universe?.calls === undefined; n += 1) universe = JSON.parse((await get(result.port, '/api/universe')).body);
    assert.deepEqual(universe.calls.rows.map((r) => [r.side, r.symbol, r.now]), [['buying', 'SYNA', null]], 'the latest seal\'s calls, with no price yet');
    assert.deepEqual([fetches.length, held.intervals.map((t) => t.ms)], [0, [WAIT_CHECK_MS]], 'no Kite request and only the wait for a session');

    const click = { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
    const sent = await get(result.port, LOGIN_PATH, { headers: click });
    assert.deepEqual([sent.status, sent.headers.location], [302, loginUrl(KEY)]);
    assert.equal((await get(result.port, LOGIN_PATH, { headers: click })).status, 302, 'a second click while the helper waits');
    const redirect = await get(Number(env.KITE_REDIRECT_PORT), '/kite/callback?action=login&status=success&request_token=req12345abc');
    assert.equal(redirect.status, 200);
    assert.match(redirect.body, /Logged in to Kite\. Session valid until 2026-10-14T00:30:00\.000Z\./);
    for (let n = 0; n < 200 && (await status()).feed.state === 'logged_out'; n += 1) await new Promise((resolve) => setTimeout(resolve, 5));

    const after = await status();
    assert.deepEqual([after.feed.state, after.feed.restOnly, after.feed.waitsForToday, after.feed.session.expiresAt, after.header.login, after.header.feed],
      ['idle', true, false, '2026-10-14T06:00:00+05:30', false, LIVE_COPY.feed.restOnly]);
    assert.deepEqual(fetches.map((f) => new URL(f.url).pathname), ['/session/token', '/quote'], 'the token exchange, then the REST seed');
    const saved = JSON.parse(readFileSync(sessionFile(env), 'utf8'));
    assert.deepEqual([saved.accessToken, statSync(sessionFile(env)).mode & 0o777], [ACCESS, 0o600]);
    const stock = (await get(result.port, '/api/stock?symbol=SYNA')).body;
    assert.equal(reviveRecord(JSON.parse(stock).stock.records[0]).kind, 'Quote', 'prices started in the same process');
    assert.deepEqual(Object.keys(JSON.parse(stock).registry.connections).sort(), ['daily-bars', 'depth', 'futures-quotes', 'instrument-master', 'quotes']);
    assert.deepEqual(held.intervals.map((t) => t.ms), [WAIT_CHECK_MS, BUILD.cycleMs, BUILD.futuresPollMs, BUILD.restFallbackMs, BUILD.logEveryMs]);
    assert.equal((await get(result.port, LOGIN_PATH, { headers: click })).headers.location, '/ui/live.html', 'once prices run the link goes back to the page');
    for (const text of [before.text, after.text, stock, ...lines]) {
      for (const secret of [ACCESS, KEY, SECRET]) assert.ok(!text.includes(secret), 'no key, secret or token in a payload or a printed line');
    }
  } finally {
    await result.stop();
  }
  assert.equal(made.length, 0);
});

test('SERVE-21 before today\'s universe is built the page shows the newest saved one and says so; with a session and today\'s universe it switches to it and prices start', async () => {
  const env = cliEnv();
  const folders = cliFolders();
  const fetches = [];
  const held = heldIntervals();
  const lines = [];
  let now = Date.parse('2026-10-14T08:00:00+05:30');
  const result = await main({
    argv: ['--no-stream'], env, print: (line) => lines.push(line), nowMs: () => now, fetchImpl: fakeKiteFetch(fetches), WebSocketImpl: spyWebSocket().SpyWebSocket, ...folders,
    listenPort: 0, setIntervalImpl: held.setIntervalImpl, clearIntervalImpl: held.clearIntervalImpl,
  });
  assert.equal(result.ok, true, lines.join('\n'));
  try {
    assert.ok(lines.includes('No watched universe for 2026-10-14 yet (npm run kite:universe builds it after 09:00): showing the newest, of 2026-10-13'), lines.join('\n'));
    const read = async () => {
      const text = (await get(result.port, '/api/stock?symbol=SYNA')).body;
      return { payload: JSON.parse(text), view: buildLiveView(readLivePayload(text)) };
    };
    const shown = await read();
    assert.deepEqual([shown.payload.universe.date, shown.payload.feed.state, shown.view.header.login], ['2026-10-13', 'logged_out', true]);
    assert.equal(shown.view.header.outdated, "Watched list of 13 Oct 2026, the newest saved · today's replaces it once npm run kite:universe builds it after 09:00");
    assert.deepEqual(shown.payload.stock.records.map((r) => r.reasonCode), ['not_connected', 'not_connected', 'not_connected'], 'no price on another day\'s tokens');
    const wait = held.intervals.find((t) => t.ms === WAIT_CHECK_MS);

    // A session saved by another helper (npm run kite:login, the morning job) is taken; today's universe is still missing.
    writeSession(env, '2026-10-15T00:30:00.000Z');
    await wait.fn();
    const waiting = await read();
    assert.deepEqual([waiting.payload.feed.state, waiting.payload.universe.date, waiting.view.header.login, fetches.length], ['idle', '2026-10-13', false, 0]);

    // The morning job builds today's universe: the server switches to it and starts prices, no restart.
    now = Date.parse('2026-10-14T09:45:00+05:30');
    cliFolders('2026-10-14', folders);
    await wait.fn();
    assert.ok(lines.includes('kite-live: now watching the universe of 2026-10-14 · 3 stocks (reload the page for its list)'), lines.join('\n'));
    const live = await read();
    assert.deepEqual([live.payload.universe.date, live.payload.feed.waitsForToday, live.view.header.outdated], ['2026-10-14', false, null]);
    assert.equal(JSON.parse((await get(result.port, '/api/universe')).body).date, '2026-10-14');
    assert.deepEqual(fetches.map((f) => new URL(f.url).pathname), ['/quote'], 'one REST seed of today\'s universe');
    await wait.fn();
    assert.equal(fetches.length, 1, 'once prices run, the wait does nothing');
  } finally {
    await result.stop();
  }
});
