#!/usr/bin/env node
// npm run live: the read-only live lookup. It loads today's sealed universe (before it is
// built, the newest saved one) and the instrument lists, seeds every stock and near-month
// future with one REST /quote request, follows the equities on one Kite WebSocket in full
// mode (unless --no-stream), polls the futures every 60 s, falls back to REST every 5 s
// while the stream is down, and serves ui/live.html on 127.0.0.1. Without a Kite session
// the page opens logged out, and its Log in link takes Kite's redirect in this process
// (adapters/kite/login.js saves the session); prices then start without a restart. With
// --store, cached past comparisons and sealed calls are read from the history store (never
// written). With --tailnet-host, `tailscale serve` can forward the page to the account
// holder's own devices over their tailnet. Prices and books stay in memory: nothing but the
// login's session is saved. The key, the token and the socket URL are never printed.
//   npm run live -- [--symbols A,B] [--port N] [--no-stream] [--once] [--store local|supabase] [--tailnet-host NAME.ts.net]
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ContractError, makeSourceRegistry, PROPOSED_POLICY, instrumentKey, istDate, parseInstant, tickSizeOn,
  evidenceLabel, evidenceLine, displayStatus, unavailable,
} from '../../src/index.js';
import { formatIstInstant } from '../../src/time.js';
import { formatCount, formatRupees, MISSING_LABELS, SEP } from '../../src/text.js';
import { HISTORY_RULE_VERSION } from '../../src/comparison-definition.js';
import { RULE_SET } from '../../src/rule-sets.js';
import { addDays } from '../../src/exact.js';
import { openHistoryStore, STORE_KINDS } from '../storage/store.js';
import { loadConfig, requireSecret, loginUrl, redirectUrl, sessionFile } from './config.js';
import { loadSession, kiteGet } from './session.js';
import { startCallbackServer, saveLogin } from './login.js';
import { DATA_DIR, UNIVERSE_DIR, readUniverseSnapshot, latestUniverseDate, loadMaster } from './files.js';
import { universeInstruments } from './universe.js';
import { createQuoteClient, QUOTE_LIMITS } from './rest-quote.js';
import { createKiteStream } from './stream.js';
import { createLiveStore, BUILD } from './live-store.js';
import { createLiveServer, LIVE_PORT, TAILNET_NAME } from './live-server.js';

const USAGE = 'usage: npm run live -- [--symbols A,B] [--port N] [--no-stream] [--once] [--store local|supabase] [--tailnet-host NAME.ts.net]';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** A clock difference from Kite's Date header above this is reported. */
export const CLOCK_SKEW_REPORT_MS = 2000;
/** Until prices start, the saved session and today's universe are looked for this often. */
export const WAIT_CHECK_MS = 3000;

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

/** The sources Kite answers only with a session: until prices start they are not connected (SRC). */
export const PRICE_SOURCES = Object.freeze(['quotes', 'depth', 'futures-quotes']);

/**
 * The history provider the server reads past comparisons through: the cached
 * ComparisonResult of the stock under the current rule, the latest final bar date, and
 * the stock's usable daily bars from a date on, for its chart. Without a store it is not
 * connected and answers null (no bars).
 * @param {object | null} store a HistoryStore (adapters/storage/store.js) or null
 * @param {{ get: (symbol: string) => object | undefined }} equities watched stock Instruments by symbol (a Map, or a view of the current one)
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

/** An instant on the universe's own IST date: its tokens are checked against it (adapters/kite/universe.js). */
const onItsDate = (universe) => `${universe.date}T00:00:00+05:30`;

/**
 * Today's sealed universe; without one (before the 09:00 universe step), the newest saved one when `newest`.
 * @returns {{ universe: object | null, problem: string | null }}
 */
function readWatched(today, universeDir, newest) {
  let date = today;
  try {
    let universe = readUniverseSnapshot(today, universeDir);
    if (universe === null && newest) {
      date = latestUniverseDate(universeDir, { before: today });
      universe = date === null ? null : readUniverseSnapshot(date, universeDir);
    }
    return { universe, problem: null };
  } catch (error) {
    if (!(error instanceof ContractError)) throw error;
    return { universe: null, problem: `The watched universe of ${date} cannot be used: ${error.message}` };
  }
}

/**
 * The universe's instrument lists, Instruments and live store. A store of an older universe (the newest, before
 * today's is built) shows its stocks and calls, reads universe_outdated and takes no price (adapters/kite/live-store.js).
 */
function worldOf({ universe, dataDir, registry, clock, print }) {
  const master = loadMaster(dataDir, universe.date);
  for (const listProblem of master.problems) print(`Instrument list problem: ${listProblem}`);
  const instruments = universeInstruments(universe, master.master, onItsDate(universe));
  for (const refused of instruments.refused) print(`Refused ${refused.symbol}: ${refused.code}${SEP}${refused.message}`);
  const watched = new Set(universe.members.filter((m) => instruments.equities.has(m.symbol)).map((m) => m.symbol));
  const live = watched.size === 0 ? null : createLiveStore({ universe, instruments, registry, clock, log: print, asOf: onItsDate(universe) });
  return { universe, instruments, watched, live };
}

/** One REST round over every stock and near-month future (Kite takes 500 keys per request), and its first failure. */
async function seed(quotes, live) {
  const keys = live.quoteKeys({ futures: true });
  const rounds = await restRound(quotes, live, keys);
  return { keys, rounds, failed: rounds.find((r) => !r.result.ok) };
}

const skewOf = (rounds) => {
  const dated = rounds.find((r) => r.result.ok && r.result.kiteDateMs !== null);
  return dated === undefined ? null : dated.result.receiveMs - dated.result.kiteDateMs;
};

/** Build until no stock waits for the budget: the seed can leave every stock dirty. */
function buildAll(world) {
  for (let n = 0; n <= world.watched.size; n += 1) {
    const cycle = world.live.buildCycle();
    if (cycle.deferred === 0 || cycle.built === 0) break;
  }
}

/**
 * Run the live lookup. Without a Kite session the page opens logged out: it shows the stocks and the latest sealed
 * calls, and its Log in link starts this process's login helper on Kite's redirect port (adapters/kite/login.js);
 * once a session is saved, by that helper or another (npm run kite:login, the morning job), prices start without a
 * restart. Before today's universe is built it shows the newest saved one, and switches to today's once it is built.
 * --once still needs today's session and universe.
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
  const file = sessionFile(env);
  const loaded = loadSession(file, startMs);
  if (!loaded.ok) {
    print(loaded.reason);
    // A check needs prices; the page can wait for a login.
    if (args.once) return { ok: false, reason: 'session' };
  }
  const today = istDate(startMs);
  const found = readWatched(today, universeDir, !args.once);
  if (found.universe === null) {
    print(found.problem ?? `No watched universe for ${today}.`);
    print('run npm run kite:instruments, then npm run kite:universe');
    return { ok: false, reason: 'instruments' };
  }
  const registry = makeSourceRegistry({ mode: 'live', connections: liveConnections(args.store !== null) });
  let world = worldOf({ universe: found.universe, dataDir, registry, clock, print });
  if (world.live === null) {
    print(`No stock of the ${world.universe.date} universe could be built from the instrument lists: run npm run kite:instruments, then npm run kite:universe`);
    return { ok: false, reason: 'instruments' };
  }
  if (world.universe.date !== today) print(`No watched universe for ${today} yet (npm run kite:universe builds it after 09:00): showing the newest, of ${world.universe.date}`);
  const unknown = args.symbols.filter((symbol) => !world.watched.has(symbol));
  if (unknown.length > 0) {
    print(`Not in the watched universe of ${world.universe.date}: ${unknown.join(', ')}`);
    return { ok: false, reason: 'symbols', unknown };
  }

  let historyStore = null;
  if (args.store !== null) {
    try {
      historyStore = await openHistoryStore({ kind: args.store, env, now: clock.now });
    } catch (error) {
      print(`The history store could not be opened: ${error && error.message ? error.message : 'unknown error'}`);
      return { ok: false, reason: 'store' };
    }
  }
  const historyProvider = historyProviderFor(historyStore, { get: (symbol) => world.instruments.equities.get(symbol) });

  if (args.once) {
    const quotes = createQuoteClient({ apiKey: config.apiKey, accessToken: loaded.session.accessToken, fetchImpl, clock });
    const { keys, rounds, failed } = await seed(quotes, world.live);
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
      return { ok: false, reason: 'rest' };
    }
    const skewMs = skewOf(rounds);
    buildAll(world);
    printOnce(print, { live: world.live, symbols: args.symbols, asOfMs: clock.now(), skewMs, rounds, keyCount: keys.length });
    return { ok: true, port: null, once: true };
  }

  // The server strips these from every payload; a session adds its token.
  const secrets = [config.apiKey];
  // The session prices are read with (null: logged out), its REST client once prices start, and a token Kite refused.
  let session = loaded.ok ? loaded.session : null;
  let quotes = null;
  let refused = null;
  let stream = null;
  let skewMs = null;
  let sessionExpiresAtMs = null;
  // Set when a REST round finds the session ended (Kite can end it before 06:00); polling then stops.
  let sessionGone = false;
  // The stream counts as down from start until it opens, and again from any state other than open.
  let downSince = startMs;
  const timers = [];
  const idle = { since: startMs, attempt: 0, nextRetryAt: null, lastMessageAt: null, lastError: null };
  const feed = {
    status: () => ({
      ...(stream === null ? { ...idle, state: session === null ? 'logged_out' : 'idle' } : stream.status()), ...(sessionGone ? { state: 'session_expired' } : {}),
      // Until prices start, the page shows the newest universe and switches to today's once it is built.
      restOnly: !args.stream, sessionExpiresAtMs, clockSkewMs: skewMs, waitsForToday: quotes === null,
    }),
  };
  // Until prices start Kite has not been asked, so its sources are not connected and a missing price reads
  // "source not connected", never "no data" (SRC); the server reads the registry and records through these views.
  const waiting = makeSourceRegistry({
    mode: 'live', connections: Object.fromEntries(Object.entries(liveConnections(args.store !== null)).filter(([id]) => !PRICE_SOURCES.includes(id))),
  });
  const registryView = { get sources() { return (quotes === null ? waiting : registry).sources; } };
  const notAsked = (record) => (record.kind === 'Unavailable' && record.reasonCode === 'no_data_for_instrument' ? unavailable(record.missingKind, 'not_connected') : record);
  // The server reads whichever store is current: today's universe replaces the newest once it is built.
  const store = {
    symbols: () => world.live.symbols(),
    stock: (symbol) => {
      const found = world.live.stock(symbol);
      return found === null || quotes !== null ? found : { ...found, records: found.records.map(notAsked) };
    },
    dayStatus: () => world.live.dayStatus(),
    summary: () => world.live.summary(),
  };

  /**
   * Start prices with a session: one REST round seeds every stock and future, then the stream (unless
   * --no-stream) and the timers start. A session Kite refuses is not tried again.
   * @returns {Promise<'session' | 'permission' | null>} why prices did not start, or null
   */
  async function goLive(withSession) {
    const { accessToken } = withSession;
    secrets.push(accessToken);
    const client = createQuoteClient({ apiKey: config.apiKey, accessToken, fetchImpl, clock });
    const { rounds, failed } = await seed(client, world.live);
    if (failed !== undefined) {
      const r = failed.result;
      if (r.sessionExpired || r.permissionDenied) {
        refused = accessToken;
        if (r.sessionExpired) session = null;
        print(r.sessionExpired ? 'Kite says the session has expired: log in from the page, or run npm run kite:login'
          : `Kite refused the quote request (HTTP 403): ${r.message ?? 'no message'}. The API key may lack a market-data subscription.`);
        return r.sessionExpired ? 'session' : 'permission';
      }
      print(`The REST quote request failed (HTTP ${r.httpStatus ?? 'no response'}): ${r.message ?? 'no message'}`);
    }
    skewMs = skewOf(rounds);
    if (skewMs !== null && Math.abs(skewMs) > CLOCK_SKEW_REPORT_MS) {
      print(`This computer's clock differs from Kite's by about ${seconds(skewMs)}; order books stamped after their arrival are rejected.`);
    }
    buildAll(world);
    session = withSession;
    quotes = client;
    sessionExpiresAtMs = parseInstant(withSession.expiresAt);
    if (!listen) return null;
    if (args.stream) {
      stream = createKiteStream({
        apiKey: config.apiKey, accessToken, tokens: world.live.streamTokens(), sessionExpiresAtMs, WebSocketImpl, clock,
        checkSession: async () => (await kiteGet('/user/profile', { apiKey: config.apiKey, accessToken, fetchImpl })).status,
        onFrame: (bytes, receiveMs) => { world.live.ingestFrame(bytes, receiveMs); },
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
      restRound(quotes, world.live, keys).then((results) => {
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
    timers.push(
      setIntervalImpl(() => world.live.buildCycle(), BUILD.cycleMs),
      setIntervalImpl(() => poll('futures', world.live.quoteKeys({ stocks: false, futures: true })), BUILD.futuresPollMs),
      setIntervalImpl(() => { if (streamDown()) poll('stocks', world.live.quoteKeys()); }, BUILD.restFallbackMs),
      setIntervalImpl(() => {
        const s = world.live.summary();
        print(`kite-live: ${formatIstInstant(clock.now())}${SEP}day ${s.dayStatus}${SEP}${s.withQuote}/${s.stocks} quotes${SEP}${s.withBook} books${SEP}${s.withFutures} futures${SEP}${s.excludedTotal} excluded${s.state === 'ok' ? '' : `${SEP}${s.state}`}`);
      }, BUILD.logEveryMs),
    );
    if (stream !== null) stream.start();
    return null;
  }

  let checking = false;
  let failedDate = null;
  /**
   * While prices have not started: take a saved session (from the page's login, npm run kite:login or the morning
   * job) and, when the universe shown is not today's, today's once it is built; then start prices. Never throws.
   */
  async function check() {
    if (quotes !== null || checking) return;
    checking = true;
    try {
      const nowMs = clock.now();
      const saved = loadSession(file, nowMs);
      if (!saved.ok) {
        session = null;
        return;
      }
      if (saved.session.accessToken === refused) return;
      session = saved.session;
      const date = istDate(nowMs);
      if (world.universe.date !== date) {
        if (failedDate === date) return;
        const fresh = readWatched(date, universeDir, false);
        if (fresh.universe === null) {
          if (fresh.problem !== null) { failedDate = date; print(fresh.problem); }
          return;
        }
        const next = worldOf({ universe: fresh.universe, dataDir, registry, clock, print });
        if (next.live === null) {
          failedDate = date;
          print(`No stock of the ${date} universe could be built from the instrument lists: run npm run kite:instruments, then npm run kite:universe`);
          return;
        }
        world = next;
        print(`kite-live: now watching the universe of ${date}${SEP}${formatCount(world.watched.size)} stocks (reload the page for its list)`);
      }
      await goLive(saved.session);
    } catch (error) {
      print(`kite-live: prices not started (${error && error.message ? error.message : 'unknown error'})`);
    } finally {
      checking = false;
    }
  }

  let helper = null;
  /**
   * The page's Log in link: start this process's login helper on Kite's redirect port, then send the browser to
   * Kite's login. With the port taken (the morning job or npm run kite:login waiting), that helper saves the
   * session instead and check() picks it up. Null when no login can complete here.
   */
  async function login() {
    // Logged in already (prices run, or wait for today's universe): back to the page.
    if (session !== null) return '/ui/live.html';
    try {
      requireSecret(config);
    } catch (error) {
      print(`kite-live: ${error.message}`);
      return null;
    }
    if (helper === null) {
      try {
        helper = await startCallbackServer({
          port: config.port,
          onRequestToken: async (requestToken) => {
            const { record } = await saveLogin({ config, file, requestToken, fetchImpl, now: clock.now });
            return `Logged in to Kite. Session valid until ${record.expiresAt}. Back on the Market X-Ray page, prices start within seconds.`;
          },
        });
        print(`kite-live: waiting for Kite's redirect on ${redirectUrl(config.port)} (5 minutes)`);
        helper.done.then(() => check(), (error) => print(`kite-live: login not completed (${error && error.message ? error.message : 'unknown error'})`))
          .finally(() => { helper = null; });
      } catch (error) {
        print(error && error.code === 'EADDRINUSE'
          ? `kite-live: port ${config.port} is taken by another login helper (npm run kite:morning or kite:login); it saves the session, and prices then start here`
          : `kite-live: login helper not started (${error && error.message ? error.message : 'unknown error'})`);
      }
    }
    return loginUrl(config.apiKey);
  }

  const server = createLiveServer({
    root, store, feed, clock, registry: registryView, policyFor: () => ({ ...PROPOSED_POLICY }), historyProvider, callsProvider: callsProviderFor(historyStore),
    port: listenPort ?? args.port, tailnetHost: args.tailnetHost, secrets, log: print, login,
  });
  if (session !== null && world.universe.date === today) {
    const why = await goLive(session);
    if (why === 'permission') return { ok: false, reason: 'permission' };
  }
  if (!listen) return { ok: true, port: null, stop: async () => {} };

  if (quotes === null) timers.push(setIntervalImpl(check, WAIT_CHECK_MS));
  const stop = async () => {
    for (const timer of timers) clearIntervalImpl(timer);
    if (stream !== null) stream.stop();
    if (helper !== null) await helper.close();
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
  print(`Open http://127.0.0.1:${port}/ui/live.html${SEP}${formatCount(world.watched.size)} stocks${args.store === null ? '' : `${SEP}past comparisons from the ${args.store} store`}${args.stream ? '' : `${SEP}stream off`}`);
  if (session === null) print(`Not logged in to Kite: use the page's Log in to Kite link (or npm run kite:login); prices start once the session is saved`);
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
