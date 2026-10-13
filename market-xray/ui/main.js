// Entry point for the slice 2 screen on synthetic fixtures. It builds the view model,
// renders it, and wires search, the phone focus buttons and the detail dialog. The
// detail's Past comparisons come from the synthetic history fixtures (slice 3). The
// screen time is the fixture time: nothing here reads the clock.
import { candidates, FIXTURE_AS_OF, FIXTURE_POLICY, FIXTURE_REGISTRY } from '../src/fixtures.js';
import { FIXTURE_HISTORY } from '../src/history-fixtures.js';
import { buildScreen, buildDetail } from './model.js';
import { renderScreen, renderDetail } from './render.js';
import { COPY } from './copy.js';

const doc = document;
// Every import above evaluated, including the fixtures; ui/boot.js checks this flag.
doc.documentElement.dataset.boot = 'started';
const env = Object.freeze({ asOf: FIXTURE_AS_OF, policy: FIXTURE_POLICY, registry: FIXTURE_REGISTRY });
const setups = Object.values(candidates);
const byId = new Map(setups.map((s) => [s.id, s]));

const page = doc.getElementById('page');
const searchInput = doc.getElementById('search-input');
const dialog = doc.getElementById('detail');
const detailInner = doc.getElementById('detail-inner');
let query = '';
let openerId = null;

function showError(error) {
  const box = doc.getElementById('load-error');
  box.textContent = COPY.buildError(error && error.code ? error.code : 'unexpected error');
  box.hidden = false;
  doc.getElementById('feed-status').textContent = COPY.notLoaded;
  page.setAttribute('aria-busy', 'false');
  console.error(error);
}

function render() {
  renderScreen(doc, buildScreen({ ...env, setups, query }));
}

function openDetail(setupId) {
  const setup = byId.get(setupId);
  if (setup === undefined) return;
  renderDetail(doc, detailInner, buildDetail(setup, { ...env, ...(FIXTURE_HISTORY[setup.instrument.symbol] ? { history: FIXTURE_HISTORY[setup.instrument.symbol] } : {}) }));
  openerId = setupId;
  dialog.showModal();
  detailInner.querySelector('[data-action="close-detail"]').focus();
}

function wire() {
  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    render();
  });

  page.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const open = target?.closest('.row-open');
    if (open) {
      openDetail(open.dataset.setupId);
      return;
    }
    const action = target?.closest('[data-action="clear-search"]');
    if (action) {
      searchInput.value = '';
      query = '';
      render();
      searchInput.focus();
      return;
    }
    const focus = target?.closest('[data-focus-value]');
    if (focus) {
      page.dataset.focus = focus.dataset.focusValue;
      for (const button of doc.querySelectorAll('[data-focus-value]')) {
        button.setAttribute('aria-pressed', String(button === focus));
      }
    }
  });

  dialog.addEventListener('click', (event) => {
    // A click on the backdrop lands on the dialog element itself.
    if (event.target === dialog || (event.target instanceof Element && event.target.closest('[data-action="close-detail"]'))) dialog.close();
  });
  dialog.addEventListener('close', () => {
    const opener = openerId === null ? null : doc.querySelector(`.row-open[data-setup-id="${CSS.escape(openerId)}"]`);
    if (opener) opener.focus();
    openerId = null;
  });
}

try {
  render();
  wire();
  searchInput.disabled = false;
  page.setAttribute('aria-busy', 'false');
} catch (error) {
  showError(error);
}
