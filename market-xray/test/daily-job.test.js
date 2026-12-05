import './_support/no-network.js';
// jobs/daily.js (eng review A1, A3, Q3, O5; D2, D9, D18): the --due table on a fake clock, the holiday file, and the
// steps end to end on a local NSE store with a fake NSE archive, fake Telegram and a fake watchdog. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NSE_RULE_SET } from '../src/rule-sets.js';
import { makeLocalStore } from '../adapters/storage/local-store.js';
import { makeSupabaseStore } from '../adapters/storage/supabase-store.js';
import { barsFingerprint } from '../adapters/kite/daily-bars.js';
import { TELEGRAM_API } from '../adapters/notify.js';
import { isAdapterError } from '../adapters/errors.js';
import { ruleSetIdentity } from '../jobs/scan.js';
import { cutoffFor, dueSteps, loadHolidays, main, parseDailyArgs, tradingDays } from '../jobs/daily.js';
import { MEMBERS, SESSIONS, memberRows, makeClock } from './_support/fake-kite.js';
import { testTempDir } from './_support/no-network.js';
import { foFile, nseUniverseRow, stfRecords } from './_support/nse-universe.js';

const RUN = '00000000-0000-4000-8000-000000000001';
const SYMBOLS = MEMBERS.map((m) => m.symbol).sort();
const FROZEN = Object.freeze({ ...NSE_RULE_SET, frozenAt: '2026-10-01T00:00:00+05:30', constantsHash: ruleSetIdentity(NSE_RULE_SET).constantsHash });
const ENV = Object.freeze({ TELEGRAM_BOT_TOKEN: '123456:AbC-dEf_ghIJklmnOPQ', TELEGRAM_CHAT_ID: '987654321', HEALTHCHECK_PING_URL: 'https://hc-ping.com/1f2e3d4c-0000-4000-8000-123456789abc' });
const DAYS_2026 = tradingDays(new Map([[2025, null], [2026, loadHolidays(2026)], [2027, null]]));
const at = (iso) => Date.parse(iso);
const steps = (list) => list.map((s) => `${s.job} ${s.day} ${s.step}`);

test('DAILY-1 the --due table: each slot, a late run, a weekend, a holiday, Muhurat, done steps skipped, no holiday list', () => {
  const due = (iso, done = [], days = DAYS_2026) => steps(dueSteps({ nowMs: at(iso), days, done: new Set(done) }));
  const beat = (day) => `heartbeat ${day} beat`;
  // Thursday 3 Dec: the evening seal attempts target today; the card of Wednesday is already posted.
  const thu = [beat('2026-12-03'), 'daily 2026-12-02 card'];
  assert.deepEqual(due('2026-12-03T19:37:00+05:30', thu), ['daily 2026-12-03 fetch', 'daily 2026-12-03 seal']);
  assert.deepEqual(due('2026-12-03T19:29:00+05:30', thu), [], 'before 19:30 the target is Wednesday, past its cutoff');
  assert.deepEqual(due('2026-12-03T21:37:00+05:30', [...thu, 'daily 2026-12-03 fetch']), ['daily 2026-12-03 seal']);
  // Friday morning: a new calendar day's heartbeat, the last two attempts, then the card at 08:50.
  assert.deepEqual(due('2026-12-04T06:37:00+05:30'), [beat('2026-12-04'), 'daily 2026-12-03 fetch', 'daily 2026-12-03 seal']);
  assert.deepEqual(due('2026-12-04T08:07:00+05:30', [beat('2026-12-04'), 'daily 2026-12-03 fetch', 'daily 2026-12-03 seal']), []);
  assert.deepEqual(due('2026-12-04T08:50:00+05:30', [beat('2026-12-04')]), ['daily 2026-12-03 card'], 'no seal after the 08:45 cutoff');
  assert.deepEqual(due('2026-12-04T08:57:00+05:30', [beat('2026-12-04')]), ['daily 2026-12-03 card'], 'a late run posts the card, which says what is not sealed');
  // Saturday: Friday can still be sealed until Monday 08:45; from 08:50 'no-session' pings.
  assert.deepEqual(due('2026-12-05T08:50:00+05:30'), [beat('2026-12-05'), 'daily 2026-12-04 fetch', 'daily 2026-12-04 seal', 'daily 2026-12-05 no-session']);
  assert.deepEqual(due('2026-12-06T19:37:00+05:30', [beat('2026-12-06'), 'daily 2026-12-04 fetch', 'daily 2026-12-04 seal', 'daily 2026-12-06 no-session']), []);
  // Tuesday 10 Nov is a listed holiday: Monday's cutoff moves to Wednesday, whose card is Monday's.
  assert.deepEqual(due('2026-11-10T08:50:00+05:30', [beat('2026-11-10'), 'daily 2026-11-09 fetch', 'daily 2026-11-09 seal']), ['daily 2026-11-10 no-session']);
  assert.equal(cutoffFor(DAYS_2026, '2026-11-09'), '2026-11-11T03:15:00.000Z');
  assert.deepEqual(due('2026-11-11T08:50:00+05:30', [beat('2026-11-11')]), ['daily 2026-11-09 card']);
  // Muhurat, Sunday 8 Nov: the evening fetch stores the files; no seal of that day is ever due (Q3).
  const sun = [beat('2026-11-08'), 'daily 2026-11-06 fetch', 'daily 2026-11-06 seal', 'daily 2026-11-08 no-session'];
  assert.deepEqual(due('2026-11-08T19:37:00+05:30', sun), ['daily 2026-11-08 fetch']);
  assert.deepEqual(due('2026-11-08T19:37:00+05:30', [...sun, 'daily 2026-11-08 fetch']), []);
  // Without a list (D2) 25 Dec reads as a session: Thursday's cutoff is Friday, not Monday.
  const unlisted = tradingDays(new Map([[2026, null]]));
  assert.equal(cutoffFor(unlisted, '2026-12-24'), '2026-12-25T03:15:00.000Z');
  assert.equal(cutoffFor(DAYS_2026, '2026-12-24'), '2026-12-28T03:15:00.000Z');
});

test('DAILY-2 the 2026 holiday file: 15 weekday holidays and the Muhurat session; a missing year is null; a wrong file is refused', () => {
  const list = loadHolidays(2026);
  assert.equal(list.holidays.size, 15);
  for (const d of list.holidays.keys()) assert.ok(DAYS_2026.prev(DAYS_2026.next(d)) !== d && !DAYS_2026.isSession(d), d);
  assert.deepEqual([...list.special], [['2026-11-08', 'Muhurat trading']]);
  assert.equal(loadHolidays(2031), null);
  const dir = testTempDir('holidays-');
  writeFileSync(join(dir, 'nse-2027.json'), JSON.stringify({ exchange: 'NSE', year: 2027, holidays: [{ date: '2026-12-25', name: 'Christmas' }] }));
  assert.throws(() => loadHolidays(2027, dir), /not a named 2027 date/);
  assert.throws(() => parseDailyArgs(['--due', '--step', 'seal']), (e) => isAdapterError(e, 'config_invalid'));
  assert.throws(() => parseDailyArgs(['--step', 'seal']), /--step needs --day/);
  assert.deepEqual(parseDailyArgs(['--store', 'local', '--step', 'card', '--day', '2026-12-03']), { store: 'local', due: false, step: 'card', day: '2026-12-03' });
});

/** Fake NSE archive: the files given, by '<kind> <date>'; every other file is absent. */
function fakeArchive(files) {
  const calls = [];
  return { calls, fetchDay: async (kind, date) => { calls.push(`${kind} ${date}`); return files[`${kind} ${date}`] ?? { status: 'absent', kind, date, url: 'x' }; } };
}

/** Fake Telegram and watchdog: every request answers 200. */
function fakeHttp() {
  const calls = [];
  return { calls, fetchImpl: async (url, init) => { calls.push({ url, body: init.body === undefined ? null : JSON.parse(init.body) }); return { status: 200, json: async () => ({ ok: true }) }; } };
}

/** A local NSE store with the 12 Oct universe and every member's bars through 12 Oct. */
async function seeded(clock) {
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
async function files13(store, { over = {}, lots = {} } = {}) {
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

test('DAILY-3 a day end to end: fetch and seal at 19:37 with the expected D and cutoff, nothing twice, the card at 08:50, a Saturday pings only', async () => {
  const clock = makeClock('2026-10-13T19:37:00+05:30');
  const store = await seeded(clock);
  await store.putJobStep({ job: 'daily', day: '2026-10-12', step: 'card', detail: {} });
  const archive = fakeArchive(await files13(store));
  const http = fakeHttp();
  const lines = [];
  const run = () => main({ argv: ['--due'], env: ENV, print: (l) => lines.push(l), now: clock.now, store, ruleSet: FROZEN, archive, fetchImpl: http.fetchImpl });

  const evening = await run();
  assert.equal(evening.ok, true, lines.join('\n'));
  assert.deepEqual(evening.results.map((r) => `${r.step} ${r.day} ${r.status}`), ['beat 2026-10-13 done', 'fetch 2026-10-13 done', 'seal 2026-10-13 done']);
  const [seal] = await store.getSeals({ ruleSetId: ruleSetIdentity(FROZEN).ruleSetId });
  assert.deepEqual([seal.dataDate, seal.cutoffAt], ['2026-10-13', '2026-10-14T03:15:00.000Z']);
  assert.equal(JSON.parse(seal.sealJson).universeDate, '2026-10-13', 'the day\'s own NSE universe');
  const [fetched] = await store.getJobSteps({ job: 'daily', step: 'fetch' });
  assert.deepEqual(fetched.detail, { members: 4, bars: 4, splits: [], possible: [], revisions: 0 });
  assert.equal(http.calls.length, 0, 'no message in the evening');

  clock.set('2026-10-13T21:37:00+05:30');
  assert.deepEqual((await run()).results, [], 'every step is recorded, so the 21:37 run does nothing');
  assert.equal(archive.calls.length, 2, 'the files were read once');

  clock.set('2026-10-14T08:50:00+05:30');
  const morning = await run();
  assert.deepEqual(morning.results.map((r) => `${r.step} ${r.day} ${r.status}`), ['beat 2026-10-14 done', 'card 2026-10-13 done']);
  assert.deepEqual(http.calls.map((c) => c.url), [`${TELEGRAM_API}/bot${ENV.TELEGRAM_BOT_TOKEN}/sendMessage`, ENV.HEALTHCHECK_PING_URL]);
  assert.match(http.calls[0].body.text, /^Market X-Ray · data day 13 Oct 2026\nPrivate, for education only\. Not advice\.\n\nBuying/);
  assert.match(http.calls[0].body.text, /Settled 13 Oct 2026\nScanner: no call closed\nCoin: no call closed$/);

  clock.set('2026-10-17T08:50:00+05:30');
  http.calls.length = 0;
  const saturday = await run();
  assert.equal(saturday.ok, true);
  assert.deepEqual(saturday.results.map((r) => `${r.step} ${r.day} ${r.status}`),
    ['beat 2026-10-17 done', 'fetch 2026-10-16 waiting', 'seal 2026-10-16 waiting', 'no-session 2026-10-17 done']);
  assert.deepEqual(http.calls.map((c) => c.url), [ENV.HEALTHCHECK_PING_URL]);
  assert.deepEqual((await store.getJobSteps({ job: 'daily', day: '2026-10-17' }))[0].detail, { reason: 'weekend' });
});

test('DAILY-4 a split restates the stock\'s bars; a gap is kept as a possible corporate action and leaves the stock out of the seal', async () => {
  const clock = makeClock('2026-10-13T19:37:00+05:30');
  const store = await seeded(clock);
  await store.putJobStep({ job: 'daily', day: '2026-10-12', step: 'card', detail: {} });
  const before = (await store.getBars({ instrumentKey: 'NSE:EQ:SYNA:EQ', include: 'all' })).bars.find((b) => b.sessionDate === '2026-10-12');
  const gapOpen = (Number((await store.getBars({ instrumentKey: 'NSE:EQ:SYNM:EQ', include: 'all' })).bars.at(-1).close) * 1.3).toFixed(2);
  const archive = fakeArchive(await files13(store, { lots: { SYNA: '1000' },
    over: { SYNA: { open: '443.00', high: '446.00', low: '440.00', close: '444.00' }, SYNM: { open: gapOpen, high: gapOpen, low: gapOpen, close: gapOpen } } }));
  const lines = [];
  const r = await main({ argv: ['--due'], env: ENV, print: (l) => lines.push(l), now: clock.now, store, ruleSet: FROZEN, archive, fetchImpl: fakeHttp().fetchImpl });
  assert.equal(r.ok, true, lines.join('\n'));
  const syna = await store.getBars({ instrumentKey: 'NSE:EQ:SYNA:EQ', include: 'all' });
  assert.deepEqual([syna.state.currentVersion, syna.state.lastOutcome], [2, 'restated']);
  const restated = syna.bars.find((b) => b.sessionDate === '2026-10-12');
  assert.deepEqual([restated.close, restated.volume], ['443.00', before.volume * 2], '886.00 × 1/2, volume × 2');
  const [fetched] = await store.getJobSteps({ job: 'daily', step: 'fetch' });
  assert.deepEqual([fetched.detail.splits, fetched.detail.possible], [['SYNA 1/2'], ['SYNM']]);
  const seal = JSON.parse((await store.getSeals({ ruleSetId: ruleSetIdentity(FROZEN).ruleSetId }))[0].sealJson);
  assert.deepEqual(seal.reasons.SYNM, { buying: { reason: 'corporate_action' }, selling: { reason: 'corporate_action' } });
  assert.notEqual(seal.reasons.SYNA.buying.reason, 'corporate_action', 'a split is adjusted, not left out');
});

test('DAILY-5 a missing file waits; an expected-D mismatch alerts and seals nothing; a missed cutoff fails; the card says what is not sealed', async () => {
  const clock = makeClock('2026-10-13T21:00:00+05:30');
  const store = await seeded(clock);
  const http = fakeHttp();
  const lines = [];
  const run = (argv) => main({ argv, env: ENV, print: (l) => lines.push(l), now: clock.now, store, ruleSet: FROZEN, archive: fakeArchive({}), fetchImpl: http.fetchImpl });

  const waiting = await run(['--step', 'fetch', '--day', '2026-10-13']);
  assert.deepEqual([waiting.ok, waiting.results[0].status], [true, 'waiting'], 'not yet published is not a failure');
  // The scan finds 12 Oct, not the expected 13 Oct (D18): an alert, no seal, the step stays open.
  const mismatch = await run(['--step', 'seal', '--day', '2026-10-13']);
  assert.deepEqual([mismatch.ok, mismatch.results[0].status], [false, 'failed']);
  assert.match(http.calls[0].body.text, /data day 13 Oct 2026 was expected, but the stored bars give 12 Oct 2026\. Nothing is sealed\./);
  assert.deepEqual(await store.getSeals({ ruleSetId: ruleSetIdentity(FROZEN).ruleSetId }), []);
  assert.deepEqual(await store.getJobSteps({ job: 'daily' }), []);

  clock.set('2026-10-13T08:46:00+05:30');
  const late = await run(['--step', 'seal', '--day', '2026-10-12']);
  assert.equal(late.results[0].status, 'failed');
  assert.match(lines.join('\n'), /2026-10-12 seal: failed · storage: Data day 2026-10-12 missed the cutoff/);

  clock.set('2026-10-13T08:50:00+05:30');
  http.calls.length = 0;
  const card = await run(['--due']);
  assert.ok(card.results.some((r) => r.step === 'card' && r.day === '2026-10-12' && r.status === 'done'));
  assert.equal(http.calls[0].body.text, 'Market X-Ray · data day 12 Oct 2026\nData day 12 Oct 2026 not sealed: no NSE file.');
  assert.equal(http.calls[1].url, ENV.HEALTHCHECK_PING_URL);
});

test('DAILY-6 Muhurat: a file on a listed special session is stored and nothing is sealed or alerted; no holiday list words the card (D2)', async () => {
  const clock = makeClock('2026-11-08T19:37:00+05:30');
  const store = makeLocalStore({ dir: testTempDir('muhurat-'), chain: 'nse', now: clock.now });
  for (const [day, step] of [['2026-11-06', 'fetch'], ['2026-11-06', 'seal'], ['2026-11-08', 'no-session']]) await store.putJobStep({ job: 'daily', day, step, detail: {} });
  const date = '2026-11-08';
  const cm = { status: 'ok', kind: 'cm', date, url: 'x', retrievedAt: '2026-11-08T14:00:00.000Z', lastModified: null, sha256: 'c'.repeat(64),
    records: [{ TradDt: date, FinInstrmId: '900001', ISIN: 'INE000000000', TckrSymb: 'SYNA', SctySrs: 'EQ', OpnPric: '900.00', HghPric: '901.00', LwPric: '899.00',
      ClsPric: '900.50', LastPric: '900.50', PrvsClsgPric: '899.00', TtlTradgVol: '1000' }] };
  const archive = fakeArchive({ [`fo ${date}`]: foFile(date, stfRecords(date, ['SYNA']), '2026-11-08T14:00:00.000Z'), [`cm ${date}`]: cm });
  const http = fakeHttp();
  const r = await main({ argv: ['--due'], env: ENV, print: () => {}, now: clock.now, store, ruleSet: FROZEN, archive, fetchImpl: http.fetchImpl });
  assert.deepEqual(r.results.map((x) => `${x.step} ${x.day} ${x.status}`), ['beat 2026-11-08 done', 'fetch 2026-11-08 done']);
  assert.deepEqual((await store.getBars({ instrumentKey: 'NSE:EQ:SYNA:EQ', include: 'all' })).bars.map((b) => b.sessionDate), ['2026-11-08']);
  assert.equal(http.calls.length, 0, 'no alert');
  assert.deepEqual(await store.getSeals({ ruleSetId: ruleSetIdentity(FROZEN).ruleSetId }), []);

  const dir = testTempDir('no-list-');
  mkdirSync(join(dir, 'empty'));
  clock.set('2026-11-09T08:50:00+05:30');
  const lines = [];
  await main({ argv: ['--step', 'card', '--day', '2026-11-06'], env: ENV, print: (l) => lines.push(l), now: clock.now, store, ruleSet: FROZEN, archive, fetchImpl: http.fetchImpl,
    holidaysDir: join(dir, 'empty') });
  assert.match(lines[0], /No NSE holiday list for 2026/);
  assert.match(http.calls[0].body.text, /\n\nNo NSE holiday list for 2026: every weekday is read as a session\. Type holidays\/nse-2026\.json\.$/);
});

test('DAILY-7 job steps: write-once in both stores, NSE chain only, detail at most 4,096 bytes', async () => {
  const clock = makeClock('2026-10-13T19:37:00+05:30');
  const nse = makeLocalStore({ dir: testTempDir('steps-'), chain: 'nse', now: clock.now });
  await nse.putJobStep({ job: 'daily', day: '2026-10-13', step: 'fetch', detail: { bars: 4 } });
  await assert.rejects(nse.putJobStep({ job: 'daily', day: '2026-10-13', step: 'fetch', detail: {} }), (e) => isAdapterError(e, 'already_sealed'));
  await nse.putJobStep({ job: 'heartbeat', day: '2026-10-13', step: 'beat', detail: {} });
  const [step] = await nse.getJobSteps({ job: 'daily', day: '2026-10-13' });
  assert.deepEqual([step.step, step.detail, step.doneAt], ['fetch', { bars: 4 }, '2026-10-13T14:07:00.000Z']);
  assert.deepEqual((await nse.getJobSteps({ job: 'heartbeat' })).map((s) => s.day), ['2026-10-13']);
  await assert.rejects(nse.putJobStep({ job: 'daily', day: '2026-10-14', step: 'fetch', detail: { x: 'y'.repeat(4096) } }), /4096|4,096/);
  await assert.rejects(nse.putJobStep({ job: 'weekly', day: '2026-10-14', step: 'fetch', detail: {} }));
  await assert.rejects(nse.putJobStep({ job: 'daily', day: '2026-10-14', step: 'Fetch', detail: {} }));
  await assert.rejects(makeLocalStore({ dir: testTempDir('kite-'), now: clock.now }).putJobStep({ job: 'daily', day: '2026-10-13', step: 'fetch', detail: {} }), /NSE chain only/);

  const inserted = [];
  const client = {
    host: 'example.supabase.co',
    selectAll: async (table) => (table === 'job_steps' ? [{ job: 'daily', day: '2026-10-13', step: 'seal', done_at: '2026-10-13T14:07:00+00:00', detail: {} }] : []),
    insert: async (table, rows) => {
      inserted.push({ table, rows });
      const { AdapterError } = await import('../adapters/errors.js');
      throw new AdapterError({ code: 'http_error', area: 'Supabase POST job_steps', status: 409, pgCode: '23505', problem: 'duplicate key' });
    },
  };
  const supa = makeSupabaseStore({ client, chain: 'nse' });
  await assert.rejects(supa.putJobStep({ job: 'daily', day: '2026-10-13', step: 'seal', detail: {} }), (e) => isAdapterError(e, 'already_sealed'));
  assert.deepEqual(inserted[0], { table: 'job_steps', rows: [{ job: 'daily', day: '2026-10-13', step: 'seal', detail: {} }] });
  await assert.rejects(makeSupabaseStore({ client, chain: 'kite' }).putJobStep({ job: 'daily', day: '2026-10-13', step: 'seal', detail: {} }), /NSE chain only/);
});

test('DAILY-8 the workflow: the five IST slots every day, --due on the NSE store, one run at a time, read-only, secrets only as step env', () => {
  const text = readFileSync(new URL('../../.github/workflows/daily.yml', import.meta.url), 'utf8');
  const slots = [...text.matchAll(/^\s+- cron: '(\d+) (\d+) \* \* \*'/gm)].map(([, m, h]) => {
    const ist = (Number(h) * 60 + Number(m) + 330) % 1440;
    return `${String(Math.floor(ist / 60)).padStart(2, '0')}:${String(ist % 60).padStart(2, '0')}`;
  });
  assert.deepEqual(slots, ['19:37', '21:37', '06:37', '08:07', '08:50'], 'D8 times, every calendar day for the heartbeat');
  // What each slot does on a Thursday with nothing yet done that day, from the job's own table.
  const thu = (hm) => steps(dueSteps({ nowMs: at(`2026-12-03T${hm}:00+05:30`), days: DAYS_2026, done: new Set(['heartbeat 2026-12-03 beat', 'daily 2026-12-02 card']) }));
  assert.deepEqual(thu('19:37'), ['daily 2026-12-03 fetch', 'daily 2026-12-03 seal']);
  assert.deepEqual(steps(dueSteps({ nowMs: at('2026-12-04T08:07:00+05:30'), days: DAYS_2026, done: new Set(['heartbeat 2026-12-04 beat']) })),
    ['daily 2026-12-03 fetch', 'daily 2026-12-03 seal'], 'the last slot is before the 08:45 cutoff');
  assert.deepEqual(steps(dueSteps({ nowMs: at('2026-12-04T08:50:00+05:30'), days: DAYS_2026, done: new Set(['heartbeat 2026-12-04 beat']) })), ['daily 2026-12-03 card']);
  assert.match(text, /^\s+workflow_dispatch:$/m);
  assert.match(text, /^concurrency:\n\s+group: market-xray-daily\n\s+cancel-in-progress: false$/m);
  assert.match(text, /^permissions:\n\s+contents: read$/m);
  assert.match(text, /^\s+run: node jobs\/daily\.js --due --store supabase$/m);
  assert.match(text, /persist-credentials: false/);
  for (const line of text.split('\n').filter((l) => l.includes('secrets.'))) assert.match(line, /^\s+[A-Z_]+: \$\{\{ secrets\.[A-Z_]+ \}\}$/, line);
  for (const uses of text.match(/uses: \S+/g)) assert.match(uses, /@[0-9a-f]{40}$/, `${uses} is pinned to a commit`);
});
