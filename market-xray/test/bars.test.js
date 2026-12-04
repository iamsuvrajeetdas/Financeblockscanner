// Slice 3: final daily bars as exact decimals (BARS).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decimalFromFloat, makeDailyBarSeries, barRowsFingerprint, barSeriesFingerprint, barFinalAt, usableBars, MAX_BAR_SCALE, MAX_BAR_VOLUME, PRICE_BASES, DAY_BAR_FINAL_AFTER, BAR_FINALITY,
} from '../src/bars.js';
import { reviveHistoryRecord } from '../src/comparison.js';
import { isRegistered } from '../src/registry.js';
import { instrumentInput, futInstrumentInput } from './_support/builders.js';
import { expectContractCode } from './_support/history-builders.js';
import { expectCode } from './_support/date-guard.js';

const bar = (date, close, over = {}) => ({ date, open: close, high: close, low: close, close, volume: 1000, ...over });
const input = (over = {}) => ({
  id: 'bars-hindalco', instrument: instrumentInput(), interval: 'day', priceBasis: 'source_adjusted',
  bars: [bar('2026-10-08', '900.35', { open: '890.00', high: '905.00', low: '888.10', volume: 2319220 }), bar('2026-10-09', '886.00', { volume: 2605830 })],
  availableAt: '2026-10-10T08:00:00+05:30', sourceId: 'test', provenance: 'observed', ...over,
});

function isDeepFrozen(value) {
  if (typeof value !== 'object' || value === null) return true;
  return Object.isFrozen(value) && Object.values(value).every(isDeepFrozen);
}

test('BARS-1 decimalFromFloat keeps the shortest round-trip text and never rounds', () => {
  assert.equal(decimalFromFloat(886), '886');
  assert.equal(decimalFromFloat(462.95), '462.95');
  assert.equal(decimalFromFloat(1020.8), '1020.8');
  assert.equal(decimalFromFloat(0.05), '0.05');
  assert.equal(decimalFromFloat(295.3333, { maxScale: 8 }), '295.3333');
  assert.equal(decimalFromFloat(295.3333, { maxScale: MAX_BAR_SCALE }), '295.3333');
  expectContractCode(assert, () => decimalFromFloat(295.3333, { maxScale: 2 }), 'float_price');
  expectContractCode(assert, () => decimalFromFloat(295.3333), 'float_price', 'the default scale is 2');
  for (const bad of [NaN, Infinity, -Infinity, 0, -1, 1e21, 1e-7, 0.1 + 0.2, '886', null]) {
    expectContractCode(assert, () => decimalFromFloat(bad, { maxScale: 8 }), 'float_price', `refuses ${String(bad)}`);
  }
  expectCode(assert, () => decimalFromFloat(886, { maxScale: 9 }), 'bad_enum');
  assert.deepEqual(PRICE_BASES, ['source_adjusted', 'as_traded']);
  assert.deepEqual(DAY_BAR_FINAL_AFTER, { days: 1, hour: 8, minute: 0 });
});

test('BARS-2 a series validates every bar and is registered and deep-frozen', () => {
  const series = makeDailyBarSeries(input());
  assert.ok(isRegistered(series));
  assert.ok(isDeepFrozen(series));
  assert.equal(series.kind, 'DailyBarSeries');
  assert.deepEqual(series.bars[1].close, { minor: 88600, scale: 2 });
  assert.equal(makeDailyBarSeries({ ...input(), kind: 'DailyBarSeries' }).id, 'bars-hindalco', 'an optional matching kind is accepted');
  expectCode(assert, () => makeDailyBarSeries({ ...input(), kind: 'Quote' }), 'bad_enum');
  expectCode(assert, () => makeDailyBarSeries(input({ extra: 1 })), 'unknown_field');
  expectCode(assert, () => makeDailyBarSeries(input({ bars: [{ ...bar('2026-10-09', '886.00'), vwap: '885' }] })), 'unknown_field');
  expectCode(assert, () => makeDailyBarSeries(input({ interval: 'minute' })), 'bad_enum');
  expectCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.00'), bar('2026-10-09', '886.00')] })), 'time_order', 'a repeated date');
  expectCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.00'), bar('2026-10-08', '886.00')] })), 'time_order', 'a decreasing date');
  expectContractCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.00', { low: '886.05' })] })), 'bar_invalid', 'low above the close');
  expectContractCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.00', { high: '885.95' })] })), 'bar_invalid', 'high below the close');
  expectContractCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.00', { open: '890.00', high: '889.00' })] })), 'bar_invalid', 'high below the open');
  expectCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.00', { volume: -1 })] })), 'bad_quantity');
  expectCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.00', { volume: 1.5 })] })), 'bad_quantity');
  assert.equal(MAX_BAR_VOLUME, 1e13);
  assert.equal(makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.00', { volume: MAX_BAR_VOLUME })] })).bars[0].volume, MAX_BAR_VOLUME);
  expectCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.00', { volume: MAX_BAR_VOLUME + 1 })] })), 'bad_quantity', 'a volume no stock trades');
  expectCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.00', { volume: 4.6e15 })] })), 'bad_quantity');
  expectCode(assert, () => makeDailyBarSeries(input({ bars: [] })), 'bad_type');
  expectCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-09', '886.0.0')] })), 'bad_price');
});

test('BARS-3 adjusted prices are never tick-checked; as-traded prices are, on their own date', () => {
  const adjusted = makeDailyBarSeries(input({ bars: [bar('2026-10-08', '443.03')] }));
  assert.deepEqual(adjusted.bars[0].close, { minor: 44303, scale: 2 });
  expectCode(assert, () => makeDailyBarSeries(input({ bars: [bar('2026-10-08', '443.000000001')] })), 'price_bounds');
  assert.throws(() => makeDailyBarSeries(input({ priceBasis: 'as_traded', bars: [bar('2026-10-08', '443.03')] })), (error) => {
    assert.equal(error.code, 'tick_misaligned');
    assert.match(error.message, /in force on 2026-10-08/);
    return true;
  });
  assert.equal(makeDailyBarSeries(input({ priceBasis: 'as_traded', bars: [bar('2026-10-08', '443.05')] })).priceBasis, 'as_traded');
});

test('BARS-4 a series is available only once its last bar is final, 08:00 IST the next day', () => {
  const last = (availableAt) => input({ bars: [bar('2026-10-12', '886.00')], availableAt });
  assert.equal(barFinalAt('2026-10-12'), Date.parse('2026-10-13T08:00:00+05:30'));
  expectCode(assert, () => makeDailyBarSeries(last('2026-10-13T07:59:59+05:30')), 'availability_before_event');
  expectCode(assert, () => makeDailyBarSeries(last('2026-10-12T20:21:00+05:30')), 'availability_before_event', 'the evening candle is not final');
  assert.equal(makeDailyBarSeries(last('2026-10-13T08:00:00+05:30')).availableAt, '2026-10-13T08:00:00+05:30');
  assert.equal(makeDailyBarSeries(last('2026-10-13T02:30:00Z')).availableAt, '2026-10-13T02:30:00Z', 'the same instant in UTC');
  const series = makeDailyBarSeries(input());
  assert.deepEqual(usableBars(series, Date.parse('2026-10-10T07:59:59+05:30')).map((b) => b.date), ['2026-10-08']);
});

test('BARS-5 excluded dates are not bars and name a known reason', () => {
  const series = makeDailyBarSeries(input({ excluded: [{ date: '2026-10-07', reason: 'close_differs' }, { date: '2026-10-06', reason: 'missing_in_source' }] }));
  assert.deepEqual(series.excluded.map((e) => e.date), ['2026-10-07', '2026-10-06']);
  expectCode(assert, () => makeDailyBarSeries(input({ excluded: [{ date: '2026-10-09', reason: 'close_differs' }] })), 'bad_enum', 'an excluded date that is a bar');
  expectCode(assert, () => makeDailyBarSeries(input({ excluded: [{ date: '2026-10-07', reason: 'holiday' }] })), 'bad_enum', 'an unknown reason');
  expectCode(assert, () => makeDailyBarSeries(input({ excluded: [{ date: '2026-10-07', reason: 'close_differs' }, { date: '2026-10-07', reason: 'missing_in_source' }] })), 'bad_enum');
  expectCode(assert, () => makeDailyBarSeries(input({ excluded: [{ date: '2026-10-07' }] })), 'missing_field');
});

test('BARS-6 the bar fingerprint is 16 hex characters and follows every paisa and share', () => {
  const series = makeDailyBarSeries(input());
  const fp = barSeriesFingerprint(series);
  assert.match(fp, /^[0-9a-f]{16}$/);
  assert.equal(barSeriesFingerprint(reviveHistoryRecord(JSON.stringify(series))), fp, 'stable for a revived copy');
  const rows = [
    { date: '2026-10-08', open: '890.00', high: '905.00', low: '888.10', close: '900.35', volume: 2319220 },
    { date: '2026-10-09', open: '886.00', high: '886.00', low: '886.00', close: '886.00', volume: 2605830 },
  ];
  assert.equal(barRowsFingerprint(rows), fp, 'rows of decimal text give the series fingerprint');
  const paisa = makeDailyBarSeries(input({ bars: [input().bars[0], bar('2026-10-09', '886.01', { volume: 2605830 })] }));
  const share = makeDailyBarSeries(input({ bars: [input().bars[0], bar('2026-10-09', '886.00', { volume: 2605831 })] }));
  assert.notEqual(barSeriesFingerprint(paisa), fp);
  assert.notEqual(barSeriesFingerprint(share), fp);
  assert.notEqual(barSeriesFingerprint(paisa), barSeriesFingerprint(share));
  assert.equal(barRowsFingerprint([]), barRowsFingerprint([]), 'deterministic');
  // Prices hash at their own scale: a store must return the decimalFromFloat text byte for byte.
  assert.notEqual(barRowsFingerprint([rows[0], { ...rows[1], open: '886', high: '886', low: '886', close: '886' }]), fp, "'886' and '886.00' differ");
  assert.notEqual(barRowsFingerprint([{ ...rows[0], close: '900.350' }, rows[1]]), fp, 'a padded price differs');
});

test('BARS-7 a series survives JSON through reviveHistoryRecord; futures are refused', () => {
  const series = makeDailyBarSeries(input({ excluded: [{ date: '2026-10-07', reason: 'close_differs' }], adjustmentNote: 'adjusted by the source (reported)' }));
  const revived = reviveHistoryRecord(JSON.stringify(series));
  assert.notEqual(revived, series);
  assert.deepEqual(revived, series);
  assert.ok(isRegistered(revived));
  expectCode(assert, () => makeDailyBarSeries(input({ instrument: futInstrumentInput() })), 'bad_enum');
  expectCode(assert, () => reviveHistoryRecord(JSON.stringify({ ...JSON.parse(JSON.stringify(series)), kind: 'Quote' })), 'bad_enum');
  expectCode(assert, () => reviveHistoryRecord('{not json'), 'bad_type');
});

test('BARS-8 per-source finality (eng review D14): NSE end-of-day bars are final at the 15:30 IST close of their own day; Kite bars stay 08:00 IST next day', () => {
  assert.deepEqual(BAR_FINALITY, { next_day_0800: { days: 1, hour: 8, minute: 0 }, close_1530: { days: 0, hour: 15, minute: 30 } });
  assert.equal(DAY_BAR_FINAL_AFTER, BAR_FINALITY.next_day_0800);
  assert.equal(barFinalAt('2026-10-09'), Date.parse('2026-10-10T08:00:00+05:30'));
  assert.equal(barFinalAt('2026-10-09', 'close_1530'), Date.parse('2026-10-09T15:30:00+05:30'));
  expectContractCode(assert, () => barFinalAt('2026-10-09', 'tomorrow'), 'bad_enum');

  const evening = '2026-10-09T19:37:00+05:30';
  expectContractCode(assert, () => makeDailyBarSeries(input({ availableAt: evening })), 'availability_before_event');
  const nse = makeDailyBarSeries(input({ availableAt: evening, finality: 'close_1530' }));
  assert.equal(nse.finality, 'close_1530');
  assert.deepEqual(usableBars(nse, Date.parse(evening)).map((b) => b.date), ['2026-10-08', '2026-10-09'], 'the day is usable the same evening');
  expectContractCode(assert, () => makeDailyBarSeries(input({ availableAt: '2026-10-09T15:00:00+05:30', finality: 'close_1530' })), 'availability_before_event');
  expectContractCode(assert, () => makeDailyBarSeries(input({ finality: 'whenever' })), 'bad_enum');
  const kite = makeDailyBarSeries(input());
  assert.equal(Object.hasOwn(kite, 'finality'), false, 'a Kite series keeps no finality field');
  assert.deepEqual(usableBars(kite, Date.parse('2026-10-10T07:59:00+05:30')).map((b) => b.date), ['2026-10-08']);
  assert.equal(barSeriesFingerprint(nse), barSeriesFingerprint(kite), 'finality is not part of the bar fingerprint');
});
