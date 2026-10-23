import './_support/no-network.js';
// A stock NSE drops from F&O at an expiry while it has an open call: npm run bars:fetch keeps
// fetching it by its saved token until the call's exit close is stored, npm run calls reads its
// 09:30 entry the same way and closes the call, and a finished call's stock is fetched no more.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { RULE_SET } from '../src/rule-sets.js';
import { main as fetchMain } from '../adapters/kite/daily-bars.js';
import { saveSession } from '../adapters/kite/session.js';
import { sessionFile } from '../adapters/kite/config.js';
import { writeUniverseSnapshot } from '../adapters/kite/files.js';
import { main as scanMain, ruleSetIdentity } from '../jobs/scan.js';
import { main as callsMain } from '../jobs/calls.js';
import { callWorld, candlesThrough } from './_support/call-world.js';
import { makeFakeKite, makeJobEnv, makeUuids, syntheticUniverse } from './_support/fake-kite.js';
import { testTempDir } from './_support/no-network.js';

const FROZEN = Object.freeze({ ...RULE_SET, frozenAt: '2026-10-01T00:00:00+05:30', constantsHash: ruleSetIdentity().constantsHash });

test('FETCH-19 a stock dropped from F&O keeps being fetched by its saved token while it has an unfinished call, so the call closes', async () => {
  // SYNA is called on D = 12 Oct; by 20 Oct its futures are gone from the lists, so it is no universe member.
  const w = await callWorld({ through: '2026-10-12', at: '2026-10-13T08:30:00+05:30' });
  const sealed = await scanMain({ argv: [], env: {}, print: () => {}, now: w.clock.now, store: w.store, kiteDir: w.kiteDir, ruleSet: FROZEN });
  assert.equal(sealed.seal.buying[0].symbol, 'SYNA');
  const job = makeJobEnv({ universeDate: null });
  writeUniverseSnapshot(syntheticUniverse('2026-10-20', { without: ['SYNA'] }), job.universeDir);
  saveSession(sessionFile(job.env), { userId: 'SY0001', userName: 'Synthetic User', accessToken: 'synthaccesstoken0001',
    loginTime: '2026-10-20T03:00:00.000Z', expiresAt: '2026-10-22T00:30:00.000Z' });
  const kite = makeFakeKite({ candles: candlesThrough('2026-10-19'), minutes: { 900001: [['2026-10-13T09:30:00+0530', 888.5, 889, 888, 888.8, 1200]] }, now: w.clock.now });
  const lines = [];
  const fetchBars = () => fetchMain({ argv: ['--store', 'local'], env: job.env, print: (l) => lines.push(l), fetchImpl: kite.fetch, now: w.clock.now, sleep: w.clock.sleep,
    uuid: makeUuids(), store: w.store, provenance: 'synthetic', universeDir: job.universeDir });

  w.clock.set('2026-10-20T09:00:00+05:30');
  const fetched = await fetchBars();
  assert.equal(fetched.ok, true, lines.join('\n'));
  assert.ok(lines.includes('Also fetched for their unfinished calls, outside universe-2026-10-20: SYNA'), lines.join('\n'));
  assert.ok(kite.historical(900001).length > 0, 'by its saved token');
  assert.equal((await w.store.getBars({ instrumentKey: 'NSE:EQ:SYNA:EQ' })).bars.at(-1).sessionDate, '2026-10-19', 'its exit-day close is stored');

  // npm run calls reads its 09:30 entry by the same token and closes it at the 19 Oct close.
  const calls = await callsMain({ argv: ['--store', 'local'], env: job.env, print: () => {}, now: w.clock.now, store: w.store, ruleSet: FROZEN,
    boardFile: join(testTempDir('board-'), 'board.json'), entriesFile: join(testTempDir('entries-'), 'entries.json'), replayDir: testTempDir('replay-'),
    fetchImpl: kite.fetch, sleep: w.clock.sleep });
  assert.ok(kite.urls().includes('https://api.kite.trade/instruments/historical/900001/minute?from=2026-10-13+09:30:00&to=2026-10-13+09:35:00'));
  const syna = calls.ledger.scanner.calls.find((c) => c.symbol === 'SYNA');
  assert.deepEqual([syna.status, syna.entry, syna.exit.date, syna.exit.price], ['closed', { date: '2026-10-13', auction: '09:30', price: '888.5' }, '2026-10-19', '905'],
    'the exit close came from Kite in this run');

  // With its call finished, the dropped stock is no longer fetched.
  w.clock.set('2026-10-21T09:00:00+05:30');
  const requests = kite.historical(900001).length;
  lines.length = 0;
  assert.equal((await fetchBars()).ok, true, lines.join('\n'));
  assert.equal(kite.historical(900001).length, requests);
  assert.ok(!lines.some((l) => l.startsWith('Also fetched')), lines.join('\n'));
});
