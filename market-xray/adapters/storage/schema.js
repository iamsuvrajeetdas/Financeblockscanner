// The storage tables of migrations 001, 002 and 003, in SQL column order. Both stores and
// the migration test read the table list from here, so code and SQL stay in step.

export const SCHEMA = 'market_xray';
export const MIGRATION_VERSION = '002';

const table = (key, columns) => Object.freeze({ key: Object.freeze(key), columns: Object.freeze(columns) });

export const TABLES = Object.freeze({
  schema_migrations: table(['version'], ['version', 'applied_at']),
  fetch_runs: table(['run_id'], ['run_id', 'job', 'status', 'started_at', 'lease_until', 'finished_at', 'source_version', 'args', 'counts', 'error_code']),
  fetch_log: table(['run_id', 'instrument_key'], [
    'run_id', 'instrument_key', 'mode', 'requested_from', 'requested_to', 'kite_requests', 'outcome', 'bars_new', 'bars_restated',
    'bars_missing_in_source', 'bars_dropped_not_final', 'max_price_scale', 'close_check', 'restatement', 'error_code', 'error_message',
    'started_at', 'finished_at']),
  universe_snapshots: table(['snapshot_date'], ['snapshot_date', 'universe_rule', 'content_hash', 'member_count', 'document', 'built_at', 'available_at', 'provenance']),
  bar_series: table(['instrument_key'], [
    'instrument_key', 'symbol', 'instrument_token', 'current_version', 'fingerprint', 'first_session', 'last_session', 'fetched_through',
    'fetched_at', 'last_reconcile_at', 'last_run_id', 'last_outcome', 'provenance']),
  daily_bars: table(['instrument_key', 'series_version', 'session_date'], [
    'instrument_key', 'series_version', 'session_date', 'open', 'high', 'low', 'close', 'volume', 'close_check', 'missing_in_source_since',
    'source', 'source_version', 'first_retrieved_at', 'retrieved_at', 'revision', 'run_id', 'provenance']),
  computed_results: table(['instrument_key', 'rule_version', 'result_kind'], [
    'instrument_key', 'rule_version', 'result_kind', 'as_of_date', 'reference_date', 'series_fingerprint', 'calendar_fingerprint', 'cache_key',
    'engine_version', 'result', 'computed_at', 'provenance']),
  call_seals: table(['rule_set_id', 'data_date'], ['rule_set_id', 'data_date', 'seal_json', 'hash', 'prev_hash', 'sealed_at', 'inserted_at']),
});

/**
 * The NSE twin schema of migration 003 (eng review D7): the same tables, except that call_seals adds
 * cutoff_at (D9), plus job_steps, one row per daily-job step and a heartbeat per calendar day.
 */
export const NSE_SCHEMA = 'market_xray_nse';
export const NSE_MIGRATION_VERSION = '003';
export const NSE_TABLES = Object.freeze({
  ...TABLES,
  call_seals: table(['rule_set_id', 'data_date'], ['rule_set_id', 'data_date', 'seal_json', 'hash', 'prev_hash', 'sealed_at', 'cutoff_at', 'inserted_at']),
  job_steps: table(['job', 'day', 'step'], ['job', 'day', 'step', 'done_at', 'detail']),
});

/**
 * The two chains a store can hold (eng review D7): the Kite chain in market_xray (001, 002) and the
 * NSE end-of-day chain in market_xray_nse (003). Each names its schema, migration, tables and bar source.
 */
export const CHAINS = Object.freeze({
  kite: Object.freeze({ name: 'kite', schema: SCHEMA, migration: MIGRATION_VERSION, tables: TABLES, barSource: 'kite-day' }),
  nse: Object.freeze({ name: 'nse', schema: NSE_SCHEMA, migration: NSE_MIGRATION_VERSION, tables: NSE_TABLES, barSource: 'nse-udiff' }),
});

/** The chain profile by name; an unknown name is a TypeError. */
export function chainOf(name) {
  if (!Object.hasOwn(CHAINS, name)) throw new TypeError(`Unknown store chain ${String(name).slice(0, 20)}`);
  return CHAINS[name];
}

/** Columns of one table, in SQL order. */
export function columnsOf(name) {
  if (!Object.hasOwn(TABLES, name)) throw new TypeError(`Unknown storage table ${String(name).slice(0, 40)}`);
  return TABLES[name].columns;
}

/** Columns that hold a timestamptz (PostgREST returns them as +00:00 with up to 6 fraction digits). */
export const TIMESTAMP_COLUMNS = Object.freeze(['applied_at', 'started_at', 'lease_until', 'finished_at', 'fetched_at', 'last_reconcile_at',
  'first_retrieved_at', 'retrieved_at', 'built_at', 'available_at', 'computed_at', 'sealed_at', 'inserted_at', 'cutoff_at', 'done_at']);

/** Columns that hold jsonb. */
export const JSON_COLUMNS = Object.freeze(['args', 'counts', 'restatement', 'document', 'result', 'detail']);

/** Columns of the market_xray.price_text domain. */
export const PRICE_COLUMNS = Object.freeze(['open', 'high', 'low', 'close']);
