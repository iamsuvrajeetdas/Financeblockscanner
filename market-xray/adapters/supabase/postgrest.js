// A small PostgREST client for schema market_xray of the one Supabase project.
// The secret key travels only in the `apikey` header (never Authorization),
// redirects are never followed (fetch would forward `apikey` to the new host),
// every request is bounded by a timeout, transient failures are retried with
// capped, jittered backoff, and errors are mapped to adapter codes with the key
// redacted. The client keeps the key in a closure: inspecting it shows none.
import { AdapterError } from '../errors.js';
import { checkSupabaseSecret, checkSupabaseUrl } from './config.js';

export const RETRY_POLICY = Object.freeze({ maxAttempts: 5, baseDelayMs: 500, maxDelayMs: 8000, maxRetryAfterMs: 30000, timeoutMs: 30000 });
export const RETRYABLE_STATUS = Object.freeze([408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
export const PAGE_SIZE = 1000;
export const UPSERT_BATCH = 500;
export const IN_LIST_MAX = 100;
export const USER_AGENT = 'market-xray-storage/1 (node)';

const NAME = /^[a-z_][a-z0-9_]*$/;
const FILTER_OPS = Object.freeze(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'is', 'not.is']);

function checkName(name, what) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new TypeError(`${what} must match ^[a-z_][a-z0-9_]*$`);
  return name;
}

function checkNames(list, what) {
  const names = typeof list === 'string' ? list.split(',') : list;
  if (!Array.isArray(names) || names.length === 0) throw new TypeError(`${what} must name at least one column`);
  return names.map((n) => checkName(n, what));
}

function encodeValue(value, column) {
  if (typeof value === 'string') return encodeURIComponent(value);
  if (typeof value === 'number' && Number.isFinite(value)) return encodeURIComponent(String(value));
  if (typeof value === 'boolean') return String(value);
  throw new TypeError(`filter on ${column} needs a string, finite number or boolean value`);
}

/**
 * One filter as a query-string pair.
 * @param {{ column: string, op: string, value: unknown }} filter
 */
export function filterParam(filter) {
  if (typeof filter !== 'object' || filter === null) throw new TypeError('a filter is { column, op, value }');
  const column = checkName(filter.column, 'filter column');
  const { op, value } = filter;
  if (!FILTER_OPS.includes(op)) throw new TypeError(`filter op must be one of ${FILTER_OPS.join(' ')}`);
  if (op === 'is' || op === 'not.is') {
    if (value !== null && value !== true && value !== false) throw new TypeError(`filter ${op} on ${column} takes null, true or false`);
    return `${column}=${op}.${String(value)}`;
  }
  if (op === 'in') {
    if (!Array.isArray(value)) throw new TypeError(`filter in on ${column} takes an array`);
    if (value.length > IN_LIST_MAX) throw new TypeError(`filter in on ${column} takes at most ${IN_LIST_MAX} values; split the request`);
    const items = value.map((v) => {
      if (typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) throw new TypeError(`filter in on ${column} takes strings or finite numbers`);
      const quoted = `"${String(v).split('\\').join('\\\\').split('"').join('\\"')}"`;
      return encodeURIComponent(quoted);
    });
    return `${column}=in.(${items.join(',')})`;
  }
  return `${column}=${op}.${encodeValue(value, column)}`;
}

function filterQuery(filters = []) {
  if (!Array.isArray(filters)) throw new TypeError('filters must be an array');
  return filters.map(filterParam);
}

function orderParam(order) {
  if (order === undefined || order === null || order === '') throw new TypeError('selectAll needs an order, e.g. "session_date.asc", so pages are stable');
  const parts = Array.isArray(order) ? order : String(order).split(',');
  for (const part of parts) {
    const m = /^([a-z_][a-z0-9_]*)\.(asc|desc)$/.exec(part);
    if (!m) throw new TypeError('order parts must be <column>.asc or <column>.desc');
  }
  return `order=${parts.join(',')}`;
}

function selectParam(select) {
  if (select === '*') return 'select=*';
  return `select=${checkNames(select, 'select').join(',')}`;
}

/** The counted total of a Content-Range header ('a-b/total' or '*\/total'); null when absent or not counted. */
export function contentRangeTotal(header) {
  if (typeof header !== 'string') return null;
  const m = /^\s*(?:\d+-\d+|\*)\/(\d+|\*)\s*$/.exec(header);
  return m && m[1] !== '*' ? Number(m[1]) : null;
}

/** Rows a write touched: the counted total, else the size of the returned range, else 0. */
function affectedRows(header) {
  const total = contentRangeTotal(header);
  if (total !== null) return total;
  const m = typeof header === 'string' ? /^\s*(\d+)-(\d+)\//.exec(header) : null;
  return m ? Number(m[2]) - Number(m[1]) + 1 : 0;
}

/** Map a PostgREST/PostgreSQL error to an adapter code. */
export function codeFor(status, pgCode) {
  if (status === 401 || pgCode === 'PGRST301' || pgCode === 'PGRST302') return 'auth_rejected';
  if (pgCode === 'PGRST106') return 'schema_not_exposed';
  if (pgCode === '42P01' || pgCode === 'PGRST205') return 'table_missing';
  if (pgCode === 'PGRST204' || pgCode === '42703') return 'migration_mismatch';
  if (pgCode === '42501') return 'permission_denied';
  if (pgCode === '25006') return 'read_only';
  return 'http_error';
}

const HINTS = Object.freeze({
  auth_rejected: 'Check SUPABASE_SECRET_KEY in ~/.config/market-xray/supabase.env, or rotate it with npm run secret:set -- supabase.',
  schema_not_exposed: 'Add market_xray in Supabase Integrations > Data API > Settings > Exposed schemas, then retry.',
  table_missing: 'Apply storage/migrations/001_init.sql, then 002_scan_calls.sql, in the Supabase SQL editor (see STORAGE.md).',
  migration_mismatch: 'Compare the database with storage/migrations/001_init.sql and 002_scan_calls.sql; this code expects migration 002.',
  permission_denied: 'Run the grant statements of storage/migrations/001_init.sql and 002_scan_calls.sql again.',
  read_only: 'Free space with npm run storage:purge or move to a paid plan; the free plan turns read-only above 500 MB.',
  retry_exhausted: 'Try again later; the project may be paused or busy.',
  network_error: 'Check the internet connection and that the project is not paused (the free plan pauses after a week without activity).',
  redirect: 'Check SUPABASE_URL; only the project host itself is contacted, and a redirect is never followed so the key cannot reach another host.',
});

/**
 * True when fetch refused to follow a redirect (`redirect: 'error'`). Node's
 * fetch rejects with TypeError('fetch failed') whose cause reads 'unexpected redirect'.
 */
export function isRedirectRefusal(error) {
  return error?.cause?.message === 'unexpected redirect';
}

async function readBody(res) {
  try {
    const text = await res.text();
    try { return JSON.parse(text); } catch { return { message: text.slice(0, 200) }; }
  } catch {
    return {};
  }
}

async function discard(res) {
  try { await res.arrayBuffer(); } catch { /* the body is not needed */ }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @typedef {{ column: string, op: string, value: unknown }} Filter
 * @typedef {Readonly<{
 *   host: string, schema: string,
 *   selectAll(table: string, options: { select?: string | string[], filters?: Filter[], order: string | string[] }): Promise<object[]>,
 *   upsert(table: string, rows: object[], options: { onConflict: string | string[], columns: string[] }): Promise<{ written: number, requests: number }>,
 *   insert(table: string, rows: object[], options: { columns: string[] }): Promise<{ written: number }>,
 *   update(table: string, options: { filters: Filter[], values: object }): Promise<{ updated: number }>,
 *   remove(table: string, options: { filters: Filter[] }): Promise<{ deleted: number }>,
 *   count(table: string, options?: { filters?: Filter[] }): Promise<number>,
 *   rpc(fn: string, args?: object): Promise<unknown>,
 * }>} PostgrestClient
 */

/**
 * @param {{ url: string, secretKey: string, schema?: string, fetchImpl: typeof fetch, sleep?: (ms: number) => Promise<unknown>,
 *   random?: () => number, now?: () => number, policy?: Partial<typeof RETRY_POLICY> }} options
 * @returns {PostgrestClient}
 */
export function makePostgrestClient({ url, secretKey, schema = 'market_xray', fetchImpl, sleep = defaultSleep, random = Math.random, now = Date.now, policy } = /** @type {any} */ ({})) {
  if (typeof fetchImpl !== 'function') throw new TypeError('makePostgrestClient needs fetchImpl; there is no default, so nothing reaches the network by accident');
  const checkedUrl = checkSupabaseUrl(url);
  if (!checkedUrl.ok) throw new AdapterError({ code: 'config_invalid', area: 'Supabase client', problem: checkedUrl.problem, secrets: [secretKey] });
  const checkedKey = checkSupabaseSecret(secretKey);
  if (!checkedKey.ok) throw new AdapterError({ code: 'config_invalid', area: 'Supabase client', problem: `SUPABASE_SECRET_KEY: ${checkedKey.problem}`, secrets: [secretKey] });
  checkName(schema, 'schema');
  const p = { ...RETRY_POLICY, ...(policy ?? {}) };
  const base = `${checkedUrl.value}/rest/v1`;
  const host = new URL(checkedUrl.value).host;
  const secrets = [secretKey];

  const delayFor = (attempt, retryAfter) => {
    if (retryAfter !== null && retryAfter !== undefined && retryAfter !== '') {
      const seconds = Number(retryAfter);
      if (Number.isFinite(seconds) && seconds >= 0) return Math.min(p.maxRetryAfterMs, seconds * 1000);
      const at = Date.parse(retryAfter);
      if (Number.isFinite(at)) return Math.min(p.maxRetryAfterMs, Math.max(0, at - now()));
    }
    return Math.min(p.maxDelayMs, p.baseDelayMs * 2 ** (attempt - 1)) * (0.5 + random() / 2);
  };

  /** Send one request with retries. Returns a 2xx response, or a 416 when `allow416`. */
  async function send(method, path, { query = [], headers = {}, body, allow416 = false, area } = {}) {
    const target = `${base}/${path}${query.length > 0 ? `?${query.join('&')}` : ''}`;
    const profile = method === 'GET' || method === 'HEAD' ? { 'Accept-Profile': schema } : { 'Content-Profile': schema };
    const allHeaders = { apikey: secretKey, ...profile, 'Content-Type': 'application/json', 'User-Agent': USER_AGENT, ...headers };
    const where = area ?? `Supabase ${method} ${path}`;
    for (let attempt = 1; ; attempt += 1) {
      let res;
      try {
        res = await fetchImpl(target, { method, headers: allHeaders, body, redirect: 'error', signal: AbortSignal.timeout(p.timeoutMs) });
      } catch (error) {
        if (isRedirectRefusal(error)) {
          throw new AdapterError({ code: 'http_error', area: where, problem: 'the service answered with a redirect, which is not followed', hint: HINTS.redirect, secrets });
        }
        if (attempt >= p.maxAttempts) {
          const reason = error?.name === 'TimeoutError' ? `no answer within ${p.timeoutMs} ms` : String(error?.message ?? error);
          throw new AdapterError({ code: 'network_error', area: where, problem: `request failed after ${attempt} attempts: ${reason}`, hint: HINTS.network_error, secrets });
        }
        await sleep(delayFor(attempt, null));
        continue;
      }
      if (res.status >= 200 && res.status < 300) return res;
      if (allow416 && res.status === 416) return res;
      if (RETRYABLE_STATUS.includes(res.status)) {
        if (attempt < p.maxAttempts) {
          const retryAfter = res.headers?.get?.('retry-after') ?? null;
          await discard(res);
          await sleep(delayFor(attempt, retryAfter));
          continue;
        }
        const errorBody = await readBody(res);
        throw new AdapterError({
          code: 'retry_exhausted', area: where, problem: `still failing after ${attempt} attempts: ${String(errorBody.message ?? 'no message')}`,
          status: res.status, pgCode: typeof errorBody.code === 'string' ? errorBody.code : undefined, hint: HINTS.retry_exhausted, secrets,
        });
      }
      const errorBody = await readBody(res);
      let pgCode = typeof errorBody.code === 'string' ? errorBody.code : undefined;
      if (res.status === 409 && pgCode === undefined) pgCode = '23505';
      const code = codeFor(res.status, pgCode);
      throw new AdapterError({
        code, area: where, problem: String(errorBody.message ?? `the service answered ${res.status}`),
        status: res.status, pgCode, hint: HINTS[code], secrets,
      });
    }
  }

  async function json(res, where) {
    try {
      return await res.json();
    } catch {
      throw new AdapterError({ code: 'http_error', area: where, problem: 'the answer was not JSON', status: res.status, secrets });
    }
  }

  async function selectAll(table, { select = '*', filters = [], order } = /** @type {any} */ ({})) {
    checkName(table, 'table');
    const query = [selectParam(select), ...filterQuery(filters), orderParam(order)];
    const where = `Supabase GET ${table}`;
    const rows = [];
    let total = null;
    let offset = 0;
    for (let page = 0; ; page += 1) {
      const headers = { 'Range-Unit': 'items', Range: `${offset}-${offset + PAGE_SIZE - 1}` };
      if (page === 0) headers.Prefer = 'count=exact';
      const res = await send('GET', table, { query, headers, allow416: page > 0, area: where });
      if (res.status === 416) { await discard(res); break; }
      if (page === 0) {
        total = contentRangeTotal(res.headers?.get?.('content-range') ?? null);
        if (total === null) {
          await discard(res);
          throw new AdapterError({ code: 'http_error', area: where, problem: 'the service did not count the rows (no Content-Range total)', status: res.status, secrets });
        }
      }
      const got = await json(res, where);
      if (!Array.isArray(got)) throw new AdapterError({ code: 'http_error', area: where, problem: 'the answer was not a list of rows', status: res.status, secrets });
      for (const row of got) rows.push(row);
      offset += got.length;
      if (got.length === 0 || offset >= /** @type {number} */ (total)) break;
    }
    if (offset !== total) {
      throw new AdapterError({
        code: 'row_count_mismatch', area: where, problem: `read ${offset} rows but the service counted ${total}`,
        hint: 'Retry; if it repeats, another process is changing the table during the read.', secrets,
      });
    }
    return rows;
  }

  function checkRows(table, rows, columns) {
    if (!Array.isArray(rows)) throw new TypeError(`${table}: rows must be an array`);
    const expected = [...columns].sort().join(',');
    rows.forEach((row, i) => {
      if (typeof row !== 'object' || row === null || Array.isArray(row)) throw new TypeError(`${table}: row ${i} is not an object`);
      const keys = Object.keys(row).sort().join(',');
      if (keys !== expected) throw new TypeError(`${table}: row ${i} must have exactly the columns ${columns.join(', ')}`);
    });
  }

  async function upsert(table, rows, { onConflict, columns } = /** @type {any} */ ({})) {
    checkName(table, 'table');
    const conflict = checkNames(onConflict, 'onConflict');
    const cols = checkNames(columns, 'columns');
    checkRows(table, rows, cols);
    let written = 0;
    let requests = 0;
    for (let i = 0; i < rows.length; i += UPSERT_BATCH) {
      const batch = rows.slice(i, i + UPSERT_BATCH);
      const res = await send('POST', table, {
        query: [`on_conflict=${conflict.join(',')}`, `columns=${cols.join(',')}`],
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(batch),
      });
      await discard(res);
      written += batch.length;
      requests += 1;
    }
    return { written, requests };
  }

  async function insert(table, rows, { columns } = /** @type {any} */ ({})) {
    checkName(table, 'table');
    const cols = checkNames(columns, 'columns');
    checkRows(table, rows, cols);
    let written = 0;
    for (let i = 0; i < rows.length; i += UPSERT_BATCH) {
      const batch = rows.slice(i, i + UPSERT_BATCH);
      const res = await send('POST', table, { query: [`columns=${cols.join(',')}`], headers: { Prefer: 'return=minimal' }, body: JSON.stringify(batch) });
      await discard(res);
      written += batch.length;
    }
    return { written };
  }

  function requireFilters(table, filters, what) {
    if (!Array.isArray(filters) || filters.length === 0) throw new TypeError(`${what} on ${table} needs at least one filter; whole-table writes are refused`);
    return filterQuery(filters);
  }

  async function update(table, { filters, values } = /** @type {any} */ ({})) {
    checkName(table, 'table');
    const query = requireFilters(table, filters, 'update');
    if (typeof values !== 'object' || values === null || Array.isArray(values) || Object.keys(values).length === 0) throw new TypeError(`update on ${table} needs values`);
    for (const key of Object.keys(values)) checkName(key, 'update column');
    const res = await send('PATCH', table, { query, headers: { Prefer: 'return=minimal,count=exact' }, body: JSON.stringify(values) });
    const updated = affectedRows(res.headers?.get?.('content-range') ?? null);
    await discard(res);
    return { updated };
  }

  async function remove(table, { filters } = /** @type {any} */ ({})) {
    checkName(table, 'table');
    const query = requireFilters(table, filters, 'remove');
    const res = await send('DELETE', table, { query, headers: { Prefer: 'return=minimal,count=exact' } });
    const deleted = affectedRows(res.headers?.get?.('content-range') ?? null);
    await discard(res);
    return { deleted };
  }

  async function count(table, { filters = [] } = {}) {
    checkName(table, 'table');
    const res = await send('HEAD', table, { query: ['select=*', ...filterQuery(filters)], headers: { Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' } });
    const total = contentRangeTotal(res.headers?.get?.('content-range') ?? null);
    await discard(res);
    if (total === null) throw new AdapterError({ code: 'http_error', area: `Supabase HEAD ${table}`, problem: 'the service did not count the rows', status: res.status, secrets });
    return total;
  }

  async function rpc(fn, args = {}) {
    checkName(fn, 'function');
    const res = await send('POST', `rpc/${fn}`, { body: JSON.stringify(args ?? {}) });
    return json(res, `Supabase POST rpc/${fn}`);
  }

  return Object.freeze({ host, schema, selectAll, upsert, insert, update, remove, count, rpc });
}
