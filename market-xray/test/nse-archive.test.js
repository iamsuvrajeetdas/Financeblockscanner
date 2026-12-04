import './_support/no-network.js';
// adapters/nse/archive.js: the honest NSE archive client (eng review D5, D12, Q4). Fake fetch only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { ARCHIVE_HOST, COLUMNS, PAUSE_MS, USER_AGENT, fileUrl, makeArchive, parseDayFile, readZipEntry } from '../adapters/nse/archive.js';
import { COLUMNS as PROBE_COLUMNS } from '../probe/map.js';
import { isAdapterError } from '../adapters/errors.js';

// Real rows of 3 Dec 2026 (PROBE_1B.md, T0).
const HEADER = 'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4';
const CM_ROW = '2026-12-03,2026-12-03,CM,NSE,STK,13538,INE669C01036,TECHM,EQ,,,,,TECH MAHINDRA LIMITED,911.00,914.30,886.50,896.00,896.00,906.50,,896.00,,,3686659,3302817770.05,96784,F1,1,,,,,';
const FO_ROW = '2026-12-03,2026-12-03,FO,NSE,STF,59133,,TECHM,,2026-12-29,2026-12-29,,,TECHM26DECFUT,917.80,917.80,892.50,902.90,902.50,909.95,896.00,902.90,30837600,168000,2141,2313495300.00,1846,F1,1200,,,,,';
const CM = `${HEADER}\n${CM_ROW}\n`;

/** A one-entry zip archive, deflated (method 8) or stored (method 0). */
function zip(text, { method = 8, name = 'f.csv' } = {}) {
  const raw = Buffer.from(text);
  const data = method === 8 ? deflateRawSync(raw) : raw;
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(method, 10); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(0, 42);
  const cdAt = 30 + n.length + data.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(46 + n.length, 12); eocd.writeUInt32LE(cdAt, 16);
  return Buffer.concat([local, n, data, cd, n, eocd]);
}

const response = (status, body = Buffer.alloc(0), headers = {}) => ({
  status, headers: new Headers(headers), arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length),
});

function harness(replies) {
  const calls = [];
  const slept = [];
  let clock = Date.parse('2026-12-04T14:07:00Z');
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, at: clock });
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  const archive = makeArchive({ fetchImpl, now: () => clock, sleep: async (ms) => { slept.push(ms); clock += ms; } });
  return { archive, calls, slept, tick: (ms) => { clock += ms; } };
}

test('NSE-1 file URLs follow the archive layout read on 4 Dec 2026', () => {
  assert.equal(fileUrl('cm', '2026-12-03'), `${ARCHIVE_HOST}/content/cm/BhavCopy_NSE_CM_0_0_0_20261203_F_0000.csv.zip`);
  assert.equal(fileUrl('fo', '2026-11-08'), 'https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_20261108_F_0000.csv.zip');
  assert.throws(() => fileUrl('deals', '2026-12-03'), TypeError);
  assert.throws(() => fileUrl('cm', '03-12-2026'), TypeError);
});

test('NSE-2 honest client (D5): tool user agent only, no browser headers, one file at a time, at least the pause apart', async () => {
  const { archive, calls, slept, tick } = harness([response(200, zip(CM)), response(404), response(200, zip(CM.replaceAll('2026-12-03', '2026-12-02')))]);
  const first = await archive.fetchDay('cm', '2026-12-03');
  assert.equal(first.status, 'ok');
  assert.deepEqual(calls[0].init.headers, { 'User-Agent': USER_AGENT });
  assert.match(USER_AGENT, /^market-xray-eod\/1\.0 /);
  assert.doesNotMatch(JSON.stringify(calls[0].init), /Mozilla|Chrome|Cookie|Referer/i);
  tick(1000);
  assert.deepEqual(await archive.fetchDay('cm', '2026-12-04'), { status: 'absent', kind: 'cm', date: '2026-12-04', url: fileUrl('cm', '2026-12-04') });
  assert.deepEqual(slept, [PAUSE_MS - 1000], 'waits out the rest of the pause');
  tick(PAUSE_MS + 1);
  await archive.fetchDay('cm', '2026-12-02');
  assert.deepEqual(slept, [PAUSE_MS - 1000], 'no wait once the pause has passed');
  for (let i = 1; i < calls.length; i += 1) assert.ok(calls[i].at - calls[i - 1].at >= PAUSE_MS);
  await assert.rejects(Promise.all([archive.fetchDay('cm', '2026-12-01'), archive.fetchDay('cm', '2026-12-01')]), /one file at a time/);
});

test('NSE-3 a refusal or a reset stops with the exact status and no retry (D5)', async () => {
  for (const status of [403, 503, 429, 301]) {
    const { archive, calls } = harness([response(status)]);
    await assert.rejects(archive.fetchDay('fo', '2026-12-03'), (e) => isAdapterError(e, 'http_error') && e.status === status && /Do not retry/.test(e.message));
    assert.equal(calls.length, 1);
  }
  const { archive, calls } = harness([new Error('read ECONNRESET')]);
  await assert.rejects(archive.fetchDay('cm', '2026-12-03'), (e) => isAdapterError(e, 'network_error') && /ECONNRESET/.test(e.message));
  assert.equal(calls.length, 1);
});

test('NSE-4 an accepted file: rows, SHA-256 of the CSV, retrieval time; stored and deflated zips read alike', async () => {
  const { archive } = harness([response(200, zip(`${HEADER}\n${FO_ROW}\n`), { 'last-modified': 'Thu, 03 Dec 2026 13:10:00 GMT' })]);
  const fo = await archive.fetchDay('fo', '2026-12-03');
  assert.equal(fo.records.length, 1);
  assert.equal(fo.records[0].NewBrdLotQty, '1200');
  assert.equal(fo.retrievedAt, '2026-12-04T14:07:00.000Z');
  assert.equal(fo.lastModified, 'Thu, 03 Dec 2026 13:10:00 GMT');
  assert.match(fo.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(fo.unexpected, []);
  assert.equal(readZipEntry(zip(CM, { method: 0 })), CM);
  assert.equal(readZipEntry(zip(CM)), CM);
});

test('NSE-5 damaged zips are refused with nse_file_invalid', () => {
  const bad = (buf, re) => assert.throws(() => readZipEntry(buf), (e) => isAdapterError(e, 'nse_file_invalid') && re.test(e.message));
  bad(Buffer.from('<html>blocked</html>'), /not a zip/);
  const z = zip(CM);
  bad(z.subarray(0, z.length - 40), /not a zip|damaged|cut short/);
  const wrongSize = Buffer.from(zip(CM)); wrongSize.writeUInt32LE(5, wrongSize.length - 22 - 46 - 5 + 24); bad(wrongSize, /wrong size/);
  const twoFiles = Buffer.from(zip(CM)); twoFiles.writeUInt16LE(2, twoFiles.length - 22 + 10); bad(twoFiles, /holds 2 files/);
});

test('NSE-6 a file for another day is refused (Q4); a missing column is named (D12)', () => {
  assert.throws(() => parseDayFile('cm', CM, '2026-12-04'), (e) => isAdapterError(e, 'nse_file_invalid') && /asked for 2026-12-04 has TradDt 2026-12-03 on line 2/.test(e.message));
  const noLot = `${HEADER.replace(',NewBrdLotQty', '')}\n${FO_ROW.replace(',1200,', ',')}\n`;
  assert.throws(() => parseDayFile('fo', noLot, '2026-12-03'), (e) => isAdapterError(e, 'nse_file_invalid') && /lacks NewBrdLotQty/.test(e.message));
  assert.throws(() => parseDayFile('cm', `${HEADER}\n`, '2026-12-03'), /has no rows/);
  assert.deepEqual(parseDayFile('cm', `${HEADER},Extra\n${CM_ROW},x\n`, '2026-12-03').unexpected, ['Extra']);
});

test('NSE-7 the adapter owns the CM and F&O column sets; the probe imports them (D12)', () => {
  assert.equal(PROBE_COLUMNS.cm, COLUMNS.cm);
  assert.equal(PROBE_COLUMNS.fo, COLUMNS.fo);
  const header = HEADER.split(',');
  for (const kind of ['cm', 'fo']) {
    assert.deepEqual([...COLUMNS[kind].required, ...COLUMNS[kind].known].sort(), [...header].sort(), `${kind}: required + known is the real header`);
  }
  for (const c of ['OpnPric', 'HghPric', 'LwPric', 'PrvsClsgPric']) assert.ok(COLUMNS.cm.required.includes(c), `cm requires ${c}`);
  for (const c of ['NewBrdLotQty', 'FinInstrmNm', 'FinInstrmId']) assert.ok(COLUMNS.fo.required.includes(c), `fo requires ${c}`);
});
