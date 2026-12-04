-- Market X-Ray: undo migration 003 (eng review D7). Irreversible: every NSE bar, universe snapshot,
-- run log, job step and NSE call seal is deleted with the schema. market_xray is not touched.
--
-- First remove market_xray_nse from Integrations > Data API > Settings > Exposed schemas and save
-- (supabase/supabase#45904): the Data API stops reloading while an exposed schema is missing.
-- Run this in Supabase dashboard > SQL Editor > New query.

drop schema if exists market_xray_nse cascade;

notify pgrst, 'reload schema';
