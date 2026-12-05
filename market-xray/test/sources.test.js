import test from 'node:test';
import assert from 'node:assert/strict';
import { SOURCE_REGISTRY, SOURCE_IDS, connectionFor, availabilityText, makeSourceRegistry, sourceConnectionFor } from '../src/sources.js';
import { unavailable, reviveRecord } from '../src/evidence.js';
import { isRegistered } from '../src/registry.js';
import { expectCode } from './_support/date-guard.js';

const LIVE = makeSourceRegistry({ mode: 'live' });

test('SRC-1 only the synthetic fixture source is connected; every provider is unverified except the Kite instrument list and the NSE files read on 4 Dec', () => {
  const VERIFIED = ['daily-bars/NSE UDiFF CM bhavcopy (end-of-day download; read 4 Dec 2026)', 'instrument-master/Kite Connect instrument list',
    'futures-eod/NSE UDiFF F&O bhavcopy (end-of-day download; read 4 Dec 2026)', 'corporate-actions/NSE F&O lot changes (split and bonus factor; TECHM 30 Nov 2026)'];
  assert.equal(SOURCE_REGISTRY.mode, 'fixture');
  assert.deepEqual(SOURCE_IDS, ['fixture', 'daily-bars', 'intraday-bars', 'depth', 'quotes', 'trade-level-volume', 'institutional-disclosures',
    'participant-classification', 'instrument-master', 'futures-eod', 'sector-membership', 'trading-calendar', 'corporate-actions', 'futures-quotes']);
  const verified = [];
  for (const s of SOURCE_REGISTRY.sources) {
    assert.equal(s.connection, s.id === 'fixture' ? 'synthetic' : 'not_connected', s.id);
    for (const c of s.candidates) {
      const expected = VERIFIED.includes(`${s.id}/${c.name}`) ? 'verified' : 'unverified';
      assert.equal(c.verification, expected, `${s.id}: ${c.name}`);
      if (c.verification === 'verified') verified.push(`${s.id}/${c.name}`);
    }
  }
  assert.deepEqual(verified, VERIFIED, 'exactly these verified providers');
  assert.ok(isRegistered(SOURCE_REGISTRY));
  assert.ok(Object.isFrozen(SOURCE_REGISTRY.sources[0]));
});

test('SRC-2 fixture mode wording for every documented situation', () => {
  const cases = [
    ['demo', 'demo', 'Demo data'],
    ['chart', 'chart_only', 'Chart data only'],
    ['institutional', 'no_match', 'No matching institutional report available'],
    ['institutional', 'not_connected', 'Institutional reports unavailable · source not connected'],
    ['depth', 'not_connected', 'Visible orders unavailable · source not connected'],
    ['depth', 'no_data_for_instrument', 'Visible orders unavailable · no depth for this stock'],
    ['futures', 'no_contract_in_source', 'Futures context unavailable · no contract in source'],
    ['futures', 'not_connected', 'Futures context unavailable · source not connected'],
    ['futures', 'no_history_for_this_contract', 'Futures context unavailable · no history for this contract'],
  ];
  for (const [kind, situation, text] of cases) assert.equal(availabilityText(kind, situation, SOURCE_REGISTRY), text, `${kind}/${situation}`);
});

test('SRC-3 a live run with no connected source never claims "no match"', () => {
  assert.equal(connectionFor('institutional', LIVE), 'not_connected');
  assert.equal(availabilityText('institutional', 'no_match', LIVE), 'Institutional reports unavailable · source not connected');
  assert.equal(availabilityText('depth', 'no_data_for_instrument', LIVE), 'Visible orders unavailable · source not connected');
  assert.equal(availabilityText('futures', 'no_contract_in_source', LIVE), 'Futures context unavailable · source not connected');
  assert.equal(availabilityText('futures', 'no_history_for_this_contract', LIVE), 'Futures context unavailable · source not connected');
  const connected = makeSourceRegistry({ mode: 'live', connections: { 'institutional-disclosures': 'observed' } });
  assert.equal(availabilityText('institutional', 'no_match', connected), 'No matching institutional report available');
  assert.equal(SOURCE_REGISTRY.sources.find((s) => s.id === 'institutional-disclosures').connection, 'not_connected', 'default registry is untouched');
});

test('SRC-4 an Unavailable value maps to its wording', () => {
  assert.equal(availabilityText(unavailable('InstitutionalActivity', 'no_match', { registry: SOURCE_REGISTRY }), SOURCE_REGISTRY), 'No matching institutional report available');
  const depthLive = makeSourceRegistry({ mode: 'live', connections: { depth: 'observed' } });
  const noDepth = unavailable('LiquiditySnapshot', 'no_data_for_instrument', { registry: depthLive });
  assert.equal(availabilityText(noDepth, depthLive), 'Visible orders unavailable · no depth for this stock');
  assert.equal(availabilityText(noDepth, LIVE), 'Visible orders unavailable · source not connected', 'availabilityText still checks the registry it is given');
  assert.equal(availabilityText(unavailable('ChartZone', 'chart_only'), SOURCE_REGISTRY), 'Chart data only');
  expectCode(assert, () => availabilityText(unavailable('VolumeContext', 'baseline_missing'), SOURCE_REGISTRY), 'bad_enum');
});

test('SRC-6 "the source answered" reasons can only be built for a connected source', () => {
  for (const [kind, reason] of [['InstitutionalActivity', 'no_match'], ['LiquiditySnapshot', 'no_data_for_instrument'], ['InstrumentContext', 'no_contract_in_source'], ['InstrumentContext', 'no_history_for_this_contract']]) {
    assert.throws(() => unavailable(kind, reason), (e) => e.code === 'ctx_required' && e.kind === 'Unavailable' && e.field === 'options.registry', `${kind}/${reason} without a registry`);
    expectCode(assert, () => unavailable(kind, reason, { registry: LIVE }), 'bad_enum', `${kind}/${reason} on a disconnected source`);
    assert.equal(unavailable(kind, reason, { registry: SOURCE_REGISTRY }).sourceConnection, 'synthetic');
  }
  const observed = makeSourceRegistry({ mode: 'live', connections: { 'institutional-disclosures': 'observed' } });
  assert.equal(unavailable('InstitutionalActivity', 'no_match', { registry: observed }).sourceConnection, 'observed');
  assert.equal('sourceConnection' in unavailable('InstitutionalActivity', 'not_connected'), false);
  assert.equal(sourceConnectionFor('Quote', LIVE), 'not_connected');
  expectCode(assert, () => sourceConnectionFor('Quote', {}), 'ctx_required');
});

test('SRC-7 makeSourceRegistry checks its argument and rejects unknown source ids', () => {
  expectCode(assert, () => makeSourceRegistry(), 'bad_type');
  expectCode(assert, () => makeSourceRegistry({}), 'missing_field');
  expectCode(assert, () => makeSourceRegistry({ mode: 'live', connections: { dept: 'observed' } }), 'unknown_field');
  expectCode(assert, () => makeSourceRegistry({ mode: 'live', extra: 1 }), 'unknown_field');
});

test('SRC-5 errors: registry required, unknown kinds, situations and pairs', () => {
  expectCode(assert, () => availabilityText('depth', 'not_connected'), 'ctx_required');
  expectCode(assert, () => availabilityText('depth', 'not_connected', { mode: 'fixture', sources: [] }), 'ctx_required');
  expectCode(assert, () => availabilityText('heatmap', 'not_connected', SOURCE_REGISTRY), 'bad_enum');
  expectCode(assert, () => availabilityText('depth', 'cloudy', SOURCE_REGISTRY), 'bad_enum');
  expectCode(assert, () => availabilityText('depth', 'chart_only', SOURCE_REGISTRY), 'bad_enum');
  expectCode(assert, () => makeSourceRegistry({ mode: 'paper' }), 'bad_enum');
  expectCode(assert, () => makeSourceRegistry({ mode: 'live', connections: { depth: 'maybe' } }), 'bad_enum');
});

test('SRC-8 a "source answered" value is as synthetic or observed as its source', () => {
  const fx = unavailable('InstitutionalActivity', 'no_match', { registry: SOURCE_REGISTRY });
  assert.deepEqual([fx.provenance, fx.sourceConnection], ['synthetic', 'synthetic']);
  expectCode(assert, () => unavailable('InstitutionalActivity', 'no_match', { registry: SOURCE_REGISTRY, provenance: 'observed' }), 'bad_enum');
  const observed = makeSourceRegistry({ mode: 'live', connections: { 'institutional-disclosures': 'observed' } });
  assert.equal(unavailable('InstitutionalActivity', 'no_match', { registry: observed }).provenance, 'observed');
  const json = JSON.parse(JSON.stringify(fx));
  expectCode(assert, () => reviveRecord({ ...json, provenance: 'observed' }), 'bad_enum', 'revival rejects the contradiction too');
});

test('SRC-9 a kind with two documented sources counts as connected when either is', () => {
  const intraday = makeSourceRegistry({ mode: 'live', connections: { 'intraday-bars': 'observed' } });
  assert.equal(sourceConnectionFor('ChartZone', intraday), 'observed');
  assert.equal(sourceConnectionFor('VolumeProfile', intraday), 'observed');
  assert.ok(unavailable('ChartZone', 'no_data_for_instrument', { registry: intraday }));
  const mixed = makeSourceRegistry({ mode: 'live', connections: { 'daily-bars': 'synthetic', 'intraday-bars': 'observed' } });
  assert.equal(sourceConnectionFor('VolumeContext', mixed), 'observed', 'the strongest connection wins');
});

test('SRC-10 futures-quotes answers for futures context, and connectionFor takes the strongest source', () => {
  const quotesOnly = makeSourceRegistry({ mode: 'live', connections: { 'futures-quotes': 'observed' } });
  assert.equal(connectionFor('futures', quotesOnly), 'observed');
  assert.equal(sourceConnectionFor('InstrumentContext', quotesOnly), 'observed');
  assert.equal(availabilityText('futures', 'no_contract_in_source', quotesOnly), 'Futures context unavailable · no contract in source');
  const eodSynthetic = makeSourceRegistry({ mode: 'live', connections: { 'futures-eod': 'synthetic', 'futures-quotes': 'observed' } });
  assert.equal(connectionFor('futures', eodSynthetic), 'observed', 'observed outranks synthetic');
  assert.equal(connectionFor('futures', makeSourceRegistry({ mode: 'live', connections: { 'futures-eod': 'synthetic' } })), 'synthetic');
  assert.equal(connectionFor('futures', LIVE), 'not_connected');
  assert.equal(connectionFor('futures', SOURCE_REGISTRY), 'synthetic', 'fixture mode stays synthetic');
  for (const kind of ['DailyBarSeries', 'PriceVolumeEvent', 'HistoricalMatchSet', 'EventOutcome']) {
    assert.equal(sourceConnectionFor(kind, makeSourceRegistry({ mode: 'live', connections: { 'daily-bars': 'observed' } })), 'observed', kind);
    assert.equal(sourceConnectionFor(kind, LIVE), 'not_connected', kind);
  }
});
