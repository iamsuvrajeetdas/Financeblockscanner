import './_support/no-network.js';
// src/ticks.js and the NSE rule set (eng review D6): NSE price slabs, the month schedule from a stock's
// closes, and the rule set that carries them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { slabTick, slabTickSchedule } from '../src/ticks.js';
import { NSE_RULE_SET, RULE_SET } from '../src/rule-sets.js';
import { ruleSetIdentity } from '../jobs/scan.js';
import { readDoc, tableUnder, exactTick } from './_support/markdown.js';

const SLABS = NSE_RULE_SET.constants['source-nse-1'];

test('TICKS-1 slab edges, and real 30 Sep 2026 closes against the ticks of Kite\'s October lists', () => {
  for (const [close, tick] of [['0.05', '0.01'], ['249.99', '0.01'], ['250.00', '0.05'], ['999.95', '0.05'], ['1000', '0.1'], ['4999.9', '0.1'], ['5000.00', '0.5'],
    ['9999.5', '0.5'], ['10000', '1'], ['19999', '1'], ['20000.00', '5'], ['99000', '5']]) assert.equal(slabTick(close, SLABS), tick, close);
  // The lowest and highest close of each tick class in the 16 Oct universe; all 213 members match (PROBE_1B.md, T5).
  for (const [symbol, close, kite] of [['IDEA', '12.95', '0.01'], ['BANKBARODA', '230.55', '0.01'], ['SWIGGY', '250.10', '0.05'], ['INFY', '994.10', '0.05'],
    ['AUBANK', '1010.30', '0.1'], ['INDIGO', '4984.00', '0.1'], ['ALKEM', '5163.50', '0.5'], ['DIVISLAB', '9291.50', '0.5'], ['OFSS', '10630.00', '1'],
    ['SOLARINDS', '19700.00', '1'], ['SHREECEM', '22345.00', '5'], ['BOSCHLTD', '47100.00', '5']]) assert.equal(slabTick(close, SLABS), kite, symbol);
});

test('TICKS-2 month M takes the slab of the last close of month M − 1; a month with no bar leaves the next one unknown', () => {
  const bar = (date, close) => ({ date, close });
  assert.deepEqual(slabTickSchedule([bar('2026-08-28', '990.00'), bar('2026-09-29', '1003.00'), bar('2026-09-30', '998.00'), bar('2026-10-30', '1001.00')], SLABS),
    [{ from: '2026-09-01', tick: '0.05' }, { from: '2026-11-01', tick: '0.1' }], 'September and October both from closes under 1000, merged; the 29 Sep close is not the last');
  assert.deepEqual(slabTickSchedule([bar('2026-07-31', '240.00'), bar('2026-09-30', '260.00'), bar('2026-10-01', '261.00')], SLABS),
    [{ from: '2026-08-01', tick: '0.01' }, { from: '2026-09-01', tick: null }, { from: '2026-10-01', tick: '0.05' }]);
  assert.deepEqual(slabTickSchedule([], SLABS), []);
});

test('TICKS-3 the NSE rule set: a new id, unfrozen until after the backfill, the same scanner, late seals enter at the next auction', () => {
  const { ruleSetId } = ruleSetIdentity(NSE_RULE_SET);
  assert.match(ruleSetId, /^rs-[0-9a-f]{12}$/);
  assert.notEqual(ruleSetId, ruleSetIdentity(RULE_SET).ruleSetId);
  assert.deepEqual([NSE_RULE_SET.frozenAt, NSE_RULE_SET.constantsHash], [null, null]);
  assert.equal(NSE_RULE_SET.constants['zone-daily-1'], RULE_SET.constants['zone-daily-1']);
  assert.equal(NSE_RULE_SET.constants['gates-daily-1'], RULE_SET.constants['gates-daily-1']);
  assert.deepEqual(NSE_RULE_SET.constants['call-swing-1'], { ...RULE_SET.constants['call-swing-1'], lateSealEntry: 'next_auction' });
  assert.equal(SLABS.bars, 'nse-udiff');
  assert.equal(SLABS.slabsBelow.length + 1, SLABS.ticks.length);
  assert.ok(Object.isFrozen(SLABS.ticks));
  assert.equal(RULE_SET.constants['call-swing-1'].lateSealEntry, undefined, 'rs-720102371efd is untouched');
});

test('TICKS-4 the SPEC.md section 9 NSE table lists every constant the NSE rule set adds to RULE_SET, with its value', () => {
  const { rows } = tableUnder(readDoc('SPEC.md'), 'NSE rule set (Phase 1)', 'SPEC.md');
  const text = (v) => (Array.isArray(v) ? v.join('/') : String(v));
  const expected = [];
  for (const [rule, values] of Object.entries(NSE_RULE_SET.constants)) {
    for (const [k, v] of Object.entries(values)) if (RULE_SET.constants[rule]?.[k] !== v) expected.push([`${rule}.${k}`, text(v)]);
  }
  assert.deepEqual(rows.map((r) => [`${exactTick(r.Rule)}.${exactTick(r.Constant)}`, exactTick(r.Value)]), expected);
});
