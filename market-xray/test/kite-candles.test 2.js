import './_support/no-network.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dayDiff, parseInstant } from '../src/time.js';
import { addDays } from '../src/exact.js';
import { AdapterError } from '../adapters/errors.js';
import { makeLocalStore } from '../adapters/storage/local-store.js';
import {
  KITE_HIST_LIMITS, QUOTE_OHLC_LIMITS, historicalDayPath, dayChunks, makePacer, kiteErrorFor, fetchDayCandles, parseDayCandles, fetchQuoteOhlc, closeCheckFor,
} from '../adapters/kite/candles.js';
import { endDateFor, main } from '../adapters/kite/daily-bars.js';
import { KITE_ROOT, MEMBERS, makeFakeKite, makeClock, makeUuids, makeJobEnv, memberCandles, tokenOf } from './_support/fake-kite.js';

const AUTH = Object.freeze({ apiKey: 'synthkey0001', accessToken: 'synthaccesstoken0001' });
const candle = (date, o, h, l, c, v) => [`${date}T00:00:00+0530`, o, h, l, c, v];
const GOOD = Object.freeze([
  candle('2026-10-07', 890.05, 899.9, 888, 895.5, 1800000),
  candle('2026-10-08', 895.5, 902.3, 890.05, 900.35, 2319220),
  candle('2026-10-09', 900, 905, 295.3333, 900.35, 0),
]);

function expectBadCandle(fn, index, inner) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof AdapterError, `expected an AdapterError, got ${error}`);
    assert.equal(error.code, 'bad_candle');
    assert.ok(error.message.includes(`candle ${index}: ${inner}`), `message names candle ${index} and ${inner}: ${error.message}`);
    return true;
  });
}

test('FETCH-1 parseDayCandles keeps exact decimals and refuses malformed candles with bad_candle naming the index and inner code', () => {
  const parsed = parseDayCandles(GOOD, { endDate: '2026-10-09' });
  assert.deepEqual(parsed.rows.map((r) => [r.date, r.open, r.high, r.low, r.close, r.volume]), [
    ['2026-10-07', '890.05', '899.9', '888', '895.5', 1800000],
    ['2026-10-08', '895.5', '902.3', '890.05', '900.35', 2319220],
    ['2026-10-09', '900', '905', '295.3333', '900.35', 0],
  ]);
  assert.equal(parsed.maxScale, 4, "'295.3333' is accepted with its four decimals");
  assert.equal(parsed.droppedNotFinal, 0);

  const at = (i, replacement) => GOOD.map((c, k) => (k === i ? replacement : c));
  expectBadCandle(() => parseDayCandles(at(1, ['2026-10-08T09:15:00+0530', 895.5, 902.3, 890.05, 900.35, 1]), { endDate: '2026-10-09' }), 1, 'bad_timestamp');
  expectBadCandle(() => parseDayCandles(at(1, ['2026-10-08T00:00:00+05:30', 895.5, 902.3, 890.05, 900.35, 1]), { endDate: '2026-10-09' }), 1, 'bad_timestamp');
  expectBadCandle(() => parseDayCandles(at(0, ['2026-02-30T00:00:00+0530', 895.5, 902.3, 890.05, 900.35, 1]), { endDate: '2026-10-09' }), 0, 'bad_timestamp');
  expectBadCandle(() => parseDayCandles(at(2, candle('2026-10-08', 900, 905, 899, 900.35, 1)), { endDate: '2026-10-09' }), 2, 'time_order');
  expectBadCandle(() => parseDayCandles(at(2, candle('2026-10-06', 900, 905, 899, 900.35, 1)), { endDate: '2026-10-09' }), 2, 'time_order');
  expectBadCandle(() => parseDayCandles(at(1, candle('2026-10-08', 900, 910, 905, 908, 100)), { endDate: '2026-10-09' }), 1, 'bar_invalid');
  expectBadCandle(() => parseDayCandles(at(1, candle('2026-10-08', 900, 905, 899, 906, 100)), { endDate: '2026-10-09' }), 1, 'bar_invalid');
  expectBadCandle(() => parseDayCandles(at(0, candle('2026-10-07', 890.05, 899.9, 888, 895.5, 1.5)), { endDate: '2026-10-09' }), 0, 'bad_quantity');
  expectBadCandle(() => parseDayCandles(at(0, candle('2026-10-07', 890.05, 899.9, 888, 895.5, -1)), { endDate: '2026-10-09' }), 0, 'bad_quantity');
  expectBadCandle(() => parseDayCandles(at(2, [...GOOD[2], 12345]), { endDate: '2026-10-09' }), 2, 'bad_type');
  expectBadCandle(() => parseDayCandles(at(1, candle('2026-10-08', 0.1 + 0.2, 902.3, 0.1, 900.35, 1)), { endDate: '2026-10-09' }), 1, 'float_price');
  expectBadCandle(() => parseDayCandles(at(1, candle('2026-10-08', 895.5, 902.3, 890.05, 900.123456789, 1)), { endDate: '2026-10-09' }), 1, 'float_price');
  expectBadCandle(() => parseDayCandles(at(1, candle('2026-10-08', 895.5, 902.3, 890.05, '900.35', 1)), { endDate: '2026-10-09' }), 1, 'float_price');
  expectBadCandle(() => parseDayCandles(at(1, candle('2026-10-08', 895.5, 902.3, 890.05, 0, 1)), { endDate: '2026-10-09' }), 1, 'float_price');
  assert.throws(() => parseDayCandles('not a list', { endDate: '2026-10-09' }), (e) => e instanceof AdapterError && e.code === 'bad_candle' && e.message.includes('candles: bad_type'));
  assert.deepEqual(parseDayCandles([], { endDate: '2026-10-09' }), { rows: [], droppedNotFinal: 0, maxScale: 0 });
});

test('FETCH-2 endDateFor is D-2 before 08:00 IST and D-1 from 08:00, whatever the host time zone; later candles are dropped and counted', () => {
  assert.equal(endDateFor(parseInstant('2026-10-12T07:59:59+05:30')), '2026-10-10');
  assert.equal(endDateFor(parseInstant('2026-10-12T08:00:00+05:30')), '2026-10-11');
  assert.equal(endDateFor(parseInstant('2026-10-13T08:30:00+05:30')), '2026-10-12');
  assert.equal(endDateFor(parseInstant('2026-10-12T23:59:59+05:30')), '2026-10-11');
  assert.equal(endDateFor(parseInstant('2026-10-12T00:00:00+05:30')), '2026-10-10', 'just after midnight IST is still before 08:00');
  assert.equal(endDateFor(parseInstant('2026-10-11T18:30:00Z')), '2026-10-10', '00:00 IST on 12 Oct written in UTC');
  const late = [...GOOD, candle('2026-10-12', 901, 902, 880, 886, 2319220)];
  const parsed = parseDayCandles(late, { endDate: endDateFor(parseInstant('2026-10-12T22:00:00+05:30')) });
  assert.deepEqual(parsed.rows.map((r) => r.date), ['2026-10-07', '2026-10-08', '2026-10-09']);
  assert.equal(parsed.droppedNotFinal, 1, 'the same-evening 12 Oct candle is not final');
  const early = parseDayCandles(late, { endDate: '2026-10-08' });
  assert.deepEqual(early.rows.map((r) => r.date), ['2026-10-07', '2026-10-08']);
  assert.equal(early.droppedNotFinal, 2);
});

test('FETCH-3 requests are paced at least 340 ms apart; 429 and 5xx are retried after 1 s, 2 s and 4 s; 403 and 400 map to kite_session, kite_permission and kite_rejected', async () => {
  const clock = makeClock('2026-10-12T22:00:00+05:30');
  const kite = makeFakeKite({ candles: memberCandles(), now: clock.now });
  const pacer = makePacer({ minIntervalMs: KITE_HIST_LIMITS.minIntervalMs, now: clock.now, sleep: clock.sleep });
  const backoff = [];
  const sleep = async (ms) => { backoff.push(ms); clock.advance(ms); };
  const token = tokenOf('SYNA');
  const args = { token, auth: AUTH, fetchImpl: kite.fetch, pacer, sleep, now: clock.now };
  await fetchDayCandles({ ...args, from: '2018-01-01', to: '2026-10-11' });
  await fetchDayCandles({ ...args, from: '2026-09-25', to: '2026-10-11' });
  await fetchDayCandles({ ...args, from: '2026-10-01', to: '2026-10-11' });
  assert.equal(kite.requests.length, 4);
  for (let i = 1; i < kite.requests.length; i += 1) assert.ok(kite.requests[i].at - kite.requests[i - 1].at >= 340, `gap ${i} is at least 340 ms`);
  assert.deepEqual(backoff, [], 'pacing never uses the retry sleep');

  kite.fail({ token, status: 429, times: 2 });
  const before = kite.requests.length;
  const got = await fetchDayCandles({ ...args, from: '2026-10-01', to: '2026-10-11' });
  assert.deepEqual(backoff, [1000, 2000], '429, 429, 200 sleeps 1 s, then 2 s');
  assert.equal(kite.requests.length - before, 3);
  assert.equal(got.requests, 1, 'one chunk answered');
  assert.ok(got.candles.length > 0);

  backoff.length = 0;
  kite.fail({ token, status: 503, times: 4 });
  await assert.rejects(fetchDayCandles({ ...args, from: '2026-10-01', to: '2026-10-11' }), (e) => e instanceof AdapterError && e.code === 'retry_exhausted' && e.status === 503);
  assert.deepEqual(backoff, [1000, 2000, 4000], 'four attempts, three waits, then retry_exhausted');

  for (const [status, errorType, code] of [[403, 'TokenException', 'kite_session'], [403, 'PermissionException', 'kite_permission'], [400, 'InputException', 'kite_rejected'], [404, 'GeneralException', 'http_error']]) {
    backoff.length = 0;
    const n = kite.requests.length;
    kite.fail({ token, status, errorType });
    await assert.rejects(fetchDayCandles({ ...args, from: '2026-10-01', to: '2026-10-11' }), (e) => e instanceof AdapterError && e.code === code && e.status === status);
    assert.equal(kite.requests.length - n, 1, `${status} ${errorType} is not retried`);
    assert.deepEqual(backoff, []);
  }
  assert.equal(kiteErrorFor(403, { error_type: 'TokenException', message: 'Incorrect `api_key` or `access_token`.' }).code, 'kite_session');
  assert.equal(kiteErrorFor(403, { error_type: 'PermissionException' }).code, 'kite_permission');
  assert.equal(kiteErrorFor(403, null).code, 'kite_permission');
  assert.equal(kiteErrorFor(400, null).code, 'kite_rejected');
  assert.equal(kiteErrorFor(422, { error_type: 'InputException' }).code, 'kite_rejected');
  assert.equal(kiteErrorFor(502, null).code, 'http_error');
  kite.fail({ token, network: true });
  await assert.rejects(fetchDayCandles({ ...args, from: '2026-10-01', to: '2026-10-11' }), (e) => e instanceof AdapterError && e.code === 'network_error' && !e.message.includes(AUTH.accessToken));
  kite.fail({ token, status: 200, body: { status: 'success', data: { rows: [] } } });
  await assert.rejects(fetchDayCandles({ ...args, from: '2026-10-01', to: '2026-10-11' }), (e) => e instanceof AdapterError && e.code === 'http_error');
});

function jobWorld(at = '2026-10-12T22:00:00+05:30') {
  const job = makeJobEnv();
  const clock = makeClock(at);
  const kite = makeFakeKite({ candles: memberCandles(), ohlc: { 'NSE:SYNA': 900.35 }, through: '2026-10-12', now: clock.now });
  const store = makeLocalStore({ dir: job.storeDir, now: clock.now });
  const lines = [];
  const run = (argv = ['--store', 'local']) => main({ argv, env: job.env, print: (l) => lines.push(l), fetchImpl: kite.fetch, now: clock.now, sleep: clock.sleep,
    uuid: makeUuids(), store, provenance: 'synthetic', universeDir: job.universeDir });
  return { job, clock, kite, store, lines, run };
}

test('FETCH-3 in a run, 403 TokenException stops with kite_session and no further requests; 400 InputException fails only that stock', async () => {
  const stop = jobWorld();
  stop.kite.fail({ token: MEMBERS[0].token, status: 403, errorType: 'TokenException' });
  const stopped = await stop.run();
  assert.equal(stopped.ok, false);
  assert.equal(stopped.status, 'failed');
  assert.equal(stopped.errorCode, 'kite_session');
  assert.equal(stop.kite.requests.length, 1, 'no request after the session ended, not even /quote/ohlc');
  assert.equal((await stop.store.getRun(stopped.runId)).status, 'failed');
  const stopLog = await stop.store.getFetchLog({ runId: stopped.runId });
  assert.deepEqual(stopLog.map((e) => [e.instrumentKey, e.outcome, e.errorCode]), [['NSE:EQ:SYN&CO:EQ', 'error', 'kite_session']]);

  const perm = jobWorld();
  perm.kite.fail({ token: MEMBERS[1].token, status: 403, errorType: 'PermissionException' });
  const denied = await perm.run();
  assert.equal(denied.errorCode, 'kite_permission');
  assert.equal(perm.kite.historical().length, 2, 'the run stops at the stock Kite refused');

  const one = jobWorld();
  one.kite.fail({ token: tokenOf('SYN-AUTO'), status: 400, errorType: 'InputException' });
  const partial = await one.run();
  assert.equal(partial.status, 'partial');
  assert.equal(one.kite.historical().length, 4, 'every other stock is still fetched');
  const log = await one.store.getFetchLog({ runId: partial.runId });
  assert.deepEqual(log.map((e) => [e.instrumentKey, e.outcome, e.errorCode]), [
    ['NSE:EQ:SYN&CO:EQ', 'ok', null], ['NSE:EQ:SYN-AUTO:EQ', 'error', 'kite_rejected'], ['NSE:EQ:SYNA:EQ', 'ok', null], ['NSE:EQ:SYNM:EQ', 'ok', null],
  ]);
  assert.equal((await one.store.getSeriesStates()).size, 3);
});

test('FETCH-4 dayChunks are contiguous chunks of at most 1,800 days; a 1,096-day backfill is one request with an exact URL and no oi or continuous', async () => {
  const chunks = dayChunks('2018-01-01', '2026-10-12', KITE_HIST_LIMITS.dayChunkDays);
  assert.equal(chunks[0].from, '2018-01-01');
  assert.equal(chunks[chunks.length - 1].to, '2026-10-12');
  for (let i = 0; i < chunks.length; i += 1) {
    assert.ok(chunks[i].from <= chunks[i].to);
    assert.ok(dayDiff(chunks[i].from, chunks[i].to) + 1 <= 1800, `chunk ${i} spans at most 1,800 days`);
    if (i > 0) assert.equal(chunks[i].from, addDays(chunks[i - 1].to, 1), `chunk ${i} starts the day after chunk ${i - 1}`);
  }
  assert.equal(chunks.length, 2);
  assert.deepEqual(dayChunks('2026-10-12', '2026-10-11'), [], 'an empty range has no chunks');
  assert.deepEqual(dayChunks('2026-10-09', '2026-10-09'), [{ from: '2026-10-09', to: '2026-10-09' }]);
  assert.deepEqual(dayChunks('2026-01-01', '2026-01-10', 4).map((c) => `${c.from}..${c.to}`), ['2026-01-01..2026-01-04', '2026-01-05..2026-01-08', '2026-01-09..2026-01-10']);
  assert.equal(dayChunks('2023-10-12', '2026-10-11').length, 1, 'a 1,096-day backfill fits one chunk');

  assert.equal(historicalDayPath(900001, '2023-10-12', '2026-10-11'), '/instruments/historical/900001/day?from=2023-10-12+00:00:00&to=2026-10-11+23:59:59');
  const clock = makeClock('2026-10-12T22:00:00+05:30');
  const kite = makeFakeKite({ candles: memberCandles(), now: clock.now });
  const got = await fetchDayCandles({ token: 900001, from: '2023-10-12', to: '2026-10-11', auth: AUTH, fetchImpl: kite.fetch,
    pacer: makePacer({ minIntervalMs: 340, now: clock.now, sleep: clock.sleep }), sleep: clock.sleep, now: clock.now });
  assert.equal(got.requests, 1);
  assert.deepEqual(kite.urls(), [`${KITE_ROOT}/instruments/historical/900001/day?from=2023-10-12+00:00:00&to=2026-10-11+23:59:59`]);
  assert.ok(!kite.urls()[0].includes('oi') && !kite.urls()[0].includes('continuous'));
  assert.equal(kite.requests[0].method, 'GET');
  assert.equal(kite.requests[0].kiteVersion, '3');
  assert.ok(kite.requests[0].authorized);
  assert.equal(got.candles[0][0], '2023-10-12T00:00:00+0530');
  assert.equal(got.retrievedAtMs, clock.now());
});

test('FETCH-5 fetchQuoteOhlc asks at most 1,000 keys a request and encodes M&M as M%26M; closeCheckFor gives matches, unchecked or differs', async () => {
  const keys = ['NSE:M&M', ...Array.from({ length: 2499 }, (_, i) => `NSE:SYN${i}`)];
  const clock = makeClock('2026-10-12T22:00:00+05:30');
  const kite = makeFakeKite({ ohlc: { 'NSE:M&M': 3456.7, 'NSE:SYN0': 900.35, 'NSE:SYN1': 900.125, 'NSE:SYN2': null }, now: clock.now });
  const pacer = makePacer({ minIntervalMs: QUOTE_OHLC_LIMITS.minIntervalMs, now: clock.now, sleep: clock.sleep });
  const closes = await fetchQuoteOhlc({ keys, auth: AUTH, fetchImpl: kite.fetch, pacer });
  assert.equal(kite.requests.length, 3);
  assert.deepEqual(kite.requests.map((r) => new URL(r.url).searchParams.getAll('i').length), [1000, 1000, 500]);
  for (const r of kite.requests) assert.equal(r.path, '/quote/ohlc');
  assert.ok(kite.urls()[0].startsWith(`${KITE_ROOT}/quote/ohlc?i=NSE%3AM%26M&i=NSE%3ASYN0&`), 'keys are encodeURIComponent-ed');
  for (let i = 1; i < kite.requests.length; i += 1) assert.ok(kite.requests[i].at - kite.requests[i - 1].at >= 1100);
  assert.equal(closes.size, 2500);
  assert.deepEqual(closes.get('NSE:M&M'), { close: '3456.7' });
  assert.deepEqual(closes.get('NSE:SYN0'), { close: '900.35' });
  assert.deepEqual(closes.get('NSE:SYN1'), { close: null }, 'a close with more than 2 decimals is not a price: no check');
  assert.deepEqual(closes.get('NSE:SYN2'), { close: null });
  assert.deepEqual(closes.get('NSE:SYN9'), { close: null }, 'a key Kite does not answer has no close');

  const bars = [{ sessionDate: '2026-10-08', close: '895.5', closeCheck: 'matches' }, { sessionDate: '2026-10-09', close: '900.35', closeCheck: 'unchecked' }];
  assert.deepEqual(closeCheckFor(bars, '900.35'), { sessionDate: '2026-10-09', closeCheck: 'matches' });
  assert.deepEqual(closeCheckFor(bars, '900.350'), { sessionDate: '2026-10-09', closeCheck: 'matches' }, 'equal by value, not by text');
  assert.deepEqual(closeCheckFor(bars, '895.5'), { sessionDate: '2026-10-09', closeCheck: 'unchecked' }, 'Kite has not rolled over yet');
  assert.deepEqual(closeCheckFor(bars, '882.5'), { sessionDate: '2026-10-09', closeCheck: 'differs' }, 'the bar before matched, so Kite has rolled over');
  assert.equal(closeCheckFor(bars, null), null);
  assert.equal(closeCheckFor([], '900.35'), null);
  const next = [bars[0], { ...bars[1], closeCheck: 'matches' }, { sessionDate: '2026-10-12', close: '886', closeCheck: 'unchecked' }];
  assert.deepEqual(closeCheckFor(next, '882.5'), { sessionDate: '2026-10-12', closeCheck: 'differs' });
  assert.deepEqual(closeCheckFor(next, '882.50'), { sessionDate: '2026-10-12', closeCheck: 'differs' });
  assert.deepEqual(closeCheckFor(next, '900.35'), { sessionDate: '2026-10-12', closeCheck: 'unchecked' });
  // When the bar before S is not known to match its official close, a Kite close equal to neither candle may still be
  // that bar's official close (Kite has not rolled over), so S is not judged.
  for (const before of ['unchecked', 'differs', undefined]) {
    const ambiguous = [{ sessionDate: '2026-10-12', close: '886', ...(before === undefined ? {} : { closeCheck: before }) }, { sessionDate: '2026-10-13', close: '890.1' }];
    assert.deepEqual(closeCheckFor(ambiguous, '882.5'), { sessionDate: '2026-10-13', closeCheck: 'unchecked' }, `bar before ${before}`);
    assert.deepEqual(closeCheckFor(ambiguous, '890.10'), { sessionDate: '2026-10-13', closeCheck: 'matches' }, `bar before ${before}`);
  }
  assert.deepEqual(closeCheckFor([{ date: '2026-10-09', close: '900.35' }], '886'), { sessionDate: '2026-10-09', closeCheck: 'unchecked' }, 'a single bar has no previous close to rule out');
  assert.deepEqual(closeCheckFor([{ date: '2026-10-09', close: '900.35' }], '900.35'), { sessionDate: '2026-10-09', closeCheck: 'matches' });

  kite.fail({ kind: 'ohlc', status: 403, errorType: 'TokenException' });
  await assert.rejects(fetchQuoteOhlc({ keys: ['NSE:SYN0'], auth: AUTH, fetchImpl: kite.fetch, pacer }), (e) => e instanceof AdapterError && e.code === 'kite_session');
});
