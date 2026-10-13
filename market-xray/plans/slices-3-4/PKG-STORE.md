# Package STORE: Private storage: Supabase (PostgREST) and local store, secrets, acknowledgement, check, purge

Depends on: nothing

## Files owned (write only these)
- market-xray/adapters/errors.js
- market-xray/adapters/secrets/env-file.js
- market-xray/adapters/secrets/prompt.js
- market-xray/adapters/secrets/secret-set.js
- market-xray/adapters/supabase/config.js
- market-xray/adapters/supabase/postgrest.js
- market-xray/adapters/storage/schema.js
- market-xray/adapters/storage/rows.js
- market-xray/adapters/storage/store.js
- market-xray/adapters/storage/local-store.js
- market-xray/adapters/storage/supabase-store.js
- market-xray/adapters/storage/ack.js
- market-xray/adapters/storage/check.js
- market-xray/adapters/storage/purge.js
- market-xray/storage/migrations/001_init.sql
- market-xray/storage/migrations/900_drop.sql
- market-xray/STORAGE.md
- market-xray/test/secret.test.js
- market-xray/test/postgrest.test.js
- market-xray/test/storage-store.test.js
- market-xray/test/storage-migration.test.js
- market-xray/test/storage-cli.test.js
- market-xray/test/_support/fake-postgrest.js
- market-xray/test/_support/fake-tty.js
- market-xray/test/_support/store-contract.js
- market-xray/test/_support/no-network.js

## Spec
PURPOSE
Private storage for the history engine:
- schema market_xray on Supabase project zvxgvakamywpuqpwxjij, reached only through PostgREST with the server-side secret key;
- a local file store with the same contract, used as fallback and test double.
It keeps only:
- daily bars of the universe;
- universe snapshots;
- a run log;
- computed history results.
It never keeps ticks, quotes or depth.
This package makes no Kite calls and changes no src/ or ui/ file. Edit only filesOwned.

RUN TESTS (from market-xray/)
TZ=UTC node --test test/secret.test.js test/postgrest.test.js test/storage-store.test.js test/storage-migration.test.js test/storage-cli.test.js
Repeat with the two other time zones.
Every test file starts with `import './_support/no-network.js';`.
no-network.js:
- sets process.env.MARKET_XRAY_CONFIG_DIR to a fresh mkdtemp folder;
- sets MX_STORE_DIR to another fresh folder;
- replaces globalThis.fetch with a function that throws Error('network disabled in tests').

CONSTRAINTS
- Never put a key into an error, a log line, a return value or any file outside ~/.config/market-xray.
- The publishable key is never used for data.
- Never select a store automatically.
- Under node --test, never touch real settings or a real service.

1. adapters/errors.js
ADAPTER_ERROR_CODES, frozen, code -> meaning. The text is exact and is mirrored in SPEC §14 with adp- anchors:
- config_missing: 'A required setting is missing from the private settings file and the environment.'
- config_invalid: 'A setting has the wrong form.'
- config_insecure: 'The private settings file can be read by other users.'
- test_guard: 'A test tried to reach real settings or a real service.'
- not_a_terminal: 'A secret or acknowledgement can only be entered in an interactive terminal.'
- cancelled: 'The prompt was cancelled.'
- http_error: 'The service refused the request.'
- retry_exhausted: 'The service kept failing after every retry.'
- network_error: 'The service could not be reached.'
- auth_rejected: 'The service rejected the key.'
- schema_not_exposed: 'The market_xray schema is not in the Data API exposed schemas.'
- table_missing: 'A storage table is missing; the migration has not run.'
- migration_mismatch: 'The database schema version or columns differ from the code.'
- permission_denied: 'The key lacks privileges on a storage table.'
- read_only: 'The database is read-only, as on the free plan above 500 MB.'
- row_count_mismatch: 'A read returned a different number of rows than the service counted.'
- store_locked: 'Another run holds the storage lock.'
- store_corrupt: 'A local store file cannot be read as written.'
- duplicate_snapshot: 'A universe snapshot with different content already exists for that date.'
- series_conflict: 'A bar series write does not follow the stored series version.'
- terms_not_acknowledged: 'Storing Kite data needs a one-time acknowledgement of the storage caveat.'
- region_not_india: 'The Supabase project region is not recorded as an Indian region.'
- insecure_database: 'The database grants access beyond the secret key.'
- kite_session: 'The Kite session is missing or expired.'
- kite_permission: 'Kite refused a request for lack of permission or subscription.'
- kite_rejected: 'Kite refused a request parameter.'
- bad_candle: 'A Kite candle failed validation.'

class AdapterError extends Error
- Constructor: ({code, area, problem, hint, status, pgCode, secrets = []}). An unknown code throws TypeError.
- message: '<area>: <problem>' + (status ? ' (HTTP <status>[, <pgCode>])' : '') + '. Fix: <hint or meaning> See SPEC.md#adp-<code>'. It is passed through redact(…, secrets), then sanitize(…, 300) from '../src/errors.js'.
- Properties: name 'AdapterError', code, area, status, pgCode, hint. Never headers or bodies.

redact(text, secrets = []) replaces each of these with '[redacted]':
- every exact secret;
- sb_secret_[A-Za-z0-9_-]+
- sb_publishable_[A-Za-z0-9_-]+
- eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+
- token [A-Za-z0-9]+:[A-Za-z0-9]+

2. adapters/secrets/env-file.js
- ENV_FILES = ['supabase','storage']
- configDir(env = process.env): env.MARKET_XRAY_CONFIG_DIR, or ~/.config/market-xray. Under process.env.NODE_TEST_CONTEXT with no MARKET_XRAY_CONFIG_DIR, throw AdapterError test_guard.
- envFilePath(name, env)
- parseEnv(text): same rules as the Kite parseEnv (KEY=VALUE, # comments, quotes stripped).
- readEnvFile(name, env) -> {} when the file is missing. Throws config_insecure when (mode & 0o077) != 0; the message includes 'chmod 600 <path>'.
- writeEnvValues(name, values, env) -> {file}
  - folder 0o700, plus chmod;
  - writes to '<file>.tmp-<pid>' with flag wx and mode 0o600, renames, then chmod 0o600;
  - replaces the given keys in place and keeps other lines and comments in order;
  - appends new keys;
  - a value with CR, LF, NUL or leading or trailing space throws TypeError.
- fingerprint(value) -> the first 8 hex characters of its SHA-256.

3. adapters/secrets/prompt.js
readValue({input = process.stdin, output = process.stdout, prompt, mask = true}) -> Promise<string>, trimmed
- not_a_terminal when !input.isTTY.
- Ctrl-C, or Ctrl-D on empty input, gives cancelled.
- Writes one '*' per accepted character.
- Backspace (\u007f or \b) deletes.
- An empty Enter is ignored.
- ESC [ … sequences ending in a final byte @ to ~ are dropped (this covers bracketed paste). Other control characters are dropped.
- Raw mode is restored and the input paused in a finally block.
readLine(...) is the same with mask false.

4. adapters/secrets/secret-set.js
CLI: npm run secret:set -- supabase. 'supabase' is the only target; anything else throws an Error naming it.
main({argv, env, input, output, print}) -> {ok, target, file, saved:[{key, length, fingerprint}]}
- Reads SUPABASE_SECRET_KEY masked and checks it with checkSupabaseSecret.
- Up to 3 tries; each failure prints the problem, never the value. After that, config_invalid.
- Writes SUPABASE_SECRET_KEY, and SUPABASE_URL=https://zvxgvakamywpuqpwxjij.supabase.co if absent. Other lines are kept.
- Prints 'Saved SUPABASE_SECRET_KEY (<n> characters, fingerprint <8 hex>) to <file> (mode 600). The value was not printed.'

5. adapters/supabase/config.js
Constants:
- SUPABASE_PROJECT_REF = 'zvxgvakamywpuqpwxjij'
- SUPABASE_URL_FIXED = 'https://zvxgvakamywpuqpwxjij.supabase.co'
- SCHEMA = 'market_xray'
Checkers return {ok, value} or {ok:false, problem}, and a problem never quotes the input:
- checkSupabaseUrl: strip one trailing '/', then require exact equality with SUPABASE_URL_FIXED.
- checkSupabaseSecret: ^sb_secret_[A-Za-z0-9_-]{20,200}$.
  - An sb_publishable_ value gets 'that is the publishable key; it is public by design and cannot be used to store data. Use the secret key (sb_secret_…)'.
  - An eyJ value gets 'legacy JWT keys are not accepted; create a secret key in Settings > API Keys'.
- checkPublishable: ^sb_publishable_[A-Za-z0-9_-]{20,200}$.
loadSupabaseConfig(env) -> frozen {url, host, projectRef, schema, file, hasPublishable}
- secretKey and publishableKey are non-enumerable properties (Object.defineProperty).
- Environment variables override the file.
- Errors: config_missing (hint: npm run secret:set -- supabase), config_invalid, config_insecure.
isSupabaseConfigured(env) -> boolean; never throws.

6. adapters/supabase/postgrest.js
Constants:
- RETRY_POLICY = {maxAttempts:5, baseDelayMs:500, maxDelayMs:8000, maxRetryAfterMs:30000, timeoutMs:30000}
- RETRYABLE_STATUS = [408,429,500,502,503,504,520,521,522,523,524]
- PAGE_SIZE = 1000
- UPSERT_BATCH = 500
- IN_LIST_MAX = 100
- USER_AGENT = 'market-xray-storage/1 (node)'

makePostgrestClient({url, secretKey, schema = 'market_xray', fetchImpl, sleep, random = Math.random, now = Date.now, policy}) -> frozen {host, schema, selectAll, upsert, insert, update, remove, count, rpc}
fetchImpl is required; there is no default.

Headers on every request:
- apikey: secretKey
- Accept-Profile: schema on GET and HEAD; Content-Profile: schema on POST, PATCH, DELETE and rpc
- Content-Type: application/json
- User-Agent: USER_AGENT
- never an Authorization header

selectAll(table, {select = '*', filters = [], order}) -> rows
- order is required.
- Request: GET /rest/v1/<table>?select=…&<filters>&order=col.dir with Range-Unit: items and Range: offset-(offset+999). The first request also sends Prefer: count=exact.
- Parse Content-Range ('a-b/total' or '*/total').
- offset advances by the rows actually received. Stop when offset >= total or a page comes back empty.
- If the total read differs from the counted total, throw row_count_mismatch.

upsert(table, rows, {onConflict, columns}) -> {written, requests}
- POST <table>?on_conflict=…&columns=… with Prefer: resolution=merge-duplicates,return=minimal.
- Batches of 500. Every row must have exactly the given columns, else TypeError before sending. An empty list sends nothing.
insert(table, rows, {columns}) -> {written}
- A 409 becomes http_error with pgCode '23505'.
update(table, {filters, values}) -> {updated}
- PATCH with Prefer: return=minimal,count=exact; the count comes from Content-Range '*/N'.
remove(table, {filters}) -> {deleted}
- Empty filters throw TypeError.
count(table, {filters}) -> number
rpc(fn, args) -> JSON (POST /rest/v1/rpc/<fn>)

Filters: {column, op in eq neq gt gte lt lte in is, value}
- Names must match ^[a-z_][a-z0-9_]*$, else TypeError.
- Values go through encodeURIComponent.
- in builds in.("v1","v2") with \ and " escaped, at most 100 values.
- is takes null, true or false.

Retries:
- On a RETRYABLE status or a thrown fetch error (each request uses AbortSignal.timeout).
- Delay: min(8000, 500*2^(n-1)) * (0.5 + random()/2), or Retry-After * 1000 capped at 30000.
- After the last attempt: retry_exhausted for statuses, network_error for thrown errors.
- Never retried: 400, 401, 403, 404, 405, 406, 409.

Error mapping:
- 401, PGRST301 or PGRST302 -> auth_rejected
- PGRST106 -> schema_not_exposed (hint names Integrations > Data API > Settings > Exposed schemas)
- 42P01 or PGRST205 -> table_missing (hint: apply storage/migrations/001_init.sql)
- PGRST204 or 42703 -> migration_mismatch
- 42501 -> permission_denied
- 25006 -> read_only
- anything else -> http_error
Every error is built with secrets:[secretKey].

7. adapters/storage/schema.js
- SCHEMA = 'market_xray'; MIGRATION_VERSION = '001'
- TABLES gives {key, columns} for each table, in SQL column order:
  - schema_migrations: key [version]; columns version, applied_at
  - fetch_runs: key [run_id]; columns run_id, job, status, started_at, lease_until, finished_at, source_version, args, counts, error_code
  - fetch_log: key [run_id, instrument_key]; columns run_id, instrument_key, mode, requested_from, requested_to, kite_requests, outcome, bars_new, bars_restated, bars_missing_in_source, bars_dropped_not_final, max_price_scale, close_check, restatement, error_code, error_message, started_at, finished_at
  - universe_snapshots: key [snapshot_date]; columns snapshot_date, universe_rule, content_hash, member_count, document, built_at, available_at, provenance
  - bar_series: key [instrument_key]; columns instrument_key, symbol, instrument_token, current_version, fingerprint, first_session, last_session, fetched_through, fetched_at, last_reconcile_at, last_run_id, last_outcome, provenance
  - daily_bars: key [instrument_key, series_version, session_date]; columns instrument_key, series_version, session_date, open, high, low, close, volume, close_check, missing_in_source_since, source, source_version, first_retrieved_at, retrieved_at, revision, run_id, provenance
  - computed_results: key [instrument_key, rule_version, result_kind]; columns instrument_key, rule_version, result_kind, as_of_date, reference_date, series_fingerprint, calendar_fingerprint, cache_key, engine_version, result, computed_at, provenance
- columnsOf(table)

8. adapters/storage/rows.js
Value constructors. They throw ContractError with existing codes, take kinds 'StoredBar', 'SeriesState', 'FetchLogEntry', 'UniverseRow' and 'CachedResult', return frozen objects, and use checkShape from '../../src/validate.js'.

makeStoredBar({sessionDate, open, high, low, close, volume, closeCheck, missingInSourceSince, revision, firstRetrievedAt, retrievedAt, runId, provenance})
- Prices are canonical decimal strings: formatPrice(parsePrice(t)) === t, else bad_price.
- low <= open and close <= high, else inverted_range.
- volume is a safe integer >= 0, else bad_quantity.
- closeCheck is matches, differs or unchecked.
- missingInSourceSince is null or a date after sessionDate.
- revision >= 1.
- firstRetrievedAt >= istInstant(sessionDate+1 day, 8, 0), else availability_before_event.
- retrievedAt >= firstRetrievedAt, else time_order.
- runId is a UUID, else bad_type.
- provenance is observed or synthetic.

makeSeriesState({instrumentKey, symbol, instrumentToken, currentVersion, fingerprint, firstSession, lastSession, fetchedThrough, fetchedAt, lastReconcileAt, lastRunId, lastOutcome, provenance})
- fingerprint matches ^[0-9a-f]{16}$.
- instrumentKey is 'NSE:EQ:<symbol>:EQ'.
- firstSession <= lastSession <= fetchedThrough.
- lastOutcome is ok, no_new_session, restated or error.

makeFetchLogEntry
makeUniverseRow({snapshotDate, universeRule, contentHash, memberCount, document, builtAt, availableAt, provenance})
makeCachedResult({instrumentKey, ruleVersion, resultKind:'comparison'|'counts', asOfDate, referenceDate|null, seriesFingerprint, calendarFingerprint, cacheKey, engineVersion, result, computedAt, provenance})
- result must contain no non-integer number (assertNoFloats).
- Its JSON must be at most 262144 bytes, else unsafe_text.

Converters between camelCase values and snake_case rows:
- barToRow(key, version, bar, {source:'kite-day', sourceVersion:'kite-day-1'}) and rowToBar(row). A price column that is not a JSON string throws bad_price with the hint 'price columns are text'.
- seriesToRow/rowToSeries, logToRow, universeToRow/rowToUniverse, resultToRow/rowToResult.
- PostgREST timestamps (+00:00, up to 6 fraction digits) are canonicalised to Z with milliseconds.
- assertNoFloats(value, path) throws bad_type.

9. adapters/storage/store.js
STORE_KINDS = ['local','supabase']
openHistoryStore({kind, env = process.env, fetchImpl, now = Date.now, dataDir}) -> Promise<HistoryStore>
- kind is the argument, else env.MX_STORE.
- Missing kind -> config_missing ('choose --store local|supabase or set MX_STORE'). An unknown kind -> config_invalid.
- Supabase:
  - process.env.NODE_TEST_CONTEXT set and fetchImpl undefined -> test_guard;
  - readStorageAck(env) must be ok, else terms_not_acknowledged;
  - its region must be in INDIA_REGIONS, else region_not_india;
  - then loadSupabaseConfig and makePostgrestClient (fetchImpl ?? globalThis.fetch).
- Local: makeLocalStore({dir: dataDir ?? env.MX_STORE_DIR ?? DEFAULT_STORE_DIR (market-xray/data/store/), now}).

HistoryStore contract. All methods are async except kind and where. Both stores pass the same contract suite.
Types:
- SeriesState and StoredBar as defined by rows.js.
- StoredBar includes sessionDate.
- BarRow = {date, open, high, low, close, volume}, with canonical decimal text prices.
- UniverseRow and CachedResult as in rows.js.

kind, where
- strings, never secrets; for example 'Supabase · zvxgvakamywpuqpwxjij.supabase.co · schema market_xray' or 'local · data/store'.

ready() -> {migration:'001'}
- Throws table_missing, schema_not_exposed, migration_mismatch or auth_rejected.

beginRun({runId, job:'daily-bars'|'history', startedAt, leaseUntil, sourceVersion, args})
- First, running runs of that job whose lease has expired are marked abandoned (finished_at = now).
- Then a plain insert.
- A conflict reads the running row. If its run_id is ours, continue; otherwise throw store_locked naming the holder's start and lease end.

renewLease(runId, leaseUntil)
finishRun({runId, finishedAt, status:'ok'|'partial'|'failed', counts, errorCode = null})

putUniverseSnapshot(row) -> {status:'written'|'unchanged'|'metadata-updated'}
- A different contentHash for the same date throws duplicate_snapshot.

getUniverseSnapshot({onOrBefore}) -> row | null
- Returns the newest snapshot dated on or before onOrBefore.

getSeriesStates({instrumentKeys} = {}) -> Map<key, SeriesState>
- Requests are split into chunks of 100 keys.

getBars({instrumentKey, from, to, include = 'usable'}) -> {state|null, bars: StoredBar[]}, ascending
- Reads only the current version.
- 'usable' excludes closeCheck 'differs' and missingInSourceSince not null.
- 'all' returns every row.

appendBars({state, bars})
- Upserts the bars into version state.currentVersion, then upserts the bar_series row.
- state.currentVersion must equal the stored current version, else series_conflict.

replaceSeries({state, bars}) -> {written, deleted}
- state.currentVersion must be the stored version + 1 (or 1 when nothing is stored), else series_conflict.
- Steps, in order: insert every row with the new version; upsert bar_series (the single pointer switch); delete rows with series_version < new.
- A failure before the switch leaves readers on the old version.

markBars({instrumentKey, version, updates:[{sessionDate, closeCheck?, missingInSourceSince?}]}) -> {updated}
putFetchLog(entries)
getResult({instrumentKey, ruleVersion, resultKind}) -> CachedResult | null
putResult(cachedResult)
- Upsert on (instrument_key, rule_version, result_kind).

prune({universeBefore, runsBefore}) -> {universe, runs}
- Never deletes a running run.

status() -> {kind, where, migration, counts:{table:n}, sizes|null, lastRun|null}
securityReport() -> rows (supabase) or null (local)
latestBarSession() -> the maximum lastSession over bar_series, or null
purgeAll({confirm:'delete-all'}) -> {table: deleted}
- Throws store_locked while a lease is live.

10. Local store and Supabase store
local-store.js, makeLocalStore({dir, now}):
- Folder modes 700 and file modes 600. Every write goes to a temp file, then a rename.
- Files: VERSION ('1'), lock-<job>.json, runs.json, fetch-log/<date>-<runId>.json, universe/<date>.json, series.json, bars/<encodeURIComponent(key)>/v<version>.json, results/<encodeURIComponent(key)>.json.
- The lock is created with flag wx. An expired lease is renamed to lock-<job>.abandoned-<runId>.json, and creation is retried.
- An unparseable file throws store_corrupt naming its path. It is never read as empty.

supabase-store.js, makeSupabaseStore({client, now}): implements the contract with the client.
- ready(): selects schema_migrations ordered by version.
- usable filter: close_check=neq.differs&missing_in_source_since=is.null.
- beginRun abandon step: PATCH fetch_runs?job=eq.<job>&status=eq.running&lease_until=lt.<now> with {status:'abandoned', finished_at}.
- prune: DELETE universe_snapshots?snapshot_date=lt.<d> and fetch_runs?started_at=lt.<i>&status=neq.running.
- status(): counts via count(), sizes via rpc storage_sizes, and the last run.
- purgeAll deletes, in order:
  1. computed_results?as_of_date=gte.1900-01-01
  2. daily_bars, one year at a time for D.year-10 to D.year, then session_date=gte.1900-01-01
  3. bar_series?instrument_key=not.is.null
  4. universe_snapshots?snapshot_date=gte.1900-01-01
  5. fetch_runs?started_at=gte.1900-01-01 (cascades to fetch_log)
  It keeps schema_migrations.

11. adapters/storage/ack.js (CLI npm run storage:ack)
Constants:
- INDIA_REGIONS = ['ap-south-1']
- ACK_PHRASE = 'I ACCEPT THE KITE STORAGE CAVEAT'
- CAVEAT_TEXT: a fixed paragraph.
  - Kite's terms bar building databases or permanent copies of API content without Zerodha's permission ('Scrape, build databases, or otherwise create permanent copies').
  - Use is limited to India.
  - Content may not be passed to third parties; a hosted Supabase project is a third-party processor; the local store avoids that.
  - Market X-Ray keeps only daily bars of the universe, universe snapshots, a run log and computed history, privately and deletably.
  - Written permission is not held.
- caveatHash() -> the first 8 hex characters of SHA-256(CAVEAT_TEXT).
main({env, input, output, print}):
- Requires a TTY (not_a_terminal).
- Prints the caveat.
- The user must type ACK_PHRASE exactly (3 tries, then cancelled).
- Asks for the region shown in Supabase Settings > General, or '-' for local only.
- writeEnvValues('storage', {MX_KITE_STORAGE_ACK: '<YYYY-MM-DD> <sha8>', MX_SUPABASE_REGION: '<region>'}).
- A non-Indian region prints that the Supabase store will be refused and that --store local should be used.
readStorageAck(env) -> {ok:true, date, caveatHash, region} | {ok:false, reason}
- ok is false when the setting is missing or the hash differs from caveatHash().

12. adapters/storage/check.js (CLI npm run storage:check -- --store local|supabase)
main({argv, env, print, fetchImpl, now}) -> {ok, problems}
Prints:
- 'Store: …'
- 'Key: secret key · <n> characters · fingerprint <8 hex>'
- 'Region: <region> (recorded by storage:ack)'
- 'Migration: 001 (code expects 001)'
- 'Security: RLS on <n>/<n> tables · policies 0 · anon and authenticated privileges none'
- 'Anon access: blocked (checked with the publishable key)' or 'not checked (no publishable key saved)'
- 'Rows: …'
- 'Size: database <x> MB of 500 MB (free plan turns read-only above 500 MB) · market_xray <y> MB'
- 'Last run: …'
ok is false on:
- any config error;
- a migration mismatch;
- any security_report row with rls_enabled false, policy_count > 0 or any privilege true (insecure_database);
- a region outside INDIA_REGIONS for supabase;
- an anon probe that returns 200 with rows.
The anon probe (optional): GET daily_bars?select=session_date&limit=1 and rpc/storage_sizes with only the publishable key. 401, 403, 404 or 42501 count as blocked.

13. adapters/storage/purge.js (CLI npm run storage:purge -- --yes [--store local|supabase|both])
- Without --yes it lists counts and deletes nothing.
- With --yes it calls purgeAll on each configured store and prints counts.
- It never deletes data/kite.

14. storage/migrations/001_init.sql (exact content)
The file opens with a comment block saying how to apply it:
- SQL Editor > New query > paste > Run;
- then add market_xray to Integrations > Data API > Settings > Exposed schemas;
- RLS on, no policies, only service_role;
- the secret key reaches every schema of the project, so keep the project for Market X-Ray only;
- Kite's caveat;
- purge with npm run storage:purge -- --yes or 900_drop.sql.

begin;
create schema if not exists market_xray;
comment on schema market_xray is 'Market X-Ray private storage (SPEC.md §14). Kite API content for the account holder''s private use only.';
revoke all on schema market_xray from public, anon, authenticated;
grant usage on schema market_xray to service_role;
create domain market_xray.price_text as text check (value ~ '^(0|[1-9][0-9]{0,11})([.][0-9]{1,8})?$' and value !~ '^0([.]0+)?$');
create table market_xray.schema_migrations (version text primary key check (version ~ '^[0-9]{3}$'), applied_at timestamptz not null default now());
create table market_xray.fetch_runs (run_id uuid primary key, job text not null check (job in ('daily-bars','history')), status text not null check (status in ('running','ok','partial','failed','abandoned')), started_at timestamptz not null, lease_until timestamptz not null check (lease_until > started_at), finished_at timestamptz, source_version text not null check (source_version ~ '^[a-z0-9.-]{1,40}$'), args jsonb not null check (jsonb_typeof(args) = 'object'), counts jsonb not null check (jsonb_typeof(counts) = 'object'), error_code text check (error_code ~ '^[a-z_]{1,40}$'), check ((status = 'running') = (finished_at is null)), check (finished_at is null or finished_at >= started_at));
create unique index fetch_runs_one_running on market_xray.fetch_runs (job) where status = 'running';
create index fetch_runs_started on market_xray.fetch_runs (started_at);
create table market_xray.fetch_log (run_id uuid not null references market_xray.fetch_runs (run_id) on delete cascade, instrument_key text not null check (instrument_key ~ '^NSE:EQ:[A-Z0-9&-]{1,40}:EQ$'), mode text not null check (mode in ('backfill','incremental','reconcile','skip')), requested_from date, requested_to date, kite_requests smallint not null check (kite_requests >= 0), outcome text not null check (outcome in ('ok','up_to_date','no_new_session','restated','error')), bars_new integer not null check (bars_new >= 0), bars_restated integer not null check (bars_restated >= 0), bars_missing_in_source integer not null check (bars_missing_in_source >= 0), bars_dropped_not_final integer not null check (bars_dropped_not_final >= 0), max_price_scale smallint not null check (max_price_scale between 0 and 8), close_check text check (close_check in ('matches','differs','unchecked')), restatement jsonb check (restatement is null or jsonb_typeof(restatement) = 'object'), error_code text check (error_code ~ '^[a-z_]{1,40}$'), error_message text check (length(error_message) <= 300), started_at timestamptz not null, finished_at timestamptz not null, primary key (run_id, instrument_key), check ((outcome = 'error') = (error_code is not null)), check ((mode = 'skip') = (outcome = 'up_to_date')), check ((mode = 'skip') = (requested_from is null)), check (requested_from is null or requested_from <= requested_to), check (finished_at >= started_at));
create table market_xray.universe_snapshots (snapshot_date date primary key, universe_rule text not null check (universe_rule ~ '^[a-z0-9:._-]{1,60}$'), content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'), member_count integer not null check (member_count > 0), document jsonb not null check (jsonb_typeof(document) = 'object'), built_at timestamptz not null, available_at timestamptz not null, provenance text not null check (provenance in ('observed','synthetic')), check (built_at >= available_at));
create table market_xray.bar_series (instrument_key text primary key check (instrument_key ~ '^NSE:EQ:[A-Z0-9&-]{1,40}:EQ$'), symbol text not null check (symbol ~ '^[A-Z0-9&-]{1,40}$'), instrument_token bigint not null check (instrument_token > 0), current_version integer not null check (current_version >= 1), fingerprint text not null check (fingerprint ~ '^[0-9a-f]{16}$'), first_session date not null, last_session date not null, fetched_through date not null, fetched_at timestamptz not null, last_reconcile_at timestamptz, last_run_id uuid not null, last_outcome text not null check (last_outcome in ('ok','no_new_session','restated','error')), provenance text not null check (provenance in ('observed','synthetic')), check (instrument_key = 'NSE:EQ:' || symbol || ':EQ'), check (first_session <= last_session), check (last_session <= fetched_through));
create table market_xray.daily_bars (instrument_key text not null check (instrument_key ~ '^NSE:EQ:[A-Z0-9&-]{1,40}:EQ$'), series_version integer not null check (series_version >= 1), session_date date not null, open market_xray.price_text not null, high market_xray.price_text not null, low market_xray.price_text not null, close market_xray.price_text not null, volume bigint not null check (volume between 0 and 9007199254740991), close_check text not null check (close_check in ('matches','differs','unchecked')), missing_in_source_since date, source text not null check (source = 'kite-day'), source_version text not null check (source_version ~ '^[a-z0-9.-]{1,40}$'), first_retrieved_at timestamptz not null, retrieved_at timestamptz not null, revision integer not null check (revision >= 1), run_id uuid not null, provenance text not null check (provenance in ('observed','synthetic')), primary key (instrument_key, series_version, session_date), check (low::numeric <= open::numeric and low::numeric <= close::numeric and high::numeric >= open::numeric and high::numeric >= close::numeric), check (retrieved_at >= first_retrieved_at), check (first_retrieved_at >= ((session_date + 1) + time '02:30') at time zone 'UTC'), check (missing_in_source_since is null or missing_in_source_since > session_date));
-- 02:30 UTC is 08:00 IST: a bar is kept only once final, on the next calendar day.
create index daily_bars_session_date on market_xray.daily_bars (session_date);
create table market_xray.computed_results (instrument_key text not null check (instrument_key ~ '^NSE:EQ:[A-Z0-9&-]{1,40}:EQ$'), rule_version text not null check (rule_version ~ '^[A-Za-z0-9._-]{1,40}$'), result_kind text not null check (result_kind in ('comparison','counts')), as_of_date date not null, reference_date date, series_fingerprint text not null check (series_fingerprint ~ '^[0-9a-f]{16}$'), calendar_fingerprint text not null check (calendar_fingerprint ~ '^[0-9a-f]{16}$'), cache_key text not null check (length(cache_key) <= 300), engine_version text not null check (engine_version ~ '^[A-Za-z0-9._-]{1,40}$'), result jsonb not null check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 262144), computed_at timestamptz not null, provenance text not null check (provenance in ('observed','synthetic')), primary key (instrument_key, rule_version, result_kind), check (reference_date is null or reference_date <= as_of_date));

Functions. Both are 'language sql stable security invoker set search_path = '''':
- storage_sizes() returns table(object_name text, total_bytes bigint): 'database' with pg_catalog.pg_database_size(current_database()), union every market_xray relation of relkind 'r' with pg_catalog.pg_total_relation_size.
- security_report() returns table(object_name text, object_kind text, rls_enabled boolean, policy_count integer, anon_select, anon_insert, anon_update, anon_delete, auth_select, auth_insert, auth_update, auth_delete boolean): one row per market_xray relation of relkind r, v, m or p, using pg_catalog.has_table_privilege for 'anon' and 'authenticated' and counting pg_policy rows; plus a row 'schema market_xray' of kind 'schema' with anon_select = has_schema_privilege('anon','market_xray','USAGE') and auth_select likewise, the other columns null.

Then:
alter table … enable row level security; for all 7 tables.
revoke all on all tables in schema market_xray from public, anon, authenticated;
revoke all on function market_xray.storage_sizes(), market_xray.security_report() from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema market_xray to service_role;
grant execute on function market_xray.storage_sizes(), market_xray.security_report() to service_role;
alter default privileges for role postgres in schema market_xray revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema market_xray revoke all on functions from public, anon, authenticated;
insert into market_xray.schema_migrations (version) values ('001');
commit;
notify pgrst, 'reload schema';

900_drop.sql begins with comments: first remove market_xray from Exposed schemas (supabase/supabase#45904); this is irreversible. Then:
drop schema if exists market_xray cascade;
notify pgrst, 'reload schema';

15. STORAGE.md
A user guide with no keys and no project secrets:
- what is stored and what is never stored;
- dashboard steps: region check, SQL editor, Exposed schemas;
- the key already saved, and rotation with secret:set;
- storage:ack, storage:check, bars:fetch, history, purge;
- the project-wide reach of the secret key;
- free plan limits (500 MB, pause after a week of inactivity, no backups);
- the Kite caveat in full.

TEST SUPPORT
- fake-postgrest.js: an in-memory PostgREST subset over a fake fetch. Supports:
  - GET with eq/neq/gt/gte/lt/lte/in/is, order and Range with count=exact, plus an optional page cap;
  - POST insert and upsert with on_conflict, columns and Prefer;
  - PATCH and DELETE with counts;
  - rpc storage_sizes and security_report (configurable rows).
  It enforces primary keys and the partial unique index fetch_runs_one_running (409 with code 23505), can inject an error per call, and records every request (method, URL, headers).
- fake-tty.js: a raw-mode input stream and an output collector.
- store-contract.js: runContract(test, makeStore) runs one conformance suite against both stores.

## Tests
- test/secret.test.js: SECRET-1 readValue masks input: one '*' per character, backspace, empty Enter ignored, bracketed paste stripped, trimmed result, Ctrl-C gives cancelled, and setRawMode(false) runs on every path.
- SECRET-2 a non-TTY input is refused with not_a_terminal before any data is read.
- SECRET-3 writeEnvValues uses folder 700 and file 600, keeps other lines and comments in order, leaves no tmp file, and an LF in a value throws.
- SECRET-4 checkers: the publishable key is refused with the API Keys hint; eyJ is refused; https://example.com and another *.supabase.co host are refused; an sb_secret_ value of 20+ characters is accepted; no problem text contains the input past its prefix.
- SECRET-5 readEnvFile with mode 640 or 604 gives config_insecure with 'chmod 600'; the environment overrides the file; loadSupabaseConfig hides secretKey from JSON.stringify and util.inspect; configDir({}) under NODE_TEST_CONTEXT gives test_guard.
- SECRET-6 secret-set main with a fake TTY writes supabase.env and prints the length and an 8-hex fingerprint, never the value.
- test/postgrest.test.js: STORE-1 request shape: apikey present and no Authorization; Accept-Profile on GET and Content-Profile on writes; User-Agent; on_conflict, columns and Prefer exact; 'M&M' in an eq filter is sent as M%26M.
- STORE-2 1,201 rows go as three POSTs (500/500/201) with identical keys; an empty list sends nothing; an extra key throws before sending.
- STORE-3 retries: 503, then 429 with Retry-After 2, then 201 sleeps [375, 2000] with random fixed at 0.5; a thrown TypeError is retried; 400, 401, 403, 404, 405, 406 and 409 are not; five 503s give retry_exhausted; a timeout gives network_error.
- STORE-4 no key appears in err.message, String(err), JSON.stringify(err) or util.inspect(client), including when the body or a fetch rejection echoes the key.
- STORE-5 error mapping for PGRST106, 42P01, PGRST205, PGRST204, 42501, 25006 and PGRST301.
- STORE-6 paging: a 500-row cap still returns 1,234 rows by received counts; total 1,235 with 1,234 rows gives row_count_mismatch; an empty table returns [] in one request.
- STORE-7 price columns round-trip as exact strings; a JSON number in a price column gives bad_price with the 'price columns are text' hint.
- test/storage-store.test.js: STORE-8 the conformance suite on both stores. appendBars then getBars round-trips in ascending order; 'usable' hides differs and missing bars and 'all' shows them; an identical append changes nothing; replaceSeries writes v2, switches the pointer and deletes v1; universe statuses are written, unchanged, metadata-updated and duplicate_snapshot; results put and get; fetch log; prune keeps running runs.
- STORE-9 locks: a second beginRun gives store_locked; an expired lease is abandoned and the new run proceeds; on Supabase, an insert answered 409 where the GET shows our own run_id continues; finishRun releases the lock.
- STORE-10 replaceSeries crash safety: a fake failure after the inserts but before the pointer switch leaves getBars on the old version with its fingerprint; a version that is not stored+1 gives series_conflict.
- STORE-11 provenance is stored and returned; openHistoryStore with no kind and no MX_STORE gives config_missing; Supabase under NODE_TEST_CONTEXT without fetchImpl gives test_guard; no ack gives terms_not_acknowledged; region us-east-1 gives region_not_india.
- STORE-12 local store: modes 700 and 600; a crash between temp write and rename keeps the old file; a truncated bars file gives store_corrupt naming it.
- STORE-13 purge: without --yes it deletes nothing; with --yes every DELETE carries a filter and the local folder empties; data/kite is untouched; a live lease gives store_locked.
- test/storage-migration.test.js: STORE-14 static checks on 001_init.sql: creates market_xray and price_text; every create table has its enable row level security; no create policy; no grant to anon, authenticated or public; service_role granted on tables and functions; the revokes are present; ends with notify pgrst; the columns parsed per table equal schema.js TABLES in order; every data table has a provenance column; 900_drop.sql drops only market_xray.
- STORE-15 the SPEC.md §14 'Adapter error codes' table equals ADAPTER_ERROR_CODES (codes, meanings, adp- anchors). Skipped until SPEC.md contains the heading '## 14. Storage and daily bars'.
- test/storage-cli.test.js: STORE-16 storage:check on a fake Supabase prints store, key length and fingerprint, region, migration, security, rows and size, never the key. A security row with anon_select true, an RLS-off table or a policy gives ok false with insecure_database. A publishable probe that answers 200 with rows is a failure; without a publishable key it prints 'not checked'.
- STORE-17 storage:ack: a non-TTY gives not_a_terminal; a wrong phrase is refused; the right phrase writes MX_KITE_STORAGE_ACK '<date> <sha8>' and the region with mode 600; readStorageAck is ok and turns not ok when the caveat hash differs.
- STORE-18 with no-network active, every module path that would reach the network without an injected fetchImpl throws, either 'network disabled in tests' or test_guard, before sending.

## Shared edits this package needs (INTEGRATE applies them; do NOT apply)
SE-13 package.json scripts (secret:set, storage:ack, storage:check, storage:purge); SE-14 root .gitignore '*.env'; SE-15 SPEC.md STORE and SECRET rows, §11 access bullet, §14 with the adapter-codes table; SE-17/18/19 docs. See sharedEditsMerged.
