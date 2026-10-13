// Slice 4: the evidence-section builders shared by the slice 2 detail and the live
// lookup (ui/sections.js). UI-42 proves the extraction is byte-identical for setups,
// against a golden file made from the slice 2 detail before the extraction; UI-43 builds
// the same sections for a live context with no primary record.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEvidenceSections, nowBlock, primaryRecord, pick, titleFor, kindForSection } from '../ui/sections.js';
import { buildDetail } from '../ui/model.js';
import { candidates, FIXTURE_AS_OF, FIXTURE_POLICY, FIXTURE_REGISTRY } from '../src/fixtures.js';
import {
  makeQuote, makeLiquiditySnapshot, makeInstrumentContext, makeVolumeContext, makeSetupCandidate, makeInstitutionalActivity, PROPOSED_POLICY,
} from '../src/evidence.js';
import { SOURCE_IDS, makeSourceRegistry } from '../src/sources.js';
import { parseInstant } from '../src/time.js';
import { quoteInput, snapshotInput, futuresInput, volumeInput, reportInput, shares, fut, AS_OF, POLICY } from './_support/builders.js';
import { withDateGuard } from './_support/date-guard.js';

const SIX = ['orders', 'zones', 'reported', 'traded', 'volume', 'futures'];
const INTEGRATED = SOURCE_IDS.includes('futures-quotes');
const FUTURES_SOURCE = INTEGRATED ? 'futures-quotes' : 'futures-eod';
const LIVE = makeSourceRegistry({ mode: 'live', connections: { quotes: 'observed', depth: 'observed', 'instrument-master': 'observed', [FUTURES_SOURCE]: 'observed' } });

/** The env exactly as model.js readInput() builds it. */
const envFor = (input) => ({ asOf: input.asOf, asOfMs: parseInstant(input.asOf), policy: input.policy, registry: input.registry });

/** Every string value in a model, with its path. */
function strings(value, path = '$', out = []) {
  if (typeof value === 'string') out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) strings(v, `${path}.${k}`, out);
  return out;
}

/**
 * The six evidence sections and Now of the slice 2 detail, made once with buildDetail() of
 * main's ui/model.js and ui/copy.js before ui/sections.js existed (commit aec567e), for the
 * eight setups of goldenCases(). The extraction must reproduce them byte for byte.
 */
const GOLDEN = JSON.parse(readFileSync(new URL('./_support/slice2-detail-golden.json', import.meta.url), 'utf8'));

/** The six fixture setups, an observed setup with a book primary, and a report with two earlier versions. */
function goldenCases() {
  const fixtureInput = { asOf: FIXTURE_AS_OF, policy: FIXTURE_POLICY, registry: FIXTURE_REGISTRY };
  const cases = Object.values(candidates).map((setup) => ({ setup, input: fixtureInput }));
  const book = makeLiquiditySnapshot(snapshotInput());
  const quote = makeQuote(quoteInput());
  const volume = makeVolumeContext(volumeInput());
  const liveInput = { asOf: AS_OF, policy: POLICY, registry: makeSourceRegistry({ mode: 'live', connections: { quotes: 'observed', depth: 'observed' } }) };
  cases.push({ setup: makeSetupCandidate({
    id: 'setup-observed', instrument: book.instrument, direction: 'buying', evidence: [quote, book, volume], primary: { recordId: book.id, selector: { side: 'bid', index: 1 } },
    related: [], reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test',
  }), input: liveInput });
  const v1 = makeInstitutionalActivity(reportInput({ id: 'r1', quantity: shares(500000) }));
  const v2 = makeInstitutionalActivity(reportInput({ id: 'r2', sourceVersion: 2, supersedesSourceVersion: 1, quantity: shares(450000),
    publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30' }));
  const v3 = makeInstitutionalActivity(reportInput({ id: 'r3', sourceVersion: 3, supersedesSourceVersion: 2, quantity: shares(400000),
    publishedAt: '2026-10-09T09:00:00+05:30', availableAt: '2026-10-09T09:05:00+05:30' }));
  cases.push({ setup: makeSetupCandidate({
    id: 'setup-three-versions', instrument: v3.instrument, direction: 'buying', evidence: [v3, quote], primary: { recordId: 'r3' }, related: [v1, v2, v3],
    reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test',
  }), input: liveInput });
  return cases;
}

function assertSameAsDetail(setup, input) {
  const env = envFor(input);
  const detail = buildDetail(setup, input);
  const expected = detail.sections.filter((s) => SIX.includes(s.key));
  const sections = buildEvidenceSections(setup, env);
  assert.deepEqual(sections.map((s) => s.key), SIX, setup.id);
  assert.deepEqual(sections, expected, `${setup.id}: sections`);
  // Byte-identical, key order included.
  assert.equal(JSON.stringify(sections), JSON.stringify(expected), `${setup.id}: section JSON`);
  assert.deepEqual(nowBlock(setup, env), detail.now, `${setup.id}: Now`);
  assert.equal(JSON.stringify(nowBlock(setup, env)), JSON.stringify(detail.now), `${setup.id}: Now JSON`);
}

test('UI-42 the shared builders reproduce the slice 2 detail of before the extraction byte for byte (golden file)', () => {
  const cases = goldenCases();
  assert.deepEqual(cases.map((c) => c.setup.id), Object.keys(GOLDEN), 'one golden entry per setup');
  for (const { setup, input } of cases) {
    const env = envFor(input);
    assert.equal(JSON.stringify(buildEvidenceSections(setup, env)), JSON.stringify(GOLDEN[setup.id].sections), `${setup.id}: sections`);
    assert.equal(JSON.stringify(nowBlock(setup, env)), JSON.stringify(GOLDEN[setup.id].now), `${setup.id}: Now`);
  }
  // Two details users see that no other check pins: the primary marker and the newest-first earlier versions.
  const zones = (id) => GOLDEN[id].sections.find((s) => s.key === 'zones');
  assert.deepEqual(zones('fx-setup-hdfcbank-buying').items.map((z) => z.marker).filter(Boolean), ['primary level']);
  const env = envFor(cases.at(-1).input);
  const reported = buildEvidenceSections(cases.at(-1).setup, env).find((s) => s.key === 'reported').items[0];
  assert.deepEqual([reported.version, reported.marker], ['Version 3', 'primary level']);
  assert.deepEqual(reported.earlier.map((v) => v.text), ['Version 2 · Quantity 4,50,000 shares', 'Version 1 · Quantity 5,00,000 shares'], 'newest first');
});

test('UI-42 for every fixture setup the shared builders give exactly the slice 2 detail sections and Now', () => {
  const input = { asOf: FIXTURE_AS_OF, policy: FIXTURE_POLICY, registry: FIXTURE_REGISTRY };
  const setups = Object.values(candidates);
  assert.equal(setups.length, 6);
  for (const setup of setups) assertSameAsDetail(setup, input);

  // An observed setup whose primary is a book level exercises the marked row and the Live status.
  const book = makeLiquiditySnapshot(snapshotInput());
  const quote = makeQuote(quoteInput());
  const volume = makeVolumeContext(volumeInput());
  const observed = makeSetupCandidate({
    id: 'setup-observed', instrument: book.instrument, direction: 'buying', evidence: [quote, book, volume], primary: { recordId: book.id, selector: { side: 'bid', index: 1 } },
    related: [], reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test',
  });
  const liveInput = { asOf: AS_OF, policy: POLICY, registry: makeSourceRegistry({ mode: 'live', connections: { quotes: 'observed', depth: 'observed' } }) };
  assertSameAsDetail(observed, liveInput);
  const orders = buildEvidenceSections(observed, envFor(liveInput))[0];
  assert.equal(orders.status, 'Live');
  assert.deepEqual(orders.sides[1].rows.map((r) => r.marker), ['', 'primary level'], 'the primary level is marked when there is one');
  assert.equal(primaryRecord(observed), book);
  assert.equal(pick(observed, 'LiquiditySnapshot'), book);
  assert.equal(kindForSection.history, 'HistoricalMatchSet');
  assert.equal(titleFor('chart'), 'Price chart');
});

test('UI-43 a live context without a primary builds its sections from observed records and says what is missing', () => {
  const T = (hms) => `2026-10-13T${hms}+05:30`;
  const asOf = T('11:02:05');
  const level = (price, quantity, orderCount) => ({ price, quantity, ...(orderCount === undefined ? {} : { orderCount }) });
  const full = { observed: 5, expected: 5, unit: 'levels', truncated: false };
  const quote = makeQuote(quoteInput({ lastPrice: '886.00', exchangeTime: T('11:02:04'), availableAt: T('11:02:04') }));
  const book = makeLiquiditySnapshot(snapshotInput({
    bids: [level('885.95', 100, 1), level('885.90', 200, 2), level('885.85', 300, 3), level('885.80', 400, 4), level('885.75', 500, 5)],
    asks: [level('886.00', 200, 2), level('886.05', 400, 3), level('886.10', 600), level('886.15', 800, 5), level('886.20', 1000, 6)],
    exchangeTime: T('11:02:03'), receiveTime: T('11:02:04'), coverage: { bid: full, ask: full },
    ...(INTEGRATED ? { sessionPhase: 'continuous' } : {}),
  }));
  const futures = makeInstrumentContext(futuresInput({
    futures: fut({ lotSize: 700 }), volume: { value: 2800, unit: 'shares', segment: 'FUT' }, openInterest: { value: 7000, unit: 'shares', segment: 'FUT' },
    observedAt: T('11:01:30'), availableAt: T('11:01:31'), coverage: { observed: 1, expected: 1, unit: 'quotes' },
  }));
  const ctx = { evidence: [quote, book, futures], related: [], provenance: 'observed', primary: null };
  const env = { asOf, asOfMs: parseInstant(asOf), policy: PROPOSED_POLICY, registry: LIVE };

  assert.equal(primaryRecord(ctx), undefined);
  assert.equal(pick(ctx, 'Quote'), quote);
  const sections = withDateGuard(() => buildEvidenceSections(ctx, env));
  assert.deepEqual(sections.map((s) => s.key), SIX);
  const byKey = Object.fromEntries(sections.map((s) => [s.key, s]));

  const orders = byKey.orders;
  assert.equal(orders.title, 'Visible orders');
  assert.equal(orders.status, 'Live');
  assert.equal(orders.line, 'Visible · as of 11:02:03');
  assert.deepEqual(orders.sides.map((s) => s.title), ['Sell orders', 'Buy orders']);
  assert.deepEqual(orders.sides[0].rows.map((r) => r.price), ['₹886.20', '₹886.15', '₹886.10', '₹886.05', '₹886.00'], 'sell orders read high to low');
  assert.deepEqual(orders.sides[1].rows.map((r) => r.price), ['₹885.95', '₹885.90', '₹885.85', '₹885.80', '₹885.75']);
  assert.equal(orders.sides[0].rows[2].orders, 'not given');
  for (const row of [...orders.sides[0].rows, ...orders.sides[1].rows]) {
    assert.equal(row.primary, false, 'no primary level without a primary record');
    assert.equal(row.marker, '');
  }

  assert.deepEqual(byKey.futures, {
    key: 'futures', title: 'Futures context',
    items: [{ label: 'Futures context', line: 'HINDALCO 28 Oct 2026 FUT · volume 2,800 shares · OI 7,000 shares · as of 11:01:30', status: 'As of 11:01:30' }],
  });
  assert.deepEqual(byKey.zones, { key: 'zones', title: 'Chart zone', missing: 'Chart zone · Unavailable · source not connected', status: null });
  assert.deepEqual(byKey.reported, { key: 'reported', title: 'Reported activity', missing: 'Institutional reports unavailable · source not connected', status: null });
  assert.deepEqual(byKey.traded, { key: 'traded', title: 'Traded volume', missing: 'Traded volume · Unavailable · source not connected', status: null });
  assert.deepEqual(byKey.volume, { key: 'volume', title: 'Volume', missing: 'Volume · Unavailable · source not connected', status: null });

  assert.deepEqual(nowBlock(ctx, env), { label: 'Now', price: '₹886.00', time: 'as of 11:02:04', state: '' });
  const all = strings({ sections, now: nowBlock(ctx, env) });
  assert.ok(all.length > 40);
  for (const [path, text] of all) assert.ok(!text.includes('Demo data'), `${path}: ${text}`);

  // A live context with nothing for a kind reads "not loaded" where a source is connected.
  const empty = buildEvidenceSections({ evidence: [], related: [], provenance: 'observed', primary: null }, env);
  assert.equal(empty[0].missing, 'Visible orders · Unavailable · not loaded for this stock');
  assert.equal(nowBlock({ evidence: [], related: [], provenance: 'observed', primary: null }, env).state, 'Unavailable · not loaded for this stock');
});
