// What followed each matured episode: the close 1, 3 and 5 trading sessions later,
// with the exact change from the episode close, classified with the rule's flat
// band. These are price changes before costs, never trade results or forecasts.
// Outcomes are measured only after the rule's freeze instant.
import { ContractError } from './errors.js';
import { register, isRegistered } from './registry.js';
import { toPrice, formatPrice } from './price.js';
import { parseInstant } from './time.js';
import { asInstrument, instrumentKey } from './instrument.js';
import { checkShape, safeText, oneOf, instant, date, safeInt, sourceRef, keyPart } from './validate.js';
import { HISTORY_RECORD_FIELDS } from './history-codes.js';
import { ratioPpm, medianOfInts, historyInput, readArgs, assertKind, fingerprint, intIn } from './exact.js';
import { PRICE_BASES, barFinalAt, barSeriesFingerprint, usableBars } from './bars.js';
import { asComparisonDefinition } from './comparison-definition.js';

const KIND = 'EventOutcome';
const PROVENANCE = ['synthetic', 'observed'];
const ANY = Number.MAX_SAFE_INTEGER;
export const MOVES = Object.freeze(['higher', 'lower', 'flat']);

/** higher at or above +flatBandPpm, lower at or below -flatBandPpm, else flat. */
export function moveOf(returnPpm, flatBandPpm) {
  if (returnPpm >= flatBandPpm) return 'higher';
  if (returnPpm <= -flatBandPpm) return 'lower';
  return 'flat';
}

/** 'out:<episodeId>:<seriesFp>', each part through keyPart. */
export function outcomeId(episodeId, seriesFingerprint) {
  return `out:${keyPart(episodeId)}:${keyPart(seriesFingerprint)}`;
}

function invalid(field, problem, got, id, expected) {
  return new ContractError({ kind: KIND, field, code: 'outcome_invalid', problem, got, id, expected,
    hint: 'Measure outcomes with measureOutcomes(); never edit them by hand.' });
}

function readReference(r, id) {
  checkShape(`${KIND}.reference`, r, ['sessionDate', 'sessionIndex', 'previousClose', 'close', 'returnPpm'], [], id);
  const out = {
    sessionDate: date(KIND, 'reference.sessionDate', r.sessionDate, id),
    sessionIndex: safeInt(KIND, 'reference.sessionIndex', r.sessionIndex, id, { min: 1 }),
    previousClose: toPrice(r.previousClose, { kind: KIND, field: 'reference.previousClose', id }),
    close: toPrice(r.close, { kind: KIND, field: 'reference.close', id }),
    returnPpm: intIn(KIND, 'reference.returnPpm', r.returnPpm, -ANY, ANY, id),
  };
  const expected = ratioPpm(out.previousClose, out.close);
  if (out.returnPpm !== expected) throw invalid('reference.returnPpm', 'the episode-day change disagrees with its closes', out.returnPpm, id, String(expected));
  return out;
}

function readHorizons(list, reference, flatBandPpm, id) {
  if (!Array.isArray(list) || list.length === 0) {
    throw new ContractError({ kind: KIND, field: 'horizons', code: 'bad_type', problem: 'horizons must be a non-empty list', got: list, id,
      expected: '[{ sessions, status, sessionDate, sessionIndex, ... }]', hint: 'Give one entry per rule horizon.' });
  }
  let previous = null;
  return list.map((h, i) => {
    const field = `horizons[${i}]`;
    const status = oneOf(KIND, `${field}.status`, h?.status, ['ok', 'unavailable'], id);
    if (status === 'ok') checkShape(`${KIND}.${field}`, h, ['sessions', 'status', 'sessionDate', 'sessionIndex', 'close', 'returnPpm', 'move'], [], id);
    else checkShape(`${KIND}.${field}`, h, ['sessions', 'status', 'reasonCode', 'sessionDate', 'sessionIndex'], [], id);
    const out = { sessions: intIn(KIND, `${field}.sessions`, h.sessions, 1, ANY, id), status };
    out.sessionDate = date(KIND, `${field}.sessionDate`, h.sessionDate, id);
    out.sessionIndex = safeInt(KIND, `${field}.sessionIndex`, h.sessionIndex, id, { min: 0 });
    if (out.sessionIndex !== reference.sessionIndex + out.sessions) {
      throw invalid(`${field}.sessionIndex`, 'the horizon is not that many sessions after the episode', out.sessionIndex, id, String(reference.sessionIndex + out.sessions));
    }
    const after = previous === null ? reference : previous;
    if (out.sessionDate <= after.sessionDate || (previous !== null && out.sessions <= previous.sessions)) {
      throw invalid(`${field}.sessionDate`, 'horizon dates are not after the episode and in order', out.sessionDate, id, `after ${after.sessionDate}`);
    }
    if (status === 'ok') {
      out.close = toPrice(h.close, { kind: KIND, field: `${field}.close`, id });
      out.returnPpm = intIn(KIND, `${field}.returnPpm`, h.returnPpm, -ANY, ANY, id);
      const expected = ratioPpm(reference.close, out.close);
      if (out.returnPpm !== expected) {
        throw invalid(`${field}.returnPpm`, 'the change disagrees with the closes', out.returnPpm, id, `${expected} (${formatPrice(reference.close)} to ${formatPrice(out.close)})`);
      }
      out.move = oneOf(KIND, `${field}.move`, h.move, MOVES, id);
      if (out.move !== moveOf(out.returnPpm, flatBandPpm)) throw invalid(`${field}.move`, 'the classification disagrees with the flat band', out.move, id, moveOf(out.returnPpm, flatBandPpm));
    } else {
      out.reasonCode = oneOf(KIND, `${field}.reasonCode`, h.reasonCode, ['missing_session'], id);
    }
    previous = out;
    return out;
  });
}

/** The closes after one episode. */
export function makeEventOutcome(rawInput) {
  const { record, input } = historyInput(rawInput, KIND);
  if (record) return record;
  const F = HISTORY_RECORD_FIELDS.EventOutcome;
  const id = checkShape(KIND, input, F.required, F.optional);
  const out = { kind: KIND, id: safeText(KIND, 'id', input.id, id) };
  out.instrument = asInstrument(input.instrument, { kind: KIND, field: 'instrument', id });
  out.episodeId = safeText(KIND, 'episodeId', input.episodeId, id);
  out.seriesFingerprint = fingerprint(KIND, 'seriesFingerprint', input.seriesFingerprint, id);
  out.calendarFingerprint = fingerprint(KIND, 'calendarFingerprint', input.calendarFingerprint, id);
  out.priceBasis = oneOf(KIND, 'priceBasis', input.priceBasis, PRICE_BASES, id);
  out.flatBandPpm = intIn(KIND, 'flatBandPpm', input.flatBandPpm, 1, 100000, id);
  out.reference = readReference(input.reference, id);
  out.horizons = readHorizons(input.horizons, out.reference, out.flatBandPpm, id);
  out.availableAt = instant(KIND, 'availableAt', input.availableAt, id);
  const last = out.horizons[out.horizons.length - 1].sessionDate;
  if (parseInstant(out.availableAt) < barFinalAt(last)) {
    throw new ContractError({ kind: KIND, field: 'availableAt', code: 'availability_before_event', problem: `available before the ${last} bar was final`, id,
      got: out.availableAt, expected: 'at or after 08:00 IST the day after the last horizon', hint: 'An outcome is known only once its last bar is final.' });
  }
  out.sourceId = safeText(KIND, 'sourceId', input.sourceId, id);
  out.provenance = oneOf(KIND, 'provenance', input.provenance, PROVENANCE, id);
  const ref = sourceRef(KIND, input.sourceRef, id);
  if (ref) out.sourceRef = ref;
  const expectedId = outcomeId(out.episodeId, out.seriesFingerprint);
  if (out.id !== expectedId) throw invalid('id', 'the outcome id does not name its episode and series', out.id, id, expectedId);
  return register(out);
}

function mismatch(where, field, problem, got, expected) {
  return new ContractError({ kind: where, field, code: 'series_mismatch', problem, got, expected,
    hint: 'Measure a match set against the series, calendar and rule it was built from.' });
}

/**
 * Outcomes of a match set's selected (Last 10) or matured episodes. Refused before
 * the rule's freeze instant.
 * @param {{ matchSet: object, series: object, calendar: object, definition: object, asOf: string, scope: 'selected' | 'matured' }} args
 */
export function measureOutcomes(args) {
  const where = 'measureOutcomes';
  const a = readArgs(where, args, ['matchSet', 'series', 'calendar', 'definition', 'asOf', 'scope']);
  const matchSet = assertKind(a.matchSet, 'HistoricalMatchSet', where, 'ctx.matchSet');
  const series = assertKind(a.series, 'DailyBarSeries', where, 'ctx.series');
  const calendar = assertKind(a.calendar, 'SessionCalendar', where, 'ctx.calendar');
  const def = asComparisonDefinition(a.definition, { kind: where, field: 'ctx.definition' });
  const asOfMs = parseInstant(a.asOf, { kind: where, field: 'ctx.asOf' });
  const scope = oneOf(where, 'ctx.scope', a.scope, ['selected', 'matured']);
  if (parseInstant(def.availableAt) > asOfMs) {
    throw new ContractError({ kind: where, field: 'ctx.definition.availableAt', code: 'time_order', problem: `rule ${def.ruleVersion} is not frozen yet at asOf`,
      got: a.asOf, expected: `at or after ${def.availableAt}`, hint: 'Before the freeze, count episodes with countComparable(); outcomes stay unseen.' });
  }
  if (parseInstant(series.availableAt) > asOfMs) {
    throw new ContractError({ kind: where, field: 'ctx.series', code: 'not_known_at_asof', problem: 'the series was not yet available', id: series.id,
      got: series.availableAt, expected: `at or before ${a.asOf}`, hint: 'Use the series as it stood at asOf.' });
  }
  const seriesFp = barSeriesFingerprint(series);
  if (matchSet.seriesFingerprint !== seriesFp) throw mismatch(where, 'ctx.series', 'the match set was built from another series', seriesFp, matchSet.seriesFingerprint);
  if (matchSet.calendarFingerprint !== calendar.fingerprint) throw mismatch(where, 'ctx.calendar', 'the match set was built on another calendar', calendar.fingerprint, matchSet.calendarFingerprint);
  if (matchSet.ruleVersion !== def.ruleVersion) throw mismatch(where, 'ctx.definition', 'the match set was built under another rule', def.ruleVersion, matchSet.ruleVersion);
  if (instrumentKey(matchSet.instrument) !== instrumentKey(series.instrument)) {
    throw mismatch(where, 'ctx.series', 'the series is for another stock', instrumentKey(series.instrument), instrumentKey(matchSet.instrument));
  }
  // A revived match set declares its own criteria; they must be the rule's. The set's own
  // checks then guarantee that a matured episode's +5 session is at or before its reference
  // (EPIS), so no measured close falls after it.
  const longest = def.horizons[def.horizons.length - 1];
  const wanted = {
    rvToleranceFactor: matchSet.cohort === 'matched' ? def.volume.toleranceFactor : null, zToleranceHundredths: def.move.zToleranceHundredths,
    trendGate: def.trend.gate, cooldownSessions: def.episodes.cooldownSessions, maturityHorizon: longest,
  };
  for (const [key, value] of Object.entries(wanted)) {
    if (matchSet.criteria[key] !== value) throw mismatch(where, `ctx.matchSet.criteria.${key}`, 'the match set was built with other criteria than its rule', matchSet.criteria[key], value);
  }
  const S = calendar.sessions;
  const byDate = new Map(usableBars(series, asOfMs).map((b) => [b.date, b]));
  const chosen = new Set(scope === 'selected' ? matchSet.selected.flatMap((s) => s.ids) : matchSet.episodes.filter((e) => e.status === 'matured').map((e) => e.id));
  const outcomes = [];
  for (const e of matchSet.episodes) {
    if (!chosen.has(e.id)) continue;
    const i = e.sessionIndex;
    const bar = byDate.get(S[i]);
    const prev = i > 0 ? byDate.get(S[i - 1]) : undefined;
    if (S[i] !== e.sessionDate || bar === undefined || prev === undefined || i + longest >= S.length) {
      throw mismatch(where, 'ctx.matchSet', 'an episode has no bar, previous bar or later sessions in this series', e.sessionDate, 'the series the match set came from');
    }
    const horizons = def.horizons.map((h) => {
      const day = S[i + h];
      const b = byDate.get(day);
      if (b === undefined) return { sessions: h, status: 'unavailable', reasonCode: 'missing_session', sessionDate: day, sessionIndex: i + h };
      const returnPpm = ratioPpm(bar.close, b.close);
      return { sessions: h, status: 'ok', sessionDate: day, sessionIndex: i + h, close: b.close, returnPpm, move: moveOf(returnPpm, def.flatBandPpm) };
    });
    outcomes.push(makeEventOutcome({
      id: outcomeId(e.id, seriesFp), instrument: series.instrument, episodeId: e.id, seriesFingerprint: seriesFp, calendarFingerprint: calendar.fingerprint,
      priceBasis: series.priceBasis, flatBandPpm: def.flatBandPpm,
      reference: { sessionDate: S[i], sessionIndex: i, previousClose: prev.close, close: bar.close, returnPpm: ratioPpm(prev.close, bar.close) },
      horizons, availableAt: series.availableAt, sourceId: series.sourceId, provenance: series.provenance,
    }));
  }
  return Object.freeze(outcomes);
}

/**
 * Counts and statistics per horizon over the outcomes of the given episodes.
 * Statistics are null when no outcome at that horizon has a close.
 * @param {{ outcomes: object[], episodeIds: string[], definition: object }} args
 */
export function summarizeOutcomes(args) {
  const where = 'summarizeOutcomes';
  const a = readArgs(where, args, ['outcomes', 'episodeIds', 'definition']);
  const def = asComparisonDefinition(a.definition, { kind: where, field: 'ctx.definition' });
  if (!Array.isArray(a.outcomes) || !Array.isArray(a.episodeIds)) {
    throw new ContractError({ kind: where, field: Array.isArray(a.outcomes) ? 'ctx.episodeIds' : 'ctx.outcomes', code: 'bad_type', problem: 'outcomes and episode ids must be lists',
      got: Array.isArray(a.outcomes) ? a.episodeIds : a.outcomes, expected: 'arrays', hint: 'Pass the measured outcomes and the selected episode ids.' });
  }
  const byEpisode = new Map();
  a.outcomes.forEach((o, i) => {
    if (!isRegistered(o) || o.kind !== KIND) assertKind(o, KIND, where, `ctx.outcomes[${i}]`);
    if (byEpisode.has(o.episodeId) || o.flatBandPpm !== def.flatBandPpm) {
      throw mismatch(where, `ctx.outcomes[${i}]`, 'an outcome is repeated or was classified under another flat band', o.episodeId, 'one outcome per episode under this rule');
    }
    byEpisode.set(o.episodeId, o);
  });
  const horizons = def.horizons.map((h) => {
    const values = [];
    let higher = 0;
    let lower = 0;
    let flat = 0;
    for (const episodeId of a.episodeIds) {
      const o = byEpisode.get(episodeId);
      const entry = o?.horizons.find((x) => x.sessions === h);
      if (entry === undefined) throw mismatch(where, 'ctx.episodeIds', 'an episode has no outcome at this horizon', episodeId, `an outcome with a +${h} entry`);
      if (entry.status !== 'ok') continue;
      values.push(entry.returnPpm);
      if (entry.move === 'higher') higher += 1; else if (entry.move === 'lower') lower += 1; else flat += 1;
    }
    const none = values.length === 0;
    return {
      sessions: h, available: values.length, higher, lower, flat, medianPpm: medianOfInts(values),
      minPpm: none ? null : Math.min(...values), maxPpm: none ? null : Math.max(...values),
    };
  });
  return register({ kind: 'OutcomeSummary', n: a.episodeIds.length, horizons });
}

