// An in-memory subset of PostgREST over a fake fetch, for storage tests. No
// network: it answers only the one project URL. It supports GET and HEAD with
// eq/neq/gt/gte/lt/lte/in/is/not.is filters, order, Range with count=exact and an
// optional page cap; POST insert and upsert (on_conflict, columns, Prefer);
// PATCH and DELETE with counts; and rpc storage_sizes and security_report. It
// enforces primary keys, the partial unique index fetch_runs_one_running (409
// 23505), the unique (rule_set_id, prev_hash) of call_seals and its write-once
// trigger (inserted_at from `now`, no update), the fetch_log foreign key with its
// cascade and the price_text domain,
// prints timestamps the way PostgreSQL does (+00:00, trimmed fraction) and
// orders jsonb keys like jsonb. Every request is recorded (method, URL, headers,
// body and the fetch redirect mode); errors can be injected per call.
import { SUPABASE_URL_FIXED } from '../../adapters/supabase/config.js';
import { TABLES, TIMESTAMP_COLUMNS, JSON_COLUMNS, PRICE_COLUMNS } from '../../adapters/storage/schema.js';

/** A fake secret key of the real shape (41 characters). Never a real key. */
export const FAKE_SECRET = 'sb_secret_testOnlyNotARealKey0123456789ab';
/** A fake publishable key of the real shape (46 characters). */
export const FAKE_PUBLISHABLE = 'sb_publishable_testOnlyNotARealKey0123456789ab';

const RESERVED = new Set(['select', 'order', 'on_conflict', 'columns', 'limit', 'offset']);
const INTEGER_COLUMNS = new Set(['series_version', 'volume', 'member_count', 'current_version', 'instrument_token', 'revision', 'kite_requests',
  'bars_new', 'bars_restated', 'bars_missing_in_source', 'bars_dropped_not_final', 'max_price_scale']);
const PRICE_DOMAIN = /^(0|[1-9][0-9]{0,11})([.][0-9]{1,8})?$/;

function byteOrder(a, b) {
  return Buffer.byteLength(a) - Buffer.byteLength(b) || Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** jsonb's normalisation: a deep copy with keys ordered shorter first, then bytewise. */
export function jsonbNormalize(value) {
  if (Array.isArray(value)) return value.map(jsonbNormalize);
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort(byteOrder)) out[key] = jsonbNormalize(value[key]);
    return out;
  }
  return value;
}

/** PostgreSQL's JSON form of a timestamptz in a UTC session: '2026-10-12T16:30:00.12+00:00'. */
export function pgTimestamp(text) {
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) throw new Error(`fake-postgrest: bad timestamp ${text}`);
  const iso = new Date(ms).toISOString();
  const fraction = iso.slice(20, 23).replace(/0+$/, '');
  return `${iso.slice(0, 19)}${fraction ? `.${fraction}` : ''}+00:00`;
}

function defaultSecurityRows() {
  const rows = Object.keys(TABLES).map((name) => ({
    object_name: name, object_kind: 'table', rls_enabled: true, policy_count: 0,
    anon_select: false, anon_insert: false, anon_update: false, anon_delete: false,
    auth_select: false, auth_insert: false, auth_update: false, auth_delete: false,
  }));
  rows.push({
    object_name: 'schema market_xray', object_kind: 'schema', rls_enabled: null, policy_count: null,
    anon_select: false, anon_insert: null, anon_update: null, anon_delete: null, auth_select: false, auth_insert: null, auth_update: null, auth_delete: null,
  });
  return rows;
}

class Failure extends Error {
  constructor(status, body) { super(body.message); this.status = status; this.body = body; }
}

const pgError = (status, code, message) => new Failure(status, { code, message, details: null, hint: null });

/** Parse an in-list '("a","b\"c",3)' as PostgREST does after URL decoding. */
function parseInList(text) {
  if (!text.startsWith('(') || !text.endsWith(')')) throw pgError(400, 'PGRST100', `bad in list ${text}`);
  const inner = text.slice(1, -1);
  const items = [];
  let i = 0;
  while (i < inner.length) {
    if (inner[i] === '"') {
      let value = '';
      i += 1;
      while (i < inner.length && inner[i] !== '"') {
        if (inner[i] === '\\') { value += inner[i + 1]; i += 2; continue; }
        value += inner[i];
        i += 1;
      }
      i += 1;
      items.push(value);
    } else {
      let value = '';
      while (i < inner.length && inner[i] !== ',') { value += inner[i]; i += 1; }
      items.push(value);
    }
    if (inner[i] === ',') i += 1;
  }
  return items;
}

function parseFilter(column, raw) {
  const ops = ['not.is', 'neq', 'gte', 'lte', 'eq', 'gt', 'lt', 'in', 'is'];
  for (const op of ops) {
    if (raw.startsWith(`${op}.`)) {
      const arg = raw.slice(op.length + 1);
      if (op === 'in') return { column, op, values: parseInList(arg) };
      if (op === 'is' || op === 'not.is') {
        if (!['null', 'true', 'false'].includes(arg)) throw pgError(400, 'PGRST100', `bad is value ${arg}`);
        return { column, op, value: arg === 'null' ? null : arg === 'true' };
      }
      return { column, op, value: arg };
    }
  }
  throw pgError(400, 'PGRST100', `unknown operator in ${column}=${raw}`);
}

function compareValues(column, a, b) {
  if (INTEGER_COLUMNS.has(column)) return Number(a) - Number(b);
  if (TIMESTAMP_COLUMNS.includes(column)) return Date.parse(a) - Date.parse(b);
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function matches(row, f) {
  const v = row[f.column];
  if (f.op === 'is') return f.value === null ? v === null : v === f.value;
  if (f.op === 'not.is') return f.value === null ? v !== null : v !== f.value;
  if (v === null || v === undefined) return false;
  if (f.op === 'in') return f.values.some((x) => compareValues(f.column, v, x) === 0);
  const c = compareValues(f.column, v, f.value);
  switch (f.op) {
    case 'eq': return c === 0;
    case 'neq': return c !== 0;
    case 'gt': return c > 0;
    case 'gte': return c >= 0;
    case 'lt': return c < 0;
    case 'lte': return c <= 0;
    default: return false;
  }
}

function parseQuery(search) {
  const params = {};
  const filters = [];
  if (search.startsWith('?')) search = search.slice(1);
  if (search === '') return { params, filters };
  for (const pair of search.split('&')) {
    const eq = pair.indexOf('=');
    const key = decodeURIComponent(eq === -1 ? pair : pair.slice(0, eq));
    const value = decodeURIComponent(eq === -1 ? '' : pair.slice(eq + 1));
    if (RESERVED.has(key)) params[key] = value;
    else filters.push(parseFilter(key, value));
  }
  return { params, filters };
}

function sortRows(rows, order) {
  if (!order) return rows;
  const keys = order.split(',').map((part) => { const [column, dir] = part.split('.'); return { column, desc: dir === 'desc' }; });
  return [...rows].sort((a, b) => {
    for (const { column, desc } of keys) {
      const x = a[column];
      const y = b[column];
      if (x === y) continue;
      if (x === null) return desc ? -1 : 1;
      if (y === null) return desc ? 1 : -1;
      const c = compareValues(column, x, y);
      if (c !== 0) return desc ? -c : c;
    }
    return 0;
  });
}

const keyOf = (table, row) => JSON.stringify(TABLES[table].key.map((k) => row[k]));

/**
 * @param {{ url?: string, secret?: string, publishable?: string, anon?: 'blocked'|'open', pageCap?: number | null,
 *   securityRows?: object[], sizeRows?: object[] | null, migrations?: string[], now?: () => number }} [options]
 */
export function makeFakePostgrest({ url = SUPABASE_URL_FIXED, secret = FAKE_SECRET, publishable = FAKE_PUBLISHABLE, anon = 'blocked', pageCap = null,
  securityRows = defaultSecurityRows(), sizeRows = null, migrations = ['001', '002'], now = () => Date.parse('2026-10-12T15:00:00Z') } = {}) {
  const tables = Object.fromEntries(Object.keys(TABLES).map((t) => [t, []]));
  for (const version of migrations) tables.schema_migrations.push({ version, applied_at: pgTimestamp('2026-10-12T15:00:00Z') });
  const requests = [];
  const faults = [];
  const state = { pageCap, countBias: 0, anon, securityRows, sizeRows };

  /**
   * Inject a response or an error for the next matching request(s).
   * @param {{ method?: string, path?: string, times?: number, status?: number, body?: unknown, headers?: Record<string, string>,
   *   error?: Error, hang?: boolean, dropResponse?: boolean }} fault
   */
  function inject(fault) {
    faults.push({ times: 1, ...fault });
  }

  function takeFault(method, path) {
    const i = faults.findIndex((f) => (f.method === undefined || f.method === method) && (f.path === undefined || f.path === path));
    if (i === -1) return null;
    const f = faults[i];
    f.times -= 1;
    if (f.times <= 0) faults.splice(i, 1);
    return f;
  }

  function normalizeRow(table, input, columns) {
    const all = TABLES[table].columns;
    const row = {};
    for (const column of all) {
      let value = columns.includes(column) && Object.hasOwn(input, column) ? input[column] : null;
      if (value === null && column === 'applied_at') value = '2026-10-12T15:00:00Z';
      if (column === 'inserted_at') value = new Date(now()).toISOString();
      if (value !== null && TIMESTAMP_COLUMNS.includes(column)) value = pgTimestamp(value);
      if (value !== null && JSON_COLUMNS.includes(column)) value = jsonbNormalize(JSON.parse(JSON.stringify(value)));
      if (value !== null && PRICE_COLUMNS.includes(column)) {
        const text = String(value);
        if (!PRICE_DOMAIN.test(text) || /^0([.]0+)?$/.test(text)) throw pgError(400, '23514', `value for domain market_xray.price_text violates check constraint "price_text_check"`);
        value = text;
      }
      row[column] = value;
    }
    return row;
  }

  function checkConstraints(table, rows) {
    const seen = new Map();
    for (const row of rows) {
      const k = keyOf(table, row);
      if (seen.has(k)) throw pgError(409, '23505', `duplicate key value violates unique constraint "${table}_pkey"`);
      seen.set(k, row);
    }
    if (table === 'fetch_runs') {
      const running = new Map();
      for (const row of rows) {
        if (row.status !== 'running') continue;
        if (running.has(row.job)) throw pgError(409, '23505', 'duplicate key value violates unique constraint "fetch_runs_one_running"');
        running.set(row.job, row);
      }
    }
    if (table === 'call_seals') {
      const prev = new Set();
      for (const row of rows) {
        const k = `${row.rule_set_id}|${row.prev_hash}`;
        if (prev.has(k)) throw pgError(409, '23505', 'duplicate key value violates unique constraint "call_seals_rule_set_id_prev_hash_key"');
        prev.add(k);
      }
    }
    if (table === 'fetch_log') {
      const runs = new Set(tables.fetch_runs.map((r) => r.run_id));
      for (const row of rows) if (!runs.has(row.run_id)) throw pgError(409, '23503', 'insert or update on table "fetch_log" violates foreign key constraint "fetch_log_run_id_fkey"');
    }
  }

  function write(table, incoming, { upsert, onConflict, columns }) {
    for (const column of columns) if (!TABLES[table].columns.includes(column)) throw pgError(400, 'PGRST204', `Could not find the '${column}' column of '${table}' in the schema cache`);
    const fresh = incoming.map((r) => normalizeRow(table, r, columns));
    const next = tables[table].map((r) => ({ ...r }));
    const conflictCols = upsert ? onConflict.split(',') : TABLES[table].key;
    const index = new Map(next.map((r, i) => [JSON.stringify(conflictCols.map((c) => r[c])), i]));
    for (const row of fresh) {
      const k = JSON.stringify(conflictCols.map((c) => row[c]));
      if (index.has(k)) {
        if (!upsert) throw pgError(409, '23505', `duplicate key value violates unique constraint "${table}_pkey"`);
        const target = next[index.get(k)];
        for (const column of columns) target[column] = row[column];
      } else {
        index.set(k, next.length);
        next.push(row);
      }
    }
    checkConstraints(table, next);
    tables[table] = next;
  }

  function sizes() {
    if (state.sizeRows) return state.sizeRows;
    const rows = [{ object_name: 'database', total_bytes: 50 * 1024 * 1024 }];
    for (const [name, list] of Object.entries(tables)) rows.push({ object_name: name, total_bytes: 8192 + list.length * 200 });
    return rows;
  }

  function respond(status, body, headers = {}) {
    const text = body === undefined || status === 204 ? null : JSON.stringify(body);
    return new Response(text, { status, headers: { 'Content-Type': 'application/json', ...headers } });
  }

  async function handle(method, path, search, headers, bodyText) {
    const key = headers.apikey;
    let role;
    if (key === secret) role = 'service';
    else if (key !== undefined && key === publishable) role = 'anon';
    else throw new Failure(401, { message: 'Invalid API key', hint: 'Double check your Supabase `anon` or `service_role` API key.' });
    const profile = method === 'GET' || method === 'HEAD' ? headers['accept-profile'] : headers['content-profile'];
    if (profile !== 'market_xray') throw pgError(406, 'PGRST106', `The schema must be one of the following: public, market_xray`);
    if (role === 'anon' && state.anon === 'blocked') throw pgError(401, '42501', 'permission denied for schema market_xray');
    const { params, filters } = parseQuery(search);
    if (path.startsWith('rpc/')) {
      if (method !== 'POST') throw pgError(405, 'PGRST117', 'Unsupported HTTP method');
      const fn = path.slice(4);
      if (fn === 'storage_sizes') return respond(200, sizes());
      if (fn === 'security_report') return respond(200, state.securityRows);
      throw pgError(404, 'PGRST202', `Could not find the function market_xray.${fn}`);
    }
    const table = path;
    if (!Object.hasOwn(TABLES, table)) throw pgError(404, 'PGRST205', `Could not find the table 'market_xray.${table}' in the schema cache`);
    const prefer = headers.prefer ?? '';
    if (method === 'GET' || method === 'HEAD') {
      const all = sortRows(tables[table].filter((r) => filters.every((f) => matches(r, f))), params.order);
      const total = all.length + state.countBias;
      let from = 0;
      let to = all.length - 1;
      const range = /^(\d+)-(\d+)$/.exec(headers.range ?? '');
      if (range) { from = Number(range[1]); to = Math.min(to, Number(range[2])); }
      if (params.limit !== undefined) to = Math.min(to, from + Number(params.limit) - 1);
      if (state.pageCap !== null) to = Math.min(to, from + state.pageCap - 1);
      if (from > 0 && from >= all.length) throw pgError(416, 'PGRST103', 'Requested range not satisfiable');
      const page = to >= from ? all.slice(from, to + 1) : [];
      const select = params.select && params.select !== '*' ? params.select.split(',') : null;
      for (const column of select ?? []) if (!TABLES[table].columns.includes(column)) throw pgError(400, '42703', `column ${table}.${column} does not exist`);
      const out = page.map((r) => (select ? Object.fromEntries(select.map((c) => [c, r[c]])) : { ...r }));
      const counted = prefer.includes('count=exact') ? String(total) : '*';
      const contentRange = page.length === 0 ? `*/${counted}` : `${from}-${from + page.length - 1}/${counted}`;
      return respond(method === 'HEAD' ? 200 : (page.length < total && prefer.includes('count=exact') ? 206 : 200), method === 'HEAD' ? undefined : out, { 'Content-Range': contentRange });
    }
    if (method === 'POST') {
      let incoming = JSON.parse(bodyText ?? '[]');
      if (!Array.isArray(incoming)) incoming = [incoming];
      const columns = params.columns ? params.columns.split(',') : [...new Set(incoming.flatMap((r) => Object.keys(r)))];
      const upsert = prefer.includes('resolution=merge-duplicates');
      write(table, incoming, { upsert, onConflict: params.on_conflict ?? TABLES[table].key.join(','), columns });
      return respond(201, prefer.includes('return=minimal') ? undefined : incoming);
    }
    if (method === 'PATCH') {
      if (table === 'call_seals') throw pgError(400, 'P0001', 'market_xray.call_seals rows are write-once');
      const values = JSON.parse(bodyText ?? '{}');
      for (const column of Object.keys(values)) if (!TABLES[table].columns.includes(column)) throw pgError(400, 'PGRST204', `Could not find the '${column}' column of '${table}' in the schema cache`);
      const next = tables[table].map((r) => ({ ...r }));
      let n = 0;
      for (const row of next) {
        if (!filters.every((f) => matches(row, f))) continue;
        Object.assign(row, normalizeRow(table, { ...row, ...values }, TABLES[table].columns));
        n += 1;
      }
      checkConstraints(table, next);
      tables[table] = next;
      return respond(204, undefined, prefer.includes('count=exact') ? { 'Content-Range': `*/${n}` } : {});
    }
    if (method === 'DELETE') {
      const keep = [];
      const gone = [];
      for (const row of tables[table]) (filters.every((f) => matches(row, f)) ? gone : keep).push(row);
      tables[table] = keep;
      if (table === 'fetch_runs') {
        const ids = new Set(gone.map((r) => r.run_id));
        tables.fetch_log = tables.fetch_log.filter((r) => !ids.has(r.run_id));
      }
      return respond(204, undefined, prefer.includes('count=exact') ? { 'Content-Range': `*/${gone.length}` } : {});
    }
    throw pgError(405, 'PGRST117', 'Unsupported HTTP method');
  }

  async function fakeFetch(input, init = {}) {
    const target = new URL(String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = {};
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = v;
    const path = target.pathname.startsWith('/rest/v1/') ? target.pathname.slice('/rest/v1/'.length) : target.pathname;
    requests.push({ method, url: String(input), path, search: target.search, headers, body: init.body ?? null, redirect: init.redirect ?? null });
    if (`${target.protocol}//${target.host}` !== url) throw new TypeError(`fake-postgrest: refused host ${target.host}`);
    const fault = takeFault(method, path);
    if (fault) {
      if (fault.hang) {
        // A request that never answers. AbortSignal.timeout's timer does not keep Node
        // alive, so a referenced timer stands in for the open socket until the abort.
        return new Promise((_, reject) => {
          const signal = init.signal;
          const keepAlive = setTimeout(() => reject(new Error('fake-postgrest: request hung without a timeout signal')), 60000);
          if (!signal) return;
          const stop = () => { clearTimeout(keepAlive); reject(signal.reason); };
          if (signal.aborted) stop();
          else signal.addEventListener('abort', stop, { once: true });
        });
      }
      if (fault.dropResponse) {
        // The request reaches the database, then the answer is lost on the way back.
        try { await handle(method, path, target.search, headers, init.body); } catch { /* the caller never sees it */ }
        throw new TypeError('fetch failed: the response was lost');
      }
      if (fault.error) throw fault.error;
      if (fault.status !== undefined) return respond(fault.status, fault.body, fault.headers ?? {});
    }
    try {
      return await handle(method, path, target.search, headers, init.body);
    } catch (error) {
      if (error instanceof Failure) return respond(error.status, error.body);
      throw error;
    }
  }

  return {
    fetch: fakeFetch, tables, requests, inject, state,
    /** Requests that reached a path, optionally of one method. */
    requestsTo: (path, method) => requests.filter((r) => r.path === path && (method === undefined || r.method === method)),
    clearRequests: () => { requests.length = 0; },
  };
}
