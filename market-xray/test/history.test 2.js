// Slice 3: the same-stock daily comparison end to end (HIST).
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareHistory, countComparable, comparisonUnavailable, historyCacheKey, reviveComparisonResult, HISTORY_ENGINE_VERSION } from '../src/comparison.js';
import { comparisonView } from '../src/comparison-display.js';
import { matchSetState } from '../src/history-state.js';
import { makeComparisonDefinition, PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { buildSessionCalendar } from '../src/calendar.js';
import { barSeriesFingerprint } from '../src/bars.js';
import {
  percentText, ratioHundredthsText, moveSizeText, dailyComparisonText, staleComparisonText, partialComparisonText, HISTORY_TEXT,
} from '../src/history-text.js';
import { HISTORY_REASON_TEXT } from '../src/history-reasons.js';
import { FIXTURE_HISTORY, FIXTURE_HISTORY_POLICY } from '../src/history-fixtures.js';
import { FIXTURE_AS_OF } from '../src/fixtures.js';
import { toPlainData } from '../src/exact.js';
import { isRegistered } from '../src/registry.js';
import { expectCode } from './_support/date-guard.js';
import { TEST_DEF, sessionsOf, plantedTable, seriesFrom, stockFor, finalAfter, withDateGuard, expectContractCode } from './_support/history-builders.js';

const END = '2026-10-09';
const PLANTED = [[0, 110, 280], [3, 100, 300], [60, 100, 300], [120, 100, 300], [180, 100, 300]];
const POLICY = { latestSessionDate: END, latestFinalBarDate: END };

/** 560 sessions (more than the two-year window plus the feature warm-up) of random daily moves with planted matches. */
const ROWS = () => plantedTable(3, 560, PLANTED, { end: END });

function scenario({ rows = ROWS(), others = [], asOf = finalAfter(END), symbol = 'HINDALCO', definition = TEST_DEF } = {}) {
  const series = seriesFrom({ symbol, rows });
  const calendar = buildSessionCalendar([series, ...others], { asOf, definition });
  return { series, calendar, asOf, definition, args: { series, calendar, definition, asOf, policy: POLICY } };
}

const run = (s, over = {}) => compareHistory({ ...s.args, ...over });

/** Every string in a view, flattened. */
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (typeof value === 'object' && value !== null) for (const v of Object.values(value)) strings(v, out);
  return out;
}

test('HIST-1 the rule is validated: cooldown against horizons, threshold ranges and unknown keys', () => {
  const plain = () => toPlainData(TEST_DEF);
  const def = makeComparisonDefinition(plain());
  assert.ok(isRegistered(def));
  assert.equal(def.kind, 'ComparisonDefinition');
  expectContractCode(assert, () => makeComparisonDefinition({ ...plain(), episodes: { trigger: 'enter', cooldownSessions: 4 } }), 'episode_invalid');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), volume: { ...plain().volume, lowAtMostHundredths: 100 } }), 'bad_enum');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), volume: { ...plain().volume, highAtLeastHundredths: 100 } }), 'bad_enum');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), volume: { ...plain().volume, shortSessionBelowHundredths: 60 } }), 'bad_enum');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), flatBandPpm: 0 }), 'bad_enum');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), horizons: [1, 5, 3] }), 'bad_enum');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), searchWindow: { calendarYears: 6, fetchMarginDays: 75 } }), 'bad_enum');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), priceBasis: 'as_traded' }), 'bad_enum');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), trend: { ...plain().trend, gate: 'no' } }), 'bad_type');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), extra: 1 }), 'unknown_field');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), volume: { ...plain().volume, mean: true } }), 'unknown_field');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), ...JSON.parse('{"__proto__": 1}') }), 'unknown_field', 'an own __proto__ key');
  expectCode(assert, () => makeComparisonDefinition({ ...plain(), status: 'draft' }), 'bad_enum');
});

test('HIST-2 a comparison is deterministic, reads no clock and ignores the host time zone', () => {
  const s = scenario();
  const first = run(s);
  assert.equal(first.status, 'ok');
  assert.deepEqual([first.matched.counts.matured, first.matched.counts.pending], [3, 1]);
  assert.equal(JSON.stringify(run(scenario())), JSON.stringify(first), 'two runs from fresh inputs');
  const guarded = withDateGuard(() => {
    const result = run(scenario());
    comparisonView(result, { asOf: s.asOf, policy: POLICY });
    countComparable(s.args);
    return result;
  });
  assert.equal(JSON.stringify(guarded), JSON.stringify(first));
  const original = process.env.TZ;
  const texts = [];
  try {
    for (const tz of ['UTC', 'America/New_York', 'America/St_Johns']) {
      process.env.TZ = tz;
      texts.push(JSON.stringify(run(scenario())) + JSON.stringify(comparisonView(run(scenario()), { asOf: s.asOf, policy: POLICY })));
    }
  } finally {
    // Assigning undefined would store the string 'undefined', an invalid zone for later tests.
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
  assert.equal(new Set(texts).size, 1, 'identical in UTC, New York and St Johns');
});

test('HIST-3 the cache key follows its inputs, one revised bar, and another stock revising the calendar', () => {
  const s = scenario();
  const result = run(s);
  const parts = { instrument: s.series.instrument, referenceDate: END, ruleVersion: 'test-hist-0', seriesFingerprint: barSeriesFingerprint(s.series), calendarFingerprint: s.calendar.fingerprint };
  assert.equal(result.cacheKey, historyCacheKey(parts));
  assert.equal(result.id, result.cacheKey);
  assert.equal(result.cacheKey, `hist:NSE%3AEQ%3AHINDALCO%3AEQ:${END}:test-hist-0:${parts.seriesFingerprint}:${parts.calendarFingerprint}:${HISTORY_ENGINE_VERSION}`);
  const keys = new Set([historyCacheKey(parts),
    historyCacheKey({ ...parts, instrument: stockFor('TATASTEEL') }), historyCacheKey({ ...parts, referenceDate: '2026-10-08' }),
    historyCacheKey({ ...parts, ruleVersion: 'test-hist-1' }), historyCacheKey({ ...parts, seriesFingerprint: '0000000000000001' }),
    historyCacheKey({ ...parts, calendarFingerprint: '0000000000000001' }), historyCacheKey({ ...parts, referenceDate: null })]);
  assert.equal(keys.size, 7);
  expectCode(assert, () => historyCacheKey({ ...parts, seriesFingerprint: 'XYZ' }), 'bad_type');

  const rows = ROWS();
  rows[400] = { ...rows[400], volume: rows[400].volume + 1 };
  assert.notEqual(run(scenario({ rows })).cacheKey, result.cacheKey, 'one revised bar');

  // HINDALCO has no bar on `gap`; ITC does. While TATASTEEL also has one, two of three traded and it is a session.
  const sessions = sessionsOf(560, { end: END });
  const gap = sessions[400];
  const own = ROWS().filter((r) => r.date !== gap);
  const quiet = () => plantedTable(8, 560, [], { sessions, noise: 'quiet' });
  const c = seriesFrom({ symbol: 'ITC', rows: quiet() });
  const before = scenario({ rows: own, others: [seriesFrom({ symbol: 'TATASTEEL', rows: quiet() }), c] });
  const after = scenario({ rows: own, others: [seriesFrom({ symbol: 'TATASTEEL', rows: quiet().filter((r) => r.date !== gap) }), c] });
  assert.equal(before.calendar.basis, 'universe');
  assert.ok(before.calendar.sessions.includes(gap) && !after.calendar.sessions.includes(gap));
  assert.notEqual(after.calendar.fingerprint, before.calendar.fingerprint);
  const [x, y] = [run(before), run(after)];
  assert.equal(x.seriesFingerprint, y.seriesFingerprint, 'the stock itself did not change');
  assert.notEqual(x.calendarFingerprint, y.calendarFingerprint);
  assert.notEqual(x.cacheKey, y.cacheKey, "another stock's revision changes the key");
});

test('HIST-4 references after asOf or not final are refused; missing, featureless and refused references are unavailable', () => {
  const s = scenario();
  expectCode(assert, () => run(s, { referenceDate: '2026-10-12' }), 'time_order', 'a reference after asOf');
  const evening = '2026-10-09T20:00:00+05:30';
  expectCode(assert, () => compareHistory({ ...s.args, asOf: evening, policy: { latestSessionDate: END, latestFinalBarDate: '2026-10-08' }, referenceDate: END }), 'time_order', 'not final yet');
  expectCode(assert, () => compareHistory({ ...s.args, policy: { latestSessionDate: END } }), 'ctx_required');
  const later = scenario({ asOf: '2026-10-11T09:00:00+05:30' });
  const saturday = compareHistory({ ...later.args, referenceDate: '2026-10-10' });
  assert.equal(saturday.status, 'unavailable');
  assert.equal(saturday.reasonCode, 'missing_session');
  assert.equal(saturday.reference, null);
  const featureless = run(s, { referenceDate: s.calendar.sessions[10] });
  assert.deepEqual([featureless.status, featureless.reasonCode], ['unavailable', 'baseline_missing']);
  assert.deepEqual([featureless.outcomes, featureless.summaries, featureless.baselineSpan], [[], { selections: [], baseline: null }, null]);
  const rows = ROWS();
  const refused = scenario({ rows: rows.slice(0, -1) });
  const refusedSeries = seriesFrom({ rows: rows.slice(0, -1), excluded: [{ date: END, reason: 'close_differs' }] });
  const refusedResult = compareHistory({ ...refused.args, series: refusedSeries, calendar: buildSessionCalendar([refusedSeries], { asOf: refused.asOf, definition: TEST_DEF }) });
  assert.deepEqual([refusedResult.status, refusedResult.reasonCode], ['unavailable', 'bars_refused']);

  const missing = comparisonUnavailable({ instrument: s.series.instrument, definition: TEST_DEF, asOf: s.asOf, reasonCode: 'bars_refused', provenance: 'observed', sourceId: 'daily-bars' });
  assert.ok(isRegistered(missing));
  assert.equal(missing.kind, 'ComparisonResult');
  assert.deepEqual([missing.status, missing.reasonCode, missing.seriesFingerprint, missing.calendarFingerprint, missing.referenceDate], ['unavailable', 'bars_refused', '0000000000000000', '0000000000000000', null]);
  assert.match(missing.cacheKey, /^hist:NSE%3AEQ%3AHINDALCO%3AEQ:-:test-hist-0:0{16}:0{16}:hist-engine-1$/);
  assert.equal(comparisonUnavailable({ instrument: s.series.instrument, definition: TEST_DEF, asOf: s.asOf, reasonCode: 'missing_session', provenance: 'observed', sourceId: 'daily-bars', referenceDate: END }).referenceDate, END);
  assert.equal(comparisonUnavailable({ instrument: s.series.instrument, definition: PROPOSED_COMPARISON, asOf: s.asOf, reasonCode: 'bars_refused', provenance: 'observed', sourceId: 'daily-bars' }).availableAt,
    PROPOSED_COMPARISON.availableAt, 'never available before its rule');
  expectCode(assert, () => comparisonUnavailable({ instrument: s.series.instrument, definition: TEST_DEF, asOf: s.asOf, reasonCode: 'stale', provenance: 'observed', sourceId: 'daily-bars' }), 'bad_enum');
  const view = comparisonView(missing, { asOf: s.asOf, policy: { latestSessionDate: END } });
  assert.deepEqual(toPlainData(view), { available: false, demo: false, status: 'Unavailable · daily bars failed their check', missing: 'Unavailable · daily bars failed their check' });
});

test('HIST-5 history wording: dated statuses, signed percentages, ratios in hundredths, adjusted closes, never Live', () => {
  assert.equal(dailyComparisonText('2026-10-09'), 'Daily comparison · based on 09 Oct 2026');
  assert.equal(staleComparisonText('2026-10-09'), 'Stale · based on 09 Oct 2026');
  assert.equal(partialComparisonText(480, 500), 'Partial coverage · 480/500 sessions');
  assert.equal(percentText(11500), '+1.15%');
  assert.equal(percentText(-4200), '−0.42%');
  assert.equal(percentText(0), '0.00%');
  assert.equal(percentText(-49), '0.00%', 'rounds to zero without a sign');
  assert.equal(percentText(50), '+0.01%');
  assert.equal(percentText(-15938), '−1.59%');
  assert.equal(ratioHundredthsText(280), '2.80×');
  assert.equal(moveSizeText(-140), '1.40× usual daily move');
  assert.equal(HISTORY_TEXT.reference('up', 11500, 280, 140, 'up'), 'Price rising +1.15% · Full-session volume 2.80× the 20-session median · 1.40× usual daily move · prior 20 sessions rising');
  assert.equal(HISTORY_TEXT.outcome(3, '2024-10-03', { minor: 51720, scale: 2 }, 9400), '+3 trading days · 03 Oct 2024 · ₹517.20 adjusted close · +0.94%');
  assert.equal(HISTORY_TEXT.adjustedClose({ minor: 88600, scale: 2 }), '₹886.00 adjusted close');
  assert.equal(HISTORY_TEXT.ruleDirection(2500), 'Same price direction · flat means within ±0.25%');
  assert.equal(HISTORY_TEXT.ruleDirection(100000), 'Same price direction · flat means within ±10.00%');
  assert.equal(HISTORY_TEXT.ruleDirection(50), 'Same price direction · flat means within ±0.01%');
  assert.equal(HISTORY_TEXT.ruleDirection(40), 'Same price direction · flat means within ±0.00%', 'a band below 0.005% rounds at displayed precision, never to ±.00%');
  assert.equal(HISTORY_TEXT.ruleVolume.high(200, 2), "Full-session volume 2.00× the 20-session median or more, and within a factor of 2 of this session's");
  assert.equal(HISTORY_TEXT.ruleVolume.ordinary(60, 200, 2), "Full-session volume between 0.61× and 1.99× the 20-session median, and within a factor of 2 of this session's");
  assert.equal(HISTORY_TEXT.ruleMove(100), "Daily move within 1.00 of this session's, in units of the prior 20-session standard deviation");
  assert.equal(HISTORY_TEXT.ruleVersion('hist-daily-1', 'proposed'), 'Rule hist-daily-1 · proposed, not validated');
  assert.equal(HISTORY_TEXT.found(1, 1, 0), '1 comparable episode · 1 with all outcomes · 0 pending');
  const s = scenario();
  const views = [comparisonView(run(s), { asOf: s.asOf, policy: POLICY }),
    ...Object.values(FIXTURE_HISTORY).map((r) => comparisonView(r, { asOf: FIXTURE_AS_OF, policy: FIXTURE_HISTORY_POLICY }))];
  const all = strings(views);
  const rupees = all.filter((t) => t.includes('₹'));
  assert.ok(rupees.length > 20);
  for (const t of rupees) {
    for (const m of t.matchAll(/₹[0-9,.]+/g)) assert.equal(t.slice(m.index + m[0].length, m.index + m[0].length + 15), ' adjusted close', t);
  }
  assert.ok(strings(views[0].rules).includes('Prior trend shown, not matched'));
  for (const t of [...all, ...strings(HISTORY_TEXT), ...Object.values(HISTORY_REASON_TEXT)]) {
    assert.doesNotMatch(t, /\bLive\b/, t);
    assert.doesNotMatch(t, /\b(win|wins|winning|winner|winners)\b|probab|chance|likely|predict|signal/i, t);
  }
  assert.ok(all.some((t) => /\d\.\d\d×/.test(t)), 'ratios in hundredths');
});

test('HIST-6 match set states, the evening window, and the required latestFinalBarDate', () => {
  const s = scenario();
  const ms = run(s).matched;
  const at = (asOf, policy) => matchSetState(ms, { asOfMs: Date.parse(asOf), policy });
  assert.deepEqual(toPlainData(at('2026-10-10T07:59:59+05:30', POLICY)), { state: 'unavailable', reason: { code: 'not_yet_available' } });
  assert.deepEqual(toPlainData(at('2026-10-13T09:00:00+05:30', { latestSessionDate: '2026-10-12', latestFinalBarDate: '2026-10-12' })), { state: 'stale', reason: { code: 'stale' } });
  assert.deepEqual(toPlainData(at(s.asOf, POLICY)), { state: 'historical', reason: { code: 'daily_comparison' } });
  expectCode(assert, () => at(s.asOf, { latestSessionDate: END }), 'ctx_required');
  const sessions = sessionsOf(560, { end: END });
  const gapped = scenario({ rows: ROWS().filter((r) => r.date !== sessions[400]),
    others: [seriesFrom({ symbol: 'TATASTEEL', rows: plantedTable(4, 560, [], { sessions, noise: 'quiet' }) })] });
  const partial = run(gapped);
  assert.deepEqual(toPlainData(matchSetState(partial.matched, { asOfMs: Date.parse(s.asOf), policy: POLICY })), { state: 'partial', reason: { code: 'below_expected' } });
  const sw = partial.matched.searchWindow;
  assert.equal(comparisonView(partial, { asOf: s.asOf, policy: POLICY }).status, `Partial coverage · ${sw.sessionsWithFeatures}/${sw.sessions} sessions`);
  assert.equal(comparisonView(run(s), { asOf: '2026-10-13T09:00:00+05:30', policy: { latestSessionDate: '2026-10-12', latestFinalBarDate: '2026-10-12' } }).status,
    'Stale · based on 09 Oct 2026');

  const evening = '2026-10-12T22:00:00+05:30';
  const e = scenario({ asOf: evening });
  const policy = { latestSessionDate: '2026-10-12', latestFinalBarDate: END };
  const view = comparisonView(compareHistory({ ...e.args, policy }), { asOf: evening, policy });
  assert.equal(view.status, 'Daily comparison · based on 09 Oct 2026');
  assert.equal(view.barNotFinal, '12 Oct 2026 · daily bar not final yet');
  assert.equal(view.demo, false);
  expectCode(assert, () => comparisonView(run(s), { asOf: s.asOf, policy: { latestSessionDate: END } }), 'ctx_required');
  expectCode(assert, () => comparisonView(run(s), { asOf: s.asOf, policy: { latestSessionDate: END, latestFinalBarDate: '2026-10-12' } }), 'time_order');
  expectCode(assert, () => comparisonView(run(s), { asOf: '2026-10-10T07:00:00+05:30', policy: POLICY }), 'time_order', 'before the result was available');
  expectCode(assert, () => comparisonView(toPlainData(run(s)), { asOf: s.asOf, policy: POLICY }), 'unvalidated_record');
  expectCode(assert, () => comparisonView(run(s), { asOf: s.asOf, policy: POLICY, extra: 1 }), 'unknown_ctx_key');
});

test('HIST-7 a result revives from JSON; a tampered summary, cache key, provenance, source or asOf is refused', () => {
  const s = scenario();
  const result = run(s);
  const json = JSON.stringify(result);
  assert.equal(result.outcomes.length, 3);
  const revived = reviveComparisonResult(json);
  assert.notEqual(revived, result);
  assert.deepEqual(revived, result);
  assert.ok(isRegistered(revived) && isRegistered(revived.matched) && isRegistered(revived.outcomes[0]) && isRegistered(revived.instrument));
  assert.equal(JSON.stringify(revived), json);
  assert.deepEqual(reviveComparisonResult(result), result, 'a registered result revives from a plain copy');
  const unavailable = run(s, { referenceDate: s.calendar.sessions[10] });
  assert.deepEqual(reviveComparisonResult(JSON.stringify(unavailable)), unavailable);
  const tamper = (edit) => { const data = JSON.parse(json); edit(data); return () => reviveComparisonResult(JSON.stringify(data)); };
  expectContractCode(assert, tamper((d) => { d.summaries.selections[0].summary.horizons[0].medianPpm += 10; }), 'series_mismatch', 'a tampered summary');
  expectContractCode(assert, tamper((d) => { d.cacheKey = d.cacheKey.replace(END, '2026-10-08'); }), 'series_mismatch', 'a tampered cache key');
  expectContractCode(assert, tamper((d) => { d.id = 'hist:other'; }), 'series_mismatch');
  expectContractCode(assert, tamper((d) => { d.baselineCount += 1; }), 'series_mismatch');
  expectContractCode(assert, tamper((d) => { d.outcomes.pop(); }), 'series_mismatch', 'a dropped outcome');
  expectContractCode(assert, tamper((d) => { d.engineVersion = 'hist-engine-0'; }), 'series_mismatch');
  expectContractCode(assert, tamper((d) => { d.outcomes[0].horizons[0].returnPpm += 1; }), 'outcome_invalid');
  // The top-level provenance decides the 'Demo data' label, so it must agree with every nested record.
  expectContractCode(assert, tamper((d) => { d.provenance = 'synthetic'; }), 'series_mismatch', 'observed relabelled synthetic');
  const demo = JSON.parse(JSON.stringify(FIXTURE_HISTORY.HINDALCO));
  assert.equal(demo.provenance, 'synthetic');
  demo.provenance = 'observed';
  expectContractCode(assert, () => reviveComparisonResult(JSON.stringify(demo)), 'series_mismatch', 'demo data relabelled observed');
  expectContractCode(assert, tamper((d) => { d.sourceId = 'daily-bars'; }), 'series_mismatch', 'another source');
  expectContractCode(assert, tamper((d) => { d.asOf = '2026-10-10T07:59:59+05:30'; }), 'series_mismatch', 'dated before its match sets');
  expectCode(assert, tamper((d) => { d.kind = 'HistoricalMatchSet'; }), 'bad_enum');
  expectCode(assert, tamper((d) => { d.extra = 1; }), 'unknown_field');
});
