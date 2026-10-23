// In-memory live state for the watched universe: the latest WebSocket packet and REST
// /quote entry per stock, merged by exchange time, and rebuilt into records in a 1 s
// coalesced build cycle. Each stock has three slots (Quote, LiquiditySnapshot and
// InstrumentContext for its near-month future). A record that fails its mapper or its
// constructor replaces its slot as a failure {kind, code, field}: the lookup shows it as
// Unavailable with the check, the log names it once a minute, and the other stocks load.
// An auction's indicative price never becomes Now (decision D37). Tokens and the universe
// are used only on their own IST date. Nothing is written anywhere; state lives in memory.
import { ContractError, unavailable, istDate, parseInstant, comparePrice } from '../../src/index.js';
import { classifyDay, sessionPhaseAt, sessionWindows, AUCTION_PHASES } from '../../src/session.js';
import { TickerError, SEGMENT_CODES, splitFrame, parsePacket } from './ticker.js';
import {
  snapshotInputFromPacket, snapshotInputFromRest, quoteInputFromPacket, quoteInputFromRest, futuresInputFromRest,
  buildLiveRecord, liveUnavailable, kiteTimeToInstant,
} from './live-map.js';
import { LIVE_CODES } from './live-codes.js';
import { assertUniverseFor, tokenIndex } from './universe.js';

/** Build and poll timings (milliseconds): cycle, per-cycle budget, log throttle, futures poll, REST fallback. */
export const BUILD = Object.freeze({ cycleMs: 1000, budgetMs: 50, logEveryMs: 60000, futuresPollMs: 60000, restFallbackMs: 5000, restFallbackAfterMs: 10000 });

/** The slots of one stock, in the order stock() returns them. */
export const LIVE_KINDS = Object.freeze(['Quote', 'LiquiditySnapshot', 'InstrumentContext']);

/** summary() lists at most this many excluded records. */
export const EXCLUDED_CAP = 50;

/** Every watched stock is a stock with derivatives, so the closing-auction model applies (src/session.js). */
const EQ_MARKET = Object.freeze({ segment: 'EQ', casEligible: true });

/** Epoch milliseconds of a Kite REST time, or null when it is missing, zero or unreadable. */
function restMs(value) {
  if (value === undefined || value === null || value === '' || value === 0) return null;
  try {
    return parseInstant(kiteTimeToInstant(value));
  } catch (error) {
    if (error instanceof ContractError) return null;
    throw error;
  }
}

/**
 * Should a new source replace the kept one? A missing time never replaces a timed value;
 * a later time does; on a tie the WebSocket wins (a REST value replaces only a REST value).
 */
function takes(kept, ms, source) {
  if (kept === null) return true;
  if (ms === null) return false;
  if (kept.ms === null) return true;
  if (ms > kept.ms) return true;
  return ms === kept.ms && (source === 'ws' || kept.source === 'rest');
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Create the live store for one universe day.
 * @param {{ universe: any, instruments: { equities: Map<string, object>, futures: Map<string, object> }, registry: object,
 *   clock: { now: () => number }, log?: (line: string) => void, budget?: typeof BUILD,
 *   buildRecord?: (kind: string, input: object) => { ok: boolean }, asOf?: number | string | null }} options
 *   buildRecord defaults to live-map's buildLiveRecord; tests may wrap it. asOf (default now) is the instant the
 *   universe's tokens are checked against: npm run live passes the universe's own date to show the newest universe
 *   before today's is built, and that store reads universe_outdated and takes no price.
 */
export function createLiveStore({ universe, instruments, registry, clock, log = (line) => console.log(line), budget = BUILD, buildRecord = buildLiveRecord, asOf = null } = /** @type {any} */ ({})) {
  if (!isObject(universe) || !Array.isArray(universe.members)) throw new TypeError('createLiveStore needs a parsed universe snapshot');
  if (!isObject(instruments) || !(instruments.equities instanceof Map) || !(instruments.futures instanceof Map)) {
    throw new TypeError('createLiveStore needs instruments: { equities, futures } from universeInstruments()');
  }
  if (!isObject(clock) || typeof clock.now !== 'function') throw new TypeError('createLiveStore needs a clock with now()');
  // Throws snapshot_date unless the universe is asOf's (by default today's): its tokens are valid only on its date.
  const tokens = tokenIndex(universe, asOf ?? clock.now());
  const stocks = new Map();
  const order = [];
  const byToken = new Map();
  const byFuturesKey = new Map();
  for (const member of universe.members) {
    const stock = instruments.equities.get(member.symbol);
    if (stock === undefined) continue;
    const entry = {
      symbol: member.symbol, stock, futures: instruments.futures.get(member.nearMonth) ?? null,
      token: member.equity.instrumentToken, futuresKey: `NFO:${member.nearMonth}`,
      book: null, quote: null, fut: null, lastTradeMs: null,
      slots: { Quote: null, LiquiditySnapshot: null, InstrumentContext: null },
    };
    const indexed = tokens.get(entry.token);
    if (indexed === undefined || indexed.segment !== 'EQ') throw new TypeError(`token of ${member.symbol} is not an equity token of the universe`);
    stocks.set(member.symbol, entry);
    order.push(member.symbol);
    byToken.set(entry.token, entry);
    // universeInstruments refuses a member whole when any contract fails, so a watched stock has its near month.
    if (entry.futures !== null) byFuturesKey.set(entry.futuresKey, entry);
  }
  if (order.length === 0) throw new TypeError('createLiveStore has no stock to watch: every universe member was refused');
  const position = new Map(order.map((symbol, i) => [symbol, i]));
  const dirty = new Set();
  const counts = {};
  const logged = new Map();
  let cursor = 0;
  let day = 'unknown';
  let state = 'ok';

  const bump = (code, n = 1) => { if (n > 0) counts[code] = (counts[code] ?? 0) + n; };
  const onUniverseDate = (ms) => istDate(ms) === universe.date;
  const noteTrade = (entry, ms) => { if (ms !== null && (entry.lastTradeMs === null || ms > entry.lastTradeMs)) entry.lastTradeMs = ms; };

  // ---------------------------------------------------------------- ingest

  /**
   * Take one WebSocket binary message. Refused frames and packets are counted by code.
   * @param {ArrayBuffer | Uint8Array} bytes
   * @param {number} receiveMs local receive time, read before anything else
   * @returns {{ packets: number, dropped: Record<string, number> }} packets kept, and drops by code
   */
  function ingestFrame(bytes, receiveMs) {
    const dropped = {};
    const drop = (code) => {
      dropped[code] = (dropped[code] ?? 0) + 1;
      bump(code);
    };
    if (!onUniverseDate(receiveMs)) {
      drop('universe_outdated');
      return { packets: 0, dropped };
    }
    let frame;
    try {
      frame = splitFrame(bytes);
    } catch (error) {
      if (!(error instanceof TickerError)) throw error;
      drop(error.code);
      return { packets: 0, dropped };
    }
    let packets = 0;
    for (const raw of frame.packets) {
      let packet;
      try {
        packet = parsePacket(raw);
      } catch (error) {
        if (!(error instanceof TickerError)) throw error;
        drop(error.code);
        continue;
      }
      if (packet.segment !== SEGMENT_CODES.nse) { drop('unsupported_segment'); continue; }
      const entry = byToken.get(packet.token);
      if (entry === undefined) { drop('unknown_token'); continue; }
      if (packet.mode !== 'full') { drop('not_full_mode'); continue; }
      const exchangeMs = packet.exchangeTime > 0 ? packet.exchangeTime * 1000 : null;
      if (!takes(entry.book, exchangeMs, 'ws')) { drop(exchangeMs === null ? 'no_exchange_time' : 'out_of_order'); continue; }
      entry.book = { source: 'ws', ms: exchangeMs, receiveMs, packet };
      const tradeMs = packet.lastTradeTime > 0 ? packet.lastTradeTime * 1000 : null;
      noteTrade(entry, tradeMs);
      if (takes(entry.quote, tradeMs, 'ws')) entry.quote = { source: 'ws', ms: tradeMs, receiveMs, packet };
      dirty.add(entry.symbol);
      packets += 1;
    }
    return { packets, dropped };
  }

  /**
   * Take one REST /quote result (createQuoteClient().fetchQuotes). Books keep the later
   * exchange time and quotes the later last-trade time; on a tie the WebSocket wins.
   * Futures entries (NFO keys) feed the InstrumentContext slot.
   * @param {object} result
   * @returns {{ applied: number, missing: string[] }} entries taken, and requested keys Kite left out
   */
  function ingestRest(result) {
    if (!isObject(result) || result.ok !== true || !isObject(result.data)) return { applied: 0, missing: [] };
    const receiveMs = result.receiveMs;
    if (!Number.isSafeInteger(receiveMs) || !onUniverseDate(receiveMs)) {
      bump('universe_outdated');
      return { applied: 0, missing: [] };
    }
    let applied = 0;
    for (const [key, item] of Object.entries(result.data)) {
      if (!isObject(item)) continue;
      if (key.startsWith('NSE:') && stocks.has(key.slice(4))) {
        const entry = stocks.get(key.slice(4));
        let took = false;
        const exchangeMs = restMs(item.timestamp);
        if (takes(entry.book, exchangeMs, 'rest')) { entry.book = { source: 'rest', ms: exchangeMs, receiveMs, entry: item }; took = true; }
        const tradeMs = restMs(item.last_trade_time);
        noteTrade(entry, tradeMs);
        if (takes(entry.quote, tradeMs, 'rest')) { entry.quote = { source: 'rest', ms: tradeMs, receiveMs, entry: item }; took = true; }
        if (took) { dirty.add(entry.symbol); applied += 1; }
      } else if (byFuturesKey.has(key)) {
        const entry = byFuturesKey.get(key);
        const observedMs = restMs(item.timestamp);
        if (takes(entry.fut, observedMs, 'rest')) {
          entry.fut = { source: 'rest', ms: observedMs, receiveMs, entry: item };
          dirty.add(entry.symbol);
          applied += 1;
        }
      }
    }
    const missing = Array.isArray(result.missing) ? result.missing.filter((key) => typeof key === 'string') : [];
    bump('rest_key_missing', missing.length);
    return { applied, missing };
  }

  // ---------------------------------------------------------------- build

  function logOnce(symbol, failure, nowMs) {
    const key = `${symbol}|${failure.kind}|${failure.code}`;
    const last = logged.get(key);
    if (last !== undefined && nowMs - last < budget.logEveryMs) return;
    logged.set(key, nowMs);
    log(`kite-live: excluded ${failure.kind} ${symbol} ${failure.code} ${failure.field ?? '-'}`);
  }

  function setSlot(entry, kind, result, nowMs) {
    if (result.ok) {
      entry.slots[kind] = { record: result.record };
      return;
    }
    const failure = { kind, code: result.code, field: typeof result.field === 'string' && result.field !== '' ? result.field : null };
    entry.slots[kind] = { failure };
    logOnce(entry.symbol, failure, nowMs);
  }

  function buildBook(entry, dayStatus, today) {
    const book = entry.book;
    // The observed day status is today's; a book stamped on another IST date reads unknown.
    const bookDay = book.ms === null || istDate(book.ms) === today ? dayStatus : 'unknown';
    const options = { stock: entry.stock, dayStatus: bookDay, receiveMs: book.receiveMs };
    const mapped = book.source === 'ws' ? snapshotInputFromPacket(book.packet, options) : snapshotInputFromRest(book.entry, options);
    if (!mapped.ok) return mapped;
    const built = buildRecord('LiquiditySnapshot', mapped.input);
    if (built.ok && built.record.sessionPhase === undefined) {
      return { ok: false, kind: 'LiquiditySnapshot', code: 'no_session_phase', field: 'sessionPhase', message: LIVE_CODES.no_session_phase };
    }
    return built;
  }

  /**
   * The last-trade time a quote must pass to become Now while an auction may be running:
   * the kept Quote's exchange time, or just before the auction window opened. null outside
   * auctions. The scheduled phase is used even while the day is still unknown (09:00 to the
   * pre-open match), because an indicative price must never read as a trade.
   */
  function auctionFloor(entry, receiveMs, dayStatus) {
    if (dayStatus === 'closed') return null;
    const { phase } = sessionPhaseAt(EQ_MARKET, receiveMs, 'session');
    if (!AUCTION_PHASES.includes(phase)) return null;
    const kept = entry.slots.Quote !== null && entry.slots.Quote.record ? entry.slots.Quote.record : null;
    if (kept !== null) return parseInstant(kept.exchangeTime);
    const window = sessionWindows(EQ_MARKET, istDate(receiveMs)).windows.find((w) => w.start <= receiveMs && receiveMs < w.end);
    return window.start - 1;
  }

  function buildQuote(entry, dayStatus, nowMs) {
    const quote = entry.quote;
    const options = { stock: entry.stock, receiveMs: quote.receiveMs };
    const mapped = quote.source === 'ws' ? quoteInputFromPacket(quote.packet, options) : quoteInputFromRest(quote.entry, options);
    if (mapped.ok) {
      const floor = auctionFloor(entry, quote.receiveMs, dayStatus);
      if (floor !== null && parseInstant(mapped.input.exchangeTime) <= floor) {
        const kept = entry.slots.Quote !== null && entry.slots.Quote.record ? entry.slots.Quote.record : null;
        if (kept === null || comparePrice(kept.lastPrice, mapped.input.lastPrice) !== 0) bump('indicative_price_ignored');
        return;
      }
    }
    setSlot(entry, 'Quote', mapped.ok ? buildRecord('Quote', mapped.input) : mapped, nowMs);
  }

  function buildFutures(entry) {
    const fut = entry.fut;
    const mapped = futuresInputFromRest(fut.entry, { stock: entry.stock, futures: entry.futures, receiveMs: fut.receiveMs });
    return mapped.ok ? buildRecord('InstrumentContext', mapped.input) : mapped;
  }

  function buildStock(entry, dayStatus, nowMs) {
    if (entry.book !== null) setSlot(entry, 'LiquiditySnapshot', buildBook(entry, dayStatus, istDate(nowMs)), nowMs);
    if (entry.quote !== null) buildQuote(entry, dayStatus, nowMs);
    if (entry.fut !== null) setSlot(entry, 'InstrumentContext', buildFutures(entry), nowMs);
  }

  /**
   * One coalesced build. Dirty stocks are taken round-robin from where the last cycle
   * stopped until the budget is spent; the rest wait (budget_deferred). Reads the clock
   * once at the start and once after each stock. Never throws for data problems.
   * @returns {{ built: number, deferred: number, ms: number }}
   */
  function buildCycle() {
    const start = clock.now();
    try {
      assertUniverseFor(universe, start);
    } catch {
      // The universe is not today's (after IST midnight): its tokens no longer hold.
      state = 'universe_outdated';
      bump('universe_outdated');
      return { built: 0, deferred: dirty.size, ms: 0 };
    }
    state = 'ok';
    const today = istDate(start);
    const traded = order.filter((symbol) => {
      const ms = stocks.get(symbol).lastTradeMs;
      return ms !== null && istDate(ms) === today;
    }).length;
    const status = classifyDay({ date: today, tradedCount: traded, watchedCount: order.length });
    if (status !== day) {
      day = status;
      // A book's phase depends on the day status, so every kept book is rebuilt.
      for (const entry of stocks.values()) if (entry.book !== null) dirty.add(entry.symbol);
    }
    const queue = [];
    for (let i = 0; i < order.length; i += 1) {
      const symbol = order[(cursor + i) % order.length];
      if (dirty.has(symbol)) queue.push(symbol);
    }
    let built = 0;
    let elapsed = 0;
    for (const symbol of queue) {
      if (elapsed >= budget.budgetMs) break;
      dirty.delete(symbol);
      buildStock(stocks.get(symbol), day, start);
      built += 1;
      cursor = (position.get(symbol) + 1) % order.length;
      elapsed = clock.now() - start;
    }
    bump('budget_deferred', dirty.size);
    return { built, deferred: dirty.size, ms: elapsed };
  }

  // ---------------------------------------------------------------- read

  /**
   * One stock's three slots as records or Unavailable values, plus the record checks of
   * failed slots. A slot that never received data is no_data_for_instrument. null for a
   * symbol that is not watched.
   * @param {string} symbol
   */
  function stock(symbol) {
    const entry = stocks.get(symbol);
    if (entry === undefined) return null;
    const records = [];
    const checks = [];
    for (const kind of LIVE_KINDS) {
      const slot = entry.slots[kind];
      if (slot === null) records.push(unavailable(kind, 'no_data_for_instrument', { registry }));
      else if (slot.record) records.push(slot.record);
      else {
        records.push(liveUnavailable(kind, slot.failure.code, registry));
        checks.push({ ...slot.failure });
      }
    }
    return { symbol, records, checks };
  }

  function failures() {
    const out = [];
    for (const symbol of order) {
      for (const kind of LIVE_KINDS) {
        const slot = stocks.get(symbol).slots[kind];
        if (slot !== null && slot.failure) out.push({ symbol, ...slot.failure });
      }
    }
    return out;
  }

  /** Counts for the lookup header and the terminal. excluded holds at most 50 entries; excludedByCode counts all. */
  function summary() {
    const withRecord = (kind) => order.filter((symbol) => {
      const slot = stocks.get(symbol).slots[kind];
      return slot !== null && Boolean(slot.record);
    }).length;
    const all = failures();
    const excludedByCode = {};
    for (const f of all) excludedByCode[f.code] = (excludedByCode[f.code] ?? 0) + 1;
    return {
      date: universe.date, state, dayStatus: day, stocks: order.length,
      withQuote: withRecord('Quote'), withBook: withRecord('LiquiditySnapshot'), withFutures: withRecord('InstrumentContext'),
      excluded: all.slice(0, EXCLUDED_CAP), excludedTotal: all.length, excludedByCode, counts: { ...counts },
    };
  }

  /**
   * REST keys: 'NSE:<SYM>' for every watched stock, plus 'NFO:<near-month tradingsymbol>'
   * with { futures: true }. { stocks: false, futures: true } gives the futures keys only.
   * @param {{ stocks?: boolean, futures?: boolean }} [which]
   */
  function quoteKeys({ stocks: withStocks = true, futures = false } = {}) {
    const keys = withStocks ? order.map((symbol) => `NSE:${symbol}`) : [];
    if (futures) for (const symbol of order) if (stocks.get(symbol).futures !== null) keys.push(stocks.get(symbol).futuresKey);
    return keys;
  }

  return Object.freeze({
    ingestFrame, ingestRest, buildCycle, stock, summary, quoteKeys,
    /** The day status of the last build cycle ('unknown' before the first). */
    dayStatus: () => day,
    /** Watched symbols, in universe order. */
    symbols: () => [...order],
    /** Equity instrument tokens for the WebSocket, in universe order. */
    streamTokens: () => order.map((symbol) => stocks.get(symbol).token),
  });
}
