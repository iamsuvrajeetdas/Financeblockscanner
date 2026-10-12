// Kite adapter tests with a fake fetch and a temp settings folder: no network,
// and never the real key, secret or session.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { parseEnv, loadConfig, requireSecret, loginUrl, redirectUrl, configFile, sessionFile } from '../adapters/kite/config.js';
import { checksum, sessionExpiry, exchangeRequestToken, saveSession, loadSession, sessionRecord, kiteGet } from '../adapters/kite/session.js';
import { startCallbackServer, main as loginMain } from '../adapters/kite/login.js';
import { describeQuoteAccess, main as checkMain } from '../adapters/kite/check.js';
import { checkInstrumentCsv, main as instrumentsMain, KITE_INSTRUMENT_COLUMNS } from '../adapters/kite/instruments.js';
import { parseInstant } from '../src/time.js';

const KEY = 'testkey0000abcd';
const SECRET = 'testsecret0000xyz';
const tempEnv = (fileText) => {
  const dir = mkdtempSync(join(tmpdir(), 'mx-kite-'));
  const env = { MARKET_XRAY_CONFIG_DIR: dir };
  if (fileText !== undefined) writeFileSync(configFile(env), fileText);
  return { dir, env };
};
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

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
  const notFound = await fetch(`http://127.0.0.1:${ok.port}/other`);
  assert.equal(notFound.status, 404);
  const hit = await fetch(`http://127.0.0.1:${ok.port}/kite/callback?action=login&status=success&request_token=req12345abc`);
  assert.equal(hit.status, 200);
  assert.match(await hit.text(), /got req12345abc\. You can close this tab\./);
  assert.equal(await ok.done, 'got req12345abc.');
  const bad = await startCallbackServer({ port: 0, onRequestToken: async () => 'never' });
  const res = await fetch(`http://127.0.0.1:${bad.port}/kite/callback?status=error`);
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
    const res = await fetch('http://127.0.0.1:48765/kite/callback?status=success&request_token=req12345abc');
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

test('KITE-8 the instrument list is checked against the documented columns and saved dated', async () => {
  const { dir, env } = tempEnv(`KITE_API_KEY=${KEY}\n`);
  try {
    const login = parseInstant('2026-10-12T10:00:00+05:30');
    saveSession(sessionFile(env), sessionRecord({ accessToken: 'tok', userId: 'AB1234', userName: 'Test User' }, login));
    const csv = `${KITE_INSTRUMENT_COLUMNS.join(',')}\n408065,1594,SYNSTOCK,SYNTHETIC STOCK LTD,0,,0,0.05,1,EQ,NSE,NSE\n`;
    assert.deepEqual(checkInstrumentCsv(csv), { rows: 1, missing: [], extra: [] });
    const fetchImpl = async (url) => ({ ok: true, status: 200, text: async () => csv, url });
    const lines = [];
    const out = await instrumentsMain({ argv: ['nse'], env, print: (l) => lines.push(l), fetchImpl, nowMs: login, dataDir: join(dir, 'data') });
    assert.equal(out.ok, true);
    assert.match(out.file, /instruments-NSE-2026-10-12\.csv$/);
    assert.equal(readFileSync(out.file, 'utf8'), csv);
    await assert.rejects(instrumentsMain({ argv: ['BSE'], env, print: () => {}, fetchImpl, nowMs: login, dataDir: join(dir, 'data') }), /exchange must be one of NSE, NFO/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
