-- Market X-Ray: undo migration 002 (SPEC.md §14). Irreversible: every call seal is deleted.
-- Afterwards the database is at migration 001 again, which code from before 002 expects.
-- Run this in Supabase dashboard > SQL Editor > New query.

begin;

drop table if exists market_xray.call_seals;
drop function if exists market_xray.call_seals_write_once();
delete from market_xray.schema_migrations where version = '002';

commit;

notify pgrst, 'reload schema';
