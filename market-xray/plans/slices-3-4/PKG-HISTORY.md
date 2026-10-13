# Package HISTORY: Slice 3 same-stock history engine in src/, demo history, history renderer

Depends on: nothing

## Files owned (write only these)
- market-xray/src/history-codes.js
- market-xray/src/history-reasons.js
- market-xray/src/exact.js
- market-xray/src/bars.js
- market-xray/src/calendar.js
- market-xray/src/comparison-definition.js
- market-xray/src/features.js
- market-xray/src/matcher.js
- market-xray/src/outcomes.js
- market-xray/src/history-state.js
- market-xray/src/comparison.js
- market-xray/src/history-text.js
- market-xray/src/comparison-display.js
- market-xray/src/history-fixtures.js
- market-xray/ui/history-render.js
- market-xray/PLAN_SLICE3.md
- market-xray/test/bars.test.js
- market-xray/test/calendar.test.js
- market-xray/test/features.test.js
- market-xray/test/matcher.test.js
- market-xray/test/boundary.test.js
- market-xray/test/outcomes.test.js
- market-xray/test/history.test.js
- market-xray/test/history-fixtures.test.js
- market-xray/test/ui-history.test.js
- market-xray/test/_support/history-builders.js
- market-xray/test/_support/imports.js

## Spec
PURPOSE
A deterministic engine that matches same-stock daily episodes.
The default rule is hist-daily-1, status proposed, frozen at 2026-10-13T00:00:00+05:30.
The engine reads final daily bars and builds sessions, features, episodes (matched and baseline cohorts), outcomes after 1, 3 and 5 sessions, and summaries.
It also provides:
- the screen view of a comparison;
- synthetic demo history;
- the DOM renderer for the view.
Do not edit shared files. INTEGRATE wires codes, RECORD_KINDS, revival, state and display into the shared modules.

RUN TESTS (from market-xray/)
TZ=UTC node --test test/bars.test.js test/calendar.test.js test/features.test.js test/matcher.test.js test/boundary.test.js test/outcomes.test.js test/history.test.js test/history-fixtures.test.js test/ui-history.test.js
Repeat with TZ=America/New_York and TZ=America/St_Johns.

CONSTRAINTS
Every new src file follows the PORT rule:
- relative ./ imports only;
- no regex literals (parse with character loops);
- no Node globals;
- no clock reads;
- BigInt only inside functions.
Allowed imports: ./errors.js, ./registry.js, ./validate.js, ./price.js, ./quantity.js, ./time.js, ./instrument.js, ./history-codes.js, ./history-reasons.js, ./exact.js, plus the history modules listed here.
Only history-text.js and comparison-display.js may import ./text.js.
history-fixtures.js may import ./fixtures.js and ./evidence.js.
No history module except history-fixtures.js imports ./evidence.js, ./display.js, ./sources.js or ./index.js, because evidence.js will import the constructors.
matcher.js imports only: errors, registry, validate, time, instrument, exact, history-codes, comparison-definition.
Errors are ContractErrors with the new codes from history-codes.js, which are not yet in ERROR_CODES. Tests use expectContractCode from history-builders.js; it also accepts the TypeError 'Unknown error code <c>' while c is missing.
Each constructor:
- accepts an optional kind equal to its own (any other value throws bad_enum) and removes it before checkShape;
- uses HISTORY_RECORD_FIELDS;
- copies input with plainInput;
- returns register(deep-frozen).
Also export reviveHistoryRecord(jsonOrPlain), which dispatches on kind across the five constructors.

FILES AND API

1. history-codes.js (imports nothing)
HISTORY_ERROR_CODES:
- float_price: 'A binary float cannot become an exact decimal within the allowed scale.'
- bar_invalid: 'A daily bar has an open, high, low or close outside its own range.'
- feature_invalid: 'Session features disagree with the inputs they were computed from.'
- episode_invalid: 'Episodes are out of order, break the cooldown, or fall outside the search window.'
- selection_invalid: 'The last-5 or last-10 selection is not the most recent matured episodes.'
- outcome_invalid: 'An outcome date, return or classification disagrees with its closes.'
- series_mismatch: 'Records come from different bar series, calendars or rule versions.'
Other exports:
- HISTORY_REASON_CODES = ['missing_session','short_session','prior_close_missing','volatility_history','zero_volatility','daily_comparison','insufficient_history','no_comparable_episodes','bars_refused']
- FEATURE_REASON_CODES = ['prior_close_missing','baseline_missing','volatility_history','zero_volatility','short_session']
- COMPARISON_REASON_CODES = ['missing_session','bars_refused', ...FEATURE_REASON_CODES]
- HISTORY_RECORD_FIELDS, built with the same fields() helper shape as codes.js:
  - DailyBarSeries: required [id, instrument, interval, priceBasis, bars, availableAt, sourceId, provenance]; optional [adjustmentNote, excluded, sourceRef]
  - PriceVolumeEvent: required [id, instrument, sessionDate, sessionIndex, seriesFingerprint, calendarFingerprint, ruleVersion, observation, features, availableAt, sourceId, provenance]; optional [sourceRef]
  - ComparisonDefinition: required [id, ruleVersion, status, priceBasis, flatBandPpm, volume, move, trend, episodes, horizons, selection, searchWindow, baseline, availableAt]; optional [note]
  - HistoricalMatchSet: required [id, instrument, cohort, ruleVersion, seriesFingerprint, calendarFingerprint, criteria, reference, searchWindow, episodes, counts, selected, asOf, availableAt, sourceId, provenance]; optional [sourceRef]
  - EventOutcome: required [id, instrument, episodeId, seriesFingerprint, calendarFingerprint, priceBasis, flatBandPpm, reference, horizons, availableAt, sourceId, provenance]; optional [sourceRef]

2. history-reasons.js (imports nothing)
HISTORY_REASON_TEXT:
- missing_session: 'no bar for this session'
- short_session: 'short special session'
- prior_close_missing: 'no close for the previous session'
- volatility_history: 'fewer than 20 prior daily moves'
- zero_volatility: 'no price movement in the prior sessions'
- daily_comparison: 'daily comparison'
- insufficient_history: 'insufficient comparable history'
- no_comparable_episodes: 'no comparable episodes in the search window'
- bars_refused: 'daily bars failed their check'

3. exact.js
- ratioPpm(a, b): divRoundHalfAway((b - a) * 10^6, a) on BigInt minor units at a common scale, for Prices a and b.
- divRoundHalfAway(n, d)
- isqrt(n): floor square root of a BigInt or number.
- medianOfInts
- addDays(date, n): istDate(istInstant(date, 12, 0) + n * 86400000)
- yearsBefore(date, years): same month and day, with 29 Feb mapped to 28 Feb.
Inputs and outputs are safe integers.

4. bars.js
Constants:
- PRICE_BASES = ['source_adjusted','as_traded']
- MAX_BAR_SCALE = 8
- DAY_BAR_FINAL_AFTER = {days:1, hour:8, minute:0}

barFinalAt(date) = istInstant(addDays(date, 1), 8, 0)

decimalFromFloat(value, {maxScale = 2} = {})
- value must be a finite number > 0.
- text = String(value); an 'e' or 'E' anywhere is refused.
- More than maxScale decimals is refused, never rounded.
- Returns the text.
- Every refusal is float_price (kind 'Float').

makeDailyBarSeries(input)
- instrument: an EQ Instrument via asInstrument; FUT gives bad_enum.
- interval must be 'day'.
- priceBasis must be in PRICE_BASES.
- bars: 1 to 2600 entries of {date, open, high, low, close, volume}.
  - Dates strictly increasing, else time_order.
  - Prices through toPrice.
  - low <= min(open, close) and high >= max(open, close), else bar_invalid.
  - volume is a safe integer >= 0, else bad_quantity.
  - as_traded prices go through assertTickAligned on the bar's own date; source_adjusted prices are never tick-checked.
- excluded: optional [{date, reason in 'close_differs'|'missing_in_source'}]. The dates must not appear in bars (bad_enum).
- availableAt must be >= barFinalAt(last bar date), else availability_before_event.
- adjustmentNote: optional safe text.

barRowsFingerprint(rows)
- rows are [{date, open, high, low, close, volume}] with decimal text prices.
- Each row becomes the line 'date,canon(open),canon(high),canon(low),canon(close),volume' plus a newline, where canon(t) = formatPrice(toPrice(t)).
- Two FNV-1a 32-bit lanes run over UTF-16 code units. The offsets are 2166136261 and (2166136261 ^ 0x9e3779b9) >>> 0; the multiply is Math.imul(h, 16777619) >>> 0.
- The result is 16 lowercase hex characters (lane A, then lane B, each padded to 8).
barSeriesFingerprint(series) is the same over the series' bars with formatPrice. It equals barRowsFingerprint of the same rows.

5. calendar.js
buildSessionCalendar(seriesList, {asOf, definition}) -> registered frozen SessionCalendar = {kind:'SessionCalendar', basis:'single_series'|'universe', sessions:[date], shortSessions:[{date, suspected}], seriesCount, fingerprint, asOf}
Checks:
- the list is a non-empty array, else bad_type;
- entries are registered DailyBarSeries, else unvalidated_record;
- an instrumentKey appearing twice gives series_mismatch;
- a series.availableAt later than asOf gives not_known_at_asof.
Rules:
- Usable bars are those with barFinalAt(date) <= asOf.
- Single series: every usable bar date is a session.
- Universe: a date is a session when at least ceil(covering/2) of the covering series have a bar, where a covering series has its first..last usable bar range including the date.
- rawRv(series, date) = floor((400V + M2) / (2 * M2)), where M2 is the sum of the 10th and 11th smallest of the series' previous 20 bars' volumes. It needs 20 prior bars, and M2 must be > 0.
- Short sessions use definition.volume.shortSessionBelowHundredths (40):
  - when at least 20 series have rawRv on a session, the median of those values below 40 makes it confirmed (suspected false);
  - otherwise, a median below 40 (or the single series' value) makes it suspected true.
  - Only confirmed short sessions are excluded downstream.
- fingerprint = FNV, as above, over basis|seriesCount|sessions joined by ','|short entries as date:c or date:s.
latestBarSession(calendar) -> the last session or null.

6. comparison-definition.js
makeComparisonDefinition(input) validates:
- status in proposed | validated;
- priceBasis 'source_adjusted';
- flatBandPpm between 1 and 100000;
- volume = {baselineSessions >= 2, baselineSpanMax >= baselineSessions, statistic:'median', highAtLeastHundredths > 100, lowAtMostHundredths < 100, toleranceFactor >= 1, shortSessionBelowHundredths < lowAtMostHundredths};
- move = {sigmaSessions >= 2, statistic:'sample_sd', zToleranceHundredths >= 1};
- trend = {sessions >= 1, bandHundredths >= 0, gate: boolean};
- episodes = {trigger:'enter', cooldownSessions}; cooldownSessions below max(horizons) gives episode_invalid;
- horizons strictly increasing and >= 1;
- selection = {sizes strictly increasing, order:'most_recent_matured'};
- searchWindow = {calendarYears 1-5, fetchMarginDays >= 45};
- baseline = {removes:'volume', minSample >= 1, span:'from_oldest_selected'};
- availableAt is an instant;
- unknown keys are refused.
PROPOSED_COMPARISON = makeComparisonDefinition({id:'comparison-hist-daily-1', ruleVersion:'hist-daily-1', status:'proposed', priceBasis:'source_adjusted', flatBandPpm:2500, volume:{baselineSessions:20, baselineSpanMax:30, statistic:'median', highAtLeastHundredths:200, lowAtMostHundredths:60, toleranceFactor:2, shortSessionBelowHundredths:40}, move:{sigmaSessions:20, statistic:'sample_sd', zToleranceHundredths:100}, trend:{sessions:20, bandHundredths:50, gate:false}, episodes:{trigger:'enter', cooldownSessions:5}, horizons:[1,3,5], selection:{sizes:[5,10], order:'most_recent_matured'}, searchWindow:{calendarYears:2, fetchMarginDays:75}, baseline:{removes:'volume', minSample:20, span:'from_oldest_selected'}, availableAt:'2026-10-13T00:00:00+05:30', note:'Thresholds chosen from session and episode counts only, before any outcome was computed (PLAN_SLICE3.md).'})
HISTORY_RULE_VERSION = 'hist-daily-1'
RULE_VERSIONS = frozen [{ruleVersion:'hist-daily-1', availableAt:'2026-10-13T00:00:00+05:30', status:'proposed', note:'first proposed rule'}]. It is append-only.

7. features.js
makePriceVolumeEvent validates:
- observation = {close, previousClose|null, previousSessionDate|null, volume: Quantity in shares, segment EQ (else unit_mismatch)}; previousSessionDate must be before sessionDate;
- features is {status:'unavailable', reasonCode in FEATURE_REASON_CODES} or {status:'ok', returnPpm, direction, sigmaPpm >= 1, zHundredths, baseline:{sessions, from, to, lowerMiddle, upperMiddle}, rvHundredths >= 0, volumeRegime, trend:{returnPpm, hundredths, category}|null};
- the constructor recomputes returnPpm, zHundredths, rvHundredths, the direction sign and baseline.to < sessionDate, else feature_invalid;
- availableAt >= barFinalAt(sessionDate), else availability_before_event.

buildPriceVolumeEvents({series, calendar, definition, asOf}) -> events, in session order, one per calendar session where the series has a usable bar. Dates the calendar lacks give series_mismatch.
For calendar index k:
(1) previousClose is the series' bar at session k-1, or null, which gives prior_close_missing.
(2) A confirmed short session k gives short_session.
(3) Baseline: walk j from k-1 down to k-30, skipping missing bars, volume 0 and confirmed short sessions, until 20 are taken. Fewer than 20 gives baseline_missing. M2 is the sum of the 10th and 11th smallest. rv = floor((400V + M2) / (2 * M2)).
(4) Volatility: take the 20 most recent j in [k-30, k-1] where bars exist at j and at session j-1, with r_j = ratioPpm(close_{j-1}, close_j). Fewer than 20 gives volatility_history. N = 20 * sum(r^2) - (sum r)^2; sigma = isqrt(N div 380). sigma of 0 gives zero_volatility.
(5) returnPpm = ratioPpm(prev, close); z = divRoundHalfAway(100 * returnPpm, sigma).
(6) Direction: up when returnPpm >= +2500, down when <= -2500, else flat.
(7) Regime: high when rv >= 200, low when rv <= 60, else ordinary.
(8) Trend: when bars exist at k-1 and k-21, t = divRoundHalfAway(100 * ratioPpm(close_{k-21}, close_{k-1}), isqrt(N div 19)); category up when t >= 50, down when <= -50, else sideways. Otherwise trend is null and features stay ok.
Event fields:
- id 'pve:<key>:<date>:<rule>:<seriesFp>:<calFp>'
- availableAt = series.availableAt
- sourceId and provenance from the series
matchFeatures(events) -> registered frozen MatchFeatures views {kind:'MatchFeatures', eventId, instrumentKey, sessionIndex, sessionDate, status, reasonCode, direction, zHundredths, rvHundredths, volumeRegime, trendCategory, sourceId, provenance, availableAt, seriesFingerprint, calendarFingerprint, ruleVersion}. There are no prices or returns. Mixed instruments or fingerprints give series_mismatch.

8. matcher.js
makeHistoricalMatchSet
- criteria = {direction:true, volumeRegime:boolean, rvToleranceFactor:int|null, zToleranceHundredths, trendGate:boolean, cooldownSessions, maturityHorizon}
- reference = {eventId, sessionDate, sessionIndex, direction, zHundredths, rvHundredths, volumeRegime, trendCategory|null}
- searchWindow = {from, to, sessions, sessionsWithFeatures, sessionsWithoutBar, firstWithFeatures|null, lastWithFeatures|null}
- episodes = [{id, eventId, sessionDate, sessionIndex, direction, zHundredths, rvHundredths, volumeRegime, trendCategory, status:'matured'|'pending', maturesOn|null, remaining}]
- counts = {found, matured, pending, continuingSessions, suppressedByCooldown}
- selected = [{size, ids}]
- asOf >= availableAt, else time_order.
The constructor checks (episode_invalid):
- strictly ascending indexes, all below the reference, with dates inside the window;
- a gap of at least cooldown+1 between episodes;
- matured exactly when index + 5 <= reference index, and maturesOn present exactly when matured;
- every episode meets the criteria;
- counts reconcile.
Each ids list must be the first min(size, matured) matured ids by descending index, else selection_invalid.

matchEpisodes({instrument, features, referenceId, calendar, definition, cohort:'matched'|'baseline', asOf, windowFrom?})
It does NOT check definition.availableAt (counts only; it never sees outcomes).
- Entries that are not MatchFeatures (a PriceVolumeEvent, for example) give bad_type.
- The reference must have status ok, else bad_enum.
- from = max(yearsBefore(ref date, calendarYears), windowFrom ?? -inf); to = the session before the reference.
- Condition:
  - status ok, same direction, and |z - z_ref| <= 100;
  - matched also requires the same regime and 2 * rv >= rv_ref and rv <= 2 * rv_ref;
  - the trend gate is off.
- Scan sessions from the first on or after from up to ref-1. prevMet is seeded from the session just before from, so a run already in progress does not trigger.
- At each session:
  - condition not met: clear prevMet and blockedRun;
  - met with prevMet set: count it as continuing, or as suppressed when blockedRun is set;
  - otherwise it is an entry: set prevMet; within 5 sessions of the last episode it is suppressed and blockedRun is set; else record an episode.
- matured: maturesOn = sessions[index + 5]; else remaining = index + 5 - refIndex.
- Episode id 'ep:<key>:<refDate>:<sessionDate>:<cohort>:<rule>'.
- Match set id 'ms:<key>:<refDate>:<cohort>:<rule>:<seriesFp>:<calFp>'.

9. outcomes.js
makeEventOutcome
- reference = {sessionDate, sessionIndex, close}
- horizons entries are {sessions, status:'ok', sessionDate, sessionIndex, close, returnPpm, move:'higher'|'lower'|'flat'} or {sessions, status:'unavailable', reasonCode:'missing_session', sessionDate, sessionIndex}
- recompute checks give outcome_invalid
- availableAt >= barFinalAt(last horizon date), else availability_before_event
- id 'out:<episodeId>:<seriesFp>'
- There is no matchSetId.
measureOutcomes({matchSet, series, calendar, definition, asOf, scope:'selected'|'matured'})
- Throws time_order when definition.availableAt > asOf.
- Throws series_mismatch when fingerprints differ.
- For horizon h, the bar at calendar index e+h is used; a missing bar gives missing_session.
- move: higher when >= +2500, lower when <= -2500, else flat.
summarizeOutcomes({outcomes, episodeIds, definition}) -> {kind:'OutcomeSummary', n, horizons:[{sessions, available, higher, lower, flat, medianPpm, minPpm, maxPpm}]}
- Median: the middle value, or for an even count divRoundHalfAway(a + b, 2).
- Statistics are null when available is 0.
- An id without an outcome gives series_mismatch.

10. history-state.js
- matchSetStaleReason(ms, policy): throws ctx_required (field 'ctx.policy.latestFinalBarDate') when that key is missing; returns {code:'stale'} when reference.sessionDate < latestFinalBarDate, else null.
- matchSetPartialReason(ms): {code:'below_expected'} when searchWindow.sessionsWithFeatures < sessions, else null.
- MATCH_SET_HISTORICAL_REASON = 'daily_comparison'
- matchSetState(ms, {asOfMs, policy}) -> {state, reason}, in this order: not available (availableAt > asOfMs, 'not_yet_available'), stale, partial, then historical.

11. comparison.js
Constants: HISTORY_ENGINE_VERSION = 'hist-engine-1'.

compareHistory({series, calendar, definition, asOf, policy, referenceDate?}) -> ComparisonResult
- Throws time_order when definition.availableAt > asOf.
- ref = referenceDate ?? policy.latestFinalBarDate.
- ref must be on or before istDate(asOf) with barFinalAt(ref) <= asOf, else time_order.
- ref missing from the calendar or the series gives an unavailable result with missing_session.
- A reference with features unavailable gives an unavailable result with that reason.
- Otherwise:
  - matched = matchEpisodes(matched cohort);
  - baselineFrom = the date of the oldest id in matched's largest selection, or the window start when there is none;
  - baseline = matchEpisodes(baseline cohort, windowFrom = baselineFrom);
  - outcomes = measureOutcomes(matched, selected);
  - baselineOutcomes = measureOutcomes(baseline, matured);
  - summaries.

countComparable({series, calendar, definition, asOf, policy, referenceDate?, windowYears?}) -> {status, reasonCode?, referenceDate, matched:counts, baseline:counts, searchWindow}
- Never measures outcomes. It is allowed before the freeze.

comparisonUnavailable({instrument, definition, asOf, reasonCode in COMPARISON_REASON_CODES, provenance, sourceId}) -> an unavailable ComparisonResult with fingerprints '0000000000000000'.

ComparisonResult is registered and deep-frozen:
{kind:'ComparisonResult', id = cacheKey, cacheKey, instrument, ruleVersion, definitionStatus, engineVersion, seriesFingerprint, calendarFingerprint, provenance, sourceId, availableAt = max(series.availableAt, definition.availableAt), asOf, status:'ok'|'unavailable', reasonCode?, referenceDate, reference: event|null, matched|null, baseline|null, outcomes, baselineOutcomes, summaries:{selections:[{size, summary}], baseline: summary|null}, baselineStatus:'sufficient'|'insufficient', baselineCount, baselineSpan:{from, to}|null, excludedSessions:[{date, reason}], rules: definition (plain)}

historyCacheKey({instrument, referenceDate, ruleVersion, seriesFingerprint, calendarFingerprint}) = 'hist:<instrumentKey>:<date>:<rule>:<seriesFp>:<calFp>:<HISTORY_ENGINE_VERSION>', each part through keyPart.

reviveComparisonResult(jsonOrPlain)
- Rebuilds every nested record with reviveHistoryRecord and the Instrument with makeInstrument.
- Recomputes the cache key and the summaries; a difference gives series_mismatch.

12. history-text.js (all history wording)
halfAway(abs, unit) = floor(abs / unit) + (abs % unit >= unit / 2 ? 1 : 0)
percentText(ppm): h = halfAway(|ppm|, 100); sign '+', '−' (U+2212) or none when h is 0; text 'X.YY%'. Examples: '+1.15%', '−0.42%', '0.00%'.
ratioHundredthsText(h) -> '2.80×'
moveSizeText(zH) -> '1.40× usual daily move'
dailyComparisonText(date) -> 'Daily comparison · based on 09 Oct 2026'
staleComparisonText(date) -> 'Stale · based on 09 Oct 2026'
HISTORY_TEXT:
- direction: {up:'Price rising', down:'Price falling', flat:'Price flat'}
- trend: {up:'prior 20 sessions rising', down:'prior 20 sessions falling', sideways:'prior 20 sessions sideways'}
- reference(dir, ppm, rvH, zH, trend) -> '<direction> <percent> · Full-session volume <r> the 20-session median · <move>[ · <trend>]'
- barNotFinal(date) -> '<date> · daily bar not final yet'
- excluded(list) -> 'Excluded sessions: <date> (<close differs from the exchange close | missing from the source>), …'
- searched(first, last, withData, total) -> 'Searched <first> – <last> · <withData> of <total> sessions with data'
- found(f, m, p) -> '<f> comparable episode(s) · <m> with all outcomes · <p> pending'
- last(n) -> 'Last <n>'
- shown(shown, size) -> '<size> most recent', or '<shown> of <size> · fewer comparable episodes exist'
- horizon(n) -> '+1 trading day' or '+n trading days'
- rowCounts: 'Higher · lower · flat'
- rowMedian: 'Median change'
- rowRange: 'Range'
- counts(h, l, f, available, n) -> 'h · l · f', plus ' (<available> of <n> with a close)' when short
- range(min, max) -> '<min> to <max>'
- noClose: 'no close'
- baseline(n, from) -> 'Same-stock baseline · <n> episodes since <from> · volume condition removed'
- baselineTitle: 'Same-stock baseline'
- insufficient(n, min) -> 'Insufficient comparable history · <n> episodes, <min> needed'
- noComparable: 'No comparable episodes in the search window'
- pendingTitle: 'Pending outcomes'
- pending(date, remaining) -> '<date> · <remaining> more session(s) until all outcomes are known'
- more: 'Dated examples and matching rules'
- adjustedClose(price) -> '₹886.00 adjusted close'
- exampleHeading(date, dir, ppm, rvH, trend, close)
- outcome(n, date, price, ppm) -> '+3 trading days · 03 Oct 2024 · ₹517.20 adjusted close · +0.94%'
- outcomeMissing(n, date) -> '… · no bar for this session'
- ruleDirection(band) -> 'Same price direction · flat means within ±0.25%'
- ruleVolume.high(hi, f) -> 'Full-session volume 2.00× the 20-session median or more, and within a factor of 2 of this session's'; low and ordinary likewise ('between 0.61× and 1.99×')
- ruleMove(tol) -> 'Daily move within 1.00 of this session's, in units of the prior 20-session standard deviation'
- ruleTrend: 'Prior trend shown, not matched'
- ruleEpisodes(c) -> 'One episode per run · at least 5 sessions between episodes · most recent matured first'
- ruleWindow(y) -> 'Searched the 2 years before the session · prices adjusted by the source'
- ruleExcluded(c, s, i) -> 'Not counted: c continuing sessions · s within the cooldown · i sessions without features'
- ruleBaseline(from, to, min) -> 'Same-stock baseline: the same rules without the volume condition, from <from> to <to>, at least 20 episodes'
- ruleVersion(v, status) -> 'Rule hist-daily-1 · proposed, not validated' or '… · validated'
- caveat: 'Close-to-close price changes before costs, on daily prices adjusted by the source for splits, bonuses and similar actions. Not total returns, not trade results and not a forecast.'
No string may contain win, probab, chance, likely, predict or signal.

13. comparison-display.js
comparisonView(result, {asOf, policy}) -> deep-frozen view
- The result must be a registered ComparisonResult, else unvalidated_record.
- result.availableAt > asOf gives time_order.
- The policy needs maxDepthAgeMs etc., plus latestFinalBarDate for ok results (ctx_required). Validate only the keys this function uses.
- Status:
  - demo results prefix 'Demo data · ';
  - unavailable: 'Unavailable · <reason text>' (from HISTORY_REASON_TEXT, or text.js reasonText for existing codes);
  - ok: matchSetState(matched): stale -> staleComparisonText, partial -> 'Partial coverage · n/m sessions', historical -> dailyComparisonText.
- An unavailable result gives {available:false, demo, status, missing:'Unavailable · <reason>'}.
- An ok result gives {available:true, demo, status, reference, barNotFinal (set when policy.latestSessionDate > referenceDate), excluded|null, searched, found, columns:['+1 trading day','+3 trading days','+5 trading days'], tables:[{title:'Last 5', note, rows:[{label, cells}] x 3}, {title:'Last 10', …}], empty|null, baseline:{title, rows}|{title:'Same-stock baseline', missing}, pendingTitle, pending:[...], moreLabel, examples:[{heading, outcomes:[...]}] (the last 10 matched, most recent first), rules:[...], caveat}.

14. history-fixtures.js
FIXTURE_COMPARISON is PROPOSED_COMPARISON's constants with:
- id 'comparison-fixture-hist-0';
- ruleVersion 'fixture-hist-0';
- availableAt '2026-10-09T08:00:00+05:30'.
FIXTURE_HISTORY_POLICY = {maxDepthAgeMs:60000, maxQuoteAgeMs:60000, maxFuturesAgeMs:93600000, maxVolumeContextAgeMs:900000, latestSessionDate:'2026-10-08', latestFinalBarDate:'2026-10-08'}
Synthetic series:
- weekday sessions from 2024-06-03 to 2026-10-08;
- source_adjusted, sourceId 'fixture', provenance 'synthetic';
- availableAt '2026-10-09T08:00:00+05:30';
- instruments from fixtures.js;
- deterministic generator x = (Math.imul(x, 1664525) + 1013904223) >>> 0, seeded per symbol;
- an ordinary day has return (x % 241) - 120 basis points and volume base x (85 + x % 31) / 100;
- planted days are [sessionsBeforeEnd, returnBps, volumePct], tuned until the targets hold.
One universe calendar over all fixture series. FIXTURE_HISTORY (frozen) maps symbol to ComparisonResult at asOf FIXTURE_AS_OF. Targets:
- HINDALCO: reference up and high volume, at least 10 matured, exactly 1 pending, baseline sufficient.
- TATASTEEL: down and high volume, exactly 3 matured.
- HDFCBANK: series starts 2025-11-03, partial coverage and baseline insufficient.
- ITC: +900 bps at 700% volume, no comparable episodes.
- JSWSTEEL: 15 bars, unavailable baseline_missing.
- INFY: no entry.

15. ui/history-render.js
historyBody(doc, view) -> a div.history built with createElement and textContent only, through a local el() helper. It contains:
- p.history-status holding span.status (view.status);
- p.item-note for reference, barNotFinal, excluded, searched and found;
- p.missing for empty;
- for each table: p.book-side-title, p.item-note (note) and table.history-table (thead: an empty th plus the columns; tbody: rows of th(label) followed by td.num cells);
- the baseline title, then its table or p.missing;
- p.book-side-title with ul.history-list, only when there are pending outcomes;
- details.history-more with summary(moreLabel), ul.history-list of examples (li: p.item-line heading plus a p.item-note per outcome), ul of rules, and p.item-note caveat.
No href, no HTML sinks, no timers, no imports.

16. PLAN_SLICE3.md
The design record: rule constants and how they were chosen from counts; outcomes were never looked at; the critique amendments taken; the baseline and trend departures recorded as user decisions; and open questions (window length, trend filter, flat band, ordinary-volume days).

TEST SUPPORT
history-builders.js
- weekdaySessions(from, to)
- seriesFrom({symbol, rows, availableAt, basis, provenance})
- plantedTable(seed, n, planted)
- featureTable(...)
- expectContractCode(assert, fn, code) and expectContractCodeAsync
- a POLICY with latestFinalBarDate
- withDateGuard re-exported from ./date-guard.js
imports.js
- importGraph(file): the set of relative import specifiers reached from a file. It uses scan() tokens from ./scan.js and follows import and export ... from strings.

## Tests
- test/bars.test.js: BARS-1 decimalFromFloat: 886->'886', 462.95->'462.95', 1020.8->'1020.8', 0.05->'0.05'; 295.3333 with maxScale 8 -> '295.3333'; the same with maxScale 2 -> float_price; NaN, Infinity, 0, -1, 1e21, 1e-7 and 0.1+0.2 -> float_price.
- BARS-2 series validation: unknown key -> unknown_field; repeated or decreasing date -> time_order; low > close -> bar_invalid; volume -1 or 1.5 -> bad_quantity; the result is registered and deep-frozen.
- BARS-3 adjusted '443.03' is accepted on a 0.05 stock; '443.033' -> price_bounds is not possible at scale 8, so use '443.000000001' -> price_bounds; as_traded '443.03' -> tick_misaligned naming the bar date.
- BARS-4 a series whose last bar is 2026-10-12 with availableAt 2026-10-13T07:59:59+05:30 -> availability_before_event; 08:00:00 is accepted.
- BARS-5 excluded dates must not be bars and must use a known reason (bad_enum).
- BARS-6 the fingerprint is 16 hex characters, stable for a revived copy, changes with one paisa or one share, and barRowsFingerprint(rows) equals barSeriesFingerprint of a series built from the same rows.
- BARS-7 reviveHistoryRecord(JSON.stringify(series)) deep-equals the series; a FUT instrument -> bad_enum.
- test/calendar.test.js: CAL-1 single series: every usable bar date is a session, including a Saturday; a bar dated D is unusable at D 20:00.
- CAL-2 universe: three series where one misses 2026-03-05; the date is still a session, that stock has a gap with no shifted bar, and sessionsWithoutBar counts it.
- CAL-3 short sessions: a date at 0.2× in 20 or more series is confirmed; a single series is only suspected and not excluded; calendar.js imports only allowed modules (importGraph).
- CAL-4 latestBarSession; the fingerprint changes with any session or short flag.
- test/features.test.js: FEAT-1 900.35->886.00 is -15,938 ppm; 100.00->100.25 is +2,500 (up); ->99.75 is -2,500 (down); ->100.24 is +2,400 (flat); 3.00->3.01 is 3,333; 7.00->7.01 is 1,429.
- FEAT-2 prior volumes 1,000..20,000 give M2 21,000; V 21,000 -> 200 (high); 20,948 -> 200; 20,947 -> 199; changing session k+1 changes nothing at k; a confirmed short session is skipped and a suspected one is not; 19 valid sessions in 30 -> baseline_missing.
- FEAT-3 20 returns alternating ±10,000 ppm give sigma 10,259 and s20 45,883; a 20,000 return gives z 195; constant returns -> zero_volatility.
- FEAT-4 edges: ±2,500 exactly is up or down; rv exactly 200 is high and exactly 60 is low.
- FEAT-5 r20 50,000 with s20 45,883 gives t 109 (up); a missing bar at k-21 gives trend null while features stay ok.
- FEAT-6 no look-ahead: for every k in a 300-session table, features at k are identical with the series cut at k; event availableAt equals series availableAt; a recompute mismatch -> feature_invalid.
- test/matcher.test.js: EPIS-1 a run of three matching sessions is one episode, with continuingSessions 2.
- EPIS-2 the cooldown suppresses a whole run; 6 sessions later counts; hand-built episodes 5 apart -> episode_invalid.
- EPIS-3 window: reference 2026-10-09 searches from 2024-10-09 and excludes the reference; a 2028-02-29 reference starts the window 2026-02-28; a run in progress at the window start does not trigger.
- EPIS-4 5 sessions back is matured with maturesOn; 4 back is pending with remaining 1 and never selected.
- EPIS-5 with 12 matured, Last 10 is newest first and Last 5 is its prefix; 3 matured fills both with 3; any other selection -> selection_invalid.
- EPIS-6 baseline differs from matched only in the volume conditions.
- EPIS-7 found = matured + pending; the criteria are identical whether 3 or 30 episodes are found.
- EPIS-8 windowFrom limits the baseline to the oldest selected date; episode ids include the reference date.
- test/boundary.test.js: BOUND-1 the import graph of src/matcher.js excludes bars.js, features.js, outcomes.js, comparison.js and evidence.js.
- BOUND-2 a deep scan of MatchFeatures and HistoricalMatchSet finds none of close, open, high, low, previousClose, returnPpm, observation, volume, price; passing a PriceVolumeEvent -> bad_type.
- BOUND-3 property: for seeds 1..5 (300 sessions each), whether k triggers is identical using features up to k or with random features appended after k.
- BOUND-4 changing a +3 close by one paisa (later features still not matching) changes that outcome but not the match set.
- BOUND-5 PROPOSED_COMPARISON deep-equals the pinned constants and availableAt; RULE_VERSIONS deep-equals its pinned list.
- BOUND-6 compareHistory and measureOutcomes throw time_order at asOf 2026-10-12T22:00+05:30 under PROPOSED_COMPARISON; matchEpisodes and countComparable do not.
- test/outcomes.test.js: OUT-1 horizons count trading sessions: a Friday episode's +1 is Monday, and a holiday gap takes the next bar.
- OUT-2 returns are exact and band edges classify correctly; a missing +3 bar makes only +3 unavailable, and the summary reads '4 of 5 with a close'.
- OUT-3 odd and even medians, minimum and maximum; null statistics when nothing is available.
- OUT-4 a changed return, out-of-order dates, or availableAt before barFinalAt of the last horizon each throw.
- OUT-5 19 matured baseline episodes are insufficient with count 19; 20 give a summary.
- test/history.test.js: HIST-1 definition validation: cooldown 4 with horizons 1,3,5 -> episode_invalid; low >= 100 -> bad_enum; unknown keys are refused.
- HIST-2 two runs give identical JSON; under withDateGuard; in all three time zones.
- HIST-3 the cache key follows its inputs; one revised bar changes it; in universe mode, revising another stock's series changes the calendar fingerprint and the key.
- HIST-4 a reference after asOf, or not yet final, -> time_order; missing, featureless and refused references give unavailable results with their reasons; comparisonUnavailable builds.
- HIST-5 wording: 'Daily comparison · based on 09 Oct 2026', 'Stale · based on …', 'Partial coverage · n/m sessions', '+1.15%', '−0.42%', '0.00%'; every '₹' amount is followed by ' adjusted close'; ratios read '2.80×'; 'Prior trend shown, not matched' is present; never 'Live'.
- HIST-6 states: matchSetState gives unavailable before availableAt, stale with a later latestFinalBarDate, partial, then historical. Evening window: latestSessionDate 12 Oct, latestFinalBarDate 09 Oct and reference 09 Oct read 'Daily comparison · based on 09 Oct 2026' with barNotFinal '12 Oct 2026 · daily bar not final yet'. Missing latestFinalBarDate -> ctx_required.
- HIST-7 reviveComparisonResult round-trips; a tampered summary or cacheKey -> series_mismatch.
- test/history-fixtures.test.js: FIX-10 demo history meets every target at FIXTURE_AS_OF under FIXTURE_HISTORY_POLICY, and every status starts with 'Demo data'.
- FIX-11 FIXTURE_HISTORY round-trips through reviveComparisonResult; history-fixtures.js is synthetic only.
- test/ui-history.test.js: UI-39 historyBody on the HINDALCO view renders status, searched, found, Last 5 and Last 10 tables with three trading-day columns, the baseline and the details summary, using textContent only (FakeDocument).
- UI-40 TATASTEEL shows 3 rows with pending items only in the pending list; HDFCBANK reads 'Insufficient comparable history · …'; ITC reads 'No comparable episodes in the search window'; JSWSTEEL reads 'Unavailable · baseline missing'; no '0%' placeholder appears.
- UI-41 ui/history-render.js passes violations() with the ui import rule and has no innerHTML, outerHTML, insertAdjacentHTML, setTimeout, setInterval or href; no FIXTURE_HISTORY view string contains win, probab, chance, likely, predict or signal.

## Shared edits this package needs (INTEGRATE applies them; do NOT apply)
SE-1 codes.js (import and spread of history-codes); SE-2 text.js (import of HISTORY_REASON_TEXT; LABELS.pastComparisons; MISSING_LABELS.HistoricalMatchSet); SE-3 sources.js (SOURCES_FOR_KIND for history kinds; daily-bars, trading-calendar and corporate-actions limitations); SE-4 evidence.js (RECORD_KINDS, CONSTRUCTORS, MISSING_KINDS, DISPLAY_KINDS, history state rules, latestFinalBarDate, CONTRACT_VERSION '2'); SE-5 display.js; SE-6 index.js; SE-7 fixtures.js; SE-8..12 ui wiring; SE-13 package.json; SE-15/16 SPEC and DATA_CONTRACT history rows.
