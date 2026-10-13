// Slice 3: the Past comparisons renderer on a fake document (UI).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { historyBody } from '../ui/history-render.js';
import { comparisonView } from '../src/comparison-display.js';
import { FIXTURE_HISTORY, FIXTURE_HISTORY_POLICY } from '../src/history-fixtures.js';
import { FIXTURE_AS_OF } from '../src/fixtures.js';
import { HISTORY_TEXT } from '../src/history-text.js';
import { FakeDocument } from './_support/fake-dom.js';
import { scan, violations } from './_support/scan.js';

const view = (symbol) => comparisonView(FIXTURE_HISTORY[symbol], { asOf: FIXTURE_AS_OF, policy: FIXTURE_HISTORY_POLICY });
const body = (symbol) => historyBody(new FakeDocument(), view(symbol));
const texts = (root, selector) => root.querySelectorAll(selector).map((n) => n.textContent);
const childTags = (node) => node.children.map((c) => c.tagName.toLowerCase());

/** ui/ modules import siblings or src/ modules only (the ui-static rule). */
const uiImport = (spec) => (spec.startsWith('./') && !spec.slice(2).includes('/') && spec.endsWith('.js'))
  || (spec.startsWith('../src/') && !spec.slice(7).includes('/') && spec.endsWith('.js'));

test('UI-39 the HINDALCO panel renders status, coverage, both tables, the baseline and the details, as text only', () => {
  const v = view('HINDALCO');
  const root = body('HINDALCO');
  assert.equal(root.tagName, 'DIV');
  assert.equal(root.className, 'history');
  const status = root.querySelector('.history-status');
  assert.equal(status.tagName, 'P');
  assert.equal(status.querySelector('.status').textContent, 'Demo data · Daily comparison · based on 08 Oct 2026');
  const notes = texts(root, '.item-note');
  for (const line of [v.reference, v.searched, v.found]) assert.ok(notes.includes(line), line);
  assert.match(v.searched, /^Searched 08 Oct 2024 – 07 Oct 2026 · \d+ of \d+ sessions with data$/);
  const titles = texts(root, '.book-side-title');
  assert.deepEqual(titles.slice(0, 2), ['Last 5', 'Last 10']);
  assert.match(titles[2], /^Same-stock baseline · \d+ episodes since /);
  assert.equal(titles[3], 'Pending outcomes');
  const tables = root.querySelectorAll('.history-table');
  assert.equal(tables.length, 3, 'Last 5, Last 10 and the baseline');
  for (const table of tables) {
    assert.deepEqual(childTags(table), ['thead', 'tbody']);
    const heads = table.querySelector('thead').querySelectorAll('th');
    assert.deepEqual(heads.map((th) => th.textContent), ['', '+1 trading day', '+3 trading days', '+5 trading days']);
    const rows = table.querySelector('tbody').querySelectorAll('tr');
    assert.deepEqual(rows.map((tr) => tr.children[0].textContent), ['Higher · lower · flat', 'Median change', 'Range']);
    for (const tr of rows) {
      assert.deepEqual(childTags(tr), ['th', 'td', 'td', 'td']);
      for (const td of tr.querySelectorAll('td')) assert.equal(td.className, 'num');
    }
  }
  const more = root.querySelector('details');
  assert.equal(more.className, 'history-more');
  assert.equal(more.querySelector('summary').textContent, 'Dated examples and matching rules');
  const examples = more.querySelector('.history-list').children;
  assert.equal(examples.length, 10, 'the Last 10, most recent first');
  assert.equal(examples[0].querySelector('.item-line').textContent, v.examples[0].heading);
  assert.equal(examples[0].querySelectorAll('.item-note').length, 3);
  const rules = more.querySelectorAll('ul')[1];
  assert.ok(rules.children.map((li) => li.textContent).includes('Prior trend shown, not matched'));
  assert.equal(more.children.at(-1).textContent, HISTORY_TEXT.caveat);
  assert.throws(() => { root.innerHTML = '<b>x</b>'; }, /parses HTML/, 'the fake document refuses markup');
});

test('UI-40 sparse, pending, insufficient, empty and unavailable panels read honestly and never show a zero placeholder', () => {
  const tata = body('TATASTEEL');
  const examples = tata.querySelector('details').querySelector('.history-list').children;
  assert.equal(examples.length, 3, 'three matured examples');
  assert.deepEqual(texts(tata, '.item-note').filter((t) => t.includes('fewer comparable')), ['3 of 5 · fewer comparable episodes exist', '3 of 10 · fewer comparable episodes exist']);
  const pendingLists = tata.querySelectorAll('.history-list').filter((ul) => ul.parent === tata);
  assert.equal(pendingLists.length, 1);
  const pending = pendingLists[0].children.map((li) => li.textContent);
  assert.deepEqual(pending, ['06 Oct 2026 · 3 more sessions until all outcomes are known']);
  assert.ok(examples.every((li) => !li.textContent.includes('06 Oct 2026')), 'a pending episode is only in the pending list');
  assert.match(texts(body('HDFCBANK'), '.missing')[0], /^Insufficient comparable history · \d+ episodes, 20 needed$/);
  assert.match(body('HDFCBANK').querySelector('.status').textContent, /^Demo data · Partial coverage · /);
  const itc = body('ITC');
  assert.deepEqual(texts(itc, '.missing'), ['No comparable episodes in the search window', 'Insufficient comparable history · 0 episodes, 20 needed']);
  assert.equal(itc.querySelectorAll('.history-table').length, 0);
  assert.equal(itc.querySelectorAll('.history-list').length, 1, 'no pending list when nothing is pending');
  const jsw = body('JSWSTEEL');
  assert.deepEqual(texts(jsw, '.missing'), ['Unavailable · baseline missing']);
  assert.equal(jsw.querySelector('.status').textContent, 'Demo data · Unavailable · baseline missing');
  assert.equal(jsw.querySelectorAll('details').length, 0);
  assert.doesNotMatch(jsw.textContent, /%/, 'no percentage at all for an unavailable comparison');
  assert.equal(itc.querySelectorAll('.num').length, 0, 'no outcome cells without comparable episodes');
  assert.doesNotMatch(itc.textContent, /Median change|trading day/);
  for (const symbol of Object.keys(FIXTURE_HISTORY)) {
    for (const node of body(symbol).descendants()) assert.ok(!['0%', '0.00%', '0'].includes(node.textContent), `${symbol}: a zero placeholder`);
  }
});

test('UI-41 the renderer is portable, imports nothing, uses no markup sinks, timers or links; the demo wording makes no claims', () => {
  const src = readFileSync(new URL('../ui/history-render.js', import.meta.url), 'utf8');
  assert.deepEqual(violations(src, 'ui/history-render.js', { importOk: uiImport, importRule: './<file>.js or ../src/<file>.js' }), []);
  const idents = new Set(scan(src, 'ui/history-render.js').tokens.filter((t) => t.type === 'ident').map((t) => t.value));
  for (const banned of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'setTimeout', 'setInterval', 'href', 'import', 'setAttribute', 'eval', 'Function']) {
    assert.ok(!idents.has(banned), `history-render.js uses ${banned}`);
  }
  assert.doesNotMatch(src, /href|HTML/, 'no link or markup words in code or strings');
  const words = /\b(win|wins|winning|winner|winners)\b|probab|chance|likely|predict|signal/i;
  for (const symbol of Object.keys(FIXTURE_HISTORY)) {
    const all = [];
    const collect = (v) => { if (typeof v === 'string') all.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(collect); };
    collect(view(symbol));
    for (const t of all) assert.doesNotMatch(t, words, `${symbol}: ${t}`);
    assert.doesNotMatch(body(symbol).textContent, words);
  }
});
