-- Market X-Ray private storage, migration 002: the call seals (SPEC.md §14 and §17).
--
-- How to apply (once, by the project owner, after 001_init.sql):
--   Supabase dashboard > SQL Editor > New query > paste this whole file > Run.
--
-- One write-once row per rule set and data day: the canonical seal text exactly as hashed,
-- its SHA-256 and the previous seal's hash, so each rule set's seals form one chain. The
-- trigger stamps inserted_at with the database clock, whatever the client sends, and
-- refuses every update. DELETE stays allowed, for npm run storage:purge -- --yes.
-- Row-level security is on with no policies, and only service_role is granted access, as in 001.
--
-- To undo: storage/migrations/902_drop_scan_calls.sql (it deletes every seal).

begin;

create table market_xray.call_seals (rule_set_id text not null check (rule_set_id ~ '^rs-[0-9a-f]{12}$'), data_date date not null, seal_json text not null, hash text not null check (hash ~ '^[0-9a-f]{64}$'), prev_hash text not null check (prev_hash ~ '^[0-9a-f]{64}$'), sealed_at timestamptz not null, inserted_at timestamptz not null default now(), primary key (rule_set_id, data_date), unique (rule_set_id, prev_hash));

create function market_xray.call_seals_write_once()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'market_xray.call_seals rows are write-once';
  end if;
  new.inserted_at := now();
  return new;
end;
$$;

create trigger call_seals_write_once before insert or update on market_xray.call_seals for each row execute function market_xray.call_seals_write_once();

alter table market_xray.call_seals enable row level security;

revoke all on market_xray.call_seals from public, anon, authenticated;
revoke all on function market_xray.call_seals_write_once() from public, anon, authenticated;
grant select, insert, delete on market_xray.call_seals to service_role;

insert into market_xray.schema_migrations (version) values ('002');

commit;

notify pgrst, 'reload schema';
