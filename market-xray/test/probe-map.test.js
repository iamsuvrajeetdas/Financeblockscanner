// Probe mappers on clearly synthetic rows, with instruments from synthetic Kite lists.
// These test the mapping rules only; they say nothing about whether the provisional
// bhavcopy and deal column names match real files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { parseCount, priceText, dealDate, columnReport, COLUMNS, SOURCES, fromCmRow, fromFoRows, fromDealRows } from '../probe/map.js';
import * as probeMap from '../probe/map.js';
import { run, parseArgs } from '../probe/load.js';
import { evidenceState, evidenceLine, PROPOSED_POLICY, formatLevel, primaryLevel } from '../src/index.js';
import { buildMaster } from '../adapters/kite/master.js';
import { writeListFiles } from '../adapters/kite/files.js';
import { NSE_ROWS, NFO_ROWS, csvOf, dayOf, isPendingCode } from './_support/kite-lists.js';

const LIST_AT = '2026-10-12T20:15:00+05:30';
const MASTER = buildMaster([dayOf({ date: '2026-10-12', retrievedAt: LIST_AT })]);
const CM = { TradDt: '2026-10-09', FinInstrmId: '99001', TckrSymb: 'SYNA', SctySrs: 'EQ', ISIN: 'INE000SYN001', OpnPric: '684.00', HghPric: '692.00', LwPric: '681.50', LastPric: '689.80', ClsPric: '689.75', PrvsClsgPric: '683.20', TtlTradgVol: '2300000' };
const FO = { TradDt: '2026-10-09', FinInstrmId: '99002', TckrSymb: 'SYNA', FinInstrmTp: 'STF', XpryDt: '2026-10-27', FinInstrmNm: 'SYNA26OCTFUT', OpnPric: '685.00', HghPric: '692.50', LwPric: '682.00', OpnIntrst: '2651600', TtlTradgVol: '589400', ClsPric: '690.10', PrvsClsgPric: '683.90', NewBrdLotQty: '500' };
const DEAL = { Date: '09-OCT-2026', Symbol: 'SYNA', 'Security Name': 'Syna Industries', 'Client Name': 'Example Growth Fund (synthetic)',
  'Buy/Sell': 'BUY', 'Quantity Traded': '12,00,000', 'Trade Price / Wght. Avg. Price': '686.44', Remarks: '-' };
const CTX = {
  cmRetrievedAt: '2026-10-10T04:00:00.000Z', cmFile: 'cm.csv',
  foRetrievedAt: '2026-10-10T04:00:00.000Z', foFile: 'fo.csv', foVolumeUnit: 'shares', foOiUnit: 'shares',
  masterAsOf: '2026-10-10T03:00:00.000Z', dealsRetrievedAt: '2026-10-10T04:00:00.000Z', dealsFile: 'bulk.csv', publishedOn: '2026-10-09',
};
const policy = { ...PROPOSED_POLICY, latestSessionDate: '2026-10-09' };
const AS_OF = '2026-10-13T10:00:00+05:30';
const entry = (row, line) => ({ row, line });
/** The code a snapshot_date refusal carries: the ContractError code, or the probe_error wrapper while the code is pending (D02). */
const snapshotRejected = (rejection) => {
  if (isPendingCode('snapshot_date')) {
    assert.deepEqual([rejection.code, rejection.message], ['probe_error', 'Unknown error code snapshot_date']);
  } else {
    assert.equal(rejection.code, 'snapshot_date');
  }
};

test('PROBE-3 small parsers: strict counts and prices, dates, and the column report', () => {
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
  assert.deepEqual(columnReport(['TradDt', 'TckrSymb', 'Extra'], COLUMNS.cm).unexpected, ['Extra']);
});

test('PROBE-4 a CM row joins the Kite master by symbol and becomes an Instrument and a full-session VolumeContext', () => {
  for (const gone of ['MASTER_FIELDS', 'tickUnit', 'tickPrice', 'masterExpiry', 'indexMaster', 'tickScheduleFor']) assert.equal(gone in probeMap, false, `${gone} is gone: the Kite list is the master`);
  assert.equal(SOURCES.master, 'probe:kite-instruments');
  const out = fromCmRow(CM, 7, MASTER, CTX);
  assert.deepEqual(out.rejected, []);
  const [instrument, context] = out.records;
  assert.deepEqual([instrument.id, instrument.series, instrument.isin, instrument.lotSize, instrument.sourceId], ['nse-eq-SYNA', 'EQ', 'INE000SYN001', 1, 'probe:kite-instruments']);
  assert.deepEqual(instrument.tickSchedule.map((t) => t.from), ['2026-10-01']);
  assert.equal(instrument.sourceRef.file, 'instruments-NSE-2026-10-12.csv (month rule from 2026-10-01)');
  assert.equal(context.sourceRef.row, 7);
  assert.equal(context.availableAt, LIST_AT, 'a record is never available before the list it was checked against');
  assert.equal(fromCmRow(CM, 7, MASTER, { ...CTX, cmRetrievedAt: '2026-10-13T04:00:00.000Z' }).records[1].availableAt, '2026-10-13T04:00:00.000Z', 'the later time wins');
  const s = evidenceState(context, { asOf: AS_OF, policy });
  assert.deepEqual([s.state, s.reason.code], ['unavailable', 'baseline_missing']);
  assert.equal(evidenceLine(context, { asOf: AS_OF }), 'Volume unavailable · baseline missing');
  const offLast = fromCmRow({ ...CM, LastPric: '689.83' }, 7, MASTER, CTX);
  assert.deepEqual([offLast.records.length, offLast.rejected[0].code], [0, 'tick_misaligned'], 'an off-grid last price blocks the row');
  const offClose = fromCmRow({ ...CM, ClsPric: '689.83' }, 7, MASTER, CTX);
  assert.deepEqual([offClose.records.map((r) => r.kind), offClose.rejected], [['Instrument', 'VolumeContext'], []], 'an off-grid close is only noted');
  assert.ok(offClose.assumptions.some((a) => a.includes('ClsPric 689.83 failed the tick check (tick_misaligned)')));
  assert.equal(fromCmRow({ ...CM, TckrSymb: 'OTHER' }, 7, MASTER, CTX).rejected[0].code, 'no_master_match');
  const september = fromCmRow({ ...CM, TradDt: '2026-09-30' }, 7, MASTER, CTX);
  assert.equal(september.records.length, 0);
  snapshotRejected(september.rejected[0]);
  const be = fromCmRow({ ...CM, SctySrs: 'BE' }, 7, MASTER, CTX);
  assert.deepEqual([be.records.length, be.rejected[0].code, be.rejected[0].message], [0, 'skipped', 'series BE is not EQ; the Kite list names other series with a suffix']);
  assert.equal(fromCmRow({ ...CM, TradDt: '09-10-2026' }, 7, MASTER, CTX).rejected[0].code, 'bad_date');
  const badVolume = fromCmRow({ ...CM, TtlTradgVol: 'n/a' }, 7, MASTER, CTX);
  assert.deepEqual([badVolume.records.map((r) => r.kind), badVolume.rejected[0].code], [['Instrument'], 'bad_quantity'], 'a bad volume keeps the valid Instrument');
  const amp = fromCmRow({ ...CM, TckrSymb: 'SYN&CO', LastPric: '1200.10', ClsPric: '1200.20' }, 2, MASTER, CTX);
  assert.deepEqual([amp.records[0].id, amp.records[0].tickSchedule[0].tick], ['nse-eq-SYN&CO', { minor: 1, scale: 1 }]);
});

test('PROBE-5 F&O rows become a FUTSTK Instrument with the list lot and an InstrumentContext, units declared per field', () => {
  const stock = fromCmRow(CM, 2, MASTER, CTX).instrument;
  const out = fromFoRows([entry(FO, 3)], MASTER, stock, CTX);
  assert.deepEqual(out.rejected, []);
  const [futures, context] = out.records;
  assert.deepEqual([futures.segment, futures.series, futures.symbol, futures.expiry, futures.lotSize, futures.underlying, futures.sourceId],
    ['FUT', 'FUTSTK', 'SYNA26OCTFUT', '2026-10-27', 700, 'SYNA', 'probe:kite-instruments']);
  assert.deepEqual([context.volume.unit, context.volume.value, context.openInterest.value, context.observedAt, context.availableAt],
    ['shares', 589400, 2651600, '2026-10-09T15:40:00+05:30', LIST_AT]);
  assert.ok(out.assumptions.some((a) => a.includes('volume 589400 is a multiple of lot size 700') && a.includes('consistent with')));
  assert.ok(out.assumptions.some((a) => a.includes('futures series FUTSTK is a Market X-Ray label')));
  const contradicted = fromFoRows([entry(FO, 3)], MASTER, stock, { ...CTX, foOiUnit: 'contracts' });
  assert.ok(contradicted.assumptions.some((a) => a.includes('open interest') && a.includes('CONTRADICTS')), 'a declared unit the lot evidence contradicts is flagged per field');
  const fallback = fromFoRows([entry({ ...FO, XpryDt: '' }, 3), entry({ ...FO, XpryDt: '2026-10-20' }, 4), entry({ ...FO, XpryDt: '2026-11-23' }, 5)], MASTER, stock, CTX);
  assert.equal(fallback.records[0].symbol, 'SYNA26NOVFUT', 'a first-expiry miss falls through to the next expiry');
  assert.deepEqual(fallback.rejected.map((r) => r.code), ['bad_date', 'no_master_match']);
  const uncovered = fromFoRows([entry({ ...FO, TradDt: '2026-09-30' }, 3), entry({ ...FO, TradDt: '2026-09-30', XpryDt: '2026-11-23' }, 4)], MASTER, stock, CTX);
  assert.equal(uncovered.records.length, 0);
  assert.equal(uncovered.rejected.length, 1, 'a list that does not cover the trade date stops the loop');
  snapshotRejected(uncovered.rejected[0]);
  assert.equal(fromFoRows([entry({ ...FO, ClsPric: '690.13' }, 3)], MASTER, stock, CTX).rejected[0].code, 'tick_misaligned', 'the futures tick is checked against its own price');
  assert.equal(fromFoRows([entry({ ...FO, FinInstrmTp: 'IDF' }, 3)], MASTER, stock, CTX).rejected[0].code, 'not_found');
});

test('PROBE-6 deal rows keep their file line and become ambiguous-price, end-of-day, unlinkable reported activity', () => {
  const stock = fromCmRow(CM, 2, MASTER, CTX).instrument;
  const entries = [entry(DEAL, 4), entry({ ...DEAL, 'Buy/Sell': 'hold' }, 6), entry({ ...DEAL, Date: 'yesterday' }, 7), entry({ ...DEAL, Symbol: 'OTHER' }, 8),
    entry({ ...DEAL, Remarks: 'Derived bulk', 'Buy/Sell': 'sell' }, 9), entry({ ...DEAL, 'Quantity Traded': '12,34' }, 10), entry({ ...DEAL, 'Trade Price / Wght. Avg. Price': '686,44' }, 11)];
  const out = fromDealRows(entries, 'bulk', new Map([['SYNA', stock]]), CTX);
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
  assert.equal(fromDealRows(entries, 'bulk', new Map([['SYNA', stock]]), { ...CTX, publishedOn: undefined }).rejected[0].code, 'published_on_required');
});

test('PROBE-7 the loader reads the Kite lists from --kite-dir, checks columns, then loads and reports end to end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mx-probe-'));
  try {
    const csv = (rows) => [Object.keys(rows[0]).join(','), ...rows.map((r) => Object.values(r).map((v) => (String(v).includes(',') ? `"${v}"` : v)).join(','))].join('\n');
    const kiteDir = join(dir, 'kite');
    for (const [exchange, rows] of [['NSE', NSE_ROWS], ['NFO', NFO_ROWS]]) writeListFiles({ dir: kiteDir, exchange, text: csvOf(rows), retrievedAt: LIST_AT });
    const files = { cm: join(dir, 'cm.csv'), fo: join(dir, 'fo.csv'), deals: join(dir, 'bulk.csv') };
    writeFileSync(files.cm, csv([{ ...CM, TckrSymb: 'OTHERA', ISIN: 'INE000SYN009' }, CM]));
    writeFileSync(files.fo, csv([FO]));
    writeFileSync(files.deals, csv([{ ...DEAL, Symbol: 'OTHERA' }, { ...DEAL, Symbol: 'OTHERB' }, DEAL]));
    const stamp = new Date(Date.UTC(2026, 9, 10, 4, 0, 0));
    for (const f of Object.values(files)) utimesSync(f, stamp, stamp);
    const base = ['--kite-dir', kiteDir, '--cm', files.cm, '--symbol', 'SYNA'];
    const lines = [];
    const result = run([...base, '--fo', files.fo, '--fo-volume-unit', 'shares', '--fo-oi-unit', 'shares', '--deals', files.deals, '--published-on', '2026-10-09'], (l) => lines.push(l));
    assert.equal(result.ok, true, lines.join('\n'));
    assert.deepEqual(result.records.map((r) => r.kind), ['Instrument', 'VolumeContext', 'Instrument', 'InstrumentContext', 'InstitutionalActivity']);
    assert.ok(lines.includes('Kite list instruments-NSE-2026-10-12.csv + instruments-NFO-2026-10-12.csv valid for 2026-10-12 (retrieved-after-0900)'), lines.join('\n'));
    assert.equal(result.records[1].sourceRef.row, 3, 'the CM reference is the physical line');
    assert.equal(result.records[4].sourceRef.row, 4, 'the deal reference is its line in the unfiltered file');
    assert.deepEqual(result.records.map((r) => r.availableAt), [LIST_AT, LIST_AT, LIST_AT, LIST_AT, LIST_AT], 'every record waits for the list it was checked against');
    assert.deepEqual(result.rejected, []);
    assert.ok(lines.some((l) => l.startsWith('bulk deals header: ')), 'every header is printed');
    assert.ok(result.assumptions.some((a) => a.includes('modification time')), 'file times are stated as assumptions');
    const declared = run([...base, '--retrieved-at', '2026-10-13T09:00:00+05:30'], () => {});
    assert.equal(declared.records[1].availableAt, '2026-10-13T09:00:00+05:30');
    writeFileSync(files.cm, 'TradDt,Symbol\n2026-10-09,SYNA\n');
    const bad = [];
    assert.equal(run(base, (l) => bad.push(l)).ok, false);
    assert.ok(bad.some((l) => l.includes('missing column(s) ') && l.includes('"TckrSymb"')));
    writeFileSync(files.cm, csv([{ ...CM, SctySrs: 'BE' }]));
    const skipped = run([...base, '--deals', files.deals, '--published-on', '2026-10-09'], () => {});
    assert.deepEqual(skipped.rejected.map((r) => r.code), ['not_found', 'skipped'], 'files that cannot be evaluated are reported, not dropped');
    writeFileSync(files.cm, 'a,b\n1,2,3\n');
    assert.throws(() => run(base, () => {}), /--cm .*cm\.csv: CSV line 2 has 3 cells/);
    writeFileSync(`${files.cm}.gz`, gzipSync(csv([CM])));
    assert.equal(run(['--kite-dir', kiteDir, '--cm', `${files.cm}.gz`, '--symbol', 'SYNA'], () => {}).ok, true, 'gzip is detected by content');
    writeFileSync(files.cm, csv([{ ...CM, TradDt: '2026-09-30' }]));
    const uncovered = [];
    const september = run(base, (l) => uncovered.push(l));
    assert.equal(september.ok, false);
    assert.ok(uncovered.includes('MASTER CHECK FAILED: no Kite list covers 2026-09'));
    const broken = join(dir, 'broken');
    writeListFiles({ dir: broken, exchange: 'NSE', text: csvOf([...NSE_ROWS, { ...NSE_ROWS[1], tradingsymbol: 'OTHER', instrument_token: '900001' }]), retrievedAt: LIST_AT });
    writeListFiles({ dir: broken, exchange: 'NFO', text: csvOf(NFO_ROWS), retrievedAt: LIST_AT });
    writeFileSync(files.cm, csv([CM]));
    const failed = [];
    const dup = run(['--kite-dir', broken, '--cm', files.cm, '--symbol', 'SYNA'], (l) => failed.push(l));
    assert.equal(dup.ok, false);
    assert.ok(failed.some((l) => l.startsWith('MASTER CHECK FAILED: ') && l.includes('share one instrument_token')), failed.join('\n'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const ok = ['--kite-dir', 'k', '--cm', 'c', '--symbol', 'S'];
  assert.throws(() => parseArgs([...ok, '--master', 'm']), /unknown flag --master/);
  assert.throws(() => parseArgs([...ok, '--tick-unit', 'rupees']), /unknown flag --tick-unit/);
  assert.throws(() => parseArgs([...ok, '--master-retrieved-at', '2026-10-10T08:00:00+05:30']), /unknown flag --master-retrieved-at/);
  assert.throws(() => parseArgs(['--cm', 'c', '--symbol', 'S']), /--kite-dir is required/);
  assert.throws(() => parseArgs([...ok, '--fo', 'f']), /--fo-volume-unit shares\|contracts is required/);
  assert.throws(() => parseArgs([...ok, '--fo-volume-unit', 'shares']), /need --fo/);
  assert.throws(() => parseArgs([...ok, '--deal', 'x']), /unknown flag --deal/);
  assert.throws(() => parseArgs([...ok, '--symbol', 'T']), /--symbol given twice/);
  assert.throws(() => parseArgs([...ok, '--deals', 'd']), /--published-on YYYY-MM-DD is required/);
  assert.throws(() => parseArgs([...ok, '--deals', 'd', '--published-on', '2026-10-9']), /--published-on 2026-10-9 is not a YYYY-MM-DD date/);
  assert.throws(() => parseArgs([...ok, '--as-of', '2026-10-10']), /--as-of 2026-10-10 is not an ISO instant/);
  assert.throws(() => parseArgs(['--kite-dir', 'k']), /--cm is required/);
});
