// The in-memory live store (adapters/kite/live-store.js) and the REST quote client
// (adapters/kite/rest-quote.js) on a synthetic three-stock universe, synthetic packets and
// REST entries, and manual clocks. No network. Tests that read slots holding a failed
// record, or that need phases in records, skip until INTEGRATE lands the shared edits
// (decision D02); everything else runs now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SOURCE_IDS, RECORD_FIELDS, makeSourceRegistry, evidenceLabel, evidenceLine } from '../src/index.js';
import { SEP } from '../src/text.js';
import { SESSION_PHASES } from '../src/session.js';
import { createLiveStore, BUILD, LIVE_KINDS, EXCLUDED_CAP } from '../adapters/kite/live-store.js';
import { QUOTE_LIMITS, quotePath, createQuoteClient } from '../adapters/kite/rest-quote.js';
import { buildLiveRecord } from '../adapters/kite/live-map.js';
import { liveConnections } from '../adapters/kite/live.js';
import { fullPacket, quotePacket, indexPacket, frame, restEntry, BUY, SELL, istSeconds } from './_support/kite-packets.js';
import { fakeClock, liveUniverse, LIVE_TOKENS, FIRST_NFO_TOKEN } from './_support/fake-kite-ws.js';
import { scan } from './_support/scan.js';

const NEEDS_INTEGRATION = !SOURCE_IDS.includes('futures-quotes') && 'needs INTEGRATE shared edits';
const PHASES_READY = RECORD_FIELDS.LiquiditySnapshot.optional.includes('sessionPhase');

const DATE = '2026-10-13';
const at = (hms, date = DATE) => Date.parse(`${date}T${hms}+05:30`);
const sec = (hms, date = DATE) => istSeconds(date, hms);
const { universe, instruments } = liveUniverse(DATE);
// The registry of a live run without a store; until INTEGRATE adds futures-quotes, its id is left out.
const REGISTRY = makeSourceRegistry({
  mode: 'live', connections: Object.fromEntries(Object.entries(liveConnections(false)).filter(([id]) => SOURCE_IDS.includes(id))),
});

const SYNA = LIVE_TOKENS.SYNA;
const CO = LIVE_TOKENS['SYN&CO'];
const AUTO = LIVE_TOKENS['SYN-AUTO'];
// Depth on each stock's own grid: SYNA ₹0.05 (BUY and SELL), SYN&CO ₹0.10, SYN-AUTO ₹1.
const ON_GRID = Object.freeze({
  [SYNA]: {},
  [CO]: { buy: [{ quantity: 300, price: 68970, orders: 2 }], sell: [{ quantity: 300, price: 68990, orders: 1 }] },
  [AUTO]: { lastPrice: 69000, buy: [{ quantity: 75, price: 68900, orders: 2 }, { quantity: 150, price: 68800, orders: 1 }], sell: [{ quantity: 75, price: 69100, orders: 1 }] },
});

/** A full packet for a token, with its exchange and last-trade time at `ms` (whole seconds). */
const packetAt = (token, ms, over = {}) => fullPacket({
  token, exchangeTime: Math.floor(ms / 1000), lastTradeTime: Math.floor(ms / 1000), ...ON_GRID[token], ...over,
});

function makeStore({ start = at('10:44:59'), clock = fakeClock(start), ...over } = {}) {
  const lines = [];
  const builds = [];
  const buildRecord = (kind, input) => {
    const result = buildLiveRecord(kind, input);
    builds.push({ kind, input, result });
    return result;
  };
  const store = createLiveStore({ universe, instruments, registry: REGISTRY, clock, log: (line) => lines.push(line), buildRecord, ...over });
  return { store, clock, lines, builds };
}

const restResult = (receiveMs, data, missing = []) => ({
  ok: true, httpStatus: 200, receiveMs, data, missing, kiteDateMs: null, sessionExpired: false, permissionDenied: false, message: null,
});

/** A REST entry for SYN-AUTO on its ₹1 grid, with book and trade time `hms`. */
const autoRest = (hms, over = {}) => restEntry({
  instrument_token: AUTO, timestamp: `${DATE} ${hms}`, last_trade_time: `${DATE} ${hms}`, last_price: 690,
  depth: { buy: [{ price: 689, quantity: 75, orders: 2 }], sell: [{ price: 691, quantity: 75, orders: 1 }] }, ...over,
});

const lastInput = (builds, kind, symbol) => builds.filter((b) => b.kind === kind && (b.input.instrument ?? b.input.stock).symbol === symbol).at(-1)?.input;

test('LIVE-10 packets merge by exchange time: one build per stock, out_of_order, REST against WebSocket, unknown tokens and segments', () => {
  const { store, builds } = makeStore();
  const both = store.ingestFrame(frame([packetAt(SYNA, at('10:44:57'), { lastPrice: 68975 }), packetAt(SYNA, at('10:44:58'), { lastPrice: 68980 })]), at('10:44:59'));
  assert.deepEqual(both, { packets: 2, dropped: {} });
  const cycle = store.buildCycle();
  assert.deepEqual([cycle.built, cycle.deferred], [1, 0], 'two packets for one token build once');
  const quotes = builds.filter((b) => b.kind === 'Quote');
  assert.equal(quotes.length, 1);
  assert.deepEqual(quotes[0].input.lastPrice, { minor: 68980, scale: 2 }, 'the later packet wins');
  assert.equal(builds.filter((b) => b.kind === 'LiquiditySnapshot').length, 1);
  assert.equal(store.buildCycle().built, 0, 'nothing is rebuilt without new data');

  assert.deepEqual(store.ingestFrame(frame([packetAt(SYNA, at('10:44:50'))]), at('10:45:00')), { packets: 0, dropped: { out_of_order: 1 } });
  assert.deepEqual(store.ingestFrame(frame([packetAt(SYNA, at('10:44:58'), { lastPrice: 68985 })]), at('10:45:00')), { packets: 1, dropped: {} }, 'an equal exchange time is kept');

  assert.deepEqual(store.ingestRest(restResult(at('10:45:10'), { 'NSE:SYN-AUTO': autoRest('10:45:05') })), { applied: 1, missing: [] });
  store.buildCycle();
  let book = lastInput(builds, 'LiquiditySnapshot', 'SYN-AUTO');
  assert.deepEqual([book.sourceId, book.exchangeTime], ['kite:rest-quote', '2026-10-13T10:45:05+05:30']);
  assert.deepEqual(store.ingestFrame(frame([packetAt(AUTO, at('10:45:04'))]), at('10:45:11')).dropped, { out_of_order: 1 }, 'an older WebSocket book does not replace a REST book');
  assert.equal(store.ingestFrame(frame([packetAt(AUTO, at('10:45:06'))]), at('10:45:11')).packets, 1);
  store.buildCycle();
  book = lastInput(builds, 'LiquiditySnapshot', 'SYN-AUTO');
  assert.deepEqual([book.sourceId, book.exchangeTime], ['kite:ws', '2026-10-13T10:45:06+05:30'], 'a newer WebSocket book replaces it');
  assert.deepEqual(store.ingestRest(restResult(at('10:45:12'), { 'NSE:SYN-AUTO': autoRest('10:45:06') })), { applied: 0, missing: [] }, 'on a tie the WebSocket wins');
  store.ingestRest(restResult(at('10:45:21'), { 'NSE:SYN-AUTO': autoRest('10:45:20') }));
  assert.equal(store.ingestFrame(frame([packetAt(AUTO, at('10:45:20'))]), at('10:45:21')).packets, 1, 'a WebSocket book at the same time replaces a REST book');
  store.buildCycle();
  assert.equal(lastInput(builds, 'LiquiditySnapshot', 'SYN-AUTO').sourceId, 'kite:ws');

  assert.deepEqual(store.ingestFrame(frame([packetAt(408065 + 256 * 40, at('10:45:30'))]), at('10:45:31')).dropped, { unknown_token: 1 });
  assert.deepEqual(store.ingestFrame(frame([indexPacket({ full: true })]), at('10:45:31')).dropped, { unsupported_segment: 1 }, 'segment 9 (indices)');
  assert.deepEqual(store.ingestFrame(frame([fullPacket({ token: FIRST_NFO_TOKEN })]), at('10:45:31')).dropped, { unsupported_segment: 1 }, 'segment 2 (NFO)');
  assert.deepEqual(store.ingestFrame(frame([quotePacket({ token: SYNA })]), at('10:45:31')).dropped, { not_full_mode: 1 });
  assert.deepEqual(store.ingestFrame(new Uint8Array(0), at('10:45:31')).dropped, { frame_short: 1 });
  assert.deepEqual(store.ingestFrame(Uint8Array.of(0, 1, 0, 9, 1), at('10:45:31')).dropped, { frame_truncated: 1 });
  const { counts } = store.summary();
  for (const [code, n] of Object.entries({ out_of_order: 2, unknown_token: 1, unsupported_segment: 2, not_full_mode: 1, frame_short: 1, frame_truncated: 1 })) {
    assert.equal(counts[code], n, code);
  }
  assert.deepEqual(store.quoteKeys(), ['NSE:SYN&CO', 'NSE:SYN-AUTO', 'NSE:SYNA']);
  assert.deepEqual(store.quoteKeys({ futures: true }), ['NSE:SYN&CO', 'NSE:SYN-AUTO', 'NSE:SYNA', 'NFO:SYN&CO26OCTFUT', 'NFO:SYN-AUTO26OCTFUT', 'NFO:SYNA26OCTFUT']);
  assert.deepEqual(store.quoteKeys({ stocks: false, futures: true }), ['NFO:SYN&CO26OCTFUT', 'NFO:SYN-AUTO26OCTFUT', 'NFO:SYNA26OCTFUT']);
  assert.deepEqual(store.streamTokens(), [CO, AUTO, SYNA]);
  assert.deepEqual(store.symbols(), ['SYN&CO', 'SYN-AUTO', 'SYNA']);
  assert.equal(store.stock('NOPE'), null);
  assert.deepEqual(BUILD, { cycleMs: 1000, budgetMs: 50, logEveryMs: 60000, futuresPollMs: 60000, restFallbackMs: 5000, restFallbackAfterMs: 10000 });
  assert.deepEqual(LIVE_KINDS, ['Quote', 'LiquiditySnapshot', 'InstrumentContext']);
});

test('LIVE-11 an off-grid book is excluded with its check while the other stocks load, and is logged once a minute', { skip: NEEDS_INTEGRATION }, () => {
  const { store, clock, lines } = makeStore({ start: at('10:44:59') });
  store.ingestFrame(frame([packetAt(CO, at('10:44:58'), { buy: BUY, sell: SELL }), packetAt(AUTO, at('10:44:58')), packetAt(SYNA, at('10:44:58'))]), at('10:44:59'));
  store.buildCycle();
  const co = store.stock('SYN&CO');
  assert.deepEqual(co.checks, [{ kind: 'LiquiditySnapshot', code: 'tick_misaligned', field: 'bids[0].price' }]);
  const slot = co.records[1];
  assert.deepEqual([slot.kind, slot.missingKind, slot.reasonCode], ['Unavailable', 'LiquiditySnapshot', 'failed_validation']);
  assert.equal(`${evidenceLabel(slot)}${SEP}${evidenceLine(slot, {})}`, 'Visible orders · Unavailable · failed the record check');
  assert.equal(co.records[0].kind, 'Quote', 'the stock keeps its quote');
  for (const symbol of ['SYN-AUTO', 'SYNA']) {
    const found = store.stock(symbol);
    assert.deepEqual(found.checks, []);
    assert.deepEqual(found.records.map((r) => r.kind), ['Quote', 'LiquiditySnapshot', 'Unavailable']);
    assert.equal(found.records[2].reasonCode, 'no_data_for_instrument', 'no futures quote yet');
  }
  const s = store.summary();
  assert.deepEqual(s.excluded, [{ symbol: 'SYN&CO', kind: 'LiquiditySnapshot', code: 'tick_misaligned', field: 'bids[0].price' }]);
  assert.deepEqual([s.stocks, s.withQuote, s.withBook, s.withFutures, s.excludedTotal], [3, 3, 2, 0, 1]);
  assert.deepEqual(s.excludedByCode, { tick_misaligned: 1 });
  for (let n = 1; n <= 4; n += 1) {
    clock.advance(10000);
    store.ingestFrame(frame([packetAt(CO, clock.now() - 1000, { buy: BUY, sell: SELL })]), clock.now());
    store.buildCycle();
  }
  const excluded = (list) => list.filter((line) => line.startsWith('kite-live: excluded'));
  assert.deepEqual(excluded(lines), ['kite-live: excluded LiquiditySnapshot SYN&CO tick_misaligned bids[0].price'], 'once across 5 cycles within 60 s');
  clock.advance(20000);
  store.ingestFrame(frame([packetAt(CO, clock.now() - 1000, { buy: BUY, sell: SELL })]), clock.now());
  store.buildCycle();
  assert.equal(excluded(lines).length, 2, 'logged again after 60 s');
});

test('LIVE-12 a 50 ms budget at 30 ms per build builds 2 stocks a cycle, defers the rest and rotates round-robin', () => {
  let t = at('10:45:00');
  const clock = { now: () => { const v = t; t += 30; return v; } };
  const { store, builds } = makeStore({ clock });
  const feedAll = () => {
    const ms = t;
    store.ingestFrame(frame([packetAt(CO, ms - 1000), packetAt(AUTO, ms - 1000), packetAt(SYNA, ms - 1000)]), ms);
  };
  const builtIn = (from) => [...new Set(builds.slice(from).map((b) => (b.input.instrument ?? b.input.stock).symbol))];
  const rounds = [];
  for (let n = 0; n < 3; n += 1) {
    feedAll();
    const from = builds.length;
    const cycle = store.buildCycle();
    assert.deepEqual([cycle.built, cycle.deferred, cycle.ms], [2, 1, 60]);
    rounds.push(builtIn(from));
  }
  assert.deepEqual(rounds, [['SYN&CO', 'SYN-AUTO'], ['SYNA', 'SYN&CO'], ['SYN-AUTO', 'SYNA']], 'the deferred stock goes first next cycle');
  assert.equal(store.summary().counts.budget_deferred, 3);
  const quiet = store.buildCycle();
  assert.deepEqual([quiet.built, quiet.deferred], [1, 0], 'the last deferred stock is built next');
  store.ingestFrame(Uint8Array.of(0, 5, 1), t);
  store.ingestFrame(frame([packetAt(SYNA, t + 60000)]), t);
  assert.doesNotThrow(() => store.buildCycle(), 'a refused frame or record never throws');
  assert.deepEqual(store.summary().excluded.map((e) => [e.symbol, e.kind, e.code]).filter((e) => e[1] === 'Quote'), [['SYNA', 'Quote', 'exchange_after_receive']]);
  assert.equal(EXCLUDED_CAP, 50);
});

test('LIVE-13 every built snapshot carries a session phase; a phase-less snapshot is refused with no_session_phase', { skip: NEEDS_INTEGRATION }, () => {
  const { store, builds } = makeStore();
  store.ingestFrame(frame([packetAt(CO, at('10:44:58')), packetAt(AUTO, at('10:44:58')), packetAt(SYNA, at('10:44:58'))]), at('10:44:59'));
  store.buildCycle();
  const snapshots = builds.filter((b) => b.kind === 'LiquiditySnapshot');
  assert.equal(snapshots.length, 3);
  for (const b of snapshots) {
    assert.equal(b.result.ok, true);
    assert.ok(SESSION_PHASES.includes(b.result.record.sessionPhase));
  }
  for (const symbol of store.symbols()) assert.equal(store.stock(symbol).records[1].sessionPhase, 'continuous');

  const strip = (kind, input) => {
    if (kind !== 'LiquiditySnapshot') return buildLiveRecord(kind, input);
    const { sessionPhase, ...rest } = input;
    return buildLiveRecord(kind, rest);
  };
  const phaseless = makeStore({ buildRecord: strip });
  phaseless.store.ingestFrame(frame([packetAt(SYNA, at('10:44:58'))]), at('10:44:59'));
  phaseless.store.buildCycle();
  const found = phaseless.store.stock('SYNA');
  assert.deepEqual(found.checks, [{ kind: 'LiquiditySnapshot', code: 'no_session_phase', field: 'sessionPhase' }]);
  assert.equal(found.records[1].reasonCode, 'failed_validation');
  assert.deepEqual(phaseless.lines, ['kite-live: excluded LiquiditySnapshot SYNA no_session_phase sessionPhase']);
});

test('LIVE-14 in an auction a price change without a newer trade keeps the old Quote; a newer trade builds one; continuous builds normally', () => {
  const { store, builds, clock } = makeStore({ start: at('09:05:00') });
  const quotes = (symbol) => builds.filter((b) => b.kind === 'Quote' && b.input.instrument.symbol === symbol);
  const ignored = () => store.summary().counts.indicative_price_ignored ?? 0;
  store.ingestFrame(frame([packetAt(SYNA, at('09:05:00'), { lastTradeTime: sec('09:04:30'), lastPrice: 68980 })]), at('09:05:01'));
  store.buildCycle();
  assert.equal(store.dayStatus(), 'unknown', 'one of three stocks traded: the day is not yet confirmed');
  assert.equal(quotes('SYNA').length, 1, 'a trade inside today\'s pre-open builds a Quote');
  const first = quotes('SYNA')[0].result.record;

  store.ingestFrame(frame([packetAt(SYNA, at('09:05:10'), { lastTradeTime: sec('09:04:30'), lastPrice: 69100 })]), at('09:05:11'));
  store.buildCycle();
  assert.equal(quotes('SYNA').length, 1, 'an indicative price change keeps the old Quote');
  assert.equal(ignored(), 1);
  store.ingestFrame(frame([packetAt(SYNA, at('09:05:12'), { lastTradeTime: sec('09:04:30'), lastPrice: 68980 })]), at('09:05:13'));
  store.buildCycle();
  assert.deepEqual([quotes('SYNA').length, ignored()], [1, 1], 'an unchanged price is neither rebuilt nor counted');
  if (PHASES_READY) assert.equal(store.stock('SYNA').records[0], first, 'the slot still holds the first Quote');

  store.ingestFrame(frame([packetAt(SYNA, at('09:05:20'), { lastTradeTime: sec('09:05:15'), lastPrice: 69050 })]), at('09:05:21'));
  store.buildCycle();
  assert.equal(quotes('SYNA').length, 2, 'a newer trade builds a new Quote');
  assert.deepEqual([quotes('SYNA')[1].input.lastPrice, quotes('SYNA')[1].input.exchangeTime], [{ minor: 69050, scale: 2 }, '2026-10-13T09:05:15+05:30']);

  store.ingestFrame(frame([packetAt(AUTO, at('09:06:00'), { lastTradeTime: sec('15:59:50', '2026-10-12') })]), at('09:06:01'));
  store.buildCycle();
  assert.equal(quotes('SYN-AUTO').length, 0, 'with no Quote kept, a last trade from before the auction is not taken as Now');
  assert.equal(ignored(), 2);

  clock.advance(at('10:00:01') - clock.now());
  store.ingestFrame(frame([packetAt(SYNA, at('10:00:00'), { lastTradeTime: sec('09:05:15'), lastPrice: 69200 })]), at('10:00:01'));
  store.buildCycle();
  assert.equal(quotes('SYNA').length, 3, 'in continuous trading a Quote is built normally');
  assert.deepEqual(quotes('SYNA')[2].input.lastPrice, { minor: 69200, scale: 2 });

  clock.advance(at('15:14:59') - clock.now());
  store.ingestFrame(frame([packetAt(SYNA, at('15:14:58'), { lastPrice: 69300 })]), at('15:14:59'));
  store.buildCycle();
  assert.equal(quotes('SYNA').length, 4);
  clock.advance(at('15:20:01') - clock.now());
  store.ingestFrame(frame([packetAt(SYNA, at('15:20:00'), { lastTradeTime: sec('15:14:58'), lastPrice: 69350 })]), at('15:20:01'));
  store.buildCycle();
  assert.deepEqual([quotes('SYNA').length, ignored()], [4, 3], 'the closing auction follows the same rule');
});

test('LIVE-15 the day is a session once half the stocks traded today; after IST midnight the store is outdated and builds nothing, as is one built to show the newest universe', () => {
  const { store, clock, builds } = makeStore({ start: at('10:00:00') });
  store.ingestFrame(frame([packetAt(SYNA, at('09:59:59'))]), at('10:00:00'));
  store.buildCycle();
  assert.equal(store.dayStatus(), 'unknown', '1 of 3 traded');
  store.ingestFrame(frame([packetAt(AUTO, at('09:59:59'), { lastTradeTime: sec('15:59:50', '2026-10-12') })]), at('10:00:01'));
  store.buildCycle();
  assert.equal(store.dayStatus(), 'unknown', "yesterday's last trade does not count");
  store.ingestFrame(frame([packetAt(CO, at('10:00:01'))]), at('10:00:02'));
  const flip = store.buildCycle();
  assert.equal(store.dayStatus(), 'session', '2 of 3 is at least half');
  assert.equal(flip.built, 3, 'a new day status rebuilds every kept book');
  assert.equal(store.summary().state, 'ok');

  store.ingestFrame(frame([packetAt(SYNA, at('23:59:58'))]), at('23:59:59'));
  clock.advance(at('00:00:01', '2026-10-14') - clock.now());
  const before = builds.length;
  assert.deepEqual(store.buildCycle(), { built: 0, deferred: 1, ms: 0 });
  assert.equal(builds.length, before, 'nothing is built');
  assert.equal(store.summary().state, 'universe_outdated');
  assert.deepEqual(store.ingestFrame(frame([packetAt(SYNA, at('00:00:00', '2026-10-14'))]), at('00:00:01', '2026-10-14')).dropped, { universe_outdated: 1 });
  assert.deepEqual(store.ingestRest(restResult(at('00:00:02', '2026-10-14'), { 'NSE:SYNA': restEntry() })), { applied: 0, missing: [] });
  assert.ok(store.summary().counts.universe_outdated >= 3);
  assert.throws(() => makeStore({ start: at('00:00:01', '2026-10-14') }), 'a store is never built on another day\'s universe');
  // Unless asked, as npm run live does to show the newest universe before today's is built: it is outdated and takes nothing.
  const shown = makeStore({ start: at('08:00:00', '2026-10-14'), asOf: '2026-10-13T00:00:00+05:30' }).store;
  shown.buildCycle();
  assert.deepEqual([shown.summary().date, shown.summary().state], [DATE, 'universe_outdated']);
  assert.deepEqual(shown.ingestRest(restResult(at('08:00:01', '2026-10-14'), { 'NSE:SYNA': restEntry() })), { applied: 0, missing: [] });
});

test('LIVE-16 the live modules write nothing: no file writes, no store writes and no Supabase store', () => {
  const files = ['rest-quote.js', 'stream.js', 'live-store.js', 'live-server.js', 'live.js', 'ticker.js', 'live-map.js'];
  const banned = ['writeFileSync', 'appendFileSync', 'createWriteStream', 'mkdirSync', 'rmSync', 'supabase-store', 'putBars',
    'writeFile', 'appendFile', 'mkdir', 'unlink', 'putResult', 'putUniverseSnapshot', 'appendBars', 'replaceSeries', 'putFetchLog', 'purgeAll'];
  for (const file of files) {
    const source = readFileSync(new URL(`../adapters/kite/${file}`, import.meta.url), 'utf8');
    // A CLI's shebang line is not JavaScript the scanner reads; it is blanked, keeping line numbers.
    const text = source.startsWith('#!') ? source.slice(source.indexOf('\n')) : source;
    const { tokens, errors } = scan(text, file);
    assert.deepEqual(errors, [], `${file} scans completely`);
    assert.ok(tokens.length > 100, `${file} has tokens`);
    for (const token of tokens) {
      for (const word of banned) assert.ok(!String(token.value).includes(word), `${file} ${token.where} uses ${word}`);
    }
  }
});

test('LIVE-17 the REST quote client: encoded keys, 500-key cap, 1.1 s spacing, 2 s after a 429, 403 mapping, Date header and no secrets', async () => {
  assert.deepEqual(QUOTE_LIMITS, { maxKeys: 500, minIntervalMs: 1100, after429Ms: 2000 });
  assert.equal(quotePath(['NSE:M&M', 'NFO:SYNA26OCTFUT']), '/quote?i=NSE%3AM%26M&i=NFO%3ASYNA26OCTFUT');
  const KEY = 'kitekey0abc123';
  const ACCESS = 'accesstoken0xyz789';
  const clock = fakeClock(at('10:00:00'));
  const calls = [];
  const replies = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, at: clock.now() });
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const reply = (status, body, date) => ({
    ok: status >= 200 && status < 300, status, headers: new Headers(date ? { date } : {}),
    json: async () => { clock.advance(7); if (body === undefined) throw new SyntaxError('bad body'); return body; },
  });
  const flush = async () => { for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const client = createQuoteClient({ apiKey: KEY, accessToken: ACCESS, fetchImpl, clock });
  assert.throws(() => client.fetchQuotes(Array.from({ length: 501 }, (_, i) => `NSE:S${i}`)), { message: /^too_many_instruments: 501/ });
  assert.throws(() => client.fetchQuotes([]), TypeError);
  assert.equal(calls.length, 0);

  replies.push(reply(200, { status: 'success', data: { 'NSE:SYNA': restEntry() } }, 'Tue, 13 Oct 2026 04:30:00 GMT'));
  const sentAt = clock.now();
  const ok = await client.fetchQuotes(['NSE:SYNA', 'NSE:SYN&CO']);
  assert.equal(calls[0].url, 'https://api.kite.trade/quote?i=NSE%3ASYNA&i=NSE%3ASYN%26CO');
  assert.deepEqual(calls[0].init, { method: 'GET', headers: { 'X-Kite-Version': '3', Authorization: `token ${KEY}:${ACCESS}` } });
  assert.deepEqual([ok.ok, ok.httpStatus, ok.receiveMs, ok.missing, ok.kiteDateMs, ok.sessionExpired, ok.permissionDenied, ok.message],
    [true, 200, sentAt + 7, ['NSE:SYN&CO'], Date.parse('2026-10-13T04:30:00Z'), false, false, null], 'receive time is read after the body is parsed');
  assert.deepEqual(Object.keys(ok.data), ['NSE:SYNA']);

  replies.push(reply(429, { status: 'error', error_type: 'NetworkException', message: 'Too many requests' }));
  const second = client.fetchQuotes(['NSE:SYNA']);
  await flush();
  assert.equal(calls.length, 1, 'the next request waits for the 1.1 s spacing');
  clock.advance(sentAt + 1100 - clock.now() - 1);
  await flush();
  assert.equal(calls.length, 1);
  clock.advance(1);
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].at, sentAt + 1100);
  const limited = await second;
  assert.deepEqual([limited.ok, limited.httpStatus, limited.message], [false, 429, 'Too many requests']);

  replies.push(reply(403, { status: 'error', error_type: 'TokenException', message: `Incorrect api_key or access_token ${ACCESS} (${KEY})` }));
  const third = client.fetchQuotes(['NSE:SYNA']);
  clock.advance(1999);
  await flush();
  assert.equal(calls.length, 2, 'a 429 delays the next request by 2 s from its answer');
  clock.advance(1);
  await flush();
  assert.equal(calls[2].at, limited.receiveMs + 2000);
  const expired = await third;
  assert.deepEqual([expired.ok, expired.sessionExpired, expired.permissionDenied], [false, true, false]);
  assert.ok(!expired.message.includes(ACCESS) && !expired.message.includes(KEY) && expired.message.includes('***'), 'no secret in the message');

  replies.push(reply(403, { status: 'error', error_type: 'PermissionException', message: 'Insufficient permission for that call.' }));
  clock.advance(1100);
  const denied = await client.fetchQuotes(['NSE:SYNA']);
  assert.deepEqual([denied.ok, denied.sessionExpired, denied.permissionDenied], [false, false, true]);

  replies.push(new Error(`connect ECONNREFUSED with token ${ACCESS}`));
  clock.advance(1100);
  const offline = await client.fetchQuotes(['NSE:SYNA']);
  assert.deepEqual([offline.ok, offline.httpStatus], [false, null]);
  assert.ok(offline.message.startsWith('network error') && !offline.message.includes(ACCESS));

  replies.push(reply(200, undefined));
  clock.advance(1100);
  const garbled = await client.fetchQuotes(['NSE:SYNA']);
  assert.deepEqual([garbled.ok, garbled.httpStatus, garbled.data], [false, 200, {}]);

  const { store } = makeStore({ start: at('10:45:30') });
  assert.deepEqual(store.ingestRest(limited), { applied: 0, missing: [] }, 'a failed request changes nothing');
  assert.deepEqual(store.ingestRest({ ...ok, receiveMs: at('10:45:30') }), { applied: 1, missing: ['NSE:SYN&CO'] });
  assert.equal(store.summary().counts.rest_key_missing, 1);
  store.buildCycle();
  assert.equal(store.summary().withQuote, 1, 'the REST quote becomes the stock\'s Now');
});
