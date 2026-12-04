import './_support/no-network.js';
// Static checks on the storage migrations, and the SPEC.md §14 adapter-code
// table against ADAPTER_ERROR_CODES. Reads files only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TABLES, MIGRATION_VERSION, SCHEMA, NSE_SCHEMA, NSE_MIGRATION_VERSION, NSE_TABLES, columnsOf } from '../adapters/storage/schema.js';
import { ADAPTER_ERROR_CODES } from '../adapters/errors.js';
import { parsePrice, formatPrice } from '../src/price.js';
import { readDoc, tableUnder } from './_support/markdown.js';

const read = (name) => readFileSync(new URL(`../storage/migrations/${name}`, import.meta.url), 'utf8');
const INIT = read('001_init.sql');
const DROP = read('900_drop.sql');
const CALLS = read('002_scan_calls.sql');
const DROP_CALLS = read('902_drop_scan_calls.sql');
const NSE = read('003_nse_chain.sql');
const DROP_NSE = read('903_drop_nse.sql');
/** SQL with whole-line comments removed; statements of these files never hold '--' inline. */
const code = (sql) => sql.split('\n').filter((line) => !/^\s*--/.test(line)).join('\n');
const statements = (sql) => code(sql).split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** Column names of `create table <schema>.<name> (...)`, in order. */
function parseTables(sql, schema = 'market_xray') {
  const out = {};
  const body = code(sql);
  for (const m of body.matchAll(new RegExp(`create table ${schema}\\.([a-z_]+) \\(`, 'g'))) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    while (depth > 0) {
      if (body[i] === '(') depth += 1;
      if (body[i] === ')') depth -= 1;
      i += 1;
    }
    const inner = body.slice(start, i - 1);
    const items = [];
    let level = 0;
    let quoted = false;
    let item = '';
    for (const ch of inner) {
      if (ch === "'") quoted = !quoted;
      if (!quoted && ch === '(') level += 1;
      if (!quoted && ch === ')') level -= 1;
      if (!quoted && level === 0 && ch === ',') { items.push(item.trim()); item = ''; continue; }
      item += ch;
    }
    items.push(item.trim());
    out[m[1]] = items.filter((x) => !/^(primary key|check|unique|constraint|foreign key)\b/.test(x)).map((x) => x.split(/\s+/)[0]);
  }
  return out;
}

test('STORE-14 001_init.sql: schema, domain, RLS on every table, no policy, grants to service_role only, revokes, columns equal schema.js, provenance, functions; 900_drop.sql drops only market_xray', () => {
  const sql = code(INIT);
  assert.match(sql, /^begin;$/m);
  assert.match(sql, /^create schema if not exists market_xray;$/m);
  assert.match(sql, /comment on schema market_xray is 'Market X-Ray private storage \(SPEC\.md §14\)\. Kite API content for the account holder''s private use only\.';/);
  assert.match(sql, /^create domain market_xray\.price_text as text check \(value ~ '\^\(0\|\[1-9\]\[0-9\]\{0,11\}\)\(\[\.\]\[0-9\]\{1,8\}\)\?\$' and value !~ '\^0\(\[\.\]0\+\)\?\$'\);$/m);
  const created = [...sql.matchAll(/create table market_xray\.([a-z_]+) \(/g)].map((m) => m[1]);
  assert.deepEqual([...created, 'call_seals'], Object.keys(TABLES), '001 creates every table but call_seals, which 002 adds (STORE-19)');
  const rls = [...sql.matchAll(/^alter table market_xray\.([a-z_]+) enable row level security;$/gm)].map((m) => m[1]);
  assert.deepEqual(rls, created, 'every table has row-level security');
  assert.doesNotMatch(INIT, /create policy/i);
  const grants = statements(INIT).filter((s) => /^grant /i.test(s));
  assert.deepEqual(grants, [
    'grant usage on schema market_xray to service_role',
    'grant select, insert, update, delete on all tables in schema market_xray to service_role',
    'grant execute on function market_xray.storage_sizes(), market_xray.security_report() to service_role',
  ]);
  for (const g of grants) assert.doesNotMatch(g, /\bto\b.*\b(anon|authenticated|public)\b/);
  const revokes = statements(INIT).filter((s) => /^(revoke|alter default privileges)/.test(s));
  assert.deepEqual(revokes, [
    'revoke all on schema market_xray from public, anon, authenticated',
    'revoke all on all tables in schema market_xray from public, anon, authenticated',
    'revoke all on function market_xray.storage_sizes(), market_xray.security_report() from public, anon, authenticated',
    'alter default privileges for role postgres in schema market_xray revoke all on tables from public, anon, authenticated',
    'alter default privileges for role postgres in schema market_xray revoke all on functions from public, anon, authenticated',
  ]);
  assert.match(sql, /insert into market_xray\.schema_migrations \(version\) values \('001'\);\s*commit;\s*notify pgrst, 'reload schema';\s*$/);
  assert.ok(INIT.trimEnd().endsWith("notify pgrst, 'reload schema';"));
  assert.match(sql, /create unique index fetch_runs_one_running on market_xray\.fetch_runs \(job\) where status = 'running';/);
  assert.match(sql, /references market_xray\.fetch_runs \(run_id\) on delete cascade/);
  assert.match(sql, /check \(first_retrieved_at >= \(\(session_date \+ 1\) \+ time '02:30'\) at time zone 'UTC'\)/);
  assert.match(INIT, /^-- 02:30 UTC is 08:00 IST: a bar is kept only once final, on the next calendar day\.$/m);

  const parsed = { ...parseTables(INIT), ...parseTables(CALLS) };
  for (const table of Object.keys(TABLES)) assert.deepEqual(parsed[table], [...columnsOf(table)], `${table} columns equal schema.js in order`);
  for (const table of ['universe_snapshots', 'bar_series', 'daily_bars', 'computed_results']) assert.ok(parsed[table].includes('provenance'), `${table} has provenance`);
  for (const fn of ['storage_sizes', 'security_report']) {
    const def = new RegExp(`create function market_xray\\.${fn}\\(\\)\\s+returns table \\([^)]*\\)\\s+language sql stable security invoker set search_path = ''`);
    assert.match(sql, def, `${fn} is a stable, security-invoker SQL function with an empty search_path`);
  }
  assert.match(sql, /returns table \(object_name text, object_kind text, rls_enabled boolean, policy_count integer, anon_select boolean, anon_insert boolean, anon_update boolean, anon_delete boolean, auth_select boolean, auth_insert boolean, auth_update boolean, auth_delete boolean\)/);
  assert.match(sql, /has_schema_privilege\('anon', 'market_xray', 'USAGE'\)/);
  assert.match(sql, /c\.relkind in \('r', 'v', 'm', 'p'\)/);
  for (const words of ['SQL Editor > New query', 'Exposed schemas', 'only service_role', 'reaches every schema of the project', 'Kite', 'npm run storage:purge -- --yes', '900_drop.sql']) {
    assert.ok(INIT.slice(0, INIT.indexOf('begin;')).includes(words), `the header says: ${words}`);
  }

  assert.deepEqual(statements(DROP), ['drop schema if exists market_xray cascade', "notify pgrst, 'reload schema'"]);
  assert.match(DROP, /Exposed schemas/);
  assert.match(DROP, /supabase\/supabase#45904/);
  assert.match(DROP, /irreversible/);
  assert.deepEqual([SCHEMA, MIGRATION_VERSION], ['market_xray', '002']);

  const domain = /^(0|[1-9][0-9]{0,11})([.][0-9]{1,8})?$/;
  const zero = /^0([.]0+)?$/;
  for (const text of ['686.40', '0.05', '295.3333', '1', '100', '999999999999.999', '0', '0.00', '01.5', '1.', '.5', '1.123456789', '1e3', '-1', '1000000000000']) {
    let canonical = false;
    try { canonical = formatPrice(parsePrice(text)) === text && text.split('.')[0].length <= 12; } catch { canonical = false; }
    assert.equal(domain.test(text) && !zero.test(text), canonical, `price_text and the price rule agree on ${text}`);
  }
});

test('STORE-19 002_scan_calls.sql adds call_seals: two keys, a write-once trigger, RLS and service_role only; 902 drops it and the 002 row', () => {
  const sql = code(CALLS);
  assert.deepEqual([...sql.matchAll(/create table market_xray\.([a-z_]+) \(/g)].map((m) => m[1]), ['call_seals']);
  assert.match(sql, /, primary key \(rule_set_id, data_date\), unique \(rule_set_id, prev_hash\)\);$/m);
  assert.match(sql, /language plpgsql set search_path = ''/);
  assert.match(sql, /if tg_op = 'UPDATE' then\s+raise exception 'market_xray\.call_seals rows are write-once';\s+end if;\s+new\.inserted_at := now\(\);/);
  assert.match(sql, /^create trigger call_seals_write_once before insert or update on market_xray\.call_seals for each row execute function market_xray\.call_seals_write_once\(\);$/m);
  assert.match(sql, /^alter table market_xray\.call_seals enable row level security;$/m);
  assert.doesNotMatch(CALLS, /create policy/i);
  assert.deepEqual([...sql.matchAll(/^(grant|revoke) .*$/gm)].map((m) => m[0]), [
    'revoke all on market_xray.call_seals from public, anon, authenticated;',
    'revoke all on function market_xray.call_seals_write_once() from public, anon, authenticated;',
    'grant select, insert, delete on market_xray.call_seals to service_role;',
  ]);
  assert.match(sql, /insert into market_xray\.schema_migrations \(version\) values \('002'\);\s*commit;\s*notify pgrst, 'reload schema';\s*$/);
  assert.match(CALLS.slice(0, CALLS.indexOf('begin;')), /SQL Editor > New query[\s\S]*902_drop_scan_calls\.sql/);
  assert.deepEqual(statements(DROP_CALLS), ['begin', 'drop table if exists market_xray.call_seals', 'drop function if exists market_xray.call_seals_write_once()',
    "delete from market_xray.schema_migrations where version = '002'", 'commit', "notify pgrst, 'reload schema'"]);
});

test('STORE-21 003_nse_chain.sql: twin schema with the 001/002 shapes, nse-udiff bars final at the close, call_seals cutoff trigger, select+insert only on seals and steps; 903 drops only market_xray_nse', () => {
  const sql = code(NSE);
  assert.deepEqual([NSE_SCHEMA, NSE_MIGRATION_VERSION], ['market_xray_nse', '003']);
  assert.doesNotMatch(sql, /market_xray\./, 'nothing in 003 names the old schema');
  const parsed = parseTables(NSE, 'market_xray_nse');
  assert.deepEqual(Object.keys(parsed), Object.keys(NSE_TABLES), '003 creates every NSE table, in schema.js order');
  for (const table of Object.keys(NSE_TABLES)) assert.deepEqual(parsed[table], [...NSE_TABLES[table].columns], `${table} columns equal schema.js in order`);
  for (const table of Object.keys(TABLES).filter((t) => t !== 'call_seals')) {
    assert.deepEqual(NSE_TABLES[table].columns, TABLES[table].columns, `${table} has the market_xray shape`);
  }
  assert.deepEqual(NSE_TABLES.call_seals.columns.filter((c) => c !== 'cutoff_at'), TABLES.call_seals.columns, 'call_seals adds only cutoff_at');

  // The NSE tables are 001's lines with the schema renamed, except the bar source and its finality.
  const old = code(INIT).split('\n').filter((l) => /^create (table|unique index|index) /.test(l)).map((l) => l.replaceAll('market_xray.', 'market_xray_nse.'));
  const twin = sql.split('\n').filter((l) => /^create (table|unique index|index) /.test(l) && !/\.(call_seals|job_steps) \(/.test(l));
  assert.equal(twin.length, old.length);
  for (let i = 0; i < old.length; i += 1) {
    const expected = old[i].replace("check (source = 'kite-day')", "check (source = 'nse-udiff')")
      .replace("check (first_retrieved_at >= ((session_date + 1) + time '02:30') at time zone 'UTC')", "check (first_retrieved_at >= (session_date + time '10:00') at time zone 'UTC')");
    assert.equal(twin[i], expected);
  }
  assert.match(sql, /check \(source = 'nse-udiff'\)/);
  assert.match(NSE, /^-- 10:00 UTC is 15:30 IST, the close: an NSE bar is final once its published end-of-day file is retrieved \(D14\)\.$/m);

  // Seals: write-once, database-clock cutoff (D9), sane cutoff (D21).
  assert.match(sql, /, cutoff_at timestamptz not null, inserted_at timestamptz not null default now\(\), primary key \(rule_set_id, data_date\), unique \(rule_set_id, prev_hash\)\);$/m);
  assert.match(sql, /language plpgsql set search_path = ''/);
  assert.match(sql, /cutoff_ist timestamp := new\.cutoff_at at time zone 'Asia\/Kolkata';/);
  assert.match(sql, /if tg_op = 'UPDATE' then\s+raise exception 'market_xray_nse\.call_seals rows are write-once';\s+end if;/);
  assert.match(sql, /if cutoff_ist::time <> time '08:45' or cutoff_ist::date <= new\.data_date or cutoff_ist::date > new\.data_date \+ 7 then\s+raise exception/);
  assert.match(sql, /if now\(\) > new\.cutoff_at then\s+raise exception 'Data day % missed the cutoff %'/);
  assert.match(sql, /new\.inserted_at := now\(\);\s+return new;/);
  assert.ok(sql.indexOf('if now() > new.cutoff_at') > sql.indexOf("time '08:45'"), 'the cutoff is checked for sanity before it is enforced');
  assert.match(sql, /^create trigger call_seals_guard before insert or update on market_xray_nse\.call_seals for each row execute function market_xray_nse\.call_seals_guard\(\);$/m);
  assert.match(sql, /job text not null check \(job in \('daily','heartbeat'\)\), day date not null, step text not null/);

  // Security: RLS on every table, no policy, service_role only; no delete or update on seals and steps (D11).
  const rls = [...sql.matchAll(/^alter table market_xray_nse\.([a-z_]+) enable row level security;$/gm)].map((m) => m[1]);
  assert.deepEqual(rls, Object.keys(NSE_TABLES));
  assert.doesNotMatch(NSE, /create policy/i);
  const nseList = (names) => names.map((t) => `market_xray_nse.${t}`).join(', ');
  const readWrite = Object.keys(NSE_TABLES).filter((t) => !['call_seals', 'job_steps'].includes(t));
  assert.deepEqual(statements(NSE).filter((s) => /^grant /.test(s)), [
    'grant usage on schema market_xray_nse to service_role',
    `grant select, insert, update, delete on ${nseList(readWrite)} to service_role`,
    'grant select, insert on market_xray_nse.call_seals, market_xray_nse.job_steps to service_role',
    'grant execute on function market_xray_nse.storage_sizes(), market_xray_nse.security_report() to service_role',
  ]);
  assert.deepEqual(statements(NSE).filter((s) => /^(revoke|alter default privileges)/.test(s)), [
    'revoke all on schema market_xray_nse from public, anon, authenticated',
    'revoke all on all tables in schema market_xray_nse from public, anon, authenticated',
    'revoke all on function market_xray_nse.storage_sizes(), market_xray_nse.security_report(), market_xray_nse.call_seals_guard() from public, anon, authenticated',
    'alter default privileges for role postgres in schema market_xray_nse revoke all on tables from public, anon, authenticated',
    'alter default privileges for role postgres in schema market_xray_nse revoke all on functions from public, anon, authenticated',
  ]);
  assert.match(sql, /n\.nspname = 'market_xray_nse' and c\.relkind = 'r'/);
  assert.match(sql, /has_schema_privilege\('anon', 'market_xray_nse', 'USAGE'\)/);
  assert.match(sql, /insert into market_xray_nse\.schema_migrations \(version\) values \('003'\);\s*commit;\s*notify pgrst, 'reload schema';\s*$/);
  for (const words of ['SQL Editor > New query', 'Exposed schemas', '903_drop_nse.sql', 'untouched']) assert.ok(NSE.slice(0, NSE.indexOf('begin;')).includes(words), `the header says: ${words}`);

  assert.deepEqual(statements(DROP_NSE), ['drop schema if exists market_xray_nse cascade', "notify pgrst, 'reload schema'"]);
  assert.match(DROP_NSE, /Exposed schemas/);
  assert.match(DROP_NSE, /Irreversible/);
});

const SPEC = readDoc('SPEC.md');
const SPEC_HAS_14 = SPEC.includes('## 14. Storage and daily bars');

test('STORE-15 the SPEC.md §14 adapter error code table equals ADAPTER_ERROR_CODES', { skip: !SPEC_HAS_14 && 'SPEC.md §14 lands with INTEGRATE (SE-15)' }, () => {
  const { header, rows } = tableUnder(SPEC, 'Adapter error codes', 'SPEC.md');
  assert.deepEqual(header, ['Code', 'Meaning']);
  const documented = rows.map((row) => {
    const m = /^<a id="adp-([a-z_]+)"><\/a>`([a-z_]+)`$/.exec(row.Code);
    assert.ok(m, `row ${row.Code} has an adp- anchor and a code`);
    assert.equal(m[1], m[2], `anchor and code agree for ${m[2]}`);
    return [m[2], row.Meaning];
  });
  assert.deepEqual(documented, Object.entries(ADAPTER_ERROR_CODES));
  for (const code of Object.keys(ADAPTER_ERROR_CODES)) {
    assert.equal([...SPEC.matchAll(new RegExp(`id="adp-${code}"`, 'g'))].length, 1, `exactly one adp-${code} anchor`);
  }
});
