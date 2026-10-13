#!/usr/bin/env node
// Download Kite's daily instrument lists (tick and lot sizes, expiries) into the
// gitignored data/kite/ folder, one file per exchange and validity date, with a
// sidecar recording how the date was set (MASTER.md). Zerodha's docs recommend
// fetching the list once a day and storing it. A list already saved for that date is
// never overwritten. Read-only Kite calls; the token is never printed.
//   npm run kite:instruments -- [NSE|NFO|ALL]
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContractError } from '../../src/index.js';
import { formatCount } from '../../src/text.js';
import { loadConfig, sessionFile } from './config.js';
import { loadSession, kiteGet } from './session.js';
import { parseCsv } from '../csv.js';
import { KITE_INSTRUMENT_COLUMNS, LIST_EXCHANGES } from './master.js';
import { DATA_DIR, writeListFiles } from './files.js';

export { KITE_INSTRUMENT_COLUMNS } from './master.js';
export { DATA_DIR } from './files.js';
export const EXCHANGES = LIST_EXCHANGES;

/** Check a downloaded list against the documented columns. */
export function checkInstrumentCsv(text) {
  const { header, records } = parseCsv(text);
  return { rows: records.length, missing: KITE_INSTRUMENT_COLUMNS.filter((c) => !header.includes(c)), extra: header.filter((c) => !KITE_INSTRUMENT_COLUMNS.includes(c)) };
}

/**
 * Fetch and save the chosen lists (default all).
 * @returns {Promise<{ ok: boolean, results: Array<{ exchange: string, status: string, file: string | null, validFor: string | null, basis: string | null, rows: number | null, missing: string[], extra: string[] }> }>}
 */
export async function main({ argv = process.argv.slice(2), env = process.env, print = console.log, fetchImpl = fetch, nowMs = Date.now(), dataDir = DATA_DIR } = {}) {
  const choice = String(argv[0] ?? 'all').toUpperCase();
  const exchanges = choice === 'ALL' ? [...LIST_EXCHANGES] : LIST_EXCHANGES.includes(choice) ? [choice] : null;
  if (exchanges === null) throw new Error(`exchange must be one of NSE, NFO, ALL (got ${argv[0]})`);
  const config = loadConfig(env);
  const loaded = loadSession(sessionFile(env), nowMs);
  if (!loaded.ok) { print(loaded.reason); return { ok: false, results: [] }; }
  const retrievedAt = new Date(nowMs).toISOString();
  const results = [];
  let ok = true;
  for (const exchange of exchanges) {
    const res = await kiteGet(`/instruments/${exchange}`, { apiKey: config.apiKey, accessToken: loaded.session.accessToken, fetchImpl });
    const text = await res.text();
    if (!res.ok) {
      print(`Kite refused the ${exchange} instrument list (HTTP ${res.status}): ${text.slice(0, 200)}`);
      ok = false;
      results.push({ exchange, status: 'refused', file: null, validFor: null, basis: null, rows: null, missing: [], extra: [] });
      continue;
    }
    const lastModified = res.headers?.get?.('last-modified') ?? null;
    const check = checkInstrumentCsv(text);
    let saved;
    try {
      saved = writeListFiles({ dir: dataDir, exchange, text, retrievedAt, lastModified });
    } catch (error) {
      if (!(error instanceof ContractError)) throw error;
      print(`${exchange} list not saved: ${error.message}`);
      ok = false;
      results.push({ exchange, status: 'refused', file: null, validFor: null, basis: null, rows: check.rows, missing: check.missing, extra: check.extra });
      continue;
    }
    if (saved.status === 'conflict') {
      print(`CONFLICT: a different list is already saved for ${saved.validFor}; nothing was overwritten`);
      ok = false;
    } else {
      print(`Saved ${formatCount(saved.rows)} ${exchange} instruments to ${saved.file} (${saved.status}, valid for ${saved.validFor}, ${saved.basis})`);
    }
    if (check.missing.length > 0) print(`  WARNING: documented column(s) missing: ${check.missing.join(', ')}`);
    if (check.extra.length > 0) print(`  note: undocumented column(s) present: ${check.extra.join(', ')}`);
    results.push({ exchange, status: saved.status, file: saved.file, validFor: saved.validFor, basis: saved.basis, rows: saved.rows, missing: check.missing, extra: check.extra });
  }
  return { ok, results };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then((result) => { if (!result.ok) process.exitCode = 1; }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
