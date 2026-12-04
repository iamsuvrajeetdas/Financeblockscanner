// NSE end-of-day archive files (eng review D5, D12, Q4): the CM and F&O UDiFF bhavcopies.
// An honest client: a user agent naming the tool, no browser headers or cookies, one file at a
// time with a pause between requests, and no retry. A 404 means no file (a holiday, or not yet
// published); any other refusal or a network failure stops the run with the exact status.
// A file is accepted only when its header has every required column and every row's TradDt is
// the requested day. This adapter owns the column sets; probe/map.js imports them (D12).
// The headers were read from real files on 4 Dec 2026 (PROBE_1B.md, T0).
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { parseCsv } from '../csv.js';
import { AdapterError } from '../errors.js';

export const ARCHIVE_HOST = 'https://nsearchives.nseindia.com';
export const USER_AGENT = 'market-xray-eod/1.0 (private research tool; end-of-day files only)';
export const PAUSE_MS = 3000;
const AREA = 'NSE archive';

const UDIFF_HEADER = Object.freeze(['TradDt', 'BizDt', 'Sgmt', 'Src', 'FinInstrmTp', 'FinInstrmId', 'ISIN', 'TckrSymb', 'SctySrs', 'XpryDt',
  'FininstrmActlXpryDt', 'StrkPric', 'OptnTp', 'FinInstrmNm', 'OpnPric', 'HghPric', 'LwPric', 'ClsPric', 'LastPric', 'PrvsClsgPric', 'UndrlygPric',
  'SttlmPric', 'OpnIntrst', 'ChngInOpnIntrst', 'TtlTradgVol', 'TtlTrfVal', 'TtlNbOfTxsExctd', 'SsnId', 'NewBrdLotQty', 'Rmks', 'Rsvd1', 'Rsvd2', 'Rsvd3', 'Rsvd4']);

const columnSet = (required) => Object.freeze({ required: Object.freeze(required), known: Object.freeze(UDIFF_HEADER.filter((c) => !required.includes(c))) });

/** Column sets: `required` must be present; `known` are the rest of the real header. */
export const COLUMNS = Object.freeze({
  cm: columnSet(['TradDt', 'FinInstrmId', 'ISIN', 'TckrSymb', 'SctySrs', 'OpnPric', 'HghPric', 'LwPric', 'ClsPric', 'LastPric', 'PrvsClsgPric', 'TtlTradgVol']),
  fo: columnSet(['TradDt', 'FinInstrmTp', 'FinInstrmId', 'TckrSymb', 'XpryDt', 'FinInstrmNm', 'OpnPric', 'HghPric', 'LwPric', 'ClsPric', 'PrvsClsgPric',
    'OpnIntrst', 'TtlTradgVol', 'NewBrdLotQty']),
});

const FOLDERS = Object.freeze({ cm: 'cm', fo: 'fo' });
const PREFIX = Object.freeze({ cm: 'BhavCopy_NSE_CM', fo: 'BhavCopy_NSE_FO' });
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const invalid = (problem, hint = 'Check the file on the NSE archive; a format change needs a new column set.') => new AdapterError({ code: 'nse_file_invalid', area: AREA, problem, hint });

function checkKind(kind) {
  if (!Object.hasOwn(FOLDERS, kind)) throw new TypeError(`Unknown NSE file kind ${String(kind).slice(0, 10)}`);
}

/** The archive URL of a day's file: kind 'cm' or 'fo', date 'YYYY-MM-DD'. */
export function fileUrl(kind, date) {
  checkKind(kind);
  const m = DATE.exec(date);
  if (!m) throw new TypeError(`Not a YYYY-MM-DD date: ${String(date).slice(0, 12)}`);
  return `${ARCHIVE_HOST}/content/${FOLDERS[kind]}/${PREFIX[kind]}_0_0_0_${m[1]}${m[2]}${m[3]}_F_0000.csv.zip`;
}

/** The one file inside a zip archive, as text. Stored and deflated entries only. */
export function readZipEntry(buffer) {
  const buf = Buffer.from(buffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw invalid('the download is not a zip archive');
  const entries = buf.readUInt16LE(eocd + 10);
  if (entries !== 1) throw invalid(`the zip holds ${entries} files, not one`);
  const cd = buf.readUInt32LE(eocd + 16);
  if (cd + 46 > buf.length || buf.readUInt32LE(cd) !== 0x02014b50) throw invalid('the zip directory is damaged');
  const method = buf.readUInt16LE(cd + 10);
  const packed = buf.readUInt32LE(cd + 20);
  const size = buf.readUInt32LE(cd + 24);
  const local = buf.readUInt32LE(cd + 42);
  if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw invalid('the zip entry is damaged');
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + packed);
  if (data.length !== packed) throw invalid('the zip entry is cut short');
  let out;
  if (method === 0) out = data;
  else if (method === 8) {
    try { out = inflateRawSync(data); } catch { throw invalid('the zip entry does not inflate'); }
  } else throw invalid(`the zip entry uses compression method ${method}`);
  if (out.length !== size) throw invalid('the zip entry has the wrong size');
  return out.toString('utf8');
}

/**
 * Parse a day's CSV and check it: every required column present (missing ones are named) and
 * every row's TradDt equal to the requested date (a stale or wrong file is refused).
 * @returns {{ header: string[], records: Record<string, string>[], lines: number[], unexpected: string[] }}
 */
export function parseDayFile(kind, text, date) {
  checkKind(kind);
  let parsed;
  try { parsed = parseCsv(text); } catch (error) { throw invalid(`the ${kind.toUpperCase()} file is not valid CSV: ${error.message}`); }
  const { header, records, lines } = parsed;
  const spec = COLUMNS[kind];
  const missing = spec.required.filter((c) => !header.includes(c));
  if (missing.length > 0) throw invalid(`the ${kind.toUpperCase()} file of ${date} lacks ${missing.join(', ')}`);
  if (records.length === 0) throw invalid(`the ${kind.toUpperCase()} file of ${date} has no rows`);
  records.forEach((r, i) => {
    if (r.TradDt !== date) throw invalid(`the ${kind.toUpperCase()} file asked for ${date} has TradDt ${String(r.TradDt).slice(0, 12)} on line ${lines[i]}`, 'NSE served another day\'s file; run again later.');
  });
  return { header, records, lines, unexpected: header.filter((c) => !spec.required.includes(c) && !spec.known.includes(c)) };
}

const defaultSleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

/**
 * The archive client. One request at a time, at least pauseMs apart; no retry.
 * fetchDay resolves { status: 'absent', url } on a 404, else the checked file with its SHA-256 and
 * retrieval time; it throws http_error (with the status) on any other refusal and network_error
 * when the host cannot be reached.
 * @param {{ fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<unknown>, now?: () => number, pauseMs?: number }} [options]
 */
export function makeArchive({ fetchImpl = globalThis.fetch, sleep = defaultSleep, now = Date.now, pauseMs = PAUSE_MS } = {}) {
  let lastAt = null;
  let busy = false;
  async function fetchDay(kind, date) {
    const url = fileUrl(kind, date);
    if (busy) throw new TypeError('the NSE archive client fetches one file at a time');
    busy = true;
    try {
      if (lastAt !== null) {
        const wait = lastAt + pauseMs - now();
        if (wait > 0) await sleep(wait);
      }
      lastAt = now();
      let response;
      try {
        response = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT }, redirect: 'error' });
      } catch (error) {
        throw new AdapterError({ code: 'network_error', area: AREA, problem: `${kind.toUpperCase()} ${date}: ${error?.message ?? error}`,
          hint: 'The host could not be reached or reset the connection; the run stops here and reports it (D5).' });
      }
      if (response.status === 404) return { status: 'absent', kind, date, url };
      if (response.status !== 200) {
        throw new AdapterError({ code: 'http_error', area: AREA, status: response.status, problem: `NSE refused the ${kind.toUpperCase()} file of ${date}`,
          hint: 'Do not retry or change the user agent; report it (D5). The probe order is GitHub, Mumbai server, laptop (D16).' });
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const retrievedAt = new Date(now()).toISOString();
      const text = readZipEntry(bytes);
      const file = parseDayFile(kind, text, date);
      return { status: 'ok', kind, date, url, retrievedAt, lastModified: response.headers.get('last-modified'), sha256: createHash('sha256').update(text).digest('hex'), ...file };
    } finally {
      busy = false;
    }
  }
  return { fetchDay };
}
