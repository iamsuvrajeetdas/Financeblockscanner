// The daily job's test world (test/daily-job.test.js, test/daily-e2e.test.js): a local NSE store with synthetic bars
// through 12 Oct 2026, the NSE files of a day, a fake archive, fake Telegram and watchdog, and NSE's zip format.
import { deflateRawSync } from 'node:zlib';
import { NSE_RULE_SET } from '../../src/rule-sets.js';
import { makeLocalStore } from '../../adapters/storage/local-store.js';
import { barsFingerprint } from '../../adapters/kite/daily-bars.js';
import { ruleSetIdentity } from '../../jobs/scan.js';
import { MEMBERS, SESSIONS, memberRows } from './fake-kite.js';
import { testTempDir } from './no-network.js';
import { foFile, nseUniverseRow, stfRecords } from './nse-universe.js';

const RUN = '00000000-0000-4000-8000-000000000001';
export const SYMBOLS = MEMBERS.map((m) => m.symbol).sort();
/** NSE_RULE_SET frozen before the test days, so the scan seals. */
export const FROZEN = Object.freeze({ ...NSE_RULE_SET, frozenAt: '2026-10-01T00:00:00+05:30', constantsHash: ruleSetIdentity(NSE_RULE_SET).constantsHash });
export const ENV = Object.freeze({ TELEGRAM_BOT_TOKEN: '123456:AbC-dEf_ghIJklmnOPQ', TELEGRAM_CHAT_ID: '987654321', HEALTHCHECK_PING_URL: 'https://hc-ping.com/1f2e3d4c-0000-4000-8000-123456789abc' });

/** Fake NSE archive: the files given, by '<kind> <date>'; every other file is absent. */
export function fakeArchive(files) {
  const calls = [];
  return { calls, fetchDay: async (kind, date) => { calls.push(`${kind} ${date}`); return files[`${kind} ${date}`] ?? { status: 'absent', kind, date, url: 'x' }; } };
}

/** Fake Telegram and watchdog: every request answers 200. */
export function fakeHttp() {
  const calls = [];
  return { calls, fetchImpl: async (url, init) => { calls.push({ url, body: init.body === undefined ? null : JSON.parse(init.body) }); return { status: 200, json: async () => ({ ok: true }) }; } };
}

/** A local NSE store with the 12 Oct universe and every member's bars through 12 Oct. */
export async function seeded(clock) {
  const store = makeLocalStore({ dir: testTempDir('daily-'), chain: 'nse', now: clock.now });
  await store.putUniverseSnapshot(nseUniverseRow('2026-10-12', SYMBOLS));
  const fetchedAt = '2026-10-12T19:40:00+05:30';
  for (const [k, m] of MEMBERS.entries()) {
    const bars = memberRows(k, SESSIONS.filter((d) => d >= '2023-10-12' && d <= '2026-10-12')).map((r) => ({ sessionDate: r.date, open: r.open, high: r.high, low: r.low,
      close: r.close, volume: r.volume, closeCheck: 'unchecked', missingInSourceSince: null, revision: 1, firstRetrievedAt: fetchedAt, retrievedAt: fetchedAt, runId: RUN,
      provenance: 'synthetic' }));
    await store.replaceSeries({ bars, state: { instrumentKey: `NSE:EQ:${m.symbol}:EQ`, symbol: m.symbol, instrumentToken: m.token, currentVersion: 1,
      fingerprint: barsFingerprint(bars), firstSession: bars[0].sessionDate, lastSession: '2026-10-12', fetchedThrough: '2026-10-12', fetchedAt, lastRunId: RUN,
      lastOutcome: 'ok', provenance: 'synthetic' } });
  }
  return store;
}

/** The F&O and CM files of 13 Oct: each member repeats its 12 Oct bar, unless `over` gives its row; `lots` changes lot sizes. */
export async function files13(store, { over = {}, lots = {} } = {}) {
  const date = '2026-10-13';
  const fo = foFile(date, stfRecords(date, SYMBOLS).map((r) => ({ ...r, TradDt: date, NewBrdLotQty: lots[r.TckrSymb] ?? r.NewBrdLotQty })), '2026-10-13T13:30:00.000Z');
  const records = [];
  for (const m of MEMBERS) {
    const last = (await store.getBars({ instrumentKey: `NSE:EQ:${m.symbol}:EQ`, include: 'all' })).bars.find((b) => b.sessionDate === '2026-10-12');
    const row = { open: last.open, high: last.high, low: last.low, close: last.close, volume: last.volume, ...over[m.symbol] };
    records.push({ TradDt: date, FinInstrmId: String(m.token), ISIN: 'INE000000000', TckrSymb: m.symbol, SctySrs: 'EQ', OpnPric: row.open, HghPric: row.high, LwPric: row.low,
      ClsPric: row.close, LastPric: row.close, PrvsClsgPric: last.close, TtlTradgVol: String(row.volume) });
  }
  const cm = { status: 'ok', kind: 'cm', date, url: 'https://nsearchives.nseindia.com/content/cm/test.csv.zip', retrievedAt: '2026-10-13T13:31:00.000Z', lastModified: null,
    sha256: 'c'.repeat(64), records };
  return { [`fo ${date}`]: fo, [`cm ${date}`]: cm };
}

/** One day's F&O and CM files for `symbols`, every price `close`. */
export function dayFiles(date, symbols, close = '100.00') {
  const fo = foFile(date, stfRecords(date, symbols), `${date}T13:30:00.000Z`);
  const records = symbols.map((s, i) => ({ TradDt: date, FinInstrmId: String(1000 + i), ISIN: 'INE000000000', TckrSymb: s, SctySrs: 'EQ', OpnPric: close, HghPric: close,
    LwPric: close, ClsPric: close, LastPric: close, PrvsClsgPric: close, TtlTradgVol: '5000' }));
  return { [`fo ${date}`]: fo, [`cm ${date}`]: { status: 'ok', kind: 'cm', date, url: 'x', retrievedAt: `${date}T13:31:00.000Z`, lastModified: null, sha256: 'c'.repeat(64), records } };
}

/** A one-entry zip archive, deflated (method 8) or stored (method 0). */
export function zip(text, { method = 8, name = 'f.csv' } = {}) {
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
