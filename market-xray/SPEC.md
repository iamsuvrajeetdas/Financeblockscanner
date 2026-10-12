# Market X-Ray evidence contract — SPEC

Contract version `1`. Slice 1 of the build in `CLAUDE_BUILD_HANDOFF.md` §3. This file is normative for code in `src/`; `PLAN_SLICE1.md` holds the reviewed plan and its decision record. Where they differ, this file wins for signatures.

The library turns source rows into typed, validated, deep-frozen evidence records and gives each one honest wording. It has no network access, no adapters and no ranking. All data in this slice is synthetic.

## 1. Rules

Rule ids prefix test names, so a failing test points at its rule.

| Id | Rule |
|---|---|
| PRICE | Prices are exact decimals `{minor, scale}` parsed by a character loop. Positive only, no signs, commas, exponents, leading zeros or trailing dot, at most 8 decimals. Never floats. |
| QTY | Quantities are non-negative safe integers with a unit (`shares` or `contracts`) and segment (`EQ` or `FUT`). Contracts are never a cash-market unit. `addQuantity` throws `UnitMismatch` when units or segments differ, and a record throws `UnitMismatch` when a quantity is not in its instrument's segment. Futures volume may be counted in contracts or underlying shares. |
| TIME | Instants are strict ISO 8601 with seconds and an explicit `Z` or `±HH:MM` offset, at most 3 fraction digits. Dates are real `YYYY-MM-DD` days. IST is a fixed +05:30 offset; the NSE session is 09:15–15:30 IST. Code never reads the clock: every function takes `asOf`. |
| INST | An instrument has a dated tick schedule. Every book, quote, zone and profile price is checked against the tick in force on its own date. Reported prices are exempt and keep their source precision. Futures name one contract and expiry; there is no continuous series, and context for a contract ends after its expiry. |
| REC | Constructors `make<Kind>(input)` copy their input once into plain data (so a getter cannot change a value after it is checked; cycles and nesting beyond 32 levels are refused), read declared fields only (`RECORD_FIELDS`), reject unknown keys including `__proto__`, and return registered, deep-frozen records. Availability time can never precede the event time. |
| LVL | `primaryLevel` returns one typed level: an order-book price (`book`, `observation`), a chart range (`zone`, `estimated`) or a reported price with its meaning (`execution`, `weighted_average` or `ambiguous`; `historical`). Only a book level is an active level. A reported price never becomes a book level. |
| STATE | `evidenceState` applies a fixed precedence (section 4). Reported activity needs all known versions in `ctx.related`. A correction or withdrawal is invisible until it is available at `asOf`. For a snapshot, `ctx.selector` judges coverage on the selected side only. |
| CAND | A `SetupCandidate` holds one stock, a direction, evidence known at `asOf`, and one primary level from its own evidence. Evidence and related versions must be constructed records. A reported record counts by its latest version at `asOf`, found among both evidence and related, so a superseded or withdrawn report can never be the primary level. Evidence pointing the other way is rejected for buying and selling alike. It holds no gate, score or rank. |
| DISP | Labels come from the record kind only. Synthetic data always shows `Demo data`. `Live` appears only for a current, observed order-book snapshot or quote. Missing evidence reads `Unavailable · <reason>`, never zero. A record not yet available at `asOf` shows no content, only `Unavailable · not yet available at this time`. |
| SRC | Every source has a connection status. In this slice only `fixture` is connected, as `synthetic`. A reason that says the source answered (`no_match`, `no_data_for_instrument`, `no_contract_in_source`, `no_history_for_this_contract`) can only be built by `unavailable(…, {registry})` for a source connected in that registry. The value records that connection, and its provenance follows it, so a synthetic source's answer always shows `Demo data`. `reviveRecord` trusts a recorded connection, as it trusts every recorded field, but refuses a provenance that contradicts it. |
| FIX | Fixtures are synthetic, deterministic at `FIXTURE_AS_OF`, and cover every section 9 state this slice owns. |
| DRIFT | This file and `DATA_CONTRACT.md` stay in step with the code (checked by `test/contract-drift.test.js`). |
| PORT | `src/` is plain browser-portable ES modules: relative `./` imports only, no Node globals, no regex literals, no clock or local-time calls. |
| DEMO | `npm run demo` prints every fixture and never prints `Live`. |
| KITE | Kite Connect tooling under `adapters/kite/` keeps the API key, secret and session token in `~/.config/market-xray` (outside the repository, mode 600) or the environment, never prints the secret or token, and makes read-only calls. The account holder logs in to Kite themselves. |
| PROBE | Probe tooling under `probe/` reads a source file passed as a path, maps rows to constructor inputs, and reports each rejected row with its error code. It is research tooling, never imported by `src/`. |
| UI | The slice 2 screen (`ui/`, section 12) shows only strings from its view model, inserted with `textContent`. Evidence wording comes from the display functions and `src/text.js`; `ui/copy.js` holds interface words only. Every row shows its primary record's `displayStatus` (in a synthetic setup, `Demo data` with that record's state, never `Live`), and a line under the header always says the setups are not qualified, not ranked and from no scan. A reported primary that is superseded or withdrawn at the screen time refuses the setup (`invalid_primary`). A missing kind reads `Unavailable · not loaded for this stock`, or `source not connected` when no source for it is connected; never zero. Each side shows at most five. `ui/` never reads the clock, and its Content-Security-Policy allows nothing beyond its own origin. |

Further rules:

- **Read fields through `evidenceState`.** A record's own fields never say whether it is current. Callers must ask `evidenceState` with an explicit `asOf` and policy.
- **Generated wording.** No function adds identity words to a participant name. "Institutional" appears only as `institutional per <source>` when the record carries a documented classification. The institutional label will be rare until a participant-classification source is chosen.
- **Weighted averages stay weighted averages.** A source price marked `weighted_average` or `ambiguous` keeps that wording wherever it is shown.
- **Largest remainder.** Volume-profile estimation is outside this slice. A future estimator must allocate integer quantities to bins with a deterministic largest-remainder rule so bins still sum to covered quantity.
- **Trading calendar.** No calendar source is connected, so callers pass `policy.latestSessionDate`, which may not be later than the IST date of `asOf`. Holiday handling arrives with the `trading-calendar` source.
- **Special sessions.** Volume buckets use the regular session, 09:15–15:30 IST: elapsed minutes 1–374, or null for the full session. Special sessions such as Muhurat trading are not modelled. A Closing Auction Session reported since 3 Aug 2026 for stocks with derivatives may end continuous trading at 15:15, and equity derivatives reportedly trade until 15:40; confirm both before any live volume ratio (PROBE_1B.md).
- **Visible text.** Display strings need at least one visible character. ZWJ and ZWNJ are allowed inside text, because Indic names need them.
- **Exact is a source claim.** A `VolumeProfile` with method `exact` records what its source says. It is not verified until a trade-level adapter exists.
- **Crossed books.** A snapshot whose best bid is at or above its best ask is accepted, because pre-open auction books can cross. Slice 4 adapters must mark the session phase.
- **Scripts are POSIX-only.** `npm test` sets `TZ` inline and runs the suite under UTC, America/New_York and America/St_Johns.

## 2. Public API

Everything below is exported from `src/index.js`. Context arguments are one object, `ctx`; unknown `ctx` keys throw `unknown_ctx_key`. Fixtures live in `src/fixtures.js` and are not exported.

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
| time | `IST_OFFSET_MS` | constant | 19,800,000 | — |
| instrument | `makeInstrument` | `makeInstrument(input)` | Instrument | REC codes, `tick_schedule` |
| instrument | `instrumentKey` | `instrumentKey(instrument)` | `NSE:EQ:HINDALCO:EQ`, with expiry for futures | — |
| instrument | `tickSizeOn` | `tickSizeOn(instrument, date)` | Price | `tick_schedule` |
| text | `formatLevel` | `formatLevel(level)` | `₹686.40`, `₹684.00–₹686.40`, `₹1,234.5678 weighted average` | — |
| text | `groupIndian` | `groupIndian(digits)` | `1,20,000` | — |
| evidence | `CONTRACT_VERSION` | constant | `'1'` | — |
| evidence | `RECORD_KINDS` | constant | the nine kinds implemented in slice 1 | — |
| evidence | `PROPOSED_POLICY` | constant | default freshness ages (proposed, unvalidated) | — |
| evidence | `SESSION` | constant | NSE regular session times | — |
| evidence | `makeQuote` | `makeQuote(input)` | Quote | REC codes |
| evidence | `makeChartZone` | `makeChartZone(input)` | ChartZone | REC codes, `time_order`, `inverted_range` |
| evidence | `makeLiquiditySnapshot` | `makeLiquiditySnapshot(input)` | LiquiditySnapshot | REC codes, `unordered_levels`, `duplicate_level`, `coverage_invalid`, `unit_mismatch` |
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
| evidence | `evidenceState` | `evidenceState(subject, {asOf, policy, related?, selector?})`; `selector` only for a snapshot | `{state, reason, demo}` | `ctx_required`, `time_order`, `related_required`, `mismatched_event`, `duplicate_version`, `not_display_kind`, `unknown_ctx_key`; a bad selector throws `bad_enum`, `bad_quantity` or `unknown_field` |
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
| display | `stateText` | `stateText(stateResult, subject, {asOf, selector?})`; `stateResult` must be what `evidenceState` returned for this subject | state wording, empty for current depth or quote | `bad_enum`, `ctx_required` |
| display | `statusParts` | `statusParts(subject, {asOf, policy, related?, selector?})` | `{status, demo, stateText}` | as `evidenceState` |
| display | `displayStatus` | `displayStatus(subject, {asOf, policy, related?, selector?})` | status string | as `evidenceState` |
| sources | `SOURCE_REGISTRY` | constant | fixture-mode registry of all 13 sources | — |
| sources | `SOURCE_IDS` | constant | source ids | — |
| sources | `connectionFor` | `connectionFor(availabilityKind, registry)` | `not_connected`, `synthetic` or `observed` | — |
| sources | `sourceConnectionFor` | `sourceConnectionFor(recordKind, registry)` | the strongest connection among the sources that can answer for a record kind (DATA_CONTRACT.md); `synthetic` in fixture mode | `ctx_required` |
| sources | `availabilityText` | `availabilityText(kind, situation, registry)` or `availabilityText(unavailableValue, registry)` | required wording | `ctx_required`, `bad_enum` |
| sources | `makeSourceRegistry` | `makeSourceRegistry({mode, connections})` | registry | `bad_type`, `missing_field`, `unknown_field`, `bad_enum` |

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
| `Unavailable` | the missing kind's label | `Unavailable · source not connected` |

Quantities use Indian digit grouping. Book, quote, zone and profile prices show at least the tick's decimals; reported prices keep their source precision. The volume ratio is rounded half-up to tenths on integers.

## 4. States

Precedence, first match wins: unavailable, superseded, expired, stale, partial, historical, current.

| State | When | Status wording |
|---|---|---|
| unavailable | an `Unavailable` value; not yet available at `asOf`; volume baseline missing or zero; the latest version is withdrawn; futures context after its contract's expiry date | `Unavailable · <reason>` or `Withdrawn by source` |
| superseded | a later version of the same report is available at `asOf` | `Superseded by version <n>` |
| expired | a zone's invalidation or expiry is at or before `asOf` | `Expired zone · <date>` |
| stale | depth or quote older than its limit; futures older than its limit; volume from a session before the latest completed one; an intraday volume bucket older than its limit, on any day (a full-session bucket for the latest session never ages out) | `Stale · as of <time>` |
| partial | depth truncated by the source (on the selected side, when a selector is given); coverage below expected; profile covered below total | `Partial coverage · <observed>/<expected> <unit>`; with no selector, depth names each side: `Partial coverage · sell side 3/5 levels` |
| historical | reported activity; a volume profile | `Historical · <event date or window>` |
| current | none of the above | `Live` (observed depth or quote), `Active zone`, `As of <time>`, or empty |

Age limits are strict: a record exactly at its limit is still fresh. `PROPOSED_POLICY` ages are proposed and unvalidated: depth 60 s, quote 60 s, futures 26 h, intraday volume 15 min. Any synthetic subject prefixes its status with `Demo data`.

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

## 7. Glossary

| Concept | Record kind | Source id | Availability kind | Label |
|---|---|---|---|---|
| Now price | `Quote` | `quotes` | — | Now |
| Visible orders | `LiquiditySnapshot` | `depth` | `depth` | Buy orders / Sell orders / No visible buy orders / No visible sell orders |
| Chart zone | `ChartZone` | `daily-bars`, `intraday-bars` | `chart` | Chart zone |
| Reported institutional activity | `InstitutionalActivity` | `institutional-disclosures`, `participant-classification` | `institutional` | Reported buy / Reported sell / Reported transaction / Reported holding |
| Traded volume at price | `VolumeProfile` | `trade-level-volume`, `intraday-bars` | — | Traded volume |
| Unusual volume | `VolumeContext` | `intraday-bars`, `daily-bars` | — | Volume |
| Futures context | `InstrumentContext` | `futures-eod` | `futures` | Futures context |
| Stock or futures contract | `Instrument` | `instrument-master` | — | — |
| Setup | `SetupCandidate` | `fixture` | — | — |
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
| Sparse / pending history | slice 3 | — |
| Live | slice 4 | wording exists; no observed source connected |
| Fewer than five, No matches, Outside shortlist | slice 5 | — |

## 9. Proposed, not implemented

Confirmed scope: stocks first, futures volume and open interest as context, options later. The scanner monitors the chosen universe and shows up to five buying and five selling setups. Sectors are context only and never change eligibility or rank.

Proposed for slice 5, unvalidated: eligibility needs a valid zone when one is used, fresh adequate coverage, unusually high comparable volume, declared tradability rules and a nearby level supported by the chosen evidence type. Thresholds, lookbacks, tick or ATR distance and level grouping must be written here, marked proposed, before live integration. Ranking within each side keeps the existing transparent relative-volume order. Scope applies before each side's cap of five. No confidence or profitability score.

Proposed for slice 3, unvalidated: a completed daily-bar matcher over the same stock, showing the last 5 and last 10 matured comparable episodes, with close-to-close outcomes after 1, 3 and 5 trading sessions and an ordinary-stock baseline. Thresholds are frozen before outcomes are examined, and outcomes are inaccessible to the matcher.

## 10. Why this exists (non-normative)

Depth and bulk-deal data already exist in broker apps and free screeners. The product's difference is the combination: typed evidence, a shortlist of five buying and five selling setups, and same-stock history after 1, 3 and 5 trading days.

Most order-flow tools blur what was traded, what is resting in the book, what a chart suggests and what was reported days later. This contract keeps those four apart in the types themselves, so a chart zone cannot read as orders, a reported average cannot become a live price, and an empty source cannot read as zero.

## 11. Adapter rules from the slice 1b probe (proposed)

These rules come from the source documentation read in PROBE_1B.md. Slice 4 adapters must follow them; `probe/` applies them where it can.

- **Depth coverage.** Broker feeds send a fixed level count with no truncation flag. Set `expected` to that count and `truncated` to false unless the source flags truncation, and drop zero-filled levels.
- **Exchange and receive time.** A book with no documented exchange time (DhanHQ 20/200-level depth; DhanHQ 5-level, whose only time is a last-trade time; Upstox, whose tick time has an undocumented clock) is not loaded unless the operator declares the mapping as a stated assumption: the time is required and never guessed. Stamp `receiveTime` from a synchronised clock, and reject a book whose exchange time is after its receive time; never adjust either time.
- **Prices from floats.** Parse decimal text where the source sends it. Accept a binary float (float64 from REST and candles, float32 from DhanHQ's feed) only when it lies within 1% of a tick of a price on the tick grid, which covers float32 rounding across NSE's tick bands, and reject anything else.
- **Times without an offset.** Treat them as IST: append `+05:30`, and normalise `+0530` to `+05:30`.
- **Units.** Take each quantity's unit from the source's documentation, or have the operator declare it, separately for futures volume and open interest. Futures units are undocumented for every source and may differ between sources, so they are never guessed.
- **Daily bars.** A bhavcopy row has no last-trade time, so it never becomes a `Quote`. It loads as an `Instrument` and a full-session `VolumeContext`.
- **Deal disclosures.** NSE bulk and block prices map to `ambiguous`; publication is `inferred_end_of_day`; ids are derived and `correctionsLinkable` is false; re-fetch and compare, because rows can change after release.
- **Tick schedules.** Broker masters carry only the current tick. Keep dated daily snapshots (Zerodha's docs recommend storing its daily instrument list; other brokers' terms restrict storage). Until then, a tick may be dated from the first day of its month, per NSE's reported monthly review, and applied only within that month.
- **Access and storage.** NSE's website terms reportedly bar automated collection and require written permission to copy, and no personal-use permission was found. Adapters use broker APIs on the account holder's own account, or a licensed route. Broker terms bar databases or permanent copies of API content, history included, unless the broker permits it, so storing history needs written permission or a licence.

## 12. Slice 2 screen

`ui/` is a static page over the evidence core, on synthetic fixtures only (`PLAN_SLICE2.md`). Run `npm run ui` and open `http://127.0.0.1:4174/ui/`.

| Module | Role |
|---|---|
| `ui/model.js` | `buildScreen({asOf, policy, registry, setups, query?})` and `buildDetail(setup, {asOf, policy, registry})` return deep-frozen plain objects of display strings. Browser-portable, no DOM, no clock. Throws `ContractError` for unknown or missing input keys, a non-record setup, a setup built after `asOf` (`time_order`), a reported primary superseded or withdrawn at `asOf` (`invalid_primary`), duplicate setup ids, or an observed setup under a fixture-mode registry (`bad_enum`). |
| `ui/render.js` | `renderScreen(doc, screen)` and `renderDetail(doc, container, detail)` build DOM with `createElement` and `textContent` only. |
| `ui/copy.js` | Interface words: headings, buttons, notes, section titles that are not evidence kinds, source display names. |
| `ui/main.js`, `ui/boot.js` | The only modules that load fixtures; wiring for search, the phone focus buttons and the detail dialog; a visible error when the modules never start. |

- **Rows.** Ticker; `Now` price with its time and any non-current state; the primary record's label, `formatLevel` of the setup's level styled by liveness (book observation, chart estimate, historical report), evidence line and `displayStatus`; `Chart data only` when it applies; the volume line. A volume ratio shows only while its context is current, always with its `as of` time; otherwise the row shows the context's state and the ratio stays in the detail. The row and every section show the same record of each kind: the primary when it is of that kind, else the first record, else the first `Unavailable` value.
- **Sides.** Buying and selling are independent, in input order, at most five each. Search narrows both by ticker before the cap; the query is upper-cased, stripped of control, bidi and invisible characters, and capped at 40 characters. No capacity wording: "fewer than five" belongs to slice 5's gates.
- **Demo wording.** Any synthetic setup makes the screen a demo: the header says `Demo data`, and counts, notes and the notice say demo. A screen of observed setups uses the same words without "demo". An absence inside a synthetic setup carries a `Demo data` chip.
- **Detail.** The row's primary block unchanged; every priced record on the stock as its own labelled entry, sorted by exact price (Now, the primary, each zone, each report at its latest version; withdrawn reports add none; non-primary book levels stay in Visible orders); one section per evidence kind, titled with its slice 1 label (the order book shows an order-count column only when the source gave counts, and `not given` for a level without one); price chart and past comparisons unavailable until slices 3–4; qualification not evaluated.
- **Formatting.** Prices, quantities and counts are formatted only by `src/text.js` (`formatLevel`, `formatRupees`, `formatQuantityText`, `formatCount`); the view model joins segments with ` · ` and adds interface words.
- **Links.** A synthetic report's source link is shown as text. An observed one becomes a link, set in one function with `rel="noopener noreferrer"`.
- **Page.** CSP `default-src 'none'` with scripts, styles, fonts and images from `'self'`, `connect-src 'none'` and Trusted Types required; local fonts only; text sizes in rem; nothing truncated.

