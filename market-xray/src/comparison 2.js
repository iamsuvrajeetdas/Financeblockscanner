// The same-stock daily comparison: for one stock and one reference session, the
// matched episodes (same direction, move size and volume regime), the outcomes of
// the most recent matured ones, and a same-stock baseline without the volume
// condition. Deterministic for one stock, reference, rule, series and calendar;
// reads no clock. Outcomes are computed only after the rule's freeze instant.
import { ContractError } from './errors.js';
import { register, isRegistered } from './registry.js';
import { parseInstant, istDate } from './time.js';
import { makeInstrument, asInstrument, instrumentKey } from './instrument.js';
import { checkShape, safeText, oneOf, instant, date, keyPart } from './validate.js';
import { COMPARISON_REASON_CODES } from './history-codes.js';
import {
  readArgs, assertKind, fingerprint, dateIndex, laterInstant, toPlainData, sameData, intIn, ZERO_FINGERPRINT,
} from './exact.js';
import { makeDailyBarSeries, barFinalAt, barSeriesFingerprint } from './bars.js';
import { makeComparisonDefinition, asComparisonDefinition } from './comparison-definition.js';
import { makePriceVolumeEvent, buildPriceVolumeEvents, matchFeatures } from './features.js';
import { makeHistoricalMatchSet, matchEpisodes } from './matcher.js';
import { makeEventOutcome, measureOutcomes, summarizeOutcomes } from './outcomes.js';
import { readHistoryPolicy } from './history-state.js';

export const HISTORY_ENGINE_VERSION = 'hist-engine-1';
const KIND = 'ComparisonResult';
const PROVENANCE = ['synthetic', 'observed'];

const HISTORY_CONSTRUCTORS = Object.freeze({
  DailyBarSeries: makeDailyBarSeries,
  PriceVolumeEvent: makePriceVolumeEvent,
  ComparisonDefinition: makeComparisonDefinition,
  HistoricalMatchSet: makeHistoricalMatchSet,
  EventOutcome: makeEventOutcome,
});

function parseJson(json, where) {
  if (typeof json !== 'string') return json;
  try { return JSON.parse(json); } catch {
    throw new ContractError({ kind: where, field: 'input', code: 'bad_type', problem: 'input is not valid JSON', got: json,
      expected: 'JSON.stringify(record)', hint: 'Pass the JSON text or the parsed object.' });
  }
}

/** Rebuild one of the five history records from JSON or plain data by running its constructor. */
export function reviveHistoryRecord(json) {
  const data = parseJson(json, 'reviveHistoryRecord');
  const plain = isRegistered(data) ? toPlainData(data) : data;
  if (typeof plain !== 'object' || plain === null || Array.isArray(plain)) {
    throw new ContractError({ kind: 'reviveHistoryRecord', field: 'input', code: 'bad_type', problem: 'input is not an object', got: plain,
      expected: 'a plain history record with kind', hint: 'Pass JSON.stringify(record).' });
  }
  if (typeof plain.kind !== 'string' || !Object.hasOwn(HISTORY_CONSTRUCTORS, plain.kind)) {
    throw new ContractError({ kind: 'reviveHistoryRecord', field: 'kind', code: 'bad_enum', problem: 'unknown history record kind', got: plain.kind,
      expected: Object.keys(HISTORY_CONSTRUCTORS).join(' | '), hint: 'Use reviveRecord() for slice 1 kinds and reviveComparisonResult() for results.' });
  }
  return HISTORY_CONSTRUCTORS[plain.kind](plain);
}

/**
 * The cache key of a comparison:
 * 'hist:<instrumentKey>:<date>:<rule>:<seriesFp>:<calFp>:<HISTORY_ENGINE_VERSION>', each part through keyPart.
 * A null referenceDate is written '-'.
 */
export function historyCacheKey(args) {
  const where = 'historyCacheKey';
  const a = readArgs(where, args, ['instrument', 'referenceDate', 'ruleVersion', 'seriesFingerprint', 'calendarFingerprint']);
  const instrument = asInstrument(a.instrument, { kind: where, field: 'ctx.instrument' });
  const referenceDate = a.referenceDate === null ? '-' : date(where, 'ctx.referenceDate', a.referenceDate);
  const parts = [instrumentKey(instrument), referenceDate, safeText(where, 'ctx.ruleVersion', a.ruleVersion),
    fingerprint(where, 'ctx.seriesFingerprint', a.seriesFingerprint), fingerprint(where, 'ctx.calendarFingerprint', a.calendarFingerprint), HISTORY_ENGINE_VERSION];
  return `hist:${parts.map(keyPart).join(':')}`;
}

function mismatch(field, problem, got, expected) {
  return new ContractError({ kind: KIND, field, code: 'series_mismatch', problem, got, expected,
    hint: 'Rebuild the comparison with compareHistory(); never edit a stored result.' });
}

const emptySummaries = () => ({ selections: [], baseline: null });

/**
 * Assemble, check and register a result. Derived fields (summaries, baseline status,
 * cache key) are computed here from the parts, so a revived result is rebuilt the same way.
 */
function assemble(p) {
  const def = p.definition;
  const out = { kind: KIND };
  const cacheKey = historyCacheKey({ instrument: p.instrument, referenceDate: p.referenceDate, ruleVersion: def.ruleVersion,
    seriesFingerprint: p.seriesFingerprint, calendarFingerprint: p.calendarFingerprint });
  out.id = cacheKey;
  out.cacheKey = cacheKey;
  out.instrument = p.instrument;
  out.ruleVersion = def.ruleVersion;
  out.definitionStatus = def.status;
  out.engineVersion = HISTORY_ENGINE_VERSION;
  out.seriesFingerprint = p.seriesFingerprint;
  out.calendarFingerprint = p.calendarFingerprint;
  out.provenance = p.provenance;
  out.sourceId = p.sourceId;
  out.availableAt = p.availableAt;
  out.asOf = p.asOf;
  out.status = p.status;
  if (p.status === 'unavailable') out.reasonCode = p.reasonCode;
  out.referenceDate = p.referenceDate;
  if (p.status === 'unavailable') {
    Object.assign(out, { reference: null, matched: null, baseline: null, outcomes: [], baselineOutcomes: [], summaries: emptySummaries(),
      baselineStatus: 'insufficient', baselineCount: 0, baselineSpan: null, excludedSessions: p.excludedSessions ?? [] });
  } else {
    const { reference, matched, baseline } = p;
    const key = instrumentKey(p.instrument);
    for (const [name, record] of [['reference', reference], ['matched', matched], ['baseline', baseline], ...p.outcomes.map((o, i) => [`outcomes[${i}]`, o]),
      ...p.baselineOutcomes.map((o, i) => [`baselineOutcomes[${i}]`, o])]) {
      if (instrumentKey(record.instrument) !== key || record.seriesFingerprint !== p.seriesFingerprint || record.calendarFingerprint !== p.calendarFingerprint ||
          (record.ruleVersion !== undefined && record.ruleVersion !== def.ruleVersion)) {
        throw mismatch(name, 'a part comes from another stock, series, calendar or rule', record.id, `${key} ${p.seriesFingerprint} ${p.calendarFingerprint}`);
      }
      // The demo label and the source line come from the top level, so they must agree with every part.
      if (record.provenance !== p.provenance || record.sourceId !== p.sourceId) {
        throw mismatch(name, 'a part has another provenance or source than the result', `${record.provenance} ${record.sourceId}`, `${p.provenance} ${p.sourceId}`);
      }
    }
    for (const [name, record] of [['matched', matched], ['baseline', baseline]]) {
      if (parseInstant(record.asOf) > parseInstant(p.asOf)) {
        throw mismatch(`${name}.asOf`, 'the result is dated before its match set', p.asOf, `at or after ${record.asOf}`);
      }
    }
    if (matched.cohort !== 'matched' || baseline.cohort !== 'baseline' || matched.reference.eventId !== reference.id ||
        baseline.reference.eventId !== reference.id || reference.sessionDate !== p.referenceDate || reference.features.status !== 'ok') {
      throw mismatch('matched', 'the match sets do not belong to this reference', matched.reference.eventId, reference.id);
    }
    const idsOf = (list) => list.map((o) => o.episodeId).sort();
    const selectedIds = [...new Set(matched.selected.flatMap((s) => s.ids))].sort();
    const maturedIds = baseline.episodes.filter((e) => e.status === 'matured').map((e) => e.id).sort();
    if (!sameData(idsOf(p.outcomes), selectedIds) || !sameData(idsOf(p.baselineOutcomes), maturedIds)) {
      throw mismatch('outcomes', 'the outcomes are not exactly those of the selected and matured baseline episodes', p.outcomes.length, selectedIds.length);
    }
    const selections = matched.selected.map((s) => ({ size: s.size, summary: summarizeOutcomes({ outcomes: p.outcomes, episodeIds: s.ids, definition: def }) }));
    const maturedBaseline = baseline.episodes.filter((e) => e.status === 'matured').map((e) => e.id);
    const sufficient = maturedBaseline.length >= def.baseline.minSample;
    Object.assign(out, {
      reference, matched, baseline, outcomes: p.outcomes, baselineOutcomes: p.baselineOutcomes,
      summaries: { selections, baseline: sufficient ? summarizeOutcomes({ outcomes: p.baselineOutcomes, episodeIds: maturedBaseline, definition: def }) : null },
      baselineStatus: sufficient ? 'sufficient' : 'insufficient', baselineCount: maturedBaseline.length,
      baselineSpan: { from: baseline.searchWindow.from, to: baseline.searchWindow.to }, excludedSessions: p.excludedSessions,
    });
  }
  out.rules = toPlainData(def);
  return register(out);
}

function unavailableParts(base, reasonCode) {
  return { ...base, status: 'unavailable', reasonCode, excludedSessions: [] };
}

/** Check the reference session against asOf: on or before its date and final by then. */
function checkReference(where, referenceDate, asOf, asOfMs) {
  date(where, 'ctx.referenceDate', referenceDate);
  if (referenceDate > istDate(asOfMs) || barFinalAt(referenceDate) > asOfMs) {
    throw new ContractError({ kind: where, field: 'ctx.referenceDate', code: 'time_order', problem: 'the reference session is after asOf or its daily bar is not final yet',
      got: referenceDate, expected: `a session whose daily bar is final at ${asOf}`, hint: 'A daily bar is final from 08:00 IST the next day; compare the latest final session.' });
  }
}

/** Shared preparation of compareHistory and countComparable. */
function prepare(where, a, { gate }) {
  const series = assertKind(a.series, 'DailyBarSeries', where, 'ctx.series');
  const calendar = assertKind(a.calendar, 'SessionCalendar', where, 'ctx.calendar');
  let def = asComparisonDefinition(a.definition, { kind: where, field: 'ctx.definition' });
  const asOfMs = parseInstant(a.asOf, { kind: where, field: 'ctx.asOf' });
  if (gate && parseInstant(def.availableAt) > asOfMs) {
    throw new ContractError({ kind: where, field: 'ctx.definition.availableAt', code: 'time_order', problem: `rule ${def.ruleVersion} is not frozen yet at asOf`,
      got: a.asOf, expected: `at or after ${def.availableAt}`, hint: 'Before the freeze, count episodes with countComparable(); outcomes stay unseen.' });
  }
  if (a.windowYears !== undefined) {
    const years = intIn(where, 'ctx.windowYears', a.windowYears, 1, 5);
    const plain = toPlainData(def);
    plain.searchWindow.calendarYears = years;
    def = makeComparisonDefinition(plain);
  }
  const policy = readHistoryPolicy(where, a.policy, asOfMs, { needFinal: a.referenceDate === undefined });
  const referenceDate = a.referenceDate ?? policy.latestFinalBarDate;
  checkReference(where, referenceDate, a.asOf, asOfMs);
  if (parseInstant(series.availableAt) > asOfMs) {
    throw new ContractError({ kind: where, field: 'ctx.series', code: 'not_known_at_asof', problem: 'the series was not yet available', id: series.id,
      got: series.availableAt, expected: `at or before ${a.asOf}`, hint: 'Use the series as it stood at asOf.' });
  }
  const base = {
    instrument: series.instrument, definition: def, asOf: a.asOf, seriesFingerprint: barSeriesFingerprint(series), calendarFingerprint: calendar.fingerprint,
    provenance: series.provenance, sourceId: series.sourceId, availableAt: laterInstant(series.availableAt, def.availableAt), referenceDate,
  };
  let reasonCode = null;
  let events = null;
  let refEvent = null;
  if ((series.excluded ?? []).some((e) => e.date === referenceDate)) reasonCode = 'bars_refused';
  else {
    const refIndex = dateIndex(calendar.sessions).get(referenceDate);
    events = buildPriceVolumeEvents({ series, calendar, definition: def, asOf: a.asOf });
    refEvent = refIndex === undefined ? undefined : events.find((e) => e.sessionIndex === refIndex);
    if (refEvent === undefined) reasonCode = 'missing_session';
    else if (refEvent.features.status !== 'ok') reasonCode = refEvent.features.reasonCode;
  }
  return { series, calendar, def, base, reasonCode, events, refEvent };
}

/** Matched and baseline match sets for a prepared reference. */
function matchBoth(prep, asOf) {
  const { series, calendar, def, events, refEvent } = prep;
  const features = matchFeatures(events);
  const common = { instrument: series.instrument, features, referenceId: refEvent.id, calendar, definition: def, asOf };
  const matched = matchEpisodes({ ...common, cohort: 'matched' });
  const largest = matched.selected[matched.selected.length - 1];
  const oldestId = largest.ids[largest.ids.length - 1];
  const windowFrom = oldestId === undefined ? matched.searchWindow.from : matched.episodes.find((e) => e.id === oldestId).sessionDate;
  const baseline = matchEpisodes({ ...common, cohort: 'baseline', windowFrom });
  return { matched, baseline };
}

/**
 * Compare a stock's reference session with its own history.
 * @param {{ series: object, calendar: object, definition: object, asOf: string, policy: object, referenceDate?: string }} args
 * @returns a registered ComparisonResult
 */
export function compareHistory(args) {
  const where = 'compareHistory';
  const a = readArgs(where, args, ['series', 'calendar', 'definition', 'asOf', 'policy'], ['referenceDate']);
  const prep = prepare(where, a, { gate: true });
  if (prep.reasonCode !== null) return assemble(unavailableParts(prep.base, prep.reasonCode));
  const { matched, baseline } = matchBoth(prep, a.asOf);
  const common = { series: prep.series, calendar: prep.calendar, definition: prep.def, asOf: a.asOf };
  const outcomes = measureOutcomes({ ...common, matchSet: matched, scope: 'selected' });
  const baselineOutcomes = measureOutcomes({ ...common, matchSet: baseline, scope: 'matured' });
  const excludedSessions = (prep.series.excluded ?? [])
    .filter((e) => e.date >= matched.searchWindow.from && e.date <= prep.base.referenceDate)
    .map((e) => ({ date: e.date, reason: e.reason }))
    .sort((x, y) => (x.date < y.date ? -1 : 1));
  return assemble({ ...prep.base, status: 'ok', reference: prep.refEvent, matched, baseline, outcomes, baselineOutcomes, excludedSessions });
}

/**
 * Episode counts only, never outcomes; allowed before the rule's freeze instant.
 * @param {{ series: object, calendar: object, definition: object, asOf: string, policy: object, referenceDate?: string, windowYears?: number }} args
 */
export function countComparable(args) {
  const where = 'countComparable';
  const a = readArgs(where, args, ['series', 'calendar', 'definition', 'asOf', 'policy'], ['referenceDate', 'windowYears']);
  const prep = prepare(where, a, { gate: false });
  const referenceDate = prep.base.referenceDate;
  if (prep.reasonCode !== null) {
    return Object.freeze({ status: 'unavailable', reasonCode: prep.reasonCode, referenceDate, matched: null, baseline: null, searchWindow: null });
  }
  const { matched, baseline } = matchBoth(prep, a.asOf);
  return Object.freeze({ status: 'ok', referenceDate, matched: matched.counts, baseline: baseline.counts, searchWindow: matched.searchWindow });
}

/**
 * An unavailable comparison for a stock whose comparison could not be built, for
 * example because its stored bars failed their fingerprint check (bars_refused).
 * @param {{ instrument: object, definition: object, asOf: string, reasonCode: string, provenance: string, sourceId: string, referenceDate?: string }} args
 */
export function comparisonUnavailable(args) {
  const where = 'comparisonUnavailable';
  const a = readArgs(where, args, ['instrument', 'definition', 'asOf', 'reasonCode', 'provenance', 'sourceId'], ['referenceDate']);
  const instrument = asInstrument(a.instrument, { kind: where, field: 'ctx.instrument' });
  const def = asComparisonDefinition(a.definition, { kind: where, field: 'ctx.definition' });
  instant(where, 'ctx.asOf', a.asOf);
  return assemble({
    instrument, definition: def, asOf: a.asOf, seriesFingerprint: ZERO_FINGERPRINT, calendarFingerprint: ZERO_FINGERPRINT,
    provenance: oneOf(where, 'ctx.provenance', a.provenance, PROVENANCE), sourceId: safeText(where, 'ctx.sourceId', a.sourceId),
    availableAt: laterInstant(a.asOf, def.availableAt), referenceDate: a.referenceDate === undefined ? null : date(where, 'ctx.referenceDate', a.referenceDate),
    status: 'unavailable', reasonCode: oneOf(where, 'ctx.reasonCode', a.reasonCode, COMPARISON_REASON_CODES), excludedSessions: [],
  });
}

const RESULT_FIELDS = ['id', 'cacheKey', 'instrument', 'ruleVersion', 'definitionStatus', 'engineVersion', 'seriesFingerprint', 'calendarFingerprint',
  'provenance', 'sourceId', 'availableAt', 'asOf', 'status', 'referenceDate', 'reference', 'matched', 'baseline', 'outcomes', 'baselineOutcomes',
  'summaries', 'baselineStatus', 'baselineCount', 'baselineSpan', 'excludedSessions', 'rules'];

function reviveList(list, field, kind) {
  if (!Array.isArray(list)) {
    throw new ContractError({ kind: KIND, field, code: 'bad_type', problem: 'value is not a list', got: list, expected: `an array of ${kind}`, hint: 'Pass the stored result unchanged.' });
  }
  return list.map((entry, i) => {
    const record = reviveHistoryRecord(entry);
    if (record.kind !== kind) throw new ContractError({ kind: KIND, field: `${field}[${i}]`, code: 'bad_enum', problem: `entry is not a ${kind}`, got: record.kind, expected: kind, hint: 'Pass the stored result unchanged.' });
    return record;
  });
}

function reviveOne(value, field, kind) {
  const record = reviveHistoryRecord(value);
  if (record.kind !== kind) throw new ContractError({ kind: KIND, field, code: 'bad_enum', problem: `value is not a ${kind}`, got: record.kind, expected: kind, hint: 'Pass the stored result unchanged.' });
  return record;
}

/**
 * Rebuild a ComparisonResult from JSON or plain data: every nested record is rebuilt
 * by its constructor, and the cache key and summaries are recomputed; any difference
 * from the stored values throws series_mismatch.
 */
export function reviveComparisonResult(json) {
  const raw = parseJson(json, 'reviveComparisonResult');
  const data = isRegistered(raw) ? toPlainData(raw) : raw;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) checkShape(KIND, data, RESULT_FIELDS, ['reasonCode']);
  if (data.kind !== KIND) {
    throw new ContractError({ kind: KIND, field: 'kind', code: 'bad_enum', problem: 'input is not a comparison result', got: data.kind, expected: KIND,
      hint: 'Pass the JSON of a compareHistory() result.' });
  }
  const input = {};
  for (const key of Object.keys(data)) if (key !== 'kind') Object.defineProperty(input, key, { value: data[key], enumerable: true, writable: true, configurable: true });
  const id = checkShape(KIND, input, RESULT_FIELDS, ['reasonCode']);
  const definition = makeComparisonDefinition(input.rules);
  const status = oneOf(KIND, 'status', input.status, ['ok', 'unavailable'], id);
  const parts = {
    instrument: makeInstrument(input.instrument), definition, asOf: instant(KIND, 'asOf', input.asOf, id),
    seriesFingerprint: fingerprint(KIND, 'seriesFingerprint', input.seriesFingerprint, id), calendarFingerprint: fingerprint(KIND, 'calendarFingerprint', input.calendarFingerprint, id),
    provenance: oneOf(KIND, 'provenance', input.provenance, PROVENANCE, id), sourceId: safeText(KIND, 'sourceId', input.sourceId, id),
    availableAt: instant(KIND, 'availableAt', input.availableAt, id), referenceDate: input.referenceDate === null ? null : date(KIND, 'referenceDate', input.referenceDate, id),
    status,
  };
  if (parseInstant(parts.availableAt) < parseInstant(definition.availableAt)) {
    throw new ContractError({ kind: KIND, field: 'availableAt', code: 'availability_before_event', problem: 'the result is dated before its rule was frozen', id,
      got: parts.availableAt, expected: `at or after ${definition.availableAt}`, hint: 'Pass the stored result unchanged.' });
  }
  if (!Array.isArray(input.excludedSessions)) {
    throw new ContractError({ kind: KIND, field: 'excludedSessions', code: 'bad_type', problem: 'excluded sessions are not a list', got: input.excludedSessions, id,
      expected: '[{ date, reason }]', hint: 'Pass the stored result unchanged.' });
  }
  parts.excludedSessions = input.excludedSessions.map((e, i) => {
    checkShape(`${KIND}.excludedSessions[${i}]`, e, ['date', 'reason'], [], id);
    return { date: date(KIND, `excludedSessions[${i}].date`, e.date, id), reason: oneOf(KIND, `excludedSessions[${i}].reason`, e.reason, ['close_differs', 'missing_in_source'], id) };
  });
  if (status === 'unavailable') {
    parts.reasonCode = oneOf(KIND, 'reasonCode', input.reasonCode, COMPARISON_REASON_CODES, id);
  } else {
    if (input.reasonCode !== undefined) {
      throw new ContractError({ kind: KIND, field: 'reasonCode', code: 'unknown_field', problem: 'an available result has no reason code', got: input.reasonCode, id,
        expected: 'no reasonCode', hint: 'Pass the stored result unchanged.' });
    }
    if (parts.referenceDate === null) throw mismatch('referenceDate', 'an available result needs its reference date', null, 'YYYY-MM-DD');
    parts.reference = reviveOne(input.reference, 'reference', 'PriceVolumeEvent');
    parts.matched = reviveOne(input.matched, 'matched', 'HistoricalMatchSet');
    parts.baseline = reviveOne(input.baseline, 'baseline', 'HistoricalMatchSet');
    parts.outcomes = reviveList(input.outcomes, 'outcomes', 'EventOutcome');
    parts.baselineOutcomes = reviveList(input.baselineOutcomes, 'baselineOutcomes', 'EventOutcome');
    if (parseInstant(parts.availableAt) !== parseInstant(laterInstant(parts.reference.availableAt, definition.availableAt))) {
      throw mismatch('availableAt', 'the result availability is not the later of its series and its rule', parts.availableAt, laterInstant(parts.reference.availableAt, definition.availableAt));
    }
  }
  const rebuilt = assemble(parts);
  for (const field of ['id', 'cacheKey', 'ruleVersion', 'definitionStatus', 'engineVersion', 'summaries', 'baselineStatus', 'baselineCount', 'baselineSpan', 'rules']) {
    if (!sameData(toPlainData(rebuilt[field]), input[field])) {
      throw mismatch(field, `the stored ${field} differs from the value recomputed from its parts`, input[field], rebuilt[field]);
    }
  }
  if (status === 'unavailable') {
    for (const field of ['reference', 'matched', 'baseline']) if (input[field] !== null) throw mismatch(field, 'an unavailable result holds no records', field, 'null');
    for (const field of ['outcomes', 'baselineOutcomes']) if (!Array.isArray(input[field]) || input[field].length !== 0) throw mismatch(field, 'an unavailable result holds no outcomes', field, '[]');
  }
  return rebuilt;
}

