// Instrument identity and contract terms. Records hold the Instrument object, but
// identity is compared by instrumentKey so revived copies still match.
import { ContractError, TickMisaligned } from './errors.js';
import { register, isRegistered } from './registry.js';
import { toPrice, isMultipleOf, nearestMultiples, formatPrice } from './price.js';
import { checkShape, safeText, oneOf, date, safeInt, instant, sourceRef, plainInput, keyPart } from './validate.js';
import { RECORD_FIELDS } from './codes.js';

const KIND = 'Instrument';
const PROVENANCE = ['synthetic', 'observed'];

/**
 * @param {object} input
 *   { id, exchange:'NSE', segment:'EQ'|'FUT', symbol, series, isin?, currency:'INR',
 *     tickSchedule:[{from:'YYYY-MM-DD', tick}], lotSize?, underlying?, expiry?, rollConvention?,
 *     sourceId, provenance, availableAt, sourceRef? }
 */
export function makeInstrument(rawInput) {
  if (isRegistered(rawInput) && rawInput.kind === KIND) return rawInput;
  const input = plainInput(rawInput, { kind: KIND });
  const id = checkShape(KIND, input, RECORD_FIELDS.Instrument.required, RECORD_FIELDS.Instrument.optional);
  const out = { kind: KIND };
  out.id = safeText(KIND, 'id', input.id, id);
  out.exchange = oneOf(KIND, 'exchange', input.exchange, ['NSE'], id);
  out.segment = oneOf(KIND, 'segment', input.segment, ['EQ', 'FUT'], id);
  out.symbol = safeText(KIND, 'symbol', input.symbol, id);
  out.series = safeText(KIND, 'series', input.series, id);
  if (input.isin !== undefined) out.isin = safeText(KIND, 'isin', input.isin, id);
  out.currency = oneOf(KIND, 'currency', input.currency, ['INR'], id);
  out.tickSchedule = readTickSchedule(input.tickSchedule, id);
  if (out.segment === 'FUT') {
    for (const key of ['lotSize', 'underlying', 'expiry', 'rollConvention']) {
      if (input[key] === undefined) {
        throw new ContractError({ kind: KIND, field: key, code: 'missing_field', problem: 'futures instruments need this field', got: undefined, id,
          expected: `a value for ${key}`, hint: 'Futures carry lot size, underlying symbol, expiry date and roll convention.' });
      }
    }
    out.lotSize = safeInt(KIND, 'lotSize', input.lotSize, id, { min: 1 });
    out.underlying = safeText(KIND, 'underlying', input.underlying, id);
    out.expiry = date(KIND, 'expiry', input.expiry, id);
    out.rollConvention = oneOf(KIND, 'rollConvention', input.rollConvention, ['single-named-contract'], id);
  } else {
    for (const key of ['underlying', 'expiry', 'rollConvention']) {
      if (input[key] !== undefined) {
        throw new ContractError({ kind: KIND, field: key, code: 'unknown_field', problem: 'cash instruments do not have this field', got: input[key], id,
          expected: 'no value', hint: 'Only futures carry underlying, expiry and roll convention.' });
      }
    }
    if (input.lotSize !== undefined) out.lotSize = safeInt(KIND, 'lotSize', input.lotSize, id, { min: 1 });
  }
  out.sourceId = safeText(KIND, 'sourceId', input.sourceId, id);
  out.provenance = oneOf(KIND, 'provenance', input.provenance, PROVENANCE, id);
  out.availableAt = instant(KIND, 'availableAt', input.availableAt, id);
  const ref = sourceRef(KIND, input.sourceRef, id);
  if (ref) out.sourceRef = ref;
  return register(out);
}

function readTickSchedule(schedule, id) {
  if (!Array.isArray(schedule) || schedule.length === 0) {
    throw new ContractError({ kind: KIND, field: 'tickSchedule', code: 'tick_schedule', problem: 'tick schedule is empty or not a list', got: schedule, id,
      expected: '[{ from: "YYYY-MM-DD", tick: "0.05" }, ...]', hint: 'Give at least one dated tick entry.' });
  }
  let previous = null;
  return schedule.map((entry, i) => {
    const field = `tickSchedule[${i}]`;
    checkShape(`${KIND}.${field}`, entry, ['from', 'tick'], [], id);
    const from = date(KIND, `${field}.from`, entry.from, id);
    if (previous !== null && from <= previous) {
      throw new ContractError({ kind: KIND, field: `${field}.from`, code: 'tick_schedule', problem: 'tick dates are not strictly increasing', got: from, id,
        expected: `a date after ${previous}`, hint: 'Sort the schedule by date with one entry per date.' });
    }
    previous = from;
    return { from, tick: toPrice(entry.tick, { kind: KIND, field: `${field}.tick`, id }) };
  });
}

/** Stable identity: exchange, segment, symbol, series, and expiry for futures. Parts are percent-encoded so keys never collide. */
export function instrumentKey(instrument) {
  const parts = [instrument.exchange, instrument.segment, instrument.symbol, instrument.series];
  if (instrument.segment === 'FUT') parts.push(instrument.expiry);
  return parts.map(keyPart).join(':');
}

/** The tick in force on a YYYY-MM-DD date. Throws before the first entry. */
export function tickSizeOn(instrument, onDate) {
  let current = null;
  for (const entry of instrument.tickSchedule) {
    if (entry.from <= onDate) current = entry.tick; else break;
  }
  if (current === null) {
    throw new ContractError({ kind: KIND, field: 'tickSchedule', code: 'tick_schedule', problem: 'no tick is defined for this date', got: onDate, id: instrument.id,
      expected: `a date on or after ${instrument.tickSchedule[0].from}`, hint: 'Extend the tick schedule back to cover the date.' });
  }
  return current;
}

/** Throw TickMisaligned unless `price` is a multiple of the tick on `onDate`. */
export function assertTickAligned(instrument, price, onDate, where) {
  const tick = tickSizeOn(instrument, onDate);
  if (!isMultipleOf(price, tick)) {
    const [lower, upper] = nearestMultiples(price, tick);
    throw new TickMisaligned({
      kind: where.kind, field: where.field, id: where.id,
      problem: `price is not a multiple of tick ${formatPrice(tick)} in force on ${onDate}`,
      got: formatPrice(price), expected: `a multiple of ${formatPrice(tick)}`,
      hint: `Nearest valid prices: ${lower ?? 'none'} / ${upper}. Correct the price or the tick schedule.`,
    });
  }
}

/** Accept a registered Instrument or a plain instrument input. */
export function asInstrument(value, where) {
  if (isRegistered(value) && value.kind === KIND) return value;
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return makeInstrument(value);
  throw new ContractError({ kind: where.kind, field: where.field, code: 'bad_type', problem: 'instrument is not an Instrument', got: value, id: where.id,
    expected: 'an Instrument from makeInstrument()', hint: 'Build the instrument first with makeInstrument().' });
}
