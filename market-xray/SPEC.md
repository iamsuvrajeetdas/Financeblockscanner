# Market X-Ray evidence contract — SPEC

Contract version `2`. Slices 1–4 of the build in `CLAUDE_BUILD_HANDOFF.md` §3 (slice 5 not built). This file is normative for code in `src/` and for the adapter rules in sections 11 and 13–16; `PLAN_SLICE1.md` to `PLAN_SLICE4.md`, `MASTER.md` and `STORAGE.md` hold the reviewed plans and their decision records. Where they differ, this file wins for signatures.

The library turns source rows into typed, validated, deep-frozen evidence records and gives each one honest wording. src/ has no network access and no ranking; adapters live outside src/. Fixtures are synthetic.

## 1. Rules

Rule ids prefix test names, so a failing test points at its rule.

| Id | Rule |
|---|---|
| PRICE | Prices are exact decimals `{minor, scale}` parsed by a character loop. Positive only, no signs, commas, exponents, leading zeros or trailing dot, at most 8 decimals. Never floats. |
| QTY | Quantities are non-negative safe integers with a unit (`shares` or `contracts`) and segment (`EQ` or `FUT`). Contracts are never a cash-market unit. `addQuantity` throws `UnitMismatch` when units or segments differ, and a record throws `UnitMismatch` when a quantity is not in its instrument's segment. Futures volume may be counted in contracts or underlying shares. |
| TIME | Instants are strict ISO 8601 with seconds and an explicit `Z` or `±HH:MM` offset, at most 3 fraction digits. Dates are real `YYYY-MM-DD` days. IST is a fixed +05:30 offset; volume buckets use regular continuous trading, 09:15–15:30 IST; live session phases come from `src/session.js` (SESS). Code never reads the clock: every function takes `asOf`. |
| INST | An instrument has a dated tick schedule. Every book, quote, zone and profile price is checked against the tick in force on its own date. Reported prices are exempt and keep their source precision. Futures name one contract and expiry; there is no continuous series, and context for a contract ends after its expiry. |
| REC | Constructors `make<Kind>(input)` copy their input once into plain data (so a getter cannot change a value after it is checked; cycles and nesting beyond 32 levels are refused), read declared fields only (`RECORD_FIELDS`), reject unknown keys including `__proto__`, and return registered, deep-frozen records. Availability time can never precede the event time. |
| LVL | `primaryLevel` returns one typed level: an order-book price (`book`, `observation`), a chart range (`zone`, `estimated`) or a reported price with its meaning (`execution`, `weighted_average` or `ambiguous`; `historical`). Only a book level is an active level. A reported price never becomes a book level. |
| STATE | `evidenceState` applies a fixed precedence (section 4). Reported activity needs all known versions in `ctx.related`. A correction or withdrawal is invisible until it is available at `asOf`. For a snapshot, `ctx.selector` judges coverage on the selected side only. |
| CAND | A `SetupCandidate` holds one stock, a direction, evidence known at `asOf`, and one primary level from its own evidence. Evidence and related versions must be constructed records, and evidence is limited to the display kinds (`DISPLAY_KINDS`, Unavailable included): an instrument, a setup, a history input or a comparison value is refused with `bad_enum`. A reported record counts by its latest version at `asOf`, found among both evidence and related, so a superseded or withdrawn report can never be the primary level. Evidence pointing the other way is rejected for buying and selling alike. It holds no gate, score or rank. |
| DISP | Labels come from the record kind only. Synthetic data always shows `Demo data`. `Live` appears only for a current, observed order-book snapshot or quote. Missing evidence reads `Unavailable · <reason>`, never zero. A record not yet available at `asOf` shows no content, only `Unavailable · not yet available at this time`. For an order book with a session phase, `Live` appears only in continuous trading (SESS). |
| SRC | Every source has a connection status. In fixture mode only `fixture` is connected, as `synthetic`; `npm run live` builds a live registry in which `quotes`, `depth`, `instrument-master` and `futures-quotes` are `observed`, and `daily-bars` when a store is configured. A reason that says the source answered (`no_match`, `no_data_for_instrument`, `no_contract_in_source`, `no_history_for_this_contract`) can only be built by `unavailable(…, {registry})` for a source connected in that registry. The value records that connection, and its provenance follows it, so a synthetic source's answer always shows `Demo data`. `reviveRecord` trusts a recorded connection, as it trusts every recorded field, but refuses a provenance that contradicts it. |
| FIX | Fixtures are synthetic, deterministic at `FIXTURE_AS_OF`, and cover every section 9 state this slice owns. Synthetic daily series cover every history state: full, sparse, pending, insufficient baseline, partial coverage, none comparable, unavailable and not loaded. |
| DRIFT | This file and `DATA_CONTRACT.md` stay in step with the code (checked by `test/contract-drift.test.js`). |
| PORT | `src/` is plain browser-portable ES modules: relative `./` imports only, no Node globals, no regex literals, no clock or local-time calls. |
| DEMO | `npm run demo` prints every fixture and never prints `Live`. |
| KITE | Kite Connect tooling under `adapters/kite/` keeps the API key, secret and session token in `~/.config/market-xray` (outside the repository, mode 600) or the environment, never prints the secret or token, and makes read-only calls. The account holder logs in to Kite themselves. Day candles come from `/instruments/historical/<token>/day` at about 3 requests a second at most, in chunks of at most 1,800 days (2,000 is reported). The login callback on 127.0.0.1 answers only a top-level navigation (`Sec-Fetch-Mode` `navigate`, `Sec-Fetch-Dest` `document`, when sent) whose Host is its own address. `npm run kite:morning` is the morning job (`adapters/kite/morning.js`; `--install` adds a launchd job for 07:45 IST on weekdays that opens it in Terminal): it opens the Kite login, shows a Mac notification and sends an iMessage to the address saved by `--setup` in `notify.env` (values reach `osascript` as arguments, never inside the script); its texts name the real deadline (11:00 IST, or 30 minutes after a late start); only a successful login or that deadline ends the wait; and it refreshes the instrument lists and the universe no earlier than 09:00 IST (MASTER). |
| PROBE | Probe tooling under `probe/` reads a source file passed as a path, maps rows to constructor inputs, and reports each rejected row with its error code. It is research tooling, never imported by `src/`. |
| UI | The slice 2 screen (`ui/`, section 12) shows only strings from its view model, inserted with `textContent`. Evidence wording comes from the display functions and `src/text.js`; `ui/copy.js` holds interface words only. Every row shows its primary record's `displayStatus` (in a synthetic setup, `Demo data` with that record's state, never `Live`), and a line under the header always says the setups are not qualified, not ranked and from no scan. A reported primary that is superseded or withdrawn at the screen time refuses the setup (`invalid_primary`). A missing kind reads `Unavailable · not loaded for this stock`, or `source not connected` when no source for it is connected; never zero. Each side shows at most five. `ui/` never reads the clock, and its Content-Security-Policy allows nothing beyond its own origin. The detail's Past comparisons come from `comparisonView`; the slice 4 lookup (`ui/live.html`) shows only observed records revived from the local live server, through the same section builders (`ui/sections.js`), never fixtures; its Content-Security-Policy differs from the slice 2 page only by `connect-src 'self'`. |
| MASTER | Kite instrument lists are saved one file per exchange and validity date in the gitignored `data/kite/`, with a sidecar recording how the date was set (Last-Modified, or a fetch at or after 09:00 IST not on a month's first weekday). A list's tick applies to its whole calendar month and never across a month boundary; a tick that changes within a month is refused. Tokens and universes are used only on their own date (`snapshot_date`). The default universe is every NSE equity whose tradingsymbol is the underlying of a stock future in the same day's NFO list; index futures, underlyings without an equity row and stocks with a rejected row are excluded and named; an empty universe, or one whose members changed by more than 10% of the previous snapshot's without `--accept-change`, is refused. Snapshots are sealed by a hash over list hashes and members. |
| STORE | Node storage keeps only daily bars of the universe, universe snapshots, a run log and computed history, never ticks, quotes or depth. Supabase is reached only through PostgREST in schema `market_xray` of project `zvxgvakamywpuqpwxjij`, with the secret key from `~/.config/market-xray/supabase.env` on the `apikey` header only. Every table has RLS on, no policies and no grants to `anon` or `authenticated`, which `npm run storage:check` verifies. Prices are decimal text. A series is replaced by writing a new version and switching one pointer. No store is chosen automatically; tests cannot reach a real store; `npm run storage:purge -- --yes` deletes everything. |
| SECRET | Secrets and the storage acknowledgement are typed by the user at a hidden prompt in a terminal (`npm run secret:set -- supabase`, `npm run storage:ack`), never echoed, printed or written outside `~/.config/market-xray/` (file mode 600, folder 700). Loaders refuse a settings file other users can read, and errors redact keys. |
| FETCH | `npm run bars:fetch` reads Kite day candles for the universe at about 3 requests a second at most. It keeps a candle for session D only when retrieved at or after 08:00 IST on D+1, converts floats to exact decimals without rounding, and marks the latest close `matches`, `differs` or `unchecked` against Kite's `/quote/ohlc` previous close. It detects restatements on a 14-day overlap and a weekly reconcile, and is incremental, idempotent and resumable. A restated bar keeps a `differs` mark (a split adjustment does not add a missed closing auction, so the bar stays a gap in history) and is otherwise reset to `unchecked`. A bad candle stops only its stock. Storing needs the user's acknowledgement of Kite's storage terms. |
| JOB | `npm run history` builds daily series from the store, verifies each series fingerprint, builds the calendar from the universe's bars, and caches one comparison per stock and rule version; before a rule's freeze instant it prints counts only. |
| BARS | `DailyBarSeries` holds final daily bars as exact decimals (`decimalFromFloat`: shortest round-trip text, at most 8 decimals, never rounded). Source-adjusted bars are labelled adjusted and never tick-checked; as-traded bars are tick-checked on their own date. A bar is final from 08:00 IST on the next calendar day. |
| CAL | Sessions come from the bars: one series makes every bar date a session; several make a date a session when at least half the series covering it have a bar. A session is short when the median full-session volume ratio across at least 20 series is below 0.40×; with fewer series it is only flagged as suspected and still counts. No holiday list is read. The calendar has a fingerprint. |
| FEAT | A `PriceVolumeEvent` holds one session's close and volume and features from bars at or before it only: close-to-close return in ppm; direction with a ±0.25% flat band; full-session volume against the median of the 20 preceding valid sessions within 30; the sample standard deviation of the 20 prior returns; the move in hundredths of it; and the prior 20-session trend. Integer arithmetic only; a missing input makes the features unavailable with a reason, never zero. |
| EPIS | Episodes are generated in date order: a session triggers when it enters the condition, a continuing run counts once, and an entry within 5 sessions of the previous episode is suppressed with its run. The reference session and later ones never trigger. An episode is matured when its 5th subsequent session is at or before the reference. Last 10 is the 10 most recent matured episodes and Last 5 the newest 5 of those; fewer are shown when fewer exist, and the criteria never relax. |
| BOUND | Matching sees no prices or returns: `matchEpisodes` takes only `MatchFeatures` views, and `src/matcher.js` imports none of the bar, feature, outcome or comparison modules. Its trigger decisions do not change when later sessions change (a property test). Later sessions' direction reaches the matcher only as features of those sessions, so outcomes are protected by the frozen rule: constants are frozen at an availability instant before any outcome is computed, `compareHistory` and `measureOutcomes` refuse an earlier `asOf`, and `RULE_VERSIONS` is append-only. |
| OUT | An `EventOutcome` gives the closes of the 1st, 3rd and 5th subsequent sessions and exact returns against the episode close, classified higher, lower or flat with the same band; a missing session makes only that horizon unavailable. The same-stock baseline removes only the volume condition, spans the displayed Last 10, and needs at least 20 matured episodes, else `Insufficient comparable history`. Returns are price changes before costs, never wins, probabilities or forecasts. |
| HIST | `compareHistory` is deterministic for one instrument, reference session, rule version, series fingerprint and calendar fingerprint, and reads no clock. Wording comes from `src/history-text.js`: `Daily comparison · based on <date>`; `Stale · based on <date>` when a later final bar exists; `Partial coverage · <n>/<m> sessions`; `Demo data` for synthetic history; every rupee amount says `adjusted close`. |
| SESS | Session phases come from `src/session.js` in IST: pre-open, continuous, closing auction (stocks with derivatives from 3 Aug 2026), post-close and closed, by date and instrument class. The timings are reported and proposed until checked in market hours. A day is a session only when at least half the watched stocks traded that IST date; a weekday without such trades, and any weekend session, is `unknown`. Books carry the phase at their exchange time: `Live` only in continuous trading, `Live · <phase>` in an auction or post-close, `As of <time>` when unknown, and a book in phase `closed` is stale and reads `Market closed · as of <time>`. A crossed book is accepted only in `pre_open`, `closing_auction` or `unknown`, or without a phase. |
| TICK | `adapters/kite/ticker.js` parses Kite WebSocket binary messages as documented: big-endian unsigned values, a 2-byte packet count and 2-byte lengths, packets of 8, 28, 32, 44 or 184 bytes, integer paise, epoch seconds and a 1-byte heartbeat. A length mismatch or an undocumented length is refused, never padded. |
| LIVE | `adapters/kite/live-map.js` and `live-store.js` follow section 11. They expect five levels, set `truncated` false and drop trailing empty levels. Exchange time is required and never adjusted, and receive time comes from the local clock. Prices are exact paise or checked floats. Futures quantities are in declared shares, checked against the lot. An auction's indicative price never becomes Now. A failing record is excluded with `{kind, field, code}` shown and logged, while the rest load. Nothing is stored. |
| STREAM | `adapters/kite/stream.js` holds one read-only WebSocket (subscribe and full mode only). It reconnects with capped backoff after a close or 5 s of silence, resubscribes every token, stops at the session's 06:00 IST expiry, and refuses more than 3,000 instruments. |
| SERVE | `npm run live` serves `ui/`, `src/` and same-origin JSON and event-stream endpoints on 127.0.0.1 only. It refuses foreign Host and Origin headers and cross-site fetches, serves only whitelisted files, writes nothing, and never sends a key or token to the page. The coverage line counts only quotes that are current at the payload's `asOf` and every excluded record, listed or not; a session Kite ends early reads as expired, with or without the stream. |

Further rules:

- **Read fields through `evidenceState`.** A record's own fields never say whether it is current. Callers must ask `evidenceState` with an explicit `asOf` and policy.
- **Generated wording.** No function adds identity words to a participant name. "Institutional" appears only as `institutional per <source>` when the record carries a documented classification. The institutional label will be rare until a participant-classification source is chosen.
- **Weighted averages stay weighted averages.** A source price marked `weighted_average` or `ambiguous` keeps that wording wherever it is shown.
- **Largest remainder.** Volume-profile estimation is outside this slice. A future estimator must allocate integer quantities to bins with a deterministic largest-remainder rule so bins still sum to covered quantity.
- **Trading calendar.** No calendar source is connected. Evidence freshness takes `policy.latestSessionDate`, and daily comparisons take `policy.latestFinalBarDate` (the latest session whose daily bar is final, never after `latestSessionDate`), from the caller. Neither may be later than the IST date of `asOf`. The history engine derives sessions from daily bars (CAL); live phases take the day's status from observed trading (SESS).
- **Special sessions.** Volume buckets use regular continuous trading, 09:15–15:30 IST: elapsed minutes 1–374, or null for the full session. Closing-auction buckets are not modelled, and no live volume ratio is built until the session model is confirmed in market hours (TODOS.md). Weekend sessions such as Muhurat read `unknown`.
- **Visible text.** Display strings need at least one visible character. ZWJ and ZWNJ are allowed inside text, because Indic names need them.
- **Exact is a source claim.** A `VolumeProfile` with method `exact` records what its source says. It is not verified until a trade-level adapter exists.
- **Crossed books.** A snapshot with a `sessionPhase` may cross only in `pre_open`, `closing_auction` or `unknown`; without a phase (slice 1 fixtures) a crossed book is accepted.
- **Scripts are POSIX-only.** `npm test` sets `TZ` inline and runs the suite under UTC, America/New_York and America/St_Johns. Each test is stopped after 120 s (`--test-timeout`), so a test that would hang fails the run instead.

## 2. Public API

Everything below is exported from `src/index.js`. Context arguments are one object, `ctx`; unknown `ctx` keys throw `unknown_ctx_key`. Fixtures live in `src/fixtures.js` and `src/history-fixtures.js` and are not exported. Session calendars (`SessionCalendar`), match features (`MatchFeatures`), outcome summaries (`OutcomeSummary`) and comparison results (`ComparisonResult`) are registered, deep-frozen values but not record kinds: `reviveRecord` refuses them, and a `ComparisonResult` crossing a JSON boundary is rebuilt with `reviveComparisonResult`.

| Module | Function | Signature | Returns | Throws |
|---|---|---|---|---|
| errors | `ContractError` | `new ContractError({kind, field, code, problem, got, expected, hint, id})` | error with `code`, `kind`, `field`, `id` | — |
| errors | `NotALevel` | subclass of `ContractError` | — | — |
| errors | `UnitMismatch` | subclass of `ContractError` | — | — |
| errors | `TickMisaligned` | subclass of `ContractError` | — | — |
| errors | `PriceFormatError` | subclass of `ContractError` | — | — |
| errors | `ERROR_CODES` | constant | frozen map code → meaning | — |
| codes | `REASON_CODES` | constant | reason codes for unavailable and non-current states | — |
| codes | `SITUATIONS` | constant | situations for `availabilityText` | — |
| codes | `FUTURES_REASONS` | constant | futures situations | — |
| codes | `AVAILABILITY_KINDS` | constant | `demo`, `chart`, `depth`, `institutional`, `futures` | — |
| codes | `CANDIDATE_REASON_CODES` | constant | placeholder setup reasons | — |
| codes | `RECORD_FIELDS` | constant | required and optional input fields per kind | — |
| codes | `FEATURE_REASON_CODES` | constant | reasons a session has no features: `prior_close_missing`, `baseline_missing`, `volatility_history`, `zero_volatility`, `short_session` | — |
| codes | `COMPARISON_REASON_CODES` | constant | reasons a whole comparison is unavailable: `missing_session`, `bars_refused` and the feature reasons | — |
| registry | `isRegistered` | `isRegistered(value)` | boolean: built by a constructor | — |
| price | `parsePrice` | `parsePrice(text)` | Price `{minor, scale}` | `bad_price`, `price_bounds` |
| price | `toPrice` | `toPrice(stringOrPrice)` | Price | `bad_price`, `price_bounds` |
| price | `formatPrice` | `formatPrice(price)` | plain decimal string | `bad_price` |
| price | `comparePrice` | `comparePrice(a, b)` | -1, 0 or 1 | `bad_price` |
| price | `priceEquals` | `priceEquals(a, b)` | boolean | `bad_price` |
| price | `isMultipleOf` | `isMultipleOf(price, tick)` | boolean | `bad_price` |
| price | `MAX_SCALE` | constant | 8 | — |
| quantity | `makeQuantity` | `makeQuantity({value, unit, segment})` | Quantity | `bad_quantity`, `bad_enum`, `unit_mismatch` |
| quantity | `addQuantity` | `addQuantity(a, b)` | Quantity | `unit_mismatch`, `bad_quantity` |
| quantity | `UNITS` | constant | `shares`, `contracts` | — |
| quantity | `SEGMENTS` | constant | `EQ`, `FUT` | — |
| time | `parseInstant` | `parseInstant(text)` | epoch milliseconds | `bad_timestamp` |
| time | `parseDate` | `parseDate(text)` | the same `YYYY-MM-DD` string | `bad_date` |
| time | `istDate` | `istDate(ms)` | IST calendar date | — |
| time | `dayDiff` | `dayDiff(fromDate, toDate)` | whole days | — |
| time | `formatDate` | `formatDate(date)` | `09 Oct 2026` | — |
| time | `formatTimeRelative` | `formatTimeRelative(ms, asOfMs)` | `10:42:03`, `08 Oct 15:30:00` or `31 Dec 2026 15:29:00` | — |
| time | `formatIstInstant` | `formatIstInstant(ms)` | strict ISO 8601 in IST, `2026-10-13T11:02:04.350+05:30`, with milliseconds only when not zero; round-trips through `parseInstant` | `bad_timestamp` (not a non-negative safe integer, or after 9999-12-31) |
| time | `IST_OFFSET_MS` | constant | 19,800,000 | — |
| instrument | `makeInstrument` | `makeInstrument(input)` | Instrument | REC codes, `tick_schedule` |
| instrument | `instrumentKey` | `instrumentKey(instrument)` | `NSE:EQ:HINDALCO:EQ`, with expiry for futures | — |
| instrument | `tickSizeOn` | `tickSizeOn(instrument, date)` | Price | `tick_schedule` |
| text | `formatLevel` | `formatLevel(level)` | `₹686.40`, `₹684.00–₹686.40`, `₹1,234.5678 weighted average` | — |
| text | `groupIndian` | `groupIndian(digits)` | `1,20,000` | — |
| evidence | `CONTRACT_VERSION` | constant | `'2'` | — |
| evidence | `RECORD_KINDS` | constant | the fourteen kinds implemented in slices 1 and 3 | — |
| evidence | `PROPOSED_POLICY` | constant | default freshness ages (proposed, unvalidated) | — |
| evidence | `SESSION` | constant | NSE regular session times | — |
| evidence | `makeQuote` | `makeQuote(input)` | Quote | REC codes |
| evidence | `makeChartZone` | `makeChartZone(input)` | ChartZone | REC codes, `time_order`, `inverted_range` |
| evidence | `makeLiquiditySnapshot` | `makeLiquiditySnapshot(input)`; optional `sessionPhase` from `SESSION_PHASES` | LiquiditySnapshot | REC codes, `unordered_levels`, `duplicate_level`, `coverage_invalid`, `unit_mismatch`, `crossed_book` (a crossed or locked book in `continuous`, `post_close` or `closed`) |
| evidence | `makeInstitutionalActivity` | `makeInstitutionalActivity(input)` | InstitutionalActivity; `sourceLink` stored in canonical form | REC codes, `bad_link`, `bad_supersedes`, `unit_mismatch` |
| evidence | `makeVolumeProfile` | `makeVolumeProfile(input)` | VolumeProfile | REC codes, `bins_invalid`, `unit_mismatch` |
| evidence | `makeVolumeContext` | `makeVolumeContext(input)` | VolumeContext | REC codes, `bucket_mismatch`, `unit_mismatch` |
| evidence | `makeInstrumentContext` | `makeInstrumentContext(input)` | InstrumentContext | REC codes, `instrument_mismatch`, `unit_mismatch`, `time_order` |
| evidence | `makeSetupCandidate` | `makeSetupCandidate(input)` | SetupCandidate with `primaryLevel` | CAND codes, `unvalidated_record` |
| evidence | `unavailable` | `unavailable(missingKind, reasonCode, {provenance, registry})`; `registry` is required for reasons that say the source answered | Unavailable value. Provenance defaults to observed, or, for those reasons, to the recorded `sourceConnection` | `bad_enum`, `ctx_required` |
| evidence | `deriveSourceEventId` | `deriveSourceEventId({publication, rowOrdinal, participant})` | deterministic id from publication identity when the source has none | `bad_type`, `missing_field`, `unknown_field`, `unsafe_text`, `bad_quantity` |
| evidence | `availabilityTime` | `availabilityTime(record)` | the instant the record became known, or null for an Unavailable value | `unvalidated_record` |
| evidence | `isKnownAsOf` | `isKnownAsOf(record, asOf)` | boolean, inclusive; always true for an Unavailable value | `unvalidated_record`, `bad_timestamp` |
| evidence | `primaryLevel` | `primaryLevel(record, {selector?})` | Level | `selector_required`, `not_a_level` |
| evidence | `isActiveBookLevel` | `isActiveBookLevel(level)` | boolean | `unvalidated_record` |
| evidence | `evidenceState` | `evidenceState(subject, {asOf, policy, related?, selector?})`; `selector` only for a snapshot; a `HistoricalMatchSet` needs `policy.latestFinalBarDate` | `{state, reason, demo}` | `ctx_required`, `time_order`, `related_required`, `mismatched_event`, `duplicate_version`, `not_display_kind` (any kind that is not a display kind: `Instrument`, `SetupCandidate`, `DailyBarSeries`, `PriceVolumeEvent`, `ComparisonDefinition`, `EventOutcome`, and the registered history views `ComparisonResult`, `MatchFeatures`, `SessionCalendar`, `OutcomeSummary`), `unknown_ctx_key`; a bad selector throws `bad_enum`, `bad_quantity` or `unknown_field` |
| evidence | `chainId` | `chainId(record)` | the source event a version belongs to | — |
| evidence | `validateVersionChain` | `validateVersionChain(records)` | versions with copies of one record collapsed | `bad_type`, `bad_enum`, `duplicate_version` |
| evidence | `resolveAsOf` | `resolveAsOf(versions, chainId, asOf)` | highest version available at `asOf`, or null | as `validateVersionChain` |
| evidence | `volumeRatio` | `volumeRatio(context)` | `{status:'ok', tenths}` or `{status:'unavailable', reasonCode}` | `bad_enum` for a record that is not a VolumeContext |
| evidence | `bucketEnd` | `bucketEnd(sessionDate, bucket)` | epoch milliseconds | — |
| evidence | `recordToInput` | `recordToInput(record)` | plain input the constructor accepts; a setup keeps its evidence and related records | `unvalidated_record` |
| evidence | `reviveRecord` | `reviveRecord(jsonOrPlain)` | a new registered record; a setup's nested records are revived too | REC codes, `bad_type`, `bad_enum` |
| display | `evidenceLabel` | `evidenceLabel(subject, {selector?})`; `selector` only for a snapshot | label string | `selector_required`, `unknown_ctx_key`, `not_display_kind` |
| display | `evidenceParts` | `evidenceParts(subject, {asOf, selector?})` | `{label, tag, segments:[{role, text}]}`; `tag` is null when nothing is shown | `ctx_required`, `selector_required`, `unknown_ctx_key`, `not_a_level`, `not_display_kind`, `unvalidated_record`; a bad selector side throws `bad_enum` |
| display | `evidenceLine` | `evidenceLine(subject, {asOf, selector?})` | segment texts joined with ` · ` | as `evidenceParts` |
| display | `stateText` | `stateText(stateResult, subject, {asOf, selector?})`; `stateResult` must be what `evidenceState` returned for this subject | state wording, empty for a current quote or a current book in continuous trading | `bad_enum`, `ctx_required`, `not_display_kind` |
| display | `statusParts` | `statusParts(subject, {asOf, policy, related?, selector?})` | `{status, demo, stateText}` | as `evidenceState` |
| display | `displayStatus` | `displayStatus(subject, {asOf, policy, related?, selector?})` | status string | as `evidenceState` |
| sources | `SOURCE_REGISTRY` | constant | fixture-mode registry of all 14 sources | — |
| sources | `SOURCE_IDS` | constant | source ids | — |
| sources | `connectionFor` | `connectionFor(availabilityKind, registry)` | the strongest connection among the availability kind's sources (`futures`: `futures-eod`, `futures-quotes`); `synthetic` in fixture mode | — |
| sources | `sourceConnectionFor` | `sourceConnectionFor(recordKind, registry)` | the strongest connection among the sources that can answer for a record kind (DATA_CONTRACT.md); `synthetic` in fixture mode | `ctx_required` |
| sources | `availabilityText` | `availabilityText(kind, situation, registry)` or `availabilityText(unavailableValue, registry)` | required wording | `ctx_required`, `bad_enum` |
| sources | `makeSourceRegistry` | `makeSourceRegistry({mode, connections})` | registry | `bad_type`, `missing_field`, `unknown_field`, `bad_enum` |
| session | `SESSION_PHASES` | constant | `pre_open`, `continuous`, `closing_auction`, `post_close`, `closed`, `unknown` | — |
| session | `AUCTION_PHASES` | constant | `pre_open`, `closing_auction`: the phases in which a book may cross | — |
| session | `DAY_STATUSES` | constant | `session`, `closed`, `unknown` | — |
| session | `CAS_START_DATE` | constant | `'2026-08-03'`, the first reported Closing Auction Session day | — |
| session | `sessionWindows` | `sessionWindows({segment, casEligible}, onDate)` | `{model, windows:[{phase, start, end}]}`, half-open epoch milliseconds in IST; a weekend has none | `bad_enum`, `bad_type`, `unknown_field`, `missing_field`, `bad_date` |
| session | `sessionPhaseAt` | `sessionPhaseAt({segment, casEligible}, ms, dayStatus)` | `{phase, model}`: `closed` on a closed day, `unknown` on an unknown day or a weekend session, else the window containing `ms` or `closed` | as `sessionWindows`, `bad_timestamp` |
| session | `classifyDay` | `classifyDay({date, tradedCount, watchedCount, closedDates?})` | `session` when at least half the watched stocks traded on the date; a listed closed date or a quiet weekend is `closed`; a quiet weekday is `unknown` | `bad_date`, `bad_quantity`, `bad_type`, `missing_field`, `unknown_field` |
| bars | `makeDailyBarSeries` | `makeDailyBarSeries(input)` | DailyBarSeries of 1–2,600 final bars | REC codes, `bar_invalid`, `time_order`, `bad_quantity`, `availability_before_event`, `tick_misaligned` (as-traded bars only) |
| bars | `decimalFromFloat` | `decimalFromFloat(value, {maxScale?})` | the shortest round-trip decimal text of a positive float, at most `maxScale` decimals (default 2; at most `MAX_BAR_SCALE`), never rounded | `float_price`; `bad_enum` for a `maxScale` outside 0–8 |
| bars | `barRowsFingerprint` | `barRowsFingerprint(rows)` | 16 hex characters over `date,open,high,low,close,volume` lines, prices at their own scale | `bad_price`, `bad_type` |
| bars | `barSeriesFingerprint` | `barSeriesFingerprint(series)` | the same fingerprint over a series' bars | `unvalidated_record`, `bad_enum` |
| bars | `barFinalAt` | `barFinalAt(date)` | epoch milliseconds of 08:00 IST on the next calendar day | `bad_date` |
| bars | `PRICE_BASES` | constant | `source_adjusted`, `as_traded` | — |
| bars | `MAX_BAR_SCALE` | constant | 8 | — |
| bars | `MAX_BAR_VOLUME` | constant | 10,000,000,000,000 shares | — |
| bars | `DAY_BAR_FINAL_AFTER` | constant | `{days: 1, hour: 8, minute: 0}` | — |
| calendar | `buildSessionCalendar` | `buildSessionCalendar(seriesList, {asOf, definition})` | a registered `SessionCalendar` `{basis, sessions, shortSessions, seriesCount, fingerprint, asOf}`; not a display kind | `bad_type`, `unvalidated_record`, `series_mismatch`, `not_known_at_asof` |
| calendar | `latestBarSession` | `latestBarSession(calendar)` | the last session, or null | `unvalidated_record`, `bad_enum` |
| comparison-definition | `makeComparisonDefinition` | `makeComparisonDefinition(input)` | ComparisonDefinition | REC codes, `bad_enum`, `episode_invalid`; a published rule version with a moved freeze instant throws `bad_enum` |
| comparison-definition | `PROPOSED_COMPARISON` | constant | rule `hist-daily-1`, frozen at 2026-10-13T00:00:00+05:30 (section 15) | — |
| comparison-definition | `HISTORY_RULE_VERSION` | constant | `'hist-daily-1'` | — |
| comparison-definition | `RULE_VERSIONS` | constant | append-only list of published rules with their freeze instants | — |
| features | `makePriceVolumeEvent` | `makePriceVolumeEvent(input)` | PriceVolumeEvent; every derived number is recomputed | REC codes, `feature_invalid`, `availability_before_event`, `unit_mismatch` |
| features | `buildPriceVolumeEvents` | `buildPriceVolumeEvents({series, calendar, definition, asOf})` | one event per calendar session with a final bar, in session order | `series_mismatch`, `unvalidated_record`, `not_known_at_asof` |
| features | `matchFeatures` | `matchFeatures(events)` | registered `MatchFeatures` views with no prices, returns or volumes | `series_mismatch`, `unvalidated_record` |
| matcher | `makeHistoricalMatchSet` | `makeHistoricalMatchSet(input)` | HistoricalMatchSet | REC codes, `episode_invalid`, `selection_invalid`, `time_order` |
| matcher | `matchEpisodes` | `matchEpisodes({instrument, features, referenceId, calendar, definition, cohort, asOf, windowFrom?})`; `cohort` is `matched` or `baseline` | HistoricalMatchSet; never sees outcomes, so it is allowed before the freeze | `bad_type`, `bad_enum`, `series_mismatch` |
| outcomes | `makeEventOutcome` | `makeEventOutcome(input)` | EventOutcome | REC codes, `outcome_invalid`, `availability_before_event` |
| outcomes | `measureOutcomes` | `measureOutcomes({matchSet, series, calendar, definition, asOf, scope})`; `scope` is `selected` or `matured` | EventOutcomes; a missing session makes only that horizon unavailable | `time_order` (before the rule's freeze), `series_mismatch` |
| outcomes | `summarizeOutcomes` | `summarizeOutcomes({outcomes, episodeIds, definition})` | a registered `OutcomeSummary`: per horizon the count, higher, lower and flat, and median, minimum and maximum in ppm (null when no close) | `series_mismatch` |
| history-state | `matchSetState` | `matchSetState(matchSet, {asOfMs, policy})` | `{state, reason}`: unavailable before `availableAt`, stale, partial, else historical (`daily_comparison`) | `ctx_required` (no `latestFinalBarDate`), `bad_type` |
| comparison | `compareHistory` | `compareHistory({series, calendar, definition, asOf, policy, referenceDate?})` | a registered `ComparisonResult` with `status` `ok` or `unavailable` (reason in `COMPARISON_REASON_CODES`); not a display kind | `time_order` (before the freeze, or a reference not final at `asOf`), `series_mismatch`, `ctx_required` |
| comparison | `countComparable` | `countComparable({series, calendar, definition, asOf, policy, referenceDate?, windowYears?})` | matched and baseline counts and the search window; never outcomes, so allowed before the freeze | as `compareHistory`, without the freeze check |
| comparison | `comparisonUnavailable` | `comparisonUnavailable({instrument, definition, asOf, reasonCode, provenance, sourceId, referenceDate?})` | an unavailable ComparisonResult | `bad_enum`, REC codes |
| comparison | `historyCacheKey` | `historyCacheKey({instrument, referenceDate, ruleVersion, seriesFingerprint, calendarFingerprint})` | `hist:<instrumentKey>:<date>:<rule>:<seriesFp>:<calFp>:hist-engine-1`; a null `referenceDate` is written `-` | `missing_field`, `unknown_field`, `bad_type`, `bad_date`, `unsafe_text` |
| comparison | `reviveComparisonResult` | `reviveComparisonResult(jsonOrPlain)` | a new registered ComparisonResult; nested records are rebuilt and the cache key and summaries recomputed | REC codes, `series_mismatch` |
| comparison | `HISTORY_ENGINE_VERSION` | constant | `'hist-engine-1'` | — |
| comparison-display | `comparisonView` | `comparisonView(result, {asOf, policy})` | a deep-frozen view of plain strings for the Past comparisons panel (status, reference, searched and found lines, Last 5 and Last 10 tables, baseline, pending, examples, rules, caveat) | `unvalidated_record`, `time_order`, `ctx_required` |

Display strings are plain text. Renderers must insert them with `textContent`, never as HTML. Records are plain data and can cross a worker or HTTP boundary as JSON; the receiver must call `reviveRecord` before using them.

## 3. Labels and lines

| Kind | Label | Example line |
|---|---|---|
| `LiquiditySnapshot` bid / ask | Buy orders / Sell orders | `Visible · 24,000 shares · as of 10:44:50` |
| `LiquiditySnapshot`, empty side | No visible buy orders / No visible sell orders | `Visible · as of 10:44:57` |
| `LiquiditySnapshot`, empty side the source truncated | Buy orders / Sell orders | `Unavailable · source truncated the depth · as of 10:44:50` |
| Any record not yet available at `asOf` | its usual label | `Unavailable · not yet available at this time` |
| `ChartZone` | Chart zone | `Estimated · zone-rule-0 · confirmed 09:45:00` |
| `InstitutionalActivity` | Reported buy / Reported sell / Reported transaction / Reported holding | `Reported · Example Growth Fund (synthetic) · 07 Oct 2026 · published same day` |
| `VolumeProfile` | Traded volume | `Exact trades · 08 Oct 2026 09:15–15:30` or `Estimated from 1-minute bars · …` |
| `Quote` | Now | `₹689.80 · as of 10:44:58` |
| `VolumeContext` | Volume | `2.8× usual · median of 20 prior sessions at 90 min · as of 10:45:00` |
| `InstrumentContext` | Futures context | `HINDALCO 28 Oct 2026 FUT · volume 4,210 contracts · OI 18,940 contracts · as of 08 Oct 15:30:00` |
| `HistoricalMatchSet` | Past comparisons | `Daily comparison · based on 09 Oct 2026 · 7 comparable episodes · 7 with all outcomes · 0 pending` |
| `Unavailable` | the missing kind's label | `Unavailable · source not connected` |

Quantities use Indian digit grouping. Book, quote, zone and profile prices show at least the tick's decimals; reported prices keep their source precision. The volume ratio is rounded half-up to tenths on integers.

## 4. States

Precedence, first match wins: unavailable, superseded, expired, stale, partial, historical, current.

| State | When | Status wording |
|---|---|---|
| unavailable | an `Unavailable` value; not yet available at `asOf`; volume baseline missing or zero; the latest version is withdrawn; futures context after its contract's expiry date; a comparison whose reference has no bar or no features | `Unavailable · <reason>` or `Withdrawn by source` |
| superseded | a later version of the same report is available at `asOf` | `Superseded by version <n>` |
| expired | a zone's invalidation or expiry is at or before `asOf` | `Expired zone · <date>` |
| stale | depth or quote older than its limit; futures older than its limit; volume from a session before the latest completed one; an intraday volume bucket older than its limit, on any day (a full-session bucket for the latest session never ages out); an observed book in phase closed (`Market closed · as of <time>`); a comparison based on a session before the latest final bar (`Stale · based on <date>`) | `Stale · as of <time>`, `Market closed · as of <time>` or `Stale · based on <date>` |
| partial | depth truncated by the source (on the selected side, when a selector is given); coverage below expected; profile covered below total; a comparison searched over fewer sessions with data than sessions | `Partial coverage · <observed>/<expected> <unit>`; with no selector, depth names each side: `Partial coverage · sell side 3/5 levels` |
| historical | reported activity; a volume profile; a comparison (`Daily comparison · based on <date>`) | `Historical · <event date or window>` or `Daily comparison · based on <date>` |
| current | none of the above | `Live` (observed quote, or observed book in continuous trading or without a phase), `Live · <phase>` (pre-open auction, closing auction, post-close session), `As of <time>` (phase unknown, futures, volume), `Active zone`, or empty |

A book in phase `closed` is stale whatever its age, with reason `market_closed`. A `HistoricalMatchSet` is judged with `policy.latestFinalBarDate`, which is required for it (`ctx_required`). Age limits are strict: a record exactly at its limit is still fresh. `PROPOSED_POLICY` ages are proposed and unvalidated: depth 60 s, quote 60 s, futures 26 h, intraday volume 15 min. Any synthetic subject prefixes its status with `Demo data`.

A thin book side, or an empty side at a circuit limit, is a real observation and not partial. Only the source's truncation flag makes depth partial.

## 5. Throw or unavailable

| Situation | Result |
|---|---|
| Malformed input: bad price, naive timestamp, unknown or missing field, misaligned tick | throw `ContractError` at construction |
| The source is not connected or has no data for the stock | `unavailable(kind, reason)`, shown as `Unavailable · <reason>` |
| Volume baseline missing or zero | a valid `VolumeContext` whose state is unavailable |
| Evidence not yet available at `asOf` | state unavailable (`not_yet_available`); inside a setup, throw `not_known_at_asof` |
| A report later withdrawn | state unavailable (`withdrawn`); as a setup's primary, throw `invalid_primary` |
| An order-book level asked for without a side and index | throw `selector_required` |
| A level asked of a record with no single price | throw `NotALevel` |
| A plain object or JSON copy passed where a record is expected | throw `unvalidated_record`; use `reviveRecord` at a JSON boundary |
| A "source answered" reason for a disconnected source, or without a registry | throw `bad_enum` or `ctx_required` from `unavailable` |
| Futures context read after its contract expired | state unavailable (`contract_expired`) |
| `policy.latestSessionDate` later than the date of `asOf` | throw `time_order` |
| A state result passed with a different subject | throw `bad_enum` from `stateText` |
| A dated instrument list, universe or token used for a date it does not cover | throw `snapshot_date` |
| A crossed or locked book outside an auction phase | throw `crossed_book` |
| A float price that is not exact within its allowed decimals | throw `float_price` |
| A bar with high below its open, close or low | throw `bar_invalid` |
| A comparison whose reference is missing, featureless or whose bars failed their check | an unavailable ComparisonResult |
| Fewer comparable episodes than 5 or 10 | show the ones that exist with the count; never pad |
| Fewer than 20 matured baseline episodes | `Insufficient comparable history` with the count |
| Records from different series, calendars or rule versions | throw `series_mismatch` |
| A live record that fails construction | excluded by the adapter; the lookup shows `Unavailable · failed the record check` and `{kind, field, code}` |

## 6. Error codes

Every message reads `<kind>.<field>: <problem> (got <value>, expected <rule>). Fix: <hint> See SPEC.md#err-<code>`, plus `[id <record id>]` when known, including for errors in nested fields. The offending value, field path and id are capped at 80 characters, and the problem, expected and hint texts at 200. Control, line-separator, bidi and invisible format characters are escaped everywhere. The error object carries `code`, `kind`, `field` and `id`, escaped the same way.

| Code | Meaning |
|---|---|
| <a id="err-missing_field"></a>`missing_field` | A required field is missing. |
| <a id="err-unknown_field"></a>`unknown_field` | The input has a field this record does not accept. |
| <a id="err-bad_type"></a>`bad_type` | A field has the wrong type. |
| <a id="err-bad_enum"></a>`bad_enum` | A field has a value outside its allowed set. |
| <a id="err-bad_price"></a>`bad_price` | A price string is not a plain positive decimal. |
| <a id="err-price_bounds"></a>`price_bounds` | A price is too large or has too many decimal places. |
| <a id="err-bad_quantity"></a>`bad_quantity` | A quantity is not a safe integer in range. |
| <a id="err-unit_mismatch"></a>`unit_mismatch` | Quantities with different units or segments were combined. |
| <a id="err-bad_timestamp"></a>`bad_timestamp` | A timestamp is not strict ISO 8601 with an explicit offset. |
| <a id="err-bad_date"></a>`bad_date` | A date is not a real YYYY-MM-DD calendar date. |
| <a id="err-time_order"></a>`time_order` | Times are out of order, inside one record or between asOf and the policy. |
| <a id="err-availability_before_event"></a>`availability_before_event` | A record claims to be available before the event it describes. |
| <a id="err-tick_misaligned"></a>`tick_misaligned` | A price is not a whole multiple of the tick in force on its date. |
| <a id="err-tick_schedule"></a>`tick_schedule` | The tick schedule is malformed or does not cover the date. |
| <a id="err-inverted_range"></a>`inverted_range` | A range has its low at or above its high. |
| <a id="err-unordered_levels"></a>`unordered_levels` | Order-book levels are not in price order. |
| <a id="err-duplicate_level"></a>`duplicate_level` | Two order-book levels share a price. |
| <a id="err-bins_invalid"></a>`bins_invalid` | Volume-profile bins are not sorted, contiguous and reconciled. |
| <a id="err-coverage_invalid"></a>`coverage_invalid` | A coverage object is malformed or inconsistent. |
| <a id="err-bucket_mismatch"></a>`bucket_mismatch` | Volume buckets, units or segments do not match. |
| <a id="err-unsafe_text"></a>`unsafe_text` | A display string has control, line-separator, bidi or invisible format characters, or is too long. |
| <a id="err-bad_link"></a>`bad_link` | A link is not an https URL. |
| <a id="err-not_a_level"></a>`not_a_level` | This record has no single price level to show. |
| <a id="err-selector_required"></a>`selector_required` | An order-book snapshot needs a side and level selector. |
| <a id="err-ctx_required"></a>`ctx_required` | A required context key is missing. |
| <a id="err-unknown_ctx_key"></a>`unknown_ctx_key` | The context has a key no function accepts. |
| <a id="err-related_required"></a>`related_required` | Reported activity needs its related versions to judge corrections. |
| <a id="err-unvalidated_record"></a>`unvalidated_record` | The object was not created by a Market X-Ray constructor. |
| <a id="err-duplicate_version"></a>`duplicate_version` | Two records claim the same version of one source event. |
| <a id="err-bad_supersedes"></a>`bad_supersedes` | A correction points at a version that is not older. |
| <a id="err-mismatched_event"></a>`mismatched_event` | A related version belongs to a different source event. |
| <a id="err-instrument_mismatch"></a>`instrument_mismatch` | Evidence belongs to a different instrument. |
| <a id="err-direction_mismatch"></a>`direction_mismatch` | Evidence points the opposite way to the setup. |
| <a id="err-invalid_primary"></a>`invalid_primary` | The setup primary level is missing, side-less, price-less or replaced. |
| <a id="err-not_known_at_asof"></a>`not_known_at_asof` | Evidence was not yet available at the as-of time. |
| <a id="err-not_display_kind"></a>`not_display_kind` | This kind has no display line. |
| <a id="err-snapshot_date"></a>`snapshot_date` | A dated instrument list or universe snapshot was used for a date it does not cover. |
| <a id="err-duplicate_key"></a>`duplicate_key` | Two entries in one list or snapshot share a key that must be unique. |
| <a id="err-crossed_book"></a>`crossed_book` | An order book's best bid is at or above its best ask outside an auction phase. |
| <a id="err-float_price"></a>`float_price` | A binary float cannot become an exact decimal within the allowed scale. |
| <a id="err-bar_invalid"></a>`bar_invalid` | A daily bar has an open, high, low or close outside its own range. |
| <a id="err-feature_invalid"></a>`feature_invalid` | Session features disagree with the inputs they were computed from. |
| <a id="err-episode_invalid"></a>`episode_invalid` | Episodes are out of order, break the cooldown, or fall outside the search window. |
| <a id="err-selection_invalid"></a>`selection_invalid` | The last-5 or last-10 selection is not the most recent matured episodes. |
| <a id="err-outcome_invalid"></a>`outcome_invalid` | An outcome date, return or classification disagrees with its closes. |
| <a id="err-series_mismatch"></a>`series_mismatch` | Records come from different bar series, calendars or rule versions. |

## 7. Glossary

| Concept | Record kind | Source id | Availability kind | Label |
|---|---|---|---|---|
| Now price | `Quote` | `quotes` | — | Now |
| Visible orders | `LiquiditySnapshot` | `depth` | `depth` | Buy orders / Sell orders / No visible buy orders / No visible sell orders |
| Chart zone | `ChartZone` | `daily-bars`, `intraday-bars` | `chart` | Chart zone |
| Reported institutional activity | `InstitutionalActivity` | `institutional-disclosures`, `participant-classification` | `institutional` | Reported buy / Reported sell / Reported transaction / Reported holding |
| Traded volume at price | `VolumeProfile` | `trade-level-volume`, `intraday-bars` | — | Traded volume |
| Unusual volume | `VolumeContext` | `intraday-bars`, `daily-bars` | — | Volume |
| Futures context | `InstrumentContext` | `futures-eod`, `futures-quotes` | `futures` | Futures context |
| Stock or futures contract | `Instrument` | `instrument-master` | — | — |
| Setup | `SetupCandidate` | `fixture` | — | — |
| Daily bars | `DailyBarSeries` | `daily-bars` | — | — |
| Session features | `PriceVolumeEvent` | `daily-bars` | — | — |
| Comparison rules | `ComparisonDefinition` | `daily-bars` | — | — |
| Past comparisons | `HistoricalMatchSet` | `daily-bars` | — | Past comparisons |
| Episode outcome | `EventOutcome` | `daily-bars` | — | — |
| Missing evidence | `Unavailable` | — | `depth`, `institutional`, `futures`, `chart` | Visible orders / Reported activity / Futures context / Chart zone |
| Demo data | — | `fixture` | `demo` | — |

Correction fields are `sourceVersion` and `supersedesSourceVersion` (the source's numbering), distinct from `ruleVersion` (our rule). A correction whose derived id differs from the original names it with `supersedesSourceEventId`.

## 8. DESIGN.md §9 state owners

| State | Owner | How this slice supports it |
|---|---|---|
| Fixture/demo | slice 1 | `Demo data` on every synthetic subject |
| Partial coverage | slice 1 | partial state with counts |
| Stale/disconnected | slice 1 | stale state with time |
| No institutional match | slice 1 | `availabilityText`, connected sources only |
| Chart-only | slice 1 | `Chart data only`, shown on the row in slice 2 when a chart zone is the primary and no order-book or reported record exists |
| Estimated profile | slice 1 | `Estimated from <resolution> bars` |
| No futures coverage | slice 1 | `Futures context unavailable · <reason>` |
| Loading | slice 2 | static skeleton rows with no digits; a failed load replaces them with a visible error |
| Search with no match | slice 2 | `No demo setups match "<query>"` and a clear-search button |
| Sparse / pending history | slice 3 | found, matured and pending counts; fewer than five shown unpadded; pending listed separately; `Insufficient comparable history` for a baseline under 20; partial coverage for gaps |
| Live | slice 4 | `Live`, `Live · <phase>`, `As of` and `Market closed` from observed Kite quotes and books in the lookup (section 16) |
| Fewer than five, No matches, Outside shortlist | slice 5 | — |

## 9. Proposed, not implemented

Confirmed scope: stocks first, futures volume and open interest as context, options later. The scanner monitors the chosen universe and shows up to five buying and five selling setups. Sectors are context only and never change eligibility or rank.

Proposed for slice 5, unvalidated: eligibility needs a valid zone when one is used, fresh adequate coverage, unusually high comparable volume, declared tradability rules and a nearby level supported by the chosen evidence type. Thresholds, lookbacks, tick or ATR distance and level grouping must be written here, marked proposed, before live integration. Ranking within each side keeps the existing transparent relative-volume order. Scope applies before each side's cap of five. No confidence or profitability score.

Implemented in slice 3 with proposed constants (rule `hist-daily-1`, frozen 2026-10-13T00:00:00+05:30, PLAN_SLICE3.md). Thresholds were chosen from session and episode counts before any outcome was computed. History never changes eligibility or rank.

## 10. Why this exists (non-normative)

Depth and bulk-deal data already exist in broker apps and free screeners. The product's difference is the combination: typed evidence, a shortlist of five buying and five selling setups, and same-stock history after 1, 3 and 5 trading days.

Most order-flow tools blur what was traded, what is resting in the book, what a chart suggests and what was reported days later. This contract keeps those four apart in the types themselves, so a chart zone cannot read as orders, a reported average cannot become a live price, and an empty source cannot read as zero.

## 11. Adapter rules from the slice 1b probe (proposed)

These rules come from the source documentation read in PROBE_1B.md and from the Kite responses checked on 12 Oct 2026. The slice 4 adapters follow them; `probe/` applies them where it can.

- **Depth coverage.** Broker feeds send a fixed level count with no truncation flag. Set `expected` to that count and `truncated` to false unless the source flags truncation, and drop zero-filled levels.
- **Exchange and receive time.** A book with no documented exchange time (DhanHQ 20/200-level depth; DhanHQ 5-level, whose only time is a last-trade time; Upstox, whose tick time has an undocumented clock) is not loaded unless the operator declares the mapping as a stated assumption: the time is required and never guessed. Stamp `receiveTime` from a synchronised clock, and reject a book whose exchange time is after its receive time; never adjust either time.
- **Prices from floats.** Parse decimal text where the source sends it. Accept a binary float (float64 from REST and candles, float32 from DhanHQ's feed) only when it lies within 1% of a tick of a price on the tick grid, which covers float32 rounding across NSE's tick bands, and reject anything else. Daily bars (source-adjusted Kite candles) are not tick-checked: a float becomes the exact decimal of its shortest round-trip text, with at most 8 decimals and never rounded; anything else refuses that stock's candles. The tick-grid tolerance for quotes and depth is capped at the smaller of 1% of a tick and 0.5 paise.
- **Times without an offset.** Treat them as IST: append `+05:30`, and normalise `+0530` to `+05:30`.
- **Units.** Take each quantity's unit from the source's documentation, or have the operator declare it, separately for futures volume and open interest. Futures units are undocumented for every source and may differ between sources, so they are never guessed.
- **Daily bars.** A bhavcopy row has no last-trade time, so it never becomes a `Quote`. It loads as an `Instrument` and a full-session `VolumeContext`.
- **Deal disclosures.** NSE bulk and block prices map to `ambiguous`; publication is `inferred_end_of_day`; ids are derived and `correctionsLinkable` is false; re-fetch and compare, because rows can change after release.
- **Tick schedules.** Kite's instrument list is saved daily (MASTER.md). A list's tick applies to its whole calendar month, per NSE's reported monthly review, and never across a month boundary; a mid-month change is refused. HINDALCO's 2026 candles show its tick moving between ₹0.05 and ₹0.10 four times, always on a month's first trading day.
- **Access and storage.** NSE's website terms reportedly bar automated collection. Adapters use broker APIs on the account holder's own account. Kite's terms bar databases and permanent copies of API content, history included, unless Zerodha permits it, limit use to India, and bar passing content to third parties (documented, kite.trade/terms). On 12 Oct 2026 the user chose private Supabase storage. Section 14 keeps it minimal (daily bars of the universe, universe snapshots, a run log and computed history; never ticks, quotes or depth), private (RLS, secret key only, an Indian region recorded), acknowledged by the user, and deletable with one command. Written permission from Zerodha is not held (STATUS.md). Zerodha's docs recommend storing the instrument list. The PostgREST client and the anon probe never follow redirects (`redirect: 'error'`), so a key is sent only to the project host.
- **Kite WebSocket.** Full mode only; integer paise; epoch seconds; `close` is the previous close and is not loaded.
- **Kite REST quote.** `timestamp` is the book time; `last_trade_time` is the quote time; `average_price`, `indicative_close_price` and `total_imbalance_qty` are not loaded.
- **Futures units (Kite).** Declared `shares`; a value that is not a whole number of lots is refused.
- **Session phase.** Set by adapters at the book's exchange time.
- **Day candles.** A same-evening candle is not final; the close is checked the next day.
- **Stored price text.** Bar fingerprints hash prices at their own scale (`882.5` and `882.50` differ), so a store must return the price text exactly as `decimalFromFloat` produced it; the Supabase `price_text` domain and the local JSON store both do. A store that padded prices on read-back would fail every fingerprint check (`bars_refused`).

## 12. Slice 2 screen

`ui/index.html` is a static page over the evidence core, on synthetic fixtures only (`PLAN_SLICE2.md`). Run `npm run ui` and open `http://127.0.0.1:4174/ui/`.

| Module | Role |
|---|---|
| `ui/model.js` | `buildScreen({asOf, policy, registry, setups, query?})` and `buildDetail(setup, {asOf, policy, registry, history?})` return deep-frozen plain objects of display strings. Browser-portable, no DOM, no clock. Throws `ContractError` for unknown or missing input keys, a non-record setup, a setup built after `asOf` (`time_order`), a reported primary superseded or withdrawn at `asOf` (`invalid_primary`), duplicate setup ids, or an observed setup under a fixture-mode registry (`bad_enum`). `history` must be a registered `ComparisonResult` for the setup's stock, or an `Unavailable` value for `HistoricalMatchSet` (else `unvalidated_record` or `bad_enum`), of the setup's provenance and never observed under a fixture registry (`bad_enum`), for the same stock (`instrument_mismatch`) and available at `asOf` (`time_order`). |
| `ui/sections.js` | The evidence-section builders shared by `ui/model.js` and the live lookup, moved verbatim from `ui/model.js`; UI-42 proves the outputs are identical. |
| `ui/history-render.js` | `historyBody(doc, view)`: the Past comparisons body from a `comparisonView` result, with `textContent` only; imports nothing. |
| `ui/live.html`, `ui/live-boot.js`, `ui/live-main.js`, `ui/live-model.js`, `ui/live-render.js`, `ui/live-copy.js`, `ui/live.css` | The slice 4 lookup (section 16): revives observed records from the local server, refuses synthetic records, fixture registries and another stock's records, and renders them with `ui/sections.js` and `ui/history-render.js`. |
| `ui/render.js` | `renderScreen(doc, screen)` and `renderDetail(doc, container, detail)` build DOM with `createElement` and `textContent` only. |
| `ui/copy.js` | Interface words: headings, buttons, notes, section titles that are not evidence kinds, source display names. |
| `ui/main.js`, `ui/boot.js` | The only modules that load fixtures (`ui/main.js` alone imports `src/history-fixtures.js`); wiring for search, the phone focus buttons and the detail dialog; a visible error when the modules never start. |

- **Rows.** Ticker; `Now` price with its time and any non-current state; the primary record's label, `formatLevel` of the setup's level styled by liveness (book observation, chart estimate, historical report), evidence line and `displayStatus`; `Chart data only` when it applies; the volume line. A volume ratio shows only while its context is current, always with its `as of` time; otherwise the row shows the context's state and the ratio stays in the detail. The row and every section show the same record of each kind: the primary when it is of that kind, else the first record, else the first `Unavailable` value.
- **Sides.** Buying and selling are independent, in input order, at most five each. Search narrows both by ticker before the cap; the query is upper-cased, stripped of control, bidi and invisible characters, and capped at 40 characters. No capacity wording: "fewer than five" belongs to slice 5's gates.
- **Demo wording.** Any synthetic setup makes the screen a demo: the header says `Demo data`, and counts, notes and the notice say demo. A screen of observed setups uses the same words without "demo". An absence inside a synthetic setup carries a `Demo data` chip.
- **Detail.** The row's primary block unchanged; every priced record on the stock as its own labelled entry, sorted by exact price (Now, the primary, each zone, each report at its latest version; withdrawn reports add none; non-primary book levels stay in Visible orders); one section per evidence kind, titled with its slice 1 label (the order book shows an order-count column only when the source gave counts, and `not given` for a level without one); price chart unavailable; Past comparisons from the optional `history` input (a ComparisonResult or an Unavailable for HistoricalMatchSet), refused for another stock, another provenance or a time after `asOf`; qualification not evaluated.
- **Formatting.** Prices, quantities and counts are formatted only by `src/text.js` (`formatLevel`, `formatRupees`, `formatQuantityText`, `formatCount`); the view model joins segments with ` · ` and adds interface words.
- **Links.** A synthetic report's source link is shown as text. An observed one becomes a link, set in one function with `rel="noopener noreferrer"`.
- **Page.** CSP `default-src 'none'` with scripts, styles, fonts and images from `'self'`, `connect-src 'none'` and Trusted Types required; local fonts only; text sizes in rem; nothing truncated.

## 13. Instrument master and universe

`MASTER.md` is the full rule: list files and their sidecars, the column mapping, the month tick rule, the universe rule and its snapshot fields, and token use. The code is in `adapters/kite/master.js`, `files.js`, `universe.js`, `instruments.js` and `build-universe.js`; `npm run kite:instruments` saves the NSE and NFO lists by validity date, and `npm run kite:universe` seals the daily universe into the gitignored `data/universe/`.

| Measure (real lists of 12 Oct 2026, read-only) | Value |
|---|---|
| NSE list | 10,360 rows: 10,224 NSE/EQ kept, 136 index rows skipped |
| NFO list | 37,386 rows: 653 stock and index futures kept, options skipped |
| Rejected rows | 0 |
| Futures underlyings | 219, of which 6 are index futures (NIFTYFPI included) and excluded |
| Members | 213 stocks, near month 27 Oct 2026 for all; IEX and IREDA have 2 contracts, BAJAJHLDNG 1 |
| Tokens | 213 WebSocket equity tokens, 426 quote keys (equity and near month), 848 tokens in all, no collisions |

These counts were taken from the saved 12 Oct list files by the build's read-only checks. `npm run kite:universe` itself has not yet been run on the account (STATUS.md).

## 14. Storage and daily bars

`STORAGE.md` is the user guide. Storage is private, minimal and deletable (section 11, Access and storage). The migration is `storage/migrations/001_init.sql` (schema `market_xray`); the code is in `adapters/storage/`, `adapters/supabase/`, `adapters/secrets/`, `adapters/kite/candles.js`, `adapters/kite/daily-bars.js` and `jobs/history.js`.

### Objects

| Table | Key | Holds |
|---|---|---|
| `schema_migrations` | `version` | The migration version, `001`. |
| `fetch_runs` | `run_id` | One row per `daily-bars` or `history` run: status, lease, source version, arguments, counts. |
| `fetch_log` | `run_id`, `instrument_key` | One line per stock per run: mode, requested range, Kite requests, outcome, bar counts, close check, restatement. |
| `universe_snapshots` | `snapshot_date` | The sealed universe document of each date, with its content hash. |
| `bar_series` | `instrument_key` | One pointer per stock: current series version, fingerprint, first and last session, fetch dates. |
| `daily_bars` | `instrument_key`, `series_version`, `session_date` | Final day candles as `price_text` (decimal text, up to 8 decimals), volume, close check, retrieval times, revision. |
| `computed_results` | `instrument_key`, `rule_version`, `result_kind` | Cached `ComparisonResult` or counts JSON (at most 262,144 bytes), with both fingerprints and the cache key. |

The functions `market_xray.storage_sizes()` and `market_xray.security_report()` report table sizes and grants. Every table has RLS on and no policies; only `service_role` is granted access. The local store (`--store local`) keeps the same tables as private files under `data/store/` (folders 700, files 600).

### Constants

| Constant | Value |
|---|---|
| Final bar | a candle for session D is kept only when retrieved at or after 08:00 IST on D+1 (`DAY_BAR_FINAL_AFTER`) |
| History window | 1,096 calendar days (`DAILY_BAR_POLICY.historyCalendarDays`; `MX_HISTORY_DAYS` may set up to 3,650) |
| Restatement checks | a 14-day overlap on every incremental fetch; a full-window reconcile once a stock's last one is 7 days old (on a rotating day per stock), and always once it is 10 days old |
| Uniform restatement ratio | a restatement reads as one ratio (a split or bonus) when every close ratio is within 0.5% of their median and every volume ratio within 1% of it |
| Missing-bar guard | a Kite answer that leaves out more than 5% of the stored bars of its window, or all of them, is refused (`MAX_MISSING_SHARE`) |
| Kite historical pacing | at least 340 ms between requests, chunks of at most 1,800 days, 4 attempts with 1, 2 and 4 s backoff (`KITE_HIST_LIMITS`) |
| Kite `/quote/ohlc` | at most 1,000 keys per request, at least 1.1 s apart (`QUOTE_OHLC_LIMITS`) |
| Universe age | a snapshot at most 3 days old supplies the tokens (`MAX_UNIVERSE_AGE_DAYS`) |
| Run lease | 30 min, renewed every 5 min (`DAILY_BAR_POLICY.leaseMs`, `leaseRenewMs`) |
| beginRun default lease | 30 min (`DEFAULT_LEASE_MS`, `adapters/storage/rows.js`) |
| beginRun default sourceVersion | `daily-bars` → `daily-bars-1`, `history` → `history-1` (`DEFAULT_SOURCE_VERSIONS`) |
| Retention | runs older than 90 days and universe snapshots older than 1,096 days are pruned; bars are trimmed only during a reconcile, by writing a new version |
| PostgREST | 5 attempts, 0.5 s base delay doubling to 8 s, `Retry-After` honoured up to 30 s, 30 s timeout; pages of 1,000 rows, upserts of 500, `in` lists of 100; redirects never followed |
| Bar source | `kite-day`, source version `kite-day-1` |

### Commands

- `npm run storage:ack`: a one-time acknowledgement of the Kite storage caveat, typed by the user in a terminal, with the region from the Supabase dashboard (or `-`).
- `npm run storage:check -- --store local|supabase`: read-only. Exits non-zero on a settings error (including an insecure settings file), a migration mismatch, an insecure database (`insecure_database`), an anon probe that reads rows, or, for the local store, a folder, sub-folder or file that other users can open (`config_insecure`). A missing acknowledgement (`terms_not_acknowledged`) and a region outside ap-south-1 (`region_not_india`) are warnings; bars:fetch and history still refuse the Supabase store without the acknowledgement.
- `npm run storage:purge -- --yes --store local|supabase|both`: deletes every stored row and keeps schema_migrations (local: VERSION); refused while a run's lease is live (`store_locked`). `both` skips Supabase only when it is not configured at all (no supabase.env and no SUPABASE_* variable), and says so; any other Supabase settings problem stops the purge. The local store deletes only files it names and leaves a folder without VERSION alone. `--store` needs a value. data/kite is never touched. Without `--yes` it lists the counts and deletes nothing.
- `npm run secret:set -- supabase`: replaces the saved secret key at a hidden prompt (rotation only).
- `npm run bars:fetch -- --store local|supabase [--dry-run] [--symbols A,B] [--reconcile]`: final Kite day candles for the universe, incremental and resumable; `--dry-run` and `--symbols` print the plan and write nothing.
- `npm run history -- --store local|supabase (--symbol S | --universe) [--show S] [--counts-only] [--window-years 1|2]`: comparisons from stored bars; counts only before the rule's freeze instant.

### Adapter error codes

Every adapter message reads `<area>: <problem> (HTTP <status>, <database code>). Fix: <hint> See SPEC.md#adp-<code>`, with keys and tokens redacted and the message capped at 300 characters.

| Code | Meaning |
|---|---|
| <a id="adp-config_missing"></a>`config_missing` | A required setting is missing from the private settings file and the environment. |
| <a id="adp-config_invalid"></a>`config_invalid` | A setting has the wrong form. |
| <a id="adp-config_insecure"></a>`config_insecure` | The private settings file can be read by other users. |
| <a id="adp-test_guard"></a>`test_guard` | A test tried to reach real settings or a real service. |
| <a id="adp-not_a_terminal"></a>`not_a_terminal` | A secret or acknowledgement can only be entered in an interactive terminal. |
| <a id="adp-cancelled"></a>`cancelled` | The prompt was cancelled. |
| <a id="adp-http_error"></a>`http_error` | The service refused the request. |
| <a id="adp-retry_exhausted"></a>`retry_exhausted` | The service kept failing after every retry. |
| <a id="adp-network_error"></a>`network_error` | The service could not be reached. |
| <a id="adp-auth_rejected"></a>`auth_rejected` | The service rejected the key. |
| <a id="adp-schema_not_exposed"></a>`schema_not_exposed` | The market_xray schema is not in the Data API exposed schemas. |
| <a id="adp-table_missing"></a>`table_missing` | A storage table is missing; the migration has not run. |
| <a id="adp-migration_mismatch"></a>`migration_mismatch` | The database schema version or columns differ from the code. |
| <a id="adp-permission_denied"></a>`permission_denied` | The key lacks privileges on a storage table. |
| <a id="adp-read_only"></a>`read_only` | The database is read-only, as on the free plan above 500 MB. |
| <a id="adp-row_count_mismatch"></a>`row_count_mismatch` | A read returned a different number of rows than the service counted. |
| <a id="adp-store_locked"></a>`store_locked` | Another run holds the storage lock. |
| <a id="adp-store_corrupt"></a>`store_corrupt` | A local store file cannot be read as written. |
| <a id="adp-duplicate_snapshot"></a>`duplicate_snapshot` | A universe snapshot with different content already exists for that date. |
| <a id="adp-series_conflict"></a>`series_conflict` | A bar series write does not follow the stored series version. |
| <a id="adp-terms_not_acknowledged"></a>`terms_not_acknowledged` | Storing Kite data needs a one-time acknowledgement of the storage caveat. |
| <a id="adp-region_not_india"></a>`region_not_india` | The Supabase project region is not recorded as an Indian region. |
| <a id="adp-insecure_database"></a>`insecure_database` | The database grants access beyond the secret key. |
| <a id="adp-kite_session"></a>`kite_session` | The Kite session is missing or expired. |
| <a id="adp-kite_permission"></a>`kite_permission` | Kite refused a request for lack of permission or subscription. |
| <a id="adp-kite_rejected"></a>`kite_rejected` | Kite refused a request parameter. |
| <a id="adp-bad_candle"></a>`bad_candle` | A Kite candle failed validation. |

## 15. Slice 3 history engine

`PLAN_SLICE3.md` is the design record. The engine is in `src/` and follows the PORT rule; the history job (`jobs/history.js`) reads bars from the store and caches results (JOB).

| Module | Role |
|---|---|
| `src/history-codes.js`, `src/history-reasons.js` | History error codes, reason codes, record field lists and reason wording; they import nothing and are spread into `codes.js` and `text.js`. |
| `src/exact.js` | Integer arithmetic (`ratioPpm`, `divRoundHalfAway`, `isqrt`, `medianOfInts`), date steps and the FNV fingerprint. |
| `src/bars.js` | `DailyBarSeries`, `decimalFromFloat`, bar fingerprints and `barFinalAt` (BARS). |
| `src/calendar.js` | `SessionCalendar` from final bars, and short special sessions (CAL). |
| `src/comparison-definition.js` | `ComparisonDefinition`, `PROPOSED_COMPARISON` and the append-only `RULE_VERSIONS`. |
| `src/features.js` | `PriceVolumeEvent` per session and the price-free `MatchFeatures` views (FEAT). |
| `src/matcher.js` | `HistoricalMatchSet` and `matchEpisodes` (EPIS, BOUND). |
| `src/outcomes.js` | `EventOutcome`, `measureOutcomes` and `summarizeOutcomes` (OUT). |
| `src/history-state.js` | The match-set state rules shared with `evidenceState`. |
| `src/comparison.js` | `compareHistory`, `countComparable`, `comparisonUnavailable`, `historyCacheKey` and `reviveComparisonResult` (HIST). |
| `src/history-text.js`, `src/comparison-display.js` | All history wording, and `comparisonView`. |
| `src/history-fixtures.js` | Synthetic demo history (`FIXTURE_HISTORY`); never imported by `src/index.js`. |

Constants of `PROPOSED_COMPARISON` (rule `hist-daily-1`, status proposed, frozen at 2026-10-13T00:00:00+05:30):

| Constant | Value |
|---|---|
| `priceBasis` | `source_adjusted` (never tick-checked) |
| `flatBandPpm` | 2,500 (±0.25%), for the session direction and for outcomes |
| `volume` | 20 baseline sessions within the last 30, median; high at 2.00× or more, low at 0.60× or less; a matched ratio within a factor of 2; a short session below 0.40× |
| `move` | sample standard deviation of the 20 prior daily changes; a matched move within 1.00 of the reference's |
| `trend` | 20 sessions, band 0.50; shown, not matched (`gate` false) |
| `episodes` | entry triggers; at least 5 sessions between episodes |
| `horizons` | 1, 3 and 5 trading sessions |
| `selection` | Last 5 and Last 10, most recent matured first |
| `searchWindow` | 2 calendar years before the reference; 75 extra calendar days fetched for the warm-up |
| `baseline` | the volume condition removed, from the oldest Last 10 episode, at least 20 matured episodes |

Computation rules (the full list is in PLAN_SLICE3.md, Computation):

- **Sessions and gaps.** A date is traded by a series when the series has a final bar on it, or lists it in `excluded` (close differs, missing in source) and a bar dated that day would be final at `asOf`. Excluded dates decide sessions only and never become bars. A stock with no bar on a session has a gap: its next bar is never shifted into the gap, and that next session has no previous close (`prior_close_missing`). So a 12 Oct candle that differs from the exchange close reads `bars_refused` for 12 Oct and `prior_close_missing` for 13 Oct, never a two-day move read as one day.
- **Empty search window.** When no session lies between the window start and the reference, the window keeps its start, ends the day before the reference and holds 0 sessions; every count is 0 and the panel reads `No comparable episodes in the search window`.
- **Bar limits.** A bar's volume is at most `MAX_BAR_VOLUME` (10^13 shares), so every volume ratio stays a safe integer; more is `bad_quantity`.

Screen layout of the Past comparisons section, the same in the demo detail and the live lookup:

1. The status: `Daily comparison · based on <date>`, `Stale · based on <date>` or `Partial coverage · n/m sessions`, prefixed `Demo data` when synthetic.
2. The reference line: direction and change, full-session volume against the 20-session median, move size, prior trend.
3. `<date> · daily bar not final yet` when a later session's bar is not final; the excluded sessions, if any.
4. `Searched <first> – <last> · n of m sessions with data`, then `n comparable episodes · n with all outcomes · n pending`.
5. The Last 5 and Last 10 tables (higher · lower · flat, median change and range at +1, +3 and +5 trading days), with `n of size · fewer comparable episodes exist` when short.
6. The same-stock baseline table, or `Insufficient comparable history · n episodes, 20 needed`.
7. Pending outcomes.
8. A closed `Dated examples and matching rules` disclosure: each example, the rules, the rule version, and the caveat that these are close-to-close price changes before costs, not total returns, trade results or forecasts.

## 16. Slice 4 live lookup

`PLAN_SLICE4.md` is the design record. Run `npm run live` (or `npm run live -- --no-stream`), then open `http://127.0.0.1:4175/ui/live.html`. `npm run live -- --once --symbols A,B` prints one REST snapshot and opens no socket or server. `--store local|supabase` reads cached past comparisons and never writes.

| Module | Role |
|---|---|
| `src/session.js`, `src/time.js` `formatIstInstant` | Session phases, day status and IST instants (SESS). |
| `adapters/kite/ticker.js` | Strict parser for WebSocket binary messages (TICK). |
| `adapters/kite/live-codes.js` | `LIVE_CODES`, below. |
| `adapters/kite/live-map.js` | Packets and REST entries to record inputs; `buildLiveRecord`; `liveUnavailable` (LIVE). |
| `adapters/kite/rest-quote.js` | REST `/quote` client: at most 500 keys, one request per 1.1 s. |
| `adapters/kite/stream.js` | One read-only WebSocket in full mode (STREAM). |
| `adapters/kite/live-store.js` | In-memory latest packet per token, a 1 s coalesced build cycle with a 50 ms budget, and exclusions. |
| `adapters/kite/live-server.js`, `adapters/kite/live.js` | The 127.0.0.1 server (JSON and event stream) and `npm run live` (SERVE). |
| `ui/live.html`, `ui/live-*.js`, `ui/live.css` | The lookup page, built from `ui/sections.js` and `ui/history-render.js`. |

| Constant | Value |
|---|---|
| `STREAM_LIMITS` | `maxTokens` 3,000, `subscribeChunk` 500, `dataTimeoutMs` 5,000, `checkEveryMs` 1,000, `connectTimeoutMs` 10,000, `backoffFirstMs` 2,000, `backoffMaxMs` 60,000, `maxAttempts` 300, `sessionCheckAfter` 3 |
| Backoff | `min(2,000 × 2^(n−1), 60,000)` ms, reset by the first binary frame |
| `QUOTE_LIMITS` | `maxKeys` 500, `minIntervalMs` 1,100, `after429Ms` 2,000 |
| `BUILD` | `cycleMs` 1,000, `budgetMs` 50, `logEveryMs` 60,000, `futuresPollMs` 60,000, `restFallbackMs` 5,000, `restFallbackAfterMs` 10,000 |
| `SSE` | `intervalMs` 1,000, `retryMs` 2,000, `maxClients` 8 |
| `HISTORY_CACHE_MS` | 300,000 |
| Server | `LIVE_HOST` 127.0.0.1, `LIVE_PORT` 4175, payload version 1 |

Payload of `/api/stock?symbol=`, and of each `stock` event on `/api/events?symbol=`:

```text
{
  v: 1,
  asOf: formatIstInstant(now),
  registry: { mode: 'live', connections: { …observed ids } },
  policy: { maxDepthAgeMs, maxQuoteAgeMs, maxFuturesAgeMs, maxVolumeContextAgeMs, latestSessionDate?, latestFinalBarDate? },
  feed: { state, since, attempt, nextRetryAt, lastMessageAt, lastError, restOnly, session: { expiresAt, expired }, clockSkewMs, dayStatus },
  universe: { date, stocks, withQuote, withBook, withFutures, excluded: [{ symbol, kind, code, field }], excludedTotal },
  stock: null | { symbol, records: [JSON records], checks: [...], history: ComparisonResult JSON | Unavailable JSON }
}
```

`withQuote` counts the stocks whose Quote is `current` under `evidenceState` at the payload's `asOf` and `policy` (the judgement the page makes for Now), so stale and after-hours quotes are not counted; `withBook` and `withFutures` count kept records. `excluded` lists at most 50 records and `excludedTotal` counts them all. `feed.state` is `session_expired` once a REST request finds the session ended, in REST-only mode too, and polling then stops. Strings are capped at 80 characters and stripped of unsafe characters; the payload never holds a key or token. `records` are `[Quote | Unavailable, LiquiditySnapshot | Unavailable, InstrumentContext | Unavailable]`, revived on the page with `reviveRecord`; the page refuses a synthetic record, a fixture registry or another stock's record. Other routes are `/api/status` and `/api/universe`. Only GET is served; Host and Origin must be 127.0.0.1 or localhost on the port; `/api/*` needs `Sec-Fetch-Site` absent, `same-origin` or `none`.

A record that fails its constructor keeps its `ContractError` code (for example `tick_misaligned` or `crossed_book`), and the lookup shows `{kind, field, code}` under `Unavailable · failed the record check`. Live adapter codes:

| Code | Meaning |
|---|---|
| `frame_short` | A WebSocket message is empty, so it holds neither a heartbeat nor a packet count. |
| `frame_truncated` | A WebSocket message ends before the packets its header announces. |
| `frame_trailing` | A WebSocket message has bytes left over after the packets its header announces. |
| `packet_length` | A packet length is none of the documented 8, 28, 32, 44 or 184 bytes. |
| `packet_segment_mismatch` | A packet length does not fit its segment, because index lengths are only for indices and tradable lengths never are. |
| `unsupported_segment` | A token belongs to a segment other than NSE cash and NFO. |
| `unknown_token` | A token is not in the day's watched universe. |
| `out_of_order` | A packet carries an exchange time older than the one already kept for its token. |
| `not_full_mode` | A packet is not an NSE cash packet in full mode, so it has no depth, last-trade time or exchange time. |
| `no_exchange_time` | An order book has no exchange time, and a missing time is never guessed. |
| `no_trade_time` | A quote has no last-trade time, so it cannot become a Now price. |
| `exchange_after_receive` | An exchange or trade time is later than the time the data arrived, and neither time is ever adjusted. |
| `depth_gap` | An empty depth level sits before a filled one. |
| `priceless_level` | A depth level has a quantity but no price. |
| `unit_contradiction` | A futures quantity declared in shares is not a whole number of lots. |
| `bad_rest_value` | A REST quote field is missing or has the wrong type. |
| `rest_key_missing` | A requested instrument key is missing from the REST quote response. |
| `budget_deferred` | A stock was left for the next build cycle because this cycle used up its time budget. |
| `session_expired` | The Kite session has expired, as every access token does at 06:00 IST. |
| `too_many_instruments` | More instruments were requested than one Kite WebSocket connection allows. |
| `not_in_universe` | A symbol is not in the day's watched universe. |
| `no_session_phase` | An observed order book has no session phase. |
| `indicative_price_ignored` | An auction price changed without a new trade, so it did not become the Now price. |
| `universe_outdated` | The watched universe is not for today's IST date. |
