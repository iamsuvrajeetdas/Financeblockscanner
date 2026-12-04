import './_support/no-network.js';
// adapters/nse/universe.js: the NSE chain's universe from the listed stock futures of the day's F&O file (R2-24, T1
// coupling 2). Real rows of 3 Dec 2026: TECHM's three contracts, PRESTIGE's 27 Feb contract with no trade, and an
// index future.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NSE_UNIVERSE_FORMAT, NSE_UNIVERSE_RULE, buildNseUniverse, canonicalNseUniverseJson, parseNseUniverse } from '../adapters/nse/universe.js';
import { foFile, sealNse } from './_support/nse-universe.js';

const HEADER = 'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4'.split(',');
const rec = (line) => Object.fromEntries(line.split(',').map((v, i) => [HEADER[i], v]));
const ROWS = [
  '2026-12-03,2026-12-03,FO,NSE,STF,67722,,TECHM,,2027-02-23,2027-02-23,,,TECHM27FEBFUT,923.60,923.60,904.50,915.00,915.00,916.70,896.00,915.00,144000,-2400,25,27369060.00,25,F1,1200,,,,,',
  '2026-12-03,2026-12-03,FO,NSE,IDF,67070,,BANKNIFTY,,2027-02-23,2027-02-23,,,BANKNIFTY27FEBFUT,64997.80,65022.20,64050.00,64383.00,64355.00,64684.20,63275.70,64383.00,37050,6780,634,1226899740.00,495,F1,30,,,,,',
  '2026-12-03,2026-12-03,FO,NSE,STF,59133,,TECHM,,2026-12-29,2026-12-29,,,TECHM26DECFUT,917.80,917.80,892.50,902.90,902.50,909.95,896.00,902.90,30837600,168000,2141,2313495300.00,1846,F1,1200,,,,,',
  '2026-12-03,2026-12-03,FO,NSE,STF,67651,,PRESTIGE,,2027-02-23,2027-02-23,,,PRESTIGE27FEBFUT,0.00,0.00,0.00,1797.90,1797.90,1797.90,1774.95,1798.03,11700,0,0,0.00,0,F1,450,,,,,',
  '2026-12-03,2026-12-03,FO,NSE,STF,55152,,TECHM,,2027-01-25,2027-01-25,,,TECHM27JANFUT,916.10,916.10,898.00,909.15,908.90,915.95,896.00,909.15,616800,48000,125,135720000.00,118,F1,1200,,,,,',
].map(rec);
const DRAFT = buildNseUniverse({ fo: foFile('2026-12-03', ROWS), builtAt: '2026-12-03T14:00:00.000Z' });

test('NSE-8 members are the listed stock-futures underlyings: a stock whose only contract had no trade stays in, index futures are out', () => {
  assert.deepEqual([DRAFT.format, DRAFT.rule, DRAFT.id, DRAFT.availableAt], [NSE_UNIVERSE_FORMAT, NSE_UNIVERSE_RULE, 'universe-2026-12-03', '2026-12-03T13:00:00.000Z']);
  assert.deepEqual(DRAFT.counts, { foRows: 5, stockFutureRows: 4, zeroVolumeContracts: 1, members: 2 });
  assert.deepEqual(DRAFT.members, [
    { symbol: 'PRESTIGE', series: 'EQ', futures: [{ id: '67651', name: 'PRESTIGE27FEBFUT', expiry: '2027-02-23', lotSize: 450, volume: 0 }], nearMonth: 'PRESTIGE27FEBFUT' },
    { symbol: 'TECHM', series: 'EQ', futures: [
      { id: '59133', name: 'TECHM26DECFUT', expiry: '2026-12-29', lotSize: 1200, volume: 2141 },
      { id: '55152', name: 'TECHM27JANFUT', expiry: '2027-01-25', lotSize: 1200, volume: 125 },
      { id: '67722', name: 'TECHM27FEBFUT', expiry: '2027-02-23', lotSize: 1200, volume: 25 },
    ], nearMonth: 'TECHM26DECFUT' },
  ]);
});

test('NSE-9 a sealed universe parses back whole; the hash covers members and the file, not the build time', () => {
  const sealed = sealNse(DRAFT);
  const parsed = parseNseUniverse(JSON.stringify(sealed));
  assert.deepEqual(parsed, sealed);
  assert.ok(Object.isFrozen(parsed.members[1].futures[0]));
  assert.equal(canonicalNseUniverseJson({ ...sealed, builtAt: '2026-12-04T00:00:00.000Z' }), canonicalNseUniverseJson(sealed));
  assert.notEqual(canonicalNseUniverseJson({ ...sealed, members: sealed.members.slice(1) }), canonicalNseUniverseJson(sealed));
});

test('NSE-10 refusals: a Kite snapshot, an unknown key, an expired contract, counts that differ, a build before retrieval', () => {
  const sealed = sealNse(DRAFT);
  const refuses = (doc, re) => assert.throws(() => parseNseUniverse(doc), re);
  refuses({ format: 'market-xray.universe' }, /not an NSE universe/);
  refuses({ ...sealed, extra: 1 }, /unknown key/);
  const expired = structuredClone(sealed);
  expired.members[1].futures[0].expiry = '2026-11-24';
  refuses(expired, /expired before 2026-12-03/);
  refuses({ ...sealed, counts: { ...sealed.counts, members: 3 } }, /counts differ/);
  refuses({ ...sealed, builtAt: '2026-12-03T12:00:00.000Z' }, /built before its file was retrieved/);
  refuses({ ...sealed, members: [] }, /no members/);
});
