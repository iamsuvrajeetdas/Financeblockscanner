# Next session: start here (updated 23 Oct 2026, 21:21 IST)

## Prompt to paste into the next session

Start the session in `~/code/Financeblockscanner`, never in `~/Documents/New project`: it is iCloud-managed and hangs on git, tests and some file reads.

```text
Market X-Ray launch steps 0-11, the chart dashboard and the one-view Calls tab are built and pushed, and must-fixes 1 and 2 of the 23 Oct review are built (repo iamsuvrajeetdas/Financeblockscanner, branch call-ledger-launch, not merged to main): the scan seals calls on every weekday morning that has a Kite login, the morning chain refreshes the Calls tab (ui/board.html), and npm run replay has written the renewal evidence. There has been no morning Kite login since 16 Oct, so nothing has been sealed or settled since data day 15 Oct. Use ponytail mode: the smallest change that fully works.

Work only in ~/code/Financeblockscanner on branch call-ledger-launch. Never run git, npm test or file reads in ~/Documents/New project. Don't switch branches in the clone: the 07:45 launchd morning job runs from its working tree and seals every weekday. The chart dashboard is merged; its old worktree ~/code/Financeblockscanner-dashboard (branch dashboard-chart) is spent: don't edit it.

Read first: NEXT_SESSION.md (the plan; where it differs from the spec, it wins): its Status, "Still to build" and "Review findings" (the 23 Oct review). Then market-xray/SPEC.md §17 for what is built.

First check that the Supabase project answers (must-fix 8: on 23 Oct its address didn't resolve, probably paused after 7 idle days); if it doesn't, stop and ask the user to restore it. Then build in this order, each with its test (the numbers are the 23 Oct review findings; must-fixes 1 and 2 are done):
1. must-fix 8: the 07:45 job reads the store once before it waits for the Kite login (keep-alive);
2. should-fix 9: the live page says when the sealed calls can't be loaded;
3. should-fix 4: send a stock's daily bars only when they change;
4. nice-to-haves 6 and 7;
5. only if the user asks: the seal iMessage, the coin_vol arm, scan --date --dry-run.

Rules:
- Rule set rs-720102371efd is frozen (src/rule-sets.js): never edit its constants. Costs (src/costs.js) apply on read and may change.
- Ship SPEC.md and DATA_CONTRACT.md updates in the same commit as the code; DRIFT-7, DRIFT-9 and DRIFT-10 fail otherwise.
- src stays pure: no node: imports, and every function takes asOf.
- Never push or merge without the user's yes.

Context: the Calls tab settles every call at 09:30 IST on the session after its data day (a labelled settlement over the frozen rule set's seals): the 14 Oct calls entered at 09:30 on 15 Oct and exit at the 21 Oct close, the 15 Oct calls at 09:30 on 16 Oct, exiting at the 22 Oct close. Neither has settled, because no bars were fetched after 15 Oct; the first chain run after a login settles them on those closes (a missed login delays settlement but never back-fills a seal). Kite access ends 12 Nov unless renewed; the renewal decision (about 5 Nov) rests on data/replay/rs-720102371efd.json, shown in the Calls tab's Details block.

Done when each item is built with its test, all tests pass in the three time zones, the work is committed on call-ledger-launch, and the Status section of this file says what is built.
```

This file is the launch plan. On 14 Oct the plan in `market-xray/CALL_LEDGER_SPEC.md` was cut down to the smallest version that seals real calls and shows their results. **Where this file and the spec disagree, this file wins.** Use the spec only for the rules themselves: §4-5 (entry, exit, result, return and costs) and §7 (the HINDALCO example). Its storage, chain, verify, resettle and board-server designs (§3.3-3.6, §3.8, §6.3-6.6, the server parts of §9, the §11 order and §13) are not the launch plan.

## Status

Updated 23 Oct 2026, 21:21 IST. **Everything through the one-view Calls tab is built and pushed (d046e52), and must-fixes 1 and 2 of the 23 Oct review are built and committed on 23 Oct (push only with the user's yes). There has been no morning Kite login since 16 Oct, so data days 16-22 Oct have no seal and the 14 and 15 Oct calls haven't settled. Supabase has been unreachable since at least 23 Oct (must-fix 8), so the store's seals, bars and history can't be read or written until it is restored. Next: restore Supabase, then one Kite login, then must-fix 8's keep-alive, should-fix 9 and should-fix 4 ("Still to build").**

- **Code:** branch `call-ledger-launch` on GitHub, 18 commits on top of `main` (b65e526), no pull request, not merged. All work through 787549c is pushed; the must-fix commit of 23 Oct is not yet. 550 tests pass in all three time zones (23 Oct).
- **Built on 23 Oct:**
  - Must-fix 1 (FETCH-19): `bars:fetch` also fetches every stock with an unfinished call (awaiting entry or open, in either arm) that has left the universe, by the token of its stored series, until its exit close is stored; `npm run calls` reads its 09:30 entry by the same token. It prints `Also fetched for their unfinished calls, outside universe-<date>: ...`. First exercised at the 27 Oct expiry.
  - Must-fix 2 (SERVE-19 to 21): `npm run live` opens without a Kite session, logged out: the page shows the latest seal's calls, the nav's Calls tab link and a Log in to Kite link, and Kite's prices read "source not connected". The link starts this process's login helper on http://127.0.0.1:8765/kite/callback (`adapters/kite/login.js`) and sends the browser to Kite; once a session is saved (by it, `npm run kite:login` or the morning job) prices start with no restart. Before the 09:00 universe step it shows the newest watched list, says so, and switches to today's once it is built.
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
- **Dashboard:** merged into `call-ledger-launch` on 16 Oct and pushed (58e02de, 01bbf40, 4aacc91, aeb0a7a):
  - a KLineChart 10.0.3 candle chart on the live lookup (vendored in `ui/vendor/`, sha256-pinned), with the sealed zone, the paper marks, plain volume bars, MACD, RSI, Bollinger bands, EMA and drawing tools;
  - a watchlist of the sealed calls with sparklines, Key info from the live quote (the day's open, high, low, previous close and volume), Qualification from the seal's per-stock reasons, Strategies, and a nav bar;
  - the live server also serves `data/board.json`, so the nav's "Paper trading and reports" link opens the Calls tab.
  - Its old worktree `~/code/Financeblockscanner-dashboard` and branch `dashboard-chart` can be deleted.
- **Live:**
  - Rule set `rs-720102371efd`, frozen at 2026-10-15T00:36:00+05:30 (`openBasisAllowed` true: five stocks' 13 Oct Kite opens matched NSE's).
  - First live seal: data day 14 Oct, sealed 15 Oct 13:18 IST, hash verified, coverage 213/213. Entered at 09:30 on 15 Oct under the Calls tab's settlement (the frozen rule's own entry was the 15 Oct close).
    - Buying: POLYCAB, TCS, HCLTECH, KPITTECH, BANKINDIA.
    - Selling: JSWENERGY, TIINDIA, ADANIENSOL, JSWSTEEL, RBLBANK.
  - Second seal: data day 15 Oct, sealed 16 Oct about 12:22 IST, hash chain verified (2 seals); its calls entered at 09:30 on 16 Oct (POLYCAB already held).
    - Buying: INDIANB, PERSISTENT, BHEL, POLYCAB, UNIONBANK.
    - Selling: ICICIPRULI, MARICO, NMDC.
  - Supabase is at migration 002, with RLS on 8/8 tables and bars through 15 Oct (fetched on 16 Oct; nothing since).
  - The launchd morning job runs from the clone with `MX_STORE=supabase`.
- **Links:**
  - Live lookup with the sealed calls (this Mac): http://127.0.0.1:4175/ui/live.html. Start it any time with `npm run live -- --store supabase`. Without that day's Kite login it opens logged out with the calls; its Log in to Kite link starts the prices with no restart. Before 09:00 it shows the newest watched list and switches to today's once the morning job builds it.
    - Each call is a card with its paper plan and a chart: daily closes, the zone, today's price, and BUY/SELL (SHORT/BUY BACK) markers.
  - On the phone: needs Tailscale; then `npm run live -- --store supabase --tailnet-host <mac>.<tailnet>.ts.net` and `tailscale serve --bg 4175`.
  - Public demo, synthetic data only: https://market-xray-demo.netlify.app.
  - Calls tab with results (this Mac): `npm run ui` inside `market-xray` (it serves the folder it starts in), then open http://127.0.0.1:4174/ui/board.html. The morning chain refreshes it; `npm run calls -- --store supabase` refreshes it by hand. It needs no Kite session, so it works when the live page can't start; it shows the last results the chain wrote.
- **Built on 15 Oct (steps 8-11):**
  - Review finding 3 (SEAL-6): a missed login on a month's first weekday no longer seals that day empty.
  - `src/ledger.js` (LEDGER-1 to 8), `npm run replay` (REPLAY-1, 2), and `npm run calls` with `ui/board.html` (BOARD-1 to 4).
  - `npm run calls -- --store supabase`, 16:40 IST: hash chain verified (1 seal). The 10 calls await entry at the 15 Oct close; that bar is final at 08:00 on 16 Oct.
  - `npm run replay -- --store supabase` (3 min 10 s): 740 data days, 13 Oct 2023 to 14 Oct 2026. With entry at the next open, the scanner's 4,413 closed calls were 47.4% correct, at a mean of +0.04% before costs and −0.10% after. Random picks: −0.08% and −0.22%. Scanner minus random picks: +0.09% a seal day after costs, over 712 days. Close entry is similar. Details are in `market-xray/STATUS.md`.
  - Replay ticks (your choice): each stock's October 2026 tick applies to earlier months, labelled on the replay.
- **Not done:**
  - The unattended 07:45 to 08:02 run has never sealed: there was no morning login on 14, 15 or 16 Oct (the 15 and 16 Oct chains were run by hand after late logins). Since then there has been no login at all: the 07:45 job waited until about 11:00 on 19, 20, 21, 22 and 23 Oct and gave up each time (`~/Library/Logs/market-xray/morning.log`), and three login windows on 22 Oct timed out. So data days 16-22 Oct have no seal and never will, and the 14 and 15 Oct calls haven't settled.
  - The `calls` step hasn't run inside the chain yet (first chance was 19 Oct; no login since). It was run by hand the same way the chain runs it (`MX_STORE=supabase node jobs/calls.js`, exit 0).
  - Tailscale isn't installed.
  - Everything under "Still to build".
- Zerodha storage request: sent.

## Daily routine

1. **By 08:45 IST:** log in to Kite on the page the 07:45 job opens. The job then runs `bars:fetch` and `scan` from 08:02, which seals that day's calls; from 09:00 it refreshes the instrument lists, the universe and history; from 09:35 `calls` refreshes the board with the 09:30 entries.
2. **Any time:** run `cd ~/code/Financeblockscanner/market-xray && npm run live -- --store supabase` and open http://127.0.0.1:4175/ui/live.html. The page lists the sealed calls with live prices, and each call opens its order book. Without that morning's login it opens logged out: use its Log in to Kite link on this Mac.
3. **For results:** run `npm run ui` inside `market-xray` and open http://127.0.0.1:4174/ui/board.html (Setups and Calls). The morning chain wrote it; `npm run calls -- --store supabase` refreshes it later in the day.
4. **If the login was missed:**
   1. Log in on this Mac within 5 minutes, from the live page's Log in to Kite link or `npm run kite:login`. A login on the phone can't reach the callback at 127.0.0.1:8765.
   2. Run `MX_STORE=supabase npm run kite:morning`. The calls still enter at that morning's 09:30 price, labelled with the seal time.
   3. Start the live page.

## Still to build

In this order. Each needs its test, and SPEC and DATA_CONTRACT changes ship with the code. The numbers are the 23 Oct review findings below.

Done on 16 Oct: the board in the morning chain, review findings 1, 4, 5 and 6 of 15 Oct, and the dashboard branch (merged and pushed). Done on 23 Oct: should-fix 5 (this file), must-fix 1 (open calls across an F&O expiry) and must-fix 2 (the live page opens without a valid Kite session).

1. **Must-fix 8, once Supabase is restored: keep the store awake.** The 07:45 job reads the store once (the `schema_migrations` check `store.ready()` already makes) before it waits for the Kite login, so a week without logins can't pause the free project again. Test that the read happens without a session.
2. **Should-fix 9: say when the sealed calls can't be loaded.** The server sends whether the calls read failed; the page shows "Sealed calls couldn't be loaded: the data store isn't reachable" instead of "listed below".
3. **Should-fix 4: send a stock's daily bars only when they change.** The first message of a stream carries them, later ones only when they change, and the page keeps the last ones for that stock. Update SPEC §16.
4. **Nice-to-haves 6 and 7.**
5. **Optional, only if the user asks:**
   - an iMessage after each seal through the existing notify path, at most 200 characters;
   - a phone alert when the 09:30 entries are taken;
   - the `coin_vol` arm (population passing G1, G2 and G3) in the ledger and the replay;
   - `scan --date YYYY-MM-DD --dry-run` to check a past day;
   - refresh the Netlify demo with the dashboard;
   - delete the spent dashboard worktree and branch.

## Review findings

### 23 Oct review (open)

Of the branch at d046e52 and of the last week's runs. Load assumed: one person on this Mac; phone access isn't set up.

**Must fix**

| # | Where | Problem | Change or build |
|---|---|---|---|
| 1 | `adapters/kite/daily-bars.js` (lines 4 and 243: it fetches the universe's stocks only) | NSE drops some stocks from F&O at an expiry. If a stock with an open call is dropped on 27 Oct, its bars stop coming, so its exit-day close never arrives and the call stays "open" at an old price for good. Every call sealed from now on exits after 27 Oct. | **Fixed 23 Oct (FETCH-19).** Build: also fetch the stocks of unfinished calls, by their saved `bar_series.instrument_token`, with a test that a dropped stock's open call still closes. Before 27 Oct. |
| 2 | `adapters/kite/live.js:242-246` | With an expired Kite session, `npm run live` prints "the Kite session expired ... run npm run kite:login" and exits, so http://127.0.0.1:4175/ui/live.html doesn't open at all. Since 16 Oct the local page has been dead every day. | **Fixed 23 Oct (SERVE-19 to 21).** Change: start in a logged-out mode with the last seal's calls, the Calls tab link and a "Log in to Kite" button; take Kite's redirect at 127.0.0.1:8765/kite/callback in the same process; start the stream after the login without a restart. |
| 3 | The morning login (`adapters/kite/morning.js:267`, `~/Library/Logs/market-xray/morning.log`) | The 07:45 job waits about 3 hours for the Kite login; without it nothing runs. There was no login on 19-23 Oct, so data days 16-22 Oct have no seal and can't get one later, and the open calls can't settle. The log says "phone message sent", which only means Messages accepted it: the 13 Oct iMessage test failed. | User action: run `npm run kite:morning -- --setup` once; it sends a test iMessage, so you see whether reminders reach the phone. Then log in on this Mac when the 07:45 reminder arrives, before 08:45. |
| 8 | Supabase project `zvxgvakamywpuqpwxjij` (`~/.config/market-xray/supabase.env`) | On 23 Oct at 21:27 IST its address had no DNS record (NXDOMAIN, from this Mac and from 1.1.1.1), so every store read fails ("fetch failed"): the live page shows no calls, and a morning chain after a login can't seal or settle. The seals (`call_seals`, the hash chain), the bars and the history live only there. Nothing has touched it since 16 Oct, and Supabase pauses a free project after 7 days without activity. The Supabase connector here can't see this project. | User action: in the Supabase dashboard of the account that owns `zvxgvakamywpuqpwxjij`, restore the project if it says Paused (the data is kept); if it is gone, stop and decide before any job runs. Build: a keep-alive, so the 07:45 job reads the store once before it waits for the Kite login and a week without logins can't pause it again. |

**Should fix**

| # | Where | Problem | Change or build |
|---|---|---|---|
| 4 | `adapters/kite/live-server.js:176` | While a stock is open, the event stream sends a message every second, each with the stock's 250 daily bars (24 KB of about 150 KB, measured for POLYCAB). The bars change once a day: about 86 MB an hour on a phone for bars alone. The past comparisons (102 KB a message) predate the dashboard and have the same problem. | Change: send the bars in a stream's first message and again only when they change; the page keeps the last ones for that stock. About 10 lines, a test and SPEC §16. The same trick for the past comparisons cuts a message to about 25 KB. |
| 5 | `NEXT_SESSION.md` | It still said the dashboard branch needed a rebase and wasn't pushed, and that Supabase had bars through 14 Oct. | Fixed in this update (23 Oct). |
| 9 | The live page's notice (`ui/live-copy.js`) and the calls read (`adapters/kite/live-server.js` `latestCalls`) | When the store is down, the notice still says "the latest sealed calls are listed below", but no calls appear and nothing says why (seen on 23 Oct with Supabase unreachable; the server only logs "sealed calls not loaded"). | Change: send whether the calls read failed, and show "Sealed calls couldn't be loaded: the data store isn't reachable" in place of the promise. One test. |

**Nice to have**

| # | Where | Problem | Change or build |
|---|---|---|---|
| 6 | `adapters/kite/live-map.js:292`, `src/evidence.js:230` | Key info's previous close is tick-checked against this month's tick, but it was set on last month's. A stock whose tick grows at the monthly review (₹1,002.35 on a ₹0.05 tick, then a ₹0.10 tick) loses its previous close on the month's first session. | Change: check the previous close for whole paise only, in both places; update REC-33 and DATA_CONTRACT. |
| 7 | `ui/live-chart.js:181`, `208-210` | The chart is resized by hand when its panel reappears, but KLineChart already watches its box with a ResizeObserver (`Chart.ts` `_initResizeListener`). | Delete `wasHidden` and its `else if` branch, and the `['resize']` expectation in UI-60. -3 lines. |

**Pending, not bugs**

- Settle the 14 and 15 Oct calls: restore Supabase (must-fix 8), log in, then `MX_STORE=supabase npm run kite:morning`. It fetches the bars since 15 Oct and settles the calls on the 21 and 22 Oct closes.
- Data days 16-22 Oct have no seal and never will: seals are never back-filled.
- Phone access: install Tailscale, then `npm run live -- --store supabase --tailnet-host <mac>.<tailnet>.ts.net` and `tailscale serve --bg 4175`.
- Kite: the renewal decision is due about 5 Nov; access ends 12 Nov unless renewed.
- `call-ledger-launch` isn't merged into `main` and has no pull request.
- The optional items in "Still to build" 5.

### 15 Oct review (all fixed)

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

- **Before Monday 07:45, Supabase:** on 23 Oct at 21:25 IST the project's address (`zvxgvakamywpuqpwxjij.supabase.co`) did not resolve, from this Mac's DNS or 1.1.1.1, while `api.kite.trade` answered. Nothing has reached the project since 16 Oct, so it is probably paused for inactivity (not checked: the Supabase connector had no permission). Check it in the Supabase dashboard and restore it; until then the morning chain's `bars:fetch`, `scan` and `calls` and the live page's calls and history fail.
- **Every weekday:** log in to Kite on this Mac by 08:45 IST, from the 07:45 reminder or the live page's Log in to Kite link (Daily routine). No login since 16 Oct (must-fix 3).
- **Once:** run `npm run kite:morning -- --setup` to check that the 07:45 reminder iMessage reaches your phone.
- **Cost rates:** check `costs-in-1` and your brokerage and DP charge. Costs apply on read, so this never blocks sealing.
- **Phone:** install Tailscale on the Mac and the phone if you want the live page there.
- **First exits:** the 14 and 15 Oct calls exit on the 21 and 22 Oct closes; they show on the board after the next login and chain run.
- **Merge:** merge `call-ledger-launch` into `main` when you are happy with it.
- **About 5 Nov:** decide on Kite renewal from the replay, and renew by 12 Nov.
- **If Zerodha refuses storage:** `storage:purge` deletes the seals too, so export them first.

## Known risks

- A stock that leaves F&O during a hold is now fetched by its saved token until its exit (must-fix 1, fixed 23 Oct). That the cash stock keeps its token is expected, not yet seen: the 27 Oct expiry is the first test.
- `costs-in-1` rates are unverified until the user checks them, so after-cost figures are estimates until then.
- The replay applies today's F&O list and the October 2026 ticks to past dates (survivorship bias), and its label says so. Its ticks come from the lists of the latest D's month and the month before, so a replay run after November would extend November's tick back instead (a shortcut noted in `jobs/replay.js`).
- Zones based in a month without a saved list read `tick_unknown`. September-based zones clear by about D = 16 Oct; month starts are fixed (finding 3).
- A live page that started its prices still stops them at the 06:00 IST session expiry and says to restart; one started before a login opens logged out and switches by itself (must-fix 2, fixed 23 Oct).
- If the live page's Log in helper is still waiting for Kite's redirect at 07:45, the morning job finds port 8765 busy and skips that day's refresh, as with `npm run kite:login`; then run `MX_STORE=supabase npm run kite:morning` after logging in.
- The morning job runs whatever is checked out in `~/code/Financeblockscanner`.
- The server logs that the 12 Oct instrument lists can't be dated: they lost their dates when they were copied on 14 Oct. They are harmless and unused.
- The Kite storage caveat (`storage:ack`) names bars, snapshots, the run log and computed history, not seals.
