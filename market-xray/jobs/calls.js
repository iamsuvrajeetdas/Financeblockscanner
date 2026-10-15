#!/usr/bin/env node
// npm run calls -- --store local|supabase
//
// The Calls tab (NEXT_SESSION.md step 10). Checks the rule set's hash chain, runs the ledger on
// read over every seal and the current bars (src/ledger.js) with the coin arm, prints the Day by
// day, Cumulative and Overall sheets (Overall with the replay report, when one is written), and
// writes data/board.json for ui/board.html, served by npm run ui. Nothing is stored and no Kite
// call is made, so the board keeps working after Kite access ends.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { toPrice } from '../src/price.js';
import { dayDiff, formatDate, formatHM, formatIstInstant, istDate, parseInstant } from '../src/time.js';
import { SEP, formatCount, formatRupees, groupIndian } from '../src/text.js';
import { percentText } from '../src/history-text.js';
import { barRowsFingerprint } from '../src/bars.js';
import { buildSessionCalendar } from '../src/calendar.js';
import { PROPOSED_COMPARISON } from '../src/comparison-definition.js';
import { RULE_SET } from '../src/rule-sets.js';
import { COSTS } from '../src/costs.js';
import { addDays } from '../src/exact.js';
import { dataDay } from '../src/scan.js';
import { callLedger, coinDraw, summarizeLedger } from '../src/ledger.js';
import { AdapterError } from '../adapters/errors.js';
import { openHistoryStore } from '../adapters/storage/store.js';
import { ensurePrivateDir, writePrivateFile } from '../adapters/kite/files.js';
import { loadSeries, storedUniverse } from './history.js';
import { GENESIS_HASH, coinU, ruleSetIdentity, sealHash } from './scan.js';
import { REPLAY_DIR, countText, overallLines } from './replay.js';

const USAGE = 'npm run calls -- --store local|supabase';
const AREA = 'calls';
export const BOARD_FILE = fileURLToPath(new URL('../data/board.json', import.meta.url));
const RESULT = Object.freeze({ correct: 'Correct', incorrect: 'Incorrect', flat: 'Flat' });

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
const shortDate = (date) => formatDate(date).slice(0, 6);
const auctionText = (a) => `${shortDate(a.date)} ${a.auction} ${price(a.price)}`;
const sealTime = (ms) => `${formatHM(ms)} IST ${formatDate(istDate(ms))}`;
const both = (pair, text) => `${text(pair.before)} → ${text(pair.after)}`;
const sideText = (side) => (side === 'buying' ? 'Buying' : 'Selling · paper short');

/** One call's Day-by-day row: stock and side, entered, exited, return, P&L after costs, direction, notes. */
function callRow(c) {
  const notes = [];
  if (c.entry?.movedFrom) notes.push(`entry moved from ${shortDate(c.entry.movedFrom.date)} ${c.entry.movedFrom.auction} · no valid price`);
  if (c.exit?.movedFrom) notes.push(`exit moved from ${shortDate(c.exit.movedFrom.date)} ${c.exit.movedFrom.auction} · no valid price`);
  if (c.adjusted) notes.push(`prices adjusted since the seal · ${shortDate(c.dataDate)} close ${price(c.adjusted.sealedClose)} then, ${price(c.adjusted.close)} now`);
  const stock = `${c.symbol} · ${sideText(c.side)}`;
  if (c.status === 'awaiting_entry') {
    return [stock, c.due ? `awaiting entry · no valid price since ${shortDate(c.due.date)} ${c.due.auction}` : 'awaiting entry', '—', '—', '—', 'Awaiting entry', notes.join('; ')];
  }
  if (c.status === 'not_entered') {
    return [stock, `not entered · ${c.reason === 'auction_before_seal' ? 'auction before seal' : 'no valid price before its horizon'}`, '—', '—', '—', 'Not entered', notes.join('; ')];
  }
  if (c.status === 'repeat') return [stock, `repeat of the ${shortDate(c.repeatOf)} call`, '—', '—', '—', 'Repeat', notes.join('; ')];
  const money = [`${percentText(c.returnPpm)} → ${percentText(c.afterCostReturnPpm)}`, paiseText(c.netPaise)];
  if (c.status === 'open') {
    return [stock, auctionText(c.entry), `open · marked ${price(c.mark.price)} at the ${shortDate(c.mark.date)} close`, ...money, 'Open', [...notes, 'after estimated exit costs'].join('; ')];
  }
  const why = c.exit.reason === 'horizon' ? '5th session close' : `${c.side === 'buying' ? 'sell' : 'buy'} call`;
  return [stock, auctionText(c.entry), `${auctionText(c.exit)} · ${why}`, ...money, RESULT[c.result], notes.join('; ')];
}

/** The Day by day sheet, newest first: each seal's calls with their totals, and "no seal" on a weekday without one. */
function dayByDay(seals, ledger, calendar) {
  const byDay = new Map(seals.map((s) => [s.dataDate, s]));
  const latest = dataDay(calendar);
  const blocks = [];
  if (seals.length === 0 || latest === null) return [{ heading: 'No seals yet' }];
  for (let d = latest; d >= seals[0].dataDate; d = addDays(d, -1)) {
    if (dayDiff('1970-01-05', d) % 7 >= 5) continue;
    const s = byDay.get(d);
    if (s === undefined) {
      blocks.push({ heading: `${formatDate(d)} bars${SEP}no seal${calendar.sessions.includes(d) ? '' : `${SEP}no trading session`}` });
      continue;
    }
    const calls = ledger.scanner.calls.filter((c) => c.dataDate === d);
    const sum = (status) => calls.filter((c) => c.status === status).reduce((t, c) => t + c.netPaise, 0);
    const seal = JSON.parse(s.sealJson);
    blocks.push({
      heading: `${formatDate(d)} bars${SEP}sealed ${sealTime(Math.max(parseInstant(s.sealedAt), parseInstant(s.insertedAt ?? s.sealedAt)))}${SEP}seal ${s.hash.slice(0, 16)}`
        + `${SEP}buy ${seal.buying.length}${SEP}sell ${seal.selling.length}`,
      ...(calls.length === 0 ? { lines: ['empty · no stock met every gate'] } : {
        columns: ['Stock · side', 'Entered', 'Exited', 'Return before → after costs', 'P&L after costs', 'Direction', 'Notes'],
        rows: calls.map(callRow),
        lines: [`realised after costs ${paiseText(sum('closed'))}${SEP}open after estimated costs ${paiseText(sum('open'))}`],
      }),
    });
  }
  return blocks;
}

/** The Cumulative sheet, newest first: each full session's book for the scanner, with the random picks' return beside it. */
function cumulative(ledger) {
  if (ledger.scanner.days.length === 0) return [{ heading: 'No call has entered yet' }];
  const coin = new Map((ledger.coin?.days ?? []).map((d) => [d.date, d]));
  return [{
    heading: `Each session's close${SEP}₹50 lakh book per arm${SEP}money before → after costs`,
    columns: ['Session', 'Open calls', 'Realised', 'Open P&L', 'Cumulative P&L', 'Return on the book', 'Random picks, return on the book'],
    rows: [...ledger.scanner.days].reverse().map((d) => [formatDate(d.date), formatCount(d.open), both(d.realisedPaise, paiseText), both(d.openPaise, paiseText),
      both(d.cumulativePaise, paiseText), both(d.returnOnBookPpm, percentText), coin.has(d.date) ? both(coin.get(d.date).returnOnBookPpm, percentText) : '—']),
  }];
}

/** The Overall sheet: the forward record, then the replay under its label. */
function overall(summary, replay) {
  const blocks = [{ heading: `Forward record${SEP}sealed before outcomes`, lines: overallLines(summary) }];
  if (replay === null) return [...blocks, { heading: 'Replay', lines: ['No replay yet: run npm run replay -- --store supabase'] }];
  const days = replay.dataDays;
  return [...blocks,
    { heading: replay.label, lines: [`${days.first ?? '—'} – ${days.last ?? '—'}${SEP}${countText(days.withCalls, 'day')} with calls${SEP}computed ${sealTime(parseInstant(replay.asOf))}`] },
    { heading: 'Replay · entry at the open (sealed 08:30 IST on the next session)', lines: overallLines(replay.open) },
    { heading: 'Replay · entry at the close (a late login: sealed 10:00 IST)', lines: overallLines(replay.close) }];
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
 * Settle every seal on read, print the sheets and write the board.
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, print?: (line: string) => void, now?: () => number, store?: any,
 *   ruleSet?: typeof RULE_SET, boardFile?: string, replayDir?: string }} [options]
 * @returns {Promise<{ ok: boolean, board?: object, ledger?: object, file?: string }>}
 */
export async function main({ argv = process.argv.slice(2), env = process.env, print = console.log, now = Date.now, store: injectedStore, ruleSet = RULE_SET,
  boardFile = BOARD_FILE, replayDir = REPLAY_DIR } = {}) {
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
  // A call's stock may have left today's universe: its stored bars are read too, when they match their fingerprint.
  const symbols = new Set(seals.flatMap(({ seal, hash }) => {
    const coin = coinDraw({ seal, u: (i) => coinU(hash, i) });
    return [...seal.buying, ...seal.selling].map((c) => c.symbol).concat(coin.buying, coin.selling);
  }));
  for (const symbol of [...symbols].filter((s) => !rows.has(s))) {
    const { state, bars } = await store.getBars({ instrumentKey: `NSE:EQ:${symbol}:EQ`, include: 'all' });
    const sorted = [...bars].sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1));
    if (state !== null && barRowsFingerprint(sorted.map((b) => ({ date: b.sessionDate, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }))) === state.fingerprint) {
      rows.set(symbol, sorted);
    }
  }
  const ledger = callLedger({ asOf, seals, bars: Object.fromEntries(rows), calendar, constants: ruleSet.constants, costs: COSTS, u: coinU });
  const summary = summarizeLedger({ ledger });
  const replayFile = join(replayDir, `${ruleSetId}.json`);
  const replay = existsSync(replayFile) ? JSON.parse(readFileSync(replayFile, 'utf8')) : null;

  const chainText = chain.ok ? `hash chain verified · ${countText(stored.length, 'seal')}` : `hash chain broken at ${formatDate(chain.dataDate)}: ${chain.problem}`;
  const latest = stored.at(-1);
  const board = {
    v: 1, asOf: formatIstInstant(asOfMs), ruleSetId,
    status: [latest === undefined ? 'no seal yet' : `latest seal: ${formatDate(latest.dataDate)} bars`, chainText, `computed ${sealTime(asOfMs)}`].join(SEP),
    chain: { ok: chain.ok, text: chainText },
    notice: `Paper record${SEP}private${SEP}sealed before outcomes${SEP}never back-filled${SEP}₹1,00,000 per call${SEP}rule set ${ruleSetId}${SEP}${COSTS.id}${SEP}rates unverified`,
    tabs: [
      { id: 'setups', title: 'Setups', sheets: [{ id: 'lists', title: 'Setups', blocks: setups(latest) }] },
      { id: 'calls', title: 'Calls', sheets: [
        { id: 'days', title: 'Day by day', blocks: dayByDay(stored, ledger, calendar) },
        { id: 'cumulative', title: 'Cumulative', blocks: cumulative(ledger) },
        { id: 'overall', title: 'Overall', blocks: overall(summary, replay) },
      ] },
    ],
  };
  ensurePrivateDir(dirname(boardFile));
  writePrivateFile(boardFile, `${JSON.stringify(board, null, 2)}\n`);

  print(board.status);
  print(board.notice);
  for (const sheet of board.tabs[1].sheets) {
    print('');
    print(sheet.title.toUpperCase());
    for (const block of sheet.blocks) {
      print(block.heading);
      if (block.rows) for (const row of block.rows) print(`  ${row.filter((cell) => cell !== '' && cell !== '—').join(SEP)}`);
      for (const line of block.lines ?? []) print(`  ${line}`);
    }
  }
  print('');
  print(`Wrote ${boardFile}: open http://127.0.0.1:4174/ui/board.html after npm run ui`);
  return { ok: chain.ok, board, ledger, file: boardFile };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then((result) => { process.exitCode = result.ok ? 0 : 1; }).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
