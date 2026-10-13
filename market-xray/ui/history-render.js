// DOM for the Past comparisons panel. Every string arrives from comparisonView()
// (src/comparison-display.js) and is inserted with textContent; nothing here parses
// markup, sets links or starts timers, and the module imports nothing.

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = text;
  return node;
}

function summaryTable(doc, columns, rows) {
  const table = el(doc, 'table', 'history-table');
  const thead = el(doc, 'thead');
  const headRow = el(doc, 'tr');
  const corner = el(doc, 'th');
  corner.scope = 'col';
  headRow.append(corner);
  for (const column of columns) {
    const th = el(doc, 'th', 'num', column);
    th.scope = 'col';
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = el(doc, 'tbody');
  for (const row of rows) {
    const tr = el(doc, 'tr');
    const label = el(doc, 'th', '', row.label);
    label.scope = 'row';
    tr.append(label);
    for (const cell of row.cells) tr.append(el(doc, 'td', 'num', cell));
    tbody.append(tr);
  }
  table.append(thead, tbody);
  return table;
}

function list(doc, className, items) {
  const ul = el(doc, 'ul', className);
  for (const item of items) ul.append(el(doc, 'li', '', item));
  return ul;
}

/**
 * The body of the Past comparisons section.
 * @param {Document} doc
 * @param {object} view a comparisonView() result
 */
export function historyBody(doc, view) {
  const box = el(doc, 'div', 'history');
  const status = el(doc, 'p', 'history-status');
  status.append(el(doc, 'span', 'status', view.status));
  box.append(status);
  if (!view.available) {
    box.append(el(doc, 'p', 'missing', view.missing));
    return box;
  }
  for (const line of [view.reference, view.barNotFinal, view.excluded, view.searched, view.found]) {
    if (line) box.append(el(doc, 'p', 'item-note', line));
  }
  if (view.empty) box.append(el(doc, 'p', 'missing', view.empty));
  for (const table of view.tables) {
    box.append(el(doc, 'p', 'book-side-title', table.title), el(doc, 'p', 'item-note', table.note), summaryTable(doc, view.columns, table.rows));
  }
  box.append(el(doc, 'p', 'book-side-title', view.baseline.title));
  if (view.baseline.rows) box.append(summaryTable(doc, view.columns, view.baseline.rows));
  else box.append(el(doc, 'p', 'missing', view.baseline.missing));
  if (view.pending.length > 0) box.append(el(doc, 'p', 'book-side-title', view.pendingTitle), list(doc, 'history-list', view.pending));

  const more = el(doc, 'details', 'history-more');
  more.append(el(doc, 'summary', '', view.moreLabel));
  const examples = el(doc, 'ul', 'history-list');
  for (const example of view.examples) {
    const li = el(doc, 'li');
    li.append(el(doc, 'p', 'item-line', example.heading));
    for (const outcome of example.outcomes) li.append(el(doc, 'p', 'item-note', outcome));
    examples.append(li);
  }
  more.append(examples, list(doc, '', view.rules), el(doc, 'p', 'item-note', view.caveat));
  box.append(more);
  return box;
}
