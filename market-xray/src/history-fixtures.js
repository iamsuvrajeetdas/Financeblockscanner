// SYNTHETIC DEMO HISTORY. Every daily bar here comes from a deterministic generator,
// never from the market: provenance "synthetic", sourceId "fixture". The planted
// sessions were tuned until each stock shows one history state at FIXTURE_AS_OF
// (PLAN_SLICE3.md): full, pending, partial with an insufficient baseline, none
// comparable, and unavailable. INFY has no entry, so it reads "not loaded".
import { FIXTURE_AS_OF, instruments } from './fixtures.js';
import { PROPOSED_COMPARISON, makeComparisonDefinition } from './comparison-definition.js';
import { makeDailyBarSeries } from './bars.js';
import { buildSessionCalendar } from './calendar.js';
import { compareHistory } from './comparison.js';
import { addDays, toPlainData } from './exact.js';
import { dayDiff } from './time.js';

/** PROPOSED_COMPARISON's constants under a fixture rule version frozen before FIXTURE_AS_OF. */
export const FIXTURE_COMPARISON = makeComparisonDefinition({
  ...toPlainData(PROPOSED_COMPARISON),
  id: 'comparison-fixture-hist-0',
  ruleVersion: 'fixture-hist-0',
  availableAt: '2026-10-09T08:00:00+05:30',
});

export const FIXTURE_HISTORY_POLICY = Object.freeze({
  maxDepthAgeMs: 60000, maxQuoteAgeMs: 60000, maxFuturesAgeMs: 93600000, maxVolumeContextAgeMs: 900000,
  latestSessionDate: '2026-10-08', latestFinalBarDate: '2026-10-08',
});

const FIRST_SESSION = '2024-06-03';
const LAST_SESSION = '2026-10-08';
const SERIES_AVAILABLE_AT = '2026-10-09T08:00:00+05:30';

/** Weekdays from `from` to `to`, inclusive. */
function weekdays(from, to) {
  const out = [];
  // 05 Jan 1970 was a Monday, so day 0-4 of each week is Monday to Friday.
  for (let day = from; day <= to; day = addDays(day, 1)) if (dayDiff('1970-01-05', day) % 7 < 5) out.push(day);
  return out;
}

const next = (x) => (Math.imul(x, 1664525) + 1013904223) >>> 0;
const priceText = (paise) => `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;

/**
 * Deterministic synthetic bars. An ordinary day moves (x % 241) − 120 basis points
 * with volume base × (85 + x % 31) / 100. A planted day [sessionsBeforeEnd, returnBps,
 * volumePct] replaces both; the generator still draws for it, so planting one day
 * never changes another. Closes are built backwards from `endPaise`, so the last
 * close sits near the demo quote of the same stock.
 */
function syntheticRows(sessions, { seed, endPaise, base, planted }) {
  const plan = new Map(planted.map(([before, bps, pct]) => [sessions.length - 1 - before, { bps, pct }]));
  let x = seed >>> 0;
  const days = sessions.map((day, i) => {
    x = next(x);
    let bps = (x % 241) - 120;
    x = next(x);
    let volume = Math.floor((base * (85 + (x % 31))) / 100);
    const p = plan.get(i);
    if (p) {
      bps = p.bps;
      volume = Math.floor((base * p.pct) / 100);
    }
    return { day, bps, volume };
  });
  const closes = new Array(days.length);
  closes[days.length - 1] = endPaise;
  for (let i = days.length - 1; i > 0; i--) closes[i - 1] = Math.round((closes[i] * 10000) / (10000 + days[i].bps));
  return days.map(({ day, volume }, i) => {
    const close = closes[i];
    const open = i === 0 ? close : closes[i - 1];
    const spread = Math.max(1, Math.floor(close / 400));
    const high = Math.max(open, close) + spread;
    const low = Math.max(1, Math.min(open, close) - spread);
    return { date: day, open: priceText(open), high: priceText(high), low: priceText(low), close: priceText(close), volume };
  });
}

const ALL_SESSIONS = weekdays(FIRST_SESSION, LAST_SESSION);
const every = (from, step, count, bps, pct) => Array.from({ length: count }, (_, k) => [from + k * step, bps, pct]);

/** One plan per symbol; sessionsBeforeEnd 0 is the reference session, 08 Oct 2026. */
const PLANS = Object.freeze({
  // Up on high volume; twelve matured matches, one pending, a sufficient baseline.
  HINDALCO: { seed: 1103, endPaise: 68400, base: 2400000, from: FIRST_SESSION, planted: [[0, 110, 280], [3, 100, 300], ...every(20, 30, 12, 100, 300)] },
  // Down on high volume; exactly three matured matches and one pending.
  TATASTEEL: { seed: 2207, endPaise: 16020, base: 31000000, from: FIRST_SESSION, planted: [[0, -110, 280], [2, -100, 300], ...every(40, 40, 3, -100, 300)] },
  // Listed from 03 Nov 2025: partial coverage of the two-year window and too short a baseline.
  HDFCBANK: { seed: 3301, endPaise: 169000, base: 9000000, from: '2025-11-03', planted: [[0, 110, 280], [30, 100, 300], [60, 100, 300]] },
  // A +9.00% session at 7× volume: nothing in two years compares.
  ITC: { seed: 4409, endPaise: 47800, base: 12000000, from: FIRST_SESSION, planted: [[0, 900, 700]] },
  // Only 15 sessions of bars: the reference has no 20-session volume baseline.
  JSWSTEEL: { seed: 5501, endPaise: 103000, base: 1500000, from: ALL_SESSIONS[ALL_SESSIONS.length - 15], planted: [] },
});

function buildSeries(symbol) {
  const plan = PLANS[symbol];
  const sessions = ALL_SESSIONS.filter((d) => d >= plan.from);
  return makeDailyBarSeries({
    id: `fx-bars-${symbol.toLowerCase()}`, instrument: instruments[symbol], interval: 'day', priceBasis: 'source_adjusted',
    bars: syntheticRows(sessions, plan), availableAt: SERIES_AVAILABLE_AT, sourceId: 'fixture', provenance: 'synthetic',
    adjustmentNote: 'synthetic demo bars (no adjustment)',
  });
}

/** The synthetic daily series behind the demo history. */
export const FIXTURE_HISTORY_SERIES = Object.freeze(Object.fromEntries(Object.keys(PLANS).map((symbol) => [symbol, buildSeries(symbol)])));

/** One universe calendar over every fixture series. */
export const FIXTURE_HISTORY_CALENDAR = buildSessionCalendar(Object.values(FIXTURE_HISTORY_SERIES), { asOf: FIXTURE_AS_OF, definition: FIXTURE_COMPARISON });

/** Demo history by symbol, as of FIXTURE_AS_OF. INFY has none. */
export const FIXTURE_HISTORY = Object.freeze(Object.fromEntries(Object.entries(FIXTURE_HISTORY_SERIES).map(([symbol, series]) => [symbol, compareHistory({
  series, calendar: FIXTURE_HISTORY_CALENDAR, definition: FIXTURE_COMPARISON, asOf: FIXTURE_AS_OF, policy: FIXTURE_HISTORY_POLICY,
})])));
