import './_support/no-network.js';
// npm run replay (jobs/replay.js) on a local store of the synthetic universe: each replayed day's
// seal is what npm run scan would have sealed that morning, the chain runs from genesis, calls
// enter at the next open (or, in the late-login variant, the close), the earliest saved tick
// applies to earlier months, and the labelled report is written to data/replay/<ruleSetId>.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { GENESIS_HASH, main as scanMain, ruleSetIdentity } from '../jobs/scan.js';
import { main, parseReplayArgs } from '../jobs/replay.js';
import { callWorld } from './_support/call-world.js';
import { testTempDir } from './_support/no-network.js';

/** The synthetic call world with the replay and a dry-run scan wired to it. */
async function world(options) {
  const w = await callWorld(options);
  const lines = [];
  const outDir = testTempDir('replay-out-');
  return { ...w, lines, outDir, replay: () => main({ argv: ['--store', 'local'], env: {}, print: (l) => lines.push(l), now: w.clock.now, store: w.store, kiteDir: w.kiteDir, outDir }),
    scan: () => scanMain({ argv: ['--dry-run'], env: {}, print: () => {}, now: w.clock.now, store: w.store, kiteDir: w.kiteDir }) };
}

test('REPLAY-1 each replayed day seals what npm run scan sealed that morning; calls enter at the next open, or the close for a late login; the report is written', async () => {
  assert.deepEqual(parseReplayArgs(['--', '--store', 'supabase']), { store: 'supabase' });
  assert.throws(() => parseReplayArgs(['--since', '2026-01-01']), (e) => e.code === 'config_invalid');
  // npm run scan at 08:30 on 13 Oct, from the bars through 12 Oct.
  const morning = await world({ through: '2026-10-12', at: '2026-10-13T08:30:00+05:30' });
  const scanned = (await morning.scan()).seal;
  // The replay a week later, from the bars through 19 Oct.
  const w = await world({ through: '2026-10-19', at: '2026-10-20T09:00:00+05:30' });
  const result = await w.replay();
  assert.equal(result.ok, true, w.lines.join('\n'));
  const replayed = result.seals.find((s) => s.seal.dataDate === '2026-10-12');
  assert.deepEqual({ ...replayed.seal, prevHash: null }, { ...scanned, prevHash: null }, 'the same lists, reasons and coverage, sealed at 08:30 IST on 13 Oct');
  assert.equal(scanned.buying[0].symbol, 'SYNA');
  assert.deepEqual(result.seals.map((s) => s.seal.prevHash), [GENESIS_HASH, ...result.seals.slice(0, -1).map((s) => s.hash)], 'one chain from genesis');
  assert.equal(result.seals.at(-1).seal.dataDate, '2026-10-19');

  const { report } = result;
  assert.equal(report.label, 'Replay, not sealed · survivorship: today\'s F&O list applied to past dates · ticks: Oct 2026 lists applied to earlier months');
  assert.deepEqual([report.ruleSetId, report.costs, report.universe], [ruleSetIdentity().ruleSetId, 'costs-in-1', { date: '2026-10-12', members: 4 }]);
  assert.equal(report.dataDays.withCalls, 1);
  // SYNA: 887.00 at the 13 Oct open to 905.00 at the 19 Oct close is +2.03%; from the 13 Oct close (889.00) +1.80%.
  assert.deepEqual([report.open.scanner.closed, report.open.scanner.correct, report.open.scanner.returnPpm], [1, 1, { mean: 20293, median: 20293 }]);
  assert.deepEqual(report.close.scanner.returnPpm, { mean: 17998, median: 17998 });
  assert.equal(report.open.coin.calls, 1, 'one random buying pick, as the scanner made one buying call');
  assert.deepEqual(JSON.parse(readFileSync(result.file, 'utf8')), report);
  assert.equal(result.file, join(w.outDir, `${report.ruleSetId}.json`));
  assert.equal(statSync(result.file).mode & 0o777, 0o600);
  assert.equal(w.lines[0], report.label);
  assert.ok(w.lines.includes('  Scanner: 1 call · 1 closed · 0 open · 0 awaiting entry · 0 repeats · 0 not entered'), w.lines.join('\n'));
  assert.ok(w.lines.includes('    fewer than 5 closed calls · too few to summarise'));
  assert.equal(w.lines.at(-1), `Wrote ${result.file}`);
});

test('REPLAY-2 the earliest saved tick applies to earlier months, so a September zone resolves in the replay though the live scan reads tick_unknown', async () => {
  const w = await world({ through: '2026-10-12', at: '2026-10-13T09:00:00+05:30', baseDate: '2026-09-30' });
  assert.deepEqual((await w.scan()).seal.reasons.SYNA.buying, { reason: 'tick_unknown' }, 'no September list is saved');
  const { seals } = await w.replay();
  const [call] = seals.find((s) => s.seal.dataDate === '2026-10-12').seal.buying;
  assert.deepEqual([call.symbol, call.zoneLow, call.zoneHigh, call.baseDate, call.zoneDay], ['SYNA', '880.00', '889.00', '2026-09-30', 8]);
});
