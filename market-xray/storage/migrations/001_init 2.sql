-- Market X-Ray private storage, migration 001 (SPEC.md §14, STORAGE.md).
--
-- How to apply (once, by the project owner):
--   1. Supabase dashboard > SQL Editor > New query > paste this whole file > Run.
--   2. Then add market_xray to Integrations > Data API > Settings > Exposed schemas, and save.
--
-- Security model: row-level security is on for every table and there are no policies, so
-- only service_role (the server-side secret key, sb_secret_…) can read or write. anon and
-- authenticated get no privileges and no schema usage; npm run storage:check verifies this
-- with market_xray.security_report().
--
-- The secret key reaches every schema of the project and bypasses row-level security, so keep
-- this Supabase project for Market X-Ray only.
--
-- Kite caveat: Kite Connect's terms bar databases and permanent copies of API content without
-- Zerodha's permission, limit use to India and bar passing content to third parties. Written
-- permission is not held. Only daily bars of the universe, universe snapshots, a run log and
-- computed history are kept, privately; ticks, quotes and depth are never stored.
--
-- To delete everything: npm run storage:purge -- --yes --store supabase (keeps the tables), or
-- storage/migrations/900_drop.sql (removes the schema; read its notes first).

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

-- Sizes for storage:check: the whole database, then each market_xray table with its indexes and TOAST.
create function market_xray.storage_sizes()
returns table (object_name text, total_bytes bigint)
language sql stable security invoker set search_path = ''
as $$
  select 'database'::text, pg_catalog.pg_database_size(pg_catalog.current_database())
  union all
  select c.relname::text, pg_catalog.pg_total_relation_size(c.oid)
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'market_xray' and c.relkind = 'r';
$$;

-- Security report for storage:check: row-level security, policy count and every anon and
-- authenticated table privilege, per relation; then anon and authenticated usage of the schema.
create function market_xray.security_report()
returns table (object_name text, object_kind text, rls_enabled boolean, policy_count integer, anon_select boolean, anon_insert boolean, anon_update boolean, anon_delete boolean, auth_select boolean, auth_insert boolean, auth_update boolean, auth_delete boolean)
language sql stable security invoker set search_path = ''
as $$
  select c.relname::text,
    case c.relkind when 'r' then 'table' when 'p' then 'partitioned table' when 'v' then 'view' when 'm' then 'materialized view' end,
    c.relrowsecurity,
    (select pg_catalog.count(*)::integer from pg_catalog.pg_policy p where p.polrelid = c.oid),
    pg_catalog.has_table_privilege('anon', c.oid, 'SELECT'),
    pg_catalog.has_table_privilege('anon', c.oid, 'INSERT'),
    pg_catalog.has_table_privilege('anon', c.oid, 'UPDATE'),
    pg_catalog.has_table_privilege('anon', c.oid, 'DELETE'),
    pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT'),
    pg_catalog.has_table_privilege('authenticated', c.oid, 'INSERT'),
    pg_catalog.has_table_privilege('authenticated', c.oid, 'UPDATE'),
    pg_catalog.has_table_privilege('authenticated', c.oid, 'DELETE')
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'market_xray' and c.relkind in ('r', 'v', 'm', 'p')
  union all
  select 'schema market_xray'::text, 'schema'::text, null::boolean, null::integer,
    pg_catalog.has_schema_privilege('anon', 'market_xray', 'USAGE'), null::boolean, null::boolean, null::boolean,
    pg_catalog.has_schema_privilege('authenticated', 'market_xray', 'USAGE'), null::boolean, null::boolean, null::boolean;
$$;

alter table market_xray.schema_migrations enable row level security;
alter table market_xray.fetch_runs enable row level security;
alter table market_xray.fetch_log enable row level security;
alter table market_xray.universe_snapshots enable row level security;
alter table market_xray.bar_series enable row level security;
alter table market_xray.daily_bars enable row level security;
alter table market_xray.computed_results enable row level security;

revoke all on all tables in schema market_xray from public, anon, authenticated;
revoke all on function market_xray.storage_sizes(), market_xray.security_report() from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema market_xray to service_role;
grant execute on function market_xray.storage_sizes(), market_xray.security_report() to service_role;
alter default privileges for role postgres in schema market_xray revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema market_xray revoke all on functions from public, anon, authenticated;

insert into market_xray.schema_migrations (version) values ('001');

commit;

notify pgrst, 'reload schema';
