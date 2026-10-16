# Next session: start here (updated 16 Oct 2026, 14:59 IST)

## Prompt to paste into the next session

Start the session in `~/code/Financeblockscanner`, never in `~/Documents/New project`: it is iCloud-managed and hangs on git, tests and some file reads.

```text
Market X-Ray launch steps 0-11 are built and pushed (repo iamsuvrajeetdas/Financeblockscanner, branch call-ledger-launch), and on 16 Oct npm run calls joined the morning chain and review findings 1, 4, 5 and 6 were fixed (committed, check whether pushed): the scan seals calls every weekday, the morning chain refreshes the Calls tab (ui/board.html), and npm run replay has written the renewal evidence. Use ponytail mode: the smallest change that fully works.

Work only in ~/code/Financeblockscanner on branch call-ledger-launch. Never run git, npm test or file reads in ~/Documents/New project. Don't switch branches in the clone: the 07:45 launchd morning job runs from its working tree and seals every weekday. The chart dashboard is another session's work in ~/code/Financeblockscanner-dashboard (branch dashboard-chart): don't edit it.

Read first: NEXT_SESSION.md (the plan; where it differs from the spec, it wins): its Status, "Still to build" and "Review findings". Then market-xray/SPEC.md §17 for what is built.

Build in this order, each with its test:
1. open calls across an F&O expiry ("Still to build" item 2), before the 27 Oct expiry;
2. only if the user asks: the seal iMessage, the coin_vol arm, scan --date --dry-run.

Rules:
- Rule set rs-720102371efd is frozen (src/rule-sets.js): never edit its constants. Costs (src/costs.js) apply on read and may change.
- Ship SPEC.md and DATA_CONTRACT.md updates in the same commit as the code; DRIFT-7, DRIFT-9 and DRIFT-10 fail otherwise.
- src stays pure: no node: imports, and every function takes asOf.
- Never push or merge without the user's yes.

Context: the Calls tab settles every call at 09:30 IST on the session after its data day (a labelled settlement over the frozen rule set's seals): the 14 Oct calls entered at 09:30 on 15 Oct and exit at the 21 Oct close, the 15 Oct calls at 09:30 on 16 Oct, exiting at the 22 Oct close. Kite access ends 12 Nov unless renewed; the renewal decision (about 5 Nov) rests on data/replay/rs-720102371efd.json, shown in the Calls tab's Details block.

Done when each item is built with its test, all tests pass in the three time zones, the work is committed on call-ledger-launch, and the Status section of this file says what is built.
```

This file is the launch plan. On 14 Oct the plan in `market-xray/CALL_LEDGER_SPEC.md` was cut down to the smallest version that seals real calls and shows their results. **Where this file and the spec disagree, this file wins.** Use the spec only for the rules themselves: §4-5 (entry, exit, result, return and costs) and §7 (the HINDALCO example). Its storage, chain, verify, resettle and board-server designs (§3.3-3.6, §3.8, §6.3-6.6, the server parts of §9, the §11 order and §13) are not the launch plan.

## Status

Updated 16 Oct 2026, 14:59 IST. **Steps 0-11 are built and pushed. On 16 Oct `npm run calls` joined the morning chain, review findings 1, 4, 5 and 6 were fixed, the chart dashboard landed, and the Calls tab became one view with 09:30 entries and amounts by volume; all committed on `call-ledger-launch`, not pushed. Next: "Still to build" below.**

- **Code:** branch `call-ledger-launch` on GitHub, on top of `main` (b65e526); steps 0-11 are pushed (through 4dc28c4); the 16 Oct work is committed locally, not pushed; not merged to `main`. 546 tests pass in all three time zones.
- **Built on 16 Oct:**
  - The board in the morning chain: `calls` is the last `REFRESH_STEPS` step, from 09:35 once the 09:30 candles exist (KITE-50), so `data/board.json` is fresh every morning. It takes about 2 minutes on Supabase.
  - The Calls tab is one view (BOARD-1 to 5, LEDGER-9, 10), per your 16 Oct request:
    - every call enters at 09:30 IST on the session after its data day, however late the seal, at the open of its first one-minute candle from 09:30 (Kite), labelled when sealed after it; this is a settlement over the same seals, and rs-720102371efd and its chain are untouched;
    - the prices are kept in `data/entries.json`, so later runs need no Kite session;
    - amounts by sealed volume: below 2× ₹7,500, 2× to below 3× ₹10,000, 3× or more ₹12,500; P&L is the amount times the after-cost return; shares to one decimal;
    - per call day: amount and entry, shares, latest close or exit, ▲/▼ after costs, P&L, status (awaiting entry, open · exits <date>, closed <date>, already held from <date>) and the day total; then the overall total, its sign and the running total by day; the replay and random picks fold into Details;
    - the live page's plan reads "Paper buy at 09:30 on 16 Oct", to match.
  - On real data at 14:56 IST: 36/36 09:30 prices read; 14 Oct calls −₹178.29 (▼ −0.16% on ₹1,12,500); 15 Oct calls −₹114.07, costs only so far; overall −₹292.36 (▼ −0.16% on ₹1,82,500), negative; POLYCAB on 15 Oct is already held from 14 Oct.
  - Finding 1's leftover (SERVE-15): the live server runs one seal read at a time, the first when it starts listening, and no payload waits for it, so a slow or failing Supabase never stalls the prices.
  - Finding 4 (SEAL-7): `sealedAt` is taken when the seal is built, after the series load.
  - Finding 5 (STORE-20): the local store writes a seal exclusively (a hard link that refuses an existing file), so an overlapping run gets `already_sealed` instead of overwriting.
  - Finding 6 (SEAL-5): the scan starts from the universe on or before the latest stored bar's day, so a run after the 09:00 refresh loads the series once.
- **Dashboard (another session):** branch `dashboard-chart` in the worktree `~/code/Financeblockscanner-dashboard`, 3 commits on 25f12d5, not pushed: a candle chart on the live lookup with the sealed zone and paper marks, a watchlist of the sealed calls with sparklines, and Key info. Its session is "Build KLineChart dashboard, volume only (steps 1-4)"; its hand-over is `dashboard-steps-1-4.md` in the parent session's shared notes folder.
- **Live:**
  - Rule set `rs-720102371efd`, frozen at 2026-10-15T00:36:00+05:30 (`openBasisAllowed` true: five stocks' 13 Oct Kite opens matched NSE's).
  - First live seal: data day 14 Oct, sealed 15 Oct 13:18 IST, hash verified, coverage 213/213. Entered at 09:30 on 15 Oct under the Calls tab's settlement (the frozen rule's own entry was the 15 Oct close).
    - Buying: POLYCAB, TCS, HCLTECH, KPITTECH, BANKINDIA.
    - Selling: JSWENERGY, TIINDIA, ADANIENSOL, JSWSTEEL, RBLBANK.
  - Second seal: data day 15 Oct, sealed 16 Oct about 12:22 IST, hash chain verified (2 seals); its calls entered at 09:30 on 16 Oct (POLYCAB already held).
    - Buying: INDIANB, PERSISTENT, BHEL, POLYCAB, UNIONBANK.
    - Selling: ICICIPRULI, MARICO, NMDC.
  - Supabase is at migration 002, with RLS on 8/8 tables and bars through 14 Oct.
  - The launchd morning job runs from the clone with `MX_STORE=supabase`.
- **Links:**
  - Live lookup with the sealed calls (this Mac): http://127.0.0.1:4175/ui/live.html. Start it after the 09:00 refresh with `npm run live -- --store supabase`.
    - Each call is a card with its paper plan and a chart: daily closes, the zone, today's price, and BUY/SELL (SHORT/BUY BACK) markers.
  - On the phone: needs Tailscale; then `npm run live -- --store supabase --tailnet-host <mac>.<tailnet>.ts.net` and `tailscale serve --bg 4175`.
  - Public demo, synthetic data only: https://market-xray-demo.netlify.app.
  - Calls tab with results (this Mac): `npm run ui`, then open http://127.0.0.1:4174/ui/board.html. The morning chain refreshes it; `npm run calls -- --store supabase` refreshes it by hand. It needs no Kite session.
- **Built on 15 Oct (steps 8-11):**
  - Review finding 3 (SEAL-6): a missed login on a month's first weekday no longer seals that day empty.
  - `src/ledger.js` (LEDGER-1 to 8), `npm run replay` (REPLAY-1, 2), and `npm run calls` with `ui/board.html` (BOARD-1 to 4).
  - `npm run calls -- --store supabase`, 16:40 IST: hash chain verified (1 seal). The 10 calls await entry at the 15 Oct close; that bar is final at 08:00 on 16 Oct.
  - `npm run replay -- --store supabase` (3 min 10 s): 740 data days, 13 Oct 2023 to 14 Oct 2026. With entry at the next open, the scanner's 4,413 closed calls were 47.4% correct, at a mean of +0.04% before costs and −0.10% after. Random picks: −0.08% and −0.22%. Scanner minus random picks: +0.09% a seal day after costs, over 712 days. Close entry is similar. Details are in `market-xray/STATUS.md`.
  - Replay ticks (your choice): each stock's October 2026 tick applies to earlier months, labelled on the replay.
- **Not done:**
  - The unattended 07:45 to 08:02 run hasn't sealed yet: there was no morning login on 14, 15 or 16 Oct. The 15 Oct chain was run by hand at 13:13; on 16 Oct the 07:45 job waited until 11:00 without a login, and a rerun logged in at 12:15 and sealed.
  - The `calls` step hasn't run inside the chain yet (first chance: Monday 19 Oct). It was run by hand the same way the chain runs it (`MX_STORE=supabase node jobs/calls.js`, exit 0).
  - Tailscale isn't installed.
  - Everything under "Still to build".
- Zerodha storage request: sent.

## Daily routine

1. **By 08:45 IST:** log in to Kite on the page the 07:45 job opens. The job then runs `bars:fetch` and `scan` from 08:02, which seals that day's calls; from 09:00 it refreshes the instrument lists, the universe and history; from 09:35 `calls` refreshes the board with the 09:30 entries.
2. **After 09:00:** run `cd ~/code/Financeblockscanner/market-xray && npm run live -- --store supabase` and open http://127.0.0.1:4175/ui/live.html. The page lists the sealed calls with live prices, and each call opens its order book.
3. **For results:** run `npm run ui` and open http://127.0.0.1:4174/ui/board.html (Setups and Calls). The morning chain wrote it; `npm run calls -- --store supabase` refreshes it later in the day.
4. **If the login was missed:**
   1. Run `npm run kite:login` and log in on this Mac.
   2. Run `MX_STORE=supabase npm run kite:morning`. The calls still enter at that morning's 09:30 price, labelled with the seal time.
   3. Start the live page.

## Still to build

In this order. Each needs its test, and SPEC and DATA_CONTRACT changes ship with the code.

Done on 16 Oct: the board in the morning chain, and review findings 1, 4, 5 and 6 (Status).

1. **The dashboard branch**, owned by its own session: rebase `dashboard-chart` onto `call-ledger-launch` now that steps 8-11 are pushed, then fast-forward, with the user's yes. Expect conflicts in SPEC.md (the UI and LIVE rule rows and §16) and DATA_CONTRACT.md (the Quote and ScanSnapshot rows). After the rebase, delete `|| href === 'board.html'` in UI-44 (`test/ui-live.test.js`), run `npm test`, and check real data with `npm run live -- --store supabase`.
2. **Open calls across an F&O expiry** (27 Oct, then each month): a stock dropped from F&O stops being fetched, so its open call cannot exit. Either make `bars:fetch` also fetch the stocks of open calls (their tokens are in `bar_series.instrument_token`), or backfill when it happens: Kite still returns the cash stock's candles.
3. **Optional, only if the user asks:**
   - an iMessage after each seal through the existing notify path, at most 200 characters;
   - the `coin_vol` arm (population passing G1, G2 and G3) in the ledger and the replay;
   - `scan --date YYYY-MM-DD --dry-run` to check a past day.

## Review findings

From the review of the branch on 15 Oct. All six are fixed: 2 and 3 and most of 1 on 15 Oct, 1's leftover and 4-6 on 16 Oct.

| # | Fix | Where | Problem | Smallest fix |
|---|---|---|---|---|
| 1 | Fixed | `adapters/kite/live-server.js` `latestCalls`, `adapters/kite/live.js` `callsProviderFor` | Fixed: a failed read keeps the last good seal for a minute (SERVE-14, 15 Oct), and on 16 Oct the server runs one read at a time and no payload waits for it (SERVE-15). Before the fix, the seal was cached only after a successful read. If Supabase is slow or down, every once-a-second price tick waits through the client's retries, so the live prices freeze although Kite is fine. | Cache the seal read for a minute in the server, success or failure, like `finalDateFor`. Keep the last good seal on failure. Delete the provider's own cache. |
| 2 | Fixed | `ui/live-render.js` `renderCalls` | Fixed on 15 Oct: the same calls now move in place (UI-57 checks that focus survives). Before the fix, the panel rebuilt all its buttons with every payload, so keyboard focus is lost every second and a click during a redraw can miss. `renderLive` keeps focus; this panel doesn't. | When the same stocks are shown in the same order, update only the price lines. Add a fake-DOM test that focus survives a render. |
| 3 | Fixed | `jobs/scan.js` `ticksFor` | Fixed on 15 Oct (SEAL-6). Before the fix: with no instrument list of D's month, `monthTickSchedule` throws for every stock, so all zones read `tick_unknown` and the day is sealed with zero calls, for good. For example, a missed 2 Nov login means the 3 Nov scan seals 2 Nov empty, although its zones are all October's. | Fall back to the previous month's schedule, ending at the 1st of D's month (an entry with tick null), so October zones resolve and November ones still read `tick_unknown`. |
| 4 | Fixed | `jobs/scan.js`, the `seal` object | Fixed on 16 Oct (SEAL-7). Before the fix: `sealedAt` is taken when the job starts, 100-200 s before the write. Near 09:00 or 15:15 the page shows an earlier time than the real seal. The ledger's `max(sealedAt, inserted_at)` stays correct. | Take a fresh `now()` just before building the seal; one line. |
| 5 | Fixed | `adapters/storage/local-store.js` `putSeal` | Fixed on 16 Oct (STORE-20), with a hard link rather than `wx` so a reader never sees a half-written file; the file name covers the (rule set, data day) key only. Before the fix: check-then-rename: two overlapping `--store local` scans can overwrite a seal. Supabase's keys already refuse this. | Write the final file with `{ flag: 'wx' }` and map EEXIST to `already_sealed`. |
| 6 | Fixed | `jobs/scan.js` `main` | Fixed on 16 Oct (SEAL-5). Before the fix: a run after 09:00 loads all 213 series twice (about 200 s), because today's universe is newer than D. | Pick the first universe on or before `store.latestBarSession()` instead of today. |

## Done: steps 0-11 (14-15 Oct)

- **0. Clone outside iCloud:** `~/code/Financeblockscanner`; `market-xray/data/` copied; the morning job was reinstalled from the clone.
- **1. Constants:** `src/rule-sets.js` (one rule set) and `src/costs.js` (`costs-in-1`, brokerage and DP charge 0), listed in SPEC §9.
- **2. Pure scan:** `src/scan.js` reads every input as of D (A2), with every listed fixture, including Muhurat Monday and the Number-tied volumes.
- **3. Seal:** `src/canonical.js`; hash = SHA-256(canonical text followed by the previous hash), with a golden vector.
- **4. Storage:** migration `002_scan_calls.sql` (`call_seals`, with a write-once trigger) and `902_drop_scan_calls.sql` (A13); `putSeal`/`getSeals` in both stores.
  - The Supabase connector can't see project `zvxgvakamywpuqpwxjij`, so 002 was applied through the dashboard's SQL editor. The first two runs there reported Success but didn't commit; check `schema_migrations` after any run there.
- **5. Scan job:** `npm run scan -- --store local|supabase [--dry-run]`.
- **6. Morning chain:** `REFRESH_STEPS` in `adapters/kite/morning.js`.
- **7. Freeze:** `rs-720102371efd`.
- **Also:**
  - `npm run live -- --tailnet-host` for private phone access.
  - The sealed-calls panel on the live page.
  - The Netlify demo: a static copy of `ui/` and `src/`, deployed by hand with `netlify deploy --dir <copy> --site market-xray-demo --no-build --prod`. Never put Kite-derived data there.
- **8. Ledger:** `src/ledger.js` (`callLedger`, `coinDraw`, `summarizeLedger`), as planned below.
- **9. Replay:** `npm run replay -- --store local|supabase`, written to `data/replay/<ruleSetId>.json`. It keeps the last 180 days of bars before each D, which the scan never reads past (REPLAY-1 checks a replayed seal equals the scan's).
- **10. Calls tab:** `npm run calls -- --store local|supabase` and `ui/board.html`.
- **11. Docs:** SPEC (LEDGER, REPLAY, BOARD; §17), DATA_CONTRACT (the paper call results claim), STATUS, the README's Daily routine, and the Archive A note in `ORDERFLOW_KNOWLEDGE_BASE.md`.

## Steps 8-11 as planned (built 15 Oct)

8. **`src/ledger.js`** (pure). It computes results from the seals and the current bars, on read. Nothing is stored.
   - **Entry:** the first full session on or after the seal's IST date. It is the open if `openBasisAllowed` holds and `max(sealedAt, inserted_at)` is before 09:00 IST, else the close if before 15:15 IST, else `not entered`.
   - **Exit:** the close of the 5th full session after D, or earlier at an opposite call's entry auction. A same-side repeat while a position is open is ignored.
   - **Unavailable prices:** a missing bar, one missing in source, or a `differs` close moves to the next auction, labelled.
   - **Result:** correct, incorrect or flat at ±2,500 ppm.
   - **Money:** P&L and costs per §5, in integer paise held as plain Numbers (at most about 10¹³, which is safe).
   - **Book:** daily equity and the return on the ₹50 lakh book, before and after costs.
   - **Not yet entered:** a call without its entry bar shows "awaiting entry" (U1).
   - **Coin arm:** the population is the stocks that passed G1 and G2 in the seal's reasons. The draw is §3.4's Fisher-Yates with `u_i` from `sha256(sealHash + ':' + i)`, computed in the job and passed in. It is fixed at seal time, so there is no look-ahead.
   - **Fixtures:** HINDALCO (§7), a 1:2 split during a hold, an opposite call, a repeat and a Friday seal.
9. **`npm run replay -- --store …`** (`jobs/replay.js`).
   - For each stored data day, it scans using only the bars up to D, with the calendar rebuilt from those bars. It seals in memory at 08:30 IST on the next session, then runs the ledger.
   - Report: calls, the correct share, the mean and median return per call before and after costs, scanner against coin, and the return on the book. Add a close-entry variant for late logins.
   - Label: "Replay, not sealed · survivorship: today's F&O list applied to past dates".
   - It writes `data/replay/<ruleSetId>.json`. **This is the 5 Nov decision evidence.**
10. **Calls tab.**
    - `npm run calls -- --store …` prints the Day by day, Cumulative and Overall sheets (Overall includes the replay), checks the hash chain, and writes `data/board.json`.
    - `ui/board.html` shows the tabs [Setups | Calls]. Setups is the latest seal's lists; Calls is the three sheets.
    - It renders with `textContent` under the existing ui-static rules and is served by `npm run ui` at 127.0.0.1:4174.
    - A weekday with no seal shows "no seal".
    - The live page (`npm run live`) already lists the latest seal's calls, without results. The board adds results, and it keeps working after Kite access ends.
11. **Docs** as you go: SPEC, DATA_CONTRACT, STATUS, and a "Daily routine" section in README (in place of LEDGER.md). Archive A of `ORDERFLOW_KNOWLEDGE_BASE.md` (TASK.md item 6) comes last, as a minimal note per spec §11 step 10.

## Not for launch

| Spec item | Instead | Why |
|---|---|---|
| `src/sha256.js` (pure SHA-256) | `node:crypto` in jobs | nothing in src needs to hash |
| `src/money.js` (signed paise type) | integer Numbers with `exact.js` | the largest value is about 10¹³ paise, far below 2⁵³ |
| `scan_snapshots` table | the gate reasons inside the seal | one write, one table, no orphans |
| `call_settlements` and `call_equity_days` tables, freeze points, `calls:settle`, `calls:resettle`, markers | the ledger computes on read | removes A6, A7 and A12; restated bars simply update results |
| coin, `coin_vol` and flip arms stored in the seal | coin drawn on read from the seal hash; flip dropped | same no-look-ahead guarantee; before costs, flip is exactly the scanner reversed |
| skipped rows (`data_late`, `scan_failed`, `job_not_run`, `short_session`, `no_universe`) | "no seal" on the page | removes A3; a skip can't depend on the outcome, because seals come before outcomes |
| `minSealDays`, the "cannot reach" line, the paired-difference SD | show n and the means | A9: 20 paired days are unreachable before 12 Nov anyway |
| a calibration replay, then a hold-out, with `--constants` | freeze first, then one replay over all history | the whole history becomes out-of-sample; removes A1 |
| `rules:check`, `scan --show`, `calls:status`, `storage:migrate` | scan prints the hash; `npm run calls` prints the sheets; SQL goes through the connector | fewer commands |
| `jobs/daily-chain.js`, launchd retries at 09:30, 11:00, 14:30 and 14:50, the shared lock, stop-code lists | four more steps in `morning.js`; a manual rerun | the unique (rule set, data day) key already prevents a double seal; the spec's own cut line allows runs by hand |
| `calls:verify` as a job | a chain check inside `npm run calls` | there are no stored results to verify |
| board server on :4176, the http-guard refactor, `/api/stock`, the `--demo` payload | a static page plus JSON on the existing `npm run ui` | keeps working after Kite access ends (the live server needs a Kite session) |
| new record kinds and contract 3 for scan output | plain JSON | no contract churn before launch |
| active, retired and `ended` rule sets, cost versions, `endsOn` | one rule set, one cost table | there is only one of each |
| `bars:fetch` changes (stocks with unfinished calls, universe age from D) | none | the whole universe is fetched daily; see the risk below |
| sparkline, "Calls on this stock", DESIGN.md revision 4.2, LEDGER.md | later | not needed to see results |

## VERIFICATION.md fixes under this scope

| Fix | Status |
|---|---|
| A1 | Gone: `minSealDays` is dropped, and the freeze comes before any replay. |
| A2 | Kept, inside step 2: volume context for D, plus the Muhurat Monday fixture. |
| A3 | Gone: no skipped rows. |
| A4 | Gone: `morning.js` keeps running every step and rebuilds the instrument lists and universe daily. |
| A5 | Workaround, no code: a same-day retry is `bars:fetch -- --reconcile`, and the next day's overlap fetch reads the candle again anyway. |
| A6, A7, A12 | Gone: no stored settlement or equity rows. |
| A8, A9, A11 | Gone: no `ended` state, no `minSealDays`, one rule set. After 12 Nov, open calls show "no bars since <date>". |
| A10 | Reduced: mean after-cost return per call for each arm, and the mean daily difference over days where both arms have closed calls. No SD. |
| A13 | Kept: two lines in 902. |
| A14 | Gone: not needed. |
| A15 | Kept as the rule above step 8: SPEC changes ship with the code. |
| U1 | Kept, inside step 8: "awaiting entry". |
| U2-U6 | Gone, with the Today line and the board server. |
| Low items | Ignore unless the code you write touches them. Show no sector column (L21, L30). |

## User actions

- **Every weekday:** log in to Kite by 08:45 IST, then start the live page after 09:00 (Daily routine).
- **Cost rates:** check `costs-in-1` and your brokerage and DP charge. Costs apply on read, so this never blocks sealing.
- **Phone:** install Tailscale on the Mac and the phone if you want the live page there.
- **Push:** say yes to push the 16 Oct commit on `call-ledger-launch`; the morning job already runs it from the clone.
- **About 21-22 Oct:** the first exits show on the board.
- **Merge:** merge `call-ledger-launch` into `main` when you are happy with it.
- **About 5 Nov:** decide on Kite renewal from the replay, and renew by 12 Nov.
- **If Zerodha refuses storage:** `storage:purge` deletes the seals too, so export them first.

## Known risks

- A stock that leaves F&O during a hold (for example at the 27 Oct expiry) stops being fetched, so its open call shows "no bars since" (Still to build, item 2).
- `costs-in-1` rates are unverified until the user checks them, so after-cost figures are estimates until then.
- The replay applies today's F&O list and the October 2026 ticks to past dates (survivorship bias), and its label says so. Its ticks come from the lists of the latest D's month and the month before, so a replay run after November would extend November's tick back instead (a shortcut noted in `jobs/replay.js`).
- Zones based in a month without a saved list read `tick_unknown`. September-based zones clear by about D = 16 Oct; month starts are fixed (finding 3).
- The live page dies with the 06:00 IST session expiry and must be restarted each day after the 09:00 refresh.
- The morning job runs whatever is checked out in `~/code/Financeblockscanner`.
- The server logs that the 12 Oct instrument lists can't be dated: they lost their dates when they were copied on 14 Oct. They are harmless and unused.
- The Kite storage caveat (`storage:ack`) names bars, snapshots, the run log and computed history, not seals.
