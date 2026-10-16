import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeQuote, makeChartZone, makeLiquiditySnapshot, makeInstitutionalActivity, makeVolumeProfile, makeVolumeContext,
  makeInstrumentContext, unavailable, volumeRatio, deriveSourceEventId, isKnownAsOf, RECORD_KINDS, reviveRecord, recordToInput,
} from '../src/evidence.js';
import { makeInstrument } from '../src/instrument.js';
import { isRegistered } from '../src/registry.js';
import { ContractError, NotALevel, UnitMismatch, TickMisaligned, PriceFormatError, ERROR_CODES } from '../src/errors.js';
import {
  instrumentInput, quoteInput, zoneInput, snapshotInput, reportInput, profileInput, volumeInput, futuresInput, futInstrumentInput,
  shares, contracts, without, T, AS_OF, fut,
} from './_support/builders.js';
import { expectCode } from './_support/date-guard.js';
import { RECORD_FIELDS } from '../src/codes.js';

const CASES = [
  ['Instrument', makeInstrument, instrumentInput, ['id', 'exchange', 'segment', 'symbol', 'series', 'currency', 'tickSchedule', 'sourceId', 'provenance', 'availableAt']],
  ['Quote', makeQuote, quoteInput, ['id', 'instrument', 'lastPrice', 'exchangeTime', 'availableAt', 'sourceId', 'provenance']],
  ['ChartZone', makeChartZone, zoneInput, ['id', 'instrument', 'direction', 'low', 'high', 'originTime', 'confirmedAt', 'ruleVersion', 'availableAt', 'sourceId', 'provenance']],
  ['LiquiditySnapshot', makeLiquiditySnapshot, snapshotInput, ['id', 'instrument', 'venue', 'unit', 'bids', 'asks', 'exchangeTime', 'receiveTime', 'snapshotSemantics', 'coverage', 'sourceId', 'provenance']],
  ['InstitutionalActivity', makeInstitutionalActivity, reportInput, ['id', 'instrument', 'participant', 'classification', 'activityType', 'side', 'quantity', 'eventDate', 'publishedAt', 'publicationTimeBasis', 'availableAt', 'sourceLink', 'sourceEventId', 'sourceEventIdBasis', 'sourceId', 'provenance']],
  ['VolumeProfile', makeVolumeProfile, profileInput, ['id', 'instrument', 'venue', 'window', 'bins', 'method', 'coveredQuantity', 'totalQuantity', 'correctionsNote', 'availableAt', 'sourceId', 'provenance']],
  ['VolumeContext', makeVolumeContext, volumeInput, ['id', 'instrument', 'numerator', 'numeratorBucket', 'baselineBucket', 'sessionDate', 'baselineMethod', 'ruleVersion', 'coverage', 'availableAt', 'sourceId', 'provenance']],
  ['InstrumentContext', makeInstrumentContext, futuresInput, ['id', 'futures', 'stock', 'volume', 'openInterest', 'observedAt', 'coverage', 'availableAt', 'sourceId', 'provenance']],
];

for (const [kind, make, input, required] of CASES) {
  test(`REC-1 ${kind}: valid input builds a registered, deep-frozen record`, () => {
    const record = make(input());
    assert.equal(record.kind, kind);
    assert.ok(isRegistered(record));
    assert.ok(Object.isFrozen(record));
  });

  test(`REC-2 ${kind}: removing each required field is rejected`, () => {
    for (const key of required) expectCode(assert, () => make(without(input(), key)), 'missing_field', `${kind}.${key}`);
  });

  test(`REC-3 ${kind}: unknown fields and __proto__ keys are rejected`, () => {
    expectCode(assert, () => make({ ...input(), surprise: 1 }), 'unknown_field');
    const poisoned = JSON.parse(JSON.stringify({ ...input(), instrument: undefined }).replace('{', '{"__proto__":{"admin":true},'));
    expectCode(assert, () => make(poisoned), 'unknown_field');
  });
}

test('REC-4 VolumeContext baseline is nullable, not optional', () => {
  assert.equal(makeVolumeContext(volumeInput({ baseline: null })).baseline, null);
  expectCode(assert, () => makeVolumeContext(without(volumeInput(), 'baseline')), 'missing_field');
});

test('REC-5 nested levels and bins cannot be mutated', () => {
  const snapshot = makeLiquiditySnapshot(snapshotInput());
  assert.throws(() => { snapshot.bids[0].quantity = 1; }, TypeError);
  assert.throws(() => { snapshot.bids.push({}); }, TypeError);
  const profile = makeVolumeProfile(profileInput());
  assert.throws(() => { profile.bins[0].quantity = 0; }, TypeError);
});

test('REC-6 hindsight: availability cannot precede the event, for every kind', () => {
  expectCode(assert, () => makeQuote(quoteInput({ availableAt: T('10:44:57') })), 'availability_before_event');
  expectCode(assert, () => makeChartZone(zoneInput({ availableAt: T('09:44:59') })), 'availability_before_event');
  expectCode(assert, () => makeLiquiditySnapshot(snapshotInput({ receiveTime: T('10:44:49') })), 'availability_before_event');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ availableAt: '2026-10-07T18:59:59+05:30' })), 'availability_before_event');
  expectCode(assert, () => makeVolumeProfile(profileInput({ availableAt: '2026-10-08T15:29:59+05:30' })), 'availability_before_event');
  expectCode(assert, () => makeVolumeContext(volumeInput({ availableAt: T('10:44:59') })), 'availability_before_event');
  expectCode(assert, () => makeInstrumentContext(futuresInput({ availableAt: '2026-10-08T15:29:59+05:30' })), 'availability_before_event');
  // Equal times are allowed (inclusive boundary).
  assert.ok(makeQuote(quoteInput({ availableAt: T('10:44:58') })));
  assert.ok(makeVolumeContext(volumeInput({ availableAt: T('10:45:00') })));
});

test('REC-7 isKnownAsOf is inclusive at the availability time', () => {
  const q = makeQuote(quoteInput());
  assert.equal(isKnownAsOf(q, T('10:44:59')), true);
  assert.equal(isKnownAsOf(q, T('10:44:58')), false);
});

test('REC-8 ChartZone: time order, tick alignment and a real range', () => {
  expectCode(assert, () => makeChartZone(zoneInput({ originTime: T('09:46:00') })), 'time_order');
  expectCode(assert, () => makeChartZone(zoneInput({ invalidatedAt: T('09:44:00') })), 'time_order');
  expectCode(assert, () => makeChartZone(zoneInput({ low: '686.40', high: '684.00' })), 'inverted_range');
  expectCode(assert, () => makeChartZone(zoneInput({ low: '686.40', high: '686.4' })), 'inverted_range');
  assert.throws(() => makeChartZone(zoneInput({ low: '684.02' })), TickMisaligned);
  expectCode(assert, () => makeChartZone(zoneInput({ direction: 'up' })), 'bad_enum');
});

test('REC-9 LiquiditySnapshot: ordered, unique, positive levels with honest coverage', () => {
  const bids = [{ price: '686.40', quantity: 1 }, { price: '689.75', quantity: 1 }];
  expectCode(assert, () => makeLiquiditySnapshot(snapshotInput({ bids })), 'unordered_levels');
  const dup = [{ price: '689.75', quantity: 1 }, { price: '689.750', quantity: 1 }];
  expectCode(assert, () => makeLiquiditySnapshot(snapshotInput({ bids: dup })), 'duplicate_level');
  expectCode(assert, () => makeLiquiditySnapshot(snapshotInput({ bids: [{ price: '689.75', quantity: 0 }], coverage: { bid: { observed: 1, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: false } } })), 'bad_quantity');
  expectCode(assert, () => makeLiquiditySnapshot(snapshotInput({ bids: [{ price: '689.75', quantity: 10, semantics: 'weighted_average' }] })), 'unknown_field');
  expectCode(assert, () => makeLiquiditySnapshot({ ...snapshotInput(), participant: 'Big Fund' }), 'unknown_field');
  expectCode(assert, () => makeLiquiditySnapshot({ ...snapshotInput(), classification: { value: 'institutional' } }), 'unknown_field');
  expectCode(assert, () => makeLiquiditySnapshot(snapshotInput({ coverage: { bid: { observed: 3, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: false } } })), 'coverage_invalid');
  expectCode(assert, () => makeLiquiditySnapshot(snapshotInput({ coverage: { bid: { observed: 2, expected: 1, unit: 'levels', truncated: false }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: false } } })), 'coverage_invalid');
  expectCode(assert, () => makeLiquiditySnapshot(snapshotInput({ snapshotSemantics: 'incremental' })), 'bad_enum');
  const empty = makeLiquiditySnapshot(snapshotInput({ asks: [], coverage: { bid: { observed: 2, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 0, expected: 5, unit: 'levels', truncated: false } } }));
  assert.equal(empty.asks.length, 0);
});

test('REC-10 InstitutionalActivity: classification, publication time and correction rules', () => {
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ classification: { value: 'unknown', source: 'list' } })), 'unknown_field');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ classification: { value: 'institutional' } })), 'missing_field');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ publicationTimeBasis: 'inferred_end_of_day' })), 'time_order');
  assert.ok(makeInstitutionalActivity(reportInput({ publicationTimeBasis: 'inferred_end_of_day', publishedAt: '2026-10-07T23:59:59+05:30', availableAt: '2026-10-08T07:00:00+05:30' })));
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ eventDate: '2026-10-08' })), 'time_order');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ sourceEventIdBasis: 'derived' })), 'bad_enum');
  const derived = deriveSourceEventId({ publication: 'bulk-2026-10-07', rowOrdinal: 4, participant: '  Example   Growth Fund (synthetic) ' });
  assert.equal(derived, 'derived:bulk-2026-10-07:4:example growth fund (synthetic)');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ sourceEventId: derived, sourceEventIdBasis: 'derived', sourceVersion: 2 })), 'bad_supersedes');
  assert.ok(makeInstitutionalActivity(reportInput({ sourceEventId: derived, sourceEventIdBasis: 'derived', sourceVersion: 2, correctionsLinkable: false })));
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ sourceVersion: 2, supersedesSourceVersion: 2 })), 'bad_supersedes');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ price: undefined })), 'unknown_field');
  assert.ok(makeInstitutionalActivity(reportInput({ price: undefined, priceSemantics: undefined, activityType: 'holding', side: null })));
  assert.equal(makeInstitutionalActivity(reportInput({ price: '1234.5678' })).price.scale, 4, 'reported weighted averages keep their precision');
});

test('REC-11 hardening: https links only, no control or bidi characters, length cap', () => {
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ sourceLink: 'http://example.org/x' })), 'bad_link');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ sourceLink: 'javascript:alert(1)' })), 'bad_link');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ participant: 'Fund ‮lanoitutitsni' })), 'unsafe_text');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ participant: 'Fund\u0007' })), 'unsafe_text');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ participant: 'x'.repeat(201) })), 'unsafe_text');
  assert.ok(makeInstitutionalActivity(reportInput({ participant: 'x'.repeat(200) })));
  expectCode(assert, () => makeQuote(quoteInput({ sourceRef: { url: 'ftp://example.org' } })), 'bad_link');
  assert.ok(makeQuote(quoteInput({ sourceRef: { file: 'bhav.csv', row: 12, retrievedAt: T('18:00:00') } })));
});

test('REC-12 VolumeProfile: contiguous tick-aligned bins that reconcile, one session, declared method', () => {
  const gap = [{ low: '684.00', high: '686.00', quantity: 400 }, { low: '686.05', high: '688.00', quantity: 600 }];
  expectCode(assert, () => makeVolumeProfile(profileInput({ bins: gap })), 'bins_invalid');
  const overlap = [{ low: '684.00', high: '686.00', quantity: 400 }, { low: '685.00', high: '688.00', quantity: 600 }];
  expectCode(assert, () => makeVolumeProfile(profileInput({ bins: overlap })), 'bins_invalid');
  expectCode(assert, () => makeVolumeProfile(profileInput({ coveredQuantity: shares(999) })), 'bins_invalid');
  expectCode(assert, () => makeVolumeProfile(profileInput({ bins: [] })), 'bins_invalid');
  expectCode(assert, () => makeVolumeProfile(profileInput({ method: 'estimated' })), 'missing_field');
  expectCode(assert, () => makeVolumeProfile(profileInput({ resolution: '1-minute' })), 'unknown_field');
  expectCode(assert, () => makeVolumeProfile(profileInput({ window: { start: '2026-10-07T09:15:00+05:30', end: '2026-10-08T15:30:00+05:30' } })), 'time_order');
  expectCode(assert, () => makeVolumeProfile(profileInput({ coveredQuantity: shares(1000), totalQuantity: shares(900) })), 'coverage_invalid');
  assert.ok(makeVolumeProfile(profileInput({ method: 'estimated', resolution: '1-minute', allocationRule: 'largest remainder' })));
});

test('REC-13 VolumeContext: matching buckets and units; ratio rounds half-up on integers', () => {
  expectCode(assert, () => makeVolumeContext(volumeInput({ baselineBucket: { sessionType: 'regular', elapsedMinutes: 60 } })), 'bucket_mismatch');
  expectCode(assert, () => makeVolumeContext(volumeInput({ baseline: { value: 5, unit: 'contracts', segment: 'FUT' } })), 'unit_mismatch', 'a baseline outside the instrument segment');
  const futVolume = { instrument: fut(), numerator: contracts(400), baseline: { value: 5, unit: 'shares', segment: 'FUT' } };
  expectCode(assert, () => makeVolumeContext(volumeInput(futVolume)), 'bucket_mismatch', 'a baseline in another unit than its numerator');
  expectCode(assert, () => makeVolumeContext(volumeInput({ numeratorBucket: { sessionType: 'regular', elapsedMinutes: 375 }, baselineBucket: { sessionType: 'regular', elapsedMinutes: 375 } })), 'bucket_mismatch', 'the full session has one encoding: null');
  expectCode(assert, () => makeVolumeContext(volumeInput({ numeratorBucket: { sessionType: 'regular', elapsedMinutes: 400 }, baselineBucket: { sessionType: 'regular', elapsedMinutes: 400 } })), 'bucket_mismatch');
  assert.deepEqual(volumeRatio(makeVolumeContext(volumeInput({ numerator: shares(2850), baseline: shares(1000) }))), { status: 'ok', tenths: 29 });
  assert.deepEqual(volumeRatio(makeVolumeContext(volumeInput({ numerator: shares(2849), baseline: shares(1000) }))), { status: 'ok', tenths: 28 });
  assert.deepEqual(volumeRatio(makeVolumeContext(volumeInput({ baseline: null }))), { status: 'unavailable', reasonCode: 'baseline_missing' });
  assert.deepEqual(volumeRatio(makeVolumeContext(volumeInput({ baseline: shares(0) }))), { status: 'unavailable', reasonCode: 'baseline_zero' });
});

test('REC-14 InstrumentContext: underlying must match and quantities stay in FUT', () => {
  expectCode(assert, () => makeInstrumentContext(futuresInput({ futures: makeInstrument(futInstrumentInput({ underlying: 'TATASTEEL' })) })), 'instrument_mismatch');
  expectCode(assert, () => makeInstrumentContext(futuresInput({ volume: shares(10) })), 'unit_mismatch');
  expectCode(assert, () => makeInstrumentContext(futuresInput({ openInterest: { value: 1, unit: 'shares', segment: 'EQ' } })), 'unit_mismatch');
  assert.ok(makeInstrumentContext(futuresInput({ volume: contracts(0) })), 'zero futures volume is allowed');
});

test('REC-15 error messages state problem, value, rule, fix and SPEC anchor; echoed values are truncated', () => {
  try {
    makeQuote(quoteInput({ lastPrice: 'x'.repeat(300) }));
    assert.fail('should throw');
  } catch (error) {
    assert.ok(error instanceof ContractError);
    assert.match(error.message, /^Quote\.lastPrice: .+ \(got ".{70,80}\.\.\., expected .+\)\. Fix: .+ See SPEC\.md#err-bad_price \[id quote-1\]$/);
  }
  for (const Cls of [NotALevel, UnitMismatch, TickMisaligned, PriceFormatError]) {
    assert.ok(Object.prototype.isPrototypeOf.call(ContractError.prototype, Cls.prototype));
  }
  assert.ok(Object.isFrozen(ERROR_CODES));
});

test('REC-16 unavailable() is a registered typed value, never a zero', () => {
  const u = unavailable('InstitutionalActivity', 'not_connected');
  assert.deepEqual({ ...u }, { kind: 'Unavailable', missingKind: 'InstitutionalActivity', record: null, reasonCode: 'not_connected', provenance: 'observed' });
  assert.ok(isRegistered(u));
  expectCode(assert, () => unavailable('InstitutionalActivity', 'zero'), 'bad_enum');
  expectCode(assert, () => unavailable('Instrument', 'no_match'), 'bad_enum');
  assert.ok(RECORD_KINDS.includes('InstitutionalActivity'));
  assert.equal(isKnownAsOf(u, AS_OF), true);
});

test('REC-17 the declared field table matches what constructors enforce', async () => {
  const { RECORD_FIELDS } = await import('../src/codes.js');
  for (const [kind, , , required] of CASES) {
    const declared = new Set(RECORD_FIELDS[kind].required);
    const expected = new Set(kind === 'VolumeContext' ? [...required, 'baseline'] : required);
    assert.deepEqual([...declared].sort(), [...expected].sort(), kind);
  }
  assert.deepEqual(Object.keys(RECORD_FIELDS).sort(), [...RECORD_KINDS].sort());
});

test('REC-18 nested shapes reject a stray kind key and point fixes at the right document', async () => {
  const { primaryLevel, makeLiquiditySnapshot: snap, evidenceState } = await import('../src/evidence.js');
  const s = snap(snapshotInput());
  expectCode(assert, () => primaryLevel(s, { selector: { side: 'bid', index: 0, kind: 'LiquiditySnapshot' } }), 'unknown_field');
  assert.throws(() => makeQuote(without(quoteInput(), 'lastPrice')), /see the Quote row in DATA_CONTRACT\.md/);
  assert.throws(() => makeLiquiditySnapshot(snapshotInput({ coverage: { bid: { observed: 1, expected: 5, unit: 'levels', truncated: false } } })), /see the LiquiditySnapshot row in DATA_CONTRACT\.md/);
  assert.throws(() => evidenceState(s, { asOf: AS_OF, policy: { maxDepthAgeMs: 1 } }), /evidenceState in the SPEC\.md Public API table/);
});

test('REC-19 input is read once, so getters cannot smuggle values past validation', () => {
  const nth = (values) => { let k = 0; return { get minor() { return values[Math.min(k++, values.length - 1)]; }, scale: 2 }; };
  const q = makeQuote(quoteInput({ lastPrice: nth([68980, 68980, -500]) }));
  assert.deepEqual({ ...q.lastPrice }, { minor: 68980, scale: 2 });
  let t = 0;
  const flaky = { observed: 2, expected: 5, unit: 'levels', get truncated() { t += 1; return t === 1 ? false : 'yes'; } };
  const s = makeLiquiditySnapshot(snapshotInput({ coverage: { bid: flaky, ask: { observed: 2, expected: 5, unit: 'levels', truncated: false } } }));
  assert.equal(s.coverage.bid.truncated, false);
  const loop = {}; loop.self = loop;
  expectCode(assert, () => makeQuote(quoteInput({ lastPrice: loop })), 'bad_type');
});

test('REC-20 quantities and units match the instrument segment', async () => {
  const { makeQuantity, UnitMismatch: UM } = { ...(await import('../src/quantity.js')), ...(await import('../src/errors.js')) };
  assert.throws(() => makeQuantity({ value: 1, unit: 'contracts', segment: 'EQ' }), UM);
  assert.throws(() => makeVolumeContext(volumeInput({ numerator: contracts(280000), baseline: contracts(100000) })), UM);
  assert.throws(() => makeLiquiditySnapshot(snapshotInput({ unit: 'contracts' })), UM);
  assert.throws(() => makeInstitutionalActivity(reportInput({ quantity: contracts(10) })), UM);
  assert.throws(() => makeVolumeProfile(profileInput({ coveredQuantity: contracts(1000), totalQuantity: contracts(1000) })), UM);
  assert.throws(() => makeInstrumentContext(futuresInput({ volume: shares(4210) })), UM);
  const inShares = makeInstrumentContext(futuresInput({ volume: { value: 5894000, unit: 'shares', segment: 'FUT' } }));
  assert.equal(inShares.volume.unit, 'shares', 'futures volume may be counted in underlying shares');
});

test('REC-21 identity keys are unambiguous', async () => {
  const { instrumentKey } = await import('../src/instrument.js');
  const a = deriveSourceEventId({ publication: 'p', rowOrdinal: 1, participant: '2026:x' });
  const b = deriveSourceEventId({ publication: 'p:1', rowOrdinal: 2026, participant: 'x' });
  assert.notEqual(a, b);
  assert.notEqual(instrumentKey(makeInstrument(instrumentInput({ symbol: 'A:B', series: 'C' }))), instrumentKey(makeInstrument(instrumentInput({ symbol: 'A', series: 'B:C' }))));
  assert.equal(deriveSourceEventId({ publication: 'bulk-2026-10-06', rowOrdinal: 3, participant: '  Example   Fund ' }), 'derived:bulk-2026-10-06:3:example fund');
  expectCode(assert, () => deriveSourceEventId(), 'bad_type');
  expectCode(assert, () => deriveSourceEventId({ publication: 'p', rowOrdinal: 1 }), 'missing_field');
});

test('REC-22 display text rejects invisible and line-breaking characters; links are canonical https without credentials', () => {
  for (const ch of [' ', ' ', '‎', '‏', '؜', '​', '﻿']) {
    expectCode(assert, () => makeInstitutionalActivity(reportInput({ participant: `Fund${ch}x` })), 'unsafe_text', ch.codePointAt(0).toString(16));
  }
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ participant: '   ' })), 'bad_type');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ sourceLink: 'https://www.nseindia.com@attacker.example/report' })), 'bad_link');
  assert.equal(makeInstitutionalActivity(reportInput({ sourceLink: 'https:example.org/x' })).sourceLink, 'https://example.org/x');
});

test('REC-23 error messages sanitize and cap caller text, and name the record', () => {
  assert.throws(() => makeQuote({ ...quoteInput(), ['x\nFAKE‮']: 1 }), (e) => {
    assert.equal(e.code, 'unknown_field');
    assert.ok(!e.message.includes('\n') && !e.message.includes('‮'), e.message);
    return true;
  });
  const longId = quoteInput({ id: 'Z'.repeat(100000) });
  delete longId.lastPrice;
  assert.throws(() => makeQuote(longId), (e) => e.code === 'missing_field' && e.message.length < 600);
  const nullProto = Object.create(null); nullProto.minor = 10n;
  assert.throws(() => makeQuote(quoteInput({ lastPrice: nullProto })), (e) => e instanceof ContractError);
  const noTruncated = snapshotInput({ coverage: { bid: { observed: 2, expected: 5, unit: 'levels' }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: false } } });
  assert.throws(() => makeLiquiditySnapshot(noTruncated), (e) => e.code === 'missing_field' && e.id === 'depth-1' && e.message.includes('[id depth-1]'));
});

test('REC-24 reviveRecord is a safe trust boundary', () => {
  expectCode(assert, () => reviveRecord('{bad'), 'bad_type');
  for (const k of ['constructor', 'toString', '__proto__', 'valueOf', 'hasOwnProperty']) expectCode(assert, () => reviveRecord(JSON.stringify({ kind: k, id: 'x' })), 'bad_enum', k);
  const u = JSON.parse(JSON.stringify(unavailable('Quote', 'not_connected')));
  assert.ok(isRegistered(reviveRecord(u)));
  expectCode(assert, () => reviveRecord({ ...u, reasonCode: 'no_match' }), 'bad_enum', 'a no-match value must carry its source connection');
  expectCode(assert, () => reviveRecord({ ...u, sourceConnection: 'observed' }), 'unknown_field');
  assert.equal(reviveRecord({ ...u, reasonCode: 'no_match', sourceConnection: 'observed' }).sourceConnection, 'observed');
});

test('REC-25 public helpers refuse malformed arguments with a ContractError', async () => {
  const { formatPrice, comparePrice, isMultipleOf, parsePrice } = await import('../src/price.js');
  const { addQuantity } = await import('../src/quantity.js');
  const { volumeRatio, availabilityTime } = await import('../src/evidence.js');
  const p = parsePrice('686.40');
  expectCode(assert, () => formatPrice('686.40'), 'bad_price');
  expectCode(assert, () => comparePrice(p, '686.40'), 'bad_price');
  expectCode(assert, () => isMultipleOf(p, { minor: 0, scale: 0 }), 'bad_price');
  expectCode(assert, () => addQuantity({ value: -5, unit: 'shares', segment: 'EQ' }, shares(3)), 'bad_quantity');
  expectCode(assert, () => volumeRatio(makeQuote(quoteInput())), 'bad_enum');
  const u = unavailable('Quote', 'not_connected');
  expectCode(assert, () => isKnownAsOf(u, 'garbage'), 'bad_timestamp');
  assert.equal(availabilityTime(u), null);
});

test('REC-26 display text needs a visible character; invisible format marks are refused; Indic joiners are kept', () => {
  for (const ch of ['⁠', '⁡', '⁪', '᠎', '￹', '\ud800', '\u{e0041}']) {
    expectCode(assert, () => makeInstitutionalActivity(reportInput({ participant: `Fund${ch}x` })), 'unsafe_text', ch.codePointAt(0).toString(16));
  }
  for (const blank of ['‌‌', 'ㅤㅤ', '⠀', '­', ' ‍ ']) {
    expectCode(assert, () => makeInstitutionalActivity(reportInput({ participant: blank })), 'bad_type', JSON.stringify(blank));
  }
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ classification: { value: 'institutional', source: 'ㅤ' } })), 'bad_type');
  assert.equal(makeInstitutionalActivity(reportInput({ participant: 'क्‍ष Fund (synthetic)' })).participant, 'क्‍ष Fund (synthetic)');
});

test('REC-27 a stored link always fits the rules, so the record can be rebuilt', () => {
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ sourceLink: `https://example.org/reports/${'a b '.repeat(40)}` })), 'unsafe_text');
  const r = makeInstitutionalActivity(reportInput({ sourceLink: 'https://example.org/a b' }));
  assert.equal(r.sourceLink, 'https://example.org/a%20b');
  assert.deepEqual(recordToInput(reviveRecord(JSON.stringify(r))), recordToInput(r));
});

test('REC-28 nested errors name the record; nested ids cannot impersonate it', async () => {
  const { makeSetupCandidate, makeChartZone } = await import('../src/evidence.js');
  const cases = [
    () => makeLiquiditySnapshot(snapshotInput({ coverage: null })),
    () => makeLiquiditySnapshot(snapshotInput({ bids: ['x'], coverage: { bid: { observed: 1, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: false } } })),
    () => makeVolumeProfile(profileInput({ window: null })),
    () => makeInstitutionalActivity(reportInput({ classification: 'x' })),
  ];
  for (const make of cases) assert.throws(make, (e) => e instanceof ContractError && typeof e.id === 'string' && e.message.includes(`[id ${e.id}]`));
  assert.throws(() => makeLiquiditySnapshot(snapshotInput({ coverage: { bid: { observed: 2, expected: 5, unit: 'levels', truncated: false, id: 'spoof' }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: false } } })),
    (e) => e.code === 'unknown_field' && e.id === 'depth-1');
  const zone = makeChartZone(zoneInput());
  const setupInput = { id: 'setup-x', instrument: zone.instrument, direction: 'buying', evidence: [JSON.parse(JSON.stringify(zone))], primary: { recordId: 'zone-1' },
    related: [], reasonCodes: ['near_level'], asOf: AS_OF, ruleVersion: 'r0', sourceId: 'test' };
  assert.throws(() => makeSetupCandidate(setupInput), (e) => e.code === 'unvalidated_record' && e.kind === 'SetupCandidate' && e.field === 'evidence[0]' && e.id === 'setup-x');
  const loop = { minor: 1 }; loop.self = loop;
  assert.throws(() => makeQuote(quoteInput({ lastPrice: loop })), (e) => e.code === 'bad_type' && e.kind === 'Quote' && e.id === 'quote-1' && /cycle/.test(e.message));
});

test('REC-29 copying input is linear on shared sub-objects', () => {
  const dag = (n) => { let node = { leaf: 1 }; for (let i = 0; i < n; i++) node = { a: node, b: node }; return node; };
  let t = performance.now();
  expectCode(assert, () => makeQuote({ ...quoteInput(), extra: dag(40) }), 'bad_type', 'nesting above the cap is refused');
  expectCode(assert, () => makeQuote({ ...quoteInput(), extra: dag(30) }), 'unknown_field', 'a 30-level shared graph is copied once per node');
  assert.ok(performance.now() - t < 500, `took ${Math.round(performance.now() - t)} ms`);
});

test('REC-30 every part of an error message is escaped and capped', async () => {
  const { echo } = await import('../src/errors.js');
  const nullProto = Object.create(null); nullProto.self = nullProto; nullProto.big = 10n;
  assert.equal(typeof echo(nullProto), 'string', 'echo never throws');
  const { formatPrice } = await import('../src/price.js');
  expectCode(assert, () => formatPrice(nullProto), 'bad_price');
  const hostileKind = `X\n‮FAKE ${'A'.repeat(3000)}`;
  const setup = { kind: 'SetupCandidate', id: 's', instrument: recordToInput(makeInstrument(instrumentInput())), direction: 'buying', evidence: [], primary: { recordId: 'x' },
    related: [{ kind: hostileKind }], reasonCodes: ['near_level'], asOf: AS_OF, ruleVersion: 'r', sourceId: 't' };
  assert.throws(() => reviveRecord(JSON.stringify(setup)), (e) => e.code === 'bad_enum' && !e.message.includes('\n') && !e.message.includes('‮') && e.message.length < 900);
  assert.throws(() => makeQuote({ ...quoteInput(), [`k\n${'K'.repeat(5000)}`]: 1 }), (e) => e.field.length <= 200 && !e.field.includes('\n'));
});

test('REC-31 LiquiditySnapshot takes an optional sessionPhase, which survives recordToInput and reviveRecord', () => {
  assert.deepEqual([...RECORD_FIELDS.LiquiditySnapshot.optional], ['sequence', 'sourceRef', 'sessionPhase']);
  for (const phase of ['pre_open', 'continuous', 'closing_auction', 'post_close', 'closed', 'unknown']) {
    const book = makeLiquiditySnapshot(snapshotInput({ sessionPhase: phase }));
    assert.equal(book.sessionPhase, phase);
    const input = recordToInput(book);
    assert.equal(input.sessionPhase, phase);
    assert.deepEqual(recordToInput(makeLiquiditySnapshot(input)), input, `${phase}: the constructor accepts its own input unchanged`);
    assert.equal(reviveRecord(JSON.stringify(book)).sessionPhase, phase);
  }
  const plain = makeLiquiditySnapshot(snapshotInput());
  assert.equal('sessionPhase' in plain, false, 'no phase is stored when none is given');
  assert.equal('sessionPhase' in recordToInput(plain), false);
  expectCode(assert, () => makeLiquiditySnapshot(snapshotInput({ sessionPhase: 'lunch' })), 'bad_enum');
  expectCode(assert, () => makeLiquiditySnapshot(snapshotInput({ sessionPhase: null })), 'bad_enum');
});

test('REC-33 a quote\'s optional day fields are exact prices on its date\'s tick and a volume in its own segment; the constructor refuses a bad one', () => {
  const q = makeQuote(quoteInput({ dayOpen: '685.00', dayHigh: '692.40', dayLow: '684.20', previousClose: '687.15', dayVolume: { value: 1234567, unit: 'shares', segment: 'EQ' } }));
  assert.deepEqual([q.dayOpen, q.dayHigh, q.dayLow, q.previousClose, q.dayVolume], [
    { minor: 68500, scale: 2 }, { minor: 69240, scale: 2 }, { minor: 68420, scale: 2 }, { minor: 68715, scale: 2 }, { value: 1234567, unit: 'shares', segment: 'EQ' },
  ]);
  assert.ok(Object.isFrozen(q.dayVolume));
  assert.equal(makeQuote(quoteInput()).dayOpen, undefined, 'each is optional');
  expectCode(assert, () => makeQuote(quoteInput({ dayHigh: '692.43' })), 'tick_misaligned');
  expectCode(assert, () => makeQuote(quoteInput({ previousClose: '0' })), 'bad_price');
  assert.throws(() => makeQuote(quoteInput({ dayVolume: { value: 10, unit: 'shares', segment: 'FUT' } })), UnitMismatch, 'cash volume on the stock only');
  expectCode(assert, () => makeQuote(quoteInput({ dayVolume: { value: -1, unit: 'shares', segment: 'EQ' } })), 'bad_quantity');
});
