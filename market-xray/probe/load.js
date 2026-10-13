#!/usr/bin/env node
// Slice 1b probe loader. Reads source files you downloaded yourself (paths passed
// as arguments), maps rows into slice 1 records with probe/map.js, and prints every
// header, what loaded, what was rejected and why, and every assumption made,
// including where each availability time came from. It writes nothing.
import { readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { parseCsv } from './csv.js';
import { COLUMNS, columnReport, fromCmRow, fromFoRows, fromDealRows } from './map.js';
import { loadMaster } from '../adapters/kite/files.js';
import { buildMaster } from '../adapters/kite/master.js';
import { evidenceLabel, evidenceLine, displayStatus, isKnownAsOf, PROPOSED_POLICY, parseInstant, parseDate, istDate } from '../src/index.js';

const USAGE = [
  'usage: node probe/load.js --kite-dir <data/kite> --cm <cm.csv> --symbol <SYMBOL>',
  '  [--fo <fo.csv> --fo-volume-unit shares|contracts --fo-oi-unit shares|contracts]',
  '  [--deals <bulk.csv>] [--block <block.csv>] --published-on YYYY-MM-DD (required with deal files)',
  '  [--retrieved-at <ISO instant>] [--as-of <ISO instant>]',
].join('\n');

const FLAGS = new Set(['kite-dir', 'cm', 'symbol', 'fo', 'fo-volume-unit', 'fo-oi-unit', 'deals', 'block', 'published-on', 'retrieved-at', 'as-of']);
const UNITS = ['shares', 'contracts'];

const fail = (message) => new Error(`${message}\n${USAGE}`);

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) throw fail(`unexpected argument ${key}`);
    const name = key.slice(2);
    if (!FLAGS.has(name)) throw fail(`unknown flag ${key}`);
    if (name in out) throw fail(`${key} given twice`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw fail(`missing value for ${key}`);
    out[name] = value;
    i += 1;
  }
  for (const required of ['kite-dir', 'cm', 'symbol']) if (!out[required]) throw fail(`--${required} is required`);
  if (out.fo) {
    for (const f of ['fo-volume-unit', 'fo-oi-unit']) if (!UNITS.includes(out[f])) throw fail(`--${f} shares|contracts is required with --fo: the unit is undocumented`);
  } else if (out['fo-volume-unit'] || out['fo-oi-unit']) {
    throw fail('--fo-volume-unit and --fo-oi-unit need --fo');
  }
  if ((out.deals || out.block) && !out['published-on']) throw fail('--published-on YYYY-MM-DD is required with deal files: the publication date is not in the file');
  try { if (out['published-on']) parseDate(out['published-on']); } catch { throw fail(`--published-on ${out['published-on']} is not a YYYY-MM-DD date`); }
  for (const f of ['retrieved-at', 'as-of']) {
    try { if (out[f]) parseInstant(out[f]); } catch { throw fail(`--${f} ${out[f]} is not an ISO instant with offset, e.g. 2026-10-10T18:30:00+05:30`); }
  }
  return out;
}

/** Read a file as text, gunzipping when the bytes start with the gzip magic number; errors name the flag and path. */
function readText(flag, path) {
  try {
    const bytes = readFileSync(path);
    const gz = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    return (gz ? gunzipSync(bytes) : bytes).toString('utf8');
  } catch (error) {
    throw new Error(`--${flag} ${path}: ${error.message}`);
  }
}

function readCsv(flag, path) {
  try { return parseCsv(readText(flag, path)); } catch (error) {
    throw new Error(error.message.startsWith(`--${flag}`) ? error.message : `--${flag} ${path}: ${error.message}`);
  }
}

/** Where a file's availability time comes from: a declared instant, else its modification time (stated as an assumption). */
function timeOf(path, declared, label, assumptions) {
  if (declared) {
    assumptions.push(`file time for ${label} ${basename(path)} = ${declared}, as declared on the command line`);
    return declared;
  }
  const mtime = statSync(path).mtime.toISOString();
  assumptions.push(`file time for ${label} ${basename(path)} = its modification time ${mtime}, not an observed retrieval time (unzip tools keep the archive's time; pass --retrieved-at to declare it)`);
  return mtime;
}

export function run(argv, print = console.log) {
  const args = parseArgs(argv);
  const problems = [];
  const assumptions = [];
  const files = [['cm', 'CM bhavcopy', COLUMNS.cm], ['fo', 'F&O bhavcopy', COLUMNS.fo], ['deals', 'bulk deals', COLUMNS.deals], ['block', 'block deals', COLUMNS.deals]];
  const tables = {};
  for (const [flag, name, spec] of files) {
    if (!args[flag]) continue;
    const table = readCsv(flag, args[flag]);
    const report = columnReport(table.header, spec);
    print(`${name} header: ${JSON.stringify(table.header)}`);
    if (report.missing.length > 0) problems.push(`${name}: missing column(s) ${report.missing.map((c) => JSON.stringify(c)).join(', ')}`);
    if (report.missingKnown.length > 0) print(`  note: expected but optional column(s) absent: ${report.missingKnown.map((c) => JSON.stringify(c)).join(', ')}`);
    if (flag === 'deals' || flag === 'block') {
      if (report.unexpected.length > 0) print(`  note: column(s) not in the provisional set, check whether they carry an ISIN, a time or a row id: ${report.unexpected.map((c) => JSON.stringify(c)).join(', ')}`);
    }
    tables[flag] = table;
  }
  print('');
  if (problems.length > 0) {
    print('COLUMN CHECK FAILED (the provisional names do not match the files):');
    for (const p of problems) print(`  - ${p}`);
    return { ok: false, problems };
  }
  const withLines = (table) => table.records.map((row, i) => ({ row, line: table.lines[i] }));
  const cmEntries = withLines(tables.cm).filter(({ row }) => row.TckrSymb === args.symbol && row.SctySrs === 'EQ');
  // The CM row's trade date picks the Kite lists: its month and the month before (MASTER.md).
  let tradeDate = null;
  if (cmEntries.length > 0) { try { tradeDate = parseDate(cmEntries[0].row.TradDt); } catch { tradeDate = null; } }
  let master = buildMaster([]);
  if (tradeDate !== null) {
    const loaded = loadMaster(args['kite-dir'], tradeDate);
    for (const d of loaded.days) {
      const day = loaded.master.byDate.get(d.date);
      print(`Kite list ${day.metas.NSE.file} + ${day.metas.NFO.file} valid for ${d.date} (${d.basis})`);
    }
    for (const n of loaded.notes) print(`  note: ${n}`);
    // A broken list anywhere in the two months could hide a tick change, so any problem stops the probe.
    const failed = [...loaded.problems];
    if (!loaded.days.some((d) => d.date.slice(0, 7) === tradeDate.slice(0, 7))) failed.push(`no Kite list covers ${tradeDate.slice(0, 7)}`);
    for (const p of failed) print(`MASTER CHECK FAILED: ${p}`);
    if (failed.length > 0) return { ok: false, problems: failed };
    master = loaded.master;
    print('');
  }
  assumptions.push('each record is available at the later of its own file time and its Kite list day, because it was checked against that list');
  const ctx = {
    cmRetrievedAt: timeOf(args.cm, args['retrieved-at'], 'CM', assumptions), cmFile: basename(args.cm),
    foRetrievedAt: args.fo ? timeOf(args.fo, args['retrieved-at'], 'F&O', assumptions) : undefined, foFile: args.fo ? basename(args.fo) : undefined,
    foVolumeUnit: args['fo-volume-unit'], foOiUnit: args['fo-oi-unit'],
    publishedOn: args['published-on'],
  };
  const records = [];
  const rejected = [];
  let stock = null;
  if (cmEntries.length === 0) {
    rejected.push({ label: 'cm', code: 'not_found', field: 'TckrSymb', message: `no EQ-series row for ${args.symbol} in the CM bhavcopy` });
  } else {
    const result = fromCmRow(cmEntries[0].row, cmEntries[0].line, master, ctx);
    records.push(...result.records);
    rejected.push(...result.rejected);
    assumptions.push(...result.assumptions);
    stock = result.instrument ?? null;
  }
  const skipped = (flag) => rejected.push({ label: flag, code: 'skipped', field: '', message: `--${flag} not evaluated: it needs the CM instrument for ${args.symbol}, which did not load` });
  if (tables.fo) {
    if (!stock) skipped('fo');
    else {
      const result = fromFoRows(withLines(tables.fo), master, stock, ctx);
      records.push(...result.records);
      rejected.push(...result.rejected);
      assumptions.push(...result.assumptions);
    }
  }
  for (const [flag, kind] of [['deals', 'bulk'], ['block', 'block']]) {
    if (!tables[flag]) continue;
    if (!stock) { skipped(flag); continue; }
    const entries = withLines(tables[flag]).filter(({ row }) => row.Symbol === args.symbol);
    // Deals join the loaded stock, which was checked against its Kite list day.
    const dealCtx = { ...ctx, masterAsOf: stock.availableAt, dealsRetrievedAt: timeOf(args[flag], args['retrieved-at'], kind, assumptions), dealsFile: basename(args[flag]) };
    const result = fromDealRows(entries, kind, new Map([[args.symbol, stock]]), dealCtx);
    records.push(...result.records);
    rejected.push(...result.rejected);
    assumptions.push(...result.assumptions);
    if (entries.length === 0) print(`note: no ${kind} deal rows for ${args.symbol} (${tables[flag].records.length} rows for other symbols)`);
  }
  const asOf = args['as-of'] ?? records.map((r) => r.availableAt).filter(Boolean).sort((a, b) => parseInstant(a) - parseInstant(b)).at(-1);
  print(`Probe load · ${args.symbol} · as of ${asOf ?? '(nothing loaded)'}${args['as-of'] ? '' : ' (the latest availability time loaded)'}`);
  print('');
  for (const r of records) {
    const known = isKnownAsOf(r, asOf) ? '' : ' · NOT YET KNOWN at the as-of time';
    if (r.kind === 'Instrument') {
      print(`Instrument ${r.id} · ${r.segment} ${r.symbol} ${r.series} · tick ${r.tickSchedule.map((t) => `${t.tick.minor / 10 ** t.tick.scale} from ${t.from}`).join(', ')}${r.lotSize ? ` · lot ${r.lotSize}` : ''}${known}`);
      continue;
    }
    const related = r.kind === 'InstitutionalActivity' ? { related: [] } : {};
    const policy = { ...PROPOSED_POLICY, latestSessionDate: latestSession(records, asOf) };
    print(`${evidenceLabel(r)} · ${r.id}${known}`);
    print(`  ${evidenceLine(r, { asOf })}`);
    print(`  [${displayStatus(r, { asOf, policy, ...related })}]`);
  }
  print('');
  print(`Loaded ${records.length} record(s); rejected ${rejected.length}.`);
  for (const x of rejected) print(`  REJECTED ${x.label}: ${x.code}${x.field ? ` ${x.field}` : ''}: ${x.message}`);
  const unique = [...new Set(assumptions)];
  print('Assumptions:');
  for (const a of unique) print(`  - ${a}`);
  return { ok: records.length > 0, records, rejected, assumptions: unique };
}

/** The latest session date among loaded volume contexts, capped at the date of asOf (the caller's calendar). */
function latestSession(records, asOf) {
  const asOfDate = istDate(parseInstant(asOf));
  const sessions = records.filter((r) => r.kind === 'VolumeContext').map((r) => r.sessionDate).filter((d) => d <= asOfDate).sort();
  return sessions.at(-1) ?? asOfDate;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const result = run(process.argv.slice(2));
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
