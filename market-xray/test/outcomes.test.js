// Slice 3: outcomes after 1, 3 and 5 trading sessions, and their summaries (OUT).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEventOutcome, summarizeOutcomes, outcomeId, moveOf } from '../src/outcomes.js';
import { compareHistory, reviveHistoryRecord } from '../src/comparison.js';
import { measureOutcomes } from '../src/outcomes.js';
import { buildPriceVolumeEvents, matchFeatures } from '../src/features.js';
import { matchEpisodes } from '../src/matcher.js';
import { comparisonView } from '../src/comparison-display.js';
import { buildSessionCalendar } from '../src/calendar.js';
import { barSeriesFingerprint } from '../src/bars.js';
import { medianOfInts, ratioPpm, toPlainData } from '../src/exact.js';
import { HISTORY_TEXT } from '../src/history-text.js';
import { formatDate } from '../src/time.js';
import { expectCode } from './_support/date-guard.js';
import { testDef, sessionsOf, plantedTable, seriesFrom, stockFor, finalAfter, priceText, expectContractCode, TEST_DEF } from './_support/history-builders.js';

const END = '2026-10-09';
/** z tolerance wide open: these tests are about outcomes, not move sizes. */
const LOOSE = testDef({ ruleVersion: 'test-loose-0', move: { sigmaSessions: 20, statistic: 'sample_sd', zToleranceHundredths: 100000 } });
const POLICY = { latestSessionDate: END, latestFinalBarDate: END };

function compare(seriesList, target = seriesList[0]) {
  const asOf = finalAfter(END);
  const calendar = buildSessionCalendar(seriesList, { asOf, definition: LOOSE });
  return compareHistory({ series: target, calendar, definition: LOOSE, asOf, policy: POLICY });
}

const SERIES_FP = '0123456789abcdef';
const CAL_FP = 'fedcba9876543210';
/** A hand-built outcome from 1000.00: each horizon ppm (a multiple of 10) or null for a missing bar. */
function outcomeInput(episodeId, ppms, over = {}) {
  const dates = ['2026-10-05', '2026-10-07', '2026-10-09'];
  return {
    id: outcomeId(episodeId, SERIES_FP), instrument: stockFor(), episodeId, seriesFingerprint: SERIES_FP, calendarFingerprint: CAL_FP,
    priceBasis: 'source_adjusted', flatBandPpm: 2500,
    reference: { sessionDate: '2026-10-01', sessionIndex: 10, previousClose: '990.00', close: '1000.00', returnPpm: ratioPpm('990.00', '1000.00') },
    horizons: [1, 3, 5].map((sessions, i) => (ppms[i] === null
      ? { sessions, status: 'unavailable', reasonCode: 'missing_session', sessionDate: dates[i], sessionIndex: 10 + sessions }
      : { sessions, status: 'ok', sessionDate: dates[i], sessionIndex: 10 + sessions, close: priceText(100000 + ppms[i] / 10), returnPpm: ppms[i], move: moveOf(ppms[i], 2500) })),
    availableAt: finalAfter('2026-10-09'), sourceId: 'test', provenance: 'observed', ...over,
  };
}

test('OUT-1 horizons count trading sessions: Friday +1 is Monday, and a holiday takes the next bar', () => {
  const holiday = '2026-10-02';
  const sessions = sessionsOf(120, { end: END, skip: [holiday] });
  const back = (day) => sessions.length - 1 - sessions.indexOf(day);
  const rows = plantedTable(5, sessions.length, [[0, 110, 280], [back('2026-10-01'), 100, 300], [back('2026-09-18'), 100, 300]], { sessions, noise: 'quiet' });
  const result = compare([seriesFrom({ rows })]);
  assert.equal(result.status, 'ok');
  const dates = (episodeDate) => {
    const episode = result.matched.episodes.find((e) => e.sessionDate === episodeDate);
    return result.outcomes.find((o) => o.episodeId === episode.id).horizons.map((h) => h.sessionDate);
  };
  assert.deepEqual(dates('2026-09-18'), ['2026-09-21', '2026-09-23', '2026-09-25'], 'a Friday episode: +1 is Monday');
  assert.deepEqual(dates('2026-10-01'), ['2026-10-05', '2026-10-07', '2026-10-09'], 'the holiday on 02 Oct is skipped');
  for (const o of result.outcomes) for (const h of o.horizons) assert.equal(h.sessionIndex, o.reference.sessionIndex + h.sessions);
});

test('OUT-2 returns are exact, band edges classify, and a missing bar makes only that horizon unavailable', () => {
  const edges = makeEventOutcome(outcomeInput('ep:edges', [0, 0, 0], {
    horizons: [
      { sessions: 1, status: 'ok', sessionDate: '2026-10-05', sessionIndex: 11, close: '1002.50', returnPpm: 2500, move: 'higher' },
      { sessions: 3, status: 'ok', sessionDate: '2026-10-07', sessionIndex: 13, close: '997.50', returnPpm: -2500, move: 'lower' },
      { sessions: 5, status: 'ok', sessionDate: '2026-10-09', sessionIndex: 15, close: '1002.49', returnPpm: 2490, move: 'flat' },
    ],
  }));
  assert.deepEqual(edges.horizons.map((h) => h.move), ['higher', 'lower', 'flat']);
  assert.equal(ratioPpm('1000.00', '1002.49'), 2490);
  assert.equal(moveOf(-2499, 2500), 'flat');

  const sessions = sessionsOf(140, { end: END });
  const planted = [[0, 110, 280], [10, 100, 300], [20, 100, 300], [30, 100, 300], [40, 100, 300], [50, 100, 300]];
  const rowsA = plantedTable(9, sessions.length, planted, { sessions, noise: 'quiet' });
  const missing = sessions[sessions.length - 1 - 47];
  const a = seriesFrom({ symbol: 'HINDALCO', rows: rowsA.filter((r) => r.date !== missing) });
  const b = seriesFrom({ symbol: 'TATASTEEL', rows: plantedTable(9, sessions.length, [], { sessions, noise: 'quiet' }) });
  const result = compare([a, b]);
  assert.equal(result.matched.counts.matured, 5);
  const oldest = result.matched.episodes[0];
  assert.equal(oldest.sessionDate, sessions[sessions.length - 1 - 50]);
  const outcome = result.outcomes.find((o) => o.episodeId === oldest.id);
  assert.deepEqual(outcome.horizons.map((h) => h.status), ['ok', 'unavailable', 'ok']);
  assert.deepEqual(outcome.horizons[1], { sessions: 3, status: 'unavailable', sessionDate: missing, sessionIndex: oldest.sessionIndex + 3, reasonCode: 'missing_session' });
  const close = (day) => rowsA.find((r) => r.date === day).close;
  assert.equal(outcome.horizons[0].returnPpm, ratioPpm(close(oldest.sessionDate), close(outcome.horizons[0].sessionDate)));
  const last5 = result.summaries.selections[0].summary;
  assert.deepEqual(last5.horizons.map((h) => h.available), [5, 4, 5]);
  const view = comparisonView(result, { asOf: finalAfter(END), policy: POLICY });
  const counts = view.tables[0].rows[0].cells;
  assert.match(counts[1], / \(4 of 5 with a close\)$/);
  assert.doesNotMatch(counts[0], /with a close/);
  assert.equal(HISTORY_TEXT.outcomeMissing(3, missing), `+3 trading days · ${formatDate(missing)} · no bar for this session`);
  assert.ok(view.examples.some((e) => e.outcomes.includes(HISTORY_TEXT.outcomeMissing(3, missing))), 'the dated example says the bar is missing');
});

test('OUT-3 medians take the middle value or average the two middles; statistics are null when nothing has a close', () => {
  const outcomes = [
    makeEventOutcome(outcomeInput('ep:a', [100, 410, null])),
    makeEventOutcome(outcomeInput('ep:b', [300, 200, null])),
    makeEventOutcome(outcomeInput('ep:c', [200, 100, null])),
    makeEventOutcome(outcomeInput('ep:d', [-30000, 300, null])),
  ];
  const odd = summarizeOutcomes({ outcomes, episodeIds: ['ep:a', 'ep:b', 'ep:c'], definition: LOOSE });
  assert.equal(odd.kind, 'OutcomeSummary');
  assert.equal(odd.n, 3);
  assert.deepEqual(odd.horizons[0], { sessions: 1, available: 3, higher: 0, lower: 0, flat: 3, medianPpm: 200, minPpm: 100, maxPpm: 300 });
  const even = summarizeOutcomes({ outcomes, episodeIds: ['ep:a', 'ep:b', 'ep:c', 'ep:d'], definition: LOOSE });
  assert.equal(even.horizons[1].medianPpm, 250, '(200 + 300) / 2');
  assert.deepEqual([even.horizons[0].minPpm, even.horizons[0].maxPpm, even.horizons[0].lower], [-30000, 300, 1]);
  assert.equal(even.horizons[0].medianPpm, 150);
  assert.deepEqual(even.horizons[2], { sessions: 5, available: 0, higher: 0, lower: 0, flat: 0, medianPpm: null, minPpm: null, maxPpm: null });
  assert.equal(medianOfInts([-5, 0]), -3, 'half away from zero');
  assert.equal(medianOfInts([1, 2]), 2);
  assert.equal(medianOfInts([]), null);
  expectContractCode(assert, () => summarizeOutcomes({ outcomes, episodeIds: ['ep:a', 'ep:zz'], definition: LOOSE }), 'series_mismatch');
  expectContractCode(assert, () => summarizeOutcomes({ outcomes: [...outcomes, outcomes[0]], episodeIds: ['ep:a'], definition: LOOSE }), 'series_mismatch');
});

test('OUT-4 an outcome that disagrees with its closes, dates or availability is refused', () => {
  const good = outcomeInput('ep:x', [500, -600, 2500]);
  assert.equal(makeEventOutcome(good).horizons[2].move, 'higher');
  const tamper = (edit) => { const input = toPlainData(good); edit(input); return () => makeEventOutcome(input); };
  expectContractCode(assert, tamper((i) => { i.horizons[0].returnPpm += 10; }), 'outcome_invalid', 'a changed return');
  expectContractCode(assert, tamper((i) => { i.horizons[1].move = 'higher'; }), 'outcome_invalid', 'a changed classification');
  expectContractCode(assert, tamper((i) => { [i.horizons[0].sessionDate, i.horizons[1].sessionDate] = [i.horizons[1].sessionDate, i.horizons[0].sessionDate]; }), 'outcome_invalid', 'out-of-order dates');
  expectContractCode(assert, tamper((i) => { i.horizons[0].sessionDate = '2026-10-01'; }), 'outcome_invalid', 'a horizon on the episode date');
  expectContractCode(assert, tamper((i) => { i.horizons[2].sessionIndex = 14; }), 'outcome_invalid', 'a horizon at the wrong session');
  expectContractCode(assert, tamper((i) => { i.reference.returnPpm += 1; }), 'outcome_invalid', 'the episode-day change');
  expectContractCode(assert, tamper((i) => { i.id = 'out:other'; }), 'outcome_invalid');
  expectCode(assert, tamper((i) => { i.availableAt = '2026-10-10T07:59:59+05:30'; }), 'availability_before_event');
  assert.equal(makeEventOutcome({ ...good, availableAt: '2026-10-10T08:00:00+05:30' }).availableAt, '2026-10-10T08:00:00+05:30');
  expectCode(assert, tamper((i) => { i.horizons[0].reasonCode = 'missing_session'; }), 'unknown_field');
  expectCode(assert, tamper((i) => { i.horizons[0] = { sessions: 1, status: 'unavailable', reasonCode: 'holiday', sessionDate: '2026-10-05', sessionIndex: 11 }; }), 'bad_enum');
});

test('OUT-5 the same-stock baseline needs 20 matured episodes', () => {
  const sessions = sessionsOf(300, { end: END });
  const run = (normalDays) => {
    const planted = [[0, 100, 280], [200, 100, 300], ...Array.from({ length: normalDays }, (_, i) => [190 - i * 8, 100, 100])];
    const series = seriesFrom({ rows: plantedTable(13, sessions.length, planted, { sessions, noise: 'quiet' }) });
    assert.equal(barSeriesFingerprint(series).length, 16);
    return compare([series]);
  };
  const nineteen = run(18);
  assert.equal(nineteen.matched.counts.matured, 1);
  assert.equal(nineteen.baselineCount, 19);
  assert.equal(nineteen.baselineStatus, 'insufficient');
  assert.equal(nineteen.summaries.baseline, null);
  assert.equal(nineteen.baselineSpan.from, sessions[sessions.length - 1 - 200], 'the baseline starts at the oldest selected episode');
  const view = comparisonView(nineteen, { asOf: finalAfter(END), policy: POLICY });
  assert.deepEqual(view.baseline, { title: 'Same-stock baseline', missing: 'Insufficient comparable history · 19 episodes, 20 needed' });
  const twenty = run(19);
  assert.equal(twenty.baselineCount, 20);
  assert.equal(twenty.baselineStatus, 'sufficient');
  assert.equal(twenty.summaries.baseline.n, 20);
  assert.equal(twenty.baselineOutcomes.length, 20);
  const view20 = comparisonView(twenty, { asOf: finalAfter(END), policy: POLICY });
  assert.match(view20.baseline.title, /^Same-stock baseline · 20 episodes since \d\d [A-Z][a-z]{2} 20\d\d · volume condition removed$/);
  assert.equal(view20.baseline.rows.length, 3);
});

test('OUT-6 measureOutcomes refuses a match set whose criteria are not its rule\'s, so no close after the set\'s reference is measured', () => {
  const days = sessionsOf(260, { end: END });
  const series = seriesFrom({ rows: plantedTable(3, days.length, [[30, 110, 280], [61, 100, 300]], { sessions: days, noise: 'quiet' }) });
  const asOf = finalAfter(END);
  const calendar = buildSessionCalendar([series], { asOf, definition: TEST_DEF });
  const features = matchFeatures(buildPriceVolumeEvents({ series, calendar, definition: TEST_DEF, asOf }));
  const reference = features[days.length - 1 - 30];
  const matchSet = matchEpisodes({ instrument: series.instrument, features, referenceId: reference.eventId, calendar, definition: TEST_DEF, cohort: 'matched', asOf });
  const measure = (set) => measureOutcomes({ matchSet: set, series, calendar, definition: TEST_DEF, asOf, scope: 'selected' });
  const honest = measure(matchSet);
  assert.ok(honest.length > 0);
  for (const o of honest) for (const h of o.horizons) assert.ok(h.sessionIndex <= matchSet.reference.sessionIndex, 'every measured close is at or before the reference');

  // A hand-edited set: the reference moved to the session after its episode and a maturity of 1 session.
  const plain = toPlainData(matchSet);
  const e = plain.episodes[0];
  const newRef = days[e.sessionIndex + 1];
  const newId = e.id.replace(matchSet.reference.sessionDate, newRef);
  plain.reference = { ...plain.reference, sessionIndex: e.sessionIndex + 1, sessionDate: newRef };
  plain.searchWindow = { from: days[e.sessionIndex], to: days[e.sessionIndex], sessions: 1, sessionsWithFeatures: 1, sessionsWithoutBar: 0, firstWithFeatures: days[e.sessionIndex], lastWithFeatures: days[e.sessionIndex] };
  plain.criteria.maturityHorizon = 1;
  plain.episodes = [{ ...e, id: newId, status: 'matured', maturesOn: newRef, remaining: 0 }];
  plain.counts = { found: 1, matured: 1, pending: 0, continuingSessions: 0, suppressedByCooldown: 0 };
  plain.selected = plain.selected.map((sel) => ({ ...sel, ids: [newId] }));
  plain.id = plain.id.replace(matchSet.reference.sessionDate, newRef);
  const forged = reviveHistoryRecord(JSON.stringify(plain));
  assert.equal(forged.ruleVersion, TEST_DEF.ruleVersion, 'the record names the rule but not its maturity');
  expectContractCode(assert, () => measure(forged), 'series_mismatch', 'a maturity of 1 session under a rule whose longest horizon is 5');
  expectContractCode(assert, () => measureOutcomes({ matchSet: forged, series, calendar, definition: TEST_DEF, asOf, scope: 'matured' }), 'series_mismatch');
  // With the rule's maturity the edited episode cannot even be built as matured.
  plain.criteria.maturityHorizon = 5;
  expectContractCode(assert, () => reviveHistoryRecord(JSON.stringify(plain)), 'episode_invalid');
  // Any other criterion that differs from the rule is refused too.
  const loose = toPlainData(matchSet);
  loose.criteria.zToleranceHundredths = 150;
  expectContractCode(assert, () => measure(reviveHistoryRecord(JSON.stringify(loose))), 'series_mismatch', 'a wider z tolerance than the rule');
});
