# CALL_LEDGER_SPEC.md draft: conflict inventory and resolutions

Draft checked: `market-xray/CALL_LEDGER_SPEC.md`, 388 lines, committed in d6f8f51 on 13 Oct 2026 and not reviewed. The check ran on 14 Oct 2026: a read-only line-by-line comparison against the code, SPEC.md and the user's decisions in TASK.md, made by a seven-reader map of the repository.

Resolutions refer to the design doc `docs/designs/slice5-call-ledger.md` (§ = its Recommended Approach sections).

**Disposition of the draft.** The draft is the source plan of the /autoplan review. It is revised in place, and its restore point is kept by autoplan. Each conflict below is resolved in the revised plan. Nothing in the draft is implemented.

| # | Draft (line) | Conflict | Resolution |
|---|---|---|---|
| 1 | 114 `nse-eq-<symbol>` | That is the Instrument id. The key is `NSE:EQ:<SYM>:EQ` (src/instrument.js:79-83), and the store enforces `^NSE:EQ:[A-Z0-9&-]{1,40}:EQ$` (rows.js:29). | Use `instrumentKey` (§2). |
| 2 | 292-295, 318 | The example exits on 2026-10-10, a Saturday. | The example is re-dated to real sessions (§9). |
| 3 | 94, 196, 197, 295 | The hold count contradicts itself: exit at `>= 5` but "held 4 sessions". The example counts calendar days. | The horizon is the close of the 5th session after the data day, counted on the bar calendar (§3). |
| 4 | 314, TASK.md:13 | The user's example is an opposite call. The draft makes it a horizon exit plus a variant. | The opposite call is a first-class exit, and the main example (§3, §9). |
| 5 | 209-210, 301-302 | `notional × return` (₹4,000) and floor-share math (₹3,976) are called equivalent but differ. | P&L = notional × exact return, with no share rounding, so ₹4,000.00 (§3). |
| 6 | 140, 206-209 | Float formula `round((X/E-1)*1e6)` against the PRICE rule. It disagrees with `ratioPpm` (12 vs 13 ppm for 200→200.0025) and rounds asymmetrically for long and short. | `ratioPpm` exact, rounded half away from zero; selling is negated (§3). |
| 7 | 139, 149-152 | Signed P&L is stored as decimal text, but `Price` and `price_text` are positive only. | A new signed integer-paise type (§3). |
| 8 | 319 | `₹1,003,976` uses Western grouping. | Indian grouping: ₹10,03,976 (§5). |
| 9 | 184, 189 | The flat band `<= 2500` treats the edge as flat, while history treats it as a move. "Correct means made money" contradicts the band. | History's `moveOf` boundary: at least 2,500 ppm is a move (§3, premise 7). |
| 10 | 13, 95, 262-263 | Entry at the seal day's close, while sealing happens after the close or from day-D final data: look-ahead. | Entry at the first auction after the seal, with the session derived from the seal (§2, §3). |
| 11 | 103, 115, 139-140 | "Selling" as a 5-session cash short, which Indian retail can't hold. | A paper short on the equity close, labelled, costed with a futures-short proxy (premise 6). |
| 12 | 101, 98 | `maxConcurrent` 10 against 5+5 calls a day held 5 sessions (up to 50 open). The cap is never applied, which would skip calls. | No cap. The book is a fixed ₹50,00,000 accounting denominator, with capital in use and over-book shown (§3). |
| 13 | 150, 159, 215-221 | Realised-only equity reads 0% for days and ignores open P&L, against "if every call were followed". | Mark-to-market at each final close; realised and open shown separately (§3). |
| 14 | 111, 253, 262 | Same-symbol, same-side overlap is undefined, so repeat calls stack positions. | A repeat doesn't open a new position or extend the horizon (§3). |
| 15 | 262-265, 335 | The opposite call both closes and opens without a stated rule; `oppositeCall` takes no side. | An event-ordered walk: exits before entries at each auction, with exit precedence (§3). |
| 16 | 13, 267, 134 | The missing-bar policy contradicts itself ("void after N misses", N undefined). The horizon check runs before the missing-bar check. | No voids: an unavailable exit retries, stays open and is labelled (§3). |
| 17 | 77 | "Purge deletes the call tables with the rest": purge removes only named tables. | Purge lists are extended in migration 002 (§4). |
| 18 | 75, 161 | Migration 002 breaks `ready()` (exact `001`) and STORE-14. | The SQL and code ship in lockstep, STORE-14 is extended, and the local VERSION gets an upgrade path (§4). |
| 19 | 161-168, 131, 253 | "Append-only" tables with mutable status and upserts. | Write-once seals and settlements; open positions are derived, not stored (§3, §4). |
| 20 | 131 | `pending_mark` status is never used. | Dropped. The lifecycle is derived by settlement (§3). |
| 21 | 80, 122 | Provenance `manual` is outside {synthetic, observed}. | Dropped. Seals are observed; fixtures are synthetic and show Demo data. |
| 22 | 80 | A fixture or operator-JSON interim shortlist, while TASK.md:27 says no interim stopgap. | Dropped. Calls come only from the slice 5 scan (§2). |
| 23 | 13, 104, 224 | Costs are "none", while the user wants results before and after estimated costs. | `costs-in-1` is a versioned cost table in integer paise (§3). |
| 24 | 353, 75, 74 | UI as a panel or a separate `ui/calls.html`, while the user wants a front-page tab. The main page has CSP `connect-src 'none'`. | `ui/board.html` front page served by `npm run board`, with a Setups / Calls tab bar and three sheets (§5). |
| 25 | 28, 236, 239 | "Existing morning/EOD job" and "unchanged bars:fetch": no EOD job exists, and the morning job runs only instruments and universe. | The morning chain is extended explicitly; automation stops at the Kite login (§6, premise 8). |
| 26 | 250 | `sealCutoff` with "operator override". | No override. The deadline is the 15:15 closing auction; a missed seal is a recorded outcome (§2). |
| 27 | 330, 342 | `settleDay` and `closePosition` take no `asOf` (TIME rule). | Every function takes `asOf` (§3). |
| 28 | 120, 172 | Storing a `primaryLevel` that may be a book level breaks STORE ("never depth"). | Setups snapshot only bar-derived ChartZone and VolumeContext records (§2). |
| 29 | 111 | Call id `call-<date>-<side>-<symbol>-<rule>` can't be parsed: symbols and rule ids contain `-`. | Ids joined with `:` through `keyPart` (§2). |
| 30 | 138 | `shares` has three incompatible definitions. | No share count: exposure is notional, and QTY is not used for paper exposure (§3). |
| 31 | 97-98, 226 | Sizing wording is ambiguous: current vs initial equity; notional called "risk". | A fixed ₹1,00,000 notional per call; the book is an accounting denominator (§3). |
| 32 | 242, 363 | A "restatement row" that doesn't exist. | Settlement rows freeze bar revisions; later restatements are reported, never applied silently (§3). |
| 33 | 224, 319, 355 | Three different labels, and no Demo data on the synthetic example. | One notice, `Paper record · private · …`; fixtures show Demo data (§5). |
| 34 | 372 | "[x] Update teardown block": the file named is outside this repository; Archive A is unchanged. | Archive A gets a minimal update in this repository (§8). |
| 35 | 5 | Build basis "eafe660 lineage": stale. | The basis is `market-xray@0.1.0`, contract 2, main at c14f4f1 or later (§8). |
| 36 | whole draft | The user's decisions are missing: private, forward-only, never back-filled, sealed before outcomes, not shared (SEBI), and the scope change against "no profitability score". | Recorded as premises 4, 8 and 9 and the 13-14 Oct user decisions. |
| 37 | 12 | The data source names a ScanSnapshot planned from intraday bars and depth, which are not connected or stored. | The scan runs on final daily bars only (premise 1, §1). |
| 38 | 148 | The EquitySnapshot date is "the day whose EOD job completed", which mixes the run date with the session date. | Sheets are keyed by session date; settlement records its own run time (§3). |
| 39 | whole draft | Kite access ends 12 Nov 2026, which the draft never mentions. | Stated in the constraints; positions stay open while no bars arrive (§6). |
