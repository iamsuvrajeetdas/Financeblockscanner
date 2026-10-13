// Private settings files in ~/.config/market-xray (folder 700, files 600):
// supabase.env holds the Supabase URL and keys, storage.env the user's storage
// acknowledgement and recorded region. Values are read and written here only,
// never printed; callers show a length and a fingerprint instead.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AdapterError } from '../errors.js';

export const ENV_FILES = Object.freeze(['supabase', 'storage']);

const KEY_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * The private settings folder. MARKET_XRAY_CONFIG_DIR overrides it. Under the
 * Node test runner a missing override is refused, so a test can never read or
 * write the real settings.
 * @param {Record<string, string | undefined>} [env]
 */
export function configDir(env = process.env) {
  const override = env.MARKET_XRAY_CONFIG_DIR;
  if (typeof override === 'string' && override.trim() !== '') return override;
  if (process.env.NODE_TEST_CONTEXT) {
    throw new AdapterError({
      code: 'test_guard', area: 'settings', problem: 'a test asked for the real settings folder ~/.config/market-xray',
      hint: 'Import test/_support/no-network.js first, or pass an env with MARKET_XRAY_CONFIG_DIR set to a temporary folder.',
    });
  }
  return join(homedir(), '.config', 'market-xray');
}

/** Path of one settings file: <configDir>/<name>.env. */
export function envFilePath(name, env = process.env) {
  if (!ENV_FILES.includes(name)) throw new TypeError(`Unknown settings file "${String(name).slice(0, 20)}": expected one of ${ENV_FILES.join(', ')}`);
  return join(configDir(env), `${name}.env`);
}

/** Parse KEY=VALUE lines; blank lines and # comments are ignored; surrounding quotes are removed (as the Kite settings reader). */
export function parseEnv(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2) || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

/** The key a settings line assigns, or null for blank, comment and malformed lines. */
function lineKey(raw) {
  const line = raw.trim();
  if (line === '' || line.startsWith('#')) return null;
  const eq = line.indexOf('=');
  return eq <= 0 ? null : line.slice(0, eq).trim();
}

/**
 * Read one settings file. A missing file reads as {}. A file other users can
 * read or write is refused (config_insecure) and its contents are not used.
 */
export function readEnvFile(name, env = process.env) {
  const file = envFilePath(name, env);
  if (!existsSync(file)) return {};
  const info = statSync(file);
  if (!info.isFile()) {
    throw new AdapterError({ code: 'config_invalid', area: 'settings', problem: `${file} is not a regular file`, hint: `Remove it and save the setting again.` });
  }
  if ((info.mode & 0o077) !== 0) {
    throw new AdapterError({
      code: 'config_insecure', area: 'settings', problem: `the settings file can be read by other users (mode ${(info.mode & 0o777).toString(8)})`,
      hint: `Run chmod 600 ${file}, then consider rotating its keys.`,
    });
  }
  return parseEnv(readFileSync(file, 'utf8'));
}

function checkValues(values) {
  if (typeof values !== 'object' || values === null || Array.isArray(values)) throw new TypeError('values must be an object of KEY: value strings');
  const out = [];
  for (const key of Object.keys(values)) {
    if (!KEY_NAME.test(key)) throw new TypeError(`setting name ${key.slice(0, 40)} must be upper-case letters, digits and _`);
    const value = values[key];
    if (typeof value !== 'string') throw new TypeError(`setting ${key} must be a string`);
    if (/[\r\n\0]/.test(value)) throw new TypeError(`setting ${key} contains a line break or NUL; it was not saved`);
    if (value !== value.trim()) throw new TypeError(`setting ${key} has leading or trailing spaces; it was not saved`);
    out.push([key, value]);
  }
  return out;
}

/**
 * Write settings privately. Keys already in the file are replaced in place (a
 * later duplicate of a replaced key is dropped), every other line and comment
 * keeps its order, and new keys are appended. The file is written to a
 * temporary sibling with mode 600 and renamed over the original.
 * @returns {{ file: string }}
 */
export function writeEnvValues(name, values, env = process.env) {
  const pairs = checkValues(values);
  const dir = configDir(env);
  const file = envFilePath(name, env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const pending = new Map(pairs);
  const done = new Set();
  const lines = before === '' ? [] : before.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const kept = [];
  for (const raw of lines) {
    const key = lineKey(raw);
    if (key !== null && pending.has(key)) {
      if (done.has(key)) continue;
      kept.push(`${key}=${pending.get(key)}`);
      done.add(key);
      continue;
    }
    kept.push(raw);
  }
  for (const [key, value] of pairs) if (!done.has(key)) kept.push(`${key}=${value}`);
  const text = `${kept.join('\n')}\n`;
  const tmp = `${file}.tmp-${process.pid}`;
  rmSync(tmp, { force: true });
  try {
    writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
  chmodSync(file, 0o600);
  return { file };
}

/** The first 8 hex characters of a value's SHA-256: shows which key is saved without showing the key. */
export function fingerprint(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 8);
}
