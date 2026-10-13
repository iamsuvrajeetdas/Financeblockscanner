// Synthetic Kite instrument lists for the MASTER, KITE and PROBE tests. Every
// symbol, name and token here is invented; no row comes from a real list.
import { createHash } from 'node:crypto';
import { ContractError, ERROR_CODES } from '../../src/index.js';
import { KITE_INSTRUMENT_COLUMNS, parseKiteList, makeListDay } from '../../adapters/kite/master.js';

const eq = (instrument_token, exchange_token, tradingsymbol, name, tick_size) => ({
  instrument_token, exchange_token, tradingsymbol, name, last_price: '0', expiry: '', strike: '0', tick_size, lot_size: '1',
  instrument_type: 'EQ', segment: 'NSE', exchange: 'NSE',
});
const fut = (instrument_token, exchange_token, tradingsymbol, name, expiry, tick_size, lot_size) => ({
  instrument_token, exchange_token, tradingsymbol, name, last_price: '0', expiry, strike: '0', tick_size, lot_size,
  instrument_type: 'FUT', segment: 'NFO-FUT', exchange: 'NFO',
});
const opt = (instrument_token, exchange_token, tradingsymbol, name, expiry, strike, type) => ({
  instrument_token, exchange_token, tradingsymbol, name, last_price: '0', expiry, strike, tick_size: '0.05', lot_size: '700',
  instrument_type: type, segment: 'NFO-OPT', exchange: 'NFO',
});

/** Synthetic NSE list rows: four equities and one index. */
export const NSE_ROWS = Object.freeze([
  eq('900001', '3001', 'SYNA', 'SYNA INDUSTRIES (SYNTHETIC)', '0.05'),
  eq('900002', '3002', 'SYN&CO', 'SYN AND CO, LTD (SYNTHETIC)', '0.1'),
  eq('900003', '3003', 'SYN-AUTO', 'SYN AUTO (SYNTHETIC)', '1'),
  eq('900004', '3004', 'SYNA-BE', 'SYNA INDUSTRIES BE (SYNTHETIC)', '0.01'),
  { ...eq('900009', '3009', 'SYNIDX 50', 'SYNIDX 50', '0'), lot_size: '0', segment: 'INDICES' },
].map(Object.freeze));

/** Synthetic NFO list rows: ten futures (three of them index futures) and two options. */
export const NFO_ROWS = Object.freeze([
  fut('800001', '4001', 'SYNA26OCTFUT', 'SYNA', '2026-10-27', '0.05', '700'),
  fut('800002', '4002', 'SYNA26NOVFUT', 'SYNA', '2026-11-23', '0.05', '700'),
  fut('800003', '4003', 'SYNA26DECFUT', 'SYNA', '2026-12-29', '0.05', '700'),
  fut('800004', '4004', 'SYN&CO26OCTFUT', 'SYN&CO', '2026-10-27', '0.1', '300'),
  fut('800005', '4005', 'SYN-AUTO26OCTFUT', 'SYN-AUTO', '2026-10-27', '1', '75'),
  fut('800006', '4006', 'SYN-AUTO26NOVFUT', 'SYN-AUTO', '2026-11-23', '1', '75'),
  fut('800007', '4007', 'NIFTY26OCTFUT', 'NIFTY', '2026-10-27', '0.1', '50'),
  fut('800008', '4008', 'NIFTYFPI26OCTFUT', 'NIFTYFPI', '2026-10-27', '0.05', '65'),
  fut('800009', '4009', 'SYNIDX26OCTFUT', 'SYNIDX', '2026-10-27', '0.05', '25'),
  fut('800010', '4010', 'NIFTY26NOVFUT', 'NIFTY', '2026-11-23', '0.1', '50'),
  opt('800011', '4011', 'SYNA26OCT900CE', 'SYNA', '2026-10-27', '900', 'CE'),
  opt('800012', '4012', 'SYNA26OCT900PE', 'SYNA', '2026-10-27', '900', 'PE'),
].map(Object.freeze));

/** Every instrument and exchange token above, for "never printed" checks. */
export const ALL_TOKENS = Object.freeze([...NSE_ROWS, ...NFO_ROWS].flatMap((r) => [r.instrument_token, r.exchange_token]));

const quote = (text) => `"${String(text).split('"').join('""')}"`;

/** CSV text: the documented header, then one 12-cell line per row, names quoted. */
export function csvOf(rows) {
  const lines = [KITE_INSTRUMENT_COLUMNS.join(',')];
  for (const row of rows) lines.push(KITE_INSTRUMENT_COLUMNS.map((c) => (c === 'name' ? quote(row[c]) : String(row[c]))).join(','));
  return `${lines.join('\n')}\n`;
}

/** Rows with one tradingsymbol's fields replaced. */
export function withRow(rows, tradingsymbol, over) {
  if (!rows.some((r) => r.tradingsymbol === tradingsymbol)) throw new Error(`no row ${tradingsymbol}`);
  return rows.map((r) => (r.tradingsymbol === tradingsymbol ? { ...r, ...over } : r));
}

/** Rows without contracts that expired before `date` (a real list never holds them). */
export function liveOn(rows, date) {
  return rows.filter((r) => r.expiry === '' || r.expiry >= date);
}

export const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * A list day for `date` from synthetic rows (or CSV text), dated as if fetched after
 * 09:00 IST on that date.
 */
export function dayOf({ date, nse = NSE_ROWS, nfo = NFO_ROWS, retrievedAt = `${date}T20:15:00+05:30` }) {
  const texts = { NSE: typeof nse === 'string' ? nse : csvOf(nse), NFO: typeof nfo === 'string' ? nfo : csvOf(nfo) };
  const lists = {};
  const metas = {};
  for (const exchange of ['NSE', 'NFO']) {
    const file = `instruments-${exchange}-${date}.csv`;
    lists[exchange] = parseKiteList(texts[exchange], { exchange, file });
    metas[exchange] = { file, validFor: date, basis: 'retrieved-after-0900', retrievedAt, lastModified: null, sha256: sha256(texts[exchange]), rows: lists[exchange].total };
  }
  return makeListDay({ nse: lists.NSE, nfo: lists.NFO, nseMeta: metas.NSE, nfoMeta: metas.NFO });
}

/** True while `code` is not yet in ERROR_CODES (INTEGRATE adds it; decision D02). */
export const isPendingCode = (code) => !Object.hasOwn(ERROR_CODES, code);

function matches(error, code, message) {
  if (error instanceof ContractError && error.code === code) return true;
  if (isPendingCode(code) && error instanceof TypeError && error.message === `Unknown error code ${code}`) return true;
  throw new Error(`${message ?? 'expected error'}: wanted ContractError ${code}${isPendingCode(code) ? ' (or the pending TypeError)' : ''}, got ${error && error.name} ${error && error.code ? error.code : ''}: ${error && error.message}`);
}

/**
 * Pass when fn throws a ContractError with `code`, or, while `code` is missing from
 * ERROR_CODES, the TypeError 'Unknown error code <code>'. Anything else fails.
 */
export function expectContractCode(assert, fn, code, message) {
  assert.throws(fn, (error) => matches(error, code, message));
}

export async function expectContractCodeAsync(assert, fn, code, message) {
  await assert.rejects(fn, (error) => matches(error, code, message));
}
