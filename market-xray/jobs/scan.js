#!/usr/bin/env node
// npm run scan -- --store local|supabase [--dry-run]
//
// Seals the slice 5 scan of the data day D into the store (SPEC.md §17). D is the latest
// full session whose daily bars are final; the universe is D's snapshot, or the latest one
// at most 3 days older; ticks come from the instrument lists in data/kite (MASTER), or, for a
// rule set with NSE sources, from NSE's price slabs on the stored NSE bars (D6). The
// scan stops when fewer than 95% of the members have D's bar, and refuses to seal while
// the rule set is not frozen or its constants differ from the pinned hash. A day already
// sealed prints its seal and exits 0. --dry-run writes nothing and works before the
// freeze. A seal's hash is SHA-256 of its canonical JSON followed by the previous seal's
// hash, so each rule set's seals form one chain. Makes no Kite call.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContractError } from '../src/errors.js';
import { formatPrice } from '../src/price.js';
import { addDays } from '../src/exact.js';
import { formatDate, istDate, parseInstant } from '../src/time.js';
import { SEP, formatCount } from '../src/text.js';
import { buildSessionCalendar, confirmedShortIndexes } from '../src/calendar.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { RULE_SET } from '../src/rule-sets.js';
import { canonicalJson } from '../src/canonical.js';
import { dataDay, scanDay } from '../src/scan.js';
import { slabTicks } from '../src/ticks.js';
import { unavailableOn } from '../src/corporate-actions.js';
import { AdapterError, isAdapterError } from '../adapters/errors.js';
import { openHistoryStore } from '../adapters/storage/store.js';
import { DATA_DIR, loadMaster, sha256Hex } from '../adapters/kite/files.js';
import { monthTickSchedule } from '../adapters/kite/master.js';
import { MAX_UNIVERSE_AGE_DAYS } from '../adapters/kite/daily-bars.js';
import { loadSeries, storedUniverse } from './history.js';

const USAGE = 'npm run scan -- --store local|supabase [--dry-run]';
const AREA = 'scan';
/** The previous hash of a rule set's first seal. */
export const GENESIS_HASH = '0'.repeat(64);
const GATE_ORDER = Object.freeze(['shortlisted', 'outside_shortlist', 'coverage', 'stock_error', 'corporate_action', 'illiquid', 'volume', 'no_zone', 'tick_unknown',
  'not_near_level', 'conflicting_zones']);

const usage = (problem) => new AdapterError({ code: 'config_invalid', area: AREA, problem, hint: `Usage: ${USAGE}` });

/** The command line of npm run scan. Unknown flags are refused. */
export function parseScanArgs(argv) {
  const out = { store: undefined, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--') continue;
    if (arg === '--dry-run') { out.dryRun = true; continue; }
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

/** A seal's hash: SHA-256 of its canonical text followed by the previous seal's hash. */
export function sealHash(sealJson, prevHash) {
  return sha256Hex(`${sealJson}${prevHash}`);
}

/** SHA-256 of the rule set's canonical constants, and its id: 'rs-' plus the hash's first 12 hex characters. */
export function ruleSetIdentity(ruleSet = RULE_SET) {
  const constantsHash = sha256Hex(canonicalJson(ruleSet.constants));
  return { constantsHash, ruleSetId: `rs-${constantsHash.slice(0, 12)}` };
}

/** The universe on or before a date, its members' series, the calendar at asOf and its data day. */
async function loadDay(store, onOrBefore, asOfMs, asOf) {
  const stored = await storedUniverse(store, onOrBefore, AREA);
  const { series, refused } = await loadSeries(store, stored, asOfMs);
  const calendar = series.size === 0 ? null : buildSessionCalendar([...series.values()], { asOf, definition: PROPOSED_COMPARISON });
  return { universe: stored.universe, series, refused, calendar, D: calendar === null ? null : dataDay(calendar) };
}

/**
 * Each member's month tick schedule from the saved lists; a member no list holds gets none (tick_unknown). Without a list of D's
 * month (a missed login on its first weekday), the previous month's schedule ends with a null tick at the 1st of D's month, so
 * zones based in D's month read tick_unknown and older ones still resolve.
 */
export function ticksFor(members, D, kiteDir, print) {
  const { master } = loadMaster(kiteDir, D);
  const month = D.slice(0, 7);
  const listed = master.days.some((d) => d.date.slice(0, 7) === month);
  if (!listed) print(`Warning: no instrument list of ${month} in ${kiteDir}, so zones based in ${month} read tick_unknown. Run npm run kite:instruments.`);
  const ticks = {};
  for (const { symbol } of members) {
    try {
      const schedule = monthTickSchedule(master, `NSE:${symbol}`, listed ? D : addDays(`${month}-01`, -1)).map((e) => ({ from: e.from, tick: formatPrice(e.tick) }));
      ticks[symbol] = listed ? schedule : [...schedule, { from: `${month}-01`, tick: null }];
    } catch (error) {
      if (!(error instanceof ContractError)) throw error;
    }
  }
  return ticks;
}

const ratioText = (hundredths) => `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}×`;

/** The lists, the gate counts and the rule set of a seal (sealed or not). */
function printSeal(print, seal, status) {
  print(`Scan${SEP}data day ${formatDate(seal.dataDate)}${SEP}universe-${seal.universeDate}${SEP}coverage ${formatCount(seal.coverage.withBar)}/${formatCount(seal.coverage.members)}`);
  print(`Rule set ${seal.ruleSetId}${SEP}constants ${seal.constantsHash}${SEP}${status}`);
  for (const side of ['buying', 'selling']) {
    const calls = seal[side];
    print(`${side === 'buying' ? 'Buying' : 'Selling'} (${calls.length})${calls.length === 0 ? ': none' : ''}`);
    for (const c of calls) {
      print(`  ${c.rank} ${c.symbol}${SEP}zone ₹${c.zoneLow}–₹${c.zoneHigh}${SEP}base ${formatDate(c.baseDate)}, zone day ${c.zoneDay}${SEP}close ₹${c.close}`
        + `${SEP}volume ${ratioText(c.volumeRatioHundredths)} the 20-session median`);
    }
  }
  for (const side of ['buying', 'selling']) {
    const counts = new Map();
    for (const r of Object.values(seal.reasons)) counts.set(r[side].reason, (counts.get(r[side].reason) ?? 0) + 1);
    print(`Gates ${side}${SEP}${GATE_ORDER.filter((g) => counts.has(g)).map((g) => `${g} ${formatCount(counts.get(g))}`).join(SEP)}`);
  }
}

/**
 * Scan the data day and seal it.
 * The daily job (jobs/daily.js) also passes expectedD (D18: a different D seals nothing and is reported as a mismatch),
 * cutoffAt (the NSE chain's seal cutoff, D9) and corporateActions (each symbol's possible corporate-action dates, D17).
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, print?: (line: string) => void, now?: () => number, store?: any,
 *   ruleSet?: typeof RULE_SET, kiteDir?: string, expectedD?: string, cutoffAt?: string, corporateActions?: Record<string, string[]> }} [options]
 * @returns {Promise<{ ok: boolean, sealed: boolean, alreadySealed?: boolean, hash?: string, seal?: object, mismatch?: { expected: string, saw: string | null } }>}
 */
export async function main({ argv = process.argv.slice(2), env = process.env, print = console.log, now = Date.now, store: injectedStore, ruleSet = RULE_SET,
  kiteDir = DATA_DIR, expectedD, cutoffAt, corporateActions = {} } = {}) {
  const args = parseScanArgs(argv);
  const asOfMs = now();
  const asOf = new Date(asOfMs).toISOString();
  const { constantsHash, ruleSetId } = ruleSetIdentity(ruleSet);
  const unfrozen = ruleSet.frozenAt === null ? 'is not frozen'
    : ruleSet.constantsHash !== constantsHash ? `no longer matches its pinned hash ${ruleSet.constantsHash}`
      : parseInstant(ruleSet.frozenAt) > asOfMs ? `freezes at ${ruleSet.frozenAt}` : null;
  if (!args.dryRun && unfrozen !== null) {
    print(`Rule set ${ruleSetId} ${unfrozen}: nothing is sealed. Run npm run scan -- --dry-run to see the lists.`);
    return { ok: false, sealed: false };
  }
  const nseSource = ruleSet.constants['source-nse-1'];
  const store = injectedStore ?? await openHistoryStore({ kind: args.store, env, now, warn: print, chain: nseSource === undefined ? 'kite' : 'nse' });
  await store.ready();

  // D, and the universe of D: start from the latest stored bar's day, so a run after the 09:00 refresh loads the series
  // once; when that snapshot is still newer than D (a short session), load D's own.
  let day = await loadDay(store, (await store.latestBarSession()) ?? istDate(asOfMs), asOfMs, asOf);
  if (day.D !== null && day.universe.date > day.D) day = await loadDay(store, day.D, asOfMs, asOf);
  const D = day.D;
  if (expectedD !== undefined && D !== expectedD) {
    print(`Expected data day ${expectedD}, but the stored bars give ${D ?? 'none'}: nothing is sealed.`);
    return { ok: false, sealed: false, mismatch: { expected: expectedD, saw: D } };
  }
  if (D === null) {
    print(`No usable daily bars are stored for universe-${day.universe.date}: run npm run bars:fetch first.`);
    return { ok: false, sealed: false };
  }
  if (day.universe.date > D || day.universe.date < addDays(D, -MAX_UNIVERSE_AGE_DAYS)) {
    print(`universe-${day.universe.date} is neither ${D}'s snapshot nor one at most ${MAX_UNIVERSE_AGE_DAYS} days older: run npm run bars:fetch -- --store ${store.kind}, then scan again.`);
    return { ok: false, sealed: false };
  }
  const seals = await store.getSeals({ ruleSetId });
  const stored = seals.find((s) => s.dataDate === D);
  if (stored !== undefined) {
    printSeal(print, JSON.parse(stored.sealJson), `already sealed at ${stored.sealedAt}${SEP}hash ${stored.hash}`);
    return { ok: true, sealed: false, alreadySealed: true };
  }

  const short = confirmedShortIndexes(day.calendar);
  const fullSessions = day.calendar.sessions.filter((_, k) => !short.has(k));
  const zone = ruleSet.constants['zone-daily-1'];
  const gapped = (symbol) => unavailableOn({ sessions: fullSessions, D, actionDates: corporateActions[symbol] ?? [], zone });
  const stocks = day.universe.members.map(({ symbol }) => (day.series.has(symbol) ? { symbol, series: day.series.get(symbol), ...(gapped(symbol) ? { corporateAction: true } : {}) }
    : day.refused.get(symbol).reasonCode === 'bars_refused' ? { symbol, error: true } : { symbol }));
  const ticks = nseSource === undefined ? ticksFor(day.universe.members, D, kiteDir, print) : slabTicks(day.series, nseSource);
  const result = scanDay({ asOf, calendar: day.calendar, stocks, ticks, constants: ruleSet.constants });
  const { withBar, members } = result.coverage;
  const minPct = ruleSet.constants['gates-daily-1'].minCoveragePct;
  if (100 * withBar < minPct * members) {
    print(`Coverage ${formatCount(withBar)}/${formatCount(members)} for ${formatDate(D)} is below ${minPct}%: run npm run bars:fetch -- --store ${store.kind} --reconcile, then scan again.`);
    return { ok: false, sealed: false };
  }
  const prev = seals.at(-1) ?? null;
  if (prev !== null && prev.dataDate > D) {
    print(`${ruleSetId} has already sealed a later day, ${prev.dataDate}: ${D} is not sealed.`);
    return { ok: false, sealed: false };
  }
  const prevHash = prev === null ? GENESIS_HASH : prev.hash;
  // The write time, not the start: loading the series takes minutes, and the ledger's entry auction depends on it.
  const sealedAt = new Date(now()).toISOString();
  const seal = { dataDate: D, sealedAt, ruleSetId, constantsHash, universeDate: day.universe.date, coverage: result.coverage,
    buying: result.buying, selling: result.selling, reasons: result.reasons, prevHash };
  if (args.dryRun) {
    printSeal(print, seal, `dry run, nothing written${unfrozen === null ? '' : `${SEP}rule set ${unfrozen}`}`);
    return { ok: true, sealed: false, seal };
  }
  const sealJson = canonicalJson(seal);
  const hash = sealHash(sealJson, prevHash);
  try {
    await store.putSeal({ ruleSetId, dataDate: D, sealJson, hash, prevHash, sealedAt, ...(cutoffAt === undefined ? {} : { cutoffAt }) });
  } catch (error) {
    // Sealed meanwhile, by another run or by a retried write of this one: print what is stored.
    const existing = isAdapterError(error, 'already_sealed') ? (await store.getSeals({ ruleSetId })).find((s) => s.dataDate === D) : undefined;
    if (existing === undefined) throw error;
    printSeal(print, JSON.parse(existing.sealJson), `already sealed at ${existing.sealedAt}${SEP}hash ${existing.hash}`);
    return { ok: true, sealed: false, alreadySealed: true };
  }
  printSeal(print, seal, `sealed${SEP}hash ${hash}${SEP}previous ${prevHash}`);
  return { ok: true, sealed: true, hash, seal };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then((result) => { process.exitCode = result.ok ? 0 : 1; }).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
