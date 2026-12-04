// The slice 5 scan (src/scan.js) on synthetic bars: every gate's reason, the shortlist,
// rounded zone edges and month ticks, G6, the Muhurat Monday and exact ranking; and the
// SPEC.md §9 rule-set table against src/rule-sets.js and src/costs.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanDay } from '../src/scan.js';
import { coinDraw } from '../src/ledger.js';
import { RULE_SET } from '../src/rule-sets.js';
import { COSTS } from '../src/costs.js';
import { buildSessionCalendar } from '../src/calendar.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { sessionsOf, seriesFrom } from './_support/history-builders.js';
import { readDoc, tableUnder, exactTick } from './_support/markdown.js';

const TICKS = Object.freeze([{ from: '2026-09-01', tick: '0.05' }]);

/** A bar with open = close; high and low default to the close, and a zero-range bar never makes a zone. */
const day = (close, volume = 1000000, range = {}) => ({ open: close, high: close, low: close, close, volume, ...range });
const bullishBase = (volume = 2500000) => day('1018.00', volume, { high: '1020.00', low: '1000.00' });
const bearishBase = (volume = 2500000) => day('982.00', volume, { high: '1000.00', low: '980.00' });

/** Quiet 1000.00 bars of 1,000,000 shares over `sessions`, with `plant` replacing bars by date (null leaves the date out). */
function stock(symbol, sessions, plant = {}) {
  const rows = sessions.filter((d) => plant[d] !== null).map((date) => ({ date, ...(plant[date] ?? day('1000.00')) }));
  return { symbol, series: seriesFrom({ symbol, rows }) };
}

function scan(stocks, { asOf, ticks = {} } = {}) {
  const calendar = buildSessionCalendar(stocks.filter((s) => s.series).map((s) => s.series), { asOf, definition: PROPOSED_COMPARISON });
  const result = scanDay({ asOf, calendar, stocks, ticks: Object.fromEntries(stocks.map((s) => [s.symbol, ticks[s.symbol] ?? TICKS])), constants: RULE_SET.constants });
  return { result, calendar };
}

const reasonOf = (result, symbol) => [result.reasons[symbol].buying, result.reasons[symbol].selling];

test('SCAN-1 the SPEC.md §9 rule-set table lists every constant of RULE_SET and COSTS with its value', () => {
  const { rows } = tableUnder(readDoc('SPEC.md'), 'Rule set and costs', 'SPEC.md');
  const documented = rows.map((r) => [`${exactTick(r.Rule)}.${exactTick(r.Constant)}`, exactTick(r.Value)]);
  const text = (v) => (Array.isArray(v) ? v.join('/') : String(v));
  const expected = [];
  for (const [rule, values] of Object.entries(RULE_SET.constants)) for (const [k, v] of Object.entries(values)) expected.push([`${rule}.${k}`, text(v)]);
  for (const [k, v] of Object.entries(COSTS)) {
    if (k === 'id') continue;
    if (typeof v === 'object' && !Array.isArray(v)) for (const [leg, rate] of Object.entries(v)) expected.push([`${COSTS.id}.${k}.${leg}`, text(rate)]);
    else expected.push([`${COSTS.id}.${k}`, text(v)]);
  }
  assert.deepEqual(documented, expected);
  assert.equal(RULE_SET.frozenAt === null, RULE_SET.constantsHash === null, 'frozenAt and constantsHash are set together');
  assert.ok(Object.isFrozen(RULE_SET.constants['gates-daily-1']) && Object.isFrozen(COSTS.delivery.sttBuy));
});

test('SCAN-2 every gate gives its reason; fewer than five buying setups; the 6th and 7th selling are outside the shortlist with their ranks', () => {
  const sessions = sessionsOf(40, { end: '2026-10-13' });
  const D = sessions[39];
  const B = sessions[36];
  const buyer = (symbol, volume) => stock(symbol, sessions, { [B]: bullishBase(), [D]: day('1010.00', volume) });
  const seller = (symbol, volume) => stock(symbol, sessions, { [B]: bearishBase(), [D]: day('990.00', volume) });
  const stocks = [
    buyer('BUYB', 2800000), buyer('BUYA', 3000000), buyer('BUYC', 2600000),
    ...['SELA', 'SELB', 'SELC', 'SELD', 'SELE', 'SELF', 'SELG'].map((s, i) => seller(s, 3000000 - i * 100000)),
    stock('ILLQ', sessions, Object.fromEntries(sessions.map((d) => [d, day('1000.00', 50000)]))),
    stock('QUIET', sessions, { [B]: bullishBase(), [D]: day('1010.00', 1000000) }),
    stock('NOZONE', sessions, { [D]: day('1010.00', 2000000) }),
    stock('FAR', sessions, { [B]: bullishBase(), [D]: day('1040.00', 2000000) }),
    stock('GONE', sessions, { [B]: bullishBase(), [D]: null }),
    { symbol: 'BROKE', error: true },
    { symbol: 'NOBARS' },
  ];
  const { result } = scan(stocks, { asOf: '2026-10-14T08:30:00+05:30' });
  assert.equal(result.dataDate, '2026-10-13');
  assert.deepEqual(result.coverage, { members: 17, withBar: 14 });
  assert.deepEqual(result.buying.map((c) => [c.rank, c.symbol]), [[1, 'BUYA'], [2, 'BUYB'], [3, 'BUYC']], 'fewer than five: no weaker stock fills a slot');
  assert.deepEqual(result.buying[0], {
    rank: 1, symbol: 'BUYA', zoneLow: '1000.00', zoneHigh: '1018.00', baseDate: '2026-10-08', zoneDay: 3, close: '1010.00', volumeRatioHundredths: 300,
  });
  assert.deepEqual(result.selling.map((c) => c.symbol), ['SELA', 'SELB', 'SELC', 'SELD', 'SELE']);
  assert.deepEqual(result.selling[0], {
    rank: 1, symbol: 'SELA', zoneLow: '982.00', zoneHigh: '1000.00', baseDate: '2026-10-08', zoneDay: 3, close: '990.00', volumeRatioHundredths: 300,
  });
  assert.deepEqual(reasonOf(result, 'SELF'), [{ reason: 'no_zone' }, { reason: 'outside_shortlist', rank: 6 }]);
  assert.deepEqual(reasonOf(result, 'SELG'), [{ reason: 'no_zone' }, { reason: 'outside_shortlist', rank: 7 }]);
  assert.deepEqual(reasonOf(result, 'BUYC'), [{ reason: 'shortlisted', rank: 3 }, { reason: 'no_zone' }]);
  const both = (reason) => [{ reason }, { reason }];
  assert.deepEqual(reasonOf(result, 'ILLQ'), both('illiquid'));
  assert.deepEqual(reasonOf(result, 'QUIET'), both('volume'));
  assert.deepEqual(reasonOf(result, 'NOZONE'), both('no_zone'));
  assert.deepEqual(reasonOf(result, 'FAR'), [{ reason: 'not_near_level' }, { reason: 'no_zone' }], '1040.00 is more than 2% above 1018.00');
  assert.deepEqual(reasonOf(result, 'GONE'), both('coverage'));
  assert.deepEqual(reasonOf(result, 'BROKE'), both('stock_error'));
  assert.deepEqual(reasonOf(result, 'NOBARS'), both('coverage'));
  assert.deepEqual(Object.keys(result.reasons).sort(), stocks.map((s) => s.symbol).sort());
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, 'plain JSON');
});

test('SCAN-3 bounds round outward to the tick of the base month: a close on the rounded edge counts, an unknown tick refuses the side', () => {
  const sessions = sessionsOf(40, { end: '2026-10-05' });
  const D = sessions[39];
  const B = sessions[36];
  assert.equal(B, '2026-09-30');
  const base = day('1018.03', 2500000, { high: '1020.00', low: '1000.07' });
  const stocks = [
    // Raw low 1000.03 rounds down to 1000.00: the 1000.01 close does not break the zone, and a D close of 1000.00 is inside it.
    stock('EDGE', sessions, { [B]: day('1018.00', 2500000, { high: '1020.00', low: '1000.03' }), [sessions[38]]: day('1000.01'), [D]: day('1000.00', 2000000) }),
    stock('PREV', sessions, { [B]: base, [D]: day('1010.00', 2000000) }),
    stock('UNKNOWN', sessions, { [B]: base, [D]: day('1010.00', 2000000) }),
  ];
  const ticks = { PREV: [{ from: '2026-09-01', tick: '0.1' }, { from: '2026-10-01', tick: '0.05' }], UNKNOWN: [{ from: '2026-10-01', tick: '0.05' }] };
  const { result } = scan(stocks, { asOf: '2026-10-06T08:30:00+05:30', ticks });
  const edge = result.buying.find((c) => c.symbol === 'EDGE');
  assert.deepEqual([edge.zoneLow, edge.zoneHigh, edge.close], ['1000.00', '1018.00', '1000.00']);
  const prev = result.buying.find((c) => c.symbol === 'PREV');
  assert.deepEqual([prev.zoneLow, prev.zoneHigh, prev.baseDate, prev.zoneDay], ['1000.0', '1018.1', '2026-09-30', 3], "September's 0.1 tick, not October's 0.05");
  assert.deepEqual(reasonOf(result, 'UNKNOWN'), [{ reason: 'tick_unknown' }, { reason: 'no_zone' }]);
});

test('SCAN-4 G6: a stock passing on both sides is excluded on both, which leaves no setups', () => {
  const sessions = sessionsOf(40, { end: '2026-10-13' });
  const D = sessions[39];
  const stocks = [
    stock('BOTH', sessions, { [sessions[34]]: bullishBase(), [sessions[37]]: day('1002.00', 2500000, { high: '1020.00', low: '1000.00' }), [D]: day('1010.00', 2000000) }),
    stock('QUIET', sessions),
  ];
  const { result } = scan(stocks, { asOf: '2026-10-14T08:30:00+05:30' });
  assert.deepEqual(reasonOf(result, 'BOTH'), [{ reason: 'conflicting_zones' }, { reason: 'conflicting_zones' }]);
  assert.deepEqual([result.buying, result.selling], [[], []]);
});

test('SCAN-5 Muhurat Monday 9 Nov: a scan before 08:00 and one after it, with the Sunday session final, scan Friday 6 Nov alike', () => {
  const fridays = sessionsOf(40, { end: '2026-11-06' });
  const D = fridays[39];
  const B = fridays[36];
  const sunday = '2026-11-08';
  const build = (withSunday) => {
    const sessions = withSunday ? [...fridays, sunday] : fridays;
    const plant = (extra) => ({ ...extra, ...(withSunday ? { [sunday]: day('1000.00', 300000) } : {}) });
    return [
      stock('BUYA', sessions, plant({ [B]: bullishBase(), [D]: day('1010.00', 3000000) })),
      stock('SELA', sessions, plant({ [B]: bearishBase(), [D]: day('990.00', 3000000) })),
      ...Array.from({ length: 19 }, (_, i) => stock(`Q${String(i).padStart(2, '0')}`, sessions, plant({}))),
    ];
  };
  const before = scan(build(false), { asOf: '2026-11-09T07:59:00+05:30' });
  const after = scan(build(true), { asOf: '2026-11-09T08:30:00+05:30' });
  assert.deepEqual(after.calendar.shortSessions, [{ date: sunday, suspected: false }], 'the fixture really has a confirmed short session after D');
  assert.equal(before.calendar.sessions.at(-1), D);
  assert.equal(after.result.dataDate, D);
  assert.deepEqual(after.result, before.result);
  assert.deepEqual([before.result.buying.map((c) => c.symbol), before.result.selling.map((c) => c.symbol)], [['BUYA'], ['SELA']]);
});

test('SCAN-6 ranks compare vol × M2 in BigInt: volumes near 10^12 that Number arithmetic would tie rank exactly', () => {
  assert.equal((1e12 + 1) * (1e12 - 1), 1e12 * 1e12, 'Number cannot tell these products apart');
  const sessions = sessionsOf(40, { end: '2026-10-13' });
  const D = sessions[39];
  const B = sessions[37];
  // M2(D): AAA 10^12 (every baseline volume 5×10^11), BBB 10^12 − 1 (ten volumes of 5×10^11 − 1); the base sits above both middles.
  const big = (symbol, evenVolume, volumeD) => stock(symbol, sessions, {
    ...Object.fromEntries(sessions.map((d, i) => [d, day('1000.00', i % 2 === 0 ? evenVolume : 500000000000)])),
    [B]: day('1018.00', 1200000000000, { high: '1020.00', low: '1000.00' }), [D]: day('1010.00', volumeD),
  });
  const { result } = scan([big('AAA', 500000000000, 1000000000001), big('BBB', 499999999999, 1000000000000)], { asOf: '2026-10-14T08:30:00+05:30' });
  assert.deepEqual(result.buying.map((c) => [c.rank, c.symbol, c.volumeRatioHundredths]), [[1, 'BBB', 200], [2, 'AAA', 200]],
    'BBB: 10^12 / (10^12 − 1) beats AAA: (10^12 + 1) / 10^12; a Number tie would have put AAA first by symbol');
});

test('SCAN-7 a stock flagged corporateAction reads corporate_action on both sides, still counts toward coverage and is left out of the coin pool', () => {
  const sessions = sessionsOf(40, { end: '2026-10-13' });
  const B = sessions[36];
  const buyer = (symbol) => stock(symbol, sessions, { [B]: bullishBase(), [sessions[39]]: day('1010.00', 3000000) });
  const { result } = scan([buyer('KEEP'), { ...buyer('GAPPED'), corporateAction: true }], { asOf: '2026-10-14T08:30:00+05:30' });
  assert.deepEqual(result.buying.map((c) => c.symbol), ['KEEP']);
  assert.deepEqual(reasonOf(result, 'GAPPED'), [{ reason: 'corporate_action' }, { reason: 'corporate_action' }]);
  assert.deepEqual(result.coverage, { members: 2, withBar: 2 });
  const coin = coinDraw({ seal: { buying: [{ symbol: 'KEEP' }], selling: [], reasons: result.reasons }, u: () => 0n });
  assert.deepEqual(coin.buying, ['KEEP'], 'only KEEP is in the pool');
});
