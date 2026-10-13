#!/usr/bin/env node
// Storage check: npm run storage:check -- --store local|supabase
// Prints where the store is, which key it uses (length and fingerprint only),
// the recorded region, the migration, the database security report, an
// optional anon probe with the publishable key, row counts, size and the last
// run. Read-only. Fails (ok false) on a settings error, a migration mismatch,
// an insecure database, an anon probe that reads rows, or a local store file or
// folder that other users can open. A region that is not Indian (amendment A1)
// and a missing acknowledgement are warnings: this check stores nothing, and
// bars:fetch and history refuse the Supabase store until storage:ack is done.
import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AdapterError } from '../errors.js';
import { fingerprint } from '../secrets/env-file.js';
import { isRedirectRefusal } from '../supabase/postgrest.js';
import { readStorageAck, regionWarnings } from './ack.js';
import { MIGRATION_VERSION } from './schema.js';
import { localStoreDir, openSupabaseStore, resolveStoreKind } from './store.js';
import { makeLocalStore } from './local-store.js';

const MB = 1024 * 1024;
const FREE_PLAN_MB = 500;
const PROBE_TIMEOUT_MS = 15000;
const TABLE_KINDS = Object.freeze(['table', 'partitioned table']);
const PRIVILEGES = Object.freeze(['anon_select', 'anon_insert', 'anon_update', 'anon_delete', 'auth_select', 'auth_insert', 'auth_update', 'auth_delete']);

const CHECK_USAGE = 'Usage: npm run storage:check -- --store local|supabase';

/**
 * Parse --store; unknown flags are refused. A --store without a value is
 * refused too, so a typo never falls back to MX_STORE.
 */
export function parseCheckArgs(argv) {
  const out = { store: undefined };
  const noValue = () => new AdapterError({ code: 'config_invalid', area: 'storage:check', problem: '--store needs a value', hint: CHECK_USAGE });
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--store') {
      const value = argv[i + 1];
      if (value === undefined || value.trim() === '' || value.startsWith('--')) throw noValue();
      out.store = value;
      i += 1;
      continue;
    }
    if (arg.startsWith('--store=')) {
      const value = arg.slice('--store='.length);
      if (value.trim() === '') throw noValue();
      out.store = value;
      continue;
    }
    throw new AdapterError({ code: 'config_invalid', area: 'storage:check', problem: `unknown argument ${arg.slice(0, 30)}`, hint: CHECK_USAGE });
  }
  return out;
}

const mb = (bytes) => (bytes / MB).toFixed(1);

/** Judge security_report rows. Returns the summary line and the problems found. */
export function judgeSecurity(rows) {
  const tables = rows.filter((r) => TABLE_KINDS.includes(r.object_kind));
  const rlsOn = tables.filter((r) => r.rls_enabled === true).length;
  const policies = rows.reduce((n, r) => n + (Number.isInteger(r.policy_count) ? r.policy_count : 0), 0);
  const granted = [];
  for (const r of rows) for (const p of PRIVILEGES) if (r[p] === true) granted.push(`${p.replace('_', ' ').replace('auth ', 'authenticated ')} on ${r.object_name}`);
  const problems = [];
  if (tables.length === 0) problems.push('the report lists no tables');
  if (rlsOn !== tables.length) problems.push(`row-level security is off on ${tables.filter((r) => r.rls_enabled !== true).map((r) => r.object_name).join(', ')}`);
  if (policies > 0) problems.push(`${policies} policies exist; the design has none`);
  if (granted.length > 0) problems.push(`granted: ${granted.join(', ')}`);
  const privilegeText = granted.length === 0 ? 'anon and authenticated privileges none' : `anon and authenticated privileges: ${granted.join(', ')}`;
  return { line: `Security: RLS on ${rlsOn}/${tables.length} tables · policies ${policies} · ${privilegeText}`, problems };
}

/**
 * Probe the Data API with only the publishable key. Never sends the secret key,
 * and never follows a redirect (fetch would forward the apikey header).
 */
export async function anonProbe({ url, publishableKey, fetchImpl }) {
  const attempts = [
    { what: 'daily_bars', target: `${url}/rest/v1/daily_bars?select=session_date&limit=1`, init: { method: 'GET', headers: { apikey: publishableKey, 'Accept-Profile': 'market_xray' } } },
    { what: 'rpc storage_sizes', target: `${url}/rest/v1/rpc/storage_sizes`, init: { method: 'POST', headers: { apikey: publishableKey, 'Content-Profile': 'market_xray', 'Content-Type': 'application/json' }, body: '{}' } },
  ];
  const results = [];
  for (const a of attempts) {
    let res;
    try {
      res = await fetchImpl(a.target, { ...a.init, redirect: 'error', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    } catch (error) {
      results.push({ what: a.what, outcome: 'unknown', detail: isRedirectRefusal(error) ? 'a redirect, not followed' : 'no answer' });
      continue;
    }
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    const pgCode = body && typeof body === 'object' && !Array.isArray(body) ? body.code : undefined;
    if ([401, 403, 404].includes(res.status) || pgCode === '42501') results.push({ what: a.what, outcome: 'blocked', detail: `HTTP ${res.status}` });
    else if (res.status >= 200 && res.status < 300 && Array.isArray(body) && body.length > 0) results.push({ what: a.what, outcome: 'open', detail: `HTTP ${res.status} with ${body.length} rows` });
    else results.push({ what: a.what, outcome: 'unknown', detail: `HTTP ${res.status}` });
  }
  return results;
}

function describeRun(run) {
  if (run === null) return 'Last run: none';
  const end = run.finishedAt === null ? `lease until ${run.leaseUntil}` : `finished ${run.finishedAt}`;
  return `Last run: ${run.job} ${run.status} · started ${run.startedAt} · ${end}`;
}

function describeRows(counts) {
  return `Rows: ${Object.entries(counts).map(([table, n]) => `${table} ${n}`).join(' · ')}`;
}

/**
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, print?: (line: string) => void, fetchImpl?: typeof fetch,
 *   now?: () => number, dataDir?: string, sleep?: (ms: number) => Promise<unknown> }} [options]
 * @returns {Promise<{ ok: boolean, problems: { code: string, text: string }[], warnings: { code: string, text: string }[] }>}
 */
export async function main({ argv = process.argv.slice(2), env = process.env, print = console.log, fetchImpl, now = Date.now, dataDir, sleep } = {}) {
  const problems = [];
  const warnings = [];
  const problem = (code, text) => { problems.push({ code, text }); print(`Problem: ${text}`); };
  const done = () => ({ ok: problems.length === 0, problems, warnings });
  let kind;
  try {
    kind = resolveStoreKind(parseCheckArgs(argv).store, env);
  } catch (error) {
    if (!(error instanceof AdapterError)) throw error;
    problem(error.code, error.message);
    return done();
  }
  if (kind === 'local') return checkLocal({ env, print, now, dataDir, problem, done });

  let opened;
  try {
    opened = openSupabaseStore({ env, fetchImpl, now, sleep });
  } catch (error) {
    if (!(error instanceof AdapterError) || error.code === 'test_guard') throw error;
    problem(error.code, error.message);
    return done();
  }
  const { config, store } = opened;
  print(`Store: ${store.where}`);
  print(`Key: secret key · ${config.secretKey.length} characters · fingerprint ${fingerprint(config.secretKey)}`);
  let ack;
  try { ack = readStorageAck(env); } catch (error) {
    // An unreadable or insecure storage.env is a settings error, not a missing acknowledgement.
    if (!(error instanceof AdapterError)) throw error;
    print('Region: not recorded (the storage settings file could not be read)');
    problem(error.code, error.message);
    ack = null;
  }
  if (ack?.ok) {
    print(`Region: ${ack.region} (recorded by storage:ack)`);
    for (const w of regionWarnings(ack.region)) { warnings.push(w); print(w.text); }
  } else if (ack) {
    print('Region: not recorded (run npm run storage:ack)');
    const text = `Warning: terms_not_acknowledged · ${ack.reason}. bars:fetch and history refuse the Supabase store until then. See SPEC.md#adp-terms_not_acknowledged`;
    warnings.push({ code: 'terms_not_acknowledged', text });
    print(text);
  }
  try {
    const { migration } = await store.ready();
    print(`Migration: ${migration} (code expects ${MIGRATION_VERSION})`);
  } catch (error) {
    if (!(error instanceof AdapterError)) throw error;
    print(`Migration: unknown (code expects ${MIGRATION_VERSION})`);
    problem(error.code, error.message);
    return done();
  }
  try {
    const verdict = judgeSecurity(await store.securityReport());
    print(verdict.line);
    for (const text of verdict.problems) problem('insecure_database', text);
  } catch (error) {
    if (!(error instanceof AdapterError)) throw error;
    problem(error.code, error.message);
  }
  if (config.publishableKey) {
    const results = await anonProbe({ url: config.url, publishableKey: config.publishableKey, fetchImpl: fetchImpl ?? globalThis.fetch });
    const open = results.filter((r) => r.outcome === 'open');
    const unknown = results.filter((r) => r.outcome === 'unknown');
    if (open.length > 0) {
      print(`Anon access: OPEN (${open.map((r) => `${r.what} ${r.detail}`).join('; ')})`);
      problem('insecure_database', `the publishable key read ${open.map((r) => r.what).join(' and ')}`);
    } else if (unknown.length > 0) {
      print(`Anon access: not confirmed (${results.map((r) => `${r.what} ${r.detail}`).join('; ')})`);
      warnings.push({ code: 'insecure_database', text: 'the anon probe did not get a clear refusal' });
    } else {
      print('Anon access: blocked (checked with the publishable key)');
    }
  } else {
    print('Anon access: not checked (no publishable key saved)');
  }
  try {
    const s = await store.status();
    print(describeRows(s.counts));
    if (s.sizes && s.sizes.databaseBytes !== null) {
      print(`Size: database ${mb(s.sizes.databaseBytes)} MB of ${FREE_PLAN_MB} MB (free plan turns read-only above ${FREE_PLAN_MB} MB) · market_xray ${mb(s.sizes.schemaBytes)} MB`);
    } else {
      print('Size: not reported');
    }
    print(describeRun(s.lastRun));
  } catch (error) {
    if (!(error instanceof AdapterError)) throw error;
    problem(error.code, error.message);
  }
  return done();
}

/**
 * Files and sub-folders under `dir` that other users can open ((mode & 077) != 0),
 * in path order. Symbolic links are listed by their own mode and never followed.
 * @returns {{ path: string, mode: number, dir: boolean }[]}
 */
export function openEntries(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const info = lstatSync(path);
    const mode = info.mode & 0o777;
    if (info.isDirectory()) {
      if ((mode & 0o077) !== 0) out.push({ path, mode, dir: true });
      out.push(...openEntries(path));
    } else if (info.isFile() && (mode & 0o077) !== 0) {
      out.push({ path, mode, dir: false });
    }
  }
  return out;
}

async function checkLocal({ env, print, now, dataDir, problem, done }) {
  let store;
  try {
    store = makeLocalStore({ dir: localStoreDir({ dataDir, env }), now });
  } catch (error) {
    if (!(error instanceof AdapterError) || error.code === 'test_guard') throw error;
    problem(error.code, error.message);
    return done();
  }
  print(`Store: ${store.where}`);
  print('Key: none (local store)');
  print('Region: not applicable (the local store keeps the data on this computer)');
  try {
    const s = await store.status();
    print(`Migration: ${s.migration ?? 'not created yet'} (code expects ${MIGRATION_VERSION})`);
    if (existsSync(store.dir)) {
      const mode = statSync(store.dir).mode & 0o777;
      if ((mode & 0o077) !== 0) problem('config_insecure', `${store.dir} has mode ${mode.toString(8)}; run chmod 700 ${store.dir}`);
      const open = openEntries(store.dir);
      for (const e of open) problem('config_insecure', `${e.path} has mode ${e.mode.toString(8)}; run chmod ${e.dir ? '700' : '600'} ${e.path}`);
      const files = open.filter((e) => !e.dir).length;
      const folders = open.length - files;
      const parts = [`Security: folder mode ${mode.toString(8)}`];
      if (open.length === 0) parts.push('files 600');
      if (files > 0) parts.push(`${files} ${files === 1 ? 'file' : 'files'} readable by others`);
      if (folders > 0) parts.push(`${folders} ${folders === 1 ? 'sub-folder' : 'sub-folders'} open to others`);
      print(parts.join(' · '));
    } else {
      print('Security: folder not created yet');
    }
    print('Anon access: not applicable (local store)');
    print(describeRows(s.counts));
    print('Size: not measured for the local store');
    print(describeRun(s.lastRun));
  } catch (error) {
    if (!(error instanceof AdapterError)) throw error;
    problem(error.code, error.message);
  }
  return done();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then((result) => { if (!result.ok) process.exitCode = 1; }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
