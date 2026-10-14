# Next session: start here (updated 14 Oct 2026, 22:45 IST)

## Prompt to paste into the next session

Start the session in `~/code/Financeblockscanner` if it exists. Otherwise start it in this folder, never in its parent `New project`, which has no commits.

```text
Build the Market X-Ray launch, steps 0-7 of NEXT_SESSION.md (repo iamsuvrajeetdas/Financeblockscanner). Use ponytail mode: the smallest change that fully works.

Read first: NEXT_SESSION.md (the plan; where it differs from the spec, it wins). Then read market-xray/CALL_LEDGER_SPEC.md §3.1-3.2, §3.7, §4-5 and §7 for the rules. Skip the spec's review record and §13. From plans/call-ledger/VERIFICATION.md, apply only the fixes NEXT_SESSION.md keeps: A2, A13, A15 and U1.

Step 0, before anything else. The original copy at ~/Documents/New project/Market-X-Ray-Fresh-Session-Handoff sits in iCloud-managed Documents with evicted files: git status, git fetch and some file reads hang there. Never run git or tests in it. If you are not already in ~/code/Financeblockscanner:
- Clone https://github.com/iamsuvrajeetdas/Financeblockscanner.git to ~/code/Financeblockscanner over https (an ssh fetch hung).
- Copy these four files from the old folder, unless main already has them: NEXT_SESSION.md, START_HERE.md, market-xray/CALL_LEDGER_SPEC.md and market-xray/plans/call-ledger/VERIFICATION.md.
- Also copy market-xray/data/. It is gitignored and readable.
- Run npm test in market-xray. 498 tests must pass in each of the three time zones.
- Commit the copied docs on a new branch.

Then build steps 1-7 in order, each with its tests:
1. constants (src/rule-sets.js, src/costs.js, SPEC §9);
2. the pure scan (src/scan.js) with the listed fixtures;
3. canonical JSON and the seal, hashed with node:crypto in the job;
4. migration 002 (one call_seals table), the 902 rollback, and putSeal/getSeals in both stores;
5. npm run scan -- --store local|supabase [--dry-run];
6. four more steps in adapters/kite/morning.js refresh();
7. the freeze.

Stop and ask the user at three points:
- Before applying migration 002: show the full SQL, and apply it through the Supabase connector only after a yes.
- Before reinstalling the launchd morning job from the new folder (npm run kite:morning -- --install).
- Before the freeze: show the dry-run counts from the Supabase store (counts only, never returns), and the open-check result that sets openBasisAllowed. The user approves frozenAt.

Rules:
- Ship SPEC.md and DATA_CONTRACT.md updates in the same commit as the code; DRIFT-7, DRIFT-9 and DRIFT-10 fail otherwise.
- src stays pure: no node: imports, and every function takes asOf.
- Never push or merge without the user's yes.

Context: Kite access ends 12 Nov unless renewed, and the renewal decision is due about 5 Nov. The user logs in to Kite by 08:45 IST. The first live seal is the next weekday morning after steps 5-7 land. Supabase holds about 1.56 lakh daily bars for the 213-stock universe.

Done when:
- npm run scan -- --store supabase --dry-run prints real setups;
- all tests pass in the three time zones;
- the work is committed on a branch;
- the Status section of NEXT_SESSION.md says what is built and that steps 8-11 come next.
```

This file is the launch plan. On the evening of 14 Oct the plan in `market-xray/CALL_LEDGER_SPEC.md` was cut down to the smallest version that seals real calls and shows their results. **Where this file and the spec disagree, this file wins.**

Use the spec only as the reference for the rules themselves:
- §3.1-3.2: zones, gates and rank;
- §3.7: constants;
- §4-5: entry, exit, result, return and costs;
- §7: the HINDALCO example.

Its storage, chain, verify, resettle and board-server designs (§3.3-3.6, §3.8, §6.3-6.6, the server parts of §9, the §11 order and §13) are not the launch plan.

## Status

Updated 15 Oct 2026, 00:40 IST. The prompt above was for steps 0-7, which are done. **The next session builds steps 8-11** (ledger, replay, Calls tab, docs), before the first exit (about 5 sessions after the first seal) and before 5 Nov.

- **Where:** `~/code/Financeblockscanner`, branch `call-ledger-launch` (not pushed; ask before pushing or merging). Work only in this clone. The launchd morning job runs from this working tree, so keep the branch checked out, or the job runs other code.
- **Built, steps 1-7** (all tests pass in the three time zones):
  - `src/rule-sets.js` and `src/costs.js`, listed in SPEC §9;
  - the pure scan `src/scan.js`;
  - `src/canonical.js` and the seal hash chain;
  - migration 002 (`call_seals`) with its 902 rollback, and `putSeal`/`getSeals` in both stores;
  - `npm run scan -- --store local|supabase [--dry-run]`;
  - the morning chain (`REFRESH_STEPS` in `adapters/kite/morning.js`);
  - the freeze: `rs-720102371efd`, frozen at 2026-10-15T00:36:00+05:30, `openBasisAllowed` true after the open check on five stocks' 13 Oct opens.

  SPEC.md (rules SCAN and SEAL, §9, §17), DATA_CONTRACT.md, STORAGE.md, STATUS.md and README are updated.
- **Live state, 15 Oct 00:40 IST:**
  - Migration 002 is applied, and `storage:check` passes with RLS on 8/8 tables.
  - Supabase holds bars through 13 Oct and universes for 13 and 14 Oct.
  - The real dry-run scanned D = 13 Oct with coverage 213/213: 2 buying and 3 selling setups.
  - The launchd job is reinstalled from the clone with `MX_STORE=supabase`.
  - No seal exists yet.
  - The demo screen is public at https://market-xray-demo.netlify.app (Netlify site `market-xray-demo`, team `iamsuvrajeetdas`), with synthetic data only.
    - It is a static copy of `ui/` (the demo files) and `src/`, plus `_redirects` (`/ /ui/ 302`), deployed by hand with `netlify deploy --dir <copy> --site market-xray-demo --no-build --prod`.
    - Never put Kite-derived data there: Kite's terms bar public display.
    - Real data is only the live lookup, `npm run live -- --store supabase` after the 09:00 refresh, at http://127.0.0.1:4175/ui/live.html. On the phone it comes through Tailscale (`--tailnet-host`).
- **First live seal:** the morning chain of Thu 15 Oct, after the login (by 08:45 IST), seals D = 14 Oct. If no seal shows, run `npm run scan -- --store supabase` by hand.
- **Known limits:**
  - Zones based in September read `tick_unknown`, because `data/kite` starts on 12 Oct; this clears by about D = 16 Oct.
  - The replay (step 9) has no month ticks before October, so it needs a decision on ticks for past months.
  - Loading the 213 series takes about 100 s, or twice that when the newest universe is newer than D.
  - The Kite storage caveat (`storage:ack`) still names bars, snapshots, the run log and computed history, not seals.
- Zerodha storage request: sent.

## Blocker 0: build outside iCloud

Done on 14-15 Oct, item 4 included (the morning job was reinstalled from the clone on 15 Oct).

This repo sits under `~/Documents`, which iCloud manages. iCloud sync is disabled on this Mac, and about 250 files here are evicted placeholders, including `test/_support/*.js`, `package.json`, `SPEC.md` and 480 files under `.git`. Reading them can hang. On 14 Oct, `git status`, `git diff` and `git fetch` all hung, so tests can't be trusted here either.

1. Clone the repo outside Documents:
   ```bash
   git clone https://github.com/iamsuvrajeetdas/Financeblockscanner.git ~/code/Financeblockscanner
   ```
2. Copy the uncommitted files listed under Status into the clone, then copy `market-xray/data/` (instrument lists and universe snapshots; gitignored, not evicted). Commit.
3. Run `npm test` in the clone. Done when it shows 498 tests passing in each time zone.
4. Reinstall the morning job from the clone (`npm run kite:morning -- --install`). The installed job still runs from the Documents path.

Secrets and settings live in `~/.config/market-xray`, so nothing else needs to move.

## Must, before the first seal (build in this order)

1. **Constants.**
   - `src/rule-sets.js` holds one rule set: the `zone-daily-1`, `gates-daily-1` and `call-swing-1` values from spec §3.7, without `minSealDays`, plus `frozenAt: null` and `constantsHash: null`.
   - `src/costs.js` holds `costs-in-1` plus the user's brokerage and DP charge (default 0).
   - Add the table to SPEC §9.
   - `ruleSetId` is `rs-` plus the first 12 hex characters of the constants hash.
2. **`src/scan.js`** (pure). It takes D, the universe members, each stock's bars up to D, the tick schedule and the constants. It returns at most 5 buying and 5 selling setups, and the first failing gate per stock and side.
   - Rules: spec §3.1-3.2.
   - Reuse `exact.js` (`ratioPpm`, `divRoundHalfAway`), the sum-of-two-middles `M2` from `features.js:257-268`, `calendar.js` (`buildSessionCalendar`, `confirmedShortIndexes`) and `bars.js` (`barFinalAt`).
   - Build the volume context for D, never for the latest bar (VERIFICATION A2). A confirmed short session is never D and never counts.
   - Use BigInt for the rank cross-multiplication and the G2 traded-value sum. Resolve the tick before choosing the zone.
   - Fixtures:
     - fewer than five setups, none, and `outside_shortlist`;
     - a close on a rounded edge, `tick_unknown`, and a zone confirmed in the previous month;
     - G6, both sides passing;
     - Muhurat Monday 9 Nov: a scan run before 08:00 and one run after it give the same result;
     - large volumes that Number arithmetic would mis-rank.
   - Output is plain JSON. No new record kinds and no contract bump for launch.
3. **Seal.**
   - `src/canonical.js`: sorted keys, decimals as strings, no floats.
   - The seal holds the data date, `sealedAt`, `ruleSetId`, `constantsHash`, the universe date, coverage, the calls (side, rank, symbol, zone bounds, base date, D's close and volume ratio), every stock's gate reasons, and `prevHash` (genesis is 64 zeros).
   - `hash = sha256(canonical ‖ prevHash)`, computed in the job with `node:crypto`, as `adapters/kite/files.js` does.
   - No arms in the seal. Add a golden-vector test.
4. **Migration 002: one table.**
   - `market_xray.call_seals`:
     - columns `rule_set_id`, `data_date`, `seal_json` (the exact hashed text), `hash`, `prev_hash`, `sealed_at`, `inserted_at`;
     - `inserted_at` is set by a `BEFORE INSERT` trigger, and an update-rejecting trigger blocks changes;
     - primary key `(rule_set_id, data_date)`, plus unique `(rule_set_id, prev_hash)`;
     - RLS and `service_role` only, like 001, and a `schema_migrations` row `'002'`.
   - `902_drop_scan_calls.sql` drops the table and deletes the `'002'` row.
   - Add `putSeal` (insert only; a duplicate fails with `already_sealed`) and `getSeals` to both stores and to the store contract test. `storage:check` goes from 7 to 8 tables.
   - Show the user the SQL, then apply it through the Supabase connector only after a yes.
5. **`npm run scan -- --store local|supabase [--dry-run]`** (`jobs/scan.js`).
   - D is the latest full session with final bars.
   - The universe is D's snapshot, or the latest one at most 3 days older.
   - Coverage below 95% stops the scan with: "run `npm run bars:fetch -- --store … --reconcile`, then scan again".
   - It refuses to seal while the rule set is unfrozen or its hash differs from the pinned one.
   - An already-sealed day prints the seal and exits 0.
   - It prints the lists, the rule set id and the hash. `--dry-run` writes nothing and works before the freeze.
6. **Morning chain** in `adapters/kite/morning.js` `refresh()`. Steps, in order:
   1. after the login, wait until 08:02 IST;
   2. `bars:fetch`, then `scan`;
   3. the existing list wait, then `instruments` and `universe`;
   4. `history --universe`.

   Details:
   - The store comes from `MX_STORE` (set it in `kite-morning.command`).
   - Keep `ok &&=`, so every step runs even after a failure. The existing failure notice stays.
   - Add a step-order test to `kite-morning.test.js`.
7. **Freeze.**
   - Run `npm run scan -- --dry-run` and look only at the counts, never at returns.
   - Then set `frozenAt` and `constantsHash` in `src/rule-sets.js` and commit.
   - Freezing before any replay makes the whole stored history out-of-sample.

Update SPEC (Public API, error codes, rule ids) and DATA_CONTRACT in the same commit as the code: drift tests DRIFT-7, DRIFT-9 and DRIFT-10 fail otherwise.

**First live seal:** the next weekday morning after steps 5-7 land.

## Must, after the first seal (before its first exit, about 5 sessions later, and before 5 Nov)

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
11. **Docs** as you go: SPEC, DATA_CONTRACT, STATUS, and a "Daily routine" section in README (in place of LEDGER.md). Archive A of `ORDERFLOW_KNOWLEDGE_BASE.md` (TASK.md item 6) comes last, as a minimal note per spec §11 step 10.

## Should, if time allows (cheap)

- An iMessage after each seal through the existing notify path, at most 200 characters.
- The `coin_vol` arm (population passing G1, G2 and G3) in the ledger and the replay.
- `scan --date YYYY-MM-DD --dry-run` to check a past day.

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

- **Thu 15 Oct, after login:**
  - Close check: compare five stocks' 14 Oct closes with NSE.
  - Open check: compare five stocks' 14 Oct opens with NSE's pre-open price. This sets `openBasisAllowed`, before the freeze.
  - Cost rates and your brokerage and DP charge. These don't block sealing, because costs apply on read.
- Approve the migration 002 SQL before it is applied.
- Every weekday: log in to Kite by 08:45 IST.
- About 5 Nov: decide on Kite renewal from the replay. Renew by 12 Nov.
- If Zerodha refuses storage, `storage:purge` deletes the seals too. Export them first.

## Known risks

- A stock that leaves F&O during a hold (for example at the 27 Oct expiry) stops being fetched, so its open call shows "no bars since". Fix it if it happens, by fetching open-call symbols in `bars:fetch`.
- `costs-in-1` rates are unverified until the user checks them, so after-cost figures are estimates until then.
- The replay applies today's F&O list to past dates (survivorship bias), and the page labels it that way.
