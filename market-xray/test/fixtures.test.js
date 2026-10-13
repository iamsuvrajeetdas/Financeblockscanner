// The only test file that imports fixtures.js. Every check names the fixture id.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FIXTURE_AS_OF, FIXTURE_POLICY, FIXTURE_REGISTRY, EXPECTED_STATES, EVIDENCE_FIXTURES, ALL_FIXTURES, relatedFor, candidates, instruments, missing,
} from '../src/fixtures.js';
import { evidenceState, recordToInput, reviveRecord, PROPOSED_POLICY } from '../src/evidence.js';
import { evidenceLabel, evidenceLine, displayStatus } from '../src/display.js';
import { availabilityText } from '../src/sources.js';
import { formatLevel } from '../src/text.js';
import { isRegistered } from '../src/registry.js';
import * as api from '../src/index.js';
import { expectCode, withDateGuard } from './_support/date-guard.js';

const nameOf = (r) => r.id ?? `missing ${r.missingKind}`;
const SELECTORS = {
  'fx-depth-hindalco': { side: 'bid', index: 4 },
  'fx-depth-tatasteel': { side: 'ask', index: 1 },
  'fx-depth-infy': { side: 'ask', index: 2 },
  'fx-depth-jswsteel-circuit': { side: 'ask' },
};
const stateCtx = (r) => ({ asOf: FIXTURE_AS_OF, policy: FIXTURE_POLICY, ...(r.kind === 'InstitutionalActivity' ? { related: relatedFor(r) } : {}) });
const lineCtx = (r) => ({ asOf: FIXTURE_AS_OF, ...(SELECTORS[r.id] ? { selector: SELECTORS[r.id] } : {}) });

test('FIX-1 every fixture is synthetic, from the fixture source, with synthetic names and links', () => {
  for (const r of ALL_FIXTURES) {
    assert.ok(isRegistered(r), nameOf(r));
    assert.equal(r.provenance, 'synthetic', nameOf(r));
    if (r.kind !== 'Unavailable') assert.equal(r.sourceId, 'fixture', nameOf(r));
    if (r.participant !== undefined) assert.match(r.participant, /\(synthetic\)$/, nameOf(r));
    if (r.sourceLink !== undefined) assert.match(r.sourceLink, /^https:\/\/example\.org\/synthetic\//, nameOf(r));
  }
  assert.equal(FIXTURE_REGISTRY.mode, 'fixture');
  const dates = { latestSessionDate: undefined, latestFinalBarDate: undefined };
  assert.deepEqual({ ...FIXTURE_POLICY, ...dates }, { ...PROPOSED_POLICY, ...dates });
});

test('FIX-2 every evidence fixture has the expected state at FIXTURE_AS_OF, and the table has no stale entries', () => {
  const ids = new Set();
  for (const r of EVIDENCE_FIXTURES) {
    if (r.kind === 'Unavailable') {
      assert.equal(evidenceState(r, stateCtx(r)).state, 'unavailable', nameOf(r));
      continue;
    }
    ids.add(r.id);
    assert.ok(r.id in EXPECTED_STATES, `${r.id} has no expected state`);
    assert.equal(evidenceState(r, stateCtx(r)).state, EXPECTED_STATES[r.id], r.id);
  }
  for (const id of Object.keys(EXPECTED_STATES)) assert.ok(ids.has(id), `EXPECTED_STATES names ${id}, which is not a fixture`);
});

test('FIX-3 fixtures cover every DESIGN.md §9 state this slice owns', () => {
  const states = new Set(EVIDENCE_FIXTURES.map((r) => evidenceState(r, stateCtx(r)).state));
  for (const s of ['current', 'stale', 'partial', 'expired', 'historical', 'superseded', 'unavailable']) assert.ok(states.has(s), s);
  assert.equal(availabilityText(missing.ITC_REPORTS, FIXTURE_REGISTRY), 'No matching institutional report available');
  assert.equal(availabilityText('chart', 'chart_only', FIXTURE_REGISTRY), 'Chart data only');
  assert.equal(availabilityText(missing.TATASTEEL_FUTURES, FIXTURE_REGISTRY), 'Futures context unavailable · no contract in source');
  assert.ok(EVIDENCE_FIXTURES.some((r) => r.kind === 'VolumeProfile' && r.method === 'estimated'), 'estimated profile');
  assert.ok(EVIDENCE_FIXTURES.some((r) => r.kind === 'LiquiditySnapshot' && r.asks.length === 0), 'empty book side');
});

test('FIX-4 fixtures always read Demo data and never Live', () => {
  for (const r of EVIDENCE_FIXTURES) {
    const sel = SELECTORS[r.id];
    const status = displayStatus(r, { ...stateCtx(r), ...(sel ? { selector: sel } : {}) });
    assert.match(status, /^Demo data/, nameOf(r));
    assert.doesNotMatch(status, /Live/, nameOf(r));
    assert.ok(evidenceLabel(r, sel ? { selector: sel } : {}).length > 0, nameOf(r));
    assert.ok(evidenceLine(r, lineCtx(r)).length > 0, nameOf(r));
  }
});

test('FIX-5 setup candidates carry the exact typed primary level', () => {
  const buy = candidates.HINDALCO_BUYING;
  assert.equal(formatLevel(buy.primaryLevel), '₹686.40');
  assert.deepEqual([buy.primaryLevel.semantics, buy.primaryLevel.liveness], ['book', 'observation']);
  const sell = candidates.TATASTEEL_SELLING;
  assert.equal(formatLevel(sell.primaryLevel), '₹161.70');
  assert.deepEqual([sell.primaryLevel.semantics, sell.primaryLevel.liveness], ['execution', 'historical']);
  assert.equal(buy.provenance, 'synthetic');
});

test('FIX-6 every fixture survives recordToInput and a JSON round trip', () => {
  for (const r of ALL_FIXTURES) {
    const revived = reviveRecord(JSON.stringify(r));
    assert.notEqual(revived, r, nameOf(r));
    assert.ok(isRegistered(revived), nameOf(r));
    assert.deepEqual(recordToInput(revived), recordToInput(r), nameOf(r));
    assert.deepEqual(recordToInput(reviveRecord(recordToInput(r))), recordToInput(r), nameOf(r));
  }
});

test('FIX-7 a plain JSON copy is not a record', () => {
  for (const r of EVIDENCE_FIXTURES) {
    const copy = JSON.parse(JSON.stringify(r));
    expectCode(assert, () => evidenceState(copy, stateCtx(r)), 'unvalidated_record', nameOf(r));
    expectCode(assert, () => evidenceLine(copy, lineCtx(r)), 'unvalidated_record', nameOf(r));
  }
});

test('FIX-8 no src function reads the clock while building or reading fixtures', () => {
  withDateGuard(() => {
    for (const r of ALL_FIXTURES) reviveRecord(recordToInput(r));
    for (const r of EVIDENCE_FIXTURES) {
      const sel = SELECTORS[r.id];
      evidenceState(r, stateCtx(r));
      evidenceLine(r, lineCtx(r));
      displayStatus(r, { ...stateCtx(r), ...(sel ? { selector: sel } : {}) });
    }
  });
});

test('FIX-9 the public index never exports or imports fixtures', () => {
  for (const name of ['FIXTURE_AS_OF', 'FIXTURE_POLICY', 'EXPECTED_STATES', 'ALL_FIXTURES', 'EVIDENCE_FIXTURES', 'candidates', 'instruments', 'relatedFor']) {
    assert.equal(name in api, false, name);
  }
  const index = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(index, /from\s+'\.\/fixtures\.js'/);
  assert.doesNotMatch(index, /history-fixtures/, 'src/index.js neither imports nor re-exports history-fixtures.js');
  for (const name of ['FIXTURE_HISTORY', 'FIXTURE_COMPARISON', 'FIXTURE_HISTORY_POLICY', 'FIXTURE_HISTORY_SERIES', 'FIXTURE_HISTORY_CALENDAR']) {
    assert.equal(name in api, false, name);
  }
  assert.equal(Object.keys(instruments).length, 9);
});
