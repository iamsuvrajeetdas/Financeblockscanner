// Typed evidence records. Each kind answers a different question and can only be
// described in its own words: a chart zone is never "Buy orders", a reported
// transaction is never an active book level, and missing data is a typed
// Unavailable value, never a zero. Nothing here reads the clock.
import { ContractError, NotALevel, UnitMismatch } from './errors.js';
import { register, isRegistered, assertRegistered } from './registry.js';
import { CANDIDATE_REASON_CODES, REASON_CODES, RECORD_FIELDS, CONNECTED_ONLY_REASONS } from './codes.js';
import { toPrice, comparePrice, formatPrice } from './price.js';
import { makeQuantity } from './quantity.js';
import { parseInstant, istDate, istInstant, istParts } from './time.js';
import { makeInstrument, instrumentKey, tickSizeOn, assertTickAligned, asInstrument } from './instrument.js';
import { checkShape, safeText, oneOf, instant, date, safeInt, httpsLink, inOrder, availableAfter, sourceRef, plainInput, keyPart } from './validate.js';
import { sourceConnectionFor } from './sources.js';
import { SESSION_PHASES, AUCTION_PHASES } from './session.js';
import { makeDailyBarSeries } from './bars.js';
import { makeComparisonDefinition } from './comparison-definition.js';
import { makePriceVolumeEvent } from './features.js';
import { makeHistoricalMatchSet } from './matcher.js';
import { makeEventOutcome } from './outcomes.js';
import { matchSetStaleReason, matchSetPartialReason, MATCH_SET_HISTORICAL_REASON } from './history-state.js';

export { makeInstrument, instrumentKey, tickSizeOn };

/**
 * Editor-only shapes (checked by jsconfig.json, not by npm test). Every record also
 * carries `kind`, `id`, `sourceId`, `provenance` ('synthetic' | 'observed') and an
 * optional `sourceRef`.
 * @typedef {import('./price.js').Price} Price
 * @typedef {import('./quantity.js').Quantity} Quantity
 * @typedef {{ observed: number, expected: number, unit: string }} Coverage
 * @typedef {{ kind: 'Instrument', id: string, exchange: 'NSE', segment: 'EQ' | 'FUT', symbol: string, series: string, isin?: string,
 *   currency: 'INR', tickSchedule: { from: string, tick: Price }[], lotSize?: number, underlying?: string, expiry?: string,
 *   rollConvention?: 'single-named-contract', availableAt: string }} Instrument
 * @typedef {{ kind: 'Quote', instrument: Instrument, lastPrice: Price, exchangeTime: string, availableAt: string }} Quote
 * @typedef {{ kind: 'ChartZone', instrument: Instrument, direction: 'bullish' | 'bearish', low: Price, high: Price, originTime: string,
 *   confirmedAt: string, invalidatedAt?: string, expiresAt?: string, ruleVersion: string, availableAt: string }} ChartZone
 * @typedef {{ price: Price, quantity: number, orderCount?: number }} BookLevel
 * @typedef {{ kind: 'LiquiditySnapshot', instrument: Instrument, venue: string, unit: 'shares' | 'contracts', bids: BookLevel[], asks: BookLevel[],
 *   exchangeTime: string, receiveTime: string, snapshotSemantics: 'snapshot', sequence?: number,
 *   sessionPhase?: 'pre_open' | 'continuous' | 'closing_auction' | 'post_close' | 'closed' | 'unknown',
 *   coverage: { bid: Coverage & { truncated: boolean }, ask: Coverage & { truncated: boolean } } }} LiquiditySnapshot
 * @typedef {{ kind: 'InstitutionalActivity', instrument: Instrument, participant: string,
 *   classification: { value: 'unknown' | 'institutional' | 'non_institutional', source?: string }, activityType: 'transaction' | 'holding',
 *   side: 'buy' | 'sell' | null, price?: Price, priceSemantics?: 'execution' | 'weighted_average' | 'ambiguous', quantity: Quantity, value?: Price,
 *   eventDate: string, publishedAt: string, publicationTimeBasis: 'source' | 'inferred_end_of_day', availableAt: string, sourceLink: string,
 *   sourceEventId: string, sourceEventIdBasis: 'source' | 'derived', sourceVersion: number, supersedesSourceVersion?: number,
 *   supersedesSourceEventId?: string, correctionsLinkable: boolean, status?: 'withdrawn' }} InstitutionalActivity
 * @typedef {{ kind: 'VolumeProfile', instrument: Instrument, venue: string, window: { start: string, end: string }, method: 'exact' | 'estimated',
 *   resolution?: string, allocationRule?: string, bins: { low: Price, high: Price, quantity: number }[], coveredQuantity: Quantity,
 *   totalQuantity: Quantity, correctionsNote: string, availableAt: string }} VolumeProfile
 * @typedef {{ sessionType: 'regular', elapsedMinutes: number | null }} VolumeBucket
 * @typedef {{ kind: 'VolumeContext', instrument: Instrument, numerator: Quantity, baseline: Quantity | null, numeratorBucket: VolumeBucket,
 *   baselineBucket: VolumeBucket, sessionDate: string, baselineMethod: string, ruleVersion: string, coverage: Coverage, availableAt: string }} VolumeContext
 * @typedef {{ kind: 'InstrumentContext', futures: Instrument, stock: Instrument, volume: Quantity, openInterest: Quantity, observedAt: string,
 *   coverage: Coverage, availableAt: string }} InstrumentContext
 * @typedef {{ kind: 'Unavailable', missingKind: string, record: null, reasonCode: string, provenance: 'synthetic' | 'observed',
 *   sourceConnection?: 'synthetic' | 'observed' }} Unavailable
 * @typedef {{ recordId: string, recordKind: string, low: Price, high: Price, isRange: boolean,
 *   semantics: 'book' | 'zone' | 'execution' | 'weighted_average' | 'ambiguous', liveness: 'observation' | 'estimated' | 'historical',
 *   observedAt: string, ruleVersion: string | null, displayScale: number }} Level
 * @typedef {{ kind: 'SetupCandidate', instrument: Instrument, direction: 'buying' | 'selling', evidence: object[], related: InstitutionalActivity[],
 *   primary: { recordId: string, selector?: { side: 'bid' | 'ask', index?: number } }, primaryLevel: Level, reasonCodes: string[], asOf: string,
 *   ruleVersion: string }} SetupCandidate
 * @typedef {{ maxDepthAgeMs: number, maxQuoteAgeMs: number, maxFuturesAgeMs: number, maxVolumeContextAgeMs: number, latestSessionDate?: string,
 *   latestFinalBarDate?: string }} Policy
 * @typedef {{ asOf?: string, policy?: Policy, related?: InstitutionalActivity[], selector?: { side: 'bid' | 'ask', index?: number } }} Ctx
 * @typedef {{ state: 'unavailable' | 'superseded' | 'expired' | 'stale' | 'partial' | 'historical' | 'current',
 *   reason: { code: string | null, [key: string]: unknown }, demo: boolean }} StateResult
 */

/** Bump whenever a record's required fields change. */
export const CONTRACT_VERSION = '2';

/** Record kinds implemented in slices 1 and 3. DATA_CONTRACT.md has a row for each. */
export const RECORD_KINDS = Object.freeze([
  'Instrument', 'Quote', 'ChartZone', 'LiquiditySnapshot', 'InstitutionalActivity',
  'VolumeContext', 'VolumeProfile', 'InstrumentContext', 'SetupCandidate',
  'DailyBarSeries', 'PriceVolumeEvent', 'ComparisonDefinition', 'HistoricalMatchSet', 'EventOutcome',
]);

/** Kinds with a display line and an evidence state. Every other kind throws not_display_kind. */
export const DISPLAY_KINDS = Object.freeze(['Quote', 'ChartZone', 'LiquiditySnapshot', 'InstitutionalActivity', 'VolumeContext', 'VolumeProfile',
  'InstrumentContext', 'HistoricalMatchSet', 'Unavailable']);

/**
 * Proposed, unvalidated freshness limits. Callers must supply latestSessionDate
 * because no trading-calendar source is connected.
 */
export const PROPOSED_POLICY = Object.freeze({
  maxDepthAgeMs: 60 * 1000,
  maxQuoteAgeMs: 60 * 1000,
  maxFuturesAgeMs: 26 * 60 * 60 * 1000,
  maxVolumeContextAgeMs: 15 * 60 * 1000,
});

export const SESSION = Object.freeze({ startHour: 9, startMinute: 15, endHour: 15, endMinute: 30, minutes: 375 });

const PROVENANCE = ['synthetic', 'observed'];
const CTX_KEYS = ['asOf', 'policy', 'related', 'selector'];
const POLICY_KEYS = ['maxDepthAgeMs', 'maxQuoteAgeMs', 'maxFuturesAgeMs', 'maxVolumeContextAgeMs', 'latestSessionDate', 'latestFinalBarDate'];
const POLICY_DATE_KEYS = ['latestSessionDate', 'latestFinalBarDate'];

// ---------------------------------------------------------------- helpers

function common(kind, input, id, out) {
  out.id = safeText(kind, 'id', input.id, id);
  out.sourceId = safeText(kind, 'sourceId', input.sourceId, id);
  out.provenance = oneOf(kind, 'provenance', input.provenance, PROVENANCE, id);
  const ref = sourceRef(kind, input.sourceRef, id);
  if (ref) out.sourceRef = ref;
}

function coverage(kind, field, value, id, { withTruncation = false } = {}) {
  const fields = withTruncation ? ['observed', 'expected', 'unit', 'truncated'] : ['observed', 'expected', 'unit'];
  checkShape(`${kind}.${field}`, value, fields, [], id);
  const observed = safeInt(kind, `${field}.observed`, value.observed, id, { min: 0 });
  const expected = safeInt(kind, `${field}.expected`, value.expected, id, { min: 1 });
  if (observed > expected) {
    throw new ContractError({ kind, field, code: 'coverage_invalid', problem: 'observed coverage exceeds expected', got: `${observed}/${expected}`, id,
      expected: 'observed <= expected', hint: 'Expected is what the source promises; observed cannot be larger.' });
  }
  const out = { observed, expected, unit: safeText(kind, `${field}.unit`, value.unit, id) };
  if (withTruncation) {
    if (typeof value.truncated !== 'boolean') {
      throw new ContractError({ kind, field: `${field}.truncated`, code: 'bad_type', problem: 'truncated is not a boolean', got: value.truncated, id,
        expected: 'true or false', hint: 'Set truncated from the source signal; an empty side is not truncation.' });
    }
    out.truncated = value.truncated;
  }
  return out;
}

function quantityOf(kind, field, value, id) {
  return makeQuantity(value, { kind, field, id });
}

/** A quantity on a record must be in its instrument's market segment. */
function sameSegment(kind, field, quantity, instrument, id) {
  if (quantity.segment !== instrument.segment) {
    throw new UnitMismatch({ kind, field: `${field}.segment`, id, problem: `quantity is in segment ${quantity.segment} but the instrument is ${instrument.segment}`,
      got: quantity.segment, expected: instrument.segment, hint: 'Report cash volume on the stock and futures volume on InstrumentContext.' });
  }
  return quantity;
}

/** When a record became available to us. */
export function availabilityTime(record) {
  assertRegistered(record, 'availabilityTime');
  if (record.kind === 'Unavailable') return null;
  if (record.kind === 'LiquiditySnapshot') return record.receiveTime;
  if (record.kind === 'SetupCandidate') return record.asOf;
  return record.availableAt;
}

/** True when `record` was available at or before `asOf`. */
export function isKnownAsOf(record, asOf) {
  assertRegistered(record, 'isKnownAsOf');
  const asOfMs = parseInstant(asOf, { kind: 'isKnownAsOf', field: 'asOf' });
  if (record.kind === 'Unavailable') return true;
  return parseInstant(availabilityTime(record)) <= asOfMs;
}

function readPolicy(where, policy) {
  checkShape(`${where}.policy`, policy, ['maxDepthAgeMs', 'maxQuoteAgeMs', 'maxFuturesAgeMs', 'maxVolumeContextAgeMs'], POLICY_DATE_KEYS);
  for (const key of POLICY_KEYS) {
    if (POLICY_DATE_KEYS.includes(key)) continue;
    safeInt(`${where}.policy`, key, policy[key], undefined, { min: 0 });
  }
  if (policy.latestSessionDate !== undefined) date(`${where}.policy`, 'latestSessionDate', policy.latestSessionDate);
  if (policy.latestFinalBarDate !== undefined) date(`${where}.policy`, 'latestFinalBarDate', policy.latestFinalBarDate);
  if (policy.latestFinalBarDate !== undefined && policy.latestSessionDate !== undefined && policy.latestFinalBarDate > policy.latestSessionDate) {
    throw new ContractError({ kind: `${where}.policy`, field: 'latestFinalBarDate', code: 'time_order', problem: 'the latest final daily bar is after the latest completed session',
      got: policy.latestFinalBarDate, expected: `on or before ${policy.latestSessionDate}`, hint: "A session's daily bar is final only after the session completes." });
  }
  return policy;
}

/** Validate a ctx object. Unknown keys are rejected; `required` keys must be present. */
export function readCtx(where, ctx, required = []) {
  const value = plainInput(ctx ?? {}, { kind: where });
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new ContractError({ kind: where, field: 'ctx', code: 'bad_type', problem: 'ctx is not an object', got: ctx,
      expected: '{ asOf, policy, related, selector }', hint: 'Pass options as one ctx object.' });
  }
  for (const key of Object.keys(value)) {
    if (!CTX_KEYS.includes(key)) {
      throw new ContractError({ kind: where, field: `ctx.${key}`, code: 'unknown_ctx_key', problem: 'ctx has an unknown key', got: key,
        expected: CTX_KEYS.join(', '), hint: 'Remove the key or check its spelling.' });
    }
  }
  for (const key of required) {
    if (value[key] === undefined) {
      throw new ContractError({ kind: where, field: `ctx.${key}`, code: 'ctx_required', problem: `ctx.${key} is required`, got: undefined,
        expected: `a value for ${key}`, hint: key === 'policy' ? 'Pass PROPOSED_POLICY plus latestSessionDate, or FIXTURE_POLICY in fixture mode.' : `Pass ${key} in ctx.` });
    }
  }
  if (value.asOf !== undefined) parseInstant(value.asOf, { kind: where, field: 'ctx.asOf' });
  if (value.policy !== undefined) readPolicy(where, value.policy);
  if (value.asOf !== undefined && value.policy !== undefined && value.policy.latestSessionDate !== undefined) {
    const asOfDate = istDate(parseInstant(value.asOf));
    if (value.policy.latestSessionDate > asOfDate) {
      throw new ContractError({ kind: where, field: 'ctx.policy.latestSessionDate', code: 'time_order', problem: 'the latest completed session is after asOf',
        got: value.policy.latestSessionDate, expected: `on or before ${asOfDate}`, hint: 'When replaying history, pass the calendar as it stood at asOf.' });
    }
  }
  if (value.asOf !== undefined && value.policy !== undefined && value.policy.latestFinalBarDate !== undefined) {
    const asOfDate = istDate(parseInstant(value.asOf));
    if (value.policy.latestFinalBarDate > asOfDate) {
      throw new ContractError({ kind: where, field: 'ctx.policy.latestFinalBarDate', code: 'time_order', problem: 'the latest final daily bar is after asOf',
        got: value.policy.latestFinalBarDate, expected: `on or before ${asOfDate}`, hint: 'When replaying history, pass the calendar as it stood at asOf.' });
    }
  }
  return value;
}

// ---------------------------------------------------------------- constructors

export function makeQuote(rawInput) {
  const kind = 'Quote';
  const input = plainInput(rawInput, { kind });
  const id = checkShape(kind, input, RECORD_FIELDS.Quote.required, RECORD_FIELDS.Quote.optional);
  const out = { kind };
  common(kind, input, id, out);
  out.instrument = asInstrument(input.instrument, { kind, field: 'instrument', id });
  out.exchangeTime = instant(kind, 'exchangeTime', input.exchangeTime, id);
  out.lastPrice = toPrice(input.lastPrice, { kind, field: 'lastPrice', id });
  assertTickAligned(out.instrument, out.lastPrice, istDate(parseInstant(out.exchangeTime)), { kind, field: 'lastPrice', id });
  // The session's open, high and low and the previous close, as the source reports them beside the last price,
  // are tick-checked on the same date; the day's volume is in the stock's own segment.
  for (const field of ['dayOpen', 'dayHigh', 'dayLow', 'previousClose']) {
    if (input[field] === undefined) continue;
    out[field] = toPrice(input[field], { kind, field, id });
    assertTickAligned(out.instrument, out[field], istDate(parseInstant(out.exchangeTime)), { kind, field, id });
  }
  if (input.dayVolume !== undefined) out.dayVolume = sameSegment(kind, 'dayVolume', quantityOf(kind, 'dayVolume', input.dayVolume, id), out.instrument, id);
  out.availableAt = instant(kind, 'availableAt', input.availableAt, id);
  availableAfter(kind, 'availableAt', out.exchangeTime, out.availableAt, id, 'the exchange time');
  return register(out);
}

export function makeChartZone(rawInput) {
  const kind = 'ChartZone';
  const input = plainInput(rawInput, { kind });
  const id = checkShape(kind, input, RECORD_FIELDS.ChartZone.required, RECORD_FIELDS.ChartZone.optional);
  const out = { kind };
  common(kind, input, id, out);
  out.instrument = asInstrument(input.instrument, { kind, field: 'instrument', id });
  out.direction = oneOf(kind, 'direction', input.direction, ['bullish', 'bearish'], id);
  out.originTime = instant(kind, 'originTime', input.originTime, id);
  out.confirmedAt = instant(kind, 'confirmedAt', input.confirmedAt, id);
  inOrder(kind, 'confirmedAt', out.originTime, out.confirmedAt, id, 'zone confirmed before it originated');
  if (input.invalidatedAt !== undefined) {
    out.invalidatedAt = instant(kind, 'invalidatedAt', input.invalidatedAt, id);
    inOrder(kind, 'invalidatedAt', out.confirmedAt, out.invalidatedAt, id, 'zone invalidated before it was confirmed');
  }
  if (input.expiresAt !== undefined) {
    out.expiresAt = instant(kind, 'expiresAt', input.expiresAt, id);
    inOrder(kind, 'expiresAt', out.confirmedAt, out.expiresAt, id, 'zone expires before it was confirmed');
  }
  const onDate = istDate(parseInstant(out.confirmedAt));
  out.low = toPrice(input.low, { kind, field: 'low', id });
  out.high = toPrice(input.high, { kind, field: 'high', id });
  assertTickAligned(out.instrument, out.low, onDate, { kind, field: 'low', id });
  assertTickAligned(out.instrument, out.high, onDate, { kind, field: 'high', id });
  if (comparePrice(out.low, out.high) >= 0) {
    throw new ContractError({ kind, field: 'low', code: 'inverted_range', problem: 'zone low is at or above its high', id,
      got: `${formatPrice(out.low)}–${formatPrice(out.high)}`, expected: 'low < high', hint: 'Swap the bounds or fix the zone rule.' });
  }
  out.ruleVersion = safeText(kind, 'ruleVersion', input.ruleVersion, id);
  out.availableAt = instant(kind, 'availableAt', input.availableAt, id);
  availableAfter(kind, 'availableAt', out.confirmedAt, out.availableAt, id, 'the zone was confirmed');
  return register(out);
}

function readLevels(kind, side, levels, instrument, onDate, id) {
  if (!Array.isArray(levels)) {
    throw new ContractError({ kind, field: side, code: 'bad_type', problem: 'levels are not a list', got: levels, id,
      expected: '[{ price, quantity, orderCount? }]', hint: 'Pass an empty list for an empty side.' });
  }
  const out = levels.map((level, i) => {
    const field = `${side}[${i}]`;
    checkShape(`${kind}.${field}`, level, ['price', 'quantity'], ['orderCount'], id);
    const price = toPrice(level.price, { kind, field: `${field}.price`, id });
    assertTickAligned(instrument, price, onDate, { kind, field: `${field}.price`, id });
    const row = { price, quantity: safeInt(kind, `${field}.quantity`, level.quantity, id, { min: 1 }) };
    if (level.orderCount !== undefined) row.orderCount = safeInt(kind, `${field}.orderCount`, level.orderCount, id, { min: 1 });
    return row;
  });
  for (let i = 1; i < out.length; i++) {
    const order = comparePrice(out[i - 1].price, out[i].price);
    if (order === 0) {
      throw new ContractError({ kind, field: `${side}[${i}].price`, code: 'duplicate_level', problem: 'two levels share a price', id,
        got: formatPrice(out[i].price), expected: 'unique prices per side', hint: 'Merge duplicate levels at the adapter.' });
    }
    const wrong = side === 'bids' ? order < 0 : order > 0;
    if (wrong) {
      throw new ContractError({ kind, field: `${side}[${i}].price`, code: 'unordered_levels', problem: `${side} are not ${side === 'bids' ? 'descending' : 'ascending'}`, id,
        got: formatPrice(out[i].price), expected: side === 'bids' ? 'best (highest) bid first' : 'best (lowest) ask first', hint: 'Sort levels from the best price outward.' });
    }
  }
  return out;
}

export function makeLiquiditySnapshot(rawInput) {
  const kind = 'LiquiditySnapshot';
  const input = plainInput(rawInput, { kind });
  const id = checkShape(kind, input, RECORD_FIELDS.LiquiditySnapshot.required, RECORD_FIELDS.LiquiditySnapshot.optional);
  const out = { kind };
  common(kind, input, id, out);
  out.instrument = asInstrument(input.instrument, { kind, field: 'instrument', id });
  out.venue = safeText(kind, 'venue', input.venue, id);
  out.unit = oneOf(kind, 'unit', input.unit, ['shares', 'contracts'], id);
  if (out.instrument.segment === 'EQ' && out.unit !== 'shares') {
    throw new UnitMismatch({ kind, field: 'unit', id, problem: 'a cash-market book is quoted in shares', got: out.unit, expected: 'shares',
      hint: 'Use contracts only for a futures book.' });
  }
  out.exchangeTime = instant(kind, 'exchangeTime', input.exchangeTime, id);
  out.receiveTime = instant(kind, 'receiveTime', input.receiveTime, id);
  availableAfter(kind, 'receiveTime', out.exchangeTime, out.receiveTime, id, 'the exchange time');
  out.snapshotSemantics = oneOf(kind, 'snapshotSemantics', input.snapshotSemantics, ['snapshot'], id);
  if (input.sessionPhase !== undefined) out.sessionPhase = oneOf(kind, 'sessionPhase', input.sessionPhase, SESSION_PHASES, id);
  if (input.sequence !== undefined) out.sequence = safeInt(kind, 'sequence', input.sequence, id, { min: 0 });
  const onDate = istDate(parseInstant(out.exchangeTime));
  out.bids = readLevels(kind, 'bids', input.bids, out.instrument, onDate, id);
  out.asks = readLevels(kind, 'asks', input.asks, out.instrument, onDate, id);
  // Only call-auction books (and books whose phase is unknown or not given) may cross.
  if (out.sessionPhase !== undefined && !AUCTION_PHASES.includes(out.sessionPhase) && out.sessionPhase !== 'unknown'
    && out.bids.length > 0 && out.asks.length > 0 && comparePrice(out.bids[0].price, out.asks[0].price) >= 0) {
    throw new ContractError({ kind, field: 'bids[0].price', code: 'crossed_book', id, problem: `best bid is at or above best ask during ${out.sessionPhase}`,
      got: `${formatPrice(out.bids[0].price)} / ${formatPrice(out.asks[0].price)}`, expected: 'best bid below best ask outside pre_open, closing_auction and unknown',
      hint: 'Only call-auction books can cross; check the session phase or drop this snapshot.' });
  }
  checkShape(`${kind}.coverage`, input.coverage, ['bid', 'ask'], [], id);
  out.coverage = {
    bid: coverage(kind, 'coverage.bid', input.coverage.bid, id, { withTruncation: true }),
    ask: coverage(kind, 'coverage.ask', input.coverage.ask, id, { withTruncation: true }),
  };
  for (const side of ['bid', 'ask']) {
    const levels = side === 'bid' ? out.bids : out.asks;
    if (out.coverage[side].observed !== levels.length || out.coverage[side].unit !== 'levels') {
      throw new ContractError({ kind, field: `coverage.${side}`, code: 'coverage_invalid', problem: 'coverage must count the levels supplied', id,
        got: `${out.coverage[side].observed} ${out.coverage[side].unit}`, expected: `${levels.length} levels`, hint: 'Set observed to the number of levels and unit to "levels".' });
    }
  }
  return register(out);
}

/** Build a derived source event id from publication identity, never from fields a correction can change. */
export function deriveSourceEventId(args) {
  const input = plainInput(args, { kind: 'deriveSourceEventId' });
  checkShape('deriveSourceEventId', input, ['publication', 'rowOrdinal', 'participant']);
  const { publication, rowOrdinal, participant } = input;
  safeText('deriveSourceEventId', 'publication', publication);
  safeInt('deriveSourceEventId', 'rowOrdinal', rowOrdinal, undefined, { min: 0 });
  safeText('deriveSourceEventId', 'participant', participant);
  let normalized = '';
  let space = false;
  for (const ch of participant.trim().toLowerCase()) {
    if (ch === ' ' || ch === '\t') { space = true; continue; }
    if (space && normalized.length > 0) normalized += ' ';
    space = false;
    normalized += ch;
  }
  return `derived:${keyPart(publication)}:${rowOrdinal}:${keyPart(normalized)}`;
}

export function makeInstitutionalActivity(rawInput) {
  const kind = 'InstitutionalActivity';
  const input = plainInput(rawInput, { kind });
  const id = checkShape(kind, input, RECORD_FIELDS.InstitutionalActivity.required, RECORD_FIELDS.InstitutionalActivity.optional);
  const out = { kind };
  common(kind, input, id, out);
  out.instrument = asInstrument(input.instrument, { kind, field: 'instrument', id });
  out.participant = safeText(kind, 'participant', input.participant, id);
  checkShape(`${kind}.classification`, input.classification, ['value'], ['source'], id);
  const classValue = oneOf(kind, 'classification.value', input.classification.value, ['unknown', 'institutional', 'non_institutional'], id);
  out.classification = { value: classValue };
  if (classValue === 'unknown') {
    if (input.classification.source !== undefined) {
      throw new ContractError({ kind, field: 'classification.source', code: 'unknown_field', problem: 'an unknown classification cannot cite a source', id,
        got: input.classification.source, expected: 'no source', hint: 'Set value to institutional or non_institutional when a source classifies the participant.' });
    }
  } else {
    if (input.classification.source === undefined) {
      throw new ContractError({ kind, field: 'classification.source', code: 'missing_field', problem: 'a classification must name its source', id,
        got: undefined, expected: 'the source that classified the participant', hint: 'Without a documented source, use value "unknown".' });
    }
    out.classification.source = safeText(kind, 'classification.source', input.classification.source, id);
  }
  out.activityType = oneOf(kind, 'activityType', input.activityType, ['transaction', 'holding'], id);
  out.side = oneOf(kind, 'side', input.side, ['buy', 'sell', null], id);
  if (input.price !== undefined) {
    out.price = toPrice(input.price, { kind, field: 'price', id });
    out.priceSemantics = oneOf(kind, 'priceSemantics', input.priceSemantics, ['execution', 'weighted_average', 'ambiguous'], id);
  } else if (input.priceSemantics !== undefined) {
    throw new ContractError({ kind, field: 'priceSemantics', code: 'unknown_field', problem: 'price semantics given without a price', id,
      got: input.priceSemantics, expected: 'no semantics when there is no price', hint: 'Add the price or drop the semantics.' });
  }
  out.quantity = sameSegment(kind, 'quantity', quantityOf(kind, 'quantity', input.quantity, id), out.instrument, id);
  if (input.value !== undefined) out.value = toPrice(input.value, { kind, field: 'value', id });
  out.eventDate = date(kind, 'eventDate', input.eventDate, id);
  out.publishedAt = instant(kind, 'publishedAt', input.publishedAt, id);
  out.publicationTimeBasis = oneOf(kind, 'publicationTimeBasis', input.publicationTimeBasis, ['source', 'inferred_end_of_day'], id);
  const publishedMs = parseInstant(out.publishedAt);
  const publicationDate = istDate(publishedMs);
  if (publicationDate < out.eventDate) {
    throw new ContractError({ kind, field: 'publishedAt', code: 'time_order', problem: 'published before the event date', id,
      got: out.publishedAt, expected: `on or after ${out.eventDate}`, hint: 'Check the event date and publication time.' });
  }
  if (out.publicationTimeBasis === 'inferred_end_of_day' && publishedMs !== istInstant(publicationDate, 23, 59, 59)) {
    throw new ContractError({ kind, field: 'publishedAt', code: 'time_order', problem: 'an inferred publication time must be 23:59:59 IST on the publication date', id,
      got: out.publishedAt, expected: `${publicationDate}T23:59:59+05:30`, hint: 'Use the conservative end-of-day time so the report is never visible early.' });
  }
  out.availableAt = instant(kind, 'availableAt', input.availableAt, id);
  availableAfter(kind, 'availableAt', out.publishedAt, out.availableAt, id, 'it was published');
  out.sourceLink = httpsLink(kind, 'sourceLink', input.sourceLink, id);
  out.sourceEventIdBasis = oneOf(kind, 'sourceEventIdBasis', input.sourceEventIdBasis, ['source', 'derived'], id);
  out.sourceEventId = safeText(kind, 'sourceEventId', input.sourceEventId, id);
  if (out.sourceEventIdBasis === 'source' && out.sourceEventId.startsWith('derived:')) {
    throw new ContractError({ kind, field: 'sourceEventId', code: 'bad_enum', problem: 'a source id cannot use the derived: prefix', id,
      got: out.sourceEventId, expected: 'the id as the source publishes it', hint: 'Set sourceEventIdBasis to derived, or drop the prefix.' });
  }
  if (out.sourceEventIdBasis === 'derived' && !out.sourceEventId.startsWith('derived:')) {
    throw new ContractError({ kind, field: 'sourceEventId', code: 'bad_enum', problem: 'a derived id must come from deriveSourceEventId()', id,
      got: out.sourceEventId, expected: 'derived:<publication>:<row>:<participant>', hint: 'Build it from publication identity with deriveSourceEventId().' });
  }
  out.sourceVersion = input.sourceVersion === undefined ? 1 : safeInt(kind, 'sourceVersion', input.sourceVersion, id, { min: 1 });
  if (input.supersedesSourceVersion !== undefined) {
    out.supersedesSourceVersion = safeInt(kind, 'supersedesSourceVersion', input.supersedesSourceVersion, id, { min: 1 });
    if (out.supersedesSourceVersion >= out.sourceVersion) {
      throw new ContractError({ kind, field: 'supersedesSourceVersion', code: 'bad_supersedes', problem: 'a correction must supersede an older version', id,
        got: out.supersedesSourceVersion, expected: `less than ${out.sourceVersion}`, hint: 'Point at the version this one replaces.' });
    }
  }
  if (input.supersedesSourceEventId !== undefined) out.supersedesSourceEventId = safeText(kind, 'supersedesSourceEventId', input.supersedesSourceEventId, id);
  out.correctionsLinkable = input.correctionsLinkable === undefined ? true : oneOf(kind, 'correctionsLinkable', input.correctionsLinkable, [true, false], id);
  if (out.sourceEventIdBasis === 'derived' && out.sourceVersion > 1 && out.supersedesSourceEventId === undefined && out.correctionsLinkable) {
    throw new ContractError({ kind, field: 'supersedesSourceEventId', code: 'bad_supersedes', problem: 'a correction with a derived id must name the original event', id,
      got: undefined, expected: 'the original record sourceEventId', hint: 'Set supersedesSourceEventId, or mark correctionsLinkable false.' });
  }
  if (input.status !== undefined) out.status = oneOf(kind, 'status', input.status, ['withdrawn'], id);
  return register(out);
}

function sessionDateOf(kind, field, windowStart, windowEnd, id) {
  const startDate = istDate(parseInstant(windowStart));
  const endDate = istDate(parseInstant(windowEnd));
  if (startDate !== endDate) {
    throw new ContractError({ kind, field, code: 'time_order', problem: 'a profile window must lie within one session', id,
      got: `${windowStart} .. ${windowEnd}`, expected: 'start and end on the same IST date', hint: 'Split multi-day windows into one profile per session.' });
  }
  return endDate;
}

export function makeVolumeProfile(rawInput) {
  const kind = 'VolumeProfile';
  const input = plainInput(rawInput, { kind });
  const id = checkShape(kind, input, RECORD_FIELDS.VolumeProfile.required, RECORD_FIELDS.VolumeProfile.optional);
  const out = { kind };
  common(kind, input, id, out);
  out.instrument = asInstrument(input.instrument, { kind, field: 'instrument', id });
  out.venue = safeText(kind, 'venue', input.venue, id);
  checkShape(`${kind}.window`, input.window, ['start', 'end'], [], id);
  const start = instant(kind, 'window.start', input.window.start, id);
  const end = instant(kind, 'window.end', input.window.end, id);
  if (parseInstant(start) >= parseInstant(end)) {
    throw new ContractError({ kind, field: 'window', code: 'time_order', problem: 'window start is not before its end', id,
      got: `${start} .. ${end}`, expected: 'start < end', hint: 'Check the profile window.' });
  }
  const sessionDate = sessionDateOf(kind, 'window', start, end, id);
  out.window = { start, end };
  out.method = oneOf(kind, 'method', input.method, ['exact', 'estimated'], id);
  if (out.method === 'estimated') {
    if (input.resolution === undefined || input.allocationRule === undefined) {
      throw new ContractError({ kind, field: input.resolution === undefined ? 'resolution' : 'allocationRule', code: 'missing_field', id,
        problem: 'an estimated profile must state its bar resolution and allocation rule', got: undefined,
        expected: 'resolution such as "1-minute" and an allocation rule', hint: 'Estimates must publish their method.' });
    }
    out.resolution = safeText(kind, 'resolution', input.resolution, id);
    out.allocationRule = safeText(kind, 'allocationRule', input.allocationRule, id);
  } else if (input.resolution !== undefined || input.allocationRule !== undefined) {
    throw new ContractError({ kind, field: 'resolution', code: 'unknown_field', problem: 'exact profiles have no bar resolution or allocation rule', id,
      got: input.resolution ?? input.allocationRule, expected: 'no estimation fields', hint: 'Use method "estimated" when the profile is built from bars.' });
  }
  out.coveredQuantity = sameSegment(kind, 'coveredQuantity', quantityOf(kind, 'coveredQuantity', input.coveredQuantity, id), out.instrument, id);
  out.totalQuantity = sameSegment(kind, 'totalQuantity', quantityOf(kind, 'totalQuantity', input.totalQuantity, id), out.instrument, id);
  if (out.coveredQuantity.unit !== out.totalQuantity.unit || out.coveredQuantity.segment !== out.totalQuantity.segment ||
      out.coveredQuantity.value > out.totalQuantity.value) {
    throw new ContractError({ kind, field: 'coveredQuantity', code: 'coverage_invalid', problem: 'covered volume must use the same unit and not exceed the total', id,
      got: `${out.coveredQuantity.value} ${out.coveredQuantity.unit} of ${out.totalQuantity.value} ${out.totalQuantity.unit}`,
      expected: 'covered <= total, same unit', hint: 'Report what the profile covers against the session total.' });
  }
  if (!Array.isArray(input.bins) || input.bins.length === 0) {
    throw new ContractError({ kind, field: 'bins', code: 'bins_invalid', problem: 'a profile needs at least one bin', got: input.bins, id,
      expected: '[{ low, high, quantity }]', hint: 'Provide the price bins.' });
  }
  let sum = 0;
  out.bins = input.bins.map((bin, i) => {
    const field = `bins[${i}]`;
    checkShape(`${kind}.${field}`, bin, ['low', 'high', 'quantity'], [], id);
    const low = toPrice(bin.low, { kind, field: `${field}.low`, id });
    const high = toPrice(bin.high, { kind, field: `${field}.high`, id });
    assertTickAligned(out.instrument, low, sessionDate, { kind, field: `${field}.low`, id });
    assertTickAligned(out.instrument, high, sessionDate, { kind, field: `${field}.high`, id });
    if (comparePrice(low, high) >= 0) {
      throw new ContractError({ kind, field, code: 'bins_invalid', problem: 'bin low is not below its high', got: `${formatPrice(low)}–${formatPrice(high)}`, id,
        expected: 'half-open [low, high) with low < high', hint: 'Fix the bin edges.' });
    }
    const quantity = safeInt(kind, `${field}.quantity`, bin.quantity, id, { min: 0 });
    sum += quantity;
    return { low, high, quantity };
  });
  for (let i = 1; i < out.bins.length; i++) {
    if (comparePrice(out.bins[i - 1].high, out.bins[i].low) !== 0) {
      throw new ContractError({ kind, field: `bins[${i}].low`, code: 'bins_invalid', problem: 'bins are not sorted and contiguous', id,
        got: `${formatPrice(out.bins[i - 1].high)} then ${formatPrice(out.bins[i].low)}`, expected: 'each bin starts where the previous ends', hint: 'Sort bins ascending with no gaps or overlaps.' });
    }
  }
  if (!Number.isSafeInteger(sum) || sum !== out.coveredQuantity.value) {
    throw new ContractError({ kind, field: 'bins', code: 'bins_invalid', problem: 'bin quantities do not sum to the covered volume', id,
      got: sum, expected: String(out.coveredQuantity.value), hint: 'Allocate integer quantities with a largest-remainder rule so totals reconcile.' });
  }
  out.correctionsNote = safeText(kind, 'correctionsNote', input.correctionsNote, id);
  out.availableAt = instant(kind, 'availableAt', input.availableAt, id);
  availableAfter(kind, 'availableAt', out.window.end, out.availableAt, id, 'the window ended');
  return register(out);
}

function readBucket(kind, field, value, id) {
  checkShape(`${kind}.${field}`, value, ['sessionType', 'elapsedMinutes'], [], id);
  const out = { sessionType: oneOf(kind, `${field}.sessionType`, value.sessionType, ['regular'], id), elapsedMinutes: null };
  if (value.elapsedMinutes !== null) {
    out.elapsedMinutes = safeInt(kind, `${field}.elapsedMinutes`, value.elapsedMinutes, id, { min: 1 });
    if (out.elapsedMinutes >= SESSION.minutes) {
      throw new ContractError({ kind, field: `${field}.elapsedMinutes`, code: 'bucket_mismatch', problem: 'a bucket that reaches the close is the full session', id,
        got: out.elapsedMinutes, expected: `1-${SESSION.minutes - 1}, or null for the full session`, hint: 'Use null for a full-session bucket, so it has one encoding.' });
    }
  }
  return out;
}

/** End instant (epoch ms) of a volume bucket on a session date. */
export function bucketEnd(sessionDate, bucket) {
  if (bucket.elapsedMinutes === null) return istInstant(sessionDate, SESSION.endHour, SESSION.endMinute);
  return istInstant(sessionDate, SESSION.startHour, SESSION.startMinute) + bucket.elapsedMinutes * 60 * 1000;
}

export function makeVolumeContext(rawInput) {
  const kind = 'VolumeContext';
  const input = plainInput(rawInput, { kind });
  const id = checkShape(kind, input, RECORD_FIELDS.VolumeContext.required, RECORD_FIELDS.VolumeContext.optional);
  const out = { kind };
  common(kind, input, id, out);
  out.instrument = asInstrument(input.instrument, { kind, field: 'instrument', id });
  out.numerator = sameSegment(kind, 'numerator', quantityOf(kind, 'numerator', input.numerator, id), out.instrument, id);
  out.baseline = input.baseline === null ? null : sameSegment(kind, 'baseline', quantityOf(kind, 'baseline', input.baseline, id), out.instrument, id);
  if (out.baseline !== null && (out.baseline.unit !== out.numerator.unit || out.baseline.segment !== out.numerator.segment)) {
    throw new ContractError({ kind, field: 'baseline', code: 'bucket_mismatch', problem: 'baseline unit or segment differs from the numerator', id,
      got: `${out.baseline.segment} ${out.baseline.unit}`, expected: `${out.numerator.segment} ${out.numerator.unit}`, hint: 'Compare like with like.' });
  }
  out.numeratorBucket = readBucket(kind, 'numeratorBucket', input.numeratorBucket, id);
  out.baselineBucket = readBucket(kind, 'baselineBucket', input.baselineBucket, id);
  if (out.numeratorBucket.sessionType !== out.baselineBucket.sessionType || out.numeratorBucket.elapsedMinutes !== out.baselineBucket.elapsedMinutes) {
    throw new ContractError({ kind, field: 'baselineBucket', code: 'bucket_mismatch', problem: 'baseline bucket differs from the numerator bucket', id,
      got: JSON.stringify(out.baselineBucket), expected: JSON.stringify(out.numeratorBucket),
      hint: 'A partial session must be compared with the same elapsed time in past sessions.' });
  }
  out.sessionDate = date(kind, 'sessionDate', input.sessionDate, id);
  out.baselineMethod = safeText(kind, 'baselineMethod', input.baselineMethod, id);
  out.ruleVersion = safeText(kind, 'ruleVersion', input.ruleVersion, id);
  out.coverage = coverage(kind, 'coverage', input.coverage, id);
  out.availableAt = instant(kind, 'availableAt', input.availableAt, id);
  if (parseInstant(out.availableAt) < bucketEnd(out.sessionDate, out.numeratorBucket)) {
    throw new ContractError({ kind, field: 'availableAt', code: 'availability_before_event', problem: 'available before its volume bucket ended', id,
      got: out.availableAt, expected: 'at or after the bucket end', hint: 'A bucket ratio is known only after the bucket closes.' });
  }
  return register(out);
}

/** Relative volume in tenths, half-up, computed on integers; or unavailable. */
export function volumeRatio(context) {
  assertRegistered(context, 'volumeRatio');
  if (context.kind !== 'VolumeContext') {
    throw new ContractError({ kind: 'volumeRatio', field: 'context', code: 'bad_enum', problem: 'only a VolumeContext has a volume ratio', got: context.kind, id: context.id,
      expected: 'VolumeContext', hint: 'Pass the VolumeContext record.' });
  }
  if (context.baseline === null) return { status: 'unavailable', reasonCode: 'baseline_missing' };
  if (context.baseline.value === 0) return { status: 'unavailable', reasonCode: 'baseline_zero' };
  const num = BigInt(context.numerator.value) * 20n + BigInt(context.baseline.value);
  const tenths = num / (2n * BigInt(context.baseline.value));
  return { status: 'ok', tenths: Number(tenths) };
}

export function makeInstrumentContext(rawInput) {
  const kind = 'InstrumentContext';
  const input = plainInput(rawInput, { kind });
  const id = checkShape(kind, input, RECORD_FIELDS.InstrumentContext.required, RECORD_FIELDS.InstrumentContext.optional);
  const out = { kind };
  common(kind, input, id, out);
  out.futures = asInstrument(input.futures, { kind, field: 'futures', id });
  out.stock = asInstrument(input.stock, { kind, field: 'stock', id });
  if (out.futures.segment !== 'FUT' || out.stock.segment !== 'EQ') {
    throw new ContractError({ kind, field: 'futures', code: 'bad_enum', problem: 'futures must be a FUT instrument and stock an EQ instrument', id,
      got: `${out.futures.segment} / ${out.stock.segment}`, expected: 'FUT / EQ', hint: 'Pass the named futures contract and its cash stock.' });
  }
  if (out.futures.underlying !== out.stock.symbol) {
    throw new ContractError({ kind, field: 'futures.underlying', code: 'instrument_mismatch', problem: 'futures underlying does not match the stock', id,
      got: out.futures.underlying, expected: out.stock.symbol, hint: 'Link the futures contract to its own underlying stock.' });
  }
  out.volume = quantityOf(kind, 'volume', input.volume, id);
  out.openInterest = quantityOf(kind, 'openInterest', input.openInterest, id);
  for (const field of ['volume', 'openInterest']) {
    if (out[field].segment !== 'FUT') {
      throw new UnitMismatch({ kind, field: `${field}.segment`, problem: 'futures quantities must use segment FUT', id,
        got: out[field].segment, expected: 'FUT', hint: 'Never mix cash shares into futures context.' });
    }
  }
  out.observedAt = instant(kind, 'observedAt', input.observedAt, id);
  if (istDate(parseInstant(out.observedAt)) > out.futures.expiry) {
    throw new ContractError({ kind, field: 'observedAt', code: 'time_order', problem: 'observed after the futures contract expired', id,
      got: out.observedAt, expected: `on or before ${out.futures.expiry}`, hint: 'Link the observation to the contract that was trading then.' });
  }
  out.coverage = coverage(kind, 'coverage', input.coverage, id);
  out.availableAt = instant(kind, 'availableAt', input.availableAt, id);
  availableAfter(kind, 'availableAt', out.observedAt, out.availableAt, id, 'it was observed');
  return register(out);
}

const MISSING_KINDS = RECORD_KINDS.filter((k) => !['Instrument', 'SetupCandidate', 'DailyBarSeries', 'PriceVolumeEvent', 'ComparisonDefinition', 'EventOutcome'].includes(k));
const CONNECTIONS = ['synthetic', 'observed'];

function checkProvenanceMatches(provenance, sourceConnection) {
  if (provenance !== sourceConnection) {
    throw new ContractError({ kind: 'Unavailable', field: 'provenance', code: 'bad_enum', problem: `provenance ${provenance} contradicts a ${sourceConnection} source`,
      got: provenance, expected: sourceConnection, hint: 'Leave provenance out; it follows the source connection.' });
  }
}

function buildUnavailable(missingKind, reasonCode, provenance, sourceConnection) {
  const out = { kind: 'Unavailable', missingKind, record: null, reasonCode, provenance };
  if (sourceConnection !== undefined) out.sourceConnection = sourceConnection;
  return register(out);
}

/**
 * Typed absence. Never a zero. A reason that claims the source answered (for example
 * `no_match`) needs `options.registry` showing that source connected; the connection
 * is stored on the value, so no display path can say "no match" for a disconnected source.
 */
export function unavailable(missingKind, reasonCode, options = {}) {
  const kind = 'Unavailable';
  oneOf(kind, 'missingKind', missingKind, MISSING_KINDS);
  oneOf(kind, 'reasonCode', reasonCode, REASON_CODES);
  const opts = plainInput(options, { kind: 'Unavailable.options' });
  checkShape(`${kind}.options`, opts, [], ['provenance', 'registry']);
  if (!CONNECTED_ONLY_REASONS.includes(reasonCode)) {
    return buildUnavailable(missingKind, reasonCode, oneOf(kind, 'provenance', opts.provenance ?? 'observed', PROVENANCE), undefined);
  }
  if (opts.registry === undefined) {
    throw new ContractError({ kind, field: 'options.registry', code: 'ctx_required', problem: `reason ${reasonCode} says the source answered, which needs proof it is connected`,
      got: undefined, expected: 'the source registry in use', hint: 'Pass { registry }, or use reason not_connected.' });
  }
  const sourceConnection = sourceConnectionFor(missingKind, opts.registry);
  if (!CONNECTIONS.includes(sourceConnection)) {
    throw new ContractError({ kind, field: 'reasonCode', code: 'bad_enum', problem: `the source for ${missingKind} is not connected, so it cannot report ${reasonCode}`,
      got: reasonCode, expected: 'not_connected', hint: 'Use reason not_connected until the source is connected.' });
  }
  // The answer is as synthetic or observed as the source that gave it.
  const provenance = oneOf(kind, 'provenance', opts.provenance ?? sourceConnection, PROVENANCE);
  checkProvenanceMatches(provenance, sourceConnection);
  return buildUnavailable(missingKind, reasonCode, provenance, sourceConnection);
}

// ---------------------------------------------------------------- versions

/** Chain key: corrections with a derived id name their original event. */
export function chainId(record) {
  return record.supersedesSourceEventId ?? record.sourceEventId;
}

/**
 * Reject duplicate versions within a chain. The same record seen twice (the same
 * object, or a revived copy with the same id and identical content) counts once,
 * keeping the first occurrence; two different records claiming one version throw.
 */
export function validateVersionChain(records) {
  if (!Array.isArray(records)) {
    throw new ContractError({ kind: 'validateVersionChain', field: 'records', code: 'bad_type', problem: 'versions must be a list', got: records,
      expected: 'an array of InstitutionalActivity records', hint: 'Pass every version you hold, or an empty array.' });
  }
  const unique = [];
  const seen = new Map();
  for (const record of records) {
    assertRegistered(record, 'validateVersionChain');
    if (record.kind !== 'InstitutionalActivity') {
      throw new ContractError({ kind: 'validateVersionChain', field: 'records', code: 'bad_enum', problem: 'only reported activity has source versions', got: record.kind,
        id: record.id, expected: 'InstitutionalActivity', hint: 'Pass only versions of reported activity.' });
    }
    const key = `${chainId(record)}#${record.sourceVersion}`;
    const prior = seen.get(key);
    if (prior === undefined) {
      seen.set(key, record);
      unique.push(record);
      continue;
    }
    if (prior === record || (prior.id === record.id && JSON.stringify(prior) === JSON.stringify(record))) continue;
    throw new ContractError({ kind: 'InstitutionalActivity', field: 'sourceVersion', code: 'duplicate_version', id: record.id,
      problem: 'two records claim the same version of one source event', got: `${key} (${prior.id} and ${record.id})`, expected: 'one record per version',
      hint: 'Drop the duplicate or give the correction the next version number.' });
  }
  return unique;
}

/** The version of a source event to show at `asOf`: the highest version available by then, or null. */
export function resolveAsOf(versions, sourceEventId, asOf) {
  const asOfMs = parseInstant(asOf, { kind: 'resolveAsOf', field: 'asOf' });
  let best = null;
  for (const record of validateVersionChain(versions)) {
    if (chainId(record) !== sourceEventId) continue;
    if (parseInstant(record.availableAt) > asOfMs) continue;
    if (best === null || record.sourceVersion > best.sourceVersion) best = record;
  }
  return best;
}

function versionSet(subject, related, where) {
  if (!Array.isArray(related)) {
    throw new ContractError({ kind: where, field: 'ctx.related', code: 'related_required', problem: 'reported activity needs its related versions', id: subject.id,
      got: related, expected: 'an array of all versions of this event (an empty array means none)', hint: 'Pass every version you hold for this source event.' });
  }
  for (const record of related) {
    assertRegistered(record, where);
    if (record.kind !== 'InstitutionalActivity' || chainId(record) !== chainId(subject) || instrumentKey(record.instrument) !== instrumentKey(subject.instrument)) {
      throw new ContractError({ kind: where, field: 'ctx.related', code: 'mismatched_event', problem: 'a related version belongs to a different source event', id: subject.id,
        got: record.kind === 'InstitutionalActivity' ? `${instrumentKey(record.instrument)} ${chainId(record)}` : record.kind,
        expected: `${instrumentKey(subject.instrument)} ${chainId(subject)}`, hint: 'Pass only versions of the same event on the same stock.' });
    }
  }
  return validateVersionChain([subject, ...related]);
}

// ---------------------------------------------------------------- levels

const tickScaleOn = (instrument, onDate) => tickSizeOn(instrument, onDate).scale;

/**
 * The single typed level a record contributes.
 * @param {object} record
 * @param {{ selector?: { side: 'bid' | 'ask', index: number } }} [ctx]
 */
export function primaryLevel(record, ctx) {
  assertRegistered(record, 'primaryLevel');
  const c = readCtx('primaryLevel', ctx);
  const base = { recordId: record.id, recordKind: record.kind };
  if (record.kind === 'LiquiditySnapshot') {
    const sel = requireSelector(record, c.selector, 'primaryLevel', { needIndex: true });
    const levels = sel.side === 'bid' ? record.bids : record.asks;
    const level = levels[sel.index];
    if (level === undefined) {
      throw new NotALevel({ kind: 'primaryLevel', field: 'ctx.selector.index', id: record.id, problem: 'selector index is out of range',
        got: sel.index, expected: `0-${levels.length - 1}`, hint: 'Pick an existing level on that side.' });
    }
    const onDate = istDate(parseInstant(record.exchangeTime));
    return register({ ...base, low: level.price, high: level.price, isRange: false, semantics: 'book', liveness: 'observation',
      observedAt: record.exchangeTime, ruleVersion: null, displayScale: Math.max(level.price.scale, tickScaleOn(record.instrument, onDate)) });
  }
  if (c.selector !== undefined) {
    throw new ContractError({ kind: 'primaryLevel', field: 'ctx.selector', code: 'unknown_ctx_key', id: record.id,
      problem: 'only order-book snapshots take a selector', got: c.selector, expected: 'no selector', hint: 'Remove the selector.' });
  }
  if (record.kind === 'ChartZone') {
    const onDate = istDate(parseInstant(record.confirmedAt));
    const tickScale = tickScaleOn(record.instrument, onDate);
    return register({ ...base, low: record.low, high: record.high, isRange: true, semantics: 'zone', liveness: 'estimated',
      observedAt: record.confirmedAt, ruleVersion: record.ruleVersion, displayScale: Math.max(record.low.scale, record.high.scale, tickScale) });
  }
  if (record.kind === 'InstitutionalActivity' && record.price !== undefined) {
    return register({ ...base, low: record.price, high: record.price, isRange: false, semantics: record.priceSemantics, liveness: 'historical',
      observedAt: record.eventDate, ruleVersion: null, displayScale: record.price.scale });
  }
  throw new NotALevel({ kind: 'primaryLevel', field: 'record', id: record.id, problem: `${record.kind} has no single price level`,
    got: record.kind, expected: 'LiquiditySnapshot, ChartZone or a priced InstitutionalActivity', hint: 'Use a record that carries a price.' });
}

/** True only for a level taken from an observed order-book snapshot. */
export function isActiveBookLevel(level) {
  assertRegistered(level, 'isActiveBookLevel');
  return level.recordKind === 'LiquiditySnapshot' && level.semantics === 'book';
}

export function requireSelector(record, selector, where, { needIndex }) {
  if (selector === undefined) {
    throw new ContractError({ kind: where, field: 'ctx.selector', code: 'selector_required', id: record.id,
      problem: 'an order-book snapshot needs a side (and level) selector', got: undefined,
      expected: '{ side: "bid" | "ask", index }', hint: 'Choose the side and level to show; the choice rule belongs to slice 5.' });
  }
  checkShape(`${where}.selector`, selector, ['side'], ['index'], record.id);
  oneOf(where, 'ctx.selector.side', selector.side, ['bid', 'ask'], record.id);
  if (needIndex && selector.index === undefined) {
    throw new ContractError({ kind: where, field: 'ctx.selector.index', code: 'selector_required', id: record.id,
      problem: 'a level index is required', got: undefined, expected: 'an integer index into the side', hint: 'Add index to the selector.' });
  }
  if (selector.index !== undefined) safeInt(where, 'ctx.selector.index', selector.index, record.id, { min: 0 });
  return selector;
}

// ---------------------------------------------------------------- state

const STATE_RULES = [
  function unavailableRule(s, env) {
    if (s.kind === 'Unavailable') return { state: 'unavailable', reason: { code: s.reasonCode } };
    if (parseInstant(availabilityTime(s)) > env.asOfMs) return { state: 'unavailable', reason: { code: 'not_yet_available' } };
    if (s.kind === 'VolumeContext' && s.baseline === null) return { state: 'unavailable', reason: { code: 'baseline_missing' } };
    if (s.kind === 'VolumeContext' && s.baseline.value === 0) return { state: 'unavailable', reason: { code: 'baseline_zero' } };
    if (s.kind === 'InstitutionalActivity' && env.latest && env.latest.status === 'withdrawn') return { state: 'unavailable', reason: { code: 'withdrawn' } };
    if (s.kind === 'InstrumentContext' && istDate(env.asOfMs) > s.futures.expiry) return { state: 'unavailable', reason: { code: 'contract_expired' } };
    return null;
  },
  function supersededRule(s, env) {
    if (s.kind === 'InstitutionalActivity' && env.latest && env.latest.sourceVersion > s.sourceVersion) {
      return { state: 'superseded', reason: { code: 'superseded', supersedingVersion: env.latest.sourceVersion } };
    }
    return null;
  },
  function expiredRule(s, env) {
    if (s.kind !== 'ChartZone') return null;
    const ends = [];
    if (s.invalidatedAt !== undefined && parseInstant(s.invalidatedAt) <= env.asOfMs) ends.push({ code: 'invalidated', at: s.invalidatedAt });
    if (s.expiresAt !== undefined && parseInstant(s.expiresAt) <= env.asOfMs) ends.push({ code: 'expired', at: s.expiresAt });
    if (ends.length === 0) return null;
    ends.sort((a, b) => parseInstant(a.at) - parseInstant(b.at));
    return { state: 'expired', reason: { code: ends[0].code, at: ends[0].at } };
  },
  function staleRule(s, env) {
    const p = env.policy;
    const age = (time) => env.asOfMs - parseInstant(time);
    if (s.kind === 'LiquiditySnapshot' && s.sessionPhase === 'closed') return { state: 'stale', reason: { code: 'market_closed' } };
    if (s.kind === 'LiquiditySnapshot' && age(s.exchangeTime) > p.maxDepthAgeMs) return { state: 'stale', reason: { code: 'stale' } };
    if (s.kind === 'Quote' && age(s.exchangeTime) > p.maxQuoteAgeMs) return { state: 'stale', reason: { code: 'stale' } };
    if (s.kind === 'InstrumentContext' && age(s.observedAt) > p.maxFuturesAgeMs) return { state: 'stale', reason: { code: 'stale' } };
    if (s.kind === 'VolumeContext') {
      if (p.latestSessionDate === undefined) {
        throw new ContractError({ kind: 'evidenceState', field: 'ctx.policy.latestSessionDate', code: 'ctx_required', id: s.id,
          problem: 'volume context needs the latest completed session date', got: undefined, expected: 'YYYY-MM-DD',
          hint: 'No trading-calendar source is connected; pass latestSessionDate in the policy.' });
      }
      // A session before the latest completed one is stale. An intraday bucket is stale once it is older
      // than the limit, on any day; a full-session bucket for the latest session never ages out.
      if (s.sessionDate < p.latestSessionDate) return { state: 'stale', reason: { code: 'stale' } };
      if (s.numeratorBucket.elapsedMinutes !== null && env.asOfMs - bucketEnd(s.sessionDate, s.numeratorBucket) > p.maxVolumeContextAgeMs) {
        return { state: 'stale', reason: { code: 'stale' } };
      }
    }
    if (s.kind === 'HistoricalMatchSet') {
      const hit = matchSetStaleReason(s, p);
      if (hit) return { state: 'stale', reason: hit };
    }
    return null;
  },
  function partialRule(s, env) {
    if (s.kind === 'LiquiditySnapshot') {
      const sides = (env.side ? [env.side] : ['bid', 'ask']).filter((side) => s.coverage[side].truncated);
      if (sides.length > 0) return { state: 'partial', reason: { code: 'truncated', sides: Object.freeze(sides) } };
    }
    if ((s.kind === 'InstrumentContext' || s.kind === 'VolumeContext') && s.coverage.observed < s.coverage.expected) return { state: 'partial', reason: { code: 'below_expected' } };
    if (s.kind === 'VolumeProfile' && s.coveredQuantity.value < s.totalQuantity.value) return { state: 'partial', reason: { code: 'covered_below_total' } };
    if (s.kind === 'HistoricalMatchSet') {
      const hit = matchSetPartialReason(s);
      if (hit) return { state: 'partial', reason: hit };
    }
    return null;
  },
  function historicalRule(s) {
    if (s.kind === 'InstitutionalActivity') return { state: 'historical', reason: { code: 'reported_history' } };
    if (s.kind === 'VolumeProfile') return { state: 'historical', reason: { code: 'profile_window' } };
    if (s.kind === 'HistoricalMatchSet') return { state: 'historical', reason: { code: MATCH_SET_HISTORICAL_REASON } };
    return null;
  },
];

const STATE_RESULTS = new WeakMap();

/** Throw unless `result` is the evidenceState() result for this very subject. */
export function assertStateResult(result, subject, where) {
  if (typeof result !== 'object' || result === null || STATE_RESULTS.get(result) !== subject) {
    throw new ContractError({ kind: where, field: 'stateResult', code: 'bad_enum', problem: 'not the evidenceState() result for this subject', id: subject.id,
      got: result, expected: 'the object evidenceState(subject, ctx) returned', hint: 'Compute the state for the same subject you display.' });
  }
}

/**
 * Current state of a record or Unavailable value at ctx.asOf.
 * Precedence: unavailable > superseded > expired > stale > partial > historical > current.
 * For a LiquiditySnapshot, ctx.selector limits the partial check to the selected side.
 * @param {object} subject
 * @param {{ asOf: string, policy: object, related?: object[], selector?: object }} ctx
 */
export function evidenceState(subject, ctx) {
  assertRegistered(subject, 'evidenceState');
  if (!DISPLAY_KINDS.includes(subject.kind)) {
    throw new ContractError({ kind: 'evidenceState', field: 'subject', code: 'not_display_kind', id: subject.id,
      problem: `${subject.kind} has no evidence state`, got: subject.kind, expected: 'an evidence record or Unavailable value', hint: 'Ask for the state of its evidence instead.' });
  }
  const c = readCtx('evidenceState', ctx, ['asOf', 'policy']);
  const env = { asOfMs: parseInstant(c.asOf), policy: c.policy, latest: null, side: null };
  if (c.selector !== undefined) {
    if (subject.kind !== 'LiquiditySnapshot') {
      throw new ContractError({ kind: 'evidenceState', field: 'ctx.selector', code: 'unknown_ctx_key', problem: 'a selector applies only to an order-book snapshot',
        got: subject.kind, id: subject.id, expected: 'no selector', hint: 'Remove the selector.' });
    }
    env.side = requireSelector(subject, c.selector, 'evidenceState', { needIndex: false }).side;
  }
  if (subject.kind === 'InstitutionalActivity') {
    const versions = versionSet(subject, c.related, 'evidenceState');
    env.latest = resolveAsOf(versions, chainId(subject), c.asOf);
  }
  let result = { state: 'current', reason: { code: null } };
  for (const rule of STATE_RULES) {
    const hit = rule(subject, env);
    if (hit) { result = hit; break; }
  }
  const out = Object.freeze({ state: result.state, reason: Object.freeze(result.reason), demo: subject.provenance === 'synthetic' });
  STATE_RESULTS.set(out, subject);
  return out;
}

// ---------------------------------------------------------------- setup candidates

function sameInstrument(a, b) {
  return instrumentKey(a) === instrumentKey(b);
}

function evidenceInstrument(record) {
  return record.kind === 'InstrumentContext' ? record.stock : record.instrument;
}

/**
 * A fixture-only setup: one primary level from its own evidence, no gate or ranking logic.
 * Evidence and related versions must be records built by constructors (reviveRecord
 * rebuilds them from JSON). A reported record is judged by its latest version at asOf,
 * found among both the evidence and the related versions.
 */
export function makeSetupCandidate(rawInput) {
  const kind = 'SetupCandidate';
  const input = plainInput(rawInput, { kind });
  const id = checkShape(kind, input, RECORD_FIELDS.SetupCandidate.required, RECORD_FIELDS.SetupCandidate.optional);
  const out = { kind, id: safeText(kind, 'id', input.id, id) };
  out.sourceId = safeText(kind, 'sourceId', input.sourceId, id);
  out.instrument = asInstrument(input.instrument, { kind, field: 'instrument', id });
  out.direction = oneOf(kind, 'direction', input.direction, ['buying', 'selling'], id);
  out.asOf = instant(kind, 'asOf', input.asOf, id);
  out.ruleVersion = safeText(kind, 'ruleVersion', input.ruleVersion, id);
  if (!Array.isArray(input.reasonCodes) || input.reasonCodes.length === 0) {
    throw new ContractError({ kind, field: 'reasonCodes', code: 'bad_type', problem: 'reason codes must be a non-empty list', got: input.reasonCodes, id,
      expected: CANDIDATE_REASON_CODES.join(' | '), hint: 'Give at least one placeholder reason code.' });
  }
  out.reasonCodes = input.reasonCodes.map((code, i) => oneOf(kind, `reasonCodes[${i}]`, code, CANDIDATE_REASON_CODES, id));
  if (!Array.isArray(input.evidence) || input.evidence.length === 0) {
    throw new ContractError({ kind, field: 'evidence', code: 'bad_type', problem: 'evidence must be a non-empty list', got: input.evidence, id,
      expected: 'records', hint: 'Include the record that supplies the primary level.' });
  }
  const requireRecord = (value, field) => {
    if (!isRegistered(value)) {
      throw new ContractError({ kind, field, code: 'unvalidated_record', problem: 'entry was not built by a constructor', got: value, id,
        expected: 'a record from make<Kind>() or reviveRecord()', hint: 'Rebuild JSON input with reviveRecord().' });
    }
    return value;
  };
  out.evidence = input.evidence.map((e, i) => requireRecord(e, `evidence[${i}]`));
  if (!Array.isArray(input.related)) {
    throw new ContractError({ kind, field: 'related', code: 'related_required', problem: 'related versions must be a list', got: input.related, id,
      expected: 'an array (empty when there are no corrections)', hint: 'Pass every version of each reported event in the evidence.' });
  }
  out.related = input.related.map((r, i) => {
    requireRecord(r, `related[${i}]`);
    if (r.kind !== 'InstitutionalActivity') {
      throw new ContractError({ kind, field: `related[${i}]`, code: 'bad_enum', problem: 'related holds versions of reported activity only', got: r.kind, id,
        expected: 'InstitutionalActivity', hint: 'Put other records in evidence.' });
    }
    if (!sameInstrument(r.instrument, out.instrument)) {
      throw new ContractError({ kind, field: `related[${i}]`, code: 'instrument_mismatch', problem: 'a related version belongs to a different instrument', id,
        got: `${r.id}: ${instrumentKey(r.instrument)}`, expected: instrumentKey(out.instrument), hint: 'Keep each setup to one stock.' });
    }
    return r;
  });
  const asOfMs = parseInstant(out.asOf);
  for (const e of out.evidence) {
    if (e.kind === 'Unavailable') continue;
    // An allow-list (decision D26): instruments, setups, history inputs and comparison values are not evidence.
    if (!DISPLAY_KINDS.includes(e.kind)) {
      throw new ContractError({ kind, field: 'evidence', code: 'bad_enum', problem: `${e.kind} is not evidence`, got: e.kind, id,
        expected: 'evidence records', hint: 'Remove it from the evidence list.' });
    }
    if (!sameInstrument(evidenceInstrument(e), out.instrument)) {
      throw new ContractError({ kind, field: 'evidence', code: 'instrument_mismatch', problem: 'evidence belongs to a different instrument', id,
        got: `${e.id}: ${instrumentKey(evidenceInstrument(e))}`, expected: instrumentKey(out.instrument), hint: 'Keep each setup to one stock.' });
    }
    if (parseInstant(availabilityTime(e)) > asOfMs) {
      throw new ContractError({ kind, field: 'evidence', code: 'not_known_at_asof', problem: 'evidence was not yet available', id,
        got: `${e.id} available ${availabilityTime(e)}`, expected: `at or before ${out.asOf}`, hint: 'Drop evidence from the future.' });
    }
  }
  // Every version of a reported event the setup holds, from evidence and related alike.
  const versionsOf = (report) => validateVersionChain([
    report,
    ...out.evidence.filter((e) => e.kind === 'InstitutionalActivity' && chainId(e) === chainId(report)),
    ...out.related.filter((r) => chainId(r) === chainId(report)),
  ]);
  checkShape(`${kind}.primary`, input.primary, ['recordId'], ['selector'], id);
  const selector = input.primary.selector;
  const primary = out.evidence.find((e) => e.id === input.primary.recordId && e.kind !== 'Unavailable');
  if (primary === undefined) {
    throw new ContractError({ kind, field: 'primary.recordId', code: 'invalid_primary', problem: 'primary record is not among the evidence', id,
      got: input.primary.recordId, expected: `one of ${out.evidence.map((e) => e.id).filter(Boolean).slice(0, 5).join(', ')}${out.evidence.length > 5 ? ', …' : ''}`,
      hint: 'Point at one of the evidence records.' });
  }
  const directionOf = (e) => {
    if (e.kind === 'ChartZone') return e.direction === 'bullish' ? 'buying' : 'selling';
    if (e.kind === 'InstitutionalActivity') {
      // Judge a report by its latest version at asOf; a withdrawn report points nowhere.
      const latest = resolveAsOf(versionsOf(e), chainId(e), out.asOf) ?? e;
      if (latest.status === 'withdrawn' || latest.side === null) return null;
      return latest.side === 'buy' ? 'buying' : 'selling';
    }
    if (e.kind === 'LiquiditySnapshot' && e === primary) {
      const side = selector?.side;
      return side === 'bid' ? 'buying' : side === 'ask' ? 'selling' : null;
    }
    return null;
  };
  for (const e of out.evidence) {
    if (e.kind === 'Unavailable') continue;
    const d = directionOf(e);
    if (d !== null && d !== out.direction) {
      throw new ContractError({ kind, field: 'evidence', code: 'direction_mismatch', problem: 'evidence points the opposite way to the setup', id,
        got: `${e.id}: ${d}`, expected: out.direction, hint: 'A buying setup takes bid-side orders, reported buys and bullish zones.' });
    }
  }
  if (primary.kind === 'InstitutionalActivity') {
    if (primary.side === null || primary.price === undefined) {
      throw new ContractError({ kind, field: 'primary', code: 'invalid_primary', problem: 'a reported primary level needs a side and a price', id,
        got: primary.id, expected: 'a reported buy or sell with a price', hint: 'Use another record as the primary level.' });
    }
    const state = evidenceState(primary, { asOf: out.asOf, policy: PROPOSED_POLICY, related: versionsOf(primary) });
    if (state.state === 'superseded' || state.state === 'unavailable') {
      throw new ContractError({ kind, field: 'primary', code: 'invalid_primary', problem: `the reported primary record is ${state.state} at the as-of time`, id,
        got: `${primary.id}: ${state.reason.code}`, expected: 'the current version of the report', hint: 'Use the latest version, or drop a withdrawn report.' });
    }
  }
  out.primary = { recordId: primary.id };
  if (selector !== undefined) out.primary.selector = selector;
  out.primaryLevel = primaryLevel(primary, selector === undefined ? {} : { selector });
  const anySynthetic = [...out.evidence, out.instrument].some((e) => e.provenance === 'synthetic');
  out.provenance = anySynthetic ? 'synthetic' : 'observed';
  if (input.provenance !== undefined && input.provenance !== out.provenance) {
    throw new ContractError({ kind, field: 'provenance', code: 'bad_enum', problem: 'provenance must reflect the evidence', id,
      got: input.provenance, expected: out.provenance, hint: 'A setup built from synthetic evidence is synthetic.' });
  }
  const ref = sourceRef(kind, input.sourceRef, id);
  if (ref) out.sourceRef = ref;
  return register(out);
}

// ---------------------------------------------------------------- round trip

const CONSTRUCTORS = Object.freeze({
  Instrument: makeInstrument,
  Quote: makeQuote,
  ChartZone: makeChartZone,
  LiquiditySnapshot: makeLiquiditySnapshot,
  InstitutionalActivity: makeInstitutionalActivity,
  VolumeContext: makeVolumeContext,
  VolumeProfile: makeVolumeProfile,
  InstrumentContext: makeInstrumentContext,
  SetupCandidate: makeSetupCandidate,
  DailyBarSeries: makeDailyBarSeries,
  PriceVolumeEvent: makePriceVolumeEvent,
  ComparisonDefinition: makeComparisonDefinition,
  HistoricalMatchSet: makeHistoricalMatchSet,
  EventOutcome: makeEventOutcome,
});

function toPlain(value) {
  if (Array.isArray(value)) return value.map(toPlain);
  if (typeof value === 'object' && value !== null) {
    const out = {};
    for (const key of Object.keys(value)) out[key] = toPlain(value[key]);
    return out;
  }
  return value;
}

/**
 * A plain input object the matching constructor accepts unchanged. For a
 * SetupCandidate, `evidence` and `related` keep the original records, because
 * makeSetupCandidate accepts only constructed records; JSON.stringify of the
 * result is still plain data that reviveRecord rebuilds.
 */
export function recordToInput(record) {
  assertRegistered(record, 'recordToInput');
  const plain = toPlain(record);
  if (record.kind === 'SetupCandidate') {
    delete plain.primaryLevel;
    plain.evidence = [...record.evidence];
    plain.related = [...record.related];
  }
  if (record.kind === 'Unavailable') delete plain.record;
  return plain;
}

function reviveUnavailable(data) {
  const kind = 'Unavailable';
  checkShape(kind, data, ['missingKind', 'reasonCode', 'provenance'], ['record', 'sourceConnection']);
  oneOf(kind, 'missingKind', data.missingKind, MISSING_KINDS);
  oneOf(kind, 'reasonCode', data.reasonCode, REASON_CODES);
  oneOf(kind, 'provenance', data.provenance, PROVENANCE);
  if (data.record !== undefined) oneOf(kind, 'record', data.record, [null]);
  if (CONNECTED_ONLY_REASONS.includes(data.reasonCode)) {
    oneOf(kind, 'sourceConnection', data.sourceConnection, CONNECTIONS);
    checkProvenanceMatches(data.provenance, data.sourceConnection);
  } else if (data.sourceConnection !== undefined) {
    throw new ContractError({ kind, field: 'sourceConnection', code: 'unknown_field', problem: 'only a reason that says the source answered records its connection',
      got: data.sourceConnection, expected: 'no sourceConnection', hint: 'Drop the field.' });
  }
  return buildUnavailable(data.missingKind, data.reasonCode, data.provenance, data.sourceConnection);
}

function reviveNested(list, field, allowed, setupId) {
  if (!Array.isArray(list)) return list;
  return list.map((entry, i) => {
    if (isRegistered(entry)) return entry;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new ContractError({ kind: 'SetupCandidate', field: `${field}[${i}]`, code: 'bad_type', problem: 'a nested record must be an object', got: entry, id: setupId,
        expected: 'a plain record object with kind', hint: 'Nest records as objects, not as JSON strings.' });
    }
    if (!allowed(entry.kind)) {
      throw new ContractError({ kind: 'SetupCandidate', field: `${field}[${i}]`, code: 'bad_enum', problem: `this kind cannot appear in ${field}`, got: entry.kind, id: setupId,
        expected: field === 'related' ? 'InstitutionalActivity' : 'an evidence record or Unavailable value', hint: 'Remove the entry.' });
    }
    return reviveRecord(entry);
  });
}

/** Rebuild a record from plain or JSON data by running its constructor. */
export function reviveRecord(json) {
  let data = json;
  if (typeof json === 'string') {
    try { data = JSON.parse(json); } catch {
      throw new ContractError({ kind: 'reviveRecord', field: 'input', code: 'bad_type', problem: 'input is not valid JSON', got: json,
        expected: 'JSON.stringify(record)', hint: 'Pass the output of recordToInput() or JSON.stringify(record).' });
    }
  }
  // A registered record is frozen; revive a plain copy so it is rebuilt like any JSON input.
  data = isRegistered(data) ? toPlain(data) : plainInput(data, { kind: 'reviveRecord' });
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new ContractError({ kind: 'reviveRecord', field: 'input', code: 'bad_type', problem: 'input is not an object', got: data,
      expected: 'a plain record object with kind', hint: 'Pass the output of recordToInput() or JSON.stringify(record).' });
  }
  if (data.kind === 'Unavailable') return reviveUnavailable(data);
  if (typeof data.kind !== 'string' || !Object.hasOwn(CONSTRUCTORS, data.kind)) {
    throw new ContractError({ kind: 'reviveRecord', field: 'kind', code: 'bad_enum', problem: 'unknown record kind', got: data.kind,
      expected: Object.keys(CONSTRUCTORS).join(' | '), hint: 'Check the kind field.' });
  }
  if (data.kind === 'SetupCandidate') {
    delete data.primaryLevel;
    const setupId = typeof data.id === 'string' ? data.id : undefined;
    data.evidence = reviveNested(data.evidence, 'evidence', (k) => DISPLAY_KINDS.includes(k), setupId);
    data.related = reviveNested(data.related, 'related', (k) => k === 'InstitutionalActivity', setupId);
  }
  return CONSTRUCTORS[data.kind](data);
}

/** Exported for tests and adapters that need the IST session window. */
export function sessionBounds(sessionDate) {
  return {
    start: istInstant(sessionDate, SESSION.startHour, SESSION.startMinute),
    end: istInstant(sessionDate, SESSION.endHour, SESSION.endMinute),
  };
}

export { istParts };
