// The daily F&O-stock universe: every NSE equity whose tradingsymbol is the
// underlying of a stock future in the same day's NFO list (rule fno-stock-futures-1).
// Pure: no node: imports, no clock and no file access. files.js seals snapshots
// (SHA-256) and stores them in the gitignored data/universe/ folder. A snapshot, its
// tokens and its Instruments are valid only on its own IST date (snapshot_date).
import { ContractError, parsePrice, comparePrice, parseDate, parseInstant, istDate, makeInstrument, instrumentKey } from '../../src/index.js';
import { LIST_EXCHANGES, REJECT_CODES, MASTER_SOURCE_ID, EQ_SERIES, VALIDITY_BASES, lookupOn, instrumentInput } from './master.js';

export const UNIVERSE_FORMAT = 'market-xray.universe';
export const UNIVERSE_FORMAT_VERSION = 1;
export const UNIVERSE_RULE = 'fno-stock-futures-1';
/** Futures underlyings that are indices, not stocks. Maintained by hand (MASTER.md). */
export const INDEX_UNDERLYINGS = Object.freeze(['BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTY', 'NIFTYFPI', 'NIFTYNXT50', 'SENSEX']);
export const EXCLUSION_REASONS = Object.freeze(['index_future', 'no_equity_row', 'equity_row_rejected', 'future_row_rejected', 'config_exclude']);
/** A rebuild that adds plus removes more than this share of the previous members (per mille) needs acceptChange. */
export const MAX_MEMBER_CHANGE_PERMILLE = 100;

export const UNIVERSE_FIELDS = Object.freeze(['format', 'formatVersion', 'id', 'rule', 'date', 'availableAt', 'builtAt', 'config', 'sources', 'counts', 'excluded', 'rejected', 'assumptions', 'members', 'contentHash']);
export const SOURCE_FIELDS = Object.freeze(['exchange', 'file', 'sha256', 'rows', 'validFor', 'validForBasis', 'retrievedAt', 'lastModified']);
export const COUNT_FIELDS = Object.freeze(['nseRows', 'equityRows', 'indexRowsSkipped', 'nfoRows', 'futureRows', 'optionRowsSkipped', 'rejectedRows', 'futureUnderlyings', 'indexExcluded', 'noEquityRow', 'rowRejectedExcluded', 'configExcluded', 'members']);
export const MEMBER_FIELDS = Object.freeze(['symbol', 'name', 'series', 'equity', 'futures', 'nearMonth']);
export const EQUITY_FIELDS = Object.freeze(['id', 'tradingsymbol', 'instrumentToken', 'exchangeToken', 'tick', 'lotSize', 'line']);
export const FUTURE_FIELDS = Object.freeze(['id', 'tradingsymbol', 'instrumentToken', 'exchangeToken', 'expiry', 'tick', 'lotSize', 'line']);

const EXCLUDED_FIELDS = Object.freeze(['underlying', 'reason']);
const REJECTED_FIELDS = Object.freeze(['exchange', 'line', 'code', 'field']);
const BUILD_OPTIONS = Object.freeze(['exclude', 'builtAt', 'previous', 'acceptChange']);
const SNAPSHOT = 'UniverseSnapshot';
const BUILD = 'buildUniverse';
const SHA256 = /^[0-9a-f]{64}$/;

/** Fixed assumptions, in the order every snapshot lists them. */
const ASSUMPTIONS = Object.freeze([
  'series EQ is assumed for each member: the Kite list has no series column, and a member is the NSE row whose tradingsymbol exactly equals a stock future\'s underlying name',
  'a future\'s underlying is its Kite name column, which equalled an NSE equity tradingsymbol for every stock future observed (undocumented)',
  'tick_size is read as rupees (undocumented; the values divide the rupee prices Kite returns)',
  'ticks follow NSE\'s reported monthly review: a list\'s tick applies to its whole calendar month and never across a month boundary',
  'futures series FUTSTK is a Market X-Ray label, not a source field',
]);

const codeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Ticks are decimal text; '0.1' and '0.10' are the same tick. */
const sameTick = (a, b) => comparePrice(parsePrice(a), parsePrice(b)) === 0;

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

function fail(kind, code, field, problem, got, expected, hint) {
  return new ContractError({ kind, field, code, problem, got, expected, hint });
}

/**
 * Build the day's universe draft (no contentHash; files.js seals it).
 * @param {any} day a list day from makeListDay()
 * @param {{ exclude?: string[], builtAt: string, previous?: any, acceptChange?: boolean }} options
 */
export function buildUniverse(day, options = /** @type {any} */ ({})) {
  if (options === null || typeof options !== 'object') throw fail(BUILD, 'bad_type', 'options', 'options is not an object', options, BUILD_OPTIONS.join(', '), 'Pass { builtAt }.');
  for (const key of Object.keys(options)) {
    if (!BUILD_OPTIONS.includes(key)) {
      throw fail(BUILD, 'unknown_field', key, 'buildUniverse has no such option', key, BUILD_OPTIONS.join(', '),
        'Membership follows the rule only; there is no include option.');
    }
  }
  const { exclude = [], builtAt, previous = null, acceptChange = false } = options;
  if (!day || typeof day.date !== 'string' || !day.lists || !day.metas) throw fail(BUILD, 'bad_type', 'day', 'day is not a list day', day, 'a value from makeListDay()', 'Load the day with readListDay().');
  const builtMs = parseInstant(builtAt, { kind: BUILD, field: 'builtAt' });
  if (builtMs < parseInstant(day.availableAt)) {
    throw fail(BUILD, 'time_order', 'builtAt', 'the universe is built before its lists were retrieved', builtAt, `at or after ${day.availableAt}`, 'Build after the lists are saved.');
  }
  if (!Array.isArray(exclude) || exclude.some((x) => typeof x !== 'string')) throw fail(BUILD, 'bad_type', 'exclude', 'exclude is not a list of symbols', exclude, 'an array of tradingsymbols', 'Pass --exclude A,B.');
  if (typeof acceptChange !== 'boolean') throw fail(BUILD, 'bad_type', 'acceptChange', 'acceptChange is not a boolean', acceptChange, 'true or false', 'Pass --accept-change.');
  if (previous !== null && (typeof previous !== 'object' || !Array.isArray(previous.members))) {
    throw fail(BUILD, 'bad_type', 'previous', 'previous is not a universe snapshot', previous, 'a parsed snapshot or null', 'Read it with readUniverseSnapshot().');
  }
  const nse = day.lists.NSE;
  const nfo = day.lists.NFO;
  const equities = new Map(nse.rows.map((row) => [row.tradingsymbol, row]));
  const futuresByName = new Map();
  for (const row of nfo.rows) {
    if (!futuresByName.has(row.name)) futuresByName.set(row.name, []);
    futuresByName.get(row.name).push(row);
  }
  const equityRejected = new Set(nse.rejected.map((r) => r.key));
  const futureRejected = new Set(nfo.rejected.map((r) => r.key).filter((k) => k !== ''));
  // An underlying whose every futures row was rejected is still named, so it never drops silently.
  const underlyings = [...new Set([...futuresByName.keys(), ...futureRejected])].sort(codeUnit);
  const reasonFor = (u) => {
    if (INDEX_UNDERLYINGS.includes(u)) return 'index_future';
    if (equityRejected.has(u)) return 'equity_row_rejected';
    if (!equities.has(u)) return 'no_equity_row';
    if (futureRejected.has(u)) return 'future_row_rejected';
    return null;
  };
  const config = { exclude: [...new Set(exclude)].sort(codeUnit) };
  for (const symbol of config.exclude) {
    if (!underlyings.includes(symbol) || reasonFor(symbol) !== null) {
      throw fail(BUILD, 'bad_enum', 'exclude', `${symbol} is not a member of the ${day.date} universe, so it cannot be excluded`, symbol,
        'a symbol the rule would include', 'Check the symbol against the universe report.');
    }
  }
  const excluded = [];
  const members = [];
  const tickNotes = [];
  for (const u of underlyings) {
    const reason = reasonFor(u) ?? (config.exclude.includes(u) ? 'config_exclude' : null);
    if (reason !== null) { excluded.push({ underlying: u, reason }); continue; }
    const eq = equities.get(u);
    const rows = [...futuresByName.get(u)].sort((a, b) => codeUnit(a.expiry, b.expiry));
    for (let i = 1; i < rows.length; i += 1) {
      if (rows[i].expiry === rows[i - 1].expiry) {
        throw fail(BUILD, 'duplicate_key', 'futures', `${u} has two futures expiring ${rows[i].expiry} (lines ${rows[i - 1].line} and ${rows[i].line})`, rows[i].expiry,
          'one future per expiry', 'Check the NFO list.');
      }
    }
    const equity = { id: `nse-eq-${u}`, tradingsymbol: u, instrumentToken: eq.instrumentToken, exchangeToken: eq.exchangeToken, tick: eq.tickText, lotSize: eq.lotSize, line: eq.line };
    const futures = rows.map((f) => ({
      id: `nse-fut-${f.tradingsymbol}`, tradingsymbol: f.tradingsymbol, instrumentToken: f.instrumentToken, exchangeToken: f.exchangeToken,
      expiry: f.expiry, tick: f.tickText, lotSize: f.lotSize, line: f.line,
    }));
    for (const f of futures) if (!sameTick(f.tick, equity.tick)) tickNotes.push(`${f.tradingsymbol} tick ${f.tick} differs from ${u} tick ${equity.tick}`);
    members.push({ symbol: u, name: eq.name, series: EQ_SERIES, equity, futures, nearMonth: futures[0].tradingsymbol });
  }
  if (members.length === 0) {
    throw fail(BUILD, 'bad_enum', 'members', 'the universe is empty: the instrument lists may have changed format', 0, 'at least one member', 'Check the lists before building.');
  }
  if (previous !== null) {
    const before = new Set(previous.members.map((m) => m.symbol));
    const now = new Set(members.map((m) => m.symbol));
    const added = [...now].filter((s) => !before.has(s)).length;
    const removed = [...before].filter((s) => !now.has(s)).length;
    if ((added + removed) * 1000 > before.size * MAX_MEMBER_CHANGE_PERMILLE && !acceptChange) {
      throw fail(BUILD, 'bad_enum', 'members',
        `the universe changed by ${added} added and ${removed} removed against ${before.size} members on ${previous.date}, more than 10%; rerun with --accept-change if that is expected`,
        { added, removed, previous: before.size, now: now.size }, 'a change of at most 10% of the previous members', 'Check the lists, then pass --accept-change.');
    }
  }
  const countReason = (reason) => excluded.filter((e) => e.reason === reason).length;
  const counts = {
    nseRows: nse.total, equityRows: nse.rows.length, indexRowsSkipped: nse.skipped['INDICES/EQ'] ?? 0,
    nfoRows: nfo.total, futureRows: nfo.rows.length, optionRowsSkipped: (nfo.skipped['NFO-OPT/CE'] ?? 0) + (nfo.skipped['NFO-OPT/PE'] ?? 0),
    rejectedRows: nse.rejected.length + nfo.rejected.length, futureUnderlyings: underlyings.length,
    indexExcluded: countReason('index_future'), noEquityRow: countReason('no_equity_row'),
    rowRejectedExcluded: countReason('equity_row_rejected') + countReason('future_row_rejected'), configExcluded: countReason('config_exclude'),
    members: members.length,
  };
  const sources = LIST_EXCHANGES.map((exchange) => {
    const m = day.metas[exchange];
    return { exchange, file: m.file, sha256: m.sha256, rows: m.rows, validFor: m.validFor, validForBasis: m.basis, retrievedAt: m.retrievedAt, lastModified: m.lastModified ?? null };
  });
  const rejected = LIST_EXCHANGES.flatMap((exchange) => day.lists[exchange].rejected.map((r) => ({ exchange, line: r.line, code: r.code, field: r.field })));
  return {
    format: UNIVERSE_FORMAT, formatVersion: UNIVERSE_FORMAT_VERSION, id: `universe-${day.date}`, rule: UNIVERSE_RULE, date: day.date,
    availableAt: day.availableAt, builtAt, config, sources, counts, excluded, rejected,
    assumptions: [...ASSUMPTIONS, ...day.assumptions, ...tickNotes], members,
  };
}

const pick = (value, fields) => Object.fromEntries(fields.map((f) => [f, value[f]]));

/** The hashed content of a snapshot or draft, with keys in a fixed order. Retrieval metadata, times and assumptions are outside it. */
export function canonicalUniverseJson(x) {
  return JSON.stringify({
    format: x.format, formatVersion: x.formatVersion, id: x.id, rule: x.rule, date: x.date,
    config: { exclude: [...x.config.exclude] },
    sourceHashes: x.sources.map((s) => ({ exchange: s.exchange, sha256: s.sha256 })),
    counts: pick(x.counts, COUNT_FIELDS),
    excluded: x.excluded.map((e) => pick(e, EXCLUDED_FIELDS)),
    rejected: x.rejected.map((r) => pick(r, REJECTED_FIELDS)),
    members: x.members.map((m) => ({
      symbol: m.symbol, name: m.name, series: m.series, equity: pick(m.equity, EQUITY_FIELDS),
      futures: m.futures.map((f) => pick(f, FUTURE_FIELDS)), nearMonth: m.nearMonth,
    })),
  });
}

// ---- parseUniverse ----

const sErr = (code, field, problem, got, expected, hint = 'Rebuild the snapshot with npm run kite:universe.') => fail(SNAPSHOT, code, field, problem, got, expected, hint);

function shape(value, fields, path) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw sErr('bad_type', path || 'value', 'not an object', value, `an object with ${fields.join(', ')}`);
  for (const key of Object.keys(value)) if (!fields.includes(key)) throw sErr('unknown_field', path ? `${path}.${key}` : key, 'unknown key', key, fields.join(', '));
  for (const field of fields) if (!Object.hasOwn(value, field)) throw sErr('missing_field', path ? `${path}.${field}` : field, 'missing key', undefined, fields.join(', '));
}

function list(value, path) {
  if (!Array.isArray(value)) throw sErr('bad_type', path, 'not a list', value, 'an array');
  return value;
}

function text(value, path) {
  if (typeof value !== 'string' || value === '') throw sErr('bad_type', path, 'not a non-empty string', value, 'a string');
  return value;
}

function count(value, path, min) {
  if (!Number.isSafeInteger(value) || value < min) throw sErr('bad_quantity', path, `not a safe integer of at least ${min}`, value, `an integer >= ${min}`);
  return value;
}

function tick(value, path) {
  try { parsePrice(value, { kind: SNAPSHOT, field: path }); } catch {
    throw sErr('bad_price', path, 'tick is not a plain positive decimal', value, 'a decimal such as "0.05"');
  }
  return value;
}

function readSource(source, i, date) {
  const path = `sources[${i}]`;
  shape(source, SOURCE_FIELDS, path);
  if (source.exchange !== LIST_EXCHANGES[i]) throw sErr('bad_enum', `${path}.exchange`, 'sources must be NSE, then NFO', source.exchange, LIST_EXCHANGES[i]);
  const validFor = parseDate(source.validFor, { kind: SNAPSHOT, field: `${path}.validFor` });
  if (validFor !== date) throw sErr('snapshot_date', `${path}.validFor`, `the list is valid for ${validFor}, not the universe date ${date}`, validFor, date);
  if (!VALIDITY_BASES.includes(source.validForBasis)) throw sErr('bad_enum', `${path}.validForBasis`, 'unknown validity basis', source.validForBasis, VALIDITY_BASES.join(', '));
  if (typeof source.sha256 !== 'string' || !SHA256.test(source.sha256)) throw sErr('bad_enum', `${path}.sha256`, 'not 64 lowercase hex digits', source.sha256, 'a SHA-256 in hex');
  if (source.lastModified !== null && typeof source.lastModified !== 'string') throw sErr('bad_type', `${path}.lastModified`, 'not text or null', source.lastModified, 'a header value or null');
  parseInstant(source.retrievedAt, { kind: SNAPSHOT, field: `${path}.retrievedAt` });
  return {
    exchange: source.exchange, file: text(source.file, `${path}.file`), sha256: source.sha256, rows: count(source.rows, `${path}.rows`, 0),
    validFor, validForBasis: source.validForBasis, retrievedAt: source.retrievedAt, lastModified: source.lastModified,
  };
}

function readMember(member, i, date, tokens) {
  const path = `members[${i}]`;
  shape(member, MEMBER_FIELDS, path);
  const symbol = text(member.symbol, `${path}.symbol`);
  if (member.name !== null && typeof member.name !== 'string') throw sErr('bad_type', `${path}.name`, 'not text or null', member.name, 'the Kite name or null');
  if (member.series !== EQ_SERIES) throw sErr('bad_enum', `${path}.series`, 'members are EQ series', member.series, EQ_SERIES);
  const seen = (token, where) => {
    if (tokens.has(token)) throw sErr('duplicate_key', where, `instrument token repeated (also at ${tokens.get(token)})`, token, 'each token once');
    tokens.set(token, where);
  };
  const e = member.equity;
  const ePath = `${path}.equity`;
  shape(e, EQUITY_FIELDS, ePath);
  if (e.tradingsymbol !== symbol) throw sErr('bad_enum', `${ePath}.tradingsymbol`, 'the member symbol differs from its equity tradingsymbol', e.tradingsymbol, symbol);
  if (e.id !== `nse-eq-${symbol}`) throw sErr('bad_enum', `${ePath}.id`, 'equity id is not nse-eq-<symbol>', e.id, `nse-eq-${symbol}`);
  const equity = {
    id: e.id, tradingsymbol: e.tradingsymbol, instrumentToken: count(e.instrumentToken, `${ePath}.instrumentToken`, 1),
    exchangeToken: count(e.exchangeToken, `${ePath}.exchangeToken`, 1), tick: tick(e.tick, `${ePath}.tick`),
    lotSize: count(e.lotSize, `${ePath}.lotSize`, 1), line: count(e.line, `${ePath}.line`, 1),
  };
  seen(equity.instrumentToken, `${ePath}.instrumentToken`);
  const futures = list(member.futures, `${path}.futures`);
  if (futures.length === 0) throw sErr('bad_enum', `${path}.futures`, 'a member needs at least one stock future', futures, 'one or more futures');
  const outFutures = futures.map((f, k) => {
    const fPath = `${path}.futures[${k}]`;
    shape(f, FUTURE_FIELDS, fPath);
    const tradingsymbol = text(f.tradingsymbol, `${fPath}.tradingsymbol`);
    const expiry = parseDate(f.expiry, { kind: SNAPSHOT, field: `${fPath}.expiry` });
    if (k > 0 && !(expiry > futures[k - 1].expiry)) throw sErr('duplicate_key', `${fPath}.expiry`, 'futures expiries are not strictly ascending', expiry, `after ${futures[k - 1].expiry}`);
    if (expiry < date) throw sErr('snapshot_date', `${fPath}.expiry`, `the contract expired before the universe date ${date}`, expiry, `on or after ${date}`);
    if (!tradingsymbol.startsWith(symbol)) throw sErr('bad_enum', `${fPath}.tradingsymbol`, 'the future does not start with its underlying symbol', tradingsymbol, `${symbol}…`);
    if (f.id !== `nse-fut-${tradingsymbol}`) throw sErr('bad_enum', `${fPath}.id`, 'future id is not nse-fut-<tradingsymbol>', f.id, `nse-fut-${tradingsymbol}`);
    const out = {
      id: f.id, tradingsymbol, instrumentToken: count(f.instrumentToken, `${fPath}.instrumentToken`, 1), exchangeToken: count(f.exchangeToken, `${fPath}.exchangeToken`, 1),
      expiry, tick: tick(f.tick, `${fPath}.tick`), lotSize: count(f.lotSize, `${fPath}.lotSize`, 1), line: count(f.line, `${fPath}.line`, 1),
    };
    seen(out.instrumentToken, `${fPath}.instrumentToken`);
    return out;
  });
  if (member.nearMonth !== outFutures[0].tradingsymbol) throw sErr('bad_enum', `${path}.nearMonth`, 'nearMonth is not the first future', member.nearMonth, outFutures[0].tradingsymbol);
  return { symbol, name: member.name, series: member.series, equity, futures: outFutures, nearMonth: member.nearMonth };
}

/**
 * Validate a sealed snapshot (JSON text or object) and return a deep-frozen copy in
 * canonical key order. The hash itself is checked by files.js.
 */
export function parseUniverse(jsonOrObject) {
  let x = jsonOrObject;
  if (typeof x === 'string') {
    try { x = JSON.parse(x); } catch { throw sErr('bad_type', 'value', 'snapshot is not valid JSON', x.slice(0, 40), 'a universe JSON document'); }
  }
  shape(x, UNIVERSE_FIELDS, '');
  if (x.format !== UNIVERSE_FORMAT) throw sErr('bad_enum', 'format', 'not a universe snapshot', x.format, UNIVERSE_FORMAT);
  if (x.formatVersion !== UNIVERSE_FORMAT_VERSION) throw sErr('bad_enum', 'formatVersion', 'unsupported format version', x.formatVersion, String(UNIVERSE_FORMAT_VERSION));
  if (x.rule !== UNIVERSE_RULE) throw sErr('bad_enum', 'rule', 'unknown universe rule', x.rule, UNIVERSE_RULE);
  const date = parseDate(x.date, { kind: SNAPSHOT, field: 'date' });
  if (x.id !== `universe-${date}`) throw sErr('bad_enum', 'id', 'id is not universe-<date>', x.id, `universe-${date}`);
  const availableMs = parseInstant(x.availableAt, { kind: SNAPSHOT, field: 'availableAt' });
  const builtMs = parseInstant(x.builtAt, { kind: SNAPSHOT, field: 'builtAt' });
  if (builtMs < availableMs) throw sErr('time_order', 'builtAt', 'built before its lists were retrieved', x.builtAt, `at or after ${x.availableAt}`);
  shape(x.config, ['exclude'], 'config');
  const exclude = list(x.config.exclude, 'config.exclude').map((s, i) => text(s, `config.exclude[${i}]`));
  for (let i = 1; i < exclude.length; i += 1) {
    if (!(exclude[i] > exclude[i - 1])) throw sErr('bad_enum', `config.exclude[${i}]`, 'exclude is not sorted and unique', exclude[i], `after ${exclude[i - 1]}`);
  }
  const sourcesIn = list(x.sources, 'sources');
  if (sourcesIn.length !== LIST_EXCHANGES.length) throw sErr('bad_enum', 'sources', 'sources must be the NSE and NFO lists', sourcesIn.length, 'two sources');
  const sources = sourcesIn.map((s, i) => readSource(s, i, date));
  shape(x.counts, COUNT_FIELDS, 'counts');
  const counts = Object.fromEntries(COUNT_FIELDS.map((f) => [f, count(x.counts[f], `counts.${f}`, 0)]));
  const excluded = list(x.excluded, 'excluded').map((e, i) => {
    shape(e, EXCLUDED_FIELDS, `excluded[${i}]`);
    if (!EXCLUSION_REASONS.includes(e.reason)) throw sErr('bad_enum', `excluded[${i}].reason`, 'unknown exclusion reason', e.reason, EXCLUSION_REASONS.join(', '));
    return { underlying: text(e.underlying, `excluded[${i}].underlying`), reason: e.reason };
  });
  const rejected = list(x.rejected, 'rejected').map((r, i) => {
    shape(r, REJECTED_FIELDS, `rejected[${i}]`);
    if (!LIST_EXCHANGES.includes(r.exchange)) throw sErr('bad_enum', `rejected[${i}].exchange`, 'unknown exchange', r.exchange, LIST_EXCHANGES.join(', '));
    if (!Object.hasOwn(REJECT_CODES, r.code)) throw sErr('bad_enum', `rejected[${i}].code`, 'unknown rejection code', r.code, Object.keys(REJECT_CODES).join(', '));
    return { exchange: r.exchange, line: count(r.line, `rejected[${i}].line`, 1), code: r.code, field: text(r.field, `rejected[${i}].field`) };
  });
  const assumptions = list(x.assumptions, 'assumptions').map((a, i) => text(a, `assumptions[${i}]`));
  const tokens = new Map();
  const membersIn = list(x.members, 'members');
  const members = membersIn.map((m, i) => {
    const member = readMember(m, i, date, tokens);
    if (i > 0) {
      const prev = membersIn[i - 1].symbol;
      if (member.symbol === prev) throw sErr('duplicate_key', `members[${i}].symbol`, 'two members share a symbol', member.symbol, 'unique symbols');
      if (member.symbol < prev) throw sErr('bad_enum', `members[${i}].symbol`, 'members are not sorted by symbol', member.symbol, `after ${prev}`);
    }
    return member;
  });
  if (counts.members !== members.length) throw sErr('bad_quantity', 'counts.members', 'the member count differs from the member list', counts.members, String(members.length));
  if (typeof x.contentHash !== 'string' || !SHA256.test(x.contentHash)) throw sErr('bad_enum', 'contentHash', 'not 64 lowercase hex digits', x.contentHash, 'a SHA-256 in hex');
  return deepFreeze({
    format: x.format, formatVersion: x.formatVersion, id: x.id, rule: x.rule, date, availableAt: x.availableAt, builtAt: x.builtAt,
    config: { exclude }, sources, counts, excluded, rejected, assumptions, members, contentHash: x.contentHash,
  });
}

// ---- use on a date ----

function asOfMs(asOf) {
  if (typeof asOf === 'number' && Number.isFinite(asOf)) return asOf;
  return parseInstant(asOf, { kind: SNAPSHOT, field: 'asOf' });
}

/** Throw snapshot_date unless asOf falls on the universe's IST date. asOf is an ISO instant or epoch milliseconds. */
export function assertUniverseFor(universe, asOf) {
  const ms = asOfMs(asOf);
  if (istDate(ms) !== universe.date) {
    throw sErr('snapshot_date', 'date', `universe of ${universe.date} used at ${typeof asOf === 'string' ? asOf : new Date(ms).toISOString()}`, istDate(ms),
      universe.date, 'Tokens and universes are valid only on their own date: build today\'s universe (npm run kite:instruments, then npm run kite:universe).');
  }
}

/**
 * Every instrument token of the universe on its date: Map<token, { instrumentToken, exchange,
 * tradingsymbol, segment, symbol, expiry }>.
 */
export function tokenIndex(universe, asOf) {
  assertUniverseFor(universe, asOf);
  const index = new Map();
  for (const m of universe.members) {
    index.set(m.equity.instrumentToken, Object.freeze({ instrumentToken: m.equity.instrumentToken, exchange: 'NSE', tradingsymbol: m.symbol, segment: 'EQ', symbol: m.symbol, expiry: null }));
    for (const f of m.futures) {
      index.set(f.instrumentToken, Object.freeze({ instrumentToken: f.instrumentToken, exchange: 'NFO', tradingsymbol: f.tradingsymbol, segment: 'FUT', symbol: m.symbol, expiry: f.expiry }));
    }
  }
  return index;
}

/**
 * Instruments for every member from the master, dated the universe date. A member
 * whose list rows fail (a ContractError, or a token that differs from the snapshot) is
 * refused whole; the others build.
 */
export function universeInstruments(universe, master, asOf) {
  assertUniverseFor(universe, asOf);
  const equities = new Map();
  const futures = new Map();
  const refused = [];
  for (const member of universe.members) {
    const wanted = [{ key: `NSE:${member.symbol}`, token: member.equity.instrumentToken }, ...member.futures.map((f) => ({ key: `NFO:${f.tradingsymbol}`, token: f.instrumentToken }))];
    const built = [];
    let refusal = null;
    try {
      for (const { key, token } of wanted) {
        const found = lookupOn(master, key, universe.date);
        if (found.status === 'absent') {
          throw fail('InstrumentMaster', 'bad_enum', 'key', `${key} is not in the instrument list covering ${universe.date}`, key, 'a key present in that list', 'Check the lists of that date.');
        }
        if (found.row.instrumentToken !== token) {
          refusal = { symbol: member.symbol, code: 'snapshot_date', message: `${key} has a different instrument token in the list of ${found.listDate} than in universe-${universe.date}; tokens are valid only on their list's date` };
          break;
        }
        built.push([found.row.kind, found.row.tradingsymbol, makeInstrument(instrumentInput(found))]);
      }
    } catch (error) {
      if (!(error instanceof ContractError)) throw error;
      refusal = { symbol: member.symbol, code: error.code, message: error.message };
    }
    if (refusal) { refused.push(Object.freeze(refusal)); continue; }
    for (const [kind, ts, instrument] of built) (kind === 'EQ' ? equities : futures).set(ts, instrument);
  }
  return { equities, futures, refused };
}

/**
 * A member's equity Instrument for identity only (history series, store keys): one
 * tick entry from the first of the universe's month.
 */
export function universeEquityInstrument(universe, symbol) {
  const member = universe.members.find((m) => m.symbol === symbol);
  if (!member) {
    throw sErr('bad_enum', 'symbol', `${symbol} is not a member of universe-${universe.date}`, symbol, 'a member symbol', 'Check the symbol against the universe report.');
  }
  const from = `${universe.date.slice(0, 7)}-01`;
  return makeInstrument({
    id: member.equity.id, exchange: 'NSE', segment: 'EQ', symbol, series: member.series, currency: 'INR',
    tickSchedule: [{ from, tick: member.equity.tick }], lotSize: member.equity.lotSize,
    sourceId: MASTER_SOURCE_ID, provenance: 'observed', availableAt: universe.availableAt,
    sourceRef: { file: `universe-${universe.date}.json (month rule from ${from})` },
  });
}

/** instrumentKey of a member's equity, e.g. 'NSE:EQ:M&M:EQ'. */
export function memberInstrumentKey(member) {
  return instrumentKey({ exchange: 'NSE', segment: 'EQ', symbol: member.symbol, series: member.series });
}

/** What changed between two snapshots. Token changes are named by key only. */
export function universeChanges(previous, current) {
  const index = (u) => {
    const out = new Map();
    for (const m of u.members) {
      out.set(`NSE:${m.symbol}`, m.equity);
      for (const f of m.futures) out.set(`NFO:${f.tradingsymbol}`, f);
    }
    return out;
  };
  const before = new Set(previous.members.map((m) => m.symbol));
  const now = new Set(current.members.map((m) => m.symbol));
  const a = index(previous);
  const b = index(current);
  const tickChanged = [];
  const lotChanged = [];
  const tokenChanged = [];
  for (const key of [...b.keys()].sort(codeUnit)) {
    const was = a.get(key);
    const is = b.get(key);
    if (!was) continue;
    if (!sameTick(was.tick, is.tick)) tickChanged.push({ key, from: was.tick, to: is.tick });
    if (was.lotSize !== is.lotSize) lotChanged.push({ key, from: was.lotSize, to: is.lotSize });
    if (was.instrumentToken !== is.instrumentToken) tokenChanged.push({ key });
  }
  return {
    added: [...now].filter((s) => !before.has(s)).sort(codeUnit),
    removed: [...before].filter((s) => !now.has(s)).sort(codeUnit),
    tickChanged, lotChanged, tokenChanged,
  };
}
