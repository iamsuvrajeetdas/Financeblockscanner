// One conformance suite for every HistoryStore (local files and Supabase over
// the fake PostgREST): runContract(t, makeStore) adds subtests to test context t.
// makeStore({ clock }) returns { store, ... } for a fresh, empty store.
import assert from 'node:assert/strict';
import { makeStoredBar, makeSeriesState, makeUniverseRow, makeCachedResult } from '../../adapters/storage/rows.js';

export const RUN_1 = '11111111-1111-4111-8111-111111111111';
export const RUN_2 = '22222222-2222-4222-8222-222222222222';
export const RUN_3 = '33333333-3333-4333-8333-333333333333';
export const RUN_4 = '44444444-4444-4444-8444-444444444444';
export const START = '2026-10-12T16:30:00.000Z';
const MIN = 60 * 1000;

/** A settable clock: now() returns epoch ms. */
export function makeClock(iso = START) {
  let ms = Date.parse(iso);
  return { now: () => ms, set: (text) => { ms = Date.parse(text); }, advance: (delta) => { ms += delta; }, iso: (delta = 0) => new Date(ms + delta).toISOString() };
}

/** n weekday dates from `from` (inclusive), ascending. */
export function weekdays(from, n) {
  const out = [];
  let d = new Date(`${from}T12:00:00Z`);
  while (out.length < n) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) out.push(d.toISOString().slice(0, 10));
    d = new Date(d.getTime() + 24 * 60 * 60 * 1000);
  }
  return out;
}

/** A valid StoredBar input; prices step with `i` so every bar differs. */
export function barInput(date, i = 0, over = {}) {
  const base = 1000 + i;
  return {
    sessionDate: date, open: `${base}.05`, high: `${base + 2}.1`, low: `${base - 1}.5`, close: `${base + 1}.75`, volume: 100000 + i,
    closeCheck: 'unchecked', missingInSourceSince: null, revision: 1, firstRetrievedAt: START, retrievedAt: START, runId: RUN_1, provenance: 'synthetic', ...over,
  };
}

export function barsFor(dates, over = {}) {
  return dates.map((d, i) => barInput(d, i, over));
}

export function stateFor(symbol, bars, over = {}) {
  const dates = bars.map((b) => b.sessionDate).sort();
  return {
    instrumentKey: `NSE:EQ:${symbol}:EQ`, symbol, instrumentToken: 348929, currentVersion: 1, fingerprint: '0123456789abcdef',
    firstSession: dates[0], lastSession: dates[dates.length - 1], fetchedThrough: dates[dates.length - 1], fetchedAt: START,
    lastReconcileAt: null, lastRunId: RUN_1, lastOutcome: 'ok', provenance: 'synthetic', ...over,
  };
}

export function universeInput(date, over = {}) {
  return {
    snapshotDate: date, universeRule: 'fo-stock-universe-1', contentHash: 'a'.repeat(64), memberCount: 2,
    document: { members: [{ symbol: 'HINDALCO', token: 348929 }, { symbol: 'M&M', token: 519937 }], rule: 'fo-stock-universe-1', snapshotDate: date },
    builtAt: '2026-10-12T15:00:00.000Z', availableAt: '2026-10-12T14:45:00.000Z', provenance: 'synthetic', ...over,
  };
}

export function resultInput(symbol, over = {}) {
  return {
    instrumentKey: `NSE:EQ:${symbol}:EQ`, ruleVersion: 'hist-daily-1', resultKind: 'comparison', asOfDate: '2026-10-12', referenceDate: '2026-10-09',
    seriesFingerprint: '0123456789abcdef', calendarFingerprint: 'fedcba9876543210', cacheKey: `hist:NSE%3AEQ%3A${symbol}%3AEQ:2026-10-09:hist-daily-1:x`,
    engineVersion: 'hist-engine-1', result: { status: 'ok', counts: { found: 7, matured: 7, pending: 0 }, medianChangePpm: -1234, note: 'adjusted close' },
    computedAt: START, provenance: 'synthetic', ...over,
  };
}

export function logInput(runId, symbol, over = {}) {
  return {
    runId, instrumentKey: `NSE:EQ:${symbol}:EQ`, mode: 'backfill', requestedFrom: '2023-10-12', requestedTo: '2026-10-09', kiteRequests: 1,
    outcome: 'ok', barsNew: 740, maxPriceScale: 2, closeCheck: 'unchecked', startedAt: START, finishedAt: START, ...over,
  };
}

export function runInput(runId, job = 'daily-bars', clock = makeClock(), over = {}) {
  return { runId, job, startedAt: clock.iso(), leaseUntil: clock.iso(30 * MIN), sourceVersion: 'daily-bars-1', args: { symbols: ['HINDALCO'] }, ...over };
}

/** Assert a promise rejects with an AdapterError or ContractError of `code`. */
/** A call seal for `date` on `prevHash`; the hash is `fill` repeated. */
export function sealInput(date, prevHash, fill, over = {}) {
  return {
    ruleSetId: 'rs-0123456789ab', dataDate: date, sealJson: `{"dataDate":"${date}","note":"₹ \\"exact\\" text"}`, hash: fill.repeat(64), prevHash,
    sealedAt: '2026-10-13T03:00:00.000Z', ...over,
  };
}

export async function rejectsCode(promise, code, message) {
  await assert.rejects(promise, (error) => {
    assert.equal(error?.code, code, `${message ?? 'expected'} ${code}, got ${error?.code}: ${error?.message}`);
    return true;
  });
}

const sortedBars = (inputs) => inputs.map((b) => makeStoredBar(b)).sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1));

/** STORE-8: the HistoryStore conformance suite. */
export async function runContract(t, makeStore) {
  await t.test('ready reports migration 002 and status starts empty', async () => {
    const { store } = await makeStore({ clock: makeClock() });
    assert.deepEqual(await store.ready(), { migration: '002' });
    const status = await store.status();
    assert.equal(status.kind, store.kind);
    assert.equal(typeof store.where, 'string');
    assert.equal(status.migration, '002');
    assert.equal(status.lastRun, null);
    for (const [table, n] of Object.entries(status.counts)) if (table !== 'schema_migrations') assert.equal(n, 0, table);
    assert.equal(await store.latestBarSession(), null);
  });

  await t.test('replaceSeries v1 then getBars round-trips in ascending order, with provenance', async () => {
    const { store } = await makeStore({ clock: makeClock() });
    const dates = weekdays('2026-09-01', 12);
    const inputs = barsFor(dates);
    inputs[3] = { ...inputs[3], open: '295.3333', high: '300', low: '0.05', close: '1.10' };
    const state = stateFor('HINDALCO', inputs);
    const shuffled = [...inputs].reverse();
    assert.deepEqual(await store.replaceSeries({ state, bars: shuffled }), { written: 12, deleted: 0 });
    const got = await store.getBars({ instrumentKey: state.instrumentKey, include: 'all' });
    assert.deepEqual(got.state, makeSeriesState(state));
    assert.deepEqual(got.bars, sortedBars(inputs));
    assert.deepEqual(got.bars.map((b) => b.sessionDate), dates);
    assert.equal(got.bars[3].open, '295.3333');
    assert.equal(got.bars[3].close, '1.10');
    assert.ok(got.bars.every((b) => b.provenance === 'synthetic'));
    const window = await store.getBars({ instrumentKey: state.instrumentKey, from: dates[2], to: dates[5], include: 'all' });
    assert.deepEqual(window.bars.map((b) => b.sessionDate), dates.slice(2, 6));
    assert.deepEqual(await store.getBars({ instrumentKey: 'NSE:EQ:NOPE:EQ' }), { state: null, bars: [] });
    assert.equal(await store.latestBarSession(), dates[11]);
    const observed = barsFor(weekdays('2026-09-01', 3), { provenance: 'observed' });
    await store.replaceSeries({ state: stateFor('M&M', observed, { provenance: 'observed' }), bars: observed });
    const back = await store.getBars({ instrumentKey: 'NSE:EQ:M&M:EQ' });
    assert.equal(back.state.provenance, 'observed');
    assert.ok(back.bars.every((b) => b.provenance === 'observed'));
  });

  await t.test("'usable' hides differs and missing bars and 'all' shows them; markBars counts", async () => {
    const { store } = await makeStore({ clock: makeClock() });
    const dates = weekdays('2026-09-01', 6);
    const inputs = barsFor(dates);
    const state = stateFor('HINDALCO', inputs);
    await store.replaceSeries({ state, bars: inputs });
    const marked = await store.markBars({
      instrumentKey: state.instrumentKey, version: 1,
      updates: [{ sessionDate: dates[1], closeCheck: 'differs' }, { sessionDate: dates[2], missingInSourceSince: '2026-10-12' }, { sessionDate: dates[5], closeCheck: 'matches' }],
    });
    assert.deepEqual(marked, { updated: 3 });
    const usable = await store.getBars({ instrumentKey: state.instrumentKey });
    assert.deepEqual(usable.bars.map((b) => b.sessionDate), [dates[0], dates[3], dates[4], dates[5]]);
    assert.equal(usable.bars[3].closeCheck, 'matches');
    const all = await store.getBars({ instrumentKey: state.instrumentKey, include: 'all' });
    assert.equal(all.bars.length, 6);
    assert.equal(all.bars[1].closeCheck, 'differs');
    assert.equal(all.bars[2].missingInSourceSince, '2026-10-12');
    await rejectsCode(store.markBars({ instrumentKey: state.instrumentKey, version: 2, updates: [{ sessionDate: dates[0], closeCheck: 'matches' }] }), 'series_conflict');
    await rejectsCode(store.markBars({ instrumentKey: state.instrumentKey, version: 1, updates: [{ sessionDate: dates[0], missingInSourceSince: dates[0] }] }), 'time_order');
    await assert.rejects(store.getBars({ instrumentKey: state.instrumentKey, include: 'some' }), (e) => e.code === 'bad_enum');
  });

  await t.test('an identical append changes nothing; a new append extends the series; versions are enforced', async () => {
    const { store } = await makeStore({ clock: makeClock() });
    const dates = weekdays('2026-09-01', 8);
    const inputs = barsFor(dates.slice(0, 6));
    const state = stateFor('HINDALCO', inputs);
    await rejectsCode(store.appendBars({ state, bars: inputs }), 'series_conflict', 'append before any version');
    await store.replaceSeries({ state, bars: inputs });
    const before = await store.getBars({ instrumentKey: state.instrumentKey, include: 'all' });
    const countsBefore = (await store.status()).counts;
    assert.deepEqual(await store.appendBars({ state, bars: inputs }), { written: 6 });
    assert.deepEqual(await store.getBars({ instrumentKey: state.instrumentKey, include: 'all' }), before);
    assert.deepEqual((await store.status()).counts, countsBefore);
    const more = barsFor(dates).slice(6);
    const extended = stateFor('HINDALCO', [...inputs, ...more], { fingerprint: '1111222233334444' });
    await store.appendBars({ state: extended, bars: more });
    const after = await store.getBars({ instrumentKey: state.instrumentKey, include: 'all' });
    assert.deepEqual(after.bars.map((b) => b.sessionDate), dates);
    assert.equal(after.state.fingerprint, '1111222233334444');
    assert.equal(after.state.lastSession, dates[7]);
    await rejectsCode(store.appendBars({ state: { ...extended, currentVersion: 2 }, bars: more }), 'series_conflict');
    await assert.rejects(store.appendBars({ state: extended, bars: [more[0], more[0]] }), /two bars share session/);
  });

  await t.test('replaceSeries writes v2, switches the pointer and deletes v1', async () => {
    const { store } = await makeStore({ clock: makeClock() });
    const v1 = barsFor(weekdays('2026-09-01', 10));
    const state1 = stateFor('HINDALCO', v1);
    await store.replaceSeries({ state: state1, bars: v1 });
    const v2 = barsFor(weekdays('2026-09-03', 7), { revision: 2 });
    const state2 = stateFor('HINDALCO', v2, { currentVersion: 2, fingerprint: 'abcdefabcdefabcd', lastOutcome: 'restated', lastReconcileAt: START });
    assert.deepEqual(await store.replaceSeries({ state: state2, bars: v2 }), { written: 7, deleted: 10 });
    const got = await store.getBars({ instrumentKey: state1.instrumentKey, include: 'all' });
    assert.equal(got.state.currentVersion, 2);
    assert.equal(got.state.lastReconcileAt, START);
    assert.deepEqual(got.bars, sortedBars(v2));
    assert.equal((await store.status()).counts.daily_bars, 7);
    await rejectsCode(store.replaceSeries({ state: state2, bars: v2 }), 'series_conflict', 'same version again');
    await rejectsCode(store.replaceSeries({ state: { ...state2, currentVersion: 4 }, bars: v2 }), 'series_conflict', 'skipping a version');
    await rejectsCode(store.replaceSeries({ state: stateFor('ITC', v1, { currentVersion: 2 }), bars: v1 }), 'series_conflict', 'a first version that is not 1');
  });

  await t.test('getSeriesStates returns every state, or the asked keys', async () => {
    const { store } = await makeStore({ clock: makeClock() });
    for (const symbol of ['M&M', 'HINDALCO', 'ITC']) {
      const bars = barsFor(weekdays('2026-09-01', 2));
      await store.replaceSeries({ state: stateFor(symbol, bars), bars });
    }
    const all = await store.getSeriesStates();
    assert.deepEqual([...all.keys()], ['NSE:EQ:HINDALCO:EQ', 'NSE:EQ:ITC:EQ', 'NSE:EQ:M&M:EQ']);
    const some = await store.getSeriesStates({ instrumentKeys: ['NSE:EQ:M&M:EQ', 'NSE:EQ:NONE:EQ'] });
    assert.deepEqual([...some.keys()], ['NSE:EQ:M&M:EQ']);
    assert.equal(some.get('NSE:EQ:M&M:EQ').symbol, 'M&M');
  });

  await t.test('universe snapshots: written, unchanged, metadata-updated, duplicate_snapshot; newest on or before a date', async () => {
    const { store } = await makeStore({ clock: makeClock() });
    assert.equal(await store.getUniverseSnapshot({ onOrBefore: '2026-10-12' }), null);
    assert.deepEqual(await store.putUniverseSnapshot(universeInput('2026-10-09')), { status: 'written' });
    assert.deepEqual(await store.putUniverseSnapshot(universeInput('2026-10-09')), { status: 'unchanged' });
    assert.deepEqual(await store.putUniverseSnapshot(universeInput('2026-10-09', { builtAt: '2026-10-12T15:05:00.000Z' })), { status: 'metadata-updated' });
    await rejectsCode(store.putUniverseSnapshot(universeInput('2026-10-09', { contentHash: 'b'.repeat(64) })), 'duplicate_snapshot');
    await store.putUniverseSnapshot(universeInput('2026-10-12', { contentHash: 'c'.repeat(64) }));
    assert.equal(await store.getUniverseSnapshot({ onOrBefore: '2026-10-08' }), null);
    const mid = await store.getUniverseSnapshot({ onOrBefore: '2026-10-11' });
    assert.deepEqual(mid, makeUniverseRow(universeInput('2026-10-09', { builtAt: '2026-10-12T15:05:00.000Z' })));
    assert.equal((await store.getUniverseSnapshot({ onOrBefore: '2026-10-13' })).snapshotDate, '2026-10-12');
    assert.deepEqual(mid.document.members[1], { symbol: 'M&M', token: 519937 });
  });

  await t.test('results put and get, keyed by instrument, rule version and kind', async () => {
    const { store } = await makeStore({ clock: makeClock() });
    const key = { instrumentKey: 'NSE:EQ:HINDALCO:EQ', ruleVersion: 'hist-daily-1', resultKind: 'comparison' };
    assert.equal(await store.getResult(key), null);
    await store.putResult(resultInput('HINDALCO'));
    assert.deepEqual(await store.getResult(key), makeCachedResult(resultInput('HINDALCO')));
    await store.putResult(resultInput('HINDALCO', { resultKind: 'counts', referenceDate: null, result: { matched: 3 } }));
    await store.putResult(resultInput('HINDALCO', { result: { status: 'unavailable', reasonCode: 'bars_refused' } }));
    assert.deepEqual((await store.getResult(key)).result, { status: 'unavailable', reasonCode: 'bars_refused' });
    assert.deepEqual((await store.getResult({ ...key, resultKind: 'counts' })).result, { matched: 3 });
    assert.equal(await store.getResult({ ...key, ruleVersion: 'hist-daily-2' }), null);
    assert.equal((await store.status()).counts.computed_results, 2);
    await assert.rejects(store.putResult(resultInput('HINDALCO', { result: { ratio: 2.5 } })), (e) => e.code === 'bad_type');
  });

  await t.test('runs and the fetch log are written and read back', async () => {
    const clock = makeClock();
    const { store } = await makeStore({ clock });
    const begun = await store.beginRun(runInput(RUN_1, 'daily-bars', clock));
    assert.equal(begun.runId, RUN_1);
    assert.deepEqual(await store.putFetchLog([logInput(RUN_1, 'HINDALCO'), logInput(RUN_1, 'M&M', { outcome: 'error', errorCode: 'kite_rejected', errorMessage: 'Kite: bad token sb_secret_abcdefghijklmnopqrstuvwxyz' })]), { written: 2 });
    await store.putFetchLog([logInput(RUN_1, 'HINDALCO', { barsNew: 741 })]);
    const log = await store.getFetchLog({ runId: RUN_1 });
    assert.deepEqual(log.map((e) => [e.instrumentKey, e.barsNew, e.outcome]), [['NSE:EQ:HINDALCO:EQ', 741, 'ok'], ['NSE:EQ:M&M:EQ', 740, 'error']]);
    assert.ok(!log[1].errorMessage.includes('sb_secret_'), 'error messages are redacted');
    assert.equal((await store.status()).counts.fetch_log, 2);
    clock.advance(5 * MIN);
    assert.deepEqual(await store.finishRun({ runId: RUN_1, status: 'ok', counts: { members: 2 } }), { finished: true });
    const run = await store.getRun(RUN_1);
    assert.deepEqual([run.status, run.finishedAt, run.counts, run.args], ['ok', clock.iso(), { members: 2 }, { symbols: ['HINDALCO'] }]);
    assert.deepEqual((await store.status()).lastRun, run);
    assert.deepEqual(await store.finishRun({ runId: RUN_1, status: 'ok' }), { finished: false }, 'a finished run is not finished twice');
  });

  await t.test('prune deletes old snapshots and finished runs, and keeps running runs', async () => {
    const clock = makeClock('2026-06-01T04:00:00.000Z');
    const { store } = await makeStore({ clock });
    await store.beginRun(runInput(RUN_1, 'daily-bars', clock));
    await store.putFetchLog([logInput(RUN_1, 'HINDALCO')]);
    await store.finishRun({ runId: RUN_1, status: 'ok' });
    await store.beginRun(runInput(RUN_2, 'history', clock, { sourceVersion: 'history-1' }));
    await store.putUniverseSnapshot(universeInput('2023-10-01', { builtAt: '2023-10-01T05:00:00.000Z', availableAt: '2023-10-01T04:00:00.000Z' }));
    await store.putUniverseSnapshot(universeInput('2026-10-09'));
    clock.set('2026-10-12T16:30:00.000Z');
    await store.beginRun(runInput(RUN_3, 'daily-bars', clock));
    assert.deepEqual(await store.prune({ universeBefore: '2023-10-12', runsBefore: '2026-07-14' }), { universe: 1, runs: 1 });
    assert.equal(await store.getRun(RUN_1), null);
    assert.equal((await store.getRun(RUN_2)).status, 'running', 'a running run is never pruned');
    assert.equal((await store.getRun(RUN_3)).status, 'running');
    assert.deepEqual(await store.getFetchLog({ runId: RUN_1 }), []);
    const counts = (await store.status()).counts;
    assert.deepEqual([counts.universe_snapshots, counts.fetch_runs, counts.fetch_log], [1, 2, 0]);
  });

  await t.test('edge inputs behave alike: a repeated markBars date counts once, getResult checks its key before reading, a log for an unknown run is refused', async () => {
    const context = await makeStore({ clock: makeClock() });
    const { store } = context;
    const dates = weekdays('2026-09-01', 3);
    const inputs = barsFor(dates);
    const state = stateFor('HINDALCO', inputs);
    await store.replaceSeries({ state, bars: inputs });
    const marked = await store.markBars({
      instrumentKey: state.instrumentKey, version: 1,
      updates: [{ sessionDate: dates[0], closeCheck: 'matches' }, { sessionDate: dates[0], closeCheck: 'differs', missingInSourceSince: '2026-10-12' }, { sessionDate: dates[1], closeCheck: 'matches' }],
    });
    assert.deepEqual(marked, { updated: 2 }, 'each session date is counted once');
    const all = (await store.getBars({ instrumentKey: state.instrumentKey, include: 'all' })).bars;
    assert.deepEqual(all.map((b) => [b.closeCheck, b.missingInSourceSince]), [['differs', '2026-10-12'], ['matches', null], ['unchecked', null]], 'a later value of a field wins');
    assert.deepEqual(await store.markBars({ instrumentKey: state.instrumentKey, version: 1, updates: [{ sessionDate: '2026-01-01', closeCheck: 'matches' }] }), { updated: 0 });

    const before = context.fake?.requests.length;
    const key = { instrumentKey: state.instrumentKey, ruleVersion: 'hist-daily-1', resultKind: 'comparison' };
    await rejectsCode(store.getResult({ instrumentKey: key.instrumentKey, resultKind: 'comparison' }), 'bad_type', 'a missing ruleVersion');
    await rejectsCode(store.getResult({ ...key, ruleVersion: 'bad version' }), 'bad_type');
    await rejectsCode(store.getResult({ ...key, resultKind: 'panel' }), 'bad_enum');
    await rejectsCode(store.getResult({ ...key, resultKind: undefined }), 'bad_enum');
    await rejectsCode(store.getResult({ ...key, instrumentKey: 'HINDALCO' }), 'bad_type');
    if (context.fake) assert.equal(context.fake.requests.length, before, 'a bad key is refused before any request');

    const counts = (await store.status()).counts;
    await assert.rejects(store.putFetchLog([logInput(RUN_4, 'HINDALCO')]), (e) => {
      assert.ok(e instanceof TypeError, `a TypeError, got ${e?.code}: ${e?.message}`);
      assert.equal(e.message, `fetch log entry for run ${RUN_4}, which is not in the run log; call beginRun first`);
      return true;
    });
    assert.deepEqual((await store.status()).counts, counts, 'nothing was written');
    assert.deepEqual(await store.putFetchLog([]), { written: 0 });
  });

  await t.test('beginRun defaults: a new run id, now, a 30-minute lease and the job\'s source version', async () => {
    const clock = makeClock();
    const { store } = await makeStore({ clock });
    const history = await store.beginRun({ job: 'history' });
    assert.match(history.runId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    const run = await store.getRun(history.runId);
    assert.deepEqual([run.job, run.status, run.startedAt, run.leaseUntil, run.sourceVersion, run.args], ['history', 'running', clock.iso(), clock.iso(30 * MIN), 'history-1', {}]);
    const bars = await store.beginRun({ runId: RUN_2, job: 'daily-bars' });
    const daily = await store.getRun(bars.runId);
    assert.deepEqual([daily.runId, daily.leaseUntil, daily.sourceVersion], [RUN_2, clock.iso(30 * MIN), 'daily-bars-1']);
    await rejectsCode(store.beginRun({ job: 'history' }), 'store_locked', 'the default lease holds the lock');
    clock.advance(30 * MIN + 1);
    assert.equal((await store.beginRun({ runId: RUN_3, job: 'history', sourceVersion: 'history-2' })).abandoned, 1);
    assert.equal((await store.getRun(RUN_3)).sourceVersion, 'history-2', 'a given source version is kept');
    await rejectsCode(store.beginRun({ job: 'backfill' }), 'bad_enum');
    await rejectsCode(store.beginRun({}), 'missing_field');
  });

  await t.test('seals are write-once: a second seal for the day, or on the same previous hash, is already_sealed; getSeals reads them in day order', async () => {
    const clock = makeClock('2026-10-13T03:00:05.000Z');
    const { store } = await makeStore({ clock });
    const first = sealInput('2026-10-12', '0'.repeat(64), 'a');
    const second = sealInput('2026-10-13', first.hash, 'b', { sealedAt: '2026-10-14T03:00:00.000Z' });
    assert.deepEqual(await store.putSeal(second), { written: 1 });
    clock.advance(MIN);
    assert.deepEqual(await store.putSeal(first), { written: 1 });
    const seals = await store.getSeals({ ruleSetId: 'rs-0123456789ab' });
    assert.deepEqual(seals, [{ ...first, insertedAt: '2026-10-13T03:01:05.000Z' }, { ...second, insertedAt: '2026-10-13T03:00:05.000Z' }],
      'the exact text comes back, with the store\'s insert time');
    await rejectsCode(store.putSeal({ ...first, hash: 'c'.repeat(64), prevHash: 'd'.repeat(64) }), 'already_sealed', 'the same data day');
    await rejectsCode(store.putSeal(sealInput('2026-10-14', '0'.repeat(64), 'e')), 'already_sealed', 'a fork on the same previous hash');
    assert.deepEqual(await store.getSeals({ ruleSetId: 'rs-ba9876543210' }), []);
    await rejectsCode(store.getSeals({ ruleSetId: 'rs-XYZ' }), 'bad_type', 'a bad rule set id, before any read');
    await rejectsCode(store.putSeal({ ...sealInput('2026-10-15', 'f'.repeat(64), '1'), sealJson: '[]' }), 'bad_type', 'a seal that is not object text');
    assert.equal((await store.status()).counts.call_seals, 2);
  });

  await t.test('purgeAll empties every table except schema_migrations', async () => {
    const clock = makeClock();
    const { store } = await makeStore({ clock });
    const bars = barsFor(weekdays('2026-09-01', 4));
    await store.replaceSeries({ state: stateFor('HINDALCO', bars), bars });
    await store.putSeal(sealInput('2026-10-12', '0'.repeat(64), 'a'));
    await store.putUniverseSnapshot(universeInput('2026-10-09'));
    await store.putResult(resultInput('HINDALCO'));
    await store.beginRun(runInput(RUN_1, 'daily-bars', clock));
    await store.putFetchLog([logInput(RUN_1, 'HINDALCO')]);
    await store.finishRun({ runId: RUN_1, status: 'ok' });
    await assert.rejects(store.purgeAll({ confirm: 'yes' }), TypeError);
    const deleted = await store.purgeAll({ confirm: 'delete-all' });
    assert.deepEqual(deleted, { call_seals: 1, computed_results: 1, daily_bars: 4, bar_series: 1, universe_snapshots: 1, fetch_log: 1, fetch_runs: 1 });
    for (const [table, n] of Object.entries((await store.status()).counts)) if (table !== 'schema_migrations') assert.equal(n, 0, table);
  });
}

/** STORE-9: the run lock, on any store. */
export async function lockContract(t, makeStore) {
  await t.test('a second run of a job is locked out; the same run id continues; another job is independent', async () => {
    const clock = makeClock();
    const { store } = await makeStore({ clock });
    await store.beginRun(runInput(RUN_1, 'daily-bars', clock));
    await rejectsCode(store.beginRun(runInput(RUN_2, 'daily-bars', clock)), 'store_locked');
    await assert.rejects(store.beginRun(runInput(RUN_2, 'daily-bars', clock)), /lease until 2026-10-12T17:00:00.000Z/);
    assert.deepEqual(await store.beginRun(runInput(RUN_1, 'daily-bars', clock)), { runId: RUN_1, abandoned: 0, resumed: true });
    const other = await store.beginRun(runInput(RUN_3, 'history', clock, { sourceVersion: 'history-1' }));
    assert.equal(other.runId, RUN_3);
  });

  await t.test('renewLease extends the lease; finishRun releases the lock', async () => {
    const clock = makeClock();
    const { store } = await makeStore({ clock });
    await store.beginRun(runInput(RUN_1, 'daily-bars', clock));
    clock.advance(25 * MIN);
    assert.deepEqual(await store.renewLease(RUN_1, clock.iso(30 * MIN)), { leaseUntil: clock.iso(30 * MIN) });
    clock.advance(10 * MIN);
    await rejectsCode(store.beginRun(runInput(RUN_2, 'daily-bars', clock)), 'store_locked', 'the renewed lease still holds');
    await store.finishRun({ runId: RUN_1, status: 'partial', errorCode: 'kite_rejected' });
    const next = await store.beginRun(runInput(RUN_2, 'daily-bars', clock));
    assert.deepEqual(next, { runId: RUN_2, abandoned: 0, resumed: false });
    const done = await store.getRun(RUN_1);
    assert.deepEqual([done.status, done.errorCode], ['partial', 'kite_rejected']);
  });

  await t.test('an expired lease is abandoned and the new run proceeds; the old run cannot renew', async () => {
    const clock = makeClock();
    const { store } = await makeStore({ clock });
    await store.beginRun(runInput(RUN_1, 'daily-bars', clock));
    clock.advance(31 * MIN);
    const next = await store.beginRun(runInput(RUN_2, 'daily-bars', clock));
    assert.equal(next.runId, RUN_2);
    assert.equal(next.abandoned, 1);
    const old = await store.getRun(RUN_1);
    assert.deepEqual([old.status, old.finishedAt], ['abandoned', clock.iso()]);
    await rejectsCode(store.renewLease(RUN_1, clock.iso(30 * MIN)), 'store_locked');
    assert.deepEqual(await store.finishRun({ runId: RUN_1, status: 'ok' }), { finished: false });
  });

  await t.test('purgeAll refuses while a lease is live', async () => {
    const clock = makeClock();
    const { store } = await makeStore({ clock });
    await store.beginRun(runInput(RUN_1, 'history', clock, { sourceVersion: 'history-1' }));
    await rejectsCode(store.purgeAll({ confirm: 'delete-all' }), 'store_locked');
    clock.advance(31 * MIN);
    const deleted = await store.purgeAll({ confirm: 'delete-all' });
    assert.equal(deleted.fetch_runs, 1);
  });
}

/**
 * STORE-10: crash safety of replaceSeries. failBeforeSwitch(context) arranges for the
 * next pointer switch (the bar_series write) to fail after the new rows are written.
 */
export async function crashContract(t, makeStore, failBeforeSwitch) {
  await t.test('a failure after the inserts and before the switch leaves readers on the old version; a retry completes', async () => {
    const context = await makeStore({ clock: makeClock() });
    const { store } = context;
    const v1 = barsFor(weekdays('2026-09-01', 5));
    const state1 = stateFor('HINDALCO', v1, { fingerprint: 'aaaaaaaaaaaaaaaa' });
    await store.replaceSeries({ state: state1, bars: v1 });
    const before = await store.getBars({ instrumentKey: state1.instrumentKey, include: 'all' });
    const v2 = barsFor(weekdays('2026-09-02', 6), { revision: 2 });
    const state2 = stateFor('HINDALCO', v2, { currentVersion: 2, fingerprint: 'bbbbbbbbbbbbbbbb' });
    failBeforeSwitch(context);
    await assert.rejects(store.replaceSeries({ state: state2, bars: v2 }));
    const during = await store.getBars({ instrumentKey: state1.instrumentKey, include: 'all' });
    assert.deepEqual(during, before);
    assert.equal(during.state.fingerprint, 'aaaaaaaaaaaaaaaa');
    const shorter = v2.slice(1);
    const state2b = stateFor('HINDALCO', shorter, { currentVersion: 2, fingerprint: 'cccccccccccccccc' });
    assert.deepEqual(await store.replaceSeries({ state: state2b, bars: shorter }), { written: 5, deleted: 5 });
    const after = await store.getBars({ instrumentKey: state1.instrumentKey, include: 'all' });
    assert.deepEqual(after.bars, sortedBars(shorter), 'no stray row of the failed attempt survives');
    assert.equal((await store.status()).counts.daily_bars, 5);
    await rejectsCode(store.replaceSeries({ state: { ...state2b, currentVersion: 2 }, bars: shorter }), 'series_conflict');
  });
}
