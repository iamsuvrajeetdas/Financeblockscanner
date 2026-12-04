import './_support/no-network.js';
// src/corporate-actions.js (eng review D3, D17 reopened): splits and bonuses from same-contract F&O lot changes,
// lot revisions, possible corporate actions from a gap with no matching lot change, back-adjustment and the
// scan's lookback window. One row uses TECHM's real 27 and 30 Nov 2026 lines (600 → 1,200, f = 0.5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { backAdjust, detectActions, unavailableOn } from '../src/corporate-actions.js';
import { NSE_RULE_SET } from '../src/rule-sets.js';
import { weekdaySessions } from './_support/history-builders.js';

const CONSTANTS = NSE_RULE_SET.constants['corporate-actions-1'];
const HEADER = 'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4'.split(',');
const rec = (line) => Object.fromEntries(line.split(',').map((v, i) => [HEADER[i], v]));
// Real rows (PROBE_1B.md, T0).
const TECHM_FO_27 = [
  '2026-11-27,2026-11-27,FO,NSE,STF,55152,,TECHM,,2027-01-25,2027-01-25,,,TECHM27JANFUT,1900.00,1900.00,1834.40,1838.50,1837.50,1878.50,1813.93,1838.50,218400,33600,180,200855340.00,166,F1,600,,,,,',
  '2026-11-27,2026-11-27,FO,NSE,STF,67722,,TECHM,,2027-02-23,2027-02-23,,,TECHM27FEBFUT,1878.00,1885.00,1846.00,1846.30,1846.00,1885.50,1813.93,1846.30,52800,33600,75,84040080.00,75,F1,600,,,,,',
  '2026-11-27,2026-11-27,FO,NSE,STF,59133,,TECHM,,2026-12-29,2026-12-29,,,TECHM26DECFUT,1875.00,1875.00,1821.60,1825.70,1824.90,1869.00,1813.93,1825.70,16028400,-305400,4766,5291886360.00,4111,F1,600,,,,,',
].map(rec);
const TECHM_FO_30 = [
  '2026-11-30,2026-11-30,FO,NSE,STF,67722,,TECHM,,2027-02-23,2027-02-23,,,TECHM27FEBFUT,925.50,947.30,912.40,943.00,938.50,1846.30,950.37,943.00,126000,73200,32,35916240.00,32,F1,1200,,,,,',
  '2026-11-30,2026-11-30,FO,NSE,STF,59133,,TECHM,,2026-12-29,2026-12-29,,,TECHM26DECFUT,912.30,950.20,899.80,931.20,929.40,1825.70,950.37,931.20,31294800,15266400,4958,5484743640.00,4546,F1,1200,,,,,',
  '2026-11-30,2026-11-30,FO,NSE,STF,55152,,TECHM,,2027-01-25,2027-01-25,,,TECHM27JANFUT,918.50,943.80,907.00,938.00,937.60,1838.50,950.37,938.00,472800,254400,111,123606960.00,96,F1,1200,,,,,',
].map(rec);
const TECHM_CM_30 = rec('2026-11-30,2026-11-30,CM,NSE,STK,13538,INE669C01036,TECHM,EQ,,,,,TECH MAHINDRA LIMITED,911.00,950.50,897.90,950.50,950.50,1813.90,,950.37,,,5053512,4688642812.10,85688,F1,1,,,,,');

/** One underlying's contracts on D − 1 and D: [id, lot before, lot after] (an undefined lot: not listed that day), and its CM open and previous close. */
function day(symbol, contracts, open, prevClose) {
  const fo = (i) => contracts.filter((c) => c[i] !== undefined).map(([id, ...lots]) => ({ FinInstrmTp: 'STF', FinInstrmId: id, TckrSymb: symbol, NewBrdLotQty: String(lots[i - 1]) }));
  return { foPrev: fo(1), foCur: fo(2), cm: [{ TckrSymb: symbol, SctySrs: 'EQ', OpnPric: open, PrvsClsgPric: prevClose }] };
}
const detect = (d) => detectActions({ date: '2026-12-04', ...d, constants: CONSTANTS });

test('CORP-1 TECHM 30 Nov 2026, real F&O and CM lines: every contract 600 → 1,200 and the open 0.502× the previous close is a split, f = 1/2', () => {
  assert.deepEqual(detectActions({ date: '2026-11-30', foPrev: TECHM_FO_27, foCur: TECHM_FO_30, cm: [TECHM_CM_30], constants: CONSTANTS }),
    [{ symbol: 'TECHM', date: '2026-11-30', kind: 'split_or_bonus', factor: { num: 1, den: 2 }, oldLot: 600, newLot: 1200 }]);
});

test('CORP-2 one row per branch: bonus, revision (partial, unmatched, quiet), possible corporate action (with and without a lot change), kept', () => {
  const rows = [
    // A 3:2 bonus: 2.5× the shares, lot 400 → 1,000, open 0.41× the previous close.
    ['bonus 3:2', day('BON', [['1', 400, 1000], ['2', 400, 1000]], '820.00', '2000.00'), { kind: 'split_or_bonus', factor: { num: 2, den: 5 }, oldLot: 400, newLot: 1000 }],
    ['split at the band edge', day('EDGE', [['1', 600, 1200]], '575.00', '1000.00'), { kind: 'split_or_bonus', factor: { num: 1, den: 2 } }],
    ['split outside the band', day('FAR', [['1', 600, 1200]], '576.00', '1000.00'), { kind: 'possible_corporate_action', openPpm: 576000, lots: [['1', 600, 1200]] }],
    ['revision, far month only', day('PART', [['1', 600, 600], ['2', 600, 1200]], '505.00', '1000.00'), { kind: 'possible_corporate_action', openPpm: 505000, lots: [['2', 600, 1200]] }],
    ['revision, quiet open', day('QUIET', [['1', 600, 550], ['2', 600, 550]], '1001.00', '1000.00'), { kind: 'lot_revision', lots: [['1', 600, 550], ['2', 600, 550]], openPpm: 1001000 }],
    ['revision, mixed new lots', day('MIX', [['1', 600, 1200], ['2', 600, 900]], '990.00', '1000.00'), { kind: 'lot_revision', lots: [['1', 600, 1200], ['2', 600, 900]], openPpm: 990000 }],
    ['demerger: no lot change, 25% gap', day('DMG', [['1', 500, 500]], '750.00', '1000.00'), { kind: 'possible_corporate_action', openPpm: 750000 }],
    ['news gap up 21%', day('UP', [['1', 500, 500]], '1210.00', '1000.00'), { kind: 'possible_corporate_action', openPpm: 1210000 }],
    ['20% exactly is kept', day('TWENTY', [['1', 500, 500]], '800.00', '1000.00'), null],
    ['new contract only, quiet', day('NEW', [['1', undefined, 500]], '1000.00', '1000.00'), null],
  ];
  for (const [name, d, expected] of rows) {
    const got = detect(d);
    if (expected === null) assert.deepEqual(got, [], name);
    else assert.deepEqual(got, [{ symbol: d.cm[0].TckrSymb, date: '2026-12-04', ...expected, ...(expected.kind === 'split_or_bonus' && !expected.oldLot ? { oldLot: 600, newLot: 1200 } : {}) }], name);
  }
  assert.deepEqual(detect({ ...day('NOCM', [['1', 600, 1200]], '500.00', '1000.00'), cm: [] }), [], 'no CM row: no bar to judge');
});

test('CORP-3 back-adjustment: prices × f rounded half away to paise, volumes ÷ f, bars from the ex-date untouched', () => {
  const bars = [
    { sessionDate: '2026-11-27', open: '1863.30', high: '1869.40', low: '1813.90', close: '1813.90', volume: 1988572, revision: 1 },
    { sessionDate: '2026-11-30', open: '911.00', high: '950.50', low: '897.90', close: '950.50', volume: 5053512, revision: 1 },
  ];
  const out = backAdjust(bars, { date: '2026-11-30', factor: { num: 1, den: 2 } });
  assert.deepEqual(out[0], { sessionDate: '2026-11-27', open: '931.65', high: '934.70', low: '906.95', close: '906.95', volume: 3977144, revision: 1 });
  assert.equal(out[1], bars[1]);
  const [third] = backAdjust([{ sessionDate: '2026-01-02', open: '100.01', high: '100.5', low: '99.995', close: '100', volume: 1001 }], { date: '2026-01-05', factor: { num: 2, den: 3 } });
  assert.deepEqual(third, { sessionDate: '2026-01-02', open: '66.67', high: '67.00', low: '66.663', close: '66.67', volume: 1502 });
});

test('CORP-4 a possible corporate action makes the stock unavailable while the scan\'s 41-session window spans it', () => {
  const sessions = weekdaySessions('2026-08-03', '2026-12-04');
  const D = '2026-12-04';
  const pD = sessions.indexOf(D);
  const zone = NSE_RULE_SET.constants['zone-daily-1'];
  const on = (date) => unavailableOn({ sessions, D, actionDates: [date], zone });
  assert.equal(zone.zoneLifeSessions + zone.baselineSpanMax, 40);
  assert.deepEqual([on(sessions[pD - 40]), on(sessions[pD - 39]), on(D), on('2026-12-07')], [false, true, true, false]);
  assert.equal(unavailableOn({ sessions, D, actionDates: [], zone }), false);
});
