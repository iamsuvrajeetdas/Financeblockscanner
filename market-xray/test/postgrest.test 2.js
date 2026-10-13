import './_support/no-network.js';
// PostgREST client tests against the in-memory fake: request shape, batching,
// retries, key redaction, error mapping, paging and price text. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import {
  makePostgrestClient, filterParam, contentRangeTotal, codeFor, RETRY_POLICY, RETRYABLE_STATUS, PAGE_SIZE, UPSERT_BATCH, IN_LIST_MAX, USER_AGENT,
} from '../adapters/supabase/postgrest.js';
import { SUPABASE_URL_FIXED } from '../adapters/supabase/config.js';
import { TABLES } from '../adapters/storage/schema.js';
import { barToRow, rowToBar, canonicalInstant, makeStoredBar } from '../adapters/storage/rows.js';
import { makeSupabaseStore } from '../adapters/storage/supabase-store.js';
import { makeFakePostgrest, FAKE_SECRET } from './_support/fake-postgrest.js';
import { barsFor, stateFor, weekdays, makeClock } from './_support/store-contract.js';

const cols = (t) => [...TABLES[t].columns];

function setup(options = {}, clientOptions = {}) {
  const fake = makeFakePostgrest(options);
  const sleeps = [];
  const client = makePostgrestClient({
    url: SUPABASE_URL_FIXED, secretKey: FAKE_SECRET, fetchImpl: fake.fetch, sleep: async (ms) => { sleeps.push(ms); }, random: () => 0.5, ...clientOptions,
  });
  return { fake, client, sleeps };
}

const barRows = (n, from = '2021-01-01') => barsFor(weekdays(from, n)).map((b) => barToRow('NSE:EQ:HINDALCO:EQ', 1, b));

async function codeOf(promise) {
  try { await promise; } catch (error) { return error; }
  throw new Error('expected a rejection');
}

test('STORE-1 request shape: apikey only, profiles, user agent, exact on_conflict, columns and Prefer, encoded filters', async () => {
  const { fake, client } = setup();
  assert.equal(client.host, 'zvxgvakamywpuqpwxjij.supabase.co');
  assert.equal(client.schema, 'market_xray');
  await client.selectAll('bar_series', { filters: [{ column: 'symbol', op: 'eq', value: 'M&M' }], order: 'instrument_key.asc' });
  const get = fake.requests[0];
  assert.equal(get.method, 'GET');
  assert.equal(get.url, `${SUPABASE_URL_FIXED}/rest/v1/bar_series?select=*&symbol=eq.M%26M&order=instrument_key.asc`);
  assert.equal(get.headers.apikey, FAKE_SECRET);
  assert.equal(get.headers.authorization, undefined, 'never an Authorization header');
  assert.equal(get.headers['accept-profile'], 'market_xray');
  assert.equal(get.headers['content-profile'], undefined);
  assert.equal(get.headers['user-agent'], USER_AGENT);
  assert.equal(get.headers['content-type'], 'application/json');
  assert.deepEqual([get.headers['range-unit'], get.headers.range, get.headers.prefer], ['items', '0-999', 'count=exact']);

  fake.clearRequests();
  const rows = barRows(2);
  await client.upsert('daily_bars', rows, { onConflict: TABLES.daily_bars.key, columns: cols('daily_bars') });
  const post = fake.requests[0];
  assert.equal(post.method, 'POST');
  assert.equal(post.search, `?on_conflict=instrument_key,series_version,session_date&columns=${cols('daily_bars').join(',')}`);
  assert.equal(post.headers.prefer, 'resolution=merge-duplicates,return=minimal');
  assert.equal(post.headers['content-profile'], 'market_xray');
  assert.equal(post.headers['accept-profile'], undefined);
  assert.equal(post.headers.authorization, undefined);

  fake.clearRequests();
  await client.insert('fetch_runs', [{ run_id: '11111111-1111-4111-8111-111111111111', job: 'history', status: 'running', started_at: '2026-10-12T16:30:00.000Z', lease_until: '2026-10-12T17:00:00.000Z', finished_at: null, source_version: 'history-1', args: {}, counts: {}, error_code: null }], { columns: cols('fetch_runs') });
  await client.update('fetch_runs', { filters: [{ column: 'job', op: 'eq', value: 'history' }], values: { lease_until: '2026-10-12T17:30:00.000Z' } });
  await client.remove('daily_bars', { filters: [{ column: 'session_date', op: 'gte', value: '1900-01-01' }] });
  await client.count('daily_bars');
  await client.rpc('storage_sizes');
  const [insert, patch, del, head, rpc] = fake.requests;
  assert.deepEqual([insert.method, insert.search, insert.headers.prefer], ['POST', `?columns=${cols('fetch_runs').join(',')}`, 'return=minimal']);
  assert.deepEqual([patch.method, patch.search, patch.headers.prefer, patch.headers['content-profile']], ['PATCH', '?job=eq.history', 'return=minimal,count=exact', 'market_xray']);
  assert.deepEqual([del.method, del.search, del.headers.prefer, del.headers['content-profile']], ['DELETE', '?session_date=gte.1900-01-01', 'return=minimal,count=exact', 'market_xray']);
  assert.deepEqual([head.method, head.headers['accept-profile'], head.headers.prefer], ['HEAD', 'market_xray', 'count=exact']);
  assert.deepEqual([rpc.method, rpc.url, rpc.headers['content-profile']], ['POST', `${SUPABASE_URL_FIXED}/rest/v1/rpc/storage_sizes`, 'market_xray']);
  for (const r of fake.requests) {
    assert.equal(r.headers.apikey, FAKE_SECRET);
    assert.equal(r.headers.authorization, undefined);
    assert.equal(r.headers['user-agent'], USER_AGENT);
  }
  assert.ok(fake.requests.length > 0);
  for (const r of [get, post, ...fake.requests]) assert.equal(r.redirect, 'error', `${r.method} ${r.path}: a redirect is never followed, so apikey never reaches another host`);

  assert.equal(filterParam({ column: 'symbol', op: 'in', value: ['M&M', 'a"b', 'c\\d'] }), 'symbol=in.(%22M%26M%22,%22a%5C%22b%22,%22c%5C%5Cd%22)');
  assert.equal(decodeURIComponent(filterParam({ column: 'symbol', op: 'in', value: ['a"b', 'c\\d'] })), 'symbol=in.("a\\"b","c\\\\d")');
  assert.equal(filterParam({ column: 'missing_in_source_since', op: 'is', value: null }), 'missing_in_source_since=is.null');
  assert.equal(filterParam({ column: 'instrument_key', op: 'not.is', value: null }), 'instrument_key=not.is.null');
  assert.throws(() => filterParam({ column: 'Bad-Name', op: 'eq', value: 'x' }), TypeError);
  assert.throws(() => filterParam({ column: 'symbol', op: 'like', value: 'x' }), TypeError);
  assert.throws(() => filterParam({ column: 'symbol', op: 'is', value: 'x' }), TypeError);
  assert.throws(() => filterParam({ column: 'symbol', op: 'eq', value: null }), TypeError);
  assert.throws(() => filterParam({ column: 'symbol', op: 'in', value: Array.from({ length: IN_LIST_MAX + 1 }, (_, i) => `S${i}`) }), TypeError);
  await assert.rejects(client.selectAll('bar_series', {}), /needs an order/);
  await assert.rejects(client.remove('daily_bars', { filters: [] }), TypeError);
  await assert.rejects(client.update('daily_bars', { filters: [], values: { close_check: 'matches' } }), TypeError);
  assert.throws(() => makePostgrestClient({ url: SUPABASE_URL_FIXED, secretKey: FAKE_SECRET }), /needs fetchImpl/);
  for (const url of ['https://example.com', 'https://other.supabase.co', 'http://zvxgvakamywpuqpwxjij.supabase.co']) {
    assert.throws(() => makePostgrestClient({ url, secretKey: FAKE_SECRET, fetchImpl: fake.fetch }), (e) => e.code === 'config_invalid', url);
  }
  assert.deepEqual([PAGE_SIZE, UPSERT_BATCH, IN_LIST_MAX], [1000, 500, 100]);
  assert.deepEqual(RETRY_POLICY, { maxAttempts: 5, baseDelayMs: 500, maxDelayMs: 8000, maxRetryAfterMs: 30000, timeoutMs: 30000 });
});

test('STORE-2 1,201 rows go as three POSTs of 500, 500 and 201 with identical keys; empty lists send nothing; bad rows fail before sending', async () => {
  const { fake, client } = setup();
  const rows = barRows(1201);
  assert.deepEqual(await client.upsert('daily_bars', rows, { onConflict: TABLES.daily_bars.key, columns: cols('daily_bars') }), { written: 1201, requests: 3 });
  const posts = fake.requestsTo('daily_bars', 'POST');
  assert.deepEqual(posts.map((p) => JSON.parse(p.body).length), [500, 500, 201]);
  const expected = cols('daily_bars').sort().join(',');
  for (const p of posts) for (const row of JSON.parse(p.body)) assert.equal(Object.keys(row).sort().join(','), expected);
  assert.equal(fake.tables.daily_bars.length, 1201);
  fake.clearRequests();
  assert.deepEqual(await client.upsert('daily_bars', [], { onConflict: TABLES.daily_bars.key, columns: cols('daily_bars') }), { written: 0, requests: 0 });
  assert.deepEqual(await client.insert('daily_bars', [], { columns: cols('daily_bars') }), { written: 0 });
  const extra = barRows(3);
  extra[2] = { ...extra[2], note: 'x' };
  await assert.rejects(client.upsert('daily_bars', extra, { onConflict: TABLES.daily_bars.key, columns: cols('daily_bars') }), /row 2 must have exactly the columns/);
  const missing = barRows(3);
  delete missing[1].volume;
  await assert.rejects(client.insert('daily_bars', missing, { columns: cols('daily_bars') }), TypeError);
  assert.equal(fake.requests.length, 0, 'nothing was sent');
});

test('STORE-3 retries: jittered backoff and Retry-After; thrown errors retried; client errors never retried; exhaustion and timeouts', async () => {
  const { fake, client, sleeps } = setup();
  const one = barRows(1);
  const write = () => client.upsert('daily_bars', one, { onConflict: TABLES.daily_bars.key, columns: cols('daily_bars') });
  fake.inject({ method: 'POST', path: 'daily_bars', status: 503, body: { message: 'busy' } });
  fake.inject({ method: 'POST', path: 'daily_bars', status: 429, body: { message: 'slow down' }, headers: { 'Retry-After': '2' } });
  await write();
  assert.deepEqual(sleeps, [375, 2000]);
  assert.equal(fake.requestsTo('daily_bars', 'POST').length, 3);

  sleeps.length = 0;
  fake.inject({ method: 'POST', path: 'daily_bars', error: new TypeError('fetch failed') });
  await write();
  assert.deepEqual(sleeps, [375], 'a thrown fetch error is retried');

  sleeps.length = 0;
  fake.inject({ method: 'POST', path: 'daily_bars', status: 429, headers: { 'Retry-After': '120' } });
  await write();
  assert.deepEqual(sleeps, [30000], 'Retry-After is capped at 30 s');

  // fetch with redirect 'error' rejects a 3xx this way; it is refused at once, never retried.
  sleeps.length = 0;
  fake.clearRequests();
  fake.inject({ method: 'POST', path: 'daily_bars', error: new TypeError('fetch failed', { cause: new Error('unexpected redirect') }) });
  const redirected = await codeOf(write());
  assert.equal(redirected.code, 'http_error');
  assert.match(redirected.message, /redirect, which is not followed/);
  assert.deepEqual([fake.requests.length, sleeps], [1, []]);

  for (const status of [400, 401, 403, 404, 405, 406, 409]) {
    sleeps.length = 0;
    fake.clearRequests();
    fake.inject({ method: 'POST', path: 'daily_bars', status, body: { message: `refused ${status}` } });
    await assert.rejects(write());
    assert.equal(fake.requests.length, 1, `${status} is not retried`);
    assert.deepEqual(sleeps, []);
  }
  for (const status of [408, 500, 502, 504, 520, 524]) assert.ok(RETRYABLE_STATUS.includes(status));

  sleeps.length = 0;
  fake.clearRequests();
  fake.inject({ method: 'POST', path: 'daily_bars', status: 503, body: { message: 'still busy' }, times: 5 });
  const exhausted = await codeOf(write());
  assert.equal(exhausted.code, 'retry_exhausted');
  assert.equal(exhausted.status, 503);
  assert.equal(fake.requests.length, 5);
  assert.deepEqual(sleeps, [375, 750, 1500, 3000]);

  const slow = setup({}, { policy: { timeoutMs: 20, maxAttempts: 2 } });
  slow.fake.inject({ path: 'bar_series', hang: true, times: 2 });
  const timedOut = await codeOf(slow.client.selectAll('bar_series', { order: 'instrument_key.asc' }));
  assert.equal(timedOut.code, 'network_error');
  assert.match(timedOut.message, /no answer within 20 ms/);
  assert.equal(slow.fake.requests.length, 2);
});

test('STORE-4 no key appears in errors or in the client, even when a body or a fetch rejection echoes it', async () => {
  const { fake, client } = setup();
  const checkClean = (value, label) => {
    for (const text of [value?.message, String(value), JSON.stringify(value), inspect(value, { depth: 5, showHidden: true })]) {
      assert.ok(!String(text).includes(FAKE_SECRET), `${label}: the full key leaked`);
      assert.ok(!String(text).includes(FAKE_SECRET.slice(0, 20)), `${label}: a key prefix leaked`);
    }
  };
  fake.inject({ path: 'bar_series', status: 400, body: { code: 'XX000', message: `bad key ${FAKE_SECRET} and token abc123:def456` } });
  const echoed = await codeOf(client.selectAll('bar_series', { order: 'instrument_key.asc' }));
  assert.equal(echoed.code, 'http_error');
  assert.match(echoed.message, /\[redacted\]/);
  assert.ok(!echoed.message.includes('abc123:def456'));
  checkClean(echoed, 'echoed body');
  fake.inject({ path: 'bar_series', status: 400, body: { message: `prefix ${FAKE_SECRET.slice(0, 22)}` } });
  checkClean(await codeOf(client.selectAll('bar_series', { order: 'instrument_key.asc' })), 'key prefix in body');
  fake.inject({ path: 'bar_series', error: new Error(`connect failed with apikey=${FAKE_SECRET}`), times: 5 });
  const thrown = await codeOf(client.selectAll('bar_series', { order: 'instrument_key.asc' }));
  assert.equal(thrown.code, 'network_error');
  assert.equal(thrown.cause, undefined, 'the fetch error is not attached');
  checkClean(thrown, 'fetch rejection');
  checkClean(client, 'client');
  assert.ok(!inspect(client, { showHidden: true, depth: 5 }).includes(FAKE_SECRET));
  const badKey = makePostgrestClient({ url: SUPABASE_URL_FIXED, secretKey: 'sb_secret_notTheRightKeyAtAll000000000000', fetchImpl: fake.fetch, sleep: async () => {} });
  const rejected = await codeOf(badKey.count('daily_bars'));
  assert.equal(rejected.code, 'auth_rejected');
  assert.ok(!rejected.message.includes('notTheRightKey'));
});

test('STORE-5 error mapping for PostgREST and PostgreSQL codes', async () => {
  const { fake, client } = setup();
  const cases = [
    [406, 'PGRST106', 'schema_not_exposed', /Exposed schemas/],
    [404, '42P01', 'table_missing', /001_init\.sql/],
    [404, 'PGRST205', 'table_missing', /001_init\.sql/],
    [400, 'PGRST204', 'migration_mismatch', /001/],
    [400, '42703', 'migration_mismatch', /001/],
    [403, '42501', 'permission_denied', /grant/],
    [405, '25006', 'read_only', /500 MB/],
    [401, 'PGRST301', 'auth_rejected', /secret:set/],
    [401, 'PGRST302', 'auth_rejected', /secret:set/],
    [400, 'XX000', 'http_error', /SPEC\.md#adp-http_error/],
  ];
  for (const [status, pgCode, code, hint] of cases) {
    fake.inject({ path: 'daily_bars', status, body: { code: pgCode, message: `failure ${pgCode}` } });
    const error = await codeOf(client.selectAll('daily_bars', { order: 'session_date.asc' }));
    assert.equal(error.code, code, pgCode);
    assert.equal(error.name, 'AdapterError');
    assert.equal(error.pgCode, pgCode);
    assert.equal(error.status, status);
    assert.match(error.message, hint, pgCode);
    assert.match(error.message, new RegExp(`\\(HTTP ${status}, ${pgCode}\\)`));
    assert.match(error.message, new RegExp(`See SPEC\\.md#adp-${code}$`));
  }
  assert.equal((await codeOf(client.rpc('missing_fn'))).code, 'http_error');
  const dup = makeFakePostgrest();
  const c2 = makePostgrestClient({ url: SUPABASE_URL_FIXED, secretKey: FAKE_SECRET, fetchImpl: dup.fetch, sleep: async () => {} });
  dup.inject({ method: 'POST', path: 'fetch_runs', status: 409, body: { message: 'duplicate' } });
  const row = { run_id: '11111111-1111-4111-8111-111111111111', job: 'history', status: 'running', started_at: '2026-10-12T16:30:00.000Z', lease_until: '2026-10-12T17:00:00.000Z', finished_at: null, source_version: 'history-1', args: {}, counts: {}, error_code: null };
  const e409 = await codeOf(c2.insert('fetch_runs', [row], { columns: cols('fetch_runs') }));
  assert.deepEqual([e409.code, e409.pgCode], ['http_error', '23505']);
  assert.equal((await codeOf(client.selectAll('no_such_table', { order: 'x.asc' }))).code, 'table_missing');
  const wrongSchema = makePostgrestClient({ url: SUPABASE_URL_FIXED, secretKey: FAKE_SECRET, schema: 'public', fetchImpl: fake.fetch, sleep: async () => {} });
  assert.equal((await codeOf(wrongSchema.count('daily_bars'))).code, 'schema_not_exposed');
  assert.deepEqual([codeFor(401, undefined), codeFor(500, undefined)], ['auth_rejected', 'http_error']);
});

test('STORE-6 paging counts received rows, verifies the counted total, and reads an empty table in one request', async () => {
  const { fake, client } = setup({ pageCap: 500 });
  for (let i = 0; i < 1234; i += 1) {
    const symbol = `S${String(i).padStart(4, '0')}`;
    fake.tables.bar_series.push({ instrument_key: `NSE:EQ:${symbol}:EQ`, symbol, instrument_token: i + 1 });
  }
  const rows = await client.selectAll('bar_series', { order: 'instrument_key.asc' });
  assert.equal(rows.length, 1234);
  assert.equal(new Set(rows.map((r) => r.symbol)).size, 1234);
  assert.deepEqual(fake.requests.map((r) => r.headers.range), ['0-999', '500-1499', '1000-1999']);
  assert.deepEqual(fake.requests.map((r) => r.headers.prefer), ['count=exact', undefined, undefined]);
  fake.clearRequests();
  fake.state.countBias = 1;
  const mismatch = await codeOf(client.selectAll('bar_series', { order: 'instrument_key.asc' }));
  assert.equal(mismatch.code, 'row_count_mismatch');
  assert.match(mismatch.message, /read 1234 rows but the service counted 1235/);
  fake.state.countBias = 0;
  fake.clearRequests();
  assert.deepEqual(await client.selectAll('daily_bars', { order: 'session_date.asc' }), []);
  assert.equal(fake.requests.length, 1);
  const big = setup();
  for (let i = 0; i < 2345; i += 1) big.fake.tables.bar_series.push({ instrument_key: `NSE:EQ:X${i}:EQ`, symbol: `X${i}` });
  assert.equal((await big.client.selectAll('bar_series', { order: 'instrument_key.asc' })).length, 2345);
  assert.equal(big.fake.requests.length, 3);
  assert.equal(contentRangeTotal('0-999/2345'), 2345);
  assert.equal(contentRangeTotal('*/0'), 0);
  assert.equal(contentRangeTotal('0-9/*'), null);
});

test('STORE-7 price columns round-trip as exact strings; a JSON number in a price column is refused', async () => {
  const fake = makeFakePostgrest();
  const client = makePostgrestClient({ url: SUPABASE_URL_FIXED, secretKey: FAKE_SECRET, fetchImpl: fake.fetch, sleep: async () => {} });
  const store = makeSupabaseStore({ client, now: makeClock().now });
  const prices = [['295.3333', '300', '0.05', '1.10'], ['882.5', '900.35', '880.00000001', '899.99999999'], ['12345678.12345678', '12345679', '1', '12345678.9']];
  const inputs = barsFor(weekdays('2026-09-01', 3)).map((b, i) => ({ ...b, open: prices[i][0], high: prices[i][1], low: prices[i][2], close: prices[i][3] }));
  await store.replaceSeries({ state: stateFor('HINDALCO', inputs), bars: inputs });
  assert.deepEqual(fake.tables.daily_bars.map((r) => [r.open, r.high, r.low, r.close]), prices);
  const { bars } = await store.getBars({ instrumentKey: 'NSE:EQ:HINDALCO:EQ', include: 'all' });
  assert.deepEqual(bars.map((b) => [b.open, b.high, b.low, b.close]), prices);
  assert.deepEqual(bars, inputs.map((b) => makeStoredBar(b)));
  assert.equal(fake.tables.daily_bars[0].first_retrieved_at, '2026-10-12T16:30:00+00:00', 'the fake prints timestamps as PostgreSQL does');
  fake.tables.daily_bars[0].open = 295.3333;
  await assert.rejects(store.getBars({ instrumentKey: 'NSE:EQ:HINDALCO:EQ', include: 'all' }), (error) => {
    assert.equal(error.code, 'bad_price');
    assert.match(error.message, /price columns are text/);
    return true;
  });
  const row = barToRow('NSE:EQ:HINDALCO:EQ', 1, inputs[0]);
  assert.throws(() => rowToBar({ ...row, close: 1.1 }), /price columns are text/);
  assert.throws(() => barToRow('NSE:EQ:HINDALCO:EQ', 1, { ...inputs[0], open: '0295.3' }), (e) => e.code === 'bad_price');
  assert.throws(() => barToRow('NSE:EQ:HINDALCO:EQ', 1, { ...inputs[0], open: '1.123456789' }), (e) => e.code === 'price_bounds');
  assert.equal(canonicalInstant('2026-10-12T16:30:00.12+00:00'), '2026-10-12T16:30:00.120Z');
  assert.equal(canonicalInstant('2026-10-12T16:30:00.123456+00:00'), '2026-10-12T16:30:00.123Z');
  assert.equal(canonicalInstant('2026-10-12T22:00:00+05:30'), '2026-10-12T16:30:00.000Z');
});
