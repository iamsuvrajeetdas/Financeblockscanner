// The HistoryStore contract over private local files: the fallback store and
// the test double for Supabase. Folders are mode 700 and files 600; every write
// goes to a temporary sibling and is renamed into place, so a crash keeps the
// old file. Files hold the same snake_case rows as the database tables, and an
// unreadable file is an error (store_corrupt), never an empty store.
//
// Layout under <dir>: VERSION, lock-<job>.json, runs.json, fetch-log/<date>-<runId>.json,
// universe/<date>.json, series.json, bars/<key>/v<version>.json, results/<key>.json,
// seals/<ruleSetId>_<dataDate>.json (write-once, like the call_seals rows)
// A folder without VERSION is not a store: it counts as empty and purgeAll leaves
// it alone. purgeAll deletes only the names above (and their crash leftovers).
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContractError } from '../../src/errors.js';
import { istDate, parseDate } from '../../src/time.js';
import { AdapterError } from '../errors.js';
import { chainOf } from './schema.js';
import {
  alreadySealed, barToRow, missedCutoff, purgeRefused, checkInclude, checkInstrumentKey, checkResultKey, checkRuleSetId, checkVersion, cutoffInstant, duplicateSnapshot, finishFields,
  isInstrumentKey, jobStepToRow, logToRow, makeCachedResult, makeJobStep, noJobSteps, rowToJobStep, stepAlreadyDone, makeRun, makeSeriesState, makeUniverseRow, markUpdates, resultToRow, rowToBar, rowToLog, rowToResult, rowToRun,
  rowToSeal, rowToSeries, rowToUniverse, runToRow, runningRun, sameUniverse, sealToRow, seriesConflict, seriesToRow, storeLocked, storedBars, toInstant,
  universeToRow, unknownRun,
} from './rows.js';

export const LOCAL_STORE_VERSION = '1';
const MARKET_XRAY_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const VERSION_FILE = /^v([1-9][0-9]{0,9})\.json$/;

// The names purgeAll may delete: the store's own files and the temporary
// siblings a crash can leave (<name>.tmp-<pid>-<8 hex>). Nothing else is touched.
const TMP = '(?:\\.tmp-[0-9]+-[0-9a-f]{8})?';
const UUID_TEXT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const DATE_TEXT = '[0-9]{4}-[0-9]{2}-[0-9]{2}';
const NAMED = Object.freeze({
  rootFile: new RegExp(`^(?:series\\.json|runs\\.json|lock-[a-z-]+(?:\\.abandoned-${UUID_TEXT})?\\.json)${TMP}$|^VERSION\\.tmp-[0-9]+-[0-9a-f]{8}$`),
  barsFile: new RegExp(`^v[1-9][0-9]{0,9}\\.json${TMP}$`),
  resultFile: new RegExp(`^(.+)\\.json${TMP}$`),
  universeFile: new RegExp(`^${DATE_TEXT}\\.json${TMP}$`),
  fetchLogFile: new RegExp(`^${DATE_TEXT}-${UUID_TEXT}\\.json${TMP}$`),
  sealFile: new RegExp(`^rs-[0-9a-f]{12}_${DATE_TEXT}\\.json${TMP}$`),
  jobStepFile: new RegExp(`^(?:daily|heartbeat)_${DATE_TEXT}_[a-z-]{1,20}\\.json${TMP}$`),
});

/** True when a folder or file name is encodeURIComponent of an instrument key, as the store writes it. */
function isKeyFolder(name) {
  let key;
  try { key = decodeURIComponent(name); } catch { return false; }
  return isInstrumentKey(key) && encodeURIComponent(key) === name;
}

/**
 * @param {{ dir: string, chain?: 'kite'|'nse', now?: () => number, newId?: () => string,
 *   faults?: { beforeRename?: (relativePath: string) => void } }} options
 *   chain: which chain the folder holds (schema.js CHAINS); its bar source, seal cutoff and purge rule follow.
 *   faults is for tests only: beforeRename runs after a temporary file is written and before it replaces the real one.
 */
export function makeLocalStore({ dir, chain = 'kite', now = Date.now, newId = randomUUID, faults } = /** @type {any} */ ({})) {
  if (typeof dir !== 'string' || dir.trim() === '') throw new TypeError('makeLocalStore needs a folder');
  const profile = chainOf(chain);
  const { migration: MIGRATION_VERSION, tables: TABLES } = profile;
  const root = resolve(dir);
  if (existsSync(join(root, 'kite'))) {
    throw new AdapterError({
      code: 'config_invalid', area: 'local store', problem: `${root} holds the Kite lists folder; the store needs a folder of its own`,
      hint: 'Use the default data/store, or set MX_STORE_DIR to an empty folder.',
    });
  }
  const shown = (() => {
    const rel = relative(MARKET_XRAY_ROOT, root);
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : root;
  })();
  const where = `local · ${shown}`;
  const abs = (rel) => join(root, rel);

  const corrupt = (rel, problem) => new AdapterError({
    code: 'store_corrupt', area: 'local store', problem: `${abs(rel)} ${problem}`,
    hint: 'Restore it from a copy or delete the store folder and fetch again; it is never read as empty.',
  });

  function ensureDir(relDir) {
    const parts = relDir === '' ? [] : relDir.split('/');
    if (!existsSync(root)) {
      mkdirSync(root, { recursive: true, mode: 0o700 });
    }
    chmodSync(root, 0o700);
    let current = root;
    for (const part of parts) {
      current = join(current, part);
      if (!existsSync(current)) {
        mkdirSync(current, { mode: 0o700 });
        chmodSync(current, 0o700);
      }
    }
  }

  /** Write a file through a temporary one. With exclusive, an existing file is never replaced: EEXIST is thrown. */
  function writeText(rel, text, { exclusive = false } = {}) {
    const relDir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    ensureDir(relDir);
    const file = abs(rel);
    const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
    try {
      writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
      faults?.beforeRename?.(rel);
      if (exclusive) {
        linkSync(tmp, file);
        rmSync(tmp, { force: true });
      } else renameSync(tmp, file);
    } catch (error) {
      rmSync(tmp, { force: true });
      throw error;
    }
  }

  const writeJson = (rel, value, options) => writeText(rel, `${JSON.stringify(value, null, 1)}\n`, options);

  function readJson(rel, fallback) {
    const file = abs(rel);
    if (!existsSync(file)) return fallback;
    let value;
    try {
      value = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw corrupt(rel, 'is not valid JSON');
    }
    return value;
  }

  /** Read rows of one table from a file, converting each; a bad row means a corrupt file. */
  function readRows(rel, convert) {
    const rows = readJson(rel, []);
    if (!Array.isArray(rows)) throw corrupt(rel, 'is not a list of rows');
    try {
      return rows.map((row) => ({ row, value: convert(row) }));
    } catch (error) {
      if (error instanceof ContractError) throw corrupt(rel, `has a row that fails its check (${error.code})`);
      throw error;
    }
  }

  function list(relDir) {
    const path = abs(relDir);
    if (!existsSync(path)) return [];
    return readdirSync(path).filter((name) => !name.includes('.tmp-')).sort();
  }

  function ensureVersion() {
    ensureDir('');
    const version = readVersion();
    if (version === null) writeText('VERSION', `${LOCAL_STORE_VERSION}\n`);
  }

  function readVersion() {
    const file = abs('VERSION');
    if (!existsSync(file)) return null;
    const text = readFileSync(file, 'utf8').trim();
    if (text !== LOCAL_STORE_VERSION) {
      throw new AdapterError({
        code: 'migration_mismatch', area: 'local store', problem: `${file} says store version ${String(text).slice(0, 10)}; the code expects ${LOCAL_STORE_VERSION}`,
        hint: 'Use a store folder written by this version of Market X-Ray.',
      });
    }
    return LOCAL_STORE_VERSION;
  }

  // ---------- runs and locks ----------

  const RUNS = 'runs.json';
  const readRuns = () => readRows(RUNS, rowToRun).map((r) => r.value);
  const writeRuns = (runs) => writeJson(RUNS, runs.map(runToRow));
  const lockRel = (job) => `lock-${job}.json`;

  function readLock(job) {
    const rel = lockRel(job);
    const lock = readJson(rel, null);
    if (lock === null) return null;
    if (typeof lock !== 'object' || typeof lock.run_id !== 'string' || typeof lock.lease_until !== 'string' || typeof lock.started_at !== 'string') {
      throw corrupt(rel, 'is not a lock record');
    }
    return { runId: lock.run_id, job: lock.job, startedAt: lock.started_at, leaseUntil: lock.lease_until };
  }

  const lockRecord = (run) => ({ run_id: run.runId, job: run.job, started_at: run.startedAt, lease_until: run.leaseUntil });

  function abandon(runs, test, nowIso) {
    let n = 0;
    const out = runs.map((r) => {
      if (r.status !== 'running' || !test(r)) return r;
      n += 1;
      return makeRun({ ...r, status: 'abandoned', finishedAt: nowIso < r.startedAt ? r.startedAt : nowIso });
    });
    return { runs: out, n };
  }

  async function beginRun(input) {
    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();
    const run = runningRun(input, nowMs, newId);
    ensureVersion();
    const first = abandon(readRuns(), (r) => r.job === run.job && r.leaseUntil < nowIso && r.runId !== run.runId, nowIso);
    if (first.n > 0) writeRuns(first.runs);
    let resumed = false;
    for (let attempt = 0; ; attempt += 1) {
      try {
        writeFileSync(abs(lockRel(run.job)), `${JSON.stringify(lockRecord(run))}\n`, { flag: 'wx', mode: 0o600 });
        break;
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
        const held = readLock(run.job);
        if (held === null) continue;
        if (held.runId === run.runId) { resumed = true; break; }
        if (held.leaseUntil < nowIso && attempt < 3) {
          renameSync(abs(lockRel(run.job)), abs(`lock-${run.job}.abandoned-${held.runId}.json`));
          const later = abandon(readRuns(), (r) => r.runId === held.runId, nowIso);
          if (later.n > 0) writeRuns(later.runs);
          continue;
        }
        throw storeLocked(run.job, held);
      }
    }
    const runs = readRuns();
    if (!runs.some((r) => r.runId === run.runId)) writeRuns([...runs, run]);
    return { runId: run.runId, abandoned: first.n, resumed };
  }

  async function renewLease(runId, leaseUntil) {
    const lease = toInstant(leaseUntil, 'Run', 'leaseUntil');
    const runs = readRuns();
    const run = runs.find((r) => r.runId === runId && r.status === 'running');
    const held = run ? readLock(run.job) : null;
    if (!run || held === null || held.runId !== runId) {
      throw new AdapterError({ code: 'store_locked', area: 'storage', problem: `run ${runId} is no longer running; its lease may have been taken over`, hint: 'Stop this run and start again.' });
    }
    const renewed = makeRun({ ...run, leaseUntil: lease });
    writeJson(lockRel(run.job), lockRecord(renewed));
    writeRuns(runs.map((r) => (r.runId === runId ? renewed : r)));
    return { leaseUntil: lease };
  }

  async function finishRun({ runId, ...rest } = /** @type {any} */ ({})) {
    const f = finishFields(rest, now());
    const runs = readRuns();
    const run = runs.find((r) => r.runId === runId && r.status === 'running');
    if (!run) return { finished: false };
    const done = makeRun({ ...run, status: f.status, finishedAt: f.finishedAt, counts: f.counts, errorCode: f.errorCode });
    writeRuns(runs.map((r) => (r.runId === runId ? done : r)));
    const held = readLock(run.job);
    if (held !== null && held.runId === runId) rmSync(abs(lockRel(run.job)), { force: true });
    return { finished: true };
  }

  async function getRun(runId) {
    return readRuns().find((r) => r.runId === runId) ?? null;
  }

  // ---------- universe ----------

  const universeRel = (date) => `universe/${date}.json`;

  function readUniverse(date) {
    const rel = universeRel(date);
    const row = readJson(rel, null);
    if (row === null) return null;
    try {
      return rowToUniverse(row);
    } catch (error) {
      if (error instanceof ContractError) throw corrupt(rel, `fails its check (${error.code})`);
      throw error;
    }
  }

  async function putUniverseSnapshot(input) {
    const row = makeUniverseRow(input);
    ensureVersion();
    const existing = readUniverse(row.snapshotDate);
    if (existing === null) {
      writeJson(universeRel(row.snapshotDate), universeToRow(row));
      return { status: 'written' };
    }
    if (existing.contentHash !== row.contentHash) throw duplicateSnapshot(row.snapshotDate);
    if (sameUniverse(existing, row)) return { status: 'unchanged' };
    writeJson(universeRel(row.snapshotDate), universeToRow(row));
    return { status: 'metadata-updated' };
  }

  const universeDates = () => list('universe').map((n) => /^([0-9]{4}-[0-9]{2}-[0-9]{2})\.json$/.exec(n)?.[1]).filter(Boolean);

  async function getUniverseSnapshot({ onOrBefore } = /** @type {any} */ ({})) {
    const limit = parseDate(onOrBefore, { kind: 'Store', field: 'onOrBefore' });
    const dates = universeDates().filter((d) => d <= limit);
    return dates.length === 0 ? null : readUniverse(dates[dates.length - 1]);
  }

  // ---------- series and bars ----------

  const SERIES = 'series.json';
  const keyDir = (key) => `bars/${encodeURIComponent(key)}`;
  const barsRel = (key, version) => `${keyDir(key)}/v${version}.json`;
  const readSeries = () => readRows(SERIES, rowToSeries).map((r) => r.value);
  const writeSeries = (states) => writeJson(SERIES, [...states].sort((a, b) => (a.instrumentKey < b.instrumentKey ? -1 : 1)).map(seriesToRow));

  function readBars(key, version) {
    return readRows(barsRel(key, version), (row) => {
      if (row.instrument_key !== key || row.series_version !== version) throw new ContractError({ kind: 'StoredBar', field: 'instrument_key', code: 'bad_type', problem: 'row belongs to another series', got: row.instrument_key });
      return rowToBar(row);
    }).map((r) => r.value);
  }

  function writeBars(key, version, bars) {
    const rows = [...bars].sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1)).map((bar) => barToRow(key, version, bar, { source: profile.barSource }));
    writeJson(barsRel(key, version), rows);
  }

  function storedVersions(key) {
    return list(keyDir(key)).map((n) => VERSION_FILE.exec(n)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => a - b);
  }

  async function getSeriesStates({ instrumentKeys } = {}) {
    const all = readSeries();
    const out = new Map();
    if (instrumentKeys === undefined) {
      for (const s of all) out.set(s.instrumentKey, s);
      return out;
    }
    const wanted = new Set(instrumentKeys.map((k) => checkInstrumentKey(k)));
    for (const s of all) if (wanted.has(s.instrumentKey)) out.set(s.instrumentKey, s);
    return out;
  }

  const stateOf = (key) => readSeries().find((s) => s.instrumentKey === key) ?? null;

  async function getBars({ instrumentKey, from, to, include = 'usable' } = /** @type {any} */ ({})) {
    const key = checkInstrumentKey(instrumentKey);
    checkInclude(include);
    if (from !== undefined) parseDate(from, { kind: 'Store', field: 'from' });
    if (to !== undefined) parseDate(to, { kind: 'Store', field: 'to' });
    const state = stateOf(key);
    if (state === null) return { state: null, bars: [] };
    const bars = readBars(key, state.currentVersion).filter((b) => (from === undefined || b.sessionDate >= from) && (to === undefined || b.sessionDate <= to)
      && (include === 'all' || (b.closeCheck !== 'differs' && b.missingInSourceSince === null)));
    return { state, bars };
  }

  async function appendBars({ state, bars = [] } = /** @type {any} */ ({})) {
    const s = makeSeriesState(state);
    const listed = storedBars(bars, { source: profile.barSource });
    const all = readSeries();
    const stored = all.find((x) => x.instrumentKey === s.instrumentKey) ?? null;
    if (stored === null) throw seriesConflict(`no series is stored for ${s.instrumentKey}; write its first version with replaceSeries`);
    if (stored.currentVersion !== s.currentVersion) throw seriesConflict(`the stored version of ${s.instrumentKey} is ${stored.currentVersion}, not ${s.currentVersion}`);
    const merged = new Map(readBars(s.instrumentKey, s.currentVersion).map((b) => [b.sessionDate, b]));
    for (const bar of listed) merged.set(bar.sessionDate, bar);
    writeBars(s.instrumentKey, s.currentVersion, merged.values());
    writeSeries(all.map((x) => (x.instrumentKey === s.instrumentKey ? s : x)));
    return { written: listed.length };
  }

  async function replaceSeries({ state, bars = [] } = /** @type {any} */ ({})) {
    const s = makeSeriesState(state);
    const listed = storedBars(bars, { source: profile.barSource });
    ensureVersion();
    const all = readSeries();
    const stored = all.find((x) => x.instrumentKey === s.instrumentKey) ?? null;
    const next = stored === null ? 1 : stored.currentVersion + 1;
    if (s.currentVersion !== next) throw seriesConflict(`replacing ${s.instrumentKey} needs version ${next}, not ${s.currentVersion}`);
    const key = s.instrumentKey;
    for (const v of storedVersions(key)) if (v >= next) rmSync(abs(barsRel(key, v)), { force: true });
    writeBars(key, next, listed);
    writeSeries(stored === null ? [...all, s] : all.map((x) => (x.instrumentKey === key ? s : x)));
    let deleted = 0;
    for (const v of storedVersions(key)) {
      if (v >= next) continue;
      deleted += readJson(barsRel(key, v), []).length ?? 0;
      rmSync(abs(barsRel(key, v)), { force: true });
    }
    return { written: listed.length, deleted };
  }

  async function markBars({ instrumentKey, version, updates } = /** @type {any} */ ({})) {
    const key = checkInstrumentKey(instrumentKey);
    checkVersion(version);
    const listed = markUpdates(updates);
    const stored = stateOf(key);
    if (stored === null || stored.currentVersion !== version) throw seriesConflict(`marking ${key} version ${version}, but the stored version is ${stored?.currentVersion ?? 'none'}`);
    const byDate = new Map(readBars(key, version).map((b) => [b.sessionDate, b]));
    let updated = 0;
    const touched = new Set();
    for (const u of listed) {
      const bar = byDate.get(u.sessionDate);
      if (!bar) continue;
      const next = { ...bar };
      if ('close_check' in u.values) next.closeCheck = u.values.close_check;
      if ('missing_in_source_since' in u.values) next.missingInSourceSince = u.values.missing_in_source_since;
      byDate.set(u.sessionDate, next);
      touched.add(u.sessionDate);
    }
    updated = touched.size;
    if (updated > 0) writeBars(key, version, byDate.values());
    return { updated };
  }

  // ---------- fetch log ----------

  function logFileFor(runId, fallbackDate) {
    const run = readRuns().find((r) => r.runId === runId);
    if (!run) throw unknownRun(runId);
    return `fetch-log/${istDate(Date.parse(run.startedAt) || Date.parse(fallbackDate))}-${runId}.json`;
  }

  const logFiles = () => list('fetch-log').filter((n) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9a-f-]{36}\.json$/.test(n)).map((n) => `fetch-log/${n}`);

  async function putFetchLog(entries) {
    if (!Array.isArray(entries)) throw new TypeError('putFetchLog takes an array of entries');
    const rows = entries.map(logToRow);
    const byFile = new Map();
    for (const row of rows) {
      const rel = logFileFor(row.run_id, row.started_at);
      if (!byFile.has(rel)) byFile.set(rel, []);
      byFile.get(rel).push(row);
    }
    for (const [rel, fresh] of byFile) {
      const merged = new Map(readRows(rel, rowToLog).map(({ row }) => [row.instrument_key, row]));
      for (const row of fresh) merged.set(row.instrument_key, row);
      writeJson(rel, [...merged.values()].sort((a, b) => (a.instrument_key < b.instrument_key ? -1 : 1)));
    }
    return { written: rows.length };
  }

  async function getFetchLog({ runId } = /** @type {any} */ ({})) {
    const rel = logFiles().find((f) => f.endsWith(`-${runId}.json`));
    return rel === undefined ? [] : readRows(rel, rowToLog).map((r) => r.value);
  }

  // ---------- results ----------

  const resultsRel = (key) => `results/${encodeURIComponent(key)}.json`;

  async function getResult(input) {
    const { instrumentKey: key, ruleVersion, resultKind } = checkResultKey(input);
    const found = readRows(resultsRel(key), rowToResult).map((r) => r.value).find((r) => r.ruleVersion === ruleVersion && r.resultKind === resultKind);
    return found ?? null;
  }

  async function putResult(input) {
    const result = makeCachedResult(input);
    ensureVersion();
    const rel = resultsRel(result.instrumentKey);
    const others = readRows(rel, rowToResult).map(({ row }) => row).filter((row) => !(row.rule_version === result.ruleVersion && row.result_kind === result.resultKind));
    const rows = [...others, resultToRow(result)].sort((a, b) => (`${a.rule_version}|${a.result_kind}` < `${b.rule_version}|${b.result_kind}` ? -1 : 1));
    writeJson(rel, rows);
    return { written: 1 };
  }

  // ---------- call seals ----------

  const SEAL_FILE = new RegExp(`^(rs-[0-9a-f]{12})_${DATE_TEXT}\\.json$`);

  function readSeals(ruleSetId) {
    return list('seals').filter((n) => SEAL_FILE.exec(n)?.[1] === ruleSetId).map((n) => {
      try {
        return rowToSeal(readJson(`seals/${n}`, null));
      } catch (error) {
        if (error instanceof ContractError) throw corrupt(`seals/${n}`, `fails its check (${error.code})`);
        throw error;
      }
    });
  }

  async function putSeal(input) {
    const row = sealToRow(input);
    checkCutoff(row);
    ensureVersion();
    // The same two keys as call_seals: (rule set, data day) and (rule set, previous hash).
    if (readSeals(row.rule_set_id).some((s) => s.dataDate === row.data_date || s.prevHash === row.prev_hash)) throw alreadySealed(row.rule_set_id, row.data_date);
    try {
      // Exclusive, so an overlapping run that sealed the day after the check above is never overwritten.
      writeJson(`seals/${row.rule_set_id}_${row.data_date}.json`, { ...row, inserted_at: new Date(now()).toISOString() }, { exclusive: true });
    } catch (error) {
      if (error.code === 'EEXIST') throw alreadySealed(row.rule_set_id, row.data_date);
      throw error;
    }
    return { written: 1 };
  }

  async function getSeals({ ruleSetId } = /** @type {any} */ ({})) {
    return readSeals(checkRuleSetId(ruleSetId));
  }

  /** Record a done step of the daily job (NSE chain): write-once, like job_steps in migration 003. */
  async function putJobStep(input) {
    if (profile.name !== 'nse') throw noJobSteps();
    const s = makeJobStep(input);
    ensureVersion();
    try {
      writeJson(`job-steps/${s.job}_${s.day}_${s.step}.json`, { ...jobStepToRow(s), done_at: new Date(now()).toISOString() }, { exclusive: true });
    } catch (error) {
      if (error.code === 'EEXIST') throw stepAlreadyDone(s);
      throw error;
    }
    return { written: 1 };
  }

  /** Done steps of a job, by day then step; `day` and `step` narrow it. */
  async function getJobSteps({ job, day, step } = /** @type {any} */ ({})) {
    if (profile.name !== 'nse') throw noJobSteps();
    return list('job-steps').filter((n) => NAMED.jobStepFile.test(n) && n.startsWith(`${job}_`)).map((n) => rowToJobStep(readJson(`job-steps/${n}`, null)))
      .filter((s) => (day === undefined || s.day === day) && (step === undefined || s.step === step));
  }

  /** The NSE chain's seals need a cutoff and are refused after it, as migration 003's trigger does by the database clock (D9). */
  function checkCutoff(row) {
    const has = row.cutoff_at !== undefined;
    if (has !== (profile.name === 'nse')) {
      throw new TypeError(profile.name === 'nse' ? 'an NSE chain seal needs cutoffAt' : 'a Kite chain seal has no cutoffAt');
    }
    if (has && now() > Date.parse(row.cutoff_at)) throw missedCutoff(row.data_date, row.cutoff_at);
  }

  // ---------- maintenance ----------

  async function prune({ universeBefore, runsBefore } = {}) {
    let universe = 0;
    let runs = 0;
    if (universeBefore !== undefined) {
      const limit = parseDate(universeBefore, { kind: 'Store', field: 'universeBefore' });
      for (const date of universeDates()) {
        if (date < limit) { rmSync(abs(universeRel(date)), { force: true }); universe += 1; }
      }
    }
    if (runsBefore !== undefined) {
      const cut = cutoffInstant(runsBefore, 'runsBefore');
      const all = readRuns();
      const gone = all.filter((r) => r.startedAt < cut && r.status !== 'running');
      if (gone.length > 0) {
        const ids = new Set(gone.map((r) => r.runId));
        writeRuns(all.filter((r) => !ids.has(r.runId)));
        for (const rel of logFiles()) if (ids.has(rel.slice(-41, -5))) rmSync(abs(rel), { force: true });
        for (const name of list('')) {
          const m = /^lock-[a-z-]+\.abandoned-([0-9a-f-]{36})\.json$/.exec(name);
          if (m && ids.has(m[1])) rmSync(abs(name), { force: true });
        }
        runs = gone.length;
      }
    }
    return { universe, runs };
  }

  /** True when the folder holds a store of this version (its VERSION file); a mismatched VERSION throws. */
  const isStore = () => existsSync(root) && readVersion() !== null;

  /** Row counts per table; a folder that is not a store counts as empty and none of its files is read. */
  function countRows() {
    const counts = Object.fromEntries(Object.keys(TABLES).map((t) => [t, 0]));
    if (!isStore()) return counts;
    counts.schema_migrations = 1;
    counts.fetch_runs = readRuns().length;
    counts.fetch_log = logFiles().reduce((n, rel) => n + readRows(rel, rowToLog).length, 0);
    counts.universe_snapshots = universeDates().length;
    counts.bar_series = readSeries().length;
    for (const name of list('bars').filter(isKeyFolder)) {
      const key = decodeURIComponent(name);
      for (const v of storedVersions(key)) counts.daily_bars += readBars(key, v).length;
    }
    counts.computed_results = list('results').filter((n) => n.endsWith('.json') && isKeyFolder(n.slice(0, -'.json'.length)))
      .reduce((n, name) => n + readRows(`results/${name}`, rowToResult).length, 0);
    counts.call_seals = list('seals').filter((n) => NAMED.sealFile.test(n)).length;
    if (Object.hasOwn(counts, 'job_steps')) counts.job_steps = list('job-steps').filter((n) => NAMED.jobStepFile.test(n)).length;
    return counts;
  }

  async function ready() {
    ensureVersion();
    return { migration: MIGRATION_VERSION };
  }

  async function status() {
    const migration = isStore() ? MIGRATION_VERSION : null;
    const runs = migration !== null ? readRuns() : [];
    const lastRun = [...runs].sort((a, b) => (a.startedAt > b.startedAt ? -1 : a.startedAt < b.startedAt ? 1 : a.runId < b.runId ? -1 : 1))[0] ?? null;
    return { kind: 'local', where, migration, counts: countRows(), sizes: null, lastRun, warnings: Object.freeze([]) };
  }

  async function securityReport() {
    return null;
  }

  async function latestBarSession() {
    const states = isStore() ? readSeries() : [];
    return states.reduce((max, s) => (max === null || s.lastSession > max ? s.lastSession : max), /** @type {string | null} */ (null));
  }

  /** Remove the entries of folder `rel` that `named` accepts, then the folder itself if that left it empty. */
  function removeNamed(rel, named) {
    const path = abs(rel);
    if (!existsSync(path)) return;
    for (const name of readdirSync(path)) if (named(name) && lstatSync(join(path, name)).isFile()) rmSync(join(path, name), { force: true });
    if (readdirSync(path).length === 0) rmdirSync(path);
  }

  /**
   * Delete every stored row, keeping VERSION (as Supabase keeps schema_migrations).
   * Only files this store names are deleted: a folder without VERSION is not a
   * store and is left untouched, and a foreign file inside a store folder stays
   * (so does its sub-folder).
   */
  async function purgeAll({ confirm } = /** @type {any} */ ({})) {
    if (confirm !== 'delete-all') throw new TypeError("purgeAll needs { confirm: 'delete-all' }");
    if (profile.name === 'nse') throw purgeRefused();
    const out = { call_seals: 0, computed_results: 0, daily_bars: 0, bar_series: 0, universe_snapshots: 0, fetch_log: 0, fetch_runs: 0 };
    if (!isStore()) return out;
    const nowIso = new Date(now()).toISOString();
    for (const job of ['daily-bars', 'history']) {
      const held = readLock(job);
      if (held !== null && held.leaseUntil >= nowIso) throw storeLocked(job, held);
    }
    const counts = countRows();
    for (const table of Object.keys(out)) out[table] = counts[table];
    for (const name of existsSync(abs('bars')) ? readdirSync(abs('bars')) : []) {
      if (isKeyFolder(name)) removeNamed(`bars/${name}`, (n) => NAMED.barsFile.test(n));
    }
    removeNamed('bars', () => false);
    removeNamed('results', (n) => { const m = NAMED.resultFile.exec(n); return m !== null && isKeyFolder(m[1]); });
    removeNamed('universe', (n) => NAMED.universeFile.test(n));
    removeNamed('fetch-log', (n) => NAMED.fetchLogFile.test(n));
    removeNamed('seals', (n) => NAMED.sealFile.test(n));
    for (const name of readdirSync(root)) if (NAMED.rootFile.test(name) && lstatSync(abs(name)).isFile()) rmSync(abs(name), { force: true });
    return out;
  }

  return Object.freeze({
    kind: 'local', chain: profile.name, where, warnings: Object.freeze([]), dir: root,
    ready, beginRun, renewLease, finishRun, getRun, putUniverseSnapshot, getUniverseSnapshot, getSeriesStates, getBars, appendBars, replaceSeries,
    markBars, putFetchLog, getFetchLog, getResult, putResult, putSeal, getSeals, putJobStep, getJobSteps, prune, status, securityReport, latestBarSession, purgeAll,
  });
}
