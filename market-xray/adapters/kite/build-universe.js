#!/usr/bin/env node
// Seal the day's F&O-stock universe from the saved Kite instrument lists into the
// gitignored data/universe/ folder, and report what it holds. Reads local files only:
// no Kite call. Instrument tokens are never printed.
//   npm run kite:universe -- [--date YYYY-MM-DD] [--exclude A,B] [--accept-change]
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContractError, parseDate } from '../../src/index.js';
import { formatCount } from '../../src/text.js';
import { DATA_DIR, UNIVERSE_DIR, listDates, readListDay, latestUniverseDate, readUniverseSnapshot, sealUniverse, writeUniverseSnapshot } from './files.js';
import { buildUniverse, universeChanges, UNIVERSE_RULE, EXCLUSION_REASONS } from './universe.js';
import { LIST_EXCHANGES } from './master.js';

const USAGE = 'usage: npm run kite:universe -- [--date YYYY-MM-DD] [--exclude A,B] [--accept-change]';
/** Kite's documented limit of instruments on one WebSocket connection. */
export const WEBSOCKET_TOKEN_LIMIT = 3000;
/** Members with fewer futures contracts than this are named in the report. */
const FEW_CONTRACTS = 3;

/** Parse the command line. Unknown flags throw with the usage line. */
export function parseArgs(argv) {
  const out = { date: undefined, exclude: [], acceptChange: false };
  const fail = (message) => new Error(`${message}\n${USAGE}`);
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--accept-change') { out.acceptChange = true; continue; }
    if (flag === '--date' || flag === '--exclude') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw fail(`missing value for ${flag}`);
      i += 1;
      if (flag === '--date') {
        try { out.date = parseDate(value); } catch { throw fail(`--date ${value} is not a YYYY-MM-DD date`); }
      } else {
        out.exclude = value.split(',').map((s) => s.trim()).filter((s) => s !== '');
      }
      continue;
    }
    throw fail(`unknown flag ${flag}`);
  }
  return out;
}

function report(print, { day, snapshot, saved, previous }) {
  const c = snapshot.counts;
  print(`Universe ${snapshot.date} · rule ${UNIVERSE_RULE} · ${formatCount(c.members)} stocks`);
  for (const exchange of LIST_EXCHANGES) {
    const list = day.lists[exchange];
    const meta = day.metas[exchange];
    const skipped = Object.values(list.skipped).reduce((a, b) => a + b, 0);
    print(`${exchange} list ${meta.file}: ${formatCount(list.total)} rows, ${formatCount(list.rows.length)} kept, ${formatCount(skipped)} skipped, ${formatCount(list.rejected.length)} rejected, valid for ${meta.validFor} (${meta.basis})`);
    for (const r of list.rejected.slice(0, 10)) print(`  rejected ${r.label}: ${r.code} ${r.field}`);
    if (list.rejected.length > 10) print(`  and ${formatCount(list.rejected.length - 10)} more rejected rows`);
  }
  print(`Futures underlyings ${formatCount(c.futureUnderlyings)}`);
  for (const reason of EXCLUSION_REASONS) {
    const names = snapshot.excluded.filter((e) => e.reason === reason).map((e) => e.underlying);
    if (names.length > 0) print(`  excluded ${reason} ${formatCount(names.length)}: ${names.join(', ')}`);
  }
  const few = snapshot.members.filter((m) => m.futures.length < FEW_CONTRACTS);
  if (few.length > 0) print(`Fewer than ${FEW_CONTRACTS} contracts: ${few.map((m) => `${m.symbol} (${m.futures.length})`).join(', ')}`);
  const nearMonths = new Map();
  for (const m of snapshot.members) nearMonths.set(m.futures[0].expiry, (nearMonths.get(m.futures[0].expiry) ?? 0) + 1);
  for (const [expiry, n] of [...nearMonths].sort((a, b) => (a[0] < b[0] ? -1 : 1))) print(`Near month ${expiry} for ${formatCount(n)} stocks`);
  print(`WebSocket tokens (equity) ${formatCount(c.members)} of ${formatCount(WEBSOCKET_TOKEN_LIMIT)} · quote keys (equity + near month) ${formatCount(c.members * 2)}`);
  if (previous) {
    const ch = universeChanges(previous, snapshot);
    print(`Changes since ${previous.date}: ${formatCount(ch.added.length)} added, ${formatCount(ch.removed.length)} removed, ${formatCount(ch.tickChanged.length)} tick changes, ${formatCount(ch.lotChanged.length)} lot changes, ${formatCount(ch.tokenChanged.length)} token changes`);
    if (ch.added.length > 0) print(`  added: ${ch.added.join(', ')}`);
    if (ch.removed.length > 0) print(`  removed: ${ch.removed.join(', ')}`);
    for (const t of ch.tickChanged.slice(0, 20)) print(`  tick ${t.key}: ${t.from} -> ${t.to}`);
    for (const l of ch.lotChanged.slice(0, 20)) print(`  lot ${l.key}: ${l.from} -> ${l.to}`);
  }
  print(`Saved ${saved.file} (${saved.status})`);
  print('Assumptions:');
  for (const a of snapshot.assumptions) print(`  - ${a}`);
}

/**
 * Build, seal and save the universe of a list date (default: the latest saved).
 * @returns {{ ok: boolean, status: string, file: string | null, snapshot: any }}
 */
export function main({ argv = process.argv.slice(2), print = console.log, dataDir = DATA_DIR, universeDir = UNIVERSE_DIR, nowMs = Date.now() } = {}) {
  const args = parseArgs(argv);
  const dates = listDates(dataDir);
  const date = args.date ?? dates[dates.length - 1];
  if (date === undefined) {
    print('No saved instrument lists: run npm run kite:instruments');
    return { ok: false, status: 'no_lists', file: null, snapshot: null };
  }
  const read = readListDay(dataDir, date);
  if (!read.ok) {
    print(`The instrument lists for ${date} cannot be used:`);
    for (const p of read.problems) print(`  - ${p}`);
    return { ok: false, status: 'lists_refused', file: null, snapshot: null };
  }
  for (const note of read.notes) print(`note: ${note}`);
  try {
    const previousDate = latestUniverseDate(universeDir, { before: date });
    const previous = previousDate === null ? null : readUniverseSnapshot(previousDate, universeDir);
    const draft = buildUniverse(read.day, { exclude: args.exclude, builtAt: new Date(nowMs).toISOString(), previous, acceptChange: args.acceptChange });
    const snapshot = sealUniverse(draft);
    const saved = writeUniverseSnapshot(snapshot, universeDir);
    report(print, { day: read.day, snapshot, saved, previous });
    return { ok: true, status: saved.status, file: saved.file, snapshot };
  } catch (error) {
    if (!(error instanceof ContractError)) throw error;
    print(error.message);
    return { ok: false, status: error.code === 'duplicate_key' ? 'conflict' : 'refused', file: null, snapshot: null };
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const result = main();
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
