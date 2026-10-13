// Slice 3: synthetic demo history (FIX). Every check names the symbol.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FIXTURE_HISTORY, FIXTURE_HISTORY_POLICY, FIXTURE_COMPARISON, FIXTURE_HISTORY_SERIES, FIXTURE_HISTORY_CALENDAR,
} from '../src/history-fixtures.js';
import { FIXTURE_AS_OF, instruments } from '../src/fixtures.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { comparisonView } from '../src/comparison-display.js';
import { reviveComparisonResult } from '../src/comparison.js';
import { HISTORY_TEXT } from '../src/history-text.js';
import { isRegistered } from '../src/registry.js';
import { toPlainData } from '../src/exact.js';
import { importSpecifiers } from './_support/imports.js';
import { withDateGuard } from './_support/history-builders.js';

const view = (symbol) => comparisonView(FIXTURE_HISTORY[symbol], { asOf: FIXTURE_AS_OF, policy: FIXTURE_HISTORY_POLICY });

test('FIX-10 demo history meets every target at FIXTURE_AS_OF, and every status says Demo data', () => {
  assert.deepEqual(Object.keys(FIXTURE_HISTORY).sort(), ['HDFCBANK', 'HINDALCO', 'ITC', 'JSWSTEEL', 'TATASTEEL']);
  assert.equal(FIXTURE_HISTORY.INFY, undefined, 'INFY has no demo history');
  assert.equal(FIXTURE_HISTORY_CALENDAR.basis, 'universe');
  assert.equal(FIXTURE_HISTORY_CALENDAR.sessions.at(-1), '2026-10-08');
  for (const [symbol, result] of Object.entries(FIXTURE_HISTORY)) {
    assert.ok(isRegistered(result), symbol);
    assert.equal(result.referenceDate, '2026-10-08', symbol);
    assert.equal(result.asOf, FIXTURE_AS_OF, symbol);
    assert.match(view(symbol).status, /^Demo data · /, symbol);
  }
  const h = FIXTURE_HISTORY.HINDALCO;
  assert.equal(h.status, 'ok');
  assert.deepEqual([h.matched.reference.direction, h.matched.reference.volumeRegime], ['up', 'high']);
  assert.ok(h.matched.counts.matured >= 10, `HINDALCO matured ${h.matched.counts.matured}`);
  assert.equal(h.matched.counts.pending, 1);
  assert.equal(h.baselineStatus, 'sufficient');
  assert.equal(view('HINDALCO').status, 'Demo data · Daily comparison · based on 08 Oct 2026');
  assert.deepEqual(view('HINDALCO').tables.map((t) => t.note), ['5 most recent', '10 most recent']);

  const t = FIXTURE_HISTORY.TATASTEEL;
  assert.deepEqual([t.matched.reference.direction, t.matched.reference.volumeRegime], ['down', 'high']);
  assert.equal(t.matched.counts.matured, 3);
  assert.equal(t.matched.counts.pending, 1);

  const hd = FIXTURE_HISTORY.HDFCBANK;
  assert.equal(FIXTURE_HISTORY_SERIES.HDFCBANK.bars[0].date, '2025-11-03');
  assert.match(view('HDFCBANK').status, /^Demo data · Partial coverage · \d+\/\d+ sessions$/);
  assert.equal(hd.baselineStatus, 'insufficient');
  assert.ok(hd.baselineCount < FIXTURE_COMPARISON.baseline.minSample);
  assert.match(view('HDFCBANK').baseline.missing, /^Insufficient comparable history · /);

  const itc = FIXTURE_HISTORY.ITC;
  assert.ok(Math.abs(itc.reference.features.returnPpm - 90000) <= 20, `ITC moved ${itc.reference.features.returnPpm} ppm`);
  assert.ok(itc.reference.features.rvHundredths >= 600, 'about 7× volume');
  assert.equal(itc.matched.counts.found, 0);
  assert.equal(view('ITC').empty, HISTORY_TEXT.noComparable);
  assert.deepEqual(view('ITC').tables, []);

  const j = FIXTURE_HISTORY.JSWSTEEL;
  assert.equal(FIXTURE_HISTORY_SERIES.JSWSTEEL.bars.length, 15);
  assert.deepEqual([j.status, j.reasonCode], ['unavailable', 'baseline_missing']);
  assert.deepEqual(toPlainData(view('JSWSTEEL')), { available: false, demo: true, status: 'Demo data · Unavailable · baseline missing', missing: 'Unavailable · baseline missing' });
  withDateGuard(() => { for (const symbol of Object.keys(FIXTURE_HISTORY)) view(symbol); });
});

test('FIX-11 demo history round-trips through reviveComparisonResult and is synthetic only', () => {
  for (const [symbol, result] of Object.entries(FIXTURE_HISTORY)) {
    const revived = reviveComparisonResult(JSON.stringify(result));
    assert.deepEqual(revived, result, symbol);
    assert.equal(result.provenance, 'synthetic', symbol);
    assert.equal(result.sourceId, 'fixture', symbol);
    assert.ok(view(symbol).demo, symbol);
  }
  for (const [symbol, series] of Object.entries(FIXTURE_HISTORY_SERIES)) {
    assert.equal(series.provenance, 'synthetic', symbol);
    assert.equal(series.sourceId, 'fixture', symbol);
    assert.equal(series.instrument, instruments[symbol], `${symbol} uses the slice 1 fixture instrument`);
    assert.equal(series.priceBasis, 'source_adjusted', symbol);
  }
  assert.equal(FIXTURE_COMPARISON.ruleVersion, 'fixture-hist-0');
  assert.equal(FIXTURE_COMPARISON.availableAt, '2026-10-09T08:00:00+05:30');
  assert.ok(Date.parse(FIXTURE_COMPARISON.availableAt) <= Date.parse(FIXTURE_AS_OF));
  const constants = (d) => { const { id, ruleVersion, availableAt, kind, ...rest } = toPlainData(d); return rest; };
  assert.deepEqual(constants(FIXTURE_COMPARISON), constants(PROPOSED_COMPARISON), 'the fixture rule has the proposed constants');
  assert.deepEqual(FIXTURE_HISTORY_POLICY, { maxDepthAgeMs: 60000, maxQuoteAgeMs: 60000, maxFuturesAgeMs: 93600000, maxVolumeContextAgeMs: 900000,
    latestSessionDate: '2026-10-08', latestFinalBarDate: '2026-10-08' });
  const text = readFileSync(new URL('../src/history-fixtures.js', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /'observed'/, 'no observed provenance in the demo module');
  assert.deepEqual(importSpecifiers(text).sort(), ['./bars.js', './calendar.js', './comparison-definition.js', './comparison.js', './exact.js', './fixtures.js', './time.js']);
  const index = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(index, /history-fixtures/, 'the public index never loads demo history');
});
