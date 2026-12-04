// Slice 4: the read-only stock lookup (ui/live.html and ui/live-*.js), on payloads shaped
// like the local live server's, with records built by the real constructors. Tests that
// need the integrated contract (session phases, failed_validation, futures-quotes or an
// Unavailable HistoricalMatchSet) skip until INTEGRATE applies the shared edits (D02).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  readLivePayload, buildLiveView, buildUniverseView, buildStrategiesView, normalizeSymbol, LIVE_PAYLOAD_VERSION, COVERAGE_LINE_CAP, CLOCK_SKEW_LIMIT_MS, BOOK_LEVELS, MAX_BARS,
} from '../ui/live-model.js';
import { renderLive, renderUniverse, renderMessage, renderServerLost, renderServerRetrying, renderCalls, renderWatchlist, renderStrategies } from '../ui/live-render.js';
import { candleData, aggregate, indexOfDate, sealOverlays, PERIODS } from '../ui/live-chart.js';
import { LIVE_COPY } from '../ui/live-copy.js';
import { historyBody } from '../ui/history-render.js';
import { makeQuote, makeLiquiditySnapshot, makeInstrumentContext, makeChartZone, unavailable, PROPOSED_POLICY } from '../src/evidence.js';
import { SOURCE_IDS, makeSourceRegistry } from '../src/sources.js';
import { LABELS, TAGS, MISSING_LABELS, STATUS, TEXT } from '../src/text.js';
import { parseInstant } from '../src/time.js';
import { isRegistered } from '../src/registry.js';
import { compareHistory, comparisonUnavailable } from '../src/comparison.js';
import { comparisonView } from '../src/comparison-display.js';
import { buildSessionCalendar } from '../src/calendar.js';
import { FIXTURE_HISTORY } from '../src/history-fixtures.js';
import { quoteInput, snapshotInput, futuresInput, zoneInput, stock as hindalco, otherStock, fut } from './_support/builders.js';
import { TEST_DEF, plantedTable, seriesFrom, finalAfter } from './_support/history-builders.js';
import { expectCode, withDateGuard } from './_support/date-guard.js';
import { scan, violations } from './_support/scan.js';
import { FakeDocument } from './_support/fake-dom.js';
import { FakeLiveDocument } from './_support/fake-live-dom.js';

// No test here may reach a host: any fetch not stubbed by a test throws.
const NETWORK_DISABLED = 'network disabled in tests';
globalThis.fetch = () => { throw new Error(NETWORK_DISABLED); };

const INTEGRATED = SOURCE_IDS.includes('futures-quotes');
const PENDING = !INTEGRATED && 'needs INTEGRATE shared edits';

const UI = new URL('../ui/', import.meta.url);
const read = (file) => readFileSync(new URL(file, UI), 'utf8');
const LIVE_FILES = ['sections.js', 'live-boot.js', 'live-chart.js', 'live-copy.js', 'live-main.js', 'live-model.js', 'live-render.js'];

const DAY = '2026-10-13';
const T = (hms, day = DAY) => `${day}T${hms}+05:30`;
const AS_OF = T('11:02:05');
const ms = (iso) => parseInstant(iso);
const json = (value) => JSON.parse(JSON.stringify(value));

const CONNECTIONS = Object.freeze({ quotes: 'observed', depth: 'observed', 'instrument-master': 'observed', [INTEGRATED ? 'futures-quotes' : 'futures-eod']: 'observed' });
const REGISTRY = makeSourceRegistry({ mode: 'live', connections: CONNECTIONS });
const FULL = Object.freeze({ observed: 5, expected: 5, unit: 'levels', truncated: false });
const level = (price, quantity, orderCount) => ({ price, quantity, ...(orderCount === undefined ? {} : { orderCount }) });
const BIDS = [level('885.95', 100, 1), level('885.90', 200, 2), level('885.85', 300, 3), level('885.80', 400, 4), level('885.75', 500, 5)];
const ASKS = [level('886.00', 200, 2), level('886.05', 400, 3), level('886.10', 600), level('886.15', 800, 5), level('886.20', 1000, 6)];

const FEED = Object.freeze({
  state: 'open', since: ms(T('09:00:00')), attempt: 0, nextRetryAt: null, lastMessageAt: ms(T('11:02:04')), lastError: null, restOnly: false,
  session: { expiresAt: '2026-10-14T06:00:00+05:30', expired: false }, clockSkewMs: 120, dayStatus: 'session',
});
const UNIVERSE = Object.freeze({
  date: DAY, stocks: 213, withQuote: 211, withBook: 211, withFutures: 213,
  excluded: [
    { symbol: 'IDEA', kind: 'LiquiditySnapshot', code: 'tick_misaligned', field: 'bids[0].price' },
    { symbol: 'YESBANK', kind: 'Quote', code: 'exchange_after_receive', field: 'exchangeTime' },
  ],
});

const quoteRecord = (over = {}) => makeQuote(quoteInput({
  id: 'kite:quote:HINDALCO', lastPrice: '886.00', exchangeTime: T('11:02:04'), availableAt: T('11:02:04'), sourceId: 'kite:ws', ...over,
}));
const bookRecord = (over = {}) => makeLiquiditySnapshot(snapshotInput({
  id: 'kite:book:HINDALCO', bids: BIDS, asks: ASKS, exchangeTime: T('11:02:03'), receiveTime: T('11:02:04'), coverage: { bid: FULL, ask: FULL },
  sourceId: 'kite:ws', ...(INTEGRATED ? { sessionPhase: 'continuous' } : {}), ...over,
}));
const futuresRecord = (over = {}) => makeInstrumentContext(futuresInput({
  id: 'kite:futures:HINDALCO26OCTFUT', futures: fut({ lotSize: 700 }), volume: { value: 2800, unit: 'shares', segment: 'FUT' },
  openInterest: { value: 7000, unit: 'shares', segment: 'FUT' }, observedAt: T('11:01:30'), availableAt: T('11:01:31'),
  coverage: { observed: 1, expected: 1, unit: 'quotes' }, sourceId: 'kite:rest-quote', ...over,
}));

/** History the store could not build, as an unavailable comparison (needs no shared edit). */
const NO_HISTORY = comparisonUnavailable({
  instrument: hindalco(), definition: TEST_DEF, asOf: T('08:00:00'), reasonCode: 'missing_session', provenance: 'observed', sourceId: 'daily-bars',
});

/** A payload as the live server sends it; `over` replaces top-level keys (stock: null for none). */
function payload(options = {}) {
  const { records = [quoteRecord(), bookRecord(), futuresRecord()], checks = [], history = NO_HISTORY, symbol = 'HINDALCO', bars, ...over } = options;
  return json({
    v: 1, asOf: AS_OF, registry: { mode: 'live', connections: CONNECTIONS }, policy: { ...PROPOSED_POLICY }, feed: FEED, universe: UNIVERSE,
    stock: { symbol, records, checks, history, ...(bars === undefined ? {} : { bars }) },
    ...over,
  });
}
const viewOf = (p) => buildLiveView(readLivePayload(p));

/** expectCode, plus the field the error names. */
function expectField(fn, code, field, message) {
  expectCode(assert, fn, code, message);
  try { fn(); } catch (error) { assert.equal(error.field, field, message); }
}

/** `n` levels a side from the touch outwards, on the 0.05 tick. */
const deepLevels = (touchPaise, step, n) => Array.from({ length: n }, (_, i) => level(((touchPaise + step * i) / 100).toFixed(2), 100 * (i + 1)));
const deepCoverage = (n) => ({ observed: n, expected: n, unit: 'levels', truncated: false });

/** Every string value in a view, with its path. */
function strings(value, path = '$', out = []) {
  if (typeof value === 'string') out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) strings(v, `${path}.${k}`, out);
  return out;
}

function assertDeepFrozen(value, path = '$') {
  if (value && typeof value === 'object') {
    assert.ok(Object.isFrozen(value), `${path} is frozen`);
    for (const [k, v] of Object.entries(value)) assertDeepFrozen(v, `${path}.${k}`);
  }
}

const sectionOf = (view, key) => view.stock.sections.find((s) => s.key === key);

/** An observed comparison of HINDALCO's own history, referenced on 09 Oct 2026. */
const HISTORY_END = '2026-10-09';
const HISTORY_POLICY = Object.freeze({ ...PROPOSED_POLICY, latestSessionDate: '2026-10-12', latestFinalBarDate: HISTORY_END });
function observedComparison(symbol = 'HINDALCO') {
  const PLANTED = [[0, 110, 280], [3, 100, 300], [60, 100, 300], [120, 100, 300], [180, 100, 300]];
  const series = seriesFrom({ symbol, rows: plantedTable(3, 560, PLANTED, { end: HISTORY_END }) });
  const asOf = finalAfter(HISTORY_END);
  const calendar = buildSessionCalendar([series], { asOf, definition: TEST_DEF });
  return compareHistory({ series, calendar, definition: TEST_DEF, asOf, policy: { latestSessionDate: HISTORY_END, latestFinalBarDate: HISTORY_END } });
}

// ---------------------------------------------------------------- static page

const HTML_SINKS = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'DOMParser', 'createContextualFragment', 'srcdoc', 'eval', 'setTimeout', 'setInterval', 'execScript', 'performance',
  'setHTMLUnsafe', 'parseHTMLUnsafe', 'setAttributeNS', 'requestAnimationFrame']);

/** The ui-static DOM-safety token checks (UI-21), plus no timers of any kind and no link set anywhere. */
function domViolations(src, file) {
  const { tokens } = scan(src, file);
  const out = [];
  const t = (k) => tokens[k] ?? { type: 'eof', value: '' };
  for (let k = 0; k < tokens.length; k += 1) {
    const tok = tokens[k];
    if (tok.type === 'string' && tok.value.toLowerCase().includes('javascript:')) out.push(`${tok.where}: javascript: URL`);
    if ((tok.type === 'string' || tok.type === 'template') && tok.value.includes('HTML')) out.push(`${tok.where}: a string naming an HTML sink`);
    if (tok.type === 'string' && tok.value.toLowerCase() === 'href') out.push(`${tok.where}: href set by name`);
    if (tok.type !== 'ident') continue;
    if (tok.value === 'href' && t(k - 1).value === '.' && t(k + 1).value === '=') out.push(`${tok.where}: a link set in JavaScript`);
    if (HTML_SINKS.has(tok.value)) out.push(`${tok.where}: ${tok.value}`);
    if ((tok.value === 'write' || tok.value === 'writeln') && t(k - 1).value === '.') out.push(`${tok.where}: .${tok.value}()`);
    if (tok.value === 'assign' && t(k - 1).value === '.' && t(k - 2).value === 'Object') out.push(`${tok.where}: Object.assign`);
    if (tok.value === 'Function' && t(k - 1).value !== '.') out.push(`${tok.where}: Function constructor`);
    if (tok.value === 'setAttribute' && t(k + 1).value === '(') {
      const name = t(k + 2);
      if (name.type !== 'string') out.push(`${tok.where}: setAttribute with a computed attribute name`);
      else if (name.value.toLowerCase().startsWith('on') || ['style', 'href', 'src', 'srcdoc'].includes(name.value.toLowerCase())) out.push(`${tok.where}: setAttribute('${name.value}')`);
    }
  }
  return out;
}

/** ui/ modules import siblings or src/ modules only (the ui-static rule). */
const uiImport = (spec) => (spec.startsWith('./') && !spec.slice(2).includes('/') && spec.endsWith('.js'))
  || (spec.startsWith('../src/') && !spec.slice(7).includes('/') && spec.endsWith('.js'));

test('UI-44 live.html has the strict CSP with same-origin connections, no inline code, the vendored chart before the module, the nav and demo links and no digits before render', () => {
  const html = read('live.html');
  assert.match(html, /<html lang="en-IN">/);
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(csp, 'CSP meta tag');
  assert.equal(csp[1], "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types 'none'");
  const directives = Object.fromEntries(csp[1].split(';').map((d) => d.trim().split(' ')).map(([name, ...values]) => [name, values.join(' ')]));
  const slice2 = Object.fromEntries(read('index.html').match(/content="(default-src[^"]+)"/)[1].split(';').map((d) => d.trim().split(' ')).map(([name, ...values]) => [name, values.join(' ')]));
  assert.deepEqual({ ...directives, 'connect-src': "'none'" }, slice2, 'the CSP differs from the slice 2 page only by connect-src');
  assert.equal(directives['connect-src'], "'self'");
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<link'), 'the CSP comes before anything it governs');

  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  // The chart engine is a classic deferred script before the module, so it has run when the module starts.
  assert.deepEqual(scripts.map((m) => m[1].trim()), ['src="live-boot.js" defer', 'src="vendor/klinecharts.js" defer', 'type="module" src="live-main.js"']);
  assert.ok(existsSync(new URL('vendor/klinecharts.js', UI)), 'the vendored chart engine exists');
  for (const m of scripts) assert.equal(m[2].trim(), '', 'no inline script body');
  assert.doesNotMatch(html, /<style\b/i, 'no inline style element');
  assert.doesNotMatch(html, /\sstyle=/i, 'no style attributes');
  assert.doesNotMatch(html, /\son[a-z]+=/i, 'no inline event handlers');
  assert.doesNotMatch(html, /<form\b/i, 'no form to submit');
  assert.doesNotMatch(html, /(https?:)?\/\/[a-z0-9]/i, 'no external or protocol-relative URL');

  const stylesheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(stylesheets, ['styles.css', 'live.css']);
  assert.match(html, /<link rel="icon" href="icon.svg" type="image\/svg\+xml">/);
  for (const href of [...html.matchAll(/\shref="([^"]+)"/g)].map((m) => m[1])) {
    if (href.startsWith('#')) {
      assert.match(html, new RegExp(`\\sid="${href.slice(1)}"`), `${href} is a place on this page`);
      continue;
    }
    // The one server route: the live server sends a click on it to Kite's login (LOGIN_PATH in adapters/kite/live-server.js).
    if (href === '/kite/login') continue;
    assert.match(href, /^[a-z0-9-]+\.(svg|css|html)$/, `${href} is a relative local file`);
    assert.ok(existsSync(new URL(href, UI)), `${href} exists`);
  }
  const anchors = [...html.matchAll(/<a\b([^>]*)>([^<]*)<\/a>/g)].map((m) => [m[1].match(/\shref="([^"]+)"/)[1], m[2]]);
  assert.deepEqual(anchors, [['#markets', LIVE_COPY.nav.markets], ['#calls', LIVE_COPY.nav.screener], ['#strategies', LIVE_COPY.nav.strategies],
    ['board.html', LIVE_COPY.nav.paper], ['/kite/login', LIVE_COPY.nav.login], ['index.html', LIVE_COPY.demoLink]],
  'the nav (one link to the Calls tab, no second ledger page, the Log in link) and the demo link');
  assert.match(html, /<a class="nav-link login-link" id="login-link" href="\/kite\/login" hidden>/, 'the Log in link is hidden until a payload says the server is logged out');
  assert.match(html, new RegExp(`<nav class="site-nav" aria-label="${LIVE_COPY.nav.label}">`));

  const body = html.slice(html.indexOf('<body>'), html.indexOf('</body>'));
  assert.doesNotMatch(body.replace(/<[^>]+>/g, ' '), /[0-9₹]/, 'no digit or rupee sign before the model renders');
  for (const id of ['feed-status', 'notice', 'load-error', 'page', 'search-input', 'symbols', 'show-button', 'coverage-body', 'stock']) {
    assert.match(body, new RegExp(`\\bid="${id}"`), id);
  }
  assert.match(body, /<div class="load-error" id="load-error" role="alert" hidden><\/div>/);
  assert.match(body, /id="page"[^>]*aria-busy="true"/);
  const search = body.match(/<input\b[^>]*id="search-input"[^>]*>/)[0];
  for (const attr of ['type="search"', 'list="symbols"', 'maxlength="40"', 'disabled']) assert.ok(search.includes(attr), attr);
  assert.match(body, /<datalist id="symbols"><\/datalist>/);
  assert.match(body, new RegExp(`<label[^>]*for="search-input">${LIVE_COPY.searchLabel}</label>`));
  assert.ok(search.includes(`placeholder="${LIVE_COPY.searchPlaceholder}"`));
  assert.match(body, new RegExp(`id="show-button"[^>]*>${LIVE_COPY.show}</button>`));

  const css = read('live.css');
  assert.doesNotMatch(css, /@import|url\(/, 'no imports or external resources');
  assert.doesNotMatch(css, /\d(\.\d+)?px\b/, 'rem sizes only, no pixels');
  assert.doesNotMatch(css, /text-overflow|line-clamp|white-space:\s*nowrap/, 'nothing is truncated');
  for (const m of css.matchAll(/font(-size)?:\s*([^;]+);/g)) assert.match(m[2], /rem|inherit/, `font sizes in rem: ${m[0]}`);
  assert.match(css, /\.stale-hint \{ visibility: hidden; animation: mx-reveal 0s 3s forwards; \}/);
  assert.match(css, /@keyframes mx-reveal \{ to \{ visibility: visible; \} \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.stale-hint \{ animation: mx-reveal 0s 3s forwards !important; \}/,
    'the reveal still runs when styles.css turns animations off');
});

// ---------------------------------------------------------------- payload

test('UI-45 readLivePayload revives observed records and refuses synthetic data, fixture registries, unknown keys, other versions and other stocks', () => {
  const p = readLivePayload(payload());
  assert.ok(Object.isFrozen(p));
  assert.equal(p.asOf, AS_OF);
  assert.equal(p.asOfMs, ms(AS_OF));
  assert.equal(p.registry.mode, 'live');
  assert.ok(isRegistered(p.registry));
  assert.deepEqual(p.registry.sources.filter((s) => s.connection === 'observed').map((s) => s.id).sort(), Object.keys(CONNECTIONS).sort());
  assert.deepEqual(p.stock.records.map((r) => r.kind), ['Quote', 'LiquiditySnapshot', 'InstrumentContext']);
  for (const record of p.stock.records) assert.ok(isRegistered(record), `${record.kind} rebuilt by its constructor`);
  assert.equal(p.stock.history.kind, 'ComparisonResult');
  assert.ok(isRegistered(p.stock.history));
  assert.deepEqual(readLivePayload(JSON.stringify(payload())).stock.symbol, 'HINDALCO', 'JSON text is read too');
  assert.equal(readLivePayload(payload({ stock: null })).stock, null);
  assert.equal(LIVE_PAYLOAD_VERSION, 1);

  const synthetic = { sourceId: 'fixture', provenance: 'synthetic' };
  const demoQuote = makeQuote(quoteInput({ instrument: hindalco(synthetic), ...synthetic }));
  expectCode(assert, () => readLivePayload(payload({ records: [demoQuote] })), 'bad_enum', 'a synthetic record');
  expectCode(assert, () => readLivePayload(payload({ registry: { mode: 'fixture' } })), 'bad_enum', 'a fixture registry');
  expectCode(assert, () => readLivePayload(payload({ registry: { mode: 'live', connections: { quotes: 'synthetic' } } })), 'bad_enum', 'a synthetic connection');
  expectCode(assert, () => readLivePayload(payload({ registry: { mode: 'live', connections: {}, sources: [] } })), 'unknown_ctx_key', 'an unknown registry key');
  expectCode(assert, () => readLivePayload(payload({ extra: 1 })), 'unknown_ctx_key', 'an unknown key');
  expectCode(assert, () => readLivePayload(JSON.parse('{"v":1,"__proto__":{}}')), 'unknown_ctx_key', 'an own __proto__ key');
  expectCode(assert, () => readLivePayload(payload({ v: 2 })), 'bad_enum', 'version 2');
  const tata = makeQuote(quoteInput({ instrument: otherStock(), exchangeTime: T('11:02:04'), availableAt: T('11:02:04') }));
  expectCode(assert, () => readLivePayload(payload({ records: [tata, bookRecord()] })), 'instrument_mismatch', 'a TATASTEEL quote in a HINDALCO payload');
  expectCode(assert, () => readLivePayload(payload({ records: [bookRecord(), futuresRecord({ stock: otherStock() })] })), 'instrument_mismatch', "another stock's futures context");

  const missing = payload();
  delete missing.feed;
  expectCode(assert, () => readLivePayload(missing), 'ctx_required', 'a missing key');
  expectCode(assert, () => readLivePayload('not json'), 'bad_type', 'bad JSON');
  expectCode(assert, () => readLivePayload([]), 'bad_type', 'a list');
  expectCode(assert, () => readLivePayload(payload({ asOf: 5 })), 'bad_type', 'asOf as a number');
  expectCode(assert, () => readLivePayload(payload({ policy: 'fast' })), 'bad_type', 'policy as text');
  expectCode(assert, () => readLivePayload({ ...payload(), stock: { symbol: 'HINDALCO', records: {}, checks: [] } }), 'bad_type', 'records as an object');
  expectCode(assert, () => readLivePayload(payload({ feed: { ...FEED, state: 'paused' } })), 'bad_enum', 'an unknown stream state');
  expectCode(assert, () => readLivePayload(payload({ feed: { ...FEED, dayStatus: 'holiday' } })), 'bad_enum', 'an unknown day status');
  expectCode(assert, () => readLivePayload(payload({ feed: { ...FEED, restOnly: 'yes' } })), 'bad_type', 'restOnly as text');
  expectCode(assert, () => readLivePayload(payload({ universe: { ...UNIVERSE, stocks: -1 } })), 'bad_type', 'a negative count');
  expectCode(assert, () => readLivePayload(payload({ universe: { ...UNIVERSE, excluded: [{ symbol: 'IDEA', kind: 'ChartZone', code: 'x' }] } })), 'bad_enum', 'an excluded kind the server never sends');
  expectCode(assert, () => readLivePayload(payload({ checks: [{ kind: 'Quote', code: 'bad‮code' }] })), 'unsafe_text', 'a bidi control in a code');
  expectCode(assert, () => readLivePayload(payload({ records: [makeChartZone(zoneInput())] })), 'bad_enum', 'a kind the live server never sends');
  expectCode(assert, () => readLivePayload(payload({ records: [quoteRecord(), quoteRecord({ id: 'kite:quote:2' })] })), 'bad_enum', 'two quotes');

  // Kite full mode gives five levels a side; a deeper book is refused, never cut to five.
  assert.equal(BOOK_LEVELS, 5);
  const deep = bookRecord({ bids: deepLevels(88595, -5, 8), asks: deepLevels(88600, 5, 8), coverage: { bid: deepCoverage(8), ask: deepCoverage(8) } });
  assert.equal(deep.bids.length, 8, 'the record constructor accepts an 8-level book');
  expectField(() => readLivePayload(payload({ records: [quoteRecord(), deep] })), 'bad_enum', 'stock.records[1].bids', 'eight levels a side');
  const deepAsks = bookRecord({ asks: deepLevels(88600, 5, 6), coverage: { bid: FULL, ask: deepCoverage(6) } });
  expectField(() => readLivePayload(payload({ records: [deepAsks] })), 'bad_enum', 'stock.records[0].asks', 'six sell levels');
  assert.equal(readLivePayload(payload()).stock.records[1].asks.length, BOOK_LEVELS, 'five levels a side are read');

  // The server lists a capped number of excluded records; excludedTotal counts them all.
  assert.equal(readLivePayload(payload()).universe.excludedTotal, 2, 'without a total, the list is complete');
  assert.equal(readLivePayload(payload({ universe: { ...UNIVERSE, excludedTotal: 120 } })).universe.excludedTotal, 120);
  expectField(() => readLivePayload(payload({ universe: { ...UNIVERSE, excludedTotal: 1 } })), 'coverage_invalid', 'universe.excludedTotal', 'a total below the listed count');
  expectField(() => readLivePayload(payload({ universe: { ...UNIVERSE, excludedTotal: '120' } })), 'bad_type', 'universe.excludedTotal', 'a total as text');
  expectCode(assert, () => readLivePayload(payload({ records: [unavailable('ChartZone', 'not_connected')] })), 'bad_enum', 'an Unavailable of a kind the server never sends');
  expectCode(assert, () => readLivePayload(payload({ history: quoteRecord() })), 'bad_enum', 'a quote as history');
  expectCode(assert, () => readLivePayload(payload({ history: FIXTURE_HISTORY.HINDALCO })), 'bad_enum', 'synthetic demo history');
  expectCode(assert, () => readLivePayload(payload({ history: observedComparison('TATASTEEL') })), 'instrument_mismatch', "another stock's history");
  expectCode(assert, () => buildLiveView(json(readLivePayload(payload()))), 'unvalidated_record', 'a copy of a read payload');
  expectCode(assert, () => buildLiveView(payload()), 'unvalidated_record', 'an unread payload');
});

test('UI-45 after integration: an observed book without a session phase is refused (D36)', { skip: PENDING }, () => {
  const phaseless = makeLiquiditySnapshot(snapshotInput({
    id: 'kite:book:HINDALCO', bids: BIDS, asks: ASKS, exchangeTime: T('11:02:03'), receiveTime: T('11:02:04'), coverage: { bid: FULL, ask: FULL }, sourceId: 'kite:ws',
  }));
  assert.equal(phaseless.sessionPhase, undefined);
  expectField(() => readLivePayload(payload({ records: [quoteRecord(), phaseless] })), 'missing_field', 'stock.records[1].sessionPhase', 'a phase-less book');
  for (const sessionPhase of ['continuous', 'unknown', 'closed']) {
    assert.equal(readLivePayload(payload({ records: [bookRecord({ sessionPhase })] })).stock.records[0].sessionPhase, sessionPhase);
  }
  assert.equal(viewOf(payload({ records: [quoteRecord(), unavailable('LiquiditySnapshot', 'failed_validation')] })).stock.now.status, 'Live',
    'an Unavailable book needs no phase');
});

// ---------------------------------------------------------------- statuses

test('UI-46 a current quote and a continuous book read Live; an old book reads Stale; a record newer than asOf reads not yet available; never Demo data', () => {
  const view = viewOf(payload());
  assert.equal(view.stock.now.status, 'Live');
  assert.equal(view.stock.now.staleHint, 'Not updated since 11:02:05');
  assert.equal(view.stock.now.price, '₹886.00');
  assert.equal(sectionOf(view, 'orders').status, 'Live');
  assert.equal(sectionOf(view, 'orders').staleHint, 'Not updated since 11:02:05');
  assert.equal(sectionOf(view, 'futures').items[0].status, 'As of 11:01:30');
  assert.equal(sectionOf(view, 'futures').items[0].staleHint, undefined, 'only Live statuses carry a stale hint');

  const old = viewOf(payload({ records: [quoteRecord(), bookRecord({ exchangeTime: T('11:01:04'), receiveTime: T('11:01:05') }), futuresRecord()] }));
  assert.equal(sectionOf(old, 'orders').status, 'Stale · as of 11:01:04', 'a 61 s old book');
  assert.equal(sectionOf(old, 'orders').staleHint, undefined);

  const early = viewOf(payload({ records: [quoteRecord({ exchangeTime: T('11:02:06'), availableAt: T('11:02:06') }), bookRecord({ exchangeTime: T('11:02:06'), receiveTime: T('11:02:07') })] }));
  assert.equal(early.stock.now.status, 'Unavailable · not yet available at this time');
  assert.equal(early.stock.now.price, null, 'a record from after asOf shows no content');
  assert.deepEqual(sectionOf(early, 'orders'), { key: 'orders', title: 'Visible orders', missing: 'Unavailable · not yet available at this time', status: null },
    'a book from after asOf shows no levels');

  for (const v of [view, old, early]) {
    for (const [path, text] of strings(v)) assert.ok(!text.includes(STATUS.demo), `${path}: ${text}`);
  }
});

test('UI-46 after integration: a closed-phase book reads Market closed, an unknown phase As of, auctions Live · <phase>', { skip: PENDING }, () => {
  const closedAt = T('17:33:00');
  const closed = viewOf(payload({
    asOf: closedAt,
    records: [quoteRecord({ exchangeTime: T('15:29:59'), availableAt: T('15:30:00') }), bookRecord({ exchangeTime: T('17:32:44'), receiveTime: T('17:32:45'), sessionPhase: 'closed' })],
    feed: { ...FEED, dayStatus: 'closed', lastMessageAt: ms(T('17:32:59')) },
  }));
  assert.equal(sectionOf(closed, 'orders').status, 'Market closed · as of 17:32:44');
  assert.equal(sectionOf(closed, 'orders').staleHint, undefined);
  assert.notEqual(closed.stock.now.status, STATUS.live);
  const oldClosed = viewOf(payload({ asOf: T('17:34:00'), records: [bookRecord({ exchangeTime: T('17:32:44'), receiveTime: T('17:32:45'), sessionPhase: 'closed' })] }));
  assert.equal(sectionOf(oldClosed, 'orders').status, 'Market closed · as of 17:32:44');

  const unknown = viewOf(payload({ records: [bookRecord({ sessionPhase: 'unknown' })], feed: { ...FEED, dayStatus: 'unknown' } }));
  assert.equal(sectionOf(unknown, 'orders').status, 'As of 11:02:03');
  assert.equal(sectionOf(unknown, 'orders').staleHint, undefined);
  assert.equal(unknown.header.day, LIVE_COPY.day.unknown);

  const auction = viewOf(payload({ asOf: T('09:05:00'), records: [bookRecord({ exchangeTime: T('09:04:58'), receiveTime: T('09:04:59'), sessionPhase: 'pre_open',
    bids: [level('886.10', 100)], asks: [level('886.00', 100)], coverage: { bid: { ...FULL, observed: 1 }, ask: { ...FULL, observed: 1 } } })] }));
  assert.equal(sectionOf(auction, 'orders').status, 'Live · pre-open auction', 'a crossed pre-open book is accepted');
  assert.equal(sectionOf(auction, 'orders').staleHint, 'Not updated since 09:05:00');
  const post = viewOf(payload({ asOf: T('15:55:00'), records: [bookRecord({ exchangeTime: T('15:54:58'), receiveTime: T('15:54:59'), sessionPhase: 'post_close' })] }));
  assert.equal(sectionOf(post, 'orders').status, 'Live · post-close session');
  for (const v of [closed, unknown, auction, post]) {
    for (const [path, text] of strings(v)) assert.ok(!text.includes(STATUS.demo), `${path}: ${text}`);
  }
});

// ---------------------------------------------------------------- missing kinds

test('UI-47 missing kinds read their reasons: zones, reported, traded and volume have no source; an absent quote and book say so', () => {
  const view = viewOf(payload());
  assert.deepEqual(['zones', 'reported', 'traded', 'volume'].map((key) => sectionOf(view, key).missing), [
    'Chart zone · Unavailable · source not connected',
    'Institutional reports unavailable · source not connected',
    'Traded volume · Unavailable · source not connected',
    'Volume · Unavailable · source not connected',
  ]);
  assert.deepEqual(view.stock.chart, { key: 'chart', title: 'Price chart', missing: 'Unavailable · no bar data loaded', candles: null });
  assert.deepEqual(view.stock.qualification, { key: 'qualification', title: 'Qualification', lines: [LIVE_COPY.qualification.noSeal] });
  assert.equal(view.stock.history.missing, 'Unavailable · no bar for this session', 'an unavailable comparison says why');

  const absent = viewOf(payload({ records: [unavailable('Quote', 'no_data_for_instrument', { registry: REGISTRY }), unavailable('LiquiditySnapshot', 'no_data_for_instrument', { registry: REGISTRY })] }));
  assert.equal(absent.stock.now.status, 'Unavailable · no data for this stock');
  assert.equal(absent.stock.now.price, null);
  assert.equal(sectionOf(absent, 'orders').missing, 'Visible orders unavailable · no depth for this stock');
  assert.equal(sectionOf(absent, 'futures').missing, 'Futures context · Unavailable · not loaded for this stock');
  for (const [path, text] of strings(absent)) assert.doesNotMatch(text, /^0$|₹0\b/, `${path}: never a zero`);
});

test('UI-47 after integration: an excluded book reads failed the record check, with its check line under it', { skip: PENDING }, () => {
  const check = { kind: 'LiquiditySnapshot', code: 'tick_misaligned', field: 'bids[0].price' };
  const view = viewOf(payload({ records: [quoteRecord(), unavailable('LiquiditySnapshot', 'failed_validation'), futuresRecord()], checks: [check] }));
  const orders = sectionOf(view, 'orders');
  assert.equal(orders.missing, 'Visible orders · Unavailable · failed the record check');
  assert.deepEqual(orders.checks, ['Visible orders · rejected by the record check: tick_misaligned at bids[0].price']);
  assert.deepEqual(view.stock.checks, orders.checks);
  assert.equal(view.stock.now.status, 'Live', 'the rest still loads');
  const doc = new FakeLiveDocument();
  renderLive(doc, view);
  const section = doc.getElementById('stock').querySelectorAll('section').find((s) => s.dataset.section === 'orders');
  assert.deepEqual(section.querySelectorAll('.missing').map((n) => n.textContent), ['Visible orders · Unavailable · failed the record check']);
  assert.deepEqual(section.querySelectorAll('.check-line').map((n) => n.textContent), orders.checks);

  const quoteCheck = { kind: 'Quote', code: 'exchange_after_receive', field: 'exchangeTime' };
  const noQuote = viewOf(payload({ records: [unavailable('Quote', 'failed_validation'), bookRecord()], checks: [quoteCheck] }));
  assert.equal(noQuote.stock.now.status, 'Unavailable · failed the record check');
  assert.deepEqual(noQuote.stock.now.checks, ['Now · rejected by the record check: exchange_after_receive at exchangeTime']);
});

// ---------------------------------------------------------------- header and coverage

test('UI-48 the notice, time, feed, day and coverage lines', () => {
  const view = viewOf(payload());
  assert.equal(view.notice, LIVE_COPY.notice);
  assert.equal(viewOf(payload({ stock: null })).notice, LIVE_COPY.notice);
  assert.equal(viewOf(payload({ stock: null })).stock, null);
  assert.equal(viewOf(payload({ stock: null })).message, LIVE_COPY.pick);
  assert.equal(view.message, null);
  assert.deepEqual(view.header, {
    when: '13 Oct 2026 · 11:02:05 IST', feed: 'Kite stream connected · last message 11:02:04', day: 'Trading day: trades seen today', clock: null, outdated: null, login: false,
  });

  const feedLine = (feed) => viewOf(payload({ stock: null, feed: { ...FEED, ...feed } })).header.feed;
  assert.equal(feedLine({ state: 'idle' }), 'Kite stream not started');
  assert.equal(feedLine({ state: 'connecting' }), 'Kite stream connecting');
  assert.equal(feedLine({ state: 'open', lastMessageAt: T('11:01:59') }), 'Kite stream connected · last message 11:01:59', 'an ISO time is read too');
  assert.equal(feedLine({ state: 'open', lastMessageAt: null }), 'Kite stream connecting', 'connected but nothing arrived yet');
  assert.equal(feedLine({ state: 'waiting', attempt: 3, nextRetryAt: ms(T('11:02:13')) }), 'Kite stream reconnecting · attempt 3 at 11:02:13');
  assert.equal(feedLine({ state: 'stopped' }), 'Kite stream stopped');
  assert.equal(feedLine({ state: 'failed' }), 'Kite stream stopped after repeated failures · restart npm run live');
  assert.equal(feedLine({ state: 'session_expired' }), LIVE_COPY.feed.sessionExpired);
  assert.equal(feedLine({ state: 'waiting', session: { expiresAt: T('06:00:00'), expired: true } }), LIVE_COPY.feed.sessionExpired);
  assert.equal(feedLine({ state: 'idle', restOnly: true }), 'Kite stream off · prices from periodic quote requests');
  assert.equal(feedLine({ state: 'logged_out', restOnly: true }), 'Not logged in to Kite · prices start once you log in', 'logged out says so first');
  const loggedOut = viewOf(payload({ stock: null, feed: { ...FEED, state: 'logged_out' } })).header;
  assert.deepEqual([loggedOut.login, view.header.login], [true, false], 'the Log in link shows only while logged out');

  const dayLine = (dayStatus) => viewOf(payload({ stock: null, feed: { ...FEED, dayStatus } })).header.day;
  assert.deepEqual(['session', 'closed', 'unknown'].map(dayLine), [
    'Trading day: trades seen today', 'Market day closed', 'Trading day not confirmed: too few trades seen today',
  ]);

  const clock = (clockSkewMs) => viewOf(payload({ stock: null, feed: { ...FEED, clockSkewMs } })).header.clock;
  assert.equal(CLOCK_SKEW_LIMIT_MS, 2000);
  assert.equal(clock(null), null);
  assert.equal(clock(2000), null);
  assert.equal(clock(2600), "This computer's clock differs from Kite's by about 3 s; order books stamped after their arrival are rejected");
  assert.equal(clock(-4400), "This computer's clock differs from Kite's by about 4 s; order books stamped after their arrival are rejected");

  assert.equal(viewOf(payload({ stock: null, universe: { ...UNIVERSE, date: '2026-10-12' } })).header.outdated, LIVE_COPY.feed.universeOutdated);
  assert.equal(viewOf(payload({ stock: null, feed: { ...FEED, waitsForToday: true }, universe: { ...UNIVERSE, date: '2026-10-12' } })).header.outdated,
    "Watched list of 12 Oct 2026, the newest saved · today's replaces it once npm run kite:universe builds it after 09:00", 'before prices start, the newest universe is named');
  assert.equal(viewOf(payload({ stock: null, feed: { ...FEED, waitsForToday: true } })).header.outdated, null, "today's universe is not outdated");

  assert.deepEqual(view.coverage, {
    summary: '213 stocks watched · 211 with a current price · 2 excluded',
    lines: [
      'IDEA · Visible orders · rejected by the record check: tick_misaligned at bids[0].price',
      'YESBANK · Now · rejected by the record check: exchange_after_receive at exchangeTime',
    ],
    storage: LIVE_COPY.storageNote,
    units: LIVE_COPY.futuresUnitsNote,
  });
  const many = Array.from({ length: 25 }, (_, i) => ({ symbol: `STOCK${i}`, kind: 'Quote', code: 'no_trade_time', field: null }));
  const lines = viewOf(payload({ stock: null, universe: { ...UNIVERSE, excluded: many } })).coverage.lines;
  assert.equal(COVERAGE_LINE_CAP, 20);
  assert.equal(lines.length, 21);
  assert.equal(lines[0], 'STOCK0 · Now · rejected by the record check: no_trade_time');
  assert.equal(lines[20], '5 more not listed');
  // The server lists at most 50 exclusions; its total counts the rest too.
  const counted = viewOf(payload({ stock: null, universe: { ...UNIVERSE, excluded: many, excludedTotal: 120 } })).coverage;
  assert.equal(counted.summary, '213 stocks watched · 211 with a current price · 120 excluded');
  assert.equal(counted.lines.length, 21);
  assert.equal(counted.lines[20], '100 more not listed', 'every exclusion not shown, listed by the server or not');
  assert.deepEqual(viewOf(payload({ stock: null, universe: { ...UNIVERSE, excludedTotal: 2 } })).coverage, view.coverage, 'a total equal to the list changes nothing');

  const universe = buildUniverseView({ v: 1, asOf: AS_OF, date: DAY, symbols: ['TATASTEEL', 'HINDALCO', 'M&M', 'HINDALCO'], feed: FEED });
  assert.deepEqual(universe.symbols, ['HINDALCO', 'M&M', 'TATASTEEL']);
  assert.deepEqual(universe.header, view.header);
  assert.equal(universe.notice, LIVE_COPY.notice);
  assertDeepFrozen(universe);
  expectCode(assert, () => buildUniverseView({ v: 1, asOf: AS_OF, date: DAY, symbols: ['hindalco'], feed: FEED }), 'bad_enum', 'a lower-case symbol');
  expectCode(assert, () => buildUniverseView({ v: 2, asOf: AS_OF, date: DAY, symbols: [], feed: FEED }), 'bad_enum', 'version 2');
  assert.equal(normalizeSymbol('  m&m​ '), 'M&M');
  assert.equal(normalizeSymbol(undefined), '');
  assert.equal(normalizeSymbol('x'.repeat(50)).length, 40);
});

// ---------------------------------------------------------------- render

function liveChips(root) {
  return root.querySelectorAll('.status').filter((chip) => chip.textContent === STATUS.live || chip.textContent.startsWith(`${STATUS.live} · `));
}

function nextSibling(node) {
  const siblings = node.parent.childNodes;
  return siblings[siblings.indexOf(node) + 1] ?? null;
}

test('UI-49 renderLive builds the page with textContent only: sell rows high to low, not given for missing counts, a stale hint beside every Live chip', () => {
  const doc = new FakeLiveDocument();
  renderLive(doc, viewOf(payload()));
  const box = doc.getElementById('stock');
  assert.equal(box.querySelector('.stock-symbol').textContent, 'HINDALCO');
  assert.equal(doc.getElementById('page').getAttribute('aria-busy'), 'false');
  assert.deepEqual(doc.getElementById('feed-status').children.map((p) => p.textContent), ['13 Oct 2026 · 11:02:05 IST', 'Kite stream connected · last message 11:02:04', 'Trading day: trades seen today']);
  assert.equal(doc.getElementById('login-link').hidden, true, 'no Log in link with a session');
  const loggedOut = new FakeLiveDocument();
  renderLive(loggedOut, viewOf(payload({ feed: { ...FEED, state: 'logged_out' } })));
  assert.equal(loggedOut.getElementById('login-link').hidden, false, 'the Log in link shows while the server has no session');
  assert.equal(loggedOut.getElementById('feed-status').children[1].textContent, LIVE_COPY.feed.loggedOut);
  assert.equal(doc.getElementById('notice').textContent, LIVE_COPY.notice);
  assert.equal(doc.getElementById('coverage-summary').textContent, '213 stocks watched · 211 with a current price · 2 excluded');
  assert.deepEqual(doc.getElementById('coverage-body').children.map((p) => p.textContent).slice(-2), [LIVE_COPY.storageNote, LIVE_COPY.futuresUnitsNote]);

  const [sell, buy] = box.querySelectorAll('.book-table').map((wrap) => wrap.querySelector('tbody').querySelectorAll('tr'));
  // Every level of the five-a-side book is shown; readLivePayload refuses a deeper book (UI-45).
  assert.equal(sell.length, BOOK_LEVELS);
  assert.equal(buy.length, BOOK_LEVELS);
  assert.deepEqual(sell.map((tr) => tr.children[0].textContent), ['₹886.20', '₹886.15', '₹886.10', '₹886.05', '₹886.00'], 'sell orders from the highest price down');
  assert.deepEqual(buy.map((tr) => tr.children[0].textContent), ['₹885.95', '₹885.90', '₹885.85', '₹885.80', '₹885.75']);
  assert.equal(sell[2].children[2].textContent, 'not given');
  assert.equal(sell[0].children[2].textContent, '6 orders');

  const chips = liveChips(box);
  assert.equal(chips.length, 2, 'Now and Visible orders');
  for (const chip of chips) {
    const hint = nextSibling(chip);
    assert.ok(hint && hint.className === 'stale-hint', 'a Live chip is followed by its stale hint');
    assert.equal(hint.tagName, 'SPAN');
    assert.equal(hint.textContent, 'Not updated since 11:02:05');
  }
  const hints = box.querySelectorAll('.stale-hint');
  assert.equal(hints.length, chips.length, 'no stale hint without a Live chip');
  const asOfChip = box.querySelectorAll('.status').find((chip) => chip.textContent === 'As of 11:01:30');
  assert.ok(asOfChip, 'the futures status');
  assert.notEqual(nextSibling(asOfChip)?.className, 'stale-hint');
  assert.deepEqual(box.querySelectorAll('section').map((s) => s.dataset.section), ['keyinfo', 'orders', 'zones', 'reported', 'traded', 'volume', 'futures', 'history', 'chart', 'qualification']);
  assert.ok(!box.textContent.includes(STATUS.demo));
  assert.throws(() => { box.innerHTML = '<b>x</b>'; }, /parses HTML/, 'the fake document refuses markup');

  // A second payload replaces the stock, with fresh hints (their 3 s delay restarts).
  renderLive(doc, viewOf(payload({ asOf: T('11:02:06') })));
  assert.deepEqual(box.querySelectorAll('.stale-hint').map((n) => n.textContent), ['Not updated since 11:02:06', 'Not updated since 11:02:06']);

  renderUniverse(doc, ['HINDALCO', 'M&M']);
  const options = doc.getElementById('symbols').children;
  assert.deepEqual(options.map((o) => [o.tagName, o.value, o.textContent, o.getAttribute('value')]), [['OPTION', 'HINDALCO', '', null], ['OPTION', 'M&M', '', null]], 'values set as properties');
  renderMessage(doc, LIVE_COPY.notWatched('ABC'));
  assert.equal(box.textContent, '“ABC” is not in the watched list of stocks with stock futures');
  renderLive(doc, viewOf(payload({ stock: null })));
  assert.equal(box.textContent, LIVE_COPY.pick);

  // While the browser retries a lost server, only the stream line changes; the next payload restores it.
  renderLive(doc, viewOf(payload()));
  renderServerRetrying(doc);
  const feedLines = () => doc.getElementById('feed-status').children.map((p) => [p.className, p.textContent]);
  assert.deepEqual(feedLines(), [
    ['feed-when', '13 Oct 2026 · 11:02:05 IST'], ['feed-line feed-lost', LIVE_COPY.feed.serverLost], ['feed-day', 'Trading day: trades seen today'],
  ]);
  assert.equal(box.querySelector('.stock-symbol').textContent, 'HINDALCO', 'the last stock stays');
  assert.equal(box.querySelectorAll('.stale-hint').length, 2, 'with its stale hints');
  renderLive(doc, viewOf(payload({ asOf: T('11:02:07') })));
  assert.deepEqual(feedLines()[1], ['feed-line', 'Kite stream connected · last message 11:02:04']);
  const fresh = new FakeLiveDocument();
  renderServerRetrying(fresh);
  assert.equal(fresh.getElementById('feed-status').textContent, LIVE_COPY.feed.serverLost, 'with no header yet, the whole status says so');

  renderServerLost(doc);
  assert.equal(doc.getElementById('feed-status').textContent, LIVE_COPY.feed.serverLost);
});

// ---------------------------------------------------------------- portability and wiring

class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static made = [];

  constructor(url) {
    this.url = url;
    this.readyState = FakeEventSource.CONNECTING;
    this.listeners = new Map();
    FakeEventSource.made.push(this);
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  emit(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener({ type, ...event });
  }

  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
}

const settle = () => new Promise((resolve) => { setImmediate(resolve); });

/** Load ui/live-main.js once against a fake page, fetch and EventSource; `tag` keeps module instances apart. */
async function bootMain(tag, fetchImpl) {
  const doc = new FakeLiveDocument();
  const saved = { document: globalThis.document, fetch: globalThis.fetch, EventSource: globalThis.EventSource, error: console.error };
  const errors = [];
  const requests = [];
  globalThis.document = doc;
  globalThis.EventSource = FakeEventSource;
  globalThis.fetch = (url, init) => { requests.push(url); return fetchImpl(url, init); };
  console.error = (error) => { errors.push(error); };
  FakeEventSource.made = [];
  const restore = () => {
    globalThis.document = saved.document;
    globalThis.fetch = saved.fetch;
    if (saved.EventSource === undefined) delete globalThis.EventSource; else globalThis.EventSource = saved.EventSource;
    console.error = saved.error;
  };
  try {
    await import(`../ui/live-main.js?${tag}`);
    await settle();
    await settle();
  } catch (error) {
    restore();
    throw error;
  }
  return { doc, errors, requests, restore };
}

test('UI-50 the lookup scripts are portable and DOM-safe, take no fixtures, ask only /api/, use no timers; the view is deep-frozen and reads no clock', async () => {
  for (const file of LIVE_FILES) {
    const src = read(file);
    const found = [...violations(src, `ui/${file}`, { importOk: uiImport, importRule: './<file>.js or ../src/<file>.js' }), ...domViolations(src, `ui/${file}`)];
    assert.deepEqual(found, [], found.join('\n'));
    const { tokens } = scan(src, `ui/${file}`);
    const imports = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    for (const banned of ['../src/fixtures.js', '../src/history-fixtures.js', './main.js', './model.js']) assert.ok(!imports.includes(banned), `${file} imports ${banned}`);
    const named = tokens.filter((tok) => tok.type === 'ident' && (tok.value === 'SOURCE_REGISTRY' || tok.value.startsWith('FIXTURE_')));
    assert.deepEqual(named.map((tok) => tok.where), [], `${file} names no fixture or default registry`);
  }
  assert.ok(domViolations("setTimeout(f, 1); a.href = u; x.performance;", 'x.js').length >= 3, 'the checks catch timers and links');

  const main = read('live-main.js');
  const urls = scan(main, 'ui/live-main.js').tokens.filter((tok) => (tok.type === 'string' || tok.type === 'template') && (tok.value.startsWith('/') || tok.value.includes('//')));
  assert.deepEqual(urls.map((tok) => tok.value).sort(), ['/api/events?symbol=', '/api/universe']);
  for (const tok of urls) assert.ok(tok.value.startsWith('/api/'), tok.value);
  assert.match(main, /doc\.documentElement\.dataset\.boot = 'started';/);
  assert.match(main, /new EventSource\(EVENTS_URL \+ encodeURIComponent\(symbol\)\)/);
  assert.match(read('live-boot.js'), /run npm run live and open http:\/\/127\.0\.0\.1:4175\/ui\/live\.html/);

  const view = withDateGuard(() => viewOf(payload()));
  assertDeepFrozen(view);
  assert.equal(JSON.stringify(withDateGuard(() => viewOf(payload()))), JSON.stringify(view), 'deterministic');

  // Wiring, on a fake page: the watched list, Enter and Show, a stock outside the list, the event stream and errors.
  const universe = { v: 1, asOf: AS_OF, date: DAY, symbols: ['HINDALCO', 'M&M', 'TATASTEEL'], feed: FEED };
  const page = await bootMain('wiring', async () => ({ ok: true, status: 200, json: async () => universe }));
  try {
    const { doc, errors, requests } = page;
    const input = doc.getElementById('search-input');
    const button = doc.getElementById('show-button');
    const box = doc.getElementById('stock');
    const errorBox = doc.getElementById('load-error');
    assert.equal(doc.documentElement.dataset.boot, 'started');
    assert.deepEqual(requests, ['/api/universe']);
    assert.deepEqual(doc.getElementById('symbols').children.map((o) => o.value), ['HINDALCO', 'M&M', 'TATASTEEL']);
    assert.equal(input.disabled, false);
    assert.equal(button.disabled, false);
    assert.equal(box.textContent, LIVE_COPY.pick);
    assert.equal(doc.getElementById('notice').textContent, LIVE_COPY.notice);
    assert.equal(doc.getElementById('page').getAttribute('aria-busy'), 'false');

    input.value = 'zzz';
    assert.equal(input.dispatch('keydown', { key: 'Enter' }), true, 'Enter is handled');
    assert.equal(box.textContent, LIVE_COPY.notWatched('ZZZ'));
    assert.equal(FakeEventSource.made.length, 0, 'no stream for a stock outside the list');
    input.value = ' hindalco ';
    input.dispatch('keydown', { key: 'a' });
    assert.equal(FakeEventSource.made.length, 0, 'only Enter shows');
    button.dispatch('click');
    assert.equal(FakeEventSource.made.length, 1);
    const first = FakeEventSource.made[0];
    assert.equal(first.url, '/api/events?symbol=HINDALCO');

    first.emit('stock', { data: JSON.stringify(payload()) });
    assert.equal(box.querySelector('.stock-symbol').textContent, 'HINDALCO');
    assert.equal(errorBox.hidden, true);
    first.emit('stock', { data: JSON.stringify(payload({ v: 2 })) });
    assert.equal(errorBox.hidden, false);
    assert.equal(errorBox.textContent, LIVE_COPY.buildError('bad_enum'));
    assert.equal(errors.length, 1, 'the error is logged for the console');
    first.emit('stock', { data: '{not json' });
    assert.equal(errorBox.textContent, LIVE_COPY.buildError('bad_type'));
    first.emit('stock', { data: JSON.stringify(payload()) });
    assert.equal(errorBox.hidden, true, 'a good payload clears the error');

    input.value = 'm&m';
    button.dispatch('click');
    assert.equal(first.readyState, FakeEventSource.CLOSED, 'the previous stream is closed first');
    const second = FakeEventSource.made[1];
    assert.equal(second.url, '/api/events?symbol=M%26M');
    first.emit('stock', { data: JSON.stringify(payload({ asOf: T('11:09:00') })) });
    assert.ok(!doc.getElementById('feed-status').textContent.includes('11:09:00'), 'a closed stream renders nothing');
    // The server is gone and the browser retries (CONNECTING): the stream line says so, the rest stays.
    const feedLines = () => doc.getElementById('feed-status').children.map((p) => p.textContent);
    first.emit('error');
    assert.deepEqual(feedLines()[1], 'Kite stream connected · last message 11:02:04', 'a closed stream reports nothing');
    assert.equal(second.readyState, FakeEventSource.CONNECTING);
    second.emit('error');
    assert.deepEqual(feedLines(), ['13 Oct 2026 · 11:02:05 IST', LIVE_COPY.feed.serverLost, 'Trading day: trades seen today']);
    assert.equal(box.querySelector('.stock-symbol').textContent, 'HINDALCO', 'while the browser retries, the last stock stays');
    second.emit('stock', { data: JSON.stringify(payload({ stock: null, asOf: T('11:02:09') })) });
    assert.deepEqual(feedLines(), ['13 Oct 2026 · 11:02:09 IST', 'Kite stream connected · last message 11:02:04', 'Trading day: trades seen today'], 'the next payload restores the line');
    second.readyState = FakeEventSource.OPEN;
    second.emit('error');
    assert.equal(feedLines()[1], 'Kite stream connected · last message 11:02:04', 'an error on an open stream changes nothing');
    second.readyState = FakeEventSource.CLOSED;
    second.emit('error');
    assert.equal(doc.getElementById('feed-status').textContent, LIVE_COPY.feed.serverLost);
    input.value = 'zzz';
    button.dispatch('click');
    assert.equal(second.readyState, FakeEventSource.CLOSED);
  } finally {
    page.restore();
  }

  const lost = await bootMain('lost', () => Promise.reject(new TypeError('fetch failed')));
  try {
    assert.equal(lost.doc.getElementById('feed-status').textContent, LIVE_COPY.feed.serverLost);
    assert.equal(lost.doc.getElementById('search-input').disabled, true, 'search stays off without a watched list');
    assert.equal(lost.doc.getElementById('load-error').hidden, true);
  } finally {
    lost.restore();
  }
  const refused = await bootMain('refused', async () => ({ ok: false, status: 404, json: async () => ({}) }));
  try {
    assert.equal(refused.doc.getElementById('load-error').textContent, LIVE_COPY.buildError('http_404'));
    assert.equal(refused.doc.getElementById('load-error').hidden, false);
  } finally {
    refused.restore();
  }
  assert.throws(() => globalThis.fetch('/api/universe'), new RegExp(NETWORK_DISABLED), 'the network stays disabled after the wiring tests');
});

// ---------------------------------------------------------------- history

test('UI-51 an observed comparison renders the same Past comparisons body as historyBody(comparisonView(result))', () => {
  const result = observedComparison();
  assert.equal(result.status, 'ok');
  assert.equal(result.provenance, 'observed');
  // Records that need no policy check, so the policy may carry latestFinalBarDate before integration.
  const records = [
    unavailable('Quote', 'no_data_for_instrument', { registry: REGISTRY }),
    unavailable('LiquiditySnapshot', 'no_data_for_instrument', { registry: REGISTRY }),
    unavailable('InstrumentContext', 'no_data_for_instrument', { registry: REGISTRY }),
  ];
  const p = payload({ records, history: result, policy: HISTORY_POLICY });
  const view = viewOf(p);
  const expected = comparisonView(readLivePayload(p).stock.history, { asOf: AS_OF, policy: HISTORY_POLICY });
  assert.equal(view.stock.history.key, 'history');
  assert.deepEqual(view.stock.history.history, expected);
  assert.equal(view.stock.history.status, expected.status);
  assert.match(expected.status, /^(Daily comparison · based on 09 Oct 2026|Partial coverage · \d+\/\d+ sessions)$/);
  assert.equal(expected.barNotFinal, '12 Oct 2026 · daily bar not final yet');
  if (INTEGRATED) assert.equal(view.stock.history.title, 'Past comparisons');

  const doc = new FakeLiveDocument();
  renderLive(doc, view);
  const box = doc.getElementById('stock');
  const section = box.querySelectorAll('section').find((s) => s.dataset.section === 'history');
  const panel = section.querySelector('.history');
  assert.ok(panel, 'the history body');
  assert.equal(panel.textContent, historyBody(new FakeDocument(), expected).textContent);
  assert.equal(section.querySelectorAll('.history-table').length, box.querySelectorAll('.history-table').length);
  assert.ok(section.querySelectorAll('.history-table').length >= 2, 'Last 5 and Last 10 tables');

  // The summary of Past comparisons is the stock area's only control. While the stock and the
  // section's text stay the same, the next payload keeps the section in place, so keyboard
  // focus, the open state and a screen reader's place survive the once-a-second payloads.
  const historyNode = () => box.querySelectorAll('section').find((s) => s.dataset.section === 'history');
  const summary = () => box.querySelector('.history-more').querySelector('summary');
  const order = box.childNodes.map((n) => n.dataset.section ?? n.className);
  const kept = historyNode();
  const oldNow = box.querySelector('.live-now-block');
  box.querySelector('.history-more').open = true;
  summary().focus();
  assert.ok(doc.activeElement === summary(), 'focus() makes the summary active');
  const next = viewOf(payload({ records, history: result, policy: HISTORY_POLICY, asOf: T('11:02:06') }));
  assert.deepEqual(next.stock.history, view.stock.history, 'the next second shows the same comparison');
  renderLive(doc, next);
  assert.ok(historyNode() === kept, 'the section is kept, not rebuilt');
  assert.ok(doc.activeElement === summary(), 'its summary keeps the focus');
  assert.equal(box.querySelector('.history-more').open, true, 'and the panel stays open');
  assert.ok(box.querySelector('.live-now-block') !== oldNow, 'the rest is rebuilt');
  assert.deepEqual(box.childNodes.map((n) => n.dataset.section ?? n.className), order, 'in the same order');

  // Changed text rebuilds the section; an open panel stays open and a focused summary is focused again.
  const changedPolicy = { ...PROPOSED_POLICY, latestSessionDate: HISTORY_END, latestFinalBarDate: HISTORY_END };
  const changed = viewOf(payload({ records, history: result, policy: changedPolicy, asOf: T('11:02:07') }));
  assert.notDeepEqual(changed.stock.history, view.stock.history, 'no session after the reference is pending');
  renderLive(doc, changed);
  assert.ok(historyNode() !== kept, 'rebuilt');
  assert.ok(doc.activeElement === summary(), 'the new summary takes the focus back');
  assert.equal(box.querySelector('.history-more').open, true);
  doc.getElementById('search-input').focus();
  renderLive(doc, view);
  assert.ok(doc.activeElement === doc.getElementById('search-input'), 'a rebuild never takes the focus from elsewhere');

  // A new lookup starts closed and takes no focus.
  summary().focus();
  renderMessage(doc, LIVE_COPY.pick);
  assert.ok(doc.activeElement === null, 'the message replaced the focused summary');
  renderLive(doc, view);
  assert.notEqual(box.querySelector('.history-more').open, true, 'a new lookup starts closed');
  assert.ok(doc.activeElement === null, 'and takes no focus');

  // Future history (available after asOf) is refused when the view is built.
  expectCode(assert, () => viewOf(payload({ records, history: result, policy: HISTORY_POLICY, asOf: T('07:00:00', '2026-10-10') })), 'time_order');
});

test('UI-51 after integration: live records with real history, and an Unavailable history reads its reason', { skip: PENDING }, () => {
  const result = observedComparison();
  const view = viewOf(payload({ history: result, policy: HISTORY_POLICY }));
  assert.equal(view.stock.now.status, 'Live');
  assert.equal(sectionOf(view, 'orders').status, 'Live');
  assert.equal(view.stock.history.title, 'Past comparisons');
  assert.ok(view.stock.history.history.available);

  const missing = (reasonCode) => ({ kind: 'Unavailable', missingKind: 'HistoricalMatchSet', record: null, reasonCode, provenance: 'observed' });
  assert.equal(viewOf(payload({ history: missing('not_connected') })).stock.history.missing, 'Past comparisons · Unavailable · source not connected');
  assert.equal(viewOf(payload({ history: missing('not_loaded') })).stock.history.missing, 'Past comparisons · Unavailable · not loaded for this stock');
  assert.equal(viewOf(payload({ history: null })).stock.history.missing, 'Past comparisons · Unavailable · source not connected', 'no store connected');
  const withStore = { registry: { mode: 'live', connections: { ...CONNECTIONS, 'daily-bars': 'observed' } } };
  assert.equal(viewOf(payload({ history: null, ...withStore })).stock.history.missing, 'Past comparisons · Unavailable · not loaded for this stock');
  expectCode(assert, () => readLivePayload(payload({ history: { ...missing('not_loaded'), provenance: 'synthetic' } })), 'bad_enum');
  expectCode(assert, () => readLivePayload(payload({ history: { ...missing('not_loaded'), missingKind: 'Quote' } })), 'bad_enum');
  const doc = new FakeLiveDocument();
  renderLive(doc, viewOf(payload({ history: missing('not_connected') })));
  const section = doc.getElementById('stock').querySelectorAll('section').find((s) => s.dataset.section === 'history');
  assert.equal(section.querySelector('.missing').textContent, 'Past comparisons · Unavailable · source not connected');

  // The server leaves latestFinalBarDate out when the store cannot say it. Only Past comparisons
  // then fails its check, naming the field; the stock's prices and book still show.
  const undated = viewOf(payload({ history: result, policy: { ...PROPOSED_POLICY } }));
  assert.equal(undated.stock.now.status, 'Live');
  assert.equal(sectionOf(undated, 'orders').status, 'Live');
  assert.equal(undated.stock.history.missing, 'Past comparisons · Unavailable · failed the record check');
  assert.equal(undated.stock.history.history, undefined, 'no comparison is shown');
  assert.deepEqual(undated.stock.history.checks, ['Past comparisons · rejected by the record check: ctx_required at policy.latestFinalBarDate']);
  assert.deepEqual(undated.stock.checks, undated.stock.history.checks);
  renderLive(doc, undated);
  const refused = doc.getElementById('stock').querySelectorAll('section').find((s) => s.dataset.section === 'history');
  assert.equal(refused.querySelector('.missing').textContent, 'Past comparisons · Unavailable · failed the record check');
  assert.deepEqual(refused.querySelectorAll('.check-line').map((n) => n.textContent), undated.stock.history.checks);
  assert.equal(viewOf(payload({ policy: { ...PROPOSED_POLICY } })).stock.history.missing, 'Unavailable · no bar for this session', 'an unavailable comparison needs no date');
});

// ---------------------------------------------------------------- copy

test('UI-52 lookup copy holds no evidence wording and never says institutional', () => {
  const evidenceWords = [...Object.values(LABELS), ...Object.values(TAGS), ...Object.values(MISSING_LABELS), ...Object.values(STATUS), ...Object.values(TEXT)];
  for (const word of ['Live', 'Now', 'Unavailable', 'Demo data']) assert.ok(evidenceWords.includes(word), word);
  const out = [];
  const walk = (value) => {
    if (typeof value === 'string') out.push(value);
    else if (typeof value === 'function') {
      out.push(String(value(7, 5)));
      out.push(String(value('HINDALCO', 'tick_misaligned', 'bids[0].price')));
    } else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(LIVE_COPY);
  assert.equal(out.length, 142, 'every string and both samples of every function');
  for (const s of out) {
    for (const word of evidenceWords) assert.ok(!s.includes(word), `live-copy.js "${s}" contains evidence wording "${word}"`);
    assert.doesNotMatch(s, /institutional/i, `live-copy.js "${s}"`);
  }
  assert.ok(Object.isFrozen(LIVE_COPY) && Object.isFrozen(LIVE_COPY.feed) && Object.isFrozen(LIVE_COPY.day));
  assert.equal(LIVE_COPY.checkLine('Visible orders', 'tick_misaligned', 'bids[0].price'), 'Visible orders · rejected by the record check: tick_misaligned at bids[0].price');
  assert.equal(LIVE_COPY.checkLine('Now', 'no_trade_time', null), 'Now · rejected by the record check: no_trade_time');
  assert.equal(LIVE_COPY.staleHint('11:02:05'), 'Not updated since 11:02:05');
  const bootStrings = scan(read('live-boot.js'), 'ui/live-boot.js').tokens.filter((tok) => tok.type === 'string').map((tok) => tok.value);
  assert.ok(bootStrings.some((s) => s.startsWith('The lookup could not load.')));
  for (const s of bootStrings) for (const word of evidenceWords) assert.ok(!s.includes(word), `live-boot.js "${s}" contains "${word}"`);
});

test('UI-57 the sealed calls: rank order, the paper entry at 09:30 and the exit, a chart per call; prices move in place, so focus survives', () => {
  const bar = (date, close) => ({ date, high: close, low: close, close });
  const calls = {
    dataDate: '2026-10-12', sealedAt: '2026-10-13T03:18:33.331Z', insertedAt: '2026-10-13T03:31:00.000Z', ruleSetId: 'rs-720102371efd',
    rows: [
      { side: 'selling', rank: 1, symbol: 'M&M', zoneLow: '2214.0', zoneHigh: '2307.9', baseDate: '2026-10-09', zoneDay: 1, close: '2194.9', volumeRatioHundredths: 468, now: null, bars: [] },
      { side: 'buying', rank: 2, symbol: 'SYNB', zoneLow: '130.26', zoneHigh: '133.55', baseDate: '2026-10-07', zoneDay: 4, close: '134.34', volumeRatioHundredths: 158, now: { price: '135.1', at: T('11:02:01') }, bars: [] },
      { side: 'buying', rank: 1, symbol: 'HINDALCO', zoneLow: '880.00', zoneHigh: '889.00', baseDate: '2026-10-07', zoneDay: 3, close: '886', volumeRatioHundredths: 320,
        now: { price: '886.5', at: T('11:02:04') }, bars: [bar('2026-10-08', '890'), bar('2026-10-09', '900.35'), bar('2026-10-12', '886')] },
    ],
  };
  const view = viewOf(payload({ calls }));
  assert.equal(view.calls.meta, 'From 12 Oct 2026 bars · sealed 09:01:00 · rule set rs-720102371efd', 'the later of sealedAt and the insert time');
  assert.deepEqual(view.calls.groups.map((g) => [g.title, g.rows.map((r) => r.symbol)]), [['Buying · 2', ['HINDALCO', 'SYNB']], ['Selling · 1', ['M&M']]]);
  const [hindalco] = view.calls.groups[0].rows;
  assert.equal(hindalco.now, 'Now ₹886.50 · as of 11:02:04');
  assert.equal(hindalco.plan, 'Paper buy at 09:30 on 13 Oct · paper sell at the 19 Oct close, the 5th trading day after 12 Oct if no holiday falls between',
    'every call enters at 09:30 on the weekday after D, however late the seal; the 5th weekday after Mon 12 Oct is Mon 19 Oct');
  assert.equal(hindalco.why, 'Why: on 12 Oct it closed at ₹886.00 with 3.20× its usual volume (the median of the 20 sessions before), at or near the zone set on 07 Oct');
  assert.deepEqual([hindalco.chart.entry.text, hindalco.chart.exit.text, hindalco.chart.zoneLow.text], ['BUY 13 Oct 09:30', 'SELL 19 Oct close', '₹880.00']);
  assert.ok(hindalco.chart.entry.x < hindalco.chart.exit.x && hindalco.chart.last.x < hindalco.chart.entry.x, 'data day, then entry, then exit');
  assert.ok(hindalco.chart.now !== null && hindalco.chart.zone.height > 0 && hindalco.chart.closes.split(' ').length === 3);
  const mm = view.calls.groups[1].rows[0];
  assert.deepEqual([mm.now, mm.chart.entry.text, mm.chart.exit.text, mm.chart.now], ['Now · no price yet', 'SHORT 13 Oct 09:30', 'BUY BACK 19 Oct close', null]);
  const early = viewOf(payload({ calls: { ...calls, insertedAt: '2026-10-13T03:20:00.000Z' } })).calls.groups[0].rows[0];
  assert.equal(early.plan, hindalco.plan, 'sealed before 09:00: the same 09:30 entry');
  const late = viewOf(payload({ calls: { ...calls, insertedAt: '2026-10-13T10:00:00.000Z' } })).calls.groups[0].rows[0];
  assert.deepEqual([late.plan, late.chart.entry], [hindalco.plan, hindalco.chart.entry], 'sealed after the close: still the 09:30 entry, which the Calls tab labels');
  assert.deepEqual(buildUniverseView({ v: 1, asOf: AS_OF, date: DAY, symbols: ['HINDALCO'], feed: FEED, calls }).calls, view.calls, 'the same panel before a stock is picked');
  assert.equal(viewOf(payload()).calls, null);
  expectCode(assert, () => viewOf(payload({ calls: { ...calls, rows: [{ ...calls.rows[0], side: 'hold' }] } })), 'bad_enum');

  const doc = new FakeLiveDocument();
  renderCalls(doc, view.calls);
  const box = doc.getElementById('calls');
  assert.equal(box.hidden, false);
  const buttons = box.querySelectorAll('.call-pick');
  assert.deepEqual(buttons.map((b) => [b.textContent, b.dataset.symbol, b.type]), [['HINDALCO', 'HINDALCO', 'button'], ['SYNB', 'SYNB', 'button'], ['M&M', 'M&M', 'button']]);
  assert.equal(box.querySelectorAll('.call-chart').length, 3);
  assert.deepEqual(box.querySelectorAll('.chart-entry-label').map((t) => t.textContent), ['BUY 13 Oct 09:30', 'BUY 13 Oct 09:30', 'SHORT 13 Oct 09:30']);
  assert.match(box.querySelectorAll('.call-chart')[0].getAttribute('aria-label'), /^HINDALCO: daily closes, zone ₹880\.00–₹889\.00, paper buy 13 Oct 09:30, paper sell 19 Oct close$/);
  buttons[1].focus();
  const moved = viewOf(payload({ asOf: T('11:02:09'), calls: { ...calls, rows: calls.rows.map((r) => (r.now === null ? r : { ...r, now: { ...r.now, at: T('11:02:08') } })) } })).calls;
  renderCalls(doc, moved);
  assert.equal(doc.activeElement, buttons[1], 'a focused call keeps its focus when only the prices move');
  assert.equal(box.querySelectorAll('.call-now')[0].textContent, 'Now ₹886.50 · as of 11:02:08');
  renderCalls(doc, null);
  assert.deepEqual([box.hidden, box.children.length], [true, 0]);
});

// ---------------------------------------------------------------- chart, seal sections, strategies

const dayBar = (date, open, high, low, close, volume = 100) => ({ date, open, high, low, close, volume });
/** Six sessions, Mon 05 Oct to Mon 12 Oct 2026. */
const WEEK = Object.freeze([
  dayBar('2026-10-05', '880', '890', '870', '885', 100), dayBar('2026-10-06', '885', '895', '880', '890', 200), dayBar('2026-10-07', '890', '900.5', '885', '899', 300),
  dayBar('2026-10-08', '899', '905', '890', '901', 400), dayBar('2026-10-09', '901', '903', '871.05', '880', 500), dayBar('2026-10-12', '880', '889', '879', '886', 600),
]);
/** The latest seal with HINDALCO a buying call: entry at 09:30 on 13 Oct, exit at the 19 Oct close. */
const SEAL_CALLS = Object.freeze({
  dataDate: '2026-10-12', sealedAt: '2026-10-13T03:18:33.331Z', insertedAt: '2026-10-13T03:31:00.000Z', ruleSetId: 'rs-720102371efd',
  rows: [{ side: 'buying', rank: 1, symbol: 'HINDALCO', zoneLow: '880.00', zoneHigh: '889.00', baseDate: '2026-10-07', zoneDay: 3, close: '886', volumeRatioHundredths: 320, now: null, bars: [] }],
  reasons: { HINDALCO: { buying: { reason: 'shortlisted', rank: 1 }, selling: { reason: 'no_zone' } } },
});

test('UI-58 daily bars are read as exact prices in date order; the chart gets numbers at the edge, weekly and monthly candles, and the seal\'s zone and paper marks on their sessions', () => {
  const read = readLivePayload(payload({ bars: WEEK }));
  assert.deepEqual(read.stock.bars[2], { date: '2026-10-07', open: { minor: 890, scale: 0 }, high: { minor: 9005, scale: 1 }, low: { minor: 885, scale: 0 }, close: { minor: 899, scale: 0 }, volume: 300 });
  assert.deepEqual(readLivePayload(payload()).stock.bars, [], 'no bars sent, none read');
  assert.equal(MAX_BARS, 250);
  const later = (i) => dayBar(`2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, '10', '10', '10', '10');
  assert.equal(readLivePayload(payload({ bars: Array.from({ length: MAX_BARS }, (_, i) => later(i)) })).stock.bars.length, MAX_BARS);
  expectField(() => readLivePayload(payload({ bars: Array.from({ length: MAX_BARS + 1 }, (_, i) => later(i)) })), 'bad_enum', 'stock.bars', 'more than 250 bars are refused, never cut');
  expectField(() => readLivePayload(payload({ bars: [WEEK[1], WEEK[0]] })), 'time_order', 'stock.bars[1].date', 'out of date order');
  expectField(() => readLivePayload(payload({ bars: [WEEK[0], WEEK[0]] })), 'time_order', 'stock.bars[1].date', 'one date twice');
  expectField(() => readLivePayload(payload({ bars: [dayBar('2026-10-05', '891', '890', '870', '885')] })), 'inverted_range', 'stock.bars[0]', 'an open above the high');
  expectField(() => readLivePayload(payload({ bars: [dayBar('2026-10-05', '880', '869', '870', '869')] })), 'inverted_range', 'stock.bars[0]', 'a low above the high');
  expectField(() => readLivePayload(payload({ bars: [dayBar('2026-10-05', '880', '890', '870', '0')] })), 'bad_price', 'stock.bars[0].close', 'a zero close');
  expectField(() => readLivePayload(payload({ bars: [dayBar('2026-10-05', '880', '890', '870', '885', -1)] })), 'bad_type', 'stock.bars[0].volume', 'a negative volume');

  const view = viewOf(payload({ bars: WEEK }));
  assert.deepEqual(view.stock.chart.lines, [LIVE_COPY.chart.caption('6', '05 Oct 2026', '12 Oct 2026')]);
  assert.deepEqual([view.stock.chart.candles.symbol, view.stock.chart.candles.zone, view.stock.chart.candles.marks], ['HINDALCO', null, []], 'no seal, no zone or marks');
  assert.equal(view.stock.chart.candles.label, 'HINDALCO price chart: 6 daily candles from 05 Oct 2026 to 12 Oct 2026');
  const data = candleData(view.stock.chart.candles.bars);
  assert.deepEqual(data[2], { timestamp: Date.parse('2026-10-07T00:00:00+05:30'), date: '2026-10-07', open: 890, high: 900.5, low: 885, close: 899, volume: 300 });

  assert.equal(aggregate(data, 'day'), data);
  assert.deepEqual(aggregate(data, 'week').map(({ date, timestamp, open, high, low, close, volume }) => [date, timestamp, open, high, low, close, volume]), [
    ['2026-10-05', Date.parse('2026-10-05T00:00:00+05:30'), 880, 905, 870, 880, 1500], ['2026-10-12', Date.parse('2026-10-12T00:00:00+05:30'), 880, 889, 879, 886, 600],
  ]);
  assert.deepEqual(aggregate(data.slice(1), 'week')[0].date, '2026-10-06', 'a week starts at its first session');
  assert.deepEqual(aggregate([...data, { ...data[5], date: '2026-11-02', timestamp: 1 }], 'month').map((c) => [c.date, c.open, c.high, c.low, c.close, c.volume]), [
    ['2026-10-05', 880, 905, 870, 886, 2100], ['2026-11-02', 880, 889, 879, 886, 600],
  ]);
  assert.deepEqual(data.map((c) => c.volume), [100, 200, 300, 400, 500, 600], 'aggregation leaves the daily candles as they were');

  const weeks = aggregate(data, 'week');
  assert.deepEqual([indexOfDate(data, '2026-10-07', 'day'), indexOfDate(data, '2026-10-10', 'day'), indexOfDate(data, '2026-10-13', 'day'), indexOfDate(data, '2026-10-19', 'day')], [2, 5, 6, 10],
    'a session, a Saturday (the next session), and weekdays past the last candle');
  assert.deepEqual([indexOfDate(weeks, '2026-10-07', 'week'), indexOfDate(weeks, '2026-10-19', 'week'), indexOfDate(aggregate(data, 'month'), '2026-11-03', 'month')], [0, 2, 1]);

  const called = viewOf(payload({ bars: WEEK, calls: SEAL_CALLS })).stock.chart.candles;
  assert.deepEqual(called.zone, { side: 'buying', low: { minor: 88000, scale: 2 }, high: { minor: 88900, scale: 2 }, from: '2026-10-07', to: '2026-10-19' });
  assert.deepEqual(sealOverlays(called, data, 'day'), [
    { name: 'mxZone', extendData: 'buying', points: [{ dataIndex: 2, value: 889 }, { dataIndex: 10, value: 880 }] },
    { name: 'mxMark', extendData: { kind: 'entry', text: 'BUY 13 Oct 09:30' }, points: [{ dataIndex: 6, value: 886 }] },
    { name: 'mxMark', extendData: { kind: 'exit', text: 'SELL 19 Oct close' }, points: [{ dataIndex: 10, value: 886 }] },
  ], 'the zone from its base session to the exit; entry and exit on their weekdays past the data day');
  assert.deepEqual(sealOverlays(called, aggregate(data, 'month'), 'month').slice(1), [{ name: 'mxMark', extendData: { kind: 'both', text: 'BUY 13 Oct 09:30 · SELL 19 Oct close' }, points: [{ dataIndex: 0, value: 886 }] }],
    'two marks on one candle share one marker');
  assert.deepEqual(sealOverlays(called, [], 'day'), []);
  assert.deepEqual(Object.keys(PERIODS), ['day', 'week', 'month']);
});

test('UI-59 Chart zone and Qualification come from the latest seal: a called stock\'s zone, the stock\'s own reason on each side in plain words, or why the seal has none', () => {
  const view = viewOf(payload({ calls: SEAL_CALLS }));
  assert.deepEqual(sectionOf(view, 'zones'), { key: 'zones', title: 'Chart zone', lines: ['Buying zone ₹880.00–₹889.00, set by the 07 Oct session, 3 sessions before 12 Oct, as sealed'] });
  assert.deepEqual(view.stock.qualification, { key: 'qualification', title: 'Qualification', lines: [
    'The latest seal, from 12 Oct 2026 bars under rule set rs-720102371efd:', 'Buying: called, rank 1 on this side', 'Selling: not called: no active zone from the last 10 sessions',
  ] });

  const notCalled = { ...SEAL_CALLS, rows: [], reasons: { HINDALCO: { buying: { reason: 'outside_shortlist', rank: 7 }, selling: { reason: 'volume' } } } };
  const other = viewOf(payload({ calls: notCalled }));
  assert.deepEqual(sectionOf(other, 'zones').lines, ['No zone sealed for this stock from 12 Oct bars:',
    'Buying: passed every rule at rank 7, but only the first five a side are called', 'Selling: not called: volume below 1.5 times its 20-session median']);
  assert.deepEqual(other.stock.qualification.lines.slice(1), sectionOf(other, 'zones').lines.slice(1), 'the same reasons in both sections');
  for (const reason of Object.keys(LIVE_COPY.reasons)) {
    const lines = viewOf(payload({ calls: { ...notCalled, reasons: { HINDALCO: { buying: { reason, rank: 2 }, selling: { reason } } } } })).stock.qualification.lines;
    assert.ok(lines[1].startsWith('Buying: ') && lines[2].startsWith('Selling: ') && !lines.join().includes('undefined'), reason);
  }
  assert.deepEqual(Object.keys(LIVE_COPY.reasons).sort(), ['conflicting_zones', 'corporate_action', 'coverage', 'illiquid', 'no_zone', 'not_near_level', 'outside_shortlist', 'shortlisted', 'stock_error', 'tick_unknown', 'volume'],
    'every reason src/scan.js gives');

  const elsewhere = viewOf(payload({ calls: { ...notCalled, reasons: { 'M&M': notCalled.reasons.HINDALCO } } }));
  assert.deepEqual(elsewhere.stock.qualification.lines, ['Not among the stocks the 12 Oct 2026 seal checked']);
  assert.equal(sectionOf(elsewhere, 'zones').missing, 'Chart zone · Unavailable · source not connected', 'without its own result, the evidence section stays');
  expectField(() => viewOf(payload({ calls: { ...notCalled, reasons: { HINDALCO: { buying: { reason: 'hold' }, selling: { reason: 'volume' } } } } })), 'bad_enum', 'calls.reasons.HINDALCO.buying.reason');
  expectField(() => viewOf(payload({ calls: { ...notCalled, reasons: { HINDALCO: { buying: { reason: 'shortlisted', rank: -1 }, selling: { reason: 'volume' } } } } })), 'bad_type', 'calls.reasons.HINDALCO.buying.rank');
  expectField(() => viewOf(payload({ calls: { ...notCalled, reasons: [] } })), 'bad_type', 'calls.reasons');
});

test('UI-60 Strategies lists the frozen rule set read-only; renderChart builds one chart (IST axis, plain volume bars, MACD, RSI, BOLL and EMA on the candles), reloads only on new candles, and its toolbar switches D/W/M and draws', async () => {
  const strategies = buildStrategiesView();
  assert.equal(strategies.meta, 'Rule set rs-720102371efd · frozen 15 Oct 2026 00:36:00 IST · read-only: a change makes a new rule set');
  assert.deepEqual(strategies.groups.map((g) => g.title), ['zone-daily-1 · How a zone is found', 'gates-daily-1 · Which stocks are called', 'call-swing-1 · The paper trade']);
  assert.deepEqual(strategies.groups[1].rows.find(([name]) => name === 'minMedianTradedValueRupees'), ['minMedianTradedValueRupees', '10,00,00,000']);
  assert.deepEqual(strategies.groups[2].rows.find(([name]) => name === 'openBasisAllowed'), ['openBasisAllowed', 'true']);
  assertDeepFrozen(strategies);
  const doc = new FakeLiveDocument();
  renderStrategies(doc, strategies);
  const box = doc.getElementById('strategies');
  assert.equal(box.querySelector('h2').textContent, 'Strategies');
  assert.equal(box.querySelectorAll('dt').length, 21, 'every constant: 6 zone, 6 gate and 9 paper-trade constants');

  // A fresh module instance, so the one chart it keeps is this test's.
  const { renderChart } = await import('../ui/live-chart.js?ui60');
  const candles = viewOf(payload({ bars: WEEK, calls: SEAL_CALLS })).stock.chart.candles;
  const panel = doc.getElementById('chart-panel');
  renderChart(doc, candles);
  assert.deepEqual([panel.hidden, doc.getElementById('chart-note').textContent], [false, LIVE_COPY.chart.noEngine], 'without the engine the panel says so');
  renderChart(doc, null);
  assert.equal(panel.hidden, true);

  const calls = [];
  const chart = new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args]); return null; } });
  globalThis.klinecharts = { init: (dom, options) => { calls.push(['init', dom.id, options]); return chart; }, registerOverlay: (template) => calls.push(['registerOverlay', template.name]) };
  try {
    renderChart(doc, candles);
    const loader = calls.find(([name]) => name === 'setDataLoader')[1];
    assert.deepEqual(calls.filter(([name]) => name !== 'setDataLoader').map((c) => c.slice(0, 2)), [
      ['init', 'price-chart'], ['registerOverlay', 'mxZone'], ['registerOverlay', 'mxMark'], ['createIndicator', { name: 'VOL', calcParams: [] }], ['createIndicator', 'MACD'], ['createIndicator', 'RSI'],
      ['createIndicator', { name: 'BOLL', paneId: 'candle_pane' }], ['createIndicator', { name: 'EMA', paneId: 'candle_pane' }], ['setPeriod', PERIODS.day],
      ['removeOverlay', { groupId: 'mx-drawings' }], ['setSymbol', { ticker: 'HINDALCO', pricePrecision: 2, volumePrecision: 0 }],
    ]);
    assert.deepEqual(calls[0][2], { locale: 'en-US', timezone: 'Asia/Kolkata', styles: 'dark' });
    assert.deepEqual([doc.getElementById('chart-note').textContent, doc.getElementById('price-chart').getAttribute('aria-label')], [LIVE_COPY.chart.credit, candles.label]);

    calls.length = 0;
    let loaded = null;
    loader.getBars({ type: 'init', callback: (data, more) => { loaded = [data, more]; } });
    assert.deepEqual(loaded, [candleData(candles.bars), false]);
    assert.deepEqual(calls.map(([name, arg]) => [name, arg.name ?? arg.groupId, arg.groupId, arg.lock]), [
      ['removeOverlay', 'mx-seal', 'mx-seal', undefined], ['createOverlay', 'mxZone', 'mx-seal', true], ['createOverlay', 'mxMark', 'mx-seal', true], ['createOverlay', 'mxMark', 'mx-seal', true],
    ]);
    loader.getBars({ type: 'backward', callback: (data, more) => { loaded = [data, more]; } });
    assert.deepEqual(loaded, [[], false], 'no older bars to load');

    calls.length = 0;
    renderChart(doc, viewOf(payload({ bars: WEEK, calls: SEAL_CALLS, asOf: T('11:02:09') })).stock.chart.candles);
    assert.deepEqual(calls, [], 'the same candles change nothing, so drawings and zoom stay');
    renderChart(doc, viewOf(payload({ bars: WEEK.slice(1), calls: SEAL_CALLS })).stock.chart.candles);
    assert.deepEqual(calls, [['resetData']], 'new bars of the same stock reload it');

    calls.length = 0;
    const toolbar = doc.getElementById('chart-toolbar');
    const buttons = toolbar.children;
    assert.deepEqual(buttons.map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['D', 'true'], ['W', 'false'], ['M', 'false'], ['Trend line', null], ['Horizontal line', null], ['Fibonacci', null], ['Clear drawings', null]]);
    toolbar.dispatch('click', { target: buttons[1] });
    toolbar.dispatch('click', { target: buttons[1] });
    toolbar.dispatch('click', { target: buttons[3] });
    toolbar.dispatch('click', { target: buttons[6] });
    assert.deepEqual(calls, [['setPeriod', PERIODS.week], ['createOverlay', { name: 'segment', groupId: 'mx-drawings' }], ['removeOverlay', { groupId: 'mx-drawings' }]]);
    assert.deepEqual(buttons.slice(0, 3).map((b) => b.getAttribute('aria-pressed')), ['false', 'true', 'false']);

    calls.length = 0;
    renderChart(doc, null);
    renderChart(doc, viewOf(payload({ symbol: 'TATASTEEL', records: [], history: null, bars: WEEK })).stock.chart.candles);
    assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['resize'], ['removeOverlay', { groupId: 'mx-drawings' }], ['setSymbol', { ticker: 'TATASTEEL', pricePrecision: 2, volumePrecision: 0 }]],
      'a shown-again panel resizes; a new stock drops the old drawings');
  } finally {
    delete globalThis.klinecharts;
  }
});

test('UI-61 the watchlist lists the latest seal\'s calls, each a button with its last close and a sparkline of its last 20 closes; it stays in place for the same seal and opens the stock', async () => {
  const closes = WEEK.concat(Array.from({ length: 18 }, (_, i) => dayBar(`2026-09-${String(i + 1).padStart(2, '0')}`, '850', '860', '840', `85${i % 10}`))).sort((a, b) => (a.date < b.date ? -1 : 1));
  const calls = { ...SEAL_CALLS, rows: [
    { ...SEAL_CALLS.rows[0], bars: closes.map(({ date, high, low, close }) => ({ date, high, low, close })) },
    { side: 'selling', rank: 1, symbol: 'M&M', zoneLow: '2214.0', zoneHigh: '2307.9', baseDate: '2026-10-09', zoneDay: 1, close: '2194.9', volumeRatioHundredths: 468, now: null, bars: [] },
  ] };
  const view = viewOf(payload({ calls }));
  const [hindalco] = view.calls.groups[0].rows;
  const spark = hindalco.spark;
  assert.equal(spark.points.split(' ').length, 20, 'the last 20 closes up to D');
  assert.deepEqual([spark.width, spark.height, spark.points.split(' ')[0], spark.points.split(' ').at(-1)], [120, 32, '0,27.8', '120,10.2'], 'first close ₹854 and last ₹886 within ₹850–₹901');
  assert.deepEqual([spark.close, spark.label], ['₹886.00 · 12 Oct close', 'HINDALCO: its last 20 daily closes, ranging ₹850.00–₹901.00']);
  assert.equal(view.calls.groups[1].rows[0].spark, null, 'no bars, no sparkline');

  const doc = new FakeLiveDocument();
  renderWatchlist(doc, view.calls);
  const box = doc.getElementById('watchlist');
  assert.equal(box.hidden, false);
  assert.deepEqual(box.querySelectorAll('.watch-pick').map((b) => [b.textContent, b.dataset.symbol, b.type]), [['HINDALCO', 'HINDALCO', 'button'], ['M&M', 'M&M', 'button']]);
  assert.deepEqual(box.querySelectorAll('.watch-side').map((h) => h.textContent), ['Buying · 1', 'Selling · 1']);
  assert.deepEqual(box.querySelectorAll('.spark').map((svg) => [svg.getAttribute('viewBox'), svg.getAttribute('aria-label')]), [['0 0 120 32', spark.label]]);
  assert.equal(box.querySelector('.spark-line').getAttribute('points'), spark.points);
  const first = box.querySelectorAll('.watch-pick')[0];
  first.focus();
  renderWatchlist(doc, viewOf(payload({ calls, asOf: T('11:02:09') })).calls);
  assert.equal(box.querySelectorAll('.watch-pick')[0], first, 'the same seal stays in place');
  assert.equal(doc.activeElement, first, 'so focus survives each payload');
  renderWatchlist(doc, null);
  assert.deepEqual([box.hidden, box.children.length], [true, 0]);

  const universe = { v: 1, asOf: AS_OF, date: DAY, symbols: ['HINDALCO', 'M&M'], feed: FEED, calls };
  const page = await bootMain('watchlist', async () => ({ ok: true, status: 200, json: async () => universe }));
  try {
    const pick = page.doc.getElementById('watchlist').querySelectorAll('.watch-pick')[1];
    page.doc.getElementById('watchlist').dispatch('click', { target: pick });
    assert.deepEqual(FakeEventSource.made.map((s) => s.url), ['/api/events?symbol=M%26M'], 'a watchlist button opens its stock');
    assert.equal(page.doc.getElementById('search-input').value, 'M&M');
  } finally {
    page.restore();
  }
});

test('UI-62 Key info shows the session\'s open, high and low, the previous close and the day\'s volume from the quote, under its status; a seal without calls is one watchlist line', () => {
  const day = { dayOpen: '885.00', dayHigh: '892.40', dayLow: '884.20', previousClose: '887.15', dayVolume: { value: 3043856, unit: 'shares', segment: 'EQ' } };
  const view = viewOf(payload({ records: [quoteRecord(day), bookRecord(), futuresRecord()] }));
  assert.deepEqual(view.stock.keyInfo, { key: 'keyinfo', title: 'Key info', items: [{
    label: 'Session of 13 Oct 2026', price: 'Open ₹885.00 · High ₹892.40 · Low ₹884.20 · Previous close ₹887.15', line: '30,43,856 shares traded', status: 'Live', staleHint: 'Not updated since 11:02:05',
  }] });
  assert.deepEqual(viewOf(payload({ records: [quoteRecord({ previousClose: '887.15' })] })).stock.keyInfo.items[0].price, 'Previous close ₹887.15', 'only the figures the quote carries');
  assert.deepEqual(viewOf(payload()).stock.keyInfo, { key: 'keyinfo', title: 'Key info', missing: 'Unavailable · no day figures in this quote', status: null });
  const absent = viewOf(payload({ records: [unavailable('Quote', 'no_data_for_instrument', { registry: REGISTRY })] }));
  assert.equal(absent.stock.keyInfo.missing, absent.stock.now.status, 'without a quote, its reason');
  const early = viewOf(payload({ records: [quoteRecord({ ...day, exchangeTime: T('11:02:06'), availableAt: T('11:02:06') })] }));
  assert.deepEqual([early.stock.keyInfo.missing, early.stock.keyInfo.items], ['Unavailable · not yet available at this time', undefined], 'no content before the quote is available');
  for (const words of Object.values(LIVE_COPY.keyInfo).filter((v) => typeof v === 'function')) assert.doesNotMatch(words('x'), /(^|[^s] )close/i, 'a previous close is never called a close');

  const doc = new FakeLiveDocument();
  renderLive(doc, view);
  const section = doc.getElementById('stock').querySelectorAll('section')[0];
  assert.equal(section.dataset.section, 'keyinfo');
  assert.deepEqual([section.querySelector('.item-label').textContent, section.querySelector('.item-price').textContent, section.querySelector('.item-line').textContent, section.querySelector('.status').textContent],
    ['Session of 13 Oct 2026', 'Open ₹885.00 · High ₹892.40 · Low ₹884.20 · Previous close ₹887.15', '30,43,856 shares traded', 'Live']);

  const none = viewOf(payload({ calls: { ...SEAL_CALLS, rows: [], reasons: {} } })).calls;
  assert.equal(none.empty, 'Watchlist: no calls were sealed from 12 Oct 2026 bars');
  assert.equal(viewOf(payload({ calls: SEAL_CALLS })).calls.empty, null);
  renderWatchlist(doc, none);
  const box = doc.getElementById('watchlist');
  assert.deepEqual([box.hidden, box.children.map((n) => [n.tagName, n.textContent])], [false, [['P', none.empty]]], 'one plain line, not an empty box');
});
