// Per-session price and volume features of one stock, computed with exact integer
// arithmetic from final daily bars and nothing later than the session itself.
// A PriceVolumeEvent keeps its inputs, and its constructor recomputes every
// derived number, so a stored event cannot disagree with its own closes.
import { ContractError, UnitMismatch } from './errors.js';
import { register, isRegistered } from './registry.js';
import { toPrice } from './price.js';
import { makeQuantity } from './quantity.js';
import { parseInstant } from './time.js';
import { asInstrument, instrumentKey } from './instrument.js';
import { checkShape, safeText, oneOf, instant, date, safeInt, sourceRef, keyPart } from './validate.js';
import { HISTORY_RECORD_FIELDS, FEATURE_REASON_CODES } from './history-codes.js';
import { ratioPpm, divRoundHalfAway, isqrt, historyInput, readArgs, assertKind, fingerprint, dateIndex, intIn } from './exact.js';
import { barFinalAt, barSeriesFingerprint, usableBars } from './bars.js';
import { confirmedShortIndexes } from './calendar.js';
import { asComparisonDefinition } from './comparison-definition.js';

const KIND = 'PriceVolumeEvent';
const PROVENANCE = ['synthetic', 'observed'];
const ANY = Number.MAX_SAFE_INTEGER;

export const DIRECTIONS = Object.freeze(['up', 'down', 'flat']);
export const VOLUME_REGIMES = Object.freeze(['high', 'low', 'ordinary']);
export const TREND_CATEGORIES = Object.freeze(['up', 'down', 'sideways']);

/** up at or above +flatBandPpm, down at or below -flatBandPpm, else flat. */
export function directionOf(returnPpm, definition) {
  if (returnPpm >= definition.flatBandPpm) return 'up';
  if (returnPpm <= -definition.flatBandPpm) return 'down';
  return 'flat';
}

/** high at or above highAtLeastHundredths, low at or below lowAtMostHundredths, else ordinary. */
export function regimeOf(rvHundredths, definition) {
  if (rvHundredths >= definition.volume.highAtLeastHundredths) return 'high';
  if (rvHundredths <= definition.volume.lowAtMostHundredths) return 'low';
  return 'ordinary';
}

/** up at or above +bandHundredths, down at or below -bandHundredths, else sideways. */
export function trendCategoryOf(hundredths, definition) {
  if (hundredths >= definition.trend.bandHundredths) return 'up';
  if (hundredths <= -definition.trend.bandHundredths) return 'down';
  return 'sideways';
}

/**
 * Calendar positions of the `count` valid baseline sessions before position k, newest first:
 * a bar with volume, not a confirmed short session, within `span` positions. Null when fewer exist.
 */
export function baselineSessions(barAt, k, confirmed, span, count) {
  const taken = [];
  for (let j = k - 1; j >= Math.max(0, k - span) && taken.length < count; j--) {
    if (barAt[j] === null || barAt[j].volume === 0 || confirmed.has(j)) continue;
    taken.push(j);
  }
  return taken.length < count ? null : taken;
}

/** floor((400V + M2) / (2 M2)): full-session volume over the baseline median, in hundredths. */
export function volumeRatioHundredths(volume, m2) {
  return Number((400n * BigInt(volume) + BigInt(m2)) / (2n * BigInt(m2)));
}

/**
 * Sample standard deviation of n daily returns (ppm), and the standard deviation of a
 * `trendSessions`-session move: N = n·Σr² − (Σr)², sigma = isqrt(N div n(n−1)),
 * trendScale = isqrt(N·T div n(n−1)).
 */
export function volatilityStats(returns, trendSessions) {
  const n = BigInt(returns.length);
  let sum = 0n;
  let squares = 0n;
  for (const r of returns) {
    sum += BigInt(r);
    squares += BigInt(r) * BigInt(r);
  }
  const N = n * squares - sum * sum;
  const denominator = n * (n - 1n);
  return { sigmaPpm: Number(isqrt(N / denominator)), trendScalePpm: Number(isqrt((N * BigInt(trendSessions)) / denominator)) };
}

function fail(field, problem, got, id, expected) {
  return new ContractError({ kind: KIND, field, code: 'feature_invalid', problem, got, id, expected,
    hint: 'Recompute the features with buildPriceVolumeEvents(); never edit them by hand.' });
}

function readObservation(obs, sessionDate, id) {
  checkShape(`${KIND}.observation`, obs, ['close', 'previousClose', 'previousSessionDate', 'volume'], [], id);
  const out = { close: toPrice(obs.close, { kind: KIND, field: 'observation.close', id }) };
  if ((obs.previousClose === null) !== (obs.previousSessionDate === null)) {
    throw new ContractError({ kind: KIND, field: 'observation.previousClose', code: 'bad_type', problem: 'the previous close and its date go together', id,
      got: `${obs.previousClose === null ? 'null' : 'a close'} / ${obs.previousSessionDate}`, expected: 'both set or both null',
      hint: 'Give the previous session date with its close.' });
  }
  out.previousClose = obs.previousClose === null ? null : toPrice(obs.previousClose, { kind: KIND, field: 'observation.previousClose', id });
  out.previousSessionDate = obs.previousSessionDate === null ? null : date(KIND, 'observation.previousSessionDate', obs.previousSessionDate, id);
  if (out.previousSessionDate !== null && out.previousSessionDate >= sessionDate) {
    throw new ContractError({ kind: KIND, field: 'observation.previousSessionDate', code: 'time_order', problem: 'the previous session is not before the session', id,
      got: out.previousSessionDate, expected: `before ${sessionDate}`, hint: 'Take the previous close from the session before.' });
  }
  const volume = makeQuantity(obs.volume, { kind: KIND, field: 'observation.volume', id });
  if (volume.segment !== 'EQ' || volume.unit !== 'shares') {
    throw new UnitMismatch({ kind: KIND, field: 'observation.volume', id, problem: 'full-session volume of a cash stock is in EQ shares',
      got: `${volume.segment} ${volume.unit}`, expected: 'EQ shares', hint: 'Keep futures volume out of daily features.' });
  }
  out.volume = volume;
  return out;
}

function readTrend(trend, id) {
  if (trend === null) return null;
  checkShape(`${KIND}.features.trend`, trend, ['returnPpm', 'hundredths', 'category'], [], id);
  const out = {
    returnPpm: intIn(KIND, 'features.trend.returnPpm', trend.returnPpm, -ANY, ANY, id),
    hundredths: intIn(KIND, 'features.trend.hundredths', trend.hundredths, -ANY, ANY, id),
    category: oneOf(KIND, 'features.trend.category', trend.category, TREND_CATEGORIES, id),
  };
  if ((out.category === 'up' && out.hundredths <= 0) || (out.category === 'down' && out.hundredths >= 0) || Math.sign(out.hundredths) * Math.sign(out.returnPpm) < 0) {
    throw fail('features.trend', 'the trend category or sign disagrees with its move', `${out.category} ${out.hundredths} ${out.returnPpm}`, id, 'matching signs');
  }
  return out;
}

function readFeatures(f, obs, sessionDate, id) {
  if (typeof f !== 'object' || f === null || Array.isArray(f)) checkShape(`${KIND}.features`, f, ['status'], [], id);
  const status = oneOf(KIND, 'features.status', f.status, ['ok', 'unavailable'], id);
  if (status === 'unavailable') {
    checkShape(`${KIND}.features`, f, ['status', 'reasonCode'], [], id);
    const reasonCode = oneOf(KIND, 'features.reasonCode', f.reasonCode, FEATURE_REASON_CODES, id);
    if (reasonCode === 'prior_close_missing' && obs.previousClose !== null) {
      throw fail('features.reasonCode', 'the previous close is present', reasonCode, id, 'prior_close_missing only without a previous close');
    }
    return { status, reasonCode };
  }
  checkShape(`${KIND}.features`, f, ['status', 'returnPpm', 'direction', 'sigmaPpm', 'zHundredths', 'baseline', 'rvHundredths', 'volumeRegime', 'trend'], [], id);
  if (obs.previousClose === null) throw fail('features.status', 'features need the previous close', status, id, 'unavailable with prior_close_missing');
  const out = { status };
  out.returnPpm = intIn(KIND, 'features.returnPpm', f.returnPpm, -ANY, ANY, id);
  const expectedReturn = ratioPpm(obs.previousClose, obs.close);
  if (out.returnPpm !== expectedReturn) throw fail('features.returnPpm', 'the return disagrees with the closes', out.returnPpm, id, String(expectedReturn));
  out.direction = oneOf(KIND, 'features.direction', f.direction, DIRECTIONS, id);
  if ((out.direction === 'up' && out.returnPpm <= 0) || (out.direction === 'down' && out.returnPpm >= 0)) {
    throw fail('features.direction', 'the direction disagrees with the sign of the return', `${out.direction} ${out.returnPpm}`, id, 'up for a rise, down for a fall');
  }
  out.sigmaPpm = intIn(KIND, 'features.sigmaPpm', f.sigmaPpm, 1, ANY, id);
  out.zHundredths = intIn(KIND, 'features.zHundredths', f.zHundredths, -ANY, ANY, id);
  const expectedZ = divRoundHalfAway(100 * out.returnPpm, out.sigmaPpm);
  if (out.zHundredths !== expectedZ) throw fail('features.zHundredths', 'the move size disagrees with the return and sigma', out.zHundredths, id, String(expectedZ));
  const b = f.baseline;
  checkShape(`${KIND}.features.baseline`, b, ['sessions', 'from', 'to', 'lowerMiddle', 'upperMiddle'], [], id);
  out.baseline = {
    sessions: intIn(KIND, 'features.baseline.sessions', b.sessions, 1, ANY, id),
    from: date(KIND, 'features.baseline.from', b.from, id),
    to: date(KIND, 'features.baseline.to', b.to, id),
    lowerMiddle: safeInt(KIND, 'features.baseline.lowerMiddle', b.lowerMiddle, id, { min: 0 }),
    upperMiddle: safeInt(KIND, 'features.baseline.upperMiddle', b.upperMiddle, id, { min: 0 }),
  };
  if (out.baseline.from > out.baseline.to || out.baseline.to >= sessionDate) {
    throw fail('features.baseline', 'the baseline is not entirely before the session', `${out.baseline.from}..${out.baseline.to}`, id, `ending before ${sessionDate}`);
  }
  const m2 = out.baseline.lowerMiddle + out.baseline.upperMiddle;
  if (out.baseline.lowerMiddle > out.baseline.upperMiddle || m2 <= 0 || !Number.isSafeInteger(m2)) {
    throw fail('features.baseline', 'the baseline middles are not ordered and positive', `${out.baseline.lowerMiddle}/${out.baseline.upperMiddle}`, id, '0 <= lower <= upper, sum > 0');
  }
  out.rvHundredths = safeInt(KIND, 'features.rvHundredths', f.rvHundredths, id, { min: 0 });
  const expectedRv = volumeRatioHundredths(obs.volume.value, m2);
  if (out.rvHundredths !== expectedRv) throw fail('features.rvHundredths', 'the volume ratio disagrees with the volume and baseline', out.rvHundredths, id, String(expectedRv));
  out.volumeRegime = oneOf(KIND, 'features.volumeRegime', f.volumeRegime, VOLUME_REGIMES, id);
  if ((out.volumeRegime === 'high' && out.rvHundredths <= 100) || (out.volumeRegime === 'low' && out.rvHundredths >= 100)) {
    throw fail('features.volumeRegime', 'the volume regime disagrees with the volume ratio', `${out.volumeRegime} ${out.rvHundredths}`, id, 'high above 1.00×, low below');
  }
  out.trend = readTrend(f.trend, id);
  return out;
}

/**
 * One session of one stock: its close, previous close and volume, and the features
 * computed from them, or the reason there are none.
 */
export function makePriceVolumeEvent(rawInput) {
  const { record, input } = historyInput(rawInput, KIND);
  if (record) return record;
  const F = HISTORY_RECORD_FIELDS.PriceVolumeEvent;
  const id = checkShape(KIND, input, F.required, F.optional);
  const out = { kind: KIND, id: safeText(KIND, 'id', input.id, id) };
  out.instrument = asInstrument(input.instrument, { kind: KIND, field: 'instrument', id });
  if (out.instrument.segment !== 'EQ') {
    throw new ContractError({ kind: KIND, field: 'instrument.segment', code: 'bad_enum', problem: 'daily features are for cash stocks only', got: out.instrument.segment, id,
      expected: 'EQ', hint: 'Use the cash stock.' });
  }
  out.sessionDate = date(KIND, 'sessionDate', input.sessionDate, id);
  out.sessionIndex = safeInt(KIND, 'sessionIndex', input.sessionIndex, id, { min: 0 });
  out.seriesFingerprint = fingerprint(KIND, 'seriesFingerprint', input.seriesFingerprint, id);
  out.calendarFingerprint = fingerprint(KIND, 'calendarFingerprint', input.calendarFingerprint, id);
  out.ruleVersion = safeText(KIND, 'ruleVersion', input.ruleVersion, id);
  out.observation = readObservation(input.observation, out.sessionDate, id);
  out.features = readFeatures(input.features, out.observation, out.sessionDate, id);
  out.availableAt = instant(KIND, 'availableAt', input.availableAt, id);
  if (parseInstant(out.availableAt) < barFinalAt(out.sessionDate)) {
    throw new ContractError({ kind: KIND, field: 'availableAt', code: 'availability_before_event', problem: 'available before the session bar was final', id,
      got: out.availableAt, expected: 'at or after 08:00 IST the day after the session', hint: 'Features exist only once the daily bar is final.' });
  }
  out.sourceId = safeText(KIND, 'sourceId', input.sourceId, id);
  out.provenance = oneOf(KIND, 'provenance', input.provenance, PROVENANCE, id);
  const ref = sourceRef(KIND, input.sourceRef, id);
  if (ref) out.sourceRef = ref;
  return register(out);
}

/** 'pve:<key>:<date>:<rule>:<seriesFp>:<calFp>', each part through keyPart. */
export function eventId({ instrument, sessionDate, ruleVersion, seriesFingerprint, calendarFingerprint }) {
  return `pve:${[instrumentKey(instrument), sessionDate, ruleVersion, seriesFingerprint, calendarFingerprint].map(keyPart).join(':')}`;
}

const unavailableFeatures = (reasonCode) => ({ status: 'unavailable', reasonCode });

/**
 * Features for every calendar session on which the series has a final bar, in session order.
 * @param {{ series: object, calendar: object, definition: object, asOf: string }} args
 */
export function buildPriceVolumeEvents(args) {
  const where = 'buildPriceVolumeEvents';
  const a = readArgs(where, args, ['series', 'calendar', 'definition', 'asOf']);
  const series = assertKind(a.series, 'DailyBarSeries', where, 'ctx.series');
  const calendar = assertKind(a.calendar, 'SessionCalendar', where, 'ctx.calendar');
  const def = asComparisonDefinition(a.definition, { kind: where, field: 'ctx.definition' });
  const asOfMs = parseInstant(a.asOf, { kind: where, field: 'ctx.asOf' });
  if (parseInstant(series.availableAt) > asOfMs) {
    throw new ContractError({ kind: where, field: 'ctx.series', code: 'not_known_at_asof', problem: 'the series was not yet available', id: series.id,
      got: series.availableAt, expected: `at or before ${a.asOf}`, hint: 'Use the series as it stood at asOf.' });
  }
  if (parseInstant(calendar.asOf) > asOfMs) {
    throw new ContractError({ kind: where, field: 'ctx.calendar', code: 'time_order', problem: 'the calendar was built after asOf', got: calendar.asOf,
      expected: `at or before ${a.asOf}`, hint: 'Build the calendar at the same asOf.' });
  }
  if (series.priceBasis !== def.priceBasis) {
    throw new ContractError({ kind: where, field: 'ctx.series.priceBasis', code: 'series_mismatch', problem: 'the series price basis differs from the rule', id: series.id,
      got: series.priceBasis, expected: def.priceBasis, hint: 'Compare source-adjusted bars only.' });
  }
  const S = calendar.sessions;
  const index = dateIndex(S);
  const barAt = new Array(S.length).fill(null);
  for (const bar of usableBars(series, asOfMs)) {
    const k = index.get(bar.date);
    if (k === undefined) {
      throw new ContractError({ kind: where, field: 'ctx.calendar', code: 'series_mismatch', problem: 'a bar date is not a calendar session', id: series.id,
        got: bar.date, expected: 'a calendar built from this series', hint: 'Build the calendar from the same series list.' });
    }
    barAt[k] = bar;
  }
  const confirmed = confirmedShortIndexes(calendar);
  const seriesFp = barSeriesFingerprint(series);
  const span = def.volume.baselineSpanMax;
  const nB = def.volume.baselineSessions;
  const nS = def.move.sigmaSessions;
  const T = def.trend.sessions;

  const featuresAt = (k) => {
    const bar = barAt[k];
    const prev = k > 0 ? barAt[k - 1] : null;
    if (prev === null) return unavailableFeatures('prior_close_missing');
    if (confirmed.has(k)) return unavailableFeatures('short_session');
    const taken = baselineSessions(barAt, k, confirmed, span, nB);
    if (taken === null) return unavailableFeatures('baseline_missing');
    const volumes = taken.map((j) => barAt[j].volume).sort((x, y) => x - y);
    const lowerMiddle = volumes[Math.floor((nB - 1) / 2)];
    const upperMiddle = volumes[Math.floor(nB / 2)];
    const returns = [];
    for (let j = k - 1; j >= Math.max(1, k - span) && returns.length < nS; j--) {
      if (barAt[j] !== null && barAt[j - 1] !== null) returns.push(ratioPpm(barAt[j - 1].close, barAt[j].close));
    }
    if (returns.length < nS) return unavailableFeatures('volatility_history');
    const { sigmaPpm, trendScalePpm } = volatilityStats(returns, T);
    if (sigmaPpm === 0) return unavailableFeatures('zero_volatility');
    const returnPpm = ratioPpm(prev.close, bar.close);
    const rvHundredths = volumeRatioHundredths(bar.volume, lowerMiddle + upperMiddle);
    let trend = null;
    if (k - 1 - T >= 0 && barAt[k - 1 - T] !== null) {
      const trendReturn = ratioPpm(barAt[k - 1 - T].close, prev.close);
      const hundredths = divRoundHalfAway(100 * trendReturn, trendScalePpm);
      trend = { returnPpm: trendReturn, hundredths, category: trendCategoryOf(hundredths, def) };
    }
    return {
      status: 'ok', returnPpm, direction: directionOf(returnPpm, def), sigmaPpm, zHundredths: divRoundHalfAway(100 * returnPpm, sigmaPpm),
      baseline: { sessions: nB, from: S[taken[taken.length - 1]], to: S[taken[0]], lowerMiddle, upperMiddle },
      rvHundredths, volumeRegime: regimeOf(rvHundredths, def), trend,
    };
  };

  const events = [];
  for (let k = 0; k < S.length; k++) {
    const bar = barAt[k];
    if (bar === null) continue;
    const prev = k > 0 ? barAt[k - 1] : null;
    events.push(makePriceVolumeEvent({
      id: eventId({ instrument: series.instrument, sessionDate: S[k], ruleVersion: def.ruleVersion, seriesFingerprint: seriesFp, calendarFingerprint: calendar.fingerprint }),
      instrument: series.instrument, sessionDate: S[k], sessionIndex: k, seriesFingerprint: seriesFp, calendarFingerprint: calendar.fingerprint,
      ruleVersion: def.ruleVersion,
      observation: {
        close: bar.close, previousClose: prev === null ? null : prev.close, previousSessionDate: prev === null ? null : S[k - 1],
        volume: { value: bar.volume, unit: 'shares', segment: 'EQ' },
      },
      features: featuresAt(k), availableAt: series.availableAt, sourceId: series.sourceId, provenance: series.provenance,
    }));
  }
  return Object.freeze(events);
}

/**
 * Matching views of events: identity, timing and the matched features only. They hold
 * no prices, returns or volumes, so the matcher cannot see what happened next.
 * @param {object[]} events PriceVolumeEvents of one series, calendar and rule
 */
export function matchFeatures(events) {
  const where = 'matchFeatures';
  if (!Array.isArray(events)) {
    throw new ContractError({ kind: where, field: 'events', code: 'bad_type', problem: 'events are not a list', got: events,
      expected: 'an array of PriceVolumeEvents', hint: 'Pass the output of buildPriceVolumeEvents().' });
  }
  let first = null;
  const seen = new Set();
  const views = events.map((event, i) => {
    if (!isRegistered(event)) assertKind(event, KIND, where, `events[${i}]`);
    if (event.kind !== KIND) {
      throw new ContractError({ kind: where, field: `events[${i}]`, code: 'bad_type', problem: 'entry is not a PriceVolumeEvent', got: event.kind,
        expected: KIND, hint: 'Pass the output of buildPriceVolumeEvents().' });
    }
    const key = instrumentKey(event.instrument);
    if (first === null) first = { key, seriesFingerprint: event.seriesFingerprint, calendarFingerprint: event.calendarFingerprint, ruleVersion: event.ruleVersion };
    if (key !== first.key || event.seriesFingerprint !== first.seriesFingerprint || event.calendarFingerprint !== first.calendarFingerprint ||
        event.ruleVersion !== first.ruleVersion || seen.has(event.sessionIndex)) {
      throw new ContractError({ kind: where, field: `events[${i}]`, code: 'series_mismatch', id: event.id,
        problem: 'events mix stocks, series, calendars or rule versions, or repeat a session', got: `${key} ${event.sessionDate}`,
        expected: `${first.key}, one event per session`, hint: 'Match one stock under one series, calendar and rule.' });
    }
    seen.add(event.sessionIndex);
    const f = event.features;
    const ok = f.status === 'ok';
    return register({
      kind: 'MatchFeatures', eventId: event.id, instrumentKey: key, sessionIndex: event.sessionIndex, sessionDate: event.sessionDate,
      status: f.status, reasonCode: ok ? null : f.reasonCode, direction: ok ? f.direction : null, zHundredths: ok ? f.zHundredths : null,
      rvHundredths: ok ? f.rvHundredths : null, volumeRegime: ok ? f.volumeRegime : null, trendCategory: ok && f.trend !== null ? f.trend.category : null,
      sourceId: event.sourceId, provenance: event.provenance, availableAt: event.availableAt, seriesFingerprint: event.seriesFingerprint,
      calendarFingerprint: event.calendarFingerprint, ruleVersion: event.ruleVersion,
    });
  });
  return Object.freeze(views.sort((x, y) => x.sessionIndex - y.sessionIndex));
}
