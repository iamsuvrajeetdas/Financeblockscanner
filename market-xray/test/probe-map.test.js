// Probe mappers on clearly synthetic rows. These test the mapping rules only;
// they say nothing about whether the provisional column names match real files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import {
  tickUnit, tickPrice, masterExpiry, indexMaster, parseCount, priceText, dealDate, columnReport, COLUMNS,
  fromCmRow, fromFoRows, fromDealRows,
} from '../probe/map.js';
import { run, parseArgs } from '../probe/load.js';
import { evidenceState, evidenceLine, PROPOSED_POLICY, formatLevel, primaryLevel } from '../src/index.js';

const EXPIRY_MS = Date.UTC(2026, 9, 27, 18, 29, 59); // 2026-10-27 23:59:59 IST
const NOV_EXPIRY_MS = Date.UTC(2026, 10, 23, 18, 29, 59); // 2026-11-23 23:59:59 IST
const EQ = { segment: 'NSE_EQ', instrument_type: 'EQ', isin: 'INE000SYN001', trading_symbol: 'SYNSTOCK', tick_size: 0.05, lot_size: 1, name: 'Synthetic Stock Ltd (synthetic)' };
const FUT = { segment: 'NSE_FO', instrument_type: 'FUT', trading_symbol: 'SYNSTOCK26OCTFUT', tick_size: 0.05, lot_size: 1400, expiry: EXPIRY_MS, underlying_symbol: 'SYNSTOCK' };
const MASTER = [EQ, FUT];
const CM = { TradDt: '2026-10-09', TckrSymb: 'SYNSTOCK', SctySrs: 'EQ', ISIN: 'INE000SYN001', LastPric: '689.80', ClsPric: '689.75', TtlTradgVol: '2300000' };
const FO = { TradDt: '2026-10-09', TckrSymb: 'SYNSTOCK', FinInstrmTp: 'STF', XpryDt: '2026-10-27', OpnIntrst: '26516000', TtlTradgVol: '5894000', ClsPric: '690.10' };
const DEAL = { Date: '09-OCT-2026', Symbol: 'SYNSTOCK', 'Security Name': 'Synthetic Stock Ltd', 'Client Name': 'Example Growth Fund (synthetic)',
  'Buy/Sell': 'BUY', 'Quantity Traded': '12,00,000', 'Trade Price / Wght. Avg. Price': '686.44', Remarks: '-' };
const CTX = {
  masterAsOf: '2026-10-10T03:00:00.000Z', cmRetrievedAt: '2026-10-10T04:00:00.000Z', cmFile: 'cm.csv',
  foRetrievedAt: '2026-10-10T04:00:00.000Z', foFile: 'fo.csv', foVolumeUnit: 'shares', foOiUnit: 'shares',
  dealsRetrievedAt: '2026-10-10T04:00:00.000Z', dealsFile: 'bulk.csv', publishedOn: '2026-10-09',
};
const policy = { ...PROPOSED_POLICY, latestSessionDate: '2026-10-09' };
const AS_OF = '2026-10-10T10:00:00+05:30';
const entry = (row, line) => ({ row, line });

test('PROBE-3 small parsers: strict counts and prices, dates, tick units and expiries', () => {
  assert.equal(parseCount('12,00,000'), 1200000);
  assert.equal(parseCount('1,200,000'), 1200000);
  assert.equal(parseCount('2300000'), 2300000);
  for (const bad of ['', '12,34', '1,000,00', '1,23,456,78', '1.5', '-3', 'abc']) assert.equal(parseCount(bad), null, bad);
  assert.equal(priceText('1,234.50'), '1234.50');
  assert.equal(priceText('686.44'), '686.44');
  for (const bad of ['', '686,44', '686.44.99', '1,234.50.7', 'x', '1.']) assert.equal(priceText(bad), null, bad);
  assert.equal(dealDate('09-OCT-2026'), '2026-10-09');
  assert.equal(dealDate('2026-10-09'), '2026-10-09');
  for (const bad of ['31-FEB-2026', '09-XYZ-2026', '9/10/2026']) assert.equal(dealDate(bad), null, bad);
  assert.equal(tickUnit(MASTER).unit, 'rupees');
  assert.equal(tickUnit([{ ...EQ, tick_size: 5 }, { ...FUT, tick_size: 10 }]).unit, 'paise');
  assert.equal(tickUnit([{ ...EQ, tick_size: 5 }, { segment: 'NCD_FO', instrument_type: 'FUT', tick_size: 0.25 }, null]).unit, 'paise', 'other segments and nulls do not decide the unit');
  assert.equal(tickUnit(MASTER, 'paise').unit, 'paise', 'a declared unit wins');
  assert.deepEqual({ ...tickPrice(0.05, 'rupees') }, { minor: 5, scale: 2 });
  assert.deepEqual({ ...tickPrice(5, 'paise') }, { minor: 5, scale: 2 });
  assert.equal(tickPrice(0.001, 'rupees'), null, 'a tick below one paisa is refused');
  assert.deepEqual(masterExpiry(EXPIRY_MS), { date: '2026-10-27' });
  assert.deepEqual(masterExpiry('2026-10-27'), { date: '2026-10-27' });
  assert.match(masterExpiry(1793125799).error, /looks like seconds/);
  assert.deepEqual(columnReport(['TradDt', 'TckrSymb', 'Extra'], COLUMNS.cm).unexpected, ['Extra']);
});

test('PROBE-4 a CM row becomes an observed Instrument and a full-session VolumeContext with no baseline', () => {
  const index = indexMaster(MASTER);
  const out = fromCmRow(CM, 7, index, CTX);
  assert.deepEqual(out.rejected, []);
  const [instrument, context] = out.records;
  assert.deepEqual([instrument.series, instrument.isin], ['EQ', 'INE000SYN001']);
  assert.deepEqual(instrument.tickSchedule.map((t) => t.from), ['2026-10-01']);
  assert.equal(context.sourceRef.row, 7);
  const s = evidenceState(context, { asOf: AS_OF, policy });
  assert.deepEqual([s.state, s.reason.code], ['unavailable', 'baseline_missing']);
  assert.equal(evidenceLine(context, { asOf: AS_OF }), 'Volume unavailable · baseline missing');
  const offGrid = fromCmRow({ ...CM, LastPric: '689.83' }, 7, index, CTX);
  assert.deepEqual([offGrid.records.length, offGrid.rejected[0].code], [0, 'tick_misaligned'], 'an Instrument whose own prices are off its grid does not load');
  assert.equal(fromCmRow({ ...CM, ISIN: 'INE999SYN999' }, 7, index, CTX).rejected[0].code, 'no_master_match');
  assert.equal(fromCmRow({ ...CM, TckrSymb: 'OTHER' }, 7, index, CTX).rejected[0].code, 'master_mismatch');
  assert.equal(fromCmRow({ ...CM, TradDt: '2026-11-02' }, 7, index, CTX).rejected[0].code, 'tick_month', 'a master from another month is refused');
  const badVolume = fromCmRow({ ...CM, TtlTradgVol: 'n/a' }, 7, index, CTX);
  assert.deepEqual([badVolume.records.map((r) => r.kind), badVolume.rejected[0].code], [['Instrument'], 'bad_quantity'], 'a bad volume keeps the valid Instrument');
  assert.equal(fromCmRow(CM, 7, indexMaster([EQ, { ...EQ, tick_size: 0.01 }, FUT]), CTX).rejected[0].code, 'duplicate_master');
  assert.equal(fromCmRow(CM, 7, indexMaster([{ ...EQ, tick_size: '0.05' }, FUT]), CTX).rejected[0].code, 'bad_tick_type');
  const later = fromCmRow(CM, 7, index, { ...CTX, masterAsOf: '2026-10-11T03:00:00.000Z' });
  assert.equal(later.records[1].availableAt, '2026-10-11T03:00:00.000Z', 'a record is never available before the master it was checked against');
});

test('PROBE-5 F&O rows become a named futures Instrument and InstrumentContext, units declared per field', () => {
  const index = indexMaster([EQ, FUT, { ...FUT, trading_symbol: 'SYNSTOCK26NOVFUT', expiry: NOV_EXPIRY_MS }]);
  const stock = fromCmRow(CM, 2, index, CTX).instrument;
  const out = fromFoRows([entry(FO, 3)], index, stock, CTX);
  assert.deepEqual(out.rejected, []);
  const [futures, context] = out.records;
  assert.deepEqual([futures.segment, futures.series, futures.expiry, futures.lotSize, futures.underlying], ['FUT', 'STF', '2026-10-27', 1400, 'SYNSTOCK']);
  assert.deepEqual([context.volume.unit, context.volume.value, context.openInterest.value, context.observedAt], ['shares', 5894000, 26516000, '2026-10-09T15:40:00+05:30']);
  assert.ok(out.assumptions.some((a) => a.includes('volume 5894000 is a multiple of lot size 1400') && a.includes('consistent with')));
  assert.ok(out.assumptions.some((a) => a.includes('series set to the F&O bhavcopy FinInstrmTp')));
  const contradicted = fromFoRows([entry(FO, 3)], index, stock, { ...CTX, foOiUnit: 'contracts' });
  assert.ok(contradicted.assumptions.some((a) => a.includes('open interest') && a.includes('CONTRADICTS')), 'a declared unit the lot evidence contradicts is flagged per field');
  const fallback = fromFoRows([entry({ ...FO, XpryDt: '' }, 3), entry({ ...FO, XpryDt: '2026-10-20' }, 4), entry({ ...FO, XpryDt: '2026-11-23' }, 5)], index, stock, CTX);
  assert.equal(fallback.records[0].expiry, '2026-11-23', 'later expiries are tried after a miss');
  assert.deepEqual(fallback.rejected.map((r) => r.code), ['bad_date', 'no_master_match']);
  assert.equal(fromFoRows([entry({ ...FO, ClsPric: '690.13' }, 3)], index, stock, CTX).rejected[0].code, 'tick_misaligned', 'the futures tick is checked against its own price');
  assert.equal(fromFoRows([entry({ ...FO, FinInstrmTp: 'IDF' }, 3)], index, stock, CTX).rejected[0].code, 'not_found');
});

test('PROBE-6 deal rows keep their file line and become ambiguous-price, end-of-day, unlinkable reported activity', () => {
  const index = indexMaster(MASTER);
  const stock = fromCmRow(CM, 2, index, CTX).instrument;
  const entries = [entry(DEAL, 4), entry({ ...DEAL, 'Buy/Sell': 'hold' }, 6), entry({ ...DEAL, Date: 'yesterday' }, 7), entry({ ...DEAL, Symbol: 'OTHER' }, 8),
    entry({ ...DEAL, Remarks: 'Derived bulk', 'Buy/Sell': 'sell' }, 9), entry({ ...DEAL, 'Quantity Traded': '12,34' }, 10), entry({ ...DEAL, 'Trade Price / Wght. Avg. Price': '686,44' }, 11)];
  const out = fromDealRows(entries, 'bulk', new Map([['SYNSTOCK', stock]]), CTX);
  assert.equal(out.records.length, 2);
  const r = out.records[0];
  assert.deepEqual([r.id, r.sourceRef.row], ['nse-bulk-2026-10-09-4', 4], 'ids and references use the physical file line');
  assert.deepEqual([r.priceSemantics, r.publicationTimeBasis, r.publishedAt, r.correctionsLinkable, r.sourceEventIdBasis, r.classification.value],
    ['ambiguous', 'inferred_end_of_day', '2026-10-09T23:59:59+05:30', false, 'derived', 'unknown']);
  assert.match(r.sourceEventId, /:4:/);
  assert.equal(formatLevel(primaryLevel(r)), '₹686.44 trade or weighted average');
  assert.deepEqual(out.rejected.map((x) => [x.code, x.label]), [['bad_side', 'bulk line 6'], ['bad_date', 'bulk line 7'], ['no_instrument', 'bulk line 8'], ['bad_quantity', 'bulk line 10'], ['bad_price', 'bulk line 11']]);
  assert.ok(out.assumptions.some((a) => a.includes('Remarks "Derived bulk" left unmapped')));
  assert.ok(out.assumptions.some((a) => a.includes('Quantity Traded recorded as cash-market shares')));
  assert.equal(fromDealRows(entries, 'bulk', new Map([['SYNSTOCK', stock]]), { ...CTX, publishedOn: undefined }).rejected[0].code, 'published_on_required');
});

test('PROBE-7 the loader validates flags, checks columns, then loads and reports end to end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mx-probe-'));
  try {
    const csv = (rows) => [Object.keys(rows[0]).join(','), ...rows.map((r) => Object.values(r).map((v) => (String(v).includes(',') ? `"${v}"` : v)).join(','))].join('\n');
    const files = { master: join(dir, 'NSE.json.gz'), cm: join(dir, 'cm.csv'), fo: join(dir, 'fo.csv'), deals: join(dir, 'bulk.csv') };
    writeFileSync(files.master, gzipSync(JSON.stringify(MASTER)));
    writeFileSync(files.cm, csv([{ ...CM, TckrSymb: 'OTHERA', ISIN: 'INE000SYN009' }, CM]));
    writeFileSync(files.fo, csv([FO]));
    writeFileSync(files.deals, csv([{ ...DEAL, Symbol: 'OTHERA' }, { ...DEAL, Symbol: 'OTHERB' }, DEAL]));
    const stamp = new Date(Date.UTC(2026, 9, 10, 4, 0, 0));
    for (const f of Object.values(files)) utimesSync(f, stamp, stamp);
    const base = ['--master', files.master, '--cm', files.cm, '--symbol', 'SYNSTOCK'];
    const lines = [];
    const result = run([...base, '--fo', files.fo, '--fo-volume-unit', 'shares', '--fo-oi-unit', 'shares', '--deals', files.deals, '--published-on', '2026-10-09'], (l) => lines.push(l));
    assert.equal(result.ok, true);
    assert.deepEqual(result.records.map((r) => r.kind), ['Instrument', 'VolumeContext', 'Instrument', 'InstrumentContext', 'InstitutionalActivity']);
    assert.equal(result.records[1].sourceRef.row, 3, 'the CM reference is the physical line');
    assert.equal(result.records[4].sourceRef.row, 4, 'the deal reference is its line in the unfiltered file');
    assert.deepEqual(result.rejected, []);
    assert.ok(lines.some((l) => l.startsWith('bulk deals header: ')), 'every header is printed');
    assert.ok(result.assumptions.some((a) => a.includes('modification time')), 'file times are stated as assumptions');
    const declared = run([...base, '--retrieved-at', '2026-10-10T09:00:00+05:30', '--master-retrieved-at', '2026-10-10T08:00:00+05:30'], () => {});
    assert.equal(declared.records[1].availableAt, '2026-10-10T09:00:00+05:30');
    writeFileSync(files.cm, 'TradDt,Symbol\n2026-10-09,SYNSTOCK\n');
    const bad = [];
    assert.equal(run(base, (l) => bad.push(l)).ok, false);
    assert.ok(bad.some((l) => l.includes('missing column(s) "TckrSymb"')));
    writeFileSync(files.cm, csv([{ ...CM, SctySrs: 'BE' }]));
    const skipped = run([...base, '--deals', files.deals, '--published-on', '2026-10-09'], () => {});
    assert.deepEqual(skipped.rejected.map((r) => r.code), ['not_found', 'skipped'], 'files that cannot be evaluated are reported, not dropped');
    writeFileSync(files.cm, 'a,b\n1,2,3\n');
    assert.throws(() => run(base, () => {}), /--cm .*cm\.csv: CSV line 2 has 3 cells/);
    writeFileSync(files.master, JSON.stringify(MASTER));
    writeFileSync(files.cm, csv([CM]));
    assert.equal(run(base, () => {}).ok, true, 'gzip is detected by content, not by the file name');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const ok = ['--master', 'm', '--cm', 'c', '--symbol', 'S'];
  assert.throws(() => parseArgs([...ok, '--fo', 'f']), /--fo-volume-unit shares\|contracts is required/);
  assert.throws(() => parseArgs([...ok, '--fo-volume-unit', 'shares']), /need --fo/);
  assert.throws(() => parseArgs([...ok, '--deal', 'x']), /unknown flag --deal/);
  assert.throws(() => parseArgs([...ok, '--symbol', 'T']), /--symbol given twice/);
  assert.throws(() => parseArgs([...ok, '--deals', 'd']), /--published-on YYYY-MM-DD is required/);
  assert.throws(() => parseArgs([...ok, '--deals', 'd', '--published-on', '2026-10-9']), /--published-on 2026-10-9 is not a YYYY-MM-DD date/);
  assert.throws(() => parseArgs([...ok, '--as-of', '2026-10-10']), /--as-of 2026-10-10 is not an ISO instant/);
  assert.throws(() => parseArgs(['--master', 'm']), /--cm is required/);
});
