// Session phases (src/session.js) and the IST instant formatter (src/time.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SESSION_PHASES, AUCTION_PHASES, DAY_STATUSES, CAS_START_DATE, FUT_PRE_OPEN_START_DATE, SESSION_TRADED_PERMILLE,
  sessionWindows, sessionPhaseAt, classifyDay,
} from '../src/session.js';
import { formatIstInstant, parseInstant } from '../src/time.js';
import { withDateGuard, expectCode } from './_support/date-guard.js';
import { violations } from './_support/scan.js';

const CAS = Object.freeze({ segment: 'EQ', casEligible: true });
const REGULAR = Object.freeze({ segment: 'EQ', casEligible: false });
const FUT = Object.freeze({ segment: 'FUT', casEligible: true });
const at = (date, hms) => parseInstant(`${date}T${hms}+05:30`);
const phaseAt = (market, date, hms, dayStatus = 'session') => sessionPhaseAt(market, at(date, hms), dayStatus).phase;

test('SESS-1 a closing-auction stock on 13 Oct 2026 moves through every phase', () => {
  const expected = [
    ['08:59:59', 'closed'], ['09:00:00', 'pre_open'], ['09:14:59', 'pre_open'], ['09:15:00', 'continuous'], ['15:14:59', 'continuous'],
    ['15:15:00', 'closing_auction'], ['15:34:59', 'closing_auction'], ['15:35:00', 'closed'], ['15:49:59', 'closed'],
    ['15:50:00', 'post_close'], ['15:59:59', 'post_close'], ['16:00:00', 'closed'],
  ];
  for (const [hms, phase] of expected) assert.equal(phaseAt(CAS, '2026-10-13', hms), phase, hms);
  assert.equal(sessionPhaseAt(CAS, at('2026-10-13', '10:00:00'), 'session').model, 'nse-eq-cas');
});

test('SESS-2 phases depend on the date and the instrument class', () => {
  assert.equal(phaseAt(REGULAR, '2026-10-13', '15:20:00'), 'continuous', 'no closing auction without derivatives');
  assert.equal(phaseAt(REGULAR, '2026-10-13', '15:45:00'), 'closed');
  assert.equal(phaseAt(REGULAR, '2026-10-13', '15:50:00'), 'post_close');
  assert.equal(sessionPhaseAt(REGULAR, at('2026-10-13', '10:00:00'), 'session').model, 'nse-eq-regular');
  assert.equal(phaseAt(CAS, '2026-07-31', '15:20:00'), 'continuous', 'before 3 Aug 2026 there is no closing auction');
  assert.equal(phaseAt(CAS, '2026-07-31', '15:45:00'), 'post_close');
  assert.equal(phaseAt(REGULAR, '2026-07-31', '15:45:00'), 'post_close');
  assert.equal(phaseAt(CAS, '2026-07-31', '15:39:59'), 'closed');
  assert.equal(phaseAt(FUT, '2026-10-13', '15:39:59'), 'continuous');
  assert.equal(phaseAt(FUT, '2026-10-13', '15:40:00'), 'closed');
  assert.equal(phaseAt(FUT, '2026-07-31', '15:29:59'), 'continuous');
  assert.equal(phaseAt(FUT, '2026-07-31', '15:35:00'), 'closed');
  assert.equal(phaseAt(FUT, '2025-12-05', '09:05:00'), 'closed', 'no futures pre-open before 8 Dec 2025');
  assert.equal(phaseAt(FUT, '2025-12-08', '09:05:00'), 'pre_open');
  assert.equal(sessionPhaseAt(FUT, at('2025-12-08', '09:05:00'), 'session').model, 'nse-fut');
  assert.equal(phaseAt({ segment: 'FUT', casEligible: false }, '2026-10-13', '15:39:59'), 'continuous', 'casEligible does not change futures');
});

test('SESS-3 the day status decides before the clock does', () => {
  assert.deepEqual(sessionPhaseAt(CAS, at('2026-10-13', '10:00:00'), 'unknown'), { phase: 'unknown', model: 'unknown-day' });
  assert.deepEqual(sessionPhaseAt(CAS, at('2026-10-13', '10:00:00'), 'closed'), { phase: 'closed', model: 'closed-day' });
  assert.deepEqual(sessionPhaseAt(CAS, at('2026-11-08', '18:15:00'), 'session'), { phase: 'unknown', model: 'special-session' }, 'Sunday 8 Nov (Muhurat)');
  assert.deepEqual(sessionPhaseAt(FUT, at('2026-11-08', '18:15:00'), 'session'), { phase: 'unknown', model: 'special-session' });
  assert.deepEqual(sessionPhaseAt(CAS, at('2026-11-08', '18:15:00'), 'closed'), { phase: 'closed', model: 'closed-day' });
  assert.deepEqual(sessionWindows(CAS, '2026-10-17'), { model: 'weekend', windows: [] }, 'Saturday');
  assert.deepEqual(sessionWindows(FUT, '2026-10-18'), { model: 'weekend', windows: [] }, 'Sunday');
  // IST date, not UTC date: 00:30 IST on Monday 12 Oct is still Sunday 11 Oct in UTC.
  assert.equal(sessionPhaseAt(CAS, at('2026-10-12', '00:30:00'), 'session').model, 'nse-eq-cas');
  assert.equal(sessionPhaseAt(CAS, at('2026-10-12', '00:30:00'), 'session').phase, 'closed');
  const result = sessionPhaseAt(CAS, at('2026-10-13', '10:00:00'), 'session');
  assert.ok(Object.isFrozen(result));
});

test('SESS-4 classifyDay needs half the watched stocks to have traded', () => {
  assert.equal(classifyDay({ date: '2026-10-13', tradedCount: 499, watchedCount: 1000 }), 'unknown');
  assert.equal(classifyDay({ date: '2026-10-13', tradedCount: 500, watchedCount: 1000 }), 'session');
  assert.equal(classifyDay({ date: '2026-10-13', tradedCount: 107, watchedCount: 213 }), 'session', '107/213 is above half');
  assert.equal(classifyDay({ date: '2026-10-13', tradedCount: 106, watchedCount: 213 }), 'unknown');
  assert.equal(classifyDay({ date: '2026-10-13', tradedCount: 1000, watchedCount: 1000, closedDates: ['2026-10-13'] }), 'closed');
  assert.equal(classifyDay({ date: '2026-10-17', tradedCount: 0, watchedCount: 1000 }), 'closed', 'a weekend without trades');
  assert.equal(classifyDay({ date: '2026-11-08', tradedCount: 900, watchedCount: 1000 }), 'session', 'a weekend with trades (Muhurat)');
  assert.equal(classifyDay({ date: '2026-10-13', tradedCount: 0, watchedCount: 1 }), 'unknown');
  assert.equal(classifyDay({ date: '2026-10-13', tradedCount: 1, watchedCount: 1, closedDates: [] }), 'session');
});

test('SESS-5 constants are documented and frozen, inputs are checked, and windows are half-open and ascending', () => {
  assert.deepEqual(SESSION_PHASES, ['pre_open', 'continuous', 'closing_auction', 'post_close', 'closed', 'unknown']);
  assert.deepEqual(AUCTION_PHASES, ['pre_open', 'closing_auction']);
  assert.deepEqual(DAY_STATUSES, ['session', 'closed', 'unknown']);
  assert.deepEqual([CAS_START_DATE, FUT_PRE_OPEN_START_DATE, SESSION_TRADED_PERMILLE], ['2026-08-03', '2025-12-08', 500]);
  for (const list of [SESSION_PHASES, AUCTION_PHASES, DAY_STATUSES]) assert.ok(Object.isFrozen(list));
  expectCode(assert, () => sessionWindows({ segment: 'OPT', casEligible: true }, '2026-10-13'), 'bad_enum');
  expectCode(assert, () => sessionWindows({ casEligible: true }, '2026-10-13'), 'bad_enum');
  expectCode(assert, () => sessionWindows({ segment: 'EQ', casEligible: 'yes' }, '2026-10-13'), 'bad_type');
  expectCode(assert, () => sessionWindows({ segment: 'EQ' }, '2026-10-13'), 'bad_type');
  expectCode(assert, () => sessionWindows({ segment: 'EQ', casEligible: true, venue: 'NSE' }, '2026-10-13'), 'unknown_field');
  expectCode(assert, () => sessionWindows(null, '2026-10-13'), 'bad_type');
  expectCode(assert, () => sessionWindows(CAS, '2026-02-30'), 'bad_date');
  expectCode(assert, () => sessionWindows(CAS, '13-10-2026'), 'bad_date');
  expectCode(assert, () => sessionPhaseAt(CAS, -1, 'session'), 'bad_timestamp');
  expectCode(assert, () => sessionPhaseAt(CAS, 1.5, 'session'), 'bad_timestamp');
  expectCode(assert, () => sessionPhaseAt(CAS, '2026-10-13T10:00:00+05:30', 'session'), 'bad_timestamp');
  expectCode(assert, () => sessionPhaseAt(CAS, Number.MAX_SAFE_INTEGER, 'session'), 'bad_timestamp', 'an instant after 9999 has no IST date');
  expectCode(assert, () => sessionPhaseAt(CAS, Date.UTC(9999, 11, 31, 18, 30, 0), 'session'), 'bad_timestamp', 'first instant of the year 10000 IST');
  assert.equal(sessionPhaseAt(CAS, Date.UTC(9999, 11, 31, 18, 29, 59, 999), 'session').phase, 'closed', 'the last readable instant still works');
  expectCode(assert, () => sessionPhaseAt(CAS, at('2026-10-13', '10:00:00'), 'open'), 'bad_enum');
  expectCode(assert, () => sessionPhaseAt({ segment: 'OPT', casEligible: true }, at('2026-10-13', '10:00:00'), 'session'), 'bad_enum');
  expectCode(assert, () => classifyDay({ date: '2026-10-13', tradedCount: 0, watchedCount: 0 }), 'bad_quantity');
  expectCode(assert, () => classifyDay({ date: '2026-10-13', tradedCount: 2, watchedCount: 1 }), 'bad_quantity');
  expectCode(assert, () => classifyDay({ date: '2026-10-13', tradedCount: -1, watchedCount: 1 }), 'bad_quantity');
  expectCode(assert, () => classifyDay({ date: '2026-10-13', tradedCount: 0.5, watchedCount: 1 }), 'bad_quantity');
  expectCode(assert, () => classifyDay({ date: '2026-10-32', tradedCount: 0, watchedCount: 1 }), 'bad_date');
  expectCode(assert, () => classifyDay({ date: '2026-10-13', tradedCount: 0, watchedCount: 1, closedDates: ['2026-13-01'] }), 'bad_date');
  expectCode(assert, () => classifyDay({ date: '2026-10-13', tradedCount: 0, watchedCount: 1, closedDates: '2026-10-13' }), 'bad_type');
  expectCode(assert, () => classifyDay({ date: '2026-10-13', tradedCount: 0, watchedCount: 1, holiday: true }), 'unknown_field');
  const cases = [[CAS, '2026-10-13'], [REGULAR, '2026-10-13'], [CAS, '2026-07-31'], [FUT, '2026-10-13'], [FUT, '2026-07-31'], [FUT, '2025-12-05']];
  for (const [market, date] of cases) {
    const { model, windows } = sessionWindows(market, date);
    assert.ok(Object.isFrozen(windows) && windows.every(Object.isFrozen), `${model} ${date} frozen`);
    assert.ok(windows.length >= 1);
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i];
      assert.ok(SESSION_PHASES.includes(w.phase));
      assert.ok(w.start < w.end, `${model} ${date} ${w.phase} is not empty`);
      if (i > 0) assert.ok(windows[i - 1].end <= w.start, `${model} ${date} windows ascend`);
      // Half-open: the start belongs to the window, the end does not.
      assert.equal(sessionPhaseAt(market, w.start, 'session').phase, w.phase);
      assert.equal(sessionPhaseAt(market, w.end - 1, 'session').phase, w.phase);
      const next = windows[i + 1];
      assert.equal(sessionPhaseAt(market, w.end, 'session').phase, next && next.start === w.end ? next.phase : 'closed');
    }
  }
});

test('SESS-6 src/session.js is portable and never reads the clock', () => {
  const found = violations(readFileSync(new URL('../src/session.js', import.meta.url), 'utf8'), 'src/session.js');
  assert.deepEqual(found, [], found.join('\n'));
  withDateGuard(() => {
    sessionWindows(CAS, '2026-10-13');
    sessionWindows(FUT, '2026-10-17');
    sessionPhaseAt(CAS, at('2026-10-13', '15:20:00'), 'session');
    sessionPhaseAt(FUT, at('2026-11-08', '18:15:00'), 'session');
    classifyDay({ date: '2026-10-13', tradedCount: 150, watchedCount: 213 });
    classifyDay({ date: '2026-10-17', tradedCount: 0, watchedCount: 213 });
    formatIstInstant(at('2026-10-13', '15:20:00'));
  });
});

test('TIME-7 formatIstInstant writes strict IST instants that round-trip', () => {
  assert.equal(formatIstInstant(Date.UTC(2026, 9, 13, 5, 32, 4, 350)), '2026-10-13T11:02:04.350+05:30');
  assert.equal(formatIstInstant(Date.UTC(2026, 9, 13, 5, 32, 4)), '2026-10-13T11:02:04+05:30', 'whole seconds have no fraction');
  assert.equal(formatIstInstant(Date.UTC(2026, 9, 13, 5, 32, 4, 7)), '2026-10-13T11:02:04.007+05:30');
  assert.equal(formatIstInstant(Date.UTC(2026, 9, 12, 18, 30, 0)), '2026-10-13T00:00:00+05:30', 'IST midnight is 18:30 UTC');
  assert.equal(formatIstInstant(0), '1970-01-01T05:30:00+05:30');
  const samples = [0, 1, 999, 1000, 1001, Date.UTC(2026, 9, 13, 5, 32, 4, 350), Date.UTC(2026, 9, 12, 18, 29, 59, 999), Date.UTC(2028, 1, 29, 12, 0, 0, 10),
    Date.UTC(9999, 11, 31, 18, 29, 59, 999)];
  for (const ms of samples) assert.equal(parseInstant(formatIstInstant(ms)), ms, String(ms));
  for (let ms = Date.UTC(2026, 9, 13); ms < Date.UTC(2026, 9, 14); ms += 3_600_037) assert.equal(parseInstant(formatIstInstant(ms)), ms);
  for (const bad of [-1, 1.5, NaN, Infinity, '0', null, undefined, 2 ** 53, Date.UTC(9999, 11, 31, 18, 30, 0)]) {
    expectCode(assert, () => formatIstInstant(bad), 'bad_timestamp', String(bad));
  }
  assert.throws(() => formatIstInstant(-1), (e) => e.kind === 'Time' && e.field === 'ms');
});
