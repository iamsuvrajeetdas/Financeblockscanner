#!/usr/bin/env node
// Delete everything Market X-Ray stored: npm run storage:purge -- --yes [--store local|supabase|both]
// Without --yes it lists the row counts and deletes nothing. The store is
// chosen explicitly (--store or MX_STORE); 'both' acts on each configured
// store and skips Supabase only when it is not configured at all (no
// supabase.env and no SUPABASE_* variable), saying that it was neither checked
// nor purged. A partly saved or unreadable Supabase setting stops the purge, so
// nothing is silently left behind. It never touches data/kite (the local store
// refuses a folder that holds it), deletes only files the local store itself
// names (a folder without the store's VERSION file is left alone), and keeps
// schema_migrations and the local VERSION file, so the store stays ready.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AdapterError } from '../errors.js';
import { envFilePath } from '../secrets/env-file.js';
import { localStoreDir, openSupabaseStore, resolveStoreKind } from './store.js';
import { makeLocalStore } from './local-store.js';

const PURGE_CHOICES = Object.freeze(['local', 'supabase', 'both']);
const PURGE_USAGE = 'Usage: npm run storage:purge -- --yes --store local|supabase|both';
/** The settings that make Supabase configured; any one of them, in the file or the environment, means "configured". */
export const SUPABASE_SETTINGS = Object.freeze(['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_PUBLISHABLE_KEY']);
export const SUPABASE_NOT_CONFIGURED = 'Supabase: not configured (no supabase.env and no SUPABASE_* variables), so it was neither checked nor purged; anything stored there earlier is still there.';

/**
 * Parse --yes and --store; unknown flags are refused. A --store without a
 * value is refused too, so a typo never falls back to MX_STORE.
 */
export function parsePurgeArgs(argv) {
  const out = { yes: false, store: undefined };
  const noValue = () => new AdapterError({ code: 'config_invalid', area: 'storage:purge', problem: '--store needs a value', hint: PURGE_USAGE });
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--yes') { out.yes = true; continue; }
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
    throw new AdapterError({ code: 'config_invalid', area: 'storage:purge', problem: `unknown argument ${arg.slice(0, 30)}`, hint: PURGE_USAGE });
  }
  return out;
}

const describe = (counts) => Object.entries(counts).map(([table, n]) => `${table} ${n}`).join(' · ');

/** True when no Supabase setting exists anywhere: no supabase.env file and no SUPABASE_* variable. */
function supabaseUnconfigured(env) {
  if (existsSync(envFilePath('supabase', env))) return false;
  return !SUPABASE_SETTINGS.some((key) => String(env[key] ?? '').trim() !== '');
}

/**
 * The Supabase store, or null when `optional` (--store both) and Supabase is
 * not configured at all. Any other settings problem (a file or variable that is
 * incomplete, insecure or malformed) still stops the purge, so nothing is
 * silently left behind.
 */
function openSupabase({ env, fetchImpl, now, sleep, optional }) {
  try {
    return openSupabaseStore({ env, fetchImpl, now, sleep }).store;
  } catch (error) {
    if (optional && error instanceof AdapterError && error.code === 'config_missing' && supabaseUnconfigured(env)) return null;
    throw error;
  }
}

/**
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, print?: (line: string) => void, fetchImpl?: typeof fetch,
 *   now?: () => number, dataDir?: string, sleep?: (ms: number) => Promise<unknown> }} [options]
 * @returns {Promise<{ ok: true, deleted: Record<string, Record<string, number>> | null, counts: Record<string, Record<string, number>> | null, skipped: string[] }>}
 */
export async function main({ argv = process.argv.slice(2), env = process.env, print = console.log, fetchImpl, now = Date.now, dataDir, sleep } = {}) {
  const args = parsePurgeArgs(argv);
  const choice = resolveStoreKind(args.store, env, PURGE_CHOICES);
  const stores = [];
  const skipped = [];
  if (choice === 'local' || choice === 'both') stores.push(makeLocalStore({ dir: localStoreDir({ dataDir, env }), now }));
  if (choice === 'supabase' || choice === 'both') {
    const store = openSupabase({ env, fetchImpl, now, sleep, optional: choice === 'both' });
    if (store === null) { skipped.push('supabase'); print(SUPABASE_NOT_CONFIGURED); } else stores.push(store);
  }
  if (!args.yes) {
    const counts = {};
    for (const store of stores) {
      const status = await store.status();
      counts[store.kind] = status.counts;
      print(store.kind === 'local' && status.migration === null ? notAStore(store) : `${store.where}: ${describe(status.counts)}`);
    }
    print(`Nothing was deleted. To delete all of it: npm run storage:purge -- --yes --store ${choice}`);
    return { ok: true, deleted: null, counts, skipped };
  }
  const deleted = {};
  for (const store of stores) {
    const isStore = store.kind !== 'local' || (await store.status()).migration !== null;
    deleted[store.kind] = await store.purgeAll({ confirm: 'delete-all' });
    print(isStore ? `Deleted from ${store.where}: ${describe(deleted[store.kind])}` : notAStore(store));
  }
  print('Kite instrument lists in data/kite were not touched.');
  return { ok: true, deleted, counts: null, skipped };
}

function notAStore(store) {
  return `${store.where}: not a Market X-Ray store (no VERSION file), so nothing there was deleted.`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
