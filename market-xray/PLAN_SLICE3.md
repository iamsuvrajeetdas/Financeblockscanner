# Market X-Ray — Slice 3: same-stock daily history

12 October 2026 · The design record for the slice 3 history engine (package HISTORY of the build that also adds storage, jobs and the live lookup). Where this file and `SPEC.md` differ, `SPEC.md` wins for signatures. The code is in `src/` and follows the PORT rule: relative imports, no regex literals, no clock reads and no Node globals.

## Question answered

Given today's daily session of one stock, what happened after the sessions in that stock's own past that looked like it? The answer is a count and a spread of close-to-close changes after 1, 3 and 5 trading sessions. It is shown next to a same-stock baseline, so the reader can see how much of the spread comes from the condition and how much is the stock's usual behaviour. The answer is a price change before costs. It is not a total return, a trade result or a forecast, and the screen says so.

## Modules

| Module | Role |
|---|---|
| `history-codes.js` | Error codes, reason codes and the field lists of the five records. Imports nothing; `codes.js` spreads it at integration. |
| `history-reasons.js` | Reason wording. Imports nothing; `text.js` spreads it at integration. |
| `exact.js` | Integer arithmetic (`ratioPpm`, `divRoundHalfAway`, `isqrt`, `medianOfInts`), date steps (`addDays`, `yearsBefore`) and small shared helpers (FNV fingerprint, options reader). |
| `bars.js` | `DailyBarSeries`, `decimalFromFloat`, bar fingerprints and `barFinalAt`. |
| `calendar.js` | `SessionCalendar` from final bars: one series, or a universe; short special sessions. |
| `comparison-definition.js` | `ComparisonDefinition`, `PROPOSED_COMPARISON` and `RULE_VERSIONS`. |
| `features.js` | `PriceVolumeEvent` per session and the price-free `MatchFeatures` views. |
| `matcher.js` | `HistoricalMatchSet` and `matchEpisodes`. It imports none of the bar, feature, outcome or comparison modules. |
| `outcomes.js` | `EventOutcome`, `measureOutcomes` and `summarizeOutcomes`. |
| `history-state.js` | The match-set state rules shared with `evidenceState`, and the history policy reader. |
| `comparison.js` | `compareHistory`, `countComparable`, `comparisonUnavailable`, `historyCacheKey`, `reviveComparisonResult` and `reviveHistoryRecord`. |
| `history-text.js`, `comparison-display.js` | All history wording, and `comparisonView`, the plain-string view. |
| `history-fixtures.js` | Synthetic demo history (`FIXTURE_HISTORY`), never imported by `index.js`. |
| `ui/history-render.js` | `historyBody(doc, view)`: DOM from the view with `textContent` only. |

## The rule: hist-daily-1 (proposed, not validated)

Frozen at **2026-10-13T00:00:00+05:30**. Until that instant `compareHistory` and `measureOutcomes` refuse to run (`time_order`), so every run on the evening of 12 Oct is counts-only. A later change needs a new entry in `RULE_VERSIONS`, which is append-only. `makeComparisonDefinition` also refuses a published rule version with a moved freeze instant.

| Constant | Value | Meaning |
|---|---|---|
| `priceBasis` | `source_adjusted` | Kite day candles, adjusted by the source for splits and bonuses (reported). Never tick-checked. |
| `flatBandPpm` | 2,500 | A close-to-close change within ±0.25% is flat, both for the session direction and for outcomes. |
| `volume.baselineSessions` | 20 | The volume ratio compares full-session volume with the median of the last 20 valid sessions. |
| `volume.baselineSpanMax` | 30 | Those 20 are taken from the last 30 sessions. Missing bars, zero volume and confirmed short sessions are skipped. |
| `volume.highAtLeastHundredths` / `lowAtMostHundredths` | 200 / 60 | High volume is 2.00× or more, low is 0.60× or less, and ordinary is anything between. |
| `volume.toleranceFactor` | 2 | A matched session's ratio is within a factor of 2 of the reference's. |
| `volume.shortSessionBelowHundredths` | 40 | A session whose median ratio across stocks is below 0.40× is a short special session. |
| `move.sigmaSessions` | 20 | Move size is the change in units of the sample standard deviation of the prior 20 daily changes. |
| `move.zToleranceHundredths` | 100 | A matched move is within 1.00 of the reference's move size. |
| `trend.sessions` / `bandHundredths` / `gate` | 20 / 50 / false | The prior 20-session trend is shown, not matched. |
| `episodes.cooldownSessions` | 5 | A run of qualifying sessions is one episode. A new episode needs at least 5 sessions after the last one. |
| `horizons` | 1, 3, 5 | Outcomes after 1, 3 and 5 trading sessions. |
| `selection.sizes` | 5, 10 | Last 5 and Last 10: the most recent matured episodes, newest first. |
| `searchWindow.calendarYears` | 2 | Search the two calendar years before the reference. `fetchMarginDays` 75 covers the 30-session warm-up. |
| `baseline.minSample` | 20 | The same-stock baseline needs at least 20 matured episodes. |

**How the constants were chosen.** The four designs set them from session and episode counts only: how often each condition fires, how many episodes a two-year window yields, and how often Last 10 fills. Outcomes were not used. This build computed no outcome on real data. The only outcomes it computed are on synthetic test and demo series, and their planted sessions were tuned against counts (found, matured, pending and baseline size), never against outcome values. Before the freeze, the lead's count check is `npm run history -- --counts-only` with `--window-years 1` and `2`. It reports matched and baseline counts and nothing else. The design estimate is that a two-year window fills Last 10 for only about 1 in 15 high-volume sessions. Most panels will therefore show fewer than ten episodes, and they will say so.

**Outcomes stay unseen by the matcher.** `matchEpisodes` accepts only `MatchFeatures` views: direction, move size, volume ratio and regime, trend category and dates. These views hold no price, return or volume field (BOUND-2). The matcher's import graph excludes the bar, feature, outcome and comparison modules (BOUND-1). Whether a session triggers never depends on later sessions (BOUND-3, a property test). Changing a later close changes that outcome and leaves the match set the same (BOUND-4).

## Computation

All arithmetic is integer: prices are exact decimals, returns are parts per million rounded half away from zero, and ratios are hundredths.

1. **Final bars.** A bar dated D is final at D+1 08:00 IST. A series is available no earlier than that for its last bar. Floats from the source become decimal text through `decimalFromFloat`: the shortest round-trip text, at most 8 decimals. It never rounds and refuses exponent forms. A bar's volume is at most `MAX_BAR_VOLUME` (10^13 shares, about a thousand times the largest NSE single-stock day; larger gives `bad_quantity`), so every volume ratio stays a safe integer even over a one-share baseline.
   **Fingerprints hash prices at their own scale.** `barRowsFingerprint` writes each price as `formatPrice(toPrice(text))`, which keeps the input scale: `882.5` and `882.50` give different fingerprints. A store must therefore return the price text exactly as `decimalFromFloat` produced it, byte for byte (the Supabase `price_text` domain and the local JSON store both do). A store or adapter that pads prices on read-back would fail every fingerprint check and refuse all bars (`bars_refused`). Canonicalising the text (stripping trailing fractional zeros) would change the fingerprint format, so it may be done only before any rows are stored. For SPEC §11 at integration.
2. **Sessions.** A date is traded by a series when the series has a final bar on it, or lists it in `excluded` (close differs, missing in source) and a bar dated that day would be final at asOf (`barFinalAt(date) <= asOf`). With one series, every traded date is a session. Across a universe, a date is a session when at least half of the series whose first–last traded range covers it traded it. Excluded dates decide sessions only: they never become bars, and the short-session volume ratios use bars only. A stock with no bar on a session, whether missing or excluded, has a gap. Its next bar is never shifted into the gap, and that next session has no previous close (`prior_close_missing`); the volume baseline and the volatility window step over the gap. So a 12 Oct candle that differs from the exchange close leaves 12 Oct a session: the 12 Oct reference reads `bars_refused` and the 13 Oct reference `prior_close_missing`, never a two-day move read as one day (CAL-5). This amends the earlier rule that counted bar dates only, under which a date every series excluded vanished from the calendar. For SPEC at integration.
3. **Short sessions.** The raw ratio is floor((400V + M2) / (2·M2)), where M2 is the sum of the 10th and 11th smallest of the previous 20 volumes. A session whose median ratio is below 0.40× is confirmed when at least 20 series have a ratio on it. Otherwise it is only suspected. Only confirmed short sessions are skipped by baselines (D33).
4. **Features at session k.** The checks run in this order: previous close, short session, volume baseline, volatility. The move size is z = 100·r / σ, where σ = isqrt((n·Σr² − (Σr)²) div n(n−1)). The trend is the change from k−21 to k−1 in units of σ·√20. A missing bar at k−21 leaves the trend null and keeps the features. The constructor recomputes every derived number, so a stored event cannot disagree with its own closes.
5. **Episodes.** A qualifying session needs status ok, the same direction and |z − z_ref| ≤ 1.00. The matched cohort also needs the same volume regime with the ratio within a factor of 2. The baseline cohort drops only those two volume conditions. Entry triggers only. A run already in progress at the window start does not trigger. An episode is matured once the session 5 later is on or before the reference. The window runs from its start to the session before the reference. When no session lies in between (a single series suspended for longer than the window, or `windowFrom` on a non-session day just before the reference), the window is empty: it keeps its start, ends the day before the reference and holds 0 sessions, so every count is 0 and the panel reads `No comparable episodes in the search window` (EPIS-9).
6. **Baseline span.** The baseline starts at the oldest episode in Last 10 (or at the window start when none is selected) and ends at the session before the reference (D29). With fewer than 20 matured episodes it reads `Insufficient comparable history · n episodes, 20 needed`.
7. **Identity.** Event, episode, match-set and outcome ids, and the cache key, name the instrument, reference date, rule and both fingerprints. The calendar fingerprint is included because another stock's revision can change the calendar (D27). The cache key is `hist:<instrumentKey>:<date>:<rule>:<seriesFp>:<calFp>:hist-engine-1`.

## Critique amendments taken

- **D04 / D23 Final bars only.** A bar enters a series only once final. Its availability floors are the last bar's date + 1 at 08:00 for a series, and the session date + 1 at 08:00 for an event. For an outcome the floor is its last horizon date + 1 at 08:00. The close check against `/quote/ohlc` belongs to the bars job. A `close_differs` session leaves the series and is listed as excluded, but it stays a calendar session: a gap in history, not a missing day (Computation 2). A reference session refused this way reads `Unavailable · daily bars failed their check`, and the session after it has no previous close.
- **D14 Float rule** for daily bars: shortest round-trip text, never rounded.
- **D24 / D25 Freeze.** `compareHistory` and `measureOutcomes` throw `time_order` before the rule's freeze instant. `matchEpisodes` and `countComparable` do not, because they never see outcomes. `ComparisonResult.availableAt` is the later of the series and the rule.
- **D26 Display allow-list.** `ComparisonResult`, `MatchFeatures`, `SessionCalendar` and `OutcomeSummary` are registered but never display kinds. Only `HistoricalMatchSet` has a status.
- **D27 Calendar fingerprint** in every id and in the cache key. Episode ids carry the reference date.
- **D28 Searched line.** It uses the first and last sessions with features, as `n of m sessions with data`. A window with sessions lacking features is `Partial coverage · n/m sessions`.
- **D29 Baseline span** from the oldest displayed Last-10 episode, with at least 20 matured episodes. The trend is shown on every example and in the rule line `Prior trend shown, not matched`.
- **D30 Wording.** Every rupee amount says `adjusted close`. Ratios are shown in hundredths (`2.80×`). The reference reads `Full-session volume 2.80× the 20-session median`. Percentages are signed with U+2212.
- **D31 `latestFinalBarDate`.** A match set is stale once a later daily bar is final. It is required to judge a match set (`ctx_required`). In the evening window (latest session 12 Oct, latest final bar 09 Oct) the panel reads `Daily comparison · based on 09 Oct 2026` with `12 Oct 2026 · daily bar not final yet`.

## Decisions for the user

These are recorded as the user's decisions and can be revisited with a new rule version:

- **Same-stock baseline instead of an ordinary-stock baseline.** SPEC §9 first proposed an ordinary-stock baseline. The build uses the same stock with the volume condition removed, over the span of the displayed episodes. This keeps the period and the stock fixed (fundamentals §6), so the comparison isolates the volume condition. The cost is a smaller sample: panels below 20 episodes say `Insufficient comparable history`.
- **Trend shown, not matched.** The prior 20-session trend is computed and printed on the reference and on every example, but it does not gate matching (`trend.gate` false). Gating would halve already small samples. Showing it lets the reader see when the examples came from different regimes.

## Screen

```text
Past comparisons                                   [Demo data · Daily comparison · based on 08 Oct 2026]
Price rising +1.10% · Full-session volume 3.06× the 20-session median · 1.61× usual daily move · prior 20 sessions rising
Searched 08 Oct 2024 – 07 Oct 2026 · 522 of 522 sessions with data
13 comparable episodes · 12 with all outcomes · 1 pending
LAST 5        5 most recent
                        +1 trading day   +3 trading days   +5 trading days
Higher · lower · flat   3 · 2 · 0        …
Median change           +0.58%           …
Range                   −0.52% to +0.92% …
LAST 10       10 most recent  (same rows)
SAME-STOCK BASELINE · 35 episodes since 28 Aug 2025 · volume condition removed  (same rows)
PENDING OUTCOMES
05 Oct 2026 · 2 more sessions until all outcomes are known
▸ Dated examples and matching rules
  10 Sep 2026 · Price rising +1.00% · Full-session volume 3.02× the 20-session median · prior 20 sessions sideways · ₹643.48 adjusted close
    +1 trading day · 11 Sep 2026 · ₹… adjusted close · +0.92%   (one line per horizon)
  rules, rule version, caveat
```

## Demo history (synthetic)

`src/history-fixtures.js` builds weekday sessions from 03 Jun 2024 to 08 Oct 2026 for five fixture stocks. Its deterministic generator is x = (Math.imul(x, 1664525) + 1013904223) >>> 0, seeded per symbol. Closes are built backwards from a price near each stock's demo quote. The rule copy `fixture-hist-0` has the proposed constants and is frozen at 09 Oct 08:00, so the demo can show outcomes at `FIXTURE_AS_OF`. The planted sessions were tuned against counts only:

| Stock | State shown |
|---|---|
| HINDALCO | Up on high volume: 12 matured matches, 1 pending, a sufficient baseline. |
| TATASTEEL | Down on high volume: exactly 3 matured matches and 1 pending; tables say `3 of 5 · fewer comparable episodes exist`. |
| HDFCBANK | Bars from 03 Nov 2025 only: `Partial coverage · n/m sessions` and an insufficient baseline. |
| ITC | +9.00% at about 7× volume: `No comparable episodes in the search window`. |
| JSWSTEEL | 15 bars: `Unavailable · baseline missing`. |
| INFY | No history: the detail reads `not loaded for this stock`. |

## Implementation notes and deviations

- `EventOutcome.reference` carries `previousClose` and `returnPpm` beside `sessionDate`, `sessionIndex` and `close`. The dated example states the episode day's own change, and a match set may not hold it (BOUND). The constructor recomputes it from the two closes.
- `reviveHistoryRecord` lives in `comparison.js`, the one module that already imports all five constructors.
- A reference session in the series' `excluded` list (close differs, missing in source) gives an unavailable result with `bars_refused`. A reference that is not a session, or has no bar, gives `missing_session`.
- `comparisonUnavailable` accepts an optional `referenceDate`. Without it the cache key writes `-` for the date.
- In universe mode, a stock with a bar on a date that is not a session throws `series_mismatch`, as the brief specifies. The jobs must catch it per stock. Because excluded dates count as traded, a date most stocks excluded stays a session and no longer triggers this for the stocks that do have a bar.
- `latestBarSession(calendar)` is the last session, which can now be a date every series excluded. The history job's `latestFinalBarDate` then names that refused session, and its comparisons read `bars_refused`: the latest final session is shown as refused rather than silently falling back to the session before.
- A revived `ComparisonResult` with status ok must agree with its parts beyond the cache key and summaries: the top-level provenance and source equal those of the reference, both match sets and every outcome, and its asOf is not before either match set's (`series_mismatch`). The provenance decides the `Demo data` label, so an edited store row cannot relabel synthetic history as observed. An unavailable result holds no parts to check against.
- `HISTORY_TEXT.ruleDirection` formats the band from its magnitude, so a band under 0.005% reads `±0.00%`, never `±.00%`.

## Open questions

1. **Window length.** Should the window be two years or one? A shorter window keeps the regime closer, but Last 10 fills less often. The lead's count check prints both.
2. **Trend filter.** Should the trend gate matching once the samples allow it (`trend.gate`)?
3. **Flat band.** Is ±0.25% right for every stock, or should it scale with the tick or the stock's volatility?
4. **Ordinary-volume days.** A reference with ordinary volume is still compared, within its own regime and a factor of 2. Should the panel stay silent on ordinary days, since volume is the condition of interest?
5. **Short sessions.** The 0.40× threshold and the 20-series confirmation are unvalidated. Muhurat sessions on weekends are not modelled.
6. **Official close.** If Kite never finalises the evening candle to include the closing auction, many recent closes read `differs`, and history thins out. The 13 Oct morning check decides this (COMMON D04).
