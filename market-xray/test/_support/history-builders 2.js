// Builders for the slice 3 history tests: weekday sessions, synthetic daily bar
// tables with planted sessions, series, hand-built feature tables for the matcher,
// and the pending-code helper of decision D02. Independent of src/history-fixtures.js.
import { ERROR_CODES } from '../../src/errors.js';
import { makeInstrument } from '../../src/instrument.js';
import { dayDiff } from '../../src/time.js';
import { makeDailyBarSeries, barSeriesFingerprint } from '../../src/bars.js';
import { buildSessionCalendar } from '../../src/calendar.js';
import { makeComparisonDefinition, PROPOSED_COMPARISON } from '../../src/comparison-definition.js';
import { makePriceVolumeEvent, matchFeatures, eventId, directionOf, regimeOf } from '../../src/features.js';
import { addDays, divRoundHalfAway, toPlainData } from '../../src/exact.js';
import { POLICY as BASE_POLICY, instrumentInput } from './builders.js';

export { withDateGuard } from './date-guard.js';

/** The slice 1 test policy plus latestFinalBarDate. */
export const POLICY = Object.freeze({ ...BASE_POLICY, latestFinalBarDate: '2026-10-08' });

/** A rule with PROPOSED_COMPARISON's constants, frozen long before every test date. */
export const TEST_DEF = makeComparisonDefinition({ ...toPlainData(PROPOSED_COMPARISON), id: 'comparison-test', ruleVersion: 'test-hist-0', availableAt: '2024-01-01T00:00:00+05:30' });

/** TEST_DEF with a different rule version and any constants overridden. */
export function testDef(over = {}) {
  return makeComparisonDefinition({ ...toPlainData(TEST_DEF), ...over });
}

/** Weekdays from `from` to `to`, inclusive (05 Jan 1970 was a Monday). */
export function weekdaySessions(from, to) {
  const out = [];
  for (let day = from; day <= to; day = addDays(day, 1)) if (dayDiff('1970-01-05', day) % 7 < 5) out.push(day);
  return out;
}

/** n weekdays ending on `end` (or starting on `start`), without the dates in `skip`. */
export function sessionsOf(n, { start, end, skip = [] } = {}) {
  const out = [];
  if (end !== undefined) {
    for (let day = end; out.length < n; day = addDays(day, -1)) if (dayDiff('1970-01-05', day) % 7 < 5 && !skip.includes(day)) out.unshift(day);
  } else {
    for (let day = start ?? '2024-06-03'; out.length < n; day = addDays(day, 1)) if (dayDiff('1970-01-05', day) % 7 < 5 && !skip.includes(day)) out.push(day);
  }
  return out;
}

export const priceText = (paise) => `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
const next = (x) => (Math.imul(x, 1664525) + 1013904223) >>> 0;

/**
 * Daily rows over `sessions` (or n weekdays). noise 'random' uses the fixture generator:
 * (x % 241) − 120 basis points and volume base × (85 + x % 31) / 100. noise 'quiet'
 * alternates +20 and −20 basis points (always flat) at exactly `base` volume. A planted
 * day [sessionsBeforeEnd, returnBps, volumePct] replaces both.
 */
export function plantedTable(seed, n, planted = [], { start, end, skip, sessions, noise = 'random', base = 1000000, startPaise = 100000 } = {}) {
  const days = sessions ?? sessionsOf(n, { start, end, skip });
  const plan = new Map(planted.map(([before, bps, pct]) => [days.length - 1 - before, { bps, pct }]));
  let x = seed >>> 0;
  let close = startPaise;
  return days.map((day, i) => {
    x = next(x);
    let bps = noise === 'quiet' ? (i % 2 === 0 ? 20 : -20) : (x % 241) - 120;
    x = next(x);
    let volume = noise === 'quiet' ? base : Math.floor((base * (85 + (x % 31))) / 100);
    const p = plan.get(i);
    if (p) {
      bps = p.bps;
      volume = Math.floor((base * p.pct) / 100);
    }
    const open = close;
    close = i === 0 ? startPaise : Math.round((close * (10000 + bps)) / 10000);
    const spread = Math.max(1, Math.floor(close / 400));
    return { date: day, open: priceText(open), high: priceText(Math.max(open, close) + spread), low: priceText(Math.min(open, close) - spread),
      close: priceText(close), volume };
  });
}

/** An EQ instrument for `symbol` (observed provenance unless overridden). */
export function stockFor(symbol = 'HINDALCO', over = {}) {
  return makeInstrument(instrumentInput({ id: `inst-${symbol.toLowerCase()}`, symbol, ...over }));
}

/** The first instant at which the last row's bar is final. */
export const finalAfter = (lastDate) => `${addDays(lastDate, 1)}T08:00:00+05:30`;

/** A DailyBarSeries from rows of decimal text. */
export function seriesFrom({ symbol = 'HINDALCO', rows, availableAt, basis = 'source_adjusted', provenance = 'observed', excluded, instrument, id } = {}) {
  return makeDailyBarSeries({
    id: id ?? `bars-${symbol.toLowerCase()}`, instrument: instrument ?? stockFor(symbol, provenance === 'synthetic' ? { provenance: 'synthetic', sourceId: 'fixture' } : {}),
    interval: 'day', priceBasis: basis, bars: rows, availableAt: availableAt ?? finalAfter(rows[rows.length - 1].date), sourceId: 'test', provenance,
    ...(excluded ? { excluded } : {}),
  });
}

/**
 * A hand-built feature table for the matcher. `spec(i, date)` returns undefined for an
 * ordinary flat session, or { returnPpm (a multiple of 10), rv, status?, reasonCode?, trend? }.
 * Closes are 1000.00 to 1000.00 + returnPpm / 10 paise, sigma is 10,000 ppm (so z is
 * returnPpm / 100), and the baseline middles are 1,000 + 1,000 shares (so volume rv × 10
 * gives exactly rv). Returns { sessions, series, calendar, events, features, instrument }.
 */
export function featureTable({ n, start, end, spec = () => undefined, definition = PROPOSED_COMPARISON, symbol = 'HINDALCO' }) {
  const sessions = sessionsOf(n, { start, end });
  const series = seriesFrom({ symbol, rows: plantedTable(1, n, [], { sessions, noise: 'quiet' }) });
  const calendar = buildSessionCalendar([series], { asOf: series.availableAt, definition });
  const seriesFingerprint = barSeriesFingerprint(series);
  const events = sessions.map((day, i) => {
    const s = { returnPpm: 0, rv: 100, ...(spec(i, day) ?? {}) };
    const closePaise = 100000 + s.returnPpm / 10;
    const first = i === 0;
    let features;
    if (first || s.status === 'unavailable') {
      features = { status: 'unavailable', reasonCode: first ? 'prior_close_missing' : s.reasonCode ?? 'baseline_missing' };
    } else {
      const trend = s.trend === undefined || s.trend === null ? null
        : { returnPpm: s.trend === 'up' ? 10000 : s.trend === 'down' ? -10000 : 0, hundredths: s.trend === 'up' ? 100 : s.trend === 'down' ? -100 : 0, category: s.trend };
      features = {
        status: 'ok', returnPpm: s.returnPpm, direction: directionOf(s.returnPpm, definition), sigmaPpm: 10000, zHundredths: divRoundHalfAway(100 * s.returnPpm, 10000),
        baseline: { sessions: 20, from: sessions[Math.max(0, i - 20)], to: sessions[i - 1], lowerMiddle: 1000, upperMiddle: 1000 },
        rvHundredths: s.rv, volumeRegime: regimeOf(s.rv, definition), trend,
      };
    }
    return makePriceVolumeEvent({
      id: eventId({ instrument: series.instrument, sessionDate: day, ruleVersion: definition.ruleVersion, seriesFingerprint, calendarFingerprint: calendar.fingerprint }),
      instrument: series.instrument, sessionDate: day, sessionIndex: i, seriesFingerprint, calendarFingerprint: calendar.fingerprint, ruleVersion: definition.ruleVersion,
      observation: { close: priceText(closePaise), previousClose: first ? null : '1000.00', previousSessionDate: first ? null : sessions[i - 1],
        volume: { value: s.rv * 10, unit: 'shares', segment: 'EQ' } },
      features, availableAt: series.availableAt, sourceId: 'test', provenance: 'observed',
    });
  });
  return { sessions, series, calendar, events, features: matchFeatures(events), instrument: series.instrument };
}

function accepts(error, code, message) {
  if (error?.code === code) return true;
  // Decision D02: until INTEGRATE adds the history codes to ERROR_CODES, ContractError refuses them.
  if (!Object.hasOwn(ERROR_CODES, code) && error instanceof TypeError && error.message === `Unknown error code ${code}`) return true;
  throw new Error(`${message ?? 'expected error'}: wanted code ${code}, got ${error?.code ?? error}: ${error?.message}`);
}

/** Assert that fn throws a ContractError with `code`, or the pending-code TypeError while `code` is not yet in ERROR_CODES. */
export function expectContractCode(assert, fn, code, message) {
  assert.throws(fn, (error) => accepts(error, code, message));
}

export async function expectContractCodeAsync(assert, fn, code, message) {
  await assert.rejects(fn, (error) => accepts(error, code, message));
}
