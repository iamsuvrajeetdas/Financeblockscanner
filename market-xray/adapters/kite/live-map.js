// Map parsed Kite WebSocket packets and REST /quote entries to record inputs, and build
// records from them. Pure: no clock, no I/O, nothing stored. Times are taken as sent and
// never adjusted: a book needs its exchange time and a quote its last-trade time, and
// either one after the receive time is refused. WebSocket prices are exact integer paise;
// REST prices are floats accepted only within min(1% of a tick, 0.5 paise) of a whole
// paisa (grid alignment is the constructor's job). Futures volume and open interest are
// declared in underlying shares and must be whole lots. Every refusal is a value
// { ok: false, kind, code, field, message }, never a throw; a throw means a caller bug.
import {
  ContractError, PriceFormatError, ERROR_CODES, isRegistered, toPrice, isMultipleOf, parseInstant, istDate, tickSizeOn,
  makeQuote, makeLiquiditySnapshot, makeInstrumentContext, unavailable,
} from '../../src/index.js';
import { sessionPhaseAt, DAY_STATUSES } from '../../src/session.js';
import { formatIstInstant } from '../../src/time.js';
import { LIVE_CODES } from './live-codes.js';
import { SEGMENT_CODES } from './ticker.js';

/** sourceId on records built from the WebSocket and from REST /quote. */
export const KITE_SOURCE_IDS = Object.freeze({ ws: 'kite:ws', rest: 'kite:rest-quote' });

/** Kite sends five depth levels per side; `expected` is always 5 and `truncated` false. */
export const BOOK_LEVELS = 5;

/** Units declared for Kite futures quantities (inferred from lot multiples; undocumented by Kite). */
export const DECLARED_FUTURES_UNITS = Object.freeze({ volume: 'shares', openInterest: 'shares' });

/**
 * @typedef {{ ok: true, input: object } | { ok: false, kind: string, code: string, field: string, message: string }} MapInput
 * @typedef {{ ok: true, record: object } | { ok: false, kind: string, code: string, field: string, message: string }} LiveRecord
 */

const BUILDERS = Object.freeze({ Quote: makeQuote, LiquiditySnapshot: makeLiquiditySnapshot, InstrumentContext: makeInstrumentContext });
const NO_DATA_CODES = Object.freeze(['no_trade_time', 'rest_key_missing']);
const IST_SUFFIX = '+05:30';

// ---------------------------------------------------------------- prices and times

function paiseAt(paise, where) {
  if (!Number.isSafeInteger(paise) || paise <= 0) {
    throw new PriceFormatError({ kind: where.kind ?? 'Price', field: where.field ?? 'paise', id: where.id, problem: 'paise are not a positive safe integer', got: paise,
      expected: 'a whole number of paise above 0', hint: 'Kite sends 0 when there is no price; treat that level or quote as empty, never as a price.' });
  }
  return Object.freeze({ minor: paise, scale: 2 });
}

/**
 * Integer paise as an exact Price.
 * @param {number} paise a safe integer above 0
 * @returns {{ minor: number, scale: 2 }}
 */
export function paiseToPrice(paise) {
  return paiseAt(paise, {});
}

/**
 * A float rupee price (Kite REST) as integer paise. raw = value * 100 must lie within
 * min(1% of a tick, 0.5 paise) of a whole paisa; grid alignment is left to the constructor.
 * @param {number} value
 * @param {{ minor: number, scale: number } | string} tick the tick in force on the price's date
 * @param {{ kind?: string, field?: string, id?: string }} [where]
 * @returns {number} paise
 */
export function floatToPaise(value, tick, where = {}) {
  const fail = (problem) => new PriceFormatError({ kind: where.kind ?? 'Price', field: where.field ?? 'value', id: where.id, problem, got: value,
    expected: 'a finite number above 0 within the smaller of 1% of a tick and 0.5 paise of a whole paisa',
    hint: 'Only float prices that are exact to the paisa within float error are accepted; anything else is refused, never rounded.' });
  const t = toPrice(tick, { kind: where.kind ?? 'Price', field: 'tick', id: where.id });
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw fail('price is not a finite number above 0');
  const tickPaise = t.minor * 10 ** (2 - t.scale);
  const raw = value * 100;
  const paise = Math.round(raw);
  const tolerance = Math.min(0.01 * tickPaise, 0.5);
  if (Math.abs(raw - paise) > tolerance) throw fail(`price is not within ${tolerance} paise of a whole paisa`);
  if (!Number.isSafeInteger(paise) || paise <= 0) throw fail('price is not a whole number of paise above 0');
  return paise;
}

/**
 * A Kite time as a strict instant: "YYYY-MM-DD HH:MM:SS" is IST and gains "+05:30";
 * a "+0530" suffix becomes "+05:30". Anything else throws bad_timestamp.
 * @param {string} text
 * @param {{ kind?: string, field?: string, id?: string }} [where]
 * @returns {string}
 */
export function kiteTimeToInstant(text, where = {}) {
  let iso = null;
  if (typeof text === 'string' && text.length === 19 && text[10] === ' ') iso = `${text.slice(0, 10)}T${text.slice(11)}${IST_SUFFIX}`;
  else if (typeof text === 'string' && text.length >= 24 && text[10] === 'T' && text.endsWith('+0530')) iso = `${text.slice(0, -5)}${IST_SUFFIX}`;
  if (iso === null) {
    throw new ContractError({ kind: where.kind ?? 'Time', field: where.field ?? 'value', code: 'bad_timestamp', id: where.id, got: text,
      problem: 'Kite time is neither "YYYY-MM-DD HH:MM:SS" (IST) nor ISO 8601 with a +0530 offset',
      expected: '"2026-10-13 10:44:58" or "2026-10-13T00:00:00+0530"', hint: 'Check the Kite field; a time is never guessed.' });
  }
  parseInstant(iso, where);
  return iso;
}

/** Epoch ms of a REST time field, or null when it is missing or zero. */
function restTimeMs(value, where) {
  if (value === undefined || value === null || value === '' || value === 0) return null;
  const ms = parseInstant(kiteTimeToInstant(value, where));
  return ms > 0 ? ms : null;
}

// ---------------------------------------------------------------- depth

/**
 * Read one side of Kite depth ([{ quantity, price, orders }], best first). A level with
 * quantity 0 is empty and dropped; an empty level before a filled one is depth_gap; a
 * quantity at price 0 is priceless_level; orderCount is kept only when orders >= 1.
 * Fields in a refusal are relative: `levels[<i>].<field>`.
 * @param {object[]} levels
 * @param {(level: object, index: number) => object} priceOf the level's Price; may throw ContractError
 * @returns {{ ok: true, levels: object[], observed: number } | { ok: false, code: string, field: string }}
 */
export function bookLevels(levels, priceOf) {
  if (!Array.isArray(levels)) return { ok: false, code: 'bad_rest_value', field: 'levels' };
  const out = [];
  let firstEmpty = -1;
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i];
    if (typeof level !== 'object' || level === null || Array.isArray(level)) return { ok: false, code: 'bad_rest_value', field: `levels[${i}]` };
    const { quantity, price, orders } = level;
    if (!Number.isSafeInteger(quantity) || quantity < 0) return { ok: false, code: 'bad_rest_value', field: `levels[${i}].quantity` };
    if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return { ok: false, code: 'bad_rest_value', field: `levels[${i}].price` };
    if (orders !== undefined && (!Number.isSafeInteger(orders) || orders < 0)) return { ok: false, code: 'bad_rest_value', field: `levels[${i}].orders` };
    if (quantity === 0) {
      if (firstEmpty === -1) firstEmpty = i;
      continue;
    }
    if (firstEmpty !== -1) return { ok: false, code: 'depth_gap', field: `levels[${firstEmpty}].quantity` };
    if (price === 0) return { ok: false, code: 'priceless_level', field: `levels[${i}].price` };
    const row = { price: priceOf(level, i), quantity };
    if (orders !== undefined && orders >= 1) row.orderCount = orders;
    out.push(row);
  }
  return { ok: true, levels: out, observed: out.length };
}

// ---------------------------------------------------------------- refusals and options

function refuse({ kind, code, field, problem }) {
  return { ok: false, kind, code, field, message: `${kind}.${field}: ${problem}. ${LIVE_CODES[code] ?? ERROR_CODES[code]}` };
}

function fromError(kind, error) {
  return { ok: false, kind, code: error.code, field: error.field, message: error.message };
}

/** Run a mapping step; a ContractError from the data becomes a refusal. */
function guarded(kind, build) {
  try {
    return build();
  } catch (error) {
    if (error instanceof ContractError) return fromError(kind, error);
    throw error;
  }
}

function callerError(where, field, code, problem, got, expected) {
  return new ContractError({ kind: where, field, code, problem, got, expected, hint: 'This is a caller error, not a data problem; fix the call.' });
}

function readOptions(where, options, keys) {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw callerError(where, 'options', 'bad_type', 'options are not an object', options, `{ ${keys.join(', ')} }`);
  }
  for (const key of Object.keys(options)) {
    if (!keys.includes(key)) throw callerError(where, `options.${key}`, 'unknown_field', 'option is not accepted', key, keys.join(', '));
  }
  const out = {};
  for (const key of keys) {
    const value = options[key];
    if (key === 'stock' || key === 'futures') {
      const segment = key === 'stock' ? 'EQ' : 'FUT';
      if (!isRegistered(value) || value.kind !== 'Instrument' || value.segment !== segment) {
        throw callerError(where, `options.${key}`, 'bad_type', `${key} is not a registered ${segment} Instrument`, value?.symbol ?? value, `an Instrument with segment ${segment}`);
      }
    } else if (key === 'receiveMs') {
      if (!Number.isSafeInteger(value) || value < 0) throw callerError(where, 'options.receiveMs', 'bad_timestamp', 'receiveMs is not epoch milliseconds', value, 'a non-negative safe integer');
      formatIstInstant(value);
    } else if (key === 'dayStatus') {
      if (!DAY_STATUSES.includes(value)) throw callerError(where, 'options.dayStatus', 'bad_enum', 'dayStatus is not a day status', value, DAY_STATUSES.join(' | '));
    }
    out[key] = value;
  }
  return out;
}

function requirePacket(where, packet) {
  if (typeof packet !== 'object' || packet === null || !Number.isSafeInteger(packet.token)) {
    throw callerError(where, 'packet', 'bad_type', 'packet is not a parsed Kite packet', packet, 'the object parsePacket() returned');
  }
}

const isEntry = (entry) => typeof entry === 'object' && entry !== null && !Array.isArray(entry);
const isFullNsePacket = (packet) => packet.segment === SEGMENT_CODES.nse && packet.mode === 'full';

// ---------------------------------------------------------------- order books

function snapshotInput({ kind, stock, dayStatus, receiveMs, exchangeMs, sourceId, buy, sell, priceFor }) {
  if (exchangeMs > receiveMs) {
    return refuse({ kind, code: 'exchange_after_receive', field: 'exchangeTime',
      problem: `exchange time ${formatIstInstant(exchangeMs)} is after receive time ${formatIstInstant(receiveMs)}` });
  }
  const tick = tickSizeOn(stock, istDate(exchangeMs));
  const phase = sessionPhaseAt({ segment: 'EQ', casEligible: true }, exchangeMs, dayStatus).phase;
  const sides = {};
  for (const [side, levels] of [['bids', buy], ['asks', sell]]) {
    if (!Array.isArray(levels) || levels.length > BOOK_LEVELS) {
      return refuse({ kind, code: 'bad_rest_value', field: side, problem: `depth is not a list of at most ${BOOK_LEVELS} levels` });
    }
    const read = bookLevels(levels, priceFor(side, tick));
    if (!read.ok) {
      const problems = { depth_gap: 'an empty level comes before a filled one', priceless_level: 'a level has a quantity at price 0', bad_rest_value: 'a depth value is not a non-negative number' };
      return refuse({ kind, code: read.code, field: `${side}${read.field.slice('levels'.length)}`, problem: problems[read.code] });
    }
    sides[side] = read;
  }
  const coverage = (observed) => ({ observed, expected: BOOK_LEVELS, unit: 'levels', truncated: false });
  return {
    ok: true,
    input: {
      id: `kite:depth:${stock.symbol}:${receiveMs}`, instrument: stock, venue: 'NSE', unit: 'shares',
      bids: sides.bids.levels, asks: sides.asks.levels,
      exchangeTime: formatIstInstant(exchangeMs), receiveTime: formatIstInstant(receiveMs), snapshotSemantics: 'snapshot',
      coverage: { bid: coverage(sides.bids.observed), ask: coverage(sides.asks.observed) },
      sessionPhase: phase, sourceId, provenance: 'observed',
    },
  };
}

/**
 * LiquiditySnapshot input from a full-mode NSE cash packet. Exchange time is bytes 60-64.
 * @param {object} packet from parsePacket()
 * @param {{ stock: object, dayStatus: 'session' | 'closed' | 'unknown', receiveMs: number }} options
 * @returns {MapInput}
 */
export function snapshotInputFromPacket(packet, options) {
  const kind = 'LiquiditySnapshot';
  const { stock, dayStatus, receiveMs } = readOptions('snapshotInputFromPacket', options, ['stock', 'dayStatus', 'receiveMs']);
  requirePacket('snapshotInputFromPacket', packet);
  if (!isFullNsePacket(packet)) {
    return refuse({ kind, code: 'not_full_mode', field: 'packet', problem: `a ${packet.mode} packet on segment ${packet.segment} carries no NSE depth` });
  }
  if (!packet.exchangeTime) return refuse({ kind, code: 'no_exchange_time', field: 'exchangeTime', problem: 'the packet exchange time is 0' });
  const priceFor = (side) => (level, i) => paiseAt(level.price, { kind, field: `${side}[${i}].price` });
  return guarded(kind, () => snapshotInput({
    kind, stock, dayStatus, receiveMs, exchangeMs: packet.exchangeTime * 1000, sourceId: KITE_SOURCE_IDS.ws, buy: packet.buy, sell: packet.sell, priceFor,
  }));
}

/**
 * LiquiditySnapshot input from a REST /quote entry. `timestamp` is the book time.
 * @param {object} entry one value of the /quote response's data object
 * @param {{ stock: object, dayStatus: 'session' | 'closed' | 'unknown', receiveMs: number }} options
 * @returns {MapInput}
 */
export function snapshotInputFromRest(entry, options) {
  const kind = 'LiquiditySnapshot';
  const { stock, dayStatus, receiveMs } = readOptions('snapshotInputFromRest', options, ['stock', 'dayStatus', 'receiveMs']);
  if (!isEntry(entry)) return refuse({ kind, code: 'bad_rest_value', field: 'entry', problem: 'the quote entry is not an object' });
  return guarded(kind, () => {
    const exchangeMs = restTimeMs(entry.timestamp, { kind, field: 'exchangeTime' });
    if (exchangeMs === null) return refuse({ kind, code: 'no_exchange_time', field: 'exchangeTime', problem: 'the quote has no timestamp' });
    if (!isEntry(entry.depth)) return refuse({ kind, code: 'bad_rest_value', field: 'depth', problem: 'the quote has no depth object' });
    const priceFor = (side, tick) => (level, i) => {
      const where = { kind, field: `${side}[${i}].price` };
      return paiseAt(floatToPaise(level.price, tick, where), where);
    };
    return snapshotInput({
      kind, stock, dayStatus, receiveMs, exchangeMs, sourceId: KITE_SOURCE_IDS.rest, buy: entry.depth.buy, sell: entry.depth.sell, priceFor,
    });
  });
}

// ---------------------------------------------------------------- quotes

/** Kite's names for the quote's day fields: the session's open, high and low, and the previous session's close. */
const DAY_PRICES = Object.freeze({ dayOpen: 'open', dayHigh: 'high', dayLow: 'low', previousClose: 'close' });

/**
 * The quote's day fields, each kept only when valid: a price that is 0 (Kite's value before the first trade),
 * inexact or off the tick, or a volume that is not a count, is left out, so a bad value drops only its own
 * field and never the quote and its last price.
 */
function dayFields(tick, dayPriceAt, volume) {
  const out = {};
  for (const [field, name] of Object.entries(DAY_PRICES)) {
    try {
      const price = dayPriceAt(name, tick, { kind: 'Quote', field });
      if (isMultipleOf(price, toPrice(tick))) out[field] = price;
    } catch (error) {
      if (!(error instanceof ContractError)) throw error;
    }
  }
  if (Number.isSafeInteger(volume) && volume >= 0) out.dayVolume = { value: volume, unit: 'shares', segment: 'EQ' };
  return out;
}

function quoteInput({ kind, stock, receiveMs, tradeMs, sourceId, priceAt, dayPriceAt, volume }) {
  const tick = tickSizeOn(stock, istDate(tradeMs));
  const lastPrice = priceAt(tick);
  if (tradeMs > receiveMs) {
    return refuse({ kind, code: 'exchange_after_receive', field: 'exchangeTime',
      problem: `last-trade time ${formatIstInstant(tradeMs)} is after receive time ${formatIstInstant(receiveMs)}` });
  }
  return {
    ok: true,
    input: {
      id: `kite:quote:${stock.symbol}:${receiveMs}`, instrument: stock, lastPrice, ...dayFields(tick, dayPriceAt, volume),
      exchangeTime: formatIstInstant(tradeMs), availableAt: formatIstInstant(receiveMs), sourceId, provenance: 'observed',
    },
  };
}

/**
 * Quote input from a full-mode NSE cash packet: last price at its last-trade time, with the
 * session's open, high and low, the previous close and the day's volume where valid.
 * averagePrice is never mapped.
 * @param {object} packet from parsePacket()
 * @param {{ stock: object, receiveMs: number }} options
 * @returns {MapInput}
 */
export function quoteInputFromPacket(packet, options) {
  const kind = 'Quote';
  const { stock, receiveMs } = readOptions('quoteInputFromPacket', options, ['stock', 'receiveMs']);
  requirePacket('quoteInputFromPacket', packet);
  if (!isFullNsePacket(packet)) {
    return refuse({ kind, code: 'not_full_mode', field: 'packet', problem: `a ${packet.mode} packet on segment ${packet.segment} carries no last-trade time` });
  }
  if (!packet.lastTradeTime) return refuse({ kind, code: 'no_trade_time', field: 'exchangeTime', problem: 'the packet last-trade time is 0' });
  const priceAt = () => paiseAt(packet.lastPrice, { kind, field: 'lastPrice' });
  const dayPriceAt = (name, _tick, where) => paiseAt(packet[name], where);
  return guarded(kind, () => quoteInput({ kind, stock, receiveMs, tradeMs: packet.lastTradeTime * 1000, sourceId: KITE_SOURCE_IDS.ws, priceAt, dayPriceAt, volume: packet.volume }));
}

/**
 * Quote input from a REST /quote entry: last_price at last_trade_time, with ohlc (open, high
 * and low of the session, close of the previous one) and volume where valid. average_price,
 * indicative_close_price and total_imbalance_qty are never mapped.
 * @param {object} entry
 * @param {{ stock: object, receiveMs: number }} options
 * @returns {MapInput}
 */
export function quoteInputFromRest(entry, options) {
  const kind = 'Quote';
  const { stock, receiveMs } = readOptions('quoteInputFromRest', options, ['stock', 'receiveMs']);
  if (!isEntry(entry)) return refuse({ kind, code: 'bad_rest_value', field: 'entry', problem: 'the quote entry is not an object' });
  return guarded(kind, () => {
    const tradeMs = restTimeMs(entry.last_trade_time, { kind, field: 'exchangeTime' });
    if (tradeMs === null) return refuse({ kind, code: 'no_trade_time', field: 'exchangeTime', problem: 'the quote has no last_trade_time' });
    const priceAt = (tick) => {
      const where = { kind, field: 'lastPrice' };
      return paiseAt(floatToPaise(entry.last_price, tick, where), where);
    };
    const dayPriceAt = (name, tick, where) => paiseAt(floatToPaise(isEntry(entry.ohlc) ? entry.ohlc[name] : undefined, tick, where), where);
    return quoteInput({ kind, stock, receiveMs, tradeMs, sourceId: KITE_SOURCE_IDS.rest, priceAt, dayPriceAt, volume: entry.volume });
  });
}

// ---------------------------------------------------------------- futures

/**
 * InstrumentContext input from a REST /quote entry for a named NFO contract. Volume and
 * open interest are declared in underlying shares and must each be a whole number of lots.
 * @param {object} entry
 * @param {{ stock: object, futures: object, receiveMs: number }} options
 * @returns {MapInput}
 */
export function futuresInputFromRest(entry, options) {
  const kind = 'InstrumentContext';
  const { stock, futures, receiveMs } = readOptions('futuresInputFromRest', options, ['stock', 'futures', 'receiveMs']);
  if (!isEntry(entry)) return refuse({ kind, code: 'bad_rest_value', field: 'entry', problem: 'the quote entry is not an object' });
  const quantities = {};
  for (const [field, key] of [['volume', 'volume'], ['openInterest', 'oi']]) {
    const value = entry[key];
    if (!Number.isSafeInteger(value) || value < 0) {
      return refuse({ kind, code: 'bad_quantity', field: `${field}.value`, problem: `${key} is not a non-negative safe integer` });
    }
    if (value % futures.lotSize !== 0) {
      return refuse({ kind, code: 'unit_contradiction', field: `${field}.value`,
        problem: `${key} ${value} ${DECLARED_FUTURES_UNITS[field]} is not a whole number of ${futures.lotSize}-share lots` });
    }
    quantities[field] = { value, unit: DECLARED_FUTURES_UNITS[field], segment: 'FUT' };
  }
  return guarded(kind, () => {
    const observedMs = restTimeMs(entry.timestamp, { kind, field: 'observedAt' });
    if (observedMs === null) return refuse({ kind, code: 'no_exchange_time', field: 'observedAt', problem: 'the quote has no timestamp' });
    if (observedMs > receiveMs) {
      return refuse({ kind, code: 'exchange_after_receive', field: 'observedAt',
        problem: `quote time ${formatIstInstant(observedMs)} is after receive time ${formatIstInstant(receiveMs)}` });
    }
    return {
      ok: true,
      input: {
        id: `kite:futures:${futures.symbol}:${receiveMs}`, futures, stock, volume: quantities.volume, openInterest: quantities.openInterest,
        observedAt: kiteTimeToInstant(entry.timestamp, { kind, field: 'observedAt' }), coverage: { observed: 1, expected: 1, unit: 'quotes' },
        availableAt: formatIstInstant(receiveMs), sourceId: KITE_SOURCE_IDS.rest, provenance: 'observed',
      },
    };
  });
}

// ---------------------------------------------------------------- records

/**
 * Build a record with its constructor. A ContractError becomes a refusal carrying its code and field.
 * @param {'Quote' | 'LiquiditySnapshot' | 'InstrumentContext'} kind
 * @param {object} input
 * @returns {LiveRecord}
 */
export function buildLiveRecord(kind, input) {
  if (!Object.hasOwn(BUILDERS, kind)) {
    throw callerError('buildLiveRecord', 'kind', 'bad_enum', 'kind is not a live record kind', kind, Object.keys(BUILDERS).join(' | '));
  }
  return guarded(kind, () => ({ ok: true, record: BUILDERS[kind](input) }));
}

/**
 * The Unavailable value that replaces a refused or missing live record: `no_data_for_instrument`
 * (which needs the registry) for no_trade_time and rest_key_missing, else `failed_validation`.
 * @param {'Quote' | 'LiquiditySnapshot' | 'InstrumentContext'} kind
 * @param {string} code a LIVE_CODES or ERROR_CODES key
 * @param {object} registry the live source registry
 */
export function liveUnavailable(kind, code, registry) {
  if (!Object.hasOwn(BUILDERS, kind)) {
    throw callerError('liveUnavailable', 'kind', 'bad_enum', 'kind is not a live record kind', kind, Object.keys(BUILDERS).join(' | '));
  }
  if (typeof code !== 'string' || (!Object.hasOwn(LIVE_CODES, code) && !Object.hasOwn(ERROR_CODES, code))) {
    throw callerError('liveUnavailable', 'code', 'bad_enum', 'code is neither a live code nor an error code', code, 'a key of LIVE_CODES or ERROR_CODES');
  }
  if (NO_DATA_CODES.includes(code)) return unavailable(kind, 'no_data_for_instrument', { registry });
  return unavailable(kind, 'failed_validation');
}
