// NSE equity price steps from the price slabs (eng review D6). NSE reviews a stock's tick once a
// month from its close on the month's last session; the new tick holds for the next month. The
// slabs live in the NSE rule set's constants, so a change to them is a new rule set. Checked
// against Kite's October 2026 lists: 213 of 213 universe stocks match (PROBE_1B.md, T1 and T5).
import { comparePrice, toPrice } from './price.js';

/** The tick of a close under the slabs: the first `ticks[i]` whose `slabsBelow[i]` is above the close, else the last tick. */
export function slabTick(close, { slabsBelow, ticks }) {
  const price = toPrice(close);
  const i = slabsBelow.findIndex((limit) => comparePrice(price, toPrice(limit)) < 0);
  return ticks[i === -1 ? ticks.length - 1 : i];
}

/**
 * A stock's month tick schedule from its bars, oldest first, repeated ticks merged: [{ from: 'YYYY-MM-01', tick }].
 * Month M takes the tick of the last close in month M − 1. A month after a month with no bar gets a null tick
 * (tick_unknown); the first month has no entry, so it reads tick_unknown too.
 * shortcut: the close is the stored one, so after a T6 back-adjustment an older month's slab uses the adjusted
 * close; store the traded close with the bar if a split ever moves a stock across a slab inside the zone window.
 */
export function slabTickSchedule(bars, slabs) {
  const lastClose = new Map();
  for (const b of bars) lastClose.set(b.date.slice(0, 7), b.close);
  const months = [...lastClose.keys()].sort();
  const schedule = [];
  for (let m = months[0]; m !== undefined && m <= months.at(-1); m = nextMonth(m)) {
    const close = lastClose.get(m);
    const tick = close === undefined ? null : slabTick(close, slabs);
    if (schedule.at(-1)?.tick !== tick || schedule.length === 0) schedule.push({ from: `${nextMonth(m)}-01`, tick });
  }
  return schedule;
}

function nextMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Each stock's slab schedule from its series: { symbol: [{ from, tick }] }. */
export function slabTicks(seriesBySymbol, slabs) {
  const out = {};
  for (const [symbol, series] of seriesBySymbol) out[symbol] = slabTickSchedule(series.bars, slabs);
  return out;
}
