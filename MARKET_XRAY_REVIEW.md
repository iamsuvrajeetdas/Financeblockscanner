# Market X-Ray — product and UI review

11 October 2026 · Review completed by the primary agent and an independent review agent. Scope: existing local prototype, stored screenshot, scanner logic, UI specification, knowledge base and build handoff, plus a focused check of official data documentation. The revised documents also passed an independent consistency review. This is a product/implementation review, not an audit of trading performance.

## Verdict

**Keep the narrow scanner; rebuild its information hierarchy around price and evidence.** The current FIELD prototype proves the two-list interaction. It does not yet deliver the new promise of institutional data and visible liquidity. Renaming it alone would leave the core missing.

New direction: **Market X-Ray**. User's positioning: **“Using institutional data to trade smarter” / “See where big money sits.”** Treat this as the intended value, not evidence that the current app can locate institutions' outstanding orders. The implementable promise is: **show reported institutional activity and observable liquidity at clearly labelled prices, and surface only strong qualifying stock setups.** No performance improvement has been established.

## Prioritized findings

| Priority | Finding in the current build | Required change |
|---|---|---|
| P0 | `scanUniverse()` reads 20 synthetic records, chart-zone flags and fixed volume ratios. There is no institution, order-book or trade-disclosure feed. | Make source feasibility and typed evidence the first build milestone. A chart-only slice cannot complete the new core. |
| P0 | Chart zones, displayed liquidity and institutional activity answer different questions. | Keep separate data records, source labels and timestamps. Never call all three “institutional blocks.” |
| P1 | The level the user wants to see is small secondary text; volume and slogans dominate. | Put the **exact price or price range** at the center of each row, next to current price. |
| P1 | `zoneActive` + `rvol > 1` is the entire current qualification rule. It does not establish a strong setup. | Add declared freshness, structure, volume, tradability and level-evidence gates. Explain why a match passed; leave thresholds unvalidated until specified/tested. |
| P1 | Header, section heading, captions, direction badges and status strip repeatedly explain the same scanner. | One compact title/status line, two shortlists, one sector strip. Methodology and controls beyond search/sector live in secondary views. |
| P1 | Older handoffs say to preserve the UI and defer depth; those directions now conflict with the user. | Reuse working behavior, not the old visual hierarchy. Required liquidity/institutional evidence is now in scope; complex heatmaps remain optional. |
| P2 | Whole-universe evaluation is only a fixture function; no persistent monitoring exists. | Monitor the entire chosen universe outside the UI and publish up to five matches per side. Disclose actual coverage. |
| P2 | Forty-seven passing checks cover the old prototype's interactions. | Retain this evidence, but add tests for evidence types, timestamps, source gaps and the redesigned hierarchy. Do not claim the new product is tested. |

The independent review reached the same core conclusion: **price-first interface and an evidence/source boundary before “big money” claims**. No reviewer approved a profitable strategy, a data provider, or a production system.

## Three meanings of “where the blocks are priced”

| Evidence | Plain UI label | What the price represents | What it does not establish |
|---|---|---|---|
| Visible bid/ask depth | **Buy orders** / **Sell orders** | Displayed resting quantity at a price, within feed coverage, as of a timestamp | Who owns it, hidden interest, future execution, or persistence after the observation |
| Reported large transaction | **Reported buy** / **Reported sell** | A disclosed executed transaction price or weighted average, with event/publication date and participant when supplied | A current resting order, current holding, current support/resistance, or necessarily an institution |
| Chart order block | **Chart zone · estimated** | A rule-derived price interval from historical bars | Actual pending orders, participant identity, or verified institutional activity |

Only label a participant **institutional** when the report identifies the entity and an auditable classification supports that label. Large does not automatically mean institutional. Do not infer current holdings or cost basis from one reported transaction. Named institutional disclosures belong in the core evidence layer, with explicit lag; they are not a replacement for live order-book observations.

## Focused official-source check

- NSE describes distinct real-time feed depths and an authorized-vendor route. **Implication:** required price-level coverage must be selected and tested; an OHLCV feed cannot silently stand in for depth. [NSE real-time data](https://www.nseindia.com/static/market-data/real-time-data-subscription).
- Kite's documented depth entries contain quantity, price and order count, with five bid and five offer levels. Participant identity is not among those fields. **Inference for this product:** that feed alone cannot name the institution behind a displayed level. [Kite WebSocket specification](https://kite.trade/docs/connect/v3/websocket/).
- NSE's December 2025 block-deal FAQ describes public disclosure of client, quantity and price after market hours. It also allows multiple client types. **Implication:** reported block deals are delayed transaction evidence, not a live map of institutional orders. This review does not prescribe trading-window or deal-size rules. [NSE block-deal FAQ, Q16 and Q19](https://nsearchives.nseindia.com/web/mediaattachment/2025-12/FAQs_on_Block_Deal_Session_20251205105730.pdf). The [official deals archive](https://www.nseindia.com/report-detail/display-bulk-and-block-deals) is a source candidate, not a verified ingestion API or permission to redistribute data.

These sources were checked on 11 October 2026. No account entitlement, commercial licence, data purchase, authenticated API, actual institution record or live instrument was validated. Official-page availability does not establish an operational data adapter. Refresh only the facts relevant to the provider being selected.

## Proposed minimal screen

```text
MARKET X-RAY                         Demo / live / stale · as of time
Price levels. Strong setups.
[All sectors ▾]                                     [Search]

BUYING · up to 5                    SELLING · up to 5
Stock · sector       Now ₹…         Stock · sector       Now ₹…
BUY ORDERS           ₹…             SELL ORDERS          ₹…
Visible · quantity · as of          Visible · quantity · as of
One short reason it qualifies      One short reason it qualifies

SECTORS: strength /100 · direction · detected age · improving/fading
```

This is a target wireframe, not a screenshot of implemented functionality. Exact single-price orders must remain a single price; don't invent a range. If multiple price levels form a zone, declare the grouping rule. If only chart data exists, the headline must say **Chart zone · estimated**, never Buy orders or Institutional block. A reported trade gets its event date immediately beside its price.

Keep at most five buying-side and five selling-side setups. “Strong” applies to evidence for either direction, not just rising shares. One row click opens one chart with the same labelled level, current-price distance, source/evidence, freshness, failure rule when relevant, and the concise qualification reasons. Detailed order-book tables and institutional reports stay behind that click. A high-quality setup with no suitable institutional record must say **No matching institutional report available**, never invent one.

## Strong-setup proposal

Use hard eligibility gates before relative-volume ranking, not a mysterious combined score:

1. Instrument eligible and data fresh enough, with sufficient historical/level coverage.
2. Valid, confirmed directional structure and unexpired zone where the strategy uses a chart zone.
3. Unusually high same-time-of-day volume under a declared baseline and threshold.
4. Adequate tradability under declared traded-value/spread/depth rules appropriate to available feeds.
5. A relevant nearby level whose price, evidence type and observation time can be explained.

Numbers, lookbacks, grouping/persistence rules and “nearby” thresholds are implementation proposals to resolve in `SPEC.md`; none were approved or backtested. Market X-Ray's liquidity view must require observed liquidity. Chart-only fixtures can support development but must remain explicitly chart-only. Institutional disclosure ingestion is a required first-class deliverable for the intended core; do not quietly postpone it while calling the product complete.

Keep sector scores out of these automatic gates and ranks. An explicit sector selector scopes the view. Qualify across the full chosen universe, partition buying/selling, rank eligible setups transparently, and show fewer than five when appropriate. If liquidity coverage exists for only a subset, name the subset; do not rank unobserved stocks as equally verified.

## Execution recommendation

Start with a read-only personal product: small price-first UI, one coherent calculation service, full-universe candidate state, and separate adapters for bars, depth and reported institutional activity. First prove one real instrument and one actual disclosure with timestamps/provenance; then establish full-universe coverage within quotas. Keep an honest fixture path while access is unresolved.

Heavy liquidity heatmaps, forecasts, social features and broker execution remain later work. Broker comparison is still required before choosing an account-dependent integration. The next session should execute this reviewed direction rather than restart the office-hours interview.

## Status at this handoff

**Subsequent fundamentals addition:** the user confirmed stocks first with futures volume/OI as context, options later, and historical outcomes after 1, 3 and 5 trading days. The required new layers are transparent executed volume at price and the last five/ten comparable same-stock episodes. [MARKET_XRAY_FUNDAMENTALS.md](./MARKET_XRAY_FUNDAMENTALS.md) records the independent methods review, source checks and proposed contract. Keep a stock's low-volume historical exploration separate from high-volume shortlist eligibility. Historical evidence is descriptive, not a new ranking weight or validated forecast; no real results have been calculated. This extends the earlier three-way price-evidence distinction with executed-volume provenance and historical outcomes.

- Reviewed: existing FIELD v3 source/design and 47-check evidence; independent review completed; official source boundaries refreshed.
- Newly specified: Market X-Ray positioning, simpler price-first UI, typed liquidity/institutional evidence, stronger qualification and revised build sequence.
- **Not implemented in this review turn:** Market X-Ray redesign, real data adapters, institutional records, real-time liquidity, full-market background service or execution.
- Existing `orderflow-ui/` HTML/JS/screenshots remain the working **FIELD v3 reference prototype**. Its revised documentation describes the next target; its 47 checks do not validate that target.
