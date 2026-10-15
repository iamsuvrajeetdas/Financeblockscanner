#!/usr/bin/env node
// npm run replay -- --store local|supabase
//
// The replay of the rule set over every stored data day (NEXT_SESSION.md step 9): the evidence for
// the Kite renewal decision. For each full session D it rebuilds the calendar and scans from the bars
// up to D only, seals in memory at 08:30 IST on the next session (chained from genesis, never stored),
// then runs the ledger over every replay seal; a second pass enters each call at its seal day's close,
// as after a late login. Today's F&O universe is applied to every past date (survivorship), and each
// stock's earliest saved tick to every earlier month, since the saved lists start on 12 Oct 2026. The
// report is printed and written to data/replay/<ruleSetId>.json. Makes no Kite call.
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays, divRoundHalfAway } from '../src/exact.js';
import { formatDate, formatIstInstant, istDate, istInstant, parseInstant } from '../src/time.js';
import { SEP, formatCount } from '../src/text.js';
import { percentText } from '../src/history-text.js';
import { barFinalAt } from '../src/bars.js';
import { buildSessionCalendar, confirmedShortIndexes } from '../src/calendar.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { RULE_SET } from '../src/rule-sets.js';
import { COSTS } from '../src/costs.js';
import { canonicalJson } from '../src/canonical.js';
import { dataDay, scanDay } from '../src/scan.js';
import { callLedger, summarizeLedger } from '../src/ledger.js';
import { AdapterError } from '../adapters/errors.js';
import { openHistoryStore } from '../adapters/storage/store.js';
import { DATA_DIR, ensurePrivateDir, writePrivateFile } from '../adapters/kite/files.js';
import { loadSeries, seriesFromRows, storedUniverse } from './history.js';
import { GENESIS_HASH, coinU, ruleSetIdentity, sealHash, ticksFor } from './scan.js';

const USAGE = 'npm run replay -- --store local|supabase';
const AREA = 'replay';
export const REPLAY_DIR = fileURLToPath(new URL('../data/replay/', import.meta.url));
// The scan of D reads at most about 62 sessions back (a base 10 sessions back, its 30-session baseline window and the
// 20 bars a short session is judged on), so bars older than this never change it and are left out for speed.
const WINDOW_DAYS = 180;

const usage = (problem) => new AdapterError({ code: 'config_invalid', area: AREA, problem, hint: `Usage: ${USAGE}` });

/** The command line of npm run replay. Unknown flags are refused. */
export function parseReplayArgs(argv) {
  const out = { store: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--') continue;
    if (arg === '--store' || arg.startsWith('--store=')) {
      const value = arg === '--store' ? argv[(i += 1)] : arg.slice('--store='.length);
      if (value === undefined || String(value).trim() === '' || String(value).startsWith('--')) throw usage('--store needs a value');
      out.store = String(value).trim();
      continue;
    }
    throw usage(`unknown argument ${arg.slice(0, 30)}`);
  }
  return out;
}

/** '1 call', '3 calls'. */
export const countText = (n, one, many = `${one}s`) => `${formatCount(n)} ${n === 1 ? one : many}`;

/** n of d as a percentage to one decimal: '47.6%'. */
const shareText = (n, d) => {
  const t = divRoundHalfAway(1000 * n, d);
  return `${Math.floor(t / 10)}.${t % 10}%`;
};

/** One arm of a ledger summary in words; below 5 closed calls no mean or median is shown. */
function armLines(name, a) {
  const head = `${name}: ${countText(a.calls, 'call')}${SEP}${formatCount(a.closed)} closed${SEP}${formatCount(a.open)} open${SEP}`
    + `${formatCount(a.awaitingEntry)} awaiting entry${SEP}${countText(a.repeats, 'repeat')}${SEP}${formatCount(a.notEntered)} not entered`;
  if (a.closed < 5) return [head, `  fewer than 5 closed calls${SEP}too few to summarise`];
  const per = (s) => `mean ${percentText(s.mean)}, median ${percentText(s.median)}`;
  return [head,
    `  correct ${shareText(a.correct, a.closed)}${SEP}incorrect ${shareText(a.incorrect, a.closed)}${SEP}flat ${shareText(a.flat, a.closed)}`,
    `  per closed call: ${per(a.returnPpm)} before costs${SEP}${per(a.afterCostReturnPpm)} after costs`,
    `  return on the ₹50 lakh book: ${percentText(a.returnOnBookPpm.before)} before costs${SEP}${percentText(a.returnOnBookPpm.after)} after costs`];
}

/** The Overall lines of a ledger summary: the scanner, the random picks, and the one against the other. */
export function overallLines(summary) {
  if (summary.coin === null) return armLines('Scanner', summary.scanner);
  const { days, meanDifferencePpm } = summary.paired;
  return [...armLines('Scanner', summary.scanner), ...armLines('Random picks', summary.coin),
    days === 0 ? 'Scanner minus random picks: no seal day has closed calls in both yet'
      : `Scanner minus random picks: ${percentText(meanDifferencePpm)} a seal day after costs, the mean over ${countText(days, 'seal day')} with closed calls in both`];
}

/** Each stock's earliest saved tick applied to every earlier month (no instrument list is saved before 12 Oct 2026). */
function replayTicks(ticks) {
  return Object.fromEntries(Object.entries(ticks).map(([symbol, [first, ...rest]]) => [symbol, [{ ...first, from: '1900-01-01' }, ...rest]]));
}

/**
 * Replay every stored data day and write the report.
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, print?: (line: string) => void, now?: () => number, store?: any,
 *   ruleSet?: typeof RULE_SET, kiteDir?: string, outDir?: string }} [options]
 * @returns {Promise<{ ok: boolean, report?: object, seals?: object[], file?: string }>}
 */
export async function main({ argv = process.argv.slice(2), env = process.env, print = console.log, now = Date.now, store: injectedStore, ruleSet = RULE_SET,
  kiteDir = DATA_DIR, outDir = REPLAY_DIR } = {}) {
  const args = parseReplayArgs(argv);
  const asOfMs = now();
  const asOf = new Date(asOfMs).toISOString();
  const { constantsHash, ruleSetId } = ruleSetIdentity(ruleSet);
  const store = injectedStore ?? await openHistoryStore({ kind: args.store, env, now, warn: print });
  await store.ready();
  const stored = await storedUniverse(store, istDate(asOfMs), AREA);
  const { series, refused, rows } = await loadSeries(store, stored, asOfMs);
  if (series.size === 0) {
    print(`No usable daily bars are stored for universe-${stored.universe.date}: run npm run bars:fetch first.`);
    return { ok: false };
  }
  const calendar = buildSessionCalendar([...series.values()], { asOf, definition: PROPOSED_COMPARISON });
  const short = confirmedShortIndexes(calendar);
  const days = calendar.sessions.filter((_, k) => !short.has(k));
  const members = stored.universe.members;
  // shortcut: ticksFor reads the lists of the latest D's month and the month before, so a replay run after November extends
  // November's tick back instead of October's; load every month's lists if the replay is still needed then.
  const saved = ticksFor(members, days.at(-1), kiteDir, print);
  const firstMonth = Object.values(saved).map((t) => t[0].from).sort()[0];
  const ticks = replayTicks(saved);
  const tickNote = firstMonth === undefined ? 'ticks: no instrument list saved, so every zone reads tick_unknown'
    : `ticks: ${formatDate(firstMonth).slice(3)} lists applied to earlier months`;
  const minPct = ruleSet.constants['gates-daily-1'].minCoveragePct;

  const seals = [];
  const counts = { scanned: 0, withCalls: 0, empty: 0, coverageLow: 0 };
  let prevHash = GENESIS_HASH;
  for (let p = 0; p < days.length; p += 1) {
    const D = days[p];
    // Sealed in memory at 08:30 IST on the next session, so every call enters at that session's open; only bars up to D are used.
    const sealedAt = new Date(istInstant(days[p + 1] ?? addDays(D, 1), 8, 30)).toISOString();
    const from = addDays(D, -WINDOW_DAYS);
    const availableAt = formatIstInstant(barFinalAt(D));
    const stocks = members.map(({ symbol }) => {
      if (refused.get(symbol)?.reasonCode === 'bars_refused') return { symbol, error: true };
      const window = (rows.get(symbol) ?? []).filter((r) => r.sessionDate >= from && r.sessionDate <= D);
      if (!window.some((r) => r.closeCheck !== 'differs' && r.missingInSourceSince === null)) return { symbol };
      const { instrument, provenance } = series.get(symbol);
      return { symbol, series: seriesFromRows({ id: `replay:${symbol}:${D}`, instrument, rows: window, availableAt, provenance }) };
    });
    const withBars = stocks.filter((s) => s.series !== undefined).map((s) => s.series);
    if (withBars.length === 0) continue;
    const dayCalendar = buildSessionCalendar(withBars, { asOf: sealedAt, definition: PROPOSED_COMPARISON });
    if (dataDay(dayCalendar) !== D) continue;
    const result = scanDay({ asOf: sealedAt, calendar: dayCalendar, stocks, ticks, constants: ruleSet.constants });
    counts.scanned += 1;
    if (100 * result.coverage.withBar < minPct * result.coverage.members) { counts.coverageLow += 1; continue; }
    const seal = { dataDate: D, sealedAt, ruleSetId, constantsHash, universeDate: stored.universe.date, coverage: result.coverage,
      buying: result.buying, selling: result.selling, reasons: result.reasons, prevHash };
    prevHash = sealHash(canonicalJson(seal), prevHash);
    seals.push({ seal, hash: prevHash, insertedAt: null });
    counts[seal.buying.length + seal.selling.length === 0 ? 'empty' : 'withCalls'] += 1;
  }

  const bars = Object.fromEntries(rows);
  const variant = (insertedAt) => summarizeLedger({ ledger: callLedger({ asOf, seals: seals.map((s) => ({ ...s, insertedAt: insertedAt(s.seal) })), bars, calendar,
    constants: ruleSet.constants, costs: COSTS, u: coinU }) });
  const report = {
    v: 1,
    label: `Replay, not sealed${SEP}survivorship: today's F&O list applied to past dates${SEP}${tickNote}`,
    ruleSetId, constantsHash, costs: COSTS.id, asOf, universe: { date: stored.universe.date, members: members.length },
    dataDays: { first: seals[0]?.seal.dataDate ?? null, last: seals.at(-1)?.seal.dataDate ?? null, ...counts },
    // The open variant seals at 08:30 IST on the next session; the close variant as if the seal landed at 10:00 IST that day.
    open: variant(() => null),
    close: variant((seal) => new Date(istInstant(istDate(parseInstant(seal.sealedAt)), 10, 0)).toISOString()),
  };
  ensurePrivateDir(outDir);
  const file = join(outDir, `${ruleSetId}.json`);
  writePrivateFile(file, `${JSON.stringify(report, null, 2)}\n`);

  print(report.label);
  print(`Rule set ${ruleSetId}${SEP}costs ${COSTS.id} (unverified rates)${SEP}universe-${report.universe.date}, ${formatCount(report.universe.members)} members`);
  print(`Data days ${report.dataDays.first ?? '—'} – ${report.dataDays.last ?? '—'}${SEP}${formatCount(counts.scanned)} scanned${SEP}${formatCount(counts.withCalls)} with calls`
    + `${SEP}${formatCount(counts.empty)} empty${SEP}${formatCount(counts.coverageLow)} below ${minPct}% coverage`);
  print('Entry at the open (sealed 08:30 IST on the next session)');
  for (const line of overallLines(report.open)) print(`  ${line}`);
  print('Entry at the close (a late login: sealed 10:00 IST)');
  for (const line of overallLines(report.close)) print(`  ${line}`);
  print(`Wrote ${file}`);
  return { ok: true, report, seals, file };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then((result) => { process.exitCode = result.ok ? 0 : 1; }).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
