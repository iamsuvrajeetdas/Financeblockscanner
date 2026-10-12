#!/usr/bin/env node
// Kite account check: confirms the saved session works and whether this app type
// can read market data. Read-only calls: /user/profile and one /quote request.
//   npm run kite:check
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, sessionFile } from './config.js';
import { loadSession, kiteGet } from './session.js';

/** Turn a /quote response into a plain verdict about market-data access. */
export async function describeQuoteAccess(res) {
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (res.ok && json && json.status === 'success') return { available: true, text: 'Market data: available (quotes and depth can be read).' };
  const message = json && json.message ? json.message : `HTTP ${res.status}`;
  return {
    available: false,
    text: `Market data: not available (${message}). A Personal app has no quotes, depth, WebSockets or candles; switch the app to the Connect type for those.`,
  };
}

export async function main({ env = process.env, print = console.log, fetchImpl = fetch, nowMs = Date.now() } = {}) {
  const config = loadConfig(env);
  const loaded = loadSession(sessionFile(env), nowMs);
  if (!loaded.ok) { print(loaded.reason); return { ok: false }; }
  const auth = { apiKey: config.apiKey, accessToken: loaded.session.accessToken, fetchImpl };
  const profileRes = await kiteGet('/user/profile', auth);
  let profile = null;
  try { profile = await profileRes.json(); } catch { profile = null; }
  if (!profileRes.ok || !profile || profile.status !== 'success') {
    print(`Kite session rejected (${profile && profile.message ? profile.message : `HTTP ${profileRes.status}`}): run npm run kite:login`);
    return { ok: false };
  }
  print(`Kite session works: ${profile.data.user_name ?? profile.data.user_id} (${profile.data.broker ?? 'broker unknown'}), valid until ${loaded.session.expiresAt}.`);
  const quote = await describeQuoteAccess(await kiteGet('/quote?i=NSE:INFY', auth));
  print(quote.text);
  return { ok: true, marketData: quote.available };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
