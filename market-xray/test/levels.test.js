import test from 'node:test';
import assert from 'node:assert/strict';
import { makeLiquiditySnapshot, makeChartZone, makeInstitutionalActivity, makeQuote, makeVolumeProfile, unavailable, primaryLevel, isActiveBookLevel } from '../src/evidence.js';
import { formatLevel } from '../src/text.js';
import { NotALevel } from '../src/errors.js';
import { snapshotInput, zoneInput, reportInput, quoteInput, profileInput } from './_support/builders.js';
import { expectCode } from './_support/date-guard.js';

test('LVL-1 an order-book level needs a side and index and is the only active book level', () => {
  const snap = makeLiquiditySnapshot(snapshotInput());
  expectCode(assert, () => primaryLevel(snap), 'selector_required');
  expectCode(assert, () => primaryLevel(snap, { selector: { side: 'bid' } }), 'selector_required');
  expectCode(assert, () => primaryLevel(snap, { selector: { side: 'middle', index: 0 } }), 'bad_enum');
  assert.throws(() => primaryLevel(snap, { selector: { side: 'bid', index: 9 } }), NotALevel);
  const level = primaryLevel(snap, { selector: { side: 'bid', index: 1 } });
  assert.equal(level.semantics, 'book');
  assert.equal(level.liveness, 'observation');
  assert.equal(level.isRange, false);
  assert.equal(isActiveBookLevel(level), true);
  assert.equal(formatLevel(level), '₹686.40');
});

test('LVL-2 tick-grid prices display at the tick scale', () => {
  const snap = makeLiquiditySnapshot(snapshotInput({ bids: [{ price: '689.75', quantity: 1 }, { price: '686.4', quantity: 1 }] }));
  assert.equal(formatLevel(primaryLevel(snap, { selector: { side: 'bid', index: 1 } })), '₹686.40');
});

test('LVL-3 a chart zone is an estimated range, never an active book level', () => {
  const level = primaryLevel(makeChartZone(zoneInput()));
  assert.equal(level.isRange, true);
  assert.equal(level.semantics, 'zone');
  assert.equal(level.liveness, 'estimated');
  assert.equal(isActiveBookLevel(level), false);
  assert.equal(formatLevel(level), '₹684.00–₹686.40');
  expectCode(assert, () => primaryLevel(makeChartZone(zoneInput()), { selector: { side: 'bid', index: 0 } }), 'unknown_ctx_key');
});

test('LVL-4 a reported price keeps its meaning and is historical, never an active book level', () => {
  const weighted = primaryLevel(makeInstitutionalActivity(reportInput({ price: '1234.5678' })));
  assert.equal(weighted.liveness, 'historical');
  assert.equal(isActiveBookLevel(weighted), false);
  assert.equal(formatLevel(weighted), '₹1,234.5678 weighted average');
  const ambiguous = primaryLevel(makeInstitutionalActivity(reportInput({ price: '1234.56', priceSemantics: 'ambiguous' })));
  assert.equal(formatLevel(ambiguous), '₹1,234.56 trade or weighted average');
  const execution = primaryLevel(makeInstitutionalActivity(reportInput({ price: '161.70', priceSemantics: 'execution' })));
  assert.equal(formatLevel(execution), '₹161.70');
});

test('LVL-5 records without a single price throw NotALevel', () => {
  const holding = makeInstitutionalActivity(reportInput({ price: undefined, priceSemantics: undefined, activityType: 'holding', side: null }));
  for (const record of [holding, makeQuote(quoteInput()), makeVolumeProfile(profileInput()), unavailable('ChartZone', 'chart_only')]) {
    assert.throws(() => primaryLevel(record), NotALevel, record.kind);
  }
});

test('LVL-6 forged levels and records are refused', () => {
  expectCode(assert, () => isActiveBookLevel({ recordKind: 'LiquiditySnapshot', semantics: 'book' }), 'unvalidated_record');
  const snap = makeLiquiditySnapshot(snapshotInput());
  expectCode(assert, () => primaryLevel(JSON.parse(JSON.stringify(snap)), { selector: { side: 'bid', index: 0 } }), 'unvalidated_record');
});
