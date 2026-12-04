// Trading sessions derived from final daily bars. No calendar source is connected,
// so a session is a date the bars show trading on: every bar date for one series,
// or, across a universe, a date at least half of the series covering it traded.
// A date a series lists as excluded (its close differed from the exchange close, or
// the source lacked the bar) still counts as traded: it is a gap in that series,
// never a missing session, so the next session has no previous close.
// Short special sessions are flagged from universe volume; only confirmed ones
// (seen in at least 20 series) are left out of baselines downstream.
import { ContractError } from './errors.js';
import { register } from './registry.js';
import { parseInstant } from './time.js';
import { instrumentKey } from './instrument.js';
import { usableBars, barFinalAt } from './bars.js';
import { asComparisonDefinition } from './comparison-definition.js';
import { fnvHex, readArgs, assertKind, medianOfInts, dateIndex } from './exact.js';

/** A short session is confirmed only when at least this many series have a volume ratio on it. */
export const SHORT_SESSION_MIN_SERIES = 20;

/**
 * Raw full-session volume ratio in hundredths for each bar that has `baselineSessions`
 * earlier bars: floor((400V + M2) / (2 M2)), M2 the sum of the two middle volumes.
 * Returns Map date -> ratio; bars whose M2 is 0 have none.
 */
function rawRatios(bars, baselineSessions) {
  const out = new Map();
  const lower = Math.floor((baselineSessions - 1) / 2);
  const upper = Math.floor(baselineSessions / 2);
  for (let i = baselineSessions; i < bars.length; i++) {
    const prior = bars.slice(i - baselineSessions, i).map((b) => b.volume).sort((a, b) => a - b);
    const m2 = prior[lower] + prior[upper];
    if (m2 <= 0) continue;
    const ratio = (400n * BigInt(bars[i].volume) + BigInt(m2)) / (2n * BigInt(m2));
    out.set(bars[i].date, Number(ratio));
  }
  return out;
}

/**
 * Build the session calendar from final daily bars.
 * @param {object[]} seriesList registered DailyBarSeries, one per stock
 * @param {{ asOf: string, definition: object }} ctx
 */
export function buildSessionCalendar(seriesList, ctx) {
  const where = 'buildSessionCalendar';
  const c = readArgs(where, ctx, ['asOf', 'definition']);
  const asOfMs = parseInstant(c.asOf, { kind: where, field: 'ctx.asOf' });
  const definition = asComparisonDefinition(c.definition, { kind: where, field: 'ctx.definition' });
  if (!Array.isArray(seriesList) || seriesList.length === 0) {
    throw new ContractError({ kind: where, field: 'seriesList', code: 'bad_type', problem: 'series must be a non-empty list', got: seriesList,
      expected: 'an array of DailyBarSeries', hint: 'Pass every series the calendar is built from.' });
  }
  const keys = new Set();
  const usable = seriesList.map((series, i) => {
    assertKind(series, 'DailyBarSeries', where, `seriesList[${i}]`);
    const key = instrumentKey(series.instrument);
    if (keys.has(key)) {
      throw new ContractError({ kind: where, field: `seriesList[${i}]`, code: 'series_mismatch', problem: 'two series are for the same stock', got: key,
        id: series.id, expected: 'one series per stock', hint: 'Pass only the current series of each stock.' });
    }
    keys.add(key);
    if (parseInstant(series.availableAt) > asOfMs) {
      throw new ContractError({ kind: where, field: `seriesList[${i}].availableAt`, code: 'not_known_at_asof', problem: 'the series was not yet available',
        id: series.id, got: series.availableAt, expected: `at or before ${c.asOf}`, hint: 'Build the calendar from series known at asOf.' });
    }
    return usableBars(series, asOfMs);
  });
  // Dates each series traded on as known at asOf: its final bars plus its final excluded
  // dates. Excluded dates decide sessions only; they never become bars or volume ratios.
  const traded = seriesList.map((series, i) => {
    const dates = usable[i].map((b) => b.date);
    for (const e of series.excluded ?? []) if (barFinalAt(e.date, series.finality) <= asOfMs) dates.push(e.date);
    return dates.sort();
  });

  const basis = seriesList.length === 1 ? 'single_series' : 'universe';
  let sessions;
  if (basis === 'single_series') {
    sessions = traded[0];
  } else {
    const ranges = traded.map((dates) => (dates.length === 0 ? null : { first: dates[0], last: dates[dates.length - 1], dates: new Set(dates) }));
    const all = new Set();
    for (const dates of traded) for (const day of dates) all.add(day);
    sessions = [...all].sort().filter((day) => {
      let covering = 0;
      let present = 0;
      for (const r of ranges) {
        if (r === null || day < r.first || day > r.last) continue;
        covering += 1;
        if (r.dates.has(day)) present += 1;
      }
      return present * 2 >= covering;
    });
  }

  const isSession = new Set(sessions);
  const ratiosByDate = new Map();
  for (const bars of usable) {
    for (const [day, ratio] of rawRatios(bars, definition.volume.baselineSessions)) {
      if (!isSession.has(day)) continue;
      if (!ratiosByDate.has(day)) ratiosByDate.set(day, []);
      ratiosByDate.get(day).push(ratio);
    }
  }
  const shortSessions = [];
  for (const day of sessions) {
    const ratios = ratiosByDate.get(day);
    if (ratios === undefined) continue;
    if (medianOfInts(ratios) < definition.volume.shortSessionBelowHundredths) {
      shortSessions.push({ date: day, suspected: ratios.length < SHORT_SESSION_MIN_SERIES });
    }
  }
  const shortText = shortSessions.map((s) => `${s.date}:${s.suspected ? 's' : 'c'}`).join(',');
  const fingerprint = fnvHex(`${basis}|${seriesList.length}|${sessions.join(',')}|${shortText}`);
  return register({ kind: 'SessionCalendar', basis, sessions, shortSessions, seriesCount: seriesList.length, fingerprint, asOf: c.asOf });
}

/** The last session of the calendar, or null. */
export function latestBarSession(calendar) {
  assertKind(calendar, 'SessionCalendar', 'latestBarSession', 'calendar');
  return calendar.sessions.length === 0 ? null : calendar.sessions[calendar.sessions.length - 1];
}

const CONFIRMED = new WeakMap();

/** Calendar positions of confirmed short sessions (suspected ones are not excluded). */
export function confirmedShortIndexes(calendar) {
  assertKind(calendar, 'SessionCalendar', 'confirmedShortIndexes', 'calendar');
  let set = CONFIRMED.get(calendar);
  if (set === undefined) {
    const index = dateIndex(calendar.sessions);
    set = new Set(calendar.shortSessions.filter((s) => !s.suspected).map((s) => index.get(s.date)));
    CONFIRMED.set(calendar, set);
  }
  return set;
}
