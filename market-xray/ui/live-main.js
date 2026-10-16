// Entry point for the slice 4 stock lookup. It loads the watched list from the local
// live server, and for the chosen stock follows the server's event stream, rebuilding
// and re-rendering the view from each payload. Same-origin requests only; no fixtures,
// no timers and no clock: the server's payload carries the time shown.
import { buildLiveView, buildUniverseView, buildStrategiesView, readLivePayload, normalizeSymbol } from './live-model.js';
import {
  renderLive, renderUniverse, renderHeader, renderMessage, renderServerLost, renderServerRetrying, renderCalls, renderWatchlist, renderStrategies,
} from './live-render.js';
import { renderChart } from './live-chart.js';
import { LIVE_COPY } from './live-copy.js';

const doc = document;
// Every import above evaluated; ui/live-boot.js checks this flag.
doc.documentElement.dataset.boot = 'started';
renderStrategies(doc, buildStrategiesView());

const UNIVERSE_URL = '/api/universe';
const EVENTS_URL = '/api/events?symbol=';

const page = doc.getElementById('page');
const input = doc.getElementById('search-input');
const button = doc.getElementById('show-button');
const errorBox = doc.getElementById('load-error');
let watched = new Set();
let source = null;

/** An HTTP failure from the local server, named by its status. */
class ServerError extends Error {
  constructor(status) {
    super(`local server answered ${status}`);
    this.code = `http_${status}`;
  }
}

function codeOf(error) {
  if (error && typeof error.code === 'string') return error.code;
  if (error instanceof SyntaxError) return 'bad_type';
  return 'unexpected error';
}

function showError(error) {
  errorBox.textContent = LIVE_COPY.buildError(codeOf(error));
  errorBox.hidden = false;
  page.setAttribute('aria-busy', 'false');
  console.error(error);
}

function clearError() {
  if (errorBox.hidden) return;
  errorBox.hidden = true;
  errorBox.textContent = '';
}

function closeStream() {
  if (source === null) return;
  source.close();
  source = null;
}

function follow(symbol) {
  closeStream();
  const stream = new EventSource(EVENTS_URL + encodeURIComponent(symbol));
  stream.addEventListener('stock', (event) => {
    if (source !== stream) return;
    try {
      const view = buildLiveView(readLivePayload(JSON.parse(event.data)));
      renderLive(doc, view);
      renderCalls(doc, view.calls);
      renderWatchlist(doc, view.calls);
      renderChart(doc, view.stock === null ? null : view.stock.chart.candles);
      clearError();
    } catch (error) {
      showError(error);
    }
  });
  stream.addEventListener('error', () => {
    if (source !== stream) return;
    // Closed: the browser gave up on the stream. Connecting: it lost the server and is
    // retrying, so the stream line says so while the last stock stays with its stale hints;
    // the next payload restores the line.
    if (stream.readyState === EventSource.CLOSED) renderServerLost(doc);
    else if (stream.readyState === EventSource.CONNECTING) renderServerRetrying(doc);
  });
  source = stream;
}

function show() {
  const symbol = normalizeSymbol(input.value);
  if (symbol === '') return;
  if (!watched.has(symbol)) {
    closeStream();
    clearError();
    renderMessage(doc, LIVE_COPY.notWatched(symbol));
    renderChart(doc, null);
    return;
  }
  follow(symbol);
}

input.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  show();
});
button.addEventListener('click', show);
// A sealed call's button, on its card or in the watchlist, opens that stock, as if its ticker were typed.
const openPicked = (event) => {
  const symbol = event.target && event.target.dataset ? event.target.dataset.symbol : undefined;
  if (!symbol) return;
  input.value = symbol;
  show();
};
doc.getElementById('calls').addEventListener('click', openPicked);
doc.getElementById('watchlist').addEventListener('click', openPicked);

let reached = false;
fetch(UNIVERSE_URL)
  .then((response) => {
    reached = true;
    if (!response.ok) throw new ServerError(response.status);
    return response.json();
  })
  .then((json) => {
    const universe = buildUniverseView(json);
    watched = new Set(universe.symbols);
    renderUniverse(doc, universe.symbols);
    renderHeader(doc, universe.header, universe.notice);
    renderCalls(doc, universe.calls);
    renderWatchlist(doc, universe.calls);
    renderMessage(doc, LIVE_COPY.pick);
    input.disabled = false;
    button.disabled = false;
  })
  .catch((error) => {
    if (reached) showError(error);
    else renderServerLost(doc);
  });
