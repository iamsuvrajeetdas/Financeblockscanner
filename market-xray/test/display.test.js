import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeQuote, makeChartZone, makeLiquiditySnapshot, makeInstitutionalActivity, makeVolumeProfile, makeVolumeContext,
  makeInstrumentContext, makeSetupCandidate, unavailable, evidenceState,
} from '../src/evidence.js';
import { makeInstrument } from '../src/instrument.js';
import { evidenceLabel, evidenceParts, evidenceLine, stateText, statusParts, displayStatus } from '../src/display.js';
import { LABELS, TAGS } from '../src/text.js';
import { SOURCE_REGISTRY } from '../src/sources.js';
import {
  AS_OF, POLICY, T, stock, quoteInput, zoneInput, snapshotInput, reportInput, profileInput, volumeInput, futuresInput, instrumentInput, shares,
} from './_support/builders.js';
import { expectCode, withDateGuard } from './_support/date-guard.js';

const ctx = (extra = {}) => ({ asOf: AS_OF, ...extra });
const status = (subject, extra = {}) => displayStatus(subject, { asOf: AS_OF, policy: POLICY, ...extra });
const bid = (index) => ({ selector: { side: 'bid', index } });

test('DISP-1 visible orders: exact label, quantity, time and Live only when observed and current', () => {
  const snap = makeLiquiditySnapshot(snapshotInput());
  assert.equal(evidenceLabel(snap, { selector: { side: 'bid' } }), 'Buy orders');
  assert.equal(evidenceLabel(snap, { selector: { side: 'ask' } }), 'Sell orders');
  assert.equal(evidenceLine(snap, ctx(bid(1))), 'Visible · 24,000 shares · as of 10:44:50');
  assert.equal(status(snap, bid(1)), 'Live');
  expectCode(assert, () => evidenceLabel(snap), 'selector_required');
  expectCode(assert, () => evidenceLine(snap, ctx({ selector: { side: 'bid' } })), 'selector_required');
  expectCode(assert, () => evidenceLine(snap, ctx(bid(7))), 'not_a_level');
});

test('DISP-2 an empty book side reads as no visible orders, not zero', () => {
  const circuit = makeLiquiditySnapshot(snapshotInput({ asks: [], coverage: { bid: { observed: 2, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 0, expected: 5, unit: 'levels', truncated: false } } }));
  assert.equal(evidenceLabel(circuit, { selector: { side: 'ask' } }), 'No visible sell orders');
  assert.equal(evidenceLine(circuit, ctx({ selector: { side: 'ask' } })), 'Visible · as of 10:44:50');
  assert.doesNotMatch(evidenceLine(circuit, ctx({ selector: { side: 'ask' } })), /\b0\b/);
});

test('DISP-3 stale and partial depth say so and never say Live', () => {
  const stale = makeLiquiditySnapshot(snapshotInput({ exchangeTime: T('10:40:00'), receiveTime: T('10:40:01') }));
  assert.equal(status(stale, bid(0)), 'Stale · as of 10:40:00');
  const partial = makeLiquiditySnapshot(snapshotInput({ coverage: { bid: { observed: 2, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: true } } }));
  assert.equal(status(partial, { selector: { side: 'ask', index: 0 } }), 'Partial coverage · 2/5 levels', 'the truncated side is partial');
  assert.equal(status(partial, bid(0)), 'Live', 'a complete side is judged on its own coverage');
  assert.equal(status(partial), 'Partial coverage · sell side 2/5 levels', 'without a selector the truncated side is named');
});

test('DISP-4 chart zones are estimated, never orders, even with a misleading rule name', () => {
  const z = makeChartZone(zoneInput({ ruleVersion: 'Buy orders' }));
  assert.equal(evidenceLabel(z), 'Chart zone');
  const parts = evidenceParts(z, ctx());
  assert.equal(parts.tag, 'Estimated');
  assert.equal(evidenceLine(makeChartZone(zoneInput()), ctx()), 'Estimated · zone-rule-0 · confirmed 09:45:00');
  assert.equal(status(makeChartZone(zoneInput())), 'Active zone');
  assert.equal(status(makeChartZone(zoneInput({ invalidatedAt: T('10:05:00') }))), 'Expired zone · 09 Oct 2026');
});

test('DISP-5 reported activity keeps its date, lag and participant exactly as reported', () => {
  const r = makeInstitutionalActivity(reportInput());
  assert.equal(evidenceLabel(r), 'Reported buy');
  assert.equal(evidenceLine(r, ctx()), 'Reported · Example Growth Fund (synthetic) · 07 Oct 2026 · published same day');
  assert.equal(status(r, { related: [] }), 'Historical · 07 Oct 2026');
  const lag = (publishedDay) => evidenceLine(makeInstitutionalActivity(reportInput({ publishedAt: `${publishedDay}T19:00:00+05:30`, availableAt: `${publishedDay}T19:05:00+05:30` })), { asOf: '2026-10-10T10:00:00+05:30' });
  assert.match(lag('2026-10-08'), /published 1 day later$/);
  assert.match(lag('2026-10-09'), /published 2 days later$/);
  assert.equal(evidenceLabel(makeInstitutionalActivity(reportInput({ side: 'sell' }))), 'Reported sell');
  assert.equal(evidenceLabel(makeInstitutionalActivity(reportInput({ side: null }))), 'Reported transaction');
  assert.equal(evidenceLabel(makeInstitutionalActivity(reportInput({ activityType: 'holding', side: null, price: undefined, priceSemantics: undefined }))), 'Reported holding');
});

test('DISP-6 institutional wording appears only with a documented classification', () => {
  const named = makeInstitutionalActivity(reportInput({ participant: 'Example Institutional Fund (synthetic)' }));
  const parts = evidenceParts(named, ctx());
  assert.equal(parts.segments.find((s) => s.role === 'classification'), undefined);
  assert.doesNotMatch(evidenceLine(named, ctx()), /institutional per/);
  const documented = makeInstitutionalActivity(reportInput({ classification: { value: 'institutional', source: 'Example list (synthetic)' } }));
  assert.equal(evidenceParts(documented, ctx()).segments.find((s) => s.role === 'classification').text, 'institutional per Example list (synthetic)');
  const nonInst = makeInstitutionalActivity(reportInput({ classification: { value: 'non_institutional', source: 'Example list (synthetic)' } }));
  assert.doesNotMatch(evidenceLine(nonInst, ctx()), /institutional per/);
});

test('DISP-7 structured parts keep a participant name containing the separator intact', () => {
  const name = 'Alpha · Beta Partners (synthetic)';
  const parts = evidenceParts(makeInstitutionalActivity(reportInput({ participant: name })), ctx());
  assert.equal(parts.segments.find((s) => s.role === 'participant').text, name);
  assert.ok(Object.isFrozen(parts) && Object.isFrozen(parts.segments) && Object.isFrozen(parts.segments[0]));
});

test('DISP-8 corrections and withdrawals', () => {
  const v1 = makeInstitutionalActivity(reportInput());
  const v2 = makeInstitutionalActivity(reportInput({ id: 'v2', quantity: shares(900000), sourceVersion: 2, supersedesSourceVersion: 1, publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30' }));
  assert.equal(status(v1, { related: [v1, v2] }), 'Superseded by version 2');
  const w = makeInstitutionalActivity(reportInput({ id: 'w', sourceVersion: 2, supersedesSourceVersion: 1, status: 'withdrawn', publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30' }));
  assert.equal(status(v1, { related: [v1, w] }), 'Withdrawn by source');
});

test('DISP-9 traded volume names its method and fixed window', () => {
  const exact = makeVolumeProfile(profileInput());
  assert.equal(evidenceLabel(exact), 'Traded volume');
  assert.equal(evidenceLine(exact, ctx()), 'Exact trades · 08 Oct 2026 09:15–15:30');
  assert.equal(status(exact), 'Historical · 08 Oct 2026 09:15–15:30');
  const est = makeVolumeProfile(profileInput({ method: 'estimated', resolution: '1-minute', allocationRule: 'even spread, largest remainder' }));
  assert.equal(evidenceParts(est, ctx()).tag, 'Estimated from 1-minute bars');
  const partial = makeVolumeProfile(profileInput({ totalQuantity: shares(1450) }));
  assert.equal(status(partial), 'Partial coverage · 1,000/1,450 shares');
});

test('DISP-10 Now price shows tick precision and its time', () => {
  assert.equal(evidenceLabel(makeQuote(quoteInput())), 'Now');
  assert.equal(evidenceLine(makeQuote(quoteInput()), ctx()), '₹689.80 · as of 10:44:58');
  assert.equal(status(makeQuote(quoteInput())), 'Live');
  const hdfc = stock({ id: 'inst-hdfc', symbol: 'HDFCBANK', tickSchedule: [{ from: '2025-01-01', tick: '0.05' }, { from: '2026-10-01', tick: '0.10' }] });
  assert.equal(evidenceLine(makeQuote(quoteInput({ instrument: hdfc, lastPrice: '1694.2' })), ctx()), '₹1,694.20 · as of 10:44:58');
  assert.equal(status(makeQuote(quoteInput({ exchangeTime: T('10:30:00'), availableAt: T('10:30:01') }))), 'Stale · as of 10:30:00');
});

test('DISP-11 volume context shows the ratio with its baseline, or why it is unavailable', () => {
  const v = makeVolumeContext(volumeInput());
  assert.equal(evidenceLabel(v), 'Volume');
  assert.equal(evidenceLine(v, ctx()), '2.8× usual · median of 20 prior sessions at 90 min · as of 10:45:00');
  assert.equal(status(v), 'As of 10:45:00');
  assert.notEqual(status(v), 'Live');
  const none = makeVolumeContext(volumeInput({ baseline: null }));
  assert.equal(evidenceLine(none, ctx()), 'Volume unavailable · baseline missing');
  assert.equal(status(none), 'Unavailable · baseline missing');
  assert.equal(evidenceLine(makeVolumeContext(volumeInput({ baseline: shares(0) })), ctx()), 'Volume unavailable · baseline is zero');
});

test('DISP-12 futures context keeps contract, units and observation time, never Live', () => {
  const f = makeInstrumentContext(futuresInput());
  assert.equal(evidenceLabel(f), 'Futures context');
  assert.equal(evidenceLine(f, ctx()), 'HINDALCO 28 Oct 2026 FUT · volume 4,210 contracts · OI 18,940 contracts · as of 08 Oct 15:30:00');
  assert.equal(status(f), 'As of 08 Oct 15:30:00');
});

test('DISP-13 missing evidence reads unavailable with a reason, never zero', () => {
  const u = unavailable('LiquiditySnapshot', 'not_connected');
  assert.equal(evidenceLabel(u), 'Visible orders');
  assert.equal(evidenceLine(u, {}), 'Unavailable · source not connected');
  assert.equal(status(u), 'Unavailable · source not connected');
  assert.equal(evidenceLabel(unavailable('InstitutionalActivity', 'no_match', { registry: SOURCE_REGISTRY })), 'Reported activity');
});

test('DISP-14 synthetic data always says Demo data and never Live', () => {
  const demo = makeLiquiditySnapshot(snapshotInput({ provenance: 'synthetic' }));
  assert.equal(status(demo, bid(0)), 'Demo data');
  const staleDemo = makeQuote(quoteInput({ provenance: 'synthetic', exchangeTime: T('10:30:00'), availableAt: T('10:30:01') }));
  assert.equal(status(staleDemo), 'Demo data · Stale · as of 10:30:00');
  assert.deepEqual({ ...statusParts(staleDemo, { asOf: AS_OF, policy: POLICY }) }, { status: 'Demo data · Stale · as of 10:30:00', demo: true, stateText: 'Stale · as of 10:30:00' });
});

test('DISP-15 Live is reserved for current observed depth and quotes', () => {
  const notLive = [
    makeChartZone(zoneInput()), makeVolumeContext(volumeInput()), makeInstrumentContext(futuresInput()), makeVolumeProfile(profileInput()),
  ];
  for (const subject of notLive) assert.notEqual(status(subject), 'Live', subject.kind);
  assert.notEqual(status(makeInstitutionalActivity(reportInput()), { related: [] }), 'Live');
});

test('DISP-16 label vocabulary never implies identity or prediction', () => {
  const banned = /smart money|big player|operator|whale|institutional buying|accumulat|guarantee|confidence|probability/i;
  for (const text of [...Object.values(LABELS), ...Object.values(TAGS)]) assert.doesNotMatch(text, banned, text);
  for (const label of Object.values(LABELS)) {
    if (label.includes('orders')) assert.ok(['Buy orders', 'Sell orders', 'No visible buy orders', 'No visible sell orders'].includes(label));
  }
});

test('DISP-17 stateText wording for every state', () => {
  const q = makeQuote(quoteInput());
  assert.equal(stateText(evidenceState(q, { asOf: AS_OF, policy: POLICY }), q, ctx()), '');
  const z = makeChartZone(zoneInput());
  const zState = evidenceState(z, { asOf: AS_OF, policy: POLICY });
  assert.equal(stateText(zState, z, ctx()), 'Active zone');
  expectCode(assert, () => stateText({ state: 'current', reason: null }, z, ctx()), 'bad_enum', 'a hand-made result is refused');
  expectCode(assert, () => stateText(zState, q, ctx()), 'bad_enum', 'another subject\'s result is refused');
  expectCode(assert, () => stateText(evidenceState(q, { asOf: AS_OF, policy: POLICY }), q, {}), 'ctx_required');
});

test('DISP-18 display refuses non-display kinds, forged records and missing asOf', () => {
  const inst = makeInstrument(instrumentInput());
  expectCode(assert, () => evidenceLabel(inst), 'not_display_kind');
  expectCode(assert, () => evidenceLine(inst, ctx()), 'not_display_kind');
  const zone = makeChartZone(zoneInput());
  const setup = makeSetupCandidate({ id: 's', instrument: zone.instrument, direction: 'buying', evidence: [zone], primary: { recordId: 'zone-1' },
    related: [], reasonCodes: ['near_level'], asOf: AS_OF, ruleVersion: 'r0', sourceId: 'test' });
  expectCode(assert, () => evidenceLine(setup, ctx()), 'not_display_kind');
  expectCode(assert, () => displayStatus(setup, { asOf: AS_OF, policy: POLICY }), 'not_display_kind');
  expectCode(assert, () => evidenceLine(JSON.parse(JSON.stringify(zone)), ctx()), 'unvalidated_record');
  expectCode(assert, () => evidenceLine(zone, {}), 'ctx_required');
  expectCode(assert, () => evidenceLine(zone, ctx({ policy: POLICY, colour: 'red' })), 'unknown_ctx_key');
});

test('DISP-19 display never reads the clock', () => {
  withDateGuard(() => {
    const snap = makeLiquiditySnapshot(snapshotInput());
    evidenceLine(snap, ctx(bid(0)));
    status(snap, bid(0));
    status(makeVolumeContext(volumeInput()));
    evidenceLine(makeInstrumentContext(futuresInput()), ctx());
  });
});

test('DISP-20 a record not yet available at asOf shows no content', () => {
  const q = makeQuote(quoteInput({ lastPrice: '701.00', exchangeTime: T('11:30:00'), availableAt: T('11:30:01') }));
  assert.equal(evidenceLabel(q), 'Now');
  assert.equal(evidenceLine(q, ctx()), 'Unavailable · not yet available at this time');
  assert.equal(evidenceParts(q, ctx()).tag, null);
  assert.equal(status(q), 'Unavailable · not yet available at this time');
});

test('DISP-21 an empty side the source truncated is missing data, not an empty book', () => {
  const s = makeLiquiditySnapshot(snapshotInput({ asks: [], coverage: { bid: { observed: 2, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 0, expected: 5, unit: 'levels', truncated: true } } }));
  const sel = { selector: { side: 'ask' } };
  assert.equal(evidenceLabel(s, sel), 'Sell orders');
  assert.equal(evidenceLine(s, ctx(sel)), 'Unavailable · source truncated the depth · as of 10:44:50');
  assert.equal(evidenceParts(s, ctx(sel)).tag, null);
  assert.equal(status(s, sel), 'Partial coverage · 0/5 levels');
});

test('DISP-22 selectors are validated on every display path', () => {
  const snap = makeLiquiditySnapshot(snapshotInput({ coverage: { bid: { observed: 2, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: true } } }));
  expectCode(assert, () => status(snap, { selector: { side: 'Bid' } }), 'bad_enum');
  expectCode(assert, () => status(snap, { selector: { side: 'bid', index: -5 } }), 'bad_quantity');
  expectCode(assert, () => status(snap, { selector: { side: 'bid', evil: 1 } }), 'unknown_field');
  expectCode(assert, () => status(makeQuote(quoteInput()), { selector: { side: 'bid' } }), 'unknown_ctx_key');
  expectCode(assert, () => evidenceLine(makeChartZone(zoneInput()), ctx({ selector: { side: 'bid' } })), 'unknown_ctx_key');
});

test('DISP-23 an expired futures contract reads unavailable', () => {
  const f = makeInstrumentContext(futuresInput({ observedAt: '2026-10-28T15:30:00+05:30', availableAt: '2026-10-28T18:00:00+05:30' }));
  assert.equal(displayStatus(f, { asOf: '2026-10-29T10:00:00+05:30', policy: { ...POLICY, latestSessionDate: '2026-10-28' } }), 'Unavailable · contract expired');
});

test('DISP-24 display.js holds no user-visible wording of its own', async () => {
  const { readFileSync } = await import('node:fs');
  // Strip comments and kind comparisons ('Unavailable' is also a record kind name), then look for wording.
  const source = readFileSync(new URL('../src/display.js', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    .replace(/kind [!=]== '[A-Za-z]+'/g, '').replace(/case '[A-Za-z]+':/g, '');
  const text = await import('../src/text.js');
  const words = [...Object.values(text.LABELS), ...Object.values(text.TAGS), ...Object.values(text.TEXT), ...Object.values(text.STATUS), 'As of'];
  for (const w of words) {
    const spelled = source.includes(`'${w}'`) || source.includes(`"${w}"`) || source.includes(`\`${w}\``) || source.includes(`'${w} `) || source.includes(`\`${w} `);
    assert.equal(spelled, false, `display.js spells out "${w}"`);
  }
});

test('DISP-25 a fixture "no match" built without an explicit provenance still says Demo data', () => {
  const fx = unavailable('InstitutionalActivity', 'no_match', { registry: SOURCE_REGISTRY });
  assert.equal(status(fx), 'Demo data · Unavailable · no matching report');
});

test('DISP-26 every reason code has its own wording', async () => {
  const { REASON_CODES } = await import('../src/codes.js');
  const { REASON_TEXT } = await import('../src/text.js');
  for (const code of REASON_CODES) assert.ok(typeof REASON_TEXT[code] === 'string' && REASON_TEXT[code] !== code, `${code} has no wording`);
  assert.deepEqual(Object.keys(REASON_TEXT).sort(), [...REASON_CODES].sort());
});

test('DISP-27 a current book reads Live only in continuous trading; auctions read Live · <phase>, unknown As of, closed Market closed', () => {
  const book = (over = {}) => makeLiquiditySnapshot(snapshotInput(over));
  assert.equal(status(book({ sessionPhase: 'continuous' })), 'Live');
  assert.equal(status(book()), 'Live', 'no phase (slice 1 fixtures)');
  assert.equal(status(book({ sessionPhase: 'pre_open' })), 'Live · pre-open auction');
  assert.equal(status(book({ sessionPhase: 'closing_auction' })), 'Live · closing auction');
  assert.equal(status(book({ sessionPhase: 'post_close' })), 'Live · post-close session');
  assert.equal(status(book({ sessionPhase: 'unknown' })), 'As of 10:44:50');
  assert.equal(status(book({ sessionPhase: 'closed' })), 'Market closed · as of 10:44:50');
  const unknown = book({ sessionPhase: 'unknown' });
  assert.equal(stateText(evidenceState(unknown, { asOf: AS_OF, policy: POLICY }), unknown, ctx()), 'As of 10:44:50', 'stateText of an unknown-phase book');
  const live = book({ sessionPhase: 'continuous' });
  assert.equal(stateText(evidenceState(live, { asOf: AS_OF, policy: POLICY }), live, ctx()), '', 'a continuous book has no state words');
  const closed = book({ sessionPhase: 'closed' });
  assert.equal(stateText(evidenceState(closed, { asOf: AS_OF, policy: POLICY }), closed, ctx()), 'Market closed · as of 10:44:50');
  // An old auction book is plain stale; a closed book reads Market closed whatever its age.
  const later = { asOf: '2026-10-09T10:47:00+05:30', policy: POLICY };
  assert.equal(displayStatus(book({ sessionPhase: 'closing_auction' }), later), 'Stale · as of 10:44:50');
  assert.equal(displayStatus(closed, later), 'Market closed · as of 10:44:50');
  assert.equal(displayStatus(closed, { asOf: '2026-10-10T09:00:00+05:30', policy: POLICY }), 'Market closed · as of 09 Oct 10:44:50');
  // Synthetic books always say Demo data, never Live.
  const demo = (phase) => displayStatus(book({ sessionPhase: phase, sourceId: 'fixture', provenance: 'synthetic' }), { asOf: AS_OF, policy: POLICY });
  assert.equal(demo('continuous'), 'Demo data');
  assert.equal(demo('pre_open'), 'Demo data');
  assert.equal(demo('closed'), 'Demo data · Market closed · as of 10:44:50');
  assert.equal(demo('unknown'), 'Demo data', 'a current synthetic subject reads Demo data alone, as synthetic futures do');
  // The evidence line of a phased book is unchanged.
  assert.equal(evidenceLine(book({ sessionPhase: 'closing_auction' }), ctx(bid(0))), 'Visible · 2,400 shares · as of 10:44:50');
});
