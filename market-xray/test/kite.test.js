// Kite adapter tests with a fake fetch and a temp settings folder: no network,
// and never the real key, secret or session.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, utimesSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { execFileSync } from 'node:child_process';
import { parseEnv, loadConfig, requireSecret, loginUrl, redirectUrl, configDir, configFile, sessionFile } from '../adapters/kite/config.js';
import { checksum, sessionExpiry, exchangeRequestToken, saveSession, loadSession, sessionRecord, kiteGet } from '../adapters/kite/session.js';
import { startCallbackServer, main as loginMain } from '../adapters/kite/login.js';
import { describeQuoteAccess, main as checkMain } from '../adapters/kite/check.js';
import { checkInstrumentCsv, main as instrumentsMain, KITE_INSTRUMENT_COLUMNS } from '../adapters/kite/instruments.js';
import { parseInstant } from '../src/time.js';
import { NSE_ROWS, NFO_ROWS, csvOf, withRow, sha256, isPendingCode } from './_support/kite-lists.js';

const KEY = 'testkey0000abcd';
const SECRET = 'testsecret0000xyz';
const tempEnv = (fileText) => {
  const dir = mkdtempSync(join(tmpdir(), 'mx-kite-'));
  const env = { MARKET_XRAY_CONFIG_DIR: dir };
  if (fileText !== undefined) writeFileSync(configFile(env), fileText, { mode: 0o600 });
  return { dir, env };
};
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

/** The headers a browser sends when it follows Kite's redirect: a top-level navigation from kite.zerodha.com. */
const NAVIGATION = Object.freeze({ 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Site': 'cross-site' });

/** One GET to the local callback server with node:http (fetch would add Sec-Fetch-Mode: cors). Fails after 5 s. */
function navigate(url, headers = NAVIGATION) {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.setTimeout(5000, () => req.destroy(new Error(`no answer from ${new URL(url).pathname} within 5 s`)));
    req.on('error', reject);
    req.end();
  });
}

test('KITE-1 settings load from the private file or the environment, with fix-it errors', () => {
  assert.deepEqual(parseEnv('# c\nA=1\nB="two"\n\nC = three \nbad\n'), { A: '1', B: 'two', C: 'three' });
  const { dir, env } = tempEnv(`KITE_API_KEY=${KEY}\nKITE_API_SECRET=\n`);
  try {
    const config = loadConfig(env);
    assert.deepEqual([config.apiKey, config.apiSecret, config.port], [KEY, '', 8765]);
    assert.throws(() => requireSecret(config), /Add it yourself to .*kite\.env.*Never paste it into chat/);
    assert.equal(loadConfig({ ...env, KITE_API_SECRET: SECRET }).apiSecret, SECRET, 'the environment overrides the file');
    assert.throws(() => loadConfig({ MARKET_XRAY_CONFIG_DIR: join(dir, 'none') }), /KITE_API_KEY is missing/);
    assert.throws(() => loadConfig({ ...env, KITE_REDIRECT_PORT: '80' }), /KITE_REDIRECT_PORT/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(loginUrl(KEY), `https://kite.zerodha.com/connect/login?v=3&api_key=${KEY}`);
  assert.equal(redirectUrl(8765), 'http://127.0.0.1:8765/kite/callback');
});

test('KITE-2 the checksum and the 06:00 IST expiry follow Kite rules', () => {
  assert.equal(checksum('a', 'b', 'c'), createHash('sha256').update('abc').digest('hex'));
  assert.equal(new Date(sessionExpiry(parseInstant('2026-10-12T10:00:00+05:30'))).toISOString(), '2026-10-13T00:30:00.000Z');
  assert.equal(new Date(sessionExpiry(parseInstant('2026-10-12T05:00:00+05:30'))).toISOString(), '2026-10-12T00:30:00.000Z');
  assert.equal(new Date(sessionExpiry(parseInstant('2026-10-12T06:00:00+05:30'))).toISOString(), '2026-10-13T00:30:00.000Z');
  assert.equal(new Date(sessionExpiry(parseInstant('2026-12-31T23:00:00+05:30'))).toISOString(), '2027-01-01T00:30:00.000Z');
});

test('KITE-3 the token exchange posts the documented form and surfaces Kite errors', async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return json(200, { status: 'success', data: { access_token: 'tok123', user_id: 'AB1234', user_name: 'Test User' } }); };
  const out = await exchangeRequestToken({ apiKey: KEY, apiSecret: SECRET, requestToken: 'req12345abc', fetchImpl });
  assert.deepEqual(out, { accessToken: 'tok123', userId: 'AB1234', userName: 'Test User' });
  assert.equal(seen.url, 'https://api.kite.trade/session/token');
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.headers['X-Kite-Version'], '3');
  const form = new URLSearchParams(seen.init.body);
  assert.deepEqual([form.get('api_key'), form.get('request_token'), form.get('checksum')], [KEY, 'req12345abc', checksum(KEY, 'req12345abc', SECRET)]);
  assert.equal(form.get('api_secret'), null, 'the secret itself is never sent');
  await assert.rejects(exchangeRequestToken({ apiKey: KEY, apiSecret: SECRET, requestToken: 'req12345abc', fetchImpl: async () => json(403, { status: 'error', message: 'Token is invalid or has expired.' }) }), /HTTP 403\): Token is invalid/);
  await assert.rejects(exchangeRequestToken({ apiKey: KEY, apiSecret: SECRET, requestToken: 'x', fetchImpl }), /request_token is missing or malformed/);
});

test('KITE-4 sessions are saved privately and refused once expired', () => {
  const { dir, env } = tempEnv();
  try {
    const file = sessionFile(env);
    const login = parseInstant('2026-10-12T10:00:00+05:30');
    saveSession(file, sessionRecord({ accessToken: 'tok', userId: 'AB1234', userName: 'Test User' }, login));
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(loadSession(file, login + 1000).ok, true);
    assert.match(loadSession(file, parseInstant('2026-10-13T06:00:00+05:30')).reason, /expired at 2026-10-13T00:30:00.000Z/);
    assert.match(loadSession(join(dir, 'missing.json'), login).reason, /run npm run kite:login/);
    writeFileSync(file, '{');
    assert.match(loadSession(file, login).reason, /not valid JSON/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('KITE-5 the local callback server accepts only a successful Kite redirect', async () => {
  const ok = await startCallbackServer({ port: 0, onRequestToken: async (t) => `got ${t}.` });
  const notFound = await navigate(`http://127.0.0.1:${ok.port}/other`);
  assert.equal(notFound.status, 404);
  const hit = await navigate(`http://127.0.0.1:${ok.port}/kite/callback?action=login&status=success&request_token=req12345abc`);
  assert.equal(hit.status, 200);
  assert.match(hit.text, /got req12345abc\. You can close this tab\./);
  assert.equal(await ok.done, 'got req12345abc.');
  const bad = await startCallbackServer({ port: 0, onRequestToken: async () => 'never' });
  const res = await navigate(`http://127.0.0.1:${bad.port}/kite/callback?status=error`);
  assert.equal(res.status, 400);
  await assert.rejects(bad.done, /without a successful login \(status error\)/);
  const slow = await startCallbackServer({ port: 0, onRequestToken: async () => 'x', timeoutMs: 30 });
  await assert.rejects(slow.done, /no Kite redirect within 0 seconds/);
});

test('KITE-6 login end to end with a fake Kite: the session is saved, the token is never printed', async () => {
  const { dir, env } = tempEnv(`KITE_API_KEY=${KEY}\nKITE_API_SECRET=${SECRET}\nKITE_REDIRECT_PORT=48765\n`);
  try {
    const lines = [];
    const fetchImpl = async () => json(200, { status: 'success', data: { access_token: 'secret-token-value', user_id: 'AB1234', user_name: 'Test User' } });
    const run = loginMain({ env, print: (l) => lines.push(l), fetchImpl });
    for (let i = 0; i < 50 && !lines.some((l) => l.includes('Waiting')); i++) await new Promise((r) => setTimeout(r, 10));
    const res = await navigate('http://127.0.0.1:48765/kite/callback?status=success&request_token=req12345abc');
    assert.equal(res.status, 200);
    await run;
    assert.ok(lines.some((l) => l.includes(`api_key=${KEY}`)), 'the login link is printed');
    assert.ok(lines.some((l) => l.includes('Logged in to Kite as Test User')));
    assert.ok(!lines.join('\n').includes('secret-token-value') && !lines.join('\n').includes(SECRET), 'neither the token nor the secret is printed');
    assert.equal(JSON.parse(readFileSync(sessionFile(env), 'utf8')).accessToken, 'secret-token-value');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('KITE-7 the account check reports whether this app type can read market data', async () => {
  const { dir, env } = tempEnv(`KITE_API_KEY=${KEY}\n`);
  try {
    const login = parseInstant('2026-10-12T10:00:00+05:30');
    saveSession(sessionFile(env), sessionRecord({ accessToken: 'tok', userId: 'AB1234', userName: 'Test User' }, login));
    const calls = [];
    const personal = async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization });
      return url.endsWith('/user/profile') ? json(200, { status: 'success', data: { user_name: 'Test User', user_id: 'AB1234', broker: 'ZERODHA' } })
        : json(403, { status: 'error', message: 'Insufficient permission for that call.' });
    };
    const lines = [];
    const out = await checkMain({ env, print: (l) => lines.push(l), fetchImpl: personal, nowMs: login + 1000 });
    assert.deepEqual(out, { ok: true, marketData: false });
    assert.equal(calls[0].auth, `token ${KEY}:tok`);
    assert.ok(lines.some((l) => l.includes('A Personal app has no quotes')));
    assert.equal((await describeQuoteAccess(json(200, { status: 'success', data: {} }))).available, true);
    const expired = await checkMain({ env, print: () => {}, fetchImpl: personal, nowMs: parseInstant('2026-10-14T10:00:00+05:30') });
    assert.equal(expired.ok, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('KITE-8 the instrument lists are saved per exchange and validity date, never overwritten, token never printed', async () => {
  const TOKEN = 'secret-token-value-kite8';
  const { dir, env } = tempEnv(`KITE_API_KEY=${KEY}\nKITE_API_SECRET=${SECRET}\n`);
  try {
    const login = parseInstant('2026-10-12T10:00:00+05:30');
    saveSession(sessionFile(env), sessionRecord({ accessToken: TOKEN, userId: 'AB1234', userName: 'Test User' }, login));
    const bodies = { NSE: csvOf(NSE_ROWS), NFO: csvOf(NFO_ROWS) };
    assert.deepEqual(checkInstrumentCsv(bodies.NSE), { rows: 5, missing: [], extra: [] });
    const urls = [];
    const fake = (lastModified, override = {}) => async (url, init) => {
      urls.push({ url, auth: init.headers.Authorization });
      const exchange = url.endsWith('/NSE') ? 'NSE' : 'NFO';
      const headers = new Headers(lastModified ? { 'last-modified': lastModified } : {});
      return { ok: true, status: 200, headers, text: async () => override[exchange] ?? bodies[exchange] };
    };
    const lines = [];
    const print = (l) => lines.push(l);
    const data = join(dir, 'data');
    const LM = 'Sun, 11 Oct 2026 02:44:35 GMT';
    const out = await instrumentsMain({ argv: ['all'], env, print, fetchImpl: fake(LM), nowMs: login, dataDir: data });
    assert.equal(out.ok, true, lines.join('\n'));
    assert.deepEqual(urls.map((u) => u.url), ['https://api.kite.trade/instruments/NSE', 'https://api.kite.trade/instruments/NFO']);
    assert.ok(urls.every((u) => u.auth === `token ${KEY}:${TOKEN}`));
    assert.deepEqual(out.results.map((r) => [r.exchange, r.status, r.validFor, r.basis, r.rows]), [['NSE', 'written', '2026-10-11', 'last-modified', 5], ['NFO', 'written', '2026-10-11', 'last-modified', 12]]);
    for (const exchange of ['NSE', 'NFO']) {
      const file = join(data, `instruments-${exchange}-2026-10-11.csv`);
      assert.equal(readFileSync(file, 'utf8'), bodies[exchange]);
      const meta = JSON.parse(readFileSync(join(data, `instruments-${exchange}-2026-10-11.meta.json`), 'utf8'));
      assert.deepEqual([meta.exchange, meta.validFor, meta.validForBasis, meta.lastModified, meta.retrievedAt, meta.sha256, meta.missingColumns, meta.extraColumns],
        [exchange, '2026-10-11', 'last-modified', LM, '2026-10-12T04:30:00.000Z', sha256(bodies[exchange]), [], []]);
      assert.equal(statSync(file).mode & 0o777, 0o600);
    }
    assert.equal(statSync(data).mode & 0o777, 0o700);
    assert.ok(lines.includes(`Saved 5 NSE instruments to ${join(data, 'instruments-NSE-2026-10-11.csv')} (written, valid for 2026-10-11, last-modified)`), lines.join('\n'));
    const defaultAll = await instrumentsMain({ argv: [], env, print, fetchImpl: fake(LM), nowMs: login + 60000, dataDir: data });
    assert.deepEqual(defaultAll.results.map((r) => [r.exchange, r.status]), [['NSE', 'unchanged'], ['NFO', 'unchanged']], 'the default is all; a rerun is unchanged');
    const changed = await instrumentsMain({ argv: ['nse'], env, print, fetchImpl: fake(LM, { NSE: csvOf(withRow(NSE_ROWS, 'SYNA', { tick_size: '0.1' })) }), nowMs: login + 120000, dataDir: data });
    assert.deepEqual([changed.ok, changed.results.map((r) => r.status)], [false, ['conflict']]);
    assert.ok(lines.includes('CONFLICT: a different list is already saved for 2026-10-11; nothing was overwritten'));
    assert.equal(readFileSync(join(data, 'instruments-NSE-2026-10-11.csv'), 'utf8'), bodies.NSE, 'the original list is kept');
    // No Last-Modified before 09:00 IST: the date cannot be set, so nothing is written.
    const early = join(dir, 'early');
    const earlyRun = () => instrumentsMain({ argv: ['NFO'], env, print, fetchImpl: fake(null), nowMs: parseInstant('2026-10-12T07:00:00+05:30'), dataDir: early });
    if (isPendingCode('snapshot_date')) {
      await assert.rejects(earlyRun(), /^TypeError: Unknown error code snapshot_date$/);
    } else {
      const refused = await earlyRun();
      assert.deepEqual([refused.ok, refused.results.map((r) => r.status)], [false, ['refused']]);
      assert.ok(lines.some((l) => l.startsWith('NFO list not saved: ') && l.includes('fetch after 09:00 IST')));
    }
    assert.equal(existsSync(early), false, 'nothing is written');
    // A list saved before sidecars gets one, keeping its modification time as the earliest retrieval.
    const legacy = join(dir, 'legacy');
    mkdirSync(legacy);
    const legacyFile = join(legacy, 'instruments-NSE-2026-10-12.csv');
    writeFileSync(legacyFile, bodies.NSE, { mode: 0o644 });
    chmodSync(legacyFile, 0o644);
    const saved = new Date(parseInstant('2026-10-12T09:30:00+05:30'));
    utimesSync(legacyFile, saved, saved);
    const meta = await instrumentsMain({ argv: ['NSE'], env, print, fetchImpl: fake(null), nowMs: login, dataDir: legacy });
    assert.deepEqual(meta.results.map((r) => [r.status, r.validFor, r.basis]), [['meta-added', '2026-10-12', 'file-name']]);
    const sidecar = JSON.parse(readFileSync(join(legacy, 'instruments-NSE-2026-10-12.meta.json'), 'utf8'));
    assert.deepEqual([sidecar.retrievedAt, sidecar.lastModified, sidecar.recheck], [saved.toISOString(), null, { retrievedAt: '2026-10-12T04:30:00.000Z', lastModified: null }]);
    assert.deepEqual(readdirSync(legacy).map((f) => statSync(join(legacy, f)).mode & 0o777), [0o600, 0o600]);
    const printed = lines.join('\n');
    assert.ok(!printed.includes(TOKEN) && !printed.includes(SECRET), 'neither the token nor the secret is printed');
    await assert.rejects(instrumentsMain({ argv: ['BSE'], env, print, fetchImpl: fake(LM), nowMs: login, dataDir: data }), /exchange must be one of NSE, NFO, ALL/);
    const refusedByKite = await instrumentsMain({ argv: ['NSE'], env, print, nowMs: login, dataDir: data,
      fetchImpl: async () => ({ ok: false, status: 403, headers: new Headers(), text: async () => '{"status":"error","message":"Insufficient permission"}' }) });
    assert.deepEqual([refusedByKite.ok, refusedByKite.results[0].status], [false, 'refused']);
    assert.ok(lines.some((l) => l.startsWith('Kite refused the NSE instrument list (HTTP 403)')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('KITE-9 a settings file other users can read is refused, and tests can never read the real settings folder', () => {
  const { dir, env } = tempEnv(`KITE_API_KEY=${KEY}\n`);
  try {
    assert.equal(loadConfig(env).apiKey, KEY, 'a mode 600 file loads');
    const loose = join(dir, 'loose');
    mkdirSync(loose);
    writeFileSync(join(loose, 'kite.env'), `KITE_API_KEY=${KEY}\n`, { mode: 0o640 });
    chmodSync(join(loose, 'kite.env'), 0o640);
    assert.throws(() => loadConfig({ MARKET_XRAY_CONFIG_DIR: loose }), /kite\.env can be read by other users; run chmod 600 .*kite\.env/);
    let message = '';
    try { loadConfig({ MARKET_XRAY_CONFIG_DIR: loose }); } catch (error) { message = error.message; }
    assert.ok(!message.includes(KEY), 'the key is never echoed');
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.ok(process.env.NODE_TEST_CONTEXT, 'node --test sets NODE_TEST_CONTEXT');
  assert.throws(() => configDir({}), /^Error: test_guard: tests must set MARKET_XRAY_CONFIG_DIR/);
  assert.throws(() => sessionFile({}), /test_guard/);
  assert.throws(() => loadConfig({ KITE_API_KEY: KEY }), /test_guard/);
  // A blank override counts as unset (as in the Supabase settings reader): never the working folder.
  for (const blank of ['', '  ']) {
    assert.throws(() => configDir({ MARKET_XRAY_CONFIG_DIR: blank }), /test_guard/, JSON.stringify(blank));
    assert.throws(() => sessionFile({ MARKET_XRAY_CONFIG_DIR: blank }), /test_guard/, JSON.stringify(blank));
  }
  // Outside the test runner a blank override gives the default folder, the same one for both readers.
  const home = mkdtempSync(join(tmpdir(), 'mx-home-'));
  try {
    const script = `const k = await import(${JSON.stringify(new URL('../adapters/kite/config.js', import.meta.url).href)});
const s = await import(${JSON.stringify(new URL('../adapters/secrets/env-file.js', import.meta.url).href)});
console.log(JSON.stringify([k.sessionFile({ MARKET_XRAY_CONFIG_DIR: '' }), k.configDir({ MARKET_XRAY_CONFIG_DIR: ' ' }), s.configDir({ MARKET_XRAY_CONFIG_DIR: '' })]));`;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { HOME: home, PATH: process.env.PATH }, encoding: 'utf8' });
    const folder = join(home, '.config', 'market-xray');
    assert.deepEqual(JSON.parse(out), [join(folder, 'kite-session.json'), folder, folder]);
    assert.deepEqual(readdirSync(home), [], 'nothing is read or written');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('KITE-47 the callback helper answers only a navigation to its own host, and the morning wait ends only on a login or the timeout', async () => {
  const exchanged = [];
  const problems = [];
  const helper = await startCallbackServer({
    port: 0, timeoutMs: 10000, keepWaiting: true, onProblem: (message) => problems.push(message),
    onRequestToken: async (token) => {
      exchanged.push(token);
      if (token === 'stray0000abc') throw new Error('Kite answered 403 to the token exchange');
      return 'Logged in.';
    },
  });
  let settled = false;
  helper.done.then(() => { settled = true; }, () => { settled = true; });
  try {
    const base = `http://127.0.0.1:${helper.port}/kite/callback`;
    const pending = async (label) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(settled, false, `${label} must not end the wait`);
    };
    // What a page in the browser can send without navigating: an image, a script, a fetch.
    for (const headers of [
      { 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image', 'Sec-Fetch-Site': 'cross-site' },
      { 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Site': 'cross-site' },
      { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'cross-site' },
    ]) {
      assert.equal((await navigate(`${base}?status=success&request_token=stray0000abc`, headers)).status, 403, JSON.stringify(headers));
    }
    assert.equal((await navigate(`${base}?status=x`, { ...NAVIGATION, Host: `evil.test:${helper.port}` })).status, 421, 'a foreign Host (DNS rebinding)');
    assert.deepEqual(exchanged, [], 'no refused request reaches the token exchange');
    await pending('a refused request');
    // A navigation without a successful login, or with a token Kite refuses, is answered and the helper keeps listening.
    assert.equal((await navigate(`${base}?status=x`)).status, 400);
    assert.equal((await navigate(base)).status, 400);
    assert.equal((await navigate(`${base}?status=success&request_token=stray0000abc`)).status, 502);
    await pending('an unsuccessful redirect');
    assert.deepEqual(problems, [
      'Kite redirect without a successful login (status x)', 'Kite redirect without a successful login (status missing)', 'Kite answered 403 to the token exchange',
    ]);
    // The real redirect still works afterwards.
    const real = await navigate(`${base}?status=success&request_token=req12345abc`, { ...NAVIGATION, Host: `localhost:${helper.port}` });
    assert.equal(real.status, 200);
    assert.equal(await helper.done, 'Logged in.');
    assert.deepEqual(exchanged, ['stray0000abc', 'req12345abc']);
  } finally {
    await helper.close();
  }
});
