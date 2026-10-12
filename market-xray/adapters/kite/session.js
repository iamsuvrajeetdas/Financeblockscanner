// Kite Connect session: exchange the one-time request_token for the day's access
// token, keep it in a private file, and know when it expires (06:00 IST, a
// regulatory rule documented by Kite). Read-only API helpers only.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { istDate, istInstant, parseInstant } from '../../src/time.js';
import { API_ROOT } from './config.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Kite's checksum: SHA-256 of api_key + request_token + api_secret, hex encoded. */
export function checksum(apiKey, requestToken, apiSecret) {
  return createHash('sha256').update(apiKey + requestToken + apiSecret).digest('hex');
}

/** The next 06:00 IST strictly after the login time: when a Kite access token stops working. */
export function sessionExpiry(loginMs) {
  const today = istDate(loginMs);
  const sixToday = istInstant(today, 6, 0, 0);
  if (sixToday > loginMs) return sixToday;
  const tomorrow = istDate(istInstant(today, 12, 0, 0) + DAY_MS);
  return istInstant(tomorrow, 6, 0, 0);
}

export function isRequestToken(value) {
  return typeof value === 'string' && /^[A-Za-z0-9]{8,128}$/.test(value);
}

/** POST /session/token. Returns { accessToken, userId, userName }; throws with Kite's message on failure. */
export async function exchangeRequestToken({ apiKey, apiSecret, requestToken, fetchImpl = fetch }) {
  if (!isRequestToken(requestToken)) throw new Error('request_token is missing or malformed; start the login again');
  const body = new URLSearchParams({ api_key: apiKey, request_token: requestToken, checksum: checksum(apiKey, requestToken, apiSecret) });
  const res = await fetchImpl(`${API_ROOT}/session/token`, {
    method: 'POST',
    headers: { 'X-Kite-Version': '3', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (!res.ok || !json || json.status !== 'success' || !json.data || !json.data.access_token) {
    throw new Error(`Kite token exchange failed (HTTP ${res.status}): ${json && json.message ? json.message : 'no message'}`);
  }
  return { accessToken: json.data.access_token, userId: json.data.user_id ?? null, userName: json.data.user_name ?? null };
}

/** Write the session privately (folder 700, file 600). */
export function saveSession(file, session) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(session, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** Build the session record from an exchange result and the login instant. */
export function sessionRecord(result, loginMs) {
  return {
    userId: result.userId, userName: result.userName, accessToken: result.accessToken,
    loginTime: new Date(loginMs).toISOString(), expiresAt: new Date(sessionExpiry(loginMs)).toISOString(),
  };
}

/** Load a live session, or say why there is none. */
export function loadSession(file, nowMs) {
  if (!existsSync(file)) return { ok: false, reason: 'no Kite session yet: run npm run kite:login' };
  let session;
  try { session = JSON.parse(readFileSync(file, 'utf8')); } catch { return { ok: false, reason: `${file} is not valid JSON: run npm run kite:login` }; }
  if (!session || typeof session.accessToken !== 'string' || typeof session.expiresAt !== 'string') return { ok: false, reason: `${file} is incomplete: run npm run kite:login` };
  if (nowMs >= parseInstant(session.expiresAt)) return { ok: false, reason: `the Kite session expired at ${session.expiresAt} (tokens end at 06:00 IST): run npm run kite:login` };
  return { ok: true, session };
}

/** An authenticated read-only GET against the Kite API. */
export function kiteGet(path, { apiKey, accessToken, fetchImpl = fetch }) {
  return fetchImpl(`${API_ROOT}${path}`, { method: 'GET', headers: { 'X-Kite-Version': '3', Authorization: `token ${apiKey}:${accessToken}` } });
}
