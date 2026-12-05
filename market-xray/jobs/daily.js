#!/usr/bin/env node
// npm run daily -- --store local|supabase (--due | --step fetch|seal|card|no-session|beat|backfill --day YYYY-MM-DD)
//
// The NSE chain's unattended day (eng review A1, A3, Q3, O5; D2, D9, D10, D18). Every scheduled run calls --due:
// it reads the IST clock, the hand-typed holiday file (holidays/nse-<year>.json) and the job_steps table, and does
// each step that is due and not yet recorded, in this order:
// - beat: one heartbeat row a calendar day, so the free store never pauses (design step 7);
// - fetch D, then seal D, until the cutoff, 08:45 IST on the session after D (D9). D is today from 19:30 IST on a
//   session day, else the previous session. fetch stores D's NSE universe and bars, back-adjusts a split, and keeps
//   D's possible corporate actions in its step detail; seal runs the scan with the expected D (D18), the cutoff and
//   those actions, and sends an alert when the scan's D differs;
// - from 08:50 IST on a session day, the card of the previous session, then the watchdog ping (design steps 8–9);
//   on any other day, 'no-session' logs the weekend or holiday and pings;
// - on a listed special session (Muhurat), the evening fetch stores its files; nothing is sealed, since the
//   calendar reads it as a short session (Q3).
// --step backfill --day D (T12, D20) runs fetch for every session from 400 sessions before D through D that is not yet
// recorded, oldest first, and stops at the first failure (an honest client stops when refused, D5); it resumes where
// it stopped. A fetch also stores bars for the stocks called in the last 8 sessions' seals, so a call whose stock left
// the F&O list keeps its prices until it settles.
// A day is a session when it is a weekday not on the list. Without the current year's list every weekday is a
// session, and the card says so (D2). A step that fails, or a file not yet published, is left unrecorded, so the
// next run tries it again; the run exits 1 when a step failed. --step runs one step by hand without the clock's
// gating; the store still refuses a seal after its cutoff.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays, divRoundHalfAway } from '../src/exact.js';
import { formatDate, istDate, istInstant, istParts, parseDate } from '../src/time.js';
import { SEP } from '../src/text.js';
import { buildSessionCalendar } from '../src/calendar.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { NSE_RULE_SET } from '../src/rule-sets.js';
import { COSTS } from '../src/costs.js';
import { callLedger, coinDraw } from '../src/ledger.js';
import { backAdjust, detectActions } from '../src/corporate-actions.js';
import { AdapterError, isAdapterError } from '../adapters/errors.js';
import { openHistoryStore } from '../adapters/storage/store.js';
import { JOB_STEP_JOBS } from '../adapters/storage/rows.js';
import { coinU, sha256Hex } from '../adapters/kite/files.js';
import { barsFingerprint, universeRowFor } from '../adapters/kite/daily-bars.js';
import { memberInstrumentKey } from '../adapters/kite/universe.js';
import { makeArchive } from '../adapters/nse/archive.js';
import { buildNseUniverse, canonicalNseUniverseJson, parseNseUniverse } from '../adapters/nse/universe.js';
import { cardText, deliverMorning, pingMonitor, sendTelegram } from '../adapters/notify.js';
import { main as scanMain, ruleSetIdentity } from './scan.js';
import { addCallBars } from './calls.js';
import { loadSeries, storedUniverse } from './history.js';

export const HOLIDAYS_DIR = fileURLToPath(new URL('../holidays/', import.meta.url));
const USAGE = 'npm run daily -- --store local|supabase (--due | --step fetch|seal|card|no-session|beat|backfill --day YYYY-MM-DD)';
const AREA = 'daily job';
const STEPS = Object.freeze(['fetch', 'seal', 'card', 'no-session', 'beat', 'backfill']);
/** Sessions a backfill reaches back (design step 2); years without a holiday list count every weekday. */
export const BACKFILL_SESSIONS = 400;
/** Seals whose calls may still be open: the call's horizon is 5 full sessions after its entry (call-swing-1). */
const OPEN_CALL_SESSIONS = 8;
const SEAL_FROM = 19 * 60 + 30;
const CARD_FROM = 8 * 60 + 50;

const usage = (problem) => new AdapterError({ code: 'config_invalid', area: AREA, problem, hint: `Usage: ${USAGE}` });

/** The command line of npm run daily. Unknown flags are refused. */
export function parseDailyArgs(argv) {
  const out = { store: undefined, due: false, step: undefined, day: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--') continue;
    if (arg === '--due') { out.due = true; continue; }
    const flag = ['--store', '--step', '--day'].find((f) => arg === f || arg.startsWith(`${f}=`));
    if (flag === undefined) throw usage(`unknown argument ${arg.slice(0, 30)}`);
    const value = arg === flag ? argv[(i += 1)] : arg.slice(flag.length + 1);
    if (value === undefined || String(value).trim() === '' || String(value).startsWith('--')) throw usage(`${flag} needs a value`);
    out[flag.slice(2)] = String(value).trim();
  }
  if (out.due === (out.step !== undefined)) throw usage('give either --due or --step');
  if (out.step !== undefined) {
    if (!STEPS.includes(out.step)) throw usage(`unknown step ${out.step.slice(0, 20)}`);
    if (out.day === undefined) throw usage('--step needs --day');
    parseDate(out.day, { kind: 'DailyArgs', field: '--day' });
  } else if (out.day !== undefined) throw usage('--day goes with --step');
  return out;
}

/** A year's hand-typed holiday file: { holidays, special } maps of date to name, or null when there is no file. */
export function loadHolidays(year, dir = HOLIDAYS_DIR) {
  const file = join(dir, `nse-${year}.json`);
  if (!existsSync(file)) return null;
  const x = JSON.parse(readFileSync(file, 'utf8'));
  if (x.exchange !== 'NSE' || x.year !== year) throw new TypeError(`${file} is not NSE's ${year} list`);
  const dates = (key) => new Map((x[key] ?? []).map(({ date, name }) => {
    parseDate(date, { kind: 'NseHolidays', field: key });
    if (!date.startsWith(`${year}-`) || typeof name !== 'string' || name === '') throw new TypeError(`${file}: ${key} entry ${date} is not a named ${year} date`);
    return [date, name];
  }));
  return { holidays: dates('holidays'), special: dates('specialSessions') };
}

/** Sessions from the holiday lists by year (a missing year is null): every weekday not listed as a holiday. */
export function tradingDays(lists) {
  const list = (d) => lists.get(Number(d.slice(0, 4))) ?? null;
  const holiday = (d) => list(d)?.holidays.get(d) ?? null;
  const isSession = (d) => {
    const w = new Date(`${d}T00:00:00Z`).getUTCDay();
    return w !== 0 && w !== 6 && holiday(d) === null;
  };
  const step = (d, n) => {
    let x = addDays(d, n);
    while (!isSession(x)) x = addDays(x, n);
    return x;
  };
  return { isSession, holiday, prev: (d) => step(d, -1), next: (d) => step(d, 1), special: (d) => list(d)?.special.get(d) ?? null, listed: (d) => list(d) !== null };
}

/** The seal cutoff of data day D: 08:45 IST on the next session (D9). */
export const cutoffFor = (days, D) => new Date(istInstant(days.next(D), 8, 45)).toISOString();

/**
 * The steps due at an instant and not in `done` ('<job> <day> <step>'), in run order.
 * @param {{ nowMs: number, days: ReturnType<typeof tradingDays>, done: Set<string> }} args
 * @returns {{ job: 'daily'|'heartbeat', day: string, step: string }[]}
 */
export function dueSteps({ nowMs, days, done }) {
  const today = istDate(nowMs);
  const { hour, minute } = istParts(nowMs);
  const hm = hour * 60 + minute;
  const out = [];
  const add = (job, day, step) => { if (!done.has(`${job} ${day} ${step}`)) out.push({ job, day, step }); };
  add('heartbeat', today, 'beat');
  const D = days.isSession(today) && hm >= SEAL_FROM ? today : days.prev(today);
  if (nowMs < istInstant(days.next(D), 8, 45)) {
    add('daily', D, 'fetch');
    add('daily', D, 'seal');
  }
  if (!days.isSession(today) && days.special(today) !== null && hm >= SEAL_FROM) add('daily', today, 'fetch');
  if (hm >= CARD_FROM) {
    if (days.isSession(today)) add('daily', days.prev(today), 'card');
    else add('daily', today, 'no-session');
  }
  return out;
}

/** Each symbol's possible corporate-action dates, from every recorded fetch step. */
async function possibleActions(store) {
  const out = {};
  for (const s of await store.getJobSteps({ job: 'daily', step: 'fetch' })) for (const symbol of s.detail.possible ?? []) (out[symbol] ??= []).push(s.day);
  return out;
}

async function alert(ctx, text) {
  try {
    await sendTelegram({ token: ctx.env.TELEGRAM_BOT_TOKEN, chatId: ctx.env.TELEGRAM_CHAT_ID, text, fetchImpl: ctx.fetchImpl });
  } catch (error) {
    ctx.print(`The alert was not sent: ${error?.message ?? error}`);
  }
}

/** Store D's NSE universe and every member's bar of D; a split restates the stock's earlier bars as a new version. */
async function fetchStep(ctx, D) {
  const fo = await ctx.archive.fetchDay('fo', D);
  if (fo.status === 'absent') return { done: false, note: `no F&O file for ${D} yet` };
  const cm = await ctx.archive.fetchDay('cm', D);
  if (cm.status === 'absent') return { done: false, note: `no CM file for ${D} yet` };
  const at = new Date(ctx.now()).toISOString();
  const draft = buildNseUniverse({ fo, builtAt: at });
  const universe = { ...draft, contentHash: sha256Hex(canonicalNseUniverseJson(draft)) };
  const prevRow = await ctx.store.getUniverseSnapshot({ onOrBefore: addDays(D, -1) });
  const foPrev = prevRow === null ? [] : parseNseUniverse(prevRow.document).members
    .flatMap((m) => m.futures.map((f) => ({ FinInstrmTp: 'STF', FinInstrmId: f.id, NewBrdLotQty: String(f.lotSize) })));
  await ctx.store.putUniverseSnapshot(universeRowFor(universe, 'observed'));
  const actions = detectActions({ date: D, foPrev, foCur: fo.records, cm: cm.records, constants: ctx.ruleSet.constants['corporate-actions-1'] });
  const splits = new Map(actions.filter((a) => a.kind === 'split_or_bonus').map((a) => [a.symbol, a]));
  const eq = new Map(cm.records.filter((r) => r.SctySrs === 'EQ').map((r) => [r.TckrSymb, r]));
  const runId = randomUUID();
  const members = universe.members.map((m) => m.symbol);
  const called = (await recentCalls(ctx, D)).filter((symbol) => !members.includes(symbol));
  let written = 0;
  for (const symbol of [...members, ...called]) {
    const r = eq.get(symbol);
    if (r === undefined || Number(r.TtlTradgVol) === 0) continue;
    const member = { symbol, series: 'EQ' };
    const instrumentKey = memberInstrumentKey(member);
    const { state, bars } = await ctx.store.getBars({ instrumentKey, include: 'all' });
    if (bars.some((b) => b.sessionDate === D)) continue; // stored by an earlier run of this step
    const bar = { sessionDate: D, open: r.OpnPric, high: r.HghPric, low: r.LwPric, close: r.ClsPric, volume: Number(r.TtlTradgVol), closeCheck: 'unchecked',
      missingInSourceSince: null, revision: 1, firstRetrievedAt: cm.retrievedAt, retrievedAt: cm.retrievedAt, runId, provenance: 'observed' };
    const split = state === null ? undefined : splits.get(member.symbol);
    const all = [...(split === undefined ? bars : backAdjust(bars, split)), bar].sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1));
    const next = { instrumentKey, symbol: member.symbol, instrumentToken: Number(r.FinInstrmId), fingerprint: barsFingerprint(all),
      currentVersion: state === null ? 1 : state.currentVersion + (split === undefined ? 0 : 1), firstSession: all[0].sessionDate, lastSession: all.at(-1).sessionDate,
      fetchedThrough: all.at(-1).sessionDate, fetchedAt: at, lastRunId: runId, lastOutcome: split === undefined ? 'ok' : 'restated', provenance: 'observed' };
    if (state === null || split !== undefined) await ctx.store.replaceSeries({ state: next, bars: all });
    else await ctx.store.appendBars({ state: next, bars: [bar] });
    written += 1;
  }
  const possible = actions.filter((a) => a.kind === 'possible_corporate_action').map((a) => a.symbol);
  const detail = { members: universe.members.length, bars: written, splits: [...splits.values()].map((a) => `${a.symbol} ${a.factor.num}/${a.factor.den}`), possible,
    revisions: actions.filter((a) => a.kind === 'lot_revision').length };
  if (called.length > 0) detail.called = called;
  return { done: true, detail, note: `${written} bars for ${universe.members.length} members${called.length > 0 ? ` and ${called.length} called stocks` : ''}${detail.splits.length > 0 ? `${SEP}split ${detail.splits.join(', ')}` : ''}`
    + `${possible.length > 0 ? `${SEP}possible corporate action ${possible.join(', ')}` : ''}` };
}

/** The stocks of both arms' calls in the seals of the last OPEN_CALL_SESSIONS sessions before D. */
async function recentCalls(ctx, D) {
  let from = D;
  for (let i = 0; i < OPEN_CALL_SESSIONS; i += 1) from = ctx.days.prev(from);
  const seals = (await ctx.store.getSeals({ ruleSetId: ruleSetIdentity(ctx.ruleSet).ruleSetId })).filter((s) => s.dataDate >= from && s.dataDate < D);
  return [...new Set(seals.flatMap(({ sealJson, hash }) => {
    const seal = JSON.parse(sealJson);
    const coin = coinDraw({ seal, u: (i) => coinU(hash, i) });
    return [...seal.buying, ...seal.selling].map((c) => c.symbol).concat(coin.buying, coin.selling);
  }))].sort();
}

/** Seal D through the scan, which must find D itself (D18). */
async function sealStep(ctx, D) {
  const r = await scanMain({ argv: [], env: ctx.env, print: ctx.print, now: ctx.now, store: ctx.store, ruleSet: ctx.ruleSet, expectedD: D,
    cutoffAt: cutoffFor(ctx.days, D), corporateActions: await possibleActions(ctx.store) });
  if (r.mismatch !== undefined) {
    await alert(ctx, `Market X-Ray: data day ${formatDate(D)} was expected, but the stored bars give ${r.mismatch.saw === null ? 'none' : formatDate(r.mismatch.saw)}. Nothing is sealed.`);
  }
  if (!r.ok) return { done: false, failed: true, note: 'the scan sealed nothing' };
  return { done: true, detail: r.sealed ? { hash: r.hash } : { alreadySealed: true } };
}

/** Each arm's calls that closed on `day`. */
async function settledOn(ctx, stored, day) {
  const asOfMs = ctx.now();
  const asOf = new Date(asOfMs).toISOString();
  const { series, rows } = await loadSeries(ctx.store, await storedUniverse(ctx.store, istDate(asOfMs), AREA), asOfMs);
  if (series.size === 0) return null;
  const seals = stored.map((s) => ({ seal: JSON.parse(s.sealJson), hash: s.hash, insertedAt: s.insertedAt }));
  await addCallBars(ctx.store, rows, seals.flatMap(({ seal, hash }) => {
    const coin = coinDraw({ seal, u: (i) => coinU(hash, i) });
    return [...seal.buying, ...seal.selling].map((c) => c.symbol).concat(coin.buying, coin.selling);
  }));
  const calendar = buildSessionCalendar([...series.values()], { asOf, definition: PROPOSED_COMPARISON });
  const ledger = callLedger({ asOf, seals, bars: Object.fromEntries(rows), calendar, constants: ctx.ruleSet.constants, costs: COSTS, u: coinU,
    voids: await possibleActions(ctx.store) });
  const arm = (a) => {
    const closed = a.calls.filter((c) => c.status === 'closed' && c.exit.date === day);
    const count = (result) => closed.filter((c) => c.result === result).length;
    return { closed: closed.length, correct: count('correct'), incorrect: count('incorrect'), flat: count('flat'),
      afterCostMeanPpm: closed.length === 0 ? 0 : divRoundHalfAway(closed.reduce((s, c) => s + c.afterCostReturnPpm, 0), closed.length) };
  };
  return { day, scanner: arm(ledger.scanner), coin: ledger.coin === null ? null : arm(ledger.coin) };
}

/** Post the card of data day Dc, or that it was not sealed, then ping the watchdog. */
async function cardStep(ctx, Dc) {
  const stored = await ctx.store.getSeals({ ruleSetId: ruleSetIdentity(ctx.ruleSet).ruleSetId });
  const row = stored.find((s) => s.dataDate === Dc);
  let text;
  if (row === undefined) {
    const fetched = (await ctx.store.getJobSteps({ job: 'daily', day: Dc, step: 'fetch' })).length > 0;
    text = `Market X-Ray${SEP}data day ${formatDate(Dc)}\nData day ${formatDate(Dc)} not sealed: ${fetched ? 'the scan sealed nothing; read the job log' : 'no NSE file'}.`;
  } else {
    const seal = JSON.parse(row.sealJson);
    const unavailable = Object.entries(seal.reasons).filter(([, r]) => r.buying.reason === 'corporate_action').map(([symbol]) => ({ symbol, reason: 'possible corporate action' }));
    text = cardText({ dataDate: Dc, buying: seal.buying, selling: seal.selling, unavailable, settled: await settledOn(ctx, stored, Dc) });
  }
  if (ctx.listMissing !== null) text += `\n\nNo NSE holiday list for ${ctx.listMissing}: every weekday is read as a session. Type holidays/nse-${ctx.listMissing}.json.`;
  const sent = await deliverMorning({ text, token: ctx.env.TELEGRAM_BOT_TOKEN, chatId: ctx.env.TELEGRAM_CHAT_ID, pingUrl: ctx.env.HEALTHCHECK_PING_URL, fetchImpl: ctx.fetchImpl });
  return { done: true, detail: { sealed: row !== undefined, pinged: sent.pinged }, note: `card sent${sent.pinged ? '' : `${SEP}ping failed: ${sent.pingError}`}` };
}

/** A day with no session: log the weekend or holiday and ping the watchdog. */
async function noSessionStep(ctx, day) {
  await pingMonitor({ url: ctx.env.HEALTHCHECK_PING_URL, fetchImpl: ctx.fetchImpl });
  const name = ctx.days.holiday(day);
  return { done: true, detail: name === null ? { reason: 'weekend' } : { reason: 'holiday', name }, note: name ?? 'weekend' };
}

const RUNNERS = Object.freeze({ fetch: fetchStep, seal: sealStep, card: cardStep, 'no-session': noSessionStep, beat: async () => ({ done: true }) });

/** Run steps in order, recording each one done; a seal waits for its day's fetch. */
async function runSteps(ctx, steps, { stopOnFailure = false } = {}) {
  const results = [];
  const unfetched = new Set();
  for (const s of steps) {
    let r;
    if (s.step === 'seal' && unfetched.has(s.day)) r = { done: false, note: 'waiting for the files' };
    else {
      try {
        r = await RUNNERS[s.step](ctx, s.day);
        if (r.done) await ctx.store.putJobStep({ job: s.job, day: s.day, step: s.step, detail: r.detail ?? {} });
      } catch (error) {
        r = isAdapterError(error, 'already_sealed') && r?.done ? r : { done: false, failed: true, note: error?.message ?? String(error) };
      }
    }
    if (s.step === 'fetch' && !r.done) unfetched.add(s.day);
    const status = r.done ? 'done' : r.failed ? 'failed' : 'waiting';
    ctx.print(`${s.job} ${s.day} ${s.step}: ${status}${r.note ? `${SEP}${r.note}` : ''}`);
    results.push({ ...s, status });
    if (stopOnFailure && status === 'failed') break;
  }
  return results;
}

/**
 * Run the due steps, or one step by hand.
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, print?: (line: string) => void, now?: () => number, store?: any,
 *   ruleSet?: typeof NSE_RULE_SET, archive?: { fetchDay: Function }, fetchImpl?: typeof fetch, holidaysDir?: string }} [options]
 * @returns {Promise<{ ok: boolean, results: { job: string, day: string, step: string, status: 'done'|'waiting'|'failed' }[] }>}
 */
export async function main({ argv = process.argv.slice(2), env = process.env, print = console.log, now = Date.now, store: injectedStore, ruleSet = NSE_RULE_SET,
  archive, fetchImpl = globalThis.fetch, holidaysDir = HOLIDAYS_DIR } = {}) {
  const args = parseDailyArgs(argv);
  const nowMs = now();
  const year = Number(istDate(nowMs).slice(0, 4));
  const lists = new Map([year - 1, year, year + 1].map((y) => [y, loadHolidays(y, holidaysDir)]));
  const listMissing = lists.get(year) === null ? year : null;
  if (listMissing !== null) print(`No NSE holiday list for ${year} (holidays/nse-${year}.json): every weekday is read as a session.`);
  const store = injectedStore ?? await openHistoryStore({ kind: args.store, env, now, warn: print, chain: 'nse' });
  await store.ready();
  const days = tradingDays(lists);
  const ctx = { store, days, archive: archive ?? makeArchive({ fetchImpl, now }), ruleSet, env, now, print, fetchImpl, listMissing };
  let steps;
  const done = new Set();
  for (const job of JOB_STEP_JOBS) for (const s of await store.getJobSteps({ job })) done.add(`${s.job} ${s.day} ${s.step}`);
  if (args.step === 'backfill') {
    if (args.day > istDate(nowMs)) throw usage(`--day ${args.day} is after today`);
    let from = args.day;
    for (let i = 1; i < BACKFILL_SESSIONS; i += 1) from = days.prev(from);
    steps = [];
    for (let d = days.isSession(from) ? from : days.next(from); d <= args.day; d = days.next(d)) if (!done.has(`daily ${d} fetch`)) steps.push({ job: 'daily', day: d, step: 'fetch' });
    print(`Backfill ${from} to ${args.day}: ${steps.length} sessions to fetch, ${BACKFILL_SESSIONS - steps.length} already stored; about ${Math.ceil(steps.length * 2 * 3 / 60)} minutes at one file every 3 s.`);
    const results = await runSteps(ctx, steps, { stopOnFailure: true });
    return { ok: results.every((r) => r.status !== 'failed'), results };
  }
  if (args.due) {
    steps = dueSteps({ nowMs, days, done });
  } else steps = [{ job: args.step === 'beat' ? 'heartbeat' : 'daily', day: args.day, step: args.step }];
  const results = await runSteps(ctx, steps);
  return { ok: results.every((r) => r.status !== 'failed'), results };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then((result) => { process.exitCode = result.ok ? 0 : 1; }).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
