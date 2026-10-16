// The board (ui/board.html): the Setups tab and the Calls tab's one view, from data/board.json,
// which npm run calls writes. Every string comes from that
// file and is inserted with textContent; this module adds only the load error. A same-origin
// fetch, no timers and no clock: the board carries the time it was computed. The chosen tab and
// sheet live in the URL hash, so a reload after npm run calls stays on them.
const BOARD_URL = '../data/board.json';

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A block: its heading, a table when it has rows, its lines, then its inner blocks; a collapsed block opens on demand. */
function blockNode(doc, block) {
  const section = el(doc, block.collapsed ? 'details' : 'section', 'board-block');
  section.append(el(doc, block.collapsed ? 'summary' : 'h3', 'board-heading', block.heading));
  if (Array.isArray(block.rows)) {
    const head = el(doc, 'tr');
    for (const column of block.columns) {
      const th = el(doc, 'th', '', column);
      th.setAttribute('scope', 'col');
      head.append(th);
    }
    const thead = el(doc, 'thead');
    thead.append(head);
    const tbody = el(doc, 'tbody');
    for (const row of block.rows) {
      const tr = el(doc, 'tr');
      for (const cell of row) tr.append(el(doc, 'td', '', cell));
      tbody.append(tr);
    }
    const table = el(doc, 'table', 'board-table');
    table.append(thead, tbody);
    const scroll = el(doc, 'div', 'board-scroll');
    scroll.append(table);
    section.append(scroll);
  }
  for (const line of block.lines ?? []) section.append(el(doc, 'p', 'board-line', line));
  for (const inner of block.blocks ?? []) section.append(blockNode(doc, inner));
  return section;
}

/** A row of view buttons named by `key` ('tab' or 'sheet'); the chosen one is pressed. */
function buttonRow(doc, className, label, items, chosen, key) {
  const nav = el(doc, 'nav', className);
  nav.setAttribute('aria-label', label);
  for (const item of items) {
    const button = el(doc, 'button', 'board-button', item.title);
    button.setAttribute('type', 'button');
    button.dataset[key] = item.id;
    button.setAttribute('aria-pressed', String(item.id === chosen));
    nav.append(button);
  }
  return nav;
}

/** The view for a tab and sheet id: an unknown or missing id falls back to the first. */
export function boardView(board, { tab, sheet } = {}) {
  const t = board.tabs.find((x) => x.id === tab) ?? board.tabs[0];
  const s = t.sheets.find((x) => x.id === sheet) ?? t.sheets[0];
  return { tab: t.id, sheet: s.id };
}

/** Render the status, the notice and the chosen tab and sheet. */
export function renderBoard(doc, { status, notice, panel }, board, view) {
  status.textContent = board.status;
  notice.textContent = board.notice;
  const tab = board.tabs.find((t) => t.id === view.tab);
  const sheet = tab.sheets.find((s) => s.id === view.sheet);
  const nodes = [buttonRow(doc, 'board-tabs', 'Board', board.tabs, tab.id, 'tab')];
  if (tab.sheets.length > 1) nodes.push(buttonRow(doc, 'board-sheets', tab.title, tab.sheets, sheet.id, 'sheet'));
  const body = el(doc, 'div', 'board-sheet');
  for (const block of sheet.blocks) body.append(blockNode(doc, block));
  panel.replaceChildren(...nodes, body);
}

if (typeof document !== 'undefined') {
  const doc = document;
  const parts = { status: doc.getElementById('status'), notice: doc.getElementById('notice'), panel: doc.getElementById('panel') };
  const page = doc.getElementById('page');
  const errorBox = doc.getElementById('load-error');
  fetch(BOARD_URL, { cache: 'no-store', credentials: 'same-origin' }).then((response) => {
    if (!response.ok) throw new Error(`data/board.json answered ${response.status}`);
    return response.json();
  }).then((board) => {
    const [tab, sheet] = location.hash.slice(1).split('/');
    let view = boardView(board, { tab, sheet });
    const show = () => {
      renderBoard(doc, parts, board, view);
      history.replaceState(null, '', `#${view.tab}/${view.sheet}`);
    };
    parts.panel.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (button === null || !parts.panel.contains(button)) return;
      const key = button.dataset.tab === undefined ? 'sheet' : 'tab';
      view = key === 'tab' ? boardView(board, { tab: button.dataset.tab }) : boardView(board, { tab: view.tab, sheet: button.dataset.sheet });
      show();
      // The buttons are rebuilt, so focus moves to the new pressed button of the same row.
      for (const again of parts.panel.querySelectorAll('button')) if (again.dataset[key] === view[key]) again.focus();
    });
    show();
  }).catch((error) => {
    errorBox.textContent = `The board did not load (${error.message}). Run npm run calls -- --store supabase, then reload.`;
    errorBox.hidden = false;
    parts.status.textContent = 'Board not loaded';
  }).finally(() => page.setAttribute('aria-busy', 'false'));
}
