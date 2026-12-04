#!/usr/bin/env node
// npm run calls -- --store local|supabase
//
// The Calls tab. Checks the rule set's hash chain and settles every seal on read (src/ledger.js), as a
// labelled settlement over the same seals: each call buys or sells at 09:30 IST on the session after its
// data day, however late the seal, at the open of its first one-minute candle from 09:30, with a paper
// amount set by its sealed volume strength. The 09:30 prices are read from Kite when today's session
// exists and kept in data/entries.json, so the board keeps working after Kite access ends. It prints one
// view, per call day newest first with each day's and the overall totals, and writes data/board.json for
// ui/board.html; the 3-year replay and the random picks sit in a collapsed Details block.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { toPrice } from '../src/price.js';
import { dayDiff, formatDate, formatHM, formatIstInstant, istDate, istInstant, parseInstant } from '../src/time.js';
import { SEP, formatCount, formatRupees, groupIndian } from '../src/text.js';
import { halfAway, percentText } from '../src/history-text.js';
import { barRowsFingerprint } from '../src/bars.js';
import { buildSessionCalendar, confirmedShortIndexes } from '../src/calendar.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { RULE_SET } from '../src/rule-sets.js';
import { COSTS } from '../src/costs.js';
import { addDays, divRoundHalfAway } from '../src/exact.js';
import { dataDay } from '../src/scan.js';
import { callLedger, coinDraw, summarizeLedger } from '../src/ledger.js';
import { AdapterError } from '../adapters/errors.js';
import { openHistoryStore } from '../adapters/storage/store.js';
import { coinU, ensurePrivateDir, writePrivateFile } from '../adapters/kite/files.js';
import { KITE_HIST_LIMITS, fetchEntryPrice, makePacer } from '../adapters/kite/candles.js';
import { kiteAuth } from '../adapters/kite/daily-bars.js';
import { loadSeries, storedUniverse } from './history.js';
import { GENESIS_HASH, ruleSetIdentity, sealHash } from './scan.js';
import { REPLAY_DIR, countText, overallLines } from './replay.js';

const USAGE = 'npm run calls -- --store local|supabase';
const AREA = 'calls';
export const BOARD_FILE = fileURLToPath(new URL('../data/board.json', import.meta.url));
export const ENTRIES_FILE = fileURLToPath(new URL('../data/entries.json', import.meta.url));
const HORIZON = RULE_SET.constants['call-swing-1'].horizonSessions;
const defaultSleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** A call's paper amount in rupees by its sealed volume strength, about ₹10,000 on average: below 2× ₹7,500, 2× to below 3× ₹10,000, 3× or more ₹12,500. */
export function amountFor(volumeRatioHundredths) {
  return volumeRatioHundredths >= 300 ? 12500 : volumeRatioHundredths >= 200 ? 10000 : 7500;
}

const usage = (problem) => new AdapterError({ code: 'config_invalid', area: AREA, problem, hint: `Usage: ${USAGE}` });

/** The command line of npm run calls. Unknown flags are refused. */
export function parseCallsArgs(argv) {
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

/**
 * Check one rule set's stored seals as a chain: the first follows 64 zeros, each later one the hash before it, and each
 * hash is SHA-256 of its stored text followed by its previous hash, with the text naming the same data day and rule set.
 * @returns {{ ok: true } | { ok: false, dataDate: string, problem: string }}
 */
export function chainCheck(seals, ruleSetId) {
  let prev = GENESIS_HASH;
  for (const s of seals) {
    const fail = (problem) => ({ ok: false, dataDate: s.dataDate, problem });
    if (s.prevHash !== prev) return fail('it does not follow the seal before it');
    if (sealHash(s.sealJson, s.prevHash) !== s.hash) return fail('its text does not match its hash');
    const seal = JSON.parse(s.sealJson);
    if (seal.dataDate !== s.dataDate || seal.ruleSetId !== ruleSetId || seal.prevHash !== s.prevHash) return fail('its text names another day, rule set or chain');
    prev = s.hash;
  }
  return { ok: true };
}

/** '+₹3,773.62', '−₹56.23' (U+2212) or '₹0.00' for signed paise. */
export function paiseText(paise) {
  const abs = Math.abs(paise);
  const text = `₹${groupIndian(String(Math.floor(abs / 100)))}.${String(abs % 100).padStart(2, '0')}`;
  return paise > 0 ? `+${text}` : paise < 0 ? `−${text}` : text;
}

const price = (text) => formatRupees(toPrice(text), 2);
const rupees = (n) => `₹${groupIndian(String(n))}`;
const shortDate = (date) => formatDate(date).slice(0, 6);
const sealTime = (ms) => `${formatHM(ms)} IST ${formatDate(istDate(ms))}`;
const sealedAtMs = (s) => Math.max(parseInstant(s.sealedAt), parseInstant(s.insertedAt ?? s.sealedAt));
const isWeekday = (date) => dayDiff('1970-01-05', date) % 7 < 5;
/** '▲ +0.58%', '▼ −0.22%' or '0.00%' for an after-cost return in ppm. */
const moveText = (ppm) => {
  const h = halfAway(Math.abs(ppm), 100);
  return h === 0 ? percentText(0) : `${ppm > 0 ? '▲' : '▼'} ${percentText(ppm)}`;
};
/** Shares bought or sold short for an amount at a price, to one decimal. */
const sharesText = (amount, entryPrice) => {
  const p = toPrice(entryPrice);
  const tenths = divRoundHalfAway(amount * 10 * 10 ** p.scale, p.minor);
  return `${formatCount(Math.floor(tenths / 10))}.${tenths % 10}`;
};
const pnlOf = (amount, ppm) => divRoundHalfAway(amount * 100 * ppm, 1000000);
const entered = (c) => c.status === 'open' || c.status === 'closed';

/** The close a call exits at: the 5th full session after D, or the 5th weekday when the calendar has not reached it (no holiday assumed). */
function exitDateOf(D, full) {
  const after = full.filter((d) => d > D);
  if (after.length >= HORIZON) return { date: after[HORIZON - 1], sure: true };
  let d = after.at(-1) ?? D;
  for (let k = after.length; k < HORIZON;) {
    d = addDays(d, 1);
    if (isWeekday(d)) k += 1;
  }
  return { date: d, sure: false };
}

/** One call's row: stock and side, amount and entry, shares, latest close or exit, after costs, P&L, status. */
function callRow(c, amount, sealMs, full) {
  const stock = `${c.symbol} · ${c.side === 'buying' ? 'Buy' : 'Sell · paper short'}`;
  if (c.status === 'repeat') return [stock, '—', '—', '—', '—', '—', `already held from ${shortDate(c.repeatOf)}`];
  if (c.status === 'not_entered') return [stock, '—', '—', '—', '—', '—', 'not entered · no 09:30 price before its exit day'];
  if (c.status === 'awaiting_entry') {
    const when = c.due ? `awaiting the ${c.due.auction} price of ${shortDate(c.due.date)}` : `enters at 09:30 on the session after ${shortDate(c.dataDate)}`;
    return [stock, `${rupees(amount)} · ${when}`, '—', '—', '—', '—', 'awaiting entry'];
  }
  const [hh, mm] = c.entry.auction.split(':').map(Number);
  const late = Number.isInteger(mm) && sealMs > istInstant(c.entry.date, hh, mm) ? ` · sealed ${formatHM(sealMs)}, after the ${c.entry.auction} entry` : '';
  const notes = [
    ...(c.exit?.movedFrom ? [`exit moved from the ${shortDate(c.exit.movedFrom.date)} ${c.exit.movedFrom.auction} (no valid price)`] : []),
    ...(c.adjusted ? ['prices adjusted since the seal'] : []),
  ];
  const exit = exitDateOf(c.dataDate, full);
  const status = c.status === 'closed' ? `closed ${shortDate(c.exit.date)}` : `open · exits ${shortDate(exit.date)}${exit.sure ? '' : ' if no holiday'}`;
  return [stock, `${rupees(amount)} · ${price(c.entry.price)} at ${c.entry.auction} ${shortDate(c.entry.date)}${late}`, sharesText(amount, c.entry.price),
    c.status === 'closed' ? `${price(c.exit.price)} · exit ${shortDate(c.exit.date)} ${c.exit.auction}`
      : c.mark.noCloseYet ? 'no close yet' : `${price(c.mark.price)} · close ${shortDate(c.mark.date)}`,
    moveText(c.afterCostReturnPpm), c.status === 'open' ? `${paiseText(pnlOf(amount, c.afterCostReturnPpm))} so far` : paiseText(pnlOf(amount, c.afterCostReturnPpm)),
    [status, ...notes].join(SEP)];
}

/** Totals of entered calls: P&L in paise, amount in rupees and the amount-weighted after-cost return in ppm. */
function totalsOf(list) {
  const pnl = list.reduce((t, x) => t + x.pnl, 0);
  const amount = list.reduce((t, x) => t + x.amount, 0);
  return { pnl, amount, ppm: amount === 0 ? 0 : divRoundHalfAway(pnl * 10000, amount) };
}
const totalText = (t) => `${paiseText(t.pnl)}${SEP}${moveText(t.ppm)} on ${rupees(t.amount)} entered`;

/**
 * The one Calls view: per call day, newest first, each scanner call with its amount, 09:30 entry, shares, latest
 * close or exit, after-cost move and P&L, and the day's total; a weekday without a seal reads "no seal"; then the
 * overall total and the running total by day, and a collapsed Details block with the method, the random picks and
 * the replay.
 */
function callsView(stored, ledger, summary, replay, calendar, ruleSetId) {
  const short = confirmedShortIndexes(calendar);
  const full = calendar.sessions.filter((_, k) => !short.has(k));
  const latest = dataDay(calendar);
  if (stored.length === 0 || latest === null) return [{ heading: 'No seals yet' }];
  const blocks = [];
  const days = [];
  const counts = { open: 0, closed: 0, awaiting_entry: 0, repeat: 0, not_entered: 0 };
  const last = stored.at(-1).dataDate > latest ? stored.at(-1).dataDate : latest;
  for (let d = last; d >= stored[0].dataDate; d = addDays(d, -1)) {
    if (!isWeekday(d)) continue;
    const s = stored.find((x) => x.dataDate === d);
    if (s === undefined) {
      blocks.push({ heading: `${formatDate(d)}${SEP}no seal${calendar.sessions.includes(d) ? '' : `${SEP}no trading session`}` });
      continue;
    }
    const seal = JSON.parse(s.sealJson);
    const sealed = new Map([...seal.buying, ...seal.selling].map((c) => [`${c.symbol}:${c.rank}`, c]));
    const calls = ledger.scanner.calls.filter((c) => c.dataDate === d);
    const money = [];
    const rows = calls.map((c) => {
      counts[c.status] += 1;
      const amount = amountFor(sealed.get(`${c.symbol}:${c.rank}`).volumeRatioHundredths);
      if (entered(c)) money.push({ pnl: pnlOf(amount, c.afterCostReturnPpm), amount });
      return callRow(c, amount, sealedAtMs(s), full);
    });
    const day = totalsOf(money);
    days.push({ date: d, ...day });
    blocks.push({
      heading: `${formatDate(d)} calls${SEP}sealed ${sealTime(sealedAtMs(s))}${SEP}buy ${seal.buying.length}${SEP}sell ${seal.selling.length}`,
      ...(calls.length === 0 ? { lines: ['no stock met every gate'] } : {
        columns: ['Stock', 'Amount · entry', 'Shares', 'Latest close or exit', 'After costs', 'P&L', 'Status'],
        rows,
        lines: [money.length === 0 ? 'Day total: no call has entered yet' : `Day total: ${totalText(day)}`],
      }),
    });
  }
  const all = totalsOf(days);
  let running = 0;
  const runningRows = [...days].reverse().map((x) => { running += x.pnl; return [formatDate(x.date), paiseText(x.pnl), paiseText(running)]; }).reverse();
  const sign = all.ppm > 0 ? 'positive' : all.ppm < 0 ? 'negative' : 'flat';
  blocks.push({
    heading: 'Overall',
    lines: [all.amount === 0 ? 'No call has entered yet' : `Total: ${totalText(all)}, so the overall average is ${sign}`,
      `${countText(stored.reduce((n, x) => n + JSON.parse(x.sealJson).buying.length + JSON.parse(x.sealJson).selling.length, 0), 'call')}${SEP}${formatCount(counts.open)} open`
        + `${SEP}${formatCount(counts.closed)} closed${SEP}${formatCount(counts.awaiting_entry)} awaiting entry${SEP}${formatCount(counts.repeat)} already held`],
  }, { heading: 'Running total by day', columns: ['Call day', 'Day P&L', 'Running total'], rows: runningRows });
  const replayBlocks = replay === null ? [{ heading: 'Replay', lines: ['No replay yet: run npm run replay -- --store supabase'] }] : [
    { heading: replay.label, lines: [`${replay.dataDays.first ?? '—'} – ${replay.dataDays.last ?? '—'}${SEP}${countText(replay.dataDays.withCalls, 'day')} with calls`
      + `${SEP}computed ${sealTime(parseInstant(replay.asOf))}${SEP}per ₹1,00,000 call, entering at the next open (not 09:30)`] },
    { heading: 'Replay · entry at the open (sealed 08:30 IST on the next session)', lines: overallLines(replay.open) },
    { heading: 'Replay · entry at the close (a late login: sealed 10:00 IST)', lines: overallLines(replay.close) },
  ];
  blocks.push({
    heading: 'Details: how this is computed, the random picks and the 3-year replay',
    collapsed: true,
    blocks: [
      { heading: 'How this is computed', lines: [
        'Entry: 09:30 IST on the session after the data day, at the open of the stock\'s first one-minute candle from 09:30 (Kite), however late the seal. '
          + `This is a settlement over the same seals: rule set ${ruleSetId} stays frozen, and its own rule entered at the open or close after the seal.`,
        'Exit: the close of the 5th session after the data day, or the 09:30 entry of an opposite call on the same stock. A stock already held opens nothing; nothing is averaged.',
        'Amount by volume strength on the data day: below 2× the 20-session median ₹7,500, 2× to below 3× ₹10,000, 3× or more ₹12,500. '
          + `P&L is the amount times the after-cost return of a ₹1,00,000 paper call (${COSTS.id}, rates unverified); shares are the amount over the entry price.`,
        'In the 3-year replay, no group by rank, volume or zone age won more than chance (42-52%). Only buys at 3× volume or more did a little better '
          + '(49.4% correct, +0.33% a call), while sells at 3× or more averaged −0.33%: the volume weights are a choice, not a proven edge.',
      ] },
      { heading: 'Forward record against random picks, per ₹1,00,000 call', lines: overallLines(summary) },
      ...replayBlocks,
    ],
  });
  return blocks;
}

/** The Setups tab: the latest seal's lists and why the other stocks did not qualify. */
function setups(latest) {
  if (latest === undefined) return [{ heading: 'No seal yet' }];
  const seal = JSON.parse(latest.sealJson);
  const blocks = [{ heading: `Scan of ${formatDate(seal.dataDate)} bars${SEP}sealed ${sealTime(Math.max(parseInstant(latest.sealedAt), parseInstant(latest.insertedAt ?? latest.sealedAt)))}`
    + `${SEP}coverage ${formatCount(seal.coverage.withBar)}/${formatCount(seal.coverage.members)}${SEP}universe-${seal.universeDate}` }];
  for (const side of ['buying', 'selling']) {
    const calls = seal[side];
    blocks.push({ heading: `${side === 'buying' ? 'Buying' : 'Selling'} · ${calls.length}`, ...(calls.length === 0 ? { lines: ['no stock met every gate'] } : {
      columns: ['Rank', 'Stock', 'Chart zone', 'Base', 'Close', 'Volume'],
      rows: calls.map((c) => [String(c.rank), c.symbol, `${price(c.zoneLow)}–${price(c.zoneHigh)}`, `${formatDate(c.baseDate)} · zone day ${c.zoneDay} of 10`,
        `${price(c.close)} · ${shortDate(seal.dataDate)}`, `${Math.floor(c.volumeRatioHundredths / 100)}.${String(c.volumeRatioHundredths % 100).padStart(2, '0')}× the 20-session median`]),
    }) });
  }
  const counts = (side) => {
    const n = new Map();
    for (const r of Object.values(seal.reasons)) if (r[side].reason !== 'shortlisted') n.set(r[side].reason, (n.get(r[side].reason) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([reason, k]) => `${reason.replaceAll('_', ' ')} ${formatCount(k)}`).join(SEP);
  };
  blocks.push({ heading: 'Why the others did not qualify', lines: [`buying: ${counts('buying')}`, `selling: ${counts('selling')}`] });
  return blocks;
}

/**
 * Read the missing 09:30 prices from Kite into `prices` when today's Kite session exists; a call without one waits.
 * @returns {Promise<number>} the number of prices found
 */
async function readEntryPrices({ missing, prices, store, env, asOfMs, now, fetchImpl, sleep, print }) {
  let auth;
  try {
    auth = kiteAuth(env, asOfMs);
  } catch (error) {
    if (!(error instanceof AdapterError)) throw error;
    print(`${countText(missing.length, '09:30 price')} not read: no Kite session today (${error.code}), so those calls wait. Log in to Kite, then run npm run calls again.`);
    return 0;
  }
  const states = await store.getSeriesStates({ instrumentKeys: [...new Set(missing.map((m) => `NSE:EQ:${m.symbol}:EQ`))] });
  const pacer = makePacer({ minIntervalMs: KITE_HIST_LIMITS.minIntervalMs, now, sleep });
  const none = [];
  let found = 0;
  for (const { symbol, date } of missing) {
    const state = states.get(`NSE:EQ:${symbol}:EQ`);
    const entry = state === undefined ? null : await fetchEntryPrice({ token: state.instrumentToken, date, auth, fetchImpl, pacer, sleep });
    if (entry === null) { none.push(`${symbol} ${shortDate(date)}`); continue; }
    (prices[symbol] ??= {})[date] = entry;
    found += 1;
  }
  print(`09:30 prices from Kite: ${formatCount(found)} read${none.length === 0 ? '' : `${SEP}no trade from 09:30 to 09:35, so waiting: ${none.join(', ')}`}`);
  return found;
}

/** Add to `rows` the stored bars of each called symbol not in it (its stock may have left the universe), when they match their fingerprint. */
export async function addCallBars(store, rows, symbols) {
  for (const symbol of [...new Set(symbols)].filter((s) => !rows.has(s))) {
    const { state, bars } = await store.getBars({ instrumentKey: `NSE:EQ:${symbol}:EQ`, include: 'all' });
    const sorted = [...bars].sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1));
    if (state !== null && barRowsFingerprint(sorted.map((b) => ({ date: b.sessionDate, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }))) === state.fingerprint) {
      rows.set(symbol, sorted);
    }
  }
}

/**
 * Settle every seal on read, print the Calls view and write the board.
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, print?: (line: string) => void, now?: () => number, store?: any,
 *   ruleSet?: typeof RULE_SET, boardFile?: string, replayDir?: string, entriesFile?: string, fetchImpl?: typeof fetch,
 *   sleep?: (ms: number) => Promise<unknown> }} [options]
 * @returns {Promise<{ ok: boolean, board?: object, ledger?: object, file?: string }>}
 */
export async function main({ argv = process.argv.slice(2), env = process.env, print = console.log, now = Date.now, store: injectedStore, ruleSet = RULE_SET,
  boardFile = BOARD_FILE, replayDir = REPLAY_DIR, entriesFile = ENTRIES_FILE, fetchImpl = globalThis.fetch, sleep = defaultSleep } = {}) {
  const args = parseCallsArgs(argv);
  const asOfMs = now();
  const asOf = new Date(asOfMs).toISOString();
  const { ruleSetId } = ruleSetIdentity(ruleSet);
  const store = injectedStore ?? await openHistoryStore({ kind: args.store, env, now, warn: print });
  await store.ready();
  const stored = await store.getSeals({ ruleSetId });
  const chain = chainCheck(stored, ruleSetId);
  const universe = await storedUniverse(store, istDate(asOfMs), AREA);
  const { series, rows } = await loadSeries(store, universe, asOfMs);
  if (series.size === 0) {
    print(`No usable daily bars are stored for universe-${universe.universe.date}: run npm run bars:fetch first.`);
    return { ok: false };
  }
  const calendar = buildSessionCalendar([...series.values()], { asOf, definition: PROPOSED_COMPARISON });
  const seals = stored.map((s) => ({ seal: JSON.parse(s.sealJson), hash: s.hash, insertedAt: s.insertedAt }));
  // Every call of both arms by data day; a call's stock may have left today's universe, so its stored bars are read too.
  const calls = seals.flatMap(({ seal, hash }) => {
    const coin = coinDraw({ seal, u: (i) => coinU(hash, i) });
    return [...seal.buying, ...seal.selling].map((c) => c.symbol).concat(coin.buying, coin.selling).map((symbol) => ({ symbol, D: seal.dataDate }));
  });
  await addCallBars(store, rows, calls.map((c) => c.symbol));
  // The 09:30 price each call needs: on its first full session after D, or today once 09:30 has passed when D is the latest session.
  const short = confirmedShortIndexes(calendar);
  const full = calendar.sessions.filter((_, k) => !short.has(k));
  const today = istDate(asOfMs);
  const wanted = calls.map(({ symbol, D }) => {
    const date = full.find((d) => d > D) ?? (today > D && isWeekday(today) && asOfMs >= istInstant(today, 9, 31) ? today : null);
    return { symbol, date };
  }).filter((w) => w.date !== null);
  const prices = (existsSync(entriesFile) ? JSON.parse(readFileSync(entriesFile, 'utf8')).prices : null) ?? {};
  const missing = [...new Map(wanted.filter((w) => prices[w.symbol]?.[w.date] === undefined).map((w) => [`${w.symbol}:${w.date}`, w])).values()];
  if (missing.length > 0) {
    const found = await readEntryPrices({ missing, prices, store, env, asOfMs, now, fetchImpl, sleep, print });
    if (found > 0) {
      ensurePrivateDir(dirname(entriesFile));
      writePrivateFile(entriesFile, `${JSON.stringify({ v: 1, prices }, null, 2)}\n`);
    }
  }
  const known = wanted.filter((w) => prices[w.symbol]?.[w.date] !== undefined).length;
  const ledger = callLedger({ asOf, seals, bars: Object.fromEntries(rows), calendar, constants: ruleSet.constants, costs: COSTS, u: coinU, entryPrices: prices });
  const summary = summarizeLedger({ ledger });
  const replayFile = join(replayDir, `${ruleSetId}.json`);
  const replay = existsSync(replayFile) ? JSON.parse(readFileSync(replayFile, 'utf8')) : null;

  const chainText = chain.ok ? `hash chain verified · ${countText(stored.length, 'seal')}` : `hash chain broken at ${formatDate(chain.dataDate)}: ${chain.problem}`;
  const latest = stored.at(-1);
  const board = {
    v: 1, asOf: formatIstInstant(asOfMs), ruleSetId,
    status: [latest === undefined ? 'no seal yet' : `latest seal: ${formatDate(latest.dataDate)} bars`, chainText,
      `09:30 prices ${formatCount(known)}/${formatCount(wanted.length)}`, `computed ${sealTime(asOfMs)}`].join(SEP),
    chain: { ok: chain.ok, text: chainText },
    notice: `Paper record${SEP}private${SEP}sealed before outcomes${SEP}entries at 09:30 IST${SEP}₹7,500 to ₹12,500 a call by volume${SEP}rule set ${ruleSetId}`
      + `${SEP}${COSTS.id}${SEP}rates unverified`,
    tabs: [
      { id: 'setups', title: 'Setups', sheets: [{ id: 'lists', title: 'Setups', blocks: setups(latest) }] },
      { id: 'calls', title: 'Calls', sheets: [{ id: 'calls', title: 'Calls', blocks: callsView(stored, ledger, summary, replay, calendar, ruleSetId) }] },
    ],
  };
  ensurePrivateDir(dirname(boardFile));
  writePrivateFile(boardFile, `${JSON.stringify(board, null, 2)}\n`);

  print(board.status);
  print(board.notice);
  const printBlock = (block, indent) => {
    print(`${indent}${block.heading}`);
    if (block.rows) for (const row of block.rows) print(`${indent}  ${row.filter((cell) => cell !== '' && cell !== '—').join(SEP)}`);
    for (const line of block.lines ?? []) print(`${indent}  ${line}`);
    for (const inner of block.blocks ?? []) printBlock(inner, `${indent}  `);
  };
  print('');
  for (const block of board.tabs[1].sheets[0].blocks) printBlock(block, '');
  print('');
  print(`Wrote ${boardFile}: open http://127.0.0.1:4174/ui/board.html after npm run ui`);
  return { ok: chain.ok, board, ledger, file: boardFile };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then((result) => { process.exitCode = result.ok ? 0 : 1; }).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
