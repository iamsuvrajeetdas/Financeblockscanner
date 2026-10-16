// The candle chart of the stock lookup, drawn by KLineChart 10.0.3 (ui/vendor/klinecharts.js,
// Apache-2.0), which ui/live.html loads as a classic script before the modules. The pure mappers
// turn the view's exact prices into the numbers the engine draws (here, at the edge), build weekly
// and monthly candles, and place the sealed zone and the paper entry and exit by session. renderChart
// keeps one chart and reloads it only when the stock, its bars, the seal or the period change, so
// drawings and the zoom survive each payload. Text goes in with textContent; no timer and no clock.
import { istInstant, dayDiff } from '../src/time.js';
import { LIVE_COPY } from './live-copy.js';

/** The toolbar's periods, as KLineChart periods. */
export const PERIODS = Object.freeze({ day: Object.freeze({ type: 'day', span: 1 }), week: Object.freeze({ type: 'week', span: 1 }), month: Object.freeze({ type: 'month', span: 1 }) });
// 05 Jan 1970 was a Monday, so weeks run Monday to Sunday.
const MONDAY = '1970-01-05';
const SEAL_GROUP = 'mx-seal';
const DRAW_GROUP = 'mx-drawings';
const ZONE_FILL = Object.freeze({ buying: 'rgba(154, 233, 179, 0.18)', selling: 'rgba(242, 160, 154, 0.18)' });

const num = (price) => price.minor / 10 ** price.scale;

/** The view's daily bars as KLineChart data: prices become numbers here, each candle at 00:00 IST of its session. */
export function candleData(bars) {
  return bars.map((b) => ({ timestamp: istInstant(b.date, 0, 0), date: b.date, open: num(b.open), high: num(b.high), low: num(b.low), close: num(b.close), volume: b.volume }));
}

/** A date's place on a period's axis: weekdays (a weekday stands for a session; no holiday list; a weekend takes Monday's), weeks or months. */
function ordinal(date, period) {
  if (period === 'month') return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  const days = dayDiff(MONDAY, date);
  return period === 'week' ? Math.floor(days / 7) : Math.floor(days / 7) * 5 + Math.min(days % 7, 5);
}

/**
 * Daily candles as weekly or monthly ones: the first session's open and time, the highest high, the lowest low,
 * the last close and the summed volume. Daily candles come back unchanged.
 */
export function aggregate(daily, period) {
  if (period === 'day') return daily;
  const out = [];
  for (const bar of daily) {
    const last = out.at(-1);
    if (last !== undefined && ordinal(last.date, period) === ordinal(bar.date, period)) {
      out[out.length - 1] = { ...last, high: Math.max(last.high, bar.high), low: Math.min(last.low, bar.low), close: bar.close, volume: last.volume + bar.volume };
    } else {
      out.push({ ...bar });
    }
  }
  return out;
}

/** The index of the candle holding a date (the first at or after it), or past the last candle, that index plus the sessions, weeks or months between. */
export function indexOfDate(data, date, period) {
  const at = data.findIndex((bar) => ordinal(bar.date, period) >= ordinal(date, period));
  return at !== -1 ? at : data.length - 1 + ordinal(date, period) - ordinal(data.at(-1).date, period);
}

/**
 * The seal's overlays for these candles: the zone as a box from its base session to the paper exit, and a
 * marker per paper entry or exit on its session (two on one candle share one, labelled with both).
 */
export function sealOverlays(candles, data, period) {
  if (data.length === 0) return [];
  const out = [];
  const z = candles.zone;
  if (z !== null) {
    out.push({ name: 'mxZone', extendData: z.side, points: [{ dataIndex: indexOfDate(data, z.from, period), value: num(z.high) }, { dataIndex: indexOfDate(data, z.to, period), value: num(z.low) }] });
  }
  const marks = new Map();
  for (const m of candles.marks) {
    const i = indexOfDate(data, m.date, period);
    marks.set(i, marks.has(i) ? { kind: 'both', text: `${marks.get(i).text} · ${m.text}` } : { kind: m.kind, text: m.text });
  }
  for (const [dataIndex, mark] of marks) out.push({ name: 'mxMark', extendData: mark, points: [{ dataIndex, value: data.at(-1).close }] });
  return out;
}

// The zone box covers its first and last candles whole, so a zone inside one weekly or monthly candle still shows.
const ZONE_OVERLAY = Object.freeze({
  name: 'mxZone', totalStep: 3, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: true,
  createPointFigures: ({ chart, coordinates: c, overlay }) => {
    if (c.length < 2) return [];
    const half = chart.getBarSpace().halfBar;
    return [{
      type: 'rect', ignoreEvent: true,
      attrs: { x: Math.min(c[0].x, c[1].x) - half, y: Math.min(c[0].y, c[1].y), width: Math.abs(c[1].x - c[0].x) + 2 * half, height: Math.abs(c[1].y - c[0].y) },
      styles: { style: 'fill', color: ZONE_FILL[overlay.extendData] ?? ZONE_FILL.buying },
    }];
  },
});

// A paper entry or exit: a dashed line down the pane, its label left of it at the top, the exit's a row below
// the entry's: marks sit past the last candle, where little room is left before the price axis.
const MARK_COLOR = Object.freeze({ entry: '#9AE9B3', exit: '#F2A09A', both: '#F0F2E8' });
const MARK_OVERLAY = Object.freeze({
  // No axis tag: past the last candle the engine would date it by calendar days, not sessions; the label holds the date.
  name: 'mxMark', totalStep: 2, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
  createPointFigures: ({ coordinates: c, bounding, overlay }) => {
    const { kind, text } = overlay.extendData;
    const color = MARK_COLOR[kind];
    return [
      { type: 'line', ignoreEvent: true, attrs: { coordinates: [{ x: c[0].x, y: 0 }, { x: c[0].x, y: bounding.height }] }, styles: { style: 'dashed', color, dashedValue: [4, 3] } },
      {
        type: 'text', ignoreEvent: true, attrs: { x: c[0].x - 4, y: kind === 'entry' ? 4 : 24, text, align: 'right', baseline: 'top' },
        styles: { color, backgroundColor: 'rgba(11, 17, 14, 0.8)', borderSize: 0, paddingLeft: 2, paddingRight: 2, paddingTop: 2, paddingBottom: 2, weight: 'bold' },
      },
    ];
  },
});

/** The one chart: its engine handle, the candles shown, their change key and the chosen period. */
const shown = { chart: null, candles: null, key: '', period: 'day' };

/** The data loader's getBars: the shown candles at the chosen period, then the seal's overlays redrawn on them. */
function reload(chart) {
  return ({ type, callback }) => {
    if (type !== 'init' || shown.candles === null) {
      callback([], false);
      return;
    }
    const data = aggregate(candleData(shown.candles.bars), shown.period);
    callback(data, false);
    chart.removeOverlay({ groupId: SEAL_GROUP });
    for (const overlay of sealOverlays(shown.candles, data, shown.period)) chart.createOverlay({ ...overlay, groupId: SEAL_GROUP, lock: true });
  };
}

/** A toolbar button; a short label keeps its letter as its name and spells itself out in its title. */
function toolButton(doc, text, title) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'chart-tool';
  button.textContent = text;
  if (title) button.setAttribute('title', title);
  return button;
}

/** The period buttons (one pressed) and the drawing tools; drawings join their own group, so Clear leaves the seal's marks. */
function buildToolbar(doc, chart) {
  const K = LIVE_COPY.chart;
  const bar = doc.getElementById('chart-toolbar');
  bar.setAttribute('aria-label', K.toolbar);
  const periods = Object.keys(PERIODS).map((period) => {
    const button = toolButton(doc, K.periods[period], K.periodNames[period]);
    button.dataset.period = period;
    button.setAttribute('aria-pressed', String(period === shown.period));
    return button;
  });
  const tools = Object.entries(K.tools).map(([tool, text]) => {
    const button = toolButton(doc, text, null);
    button.dataset.tool = tool;
    return button;
  });
  bar.replaceChildren(...periods, ...tools);
  bar.addEventListener('click', (event) => {
    const set = event.target && event.target.dataset ? event.target.dataset : {};
    if (set.period && set.period !== shown.period) {
      shown.period = set.period;
      for (const button of periods) button.setAttribute('aria-pressed', String(button.dataset.period === shown.period));
      chart.setPeriod(PERIODS[shown.period]);
    } else if (set.tool === 'clear') {
      chart.removeOverlay({ groupId: DRAW_GROUP });
    } else if (set.tool) {
      chart.createOverlay({ name: set.tool, groupId: DRAW_GROUP });
    }
  });
}

/**
 * Show the stock's candle chart, or hide its panel without one. The first call builds the chart: the IST time
 * axis, two-decimal prices, a volume pane of plain bars (no average lines), MACD and RSI panes, Bollinger bands
 * and an EMA on the candles, and the toolbar. Later calls reload it only when the candles' key changes; a new
 * stock also drops the old stock's drawings. Without the engine the panel says so and the text sections stay.
 * @param {Document} doc
 * @param {object | null} candles the view's stock.chart.candles
 */
export function renderChart(doc, candles) {
  const panel = doc.getElementById('chart-panel');
  if (candles === null || candles === undefined) {
    panel.hidden = true;
    return;
  }
  const wasHidden = panel.hidden;
  panel.hidden = false;
  const engine = globalThis.klinecharts;
  const note = doc.getElementById('chart-note');
  if (engine === undefined || engine === null || typeof engine.init !== 'function') {
    note.textContent = LIVE_COPY.chart.noEngine;
    return;
  }
  const key = JSON.stringify([candles.symbol, candles.bars.length, candles.bars[0], candles.bars.at(-1), candles.zone, candles.marks]);
  if (shown.chart === null) {
    const host = doc.getElementById('price-chart');
    const chart = engine.init(host, { locale: 'en-US', timezone: 'Asia/Kolkata', styles: 'dark' });
    // On a phone the always-on legends would cover the candles, so there they show only while touching.
    if (host.clientWidth < 600) chart.setStyles({ candle: { tooltip: { showRule: 'follow_cross' } }, indicator: { tooltip: { showRule: 'follow_cross' } } });
    engine.registerOverlay(ZONE_OVERLAY);
    engine.registerOverlay(MARK_OVERLAY);
    chart.createIndicator({ name: 'VOL', calcParams: [] });
    chart.createIndicator('MACD');
    chart.createIndicator('RSI');
    chart.createIndicator({ name: 'BOLL', paneId: 'candle_pane' }, true);
    chart.createIndicator({ name: 'EMA', paneId: 'candle_pane' }, true);
    // Each of setPeriod, setDataLoader, setSymbol and resetData loads once period, loader and symbol are all set.
    chart.setPeriod(PERIODS[shown.period]);
    chart.setDataLoader({ getBars: reload(chart) });
    shown.chart = chart;
    buildToolbar(doc, chart);
    note.textContent = LIVE_COPY.chart.credit;
  } else if (wasHidden) {
    shown.chart.resize();
  }
  if (key === shown.key) return;
  const newStock = shown.candles === null || shown.candles.symbol !== candles.symbol;
  shown.candles = candles;
  shown.key = key;
  doc.getElementById('price-chart').setAttribute('aria-label', candles.label);
  if (newStock) {
    shown.chart.removeOverlay({ groupId: DRAW_GROUP });
    shown.chart.setSymbol({ ticker: candles.symbol, pricePrecision: 2, volumePrecision: 0 });
  } else {
    shown.chart.resetData();
  }
}
