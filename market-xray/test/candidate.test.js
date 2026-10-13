import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeSetupCandidate, makeChartZone, makeLiquiditySnapshot, makeInstitutionalActivity, makeQuote, makeInstrumentContext,
  makeVolumeContext, unavailable, recordToInput, reviveRecord,
} from '../src/evidence.js';
import { makeInstrument } from '../src/instrument.js';
import { formatLevel } from '../src/text.js';
import { NotALevel } from '../src/errors.js';
import {
  AS_OF, T, stock, otherStock, zoneInput, snapshotInput, reportInput, quoteInput, futuresInput, volumeInput, instrumentInput, shares, without,
} from './_support/builders.js';
import { expectCode } from './_support/date-guard.js';
import { FIXTURE_HISTORY, FIXTURE_COMPARISON, FIXTURE_HISTORY_CALENDAR, FIXTURE_HISTORY_SERIES } from '../src/history-fixtures.js';

const zone = () => makeChartZone(zoneInput());
const setup = (over = {}) => ({
  id: 'setup-1', instrument: stock(), direction: 'buying', evidence: [zone()], primary: { recordId: 'zone-1' },
  related: [], reasonCodes: ['near_level'], asOf: AS_OF, ruleVersion: 'fixture-0', sourceId: 'test', ...over,
});

test('CAND-1 a zone primary builds a registered setup with the zone range as its level', () => {
  const s = makeSetupCandidate(setup());
  assert.equal(s.kind, 'SetupCandidate');
  assert.equal(s.provenance, 'observed');
  assert.equal(formatLevel(s.primaryLevel), '₹684.00–₹686.40');
  assert.ok(Object.isFrozen(s.primaryLevel));
});

test('CAND-2 a bid-side order-book primary needs a selector and is the only live level', () => {
  const snap = makeLiquiditySnapshot(snapshotInput());
  const s = makeSetupCandidate(setup({ evidence: [snap, zone()], primary: { recordId: 'depth-1', selector: { side: 'bid', index: 1 } } }));
  assert.equal(formatLevel(s.primaryLevel), '₹686.40');
  assert.equal(s.primaryLevel.liveness, 'observation');
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [snap], primary: { recordId: 'depth-1' } })), 'selector_required');
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [snap], primary: { recordId: 'depth-1', selector: { side: 'ask', index: 0 } } })), 'direction_mismatch');
});

test('CAND-3 required fields and unknown keys', () => {
  for (const key of ['id', 'instrument', 'direction', 'evidence', 'primary', 'related', 'reasonCodes', 'asOf', 'ruleVersion', 'sourceId']) {
    expectCode(assert, () => makeSetupCandidate(without(setup(), key)), 'missing_field', key);
  }
  expectCode(assert, () => makeSetupCandidate(setup({ score: 0.9 })), 'unknown_field');
  expectCode(assert, () => makeSetupCandidate(setup({ primary: { recordId: 'zone-1', weight: 1 } })), 'unknown_field');
});

test('CAND-4 reasons, direction and lists are validated', () => {
  expectCode(assert, () => makeSetupCandidate(setup({ reasonCodes: [] })), 'bad_type');
  expectCode(assert, () => makeSetupCandidate(setup({ reasonCodes: ['smart_money'] })), 'bad_enum');
  expectCode(assert, () => makeSetupCandidate(setup({ direction: 'long' })), 'bad_enum');
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [] })), 'bad_type');
  expectCode(assert, () => makeSetupCandidate(setup({ related: undefined })), 'missing_field');
  expectCode(assert, () => makeSetupCandidate(setup({ related: null })), 'related_required');
});

test('CAND-5 evidence must be one stock, known at asOf, and not an instrument or setup', () => {
  const other = makeChartZone(zoneInput({ id: 'zone-x', instrument: otherStock() }));
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [zone(), other] })), 'instrument_mismatch');
  const future = makeQuote(quoteInput({ exchangeTime: T('10:45:00'), availableAt: T('10:45:01') }));
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [zone(), future] })), 'not_known_at_asof');
  const exactlyAtAsOf = makeQuote(quoteInput({ exchangeTime: T('10:44:59'), availableAt: AS_OF }));
  assert.ok(makeSetupCandidate(setup({ evidence: [zone(), exactlyAtAsOf] })));
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [zone(), makeInstrument(instrumentInput())] })), 'bad_enum');
  const inner = makeSetupCandidate(setup());
  expectCode(assert, () => makeSetupCandidate(setup({ id: 'setup-2', evidence: [zone(), inner] })), 'bad_enum');
});

test('CAND-6 futures context is linked through its stock and is never a level', () => {
  const ctx = makeInstrumentContext(futuresInput());
  assert.ok(makeSetupCandidate(setup({ evidence: [zone(), ctx] })));
  assert.throws(() => makeSetupCandidate(setup({ evidence: [ctx], primary: { recordId: 'futures-1' } })), NotALevel);
  const vol = makeVolumeContext(volumeInput());
  assert.throws(() => makeSetupCandidate(setup({ evidence: [vol], primary: { recordId: 'volume-1' } })), NotALevel);
});

test('CAND-7 the primary must be real evidence', () => {
  expectCode(assert, () => makeSetupCandidate(setup({ primary: { recordId: 'nope' } })), 'invalid_primary');
  const missing = unavailable('LiquiditySnapshot', 'not_connected');
  assert.ok(makeSetupCandidate(setup({ evidence: [zone(), missing] })), 'Unavailable values may sit in the evidence');
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [missing], primary: { recordId: 'zone-1' } })), 'invalid_primary');
  expectCode(assert, () => makeSetupCandidate(setup({ primary: {} })), 'missing_field');
});

test('CAND-8 opposite-direction evidence is rejected for buying and selling alike', () => {
  const bearish = makeChartZone(zoneInput({ id: 'zone-bear', direction: 'bearish' }));
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [zone(), bearish] })), 'direction_mismatch');
  const sell = makeInstitutionalActivity(reportInput({ side: 'sell' }));
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [zone(), sell], related: [sell] })), 'direction_mismatch');
  const selling = makeSetupCandidate(setup({ direction: 'selling', evidence: [bearish, sell], primary: { recordId: 'report-1' }, related: [sell] }));
  assert.equal(selling.primaryLevel.semantics, 'weighted_average');
  expectCode(assert, () => makeSetupCandidate(setup({ direction: 'selling' })), 'direction_mismatch');
});

test('CAND-9 a reported primary needs a side, a price and the current version', () => {
  const sideless = makeInstitutionalActivity(reportInput({ side: null }));
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [sideless], primary: { recordId: 'report-1' }, related: [sideless] })), 'invalid_primary');
  const holding = makeInstitutionalActivity(reportInput({ activityType: 'holding', price: undefined, priceSemantics: undefined }));
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [holding], primary: { recordId: 'report-1' }, related: [holding] })), 'invalid_primary');
  const v1 = makeInstitutionalActivity(reportInput());
  const v2 = makeInstitutionalActivity(reportInput({ id: 'report-1b', quantity: shares(900000), sourceVersion: 2, supersedesSourceVersion: 1, publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30' }));
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [v1], primary: { recordId: 'report-1' }, related: [v1, v2] })), 'invalid_primary');
  assert.equal(makeSetupCandidate(setup({ evidence: [v2], primary: { recordId: 'report-1b' }, related: [v1, v2] })).primaryLevel.liveness, 'historical');
  const withdrawn = makeInstitutionalActivity(reportInput({ id: 'w', sourceVersion: 2, supersedesSourceVersion: 1, status: 'withdrawn', publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30' }));
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [v1], primary: { recordId: 'report-1' }, related: [v1, withdrawn] })), 'invalid_primary');
});

test('CAND-10 provenance follows the evidence and cannot be claimed', () => {
  const demoZone = makeChartZone(zoneInput({ provenance: 'synthetic' }));
  assert.equal(makeSetupCandidate(setup({ evidence: [demoZone] })).provenance, 'synthetic');
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [demoZone], provenance: 'observed' })), 'bad_enum');
  const demoStock = stock({ provenance: 'synthetic' });
  assert.equal(makeSetupCandidate(setup({ instrument: demoStock })).provenance, 'synthetic');
});

test('CAND-11 setups survive a JSON round trip with the same level', () => {
  const snap = makeLiquiditySnapshot(snapshotInput());
  const s = makeSetupCandidate(setup({ evidence: [snap, zone()], primary: { recordId: 'depth-1', selector: { side: 'bid', index: 1 } } }));
  const revived = reviveRecord(JSON.stringify(s));
  assert.notEqual(revived, s);
  assert.deepEqual(recordToInput(revived), recordToInput(s));
  assert.equal(formatLevel(revived.primaryLevel), formatLevel(s.primaryLevel));
  assert.ok(makeSetupCandidate(recordToInput(s)), 'recordToInput keeps the constructed records, so it rebuilds the setup');
  expectCode(assert, () => makeSetupCandidate(JSON.parse(JSON.stringify(recordToInput(s)))), 'unvalidated_record', 'a JSON copy must go through reviveRecord');
});

const correction = (over = {}) => makeInstitutionalActivity(reportInput({ id: 'report-1b', quantity: shares(900000), sourceVersion: 2, supersedesSourceVersion: 1,
  publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30', ...over }));

test('CAND-12 a correction or withdrawal held in evidence disqualifies a reported primary', () => {
  const v1 = makeInstitutionalActivity(reportInput());
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [v1, correction()], primary: { recordId: 'report-1' }, related: [] })), 'invalid_primary');
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [v1, correction({ status: 'withdrawn' })], primary: { recordId: 'report-1' }, related: [] })), 'invalid_primary');
  assert.ok(makeSetupCandidate(setup({ evidence: [v1, correction()], primary: { recordId: 'report-1b' }, related: [] })), 'the latest version is a valid primary');
});

test('CAND-13 supporting reports count by their latest version', () => {
  const buy = makeInstitutionalActivity(reportInput());
  const nowSell = correction({ side: 'sell' });
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [zone(), buy], related: [nowSell] })), 'direction_mismatch');
  const withdrawn = correction({ status: 'withdrawn' });
  const bearish = makeChartZone(zoneInput({ id: 'zone-bear', direction: 'bearish' }));
  assert.ok(makeSetupCandidate(setup({ direction: 'selling', evidence: [bearish, buy], primary: { recordId: 'zone-bear' }, related: [withdrawn] })),
    'a withdrawn report points nowhere');
});

test('CAND-14 evidence and related must be constructed records of this stock', () => {
  expectCode(assert, () => makeSetupCandidate(setup({ evidence: [JSON.parse(JSON.stringify(zone()))] })), 'unvalidated_record');
  expectCode(assert, () => makeSetupCandidate(setup({ related: [makeQuote(quoteInput())] })), 'bad_enum');
  const otherReport = makeInstitutionalActivity(reportInput({ instrument: otherStock() }));
  expectCode(assert, () => makeSetupCandidate(setup({ related: [otherReport] })), 'instrument_mismatch');
  const s = makeSetupCandidate(setup());
  assert.ok(reviveRecord(JSON.stringify(s)), 'JSON goes through reviveRecord');
  assert.ok(reviveRecord(s), 'a registered setup can be revived too');
});

test('CAND-15 hostile nesting fails fast with a ContractError', () => {
  const plain = recordToInput(makeSetupCandidate(setup()));
  const asJson = JSON.parse(JSON.stringify(plain));
  expectCode(assert, () => reviveRecord({ ...asJson, related: [asJson] }), 'bad_enum');
  expectCode(assert, () => reviveRecord({ ...asJson, evidence: [asJson] }), 'bad_enum');
  let deep = asJson;
  for (let i = 0; i < 2000; i++) deep = { ...asJson, related: [deep] };
  expectCode(assert, () => reviveRecord(JSON.stringify(deep)), 'bad_type', 'nesting depth is capped before revival');
});

test('CAND-16 a getter cannot switch the primary side after the direction check', () => {
  let reads = 0;
  const primary = { recordId: 'depth-1', get selector() { reads += 1; return reads === 1 ? { side: 'bid', index: 0 } : { side: 'ask', index: 0 }; } };
  const s = makeSetupCandidate(setup({ evidence: [makeLiquiditySnapshot(snapshotInput())], primary }));
  assert.equal(s.primary.selector.side, 'bid');
  assert.equal(formatLevel(s.primaryLevel), '₹689.75');
});

test('CAND-17 only display kinds are evidence: history inputs and comparison values are refused with bad_enum, never a TypeError', () => {
  const result = FIXTURE_HISTORY.HINDALCO;
  const notEvidence = {
    ComparisonResult: result, ComparisonDefinition: FIXTURE_COMPARISON, SessionCalendar: FIXTURE_HISTORY_CALENDAR, DailyBarSeries: FIXTURE_HISTORY_SERIES.HINDALCO,
    PriceVolumeEvent: result.reference, EventOutcome: result.outcomes[0],
  };
  for (const [name, value] of Object.entries(notEvidence)) {
    expectCode(assert, () => makeSetupCandidate(setup({ evidence: [zone(), value] })), 'bad_enum', name);
  }
  // At the JSON boundary a nested non-evidence kind is refused by its position, before any constructor runs.
  const plain = JSON.parse(JSON.stringify(recordToInput(makeSetupCandidate(setup()))));
  for (const [name, value] of [['ComparisonDefinition', FIXTURE_COMPARISON], ['ComparisonResult', result]]) {
    assert.throws(() => reviveRecord({ ...plain, evidence: [...plain.evidence, JSON.parse(JSON.stringify(value))] }),
      (error) => error.code === 'bad_enum' && error.kind === 'SetupCandidate' && error.field === `evidence[${plain.evidence.length}]`, `a plain ${name}`);
  }
});
