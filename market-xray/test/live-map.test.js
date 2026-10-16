// Live record mappers (adapters/kite/live-map.js) on synthetic packets and REST entries.
// No network. Tests that build a LiquiditySnapshot with sessionPhase, or that need the
// failed_validation reason or the market-closed wording, skip until INTEGRATE lands the
// shared edits (decision D02); everything else runs now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RECORD_FIELDS, REASON_CODES, ERROR_CODES, PROPOSED_POLICY, makeInstrument, makeSourceRegistry, isRegistered, reviveRecord, recordToInput,
  evidenceLabel, evidenceLine, evidenceState, displayStatus, parseInstant,
} from '../src/index.js';
import { formatIstInstant } from '../src/time.js';
import {
  KITE_SOURCE_IDS, BOOK_LEVELS, DECLARED_FUTURES_UNITS, paiseToPrice, floatToPaise, kiteTimeToInstant, bookLevels,
  snapshotInputFromPacket, snapshotInputFromRest, quoteInputFromPacket, quoteInputFromRest, futuresInputFromRest, buildLiveRecord, liveUnavailable,
} from '../adapters/kite/live-map.js';
import { parsePacket } from '../adapters/kite/ticker.js';
import { LIVE_CODES } from '../adapters/kite/live-codes.js';
import { fullPacket, quotePacket, restEntry, restAfterHours, restFuturesEntry, BUY, SELL, EMPTY, FUT_TOKEN, DAY, istSeconds } from './_support/kite-packets.js';
import { withDateGuard, expectCode } from './_support/date-guard.js';
import { scan, violations } from './_support/scan.js';

const PHASES_READY = RECORD_FIELDS.LiquiditySnapshot.optional.includes('sessionPhase');
const NEEDS_PHASES = !PHASES_READY && 'needs INTEGRATE shared edits';
const NEEDS_FAILED_VALIDATION = !REASON_CODES.includes('failed_validation') && 'needs INTEGRATE shared edits';

const ms = (hms, date = DAY) => parseInstant(`${date}T${hms}+05:30`);
const POLICY = PROPOSED_POLICY;
const REGISTRY = makeSourceRegistry({ mode: 'live', connections: { quotes: 'observed', depth: 'observed', 'instrument-master': 'observed' } });

const STOCK = makeInstrument({
  id: 'kite:NSE:HINDALCO', exchange: 'NSE', segment: 'EQ', symbol: 'HINDALCO', series: 'EQ', currency: 'INR',
  tickSchedule: [{ from: '2026-10-01', tick: '0.05' }], sourceId: 'instrument-master', provenance: 'observed', availableAt: '2026-10-13T09:00:00+05:30',
});
const FUTURES = makeInstrument({
  id: 'kite:NFO:HINDALCO26OCTFUT', exchange: 'NSE', segment: 'FUT', symbol: 'HINDALCO26OCTFUT', series: 'FUTSTK', currency: 'INR',
  tickSchedule: [{ from: '2026-10-01', tick: '0.05' }], lotSize: 700, underlying: 'HINDALCO', expiry: '2026-10-27', rollConvention: 'single-named-contract',
  sourceId: 'instrument-master', provenance: 'observed', availableAt: '2026-10-13T09:00:00+05:30',
});

const packet = (over) => parsePacket(fullPacket(over));
const bookOpts = (over = {}) => ({ stock: STOCK, dayStatus: 'session', receiveMs: ms('10:44:59'), ...over });
const quoteOpts = (over = {}) => ({ stock: STOCK, receiveMs: ms('10:44:59'), ...over });
const withoutPhase = (input) => { const { sessionPhase, ...rest } = input; return rest; };
const levels = (...list) => list.map((l) => ({ ...l }));

/** Assert a MapInput or LiveRecord refusal. */
function refused(result, kind, code, field) {
  assert.equal(result.ok, false, `expected a refusal, got ${JSON.stringify(result).slice(0, 200)}`);
  assert.deepEqual({ kind: result.kind, code: result.code, field: result.field }, field === undefined ? { kind, code, field: result.field } : { kind, code, field });
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0);
}

test('LIVE-1 a full packet maps to a Quote input that reads Now, as of the last trade, and Live', () => {
  const receiveMs = ms('10:44:58') + 350;
  const mapped = quoteInputFromPacket(packet(), quoteOpts({ receiveMs }));
  assert.equal(mapped.ok, true);
  const input = mapped.input;
  assert.deepEqual(input.lastPrice, { minor: 68980, scale: 2 });
  assert.deepEqual(Object.keys(input).sort(), ['availableAt', 'dayHigh', 'dayLow', 'dayOpen', 'dayVolume', 'exchangeTime', 'id', 'instrument', 'lastPrice', 'previousClose', 'provenance', 'sourceId'].sort(),
    'averagePrice is never mapped');
  assert.deepEqual([input.dayOpen, input.dayHigh, input.dayLow, input.previousClose, input.dayVolume], [
    { minor: 68500, scale: 2 }, { minor: 69240, scale: 2 }, { minor: 68420, scale: 2 }, { minor: 68715, scale: 2 }, { value: 1234567, unit: 'shares', segment: 'EQ' },
  ], 'the session\'s open, high and low, the previous close and the day\'s volume');
  // Before the first trade Kite sends 0; a value off the tick is refused. Each drops only its own field, never the quote.
  const early = quoteInputFromPacket(packet({ open: 0, high: 69243, low: 0 }), quoteOpts({ receiveMs }));
  assert.equal(early.ok, true);
  assert.deepEqual([early.input.lastPrice, early.input.dayOpen, early.input.dayHigh, early.input.dayLow, early.input.previousClose.minor], [{ minor: 68980, scale: 2 }, undefined, undefined, undefined, 68715]);
  const restDay = quoteInputFromRest(restEntry(), quoteOpts()).input;
  assert.deepEqual([restDay.dayOpen, restDay.dayHigh, restDay.dayLow, restDay.previousClose, restDay.dayVolume.value], [{ minor: 68500, scale: 2 }, { minor: 69240, scale: 2 }, { minor: 68420, scale: 2 }, { minor: 68715, scale: 2 }, 1234567]);
  const bare = quoteInputFromRest(restEntry({ ohlc: undefined, volume: -1 }), quoteOpts());
  assert.deepEqual([bare.ok, bare.input.dayOpen, bare.input.previousClose, bare.input.dayVolume], [true, undefined, undefined, undefined], 'no ohlc, no day prices; a bad volume is left out');
  const day = buildLiveRecord('Quote', input).record;
  assert.deepEqual([day.dayHigh, day.previousClose, day.dayVolume], [{ minor: 69240, scale: 2 }, { minor: 68715, scale: 2 }, { value: 1234567, unit: 'shares', segment: 'EQ' }]);
  assert.equal(input.id, `kite:quote:HINDALCO:${receiveMs}`);
  assert.equal(input.exchangeTime, '2026-10-13T10:44:58+05:30');
  assert.equal(input.availableAt, '2026-10-13T10:44:58.350+05:30');
  assert.ok(input.availableAt.endsWith('.350+05:30'));
  assert.equal(input.sourceId, KITE_SOURCE_IDS.ws);
  assert.equal(input.sourceId, 'kite:ws');
  assert.equal(input.provenance, 'observed');
  assert.equal(input.instrument, STOCK);
  const built = buildLiveRecord('Quote', input);
  assert.equal(built.ok, true);
  assert.ok(isRegistered(built.record));
  const asOf = formatIstInstant(receiveMs + 1000);
  assert.equal(`${evidenceLabel(built.record)} ${evidenceLine(built.record, { asOf })}`, 'Now ₹689.80 · as of 10:44:58');
  assert.equal(displayStatus(built.record, { asOf, policy: POLICY }), 'Live');
  assert.deepEqual(KITE_SOURCE_IDS, { ws: 'kite:ws', rest: 'kite:rest-quote' });
  assert.equal(BOOK_LEVELS, 5);
  assert.deepEqual(DECLARED_FUTURES_UNITS, { volume: 'shares', openInterest: 'shares' });
  assert.deepEqual(paiseToPrice(68980), { minor: 68980, scale: 2 });
  for (const bad of [0, -5, 1.5, NaN, '68980', null, 2 ** 53]) expectCode(assert, () => paiseToPrice(bad), 'bad_price', String(bad));
});

test('LIVE-2 a full packet maps to a snapshot input with five expected levels and its own exchange time', () => {
  const buy = levels(BUY[0], BUY[1], { quantity: 1500, price: 68600, orders: 0 }, EMPTY, EMPTY);
  const p = packet({ buy, lastTradeTime: istSeconds(DAY, '10:44:49'), exchangeTime: istSeconds(DAY, '10:44:50') });
  const receiveMs = ms('10:44:51');
  const mapped = snapshotInputFromPacket(p, bookOpts({ receiveMs }));
  assert.equal(mapped.ok, true);
  const input = mapped.input;
  assert.deepEqual(input.coverage.bid, { observed: 3, expected: 5, unit: 'levels', truncated: false });
  assert.deepEqual(input.coverage.ask, { observed: 5, expected: 5, unit: 'levels', truncated: false });
  assert.equal(input.bids.length, 3);
  assert.deepEqual(input.bids[0], { price: { minor: 68975, scale: 2 }, quantity: 2400, orderCount: 3 });
  assert.deepEqual(input.bids[2], { price: { minor: 68600, scale: 2 }, quantity: 1500 }, 'orders 0 omits orderCount');
  assert.ok(!('orderCount' in input.bids[2]));
  assert.deepEqual(input.asks.map((l) => l.price.minor), SELL.map((l) => l.price));
  assert.equal(input.exchangeTime, '2026-10-13T10:44:50+05:30', 'exchange time comes from bytes 60-64, not the last-trade time');
  assert.equal(input.receiveTime, '2026-10-13T10:44:51+05:30');
  assert.equal(input.sessionPhase, 'continuous');
  assert.deepEqual([input.id, input.venue, input.unit, input.snapshotSemantics, input.sourceId, input.provenance],
    [`kite:depth:HINDALCO:${receiveMs}`, 'NSE', 'shares', 'snapshot', 'kite:ws', 'observed']);
  // Bytes 60-64 alone decide the exchange time.
  const raw = fullPacket({ exchangeTime: 0 });
  new DataView(raw.buffer).setUint32(60, istSeconds(DAY, '10:44:40'));
  assert.equal(snapshotInputFromPacket(parsePacket(raw), bookOpts()).input.exchangeTime, '2026-10-13T10:44:40+05:30');
  // The rest of the input is already a valid record; only sessionPhase waits for integration.
  const noPhase = buildLiveRecord('LiquiditySnapshot', withoutPhase(input));
  assert.equal(noPhase.ok, true, noPhase.message);
  assert.equal(evidenceLine(noPhase.record, { asOf: '2026-10-13T10:44:52+05:30', selector: { side: 'bid', index: 0 } }), 'Visible · 2,400 shares · as of 10:44:50');
  // A session phase follows the exchange time and the day status.
  assert.equal(snapshotInputFromPacket(packet({ exchangeTime: istSeconds(DAY, '09:05:00') }), bookOpts()).input.sessionPhase, 'pre_open');
  assert.equal(snapshotInputFromPacket(packet({ exchangeTime: istSeconds(DAY, '15:20:00') }), bookOpts({ receiveMs: ms('15:20:01') })).input.sessionPhase, 'closing_auction');
  assert.equal(snapshotInputFromPacket(packet(), bookOpts({ dayStatus: 'unknown' })).input.sessionPhase, 'unknown');
});

test('LIVE-2 after integration: the snapshot record carries its session phase', { skip: NEEDS_PHASES }, () => {
  const mapped = snapshotInputFromPacket(packet({ exchangeTime: istSeconds(DAY, '10:44:50') }), bookOpts({ receiveMs: ms('10:44:51') }));
  const built = buildLiveRecord('LiquiditySnapshot', mapped.input);
  assert.equal(built.ok, true, built.message);
  assert.equal(built.record.sessionPhase, 'continuous');
  assert.equal(displayStatus(built.record, { asOf: '2026-10-13T10:44:55+05:30', policy: POLICY }), 'Live');
});

test('LIVE-3 missing or late times are refused and never adjusted', () => {
  refused(snapshotInputFromPacket(packet({ exchangeTime: 0 }), bookOpts()), 'LiquiditySnapshot', 'no_exchange_time', 'exchangeTime');
  refused(snapshotInputFromPacket(packet({ exchangeTime: istSeconds(DAY, '10:45:00') }), bookOpts({ receiveMs: ms('10:44:59') })),
    'LiquiditySnapshot', 'exchange_after_receive', 'exchangeTime');
  const equal = snapshotInputFromPacket(packet({ exchangeTime: istSeconds(DAY, '10:44:59') }), bookOpts({ receiveMs: ms('10:44:59') }));
  assert.equal(equal.ok, true, 'an exchange time equal to the receive time is accepted');
  assert.equal(equal.input.exchangeTime, equal.input.receiveTime);
  refused(quoteInputFromPacket(packet({ lastTradeTime: 0 }), quoteOpts()), 'Quote', 'no_trade_time', 'exchangeTime');
  refused(quoteInputFromPacket(packet({ lastTradeTime: istSeconds(DAY, '10:45:00') }), quoteOpts({ receiveMs: ms('10:44:59') })), 'Quote', 'exchange_after_receive', 'exchangeTime');
  assert.equal(quoteInputFromPacket(packet({ lastTradeTime: istSeconds(DAY, '10:44:59') }), quoteOpts({ receiveMs: ms('10:44:59') })).ok, true);
  refused(quoteInputFromPacket(packet({ lastPrice: 0 }), quoteOpts()), 'Quote', 'bad_price', 'lastPrice');
  // Only a full-mode NSE cash packet carries depth, last-trade time and exchange time.
  refused(snapshotInputFromPacket(parsePacket(quotePacket()), bookOpts()), 'LiquiditySnapshot', 'not_full_mode', 'packet');
  refused(quoteInputFromPacket(parsePacket(quotePacket()), quoteOpts()), 'Quote', 'not_full_mode', 'packet');
  refused(snapshotInputFromPacket(packet({ token: FUT_TOKEN }), bookOpts()), 'LiquiditySnapshot', 'not_full_mode', 'packet');
  // Missing data becomes an Unavailable value the source answered for.
  for (const code of ['no_trade_time', 'rest_key_missing']) {
    const missing = liveUnavailable('Quote', code, REGISTRY);
    assert.deepEqual(recordToInput(missing), { kind: 'Unavailable', missingKind: 'Quote', reasonCode: 'no_data_for_instrument', provenance: 'observed', sourceConnection: 'observed' });
    assert.equal(evidenceLine(missing, {}), 'Unavailable · no data for this stock');
  }
  // Caller errors throw instead of becoming refusals.
  expectCode(assert, () => quoteInputFromPacket(packet(), quoteOpts({ receiveMs: -1 })), 'bad_timestamp');
  expectCode(assert, () => quoteInputFromPacket(packet(), quoteOpts({ stock: FUTURES })), 'bad_type');
  expectCode(assert, () => quoteInputFromPacket(packet(), { ...quoteOpts(), dayStatus: 'session' }), 'unknown_field');
  expectCode(assert, () => snapshotInputFromPacket(packet(), bookOpts({ dayStatus: 'open' })), 'bad_enum');
  expectCode(assert, () => snapshotInputFromPacket({ lastPrice: 1 }, bookOpts()), 'bad_type');
  expectCode(assert, () => liveUnavailable('Quote', 'not_a_code', REGISTRY), 'bad_enum');
  expectCode(assert, () => liveUnavailable('VolumeContext', 'no_trade_time', REGISTRY), 'bad_enum');
  expectCode(assert, () => liveUnavailable('Quote', 'no_trade_time'), 'ctx_required');
  expectCode(assert, () => buildLiveRecord('ChartZone', {}), 'bad_enum');
});

test('LIVE-3 after integration: a refused record becomes Unavailable · failed the record check', { skip: NEEDS_FAILED_VALIDATION }, () => {
  for (const code of ['tick_misaligned', 'depth_gap', 'crossed_book', 'unit_contradiction']) {
    const value = liveUnavailable('LiquiditySnapshot', code, REGISTRY);
    assert.deepEqual(recordToInput(value), { kind: 'Unavailable', missingKind: 'LiquiditySnapshot', reasonCode: 'failed_validation', provenance: 'observed' });
    assert.equal(evidenceLine(value, {}), 'Unavailable · failed the record check');
  }
});

test('LIVE-4 depth gaps and priceless levels are refused', () => {
  refused(snapshotInputFromPacket(packet({ buy: levels(BUY[0], EMPTY, BUY[2], EMPTY, EMPTY) }), bookOpts()), 'LiquiditySnapshot', 'depth_gap', 'bids[1].quantity');
  refused(snapshotInputFromPacket(packet({ sell: levels(SELL[0], SELL[1], EMPTY, SELL[3], EMPTY) }), bookOpts()), 'LiquiditySnapshot', 'depth_gap', 'asks[2].quantity');
  refused(snapshotInputFromPacket(packet({ buy: levels({ quantity: 100, price: 0, orders: 1 }) }), bookOpts()), 'LiquiditySnapshot', 'priceless_level', 'bids[0].price');
  const restGap = restEntry({ depth: { buy: [{ price: 689.75, quantity: 10, orders: 1 }, { price: 0, quantity: 0, orders: 0 }, { price: 689.65, quantity: 5, orders: 1 }], sell: [] } });
  refused(snapshotInputFromRest(restGap, bookOpts()), 'LiquiditySnapshot', 'depth_gap', 'bids[1].quantity');
  const restPriceless = restEntry({ depth: { buy: [], sell: [{ price: 0, quantity: 100, orders: 1 }] } });
  refused(snapshotInputFromRest(restPriceless, bookOpts()), 'LiquiditySnapshot', 'priceless_level', 'asks[0].price');
  // bookLevels on its own: empty levels are dropped, fields are relative.
  const priceOf = (level) => paiseToPrice(level.price);
  assert.deepEqual(bookLevels([BUY[0], EMPTY, EMPTY], priceOf), { ok: true, levels: [{ price: { minor: 68975, scale: 2 }, quantity: 2400, orderCount: 3 }], observed: 1 });
  assert.deepEqual(bookLevels([EMPTY, EMPTY], priceOf), { ok: true, levels: [], observed: 0 });
  assert.deepEqual(bookLevels([EMPTY, BUY[0]], priceOf), { ok: false, code: 'depth_gap', field: 'levels[0].quantity' });
  assert.deepEqual(bookLevels([{ quantity: 100, price: 0, orders: 1 }], priceOf), { ok: false, code: 'priceless_level', field: 'levels[0].price' });
  assert.deepEqual(bookLevels([{ quantity: 0, price: 689.75, orders: 0 }], priceOf), { ok: true, levels: [], observed: 0 }, 'quantity 0 is empty whatever its price');
  assert.deepEqual(bookLevels([{ quantity: -1, price: 1, orders: 1 }], priceOf), { ok: false, code: 'bad_rest_value', field: 'levels[0].quantity' });
  assert.deepEqual(bookLevels('x', priceOf), { ok: false, code: 'bad_rest_value', field: 'levels' });
  refused(snapshotInputFromRest(restEntry({ depth: { buy: Array(6).fill({ price: 689.75, quantity: 1, orders: 1 }), sell: [] } }), bookOpts()), 'LiquiditySnapshot', 'bad_rest_value', 'bids');
  // Grid alignment is the constructor's check; without a phase it already applies today.
  const offGrid = snapshotInputFromPacket(packet({ buy: levels({ quantity: 100, price: 68982, orders: 1 }) }), bookOpts());
  assert.equal(offGrid.ok, true, 'the mapper leaves grid alignment to the constructor');
  refused(buildLiveRecord('LiquiditySnapshot', withoutPhase(offGrid.input)), 'LiquiditySnapshot', 'tick_misaligned', 'bids[0].price');
});

test('LIVE-4 after integration: off-grid and crossed books are refused outside auctions', { skip: NEEDS_PHASES }, () => {
  const offGrid = snapshotInputFromPacket(packet({ buy: levels({ quantity: 100, price: 68982, orders: 1 }) }), bookOpts());
  refused(buildLiveRecord('LiquiditySnapshot', offGrid.input), 'LiquiditySnapshot', 'tick_misaligned', 'bids[0].price');
  const crossed = { buy: levels({ quantity: 100, price: 69000, orders: 1 }), sell: levels({ quantity: 100, price: 68990, orders: 1 }) };
  const continuous = snapshotInputFromPacket(packet({ ...crossed, exchangeTime: istSeconds(DAY, '10:44:00') }), bookOpts());
  assert.equal(continuous.input.sessionPhase, 'continuous');
  refused(buildLiveRecord('LiquiditySnapshot', continuous.input), 'LiquiditySnapshot', 'crossed_book', 'bids[0].price');
  const preOpen = snapshotInputFromPacket(packet({ ...crossed, exchangeTime: istSeconds(DAY, '09:05:00') }), bookOpts());
  assert.equal(preOpen.input.sessionPhase, 'pre_open');
  assert.equal(buildLiveRecord('LiquiditySnapshot', preOpen.input).ok, true, 'a pre-open book may cross');
  const unknownDay = snapshotInputFromPacket(packet({ ...crossed, exchangeTime: istSeconds(DAY, '10:44:00') }), bookOpts({ dayStatus: 'unknown' }));
  assert.equal(unknownDay.input.sessionPhase, 'unknown');
  assert.equal(buildLiveRecord('LiquiditySnapshot', unknownDay.input).ok, true, 'a book on an unconfirmed day may cross');
});

test('LIVE-5 REST floats, times and quotes follow the float and time rules', () => {
  const tick = '0.05';
  assert.equal(floatToPaise(689.8, tick), 68980);
  assert.equal(floatToPaise(689.8000000000001, tick), 68980);
  assert.equal(floatToPaise(0.05, tick), 5);
  expectCode(assert, () => floatToPaise(689.805, tick), 'bad_price');
  expectCode(assert, () => floatToPaise(689.801, tick), 'bad_price');
  for (const bad of [0, -689.8, NaN, Infinity, '689.80', null]) expectCode(assert, () => floatToPaise(bad, tick), 'bad_price', String(bad));
  // The tolerance is capped at 0.5 paise: a whole-paise price at a ₹1 tick is kept, never snapped onto the grid.
  assert.equal(floatToPaise(100.01, '1.00'), 10001);
  assert.equal(floatToPaise(100.01, '5.00'), 10001);
  expectCode(assert, () => floatToPaise(100.004, '0.05'), 'bad_price', '0.4 paise off at a 5-paise tick (tolerance 0.05)');
  assert.equal(floatToPaise(100.0004, '0.05'), 10000, '0.04 paise off is within 1% of a 5-paise tick');
  assert.throws(() => floatToPaise(689.805, { minor: 5, scale: 2 }, { kind: 'Quote', field: 'lastPrice', id: 'q1' }), (e) => e.code === 'bad_price' && e.field === 'lastPrice' && e.id === 'q1');
  assert.equal(kiteTimeToInstant('2026-10-13 10:44:58'), '2026-10-13T10:44:58+05:30');
  assert.equal(kiteTimeToInstant('2026-10-13T00:00:00+0530'), '2026-10-13T00:00:00+05:30');
  for (const bad of ['10:44', '2026-10-13T10:44:58+05:30', '2026-10-13 10:44', '2026-10-13 25:00:00', '2026-10-13T10:44:58Z', '', null, 1791876898]) {
    expectCode(assert, () => kiteTimeToInstant(bad), 'bad_timestamp', String(bad));
  }
  assert.throws(() => kiteTimeToInstant('10:44', { kind: 'Quote', field: 'exchangeTime' }), (e) => e.kind === 'Quote' && e.field === 'exchangeTime');
  const quote = quoteInputFromRest(restEntry({ average_price: 689.537 }), quoteOpts());
  assert.equal(quote.ok, true, 'an off-grid average_price is ignored');
  assert.deepEqual(quote.input.lastPrice, { minor: 68980, scale: 2 });
  assert.equal(quote.input.exchangeTime, '2026-10-13T10:44:57+05:30', 'a REST quote is as of its last_trade_time');
  assert.equal(quote.input.sourceId, 'kite:rest-quote');
  assert.ok(!JSON.stringify(quote.input).includes('689.537'));
  assert.equal(buildLiveRecord('Quote', quote.input).ok, true);
  refused(quoteInputFromRest(restEntry({ last_trade_time: null }), quoteOpts()), 'Quote', 'no_trade_time', 'exchangeTime');
  refused(quoteInputFromRest(restEntry({ last_trade_time: '10:44' }), quoteOpts()), 'Quote', 'bad_timestamp', 'exchangeTime');
  refused(quoteInputFromRest(restEntry({ last_price: 689.805 }), quoteOpts()), 'Quote', 'bad_price', 'lastPrice');
  refused(quoteInputFromRest(restEntry({ last_price: 0 }), quoteOpts()), 'Quote', 'bad_price', 'lastPrice');
  refused(quoteInputFromRest('nope', quoteOpts()), 'Quote', 'bad_rest_value', 'entry');
  const book = snapshotInputFromRest(restEntry(), bookOpts());
  assert.equal(book.ok, true);
  assert.equal(book.input.exchangeTime, '2026-10-13T10:44:58+05:30', 'a REST book is as of its timestamp');
  assert.deepEqual(book.input.bids.map((l) => l.price), BUY.map((l) => ({ minor: l.price, scale: 2 })));
  assert.equal(book.input.sourceId, 'kite:rest-quote');
  assert.equal(buildLiveRecord('LiquiditySnapshot', withoutPhase(book.input)).ok, true);
  refused(snapshotInputFromRest(restEntry({ timestamp: null }), bookOpts()), 'LiquiditySnapshot', 'no_exchange_time', 'exchangeTime');
  refused(snapshotInputFromRest(restEntry({ depth: undefined }), bookOpts()), 'LiquiditySnapshot', 'bad_rest_value', 'depth');
  refused(snapshotInputFromRest(restEntry({ depth: { buy: [{ price: 689.751, quantity: 10, orders: 1 }], sell: [] } }), bookOpts()), 'LiquiditySnapshot', 'bad_price', 'bids[0].price');
  refused(snapshotInputFromRest(restEntry({ timestamp: '2026-10-13 10:45:00' }), bookOpts({ receiveMs: ms('10:44:59') })), 'LiquiditySnapshot', 'exchange_after_receive', 'exchangeTime');
});

test('LIVE-6 futures volume and open interest are declared shares in whole lots', () => {
  const mapped = futuresInputFromRest(restFuturesEntry(), { stock: STOCK, futures: FUTURES, receiveMs: ms('16:53:10') });
  assert.equal(mapped.ok, true, mapped.message);
  assert.deepEqual(mapped.input.volume, { value: 31500, unit: 'shares', segment: 'FUT' });
  assert.deepEqual(mapped.input.openInterest, { value: 210000, unit: 'shares', segment: 'FUT' });
  assert.deepEqual([mapped.input.id, mapped.input.observedAt, mapped.input.availableAt, mapped.input.sourceId],
    [`kite:futures:HINDALCO26OCTFUT:${ms('16:53:10')}`, '2026-10-13T16:53:09+05:30', '2026-10-13T16:53:10+05:30', 'kite:rest-quote']);
  assert.deepEqual(mapped.input.coverage, { observed: 1, expected: 1, unit: 'quotes' });
  const built = buildLiveRecord('InstrumentContext', mapped.input);
  assert.equal(built.ok, true, built.message);
  assert.equal(evidenceLine(built.record, { asOf: '2026-10-13T16:53:30+05:30' }), 'HINDALCO 27 Oct 2026 FUT · volume 31,500 shares · OI 2,10,000 shares · as of 16:53:09');
  const opts = { stock: STOCK, futures: FUTURES, receiveMs: ms('16:53:10') };
  refused(futuresInputFromRest(restFuturesEntry({ volume: 31550 }), opts), 'InstrumentContext', 'unit_contradiction', 'volume.value');
  refused(futuresInputFromRest(restFuturesEntry({ oi: 210001 }), opts), 'InstrumentContext', 'unit_contradiction', 'openInterest.value');
  refused(futuresInputFromRest(restFuturesEntry({ volume: 1.5 }), opts), 'InstrumentContext', 'bad_quantity', 'volume.value');
  refused(futuresInputFromRest(restFuturesEntry({ oi: -1 }), opts), 'InstrumentContext', 'bad_quantity', 'openInterest.value');
  refused(futuresInputFromRest(restFuturesEntry({ volume: '31500' }), opts), 'InstrumentContext', 'bad_quantity', 'volume.value');
  refused(futuresInputFromRest(restFuturesEntry({ timestamp: null }), opts), 'InstrumentContext', 'no_exchange_time', 'observedAt');
  refused(futuresInputFromRest(restFuturesEntry(), { ...opts, receiveMs: ms('16:53:08') }), 'InstrumentContext', 'exchange_after_receive', 'observedAt');
  assert.equal(futuresInputFromRest(restFuturesEntry({ volume: 0, oi: 0 }), opts).ok, true, 'zero is a whole number of lots');
  expectCode(assert, () => futuresInputFromRest(restFuturesEntry(), { stock: STOCK, futures: STOCK, receiveMs: ms('16:53:10') }), 'bad_type');
  // After the contract's expiry the record reads unavailable, never stale numbers.
  const later = evidenceState(built.record, { asOf: '2026-10-28T10:00:00+05:30', policy: POLICY });
  assert.deepEqual([later.state, later.reason.code], ['unavailable', 'contract_expired']);
  assert.equal(displayStatus(built.record, { asOf: '2026-10-28T10:00:00+05:30', policy: POLICY }), 'Unavailable · contract expired');
});

test('LIVE-7 mappers never read the clock, and Quote and InstrumentContext records revive', () => {
  const results = withDateGuard(() => ({
    quote: quoteInputFromPacket(packet(), quoteOpts()),
    restQuote: quoteInputFromRest(restEntry(), quoteOpts()),
    book: snapshotInputFromPacket(packet(), bookOpts()),
    restBook: snapshotInputFromRest(restEntry(), bookOpts()),
    futures: futuresInputFromRest(restFuturesEntry(), { stock: STOCK, futures: FUTURES, receiveMs: ms('16:53:10') }),
    refusal: snapshotInputFromPacket(packet({ exchangeTime: 0 }), bookOpts()),
    floats: [floatToPaise(689.8, '0.05'), kiteTimeToInstant('2026-10-13 10:44:58'), paiseToPrice(5)],
    missing: liveUnavailable('LiquiditySnapshot', 'rest_key_missing', REGISTRY),
  }));
  for (const key of ['quote', 'restQuote', 'book', 'restBook', 'futures']) assert.equal(results[key].ok, true, key);
  const records = withDateGuard(() => [
    buildLiveRecord('Quote', results.quote.input), buildLiveRecord('Quote', results.restQuote.input), buildLiveRecord('InstrumentContext', results.futures.input),
    buildLiveRecord('LiquiditySnapshot', withoutPhase(results.book.input)), buildLiveRecord('LiquiditySnapshot', withoutPhase(results.restBook.input)),
  ]);
  for (const built of records) {
    assert.equal(built.ok, true, built.message);
    const revived = reviveRecord(JSON.stringify(built.record));
    assert.ok(isRegistered(revived));
    assert.deepEqual(recordToInput(revived), recordToInput(built.record));
  }
});

test('LIVE-7 after integration: a LiquiditySnapshot revives with its session phase', { skip: NEEDS_PHASES }, () => {
  const built = buildLiveRecord('LiquiditySnapshot', snapshotInputFromPacket(packet({ exchangeTime: istSeconds(DAY, '09:05:00') }), bookOpts()).input);
  assert.equal(built.ok, true, built.message);
  const revived = reviveRecord(JSON.stringify(built.record));
  assert.equal(revived.sessionPhase, 'pre_open');
  assert.deepEqual(recordToInput(revived), recordToInput(built.record));
});

test('LIVE-8 the after-hours REST shape gives a closed book with one ask level', () => {
  const entry = restAfterHours();
  assert.equal(entry.depth.buy.every((l) => l.quantity === 0 && l.price === 0), true);
  assert.deepEqual(entry.depth.sell.map((l) => l.quantity > 0), [true, false, false, false, false]);
  const mapped = snapshotInputFromRest(entry, bookOpts({ receiveMs: ms('17:32:45') }));
  assert.equal(mapped.ok, true, mapped.message);
  assert.equal(mapped.input.sessionPhase, 'closed');
  assert.deepEqual(mapped.input.bids, []);
  assert.equal(mapped.input.asks.length, 1);
  assert.deepEqual(mapped.input.coverage, { bid: { observed: 0, expected: 5, unit: 'levels', truncated: false }, ask: { observed: 1, expected: 5, unit: 'levels', truncated: false } });
  assert.equal(mapped.input.exchangeTime, '2026-10-13T17:32:44+05:30');
  assert.equal(buildLiveRecord('LiquiditySnapshot', withoutPhase(mapped.input)).ok, true);
  const quote = quoteInputFromRest(entry, quoteOpts({ receiveMs: ms('17:32:45') }));
  assert.equal(quote.input.exchangeTime, '2026-10-13T15:59:41+05:30');
});

test('LIVE-8 after integration: an after-hours book reads Market closed', { skip: NEEDS_PHASES }, () => {
  const mapped = snapshotInputFromRest(restAfterHours(), bookOpts({ receiveMs: ms('17:32:45') }));
  const built = buildLiveRecord('LiquiditySnapshot', mapped.input);
  assert.equal(built.ok, true, built.message);
  assert.equal(displayStatus(built.record, { asOf: '2026-10-13T17:33:00+05:30', policy: POLICY }), 'Market closed · as of 17:32:44');
});

test('LIVE-9 every code the parser and mappers return is a live code or a ContractError code', () => {
  const codes = [];
  for (const file of ['live-map.js', 'ticker.js']) {
    const text = readFileSync(new URL(`../adapters/kite/${file}`, import.meta.url), 'utf8');
    const { tokens, errors } = scan(text, file);
    assert.deepEqual(errors, [], file);
    for (let i = 0; i + 2 < tokens.length; i++) {
      if (tokens[i].type === 'ident' && tokens[i].value === 'code' && tokens[i + 1].value === ':' && tokens[i + 2].type === 'string') codes.push([file, tokens[i + 2].value]);
    }
  }
  assert.ok(codes.length >= 15, `found ${codes.length} code literals`);
  for (const [file, code] of codes) assert.ok(Object.hasOwn(LIVE_CODES, code) || Object.hasOwn(ERROR_CODES, code), `${file}: ${code}`);
  for (const code of ['frame_short', 'frame_truncated', 'frame_trailing', 'packet_length', 'packet_segment_mismatch', 'not_full_mode', 'no_exchange_time',
    'no_trade_time', 'exchange_after_receive', 'depth_gap', 'priceless_level', 'unit_contradiction', 'bad_rest_value']) {
    assert.ok(codes.some(([, c]) => c === code), `${code} is produced`);
  }
  const expected = ['frame_short', 'frame_truncated', 'frame_trailing', 'packet_length', 'packet_segment_mismatch', 'unsupported_segment', 'unknown_token', 'out_of_order',
    'not_full_mode', 'no_exchange_time', 'no_trade_time', 'exchange_after_receive', 'depth_gap', 'priceless_level', 'unit_contradiction', 'bad_rest_value',
    'rest_key_missing', 'budget_deferred', 'session_expired', 'too_many_instruments', 'not_in_universe', 'no_session_phase', 'indicative_price_ignored', 'universe_outdated'];
  assert.deepEqual(Object.keys(LIVE_CODES).sort(), [...expected].sort());
  assert.ok(Object.isFrozen(LIVE_CODES));
  for (const [code, meaning] of Object.entries(LIVE_CODES)) {
    assert.ok(!Object.hasOwn(ERROR_CODES, code), `${code} does not shadow a ContractError code`);
    assert.ok(meaning.endsWith('.') && meaning.indexOf('. ') === -1 && meaning[0] === meaning[0].toUpperCase(), `${code}: one plain sentence`);
  }
  // live-map.js and live-codes.js stay pure too: no clock, no Node globals.
  const adapterImport = (spec) => spec.startsWith('../../src/') || (spec.startsWith('./') && !spec.slice(2).includes('/'));
  for (const file of ['live-map.js', 'live-codes.js']) {
    const found = violations(readFileSync(new URL(`../adapters/kite/${file}`, import.meta.url), 'utf8'), file, { importOk: adapterImport, importRule: '../../src/<file>.js or ./<sibling>.js' });
    assert.deepEqual(found, [], found.join('\n'));
  }
});
