// Strict time handling. Instants are ISO 8601 with an explicit offset; dates are
// YYYY-MM-DD. All display and day arithmetic uses India Standard Time as a fixed
// +05:30 offset (India has no daylight saving), never the host time zone.
// This module never reads the clock: callers pass asOf.
import { ContractError } from './errors.js';

export const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);

function isDigit(ch) { return ch >= '0' && ch <= '9'; }

function readInt(text, start, length) {
  let value = 0;
  for (let i = start; i < start + length; i++) {
    const ch = text[i];
    if (ch === undefined || !isDigit(ch)) return NaN;
    value = value * 10 + (ch.charCodeAt(0) - 48);
  }
  return value;
}

function isLeap(year) { return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0; }

export function daysInMonth(year, month) {
  return [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function badTimestamp(text, where, problem) {
  return new ContractError({
    kind: where.kind ?? 'Time', field: where.field ?? 'value', code: 'bad_timestamp', problem, got: text, id: where.id,
    expected: 'YYYY-MM-DDTHH:MM:SS[.fff](Z|+HH:MM|-HH:MM)',
    hint: 'Send a full timestamp with seconds and an explicit offset, for example "2026-10-09T10:42:03+05:30".',
  });
}

function badDate(text, where, problem) {
  return new ContractError({
    kind: where.kind ?? 'Time', field: where.field ?? 'value', code: 'bad_date', problem, got: text, id: where.id,
    expected: 'a real calendar date as YYYY-MM-DD', hint: 'Check the day exists in that month.',
  });
}

function readDateParts(text, where, fail) {
  if (text[4] !== '-' || text[7] !== '-') throw fail(text, where, 'date separators are not "-"');
  const year = readInt(text, 0, 4);
  const month = readInt(text, 5, 2);
  const day = readInt(text, 8, 2);
  if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) throw fail(text, where, 'date has non-digit characters');
  if (year < 1970 || year > 9999) throw fail(text, where, 'year is outside 1970-9999');
  if (month < 1 || month > 12) throw fail(text, where, 'month is outside 01-12');
  if (day < 1 || day > daysInMonth(year, month)) throw fail(text, where, 'day does not exist in that month');
  return { year, month, day };
}

/**
 * Parse a strict instant and return epoch milliseconds.
 * @param {string} text
 * @param {{ kind?: string, field?: string, id?: string }} [where]
 */
export function parseInstant(text, where = {}) {
  if (typeof text !== 'string') throw badTimestamp(text, where, 'timestamp is not a string');
  if (text.length < 20) throw badTimestamp(text, where, 'timestamp is too short or has no offset');
  const { year, month, day } = readDateParts(text, where, badTimestamp);
  if (text[10] !== 'T' || text[13] !== ':' || text[16] !== ':') throw badTimestamp(text, where, 'time separators are wrong');
  const hour = readInt(text, 11, 2);
  const minute = readInt(text, 14, 2);
  const second = readInt(text, 17, 2);
  if (Number.isNaN(hour) || Number.isNaN(minute) || Number.isNaN(second)) throw badTimestamp(text, where, 'time has non-digit characters');
  if (hour > 23) throw badTimestamp(text, where, 'hour is outside 00-23');
  if (minute > 59) throw badTimestamp(text, where, 'minute is outside 00-59');
  if (second > 59) throw badTimestamp(text, where, 'second is outside 00-59');
  let i = 19;
  let millis = 0;
  if (text[i] === '.') {
    let digits = '';
    i++;
    while (i < text.length && isDigit(text[i])) { digits += text[i]; i++; }
    if (digits.length === 0) throw badTimestamp(text, where, 'fraction has no digits');
    if (digits.length > 3) throw badTimestamp(text, where, 'fraction has more than three digits');
    millis = Number(digits.padEnd(3, '0'));
  }
  let offsetMinutes;
  const rest = text.slice(i);
  if (rest === 'Z') {
    offsetMinutes = 0;
  } else if ((rest[0] === '+' || rest[0] === '-') && rest.length === 6 && rest[3] === ':') {
    const oh = readInt(rest, 1, 2);
    const om = readInt(rest, 4, 2);
    if (Number.isNaN(oh) || Number.isNaN(om) || oh > 14 || om > 59) throw badTimestamp(text, where, 'offset is out of range');
    offsetMinutes = (rest[0] === '+' ? 1 : -1) * (oh * 60 + om);
  } else {
    throw badTimestamp(text, where, 'timestamp has no valid offset (naive times are rejected)');
  }
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, millis);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day ||
      check.getUTCHours() !== hour || check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second) {
    throw badTimestamp(text, where, 'timestamp does not round-trip');
  }
  return utc - offsetMinutes * 60 * 1000;
}

/** Validate a YYYY-MM-DD date and return it unchanged. */
export function parseDate(text, where = {}) {
  if (typeof text !== 'string' || text.length !== 10) throw badDate(text, where, 'date is not YYYY-MM-DD');
  readDateParts(text, where, badDate);
  return text;
}

/** IST calendar parts of an epoch-millisecond instant. */
export function istParts(ms) {
  const d = new Date(ms + IST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(),
  };
}

const pad2 = (n) => String(n).padStart(2, '0');

/** YYYY-MM-DD of an instant in IST. */
export function istDate(ms) {
  const p = istParts(ms);
  return `${String(p.year).padStart(4, '0')}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** Epoch ms for a wall-clock time on an IST date. */
export function istInstant(date, hour, minute, second = 0) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  return Date.UTC(year, month - 1, day, hour, minute, second) - IST_OFFSET_MS;
}

/** Whole days from date `from` to date `to` (YYYY-MM-DD strings). */
export function dayDiff(from, to) {
  return Math.round((istInstant(to, 0, 0) - istInstant(from, 0, 0)) / DAY_MS);
}

/** "09 Oct 2026" for a YYYY-MM-DD date. */
export function formatDate(date) {
  return `${date.slice(8, 10)} ${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
}

/** "HH:MM" of an instant in IST. */
export function formatHM(ms) {
  const p = istParts(ms);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

/** The last instant parseInstant can read back: 9999-12-31T23:59:59.999 IST. */
const MAX_IST_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999) - IST_OFFSET_MS;

/**
 * An epoch-millisecond instant as strict ISO 8601 in IST: "2026-10-13T11:02:04.350+05:30",
 * with milliseconds only when they are not zero. The text always round-trips through parseInstant.
 * @param {number} ms a non-negative safe integer, at most 9999-12-31T23:59:59.999+05:30
 */
export function formatIstInstant(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > MAX_IST_MS) {
    throw new ContractError({
      kind: 'Time', field: 'ms', code: 'bad_timestamp', got: ms,
      problem: Number.isSafeInteger(ms) && ms > MAX_IST_MS ? 'instant is after the year 9999' : 'instant is not a non-negative safe integer of milliseconds',
      expected: 'epoch milliseconds from 0 to 9999-12-31T23:59:59.999+05:30',
      hint: 'Pass whole epoch milliseconds, for example from parseInstant().',
    });
  }
  const p = istParts(ms);
  const millis = ms % 1000;
  const fraction = millis === 0 ? '' : `.${String(millis).padStart(3, '0')}`;
  return `${istDate(ms)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}${fraction}+05:30`;
}

/**
 * Time of `ms` shown relative to `asOfMs`, in IST: "10:42:03" on the same day,
 * "09 Oct 10:42:03" on another day this year, "09 Oct 2025 10:42:03" otherwise.
 */
export function formatTimeRelative(ms, asOfMs) {
  const p = istParts(ms);
  const time = `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
  if (istDate(ms) === istDate(asOfMs)) return time;
  const dayMonth = `${pad2(p.day)} ${MONTHS[p.month - 1]}`;
  if (p.year === istParts(asOfMs).year) return `${dayMonth} ${time}`;
  return `${dayMonth} ${p.year} ${time}`;
}
