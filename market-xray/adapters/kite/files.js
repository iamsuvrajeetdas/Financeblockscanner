// File access for the instrument master and the universe: dated Kite list files with
// a sidecar saying how their date was set, and sealed universe snapshots. Everything
// lives in the gitignored data/ folder, folders mode 700 and files mode 600. Nothing
// here reads the clock: callers pass retrievedAt.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContractError, parseDate, istDate } from '../../src/index.js';
import { istParts } from '../../src/time.js';
import { parseCsv } from '../csv.js';
import { KITE_INSTRUMENT_COLUMNS, LIST_EXCHANGES, FALLBACK_READY_IST, listValidity, parseKiteList, makeListDay, buildMaster, previousMonth } from './master.js';
import { parseUniverse, canonicalUniverseJson } from './universe.js';

export const DATA_DIR = fileURLToPath(new URL('../../data/kite/', import.meta.url));
export const UNIVERSE_DIR = fileURLToPath(new URL('../../data/universe/', import.meta.url));
export const LIST_FILE_PATTERN = /^instruments-(NSE|NFO)-([0-9]{4}-[0-9]{2}-[0-9]{2})[.]csv$/;
export const META_FORMAT = 'market-xray.kite-list-meta';
const META_FILE_PATTERN = /^instruments-(NSE|NFO)-([0-9]{4}-[0-9]{2}-[0-9]{2})[.]meta[.]json$/;
const UNIVERSE_FILE_PATTERN = /^universe-([0-9]{4}-[0-9]{2}-[0-9]{2})[.]json$/;

export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The coin arm's i-th draw for a seal (src/ledger.js): the first 8 bytes of SHA-256 of `<hash>:<i>`, as a big-endian unsigned integer. */
export const coinU = (hash, i) => BigInt(`0x${sha256Hex(`${hash}:${i}`).slice(0, 16)}`);

/** Create a folder only its owner can read (700), or tighten an existing one. */
export function ensurePrivateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

/** Write a file only its owner can read (600), atomically: a temporary file, then rename. */
export function writePrivateFile(file, text) {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
  try {
    renameSync(tmp, file);
  } catch (error) {
    try { unlinkSync(tmp); } catch { /* already gone */ }
    throw error;
  }
  chmodSync(file, 0o600);
}

const isRealDate = (date) => { try { parseDate(date); return true; } catch { return false; } };
const listName = (exchange, date) => `instruments-${exchange}-${date}.csv`;
const metaName = (exchange, date) => `instruments-${exchange}-${date}.meta.json`;

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

function columnCheck(text) {
  const { header, records } = parseCsv(text);
  return { rows: records.length, missing: KITE_INSTRUMENT_COLUMNS.filter((c) => !header.includes(c)), extra: header.filter((c) => !KITE_INSTRUMENT_COLUMNS.includes(c)) };
}

function istClock(ms) {
  const p = istParts(ms);
  return `${istDate(ms)} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/**
 * Save one downloaded list under its validity date, with a sidecar. Nothing is written
 * when the date cannot be set (snapshot_date) or a different list is already saved.
 * @returns {{ status: 'written'|'unchanged'|'meta-added'|'conflict', file: string, metaFile: string, validFor: string, basis: string, sha256: string, rows: number }}
 */
export function writeListFiles({ dir, exchange, text, retrievedAt, lastModified = null }) {
  if (!LIST_EXCHANGES.includes(exchange)) {
    throw new ContractError({ kind: 'InstrumentList', field: 'exchange', code: 'bad_enum', problem: 'unknown exchange for a Kite instrument list', got: exchange,
      expected: LIST_EXCHANGES.join(' or '), hint: 'Market X-Ray saves the NSE and NFO lists only.' });
  }
  const { validFor, basis } = listValidity({ retrievedAt, lastModified });
  const check = columnCheck(text);
  const sha256 = sha256Hex(text);
  ensurePrivateDir(dir);
  for (const name of readdirSync(dir)) {
    if (LIST_FILE_PATTERN.test(name) || META_FILE_PATTERN.test(name)) chmodSync(join(dir, name), 0o600);
  }
  const file = join(dir, listName(exchange, validFor));
  const metaFile = join(dir, metaName(exchange, validFor));
  const sidecar = (fields) => `${JSON.stringify({
    format: META_FORMAT, formatVersion: 1, exchange, file: listName(exchange, validFor), validFor, rows: check.rows, sha256,
    missingColumns: check.missing, extraColumns: check.extra, ...fields,
  }, null, 2)}\n`;
  const result = (status, recordedBasis) => ({ status, file, metaFile, validFor, basis: recordedBasis, sha256, rows: check.rows });
  if (!existsSync(file)) {
    writePrivateFile(file, text);
    writePrivateFile(metaFile, sidecar({ retrievedAt, lastModified: lastModified ?? null, validForBasis: basis }));
    return result('written', basis);
  }
  if (sha256Hex(readFileSync(file, 'utf8')) !== sha256) return result('conflict', basis);
  if (existsSync(metaFile)) {
    const existing = readJson(metaFile);
    return result('unchanged', existing && typeof existing.validForBasis === 'string' ? existing.validForBasis : basis);
  }
  // A legacy list saved before sidecars: its modification time stays its earliest retrieval.
  const mtime = statSync(file).mtime.toISOString();
  writePrivateFile(metaFile, sidecar({ retrievedAt: mtime, lastModified: null, validForBasis: 'file-name', recheck: { retrievedAt, lastModified: lastModified ?? null } }));
  return result('meta-added', 'file-name');
}

/** Ascending validity dates that have both the NSE and the NFO list. */
export function listDates(dir) {
  if (!existsSync(dir)) return [];
  const seen = new Map();
  for (const name of readdirSync(dir)) {
    const m = LIST_FILE_PATTERN.exec(name);
    if (!m || !isRealDate(m[2])) continue;
    if (!seen.has(m[2])) seen.set(m[2], new Set());
    seen.get(m[2]).add(m[1]);
  }
  return [...seen].filter(([, exchanges]) => exchanges.size === LIST_EXCHANGES.length).map(([date]) => date).sort();
}

/**
 * Read and check one validity day. A sidecar must match the file; a legacy file
 * without one must have been saved on its name date at or after 09:00 IST.
 * @returns {{ ok: true, day: any, notes: string[] } | { ok: false, problems: string[] }}
 */
export function readListDay(dir, date) {
  const problems = [];
  const notes = [];
  const lists = {};
  const metas = {};
  if (!isRealDate(date)) return { ok: false, problems: [`${date} is not a YYYY-MM-DD date`] };
  for (const exchange of LIST_EXCHANGES) {
    const name = listName(exchange, date);
    const file = join(dir, name);
    const metaFile = join(dir, metaName(exchange, date));
    if (!existsSync(file)) { problems.push(`${name} is missing: run npm run kite:instruments`); continue; }
    const text = readFileSync(file, 'utf8');
    const sha256 = sha256Hex(text);
    let meta;
    if (existsSync(metaFile)) {
      const side = readJson(metaFile);
      if (!side || side.format !== META_FORMAT || side.formatVersion !== 1) { problems.push(`${metaName(exchange, date)} is not a Kite list sidecar`); continue; }
      if (side.validFor !== date) { problems.push(`${metaName(exchange, date)} says the list is valid for ${side.validFor}, not ${date}`); continue; }
      if (side.sha256 !== sha256) { problems.push(`${name} changed since download`); continue; }
      meta = { file: name, validFor: date, basis: side.validForBasis, retrievedAt: side.retrievedAt, lastModified: side.lastModified ?? null, sha256, rows: side.rows };
    } else {
      const mtimeMs = statSync(file).mtimeMs;
      const p = istParts(mtimeMs);
      const ready = p.hour * 60 + p.minute >= FALLBACK_READY_IST.hour * 60 + FALLBACK_READY_IST.minute;
      if (istDate(mtimeMs) !== date || !ready) {
        problems.push(`${name} has no sidecar and was saved ${istClock(mtimeMs)} IST, not on ${date} at or after 09:00 IST, so its date cannot be trusted: fetch it again`);
        continue;
      }
      meta = { file: name, validFor: date, basis: 'file-name', retrievedAt: new Date(mtimeMs).toISOString(), lastModified: null, sha256, rows: undefined };
      notes.push(`${name} has no sidecar: dated by its file name and its save time ${istClock(mtimeMs)} IST`);
    }
    const list = parseKiteList(text, { exchange, file: name });
    if (!list.ok) {
      problems.push(...list.problems.slice(0, 10));
      if (list.problems.length > 10) problems.push(`${name}: ${list.problems.length - 10} more problems`);
      continue;
    }
    if (meta.rows === undefined) meta.rows = list.total;
    if (list.rejected.length > 0) notes.push(`${name}: ${list.rejected.length} row(s) rejected (${[...new Set(list.rejected.map((r) => r.code))].join(', ')})`);
    lists[exchange] = list;
    metas[exchange] = meta;
  }
  if (problems.length > 0) return { ok: false, problems };
  try {
    return { ok: true, day: makeListDay({ nse: lists.NSE, nfo: lists.NFO, nseMeta: metas.NSE, nfoMeta: metas.NFO }), notes };
  } catch (error) {
    if (error instanceof ContractError) return { ok: false, problems: [error.message] };
    throw error;
  }
}

const dayBasis = (day) => (day.metas.NSE.basis === day.metas.NFO.basis ? day.metas.NSE.basis : `NSE ${day.metas.NSE.basis}, NFO ${day.metas.NFO.basis}`);

/**
 * The master for a date: every list day in its month and the previous month. Days that
 * fail are left out and named in problems.
 */
export function loadMaster(dir, onDate) {
  parseDate(onDate, { kind: 'InstrumentMaster', field: 'onDate' });
  const months = [onDate.slice(0, 7), previousMonth(onDate.slice(0, 7))];
  const days = [];
  const loaded = [];
  const problems = [];
  const notes = [];
  for (const date of listDates(dir).filter((d) => months.includes(d.slice(0, 7)))) {
    const read = readListDay(dir, date);
    if (!read.ok) { problems.push(...read.problems); continue; }
    days.push(read.day);
    loaded.push({ date, basis: dayBasis(read.day) });
    notes.push(...read.notes);
  }
  return { master: buildMaster(days), days: loaded, problems, notes };
}

/** Seal a draft: parseUniverse with the SHA-256 of its canonical content. */
export function sealUniverse(draft) {
  return parseUniverse({ ...draft, contentHash: sha256Hex(canonicalUniverseJson(draft)) });
}

function checkSeal(snapshot, file) {
  if (sha256Hex(canonicalUniverseJson(snapshot)) !== snapshot.contentHash) {
    throw new ContractError({ kind: 'UniverseSnapshot', field: 'contentHash', code: 'bad_enum', problem: `${file} changed since it was sealed`, got: snapshot.contentHash,
      expected: 'the SHA-256 of its canonical content', hint: 'Rebuild it with npm run kite:universe; never edit a snapshot by hand.' });
  }
}

/** The sealed snapshot of a date, or null when none is saved. The hash is recomputed. */
export function readUniverseSnapshot(date, dir = UNIVERSE_DIR) {
  parseDate(date, { kind: 'UniverseSnapshot', field: 'date' });
  const name = `universe-${date}.json`;
  const file = join(dir, name);
  if (!existsSync(file)) return null;
  const snapshot = parseUniverse(readFileSync(file, 'utf8'));
  if (snapshot.date !== date) {
    throw new ContractError({ kind: 'UniverseSnapshot', field: 'date', code: 'bad_enum', problem: `${name} holds the universe of ${snapshot.date}`, got: snapshot.date,
      expected: date, hint: 'Rebuild it with npm run kite:universe.' });
  }
  checkSeal(snapshot, name);
  return snapshot;
}

/** The latest saved snapshot date, strictly before `before` when given, or null. */
export function latestUniverseDate(dir = UNIVERSE_DIR, { before } = /** @type {{ before?: string }} */ ({})) {
  if (!existsSync(dir)) return null;
  const dates = readdirSync(dir)
    .map((name) => UNIVERSE_FILE_PATTERN.exec(name))
    .filter((m) => m !== null && isRealDate(m[1]))
    .map((m) => m[1])
    .filter((d) => before === undefined || d < before)
    .sort();
  return dates.length > 0 ? dates[dates.length - 1] : null;
}

const withoutBuiltAt = (s) => JSON.stringify({ ...s, builtAt: null });

/**
 * Save a sealed snapshot. The same content with the same metadata is unchanged (its
 * builtAt is kept); the same content with new retrieval metadata is metadata-updated;
 * different content for the same date throws duplicate_key and writes nothing.
 * @returns {{ status: 'written'|'unchanged'|'metadata-updated', file: string }}
 */
export function writeUniverseSnapshot(snapshot, dir = UNIVERSE_DIR) {
  const s = parseUniverse(snapshot);
  checkSeal(s, s.id);
  ensurePrivateDir(dir);
  const name = `universe-${s.date}.json`;
  const file = join(dir, name);
  const text = `${JSON.stringify(s, null, 2)}\n`;
  if (!existsSync(file)) {
    writePrivateFile(file, text);
    return { status: 'written', file };
  }
  chmodSync(file, 0o600);
  const existing = parseUniverse(readFileSync(file, 'utf8'));
  if (existing.contentHash !== s.contentHash) {
    throw new ContractError({ kind: 'UniverseSnapshot', field: 'contentHash', code: 'duplicate_key',
      problem: `${name} already holds a different universe for ${s.date}; nothing was overwritten`, got: s.contentHash.slice(0, 12),
      expected: existing.contentHash.slice(0, 12), hint: 'A list changed after the universe was sealed; check the lists, and remove the old snapshot yourself if the new one is right.' });
  }
  if (withoutBuiltAt(existing) === withoutBuiltAt(s)) return { status: 'unchanged', file };
  writePrivateFile(file, text);
  return { status: 'metadata-updated', file };
}
