// NSE session phases in IST, by date and instrument class, plus the day status
// observed from trading. The window timings are reported (NSE circulars as read in
// PROBE_1B.md and PLAN_SLICE4.md), not read from NSE, and stay proposed until they are
// checked in market hours. No holiday list is shipped: whether a date is a trading
// day comes from observed trades (classifyDay), so a holiday reads `unknown`, never
// Live or Market closed. This module never reads the clock: callers pass the instant.
import { ContractError } from './errors.js';
import { istDate, istInstant, IST_OFFSET_MS } from './time.js';
import { checkShape, oneOf, date, safeInt } from './validate.js';

/** The last instant with a readable IST date: 9999-12-31T23:59:59.999+05:30 (as in formatIstInstant). */
const MAX_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999) - IST_OFFSET_MS;

/** Every phase a book or quote can carry, in session order, then the two non-session values. */
export const SESSION_PHASES = Object.freeze(['pre_open', 'continuous', 'closing_auction', 'post_close', 'closed', 'unknown']);

/** Call-auction phases: a crossed or locked book is normal here, and a price change is indicative until a trade prints. */
export const AUCTION_PHASES = Object.freeze(['pre_open', 'closing_auction']);

/** Day statuses from classifyDay. */
export const DAY_STATUSES = Object.freeze(['session', 'closed', 'unknown']);

/** First day of the reported Closing Auction Session for stocks with derivatives. */
export const CAS_START_DATE = '2026-08-03';

/** First day of the reported pre-open session for equity futures. */
export const FUT_PRE_OPEN_START_DATE = '2025-12-08';

/** A day is a session when at least this many per mille of the watched stocks traded on it (500 = half). */
export const SESSION_TRADED_PERMILLE = 500;

const SEGMENTS = Object.freeze(['EQ', 'FUT']);

/** IST wall-clock window on a date, as half-open epoch milliseconds. */
function phaseWindow(onDate, phase, from, to) {
  return Object.freeze({ phase, start: istInstant(onDate, from[0], from[1]), end: istInstant(onDate, to[0], to[1]) });
}

/** Saturday or Sunday, from the calendar date alone (never the host time zone). */
function isWeekend(onDate) {
  const day = new Date(Date.UTC(Number(onDate.slice(0, 4)), Number(onDate.slice(5, 7)) - 1, Number(onDate.slice(8, 10)))).getUTCDay();
  return day === 0 || day === 6;
}

function readMarket(where, market) {
  checkShape(`${where}.market`, market, [], ['segment', 'casEligible']);
  const segment = oneOf(where, 'market.segment', market.segment, SEGMENTS);
  if (typeof market.casEligible !== 'boolean') {
    throw new ContractError({ kind: where, field: 'market.casEligible', code: 'bad_type', problem: 'casEligible is not a boolean', got: market.casEligible,
      expected: 'true or false', hint: 'Pass true for a stock with derivatives (closing auction from 3 Aug 2026), false otherwise.' });
  }
  return { segment, casEligible: market.casEligible };
}

function readMs(where, ms) {
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > MAX_MS) {
    throw new ContractError({ kind: where, field: 'ms', code: 'bad_timestamp', got: ms,
      problem: Number.isSafeInteger(ms) && ms > MAX_MS ? 'instant is after the year 9999' : 'instant is not a non-negative safe integer of milliseconds',
      expected: 'epoch milliseconds from 0 to 9999-12-31T23:59:59.999+05:30', hint: 'Pass the exchange time in epoch milliseconds, for example from parseInstant().' });
  }
  return ms;
}

function windowsFor(market, onDate) {
  if (isWeekend(onDate)) return { model: 'weekend', windows: [] };
  const afterCas = onDate >= CAS_START_DATE;
  if (market.segment === 'FUT') {
    const windows = [];
    if (onDate >= FUT_PRE_OPEN_START_DATE) windows.push(phaseWindow(onDate, 'pre_open', [9, 0], [9, 15]));
    windows.push(phaseWindow(onDate, 'continuous', [9, 15], afterCas ? [15, 40] : [15, 30]));
    return { model: 'nse-fut', windows };
  }
  if (afterCas && market.casEligible) {
    return {
      model: 'nse-eq-cas',
      windows: [
        phaseWindow(onDate, 'pre_open', [9, 0], [9, 15]),
        phaseWindow(onDate, 'continuous', [9, 15], [15, 15]),
        phaseWindow(onDate, 'closing_auction', [15, 15], [15, 35]),
        phaseWindow(onDate, 'post_close', [15, 50], [16, 0]),
      ],
    };
  }
  return {
    model: 'nse-eq-regular',
    windows: [
      phaseWindow(onDate, 'pre_open', [9, 0], [9, 15]),
      phaseWindow(onDate, 'continuous', [9, 15], [15, 30]),
      phaseWindow(onDate, 'post_close', afterCas ? [15, 50] : [15, 40], [16, 0]),
    ],
  };
}

/**
 * Reported NSE phase windows on an IST date: half-open [start, end) epoch milliseconds in ascending
 * order. Gaps between windows are closed. A Saturday or Sunday has no windows (model 'weekend').
 * @param {{ segment: 'EQ' | 'FUT', casEligible: boolean }} market
 * @param {string} onDate YYYY-MM-DD
 * @returns {{ model: string, windows: { phase: string, start: number, end: number }[] }}
 */
export function sessionWindows(market, onDate) {
  const m = readMarket('sessionWindows', market);
  date('sessionWindows', 'date', onDate);
  const { model, windows } = windowsFor(m, onDate);
  return Object.freeze({ model, windows: Object.freeze(windows) });
}

/**
 * The phase at an instant, given the day's observed status. A closed day is closed; an unknown
 * day is unknown; a session on a weekend (Muhurat) is an unmodelled special session and reads
 * unknown; otherwise the phase of the window containing `ms`, or closed between windows.
 * @param {{ segment: 'EQ' | 'FUT', casEligible: boolean }} market
 * @param {number} ms epoch milliseconds
 * @param {'session' | 'closed' | 'unknown'} dayStatus
 * @returns {{ phase: string, model: string }}
 */
export function sessionPhaseAt(market, ms, dayStatus) {
  const where = 'sessionPhaseAt';
  const m = readMarket(where, market);
  readMs(where, ms);
  oneOf(where, 'dayStatus', dayStatus, DAY_STATUSES);
  if (dayStatus === 'closed') return Object.freeze({ phase: 'closed', model: 'closed-day' });
  if (dayStatus === 'unknown') return Object.freeze({ phase: 'unknown', model: 'unknown-day' });
  const onDate = istDate(ms);
  if (isWeekend(onDate)) return Object.freeze({ phase: 'unknown', model: 'special-session' });
  const { model, windows } = windowsFor(m, onDate);
  const hit = windows.find((w) => w.start <= ms && ms < w.end);
  return Object.freeze({ phase: hit ? hit.phase : 'closed', model });
}

/**
 * Day status from observed trading. A date the caller knows is closed stays closed; a day on
 * which at least half the watched stocks traded is a session (a weekend one too: Muhurat);
 * a weekend without such trades is closed; a weekday without them is unknown.
 * @param {{ date: string, tradedCount: number, watchedCount: number, closedDates?: string[] }} input
 * @returns {'session' | 'closed' | 'unknown'}
 */
export function classifyDay(input) {
  const where = 'classifyDay';
  checkShape(where, input, ['date', 'tradedCount', 'watchedCount'], ['closedDates']);
  const onDate = date(where, 'date', input.date);
  const watched = safeInt(where, 'watchedCount', input.watchedCount, undefined, { min: 1 });
  const traded = safeInt(where, 'tradedCount', input.tradedCount, undefined, { min: 0 });
  if (traded > watched) {
    throw new ContractError({ kind: where, field: 'tradedCount', code: 'bad_quantity', problem: 'more stocks traded than are watched', got: traded,
      expected: `an integer from 0 to ${watched}`, hint: 'Count only watched stocks whose last trade falls on the date.' });
  }
  const closedDates = input.closedDates ?? [];
  if (!Array.isArray(closedDates)) {
    throw new ContractError({ kind: where, field: 'closedDates', code: 'bad_type', problem: 'closedDates is not a list', got: closedDates,
      expected: '["YYYY-MM-DD", ...]', hint: 'Pass a list of dates, or leave it out.' });
  }
  closedDates.forEach((d, i) => date(where, `closedDates[${i}]`, d));
  if (closedDates.includes(onDate)) return 'closed';
  if (traded * 1000 >= watched * SESSION_TRADED_PERMILLE) return 'session';
  if (isWeekend(onDate)) return 'closed';
  return 'unknown';
}
