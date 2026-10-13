# Build common context

Repository: /Users/suvrajeet/Documents/New project/Market-X-Ray-Fresh-Session-Handoff (product in market-xray/). Plan of record: the merged design below plus the lead amendments.

## Lead amendments (these override the plan)

- A1 (amends D17): the region gate is a WARNING, never a refusal. `npm run storage:ack` records the region the user types (or '-' for unknown). The Supabase store and `storage:check` report `region_not_india` as a warning line when the recorded region is not ap-south-1 or is unknown, and still work. The user explicitly chose Supabase; the licence-region point is reported, not verified.
- A2: the user has ALREADY saved ~/.config/market-xray/supabase.env (mode 600) with SUPABASE_URL=https://zvxgvakamywpuqpwxjij.supabase.co, SUPABASE_SECRET_KEY (new sb_secret_ key, 41 chars) and SUPABASE_PUBLISHABLE_KEY (sb_publishable_, 46 chars). Code must read exactly these names. Never print, log or write these values anywhere else.
- A3: NO NETWORK in implementation or tests: do not call the Kite API, Supabase or any other host, and do not start long-running servers except inside tests on 127.0.0.1 with an ephemeral port that you close. The lead runs every real check afterwards.
- A4: Do not commit, push, or run git commands that change the repository state (no git add, commit, stash, checkout, reset). `git status` and `git diff` are fine.
- A5: Write ONLY the files listed in your package's filesOwned. If you believe another file must change, list it in your final report under "Needed edits outside my files" with exact content; do not make the edit.
- A6: You may import from (a) files that already exist in the repository and (b) files owned by the packages in your dependsOn (they are finished before you start). Do not import files owned by packages that are not in your dependsOn; if a test needs a helper owned by such a package, write the minimal equivalent inside your own test file.
- A7: Real data for reading only: market-xray/data/kite/instruments-NSE-2026-10-12.csv, instruments-NFO-2026-10-12.csv (gitignored, never copy rows into the repo) and the samples at /private/tmp/claude-501/-Users-suvrajeet-Documents-New-project/d91651e2-2eab-47c9-a2e5-5d50abb9d20f/scratchpad/kite-samples/hindalco-samples.json.
- A8: Keep the repository's conventions: plain ES modules, no dependencies, Node 22, JSDoc where the surrounding code uses it, user-visible wording in text modules, test names prefixed with the rule id the plan assigns, `TZ=UTC node --test test/<file>.test.js` from market-xray/ to run one file (also run your date- or time-sensitive files under TZ=America/New_York and TZ=America/St_Johns).


## Overview
One build that finishes four designs: (1) MASTER: Kite instrument lists become the dated instrument master. Ticks follow the month rule. The product gets a sealed daily F&O-stock universe of 213 stocks, and the probe moves onto the Kite lists. (2) STORE: private storage in schema market_xray on Supabase project zvxgvakamywpuqpwxjij, reached through PostgREST with the locally saved secret key. A local file store has the same contract and serves as fallback and test double. It comes with the migration, secret prompt, Kite-terms acknowledgement, security check and purge. (3) HISTORY: the slice 3 same-stock engine in src/, adding five records (contract version 2), demo history and a history renderer. (4) JOBS: npm run bars:fetch (final Kite day candles only, close-checked against /quote/ohlc, versioned and resumable) and npm run history (cached ComparisonResults). (5) LIVECORE: session phases with an observed-trading day status, the WebSocket binary parser and the record mappers. (6) LIVERUN: live store, stream, REST client, a 127.0.0.1 server and npm run live, including real history read from the store. (7) LIVEUI: ui/sections.js extracted from the slice 2 detail, plus the ui/live.html lookup. (8) INTEGRATE: shared files, contract v2 wiring, docs and the full test run. Packages run in parallel. Any test that needs a shared edit skips (feature-detected) or accepts a pending error code until INTEGRATE lands, and INTEGRATE must reach a full npm test with 0 skipped. Nothing is deployed or purchased, no orders are placed, and keys never enter the repository or chat.

## Decisions

- **D01** Eight packages: MASTER, STORE, HISTORY, JOBS, LIVECORE, LIVERUN, LIVEUI, INTEGRATE. display.js, time.js and all tests that several packages would touch are assigned to one owner each: time.js to LIVECORE; display.js and the existing shared tests to INTEGRATE. _Why:_ filesOwned must be disjoint, and the four designs overlapped on universe.js, the BARS/STORE/UI-39 prefixes and the migrations.
- **D02** Packages code against the post-integration contract. A test that needs a shared edit uses `{ skip: <feature check> }`, for example skip unless RECORD_FIELDS.LiquiditySnapshot.optional includes 'sessionPhase'. A test that expects a new ContractError code uses an expectContractCode helper: it accepts the TypeError 'Unknown error code X' only while X is missing from ERROR_CODES. INTEGRATE's acceptance is npm test with 0 skipped in all three time zones. _Why:_ ContractError refuses unknown codes and shared files change only at integration. Without this, packages could not test in isolation.
- **D03** New codes and wording live in new modules where possible: src/history-codes.js holds error codes, reason codes and record field lists, and imports nothing. src/history-reasons.js holds reason wording and imports nothing. src/history-text.js holds all other history wording. codes.js and text.js import and spread the first two, so there is one source and no import cycle. _Why:_ Satisfies the 'own new module' rule and keeps a single source for each string.
- **D04** The brief's claim that the day-candle close is the official close is not adopted. A candle for session D is stored only when retrieved at or after 08:00 IST on D+1. On each run, the latest stored close is compared with the previous close from Kite /quote/ohlc and marked matches, differs or unchecked. differs bars are gaps in history. _Why:_ All four designs and two critics found that the 20:21 IST candle (886, 2,319,220 shares) missed the auction and post-close trades (quote 882.5, 2,605,830). Storage critic 1 and History critic 1 were accepted and merged.
- **D05** Month tick rule kept (Master critic 1 accepted): a list's tick covers its calendar month and never crosses a month boundary. There is no bridging. A mid-month tick change is refused for that stock only (it goes to refused, not into a global failure). _Why:_ HINDALCO's tick changed only on the first trading day of a month, and strict list dates would make records before 12 Oct unbuildable.
- **D06** Universe: an exact join between equity and stock-future names. There is no include option (Master critic 3). NIFTYFPI is treated as an index (critic 12). Unknown segment/type pairs, zero kept rows, an empty universe and a change of more than 10% without --accept-change are refused (critic 2). A future's tradingsymbol must equal name+YY+MON+FUT (critic 8). _Why:_ Prevents silent empty universes and mislabelled series.
- **D07** The universe content hash covers date, rule, config, list SHA-256s, counts, excluded, rejected and members, and excludes retrieval metadata. Writes return written, unchanged or metadata-updated. A legacy sidecar keeps the mtime as its earliest retrieval (Master critic 5). _Why:_ A rebuild from identical bytes must not conflict.
- **D08** List validity comes from Last-Modified. Without it, the list is valid only if fetched at or after 09:00 IST and not on a month's first weekday. A legacy file's mtime must fall on its name date at or after 09:00 (Master critic 6). TODOS item 55 is kept as satisfied. _Why:_ An early fetch could stamp last month's ticks on a new month.
- **D09** assertUniverseFor(universe, asOf) guards every token and Instrument helper. A back-dated schedule records the month-rule basis in sourceRef.file (Master critic 7). _Why:_ tickSizeOn is open-ended after its last entry.
- **D10** Subscription tokens and quote keys live in LIVERUN. tickHistory and bridging are dropped (Master critic 9, adapted: the helpers were moved, not deleted, because slice 4 is part of this build). _Why:_ Keeps the universe module small.
- **D11** probe/csv.js moved to adapters/csv.js and re-exported from probe/csv.js (Master critic 11). _Why:_ Product adapters must not import probe code.
- **D12** One migration, storage/migrations/001_init.sql, in schema market_xray with 7 tables and 2 functions. Universe snapshots are stored as one row per date (Master critic 4). The history design's db/migrations/0001_history.sql, its public mx_ tables, the storage design's Option B and SUPABASE_SCHEMA are dropped (Storage critic 7). _Why:_ A single source of truth, and custom schemas are not affected by Supabase changelog 45329.
- **D13** Prices are stored as a text domain market_xray.price_text (up to 8 decimals) instead of numeric(14,2). _Why:_ Restated adjusted prices may carry more than 2 decimals, and text needs no ::text casts.
- **D14** Float rule for daily bars: decimalFromFloat keeps the shortest round-trip text of the float, with at most 8 decimals, and never rounds (History critic 11). The storage design's 0.01-paise rounding rule is rejected. Quotes and depth keep the tick-grid rule with tolerance min(1% of a tick, 0.5 paise). SPEC §11 states one rule per source type (Storage critic 8, with its BARS-16 premise adapted). _Why:_ The two designs gave contradictory float rules.
- **D15** A bar series is replaced by writing a new series_version, switching the bar_series pointer, then deleting older versions. Readers verify the fingerprint. Pages are counted by rows actually received. Only the exact project host is accepted, and service_role is granted explicitly (History critic 5). _Why:_ Chunked upserts are not atomic.
- **D16** Provenance columns on stored rows. No automatic store choice (--store or MX_STORE is required). NODE_TEST_CONTEXT guards apply to config folders and the Supabase store. Tests import test/_support/no-network.js (Storage critic 2). _Why:_ Synthetic test data must never reach the real project.
- **D17** npm run storage:ack works only in a TTY. The user types a phrase, the file records the date plus the SHA-8 of the caveat text, and the region is recorded. The Supabase store requires an Indian region (ap-south-1); otherwise use --store local (Storage critics 4 and 5). _Why:_ An agent must not acknowledge on the user's behalf, and Kite's licence is reportedly limited to India and to no third parties.
- **D18** Reuse the secret key already saved in ~/.config/market-xray/supabase.env (mode 600). npm run secret:set -- supabase is kept for rotation only. The publishable key is never used for data and is used only by the optional anon probe in storage:check (Storage critics 7 and 10). _Why:_ A second service_role key would be needless exposure.
- **D19** market_xray.security_report() runs in SQL, and storage:check fails if any table has RLS off, any policy, any anon or authenticated privilege, or anon schema usage (Storage critic 11). _Why:_ A hand check once is not enough.
- **D20** In beginRun, a 23505 that turns out to be our own run_id continues instead of failing. A Kite 403 is mapped by error_type: TokenException becomes kite_session, anything else kite_permission (Storage critic 9). _Why:_ Retries and subscription lapses must not be misreported.
- **D21** Rejected Storage critic 6 (a hand-filled special_sessions table, and refusing horizons that cross undeclared sessions). Short sessions are detected from universe volume (CAL), and the TODO is corrected with the observed dates. _Why:_ The critic's own examples (0.06–0.12×) fall under CAL's 0.40× universe rule, and a hand-filled table would need user work outside the allowed actions.
- **D22** Kept computed_results in migration 001, partly rejecting Storage critic 10. It is keyed by instrument, rule_version and result_kind, and carries series and calendar fingerprints. _Why:_ The history engine is part of this build, so the cache shape is known.
- **D23** Bars that are not yet final never enter a series or a store. availableAt floors: a DailyBarSeries is available from its last bar's date+1 at 08:00 IST, a PriceVolumeEvent from its session date+1 at 08:00, and an EventOutcome from its last horizon date+1 at 08:00 (History critic 1). _Why:_ Otherwise a constructor would reject a bar at market hours, and incomplete copies would be kept.
- **D24** compareHistory and measureOutcomes throw time_order when definition.availableAt is later than asOf, and ComparisonResult.availableAt is the later of the series and the definition. The demo uses FIXTURE_COMPARISON (fixture-hist-0, 2026-10-09T08:00+05:30). RULE_VERSIONS is append-only. BOUND is reworded and BOUND-3 becomes a property test (History critic 2 a, b, d, e). matchEpisodes is not gated: it counts episodes and never sees outcomes. _Why:_ Makes the rule freeze enforceable while still allowing counts-only checks before it.
- **D25** Rejected History critic 2c, which kept the rule in draft until the user decides. Instead the freeze instant is set in code to 2026-10-13T00:00:00+05:30, so tonight's runs are counts-only automatically, and any later change needs a new appended rule version. _Why:_ Draft gating would leave real history empty behind a user decision, and this plan may not add user actions. Freezing before any outcome is computed meets the fundamentals.
- **D26** evidenceState, evidenceParts and stateText use an allow-list of display kinds (History critic 3). _Why:_ ComparisonResult, MatchFeatures, SessionCalendar and OutcomeSummary would otherwise read as current.
- **D27** The calendar fingerprint is part of events, match sets, outcomes, results and the cache key. Episode ids include the reference date. EventOutcome has no matchSetId (History critic 4). _Why:_ Another stock's revision can change the calendar.
- **D28** The Searched line uses the first and last sessions that have features, reported as n of m sessions with data. A match set gets a partial state 'Partial coverage · n/m sessions' (History critic 6). _Why:_ The line must not overstate coverage.
- **D29** The baseline spans from the oldest displayed Last-10 episode to the reference and needs at least 20 matured episodes. Trend is shown on every example and in the rule line 'Prior trend shown, not matched' (History critic 7). _Why:_ Fundamentals §6 asks for the baseline to preserve the period.
- **D30** Wording: every rupee amount says 'adjusted close'. Ratios are shown in hundredths ('2.80×'). The reference reads 'Full-session volume 2.80× the 20-session median'. The percent example is fixed (History critic 8). _Why:_ Thresholds must be stated at displayed precision, and intraday volume wording is not reused.
- **D31** New optional policy key latestFinalBarDate, which must be at or before latestSessionDate and the date of asOf. The HistoricalMatchSet stale rule uses it (History critic 9). _Why:_ latestSessionDate already drives VolumeContext staleness.
- **D32** 'Verified' means a real response was fetched on the account and its documented fields were checked, with the date. Only the Kite instrument list (12 Oct 2026) is verified. Daily bars, quotes and depth stay unverified until their checks pass. Forum-sourced facts are marked reported (History critic 10, Master critic 10, Storage critic 3). SRC-1 names the single exception. _Why:_ Avoids SRC-1 breakage and overclaiming.
- **D33** Rejected History critic 12's hand-check gate on --universe. Accepted its single-series rule: suspected short sessions are flagged but not excluded. _Why:_ The gate needs a manual bhavcopy download, which is outside the allowed user actions. Universe bars are needed for the calendar anyway, and results stay labelled 'proposed, not validated'.
- **D34** Session phases use an observed-trading day status instead of a shipped 2026 holiday file (Live critic 1, adapted). A day is a session when at least half the watched stocks traded that IST date. A weekday without such trades is unknown. A weekend with trades (Muhurat) is a special session and also unknown. Unknown reads 'As of <time>', never Live or Market closed, and follows the no-phase crossing rule. _Why:_ No verified 2026 holiday list exists. This meets the critic's aims (no false Live on holidays, no crossed_book refusal on Muhurat) without unverifiable data.
- **D35** Closing-auction-session (CAS) volume buckets are removed from this build. The TIME rule is reworded and a slice 3 TODO is added on full-session availability (Live critic 2). _Why:_ Unconfirmed, and nothing produces them.
- **D36** A book in phase 'closed' is stale with reason market_closed, reading 'Market closed · as of <time>'. Observed snapshots must carry a phase (no_session_phase). STATUS.marketClosed is not added (Live critic 3). _Why:_ A leftover after-hours book must not count as current anywhere.
- **D37** In pre_open or closing_auction, a new Quote is built only when lastTradeTime advances. A price change without a new trade is counted as indicative_price_ignored (Live critic 4). _Why:_ An indicative price is not an executed price.
- **D38** Live loads lists of the current and the previous month (Live critic 5, via the month rule). _Why:_ A quote last traded in the previous month must validate.
- **D39** The live lookup reuses the slice 2 section builders through ui/sections.js, and model.js imports them (Live critic 6). UI-42 proves the outputs are identical. _Why:_ No forked detail code.
- **D40** Every Live status has a sibling 'Not updated since <time>' that CSS reveals after 3 s, with no timers (Live critic 7). _Why:_ A stalled feed must not keep reading Live.
- **D41** /api/* requires Sec-Fetch-Site to be absent, same-origin or none. WebSocket binaryType is 'arraybuffer'. A test covers the 06:00 expiry (Live critic 8). _Why:_ Closes event-stream slot exhaustion and Blob frames.
- **D42** Supabase guidance is rewritten. Live reads lists through MASTER's files.js, not a separate local-files module (Live critic 9, adapted). _Why:_ One reader for lists.
- **D43** paiseToPrice returns {minor: paise, scale: 2}. Build cycles are round-robin (Live critic 10). _Why:_ Fixes a self-contradiction and starvation.
- **D44** Real history reaches the live lookup: the server reads the cached ComparisonResult from the store through an injected provider, and the page revives it and renders it with the same history renderer as the demo detail. _Why:_ Decision 4 says live and history plug into the screen honestly. Without this, real history would print only in the terminal.
- **D45** Futures context comes from REST NFO quotes every 60 s, in declared underlying shares that must be whole lots. New source id futures-quotes. _Why:_ Real samples: every volume and open interest value is a multiple of the 700-share lot.
- **D46** Retention: universe snapshots older than 1,096 days and runs older than 90 days are pruned. Bars are trimmed to 1,096 days only during a reconcile, by writing a new version. _Why:_ Minimal storage without breaking fingerprints.

## Contract changes
Contract version goes from '1' to '2' (CONTRACT_VERSION, and the matching lines in SPEC.md, DATA_CONTRACT.md and STATUS.md).

New record kinds, all implemented in slice 3, with fields from src/history-codes.js:
- DailyBarSeries: required id, instrument, interval, priceBasis, bars, availableAt, sourceId, provenance; optional adjustmentNote, excluded, sourceRef.
- PriceVolumeEvent: required id, instrument, sessionDate, sessionIndex, seriesFingerprint, calendarFingerprint, ruleVersion, observation, features, availableAt, sourceId, provenance; optional sourceRef.
- ComparisonDefinition: required id, ruleVersion, status, priceBasis, flatBandPpm, volume, move, trend, episodes, horizons, selection, searchWindow, baseline, availableAt; optional note.
- HistoricalMatchSet: required id, instrument, cohort, ruleVersion, seriesFingerprint, calendarFingerprint, criteria, reference, searchWindow, episodes, counts, selected, asOf, availableAt, sourceId, provenance; optional sourceRef.
- EventOutcome: required id, instrument, episodeId, seriesFingerprint, calendarFingerprint, priceBasis, flatBandPpm, reference, horizons, availableAt, sourceId, provenance; optional sourceRef.

RECORD_KINDS gains these five. MISSING_KINDS gains HistoricalMatchSet. Display kinds are now an allow-list: Quote, ChartZone, LiquiditySnapshot, InstitutionalActivity, VolumeContext, VolumeProfile, InstrumentContext, HistoricalMatchSet, Unavailable.

LiquiditySnapshot gains the optional field sessionPhase, one of pre_open, continuous, closing_auction, post_close, closed or unknown.
- A crossed or locked book throws crossed_book unless the phase is pre_open, closing_auction or unknown, or no phase is given.
- A book in phase closed is stale with reason market_closed.

New policy key latestFinalBarDate (optional). It must not be later than latestSessionDate or the date of asOf. It is required to judge a HistoricalMatchSet.

New error codes: snapshot_date, duplicate_key, crossed_book, float_price, bar_invalid, feature_invalid, episode_invalid, selection_invalid, outcome_invalid, series_mismatch.

New reason codes: failed_validation, market_closed, missing_session, short_session, prior_close_missing, volatility_history, zero_volatility, daily_comparison, insufficient_history, no_comparable_episodes, bars_refused.

Sources:
- New source futures-quotes. KIND_SOURCES becomes lists. InstrumentContext is answered by futures-eod and futures-quotes.
- Daily bars and the four history kinds are answered by daily-bars.
- The Kite instrument list becomes verified. The descriptions of daily-bars, instrument-master, trading-calendar and corporate-actions are rewritten.

Public API: every new name exported from src/index.js gets a SPEC §2 row:
- formatIstInstant
- session.js names
- bars, calendar, definition, features, matcher, outcomes, history-state, comparison and comparison-display names
- FEATURE_REASON_CODES and COMPARISON_REASON_CODES

Display wording:
- Live appears only for a continuous-phase book.
- 'Live · <phase>' is used for pre_open, closing_auction and post_close.
- 'As of <time>' is used for unknown.
- 'Market closed · as of <time>' marks a stale closed book.
- 'Daily comparison · based on <date>', 'Stale · based on <date>' and 'Partial coverage · n/m sessions' are used for history.

Not changed: required fields of the nine slice 1 kinds, volume bucket semantics, and fixtures apart from FIXTURE_POLICY gaining latestFinalBarDate '2026-10-08'.

## Verification plan (run by the lead later)
TONIGHT, 12 Oct after hours. Read-only and real; the Kite session lasts until 06:00 IST.
1. npm test in all three time zones: 0 failures, 0 skipped.
2. npm run kite:instruments: fetches both lists.
   - Record whether the authenticated GET carries Last-Modified.
   - The 12 Oct files should read meta-added (same SHA-256, mtime 20:15 IST kept as earliest retrieval) or unchanged.
3. npm run kite:universe. Expect:
   - 213 stocks;
   - 219 futures underlyings;
   - 6 index futures excluded (incl. NIFTYFPI);
   - 0 rejected rows;
   - near month 27 Oct for 213;
   - IEX and IREDA with 2 contracts, BAJAJHLDNG with 1;
   - 213 WebSocket tokens and 426 quote keys.
4. node probe/load.js --kite-dir data/kite …: only if bhavcopy files are already on disk; otherwise skip.
5. npm run live -- --once --symbols HINDALCO,M&M. Expect:
   - REST mapping of 426 keys;
   - books in phase closed read 'Market closed · as of 17:32:44'-style statuses;
   - every futures volume and OI a whole number of lots;
   - clock skew under 2 s;
   - exclusions listed by code.
6. npm run live -- --no-stream, then open http://127.0.0.1:4175/ui/live.html. Check:
   - CSP and same-origin network only (DevTools);
   - Market closed or Stale statuses;
   - the stale-hint.
7. npm run live (stream on):
   - WebSocket handshake and heartbeat interval (must stay under 5 s);
   - whether a snapshot arrives on subscribe after hours;
   - toggle Wi-Fi to watch backoff and resubscription.

Storage, local only, possible tonight:
- npm run storage:ack (user, region '-').
- npm run bars:fetch -- --store local --dry-run --symbols HINDALCO: plans a backfill from 2023-10-12 to 2026-10-09; the 12 Oct candle is not final.
- npm run bars:fetch -- --store local: about 213 requests, about 75–100 s. Then:
  - 09 Oct close_check 'matches' (ohlc.close 900.35);
  - a rerun makes 0 requests and 0 writes.
- npm run history -- --store local --universe: before 13 Oct 00:00 IST, counts only.
  - Note the matched and baseline counts for HINDALCO.
  - Note the window counts with --window-years 1 and 2.
- After 00:00 IST: npm run history -- --store local --universe computes results. --show HINDALCO prints the panel.

NEEDS SUPABASE ACCESS (after the user's dashboard steps):
- npm run storage:check. Expect:
  - migration 001;
  - security report clean (RLS on 7/7, 0 policies, no anon or authenticated privileges or schema usage);
  - region ap-south-1;
  - anon blocked when the publishable key is present.
- npm run bars:fetch -- --store supabase. Expect:
  - about 158k rows;
  - storage_sizes about 41–45 MB for daily_bars.
- A rerun is idempotent.
- npm run history -- --store supabase --universe after the freeze.
- npm run live -- --store supabase: the lookup shows 'Past comparisons' from the store.
- In the SQL editor: select relname, relrowsecurity from pg_class where relnamespace = 'market_xray'::regnamespace and relkind = 'r' shows all true.

13 OCT MORNING, after 09:00 IST:
- kite:login.
- kite:instruments: validity of the 13 Oct lists (Last-Modified basis).
- kite:universe: changes vs 12 Oct; equity tokens should persist.
- bars:fetch: appends 12 Oct, then the close check.
  - 882.5 against a candle of 882.5 -> matches (Kite finalised overnight).
  - A candle of 886 -> differs (12 Oct excluded from history).
  - ohlc.close equal to 900.35 -> unchecked.
  This decides the official-close question.

MARKET HOURS, 13 Oct:
- 09:00–09:15:
  - pre-open books cross (accepted);
  - any priceless_level;
  - indicative_price_ignored counts;
  - dayStatus turns to session after the pre-open match.
- 09:15–15:15:
  - crossed rate 0;
  - exchange_after_receive rate and receive-minus-exchange distribution (truncate vs round);
  - packets per second and maximum build time against the 50 ms budget;
  - off-grid prices.
- 15:15–15:35: CAS depth contents; auction trade timing; REST indicative_close_price observed but not loaded.
- 15:35–15:50: no trades.
- 15:50–16:00: post-close trades.
- Futures until 15:40.
- uint32: IDEA and YESBANK volumes, socket vs REST.
- Live statuses by phase in the lookup.

CALENDAR EVENTS:
- 28 Oct list after the 27 Oct expiry: OCT contracts gone, near month NOV, no reused token.
- 2 Nov: first month-start tick changes (month-rule path).
- Sunday 8 Nov Muhurat: dayStatus session on a weekend, phase unknown, never Market closed or crossed_book.

## Risks
- Kite terms: storing candles is a database of Kite content. That content is reportedly licensed for use in India only and may not pass to third parties. Storage is minimal, private, acknowledged and deletable, but Zerodha's written permission is not held. The Kite subscription ends 12 Nov 2026, after which bars cannot be refetched or reconciled.
- Official close: if Kite never finalises the evening candle to include the auction, every post–3 Aug bar for F&O stocks reads 'differs' and history thins out. The 13 Oct check decides this.
- Session phase timings (CAS, post-close, F&O pre-open) are reported, not read from NSE. Day status depends on observed trades, so 09:00–09:08 and weekday holidays read 'As of' rather than Live.
- Exchange-time rounding: if Kite rounds whole seconds up, many books will be rejected as exchange_after_receive. If the rate exceeds 1%, a SPEC decision is needed; times are never adjusted.
- Parallel build: package tests rely on feature-detected skips and pending-code acceptance until INTEGRATE lands. Any skip left after integration hides an untested path; acceptance requires 0 skipped.
- The ui/sections.js extraction must stay byte-identical. UI-42 guards it, but the model.js rewiring touches the most-tested UI code.
- The universe join assumes a future's name equals its underlying's NSE tradingsymbol (true for 213 of 213, but undocumented). Index-name maintenance is needed.
- A 2-year search window fills Last 10 for only about 1 in 15 high-volume days; most panels will show fewer than 10, honestly labelled.
- The project secret key bypasses RLS across every schema in the project, so the project should hold nothing else.
- The free plan pauses after a week of inactivity, has no backups and turns read-only above 500 MB. Usage is estimated at about 65 MB.
- Muhurat (8 Nov) and other weekend sessions are not modelled. They read 'unknown'.
- Kite reportedly restates history for splits on weekends. Restatement detection is heuristic, and pre-existing adjustments in a backfill cannot be detected.
