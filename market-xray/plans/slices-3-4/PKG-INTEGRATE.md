# Package INTEGRATE: Apply shared edits, contract v2, wiring, docs and the full test run

Depends on: MASTER, STORE, HISTORY, JOBS, LIVECORE, LIVERUN, LIVEUI

## Files owned (write only these)
- market-xray/src/codes.js
- market-xray/src/text.js
- market-xray/src/index.js
- market-xray/src/sources.js
- market-xray/src/evidence.js
- market-xray/src/display.js
- market-xray/src/fixtures.js
- market-xray/ui/model.js
- market-xray/ui/render.js
- market-xray/ui/copy.js
- market-xray/ui/index.html
- market-xray/ui/styles.css
- market-xray/ui/main.js
- market-xray/ui/VERIFICATION.md
- market-xray/examples/print-fixtures.js
- market-xray/package.json
- .gitignore
- market-xray/SPEC.md
- market-xray/DATA_CONTRACT.md
- market-xray/STATUS.md
- market-xray/TODOS.md
- market-xray/README.md
- HANDOFF.md
- market-xray/test/contract-drift.test.js
- market-xray/test/sources.test.js
- market-xray/test/ui-static.test.js
- market-xray/test/records.test.js
- market-xray/test/state.test.js
- market-xray/test/display.test.js
- market-xray/test/ui-model.test.js
- market-xray/test/ui-fixtures.test.js
- market-xray/test/fixtures.test.js
- market-xray/test/demo.test.js
- market-xray/test/phase-records.test.js
- market-xray/test/history-wiring.test.js

## Spec
PURPOSE
After all seven packages are finished:
- apply every item of sharedEditsMerged exactly;
- bump the contract to version '2';
- wire history and session phases into evidence.js, display.js and ui/;
- update docs;
- write the integration tests;
- run the full suite.
Do not edit package-owned files. If a package file is wrong, report it as a defect against that package. Do not patch it.

STEPS
1. Apply SE-1 to SE-23 from sharedEditsMerged, in order.
2. Run, from market-xray/: npm test (three time zones).
   Acceptance:
   - 0 failures in every time zone;
   - '# skipped 0' in every time zone, so every feature-detected skip in the package tests is now active;
   - DRIFT-1 to DRIFT-12 pass;
   - PORT-2 passes for every new src file.
3. Run the static UI against fixtures: npm run demo prints Demo data history lines and never 'Live'.
4. Commit nothing unless the user asks; report counts per time zone in STATUS.md.

NEW AND CHANGED TESTS OWNED HERE

test/phase-records.test.js:
- SESS-7 crossed or locked books (690.00/689.95 and 690.00/690.00) throw crossed_book at field bids[0].price for phases continuous, post_close and closed. They are accepted for pre_open, closing_auction and unknown, and with no phase. A one-sided book is never crossed. 'lunch' -> bad_enum. The phase survives reviveRecord.
- SESS-8 statuses at exchange + 5 s:
  - continuous -> 'Live'
  - pre_open -> 'Live · pre-open auction'
  - closing_auction -> 'Live · closing auction'
  - post_close -> 'Live · post-close session'
  - unknown -> 'As of <time>'
  - closed at 17:32:44 read at 17:33 -> 'Market closed · as of 17:32:44'
  - closed 61 s old -> still 'Market closed · as of …'
  - synthetic closed -> 'Demo data · Market closed · as of …'
  - observed quote -> 'Live'

test/history-wiring.test.js:
- REC-32 RECORD_KINDS has 14 kinds; reviveRecord rebuilds every history kind; RECORD_FIELDS for the five kinds deep-equals HISTORY_RECORD_FIELDS.
- STATE-24 evidenceState of a HistoricalMatchSet:
  - unavailable before availableAt;
  - stale (reason stale) when latestFinalBarDate is later;
  - partial below_expected;
  - else historical with reason daily_comparison;
  - missing latestFinalBarDate -> ctx_required.
- STATE-25 evidenceState, evidenceParts and stateText throw not_display_kind for ComparisonResult, MatchFeatures, SessionCalendar, OutcomeSummary, DailyBarSeries, PriceVolumeEvent, ComparisonDefinition and EventOutcome.
- DISP-28 HistoricalMatchSet: label 'Past comparisons'; line 'Daily comparison · based on 08 Oct 2026 · <found line>'; statuses 'Demo data · Daily comparison · based on …', 'Stale · based on …' and 'Partial coverage · n/m sessions'.
- UI-53 demo detail Past comparisons:
  - HINDALCO full panel: status 'Demo data · Daily comparison · based on 08 Oct 2026', Last 5 and Last 10 tables and the baseline;
  - TATASTEEL: 3 rows;
  - HDFCBANK: 'Demo data · Partial coverage · …' and 'Insufficient comparable history · …';
  - ITC: 'No comparable episodes in the search window';
  - JSWSTEEL: 'Unavailable · baseline missing';
  - INFY: 'Past comparisons · Unavailable · not loaded for this stock' with the 'Demo data' chip.
- UI-54 buildDetail history validation:
  - an unregistered value -> unvalidated_record;
  - a Quote passed as history -> bad_enum;
  - another stock -> instrument_mismatch;
  - availableAt after asOf -> time_order;
  - observed history on a synthetic setup -> bad_enum;
  - observed history under a fixture registry -> bad_enum.
- UI-55 renderDetail renders the history body (table.history-table, details.history-more) with FakeDocument; the dialog close button still exists.
- UI-56 ui/model.js imports from './sections.js' and defines none of the moved function names (static token check).
- FIX-12 FIXTURE_POLICY.latestFinalBarDate is '2026-10-08', at or before latestSessionDate.
- DRIFT-12 history wiring:
  - every HISTORY_ERROR_CODES key is in ERROR_CODES with the same text;
  - HISTORY_REASON_CODES are a subset of REASON_CODES;
  - REASON_TEXT has HISTORY_REASON_TEXT for each;
  - SPEC.md §1 lists every test prefix used: MASTER, STORE, SECRET, FETCH, JOB, BARS, CAL, FEAT, EPIS, BOUND, OUT, HIST, SESS, TICK, LIVE, STREAM, SERVE.

Edits to existing tests: see SE-20.

## Tests
- npm test (TZ=UTC, America/New_York, America/St_Johns): all pass, 0 skipped
- test/phase-records.test.js: SESS-7, SESS-8
- test/history-wiring.test.js: REC-32, STATE-24, STATE-25, DISP-28, UI-53, UI-54, UI-55, UI-56, FIX-12, DRIFT-12
- test/records.test.js: REC-31 LiquiditySnapshot optional fields are ['sequence','sourceRef','sessionPhase'] and sessionPhase round-trips through recordToInput
- test/state.test.js: STATE-23 a closed-phase observed book is stale with reason market_closed even when fresh by age
- test/display.test.js: DISP-27 bookLiveStatus wording by phase, unknown-phase 'As of', and the market_closed stateText
- test/sources.test.js: SRC-1 edited; SRC-10 futures-quotes counts for InstrumentContext and connectionFor('futures') is strongest-of
- test/contract-drift.test.js: DRIFT-1 (eighteen types), DRIFT-2 and DRIFT-3 (slices 1 and 3) edited
- test/ui-static.test.js: UI-20, UI-22, UI-26 edited
- test/ui-model.test.js: UI-4 edited
- test/ui-fixtures.test.js: UI-32 edited
- test/fixtures.test.js: FIX-9 edited
- test/demo.test.js: DEMO-1 edited

## Shared edits this package needs (INTEGRATE applies them; do NOT apply)
Owns and applies all of sharedEditsMerged (SE-1 to SE-23).
