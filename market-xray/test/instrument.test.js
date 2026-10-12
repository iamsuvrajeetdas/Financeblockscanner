import test from 'node:test';
import assert from 'node:assert/strict';
import { makeInstrument, instrumentKey, tickSizeOn } from '../src/instrument.js';
import { makeQuote, reviveRecord, recordToInput } from '../src/evidence.js';
import { formatPrice } from '../src/price.js';
import { TickMisaligned } from '../src/errors.js';
import { instrumentInput, futInstrumentInput, quoteInput, without } from './_support/builders.js';
import { expectCode } from './_support/date-guard.js';

const hdfc = () => makeInstrument(instrumentInput({
  id: 'inst-hdfcbank', symbol: 'HDFCBANK',
  tickSchedule: [{ from: '2025-01-01', tick: '0.05' }, { from: '2026-10-01', tick: '0.10' }],
}));

test('INST-1 builds cash and futures instruments with their own required fields', () => {
  const eq = makeInstrument(instrumentInput());
  assert.equal(eq.kind, 'Instrument');
  assert.equal(instrumentKey(eq), 'NSE:EQ:HINDALCO:EQ');
  const f = makeInstrument(futInstrumentInput());
  assert.equal(instrumentKey(f), 'NSE:FUT:HINDALCO26OCTFUT:FUTSTK:2026-10-28');
  for (const key of ['lotSize', 'underlying', 'expiry', 'rollConvention']) {
    expectCode(assert, () => makeInstrument(without(futInstrumentInput(), key)), 'missing_field', key);
  }
  expectCode(assert, () => makeInstrument(instrumentInput({ underlying: 'X' })), 'unknown_field');
  expectCode(assert, () => makeInstrument(futInstrumentInput({ rollConvention: 'continuous' })), 'bad_enum');
});

test('INST-2 tick schedules are sorted with unique dates and cover the date asked', () => {
  expectCode(assert, () => makeInstrument(instrumentInput({ tickSchedule: [] })), 'tick_schedule');
  expectCode(assert, () => makeInstrument(instrumentInput({ tickSchedule: [{ from: '2026-01-01', tick: '0.05' }, { from: '2025-01-01', tick: '0.10' }] })), 'tick_schedule');
  expectCode(assert, () => makeInstrument(instrumentInput({ tickSchedule: [{ from: '2026-01-01', tick: '0.05' }, { from: '2026-01-01', tick: '0.10' }] })), 'tick_schedule');
  expectCode(assert, () => tickSizeOn(hdfc(), '2024-12-31'), 'tick_schedule');
});

test('INST-3 a tick change applies only from its date', () => {
  const inst = hdfc();
  assert.equal(formatPrice(tickSizeOn(inst, '2026-09-30')), '0.05');
  assert.equal(formatPrice(tickSizeOn(inst, '2026-10-01')), '0.10');
  // 1694.25 is valid on the 0.05 grid (30 Sep) but not the 0.10 grid (9 Oct).
  assert.ok(makeQuote(quoteInput({ instrument: inst, lastPrice: '1694.25', exchangeTime: '2026-09-30T10:00:00+05:30', availableAt: '2026-09-30T10:00:01+05:30' })));
  assert.throws(() => makeQuote(quoteInput({ instrument: inst, lastPrice: '1694.25' })), (error) => {
    assert.ok(error instanceof TickMisaligned);
    assert.equal(error.code, 'tick_misaligned');
    assert.match(error.message, /Nearest valid prices: 1694\.20 \/ 1694\.30/);
    return true;
  });
});

test('INST-4 revived instruments keep the same identity key', () => {
  const inst = makeInstrument(instrumentInput());
  const revived = reviveRecord(JSON.stringify(inst));
  assert.notEqual(revived, inst);
  assert.equal(instrumentKey(revived), instrumentKey(inst));
  assert.deepEqual(recordToInput(revived), recordToInput(inst));
});
