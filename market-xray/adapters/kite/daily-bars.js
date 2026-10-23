#!/usr/bin/env node
// npm run bars:fetch -- --store local|supabase [--dry-run] [--symbols A,B] [--reconcile]
//
// Final Kite day candles for every stock of the universe into the chosen store,
// read-only towards Kite, and by its saved token for every stock with an unfinished
// call that has left the universe (NSE drops some stocks from F&O at an expiry). A
// candle for session D is kept only when retrieved at or after 08:00 IST on D+1. Each
// stock is planned as a backfill (no series yet), an incremental fetch with a 14-day
// overlap, a reconcile over the whole window (weekly, or when the overlap shows a
// restatement) or a skip. A restated series is written as a new version; a bar Kite
// stops returning is kept and marked missing in source, but an answer that leaves out
// every stored bar of its window (or more than 5%) is refused.
// After the stocks, Kite's previous close (/quote/ohlc) marks the latest stored close
// matches, differs or unchecked, for stocks whose latest bar is the latest stored
// session and whose fetch did not fail. Every run is logged; a rerun is idempotent and
// resumes a partial run. A dry run plans only: no Kite call, no write, no lock.
// Storing Kite content needs the user's acknowledgement (npm run storage:ack).
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContractError } from '../../src/errors.js';
import { comparePrice, toPrice } from '../../src/price.js';
import { dayDiff, formatDate, istDate, istParts, parseInstant } from '../../src/time.js';
import { formatCount } from '../../src/text.js';
import { addDays } from '../../src/exact.js';
import { barRowsFingerprint } from '../../src/bars.js';
import { RULE_SET } from '../../src/rule-sets.js';
import { coinDraw } from '../../src/ledger.js';
import { AdapterError } from '../errors.js';
import { readStorageAck } from '../storage/ack.js';
import { openHistoryStore, openSupabaseStore } from '../storage/store.js';
import { loadConfig, sessionFile } from './config.js';
import { loadSession } from './session.js';
import { UNIVERSE_DIR, coinU, latestUniverseDate, readUniverseSnapshot } from './files.js';
import { memberInstrumentKey } from './universe.js';
import { KITE_HIST_LIMITS, QUOTE_OHLC_LIMITS, closeCheckFor, fetchDayCandles, fetchQuoteOhlc, makePacer, parseDayCandles } from './candles.js';

export { addDays };

/** Proposed constants of the daily-bar job (SPEC.md §14). MX_HISTORY_DAYS overrides historyCalendarDays. */
export const DAILY_BAR_POLICY = Object.freeze({
  historyCalendarDays: 1096,
  overlapCalendarDays: 14,
  reconcileDays: 7,
  reconcileForceDays: 10,
  trimSlackDays: 7,
  ratioPriceTolerance: 0.005,
  ratioVolumeTolerance: 0.01,
  flushEveryMembers: 25,
  leaseMs: 1800000,
  leaseRenewMs: 300000,
  runsRetentionDays: 90,
  sourceVersion: 'kite-day-1',
  jobVersion: 'daily-bars-1',
});

/** A universe snapshot older than this many days is not used for tokens. */
export const MAX_UNIVERSE_AGE_DAYS = 3;
/** The longest window MX_HISTORY_DAYS may set: about ten years (a backfill of three 1,800-day requests at most). */
export const MAX_HISTORY_DAYS = 3650;
/**
 * A Kite answer that leaves out more than this share of the stored bars of its window
 * (and more than one of them), or every one of them, is refused rather than taken as
 * bars missing in source: one empty or cut-short answer must not mark a history missing.
 */
export const MAX_MISSING_SHARE = 0.05;
const DAY_MS = 24 * 60 * 60 * 1000;
const USAGE = 'npm run bars:fetch -- --store local|supabase [--dry-run] [--symbols A,B] [--reconcile]';
const AREA = 'bars:fetch';
/** Kite and settings failures that end the run: every later request would fail the same way. */
const STOP_CODES = Object.freeze(['kite_session', 'kite_permission']);
/** Store failures that end the run, raised to the caller. */
const STORE_FATAL_CODES = Object.freeze(['store_locked', 'store_corrupt', 'read_only', 'auth_rejected', 'schema_not_exposed', 'table_missing',
  'migration_mismatch', 'permission_denied', 'insecure_database', 'test_guard', 'config_missing', 'config_invalid', 'config_insecure']);
const PENDING_CODE = /^Unknown error code ([a-z_]+)$/;

const defaultSleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const iso = (ms) => new Date(ms).toISOString();
const stocks = (n) => `${formatCount(n)} ${n === 1 ? 'stock' : 'stocks'}`;
const usage = (problem) => new AdapterError({ code: 'config_invalid', area: AREA, problem, hint: `Usage: ${USAGE}` });

/** The command line of bars:fetch. Unknown flags are refused. */
export function parseFetchArgs(argv) {
  const out = { store: undefined, dryRun: false, symbols: null, reconcile: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--') continue;
    if (arg === '--dry-run') { out.dryRun = true; continue; }
    if (arg === '--reconcile') { out.reconcile = true; continue; }
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    if (flag === '--store' || flag === '--symbols') {
      const value = eq > 0 ? arg.slice(eq + 1) : argv[i + 1];
      if (eq < 0) i += 1;
      if (value === undefined || String(value).trim() === '' || String(value).startsWith('--')) throw usage(`${flag} needs a value`);
      if (flag === '--store') out.store = String(value).trim();
      else out.symbols = [...new Set(String(value).split(',').map((s) => s.trim().toUpperCase()).filter((s) => s !== ''))];
      continue;
    }
    throw usage(`unknown argument ${arg.slice(0, 30)}`);
  }
  return out;
}

/** historyCalendarDays, or MX_HISTORY_DAYS when set (a whole number from 1 to MAX_HISTORY_DAYS). */
export function historyDaysFrom(env = process.env) {
  const raw = String(env.MX_HISTORY_DAYS ?? '').trim();
  if (raw === '') return DAILY_BAR_POLICY.historyCalendarDays;
  const refuse = (problem) => new AdapterError({ code: 'config_invalid', area: AREA, problem,
    hint: `Set MX_HISTORY_DAYS to a whole number from 1 to ${MAX_HISTORY_DAYS}, such as 1096, or unset it.` });
  if (!/^(0|[1-9][0-9]{0,6})$/.test(raw)) throw refuse(`MX_HISTORY_DAYS is not a whole number of days (got ${raw.slice(0, 12)})`);
  const days = Number(raw);
  if (days < 1 || days > MAX_HISTORY_DAYS) throw refuse(`MX_HISTORY_DAYS must be from 1 to ${MAX_HISTORY_DAYS} (got ${raw})`);
  return days;
}

/** The latest final session date at asOfMs: D-1 from 08:00 IST on D, else D-2 (D is the IST date). */
export function endDateFor(asOfMs) {
  const day = istDate(asOfMs);
  return addDays(day, istParts(asOfMs).hour >= 8 ? -1 : -2);
}

/** A stable weekday slot per stock: uint32 of the first 4 bytes of sha256(instrumentKey). */
export function reconcileSlot(instrumentKey) {
  return createHash('sha256').update(instrumentKey, 'utf8').digest().readUInt32BE(0);
}

/**
 * A reconcile is due when the series was never reconciled, when the last one is at
 * least 10 days old, or at least 7 days old on the stock's weekday slot.
 */
export function reconcileDue(state, { D, asOfMs }) {
  if (state.lastReconcileAt === null || state.lastReconcileAt === undefined) return true;
  const age = asOfMs - parseInstant(state.lastReconcileAt);
  if (age >= DAILY_BAR_POLICY.reconcileForceDays * DAY_MS) return true;
  if (age >= DAILY_BAR_POLICY.reconcileDays * DAY_MS) return (reconcileSlot(state.instrumentKey) + dayDiff('1970-01-01', D)) % 7 === 0;
  return false;
}

/**
 * What to ask Kite for one stock.
 * @param {any} state the stored SeriesState, or null
 * @param {{ D: string, endDate: string, asOfMs: number, forceReconcile?: boolean, historyDays?: number }} ctx
 * @returns {{ mode: 'backfill'|'incremental'|'reconcile'|'skip', from: string | null, to: string | null }}
 */
export function planFor(state, { D, endDate, asOfMs, forceReconcile = false, historyDays = DAILY_BAR_POLICY.historyCalendarDays }) {
  const windowFrom = addDays(D, -historyDays);
  const skip = Object.freeze({ mode: 'skip', from: null, to: null });
  const range = (mode, from) => (from > endDate ? skip : Object.freeze({ mode, from, to: endDate }));
  if (state === null || state === undefined) return range('backfill', windowFrom);
  if (forceReconcile || reconcileDue(state, { D, asOfMs })) return range('reconcile', windowFrom);
  if (state.fetchedThrough >= endDate) return skip;
  const overlapFrom = addDays(state.lastSession, -DAILY_BAR_POLICY.overlapCalendarDays);
  return range('incremental', overlapFrom > windowFrom ? overlapFrom : windowFrom);
}

const sameBar = (stored, row) => ['open', 'high', 'low', 'close'].every((k) => comparePrice(toPrice(stored[k]), toPrice(row[k])) === 0) && stored.volume === row.volume;

/**
 * Compare stored bars with fetched rows. newRows are dates not stored; restatedPairs
 * stored bars whose values changed; missingInSource stored bars inside the window
 * (default: the fetched range) that Kite no longer returns and that are not marked
 * yet; reappeared stored bars marked missing that Kite returns again unchanged.
 * @param {any[]} storedAll StoredBar values of the current version
 * @param {{ date: string, open: string, high: string, low: string, close: string, volume: number }[]} fetchedRows
 * @param {{ from?: string, to?: string }} [window]
 */
export function diffWindow(storedAll, fetchedRows, window = {}) {
  const stored = new Map(storedAll.map((b) => [b.sessionDate, b]));
  const fetched = new Set(fetchedRows.map((r) => r.date));
  const dates = fetchedRows.map((r) => r.date).sort();
  const from = window.from ?? dates[0];
  const to = window.to ?? dates[dates.length - 1];
  const newRows = [];
  const restatedPairs = [];
  const reappeared = [];
  for (const row of fetchedRows) {
    const bar = stored.get(row.date);
    if (bar === undefined) newRows.push(row);
    else if (!sameBar(bar, row)) restatedPairs.push(Object.freeze({ stored: bar, fetched: row }));
    else if (bar.missingInSourceSince !== null) reappeared.push(bar);
  }
  const missingInSource = from === undefined || to === undefined ? []
    : storedAll.filter((b) => b.sessionDate >= from && b.sessionDate <= to && !fetched.has(b.sessionDate) && b.missingInSourceSince === null);
  return { newRows, restatedPairs, missingInSource, reappeared };
}

/**
 * Whether a restatement is one uniform adjustment (a split, a bonus): with
 * r = stored close / fetched close and v = fetched volume / stored volume per pair
 * (floats only to classify, never stored) and m the median of r, every |r/m − 1| is
 * at most 0.5% and every |v/m − 1| at most 1%. uniformPriceRatio is m to 4 decimals, else null.
 */
export function classifyRestatement(pairs) {
  const n = Array.isArray(pairs) ? pairs.length : 0;
  if (n === 0) return Object.freeze({ pairs: 0, uniform: false, uniformPriceRatio: null });
  const r = pairs.map(({ stored, fetched }) => Number(stored.close) / Number(fetched.close));
  const v = pairs.map(({ stored, fetched }) => Number(fetched.volume) / Number(stored.volume));
  const sorted = [...r].sort((a, b) => a - b);
  const mid = Math.floor(n / 2);
  const m = n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const within = (x, tolerance) => Number.isFinite(x) && Math.abs(x / m - 1) <= tolerance;
  const uniform = Number.isFinite(m) && m > 0 && r.every((x) => within(x, DAILY_BAR_POLICY.ratioPriceTolerance))
    && v.every((x) => within(x, DAILY_BAR_POLICY.ratioVolumeTolerance));
  return Object.freeze({ pairs: n, uniform, uniformPriceRatio: uniform ? m.toFixed(4) : null });
}

/** The store row of a sealed universe snapshot (universe_snapshots). */
export function universeRowFor(snapshot, provenance) {
  return {
    snapshotDate: snapshot.date, universeRule: snapshot.rule, contentHash: snapshot.contentHash, memberCount: snapshot.members.length,
    document: snapshot, builtAt: snapshot.builtAt, availableAt: snapshot.availableAt, provenance,
  };
}

const rowOf = (b) => ({ date: b.sessionDate, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
const byDate = (a, b) => (a.sessionDate < b.sessionDate ? -1 : a.sessionDate > b.sessionDate ? 1 : 0);

/** barRowsFingerprint over every bar of a version, in date order. */
export function barsFingerprint(bars) {
  return barRowsFingerprint([...bars].sort(byDate).map(rowOf));
}

/** The code of a known failure: AdapterError and ContractError codes, and history codes still pending in ERROR_CODES (decision D02). Null for anything else. */
function knownCode(error) {
  if (error instanceof AdapterError || error instanceof ContractError) return error.code;
  const pending = error instanceof TypeError ? PENDING_CODE.exec(error.message) : null;
  return pending ? pending[1] : null;
}

/** The Kite key and today's session from the private settings, or kite_session when there is none. */
export function kiteAuth(env, nowMs) {
  let config;
  try {
    config = loadConfig(env);
  } catch (error) {
    if (error instanceof AdapterError) throw error;
    throw new AdapterError({ code: 'kite_session', area: 'Kite settings', problem: error instanceof Error ? error.message : String(error),
      hint: 'Save KITE_API_KEY in ~/.config/market-xray/kite.env yourself, then run npm run kite:login.' });
  }
  const loaded = loadSession(sessionFile(env), nowMs);
  if (!loaded.ok) throw new AdapterError({ code: 'kite_session', area: 'Kite session', problem: loaded.reason, hint: 'Run npm run kite:login yourself, then run again.' });
  return Object.freeze({ apiKey: config.apiKey, accessToken: loaded.session.accessToken });
}

/** The universe of D, else the latest one at most 3 days older. */
function universeFor(D, dir) {
  const today = readUniverseSnapshot(D, dir);
  if (today !== null) return today;
  const latest = latestUniverseDate(dir, { before: D });
  if (latest !== null && dayDiff(latest, D) <= MAX_UNIVERSE_AGE_DAYS) return readUniverseSnapshot(latest, dir);
  throw new AdapterError({
    code: 'config_missing', area: AREA,
    problem: `no universe snapshot: run npm run kite:instruments and npm run kite:universe${latest === null ? '' : ` (the latest, ${latest}, is more than ${MAX_UNIVERSE_AGE_DAYS} days old)`}`,
    hint: 'Build the day\'s universe first: npm run kite:instruments, then npm run kite:universe.',
  });
}

/**
 * The stocks of unfinished calls outside the universe, as members fetched by their saved token (bar_series.instrument_token):
 * every stock of either arm's calls in the frozen rule set's seals whose latest call has fewer than horizonSessions stored
 * bars after its data day, so its exit close is still to come. A stock that leaves F&O stays listed in the cash market
 * under the same token (expected; first seen at the 27 Oct 2026 expiry).
 */
async function unfinishedCallMembers(store, inUniverse, print) {
  if (typeof store.getSeals !== 'function' || RULE_SET.constantsHash === null) return [];
  const latest = new Map();
  for (const s of await store.getSeals({ ruleSetId: `rs-${RULE_SET.constantsHash.slice(0, 12)}` })) {
    const seal = JSON.parse(s.sealJson);
    const coin = coinDraw({ seal, u: (i) => coinU(s.hash, i) });
    for (const symbol of [...seal.buying, ...seal.selling].map((c) => c.symbol).concat(coin.buying, coin.selling)) {
      if (!inUniverse.has(symbol)) latest.set(symbol, seal.dataDate);
    }
  }
  const keyOf = (symbol) => `NSE:EQ:${symbol}:EQ`;
  const states = latest.size === 0 ? new Map() : await store.getSeriesStates({ instrumentKeys: [...latest.keys()].map(keyOf) });
  const out = [];
  for (const [symbol, D] of latest) {
    const state = states.get(keyOf(symbol));
    if (state === undefined) { print(`${symbol}: an unfinished call outside the universe, but no stored series gives its token`); continue; }
    const { bars } = await store.getBars({ instrumentKey: keyOf(symbol), from: addDays(D, 1) });
    if (bars.length < RULE_SET.constants['call-swing-1'].horizonSessions) out.push({ symbol, series: 'EQ', equity: { instrumentToken: state.instrumentToken } });
  }
  return out;
}

/** A read-only store with nothing in it, for a dry run that names no store. */
const EMPTY_VIEW = Object.freeze({
  kind: 'none', where: 'no store chosen: every stock plans a backfill', warnings: Object.freeze([]),
  async getSeriesStates() { return new Map(); },
  async getBars() { return { state: null, bars: [] }; },
});

function planText(symbol, plan, state) {
  if (plan.mode === 'skip') return `  ${symbol} · skip · up to date through ${state ? state.fetchedThrough : '-'}`;
  return `  ${symbol} · ${plan.mode} ${plan.from} to ${plan.to}`;
}

/**
 * Fetch, check and store final daily bars for the universe.
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, print?: (line: string) => void, fetchImpl?: typeof fetch,
 *   now?: () => number, sleep?: (ms: number) => Promise<unknown>, uuid?: () => string, store?: any,
 *   provenance?: 'observed'|'synthetic', universeDir?: string }} [options]
 * @returns {Promise<{ ok: boolean, runId: string | null, status: string, counts: Record<string, any>, errorCode?: string | null }>}
 */
export async function main({
  argv = process.argv.slice(2), env = process.env, print = console.log, fetchImpl = globalThis.fetch, now = Date.now, sleep = defaultSleep,
  uuid = randomUUID, store: injectedStore, provenance = 'observed', universeDir = UNIVERSE_DIR,
} = {}) {
  const args = parseFetchArgs(argv);
  const historyDays = historyDaysFrom(env);
  // 1. The run's instant, its IST date D and the latest final session.
  const asOfMs = now();
  const D = istDate(asOfMs);
  const endDate = endDateFor(asOfMs);
  const windowFrom = addDays(D, -historyDays);
  // 2. Storing Kite content needs the acknowledgement, checked before any network call.
  if (!args.dryRun) {
    const ack = readStorageAck(env);
    if (!ack.ok) {
      throw new AdapterError({ code: 'terms_not_acknowledged', area: AREA, problem: ack.reason,
        hint: 'Run npm run storage:ack yourself in a terminal; a --dry-run needs no acknowledgement.' });
    }
  }
  // 3. Kite settings and session (a dry run makes no Kite call).
  const auth = args.dryRun ? null : kiteAuth(env, asOfMs);
  // 4. The store, chosen explicitly; a dry run without one plans against an empty view.
  const kind = args.store ?? (String(env.MX_STORE ?? '').trim() || undefined);
  let store = injectedStore ?? null;
  if (store === null) {
    if (args.dryRun && kind === undefined) store = EMPTY_VIEW;
    else if (args.dryRun && kind === 'supabase') store = openSupabaseStore({ env, fetchImpl, now }).store;
    else store = await openHistoryStore({ kind: args.store, env, fetchImpl, now, warn: print });
  }
  if (!args.dryRun) await store.ready();
  // 5. The universe and the stocks of this run.
  const universe = universeFor(D, universeDir);
  const known = new Set(universe.members.map((m) => m.symbol));
  const unknownSymbols = args.symbols === null ? [] : args.symbols.filter((s) => !known.has(s));
  const members = universe.members.filter((m) => args.symbols === null || args.symbols.includes(m.symbol))
    .slice().sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
  if (unknownSymbols.length > 0) print(`Not in universe-${universe.date}: ${unknownSymbols.join(', ')}`);
  const extra = (await unfinishedCallMembers(store, known, print)).filter((m) => args.symbols === null || args.symbols.includes(m.symbol));
  if (extra.length > 0) print(`Also fetched for their unfinished calls, outside universe-${universe.date}: ${extra.map((m) => m.symbol).join(', ')}`);
  members.push(...extra);
  const planCtx = { D, endDate, asOfMs, forceReconcile: args.reconcile, historyDays };

  if (args.dryRun) {
    const states = await store.getSeriesStates();
    const counts = { members: members.length, backfill: 0, incremental: 0, reconcile: 0, skip: 0, unknownSymbols: unknownSymbols.length };
    print(`Daily bars plan · ${formatDate(D)} · final through ${formatDate(endDate)} · ${stocks(members.length)} of universe-${universe.date} · ${store.where}`);
    for (const member of members) {
      const state = states.get(memberInstrumentKey(member)) ?? null;
      const plan = planFor(state, planCtx);
      counts[plan.mode] += 1;
      print(planText(member.symbol, plan, state));
    }
    print('Dry run: nothing was fetched or written.');
    return { ok: true, runId: null, status: 'dry-run', counts };
  }

  // 6. The run log entry, then the universe mirror.
  const { runId } = await store.beginRun({
    runId: uuid(), job: 'daily-bars', sourceVersion: DAILY_BAR_POLICY.jobVersion, startedAt: asOfMs, leaseUntil: asOfMs + DAILY_BAR_POLICY.leaseMs,
    args: { reconcile: args.reconcile, symbols: args.symbols ?? [], historyDays },
  });
  const counts = {
    members: members.length, fetched: 0, skipped: 0, restated: 0, errors: 0, kiteRequests: 0, ohlcRequests: 0, barsNew: 0, barsRestated: 0,
    barsMissingInSource: 0, barsDroppedNotFinal: 0, barsWritten: 0, barsMarked: 0, universe: null, unknownSymbols: unknownSymbols.length,
    prunedUniverse: 0, prunedRuns: 0, checkedThrough: null, closeNotChecked: 0, logRetries: 0,
  };
  let status = 'failed';
  let errorCode = null;
  const entries = new Map();
  let unflushed = [];
  let flushAt = DAILY_BAR_POLICY.flushEveryMembers;
  /** Write the pending log entries (an upsert). On failure they stay pending, so a later flush writes them again. */
  const flush = async () => {
    if (unflushed.length === 0) return;
    const batch = unflushed;
    unflushed = [];
    try {
      await store.putFetchLog(batch.map((key) => entries.get(key)));
    } catch (error) {
      unflushed = [...batch, ...unflushed.filter((key) => !batch.includes(key))];
      throw error;
    }
  };
  const record = (key, entry) => {
    entries.set(key, entry);
    if (!unflushed.includes(key)) unflushed.push(key);
  };
  /**
   * The periodic flush, run between members and never inside one member's error
   * handling: a log write that fails is no stock's error. A failure the store
   * survives is reported and retried after the next 25 members and at the end of the run.
   */
  const flushEvery = async () => {
    if (unflushed.length < flushAt) return;
    try {
      await flush();
      flushAt = DAILY_BAR_POLICY.flushEveryMembers;
    } catch (error) {
      const code = knownCode(error);
      if (code === null || STORE_FATAL_CODES.includes(code)) throw error;
      flushAt = unflushed.length + DAILY_BAR_POLICY.flushEveryMembers;
      counts.logRetries += 1;
      print(`Fetch log not saved yet: ${code} · ${error.message}; it is saved again later in the run`);
    }
  };

  try {
    const mirrored = await store.putUniverseSnapshot(universeRowFor(universe, provenance));
    counts.universe = mirrored.status;
    print(`Universe ${universe.date} · ${stocks(universe.members.length)} · ${mirrored.status} in the ${store.kind} store`);
    const states = await store.getSeriesStates();
    let requestCounter = 0;
    const countingFetch = (url, init) => { requestCounter += 1; return fetchImpl(url, init); };
    const pacer = makePacer({ minIntervalMs: KITE_HIST_LIMITS.minIntervalMs, now, sleep });
    let lastRenewMs = asOfMs;
    let stopped = null;
    /** Final bars per stock as last written or read: key -> StoredBar[] ascending. */
    const tails = new Map();

    // 7. One stock at a time.
    for (const member of members) {
      if (now() - lastRenewMs >= DAILY_BAR_POLICY.leaseRenewMs) {
        await store.renewLease(runId, now() + DAILY_BAR_POLICY.leaseMs);
        lastRenewMs = now();
      }
      const key = memberInstrumentKey(member);
      const startedAt = iso(now());
      const state = states.get(key) ?? null;
      const plan = planFor(state, planCtx);
      if (plan.mode === 'skip') {
        counts.skipped += 1;
        record(key, { runId, instrumentKey: key, mode: 'skip', outcome: 'up_to_date', startedAt, finishedAt: iso(now()) });
        await flushEvery();
        continue;
      }
      const before = requestCounter;
      const log = {
        runId, instrumentKey: key, mode: plan.mode, requestedFrom: plan.from, requestedTo: plan.to, kiteRequests: 0, barsNew: 0, barsRestated: 0,
        barsMissingInSource: 0, barsDroppedNotFinal: 0, maxPriceScale: 0, restatement: null, startedAt,
      };
      try {
        const result = await fetchMember({ member, key, plan, log, store, auth, fetchImpl: countingFetch, pacer, sleep, now, D, endDate, windowFrom, historyDays, runId, provenance });
        log.kiteRequests = Math.min(requestCounter - before, 32767);
        counts.kiteRequests += requestCounter - before;
        counts.fetched += 1;
        if (result.outcome === 'restated') counts.restated += 1;
        counts.barsNew += log.barsNew;
        counts.barsRestated += log.barsRestated;
        counts.barsMissingInSource += log.barsMissingInSource;
        counts.barsDroppedNotFinal += log.barsDroppedNotFinal;
        counts.barsWritten += result.written;
        counts.barsMarked += result.marked;
        if (result.bars !== null) tails.set(key, result.bars);
        record(key, { ...log, outcome: result.outcome, finishedAt: iso(now()) });
      } catch (error) {
        const code = knownCode(error);
        if (code === null || STORE_FATAL_CODES.includes(code)) throw error;
        log.kiteRequests = Math.min(requestCounter - before, 32767);
        counts.kiteRequests += requestCounter - before;
        counts.errors += 1;
        print(`${member.symbol}: ${code} · ${error.message}`);
        record(key, {
          ...log, barsNew: 0, barsRestated: 0, barsMissingInSource: 0, restatement: null, outcome: 'error', errorCode: code, errorMessage: error.message, finishedAt: iso(now()),
        });
        const current = (await store.getSeriesStates({ instrumentKeys: [key] })).get(key) ?? null;
        if (current !== null) await store.appendBars({ state: { ...current, lastRunId: runId, lastOutcome: 'error' }, bars: [] });
        if (STOP_CODES.includes(code)) { stopped = code; break; }
      }
      await flushEvery();
    }

    // 8. Kite's previous close against each stock's latest stored close.
    let closeCheckFailed = false;
    if (stopped === null) {
      const finalStates = await store.getSeriesStates();
      const withBars = members.filter((m) => finalStates.has(memberInstrumentKey(m)));
      // Kite's previous close belongs to the latest session Kite has, the same one for every stock. A stock whose
      // latest stored bar is older than the latest stored session (its candle was not served yet), or whose fetch
      // failed in this run, would be compared with a later session's close: its bar is left as it is this run.
      let latestSession = null;
      for (const s of finalStates.values()) if (latestSession === null || s.lastSession > latestSession) latestSession = s.lastSession;
      const checkable = new Set(withBars.map((m) => memberInstrumentKey(m))
        .filter((key) => finalStates.get(key).lastSession === latestSession && entries.get(key)?.outcome !== 'error'));
      counts.closeNotChecked = withBars.length - checkable.size;
      for (const member of withBars) {
        const key = memberInstrumentKey(member);
        if (!tails.has(key)) {
          const state = finalStates.get(key);
          let { bars } = await store.getBars({ instrumentKey: key, from: addDays(state.lastSession, -60), include: 'all' });
          if (bars.filter((b) => b.missingInSourceSince === null).length < 2) bars = (await store.getBars({ instrumentKey: key, include: 'all' })).bars;
          tails.set(key, bars);
        }
      }
      let ohlc = null;
      if (checkable.size > 0) {
        let ohlcCounter = 0;
        try {
          ohlc = await fetchQuoteOhlc({
            keys: withBars.filter((m) => checkable.has(memberInstrumentKey(m))).map((m) => `NSE:${m.symbol}`),
            auth, pacer: makePacer({ minIntervalMs: QUOTE_OHLC_LIMITS.minIntervalMs, now, sleep }),
            fetchImpl: (url, init) => { ohlcCounter += 1; return fetchImpl(url, init); },
          });
        } catch (error) {
          const code = knownCode(error);
          if (code === null || STORE_FATAL_CODES.includes(code)) throw error;
          closeCheckFailed = true;
          print(`Close check skipped: ${code} · ${error.message}`);
        }
        counts.ohlcRequests = ohlcCounter;
      }
      let checkedThrough = null;
      let checkedStocks = 0;
      let finalThrough = null;
      for (const member of withBars) {
        const key = memberInstrumentKey(member);
        const state = finalStates.get(key);
        const live = tails.get(key).filter((b) => b.missingInSourceSince === null).sort(byDate).map((b) => ({ ...b }));
        if (finalThrough === null || state.lastSession > finalThrough) finalThrough = state.lastSession;
        const verdict = ohlc === null || !checkable.has(key) ? null : closeCheckFor(live, ohlc.get(`NSE:${member.symbol}`)?.close ?? null);
        if (verdict !== null) {
          const last = live[live.length - 1];
          // An unchecked close takes the first verdict. A matching close is final; a differing one can still
          // turn into matches once Kite's previous close is the candle's own session (it may not have rolled
          // over when the bar was first checked). A restated bar keeps differs and is otherwise reset to unchecked;
          // only the latest bar is checked again.
          if ((last.closeCheck === 'unchecked' && verdict.closeCheck !== 'unchecked') || (last.closeCheck === 'differs' && verdict.closeCheck === 'matches')) {
            const { updated } = await store.markBars({ instrumentKey: key, version: state.currentVersion, updates: [{ sessionDate: verdict.sessionDate, closeCheck: verdict.closeCheck }] });
            counts.barsMarked += updated;
            last.closeCheck = verdict.closeCheck;
          }
          const entry = entries.get(key);
          if (entry !== undefined) record(key, { ...entry, closeCheck: verdict.closeCheck });
        }
        const matched = live.filter((b) => b.closeCheck === 'matches').map((b) => b.sessionDate).sort();
        const latestMatch = matched.length > 0 ? matched[matched.length - 1] : null;
        if (latestMatch !== null && (checkedThrough === null || latestMatch > checkedThrough)) { checkedThrough = latestMatch; checkedStocks = 0; }
        if (latestMatch !== null && latestMatch === checkedThrough) checkedStocks += 1;
      }
      counts.checkedThrough = checkedThrough;

      // 9. Retention.
      const pruned = await store.prune({ universeBefore: windowFrom, runsBefore: addDays(D, -DAILY_BAR_POLICY.runsRetentionDays) });
      counts.prunedUniverse = pruned.universe;
      counts.prunedRuns = pruned.runs;
      status = counts.errors > 0 || closeCheckFailed ? 'partial' : 'ok';
      print(`Daily bars · run ${status} · ${stocks(members.length)}: ${formatCount(counts.fetched)} fetched, ${formatCount(counts.skipped)} up to date, `
        + `${formatCount(counts.restated)} restated, ${formatCount(counts.errors)} errors · ${formatCount(counts.kiteRequests)} candle requests · `
        + `${formatCount(counts.barsNew)} new bars, ${formatCount(counts.barsRestated)} restated, ${formatCount(counts.barsMissingInSource)} missing in source, `
        + `${formatCount(counts.barsDroppedNotFinal)} not final yet`);
      if (counts.closeNotChecked > 0 && latestSession !== null) {
        print(`Close check · ${stocks(counts.closeNotChecked)} not checked this run: latest bar before ${formatDate(latestSession)}, or the fetch failed`);
      }
      if (checkedThrough !== null) print(`Daily bars · checked through ${formatDate(checkedThrough)} · ${formatCount(checkedStocks)}/${formatCount(members.length)} stocks`);
      else print(`Daily bars · final through ${formatDate(finalThrough ?? endDate)} · close not yet checked`);
    } else {
      errorCode = stopped;
      status = 'failed';
      print(`Daily bars · run stopped · ${stopped} · ${formatCount(counts.fetched)} of ${stocks(members.length)} fetched; run again after fixing it`);
    }
  } catch (error) {
    errorCode = knownCode(error) ?? 'unexpected';
    status = 'failed';
    try { await flush(); } catch { /* the original error is reported */ }
    try { await store.finishRun({ runId, status, counts, errorCode }); } catch { /* the original error is reported */ }
    throw error;
  }
  // 10. The log and the run's end.
  try {
    await flush();
  } catch (error) {
    try { await store.finishRun({ runId, status: 'failed', counts, errorCode: knownCode(error) ?? 'unexpected' }); } catch { /* the original error is reported */ }
    throw error;
  }
  await store.finishRun({ runId, status, counts, errorCode });
  return { ok: status === 'ok', runId, status, counts, errorCode };
}

function newBar(row, retrievedAt, runId, provenance) {
  return {
    sessionDate: row.date, open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume, closeCheck: 'unchecked',
    missingInSourceSince: null, revision: 1, firstRetrievedAt: retrievedAt, retrievedAt, runId, provenance,
  };
}

function seriesState({ member, key, version, bars, endDate, fetchedAt, lastReconcileAt, runId, outcome, provenance }) {
  const dates = bars.map((b) => b.sessionDate).sort();
  const last = dates[dates.length - 1];
  return {
    instrumentKey: key, symbol: member.symbol, instrumentToken: member.equity.instrumentToken, currentVersion: version, fingerprint: barsFingerprint(bars),
    firstSession: dates[0], lastSession: last, fetchedThrough: endDate > last ? endDate : last, fetchedAt, lastReconcileAt, lastRunId: runId,
    lastOutcome: outcome, provenance,
  };
}

/**
 * Refuse a Kite answer that leaves out every stored bar of its window, or more than
 * MAX_MISSING_SHARE of them and more than one: such an answer is taken as a failed
 * request (http_error, nothing written or marked), not as bars missing in source.
 * Bars already marked missing are not counted.
 * @param {any[]} stored the current version's bars
 * @param {{ date: string }[]} rows the parsed answer
 * @param {{ from: string, to: string }} window the requested range
 */
export function assertAnswerCovers(stored, rows, window) {
  const held = stored.filter((b) => b.sessionDate >= window.from && b.sessionDate <= window.to && b.missingInSourceSince === null);
  if (held.length === 0) return;
  const answered = new Set(rows.map((r) => r.date));
  const left = held.filter((b) => !answered.has(b.sessionDate)).length;
  const hint = 'Nothing was written or marked for this stock; it is fetched again next run. If Kite keeps answering this way, check the stock\'s token in the universe.';
  if (rows.length === 0) {
    throw new AdapterError({ code: 'http_error', area: 'Kite historical candles', hint,
      problem: `Kite returned no candles for a window holding ${formatCount(held.length)} stored bars (${window.from} to ${window.to})` });
  }
  if (left > Math.max(1, Math.floor(held.length * MAX_MISSING_SHARE))) {
    throw new AdapterError({ code: 'http_error', area: 'Kite historical candles', hint,
      problem: `Kite left out ${formatCount(left)} of the ${formatCount(held.length)} stored bars of ${window.from} to ${window.to}` });
  }
}

/**
 * Fetch one stock and write what changed. Returns the outcome, the rows written and
 * marked, and the version's bars afterwards (null when nothing is stored).
 */
async function fetchMember(ctx) {
  const { member, key, plan, log, store, auth, fetchImpl, pacer, sleep, now, D, endDate, windowFrom, historyDays, runId, provenance } = ctx;
  const fetchRange = async (from, to) => {
    const got = await fetchDayCandles({ token: member.equity.instrumentToken, from, to, auth, fetchImpl, pacer, sleep, now });
    const parsed = parseDayCandles(got.candles, { endDate });
    log.barsDroppedNotFinal += parsed.droppedNotFinal;
    log.maxPriceScale = Math.max(log.maxPriceScale, parsed.maxScale);
    return { rows: parsed.rows, retrievedAt: iso(got.retrievedAtMs) };
  };
  let fetched = await fetchRange(plan.from, plan.to);
  const current = await store.getBars({ instrumentKey: key, include: 'all' });
  const state = current.state;
  const stored = [...current.bars].sort(byDate);

  if (state === null) {
    if (fetched.rows.length === 0) return { outcome: 'no_new_session', written: 0, marked: 0, bars: null };
    const bars = fetched.rows.map((row) => newBar(row, fetched.retrievedAt, runId, provenance));
    const next = seriesState({ member, key, version: 1, bars, endDate, fetchedAt: fetched.retrievedAt, lastReconcileAt: fetched.retrievedAt, runId, outcome: 'ok', provenance });
    const { written } = await store.replaceSeries({ state: next, bars });
    log.barsNew = bars.length;
    return { outcome: 'ok', written, marked: 0, bars };
  }

  let mode = plan.mode;
  let window = { from: plan.from, to: plan.to };
  assertAnswerCovers(stored, fetched.rows, window);
  if (mode === 'incremental') {
    const overlap = diffWindow(stored, fetched.rows, window);
    if (overlap.restatedPairs.length === 0) return appendAndMark({ ...ctx, state, stored, diff: overlap, fetched, reconciled: false });
    // A restatement inside the overlap: check the whole window.
    mode = 'reconcile';
    window = { from: windowFrom, to: endDate };
    log.mode = 'reconcile';
    log.requestedFrom = window.from;
    log.requestedTo = window.to;
    fetched = await fetchRange(window.from, window.to);
    assertAnswerCovers(stored, fetched.rows, window);
  }
  const diff = diffWindow(stored, fetched.rows, window);
  const trim = state.firstSession < addDays(D, -(historyDays + DAILY_BAR_POLICY.trimSlackDays));
  if (diff.restatedPairs.length === 0 && !trim) return appendAndMark({ ...ctx, state, stored, diff, fetched, reconciled: true });

  // A new version: the fetched window plus stored bars of the window Kite no longer returns.
  const storedBy = new Map(stored.map((b) => [b.sessionDate, b]));
  const fetchedDates = new Set(fetched.rows.map((r) => r.date));
  const bars = [];
  let fresh = 0;
  let restated = 0;
  let missing = 0;
  for (const row of fetched.rows) {
    const old = storedBy.get(row.date);
    if (old === undefined) {
      bars.push(newBar(row, fetched.retrievedAt, runId, provenance));
      fresh += 1;
    } else if (!sameBar(old, row)) {
      // A restated bar is checked again only while it is the latest; an older one never is. A differs mark
      // therefore survives the restatement (a split adjustment does not add a missed closing auction), so a
      // known-bad candle stays a gap in history (D04); any other mark is reset to unchecked.
      bars.push({
        ...newBar(row, fetched.retrievedAt, runId, provenance), revision: old.revision + 1, firstRetrievedAt: old.firstRetrievedAt,
        closeCheck: old.closeCheck === 'differs' ? 'differs' : 'unchecked',
      });
      restated += 1;
    } else {
      bars.push({ ...old, missingInSourceSince: null, retrievedAt: fetched.retrievedAt, runId });
    }
  }
  for (const old of stored) {
    if (old.sessionDate < window.from || old.sessionDate > window.to || fetchedDates.has(old.sessionDate)) continue;
    if (old.missingInSourceSince === null) missing += 1;
    bars.push({ ...old, missingInSourceSince: old.missingInSourceSince ?? D, runId });
  }
  if (bars.length === 0) return { outcome: 'no_new_session', written: 0, marked: 0, bars: stored };
  bars.sort(byDate);
  const outcome = restated > 0 ? 'restated' : fresh > 0 ? 'ok' : 'no_new_session';
  const next = seriesState({
    member, key, version: state.currentVersion + 1, bars, endDate, fetchedAt: fetched.retrievedAt, lastReconcileAt: fetched.retrievedAt, runId, outcome, provenance,
  });
  const { written } = await store.replaceSeries({ state: next, bars });
  log.barsNew = fresh;
  log.barsRestated = restated;
  log.barsMissingInSource = missing;
  if (restated > 0) {
    const restatedDates = diff.restatedPairs.map((p) => p.fetched.date).sort();
    log.restatement = { ...classifyRestatement(diff.restatedPairs), from: restatedDates[0], to: restatedDates[restatedDates.length - 1] };
  }
  return { outcome, written, marked: 0, bars };
}

/** Append new sessions and mark bars missing in source (or back in it) on the current version. */
async function appendAndMark({ member, key, store, endDate, D, runId, provenance, log, state, stored, diff, fetched, reconciled }) {
  const fresh = diff.newRows.map((row) => newBar(row, fetched.retrievedAt, runId, provenance));
  const all = [...stored, ...fresh].sort(byDate);
  const outcome = fresh.length > 0 ? 'ok' : 'no_new_session';
  const next = seriesState({
    member, key, version: state.currentVersion, bars: all, endDate, fetchedAt: fetched.retrievedAt,
    lastReconcileAt: reconciled ? fetched.retrievedAt : state.lastReconcileAt, runId, outcome, provenance,
  });
  const { written } = await store.appendBars({ state: next, bars: fresh });
  const updates = [
    ...diff.missingInSource.map((b) => ({ sessionDate: b.sessionDate, missingInSourceSince: D })),
    ...diff.reappeared.map((b) => ({ sessionDate: b.sessionDate, missingInSourceSince: null })),
  ];
  let marked = 0;
  if (updates.length > 0) marked = (await store.markBars({ instrumentKey: key, version: state.currentVersion, updates })).updated;
  log.barsNew = fresh.length;
  log.barsMissingInSource = diff.missingInSource.length;
  const changed = new Map(updates.map((u) => [u.sessionDate, u.missingInSourceSince]));
  const bars = all.map((b) => (changed.has(b.sessionDate) ? { ...b, missingInSourceSince: changed.get(b.sessionDate) } : b));
  return { outcome, written, marked, bars };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then((result) => { process.exitCode = result.ok ? 0 : 1; }).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
