import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInstant, parseDate, istDate, dayDiff, formatDate, formatTimeRelative, istInstant } from '../src/time.js';
import { expectCode } from './_support/date-guard.js';

test('TIME-1 accepts strict instants with Z or ±HH:MM and up to three fraction digits', () => {
  assert.equal(parseInstant('2026-10-09T05:12:03Z'), Date.UTC(2026, 9, 9, 5, 12, 3));
  assert.equal(parseInstant('2026-10-09T10:42:03+05:30'), Date.UTC(2026, 9, 9, 5, 12, 3));
  assert.equal(parseInstant('2026-10-09T01:12:03-04:00'), Date.UTC(2026, 9, 9, 5, 12, 3));
  assert.equal(parseInstant('2026-10-09T05:12:03.1Z'), Date.UTC(2026, 9, 9, 5, 12, 3, 100));
  assert.equal(parseInstant('2026-10-09T05:12:03.123Z'), Date.UTC(2026, 9, 9, 5, 12, 3, 123));
});

test('TIME-2 rejects naive, impossible and malformed timestamps', () => {
  const bad = [
    '2026-10-09T10:42:03', // naive
    '2026-02-30T00:00:00Z', // impossible date
    '2026-10-09T24:00:00Z', // hour 24
    '2026-10-09T10:60:00Z',
    '2026-10-09T10:42:60Z', // no leap seconds
    '2026-10-09T10:42:03.1234Z', // more than three fraction digits
    '2026-10-09T10:42Z', // no seconds
    '2026-13-01T00:00:00Z',
    '2026-10-09',
    '2026-10-09T10:42:03+0530',
    '2026-10-09T10:42:03+15:00',
    '2026-10-09T10:42:03z',
    '2026-10-09 10:42:03Z',
    '2026-02-29T00:00:00Z', // 2026 is not a leap year
  ];
  for (const text of bad) expectCode(assert, () => parseInstant(text), 'bad_timestamp', text);
  assert.equal(typeof parseInstant('2028-02-29T00:00:00Z'), 'number');
});

test('TIME-3 validates calendar dates', () => {
  assert.equal(parseDate('2028-02-29'), '2028-02-29');
  for (const text of ['2026-02-29', '2026-04-31', '2026-1-01', '26-10-09', '2026/10/09']) {
    expectCode(assert, () => parseDate(text), 'bad_date', text);
  }
});

test('TIME-4 IST day boundary sits at 18:30 UTC', () => {
  assert.equal(istDate(parseInstant('2026-10-09T18:29:59.999Z')), '2026-10-09');
  assert.equal(istDate(parseInstant('2026-10-09T18:30:00Z')), '2026-10-10');
});

test('TIME-5 relative time formats same day, other day and other year', () => {
  const asOf = parseInstant('2026-10-09T10:45:00+05:30');
  assert.equal(formatTimeRelative(parseInstant('2026-10-09T10:42:03+05:30'), asOf), '10:42:03');
  assert.equal(formatTimeRelative(parseInstant('2026-10-08T15:30:00+05:30'), asOf), '08 Oct 15:30:00');
  const newYear = parseInstant('2027-01-01T09:20:00+05:30');
  assert.equal(formatTimeRelative(parseInstant('2026-12-31T15:29:00+05:30'), newYear), '31 Dec 2026 15:29:00');
});

test('TIME-6 day arithmetic and date formatting', () => {
  assert.equal(dayDiff('2026-10-07', '2026-10-09'), 2);
  assert.equal(dayDiff('2026-12-31', '2027-01-01'), 1);
  assert.equal(dayDiff('2028-02-28', '2028-03-01'), 2);
  assert.equal(formatDate('2026-10-09'), '09 Oct 2026');
  assert.equal(istInstant('2026-10-09', 23, 59, 59), parseInstant('2026-10-09T23:59:59+05:30'));
});
