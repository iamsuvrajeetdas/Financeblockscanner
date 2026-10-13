// Slice 3: sessions derived from final daily bars (CAL).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSessionCalendar, latestBarSession, confirmedShortIndexes, SHORT_SESSION_MIN_SERIES } from '../src/calendar.js';
import { usableBars } from '../src/bars.js';
import { buildPriceVolumeEvents } from '../src/features.js';
import { countComparable, compareHistory } from '../src/comparison.js';
import { isRegistered } from '../src/registry.js';
import { importGraph } from './_support/imports.js';
import { expectCode } from './_support/date-guard.js';
import { TEST_DEF, sessionsOf, plantedTable, seriesFrom, finalAfter, expectContractCode } from './_support/history-builders.js';

const quiet = (sessions, over = {}) => plantedTable(7, sessions.length, [], { sessions, noise: 'quiet', ...over });

test('CAL-1 a single series makes every final bar date a session, a Saturday included', () => {
  const sessions = [...sessionsOf(25, { end: '2026-10-09' }), '2026-10-10'];
  const series = seriesFrom({ rows: quiet(sessions) });
  const calendar = buildSessionCalendar([series], { asOf: '2026-10-11T09:00:00+05:30', definition: TEST_DEF });
  assert.ok(isRegistered(calendar));
  assert.equal(calendar.kind, 'SessionCalendar');
  assert.equal(calendar.basis, 'single_series');
  assert.equal(calendar.seriesCount, 1);
  assert.deepEqual(calendar.sessions, sessions);
  assert.ok(calendar.sessions.includes('2026-10-10'), 'a Saturday with a bar is a session');
  assert.deepEqual(calendar.shortSessions, []);
  // A bar dated D is not final at D 20:00: a series holding it cannot be known yet, and its bar is not usable.
  const evening = '2026-10-10T20:00:00+05:30';
  assert.deepEqual(usableBars(series, Date.parse(evening)).map((b) => b.date).slice(-1), ['2026-10-09']);
  expectCode(assert, () => buildSessionCalendar([series], { asOf: evening, definition: TEST_DEF }), 'not_known_at_asof');
  assert.equal(latestBarSession(buildSessionCalendar([series], { asOf: finalAfter('2026-10-10'), definition: TEST_DEF })), '2026-10-10');
  expectCode(assert, () => buildSessionCalendar([], { asOf: evening, definition: TEST_DEF }), 'bad_type');
  expectCode(assert, () => buildSessionCalendar([JSON.parse(JSON.stringify(series))], { asOf: '2026-10-11T09:00:00+05:30', definition: TEST_DEF }), 'unvalidated_record');
  expectContractCode(assert, () => buildSessionCalendar([series, series], { asOf: '2026-10-11T09:00:00+05:30', definition: TEST_DEF }), 'series_mismatch');
  expectCode(assert, () => buildSessionCalendar([series], { asOf: '2026-10-11T09:00:00+05:30', definition: TEST_DEF, extra: 1 }), 'unknown_ctx_key');
  expectCode(assert, () => buildSessionCalendar([series], { asOf: '2026-10-11T09:00:00+05:30' }), 'ctx_required');
});

test('CAL-2 across a universe a date one stock missed is still a session, and that stock has a gap, not a shifted bar', () => {
  const sessions = sessionsOf(60, { end: '2026-03-31' });
  const gap = '2026-03-05';
  assert.ok(sessions.includes(gap));
  const a = seriesFrom({ symbol: 'HINDALCO', rows: quiet(sessions).filter((r) => r.date !== gap) });
  const b = seriesFrom({ symbol: 'TATASTEEL', rows: quiet(sessions) });
  const c = seriesFrom({ symbol: 'ITC', rows: quiet(sessions) });
  const asOf = finalAfter('2026-03-31');
  const calendar = buildSessionCalendar([a, b, c], { asOf, definition: TEST_DEF });
  assert.equal(calendar.basis, 'universe');
  assert.equal(calendar.seriesCount, 3);
  assert.deepEqual(calendar.sessions, sessions, 'two of three stocks traded on the gap date');
  const events = buildPriceVolumeEvents({ series: a, calendar, definition: TEST_DEF, asOf });
  assert.equal(events.length, sessions.length - 1);
  assert.equal(events.find((e) => e.sessionDate === gap), undefined, 'no event on the gap');
  const after = events.find((e) => e.sessionDate === '2026-03-06');
  assert.equal(after.sessionIndex, sessions.indexOf('2026-03-06'), 'later sessions keep their own index');
  assert.equal(after.observation.previousClose, null, 'the close before the gap is not shifted forward');
  assert.deepEqual(after.features, { status: 'unavailable', reasonCode: 'prior_close_missing' });
  const counts = countComparable({ series: a, calendar, definition: TEST_DEF, asOf, policy: { latestSessionDate: '2026-03-31', latestFinalBarDate: '2026-03-31' } });
  assert.equal(counts.status, 'ok');
  assert.equal(counts.searchWindow.sessionsWithoutBar, 1);
  assert.equal(counts.searchWindow.sessions, sessions.length - 1);
  // A date only one of three stocks traded is not a session.
  const twoMissing = buildSessionCalendar([a, seriesFrom({ symbol: 'TATASTEEL', rows: quiet(sessions).filter((r) => r.date !== gap) }), c], { asOf, definition: TEST_DEF });
  assert.ok(!twoMissing.sessions.includes(gap));
  assert.equal(twoMissing.sessions.length, sessions.length - 1);
});

test('CAL-3 a 0.2× session in 20 or more series is a confirmed short session; one series only suspects it', () => {
  const sessions = sessionsOf(30, { end: '2026-03-31' });
  const shortDay = sessions[25];
  const rows = () => quiet(sessions, { base: 1000 }).map((r) => (r.date === shortDay ? { ...r, volume: 200 } : r));
  // The plan's number, written out: the fixture must not follow whatever the constant says.
  assert.equal(SHORT_SESSION_MIN_SERIES, 20);
  const symbols = Array.from({ length: 20 }, (_, i) => `SYM${i}`);
  const universe = symbols.map((symbol) => seriesFrom({ symbol, rows: rows() }));
  const asOf = finalAfter('2026-03-31');
  const confirmed = buildSessionCalendar(universe, { asOf, definition: TEST_DEF });
  assert.deepEqual(confirmed.shortSessions, [{ date: shortDay, suspected: false }]);
  assert.deepEqual([...confirmedShortIndexes(confirmed)], [25]);
  const inUniverse = buildPriceVolumeEvents({ series: universe[0], calendar: confirmed, definition: TEST_DEF, asOf });
  assert.deepEqual(inUniverse[25].features, { status: 'unavailable', reasonCode: 'short_session' });

  const fewer = buildSessionCalendar(universe.slice(0, 19), { asOf, definition: TEST_DEF });
  assert.deepEqual(fewer.shortSessions, [{ date: shortDay, suspected: true }], '19 series only suspect it');
  assert.equal(confirmedShortIndexes(fewer).size, 0);
  const two = buildSessionCalendar(universe.slice(0, 2), { asOf, definition: TEST_DEF });
  assert.deepEqual(two.shortSessions, [{ date: shortDay, suspected: true }], 'two series only suspect it');
  const single = buildSessionCalendar([universe[0]], { asOf, definition: TEST_DEF });
  assert.equal(single.basis, 'single_series');
  assert.deepEqual(single.shortSessions, [{ date: shortDay, suspected: true }]);
  assert.equal(confirmedShortIndexes(single).size, 0);
  const alone = buildPriceVolumeEvents({ series: universe[0], calendar: single, definition: TEST_DEF, asOf });
  assert.equal(alone[25].features.status, 'ok', 'a suspected short session is not excluded');
  assert.equal(alone[25].features.rvHundredths, 20);

  const allowed = new Set(['./errors.js', './registry.js', './validate.js', './price.js', './quantity.js', './time.js', './instrument.js', './codes.js',
    './history-codes.js', './history-reasons.js', './exact.js', './bars.js', './comparison-definition.js']);
  const graph = importGraph(new URL('../src/calendar.js', import.meta.url));
  for (const spec of graph) assert.ok(allowed.has(spec), `calendar.js reaches ${spec}`);
  for (const banned of ['./evidence.js', './display.js', './sources.js', './index.js', './text.js', './features.js', './matcher.js', './outcomes.js']) {
    assert.ok(!graph.has(banned), `calendar.js must not reach ${banned}`);
  }
});

test('CAL-4 latestBarSession is the last session, and the fingerprint follows every session and short flag', () => {
  const sessions = sessionsOf(30, { end: '2026-03-31' });
  const asOf = finalAfter('2026-04-02');
  const base = buildSessionCalendar([seriesFrom({ rows: quiet(sessions, { base: 1000 }) })], { asOf, definition: TEST_DEF });
  assert.equal(latestBarSession(base), '2026-03-31');
  assert.match(base.fingerprint, /^[0-9a-f]{16}$/);
  const extra = buildSessionCalendar([seriesFrom({ rows: quiet([...sessions, '2026-04-01'], { base: 1000 }) })], { asOf, definition: TEST_DEF });
  assert.equal(latestBarSession(extra), '2026-04-01');
  assert.notEqual(extra.fingerprint, base.fingerprint, 'one more session');
  const fewer = buildSessionCalendar([seriesFrom({ rows: quiet(sessions, { base: 1000 }).filter((r) => r.date !== sessions[10]) })], { asOf, definition: TEST_DEF });
  assert.notEqual(fewer.fingerprint, base.fingerprint, 'one session fewer');
  const flagged = buildSessionCalendar([seriesFrom({ rows: quiet(sessions, { base: 1000 }).map((r, i) => (i === 25 ? { ...r, volume: 100 } : r)) })], { asOf, definition: TEST_DEF });
  assert.deepEqual(flagged.sessions, base.sessions);
  assert.notEqual(flagged.fingerprint, base.fingerprint, 'a short-session flag');
  const again = buildSessionCalendar([seriesFrom({ rows: quiet(sessions, { base: 1000 }).map((r) => ({ ...r, close: r.close })) })], { asOf, definition: TEST_DEF });
  assert.equal(again.fingerprint, base.fingerprint, 'deterministic');
  expectCode(assert, () => latestBarSession({ kind: 'SessionCalendar', sessions: [] }), 'unvalidated_record');
});

test('CAL-5 a date a series excludes stays a session: a gap in that series, so the next session has no previous close', () => {
  const end = '2026-10-13';
  const day = '2026-10-12';
  const sessions = sessionsOf(60, { end });
  assert.ok(sessions.includes(day));
  const excluded = [{ date: day, reason: 'close_differs' }];
  const rowsFor = (seed) => plantedTable(seed, sessions.length, [], { sessions, noise: 'quiet' }).filter((r) => r.date !== day);
  const asOf = finalAfter(end);

  // One series whose 12 Oct candle differed from the exchange close.
  const single = seriesFrom({ rows: rowsFor(3), excluded });
  const calendar = buildSessionCalendar([single], { asOf, definition: TEST_DEF });
  assert.equal(calendar.basis, 'single_series');
  assert.deepEqual(calendar.sessions, sessions, 'the excluded date is a session');
  const events = buildPriceVolumeEvents({ series: single, calendar, definition: TEST_DEF, asOf });
  assert.equal(events.length, sessions.length - 1);
  assert.equal(events.find((e) => e.sessionDate === day), undefined, 'no bar and no event on the excluded session');
  const next = events.at(-1);
  assert.deepEqual([next.sessionDate, next.sessionIndex], [end, sessions.indexOf(end)]);
  assert.deepEqual([next.observation.previousClose, next.observation.previousSessionDate], [null, null], 'the 09 Oct close is never used as a one-day move');
  assert.deepEqual(next.features, { status: 'unavailable', reasonCode: 'prior_close_missing' });
  const policy = { latestSessionDate: end, latestFinalBarDate: end };
  const result = compareHistory({ series: single, calendar, definition: TEST_DEF, asOf, policy });
  assert.deepEqual([result.status, result.reasonCode], ['unavailable', 'prior_close_missing']);
  const refused = compareHistory({ series: single, calendar, definition: TEST_DEF, asOf, policy, referenceDate: day });
  assert.deepEqual([refused.status, refused.reasonCode], ['unavailable', 'bars_refused']);

  // Three series that all exclude the date: it is still a session.
  const symbols = ['HINDALCO', 'TATASTEEL', 'ITC'];
  const three = symbols.map((symbol, i) => seriesFrom({ symbol, rows: rowsFor(3 + i), excluded }));
  const universe = buildSessionCalendar(three, { asOf, definition: TEST_DEF });
  assert.equal(universe.basis, 'universe');
  assert.deepEqual(universe.sessions, sessions);
  assert.deepEqual(buildPriceVolumeEvents({ series: three[0], calendar: universe, definition: TEST_DEF, asOf }).at(-1).features,
    { status: 'unavailable', reasonCode: 'prior_close_missing' });
  const unlisted = symbols.map((symbol, i) => seriesFrom({ symbol, rows: rowsFor(3 + i) }));
  assert.ok(!buildSessionCalendar(unlisted, { asOf, definition: TEST_DEF }).sessions.includes(day), 'without the exclusion lists nothing traded that day');

  // Two stocks excluding the date and one with a bar: a session, and the stock with the bar keeps its event.
  const withBar = seriesFrom({ symbol: 'ITC', rows: plantedTable(5, sessions.length, [], { sessions, noise: 'quiet' }) });
  const mixed = buildSessionCalendar([three[0], three[1], withBar], { asOf, definition: TEST_DEF });
  assert.deepEqual(mixed.sessions, sessions);
  const kept = buildPriceVolumeEvents({ series: withBar, calendar: mixed, definition: TEST_DEF, asOf }).find((e) => e.sessionDate === day);
  assert.equal(kept.sessionIndex, sessions.indexOf(day));

  // An exclusion counts only once its bar would have been final.
  const early = seriesFrom({ rows: rowsFor(3).filter((r) => r.date < day), excluded });
  assert.equal(latestBarSession(buildSessionCalendar([early], { asOf: '2026-10-12T22:00:00+05:30', definition: TEST_DEF })), '2026-10-09');
  assert.equal(latestBarSession(buildSessionCalendar([early], { asOf: '2026-10-13T07:59:59+05:30', definition: TEST_DEF })), '2026-10-09');
  assert.equal(latestBarSession(buildSessionCalendar([early], { asOf: finalAfter(day), definition: TEST_DEF })), day);
});
