// The HistoryStore contract over PostgREST (schema market_xray). Every write is
// filtered or keyed; a series is replaced by writing a new version and then
// switching the one bar_series pointer, so a failure before the switch leaves
// readers on the old version. Reads verify row counts (postgrest.js).
import { randomUUID } from 'node:crypto';
import { istDate, parseDate } from '../../src/time.js';
import { AdapterError } from '../errors.js';
import { chainOf } from './schema.js';
import {
  alreadySealed, barToRow, missedCutoff, purgeRefused, checkInclude, checkInstrumentKey, checkResultKey, checkRuleSetId, checkVersion, cutoffInstant, duplicateSnapshot, finishFields,
  jobStepToRow, logToRow, makeCachedResult, makeJobStep, makeSeriesState, noJobSteps, rowToJobStep, stepAlreadyDone, makeUniverseRow, markUpdates, resultToRow, rowToBar, rowToLog, rowToResult, rowToRun, rowToSeal, rowToSeries,
  rowToUniverse, runToRow, runningRun, sameUniverse, sealToRow, seriesConflict, seriesToRow, storeLocked, storedBars, summarizeSizes, toInstant, universeToRow,
  unknownRun,
} from './rows.js';
import { IN_LIST_MAX } from '../supabase/postgrest.js';

const eq = (column, value) => ({ column, op: 'eq', value });

/**
 * @param {{ client: import('../supabase/postgrest.js').PostgrestClient, chain?: 'kite'|'nse', now?: () => number,
 *   warnings?: readonly { code: string, text: string }[], newId?: () => string }} options
 *   chain: which schema the client points at (schema.js CHAINS); the client must be made with that schema.
 */
export function makeSupabaseStore({ client, chain = 'kite', now = Date.now, warnings = [], newId = randomUUID } = /** @type {any} */ ({})) {
  if (!client || typeof client.selectAll !== 'function') throw new TypeError('makeSupabaseStore needs a PostgREST client');
  const profile = chainOf(chain);
  const { schema: SCHEMA, migration: MIGRATION_VERSION, tables: TABLES } = profile;
  const cols = (table) => [...TABLES[table].columns];
  const where = `Supabase · ${client.host} · schema ${SCHEMA}`;
  const frozenWarnings = Object.freeze([...warnings].map((w) => Object.freeze({ code: w.code, text: w.text })));

  async function ready() {
    const rows = await client.selectAll('schema_migrations', { select: ['version'], order: 'version.asc' });
    const versions = rows.map((r) => r.version);
    const latest = versions[versions.length - 1] ?? null;
    if (latest !== MIGRATION_VERSION) {
      throw new AdapterError({
        code: 'migration_mismatch', area: 'Supabase schema_migrations', problem: `the database is at migration ${latest ?? 'none'}; the code expects ${MIGRATION_VERSION}`,
        hint: `Apply the storage/migrations files up to ${MIGRATION_VERSION} in the Supabase SQL editor, or run code that matches the database (see STORAGE.md).`,
      });
    }
    return { migration: MIGRATION_VERSION };
  }

  async function runningRows(job) {
    const filters = [eq('status', 'running')];
    if (job !== undefined) filters.unshift(eq('job', job));
    return (await client.selectAll('fetch_runs', { filters, order: 'started_at.asc,run_id.asc' })).map(rowToRun);
  }

  async function beginRun(input) {
    const nowMs = now();
    const run = runningRun(input, nowMs, newId);
    const nowIso = new Date(nowMs).toISOString();
    const { updated: abandoned } = await client.update('fetch_runs', {
      filters: [eq('job', run.job), eq('status', 'running'), { column: 'lease_until', op: 'lt', value: nowIso }, { column: 'run_id', op: 'neq', value: run.runId }],
      values: { status: 'abandoned', finished_at: nowIso },
    });
    try {
      await client.insert('fetch_runs', [runToRow(run)], { columns: cols('fetch_runs') });
    } catch (error) {
      if (!(error instanceof AdapterError && error.code === 'http_error' && error.pgCode === '23505')) throw error;
      const holder = (await runningRows(run.job))[0];
      if (holder && holder.runId === run.runId) return { runId: run.runId, abandoned, resumed: true };
      if (holder) throw storeLocked(run.job, holder);
      throw new AdapterError({ code: 'store_locked', area: 'storage', problem: `run ${run.runId} already exists and is not running`, hint: 'Start the run with a new run id.' });
    }
    return { runId: run.runId, abandoned, resumed: false };
  }

  async function renewLease(runId, leaseUntil) {
    const lease = toInstant(leaseUntil, 'Run', 'leaseUntil');
    const { updated } = await client.update('fetch_runs', { filters: [eq('run_id', runId), eq('status', 'running')], values: { lease_until: lease } });
    if (updated === 0) {
      throw new AdapterError({ code: 'store_locked', area: 'storage', problem: `run ${runId} is no longer running; its lease may have been taken over`, hint: 'Stop this run and start again.' });
    }
    return { leaseUntil: lease };
  }

  async function finishRun({ runId, ...rest } = /** @type {any} */ ({})) {
    const f = finishFields(rest, now());
    const { updated } = await client.update('fetch_runs', {
      filters: [eq('run_id', runId), eq('status', 'running')],
      values: { status: f.status, finished_at: f.finishedAt, counts: f.counts, error_code: f.errorCode },
    });
    return { finished: updated > 0 };
  }

  async function getRun(runId) {
    const rows = await client.selectAll('fetch_runs', { filters: [eq('run_id', runId)], order: 'run_id.asc' });
    return rows.length === 0 ? null : rowToRun(rows[0]);
  }

  async function universeOn(date) {
    const rows = await client.selectAll('universe_snapshots', { filters: [eq('snapshot_date', date)], order: 'snapshot_date.asc' });
    return rows.length === 0 ? null : rowToUniverse(rows[0]);
  }

  async function putUniverseSnapshot(input) {
    const row = makeUniverseRow(input);
    const compare = (existing) => {
      if (existing.contentHash !== row.contentHash) throw duplicateSnapshot(row.snapshotDate);
      return sameUniverse(existing, row) ? 'unchanged' : 'metadata-updated';
    };
    let existing = await universeOn(row.snapshotDate);
    if (existing === null) {
      try {
        await client.insert('universe_snapshots', [universeToRow(row)], { columns: cols('universe_snapshots') });
        return { status: 'written' };
      } catch (error) {
        if (!(error instanceof AdapterError && error.pgCode === '23505')) throw error;
        existing = await universeOn(row.snapshotDate);
        if (existing === null) throw error;
      }
    }
    const status = compare(existing);
    if (status === 'metadata-updated') {
      const { snapshot_date: _, ...values } = universeToRow(row);
      await client.update('universe_snapshots', { filters: [eq('snapshot_date', row.snapshotDate), eq('content_hash', row.contentHash)], values });
    }
    return { status };
  }

  async function getUniverseSnapshot({ onOrBefore } = /** @type {any} */ ({})) {
    const limit = parseDate(onOrBefore, { kind: 'Store', field: 'onOrBefore' });
    const dates = await client.selectAll('universe_snapshots', {
      select: ['snapshot_date'], filters: [{ column: 'snapshot_date', op: 'lte', value: limit }], order: 'snapshot_date.desc',
    });
    return dates.length === 0 ? null : universeOn(dates[0].snapshot_date);
  }

  async function getSeriesStates({ instrumentKeys } = {}) {
    const out = new Map();
    if (instrumentKeys === undefined) {
      for (const row of await client.selectAll('bar_series', { order: 'instrument_key.asc' })) {
        const state = rowToSeries(row);
        out.set(state.instrumentKey, state);
      }
      return out;
    }
    const keys = [...new Set(instrumentKeys.map((k) => checkInstrumentKey(k)))];
    const found = [];
    for (let i = 0; i < keys.length; i += IN_LIST_MAX) {
      const chunk = keys.slice(i, i + IN_LIST_MAX);
      const rows = await client.selectAll('bar_series', { filters: [{ column: 'instrument_key', op: 'in', value: chunk }], order: 'instrument_key.asc' });
      for (const row of rows) found.push(rowToSeries(row));
    }
    found.sort((a, b) => (a.instrumentKey < b.instrumentKey ? -1 : a.instrumentKey > b.instrumentKey ? 1 : 0));
    for (const state of found) out.set(state.instrumentKey, state);
    return out;
  }

  async function stateOf(key) {
    return (await getSeriesStates({ instrumentKeys: [key] })).get(key) ?? null;
  }

  async function getBars({ instrumentKey, from, to, include = 'usable' } = /** @type {any} */ ({})) {
    const key = checkInstrumentKey(instrumentKey);
    checkInclude(include);
    if (from !== undefined) parseDate(from, { kind: 'Store', field: 'from' });
    if (to !== undefined) parseDate(to, { kind: 'Store', field: 'to' });
    const state = await stateOf(key);
    if (state === null) return { state: null, bars: [] };
    const filters = [eq('instrument_key', key), eq('series_version', state.currentVersion)];
    if (from !== undefined) filters.push({ column: 'session_date', op: 'gte', value: from });
    if (to !== undefined) filters.push({ column: 'session_date', op: 'lte', value: to });
    if (include === 'usable') {
      filters.push({ column: 'close_check', op: 'neq', value: 'differs' });
      filters.push({ column: 'missing_in_source_since', op: 'is', value: null });
    }
    const rows = await client.selectAll('daily_bars', { filters, order: 'session_date.asc' });
    return { state, bars: rows.map(rowToBar) };
  }

  async function appendBars({ state, bars = [] } = /** @type {any} */ ({})) {
    const s = makeSeriesState(state);
    const list = storedBars(bars, { source: profile.barSource });
    const stored = await stateOf(s.instrumentKey);
    if (stored === null) throw seriesConflict(`no series is stored for ${s.instrumentKey}; write its first version with replaceSeries`);
    if (stored.currentVersion !== s.currentVersion) throw seriesConflict(`the stored version of ${s.instrumentKey} is ${stored.currentVersion}, not ${s.currentVersion}`);
    const rows = list.map((bar) => barToRow(s.instrumentKey, s.currentVersion, bar, { source: profile.barSource }));
    await client.upsert('daily_bars', rows, { onConflict: TABLES.daily_bars.key, columns: cols('daily_bars') });
    await client.upsert('bar_series', [seriesToRow(s)], { onConflict: TABLES.bar_series.key, columns: cols('bar_series') });
    return { written: rows.length };
  }

  async function replaceSeries({ state, bars = [] } = /** @type {any} */ ({})) {
    const s = makeSeriesState(state);
    const list = storedBars(bars, { source: profile.barSource });
    const stored = await stateOf(s.instrumentKey);
    const next = stored === null ? 1 : stored.currentVersion + 1;
    if (s.currentVersion !== next) throw seriesConflict(`replacing ${s.instrumentKey} needs version ${next}, not ${s.currentVersion}`);
    const key = s.instrumentKey;
    // Leftovers of a failed attempt at this version (never visible to readers) go first.
    await client.remove('daily_bars', { filters: [eq('instrument_key', key), { column: 'series_version', op: 'gte', value: next }] });
    const rows = list.map((bar) => barToRow(key, next, bar, { source: profile.barSource }));
    await client.insert('daily_bars', rows, { columns: cols('daily_bars') });
    await client.upsert('bar_series', [seriesToRow(s)], { onConflict: TABLES.bar_series.key, columns: cols('bar_series') });
    const { deleted } = await client.remove('daily_bars', { filters: [eq('instrument_key', key), { column: 'series_version', op: 'lt', value: next }] });
    return { written: rows.length, deleted };
  }

  async function markBars({ instrumentKey, version, updates } = /** @type {any} */ ({})) {
    const key = checkInstrumentKey(instrumentKey);
    checkVersion(version);
    const list = markUpdates(updates);
    const stored = await stateOf(key);
    if (stored === null || stored.currentVersion !== version) throw seriesConflict(`marking ${key} version ${version}, but the stored version is ${stored?.currentVersion ?? 'none'}`);
    const groups = new Map();
    for (const u of list) {
      const id = JSON.stringify(u.values);
      if (!groups.has(id)) groups.set(id, { values: u.values, dates: [] });
      groups.get(id).dates.push(u.sessionDate);
    }
    let updated = 0;
    for (const { values, dates } of groups.values()) {
      for (let i = 0; i < dates.length; i += IN_LIST_MAX) {
        const chunk = dates.slice(i, i + IN_LIST_MAX);
        const res = await client.update('daily_bars', {
          filters: [eq('instrument_key', key), eq('series_version', version), { column: 'session_date', op: 'in', value: chunk }], values,
        });
        updated += res.updated;
      }
    }
    return { updated };
  }

  async function putFetchLog(entries) {
    if (!Array.isArray(entries)) throw new TypeError('putFetchLog takes an array of entries');
    const rows = entries.map(logToRow);
    // The same refusal as the local store, before the foreign key would answer 409.
    for (const runId of new Set(rows.map((r) => r.run_id))) if (await getRun(runId) === null) throw unknownRun(runId);
    await client.upsert('fetch_log', rows, { onConflict: TABLES.fetch_log.key, columns: cols('fetch_log') });
    return { written: rows.length };
  }

  async function getFetchLog({ runId } = /** @type {any} */ ({})) {
    const rows = await client.selectAll('fetch_log', { filters: [eq('run_id', runId)], order: 'instrument_key.asc' });
    return rows.map(rowToLog);
  }

  async function getResult(input) {
    const { instrumentKey, ruleVersion, resultKind } = checkResultKey(input);
    const rows = await client.selectAll('computed_results', {
      filters: [eq('instrument_key', instrumentKey), eq('rule_version', ruleVersion), eq('result_kind', resultKind)], order: 'instrument_key.asc',
    });
    return rows.length === 0 ? null : rowToResult(rows[0]);
  }

  async function putResult(input) {
    const result = makeCachedResult(input);
    await client.upsert('computed_results', [resultToRow(result)], { onConflict: TABLES.computed_results.key, columns: cols('computed_results') });
    return { written: 1 };
  }

  async function putSeal(input) {
    const row = sealToRow(input);
    if ((row.cutoff_at !== undefined) !== (profile.name === 'nse')) {
      throw new TypeError(profile.name === 'nse' ? 'an NSE chain seal needs cutoffAt' : 'a Kite chain seal has no cutoffAt');
    }
    try {
      await client.insert('call_seals', [row], { columns: Object.keys(row) });
    } catch (error) {
      // The primary key (rule set, data day) or the unique (rule set, previous hash).
      if (error instanceof AdapterError && error.pgCode === '23505') throw alreadySealed(row.rule_set_id, row.data_date);
      // Migration 003's trigger, by the database clock (D9).
      if (error instanceof AdapterError && error.pgCode === 'P0001' && /missed the cutoff/.test(error.message)) throw missedCutoff(row.data_date, row.cutoff_at);
      throw error;
    }
    return { written: 1 };
  }

  async function getSeals({ ruleSetId } = /** @type {any} */ ({})) {
    const rows = await client.selectAll('call_seals', { filters: [eq('rule_set_id', checkRuleSetId(ruleSetId))], order: 'data_date.asc' });
    return rows.map(rowToSeal);
  }

  /** Record a done step of the daily job (NSE chain); done_at is the database's now(). */
  async function putJobStep(input) {
    if (profile.name !== 'nse') throw noJobSteps();
    const s = makeJobStep(input);
    const row = jobStepToRow(s);
    try {
      await client.insert('job_steps', [row], { columns: Object.keys(row) });
    } catch (error) {
      if (error instanceof AdapterError && error.pgCode === '23505') throw stepAlreadyDone(s);
      throw error;
    }
    return { written: 1 };
  }

  /** Done steps of a job, by day then step; `day` and `step` narrow it. */
  async function getJobSteps({ job, day, step } = /** @type {any} */ ({})) {
    if (profile.name !== 'nse') throw noJobSteps();
    const filters = [eq('job', job), ...(day === undefined ? [] : [eq('day', day)]), ...(step === undefined ? [] : [eq('step', step)])];
    return (await client.selectAll('job_steps', { filters, order: 'day.asc,step.asc' })).map(rowToJobStep);
  }

  async function prune({ universeBefore, runsBefore } = {}) {
    let universe = 0;
    let runs = 0;
    if (universeBefore !== undefined) {
      const limit = parseDate(universeBefore, { kind: 'Store', field: 'universeBefore' });
      universe = (await client.remove('universe_snapshots', { filters: [{ column: 'snapshot_date', op: 'lt', value: limit }] })).deleted;
    }
    if (runsBefore !== undefined) {
      const cut = cutoffInstant(runsBefore, 'runsBefore');
      runs = (await client.remove('fetch_runs', { filters: [{ column: 'started_at', op: 'lt', value: cut }, { column: 'status', op: 'neq', value: 'running' }] })).deleted;
    }
    return { universe, runs };
  }

  async function lastRun() {
    const rows = await client.selectAll('fetch_runs', { order: 'started_at.desc,run_id.asc' });
    return rows.length === 0 ? null : rowToRun(rows[0]);
  }

  async function status() {
    const { migration } = await ready();
    const counts = {};
    for (const table of Object.keys(TABLES)) counts[table] = await client.count(table);
    const sizes = summarizeSizes(await client.rpc('storage_sizes'));
    return { kind: 'supabase', where, migration, counts, sizes, lastRun: await lastRun(), warnings: frozenWarnings };
  }

  async function securityReport() {
    const rows = await client.rpc('security_report');
    if (!Array.isArray(rows)) throw new AdapterError({ code: 'http_error', area: 'Supabase POST rpc/security_report', problem: 'the report was not a list of rows' });
    return rows;
  }

  async function latestBarSession() {
    const rows = await client.selectAll('bar_series', { select: ['last_session'], order: 'last_session.desc' });
    return rows.length === 0 ? null : rows[0].last_session;
  }

  async function purgeAll({ confirm } = /** @type {any} */ ({})) {
    if (confirm !== 'delete-all') throw new TypeError("purgeAll needs { confirm: 'delete-all' }");
    if (profile.name === 'nse') throw purgeRefused();
    const nowIso = new Date(now()).toISOString();
    const live = (await runningRows()).filter((r) => r.leaseUntil >= nowIso);
    if (live.length > 0) throw storeLocked(live[0].job, live[0]);
    const year = Number(istDate(now()).slice(0, 4));
    const out = {};
    out.call_seals = (await client.remove('call_seals', { filters: [{ column: 'data_date', op: 'gte', value: '1900-01-01' }] })).deleted;
    out.computed_results = (await client.remove('computed_results', { filters: [{ column: 'as_of_date', op: 'gte', value: '1900-01-01' }] })).deleted;
    let bars = 0;
    for (let y = year - 10; y <= year; y += 1) {
      bars += (await client.remove('daily_bars', {
        filters: [{ column: 'session_date', op: 'gte', value: `${y}-01-01` }, { column: 'session_date', op: 'lte', value: `${y}-12-31` }],
      })).deleted;
    }
    bars += (await client.remove('daily_bars', { filters: [{ column: 'session_date', op: 'gte', value: '1900-01-01' }] })).deleted;
    out.daily_bars = bars;
    out.bar_series = (await client.remove('bar_series', { filters: [{ column: 'instrument_key', op: 'not.is', value: null }] })).deleted;
    out.universe_snapshots = (await client.remove('universe_snapshots', { filters: [{ column: 'snapshot_date', op: 'gte', value: '1900-01-01' }] })).deleted;
    out.fetch_log = await client.count('fetch_log');
    out.fetch_runs = (await client.remove('fetch_runs', { filters: [{ column: 'started_at', op: 'gte', value: '1900-01-01' }] })).deleted;
    return out;
  }

  return Object.freeze({
    kind: 'supabase', chain: profile.name, where, warnings: frozenWarnings,
    ready, beginRun, renewLease, finishRun, getRun, putUniverseSnapshot, getUniverseSnapshot, getSeriesStates, getBars, appendBars, replaceSeries,
    markBars, putFetchLog, getFetchLog, getResult, putResult, putSeal, getSeals, putJobStep, getJobSteps, prune, status, securityReport, latestBarSession, purgeAll,
  });
}
