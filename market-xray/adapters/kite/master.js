// Kite's daily NSE and NFO instrument lists as the dated instrument master.
// Pure: no node: imports, no clock and no file access (files.js does the IO).
// Ticks follow the month rule (MASTER.md): a list's tick covers its whole calendar
// month and never crosses a month boundary, and a tick that changes within a month
// is refused. Errors are ContractErrors; a list's bad content is reported, not thrown.
import { ContractError, parsePrice, formatPrice, comparePrice, parseDate, parseInstant, istDate, makeInstrument } from '../../src/index.js';
import { istParts } from '../../src/time.js';
import { parseCsv } from '../csv.js';

/** Columns documented on the Kite market-quotes page, in the order Kite sends them. */
export const KITE_INSTRUMENT_COLUMNS = Object.freeze(['instrument_token', 'exchange_token', 'tradingsymbol', 'name', 'last_price', 'expiry', 'strike', 'tick_size', 'lot_size', 'instrument_type', 'segment', 'exchange']);
export const LIST_EXCHANGES = Object.freeze(['NSE', 'NFO']);
/** segment/instrument_type pairs each list may hold; anything else is a format change. */
export const ALLOWED_PAIRS = Object.freeze({
  NSE: Object.freeze(['NSE/EQ', 'INDICES/EQ']),
  NFO: Object.freeze(['NFO-FUT/FUT', 'NFO-OPT/CE', 'NFO-OPT/PE']),
});
/** The one pair kept from each list; the other allowed pairs are counted and skipped. */
export const KEPT_PAIRS = Object.freeze({ NSE: 'NSE/EQ', NFO: 'NFO-FUT/FUT' });
export const EQ_SERIES = 'EQ';
/** A Market X-Ray label for stock futures, not a source field (the Kite list has no series column). */
export const FUT_SERIES = 'FUTSTK';
export const MASTER_SOURCE_ID = 'instrument-master';
/** Without Last-Modified, a list fetched at or after this IST time is taken as the day's list (proposed). */
export const FALLBACK_READY_IST = Object.freeze({ hour: 9, minute: 0 });
export const LAST_MODIFIED_SLACK_MS = 300000;
export const MONTH_CODES = Object.freeze(['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']);
/** How a list's validity date was set. 'file-name' is a legacy file without a sidecar. */
export const VALIDITY_BASES = Object.freeze(['last-modified', 'retrieved-after-0900', 'file-name']);
/** Row rejection codes and their meaning. A rejected row is reported with its line; it never stops the list. */
export const REJECT_CODES = Object.freeze({
  bad_token: 'not a positive integer without leading zeros',
  bad_symbol: 'not 1-40 of A-Z 0-9 & -',
  bad_price: 'tick_size not an exact positive decimal',
  bad_quantity: 'lot_size not a positive integer',
  bad_date: 'bad expiry',
  missing_field: 'a futures row with no name',
  unexpected_expiry: 'an equity row with an expiry',
  underlying_mismatch: 'a future tradingsymbol that is not name+YY+MON+FUT',
});

const TOKEN = /^[1-9][0-9]{0,15}$/;
const SYMBOL = /^[A-Z0-9&-]{1,40}$/;
const LOT = /^[1-9][0-9]{0,8}$/;
const KEY = /^(NSE|NFO):[A-Z0-9&-]{1,40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const LAST_MODIFIED = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [0-9]{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$/;

const LIST_KIND = 'InstrumentList';
const DAY_KIND = 'ListDay';
const MASTER_KIND = 'InstrumentMaster';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

const monthOf = (date) => date.slice(0, 7);

/** 'YYYY-MM' of the month before. */
export function previousMonth(month) {
  let year = Number(month.slice(0, 4));
  let m = Number(month.slice(5, 7)) - 1;
  if (m === 0) { year -= 1; m = 12; }
  return `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
}

function snapshotDate(kind, field, problem, got, hint) {
  return new ContractError({ kind, field, code: 'snapshot_date', problem, got, expected: 'a list or snapshot that covers the date', hint });
}

function hhmm(ms) {
  const p = istParts(ms);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:${String(p.second).padStart(2, '0')}`;
}

/** Check one kept row. Returns { row } or { rejection }. */
function checkRow(record, line, exchange, file) {
  const label = `${file} line ${line}`;
  const kind = exchange === 'NSE' ? 'EQ' : 'FUT';
  // Rejected rows are keyed by the raw NSE tradingsymbol or the raw NFO name, so the universe can name the stock.
  const key = String((kind === 'EQ' ? record.tradingsymbol : record.name) ?? '').trim();
  const reject = (code, field, message) => ({ rejection: Object.freeze({ label, line, key, code, field, message }) });
  const token = (field) => {
    const text = record[field];
    if (!TOKEN.test(text)) return null;
    const value = Number(text);
    return Number.isSafeInteger(value) ? value : null;
  };
  const instrumentToken = token('instrument_token');
  if (instrumentToken === null) return reject('bad_token', 'instrument_token', 'instrument_token is not a positive integer without leading zeros');
  const exchangeToken = token('exchange_token');
  if (exchangeToken === null) return reject('bad_token', 'exchange_token', 'exchange_token is not a positive integer without leading zeros');
  const tradingsymbol = record.tradingsymbol;
  if (!SYMBOL.test(tradingsymbol)) return reject('bad_symbol', 'tradingsymbol', `tradingsymbol ${JSON.stringify(tradingsymbol)} is not 1-40 of A-Z 0-9 & -`);
  let tick;
  try { tick = parsePrice(record.tick_size, { kind: LIST_KIND, field: 'tick_size' }); } catch {
    return reject('bad_price', 'tick_size', `tick_size ${JSON.stringify(record.tick_size)} is not an exact positive decimal`);
  }
  if (!LOT.test(record.lot_size)) return reject('bad_quantity', 'lot_size', `lot_size ${JSON.stringify(record.lot_size)} is not a positive integer`);
  const lotSize = Number(record.lot_size);
  const name = record.name.trim() === '' ? null : record.name.trim();
  let expiry = null;
  if (kind === 'EQ') {
    if (record.expiry !== '') return reject('unexpected_expiry', 'expiry', `equity row has expiry ${JSON.stringify(record.expiry)}`);
  } else {
    try { expiry = parseDate(record.expiry, { kind: LIST_KIND, field: 'expiry' }); } catch {
      return reject('bad_date', 'expiry', `expiry ${JSON.stringify(record.expiry)} is not a real YYYY-MM-DD date`);
    }
    if (name === null) return reject('missing_field', 'name', 'futures row has no name, so its underlying is unknown');
    const expected = `${name}${expiry.slice(2, 4)}${MONTH_CODES[Number(expiry.slice(5, 7)) - 1]}FUT`;
    if (tradingsymbol !== expected) return reject('underlying_mismatch', 'tradingsymbol', `tradingsymbol ${tradingsymbol} is not ${expected} (name + YY + MON + FUT for expiry ${expiry})`);
  }
  return {
    row: Object.freeze({
      line, kind, key: `${exchange}:${tradingsymbol}`, instrumentToken, exchangeToken, tradingsymbol, name, expiry,
      tickText: record.tick_size, tick, lotSize,
    }),
  };
}

/**
 * Parse one Kite instrument list. Throws bad_enum only for an unknown exchange; bad
 * content becomes `problems` (the list is refused) or `rejected` rows (the row is dropped).
 * @param {string} text
 * @param {{ exchange: string, file?: string }} where
 */
export function parseKiteList(text, { exchange, file } = /** @type {any} */ ({})) {
  if (!LIST_EXCHANGES.includes(exchange)) {
    throw new ContractError({ kind: LIST_KIND, field: 'exchange', code: 'bad_enum', problem: 'unknown exchange for a Kite instrument list', got: exchange,
      expected: LIST_EXCHANGES.join(' or '), hint: 'Market X-Ray reads the NSE and NFO lists only.' });
  }
  const name = typeof file === 'string' && file !== '' ? file : `${exchange} list`;
  const problems = [];
  const done = (fields) => deepFreeze({
    exchange, file: name, header: [], extra: [], total: 0, ok: false, problems, rows: [], rejected: [], pairs: {}, skipped: {}, ...fields,
  });
  let table;
  try { table = parseCsv(text); } catch (error) {
    problems.push(`${name}: ${error && error.message ? error.message : String(error)}`);
    return done({});
  }
  const header = table.header;
  const extra = header.filter((c) => !KITE_INSTRUMENT_COLUMNS.includes(c));
  for (const column of KITE_INSTRUMENT_COLUMNS) if (!header.includes(column)) problems.push(`${name}: missing column ${column}`);
  // Without every documented column the rows cannot be read reliably, so none are.
  if (problems.length > 0) return done({ header, extra, total: table.records.length });
  const pairs = {};
  const skipped = {};
  const rows = [];
  const rejected = [];
  const tokenLines = new Map();
  const symbolLines = new Map();
  const kept = KEPT_PAIRS[exchange];
  for (let i = 0; i < table.records.length; i += 1) {
    const record = table.records[i];
    const line = table.lines[i];
    const pair = `${record.segment}/${record.instrument_type}`;
    pairs[pair] = (pairs[pair] ?? 0) + 1;
    let fileProblem = false;
    if (!ALLOWED_PAIRS[exchange].includes(pair)) { problems.push(`${name} line ${line}: unexpected segment/type ${pair}`); fileProblem = true; }
    if (record.exchange !== exchange) { problems.push(`${name} line ${line}: exchange ${record.exchange} in the ${exchange} list`); fileProblem = true; }
    const firstToken = tokenLines.get(record.instrument_token);
    if (firstToken !== undefined) problems.push(`${name} lines ${firstToken} and ${line} share one instrument_token`);
    else tokenLines.set(record.instrument_token, line);
    const symbolKey = `${record.exchange}:${record.tradingsymbol}`;
    const firstSymbol = symbolLines.get(symbolKey);
    if (firstSymbol !== undefined) problems.push(`${name} lines ${firstSymbol} and ${line} share the tradingsymbol ${record.tradingsymbol}`);
    else symbolLines.set(symbolKey, line);
    if (fileProblem) continue;
    if (pair !== kept) { skipped[pair] = (skipped[pair] ?? 0) + 1; continue; }
    const checked = checkRow(record, line, exchange, name);
    if (checked.rejection) rejected.push(checked.rejection); else rows.push(checked.row);
  }
  if (rows.length === 0) problems.push(`${name}: no ${kept} rows (format change?)`);
  return done({ header, extra, total: table.records.length, ok: problems.length === 0, rows, rejected, pairs, skipped });
}

/**
 * True when `date` is Monday to Friday and every earlier day of its month is a
 * Saturday or Sunday (exchange holidays are not known here).
 */
export function isFirstWeekdayOfMonth(date) {
  parseDate(date, { kind: LIST_KIND, field: 'date' });
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const weekday = (d) => { const w = new Date(Date.UTC(year, month - 1, d)).getUTCDay(); return w >= 1 && w <= 5; };
  if (!weekday(day)) return false;
  for (let d = 1; d < day; d += 1) if (weekday(d)) return false;
  return true;
}

/**
 * The date a downloaded list is valid for. Last-Modified (an exact IMF-fixdate no
 * later than the retrieval plus 5 minutes) dates it; otherwise a fetch at or after
 * 09:00 IST that is not on a month's first weekday dates it by the retrieval day.
 * @returns {{ validFor: string, basis: 'last-modified' | 'retrieved-after-0900' }}
 */
export function listValidity({ retrievedAt, lastModified } = /** @type {any} */ ({})) {
  const retrievedMs = parseInstant(retrievedAt, { kind: LIST_KIND, field: 'retrievedAt' });
  if (typeof lastModified === 'string' && LAST_MODIFIED.test(lastModified)) {
    const ms = Date.parse(lastModified);
    // The round trip refuses impossible dates and a weekday that does not match the date.
    if (Number.isFinite(ms) && new Date(ms).toUTCString() === lastModified && ms <= retrievedMs + LAST_MODIFIED_SLACK_MS) {
      return { validFor: istDate(ms), basis: 'last-modified' };
    }
  }
  const date = istDate(retrievedMs);
  const p = istParts(retrievedMs);
  const ready = p.hour * 60 + p.minute >= FALLBACK_READY_IST.hour * 60 + FALLBACK_READY_IST.minute;
  if (ready && !isFirstWeekdayOfMonth(date)) return { validFor: date, basis: 'retrieved-after-0900' };
  throw snapshotDate(LIST_KIND, 'retrievedAt',
    `list retrieved ${date} ${hhmm(retrievedMs)} IST cannot be dated: ${ready ? 'that is the first weekday of the month, when ticks may change' : 'that is before 09:00 IST, when the day\'s list may not exist yet'}`,
    retrievedAt, 'no usable Last-Modified; fetch after 09:00 IST and not on a month\'s first weekday.');
}

function readMeta(meta, list, exchange) {
  const field = `metas.${exchange}`;
  const bad = (sub, problem, got) => new ContractError({ kind: DAY_KIND, field: `${field}.${sub}`, code: 'bad_enum', problem, got,
    expected: 'a list meta { file, validFor, basis, retrievedAt, lastModified, sha256, rows }', hint: 'Build the meta from the list sidecar or listValidity().' });
  if (meta === null || typeof meta !== 'object') throw bad('file', 'meta is missing', meta);
  if (typeof meta.file !== 'string' || meta.file === '') throw bad('file', 'file is not a name', meta.file);
  const validFor = parseDate(meta.validFor, { kind: DAY_KIND, field: `${field}.validFor` });
  if (!VALIDITY_BASES.includes(meta.basis)) throw bad('basis', 'unknown validity basis', meta.basis);
  parseInstant(meta.retrievedAt, { kind: DAY_KIND, field: `${field}.retrievedAt` });
  const lastModified = meta.lastModified ?? null;
  if (lastModified !== null && typeof lastModified !== 'string') throw bad('lastModified', 'lastModified is not text or null', lastModified);
  if (typeof meta.sha256 !== 'string' || !SHA256.test(meta.sha256)) throw bad('sha256', 'sha256 is not 64 lowercase hex digits', meta.sha256);
  const rows = meta.rows ?? list.total;
  if (!Number.isSafeInteger(rows) || rows < 0) throw bad('rows', 'rows is not a count', rows);
  return { file: meta.file, validFor, basis: meta.basis, retrievedAt: meta.retrievedAt, lastModified, sha256: meta.sha256, rows };
}

/**
 * One validity day: the NSE and NFO lists with their metas.
 * @returns {{ date: string, availableAt: string, lists: { NSE: any, NFO: any }, metas: { NSE: any, NFO: any }, assumptions: string[] }}
 */
export function makeListDay({ nse, nfo, nseMeta, nfoMeta } = /** @type {any} */ ({})) {
  for (const [list, exchange] of [[nse, 'NSE'], [nfo, 'NFO']]) {
    if (!list || list.exchange !== exchange || !Array.isArray(list.rows)) {
      throw new ContractError({ kind: DAY_KIND, field: `lists.${exchange}`, code: 'bad_enum', problem: `the ${exchange} slot does not hold the ${exchange} list`,
        got: list ? list.exchange : list, expected: `a parsed ${exchange} list`, hint: 'Pass parseKiteList(text, { exchange }) results in their own slots.' });
    }
    if (!list.ok) {
      const shown = list.problems.slice(0, 10);
      throw new ContractError({ kind: DAY_KIND, field: `lists.${exchange}`, code: 'bad_enum',
        problem: `${list.file} is refused: ${shown.join('; ')}${list.problems.length > shown.length ? `; and ${list.problems.length - shown.length} more` : ''}`,
        got: list.problems.length, expected: 'a list with no problems', hint: 'Fetch the list again; a format change needs a code change.' });
    }
  }
  const metas = { NSE: readMeta(nseMeta, nse, 'NSE'), NFO: readMeta(nfoMeta, nfo, 'NFO') };
  if (metas.NSE.validFor !== metas.NFO.validFor) {
    throw snapshotDate(DAY_KIND, 'metas', `the NSE list is valid for ${metas.NSE.validFor} but the NFO list for ${metas.NFO.validFor}`,
      [metas.NSE.file, metas.NFO.file], 'Use the NSE and NFO lists of one day.');
  }
  const date = metas.NSE.validFor;
  for (const row of nfo.rows) {
    if (row.expiry < date) {
      throw snapshotDate(DAY_KIND, 'lists.NFO', `${row.tradingsymbol} (line ${row.line}) expired on ${row.expiry}, before the list date ${date}`,
        row.expiry, 'A list that holds expired contracts is not the list of that date.');
    }
  }
  const availableAt = parseInstant(metas.NSE.retrievedAt) >= parseInstant(metas.NFO.retrievedAt) ? metas.NSE.retrievedAt : metas.NFO.retrievedAt;
  const assumptions = LIST_EXCHANGES.map((ex) => `${metas[ex].file} valid for ${date}: ${metas[ex].basis}`);
  return deepFreeze({ date, availableAt, lists: { NSE: nse, NFO: nfo }, metas, assumptions });
}

/**
 * Index list days by date. Two days with the same date throw duplicate_key.
 * @param {any[]} days
 */
export function buildMaster(days) {
  if (!Array.isArray(days)) {
    throw new ContractError({ kind: MASTER_KIND, field: 'days', code: 'bad_type', problem: 'days is not a list', got: days,
      expected: 'an array of list days from makeListDay()', hint: 'Pass the days loaded by loadMaster().' });
  }
  const sorted = [...days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const byDate = new Map();
  const rowsByDate = new Map();
  for (const day of sorted) {
    if (!day || typeof day.date !== 'string' || !day.lists || !day.metas) {
      throw new ContractError({ kind: MASTER_KIND, field: 'days', code: 'bad_type', problem: 'a day is not a list day', got: day,
        expected: 'a value from makeListDay()', hint: 'Build each day with makeListDay().' });
    }
    if (byDate.has(day.date)) {
      throw new ContractError({ kind: MASTER_KIND, field: 'days', code: 'duplicate_key', problem: `two list days are dated ${day.date}`, got: day.date,
        expected: 'one list day per date', hint: 'Load each validity date once.' });
    }
    byDate.set(day.date, day);
    const rows = new Map();
    for (const exchange of LIST_EXCHANGES) for (const row of day.lists[exchange].rows) rows.set(row.key, row);
    rowsByDate.set(day.date, rows);
  }
  return Object.freeze({ days: Object.freeze(sorted), byDate, rowsByDate });
}

function checkKey(key) {
  if (typeof key !== 'string' || !KEY.test(key)) {
    throw new ContractError({ kind: MASTER_KIND, field: 'key', code: 'bad_enum', problem: 'not a list key', got: key,
      expected: '"NSE:<tradingsymbol>" or "NFO:<tradingsymbol>"', hint: 'Keys are the exchange and the Kite tradingsymbol.' });
  }
  return key.slice(0, 3);
}

/** The list day lookupOn reads for a date: the latest of its month on or before it, else the earliest of its month. */
function pickDay(master, onDate) {
  parseDate(onDate, { kind: MASTER_KIND, field: 'onDate' });
  const month = monthOf(onDate);
  const inMonth = master.days.filter((d) => monthOf(d.date) === month);
  if (inMonth.length === 0) {
    throw snapshotDate(MASTER_KIND, 'onDate', `no instrument list covers ${month}; a list's tick covers only its own calendar month`, onDate,
      'Fetch the Kite lists in that month (npm run kite:instruments).');
  }
  const onOrBefore = inMonth.filter((d) => d.date <= onDate);
  return onOrBefore.length > 0 ? onOrBefore[onOrBefore.length - 1] : inMonth[0];
}

/**
 * The tick schedule of a key under the month rule, oldest first, one entry per walked
 * month, with repeated ticks merged: [{ from: 'YYYY-MM-01', tick }].
 */
export function monthTickSchedule(master, key, onDate) {
  checkKey(key);
  parseDate(onDate, { kind: MASTER_KIND, field: 'onDate' });
  let month = monthOf(onDate);
  const walked = [];
  for (;;) {
    const holding = master.days.filter((d) => monthOf(d.date) === month && master.rowsByDate.get(d.date).has(key));
    if (holding.length === 0) break;
    const firstRow = master.rowsByDate.get(holding[0].date).get(key);
    for (const day of holding.slice(1)) {
      const row = master.rowsByDate.get(day.date).get(key);
      if (comparePrice(row.tick, firstRow.tick) !== 0) {
        throw snapshotDate(MASTER_KIND, 'tickSchedule',
          `${key} tick ${firstRow.tickText} on ${holding[0].date} but ${row.tickText} on ${day.date}: tick changed within ${month}; NSE reviews ticks monthly, so a mid-month change is refused`,
          `${holding[0].date} ${firstRow.tickText}, ${day.date} ${row.tickText}`, 'Check both lists; this stock cannot be dated until the month is consistent.');
      }
    }
    walked.push({ from: `${month}-01`, tick: firstRow.tick });
    month = previousMonth(month);
  }
  if (walked.length === 0) {
    throw snapshotDate(MASTER_KIND, 'key', `no list in ${monthOf(onDate)} contains ${key}`, onDate, 'Fetch a list of that month that holds the instrument.');
  }
  walked.reverse();
  const schedule = [];
  for (const entry of walked) {
    if (schedule.length === 0 || comparePrice(schedule[schedule.length - 1].tick, entry.tick) !== 0) schedule.push(Object.freeze(entry));
  }
  return Object.freeze(schedule);
}

/**
 * Find a key in the list that covers a date.
 * @returns {{ status: 'absent', month: string } | { status: 'found', row: any, listDate: string, file: string, availableAt: string, schedule: any[] }}
 */
export function lookupOn(master, key, onDate) {
  const exchange = checkKey(key);
  const day = pickDay(master, onDate);
  const row = master.rowsByDate.get(day.date).get(key);
  if (!row) return Object.freeze({ status: 'absent', month: monthOf(onDate) });
  if (row.kind === 'FUT' && onDate > row.expiry) {
    throw snapshotDate(MASTER_KIND, 'onDate', `contract expired: ${row.tradingsymbol} expired on ${row.expiry}`, onDate,
      'Futures tokens and terms are valid only until expiry; use a contract that is live on the date.');
  }
  const schedule = monthTickSchedule(master, key, onDate);
  return Object.freeze({ status: 'found', row, listDate: day.date, file: day.metas[exchange].file, availableAt: day.availableAt, schedule });
}

/**
 * A plain makeInstrument input from a found lookup. sourceRef.file names the list,
 * with the month-rule basis when the schedule starts before the list date.
 */
export function instrumentInput(found, { sourceId = MASTER_SOURCE_ID } = {}) {
  if (!found || found.status !== 'found') {
    throw new ContractError({ kind: MASTER_KIND, field: 'found', code: 'bad_enum', problem: 'lookup did not find the instrument', got: found ? found.status : found,
      expected: 'a lookupOn() result with status found', hint: 'Check lookupOn().status before building.' });
  }
  const { row, schedule, file, listDate, availableAt } = found;
  const tickSchedule = schedule.map((e) => ({ from: e.from, tick: formatPrice(e.tick) }));
  const refFile = schedule[0].from === listDate ? file : `${file} (month rule from ${schedule[0].from})`;
  const tail = { sourceId, provenance: 'observed', availableAt, sourceRef: { file: refFile, row: row.line } };
  if (row.kind === 'EQ') {
    return {
      id: `nse-eq-${row.tradingsymbol}`, exchange: 'NSE', segment: 'EQ', symbol: row.tradingsymbol, series: EQ_SERIES, currency: 'INR',
      tickSchedule, lotSize: row.lotSize, ...tail,
    };
  }
  return {
    id: `nse-fut-${row.tradingsymbol}`, exchange: 'NSE', segment: 'FUT', symbol: row.tradingsymbol, series: FUT_SERIES, currency: 'INR',
    tickSchedule, lotSize: row.lotSize, underlying: row.name, expiry: row.expiry, rollConvention: 'single-named-contract', ...tail,
  };
}

/** The Instrument for a key on a date. An absent key throws bad_enum. */
export function instrumentOn(master, key, onDate, opts) {
  const found = lookupOn(master, key, onDate);
  if (found.status === 'absent') {
    throw new ContractError({ kind: MASTER_KIND, field: 'key', code: 'bad_enum', problem: `${key} is not in the instrument list covering ${onDate}`, got: key,
      expected: 'a key present in that list', hint: 'Check the symbol, or whether the instrument was listed on that date.' });
  }
  return makeInstrument(instrumentInput(found, opts));
}

/** The NFO key of a stock future by underlying and expiry, in the list lookupOn would read, or null. */
export function findFutureKey(master, underlying, expiry, onDate) {
  parseDate(expiry, { kind: MASTER_KIND, field: 'expiry' });
  const day = pickDay(master, onDate);
  const row = day.lists.NFO.rows.find((r) => r.name === underlying && r.expiry === expiry);
  if (!row) return null;
  if (onDate > row.expiry) {
    throw snapshotDate(MASTER_KIND, 'onDate', `contract expired: ${row.tradingsymbol} expired on ${row.expiry}`, onDate,
      'Futures tokens and terms are valid only until expiry; use a contract that is live on the date.');
  }
  return row.key;
}
