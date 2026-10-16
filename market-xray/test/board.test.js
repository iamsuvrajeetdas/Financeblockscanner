import './_support/no-network.js';
// The Calls tab: npm run calls (jobs/calls.js) on a local store sealed by npm run scan checks the
// hash chain, settles each call at 09:30 on the session after its data day from Kite's one-minute
// candle (kept in data/entries.json, so later runs need no Kite session), sizes it by its volume,
// and writes the one view to data/board.json; ui/board.js renders that file with textContent only;
// ui/board.html keeps the live page's Content-Security-Policy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { RULE_SET } from '../src/rule-sets.js';
import { canonicalJson } from '../src/canonical.js';
import { main as scanMain, ruleSetIdentity, sealHash } from '../jobs/scan.js';
import { amountFor, chainCheck, main, paiseText, parseCallsArgs } from '../jobs/calls.js';
import { boardView, renderBoard } from '../ui/board.js';
import { callWorld, seedBars } from './_support/call-world.js';
import { makeFakeKite, makeJobEnv } from './_support/fake-kite.js';
import { FakeDocument } from './_support/fake-dom.js';
import { testTempDir } from './_support/no-network.js';

const FROZEN = Object.freeze({ ...RULE_SET, frozenAt: '2026-10-01T00:00:00+05:30', constantsHash: ruleSetIdentity().constantsHash });
/** One-minute candles of 13 Oct by token: SYNA (900001) trades 888.50 at 09:30; SYNM (900006) first trades at 09:31. */
const MINUTES = Object.freeze({
  900001: [['2026-10-13T09:30:00+0530', 888.5, 889, 888, 888.8, 1200]],
  900002: [['2026-10-13T09:30:00+0530', 940.1, 941, 940, 940.5, 900]],
  900003: [['2026-10-13T09:30:00+0530', 960.25, 961, 960, 960.5, 800]],
  900006: [['2026-10-13T09:31:00+0530', 1001.05, 1002, 1001, 1001.5, 700]],
});

/** A store sealed at `sealAt` on 13 Oct for D = 12 Oct (SYNA buying), a Kite session until 20 Oct 06:00 IST, and npm run calls wired to a fake Kite. */
async function sealedWorld({ sealAt = '2026-10-13T08:30:00+05:30' } = {}) {
  const w = await callWorld({ through: '2026-10-12', at: sealAt });
  const sealed = await scanMain({ argv: [], env: {}, print: () => {}, now: w.clock.now, store: w.store, kiteDir: w.kiteDir, ruleSet: FROZEN });
  assert.equal(sealed.sealed, true);
  const dir = testTempDir('board-');
  const files = { boardFile: join(dir, 'data', 'board.json'), entriesFile: join(dir, 'data', 'entries.json'), replayDir: testTempDir('replay-') };
  const kite = makeFakeKite({ minutes: MINUTES, now: w.clock.now });
  const { env } = makeJobEnv();
  const lines = [];
  const calls = (over = {}) => main({ argv: ['--store', 'local'], env, print: (l) => lines.push(l), now: w.clock.now, store: w.store, ruleSet: FROZEN, ...files,
    fetchImpl: kite.fetch, sleep: w.clock.sleep, ...over });
  return { ...w, sealed, lines, kite, ...files, calls };
}

/** The first seal's world after: npm run calls at 10:00 on 13 Oct, a second seal of SYNA for D = 13 Oct, bars through 19 Oct, and npm run calls on 20 Oct without Kite. */
async function settledWorld() {
  const w = await sealedWorld();
  w.clock.set('2026-10-13T10:00:00+05:30');
  const morning = await w.calls();
  const { ruleSetId } = ruleSetIdentity();
  const [first] = await w.store.getSeals({ ruleSetId });
  const second = { ...JSON.parse(first.sealJson), dataDate: '2026-10-13', sealedAt: '2026-10-14T03:00:00.000Z', prevHash: first.hash };
  const text = canonicalJson(second);
  await w.store.putSeal({ ruleSetId, dataDate: '2026-10-13', sealJson: text, hash: sealHash(text, first.hash), prevHash: first.hash, sealedAt: second.sealedAt });
  await seedBars(w.store, { through: '2026-10-19', version: 2 });
  w.clock.set('2026-10-20T09:00:00+05:30');
  w.lines.length = 0;
  const later = await w.calls({ env: {} });
  return { ...w, morning, later };
}

const viewOf = (board) => board.tabs[1].sheets[0].blocks;

test('BOARD-1 npm run calls enters each call at 09:30 from Kite\'s minute candle, keeps the price, sizes it by volume and writes one view', async () => {
  assert.deepEqual(parseCallsArgs(['--', '--store', 'supabase']), { store: 'supabase' });
  assert.throws(() => parseCallsArgs(['--month', '2026-10']), (e) => e.code === 'config_invalid');
  assert.deepEqual([paiseText(377362), paiseText(-5623), paiseText(0), paiseText(123456789)], ['+₹3,773.62', '−₹56.23', '₹0.00', '+₹12,34,567.89']);
  assert.deepEqual([amountFor(150), amountFor(199), amountFor(200), amountFor(299), amountFor(300), amountFor(486)], [7500, 7500, 10000, 10000, 12500, 12500]);
  const w = await settledWorld();
  const amount = amountFor(w.sealed.seal.buying[0].volumeRatioHundredths);

  // 10:00 on 13 Oct: the 09:30 candle is read from Kite and kept; the call is open with no close yet, at only its costs so far.
  const morning = viewOf(w.morning.board);
  assert.ok(w.kite.urls().includes('https://api.kite.trade/instruments/historical/900001/minute?from=2026-10-13+09:30:00&to=2026-10-13+09:35:00'));
  const saved = JSON.parse(readFileSync(w.entriesFile, 'utf8'));
  assert.deepEqual([saved.prices.SYNA, saved.prices.SYNM ?? null], [{ '2026-10-13': { price: '888.5', auction: '09:30' } },
    saved.prices.SYNM === undefined ? null : { '2026-10-13': { price: '1001.05', auction: '09:31' } }], 'the first minute with a trade at or after 09:30');
  assert.equal(statSync(w.entriesFile).mode & 0o777, 0o600);
  const [open] = morning[0].rows;
  assert.deepEqual([open[0], open[1], open[3], open[6]], ['SYNA · Buy', `₹${amount.toLocaleString('en-IN')} · ₹888.50 at 09:30 13 Oct`, 'no close yet', 'open · exits 19 Oct if no holiday']);
  assert.match(open[4], /^▼ −0\.\d\d%$/);
  assert.match(open[5], /^−₹\d+\.\d\d so far$/);

  // 20 Oct, with no Kite session: the kept price settles it at the 19 Oct close, and SYNA sealed again is already held.
  const { board } = w.later;
  assert.equal(w.later.ok, true, w.lines.join('\n'));
  assert.deepEqual(JSON.parse(readFileSync(w.boardFile, 'utf8')), board);
  assert.equal(statSync(w.boardFile).mode & 0o777, 0o600);
  assert.match(board.status, /^latest seal: 13 Oct 2026 bars · hash chain verified · 2 seals · 09:30 prices \d+\/\d+ · computed 09:00 IST 20 Oct 2026$/);
  assert.match(board.notice, /entries at 09:30 IST · ₹7,500 to ₹12,500 a call by volume/);
  assert.deepEqual(board.tabs.map((t) => [t.id, t.sheets.map((x) => x.id)]), [['setups', ['lists']], ['calls', ['calls']]]);
  const view = viewOf(board);
  assert.deepEqual(view.slice(0, 4).map((b) => b.heading), ['19 Oct 2026 · no seal', '16 Oct 2026 · no seal', '15 Oct 2026 · no seal', '14 Oct 2026 · no seal']);
  assert.match(view[4].heading, /^13 Oct 2026 calls · sealed 08:30 IST 14 Oct 2026 · buy 1 · sell 0$/);
  assert.deepEqual(view[4].rows, [['SYNA · Buy', '—', '—', '—', '—', '—', 'already held from 12 Oct']]);
  assert.deepEqual(view[4].lines, ['Day total: no call has entered yet']);
  // 888.50 → 905.00 is +1.86% before costs and +1.63% after (costs-in-1 on a ₹1,00,000 call); the P&L is that share of the amount.
  const pnl = Math.round((amount * 100 * 16329) / 1000000);
  const pnlText = paiseText(pnl);
  assert.deepEqual(view[5].rows, [['SYNA · Buy', `₹${amount.toLocaleString('en-IN')} · ₹888.50 at 09:30 13 Oct`, view[5].rows[0][2], '₹905.00 · exit 19 Oct close', '▲ +1.63%', pnlText,
    'closed 19 Oct']]);
  assert.match(view[5].rows[0][2], /^\d+\.\d$/, 'shares to one decimal');
  assert.deepEqual(view[5].lines, [`Day total: ${pnlText} · ▲ +1.63% on ₹${amount.toLocaleString('en-IN')} entered`]);
  const overall = view[6];
  assert.equal(overall.heading, 'Overall');
  assert.deepEqual(overall.lines, [`Total: ${pnlText} · ▲ +1.63% on ₹${amount.toLocaleString('en-IN')} entered, so the overall average is positive`,
    '2 calls · 0 open · 1 closed · 0 awaiting entry · 1 already held']);
  assert.deepEqual([view[7].heading, view[7].rows], ['Running total by day', [['13 Oct 2026', '₹0.00', pnlText], ['12 Oct 2026', pnlText, pnlText]]]);
  const details = view[8];
  assert.deepEqual([details.collapsed, details.blocks.map((b) => b.heading)], [true, ['How this is computed', 'Forward record against random picks, per ₹1,00,000 call', 'Replay']]);
  assert.match(details.blocks[0].lines[0], /^Entry: 09:30 IST on the session after the data day/);
  assert.match(details.blocks[0].lines[3], /49\.4% correct, \+0\.33% a call/);
  assert.ok(w.lines.includes('Overall'), w.lines.join('\n'));
  assert.ok(w.lines.some((l) => l.startsWith('  SYNA · Buy · ₹') && l.endsWith(' · ₹905.00 · exit 19 Oct close · ▲ +1.63% · ' + pnlText + ' · closed 19 Oct')));
  assert.match(w.lines.at(-1), /^Wrote .*board\.json: open http:\/\/127\.0\.0\.1:4174\/ui\/board\.html after npm run ui$/);

  // A replay report shows in the Details block under its own label.
  const report = { label: 'Replay, not sealed · survivorship: today\'s F&O list applied to past dates · ticks: Oct 2026 lists applied to earlier months',
    asOf: '2026-10-15T11:00:00.000Z', dataDays: { first: '2023-10-13', last: '2026-10-14', withCalls: 719 }, open: summaryOf(), close: summaryOf() };
  mkdirSync(w.replayDir, { recursive: true });
  writeFileSync(join(w.replayDir, `${board.ruleSetId}.json`), JSON.stringify(report));
  const withReplay = viewOf((await w.calls({ env: {} })).board).at(-1).blocks;
  assert.deepEqual(withReplay[2], { heading: report.label,
    lines: ['2023-10-13 – 2026-10-14 · 719 days with calls · computed 16:30 IST 15 Oct 2026 · per ₹1,00,000 call, entering at the next open (not 09:30)'] });
  assert.equal(withReplay[3].heading, 'Replay · entry at the open (sealed 08:30 IST on the next session)');
});

test('BOARD-5 a call sealed after 09:30 still enters at that morning\'s 09:30 price, labelled with its seal time; without Kite it waits', async () => {
  const w = await sealedWorld({ sealAt: '2026-10-13T13:20:00+05:30' });
  const waiting = await w.calls({ env: {} });
  assert.deepEqual(viewOf(waiting.board)[0].rows[0].slice(-1), ['awaiting entry']);
  assert.match(w.lines.join('\n'), /09:30 prices? not read: no Kite session today/);
  const { board } = await w.calls();
  assert.equal(viewOf(board)[0].rows[0][1], `₹${amountFor(w.sealed.seal.buying[0].volumeRatioHundredths).toLocaleString('en-IN')} · ₹888.50 at 09:30 13 Oct · sealed 13:20, after the 09:30 entry`);
});

/** A summarizeLedger-shaped report of one closed call, for the replay's lines. */
function summaryOf() {
  const arm = { calls: 1, closed: 1, open: 0, awaitingEntry: 0, notEntered: 0, repeats: 0, correct: 1, incorrect: 0, flat: 0,
    returnPpm: { mean: 1, median: 1 }, afterCostReturnPpm: { mean: 1, median: 1 }, returnOnBookPpm: { before: 1, after: 1 } };
  return { scanner: arm, coin: arm, paired: { days: 1, meanDifferencePpm: 0 } };
}

test('BOARD-2 a tampered or out-of-chain seal fails the chain check, and the board says so', async () => {
  const w = await sealedWorld();
  const { ruleSetId } = ruleSetIdentity();
  const [first] = await w.store.getSeals({ ruleSetId });
  assert.deepEqual(chainCheck([first], ruleSetId), { ok: true });
  assert.deepEqual(chainCheck([{ ...first, prevHash: 'e'.repeat(64) }], ruleSetId).problem, 'it does not follow the seal before it');
  const text = canonicalJson({ ...JSON.parse(first.sealJson), dataDate: '2026-10-13', prevHash: first.hash });
  await w.store.putSeal({ ruleSetId, dataDate: '2026-10-13', sealJson: text, hash: 'f'.repeat(64), prevHash: first.hash, sealedAt: '2026-10-14T03:30:00.000Z' });
  const result = await w.calls();
  assert.equal(result.ok, false);
  assert.deepEqual(result.board.chain, { ok: false, text: 'hash chain broken at 13 Oct 2026: its text does not match its hash' });
  assert.match(w.lines[0], /hash chain broken at 13 Oct 2026/);
});

test('BOARD-3 ui/board.js renders the board with textContent: Setups first, the Calls tab\'s one view, and Details folded in a details element', async () => {
  const { later: { board } } = await settledWorld();
  const doc = new FakeDocument();
  const parts = { status: doc.createElement('div'), notice: doc.createElement('p'), panel: doc.createElement('div') };
  renderBoard(doc, parts, board, boardView(board));
  assert.equal(parts.status.textContent, board.status);
  assert.equal(parts.notice.textContent, board.notice);
  const pressed = (nav) => nav.querySelectorAll('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')]);
  assert.deepEqual(pressed(parts.panel.children[0]), [['Setups', 'true'], ['Calls', 'false']]);
  assert.equal(parts.panel.children.length, 2, 'one sheet: no sheet buttons');
  assert.equal(parts.panel.querySelector('h3').textContent, board.tabs[0].sheets[0].blocks[0].heading);

  assert.deepEqual(boardView(board, { tab: 'calls', sheet: 'days' }), { tab: 'calls', sheet: 'calls' }, 'an old Day by day link falls back to the one view');
  assert.deepEqual(boardView(board, { tab: 'nope' }), { tab: 'setups', sheet: 'lists' });
  renderBoard(doc, parts, board, { tab: 'calls', sheet: 'calls' });
  assert.equal(parts.panel.children.length, 2, 'the Calls tab has one view, so no sheet buttons');
  const table = parts.panel.querySelector('table');
  assert.deepEqual(table.querySelectorAll('th').map((th) => [th.textContent, th.getAttribute('scope')]).slice(0, 3), [['Stock', 'col'], ['Amount · entry', 'col'], ['Shares', 'col']]);
  const details = parts.panel.querySelector('details');
  assert.equal(details.children[0].tagName, 'SUMMARY');
  assert.equal(details.children[0].textContent, 'Details: how this is computed, the random picks and the 3-year replay');
  assert.deepEqual(details.querySelectorAll('h3').map((h) => h.textContent), ['How this is computed', 'Forward record against random picks, per ₹1,00,000 call', 'Replay']);
});

test('BOARD-4 ui/board.html has the live page\'s Content-Security-Policy, no inline code and no external URL', () => {
  const html = readFileSync(new URL('../ui/board.html', import.meta.url), 'utf8');
  const live = readFileSync(new URL('../ui/live.html', import.meta.url), 'utf8');
  const csp = (page) => page.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1];
  assert.equal(csp(html), csp(live), "connect-src 'self' for data/board.json, nothing else");
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<link'));
  assert.deepEqual([...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map((m) => [m[1].trim(), m[2].trim()]), [['type="module" src="board.js"', '']]);
  assert.doesNotMatch(html, /<style\b|\sstyle=|\son[a-z]+=|(https?:)?\/\/[a-z0-9]/i);
  assert.match(html, /<html lang="en-IN">/);
  assert.match(html, /id="page"[^>]*aria-busy="true"/);
});
