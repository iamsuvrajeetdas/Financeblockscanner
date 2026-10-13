// The slice 2 view model, built from test builders only (no fixtures), so a broken
// fixture fails only the fixture tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScreen, buildDetail, normalizeQuery, SIDE_CAP, MAX_QUERY_LENGTH } from '../ui/model.js';
import {
  makeQuote, makeChartZone, makeLiquiditySnapshot, makeInstitutionalActivity, makeVolumeProfile, makeVolumeContext,
  makeInstrumentContext, makeSetupCandidate, unavailable, primaryLevel, reviveRecord,
} from '../src/evidence.js';
import { evidenceLabel, evidenceLine, displayStatus } from '../src/display.js';
import { SOURCE_REGISTRY, makeSourceRegistry } from '../src/sources.js';
import { formatLevel } from '../src/text.js';
import { renderScreen } from '../ui/render.js';
import { FakeDocument } from './_support/fake-dom.js';
import {
  AS_OF, POLICY, T, stock, instrumentInput, quoteInput, zoneInput, snapshotInput, reportInput, profileInput, volumeInput, futuresInput,
} from './_support/builders.js';
import { expectCode, withDateGuard } from './_support/date-guard.js';

const LIVE = makeSourceRegistry({ mode: 'live', connections: { depth: 'observed', quotes: 'observed' } });
const env = (over = {}) => ({ asOf: AS_OF, policy: POLICY, registry: SOURCE_REGISTRY, ...over });
const synthetic = { sourceId: 'fixture', provenance: 'synthetic' };

/** A setup on one stock; evidence records are built for that stock. */
function setupOn(symbol, { direction = 'buying', provenance = 'synthetic', kinds = ['zone', 'quote'], primary = 'zone', id } = {}) {
  const instrument = stock({ id: `inst-${symbol.toLowerCase()}`, symbol, ...(provenance === 'synthetic' ? synthetic : {}) });
  const p = provenance === 'synthetic' ? synthetic : {};
  const records = {
    zone: makeChartZone(zoneInput({ id: `zone-${symbol}`, instrument, direction: direction === 'buying' ? 'bullish' : 'bearish', ...p })),
    quote: makeQuote(quoteInput({ id: `quote-${symbol}`, instrument, ...p })),
    depth: makeLiquiditySnapshot(snapshotInput({ id: `depth-${symbol}`, instrument, ...p })),
    volume: makeVolumeContext(volumeInput({ id: `volume-${symbol}`, instrument, ...p })),
  };
  const evidence = kinds.map((k) => records[k]);
  const primaryRef = primary === 'depth'
    ? { recordId: records.depth.id, selector: direction === 'buying' ? { side: 'bid', index: 1 } : { side: 'ask', index: 1 } }
    : { recordId: records[primary].id };
  return makeSetupCandidate({
    id: id ?? `setup-${symbol}-${direction}`, instrument, direction, evidence, primary: primaryRef, related: [], reasonCodes: ['fixture_placeholder'],
    asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test',
  });
}

/** Every string value in a model, with its path. */
function strings(value, path = '$', out = []) {
  if (typeof value === 'string') out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) strings(v, `${path}.${k}`, out);
  return out;
}

function assertDeepFrozen(value, path = '$') {
  if (value && typeof value === 'object') {
    assert.ok(Object.isFrozen(value), `${path} is frozen`);
    for (const [k, v] of Object.entries(value)) assertDeepFrozen(v, `${path}.${k}`);
  }
}

test('UI-1 synthetic setups read Demo data on every row and in the header; only observed current depth reads Live', () => {
  const screen = buildScreen({ ...env(), setups: [setupOn('HINDALCO'), setupOn('TATASTEEL', { direction: 'selling' })] });
  assert.equal(screen.header.mode, 'Demo data');
  assert.equal(screen.header.when, '09 Oct 2026 · 10:45:00 IST');
  assert.equal(screen.header.notice, 'Demo setups · not qualified · not ranked · no scan run');
  assert.deepEqual(screen.sides.map((s) => s.countText), ['1 demo setup', '1 demo setup']);
  for (const side of screen.sides) for (const row of side.rows) assert.match(row.primary.status, /^Demo data/, row.id);
  assert.ok(strings(screen).every(([, s]) => !s.includes('Live')), 'no Live anywhere');

  const observed = setupOn('HINDALCO', { provenance: 'observed', kinds: ['depth', 'quote'], primary: 'depth' });
  const live = buildScreen({ ...env({ registry: LIVE }), setups: [observed] });
  assert.equal(live.header.mode, null);
  assert.equal(live.header.notice, 'Setups not qualified · not ranked · no scan run');
  assert.equal(live.sides[0].countText, '1 setup');
  assert.equal(live.sides[0].rows[0].primary.status, 'Live');
  assert.equal(live.sides[0].rows[0].volume, 'Volume · Unavailable · source not connected', 'a missing kind with no connected source says so');
});

test('UI-14 a synthetic setup never shows Live, even when its primary record is observed', () => {
  const instrument = stock();
  const depth = makeLiquiditySnapshot(snapshotInput({ instrument }));
  const quote = makeQuote(quoteInput({ instrument, ...synthetic }));
  const setup = makeSetupCandidate({
    id: 'mixed', instrument, direction: 'buying', evidence: [depth, quote], primary: { recordId: depth.id, selector: { side: 'bid', index: 1 } },
    related: [], reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test',
  });
  assert.equal(setup.provenance, 'synthetic');
  const row = buildScreen({ ...env(), setups: [setup] }).sides[0].rows[0];
  assert.equal(row.primary.status, 'Demo data');
  assert.equal(buildDetail(setup, env()).primary.status, 'Demo data');
});

test('UI-2 a row shows exactly what the slice 1 functions say about its primary record, and the detail repeats it', () => {
  const setups = [setupOn('HINDALCO'), setupOn('INFY', { kinds: ['depth', 'quote'], primary: 'depth', direction: 'selling' })];
  const screen = buildScreen({ ...env(), setups });
  const rows = screen.sides.flatMap((s) => s.rows);
  for (const setup of setups) {
    const row = rows.find((r) => r.id === setup.id);
    const record = setup.evidence.find((e) => e.id === setup.primary.recordId);
    const sel = setup.primary.selector ? { selector: setup.primary.selector } : {};
    assert.equal(row.primary.label, evidenceLabel(record, sel));
    assert.equal(row.primary.level, formatLevel(setup.primaryLevel));
    assert.equal(row.primary.level, formatLevel(primaryLevel(record, sel)));
    assert.equal(row.primary.line, evidenceLine(record, { asOf: AS_OF, ...sel }));
    assert.equal(row.primary.status, displayStatus(record, { asOf: AS_OF, policy: POLICY, ...sel }));
    assert.deepEqual(buildDetail(setup, env()).primary, row.primary);
  }
  assert.deepEqual(rows.map((r) => r.primary.liveness), ['estimated', 'observation']);
  const infy = rows.find((r) => r.symbol === 'INFY');
  assert.deepEqual([infy.primary.label, infy.primary.level], ['Sell orders', '₹690.00']);
  assert.deepEqual([infy.now.label, infy.now.price, infy.now.time, infy.now.state], ['Now', '₹689.80', 'as of 10:44:58', '']);
});

test('UI-3 each side holds at most five, sides are independent, and counts equal the rows shown', () => {
  const buying = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((s) => setupOn(`STOCK${s}`));
  const screen = buildScreen({ ...env(), setups: buying });
  const [buy, sell] = screen.sides;
  assert.equal(SIDE_CAP, 5);
  assert.deepEqual(buy.rows.map((r) => r.symbol), ['STOCKA', 'STOCKB', 'STOCKC', 'STOCKD', 'STOCKE'], 'input order, first five');
  assert.equal(buy.count, 5);
  assert.equal(buy.note, '2 more demo setups not shown · each list holds five');
  assert.deepEqual([sell.count, sell.rows.length, sell.note, sell.action], [0, 0, 'No demo setups on this side', null]);
  assert.equal(screen.coverage.summary, 'Demo set · 7 setups · not ranked');
  const few = buildScreen({ ...env(), setups: buying.slice(0, 3) }).sides[0];
  assert.deepEqual([few.count, few.countText, few.note], [3, '3 demo setups', null], 'no capacity wording: fewer than five is a slice 5 state');
});

test('UI-15 search narrows both sides by ticker before the cap', () => {
  const setups = [...['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((s) => setupOn(`STOCK${s}`)), setupOn('TATASTEEL', { direction: 'selling' })];
  const one = buildScreen({ ...env(), setups, query: '  stockg ' });
  assert.equal(one.query, 'STOCKG');
  assert.deepEqual(one.sides[0].rows.map((r) => r.symbol), ['STOCKG'], 'a stock beyond the first five is found');
  assert.equal(one.sides[1].note, 'No demo setups match “STOCKG”');
  assert.deepEqual(one.sides[1].action, { kind: 'clear-search', label: 'Clear search' });
  const none = buildScreen({ ...env(), setups, query: 'zzz' });
  assert.ok(none.sides.every((s) => s.count === 0 && s.action?.kind === 'clear-search'));
  assert.equal(normalizeQuery('x'.repeat(100)).length, MAX_QUERY_LENGTH);
  assert.equal(normalizeQuery(undefined), '');
  expectCode(assert, () => buildScreen({ ...env(), setups, query: 5 }), 'bad_type');
});

test('UI-4 missing evidence reads Unavailable with a reason, never a zero or a blank', () => {
  const setup = setupOn('HINDALCO', { kinds: ['zone'] });
  const screen = buildScreen({ ...env(), setups: [setup] });
  const row = screen.sides[0].rows[0];
  assert.deepEqual(row.now, { label: 'Now', price: null, time: null, state: 'Unavailable · not loaded for this stock' });
  assert.equal(row.volume, 'Volume · Unavailable · not loaded for this stock');
  assert.equal(row.chartOnly, 'Chart data only');
  const detail = buildDetail(setup, env());
  const missing = Object.fromEntries(detail.sections.filter((s) => s.missing).map((s) => [s.key, s.missing]));
  for (const s of detail.sections.filter((x) => x.missing && x.key in { orders: 1, reported: 1, traded: 1, volume: 1, futures: 1, history: 1 })) assert.equal(s.status, 'Demo data', s.key);
  assert.deepEqual(missing, {
    orders: 'Visible orders · Unavailable · not loaded for this stock',
    reported: 'Reported activity · Unavailable · not loaded for this stock',
    traded: 'Traded volume · Unavailable · not loaded for this stock',
    volume: 'Volume · Unavailable · not loaded for this stock',
    futures: 'Futures context · Unavailable · not loaded for this stock',
    chart: 'Unavailable · no bar data loaded',
    history: 'Past comparisons · Unavailable · not loaded for this stock',
  });
  for (const [path, s] of [...strings(screen), ...strings(detail)]) {
    assert.doesNotMatch(s, /\b(NaN|undefined|null|Infinity)\b|\[object/, path);
    assert.doesNotMatch(s, /^₹?0(\.0+)?×?$/, `${path}: "${s}" is a zero`);
    assert.doesNotMatch(s, /(^|\s)(₹0(\.0+)?|0(\.0)?×)(\s|$)/, `${path}: "${s}" shows a zero`);
    if (s !== '') assert.notEqual(s.trim(), '', `${path} is blank`);
  }
});

test('UI-16 a source answer comes only from an Unavailable value the source built, with the required wording', () => {
  const instrument = stock({ ...synthetic });
  const zone = makeChartZone(zoneInput({ instrument, ...synthetic }));
  const evidence = [zone,
    unavailable('LiquiditySnapshot', 'no_data_for_instrument', { provenance: 'synthetic', registry: SOURCE_REGISTRY }),
    unavailable('InstitutionalActivity', 'no_match', { provenance: 'synthetic', registry: SOURCE_REGISTRY }),
    unavailable('InstrumentContext', 'no_contract_in_source', { provenance: 'synthetic', registry: SOURCE_REGISTRY }),
    unavailable('VolumeContext', 'not_connected', { provenance: 'synthetic' })];
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence, primary: { recordId: zone.id }, related: [],
    reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const sections = Object.fromEntries(buildDetail(setup, env()).sections.map((s) => [s.key, s.missing]));
  assert.equal(sections.orders, 'Visible orders unavailable · no depth for this stock');
  assert.equal(sections.reported, 'No matching institutional report available');
  assert.equal(sections.futures, 'Futures context unavailable · no contract in source');
  assert.equal(sections.volume, 'Volume · Unavailable · source not connected');
});

test('UI-5 each evidence section keeps its own vocabulary', () => {
  const instrument = stock({ ...synthetic });
  const s = (over) => ({ instrument, ...synthetic, ...over });
  const zone = makeChartZone(zoneInput(s()));
  const evidence = [
    zone, makeLiquiditySnapshot(snapshotInput(s())), makeVolumeProfile(profileInput(s())), makeQuote(quoteInput(s())),
    makeInstitutionalActivity(reportInput(s({ participant: 'Example Institutional Fund (synthetic)' }))),
  ];
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence, primary: { recordId: zone.id }, related: evidence.filter((e) => e.kind === 'InstitutionalActivity'),
    reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const sections = Object.fromEntries(buildDetail(setup, env()).sections.map((sec) => [sec.key, JSON.stringify(sec)]));
  assert.doesNotMatch(sections.zones, /orders|Reported|institutional|Visible/i);
  assert.doesNotMatch(sections.orders, /Reported|institutional|Estimated|zone/i);
  assert.doesNotMatch(sections.traded, /orders|Visible|Reported|institutional/i);
  assert.match(sections.reported, /Example Institutional Fund \(synthetic\)/);
  assert.doesNotMatch(sections.reported.replace('Example Institutional Fund (synthetic)', ''), /institutional/i, 'no generated institutional wording');
});

test('UI-6 units stay separate: futures in contracts, profile bins reconcile with covered volume', () => {
  const instrument = stock({ ...synthetic });
  const zone = makeChartZone(zoneInput({ instrument, ...synthetic }));
  const futures = makeInstrumentContext(futuresInput({ stock: instrument, ...synthetic, futures: makeFut() }));
  const profile = makeVolumeProfile(profileInput({ instrument, ...synthetic, method: 'estimated', resolution: '1-minute', allocationRule: 'even split, largest remainder' }));
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence: [zone, futures, profile], primary: { recordId: zone.id }, related: [],
    reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const detail = buildDetail(setup, env());
  const fut = detail.sections.find((s) => s.key === 'futures').items[0];
  assert.equal(fut.line, 'HINDALCO 28 Oct 2026 FUT · volume 4,210 contracts · OI 18,940 contracts · as of 08 Oct 15:30:00');
  assert.doesNotMatch(fut.line, /shares/);
  const traded = detail.sections.find((s) => s.key === 'traded').items[0];
  assert.equal(traded.line, 'Estimated from 1-minute bars · 08 Oct 2026 09:15–15:30');
  assert.equal(traded.covered, 'Covered 1,000 of 1,000 shares');
  assert.equal(traded.allocation, 'Allocation · even split, largest remainder');
  assert.deepEqual(traded.bins.map((b) => [b.range, b.quantity, b.share]), [['₹686.00–₹688.00', '600 shares', 100], ['₹684.00–₹686.00', '400 shares', 66.7]]);
  const sum = traded.bins.reduce((n, b) => n + Number(b.quantity.split(' ')[0].replaceAll(',', '')), 0);
  assert.equal(sum, profile.coveredQuantity.value);
});

function makeFut() {
  return stock({ ...instrumentInput(), id: 'inst-hindalco-fut', segment: 'FUT', symbol: 'HINDALCO26OCTFUT', series: 'FUTSTK', lotSize: 1400, underlying: 'HINDALCO',
    expiry: '2026-10-28', rollConvention: 'single-named-contract', ...synthetic });
}

test('UI-7 reported levels keep their meaning, dates and corrections; withdrawn reports never show a level', () => {
  const instrument = stock({ ...synthetic });
  const s = (over) => reportInput({ instrument, ...synthetic, ...over });
  const v1 = makeInstitutionalActivity(s({ id: 'r1', quantity: { value: 500000, unit: 'shares', segment: 'EQ' } }));
  const v2 = makeInstitutionalActivity(s({ id: 'r2', sourceVersion: 2, supersedesSourceVersion: 1, publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30',
    quantity: { value: 450000, unit: 'shares', segment: 'EQ' } }));
  const quote = makeQuote(quoteInput({ instrument, ...synthetic }));
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence: [v2, quote], primary: { recordId: 'r2' }, related: [v1, v2],
    reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const row = buildScreen({ ...env(), setups: [setup] }).sides[0].rows[0];
  assert.equal(row.primary.label, 'Reported buy');
  assert.equal(row.primary.level, '₹686.4375 weighted average');
  assert.equal(row.primary.line, 'Reported · Example Growth Fund (synthetic) · 07 Oct 2026 · published 1 day later');
  assert.equal(row.primary.status, 'Demo data · Historical · 07 Oct 2026');
  const reported = buildDetail(setup, env()).sections.find((x) => x.key === 'reported');
  assert.equal(reported.items.length, 1, 'one event, shown at its latest version');
  const item = reported.items[0];
  assert.deepEqual([item.version, item.quantity, item.marker], ['Version 2', 'Quantity 4,50,000 shares', 'primary level']);
  assert.deepEqual(item.earlier, [{ text: 'Version 1 · Quantity 5,00,000 shares', status: 'Demo data · Superseded by version 2' }]);

  const w1 = makeInstitutionalActivity(s({ id: 'w1', sourceEventId: 'EVT-W', side: 'sell' }));
  const w2 = makeInstitutionalActivity(s({ id: 'w2', sourceEventId: 'EVT-W', side: 'sell', sourceVersion: 2, supersedesSourceVersion: 1, status: 'withdrawn',
    publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30' }));
  const zone = makeChartZone(zoneInput({ instrument, ...synthetic, direction: 'bearish' }));
  const withdrawn = makeSetupCandidate({ id: 'w', instrument, direction: 'selling', evidence: [zone, w1, quote], primary: { recordId: zone.id }, related: [w1, w2],
    reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const detail = buildDetail(withdrawn, env());
  const wItem = detail.sections.find((x) => x.key === 'reported').items[0];
  assert.deepEqual([wItem.price, wItem.quantity, wItem.status], [null, null, 'Demo data · Withdrawn by source']);
  assert.ok(!detail.levels.some((l) => l.what.startsWith('Reported')), 'a withdrawn report adds no level');
  assert.deepEqual(wItem.earlier, [{ text: 'Version 1 · Quantity 12,00,000 shares', status: 'Demo data · Withdrawn by source' }]);
});

test('UI-8 levels on the stock are sorted by exact price, with Now and one primary level', () => {
  const instrument = stock({ ...synthetic });
  const s = (over) => ({ instrument, ...synthetic, ...over });
  const depth = makeLiquiditySnapshot(snapshotInput(s()));
  const zone = makeChartZone(zoneInput(s()));
  const report = makeInstitutionalActivity(reportInput(s()));
  const quote = makeQuote(quoteInput(s()));
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence: [depth, zone, report, quote], primary: { recordId: depth.id, selector: { side: 'bid', index: 1 } },
    related: [report], reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const levels = buildDetail(setup, env()).levels;
  assert.deepEqual(levels.map((l) => [l.price, l.what]), [
    ['₹689.80', 'Now'],
    ['₹686.4375 weighted average', 'Reported buy · Historical · 07 Oct 2026'],
    ['₹686.40', 'Buy orders · Visible · primary level'],
    ['₹684.00–₹686.40', 'Chart zone · Estimated'],
  ]);
  assert.equal(levels.filter((l) => l.primary).length, 1);
  assert.equal(levels.filter((l) => l.now).length, 1);
});

test('UI-9 the order book lists sell orders from the top down, marks the primary level, and keeps empty and cut-off sides apart', () => {
  const instrument = stock({ ...synthetic });
  const cov = (observed, expected, truncated = false) => ({ observed, expected, unit: 'levels', truncated });
  const depth = makeLiquiditySnapshot(snapshotInput({ instrument, ...synthetic, coverage: { bid: cov(2, 5), ask: cov(2, 5, true) } }));
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence: [depth], primary: { recordId: depth.id, selector: { side: 'bid', index: 1 } },
    related: [], reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const orders = buildDetail(setup, env()).sections.find((s) => s.key === 'orders');
  assert.equal(orders.status, 'Demo data · Partial coverage · sell side 2/5 levels');
  const [ask, bid] = orders.sides;
  assert.deepEqual(ask.rows.map((r) => r.price), ['₹690.00', '₹689.85']);
  assert.equal(ask.state, 'Partial coverage · 2/5 levels');
  assert.equal(bid.state, '');
  assert.equal(orders.orderCounts, true);
  assert.deepEqual(bid.rows.map((r) => [r.price, r.quantity, r.orders, r.marker]), [['₹689.75', '2,400 shares', '3 orders', ''], ['₹686.40', '24,000 shares', 'not given', 'primary level']]);

  const empty = (truncated) => makeLiquiditySnapshot(snapshotInput({ id: `d-${truncated}`, instrument, ...synthetic, asks: [], coverage: { bid: cov(2, 5), ask: cov(0, 5, truncated) } }));
  const sideOf = (snapshot) => buildDetail(makeSetupCandidate({ id: 'e', instrument, direction: 'buying', evidence: [snapshot], primary: { recordId: snapshot.id, selector: { side: 'bid', index: 0 } },
    related: [], reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' }), env()).sections.find((s) => s.key === 'orders').sides[0];
  assert.deepEqual([sideOf(empty(false)).title, sideOf(empty(false)).line], ['No visible sell orders', 'Visible · as of 10:44:50']);
  assert.deepEqual([sideOf(empty(true)).title, sideOf(empty(true)).line], ['Sell orders', 'Unavailable · source truncated the depth · as of 10:44:50']);
});

test('UI-10 stale evidence says so on the row', () => {
  const instrument = stock({ ...synthetic });
  const quote = makeQuote(quoteInput({ instrument, ...synthetic, exchangeTime: T('10:40:00'), availableAt: T('10:40:01') }));
  const volume = makeVolumeContext(volumeInput({ instrument, ...synthetic, numeratorBucket: { sessionType: 'regular', elapsedMinutes: null },
    baselineBucket: { sessionType: 'regular', elapsedMinutes: null }, sessionDate: '2026-10-07', availableAt: '2026-10-07T15:45:00+05:30' }));
  const zone = makeChartZone(zoneInput({ instrument, ...synthetic }));
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence: [zone, quote, volume], primary: { recordId: zone.id }, related: [],
    reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const row = buildScreen({ ...env(), setups: [setup] }).sides[0].rows[0];
  assert.deepEqual([row.now.price, row.now.state], ['₹689.80', 'Stale · as of 10:40:00']);
  assert.equal(row.volume, 'Volume · Stale · as of 07 Oct 15:30:00', 'a stale ratio is not shown on the row');
  const volumeSection = buildDetail(setup, env()).sections.find((x) => x.key === 'volume').items[0];
  assert.deepEqual([volumeSection.line, volumeSection.status],
    ['2.8× usual · median of 20 prior sessions at 90 min · as of 07 Oct 15:30:00', 'Demo data · Stale · as of 07 Oct 15:30:00'], 'the detail keeps it, labelled stale');
});

test('UI-17 a stale book level or an expired zone keeps its level but says so beside it', () => {
  const instrument = stock({ ...synthetic });
  const depth = makeLiquiditySnapshot(snapshotInput({ instrument, ...synthetic, exchangeTime: T('10:40:00'), receiveTime: T('10:40:01') }));
  const zone = makeChartZone(zoneInput({ instrument, ...synthetic, invalidatedAt: T('10:05:00') }));
  const mk = (evidence, primary) => makeSetupCandidate({ id: `s-${primary.recordId}`, instrument, direction: 'buying', evidence, primary, related: [],
    reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const rows = buildScreen({ ...env(), setups: [mk([depth], { recordId: depth.id, selector: { side: 'bid', index: 1 } }), mk([zone], { recordId: zone.id })] }).sides[0].rows;
  assert.deepEqual(rows.map((r) => [r.primary.level, r.primary.liveness, r.primary.status]), [
    ['₹686.40', 'observation', 'Demo data · Stale · as of 10:40:00'],
    ['₹684.00–₹686.40', 'estimated', 'Demo data · Expired zone · 09 Oct 2026'],
  ]);
});

test('UI-11 synthetic report links are shown as text, observed ones as links', () => {
  const synth = makeInstitutionalActivity(reportInput({ instrument: stock({ ...synthetic }), ...synthetic }));
  const observedInstrument = stock();
  const observed = makeInstitutionalActivity(reportInput({ instrument: observedInstrument }));
  const linkOf = (report, instrument) => {
    const zone = makeChartZone(zoneInput({ instrument, ...(report.provenance === 'synthetic' ? synthetic : {}) }));
    const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence: [zone, report], primary: { recordId: zone.id }, related: [report],
      reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
    return buildDetail(setup, env({ registry: LIVE })).sections.find((s) => s.key === 'reported').items[0].link;
  };
  assert.deepEqual(linkOf(synth, synth.instrument), { href: null, text: 'Source (synthetic example link, not opened): https://example.org/synthetic/bulk/2026-10-07', open: false });
  assert.deepEqual(linkOf(observed, observedInstrument), { href: 'https://example.org/synthetic/bulk/2026-10-07', text: 'Source', open: true });
});

test('UI-12 the model is deterministic, deeply frozen and never reads the clock', () => {
  const setups = [setupOn('HINDALCO', { kinds: ['zone', 'quote', 'depth', 'volume'] }), setupOn('TATASTEEL', { direction: 'selling' })];
  withDateGuard(() => {
    const a = buildScreen({ ...env(), setups });
    const b = buildScreen({ ...env(), setups });
    assert.deepEqual(a, b);
    assertDeepFrozen(a);
    for (const s of setups) assertDeepFrozen(buildDetail(s, env()));
  });
});

test('UI-13 bad input throws a ContractError naming the problem', () => {
  const setup = setupOn('HINDALCO');
  expectCode(assert, () => buildScreen({ ...env(), setups: [setup], extra: 1 }), 'unknown_ctx_key');
  expectCode(assert, () => buildScreen({ policy: POLICY, registry: SOURCE_REGISTRY, setups: [] }), 'ctx_required');
  expectCode(assert, () => buildScreen({ ...env(), setups: [JSON.parse(JSON.stringify(setup))] }), 'unvalidated_record');
  expectCode(assert, () => buildScreen({ ...env(), setups: 'x' }), 'bad_type');
  expectCode(assert, () => buildScreen({ ...env({ registry: { sources: [] } }), setups: [] }), 'ctx_required');
  expectCode(assert, () => buildScreen({ ...env({ asOf: '2026-10-09T10:45:00' }), setups: [] }), 'bad_timestamp');
  expectCode(assert, () => buildScreen({ ...env({ asOf: T('10:00:00') }), setups: [setup] }), 'time_order');
  expectCode(assert, () => buildDetail(setup, { ...env(), query: 'x' }), 'unknown_ctx_key');
  expectCode(assert, () => buildDetail({ kind: 'SetupCandidate' }, env()), 'unvalidated_record');
});

test('UI-18 a reported primary corrected or withdrawn after the setup was built is refused at the screen time', () => {
  const instrument = stock({ ...synthetic });
  const r = (over) => makeInstitutionalActivity(reportInput({ instrument, ...synthetic, side: 'sell', ...over }));
  const v1 = r({ id: 'v1' });
  const later = { publishedAt: '2026-10-09T19:00:00+05:30', availableAt: '2026-10-09T19:05:00+05:30', sourceVersion: 2, supersedesSourceVersion: 1 };
  const mk = (v2) => makeSetupCandidate({ id: `s-${v2.id}`, instrument, direction: 'selling', evidence: [v1], primary: { recordId: 'v1' }, related: [v1, v2],
    reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const withdrawn = mk(r({ id: 'w2', status: 'withdrawn', ...later }));
  const corrected = mk(r({ id: 'c2', price: '690.00', ...later }));
  for (const setup of [withdrawn, corrected]) {
    assert.equal(buildScreen({ ...env(), setups: [setup] }).sides[1].rows[0].primary.level, '₹686.4375 weighted average', 'fine before the change is known');
    expectCode(assert, () => buildScreen({ ...env({ asOf: '2026-10-09T20:00:00+05:30' }), setups: [setup] }), 'invalid_primary');
    expectCode(assert, () => buildDetail(setup, env({ asOf: '2026-10-09T20:00:00+05:30' })), 'invalid_primary');
  }
});

test('UI-19 demo wording follows the setups, and a fixture registry refuses observed setups', () => {
  const observed = setupOn('HINDALCO', { provenance: 'observed', kinds: ['depth', 'quote'], primary: 'depth' });
  expectCode(assert, () => buildScreen({ ...env(), setups: [observed] }), 'bad_enum');
  const mixed = buildScreen({ ...env({ registry: LIVE }), setups: [observed, setupOn('TATASTEEL', { direction: 'selling' })], query: 'zz' });
  assert.equal(mixed.header.mode, 'Demo data', 'one synthetic setup makes the screen a demo');
  assert.equal(mixed.header.notice, 'Demo setups · not qualified · not ranked · no scan run');
  assert.equal(mixed.sides[0].note, 'No demo setups match “ZZ”');
  const real = buildScreen({ ...env({ registry: LIVE }), setups: [observed], query: 'zz' });
  assert.deepEqual([real.header.mode, real.coverage.summary, real.sides[0].note, real.sides[1].note],
    [null, '1 setup · not ranked', 'No setups match “ZZ”', 'No setups match “ZZ”']);
  const realText = JSON.stringify({ ...real, coverage: { ...real.coverage, sources: [] } });
  assert.ok(!realText.toLowerCase().includes('demo'), `no demo wording for observed data: ${realText}`);
  assert.equal(buildDetail(observed, env({ registry: LIVE })).sections.at(-1).lines[0], 'Not evaluated · no qualification rules exist yet');
  // An Unavailable value built with the default (observed) provenance inside a synthetic setup is still marked demo.
  const instrument = stock({ ...synthetic });
  const zone = makeChartZone(zoneInput({ instrument, ...synthetic }));
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence: [zone, unavailable('VolumeContext', 'not_connected')], primary: { recordId: zone.id },
    related: [], reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  assert.deepEqual(buildDetail(setup, env()).sections.find((x) => x.key === 'volume'), {
    key: 'volume', title: 'Volume', missing: 'Volume · Unavailable · source not connected', status: 'Demo data' });
});

test('UI-27 the row and every detail section show the same record of each kind', () => {
  const instrument = stock({ ...synthetic });
  const s = (over) => ({ instrument, ...synthetic, ...over });
  const zone = makeChartZone(zoneInput(s()));
  const quote = makeQuote(quoteInput(s()));
  const volume = makeVolumeContext(volumeInput(s()));
  const stale = makeLiquiditySnapshot(snapshotInput(s({ id: 'stale', bids: [{ price: '680.00', quantity: 100 }], exchangeTime: T('10:30:00'), receiveTime: T('10:30:01'),
    coverage: { bid: { observed: 1, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 2, expected: 5, unit: 'levels', truncated: false } } })));
  const fresh = makeLiquiditySnapshot(snapshotInput(s({ id: 'fresh' })));
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying',
    evidence: [zone, unavailable('Quote', 'stale', { provenance: 'synthetic' }), quote, unavailable('VolumeContext', 'not_connected', { provenance: 'synthetic' }), volume, stale, fresh],
    primary: { recordId: 'fresh', selector: { side: 'bid', index: 1 } }, related: [], reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const row = buildScreen({ ...env(), setups: [setup] }).sides[0].rows[0];
  assert.equal(row.now.price, '₹689.80', 'the real quote, not the Unavailable listed before it');
  assert.equal(row.volume, 'Volume 2.8× usual · as of 10:45:00');
  const detail = buildDetail(setup, env());
  const orders = detail.sections.find((x) => x.key === 'orders');
  assert.equal(orders.status, 'Demo data', 'the primary snapshot, not the stale one listed first');
  assert.ok(orders.sides[1].rows.some((r) => r.primary));
  assert.equal(detail.sections.find((x) => x.key === 'volume').items[0].line, '2.8× usual · median of 20 prior sessions at 90 min · as of 10:45:00');
});

test('UI-28 duplicate setup ids are refused, and search text drops unsafe characters before its length cap', () => {
  const a = setupOn('HINDALCO', { id: 'dup' });
  const b = setupOn('TATASTEEL', { id: 'dup', direction: 'selling' });
  expectCode(assert, () => buildScreen({ ...env(), setups: [a, b] }), 'bad_enum');
  assert.equal(normalizeQuery('ß'.repeat(40)).length, MAX_QUERY_LENGTH, 'capped after upper-casing');
  assert.equal(normalizeQuery('‮abc​'), 'ABC', 'bidi and invisible characters removed');
  assert.equal(normalizeQuery('  inf  '), 'INF');
});

test('UI-29 an order book without counts has no order column; levels carry their liveness; the header is not redrawn on search', () => {
  const instrument = stock({ ...synthetic });
  const depth = makeLiquiditySnapshot(snapshotInput({ instrument, ...synthetic, bids: [{ price: '689.75', quantity: 2400 }, { price: '686.40', quantity: 24000 }] }));
  const zone = makeChartZone(zoneInput({ instrument, ...synthetic }));
  const report = makeInstitutionalActivity(reportInput({ instrument, ...synthetic }));
  const quote = makeQuote(quoteInput({ instrument, ...synthetic }));
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence: [depth, zone, report, quote], primary: { recordId: depth.id, selector: { side: 'bid', index: 1 } },
    related: [report], reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const detail = buildDetail(setup, env());
  const orders = detail.sections.find((x) => x.key === 'orders');
  assert.equal(orders.orderCounts, false);
  assert.ok(orders.sides.every((side) => side.rows.every((r) => r.orders === null)));
  assert.deepEqual(detail.levels.map((l) => [l.liveness, l.primary]), [['now', false], ['historical', false], ['observation', true], ['estimated', false]]);

  const doc = new FakeDocument();
  renderScreen(doc, buildScreen({ ...env(), setups: [setup] }));
  const feed = doc.getElementById('feed-status');
  const first = feed.childNodes[0];
  renderScreen(doc, buildScreen({ ...env(), setups: [setup], query: 'hin' }));
  assert.equal(feed.childNodes[0], first, 'the live status line keeps its nodes when its words do not change');
  assert.equal(feed.textContent, 'Demo data 09 Oct 2026 · 10:45:00 IST');
});

test('UI-38 a revived setup reads exactly like the original', () => {
  const instrument = stock({ ...synthetic });
  const s = (over) => reportInput({ instrument, ...synthetic, ...over });
  const v1 = makeInstitutionalActivity(s({ id: 'r1' }));
  const v2 = makeInstitutionalActivity(s({ id: 'r2', sourceVersion: 2, supersedesSourceVersion: 1, publishedAt: '2026-10-08T19:00:00+05:30', availableAt: '2026-10-08T19:05:00+05:30',
    quantity: { value: 450000, unit: 'shares', segment: 'EQ' } }));
  const zone = makeChartZone(zoneInput({ instrument, ...synthetic }));
  const setup = makeSetupCandidate({ id: 's', instrument, direction: 'buying', evidence: [zone, v2], primary: { recordId: zone.id }, related: [v1, v2],
    reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
  const revived = reviveRecord(JSON.stringify(setup));
  assert.notEqual(revived, setup);
  assert.deepEqual(buildDetail(revived, env()), buildDetail(setup, env()));
  assert.deepEqual(buildDetail(revived, env()).sections.find((x) => x.key === 'reported').items[0].earlier,
    [{ text: 'Version 1 · Quantity 12,00,000 shares', status: 'Demo data · Superseded by version 2' }]);
});
