// Slice 3: per-session price and volume features (FEAT).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPriceVolumeEvents, makePriceVolumeEvent, matchFeatures, directionOf, regimeOf, trendCategoryOf, volatilityStats, volumeRatioHundredths,
} from '../src/features.js';
import { buildSessionCalendar } from '../src/calendar.js';
import { MAX_BAR_VOLUME } from '../src/bars.js';
import { ratioPpm, divRoundHalfAway, isqrt, medianOfInts, toPlainData } from '../src/exact.js';
import { isRegistered } from '../src/registry.js';
import { expectCode } from './_support/date-guard.js';
import { TEST_DEF, sessionsOf, plantedTable, seriesFrom, finalAfter, expectContractCode } from './_support/history-builders.js';

const END = '2026-03-31';
const quiet = (sessions, over = {}) => plantedTable(7, sessions.length, [], { sessions, noise: 'quiet', ...over });

/** Events of one series on its own (single-series) calendar, or on a given universe. */
function eventsOf(series, universe = [series]) {
  const asOf = universe.map((s) => s.availableAt).sort().at(-1);
  const calendar = buildSessionCalendar(universe, { asOf, definition: TEST_DEF });
  return buildPriceVolumeEvents({ series, calendar, definition: TEST_DEF, asOf });
}

/** Closes alternating exactly +1% and −1% at 8 decimals, from 100. */
function alternatingCloses(n) {
  const closes = [10000000000n];
  for (let i = 1; i < n; i++) closes.push((closes[i - 1] * (i % 2 === 1 ? 101n : 99n) * 2n + 100n) / 200n);
  return closes;
}
const text8 = (minor) => `${minor / 100000000n}.${String(minor % 100000000n).padStart(8, '0')}`;
function rowsFromCloses(sessions, closes, volume = 1000) {
  return sessions.map((date, i) => {
    const c = text8(closes[i]);
    return { date, open: c, high: c, low: c, close: c, volume: typeof volume === 'function' ? volume(i) : volume };
  });
}

test('FEAT-1 daily changes are exact parts per million, and ±0.25% is the flat band edge', () => {
  assert.equal(ratioPpm('900.35', '886.00'), -15938);
  assert.equal(ratioPpm('100.00', '100.25'), 2500);
  assert.equal(ratioPpm('100.00', '99.75'), -2500);
  assert.equal(ratioPpm('100.00', '100.24'), 2400);
  assert.equal(ratioPpm('3.00', '3.01'), 3333);
  assert.equal(ratioPpm('7.00', '7.01'), 1429);
  assert.equal(ratioPpm('100', '100.0000001'), 0, 'scales are aligned before dividing');
  assert.equal(directionOf(2500, TEST_DEF), 'up');
  assert.equal(directionOf(-2500, TEST_DEF), 'down');
  assert.equal(directionOf(2400, TEST_DEF), 'flat');
  const sessions = sessionsOf(30, { end: END });
  const rows = quiet(sessions);
  const close = priceOf(rows[28].close, -15938);
  rows[29] = { ...rows[29], open: rows[28].close, high: rows[28].close, low: close, close };
  const last = eventsOf(seriesFrom({ rows })).at(-1);
  assert.equal(last.features.returnPpm, ratioPpm(rows[28].close, rows[29].close));
  assert.ok(Math.abs(last.features.returnPpm + 15938) < 15, 'about -1.59%');
  assert.equal(last.features.direction, 'down');
  assert.equal(last.observation.previousSessionDate, sessions[28]);
  assert.deepEqual(last.observation.volume, { value: 1000000, unit: 'shares', segment: 'EQ' });
});

function priceOf(prevText, ppm) {
  const [i, f] = prevText.split('.');
  const paise = Number(i) * 100 + Number(f);
  const next = Math.round((paise * (1000000 + ppm)) / 1000000);
  return `${Math.floor(next / 100)}.${String(next % 100).padStart(2, '0')}`;
}

test('FEAT-2 the volume ratio uses the two middle volumes of the last 20 valid sessions', () => {
  const prior = Array.from({ length: 20 }, (_, i) => (i + 1) * 1000);
  const sorted = [...prior].sort((a, b) => a - b);
  assert.equal(sorted[9] + sorted[10], 21000, 'M2 is the sum of the 10th and 11th smallest');
  assert.equal(volumeRatioHundredths(21000, 21000), 200);
  assert.equal(volumeRatioHundredths(20948, 21000), 200);
  assert.equal(volumeRatioHundredths(20947, 21000), 199);
  const sessions = sessionsOf(42, { end: END });
  const shuffled = [7, 13, 1, 20, 4, 16, 9, 11, 2, 18, 5, 14, 10, 3, 19, 6, 12, 17, 8, 15].map((n) => n * 1000);
  const volumeAt = (V) => (i) => (i === 40 ? V : i >= 20 && i < 40 ? shuffled[i - 20] : 5000);
  const rvAt = (V, extra = {}) => {
    const rows = quiet(sessions).map((r, i) => ({ ...r, volume: volumeAt(V)(i), ...(i === 41 ? extra : {}) }));
    const events = eventsOf(seriesFrom({ rows }));
    return events[40];
  };
  for (const [V, rv, regime] of [[21000, 200, 'high'], [20948, 200, 'high'], [20947, 199, 'ordinary']]) {
    const e = rvAt(V);
    assert.equal(e.features.rvHundredths, rv, `V ${V}`);
    assert.equal(e.features.volumeRegime, regime);
    assert.deepEqual([e.features.baseline.lowerMiddle, e.features.baseline.upperMiddle], [10000, 11000]);
    assert.equal(e.features.baseline.from, sessions[20]);
    assert.equal(e.features.baseline.to, sessions[39]);
  }
  assert.deepEqual(rvAt(21000).features, rvAt(21000, { volume: 99999999, close: '1500.00', high: '1500.00' }).features, 'session k+1 changes nothing at k');
  // The largest bar volume over a one-share baseline still gives an exact, safe ratio.
  const extreme = eventsOf(seriesFrom({ rows: quiet(sessions).map((r, i) => ({ ...r, volume: i === 40 ? MAX_BAR_VOLUME : 1 })) }));
  assert.deepEqual([extreme[40].features.rvHundredths, extreme[40].features.volumeRegime], [1e15, 'high']);
  assert.equal(extreme[41].features.baseline.upperMiddle, 1);

  // A confirmed short session is skipped by the baseline; a suspected one is not.
  const shortRows = () => quiet(sessions, { base: 1000 }).map((r, i) => (i === 35 ? { ...r, volume: 100 } : r));
  const universe = Array.from({ length: 21 }, (_, i) => seriesFrom({ symbol: `SYM${i}`, rows: shortRows() }));
  const confirmed = eventsOf(universe[0], universe)[40].features;
  const suspected = eventsOf(universe[0])[40].features;
  assert.equal(confirmed.baseline.from, sessions[19], 'one session further back replaces the skipped one');
  assert.equal(suspected.baseline.from, sessions[20]);

  // 19 valid sessions in the 30 before: volume 0 on 11 of them.
  const thin = quiet(sessions).map((r, i) => (i >= 10 && i <= 20 ? { ...r, volume: 0 } : r));
  assert.deepEqual(eventsOf(seriesFrom({ rows: thin }))[40].features, { status: 'unavailable', reasonCode: 'baseline_missing' });
  const enough = quiet(sessions).map((r, i) => (i >= 11 && i <= 20 ? { ...r, volume: 0 } : r));
  assert.equal(eventsOf(seriesFrom({ rows: enough }))[40].features.status, 'ok', '20 valid sessions in 30 are enough');
});

test('FEAT-3 sigma is the sample standard deviation of the prior 20 daily changes', () => {
  const alternating = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 10000 : -10000));
  assert.deepEqual(volatilityStats(alternating, 20), { sigmaPpm: 10259, trendScalePpm: 45883 });
  assert.equal(isqrt(Math.floor(4e10 / 380)), 10259, 'N = 20 × 2e9 − 0 for ±10,000 ppm');
  assert.equal(divRoundHalfAway(100 * 20000, 10259), 195);
  const sessions = sessionsOf(31, { end: END });
  const closes = alternatingCloses(30);
  closes.push((closes[29] * 102n + 50n) / 100n);
  const events = eventsOf(seriesFrom({ rows: rowsFromCloses(sessions, closes) }));
  const last = events[30];
  assert.equal(last.features.returnPpm, 20000);
  assert.equal(last.features.sigmaPpm, 10259);
  assert.equal(last.features.zHundredths, 195);
  assert.equal(last.features.direction, 'up');
  const flatRows = rowsFromCloses(sessions, Array.from({ length: 31 }, () => 10000000000n));
  assert.deepEqual(eventsOf(seriesFrom({ rows: flatRows }))[30].features, { status: 'unavailable', reasonCode: 'zero_volatility' });
  const short = rowsFromCloses(sessions.slice(0, 21), closes.slice(0, 21));
  assert.deepEqual(eventsOf(seriesFrom({ rows: short }))[20].features, { status: 'unavailable', reasonCode: 'volatility_history' }, '20 bars give only 19 changes before the last');
  assert.equal(medianOfInts([3, 1, 2]), 2);
});

test('FEAT-4 band edges classify inclusively', () => {
  assert.equal(directionOf(2500, TEST_DEF), 'up');
  assert.equal(directionOf(2499, TEST_DEF), 'flat');
  assert.equal(directionOf(-2500, TEST_DEF), 'down');
  assert.equal(directionOf(-2499, TEST_DEF), 'flat');
  assert.equal(regimeOf(200, TEST_DEF), 'high');
  assert.equal(regimeOf(199, TEST_DEF), 'ordinary');
  assert.equal(regimeOf(60, TEST_DEF), 'low');
  assert.equal(regimeOf(61, TEST_DEF), 'ordinary');
  assert.equal(trendCategoryOf(50, TEST_DEF), 'up');
  assert.equal(trendCategoryOf(49, TEST_DEF), 'sideways');
  assert.equal(trendCategoryOf(-50, TEST_DEF), 'down');
});

test('FEAT-5 the prior trend is the 20-session change in units of the 20-session standard deviation', () => {
  assert.equal(divRoundHalfAway(100 * 50000, 45883), 109);
  assert.equal(trendCategoryOf(109, TEST_DEF), 'up');
  const sessions = sessionsOf(41, { end: END });
  const rows = plantedTable(11, 41, [], { sessions });
  const full = eventsOf(seriesFrom({ rows }))[40].features;
  assert.equal(full.status, 'ok');
  assert.notEqual(full.trend, null);
  assert.equal(full.trend.returnPpm, ratioPpm(rows[19].close, rows[39].close));
  const returns = [];
  for (let j = 39; j >= 20; j--) returns.push(ratioPpm(rows[j - 1].close, rows[j].close));
  assert.equal(full.trend.hundredths, divRoundHalfAway(100 * full.trend.returnPpm, volatilityStats(returns, 20).trendScalePpm));
  assert.equal(full.trend.category, trendCategoryOf(full.trend.hundredths, TEST_DEF));
  // A missing bar at k-21 (another stock traded that day) leaves the trend null and the features ok.
  const gapped = seriesFrom({ symbol: 'HINDALCO', rows: rows.filter((_, i) => i !== 19) });
  const other = seriesFrom({ symbol: 'TATASTEEL', rows });
  const features = eventsOf(gapped, [gapped, other]).at(-1).features;
  assert.equal(features.status, 'ok');
  assert.equal(features.trend, null);
});

test('FEAT-6 features at k never look past k, and a stored event must agree with its inputs', () => {
  const sessions = sessionsOf(300, { end: END });
  const rows = plantedTable(42, 300, [[10, 150, 300], [70, -140, 260], [150, 30, 20]], { sessions });
  const series = seriesFrom({ rows });
  const fullEvents = eventsOf(series);
  for (const e of fullEvents) assert.equal(e.availableAt, series.availableAt);
  for (let k = 0; k < 300; k++) {
    const cut = seriesFrom({ rows: rows.slice(0, k + 1), availableAt: series.availableAt });
    const cutEvent = eventsOf(cut, [cut]).at(-1);
    assert.equal(cutEvent.sessionDate, sessions[k]);
    assert.deepEqual(cutEvent.features, fullEvents[k].features, `features at ${sessions[k]}`);
    assert.deepEqual(cutEvent.observation, fullEvents[k].observation);
  }
  const ok = fullEvents.find((e) => e.features.status === 'ok' && e.features.trend !== null);
  assert.ok(isRegistered(ok));
  assert.equal(makePriceVolumeEvent(toPlainData(ok)).id, ok.id, 'a plain copy rebuilds');
  const tamper = (edit) => { const plain = toPlainData(ok); edit(plain); return () => makePriceVolumeEvent(plain); };
  expectContractCode(assert, tamper((p) => { p.features.zHundredths += 1; }), 'feature_invalid');
  expectContractCode(assert, tamper((p) => { p.features.returnPpm += 1; }), 'feature_invalid');
  expectContractCode(assert, tamper((p) => { p.features.rvHundredths += 1; }), 'feature_invalid');
  expectContractCode(assert, tamper((p) => { p.features.baseline.to = p.sessionDate; }), 'feature_invalid');
  expectContractCode(assert, tamper((p) => { p.features.direction = p.features.returnPpm > 0 ? 'down' : 'up'; }), 'feature_invalid');
  expectCode(assert, tamper((p) => { p.availableAt = `${p.sessionDate}T20:00:00+05:30`; }), 'availability_before_event');
  expectCode(assert, tamper((p) => { p.observation.volume = { value: 10, unit: 'contracts', segment: 'FUT' }; }), 'unit_mismatch');
  expectCode(assert, tamper((p) => { p.features.reasonCode = 'x'; }), 'unknown_field');
  expectCode(assert, () => matchFeatures([JSON.parse(JSON.stringify(ok))]), 'unvalidated_record');
  const other = eventsOf(seriesFrom({ symbol: 'TATASTEEL', rows })).at(-1);
  expectContractCode(assert, () => matchFeatures([ok, other]), 'series_mismatch');
  const views = matchFeatures(fullEvents);
  assert.equal(views.length, 300);
  assert.equal(views[0].kind, 'MatchFeatures');
  assert.equal(views[0].reasonCode, 'prior_close_missing');
  assert.equal(finalAfter(END), series.availableAt);
});
