// View model for the slice 4 stock lookup (ui/live.html). It reads the JSON the local
// live server sends (npm run live), rebuilds every record with its constructor, and
// turns one stock into a deep-frozen object of display strings with the same section
// builders as the slice 2 detail (./sections.js). Observed records only: no fixtures,
// and no ranking of its own; the latest sealed calls come as plain JSON and are shown as
// sealed, and the stock's daily bars as exact prices for ./live-chart.js. No DOM and no
// clock: every time shown comes from the payload.
import {
  ContractError, reviveRecord, makeSourceRegistry, isKnownAsOf, parseInstant, parseDate, istDate, formatDate, formatTimeRelative,
  unavailable, RECORD_FIELDS, toPrice, comparePrice, formatPrice,
} from '../src/index.js';
import { SEP, STATUS, TEXT, MISSING_LABELS, LABELS, formatCount, formatRupees, asOfText } from '../src/text.js';
import { istInstant, dayDiff } from '../src/time.js';
import { addDays } from '../src/exact.js';
import { RULE_SET } from '../src/rule-sets.js';
import { isUnsafeChar } from '../src/errors.js';
import { reviveComparisonResult } from '../src/comparison.js';
import { comparisonView } from '../src/comparison-display.js';
import { COPY } from './copy.js';
import { LIVE_COPY } from './live-copy.js';
import { buildEvidenceSections, nowBlock, pick, statusFor, titleFor, missingSection, kindForSection } from './sections.js';

/** The payload version this page reads (the `v` key). */
export const LIVE_PAYLOAD_VERSION = 1;
/** Coverage lists at most this many excluded records, then a count of the rest. */
export const COVERAGE_LINE_CAP = 20;
/** A clock difference from Kite above this many milliseconds is shown. */
export const CLOCK_SKEW_LIMIT_MS = 2000;
/** Search text is capped at this many characters, as on the slice 2 screen. */
export const MAX_SYMBOL_LENGTH = 40;
/** Kite full mode reports five order-book levels a side; a deeper book is refused, never cut. */
export const BOOK_LEVELS = 5;
/** A stock payload carries at most this many daily bars (the live server's CHART_BARS); more are refused, never cut. */
export const MAX_BARS = 250;

const PAYLOAD_KEYS = Object.freeze(['v', 'asOf', 'registry', 'policy', 'feed', 'universe', 'stock', 'calls']);
const CALL_SIDES = Object.freeze(['buying', 'selling']);
/** Every reason the frozen rule set's scan gives a stock and side (src/scan.js). */
const SEAL_REASONS = Object.freeze(Object.keys(LIVE_COPY.reasons));
const REQUIRED_KEYS = Object.freeze(['v', 'asOf', 'registry', 'policy', 'feed', 'universe']);
/** The record kinds the live server sends for a stock, one slot each. */
const LIVE_KINDS = Object.freeze(['Quote', 'LiquiditySnapshot', 'InstrumentContext']);
const HISTORY_KIND = 'HistoricalMatchSet';
const FEED_STATES = Object.freeze(['idle', 'connecting', 'open', 'waiting', 'stopped', 'failed', 'session_expired']);
const DAY_STATUSES = Object.freeze(['session', 'closed', 'unknown']);
const CONNECTIONS = Object.freeze(['observed', 'not_connected']);
const TEXT_CAP = 80;
const HINT = 'Use the payload the local live server sends (npm run live).';
/**
 * Whether order books carry a session phase in this contract (D36). Until INTEGRATE adds the
 * field no book can have one; from then on an observed book without one is refused.
 */
const PHASED_BOOKS = RECORD_FIELDS.LiquiditySnapshot.optional.includes('sessionPhase');

/** Payloads returned by readLivePayload(); buildLiveView() accepts nothing else. */
const readPayloads = new WeakSet();

// ---------------------------------------------------------------- checks

function fail(where, field, code, problem, got, expected, hint = HINT) {
  return new ContractError({ kind: where, field, code, problem, got, expected, hint });
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function objectAt(where, field, value) {
  if (!isObject(value)) throw fail(where, field, 'bad_type', `${field} is not an object`, value, 'a JSON object');
  return value;
}

function listAt(where, field, value) {
  if (!Array.isArray(value)) throw fail(where, field, 'bad_type', `${field} is not a list`, value, 'a JSON array');
  return value;
}

function countAt(where, field, value) {
  if (!Number.isSafeInteger(value) || value < 0) throw fail(where, field, 'bad_type', `${field} is not a count`, value, 'a non-negative safe integer');
  return value;
}

function booleanAt(where, field, value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw fail(where, field, 'bad_type', `${field} is not true or false`, value, 'a boolean');
  return value;
}

/** Display text from the server: non-empty, at most 80 characters, no control, bidi or invisible characters. */
function textAt(where, field, value) {
  if (typeof value !== 'string' || value.length === 0) throw fail(where, field, 'bad_type', `${field} is not text`, value, 'a non-empty string');
  if (value.length > TEXT_CAP || Array.from(value).some((ch) => isUnsafeChar(ch.codePointAt(0)))) {
    throw fail(where, field, 'unsafe_text', `${field} is too long or has unsafe characters`, value, `at most ${TEXT_CAP} plain characters`);
  }
  return value;
}

function oneOfAt(where, field, value, allowed) {
  if (!allowed.includes(value)) throw fail(where, field, 'bad_enum', `${field} is not a known value`, value, allowed.join(' | '));
  return value;
}

/** An instant as epoch milliseconds or ISO 8601 text, or null when absent. */
function instantAt(where, field, value) {
  if (value === undefined || value === null) return null;
  if (Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string') return parseInstant(value, { kind: where, field });
  throw fail(where, field, 'bad_type', `${field} is not a time`, value, 'epoch milliseconds, an ISO 8601 instant with offset, or null');
}

function deepFreeze(value) {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

// ---------------------------------------------------------------- payload parts

function readRegistry(where, value) {
  objectAt(where, 'registry', value);
  for (const key of Object.keys(value)) {
    if (key !== 'mode' && key !== 'connections') throw fail(where, `registry.${key}`, 'unknown_ctx_key', 'unknown registry key', key, 'mode | connections');
  }
  if (value.mode !== 'live') {
    throw fail(where, 'registry.mode', 'bad_enum', 'the lookup shows observed data from a live registry only', value.mode, 'live',
      'Fixtures belong to the slice 2 demo screen.');
  }
  const connections = value.connections === undefined ? {} : objectAt(where, 'registry.connections', value.connections);
  for (const [id, connection] of Object.entries(connections)) oneOfAt(where, `registry.connections.${id}`, connection, CONNECTIONS);
  return makeSourceRegistry({ mode: 'live', connections: { ...connections } });
}

function readFeed(where, value) {
  objectAt(where, 'feed', value);
  const session = value.session === undefined ? {} : objectAt(where, 'feed.session', value.session);
  const skew = value.clockSkewMs;
  if (skew !== undefined && skew !== null && !Number.isSafeInteger(skew)) {
    throw fail(where, 'feed.clockSkewMs', 'bad_type', 'the clock skew is not whole milliseconds', skew, 'a safe integer or null');
  }
  return Object.freeze({
    state: oneOfAt(where, 'feed.state', value.state, FEED_STATES),
    dayStatus: oneOfAt(where, 'feed.dayStatus', value.dayStatus, DAY_STATUSES),
    restOnly: booleanAt(where, 'feed.restOnly', value.restOnly, false),
    sessionExpired: booleanAt(where, 'feed.session.expired', session.expired, false),
    attempt: value.attempt === undefined || value.attempt === null ? null : countAt(where, 'feed.attempt', value.attempt),
    lastMessageMs: instantAt(where, 'feed.lastMessageAt', value.lastMessageAt),
    nextRetryMs: instantAt(where, 'feed.nextRetryAt', value.nextRetryAt),
    clockSkewMs: skew === undefined ? null : skew,
  });
}

/** One {kind, code, field} record-check result; excluded universe entries also name their symbol. */
function readCheck(where, field, value, withSymbol) {
  objectAt(where, field, value);
  const out = {
    kind: oneOfAt(where, `${field}.kind`, value.kind, LIVE_KINDS),
    code: textAt(where, `${field}.code`, value.code),
    field: value.field === undefined || value.field === null ? null : textAt(where, `${field}.field`, value.field),
  };
  if (withSymbol) out.symbol = textAt(where, `${field}.symbol`, value.symbol);
  return Object.freeze(out);
}

/**
 * The watched-list counts. The server lists a capped number of excluded records;
 * excludedTotal, when sent, counts them all (else the list is taken as complete).
 */
function readUniverse(where, value) {
  objectAt(where, 'universe', value);
  const excluded = listAt(where, 'universe.excluded', value.excluded).map((entry, i) => readCheck(where, `universe.excluded[${i}]`, entry, true));
  const excludedTotal = value.excludedTotal === undefined ? excluded.length : countAt(where, 'universe.excludedTotal', value.excludedTotal);
  if (excludedTotal < excluded.length) {
    throw fail(where, 'universe.excludedTotal', 'coverage_invalid', 'fewer excluded records in total than are listed', excludedTotal,
      `at least ${excluded.length}, the number listed`, 'Send the count of every excluded record, listed or not.');
  }
  return Object.freeze({
    date: parseDate(value.date, { kind: where, field: 'universe.date' }),
    stocks: countAt(where, 'universe.stocks', value.stocks),
    withQuote: countAt(where, 'universe.withQuote', value.withQuote),
    excluded: Object.freeze(excluded),
    excludedTotal,
  });
}

/** The symbol a live record is about: the stock of a futures context, else the record's instrument. */
const symbolOf = (record) => (record.kind === 'InstrumentContext' ? record.stock.symbol : record.instrument.symbol);

function readRecords(where, value, symbol) {
  const seen = new Set();
  return Object.freeze(listAt(where, 'stock.records', value).map((entry, i) => {
    const field = `stock.records[${i}]`;
    objectAt(where, field, entry);
    const record = reviveRecord(entry);
    const kind = record.kind === 'Unavailable' ? record.missingKind : record.kind;
    oneOfAt(where, record.kind === 'Unavailable' ? `${field}.missingKind` : `${field}.kind`, kind, LIVE_KINDS);
    if (record.provenance !== 'observed') {
      throw fail(where, `${field}.provenance`, 'bad_enum', 'the lookup shows observed records only', record.provenance, 'observed',
        'Synthetic records belong to the slice 2 demo screen.');
    }
    if (seen.has(kind)) throw fail(where, field, 'bad_enum', 'two entries for one kind', kind, 'one entry per kind', 'Send one record or Unavailable value per kind.');
    seen.add(kind);
    if (record.kind !== 'Unavailable' && symbolOf(record) !== symbol) {
      throw fail(where, field, 'instrument_mismatch', 'the record belongs to another stock', symbolOf(record), symbol, 'Send only the requested stock.');
    }
    if (record.kind === 'LiquiditySnapshot') readBook(where, field, record);
    return record;
  }));
}

/** An observed book shows at most five levels a side and, once phases exist, says its session phase. */
function readBook(where, field, book) {
  for (const side of ['bids', 'asks']) {
    if (book[side].length > BOOK_LEVELS) {
      throw fail(where, `${field}.${side}`, 'bad_enum', 'more than five levels a side', book[side].length, `at most ${BOOK_LEVELS} levels (Kite full mode)`,
        'Send the book as Kite reports it.');
    }
  }
  if (PHASED_BOOKS && book.sessionPhase === undefined) {
    throw fail(where, `${field}.sessionPhase`, 'missing_field', 'an observed book has no session phase', undefined, 'a session phase from src/session.js',
      'The live server refuses a book without a phase (no_session_phase); restart npm run live.');
  }
}

function readHistory(where, value, symbol) {
  if (value === undefined || value === null) return null;
  objectAt(where, 'stock.history', value);
  const history = value.kind === 'ComparisonResult' ? reviveComparisonResult(value) : reviveRecord(value);
  if (history.kind === 'Unavailable') {
    oneOfAt(where, 'stock.history.missingKind', history.missingKind, [HISTORY_KIND]);
  } else if (history.kind !== 'ComparisonResult') {
    throw fail(where, 'stock.history.kind', 'bad_enum', 'history is not a comparison result', history.kind, 'ComparisonResult | Unavailable(HistoricalMatchSet)');
  }
  if (history.provenance !== 'observed') {
    throw fail(where, 'stock.history.provenance', 'bad_enum', 'the lookup shows observed history only', history.provenance, 'observed',
      'Demo history belongs to the slice 2 demo screen.');
  }
  if (history.kind === 'ComparisonResult' && history.instrument.symbol !== symbol) {
    throw fail(where, 'stock.history', 'instrument_mismatch', 'the history belongs to another stock', history.instrument.symbol, symbol, "Send the stock's own history.");
  }
  return history;
}

/**
 * The stock's daily bars, oldest first: real dates in strictly rising order, exact positive prices with
 * open and close inside low..high, and a volume count. Absent reads as none.
 */
function readBars(where, value) {
  if (value === undefined) return Object.freeze([]);
  const list = listAt(where, 'stock.bars', value);
  if (list.length > MAX_BARS) throw fail(where, 'stock.bars', 'bad_enum', `more than ${MAX_BARS} daily bars`, list.length, `at most ${MAX_BARS}`, 'Send the latest bars only.');
  let previous = '';
  return Object.freeze(list.map((bar, i) => {
    const f = `stock.bars[${i}]`;
    objectAt(where, f, bar);
    const priceAt = (key) => toPrice(textAt(where, `${f}.${key}`, bar[key]), { kind: where, field: `${f}.${key}` });
    const out = Object.freeze({
      date: parseDate(bar.date, { kind: where, field: `${f}.date` }), open: priceAt('open'), high: priceAt('high'), low: priceAt('low'), close: priceAt('close'),
      volume: countAt(where, `${f}.volume`, bar.volume),
    });
    if (out.date <= previous) throw fail(where, `${f}.date`, 'time_order', 'daily bars are not in date order', out.date, `a date after ${previous}`);
    if ([out.open, out.close].some((p) => comparePrice(p, out.low) < 0 || comparePrice(p, out.high) > 0)) {
      throw fail(where, f, 'inverted_range', 'open or close lies outside low..high', `${formatPrice(out.low)}..${formatPrice(out.high)}`, 'low <= open, close <= high');
    }
    previous = out.date;
    return out;
  }));
}

function readStock(where, value) {
  if (value === undefined || value === null) return null;
  objectAt(where, 'stock', value);
  const symbol = textAt(where, 'stock.symbol', value.symbol);
  const checks = value.checks === undefined ? [] : listAt(where, 'stock.checks', value.checks).map((entry, i) => readCheck(where, `stock.checks[${i}]`, entry, false));
  return Object.freeze({
    symbol,
    records: readRecords(where, value.records, symbol),
    checks: Object.freeze(checks),
    history: readHistory(where, value.history, symbol),
    bars: readBars(where, value.bars),
  });
}

/**
 * Read one payload of the local live server: { v: 1, asOf, registry, policy, feed,
 * universe, stock }. Every record is rebuilt by its constructor; only observed records of
 * the requested stock are accepted, with books of at most five levels a side that carry a
 * session phase once the contract has phases. Throws ContractError (unknown_ctx_key,
 * ctx_required, missing_field, coverage_invalid, bad_type, bad_enum, instrument_mismatch,
 * unsafe_text, or a constructor's own code).
 * @param {object | string} json the parsed payload (or its JSON text)
 * @returns {{ asOf: string, asOfMs: number, registry: object, policy: object, feed: object, universe: object, stock: object | null }}
 */
/** The latest sealed calls the server sends (the `calls` key), or null when it sends none. */
function readCalls(where, value) {
  if (value === undefined) return null;
  objectAt(where, 'calls', value);
  const priceAt = (field, text) => toPrice(textAt(where, field, text), { kind: where, field });
  const rows = listAt(where, 'calls.rows', value.rows).map((row, i) => {
    const f = `calls.rows[${i}]`;
    objectAt(where, f, row);
    const now = row.now === null ? null : objectAt(where, `${f}.now`, row.now);
    return {
      side: oneOfAt(where, `${f}.side`, row.side, CALL_SIDES), rank: countAt(where, `${f}.rank`, row.rank), symbol: textAt(where, `${f}.symbol`, row.symbol),
      zoneLow: priceAt(`${f}.zoneLow`, row.zoneLow), zoneHigh: priceAt(`${f}.zoneHigh`, row.zoneHigh), baseDate: parseDate(row.baseDate, { kind: where, field: `${f}.baseDate` }),
      zoneDay: countAt(where, `${f}.zoneDay`, row.zoneDay), close: priceAt(`${f}.close`, row.close),
      volumeRatioHundredths: countAt(where, `${f}.volumeRatioHundredths`, row.volumeRatioHundredths),
      now: now === null ? null : { price: priceAt(`${f}.now.price`, now.price), atMs: parseInstant(now.at, { kind: where, field: `${f}.now.at` }) },
      bars: listAt(where, `${f}.bars`, row.bars ?? []).map((bar, j) => {
        const g = `${f}.bars[${j}]`;
        objectAt(where, g, bar);
        return { date: parseDate(bar.date, { kind: where, field: `${g}.date` }), high: priceAt(`${g}.high`, bar.high), low: priceAt(`${g}.low`, bar.low), close: priceAt(`${g}.close`, bar.close) };
      }),
    };
  });
  const sealedAtMs = parseInstant(value.sealedAt, { kind: where, field: 'calls.sealedAt' });
  const insertedAtMs = value.insertedAt === undefined || value.insertedAt === null ? sealedAtMs : parseInstant(value.insertedAt, { kind: where, field: 'calls.insertedAt' });
  // The stock's own gate result on each side (seal.reasons[symbol]), sent with a stock payload only.
  const reasonAt = (field, r) => {
    objectAt(where, field, r);
    return { reason: oneOfAt(where, `${field}.reason`, r.reason, SEAL_REASONS), rank: r.rank === undefined || r.rank === null ? null : countAt(where, `${field}.rank`, r.rank) };
  };
  const reasons = new Map(Object.entries(value.reasons === undefined ? {} : objectAt(where, 'calls.reasons', value.reasons)).map(([symbol, sides]) => {
    const f = `calls.reasons.${textAt(where, 'calls.reasons', symbol)}`;
    objectAt(where, f, sides);
    return [symbol, { buying: reasonAt(`${f}.buying`, sides.buying), selling: reasonAt(`${f}.selling`, sides.selling) }];
  }));
  return {
    dataDate: parseDate(value.dataDate, { kind: where, field: 'calls.dataDate' }), sealedAtMs: Math.max(sealedAtMs, insertedAtMs),
    ruleSetId: textAt(where, 'calls.ruleSetId', value.ruleSetId), rows, reasons,
  };
}

const rupees = (price) => formatRupees(price, 2);
const ratioText = (hundredths) => `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}×`;
const shortDate = (date) => formatDate(date).slice(0, 6);
const SWING = RULE_SET.constants['call-swing-1'];
// 05 Jan 1970 was a Monday. No holiday list is connected, so a weekday stands for a session.
const isWeekday = (date) => dayDiff('1970-01-05', date) % 7 < 5;
const atIst = (date, hhmm) => istInstant(date, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));

function weekdaysAfter(date, n) {
  const out = [];
  for (let d = addDays(date, 1); out.length < n; d = addDays(d, 1)) if (isWeekday(d)) out.push(d);
  return out;
}

/**
 * The paper entry of rule set call-swing-1: the first weekday on or after the seal's IST date, at its
 * open auction when sealed before it, else at its close auction; null when sealed after that close.
 */
function entryOf(sealMs) {
  let day = istDate(sealMs);
  while (!isWeekday(day)) day = addDays(day, 1);
  if (SWING.openBasisAllowed && sealMs < atIst(day, SWING.openAuctionIst)) return { date: day, auction: 'open' };
  if (sealMs < atIst(day, SWING.closeAuctionIst)) return { date: day, auction: 'close' };
  return null;
}

const CHART = Object.freeze({ width: 640, height: 200, left: 6, right: 110, top: 16, bottom: 24, sessions: 22 });
const SPARK = Object.freeze({ width: 120, height: 32, closes: 20 });
const num = (price) => price.minor / 10 ** price.scale;
const r1 = (v) => Math.round(v * 10) / 10;

/**
 * One call's chart as SVG user units: its daily closes up to D, the zone band, today's price, and the
 * paper entry and exit on a weekday axis that runs to the exit. Prices become Numbers here for drawing only.
 */
function chartOf(row, dataDate, entry, exitDate, asOfMs) {
  const C = LIVE_COPY.calls;
  const past = row.bars.filter((b) => b.date <= dataDate).slice(-CHART.sessions);
  const dates = [...past.map((b) => b.date), ...weekdaysAfter(dataDate, SWING.horizonSessions)];
  const at = new Map(dates.map((d, i) => [d, i]));
  const values = [...past.flatMap((b) => [num(b.high), num(b.low)]), num(row.zoneLow), num(row.zoneHigh), ...(row.now === null ? [] : [num(row.now.price)])];
  const pad = (Math.max(...values) - Math.min(...values)) * 0.08 || Math.max(...values) * 0.01;
  const lo = Math.min(...values) - pad;
  const hi = Math.max(...values) + pad;
  const xOf = (i) => r1(CHART.left + (i * (CHART.width - CHART.left - CHART.right)) / Math.max(1, dates.length - 1));
  const yOf = (v) => r1(CHART.top + ((hi - v) * (CHART.height - CHART.top - CHART.bottom)) / (hi - lo));
  const buying = row.side === 'buying';
  const today = istDate(asOfMs);
  const right = CHART.width - CHART.right + 6;
  return {
    width: CHART.width, height: CHART.height, scale: `${r1(lo)}:${r1(hi)}`,
    label: C.chartLabel(row.symbol, rupees(row.zoneLow), rupees(row.zoneHigh), entry === null ? null : `${shortDate(entry.date)} ${entry.auction}`, shortDate(exitDate), buying),
    zone: { x: xOf(0), width: r1(xOf(dates.length - 1) - xOf(0)), y: yOf(num(row.zoneHigh)), height: r1(yOf(num(row.zoneLow)) - yOf(num(row.zoneHigh))), side: row.side },
    zoneHigh: { x: right, y: yOf(num(row.zoneHigh)), text: rupees(row.zoneHigh) },
    zoneLow: { x: right, y: yOf(num(row.zoneLow)), text: rupees(row.zoneLow) },
    closes: past.map((b, i) => `${xOf(i)},${yOf(num(b.close))}`).join(' '),
    last: past.length === 0 ? null : { x: xOf(past.length - 1), y: yOf(num(past[past.length - 1].close)) },
    now: row.now === null || !at.has(today) ? null : { x: xOf(at.get(today)), y: yOf(num(row.now.price)), text: rupees(row.now.price) },
    entry: entry === null || !at.has(entry.date) ? null : { x: xOf(at.get(entry.date)), text: buying ? C.mark.buy(shortDate(entry.date), entry.auction) : C.mark.short(shortDate(entry.date), entry.auction) },
    exit: { x: xOf(at.get(exitDate)), text: buying ? C.mark.sell(shortDate(exitDate)) : C.mark.cover(shortDate(exitDate)) },
    axis: { y: CHART.height - 6, first: { x: xOf(0), text: past.length === 0 ? '' : shortDate(past[0].date) }, data: past.length === 0 ? null : { x: xOf(past.length - 1), text: shortDate(dataDate) } },
  };
}

/**
 * A call's watchlist sparkline: its last 20 daily closes up to D as SVG points scaled to their own range,
 * its last close with its date, and a label naming the range; null without bars.
 */
function sparkOf(row, dataDate) {
  const W = LIVE_COPY.watchlist;
  const past = row.bars.filter((b) => b.date <= dataDate).slice(-SPARK.closes);
  if (past.length === 0) return null;
  const closes = past.map((b) => b.close);
  const low = closes.reduce((a, b) => (comparePrice(b, a) < 0 ? b : a));
  const high = closes.reduce((a, b) => (comparePrice(b, a) > 0 ? b : a));
  const span = num(high) - num(low);
  const yOf = (p) => r1(span === 0 ? SPARK.height / 2 : 2 + ((num(high) - num(p)) * (SPARK.height - 4)) / span);
  const last = past.at(-1);
  return {
    width: SPARK.width, height: SPARK.height,
    points: closes.map((p, i) => `${r1((i * SPARK.width) / Math.max(1, past.length - 1))},${yOf(p)}`).join(' '),
    close: W.close(rupees(last.close), shortDate(last.date)),
    label: W.label(row.symbol, formatCount(past.length), rupees(low), rupees(high)),
  };
}

/** The seal's paper entry (null when not entered) and exit date under call-swing-1. */
const planOf = (calls) => ({ entry: entryOf(calls.sealedAtMs), exit: weekdaysAfter(calls.dataDate, SWING.horizonSessions).at(-1) });

/** The sealed-calls panel as display strings and chart geometry, one group per side in rank order, or null without calls. */
function callsViewOf(calls, asOfMs) {
  if (calls === null) return null;
  const C = LIVE_COPY.calls;
  const { entry, exit: exitDate } = planOf(calls);
  const plan = (side) => {
    if (entry === null) return C.notEntered(shortDate(istDate(calls.sealedAtMs)));
    return C.plan[side](`${shortDate(entry.date)} ${entry.auction}`, shortDate(exitDate), SWING.horizonSessions, shortDate(calls.dataDate));
  };
  return {
    title: C.title,
    meta: C.meta(formatDate(calls.dataDate), formatTimeRelative(calls.sealedAtMs, asOfMs), calls.ruleSetId),
    note: C.note,
    // A seal with no calls: the watchlist says so in one line.
    empty: calls.rows.length === 0 ? LIVE_COPY.watchlist.none(formatDate(calls.dataDate)) : null,
    groups: CALL_SIDES.map((side) => {
      const rows = calls.rows.filter((r) => r.side === side).sort((a, b) => a.rank - b.rank);
      return {
        title: C.side[side](rows.length),
        rows: rows.map((r) => ({
          rank: String(r.rank), symbol: r.symbol,
          now: r.now === null ? `${LABELS.now}${SEP}${C.noPrice}` : `${LABELS.now} ${rupees(r.now.price)}${SEP}${asOfText(formatTimeRelative(r.now.atMs, asOfMs))}`,
          plan: plan(side),
          why: C.why(shortDate(calls.dataDate), rupees(r.close), ratioText(r.volumeRatioHundredths), shortDate(r.baseDate)),
          chart: chartOf(r, calls.dataDate, entry, exitDate, asOfMs),
          spark: sparkOf(r, calls.dataDate),
        })),
      };
    }),
  };
}

export function readLivePayload(json) {
  const where = 'readLivePayload';
  let data = json;
  if (typeof json === 'string') {
    try { data = JSON.parse(json); } catch {
      throw fail(where, 'input', 'bad_type', 'the payload is not valid JSON', json, 'JSON text of one payload');
    }
  }
  objectAt(where, 'input', data);
  for (const key of Object.keys(data)) {
    if (!PAYLOAD_KEYS.includes(key)) throw fail(where, key, 'unknown_ctx_key', 'unknown payload key', key, PAYLOAD_KEYS.join(' | '));
  }
  for (const key of REQUIRED_KEYS) {
    if (data[key] === undefined) throw fail(where, key, 'ctx_required', 'a required payload key is missing', undefined, key);
  }
  if (data.v !== LIVE_PAYLOAD_VERSION) {
    throw fail(where, 'v', 'bad_enum', 'unknown payload version', data.v, String(LIVE_PAYLOAD_VERSION), 'Reload the page after restarting npm run live.');
  }
  if (typeof data.asOf !== 'string') throw fail(where, 'asOf', 'bad_type', 'asOf is not text', data.asOf, 'an ISO 8601 instant with offset');
  const asOfMs = parseInstant(data.asOf, { kind: where, field: 'asOf' });
  const registry = readRegistry(where, data.registry);
  const policy = Object.freeze({ ...objectAt(where, 'policy', data.policy) });
  const payload = Object.freeze({
    asOf: data.asOf, asOfMs, registry, policy,
    feed: readFeed(where, data.feed),
    universe: readUniverse(where, data.universe),
    stock: readStock(where, data.stock),
    calls: readCalls(where, data.calls),
  });
  readPayloads.add(payload);
  return payload;
}

// ---------------------------------------------------------------- view

/**
 * Search text as typed: upper-cased, without control, bidi or invisible format
 * characters, trimmed, and at most MAX_SYMBOL_LENGTH characters.
 */
export function normalizeSymbol(text) {
  if (typeof text !== 'string') return '';
  const safe = Array.from(text.toUpperCase()).filter((ch) => !isUnsafeChar(ch.codePointAt(0))).join('').trim();
  return Array.from(safe).slice(0, MAX_SYMBOL_LENGTH).join('');
}

const timeText = (ms, asOfMs) => formatTimeRelative(ms, asOfMs);

function feedLine(feed, asOfMs) {
  const F = LIVE_COPY.feed;
  if (feed.state === 'session_expired' || feed.sessionExpired) return F.sessionExpired;
  if (feed.restOnly) return F.restOnly;
  switch (feed.state) {
    case 'idle': return F.idle;
    // Connected, but nothing has arrived yet: still connecting as far as the page can tell.
    case 'open': return feed.lastMessageMs === null ? F.connecting : F.open(timeText(feed.lastMessageMs, asOfMs));
    case 'waiting': return feed.nextRetryMs === null || feed.attempt === null ? F.connecting : F.waiting(formatCount(feed.attempt), timeText(feed.nextRetryMs, asOfMs));
    case 'stopped': return F.stopped;
    case 'failed': return F.failed;
    default: return F.connecting;
  }
}

function headerOf(feed, universeDate, asOfMs) {
  const skew = feed.clockSkewMs;
  return {
    when: `${formatDate(istDate(asOfMs))}${SEP}${formatTimeRelative(asOfMs, asOfMs)} ${COPY.timeZone}`,
    feed: feedLine(feed, asOfMs),
    day: LIVE_COPY.day[feed.dayStatus],
    clock: skew !== null && Math.abs(skew) > CLOCK_SKEW_LIMIT_MS ? LIVE_COPY.clockSkew(formatCount(Math.round(Math.abs(skew) / 1000))) : null,
    outdated: universeDate === istDate(asOfMs) ? null : LIVE_COPY.feed.universeOutdated,
  };
}

const checkLine = (check, what) => LIVE_COPY.checkLine(what, check.code, check.field);

function coverageOf(universe) {
  const shown = universe.excluded.slice(0, COVERAGE_LINE_CAP).map((e) => checkLine(e, `${e.symbol}${SEP}${MISSING_LABELS[e.kind]}`));
  // Every excluded record the server counted, including those it did not list.
  const hidden = universe.excludedTotal - shown.length;
  return {
    summary: LIVE_COPY.coverageSummary(formatCount(universe.stocks), formatCount(universe.withQuote), formatCount(universe.excludedTotal)),
    lines: hidden > 0 ? [...shown, LIVE_COPY.moreExcluded(formatCount(hidden))] : shown,
    storage: LIVE_COPY.storageNote,
    units: LIVE_COPY.futuresUnitsNote,
  };
}

/** The Past comparisons section: a comparison view, its unavailable reason, or the missing line. */
function historySection(history, ctx, env) {
  if (history === null) return missingSection('history', ctx, env, []);
  if (history.kind === 'Unavailable') return missingSection('history', ctx, env, [history]);
  // A comparison reads current or stale only against the latest final daily bar. The server
  // leaves that date out when it cannot read it from the store; then only this section fails
  // its check, and the stock's prices and books still show.
  if (history.status === 'ok' && env.policy.latestFinalBarDate === undefined) {
    const refused = missingSection('history', ctx, env, [unavailable(HISTORY_KIND, 'failed_validation', { provenance: 'observed' })]);
    return { ...refused, checks: [LIVE_COPY.checkLine(titleFor('history'), 'ctx_required', 'policy.latestFinalBarDate')] };
  }
  const view = comparisonView(history, { asOf: env.asOf, policy: env.policy });
  if (!view.available) return { key: 'history', title: titleFor('history'), missing: view.missing, status: view.status };
  return { key: 'history', title: titleFor('history'), status: view.status, history: view };
}

/**
 * A book not yet available at asOf shows no content, only its status (SPEC.md DISP). A
 * setup never holds one, so the shared builder lists its levels; the lookup does not.
 */
function withoutUnknownBook(section, ctx, env) {
  if (section.sides === undefined) return section;
  const book = pick(ctx, 'LiquiditySnapshot');
  if (isKnownAsOf(book, env.asOf)) return section;
  return { key: section.key, title: section.title, missing: section.status, status: null };
}

/** The stock's own result in the latest seal, a line per side, or null without a seal or a result for it. */
function sealLines(calls, symbol) {
  const own = calls === null ? undefined : calls.reasons.get(symbol);
  if (own === undefined) return null;
  const words = (r) => (typeof LIVE_COPY.reasons[r.reason] === 'function' ? LIVE_COPY.reasons[r.reason](r.rank === null ? '' : formatCount(r.rank)) : LIVE_COPY.reasons[r.reason]);
  return CALL_SIDES.map((side) => LIVE_COPY.qualification.side[side](words(own[side])));
}

/** Qualification: the stock's own gate result on each side in the latest seal, in plain words. */
function qualificationOf(calls, symbol) {
  const Q = LIVE_COPY.qualification;
  const lines = sealLines(calls, symbol);
  const section = { key: 'qualification', title: titleFor('qualification') };
  if (calls === null) return { ...section, lines: [Q.noSeal] };
  if (lines === null) return { ...section, lines: [Q.notInSeal(formatDate(calls.dataDate))] };
  return { ...section, lines: [Q.from(formatDate(calls.dataDate), calls.ruleSetId), ...lines] };
}

/** Chart zone from the latest seal: a called stock's zone, else its own reasons; the evidence section when the seal has nothing for it. */
function sealZoneOf(section, calls, call, symbol) {
  if (calls === null) return section;
  const Z = LIVE_COPY.zone;
  if (call !== null) {
    return { key: section.key, title: section.title, lines: [Z.call(COPY.sides[call.side], rupees(call.zoneLow), rupees(call.zoneHigh), shortDate(call.baseDate), formatCount(call.zoneDay), shortDate(calls.dataDate))] };
  }
  const lines = sealLines(calls, symbol);
  return lines === null ? section : { key: section.key, title: section.title, lines: [Z.none(shortDate(calls.dataDate)), ...lines] };
}

/**
 * Price chart: a caption, and for ./live-chart.js the daily bars as exact prices, plus a called stock's zone
 * from its base session to the paper exit and its paper entry and exit marks; missing without bars.
 */
function chartOfStock(stock, calls, call) {
  const section = { key: 'chart', title: titleFor('chart') };
  if (stock.bars.length === 0) return { ...section, missing: `${TEXT.unavailable}${SEP}${COPY.chartReason}`, candles: null };
  const K = LIVE_COPY.chart;
  const C = LIVE_COPY.calls;
  const span = [formatCount(stock.bars.length), formatDate(stock.bars[0].date), formatDate(stock.bars.at(-1).date)];
  const plan = call === null ? null : planOf(calls);
  const buying = call !== null && call.side === 'buying';
  const entryText = (e) => (buying ? C.mark.buy : C.mark.short)(shortDate(e.date), e.auction);
  return {
    ...section,
    lines: [K.caption(...span)],
    candles: {
      symbol: stock.symbol, label: K.label(stock.symbol, ...span), bars: stock.bars,
      zone: call === null ? null : { side: call.side, low: call.zoneLow, high: call.zoneHigh, from: call.baseDate, to: plan.exit },
      marks: call === null ? [] : [
        ...(plan.entry === null ? [] : [{ kind: 'entry', date: plan.entry.date, text: entryText(plan.entry) }]),
        { kind: 'exit', date: plan.exit, text: (buying ? C.mark.sell : C.mark.cover)(shortDate(plan.exit)) },
      ],
    },
  };
}

/**
 * Key info: the session's open, high and low, the previous close and the day's volume as the quote carries them,
 * under the quote's own status; the quote's reason when it has none, and no content before it is available.
 */
function keyInfoOf(ctx, env, now) {
  const K = LIVE_COPY.keyInfo;
  const section = { key: 'keyinfo', title: K.title };
  const quote = pick(ctx, 'Quote');
  if (quote === undefined || quote.kind !== 'Quote') return { ...section, missing: now.state, status: null };
  const status = statusFor(env, ctx, quote);
  if (!isKnownAsOf(quote, env.asOf)) return { ...section, missing: status, status: null };
  const prices = [['dayOpen', K.open], ['dayHigh', K.high], ['dayLow', K.low], ['previousClose', K.previousClose]]
    .filter(([field]) => quote[field] !== undefined).map(([field, words]) => words(rupees(quote[field])));
  const volume = quote.dayVolume === undefined ? null : K.volume(formatCount(quote.dayVolume.value));
  if (prices.length === 0 && volume === null) return { ...section, missing: `${TEXT.unavailable}${SEP}${K.none}`, status: null };
  return { ...section, items: [{ label: K.session(formatDate(istDate(parseInstant(quote.exchangeTime)))), price: prices.length === 0 ? null : prices.join(SEP), line: volume, status }] };
}

function stockView(stock, env, calls) {
  const ctx = { evidence: stock.records, related: [], provenance: 'observed', primary: null };
  const checks = stock.checks.map((c) => ({ kind: c.kind, line: checkLine(c, MISSING_LABELS[c.kind]) }));
  const linesFor = (kind) => checks.filter((c) => c.kind === kind).map((c) => c.line);
  const withChecks = (block, kind) => (linesFor(kind).length > 0 ? { ...block, checks: linesFor(kind) } : block);
  const quote = pick(ctx, 'Quote');
  const now = nowBlock(ctx, env);
  const history = historySection(stock.history, ctx, env);
  const call = calls === null ? null : calls.rows.find((r) => r.symbol === stock.symbol) ?? null;
  return {
    symbol: stock.symbol,
    now: withChecks({ ...now, status: quote !== undefined && quote.kind === 'Quote' ? statusFor(env, ctx, quote) : now.state }, 'Quote'),
    keyInfo: keyInfoOf(ctx, env, now),
    // A failed record's check line sits under its section's "failed the record check".
    sections: buildEvidenceSections(ctx, env).map((section) => {
      const shown = withChecks(withoutUnknownBook(section, ctx, env), kindForSection[section.key]);
      return section.key === 'zones' ? sealZoneOf(shown, calls, call, stock.symbol) : shown;
    }),
    history,
    chart: chartOfStock(stock, calls, call),
    qualification: qualificationOf(calls, stock.symbol),
    checks: [...checks.map((c) => c.line), ...(history.checks ?? [])],
  };
}

const isLiveStatus = (status) => status === STATUS.live || status.startsWith(`${STATUS.live}${SEP}`);

/**
 * Pair every Live status with the stale hint, so a feed that stops never keeps reading
 * Live: the page reveals the hint 3 s after it renders, unless a newer payload replaces it.
 */
function pairStaleHints(value, hint) {
  if (Array.isArray(value)) {
    for (const item of value) pairStaleHints(item, hint);
    return;
  }
  // Frozen parts (a comparison view) were built elsewhere and never read Live.
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
  if (typeof value.status === 'string' && isLiveStatus(value.status)) value.staleHint = hint;
  for (const key of Object.keys(value)) pairStaleHints(value[key], hint);
}

/**
 * The lookup view of one payload: header lines, the notice, coverage and the stock
 * (Now, the six evidence sections, Past comparisons, the chart and qualification lines,
 * and the record-check lines). Deep-frozen plain strings; reads no clock.
 * @param {object} payload the value readLivePayload() returned
 */
export function buildLiveView(payload) {
  if (!readPayloads.has(payload)) {
    throw fail('buildLiveView', 'payload', 'unvalidated_record', 'the payload was not read by readLivePayload()', payload, 'readLivePayload(json)',
      'Pass the server JSON through readLivePayload() first.');
  }
  const env = { asOf: payload.asOf, asOfMs: payload.asOfMs, policy: payload.policy, registry: payload.registry };
  const view = {
    header: headerOf(payload.feed, payload.universe.date, payload.asOfMs),
    notice: LIVE_COPY.notice,
    coverage: coverageOf(payload.universe),
    message: payload.stock === null ? LIVE_COPY.pick : null,
    stock: payload.stock === null ? null : stockView(payload.stock, env, payload.calls),
    calls: callsViewOf(payload.calls, payload.asOfMs),
  };
  pairStaleHints(view, LIVE_COPY.staleHint(formatTimeRelative(payload.asOfMs, payload.asOfMs)));
  return deepFreeze(view);
}

/**
 * The Strategies section: the frozen rule set's id, freeze time and constants, a group per rule, each
 * constant as [name, value]. Read-only and from src/rule-sets.js, never from the server.
 */
export function buildStrategiesView() {
  const S = LIVE_COPY.strategies;
  const frozenMs = parseInstant(RULE_SET.frozenAt);
  return deepFreeze({
    title: S.title,
    meta: S.meta(`rs-${RULE_SET.constantsHash.slice(0, 12)}`, `${formatDate(istDate(frozenMs))} ${formatTimeRelative(frozenMs, frozenMs)} ${COPY.timeZone}`),
    groups: Object.entries(RULE_SET.constants).map(([rule, constants]) => ({
      title: `${rule}${SEP}${S.groups[rule]}`,
      rows: Object.entries(constants).map(([name, value]) => [name, Number.isSafeInteger(value) ? formatCount(value) : String(value)]),
    })),
  });
}

/**
 * The watched list from /api/universe ({ v: 1, asOf, date, symbols, feed }): sorted
 * unique symbols for the search list, plus the header and notice to show before a
 * stock is picked.
 * @param {object | string} json
 */
export function buildUniverseView(json) {
  const where = 'buildUniverseView';
  let data = json;
  if (typeof json === 'string') {
    try { data = JSON.parse(json); } catch {
      throw fail(where, 'input', 'bad_type', 'the watched list is not valid JSON', json, 'JSON text of /api/universe');
    }
  }
  objectAt(where, 'input', data);
  if (data.v !== LIVE_PAYLOAD_VERSION) throw fail(where, 'v', 'bad_enum', 'unknown payload version', data.v, String(LIVE_PAYLOAD_VERSION), 'Reload the page after restarting npm run live.');
  if (typeof data.asOf !== 'string') throw fail(where, 'asOf', 'bad_type', 'asOf is not text', data.asOf, 'an ISO 8601 instant with offset');
  const asOfMs = parseInstant(data.asOf, { kind: where, field: 'asOf' });
  const date = parseDate(data.date, { kind: where, field: 'date' });
  const symbols = listAt(where, 'symbols', data.symbols).map((symbol, i) => {
    const text = textAt(where, `symbols[${i}]`, symbol);
    if (normalizeSymbol(text) !== text) throw fail(where, `symbols[${i}]`, 'bad_enum', 'a symbol is not an upper-case ticker', text, normalizeSymbol(text));
    return text;
  });
  return deepFreeze({
    symbols: [...new Set(symbols)].sort(),
    header: headerOf(readFeed(where, data.feed), date, asOfMs),
    notice: LIVE_COPY.notice,
    calls: callsViewOf(readCalls(where, data.calls), asOfMs),
  });
}
