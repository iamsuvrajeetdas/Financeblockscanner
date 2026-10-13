# Package JOBS: Daily-bar fetch (npm run bars:fetch) and history job (npm run history)

Depends on: MASTER, STORE, HISTORY

## Files owned (write only these)
- market-xray/adapters/kite/candles.js
- market-xray/adapters/kite/daily-bars.js
- market-xray/jobs/history.js
- market-xray/test/kite-candles.test.js
- market-xray/test/daily-bars-job.test.js
- market-xray/test/history-job.test.js
- market-xray/test/_support/fake-kite.js

## Spec
PURPOSE
Node jobs that glue Kite, the universe (MASTER), the store (STORE) and the engine (HISTORY) together. They are read-only towards Kite. Code against the APIs as specified in those packages. Edit only filesOwned.

RUN TESTS (from market-xray/)
TZ=UTC node --test test/kite-candles.test.js test/daily-bars-job.test.js test/history-job.test.js
Repeat in the other two time zones. Every file imports './_support/no-network.js' first.

IMPORTS
- From MASTER: readUniverseSnapshot, latestUniverseDate, UNIVERSE_DIR (files.js); memberInstrumentKey, universeEquityInstrument (universe.js); loadConfig, sessionFile (config.js).
- From adapters/kite/session.js: loadSession and kiteGet.
- From STORE: openHistoryStore (store.js); readStorageAck (ack.js); AdapterError (errors.js).
- From HISTORY, imported directly from src modules: decimalFromFloat, MAX_BAR_SCALE, barRowsFingerprint, makeDailyBarSeries, barFinalAt (bars.js); buildSessionCalendar, latestBarSession (calendar.js); PROPOSED_COMPARISON (comparison-definition.js); compareHistory, countComparable, historyCacheKey, comparisonUnavailable, HISTORY_ENGINE_VERSION (comparison.js); comparisonView (comparison-display.js).
- From src/time.js and src/price.js: istDate, istInstant, istParts, parseInstant, comparePrice and toPrice.

1. adapters/kite/candles.js
Constants:
- KITE_HIST_LIMITS = {minIntervalMs:340, dayChunkDays:1800, maxAttempts:4, backoffMs:[1000,2000,4000]}
- QUOTE_OHLC_LIMITS = {maxKeys:1000, minIntervalMs:1100}
historicalDayPath(token, from, to) -> '/instruments/historical/<token>/day?from=<from>+00:00:00&to=<to>+23:59:59'. oi and continuous are never sent.
dayChunks(from, to, maxDays) -> contiguous, inclusive, non-overlapping chunks.
makePacer({minIntervalMs, now, sleep}) -> {wait()}
kiteErrorFor(status, body) -> AdapterError:
- 403 with error_type 'TokenException' -> kite_session;
- any other 403 -> kite_permission;
- 400 or InputException -> kite_rejected;
- otherwise http_error.
fetchDayCandles({token, from, to, auth:{apiKey, accessToken}, fetchImpl, pacer, sleep, now}) -> {candles, requests, retrievedAtMs}
- One kiteGet per chunk.
- 429 and 5xx are retried after 1 s, 2 s and 4 s, then retry_exhausted.
- A body that is not {status:'success', data:{candles:[]}} gives http_error.
parseDayCandles(candles, {endDate}) -> {rows: BarRow[], droppedNotFinal, maxScale}
- A row must have exactly 6 values.
- The timestamp must be exactly 'YYYY-MM-DDT00:00:00+0530'; after normalising to +05:30, its IST date must equal its prefix.
- Dates must be strictly increasing.
- Prices go through decimalFromFloat(v, {maxScale: MAX_BAR_SCALE}).
- Bars must be OHLC-consistent.
- volume is a safe integer >= 0.
- Any failure throws AdapterError bad_candle with the problem 'candle <i>: <inner code> <message>'.
- Candles dated after endDate are dropped and counted in droppedNotFinal.
fetchQuoteOhlc({keys, auth, fetchImpl, pacer}) -> Map<key, {close: text|null}>
- GET /quote/ohlc?i=<encodeURIComponent(key)>&…, at most 1000 keys per request.
- close comes from decimalFromFloat(ohlc.close, {maxScale: 2}); a missing value is null.
closeCheckFor(bars ascending, ohlcClose) -> {sessionDate, closeCheck} | null
- S is the last bar.
- null when ohlcClose is null.
- 'matches' when it equals S.close (comparePrice).
- 'unchecked' when it equals the previous bar's close (Kite has not rolled over yet).
- Otherwise 'differs'.

2. adapters/kite/daily-bars.js (CLI npm run bars:fetch)
DAILY_BAR_POLICY = {historyCalendarDays:1096, overlapCalendarDays:14, reconcileDays:7, reconcileForceDays:10, trimSlackDays:7, ratioPriceTolerance:0.005, ratioVolumeTolerance:0.01, flushEveryMembers:25, leaseMs:1800000, leaseRenewMs:300000, runsRetentionDays:90, sourceVersion:'kite-day-1', jobVersion:'daily-bars-1'}
MX_HISTORY_DAYS overrides historyCalendarDays.

Helpers:
- addDays
- endDateFor(asOfMs): D-1 when the IST time is at or after 08:00, else D-2.
- planFor(state, {D, endDate, asOfMs, forceReconcile, historyDays}) -> {mode, from, to}:
  - no state -> backfill from D-historyDays;
  - --reconcile, or a reconcile that is due -> reconcile over the full window. Due means lastReconcileAt is null, or age >= 10 days, or age >= 7 days and (uint32 of the first 4 bytes of sha256(instrumentKey) + dayDiff('1970-01-01', D)) % 7 === 0;
  - fetchedThrough >= endDate -> skip;
  - otherwise incremental from max(windowFrom, lastSession - 14 days) to endDate;
  - from > to -> skip.
- diffWindow(storedAll, fetchedRows) -> {newRows, restatedPairs, missingInSource}
- classifyRestatement(pairs): r = stored.close / fetched.close and v = fetched.volume / stored.volume (floats are used only to classify). With m = median(r), the restatement is uniform when every |r/m - 1| <= 0.5% and every |v/m - 1| <= 1%. uniformPriceRatio = m.toFixed(4), or null.

main({argv, env, print, fetchImpl = globalThis.fetch, now = Date.now, sleep, uuid = randomUUID, store, provenance = 'observed', universeDir = UNIVERSE_DIR}) -> {ok, runId, status, counts}
Flags: --store local|supabase, --dry-run, --symbols A,B, --reconcile. Unknown flags throw a usage error.
Steps:
1. asOfMs = now(); D = istDate; endDate.
2. Unless dry run: readStorageAck(env).ok must be true, else throw terms_not_acknowledged before any network call.
3. loadConfig and loadSession (a failure gives kite_session).
4. store = the injected store ?? openHistoryStore({kind: flag ?? env.MX_STORE, env, fetchImpl, now}); then ready(). A dry run without a store uses an in-memory empty read-only view.
5. universe = readUniverseSnapshot(D), else the latest snapshot at most 3 days old, else throw config_missing ('no universe snapshot: run npm run kite:instruments and npm run kite:universe'). Members are filtered by --symbols; unknown symbols are listed.
6. Unless dry run: beginRun({job:'daily-bars', sourceVersion:'daily-bars-1', leaseUntil:+30 min}) and putUniverseSnapshot(row from the snapshot, provenance).
7. Per member, sorted by symbol:
   - plan the fetch; for skip, log mode skip and outcome up_to_date.
   - fetchDayCandles(member.equity.instrumentToken) and parseDayCandles(endDate).
   - stored = getBars(include 'all').
   - No state -> replaceSeries with version 1.
   - Incremental with any overlap difference -> refetch the full window as a reconcile.
   - Reconcile -> replaceSeries with version current+1 when any stored bar differs or firstSession < D - historyDays - trimSlackDays. The rows are the fetched window plus stored bars in the window that are absent from the fetch, with missingInSourceSince = D.
   - Otherwise appendBars(new dates) and markBars(missing in source).
   - New rows have revision 1 and closeCheck 'unchecked'. Restated rows have revision prev+1. Unchanged rows keep firstRetrievedAt and closeCheck.
   - The state fingerprint is barRowsFingerprint over every row of the new current version.
   - kite_session and kite_permission stop the run.
   - Other errors log an error with nothing written for that member, and its state is upserted with lastOutcome 'error'.
   - The lease is renewed every 5 minutes.
8. After the members: one fetchQuoteOhlc over 'NSE:<symbol>' for every member with bars. Each closeCheckFor result goes to markBars.
9. prune({universeBefore: D - historyDays, runsBefore: D - 90 days}).
10. finishRun with ok, partial or failed, in a finally block.
    Print the counts and 'Daily bars · checked through <date> · <n>/<m> stocks'. checked through is the latest session with closeCheck 'matches' among members. When nothing matches, print 'Daily bars · final through <date> · close not yet checked'.
The flags --dry-run and --symbols print the plan and write nothing.

3. jobs/history.js (CLI npm run history)
Flags: --store local|supabase, --symbol S or --universe (one is required), --show S, --counts-only, --window-years 1|2 (counts only).
main({argv, env, print, now = Date.now, store}) -> {ok, computed, reused, unavailable, countsOnly}
Steps:
1. asOf = ISO of now().
2. Open the store.
3. universe = the store's getUniverseSnapshot({onOrBefore: today}).document; parse it with parseUniverse from MASTER's universe.js.
4. For every member, getBars(include 'all'):
   - barRowsFingerprint(all rows) must equal state.fingerprint; otherwise that stock gets comparisonUnavailable('bars_refused').
   - usable rows become makeDailyBarSeries({id:'bars:<key>:<fp>', instrument: universeEquityInstrument(universe, symbol), interval:'day', priceBasis:'source_adjusted', bars, excluded: differs and missing dates with reasons, availableAt: state.fetchedAt, sourceId:'daily-bars', provenance: state.provenance, adjustmentNote:'adjusted by Kite for splits, bonuses, rights and similar actions (reported)'}).
5. calendar = buildSessionCalendar(all series, {asOf, definition: PROPOSED_COMPARISON}).
6. latestFinal = latestBarSession(calendar); policy = {...PROPOSED_POLICY values, latestSessionDate: latestFinal, latestFinalBarDate: latestFinal}.
7. beginRun({job:'history'}).
8. If PROPOSED_COMPARISON.availableAt > asOf, or --counts-only: countComparable per target. Print 'Rule hist-daily-1 freezes at 13 Oct 2026 00:00 IST; counts only until then' and the counts. Store nothing.
9. Otherwise, per target: key = historyCacheKey(...). A cached result with the same cacheKey is reused. Otherwise compareHistory (an unavailable result is stored too) and putResult({resultKind:'comparison', cacheKey, engineVersion, result: JSON-parsed result, …}).
10. --show S prints every line of comparisonView.
11. finishRun.
The job makes no Kite call.

test/_support/fake-kite.js
A fake fetch for /instruments/historical/<token>/day and /quote/ohlc, built from synthetic candles. It can inject 429, 403 TokenException or PermissionException, 400 InputException, 5xx, a network error, a bad candle, or a restatement (prices halved and volume doubled before a date), and it records every URL.

## Tests
- test/kite-candles.test.js: FETCH-1 parseDayCandles gives exact decimals; a '+0530' midnight timestamp is required; 09:15, '+05:30', duplicate or descending dates, low above open, volume 1.5 or -1, and a 7-value row each give bad_candle naming the index and inner code; '295.3333' is accepted; a 0.1+0.2 float gives bad_candle with float_price.
- FETCH-2 endDateFor: 07:59:59 IST on D gives D-2 and 08:00:00 gives D-1 in all three time zones; candles after endDate are dropped and counted.
- FETCH-3 requests are spaced at least 340 ms on a fake clock; 429, 429, 200 sleeps 1 s and 2 s; 403 TokenException stops with kite_session and no further requests; 403 PermissionException gives kite_permission; 400 InputException fails only that member.
- FETCH-4 dayChunks for 2018-01-01..2026-10-12 is contiguous with chunks <= 1,800 days; a 1,096-day backfill is one request; the URL is exact with no oi or continuous.
- FETCH-5 fetchQuoteOhlc uses at most 1,000 keys per request and encodes M&M as M%26M; closeCheckFor returns matches, unchecked or differs by its rules.
- test/daily-bars-job.test.js: FETCH-6 no universe snapshot gives config_missing naming kite:universe; --symbols lists unknown symbols.
- FETCH-7 backfill with fake Kite and a local store at 2026-10-12T22:00+05:30: one request per member; the latest stored bar is 2026-10-09; ohlc.close 900.35 makes 09 Oct 'matches' and the rest 'unchecked'; the state fingerprint equals barRowsFingerprint of the rows; the log and the run are ok.
- FETCH-8 a rerun the same evening makes 0 historical requests and 0 bar writes, with skip logs.
- FETCH-9 next morning at 08:30 the 12 Oct candle is appended; candle close 886 with ohlc.close 882.5 gives 'differs' and getBars 'usable' excludes it; ohlc.close equal to the 9 Oct close leaves it 'unchecked'.
- FETCH-10 a restatement inside the overlap escalates to a reconcile: version 2 is written, uniformPriceRatio is '2.0000' and lastOutcome is restated; a non-uniform change gives null.
- FETCH-11 a network error on member 3 of 4 makes the run partial; the rerun fetches only that member, and the final rows equal an uninterrupted run (same fingerprints).
- FETCH-12 a bad candle writes nothing for its member while the others succeed; a float with more than 8 decimals gives bad_candle and keeps the existing bars.
- FETCH-13 only /instruments/historical/<token>/day and /quote/ohlc are requested; a dry run writes nothing, takes no lock and prints the plan.
- FETCH-14 without an acknowledgement, terms_not_acknowledged comes before any fetch; a dry run does not need it.
- FETCH-15 a stored bar absent from a reconcile fetch is kept with missingInSourceSince D and is excluded from usable reads.
- FETCH-16 a reconcile with firstSession older than the window minus slack writes a new version without the old bars.
- FETCH-17 rows carry the injected provenance ('synthetic' in tests).
- FETCH-18 the universe is mirrored to the store: written, then unchanged on rerun.
- test/history-job.test.js: JOB-1 a series whose rows do not match the stored fingerprint is stored as an unavailable bars_refused result.
- JOB-2 at 2026-10-12T22:00+05:30 the job prints counts only and stores nothing; --counts-only does the same after the freeze.
- JOB-3 at 2026-10-13T09:00+05:30 results are computed and stored with cache keys; a rerun reuses them all; a revised series recomputes.
- JOB-4 --show prints comparisonView lines with 'adjusted close' and no win or probability wording.
- JOB-5 the lock and run log use job 'history'.
- JOB-6 the job makes no Kite request (the fake fetch records none).

## Shared edits this package needs (INTEGRATE applies them; do NOT apply)
SE-13 package.json scripts bars:fetch and history; SE-15 SPEC FETCH and JOB rule rows; SE-17/18 docs.
