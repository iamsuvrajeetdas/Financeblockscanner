// Kite Connect settings. Keys, the secret and session tokens live in a private
// folder outside the repository (~/.config/market-xray, mode 600) or in
// environment variables. Nothing here prints a secret or a token.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const LOGIN_URL = 'https://kite.zerodha.com/connect/login';
export const API_ROOT = 'https://api.kite.trade';
export const CALLBACK_PATH = '/kite/callback';
export const DEFAULT_PORT = 8765;

/**
 * The private settings folder; MARKET_XRAY_CONFIG_DIR overrides it. A blank value counts as
 * unset, as in adapters/secrets/env-file.js, so the session token never lands in the working
 * folder. Under node --test (NODE_TEST_CONTEXT) the override is required, so a test can never
 * read the real folder.
 */
export function configDir(env = process.env) {
  const override = env.MARKET_XRAY_CONFIG_DIR;
  if (typeof override === 'string' && override.trim() !== '') return override;
  if (process.env.NODE_TEST_CONTEXT) {
    throw new Error('test_guard: tests must set MARKET_XRAY_CONFIG_DIR so the real settings folder is never read');
  }
  return join(homedir(), '.config', 'market-xray');
}

export const configFile = (env = process.env) => join(configDir(env), 'kite.env');
export const sessionFile = (env = process.env) => join(configDir(env), 'kite-session.json');

/** Parse KEY=VALUE lines; blank lines and # comments are ignored; surrounding quotes are removed. */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

/**
 * Load settings from the environment first, then the private file. Throws a fix-it
 * message when the key is missing, or when other users can read the file.
 */
export function loadConfig(env = process.env) {
  const file = configFile(env);
  const exists = existsSync(file);
  if (exists && (statSync(file).mode & 0o077) !== 0) throw new Error(`${file} can be read by other users; run chmod 600 ${file}`);
  const fromFile = exists ? parseEnv(readFileSync(file, 'utf8')) : {};
  const pick = (k) => (env[k] ?? '').trim() || (fromFile[k] ?? '').trim();
  const apiKey = pick('KITE_API_KEY');
  if (!/^[A-Za-z0-9]{6,64}$/.test(apiKey)) {
    throw new Error(`KITE_API_KEY is missing or malformed. Put it in ${file} as KITE_API_KEY=<your key>, or set the environment variable.`);
  }
  const port = Number(pick('KITE_REDIRECT_PORT') || DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`KITE_REDIRECT_PORT must be a port from 1024 to 65535 (got ${pick('KITE_REDIRECT_PORT')}).`);
  return { apiKey, apiSecret: pick('KITE_API_SECRET'), port, file };
}

/** The secret is needed only for the token exchange; the error says where to put it, never asks for it in chat. */
export function requireSecret(config) {
  if (!config.apiSecret) throw new Error(`KITE_API_SECRET is empty. Add it yourself to ${config.file} as KITE_API_SECRET=<your secret>. Never paste it into chat or commit it.`);
  return config.apiSecret;
}

export function loginUrl(apiKey) {
  return `${LOGIN_URL}?v=3&api_key=${encodeURIComponent(apiKey)}`;
}

export function redirectUrl(port) {
  return `http://127.0.0.1:${port}${CALLBACK_PATH}`;
}
