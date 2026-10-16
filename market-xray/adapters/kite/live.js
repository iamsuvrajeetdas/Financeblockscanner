#!/usr/bin/env node
// npm run live: the read-only live lookup. It loads today's sealed universe and the
// instrument lists, seeds every stock and near-month future with one REST /quote request,
// follows the equities on one Kite WebSocket in full mode (unless --no-stream), polls
// the futures every 60 s, falls back to REST every 5 s while the stream is down, and
// serves ui/live.html on 127.0.0.1. With --store, cached past comparisons are read from
// the history store (never written). With --tailnet-host, `tailscale serve` can forward
// the page to the account holder's own devices over their tailnet. Prices and books stay
// in memory: nothing is saved. The key, the token and the socket URL are never printed.
//   npm run live -- [--symbols A,B] [--port N] [--no-stream] [--once] [--store local|supabase] [--tailnet-host NAME.ts.net]
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ContractError, makeSourceRegistry, PROPOSED_POLICY, instrumentKey, istDate, parseInstant, tickSizeOn,
  evidenceLabel, evidenceLine, displayStatus,
} from '../../src/index.js';
import { formatIstInstant } from '../../src/time.js';
import { formatCount, formatRupees, MISSING_LABELS, SEP } from '../../src/text.js';
import { HISTORY_RULE_VERSION } from '../../src/comparison-definition.js';
import { RULE_SET } from '../../src/rule-sets.js';
import { addDays } from '../../src/exact.js';
import { openHistoryStore, STORE_KINDS } from '../storage/store.js';
import { loadConfig, sessionFile } from './config.js';
import { loadSession, kiteGet } from './session.js';
import { DATA_DIR, UNIVERSE_DIR, readUniverseSnapshot, loadMaster } from './files.js';
import { universeInstruments } from './universe.js';
import { createQuoteClient, QUOTE_LIMITS } from './rest-quote.js';
import { createKiteStream } from './stream.js';
import { createLiveStore, BUILD } from './live-store.js';
import { createLiveServer, LIVE_PORT, TAILNET_NAME } from './live-server.js';

const USAGE = 'usage: npm run live -- [--symbols A,B] [--port N] [--no-stream] [--once] [--store local|supabase] [--tailnet-host NAME.ts.net]';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** A clock difference from Kite's Date header above this is reported. */
export const CLOCK_SKEW_REPORT_MS = 2000;

/**
 * Parse the command line. Unknown flags throw with the usage line.
 * @param {string[]} argv
 * @returns {{ symbols: string[], port: number, stream: boolean, once: boolean, store: string | null, tailnetHost: string | null }}
 */
export function parseArgs(argv) {
  const out = { symbols: [], port: LIVE_PORT, stream: true, once: false, store: null, tailnetHost: null };
  const fail = (message) => new Error(`${message}\n${USAGE}`);
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--no-stream') { out.stream = false; continue; }
    if (flag === '--once') { out.once = true; continue; }
    if (flag === '--symbols' || flag === '--port' || flag === '--store' || flag === '--tailnet-host') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw fail(`missing value for ${flag}`);
      i += 1;
      if (flag === '--symbols') {
        out.symbols = [...new Set(value.split(',').map((s) => s.trim().toUpperCase()).filter((s) => s !== ''))];
      } else if (flag === '--port') {
        const port = Number(value);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) throw fail(`--port must be a port from 1024 to 65535 (got ${value.slice(0, 20)})`);
        out.port = port;
      } else if (flag === '--tailnet-host') {
        const name = value.trim().toLowerCase();
        if (!TAILNET_NAME.test(name)) throw fail(`--tailnet-host must be this Mac's Tailscale name, such as mac.tail1234.ts.net (got ${value.slice(0, 40)})`);
        out.tailnetHost = name;
      } else {
        if (!STORE_KINDS.includes(value)) throw fail(`--store must be ${STORE_KINDS.join(' or ')} (got ${value.slice(0, 20)})`);
        out.store = value;
      }
      continue;
    }
    throw fail(`unknown flag ${String(flag).slice(0, 40)}`);
  }
  return out;
}

/**
 * Source connections of a live run: quotes, depth, the instrument master and futures
 * quotes are observed; daily bars too when a history store is configured.
 * @param {boolean} withStore
 */
export function liveConnections(withStore) {
  const connections = { quotes: 'observed', depth: 'observed', 'instrument-master': 'observed', 'futures-quotes': 'observed' };
  if (withStore) connections['daily-bars'] = 'observed';
  return connections;
}

/**
 * The history provider the server reads past comparisons through: the cached
 * ComparisonResult of the stock under the current rule, the latest final bar date, and
 * the stock's usable daily bars from a date on, for its chart. Without a store it is not
 * connected and answers null (no bars).
 * @param {object | null} store a HistoryStore (adapters/storage/store.js) or null
 * @param {Map<string, object>} equities watched stock Instruments by symbol
 */
export function historyProviderFor(store, equities) {
  if (store === null) return { connected: false, forSymbol: async () => null, latestFinalBarDate: async () => null, barsFor: async () => [] };
  return {
    connected: true,
    async forSymbol(symbol) {
      const stock = equities.get(symbol);
      if (stock === undefined) return null;
      const cached = await store.getResult({ instrumentKey: instrumentKey(stock), ruleVersion: HISTORY_RULE_VERSION, resultKind: 'comparison' });
      return cached === null ? null : cached.result;
    },
    latestFinalBarDate: () => store.latestBarSession(),
    async barsFor(symbol, from) {
      const stock = equities.get(symbol);
      if (stock === undefined) return [];
      const { bars } = await store.getBars({ instrumentKey: instrumentKey(stock), from });
      return bars.map((b) => ({ date: b.sessionDate, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
    },
  };
}

/**
 * The latest seal of the frozen rule set, parsed, with its insert time and each call's daily bars of
 * the 45 days up to D, read from the store at most once per ttlMs (a seal is written once a day). A
 * failed read keeps the last good seal for ttlMs too, so a store outage costs at most one read a minute
 * (the server never waits for one). Null without a store or before the freeze.
 */
export function callsProviderFor(store, { ruleSet = RULE_SET, ttlMs = 60000, now = () => Date.now() } = {}) {
  if (store === null || ruleSet.constantsHash === null) return null;
  const ruleSetId = `rs-${ruleSet.constantsHash.slice(0, 12)}`;
  let cached = { at: -Infinity, seal: null };
  async function read() {
    const seals = await store.getSeals({ ruleSetId });
    if (seals.length === 0) return null;
    const last = seals[seals.length - 1];
    const seal = { ...JSON.parse(last.sealJson), insertedAt: last.insertedAt, bars: {} };
    for (const call of [...seal.buying, ...seal.selling]) {
      const { bars } = await store.getBars({ instrumentKey: `NSE:EQ:${call.symbol}:EQ`, from: addDays(seal.dataDate, -45), to: seal.dataDate });
      seal.bars[call.symbol] = bars.map((b) => ({ date: b.sessionDate, high: b.high, low: b.low, close: b.close }));
    }
    return seal;
  }
  return {
    async latest() {
      if (now() - cached.at < ttlMs) return cached.seal;
      const at = now();
      try {
        cached = { at, seal: await read() };
      } catch (error) {
        cached = { at, seal: cached.seal };
        throw error;
      }
      return cached.seal;
    },
  };
}

function chunks(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** REST quotes for keys, at most 500 per request; each result goes into the live store. */
async function restRound(quotes, live, keys) {
  const results = [];
  for (const part of chunks(keys, QUOTE_LIMITS.maxKeys)) {
    const result = await quotes.fetchQuotes(part);
    const taken = live.ingestRest(result);
    results.push({ result, applied: taken.applied, missing: taken.missing });
    if (result.sessionExpired || result.permissionDenied) break;
  }
  return results;
}

const seconds = (ms) => `${ms < 0 ? '-' : ''}${(Math.abs(ms) / 1000).toFixed(1)} s`;

function printSides(print, snapshot, asOf) {
  const stockTick = tickSizeOn(snapshot.instrument, istDate(parseInstant(snapshot.exchangeTime)));
  const priceText = (level) => formatRupees(level.price, Math.max(level.price.scale, stockTick.scale));
  for (const side of ['ask', 'bid']) {
    const levels = side === 'ask' ? snapshot.asks : snapshot.bids;
    if (levels.length === 0) {
      print(`    ${evidenceLabel(snapshot, { selector: { side } })}${SEP}${evidenceLine(snapshot, { asOf, selector: { side } })}`);
      continue;
    }
    // Sell orders read high to low above the buy orders, as on the slice 2 screen.
    const indexes = side === 'ask' ? levels.map((_, i) => levels.length - 1 - i) : levels.map((_, i) => i);
    for (const index of indexes) {
      const selector = { side, index };
      print(`    ${evidenceLabel(snapshot, { selector })} ${priceText(levels[index])}${SEP}${evidenceLine(snapshot, { asOf, selector })}`);
    }
  }
}

/** The stock's Now, book sides and futures context, each with its displayStatus, then its record checks. */
function printStock(print, found, asOf, policy) {
  print(found.symbol);
  const ctx = { asOf, policy };
  for (const record of found.records) {
    if (record.kind === 'Unavailable') {
      print(`  ${evidenceLabel(record)}${SEP}${evidenceLine(record, {})}`);
    } else if (record.kind === 'LiquiditySnapshot') {
      print(`  ${MISSING_LABELS.LiquiditySnapshot}${SEP}${displayStatus(record, ctx)}`);
      printSides(print, record, asOf);
    } else {
      // 'Now ₹689.80 · as of 10:44:58' as on the screen; 'Futures context · <contract> · …'.
      const joint = record.kind === 'Quote' ? ' ' : SEP;
      print(`  ${evidenceLabel(record)}${joint}${evidenceLine(record, { asOf })}${SEP}${displayStatus(record, ctx)}`);
    }
  }
  for (const check of found.checks) print(`  record check: ${check.kind} ${check.code}${check.field ? ` at ${check.field}` : ''}`);
}

function printOnce(print, { live, symbols, asOfMs, skewMs, rounds, keyCount }) {
  const asOf = formatIstInstant(asOfMs);
  const s = live.summary();
  const applied = rounds.reduce((n, r) => n + r.applied, 0);
  const missing = rounds.reduce((n, r) => n + r.missing.length, 0);
  print(`Live check ${asOf}${SEP}universe ${s.date}${SEP}${formatCount(s.stocks)} stocks watched${SEP}day ${s.dayStatus}`);
  print(`REST quotes: ${formatCount(keyCount)} keys in ${formatCount(rounds.length)} request(s)${SEP}${formatCount(applied)} applied${SEP}${formatCount(missing)} missing`);
  print(`Records: ${formatCount(s.withQuote)} with a quote${SEP}${formatCount(s.withBook)} with a book${SEP}${formatCount(s.withFutures)} with futures`);
  print(skewMs === null ? 'Clock skew: unknown (no Date header from Kite)' : `Clock skew: this computer is ${seconds(skewMs)} from Kite's Date header${Math.abs(skewMs) > CLOCK_SKEW_REPORT_MS ? ' (more than 2 s: books stamped after their arrival are rejected)' : ''}`);
  const codes = Object.keys(s.excludedByCode).sort();
  if (codes.length === 0) print('Excluded: none');
  for (const code of codes) print(`Excluded ${code}: ${formatCount(s.excludedByCode[code])}`);
  for (const [code, n] of Object.entries(s.counts).sort((a, b) => (a[0] < b[0] ? -1 : 1))) print(`Count ${code}: ${formatCount(n)}`);
  const policy = { ...PROPOSED_POLICY };
  for (const symbol of symbols) printStock(print, live.stock(symbol), asOf, policy);
}

/**
 * Run the live lookup.
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, print?: (line: string) => void, nowMs?: (() => number) | number,
 *   fetchImpl?: typeof fetch, WebSocketImpl?: any, dataDir?: string, universeDir?: string, root?: string, listen?: boolean,
 *   listenPort?: number | null, setIntervalImpl?: Function, clearIntervalImpl?: Function }} [options]
 *   listen false prepares everything (seed included) without opening a socket, timers or the server. listenPort
 *   (tests: 0 for an ephemeral port) replaces --port; the interval functions replace the global timers.
 * @returns {Promise<{ ok: false, reason: string, unknown?: string[] } | { ok: true, port: number | null, once?: boolean, stop?: () => Promise<void> }>}
 */
export async function main({
  argv = process.argv.slice(2), env = process.env, print = console.log, nowMs = () => Date.now(), fetchImpl = globalThis.fetch,
  WebSocketImpl = globalThis.WebSocket, dataDir = DATA_DIR, universeDir = UNIVERSE_DIR, root = ROOT, listen = true,
  listenPort = null, setIntervalImpl = (fn, ms) => setInterval(fn, ms), clearIntervalImpl = (id) => clearInterval(id),
} = {}) {
  const args = parseArgs(argv);
  const now = typeof nowMs === 'function' ? nowMs : () => nowMs;
  const clock = { now, setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id) };
  const startMs = clock.now();
  const config = loadConfig(env);
  const loaded = loadSession(sessionFile(env), startMs);
  if (!loaded.ok) {
    print(loaded.reason);
    return { ok: false, reason: 'session' };
  }
  const accessToken = loaded.session.accessToken;
  const today = istDate(startMs);
  let universe = null;
  let problem = null;
  try {
    universe = readUniverseSnapshot(today, universeDir);
  } catch (error) {
    if (!(error instanceof ContractError)) throw error;
    problem = error.message;
  }
  if (universe === null) {
    print(problem === null ? `No watched universe for ${today}.` : `The watched universe of ${today} cannot be used: ${problem}`);
    print('run npm run kite:instruments, then npm run kite:universe');
    return { ok: false, reason: 'instruments' };
  }
  const master = loadMaster(dataDir, today);
  for (const listProblem of master.problems) print(`Instrument list problem: ${listProblem}`);
  const instruments = universeInstruments(universe, master.master, startMs);
  for (const refused of instruments.refused) print(`Refused ${refused.symbol}: ${refused.code}${SEP}${refused.message}`);
  const watched = new Set(universe.members.filter((m) => instruments.equities.has(m.symbol)).map((m) => m.symbol));
  if (watched.size === 0) {
    print(`No stock of the ${universe.date} universe could be built from the instrument lists: run npm run kite:instruments, then npm run kite:universe`);
    return { ok: false, reason: 'instruments' };
  }
  const unknown = args.symbols.filter((symbol) => !watched.has(symbol));
  if (unknown.length > 0) {
    print(`Not in the watched universe of ${universe.date}: ${unknown.join(', ')}`);
    return { ok: false, reason: 'symbols', unknown };
  }

  const registry = makeSourceRegistry({ mode: 'live', connections: liveConnections(args.store !== null) });
  let historyStore = null;
  if (args.store !== null) {
    try {
      historyStore = await openHistoryStore({ kind: args.store, env, now: clock.now });
    } catch (error) {
      print(`The history store could not be opened: ${error && error.message ? error.message : 'unknown error'}`);
      return { ok: false, reason: 'store' };
    }
  }
  const historyProvider = historyProviderFor(historyStore, instruments.equities);
  const quotes = createQuoteClient({ apiKey: config.apiKey, accessToken, fetchImpl, clock });
  const live = createLiveStore({ universe, instruments, registry, clock, log: print });

  // One REST request seeds every stock and near-month future (Kite takes 500 keys per request).
  const seedKeys = live.quoteKeys({ futures: true });
  const rounds = await restRound(quotes, live, seedKeys);
  const failed = rounds.find((r) => !r.result.ok);
  if (failed !== undefined) {
    const r = failed.result;
    if (r.sessionExpired) {
      print('Kite says the session has expired: run npm run kite:login');
      return { ok: false, reason: 'session' };
    }
    if (r.permissionDenied) {
      print(`Kite refused the quote request (HTTP 403): ${r.message ?? 'no message'}. The API key may lack a market-data subscription.`);
      return { ok: false, reason: 'permission' };
    }
    print(`The REST quote request failed (HTTP ${r.httpStatus ?? 'no response'}): ${r.message ?? 'no message'}`);
    if (args.once) return { ok: false, reason: 'rest' };
  }
  const dated = rounds.find((r) => r.result.ok && r.result.kiteDateMs !== null);
  const skewMs = dated === undefined ? null : dated.result.receiveMs - dated.result.kiteDateMs;
  if (skewMs !== null && Math.abs(skewMs) > CLOCK_SKEW_REPORT_MS) {
    print(`This computer's clock differs from Kite's by about ${seconds(skewMs)}; order books stamped after their arrival are rejected.`);
  }
  for (let n = 0; n <= watched.size; n += 1) {
    const cycle = live.buildCycle();
    if (cycle.deferred === 0 || cycle.built === 0) break;
  }

  if (args.once) {
    printOnce(print, { live, symbols: args.symbols, asOfMs: clock.now(), skewMs, rounds, keyCount: seedKeys.length });
    return { ok: true, port: null, once: true };
  }

  const sessionExpiresAtMs = parseInstant(loaded.session.expiresAt);
  let stream = null;
  // Set when a REST round finds the session ended (Kite can end it before 06:00); polling then stops.
  let sessionGone = false;
  const idle = { state: 'idle', since: startMs, attempt: 0, nextRetryAt: null, lastMessageAt: null, lastError: null };
  const feed = {
    status: () => ({
      ...(stream === null ? idle : stream.status()), ...(sessionGone ? { state: 'session_expired' } : {}),
      restOnly: !args.stream, sessionExpiresAtMs, clockSkewMs: skewMs,
    }),
  };
  const server = createLiveServer({
    root, store: live, feed, clock, registry, policyFor: () => ({ ...PROPOSED_POLICY }), historyProvider, callsProvider: callsProviderFor(historyStore),
    port: listenPort ?? args.port,
    tailnetHost: args.tailnetHost, secrets: [config.apiKey, accessToken], log: print,
  });
  if (!listen) return { ok: true, port: null, stop: async () => {} };

  // The stream counts as down from start until it opens, and again from any state other than open.
  let downSince = startMs;
  if (args.stream) {
    stream = createKiteStream({
      apiKey: config.apiKey, accessToken, tokens: live.streamTokens(), sessionExpiresAtMs, WebSocketImpl, clock,
      checkSession: async () => (await kiteGet('/user/profile', { apiKey: config.apiKey, accessToken, fetchImpl })).status,
      onFrame: (bytes, receiveMs) => { live.ingestFrame(bytes, receiveMs); },
      onStatus: (s) => {
        if (s.state === 'open') downSince = null;
        else if (downSince === null) downSince = clock.now();
        print(`kite-live: stream ${s.state}${s.state === 'waiting' ? ` (attempt ${s.attempt}, next at ${formatIstInstant(s.nextRetryAt)})` : ''}${s.lastError ? `${SEP}${s.lastError}` : ''}`);
      },
    });
  }
  const busy = { stocks: false, futures: false };
  const poll = (which, keys) => {
    if (busy[which] || sessionGone) return;
    busy[which] = true;
    restRound(quotes, live, keys).then((results) => {
      for (const { result } of results) {
        if (result.sessionExpired) {
          sessionGone = true;
          print('kite-live: Kite says the session has expired; REST polling stopped (run npm run kite:login, then restart npm run live)');
        } else if (!result.ok) {
          print(`kite-live: REST quote request failed (HTTP ${result.httpStatus ?? 'no response'})`);
        }
      }
    }, (error) => print(`kite-live: REST quote request failed (${error && error.message ? error.message : 'unknown error'})`))
      .finally(() => { busy[which] = false; });
  };
  const streamDown = () => stream === null || (downSince !== null && clock.now() - downSince >= BUILD.restFallbackAfterMs);
  const timers = [
    setIntervalImpl(() => live.buildCycle(), BUILD.cycleMs),
    setIntervalImpl(() => poll('futures', live.quoteKeys({ stocks: false, futures: true })), BUILD.futuresPollMs),
    setIntervalImpl(() => { if (streamDown()) poll('stocks', live.quoteKeys()); }, BUILD.restFallbackMs),
    setIntervalImpl(() => {
      const s = live.summary();
      print(`kite-live: ${formatIstInstant(clock.now())}${SEP}day ${s.dayStatus}${SEP}${s.withQuote}/${s.stocks} quotes${SEP}${s.withBook} books${SEP}${s.withFutures} futures${SEP}${s.excludedTotal} excluded${s.state === 'ok' ? '' : `${SEP}${s.state}`}`);
    }, BUILD.logEveryMs),
  ];
  const stop = async () => {
    for (const timer of timers) clearIntervalImpl(timer);
    if (stream !== null) stream.stop();
    await server.close();
  };
  let port;
  try {
    ({ port } = await server.listen());
  } catch (error) {
    await stop();
    print(`The local server could not listen on 127.0.0.1:${args.port}: ${error && error.message ? error.message : 'unknown error'}`);
    return { ok: false, reason: 'port' };
  }
  if (stream !== null) stream.start();
  print(`Open http://127.0.0.1:${port}/ui/live.html${SEP}${formatCount(watched.size)} stocks${args.store === null ? '' : `${SEP}past comparisons from the ${args.store} store`}${args.stream ? '' : `${SEP}stream off`}`);
  if (args.tailnetHost !== null) print(`On your own devices: https://${args.tailnetHost}/ui/live.html (needs: tailscale serve --bg ${port})`);
  return { ok: true, port, stop };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then((result) => {
    if (!result.ok) {
      process.exitCode = 1;
      return;
    }
    if (typeof result.stop === 'function' && !result.once) {
      const shutdown = () => { result.stop().finally(() => process.exit(0)); };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    }
  }).catch((error) => {
    console.error(error && error.message ? error.message : error);
    process.exitCode = 1;
  });
}
