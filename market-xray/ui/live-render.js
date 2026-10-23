// DOM rendering for the slice 4 stock lookup. Every string arrives from the view model
// (ui/live-model.js), ui/copy.js or ui/live-copy.js and is inserted with textContent;
// nothing here parses markup, sets a link or starts a timer. Rendering holds no
// evidence rules: it only places what the model decided.
import { COPY } from './copy.js';
import { LIVE_COPY } from './live-copy.js';
import { historyBody } from './history-render.js';

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = text;
  return node;
}

/** A status chip, and for a Live status its stale hint, which CSS reveals 3 s after render. */
function statusNodes(doc, status, staleHint) {
  const nodes = [el(doc, 'span', 'status', status)];
  if (staleHint) nodes.push(el(doc, 'span', 'stale-hint', staleHint));
  return nodes;
}

function appendStatus(doc, parent, status, staleHint) {
  if (!status) return;
  parent.append(doc.createTextNode(' '), ...statusNodes(doc, status, staleHint));
}

// ---------------------------------------------------------------- header and coverage

/**
 * The masthead lines (time, Kite stream, trading day, clock skew, outdated list) and the notice.
 * @param {Document} doc
 * @param {{ when: string, feed: string, day: string, clock: string | null, outdated: string | null }} header
 * @param {string} notice
 */
export function renderHeader(doc, header, notice) {
  const lines = [['feed-when', header.when], ['feed-line', header.feed], ['feed-day', header.day], ['feed-clock', header.clock], ['feed-outdated', header.outdated]];
  doc.getElementById('feed-status').replaceChildren(...lines.filter(([, text]) => text).map(([className, text]) => el(doc, 'p', className, text)));
  // The page's Log in link is in the markup; it shows only while the server has no Kite session.
  doc.getElementById('login-link').hidden = !header.login;
  const box = doc.getElementById('notice');
  if (box.textContent !== notice) box.textContent = notice;
}

function renderCoverage(doc, coverage) {
  doc.getElementById('coverage-summary').textContent = coverage.summary;
  doc.getElementById('coverage-body').replaceChildren(
    ...coverage.lines.map((line) => el(doc, 'p', 'coverage-line', line)),
    el(doc, 'p', 'item-note', coverage.storage),
    el(doc, 'p', 'item-note', coverage.units),
  );
}

// ---------------------------------------------------------------- sealed calls

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgNode(doc, tag, className) {
  const node = doc.createElementNS(SVG_NS, tag);
  node.setAttribute('class', className);
  return node;
}

function svgText(doc, className, x, y, text) {
  const node = svgNode(doc, 'text', className);
  node.setAttribute('x', String(x));
  node.setAttribute('y', String(y));
  node.textContent = text;
  return node;
}

/** A vertical marker line across the plot, with its label above it at labelX. */
function svgMarker(doc, className, x, height, text, labelX) {
  const line = svgNode(doc, 'line', className);
  line.setAttribute('x1', String(x));
  line.setAttribute('x2', String(x));
  line.setAttribute('y1', '14');
  line.setAttribute('y2', String(height - 22));
  return [line, svgText(doc, `${className}-label`, labelX, 10, text)];
}

/** One call's chart from the view's geometry: zone band, closes, data-day close, today's price, entry and exit. */
function chartNode(doc, chart) {
  const svg = svgNode(doc, 'svg', 'call-chart');
  svg.setAttribute('viewBox', `0 0 ${chart.width} ${chart.height}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', chart.label);
  const zone = svgNode(doc, 'rect', `chart-zone chart-zone-${chart.zone.side}`);
  zone.setAttribute('x', String(chart.zone.x));
  zone.setAttribute('y', String(chart.zone.y));
  zone.setAttribute('width', String(chart.zone.width));
  zone.setAttribute('height', String(Math.max(1, chart.zone.height)));
  const closes = svgNode(doc, 'polyline', 'chart-close');
  closes.setAttribute('points', chart.closes);
  svg.append(zone, closes, svgText(doc, 'chart-text', chart.zoneHigh.x, chart.zoneHigh.y + 4, chart.zoneHigh.text),
    svgText(doc, 'chart-text', chart.zoneLow.x, chart.zoneLow.y + 4, chart.zoneLow.text));
  if (chart.last !== null) {
    const last = svgNode(doc, 'circle', 'chart-last');
    last.setAttribute('cx', String(chart.last.x));
    last.setAttribute('cy', String(chart.last.y));
    last.setAttribute('r', '3');
    svg.append(last);
  }
  // The entry label sits left of its line and the exit label right of its, so the two never overlap.
  if (chart.entry !== null) svg.append(...svgMarker(doc, 'chart-entry', chart.entry.x, chart.height, chart.entry.text, chart.entry.x - 4));
  svg.append(...svgMarker(doc, 'chart-exit', chart.exit.x, chart.height, chart.exit.text, chart.exit.x + 4));
  if (chart.now !== null) {
    const now = svgNode(doc, 'circle', 'chart-now');
    now.setAttribute('cx', String(chart.now.x));
    now.setAttribute('cy', String(chart.now.y));
    now.setAttribute('r', '5');
    svg.append(now);
  }
  svg.append(svgText(doc, 'chart-text', chart.axis.first.x, chart.axis.y, chart.axis.first.text));
  if (chart.axis.data !== null) svg.append(svgText(doc, 'chart-text chart-text-end', chart.axis.data.x, chart.axis.y, chart.axis.data.text));
  return svg;
}

/** A watchlist sparkline from the view's points (SVG user units), stretched to its box and labelled for screen readers. */
function sparkNode(doc, spark) {
  const svg = svgNode(doc, 'svg', 'spark');
  svg.setAttribute('viewBox', `0 0 ${spark.width} ${spark.height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', spark.label);
  const line = svgNode(doc, 'polyline', 'spark-line');
  line.setAttribute('points', spark.points);
  svg.append(line);
  return svg;
}

/**
 * The watchlist beside the chart: each sealed call's stock, a group per side in rank order, as a button (its
 * data-symbol is what ui/live-main.js follows) with its last close and a sparkline of its last 20 closes. Closes
 * change once a day, so the same seal's list stays in place and keeps focus. A seal with no calls reads one line;
 * hidden without a seal.
 * @param {Document} doc
 * @param {object | null} calls the view's calls
 */
export function renderWatchlist(doc, calls) {
  const box = doc.getElementById('watchlist');
  if (calls === null) {
    box.hidden = true;
    box.replaceChildren();
    box.dataset.key = '';
    return;
  }
  const key = [calls.meta, ...calls.groups.flatMap((g) => g.rows.map((r) => r.symbol))].join(',');
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.hidden = false;
  if (calls.empty !== null) {
    box.replaceChildren(el(doc, 'p', 'watch-none', calls.empty));
    return;
  }
  const groups = calls.groups.map((group) => {
    const list = el(doc, 'ol', 'watch-list');
    list.append(...group.rows.map((row) => {
      const pick = el(doc, 'button', 'watch-pick', row.symbol);
      pick.type = 'button';
      pick.dataset.symbol = row.symbol;
      const item = el(doc, 'li', 'watch-row');
      item.append(pick, ...(row.spark === null ? [] : [el(doc, 'span', 'watch-close', row.spark.close), sparkNode(doc, row.spark)]));
      return item;
    }));
    const node = el(doc, 'div', 'watch-group');
    node.append(el(doc, 'h3', 'watch-side', group.title), list);
    return node;
  });
  box.replaceChildren(el(doc, 'h2', 'watch-title', LIVE_COPY.watchlist.title), el(doc, 'p', 'item-note', LIVE_COPY.watchlist.note), ...groups);
}

/** Calls whose cards can be updated in place: the same stocks, seal and chart scales, and the same rows with a price dot. */
function callsKey(calls) {
  return [calls.meta, ...calls.groups.flatMap((g) => g.rows.map((r) => `${r.symbol}|${r.chart.scale}|${r.chart.now === null ? 0 : 1}`))].join(',');
}

/**
 * The sealed calls: a group per side, each card the rank, a button naming the stock (its data-symbol is
 * what ui/live-main.js follows), today's price, the paper plan, the reason and the chart. When the same
 * calls are shown again only the prices and dots move, so focus and a click in progress survive each
 * payload. Hidden without calls.
 * @param {Document} doc
 * @param {object | null} calls the view's calls
 */
export function renderCalls(doc, calls) {
  const box = doc.getElementById('calls');
  if (calls === null) {
    box.hidden = true;
    box.replaceChildren();
    box.dataset.key = '';
    return;
  }
  const rows = calls.groups.flatMap((g) => g.rows);
  const key = callsKey(calls);
  if (box.dataset.key === key) {
    box.querySelectorAll('.call-now').forEach((node, i) => { node.textContent = rows[i].now; });
    const dots = rows.filter((r) => r.chart.now !== null);
    box.querySelectorAll('.chart-now').forEach((dot, i) => {
      dot.setAttribute('cx', String(dots[i].chart.now.x));
      dot.setAttribute('cy', String(dots[i].chart.now.y));
    });
    return;
  }
  const groups = calls.groups.map((group) => {
    const list = el(doc, 'ol', 'call-list');
    list.append(...group.rows.map((row) => {
      const pickButton = el(doc, 'button', 'call-pick', row.symbol);
      pickButton.type = 'button';
      pickButton.dataset.symbol = row.symbol;
      const head = el(doc, 'div', 'call-head');
      head.append(el(doc, 'span', 'call-rank', row.rank), pickButton, el(doc, 'span', 'call-now', row.now));
      const item = el(doc, 'li', 'call-row');
      item.append(head, el(doc, 'p', 'call-plan', row.plan), el(doc, 'p', 'call-line', row.why), chartNode(doc, row.chart));
      return item;
    }));
    const node = el(doc, 'div', 'call-group');
    node.append(el(doc, 'h3', 'call-side', group.title), list);
    return node;
  });
  box.replaceChildren(el(doc, 'h2', 'calls-title', calls.title), el(doc, 'p', 'calls-meta', calls.meta), el(doc, 'p', 'item-note', calls.note), ...groups);
  box.dataset.key = key;
  box.hidden = false;
}

/**
 * The Strategies section: the frozen rule set's constants, a group per rule, each constant a name and its value.
 * @param {Document} doc
 * @param {{ title: string, meta: string, groups: { title: string, rows: string[][] }[] }} view from buildStrategiesView()
 */
export function renderStrategies(doc, view) {
  const groups = view.groups.map((group) => {
    const list = el(doc, 'dl', 'strategy-list');
    for (const [name, value] of group.rows) list.append(el(doc, 'dt', '', name), el(doc, 'dd', '', value));
    const node = el(doc, 'div', 'call-group');
    node.append(el(doc, 'h3', 'call-side', group.title), list);
    return node;
  });
  doc.getElementById('strategies').replaceChildren(el(doc, 'h2', 'calls-title', view.title), el(doc, 'p', 'calls-meta', view.meta), ...groups);
}

// ---------------------------------------------------------------- stock

function checkNodes(doc, lines) {
  return (lines ?? []).map((line) => el(doc, 'p', 'check-line', line));
}

function nowNode(doc, now) {
  const box = el(doc, 'div', 'live-now-block');
  const p = el(doc, 'p', 'detail-now live-now');
  p.append(el(doc, 'span', 'now-label', now.label));
  if (now.price !== null) p.append(doc.createTextNode(' '), el(doc, 'span', 'now-price', now.price));
  if (now.time) p.append(doc.createTextNode(' '), el(doc, 'span', 'now-time', now.time));
  // A state that repeats the status chip is shown once, in the chip.
  if (now.state && now.state !== now.status) p.append(doc.createTextNode(' '), el(doc, 'span', 'now-state', now.state));
  appendStatus(doc, p, now.status, now.staleHint);
  box.append(p, ...checkNodes(doc, now.checks));
  return box;
}

function table(doc, className, heads, rows) {
  const wrap = el(doc, 'div', className);
  const t = el(doc, 'table');
  const thead = el(doc, 'thead');
  const headRow = el(doc, 'tr');
  for (const h of heads) {
    const th = el(doc, 'th', h.num ? 'num' : '', h.text);
    th.scope = 'col';
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = el(doc, 'tbody');
  for (const r of rows) tbody.append(r);
  t.append(thead, tbody);
  wrap.append(t);
  return wrap;
}

function ordersBody(doc, section) {
  const box = el(doc, 'div', 'book');
  const head = el(doc, 'div', 'item-head');
  const line = el(doc, 'p', 'book-line', section.line);
  head.append(line);
  const status = el(doc, 'p', 'book-status');
  status.append(...statusNodes(doc, section.status, section.staleHint));
  head.append(status);
  box.append(head);
  for (const side of section.sides) {
    const block = el(doc, 'div', 'book-side');
    block.append(el(doc, 'p', 'book-side-title', side.title));
    if (side.state) block.append(el(doc, 'p', 'item-note', side.state));
    if (side.rows.length === 0) {
      if (side.line) block.append(el(doc, 'p', 'item-line', side.line));
    } else {
      const rows = side.rows.map((r) => {
        const tr = el(doc, 'tr', r.primary ? 'is-primary' : '');
        tr.append(el(doc, 'td', '', r.price), el(doc, 'td', 'num', r.quantity));
        if (section.orderCounts) tr.append(el(doc, 'td', 'num', r.orders));
        tr.append(el(doc, 'td', '', r.marker));
        return tr;
      });
      block.append(table(doc, 'book-table', [
        { text: COPY.tableHeads.price }, { text: COPY.tableHeads.quantity, num: true },
        ...(section.orderCounts ? [{ text: COPY.tableHeads.orders, num: true }] : []), { text: COPY.tableHeads.marker },
      ], rows));
    }
    box.append(block);
  }
  return box;
}

function itemNode(doc, item) {
  const box = el(doc, 'div', 'item');
  const head = el(doc, 'div', 'item-head');
  const left = el(doc, 'p', 'item-label', item.label);
  if (item.marker) left.append(doc.createTextNode(` · ${item.marker}`));
  head.append(left);
  if (item.status) {
    const status = el(doc, 'p', 'item-status');
    status.append(...statusNodes(doc, item.status, item.staleHint));
    head.append(status);
  }
  box.append(head);
  for (const key of ['price', 'quantity', 'line', 'covered', 'allocation', 'corrections']) {
    if (item[key]) box.append(el(doc, 'p', key === 'price' ? 'item-price' : key === 'line' ? 'item-line' : 'item-note', item[key]));
  }
  for (const older of item.earlier ?? []) {
    const p = el(doc, 'p', 'item-note', older.text);
    appendStatus(doc, p, older.status, older.staleHint);
    box.append(p);
  }
  // The lookup never sets a link: a source link is shown as its text.
  if (item.link) box.append(el(doc, 'p', 'item-note', item.link.text));
  return box;
}

function sectionNode(doc, section) {
  const node = el(doc, 'section', 'detail-section');
  node.dataset.section = section.key;
  node.append(el(doc, 'h3', 'detail-section-title', section.title));
  if (section.missing) {
    const missing = el(doc, 'p', 'missing', section.missing);
    if (section.status !== section.missing) appendStatus(doc, missing, section.status, section.staleHint);
    node.append(missing);
  }
  node.append(...checkNodes(doc, section.checks));
  if (section.sides) node.append(ordersBody(doc, section));
  for (const item of section.items ?? []) node.append(itemNode(doc, item));
  for (const line of section.lines ?? []) node.append(el(doc, 'p', '', line));
  if (section.history) node.append(historyBody(doc, section.history));
  return node;
}

function stockNodes(doc, stock, historyNode) {
  const head = el(doc, 'div', 'stock-head');
  head.append(el(doc, 'h2', 'stock-symbol', stock.symbol));
  return [
    head,
    nowNode(doc, stock.now),
    sectionNode(doc, stock.keyInfo),
    ...stock.sections.map((section) => sectionNode(doc, section)),
    historyNode,
    sectionNode(doc, stock.chart),
    sectionNode(doc, stock.qualification),
  ];
}

function markLoaded(doc) {
  doc.getElementById('page').setAttribute('aria-busy', 'false');
}

/** Per stock area: the Past comparisons section on screen, with its stock and the text it shows. */
const shownHistory = new WeakMap();

/**
 * Fill the page from a buildLiveView() model. Re-rendered on every payload, so each
 * stale hint restarts its 3 s delay. Past comparisons is the one part with a control (its
 * summary): while the stock and the section's text stay the same, the section stays in
 * place, so keyboard focus, the open state and a screen reader's place survive each
 * payload. When the text changes, an open panel stays open and a focused summary is
 * focused again; a new lookup starts closed and takes no focus.
 * @param {Document} doc
 * @param {object} view
 */
export function renderLive(doc, view) {
  renderHeader(doc, view.header, view.notice);
  renderCoverage(doc, view.coverage);
  const box = doc.getElementById('stock');
  if (view.stock === null) {
    renderMessage(doc, view.message);
    return;
  }
  const sameStock = box.dataset.symbol === view.stock.symbol;
  const historyText = JSON.stringify(view.stock.history);
  const shown = sameStock ? shownHistory.get(box) : undefined;
  const kept = shown !== undefined && shown.text === historyText && shown.node.parentNode === box ? shown.node : null;
  const historyNode = kept ?? sectionNode(doc, view.stock.history);
  const nodes = stockNodes(doc, view.stock, historyNode);
  if (kept !== null) {
    // Replace everything around the kept section; moving it would drop its focus.
    for (const child of [...box.children]) if (child !== kept) child.remove();
    const at = nodes.indexOf(kept);
    kept.before(...nodes.slice(0, at));
    kept.after(...nodes.slice(at + 1));
  } else {
    const previous = box.querySelector('.history-more');
    const summary = previous === null ? null : previous.querySelector('summary');
    const keepOpen = sameStock && previous !== null && previous.open === true;
    const refocus = sameStock && summary !== null && doc.activeElement === summary;
    box.replaceChildren(...nodes);
    const more = historyNode.querySelector('.history-more');
    if (more !== null && keepOpen) more.open = true;
    const nextSummary = more === null ? null : more.querySelector('summary');
    if (nextSummary !== null && refocus) nextSummary.focus({ preventScroll: true });
  }
  box.dataset.symbol = view.stock.symbol;
  shownHistory.set(box, { text: historyText, node: historyNode });
  markLoaded(doc);
}

/**
 * Fill the search list with the watched symbols, as option values.
 * @param {Document} doc
 * @param {string[]} symbols
 */
export function renderUniverse(doc, symbols) {
  doc.getElementById('symbols').replaceChildren(...symbols.map((symbol) => {
    const option = doc.createElement('option');
    option.value = symbol;
    return option;
  }));
}

/**
 * Replace the stock area with one line of text (pick a ticker, or not in the watched list).
 * @param {Document} doc
 * @param {string} text
 */
export function renderMessage(doc, text) {
  const box = doc.getElementById('stock');
  box.replaceChildren(el(doc, 'p', 'stock-message', text));
  delete box.dataset.symbol;
  shownHistory.delete(box);
  markLoaded(doc);
}

/**
 * Say the local server stopped answering. The last stock stays on screen, and its Live
 * statuses show their stale hints.
 * @param {Document} doc
 */
export function renderServerLost(doc) {
  doc.getElementById('feed-status').replaceChildren(el(doc, 'p', 'feed-line feed-lost', LIVE_COPY.feed.serverLost));
  markLoaded(doc);
}

/**
 * Say the local server is not answering while the browser keeps retrying: only the Kite
 * stream line changes. The time and day lines and the last stock stay, its Live statuses
 * show their stale hints, and the next payload restores the line.
 * @param {Document} doc
 */
export function renderServerRetrying(doc) {
  const line = doc.getElementById('feed-status').querySelector('.feed-line');
  if (line === null) {
    renderServerLost(doc);
    return;
  }
  line.className = 'feed-line feed-lost';
  line.textContent = LIVE_COPY.feed.serverLost;
  markLoaded(doc);
}
