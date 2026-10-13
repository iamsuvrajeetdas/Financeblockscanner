// DOM rendering for the slice 2 screen. Every string arrives from the view model
// (ui/model.js) or ui/copy.js and is inserted with textContent; nothing here parses
// HTML. Rendering holds no evidence rules: it only places what the model decided.
import { COPY } from './copy.js';
import { historyBody } from './history-render.js';

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = text;
  return node;
}

function statusChip(doc, text) {
  return el(doc, 'span', 'status', text);
}

// ---------------------------------------------------------------- screen

function nowNode(doc, now, className, withTime = false) {
  const p = el(doc, 'p', className);
  p.append(el(doc, 'span', 'now-label', now.label));
  if (now.price !== null) p.append(doc.createTextNode(' '), el(doc, 'span', 'now-price', now.price));
  if (withTime && now.time) p.append(doc.createTextNode(' '), el(doc, 'span', 'now-time', now.time));
  if (now.state) p.append(doc.createTextNode(' '), el(doc, 'span', 'now-state', now.state));
  return p;
}

function rowNode(doc, row, index) {
  const li = el(doc, 'li', 'row');
  li.dataset.setupId = row.id;
  // DOM ids come from side and position, never from data, so they are always valid idrefs.
  const base = `row-${row.direction}-${index}`;

  const top = el(doc, 'div', 'row-top');
  const heading = el(doc, 'h3', 'row-symbol');
  const open = el(doc, 'button', 'row-open', row.symbol);
  open.type = 'button';
  open.dataset.setupId = row.id;
  open.setAttribute('aria-haspopup', 'dialog');
  open.setAttribute('aria-describedby', `${base}-label ${base}-level ${base}-status`);
  heading.append(open);
  top.append(heading, nowNode(doc, row.now, 'row-now', true));

  const label = el(doc, 'p', 'row-label', row.primary.label);
  label.id = `${base}-label`;
  // The level's styling follows its liveness: an order-book observation, a chart estimate or a historical report.
  const level = el(doc, 'p', `row-level liveness-${row.primary.liveness}`, row.primary.level);
  level.id = `${base}-level`;
  const line = el(doc, 'p', 'row-line', row.primary.line);
  const status = el(doc, 'p', 'row-status');
  status.id = `${base}-status`;
  status.append(statusChip(doc, row.primary.status));

  li.append(top, label, level, line, status);
  if (row.chartOnly) li.append(el(doc, 'p', 'row-note', row.chartOnly));
  li.append(el(doc, 'p', 'row-volume', row.volume));
  return li;
}

/**
 * Fill the static page from a buildScreen() model.
 * @param {Document} doc
 * @param {object} screen
 */
export function renderScreen(doc, screen) {
  // The status line is a live region: touch it only when its words change, not on every search keystroke.
  const feed = doc.getElementById('feed-status');
  const feedText = [screen.header.mode, screen.header.when].filter(Boolean).join(' ');
  if (feed.textContent !== feedText) {
    feed.replaceChildren();
    if (screen.header.mode) feed.append(el(doc, 'span', 'mode', screen.header.mode), doc.createTextNode(' '));
    feed.append(doc.createTextNode(screen.header.when));
  }
  const notice = doc.getElementById('notice');
  if (notice.textContent !== screen.header.notice) notice.textContent = screen.header.notice;

  doc.getElementById('coverage-summary').textContent = screen.coverage.summary;
  const body = doc.getElementById('coverage-body');
  body.replaceChildren(...screen.coverage.lines.map((line) => el(doc, 'p', '', line)));
  body.append(el(doc, 'p', 'coverage-sources-title', screen.coverage.sourcesTitle));
  const sources = el(doc, 'ul', 'coverage-sources');
  for (const source of screen.coverage.sources) {
    const li = el(doc, 'li');
    li.append(el(doc, 'span', 'source-name', source.name), el(doc, 'span', 'source-state', source.state));
    sources.append(li);
  }
  body.append(sources);

  for (const side of screen.sides) {
    const heading = doc.getElementById(`side-${side.direction}-heading`);
    heading.querySelector('.side-count')?.remove();
    heading.append(el(doc, 'span', 'side-count', `· ${side.countText}`));
    doc.getElementById(`rows-${side.direction}`).replaceChildren(...side.rows.map((row, i) => rowNode(doc, row, i)));
    const note = doc.getElementById(`note-${side.direction}`);
    note.replaceChildren();
    if (side.note) {
      note.append(doc.createTextNode(side.note));
      if (side.action) {
        const button = el(doc, 'button', 'note-action', side.action.label);
        button.type = 'button';
        button.dataset.action = side.action.kind;
        note.append(button);
      }
    }
    note.hidden = !side.note;
  }

  doc.getElementById('sectors-text').textContent = screen.sectors;
}

// ---------------------------------------------------------------- detail

function itemHead(doc, label, status, marker) {
  const head = el(doc, 'div', 'item-head');
  const left = el(doc, 'p', 'item-label', label);
  if (marker) left.append(doc.createTextNode(` · ${marker}`));
  head.append(left);
  if (status) head.append(statusChip(doc, status));
  return head;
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
  head.append(el(doc, 'p', 'book-line', section.line), statusChip(doc, section.status));
  box.append(head);
  for (const side of section.sides) {
    const block = el(doc, 'div', 'book-side');
    const title = el(doc, 'p', 'book-side-title', side.title);
    block.append(title);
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

function linkNode(doc, link) {
  if (link.open && link.href) {
    const a = el(doc, 'a', '', link.text);
    a.href = link.href;
    a.rel = 'noopener noreferrer';
    a.target = '_blank';
    const p = el(doc, 'p', 'item-note');
    p.append(a);
    return p;
  }
  return el(doc, 'p', 'item-note', link.text);
}

function itemNode(doc, item) {
  const box = el(doc, 'div', 'item');
  box.append(itemHead(doc, item.label, item.status, item.marker));
  if (item.price) box.append(el(doc, 'p', 'item-price', item.price));
  if (item.quantity) box.append(el(doc, 'p', 'item-note', item.quantity));
  if (item.line) box.append(el(doc, 'p', 'item-line', item.line));
  if (item.covered) box.append(el(doc, 'p', 'item-note', item.covered));
  if (item.allocation) box.append(el(doc, 'p', 'item-note', item.allocation));
  if (item.corrections) box.append(el(doc, 'p', 'item-note', item.corrections));
  if (item.bins) {
    const rows = item.bins.map((bin) => {
      const tr = el(doc, 'tr');
      const range = el(doc, 'td', '', bin.range);
      const bar = el(doc, 'span', 'bar');
      bar.setAttribute('aria-hidden', 'true');
      const fill = el(doc, 'span', 'bar-fill');
      fill.style.width = `${bin.share}%`;
      bar.append(fill);
      range.append(bar);
      tr.append(range, el(doc, 'td', 'num', bin.quantity));
      return tr;
    });
    box.append(table(doc, 'bins', [{ text: COPY.tableHeads.range }, { text: COPY.tableHeads.quantity, num: true }], rows));
  }
  if (item.version && item.earlier && item.earlier.length > 0) box.append(el(doc, 'p', 'item-note', item.version));
  for (const older of item.earlier ?? []) {
    const p = el(doc, 'p', 'item-note', older.text);
    p.append(doc.createTextNode(' '), statusChip(doc, older.status));
    box.append(p);
  }
  if (item.link) box.append(linkNode(doc, item.link));
  return box;
}

function sectionNode(doc, section) {
  const node = el(doc, 'section', 'detail-section');
  node.dataset.section = section.key;
  node.append(el(doc, 'h3', 'detail-section-title', section.title));
  if (section.missing) {
    const missing = el(doc, 'p', 'missing', section.missing);
    if (section.status) missing.append(doc.createTextNode(' '), statusChip(doc, section.status));
    node.append(missing);
  }
  if (section.sides) node.append(ordersBody(doc, section));
  if (section.history) node.append(historyBody(doc, section.history));
  for (const item of section.items ?? []) node.append(itemNode(doc, item));
  for (const line of section.lines ?? []) node.append(el(doc, 'p', '', line));
  return node;
}

/**
 * Fill the dialog from a buildDetail() model.
 * @param {Document} doc
 * @param {HTMLElement} container
 * @param {object} detail
 */
export function renderDetail(doc, container, detail) {
  container.className = `detail-inner detail-${detail.direction}`;
  const head = el(doc, 'div', 'detail-head');
  const titles = el(doc, 'div');
  const title = el(doc, 'h2', 'detail-title', detail.symbol);
  title.id = 'detail-title';
  titles.append(title, el(doc, 'p', 'detail-direction', detail.directionText));
  const close = el(doc, 'button', 'detail-close', COPY.close);
  close.type = 'button';
  close.dataset.action = 'close-detail';
  head.append(titles, close);

  const parts = [head];
  if (detail.demo) {
    const demo = el(doc, 'p', 'detail-demo');
    demo.append(statusChip(doc, detail.demo));
    parts.push(demo);
  }
  parts.push(nowNode(doc, detail.now, 'detail-now', true));

  const primary = el(doc, 'div', 'detail-primary');
  primary.append(
    el(doc, 'p', 'detail-primary-tag', COPY.primaryTitle),
    el(doc, 'p', 'row-label', detail.primary.label),
    el(doc, 'p', `row-level liveness-${detail.primary.liveness}`, detail.primary.level),
    el(doc, 'p', 'row-line', detail.primary.line),
  );
  const status = el(doc, 'p');
  status.append(statusChip(doc, detail.primary.status));
  primary.append(status);
  parts.push(primary);

  const levels = el(doc, 'section', 'detail-section');
  levels.dataset.section = 'levels';
  levels.append(el(doc, 'h3', 'detail-section-title', COPY.sections.levels));
  const list = el(doc, 'ul', 'levels');
  for (const item of detail.levels) {
    const li = el(doc, 'li', `liveness-${item.liveness}${item.primary ? ' is-primary' : ''}`);
    li.append(el(doc, 'span', 'level-price', item.price), el(doc, 'span', 'level-what', item.what));
    list.append(li);
  }
  levels.append(list);
  parts.push(levels);

  for (const section of detail.sections) parts.push(sectionNode(doc, section));
  container.replaceChildren(...parts);
}
