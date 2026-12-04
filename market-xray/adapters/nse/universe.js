// The NSE chain's daily universe (eng review R2-24, T1 coupling 2): every underlying with a stock-futures
// contract (FinInstrmTp STF) listed in that day's F&O UDiFF file, traded or not. Index futures are a
// different instrument type, so no hand list is needed. Unlike the Kite universe it needs no login,
// tokens or instrument lists: a member is its symbol and its listed contracts. Sealed like the Kite
// snapshot: contentHash is SHA-256 of canonicalNseUniverseJson. Pure: the caller hashes.
import { ContractError, parseDate, parseInstant, makeInstrument } from '../../src/index.js';
import { slabTickSchedule } from '../../src/ticks.js';

export const NSE_UNIVERSE_FORMAT = 'market-xray.nse-universe';
export const NSE_UNIVERSE_FORMAT_VERSION = 1;
export const NSE_UNIVERSE_RULE = 'nse-fo-listed-stock-futures-1';
export const NSE_UNIVERSE_SOURCE_ID = 'nse-fo-udiff';

const FIELDS = Object.freeze(['format', 'formatVersion', 'id', 'rule', 'date', 'availableAt', 'builtAt', 'source', 'counts', 'members', 'contentHash']);
const SOURCE_FIELDS = Object.freeze(['url', 'sha256', 'rows', 'retrievedAt', 'lastModified']);
const COUNT_FIELDS = Object.freeze(['foRows', 'stockFutureRows', 'zeroVolumeContracts', 'members']);
const MEMBER_FIELDS = Object.freeze(['symbol', 'series', 'futures', 'nearMonth']);
const FUTURE_FIELDS = Object.freeze(['id', 'name', 'expiry', 'lotSize', 'volume']);
const KIND = 'NseUniverse';
const SHA256 = /^[0-9a-f]{64}$/;

const fail = (code, field, problem, got, expected, hint = 'Rebuild the universe from the day\'s F&O file.') => new ContractError({ kind: KIND, field, code, problem, got, expected, hint });

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

function int(value, field, min) {
  if (!Number.isSafeInteger(value) || value < min) throw fail('bad_quantity', field, `not a safe integer of at least ${min}`, value, `an integer >= ${min}`);
  return value;
}

/**
 * The universe draft of a day (no contentHash) from an accepted F&O file (adapters/nse/archive.js fetchDay 'fo').
 * @param {{ fo: { status: 'ok', date: string, url: string, sha256: string, retrievedAt: string, lastModified: string | null, records: object[] },
 *   builtAt: string }} args
 */
export function buildNseUniverse({ fo, builtAt }) {
  const bySymbol = new Map();
  let stockFutureRows = 0;
  let zeroVolumeContracts = 0;
  for (const r of fo.records) {
    if (r.FinInstrmTp !== 'STF') continue;
    stockFutureRows += 1;
    const volume = Number(r.TtlTradgVol);
    if (volume === 0) zeroVolumeContracts += 1;
    if (!bySymbol.has(r.TckrSymb)) bySymbol.set(r.TckrSymb, []);
    bySymbol.get(r.TckrSymb).push({ id: r.FinInstrmId, name: r.FinInstrmNm, expiry: r.XpryDt, lotSize: Number(r.NewBrdLotQty), volume });
  }
  const members = [...bySymbol.keys()].sort().map((symbol) => {
    const futures = bySymbol.get(symbol).sort((a, b) => (a.expiry < b.expiry ? -1 : 1));
    return { symbol, series: 'EQ', futures, nearMonth: futures[0].name };
  });
  return {
    format: NSE_UNIVERSE_FORMAT, formatVersion: NSE_UNIVERSE_FORMAT_VERSION, id: `universe-${fo.date}`, rule: NSE_UNIVERSE_RULE, date: fo.date,
    availableAt: fo.retrievedAt, builtAt,
    source: { url: fo.url, sha256: fo.sha256, rows: fo.records.length, retrievedAt: fo.retrievedAt, lastModified: fo.lastModified },
    counts: { foRows: fo.records.length, stockFutureRows, zeroVolumeContracts, members: members.length }, members,
  };
}

/** The hashed content of a snapshot or draft, keys in a fixed order; build and retrieval times are outside it. */
export function canonicalNseUniverseJson(x) {
  return JSON.stringify({
    format: x.format, formatVersion: x.formatVersion, id: x.id, rule: x.rule, date: x.date, sourceSha256: x.source.sha256,
    counts: Object.fromEntries(COUNT_FIELDS.map((f) => [f, x.counts[f]])),
    members: x.members.map((m) => ({ symbol: m.symbol, series: m.series, futures: m.futures.map((f) => Object.fromEntries(FUTURE_FIELDS.map((k) => [k, f[k]]))), nearMonth: m.nearMonth })),
  });
}

function shape(value, fields, path) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw fail('bad_type', path || 'value', 'not an object', value, `an object with ${fields.join(', ')}`);
  for (const key of Object.keys(value)) if (!fields.includes(key)) throw fail('unknown_field', path ? `${path}.${key}` : key, 'unknown key', key, fields.join(', '));
  for (const field of fields) if (!Object.hasOwn(value, field)) throw fail('missing_field', path ? `${path}.${field}` : field, 'missing key', undefined, fields.join(', '));
}

/** Validate a sealed NSE universe (object or JSON text) and return a deep-frozen copy. The caller checks the hash. */
export function parseNseUniverse(jsonOrObject) {
  let x = jsonOrObject;
  if (typeof x === 'string') {
    try { x = JSON.parse(x); } catch { throw fail('bad_type', 'value', 'not valid JSON', x.slice(0, 40), 'an NSE universe JSON document'); }
  }
  if (x?.format !== NSE_UNIVERSE_FORMAT) {
    throw fail('bad_enum', 'format', 'not an NSE universe', x?.format, NSE_UNIVERSE_FORMAT, 'The NSE store holds NSE universes only; the Kite store holds Kite snapshots.');
  }
  shape(x, FIELDS, '');
  if (x.formatVersion !== NSE_UNIVERSE_FORMAT_VERSION) throw fail('bad_enum', 'formatVersion', 'unsupported format version', x.formatVersion, String(NSE_UNIVERSE_FORMAT_VERSION));
  if (x.rule !== NSE_UNIVERSE_RULE) throw fail('bad_enum', 'rule', 'unknown universe rule', x.rule, NSE_UNIVERSE_RULE);
  const date = parseDate(x.date, { kind: KIND, field: 'date' });
  if (x.id !== `universe-${date}`) throw fail('bad_enum', 'id', 'id is not universe-<date>', x.id, `universe-${date}`);
  if (parseInstant(x.builtAt, { kind: KIND, field: 'builtAt' }) < parseInstant(x.availableAt, { kind: KIND, field: 'availableAt' })) {
    throw fail('time_order', 'builtAt', 'built before its file was retrieved', x.builtAt, `at or after ${x.availableAt}`);
  }
  shape(x.source, SOURCE_FIELDS, 'source');
  if (typeof x.source.sha256 !== 'string' || !SHA256.test(x.source.sha256)) throw fail('bad_enum', 'source.sha256', 'not 64 lowercase hex digits', x.source.sha256, 'a SHA-256 in hex');
  shape(x.counts, COUNT_FIELDS, 'counts');
  for (const f of COUNT_FIELDS) int(x.counts[f], `counts.${f}`, 0);
  if (!Array.isArray(x.members) || x.members.length === 0) throw fail('bad_quantity', 'members', 'no members', x.members, 'one member or more');
  let contracts = 0;
  x.members.forEach((m, i) => {
    const path = `members[${i}]`;
    shape(m, MEMBER_FIELDS, path);
    if (typeof m.symbol !== 'string' || m.symbol === '') throw fail('bad_type', `${path}.symbol`, 'not a symbol', m.symbol, 'a symbol');
    if (i > 0 && !(m.symbol > x.members[i - 1].symbol)) throw fail('bad_enum', `${path}.symbol`, 'members are not sorted and unique', m.symbol, `after ${x.members[i - 1].symbol}`);
    if (m.series !== 'EQ') throw fail('bad_enum', `${path}.series`, 'members are EQ series', m.series, 'EQ');
    if (!Array.isArray(m.futures) || m.futures.length === 0) throw fail('bad_quantity', `${path}.futures`, 'a member needs a listed stock future', m.futures, 'one or more');
    m.futures.forEach((f, k) => {
      shape(f, FUTURE_FIELDS, `${path}.futures[${k}]`);
      const expiry = parseDate(f.expiry, { kind: KIND, field: `${path}.futures[${k}].expiry` });
      if (expiry < date) throw fail('snapshot_date', `${path}.futures[${k}].expiry`, `the contract expired before ${date}`, expiry, `on or after ${date}`);
      if (k > 0 && !(expiry > m.futures[k - 1].expiry)) throw fail('duplicate_key', `${path}.futures[${k}].expiry`, 'expiries are not strictly ascending', expiry, `after ${m.futures[k - 1].expiry}`);
      int(f.lotSize, `${path}.futures[${k}].lotSize`, 1);
      int(f.volume, `${path}.futures[${k}].volume`, 0);
    });
    if (m.nearMonth !== m.futures[0].name) throw fail('bad_enum', `${path}.nearMonth`, 'nearMonth is not the first future', m.nearMonth, m.futures[0].name);
    contracts += m.futures.length;
  });
  if (x.counts.members !== x.members.length || x.counts.stockFutureRows !== contracts) {
    throw fail('bad_quantity', 'counts', 'the counts differ from the member list', x.counts, `${x.members.length} members, ${contracts} contracts`);
  }
  if (typeof x.contentHash !== 'string' || !SHA256.test(x.contentHash)) throw fail('bad_enum', 'contentHash', 'not 64 lowercase hex digits', x.contentHash, 'a SHA-256 in hex');
  return deepFreeze(structuredClone(x));
}

/**
 * A member's equity Instrument for identity only (series ids, store keys). Its tick schedule is the NSE slab month rule
 * on its own stored rows (src/ticks.js), the same ticks the scan uses; months with no tick are left out.
 */
export function nseEquityInstrument(universe, symbol, rows, slabs) {
  if (!universe.members.some((m) => m.symbol === symbol)) throw fail('bad_enum', 'symbol', `${symbol} is not a member of universe-${universe.date}`, symbol, 'a member symbol');
  const tickSchedule = slabTickSchedule(rows.map((r) => ({ date: r.sessionDate, close: r.close })), slabs).filter((e) => e.tick !== null);
  return makeInstrument({
    id: `nse-eq-${symbol}`, exchange: 'NSE', segment: 'EQ', symbol, series: 'EQ', currency: 'INR', tickSchedule,
    sourceId: NSE_UNIVERSE_SOURCE_ID, provenance: 'observed', availableAt: universe.availableAt, sourceRef: { file: `universe-${universe.date} (NSE slab month rule)` },
  });
}
