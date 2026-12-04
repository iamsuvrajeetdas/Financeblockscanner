// Final daily bars as exact decimals. A Kite day candle is final from 08:00 IST on
// the next calendar day; a bar from NSE's published end-of-day file is final from the
// 15:30 IST close of its own session (eng review D14), since the file exists only after
// the session. Earlier copies never enter a series. Source-adjusted prices
// are kept as the source sends them and never tick-checked; as-traded prices are
// checked against the tick in force on the bar's own date.
import { ContractError } from './errors.js';
import { register } from './registry.js';
import { toPrice, formatPrice, comparePrice } from './price.js';
import { parseInstant, parseDate, istInstant } from './time.js';
import { asInstrument, assertTickAligned } from './instrument.js';
import { checkShape, safeText, oneOf, instant, date, safeInt, sourceRef } from './validate.js';
import { HISTORY_RECORD_FIELDS } from './history-codes.js';
import { addDays, fnvHex, historyInput, assertKind } from './exact.js';

const KIND = 'DailyBarSeries';
const PROVENANCE = ['synthetic', 'observed'];

export const PRICE_BASES = Object.freeze(['source_adjusted', 'as_traded']);
export const MAX_BAR_SCALE = 8;
/** When a bar dated D is final, by source: D + days, at hour:minute IST. */
export const BAR_FINALITY = Object.freeze({
  next_day_0800: Object.freeze({ days: 1, hour: 8, minute: 0 }),
  close_1530: Object.freeze({ days: 0, hour: 15, minute: 30 }),
});
export const DEFAULT_FINALITY = 'next_day_0800';
/** A Kite bar dated D is final at D + 1 day, 08:00 IST. */
export const DAY_BAR_FINAL_AFTER = BAR_FINALITY[DEFAULT_FINALITY];
export const MAX_BARS = 2600;
/**
 * Largest full-session volume of one bar, in shares: ten trillion, about a thousand times
 * the largest NSE single-stock day. It keeps every volume ratio exact: the two baseline
 * middles sum to at most 2·10^13, and floor((400V + M2) / (2·M2)) is at most 2·10^15,
 * both safe integers even when the baseline is a single share.
 */
export const MAX_BAR_VOLUME = 10000000000000;
export const EXCLUSION_REASONS = Object.freeze(['close_differs', 'missing_in_source']);

/** Epoch milliseconds from which the daily bar dated `barDate` is final under a finality rule. */
export function barFinalAt(barDate, finality = DEFAULT_FINALITY) {
  parseDate(barDate, { kind: KIND, field: 'barFinalAt' });
  const rule = Object.hasOwn(BAR_FINALITY, finality) ? BAR_FINALITY[finality] : null;
  if (rule === null) {
    throw new ContractError({ kind: KIND, field: 'finality', code: 'bad_enum', problem: 'unknown finality rule', got: finality,
      expected: Object.keys(BAR_FINALITY).join(' or '), hint: 'Use next_day_0800 for Kite candles and close_1530 for NSE end-of-day files.' });
  }
  return istInstant(addDays(barDate, rule.days), rule.hour, rule.minute);
}

/**
 * Exact decimal text of a binary float: the shortest round-trip text, at most
 * `maxScale` decimals, never rounded. Exponent forms, non-positive and non-finite
 * values, and values with more digits than a price can hold are refused.
 * @param {number} value
 * @param {{ maxScale?: number }} [options]
 */
export function decimalFromFloat(value, options = {}) {
  const maxScale = options?.maxScale ?? 2;
  if (!Number.isInteger(maxScale) || maxScale < 0 || maxScale > MAX_BAR_SCALE) {
    throw new ContractError({ kind: 'Float', field: 'maxScale', code: 'bad_enum', problem: 'maxScale is outside 0-8', got: maxScale,
      expected: `an integer from 0 to ${MAX_BAR_SCALE}`, hint: 'Use 2 for quotes and MAX_BAR_SCALE for adjusted bars.' });
  }
  const fail = (problem) => new ContractError({ kind: 'Float', field: 'value', code: 'float_price', problem, got: value,
    expected: `a positive finite number with at most ${maxScale} decimals`, hint: 'Refuse the value at the adapter; never round a source price.' });
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw fail('value is not a positive finite number');
  const text = String(value);
  let digits = '';
  let decimals = 0;
  let seenDot = false;
  for (const ch of text) {
    if (ch === 'e' || ch === 'E') throw fail('value prints in exponent form');
    if (ch === '.') { seenDot = true; continue; }
    if (ch < '0' || ch > '9') throw fail('value has a character that is not a digit');
    digits += ch;
    if (seenDot) decimals += 1;
  }
  if (decimals > maxScale) throw fail(`value has ${decimals} decimals, more than ${maxScale}; it is never rounded`);
  if (!Number.isSafeInteger(Number(digits))) throw fail('value has more digits than an exact price can hold');
  return text;
}

function readBars(input, instrument, basis, id) {
  const bars = input.bars;
  if (!Array.isArray(bars) || bars.length === 0 || bars.length > MAX_BARS) {
    throw new ContractError({ kind: KIND, field: 'bars', code: 'bad_type', problem: `bars must be a list of 1 to ${MAX_BARS} daily bars`,
      got: Array.isArray(bars) ? `${bars.length} bars` : bars, id, expected: `1-${MAX_BARS} entries of { date, open, high, low, close, volume }`,
      hint: 'Split longer histories; a series never holds more than about ten years.' });
  }
  let previous = null;
  return bars.map((bar, i) => {
    const field = `bars[${i}]`;
    checkShape(`${KIND}.${field}`, bar, ['date', 'open', 'high', 'low', 'close', 'volume'], [], id);
    const day = date(KIND, `${field}.date`, bar.date, id);
    if (previous !== null && day <= previous) {
      throw new ContractError({ kind: KIND, field: `${field}.date`, code: 'time_order', problem: 'bar dates are not strictly increasing', got: day, id,
        expected: `a date after ${previous}`, hint: 'Sort bars by date with one bar per session.' });
    }
    previous = day;
    const out = { date: day };
    for (const key of ['open', 'high', 'low', 'close']) {
      out[key] = toPrice(bar[key], { kind: KIND, field: `${field}.${key}`, id });
      if (basis === 'as_traded') assertTickAligned(instrument, out[key], day, { kind: KIND, field: `${field}.${key}`, id });
    }
    const bodyLow = comparePrice(out.open, out.close) <= 0 ? out.open : out.close;
    const bodyHigh = bodyLow === out.open ? out.close : out.open;
    if (comparePrice(out.low, bodyLow) > 0 || comparePrice(out.high, bodyHigh) < 0) {
      throw new ContractError({ kind: KIND, field, code: 'bar_invalid', problem: 'low is above the open or close, or high is below them', id,
        got: `O ${formatPrice(out.open)} H ${formatPrice(out.high)} L ${formatPrice(out.low)} C ${formatPrice(out.close)}`,
        expected: 'low <= min(open, close) and high >= max(open, close)', hint: 'Refuse the bar at the adapter.' });
    }
    out.volume = safeInt(KIND, `${field}.volume`, bar.volume, id, { min: 0 });
    if (out.volume > MAX_BAR_VOLUME) {
      throw new ContractError({ kind: KIND, field: `${field}.volume`, code: 'bad_quantity', problem: 'volume is larger than any single-stock session', got: out.volume, id,
        expected: `at most ${MAX_BAR_VOLUME} shares`, hint: 'Refuse the bar at the adapter; the source value is corrupt.' });
    }
    return out;
  });
}

function readExcluded(value, bars, id) {
  if (!Array.isArray(value)) {
    throw new ContractError({ kind: KIND, field: 'excluded', code: 'bad_type', problem: 'excluded must be a list', got: value, id,
      expected: '[{ date, reason }]', hint: 'Pass an empty list or leave the field out.' });
  }
  const barDates = new Set(bars.map((b) => b.date));
  const seen = new Set();
  return value.map((entry, i) => {
    const field = `excluded[${i}]`;
    checkShape(`${KIND}.${field}`, entry, ['date', 'reason'], [], id);
    const day = date(KIND, `${field}.date`, entry.date, id);
    if (barDates.has(day) || seen.has(day)) {
      throw new ContractError({ kind: KIND, field: `${field}.date`, code: 'bad_enum', problem: 'an excluded date is also a bar, or is listed twice', got: day, id,
        expected: 'a date with no bar in this series', hint: 'An excluded session must be left out of bars.' });
    }
    seen.add(day);
    return { date: day, reason: oneOf(KIND, `${field}.reason`, entry.reason, EXCLUSION_REASONS, id) };
  });
}

/**
 * A series of final daily bars for one cash stock.
 * @param {object} rawInput { id, instrument, interval:'day', priceBasis, bars:[{date, open, high, low, close, volume}],
 *   availableAt, sourceId, provenance, adjustmentNote?, excluded?:[{date, reason}], sourceRef?, finality? }
 *   finality: a key of BAR_FINALITY; absent means next_day_0800 (Kite), and the record keeps no field.
 */
export function makeDailyBarSeries(rawInput) {
  const { record, input } = historyInput(rawInput, KIND);
  if (record) return record;
  const F = HISTORY_RECORD_FIELDS.DailyBarSeries;
  const id = checkShape(KIND, input, F.required, F.optional);
  const out = { kind: KIND, id: safeText(KIND, 'id', input.id, id) };
  out.instrument = asInstrument(input.instrument, { kind: KIND, field: 'instrument', id });
  if (out.instrument.segment !== 'EQ') {
    throw new ContractError({ kind: KIND, field: 'instrument.segment', code: 'bad_enum', problem: 'daily bar series are for cash stocks only', got: out.instrument.segment, id,
      expected: 'EQ', hint: 'Futures contracts have no continuous series in this contract.' });
  }
  out.interval = oneOf(KIND, 'interval', input.interval, ['day'], id);
  out.priceBasis = oneOf(KIND, 'priceBasis', input.priceBasis, PRICE_BASES, id);
  out.bars = readBars(input, out.instrument, out.priceBasis, id);
  if (input.excluded !== undefined) out.excluded = readExcluded(input.excluded, out.bars, id);
  if (input.finality !== undefined) out.finality = oneOf(KIND, 'finality', input.finality, Object.keys(BAR_FINALITY), id);
  out.availableAt = instant(KIND, 'availableAt', input.availableAt, id);
  const last = out.bars[out.bars.length - 1].date;
  const finalMs = barFinalAt(last, out.finality);
  if (parseInstant(out.availableAt) < finalMs) {
    throw new ContractError({ kind: KIND, field: 'availableAt', code: 'availability_before_event', problem: `available before the ${last} bar was final`, id,
      got: out.availableAt, expected: `at or after ${new Date(finalMs).toISOString()}`,
      hint: out.finality === undefined ? 'A daily bar is final from 08:00 IST the next day; drop bars that are not final.' : `Under ${out.finality} the bar is not final yet; drop it.` });
  }
  if (input.adjustmentNote !== undefined) out.adjustmentNote = safeText(KIND, 'adjustmentNote', input.adjustmentNote, id);
  out.sourceId = safeText(KIND, 'sourceId', input.sourceId, id);
  out.provenance = oneOf(KIND, 'provenance', input.provenance, PROVENANCE, id);
  const ref = sourceRef(KIND, input.sourceRef, id);
  if (ref) out.sourceRef = ref;
  return register(out);
}

const canon = (value, field) => formatPrice(toPrice(value, { kind: 'barRowsFingerprint', field }));

/**
 * Fingerprint of bar rows: one line 'date,open,high,low,close,volume\n' per row,
 * prices in canonical text, hashed with two FNV-1a lanes (16 hex characters).
 * @param {{ date: string, open: string, high: string, low: string, close: string, volume: number }[]} rows
 */
export function barRowsFingerprint(rows) {
  if (!Array.isArray(rows)) {
    throw new ContractError({ kind: 'barRowsFingerprint', field: 'rows', code: 'bad_type', problem: 'rows are not a list', got: rows,
      expected: '[{ date, open, high, low, close, volume }]', hint: 'Pass the stored rows as an array.' });
  }
  let text = '';
  rows.forEach((row, i) => {
    if (typeof row !== 'object' || row === null) {
      throw new ContractError({ kind: 'barRowsFingerprint', field: `rows[${i}]`, code: 'bad_type', problem: 'row is not an object', got: row,
        expected: '{ date, open, high, low, close, volume }', hint: 'Pass rows as objects.' });
    }
    parseDate(row.date, { kind: 'barRowsFingerprint', field: `rows[${i}].date` });
    safeInt('barRowsFingerprint', `rows[${i}].volume`, row.volume, undefined, { min: 0 });
    text += `${row.date},${canon(row.open, `rows[${i}].open`)},${canon(row.high, `rows[${i}].high`)},${canon(row.low, `rows[${i}].low`)},` +
      `${canon(row.close, `rows[${i}].close`)},${row.volume}\n`;
  });
  return fnvHex(text);
}

const FINGERPRINTS = new WeakMap();

/** The fingerprint of a series' bars; equal to barRowsFingerprint of the same rows. */
export function barSeriesFingerprint(series) {
  assertKind(series, KIND, 'barSeriesFingerprint', 'series');
  let fp = FINGERPRINTS.get(series);
  if (fp === undefined) {
    fp = barRowsFingerprint(series.bars);
    FINGERPRINTS.set(series, fp);
  }
  return fp;
}

/** The bars of a series that are final at `asOfMs`. */
export function usableBars(series, asOfMs) {
  assertKind(series, KIND, 'usableBars', 'series');
  return series.bars.filter((bar) => barFinalAt(bar.date, series.finality) <= asOfMs);
}
