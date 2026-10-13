// Slice 3: the same-stock episode matcher (EPIS), on hand-built feature tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchEpisodes, makeHistoricalMatchSet, episodeId } from '../src/matcher.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { yearsBefore, toPlainData } from '../src/exact.js';
import { isRegistered } from '../src/registry.js';
import { expectCode } from './_support/date-guard.js';
import { buildSessionCalendar } from '../src/calendar.js';
import { compareHistory, countComparable, reviveComparisonResult } from '../src/comparison.js';
import { comparisonView } from '../src/comparison-display.js';
import { featureTable, weekdaySessions, expectContractCode, TEST_DEF, plantedTable, seriesFrom, testDef } from './_support/history-builders.js';

const REF = { returnPpm: 20000, rv: 280 };
const UP = { returnPpm: 20000, rv: 300 };
const END = '2026-10-09';

/** A table whose marks are keyed by sessions before the end; the last session is the reference. */
function table(marks, n = 120, end = END) {
  return featureTable({ n, end, spec: (i) => (i === n - 1 ? REF : marks[n - 1 - i]) });
}

function match(t, cohort = 'matched', extra = {}) {
  return matchEpisodes({
    instrument: t.instrument, features: t.features, referenceId: t.features[t.features.length - 1].eventId, calendar: t.calendar,
    definition: PROPOSED_COMPARISON, cohort, asOf: t.series.availableAt, ...extra,
  });
}

const before = (t, k) => t.sessions[t.sessions.length - 1 - k];
const every = (from, step, count, spec) => Object.fromEntries(Array.from({ length: count }, (_, i) => [from + i * step, spec]));

test('EPIS-1 a run of matching sessions is one episode, at its first session', () => {
  const t = table({ 50: UP, 49: UP, 48: UP });
  const ms = match(t);
  assert.ok(isRegistered(ms));
  assert.equal(ms.kind, 'HistoricalMatchSet');
  assert.equal(ms.counts.found, 1);
  assert.equal(ms.episodes[0].sessionDate, before(t, 50));
  assert.equal(ms.counts.continuingSessions, 2);
  assert.equal(ms.counts.suppressedByCooldown, 0);
});

test('EPIS-2 the cooldown suppresses a whole run; six sessions after an episode counts again', () => {
  const t = table({ 60: UP, 57: UP, 56: UP, 54: UP });
  const ms = match(t);
  assert.deepEqual(ms.episodes.map((e) => e.sessionDate), [before(t, 60), before(t, 54)]);
  assert.equal(ms.counts.suppressedByCooldown, 2, 'the entry within the cooldown and its continuation');
  assert.equal(ms.counts.continuingSessions, 0);
  const plain = toPlainData(ms);
  const e = plain.episodes[1];
  e.sessionIndex -= 1;
  e.sessionDate = before(t, 55);
  e.id = episodeId({ instrument: t.instrument, referenceDate: END, sessionDate: e.sessionDate, cohort: 'matched', ruleVersion: PROPOSED_COMPARISON.ruleVersion });
  expectContractCode(assert, () => makeHistoricalMatchSet(plain), 'episode_invalid', 'hand-built episodes 5 apart');
  assert.equal(makeHistoricalMatchSet(toPlainData(ms)).id, ms.id, 'the untouched copy rebuilds');
});

test('EPIS-3 the window covers the calendar years before the reference, excludes it, and ignores a run already in progress', () => {
  const n = weekdaySessions('2024-09-02', END).length;
  const inProgress = { '2024-10-08': UP, '2024-10-09': UP, '2024-10-10': UP };
  const t = featureTable({ n, end: END, spec: (i, day) => (i === n - 1 ? REF : inProgress[day]) });
  const ms = match(t);
  assert.equal(ms.searchWindow.from, '2024-10-09');
  assert.equal(ms.searchWindow.to, '2026-10-08');
  assert.equal(ms.searchWindow.sessions, weekdaySessions('2024-10-09', '2026-10-08').length);
  assert.equal(ms.counts.found, 0, 'a run in progress at the window start does not trigger');
  assert.equal(ms.counts.continuingSessions, 2);
  assert.ok(ms.episodes.every((e) => e.sessionIndex < ms.reference.sessionIndex));
  const starting = featureTable({ n, end: END, spec: (i, day) => (i === n - 1 ? REF : { '2024-10-09': UP, '2024-10-10': UP }[day]) });
  assert.deepEqual(match(starting).episodes.map((e) => e.sessionDate), ['2024-10-09'], 'a run that starts at the window start triggers');
  const sameDay = featureTable({ n, end: END, spec: (i) => (i === n - 1 || i === n - 2 ? REF : undefined) });
  assert.deepEqual(match(sameDay).episodes.map((e) => e.sessionDate), ['2026-10-08'], 'the reference itself is never an episode');

  assert.equal(yearsBefore('2028-02-29', 2), '2026-02-28');
  assert.equal(yearsBefore('2028-02-29', 4), '2024-02-29');
  const leap = featureTable({ n: 560, end: '2028-02-29', spec: (i) => (i === 559 ? REF : undefined) });
  assert.equal(match(leap).searchWindow.from, '2026-02-28');
});

test('EPIS-4 an episode five sessions back is matured; four back is pending and never selected', () => {
  const five = match(table({ 5: UP }));
  assert.equal(five.episodes[0].status, 'matured');
  assert.equal(five.episodes[0].maturesOn, END);
  assert.equal(five.episodes[0].remaining, 0);
  assert.deepEqual(five.selected.map((s) => s.ids.length), [1, 1]);
  const four = match(table({ 4: UP }));
  assert.equal(four.episodes[0].status, 'pending');
  assert.equal(four.episodes[0].maturesOn, null);
  assert.equal(four.episodes[0].remaining, 1);
  assert.deepEqual(four.counts, { found: 1, matured: 0, pending: 1, continuingSessions: 0, suppressedByCooldown: 0 });
  assert.deepEqual(four.selected, [{ size: 5, ids: [] }, { size: 10, ids: [] }]);
});

test('EPIS-5 Last 10 is the ten most recent matured, newest first, and Last 5 is its prefix', () => {
  const t = table(every(10, 7, 12, UP));
  const ms = match(t);
  assert.equal(ms.counts.matured, 12);
  const [last5, last10] = ms.selected;
  assert.equal(last10.size, 10);
  const dates = last10.ids.map((id) => ms.episodes.find((e) => e.id === id).sessionDate);
  assert.deepEqual(dates, Array.from({ length: 10 }, (_, i) => before(t, 10 + i * 7)), 'newest first');
  assert.deepEqual(last5.ids, last10.ids.slice(0, 5));
  const three = match(table(every(10, 7, 3, UP)));
  assert.deepEqual(three.selected[0].ids, three.selected[1].ids);
  assert.equal(three.selected[1].ids.length, 3);
  const tamper = (edit) => { const plain = toPlainData(ms); edit(plain.selected); return () => makeHistoricalMatchSet(plain); };
  expectContractCode(assert, tamper((s) => s[1].ids.reverse()), 'selection_invalid', 'oldest first');
  expectContractCode(assert, tamper((s) => s[0].ids.pop()), 'selection_invalid', 'one short');
  expectContractCode(assert, tamper((s) => { s[0].ids[4] = s[1].ids[9]; }), 'selection_invalid', 'not the most recent');
  const pending = match(table({ 3: UP, 10: UP }));
  const withPending = toPlainData(pending);
  withPending.selected[0].ids.unshift(pending.episodes[1].id);
  expectContractCode(assert, () => makeHistoricalMatchSet(withPending), 'selection_invalid', 'a pending episode is never selected');
});

test('EPIS-6 the baseline differs from the matched cohort only in the volume conditions', () => {
  const t = table({ 30: UP, 20: { returnPpm: 20000, rv: 100 }, 12: { returnPpm: 20000, rv: 700 } });
  const matched = match(t);
  const baseline = match(t, 'baseline');
  assert.deepEqual(matched.episodes.map((e) => e.sessionDate), [before(t, 30)]);
  assert.deepEqual(baseline.episodes.map((e) => e.sessionDate), [before(t, 30), before(t, 20), before(t, 12)]);
  assert.deepEqual(baseline.criteria, { ...matched.criteria, volumeRegime: false, rvToleranceFactor: null });
  assert.deepEqual(matched.criteria, { direction: true, volumeRegime: true, rvToleranceFactor: 2, zToleranceHundredths: 100, trendGate: false, cooldownSessions: 5, maturityHorizon: 5 });
  const plain = toPlainData(baseline);
  plain.criteria.volumeRegime = true;
  expectCode(assert, () => makeHistoricalMatchSet(plain), 'bad_enum');
  const far = toPlainData(match(table({ 30: UP })));
  far.episodes[0].zHundredths = 50;
  expectContractCode(assert, () => makeHistoricalMatchSet(far), 'episode_invalid', 'an episode that does not meet the criteria');
});

test('EPIS-7 found is matured plus pending, and the criteria never relax when few are found', () => {
  const few = match(table({ ...every(10, 7, 3, UP), 2: UP }));
  assert.equal(few.counts.found, few.counts.matured + few.counts.pending);
  assert.deepEqual([few.counts.matured, few.counts.pending], [3, 1]);
  const many = match(table(every(10, 7, 30, UP), 260));
  assert.equal(many.counts.found, 30);
  assert.equal(many.counts.found, many.counts.matured + many.counts.pending);
  assert.deepEqual(few.criteria, many.criteria);
  const plain = toPlainData(few);
  plain.counts.found += 1;
  expectContractCode(assert, () => makeHistoricalMatchSet(plain), 'episode_invalid');
});

test('EPIS-8 windowFrom limits the baseline to the oldest selected date; episode ids name the reference date', () => {
  const t = table(every(10, 7, 12, UP));
  const matched = match(t);
  const last10 = matched.selected[1].ids;
  const windowFrom = matched.episodes.find((e) => e.id === last10[last10.length - 1]).sessionDate;
  assert.equal(windowFrom, before(t, 73));
  const baseline = match(t, 'baseline', { windowFrom });
  assert.equal(baseline.searchWindow.from, windowFrom);
  assert.equal(baseline.counts.found, 10);
  assert.ok(baseline.episodes.every((e) => e.sessionDate >= windowFrom));
  assert.equal(match(t, 'baseline').counts.found, 12, 'without windowFrom the whole window counts');
  for (const e of [...matched.episodes, ...baseline.episodes]) assert.ok(e.id.includes(`:${END}:${e.sessionDate}:`), e.id);
  assert.ok(baseline.episodes[0].id.includes(':baseline:'));
  expectCode(assert, () => match(t, 'baseline', { windowFrom: END }), 'time_order');
  const flatRef = featureTable({ n: 60, end: END, spec: (i) => (i === 59 ? { status: 'unavailable', reasonCode: 'baseline_missing' } : undefined) });
  expectCode(assert, () => match(flatRef), 'bad_enum', 'a reference without features');
  expectCode(assert, () => match(t, 'matched', { referenceId: 'pve:unknown' }), 'bad_enum');
  expectCode(assert, () => match(t, 'other'), 'bad_enum');
});

test('EPIS-9 a reference with no session in its window gets an empty window and zero counts, never an inverted one', () => {
  const zero = { found: 0, matured: 0, pending: 0, continuingSessions: 0, suppressedByCooldown: 0 };
  // A single series suspended for more than three years: its previous bar predates the two-year window.
  const old = plantedTable(5, 40, [], { end: '2022-06-30' });
  const series = seriesFrom({ rows: [...old, { date: END, open: old.at(-1).close, high: '2000.00', low: '1.00', close: '1100.00', volume: 3000000 }] });
  const asOf = series.availableAt;
  const calendar = buildSessionCalendar([series], { asOf, definition: TEST_DEF });
  const policy = { latestSessionDate: END, latestFinalBarDate: END };
  const result = compareHistory({ series, calendar, definition: TEST_DEF, asOf, policy });
  assert.equal(result.status, 'ok');
  assert.equal(result.reference.observation.previousSessionDate, '2022-06-30');
  const empty = { from: '2024-10-09', to: '2026-10-08', sessions: 0, sessionsWithFeatures: 0, sessionsWithoutBar: 0, firstWithFeatures: null, lastWithFeatures: null };
  assert.deepEqual(toPlainData(result.matched.searchWindow), empty);
  assert.deepEqual(toPlainData(result.baseline.searchWindow), empty);
  assert.deepEqual([toPlainData(result.matched.counts), toPlainData(result.baseline.counts)], [zero, zero]);
  assert.deepEqual(result.matched.selected.map((s) => s.ids.length), [0, 0]);
  assert.deepEqual([result.outcomes, result.baselineStatus, result.baselineCount], [[], 'insufficient', 0]);
  assert.deepEqual(reviveComparisonResult(JSON.stringify(result)), result, 'an empty window revives');
  const view = comparisonView(result, { asOf, policy });
  assert.equal(view.empty, 'No comparable episodes in the search window');
  assert.equal(view.searched, 'Searched 09 Oct 2024 – 08 Oct 2026 · 0 of 0 sessions with data');
  for (const [windowYears, from] of [[1, '2025-10-09'], [2, '2024-10-09']]) {
    const counts = countComparable({ series, calendar, definition: TEST_DEF, asOf, policy, windowYears });
    assert.equal(counts.status, 'ok');
    assert.deepEqual([toPlainData(counts.matched), toPlainData(counts.baseline)], [zero, zero]);
    assert.deepEqual([counts.searchWindow.from, counts.searchWindow.to, counts.searchWindow.sessions], [from, '2026-10-08', 0]);
  }

  // windowFrom on the Saturday before a Monday reference: no session lies in between.
  const t = table({ 10: UP }, 60, '2026-10-12');
  const ms = match(t, 'baseline', { windowFrom: '2026-10-10' });
  assert.deepEqual(toPlainData(ms.searchWindow), { ...empty, from: '2026-10-10', to: '2026-10-11' });
  assert.deepEqual(toPlainData(ms.counts), zero);
  assert.equal(match(t, 'baseline', { windowFrom: '2026-10-09' }).searchWindow.sessions, 1, 'a window holding the Friday has one session');
});

test('EPIS-10 the matching limits are inclusive at their displayed precision, and a trend gate excludes another trend', () => {
  const n = 120;
  /** The labels of the matched episodes for a reference and marks keyed by sessions before it. */
  const matched = (reference, marks, label, definition = PROPOSED_COMPARISON) => {
    const t = featureTable({ n, end: END, definition, spec: (i) => (i === n - 1 ? reference : marks[n - 1 - i]) });
    const ms = matchEpisodes({ instrument: t.instrument, features: t.features, referenceId: t.features.at(-1).eventId, calendar: t.calendar,
      definition, cohort: 'matched', asOf: t.series.availableAt });
    return ms.episodes.map((e) => label[n - 1 - t.sessions.indexOf(e.sessionDate)]);
  };
  assert.deepEqual([PROPOSED_COMPARISON.move.zToleranceHundredths, PROPOSED_COMPARISON.volume.toleranceFactor], [100, 2]);
  // Reference z 2.00 and 2.80× volume; the episodes are spaced past the cooldown.
  const reference = { returnPpm: 20000, rv: 280, trend: 'up' };
  const marks = {
    80: { returnPpm: 30000, rv: 300, trend: 'up' }, 70: { returnPpm: 30100, rv: 300, trend: 'up' },
    60: { returnPpm: 20000, rv: 560, trend: 'up' }, 50: { returnPpm: 20000, rv: 561, trend: 'up' },
    40: { returnPpm: 20000, rv: 300, trend: 'down' },
  };
  const label = { 80: 'z 1.00 apart', 70: 'z 1.01 apart', 60: 'volume exactly 2×', 50: 'volume 2× + 0.01', 40: 'other trend' };
  assert.deepEqual(matched(reference, marks, label), ['z 1.00 apart', 'volume exactly 2×', 'other trend'], 'trend is shown, not matched');
  const gated = testDef({ ruleVersion: 'test-gated-0', trend: { ...TEST_DEF.trend, gate: true } });
  assert.deepEqual(matched(reference, marks, label, gated), ['z 1.00 apart', 'volume exactly 2×'], 'a gated rule drops the other trend');
  // The lower volume limit: half the reference matches, a hundredth less does not (both high-volume sessions).
  const half = matched({ returnPpm: 20000, rv: 600 }, { 60: { returnPpm: 20000, rv: 300 }, 50: { returnPpm: 20000, rv: 299 } }, { 60: 'exactly half', 50: 'half − 0.01' });
  assert.deepEqual(half, ['exactly half']);
});
