import './_support/no-network.js';
// The paper call ledger (src/ledger.js): HINDALCO of CALL_LEDGER_SPEC.md §7 to the paisa, a 1:2
// split during a hold, an opposite call and a horizon at the same close, a repeat, Friday and
// weekend seals, awaiting entry, prices that move to the next auction, costs with brokerage and
// a DP charge, the book, the summary, and the coin arm's draw.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildSessionCalendar } from '../src/calendar.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { RULE_SET } from '../src/rule-sets.js';
import { COSTS } from '../src/costs.js';
import { callLedger, coinDraw, summarizeLedger } from '../src/ledger.js';
import { divRoundHalfAway } from '../src/exact.js';
import { seriesFrom, weekdaySessions } from './_support/history-builders.js';

/** A calendar of every weekday from 1 Sep 2026 through `through`. */
function calendarThrough(through, asOf) {
  const rows = weekdaySessions('2026-09-01', through).map((date) => ({ date, open: '100.00', high: '101.00', low: '99.00', close: '100.00', volume: 1000 }));
  return buildSessionCalendar([seriesFrom({ symbol: 'CAL', rows })], { asOf, definition: PROPOSED_COMPARISON });
}

/** Store bar rows of one stock on every weekday through `through` at `base`; `prices` sets [open, close], {open, close, closeCheck, missing} or null (no bar) by date. */
function barsOf(through, prices = {}, base = '100.00') {
  return weekdaySessions('2026-09-01', through).flatMap((date) => {
    const p = Object.hasOwn(prices, date) ? prices[date] : {};
    if (p === null) return [];
    const [open, close] = Array.isArray(p) ? p : [p.open ?? base, p.close ?? base];
    return [{ sessionDate: date, open, close, closeCheck: p.closeCheck ?? 'unchecked', missingInSourceSince: p.missing ?? null }];
  });
}

/** A stored seal: calls by symbol (sealed close 100.00) or {symbol, close}, ranked in order. */
function sealOf(dataDate, sealedAt, { buying = [], selling = [], reasons = {} } = {}, insertedAt = null) {
  const calls = (list) => list.map((c, i) => ({ rank: i + 1, ...(typeof c === 'string' ? { symbol: c, close: '100.00' } : c) }));
  return { seal: { dataDate, sealedAt, buying: calls(buying), selling: calls(selling), reasons }, hash: 'a'.repeat(64), insertedAt };
}

const ledgerOf = (seals, bars, { through, asOf, costs = COSTS, u } = {}) => callLedger({
  asOf, seals, bars, calendar: calendarThrough(through, asOf), constants: RULE_SET.constants, costs, ...(u ? { u } : {}),
});

const hindalco = () => ({
  seals: [
    sealOf('2026-10-05', '2026-10-06T08:52:00+05:30', { buying: [{ symbol: 'HINDALCO', close: '710.00' }] }),
    sealOf('2026-10-09', '2026-10-12T08:47:00+05:30', { selling: [{ symbol: 'HINDALCO', close: '710.00' }] }),
  ],
  bars: { HINDALCO: barsOf('2026-10-16', { '2026-10-06': ['700.00', '702.00'], '2026-10-12': ['728.00', '725.00'], '2026-10-16': ['715.00', '712.40'] }, '710.00') },
});

test('LEDGER-1 HINDALCO (§7): the long exits at the opposite call\'s open, the short at its horizon close, with every figure to the paisa', () => {
  const { seals, bars } = hindalco();
  const { scanner, coin } = ledgerOf(seals, bars, { through: '2026-10-16', asOf: '2026-10-19T09:00:00+05:30' });
  assert.equal(coin, null, 'no coin arm without its draws');
  assert.deepEqual(scanner.calls, [
    { dataDate: '2026-10-05', side: 'buying', rank: 1, symbol: 'HINDALCO', status: 'closed',
      entry: { date: '2026-10-06', auction: 'open', price: '700.00' }, exit: { date: '2026-10-12', auction: 'open', price: '728.00', reason: 'opposite_call' },
      returnPpm: 40000, pnlPaise: 400000, costPaise: { entry: 11862, exit: 10776 }, netPaise: 377362, afterCostReturnPpm: 37736, result: 'correct' },
    { dataDate: '2026-10-09', side: 'selling', rank: 1, symbol: 'HINDALCO', status: 'closed',
      entry: { date: '2026-10-12', auction: 'open', price: '728.00' }, exit: { date: '2026-10-16', auction: 'close', price: '712.40', reason: 'horizon' },
      returnPpm: 21429, pnlPaise: 214290, costPaise: { entry: 5216, exit: 407 }, netPaise: 208667, afterCostReturnPpm: 20867, result: 'correct' },
  ]);
  // The book: entry costs realised at entry, the exit leg at exit; ₹6,142.90 and ₹5,860.29 on the ₹50 lakh book.
  assert.deepEqual(scanner.days.map((d) => d.date), ['2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16']);
  assert.deepEqual(scanner.days[0].realisedPaise, { before: 0, after: -11862 });
  assert.deepEqual([scanner.days[4].open, scanner.days[4].realisedPaise], [1, { before: 400000, after: 400000 - 10776 - 5216 }]);
  assert.deepEqual(scanner.days.at(-1), { date: '2026-10-16', open: 0, realisedPaise: { before: 214290, after: 213883 }, openPaise: { before: 0, after: 0 },
    cumulativePaise: { before: 614290, after: 586029 }, returnOnBookPpm: { before: 1229, after: 1172 } });
  const summary = summarizeLedger({ ledger: { scanner, coin } });
  assert.deepEqual(summary.scanner, { calls: 2, closed: 2, open: 0, awaitingEntry: 0, notEntered: 0, repeats: 0, correct: 2, incorrect: 0, flat: 0,
    returnPpm: { mean: 30715, median: 30715 }, afterCostReturnPpm: { mean: 29302, median: 29302 }, returnOnBookPpm: { before: 1229, after: 1172 } });
  assert.equal(summary.paired, null);
});

test('LEDGER-2 costs: brokerage on every leg and the DP charge on the delivery sell leg are in the GST base', () => {
  const { seals, bars } = hindalco();
  const costs = { ...COSTS, brokeragePaise: 2000, dpChargePaise: 1500 };
  const [long, short] = ledgerOf(seals, bars, { through: '2026-10-16', asOf: '2026-10-19T09:00:00+05:30', costs }).scanner.calls;
  // Buy: 10,000 STT + 1,500 stamp + (297 + 10 + 2,000) + 18% GST 415. Sell: 10,400 STT + (309 + 10 + 2,000 + 1,500) + GST 687.
  assert.deepEqual(long.costPaise, { entry: 14222, exit: 14906 });
  // The futures-short proxy has no DP charge: (173 + 10 + 2,000) + GST 393 on the sell; stamp 196 + (169 + 10 + 2,000) + GST 392 on the buy-back.
  assert.deepEqual(short.costPaise, { entry: 5000 + 2183 + 393, exit: 196 + 2179 + 392 });
});

test('LEDGER-3 a 1:2 split during a hold restates the entry with the series, so the exit shows no fake loss', () => {
  const seals = [sealOf('2026-10-13', '2026-10-14T08:40:00+05:30', { buying: [{ symbol: 'SPLIT', close: '1000.00' }] })];
  // Before the split: the bars as traded, the call open and marked at the 15 Oct close.
  const before = { SPLIT: barsOf('2026-10-15', { '2026-10-13': ['990.00', '1000.00'], '2026-10-14': ['1002.00', '1006.00'], '2026-10-15': ['1008.00', '1010.00'] }, '990.00') };
  const [open] = ledgerOf(seals, before, { through: '2026-10-15', asOf: '2026-10-16T09:00:00+05:30' }).scanner.calls;
  assert.deepEqual([open.status, open.entry.price, open.mark, open.returnPpm], ['open', '1002.00', { date: '2026-10-15', price: '1010.00' }, 7984]);
  assert.equal(open.adjusted, undefined);
  // After the 16 Oct split, the source restates every earlier bar at half: the entry is re-read as 501.00, never 1,002.00 against 520.00.
  const restated = { SPLIT: barsOf('2026-10-20', { '2026-10-13': ['495.00', '500.00'], '2026-10-14': ['501.00', '503.00'], '2026-10-15': ['504.00', '505.00'],
    '2026-10-20': ['515.00', '520.00'] }, '510.00') };
  const [closed] = ledgerOf(seals, restated, { through: '2026-10-20', asOf: '2026-10-21T09:00:00+05:30' }).scanner.calls;
  assert.deepEqual([closed.status, closed.entry, closed.exit, closed.returnPpm, closed.result],
    ['closed', { date: '2026-10-14', auction: 'open', price: '501.00' }, { date: '2026-10-20', auction: 'close', price: '520.00', reason: 'horizon' }, 37924, 'correct']);
  assert.deepEqual(closed.adjusted, { sealedClose: '1000.00', close: '500.00' }, 'labelled: prices adjusted since the seal');
});

test('LEDGER-4 an opposite call: at the same close the horizon exits first and the new side simply opens; an earlier one exits the old side', () => {
  const bars = { OPPO: barsOf('2026-10-19', { '2026-10-12': ['104.00', '105.00'], '2026-10-13': ['106.00', '107.00'] }) };
  // The long of 05 Oct reaches its horizon at the 12 Oct close, where a sell sealed at 10:00 on 12 Oct enters.
  const sameClose = ledgerOf([sealOf('2026-10-05', '2026-10-06T08:30:00+05:30', { buying: ['OPPO'] }), sealOf('2026-10-09', '2026-10-12T10:00:00+05:30', { selling: ['OPPO'] })],
    bars, { through: '2026-10-19', asOf: '2026-10-20T09:00:00+05:30' }).scanner.calls;
  assert.deepEqual(sameClose.map((c) => [c.side, c.status, c.entry.date, c.entry.auction, c.exit.date, c.exit.auction, c.exit.reason]),
    [['buying', 'closed', '2026-10-06', 'open', '2026-10-12', 'close', 'horizon'], ['selling', 'closed', '2026-10-12', 'close', '2026-10-16', 'close', 'horizon']]);
  // A sell entering at the 09 Oct open, before the long's horizon, closes the long there at the same price.
  const early = ledgerOf([sealOf('2026-10-05', '2026-10-06T08:30:00+05:30', { buying: ['OPPO'] }), sealOf('2026-10-08', '2026-10-09T08:30:00+05:30', { selling: ['OPPO'] })],
    bars, { through: '2026-10-19', asOf: '2026-10-20T09:00:00+05:30' }).scanner.calls;
  assert.deepEqual(early.map((c) => [c.side, c.exit.date, c.exit.auction, c.exit.reason]), [['buying', '2026-10-09', 'open', 'opposite_call'], ['selling', '2026-10-15', 'close', 'horizon']]);
});

test('LEDGER-5 a same-side repeat while a call is open opens nothing and never extends the hold', () => {
  const bars = { REP: barsOf('2026-10-16') };
  const calls = ledgerOf([sealOf('2026-10-05', '2026-10-06T08:30:00+05:30', { buying: ['REP'] }), sealOf('2026-10-07', '2026-10-08T08:30:00+05:30', { buying: ['REP'] }),
    sealOf('2026-10-12', '2026-10-13T08:30:00+05:30', { buying: ['REP'] })], bars, { through: '2026-10-16', asOf: '2026-10-19T09:00:00+05:30' }).scanner.calls;
  assert.deepEqual(calls.map((c) => [c.dataDate, c.status, c.repeatOf ?? null, c.exit?.date ?? null]),
    [['2026-10-05', 'closed', null, '2026-10-12'], ['2026-10-07', 'repeat', '2026-10-05', null], ['2026-10-12', 'open', null, null]],
    'the 12 Oct call enters at the 13 Oct open, after the first call\'s horizon close');
  assert.equal(calls[0].result, 'flat');
});

test('LEDGER-6 Friday and weekend seals: the hold skips the weekend, a seal after 15:15 is never entered, a Saturday seal enters Monday\'s open', () => {
  const bars = { FRI: barsOf('2026-10-16'), LATE: barsOf('2026-10-16'), SAT: barsOf('2026-10-16') };
  const calls = ledgerOf([
    sealOf('2026-10-08', '2026-10-09T08:40:00+05:30', { buying: ['FRI'] }),
    sealOf('2026-10-08', '2026-10-09T16:00:00+05:30', { selling: ['LATE'] }),
    sealOf('2026-10-09', '2026-10-10T11:00:00+05:30', { buying: ['SAT'] }),
  ], bars, { through: '2026-10-16', asOf: '2026-10-19T09:00:00+05:30' }).scanner.calls;
  assert.deepEqual([calls[0].entry, calls[0].exit.date], [{ date: '2026-10-09', auction: 'open', price: '100.00' }, '2026-10-15'],
    'D Thu 08 Oct: Fri, Mon, Tue, Wed, Thu');
  assert.deepEqual([calls[1].status, calls[1].reason], ['not_entered', 'auction_before_seal'], 'later sessions are never searched');
  assert.deepEqual([calls[2].entry.date, calls[2].entry.auction, calls[2].exit.date], ['2026-10-12', 'open', '2026-10-16']);
});

test('LEDGER-7 awaiting entry until the entry bar is final; a missing bar or a close that differs moves to the next auction, labelled', () => {
  const seals = [sealOf('2026-10-14', '2026-10-15T08:02:00+05:30', { buying: ['LIVE'] }, '2026-10-15T13:18:00+05:30')];
  const bars = { LIVE: barsOf('2026-10-14') };
  const [waiting] = ledgerOf(seals, bars, { through: '2026-10-14', asOf: '2026-10-15T20:00:00+05:30' }).scanner.calls;
  assert.deepEqual(waiting, { dataDate: '2026-10-14', side: 'buying', rank: 1, symbol: 'LIVE', status: 'awaiting_entry' });
  // Inserted at 13:18, after 09:00: the call enters at the 15 Oct close once that bar is final.
  const [entered] = ledgerOf(seals, { LIVE: barsOf('2026-10-15') }, { through: '2026-10-15', asOf: '2026-10-16T09:00:00+05:30' }).scanner.calls;
  assert.deepEqual([entered.status, entered.entry, entered.mark], ['open', { date: '2026-10-15', auction: 'close', price: '100.00' }, { date: '2026-10-15', price: '100.00' }]);

  const gap = [sealOf('2026-10-05', '2026-10-06T08:30:00+05:30', { buying: ['GAP', 'DIFF'] })];
  const gapBars = {
    GAP: barsOf('2026-10-16', { '2026-10-06': null, '2026-10-07': { open: '101.00', close: '102.00', missing: '2026-10-08' } }),
    DIFF: barsOf('2026-10-16', { '2026-10-12': { open: '104.00', close: '105.00', closeCheck: 'differs' }, '2026-10-13': ['103.00', '106.00'] }),
  };
  const [g, d] = ledgerOf(gap, gapBars, { through: '2026-10-16', asOf: '2026-10-19T09:00:00+05:30' }).scanner.calls;
  assert.deepEqual(g.entry, { date: '2026-10-08', auction: 'open', price: '100.00', movedFrom: { date: '2026-10-06', auction: 'open' } });
  assert.deepEqual(d.exit, { date: '2026-10-13', auction: 'open', price: '103.00', reason: 'horizon', movedFrom: { date: '2026-10-12', auction: 'close' } });
  // With no later bar at all, the call waits with its due auction.
  const [stuck] = ledgerOf(gap, { GAP: barsOf('2026-10-05') }, { through: '2026-10-16', asOf: '2026-10-19T09:00:00+05:30' }).scanner.calls;
  assert.deepEqual([stuck.status, stuck.due], ['awaiting_entry', { date: '2026-10-06', auction: 'open' }]);
});

const sha = (hash, i) => BigInt(`0x${createHash('sha256').update(`${hash}:${i}`).digest('hex').slice(0, 16)}`);

test('LEDGER-8 the coin arm: Fisher-Yates over the stocks passing G1 and G2, drawn from the seal hash, with rejections, on its own book', () => {
  const reasons = Object.fromEntries([['ACC', 'volume'], ['BEL', 'coverage'], ['CIPLA', 'no_zone'], ['DLF', 'illiquid'], ['HINDALCO', 'shortlisted'], ['ITC', 'not_near_level'],
    ['M&M', 'stock_error'], ['TCS', 'shortlisted'], ['WIPRO', 'tick_unknown']].map(([s, reason]) => [s, { buying: { reason }, selling: { reason } }]));
  const seal = { buying: [{ rank: 1, symbol: 'HINDALCO' }], selling: [{ rank: 1, symbol: 'TCS' }], reasons };
  // Population ACC, CIPLA, HINDALCO, ITC, TCS, WIPRO (m = 6, then 5). 2^64 - 1 and 2^64 - 4 are rejected for m = 6; 7 picks index 1; 2 picks index 1 + 2.
  const draws = [2n ** 64n - 1n, 2n ** 64n - 4n, 7n, 2n];
  const seen = [];
  assert.deepEqual(coinDraw({ seal, u: (i) => { seen.push(i); return draws[i]; } }), { buying: ['CIPLA'], selling: ['ITC'] });
  assert.deepEqual(seen, [0, 1, 2, 3], 'the counter runs through rejections and both sides');
  assert.deepEqual(coinDraw({ seal, u: (i) => sha('b'.repeat(64), i) }), { buying: ['ITC'], selling: ['TCS'] }, 'golden vector: the scanner\'s own picks are eligible');
  assert.throws(() => coinDraw({ seal: { ...seal, reasons: { HINDALCO: reasons.HINDALCO } }, u: () => 0n }), (e) => e.code === 'bad_enum');

  const seals = [{ seal: { dataDate: '2026-10-05', sealedAt: '2026-10-06T08:30:00+05:30', ...seal, buying: [{ rank: 1, symbol: 'HINDALCO', close: '100.00' }],
    selling: [{ rank: 1, symbol: 'TCS', close: '100.00' }] }, hash: 'b'.repeat(64), insertedAt: null }];
  const bars = Object.fromEntries(Object.keys(reasons).map((s) => [s, barsOf('2026-10-16', { '2026-10-12': ['100.00', s === 'ITC' ? '110.00' : '100.00'] })]));
  const ledger = ledgerOf(seals, bars, { through: '2026-10-16', asOf: '2026-10-19T09:00:00+05:30', u: sha });
  assert.deepEqual(ledger.coin.calls.map((c) => [c.side, c.rank, c.symbol, c.status, c.result]), [['buying', 1, 'ITC', 'closed', 'correct'], ['selling', 1, 'TCS', 'closed', 'flat']]);
  assert.deepEqual(ledger.scanner.calls.map((c) => [c.symbol, c.status, c.result]), [['HINDALCO', 'closed', 'flat'], ['TCS', 'closed', 'flat']],
    'the coin arm\'s TCS short is no repeat of the scanner\'s: each arm has its own positions and book');
  const { paired } = summarizeLedger({ ledger });
  const mean = (calls) => divRoundHalfAway(calls[0].afterCostReturnPpm + calls[1].afterCostReturnPpm, 2);
  assert.deepEqual(paired, { days: 1, meanDifferencePpm: mean(ledger.scanner.calls) - mean(ledger.coin.calls) });
});

test('LEDGER-9 the 09:30 settlement: every call enters at 09:30 on the session after D, however late its seal; it waits for that price, and a held stock opens nothing', () => {
  const seals = [
    sealOf('2026-10-14', '2026-10-15T13:18:00+05:30', { buying: ['POLY', 'OPP'] }, '2026-10-15T13:20:00+05:30'),
    sealOf('2026-10-15', '2026-10-16T12:22:00+05:30', { buying: ['POLY'], selling: ['OPP', 'WAIT'] }),
  ];
  const bars = { POLY: barsOf('2026-10-21', { '2026-10-21': ['104.00', '105.00'] }), OPP: barsOf('2026-10-21'), WAIT: barsOf('2026-10-21') };
  const entryPrices = {
    POLY: { '2026-10-15': { price: '100.50', auction: '09:30' }, '2026-10-16': { price: '101.00', auction: '09:30' } },
    OPP: { '2026-10-15': { price: '99.00', auction: '09:31' }, '2026-10-16': { price: '98.00', auction: '09:30' } },
  };
  const run = (prices) => callLedger({ asOf: '2026-10-22T09:00:00+05:30', seals, bars, calendar: calendarThrough('2026-10-21', '2026-10-22T09:00:00+05:30'),
    constants: RULE_SET.constants, costs: COSTS, entryPrices: prices }).scanner.calls;
  const [poly, opp, polyAgain, oppShort, wait] = run(entryPrices);
  // Sealed at 13:20 on 15 Oct, yet entered at that morning's 09:30 price; the exit is the 5th session's close after D (21 Oct).
  assert.deepEqual([poly.entry, poly.exit.date, poly.exit.auction, poly.exit.price, poly.exit.reason], [{ date: '2026-10-15', auction: '09:30', price: '100.50' },
    '2026-10-21', 'close', '105.00', 'horizon']);
  assert.deepEqual(opp.entry, { date: '2026-10-15', auction: '09:31', price: '99.00' }, 'the first minute with a trade at or after 09:30');
  assert.deepEqual([opp.exit.date, opp.exit.auction, opp.exit.price, opp.exit.reason], ['2026-10-16', '09:30', '98.00', 'opposite_call'], 'the sell call\'s 09:30 price');
  assert.deepEqual([polyAgain.status, polyAgain.repeatOf], ['repeat', '2026-10-14'], 'already held: nothing is averaged');
  assert.deepEqual([oppShort.status, oppShort.entry], ['open', { date: '2026-10-16', auction: '09:30', price: '98.00' }], 'its horizon is the 22 Oct close');
  assert.deepEqual([wait.status, wait.due], ['awaiting_entry', { date: '2026-10-16', auction: '09:30' }], 'no 09:30 price yet: it waits, never moving to a later price');
  // Without its price the first call waits too, and the second POLY call is no repeat until the first has entered.
  const [polyWaiting] = run({ ...entryPrices, POLY: {} });
  assert.deepEqual([polyWaiting.status, polyWaiting.due], ['awaiting_entry', { date: '2026-10-15', auction: '09:30' }]);
});

test('LEDGER-10 a call entering today shows its 09:30 entry before today\'s bar is final, marked at that price with no close yet', () => {
  const seals = [sealOf('2026-10-15', '2026-10-16T12:22:00+05:30', { buying: ['TODAY'] })];
  const bars = { TODAY: barsOf('2026-10-15') };
  const ledgerAt = (asOf, prices) => callLedger({ asOf, seals, bars, calendar: calendarThrough('2026-10-15', asOf), constants: RULE_SET.constants, costs: COSTS,
    entryPrices: prices }).scanner.calls[0];
  const today = ledgerAt('2026-10-16T12:30:00+05:30', { TODAY: { '2026-10-16': { price: '100.00', auction: '09:30' } } });
  assert.deepEqual([today.status, today.entry, today.mark, today.returnPpm], ['open', { date: '2026-10-16', auction: '09:30', price: '100.00' },
    { date: '2026-10-16', price: '100.00', noCloseYet: true }, 0]);
  assert.ok(today.afterCostReturnPpm < 0, 'only the costs so far');
  // A price dated after asOf is never used, and without a price the call waits.
  assert.equal(ledgerAt('2026-10-16T12:30:00+05:30', { TODAY: { '2026-10-19': { price: '100.00', auction: '09:30' } } }).status, 'awaiting_entry');
  assert.equal(ledgerAt('2026-10-16T12:30:00+05:30', {}).status, 'awaiting_entry');
});


test('LEDGER-11 lateSealEntry next_auction (NSE chain, D14): an evening seal enters at the next session\'s open; without it the frozen rule set is unchanged', () => {
  const nse = { ...RULE_SET.constants, 'call-swing-1': { ...RULE_SET.constants['call-swing-1'], lateSealEntry: 'next_auction' } };
  const run = (constants, seals, bars, through, asOf) => callLedger({ asOf, seals, bars, calendar: calendarThrough(through, asOf), constants, costs: COSTS });
  const bars = { EVE: barsOf('2026-10-16'), MORN: barsOf('2026-10-16'), FRI: barsOf('2026-10-16') };
  const seals = [
    sealOf('2026-10-08', '2026-10-08T19:37:00+05:30', { buying: ['EVE'] }),
    sealOf('2026-10-08', '2026-10-09T08:40:00+05:30', { selling: ['MORN'] }),
    sealOf('2026-10-09', '2026-10-09T21:37:00+05:30', { buying: ['FRI'] }),
  ];
  const calls = run(nse, seals, bars, '2026-10-16', '2026-10-19T09:00:00+05:30').scanner.calls;
  assert.deepEqual([calls[0].entry, calls[0].exit.date], [{ date: '2026-10-09', auction: 'open', price: '100.00' }, '2026-10-15'], 'sealed Thu evening, enters Fri open');
  assert.deepEqual(calls[1].entry, { date: '2026-10-09', auction: 'open', price: '100.00' }, 'a morning seal enters as before');
  assert.deepEqual(calls[2].entry, { date: '2026-10-12', auction: 'open', price: '100.00' }, 'sealed Fri evening, enters Mon open');

  const waiting = run(nse, [seals[2]], { FRI: barsOf('2026-10-09') }, '2026-10-09', '2026-10-11T10:00:00+05:30').scanner.calls;
  assert.equal(waiting[0].status, 'awaiting_entry', 'the next session is not final yet');

  const old = run(RULE_SET.constants, seals, bars, '2026-10-16', '2026-10-19T09:00:00+05:30').scanner.calls;
  assert.deepEqual([old[0].status, old[0].reason], ['not_entered', 'auction_before_seal'], 'the frozen Kite rule set still never enters a late seal');
  assert.deepEqual(old[1], calls[1]);
  const { seals: hs, bars: hb } = hindalco();
  assert.deepEqual(run(nse, hs, hb, '2026-10-16', '2026-10-19T09:00:00+05:30'), run(RULE_SET.constants, hs, hb, '2026-10-16', '2026-10-19T09:00:00+05:30'),
    'morning seals settle identically under both');
});

test('LEDGER-12 voids (NSE chain, D17): a call open across a possible corporate action closes at the last valid close before it, labelled; one entering that day is not voided', () => {
  const run = (voids) => callLedger({ asOf: '2026-10-26T09:00:00+05:30', seals: [
    sealOf('2026-10-08', '2026-10-09T08:40:00+05:30', { buying: ['GAP', 'NOCLOSE'] }),
    sealOf('2026-10-12', '2026-10-13T08:40:00+05:30', { selling: ['LATE'] }),
  ], bars: {
    GAP: barsOf('2026-10-23', { '2026-10-09': ['100.00', '102.00'], '2026-10-12': ['103.00', '104.00'], '2026-10-13': ['70.00', '71.00'] }),
    NOCLOSE: barsOf('2026-10-23', { '2026-10-09': ['100.00', '102.00'], '2026-10-12': { open: '103.00', close: '104.00', closeCheck: 'differs' }, '2026-10-13': ['70.00', '71.00'] }),
    LATE: barsOf('2026-10-23', { '2026-10-13': ['70.00', '71.00'] }),
  }, calendar: calendarThrough('2026-10-23', '2026-10-26T09:00:00+05:30'), constants: RULE_SET.constants, costs: COSTS, ...(voids ? { voids } : {}) }).scanner.calls;
  const voided = run({ GAP: ['2026-10-13'], NOCLOSE: ['2026-10-13'], LATE: ['2026-10-13'] });
  assert.deepEqual(voided.map((c) => [c.symbol, c.status, c.exit.date, c.exit.auction, c.exit.price, c.exit.reason]), [
    ['GAP', 'closed', '2026-10-12', 'close', '104.00', 'voided_corporate_action'],
    ['NOCLOSE', 'closed', '2026-10-09', 'close', '102.00', 'voided_corporate_action'],
    ['LATE', 'closed', '2026-10-19', 'close', '100.00', 'horizon'],
  ]);
  assert.equal(voided[0].returnPpm, 40000, 'settled at 104.00 from the 100.00 open, not at the gapped open');
  const kept = run();
  assert.deepEqual(kept.map((c) => c.exit.reason), ['horizon', 'horizon', 'horizon'], 'without voids nothing changes');
  assert.deepEqual(kept[2], voided[2]);
});
