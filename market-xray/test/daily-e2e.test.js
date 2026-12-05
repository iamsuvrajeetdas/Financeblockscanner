import './_support/no-network.js';
// The daily chain headless, end to end (eng review R9, D13; T11): a 127.0.0.1 server serves zipped NSE UDiFF files,
// Telegram and the watchdog; the real archive client reads them through jobs/daily.js --due into a local NSE store.
// Every URL the job asks for is sent to that server instead of its real host; nothing leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { ARCHIVE_HOST, COLUMNS, USER_AGENT, makeArchive } from '../adapters/nse/archive.js';
import { TELEGRAM_API } from '../adapters/notify.js';
import { ruleSetIdentity } from '../jobs/scan.js';
import { main } from '../jobs/daily.js';
import { makeClock } from './_support/fake-kite.js';
import { testTempDir } from './_support/no-network.js';
import { makeLocalStore } from '../adapters/storage/local-store.js';
import { ENV, FROZEN, files13, seeded, zip } from './_support/daily-world.js';

const HEADER = [...COLUMNS.cm.required, ...COLUMNS.cm.known];
const csv = (records) => [HEADER.join(','), ...records.map((r) => HEADER.map((c) => r[c] ?? '').join(','))].join('\n');
const PING = new URL(ENV.HEALTHCHECK_PING_URL);

/** The server: NSE files by path (or every NSE request answered `nseStatus`), Telegram and the ping, each request logged. */
async function serve(files, { nseStatus = null } = {}) {
  const log = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      log.push({ method: req.method, path: req.url, headers: req.headers, body });
      if (req.url.startsWith('/content/')) {
        const file = files[req.url];
        if (nseStatus !== null) { res.writeHead(nseStatus); res.end(); return; }
        if (file === undefined) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'content-type': 'application/zip', 'last-modified': 'Tue, 13 Oct 2026 13:00:00 GMT' });
        res.end(file);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  const base = `http://127.0.0.1:${server.address().port}`;
  // A fetch over node:http that sends each real host's path to the server: NSE, Telegram and the watchdog.
  const fetchImpl = (url, init = {}) => new Promise((resolve, reject) => {
    const u = new URL(String(url));
    const known = [ARCHIVE_HOST, TELEGRAM_API, PING.origin].some((h) => String(url).startsWith(h));
    if (!known) { reject(new Error(`unexpected host ${u.host}`)); return; }
    const req = request(`${base}${u.pathname}`, { method: init.method ?? 'GET', headers: init.headers ?? {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: { get: (k) => res.headers[k.toLowerCase()] ?? null },
          arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), json: async () => JSON.parse(buf.toString('utf8')) });
      });
    });
    req.on('error', reject);
    req.end(init.body);
  });
  return { log, fetchImpl, close: () => new Promise((done) => { server.close(done); }) };
}

/** The 13 Oct files as the archive serves them: zipped CSV at their real paths. */
async function served13(store) {
  const files = await files13(store);
  const out = {};
  for (const [key, file] of Object.entries(files)) {
    const [kind, date] = key.split(' ');
    out[`/content/${kind}/BhavCopy_NSE_${kind.toUpperCase()}_0_0_0_${date.replaceAll('-', '')}_F_0000.csv.zip`] = zip(csv(file.records));
  }
  return out;
}

test('DAILY-11 headless: 19:37 one seal, 08:50 one card and one ping, Saturday a ping and heartbeats, over HTTP with the honest client (R9)', async () => {
  const clock = makeClock('2026-10-13T19:37:00+05:30');
  const store = await seeded(clock);
  await store.putJobStep({ job: 'daily', day: '2026-10-12', step: 'card', detail: {} });
  const http = await serve(await served13(store));
  try {
    const archive = makeArchive({ fetchImpl: http.fetchImpl, now: clock.now, sleep: async (ms) => clock.advance(ms) });
    const run = () => main({ argv: ['--due'], env: ENV, print: () => {}, now: clock.now, store, ruleSet: FROZEN, archive, fetchImpl: http.fetchImpl });

    assert.equal((await run()).ok, true);
    const nse = http.log.filter((r) => r.path.startsWith('/content/'));
    assert.deepEqual(nse.map((r) => r.path.split('/')[2]), ['fo', 'cm']);
    for (const r of nse) {
      assert.equal(r.headers['user-agent'], USER_AGENT);
      assert.equal(r.headers.cookie, undefined);
    }
    const seals = await store.getSeals({ ruleSetId: ruleSetIdentity(FROZEN).ruleSetId });
    assert.deepEqual(seals.map((s) => s.dataDate), ['2026-10-13']);

    clock.set('2026-10-14T08:50:00+05:30');
    assert.equal((await run()).ok, true);
    const telegram = http.log.filter((r) => r.path.endsWith('/sendMessage'));
    assert.equal(telegram.length, 1);
    assert.match(JSON.parse(telegram[0].body).text, /^Market X-Ray · data day 13 Oct 2026\n/);
    assert.equal(http.log.filter((r) => r.path === PING.pathname).length, 1, 'one ping, after the card');

    clock.set('2026-10-17T08:50:00+05:30');
    assert.equal((await run()).ok, true);
    assert.equal(http.log.filter((r) => r.path.endsWith('/sendMessage')).length, 1, 'no card on a Saturday');
    assert.equal(http.log.filter((r) => r.path === PING.pathname).length, 2);
    assert.deepEqual((await store.getJobSteps({ job: 'heartbeat' })).map((s) => s.day), ['2026-10-13', '2026-10-14', '2026-10-17']);
    assert.equal((await store.getSeals({ ruleSetId: ruleSetIdentity(FROZEN).ruleSetId })).length, 1, 'one seal in all');
  } finally {
    await http.close();
  }
});

test('DAILY-12 headless: NSE refuses with 403, the run fails after one request and no retry; the late morning run posts "not sealed"', async () => {
  const clock = makeClock('2026-10-13T19:37:00+05:30');
  const store = makeLocalStore({ dir: testTempDir('e2e-refused-'), chain: 'nse', now: clock.now });
  await store.putJobStep({ job: 'daily', day: '2026-10-12', step: 'card', detail: {} });
  const http = await serve({}, { nseStatus: 403 });
  try {
    const archive = makeArchive({ fetchImpl: http.fetchImpl, now: clock.now, sleep: async (ms) => clock.advance(ms) });
    const lines = [];
    const run = () => main({ argv: ['--due'], env: ENV, print: (l) => lines.push(l), now: clock.now, store, ruleSet: FROZEN, archive, fetchImpl: http.fetchImpl });
    const evening = await run();
    assert.equal(evening.ok, false);
    assert.deepEqual(evening.results.map((r) => `${r.step} ${r.status}`), ['beat done', 'fetch failed', 'seal waiting']);
    assert.equal(http.log.filter((r) => r.path.startsWith('/content/')).length, 1, 'no retry, no second file');
    assert.match(lines.join('\n'), /NSE refused the FO file of 2026-10-13/);

    clock.set('2026-10-14T08:57:00+05:30');
    const late = await run();
    assert.deepEqual(late.results.map((r) => `${r.step} ${r.day} ${r.status}`), ['beat 2026-10-14 done', 'card 2026-10-13 done'], 'past the cutoff: no fetch or seal');
    const text = JSON.parse(http.log.find((r) => r.path.endsWith('/sendMessage')).body).text;
    assert.equal(text, 'Market X-Ray · data day 13 Oct 2026\nData day 13 Oct 2026 not sealed: no NSE file.');
  } finally {
    await http.close();
  }
});
