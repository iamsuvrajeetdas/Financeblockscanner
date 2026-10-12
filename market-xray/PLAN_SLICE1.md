<!-- /autoplan restore point: "/Users/suvrajeet/Documents/New project/.gstack/tmp/autoplan/HEAD-autoplan-restore-20261011-221007.md" -->
## Implementation plan
# Market X-Ray — Slice 1: evidence contract and typed evidence core

11 October 2026 · Plan for the first local implementation slice. Fixture-only, read-only, zero network calls, zero LLM calls, zero dependencies.

## Context

Market X-Ray is specified, not implemented. The handoff (`../CLAUDE_BUILD_HANDOFF.md` §3) makes the **source and evidence contract** the first milestone: map each product claim to fields, source, timestamps, cadence, coverage, entitlement and limitations, and keep chart zones, visible orders, executed volume and reported institutional activity in separate typed records. When access or rights are missing, the handoff says to continue with typed fixtures locally and name the specific missing source.

The existing `../orderflow-ui/` is the FIELD v3 reference prototype (vanilla HTML/CSS/JS, 20 synthetic stocks, no build step). Its 47 checks do not validate anything in this slice. No external data source has been connected, probed or purchased.

## Goal

Make it impossible, in code, for one evidence type to be shown as another, and make missing data render as unavailable rather than zero. Deliver the written contract plus a small tested module that every later slice (UI, scanner, history engine, real adapters) builds on.

## Deliverables

1. `market-xray/DATA_CONTRACT.md` — one table row per product claim: record type, required fields, candidate sources (status `unverified` unless proven), event/availability timestamps, cadence, coverage, entitlement, limitations. Covers all fifteen record types named in handoff §3's eleven entries with one row per record type, including the history, sector and scan records that later slices implement, plus a separate table mapping each product claim to its records.
2. `market-xray/SPEC.md` — concise versioned rules: evidence kinds and their only permitted labels, price/quantity representation, freshness/availability states, primary-level rule, and the proposed (unvalidated) qualification gates, ranking and daily-history method, each marked `proposed`.
3. `market-xray/STATUS.md` — implemented, proposed, source access, checks run, limitations, next unfinished step.
4. `market-xray/src/` — plain ES modules (run unchanged in Node 22 and the browser, JSDoc types, no build):
   - `price.js` — `Price` as `{minor: integer, scale: integer}` parsed from the source's decimal string, so `686.40` stays `686.40`; Indian grouping via `Intl.NumberFormat('en-IN')` on a BigInt integer part; comparison across scales; range formatting; rejects NaN, negatives, exponent strings and empty input.
   - `quantity.js` — `Quantity` as `{value: integer, unit: 'shares' | 'contracts', segment: 'EQ' | 'FUT'}`; `addQuantity` throws on a unit or segment mismatch so cash shares can never be summed with futures volume.
   - `evidence.js` — validated, frozen constructors for `ChartZone`, `LiquiditySnapshot`, `InstitutionalActivity`, `VolumeContext`, `VolumeProfile` and `InstrumentContext`, each carrying instrument, source id, provenance (`synthetic` or `observed`), event time, availability time and rule version where applicable. `evidenceLabel(record)` derives the display label only from the record kind: visible depth → `Buy orders` / `Sell orders` + `Visible`; chart zone → `Chart zone` + `Estimated`; reported transaction → `Reported buy` / `Reported sell` + `Reported` + event date; volume profile → `Traded volume` + `Exact trades` or `Estimated from <resolution> bars`. `primaryLevel(record)` returns one typed level: an observed order stays a single price, a chart zone is a range, a reported weighted-average price keeps that meaning and is marked `historical`. `isKnownAsOf(record, asOf)` blocks hindsight by availability time.
   - `sources.js` — registry of every source the product needs (daily bars, intraday bars, depth, trade-level volume, institutional disclosures, futures EOD, sector membership, trading calendar, corporate actions) with connection status `not_connected`, `synthetic` or `observed` and the exact missing piece. `availabilityText(kind, situation)` separates "source not connected" from "No matching institutional report available".
   - `fixtures.js` — synthetic records reusing FIELD v3 symbols, prices and zones; every record has provenance `synthetic`; synthetic participants are named so they cannot be mistaken for real entities.
5. `market-xray/test/` — `node:test` suites run by `npm test` from `market-xray/`.
6. `market-xray/package.json` — `{"type": "module", "private": true}` with a `test` script; no dependencies.

## Rules the tests must enforce

- A `ChartZone` can never produce the label `Buy orders`, `Sell orders`, `Reported` or any `institutional` wording.
- An `InstitutionalActivity` whose classification is `unknown` never renders the word institutional; a classified record must name its classification source.
- A reported record always exposes event date, publication time and publication lag; its price semantics (`execution` or `weighted_average`) survive formatting; its primary level has liveness `historical`, and `isActiveBookLevel()` returns false for it.
- A `LiquiditySnapshot` level is one price; grouped ranges are refused in this slice because no grouping rule exists yet.
- `VolumeProfile` with method `estimated` requires a resolution and allocation rule and is labelled estimated; `exact` requires trade-level coverage; bin quantities must reconcile with the stated covered volume; the window is fixed and recorded.
- `InstrumentContext` takes contract, expiry and lot size from its futures `Instrument`, keeps its own volume and open-interest units, and adding its volume to stock shares throws.
- Missing required fields, inverted ranges, prices not aligned to the instrument's tick, negative quantities and records not yet available at `asOf` are rejected or reported unavailable, never coerced to zero.
- Every fixture validates and is provenance `synthetic`.

## Not in this slice

New UI rendering, scanner gates and ranking, sector scoring, the daily-bar episode/outcome engine, any real adapter or network call, persistence, background worker, broker comparison, deployment, purchases and trading. These follow as later slices: (2) price-first UI on typed fixtures, (3) daily-history engine on fixture bars, (4) first real adapter after a source decision, (5) qualification gates and full-universe scan.

## Acceptance

- `npm test` passes from `market-xray/` with zero installed packages, running the suite under `TZ=UTC` and again under `TZ=America/New_York`.
- `DATA_CONTRACT.md` has a row for every record in handoff §3 and names a status for every source.
- `STATUS.md` states plainly that no real data, no new UI and no historical outcome exist yet, and that FIELD v3's 47 checks are unrelated.
- No file outside `market-xray/` is modified.
- Every item under Review amendments below is part of the deliverables, the test rules and this acceptance list.

## Review amendments

Added by the CEO review and its spec review loop; each item is binding.

<!-- autoplan-accepted:ceo -->
- Module map and import order, with no cycles: `errors.js`, `price.js`, `quantity.js` and `time.js` (IST helpers) import nothing beyond `errors.js`; `instrument.js` imports `price.js` and `time.js`; `text.js` holds every user-visible string as constants and pure templates and imports only `price.js`, `quantity.js` and `time.js`; `evidence.js` holds the records, `primaryLevel`, `isActiveBookLevel`, `evidenceState`, the version-chain functions and `SetupCandidate`; `display.js` holds `evidenceLabel`, `evidenceLine`, `stateText` and `displayStatus` and imports `evidence.js` and `text.js`; `sources.js` holds the source registry and `availabilityText` and imports `text.js`; `fixtures.js` imports the rest. Constructors reject unknown fields and deep-freeze records, including nested levels and bins. `evidenceState` is an ordered list of small rule functions applied in precedence order, none branching more than five ways.
- `errors.js` defines `ContractError` carrying `{kind, field, code}`, plus `NotALevel`, `UnitMismatch`, `TickMisaligned` and `PriceFormatError`. `src/` has no catch-all handlers; an invalid fixture fails at import so tests fail loudly. Quantities, coverage counts and versions must be safe integers.
- Add `src/instrument.js` with an `Instrument` identity record that owns identity and contract terms: exchange (`NSE`), segment (`EQ` or `FUT`), symbol, series, optional ISIN, currency `INR`, and a date-effective tick schedule (`[{from: 'YYYY-MM-DD', tick: Price}]`, sorted with unique dates; band revisions are already resolved into dated entries per instrument) read through `tickSizeOn(instrument, date)`, which throws for a date before the first entry. A `FUT` instrument also requires lot size, the underlying symbol, expiry date and roll convention `single-named-contract` (no continuous series in this slice). Records hold the `Instrument` object itself. Tick-aligned price fields must be whole multiples of the tick in force on their date: depth levels and quote prices use the IST date of exchange time, chart-zone bounds use the IST date of confirmation, profile bin edges use the IST date of the window end. Reported prices are exempt and keep their source precision. Tests: aligned price accepted, misaligned rejected, a tick change applies only from its date, a date before the schedule throws, a four-decimal weighted average accepted.
- `Price` parsing accepts only plain decimal strings with digits and at most one dot followed by digits; it rejects zero, a leading `+` or `-`, leading zeros (except a single `0` before the dot), commas, a trailing dot, exponents, NaN and empty input. Formatting a parsed canonical string returns the same string. `Price` supports comparison across scales; distance calculations are not part of this slice.
- `Quantity` is `{value, unit, segment}` with an integer value, `unit` in `shares` or `contracts` and `segment` in `EQ` or `FUT`; `addQuantity` throws when unit or segment differ, so futures volume reported in underlying shares still cannot be added to cash shares. Tests cover both mismatches.
- Coverage is `{observed, expected, unit}` with integers, `expected` above 0 and `observed` at most `expected`; a record is partial when observed is below expected. Coverage is required on `LiquiditySnapshot` (one coverage per side, in `levels`), `Quote`, `InstrumentContext` and `VolumeContext`.
- Every constructor declares its required and optional fields, mirrored by its DATA_CONTRACT.md row, and a test removes each required field in turn and expects rejection. Every record carries `sourceId`, provenance (`synthetic` or `observed`) and availability time; fixture records carry `sourceId: 'fixture'`. Fields beyond those: `ChartZone` has direction (`bullish` or `bearish`), low, high, origin time, confirmation time, optional invalidation time, optional expiry time and rule version, with origin at or before confirmation, which is at or before any invalidation or expiry. `LiquiditySnapshot` has venue, both sides observed at one exchange time as `bids` and `asks`, each an ordered list of levels `{price, quantity, orderCount?}` with unique prices, descending for bids and ascending for asks, exchange time, receive time at or after exchange time and used as availability time, snapshot semantics fixed to `snapshot`, optional sequence number and per-side coverage. `Quote` has last price, exchange time and coverage. `InstitutionalActivity` has participant as reported, classification `{value: unknown | institutional | non_institutional, source}` where source is required unless value is `unknown`, kind (`transaction` or `holding`), side (`buy`, `sell` or none), optional price with semantics (`execution`, `weighted_average`, or `ambiguous` when the source does not say which), quantity, optional value in rupees, event date, publication time with basis `source` or `inferred_end_of_day`, source link, source event id with basis `source` or `derived` (built deterministically from event date, symbol, participant, side, quantity and price when the source has none), version defaulting to 1, optional `supersedesVersion` and optional status `withdrawn`. DATA_CONTRACT.md marks these disclosure field mappings provisional until the source feasibility probe inspects real rows. `VolumeProfile` has venue, fixed window with start before end, at least one bin, method (`exact`, meaning built from trade records, or `estimated`, which also requires bar resolution and allocation rule), covered quantity, total quantity with covered at most total, and a corrections note. `VolumeContext` has rule version. `InstrumentContext` refers to a futures `Instrument` and its linked stock `Instrument`, whose futures underlying must equal the stock symbol, and holds only observations: volume and open interest as `Quantity` with segment `FUT`, observation time and coverage.
- Availability time rules block hindsight, each with a test: a `ChartZone` becomes available at or after its confirmation time; a depth snapshot or quote at or after its exchange time; an `InstitutionalActivity` at or after its publication time, and a publication date before the event date is rejected; a `VolumeProfile` at or after its window end; a `VolumeContext` at or after the end of its numerator bucket; an `InstrumentContext` at or after its observation time. A zone's invalidation or expiry counts only when it is at or before `asOf`.
- Missing evidence is a typed value `unavailable(kind, reasonCode, {provenance})` returning `{kind, record: null, reasonCode, provenance}`, accepted by `evidenceState`, the text functions and `SetupCandidate` checks, so absence is never a zero. Reason codes are defined in `text.js`.
- `src/evidence.js` holds the `Quote` record and `SetupCandidate`; `src/sources.js` has a `quotes` source id.
- `SetupCandidate` is built from fixture data only, with no gate or ranking logic: instrument, direction (`buying` or `selling`), the evidence records themselves, a primary selector, related correction versions, ordered reason codes defined in `text.js` (placeholders until slice 5 rules exist), `asOf` and a placeholder rule version. Direction mapping: buying pairs with a `LiquiditySnapshot` level selected on the bid side, a reported `buy` or a `bullish` chart zone; selling pairs with an ask-side selection, a reported `sell` or a `bearish` zone. A snapshot used only as supporting evidence is non-directional. Every directional evidence record must match the candidate's direction; `Quote`, `VolumeContext`, `VolumeProfile`, `InstrumentContext`, side-less reported records and `unavailable` values are exempt. It rejects evidence for a different instrument, including an `InstrumentContext` whose linked stock differs; a primary record not among its evidence records; any evidence record not known at `asOf`; a direction mismatch; and a reported primary record with no side, with no price, or superseded or withdrawn at `asOf`. A historical reported level may be primary and keeps its `historical` liveness. Expired and stale exclusions are gate work recorded in TODOS.md for slice 5. Tests cover each rejection and that the candidate's level equals `primaryLevel(record, selector)` exactly.
- `primaryLevel(record, selector)` returns `{recordId, recordKind, low, high, isRange, semantics, liveness, observedAt, ruleVersion}` with semantics in `book`, `zone`, `execution`, `weighted_average` or `ambiguous` and liveness in `observation`, `estimated` or `historical`. For a `LiquiditySnapshot` the selector is `{side, index}` (the choice rule belongs to slice 5) and an out-of-range selector throws `NotALevel`; for other kinds the selector is omitted. It is defined for `LiquiditySnapshot`, `ChartZone` and priced `InstitutionalActivity`; other kinds and price-less records throw a `NotALevel` error. `observedAt` is an ISO string; a reported record's is its date-only event date. `isActiveBookLevel(level)` is true only for a `LiquiditySnapshot` level. Tests: reported and chart-zone levels are never active book levels; `LiquiditySnapshot` refuses a level with `weighted_average` semantics.
- `evidenceState(subject, asOf, policy, related = [])` takes a record or an `unavailable` value plus related correction versions and returns `{state, reason: {code, supersedingVersion?}, demo}`; `demo` is true for provenance `synthetic`. States apply in this precedence: `unavailable` (missing, not yet available at `asOf`, or latest known version withdrawn, with reason code `withdrawn`) > `superseded` (a later version known at `asOf`, with `supersedingVersion`) > `expired` (zone invalidated or expired at or before `asOf`) > `stale` > `partial` > `historical` > `current`. Policy fields are `maxDepthAgeMs`, `maxQuoteAgeMs` and `maxFuturesAgeMs`, measured from exchange or observation time to `asOf` (exactly at the limit stays fresh), and `latestSessionDate`, the latest completed trading session supplied by the caller because no trading-calendar source is connected; SPEC.md states that limitation. Per kind: a valid unexpired chart zone is `current`; a reported transaction or holding is `historical`; a volume profile is `historical`, or `partial` when covered quantity is below total; a volume context is `stale` when its session date is earlier than `policy.latestSessionDate`, otherwise `current`, `partial` or `unavailable`; depth, quotes and futures context can be `current`, `stale` or `partial`. SPEC.md holds this table and marks the default ages proposed and unvalidated. Tests cover every row, the precedence order and the exact age boundary.
- Add a correction chain to `InstitutionalActivity`: `validateVersionChain(records)` rejects duplicate versions per source event id and a `supersedesVersion` that is not lower than its version; `latestKnownVersion(records, sourceEventId, asOf)` returns the highest version whose availability time is at or before `asOf`, or `null`. Ordering is by version number, not publication time. Tests: a correction published after `asOf` stays invisible, out-of-order publication resolves by version, both versions are retained, a withdrawal shows as unavailable, duplicate versions are rejected.
- Timestamps are ISO 8601 strings with an explicit offset (`+05:30` or `Z`); naive datetimes are rejected and `asOf` follows the same rule. A reported event date may be date-only (`YYYY-MM-DD`); publication time must be a full timestamp. All displayed times and calendar-day arithmetic use India Standard Time as a fixed +05:30 offset, never the host time zone. `src/` never calls local-time getters, never reads the clock through `Date.now()` or an argument-less `new Date()`, and takes `asOf` as input. The `test` script runs `TZ=UTC node --test` and then `TZ=America/New_York node --test`, and acceptance uses `npm test`. Tests: naive datetime rejected, date-only event date accepted, a UTC timestamp after 18:30 counts as the next IST day.
- A `VolumeContext` holds numerator as `Quantity`, a nullable baseline `Quantity` with matching unit and segment, a bucket `{sessionType: 'regular', elapsedMinutes}` for each where `elapsedMinutes` is an integer or `null` for the full session, matched on both fields, the numerator's session date, the baseline method text, rule version and coverage. A null or zero baseline yields an `unavailable` ratio with a reason code, never `0×` or `Infinity`; the required-field test treats the baseline as nullable rather than optional. Mismatched buckets, units or segments are rejected. The ratio displays to one decimal with half-up rounding computed on integers, for example `2.8×`. Tests: null and zero baselines give unavailable, each mismatch rejected, rounding at a trailing 5.
- `VolumeProfile` bins are sorted, contiguous and non-overlapping half-open intervals `[low, high)`, tick-aligned, with integer quantities summing to covered quantity. Volume-profile estimation is outside this slice; SPEC.md records that a future estimator must allocate integer quantities with a deterministic largest-remainder rule.
- `text.js` provides `formatLevel(level)`: `₹686.40`, `₹684.00–₹686.40`, `₹1,234.5678 weighted average`, and `₹1,234.56 trade or weighted average` for `ambiguous` semantics. Display strings are plain text; SPEC.md requires renderers to insert them with `textContent`, never as HTML. Quantities use Indian digit grouping (`1,20,000`). Dates show as `09 Oct 2026` with a zero-padded day. Times show `HH:MM:SS` IST when the record's own time (exchange time, confirmation time, observation time, or publication time for reported records) is on the same IST day as `asOf`; otherwise `09 Oct HH:MM:SS`, or `09 Oct 2025 HH:MM:SS` in a different year. Lag text is `published same day`, `published 1 day later` or `published <N> days later`.
- `evidenceLabel(subject, selector)` and `evidenceLine(subject, asOf, selector)` in `display.js` cover every display kind from one SPEC.md table, with units from `Quantity`. Rows: `Buy orders` (bid side selected) or `Sell orders` (ask side selected) with `Visible · 24,000 shares · as of 10:42:03`, showing the selected level's quantity; `Chart zone` with `Estimated · <rule version> · confirmed <time>`; `Reported buy`, `Reported sell`, `Reported transaction` (no side) or `Reported holding` with `Reported · <participant> · <event date> · published <lag>`, and a classified institutional record adds `· institutional per <classification source>` after the participant; `Traded volume` with `Exact trades · <window>` or `Estimated from <resolution> bars · <window>`, the window shown as `09 Oct 2026 09:15–15:30`; `Now` with `₹689.80 · as of <time>` for a `Quote`; `Volume` with `2.8× usual · <baseline method>` or `Volume unavailable · <reason>` for a `VolumeContext`; `Futures context` with `HINDALCO 28 Oct 2026 FUT · volume <n> contracts · OI <n> contracts · as of <time>`. `SetupCandidate` and `Instrument` are not display kinds and throw. Tests assert exact strings for every row.
- The no-institutional-wording rule covers wording the product generates. A participant name is shown exactly as reported; a test uses `Example Institutional Fund (synthetic)` with classification `unknown` and asserts that the line adds no generated institutional wording.
- `stateText(stateResult, subject, asOf)` takes the full `evidenceState` result and gives the visible wording for every non-current state: `Historical · <event date>` for reported records, `Historical · <window>` for volume profiles, `Stale · as of <time>`, `Partial coverage · <observed>/<expected> <unit>` (a volume profile shows covered/total shares), `Expired zone · <date>`, `Superseded by version <n>`, `Withdrawn by source` and `Unavailable · <reason>`. `displayStatus(subject, asOf, policy, related)` returns `Live` only for a current observed `LiquiditySnapshot`, `Quote` or `InstrumentContext`; the state text alone for any other observed record or state; `Demo data` for a current synthetic subject; and `Demo data · <state text>` for a non-current synthetic subject, including synthetic `unavailable` values. Tests assert every string, that a synthetic record never displays `Live`, and that an observed chart zone never displays `Live`.
- `availabilityText(kind, situation)` uses one lookup table in `text.js` keyed by kind (`demo`, `chart`, `depth`, `institutional`, `futures`) and situation (`not_connected`, `no_match`, `no_data_for_instrument`, `chart_only`, or a futures reason). It returns `Demo data`; `Chart data only`; `No matching institutional report available` when the source is connected without a match; `Institutional reports unavailable · source not connected`; `Visible orders unavailable · source not connected`; `Visible orders unavailable · no depth for this stock`; and `Futures context unavailable · <reason>` with reason one of `no contract in source`, `source not connected` or `no history for this contract`. In fixture mode the synthetic fixture source counts as connected. Tests assert each string, including a source-not-connected case for the disconnected state.
- Negative label tests: a `LiquiditySnapshot` never renders institutional or `Reported` wording and its constructor rejects participant or classification fields; a `VolumeProfile` never renders `Buy orders`, `Sell orders` or `Visible`; a `ChartZone` never renders orders, reported or institutional wording.
- Fixtures export `FIXTURE_AS_OF` and `FIXTURE_POLICY` so each fixture's state is deterministic, and a test checks every fixture's `evidenceState`. They cover: a `Quote` per instrument; current, stale and partial depth on both sides; a chart-only instrument; a current and an expired chart zone; a reported buy with unknown classification; a reported sell with a documented classification; a side-less reported transaction; a corrected disclosure and a withdrawn one; an exact, an estimated and a partial volume profile; a normal, a stale and an unavailable `VolumeContext`; an `InstrumentContext` with futures coverage and an instrument with none; an instrument with no institutional record; and a buying and a selling `SetupCandidate`, one with a historical reported primary level. Fixture prices are decimal strings. Every fixture is provenance `synthetic` and every synthetic participant name contains `(synthetic)`.
- SPEC.md maps every DESIGN.md §9 state to its owner: this slice covers Fixture/demo, Partial coverage, Stale/disconnected, No institutional match, Chart-only, Estimated profile and No futures coverage; Live is slice 4; Loading is slice 2; Fewer than five, No matches and Outside shortlist are slice 5; Sparse or pending history is slice 3.
- `sources.js` and DATA_CONTRACT.md share one vocabulary: each source has a connection status of `not_connected`, `synthetic` or `observed`, and each candidate provider has a verification status of `unverified` or `verified`. Source ids are `fixture`, `daily-bars`, `intraday-bars`, `depth`, `quotes`, `trade-level-volume`, `institutional-disclosures`, `participant-classification`, `instrument-master`, `futures-eod`, `sector-membership`, `trading-calendar` and `corporate-actions`. SPEC.md states that the institutional label will be rare until a participant-classification source is chosen. In this slice `fixture` is `synthetic` and every other source is `not_connected`. Candidate providers come from the MARKET_XRAY_REVIEW.md and MARKET_XRAY_FUNDAMENTALS.md source pointers and are all `unverified`.
- DATA_CONTRACT.md states that handoff §3 lists eleven entries naming fifteen record types and has three tables. Record types: seventeen rows (the fifteen plus `Instrument` and `Quote`) with columns record type, implemented in slice, required fields, optional fields, timestamps and availability rule, coverage, rule version, limitations. Sources: one row per source id with columns source id, kind, connection status, candidate providers with verification status, cadence, entitlement, limitations. Product claims: the claims Now price, primary level, visible orders, reported institutional activity, chart zone, traded volume at price, unusual volume, futures context, sector context, past comparisons and coverage line, each with columns claim, records, sources and what the claim cannot establish.
- `src/evidence.js` exports the single `RECORD_KINDS` list, including the kinds from `src/instrument.js`. `test/contract-drift.test.js` checks that every record kind matches a first-column entry of the record-types table, that every record-type row names at least one source id from the sources table, and that every source id matches a first-column entry of the sources table with the same connection status and the same candidate verification statuses.
- `test/portability.test.js` checks statically that files under `src/` use only static `import … from './…'` statements, one per statement, with no dynamic `import()`; it strips comments and string and template literals with a small fail-closed scanner that rejects any regex literal in `src/` (use `new RegExp`), then checks that no `process`, `Buffer`, `require` or `node:` remains. A runtime guard in the tests replaces `Date` so `Date.now()` and an argument-less `new Date()` throw while `src/` functions run. Local-time getters are caught by the two fixed-zone test runs.
- STATUS.md says the first milestone remains open, names the missing evidence (no real instrument, no real disclosure, no depth snapshot) and gives the source feasibility probe as the next step, noting that any sample download needs the user's approval.
- SPEC.md states the differentiator: honest typed evidence, the five-buying and five-selling shortlist and same-stock history, since order-book depth and bulk-deal data are already available in broker apps and free screeners.
- Effort budget: human about 4 days, CC about 2–3 hours. If the build overruns, cut exact-string tests for the futures line and the rarest state texts first; the honesty rules (negative labels, synthetic never `Live`, unavailable never zero, availability-time checks, `primaryLevel` and `isActiveBookLevel`) are never cut.
- `market-xray/TODOS.md` lists the deferred work and is linked from STATUS.md: first, the no-cost source feasibility probe as slice 1b, run before slice 2, covering public NSE end-of-day archives (equity, F&O, bulk and block deals, index constituents, holidays, corporate actions) and broker documentation, with no account or purchase, and sample-row downloads only with the user's approval, so one real disclosure row, one daily price row and one F&O row can load through the constructors as `observed` fixtures; second, `SetupCandidate` exclusion reasons and the expired and stale exclusions, owned by `ScanSnapshot` gates in slice 5; third, price distance calculations for slice 5 reasons; fourth, for slice 2, render `displayStatus` on every row, insert strings with `textContent`, and add the acceptance check "would I use this over my broker app plus a free bulk-deal screen?".
- The product directory is `Market-X-Ray-Fresh-Session-Handoff/market-xray/`, beside the handoff documents it implements, and PLAN_SLICE1.md is the plan of record.
<!-- /autoplan-accepted:ceo -->

<!-- autoplan-accepted:dx -->
- Where a later amendment changes an earlier sentence, the later text wins. SPEC.md carries one Public API table (module, function, signature, return value, errors thrown) that is the source of truth for signatures and supersedes positional signatures written in earlier amendments.
- `src/index.js` only re-exports the public API with `export … from './…'`, and the portability test applies the `./` rule to re-exports as well as imports.
- Record constructors are named `make<Kind>(input)`, for example `makeChartZone`, take one plain object and return a frozen record whose `kind` is the PascalCase type name. Price fields accept a decimal string or a `Price`. `recordToInput(record)` returns a plain object the matching constructor accepts unchanged, and a test round-trips every fixture.
- Constructors register every record in a module-private `WeakSet`. Every consumer function (`primaryLevel`, `evidenceState`, the display functions and `makeSetupCandidate`) throws `ContractError` code `unvalidated_record` for an object no constructor created. `reviveRecord(json)` rebuilds a record through its constructor. A test passes a JSON copy of a valid fixture and expects rejection.
- Consumer functions take `(subject, ctx)` with `ctx = {asOf, policy, related, selector}`, and unknown `ctx` keys are rejected. A missing required key throws `ctx_required` naming the key. For `InstitutionalActivity`, `related` is required (`related_required`), and an explicit empty array means the caller checked and found no other versions. A test covers the forgotten-`related` case.
- `primaryLevel`, `evidenceLabel`, `evidenceLine` and `evidenceParts` throw `selector_required` for a `LiquiditySnapshot` without a selector.
- `evidenceParts(subject, ctx)` returns `{label, tag, segments: [{role, text}]}` and `evidenceLine` is the segment texts joined with ` · `. `statusParts(subject, ctx)` returns `{status, demo, stateText}` and `displayStatus` joins them. Tests assert both parts and joined strings, including a participant name that contains ` · `.
- Every specific error class extends `ContractError`. Messages follow `<kind>.<field>: <problem> (got <value>, expected <rule>). Fix: <hint>. See SPEC.md#err-<code>` and include the record or fixture id when known; a tick error names the nearest valid prices. `src/errors.js` exports a frozen `ERROR_CODES` map, SPEC.md has one row per code with an `err-<code>` anchor, and the drift test checks every code has a row. Unit-test files other than the fixtures test do not import `fixtures.js`, so one bad fixture fails one test file and names its id.
- One code registry in `text.js` covers `unavailable` reason codes, `evidenceState` reason codes, availability situations and futures reasons. `availabilityText` accepts an `unavailable` value and reads connection status from `sources.js`, whose registry carries an explicit `mode` field (`fixture` in this slice).
- SPEC.md has a glossary mapping each concept to its record kind, source id, availability kind and label, and the drift test checks it. The correction fields are `sourceVersion` and `supersedesSourceVersion`, distinct from `ruleVersion`; they replace `version` and `supersedesVersion` in earlier amendments.
- `src/evidence.js` exports `PROPOSED_POLICY` with the default ages marked proposed and unvalidated, `FIXTURE_POLICY` is derived from it, and a missing policy throws `ctx_required`. `src/evidence.js` also exports `CONTRACT_VERSION` (`'1'`), shown in DATA_CONTRACT.md and STATUS.md; STATUS.md keeps a short contract change log, and any change to a record's required fields bumps the version.
- `package.json` sets `engines.node` to `>=22` and has scripts `test:utc` (`TZ=UTC node --test "test/**/*.test.js"`), `test:ny` (the same under `TZ=America/New_York`), `test` running both through npm so the failing zone is named, and `demo` running `node examples/print-fixtures.js`. Test helpers live in `test/_support/`.
- `examples/print-fixtures.js` prints the label, evidence line and display status of every fixture at `FIXTURE_AS_OF`, and a test runs it and checks that the output contains `Demo data` and never `Live`.
- `README.md`, under 50 lines, is the entry point: what this is, a three-step quick start (`cd market-xray`, `npm test`, `npm run demo`), how to run one test file, a file map, the honesty rules, and a note that browser use needs an HTTP server because ES modules do not load from `file://`.
- Price parsing is a character loop, not a regular expression. The portability scanner allows `String.raw` templates and reports `file:line:col`, with a hint when a slash it rejected may be division.
- `jsconfig.json` enables `checkJs` and `strict` for editors, with a JSDoc `@typedef` for every record and for `ctx`. STATUS.md states that no type check runs in `npm test`.
- The drift test checks both directions for rows marked implemented in slice 1, matches first-column cells written exactly as `` `Kind` ``, and names the missing row when it fails.
- Every record accepts an optional `sourceRef {url or file, row, retrievedAt}` that is never displayed.
- SPEC.md gives each normative rule an id that test names reference, has one table of which inputs throw and which return `unavailable`, keeps the differentiator in a non-normative section, and states that `method: 'exact'` on a `VolumeProfile` is a source claim until a trade-level adapter exists.
- The effort budget rises by about 45 minutes of CC time for these items.
<!-- /autoplan-accepted:dx -->

<!-- autoplan-accepted:eng -->
- Build order: step 0 writes SPEC.md's Public API table and the consolidated rules from this plan, applying "later text wins"; implementation then follows SPEC.md in this order: `errors.js`, `registry.js`, `codes.js`, `price.js`, `quantity.js`, `time.js`, `instrument.js`, `text.js`, record constructors, state, display, `sources.js`, fixtures, docs and drift tests, portability test, example and README.
- The `InstitutionalActivity` transaction/holding field is `activityType`. An `unavailable(...)` value has `kind: 'Unavailable'` and `missingKind`, and is registered so consumers accept it.
- `src/registry.js` (imports only `errors.js`) exports `register` and `isRegistered`; every `make<Kind>`, including `makeInstrument`, registers through it. `src/codes.js` (imports nothing) holds every reason, situation and error code; `text.js` maps codes to wording, and `evidence.js` imports codes, not wording.
- Instruments are compared by `instrumentKey` (exchange, segment, symbol, series, and expiry for futures), and a test checks that revived fixtures pass the same-instrument check.
- A derived source event id is built from publication identity (source file or publication date plus row ordinal, participant normalised for case and whitespace), never from fields a correction can change. A source with no stable identity must supply `supersedesSourceEventId`, or the record is marked `correctionsLinkable: false`. A test corrects a row's quantity and expects the original to show `superseded`.
- Timestamps are parsed by a strict character-level parser accepting `YYYY-MM-DDTHH:MM:SS`, optional `.f` to `.fff`, and `Z` or `±HH:MM`; it checks every field's range, confirms the value round-trips, rejects more than three fractional digits, and normalises to epoch milliseconds. Tests: `18:29:59.999Z` and `18:30:00Z` IST day boundary, 31 December crossing, 29 February, rejection of `02-30` and `T24:00`.
- `inferred_end_of_day` publication time is 23:59:59+05:30 on the publication date, and a test shows an `asOf` of 16:00 that day cannot see the record.
- `Price.minor` is a safe-integer `Number` and `scale` is at most 8, both validated at parse; BigInt is used only transiently inside comparisons and never stored. One `comparePrice` handles all ordering, uniqueness, bin contiguity, inversion and tick checks across scales, with a test that `686.4` and `686.40` collide.
- Display decimals: prices on a tick grid display at the larger of their own scale and the tick's scale; reported prices keep their source precision.
- Indian digit grouping is a small pure function, not `Intl`, so output does not depend on the ICU build.
- `LiquiditySnapshot` side coverage `expected` is the depth the source promises, and a side is `partial` only when the source flags truncation; an empty, untruncated side is valid and labelled `No visible buy orders` or `No visible sell orders`, with a test for an empty ask side at upper circuit.
- `Live` is shown only for a current observed `LiquiditySnapshot` or `Quote`; futures context always shows `as of <time>`. `Quote` has no coverage field and its states are `current` or `stale`.
- `related` means all versions of the subject's event, subject included and deduplicated by identity; a version with a different `sourceEventId` is rejected. `resolveAsOf(versions, sourceEventId, asOf)` returns the version to show.
- `availabilityText(kind, situation, registry)` takes the source registry as an argument.
- `VolumeContext` buckets use the regular session 09:15–15:30 IST, and SPEC.md names special sessions as a limitation. A context is `stale` when its session date is before `policy.latestSessionDate` or when `asOf` is more than `policy.maxVolumeContextAgeMs` after its bucket end within the same session, and its line shows `as of <bucket end>`.
- Profile windows are a single session. Coverage text takes its unit from `Quantity`. Depth quantities must be above zero; volumes and open interest may be zero. Value in rupees is a `Price`. Times show no literal `IST` suffix. The lag token is `same day`, `1 day later` or `N days later` after the word `published`.
- `src/index.js` does not export fixtures. DATA_CONTRACT.md escapes pipes in cells as `\|`, and the provider cell is written as `name (status); name (status)` for the drift test.
- The portability scanner detects regex literals with the previous-significant-token rule, so division is allowed; it also statically bans `Date.now`, argument-less `new Date()`, local-time getters, `getTimezoneOffset`, `toLocale…` and `Intl.DateTimeFormat`. A test asserts that `TZ` took effect, and the suite also runs under `TZ=America/St_Johns`. SPEC.md states the project's scripts are POSIX-only.
- Hardening: `sourceLink` and `sourceRef.url` must use `https:`; displayed strings (participant, classification source, rule version, baseline method) reject control and bidi-override characters and are capped at 200 characters; error messages truncate echoed values to 80 characters; constructors never spread input and reject a `__proto__` key; mutating a nested level or bin throws in strict mode.
- Extra tests: a seeded, deterministic Price parser fuzz round-trip, bound checks on `minor` and `scale`, inclusive boundaries where `asOf` equals availability, correction or invalidation time.
- SPEC.md says record fields must be read through `evidenceState`, because a record can hold times later than `asOf`.
- Effort: the realistic estimate for the whole accepted plan is CC about 5–7 hours and human about 2 weeks, replacing earlier figures. If it overruns, cut in this order: futures-line exact string, glossary drift check, nearest-valid-price hints in errors, the example script, `jsconfig.json`; the honesty rules are never cut.
- TODOS.md adds, for later slices: pre-index `related` by `sourceEventId` before the full scan; a validation and freeze budget for live depth ticks; records must be revived after `structuredClone` or `postMessage` to a worker.
<!-- /autoplan-accepted:eng -->
## Review record

### Run context

- Run: `HEAD-20261011-221007`, restore point `/Users/suvrajeet/Documents/New project/.gstack/tmp/autoplan/HEAD-autoplan-restore-20261011-221007.md`.
- Repo: `/Users/suvrajeet/Documents/New project` is a git repo with no commits and no remote; base branch falls back to `main`. No CLAUDE.md, TODOS.md or design doc applies. `/office-hours` offer skipped: the user's request says "Do not restart broad discovery" and the handoff says "Do not reopen office-hours discovery" (CLAUDE_BUILD_HANDOFF.md:49).
- Scope: UI scope no (0 view-term matches); DX scope yes (scope tool: `package` ×1, `implement` ×1, threshold 2, input sha `b8a6c30f…`).
- Outside voice: Codex `not_installed`; outside coverage unavailable for every phase. Native Claude passes run.
- CEO methodology `autoplan-ceo-methodology-DiNe6i/methodology.md` (2503 lines) read in full: ranges 1–600, 601–1200, 1201–1800, 1801–2400, 2401–2503 (EOF).
- CEO amendment checkpoint: `/Users/suvrajeet/Documents/New project/.gstack/tmp/autoplan/autoplan-ceo-bonAXj/ceo-implementation.md`.

### CEO Step 0

**System audit.** No git history, stashes or branches. No TODO/FIXME markers apply. Cross-project learnings are off and project learnings are empty. Brain digests are cold. Recovered active decisions (sector context only, 1–4 week horizon, descriptive strength/age/fading) are honoured: sector scoring is outside this slice. Taste references: FIELD v3's `scanUniverse()` evaluating every record before capping (orderflow-ui/app.js:49) and its `rupees()` en-IN formatter (app.js:36) are good patterns; its float prices (app.js:13–32) and one-line render functions mixing data and HTML (app.js:60–94) are patterns to avoid. Landscape search skipped per user instruction; Archive A of ORDERFLOW_KNOWLEDGE_BASE.md already holds the dated competitive research.

**0A Premise challenge.** The real problem is that later slices (UI, scanner, history, adapters) need one vocabulary that cannot mislabel evidence; the review's P0 finding was exactly that mislabelling risk (MARKET_XRAY_REVIEW.md:15–16). The plan solves that directly, but it is a foundation: nothing user-visible changes until slice 2. Do-nothing cost: the UI and history slices would each invent data shapes and the "chart zone shown as buy orders" failure returns. The biggest strategic risk is not in this slice: data access (depth across the universe, institutional classification) is unproven, and slice 1 cannot reduce it.

| # | Premise | Receipt | Verdict |
|---|---|---|---|
| 1 | Market X-Ray is specified, not implemented | START_HERE.md:7 | verified |
| 2 | Milestone 1 is the source and evidence contract | CLAUDE_BUILD_HANDOFF.md:93–115 | verified |
| 3 | Typed fixtures continue locally when access is missing | CLAUDE_BUILD_HANDOFF.md:115 | verified |
| 4 | FIELD v3 is vanilla JS, 20 synthetic stocks, no build | orderflow-ui/finalized.json:6; app.js:12–33 [measured: 20]; README.md:15 | verified |
| 5 | The 47 checks do not validate the new slice | CLAUDE_BUILD_HANDOFF.md:183; verification.json [measured: 47/47 pass] | verified |
| 6 | No external source has been connected or bought | ORDERFLOW_KNOWLEDGE_BASE.md:131; MARKET_XRAY_REVIEW.md:42 | verified |
| 7 | `node --test` exists on this machine | `node --help` [measured: v22.22.0] | verified |
| 8 | `Intl.NumberFormat('en-IN')` groups BigInt | node probe printed `1,23,456` [measured] | verified |
| 9 | The same modules load unchanged in a browser | none yet | unverified |
| 10 | Handoff §3 names eleven records | CLAUDE_BUILD_HANDOFF.md:99–109 [measured: 11 bullets naming 15 types] | verified with correction |
| 11 | Contract and typed core come before UI and history | CLAUDE_BUILD_HANDOFF.md:51–53, 93, 117; ORDERFLOW_KNOWLEDGE_BASE.md:117 | verified |
| 12 | One real instrument and one real disclosure are needed before claiming the core works | CLAUDE_BUILD_HANDOFF.md:54 | verified |

unverified=1

**0B Existing code leverage.**

| Sub-problem | Existing code | Reuse |
|---|---|---|
| Indian price formatting | `rupees()` app.js:36 (float `toLocaleString`) | Reuse the `en-IN` locale; replace the float path with string/BigInt so `686.40` keeps its digits |
| Fixture symbols, prices, zones | `stocks` app.js:12–33 | Reuse as synthetic `ChartZone` and `Instrument` fixtures, prices copied as strings |
| Whole-universe evaluation before capping | `scanUniverse()` app.js:49–56 | Pattern for slice 5; not used in slice 1 |
| Typed evidence, sources, contract | none | New; nothing to refactor |

REALITY: premise-table pass 12 premises, unverified=1 (browser portability) CLAUDE_BUILD_HANDOFF.md:99
REALITY: already-done pass no commits or remote; no DATA_CONTRACT/SPEC/STATUS/evidence.js under the repo (find depth 3) market-xray/PLAN_SLICE1.md:1
REALITY: surface-check pass `node --test` and `Intl.NumberFormat('en-IN')` BigInt verified locally; no routes or other CLIs named market-xray/PLAN_SLICE1.md:48
REALITY: binding-decisions pass branch decision log empty; recovered sector decisions respected ORDERFLOW_KNOWLEDGE_BASE.md:30
REALITY: numbers finding "eleven records" is eleven bullets naming fifteen types [measured]; 20 fixtures and 47 checks [measured] CLAUDE_BUILD_HANDOFF.md:99
REALITY: deferred-asks pass no linked issue; user asks (summary, SPEC/STATUS, smallest slice) all covered; 5/5 shortlist, history and sectors sequenced to slices 2–5 by the handoff CLAUDE_BUILD_HANDOFF.md:117
REALITY: pr-count pass no .gstack/ship-policy.json so the default is one change set per wave; this plan is one wave with no split, and with no remote nothing is queued market-xray/PLAN_SLICE1.md:51
PLAN_REALITY: phase=ceo rows=7/7 missing=none unverified=1 verdict=complete

**0C Dream state.**

```
  CURRENT STATE                   THIS PLAN                         12-MONTH IDEAL
  FIELD v3 synthetic lists;  ---> written contract + tested    ---> background service over the
  Market X-Ray only in docs;      typed-evidence core, source       chosen NSE universe; 5/5 shortlist
  no typed evidence; no data      registry, synthetic fixtures;     with exact typed levels; dated
                                  nothing user-visible yet          institutional reports; depth for
                                                                    covered names; 1/3/5-day history;
                                                                    honest coverage line; no execution
```

The plan moves toward the ideal by fixing the vocabulary every later slice uses. It delivers no user-visible value on its own.

**0E Mode.** `Mode: SELECTIVE EXPANSION; approved decisions: none.` Fixed by the autoplan CEO override. File count [estimated]: 14 base files.

**0G HOLD checks.** (1) Complexity: about 14 small files, no services or classes; each file maps to one contract concept, so fewer files would merge unrelated concepts. (2) Minimum: the contract doc, `price.js`, `evidence.js` and tests are the core; `sources.js` and `fixtures.js` are needed for "unavailable" rendering and fixture continuation. Nothing deferrable without breaking the goal. (3) All stated invariants and acceptance criteria retained. No current-scope deferrals.

**0G 10x and delight scan.** 10x version: the contract cannot drift from code, the label rules become the single source of UI copy, and fixtures cover every DESIGN.md §9 state so slice 2 can be built and tested with no external source. Platform potential: `evidence.js` and `sources.js` become the shared core for UI, scanner, history and adapters; an adapter's only job becomes producing validated records.

| ID | Candidate | Effort | Risk | Decision | Principle |
|---|---|---|---|---|---|
| CEO-E1 | Minimal `SetupCandidate` record (one primary level, evidence ids, reasons, rule version) | S | low | ACCEPTED | P2 in blast radius, 1 file |
| CEO-E2 | `Instrument` identity record with tick size; needed by the plan's own tick-alignment rule | S | low | ACCEPTED (fix) | P1, plan consistency |
| CEO-E3 | `evidenceState(record, asOf, policy)` → live/stale/historical/unavailable | S | low | ACCEPTED | P1, handoff §7 bullet 3 |
| CEO-E4 | Contract-drift test (code kinds and source ids appear in DATA_CONTRACT.md) | S | low | ACCEPTED | P2 |
| CEO-E5 | Script printing a label matrix | S | low | SKIPPED | P4, duplicates SPEC label table and tests |
| CEO-E6 | Fixtures for every DESIGN.md §9 state | S | low | ACCEPTED | P1 |
| CEO-E7 | `evidenceLine()` exact row strings from DESIGN.md §4 | S | low | ACCEPTED | P2 |
| CEO-E8 | Browser-portability guard test for `src/` | S | low | ACCEPTED | P2, closes unverified premise 9 statically |
| CEO-E9 | Correction chain on `InstitutionalActivity` (handoff §3 "correction version") | S | low | ACCEPTED (fix) | P1, source requirement |
| CEO-E10 | Timestamp format rule (explicit offset; date-only trade dates) | S | low | ACCEPTED (fix) | P5 |
| CEO-E11 | `VolumeContext` missing/zero baseline → unavailable; bucket match | S | low | ACCEPTED (fix) | P1, handoff §7 bullets 4 and 10 |
| CEO-D1 | No-cost source feasibility probe (public NSE archives, broker docs; no accounts or downloads) | M | low | DEFERRED to TODOS.md, first task of slice 4 | P3; outside a local slice; TASTE |
| CEO-D2 | Product directory inside the handoff folder vs repo root | S | low | inside handoff folder | TASTE |

**0I Temporal interrogation.** Human ~2–3 days / CC ~1–2 hours.

```
  HOUR 1 (foundations):   ESM with "type":"module"; node:test; prices as strings in fixtures
                          (JSON numbers drop trailing zeros); tick size comes from Instrument,
                          synthetic fixtures use 0.05 because every FIELD price is a 0.05 multiple
  HOUR 2-3 (core logic):  which time is "event time" per kind (zone confirmation, depth exchange
                          time, reported trade date + publication time); bin edges [low, high)
                          contiguous and tick-aligned; weighted-average precision up to 4 places
  HOUR 4-5 (integration): Object.freeze is shallow, so nested level arrays need deep freeze;
                          en-IN formatting of BigInt integer part plus fixed decimal text
  HOUR 6+ (polish/tests): one test file per module, contract-drift and portability tests,
                          STATUS.md honesty lines
```

Feasibility blockers: none for a local slice. Pending for later slices: universe choice, provider choice, classification source.

### Baseline edits

<!-- autoplan-baseline-edits:ceo {"sourceSha256":"b8a6c30fb82191fb3eb7106da059c9583f73b88799dad9bc0efa47cc985cd9dc","replacements":[{"oldText":"compare and distance across scales; range formatting;","newText":"comparison across scales; range formatting;"},{"oldText":"Covers all eleven records named in handoff §3, including the history, sector and scan records that later slices implement.","newText":"Covers all fifteen record types named in handoff §3's eleven entries with one row per record type, including the history, sector and scan records that later slices implement, plus a separate table mapping each product claim to its records."},{"oldText":"`Quantity` as `{value: integer, unit: 'shares' | 'contracts'}`; `addQuantity` throws on unit mismatch so cash shares can never be summed with futures contracts.","newText":"`Quantity` as `{value: integer, unit: 'shares' | 'contracts', segment: 'EQ' | 'FUT'}`; `addQuantity` throws on a unit or segment mismatch so cash shares can never be summed with futures volume."},{"oldText":"with status `unavailable`, `synthetic` or `observed` and the exact missing piece. `availabilityText(kind, hasRecord)` separates","newText":"with connection status `not_connected`, `synthetic` or `observed` and the exact missing piece. `availabilityText(kind, situation)` separates"},{"oldText":"5. `market-xray/test/` — `node:test` suites runnable with `node --test` from `market-xray/`.","newText":"5. `market-xray/test/` — `node:test` suites run by `npm test` from `market-xray/`."},{"oldText":"its primary level is `historical` and is rejected anywhere a live liquidity level is required.","newText":"its primary level has liveness `historical`, and `isActiveBookLevel()` returns false for it."},{"oldText":"- A `LiquiditySnapshot` level is one price; a grouped range is refused unless a grouping rule version is supplied.","newText":"- A `LiquiditySnapshot` level is one price; grouped ranges are refused in this slice because no grouping rule exists yet."},{"oldText":"- `InstrumentContext` keeps contract, expiry, lot size and units; adding its volume to stock shares throws.","newText":"- `InstrumentContext` takes contract, expiry and lot size from its futures `Instrument`, keeps its own volume and open-interest units, and adding its volume to stock shares throws."},{"oldText":"non-tick-aligned observed prices","newText":"prices not aligned to the instrument's tick"},{"oldText":"- `node --test` passes from `market-xray/` with zero installed packages.","newText":"- `npm test` passes from `market-xray/` with zero installed packages, running the suite under `TZ=UTC` and again under `TZ=America/New_York`."},{"oldText":"- No file outside `market-xray/` is modified.","newText":"- No file outside `market-xray/` is modified.\n- Every item under Review amendments below is part of the deliverables, the test rules and this acceptance list.\n\n## Review amendments\n\nAdded by the CEO review and its spec review loop; each item is binding."}]} -->

### Accepted obligations

<!-- autoplan-accepted:ceo -->
- Module map and import order, with no cycles: `errors.js`, `price.js`, `quantity.js` and `time.js` (IST helpers) import nothing beyond `errors.js`; `instrument.js` imports `price.js` and `time.js`; `text.js` holds every user-visible string as constants and pure templates and imports only `price.js`, `quantity.js` and `time.js`; `evidence.js` holds the records, `primaryLevel`, `isActiveBookLevel`, `evidenceState`, the version-chain functions and `SetupCandidate`; `display.js` holds `evidenceLabel`, `evidenceLine`, `stateText` and `displayStatus` and imports `evidence.js` and `text.js`; `sources.js` holds the source registry and `availabilityText` and imports `text.js`; `fixtures.js` imports the rest. Constructors reject unknown fields and deep-freeze records, including nested levels and bins. `evidenceState` is an ordered list of small rule functions applied in precedence order, none branching more than five ways.
- `errors.js` defines `ContractError` carrying `{kind, field, code}`, plus `NotALevel`, `UnitMismatch`, `TickMisaligned` and `PriceFormatError`. `src/` has no catch-all handlers; an invalid fixture fails at import so tests fail loudly. Quantities, coverage counts and versions must be safe integers.
- Add `src/instrument.js` with an `Instrument` identity record that owns identity and contract terms: exchange (`NSE`), segment (`EQ` or `FUT`), symbol, series, optional ISIN, currency `INR`, and a date-effective tick schedule (`[{from: 'YYYY-MM-DD', tick: Price}]`, sorted with unique dates; band revisions are already resolved into dated entries per instrument) read through `tickSizeOn(instrument, date)`, which throws for a date before the first entry. A `FUT` instrument also requires lot size, the underlying symbol, expiry date and roll convention `single-named-contract` (no continuous series in this slice). Records hold the `Instrument` object itself. Tick-aligned price fields must be whole multiples of the tick in force on their date: depth levels and quote prices use the IST date of exchange time, chart-zone bounds use the IST date of confirmation, profile bin edges use the IST date of the window end. Reported prices are exempt and keep their source precision. Tests: aligned price accepted, misaligned rejected, a tick change applies only from its date, a date before the schedule throws, a four-decimal weighted average accepted.
- `Price` parsing accepts only plain decimal strings with digits and at most one dot followed by digits; it rejects zero, a leading `+` or `-`, leading zeros (except a single `0` before the dot), commas, a trailing dot, exponents, NaN and empty input. Formatting a parsed canonical string returns the same string. `Price` supports comparison across scales; distance calculations are not part of this slice.
- `Quantity` is `{value, unit, segment}` with an integer value, `unit` in `shares` or `contracts` and `segment` in `EQ` or `FUT`; `addQuantity` throws when unit or segment differ, so futures volume reported in underlying shares still cannot be added to cash shares. Tests cover both mismatches.
- Coverage is `{observed, expected, unit}` with integers, `expected` above 0 and `observed` at most `expected`; a record is partial when observed is below expected. Coverage is required on `LiquiditySnapshot` (one coverage per side, in `levels`), `Quote`, `InstrumentContext` and `VolumeContext`.
- Every constructor declares its required and optional fields, mirrored by its DATA_CONTRACT.md row, and a test removes each required field in turn and expects rejection. Every record carries `sourceId`, provenance (`synthetic` or `observed`) and availability time; fixture records carry `sourceId: 'fixture'`. Fields beyond those: `ChartZone` has direction (`bullish` or `bearish`), low, high, origin time, confirmation time, optional invalidation time, optional expiry time and rule version, with origin at or before confirmation, which is at or before any invalidation or expiry. `LiquiditySnapshot` has venue, both sides observed at one exchange time as `bids` and `asks`, each an ordered list of levels `{price, quantity, orderCount?}` with unique prices, descending for bids and ascending for asks, exchange time, receive time at or after exchange time and used as availability time, snapshot semantics fixed to `snapshot`, optional sequence number and per-side coverage. `Quote` has last price, exchange time and coverage. `InstitutionalActivity` has participant as reported, classification `{value: unknown | institutional | non_institutional, source}` where source is required unless value is `unknown`, kind (`transaction` or `holding`), side (`buy`, `sell` or none), optional price with semantics (`execution`, `weighted_average`, or `ambiguous` when the source does not say which), quantity, optional value in rupees, event date, publication time with basis `source` or `inferred_end_of_day`, source link, source event id with basis `source` or `derived` (built deterministically from event date, symbol, participant, side, quantity and price when the source has none), version defaulting to 1, optional `supersedesVersion` and optional status `withdrawn`. DATA_CONTRACT.md marks these disclosure field mappings provisional until the source feasibility probe inspects real rows. `VolumeProfile` has venue, fixed window with start before end, at least one bin, method (`exact`, meaning built from trade records, or `estimated`, which also requires bar resolution and allocation rule), covered quantity, total quantity with covered at most total, and a corrections note. `VolumeContext` has rule version. `InstrumentContext` refers to a futures `Instrument` and its linked stock `Instrument`, whose futures underlying must equal the stock symbol, and holds only observations: volume and open interest as `Quantity` with segment `FUT`, observation time and coverage.
- Availability time rules block hindsight, each with a test: a `ChartZone` becomes available at or after its confirmation time; a depth snapshot or quote at or after its exchange time; an `InstitutionalActivity` at or after its publication time, and a publication date before the event date is rejected; a `VolumeProfile` at or after its window end; a `VolumeContext` at or after the end of its numerator bucket; an `InstrumentContext` at or after its observation time. A zone's invalidation or expiry counts only when it is at or before `asOf`.
- Missing evidence is a typed value `unavailable(kind, reasonCode, {provenance})` returning `{kind, record: null, reasonCode, provenance}`, accepted by `evidenceState`, the text functions and `SetupCandidate` checks, so absence is never a zero. Reason codes are defined in `text.js`.
- `src/evidence.js` holds the `Quote` record and `SetupCandidate`; `src/sources.js` has a `quotes` source id.
- `SetupCandidate` is built from fixture data only, with no gate or ranking logic: instrument, direction (`buying` or `selling`), the evidence records themselves, a primary selector, related correction versions, ordered reason codes defined in `text.js` (placeholders until slice 5 rules exist), `asOf` and a placeholder rule version. Direction mapping: buying pairs with a `LiquiditySnapshot` level selected on the bid side, a reported `buy` or a `bullish` chart zone; selling pairs with an ask-side selection, a reported `sell` or a `bearish` zone. A snapshot used only as supporting evidence is non-directional. Every directional evidence record must match the candidate's direction; `Quote`, `VolumeContext`, `VolumeProfile`, `InstrumentContext`, side-less reported records and `unavailable` values are exempt. It rejects evidence for a different instrument, including an `InstrumentContext` whose linked stock differs; a primary record not among its evidence records; any evidence record not known at `asOf`; a direction mismatch; and a reported primary record with no side, with no price, or superseded or withdrawn at `asOf`. A historical reported level may be primary and keeps its `historical` liveness. Expired and stale exclusions are gate work recorded in TODOS.md for slice 5. Tests cover each rejection and that the candidate's level equals `primaryLevel(record, selector)` exactly.
- `primaryLevel(record, selector)` returns `{recordId, recordKind, low, high, isRange, semantics, liveness, observedAt, ruleVersion}` with semantics in `book`, `zone`, `execution`, `weighted_average` or `ambiguous` and liveness in `observation`, `estimated` or `historical`. For a `LiquiditySnapshot` the selector is `{side, index}` (the choice rule belongs to slice 5) and an out-of-range selector throws `NotALevel`; for other kinds the selector is omitted. It is defined for `LiquiditySnapshot`, `ChartZone` and priced `InstitutionalActivity`; other kinds and price-less records throw a `NotALevel` error. `observedAt` is an ISO string; a reported record's is its date-only event date. `isActiveBookLevel(level)` is true only for a `LiquiditySnapshot` level. Tests: reported and chart-zone levels are never active book levels; `LiquiditySnapshot` refuses a level with `weighted_average` semantics.
- `evidenceState(subject, asOf, policy, related = [])` takes a record or an `unavailable` value plus related correction versions and returns `{state, reason: {code, supersedingVersion?}, demo}`; `demo` is true for provenance `synthetic`. States apply in this precedence: `unavailable` (missing, not yet available at `asOf`, or latest known version withdrawn, with reason code `withdrawn`) > `superseded` (a later version known at `asOf`, with `supersedingVersion`) > `expired` (zone invalidated or expired at or before `asOf`) > `stale` > `partial` > `historical` > `current`. Policy fields are `maxDepthAgeMs`, `maxQuoteAgeMs` and `maxFuturesAgeMs`, measured from exchange or observation time to `asOf` (exactly at the limit stays fresh), and `latestSessionDate`, the latest completed trading session supplied by the caller because no trading-calendar source is connected; SPEC.md states that limitation. Per kind: a valid unexpired chart zone is `current`; a reported transaction or holding is `historical`; a volume profile is `historical`, or `partial` when covered quantity is below total; a volume context is `stale` when its session date is earlier than `policy.latestSessionDate`, otherwise `current`, `partial` or `unavailable`; depth, quotes and futures context can be `current`, `stale` or `partial`. SPEC.md holds this table and marks the default ages proposed and unvalidated. Tests cover every row, the precedence order and the exact age boundary.
- Add a correction chain to `InstitutionalActivity`: `validateVersionChain(records)` rejects duplicate versions per source event id and a `supersedesVersion` that is not lower than its version; `latestKnownVersion(records, sourceEventId, asOf)` returns the highest version whose availability time is at or before `asOf`, or `null`. Ordering is by version number, not publication time. Tests: a correction published after `asOf` stays invisible, out-of-order publication resolves by version, both versions are retained, a withdrawal shows as unavailable, duplicate versions are rejected.
- Timestamps are ISO 8601 strings with an explicit offset (`+05:30` or `Z`); naive datetimes are rejected and `asOf` follows the same rule. A reported event date may be date-only (`YYYY-MM-DD`); publication time must be a full timestamp. All displayed times and calendar-day arithmetic use India Standard Time as a fixed +05:30 offset, never the host time zone. `src/` never calls local-time getters, never reads the clock through `Date.now()` or an argument-less `new Date()`, and takes `asOf` as input. The `test` script runs `TZ=UTC node --test` and then `TZ=America/New_York node --test`, and acceptance uses `npm test`. Tests: naive datetime rejected, date-only event date accepted, a UTC timestamp after 18:30 counts as the next IST day.
- A `VolumeContext` holds numerator as `Quantity`, a nullable baseline `Quantity` with matching unit and segment, a bucket `{sessionType: 'regular', elapsedMinutes}` for each where `elapsedMinutes` is an integer or `null` for the full session, matched on both fields, the numerator's session date, the baseline method text, rule version and coverage. A null or zero baseline yields an `unavailable` ratio with a reason code, never `0×` or `Infinity`; the required-field test treats the baseline as nullable rather than optional. Mismatched buckets, units or segments are rejected. The ratio displays to one decimal with half-up rounding computed on integers, for example `2.8×`. Tests: null and zero baselines give unavailable, each mismatch rejected, rounding at a trailing 5.
- `VolumeProfile` bins are sorted, contiguous and non-overlapping half-open intervals `[low, high)`, tick-aligned, with integer quantities summing to covered quantity. Volume-profile estimation is outside this slice; SPEC.md records that a future estimator must allocate integer quantities with a deterministic largest-remainder rule.
- `text.js` provides `formatLevel(level)`: `₹686.40`, `₹684.00–₹686.40`, `₹1,234.5678 weighted average`, and `₹1,234.56 trade or weighted average` for `ambiguous` semantics. Display strings are plain text; SPEC.md requires renderers to insert them with `textContent`, never as HTML. Quantities use Indian digit grouping (`1,20,000`). Dates show as `09 Oct 2026` with a zero-padded day. Times show `HH:MM:SS` IST when the record's own time (exchange time, confirmation time, observation time, or publication time for reported records) is on the same IST day as `asOf`; otherwise `09 Oct HH:MM:SS`, or `09 Oct 2025 HH:MM:SS` in a different year. Lag text is `published same day`, `published 1 day later` or `published <N> days later`.
- `evidenceLabel(subject, selector)` and `evidenceLine(subject, asOf, selector)` in `display.js` cover every display kind from one SPEC.md table, with units from `Quantity`. Rows: `Buy orders` (bid side selected) or `Sell orders` (ask side selected) with `Visible · 24,000 shares · as of 10:42:03`, showing the selected level's quantity; `Chart zone` with `Estimated · <rule version> · confirmed <time>`; `Reported buy`, `Reported sell`, `Reported transaction` (no side) or `Reported holding` with `Reported · <participant> · <event date> · published <lag>`, and a classified institutional record adds `· institutional per <classification source>` after the participant; `Traded volume` with `Exact trades · <window>` or `Estimated from <resolution> bars · <window>`, the window shown as `09 Oct 2026 09:15–15:30`; `Now` with `₹689.80 · as of <time>` for a `Quote`; `Volume` with `2.8× usual · <baseline method>` or `Volume unavailable · <reason>` for a `VolumeContext`; `Futures context` with `HINDALCO 28 Oct 2026 FUT · volume <n> contracts · OI <n> contracts · as of <time>`. `SetupCandidate` and `Instrument` are not display kinds and throw. Tests assert exact strings for every row.
- The no-institutional-wording rule covers wording the product generates. A participant name is shown exactly as reported; a test uses `Example Institutional Fund (synthetic)` with classification `unknown` and asserts that the line adds no generated institutional wording.
- `stateText(stateResult, subject, asOf)` takes the full `evidenceState` result and gives the visible wording for every non-current state: `Historical · <event date>` for reported records, `Historical · <window>` for volume profiles, `Stale · as of <time>`, `Partial coverage · <observed>/<expected> <unit>` (a volume profile shows covered/total shares), `Expired zone · <date>`, `Superseded by version <n>`, `Withdrawn by source` and `Unavailable · <reason>`. `displayStatus(subject, asOf, policy, related)` returns `Live` only for a current observed `LiquiditySnapshot`, `Quote` or `InstrumentContext`; the state text alone for any other observed record or state; `Demo data` for a current synthetic subject; and `Demo data · <state text>` for a non-current synthetic subject, including synthetic `unavailable` values. Tests assert every string, that a synthetic record never displays `Live`, and that an observed chart zone never displays `Live`.
- `availabilityText(kind, situation)` uses one lookup table in `text.js` keyed by kind (`demo`, `chart`, `depth`, `institutional`, `futures`) and situation (`not_connected`, `no_match`, `no_data_for_instrument`, `chart_only`, or a futures reason). It returns `Demo data`; `Chart data only`; `No matching institutional report available` when the source is connected without a match; `Institutional reports unavailable · source not connected`; `Visible orders unavailable · source not connected`; `Visible orders unavailable · no depth for this stock`; and `Futures context unavailable · <reason>` with reason one of `no contract in source`, `source not connected` or `no history for this contract`. In fixture mode the synthetic fixture source counts as connected. Tests assert each string, including a source-not-connected case for the disconnected state.
- Negative label tests: a `LiquiditySnapshot` never renders institutional or `Reported` wording and its constructor rejects participant or classification fields; a `VolumeProfile` never renders `Buy orders`, `Sell orders` or `Visible`; a `ChartZone` never renders orders, reported or institutional wording.
- Fixtures export `FIXTURE_AS_OF` and `FIXTURE_POLICY` so each fixture's state is deterministic, and a test checks every fixture's `evidenceState`. They cover: a `Quote` per instrument; current, stale and partial depth on both sides; a chart-only instrument; a current and an expired chart zone; a reported buy with unknown classification; a reported sell with a documented classification; a side-less reported transaction; a corrected disclosure and a withdrawn one; an exact, an estimated and a partial volume profile; a normal, a stale and an unavailable `VolumeContext`; an `InstrumentContext` with futures coverage and an instrument with none; an instrument with no institutional record; and a buying and a selling `SetupCandidate`, one with a historical reported primary level. Fixture prices are decimal strings. Every fixture is provenance `synthetic` and every synthetic participant name contains `(synthetic)`.
- SPEC.md maps every DESIGN.md §9 state to its owner: this slice covers Fixture/demo, Partial coverage, Stale/disconnected, No institutional match, Chart-only, Estimated profile and No futures coverage; Live is slice 4; Loading is slice 2; Fewer than five, No matches and Outside shortlist are slice 5; Sparse or pending history is slice 3.
- `sources.js` and DATA_CONTRACT.md share one vocabulary: each source has a connection status of `not_connected`, `synthetic` or `observed`, and each candidate provider has a verification status of `unverified` or `verified`. Source ids are `fixture`, `daily-bars`, `intraday-bars`, `depth`, `quotes`, `trade-level-volume`, `institutional-disclosures`, `participant-classification`, `instrument-master`, `futures-eod`, `sector-membership`, `trading-calendar` and `corporate-actions`. SPEC.md states that the institutional label will be rare until a participant-classification source is chosen. In this slice `fixture` is `synthetic` and every other source is `not_connected`. Candidate providers come from the MARKET_XRAY_REVIEW.md and MARKET_XRAY_FUNDAMENTALS.md source pointers and are all `unverified`.
- DATA_CONTRACT.md states that handoff §3 lists eleven entries naming fifteen record types and has three tables. Record types: seventeen rows (the fifteen plus `Instrument` and `Quote`) with columns record type, implemented in slice, required fields, optional fields, timestamps and availability rule, coverage, rule version, limitations. Sources: one row per source id with columns source id, kind, connection status, candidate providers with verification status, cadence, entitlement, limitations. Product claims: the claims Now price, primary level, visible orders, reported institutional activity, chart zone, traded volume at price, unusual volume, futures context, sector context, past comparisons and coverage line, each with columns claim, records, sources and what the claim cannot establish.
- `src/evidence.js` exports the single `RECORD_KINDS` list, including the kinds from `src/instrument.js`. `test/contract-drift.test.js` checks that every record kind matches a first-column entry of the record-types table, that every record-type row names at least one source id from the sources table, and that every source id matches a first-column entry of the sources table with the same connection status and the same candidate verification statuses.
- `test/portability.test.js` checks statically that files under `src/` use only static `import … from './…'` statements, one per statement, with no dynamic `import()`; it strips comments and string and template literals with a small fail-closed scanner that rejects any regex literal in `src/` (use `new RegExp`), then checks that no `process`, `Buffer`, `require` or `node:` remains. A runtime guard in the tests replaces `Date` so `Date.now()` and an argument-less `new Date()` throw while `src/` functions run. Local-time getters are caught by the two fixed-zone test runs.
- STATUS.md says the first milestone remains open, names the missing evidence (no real instrument, no real disclosure, no depth snapshot) and gives the source feasibility probe as the next step, noting that any sample download needs the user's approval.
- SPEC.md states the differentiator: honest typed evidence, the five-buying and five-selling shortlist and same-stock history, since order-book depth and bulk-deal data are already available in broker apps and free screeners.
- Effort budget: human about 4 days, CC about 2–3 hours. If the build overruns, cut exact-string tests for the futures line and the rarest state texts first; the honesty rules (negative labels, synthetic never `Live`, unavailable never zero, availability-time checks, `primaryLevel` and `isActiveBookLevel`) are never cut.
- `market-xray/TODOS.md` lists the deferred work and is linked from STATUS.md: first, the no-cost source feasibility probe as slice 1b, run before slice 2, covering public NSE end-of-day archives (equity, F&O, bulk and block deals, index constituents, holidays, corporate actions) and broker documentation, with no account or purchase, and sample-row downloads only with the user's approval, so one real disclosure row, one daily price row and one F&O row can load through the constructors as `observed` fixtures; second, `SetupCandidate` exclusion reasons and the expired and stale exclusions, owned by `ScanSnapshot` gates in slice 5; third, price distance calculations for slice 5 reasons; fourth, for slice 2, render `displayStatus` on every row, insert strings with `textContent`, and add the acceptance check "would I use this over my broker app plus a free bulk-deal screen?".
- The product directory is `Market-X-Ray-Fresh-Session-Handoff/market-xray/`, beside the handoff documents it implements, and PLAN_SLICE1.md is the plan of record.
<!-- /autoplan-accepted:ceo -->

### CEO dual voices

- Native Claude CEO reviewer: completed; `INPUT: ceo 8779f4de…` matches snapshot `autoplan-ceo-EZWotY` sha `8779f4dec739…`. Ten findings: 1 critical, 3 high, 6 medium.
- Codex CEO voice: unavailable (`not_installed`). `[subagent-only]`.

```
CEO DUAL VOICES — CONSENSUS TABLE:
  Dimension                            Claude              Codex  Consensus
  1. Premises valid?                   partly (source       N/A    N/A
                                       fields assumed)
  2. Right problem to solve?           yes, mostly          N/A    N/A
  3. Scope calibration correct?        no (wording heavy,   N/A    N/A
                                       probe too late)
  4. Alternatives sufficiently explored? no (EOD-first,     N/A    N/A
                                       probe-before-UI)
  5. Competitive/market risks covered? no                   N/A    N/A
  6. 6-month trajectory sound?         at risk (contract    N/A    N/A
                                       rewrite after probe)
Outside voice unavailable: all six consensus cells N/A, never CONFIRMED.
Single-voice critical flagged: NV1 (source probe sequencing).
```

| ID | Native finding | Disposition | Class |
|---|---|---|---|
| NV1 | Source probe scheduled three slices late; handoff orders contract + feasibility before UI | Probe becomes slice 1b before slice 2; downloads only with user approval; disclosure mappings provisional | Taste (sequence) |
| NV2 | Disclosure contract may not fit NSE bulk-deal rows (no publication time, event id, version; "Trade Price / Wght. Avg. Price") | `ambiguous` price semantics, publication-time and event-id basis fields, version default 1, mappings provisional | Mechanical, P1 |
| NV3 | No participant-classification or instrument-master source | Both source ids added; drift test requires a source per record type; SPEC says institutional label will be rare | Mechanical, P1 |
| NV4 | Exact display copy frozen before UI exists | Keep exact strings (DESIGN.md already specifies the copy and the honesty risk lives in wording); add effort budget and cut order | Taste |
| NV5 | End-of-day-first reframe | Not adopted; would defer observed liquidity, which the confirmed scope keeps core (ORDERFLOW_KNOWLEDGE_BASE.md:113); surfaced at the gate | Taste (surfaced) |
| NV6 | Calendar-day staleness wrong on weekends/holidays | `policy.latestSessionDate` supplied by caller; limitation stated | Mechanical, P1 |
| NV7 | One-sided `LiquiditySnapshot` loses the simultaneous book | Two-sided snapshot, selector `{side, index}` | Mechanical, P1 |
| NV8 | Hand-written tokenizer is the riskiest code | Small fail-closed scanner (no regex literals in `src/`), runtime `Date` guard, TZ runs for getters | Taste (P5) |
| NV9 | Competition and differentiator unstated | SPEC differentiator; slice 2 acceptance check in TODOS | Mechanical, P3 |
| NV10 | Real tickers with synthetic prices | Keep FIELD tickers (P4 reuse); `displayStatus` on every row is a slice 2 obligation | Taste |

### CEO review sections

**Current scope.** Mode SELECTIVE EXPANSION (autoplan override). Accepted: CEO-E1–E4, E6–E15, D2 and every spec-loop and native-voice remedy above. Deferred: D1 (now slice 1b, before slice 2), D3, D4. Skipped: E5. Pending for the gate: NV1 sequence, NV4, NV5, NV8, NV10, D2.

**Section 1 — Architecture.** New code is a pure, synchronous, dependency-free library; there is no server, store or network edge.

```
  errors.js   price.js   quantity.js   time.js        (leaf modules)
      \          |    \       |        /   |
       \         |  instrument.js     /    |
        \        |        |          /     |
         +---- text.js (all wording) -----+
                  |            \
             evidence.js        sources.js (registry, availabilityText)
          (records, state,           |
           levels, versions,         |
           SetupCandidate)           |
                  |                  |
             display.js              |
          (labels, lines,            |
           stateText, status)        |
                   \                /
                    fixtures.js (synthetic, FIXTURE_AS_OF/POLICY)
  ../orderflow-ui/ (FIELD v3): untouched; fixture values copied as strings
```

Data flow, four paths:

```
  HAPPY : fixture literal --> constructor (validate, deep-freeze) --> evidenceState(asOf, policy, related)
                          --> display.js text --> plain string
  NIL   : missing field ---> ContractError{kind, field, code}; fixtures fail at import
          missing evidence --> unavailable(kind, reasonCode) --> "Unavailable · <reason>" / availabilityText
  EMPTY : zero levels on a side --> coverage observed 0 --> partial; zero bins --> ContractError
  ERROR : bad price string --> PriceFormatError; unit/segment clash --> UnitMismatch;
          off-tick price --> TickMisaligned; level on a non-level kind --> NotALevel
```

Evidence state precedence (stateless function, not a stored machine):

```
  subject --> unavailable? --> superseded? --> expired? --> stale? --> partial? --> historical? --> current
                 |               |               |            |          |             |
          missing / future /  later version   zone past    older than  coverage   reported or
          withdrawn           known at asOf   asOf         policy age  below exp. profile window
  Impossible: "Live" for synthetic or for a chart zone (displayStatus forbids); a stale record reaching current.
```

Disclosure version chain:

```
  v1 --(correction published, availableAt <= asOf)--> v2 (v1 superseded)
  v2 --(withdrawal)--> v3 status=withdrawn --> latest known = unavailable
  Invalid: duplicate version for one sourceEventId; supersedesVersion >= version (validateVersionChain rejects)
```

Coupling: `text.js` is shared by `display.js` and `sources.js`; justified because one string, one definition. Scaling: pure O(n) over records; a full-universe scan of about 2,000 instruments is far below any limit; the version chain is O(k) per event. Single point of failure: an invalid fixture breaks the import, deliberately. Security: no endpoints, no inputs beyond code literals. Rollback: delete the untracked `market-xray/` directory, under a minute. Artifact value test: DATA_CONTRACT.md, SPEC.md and STATUS.md were requested by the user and the handoff; their consumers are the next slices and sessions; they retire only when superseded by later versions. Finding A1: `evidence.js` was carrying records and presentation; split into `evidence.js` and `display.js` (accepted, P5).

**Section 2 — Error & Rescue Map.**

```
  METHOD/CODEPATH            | WHAT CAN GO WRONG                     | EXCEPTION CLASS
  parsePrice                 | sign, exponent, comma, zero, lead 0   | PriceFormatError
  addQuantity                | unit or segment differ                | UnitMismatch
  tickSizeOn / constructors  | date before schedule; off-tick price  | ContractError / TickMisaligned
  record constructors        | missing/unknown field, bad order,     | ContractError{kind,field,code}
                             | availability before event, unsafe int |
  primaryLevel               | non-level kind, no price, bad selector| NotALevel
  validateVersionChain       | duplicate version, bad supersedes     | ContractError
  SetupCandidate             | other instrument, unknown at asOf,    | ContractError
                             | direction clash, invalid primary      |
  evidenceState / display    | missing record                        | none: returns unavailable

  EXCEPTION CLASS   | RESCUED? | RESCUE ACTION                         | USER SEES (slice 2+)
  PriceFormatError  | N        | propagate; fixture import fails       | build fails in tests
  UnitMismatch      | N        | propagate                             | test failure
  TickMisaligned    | N        | propagate                             | test failure
  ContractError     | N        | propagate; adapters (slice 4) exclude | excluded row with reason (slice 4/5)
  NotALevel         | N        | propagate                             | test failure
```

No catch-all handlers. Unrescued is correct for a validation library: failure must be loud. Gap carried forward: real adapters must catch `ContractError` per record, log `{kind, field, code}` and exclude the row with a visible reason (TODOS slice 4).

**Section 3 — Security & Threat Model.**

| Threat | Likelihood | Impact | Mitigated? |
|---|---|---|---|
| Participant names from real disclosures containing HTML inserted into the DOM | Medium (slice 4 onward) | Medium | Yes in plan: plain-text strings; SPEC requires `textContent`; slice 2 TODO |
| Supply-chain risk | Low | Medium | Yes: zero dependencies |
| Secrets in code | Low | High | Yes: no credentials in this slice |
| Misleading screenshots of synthetic data | Medium | Medium | Partly: per-record `Demo data`; slice 2 must render per row |

No endpoints, background jobs, file paths or PII. Disclosure participant names are public exchange data.

**Section 4 — Data flow and edge cases.**

```
  INPUT (literal) -> VALIDATION (constructor) -> TRANSFORM (state, text) -> PERSIST (none) -> OUTPUT (string)
     | nil field      -> ContractError                   | stale/partial -> stateText
     | wrong type     -> ContractError                   | unavailable   -> "Unavailable · <reason>"
     | unsafe integer -> ContractError                   | ambiguous price -> "trade or weighted average"
     | huge name      -> kept verbatim (UI truncates, slice 2)
     | out-of-range selector -> NotALevel
```

No async work or shared mutable state, so no ordering hazards. No user interaction in this slice. Findings accepted: safe-integer rule, at least one profile bin, selector bounds, leading-zero rejection.

**Section 5 — Code quality.** Matches the FIELD prototype's plain-module style while dropping its float prices. Names describe purpose. Over-engineering check: only nine record kinds get code; the other eight are documented only. Under-engineering check: deep freeze, unknown-field rejection, safe integers. Complexity: `evidenceState` as a rule pipeline keeps each function within five branches (accepted).

**Section 6 — Tests.**

```
  CODEPATH                         TYPE   HAPPY                      FAILURE                       EDGE
  price parse/format               unit   686.40 round-trip          +1, 1e3, 1,000, 0, 01.5       4-decimal WAP
  quantity add                     unit   same unit+segment          shares+contracts; EQ+FUT      MAX_SAFE_INTEGER
  time (IST)                       unit   format in IST              naive datetime                18:31Z next day
  instrument tick schedule         unit   aligned price              off-tick                      date before schedule
  records x9 constructors          unit   valid fixture              each required field removed   unknown field
  availability rules               unit   at boundary                before event/confirm/publish  equal times
  primaryLevel / isActiveBookLevel unit   each kind                  non-level, no price, bad sel  ambiguous WAP
  evidenceState                    unit   each per-kind row          precedence collisions         age == limit
  version chain                    unit   v2 supersedes v1           duplicate, bad supersedes     out-of-order publish
  SetupCandidate                   unit   buying + selling           other instrument, direction   historical primary
  display labels/lines/state text  unit   exact strings per row      no institutional leakage      cross-day/year times
  availabilityText                 unit   each lookup entry          not-connected case            futures reasons
  fixtures                         unit   all validate, synthetic    —                             state per FIXTURE_AS_OF
  contract drift                   unit   kinds, sources, statuses   missing row                   record row lacks source
  portability                      static imports ./ only            node globals, regex literal   comments/strings
  whole suite                      run    TZ=UTC                     —                             TZ=America/New_York
```

2am Friday test: a synthetic or chart-zone record can never display `Live`, and a reported price can never be an active book level. Hostile QA test: participant `Example Institutional Fund (synthetic)` with unknown classification plus a name containing `<b>`. Flakiness: none; no clock, randomness or network. Pyramid: all unit tests, correct for a pure library. `no_claim`: green tests do not prove any real source matches these shapes (fixtures stand in for every source).

**Section 7 — Performance.** No issues: pure functions over a few dozen fixtures; deep freeze is linear in record size; nothing is cached or persisted.

**Section 8 — Observability.** A local library has no logs or metrics. Debuggability relies on `ContractError{kind, field, code}` and STATUS.md recording the exact test command and counts. Later adapters must log rejected records (TODOS slice 4). No dashboards apply.

**Section 9 — Deployment.** No deployment, migration or feature flag; the user forbade deployment. Verification is `npm test` under two time zones. Rollback is deleting the untracked directory.

**Section 10 — Long-term trajectory.** Reversibility 5/5. Debt: provisional disclosure mappings until the probe; display copy may change in slice 2; no TypeScript, mitigated by JSDoc and validators. Path dependency: low; adapters only need to produce valid records. The 1-year question: SPEC.md, DATA_CONTRACT.md and one module per concept keep it readable. Cherry-pick retrospective: no rejected item (E5) supports an accepted one.

**Section 11 — Design & UX.** SKIPPED (no UI scope).

### CEO required outputs

**NOT in scope.**

| Item | Disposition | Reason |
|---|---|---|
| CEO-E5 label-matrix script | Skipped | Duplicates SPEC table and tests |
| CEO-D1 source feasibility probe | Deferred to slice 1b, before slice 2 (TODOS.md) | Network research outside a local slice |
| CEO-D3 exclusion reasons; stale/expired exclusions | Deferred to slice 5 (TODOS.md) | Gate outputs |
| CEO-D4 price distance | Deferred to slice 5 (TODOS.md) | No consumer yet |
| NV5 end-of-day-first sequencing | Not adopted; surfaced at gate | Conflicts with confirmed core scope |
| UI, scanner, sectors, history engine, adapters, worker, deploy, purchases, trading | Later slices or forbidden | User and handoff |

**What already exists.** `rupees()` (orderflow-ui/app.js:36) for `en-IN` formatting, superseded by string/BigInt formatting; `stocks` fixtures (app.js:12–33) reused as decimal strings; `scanUniverse()` (app.js:49) as the slice 5 pattern. No typed evidence, source registry or contract code exists.

**Dream state delta.** After this slice: one tested vocabulary, a contract with provisional source mappings, and fixtures for every state slice 2 can show. Still missing against the 12-month ideal: real data from any source, the UI, the history engine, the scanner, background monitoring and coverage disclosure.

**Error & Rescue Registry.** Nine codepaths, five exception classes, all propagate by design; 0 critical gaps. Carried gap: per-record rejection logging in slice 4 adapters.

**Failure Modes Registry.**

```
  CODEPATH            | FAILURE MODE                         | RESCUED? | TEST? | USER SEES?            | LOGGED?
  parsePrice          | malformed price string               | N (loud) | Y     | test failure          | n/a
  constructors        | missing or unknown field             | N (loud) | Y     | test failure          | n/a
  availability rules  | hindsight (available before event)   | N (loud) | Y     | test failure          | n/a
  evidenceState       | stale/partial shown as current       | n/a      | Y     | state text            | n/a
  displayStatus       | synthetic or chart zone shown Live   | n/a      | Y     | "Demo data"           | n/a
  primaryLevel        | reported price as active book level  | n/a      | Y     | never possible        | n/a
  addQuantity         | futures added to cash shares         | N (loud) | Y     | test failure          | n/a
  fixtures            | stale fixture state drifts           | n/a      | Y     | FIXTURE_AS_OF pinned  | n/a
  adapters (slice 4)  | rejected real record silently dropped| unknown  | N     | unknown               | N  -> owner: slice 4
```

0 critical gaps in this slice; the adapter row is owned by slice 4 and recorded in TODOS.md.

**Diagrams produced:** system architecture, data flow with shadow paths, state precedence, version chain, error flow. Deployment and rollback diagrams: not applicable (no deployment). Stale diagram audit: no existing diagrams in touched files.

**Implementation Tasks (CEO).**

- [ ] **T1 (P1, human: ~4h / CC: ~10min)** — docs — Write DATA_CONTRACT.md (17 record rows, sources, claims; provisional disclosure mappings)
  - Surfaced by: Step 0 and NV2/NV3 — contract tables and provisional fields
  - Files: market-xray/DATA_CONTRACT.md
  - Verify: `npm test` (contract-drift test)
- [ ] **T2 (P1, human: ~1d / CC: ~25min)** — core — Build errors, price, quantity, time, instrument modules
  - Surfaced by: CEO-E2, spec rounds 1–3 — strict parsing, units, IST, tick schedule
  - Files: market-xray/src/errors.js, price.js, quantity.js, time.js, instrument.js
  - Verify: `npm test`
- [ ] **T3 (P1, human: ~1.5d / CC: ~35min)** — core — Build evidence.js records, levels, state, versions, SetupCandidate
  - Surfaced by: CEO-E1/E3/E9/E11, NV6/NV7
  - Files: market-xray/src/evidence.js
  - Verify: `npm test`
- [ ] **T4 (P1, human: ~1d / CC: ~25min)** — display — Build text.js, display.js, sources.js
  - Surfaced by: CEO-E7/E13, NV2/NV3
  - Files: market-xray/src/text.js, display.js, sources.js
  - Verify: `npm test` exact-string tests
- [ ] **T5 (P1, human: ~4h / CC: ~15min)** — fixtures — Build deterministic synthetic fixtures for every representable §9 state
  - Surfaced by: CEO-E6
  - Files: market-xray/src/fixtures.js
  - Verify: fixtures test under both zones
- [ ] **T6 (P1, human: ~4h / CC: ~15min)** — tests — Contract-drift and portability tests, runtime Date guard, two-zone script
  - Surfaced by: CEO-E4/E8, NV8
  - Files: market-xray/test/*.test.js, market-xray/package.json
  - Verify: `npm test`
- [ ] **T7 (P2, human: ~2h / CC: ~5min)** — docs — SPEC.md, STATUS.md, TODOS.md
  - Surfaced by: NV1/NV9, Step 0
  - Files: market-xray/SPEC.md, STATUS.md, TODOS.md
  - Verify: manual read; STATUS names missing evidence and next step

**Completion Summary.**

```
  +====================================================================+
  |            MEGA PLAN REVIEW — COMPLETION SUMMARY                   |
  +====================================================================+
  | Mode selected        | SELECTIVE EXPANSION (autoplan override)     |
  | System Audit         | no git history; FIELD v3 only; no sources   |
  | Step 0               | 19 proposals; 3 spec rounds (6, 6, 7/10)    |
  | Section 1  (Arch)    | 1 issue found (evidence/display split)      |
  | Section 2  (Errors)  | 9 error paths mapped, 0 GAPS (1 carried)    |
  | Section 3  (Security)| 2 issues found, 0 High severity             |
  | Section 4  (Data/UX) | 6 edge cases mapped, 0 unhandled            |
  | Section 5  (Quality) | 1 issue found (state rule pipeline)         |
  | Section 6  (Tests)   | Diagram produced, 0 gaps                    |
  | Section 7  (Perf)    | 0 issues found                              |
  | Section 8  (Observ)  | 1 gap found (adapter logging, slice 4)      |
  | Section 9  (Deploy)  | 0 risks flagged                             |
  | Section 10 (Future)  | Reversibility: 5/5, debt items: 3           |
  | Section 11 (Design)  | SKIPPED (no UI scope)                       |
  +--------------------------------------------------------------------+
  | NOT in scope         | written (6 items)                           |
  | What already exists  | written                                     |
  | Dream state delta    | written                                     |
  | Error/rescue registry| 9 rows, 0 CRITICAL GAPS                     |
  | Failure modes        | 9 total, 0 CRITICAL GAPS                    |
  | TODOS.md updates     | 4 items proposed                            |
  | Scope proposals      | 19 proposed, 15 accepted (EXP + SEL)        |
  | CEO plan             | written (ceo-plans/2026-10-11-...-slice1)  |
  | Outside voice        | codex unavailable (not_installed)           |
  | Lake Score           | N/A (no scored questions asked)             |
  | Diagrams produced    | 5 (arch, data flow, state, versions, error) |
  | Stale diagrams found | 0                                           |
  | Unresolved decisions | 0 (taste items go to the final gate)        |
  | Reality rows         | 7/7 rows (PLAN_REALITY), 1 unverified       |
  +====================================================================+
```

### Phase 2 — Design review

Skipped: no UI scope detected (0 view-term matches in the plan). This is a skip, not a completed review. Slice 2 (UI) will need its own design review.

### Phase 2.5 — DX review

- DX methodology `autoplan-dx-methodology-JLIeIv/methodology.md` (2130 lines) read in full: ranges 1–600, 601–1200, 1201–1800, 1801–2130 (EOF).
- Product type: Library/SDK, an internal plain-JavaScript module (auto-detected from "package", "import", "library"; confirmed by the plan's `src/` and `package.json` deliverables).
- Mode: DX POLISH (autoplan override). Web research: skipped. The user asked for no broad discovery, and the benchmark below uses well-known validation-library patterns as references, labelled as such.

**0A Persona.**

```
TARGET DEVELOPER PERSONA
========================
Who:       The next builder of Market X-Ray: the user, or a fresh Claude Code session, starting slice 1b, 2 or 4
Context:   Opens market-xray/ cold, needs to render rows (slice 2) or feed real rows (slice 4) through this module
Tolerance: About 2 minutes to see it work and 10 minutes to find the right constructor and its rules
Expects:   One command to run tests, one example to copy, errors that name the bad field and the fix
```

**0B Empathy narrative.** "I open `market-xray/` and see PLAN_SLICE1.md, SPEC.md, STATUS.md, DATA_CONTRACT.md and TODOS.md, with no README telling me which to read first. I guess STATUS.md. It tells me what exists but not how to call it. I run `npm test` and it passes, which is reassuring, but I still don't know what a record looks like. I open `fixtures.js` and find the shape by reading code. I try building a `LiquiditySnapshot` from a real row and get `ContractError` with `{kind, field, code}`. I can see the field, but not what value the rule wanted or how to fix it. I wonder whether the constructor is `liquiditySnapshot()` or `createLiquiditySnapshot()`." Predicted, not observed: no code exists yet.

**0C Benchmark (reference patterns, not measurements).**

| Tool | Start → result | Time + evidence type | DX choice | Source |
|---|---|---|---|---|
| zod | install → parse an object and see a typed error | about 2 min, reported by common usage | one schema call, readable issue path | general knowledge |
| ajv / JSON Schema | install → validate | about 5 min, estimated | separate schema file, error objects with paths | general knowledge |
| This plan, as written | open dir → `npm test` → find an example | about 10 min, estimated; no README or example | tests pass, but no copy-paste start | PLAN_SLICE1.md |

Target (auto-decided, P5 fewer steps): Champion, under 2 minutes, from opening `market-xray/` to seeing three fixture rows printed with their labels, lines and status.

**0D Magical moment.** "Every evidence type prints with its honest label, and synthetic data says Demo data", seen by running one copy-paste command. Vehicle (P5 lowest effort): a README.md quick start with `npm test` and one `node --input-type=module -e` snippet that imports `fixtures.js` and `display.js` and prints three rows. No new script file, so the CEO decision to skip the label-matrix script stands.

**0F Journey trace.**

```
STAGE           | DEVELOPER DOES                         | FRICTION POINTS                         | STATUS
----------------|----------------------------------------|-----------------------------------------|---------
1. Discover     | opens market-xray/                     | no entry document                        | fixed: README.md index
2. Install      | nothing to install (zero dependencies) | Node version unstated                    | fixed: engines >=22 in package.json
3. Hello World  | runs npm test, then the snippet        | no example of calling the module         | fixed: README quick start
4. Real Usage   | builds records from real rows          | constructor names unspecified            | fixed: naming rule
5. Debug        | reads a ContractError                  | no value or fix in the message           | fixed: message format
6. Upgrade      | contract changes after the probe       | no version marker                        | fixed: CONTRACT_VERSION + change log
```

**0G First-time developer report (predicted).**

```
T+0:00  Opens market-xray/; five markdown files, no README; opens STATUS.md
T+0:40  Runs npm test; tests pass under two time zones
T+1:20  Looks for how to call the module; opens fixtures.js and reads code
T+4:00  Builds a record from a real row; gets ContractError with a field but no expected value
T+6:00  Guesses the constructor name for VolumeProfile; checks evidence.js exports
```

With the fixes above, T+0:00 → README, T+0:30 → `npm test`, T+1:00 → `npm run demo` prints every fixture row: under 2 minutes.

**DX dual voices.** Native Claude DX reviewer: completed; `INPUT: dx 40cc21ce…` matches snapshot `autoplan-dx-6m2qmI` sha `40cc21ce30f5…`; 8 high and 11 medium findings, overall about 5/10. Codex: unavailable (`not_installed`). `[subagent-only]`.

```
DX DUAL VOICES — CONSENSUS TABLE:
  Dimension                           Claude          Codex  Consensus
  1. Getting started < 5 min?          no (20–40 min    N/A    N/A
                                       consumer path)
  2. API/CLI naming guessable?         no               N/A    N/A
  3. Error messages actionable?        no               N/A    N/A
  4. Docs findable & complete?         no               N/A    N/A
  5. Upgrade path safe?                partly           N/A    N/A
  6. Dev environment friction-free?    mostly           N/A    N/A
Missing outside voice: all consensus cells N/A, never CONFIRMED.
Single-voice high findings flagged: H4 (unvalidated records render), H5 (forgotten related hides withdrawals).
```

Dispositions: H1–H8 and M1–M11 accepted (in blast radius, under a day of CC effort, P1/P5), recorded in the DX accepted block below. Taste: the hello-world vehicle is now a tested `npm run demo` script (native H2) instead of the README snippet chosen in 0D, because a test keeps it from rotting; this reopens the CEO's skipped label script (CEO-E5) with new getting-started evidence. Eng note carried forward: `exact` profiles are a source claim until `TradeObservation` exists.

**Passes.** Scores are before → after the accepted changes.

1. **Getting started 4 → 9.** Before: tests run in under a minute with no install, but there is no path to calling the module. After: README with three steps (`cd market-xray`, `npm test`, `npm run demo`), `engines` set, demo tested. Residual: nothing hosted, by design.
2. **API design 5 → 8.** Before: constructor names, argument order and price input types unspecified; joined strings only. After: `make<Kind>(input)`, `(subject, ctx)` everywhere, `src/index.js`, `evidenceParts`/`statusParts`, round-trip `recordToInput`, `selector_required`. Residual: record names follow the handoff, so a glossary is needed rather than renames.
3. **Errors 3 → 8.** Before: `{kind, field, code}` with no value, rule or fix. After: Elm-style message template with got/expected/fix and a SPEC anchor per code, frozen `ERROR_CODES`, subclasses of `ContractError`, fixture ids in messages, failures isolated per test file. Residual: no hosted docs URL; SPEC anchors stand in.
4. **Documentation 4 → 8.** Before: three contract documents and no usage. After: README entry, Public API table, glossary, rule ids in test names, throw-versus-unavailable table, browser/HTTP note. Residual: no interactive playground (out of scope).
5. **Upgrade path 3 → 7.** Before: no version marker while the contract is provisional. After: `CONTRACT_VERSION`, a change log in STATUS.md, `sourceRef` lineage, round-trip guarantee. Residual: no codemods; manual migration is fine for a single-user module.
6. **Dev environment 6 → 8.** Before: zero dependencies and Node 22 already. After: named per-zone scripts, explicit test glob, `_support/` helpers, `jsconfig.json` editor checking. Residual: inline `TZ=` scripts are POSIX-only (macOS user); editor type hints are not enforced in `npm test`.
7. **Community 5 → 5.** Personal-first (decision C1): no audience, licence or channels needed. Not a gap for this product; revisit only at commercialisation.
8. **DX measurement 3 → 7.** Before: nothing measures getting started. After: the demo test proves the hello-world path still works on every run, and STATUS.md records the test command, counts and run time. Residual: real TTHW is measured later by `/devex-review` after slice 2.

```
+====================================================================+
|              DX PLAN REVIEW — SCORECARD                             |
+====================================================================+
| Dimension            | Score  | Prior  | Trend  |
|----------------------|--------|--------|--------|
| Getting Started      |  9/10  |  4/10  | +5 ↑   |
| API/CLI/SDK          |  8/10  |  5/10  | +3 ↑   |
| Error Messages       |  8/10  |  3/10  | +5 ↑   |
| Documentation        |  8/10  |  4/10  | +4 ↑   |
| Upgrade Path         |  7/10  |  3/10  | +4 ↑   |
| Dev Environment      |  8/10  |  6/10  | +2 ↑   |
| Community            |  5/10  |  5/10  |  0     |
| DX Measurement       |  7/10  |  3/10  | +4 ↑   |
+--------------------------------------------------------------------+
| TTHW                 | <2 min | ~10 min| ↓      |
| Competitive Rank     | Champion (target; estimated, not measured)   |
| Magical Moment       | designed via npm run demo                    |
| Product Type         | Library/SDK (internal)                       |
| Mode                 | POLISH                                       |
| Overall DX           |  8/10  |  4/10  | +4 ↑   |
+====================================================================+
| DX PRINCIPLE COVERAGE                                               |
| Zero Friction      | covered (no install, three steps)              |
| Learn by Doing     | covered (demo prints real fixture rows)        |
| Fight Uncertainty  | covered (got/expected/fix errors)              |
| Opinionated + Escape Hatches | covered (PROPOSED_POLICY, ctx)       |
| Code in Context    | covered (fixtures as examples)                 |
| Magical Moments    | covered (honest labels in one command)         |
+====================================================================+
```

No pass is below 6 except Community, which is out of scope by decision C1.

```
DX IMPLEMENTATION CHECKLIST
============================
[ ] Time to hello world < 2 min (README → npm test → npm run demo)
[ ] Installation is one command (none needed; zero dependencies)
[ ] First run produces meaningful output (demo prints every fixture row)
[ ] Magical moment delivered via npm run demo, guarded by a test
[ ] Every error message has: problem + cause + fix + SPEC anchor
[ ] Constructor and function names guessable (make<Kind>, (subject, ctx))
[ ] Every parameter has a default or a named ctx_required error
[ ] README examples copy-paste and tested through the demo
[ ] Examples show real use cases (fixtures for every representable state)
[ ] Upgrade path documented (CONTRACT_VERSION + STATUS change log)
[ ] Breaking changes bump CONTRACT_VERSION
[ ] JSDoc @typedef for every record (editor-only)
[ ] Works without special configuration (npm test, Node >=22)
[ ] Free tier: n/a (local)
[ ] Changelog exists (STATUS.md contract change log)
[ ] Search works in documentation: n/a (markdown in repo)
[ ] Community channel: n/a (personal-first)
```

**DX NOT in scope.** Hosted docs or playground (local personal tool); codemods (single user); community channels (C1); a browser example page (slice 2 acceptance instead).

**DX what already exists.** `orderflow-ui/README.md` documents `python3 -m http.server` for local serving, reused for the browser note. No other developer docs or examples exist.

**DX implementation tasks.**

- [ ] **T8 (P1, human: ~3h / CC: ~15min)** — api — Public API table, `src/index.js`, `make<Kind>` constructors, `(subject, ctx)` signatures, parts functions
  - Surfaced by: DX H1, H2, H3, H7, M1
  - Files: market-xray/src/index.js, market-xray/src/evidence.js, market-xray/src/display.js, market-xray/SPEC.md
  - Verify: `npm test`
- [ ] **T9 (P1, human: ~2h / CC: ~10min)** — safety — WeakSet validation registry, `reviveRecord`, `related_required`, `selector_required`
  - Surfaced by: DX H4, H5, H6
  - Files: market-xray/src/evidence.js, market-xray/src/display.js
  - Verify: tests for JSON-copy rejection and forgotten `related`
- [ ] **T10 (P1, human: ~2h / CC: ~10min)** — errors — message template, `ERROR_CODES`, SPEC anchors, per-file fixture isolation
  - Surfaced by: DX H8
  - Files: market-xray/src/errors.js, market-xray/SPEC.md, market-xray/test/
  - Verify: drift test covers every code
- [ ] **T11 (P1, human: ~2h / CC: ~10min)** — docs — README, demo script with test, package scripts, jsconfig, glossary, rule ids, `CONTRACT_VERSION`
  - Surfaced by: DX 0A–0G, M3, M5, M8, M11
  - Files: market-xray/README.md, market-xray/examples/print-fixtures.js, market-xray/package.json, market-xray/jsconfig.json, market-xray/SPEC.md, market-xray/STATUS.md
  - Verify: `npm run demo`; `npm test`

<!-- autoplan-accepted:dx -->
- Where a later amendment changes an earlier sentence, the later text wins. SPEC.md carries one Public API table (module, function, signature, return value, errors thrown) that is the source of truth for signatures and supersedes positional signatures written in earlier amendments.
- `src/index.js` only re-exports the public API with `export … from './…'`, and the portability test applies the `./` rule to re-exports as well as imports.
- Record constructors are named `make<Kind>(input)`, for example `makeChartZone`, take one plain object and return a frozen record whose `kind` is the PascalCase type name. Price fields accept a decimal string or a `Price`. `recordToInput(record)` returns a plain object the matching constructor accepts unchanged, and a test round-trips every fixture.
- Constructors register every record in a module-private `WeakSet`. Every consumer function (`primaryLevel`, `evidenceState`, the display functions and `makeSetupCandidate`) throws `ContractError` code `unvalidated_record` for an object no constructor created. `reviveRecord(json)` rebuilds a record through its constructor. A test passes a JSON copy of a valid fixture and expects rejection.
- Consumer functions take `(subject, ctx)` with `ctx = {asOf, policy, related, selector}`, and unknown `ctx` keys are rejected. A missing required key throws `ctx_required` naming the key. For `InstitutionalActivity`, `related` is required (`related_required`), and an explicit empty array means the caller checked and found no other versions. A test covers the forgotten-`related` case.
- `primaryLevel`, `evidenceLabel`, `evidenceLine` and `evidenceParts` throw `selector_required` for a `LiquiditySnapshot` without a selector.
- `evidenceParts(subject, ctx)` returns `{label, tag, segments: [{role, text}]}` and `evidenceLine` is the segment texts joined with ` · `. `statusParts(subject, ctx)` returns `{status, demo, stateText}` and `displayStatus` joins them. Tests assert both parts and joined strings, including a participant name that contains ` · `.
- Every specific error class extends `ContractError`. Messages follow `<kind>.<field>: <problem> (got <value>, expected <rule>). Fix: <hint>. See SPEC.md#err-<code>` and include the record or fixture id when known; a tick error names the nearest valid prices. `src/errors.js` exports a frozen `ERROR_CODES` map, SPEC.md has one row per code with an `err-<code>` anchor, and the drift test checks every code has a row. Unit-test files other than the fixtures test do not import `fixtures.js`, so one bad fixture fails one test file and names its id.
- One code registry in `text.js` covers `unavailable` reason codes, `evidenceState` reason codes, availability situations and futures reasons. `availabilityText` accepts an `unavailable` value and reads connection status from `sources.js`, whose registry carries an explicit `mode` field (`fixture` in this slice).
- SPEC.md has a glossary mapping each concept to its record kind, source id, availability kind and label, and the drift test checks it. The correction fields are `sourceVersion` and `supersedesSourceVersion`, distinct from `ruleVersion`; they replace `version` and `supersedesVersion` in earlier amendments.
- `src/evidence.js` exports `PROPOSED_POLICY` with the default ages marked proposed and unvalidated, `FIXTURE_POLICY` is derived from it, and a missing policy throws `ctx_required`. `src/evidence.js` also exports `CONTRACT_VERSION` (`'1'`), shown in DATA_CONTRACT.md and STATUS.md; STATUS.md keeps a short contract change log, and any change to a record's required fields bumps the version.
- `package.json` sets `engines.node` to `>=22` and has scripts `test:utc` (`TZ=UTC node --test "test/**/*.test.js"`), `test:ny` (the same under `TZ=America/New_York`), `test` running both through npm so the failing zone is named, and `demo` running `node examples/print-fixtures.js`. Test helpers live in `test/_support/`.
- `examples/print-fixtures.js` prints the label, evidence line and display status of every fixture at `FIXTURE_AS_OF`, and a test runs it and checks that the output contains `Demo data` and never `Live`.
- `README.md`, under 50 lines, is the entry point: what this is, a three-step quick start (`cd market-xray`, `npm test`, `npm run demo`), how to run one test file, a file map, the honesty rules, and a note that browser use needs an HTTP server because ES modules do not load from `file://`.
- Price parsing is a character loop, not a regular expression. The portability scanner allows `String.raw` templates and reports `file:line:col`, with a hint when a slash it rejected may be division.
- `jsconfig.json` enables `checkJs` and `strict` for editors, with a JSDoc `@typedef` for every record and for `ctx`. STATUS.md states that no type check runs in `npm test`.
- The drift test checks both directions for rows marked implemented in slice 1, matches first-column cells written exactly as `` `Kind` ``, and names the missing row when it fails.
- Every record accepts an optional `sourceRef {url or file, row, retrievedAt}` that is never displayed.
- SPEC.md gives each normative rule an id that test names reference, has one table of which inputs throw and which return `unavailable`, keeps the differentiator in a non-normative section, and states that `method: 'exact'` on a `VolumeProfile` is a source claim until a trade-level adapter exists.
- The effort budget rises by about 45 minutes of CC time for these items.
<!-- /autoplan-accepted:dx -->

### Phase 3 — Eng review

- Eng methodology `autoplan-eng-methodology-XaKtuX/methodology.md` (2265 lines) read in full: ranges 1–600, 601–1200, 1201–1800, 1801–2265 (EOF).
- Scope gate: target is this plan (`market-xray/PLAN_SLICE1.md`), selected by the autoplan pipeline; report file is the same plan. Design doc: none; office-hours offer skipped as before.

**Scope Challenge A.** Existing code that solves a sub-problem: `rupees()` formatting (orderflow-ui/app.js:36, `n.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})`, float-based, replaced); fixture values (app.js:13–32, reused as strings); nothing else. Minimum change: all accepted obligations are needed for the stated goal and honesty rules; nothing is deferrable without breaking an accepted requirement. Complexity [estimated]: about 30 planned files (11 `src/` modules, about 13 test files, 5 docs, `package.json`, `jsconfig.json`, one example) and 5 error classes. Search check: skipped per user instruction; all patterns are Layer 1 (frozen value objects, factory functions, `node:test`, `Intl`). TODOS cross-reference: `market-xray/TODOS.md` slices 1b, 2, 4, 5 are downstream; none blocks this slice. Distribution: none; local module, no publish.

Probes run this phase [measured, Node v22.22.0]:

```
node --test "test/**/*.test.js"   -> runs only *.test.js (1 test, 1 pass)
node --test (default discovery)   -> also runs test/_support/helper.js and fails: explicit glob is required
TZ=UTC vs TZ=America/New_York     -> new Date("2026-10-09T20:00:00Z").getHours() = 20 vs 16
WeakSet identity                  -> registered frozen object true; JSON copy false
```

**Scope Challenge B.** The gate trips (30 files, 5 error classes). Feature cuts: none proposed (autoplan override: never reduce, P2). Structure: Original arrangement kept (auto-decided, P5): the smaller arrangement would merge `price`/`quantity`/`time` and `text`/`display`, mixing unrelated concepts the CEO phase deliberately split. Scope record: feature answers none; structure A Original arrangement (auto-decided, P5); accepted scope: the plan as amended by CEO and DX; pending remedies: none. Result: scope accepted as-is.

**Premise table (Eng additions to the CEO table).**

| # | Premise | Receipt | Verdict |
|---|---|---|---|
| E1 | Explicit glob keeps helpers out of test runs | probe above [measured] | verified |
| E2 | `TZ` changes local getters, so two-zone runs catch local-time bugs | probe above [measured] | verified |
| E3 | A `WeakSet` registry rejects JSON copies of records | probe above [measured] | verified |
| E4 | Browsers refuse ES modules from `file://` | not probed this session | unverified |
| E5 | Every FIELD price is a 0.05 multiple | orderflow-ui/app.js:13–32 (all end in 0 or 5 in the second decimal) [measured by read] | verified |

unverified=1 (E4); CEO table's premise 9 is now covered statically by the portability test plan.

REALITY: premise-table pass 5 Eng premises plus CEO table, unverified=1 (file:// module loading) orderflow-ui/app.js:13
REALITY: already-done pass no commits or remote; market-xray/ holds only PLAN_SLICE1.md and TODOS.md, no src/ market-xray/TODOS.md:1
REALITY: surface-check pass `node --test "<glob>"`, `TZ=` and `npm run <script>` verified; no routes market-xray/PLAN_SLICE1.md:46
REALITY: binding-decisions pass branch decision log empty; CEO/DX accepted blocks are the binding decisions and are retained market-xray/PLAN_SLICE1.md:65
REALITY: numbers pass 30 files and 5 error classes are [estimated] from the module map; probe counts [measured] market-xray/PLAN_SLICE1.md:69
REALITY: deferred-asks pass user asks covered; deferrals listed in TODOS.md slices 1b–5 market-xray/TODOS.md:5
REALITY: pr-count pass no ship policy, one change set, no remote market-xray/PLAN_SLICE1.md:62
PLAN_REALITY: phase=eng rows=7/7 missing=none unverified=1 verdict=complete

**Eng completion summary.**
- Step 0: Scope Challenge — scope accepted as-is (no cuts; original arrangement kept)
- Reality rows: 7/7 applicable rows emitted (`PLAN_REALITY` complete), 1 unverified premise (file:// module loading)
- Architecture Review: 5 issues found
- Code Quality Review: 9 issues found
- Test Review: diagram produced, 16 gap groups identified (no code exists yet; all become planned tests)
- Performance Review: 0 issues for this slice; 3 later-slice notes
- NOT in scope: written
- What already exists: written
- TODOS.md updates: 3 items (later-slice scale notes), auto-written
- Failure modes: 0 critical gaps flagged
- Unresolved decisions: 0 in this review (taste items go to the final gate)
- Outside voice: codex unavailable (not_installed); native Claude Eng reviewer completed
- Parallelization: 1 lane, 0 parallel / 1 sequential
- Lake Score: N/A (no completeness-scored questions asked)

**Eng dual voices.** Native Claude Eng reviewer: completed; `INPUT: eng 95c444d2…` matches snapshot `autoplan-eng-wA43py` sha `95c444d285f5…`; 5 high, 15 medium, 10 low findings plus missing tests and security hardening. Codex: unavailable (`not_installed`). `[subagent-only]`.

```
ENG DUAL VOICES — CONSENSUS TABLE:
  Dimension                           Claude              Codex  Consensus
  1. Architecture sound?               yes, core; contract  N/A    N/A
                                       bugs (kind, ids)
  2. Test coverage sufficient?         no (boundaries,      N/A    N/A
                                       fuzz, revive)
  3. Performance risks addressed?      yes for slice 1      N/A    N/A
  4. Security threats covered?         partly (links,       N/A    N/A
                                       bidi, lengths)
  5. Error paths handled?              partly (timestamps,  N/A    N/A
                                       empty book side)
  6. Deployment risk manageable?       yes (none)           N/A    N/A
Missing outside voice: all consensus cells N/A, never CONFIRMED.
Single-voice high findings flagged: EH2 (derived ids break corrections), EH4 (inferred publication time leaks hindsight).
```

**Section 1 — Architecture.**

```
  errors.js ── registry.js ── codes.js        (leaf: no imports beyond errors.js)
      │            │             │
  price.js   quantity.js   time.js (strict ISO parser, IST arithmetic)
      │            │             │
      └──── instrument.js ───────┘   (makeInstrument, instrumentKey, tickSizeOn; registers via registry.js)
                   │
             evidence.js   (make<Kind> records, unavailable(), primaryLevel, isActiveBookLevel,
                   │        evidenceState rule pipeline, resolveAsOf, version chain, SetupCandidate)
      text.js ─────┤       (codes -> wording, formatLevel, pure Indian grouping)
                   │
             display.js    (evidenceParts/Line/Label, statusParts/displayStatus, stateText)
             sources.js    (registry data, availabilityText(kind, situation, registry))
             index.js      (public re-exports; no fixtures)
             fixtures.js   (synthetic, FIXTURE_AS_OF/POLICY; imported only by fixtures test and the demo)
```

Findings, most severe first:
- [P1] (confidence: 9/10) PLAN_SLICE1.md:75 — `kind` is the record type name, the `InstitutionalActivity` transaction/holding field and the `unavailable` vocabulary at once. Quote: "kind (`transaction` or `holding`)" and "returning `{kind, record: null, reasonCode, provenance}`". Fix: `activityType`; `unavailable` gets `kind: 'Unavailable'` plus `missingKind` and is registered.
- [P2] (confidence: 8/10) PLAN_SLICE1.md:107 — the registry is module-private to `evidence.js` but `makeInstrument` lives in `instrument.js`. Quote: "Constructors register every record in a module-private `WeakSet`". Fix: `registry.js`.
- [P2] (confidence: 8/10) PLAN_SLICE1.md:112 — reason codes in `text.js` make the domain depend on the wording layer. Quote: "One code registry in `text.js`". Fix: `codes.js`; `text.js` maps codes to strings.
- [P2] (confidence: 8/10) PLAN_SLICE1.md:71 — instrument identity by object reference breaks after `reviveRecord`. Quote: "Records hold the `Instrument` object itself". Fix: compare `instrumentKey`.
- [P2] (confidence: 7/10) PLAN_SLICE1.md:112 — `availabilityText` reading a module-level `mode` makes the not-connected path untestable. Fix: pass the registry in.
Dispositions: all accepted (P5, in blast radius).

**Section 2 — Code quality.**
- [P1] (confidence: 9/10) PLAN_SLICE1.md:83 — timestamp parsing unspecified; `Date.parse` accepts `2026-02-30`, `T24:00` and treats naive input as local [verified by the Eng reviewer on Node 22.22]. Fix: strict character-level parser with range checks and round-trip.
- [P1] (confidence: 8/10) PLAN_SLICE1.md:75 — derived source event ids change when a correction changes quantity or price, so corrections never link. Fix: derive from publication identity (file or date plus row ordinal); else require `supersedesSourceEventId` or mark corrections not linkable.
- [P1] (confidence: 8/10) PLAN_SLICE1.md:75 — `inferred_end_of_day` has no value; an early inferred time leaks hindsight. Fix: 23:59:59+05:30 on the publication date.
- [P2] (confidence: 8/10) PLAN_SLICE1.md:72 — `Price.minor`/`scale` unbounded; BigInt in stored records breaks JSON. Fix: safe-integer `minor`, `scale` at most 8, BigInt only transient.
- [P2] (confidence: 8/10) PLAN_SLICE1.md:75 — cross-scale equality (`686.4` vs `686.40`) needed for uniqueness, bins and ticks. Fix: one `comparePrice`.
- [P2] (confidence: 7/10) PLAN_SLICE1.md:86 — display decimals undefined. Fix: tick-grid prices display at the larger of their scale and the tick's scale; reported prices keep source precision.
- [P2] (confidence: 7/10) PLAN_SLICE1.md:118 — fail-closed regex rejection would reject division in `src/`. Fix: previous-significant-token rule.
- [P3] (confidence: 9/10) PLAN_SLICE1.md:86 — "published published same day" doubling. Fix: lag token `same day` / `1 day later` / `N days later`.
- [P3] (confidence: 7/10) PLAN_SLICE1.md:86 — `Intl` Indian grouping depends on full ICU. Fix: pure grouping function; no BigInt needed.
Dispositions: all accepted.

**Section 3 — Tests.** Framework: `node:test` (Node 22.22, no CLAUDE.md testing section; `package.json` test script planned). No existing tests in `market-xray/`.

```
CODE PATHS                                              STATE / DISPLAY FLOWS
[+] price.js                                            [+] evidenceState precedence
  ├── parsePrice      [GAP→T] canonical, junk, bounds,    ├── [GAP→T] each per-kind row incl. empty book side
  │                   seeded fuzz round-trip              ├── [GAP→T] age == limit; asOf == availability time
  ├── comparePrice    [GAP→T] cross-scale equality         └── [GAP→T] correction published exactly at asOf
  └── formatPrice     [GAP→T] tick-scale padding        [+] displayStatus
[+] quantity.js       [GAP→T] unit/segment mismatch,      ├── [GAP→T] synthetic never Live; chart zone never Live
                      positive vs non-negative fields      └── [GAP→T] futures context shows "as of", never Live
[+] time.js           [GAP→T] 18:29:59.999Z/18:30:00Z,  [+] evidenceParts / Line / Label
                      31 Dec, 29 Feb, 02-30, T24:00,      ├── [GAP→T] exact strings every kind; participant with " · "
                      >3 fraction digits, offsets          └── [GAP→T] bidi/control chars rejected; length cap
[+] instrument.js     [GAP→T] tick schedule, key match  [+] availabilityText
[+] registry.js       [GAP→T] JSON copy rejected;         └── [GAP→T] each lookup row incl. not-connected via registry arg
                      revive passes; worker note        [+] demo
[+] evidence.js                                           └── [GAP→T] prints Demo data, never Live
  ├── make<Kind> x9   [GAP→T] each required field removed; unknown field; __proto__ key; nested mutation throws
  ├── availability    [GAP→T] every hindsight rule, inclusive boundaries, inferred EOD 23:59:59
  ├── primaryLevel    [GAP→T] selector required/out of range; non-level kinds; ambiguous price
  ├── resolveAsOf     [GAP→T] H2 correction changing quantity still supersedes; mismatched id rejected
  └── SetupCandidate  [GAP→T] each rejection; revived fixtures pass instrument check
[+] contract-drift    [GAP→T] kinds, sources, statuses, codes, glossary; escaped pipes
[+] portability       [GAP→T] imports/re-exports ./ only; node globals; clock and local-time bans; TZ sanity

COVERAGE (planned): every path above has a planned ★★★ unit test; 0 tested today (no code yet)
QUALITY: all unit tests (pure library); no E2E or eval paths (no UI, no LLM)
```

No LLM or prompt changes, so no evals apply. Regression rule: no existing behaviour is at risk (new directory; FIELD v3 untouched), so no regression contract is needed. Tests made obsolete: none. Test plan artifact written to `~/.gstack/projects/Newproject/suvrajeet-HEAD-eng-review-test-plan-<datetime>.md`.
Dispositions: all planned tests accepted as required proof of accepted behaviour.

**Section 4 — Performance.** Slice 1 is pure code over a few dozen fixtures: no queries, caches or blocking calls [scale: fixtures, about 50 records]. Notes for later slices, recorded in TODOS.md: pre-index `related` by `sourceEventId` before the full-universe scan; budget validation and deep-freeze cost per live depth tick; `WeakSet` registration does not survive `structuredClone`/`postMessage`, so a worker must revive records. No issues for this slice.

**Failure modes.**

```
  CODEPATH              | FAILURE MODE                               | TEST? | USER SEES        | CRITICAL?
  time.js parse         | impossible date accepted                    | Y     | ContractError     | no
  derived event id      | correction not linked, double count         | Y     | superseded state  | no (fixed)
  inferred publication  | disclosure visible before it existed         | Y     | unavailable       | no (fixed)
  price compare         | 686.4 vs 686.40 duplicate level              | Y     | ContractError     | no
  registry              | hand-made object rendered as evidence        | Y     | ContractError     | no
  coverage              | thin or circuit-locked book shown partial    | Y     | empty-side label  | no (fixed)
  display               | bidi override reorders generated wording     | Y     | ContractError     | no
  worker (slice 4/5)    | revived-less records fail registry check     | N     | error, not silent | owner: slice 4
```

0 critical gaps.

**Worktree parallelization.** Sequential implementation, no parallelization opportunity: one module chain where each layer imports the previous one.

**What already exists (Eng).** Only `rupees()` (orderflow-ui/app.js:36), superseded by the pure grouping function, and the fixture values (app.js:13–32), reused as strings.

**NOT in scope (Eng).** Pre-indexing `related`, live-tick validation budgets and worker revival (later slices, TODOS.md); a browser example page (slice 2 acceptance).

**Eng implementation tasks.**

- [ ] **T12 (P1, human: ~3h / CC: ~10min)** — docs — Build step 0: write SPEC.md Public API table and consolidated rules from this plan (later text wins)
  - Surfaced by: Eng H5
  - Files: market-xray/SPEC.md
  - Verify: every exported function in the table; drift test
- [ ] **T13 (P1, human: ~1d / CC: ~25min)** — core — Strict timestamp parser, Price bounds and `comparePrice`, pure grouping, `codes.js`, `registry.js`
  - Surfaced by: Eng H3, M1, M2, M7, M10, Low (ICU)
  - Files: market-xray/src/time.js, price.js, codes.js, registry.js, text.js
  - Verify: boundary and fuzz tests under three zones
- [ ] **T14 (P1, human: ~4h / CC: ~15min)** — evidence — `activityType`, `Unavailable` kind, publication-identity ids, inferred EOD value, `resolveAsOf`, `instrumentKey`, empty book side
  - Surfaced by: Eng H1, H2, H4, M4, M8, M9
  - Files: market-xray/src/evidence.js, instrument.js
  - Verify: H2 scenario test; revived same-instrument test; circuit test
- [ ] **T15 (P2, human: ~2h / CC: ~10min)** — hardening — https-only links, control/bidi rejection, length caps, truncated error values, static clock ban, TZ sanity, third zone
  - Surfaced by: Eng Security, Low
  - Files: market-xray/src/evidence.js, market-xray/test/portability.test.js, market-xray/package.json
  - Verify: `npm test`

<!-- autoplan-accepted:eng -->
- Build order: step 0 writes SPEC.md's Public API table and the consolidated rules from this plan, applying "later text wins"; implementation then follows SPEC.md in this order: `errors.js`, `registry.js`, `codes.js`, `price.js`, `quantity.js`, `time.js`, `instrument.js`, `text.js`, record constructors, state, display, `sources.js`, fixtures, docs and drift tests, portability test, example and README.
- The `InstitutionalActivity` transaction/holding field is `activityType`. An `unavailable(...)` value has `kind: 'Unavailable'` and `missingKind`, and is registered so consumers accept it.
- `src/registry.js` (imports only `errors.js`) exports `register` and `isRegistered`; every `make<Kind>`, including `makeInstrument`, registers through it. `src/codes.js` (imports nothing) holds every reason, situation and error code; `text.js` maps codes to wording, and `evidence.js` imports codes, not wording.
- Instruments are compared by `instrumentKey` (exchange, segment, symbol, series, and expiry for futures), and a test checks that revived fixtures pass the same-instrument check.
- A derived source event id is built from publication identity (source file or publication date plus row ordinal, participant normalised for case and whitespace), never from fields a correction can change. A source with no stable identity must supply `supersedesSourceEventId`, or the record is marked `correctionsLinkable: false`. A test corrects a row's quantity and expects the original to show `superseded`.
- Timestamps are parsed by a strict character-level parser accepting `YYYY-MM-DDTHH:MM:SS`, optional `.f` to `.fff`, and `Z` or `±HH:MM`; it checks every field's range, confirms the value round-trips, rejects more than three fractional digits, and normalises to epoch milliseconds. Tests: `18:29:59.999Z` and `18:30:00Z` IST day boundary, 31 December crossing, 29 February, rejection of `02-30` and `T24:00`.
- `inferred_end_of_day` publication time is 23:59:59+05:30 on the publication date, and a test shows an `asOf` of 16:00 that day cannot see the record.
- `Price.minor` is a safe-integer `Number` and `scale` is at most 8, both validated at parse; BigInt is used only transiently inside comparisons and never stored. One `comparePrice` handles all ordering, uniqueness, bin contiguity, inversion and tick checks across scales, with a test that `686.4` and `686.40` collide.
- Display decimals: prices on a tick grid display at the larger of their own scale and the tick's scale; reported prices keep their source precision.
- Indian digit grouping is a small pure function, not `Intl`, so output does not depend on the ICU build.
- `LiquiditySnapshot` side coverage `expected` is the depth the source promises, and a side is `partial` only when the source flags truncation; an empty, untruncated side is valid and labelled `No visible buy orders` or `No visible sell orders`, with a test for an empty ask side at upper circuit.
- `Live` is shown only for a current observed `LiquiditySnapshot` or `Quote`; futures context always shows `as of <time>`. `Quote` has no coverage field and its states are `current` or `stale`.
- `related` means all versions of the subject's event, subject included and deduplicated by identity; a version with a different `sourceEventId` is rejected. `resolveAsOf(versions, sourceEventId, asOf)` returns the version to show.
- `availabilityText(kind, situation, registry)` takes the source registry as an argument.
- `VolumeContext` buckets use the regular session 09:15–15:30 IST, and SPEC.md names special sessions as a limitation. A context is `stale` when its session date is before `policy.latestSessionDate` or when `asOf` is more than `policy.maxVolumeContextAgeMs` after its bucket end within the same session, and its line shows `as of <bucket end>`.
- Profile windows are a single session. Coverage text takes its unit from `Quantity`. Depth quantities must be above zero; volumes and open interest may be zero. Value in rupees is a `Price`. Times show no literal `IST` suffix. The lag token is `same day`, `1 day later` or `N days later` after the word `published`.
- `src/index.js` does not export fixtures. DATA_CONTRACT.md escapes pipes in cells as `\|`, and the provider cell is written as `name (status); name (status)` for the drift test.
- The portability scanner detects regex literals with the previous-significant-token rule, so division is allowed; it also statically bans `Date.now`, argument-less `new Date()`, local-time getters, `getTimezoneOffset`, `toLocale…` and `Intl.DateTimeFormat`. A test asserts that `TZ` took effect, and the suite also runs under `TZ=America/St_Johns`. SPEC.md states the project's scripts are POSIX-only.
- Hardening: `sourceLink` and `sourceRef.url` must use `https:`; displayed strings (participant, classification source, rule version, baseline method) reject control and bidi-override characters and are capped at 200 characters; error messages truncate echoed values to 80 characters; constructors never spread input and reject a `__proto__` key; mutating a nested level or bin throws in strict mode.
- Extra tests: a seeded, deterministic Price parser fuzz round-trip, bound checks on `minor` and `scale`, inclusive boundaries where `asOf` equals availability, correction or invalidation time.
- SPEC.md says record fields must be read through `evidenceState`, because a record can hold times later than `asOf`.
- Effort: the realistic estimate for the whole accepted plan is CC about 5–7 hours and human about 2 weeks, replacing earlier figures. If it overruns, cut in this order: futures-line exact string, glossary drift check, nearest-valid-price hints in errors, the example script, `jsconfig.json`; the honesty rules are never cut.
- TODOS.md adds, for later slices: pre-index `related` by `sourceEventId` before the full scan; a validation and freeze budget for live depth ticks; records must be revived after `structuredClone` or `postMessage` to a worker.
<!-- /autoplan-accepted:eng -->
## Decision Audit Trail

| # | Phase | Decision | Classification | Principle | Rationale | Rejected |
|---|-------|----------|----------------|-----------|-----------|----------|
| 1 | Intake | Skip `/office-hours` offer | Mechanical | P6 | User and handoff both forbid reopening discovery | Run office-hours |
| 2 | Intake | Defer gstack upgrade prompt | Mechanical | P6 | Unrelated tooling change would stall the run; mentioned at end | Upgrade mid-run |
| 3 | CEO 0E | Mode SELECTIVE EXPANSION | Mechanical | override | Autoplan fixes CEO mode | Other modes |
| 4 | CEO 0G | Accept CEO-E1 SetupCandidate | Mechanical | P2 | One file, in blast radius, needed by slice 2 | Defer to slice 5 |
| 5 | CEO 0G | Accept CEO-E2 Instrument record | Mechanical | P1 | Plan's tick rule needs a tick source | Leave tick rule unbacked |
| 6 | CEO 0G | Accept CEO-E3 evidenceState | Mechanical | P1 | Handoff §7 requires stale/missing cannot look live | Leave to slice 5 |
| 7 | CEO 0G | Accept CEO-E4 drift test | Mechanical | P2 | Cheap guard against doc/code drift | None |
| 8 | CEO 0G | Skip CEO-E5 label script | Mechanical | P4 | Duplicates SPEC table and tests | Add script |
| 9 | CEO 0G | Accept CEO-E6 state fixtures | Mechanical | P1 | Slice 2 must render all §9 states with no external data | Minimal fixtures |
| 10 | CEO 0G | Accept CEO-E7 evidenceLine | Mechanical | P2 | Pure text logic, keeps rendering dumb | Build in UI slice |
| 11 | CEO 0G | Accept CEO-E8 portability test | Mechanical | P2 | Closes unverified premise statically | Trust the claim |
| 12 | CEO 0G | Accept CEO-E9 correction chain | Mechanical | P1 | Handoff §3 requires correction version | Omit |
| 13 | CEO 0G | Accept CEO-E10 timestamp rule | Mechanical | P5 | Removes ambiguity before code | Leave implicit |
| 14 | CEO 0G | Accept CEO-E11 baseline rule | Mechanical | P1 | Handoff §7 missing-denominator and bucket checks | Leave to slice 5 |
| 15 | CEO 0G | Defer CEO-D1 feasibility probe | Taste | P3 | User asked for a local slice; handoff puts feasibility in milestone 1 | Probe now |
| 16 | CEO 0G | CEO-D2 directory inside handoff folder | Taste | P5 | Keeps code beside the docs it implements; repo root holds unrelated projects | Repo-root `market-xray/` |
| 17 | CEO 0H spec 1 | Add `partial` state and partial fixtures (SR1-C1) | Mechanical | P1 | Handoff §7 names partial coverage | Four states only |
| 18 | CEO 0H spec 1 | Add `Quote` record and `quotes` source (SR1-C2) | Mechanical | P1 | Rows need a separate current price | Leave to slice 2 |
| 19 | CEO 0H spec 1 | Negative label tests for depth and profile (SR1-C3) | Mechanical | P1 | Handoff §7 cross-label checks | Zone and reported only |
| 20 | CEO 0H spec 1 | `formatLevel` keeps weighted-average meaning (SR1-C4) | Mechanical | P1 | DESIGN §4 row text | Semantics field only |
| 21 | CEO 0H spec 1 | Publication lag shown in evidence line (SR1-C5) | Mechanical | P1 | Handoff §7 lag visible | Field only |
| 22 | CEO 0H spec 1 | `availabilityText` covers all §9 strings (SR1-C6) | Mechanical | P1 | DESIGN §9 | Institutional only |
| 23 | CEO 0H spec 1 | `Reported transaction` / `Reported holding` labels (SR1-C7) | Mechanical | P1 | Handoff §3 side only when supplied | Buy/sell only |
| 24 | CEO 0H spec 1 | SetupCandidate hindsight and direction checks; exclusions deferred to ScanSnapshot (SR1-C8) | Mechanical | P1/P3 | Exclusions are gate outputs owned by slice 5 | Exclusions now |
| 25 | CEO 0H spec 1 | Per-kind state table incl. expired, superseded (SR1-C9) | Mechanical | P5 | Removes undefined states | Depth-only states |
| 26 | CEO 0H spec 1 | STATUS says milestone open; cite review source pointers (SR1-C10, C11) | Mechanical | P5 | Handoff §3 | — |
| 27 | CEO 0H spec 1 | Synthetic never displays Live (SR1-K1) | Mechanical | P1 | DESIGN §9 Live only after real data | `live` state for fixtures |
| 28 | CEO 0H spec 1 | One row per record type (15) plus claim table (SR1-K2) | Mechanical | P5 | Three conflicting counts | — |
| 29 | CEO 0H spec 1 | One status vocabulary shared by code and contract (SR1-K3) | Mechanical | P4 | Drift test can then check statuses | Two vocabularies |
| 30 | CEO 0H spec 1 | Instrument owns identity; InstrumentContext holds observations (SR1-K4) | Mechanical | P4 | Removes duplicated lot size/expiry | Overlap |
| 31 | CEO 0H spec 1 | Testable `isActiveBookLevel` replaces untestable wording (SR1-K5) | Mechanical | P5 | Baseline edit R3 | Keep wording |
| 32 | CEO 0H spec 1 | Reword 10x claims; list later-slice §9 states (SR1-K6) | Mechanical | P5 | Summary overstated delivery | — |
| 33 | CEO 0H spec 1 | Review amendments heading via baseline edit R4; plan of record named (SR1-K7, K8) | Mechanical | P5 | Amendments read as deliverables | Unheaded append |
| 34 | CEO 0H spec 1 | "Tick-aligned" replaces "observed" for prices (SR1-K9) | Mechanical | P5 | Avoids clash with provenance | — |
| 35 | CEO 0H spec 1 | IST fixed offset; TZ-independent tests (SR1-L1) | Mechanical | P1 | Display and lag depend on zone | Host zone |
| 36 | CEO 0H spec 1 | Clarity fixes L2–L10 (label table, age rule, availability gate, correction rules, level shape, VolumeContext fields, drift matching, portability scan, reject vs unavailable) | Mechanical | P5 | Implementable without questions | — |
| 37 | CEO 0H spec 1 | Refuse grouped depth ranges in slice 1 (SR1-S2, baseline edit R2) | Mechanical | P5 | No grouping rule exists | Rule-version exception |
| 38 | CEO 0H spec 1 | SetupCandidate is fixture-only, no gate logic (SR1-S3) | Mechanical | P5 | Keeps scanner out of slice | — |
| 39 | CEO 0H spec 1 | Date-effective tick schedule (SR1-F1) | Mechanical | P1 | NSE tick sizes change by band and date | Single tick |
| 40 | CEO 0H spec 1 | Quantity carries segment (SR1-F2) | Mechanical | P1 | F&O volume in underlying shares | Unit only |
| 41 | CEO 0H spec 1 | Largest-remainder note for future estimator (SR1-F3) | Mechanical | P3 | Estimation is outside slice | Implement now |
| 42 | CEO 0H spec 1 | Fixture prices as strings (SR1-F4) | Mechanical | P5 | JS numbers drop trailing zeros | Reuse floats |
| 43 | CEO 0H spec 2 | Apply all 31 round-2 issues: state wording, §9 owners, Quote/VolumeContext/SetupCandidate fixtures with `FIXTURE_AS_OF`, §3 fields per constructor, hindsight rules, correction-aware state, `unavailable()` value, 17-row contract, label rows for Quote and VolumeContext, generated-wording rule, TODOS scope, `npm test` acceptance, one-sided `LiquiditySnapshot` with level selector, precedence, bucket shape, sources table, module homes, extraction-first portability scan | Mechanical | P1/P5 | Each issue cites a handoff or DESIGN requirement; all inside `market-xray/` | Leave open |
| 44 | CEO 0H spec 3 | Apply all 23 round-3 issues: historical state text, availability rules for profile/context/futures, VolumeContext stale and rule version, same-instrument check, required coverage, futures lot size, profile venue, intra-record ordering, nullable baseline, `sourceId: 'fixture'`, reason codes, `Live` only for observed depth/quote/futures, structured state reason, depth selector in lines, contract columns and claims, profile partial rule, direction scope, availability lookup, format edge cases, module map, drop price distance, tokenizer scan with fixed TZ runs | Mechanical | P1/P5 | Same; cap reached | Leave open |
| 45 | CEO 0H | Spec loop stopped at three launches; author verified 23 of 23 round-3 fixes in text; `spec not re-verified` | Mechanical | skill rule | Three-launch cap | Fourth review |
| 46 | CEO 0H | Approve CEO scope documents (A) | Mechanical | P6 | Both documents reflect the decisions above | Revise / pause |
| 47 | CEO 0H | Defer `Price` distance to slice 5 (CEO-D4) | Mechanical | P3 | No consumer in slice 1 | Keep |
| 48 | CEO voices | NV1: probe becomes slice 1b before slice 2 | Taste | P1 | Handoff orders contract + feasibility before UI (CLAUDE_BUILD_HANDOFF.md:52) | Keep probe at slice 4 |
| 49 | CEO voices | NV2: `ambiguous` price semantics; basis fields; provisional mappings | Mechanical | P1 | Likely free source does not state price meaning or publication time | Rigid shapes |
| 50 | CEO voices | NV3: add `participant-classification` and `instrument-master` sources | Mechanical | P1 | Claims depend on them | Omit |
| 51 | CEO voices | NV4: keep exact display strings, add budget and cut order | Taste | P1 | DESIGN.md already specifies copy; wording carries the honesty risk | Rules-only tests, copy in slice 2 |
| 52 | CEO voices | NV5: keep confirmed direction (depth stays core); surface end-of-day-first | Taste | P6 | One voice only; changes confirmed scope | Adopt EOD-first |
| 53 | CEO voices | NV6: staleness against `latestSessionDate` | Mechanical | P1 | Weekends and holidays | Calendar day |
| 54 | CEO voices | NV7: two-sided `LiquiditySnapshot` | Mechanical | P1 | Matches feeds; keeps spread | One side |
| 55 | CEO voices | NV8: fail-closed scanner + runtime Date guard + TZ runs | Taste | P5 | Smaller, safer than a full tokenizer | Full tokenizer |
| 56 | CEO voices | NV9: SPEC differentiator; slice 2 acceptance check | Mechanical | P3 | Data is a commodity | — |
| 57 | CEO voices | NV10: keep FIELD tickers; per-row demo status in slice 2 | Taste | P4 | Reuse; marking handled per record | Fictional symbols |
| 58 | CEO S1 | Split `display.js` from `evidence.js` | Mechanical | P5 | Records vs presentation | One module |
| 59 | CEO S2 | Typed errors in `errors.js`; no catch-all | Mechanical | P5 | Named failures | Generic Error |
| 60 | CEO S3 | Plain-text strings; `textContent` rule | Mechanical | P1 | Disclosure names reach the DOM later | — |
| 61 | CEO S4 | Safe integers, ≥1 bin, selector bounds, no leading zeros | Mechanical | P1 | Edge cases | — |
| 62 | CEO S5 | `evidenceState` as rule pipeline | Mechanical | P5 | Branch limit | Nested ifs |
| 63 | DX 0A | Persona: next builder (user or fresh Claude session) | Mechanical | P6 | Personal-first; handoff sessions are the real developers | Generic external dev |
| 64 | DX 0C | TTHW target Champion (<2 min) | Mechanical | P5 | Zero install makes it reachable | Competitive |
| 65 | DX 0D | Hello world via tested `npm run demo` (reopens CEO-E5 with new evidence) | Taste | P1 | A test keeps it from rotting | README snippet only |
| 66 | DX | Accept H1–H8 (API table, index, `make<Kind>`, WeakSet registry, required `related`, `selector_required`, parts functions, error template) | Mechanical | P1/P5 | Each blocks honest or easy use; all in blast radius | Leave open |
| 67 | DX | Accept M1–M11 (`ctx` object, one code registry, glossary and `sourceVersion`, `PROPOSED_POLICY`, named zone scripts, char-loop parser, HTTP note, jsconfig, two-way drift, `sourceRef`, rule ids) | Mechanical | P5 | Consistency and debuggability | Leave open |
| 68 | DX | Add README.md entry point | Taste | P5 | Fewer steps than starting from STATUS.md | Quick start at top of STATUS.md |
| 69 | DX | Keep POSIX-only `TZ=` scripts | Taste | P5 | macOS user; simpler than a runner script | Cross-platform runner |
| 70 | Eng B | No feature cuts; keep original module arrangement | Mechanical | P2/P5 | Override never reduce; merges would mix concepts | Smaller arrangement |
| 71 | Eng | Accept EH1 `activityType` + `Unavailable` kind | Mechanical | P5 | Removes three-way `kind` collision | Keep `kind` |
| 72 | Eng | Accept EH2 publication-identity ids | Mechanical | P1 | Corrections must link | Field-derived ids |
| 73 | Eng | Accept EH3 strict timestamp parser | Mechanical | P1 | `Date.parse` accepts impossible dates | `Date.parse` |
| 74 | Eng | Accept EH4 inferred EOD = 23:59:59+05:30 | Mechanical | P1 | Conservative against hindsight | 15:30 |
| 75 | Eng | Accept EH5 SPEC-first build order, realistic estimate, longer cut list | Mechanical | P5 | Amendment stack needs one contract | Build from amendments |
| 76 | Eng | Accept EM1–EM15 (price bounds, comparePrice, display decimals, empty book side, Live depth/quote only, scanner token rule, registry.js, instrumentKey, related semantics, codes.js, registry arg, session times, pipe escaping, no fixtures in index, Quote coverage dropped) | Mechanical | P1/P5 | Each is a concrete contract bug or gap | Leave open |
| 77 | Eng | Accept lows, missing tests and hardening (lag token, single-session windows, pure grouping, static clock ban, third zone, https links, bidi/length caps) | Mechanical | P1 | Cheap now, costly later | Defer |
