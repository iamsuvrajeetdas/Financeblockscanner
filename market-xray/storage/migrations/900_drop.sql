-- Market X-Ray: remove all private storage (SPEC.md §14, STORAGE.md). This is irreversible:
-- every stored bar, universe snapshot, run log and computed result is deleted with the schema.
--
-- First remove market_xray from Integrations > Data API > Settings > Exposed schemas and save
-- (supabase/supabase#45904): the Data API stops reloading while an exposed schema is missing.
--
-- To empty the tables but keep them, use npm run storage:purge -- --yes --store supabase instead.
-- Run this in Supabase dashboard > SQL Editor > New query.

drop schema if exists market_xray cascade;

notify pgrst, 'reload schema';
