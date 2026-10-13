// The slice 2 screen on the synthetic fixtures, through the view model and the
// renderer (on a fake document). Like fixtures.test.js, this file imports fixtures.js,
// so a broken fixture fails here and there only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { candidates, EVIDENCE_FIXTURES, FIXTURE_AS_OF, FIXTURE_POLICY, FIXTURE_REGISTRY } from '../src/fixtures.js';
import { FIXTURE_HISTORY } from '../src/history-fixtures.js';
import { buildScreen, buildDetail } from '../ui/model.js';
import { renderScreen, renderDetail } from '../ui/render.js';
import { FakeDocument } from './_support/fake-dom.js';
import { withDateGuard } from './_support/date-guard.js';

const env = { asOf: FIXTURE_AS_OF, policy: FIXTURE_POLICY, registry: FIXTURE_REGISTRY };
const setups = Object.values(candidates);
const screen = buildScreen({ ...env, setups });
/** The detail as ui/main.js builds it: with the stock's demo history when one exists. */
const detailWithHistory = (setup) => buildDetail(setup, {
  ...env, ...(FIXTURE_HISTORY[setup.instrument.symbol] ? { history: FIXTURE_HISTORY[setup.instrument.symbol] } : {}),
});

test('UI-30 the fixture screen shows each demo setup with its exact level, evidence and status', () => {
  const rows = (direction) => screen.sides.find((s) => s.direction === direction).rows
    .map((r) => [r.symbol, r.now.price, r.primary.label, r.primary.level, r.primary.line, r.primary.status, r.volume, r.chartOnly]);
  assert.deepEqual(rows('buying'), [
    ['HINDALCO', '₹689.80', 'Buy orders', '₹686.40', 'Visible · 24,000 shares · as of 10:44:50', 'Demo data', 'Volume 2.8× usual · as of 10:45:00', null],
    ['HDFCBANK', '₹1,694.20', 'Chart zone', '₹1,687.50–₹1,690.00', 'Estimated · zone-rule-0 (proposed) · confirmed 09:45:00', 'Demo data', 'Volume · Unavailable · not loaded for this stock', null],
    ['ITC', '₹482.40', 'Chart zone', '₹479.30–₹481.00', 'Estimated · zone-rule-0 (proposed) · confirmed 09:45:00', 'Demo data', 'Volume · Unavailable · not loaded for this stock', 'Chart data only'],
    ['JSWSTEEL', '₹1,034.50', 'Buy orders', '₹1,034.50', 'Visible · 88,000 shares · as of 10:44:57', 'Demo data', 'Volume · Unavailable · not loaded for this stock', null],
  ]);
  assert.deepEqual(rows('selling'), [
    ['TATASTEEL', '₹159.20', 'Reported sell', '₹161.70',
      'Reported · Example Pension Trust (synthetic) · institutional per Example classification list (synthetic) · 08 Oct 2026 · published same day',
      'Demo data · Historical · 08 Oct 2026', 'Volume · Stale · as of 07 Oct 15:30:00', null],
    ['INFY', '₹1,879.20', 'Sell orders', '₹1,887.00', 'Visible · 9,800 shares · as of 10:44:55', 'Demo data · Partial coverage · 3/5 levels', 'Volume unavailable · baseline missing', null],
  ]);
  assert.deepEqual(screen.sides.map((s) => s.countText), ['4 demo setups', '2 demo setups']);
  assert.deepEqual([screen.header.mode, screen.header.when, screen.header.notice],
    ['Demo data', '09 Oct 2026 · 10:45:00 IST', 'Demo setups · not qualified · not ranked · no scan run']);
  assert.ok(!JSON.stringify(screen).includes('Live'));
});

test('UI-31 the rendered page carries every row status, level and evidence line, and Demo data everywhere', () => {
  const doc = new FakeDocument();
  renderScreen(doc, screen);
  assert.equal(doc.getElementById('feed-status').textContent, 'Demo data 09 Oct 2026 · 10:45:00 IST');
  assert.equal(doc.getElementById('notice').textContent, 'Demo setups · not qualified · not ranked · no scan run');
  assert.equal(doc.getElementById('sectors-text').textContent, 'Sector context · Unavailable · not built yet');
  for (const side of screen.sides) {
    const items = doc.getElementById(`rows-${side.direction}`).children;
    assert.equal(items.length, side.count, `${side.direction} rows equal the count`);
    assert.equal(doc.getElementById(`side-${side.direction}-heading`).querySelector('.side-count').textContent, `· ${side.countText}`);
    side.rows.forEach((row, i) => {
      const li = items[i];
      const base = `row-${side.direction}-${i}`;
      const text = (cls) => li.querySelector(`.${cls}`).textContent;
      assert.equal(li.querySelector('.row-open').textContent, row.symbol);
      assert.equal(text('row-label'), row.primary.label);
      assert.equal(text('row-level'), row.primary.level);
      assert.ok(li.querySelector('.row-level').classes.includes(`liveness-${row.primary.liveness}`));
      assert.equal(text('row-line'), row.primary.line);
      assert.equal(text('status'), row.primary.status);
      assert.match(text('status'), /^Demo data/);
      assert.equal(text('row-volume'), row.volume);
      assert.equal(li.querySelector('.row-open').getAttribute('aria-describedby'), `${base}-label ${base}-level ${base}-status`);
      assert.equal(li.querySelector('.row-open').dataset.setupId, row.id);
      assert.doesNotMatch(li.textContent, /Live/);
    });
  }
});

test('UI-32 a section says "not loaded" only when no fixture of that kind exists for the stock', () => {
  const KIND = { orders: 'LiquiditySnapshot', zones: 'ChartZone', reported: 'InstitutionalActivity', traded: 'VolumeProfile', volume: 'VolumeContext', futures: 'InstrumentContext',
    history: 'HistoricalMatchSet' };
  const symbolOf = (r) => (r.kind === 'InstrumentContext' ? r.stock.symbol : r.instrument?.symbol);
  let checked = 0;
  let historyChecked = 0;
  for (const setup of setups) {
    const detail = detailWithHistory(setup);
    for (const section of detail.sections) {
      if (!section.missing?.includes('not loaded for this stock')) continue;
      assert.ok(section.key in KIND, `${setup.id}: unexpected not-loaded section ${section.key}`);
      const exists = section.key === 'history'
        ? FIXTURE_HISTORY[setup.instrument.symbol] !== undefined
        : EVIDENCE_FIXTURES.some((r) => r.kind === KIND[section.key] && symbolOf(r) === setup.instrument.symbol);
      if (section.key === 'history') historyChecked += 1;
      assert.equal(exists, false, `${setup.id} says ${section.key} is not loaded, but a fixture exists`);
      checked += 1;
    }
  }
  assert.ok(checked > 5);
  assert.ok(historyChecked >= 1, 'at least one stock has no demo history');
  const missing = (symbol, key) => buildDetail(candidates[`${symbol}`], env).sections.find((s) => s.key === key).missing;
  assert.equal(missing('ITC_BUYING', 'orders'), 'Visible orders unavailable · no depth for this stock');
  assert.equal(missing('ITC_BUYING', 'reported'), 'No matching institutional report available');
  assert.equal(missing('TATASTEEL_SELLING', 'futures'), 'Futures context unavailable · no contract in source');
});

test('UI-33 only the chart-data-only setup says so', () => {
  const flagged = screen.sides.flatMap((s) => s.rows).filter((r) => r.chartOnly !== null).map((r) => r.symbol);
  assert.deepEqual(flagged, ['ITC']);
});

test('UI-34 every detail renders the same primary level as its row, and nothing reads Live', () => {
  const doc = new FakeDocument();
  const rows = screen.sides.flatMap((s) => s.rows);
  for (const setup of setups) {
    const detail = buildDetail(setup, env);
    const row = rows.find((r) => r.id === setup.id);
    assert.deepEqual(detail.primary, row.primary, setup.id);
    const container = doc.getElementById('detail-inner');
    renderDetail(doc, container, detail);
    const primary = container.querySelector('.detail-primary');
    assert.equal(primary.querySelector('.row-level').textContent, row.primary.level, setup.id);
    assert.equal(primary.querySelector('.status').textContent, row.primary.status, setup.id);
    assert.equal(container.querySelector('.detail-title').textContent, setup.instrument.symbol);
    assert.match(container.querySelector('.detail-demo').textContent, /^Demo data · /);
    const titles = container.querySelectorAll('.detail-section-title').map((h) => h.textContent);
    assert.deepEqual(titles, ['Levels on this stock', 'Visible orders', 'Chart zone', 'Reported activity', 'Traded volume', 'Volume', 'Futures context', 'Price chart', 'Past comparisons', 'Qualification'], setup.id);
    assert.doesNotMatch(container.textContent, /Live/, setup.id);
  }
});

test('UI-35 HDFCBANK shows its corrected report once, at version 2, with version 1 marked superseded', () => {
  const reported = buildDetail(candidates.HDFCBANK_BUYING, env).sections.find((s) => s.key === 'reported');
  assert.equal(reported.items.length, 1);
  const [item] = reported.items;
  assert.deepEqual([item.label, item.price, item.quantity, item.version, item.status],
    ['Reported buy', '₹1,689.95 weighted average', 'Quantity 4,50,000 shares', 'Version 2', 'Demo data · Historical · 06 Oct 2026']);
  assert.deepEqual(item.earlier, [{ text: 'Version 1 · Quantity 5,00,000 shares', status: 'Demo data · Superseded by version 2' }]);
  const levels = buildDetail(candidates.HDFCBANK_BUYING, env).levels.map((l) => l.price);
  assert.equal(levels.filter((p) => p.startsWith('₹1,689.95')).length, 1, 'the superseded version adds no level');
});

test('UI-36 search renders a no-match note with a clear-search button', () => {
  const doc = new FakeDocument();
  renderScreen(doc, buildScreen({ ...env, setups, query: 'zzz' }));
  for (const direction of ['buying', 'selling']) {
    const note = doc.getElementById(`note-${direction}`);
    assert.equal(note.hidden, false);
    assert.match(note.textContent, /^No demo setups match “ZZZ”/);
    assert.equal(note.querySelector('button').dataset.action, 'clear-search');
    assert.equal(doc.getElementById(`rows-${direction}`).children.length, 0);
  }
});

test('UI-37 building and rendering the fixture screen never reads the clock', () => {
  withDateGuard(() => {
    const doc = new FakeDocument();
    renderScreen(doc, buildScreen({ ...env, setups }));
    for (const setup of setups) renderDetail(doc, doc.getElementById('detail-inner'), buildDetail(setup, env));
  });
});
