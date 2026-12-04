// The slice 5 scan (CALL_LEDGER_SPEC.md §3.1-3.2, rules zone-daily-1 and gates-daily-1).
// For the data day D, the calendar's latest full session, it returns at most five buying
// and five selling setups from final daily bars, and the first failing gate of every
// stock and side. Every input is read as of D, never as of a stock's latest bar
// (VERIFICATION A2), so a short session after D or a run after 08:00 changes nothing.
// Exact integers only: prices compare as BigInt at 8 decimals. The output is plain JSON
// for the seal; no record is built.
import { ContractError } from './errors.js';
import { parseInstant } from './time.js';
import { toPrice, formatPrice, formatPriceAt } from './price.js';
import { usableBars } from './bars.js';
import { confirmedShortIndexes } from './calendar.js';
import { baselineSessions, volumeRatioHundredths } from './features.js';
import { readArgs, dateIndex } from './exact.js';

const SIDES = Object.freeze({ buying: 'bullish', selling: 'bearish' });

/** A decimal price (text or a bar's Price) as a BigInt count of 10^-8 rupees. */
function at8(text) {
  const p = toPrice(text);
  return BigInt(p.minor) * 10n ** BigInt(8 - p.scale);
}

/** The sum of the two middle values (M2) of Numbers or of BigInts: twice the median, never halved. */
function middles(values) {
  const s = [...values].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  return s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)];
}

/** The tick in force on a date from a month schedule [{from, tick}], or null before it starts. */
function tickOn(schedule, date) {
  let tick = null;
  for (const entry of schedule ?? []) if (entry.from <= date) tick = entry.tick;
  return tick;
}

/** A price rounded outward (down, or up) to the tick grid, as text at the tick's scale. */
function onTick(text, tickText, up) {
  const t = at8(tickText);
  const v = at8(text);
  const n = up ? (v + t - 1n) / t : v / t;
  const scale = toPrice(tickText).scale;
  return formatPriceAt({ minor: Number((n * t) / 10n ** BigInt(8 - scale)), scale }, scale);
}

/** The data day D: the calendar's latest session that is not a confirmed short session, or null. */
export function dataDay(calendar) {
  const short = confirmedShortIndexes(calendar);
  for (let k = calendar.sessions.length - 1; k >= 0; k -= 1) if (!short.has(k)) return calendar.sessions[k];
  return null;
}

/**
 * Scan the data day.
 * @param {{ asOf: string, calendar: object, stocks: { symbol: string, series?: object, error?: boolean, corporateAction?: boolean }[],
 *   ticks: Record<string, { from: string, tick: string | null }[]>, constants: object }} args
 *   calendar: the SessionCalendar of the usable series at asOf; stocks: one per universe member, with its
 *   DailyBarSeries, none (no bars) or error (its bars failed their check), and corporateAction when a possible corporate
 *   action lies in its lookback window (src/corporate-actions.js unavailableOn); ticks: each symbol's month tick
 *   schedule from the saved instrument lists, where a null tick marks dates no list covers (tick_unknown);
 *   constants: RULE_SET.constants.
 * @returns {{ dataDate: string, coverage: { members: number, withBar: number }, buying: object[], selling: object[],
 *   reasons: Record<string, { buying: { reason: string, rank?: number }, selling: { reason: string, rank?: number } }> }}
 */
export function scanDay(args) {
  const a = readArgs('scanDay', args, ['asOf', 'calendar', 'stocks', 'ticks', 'constants']);
  const asOfMs = parseInstant(a.asOf, { kind: 'scanDay', field: 'ctx.asOf' });
  const short = confirmedShortIndexes(a.calendar);
  const sessions = a.calendar.sessions;
  const index = dateIndex(sessions);
  // A confirmed short session is never D, never a base and never counts toward a zone's life.
  const full = sessions.map((_, k) => k).filter((k) => !short.has(k));
  const D = dataDay(a.calendar);
  if (D === null) {
    throw new ContractError({ kind: 'scanDay', field: 'ctx.calendar', code: 'bad_type', problem: 'the calendar has no full session', got: sessions.length,
      expected: 'at least one full session', hint: 'Fetch daily bars first.' });
  }
  const pD = full.length - 1;
  const kD = full[pD];
  const z = a.constants['zone-daily-1'];
  const g = a.constants['gates-daily-1'];
  const reasons = {};
  const passed = { buying: [], selling: [] };
  let withBar = 0;
  const both = (reason) => ({ buying: { reason }, selling: { reason } });

  for (const { symbol, series, error, corporateAction } of a.stocks) {
    if (error) { reasons[symbol] = both('stock_error'); continue; }
    if (series === undefined) { reasons[symbol] = both('coverage'); continue; }
    try {
      const barAt = new Array(sessions.length).fill(null);
      for (const bar of usableBars(series, asOfMs)) if (index.has(bar.date)) barAt[index.get(bar.date)] = bar;
      // Coverage counts D's bar even when its close differs; G1 then refuses that stock.
      if (barAt[kD] !== null || (series.excluded ?? []).some((e) => e.date === D && e.reason === 'close_differs')) withBar += 1;
      if (corporateAction) { reasons[symbol] = both('corporate_action'); continue; }
      const m2Of = (k) => {
        const taken = baselineSessions(barAt, k, short, z.baselineSpanMax, z.baselineSessions);
        return taken === null ? null : { taken, m2: middles(taken.map((j) => barAt[j].volume)) };
      };
      const bar = barAt[kD];
      const base = bar === null ? null : m2Of(kD);
      // G1 coverage, G2 tradability, G3 unusual volume.
      if (base === null) { reasons[symbol] = both('coverage'); continue; }
      const traded = middles(base.taken.map((j) => at8(barAt[j].close) * BigInt(barAt[j].volume)));
      if (traded < 2n * BigInt(g.minMedianTradedValueRupees) * 10n ** 8n) { reasons[symbol] = both('illiquid'); continue; }
      if (200n * BigInt(bar.volume) < BigInt(g.unusualVolumePct) * BigInt(base.m2)) { reasons[symbol] = both('volume'); continue; }

      // G4: the most recent active zone of a direction, its tick resolved before it is chosen.
      const activeZone = (direction) => {
        for (let back = 1; back <= z.zoneLifeSessions && pD - back >= 0; back += 1) {
          const kB = full[pD - back];
          const b = barAt[kB];
          const baseB = b === null ? null : m2Of(kB);
          if (baseB === null || 200n * BigInt(b.volume) < BigInt(z.baseVolumePct) * BigInt(baseB.m2)) continue;
          const low = at8(b.low);
          const range = at8(b.high) - low;
          const position = BigInt(z.closeBandParts) * (at8(b.close) - low);
          if (range <= 0n) continue;
          if (direction === 'bullish' ? position < (BigInt(z.closeBandParts) - 1n) * range : position > range) continue;
          const tick = tickOn(a.ticks[symbol], sessions[kB]);
          if (tick === null) return 'tick_unknown';
          const zoneLow = onTick(direction === 'bullish' ? b.low : b.close, tick, false);
          const zoneHigh = onTick(direction === 'bullish' ? b.close : b.high, tick, true);
          let broken = false;
          for (let p = pD - back + 1; p <= pD; p += 1) {
            const c = barAt[full[p]];
            if (c !== null && (direction === 'bullish' ? at8(c.close) < at8(zoneLow) : at8(c.close) > at8(zoneHigh))) broken = true;
          }
          if (!broken) return { zoneLow, zoneHigh, baseDate: sessions[kB], zoneDay: back };
        }
        return 'no_zone';
      };

      const close = at8(bar.close);
      const sides = {};
      for (const [side, direction] of Object.entries(SIDES)) {
        const zone = activeZone(direction);
        if (typeof zone === 'string') { sides[side] = { reason: zone }; continue; }
        // G5: inside the zone, or within nearLevelPct beyond its trade-side edge.
        const near = side === 'buying'
          ? at8(zone.zoneLow) <= close && 100n * close <= BigInt(100 + g.nearLevelPct) * at8(zone.zoneHigh)
          : close <= at8(zone.zoneHigh) && 100n * close >= BigInt(100 - g.nearLevelPct) * at8(zone.zoneLow);
        sides[side] = near ? { zone } : { reason: 'not_near_level' };
      }
      // G6: a stock passing on both sides is excluded on both.
      if (sides.buying.zone && sides.selling.zone) { reasons[symbol] = both('conflicting_zones'); continue; }
      reasons[symbol] = {};
      for (const side of Object.keys(SIDES)) {
        if (sides[side].zone) passed[side].push({ symbol, volume: bar.volume, m2: base.m2, close: formatPrice(bar.close), zone: sides[side].zone });
        else reasons[symbol][side] = sides[side];
      }
    } catch (failure) {
      if (!(failure instanceof ContractError)) throw failure;
      reasons[symbol] = both('stock_error');
    }
  }

  // Rank: vol_a × M2_b against vol_b × M2_a in BigInt, higher first, ties by symbol code units.
  const lists = {};
  for (const side of Object.keys(SIDES)) {
    const ranked = passed[side].sort((x, y) => {
      const l = BigInt(x.volume) * BigInt(y.m2);
      const r = BigInt(y.volume) * BigInt(x.m2);
      return l > r ? -1 : l < r ? 1 : x.symbol < y.symbol ? -1 : x.symbol > y.symbol ? 1 : 0;
    });
    lists[side] = [];
    ranked.forEach((s, i) => {
      const rank = i + 1;
      const shortlisted = rank <= g.capPerSide;
      reasons[s.symbol][side] = { reason: shortlisted ? 'shortlisted' : 'outside_shortlist', rank };
      if (shortlisted) lists[side].push({ rank, symbol: s.symbol, ...s.zone, close: s.close, volumeRatioHundredths: volumeRatioHundredths(s.volume, s.m2) });
    });
  }
  return { dataDate: D, coverage: { members: a.stocks.length, withBar }, buying: lists.buying, selling: lists.selling, reasons };
}
