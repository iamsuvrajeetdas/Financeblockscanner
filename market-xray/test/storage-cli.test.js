import './_support/no-network.js';
import { NETWORK_DISABLED, TEST_CONFIG_DIR, TEST_STORE_DIR, testTempDir } from './_support/no-network.js';
// storage:check, storage:ack and the network guards. A fake PostgREST and a
// fake terminal stand in for Supabase and the user; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as checkMain, anonProbe, judgeSecurity } from '../adapters/storage/check.js';
import { main as ackMain, readStorageAck, caveatHash, regionWarning, ACK_PHRASE, CAVEAT_TEXT, INDIA_REGIONS } from '../adapters/storage/ack.js';
import { main as purgeMain } from '../adapters/storage/purge.js';
import { openHistoryStore, openSupabaseStore } from '../adapters/storage/store.js';
import { makeSupabaseStore } from '../adapters/storage/supabase-store.js';
import { makeLocalStore } from '../adapters/storage/local-store.js';
import { makePostgrestClient } from '../adapters/supabase/postgrest.js';
import { SUPABASE_URL_FIXED } from '../adapters/supabase/config.js';
import { configDir, envFilePath, fingerprint, writeEnvValues } from '../adapters/secrets/env-file.js';
import { makeFakePostgrest, FAKE_PUBLISHABLE, FAKE_SECRET } from './_support/fake-postgrest.js';
import { makeFakeTty } from './_support/fake-tty.js';
import { makeClock, barsFor, stateFor, weekdays, runInput, RUN_1, rejectsCode } from './_support/store-contract.js';

const tempConfig = () => ({ MARKET_XRAY_CONFIG_DIR: testTempDir('cli-') });

function supabaseEnv({ region = 'ap-south-1', publishable = true, ack = true } = {}) {
  const env = tempConfig();
  writeEnvValues('supabase', { SUPABASE_URL: SUPABASE_URL_FIXED, SUPABASE_SECRET_KEY: FAKE_SECRET, ...(publishable ? { SUPABASE_PUBLISHABLE_KEY: FAKE_PUBLISHABLE } : {}) }, env);
  if (ack) writeEnvValues('storage', { MX_KITE_STORAGE_ACK: `2026-10-12 ${caveatHash()}`, MX_SUPABASE_REGION: region }, env);
  return env;
}

async function filledFake(options = {}) {
  const fake = makeFakePostgrest(options);
  const clock = makeClock();
  const client = makePostgrestClient({ url: SUPABASE_URL_FIXED, secretKey: FAKE_SECRET, fetchImpl: fake.fetch, sleep: async () => {}, now: clock.now });
  const store = makeSupabaseStore({ client, now: clock.now });
  const bars = barsFor(weekdays('2026-09-01', 4));
  await store.replaceSeries({ state: stateFor('HINDALCO', bars), bars });
  await store.beginRun(runInput(RUN_1, 'daily-bars', clock));
  clock.advance(60000);
  await store.finishRun({ runId: RUN_1, status: 'ok' });
  fake.clearRequests();
  return { fake, clock };
}

async function runCheck(env, fake, clock, argv = ['--store', 'supabase']) {
  const lines = [];
  const result = await checkMain({ argv, env, print: (l) => lines.push(l), fetchImpl: fake.fetch, now: clock.now, sleep: async () => {} });
  return { result, lines, text: lines.join('\n') };
}

const codes = (result) => result.problems.map((p) => p.code);

function withTestContext(fn) {
  const saved = process.env.NODE_TEST_CONTEXT;
  process.env.NODE_TEST_CONTEXT = saved ?? 'child';
  return Promise.resolve().then(fn).finally(() => { if (saved === undefined) delete process.env.NODE_TEST_CONTEXT; else process.env.NODE_TEST_CONTEXT = saved; });
}

test('STORE-16 storage:check prints store, key length and fingerprint, region, migration, security, anon probe, rows, size and last run, never a key', async () => {
  const { fake, clock } = await filledFake();
  const env = supabaseEnv();
  const { result, lines, text } = await runCheck(env, fake, clock);
  assert.deepEqual(result, { ok: true, problems: [], warnings: [] });
  assert.deepEqual(lines.slice(0, 7), [
    'Store: Supabase · zvxgvakamywpuqpwxjij.supabase.co · schema market_xray',
    `Key: secret key · 41 characters · fingerprint ${fingerprint(FAKE_SECRET)}`,
    'Region: ap-south-1 (recorded by storage:ack)',
    'Migration: 002 (code expects 002)',
    'Security: RLS on 8/8 tables · policies 0 · anon and authenticated privileges none',
    'Anon access: blocked (checked with the publishable key)',
    'Rows: schema_migrations 2 · fetch_runs 1 · fetch_log 0 · universe_snapshots 0 · bar_series 1 · daily_bars 4 · computed_results 0 · call_seals 0',
  ]);
  assert.match(lines[7], /^Size: database 50\.0 MB of 500 MB \(free plan turns read-only above 500 MB\) · market_xray 0\.\d MB$/);
  assert.equal(lines[8], 'Last run: daily-bars ok · started 2026-10-12T16:30:00.000Z · finished 2026-10-12T16:31:00.000Z');
  for (const key of [FAKE_SECRET, FAKE_PUBLISHABLE, FAKE_SECRET.slice(10)]) assert.ok(!text.includes(key), 'no key is printed');
  const anonRequests = fake.requests.filter((r) => r.headers.apikey === FAKE_PUBLISHABLE);
  assert.deepEqual(anonRequests.map((r) => `${r.method} ${r.path}${r.search}`), ['GET daily_bars?select=session_date&limit=1', 'POST rpc/storage_sizes']);
  for (const r of fake.requests) assert.equal(r.headers.authorization, undefined);
  for (const r of fake.requests) assert.equal(r.redirect, 'error', `${r.method} ${r.path}: no redirect is followed, with either key`);
  const redirected = makeFakePostgrest();
  redirected.inject({ path: 'daily_bars', error: new TypeError('fetch failed', { cause: new Error('unexpected redirect') }) });
  const probed = await anonProbe({ url: SUPABASE_URL_FIXED, publishableKey: FAKE_PUBLISHABLE, fetchImpl: redirected.fetch });
  assert.deepEqual(probed.map((r) => [r.outcome, r.detail]), [['unknown', 'a redirect, not followed'], ['blocked', 'HTTP 401']]);

  const insecure = [
    ['anon select on a table', (rows) => { rows.find((r) => r.object_name === 'daily_bars').anon_select = true; }, /privileges: anon select on daily_bars/],
    ['RLS off', (rows) => { rows.find((r) => r.object_name === 'fetch_log').rls_enabled = false; }, /RLS on 7\/8 tables/],
    ['a policy', (rows) => { rows.find((r) => r.object_name === 'bar_series').policy_count = 1; }, /policies 1/],
    ['schema usage', (rows) => { rows.find((r) => r.object_kind === 'schema').auth_select = true; }, /authenticated select on schema market_xray/],
  ];
  for (const [label, change, line] of insecure) {
    const variant = await filledFake();
    change(variant.fake.state.securityRows);
    const run = await runCheck(env, variant.fake, variant.clock);
    assert.equal(run.result.ok, false, label);
    assert.ok(codes(run.result).includes('insecure_database'), label);
    assert.match(run.text, line, label);
  }

  const open = await filledFake({ anon: 'open' });
  const openRun = await runCheck(env, open.fake, open.clock);
  assert.equal(openRun.result.ok, false);
  assert.ok(codes(openRun.result).includes('insecure_database'));
  assert.match(openRun.text, /^Anon access: OPEN \(daily_bars HTTP 200 with 1 rows; rpc storage_sizes HTTP 200 with \d+ rows\)$/m);

  const noPublishable = await runCheck(supabaseEnv({ publishable: false }), fake, clock);
  assert.equal(noPublishable.result.ok, true);
  assert.ok(noPublishable.lines.includes('Anon access: not checked (no publishable key saved)'));

  const abroad = await runCheck(supabaseEnv({ region: 'us-east-1' }), fake, clock);
  assert.equal(abroad.result.ok, true, 'amendment A1: a non-Indian region is a warning, not a failure');
  assert.deepEqual(abroad.result.warnings.map((w) => w.code), ['region_not_india']);
  assert.ok(abroad.lines.includes('Region: us-east-1 (recorded by storage:ack)'));
  assert.ok(abroad.lines.includes(regionWarning('us-east-1')));

  // The check stores nothing, so a missing acknowledgement is a warning (the brief's ok-false list has no such entry);
  // bars:fetch and history refuse the Supabase store until storage:ack is done (STORE-11).
  const unacknowledged = await runCheck(supabaseEnv({ ack: false }), fake, clock);
  assert.equal(unacknowledged.result.ok, true);
  assert.deepEqual(codes(unacknowledged.result), []);
  assert.deepEqual(unacknowledged.result.warnings.map((w) => w.code), ['terms_not_acknowledged']);
  assert.ok(unacknowledged.lines.includes('Region: not recorded (run npm run storage:ack)'));
  assert.ok(unacknowledged.lines.some((l) => /^Warning: terms_not_acknowledged · the Kite storage caveat has not been acknowledged.*refuse the Supabase store until then\. See SPEC\.md#adp-terms_not_acknowledged$/.test(l)));
  assert.ok(unacknowledged.lines.includes('Security: RLS on 8/8 tables · policies 0 · anon and authenticated privileges none'), 'the other checks still run');
  const unreadableAck = supabaseEnv();
  chmodSync(join(unreadableAck.MARKET_XRAY_CONFIG_DIR, 'storage.env'), 0o644);
  const insecureAck = await runCheck(unreadableAck, fake, clock);
  assert.deepEqual([insecureAck.result.ok, codes(insecureAck.result)], [false, ['config_insecure']], 'an insecure storage.env is a settings error, not a warning');

  const old = makeFakePostgrest({ migrations: [] });
  const mismatch = await runCheck(env, old, clock);
  assert.deepEqual([mismatch.result.ok, codes(mismatch.result)], [false, ['migration_mismatch']]);
  assert.ok(mismatch.lines.includes('Migration: unknown (code expects 002)'));
  const hidden = makeFakePostgrest();
  hidden.inject({ path: 'schema_migrations', status: 406, body: { code: 'PGRST106', message: 'The schema must be one of the following: public' } });
  assert.deepEqual(codes((await runCheck(env, hidden, clock)).result), ['schema_not_exposed']);
  const missing = await runCheck(tempConfig(), fake, clock);
  assert.deepEqual([missing.result.ok, codes(missing.result)], [false, ['config_missing']]);
  const noStore = await runCheck(env, fake, clock, []);
  assert.deepEqual(codes(noStore.result), ['config_missing']);
  for (const argv of [['--store'], ['--store', '--store', 'local'], ['--store=']]) {
    const typo = await runCheck({ ...env, MX_STORE: 'supabase' }, fake, clock, argv);
    assert.deepEqual(codes(typo.result), ['config_invalid'], `${argv.join(' ')} is refused, not read as MX_STORE`);
    assert.match(typo.text, /--store needs a value/);
  }

  const localDir = join(testTempDir('check-'), 'store');
  const local = await checkMain({ argv: ['--store', 'local'], env: { ...env, MX_STORE_DIR: localDir }, print: () => {}, now: clock.now });
  assert.equal(local.ok, true);
  const localStore = makeLocalStore({ dir: localDir, now: clock.now });
  const bars = barsFor(weekdays('2026-09-01', 3));
  await localStore.replaceSeries({ state: stateFor('HINDALCO', bars), bars });
  const localLines = [];
  assert.equal((await checkMain({ argv: ['--store', 'local'], env: { ...env, MX_STORE_DIR: localDir }, print: (l) => localLines.push(l), now: clock.now })).ok, true);
  assert.ok(localLines.includes('Security: folder mode 700 · files 600'), 'files 600 is printed only after every file was checked');
  const barsFile = join(localDir, 'bars', encodeURIComponent('NSE:EQ:HINDALCO:EQ'), 'v1.json');
  chmodSync(barsFile, 0o644);
  chmodSync(join(localDir, 'bars'), 0o755);
  const openLines = [];
  const opened = await checkMain({ argv: ['--store', 'local'], env: { ...env, MX_STORE_DIR: localDir }, print: (l) => openLines.push(l), now: clock.now });
  assert.equal(opened.ok, false);
  assert.deepEqual(codes(opened), ['config_insecure', 'config_insecure']);
  assert.ok(openLines.includes(`Problem: ${join(localDir, 'bars')} has mode 755; run chmod 700 ${join(localDir, 'bars')}`));
  assert.ok(openLines.includes(`Problem: ${barsFile} has mode 644; run chmod 600 ${barsFile}`));
  assert.ok(openLines.includes('Security: folder mode 700 · 1 file readable by others · 1 sub-folder open to others'));
  assert.ok(!openLines.some((l) => l.includes('files 600')));
  const verdict = judgeSecurity([{ object_name: 'v', object_kind: 'view', rls_enabled: false, policy_count: 0, anon_select: true }]);
  assert.ok(verdict.problems.some((p) => p.includes('anon select on v')));
});

test('STORE-17 storage:ack needs a terminal and the exact phrase, records date, caveat hash and region in a 600 file, and turns stale when the caveat changes', async () => {
  const at = Date.parse('2026-10-12T20:00:00Z');
  const piped = makeFakeTty({ isTTY: false, chunks: [`${ACK_PHRASE}\r`] });
  const env0 = tempConfig();
  await rejectsCode(ackMain({ env: env0, input: piped.input, output: piped.output, print: () => {}, now: () => at }), 'not_a_terminal');
  assert.deepEqual(readdirSync(env0.MARKET_XRAY_CONFIG_DIR), []);

  const wrong = makeFakeTty({ chunks: ['i accept the kite storage caveat\r', 'I ACCEPT\r', 'yes\r'] });
  const said = [];
  await rejectsCode(ackMain({ env: env0, input: wrong.input, output: wrong.output, print: (l) => said.push(l), now: () => at }), 'cancelled');
  assert.equal(said.filter((l) => l.startsWith('That is not the phrase')).length, 3);
  assert.deepEqual(readdirSync(env0.MARKET_XRAY_CONFIG_DIR), [], 'nothing was recorded');
  assert.equal(readStorageAck(env0).ok, false);

  const env = tempConfig();
  const tty = makeFakeTty({ chunks: ['I ACCEPT THE CAVEAT\r', `${ACK_PHRASE}\r`, 'ap-south-1\r'] });
  const printed = [];
  const result = await ackMain({ env, input: tty.input, output: tty.output, print: (l) => printed.push(l), now: () => at });
  const file = envFilePath('storage', env);
  assert.deepEqual(result, { ok: true, file, date: '2026-10-13', caveatHash: caveatHash(), region: 'ap-south-1' }, '01:30 IST on 13 Oct is dated 13 Oct in every time zone');
  assert.equal(readFileSync(file, 'utf8'), `MX_KITE_STORAGE_ACK=2026-10-13 ${caveatHash()}\nMX_SUPABASE_REGION=ap-south-1\n`);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const caveatLines = printed.filter((l) => l.startsWith('  '));
  assert.equal(caveatLines.map((l) => l.trim()).join(' '), CAVEAT_TEXT, 'the whole caveat is printed');
  assert.ok(caveatLines.every((l) => l.length <= 90), 'wrapped for the terminal');
  assert.ok(!printed.some((l) => l.startsWith('Warning: region_not_india')));
  assert.deepEqual(readStorageAck(env), { ok: true, date: '2026-10-13', caveatHash: caveatHash(), region: 'ap-south-1' });

  const abroad = tempConfig();
  const lines = [];
  const t2 = makeFakeTty({ chunks: [`${ACK_PHRASE}\r`, 'mumbai\r', 'us-east-1\r'] });
  await ackMain({ env: abroad, input: t2.input, output: t2.output, print: (l) => lines.push(l), now: () => at });
  assert.ok(lines.some((l) => l.startsWith('A region looks like ap-south-1')));
  assert.ok(lines.includes(regionWarning('us-east-1')), 'amendment A1: a warning, and the acknowledgement is still recorded');
  assert.equal(readStorageAck(abroad).region, 'us-east-1');
  const unknown = tempConfig();
  const t3 = makeFakeTty({ chunks: [`${ACK_PHRASE}\r`, '-\r'] });
  await ackMain({ env: unknown, input: t3.input, output: t3.output, print: () => {}, now: () => at });
  assert.equal(readStorageAck(unknown).region, '-');

  writeEnvValues('storage', { MX_KITE_STORAGE_ACK: '2026-10-13 0badc0de' }, env);
  const stale = readStorageAck(env);
  assert.equal(stale.ok, false);
  assert.match(stale.reason, /caveat changed/);
  writeEnvValues('storage', { MX_KITE_STORAGE_ACK: '2026-13-45 ' + caveatHash() }, env);
  assert.match(readStorageAck(env).reason, /malformed/);
  const viaEnvOnly = { ...tempConfig(), MX_KITE_STORAGE_ACK: `2026-10-12 ${caveatHash()}`, MX_SUPABASE_REGION: 'ap-south-1' };
  assert.equal(readStorageAck(viaEnvOnly).ok, false, 'an environment variable cannot acknowledge on the user\'s behalf');

  assert.equal(caveatHash(), createHash('sha256').update(CAVEAT_TEXT).digest('hex').slice(0, 8));
  for (const words of ["'Scrape, build databases, or otherwise create permanent copies'", 'India', 'third parties', 'third-party processor', '--store local', 'daily bars', 'universe snapshots', 'run log', 'computed history', 'Written permission from Zerodha is not held']) {
    assert.ok(CAVEAT_TEXT.includes(words), `the caveat says ${words}`);
  }
  assert.deepEqual([ACK_PHRASE, INDIA_REGIONS], ['I ACCEPT THE KITE STORAGE CAVEAT', ['ap-south-1']]);
  const guide = readFileSync(new URL('../STORAGE.md', import.meta.url), 'utf8');
  assert.ok(guide.includes(`> ${CAVEAT_TEXT}`), 'STORAGE.md quotes the caveat exactly');
  assert.doesNotMatch(guide, /sb_(secret|publishable)_[A-Za-z0-9_-]|eyJ[A-Za-z0-9_-]+\./, 'STORAGE.md holds no key');
});

test('STORE-18 with no-network active, every path that would reach a service without an injected fetchImpl throws before sending', async () => {
  assert.throws(() => globalThis.fetch('https://zvxgvakamywpuqpwxjij.supabase.co/rest/v1/'), new RegExp(NETWORK_DISABLED));
  assert.ok(TEST_CONFIG_DIR.startsWith(tmpdir()) && TEST_STORE_DIR.startsWith(tmpdir()));
  assert.notEqual(configDir(), join(homedir(), '.config', 'market-xray'));
  const env = supabaseEnv();
  await withTestContext(async () => {
    await rejectsCode(openHistoryStore({ kind: 'supabase', env }), 'test_guard');
    assert.throws(() => openSupabaseStore({ env }), (e) => e.code === 'test_guard');
    await rejectsCode(checkMain({ argv: ['--store', 'supabase'], env, print: () => {} }), 'test_guard');
    await rejectsCode(purgeMain({ argv: ['--store', 'supabase'], env, print: () => {} }), 'test_guard');
    await rejectsCode(purgeMain({ argv: ['--store', 'local'], env: {}, print: () => {} }), 'test_guard');
    assert.throws(() => configDir({}), (e) => e.code === 'test_guard');
  });
  assert.throws(() => makePostgrestClient({ url: SUPABASE_URL_FIXED, secretKey: FAKE_SECRET }), /needs fetchImpl/);
  const direct = makePostgrestClient({ url: SUPABASE_URL_FIXED, secretKey: FAKE_SECRET, fetchImpl: globalThis.fetch, sleep: async () => {} });
  await assert.rejects(direct.count('daily_bars'), (error) => {
    assert.equal(error.code, 'network_error');
    assert.match(error.message, new RegExp(NETWORK_DISABLED));
    return true;
  });
  const probe = await anonProbe({ url: SUPABASE_URL_FIXED, publishableKey: FAKE_PUBLISHABLE, fetchImpl: globalThis.fetch });
  assert.deepEqual(probe.map((r) => r.outcome), ['unknown', 'unknown']);
});
