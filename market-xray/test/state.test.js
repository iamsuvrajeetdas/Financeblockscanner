import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeQuote, makeChartZone, makeLiquiditySnapshot, makeInstitutionalActivity, makeVolumeProfile, makeVolumeContext,
  makeInstrumentContext, makeSetupCandidate, unavailable, evidenceState, resolveAsOf, validateVersionChain, deriveSourceEventId, reviveRecord,
} from '../src/evidence.js';
import { makeInstrument } from '../src/instrument.js';
import {
  AS_OF, POLICY, T, quoteInput, zoneInput, snapshotInput, reportInput, profileInput, volumeInput, futuresInput, instrumentInput, shares,
} from './_support/builders.js';
import { expectCode } from './_support/date-guard.js';

const state = (subject, extra = {}) => evidenceState(subject, { asOf: AS_OF, policy: POLICY, ...extra });

test('STATE-1 depth and quotes go stale strictly after the age limit', () => {
  const at = (hms) => makeLiquiditySnapshot(snapshotInput({ exchangeTime: T(hms), receiveTime: T(hms) }));
  assert.equal(state(at('10:44:00')).state, 'current', 'exactly at 60 s stays fresh');
  assert.equal(state(makeLiquiditySnapshot(snapshotInput({ exchangeTime: '2026-10-09T10:43:59.999+05:30', receiveTime: T('10:44:00') }))).state, 'stale');
  assert.equal(state(makeQuote(quoteInput({ exchangeTime: T('10:43:00'), availableAt: T('10:43:01') }))).state, 'stale');
});

test('STATE-2 truncation is partial; a thin or empty side is not; stale outranks partial', () => {
  const cov = (b, a) => ({ bid: { observed: 2, expected: 5, unit: 'levels', truncated: b }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: a } });
  assert.equal(state(makeLiquiditySnapshot(snapshotInput({ coverage: cov(false, true) }))).state, 'partial');
  assert.equal(state(makeLiquiditySnapshot(snapshotInput({ coverage: cov(false, false) }))).state, 'current');
  const emptyAsk = makeLiquiditySnapshot(snapshotInput({ asks: [], coverage: { bid: { observed: 2, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 0, expected: 5, unit: 'levels', truncated: false } } }));
  assert.equal(state(emptyAsk).state, 'current', 'an upper-circuit book with no sellers is a real state, not missing data');
  const staleAndTruncated = makeLiquiditySnapshot(snapshotInput({ exchangeTime: T('10:30:00'), receiveTime: T('10:30:00'), coverage: cov(true, true) }));
  assert.equal(state(staleAndTruncated).state, 'stale');
});

test('STATE-3 a zone expires only when invalidation or expiry is at or before asOf', () => {
  assert.equal(state(makeChartZone(zoneInput())).state, 'current');
  const atAsOf = state(makeChartZone(zoneInput({ invalidatedAt: AS_OF })));
  assert.equal(atAsOf.state, 'expired');
  assert.equal(atAsOf.reason.code, 'invalidated');
  assert.equal(state(makeChartZone(zoneInput({ invalidatedAt: T('10:45:01') }))).state, 'current', 'a later invalidation is hindsight');
  assert.equal(state(makeChartZone(zoneInput({ expiresAt: T('10:00:00'), invalidatedAt: T('10:30:00') }))).reason.code, 'expired');
});

test('STATE-4 reported activity is historical, and unavailable before it is published', () => {
  const r = makeInstitutionalActivity(reportInput());
  assert.equal(state(r, { related: [] }).state, 'historical');
  const onSeventh = { ...POLICY, latestSessionDate: '2026-10-07' };
  assert.equal(evidenceState(r, { asOf: '2026-10-07T19:05:00+05:30', policy: onSeventh, related: [] }).state, 'historical', 'inclusive at availability');
  const early = evidenceState(r, { asOf: '2026-10-07T19:04:59+05:30', policy: onSeventh, related: [] });
  assert.deepEqual({ state: early.state, code: early.reason.code }, { state: 'unavailable', code: 'not_yet_available' });
});

test('STATE-5 an inferred end-of-day publication is invisible at 16:00 that day', () => {
  const r = makeInstitutionalActivity(reportInput({ publicationTimeBasis: 'inferred_end_of_day', publishedAt: '2026-10-07T23:59:59+05:30', availableAt: '2026-10-07T23:59:59+05:30' }));
  assert.equal(evidenceState(r, { asOf: '2026-10-07T16:00:00+05:30', policy: { ...POLICY, latestSessionDate: '2026-10-07' }, related: [] }).state, 'unavailable');
});

test('STATE-6 related versions are required and must belong to the same event', () => {
  const r = makeInstitutionalActivity(reportInput());
  expectCode(assert, () => state(r), 'related_required');
  const other = makeInstitutionalActivity(reportInput({ id: 'report-2', sourceEventId: 'EVT-OTHER' }));
  expectCode(assert, () => state(r, { related: [other] }), 'mismatched_event');
  assert.equal(state(r, { related: [r] }).state, 'historical', 'subject may be included');
});

test('STATE-7 corrections supersede by version; a correction after asOf stays invisible', () => {
  const v1 = makeInstitutionalActivity(reportInput());
  const v2 = makeInstitutionalActivity(reportInput({ id: 'report-1b', quantity: shares(900000), sourceVersion: 2, supersedesSourceVersion: 1, publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30' }));
  const s = state(v1, { related: [v2] });
  assert.deepEqual({ state: s.state, by: s.reason.supersedingVersion }, { state: 'superseded', by: 2 });
  assert.equal(state(v2, { related: [v1] }).state, 'historical');
  assert.equal(evidenceState(v1, { asOf: '2026-10-08T19:04:59+05:30', policy: POLICY, related: [v2] }).state, 'historical');
  assert.equal(evidenceState(v1, { asOf: '2026-10-08T19:05:00+05:30', policy: POLICY, related: [v2] }).state, 'superseded', 'correction exactly at asOf is visible');
});

test('STATE-8 out-of-order publication resolves by version number', () => {
  const v2 = makeInstitutionalActivity(reportInput({ id: 'v2', sourceVersion: 2, supersedesSourceVersion: 1, publishedAt: '2026-10-07T19:00:00+05:30', availableAt: '2026-10-07T19:05:00+05:30' }));
  const v1 = makeInstitutionalActivity(reportInput({ id: 'v1', publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30' }));
  assert.equal(resolveAsOf([v1, v2], 'EVT-1', AS_OF), v2);
  assert.equal(resolveAsOf([v1, v2], 'EVT-1', '2026-10-07T00:00:00+05:30'), null);
});

test('STATE-9 a withdrawal makes every version unavailable', () => {
  const v1 = makeInstitutionalActivity(reportInput());
  const v2 = makeInstitutionalActivity(reportInput({ id: 'w', sourceVersion: 2, supersedesSourceVersion: 1, status: 'withdrawn', publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30' }));
  for (const subject of [v1, v2]) {
    const s = state(subject, { related: [v1, v2] });
    assert.deepEqual({ state: s.state, code: s.reason.code }, { state: 'unavailable', code: 'withdrawn' });
  }
});

test('STATE-10 duplicate versions are rejected; identity duplicates are ignored', () => {
  const a = makeInstitutionalActivity(reportInput());
  const b = makeInstitutionalActivity(reportInput({ id: 'dup' }));
  expectCode(assert, () => validateVersionChain([a, b]), 'duplicate_version');
  assert.deepEqual(validateVersionChain([a, a]), [a]);
  const revivedCopy = reviveRecord(JSON.stringify(a));
  assert.deepEqual(validateVersionChain([a, revivedCopy]), [a], 'a revived copy of the same record counts once');
  assert.equal(state(a, { related: [revivedCopy] }).state, 'historical');
  const sameIdOtherContent = makeInstitutionalActivity(reportInput({ quantity: shares(1) }));
  expectCode(assert, () => validateVersionChain([a, sameIdOtherContent]), 'duplicate_version');
});

test('STATE-11 a correction that changes quantity still supersedes the original (derived ids)', () => {
  const participant = 'Example Value Fund (synthetic)';
  const originalId = deriveSourceEventId({ publication: 'bulk-2026-10-06', rowOrdinal: 3, participant });
  const correctionId = deriveSourceEventId({ publication: 'bulk-2026-10-08', rowOrdinal: 7, participant });
  const original = makeInstitutionalActivity(reportInput({ sourceEventId: originalId, sourceEventIdBasis: 'derived', quantity: shares(500000) }));
  const correction = makeInstitutionalActivity(reportInput({
    id: 'corr', sourceEventId: correctionId, sourceEventIdBasis: 'derived', quantity: shares(450000), sourceVersion: 2,
    supersedesSourceVersion: 1, supersedesSourceEventId: originalId, publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30',
  }));
  assert.equal(state(original, { related: [correction] }).state, 'superseded');
});

test('STATE-12 volume context: baseline, session staleness and coverage', () => {
  expectCode(assert, () => evidenceState(makeVolumeContext(volumeInput()), { asOf: AS_OF, policy: { ...POLICY, latestSessionDate: undefined } }), 'ctx_required');
  assert.equal(state(makeVolumeContext(volumeInput())).state, 'current');
  assert.equal(state(makeVolumeContext(volumeInput({ baseline: null }))).reason.code, 'baseline_missing');
  assert.equal(state(makeVolumeContext(volumeInput({ baseline: shares(0) }))).reason.code, 'baseline_zero');
  const older = volumeInput({ sessionDate: '2026-10-07', numeratorBucket: { sessionType: 'regular', elapsedMinutes: null }, baselineBucket: { sessionType: 'regular', elapsedMinutes: null }, availableAt: '2026-10-07T15:45:00+05:30' });
  assert.equal(state(makeVolumeContext(older)).state, 'stale');
  const lastSession = { ...older, sessionDate: '2026-10-08', availableAt: '2026-10-08T15:45:00+05:30' };
  assert.equal(state(makeVolumeContext(lastSession)).state, 'current', 'the latest completed session is not stale');
  const early = volumeInput({ numeratorBucket: { sessionType: 'regular', elapsedMinutes: 30 }, baselineBucket: { sessionType: 'regular', elapsedMinutes: 30 }, availableAt: T('09:45:00') });
  assert.equal(state(makeVolumeContext(early)).state, 'stale', 'a 09:45 bucket is stale at 10:45 within the session');
  assert.equal(state(makeVolumeContext(volumeInput({ coverage: { observed: 12, expected: 20, unit: 'sessions' } }))).state, 'partial');
  const both = volumeInput({ baseline: null, sessionDate: '2026-10-07', availableAt: '2026-10-07T15:45:00+05:30' });
  assert.equal(state(makeVolumeContext(both)).state, 'unavailable', 'unavailable outranks stale');
});

test('STATE-13 futures context and profiles', () => {
  assert.equal(state(makeInstrumentContext(futuresInput())).state, 'current');
  assert.equal(state(makeInstrumentContext(futuresInput({ observedAt: '2026-10-08T08:00:00+05:30', availableAt: '2026-10-08T09:00:00+05:30' }))).state, 'stale');
  assert.equal(state(makeInstrumentContext(futuresInput({ coverage: { observed: 0, expected: 1, unit: 'files' } }))).state, 'partial');
  assert.equal(state(makeVolumeProfile(profileInput())).state, 'historical');
  assert.equal(state(makeVolumeProfile(profileInput({ totalQuantity: shares(1500) }))).state, 'partial');
});

test('STATE-14 unavailable values, demo flag and refused subjects', () => {
  const u = state(unavailable('LiquiditySnapshot', 'not_connected', { provenance: 'synthetic' }));
  assert.deepEqual({ state: u.state, code: u.reason.code, demo: u.demo }, { state: 'unavailable', code: 'not_connected', demo: true });
  assert.equal(state(makeQuote(quoteInput())).demo, false);
  assert.equal(state(makeQuote(quoteInput({ provenance: 'synthetic' }))).demo, true);
  expectCode(assert, () => state(makeInstrument(instrumentInput())), 'not_display_kind');
  expectCode(assert, () => evidenceState(makeQuote(quoteInput()), { asOf: AS_OF }), 'ctx_required');
  expectCode(assert, () => evidenceState(makeQuote(quoteInput()), { asOf: AS_OF, policy: POLICY, extra: 1 }), 'unknown_ctx_key');
  expectCode(assert, () => evidenceState(JSON.parse(JSON.stringify(makeQuote(quoteInput()))), { asOf: AS_OF, policy: POLICY }), 'unvalidated_record');
  expectCode(assert, () => evidenceState(makeQuote(quoteInput()), { asOf: '2026-10-09T10:45:00', policy: POLICY }), 'bad_timestamp');
  expectCode(assert, () => evidenceState(makeQuote(quoteInput()), { asOf: AS_OF, policy: { ...POLICY, surprise: 1 } }), 'unknown_field');
});

test('STATE-15 a setup candidate has no evidence state', () => {
  const zone = makeChartZone(zoneInput());
  const setup = makeSetupCandidate({ id: 's', instrument: zone.instrument, direction: 'buying', evidence: [zone], primary: { recordId: 'zone-1' },
    related: [], reasonCodes: ['near_level'], asOf: AS_OF, ruleVersion: 'r0', sourceId: 'test' });
  expectCode(assert, () => state(setup), 'not_display_kind');
});

const vctx = (over) => makeVolumeContext(volumeInput(over));
const full = { sessionType: 'regular', elapsedMinutes: null };
const at = (asOf, latestSessionDate, subject) => evidenceState(subject, { asOf, policy: { ...POLICY, latestSessionDate } }).state;

test('STATE-16 an intraday volume bucket ages out on any day, and never turns fresh again', () => {
  const v90 = vctx();
  assert.equal(at('2026-10-09T11:00:00+05:30', '2026-10-08', v90), 'current', 'exactly at the 15-minute limit');
  assert.equal(at('2026-10-09T11:00:01+05:30', '2026-10-08', v90), 'stale');
  assert.equal(at('2026-10-09T23:59:59+05:30', '2026-10-09', v90), 'stale');
  assert.equal(at('2026-10-10T00:00:00+05:30', '2026-10-09', v90), 'stale', 'crossing IST midnight does not refresh it');
  assert.equal(at('2026-10-12T10:00:00+05:30', '2026-10-09', v90), 'stale', 'Friday morning bucket read on Monday');
  const yesterday = vctx({ sessionDate: '2026-10-08', availableAt: '2026-10-08T10:45:00+05:30' });
  assert.equal(at('2026-10-09T10:45:00+05:30', '2026-10-08', yesterday), 'stale');
});

test('STATE-17 a full-session volume context for the latest session stays current until a newer session completes', () => {
  const day = vctx({ numeratorBucket: full, baselineBucket: full, availableAt: '2026-10-09T15:45:00+05:30' });
  assert.equal(at('2026-10-09T15:45:00+05:30', '2026-10-08', day), 'current');
  assert.equal(at('2026-10-09T18:00:00+05:30', '2026-10-09', day), 'current', 'the evening after the close');
  assert.equal(at('2026-10-10T09:00:00+05:30', '2026-10-09', day), 'current', 'the next morning');
  assert.equal(at('2026-10-12T16:00:00+05:30', '2026-10-12', day), 'stale', 'once a newer session completes');
});

test('STATE-18 the policy calendar cannot be ahead of asOf', () => {
  expectCode(assert, () => at('2026-10-08T10:50:00+05:30', '2026-10-09', vctx()), 'time_order');
  expectCode(assert, () => evidenceState(makeQuote(quoteInput()), { asOf: AS_OF, policy: { ...POLICY, latestSessionDate: '2026-12-31' } }), 'time_order');
  assert.equal(at('2026-10-09T10:45:00+05:30', '2026-10-09', vctx()), 'current', 'the same date is allowed');
});

test('STATE-19 futures context ends with its contract', () => {
  const late = '2026-10-29T10:00:00+05:30';
  const ctxOnExpiry = makeInstrumentContext(futuresInput({ observedAt: '2026-10-28T15:30:00+05:30', availableAt: '2026-10-28T18:00:00+05:30' }));
  assert.equal(evidenceState(ctxOnExpiry, { asOf: '2026-10-28T20:00:00+05:30', policy: { ...POLICY, latestSessionDate: '2026-10-28' } }).state, 'current');
  const after = evidenceState(ctxOnExpiry, { asOf: late, policy: { ...POLICY, latestSessionDate: '2026-10-28' } });
  assert.deepEqual({ state: after.state, code: after.reason.code }, { state: 'unavailable', code: 'contract_expired' });
  expectCode(assert, () => makeInstrumentContext(futuresInput({ observedAt: '2026-11-02T15:30:00+05:30', availableAt: '2026-11-02T18:00:00+05:30' })), 'time_order');
});

test('STATE-20 depth coverage is judged per selected side', () => {
  const cov = (b, a) => ({ bid: { observed: 2, expected: 5, unit: 'levels', truncated: b }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: a } });
  const snap = makeLiquiditySnapshot(snapshotInput({ coverage: cov(false, true) }));
  assert.equal(state(snap).state, 'partial', 'the whole snapshot is partial');
  assert.deepEqual(state(snap).reason.sides, ['ask']);
  assert.equal(state(snap, { selector: { side: 'bid' } }).state, 'current', 'the complete side is current');
  assert.equal(state(snap, { selector: { side: 'ask' } }).state, 'partial');
  expectCode(assert, () => state(snap, { selector: { side: 'Bid' } }), 'bad_enum');
  expectCode(assert, () => state(makeQuote(quoteInput()), { selector: { side: 'bid' } }), 'unknown_ctx_key');
});

test('STATE-21 version lists hold reported activity only', () => {
  expectCode(assert, () => validateVersionChain(undefined), 'bad_type');
  expectCode(assert, () => resolveAsOf(null, 'EVT-1', AS_OF), 'bad_type');
  expectCode(assert, () => validateVersionChain([makeQuote(quoteInput()), makeQuote(quoteInput({ id: 'q2' }))]), 'bad_enum');
});

test('STATE-22 related versions must be the same event on the same stock', () => {
  const a = makeInstitutionalActivity(reportInput({ sourceEventId: 'EVT-9' }));
  const elsewhere = makeInstitutionalActivity(reportInput({ id: 'other-v2', instrument: makeInstrument(instrumentInput({ id: 'inst-tatasteel', symbol: 'TATASTEEL' })),
    sourceEventId: 'EVT-9', sourceVersion: 2, supersedesSourceVersion: 1, status: 'withdrawn', publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30' }));
  expectCode(assert, () => state(a, { related: [elsewhere] }), 'mismatched_event');
  expectCode(assert, () => makeInstitutionalActivity(reportInput({ sourceEventId: 'derived:p:1:x', sourceEventIdBasis: 'source' })), 'bad_enum');
});

test('STATE-23 an observed book in phase closed is stale with reason market_closed, even when fresh by age', () => {
  const closed = makeLiquiditySnapshot(snapshotInput({ sessionPhase: 'closed' }));
  assert.deepEqual(state(closed), { state: 'stale', reason: { code: 'market_closed' }, demo: false });
  assert.deepEqual(state(closed, { selector: { side: 'bid' } }), { state: 'stale', reason: { code: 'market_closed' }, demo: false }, 'with a selector too');
  for (const phase of ['pre_open', 'continuous', 'closing_auction', 'post_close', 'unknown']) {
    assert.equal(state(makeLiquiditySnapshot(snapshotInput({ sessionPhase: phase }))).state, 'current', phase);
  }
  assert.equal(state(makeLiquiditySnapshot(snapshotInput())).state, 'current', 'no phase');
  // Not yet available still wins over the closed market; truncation loses to it.
  const early = makeLiquiditySnapshot(snapshotInput({ sessionPhase: 'closed', exchangeTime: T('10:46:00'), receiveTime: T('10:46:01') }));
  assert.deepEqual(state(early).reason, { code: 'not_yet_available' });
  const truncated = makeLiquiditySnapshot(snapshotInput({ sessionPhase: 'closed', coverage: { bid: { observed: 2, expected: 5, unit: 'levels', truncated: true },
    ask: { observed: 2, expected: 5, unit: 'levels', truncated: false } } }));
  assert.deepEqual(state(truncated).reason, { code: 'market_closed' });
  const synthetic = makeLiquiditySnapshot(snapshotInput({ sessionPhase: 'closed', sourceId: 'fixture', provenance: 'synthetic' }));
  assert.deepEqual(state(synthetic), { state: 'stale', reason: { code: 'market_closed' }, demo: true });
});
