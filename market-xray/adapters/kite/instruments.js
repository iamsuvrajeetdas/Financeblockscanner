#!/usr/bin/env node
// Download Kite's daily instrument list (tick and lot sizes, expiries) into the
// gitignored data/ folder, dated, so tick schedules can be built from daily
// snapshots. Zerodha's docs recommend fetching it once a day and storing it.
//   npm run kite:instruments -- [NSE|NFO]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, sessionFile } from './config.js';
import { loadSession, kiteGet } from './session.js';
import { parseCsv } from '../../probe/csv.js';
import { istDate } from '../../src/time.js';

/** Columns documented on the Kite market-quotes page. */
export const KITE_INSTRUMENT_COLUMNS = Object.freeze(['instrument_token', 'exchange_token', 'tradingsymbol', 'name', 'last_price', 'expiry', 'strike', 'tick_size', 'lot_size', 'instrument_type', 'segment', 'exchange']);
export const EXCHANGES = Object.freeze(['NSE', 'NFO']);

export const DATA_DIR = fileURLToPath(new URL('../../data/kite/', import.meta.url));

/** Check a downloaded list against the documented columns. */
export function checkInstrumentCsv(text) {
  const { header, records } = parseCsv(text);
  return { rows: records.length, missing: KITE_INSTRUMENT_COLUMNS.filter((c) => !header.includes(c)), extra: header.filter((c) => !KITE_INSTRUMENT_COLUMNS.includes(c)) };
}

export async function main({ argv = process.argv.slice(2), env = process.env, print = console.log, fetchImpl = fetch, nowMs = Date.now(), dataDir = DATA_DIR } = {}) {
  const exchange = (argv[0] ?? 'NSE').toUpperCase();
  if (!EXCHANGES.includes(exchange)) throw new Error(`exchange must be one of ${EXCHANGES.join(', ')} (got ${argv[0]})`);
  const config = loadConfig(env);
  const loaded = loadSession(sessionFile(env), nowMs);
  if (!loaded.ok) { print(loaded.reason); return { ok: false }; }
  const res = await kiteGet(`/instruments/${exchange}`, { apiKey: config.apiKey, accessToken: loaded.session.accessToken, fetchImpl });
  const text = await res.text();
  if (!res.ok) {
    print(`Kite refused the instrument list (HTTP ${res.status}): ${text.slice(0, 200)}`);
    return { ok: false };
  }
  const check = checkInstrumentCsv(text);
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, `instruments-${exchange}-${istDate(nowMs)}.csv`);
  writeFileSync(file, text);
  print(`Saved ${check.rows} ${exchange} instruments to ${file}.`);
  if (check.missing.length > 0) print(`  WARNING: documented column(s) missing: ${check.missing.join(', ')}`);
  if (check.extra.length > 0) print(`  note: undocumented column(s) present: ${check.extra.join(', ')}`);
  return { ok: true, file, ...check };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
