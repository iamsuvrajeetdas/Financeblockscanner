// The same-stock episode matcher. It sees only MatchFeatures views (direction, move
// size, volume ratio and regime, trend category, dates), never prices, returns or
// outcomes, and imports none of the bar, feature, outcome or comparison modules.
// It counts episodes and is allowed before a rule's freeze instant.
import { ContractError } from './errors.js';
import { register, isRegistered } from './registry.js';
import { parseInstant } from './time.js';
import { asInstrument, instrumentKey } from './instrument.js';
import { checkShape, safeText, oneOf, instant, date, safeInt, sourceRef, keyPart } from './validate.js';
import { HISTORY_RECORD_FIELDS } from './history-codes.js';
import { yearsBefore, addDays, historyInput, readArgs, assertKind, fingerprint, intIn } from './exact.js';
import { asComparisonDefinition } from './comparison-definition.js';

const KIND = 'HistoricalMatchSet';
const PROVENANCE = ['synthetic', 'observed'];
const ANY = Number.MAX_SAFE_INTEGER;
const DIRECTIONS = ['up', 'down', 'flat'];
const REGIMES = ['high', 'low', 'ordinary'];
const TRENDS = ['up', 'down', 'sideways', null];

export const COHORTS = Object.freeze(['matched', 'baseline']);

/** 'ep:<key>:<refDate>:<sessionDate>:<cohort>:<rule>', each part through keyPart. */
export function episodeId({ instrument, referenceDate, sessionDate, cohort, ruleVersion }) {
  return `ep:${[instrumentKey(instrument), referenceDate, sessionDate, cohort, ruleVersion].map(keyPart).join(':')}`;
}

/** 'ms:<key>:<refDate>:<cohort>:<rule>:<seriesFp>:<calFp>', each part through keyPart. */
export function matchSetId({ instrument, referenceDate, cohort, ruleVersion, seriesFingerprint, calendarFingerprint }) {
  return `ms:${[instrumentKey(instrument), referenceDate, cohort, ruleVersion, seriesFingerprint, calendarFingerprint].map(keyPart).join(':')}`;
}

function boolean(field, value, id) {
  if (typeof value !== 'boolean') {
    throw new ContractError({ kind: KIND, field, code: 'bad_type', problem: 'value is not a boolean', got: value, id, expected: 'true or false', hint: 'Use a boolean.' });
  }
  return value;
}

function invalid(field, problem, got, id, expected) {
  return new ContractError({ kind: KIND, field, code: 'episode_invalid', problem, got, id, expected,
    hint: 'Build match sets with matchEpisodes(); never edit episodes by hand.' });
}

function readCriteria(c, cohort, id) {
  checkShape(`${KIND}.criteria`, c, ['direction', 'volumeRegime', 'rvToleranceFactor', 'zToleranceHundredths', 'trendGate', 'cooldownSessions', 'maturityHorizon'], [], id);
  const out = {
    direction: oneOf(KIND, 'criteria.direction', c.direction, [true], id),
    volumeRegime: boolean('criteria.volumeRegime', c.volumeRegime, id),
    rvToleranceFactor: c.rvToleranceFactor === null ? null : intIn(KIND, 'criteria.rvToleranceFactor', c.rvToleranceFactor, 1, ANY, id),
    zToleranceHundredths: intIn(KIND, 'criteria.zToleranceHundredths', c.zToleranceHundredths, 1, ANY, id),
    trendGate: boolean('criteria.trendGate', c.trendGate, id),
    cooldownSessions: intIn(KIND, 'criteria.cooldownSessions', c.cooldownSessions, 0, ANY, id),
    maturityHorizon: intIn(KIND, 'criteria.maturityHorizon', c.maturityHorizon, 1, ANY, id),
  };
  const withVolume = cohort === 'matched';
  if (out.volumeRegime !== withVolume || (out.rvToleranceFactor === null) === withVolume) {
    throw new ContractError({ kind: KIND, field: 'criteria.volumeRegime', code: 'bad_enum', id,
      problem: 'the matched cohort requires the volume conditions and the baseline cohort removes them', got: `${cohort}: ${out.volumeRegime}/${out.rvToleranceFactor}`,
      expected: withVolume ? 'volumeRegime true with a tolerance factor' : 'volumeRegime false with rvToleranceFactor null', hint: 'Use matchEpisodes() for each cohort.' });
  }
  return out;
}

function readReference(r, id) {
  checkShape(`${KIND}.reference`, r, ['eventId', 'sessionDate', 'sessionIndex', 'direction', 'zHundredths', 'rvHundredths', 'volumeRegime', 'trendCategory'], [], id);
  return {
    eventId: safeText(KIND, 'reference.eventId', r.eventId, id),
    sessionDate: date(KIND, 'reference.sessionDate', r.sessionDate, id),
    sessionIndex: safeInt(KIND, 'reference.sessionIndex', r.sessionIndex, id, { min: 1 }),
    direction: oneOf(KIND, 'reference.direction', r.direction, DIRECTIONS, id),
    zHundredths: intIn(KIND, 'reference.zHundredths', r.zHundredths, -ANY, ANY, id),
    rvHundredths: safeInt(KIND, 'reference.rvHundredths', r.rvHundredths, id, { min: 0 }),
    volumeRegime: oneOf(KIND, 'reference.volumeRegime', r.volumeRegime, REGIMES, id),
    trendCategory: oneOf(KIND, 'reference.trendCategory', r.trendCategory, TRENDS, id),
  };
}

function readWindow(w, reference, id) {
  checkShape(`${KIND}.searchWindow`, w, ['from', 'to', 'sessions', 'sessionsWithFeatures', 'sessionsWithoutBar', 'firstWithFeatures', 'lastWithFeatures'], [], id);
  const out = {
    from: date(KIND, 'searchWindow.from', w.from, id),
    to: date(KIND, 'searchWindow.to', w.to, id),
    sessions: safeInt(KIND, 'searchWindow.sessions', w.sessions, id, { min: 0 }),
    sessionsWithFeatures: safeInt(KIND, 'searchWindow.sessionsWithFeatures', w.sessionsWithFeatures, id, { min: 0 }),
    sessionsWithoutBar: safeInt(KIND, 'searchWindow.sessionsWithoutBar', w.sessionsWithoutBar, id, { min: 0 }),
    firstWithFeatures: w.firstWithFeatures === null ? null : date(KIND, 'searchWindow.firstWithFeatures', w.firstWithFeatures, id),
    lastWithFeatures: w.lastWithFeatures === null ? null : date(KIND, 'searchWindow.lastWithFeatures', w.lastWithFeatures, id),
  };
  if (out.from > out.to || out.to >= reference.sessionDate) {
    throw new ContractError({ kind: KIND, field: 'searchWindow', code: 'time_order', problem: 'the search window must end before the reference session', id,
      got: `${out.from}..${out.to}`, expected: `from <= to < ${reference.sessionDate}`, hint: 'Search only sessions before the reference.' });
  }
  const none = out.sessionsWithFeatures === 0;
  if (out.sessionsWithFeatures + out.sessionsWithoutBar > out.sessions || out.sessions > reference.sessionIndex ||
      (out.firstWithFeatures === null) !== none || (out.lastWithFeatures === null) !== none ||
      (!none && (out.firstWithFeatures < out.from || out.lastWithFeatures > out.to || out.firstWithFeatures > out.lastWithFeatures))) {
    throw new ContractError({ kind: KIND, field: 'searchWindow', code: 'coverage_invalid', problem: 'search window counts or dates do not reconcile', id,
      got: `${out.sessionsWithFeatures}+${out.sessionsWithoutBar} of ${out.sessions}`, expected: 'counts within the sessions searched, dates inside the window',
      hint: 'Build match sets with matchEpisodes().' });
  }
  return out;
}

function meets(e, ref, criteria) {
  if (e.direction !== ref.direction) return false;
  if (Math.abs(e.zHundredths - ref.zHundredths) > criteria.zToleranceHundredths) return false;
  if (criteria.volumeRegime) {
    const f = criteria.rvToleranceFactor;
    if (e.volumeRegime !== ref.volumeRegime || f * e.rvHundredths < ref.rvHundredths || e.rvHundredths > f * ref.rvHundredths) return false;
  }
  if (criteria.trendGate && e.trendCategory !== ref.trendCategory) return false;
  return true;
}

function readEpisodes(list, out, id) {
  if (!Array.isArray(list)) {
    throw new ContractError({ kind: KIND, field: 'episodes', code: 'bad_type', problem: 'episodes are not a list', got: list, id,
      expected: 'an array of episodes, oldest first', hint: 'Pass an empty list when none were found.' });
  }
  const { reference: ref, criteria, searchWindow: win } = out;
  let previous = null;
  return list.map((e, i) => {
    const field = `episodes[${i}]`;
    checkShape(`${KIND}.${field}`, e, ['id', 'eventId', 'sessionDate', 'sessionIndex', 'direction', 'zHundredths', 'rvHundredths', 'volumeRegime', 'trendCategory',
      'status', 'maturesOn', 'remaining'], [], id);
    const ep = {
      id: safeText(KIND, `${field}.id`, e.id, id),
      eventId: safeText(KIND, `${field}.eventId`, e.eventId, id),
      sessionDate: date(KIND, `${field}.sessionDate`, e.sessionDate, id),
      sessionIndex: safeInt(KIND, `${field}.sessionIndex`, e.sessionIndex, id, { min: 0 }),
      direction: oneOf(KIND, `${field}.direction`, e.direction, DIRECTIONS, id),
      zHundredths: intIn(KIND, `${field}.zHundredths`, e.zHundredths, -ANY, ANY, id),
      rvHundredths: safeInt(KIND, `${field}.rvHundredths`, e.rvHundredths, id, { min: 0 }),
      volumeRegime: oneOf(KIND, `${field}.volumeRegime`, e.volumeRegime, REGIMES, id),
      trendCategory: oneOf(KIND, `${field}.trendCategory`, e.trendCategory, TRENDS, id),
      status: oneOf(KIND, `${field}.status`, e.status, ['matured', 'pending'], id),
      maturesOn: e.maturesOn === null ? null : date(KIND, `${field}.maturesOn`, e.maturesOn, id),
      remaining: safeInt(KIND, `${field}.remaining`, e.remaining, id, { min: 0 }),
    };
    if (ep.sessionIndex >= ref.sessionIndex || ep.sessionDate >= ref.sessionDate) {
      throw invalid(`${field}.sessionIndex`, 'an episode is not before the reference session', ep.sessionDate, id, `before ${ref.sessionDate}`);
    }
    if (previous !== null && (ep.sessionIndex <= previous.sessionIndex || ep.sessionDate <= previous.sessionDate)) {
      throw invalid(`${field}.sessionIndex`, 'episodes are not in strictly ascending session order', ep.sessionDate, id, `after ${previous.sessionDate}`);
    }
    if (previous !== null && ep.sessionIndex - previous.sessionIndex < criteria.cooldownSessions + 1) {
      throw invalid(`${field}.sessionIndex`, `episodes are closer than the ${criteria.cooldownSessions}-session cooldown allows`,
        `${ep.sessionIndex - previous.sessionIndex} sessions apart`, id, `at least ${criteria.cooldownSessions + 1} sessions apart`);
    }
    if (ep.sessionDate < win.from || ep.sessionDate > win.to) {
      throw invalid(`${field}.sessionDate`, 'an episode lies outside the search window', ep.sessionDate, id, `${win.from}..${win.to}`);
    }
    const matured = ep.sessionIndex + criteria.maturityHorizon <= ref.sessionIndex;
    const remaining = matured ? 0 : ep.sessionIndex + criteria.maturityHorizon - ref.sessionIndex;
    if ((ep.status === 'matured') !== matured || (ep.maturesOn !== null) !== matured || ep.remaining !== remaining ||
        (matured && (ep.maturesOn <= ep.sessionDate || ep.maturesOn > ref.sessionDate))) {
      throw invalid(`${field}.status`, 'maturity disagrees with the reference session', `${ep.status} ${ep.maturesOn} ${ep.remaining}`, id,
        matured ? 'matured with maturesOn and remaining 0' : `pending with maturesOn null and remaining ${remaining}`);
    }
    if (!meets(ep, ref, criteria)) {
      throw invalid(field, 'an episode does not meet the criteria', `${ep.direction} z ${ep.zHundredths} rv ${ep.rvHundredths} ${ep.volumeRegime}`, id, 'the criteria of this set');
    }
    const expectedId = episodeId({ instrument: out.instrument, referenceDate: ref.sessionDate, sessionDate: ep.sessionDate, cohort: out.cohort, ruleVersion: out.ruleVersion });
    if (ep.id !== expectedId) throw invalid(`${field}.id`, 'the episode id does not name its stock, reference, date, cohort and rule', ep.id, id, expectedId);
    previous = ep;
    return ep;
  });
}

/**
 * Episodes of one stock that resemble a reference session, as of the reference.
 * Holds no prices or returns.
 */
export function makeHistoricalMatchSet(rawInput) {
  const { record, input } = historyInput(rawInput, KIND);
  if (record) return record;
  const F = HISTORY_RECORD_FIELDS.HistoricalMatchSet;
  const id = checkShape(KIND, input, F.required, F.optional);
  const out = { kind: KIND, id: safeText(KIND, 'id', input.id, id) };
  out.instrument = asInstrument(input.instrument, { kind: KIND, field: 'instrument', id });
  if (out.instrument.segment !== 'EQ') {
    throw new ContractError({ kind: KIND, field: 'instrument.segment', code: 'bad_enum', problem: 'past comparisons are for cash stocks only', got: out.instrument.segment, id,
      expected: 'EQ', hint: 'Use the cash stock.' });
  }
  out.cohort = oneOf(KIND, 'cohort', input.cohort, COHORTS, id);
  out.ruleVersion = safeText(KIND, 'ruleVersion', input.ruleVersion, id);
  out.seriesFingerprint = fingerprint(KIND, 'seriesFingerprint', input.seriesFingerprint, id);
  out.calendarFingerprint = fingerprint(KIND, 'calendarFingerprint', input.calendarFingerprint, id);
  out.criteria = readCriteria(input.criteria, out.cohort, id);
  out.reference = readReference(input.reference, id);
  out.searchWindow = readWindow(input.searchWindow, out.reference, id);
  out.episodes = readEpisodes(input.episodes, out, id);

  checkShape(`${KIND}.counts`, input.counts, ['found', 'matured', 'pending', 'continuingSessions', 'suppressedByCooldown'], [], id);
  const c = input.counts;
  out.counts = {
    found: safeInt(KIND, 'counts.found', c.found, id, { min: 0 }),
    matured: safeInt(KIND, 'counts.matured', c.matured, id, { min: 0 }),
    pending: safeInt(KIND, 'counts.pending', c.pending, id, { min: 0 }),
    continuingSessions: safeInt(KIND, 'counts.continuingSessions', c.continuingSessions, id, { min: 0 }),
    suppressedByCooldown: safeInt(KIND, 'counts.suppressedByCooldown', c.suppressedByCooldown, id, { min: 0 }),
  };
  const matured = out.episodes.filter((e) => e.status === 'matured');
  if (out.counts.found !== out.episodes.length || out.counts.matured !== matured.length || out.counts.pending !== out.episodes.length - matured.length ||
      out.counts.found + out.counts.continuingSessions + out.counts.suppressedByCooldown > out.searchWindow.sessions) {
    throw invalid('counts', 'counts do not reconcile with the episodes', `${out.counts.found}/${out.counts.matured}/${out.counts.pending}`, id,
      `${out.episodes.length}/${matured.length}/${out.episodes.length - matured.length}`);
  }

  if (!Array.isArray(input.selected)) {
    throw new ContractError({ kind: KIND, field: 'selected', code: 'bad_type', problem: 'selected is not a list', got: input.selected, id,
      expected: '[{ size, ids }]', hint: 'Give one selection per selection size.' });
  }
  const newestFirst = [...matured].sort((x, y) => y.sessionIndex - x.sessionIndex).map((e) => e.id);
  let lastSize = 0;
  out.selected = input.selected.map((s, i) => {
    checkShape(`${KIND}.selected[${i}]`, s, ['size', 'ids'], [], id);
    const size = intIn(KIND, `selected[${i}].size`, s.size, lastSize + 1, ANY, id);
    lastSize = size;
    const expected = newestFirst.slice(0, Math.min(size, newestFirst.length));
    const ids = Array.isArray(s.ids) ? s.ids.map((x, j) => safeText(KIND, `selected[${i}].ids[${j}]`, x, id)) : null;
    if (ids === null || ids.length !== expected.length || ids.some((x, j) => x !== expected[j])) {
      throw new ContractError({ kind: KIND, field: `selected[${i}].ids`, code: 'selection_invalid', id,
        problem: `the last-${size} selection is not the most recent matured episodes, newest first`, got: ids === null ? s.ids : `${ids.length} ids`,
        expected: `${expected.length} ids, newest first`, hint: 'Select by descending session among matured episodes only.' });
    }
    return { size, ids };
  });

  out.asOf = instant(KIND, 'asOf', input.asOf, id);
  out.availableAt = instant(KIND, 'availableAt', input.availableAt, id);
  if (parseInstant(out.availableAt) > parseInstant(out.asOf)) {
    throw new ContractError({ kind: KIND, field: 'asOf', code: 'time_order', problem: 'the match set is dated before its features were available', id,
      got: out.asOf, expected: `at or after ${out.availableAt}`, hint: 'Match at or after the series became available.' });
  }
  out.sourceId = safeText(KIND, 'sourceId', input.sourceId, id);
  out.provenance = oneOf(KIND, 'provenance', input.provenance, PROVENANCE, id);
  const ref = sourceRef(KIND, input.sourceRef, id);
  if (ref) out.sourceRef = ref;
  const expectedId = matchSetId({ instrument: out.instrument, referenceDate: out.reference.sessionDate, cohort: out.cohort, ruleVersion: out.ruleVersion,
    seriesFingerprint: out.seriesFingerprint, calendarFingerprint: out.calendarFingerprint });
  if (out.id !== expectedId) {
    throw new ContractError({ kind: KIND, field: 'id', code: 'bad_enum', problem: 'the match set id does not name its stock, reference, cohort, rule and fingerprints',
      got: out.id, id, expected: expectedId, hint: 'Build match sets with matchEpisodes().' });
  }
  return register(out);
}

/**
 * Find the episodes of one stock that resemble its reference session.
 * Only MatchFeatures views are accepted. A run of qualifying sessions is one episode,
 * at its first session; a new episode within the cooldown of the last one is suppressed.
 * @param {{ instrument: object, features: object[], referenceId: string, calendar: object, definition: object,
 *   cohort: 'matched' | 'baseline', asOf: string, windowFrom?: string }} args
 */
export function matchEpisodes(args) {
  const where = 'matchEpisodes';
  const a = readArgs(where, args, ['instrument', 'features', 'referenceId', 'calendar', 'definition', 'cohort', 'asOf'], ['windowFrom']);
  const instrument = asInstrument(a.instrument, { kind: where, field: 'ctx.instrument' });
  const def = asComparisonDefinition(a.definition, { kind: where, field: 'ctx.definition' });
  const calendar = assertKind(a.calendar, 'SessionCalendar', where, 'ctx.calendar');
  const cohort = oneOf(where, 'ctx.cohort', a.cohort, COHORTS);
  instant(where, 'ctx.asOf', a.asOf);
  if (!Array.isArray(a.features)) {
    throw new ContractError({ kind: where, field: 'ctx.features', code: 'bad_type', problem: 'features are not a list', got: a.features,
      expected: 'the MatchFeatures from matchFeatures()', hint: 'Pass matchFeatures(events), never the events themselves.' });
  }
  const S = calendar.sessions;
  const key = instrumentKey(instrument);
  const byIndex = new Map();
  let latest = null;
  a.features.forEach((f, i) => {
    if (!isRegistered(f) || f.kind !== 'MatchFeatures') {
      throw new ContractError({ kind: where, field: `ctx.features[${i}]`, code: 'bad_type', problem: 'entry is not a MatchFeatures view', got: f?.kind ?? f,
        expected: 'MatchFeatures', hint: 'The matcher never sees prices: pass matchFeatures(events).' });
    }
    if (f.instrumentKey !== key || f.calendarFingerprint !== calendar.fingerprint || f.ruleVersion !== def.ruleVersion ||
        f.seriesFingerprint !== a.features[0].seriesFingerprint || S[f.sessionIndex] !== f.sessionDate || byIndex.has(f.sessionIndex)) {
      throw new ContractError({ kind: where, field: `ctx.features[${i}]`, code: 'series_mismatch', id: f.eventId,
        problem: 'features belong to another stock, series, calendar or rule, or repeat a session', got: `${f.instrumentKey} ${f.sessionDate} ${f.ruleVersion}`,
        expected: `${key} on calendar ${calendar.fingerprint} under ${def.ruleVersion}`, hint: 'Build features and the calendar together.' });
    }
    byIndex.set(f.sessionIndex, f);
    if (latest === null || parseInstant(f.availableAt) > parseInstant(latest)) latest = f.availableAt;
  });
  const ref = a.features.find((f) => f.eventId === a.referenceId);
  if (ref === undefined || ref.status !== 'ok') {
    throw new ContractError({ kind: where, field: 'ctx.referenceId', code: 'bad_enum', problem: ref === undefined ? 'the reference is not among the features' : 'the reference session has no features',
      got: ref === undefined ? a.referenceId : ref.reasonCode, expected: 'a session with status ok', hint: 'A reference without features gives an unavailable comparison.' });
  }
  const refIndex = ref.sessionIndex;
  const earliest = yearsBefore(ref.sessionDate, def.searchWindow.calendarYears);
  let from = earliest;
  if (a.windowFrom !== undefined) {
    const windowFrom = date(where, 'ctx.windowFrom', a.windowFrom);
    if (windowFrom >= ref.sessionDate) {
      throw new ContractError({ kind: where, field: 'ctx.windowFrom', code: 'time_order', problem: 'the window must start before the reference session', got: windowFrom,
        expected: `before ${ref.sessionDate}`, hint: 'Start the baseline at the oldest selected episode.' });
    }
    if (windowFrom > from) from = windowFrom;
  }
  let i0 = refIndex;
  for (let i = 0; i < refIndex; i++) if (S[i] >= from) { i0 = i; break; }
  // The window ends at the session before the reference. When no session lies between
  // `from` and the reference (a long suspension, or windowFrom on a non-session day just
  // before it), the window is empty: it still starts at `from`, ends the day before the
  // reference, and holds 0 sessions, so every count is 0 rather than the window inverting.
  const to = i0 < refIndex ? S[refIndex - 1] : addDays(ref.sessionDate, -1);

  const criteria = {
    direction: true,
    volumeRegime: cohort === 'matched',
    rvToleranceFactor: cohort === 'matched' ? def.volume.toleranceFactor : null,
    zToleranceHundredths: def.move.zToleranceHundredths,
    trendGate: def.trend.gate,
    cooldownSessions: def.episodes.cooldownSessions,
    maturityHorizon: def.horizons[def.horizons.length - 1],
  };
  const met = (i) => {
    const f = byIndex.get(i);
    return f !== undefined && f.status === 'ok' && meets(f, ref, criteria);
  };

  const episodes = [];
  let continuingSessions = 0;
  let suppressedByCooldown = 0;
  let prevMet = i0 > 0 ? met(i0 - 1) : false;
  let blockedRun = false;
  let lastEpisode = null;
  let withFeatures = 0;
  let withoutBar = 0;
  let firstWithFeatures = null;
  let lastWithFeatures = null;
  for (let i = i0; i < refIndex; i++) {
    const f = byIndex.get(i);
    if (f === undefined) withoutBar += 1;
    else if (f.status === 'ok') {
      withFeatures += 1;
      if (firstWithFeatures === null) firstWithFeatures = S[i];
      lastWithFeatures = S[i];
    }
    if (!met(i)) { prevMet = false; blockedRun = false; continue; }
    if (prevMet) {
      if (blockedRun) suppressedByCooldown += 1; else continuingSessions += 1;
      continue;
    }
    prevMet = true;
    if (lastEpisode !== null && i - lastEpisode <= criteria.cooldownSessions) {
      suppressedByCooldown += 1;
      blockedRun = true;
      continue;
    }
    lastEpisode = i;
    const matured = i + criteria.maturityHorizon <= refIndex;
    episodes.push({
      id: episodeId({ instrument, referenceDate: ref.sessionDate, sessionDate: S[i], cohort, ruleVersion: def.ruleVersion }),
      eventId: f.eventId, sessionDate: S[i], sessionIndex: i, direction: f.direction, zHundredths: f.zHundredths, rvHundredths: f.rvHundredths,
      volumeRegime: f.volumeRegime, trendCategory: f.trendCategory, status: matured ? 'matured' : 'pending',
      maturesOn: matured ? S[i + criteria.maturityHorizon] : null, remaining: matured ? 0 : i + criteria.maturityHorizon - refIndex,
    });
  }
  const matured = episodes.filter((e) => e.status === 'matured').reverse();
  return makeHistoricalMatchSet({
    id: matchSetId({ instrument, referenceDate: ref.sessionDate, cohort, ruleVersion: def.ruleVersion, seriesFingerprint: ref.seriesFingerprint,
      calendarFingerprint: calendar.fingerprint }),
    instrument, cohort, ruleVersion: def.ruleVersion, seriesFingerprint: ref.seriesFingerprint, calendarFingerprint: calendar.fingerprint, criteria,
    reference: { eventId: ref.eventId, sessionDate: ref.sessionDate, sessionIndex: refIndex, direction: ref.direction, zHundredths: ref.zHundredths,
      rvHundredths: ref.rvHundredths, volumeRegime: ref.volumeRegime, trendCategory: ref.trendCategory },
    searchWindow: { from, to, sessions: refIndex - i0, sessionsWithFeatures: withFeatures, sessionsWithoutBar: withoutBar, firstWithFeatures, lastWithFeatures },
    episodes,
    counts: { found: episodes.length, matured: matured.length, pending: episodes.length - matured.length, continuingSessions, suppressedByCooldown },
    selected: def.selection.sizes.map((size) => ({ size, ids: matured.slice(0, size).map((e) => e.id) })),
    asOf: a.asOf, availableAt: latest, sourceId: ref.sourceId, provenance: ref.provenance,
  });
}
