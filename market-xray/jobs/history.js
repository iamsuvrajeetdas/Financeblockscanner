#!/usr/bin/env node
// npm run history -- --store local|supabase (--symbol S | --universe) [--show S] [--counts-only] [--window-years 1|2]
//
// Same-stock daily comparisons from the stored daily bars. Reads the universe and
// every stock's bars from the chosen store, refuses a series whose rows do not match
// its stored fingerprint (bars_refused), builds the session calendar from the
// universe's bars and caches one ComparisonResult per stock and rule version. Before
// the rule's freeze instant it prints episode counts only and stores nothing; outcomes
// are never computed before then. Makes no Kite call.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContractError } from '../src/errors.js';
import { PROPOSED_POLICY } from '../src/evidence.js';
import { formatDate, formatHM, istDate, parseInstant } from '../src/time.js';
import { SEP, formatCount, reasonText } from '../src/text.js';
import { HISTORY_REASON_TEXT } from '../src/history-reasons.js';
import { barRowsFingerprint, barSeriesFingerprint, makeDailyBarSeries } from '../src/bars.js';
import { buildSessionCalendar, latestBarSession } from '../src/calendar.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import {
  HISTORY_ENGINE_VERSION, compareHistory, comparisonUnavailable, countComparable, historyCacheKey, reviveComparisonResult,
} from '../src/comparison.js';
import { comparisonView } from '../src/comparison-display.js';
import { AdapterError } from '../adapters/errors.js';
import { openHistoryStore } from '../adapters/storage/store.js';
import { MAX_RESULT_BYTES, jsonbTextBytes } from '../adapters/storage/rows.js';
import { canonicalUniverseJson, memberInstrumentKey, parseUniverse, universeEquityInstrument } from '../adapters/kite/universe.js';
import { sha256Hex } from '../adapters/kite/files.js';
import { canonicalNseUniverseJson, nseEquityInstrument, parseNseUniverse } from '../adapters/nse/universe.js';
import { NSE_RULE_SET } from '../src/rule-sets.js';

export const HISTORY_SOURCE_ID = 'daily-bars';
export const ADJUSTMENT_NOTE = 'adjusted by Kite for splits, bonuses, rights and similar actions (reported)';
/** NSE chain series (eng review D7, D14, D17): the published file's prices, final at the close, adjusted only by the store's own split and bonus factors. */
export const NSE_ADJUSTMENT_NOTE = 'NSE end-of-day UDiFF prices; splits and bonuses back-adjusted by Market X-Ray from F&O lot changes only';
const SERIES_BY_CHAIN = Object.freeze({
  kite: Object.freeze({ adjustmentNote: ADJUSTMENT_NOTE }),
  nse: Object.freeze({ adjustmentNote: NSE_ADJUSTMENT_NOTE, finality: 'close_1530' }),
});
const USAGE = 'npm run history -- --store local|supabase (--symbol S | --universe) [--show S] [--counts-only] [--window-years 1|2]';
const AREA = 'history';
const WINDOW_YEARS = Object.freeze([1, 2]);
const PENDING_CODE = /^Unknown error code ([a-z_]+)$/;

const usage = (problem) => new AdapterError({ code: 'config_invalid', area: AREA, problem, hint: `Usage: ${USAGE}` });

/** The command line of npm run history. Unknown flags are refused. */
export function parseHistoryArgs(argv) {
  const out = { store: undefined, symbol: null, universe: false, show: null, countsOnly: false, windowYears: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--') continue;
    if (arg === '--universe') { out.universe = true; continue; }
    if (arg === '--counts-only') { out.countsOnly = true; continue; }
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    if (['--store', '--symbol', '--show', '--window-years'].includes(flag)) {
      const value = eq > 0 ? arg.slice(eq + 1) : argv[i + 1];
      if (eq < 0) i += 1;
      if (value === undefined || String(value).trim() === '' || String(value).startsWith('--')) throw usage(`${flag} needs a value`);
      const text = String(value).trim();
      if (flag === '--store') out.store = text;
      else if (flag === '--symbol') out.symbol = text.toUpperCase();
      else if (flag === '--show') out.show = text.toUpperCase();
      else {
        if (!WINDOW_YEARS.map(String).includes(text)) throw usage(`--window-years takes ${WINDOW_YEARS.join(' or ')} (got ${text.slice(0, 10)})`);
        out.windowYears = Number(text);
      }
      continue;
    }
    throw usage(`unknown argument ${arg.slice(0, 30)}`);
  }
  if ((out.symbol === null) === !out.universe) throw usage('choose one of --symbol S or --universe');
  return out;
}

/** The text lines of a comparisonView, in the order the panel shows them. */
export function viewLines(view) {
  const lines = [view.status];
  // An unavailable view's status already says what is missing (with 'Demo data' in front for synthetic history).
  if (!view.available) return view.missing && !String(view.status).includes(view.missing) ? [...lines, view.missing] : lines;
  for (const line of [view.reference, view.barNotFinal, view.excluded, view.searched, view.found]) if (line) lines.push(line);
  if (view.empty) lines.push(view.empty);
  const table = (rows) => rows.map((row) => `  ${row.label}: ${row.cells.map((cell, i) => `${view.columns[i]} ${cell}`).join(' | ')}`);
  for (const t of view.tables) lines.push(`${t.title}${SEP}${t.note}`, ...table(t.rows));
  lines.push(view.baseline.title);
  if (view.baseline.rows) lines.push(...table(view.baseline.rows));
  else lines.push(`  ${view.baseline.missing}`);
  if (view.pending.length > 0) lines.push(view.pendingTitle, ...view.pending.map((p) => `  ${p}`));
  lines.push(view.moreLabel);
  for (const example of view.examples) lines.push(`  ${example.heading}`, ...example.outcomes.map((o) => `    ${o}`));
  lines.push(...view.rules.map((r) => `  ${r}`), view.caveat);
  return lines;
}

const reasonWords = (code) => HISTORY_REASON_TEXT[code] ?? reasonText(code);

function countsLine(symbol, c) {
  if (c.status !== 'ok') return `${symbol}${SEP}Unavailable${SEP}${reasonWords(c.reasonCode)}`;
  return `${symbol}${SEP}reference ${formatDate(c.referenceDate)}${SEP}matched ${formatCount(c.matched.found)} found, ${formatCount(c.matched.matured)} matured, `
    + `${formatCount(c.matched.pending)} pending${SEP}baseline ${formatCount(c.baseline.found)} found, ${formatCount(c.baseline.matured)} matured`
    + `${SEP}searched ${formatDate(c.searchWindow.from)} – ${formatDate(c.searchWindow.to)}`;
}

/** The code of a known failure (AdapterError, ContractError, or a history code still pending in ERROR_CODES), else null. */
function knownCode(error) {
  if (error instanceof AdapterError || error instanceof ContractError) return error.code;
  const pending = error instanceof TypeError ? PENDING_CODE.exec(error.message) : null;
  return pending ? pending[1] : null;
}

/**
 * The stored universe snapshot on or before a date, checked against its seal: a Kite snapshot, or on the NSE
 * chain an NSE universe (adapters/nse/universe.js).
 * @returns {Promise<{ row: any, universe: any }>}
 */
export async function storedUniverse(store, onOrBefore, area = AREA) {
  const row = await store.getUniverseSnapshot({ onOrBefore });
  if (row === null) {
    throw new AdapterError({ code: 'config_missing', area, problem: `no universe snapshot is stored on or before ${onOrBefore}`,
      hint: 'Run npm run bars:fetch first; it mirrors the universe into the store.' });
  }
  const nse = (store.chain ?? 'kite') === 'nse';
  const universe = nse ? parseNseUniverse(row.document) : parseUniverse(row.document);
  if (sha256Hex(nse ? canonicalNseUniverseJson(universe) : canonicalUniverseJson(universe)) !== universe.contentHash) {
    throw new AdapterError({ code: 'store_corrupt', area, problem: `the stored universe of ${universe.date} does not match its seal`,
      hint: 'Run npm run bars:fetch again to mirror the sealed snapshot.' });
  }
  return { row, universe };
}

/**
 * A DailyBarSeries from stored bar rows in date order: a bar whose close differs from the exchange close, or
 * that is missing in source, is left out and listed as excluded.
 */
export function seriesFromRows({ id, instrument, rows, availableAt, provenance, chain = 'kite' }) {
  const byChain = SERIES_BY_CHAIN[chain];
  if (byChain === undefined) throw new TypeError(`Unknown store chain ${String(chain).slice(0, 20)}`);
  const left = (b) => b.closeCheck === 'differs' || b.missingInSourceSince !== null;
  const excluded = rows.filter(left).map((b) => ({ date: b.sessionDate, reason: b.missingInSourceSince !== null ? 'missing_in_source' : 'close_differs' }));
  return makeDailyBarSeries({
    id, instrument, interval: 'day', priceBasis: 'source_adjusted',
    bars: rows.filter((b) => !left(b)).map((b) => ({ date: b.sessionDate, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })),
    ...(excluded.length > 0 ? { excluded } : {}),
    availableAt, sourceId: HISTORY_SOURCE_ID, provenance, ...byChain,
  });
}

/**
 * Every member's DailyBarSeries from the store, and its stored rows in date order. A fingerprint mismatch
 * refuses that stock only (bars_refused); a stock with no stored series carries the universe's provenance.
 * @returns {Promise<{ series: Map<string, any>, refused: Map<string, { reasonCode: string, provenance: string }>, storedSeries: number,
 *   rows: Map<string, object[]> }>}
 */
export async function loadSeries(store, { row, universe }, asOfMs) {
  const series = new Map();
  const refused = new Map();
  const rowsBySymbol = new Map();
  let storedSeries = 0;
  for (const member of universe.members) {
    const key = memberInstrumentKey(member);
    const { state, bars } = await store.getBars({ instrumentKey: key, include: 'all' });
    if (state === null) { refused.set(member.symbol, { reasonCode: 'missing_session', provenance: row.provenance }); continue; }
    storedSeries += 1;
    const rows = [...bars].sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1));
    const fingerprint = barRowsFingerprint(rows.map((b) => ({ date: b.sessionDate, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })));
    if (fingerprint !== state.fingerprint || parseInstant(state.fetchedAt) > asOfMs) {
      refused.set(member.symbol, { reasonCode: 'bars_refused', provenance: state.provenance });
      continue;
    }
    try {
      // The NSE chain has no Kite instrument row: the series' identity takes the NSE slab ticks from its own closes.
      const instrument = store.chain === 'nse' ? nseEquityInstrument(universe, member.symbol, rows, NSE_RULE_SET.constants['source-nse-1'])
        : universeEquityInstrument(universe, member.symbol);
      series.set(member.symbol, seriesFromRows({ id: `bars:${key}:${state.fingerprint}`, instrument, rows,
        availableAt: state.fetchedAt, provenance: state.provenance, chain: store.chain ?? 'kite' }));
      rowsBySymbol.set(member.symbol, rows);
    } catch (error) {
      if (knownCode(error) === null) throw error;
      refused.set(member.symbol, { reasonCode: 'bars_refused', provenance: state.provenance });
    }
  }
  return { series, refused, storedSeries, rows: rowsBySymbol };
}

/** The freeze instant of a rule in IST words: '13 Oct 2026 00:00 IST'. */
function freezeText(definition) {
  const ms = parseInstant(definition.availableAt);
  return `${formatDate(istDate(ms))} ${formatHM(ms)} IST`;
}

/**
 * Build or reuse the comparisons of the chosen stocks.
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, print?: (line: string) => void, now?: () => number, store?: any }} [options]
 * @returns {Promise<{ ok: boolean, computed: number, reused: number, unavailable: number, countsOnly: boolean, runId: string | null }>}
 */
export async function main({ argv = process.argv.slice(2), env = process.env, print = console.log, now = Date.now, store: injectedStore } = {}) {
  const args = parseHistoryArgs(argv);
  // 1. The run's instant.
  const asOfMs = now();
  const asOf = new Date(asOfMs).toISOString();
  const today = istDate(asOfMs);
  const definition = PROPOSED_COMPARISON;
  // 2. The store, chosen explicitly.
  const store = injectedStore ?? await openHistoryStore({ kind: args.store, env, now, warn: print });
  await store.ready();
  // 3. The universe mirrored by bars:fetch.
  const stored = await storedUniverse(store, today);
  const { row, universe } = stored;
  const members = new Map(universe.members.map((m) => [m.symbol, m]));
  const targets = args.universe ? universe.members.map((m) => m.symbol) : [args.symbol];
  if (args.show !== null && !targets.includes(args.show)) targets.push(args.show);
  for (const symbol of targets) if (!members.has(symbol)) throw usage(`${symbol} is not a member of universe-${universe.date}`);

  // 4. Every member's series; a fingerprint mismatch refuses that stock only.
  const { series, refused, storedSeries } = await loadSeries(store, stored, asOfMs);
  if (storedSeries === 0) {
    print(`No daily bars are stored for universe-${universe.date}: run npm run bars:fetch first.`);
    return { ok: false, computed: 0, reused: 0, unavailable: 0, countsOnly: false, runId: null };
  }

  // 5-6. The calendar from every usable series, and the policy at its latest session. When
  // every stored series is refused there is no calendar, and every stock is unavailable:
  // those results still replace any earlier cached comparison below.
  const calendar = series.size > 0 ? buildSessionCalendar([...series.values()], { asOf, definition }) : null;
  const latestFinal = calendar === null ? null : latestBarSession(calendar);
  const policy = latestFinal === null ? { ...PROPOSED_POLICY } : { ...PROPOSED_POLICY, latestSessionDate: latestFinal, latestFinalBarDate: latestFinal };

  // 7. The run log entry.
  const { runId } = await store.beginRun({ job: 'history', startedAt: asOfMs, args: { targets: targets.length, countsOnly: args.countsOnly, windowYears: args.windowYears ?? null } });
  const frozen = parseInstant(definition.availableAt) <= asOfMs;
  const countsOnly = !frozen || args.countsOnly || args.windowYears !== undefined;
  const counts = {
    targets: targets.length, computed: 0, reused: 0, unavailable: 0, errors: 0, countsOnly, calendarSessions: calendar === null ? 0 : calendar.sessions.length, latestFinal,
    largestResultBytes: 0,
  };
  let status = 'failed';
  try {
    const shown = new Map();
    if (countsOnly) {
      // 8. Counts only: no outcome is computed and nothing is stored.
      if (!frozen) print(`Rule ${definition.ruleVersion} freezes at ${freezeText(definition)}; counts only until then`);
      else print(`Counts only (${args.countsOnly ? '--counts-only' : '--window-years'}): no outcomes are computed and nothing is stored`);
      for (const symbol of targets) {
        const s = series.get(symbol);
        if (s === undefined) {
          counts.unavailable += 1;
          print(`${symbol}${SEP}Unavailable${SEP}${reasonWords(refused.get(symbol).reasonCode)}`);
          continue;
        }
        try {
          const c = countComparable({ series: s, calendar, definition, asOf, policy, ...(args.windowYears === undefined ? {} : { windowYears: args.windowYears }) });
          if (c.status !== 'ok') counts.unavailable += 1;
          print(countsLine(symbol, c));
        } catch (error) {
          const code = knownCode(error);
          if (code === null) throw error;
          counts.errors += 1;
          print(`${symbol}: ${code} · ${error.message}`);
        }
      }
    } else {
      // 9. One cached comparison per stock and rule version.
      for (const symbol of targets) {
        const member = members.get(symbol);
        const key = memberInstrumentKey(member);
        const s = series.get(symbol);
        let resultBytes = null;
        try {
          let result;
          if (s === undefined) {
            const why = refused.get(symbol);
            result = comparisonUnavailable({ instrument: universeEquityInstrument(universe, symbol), definition, asOf, reasonCode: why.reasonCode, provenance: why.provenance, sourceId: HISTORY_SOURCE_ID });
          } else {
            const cacheKey = historyCacheKey({ instrument: s.instrument, referenceDate: latestFinal, ruleVersion: definition.ruleVersion,
              seriesFingerprint: barSeriesFingerprint(s), calendarFingerprint: calendar.fingerprint });
            const cached = await store.getResult({ instrumentKey: key, ruleVersion: definition.ruleVersion, resultKind: 'comparison' });
            if (cached !== null && cached.cacheKey === cacheKey && cached.engineVersion === HISTORY_ENGINE_VERSION) {
              counts.reused += 1;
              if (cached.result.status !== 'ok') counts.unavailable += 1;
              if (symbol === args.show) shown.set(symbol, reviveComparisonResult(cached.result));
              continue;
            }
            result = compareHistory({ series: s, calendar, definition, asOf, policy });
          }
          const json = JSON.parse(JSON.stringify(result));
          resultBytes = jsonbTextBytes(json);
          counts.largestResultBytes = Math.max(counts.largestResultBytes, resultBytes);
          await store.putResult({
            instrumentKey: key, ruleVersion: definition.ruleVersion, resultKind: 'comparison', asOfDate: today, referenceDate: result.referenceDate,
            seriesFingerprint: result.seriesFingerprint, calendarFingerprint: result.calendarFingerprint, cacheKey: result.cacheKey,
            engineVersion: result.engineVersion, result: json, computedAt: asOf, provenance: result.provenance,
          });
          counts.computed += 1;
          if (result.status !== 'ok') counts.unavailable += 1;
          if (symbol === args.show) shown.set(symbol, result);
        } catch (error) {
          const code = knownCode(error);
          if (code === null || code === 'store_locked' || code === 'store_corrupt' || code === 'read_only') throw error;
          counts.errors += 1;
          // A result that could not be stored names its size: the cache keeps results of at most MAX_RESULT_BYTES.
          const size = resultBytes === null ? '' : `${SEP}result ${formatCount(resultBytes)} bytes, at most ${formatCount(MAX_RESULT_BYTES)} are stored`;
          print(`${symbol}: ${code}${SEP}${error.message}${size}`);
        }
      }
    }
    // 10. The panel of one stock.
    if (args.show !== null) {
      const result = shown.get(args.show);
      if (result === undefined) print(`${args.show}${SEP}no comparison computed in this run${countsOnly ? ' (counts only)' : ''}`);
      else {
        print(`Past comparisons${SEP}${args.show}`);
        for (const line of viewLines(comparisonView(result, { asOf, policy }))) print(line);
      }
    }
    status = counts.errors > 0 ? 'partial' : 'ok';
    print(`History${SEP}rule ${definition.ruleVersion}${SEP}${formatCount(targets.length)} ${targets.length === 1 ? 'stock' : 'stocks'}: ${formatCount(counts.computed)} computed, ${formatCount(counts.reused)} reused, `
      + `${formatCount(counts.unavailable)} unavailable${counts.errors > 0 ? `, ${formatCount(counts.errors)} errors` : ''}${SEP}`
      + `${calendar === null ? 'no usable daily bars, no calendar' : `calendar ${formatCount(calendar.sessions.length)} sessions through ${formatDate(latestFinal)}`}`);
  } finally {
    // 11. The run's end.
    await store.finishRun({ runId, status, counts, errorCode: status === 'failed' ? 'unexpected' : null });
  }
  return { ok: status === 'ok', computed: counts.computed, reused: counts.reused, unavailable: counts.unavailable, countsOnly, runId };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then((result) => { process.exitCode = result.ok ? 0 : 1; }).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
