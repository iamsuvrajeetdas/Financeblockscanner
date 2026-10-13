// MASTER: Kite instrument lists as the dated instrument master, the month tick rule,
// and the sealed F&O-stock universe. Synthetic CSV text only; files go to temp folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, utimesSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { instrumentKey, tickSizeOn, makeQuote, parseInstant, ContractError } from '../src/index.js';
import {
  KITE_INSTRUMENT_COLUMNS, REJECT_CODES, parseKiteList, listValidity, isFirstWeekdayOfMonth, makeListDay, buildMaster,
  monthTickSchedule, lookupOn, instrumentOn, instrumentInput, findFutureKey, MASTER_SOURCE_ID,
} from '../adapters/kite/master.js';
import {
  buildUniverse, canonicalUniverseJson, parseUniverse, assertUniverseFor, tokenIndex, universeInstruments, universeEquityInstrument,
  memberInstrumentKey, universeChanges, UNIVERSE_FIELDS, SOURCE_FIELDS, COUNT_FIELDS, MEMBER_FIELDS, EQUITY_FIELDS, FUTURE_FIELDS, MAX_MEMBER_CHANGE_PERMILLE,
} from '../adapters/kite/universe.js';
import {
  sha256Hex, writeListFiles, listDates, readListDay, loadMaster, sealUniverse, writeUniverseSnapshot, readUniverseSnapshot, latestUniverseDate,
} from '../adapters/kite/files.js';
import { main as universeMain } from '../adapters/kite/build-universe.js';
import { NSE_ROWS, NFO_ROWS, ALL_TOKENS, csvOf, withRow, liveOn, dayOf, expectContractCode, isPendingCode } from './_support/kite-lists.js';
import { readDoc, tableUnder, exactTick } from './_support/markdown.js';

const NSE_FILE = 'instruments-NSE-2026-10-12.csv';
const NFO_FILE = 'instruments-NFO-2026-10-12.csv';
const BUILT = '2026-10-12T21:00:00+05:30';
const nseList = (rows = NSE_ROWS, file = NSE_FILE) => parseKiteList(typeof rows === 'string' ? rows : csvOf(rows), { exchange: 'NSE', file });
const nfoList = (rows = NFO_ROWS, file = NFO_FILE) => parseKiteList(typeof rows === 'string' ? rows : csvOf(rows), { exchange: 'NFO', file });
const tempDir = (name) => mkdtempSync(join(tmpdir(), `mx-${name}-`));
const istMs = (local) => parseInstant(`${local}+05:30`);
const setMtime = (file, local) => { const t = new Date(istMs(local)); utimesSync(file, t, t); };
const mode = (path) => statSync(path).mode & 0o777;
const sealed = (day = dayOf({ date: '2026-10-12' }), options = {}) => sealUniverse(buildUniverse(day, { builtAt: BUILT, ...options }));
const clone = (x) => JSON.parse(JSON.stringify(x));
const SNAPSHOT_DATE_LIVE = !isPendingCode('snapshot_date');

test('MASTER-1 a Kite list parses into typed equity and futures rows; indices and options are counted, not kept', () => {
  const nse = nseList();
  assert.equal(nse.ok, true, nse.problems.join('\n'));
  assert.deepEqual(nse.rows.map((r) => r.tradingsymbol), ['SYNA', 'SYN&CO', 'SYN-AUTO', 'SYNA-BE']);
  assert.ok(nse.rows.every((r) => r.kind === 'EQ' && r.expiry === null && r.key === `NSE:${r.tradingsymbol}`));
  assert.deepEqual(nse.skipped, { 'INDICES/EQ': 1 });
  assert.deepEqual(nse.pairs, { 'NSE/EQ': 4, 'INDICES/EQ': 1 });
  assert.deepEqual([nse.total, nse.rejected.length, nse.extra.length], [5, 0, 0]);
  const syna = nse.rows[0];
  assert.deepEqual({ ...syna.tick }, { minor: 5, scale: 2 });
  assert.deepEqual([syna.instrumentToken, syna.exchangeToken, syna.lotSize, syna.tickText, syna.name], [900001, 3001, 1, '0.05', 'SYNA INDUSTRIES (SYNTHETIC)']);
  assert.deepEqual({ ...nse.rows[2].tick }, { minor: 1, scale: 0 });
  assert.equal(nse.rows[1].name, 'SYN AND CO, LTD (SYNTHETIC)', 'quoted names keep their commas');
  const nfo = nfoList();
  assert.equal(nfo.ok, true, nfo.problems.join('\n'));
  assert.equal(nfo.rows.length, 10);
  assert.ok(nfo.rows.every((r) => r.kind === 'FUT'));
  assert.deepEqual(nfo.skipped, { 'NFO-OPT/CE': 1, 'NFO-OPT/PE': 1 });
  const nov = nfo.rows.find((r) => r.tradingsymbol === 'SYNA26NOVFUT');
  assert.deepEqual([nov.key, nov.name, nov.expiry, nov.lotSize], ['NFO:SYNA26NOVFUT', 'SYNA', '2026-11-23', 700]);
  assert.ok(Object.isFrozen(nfo) && Object.isFrozen(nfo.rows) && Object.isFrozen(nov) && Object.isFrozen(nov.tick));
  // Physical lines: a blank line and a quoted name spanning two lines shift the lines that follow.
  const lines = csvOf(NSE_ROWS).split('\n');
  const text = [lines[0], lines[1], '', lines[2].replace('SYN AND CO, LTD', 'SYN AND CO,\nLTD'), lines[3]].join('\n');
  const physical = nseList(text);
  assert.deepEqual(physical.rows.map((r) => [r.tradingsymbol, r.line]), [['SYNA', 2], ['SYN&CO', 4], ['SYN-AUTO', 6]]);
  assert.throws(() => parseKiteList('', { exchange: 'BSE', file: 'x.csv' }), (e) => e instanceof ContractError && e.code === 'bad_enum');
});

test('MASTER-2 malformed rows are rejected with codes and lines, and file-level problems refuse the list', () => {
  const nseRows = [
    ...NSE_ROWS,
    { ...NSE_ROWS[0], instrument_token: '900101', tradingsymbol: 'ZEROTICK', tick_size: '0' },
    { ...NSE_ROWS[0], instrument_token: '900102', tradingsymbol: 'EXPTICK', tick_size: '1e-2' },
    { ...NSE_ROWS[0], instrument_token: '0123', tradingsymbol: 'LEADZERO' },
    { ...NSE_ROWS[0], instrument_token: 'abc', tradingsymbol: 'NOTNUM' },
    { ...NSE_ROWS[0], instrument_token: '900105', tradingsymbol: 'NOLOT', lot_size: '0' },
    { ...NSE_ROWS[0], instrument_token: '900106', tradingsymbol: 'DATED', expiry: '2026-10-27' },
    { ...NSE_ROWS[0], instrument_token: '900107', tradingsymbol: 'syn.lower' },
  ];
  const nse = nseList(nseRows);
  assert.equal(nse.ok, true, 'row rejections never refuse the list');
  assert.deepEqual(nse.rejected.map((r) => [r.label, r.code, r.field]), [
    [`${NSE_FILE} line 7`, 'bad_price', 'tick_size'], [`${NSE_FILE} line 8`, 'bad_price', 'tick_size'],
    [`${NSE_FILE} line 9`, 'bad_token', 'instrument_token'], [`${NSE_FILE} line 10`, 'bad_token', 'instrument_token'],
    [`${NSE_FILE} line 11`, 'bad_quantity', 'lot_size'], [`${NSE_FILE} line 12`, 'unexpected_expiry', 'expiry'],
    [`${NSE_FILE} line 13`, 'bad_symbol', 'tradingsymbol'],
  ]);
  assert.ok(nse.rejected.every((r) => Object.hasOwn(REJECT_CODES, r.code) && typeof r.message === 'string'));
  assert.equal(nse.rows.length, 4);
  const nfoRows = [
    ...withRow(NFO_ROWS, 'SYNA26NOVFUT', { expiry: '2026-10-27' }),
    { ...NFO_ROWS[0], instrument_token: '800101', tradingsymbol: 'SYNA26FEBFUT', expiry: '2026-02-30' },
    { ...NFO_ROWS[0], instrument_token: '800102', tradingsymbol: 'LTF26OCTFUT', name: 'LT' },
    { ...NFO_ROWS[0], instrument_token: '800103', tradingsymbol: 'NONAME26OCTFUT', name: '' },
  ];
  const nfo = nfoList(nfoRows);
  assert.equal(nfo.ok, true);
  assert.deepEqual(nfo.rejected.map((r) => [r.line, r.code, r.key]), [
    [3, 'underlying_mismatch', 'SYNA'], [14, 'bad_date', 'SYNA'], [15, 'underlying_mismatch', 'LT'], [16, 'missing_field', ''],
  ]);
  const refused = (list, pattern) => {
    assert.equal(list.ok, false);
    assert.ok(list.problems.some((p) => pattern.test(p)), `${pattern} not in ${JSON.stringify(list.problems)}`);
  };
  const header = KITE_INSTRUMENT_COLUMNS.filter((c) => c !== 'tick_size');
  refused(nseList(`${header.join(',')}\n${header.map((c) => NSE_ROWS[0][c]).join(',')}\n`), /: missing column tick_size$/);
  refused(nseList([...NSE_ROWS, { ...NSE_ROWS[1], tradingsymbol: 'OTHER' , instrument_token: '900001' }]), /lines 2 and 7 share one instrument_token$/);
  refused(nseList([...NSE_ROWS, { ...NSE_ROWS[1], instrument_token: '900201' }]), /lines 3 and 7 share the tradingsymbol SYN&CO$/);
  const inNse = nseList([...NSE_ROWS, { ...NFO_ROWS[0], instrument_token: '900301' }]);
  refused(inNse, /line 7: unexpected segment\/type NFO-FUT\/FUT$/);
  refused(inNse, /line 7: exchange NFO in the NSE list$/);
  refused(nseList(`${csvOf(NSE_ROWS)}1,2,3,4,5,6,7,8,9,10,11,12,13\n`), /CSV line 7 has 13 cells, header has 12/);
  refused(nfoList([...NFO_ROWS, { ...NFO_ROWS[0], instrument_token: '800401', tradingsymbol: 'SYNA26JANFUT', expiry: '2027-01-26', segment: 'NFO_FUT' }]), /unexpected segment\/type NFO_FUT\/FUT$/);
  refused(nseList(NSE_ROWS.filter((r) => r.segment === 'INDICES')), /no NSE\/EQ rows \(format change\?\)$/);
  refused(nseList(nseRows.filter((r) => r.segment === 'INDICES' || r.tradingsymbol === 'ZEROTICK')), /no NSE\/EQ rows/);
});

test('MASTER-3 list validity comes from Last-Modified, else a fetch at or after 09:00 IST not on a first weekday, else it is refused', () => {
  const at = (local, lastModified = null) => listValidity({ retrievedAt: `${local}+05:30`, lastModified });
  assert.deepEqual(at('2026-10-12T10:00:00', 'Sun, 11 Oct 2026 02:44:35 GMT'), { validFor: '2026-10-11', basis: 'last-modified' });
  expectContractCode(assert, () => at('2026-10-12T08:59:59'), 'snapshot_date');
  assert.deepEqual(at('2026-10-12T09:00:00'), { validFor: '2026-10-12', basis: 'retrieved-after-0900' });
  expectContractCode(assert, () => at('2026-11-02T20:00:00'), 'snapshot_date', 'the first weekday of a month needs Last-Modified');
  assert.deepEqual(at('2026-11-02T20:00:00', 'Mon, 02 Nov 2026 03:00:00 GMT'), { validFor: '2026-11-02', basis: 'last-modified' });
  for (const malformed of ['Sun, 11 Oct 2026 02:44:35', 'Sun, 11 Oct 2026 2:44:35 GMT', 'Mon, 11 Oct 2026 02:44:35 GMT', 'Sat, 31 Oct 2026 25:00:00 GMT', 'sun, 11 oct 2026 02:44:35 gmt', 42]) {
    assert.deepEqual(at('2026-10-12T10:00:00', malformed), { validFor: '2026-10-12', basis: 'retrieved-after-0900' }, `${malformed} is ignored`);
  }
  assert.deepEqual(at('2026-10-12T10:00:00', 'Mon, 12 Oct 2026 04:35:00 GMT'), { validFor: '2026-10-12', basis: 'last-modified' }, 'exactly 5 minutes after retrieval is used');
  assert.deepEqual(at('2026-10-12T10:00:00', 'Mon, 12 Oct 2026 04:35:01 GMT'), { validFor: '2026-10-12', basis: 'retrieved-after-0900' }, 'more than 5 minutes after retrieval is ignored');
  expectContractCode(assert, () => at('2026-10-12T07:00:00', 'Mon, 12 Oct 2026 04:35:01 GMT'), 'snapshot_date');
  assert.throws(() => listValidity({ retrievedAt: '2026-10-12T10:00:00', lastModified: null }), (e) => e.code === 'bad_timestamp');
  assert.deepEqual(['2026-10-01', '2026-11-01', '2026-11-02', '2026-11-03', '2026-08-03', '2026-08-04'].map(isFirstWeekdayOfMonth), [true, false, true, false, true, false]);
});

test('MASTER-4 a list day is refused when its lists disagree on the date, hold an expired contract, or are not ok', () => {
  const day = dayOf({ date: '2026-10-12', retrievedAt: '2026-10-12T20:15:00+05:30' });
  assert.deepEqual([day.date, day.availableAt], ['2026-10-12', '2026-10-12T20:15:00+05:30']);
  assert.deepEqual(day.assumptions, [`${NSE_FILE} valid for 2026-10-12: retrieved-after-0900`, `${NFO_FILE} valid for 2026-10-12: retrieved-after-0900`]);
  assert.ok(Object.isFrozen(day) && Object.isFrozen(day.metas.NSE));
  const meta = (list, over = {}) => ({ file: list.file, validFor: '2026-10-12', basis: 'retrieved-after-0900', retrievedAt: '2026-10-12T20:15:00+05:30', lastModified: null, sha256: 'a'.repeat(64), rows: list.total, ...over });
  const nse = nseList();
  const nfo = nfoList();
  const later = makeListDay({ nse, nfo, nseMeta: meta(nse), nfoMeta: meta(nfo, { retrievedAt: '2026-10-12T20:16:00+05:30' }) });
  assert.equal(later.availableAt, '2026-10-12T20:16:00+05:30', 'availableAt is the later retrieval');
  expectContractCode(assert, () => makeListDay({ nse, nfo, nseMeta: meta(nse), nfoMeta: meta(nfo, { validFor: '2026-10-11' }) }), 'snapshot_date');
  expectContractCode(assert, () => dayOf({ date: '2026-10-28' }), 'snapshot_date', 'an OCT contract in a list dated after its expiry');
  assert.ok(dayOf({ date: '2026-10-28', nfo: liveOn(NFO_ROWS, '2026-10-28') }).lists.NFO.rows.every((r) => r.expiry >= '2026-10-28'));
  const bad = nseList([...NSE_ROWS, { ...NSE_ROWS[1], instrument_token: '900201' }]);
  expectContractCode(assert, () => makeListDay({ nse: bad, nfo, nseMeta: meta(bad), nfoMeta: meta(nfo) }), 'bad_enum');
  expectContractCode(assert, () => makeListDay({ nse: nfo, nfo: nse, nseMeta: meta(nfo), nfoMeta: meta(nse) }), 'bad_enum', 'lists in the wrong slots');
  expectContractCode(assert, () => makeListDay({ nse, nfo, nseMeta: meta(nse, { basis: 'guess' }), nfoMeta: meta(nfo) }), 'bad_enum');
  expectContractCode(assert, () => buildMaster([day, day]), 'duplicate_key');
});

test('MASTER-5 the universe is every equity underlying a stock future', () => {
  const day = dayOf({ date: '2026-10-12' });
  const draft = buildUniverse(day, { builtAt: BUILT });
  assert.deepEqual(draft.members.map((m) => m.symbol), ['SYN&CO', 'SYN-AUTO', 'SYNA']);
  assert.deepEqual(draft.excluded, [{ underlying: 'NIFTY', reason: 'index_future' }, { underlying: 'NIFTYFPI', reason: 'index_future' }, { underlying: 'SYNIDX', reason: 'no_equity_row' }]);
  assert.ok(!draft.members.some((m) => m.symbol === 'SYNA-BE'), 'an equity with no stock future is never a member');
  const syna = draft.members[2];
  assert.equal(syna.nearMonth, 'SYNA26OCTFUT');
  assert.deepEqual(syna.futures.map((f) => [f.tradingsymbol, f.expiry, f.lotSize, f.tick]), [
    ['SYNA26OCTFUT', '2026-10-27', 700, '0.05'], ['SYNA26NOVFUT', '2026-11-23', 700, '0.05'], ['SYNA26DECFUT', '2026-12-29', 700, '0.05']]);
  assert.deepEqual(syna.equity, { id: 'nse-eq-SYNA', tradingsymbol: 'SYNA', instrumentToken: 900001, exchangeToken: 3001, tick: '0.05', lotSize: 1, line: 2 });
  assert.deepEqual([syna.series, syna.name], ['EQ', 'SYNA INDUSTRIES (SYNTHETIC)']);
  assert.deepEqual(draft.counts, {
    nseRows: 5, equityRows: 4, indexRowsSkipped: 1, nfoRows: 12, futureRows: 10, optionRowsSkipped: 2, rejectedRows: 0, futureUnderlyings: 6,
    indexExcluded: 2, noEquityRow: 1, rowRejectedExcluded: 0, configExcluded: 0, members: 3,
  });
  assert.deepEqual(Object.keys(draft), UNIVERSE_FIELDS.filter((f) => f !== 'contentHash'));
  assert.deepEqual(draft.sources.map((s) => [s.exchange, s.file, s.validFor, s.validForBasis]), [['NSE', NSE_FILE, '2026-10-12', 'retrieved-after-0900'], ['NFO', NFO_FILE, '2026-10-12', 'retrieved-after-0900']]);
  assert.equal(draft.assumptions.length, 7);
  assert.match(draft.assumptions[0], /^series EQ is assumed for each member/);
  const odd = buildUniverse(dayOf({ date: '2026-10-12', nfo: withRow(NFO_ROWS, 'SYNA26DECFUT', { tick_size: '0.1' }) }), { builtAt: BUILT });
  assert.equal(odd.assumptions.at(-1), 'SYNA26DECFUT tick 0.1 differs from SYNA tick 0.05');
  const rejectedNov = buildUniverse(dayOf({ date: '2026-10-12', nfo: withRow(NFO_ROWS, 'SYNA26NOVFUT', { lot_size: '0' }) }), { builtAt: BUILT });
  assert.deepEqual(rejectedNov.members.map((m) => m.symbol), ['SYN&CO', 'SYN-AUTO']);
  assert.deepEqual(rejectedNov.excluded.find((e) => e.underlying === 'SYNA'), { underlying: 'SYNA', reason: 'future_row_rejected' });
  assert.deepEqual(rejectedNov.rejected, [{ exchange: 'NFO', line: 3, code: 'bad_quantity', field: 'lot_size' }]);
  assert.equal(rejectedNov.counts.rowRejectedExcluded, 1);
  const rejectedEq = buildUniverse(dayOf({ date: '2026-10-12', nse: withRow(NSE_ROWS, 'SYN&CO', { tick_size: '0' }) }), { builtAt: BUILT });
  assert.deepEqual(rejectedEq.excluded.find((e) => e.underlying === 'SYN&CO'), { underlying: 'SYN&CO', reason: 'equity_row_rejected' });
  const indexOnly = dayOf({ date: '2026-10-12', nfo: NFO_ROWS.filter((r) => r.name === 'NIFTY' || r.segment === 'NFO-OPT') });
  expectContractCode(assert, () => buildUniverse(indexOnly, { builtAt: BUILT }), 'bad_enum', 'an empty universe');
  expectContractCode(assert, () => dayOf({ date: '2026-10-12', nse: csvOf([]), nfo: csvOf([]) }), 'bad_enum', 'empty lists');
  const previous = { date: '2026-10-09', members: Array.from({ length: 30 }, (_, i) => ({ symbol: `OLD${i}` })) };
  expectContractCode(assert, () => buildUniverse(day, { builtAt: BUILT, previous }), 'bad_enum');
  assert.equal(buildUniverse(day, { builtAt: BUILT, previous, acceptChange: true }).members.length, 3);
  const steady = { date: '2026-10-09', members: [...draft.members, ...Array.from({ length: 27 }, (_, i) => ({ symbol: `ZZ${i}` }))] };
  expectContractCode(assert, () => buildUniverse(day, { builtAt: BUILT, previous: steady }), 'bad_enum', '27 removed of 30 is above 10%');
  const ten = { date: '2026-10-09', members: [...draft.members, ...Array.from({ length: 7 }, (_, i) => ({ symbol: `ZZ${i}` }))] };
  expectContractCode(assert, () => buildUniverse(day, { builtAt: BUILT, previous: ten }), 'bad_enum', '7 removed of 10 is above 10%');
  expectContractCode(assert, () => buildUniverse(day, { builtAt: '2026-10-12T20:14:59+05:30' }), 'time_order');
});

test('MASTER-5 a change of exactly 10% of the previous members builds; one more member is refused without --accept-change', () => {
  assert.equal(MAX_MEMBER_CHANGE_PERMILLE, 100);
  // A 30-member day: the three synthetic stocks plus 27 copies of SYNA under new names, each with its own tokens and future.
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const extra = Array.from({ length: 27 }, (_, i) => `STK${letters[Math.floor(i / 26)]}${letters[i % 26]}`);
  const synaEq = NSE_ROWS.find((r) => r.tradingsymbol === 'SYNA');
  const synaFut = NFO_ROWS.find((r) => r.tradingsymbol === 'SYNA26OCTFUT');
  const nse = [...NSE_ROWS, ...extra.map((symbol, i) => ({ ...synaEq, instrument_token: String(910000 + i), exchange_token: String(5000 + i), tradingsymbol: symbol, name: `${symbol} LTD` }))];
  const nfo = [...NFO_ROWS, ...extra.map((symbol, i) => ({ ...synaFut, instrument_token: String(810000 + i), exchange_token: String(6000 + i), tradingsymbol: `${symbol}26OCTFUT`, name: symbol }))];
  const day = dayOf({ date: '2026-10-12', nse, nfo });
  const full = buildUniverse(day, { builtAt: BUILT });
  assert.equal(full.members.length, 30);
  const previous = { date: '2026-10-09', members: full.members.map((m) => ({ symbol: m.symbol })) };
  assert.equal(buildUniverse(day, { builtAt: BUILT, previous, exclude: extra.slice(0, 3) }).members.length, 27, '3 of 30 removed is 10%, allowed');
  expectContractCode(assert, () => buildUniverse(day, { builtAt: BUILT, previous, exclude: extra.slice(0, 4) }), 'bad_enum', '4 of 30 removed is above 10%');
  assert.equal(buildUniverse(day, { builtAt: BUILT, previous, exclude: extra.slice(0, 4), acceptChange: true }).members.length, 26);
});

test('MASTER-6 exclude changes membership and is recorded sorted; include does not exist', () => {
  const day = dayOf({ date: '2026-10-12' });
  const draft = buildUniverse(day, { builtAt: BUILT, exclude: ['SYNA', 'SYN&CO', 'SYNA'] });
  assert.deepEqual(draft.config, { exclude: ['SYN&CO', 'SYNA'] });
  assert.deepEqual(draft.members.map((m) => m.symbol), ['SYN-AUTO']);
  assert.deepEqual(draft.excluded.filter((e) => e.reason === 'config_exclude').map((e) => e.underlying), ['SYN&CO', 'SYNA']);
  assert.equal(draft.counts.configExcluded, 2);
  expectContractCode(assert, () => buildUniverse(day, { builtAt: BUILT, exclude: ['SYNA-BE'] }), 'bad_enum');
  expectContractCode(assert, () => buildUniverse(day, { builtAt: BUILT, exclude: ['NIFTY'] }), 'bad_enum');
  expectContractCode(assert, () => buildUniverse(day, { builtAt: BUILT, include: ['SYNA-BE'] }), 'unknown_field');
});

test('MASTER-7 ticks follow the month rule and never cross a month boundary', () => {
  const oct12 = dayOf({ date: '2026-10-12' });
  const oct20 = dayOf({ date: '2026-10-20' });
  const steady = buildMaster([oct20, oct12]);
  assert.deepEqual(steady.days.map((d) => d.date), ['2026-10-12', '2026-10-20']);
  assert.deepEqual(monthTickSchedule(steady, 'NSE:SYNA', '2026-10-31').map((e) => [e.from, { ...e.tick }]), [['2026-10-01', { minor: 5, scale: 2 }]]);
  const covered = instrumentOn(steady, 'NSE:SYNA', '2026-10-31');
  assert.deepEqual({ ...tickSizeOn(covered, '2026-10-31') }, { minor: 5, scale: 2 });
  assert.deepEqual(covered.sourceRef, { file: 'instruments-NSE-2026-10-20.csv (month rule from 2026-10-01)', row: 2 }, 'the latest list on or before the date');
  assert.equal(lookupOn(steady, 'NSE:SYNA', '2026-10-01').listDate, '2026-10-12', 'before the first list of the month, the earliest list');
  expectContractCode(assert, () => instrumentOn(steady, 'NSE:SYNA', '2026-11-02'), 'snapshot_date', 'no November list');
  const oct30 = dayOf({ date: '2026-10-30', nfo: liveOn(NFO_ROWS, '2026-10-30') });
  const nov02 = dayOf({ date: '2026-11-02', nse: withRow(NSE_ROWS, 'SYNA', { tick_size: '0.10' }), nfo: liveOn(NFO_ROWS, '2026-11-02') });
  const across = buildMaster([oct30, nov02]);
  const nov = instrumentOn(across, 'NSE:SYNA', '2026-11-05');
  assert.deepEqual(nov.tickSchedule.map((e) => [e.from, { ...e.tick }]), [['2026-10-01', { minor: 5, scale: 2 }], ['2026-11-01', { minor: 10, scale: 2 }]]);
  const quote = (exchangeTime) => makeQuote({ id: 'q', instrument: nov, lastPrice: '900.05', exchangeTime, availableAt: exchangeTime, sourceId: 'test', provenance: 'observed' });
  assert.equal(quote('2026-10-30T10:00:00+05:30').lastPrice.minor, 90005, 'a 0.05 price on 30 Oct validates against the October tick');
  assert.throws(() => quote('2026-11-05T10:00:00+05:30'), (e) => e.code === 'tick_misaligned');
  const changed = buildMaster([oct12, dayOf({ date: '2026-10-20', nse: withRow(NSE_ROWS, 'SYNA', { tick_size: '0.10' }) })]);
  expectContractCode(assert, () => instrumentOn(changed, 'NSE:SYNA', '2026-10-15'), 'snapshot_date', 'a mid-month tick change');
  if (SNAPSHOT_DATE_LIVE) {
    assert.throws(() => monthTickSchedule(changed, 'NSE:SYNA', '2026-10-15'), /tick 0.05 on 2026-10-12 but 0.10 on 2026-10-20: tick changed within 2026-10; NSE reviews ticks monthly/);
  }
  assert.equal(instrumentOn(changed, 'NSE:SYN&CO', '2026-10-15').symbol, 'SYN&CO', 'only the stock whose tick changed is refused');
  const sep = dayOf({ date: '2026-09-28' });
  const gap = buildMaster([sep, nov02]);
  const afterGap = instrumentOn(gap, 'NSE:SYNA', '2026-11-05');
  assert.deepEqual(afterGap.tickSchedule.map((e) => e.from), ['2026-11-01'], 'no bridging over a month without a list');
  assert.throws(() => tickSizeOn(afterGap, '2026-09-30'), (e) => e.code === 'tick_schedule');
  const merged = buildMaster([sep, oct12, dayOf({ date: '2026-11-03', nfo: liveOn(NFO_ROWS, '2026-11-03') })]);
  assert.deepEqual(monthTickSchedule(merged, 'NSE:SYNA', '2026-11-03').map((e) => e.from), ['2026-09-01'], 'repeated ticks merge into the oldest entry');
});

test('MASTER-8 contracts, tokens and universes are refused outside their dates', () => {
  const day = dayOf({ date: '2026-10-12' });
  const master = buildMaster([day]);
  expectContractCode(assert, () => lookupOn(master, 'NFO:SYNA26OCTFUT', '2026-10-28'), 'snapshot_date', 'a contract after expiry');
  expectContractCode(assert, () => findFutureKey(master, 'SYNA', '2026-10-27', '2026-10-28'), 'snapshot_date');
  assert.equal(lookupOn(master, 'NFO:SYNA26OCTFUT', '2026-10-27').status, 'found', 'the expiry day itself is covered');
  assert.equal(findFutureKey(master, 'SYNA', '2026-11-23', '2026-10-09'), 'NFO:SYNA26NOVFUT');
  assert.equal(findFutureKey(master, 'SYNA', '2026-10-20', '2026-10-09'), null);
  expectContractCode(assert, () => findFutureKey(master, 'SYNA', '2026-10-27', '2026-09-30'), 'snapshot_date', 'no list covers September');
  assert.deepEqual(lookupOn(master, 'NSE:NOPE', '2026-10-12'), { status: 'absent', month: '2026-10' });
  expectContractCode(assert, () => instrumentOn(master, 'NSE:NOPE', '2026-10-12'), 'bad_enum');
  expectContractCode(assert, () => lookupOn(master, 'BSE:SYNA', '2026-10-12'), 'bad_enum');
  const universe = sealed(day);
  for (const asOf of ['2026-10-12T00:00:00+05:30', '2026-10-12T23:59:59+05:30', '2026-10-12T18:29:59Z', istMs('2026-10-12T12:00:00')]) assertUniverseFor(universe, asOf);
  for (const asOf of ['2026-10-13T09:00:00+05:30', '2026-10-12T18:30:00Z', '2026-10-11T23:59:59+05:30', istMs('2026-10-13T00:00:00')]) {
    expectContractCode(assert, () => tokenIndex(universe, asOf), 'snapshot_date', `tokenIndex at ${asOf}`);
    expectContractCode(assert, () => universeInstruments(universe, master, asOf), 'snapshot_date', `universeInstruments at ${asOf}`);
  }
  const index = tokenIndex(universe, '2026-10-12T21:00:00+05:30');
  assert.equal(index.size, 9);
  assert.deepEqual(index.get(900002), { instrumentToken: 900002, exchange: 'NSE', tradingsymbol: 'SYN&CO', segment: 'EQ', symbol: 'SYN&CO', expiry: null });
  assert.deepEqual(index.get(800006), { instrumentToken: 800006, exchange: 'NFO', tradingsymbol: 'SYN-AUTO26NOVFUT', segment: 'FUT', symbol: 'SYN-AUTO', expiry: '2026-11-23' });
  const all = universeInstruments(universe, master, '2026-10-12T21:00:00+05:30');
  assert.deepEqual([[...all.equities.keys()], [...all.futures.keys()].length, all.refused], [['SYN&CO', 'SYN-AUTO', 'SYNA'], 6, []]);
  const moved = buildMaster([dayOf({ date: '2026-10-12', nse: withRow(NSE_ROWS, 'SYN&CO', { instrument_token: '901002' }) })]);
  const tokenMoved = universeInstruments(universe, moved, '2026-10-12T21:00:00+05:30');
  assert.deepEqual(tokenMoved.refused.map((r) => [r.symbol, r.code]), [['SYN&CO', 'snapshot_date']]);
  assert.match(tokenMoved.refused[0].message, /different instrument token/);
  assert.ok(!tokenMoved.equities.has('SYN&CO') && !tokenMoved.futures.has('SYN&CO26OCTFUT'), 'a refused member adds no instrument');
  assert.deepEqual([...tokenMoved.equities.keys()], ['SYN-AUTO', 'SYNA']);
});

test('MASTER-8 a mid-month tick conflict refuses one member while the others build', { skip: !SNAPSHOT_DATE_LIVE && 'needs INTEGRATE shared edit SE-1 (snapshot_date)' }, () => {
  const day = dayOf({ date: '2026-10-12' });
  const universe = sealed(day);
  const conflicted = buildMaster([day, dayOf({ date: '2026-10-20', nse: withRow(NSE_ROWS, 'SYN-AUTO', { tick_size: '0.5' }) })]);
  const out = universeInstruments(universe, conflicted, '2026-10-12T21:00:00+05:30');
  assert.deepEqual(out.refused.map((r) => [r.symbol, r.code]), [['SYN-AUTO', 'snapshot_date']]);
  assert.deepEqual([...out.equities.keys()], ['SYN&CO', 'SYNA']);
  assert.deepEqual([...out.futures.keys()], ['SYN&CO26OCTFUT', 'SYNA26OCTFUT', 'SYNA26NOVFUT', 'SYNA26DECFUT']);
});

test('MASTER-9 snapshots round-trip and refuse malformed content', () => {
  const snapshot = sealed();
  const parsed = parseUniverse(JSON.stringify(snapshot));
  assert.deepEqual(parsed, snapshot);
  assert.ok(Object.isFrozen(parsed) && Object.isFrozen(parsed.members[2].futures[0]) && Object.isFrozen(parsed.counts));
  assert.deepEqual(Object.keys(parsed), UNIVERSE_FIELDS);
  assert.match(parsed.contentHash, /^[0-9a-f]{64}$/);
  const mutations = [
    ['unknown key', (x) => { x.include = []; }, 'unknown_field'],
    ['unknown nested key', (x) => { x.members[0].equity.isin = 'INE'; }, 'unknown_field'],
    ['missing key', (x) => { delete x.counts; }, 'missing_field'],
    ['missing nested key', (x) => { delete x.members[1].futures[0].lotSize; }, 'missing_field'],
    ['format', (x) => { x.format = 'other'; }, 'bad_enum'],
    ['formatVersion', (x) => { x.formatVersion = 2; }, 'bad_enum'],
    ['rule', (x) => { x.rule = 'fno-stock-futures-2'; }, 'bad_enum'],
    ['id', (x) => { x.id = 'universe-2026-10-13'; }, 'bad_enum'],
    ['date', (x) => { x.date = '2026-02-30'; }, 'bad_date'],
    ['instant', (x) => { x.availableAt = '2026-10-12 20:15'; }, 'bad_timestamp'],
    ['builtAt before availableAt', (x) => { x.builtAt = '2026-10-12T20:00:00+05:30'; }, 'time_order'],
    ['sources order', (x) => { x.sources.reverse(); }, 'bad_enum'],
    ['one source', (x) => { x.sources.pop(); }, 'bad_enum'],
    ['validFor', (x) => { x.sources[1].validFor = '2026-10-11'; }, 'snapshot_date'],
    ['validForBasis', (x) => { x.sources[0].validForBasis = 'guess'; }, 'bad_enum'],
    ['source sha', (x) => { x.sources[0].sha256 = 'ABC'; }, 'bad_enum'],
    ['count not an integer', (x) => { x.counts.nseRows = 1.5; }, 'bad_quantity'],
    ['count negative', (x) => { x.counts.rejectedRows = -1; }, 'bad_quantity'],
    ['member count', (x) => { x.counts.members = 4; }, 'bad_quantity'],
    ['exclusion reason', (x) => { x.excluded[0].reason = 'whim'; }, 'bad_enum'],
    ['rejection code', (x) => { x.rejected.push({ exchange: 'NSE', line: 2, code: 'odd', field: 'tick_size' }); }, 'bad_enum'],
    ['equal neighbours', (x) => { x.members.splice(1, 0, clone(x.members[0])); x.counts.members = 4; }, 'duplicate_key'],
    ['out of order', (x) => { x.members.reverse(); }, 'bad_enum'],
    ['symbol', (x) => { x.members[2].symbol = 'SYNB'; }, 'bad_enum'],
    ['series', (x) => { x.members[2].series = 'BE'; }, 'bad_enum'],
    ['token below 1', (x) => { x.members[0].equity.instrumentToken = 0; }, 'bad_quantity'],
    ['token not safe', (x) => { x.members[0].futures[0].exchangeToken = 2 ** 53; }, 'bad_quantity'],
    ['token repeated', (x) => { x.members[2].futures[1].instrumentToken = x.members[0].equity.instrumentToken; }, 'duplicate_key'],
    ['tick', (x) => { x.members[2].equity.tick = '0.050000001'; }, 'bad_price'],
    ['tick text', (x) => { x.members[2].futures[0].tick = 0.05; }, 'bad_price'],
    ['lotSize', (x) => { x.members[2].futures[0].lotSize = 0; }, 'bad_quantity'],
    ['line', (x) => { x.members[2].equity.line = 0; }, 'bad_quantity'],
    ['no futures', (x) => { x.members[2].futures = []; }, 'bad_enum'],
    ['expiries not ascending', (x) => { x.members[2].futures.reverse(); x.members[2].nearMonth = x.members[2].futures[0].tradingsymbol; }, 'duplicate_key'],
    ['expiry before date', (x) => { x.members[2].futures[0].expiry = '2026-10-09'; }, 'snapshot_date'],
    ['future of another stock', (x) => { x.members[2].futures[0].tradingsymbol = 'SYNB26OCTFUT'; x.members[2].futures[0].id = 'nse-fut-SYNB26OCTFUT'; }, 'bad_enum'],
    ['equity id', (x) => { x.members[2].equity.id = 'eq-SYNA'; }, 'bad_enum'],
    ['future id', (x) => { x.members[2].futures[1].id = 'nse-fut-other'; }, 'bad_enum'],
    ['nearMonth', (x) => { x.members[2].nearMonth = 'SYNA26NOVFUT'; }, 'bad_enum'],
    ['contentHash', (x) => { x.contentHash = 'abc'; }, 'bad_enum'],
  ];
  for (const [name, mutate, code] of mutations) {
    const x = clone(snapshot);
    mutate(x);
    expectContractCode(assert, () => parseUniverse(x), code, name);
  }
  expectContractCode(assert, () => parseUniverse(JSON.stringify(snapshot).replace('{', '{"__proto__":{"x":1},')), 'unknown_field', '__proto__');
  expectContractCode(assert, () => parseUniverse('{not json'), 'bad_type');
  expectContractCode(assert, () => parseUniverse({ ...clone(snapshot), members: [] }), 'bad_quantity', 'an empty member list');
});

test('MASTER-10 the hash ignores retrieval metadata and assumptions; snapshots are written once per content', () => {
  const a = sealed(dayOf({ date: '2026-10-12', retrievedAt: '2026-10-12T20:15:00+05:30' }));
  const b = sealed(dayOf({ date: '2026-10-12', retrievedAt: '2026-10-12T22:00:00+05:30' }), { builtAt: '2026-10-12T22:30:00+05:30' });
  assert.notEqual(a.availableAt, b.availableAt);
  assert.equal(a.contentHash, b.contentHash, 'builtAt, availableAt and retrieval times are outside the hash');
  const relabelled = clone(a);
  relabelled.assumptions = ['another wording'];
  relabelled.sources[0].validForBasis = 'file-name';
  relabelled.sources[0].lastModified = 'Sun, 11 Oct 2026 02:44:35 GMT';
  assert.equal(sha256Hex(canonicalUniverseJson(relabelled)), a.contentHash, 'assumptions and validity metadata are outside the hash');
  const ticked = clone(a);
  ticked.members[2].equity.tick = '0.1';
  assert.notEqual(sha256Hex(canonicalUniverseJson(ticked)), a.contentHash, 'a member tick is inside the hash');
  const relisted = sealed(dayOf({ date: '2026-10-12', nse: withRow(NSE_ROWS, 'SYNA', { tick_size: '0.1' }) }));
  assert.notEqual(relisted.contentHash, a.contentHash);
  const dir = tempDir('universe');
  try {
    const store = join(dir, 'universe');
    const first = writeUniverseSnapshot(a, store);
    assert.equal(first.status, 'written');
    assert.equal(mode(store), 0o700);
    assert.equal(mode(first.file), 0o600);
    assert.equal(writeUniverseSnapshot(a, store).status, 'unchanged');
    assert.equal(writeUniverseSnapshot(sealed(undefined, { builtAt: '2026-10-13T08:00:00+05:30' }), store).status, 'unchanged', 'a rebuild from the same lists keeps the file');
    assert.equal(readUniverseSnapshot('2026-10-12', store).builtAt, BUILT);
    assert.equal(writeUniverseSnapshot(b, store).status, 'metadata-updated', 'the same lists with a new retrieval time');
    assert.deepEqual(readUniverseSnapshot('2026-10-12', store), b);
    const before = readFileSync(first.file, 'utf8');
    expectContractCode(assert, () => writeUniverseSnapshot(sealed(undefined, { exclude: ['SYNA'] }), store), 'duplicate_key');
    assert.equal(readFileSync(first.file, 'utf8'), before, 'a conflicting universe writes nothing');
    assert.equal(readUniverseSnapshot('2026-10-11', store), null);
    writeFileSync(first.file, before.replace('"lotSize": 700', '"lotSize": 701'));
    expectContractCode(assert, () => readUniverseSnapshot('2026-10-12', store), 'bad_enum', 'an edited snapshot');
    assert.throws(() => readUniverseSnapshot('2026-10-12', store), /changed since it was sealed/);
    const tampered = clone(a);
    tampered.members[2].equity.lotSize = 2;
    expectContractCode(assert, () => writeUniverseSnapshot(tampered, store), 'bad_enum', 'a snapshot whose hash does not match is never written');
    writeFileSync(join(store, 'universe-2026-10-09.json'), '{}');
    writeFileSync(join(store, 'universe-2026-13-01.json'), '{}');
    assert.equal(latestUniverseDate(store), '2026-10-12');
    assert.equal(latestUniverseDate(store, { before: '2026-10-12' }), '2026-10-09');
    assert.equal(latestUniverseDate(store, { before: '2026-10-09' }), null);
    assert.equal(latestUniverseDate(join(dir, 'none')), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('MASTER-11 list rows become observed Instruments with month-rule sources', () => {
  const master = buildMaster([dayOf({ date: '2026-10-12' })]);
  const stock = instrumentOn(master, 'NSE:SYN&CO', '2026-10-12');
  assert.equal(instrumentKey(stock), 'NSE:EQ:SYN&CO:EQ');
  assert.deepEqual([stock.id, stock.series, stock.lotSize, stock.provenance, stock.sourceId, stock.availableAt], ['nse-eq-SYN&CO', 'EQ', 1, 'observed', MASTER_SOURCE_ID, '2026-10-12T20:15:00+05:30']);
  assert.match(stock.sourceRef.file, /^instruments-NSE-2026-10-12\.csv \(month rule from 2026-10-01\)$/);
  const future = instrumentOn(master, 'NFO:SYNA26OCTFUT', '2026-10-12');
  assert.equal(instrumentKey(future), 'NSE:FUT:SYNA26OCTFUT:FUTSTK:2026-10-27');
  assert.deepEqual([future.id, future.series, future.lotSize, future.underlying, future.rollConvention], ['nse-fut-SYNA26OCTFUT', 'FUTSTK', 700, 'SYNA', 'single-named-contract']);
  assert.ok(future.sourceRef.file.endsWith('(month rule from 2026-10-01)'));
  assert.deepEqual(future.sourceRef.row, 2);
  const firstOfMonth = buildMaster([dayOf({ date: '2026-10-01' })]);
  assert.deepEqual(instrumentInput(lookupOn(firstOfMonth, 'NSE:SYNA', '2026-10-01')).sourceRef, { file: 'instruments-NSE-2026-10-01.csv', row: 2 }, 'a list dated the 1st needs no month-rule note');
  assert.equal(instrumentInput(lookupOn(master, 'NSE:SYNA', '2026-10-12'), { sourceId: 'probe:kite-instruments' }).sourceId, 'probe:kite-instruments');
  const universe = sealed();
  const identity = universeEquityInstrument(universe, 'SYN&CO');
  assert.equal(instrumentKey(identity), 'NSE:EQ:SYN&CO:EQ');
  assert.equal(memberInstrumentKey(universe.members[0]), instrumentKey(identity));
  assert.deepEqual([identity.tickSchedule.map((e) => e.from), identity.sourceRef.file, identity.availableAt, identity.provenance],
    [['2026-10-01'], 'universe-2026-10-12.json (month rule from 2026-10-01)', '2026-10-12T20:15:00+05:30', 'observed']);
  expectContractCode(assert, () => universeEquityInstrument(universe, 'SYNA-BE'), 'bad_enum');
  const next = sealed(dayOf({ date: '2026-10-13', nse: withRow(NSE_ROWS, 'SYNA', { tick_size: '0.1' }), nfo: withRow(NFO_ROWS, 'SYN&CO26OCTFUT', { lot_size: '350', instrument_token: '801004' }) }), { builtAt: '2026-10-13T21:00:00+05:30' });
  assert.deepEqual(universeChanges(universe, next), {
    added: [], removed: [], tickChanged: [{ key: 'NSE:SYNA', from: '0.05', to: '0.1' }],
    lotChanged: [{ key: 'NFO:SYN&CO26OCTFUT', from: 300, to: 350 }], tokenChanged: [{ key: 'NFO:SYN&CO26OCTFUT' }],
  });
  const fewer = sealed(dayOf({ date: '2026-10-13' }), { builtAt: '2026-10-13T21:00:00+05:30', exclude: ['SYNA'] });
  assert.deepEqual([universeChanges(universe, fewer).removed, universeChanges(fewer, universe).added], [['SYNA'], ['SYNA']]);
});

test('MASTER-12 list files are saved privately, dated, and checked when read', () => {
  const dir = tempDir('lists');
  try {
    const kite = join(dir, 'kite');
    const nse = csvOf(NSE_ROWS);
    const nfo = csvOf(NFO_ROWS);
    const save = (exchange, text, local = '2026-10-12T20:15:00', lastModified = null, where = kite) =>
      writeListFiles({ dir: where, exchange, text, retrievedAt: `${local}+05:30`, lastModified });
    const written = save('NSE', nse);
    assert.deepEqual([written.status, written.validFor, written.basis, written.rows, written.sha256], ['written', '2026-10-12', 'retrieved-after-0900', 5, sha256Hex(nse)]);
    assert.equal(written.file, join(kite, NSE_FILE));
    assert.equal(readFileSync(written.file, 'utf8'), nse);
    assert.deepEqual(JSON.parse(readFileSync(written.metaFile, 'utf8')), {
      format: 'market-xray.kite-list-meta', formatVersion: 1, exchange: 'NSE', file: NSE_FILE, validFor: '2026-10-12', rows: 5, sha256: sha256Hex(nse),
      missingColumns: [], extraColumns: [], retrievedAt: '2026-10-12T20:15:00+05:30', lastModified: null, validForBasis: 'retrieved-after-0900',
    });
    assert.equal(mode(kite), 0o700);
    assert.deepEqual([mode(written.file), mode(written.metaFile)], [0o600, 0o600]);
    assert.equal(save('NSE', nse, '2026-10-12T21:00:00').status, 'unchanged');
    const conflict = save('NSE', csvOf(withRow(NSE_ROWS, 'SYNA', { lot_size: '2' })), '2026-10-12T21:00:00');
    assert.equal(conflict.status, 'conflict');
    assert.equal(readFileSync(written.file, 'utf8'), nse, 'a conflicting list is never written');
    expectContractCode(assert, () => save('NFO', nfo, '2026-10-12T07:00:00', null, join(dir, 'early')), 'snapshot_date');
    assert.equal(existsSync(join(dir, 'early')), false, 'an undatable list writes nothing, not even its folder');
    const lm = save('NFO', nfo, '2026-10-12T10:00:00', 'Sun, 11 Oct 2026 02:44:35 GMT');
    assert.deepEqual([lm.status, lm.validFor, lm.basis], ['written', '2026-10-11', 'last-modified']);
    // A legacy list saved before sidecars, readable by others.
    const legacy = join(dir, 'legacy');
    mkdirSync(legacy, { mode: 0o755 });
    const legacyFile = join(legacy, NFO_FILE);
    writeFileSync(legacyFile, nfo, { mode: 0o644 });
    setMtime(legacyFile, '2026-10-12T20:15:00');
    const added = save('NFO', nfo, '2026-10-12T22:00:00', null, legacy);
    assert.deepEqual([added.status, added.basis], ['meta-added', 'file-name']);
    const meta = JSON.parse(readFileSync(added.metaFile, 'utf8'));
    assert.deepEqual([meta.retrievedAt, meta.lastModified, meta.validForBasis, meta.recheck], [new Date(istMs('2026-10-12T20:15:00')).toISOString(), null, 'file-name', { retrievedAt: '2026-10-12T22:00:00+05:30', lastModified: null }]);
    assert.deepEqual([mode(legacy), mode(legacyFile), mode(added.metaFile)], [0o700, 0o600, 0o600]);
    // readListDay: legacy files are trusted only when saved on their name date at or after 09:00 IST.
    const read = (local) => {
      const d = join(dir, `read-${local.replace(/[:T]/g, '')}`);
      mkdirSync(d);
      for (const [name, text] of [[NSE_FILE, nse], [NFO_FILE, nfo]]) { writeFileSync(join(d, name), text); setMtime(join(d, name), local); }
      return readListDay(d, '2026-10-12');
    };
    const early = read('2026-10-12T07:00:00');
    assert.equal(early.ok, false);
    assert.match(early.problems[0], /instruments-NSE-2026-10-12\.csv has no sidecar and was saved 2026-10-12 07:00 IST, not on 2026-10-12 at or after 09:00 IST/);
    const lateDay = read('2026-10-13T20:15:00');
    assert.equal(lateDay.ok, false);
    assert.match(lateDay.problems[1], /NFO-2026-10-12\.csv has no sidecar and was saved 2026-10-13 20:15 IST/);
    const ok = read('2026-10-12T20:15:00');
    assert.equal(ok.ok, true, JSON.stringify(ok.problems));
    assert.deepEqual([ok.day.date, ok.day.metas.NSE.basis, ok.day.metas.NFO.basis, ok.day.metas.NSE.rows], ['2026-10-12', 'file-name', 'file-name', 5]);
    assert.equal(ok.day.availableAt, new Date(istMs('2026-10-12T20:15:00')).toISOString());
    assert.equal(ok.notes.length, 2);
    // With sidecars: an edited CSV is refused.
    save('NFO', nfo, '2026-10-12T20:16:00');
    const both = readListDay(kite, '2026-10-12');
    assert.equal(both.ok, true, JSON.stringify(both.problems));
    assert.deepEqual([both.day.availableAt, both.day.metas.NFO.basis], ['2026-10-12T20:16:00+05:30', 'retrieved-after-0900']);
    writeFileSync(join(kite, NSE_FILE), `${nse}\n`);
    assert.deepEqual(readListDay(kite, '2026-10-12').problems, [`${NSE_FILE} changed since download`]);
    writeFileSync(join(kite, NSE_FILE), nse);
    assert.deepEqual(listDates(kite), ['2026-10-12'], 'a date needs both lists');
    assert.deepEqual(readListDay(kite, '2026-10-11').problems, [`${NSE_FILE.replace('12', '11')} is missing: run npm run kite:instruments`]);
    // loadMaster reads the date's month and the month before; a bad day is named and skipped.
    const months = join(dir, 'months');
    for (const date of ['2026-08-28', '2026-09-28', '2026-10-12', '2026-11-03']) {
      save('NSE', nse, `${date}T20:00:00`, null, months);
      save('NFO', csvOf(liveOn(NFO_ROWS, date)), `${date}T20:00:00`, null, months);
    }
    writeFileSync(join(months, 'instruments-NSE-2026-10-20.csv'), 'broken');
    writeFileSync(join(months, 'instruments-NFO-2026-10-20.csv'), 'broken');
    setMtime(join(months, 'instruments-NSE-2026-10-20.csv'), '2026-10-20T20:00:00');
    setMtime(join(months, 'instruments-NFO-2026-10-20.csv'), '2026-10-20T20:00:00');
    const loaded = loadMaster(months, '2026-10-25');
    assert.deepEqual(loaded.days, [{ date: '2026-09-28', basis: 'retrieved-after-0900' }, { date: '2026-10-12', basis: 'retrieved-after-0900' }]);
    assert.ok(loaded.problems.some((p) => /instruments-NSE-2026-10-20\.csv: missing column/.test(p)), JSON.stringify(loaded.problems));
    assert.deepEqual(instrumentOn(loaded.master, 'NSE:SYNA', '2026-10-25').tickSchedule.map((e) => e.from), ['2026-09-01']);
    assert.deepEqual(loadMaster(join(dir, 'none'), '2026-10-25').days, []);
    assert.deepEqual(readdirSync(months).filter((f) => f.includes('.tmp-')), [], 'no temporary files are left behind');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('MASTER-13 the kite:universe CLI seals the universe, reports it without tokens and refuses a changed list', () => {
  const dir = tempDir('cli');
  try {
    const kite = join(dir, 'kite');
    const store = join(dir, 'universe');
    const save = (exchange, rows, date = '2026-10-12') => writeListFiles({ dir: kite, exchange, text: csvOf(rows), retrievedAt: `${date}T20:15:00+05:30` });
    const run = (argv = [], nowMs = istMs('2026-10-12T21:00:00')) => {
      const lines = [];
      return { out: universeMain({ argv, print: (l) => lines.push(l), dataDir: kite, universeDir: store, nowMs }), lines };
    };
    const empty = run();
    assert.deepEqual([empty.out.ok, empty.lines], [false, ['No saved instrument lists: run npm run kite:instruments']]);
    save('NSE', NSE_ROWS);
    save('NFO', NFO_ROWS);
    const first = run();
    assert.deepEqual([first.out.ok, first.out.status], [true, 'written']);
    assert.equal(first.out.file, join(store, 'universe-2026-10-12.json'));
    const text = first.lines.join('\n').split(dir).join('<dir>');
    assert.equal(first.lines[0], 'Universe 2026-10-12 · rule fno-stock-futures-1 · 3 stocks');
    assert.ok(first.lines.includes('NSE list instruments-NSE-2026-10-12.csv: 5 rows, 4 kept, 1 skipped, 0 rejected, valid for 2026-10-12 (retrieved-after-0900)'));
    assert.ok(first.lines.includes('Futures underlyings 6'));
    assert.ok(first.lines.includes('  excluded index_future 2: NIFTY, NIFTYFPI'));
    assert.ok(first.lines.includes('  excluded no_equity_row 1: SYNIDX'));
    assert.ok(first.lines.includes('Fewer than 3 contracts: SYN&CO (1), SYN-AUTO (2)'));
    assert.ok(first.lines.includes('Near month 2026-10-27 for 3 stocks'));
    assert.ok(first.lines.includes('WebSocket tokens (equity) 3 of 3,000 · quote keys (equity + near month) 6'));
    assert.ok(first.lines.includes(`Saved ${first.out.file} (written)`));
    assert.ok(first.lines.includes('Assumptions:') && first.lines.some((l) => l.startsWith('  - series EQ is assumed')));
    for (const token of ALL_TOKENS) assert.ok(!text.includes(token), `token ${token} is never printed`);
    const again = run([], istMs('2026-10-12T22:00:00'));
    assert.deepEqual([again.out.ok, again.out.status], [true, 'unchanged']);
    assert.ok(again.lines.includes(`Saved ${first.out.file} (unchanged)`));
    // A list changed in place after sealing: its new sidecar matches, so the universe conflicts.
    const before = readFileSync(first.out.file, 'utf8');
    rmSync(join(kite, 'instruments-NSE-2026-10-12.meta.json'));
    rmSync(join(kite, 'instruments-NSE-2026-10-12.csv'));
    save('NSE', withRow(NSE_ROWS, 'SYNA', { tick_size: '0.1' }));
    if (isPendingCode('duplicate_key')) {
      assert.throws(() => run([], istMs('2026-10-12T23:00:00')), /^TypeError: Unknown error code duplicate_key$/);
    } else {
      const conflict = run([], istMs('2026-10-12T23:00:00'));
      assert.deepEqual([conflict.out.ok, conflict.out.status], [false, 'conflict']);
      assert.match(conflict.lines.join('\n'), /already holds a different universe/);
    }
    assert.equal(readFileSync(first.out.file, 'utf8'), before, 'the sealed file is unchanged');
    // The next day reports its changes against the previous snapshot.
    save('NSE', NSE_ROWS, '2026-10-13');
    save('NFO', withRow(NFO_ROWS, 'SYNA26DECFUT', { lot_size: '725' }), '2026-10-13');
    const next = run([], istMs('2026-10-13T21:00:00'));
    assert.equal(next.out.ok, true, next.lines.join('\n'));
    assert.ok(next.lines.includes('Changes since 2026-10-12: 0 added, 0 removed, 0 tick changes, 1 lot changes, 0 token changes'), next.lines.join('\n'));
    assert.ok(next.lines.includes('  lot NFO:SYNA26DECFUT: 700 -> 725'));
    const shrunk = run(['--date', '2026-10-13', '--exclude', 'SYNA'], istMs('2026-10-13T21:30:00'));
    assert.deepEqual([shrunk.out.ok, shrunk.out.status], [false, 'refused'], 'one of three members removed is above 10%');
    assert.match(shrunk.lines.join('\n'), /--accept-change/);
    const sealedNext = readFileSync(next.out.file, 'utf8');
    if (isPendingCode('duplicate_key')) {
      assert.throws(() => run(['--date', '2026-10-13', '--exclude', 'SYNA', '--accept-change'], istMs('2026-10-13T21:30:00')), /Unknown error code duplicate_key/);
    } else {
      const replaced = run(['--date', '2026-10-13', '--exclude', 'SYNA', '--accept-change'], istMs('2026-10-13T21:30:00'));
      assert.deepEqual([replaced.out.ok, replaced.out.status], [false, 'conflict'], 'a different universe for a sealed date is refused');
    }
    assert.equal(readFileSync(next.out.file, 'utf8'), sealedNext);
    const refused = run(['--date', '2026-10-13', '--exclude', 'NOPE'], istMs('2026-10-13T21:30:00'));
    assert.deepEqual([refused.out.ok, refused.out.status], [false, 'refused']);
    assert.match(refused.lines[0], /NOPE is not a member/);
    const missing = run(['--date', '2026-10-14']);
    assert.deepEqual([missing.out.ok, missing.out.status], [false, 'lists_refused']);
    assert.throws(() => run(['--master', 'x']), /unknown flag --master\nusage: npm run kite:universe/);
    assert.throws(() => run(['--date', '2026-10-32']), /--date 2026-10-32 is not a YYYY-MM-DD date/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('MASTER-14 the MASTER.md field tables equal the code field lists', () => {
  const doc = readDoc('MASTER.md');
  for (const [heading, fields] of [['Universe snapshot fields', UNIVERSE_FIELDS], ['Source fields', SOURCE_FIELDS], ['Count fields', COUNT_FIELDS], ['Member fields', MEMBER_FIELDS], ['Equity fields', EQUITY_FIELDS], ['Future fields', FUTURE_FIELDS]]) {
    const table = tableUnder(doc, heading, 'MASTER.md');
    assert.deepEqual(table.header, ['Field', 'Rule'], heading);
    assert.deepEqual(table.rows.map((r) => exactTick(r.Field)), [...fields], heading);
    assert.ok(table.rows.every((r) => r.Rule.length > 0), `${heading}: every field has a rule`);
  }
});
