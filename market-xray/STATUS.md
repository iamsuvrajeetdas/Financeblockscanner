# Market X-Ray — status

Updated 2026-10-15. Contract version `2`.

## In one paragraph

Slices 1 and 2 (evidence core and demo screen) are as before. A parallel build of eight packages, integrated on 13 Oct 2026, added the dated Kite instrument master and the daily F&O-stock universe, private storage (local files or Supabase) with the daily-bar and history jobs, the slice 3 same-stock history engine, and the slice 4 read-only live lookup. Every part passes its tests on synthetic inputs. Beyond the tests, the master and universe code was checked read-only against the real 12 Oct instrument lists on disk, and on 13 Oct in market hours the lead ran the WebSocket parser and record mappers on Kite's live feed (slice 4 below). **None of the new npm commands has yet run against Kite or Supabase**: no daily bar has been fetched, nothing has been stored, no real comparison has been computed, and `npm run live` with its page has not been opened on real data. Those checks are listed under Next step.

**Nothing on the demo screen (`npm run ui`) is real.** Its Past comparisons come from synthetic demo history. Real history and live data can appear only in the live lookup (`npm run live`, `ui/live.html`), and only after the user steps below.

## Slice 5 scan and call seals (built 14-15 Oct 2026; sealing live since 15 Oct)

The launch plan is `../NEXT_SESSION.md` (SPEC.md §9 and §17, rules SCAN and SEAL):
- the rule set `src/rule-sets.js`, frozen at 2026-10-15T00:36:00+05:30 as `rs-720102371efd`, and the cost table `src/costs.js`;
- the pure scan `src/scan.js`, which reads every input as of the data day D;
- canonical JSON, with seals hashed into one chain per rule set;
- migration `002_scan_calls.sql` (`call_seals`, write-once) with `902_drop_scan_calls.sql`, and `putSeal`/`getSeals` in both stores;
- `npm run scan -- --store local|supabase [--dry-run]`;
- the morning chain: bars and the scan from 08:02 IST, the lists, the universe and history from 09:00, then `npm run calls` (the board, with the day's 09:30 entries) from 09:35.

On real data, 15 Oct 2026:
- Migration 002 is applied to Supabase; `storage:check` passes with RLS on 8/8 tables.
- The launchd morning job runs from `~/code/Financeblockscanner` with `MX_STORE=supabase`.
- **First live seal:** data day 14 Oct, sealed 13:18 IST, hash verified, coverage 213/213, with 5 buying and 5 selling calls. That morning had no login, so the chain was run by hand after 13:13.
- `npm run live -- --store supabase` lists the latest seal's calls with live prices, at http://127.0.0.1:4175/ui/live.html. Without a Kite session it opens logged out with the calls and a Log in to Kite link, and prices start after the login with no restart. `--tailnet-host` opens it privately on your own phone through Tailscale.
- A public demo on synthetic data only is at https://market-xray-demo.netlify.app.
- Zones based in September read `tick_unknown` until D's 10-session window is all in October (about D = 16 Oct), because `data/kite` begins on 12 Oct.

Built on 15 Oct (steps 8-11, rules LEDGER, REPLAY and BOARD):
- review finding 3: without a list of D's month, the scan falls back to the previous month's ticks, so a missed login on a month's first weekday no longer seals that day empty;
- `src/ledger.js`: every sealed call settled on read from the seals and the current bars (entry, exit, result, P&L and costs in paise, each arm's ₹50 lakh book), with a coin arm drawn from each seal's hash;
- `npm run replay -- --store local|supabase`, written to `data/replay/<ruleSetId>.json`;
- `npm run calls -- --store local|supabase`: the hash-chain check and the one Calls view (09:30 entries from Kite's minute candles, amounts by volume), written to `data/board.json` and shown by `ui/board.html`.

On real data, 15 Oct 2026 (16:40 IST):
- `npm run calls -- --store supabase`: hash chain verified (1 seal); the 14 Oct seal's 10 calls are awaiting entry at the 15 Oct close.
- `npm run replay -- --store supabase` (3 min 10 s), over 740 data days from 13 Oct 2023 to 14 Oct 2026, with today's F&O list and the October 2026 ticks applied to past dates:

| Entry | Arm | Closed calls | Correct | Mean per call, before → after costs | Return on the ₹50 lakh book, before → after costs |
|---|---|---|---|---|---|
| Next open | Scanner | 4,413 | 47.4% | +0.04% → −0.10% | +3.80% → −9.11% |
| Next open | Random picks | 5,621 | 46.6% | −0.08% → −0.22% | −8.68% → −24.97% |
| Seal day's close | Scanner | 4,607 | 47.3% | +0.04% → −0.11% | +3.50% → −10.01% |
| Seal day's close | Random picks | 5,717 | 45.7% | −0.08% → −0.23% | −9.66% → −26.24% |

Scanner minus random picks, after costs: +0.09% a seal day over 712 days (open entry), +0.11% over 714 (close entry). Costs use `costs-in-1`, whose rates are unverified.

## Milestone 1: open

The handoff requires one real instrument and one authentic reported institutional record. Still missing:

- a real disclosure row loaded as an `observed` `InstitutionalActivity` (needs the manual NSE downloads);
- a real depth snapshot loaded as an `observed` `LiquiditySnapshot` through the product's own path: the lead's 13 Oct scratch check built such records from Kite's feed (slice 4 below), but `npm run live` has not yet shown one;
- a participant-classification source (none chosen, so the institutional label stays rare).

## Instrument master and universe

Built (MASTER.md, SPEC.md §13, rule MASTER):

- `npm run kite:instruments` now fetches both lists, NSE and NFO (before, NSE only). Each list is saved by its validity date with a sidecar recording how the date was set: Last-Modified, or a fetch at or after 09:00 IST not on a month's first weekday. A list's tick applies to its whole calendar month; a mid-month tick change is refused for that stock only.
- `npm run kite:universe` seals the daily universe into `data/universe/`: every NSE equity whose tradingsymbol is the underlying of a stock future in the same day's NFO list. Index futures and rejected rows are excluded and named; an empty universe, or one that changed by more than 10% without `--accept-change`, is refused.
- `probe/` now reads the Kite lists as its master (`node probe/load.js --kite-dir data/kite …`); `probe/csv.js` moved to `adapters/csv.js`.

Checked read-only against the real lists of 12 Oct 2026 (counts only; no token printed; the files' times and modes unchanged): NSE 10,360 rows (10,224 kept, 136 index rows skipped); NFO 37,386 rows (653 futures kept); 0 rejected rows; 219 futures underlyings, 6 of them index futures (NIFTYFPI included); **213 members**, near month 27 Oct for all; IEX and IREDA with 2 contracts, BAJAJHLDNG with 1; 213 WebSocket tokens, 426 quote keys, 848 tokens in all, no collisions. Not yet run as commands: the first `kite:instruments` on the new code will add sidecars to the 12 Oct files (`meta-added`) and set them to mode 600; `kite:universe` has not been run.

## Storage and daily bars (built; Supabase run pending user access)

Built (STORAGE.md, SPEC.md §14, rules STORE, SECRET, FETCH and JOB):

- Two stores with one contract, always chosen with `--store local|supabase` or `MX_STORE`: private files in `data/store/`, or schema `market_xray` of Supabase project `zvxgvakamywpuqpwxjij` through PostgREST with the secret key already saved in `~/.config/market-xray/supabase.env`. Migration `storage/migrations/001_init.sql`: 7 tables, RLS on everywhere, no policies, access for `service_role` only.
- `npm run storage:ack`, `storage:check`, `storage:purge` and `secret:set`. A region other than `ap-south-1`, or an unknown one, is a warning, never a refusal (amendment A1).
- `npm run bars:fetch`: final Kite day candles only (kept from 08:00 IST the next day), exact decimals, the latest close checked against Kite's `/quote/ohlc` previous close (`matches`, `differs` or `unchecked`), restatement checks, incremental and resumable. `npm run history`: comparisons from stored bars, cached per stock and rule.

Verified only by tests: the Supabase path runs against an in-process fake PostgREST, the Kite path against fake responses, and the prompts against a fake terminal. The storage code has made no request to Supabase or Kite, no acknowledgement has been recorded, and no store folder exists yet. Separately, on 12 Oct the lead checked that the saved secret key reaches the project's REST API; the migration has not been run.

## Implemented in slice 3

The same-stock daily history engine (PLAN_SLICE3.md, SPEC.md §15, rules BARS, CAL, FEAT, EPIS, BOUND, OUT and HIST):

- Five new record kinds (`DailyBarSeries`, `PriceVolumeEvent`, `ComparisonDefinition`, `HistoricalMatchSet`, `EventOutcome`), a session calendar from the bars, integer-only features, an episode matcher that sees no prices or returns, outcomes after 1, 3 and 5 sessions, and a same-stock baseline.
- Rule `hist-daily-1` (proposed, not validated) is frozen at 2026-10-13T00:00:00+05:30. Before that instant only counts could be computed; outcomes are computed only at or after it.
- The demo detail's Past comparisons panel now shows synthetic history for five stocks (full, sparse, partial coverage, none comparable, baseline missing) and `not loaded` for INFY.
- **No outcome has been computed on real data.** The lead's pre-freeze count check (`npm run history -- --counts-only --window-years 1|2`) did not run, because no bars are stored yet.

## Implemented in slice 4

The read-only live lookup (PLAN_SLICE4.md, SPEC.md §16, rules SESS, TICK, LIVE, STREAM and SERVE):

- Session phases by date and instrument class, with the day's status taken from observed trading (no holiday file); books carry their phase, and the statuses are `Live` (continuous only), `Live · <phase>`, `As of <time>` when the day is unknown, and `Market closed · as of <time>` after hours. A crossed book is refused outside an auction phase (`crossed_book`).
- A strict WebSocket binary parser, record mappers for WebSocket and REST quotes, futures context from REST NFO quotes every 60 s, an in-memory live store, one read-only WebSocket with capped backoff, and a 127.0.0.1:4175 server for `ui/live.html`, which shares its section builders with the demo detail (`ui/sections.js`).
- Tested with synthetic packets and a fake WebSocket on 127.0.0.1.
- Real-data check (13 Oct, market hours, read-only, run by the lead with a scratch script, reported in `../NEXT_SESSION.md`): `adapters/kite/ticker.js` and `live-map.js` on Kite's live WebSocket for 8 stocks parsed and mapped 447 of 447 full-depth packets, with 0 refused and 0 crossed books, and the quotes and books built as observed records that read `Live`. That script used its own socket and a hand-built tick schedule; the phase was set but not yet stored on the record (it ran before integration).
- Not yet run against Kite: `npm run live` itself (the REST mapping of 426 keys, `stream.js`, the live store and server), the page in a browser, futures quotes, and the rest of the market-hours checklist.

## Implemented in slice 2

A price-first screen on the synthetic fixtures (`ui/`, SPEC.md §12, `PLAN_SLICE2.md`). Run `npm run ui` and open `http://127.0.0.1:4174/ui/`.

- Two lists, buying and selling, at most five each. Every row shows the stock, the Now price and time, the primary level as the largest number, its evidence label and line, and its display status, followed by the volume line.
- A notice that is always visible: `Demo setups · not qualified · not ranked · no scan run`. Every status says `Demo data`, and nothing says `Live`.
- Levels are styled by liveness: order-book observations solid, chart estimates dotted, historical reports muted.
- A detail dialog shows the same primary level, every priced record on the stock as its own labelled entry, one section per evidence kind (each missing section says why) and, since slice 3, the stock's synthetic Past comparisons.
- Search by ticker, phone focus buttons, keyboard and dialog behaviour, a loading skeleton, a visible load error, and a strict Content-Security-Policy with Trusted Types.

Acceptance question: *would I use this over my broker app plus a free bulk-deal screen?* **Not yet.** There are still no qualification gates, no ranking and no scan, and no real data has been shown on any screen.

What it already does that neither of those does: the detail puts the Now price, the visible order level, a dated reported deal (with its weighted-average wording and publication lag) and a chart estimate in one list sorted by exact price, each with its own label and freshness, next to same-stock comparisons that say how many episodes exist and never pad. The answer could change once the live lookup shows real books and real history, and with declared gates (slice 5).

## Implemented in slice 1

- Exact decimal prices, typed quantities, strict IST timestamps and dated tick schedules.
- Nine record constructors with declared fields (`RECORD_FIELDS`), hindsight checks and deep freezing; slice 3 added five more, for fourteen.
- Typed primary levels that keep book, zone and reported prices apart.
- Evidence states with correction chains, withdrawals and fixed precedence.
- Display wording from one module: labels, evidence lines, `Demo data` and `Live` rules.
- A source registry with honest statuses: in fixture mode `fixture` is synthetic and the other 13 sources are not connected.
- Synthetic fixtures for every DESIGN.md §9 state this slice owns, plus setup candidates.
- SPEC.md, DATA_CONTRACT.md and drift, portability and demo tests.

## Also in the repository

The morning Kite login job (`npm run kite:morning`, `adapters/kite/morning.js`, tests KITE-40 to KITE-49), added by the lead outside the eight packages: on weekdays at 07:45 IST launchd opens it in a Terminal window. It opens the Kite login with a Mac notification and an iMessage, and waits for your login until 11:00 IST (30 minutes after a late start; the texts name the real deadline). Only a successful login or that deadline ends the wait. From 09:00 IST, the earliest a list without Last-Modified can be dated, it refreshes the instrument lists and the universe. On a month's first weekday such a list still cannot be dated (MASTER), so that day's refresh reports a problem unless Kite sends Last-Modified. It does not yet run `bars:fetch` or `history` (`../NEXT_SESSION.md`).

## Proposed, not implemented

Qualification gates, ranking and the full-universe scan (slice 5); sector context. Freshness ages in `PROPOSED_POLICY`, the history rule's thresholds and the session-phase timings are proposed and unvalidated. See SPEC.md §9.

## Real-data checks, 13 Oct 2026

- **Live feed (market hours, 12:14 IST):** 447 of 447 Kite full-depth packets for 8 stocks parsed and mapped; 0 refused, 0 crossed, 5/5 levels; exchange time 0.3–2.5 s behind receive time (median 1.0 s), never ahead. Real books and quotes read `Live`, and `Stale` two minutes later.
- **After hours:** `kite:instruments` saved the 13 Oct NSE (10,343) and NFO (38,788) lists by Last-Modified; `kite:universe` sealed **213 stocks** (near month 27 Oct, 213 tokens, 426 quote keys); `live --once` read books as `Market closed` and quotes as `Stale`, futures in shares, clock 0.8 s from Kite.
- **Supabase (project zvxgvakamywpuqpwxjij, ap-south-1):** migration 001 applied by the user; `storage:check` reports RLS on 7/7 tables, 0 policies, no anon or authenticated privileges, and the publishable key blocked. `bars:fetch --store supabase` stored **1,55,786 daily bars for 213/213 stocks** (3 years, 0 errors, 6 min); `history --store supabase --universe` computed past comparisons for **213 stocks** (calendar 743 sessions through 12 Oct). The live lookup (`npm run live -- --store supabase`) shows them for any universe stock.
- **Still unverified:** the 08:00 IST next-day close check across a full day (first real comparison on 14 Oct), the live stream through a whole session including pre-open and the closing auction, and the morning job's first scheduled run (14 Oct 07:45).

## Source access

The Kite instrument list is verified (12 Oct 2026): a real response was fetched on the account and its documented columns were checked. NSE's end-of-day CM and F&O files, and their lot changes as a split signal, are verified from real files read on 4 Dec 2026 (PROBE_1B.md, T0). Quotes, depth and futures quotes stay unverified until their real checks pass. Nothing was purchased, downloaded beyond the instrument lists, or deployed.

- **Kite Connect** (Connect type with historical chart data, paid until 12 Nov 2026) is the data route. After that date bars can no longer be fetched or reconciled.
- **Storage decision (12 Oct 2026):** the user chose private Supabase storage. Kite's terms bar databases and permanent copies of API content without Zerodha's permission, limit use to India and bar passing content to third parties; a hosted Supabase project is a third-party processor. Storage is kept minimal, private and deletable, and needs the user's own acknowledgement (`npm run storage:ack`). **Written permission from Zerodha is not held** (TODOS.md).
- **NSE** blocks automated clients and its terms reportedly bar automated collection; the manual NSE files for slice 1b are still not downloaded.
- **Exact traded volume** needs a paid NSE licence, reportedly with use limits.

See the DATA_CONTRACT.md sources table.

## Checks

```bash
npm test
```

| Pass | Time zone | Tests | Result (13 Oct 2026) |
|---|---|---|---|
| 1 | UTC | 498 | 498 pass, 0 fail, 0 skipped |
| 2 | America/New_York | 498 | 498 pass, 0 fail, 0 skipped |
| 3 | America/St_Johns | 498 | 498 pass, 0 fail, 0 skipped |

Every feature-detected skip in the package tests is active after integration (`# skipped 0` in each pass). Run on 13 Oct 2026 with Node 22.22.0, after the review fixes below; each pass took 10–55 seconds on this Mac, and any single test is stopped after 120 s (`--test-timeout`), so a hang fails the run instead of stalling it. Tests make no network call: Kite and Supabase are faked in-process, and the only sockets are test servers bound to 127.0.0.1 and closed afterwards (the Kite login callback, the live server and a fake Kite WebSocket). `npm test` does not type-check; `jsconfig.json` gives editor hints only. Browser checks are in `ui/VERIFICATION.md`; the slice 3 panel and the slice 4 page have not yet had a browser pass.

## Review

An adversarial review checked slice 1 through five lenses (honesty of wording, time and hindsight, plan conformance, input hardening, document accuracy); its findings, a second round and a mutation check are all applied. Slice 2 had a plan review and a code review (12 reproduced defects, all fixed, `ui/VERIFICATION.md`).

The 12–13 Oct build was planned from four designs and two rounds of critics (decisions D01–D46 and lead amendments A1–A8 in `plans/slices-3-4/COMMON.md`, one brief per package beside it), then built as eight packages. Each package was verified by an independent adversarial pass with edge-case scripts, and its fixes re-checked. The low-severity findings that remain open are listed in TODOS.md under "Open findings from the build".

A cross-cutting review of the integrated build followed on 13 Oct, along seven lines: integration, honesty, security, Kite, history, storage and tests. A skeptic tried to refute each finding by reproducing it. It confirmed 18 reports, two of them the same morning-refresh problem, so 17 defects. All 17 are fixed. Each fix has a test that fails without it: a mutation check undid every fix in a scratch copy, and the test caught each one.

- **Honesty.**
  - The live coverage line counted stale and after-hours quotes as "with a current price". It now counts only quotes that are current at the payload's time.
  - The lookup showed at most 50 excluded records as the total. The full count (`excludedTotal`) now reaches the page.
  - With `--no-stream`, a session Kite ended early kept reading "prices from periodic quote requests". It now reads "session expired".
  - The morning texts always said 11:00, even when a late run waited longer. They now name the real deadline.
- **Security.**
  - Any request to the login callback, even an image on another web page, ended the morning job's three-hour wait. The helper now answers only a top-level navigation to its own host. In the morning job, only a successful login or the deadline ends the wait.
  - A blank `MARKET_XRAY_CONFIG_DIR` put the Kite session file in the working folder. A blank value now counts as unset, as it already did for the Supabase settings.
- **Integration.**
  - Setup evidence used a deny-list. The new history values therefore crashed `makeSetupCandidate` with a TypeError, or were accepted but could not be revived. Evidence is now limited to the display kinds.
  - The 07:45 morning job refreshed the instrument lists before 09:00 IST, which the list validity rule (D08) refuses. It now waits until 09:00. It also had no npm script; `npm run kite:morning` now exists.
  - The repository README still described slice 2. It now matches this file.
- **Storage.** A split restatement reset every `differs` bar to `unchecked`, so known-bad candles came back into history. The mark now survives a restatement.
- **History.** `measureOutcomes` trusted a revived match set's own criteria, so a hand-edited set could measure closes after its reference. The set's criteria must now equal its rule's.
- **Tests.**
  - `npm test` hung instead of failing if the event-stream client limit regressed. Each test now stops after 120 s, and SERVE-5 checks the ninth client's status without waiting for its stream to end.
  - UI-42 compared `ui/sections.js` with itself. It now compares against a golden file made from main's detail before the extraction (`test/_support/slice2-detail-golden.json`), and pins the primary marker and the newest-first earlier versions.
  - CAL-3 took its 20-series threshold from the constant under test; it now uses the number 20.
  - Several limits were untested at their boundaries: the matcher's inclusive limits and trend gate, the universe's 10% change limit, run retention and the restatement price tolerance. Each now has a boundary test.

One unconfirmed low-priority note was not acted on. The history test files are slow (about 10 s of CPU each), because every test rebuilds a 3-year store. That is a speed issue, not a defect, and is listed in TODOS.md.

## Next step

User actions, in order:

1. **Supabase access** (once, in your browser; never give a key to chat):
   1. Dashboard › Settings › General: note the project region.
   2. SQL Editor › New query: paste all of `market-xray/storage/migrations/001_init.sql` and Run.
   3. Integrations › Data API › Settings › Exposed schemas: add `market_xray`, keep `public`, Save.
   4. In your own terminal: `cd market-xray && npm run storage:ack`. Type the acceptance phrase and the region from step 1, or `-` if unknown. A region other than `ap-south-1` is recorded and shown as a warning; `--store local` keeps the data on this computer instead.
   5. `npm run storage:check -- --store supabase`: expect migration 001, a clean security report (RLS on 7/7 tables, 0 policies, no `anon` or `authenticated` privileges or schema usage) and anon access blocked.
2. **Secret key** (only if `storage:check` reports `auth_rejected`): create a new secret key in Settings › API Keys, run `npm run secret:set -- supabase`, paste it at the hidden prompt, then delete the old key in the dashboard.
3. **Each trading day, after 09:00 IST:** `npm run kite:login` (log in to Kite yourself), then `npm run kite:instruments`, `npm run kite:universe`, `npm run bars:fetch -- --store supabase` (or `local`), and `npm run history -- --store supabase --universe`. The morning job (`npm run kite:morning`, run by launchd at 07:45 IST) covers the login, the lists and the universe; the last two commands are still run by hand. In market hours, `npm run live -- --store supabase` and open `http://127.0.0.1:4175/ui/live.html`.

What the first runs must confirm:

- `kite:instruments`: whether the authenticated GET carries Last-Modified; the 12 Oct files read `meta-added` or `unchanged`.
- `kite:universe`: 213 stocks, 6 index futures excluded, 0 rejected rows, near month 27 Oct for all, 213 WebSocket tokens and 426 quote keys.
- `bars:fetch`: the first backfill (about 213 Kite requests) and its close check. A 12 Oct candle of 882.5 against Kite's previous close 882.5 reads `matches` (Kite finalised the candle overnight); 886 reads `differs` (12 Oct becomes a gap in history); a previous close still equal to 09 Oct's 900.35 reads `unchecked`. This decides the official-close question (COMMON D04). A rerun must make 0 requests and 0 writes. On Supabase, `daily_bars` should be about 41–45 MB.
- `history`: the matched and baseline counts for HINDALCO, then `--show HINDALCO`.
- `live -- --once --symbols HINDALCO,M&M`: the REST mapping of 426 keys, whole-lot futures volumes, clock skew under 2 s, exclusions by code.

Then the market-hours checklist (PLAN_SLICE4.md): pre-open books cross and are accepted; the day status turns to `session` after the pre-open match; in continuous trading the crossed-book rate is 0, the `exchange_after_receive` rate and the receive-minus-exchange distribution, packets per second and the build time against the 50 ms budget; the closing-auction depth and trade timing; no trades 15:35–15:50 and post-close trades 15:50–16:00; futures until 15:40; `uint32` volumes for IDEA and YESBANK; the live statuses by phase in the lookup. Calendar events: the 28 Oct list after the 27 Oct expiry, the 2 Nov month-start tick changes, and the Sunday 8 Nov Muhurat session (phase `unknown`, never Market closed or `crossed_book`).

## Contract change log

| Version | Change |
|---|---|
| `1` | First contract: nine record kinds, `RECORD_FIELDS`, `sourceVersion` and `supersedesSourceVersion` for corrections. Tightened during review before any release: unit and segment checks, `sourceConnection` on "source answered" Unavailable values, futures expiry. Slice 2 added the reason code `not_loaded`; no record field changed, so the version stayed `1`. |
| `2` | Five history records (slice 3), optional `sessionPhase` on LiquiditySnapshot, policy key `latestFinalBarDate`, ten error codes, eleven reason codes, source `futures-quotes`. |
