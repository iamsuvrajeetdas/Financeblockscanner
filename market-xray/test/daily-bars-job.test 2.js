import './_support/no-network.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { barRowsFingerprint } from '../src/bars.js';
import { AdapterError } from '../adapters/errors.js';
import { makeLocalStore } from '../adapters/storage/local-store.js';
import {
  DAILY_BAR_POLICY, MAX_HISTORY_DAYS, main, planFor, diffWindow, classifyRestatement, reconcileDue, reconcileSlot, universeRowFor, parseFetchArgs, historyDaysFrom,
  assertAnswerCovers,
} from '../adapters/kite/daily-bars.js';
import {
  MEMBERS, makeFakeKite, makeClock, makeUuids, makeJobEnv, memberCandles, memberRows, tokenOf, spyStore, syntheticUniverse, extraSymbol,
} from './_support/fake-kite.js';

const EVENING = '2026-10-12T22:00:00+05:30';
const MORNING = '2026-10-13T08:30:00+05:30';
const KEYS = MEMBERS.map((m) => `NSE:EQ:${m.symbol}:EQ`);
const keyOf = (symbol) => `NSE:EQ:${symbol}:EQ`;
const rowsOf = (bars) => bars.map((b) => ({ date: b.sessionDate, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));

/** One test's synthetic world: settings, universe, fake Kite, a local store and a clock. */
function world({ at = EVENING, ohlc = { 'NSE:SYNA': 900.35 }, ack = true, universeDate = '2026-10-12' } = {}) {
  const job = makeJobEnv({ ack, universeDate });
  const clock = makeClock(at);
  const kite = makeFakeKite({ candles: memberCandles(), ohlc, through: '2026-10-12', now: clock.now });
  const store = makeLocalStore({ dir: job.storeDir, now: clock.now });
  const lines = [];
  const uuid = makeUuids();
  const run = (argv = ['--store', 'local'], over = {}) => main({
    argv, env: job.env, print: (l) => lines.push(l), fetchImpl: kite.fetch, now: clock.now, sleep: clock.sleep, uuid, store, provenance: 'synthetic',
    universeDir: job.universeDir, ...over,
  });
  return { job, clock, kite, store, lines, run };
}

const barsOf = async (store, symbol, include = 'all') => (await store.getBars({ instrumentKey: keyOf(symbol), include })).bars;
const stateOf = async (store, symbol) => (await store.getSeriesStates()).get(keyOf(symbol)) ?? null;

test('FETCH-6 without a universe snapshot the job refuses with config_missing naming kite:universe; --symbols lists unknown symbols', async () => {
  const none = world({ universeDate: null });
  await assert.rejects(none.run(['--dry-run']), (e) => e instanceof AdapterError && e.code === 'config_missing' && e.message.includes('npm run kite:universe'));
  await assert.rejects(none.run(), (e) => e instanceof AdapterError && e.code === 'config_missing' && e.message.includes('npm run kite:universe'));
  assert.equal(none.kite.requests.length, 0);
  const old = world({ universeDate: '2026-10-08' });
  await assert.rejects(old.run(['--dry-run']), (e) => e.code === 'config_missing' && e.message.includes('2026-10-08') && e.message.includes('more than 3 days old'));
  const recent = world({ universeDate: '2026-10-09' });
  assert.equal((await recent.run(['--dry-run'])).status, 'dry-run', 'a snapshot 3 days old is used');

  const some = world();
  const plan = await some.run(['--dry-run', '--symbols', 'SYNA,NOPE,syn&co']);
  assert.equal(plan.counts.members, 2);
  assert.equal(plan.counts.unknownSymbols, 1);
  assert.ok(some.lines.includes('Not in universe-2026-10-12: NOPE'), some.lines.join('\n'));
  assert.ok(some.lines.some((l) => l.startsWith('  SYNA · backfill')));
  assert.ok(some.lines.some((l) => l.startsWith('  SYN&CO · backfill')));
  assert.ok(!some.lines.some((l) => l.startsWith('  SYNM')));
  assert.throws(() => parseFetchArgs(['--store']), (e) => e instanceof AdapterError && e.code === 'config_invalid');
  assert.throws(() => parseFetchArgs(['--everything']), (e) => e instanceof AdapterError && e.code === 'config_invalid' && e.message.includes('bars:fetch'));
  assert.deepEqual(parseFetchArgs(['--', '--store=local', '--symbols', 'a, b', '--reconcile']), { store: 'local', dryRun: false, symbols: ['A', 'B'], reconcile: true });
  assert.equal(historyDaysFrom({}), 1096);
  assert.equal(historyDaysFrom({ MX_HISTORY_DAYS: '730' }), 730);
  assert.equal(historyDaysFrom({ MX_HISTORY_DAYS: '1' }), 1);
  assert.equal(historyDaysFrom({ MX_HISTORY_DAYS: '3650' }), MAX_HISTORY_DAYS);
  assert.throws(() => historyDaysFrom({ MX_HISTORY_DAYS: '1e3' }), (e) => e.code === 'config_invalid');
  for (const raw of ['3651', '99999', '0', '12345678']) {
    assert.throws(() => historyDaysFrom({ MX_HISTORY_DAYS: raw }), (e) => e instanceof AdapterError && e.code === 'config_invalid'
      && (raw.length > 7 || e.message.includes('MX_HISTORY_DAYS must be from 1 to 3650')), raw);
  }
  const far = world();
  far.job.env.MX_HISTORY_DAYS = '99999';
  await assert.rejects(far.run(['--dry-run']), (e) => e.code === 'config_invalid' && e.message.includes('from 1 to 3650'), 'no plan reaches back to 1753');
  assert.equal(far.kite.requests.length, 0);
});

test('FETCH-7 an evening backfill makes one request per stock, stores through 09 Oct and checks 09 Oct against /quote/ohlc', async () => {
  const w = world();
  const result = await w.run();
  assert.equal(result.ok, true, w.lines.join('\n'));
  assert.equal(result.status, 'ok');
  const hist = w.kite.historical();
  assert.equal(hist.length, 4, 'one request per member');
  assert.deepEqual(hist.map((r) => r.path).sort(), MEMBERS.map((m) => `/instruments/historical/${m.token}/day`).sort());
  for (const r of hist) assert.ok(r.url.endsWith('?from=2023-10-12+00:00:00&to=2026-10-11+23:59:59'), r.url);
  assert.equal(w.kite.ohlcRequests().length, 1);
  for (const m of MEMBERS) {
    const bars = await barsOf(w.store, m.symbol);
    const state = await stateOf(w.store, m.symbol);
    assert.equal(bars[0].sessionDate, '2023-10-12');
    assert.equal(bars[bars.length - 1].sessionDate, '2026-10-09', 'the 12 Oct candle is not final at 22:00');
    assert.equal(state.fingerprint, barRowsFingerprint(rowsOf(bars)));
    assert.equal(state.currentVersion, 1);
    assert.equal(state.fetchedThrough, '2026-10-11');
    assert.equal(state.lastOutcome, 'ok');
    assert.equal(state.instrumentToken, m.token);
    assert.ok(state.lastReconcileAt !== null, 'a backfill counts as a reconcile');
    for (const bar of bars) {
      const expected = m.symbol === 'SYNA' && bar.sessionDate === '2026-10-09' ? 'matches' : 'unchecked';
      assert.equal(bar.closeCheck, expected, `${m.symbol} ${bar.sessionDate}`);
      assert.equal(bar.revision, 1);
    }
  }
  const synaLast = (await barsOf(w.store, 'SYNA')).at(-1);
  assert.equal(synaLast.close, '900.35');
  const run = await w.store.getRun(result.runId);
  assert.equal(run.status, 'ok');
  assert.equal(run.job, 'daily-bars');
  assert.equal(run.sourceVersion, DAILY_BAR_POLICY.jobVersion);
  const log = await w.store.getFetchLog({ runId: result.runId });
  assert.deepEqual(log.map((e) => e.instrumentKey), [...KEYS].sort());
  for (const e of log) {
    assert.equal(e.mode, 'backfill');
    assert.equal(e.outcome, 'ok');
    assert.equal(e.kiteRequests, 1);
    assert.equal(e.barsDroppedNotFinal, 0, 'the request ends at the latest final date');
    assert.equal(e.requestedFrom, '2023-10-12');
    assert.equal(e.requestedTo, '2026-10-11');
    assert.ok(e.barsNew > 700);
    assert.equal(e.maxPriceScale, 2);
  }
  assert.equal(log.find((e) => e.instrumentKey === keyOf('SYNA')).closeCheck, 'matches');
  assert.equal(result.counts.kiteRequests, 4);
  assert.equal(result.counts.checkedThrough, '2026-10-09');
  assert.ok(w.lines.includes('Daily bars · checked through 09 Oct 2026 · 1/4 stocks'), w.lines.join('\n'));

  const over = world();
  over.kite.setOverreach(true);
  const kept = await over.run();
  assert.equal(kept.counts.barsDroppedNotFinal, 4, 'a same-evening candle Kite sends anyway is dropped and counted');
  for (const e of await over.store.getFetchLog({ runId: kept.runId })) assert.equal(e.barsDroppedNotFinal, 1);
  for (const m of MEMBERS) assert.equal((await barsOf(over.store, m.symbol)).at(-1).sessionDate, '2026-10-09');

  const quiet = world({ ohlc: {} });
  await quiet.run();
  assert.ok(quiet.lines.includes('Daily bars · final through 09 Oct 2026 · close not yet checked'), quiet.lines.join('\n'));
});

test('FETCH-8 a rerun the same evening makes no candle request and writes no bar', async () => {
  const w = world();
  await w.run();
  const before = w.kite.historical().length;
  w.clock.set('2026-10-12T22:30:00+05:30');
  const spy = spyStore(w.store);
  const again = await w.run(['--store', 'local'], { store: spy.store });
  assert.equal(again.status, 'ok');
  assert.equal(w.kite.historical().length - before, 0);
  assert.equal(spy.barWrites(), 0);
  assert.ok(!spy.calls.some((c) => c.name === 'appendBars' || c.name === 'replaceSeries' || c.name === 'markBars'));
  assert.equal(again.counts.kiteRequests, 0);
  assert.equal(again.counts.skipped, 4);
  const log = await w.store.getFetchLog({ runId: again.runId });
  assert.deepEqual(log.map((e) => [e.mode, e.outcome, e.requestedFrom, e.kiteRequests]), KEYS.map(() => ['skip', 'up_to_date', null, 0]));
  assert.ok(w.lines.at(-1).startsWith('Daily bars · checked through 09 Oct 2026'));
});

test('FETCH-9 next morning the 12 Oct candle is appended; 882.5 against a candle of 886 is differs, and the 09 Oct close leaves it unchecked', async () => {
  const w = world();
  await w.run();
  w.clock.set(MORNING);
  w.kite.setOhlc('NSE:SYNA', 900.35);
  const morning = await w.run();
  assert.equal(morning.status, 'ok');
  const log = await w.store.getFetchLog({ runId: morning.runId });
  for (const e of log) {
    assert.equal(e.mode, 'incremental');
    assert.equal(e.requestedFrom, '2026-09-25', '14 days before the last stored session');
    assert.equal(e.requestedTo, '2026-10-12');
    assert.equal(e.barsNew, 1);
    assert.equal(e.outcome, 'ok');
  }
  let syna = await barsOf(w.store, 'SYNA');
  assert.deepEqual([syna.at(-1).sessionDate, syna.at(-1).close, syna.at(-1).closeCheck], ['2026-10-12', '886', 'unchecked']);
  assert.equal(syna.at(-2).closeCheck, 'matches');
  assert.equal(log.find((e) => e.instrumentKey === keyOf('SYNA')).closeCheck, 'unchecked', 'Kite still gives the 09 Oct close');
  assert.equal((await stateOf(w.store, 'SYNA')).fingerprint, barRowsFingerprint(rowsOf(syna)));

  w.clock.set('2026-10-13T09:30:00+05:30');
  w.kite.setOhlc('NSE:SYNA', 882.5);
  const later = await w.run();
  assert.equal(later.counts.kiteRequests, 0, 'the bars are up to date; only the close is checked');
  syna = await barsOf(w.store, 'SYNA');
  assert.equal(syna.at(-1).closeCheck, 'differs');
  const usable = await barsOf(w.store, 'SYNA', 'usable');
  assert.equal(usable.at(-1).sessionDate, '2026-10-09', 'a differing close is a gap in history');
  assert.equal(usable.length, syna.length - 1);
  assert.equal(later.counts.barsMarked, 1);
  assert.ok(w.lines.includes('Daily bars · checked through 09 Oct 2026 · 1/4 stocks'));

  w.clock.set('2026-10-13T10:00:00+05:30');
  w.kite.setOhlc('NSE:SYNA', 900.35);
  await w.run();
  assert.equal((await barsOf(w.store, 'SYNA')).at(-1).closeCheck, 'differs', 'a verdict never falls back to unchecked');
  w.clock.set('2026-10-13T10:30:00+05:30');
  w.kite.setOhlc('NSE:SYNA', 886);
  await w.run();
  assert.equal((await barsOf(w.store, 'SYNA')).at(-1).closeCheck, 'matches', 'a later close equal to the candle settles it');
  assert.ok(w.lines.includes('Daily bars · checked through 12 Oct 2026 · 1/4 stocks'));
  w.clock.set('2026-10-13T11:00:00+05:30');
  w.kite.setOhlc('NSE:SYNA', 882.5);
  await w.run();
  assert.equal((await barsOf(w.store, 'SYNA')).at(-1).closeCheck, 'matches', 'a match is final');
});

/** The synthetic close of a member's session, as Kite's /quote/ohlc would give it. */
const closeOf = (symbol, date) => Number(memberRows(MEMBERS.findIndex((m) => m.symbol === symbol)).find((r) => r.date === date).close);
const barOn = async (store, symbol, date) => (await barsOf(store, symbol)).find((b) => b.sessionDate === date);
const DAY_AFTER = '2026-10-14T08:30:00+05:30';

/**
 * SYNM's 09 Oct close matches Kite's the evening of 12 Oct, and its 12 Oct bar is
 * appended unchecked on 13 Oct 08:30 while Kite still gives the 09 Oct close.
 */
async function checkedThrough09(ohlc = {}) {
  const w = world({ ohlc: { 'NSE:SYNA': 900.35, 'NSE:SYNM': closeOf('SYNM', '2026-10-09'), ...ohlc } });
  await w.run();
  w.clock.set(MORNING);
  await w.run();
  assert.equal((await barOn(w.store, 'SYNM', '2026-10-09')).closeCheck, 'matches');
  assert.equal((await barOn(w.store, 'SYNM', '2026-10-12')).closeCheck, 'unchecked');
  w.kite.setThrough('2026-10-13');
  return w;
}

test('FETCH-9 a stock whose fetch failed in this run is not close-checked: Kite\'s close of a later session never marks its older bar differs', async () => {
  const w = await checkedThrough09();
  w.clock.set(DAY_AFTER);
  w.kite.setOhlc('NSE:SYNM', closeOf('SYNM', '2026-10-13'));
  w.kite.fail({ token: tokenOf('SYNM'), network: true });
  const failed = await w.run();
  assert.equal(failed.status, 'partial');
  const entry = (await w.store.getFetchLog({ runId: failed.runId })).find((e) => e.instrumentKey === keyOf('SYNM'));
  assert.deepEqual([entry.outcome, entry.errorCode, entry.closeCheck], ['error', 'network_error', null]);
  assert.equal((await barOn(w.store, 'SYNM', '2026-10-12')).closeCheck, 'unchecked', 'Kite now gives the 13 Oct close: 12 Oct is not judged against it');
  assert.equal(failed.counts.closeNotChecked, 1);
  assert.ok(w.lines.includes('Close check · 1 stock not checked this run: latest bar before 13 Oct 2026, or the fetch failed'), w.lines.join('\n'));
  assert.equal((await stateOf(w.store, 'SYN&CO')).lastSession, '2026-10-13');

  w.clock.set('2026-10-14T09:00:00+05:30');
  const rerun = await w.run();
  assert.equal(rerun.status, 'ok');
  assert.equal((await barOn(w.store, 'SYNM', '2026-10-13')).closeCheck, 'matches');
  assert.equal((await barOn(w.store, 'SYNM', '2026-10-12')).closeCheck, 'unchecked');
  assert.ok((await barsOf(w.store, 'SYNM', 'usable')).some((b) => b.sessionDate === '2026-10-12'), 'the 12 Oct bar stays in history');

  // Every fetch fails: every latest bar is the latest stored session, and only the failed fetch keeps them unjudged.
  const all = await checkedThrough09();
  all.clock.set(DAY_AFTER);
  all.kite.setOhlc('NSE:SYNA', closeOf('SYNA', '2026-10-13'));
  all.kite.setOhlc('NSE:SYNM', closeOf('SYNM', '2026-10-13'));
  all.kite.fail({ network: true, times: MEMBERS.length });
  const ohlcBefore = all.kite.ohlcRequests().length;
  const none = await all.run();
  assert.equal(none.status, 'partial');
  assert.equal(none.counts.errors, 4);
  assert.equal(all.kite.ohlcRequests().length, ohlcBefore, 'no stock can be checked, so Kite is not asked');
  for (const symbol of ['SYNA', 'SYNM']) assert.equal((await barOn(all.store, symbol, '2026-10-12')).closeCheck, 'unchecked', symbol);
  for (const e of await all.store.getFetchLog({ runId: none.runId })) assert.equal(e.closeCheck, null);
});

test('FETCH-9 a stock whose newest candle Kite has not served yet is not close-checked until it catches up', async () => {
  const w = await checkedThrough09();
  const token = tokenOf('SYNM');
  const late = w.kite.candleOf(token, '2026-10-13');
  w.kite.removeCandle(token, '2026-10-13');
  w.clock.set(DAY_AFTER);
  w.kite.setOhlc('NSE:SYNM', closeOf('SYNM', '2026-10-13'));
  const behind = await w.run();
  assert.equal(behind.status, 'ok');
  const entry = (await w.store.getFetchLog({ runId: behind.runId })).find((e) => e.instrumentKey === keyOf('SYNM'));
  assert.deepEqual([entry.mode, entry.outcome, entry.closeCheck], ['incremental', 'no_new_session', null]);
  const state = await stateOf(w.store, 'SYNM');
  assert.deepEqual([state.lastSession, state.fetchedThrough], ['2026-10-12', '2026-10-13']);
  assert.equal((await barOn(w.store, 'SYNM', '2026-10-12')).closeCheck, 'unchecked', 'Kite gives the 13 Oct close, which says nothing about the 12 Oct candle');
  assert.equal(behind.counts.closeNotChecked, 1);
  assert.equal((await barOn(w.store, 'SYNA', '2026-10-13')).sessionDate, '2026-10-13', 'the other stocks are a session ahead');

  w.kite.setCandle(token, '2026-10-13', late);
  w.clock.set('2026-10-15T08:30:00+05:30');
  const caught = await w.run();
  assert.equal(caught.status, 'ok');
  assert.equal(caught.counts.closeNotChecked, 0);
  assert.equal((await barOn(w.store, 'SYNM', '2026-10-13')).closeCheck, 'matches');
  assert.equal((await barOn(w.store, 'SYNM', '2026-10-12')).closeCheck, 'unchecked');
  assert.ok((await barsOf(w.store, 'SYNM', 'usable')).some((b) => b.sessionDate === '2026-10-12'), 'the 12 Oct bar stays in history');
});

test('FETCH-10 a restatement inside the overlap escalates to a reconcile that writes version 2; a uniform split reads 2.0000, a non-uniform change null', async () => {
  const w = world();
  await w.run();
  w.kite.restate(tokenOf('SYNA'), '2026-10-05');
  w.clock.set(MORNING);
  const morning = await w.run();
  assert.equal(morning.status, 'ok');
  const log = await w.store.getFetchLog({ runId: morning.runId });
  const syna = log.find((e) => e.instrumentKey === keyOf('SYNA'));
  assert.equal(syna.mode, 'reconcile');
  assert.equal(syna.outcome, 'restated');
  assert.equal(syna.kiteRequests, 2, 'the overlap, then the whole window');
  assert.equal(syna.requestedFrom, '2023-10-13');
  assert.equal(syna.requestedTo, '2026-10-12');
  assert.equal(syna.restatement.uniform, true);
  assert.equal(syna.restatement.uniformPriceRatio, '2.0000');
  assert.equal(syna.restatement.to, '2026-10-02');
  assert.ok(syna.barsRestated > 700);
  assert.equal(syna.barsNew, 1);
  const state = await stateOf(w.store, 'SYNA');
  assert.equal(state.currentVersion, 2);
  assert.equal(state.lastOutcome, 'restated');
  const bars = await barsOf(w.store, 'SYNA');
  assert.equal(state.fingerprint, barRowsFingerprint(rowsOf(bars)));
  assert.equal(bars[0].sessionDate, '2023-10-13', 'the new version holds the new window only');
  const restated = bars.find((b) => b.sessionDate === '2026-10-01');
  assert.equal(restated.revision, 2);
  assert.equal(restated.closeCheck, 'unchecked');
  assert.equal(bars.find((b) => b.sessionDate === '2026-10-09').revision, 1, 'an unchanged bar keeps its revision');
  assert.equal(bars.find((b) => b.sessionDate === '2026-10-09').closeCheck, 'matches', 'and its close check');
  for (const other of ['SYN&CO', 'SYN-AUTO', 'SYNM']) assert.equal(log.find((e) => e.instrumentKey === keyOf(other)).mode, 'incremental');

  const n = world();
  await n.run();
  const token = tokenOf('SYNM');
  const c = n.kite.candleOf(token, '2026-10-01');
  n.kite.setCandle(token, '2026-10-01', [c[0], c[1], c[2], c[3], c[4], Math.round(c[5] * 1.5)]);
  n.clock.set(MORNING);
  const changed = await n.run();
  const entry = (await n.store.getFetchLog({ runId: changed.runId })).find((e) => e.instrumentKey === keyOf('SYNM'));
  assert.equal(entry.outcome, 'restated');
  assert.equal(entry.barsRestated, 1);
  assert.deepEqual([entry.restatement.uniform, entry.restatement.uniformPriceRatio], [false, null]);
  assert.equal((await stateOf(n.store, 'SYNM')).currentVersion, 2);

  assert.deepEqual(classifyRestatement([]), { pairs: 0, uniform: false, uniformPriceRatio: null });
  const pair = (sc, fc, sv, fv) => ({ stored: { close: sc, volume: sv }, fetched: { close: fc, volume: fv } });
  assert.equal(classifyRestatement([pair('900', '450', 100, 200), pair('800', '400.5', 100, 199)]).uniformPriceRatio, '1.9988');
  assert.equal(classifyRestatement([pair('900', '450', 100, 200), pair('800', '380', 100, 200)]).uniformPriceRatio, null, 'ratios 2.00 and 2.11 are not one adjustment');
  assert.equal(classifyRestatement([pair('900', '450', 0, 200)]).uniformPriceRatio, null, 'a zero stored volume cannot be classified');
  // The price tolerance alone decides when the volume ratios agree exactly (0.5% of the mean ratio).
  assert.deepEqual([DAILY_BAR_POLICY.ratioPriceTolerance, DAILY_BAR_POLICY.ratioVolumeTolerance], [0.005, 0.01]);
  assert.equal(classifyRestatement([pair('900', '450', 100, 200), pair('800', '400', 100, 200), pair('905.4', '450', 100, 200)]).uniformPriceRatio, null,
    'price ratios 0.6% apart are not one adjustment');
  assert.equal(classifyRestatement([pair('900', '450', 100, 200), pair('901.8', '450', 100, 200)]).uniform, true, 'price ratios 0.2% apart are one adjustment');
});

test('FETCH-10 a split restatement keeps a differs bar a gap in history; other marks are reset to unchecked', async () => {
  const w = world();
  await w.run();
  w.clock.set(MORNING);
  w.kite.setOhlc('NSE:SYNA', 882.5);
  await w.run();
  assert.equal((await barOn(w.store, 'SYNA', '2026-10-12')).closeCheck, 'differs', 'the 886 candle missed the closing auction');
  assert.equal((await barOn(w.store, 'SYNA', '2026-10-09')).closeCheck, 'matches');
  w.kite.setThrough('2026-10-13');
  w.kite.restate(tokenOf('SYNA'), '2026-10-13');
  w.clock.set(DAY_AFTER);
  const after = await w.run();
  const entry = (await w.store.getFetchLog({ runId: after.runId })).find((e) => e.instrumentKey === keyOf('SYNA'));
  assert.deepEqual([entry.outcome, entry.restatement.uniform, entry.restatement.uniformPriceRatio], ['restated', true, '2.0000']);
  const twelfth = await barOn(w.store, 'SYNA', '2026-10-12');
  assert.deepEqual([twelfth.close, twelfth.revision, twelfth.closeCheck], ['443', 2, 'differs'], 'halving a candle does not add the auction it missed');
  assert.ok(!(await barsOf(w.store, 'SYNA', 'usable')).some((b) => b.sessionDate === '2026-10-12'), 'still a gap in history');
  assert.equal((await barOn(w.store, 'SYNA', '2026-10-09')).closeCheck, 'unchecked', 'a matches mark is reset with the restatement');
});

test('FETCH-11 a network error on stock 3 of 4 makes the run partial; the rerun fetches only that stock and ends equal to an uninterrupted run', async () => {
  const w = world();
  w.kite.fail({ token: tokenOf('SYNA'), network: true });
  const first = await w.run();
  assert.equal(first.status, 'partial');
  assert.equal(first.ok, false);
  const log = await w.store.getFetchLog({ runId: first.runId });
  assert.deepEqual(log.map((e) => [e.instrumentKey, e.outcome, e.errorCode]), [
    [keyOf('SYN&CO'), 'ok', null], [keyOf('SYN-AUTO'), 'ok', null], [keyOf('SYNA'), 'error', 'network_error'], [keyOf('SYNM'), 'ok', null],
  ]);
  assert.equal(await stateOf(w.store, 'SYNA'), null, 'nothing is written for the failed stock');
  assert.equal((await w.store.getRun(first.runId)).status, 'partial');

  w.clock.set('2026-10-12T22:10:00+05:30');
  const before = w.kite.historical().length;
  const rerun = await w.run();
  assert.equal(rerun.status, 'ok');
  const fetched = w.kite.historical().slice(before);
  assert.deepEqual(fetched.map((r) => r.path), [`/instruments/historical/${tokenOf('SYNA')}/day`]);

  const clean = world();
  await clean.run();
  for (const m of MEMBERS) {
    assert.equal((await stateOf(w.store, m.symbol)).fingerprint, (await stateOf(clean.store, m.symbol)).fingerprint, m.symbol);
    assert.deepEqual(rowsOf(await barsOf(w.store, m.symbol)), rowsOf(await barsOf(clean.store, m.symbol)));
  }

  // A slow run renews its 30-minute lease every 5 minutes.
  const slow = world();
  const spy = spyStore(slow.store);
  const slowFetch = async (url, init) => { slow.clock.advance(4 * 60 * 1000); return slow.kite.fetch(url, init); };
  const done = await slow.run(['--store', 'local'], { store: spy.store, fetchImpl: slowFetch });
  assert.equal(done.status, 'ok');
  const renewals = spy.calls.filter((c) => c.name === 'renewLease');
  assert.equal(renewals.length, 1, 'renewed before the third stock, 8 minutes in');
  assert.equal((await slow.store.getRun(done.runId)).status, 'ok');
  const begin = spy.calls.find((c) => c.name === 'beginRun').input;
  assert.equal(begin.leaseUntil - begin.startedAt, DAILY_BAR_POLICY.leaseMs);
});

test('FETCH-11 a fetch-log write that fails is no stock\'s error: the entries stay pending and are written later in the run', async () => {
  /** A 30-stock world (26 extra stocks Kite has no candles for) whose store refuses the first `failures` fetch-log writes. */
  async function logWorld(failures) {
    const job = makeJobEnv({ extraMembers: 26 });
    const clock = makeClock(EVENING);
    const kite = makeFakeKite({ candles: memberCandles(), ohlc: { 'NSE:SYNA': 900.35 }, through: '2026-10-12', now: clock.now });
    const local = makeLocalStore({ dir: job.storeDir, now: clock.now });
    const writes = [];
    let left = failures;
    const store = Object.freeze({
      ...local,
      async putFetchLog(entries) {
        writes.push(entries.map((e) => e.instrumentKey));
        if (left > 0) {
          left -= 1;
          throw new AdapterError({ code: 'http_error', area: 'Supabase', problem: 'synthetic 503 from the fetch-log write' });
        }
        return local.putFetchLog(entries);
      },
    });
    const lines = [];
    const result = main({ argv: ['--store', 'local'], env: job.env, print: (l) => lines.push(l), fetchImpl: kite.fetch, now: clock.now, sleep: clock.sleep,
      uuid: makeUuids(), store, provenance: 'synthetic', universeDir: job.universeDir });
    return { result, local, writes, lines };
  }
  const allKeys = [...MEMBERS.map((m) => m.symbol), ...Array.from({ length: 26 }, (_, i) => extraSymbol(i))].map(keyOf).sort();

  const once = await logWorld(1);
  const result = await once.result;
  assert.equal(result.status, 'ok', once.lines.join('\n'));
  assert.equal(result.counts.members, 30);
  assert.deepEqual([result.counts.fetched, result.counts.errors, result.counts.logRetries], [30, 0, 1], 'no stock is counted as an error');
  assert.equal(once.writes[0].length, DAILY_BAR_POLICY.flushEveryMembers, 'the first write comes after 25 stocks');
  assert.deepEqual(once.writes[1], [...once.writes[0], ...allKeys.filter((k) => !once.writes[0].includes(k))], 'the failed batch is written again with the rest');
  assert.ok(once.lines.some((l) => l.startsWith('Fetch log not saved yet: http_error · ')), once.lines.join('\n'));
  const log = await once.local.getFetchLog({ runId: result.runId });
  assert.deepEqual(log.map((e) => e.instrumentKey), allKeys, 'every entry is stored');
  assert.ok(log.every((e) => e.outcome !== 'error'));
  for (const m of MEMBERS) assert.equal((await once.local.getSeriesStates()).get(keyOf(m.symbol)).lastOutcome, 'ok', m.symbol);
  assert.equal((await once.local.getRun(result.runId)).status, 'ok');

  const always = await logWorld(Infinity);
  await assert.rejects(always.result, (e) => e instanceof AdapterError && e.code === 'http_error');
  const runs = await always.local.status();
  assert.equal(runs.lastRun.status, 'failed', 'a log that can never be written fails the run at its end');
  assert.equal(always.writes.length, 2, 'after 25 stocks, then all 30 entries at the end');
  assert.equal(always.writes.at(-1).length, 30);
});

test('FETCH-12 a bad candle writes nothing for its stock while the others succeed; a float with more than 8 decimals keeps the existing bars', async () => {
  const w = world();
  w.kite.setCandle(tokenOf('SYN-AUTO'), '2026-06-01', ['2026-06-01T00:00:00+0530', 900, 910, 905, 908, 100]);
  const result = await w.run();
  assert.equal(result.status, 'partial');
  const log = await w.store.getFetchLog({ runId: result.runId });
  const bad = log.find((e) => e.instrumentKey === keyOf('SYN-AUTO'));
  assert.equal(bad.outcome, 'error');
  assert.equal(bad.errorCode, 'bad_candle');
  assert.ok(bad.errorMessage.includes(': bar_invalid'), bad.errorMessage);
  assert.equal(await stateOf(w.store, 'SYN-AUTO'), null);
  assert.equal((await w.store.getSeriesStates()).size, 3);
  assert.ok(w.lines.some((l) => l.startsWith('SYN-AUTO: bad_candle')));

  const f = world();
  await f.run();
  const kept = await barsOf(f.store, 'SYNM');
  const keptState = await stateOf(f.store, 'SYNM');
  const c = f.kite.candleOf(tokenOf('SYNM'), '2026-10-12');
  f.kite.setCandle(tokenOf('SYNM'), '2026-10-12', [c[0], c[1], c[2], c[3], 900.123456789, c[5]]);
  f.clock.set(MORNING);
  const morning = await f.run();
  assert.equal(morning.status, 'partial');
  const entry = (await f.store.getFetchLog({ runId: morning.runId })).find((e) => e.instrumentKey === keyOf('SYNM'));
  assert.equal(entry.errorCode, 'bad_candle');
  assert.ok(/candle \d+: float_price/.test(entry.errorMessage), entry.errorMessage);
  const after = await barsOf(f.store, 'SYNM');
  assert.deepEqual(rowsOf(after), rowsOf(kept), 'the existing bars are kept');
  const state = await stateOf(f.store, 'SYNM');
  assert.equal(state.fingerprint, keptState.fingerprint);
  assert.equal(state.lastOutcome, 'error');
  assert.equal(state.lastRunId, morning.runId);
  assert.equal(state.fetchedThrough, '2026-10-11', 'the failed stock is fetched again next run');
  assert.equal((await stateOf(f.store, 'SYNA')).lastSession, '2026-10-12');
});

test('FETCH-13 only day candles and /quote/ohlc are requested; a dry run writes nothing, takes no lock and prints the plan', async () => {
  const w = world();
  await w.run();
  w.clock.set(MORNING);
  await w.run();
  await w.run(['--store', 'local', '--reconcile']);
  assert.ok(w.kite.requests.length > 8);
  for (const r of w.kite.requests) {
    assert.ok(/^\/instruments\/historical\/[0-9]+\/day$/.test(r.path) || r.path === '/quote/ohlc', r.path);
    assert.equal(r.method, 'GET');
    assert.ok(r.authorized);
  }

  const fresh = world();
  const plan = await fresh.run(['--dry-run'], { store: undefined });
  assert.equal(plan.status, 'dry-run');
  assert.equal(plan.runId, null);
  assert.equal(plan.counts.backfill, 4);
  assert.equal(fresh.kite.requests.length, 0, 'a dry run makes no Kite call');
  assert.ok(!existsSync(fresh.job.storeDir), 'no store folder is created');
  assert.ok(fresh.lines[0].startsWith('Daily bars plan · 12 Oct 2026 · final through 11 Oct 2026 · 4 stocks of universe-2026-10-12'), fresh.lines[0]);
  assert.ok(fresh.lines.includes('  SYNA · backfill 2023-10-12 to 2026-10-11'), fresh.lines.join('\n'));
  assert.equal(fresh.lines.at(-1), 'Dry run: nothing was fetched or written.');

  const local = await fresh.run(['--dry-run', '--store', 'local'], { store: undefined });
  assert.equal(local.counts.backfill, 4);
  assert.ok(!existsSync(fresh.job.storeDir), 'opening the local store for a plan writes nothing');

  w.clock.set('2026-10-13T09:00:00+05:30');
  const spy = spyStore(w.store);
  const files = readdirSync(w.job.storeDir).sort();
  const runsBefore = (await w.store.status()).counts.fetch_runs;
  const dry = await w.run(['--dry-run'], { store: spy.store });
  assert.equal(dry.counts.skip, 4);
  assert.deepEqual(spy.calls, [], 'no beginRun, no write');
  assert.deepEqual(readdirSync(w.job.storeDir).sort(), files);
  assert.ok(!files.some((n) => n.startsWith('lock-')));
  assert.equal((await w.store.status()).counts.fetch_runs, runsBefore);
  assert.ok(w.lines.includes('  SYNA · skip · up to date through 2026-10-12'));
});

test('FETCH-14 without the storage acknowledgement the job refuses with terms_not_acknowledged before any fetch; a dry run does not need it', async () => {
  const w = world({ ack: false });
  await assert.rejects(w.run(), (e) => e instanceof AdapterError && e.code === 'terms_not_acknowledged' && e.message.includes('storage:ack'));
  assert.equal(w.kite.requests.length, 0);
  assert.ok(!existsSync(w.job.storeDir));
  const plan = await w.run(['--dry-run']);
  assert.equal(plan.status, 'dry-run');
  assert.equal(plan.counts.backfill, 4);
  assert.equal(w.kite.requests.length, 0);

  const noSession = makeJobEnv({ session: false });
  const clock = makeClock(EVENING);
  const kite = makeFakeKite({ candles: memberCandles(), now: clock.now });
  await assert.rejects(main({ argv: ['--store', 'local'], env: noSession.env, print: () => {}, fetchImpl: kite.fetch, now: clock.now, sleep: clock.sleep,
    store: makeLocalStore({ dir: noSession.storeDir, now: clock.now }), provenance: 'synthetic', universeDir: noSession.universeDir }),
  (e) => e instanceof AdapterError && e.code === 'kite_session' && e.message.includes('kite:login'));
  assert.equal(kite.requests.length, 0);
});

test('FETCH-15 a stored bar absent from a reconcile fetch is kept with missingInSourceSince D and left out of usable reads', async () => {
  const w = world();
  await w.run();
  w.kite.removeCandle(tokenOf('SYNA'), '2026-03-02');
  w.clock.set(MORNING);
  const result = await w.run(['--store', 'local', '--reconcile']);
  assert.equal(result.status, 'ok');
  const entry = (await w.store.getFetchLog({ runId: result.runId })).find((e) => e.instrumentKey === keyOf('SYNA'));
  assert.deepEqual([entry.mode, entry.outcome, entry.barsMissingInSource, entry.barsNew], ['reconcile', 'ok', 1, 1]);
  const all = await barsOf(w.store, 'SYNA');
  const gone = all.find((b) => b.sessionDate === '2026-03-02');
  assert.equal(gone.missingInSourceSince, '2026-10-13');
  const usable = await barsOf(w.store, 'SYNA', 'usable');
  assert.ok(!usable.some((b) => b.sessionDate === '2026-03-02'));
  assert.equal(usable.length, all.length - 1);
  const state = await stateOf(w.store, 'SYNA');
  assert.equal(state.currentVersion, 1, 'a missing bar is marked in place');
  assert.equal(state.fingerprint, barRowsFingerprint(rowsOf(all)), 'the fingerprint covers every row of the version');
  assert.ok(Date.parse(state.lastReconcileAt) >= Date.parse(MORNING), 'the reconcile is recorded');

  w.kite.setCandle(tokenOf('SYNA'), '2026-03-02', ['2026-03-02T00:00:00+0530', Number(gone.open), Number(gone.high), Number(gone.low), Number(gone.close), gone.volume]);
  w.clock.set('2026-10-13T09:30:00+05:30');
  await w.run(['--store', 'local', '--reconcile']);
  assert.equal((await barsOf(w.store, 'SYNA')).find((b) => b.sessionDate === '2026-03-02').missingInSourceSince, null, 'a bar Kite returns again is back in the source');
});

test('FETCH-15 an empty or cut-short Kite answer is refused as an error: no stored bar is marked missing in source', async () => {
  const token = tokenOf('SYNA');
  const empty = { status: 'success', data: { candles: [] } };
  for (const argv of [['--store', 'local'], ['--store', 'local', '--reconcile']]) {
    const w = world();
    await w.run();
    const kept = await barsOf(w.store, 'SYNA');
    const keptState = await stateOf(w.store, 'SYNA');
    w.clock.set(MORNING);
    w.kite.fail({ token, status: 200, body: empty });
    const result = await w.run(argv);
    assert.equal(result.status, 'partial', argv.join(' '));
    const entry = (await w.store.getFetchLog({ runId: result.runId })).find((e) => e.instrumentKey === keyOf('SYNA'));
    assert.deepEqual([entry.outcome, entry.errorCode, entry.barsMissingInSource], ['error', 'http_error', 0]);
    assert.ok(/Kite returned no candles for a window holding \d+ stored bars/.test(entry.errorMessage), entry.errorMessage);
    const after = await barsOf(w.store, 'SYNA');
    assert.deepEqual(after, kept, 'nothing is marked or written');
    assert.equal((await barsOf(w.store, 'SYNA', 'usable')).length, kept.length);
    const state = await stateOf(w.store, 'SYNA');
    assert.deepEqual([state.fingerprint, state.fetchedThrough, state.lastReconcileAt, state.lastOutcome],
      [keptState.fingerprint, keptState.fetchedThrough, keptState.lastReconcileAt, 'error'], 'the reconcile is not recorded, so it is tried again');
    assert.equal((await stateOf(w.store, 'SYNM')).lastSession, '2026-10-12', 'the other stocks still move on');
  }

  // A reconcile answer that starts in 2026 leaves out most of the window.
  const w = world();
  await w.run();
  w.clock.set(MORNING);
  w.kite.fail({ token, status: 200, body: { status: 'success', data: { candles: memberCandles()[String(token)].filter((c) => c[0] >= '2026-01-01') } } });
  const cut = await w.run(['--store', 'local', '--reconcile']);
  const entry = (await w.store.getFetchLog({ runId: cut.runId })).find((e) => e.instrumentKey === keyOf('SYNA'));
  assert.deepEqual([entry.outcome, entry.errorCode], ['error', 'http_error']);
  assert.ok(/Kite left out [0-9,]+ of the [0-9,]+ stored bars of 2023-10-13 to 2026-10-12/.test(entry.errorMessage), entry.errorMessage);
  assert.ok((await barsOf(w.store, 'SYNA')).every((b) => b.missingInSourceSince === null));

  // The threshold: one missing bar is always taken as missing in source; more than 5% of the window, or every bar, is refused.
  const held = (n) => Array.from({ length: n }, (_, i) => ({ sessionDate: `2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, missingInSourceSince: null }));
  const rowsWithout = (bars, k) => bars.slice(k).map((b) => ({ date: b.sessionDate }));
  const window = { from: '2026-01-01', to: '2026-12-31' };
  const eleven = held(11);
  assert.doesNotThrow(() => assertAnswerCovers(eleven, rowsWithout(eleven, 1), window));
  assert.throws(() => assertAnswerCovers(eleven, rowsWithout(eleven, 2), window), (e) => e instanceof AdapterError && e.code === 'http_error');
  assert.throws(() => assertAnswerCovers(eleven, [], window), (e) => e.code === 'http_error' && e.message.includes('no candles for a window holding 11 stored bars'));
  const many = held(280);
  assert.doesNotThrow(() => assertAnswerCovers(many, rowsWithout(many, 14), window), '14 of 280 is 5%');
  assert.throws(() => assertAnswerCovers(many, rowsWithout(many, 15), window), (e) => e.code === 'http_error' && e.message.includes('left out 15 of the 280 stored bars'));
  const marked = many.map((b, i) => (i < 100 ? { ...b, missingInSourceSince: '2026-10-01' } : b));
  assert.doesNotThrow(() => assertAnswerCovers(marked, rowsWithout(marked, 100), window), 'bars already marked missing are not counted');
  assert.doesNotThrow(() => assertAnswerCovers([], [], window), 'nothing stored, nothing to lose');
  assert.doesNotThrow(() => assertAnswerCovers(eleven, [], { from: '2027-01-01', to: '2027-01-31' }), 'no stored bar in the window');
});

test('FETCH-16 a reconcile whose first session is older than the window minus slack writes a new version without the old bars', async () => {
  const w = world();
  await w.run();
  w.clock.set(MORNING);
  w.job.env.MX_HISTORY_DAYS = '1000';
  const result = await w.run(['--store', 'local', '--reconcile']);
  assert.equal(result.status, 'ok');
  for (const m of MEMBERS) {
    const state = await stateOf(w.store, m.symbol);
    const bars = await barsOf(w.store, m.symbol);
    assert.equal(state.currentVersion, 2, m.symbol);
    assert.equal(bars[0].sessionDate, '2024-01-17', 'D minus 1,000 days');
    assert.equal(state.firstSession, '2024-01-17');
    assert.equal(bars.at(-1).sessionDate, '2026-10-12');
    assert.equal(state.fingerprint, barRowsFingerprint(rowsOf(bars)));
  }
  const entry = (await w.store.getFetchLog({ runId: result.runId })).find((e) => e.instrumentKey === keyOf('SYNA'));
  assert.deepEqual([entry.mode, entry.outcome, entry.barsRestated, entry.restatement], ['reconcile', 'ok', 0, null]);
  assert.equal((await w.store.status()).counts.daily_bars, MEMBERS.length * (await barsOf(w.store, 'SYNA')).length, 'older versions are deleted');
});

test('FETCH-17 stored rows, series and the universe mirror carry the injected provenance', async () => {
  const w = world();
  await w.run();
  for (const m of MEMBERS) {
    assert.equal((await stateOf(w.store, m.symbol)).provenance, 'synthetic');
    for (const bar of await barsOf(w.store, m.symbol)) assert.equal(bar.provenance, 'synthetic');
  }
  assert.equal((await w.store.getUniverseSnapshot({ onOrBefore: '2026-10-12' })).provenance, 'synthetic');
  w.clock.set(MORNING);
  await w.run(['--store', 'local', '--reconcile']);
  for (const bar of await barsOf(w.store, 'SYNA')) assert.equal(bar.provenance, 'synthetic');
});

test('FETCH-18 the universe is mirrored to the store: written, then unchanged on a rerun', async () => {
  const w = world();
  const ancient = { ...universeRowFor(syntheticUniverse('2026-10-12'), 'synthetic'), snapshotDate: '2023-10-02' };
  await w.store.putUniverseSnapshot(ancient);
  const first = await w.run();
  assert.equal(first.counts.universe, 'written');
  assert.equal(first.counts.prunedUniverse, 1, 'snapshots older than the history window are pruned');
  assert.equal(await w.store.getUniverseSnapshot({ onOrBefore: '2026-01-01' }), null);
  assert.ok(w.lines.includes('Universe 2026-10-12 · 4 stocks · written in the local store'));
  const row = await w.store.getUniverseSnapshot({ onOrBefore: '2026-10-12' });
  const universe = syntheticUniverse('2026-10-12');
  assert.equal(row.contentHash, universe.contentHash);
  assert.equal(row.memberCount, 4);
  assert.equal(row.document.members.length, 4);
  w.clock.set('2026-10-12T22:30:00+05:30');
  const again = await w.run();
  assert.equal(again.counts.universe, 'unchanged');
  w.clock.set(MORNING);
  const next = await w.run();
  assert.equal(next.counts.universe, 'unchanged', 'the 12 Oct snapshot serves the next morning too');
  assert.deepEqual(universeRowFor(universe, 'synthetic').document, universe);
  // Retention (D46): snapshots before the history window and runs older than 90 days.
  assert.equal(DAILY_BAR_POLICY.runsRetentionDays, 90);
  const spy = spyStore(w.store);
  await w.run(['--store', 'local'], { store: spy.store });
  assert.deepEqual(spy.calls.filter((c) => c.name === 'prune').map((c) => c.input), [{ universeBefore: '2023-10-13', runsBefore: '2026-07-15' }]);
});

test('FETCH-7 planFor, reconcileDue and diffWindow follow the plan rules', () => {
  const D = '2026-10-13';
  const asOfMs = Date.parse('2026-10-13T08:30:00+05:30');
  const ctx = { D, endDate: '2026-10-12', asOfMs, historyDays: 1096 };
  assert.deepEqual(planFor(null, ctx), { mode: 'backfill', from: '2023-10-13', to: '2026-10-12' });
  const state = { instrumentKey: 'NSE:EQ:SYNA:EQ', lastSession: '2026-10-09', fetchedThrough: '2026-10-11', lastReconcileAt: '2026-10-12T16:30:00.000Z' };
  assert.deepEqual(planFor(state, ctx), { mode: 'incremental', from: '2026-09-25', to: '2026-10-12' });
  assert.deepEqual(planFor({ ...state, fetchedThrough: '2026-10-12' }, ctx), { mode: 'skip', from: null, to: null });
  assert.deepEqual(planFor(state, { ...ctx, forceReconcile: true }), { mode: 'reconcile', from: '2023-10-13', to: '2026-10-12' });
  assert.deepEqual(planFor({ ...state, lastReconcileAt: null, fetchedThrough: '2026-10-12' }, ctx).mode, 'reconcile');
  assert.deepEqual(planFor({ ...state, lastSession: '2023-09-01' }, ctx), { mode: 'incremental', from: '2023-10-13', to: '2026-10-12' }, 'never before the window');
  const tenDays = new Date(asOfMs - 10 * 86400000).toISOString();
  assert.equal(reconcileDue({ ...state, lastReconcileAt: tenDays }, { D, asOfMs }), true);
  const sevenDays = new Date(asOfMs - 7 * 86400000).toISOString();
  const sixDays = new Date(asOfMs - 6 * 86400000).toISOString();
  assert.equal(reconcileDue({ ...state, lastReconcileAt: sixDays }, { D, asOfMs }), false);
  const slot = reconcileSlot('NSE:EQ:SYNA:EQ');
  assert.ok(Number.isInteger(slot) && slot >= 0 && slot < 2 ** 32);
  const dueDays = [];
  for (let k = 0; k < 7; k += 1) {
    const day = `2026-10-${String(13 + k).padStart(2, '0')}`;
    const ms = Date.parse(`${day}T08:30:00+05:30`);
    if (reconcileDue({ ...state, lastReconcileAt: new Date(ms - 7 * 86400000).toISOString() }, { D: day, asOfMs: ms })) dueDays.push(day);
  }
  assert.equal(dueDays.length, 1, 'between 7 and 10 days, a stock reconciles on one weekday slot');
  assert.equal(typeof reconcileDue({ ...state, lastReconcileAt: sevenDays }, { D, asOfMs }), 'boolean');

  const bar = (d, close, over = {}) => ({ sessionDate: d, open: '10', high: '12', low: '9', close, volume: 5, missingInSourceSince: null, ...over });
  const stored = [bar('2026-10-01', '11'), bar('2026-10-02', '11'), bar('2026-10-05', '11', { missingInSourceSince: '2026-10-08' }), bar('2026-10-06', '11')];
  const row = (d, close, volume = 5) => ({ date: d, open: '10', high: '12', low: '9', close, volume });
  const diff = diffWindow(stored, [row('2026-10-02', '11.5'), row('2026-10-05', '11'), row('2026-10-07', '11')], { from: '2026-10-01', to: '2026-10-07' });
  assert.deepEqual(diff.newRows.map((r) => r.date), ['2026-10-07']);
  assert.deepEqual(diff.restatedPairs.map((p) => p.stored.sessionDate), ['2026-10-02']);
  assert.deepEqual(diff.missingInSource.map((b) => b.sessionDate), ['2026-10-01', '2026-10-06']);
  assert.deepEqual(diff.reappeared.map((b) => b.sessionDate), ['2026-10-05']);
  const inner = diffWindow(stored, [row('2026-10-02', '11.0')]);
  assert.deepEqual([inner.restatedPairs.length, inner.missingInSource.length], [0, 0], 'equal by value; the default window is the fetched range');
  assert.equal(diffWindow(stored, [row('2026-10-02', '11', 6)]).restatedPairs.length, 1, 'a volume change is a restatement');
});
