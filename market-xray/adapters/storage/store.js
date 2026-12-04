// Opening a HistoryStore. The store is always chosen explicitly (--store or
// MX_STORE); nothing is picked automatically. The Supabase store needs the
// user's acknowledgement of the Kite storage caveat; a region that is not
// recorded as Indian is reported as a warning (amendment A1), not refused.
// Under the Node test runner, a real service or the real store folder is refused.
//
// HistoryStore contract (both stores pass test/_support/store-contract.js):
//   kind, where, warnings                         plain values, never secrets
//   ready() -> {migration:'002'}
//   beginRun({runId?, job, startedAt?, leaseUntil?, sourceVersion?, args?}) -> {runId, abandoned, resumed}
//     runId defaults to a new UUID, startedAt to now, leaseUntil to now + 30 min (DEFAULT_LEASE_MS) and
//     sourceVersion to 'daily-bars-1' or 'history-1' by job (DEFAULT_SOURCE_VERSIONS), so beginRun({job:'history'}) works.
//   renewLease(runId, leaseUntil) -> {leaseUntil};  finishRun({runId, finishedAt?, status, counts?, errorCode?}) -> {finished}
//   getRun(runId) -> Run | null
//   putUniverseSnapshot(row) -> {status:'written'|'unchanged'|'metadata-updated'};  getUniverseSnapshot({onOrBefore}) -> row | null
//   getSeriesStates({instrumentKeys?}) -> Map;  getBars({instrumentKey, from?, to?, include?}) -> {state, bars}
//   appendBars({state, bars}) -> {written};  replaceSeries({state, bars}) -> {written, deleted}
//   markBars({instrumentKey, version, updates}) -> {updated}: updates repeating a date are merged (a later field wins); updated counts dates
//   putFetchLog(entries) -> {written}: a run not in the run log throws TypeError before anything is written;  getFetchLog({runId}) -> entries
//   getResult({instrumentKey, ruleVersion, resultKind}) -> CachedResult | null: the key is checked before any read (ContractError)
//   putResult(result) -> {written}
//   putSeal({ruleSetId, dataDate, sealJson, hash, prevHash, sealedAt}) -> {written}: write-once; a second seal for the
//     rule set and data day, or on the same previous hash, throws already_sealed
//   getSeals({ruleSetId}) -> seals in data-day order, each with the store's insertedAt
//   prune({universeBefore?, runsBefore?}) -> {universe, runs};  status();  securityReport();  latestBarSession()
//   purgeAll({confirm:'delete-all'}) -> {table: deleted}: the local store deletes only files it names, and nothing in a folder without VERSION
import { fileURLToPath } from 'node:url';
import { AdapterError } from '../errors.js';
import { loadSupabaseConfig } from '../supabase/config.js';
import { makePostgrestClient } from '../supabase/postgrest.js';
import { readStorageAck, regionWarnings } from './ack.js';
import { makeLocalStore } from './local-store.js';
import { makeSupabaseStore } from './supabase-store.js';
import { chainOf } from './schema.js';

export const STORE_KINDS = Object.freeze(['local', 'supabase']);
export const DEFAULT_STORE_DIR = fileURLToPath(new URL('../../data/store/', import.meta.url));
/** The NSE chain's local folder (eng review D7): never the Kite chain's. */
export const DEFAULT_NSE_STORE_DIR = fileURLToPath(new URL('../../data/store-nse/', import.meta.url));

const inTests = () => Boolean(process.env.NODE_TEST_CONTEXT);

/** The store kind from the argument or MX_STORE; never a default. */
export function resolveStoreKind(kind, env = process.env, choices = STORE_KINDS) {
  const chosen = typeof kind === 'string' && kind.trim() !== '' ? kind.trim() : String(env.MX_STORE ?? '').trim();
  if (chosen === '') {
    throw new AdapterError({ code: 'config_missing', area: 'storage', problem: 'no store was chosen', hint: `choose --store ${choices.join('|')} or set MX_STORE.` });
  }
  if (!choices.includes(chosen)) {
    throw new AdapterError({ code: 'config_invalid', area: 'storage', problem: `unknown store ${chosen.slice(0, 20)}`, hint: `choose --store ${choices.join('|')} or set MX_STORE.` });
  }
  return chosen;
}

function guardNetwork(fetchImpl, area) {
  if (inTests() && fetchImpl === undefined) {
    throw new AdapterError({ code: 'test_guard', area, problem: 'a test tried to open the real Supabase project', hint: 'Pass fetchImpl (test/_support/fake-postgrest.js) in tests.' });
  }
}

/**
 * The local store folder: dataDir, else MX_STORE_DIR (Kite chain) or MX_NSE_STORE_DIR (NSE chain), else data/store
 * or data/store-nse (refused under the test runner).
 */
export function localStoreDir({ dataDir, env = process.env, chain = 'kite' } = {}) {
  if (typeof dataDir === 'string' && dataDir !== '') return dataDir;
  const nse = chainOf(chain).name === 'nse';
  const variable = nse ? 'MX_NSE_STORE_DIR' : 'MX_STORE_DIR';
  const fromEnv = String(env[variable] ?? '').trim();
  if (fromEnv !== '') return fromEnv;
  if (inTests()) {
    throw new AdapterError({ code: 'test_guard', area: 'local store', problem: `a test tried to use the real store folder ${nse ? 'data/store-nse' : 'data/store'}`,
      hint: `Pass dataDir or set ${variable} (test/_support/no-network.js does).` });
  }
  return nse ? DEFAULT_NSE_STORE_DIR : DEFAULT_STORE_DIR;
}

/**
 * The Supabase store without the acknowledgement check, for storage:check and
 * storage:purge (which inspect or delete, and store no Kite content).
 * @returns {{ config: import('../supabase/config.js').SupabaseConfig, store: ReturnType<typeof makeSupabaseStore> }}
 */
export function openSupabaseStore({ env = process.env, fetchImpl, now = Date.now, warnings = [], sleep, chain = 'kite' } = {}) {
  guardNetwork(fetchImpl, 'Supabase store');
  const config = loadSupabaseConfig(env);
  const { schema } = chainOf(chain);
  const client = makePostgrestClient({ url: config.url, secretKey: config.secretKey, schema, fetchImpl: fetchImpl ?? globalThis.fetch, now, sleep });
  return { config, store: makeSupabaseStore({ client, now, warnings, chain }) };
}

/**
 * Open the chosen store of a chain: 'kite' (market_xray, the default) or 'nse' (market_xray_nse, eng review D7).
 * @param {{ kind?: string, chain?: 'kite'|'nse', env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, now?: () => number, dataDir?: string,
 *   warn?: (line: string) => void, sleep?: (ms: number) => Promise<unknown> }} [options]
 */
export async function openHistoryStore({ kind, chain = 'kite', env = process.env, fetchImpl, now = Date.now, dataDir, warn = (line) => console.error(line), sleep } = {}) {
  chainOf(chain);
  const chosen = resolveStoreKind(kind, env);
  if (chosen === 'supabase') {
    guardNetwork(fetchImpl, 'Supabase store');
    const ack = readStorageAck(env);
    if (!ack.ok) {
      throw new AdapterError({ code: 'terms_not_acknowledged', area: 'Supabase store', problem: ack.reason, hint: 'Run npm run storage:ack yourself in a terminal, or use --store local.' });
    }
    const warnings = regionWarnings(ack.region);
    for (const w of warnings) warn(w.text);
    return openSupabaseStore({ env, fetchImpl, now, warnings, sleep, chain }).store;
  }
  return makeLocalStore({ dir: localStoreDir({ dataDir, env, chain }), now, chain });
}
