// Slice 3: what the matcher can see, and the rule freeze (BOUND).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchEpisodes } from '../src/matcher.js';
import { buildPriceVolumeEvents, matchFeatures } from '../src/features.js';
import { buildSessionCalendar } from '../src/calendar.js';
import { measureOutcomes } from '../src/outcomes.js';
import { compareHistory, countComparable } from '../src/comparison.js';
import { PROPOSED_COMPARISON, RULE_VERSIONS, HISTORY_RULE_VERSION, makeComparisonDefinition } from '../src/comparison-definition.js';
import { toPlainData } from '../src/exact.js';
import { importGraph, importSpecifiers } from './_support/imports.js';
import { expectCode } from './_support/date-guard.js';
import { TEST_DEF, featureTable, plantedTable, seriesFrom, finalAfter } from './_support/history-builders.js';

const END = '2026-10-09';
const PLANTED = [[0, 110, 280], [60, 100, 300], [120, 100, 300], [180, 100, 300]];

function scenario({ rows = plantedTable(3, 260, PLANTED, { end: END, noise: 'quiet' }), definition = TEST_DEF, asOf = finalAfter(END), policy } = {}) {
  const series = seriesFrom({ rows });
  const calendar = buildSessionCalendar([series], { asOf, definition });
  return { rows, series, calendar, definition, asOf, policy: policy ?? { latestSessionDate: END, latestFinalBarDate: END } };
}

test('BOUND-1 the matcher imports none of the bar, feature, outcome, comparison or evidence modules', () => {
  const graph = importGraph(new URL('../src/matcher.js', import.meta.url));
  for (const banned of ['./bars.js', './features.js', './outcomes.js', './comparison.js', './evidence.js', './calendar.js', './display.js', './index.js']) {
    assert.ok(!graph.has(banned), `matcher.js reaches ${banned}`);
  }
  const direct = importSpecifiers(readFileSync(new URL('../src/matcher.js', import.meta.url), 'utf8')).sort();
  assert.deepEqual(direct, ['./comparison-definition.js', './errors.js', './exact.js', './history-codes.js', './instrument.js', './registry.js', './time.js', './validate.js']);
});

const BANNED_KEYS = new Set(['close', 'open', 'high', 'low', 'previousClose', 'returnPpm', 'observation', 'volume', 'price']);
function keysOf(value, out = new Set()) {
  if (Array.isArray(value)) for (const v of value) keysOf(v, out);
  else if (typeof value === 'object' && value !== null) for (const [k, v] of Object.entries(value)) { out.add(k); keysOf(v, out); }
  return out;
}

test('BOUND-2 match features and match sets hold no prices, returns or volumes; events are refused', () => {
  const s = scenario();
  const result = compareHistory({ series: s.series, calendar: s.calendar, definition: s.definition, asOf: s.asOf, policy: s.policy });
  assert.equal(result.status, 'ok');
  assert.equal(result.matched.counts.matured, 3);
  const events = buildPriceVolumeEvents({ series: s.series, calendar: s.calendar, definition: s.definition, asOf: s.asOf });
  const features = matchFeatures(events);
  for (const [name, value] of [['MatchFeatures', features], ['matched', result.matched], ['baseline', result.baseline]]) {
    const found = [...keysOf(value)].filter((k) => BANNED_KEYS.has(k));
    assert.deepEqual(found, [], `${name} holds ${found.join(', ')}`);
  }
  assert.ok(keysOf(events).has('close'), 'the events themselves do hold closes');
  const args = { instrument: s.series.instrument, referenceId: events.at(-1).id, calendar: s.calendar, definition: s.definition, cohort: 'matched', asOf: s.asOf };
  expectCode(assert, () => matchEpisodes({ ...args, features: events }), 'bad_type');
  expectCode(assert, () => matchEpisodes({ ...args, features: [...features.slice(0, -1), events.at(-1)] }), 'bad_type');
  expectCode(assert, () => matchEpisodes({ ...args, features: JSON.parse(JSON.stringify(features)) }), 'bad_type');
});

function randomSpecs(seed, n) {
  let x = seed >>> 0;
  const next = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x; };
  return Array.from({ length: n }, () => ({ returnPpm: ((next() % 6001) - 3000) * 10, rv: 20 + (next() % 400) }));
}

test('BOUND-3 whether session k triggers never depends on features after k', () => {
  const n = 300;
  const REF = { returnPpm: 20000, rv: 280 };
  for (let seed = 1; seed <= 5; seed++) {
    const base = randomSpecs(seed, n);
    const table = (specs) => featureTable({ n, end: END, spec: (i) => (i === n - 1 ? REF : specs[i]) });
    const run = (t, cohort) => matchEpisodes({ instrument: t.instrument, features: t.features, referenceId: t.features.at(-1).eventId, calendar: t.calendar,
      definition: PROPOSED_COMPARISON, cohort, asOf: t.series.availableAt });
    const full = table(base);
    const fullRuns = { matched: run(full, 'matched'), baseline: run(full, 'baseline') };
    assert.ok(fullRuns.matched.counts.found > 3, `seed ${seed} finds episodes`);
    for (let k = 20; k < n - 1; k += 20) {
      const later = randomSpecs(seed * 1000 + k, n);
      const variant = table(base.map((spec, i) => (i <= k ? spec : later[i])));
      for (const cohort of ['matched', 'baseline']) {
        const upToK = (ms) => ms.episodes.filter((e) => e.sessionIndex <= k);
        assert.deepEqual(upToK(run(variant, cohort)), upToK(fullRuns[cohort]), `seed ${seed}, k ${k}, ${cohort}`);
      }
    }
  }
});

test('BOUND-4 a one-paisa change three sessions after an episode changes that outcome, not the match set', () => {
  const s = scenario();
  const before = compareHistory({ series: s.series, calendar: s.calendar, definition: s.definition, asOf: s.asOf, policy: s.policy });
  const n = s.rows.length;
  const plus3 = n - 1 - 120 + 3;
  const rows = s.rows.map((r, i) => {
    if (i !== plus3) return r;
    const [whole, frac] = r.close.split('.');
    const paise = Number(whole) * 100 + Number(frac) + 1;
    const close = `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
    return { ...r, close, high: Number(r.high) >= Number(close) ? r.high : close };
  });
  const t = scenario({ rows });
  const after = compareHistory({ series: t.series, calendar: t.calendar, definition: t.definition, asOf: t.asOf, policy: t.policy });
  assert.notEqual(after.seriesFingerprint, before.seriesFingerprint);
  // Event ids name the series fingerprint, so they change with any revision; everything else is identical.
  const withoutEventIds = (v) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'eventId' ? undefined : x)));
  for (const field of ['episodes', 'counts', 'selected', 'reference', 'searchWindow', 'criteria']) {
    assert.deepEqual(withoutEventIds(after.matched[field]), withoutEventIds(before.matched[field]), `matched.${field}`);
  }
  assert.equal(after.matched.episodes.length, 3);
  const events = buildPriceVolumeEvents({ series: t.series, calendar: t.calendar, definition: t.definition, asOf: t.asOf });
  for (const i of [plus3, plus3 + 1]) assert.notEqual(events[i].features.volumeRegime, 'high', 'the revised sessions still do not match');
  const episode = before.matched.episodes.find((e) => e.sessionIndex === n - 1 - 120);
  const old = before.outcomes.find((o) => o.episodeId === episode.id);
  const now = after.outcomes.find((o) => o.episodeId === episode.id);
  assert.notDeepEqual(now.horizons[1], old.horizons[1], 'the +3 outcome changed');
  assert.equal(now.horizons[1].returnPpm > old.horizons[1].returnPpm, true);
  assert.deepEqual(now.horizons[0], old.horizons[0]);
  assert.deepEqual(now.horizons[2], old.horizons[2]);
});

test('BOUND-5 the proposed rule and the rule versions are pinned', () => {
  assert.equal(HISTORY_RULE_VERSION, 'hist-daily-1');
  assert.deepEqual(toPlainData(PROPOSED_COMPARISON), {
    kind: 'ComparisonDefinition', id: 'comparison-hist-daily-1', ruleVersion: 'hist-daily-1', status: 'proposed', priceBasis: 'source_adjusted', flatBandPpm: 2500,
    volume: { baselineSessions: 20, baselineSpanMax: 30, statistic: 'median', highAtLeastHundredths: 200, lowAtMostHundredths: 60, toleranceFactor: 2, shortSessionBelowHundredths: 40 },
    move: { sigmaSessions: 20, statistic: 'sample_sd', zToleranceHundredths: 100 },
    trend: { sessions: 20, bandHundredths: 50, gate: false },
    episodes: { trigger: 'enter', cooldownSessions: 5 },
    horizons: [1, 3, 5],
    selection: { sizes: [5, 10], order: 'most_recent_matured' },
    searchWindow: { calendarYears: 2, fetchMarginDays: 75 },
    baseline: { removes: 'volume', minSample: 20, span: 'from_oldest_selected' },
    availableAt: '2026-10-13T00:00:00+05:30',
    note: 'Thresholds chosen from session and episode counts only, before any outcome was computed (PLAN_SLICE3.md).',
  });
  assert.ok(Object.isFrozen(PROPOSED_COMPARISON) && Object.isFrozen(PROPOSED_COMPARISON.volume));
  assert.deepEqual(toPlainData(RULE_VERSIONS), [{ ruleVersion: 'hist-daily-1', availableAt: '2026-10-13T00:00:00+05:30', status: 'proposed', note: 'first proposed rule' }]);
  assert.ok(Object.isFrozen(RULE_VERSIONS) && Object.isFrozen(RULE_VERSIONS[0]));
  const moved = { ...toPlainData(PROPOSED_COMPARISON), availableAt: '2026-10-12T00:00:00+05:30' };
  expectCode(assert, () => makeComparisonDefinition(moved), 'bad_enum', 'a published rule cannot move its freeze instant');
});

test('BOUND-6 before the freeze, outcomes are refused while counting is allowed', () => {
  const asOf = '2026-10-12T22:00:00+05:30';
  const s = scenario({ definition: PROPOSED_COMPARISON, asOf, policy: { latestSessionDate: '2026-10-12', latestFinalBarDate: END } });
  const args = { series: s.series, calendar: s.calendar, definition: PROPOSED_COMPARISON, asOf, policy: s.policy };
  expectCode(assert, () => compareHistory(args), 'time_order');
  const counts = countComparable(args);
  assert.equal(counts.status, 'ok');
  assert.equal(counts.matched.matured, 3);
  assert.equal(countComparable({ ...args, windowYears: 1 }).searchWindow.from, '2025-10-09');
  const events = buildPriceVolumeEvents({ series: s.series, calendar: s.calendar, definition: PROPOSED_COMPARISON, asOf });
  const matchSet = matchEpisodes({ instrument: s.series.instrument, features: matchFeatures(events), referenceId: events.at(-1).id, calendar: s.calendar,
    definition: PROPOSED_COMPARISON, cohort: 'matched', asOf });
  assert.equal(matchSet.counts.matured, 3);
  expectCode(assert, () => measureOutcomes({ matchSet, series: s.series, calendar: s.calendar, definition: PROPOSED_COMPARISON, asOf, scope: 'selected' }), 'time_order');
  expectCode(assert, () => compareHistory({ ...args, asOf: '2026-10-12T23:59:59+05:30' }), 'time_order', 'one second before the freeze');
  const frozen = compareHistory({ ...args, asOf: '2026-10-13T00:00:00+05:30' });
  assert.equal(frozen.status, 'ok', 'at the freeze instant outcomes are computed');
  assert.equal(frozen.availableAt, '2026-10-13T00:00:00+05:30', 'the later of the series and the rule');
});
