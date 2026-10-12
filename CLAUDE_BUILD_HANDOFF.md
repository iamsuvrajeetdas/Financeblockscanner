# Market X-Ray — fresh-session build handoff

11 October 2026 · Read this first. **Market X-Ray is specified, not implemented.** Product truth and prior research are preserved in [ORDERFLOW_KNOWLEDGE_BASE.md](./ORDERFLOW_KNOWLEDGE_BASE.md). The current review is [MARKET_XRAY_REVIEW.md](./MARKET_XRAY_REVIEW.md).

**Latest direction supersedes the previous FIELD visual baseline and OHLCV-only scope.** Reuse useful interactions and fixtures, then create the simpler price-first Market X-Ray interface. Institutional data, executed volume and observable liquidity are core data requirements. The added fundamentals/history contract is [MARKET_XRAY_FUNDAMENTALS.md](./MARKET_XRAY_FUNDAMENTALS.md): stocks first, futures volume/OI as context, and historical outcomes after 1, 3 and 5 trading days.

## Paste this into the fresh session

```text
Continue Market X-Ray from this handoff. Read CLAUDE_BUILD_HANDOFF.md,
then only the active section of ORDERFLOW_KNOWLEDGE_BASE.md (stop at
the exact HTML comment <!-- END ACTIVE KNOWLEDGE -->), then
MARKET_XRAY_FUNDAMENTALS.md and orderflow-ui/DESIGN.md.
Consult MARKET_XRAY_REVIEW.md for the earlier review and source pointers.
Read the older research archives only for a specific unanswered question.

Core: make price, executed volume at price, visible orders and reported
institutional activity easy to understand. Add the last 5/10 comparable
same-stock episodes and outcomes after 1, 3 and 5 trading days.
Stocks are primary; named futures volume/OI is context; options are later.
The desired positioning is
“See where big money sits.” Every displayed claim must match its evidence:
executed volume at price, visible orders, reported institutional transaction,
or estimated chart zone. Label bar-estimated volume profiles explicitly.
Never turn a candle pattern or anonymous depth into proof of institutional orders.
Separate exact trade-level profiles from estimates made with bars. Define the
profile window and units. High/low volume must have a stated reference baseline.

Monitor the full chosen Indian stock universe in the background. Surface only
strong qualifying setups: up to 5 buying and 5 selling, independently ranked.
Keep other candidates eligible to appear when conditions change. Put the exact
level/price range first, beside current price, with one evidence label and one
short reason. Keep sectors as context (1–4 weeks, score, detected-since, age,
improving/fading). Explicit sector scope is allowed; automatic sector weighting
is not. Charts and detailed evidence open on demand. Keep the historical
comparison descriptive, outside scanner ranking. Low-volume scenarios can be
explored in stock history but cannot bypass the high-volume shortlist rules.

For history, start with the proposed completed-daily-bar method. Label its
observation date; do not present it as a match to a live partial-day/5-minute
signal. Fix similarity rules before looking at outcomes, select the most recent
non-overlapping qualifying episodes, show fewer if necessary, and expose the
dates, prices, returns and same-stock baseline. Five or ten cases are not a
calibrated probability or proof of a trading edge.

The existing orderflow-ui/ is FIELD v3: 20 synthetic stock records, no real
feed, no institutional records, no persistent scanner. Its 47 checks validate
that old prototype only. An independent product review has now been completed.
Do not reopen office-hours discovery or preserve the old clutter as a requirement.

Recommend the smallest read-only personal build. Begin with a precise evidence
contract and source feasibility, then the simpler UI and deterministic rules.
Demonstrate one real instrument and one reported institutional record before
claiming the core works; expand to verified full-universe coverage afterward.
Keep fixture mode useful while external access is unresolved. Compare brokers
before choosing; ask only for missing access/cost decisions when they become
necessary. No trades, deployment, paid subscription, or account setup is implied.

Use zero LLM calls in scan/ranking calculations. Work in a dedicated product
directory, preserve unrelated files, and maintain concise SPEC.md and STATUS.md.
Start the next concrete local slice without another broad strategy interview.
```

## 1. Preserve these decisions

- Personal first, commercial later. Market X-Ray is the new working product direction; final commercial naming is not cleared.
- All stocks in the explicitly chosen exchange universe are monitored, not just the ten on screen. Actual coverage must be disclosed.
- Up to five buying and five selling setups; show fewer when fewer qualify. Buying/selling denote setup direction, not automatically measured aggressor flow or order instructions.
- Relative volume is the current provisional ranking choice, after quality gates. Exact definition and thresholds are still unvalidated.
- Sector scores are context only. Explicit sector selection narrows scope; merely opening sector details does not change ranks.
- Sector horizon 1–4 weeks; show detection date and duration in exchange trading sessions, plus strengthening/fading. No continuation probabilities.
- Simplicity: stock, current price, exact important level, evidence and one reason. Deeper data stays on demand.
- Institutional activity is now core. A chart-only prototype cannot be relabelled as a completed institutional/liquidity product.
- Stocks first, futures volume/open interest as separate context, options later. Preserve contract/expiry/quantity units; never add cash shares to futures contracts.
- Show last five or ten similar same-stock episodes with outcomes after 1, 3 and 5 exchange trading sessions. No automatic history/futures weighting in stock ranks.
- Compare data/broker options before selecting. Keep future order routing separate; no execution in this slice.

## 2. Current inventory and reusable work

| Item | Actual state |
|---|---|
| `orderflow-ui/index.html`, `styles.css`, `app.js` | Working local FIELD v3 reference: 20 fixtures, two five-stock lists, sector selector, search, saves, chart dialog, data states |
| `orderflow-ui/verification.json` | 47 passing checks for v3; not market-data or strategy validation |
| `orderflow-ui/*.png` | Screenshots of FIELD v3, not the unbuilt Market X-Ray redesign |
| `orderflow-ui/DESIGN.md` | Revised target UI specification and explicit current/target distinction |
| `MARKET_XRAY_REVIEW.md` | Independent and primary review findings, evidence boundaries, sources and new direction |
| `MARKET_XRAY_FUNDAMENTALS.md` | Price/volume interpretation, volume-at-price provenance, instrument scope and historical-comparison contract; no real results yet |
| `ORDERFLOW_KNOWLEDGE_BASE.md` | Active decisions plus verbatim earlier research and superseded handoff archives |
| Live system | No permitted feed integrated, participant classification, actual disclosure ingestion, persistent worker, full-market depth coverage, or broker execution |

Original root `/Users/suvrajeet/Documents/New project` contains unrelated projects. Inspect actual repository instructions before edits; do not assume a production repo, stack, branch or deployment already exists. Keep local assets/licences with the prototype.

## 3. First milestone: source and evidence contract

Create a short `DATA_CONTRACT.md` alongside the dedicated build. Map each product claim to required fields, source, timestamps, cadence, coverage, entitlement and limitations. Use the official source pointers in the review; refresh only integration-relevant facts.

Separate these records:

- `ChartZone`: instrument, direction, low/high, origin and confirmation times, state, invalidation/expiry and rule version.
- `LiquiditySnapshot`: instrument/venue, observed bid/ask price levels and quantities, order count if provided, exchange/receive times, sequence/snapshot semantics, depth coverage and freshness. No inferred institutional identity.
- `InstitutionalActivity`: source event/report ID, participant as reported, documented institutional classification or unknown, transaction/holding kind, buy/sell when supplied, price or weighted-average semantics, quantity/value, event date, publication time, source link and correction version. A historical transaction is not proof of current ownership or resting liquidity.
- `VolumeContext`: numerator, comparable time bucket, baseline/lookback, coverage and rule version.
- `TradeObservation/VolumeProfile`: instrument/venue, trade IDs or documented bar-estimation method, price bins, units, quantities, fixed window, source resolution/coverage, corrections and availability times. Not an order-book snapshot.
- `InstrumentContext`: linked stock and named futures contract/expiry, lot size, volume/OI units, observation time and roll conventions; optional context, not a ranking gate.
- `PriceVolumeEvent/ComparisonDefinition`: completed observation, as-of features, baseline, versioned similarity gates and chronological episode/cooldown policy.
- `HistoricalMatchSet/EventOutcome`: selected episode IDs, search window, actual/matured counts, reference price, 1/3/5-session endpoints/returns and ordinary-stock baseline. Outcomes must be inaccessible to the matcher.
- `SetupCandidate`: instrument, direction, primary typed level, qualification reasons/exclusions, relevant evidence IDs, timestamps and rule version.
- `SectorSnapshot/Transition`: membership version, score components, observed direction, first detection, age and coverage.
- `ScanSnapshot`: universe/scope versions, independent ranked sides, expected/evaluated/excluded counts, timestamps and status.

Do not use a single untyped `blockPrice` for transactions, book levels and chart zones. Preserve tick precision and source units. A source price that is a weighted average must not become an exact historical execution print. Record when information became available to avoid hindsight in later evaluation.

**Recommended data route:** compare permitted depth/quote providers for current levels, and a legitimate disclosure source for actual reported institutional activity. Bars remain necessary for structure/volume, not sufficient for liquidity. Do not silently mark disclosed non-institutional large trades as institutional. Do not require full tick-by-tick history or a heatmap unless the agreed feature needs it.

Prove one instrument and one authentic reported institutional record. If access or rights are missing, continue typed fixtures locally and state the specific missing source; do not claim the institutional-data milestone complete. Ask one focused account/budget question only when an actual provider decision requires it.

## 4. Second milestone: much simpler UI

Implement the target in `orderflow-ui/DESIGN.md`, not a new general dashboard:

1. Small Market X-Ray title and one data-status line.
2. Search and All sectors / one-sector scope.
3. Two lists, up to five each. Direction comes from the list heading; no repeated direction badge on every row.
4. Primary row: stock and sector; current price; **large exact key price or range**; source/evidence label and one concise qualification reason.
5. One quiet sector summary below. Preserve detected date/age and change on expansion.
6. On click: one chart with the same level, a clearly sourced traded-volume profile, evidence, timestamps, distance, declared failure reference, and why it qualifies.
7. Below the chart: “Past comparisons” with Last 5 / Last 10 and fixed +1/+3/+5 trading-day outcomes. Show matching rules, dates and baseline on expansion. Futures and sector context remain secondary.

Move saved-view management, settings, methodology and prototype tools out of the main reading flow. Keep black/deep green/mint/neon-yellow accents, but use calm readable UI type. Reduce oversized slogans and repeated explanations. Mobile critical prices must remain legible without zoom or horizontal scroll.

Synthetic examples stay visibly labelled. A chart-only development mode shows `Chart zone · estimated`; a liquidity view requires real/typed observed depth. Reported institutional evidence may be historical and must carry its date. Absence must read unavailable, not zero or no institutional activity anywhere.

## 5. Third milestone: strong setups and full-universe monitoring

Write versioned rules in `SPEC.md` before live integration. Current `rvol > 1` alone does not mean strong.

Proposed eligibility: valid structure/zone when used, fresh adequate coverage, unusually high comparable volume, declared tradability rules, and a relevant nearby price level supported by the selected evidence type. Specify numeric thresholds, lookbacks, tick/ATR distance and level grouping; mark them proposed and unvalidated. No confidence/profitability score is warranted.

After eligibility, use the existing transparent relative-volume ordering unless explicitly revised. Keep buys and sells symmetric. Apply explicit sector/search scope before each per-side top-five cap; sector strength never automatically weights or suppresses a stock. Report exclusions and empty sides honestly.

Use one coherent service/worker first:

```text
Whole instrument universe + calendar/sector membership
    -> bars + permitted depth + dated institutional disclosures
    -> normalize units, timestamps, coverage and source identity
    -> update all affected candidates (including off-screen stocks)
    -> qualify -> two independent ranks -> five per side
    -> small snapshot/diff to UI; detailed chart/evidence fetched on demand
```

Scope subscriptions against real quotas. Broad bar monitoring plus shortlisted depth enrichment is a possible efficiency route, but **does not establish whole-universe liquidity ranking**; disclose staged coverage and only make claims for verified instruments. If full-universe liquidity is required, obtain adequate coverage or state the limitation rather than silently substituting volume ranking.

Preserve off-screen state so newly qualified stocks can enter. Expire stale levels; do not carry yesterday’s order wall forward as current. Keep an inspected stock stable in detail when ranks change, clearly marking that it left the shortlist. Use deterministic event/snapshot processing, restart recovery, and enough history for baselines/sector age. No LLM calls in the scan loop.

## 6. Fourth milestone: historical comparisons

Implement `MARKET_XRAY_FUNDAMENTALS.md`. User confirmed swing outcomes; a completed daily-bar matcher is the proposed initial method. A live scanner must label the historical observation date separately. Same-stock fixed similarity gates cover price direction, comparable relative volume, normalized move size and coarse prior trend. Keep the feature set small and freeze thresholds before examining outcomes.

Define episodes and non-overlapping five-session forward windows chronologically. Select the most recent five/ten matured qualifying episodes from the declared history range; five must be a subset of ten. Outcomes are close-to-close price moves after the next 1/3/5 exchange trading sessions, before costs—not assumed trade wins. Show individual cases, counts, median/range, and a comparable ordinary-stock baseline with count. Missing history means fewer examples, not weaker hidden matching rules.

Initial matching may use price/volume only, explicitly labelled. Historical depth, volume-at-price or futures features require equivalent point-in-time source coverage before entering similarity. The history panel may explain low-volume conditions; it does not relax the main high-volume eligibility. Allow a separate stock-history lookup without representing an unqualified instrument as a scanner match.

Validate the first real stock's episode/outcome rows manually. Compute/cache daily events deterministically; no LLM calls, no prediction percentage, no automatic rank changes, and no implied proof of profitability.

## 7. Verification and delivery

Required checks for the new slice:

- Typed evidence cannot cross-label a chart zone as visible orders or an anonymous level as institutional identity.
- Reported transaction date/publication lag remains visible; reported trade price never becomes an active book level.
- Missing, partial and stale coverage cannot produce confident live matches.
- Strong-setup gates work symmetrically for buying/selling; missing denominators, expired zones and malformed levels are excluded.
- Each side caps at five after explicit scope; off-screen candidate promotion, invalidation and replacement work; opening sector details never alters scope.
- Primary price/range, current price and evidence label are readable at 360/390/768/1440px. Selecting a row shows the exact same typed level in detail.
- Fixture mode remains obvious; a real adapter test records source/coverage and response timestamps. A real disclosure and a depth snapshot are validated independently.
- Background monitoring actually continues without an open browser; restart/stale-feed behavior is exercised before claiming it works.
- Executed volume/profile quantities never become resting orders; exact/estimated provenance, fixed price-bin window and covered-volume totals reconcile.
- Daily observations never compare partial-day volume with full-day baselines; historical similarity cannot inspect future outcomes.
- Episode deduplication, mature/non-overlapping horizons, nested 5/10 results, holiday calendars, action adjustments and missing baselines are exercised.
- Futures contracts/expiry/units remain separate; historical evidence and low-volume exploration cannot change shortlist eligibility/rank.

Keep `STATUS.md` concise: implemented, proposed, source access, checks, limitations, next unfinished step. Do not reuse the old 47-pass result as evidence for new logic. Deliver the smallest complete read-only slice; defer broker orders, deployment, heavy heatmaps, forecasts and commercial distribution.

## 8. Efficient reading and stopping point

Read this file, the active knowledge block, the fundamentals/history contract and target UI spec once. Consult the earlier review or archives only for a precise question. Reuse files and fixtures, but replace the old hierarchy. Settle one material data dependency at a time; don't restart broad competitor or Reddit research.

This handoff completed product/method reviews and documentation updates. It did **not** implement Market X-Ray's new UI, data adapters or historical-comparison engine, or calculate actual stock outcomes. Independent review is complete; older notes saying it was never run are historical. The next task is to implement the reviewed target with honest evidence and source access.
