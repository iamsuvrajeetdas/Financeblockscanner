# Market X-Ray private storage

How Market X-Ray keeps the little it stores, where, and how to check or delete it. The rules are in SPEC.md §14 (STORE and SECRET rows); this file is the user guide. It contains no keys and no project secrets.

## What is stored, and what never is

Stored, and only this:

| Table | What it holds | Key |
|---|---|---|
| `daily_bars` | Final Kite day candles of the F&O stock universe, as exact decimal text, one row per stock, series version and session | `instrument_key`, `series_version`, `session_date` |
| `bar_series` | One pointer per stock: its current series version, fingerprint and fetch dates | `instrument_key` |
| `universe_snapshots` | The sealed daily universe (one document per date) | `snapshot_date` |
| `fetch_runs`, `fetch_log` | The run log: one row per run, one line per stock per run | `run_id`; `run_id`, `instrument_key` |
| `computed_results` | Cached history results, one per stock, rule version and kind | `instrument_key`, `rule_version`, `result_kind` |
| `call_seals` | One write-once seal of the daily scan per rule set and data day: its lists, every stock's gate reasons and the hash chain (SPEC.md §17) | `rule_set_id`, `data_date` |
| `schema_migrations` | The migration versions (`001`, `002`) | `version` |

Never stored: ticks, quotes, order-book depth, keys, tokens or anything from the live lookup. Kite instrument lists stay in `data/kite/` on this computer and are never uploaded or deleted by these commands.

A candle for session D is kept only once final: retrieved at or after 08:00 IST on D+1. A series is replaced by writing a new version and then switching its one `bar_series` pointer, so a failed write never leaves readers on half a series. Every stored row records its provenance (`observed`, or `synthetic` in tests).

## Two stores, always chosen explicitly

- **Local** (`--store local`): private files in `data/store/` (folders 700, files 600; gitignored). Nothing leaves this computer. Set `MX_STORE_DIR` to use another folder of its own; a folder that holds `kite/` is refused.
- **Supabase** (`--store supabase`): schema `market_xray` of project `zvxgvakamywpuqpwxjij`, reached only through the Data API (PostgREST) with the server-side secret key.

No command picks a store for you: pass `--store local` or `--store supabase`, or set `MX_STORE`. Tests can never reach the real project or the real settings folder.

## One-time Supabase setup (dashboard)

1. **Region.** Open Settings > General and note the region (for example `ap-south-1`, Mumbai). You will type it at `npm run storage:ack`.
2. **Tables.** Open SQL Editor > New query, paste all of `storage/migrations/001_init.sql`, and Run. It creates the schema, the seven tables, two report functions, turns row-level security on everywhere, adds no policies, and grants access to `service_role` only. Then do the same with `storage/migrations/002_scan_calls.sql`, which adds `call_seals` (write-once: a trigger stamps the insert time and refuses updates). `902_drop_scan_calls.sql` undoes 002 and deletes every seal; export them first.
3. **Data API.** Open Integrations > Data API > Settings > Exposed schemas, add `market_xray`, and save.

Then run `npm run storage:check -- --store supabase` (below).

## The key

The secret key is already saved in `~/.config/market-xray/supabase.env` (mode 600) as `SUPABASE_SECRET_KEY`, with `SUPABASE_URL` and the publishable key `SUPABASE_PUBLISHABLE_KEY`. Environment variables of the same names override the file. A settings file other users can read is refused (`chmod 600` fixes it).

- Only the secret key (`sb_secret_…`) reaches data, in the `apikey` header, and only to the project host: a redirect is never followed, so the key cannot be forwarded to another host. The publishable key is never used for data; `storage:check` uses it only to prove that anonymous access is blocked. Legacy JWT keys are refused.
- To rotate: create a new secret key in Settings > API Keys, run `npm run secret:set -- supabase` in a terminal and paste it at the hidden prompt. It prints only the length and an 8-character fingerprint. Then revoke the old key in the dashboard.
- Never paste a key into chat, a command line or a file in this repository.

**The secret key reaches the whole project.** It bypasses row-level security in every schema of the project, so keep this Supabase project for Market X-Ray only.

## Commands

| Command | What it does |
|---|---|
| `npm run storage:ack` | Shows the Kite storage caveat (below). You type `I ACCEPT THE KITE STORAGE CAVEAT` and the region from Settings > General (or `-` if unknown or local only). Records the date, the caveat's fingerprint and the region in `~/.config/market-xray/storage.env`. Works only in an interactive terminal; nothing else can acknowledge for you. If the caveat text ever changes, run it again. |
| `npm run storage:check -- --store supabase` | Read-only health check: store, key length and fingerprint, recorded region, migration, security report (RLS on 8/8 tables, 0 policies, no `anon` or `authenticated` privileges or schema usage), the anon probe, row counts, database size and the last run. Exits non-zero on a settings error, a migration mismatch, an insecure database or an anon probe that reads rows. A missing acknowledgement and a region outside India are warnings, since the check stores nothing; `bars:fetch` and `history` still refuse the Supabase store until `storage:ack` is done. `--store local` checks the local folder: mode 700, and every file and sub-folder closed to other users (exits non-zero and names a `chmod` otherwise). |
| `npm run bars:fetch -- --store local\|supabase` | Fetches final Kite day candles for the universe (incremental, resumable, about 3 requests a second). `--dry-run` and `--symbols A,B` print the plan and write nothing; `--reconcile` refetches the full window. Needs the acknowledgement. |
| `npm run history -- --store local\|supabase --universe` | Builds and caches same-stock history results from stored bars (`--symbol S` for one stock, `--show S` to print a panel, `--counts-only`). |
| `npm run scan -- --store local\|supabase [--dry-run]` | Scans the latest data day and seals it once into `call_seals`; `--dry-run` prints the lists and writes nothing. |
| `npm run storage:purge -- --store local\|supabase\|both` | Lists row counts and deletes nothing. |
| `npm run storage:purge -- --yes --store local\|supabase\|both` | Deletes every stored row (keeping only the migration record), refused while a run holds its lease. `both` skips Supabase only when it is not configured at all (no `supabase.env` and no `SUPABASE_*` variable), and then says it was neither checked nor purged; a partly saved or unreadable Supabase setting stops the purge instead. In the local folder it deletes only the files the store itself writes, and leaves a folder without the store's `VERSION` file alone. `--store` always needs a value. Never touches `data/kite/`. |

**Region.** Kite content is licensed for use in India. When the recorded region is not `ap-south-1`, or is unknown (`-`), the Supabase store still works and every command that opens it prints a `region_not_india` warning; `--store local` keeps the data on this computer instead.

To remove the schema itself, first remove `market_xray` from Exposed schemas, then run `storage/migrations/900_drop.sql` in the SQL editor. This is irreversible.

## The NSE chain (`market_xray_nse`)

The unattended chain (`npm run daily`, SPEC.md DAILY) keeps its data apart from the Kite chain, in schema `market_xray_nse` of the same project, or locally in `data/store-nse/` (`MX_NSE_STORE_DIR` overrides it). Its tables have the Kite chain's shapes, with these differences:

- `daily_bars` hold NSE end-of-day CM prices (source `nse-udiff`), final from 15:30 IST on their own session; a split or bonus writes a new series version with the earlier bars back-adjusted;
- `universe_snapshots` hold the day's NSE universe: every underlying with a listed stock future in that day's F&O file;
- `call_seals` also hold each seal's `cutoff_at` (08:45 IST on the next session); the database refuses a seal inserted after it;
- `job_steps` record each done step of the daily job once (`job`, `day`, `step`, a JSON detail of at most 4,096 bytes), including one heartbeat row every calendar day, which keeps the free project from pausing. A fetch step's detail lists the day's possible corporate actions, which the seal and the card read back;
- `call_seals` and `job_steps` take select and insert only: deleting a seal or a step needs the owner in the SQL editor, and `storage:purge` refuses the NSE chain.

Setup, once, after 001 and 002: paste `storage/migrations/003_nse_chain.sql` into SQL Editor > New query and Run, then add `market_xray_nse` to Exposed schemas. `903_drop_nse.sql` deletes the whole NSE schema; read its notes first.

| Command | What it does |
|---|---|
| `npm run daily -- --store local\|supabase --due` | Does every step that is due and not yet recorded (fetch, seal, card, heartbeat); the GitHub workflow `.github/workflows/daily.yml` runs it five times a day. |
| `npm run daily -- --store local\|supabase --step backfill --day D` | Fetches the 400 sessions up to D that are not yet stored, oldest first, one NSE file every 3 s (about 40 minutes), and stops at the first refusal; run it again to resume. |
| `npm run daily -- --store local\|supabase --step fetch\|seal\|card\|no-session\|beat --day D` | Runs one step by hand. |

Expected size: about 400 sessions × 220 stocks ≈ 88,000 bar rows and 400 universe documents of about 60 KB each, roughly 50–60 MB [estimated].

## Free plan limits

- 500 MB of database: above it the project turns read-only (`read_only`). Expected use is about 65 MB (about 41–45 MB of daily bars for three years of the universe). `storage:check` prints the size.
- A project with no activity for a week is paused; resume it from the dashboard.
- No backups on the free plan. The data can be fetched again from Kite while the subscription lasts (until 12 Nov 2026).

## The Kite storage caveat

This is the text `npm run storage:ack` shows and fingerprints:

> Kite Connect's terms bar using API content to 'Scrape, build databases, or otherwise create permanent copies' without Zerodha's permission, limit use of the content to India, and bar passing it to third parties. A hosted Supabase project is a third-party processor; the local store (--store local) keeps the data on this computer instead. Market X-Ray keeps only daily bars of the F&O stock universe, the daily universe snapshots, a run log and computed history, privately (row-level security, server-side secret key only) and deletably (npm run storage:purge -- --yes). Written permission from Zerodha is not held. Acknowledging records that you accept this for your own private use.

Storage is kept minimal, private and deletable to limit that risk, but it does not remove it. Asking Zerodha for written permission is on TODOS.md.

## Errors

Every storage error names its area, the problem, any HTTP status and database code, a fix, and a `SPEC.md#adp-<code>` anchor. Keys are redacted from every message. The codes and their meanings are listed in SPEC.md §14 under Adapter error codes.
