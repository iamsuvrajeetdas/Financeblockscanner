import './_support/no-network.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { AdapterError } from '../adapters/errors.js';
import { ContractError } from '../src/errors.js';
import { makeLocalStore } from '../adapters/storage/local-store.js';
import { universeRowFor, barsFingerprint } from '../adapters/kite/daily-bars.js';
import { main, parseHistoryArgs, viewLines } from '../jobs/history.js';
import { HISTORY_ENGINE_VERSION, reviveComparisonResult } from '../src/comparison.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { MEMBERS, SESSIONS, memberRows, makeClock, makeFakeKite, spyStore, syntheticUniverse } from './_support/fake-kite.js';
import { testTempDir } from './_support/no-network.js';

const RUN = '00000000-0000-4000-8000-000000000001';
const AFTER_FREEZE = '2026-10-13T09:00:00+05:30';
const BEFORE_FREEZE = '2026-10-12T22:00:00+05:30';
const RULE = PROPOSED_COMPARISON.ruleVersion;
const keyOf = (symbol) => `NSE:EQ:${symbol}:EQ`;
const WORDING_BANNED = /\bwins?\b|winning|probab|odds|chance|likel/i;

/**
 * A local store holding the synthetic universe and every member's bars from
 * 12 Oct 2023 through `through`, fetched at `fetchedAt`, as bars:fetch leaves them
 * (no series for the members named in `skip`).
 */
async function seeded({ at = AFTER_FREEZE, through = '2026-10-12', fetchedAt = '2026-10-13T08:30:00+05:30', badFingerprint = null, skip = [] } = {}) {
  const clock = makeClock(at);
  const store = makeLocalStore({ dir: testTempDir('history-'), now: clock.now });
  const universe = syntheticUniverse('2026-10-12');
  await store.putUniverseSnapshot(universeRowFor(universe, 'synthetic'));
  const sessions = SESSIONS.filter((d) => d >= '2023-10-12' && d <= through);
  for (const [k, m] of MEMBERS.entries()) {
    if (skip.includes(m.symbol)) continue;
    const bars = memberRows(k, sessions).map((r) => ({
      sessionDate: r.date, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume, closeCheck: 'unchecked', missingInSourceSince: null,
      revision: 1, firstRetrievedAt: fetchedAt, retrievedAt: fetchedAt, runId: RUN, provenance: 'synthetic',
    }));
    await store.replaceSeries({ state: stateFor(m, bars, 1, fetchedAt, m.symbol === badFingerprint ? '0123456789abcdef' : barsFingerprint(bars)), bars });
  }
  const lines = [];
  const run = (argv, over = {}) => main({ argv, env: {}, print: (l) => lines.push(l), now: clock.now, store, ...over });
  return { clock, store, universe, lines, run };
}

function stateFor(member, bars, version, fetchedAt, fingerprint) {
  return {
    instrumentKey: keyOf(member.symbol), symbol: member.symbol, instrumentToken: member.token, currentVersion: version, fingerprint,
    firstSession: bars[0].sessionDate, lastSession: bars[bars.length - 1].sessionDate, fetchedThrough: bars[bars.length - 1].sessionDate, fetchedAt,
    lastReconcileAt: fetchedAt, lastRunId: RUN, lastOutcome: 'ok', provenance: 'synthetic',
  };
}

const resultOf = (store, symbol) => store.getResult({ instrumentKey: keyOf(symbol), ruleVersion: RULE, resultKind: 'comparison' });

test('JOB-1 a series whose rows do not match the stored fingerprint is stored as an unavailable bars_refused result', async () => {
  const w = await seeded({ badFingerprint: 'SYNM' });
  const result = await w.run(['--universe']);
  assert.equal(result.ok, true, w.lines.join('\n'));
  assert.equal(result.computed, 4);
  assert.equal(result.unavailable, 1);
  const refused = await resultOf(w.store, 'SYNM');
  assert.equal(refused.result.status, 'unavailable');
  assert.equal(refused.result.reasonCode, 'bars_refused');
  assert.equal(refused.seriesFingerprint, '0000000000000000');
  assert.equal(refused.provenance, 'synthetic');
  assert.equal(reviveComparisonResult(refused.result).reasonCode, 'bars_refused');
  for (const symbol of ['SYN&CO', 'SYN-AUTO', 'SYNA']) assert.equal((await resultOf(w.store, symbol)).result.status, 'ok', symbol);

  const shown = await w.run(['--symbol', 'SYNM', '--show', 'SYNM']);
  assert.equal(shown.computed, 1, 'a refused series is never reused');
  assert.ok(w.lines.includes('Demo data · Unavailable · daily bars failed their check'), w.lines.join('\n'));
});

test('JOB-1 when every stored series is refused, each stock still gets an unavailable result that replaces its cached comparison', async () => {
  const w = await seeded();
  assert.equal((await w.run(['--universe'])).computed, 4);
  for (const m of MEMBERS) assert.equal((await resultOf(w.store, m.symbol)).result.status, 'ok');
  for (const m of MEMBERS) {
    const { state, bars } = await w.store.getBars({ instrumentKey: keyOf(m.symbol), include: 'all' });
    await w.store.replaceSeries({ state: { ...state, currentVersion: 2, fingerprint: '0123456789abcdef' }, bars });
  }
  w.clock.set('2026-10-13T09:30:00+05:30');
  w.lines.length = 0;
  const spy = spyStore(w.store);
  const refused = await w.run(['--universe'], { store: spy.store });
  assert.deepEqual([refused.ok, refused.computed, refused.reused, refused.unavailable], [true, 4, 0, 4]);
  assert.equal(spy.calls.find((c) => c.name === 'beginRun').input.job, 'history');
  assert.equal(spy.calls.filter((c) => c.name === 'putResult').length, 4);
  for (const m of MEMBERS) {
    const cached = await resultOf(w.store, m.symbol);
    assert.deepEqual([cached.result.status, cached.result.reasonCode, cached.provenance], ['unavailable', 'bars_refused', 'synthetic'], m.symbol);
  }
  assert.equal(w.lines.at(-1), 'History · rule hist-daily-1 · 4 stocks: 4 computed, 0 reused, 4 unavailable · no usable daily bars, no calendar');
  const run = await w.store.getRun(refused.runId);
  assert.deepEqual([run.job, run.status, run.counts.calendarSessions, run.counts.latestFinal], ['history', 'ok', 0, null]);

  w.lines.length = 0;
  const counted = await w.run(['--universe', '--counts-only']);
  assert.equal(counted.countsOnly, true);
  for (const m of MEMBERS) assert.ok(w.lines.includes(`${m.symbol} · Unavailable · daily bars failed their check`), w.lines.join('\n'));

  // A universe without any stored series: nothing to refuse, so the job stops before the run log.
  const clock = makeClock(AFTER_FREEZE);
  const bare = makeLocalStore({ dir: testTempDir('history-bare-'), now: clock.now });
  await bare.putUniverseSnapshot(universeRowFor(syntheticUniverse('2026-10-12'), 'synthetic'));
  const bareSpy = spyStore(bare);
  const lines = [];
  const none = await main({ argv: ['--universe'], env: {}, print: (l) => lines.push(l), now: clock.now, store: bareSpy.store });
  assert.deepEqual([none.ok, none.runId, none.computed], [false, null, 0]);
  assert.deepEqual(lines, ['No daily bars are stored for universe-2026-10-12: run npm run bars:fetch first.']);
  assert.ok(!bareSpy.calls.some((c) => c.name === 'beginRun' || c.name === 'putResult'));
});

test('JOB-1 a stock with no stored series in a synthetic store is stored as unavailable with the universe\'s provenance', async () => {
  const w = await seeded({ skip: ['SYNM'] });
  const result = await w.run(['--universe', '--show', 'SYNM']);
  assert.deepEqual([result.computed, result.unavailable], [4, 1]);
  const missing = await resultOf(w.store, 'SYNM');
  assert.deepEqual([missing.result.reasonCode, missing.provenance, missing.result.provenance], ['missing_session', 'synthetic', 'synthetic']);
  const start = w.lines.indexOf('Past comparisons · SYNM');
  assert.deepEqual(w.lines.slice(start + 1, -1), ['Demo data · Unavailable · no bar for this session'], 'labelled demo, shown once');
});

test('JOB-2 before the rule freezes the job prints counts only and stores nothing; --counts-only and --window-years do the same after it', async () => {
  const w = await seeded({ at: BEFORE_FREEZE, through: '2026-10-09', fetchedAt: '2026-10-12T21:30:00+05:30' });
  const spy = spyStore(w.store);
  const before = await w.run(['--universe'], { store: spy.store });
  assert.equal(before.countsOnly, true);
  assert.deepEqual([before.computed, before.reused], [0, 0]);
  assert.ok(w.lines.includes('Rule hist-daily-1 freezes at 13 Oct 2026 00:00 IST; counts only until then'), w.lines.join('\n'));
  for (const m of MEMBERS) {
    const line = w.lines.find((l) => l.startsWith(`${m.symbol} · reference 09 Oct 2026 · matched `));
    assert.ok(line, `${m.symbol} has a counts line`);
    assert.ok(/matched \d+ found, \d+ matured, \d+ pending · baseline \d+ found, \d+ matured · searched /.test(line), line);
    assert.equal(await resultOf(w.store, m.symbol), null);
  }
  assert.ok(!spy.calls.some((c) => c.name === 'putResult'), 'nothing is stored');

  const after = await seeded();
  const counted = await after.run(['--universe', '--counts-only']);
  assert.equal(counted.countsOnly, true);
  assert.ok(after.lines.includes('Counts only (--counts-only): no outcomes are computed and nothing is stored'));
  for (const m of MEMBERS) assert.equal(await resultOf(after.store, m.symbol), null);

  const searched = () => after.lines.filter((l) => l.startsWith('SYNA · reference 12 Oct 2026')).at(-1).split(' · searched ')[1];
  await after.run(['--symbol', 'SYNA', '--window-years', '1']);
  const one = searched();
  await after.run(['--symbol', 'SYNA', '--window-years', '2']);
  const two = searched();
  assert.equal(one, '12 Oct 2025 – 09 Oct 2026', 'one calendar year before the reference session');
  assert.equal(two, '12 Oct 2024 – 09 Oct 2026');
  assert.ok(after.lines.includes('Counts only (--window-years): no outcomes are computed and nothing is stored'));
  assert.equal(await resultOf(after.store, 'SYNA'), null, '--window-years never stores a result');
  assert.throws(() => parseHistoryArgs(['--universe', '--window-years', '3']), (e) => e instanceof AdapterError && e.code === 'config_invalid');
  assert.throws(() => parseHistoryArgs(['--universe', '--symbol', 'SYNA']), (e) => e.code === 'config_invalid' && e.message.includes('--symbol S or --universe'));
  assert.throws(() => parseHistoryArgs([]), (e) => e.code === 'config_invalid');
  assert.throws(() => parseHistoryArgs(['--universe', '--fast']), (e) => e.code === 'config_invalid');
  assert.deepEqual(parseHistoryArgs(['--', '--store=local', '--symbol', 'm&m', '--show', 'syna']),
    { store: 'local', symbol: 'M&M', universe: false, show: 'SYNA', countsOnly: false, windowYears: undefined });
});

test('JOB-3 after the freeze results are computed and stored with cache keys; a rerun reuses them all; a revised series recomputes', async () => {
  const w = await seeded();
  const first = await w.run(['--universe']);
  assert.deepEqual([first.computed, first.reused, first.unavailable, first.countsOnly], [4, 0, 0, false]);
  const stored = new Map();
  for (const m of MEMBERS) {
    const cached = await resultOf(w.store, m.symbol);
    stored.set(m.symbol, cached);
    assert.equal(cached.engineVersion, HISTORY_ENGINE_VERSION);
    assert.equal(cached.cacheKey, cached.result.cacheKey);
    assert.equal(cached.cacheKey, `hist:NSE%3AEQ%3A${m.symbol}%3AEQ:2026-10-12:${RULE}:${cached.seriesFingerprint}:${cached.calendarFingerprint}:${HISTORY_ENGINE_VERSION}`);
    assert.deepEqual([cached.asOfDate, cached.referenceDate, cached.provenance], ['2026-10-13', '2026-10-12', 'synthetic']);
    const revived = reviveComparisonResult(cached.result);
    assert.equal(revived.status, 'ok');
    // SYNA's 12 Oct is a high-volume fall; the planted episodes are rises, so it has none comparable.
    if (m.symbol !== 'SYNA') assert.ok(revived.matched.counts.found > 0, `${m.symbol} has comparable episodes`);
  }
  assert.ok(w.lines.at(-1).startsWith('History · rule hist-daily-1 · 4 stocks: 4 computed, 0 reused, 0 unavailable · calendar '), w.lines.at(-1));

  w.clock.set('2026-10-13T09:30:00+05:30');
  const again = await w.run(['--universe']);
  assert.deepEqual([again.computed, again.reused], [0, 4]);
  for (const m of MEMBERS) assert.equal((await resultOf(w.store, m.symbol)).computedAt, stored.get(m.symbol).computedAt, 'a reused result is not rewritten');

  const { state, bars } = await w.store.getBars({ instrumentKey: keyOf('SYNA'), include: 'all' });
  const i = bars.findIndex((b) => b.sessionDate === '2025-06-02');
  const revised = bars.map((b, k) => (k === i ? { ...b, close: b.high, revision: 2 } : b));
  assert.notEqual(revised[i].close, bars[i].close);
  await w.store.replaceSeries({ state: { ...state, currentVersion: 2, fingerprint: barsFingerprint(revised) }, bars: revised });
  w.clock.set('2026-10-13T10:00:00+05:30');
  const third = await w.run(['--universe']);
  assert.deepEqual([third.computed, third.reused], [1, 3]);
  const recomputed = await resultOf(w.store, 'SYNA');
  assert.notEqual(recomputed.seriesFingerprint, stored.get('SYNA').seriesFingerprint);
  assert.equal(recomputed.calendarFingerprint, stored.get('SYNA').calendarFingerprint, 'a changed close leaves the sessions alone');
  assert.ok(Number.isSafeInteger((await w.store.getRun(third.runId)).counts.largestResultBytes));

  // A result the cache refuses (one over its size cap) is that stock's error, and the line names the result's size.
  const fresh = await seeded();
  const capped = Object.freeze({
    ...fresh.store,
    async putResult(input) {
      if (input.instrumentKey !== keyOf('SYNM')) return fresh.store.putResult(input);
      throw new ContractError({ kind: 'CachedResult', field: 'result', code: 'unsafe_text', problem: 'result is over the cap (synthetic)', got: 1, expected: 'a smaller result' });
    },
  });
  const partial = await fresh.run(['--universe'], { store: capped });
  assert.deepEqual([partial.ok, partial.computed], [false, 3]);
  const line = fresh.lines.find((l) => l.startsWith('SYNM: unsafe_text · '));
  assert.ok(line && /· result [0-9,]+ bytes, at most 2,62,144 are stored$/.test(line), line);
  assert.equal((await fresh.store.getRun(partial.runId)).status, 'partial');
});

test('JOB-4 --show prints the comparisonView lines, with adjusted close and no win or probability wording', async () => {
  const w = await seeded();
  const result = await w.run(['--symbol', 'SYNM', '--show', 'SYNM']);
  assert.equal(result.computed, 1);
  const start = w.lines.indexOf('Past comparisons · SYNM');
  assert.ok(start >= 0, w.lines.join('\n'));
  const panel = w.lines.slice(start + 1, -1);
  assert.equal(panel[0], 'Demo data · Daily comparison · based on 12 Oct 2026');
  assert.ok(panel.some((l) => l.includes('adjusted close')), 'rupee amounts say adjusted close');
  assert.ok(panel.some((l) => l.startsWith('Last 10')));
  assert.ok(panel.some((l) => l.startsWith('Same-stock baseline')));
  assert.ok(panel.includes('  Rule hist-daily-1 · proposed, not validated'));
  for (const line of panel) assert.ok(!WORDING_BANNED.test(line), `no win or probability wording: ${line}`);

  w.clock.set('2026-10-13T09:30:00+05:30');
  w.lines.length = 0;
  const reused = await w.run(['--symbol', 'SYNM', '--show', 'SYNM']);
  assert.equal(reused.reused, 1);
  const again = w.lines.slice(w.lines.indexOf('Past comparisons · SYNM') + 1, -1);
  assert.deepEqual(again, panel, 'a reused result shows the same panel');

  w.lines.length = 0;
  await w.run(['--symbol', 'SYNA', '--show', 'SYNM']);
  assert.ok(w.lines.includes('Past comparisons · SYNM'), '--show adds its stock to the run');
  assert.deepEqual(viewLines({ available: false, status: 'Unavailable · x', missing: 'Unavailable · x' }), ['Unavailable · x'], 'the reason is printed once');
  assert.deepEqual(viewLines({ available: false, status: 'Demo data · Unavailable · x', missing: 'Unavailable · x' }), ['Demo data · Unavailable · x']);
  assert.deepEqual(viewLines({ available: false, status: 'Unavailable · x', missing: 'more about x' }), ['Unavailable · x', 'more about x']);
});

test('JOB-5 the lock and the run log use job history', async () => {
  const w = await seeded();
  const spy = spyStore(w.store);
  const result = await w.run(['--universe'], { store: spy.store });
  const begin = spy.calls.find((c) => c.name === 'beginRun');
  assert.equal(begin.input.job, 'history');
  const run = await w.store.getRun(result.runId);
  assert.deepEqual([run.job, run.status, run.sourceVersion], ['history', 'ok', 'history-1']);
  assert.equal(run.counts.computed, 4);
  assert.equal((await w.store.status()).lastRun.runId, result.runId);

  const held = await w.store.beginRun({ job: 'daily-bars', leaseUntil: Date.parse('2026-10-13T12:00:00+05:30') });
  w.clock.set('2026-10-13T09:10:00+05:30');
  assert.equal((await w.run(['--universe'])).ok, true, 'a daily-bars lock does not block the history job');
  await w.store.finishRun({ runId: held.runId, status: 'ok' });
  await w.store.beginRun({ job: 'history', leaseUntil: Date.parse('2026-10-13T12:00:00+05:30') });
  await assert.rejects(w.run(['--universe']), (e) => e instanceof AdapterError && e.code === 'store_locked');
});

test('JOB-6 the history job makes no Kite request', async () => {
  const w = await seeded();
  const kite = makeFakeKite({ now: w.clock.now });
  const saved = globalThis.fetch;
  globalThis.fetch = kite.fetch;
  try {
    await w.run(['--universe', '--show', 'SYNA']);
  } finally {
    globalThis.fetch = saved;
  }
  assert.deepEqual(kite.requests, [], 'no request of any kind');
  const none = makeLocalStore({ dir: testTempDir('history-empty-'), now: w.clock.now });
  await assert.rejects(main({ argv: ['--universe'], env: {}, print: () => {}, now: w.clock.now, store: none }),
    (e) => e instanceof AdapterError && e.code === 'config_missing' && e.message.includes('bars:fetch'));
});
