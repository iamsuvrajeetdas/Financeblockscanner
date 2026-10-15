import './_support/no-network.js';
// The Calls tab: npm run calls (jobs/calls.js) on a local store sealed by npm run scan checks
// the hash chain, prints the three sheets and writes data/board.json; ui/board.js renders that
// file with textContent only; ui/board.html keeps the live page's Content-Security-Policy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { RULE_SET } from '../src/rule-sets.js';
import { canonicalJson } from '../src/canonical.js';
import { main as scanMain, ruleSetIdentity } from '../jobs/scan.js';
import { chainCheck, main, paiseText, parseCallsArgs } from '../jobs/calls.js';
import { boardView, renderBoard } from '../ui/board.js';
import { callWorld, seedBars } from './_support/call-world.js';
import { FakeDocument } from './_support/fake-dom.js';
import { testTempDir } from './_support/no-network.js';

const FROZEN = Object.freeze({ ...RULE_SET, frozenAt: '2026-10-01T00:00:00+05:30', constantsHash: ruleSetIdentity().constantsHash });

/** A store sealed at 08:30 on 13 Oct for D = 12 Oct (SYNA buying, so it enters at the open), with bars then fetched through 19 Oct, and npm run calls on 20 Oct. */
async function sealedWorld() {
  const w = await callWorld({ through: '2026-10-12', at: '2026-10-13T08:30:00+05:30' });
  const sealed = await scanMain({ argv: [], env: {}, print: () => {}, now: w.clock.now, store: w.store, kiteDir: w.kiteDir, ruleSet: FROZEN });
  assert.equal(sealed.sealed, true);
  await seedBars(w.store, { through: '2026-10-19', version: 2 });
  w.clock.set('2026-10-20T09:00:00+05:30');
  const lines = [];
  const boardFile = join(testTempDir('board-'), 'data', 'board.json');
  const replayDir = testTempDir('replay-');
  const calls = () => main({ argv: ['--store', 'local'], env: {}, print: (l) => lines.push(l), now: w.clock.now, store: w.store, ruleSet: FROZEN, boardFile, replayDir });
  return { ...w, sealed, lines, boardFile, replayDir, calls };
}

const sheetOf = (board, id) => board.tabs[1].sheets.find((s) => s.id === id);

test('BOARD-1 npm run calls checks the chain, prints the three sheets with no-seal weekdays, and writes data/board.json', async () => {
  assert.deepEqual(parseCallsArgs(['--', '--store', 'supabase']), { store: 'supabase' });
  assert.throws(() => parseCallsArgs(['--month', '2026-10']), (e) => e.code === 'config_invalid');
  assert.deepEqual([paiseText(377362), paiseText(-5623), paiseText(0), paiseText(123456789)], ['+₹3,773.62', '−₹56.23', '₹0.00', '+₹12,34,567.89']);
  const w = await sealedWorld();
  const result = await w.calls();
  assert.equal(result.ok, true, w.lines.join('\n'));
  const { board } = result;
  assert.deepEqual(JSON.parse(readFileSync(w.boardFile, 'utf8')), board);
  assert.equal(statSync(w.boardFile).mode & 0o777, 0o600);
  assert.deepEqual(board.chain, { ok: true, text: 'hash chain verified · 1 seal' });
  assert.match(board.status, /^latest seal: 12 Oct 2026 bars · hash chain verified · 1 seal · computed 09:00 IST 20 Oct 2026$/);
  assert.deepEqual(board.tabs.map((t) => [t.id, t.sheets.map((s) => s.id)]), [['setups', ['lists']], ['calls', ['days', 'cumulative', 'overall']]]);

  // Day by day, newest first: the weekdays after 12 Oct have no seal; 12 Oct's call entered at the 13 Oct open and closed at its horizon.
  const days = sheetOf(board, 'days').blocks;
  assert.deepEqual(days.slice(0, 5).map((b) => b.heading), ['19 Oct 2026', '16 Oct 2026', '15 Oct 2026', '14 Oct 2026', '13 Oct 2026'].map((d) => `${d} bars · no seal`));
  assert.match(days[5].heading, /^12 Oct 2026 bars · sealed 08:30 IST 13 Oct 2026 · seal [0-9a-f]{16} · buy 1 · sell 0$/);
  assert.deepEqual(days[5].rows, [['SYNA · Buying', '13 Oct open ₹887.00', '19 Oct close ₹905.00 · 5th session close', '+2.03% → +1.81%', '+₹1,804.96', 'Correct', '']]);
  assert.deepEqual(days[5].lines, ['realised after costs +₹1,804.96 · open after estimated costs ₹0.00']);
  // Cumulative, newest first: the ₹50 lakh book after the exit, before and after costs.
  const [latest] = sheetOf(board, 'cumulative').blocks[0].rows;
  assert.deepEqual(latest.slice(0, 6), ['19 Oct 2026', '0', '+₹2,029.30 → +₹1,923.58', '₹0.00 → ₹0.00', '+₹2,029.30 → +₹1,804.96', '+0.04% → +0.04%']);
  const overall = sheetOf(board, 'overall').blocks;
  assert.deepEqual(overall[0].lines.slice(0, 2), ['Scanner: 1 call · 1 closed · 0 open · 0 awaiting entry · 0 repeats · 0 not entered', '  fewer than 5 closed calls · too few to summarise']);
  assert.deepEqual(overall.at(-1), { heading: 'Replay', lines: ['No replay yet: run npm run replay -- --store supabase'] });
  // Setups: the latest seal's lists.
  const lists = board.tabs[0].sheets[0].blocks;
  assert.deepEqual(lists[1].rows, [['1', 'SYNA', '₹880.00–₹889.00', '07 Oct 2026 · zone day 3 of 10', '₹886.00 · 12 Oct', lists[1].rows[0][5]]]);
  assert.ok(w.lines.includes('DAY BY DAY') && w.lines.includes('CUMULATIVE') && w.lines.includes('OVERALL'), w.lines.join('\n'));
  assert.ok(w.lines.includes('  SYNA · Buying · 13 Oct open ₹887.00 · 19 Oct close ₹905.00 · 5th session close · +2.03% → +1.81% · +₹1,804.96 · Correct'));
  assert.match(w.lines.at(-1), /^Wrote .*board\.json: open http:\/\/127\.0\.0\.1:4174\/ui\/board\.html after npm run ui$/);

  // A replay report shows under its own label on the Overall sheet.
  const report = { label: 'Replay, not sealed · survivorship: today\'s F&O list applied to past dates · ticks: Oct 2026 lists applied to earlier months',
    asOf: '2026-10-15T11:00:00.000Z', dataDays: { first: '2023-10-13', last: '2026-10-14', withCalls: 719 }, open: summaryOf(), close: summaryOf() };
  mkdirSync(w.replayDir, { recursive: true });
  writeFileSync(join(w.replayDir, `${board.ruleSetId}.json`), JSON.stringify(report));
  const withReplay = sheetOf((await w.calls()).board, 'overall').blocks;
  assert.deepEqual(withReplay[1], { heading: report.label, lines: ['2023-10-13 – 2026-10-14 · 719 days with calls · computed 16:30 IST 15 Oct 2026'] });
  assert.equal(withReplay[2].heading, 'Replay · entry at the open (sealed 08:30 IST on the next session)');
});

/** A summarizeLedger-shaped report of one closed call, for the replay's Overall rows. */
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

test('BOARD-3 ui/board.js renders the board with textContent: Setups first, the Calls tab with its three sheets, an unknown view falling back', async () => {
  const { board } = await (await sealedWorld()).calls();
  const doc = new FakeDocument();
  const parts = { status: doc.createElement('div'), notice: doc.createElement('p'), panel: doc.createElement('div') };
  renderBoard(doc, parts, board, boardView(board));
  assert.equal(parts.status.textContent, board.status);
  assert.equal(parts.notice.textContent, board.notice);
  const pressed = (nav) => nav.querySelectorAll('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')]);
  assert.deepEqual(pressed(parts.panel.children[0]), [['Setups', 'true'], ['Calls', 'false']]);
  assert.equal(parts.panel.children.length, 2, 'one sheet: no sheet buttons');
  assert.equal(parts.panel.querySelector('h3').textContent, board.tabs[0].sheets[0].blocks[0].heading);

  assert.deepEqual(boardView(board, { tab: 'calls', sheet: 'nope' }), { tab: 'calls', sheet: 'days' });
  assert.deepEqual(boardView(board, { tab: 'nope' }), { tab: 'setups', sheet: 'lists' });
  renderBoard(doc, parts, board, { tab: 'calls', sheet: 'cumulative' });
  assert.deepEqual(pressed(parts.panel.children[1]), [['Day by day', 'false'], ['Cumulative', 'true'], ['Overall', 'false']]);
  assert.equal(parts.panel.children[1].getAttribute('aria-label'), 'Calls');
  const table = parts.panel.querySelector('table');
  assert.deepEqual(table.querySelectorAll('th').map((th) => [th.textContent, th.getAttribute('scope')]).slice(0, 2), [['Session', 'col'], ['Open calls', 'col']]);
  assert.equal(table.querySelectorAll('tr')[1].querySelectorAll('td')[0].textContent, '19 Oct 2026');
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
