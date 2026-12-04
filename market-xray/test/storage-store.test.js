import './_support/no-network.js';
import { testTempDir } from './_support/no-network.js';
// HistoryStore tests: one conformance suite on the local store and on Supabase
// (over the in-memory PostgREST fake), locks, crash safety, store opening,
// local file safety and purge. Temporary folders only; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeLocalStore } from '../adapters/storage/local-store.js';
import { makeSupabaseStore } from '../adapters/storage/supabase-store.js';
import { openHistoryStore, STORE_KINDS, DEFAULT_STORE_DIR, DEFAULT_NSE_STORE_DIR, localStoreDir } from '../adapters/storage/store.js';
import { loadSeries, storedUniverse, NSE_ADJUSTMENT_NOTE, ADJUSTMENT_NOTE } from '../jobs/history.js';
import { universeRowFor } from '../adapters/kite/daily-bars.js';
import { syntheticUniverse } from './_support/fake-kite.js';
import { nseUniverseRow } from './_support/nse-universe.js';
import { formatPrice } from '../src/price.js';
import { NSE_TABLES } from '../adapters/storage/schema.js';
import { caveatHash } from '../adapters/storage/ack.js';
import { main as purgeMain } from '../adapters/storage/purge.js';
import { makePostgrestClient } from '../adapters/supabase/postgrest.js';
import { SUPABASE_URL_FIXED } from '../adapters/supabase/config.js';
import { writeEnvValues } from '../adapters/secrets/env-file.js';
import { makeUniverseRow, makeCachedResult } from '../adapters/storage/rows.js';
import { makeFakePostgrest, FAKE_SECRET } from './_support/fake-postgrest.js';
import {
  runContract, lockContract, crashContract, makeClock, sealInput, barsFor, stateFor, weekdays, universeInput, resultInput, logInput, runInput, rejectsCode,
  RUN_1, RUN_2,
} from './_support/store-contract.js';

const tempDir = (prefix) => testTempDir(prefix);

function localMaker() {
  return async ({ clock }) => {
    const root = tempDir('mx-local-');
    const dir = join(root, 'store');
    const faults = {};
    return { store: makeLocalStore({ dir, now: clock.now, faults }), dir, root, faults };
  };
}

function supabaseMaker(options = {}) {
  return async ({ clock }) => {
    const fake = makeFakePostgrest({ now: clock.now, ...options });
    const client = makePostgrestClient({ url: SUPABASE_URL_FIXED, secretKey: FAKE_SECRET, fetchImpl: fake.fetch, sleep: async () => {}, now: clock.now });
    return { store: makeSupabaseStore({ client, now: clock.now }), fake };
  };
}

const MAKERS = [['local', localMaker()], ['Supabase', supabaseMaker()]];

/** Settings for a Supabase store in a temporary config folder: the key file and, optionally, the acknowledgement. */
function supabaseEnv({ region, ack = true } = {}) {
  const env = { MARKET_XRAY_CONFIG_DIR: tempDir('mx-cfg-') };
  writeEnvValues('supabase', { SUPABASE_URL: SUPABASE_URL_FIXED, SUPABASE_SECRET_KEY: FAKE_SECRET }, env);
  if (ack) writeEnvValues('storage', { MX_KITE_STORAGE_ACK: `2026-10-12 ${caveatHash()}`, ...(region ? { MX_SUPABASE_REGION: region } : {}) }, env);
  return env;
}

function withTestContext(fn) {
  const saved = process.env.NODE_TEST_CONTEXT;
  process.env.NODE_TEST_CONTEXT = saved ?? 'child';
  const restore = () => { if (saved === undefined) delete process.env.NODE_TEST_CONTEXT; else process.env.NODE_TEST_CONTEXT = saved; };
  try {
    const out = fn();
    if (out && typeof out.then === 'function') return out.finally(restore);
    restore();
    return out;
  } catch (error) {
    restore();
    throw error;
  }
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const info = statSync(path);
    out.push({ path, dir: info.isDirectory(), mode: info.mode & 0o777 });
    if (info.isDirectory()) walk(path, out);
  }
  return out;
}

async function populate(store, clock) {
  const bars = barsFor(weekdays('2026-09-01', 5));
  await store.replaceSeries({ state: stateFor('HINDALCO', bars), bars });
  await store.putUniverseSnapshot(universeInput('2026-10-09'));
  await store.putResult(resultInput('HINDALCO'));
  await store.beginRun(runInput(RUN_1, 'daily-bars', clock));
  await store.putFetchLog([logInput(RUN_1, 'HINDALCO')]);
  await store.finishRun({ runId: RUN_1, status: 'ok' });
}

for (const [name, maker] of MAKERS) {
  test(`STORE-8 the conformance suite passes on the ${name} store`, async (t) => {
    await runContract(t, maker);
  });
}

test('STORE-8 Supabase reads split key lists into chunks of 100 and write only through filtered or keyed requests', async () => {
  const clock = makeClock();
  const { store, fake } = await supabaseMaker()({ clock });
  const keys = Array.from({ length: 250 }, (_, i) => `NSE:EQ:S${i}:EQ`);
  fake.clearRequests();
  assert.equal((await store.getSeriesStates({ instrumentKeys: keys })).size, 0);
  const gets = fake.requestsTo('bar_series', 'GET');
  assert.equal(gets.length, 3);
  const listed = gets.map((r) => decodeURIComponent(r.search).match(/instrument_key=in\.\((.*)\)&/)[1].split(',').length);
  assert.deepEqual(listed, [100, 100, 50]);
  await populate(store, clock);
  for (const r of fake.requests.filter((x) => ['PATCH', 'DELETE'].includes(x.method))) assert.match(r.search, /^\?[a-z_]+=(eq|neq|gt|gte|lt|lte|in|is|not\.is)\./, `${r.method} ${r.path} carries a filter`);
});

for (const [name, maker] of MAKERS) {
  test(`STORE-9 locks on the ${name} store: one running run per job, expiry, renewal and release`, async (t) => {
    await lockContract(t, maker);
  });
}

test('STORE-9 Supabase: an insert answered 409 where the running row is our own run continues', async () => {
  const clock = makeClock();
  const { store, fake } = await supabaseMaker()({ clock });
  fake.inject({ method: 'POST', path: 'fetch_runs', dropResponse: true });
  const begun = await store.beginRun(runInput(RUN_1, 'daily-bars', clock));
  assert.deepEqual(begun, { runId: RUN_1, abandoned: 0, resumed: true });
  const posts = fake.requestsTo('fetch_runs', 'POST');
  assert.equal(posts.length, 2, 'the lost answer was retried and met our own row');
  assert.equal(fake.tables.fetch_runs.length, 1);
  assert.equal(fake.tables.fetch_runs[0].status, 'running');
  const other = await store.beginRun(runInput(RUN_2, 'daily-bars', clock)).catch((e) => e);
  assert.equal(other.code, 'store_locked');
  fake.inject({ method: 'POST', path: 'fetch_runs', status: 409, body: { code: '23505', message: 'duplicate key value violates unique constraint "fetch_runs_one_running"' } });
  assert.equal((await store.beginRun(runInput(RUN_1, 'daily-bars', clock))).resumed, true);
});

test('STORE-10 crash safety on the local store: a failure before the pointer switch keeps readers on the old version', async (t) => {
  await crashContract(t, localMaker(), (ctx) => {
    ctx.faults.beforeRename = (rel) => {
      if (rel !== 'series.json') return;
      delete ctx.faults.beforeRename;
      throw new Error('simulated crash before the pointer switch');
    };
  });
});

test('STORE-10 crash safety on Supabase: steps run in order and a failed switch keeps readers on the old version', async (t) => {
  await crashContract(t, supabaseMaker(), (ctx) => {
    ctx.fake.inject({ method: 'POST', path: 'bar_series', status: 400, body: { code: 'XX000', message: 'simulated failure before the pointer switch' } });
  });
  const clock = makeClock();
  const { store, fake } = await supabaseMaker()({ clock });
  const v1 = barsFor(weekdays('2026-09-01', 3));
  await store.replaceSeries({ state: stateFor('HINDALCO', v1), bars: v1 });
  fake.clearRequests();
  const v2 = barsFor(weekdays('2026-09-02', 3), { revision: 2 });
  await store.replaceSeries({ state: stateFor('HINDALCO', v2, { currentVersion: 2 }), bars: v2 });
  const writes = fake.requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path} ${decodeURIComponent(r.search).replace(/columns=[^&]*/, 'columns=…')}`);
  assert.deepEqual(writes, [
    'DELETE daily_bars ?instrument_key=eq.NSE:EQ:HINDALCO:EQ&series_version=gte.2',
    'POST daily_bars ?columns=…',
    'POST bar_series ?on_conflict=instrument_key&columns=…',
    'DELETE daily_bars ?instrument_key=eq.NSE:EQ:HINDALCO:EQ&series_version=lt.2',
  ]);
  await rejectsCode(store.replaceSeries({ state: stateFor('HINDALCO', v2, { currentVersion: 5 }), bars: v2 }), 'series_conflict');
});

test('STORE-11 provenance is stored and returned; stores open only when chosen, acknowledged and, in tests, injected', async () => {
  for (const [, maker] of MAKERS) {
    const clock = makeClock();
    const { store } = await maker({ clock });
    await store.putUniverseSnapshot(universeInput('2026-10-12', { provenance: 'observed' }));
    assert.equal((await store.getUniverseSnapshot({ onOrBefore: '2026-10-12' })).provenance, 'observed');
    await store.putResult(resultInput('ITC', { provenance: 'observed' }));
    assert.deepEqual(await store.getResult({ instrumentKey: 'NSE:EQ:ITC:EQ', ruleVersion: 'hist-daily-1', resultKind: 'comparison' }), makeCachedResult(resultInput('ITC', { provenance: 'observed' })));
    await assert.rejects(store.putUniverseSnapshot(universeInput('2026-10-13', { provenance: 'live' })), (e) => e.code === 'bad_enum');
  }
  assert.deepEqual(STORE_KINDS, ['local', 'supabase']);
  await rejectsCode(openHistoryStore({ env: {} }), 'config_missing');
  await assert.rejects(openHistoryStore({ env: {} }), /choose --store local\|supabase or set MX_STORE/);
  await rejectsCode(openHistoryStore({ kind: 'mysql', env: {} }), 'config_invalid');
  await rejectsCode(openHistoryStore({ env: { MX_STORE: 'sqlite' } }), 'config_invalid');
  const env = supabaseEnv({ region: 'ap-south-1' });
  await withTestContext(() => rejectsCode(openHistoryStore({ kind: 'supabase', env }), 'test_guard'));
  const fake = makeFakePostgrest();
  await rejectsCode(openHistoryStore({ kind: 'supabase', env: supabaseEnv({ ack: false }), fetchImpl: fake.fetch }), 'terms_not_acknowledged');
  const stale = supabaseEnv();
  writeEnvValues('storage', { MX_KITE_STORAGE_ACK: '2026-10-12 00000000' }, stale);
  await rejectsCode(openHistoryStore({ kind: 'supabase', env: stale, fetchImpl: fake.fetch }), 'terms_not_acknowledged');

  const warned = [];
  const india = await openHistoryStore({ kind: 'supabase', env, fetchImpl: fake.fetch, warn: (l) => warned.push(l) });
  assert.deepEqual([india.kind, india.where, india.warnings, warned], ['supabase', 'Supabase · zvxgvakamywpuqpwxjij.supabase.co · schema market_xray', [], []]);
  for (const region of ['us-east-1', undefined]) {
    const lines = [];
    const store = await openHistoryStore({ env: { ...supabaseEnv({ region }), MX_STORE: 'supabase' }, fetchImpl: fake.fetch, warn: (l) => lines.push(l) });
    assert.equal(lines.length, 1, 'amendment A1: a region outside India is a warning line');
    assert.match(lines[0], /^Warning: region_not_india · /);
    assert.match(lines[0], region ? /region us-east-1 is not an Indian region/ : /region is not recorded/);
    assert.deepEqual(store.warnings.map((w) => w.code), ['region_not_india']);
    assert.deepEqual(await store.ready(), { migration: '002' }, 'and the store still works');
    assert.deepEqual((await store.status()).warnings.map((w) => w.code), ['region_not_india']);
  }
  assert.ok(fake.requests.every((r) => r.headers.apikey === FAKE_SECRET));

  const dataDir = join(tempDir('mx-open-'), 'store');
  const local = await openHistoryStore({ kind: 'local', env: {}, dataDir });
  assert.deepEqual([local.kind, local.warnings], ['local', []]);
  assert.match(local.where, /^local · /);
  const viaEnv = await openHistoryStore({ env: { MX_STORE: 'local', MX_STORE_DIR: dataDir } });
  assert.equal(viaEnv.where, local.where);
  assert.equal(localStoreDir({ env: process.env }), process.env.MX_STORE_DIR, 'no-network.js points the default at a temporary folder');
  await withTestContext(() => rejectsCode(openHistoryStore({ kind: 'local', env: {} }), 'test_guard'));
  assert.match(DEFAULT_STORE_DIR, /data[/\\]store[/\\]?$/);
});

test('STORE-12 local store: folders 700 and files 600, a crash before rename keeps the old file, and unreadable files are store_corrupt', async () => {
  const clock = makeClock();
  const { store, dir, root, faults } = await localMaker()({ clock });
  await populate(store, clock);
  await store.beginRun(runInput(RUN_2, 'history', clock, { sourceVersion: 'history-1' }));
  const entries = walk(dir);
  assert.ok(entries.length >= 10);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  for (const e of entries) assert.equal(e.mode, e.dir ? 0o700 : 0o600, e.path);
  assert.deepEqual(readdirSync(dir).sort(), ['VERSION', 'bars', 'fetch-log', 'lock-history.json', 'results', 'runs.json', 'series.json', 'universe']);
  assert.equal(readFileSync(join(dir, 'VERSION'), 'utf8'), '1\n');

  const seriesFile = join(dir, 'series.json');
  const before = readFileSync(seriesFile, 'utf8');
  const kept = await store.getBars({ instrumentKey: 'NSE:EQ:HINDALCO:EQ', include: 'all' });
  faults.beforeRename = (rel) => { if (rel === 'series.json') throw new Error('simulated crash between temp write and rename'); };
  const more = barsFor(weekdays('2026-09-08', 2)).map((b, i) => ({ ...b, open: `2000.${i + 1}`, high: '2100', low: '1900', close: '2000' }));
  await assert.rejects(store.appendBars({ state: stateFor('HINDALCO', [...barsFor(weekdays('2026-09-01', 5)), ...more], { fingerprint: 'ffffffffffffffff' }), bars: more }), /simulated crash/);
  delete faults.beforeRename;
  assert.equal(readFileSync(seriesFile, 'utf8'), before, 'the old file is intact');
  assert.equal((await store.getBars({ instrumentKey: 'NSE:EQ:HINDALCO:EQ' })).state.fingerprint, kept.state.fingerprint);
  assert.ok(!readdirSync(dir).some((n) => n.includes('.tmp-')), 'the temporary file was removed');
  writeFileSync(join(dir, 'series.json.tmp-999-deadbeef'), '{"half":', { mode: 0o600 });
  assert.equal((await store.getSeriesStates()).size, 1, 'a temporary file left by a crash is ignored');

  const barsFile = join(dir, 'bars', encodeURIComponent('NSE:EQ:HINDALCO:EQ'), 'v1.json');
  const full = readFileSync(barsFile, 'utf8');
  writeFileSync(barsFile, full.slice(0, Math.floor(full.length / 2)));
  await assert.rejects(store.getBars({ instrumentKey: 'NSE:EQ:HINDALCO:EQ' }), (error) => {
    assert.equal(error.code, 'store_corrupt');
    assert.ok(error.message.includes(barsFile), `names ${barsFile}: ${error.message}`);
    return true;
  });
  await assert.rejects(store.status(), (e) => e.code === 'store_corrupt', 'never read as empty');
  writeFileSync(barsFile, JSON.stringify([{ ...JSON.parse(full)[0], high: '1' }]));
  await rejectsCode(store.getBars({ instrumentKey: 'NSE:EQ:HINDALCO:EQ' }), 'store_corrupt');
  writeFileSync(barsFile, full);
  assert.equal((await store.getBars({ instrumentKey: 'NSE:EQ:HINDALCO:EQ', include: 'all' })).bars.length, JSON.parse(full).length, 'the restored file reads again');
  writeFileSync(join(dir, 'runs.json'), 'not json');
  await rejectsCode(store.getRun(RUN_1), 'store_corrupt');

  const other = join(root, 'other');
  mkdirSync(other);
  writeFileSync(join(other, 'VERSION'), '2\n');
  await rejectsCode(makeLocalStore({ dir: other }).ready(), 'migration_mismatch');
  mkdirSync(join(root, 'kite'));
  assert.throws(() => makeLocalStore({ dir: root }), (e) => e.code === 'config_invalid');
  assert.deepEqual(makeUniverseRow(universeInput('2026-10-09')).document.members.length, 2);
});

test('STORE-20 local store: a seal another run writes between the check and the write is kept, and this write is already_sealed', async () => {
  const clock = makeClock();
  const { store, dir, faults } = await localMaker()({ clock });
  const theirs = sealInput('2026-10-12', '0'.repeat(64), 'a');
  // The other run's store writes synchronously, so its seal lands between this store's check and its write.
  const other = makeLocalStore({ dir, now: clock.now });
  faults.beforeRename = (rel) => { if (rel.startsWith('seals/')) other.putSeal(theirs); };
  await rejectsCode(store.putSeal(sealInput('2026-10-12', '0'.repeat(64), 'b')), 'already_sealed', 'the overlapping run won');
  delete faults.beforeRename;
  assert.deepEqual((await store.getSeals({ ruleSetId: 'rs-0123456789ab' })).map((s) => s.hash), [theirs.hash], 'its seal is not overwritten');
  assert.ok(!readdirSync(join(dir, 'seals')).some((n) => n.includes('.tmp-')), 'the temporary file was removed');
});

test('STORE-13 purge: without --yes nothing is deleted; with --yes every DELETE carries a filter, the local folder empties and data/kite is untouched; a live lease refuses', async () => {
  const clock = makeClock();
  const root = tempDir('mx-purge-');
  const kiteFile = join(root, 'kite', 'instruments-NSE-2026-10-12.csv');
  mkdirSync(join(root, 'kite'));
  writeFileSync(kiteFile, 'instrument_token,tradingsymbol\n1,SYNTHETIC\n');
  const dir = join(root, 'store');
  const local = makeLocalStore({ dir, now: clock.now });
  await populate(local, clock);
  const fake = makeFakePostgrest();
  const client = makePostgrestClient({ url: SUPABASE_URL_FIXED, secretKey: FAKE_SECRET, fetchImpl: fake.fetch, sleep: async () => {}, now: clock.now });
  await populate(makeSupabaseStore({ client, now: clock.now }), clock);
  const env = { ...supabaseEnv({ ack: false }), MX_STORE_DIR: dir };
  const printed = [];
  const print = (l) => printed.push(l);
  const countsBefore = (await local.status()).counts;

  fake.clearRequests();
  const dry = await purgeMain({ argv: ['--store', 'both'], env, print, fetchImpl: fake.fetch, now: clock.now });
  assert.equal(dry.deleted, null);
  assert.deepEqual(dry.counts.local, countsBefore);
  assert.equal(dry.counts.supabase.daily_bars, 5);
  assert.ok(printed.some((l) => l.startsWith('Nothing was deleted.')));
  assert.equal(fake.requests.filter((r) => r.method === 'DELETE').length, 0);
  assert.deepEqual((await local.status()).counts, countsBefore);

  await local.beginRun(runInput(RUN_2, 'history', clock, { sourceVersion: 'history-1' }));
  await rejectsCode(purgeMain({ argv: ['--yes', '--store', 'local'], env, print, now: clock.now }), 'store_locked');
  assert.equal((await local.status()).counts.daily_bars, 5, 'nothing was deleted under a live lease');
  await local.finishRun({ runId: RUN_2, status: 'ok' });

  fake.clearRequests();
  const done = await purgeMain({ argv: ['--', '--yes', '--store', 'both'], env, print, fetchImpl: fake.fetch, now: clock.now });
  assert.deepEqual(done.deleted.supabase, { call_seals: 0, computed_results: 1, daily_bars: 5, bar_series: 1, universe_snapshots: 1, fetch_log: 1, fetch_runs: 1 });
  assert.deepEqual(done.deleted.local, { call_seals: 0, computed_results: 1, daily_bars: 5, bar_series: 1, universe_snapshots: 1, fetch_log: 1, fetch_runs: 2 });
  const deletes = fake.requests.filter((r) => r.method === 'DELETE');
  assert.ok(deletes.length >= 16);
  for (const r of deletes) assert.match(r.search, /^\?[a-z_]+=(gte|lte|not\.is)\./, `${r.path} carries a filter`);
  assert.deepEqual(deletes.map((r) => r.path).filter((p, i, a) => a.indexOf(p) === i), ['call_seals', 'computed_results', 'daily_bars', 'bar_series', 'universe_snapshots', 'fetch_runs']);
  for (const [table, rows] of Object.entries(fake.tables)) if (table !== 'schema_migrations') assert.equal(rows.length, 0, table);
  assert.deepEqual(readdirSync(dir), ['VERSION'], 'the local folder empties (VERSION stays, as schema_migrations does)');
  assert.equal(readFileSync(kiteFile, 'utf8'), 'instrument_token,tradingsymbol\n1,SYNTHETIC\n', 'data/kite is untouched');
  assert.ok(printed.includes('Kite instrument lists in data/kite were not touched.'));

  const lone = join(tempDir('mx-purge-lone-'), 'store');
  const loneStore = makeLocalStore({ dir: lone, now: clock.now });
  await populate(loneStore, clock);
  const skipped = [];
  const onlyLocal = await purgeMain({ argv: ['--yes', '--store', 'both'], env: { MARKET_XRAY_CONFIG_DIR: tempDir('mx-purge-cfg-'), MX_STORE_DIR: lone }, print: (l) => skipped.push(l), fetchImpl: fake.fetch, now: clock.now });
  assert.deepEqual(Object.keys(onlyLocal.deleted), ['local'], "'both' acts on each configured store");
  assert.deepEqual(onlyLocal.skipped, ['supabase']);
  assert.ok(skipped.includes('Supabase: not configured (no supabase.env and no SUPABASE_* variables), so it was neither checked nor purged; anything stored there earlier is still there.'));
  assert.deepEqual(readdirSync(lone), ['VERSION']);
  assert.deepEqual(done.skipped, [], 'nothing is skipped when Supabase is configured');
  await rejectsCode(purgeMain({ argv: ['--yes', '--store', 'supabase'], env: { MARKET_XRAY_CONFIG_DIR: tempDir('mx-purge-cfg-') }, print, fetchImpl: fake.fetch }), 'config_missing');
  // A partly saved Supabase setting is not "nothing saved": 'both' stops instead of leaving data behind unchecked.
  const urlOnly = { MARKET_XRAY_CONFIG_DIR: tempDir('mx-purge-cfg-'), MX_STORE_DIR: lone };
  writeEnvValues('supabase', { SUPABASE_URL: SUPABASE_URL_FIXED }, urlOnly);
  await rejectsCode(purgeMain({ argv: ['--yes', '--store', 'both'], env: urlOnly, print, fetchImpl: fake.fetch }), 'config_missing');
  const emptyFile = { MARKET_XRAY_CONFIG_DIR: tempDir('mx-purge-cfg-'), MX_STORE_DIR: lone };
  writeEnvValues('supabase', {}, emptyFile);
  await rejectsCode(purgeMain({ argv: ['--store', 'both'], env: emptyFile, print, fetchImpl: fake.fetch }), 'config_missing', 'a supabase.env without settings');
  for (const variable of ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_PUBLISHABLE_KEY']) {
    const viaEnv = { MARKET_XRAY_CONFIG_DIR: tempDir('mx-purge-cfg-'), MX_STORE_DIR: lone, [variable]: variable === 'SUPABASE_URL' ? SUPABASE_URL_FIXED : FAKE_SECRET };
    await rejectsCode(purgeMain({ argv: ['--yes', '--store', 'both'], env: viaEnv, print, fetchImpl: fake.fetch }), 'config_missing', `${variable} set only in the environment`);
  }
  const insecure = supabaseEnv({ ack: false });
  chmodSync(join(insecure.MARKET_XRAY_CONFIG_DIR, 'supabase.env'), 0o644);
  await rejectsCode(purgeMain({ argv: ['--yes', '--store', 'both'], env: { ...insecure, MX_STORE_DIR: lone }, print, fetchImpl: fake.fetch }), 'config_insecure');
  await rejectsCode(purgeMain({ argv: ['--yes'], env: { MARKET_XRAY_CONFIG_DIR: env.MARKET_XRAY_CONFIG_DIR }, print }), 'config_missing');
  await rejectsCode(purgeMain({ argv: ['--yes', '--store', 'local'], env: { MX_STORE_DIR: root }, print }), 'config_invalid');
  await rejectsCode(purgeMain({ argv: ['--yes', '--force'], env, print }), 'config_invalid');
  for (const argv of [['--yes', '--store'], ['--store', '--yes'], ['--yes', '--store=']]) {
    await assert.rejects(purgeMain({ argv, env: { ...env, MX_STORE: 'local' }, print }), (e) => e.code === 'config_invalid' && /--store needs a value/.test(e.message), `${argv.join(' ')} never falls back to MX_STORE`);
  }
  assert.ok(existsSync(kiteFile));
});

test('STORE-13 purge deletes only files the local store names: a folder without VERSION is left alone, and foreign files in a store survive', async () => {
  const clock = makeClock();
  const foreign = tempDir('mx-purge-foreign-');
  mkdirSync(join(foreign, 'results'));
  writeFileSync(join(foreign, 'results', 'thesis.docx'), 'my thesis');
  writeFileSync(join(foreign, 'runs.json'), '[]\n');
  writeFileSync(join(foreign, 'series.json'), 'not even JSON');
  const lines = [];
  const kept = await purgeMain({ argv: ['--yes', '--store', 'local'], env: { MX_STORE_DIR: foreign }, print: (l) => lines.push(l), now: clock.now });
  assert.deepEqual(kept.deleted.local, { call_seals: 0, computed_results: 0, daily_bars: 0, bar_series: 0, universe_snapshots: 0, fetch_log: 0, fetch_runs: 0 });
  assert.equal(readFileSync(join(foreign, 'results', 'thesis.docx'), 'utf8'), 'my thesis');
  assert.deepEqual(readdirSync(foreign).sort(), ['results', 'runs.json', 'series.json'], 'nothing in a folder that is not a store is deleted');
  assert.ok(lines.some((l) => /: not a Market X-Ray store \(no VERSION file\), so nothing there was deleted\.$/.test(l)));
  const dry = await purgeMain({ argv: ['--store', 'local'], env: { MX_STORE_DIR: foreign }, print: () => {}, now: clock.now });
  assert.ok(Object.values(dry.counts.local).every((n) => n === 0), 'a folder that is not a store counts as empty and is not read');

  const dir = join(tempDir('mx-purge-mixed-'), 'store');
  const store = makeLocalStore({ dir, now: clock.now });
  await populate(store, clock);
  const keyFolder = join(dir, 'bars', encodeURIComponent('NSE:EQ:HINDALCO:EQ'));
  writeFileSync(join(dir, 'results', 'notes.txt'), 'mine');
  writeFileSync(join(keyFolder, 'readme.md'), 'mine too');
  writeFileSync(join(dir, 'universe', 'v1.json.tmp-1-deadbeef'), '{');
  writeFileSync(join(dir, 'runs.json.tmp-123-0badf00d'), '[');
  mkdirSync(join(dir, 'bars', 'misc'));
  writeFileSync(join(dir, 'bars', 'misc', 'v1.json'), '[]');
  const purged = await purgeMain({ argv: ['--yes', '--store', 'local'], env: { MX_STORE_DIR: dir }, print: () => {}, now: clock.now });
  assert.deepEqual(purged.deleted.local, { call_seals: 0, computed_results: 1, daily_bars: 5, bar_series: 1, universe_snapshots: 1, fetch_log: 1, fetch_runs: 1 });
  assert.deepEqual(readdirSync(dir).sort(), ['VERSION', 'bars', 'results', 'universe']);
  assert.deepEqual(readdirSync(join(dir, 'results')), ['notes.txt']);
  assert.deepEqual(readdirSync(keyFolder), ['readme.md'], 'the store\'s v1.json went; the foreign file and its folder stay');
  assert.deepEqual(readdirSync(join(dir, 'bars', 'misc')), ['v1.json'], 'a folder that is not an encoded key is not the store\'s');
  assert.deepEqual(readdirSync(join(dir, 'universe')), ['v1.json.tmp-1-deadbeef'], 'only temporary files of store-named files are deleted');
  for (const [table, n] of Object.entries((await store.status()).counts)) if (table !== 'schema_migrations') assert.equal(n, 0, table);
});

test('STORE-22 NSE chain (D7, D14): its own folder, bars stored as nse-udiff and final the same evening, Kite bars still refused before 08:00 next day', async () => {
  assert.equal(localStoreDir({ chain: 'nse' }), process.env.MX_NSE_STORE_DIR);
  assert.notEqual(localStoreDir({ chain: 'nse' }), localStoreDir());
  assert.match(DEFAULT_NSE_STORE_DIR, /data\/store-nse\/$/);
  assert.throws(() => localStoreDir({ chain: 'bse' }), TypeError);
  const opened = await openHistoryStore({ kind: 'local', chain: 'nse' });
  assert.equal(opened.chain, 'nse');
  assert.equal((await openHistoryStore({ kind: 'local' })).chain, 'kite');

  const clock = makeClock(); // 22:00 IST on 12 Oct
  const dir = join(tempDir('mx-nse-'), 'store');
  const nse = makeLocalStore({ dir, chain: 'nse', now: clock.now });
  const bars = barsFor(['2026-10-09', '2026-10-12']);
  await nse.replaceSeries({ state: stateFor('HINDALCO', bars), bars });
  const row = JSON.parse(readFileSync(join(dir, 'bars', encodeURIComponent('NSE:EQ:HINDALCO:EQ'), 'v1.json'), 'utf8'))[1];
  assert.deepEqual([row.session_date, row.source, row.source_version], ['2026-10-12', 'nse-udiff', 'nse-udiff-1']);
  const early = barsFor(['2026-10-12'], { firstRetrievedAt: '2026-10-12T09:59:00.000Z', retrievedAt: '2026-10-12T09:59:00.000Z' });
  await assert.rejects(nse.replaceSeries({ state: stateFor('ITC', early), bars: early }), /final only from 15:30 IST on its own session/);

  const kite = makeLocalStore({ dir: join(tempDir('mx-kite-'), 'store'), now: clock.now });
  await assert.rejects(kite.replaceSeries({ state: stateFor('HINDALCO', bars), bars }), /final only from 08:00 IST on the next calendar day/);
  assert.equal(kite.chain, 'kite');
});

test('STORE-23 NSE chain seals (D9, D11, D21): cutoffAt required and checked, refused after it, no purge; Kite seals take no cutoff', async () => {
  const clock = makeClock('2026-10-13T02:00:00.000Z'); // 07:30 IST on 13 Oct
  const nse = makeLocalStore({ dir: join(tempDir('mx-nse-'), 'store'), chain: 'nse', now: clock.now });
  const cutoffAt = '2026-10-13T03:15:00.000Z'; // 08:45 IST on 13 Oct
  await assert.rejects(nse.putSeal(sealInput('2026-10-12', '0'.repeat(64), 'a')), /needs cutoffAt/);
  for (const bad of ['2026-10-13T03:16:00.000Z', '2026-10-12T03:15:00.000Z', '2026-10-20T03:15:00.000Z']) {
    await assert.rejects(nse.putSeal(sealInput('2026-10-12', '0'.repeat(64), 'a', { cutoffAt: bad })), (e) => e.code === 'time_order' && /08:45 IST/.test(e.message));
  }
  await nse.putSeal(sealInput('2026-10-09', '0'.repeat(64), 'a', { cutoffAt: '2026-10-16T03:15:00.000Z' }));
  const [stored] = await nse.getSeals({ ruleSetId: 'rs-0123456789ab' });
  assert.equal(stored.cutoffAt, '2026-10-16T03:15:00.000Z');
  assert.equal(stored.insertedAt, clock.iso());

  clock.set('2026-10-13T03:15:00.001Z');
  await rejectsCode(nse.putSeal(sealInput('2026-10-12', 'a'.repeat(64), 'b', { cutoffAt })), 'missed_cutoff');
  await assert.rejects(nse.putSeal(sealInput('2026-10-12', 'a'.repeat(64), 'b', { cutoffAt })), /Data day 2026-10-12 missed the cutoff/);
  await rejectsCode(nse.purgeAll({ confirm: 'delete-all' }), 'permission_denied');
  assert.equal((await nse.getSeals({ ruleSetId: 'rs-0123456789ab' })).length, 1, 'nothing purged');

  const kite = makeLocalStore({ dir: join(tempDir('mx-kite-'), 'store'), now: clock.now });
  await assert.rejects(kite.putSeal(sealInput('2026-10-12', '0'.repeat(64), 'a', { cutoffAt })), /has no cutoffAt/);
  await kite.putSeal(sealInput('2026-10-12', '0'.repeat(64), 'a'));
  assert.equal((await nse.status()).migration, '003');
  assert.equal((await kite.status()).migration, '002');
});

test('STORE-24 Supabase NSE chain: market_xray_nse, migration 003, the trigger\'s cutoff refusal becomes missed_cutoff, no purge', async () => {
  const sent = [];
  const answer = { schema_migrations: [{ version: '001' }, { version: '002' }, { version: '003' }] };
  const client = {
    host: 'example.supabase.co',
    selectAll: async (table) => answer[table] ?? [],
    insert: async (table, rows) => {
      sent.push({ table, rows });
      const { AdapterError } = await import('../adapters/errors.js');
      throw new AdapterError({ code: 'http_error', area: 'Supabase POST call_seals', status: 400, pgCode: 'P0001', problem: 'Data day 2026-10-13 missed the cutoff 2026-10-13 08:45:00+05:30' });
    },
  };
  const store = makeSupabaseStore({ client, chain: 'nse' });
  assert.match(store.where, /schema market_xray_nse$/);
  assert.deepEqual(await store.ready(), { migration: '003' });
  await rejectsCode(store.putSeal(sealInput('2026-10-13', 'a'.repeat(64), 'b', { cutoffAt: '2026-10-14T03:15:00.000Z' })), 'missed_cutoff');
  assert.deepEqual(Object.keys(sent[0].rows[0]), [...NSE_TABLES.call_seals.columns].filter((c) => c !== 'inserted_at'));
  await assert.rejects(store.putSeal(sealInput('2026-10-13', 'a'.repeat(64), 'b')), /needs cutoffAt/);
  await rejectsCode(store.purgeAll({ confirm: 'delete-all' }), 'permission_denied');
  await rejectsCode(makeSupabaseStore({ client, chain: 'kite' }).ready(), 'migration_mismatch');
});

test('STORE-25 NSE series read back final at the close, labelled as NSE prices, not "adjusted by Kite", from an NSE universe with slab ticks', async () => {
  const clock = makeClock(); // 22:00 IST on 12 Oct
  const nse = makeLocalStore({ dir: join(tempDir('mx-nse-'), 'store'), chain: 'nse', now: clock.now });
  const kite = makeLocalStore({ dir: join(tempDir('mx-kite-'), 'store'), now: clock.now });
  const dates = weekdays('2026-09-01', 29); // through Fri 9 Oct, final for both chains at 22:00 IST on 12 Oct
  for (const store of [nse, kite]) {
    const bars = barsFor(dates);
    const { barRowsFingerprint } = await import('../src/bars.js');
    const fingerprint = barRowsFingerprint(bars.map((b) => ({ date: b.sessionDate, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })));
    await store.replaceSeries({ state: stateFor('SYNA', bars, { fingerprint }), bars });
    await store.putUniverseSnapshot(store === nse ? nseUniverseRow('2026-10-12', ['SYNA']) : universeRowFor(syntheticUniverse('2026-10-12'), 'synthetic'));
  }
  const read = async (store) => (await loadSeries(store, await storedUniverse(store, '2026-10-12'), clock.now())).series.get('SYNA');
  const ns = await read(nse);
  assert.deepEqual([ns.finality, ns.adjustmentNote], ['close_1530', NSE_ADJUSTMENT_NOTE]);
  assert.doesNotMatch(ns.adjustmentNote, /Kite/);
  assert.deepEqual(ns.instrument.tickSchedule.map((e) => [e.from, formatPrice(e.tick)]), [['2026-10-01', '0.1']], 'the NSE slab of the 30 Sep close, 1022.75');
  const kiteAsNse = { chain: 'nse', getUniverseSnapshot: (q) => kite.getUniverseSnapshot(q) };
  await assert.rejects(storedUniverse(kiteAsNse, '2026-10-12'), /not an NSE universe/, 'a Kite snapshot is never read as an NSE universe');
  const ks = await read(kite);
  assert.deepEqual([Object.hasOwn(ks, 'finality'), ks.adjustmentNote], [false, ADJUSTMENT_NOTE]);
});
