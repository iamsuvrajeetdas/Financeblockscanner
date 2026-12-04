# Market X-Ray — deferred work

Items deferred by the reviews and the 12–13 Oct build. Ordered by when they are needed. What exists and the user's next steps are in STATUS.md.

## Slice 1b — source feasibility probe (in progress)

- **Done 2026-10-12:** documentation research for every source, checked claim by claim (PROBE_1B.md, `probe/evidence/`). The contract docs and source registry carry the findings. `probe/load.js` maps real files into slice 1 records and names any column that differs.
- **Done 2026-10-12:** the probe reads the Kite instrument lists (`npm run kite:instruments`, then `node probe/load.js --kite-dir data/kite …`; MASTER.md). The Kite lists replace the Upstox file as the probe's master; the F&O fallback stops on list-wide errors; the early-fetch item (a master fetched before the month's refresh) is satisfied by the list validity rule (MASTER.md, rule 2).
- **Blocked on you:** download the NSE bulk deals, block deals and CM/F&O bhavcopy files yourself in a browser (PROBE_1B.md, "Decisions needed").
- **Then:** run `probe/load.js` on the files, fix the provisional column names it reports, and record the result in PROBE_1B.md and DATA_CONTRACT.md.
- **Confirm in a browser:** NSE's terms of use and copyright page, the bulk and block column headers, and whether F&O bhavcopy volume and open interest count contracts or shares.
- **Done when:** one real disclosure row, one daily price row and one F&O row load through the slice 1 constructors as `observed` records, or the exact missing field or permission is recorded in DATA_CONTRACT.md.

## Slice 2 — price-first UI on typed fixtures (done 2026-10-12)

- **Done:** `ui/` renders `displayStatus` on every row, inserts every string with `textContent`, keeps `Demo data` visible, and answers the acceptance check in STATUS.md (not yet). Plan and review amendments: PLAN_SLICE2.md; browser checks: `ui/VERIFICATION.md`.
- **Done 2026-10-13:** the detail's Past comparisons (slice 3 demo history); the evidence sections moved to `ui/sections.js`, shared with the live lookup.
- **Deferred screen work, by owner:**
  - Sector selector and sector strip, once sector records exist (slice 5). The strip reads unavailable today.
  - "Outside current top five", fewer-than-five wording tied to real gates, and scan coverage counts (slice 5).
  - Price chart with the labelled level and distance to it, from stored daily bars (distance rules in slice 5).
  - The demo screen stays synthetic; real data appears only in the live lookup until slice 5 builds real setups.
- **Small follow-ups:** a browser check of the build-error path in `ui/main.js`; a browser pass of the history panel (`ui/VERIFICATION.md`); Safari and Firefox runs; a screen-reader pass.
- **For slice 5:** a setup whose reported primary was corrected or withdrawn after it was built makes `buildScreen` throw `invalid_primary` for the whole screen. The scan must rebuild setups at each screen time, or exclude such a setup with a visible reason.

## Slice 3 — same-stock daily history (built 2026-10-13)

Open questions for a later rule version (PLAN_SLICE3.md; any change needs a new entry in `RULE_VERSIONS`):

- Window length: 2 years against 1 (the count check prints both).
- Trend filter: should the prior trend gate matching once samples allow?
- Flat band: is ±0.25% right for every stock, or should it scale with tick or volatility?
- Ordinary-volume days: should the panel stay silent when the reference volume is ordinary?
- Maximum adverse or favourable move within the horizon, beside the close-to-close change.
- Full-session buckets are available no earlier than 16:00 IST; Kite day-candle volume is not the exchange total (12 Oct: 2,319,220 against 2,605,830; future 3,167,500 against 3,171,000); settle bucket meaning before any VolumeContext is built.

## Slice 4 — read-only live lookup (built 2026-10-13)

Built: per-record exclusion with `{kind, field, code}` shown and logged; a 50 ms build budget per 1 s cycle; revival of every record on the page; the SPEC.md §11 adapter rules; session phases on books (continuous-session crossed books are refused). Follow-ups, mostly answered by the market-hours checklist in STATUS.md:

- Confirm the closing-auction sub-phases (CAS order entry, matching, trade-at-close) and the reported timings.
- What the WebSocket sends from 15:15 to 15:35.
- The indicative close (REST `indicative_close_price`) as a record kind of its own; it is observed but never loaded.
- Kite exchange-time rounding: if whole seconds are rounded up and more than 1% of books are refused as `exchange_after_receive`, a SPEC decision is needed; times are never adjusted.
- `uint32` volumes (IDEA, YESBANK): compare socket and REST.
- Flip `quotes` and `depth` to verified in `src/sources.js` after the market-hours checklist passes.
- Flip `daily-bars` to verified after the 13 Oct close check.
- Muhurat (Sunday 8 Nov 2026) reads `unknown`: check that it never reads Market closed or refuses a crossed book.
- Confirm the closing-auction session model before any live volume ratio; no live VolumeContext is built until then.

## Storage

- Ask Zerodha in writing for permission to keep the daily bars, universe snapshots and computed history (written permission is not held).
- Move the 08:00 IST final-bar time (`DAY_BAR_FINAL_AFTER`) earlier only once fetch logs show candles no longer change after the evening.
- Confirm restatement detection on a real split or bonus.
- Special sessions seen in HINDALCO bars: 2024-11-01 (0.092×), 2025-10-21 (0.089×), 2024-03-02 (0.121×), 2024-05-18 (0.091×), 2023-11-12 (0.06×); 2026-02-01 was a full Sunday session. Check that the calendar flags them once the universe's bars are stored.

## Slice 5 — qualification gates and scan

- `SetupCandidate` exclusion reasons, owned by `ScanSnapshot`.
- Expired-zone and stale-evidence exclusions as gate rules.
- `Price` distance calculations for "near level" reasons.
- The rule that picks a `LiquiditySnapshot` level (the selector is explicit in slice 1).
- Pre-index correction versions by `sourceEventId` before the full-universe scan, so `related` lookups stay linear.
- **Priority:** P2. **Depends on:** slices 2–4.
- **Plan:** `CALL_LEDGER_SPEC.md` (slice 5 and the call ledger, revised by /autoplan on 14 Oct 2026).

## Call ledger — deferred by the 14 Oct 2026 review

- **"You vs the scanner" personal ledger (CEO-6).**
  - *What:* the user enters their own morning buy or sell for a stock. It is sealed with the same write-once, hash-chained seal and settled by the same engine, shown beside the scanner's record.
  - *Why:* this turns the ledger into a daily habit, and compares intuition with the scanner on the same final bars.
  - *Cons:* it adds a user-input path to an otherwise read-only tool, and the sealing time must still come from the database clock.
  - *Context:* reuse `src/seal.js` and `src/ledger.js` with a third arm, `user`.
  - *Effort:* human L, CC M. *Priority:* P3.
  - *Depends on:* the scanner ledger running for 10 sealed sessions.
- **Shadow ledgers of frozen variant rules (CEO-7).**
  - *What:* forward-only ledgers of alternative gate constants (for example 1.25× or 2.00× volume). Each is frozen before its first seal and never shown in the shortlist.
  - *Why:* it tests rule variants without hindsight fitting.
  - *Cons:* more arms make the sheets harder to read, and too many variants invite cherry-picking. Limit it to two, each declared in advance.
  - *Effort:* human M, CC S. *Priority:* P3.
  - *Depends on:* at least 100 closed calls under the first frozen rules.
- **Phone access to the board (design review, 14 Oct 2026).**
  - *What:* serve the read-only board to the user's own phone.
  - *Why:* the 08:52 moment happens on the phone, but the board is on 127.0.0.1.
  - *Pros:* the user sees levels, open positions and P&L away from the Mac.
  - *Cons:* leaving loopback needs authentication and a threat model; the HTTP guard only covers a local origin today.
  - *Context:* `CALL_LEDGER_SPEC.md` §9 keeps the board on 127.0.0.1. The seal iMessage is written to be complete without it.
  - *Effort:* human M, CC S. *Priority:* P3.
  - *Depends on:* an authentication design, and a renewed data source after 12 Nov 2026.

## Open findings from the build (low severity)

Found by the package verification passes; none blocks the next steps. Each names its file under `market-xray/`.

- **MASTER, `adapters/kite/files.js`:** a 200 response whose body is not a usable list (JSON error, empty) is saved under its validity date and later blocks the real list with a CONFLICT line; a body that is not CSV aborts `kite:instruments` before NFO. A sidecar that exists is trusted without comparing its SHA-256 and date, and `readListDay` does not re-check a sidecar's exchange, file or 09:00 basis. A temporary file left by a crashed run can make a later run with the same pid fail with EEXIST.
- **MASTER, `adapters/kite/master.js` (needs a decision):** without Last-Modified, a weekend fetch before the month's first weekday (for example Sat 1 Aug, Sun 2 Aug or Sun 1 Nov 2026, 20:00 IST) is accepted as `retrieved-after-0900`, so last month's ticks could be dated into the new month. Proposed rule: refuse the fallback on or before the month's first weekday. Also `findFutureKey` does not run the mid-month tick check that `lookupOn` runs, and ticks are compared as prices (0.1 equals 0.10), which MASTER.md does not yet say.
- **MASTER, `adapters/kite/build-universe.js`:** a corrupt previous snapshot refuses every later run without naming the file; `--date` given twice takes the last value.
- **STORE, `adapters/storage/local-store.js`:** `beginRun` with a finished run's id takes a lock it cannot release (Supabase refuses it with `store_locked`); `storage:purge` cannot delete a local store with one unreadable file; `runs.json` is rewritten whole without a cross-process lock, so `bars:fetch` and `history` run at the same moment can lose a run row. Run the two jobs one after the other until this is fixed.
- **STORE, `adapters/storage/supabase-store.js` and `test/_support/fake-postgrest.js`:** a lease or finish time before the run's start, and a run id that is not a UUID, are refused differently by the two stores, and the fake does not enforce the database CHECKs.
- **STORE, `adapters/storage/purge.js` and `check.js`:** the usage hints lack a final period, so `Fix: Usage: …` runs into `See SPEC.md#…`.
- **HISTORY, `src/comparison.js`:** a revived result is not checked against its stored `rules`, its `asOf` may precede its `availableAt`, and its `excludedSessions` are not validated; each is only reachable by editing a stored row.
- **HISTORY, `src/comparison-definition.js`:** a definition named `hist-daily-1` with other thresholds is accepted (only `availableAt` is pinned), so its cache key could collide with the real rule's.
- **HISTORY, `src/bars.js`:** an excluded date is not checked against the series' `availableAt`.
- **LIVECORE, `src/session.js`:** `classifyDay` treats `closedDates: null` as an empty list instead of refusing it.
- **LIVECORE, `adapters/kite/live-map.js` (spec gap):** the phase of a book from an earlier IST date is computed with today's day status; age staleness hides it today. LIVERUN should pass `unknown` when the book's date is not today.
- **HISTORY, storage (optional):** `daily_bars.volume` in `001_init.sql` allows up to 2^53−1 while `makeDailyBarSeries` refuses more than 10^13 (`MAX_BAR_VOLUME`); the history job refuses such a stock per stock.
- **Tests, speed (optional):** `test/daily-bars-job.test.js` and `test/history-job.test.js` take about 10 s of CPU each, because every test backfills a fresh 3-year store and every stored bar is checked again on each read. Seeding one store per file and copying its folder for each test, or setting `MX_HISTORY_DAYS` to about 120 where the window does not matter, would shorten `npm test`.

## Probe review follow-ups (minor)

Items from the last probe review (2026-10-12). None changes a decision.

- **SPEC.md §11 and PROBE_1B.md:** attribute storage terms per broker: Kite's ban on databases and permanent copies is documented; Upstox's general terms forbid storing, and whether they cover API data is inferred; Dhan's forbid harvesting, commercial use and public display, and say nothing about storage.
- **Done 2026-10-13, SPEC.md §11 float rule:** the tolerance is capped at the smaller of 1% of a tick and 0.5 paise.
- **src/sources.js:** mark the remaining NSE limitation "current lists only" (sector lists) as reported, then regenerate DATA_CONTRACT.md. (Holidays "come as circulars" is marked reported.)
- **DATA_CONTRACT.md and PROBE_1B.md:** say the historical-order-data undertaking reportedly bars commercial and trading use and that which products it covers is unknown.
- **probe/map.js, CM rows:** gate the cash Instrument on LastPric only; report an off-grid computed close (ClsPric) as a note, not a blocker.
- **Done 2026-10-12, probe/map.js, masters:** a master fetched too early is covered by the Kite list validity rule.
- **probe/map.js, F&O units:** treat a zero count as no lot-size evidence, and print CONTRADICTS only for a non-multiple when the declared unit is shares.
- **probe/map.js, availability:** check each file's own time against its rows (bucket end, observedAt, publishedAt) before taking the later of it and the master time.
- **probe/map.js, deals:** warn when a row's deal date differs from `--published-on`, and say the publication lag is an upper bound.
- **Done 2026-10-12, probe/map.js, F&O fallback:** it stops on list-wide errors.
- **probe/load.js:** name unexpected columns for every file (summarised for the wide bhavcopy files), or document that only deal files get this.
- **probe/load.js:** print "(the latest availability time loaded)" only when something loaded.

## Runs-itself design — deferred by the 4 Dec 2026 eng review

- **Hosted showcase for friends and recruiters (D22).**
  - *What:* a hosted page that shows how Market X-Ray works — the architecture, the write-once seal chain, the coin comparison and the honest-scoreboard method — using synthetic or old, anonymised examples. No live buy or sell calls until the SEBI gate in the design.
  - *Why:* a link the owner can share to show engineering judgment, without the regulatory risk of sharing live calls.
  - *Pros:* shareable as soon as Phase 1 is real; no SEBI exposure.
  - *Cons:* a day or two of work that does not make the chain run.
  - *Context:* the Phase 2 page stays on 127.0.0.1; the existing Netlify demo is synthetic and is the starting point. Design: docs/designs/market-xray-runs-itself-edge-lab.md, R18.
  - *Effort:* human M, CC S. *Priority:* P2.
  - *Depends on:* Phase 1's success criterion passing.
- **Retire the iMessage notifier (D23).**
  - *What:* remove the iMessage reminder from adapters/kite/morning.js, or point it at adapters/notify.js.
  - *Why:* it never reached the phone (13 Oct); Telegram replaces it; two notify paths confuse the next change.
  - *Pros:* one notify path.
  - *Cons:* none once Phase 1 has passed; before that the laptop fallback (D16) may still use it.
  - *Context:* design R19; write a retirement card per /test-audit for its tests.
  - *Effort:* human S, CC S. *Priority:* P3.
  - *Depends on:* Phase 1's success criterion passing.
