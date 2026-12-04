import './_support/no-network.js';
import { testTempDir } from './_support/no-network.js';
// Secrets: the hidden prompt, private settings files, key checkers, the
// Supabase settings loader and secret:set. Temporary folders only; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readValue, readLine } from '../adapters/secrets/prompt.js';
import { configDir, envFilePath, fingerprint, parseEnv, readEnvFile, writeEnvValues, ENV_FILES } from '../adapters/secrets/env-file.js';
import { main as secretSet, SECRET_TARGETS } from '../adapters/secrets/secret-set.js';
import {
  checkPublishable, checkSupabaseSecret, checkSupabaseUrl, isSupabaseConfigured, loadSupabaseConfig, SCHEMA, SUPABASE_PROJECT_REF, SUPABASE_URL_FIXED,
} from '../adapters/supabase/config.js';
import { AdapterError, ADAPTER_ERROR_CODES, redact } from '../adapters/errors.js';
import { makeFakeTty } from './_support/fake-tty.js';
import { FAKE_PUBLISHABLE, FAKE_SECRET } from './_support/fake-postgrest.js';

const tempEnv = () => ({ MARKET_XRAY_CONFIG_DIR: testTempDir('secret-') });
const modeOf = (path) => statSync(path).mode & 0o777;

async function rejection(promise) {
  try { await promise; } catch (error) { return error; }
  throw new Error('expected a rejection');
}

test('SECRET-1 readValue masks input: one * per character, backspace, empty Enter ignored, escape sequences and paste markers dropped, trimmed, cancel paths restore the terminal', async () => {
  const typed = '\r' + 'ab' + 'c' + '\u007f' + 'X' + '\b' + '\u001b[200~' + 'pasted\n' + '\u001b[201~' + '\u001b[A' + '\u001bOB' + ' ' + '\u0001' + '\r';
  const tty = makeFakeTty({ chunks: [typed] });
  const value = await readValue({ input: tty.input, output: tty.output, prompt: 'Key: ' });
  assert.equal(value, 'abpasted');
  assert.ok(tty.output.text.startsWith('Key: '));
  assert.equal([...tty.output.text].filter((c) => c === '*').length, 11, 'one * per accepted character, deleted ones included');
  assert.equal((tty.output.text.match(/\x08 \x08/g) ?? []).length, 2, 'each backspace erases one star');
  assert.ok(!/[a-z]{2}/.test(tty.output.text.slice(5)), 'no typed character is echoed');
  assert.ok(tty.output.text.endsWith('\n'));
  assert.deepEqual(tty.calls.rawMode, [true, false]);
  assert.equal(tty.calls.pause, 1);

  const echo = makeFakeTty({ chunks: ['ap-south-1\r'] });
  assert.equal(await readLine({ input: echo.input, output: echo.output, prompt: '> ' }), 'ap-south-1');
  assert.equal(echo.output.text, '> ap-south-1\n', 'readLine echoes, unmasked');

  const twoStep = makeFakeTty({ chunks: ['x\u0004y\r'] });
  assert.equal(await readValue({ input: twoStep.input, output: twoStep.output }), 'xy', 'Ctrl-D with text is ignored');

  const cases = [['\u0003', 'Ctrl-C'], ['\u0004', 'Ctrl-D on empty input']];
  for (const [chunk, label] of cases) {
    const tty2 = makeFakeTty({ chunks: [`ab${chunk === '\u0004' ? '\u007f\u007f' : ''}${chunk}`] });
    const error = await rejection(readValue({ input: tty2.input, output: tty2.output }));
    assert.equal(error.code, 'cancelled', label);
    assert.deepEqual(tty2.calls.rawMode, [true, false], `${label}: raw mode restored`);
    assert.equal(tty2.calls.pause, 1);
  }
  const ended = makeFakeTty({ chunks: [], endWhenEmpty: true });
  const endError = await rejection(readValue({ input: ended.input, output: ended.output }));
  assert.equal(endError.code, 'cancelled');
  assert.deepEqual(ended.calls.rawMode, [true, false]);
  const broken = makeFakeTty({ chunks: [] });
  broken.output.write = () => { throw new Error('terminal closed'); };
  await assert.rejects(readValue({ input: broken.input, output: broken.output, prompt: 'x' }), /terminal closed/);
  assert.deepEqual(broken.calls.rawMode, [true, false], 'raw mode is restored when writing the prompt fails');
});

test('SECRET-2 a non-TTY input is refused with not_a_terminal before any data is read', async () => {
  const piped = makeFakeTty({ isTTY: false, chunks: [`${FAKE_SECRET}\r`] });
  const error = await rejection(readValue({ input: piped.input, output: piped.output, prompt: 'Key: ' }));
  assert.ok(error instanceof AdapterError);
  assert.equal(error.code, 'not_a_terminal');
  assert.match(error.message, /See SPEC\.md#adp-not_a_terminal$/);
  assert.deepEqual([piped.calls.resume, piped.calls.reads, piped.pending], [0, 0, 1], 'nothing was read');
  assert.equal(piped.output.text, '', 'not even the prompt was written');
  const env = tempEnv();
  const viaCli = await rejection(secretSet({ argv: ['supabase'], env, input: makeFakeTty({ isTTY: false, chunks: [`${FAKE_SECRET}\r`] }).input, output: piped.output, print: () => {} }));
  assert.equal(viaCli.code, 'not_a_terminal');
  assert.deepEqual(readdirSync(env.MARKET_XRAY_CONFIG_DIR), [], 'nothing was written');
});

test('SECRET-3 writeEnvValues: folder 700, file 600, other lines kept in order, no temp file left, unsafe values refused', () => {
  const root = testTempDir('secret-');
  const env = { MARKET_XRAY_CONFIG_DIR: join(root, 'market-xray') };
  const first = writeEnvValues('supabase', { SUPABASE_URL: SUPABASE_URL_FIXED }, env);
  assert.equal(first.file, envFilePath('supabase', env));
  assert.equal(modeOf(env.MARKET_XRAY_CONFIG_DIR), 0o700);
  assert.equal(modeOf(first.file), 0o600);
  const before = `# Market X-Ray settings\nSUPABASE_URL=${SUPABASE_URL_FIXED}\n\nOTHER="kept as is"\n# rotate below\nSUPABASE_SECRET_KEY=sb_secret_old\nSUPABASE_SECRET_KEY=sb_secret_older\n`;
  writeFileSync(first.file, before, { mode: 0o644 });
  chmodSync(env.MARKET_XRAY_CONFIG_DIR, 0o755);
  writeEnvValues('supabase', { SUPABASE_SECRET_KEY: FAKE_SECRET, SUPABASE_PUBLISHABLE_KEY: FAKE_PUBLISHABLE }, env);
  assert.equal(readFileSync(first.file, 'utf8'),
    `# Market X-Ray settings\nSUPABASE_URL=${SUPABASE_URL_FIXED}\n\nOTHER="kept as is"\n# rotate below\nSUPABASE_SECRET_KEY=${FAKE_SECRET}\nSUPABASE_PUBLISHABLE_KEY=${FAKE_PUBLISHABLE}\n`);
  assert.equal(modeOf(first.file), 0o600);
  assert.equal(modeOf(env.MARKET_XRAY_CONFIG_DIR), 0o700);
  assert.deepEqual(readdirSync(env.MARKET_XRAY_CONFIG_DIR), ['supabase.env'], 'no temporary file is left');
  assert.equal(parseEnv(readFileSync(first.file, 'utf8')).OTHER, 'kept as is');
  const snapshot = readFileSync(first.file, 'utf8');
  for (const bad of ['two\nlines', 'cr\rhere', 'nul\0', ' leading', 'trailing ']) {
    assert.throws(() => writeEnvValues('supabase', { SUPABASE_SECRET_KEY: bad }, env), TypeError, JSON.stringify(bad));
  }
  assert.throws(() => writeEnvValues('supabase', { 'bad key': 'x' }, env), TypeError);
  assert.throws(() => writeEnvValues('other', { A: 'x' }, env), TypeError);
  assert.equal(readFileSync(first.file, 'utf8'), snapshot, 'a refused write changes nothing');
  try { writeEnvValues('supabase', { SUPABASE_SECRET_KEY: `${FAKE_SECRET}\nX=1` }, env); } catch (error) {
    assert.ok(!error.message.includes(FAKE_SECRET), 'the refusal never quotes the value');
  }
  assert.deepEqual(ENV_FILES, ['supabase', 'storage']);
  assert.deepEqual(parseEnv('# c\nA=1\nB="two"\n\nC = three \nbad\nD=\'q\'\n'), { A: '1', B: 'two', C: 'three', D: 'q' });
  assert.equal(fingerprint('abc'), createHash('sha256').update('abc').digest('hex').slice(0, 8));
});

test('SECRET-4 checkers refuse the publishable key, legacy JWTs and other hosts, accept a secret key, and never quote the input', () => {
  const publishable = checkSupabaseSecret(FAKE_PUBLISHABLE);
  assert.equal(publishable.ok, false);
  assert.match(publishable.problem, /publishable key; it is public by design and cannot be used to store data\. Use the secret key \(sb_secret_…\)/);
  assert.match(publishable.problem, /Settings > API Keys/);
  const jwt = checkSupabaseSecret('eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.TAILSIGNATURE');
  assert.equal(jwt.ok, false);
  assert.match(jwt.problem, /legacy JWT keys are not accepted; create a secret key in Settings > API Keys/);
  assert.deepEqual(checkSupabaseSecret(`sb_secret_${'A'.repeat(20)}`), { ok: true, value: `sb_secret_${'A'.repeat(20)}` });
  assert.equal(checkSupabaseSecret(FAKE_SECRET).ok, true);
  const refused = [`sb_secret_${'Q'.repeat(19)}`, 'sb_secret_TAILVALUE!!!!!!!!!!!!!!!!!!!!!', 'TAILVALUEWITHOUTPREFIX0000000000', '', `sb_secret_${'Q'.repeat(201)}`];
  for (const value of refused) {
    const r = checkSupabaseSecret(value);
    assert.equal(r.ok, false, value.slice(0, 12));
    assert.ok(!r.problem.includes('TAILVALUE') && !r.problem.includes('QQQQ'), 'the input is never quoted');
  }
  assert.ok(!jwt.problem.includes('TAILSIGNATURE'));
  assert.ok(!publishable.problem.includes(FAKE_PUBLISHABLE.slice(15)));
  for (const url of ['https://example.com', 'https://abcdefghijklmnopqrst.supabase.co', 'http://zvxgvakamywpuqpwxjij.supabase.co', `${SUPABASE_URL_FIXED}//`, `${SUPABASE_URL_FIXED}/rest/v1`, '']) {
    const r = checkSupabaseUrl(url);
    assert.equal(r.ok, false, url);
    assert.ok(!r.problem.includes('example.com') && !r.problem.includes('abcdefghijklmnopqrst'), 'the input is never quoted');
  }
  assert.deepEqual(checkSupabaseUrl(`${SUPABASE_URL_FIXED}/`), { ok: true, value: SUPABASE_URL_FIXED });
  assert.equal(checkPublishable(FAKE_PUBLISHABLE).ok, true);
  assert.equal(checkPublishable(FAKE_SECRET).ok, false);
  assert.deepEqual([SUPABASE_PROJECT_REF, SUPABASE_URL_FIXED, SCHEMA], ['zvxgvakamywpuqpwxjij', 'https://zvxgvakamywpuqpwxjij.supabase.co', 'market_xray']);
  assert.equal(redact(`a ${FAKE_SECRET} b ${FAKE_PUBLISHABLE} c eyJa.b_c.d-e token key1:tok2 d secret-word`, ['secret-word']), 'a [redacted] b [redacted] c [redacted] [redacted] d [redacted]');
});

test('SECRET-5 settings files other users can read are refused; the environment overrides the file; keys are hidden; the real folder is guarded in tests', () => {
  const env = tempEnv();
  writeEnvValues('supabase', { SUPABASE_URL: SUPABASE_URL_FIXED, SUPABASE_SECRET_KEY: FAKE_SECRET, SUPABASE_PUBLISHABLE_KEY: FAKE_PUBLISHABLE }, env);
  const file = envFilePath('supabase', env);
  for (const mode of [0o640, 0o604]) {
    chmodSync(file, mode);
    assert.throws(() => readEnvFile('supabase', env), (e) => e.code === 'config_insecure' && e.message.includes(`chmod 600 ${file}`), mode.toString(8));
    assert.throws(() => loadSupabaseConfig(env), (e) => e.code === 'config_insecure');
    assert.equal(isSupabaseConfigured(env), false);
  }
  chmodSync(file, 0o600);
  const config = loadSupabaseConfig(env);
  assert.deepEqual({ ...config }, { url: SUPABASE_URL_FIXED, host: 'zvxgvakamywpuqpwxjij.supabase.co', projectRef: SUPABASE_PROJECT_REF, schema: 'market_xray', file, hasPublishable: true });
  assert.equal(config.secretKey, FAKE_SECRET);
  assert.equal(config.publishableKey, FAKE_PUBLISHABLE);
  for (const text of [JSON.stringify(config), inspect(config), inspect(config, { depth: 3 }), Object.keys(config).join(',')]) {
    assert.ok(!text.includes(FAKE_SECRET) && !text.includes(FAKE_PUBLISHABLE), 'keys are hidden');
  }
  assert.ok(Object.isFrozen(config));
  const other = `sb_secret_${'E'.repeat(31)}`;
  assert.equal(loadSupabaseConfig({ ...env, SUPABASE_SECRET_KEY: other }).secretKey, other, 'the environment overrides the file');
  assert.throws(() => loadSupabaseConfig({ ...env, SUPABASE_URL: 'https://example.com' }), (e) => e.code === 'config_invalid');
  assert.throws(() => loadSupabaseConfig({ ...env, SUPABASE_SECRET_KEY: FAKE_PUBLISHABLE }), (e) => e.code === 'config_invalid' && !e.message.includes(FAKE_PUBLISHABLE));
  assert.throws(() => loadSupabaseConfig({ ...env, SUPABASE_PUBLISHABLE_KEY: 'pk_wrong_shape_000000000000000' }), (e) => e.code === 'config_invalid');
  const empty = tempEnv();
  assert.throws(() => loadSupabaseConfig(empty), (e) => e.code === 'config_missing' && /npm run secret:set -- supabase/.test(e.message));
  assert.deepEqual(readEnvFile('storage', empty), {});
  const noPublishable = tempEnv();
  writeEnvValues('supabase', { SUPABASE_URL: SUPABASE_URL_FIXED, SUPABASE_SECRET_KEY: FAKE_SECRET }, noPublishable);
  assert.equal(loadSupabaseConfig(noPublishable).hasPublishable, false);
  assert.equal(loadSupabaseConfig(noPublishable).publishableKey, null);
  assert.equal(isSupabaseConfigured(noPublishable), true);

  const saved = process.env.NODE_TEST_CONTEXT;
  process.env.NODE_TEST_CONTEXT = saved ?? 'child';
  try {
    assert.throws(() => configDir({}), (e) => e.code === 'test_guard' && e.message.includes('See SPEC.md#adp-test_guard'));
    assert.throws(() => loadSupabaseConfig({}), (e) => e.code === 'test_guard');
    assert.equal(configDir(env), env.MARKET_XRAY_CONFIG_DIR);
    assert.equal(configDir(), process.env.MARKET_XRAY_CONFIG_DIR, 'no-network.js points the default at a temporary folder');
  } finally {
    if (saved === undefined) delete process.env.NODE_TEST_CONTEXT; else process.env.NODE_TEST_CONTEXT = saved;
  }
  assert.throws(() => new AdapterError({ code: 'no_such_code', area: 'x', problem: 'y' }), /Unknown adapter error code/);
  assert.equal(Object.keys(ADAPTER_ERROR_CODES).length, 29);
});

test('SECRET-6 secret:set writes supabase.env from a hidden prompt and prints the length and fingerprint, never the value', async () => {
  const env = tempEnv();
  mkdirSync(env.MARKET_XRAY_CONFIG_DIR, { recursive: true });
  writeFileSync(join(env.MARKET_XRAY_CONFIG_DIR, 'supabase.env'), `# mine\nSUPABASE_PUBLISHABLE_KEY=${FAKE_PUBLISHABLE}\n`, { mode: 0o600 });
  const tty = makeFakeTty({ chunks: [`${FAKE_PUBLISHABLE}\r`, `  ${FAKE_SECRET}  \r`] });
  const printed = [];
  const result = await secretSet({ argv: ['--', 'supabase'], env, input: tty.input, output: tty.output, print: (line) => printed.push(line) });
  const file = envFilePath('supabase', env);
  const fp = fingerprint(FAKE_SECRET);
  assert.deepEqual(result, { ok: true, target: 'supabase', file, saved: [{ key: 'SUPABASE_SECRET_KEY', length: 41, fingerprint: fp }] });
  assert.match(printed[0], /^Not saved: that is the publishable key/);
  assert.ok(printed.includes(`Saved SUPABASE_SECRET_KEY (41 characters, fingerprint ${fp}) to ${file} (mode 600). The value was not printed.`));
  assert.ok(printed.includes(`Also saved SUPABASE_URL=${SUPABASE_URL_FIXED}.`));
  const everything = `${printed.join('\n')}\n${tty.output.text}`;
  assert.ok(!everything.includes(FAKE_SECRET) && !everything.includes(FAKE_PUBLISHABLE.slice(15)), 'no key was printed or echoed');
  assert.equal(readFileSync(file, 'utf8'), `# mine\nSUPABASE_PUBLISHABLE_KEY=${FAKE_PUBLISHABLE}\nSUPABASE_SECRET_KEY=${FAKE_SECRET}\nSUPABASE_URL=${SUPABASE_URL_FIXED}\n`);
  assert.equal(modeOf(file), 0o600);
  assert.equal(loadSupabaseConfig(env).secretKey, FAKE_SECRET);

  const rotate = makeFakeTty({ chunks: [`sb_secret_${'R'.repeat(31)}\r`] });
  const lines = [];
  await secretSet({ argv: ['supabase'], env, input: rotate.input, output: rotate.output, print: (l) => lines.push(l) });
  assert.ok(!lines.some((l) => l.startsWith('Also saved')), 'an existing URL is kept, not rewritten');
  assert.equal(loadSupabaseConfig(env).secretKey, `sb_secret_${'R'.repeat(31)}`);

  const wrong = makeFakeTty({ chunks: ['nope\r', 'eyJa.b.c\r', 'short\r'] });
  const tooMany = await rejection(secretSet({ argv: ['supabase'], env, input: wrong.input, output: wrong.output, print: () => {} }));
  assert.equal(tooMany.code, 'config_invalid');
  await assert.rejects(secretSet({ argv: ['kite'], env, input: rotate.input, output: rotate.output, print: () => {} }), /target must be supabase \(got "kite"\)/);
  const leak = await rejection(secretSet({ argv: [FAKE_SECRET], env, input: rotate.input, output: rotate.output, print: () => {} }));
  assert.ok(!leak.message.includes(FAKE_SECRET.slice(10)), 'a key passed as an argument is not echoed');
  assert.deepEqual(SECRET_TARGETS, ['supabase']);
});
