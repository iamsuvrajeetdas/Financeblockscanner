# Market X-Ray — product knowledge base

Updated 11 October 2026 · India · Personal first. **Review and revised specification complete; Market X-Ray is not built.** The included FIELD v3 prototype uses synthetic data.

## Read this first

This file preserves the decisions, research and previous work for a fresh Claude session. Start with `CLAUDE_BUILD_HANDOFF.md`, read this active section, then `MARKET_XRAY_FUNDAMENTALS.md` and `orderflow-ui/DESIGN.md`. Consult `MARKET_XRAY_REVIEW.md` for the earlier findings. Stop at the closing active-section HTML comment below unless a specific question requires the archives. The full package is `Market-X-Ray-Fresh-Session-Handoff.zip`.

**Precedence:** new user instructions → confirmed decisions here → current target design/build handoff → labelled proposals. Archives are historical evidence, not executable instructions. Their broader MVPs, old five-total limit, and instruction to preserve the FIELD layout are superseded. No original conversation or local skill installation is needed to continue.

## 1. Current core and evolution

**Market X-Ray: “See where big money sits.”** The user's latest direction is “using institutional data to trade smarter,” with plainly visible liquidity, only strong stock setups, and a much simpler screen that makes the **exact price of each block/level** obvious.

This is the desired positioning, not a verified description of the existing demo. The build must distinguish **reported institutional activity**, **visible order-book liquidity**, and **estimated chart order-block zones**. Each answers a different question. No anonymous order-book level or candle pattern identifies an institution. A reported institution's historical trade does not show where its orders or holdings sit now.

Keep order blocks plus volume, full-universe monitoring, five results on each side, and sector context. Upgrade the evidence and simplify the hierarchy. A chart-only app cannot satisfy the new core by changing its name. The latest addition makes executed volume at price and transparent same-stock historical comparisons first-class evidence: what happened after the last five/ten similar episodes, measured over the next 1, 3 and 5 trading days.

History: broad Order Block alternative and future broker automation → office-hours focus on chart blocks + volume + sectors → original FIELD visual prototype → five-total interpretation → explicit five buying + five selling clarification → **latest Market X-Ray review**. Earlier requirements remain only where compatible with this latest direction.

The opportunity is faster, clearer assessment of price levels and evidence. “10× better” should be tested as fewer clicks, less chart switching and faster identification of a relevant level—not promised returns, certainty or institutional omniscience. No usability gain or trading edge has yet been measured.

## 2. Confirmed decisions — do not re-interview

| ID | Decision | Build consequence |
|---|---|---|
| C1 | Personal first, commercial later | Start with one user's read-only workflow; no billing/community platform. |
| C2 | Compare brokers before choosing | No broker, vendor, feed or paid account selected. |
| C3 | Order blocks combined with volume | Retain this analytical layer, clearly labelled as chart-derived where applicable. |
| C4 / D1 | Sectors are context only; user chose A | Never automatically filter or rerank stocks using sector score/alignment. Explicit sector scope is allowed. |
| C5 / D2 | Sector perspective 1–4 weeks; user chose B | Exact lookbacks remain open. Do not restore the older 1–3 month proposal. |
| C6 | Show when the change started and its age | Show rule-detected date and duration in exchange trading sessions; not an unknowable exact turning point. |
| C7 / D3 | Strength, duration, strengthening/fading; user chose A | Descriptive context first; no continuation-probability forecast. |
| C8 | Keep it simple and efficient | Few visible fields, plain words, detail on demand, small deterministic calculation service. |
| C9 | Earlier five-stock request | Clarity remains; five total is superseded by C10. |
| C10 | Track all; five high-volume buying and five selling setups, sector-wise | Monitor the full explicitly chosen universe, independently cap each side at five, retain off-screen candidates. Show fewer if fewer qualify. |
| C11 | Latest: Market X-Ray, institutional data, visible liquidity, strong stocks, exact block prices | Revise the evidence contract and price-first UI. The previous FIELD hierarchy and OHLCV-only completion boundary are superseded. |
| C12 | Explain price/volume conditions and last 5/10 comparable same-stock events | Show dated historical outcomes and matching rules; distinguish traded volume at price from waiting orders and chart estimates. No actual result has been computed. |
| C13 | Stocks first; futures volume/OI as context; options later | Preserve instrument identity, expiry and units. Do not blend volumes or introduce automatic futures ranking. |
| C14 | Historical outcome window: next 1, 3 and 5 trading days | Swing comparisons, distinct from the sector's 1–4 week horizon; not 15/30/60-minute outcomes. |

Buying/selling describe the setup direction. They do not automatically mean classified executed order flow, and are not trade buttons. “Strong” must apply to qualified setups in either direction, not only rising shares.

The user supplied a green/black/yellow music-poster reference and asked for a distinctive, young, tech-savvy look. Retain that palette/personality in restrained branding; the latest clarity request takes priority over decorative density. Do not copy the reference artwork. Market X-Ray and FIELD are working names, not commercially cleared brands.

## 3. Target experience — specified, not implemented

A compact Market X-Ray header with data status/time; explicit sector selector and search; two shortlists; a secondary sector strip. Desktop shows buying/selling side by side; phones stack them with side-focus controls.

The stock row answers, in order:

1. **Which stock?** Ticker and sector, with current price labelled “Now”.
2. **At what price?** The important level or price range is the dominant number.
3. **What is it?** Visible buy/sell orders, a dated reported transaction, or an estimated chart zone.
4. **Why is it here?** One short, reproducible qualification reason, including unusual volume where relevant.

Stock detail adds **Where did volume trade?** with a clearly sourced price/volume distribution and **What happened before?** with the last five/ten comparable episodes. Keep exact trade-level volume, bar-estimated profiles and live resting orders visibly distinct. The default profile window is fixed and shown; chart zoom must not silently change it. A historical report or traded-volume node does not establish current holdings or liquidity.

One click opens the same level on a chart, source and timestamps, liquidity coverage/quantity where available, institutional record when available, and rule details. Do not make users open a chart just to find the level price. Remove the large slogan, repeated row direction badges, duplicate explanations and development-state controls from the primary workspace. Keep search and scope explicit.

An observed order at one price stays one price. A grouped range requires a documented rule. A reported weighted-average trade price must retain that meaning; it is not an exact execution print or zone. No matching institutional record means “No matching institutional report available.” That absence must not become an inferred institution signal.

Proposed qualification gates: eligible instrument and fresh/sufficient data; valid directional structure where used; unusually high comparable-time volume; adequate tradability; relevant nearby level with known evidence and timestamp. Resolve numbers and tests in `SPEC.md`; none are approved or validated. Rank qualifying candidates transparently, independently per side, then cap. The existing relative-volume sort is a proposal, not an agreed definition of “highest volume.”

Liquidity modes require observed liquidity. A chart-only fallback must say so. Institutional disclosure ingestion is a required part of the intended product, not an optional marketing embellishment. Partial depth coverage must be visible; bars for every stock plus depth for a subset is not full-universe liquidity coverage.

## 4. Actual implementation and review findings

The additional historical-method review specifies same-stock comparisons, not measured outcomes. The user confirmed stocks plus futures context and +1/+3/+5 trading-day outcomes. The proposed first matcher uses completed daily stock observations, prior-only comparable volume, normalized move size and coarse prior trend. Thresholds, a 20-session median volume baseline and a two-year search window are proposals. Last five/ten means the most recent qualifying, non-overlapping, matured episodes—not the most profitable examples. Show dated cases, higher/lower/flat counts, median/range and a same-stock baseline. Keep daily-history dates separate from live intraday signals; 5–10 cases are not a calibrated forecast. Low-volume conditions can be explored in stock history but do not relax shortlist eligibility. No history/futures weighting is introduced. See `MARKET_XRAY_FUNDAMENTALS.md` for the contract and sources.

The included `orderflow-ui/` still runs **FIELD v3**, without runtime edits in this review turn:

- 20 synthetic stock fixtures; 17 qualify by its demo rule; up to five displayed per side.
- Eligibility is an active valid chart-zone fixture plus known relative volume >1.0×; that does **not** establish a strong production setup.
- `scanUniverse()` evaluates all fixtures before filtering/ranking/capping. There is no timed feed, persistent worker or whole-exchange catalogue.
- Search, explicit sector scope, charts on demand, local saves, preferences and loading/empty/stale/disconnected previews work.
- The stored 47 browser checks and PNGs refer to FIELD v3 only. They do not verify the Market X-Ray redesign, data accuracy or strategy value.
- No depth, institution identity, real disclosure, actual participant classification, broker connection or execution is implemented.

An independent product review **has now run**, alongside a primary review of source/specification and existing verification evidence. Main findings: institutional evidence is absent; level prices are too small; “strong” lacks a real contract; duplicated headings/explanations compete with the task. Detailed findings and refreshed official-source boundaries are in `MARKET_XRAY_REVIEW.md`.

Office-hours history is preserved: its D4 second-opinion question was originally unanswered and no independent review ran at that time. That historical fact does not negate the review completed now. The new specification is delivered for implementation; do not describe it as tested software or explicit user approval of every proposed formula.

## 5. Evidence rules and source direction

| Evidence | What a price means | What it cannot establish |
|---|---|---|
| Chart zone | A rule-derived interval from price action | Actual resting orders, owner identity or institutional intent |
| Executed volume at price | Quantity traded in declared price bins/window, measured from suitable trades or explicitly estimated from bars | Current waiting orders, current investor holdings or institution identity |
| Visible depth | Displayed bid/ask interest at an observation time and within feed depth | Hidden liquidity, institution ownership or future availability |
| Reported institutional transaction | A disclosed participant's historical transaction, with documented classification and source price semantics | Current position, current cost basis, live resting orders or guaranteed support |

Store instrument/venue, source, event and receipt/publication times, coverage, evidence type and rule version. Preserve corrections and point-in-time availability. Do not attach a later disclosure to an earlier signal as if it was known then. Unknown participant classification remains unknown; large trade does not automatically mean institution.

Traded volume is executed activity; relative volume needs comparable elapsed-time buckets and a stated baseline. Stock strength is not the same as execution liquidity. Snapshot differences are not proof of spoofing/cancellation. Spot indices do not have stock-like traded volume/order books; specify constituent or tradable proxies. Underlying-stock points are not option-premium changes. Analytical invalidation is not an executable stop guarantee.

The review links official NSE depth-product information, Kite depth fields and NSE block-trade disclosure documentation checked on 11 October 2026. These establish useful boundaries, not working data access. Source permissions, actual records, feed entitlement and operational ingestion remain unverified. Use the review for exact citations; refresh relevant provider facts before selection.

Compare Kite Connect, DhanHQ and Upstox against **bars/history + actual liquidity coverage + institutional-source integration**, timestamp quality, quotas, rights and total cost. For Zerodha, Kite Connect is the integration surface; Console is the reporting product. Archived pricing and limits are dated research, not a current purchasing decision. A broker feed alone is not an institution-identification feed. Commercial redistribution rights are a separate future decision.

## 6. Sector context remains simple

Target fields: sector score, direction, detected-since date, trading-session age, strengthening/fading. Proposed inputs are trend, constituent participation and relative performance; exact formula, weights, benchmark, smoothing and membership are open. A 0–100 score is descriptive, not a percentage chance or money-flow measure.

Use completed daily data initially as a proposal; keep today's movement separate from the 1–4 week context. Trend age can exceed the calculation horizon. Preserve transitions and rule versions; insufficient history means “start unknown” or “observed for at least N sessions.” Missing/stale data is unavailable, not zero or neutral. Show a compact strip below the stocks and full history on demand. Exploring a sector preserves scanner state; choosing the explicit sector filter intentionally scopes both lists.

## 7. Research retained and scope boundaries

Archive A contains the complete dated feature teardown, competing products, Reddit observations and original sources. Public Order Block material described ranked bullish/bearish setups, chart zones, structural levels, VWAP, sectors, manual journal, education and community. No authenticated terminal, exact backend, feed granularity or performance was verified. Public strength/liquidity descriptions had unresolved differences; don't claim exact replication.

Borrow readable shortlisting from Order Block, evidence-separated depth/trade views from Bookmap, detailed chart workflows from GoCharting, integrated analysis ideas from Dhan DEXT T3, and transparent calculation/scan history from TradingView and Chartink. These are feature references, not a claim that our proposed tool is novel. Reddit suggested explainability, reliable history, consolidated monitoring and practical execution concerns; the sample was anecdotal and partly promotional.

Heavy heatmaps, footprint/delta, options/OI suites, ML forecasts, journals, community and commercial infrastructure remain later. **Institutional evidence and basic observed liquidity are no longer deferred.** Broker execution/automation remains the user's eventual ambition, separate from this read-only slice.

## 8. Next session and portable inventory

First define the evidence contract and prove source feasibility. Build the simple typed-level UI while access is unresolved. Demonstrate one real instrument and one real classified institutional record before claiming that core works; then extend verified coverage to the selected universe. Maintain candidate state independently of UI selections. Use deterministic rules, zero LLM calls in scan/ranking, and a small service rather than unnecessary infrastructure.

Unresolved: chosen exchange universe, data rights/access, broker selection, timeframe/zone lifecycle, volume definition, level grouping/persistence, qualification thresholds, institutional classification/ingestion, sector formula and production stack. These are focused implementation decisions; do not restart the entire discovery interview. Ask for external access/cost decisions only when necessary.

| File | Purpose |
|---|---|
| `CLAUDE_BUILD_HANDOFF.md` | Fresh-session prompt, evidence contract and sequenced build instructions |
| `MARKET_XRAY_REVIEW.md` | Independent/primary findings and checked source boundaries |
| `MARKET_XRAY_FUNDAMENTALS.md` | Price/volume interpretation, instrument context and 1/3/5-session historical-comparison contract |
| `orderflow-ui/DESIGN.md` | New price-first target UI specification |
| `orderflow-ui/index.html`, CSS/JS/assets | Existing FIELD v3 reference prototype |
| `orderflow-ui/README.md`, tokens/metadata | Current/target distinction and reference instructions |
| `orderflow-ui/verification.json`, PNGs | Historical FIELD v3 verification and screenshots |

Archives A/B preserve original research verbatim. Archives C/D/E preserve the immediately preceding active knowledge, build handoff and design as superseded history. Read them only for specific evidence, not as current instructions. No trades, paid subscriptions, account setup or deployment were performed.

<!-- END ACTIVE KNOWLEDGE -->

## Archive A — orderflow-competitive-research.md

Complete public feature teardown and competitive research. Its older recommended MVP priorities are historical and superseded by the confirmed scope in sections 1–7.

Source snapshot SHA-256: `2e03174826f18d9970599fe7bf14a06d77dcf8a72616a6288fad725e724ff030`. Original research date: 11 October 2026; not newly reverified for this handoff.

Not verbatim from 15 October 2026: a build note and the journal, multi-day and sizing rows were edited to describe the paper call ledger that was decided and built. Everything else is the 11 October text, and none of it was re-checked.

<!-- BEGIN VERBATIM ARCHIVE A -->

# Order Block teardown and Indian trading product opportunities

Research date: 11 October 2026. Direction: personal use first, commercial later. Broker undecided.

> **Build note (15 October 2026).** The product now seals, each morning, at most five buying and five selling calls from a scan of the 213-stock F&O universe, and keeps a private, forward-only paper ledger of them on read, beside random picks and a replay over three years of stored bars ([market-xray/STATUS.md](market-xray/STATUS.md)). It places no orders and imports no fills.

**Recommendation:** build an explainable scanner-to-execution workflow whose distinctive feature is that it evaluates whether a setup is still tradable at the current price and intended size, then records what actually happened. A generic collection of indicators, footprint charts, and AI summaries already faces capable competitors.

**Evidence boundary:** this is a teardown of public pages, product documentation, guides, and selected Reddit discussions. No authenticated terminal, paid plan, live feed, latency, profitability, or broker order was tested. “Offers” below means documented or advertised. A feature not found publicly is unknown, unless the vendor explicitly says it is excluded. Competitor backend descriptions are functional inferences, not discovered technology stacks. “Point trading” is interpreted as intraday moves measured in price points; Point & Figure charting would be a separate requirement.

## 1. What Order Block actually sells

The core product is a guided attention filter for Indian intraday traders. Its documented journey is broad market context → ranked stocks → a small set of picks → a price zone → sizing and journaling. The playbook describes 20 candidates per direction, three picks per side, sector concentration constraints, and event-risk exclusions. This is a coherent workflow worth retaining. [Daily playbook](https://order-block.com/blog/orderblock-daily-playbook)

The homepage sells terminal access, journal, education, and community at an advertised ₹7,999 for 12 months. It promotes a ₹22/day equivalent, minute updates, and mobile access. Treat claimed user counts and testimonials as vendor evidence, not independently verified adoption. [Homepage](https://order-block.com/)

Its disclosures expressly exclude trade execution, account access, and custody. Therefore, a broker-connected alternative would extend its documented scope materially. [Disclosures](https://order-block.com/disclosures)

## 2. Feature-by-feature teardown

The “benefit” and “improvement” columns are our assessment and proposals. They are not claims that a trading edge has been demonstrated.

| Documented feature | How it helps | Proposed improvement |
|---|---|---|
| Bullish/bearish strength boards | Narrows the search space and separates direction. | Separate setup quality from execution liquidity; allow user-defined universes and explain exclusions. |
| One-directional move normalized by usual daily movement | Makes a large move relative to the stock's own history visible. | Add time-of-day normalization and robustness checks; show components rather than only a rank. |
| Choppy moves receive zero strength | Filters oscillation around the reference price. | Offer an explicit range-trading view later; “unsuitable for this strategy” is more accurate than “bad stock.” |
| Minute recalculation | Establishes a predictable scanning rhythm. | Keep completed-bar signals stable while updating execution quotes independently and showing both timestamps. |

The published formula divides the directional move from the open by average daily movement; the directional filter requires movement on one side to exceed twice the other. The disclosures describe roughly 50 calendar days of completed sessions. They do not fully specify every calculation convention. [Ranking methodology](https://order-block.com/disclosures)

| Documented feature | How it helps | Proposed improvement |
|---|---|---|
| Top-three picks per side, maximum two per sector | Reduces concentration in the shortlist. | Measure portfolio exposure across existing positions, not just names on the board. |
| Event-risk exclusion and reasons for pick status | Gives a reason to skip an apparent mover. | Distinguish a price-outlier heuristic from a sourced earnings/news event; display provenance. |
| Market-wide dot plot and directional counts | Provides context before opening individual charts. | Show breadth change over time and explicitly state the universe and weighting. |
| Sector averages and constituent cells | Reveals whether peers support the move. | Add sector participation, dispersion, and stock-versus-sector relative performance. |

These features are described in the [daily playbook](https://order-block.com/blog/orderblock-daily-playbook) and [breadth/sector guide](https://order-block.com/blog/read-the-market-breadth-sectors). A sector average is a price statistic; it does not directly measure fund inflows.

| Documented feature | How it helps | Proposed improvement |
|---|---|---|
| Order-block zones from completed five-minute candles | Makes chart marking consistent. | Record the time a zone became knowable, its rule version, and every later state change. |
| Break-of-structure and displacement rules | Filters arbitrary candle boxes. | Specify swing confirmation delays and avoid drawing a historically confirmed signal as if it existed earlier. |
| Zone, invalidation, and directional levels | Turns a chart into a conditional plan. | Recalculate risk from the actual executable entry, not just the ideal zone price. |
| Reward-to-risk display | Helps compare available room against invalidation distance. | Include charges, spread, slippage assumptions, and alternate outcomes. |
| VWAP overlay | Adds an intraday price/volume reference. | Specify the traded instrument, calculation, session, and volume source. |

The popup guide describes these elements and notes that an unusually large fall can be flagged as event risk. It does not establish a comprehensive news-detection service. [Popup guide](https://order-block.com/blog/read-order-block-popup)

| Documented feature | How it helps | Proposed improvement |
|---|---|---|
| First-retest and zone-aging playbook | Encourages a planned entry instead of chasing. | Track touch count and age automatically; estimate usefulness from recorded outcomes rather than assuming each revisit weakens a zone. |
| Five-minute-close invalidation | Defines when the chart hypothesis fails. | Separate analytical invalidation from an executable protective stop. A close-based rule does not cap intrabar losses. |
| Earlier zones remain on charts | Makes the session's structure readable. | Add actual replay with contemporaneous quotes and decisions; a historical drawing alone is not replay. |
| Additional reaction levels | Shows deeper reference points. | Explain each level's origin and avoid silently moving the original trade's risk limit. |

Sources: [zone lifecycle guide](https://order-block.com/blog/wait-for-the-zone-first-retest), [release notes](https://order-block.com/updates).

| Documented feature | How it helps | Proposed improvement |
|---|---|---|
| Rank-change markers and top-ten highlights | Draws attention to newly strengthening names. | Debounce alerts, preserve selection, and show meaningful changes without constant reshuffling. |
| Phone sheets, symbol search, next-stock navigation, themes | Reduces browsing friction. | Add linked desktop panes, accessible keyboard focus, stable rows, and larger deliberate execution controls. |
| Holiday labels, special sessions, backfill, corporate-action adjustments | Reduces misleading market context. | Add a visible feed-health panel and instrument-specific session states. |
| Lessons with saved progress and moderated community | Helps users learn and stay engaged. | Tie lessons to replayed mistakes; postpone building a social feed in the personal MVP. |

These are documented in the [changelog](https://order-block.com/updates). They should be treated as existing capabilities, not proposed differentiators.

| Documented feature | How it helps | Proposed improvement |
|---|---|---|
| Manual trade journal, P&L calendar, setup/habit tags | Connects behavior and results. | Decided instead: a paper ledger of sealed scanner calls, each sealed before its outcome with its evidence, with charges per `costs-in-1` in paise and nothing typed by hand ([src/ledger.js](market-xray/src/ledger.js)). Broker fills are not imported. |
| Multi-day entry/exit dates | Handles positions lasting more than one session. | Decided instead: one position per call, from the first auction after its seal to the close of the 5th full session after its data day, or an opposite call; no partial fills or scale-ins. |
| Position-sizing and risk education | Encourages consistent process. | Decided instead: a fixed ₹1,00,000 per call on a fixed ₹50,00,000 accounting book, with no sizing advice and no orders. |

Sources: [journal and sizing guide](https://order-block.com/blog/consistency-sizing-rr-journal), [updates](https://order-block.com/updates). The decided ledger: [NEXT_SESSION.md](NEXT_SESSION.md) and [market-xray/CALL_LEDGER_SPEC.md](market-xray/CALL_LEDGER_SPEC.md) §4-5.

### Website and commercial experience

| Surface | Public offering | Improvement proposal |
|---|---|---|
| Landing page | Outcome-led positioning, feature examples, pricing, FAQs, reviews. | Lead with a replayable real session, including failed setups and data timestamps. |
| Onboarding | Google member login; WhatsApp-code guest preview. | Offer an anonymous recorded demo and clearly separate access messages from optional marketing. [Login](https://order-block.com/login) |
| Pricing | Annual offer with a daily equivalent. | Show total commitment prominently and test a monthly option before an annual upsell. [Plans](https://order-block.com/) |
| Refund terms | The policy states purchases are final. | Make trial coverage and cancellation terms visible before checkout; validate any proposed policy with appropriate review. [Refund policy](https://order-block.com/refund-policy) |
| Education and release history | Strategy guides and dated feature updates. | Version methodology alongside release changes; publish how updates affect historic comparisons. [Guides](https://order-block.com/blog), [updates](https://order-block.com/updates) |
| Account data | Journal/community data and service providers; AI moderation is disclosed. | Add export controls and a clear read-only versus trading-permission explanation when brokers are introduced. [Privacy policy](https://order-block.com/privacy) |

### Important uncertainties and inconsistencies

- The homepage associates a “liquidity score” with OI, momentum, and strength, while the disclosures publish a price-based strength formula. These could be separate metrics; the relationship is not established. [FAQ](https://order-block.com/), [methodology](https://order-block.com/disclosures)
- The educational article describes a 50-session comparison; disclosures refer to roughly 50 calendar days. Reproducing the score requires resolving that distinction. [Article](https://order-block.com/blog/what-is-an-order-block), [disclosures](https://order-block.com/disclosures)
- The playbook describes a reset after the opening minutes. The exact relationship between that reset and the open-based formula is unclear. [Playbook](https://order-block.com/blog/orderblock-daily-playbook)
- Public descriptions discuss volume-at-price, but do not establish the feed granularity or estimation method. No verified footprint, complete exchange tape, or order-level book was demonstrated in this research. [Order-block guide](https://order-block.com/blog/what-is-an-order-block)
- Data providers are described generically; exact vendors, retention coverage, measured latency, outcome statistics, and backend stack remain unknown. [Disclosures](https://order-block.com/disclosures)

## 3. Assessment from core trading principles

### Price action and point-based trading

A price move must be evaluated against volatility, available room, entry timing, position size, and costs. “Up 20 points” does not mean the same thing for different instruments. The product should display points, percentage, volatility-normalized distance, and rupee exposure together.

Synthetic arithmetic, not a recommendation: entry 1,000, stop reference 998, target 1,004 gives 2 points of nominal risk and 4 of reward. Assuming 0.25 points of total round-trip friction on either outcome, net reward/risk becomes 3.75/2.25 = 1.67. Chasing the same plan at 1,002 changes it to 1.75/4.25 = 0.41. Stops and friction are uncertain in live markets. The useful improvement is an automatic **“what remains at my actual entry?”** calculation.

Reward/risk is not expected value. In the first simplified example, expected value is `p × 4 − (1 − p) × 2 − 0.25`; breakeven requires p = 37.5%. This arithmetic does not tell us the actual win probability. That must come from unbiased observations of the precise strategy.

For options, an underlying's points are not option-premium points. The scenario panel needs the selected expiry/strike and sensitivity to price, time, and volatility; an underlying-only target cannot establish option P&L. [Zerodha on Greek interactions](https://zerodha.com/varsity/chapter/gamma-part-2/)

### Order book and execution liquidity

NSE describes price-time matching and possible partial fills. A visible quantity at a price does not imply that our order will receive that quantity, particularly for a passive limit order behind a queue. [NSE trading system](https://betanseapi.nseindia.com/static/products-services/equity-derivatives-trading-system)

Proposed measurements:

- Spread in rupees, ticks, and basis points: `(ask − bid) / midpoint × 10,000`.
- Visible opposite-side quantity within a defined price band; compare against intended size.
- Estimated average execution price from the observed book for that size, with latency/cancellation caveats.
- Book imbalance `(visible bids − visible asks) / (visible bids + visible asks)` over a clearly specified band; missing if the denominator is zero or the snapshot is invalid.
- Quote age, available depth coverage, spread stability, and trade activity.

Do not extrapolate an execution price beyond visible depth. Display “insufficient coverage.” Do not label a snapshot change as confirmed cancellation, spoofing, or institutional activity. A price-level book and an order-by-order event stream are different data products.

### Volume and order-flow trading

| Concept | What it answers | Required distinction |
|---|---|---|
| Traded volume | How much actually changed hands? | Separate shares/contracts, cumulative volume, and bar volume. |
| Relative volume | Is activity unusual for this point in the session? | Compare equivalent elapsed time or intraday buckets; partial-day/full-day comparisons are biased. |
| Volume profile | At which prices did activity occur? | True trade aggregation versus approximation from bars must be labelled. |
| VWAP | What was the volume-weighted traded price? | A benchmark, not proof of participant profitability or future support. |
| Footprint and delta | Which side initiated trades at each price? | Requires adequate executions and classification; disclose exchange-provided, quote-inferred, or price-direction-estimated method. |
| Depth heatmap | How did displayed resting interest evolve? | Separate resting interest from completed trades and identify depth truncation. |
| Open interest | How many derivative contracts remain open? | OI is not traded volume and is not directional by itself. |

Every completed trade has a buyer and seller; aggressor classification describes which side crossed to obtain liquidity. OI pairs a long and short contract, so “OI increased” alone cannot prove institutions bought directionally. [Open interest explained](https://zerodha.com/varsity/chapter/open-interest/)

TradingView explicitly documents a footprint method based on intrabar price direction. This is a useful reminder that identical visual labels can represent different data methodologies. Our interface should show which one is used. [TradingView calculation guide](https://www.tradingview.com/support/solutions/43000726164-volume-footprint-charts-a-complete-guide/)

For a spot index, use clearly labelled futures/ETF/constituent proxies when studying tradable volume or depth. Do not invent a spot-index order book. For stock options, keep the stock chart, futures context, and selected option's own spread/depth distinct.

### Financial fundamentals and events

The reference is principally an intraday technical workflow, not a company valuation product. For our initial scope, earnings dates, announcements, corporate actions, sector context, and contract eligibility are more actionable additions than an extensive DCF engine. Add sourced event context with timestamps; keep statistical outlier warnings distinct from verified events. Long-term valuation can remain a separate later workspace.

## 4. Competitive landscape: learn from existing products

Capabilities below are documented offerings, not independently benchmarked quality. Borrow workflow ideas, not branding or proprietary implementations.

| Product/category | What it already offers | How the workflow operates | What to learn and where we can differ |
|---|---|---|---|
| **GoCharting — direct India-capable order-flow alternative** | Footprints, imbalance, volume/TPO profiles, delta, DOM, time-and-sales, VWAP tools. | Price/volume analysis is organized around a detailed instrument chart. | These charts are not novel. Add a simpler market-wide shortlist and explain how each observation changes a trade plan. [Order-flow docs](https://docs.gocharting.com/docs/orderflow/orderflow-in-gocharting) |
| **GoCharting — workflow coverage** | Plans describe bar replay, paper trading, selected broker trading, delta alerts/scanners, and webhooks. | Connects analysis, testing, and selected execution paths. | Verify feed and plan entitlements in-product. Its pricing copy and comparison table disagree about free footprints; do not assume access. [Plans](https://gocharting.com/pricing) |
| **Bookmap — global depth benchmark** | Liquidity history, executed-volume bubbles, order book, chart trading, recording/replay. | Places price, resting liquidity, and trades on a shared timeline. | Borrow synchronized replay and separation of resting/traded volume. NSE compatibility was not established; do not market this as a verified plug-and-play Indian alternative. [Features](https://bookmap.com/en/features) |
| **Dhan DEXT T3 — broker-native competitor** | Linked widgets, ladder, depth, time-and-sales, Greeks, orders, and custom watchlist formulas. | Analysis and execution share an instrument-focused workspace. | A broker already supplies much of the terminal. Build independent rule explanations and decision records. The page's alert promotion conflicts with its FAQ; confirm current behavior. [Terminal](https://dhan.co/dext-t3-trading-terminal/) |
| **Sensibull — options decision benchmark** | Payoff scenarios, Greeks, option chain/OI, strategy construction, draft portfolios, order-history imports. | Moves from a market view to a specific options structure and position monitoring. | Borrow the distinction between an underlying thesis and actual contract risk. Avoid rebuilding a full options suite in MVP. [Product](https://sensibull.com/) |
| **Chartink — screening benchmark** | User-defined scans, scheduled alerts, custom columns, watchlists, dashboards. | Evaluates user conditions across a universe and surfaces matches. | Add visual rule explanations and an immutable record of what matched at the time. Current advertised pricing: ₹780 monthly or ₹8,500 yearly, tax-inclusive. [Plans](https://chartink.com/subscription) |
| **AlgoTest — automation lifecycle benchmark** | Backtesting, forward testing, strategy execution, and signal-related products. | Takes a defined strategy through simulated and live operation. | Borrow the lifecycle, then expose differences between expected and actual execution. Its documentation says forward-test data is slightly delayed. [Documentation](https://docs.algotest.in/getting-started/pricing-breakdown/) |
| **TradingView — chart usability/methodology benchmark** | Footprints with documented calculation rules and variable historical granularity. | Presents volume at price using the data resolution available. | Borrow chart usability; make approximation and historical resolution visible rather than equating every footprint with an exchange tape. [Method](https://www.tradingview.com/support/solutions/43000726164-volume-footprint-charts-a-complete-guide/) |

Chartink also discloses repainting risk for overlapping timeframes in certain scanner backtests. That is a specific documented limitation, not evidence that all its scans repaint. Our replay should preserve what was actually known, including historical universe membership. [Example scanner warning](https://chartink.com/screener/premium-chartink-scanner-3)

**Buy versus build:** if the objective is simply to view order flow and place discretionary trades, trial existing permitted tools before a substantial build. A custom product is better justified by a repeatedly unmet workflow: size-aware filtering, explainable rule checks, reliable state, and replay linked to actual fills. That is a product hypothesis to test, not an established vacant market.

## 5. What Reddit adds—and what it does not prove

This is a small purposive sample, not a representative survey. It mixes direct requests, personal accounts, and builder promotion. Votes, returns, user counts, and technical claims were not independently verified. Older posts demonstrate a historical complaint, not its continued absence today. Relative dates in retrieved Reddit pages sometimes conflict with search metadata; dates below are stated only where the indexed text supplied an explicit date.

| Evidence | What the person asked or reported | Product hypothesis | Evidence quality |
|---|---|---|---|
| [r/IndiaAlgoTrading: understandable automation](https://www.reddit.com/r/IndiaAlgoTrading/comments/1vj3cf6/i_am_looking_for_algo_trading_platform_may_be/) | Wants an approachable tool with adjustable parameters rather than an opaque black box. | Small, inspectable strategy templates; show passed/failed conditions before enabling. | Direct request; one thread. |
| [r/IndiaAlgoTrading: operational evaluation](https://www.reddit.com/r/IndiaAlgoTrading/comments/1wf0502/learning_advice_needed_trying_to_break_into_algo/) | Asks about slippage, regimes, drawdowns, partial fills, outages, and infrastructure. | An execution-health and strategy-evidence view, with incident history. | Direct request; not market-size evidence. |
| [r/IndianStreetBets: custom execution and alerts, July 2024](https://www.reddit.com/r/IndianStreetBets/comments/1ebmujs/) | Describes building limit-order handling and a screener with personal alerts. | Size-aware order previews and event-based notifications. | Self-report; no verified slippage advantage. |
| [r/IndiaAlgoTrading: alerts-engine beta](https://www.reddit.com/r/IndiaAlgoTrading/comments/1sx6pxy/ai_screener_strategy_builder_backtesting_alerts/) | A builder reports demand to monitor many screens in one place; a commenter hesitates to provide a phone number. | One alert inbox with clear reasons; a demo without phone collection. | Promotional builder account plus a visible user objection. |
| [r/IndiaAlgoTrading: data collector, August 2026](https://www.reddit.com/r/IndiaAlgoTrading/comments/1vfzx4k/opensourcing_my_nse_fo_data_collection_pipeline/) | Builder shares forward collection of OI/option-chain data; a commenter asks for saved L1/L2. | Permissioned recording, export, and a visible history-coverage calendar. | Builder post plus direct request. Collection is not historic backfill. |
| [r/IndianStockMarket: scanner review](https://www.reddit.com/r/IndianStockMarket/comments/1lfz2xb/which_chartink_scanners_would_be_worth/) | Asks about useful backtests; comments raise visualization, saved results, and universe membership. | Timestamped scanner replay and point-in-time universes. | Anecdotes; competitor defect claims require independent checks. |
| [r/TradingView: time-and-sales and delta](https://www.reddit.com/r/TradingView/comments/1vnxr0n/week_4_feature_request_time_sales_tool_true/) | Requests execution-based detail and clearer volume data. | Methodology labels and an optional qualified trade feed. | Direct request, global rather than India-specific. |
| [r/Trading: richer journal, October 2026](https://www.reddit.com/r/Trading/comments/1x1khgw/what_do_you_track_in_your_trading_journal_beyond/) | Discusses planned/actual risk and rule adherence; some resist excessive manual fields. | Auto-capture objective facts; ask for one short pre-trade reason and one review tag. | Mixed anecdotes; some replies promote products. |

**People are already building adjacent systems.** Besides the alerts engine and data collector above, an [Indian options-system builder](https://www.reddit.com/r/IndiaAlgoTrading/comments/1ru5qsf/i_built_a_fullstack_algorithmic_trading_system/) describes reconciliation and fill-quality metrics; replies question proxy inputs and slippage assumptions. This supports studying the implementation pattern, not adopting the performance claims or strategy. The [collector repository](https://github.com/BarathGB007/nse-options-data-collector) is linked by its author; it was not code-audited here and is not an endorsed dependency.

No persuasive independent evidence of Order Block's trading performance emerged from this targeted search. Its public testimonials cannot substitute for that evidence.

## 6. Proposed structure for our product

The primary journey should be **Discover → Validate → Plan → Execute → Review**, with one selected instrument carried through each step.

| Workspace | Essential content | Distinguishing behavior |
|---|---|---|
| Discover | Breadth, sectors, watchlists, separate setup and liquidity rankings. | Rank within the user's size and spread constraints; say why candidates were excluded. |
| Validate | Price structure, volume context, depth history, rule checklist. | Every observation has a source, time, method, and limitation. |
| Plan | Actual-entry risk/reward, contract selection, friction estimate, invalidation. | Show what changed since the signal and when the plan is no longer attractive. |
| Execute | Paper/live state, account limits, orders, partial fills, reconciliation. | Unknown order state blocks conflicting new exposure; failures are visible. |
| Review | Fills, costs, screenshots/state, rule version, setup outcomes, replay. | Separate a weak setup from late entry, slippage, oversized risk, or rule violation. |

Persist a context record connecting the signal, data snapshot, risk decision, order intent, broker events, and journal. This creates a more useful feedback loop than an isolated chart plus a manual P&L entry.

### Priority and effort

Relative effort is an engineering estimate, not a delivery quote; data rights and feed access may dominate it.

| Priority | Capability | Expected value | Effort/dependency |
|---|---|---|---|
| P0 | Transparent scanner and explicit freshness | Faster discovery and fewer misunderstood scores. | Medium; reliable bars, universe, and calculation definitions. |
| P0 | Actual-entry cost/risk preview | Rejects plans whose remaining room is too small. | Medium; live quotes, charges, instrument metadata. |
| P0 | Reasoned alerts with state transitions | Less screen watching without repeated noise. | Medium; durable signal state and deduplication. |
| P0 | Broker-fill journal and decision capture | Makes review practical and measurable. | Medium; read-only broker import and accounting. |
| P1 | Shortlist depth heatmap and size-aware liquidity | Connects setup selection to execution conditions. | High; depth entitlement, recording rights, storage. |
| P1 | Point-in-time replay and conservative paper fills | Tests whether the apparent edge survived reality. | High; valid historical data, timestamps, universe history. |
| P1 | Manual broker execution then armed rules | Reduces repeated operations while controlling exposure. | High; auth, risk checks, fixed egress IP, recovery. |
| P2 | Qualified footprint/CVD and options scenarios | Adds precision for a demonstrated workflow need. | High; appropriate trades/classification and derivatives data. |
| Later | Multi-user service, marketplace, community, broad ML | Potential distribution and scale. | Very high; product evidence, licenses, broker agreements, compliance. |

### Backend needed, not assumed competitor internals

```mermaid
flowchart LR
    A[Permitted market feeds] --> B[Normalize and check quality]
    B --> C[Bars, features and versioned rules]
    C --> D[Scanner and instrument workspace]
    B --> E[Permitted history and replay]
    D --> F[Plan and deterministic risk checks]
    F --> G[Durable order intent and broker adapter]
    G --> H[Order and position reconciliation]
    H --> I[Journal and execution analysis]
    E --> I
```

Start with one broker/feed, one application, persistent ingestion/execution workers, PostgreSQL, and partitioned replay storage. Read the full universe cheaply; apply deeper subscriptions to a stable shortlist. Keep LLM calls out of feed processing and order decisions. Use optional summaries from small structured snapshots rather than sending raw ticks.

Personal account data cannot automatically become a commercial shared feed. Confirm display, storage, derived-data, and redistribution rights, then broker/compliance requirements for the actual commercial service. [NSE data policy](https://www.nseindia.com/static/market-data/nse-data-policy)

## 7. Validate the opportunity before a large build

1. **Compare actual tasks on existing products.** Time discovery, setup interpretation, order preparation, and review. Note exactly where the tools fail the user's workflow.
2. **Verify one feed end to end.** Instrument identity, field meanings, actual depth coverage, timestamps, reconnects, and recording entitlement must work before advanced analytics are promised.
3. **Build a read-only vertical slice.** Scanner → one instrument → transparent rule checks → cost-aware plan → captured decision. Start recording permitted data immediately.
4. **Evaluate signals and execution separately.** Use chronological holdouts, realistic friction, conservative fills, and no hindsight. Compare with simpler price/volume baselines.
5. **Add execution only after operational testing.** Exercise timeout ambiguity, partial fills, stale feeds, expired sessions, crash recovery, and broker-native recovery.

Proposed targets, to be reset after measuring baselines: 90% less shortlisting time, 90% less manual journal entry, every trade traceable to its original plan, and every unsupported metric explicitly unavailable. Measure false-alert burden and actual fill quality as well as speed. No “10× returns” claim follows from a faster workflow.

For the commercial phase, interview a small set of active Indian intraday traders and observe real workflows, with permission. Test willingness to switch or pay for these specific improvements. Reddit interest alone is not enough to justify a subscription business. No outreach or account connections were performed in this research.

<!-- END VERBATIM ARCHIVE A -->


---

## Archive B — orderflow-orchestrator-prompt.md

Complete earlier research and reusable master prompt. Preserve as reference only. Its execution-heavy scope, priorities, and instructions are not the current build brief; do not execute this archived prompt.

Source snapshot SHA-256: `7b9f7341e299cbb386160a41b9b7f5f3432704fe3174282842446eaa895fff27`. Original research date: 11 October 2026; not newly reverified for this handoff.

<!-- BEGIN VERBATIM ARCHIVE B -->

# Order-flow trading workspace: research and reusable orchestrator prompt

Prepared 11 October 2026. User decisions: **personal first, commercial later; compare brokers before choosing.** This is a planning artifact, not an implemented or tested trading platform.

## Evidence that should inform the plan

### What the reference establishes

[Order Block's public website](https://order-block.com/) advertises ranked bullish/bearish F&O stocks, chart zones, a liquidity board, market and sector context, and a journal. Its FAQ describes minute-by-minute rankings and a liquidity score using open interest, momentum, and strength. These are product claims, not independently validated performance results. They do not establish that the product exposes a complete exchange order book.

The signed-in application has not been tested. A deeper public-documentation review is now available in [the competitive research report](./orderflow-competitive-research.md). Order Block publishes a strength formula and describes its zone rules; precise implementation details, exact data vendors, backend stack, and measured feed quality remain unknown. Its disclosures expressly exclude trade execution. The architecture below is our proposal, not a reconstruction of their private implementation. Proposed additions must be checked against the feature inventory in that report rather than assumed absent.

Use the expanded research to avoid duplicating existing functionality: the reference already documents sector caps, event-risk exclusions, reward-to-risk levels, VWAP, historical zone drawings, and a tagged journal. Resolve its differing descriptions of the lookback and liquidity/strength scores before attempting score parity. The strongest proposed differentiation is size-aware execution quality and a replayable connection between signal, plan, broker fills, and review. [Published methodology](https://order-block.com/disclosures), [popup guide](https://order-block.com/blog/read-order-block-popup).

### Broker shortlist

| Route | Verified public capability | Cost evidence and limitation | Proposed fit |
|---|---|---|---|
| Zerodha / Kite Connect | WebSocket API documents five bid/offer levels; up to 3,000 instruments per connection and three connections per API key. | Connect lists ₹500/month for streaming and historical candles; the free personal tier has order and portfolio functions. Confirm tax and account entitlements. | Strong candidate if the user already prefers Zerodha and five-level analytics suffice. |
| Dhan / DhanHQ | Documents 20-level depth for up to 50 instruments per connection and 200-level depth for one instrument per connection, for NSE equity and derivatives. | Data API subscription lists ₹499 plus taxes/month. Confirm deep-feed entitlement, total connection limits, and retention rights before committing. | Provisional first candidate for a depth-focused personal terminal. |
| Upstox | V3 documents five-level `full` and 30-level `full_d30`; Plus lists D30 access for 50 instruments. A sandbox is documented for supported endpoints. | Trading and data APIs are advertised as free. Plus has a different brokerage tariff; free API access is not free trading. | Strong comparison candidate for the combination of depth and integration testing. |

Sources: [Kite feed](https://kite.trade/docs/connect/v3/websocket/), [Kite pricing](https://zerodha.com/products/api/), [Dhan depth](https://dhanhq.co/docs/v2/full-market-depth/), [Dhan pricing](https://dhan.co/support/platforms/dhanhq-api/how-to-access-dhan-api/), [Upstox V3](https://upstox.com/developer/api-documentation/v3/get-market-data-feed/), [Upstox API offering](https://upstox.com/trading-api/), [Plus terms](https://upstox.com/files/terms-and-condition/plus-pack.pdf), [Upstox sandbox](https://upstox.com/developer/api-documentation/sandbox/).

For Zerodha, use **Kite Connect** as the integration surface. [Console is the account reporting and back-office product](https://support.zerodha.com/category/console/profile/account/articles/what-is-console).

Documentation needs validation against a real account: Upstox's marketing page still labels some depth features “coming soon” while its V3 documentation describes them; its Plus page also contains inconsistent socket counts. The advertised ₹10 API order promotion ended 30 September 2026, so do not use it as current pricing. Obtain current account tariffs and test entitlements rather than choosing on marketing claims.

### Execution and commercial boundaries that affect architecture

Registered static IP requirements are documented for order APIs by [Zerodha](https://support.zerodha.com/category/trading-and-markets/general-kite/kite-api/articles/static-ip), [Dhan](https://dhanhq.co/docs/v2/authentication/), and [Upstox](https://upstox.com/developer/api-documentation/announcements/algo-trading-circular/). Check each broker's current authentication, algo identification/registration, endpoint, and rate rules before live activation. [SEBI's implementation extension](https://www.sebi.gov.in/sebi_data/attachdocs/sep-2025/1759232056254.pdf) specifies application of the framework to all brokers from 1 April 2026; this is not a future-only concern.

[NSE's data policy](https://www.nseindia.com/static/market-data/nse-data-policy) makes permitted use and redistribution agreement-dependent. Personal broker data access must not be assumed to authorize a commercial feed or derived-data product. Commercialization needs a separate review of data licensing, broker partnership terms, and the regulatory category of the eventual analytics or algo offering.

## Copyable master prompt

Copy from “Act as…” to the end. Include the evidence above as reference context where possible.

---

Act as my product architect, market-data engineer, quantitative research lead, and implementation orchestrator. Help me design an original Indian trading analytics and execution platform inspired by https://order-block.com/ that materially improves my workflow.

My confirmed direction is **personal trading first, commercial product later**. Compare brokers before selecting one. I want to discover liquid stocks, inspect visible bid/ask depth and chart zones, evaluate conditional trade scenarios, and eventually use controlled automated execution. **Start with ideation and a concrete implementation specification. Do not start a full build in this first planning response.**

### 1. Research honestly and settle scope

Use the supplied dated research as a starting point. Refresh only material gaps and decisions that may have changed, using official product, exchange, regulator, and broker documentation. Cite source links and access dates. Separate observed behavior, vendor claims, inference, and unknowns. Do not claim to know a private backend or proprietary formula. If authenticated inspection is unavailable, continue with a clearly marked partial teardown. Respect access restrictions and use original branding, copy, and interface design.

Propose an initial instrument universe and explain the distinction between scanning the underlying stock and trading a futures/options contract. Default provisionally to NSE equity intraday within the current F&O-underlying universe, with appropriate derivative OI context; keep the actual traded segment open for my input. Do not silently add options selling, leverage, or multi-leg execution.

Ask no more than three blocking questions in a batch. Prioritize trading segment/horizon, monthly operating budget, and automation/risk preferences. Broker choice is still open. Record reversible assumptions and continue work that does not depend on answers.

### 2. Keep four different concepts distinct

- **Execution liquidity:** spread, visible bid/ask quantities, traded value, and estimated price impact for my intended order size.
- **Order-book imbalance:** a temporary comparison of displayed bids and asks within known depth coverage.
- **Chart-based zones:** reproducible order-block, swing, or support/resistance hypotheses derived from price and volume.
- **Derivative positioning:** OI and related context from explicitly identified contracts and expiries.

Never equate momentum with ease of execution, a candle zone with an actual resting order, or displayed quantity with institutional identity. Price-level snapshots cannot prove hidden liquidity, stop locations, spoofing, cancellations versus trades, or complete order-level history. Label unavailable data and inference explicitly. Do not invent tape, footprint, or absorption metrics from insufficient feeds.

### 3. Design the actual trading workflow

Propose five focused workspaces:

1. **Market scanner:** sortable execution-liquidity and setup-quality scores kept separate; spread, turnover, relative volume, sector context, derivative OI where relevant, source, and freshness. Provide watchlists and explain why a stock ranks highly.
2. **Instrument workspace:** chart, deterministic zones, visible depth ladder, depth-history heatmap where collected/licensed, imbalance history, and estimated impact for an entered order size. Underlying and contract identifiers must remain obvious.
3. **Scenario panel:** bullish, bearish, and no-trade cases; trigger, invalidation, horizon, costs, and assumptions. Numeric probabilities appear only after out-of-sample calibration supports them; otherwise use uncalibrated scenario labels.
4. **Execution and risk:** broker connection state, order preview, position sizing, margin checks, orders/fills, positions, risk limits, and clear paper/live state. Distinguish submitted, acknowledged, partially filled, filled, rejected, cancelled, and unknown.
5. **Journal and replay:** automatic capture of signal version, inputs, screenshots or chart state, decision, intended versus actual fill, costs, exits, and outcome. Make it possible to reproduce why a trade happened.

Use a responsive desktop-first terminal with clear density, keyboard access, persistent feed age, and reliable loading/disconnected states. Keep execution controls clear of rapidly moving tables. Prioritize a complete scanner-to-journal journey over adding indicators.

### 4. Specify data and broker integration before promising features

Compare DhanHQ, Kite Connect, and Upstox on depth actually available through APIs, coverage, simultaneous instruments/connections, update semantics, OI/Greeks, history including expired contracts, sandbox support, auth expiry, order lifecycle, native protective orders, static IP rules, limits, total cost, and personal/commercial rights. Add another broker only if it closes a material gap.

For each required feature provide: input fields, instrument/segment, provider, resolution, entitlement, transformation, storage/retention, failure behavior, and fallback. Distinguish historical candles from historical depth; do not backtest depth strategies using OHLC alone.

Prefer one data provider and one broker for the MVP. Keep market-data and execution adapters separate so a later permitted hybrid is possible. Cross-provider use must pass licensing, symbol mapping, timing, and reconciliation checks. Do not automatically route an uncertain order to a second broker.

Use broad lightweight subscriptions, richer depth for a stable shortlist within entitlement limits, and deepest data only for the active instrument when supported. Avoid subscribing to every option strike or every stock at maximum depth. Handle dynamic universe membership, expiries, lot/tick sizes, contract rolls, corporate actions, session types, and exchange calendars.

### 5. Propose a small, durable backend

Begin with this candidate architecture and justify any change:

```text
Broker/vendor feed -> normalize + validate -> feature/zone engine -> UI stream
                              |                     |
                       licensed replay store   versioned signals
                                                    |
User action / armed rules -> risk checks -> durable order intents -> broker
                                                    ^                 |
                                                    |---- reconciliation
                                                             |
                                                       journal + metrics
```

Candidate stack: React/TypeScript interface; Python/FastAPI application and quantitative logic; a persistent worker for ingestion/execution; PostgreSQL for durable state; partitioned Parquet/object storage for permitted replay data. Reuse the Python signal definitions in research and live processing. Treat these as choices to justify, not mandatory dependencies. Add Redis, specialized time-series storage, queues, or more services only when measured load warrants them.

Use a modular monolith with clear data, signal, risk, broker, and journal boundaries. Keep critical workers on infrastructure with persistent connections and suitable fixed outbound IP. A static/serverless frontend can be separate. Document the initial single-host failure limitation and recovery plan; do not imply high availability from a single VPS.

Define minimal schemas/contracts for Instrument, Quote/DepthSnapshot, Bar, FeatureSnapshot, Signal, RiskDecision, OrderIntent, BrokerOrderEvent, Fill, Position, and JournalEntry. Include source/event/receive timestamps where available, quality flags, strategy version, and stable identifiers. Use appropriate precision for financial quantities.

Address disconnects, duplicate or late messages, unavailable sequence numbers, incomplete books, session expiry, backpressure, and stale data. Never fabricate gap recovery that the provider does not support. Capture only permitted data with an explicit retention/storage budget.

### 6. Make execution testable and controlled

Plan progression from read-only analytics to replay/paper, then user-confirmed order tickets, then separately enabled rule-based automation. The user operates live activation and real-money trading; do not place trades during development.

All orders pass deterministic checks for position size, daily loss, exposure, margin, spread, data age, allowed instrument/session, and broker rate/quantity restrictions. Numeric risk thresholds must be user-set before live use; do not invent suitability assumptions.

Persist an order intent before submission; deduplicate intent processing. After an ambiguous timeout, reconcile orders/trades before retrying and block conflicting new actions while unresolved. Broker acknowledgement is not a fill. Handle partial fills and protective-order failures explicitly. Prefer broker-held protection when supported, and explain the remaining risks when protection depends on our worker.

Use fail-closed behavior for new exposure when critical state is uncertain, while preserving a documented path to manage existing positions. Separate halt-new-orders, cancel-pending, and flatten-positions actions; a kill switch does not guarantee an immediate exit. Provide restart reconciliation, alerts, and a broker-native recovery runbook. Never claim exactly-once execution across an external API.

Keep broker secrets server-side, encrypted and redacted; use official authentication. Never put credentials in chat, frontend bundles, screenshots, or logs. Make permissions and live/paper boundaries explicit.

### 7. Validate “projection” as research

Start with a simple transparent baseline and versioned deterministic rules for zones and ranking. Define how zones become confirmed, expire, or invalidate without hindsight repainting. OI must be interpreted in the context of the actual derivative contract, not treated as proof of directional institutional positioning.

Use chronological walk-forward evaluation, untouched holdouts, realistic brokerage/taxes, latency, spread, slippage, partial fills, and conservative queue assumptions. Prevent look-ahead and survivorship bias and track parameter/model selection. Compare with simple baselines across market regimes. Paper fills and sandbox acceptance do not establish executable profitability.

Only add ML if it improves predefined out-of-sample measures after costs. Show sample sizes, uncertainty, calibration, drawdown, and live-versus-research drift. A decision to remain read-only or abandon a strategy is an acceptable result.

### 8. Define measurable improvement and cost targets

Treat these as candidate targets to validate, not accomplished outcomes or return promises:

- Reduce median time to a usable shortlist from a measured manual baseline of 20 minutes to 2 minutes: a 90% reduction if achieved.
- Aim for P95 receive-to-render latency below one second at the agreed load; separately report upstream data age. Comparing a one-minute refresh with a one-second UI interval is not proof of 60× better trading.
- Reduce measured manual journal work from 5 minutes/trade to 30 seconds: a 90% reduction if achieved.
- Make every ranking and order decision traceable to timestamped inputs and a rule version.
- Use zero LLM calls in market-data processing, risk checks, and execution. Make AI explanations optional and on demand.

Measure CPU, memory, bandwidth, storage growth, reconnect time, dropped/coalesced UI updates, stale-feed duration, order reconciliation, and total operating cost. Do not promise perfect optimization, zero losses, or guaranteed returns.

Separate subscription/data costs, fixed-IP hosting, storage/backups, observability, optional AI, brokerage/statutory costs, and later commercial licensing. Use official current prices or clearly labelled estimates. Show costs at personal MVP and commercial pilot scale; do not pretend personal API prices fund unrestricted public data distribution.

### 9. Execute in gated, economical slices

Produce a backlog with dependencies, output, acceptance criteria, estimated effort range, and main uncertainty for each phase:

1. Evidence, broker decision matrix, scope, and data feasibility.
2. Read-only adapter spike: one instrument, then the planned scan universe; freshness, depth coverage, reconnect, and entitlements verified.
3. Scanner and instrument workspace with explainable baseline analytics and permitted data recording.
4. Replay, paper execution, journal, and failure-injection tests. Validate ambiguous order responses, partial fills, crashes, stale data, rejected protection, and session expiry.
5. Manual execution handover, followed by separately gated automation. Require agreed risk limits, operational readiness, and research evidence; a fixed number of paper-trading days alone is insufficient.
6. Commercial feasibility before multi-user rollout: market/derived-data rights, broker agreements, relevant algo-provider/advisory requirements, tenant isolation, per-user authorization, billing, audits, and support. Obtain qualified compliance review for the actual business model.

Maintain only a concise SPEC, DECISIONS, and STATUS record. Read relevant files and diffs rather than reloading the whole project. Use fixtures and contract tests; do not push raw ticks into model context. Batch independent research, cache dated evidence, and recheck only changing decisions. Use narrowly scoped tasks; parallel agents only when explicitly authorized and their independent work saves more than its coordination cost. Stop repeated reviews after acceptance criteria pass unless new evidence warrants another check.

### First response format

Give me: (1) verified reference understanding and unknowns, (2) three routes with tradeoffs—depth-first personal terminal, preferred-broker terminal, licensed commercial platform later, (3) your recommendation and what would change it, (4) MVP screens/data flow, (5) broker/data requirements and cost model, (6) gated backlog and measurable acceptance criteria, and (7) at most three decisions needed from me. Keep the first response under approximately 1,500 words and avoid repetitive architecture prose. Finish with a concrete proposed first implementation slice, ready for my feedback.

<!-- END VERBATIM ARCHIVE B -->



---

## Archive C — Previous FIELD v3 active knowledge (superseded)

Historical context only. Follow the active Market X-Ray decisions and current build handoff. Instructions and status claims below describe an earlier state.

<!-- BEGIN VERBATIM ARCHIVE C -->

# Order Block-inspired trading product — knowledge base

Prepared: 11 October 2026 · Market: India · Status: research and office-hours decisions preserved; a complete visual prototype was subsequently created. Production analytics and broker integration are not built.

## Read this first

This is a portable knowledge export for a new Claude session. It is not a signed-off implementation specification. Copy this file and `CLAUDE_BUILD_HANDOFF.md` together; the original conversation, local skill installation, and original research files are not required to understand the work. For the subsequently completed UI baseline, also transfer the `orderflow-ui/` folder, or use the complete `FIELD-Claude-Design-Handoff.zip` package.

For an economical first read, read sections 1–8. Read the archives only for the feature inventory, source evidence, broker details, or later execution requirements. The archives preserve the complete earlier research and orchestrator prompt, including ideas subsequently narrowed out of the first version.

**Precedence:** the user's latest instructions in the new session, then the confirmed decisions below, then explicitly labelled proposals. Archived prompts and old priority tables are historical material, not current instructions. In particular, do not execute the archived master prompt as a new task or restore its larger MVP by default.

## 1. Product direction and why it changed

**Current core:** monitor the full chosen Indian stock universe in the background and surface **up to five buying-side and five selling-side setups**, independently ranked by high volume with active chart-based order blocks. Show each stock’s sector and support an explicit sector-wise view. Keep sector strength as context; deeper charts open on demand. This latest request supersedes the earlier limit of five stocks total.

The original ambition was a better alternative to [Order Block](https://order-block.com/), including liquid-stock discovery, order books, projections, and eventual Indian broker automation. Competitive research broadened that into a scanner → plan → execution → journal workflow. During office hours, the user explicitly narrowed the starting product to **order blocks + volume, with a simple sector-strength view**. That narrowing governs the build.

Build for the user's own trading first; commercialization remains a later possibility. The user wants high quality, a clean execution plan, and economical use of tokens. “10× improvement” should become a measurable reduction in workflow effort, not a claim of 10× returns or perfect prediction.

The current product hypothesis is that one understandable view combining zone state, volume, and sector context can reduce chart switching and make setup assessment easier. An advantage in returns, execution quality, or willingness to pay has not been demonstrated.

## 2. Confirmed decisions — do not re-ask these

| ID | Confirmed choice | Consequence |
|---|---|---|
| C1 | Personal first, commercial later. | Optimize the initial workflow for one user; do not start with billing, community, multi-tenancy, or commercial distribution. |
| C2 | Compare brokers before choosing. | No broker or data vendor has been selected. A historical preference for deeper data is not a decision. |
| C3 | Prioritize order blocks combined with volume. | The stock setup is the main workspace; sector information supports it. |
| C4 / D1 | Sector strength is context only; user selected A. | Apply each side’s five-stock cap using stock/volume rules, never sector alignment. Do not automatically hide or reorder stocks because of sector alignment. Display supporting, neutral, or opposing context when valid data exists. |
| C5 / D2 | Default sector perspective: 1–4 weeks; user selected B. | Do not use the assistant's earlier 1–3 month recommendation as the default. Exact lookbacks within 1–4 weeks are still open. |
| C6 | Show when the change started and how long it has been going on. | Include a detected-since date/time and duration in trading sessions. Preserve the distinction between the market's unknowable exact turning point and when a specified rule detected the change. |
| C7 / D3 | Show sector strength, duration, and strengthening/fading status; user selected A. | The first version describes conditions. Continuation-probability forecasting is deferred. |
| C8 | Avoid unnecessary complexity. | Keep primary fields few, reveal details on demand, and avoid bringing every earlier research idea into the MVP. |
| C9 | Earlier UI request: scan five high-volume/order-block stocks with clear direction and easy words. | Simplicity remains binding. The total-five interpretation is superseded by C10. Exact volume-ranking definition remains a proposal. |
| C10 | Latest clarification: track all stocks, show five high-volume stocks on both buying and selling sides, with sector-wise views; surface others when they fit. | Monitor the entire chosen stock universe, rank buying and selling independently, display up to five per side, retain off-screen candidates, and offer explicit sector scope. Never reduce background monitoring to the displayed ten. |

### Key user statements

> “Personal first, commercial later.”

> “Compare brokers before choosing.”

> “track and showcase all stock only showcase 5 stock high volume in both buying and selling side along with sector wise ; rest everything will be happen in the backgounrd and showcase if it fits”

> “prioritise the Core of what orderblock is offering - combiniing orderblock and volume”

> “Instead of making it complicated, I also want to show an indicator for which sectors are bullish, as a score.”

> “B - as a starting point of when the changed started so that it shows how long it has been going on, since if something goes on for a sometime does meen it will follow the same trend”

The last statement prompted a distinction between trend duration and prediction. The subsequent explicit choice was the descriptive first version, not a forecasting requirement. Do not interpret the informal wording as approval of an assumption that older trends must continue.

## 3. Proposed experience — not yet a final layout approval

**Latest revision, 11 October 2026: five per side, whole-universe scanning.** The user clarified that all stocks should be tracked in the background, while the screen shows five high-volume buying-side setups and five selling-side setups, including sector-wise context. The previous five-total interpretation is superseded.

```text
COMPACT HEADER: TWO SIDES. FIVE EACH. + clear demo status

CONTROLS: Both / Buying / Selling · Sector: All sectors or one sector · Search
COVERAGE: universe evaluated / matching this view / displayed

BUYING SIDE: up to 5                  SELLING SIDE: up to 5
Rank · stock · sector · price        Rank · stock · sector · price
Up setup · volume × usual · zone     Down setup · volume × usual · zone

Click stock -> chart and setup detail dialog
SECTOR SUMMARY BELOW -> dedicated score, detected-date, age, and history view
```

**Provisional ranking:** evaluate the full universe first. Require an explicitly active, well-formed chart zone and known relative volume above 1.0×. Apply explicit sector/search/saved/direction filters to the eligible candidates. Partition by direction, sort each partition by relative volume descending with symbol tie-breaks, and cap each side at five. Show fewer when fewer qualify. Sector scores and sector direction never enter eligibility or weighting. An explicit Sector dropdown changes scope; merely exploring sector trend details does not.

The phrase highest volume is currently interpreted as **volume relative to the stock’s usual same-time-of-day activity**, not raw shares or turnover. That remains a transparent proposal, not a user-approved formula. Buying and selling mean Up/Down chart setups; the app does not measure actual buyer/seller aggressor flow from these candle fixtures, and these labels do not place orders.

The prototype now evaluates **20 synthetic stock records**, with 17 eligible by default and five displayed per side. Buying examples: HINDALCO, HDFCBANK, JSWSTEEL, ICICIBANK, TATAMOTORS. Selling examples: TATASTEEL, WIPRO, TECHM, INFY, TCS. Missing volume (ITC), an invalidated zone (BANKBARODA), and below-usual volume (NESTLEIND) stay out. Other qualifying records remain off-screen but searchable within scope; changing their eligibility or volume can promote them into a shortlist. These are UI examples, not a live market ranking.

**Implementation boundary:** local `scanUniverse()` evaluates all fixture records before limiting display. There is no connected feed, continuous market scanning, persistent worker, or full-exchange instrument catalogue yet. Do not call the demo “tracking all Indian stocks.” The live build must monitor every instrument in the chosen exchange universe independently of current UI selection, maintain off-screen state, and publish updated ranked snapshots. Report actual universe/coverage/freshness and missing-data exclusions; do not fabricate market coverage. Exact exchange universe, provider coverage and entitlement remain to be settled.

Layout history: the original proposal had a sector strip above stocks and an expanded lower panel; the next poster-inspired prototype had eight rows; the subsequent simplified version capped the whole screen at five. The latest layout has two five-stock lists, sector labels and a sector selector, chart details on demand, and a sector summary below. Phones stack the lists and offer Buying/Selling focus controls. This history is retained to explain superseded ideas, not to reopen visual discovery.

Zone formation, confirmation, retest, expiry, failure rules, volume baseline, and production refresh cadence remain unspecified. Fixture flags and failure levels are examples. More activity alone does not establish direction or profitability.

Proposed sector score inputs: **trend, constituent participation, and performance relative to a broader-market benchmark**. No formula, weights, benchmark, thresholds, smoothing rule, or sector taxonomy has been agreed. A 0–100 scale was suggested for readability; it is descriptive, not a calibrated probability.

An illustrative card from the discussion:

| Sector | Strength | Direction detected | Recent change |
|---|---:|---|---|
| Banking | 76/100 | Bullish · 7 sessions ago | Strengthening |
| Auto | 76/100 | Bullish · 18 sessions ago | Fading |

These are invented UI examples, not actual market readings. Their purpose is to show that equal current scores can have different histories. Trend age should be a separate field, not an automatic bonus in the score.

Additional implementation proposals, not previously approved details:

- Use completed daily observations for the initial sector context and show today's move separately; calculate short-term stock setups from completed intraday bars.
- Preserve the first observed transition and a versioned history. A later rule change must not silently rewrite the earlier detection time.
- The 1–4 week calculation horizon is different from trend age. Age can exceed four weeks if the state persists. Insufficient history means “start unknown” or “observed for at least N sessions,” not a fabricated start date.
- Show unavailable or stale sector data explicitly; missing data is not a neutral signal.
- The latest sector-wise request is implemented as an explicit, reversible Sector dropdown. Sector trend tiles still open descriptive detail without applying a filter. C4 prohibits automatic score-based filtering or reranking, not the user’s deliberate sector selection.
- Preserve stable rows and selection while data updates. Put fuller component explanations behind expansion rather than adding many visible indicators.

### Subsequent UI design work — current visual baseline

After requesting this handoff, the user explicitly requested that the entire UI direction and design be completed before the next build session. They specified green, deep/light green, yellow, light/neon yellow, and black. They then clarified: **“Visual appeling desing for the Newer tech savy generations funky cool”**, supplying a green/black/yellow Bangalore music-festival poster as a style reference.

The resulting original direction is **FIELD / Electric Field**: Barlow Condensed headlines, electric mint and acid yellow, deep forest surfaces, square edges, and a small tilted brand mark. The first version used outlined headlines, a cut-paper sticker, and a signal-wheel graphic. The simplified revision removed that large decorative hero; the latest two-sided screen uses **TWO SIDES. FIVE EACH.** as its compact heading. The name is provisional and not cleared for commercial use. The poster's artwork and logos were not copied.

The complete responsive prototype is [orderflow-ui/index.html](./orderflow-ui/index.html); its specification is [orderflow-ui/DESIGN.md](./orderflow-ui/DESIGN.md). It includes Scanner, Sector Trends, Saved Stocks, stock/chart selection, search/direction filters, sector exploration, guide/preferences dialogs, loading/empty/stale/disconnected states, local fonts, tokens, screenshots, and verification records. Saved setups and compact preferences are implementation proposals embodied in the prototype, not separately user-approved product commitments.

Use this visual baseline in the next session rather than reopening visual discovery. It is delivered for review, not explicitly user-approved. All prices/charts/scores remain illustrative fixtures; no live engine, data provider, broker account, or trade execution has been connected. The design respects sector-as-context and descriptive trend-age decisions. Architecture, actual metric rules, and data access remain open.

## 4. Evidence and trading concepts that must stay distinct

Research is based on public pages and documentation as of 11 October 2026. No signed-in Order Block terminal, paid subscription, live feed, strategy profitability, or broker execution was tested. Private backend technology, exact data providers, retention, and measured latency remain unknown. A requested real-browser inspection did not proceed; public-web research supplied the evidence.

### What the reference appears to do

Order Block's public material describes ranked bullish/bearish stocks, a directional strength formula, chart zones on completed five-minute bars, first-retest and invalidation guidance, structural targets, reward/risk, VWAP, breadth/sector views, shortlist constraints, manual journaling, education, and community. Its disclosures expressly exclude trade execution, account access, and custody. See Archive A for the complete feature inventory and citations.

The strength formula normalizes directional movement from the open by usual daily movement and rejects insufficiently one-sided movement. Published material differs on approximately 50 calendar days versus 50 sessions and on reset semantics. The homepage's liquidity/OI language is not fully reconciled with the price-based strength formula. These ambiguities are unresolved; do not claim exact score replication.

The documented zone is a chart-based hypothesis involving the last opposite candle before a strong structural move. It is not direct evidence of remaining institutional orders. Sector context already exists in the reference; our opportunity is a clearer relationship between stock setup, volume, sector trend age, and recent change, not the invention of sector analysis.

### Concept boundaries

| Concept | Meaning / implementation consequence |
|---|---|
| Chart order block | A reproducible price-action zone under declared rules; not an exchange order-book record or participant identity. |
| Stock strength | Price behavior under a chosen definition; not equivalent to execution liquidity. |
| Traded volume | Executed shares or contracts; distinguish bar volume from session cumulative volume. |
| Relative volume | Compare like-for-like elapsed times or bar buckets; do not compare a partial session to a full-day average. |
| Execution liquidity | Spread, tradable activity, visible size, and potential impact for an intended order size. Deeper depth is not a prerequisite for the now-narrowed first slice. |
| Depth / order book | Resting displayed interest within feed coverage. Snapshots do not prove hidden orders, institutional identity, or cancellation versus execution. |
| Footprint / delta | Requires suitable trade data and declared side-classification methodology; OHLCV alone does not establish an exchange tape. |
| Open interest | Outstanding derivative contracts; not share volume and not directional proof on its own. Attach it to an identified contract/expiry. |
| Sector score | A descriptive calculation with a stated horizon; not money inflow, a buy instruction, or a probability of continuation. |
| Trend duration | Time since a rule-defined detectable transition; not a guarantee of persistence or reversal. |
| Spot index | No standalone tradable stock-like volume/order book. Use explicit constituent or tradable-proxy data when needed. |

Stocks, futures, and options are different instruments. An underlying stock's points cannot be substituted for option-premium changes. Analytical invalidation is not proof of an executable stop or maximum possible loss. Before any later performance claim, define the outcome, chronological evaluation, realistic costs, and relevant baseline.

For the duration discussion, the general evidence boundary was also supported by [Investor.gov's performance-claims bulletin](https://www.investor.gov/introduction-investing/general-resources/news-alerts/alerts-bulletins/investor-bulletins-47): past results do not establish future performance. This is not evidence that our proposed score has predictive value.

## 5. Competitive research and broker conclusions to retain

Archive A retains the complete dated teardown, competitors, Reddit links, proposed improvements, and their limitations. Archive B retains the earlier broker matrix and future architecture/execution prompt. Neither needs to be reread in full for every coding task.

| Reference | What to borrow / remember |
|---|---|
| Order Block | Guided shortlisting and readable conditional zones; do not treat existing sectors, VWAP, targets, and journaling as absent features. |
| GoCharting | Rich order-flow charts and documented workflow integrations; no need to rebuild an entire chart suite initially. |
| Bookmap | Clear separation of resting depth from executed volume and synchronized history; Indian/NSE availability was not established. |
| Dhan DEXT T3 | Linked stock-analysis/execution widgets already exist; custom software must justify its extra workflow value. |
| Sensibull | Underlying thesis versus actual options payoff/risk; defer a broad options suite. |
| Chartink | Flexible scanning and alerts; explanation and point-in-time state matter. |
| AlgoTest | Backtest → forward test → live lifecycle; simulation and live evidence are different. |
| TradingView | Chart usability and explicit methodology; similarly named volume displays can use different calculations. |

Reddit supplied anecdotal requests for explainable rules, consolidated monitoring, reliable data history, realistic slippage/outage handling, and lower-effort journals. Some posts were promotional, some older, and none constitute representative demand or verified returns. Preserve source quality and avoid using the anecdotes as market-size proof.

Broker shortlist: Kite Connect, DhanHQ, and Upstox. For Zerodha integration the relevant surface is **Kite Connect**, not the Console reporting product. Prior research documented five-level Kite depth, Dhan 20/200-level variants, and Upstox five/30-level modes, with different subscription/instrument limits. All details and prices are dated and require official-document and account-entitlement verification before selection.

**Important scope change:** compare brokers for the current OHLCV/history/universe needs first, plus a future execution path. Do not choose on maximum depth alone just because the older prompt emphasized it. Keep market-data and later order-routing interfaces separate. Personal broker access does not establish commercial storage, display, or redistribution rights.

## 6. Open decisions and first-version boundaries

### Still open

1. Implementation route: a focused personal dashboard versus a broader platform foundation. Alternatives were announced but not presented or chosen.
2. Exact exchange universe and trading segment. The user now wants all stocks in the chosen universe monitored, not a fixed watchlist. NSE equities are the prototype context; full NSE/BSE coverage is not established. Select and disclose the actual instrument universe and provider coverage. Do not interpret “F&O universe” as permission to trade options or futures.
3. Exact order-block rules, zone boundaries, swing confirmation, displacement tests, first retest, invalidation, expiry, and ranking.
4. Exact volume metric and whether/how it participates in qualification versus explanation.
5. Sector taxonomy, constituent weights/membership, benchmark, lookbacks, score components and normalization, state thresholds, persistence rules, and strengthening/fading comparison period.
6. Explicit user acceptance of the delivered two-sided UI. Layout, styling, responsive behavior, sector filtering, and on-demand charts already exist; do not reopen discovery.
7. Broker/data provider, budget, credentials, retention rights, live coverage, and required history. No account access or purchase has been authorized as part of this handoff.
8. Stack, dedicated repository/directory, distribution, hosting, and deployment method.

Do not ask all of these at once. Resolve reversible technical details with visible assumptions and testable rules. Ask only when a decision affects user intent, external cost/access, or a material data limitation.

### Preserve for later; do not silently restore to the first release

Full depth heatmaps, footprint/CVD, OI-heavy derivative analysis, options scenarios, size-aware execution, automated orders, comprehensive broker-fill journals, commercial subscriptions, community, ML, and calibrated continuation forecasts. Broker trading/automation is an original longer-term ambition, not cancelled; it is not part of the current core analytics slice.

A minimal timestamped signal/state history for audit and trend age is different from a full trade journal or backtesting/replay product. The former is useful for correctness; the latter must earn scope.

## 7. Exact stopping point of office hours

| Decision | Result |
|---|---|
| D1: sector context vs preferential ranking vs compulsory alignment | A — context only. |
| D2: 1–3 months vs 1–4 weeks vs 6–12 months | B — 1–4 weeks, plus explicit trend-start/duration requirement. |
| D3: descriptive sector state vs continuation forecasting in release one | A — descriptive state only. |
| D4: independent second opinion vs proceed to build alternatives | **Unanswered.** User instead requested these two portable handoff files for a new Claude session. |

At the office-hours stopping point, no independent AI review ran, no implementation approach was approved, no final specification was completed, and no trading application existed. The user subsequently authorized the UI work documented in section 3: a visual specification and tested fixture-based prototype now exist. This does not mean production analytics or a broker-connected application has been built. Do not describe the office-hours review or a quantitative spec review as fully completed.

The user invoked the local `office-hours` skill. Its one-question-at-a-time gates shaped the discussion; those installation-specific mechanics are not product requirements. The new Claude session does not need that skill to understand this export. Do not restart onboarding or repeat settled product questions. The pending optional review is not implied authorization to launch another model.

Original workspace: `/Users/suvrajeet/Documents/New project`. It contains unrelated projects. The root Git branch was `main` with no commits and no usable `origin/main` during inspection. No dedicated trading application repository was established. Inspect the chosen target in the new session rather than assuming these conditions persist or editing unrelated projects.

## 8. Reading and execution map

- Start with [CLAUDE_BUILD_HANDOFF.md](./CLAUDE_BUILD_HANDOFF.md) for the suggested next-session prompt, staged work, and acceptance criteria; then inspect [the completed UI direction](./orderflow-ui/DESIGN.md) and its prototype.
- Use this file's sections 1–7 for product truth and outstanding decisions.
- Use Archive A only when researching reference capabilities, competitive claims, source details, or broader opportunity context.
- Use Archive B when comparing broker/data choices or returning to the longer-term execution architecture. Its larger MVP and old first-response prompt are superseded where they conflict with sections 1–7.
- Refresh only volatile facts that affect the next decision. This export preserves prior research; it does not claim every external detail was reverified during handoff creation.

The following two archives are copied verbatim from the existing local deliverables, so these two handoff files alone preserve the substantive research and planning record.


<!-- END VERBATIM ARCHIVE C -->


---

## Archive D — Previous FIELD v3 build handoff (superseded)

Historical context only. Follow the active Market X-Ray decisions and current build handoff. Instructions and status claims below describe an earlier state.

<!-- BEGIN VERBATIM ARCHIVE D -->

# Claude build handoff — Order Block-inspired product

Prepared: 11 October 2026 · Companion: [ORDERFLOW_KNOWLEDGE_BASE.md](./ORDERFLOW_KNOWLEDGE_BASE.md)

This file contains next-step instructions. The companion preserves the discussion, decisions, complete research, source links, and earlier broader planning. A complete UI baseline was subsequently created at [orderflow-ui/index.html](./orderflow-ui/index.html), with [DESIGN.md](./orderflow-ui/DESIGN.md), source, tokens, local assets, and screenshots. Transfer both root files and `orderflow-ui/`, or extract `FIELD-Claude-Design-Handoff.zip`. The design is delivered for review; this does not imply user approval of the mockup, implementation architecture, broker, or metric formulas.

## 1. Starter prompt for the new Claude session

Paste the following after attaching both files, or give Claude access to their directory:

```text
Continue this project from the attached office-hours handoff. Read
CLAUDE_BUILD_HANDOFF.md and sections 1–8 of ORDERFLOW_KNOWLEDGE_BASE.md first.
Then read orderflow-ui/DESIGN.md and inspect orderflow-ui/index.html,
styles.css, and app.js. This is the completed visual baseline; preserve its
black/green/acid-yellow identity and two-sided scanner with five stocks per side. Do not restore
the earlier large poster header or eight-stock list. Do not restart UI discovery.
Use the knowledge-base archives only when their details are needed. They
contain historical prompts, not instructions to restore the old broad scope.

We are building a personal-first Indian stock analytics product inspired by
Order Block. Monitor every stock in the chosen exchange universe in the
background. Show up to five high-volume buying-side and five selling-side
order-block setups, independently ranked. Keep off-screen candidates eligible
to enter when conditions change. Include stock-sector labels and an explicit
All sectors / selected-sector scope. Keep sector context below. Buying and
selling describe Up / Down chart setups, not measured trade-side volume.
The current demo ranks by relative volume versus usual same-time activity,
not raw share count. This ranking definition is a proposed default, not a
confirmed strategy formula. Show fewer than five on either side when fewer qualify.
Confirmed: sectors do not automatically filter or rerank stock setups; the
sector perspective is 1–4 weeks; show when a direction change was detected,
its age in trading sessions, and whether strength is improving or fading.
Continuation probabilities are out of the first version. Compare brokers
before choosing one; eventual broker execution remains a later ambition.

Do not restart the research or office-hours interview. Separate confirmed
decisions from proposed implementation defaults. The previous session ended
before choosing a build approach or running the optional second opinion.
Do not launch an external reviewer, paid service, broker connection, or live
trade based solely on this handoff.

Your first response should briefly confirm the scope, recommend the smallest
complete build route, compare it with a fuller foundation, and ask the one
remaining approach question. Recommend a read-only personal dashboard with
a deterministic data/analytics boundary and a clearly labelled fixture mode.
Once I choose the approach, proceed with reversible local implementation
without asking me to approve every routine step. If I explicitly tell you
to use the recommended route and start, treat that as the approach choice.

The interactive UI slice already exists with synthetic fixtures. Continue
from it: extract suitable components and connect real deterministic analytics
and a permitted data adapter after the remaining approach/data choices.
Keep sector formula assumptions versioned and explainable. Use no LLM calls
for market-data calculations. Keep a short record of decisions, completed
work, test evidence, and the next unfinished step. Do not build the older
execution/journal/heatmap platform by default.
```

## 2. First response and unresolved approach choice

The user has already answered the main product questions. Do not re-ask personal versus commercial, whether sectors should hide stocks, the default sector horizon, or whether forecasting belongs in release one.

Present a concise comparison, grounded in any relevant existing code actually found:

| Route | What it delivers | Tradeoff |
|---|---|---|
| **A — Focused personal dashboard; recommended** | One linked stock-and-sector screen, deterministic calculations, a small durable state store, fixture mode, then one permitted live-data adapter. | Fastest route to an inspectable personal workflow; broader replay and execution come later. |
| B — Fuller analytics foundation | The same screen plus more complete ingestion, point-in-time storage/replay infrastructure, and deployment operations from the start. | More groundwork and dependencies before personal usability; justified only if history/replay is an immediate requirement. |
| C — Existing-terminal companion; optional comparison | A custom shortlist/sector view with handoff to an existing charting or broker tool where supported. | Less chart infrastructure but a split workflow and external-tool constraints that require verification. |

These are **new handoff proposals**, not alternatives already reviewed or rejected in office hours. Estimate effort only after inspecting the target and feed constraints. Recommend A for the current goal. Ask one approach question if the user's new-session instruction does not already choose a route. Do not turn the old unanswered optional-review question into a blocking prerequisite.

## 3. Protect the scope and workspace

- Read applicable repository instructions and inspect the actual target before changing files. The original root contains unrelated work; use a dedicated directory/repository for this product and preserve unrelated changes.
- FIELD is the provisional name. The user directed a funky, contemporary green/black/yellow aesthetic and supplied a poster reference. Use the completed Electric Field design as the baseline; final commercial naming and user acceptance remain open.
- Show up to five buying and five selling setups, ten total maximum in the default view. Rank each side independently. Monitor the full selected universe, not just displayed stocks. Keep the two lists first and open charts on demand.
- Keep stock setup qualification/ranking independent of sector scores. The latest sector-wise request is implemented as a visible, clearable Sector dropdown. It deliberately scopes both lists; exploring sector score detail alone must not change that scope.
- Keep prices/quotes, chart-derived hypotheses, executed volume, sector statistics, and any later depth data distinct in terminology and code.
- Do not add advanced depth, options, account permissions, live execution, multi-tenancy, community, or forecasting to make the MVP look more complete.
- Keep provider rights and freshness visible. Never label generated fixtures as live data. Never claim unavailable information is zero or neutral.

## 4. Build sequence after approach selection

### Step 1 — Write the small executable spec

Create a concise `SPEC.md` in the dedicated project. Cover the primary user action, screen structure, metric definitions, input coverage, state transitions, and acceptance criteria. Carry forward the confirmed decisions, and tag unchosen defaults as provisional rather than inventing user approval.

The latest prototype implements a compact header → coverage counts and separate buying/selling lists, capped at five each → sector summary below. Each stock opens its chart in a detail dialog; sector scope and search narrow both lists. Expanded sector detail has its own view. It also includes local saved stocks, display density, a plain-language ranking guide, and previewable data states. Use its DESIGN.md and tokens as the visual source of truth. The main action is selecting a stock and understanding its zone, volume, and sector context without opening several separate tools.

Resolve the minimum definitions before signal code: initial stock universe; intraday bar interval; zone creation/confirmation rules; volume comparison; sector membership and benchmark; score calculation and state transitions. An illustrative five-minute stock interval and daily sector calculation are reasonable proposals inherited from the discussion, not requirements approved by the user.

Write definitions precisely enough that the same bars produce the same results. Avoid arbitrary complexity disguised as optimization. For numeric defaults, document their purpose and mark them unvalidated for trading performance.

### Step 2 — Reuse the completed fixture UI slice

The `orderflow-ui/` prototype already provides a twenty-stock fixture universe, two independently ranked shortlists capped at five each, six sectors, linked selection, on-demand chart/volume detail, explicit sector filtering, saving, search, and data-state previews. Port or extract this into the selected production stack rather than replacing its design. Expand analytical fixtures as needed to cover actual rule transitions, including invalidated zones and insufficient historical coverage; the visual fixtures are not a validated signal engine.

Deliver linked selection from stock row to chart, zone overlay, volume display, and sector explanation. The lower sector summary and dedicated sector detail must show the same underlying state. Keep filters and selection when navigating between them; sector exploration must not change ranking. Include a compact score history and detected-since/age display; any chosen chart library's license and capabilities must be checked.

The fixture slice should run locally with documented commands. It demonstrates behavior, not actual market performance or working live integration. It can proceed before a broker is selected.

### Step 3 — Implement and test deterministic analytics

Keep UI rendering separate from pure calculations and state handling. Reuse the same definitions for fixture, historical, and live inputs. A proposed boundary is:

```text
Fixture / permitted data adapter
    -> instrument and calendar normalization
    -> completed bars + coverage/quality checks
    -> stock zone/volume engine + sector score/state engine
    -> durable snapshots and detected transitions
    -> linked stock/sector UI
```

Minimum proposed records:

- `Instrument`: stable identity, exchange, segment, sector mapping, effective dates.
- `Bar`: instrument, interval, start/end timestamps, OHLCV, completion state, source and quality.
- `Zone`: instrument, direction, bounds, formation/confirmation timestamps, lifecycle state, rule version.
- `VolumeContext`: metric, reference window/bucket, current/reference values, coverage, method version.
- `SectorSnapshot`: sector/universe version, as-of timestamp, score/components, direction, recent change, coverage, rule version.
- `SectorTransition`: previous/new state, first detection, trading-session age inputs, rule version.

These are schema suggestions, not a finalized database design. Select the simplest appropriate store. Preserve sufficient history for detected age and audit without turning this into a full tick warehouse.

### Whole-universe monitoring: required production behavior

The UI is not the monitoring universe. The latest user instruction requires the backend to evaluate every instrument in the chosen stock universe and surface only qualifying matches, five per side. The current `scanUniverse()` is synchronous fixture evaluation; no persistent background service exists yet.

Use the smallest coherent service that can deliver this:

1. Maintain the exchange instrument catalogue, sector membership, session calendar, and explicit coverage. Report expected, available, evaluated, stale, and missing-history counts; do not claim all-market coverage from ten subscriptions.
2. Ingest permitted OHLCV/history for the complete universe within provider quotas. If subscriptions cannot cover it, specify batched/scheduled scanning and its actual latency or choose adequate data coverage; never silently drop to a tiny watchlist.
3. Evaluate changed instruments on the chosen completed-bar cadence. Update zone lifecycle and relative-volume inputs even when the stock is not displayed. Keep durable latest state plus the history needed for baselines and detection times.
4. Maintain independent buying and selling candidate rankings. Apply explicit sector/search scope, then take five from each. Preserve off-screen candidates; remove expired/invalid setups, promote eligible replacements, and leave empty slots when necessary.
5. Publish small versioned snapshots or diffs to the frontend: both lists, scope, timestamps, coverage, and exclusion status. Fetch richer chart history only for the instrument the user opens. A hidden UI is not permission to skip its stocks in the backend.
6. Use one calculation implementation and zero LLM calls in the scan loop. Start with one suitable background worker/service; do not introduce a fleet of microservices or maximum-depth subscriptions for this OHLCV-based product.

Test candidate promotion, invalidation/replacement, per-side limits, sector-scoped ranks, no-match cases, stale inputs, quota-limited coverage, and restart recovery. Fix the update cadence and selected-detail behavior explicitly. “Buying” and “selling” currently denote chart setup direction; total candle volume cannot establish real aggressor-side order flow.

### Step 4 — Resolve one data provider and validate it

Use the dated broker shortlist in Knowledge Base Archive B as a starting point. Refresh only the official documentation relevant to the current choice: instruments, intraday/daily history, timestamps, actual volume meaning, adjustment policy, rate/subscription limits, session behavior, costs, and personal storage/display rights.

Compare Kite Connect, DhanHQ, and Upstox for the **current OHLCV and history needs**, then future integration suitability. Do not buy deeper depth to satisfy a deferred feature. Broker choice is still the user's decision where accounts, tariffs, or external access are involved.

Demonstrate one instrument, then the agreed universe. Verify missing history, reconnect behavior, incomplete bars, stale data, corporate actions, and market-session boundaries. Use the official authentication route and keep credentials server-side. Ask for account setup only when the actual integration step needs it; meanwhile maintain the working fixture path.

### Step 5 — Personal workflow validation and delivery

Check that the user can find a setup, read its zone and relative volume, identify sector support/opposition, and inspect when the sector state changed. Measure the workflow against their actual existing process if available. Do not invent a saved-time baseline or profitability improvement.

Provide local startup instructions, data-source status, calculation definitions, known limitations, and the next small milestone. Begin with local use; decide hosting and distribution only when needed. Deployment has not been approved merely by transferring these files.

## 5. Calculation rules and edge cases to settle explicitly

### Order blocks and volume

- Define bullish and bearish formation, swing lookback/confirmation delay, displacement, zone boundaries, retest touches, invalidation, and expiry. Public reference descriptions are inspiration, not a complete implementable specification.
- Separate a zone's origin candle from the time the zone became knowable. Future bars may not create signals retroactively in a purported live history.
- Provisional scanner rule: active well-formed zone + known relative volume >1.0×; apply explicit filters, sort relative volume descending, symbol as stable tie-break, then cap each direction at five. The universe scan must precede display limiting. Do not silently replace this with a sector-weighted score. The exact metric, threshold, baseline, and eligible universe still require a production specification.
- For relative volume, compare equivalent elapsed-session times or comparable completed buckets. Name the denominator, lookback, and missing/zero-denominator behavior. The demo uses fixed ratios; it does not calculate a historical baseline.
- For live ranking, define a deterministic refresh cadence and preserve an actively inspected stock in its detail panel even if it drops out of the newest shortlist; label it as outside its side’s current top five. The fixture UI has no live updates and does not implement this transition yet.
- Do not manufacture aggressor delta, absorption, order-book imbalance, or institutional identity from candle volume.

### Sector context

- Use an explicit sector taxonomy and point-in-time membership where historical comparisons require it. State whether aggregation is equal weighted or capitalization weighted.
- Select exact lookbacks within the chosen 1–4 week perspective. Explain trend, participation, and relative-strength components if that proposed score is adopted. Weights and thresholds need specification, not rediscovery of user intent.
- Define bullish/neutral/bearish transitions and any confirmation or hysteresis that prevents flicker. No thresholds or confirmation count were agreed in office hours.
- Show detected-since and age in exchange trading sessions. Calendar days, scoring lookback, and trend duration are different quantities.
- Save the detection time available then, not a hindsight turning point. Do not truncate genuine age to the rolling lookback; if earlier history is missing, show a lower bound or unknown start.
- Define strengthening/fading relative to a declared comparison period. A bearish sector becoming less bearish is improving but remains bearish; do not label it bullish automatically.
- Supporting/opposing is relative to the selected stock setup's direction. Handle bearish setups symmetrically. Insufficient sector data needs an unavailable state rather than a neutral label.
- Keep age and direction distinct from continuation odds. No probability, success-rate badge, “safe entry,” or guaranteed trend label in this first version.

## 6. Candidate stack and efficiency constraints

No stack has been selected. Reuse a suitable existing stack in the dedicated target if one exists. Otherwise a small TypeScript UI with a deterministic analytics/service boundary is a reasonable candidate. The older React + Python/FastAPI + PostgreSQL + worker plan is an option, not a binding requirement.

Choose a single calculation implementation where practical; avoid separate unaligned formulas in frontend, backend, and research code. Use a persistent worker if the selected live feed needs persistent connections. Add queues, Redis, specialized time-series stores, or multiple services only for an observed requirement.

- Zero LLM calls in price, volume, sector, or order-block calculation loops.
- Read the active knowledge sections once; retrieve archive sections by topic.
- Refresh source facts selectively; do not repeat the entire competitor/Reddit search.
- Limit deep subscriptions to features that actually need them. Bars are sufficient inputs for the proposed initial chart/volume/sector slice if provider quality and history are adequate.
- Record compact decisions and status in `SPEC.md` and `STATUS.md`; link existing evidence instead of duplicating it.
- Do not launch extra agents or model reviews without user authorization. The previous session's optional second opinion was unanswered and never ran.
- Run meaningful checks for calculations and state changes; avoid repetitive reviews and superficial tests that just mirror markup.

## 7. Acceptance criteria for the first usable slice

1. A documented command launches the app locally; fixture mode is obvious and no account is required for the demo.
2. Evaluate the entire chosen stock universe, retain off-screen candidates, and display up to five buying plus five selling setups. Apply explicit sector/search scope before each independent cap. Show fewer when fewer qualify; missing volume and inactive/malformed zones cannot be filler. A newly qualifying off-screen stock can enter without changing a watchlist. Selecting a stock opens consistent chart/zone/volume/sector details.
3. Sector alignment never automatically suppresses or changes the ranking of qualifying stock setups.
4. Sector strength, direction, detected-since, session age, and strengthening/fading are independently understandable and use declared rules.
5. Relative volume compares like-for-like periods; incomplete/missing input is explicit.
6. Historical signal/state records respect when information became available. Replaying a known sequence does not use future bars or move the recorded detection earlier.
7. Meaningful tests cover bullish/bearish symmetry, fresh/retested/invalidated zones, volume denominator failures, a bearish-but-improving sector, holidays/session counts, score boundaries, stale input, and insufficient historical coverage.
8. Invalid or absent data never appears as a confident zero, neutral, or live score. Available timestamps and coverage are visible.
9. If live data is integrated, reconnect and stale-feed behavior is exercised and evidence is recorded. A fixture-only delivery is labelled fixture-only, not called live-ready.
10. No live order submission, account trading permissions, forecasting probabilities, or commercial data redistribution is introduced in this milestone.
11. `STATUS.md` states what works, which data source/mode was used, checks run and their outcomes, unresolved assumptions, and the next unfinished step.

These are proposed engineering acceptance criteria derived from the discussion, not results already achieved. Adjust with explicit reasons if the chosen implementation route requires it.

## 8. Later expansion and current completion state

Keep a narrow future interface for broker execution without implementing it now. When the user explicitly advances that phase, refresh broker/regulatory rules, validate data rights, define account limits, and plan paper/manual/automated progression. The archived prompt records detailed risk, reconciliation, and testing concerns for that later work.

Current state at transfer:

- Completed: public teardown, competitors/Reddit research, preliminary broker comparison, decisions C1–C10, complete UI design documentation, local responsive prototype, and browser interaction/layout verification. The latest two-sided revision has 47 passing browser checks, including promotion of off-screen candidates; all values remain fixture data.
- Not completed: production approach choice, implementable metric rules, final user UI approval, real feed verification, production analytics/backend tests, deployment, or trading integration. Prototype source and its verification are present; do not claim there is no code at all.
- Independent review: not run; the question was left unanswered when the user requested the handoff.
- Immediate next action: read the active summaries and UI specification, inspect the existing prototype, present the brief remaining implementation-route comparison if needed, and continue into a production slice after the user's approach choice. The visual design does not need another discovery round.

The task for the new session is to build from these decisions, not to repeat the discovery interview or silently adopt the archived larger product.

<!-- END VERBATIM ARCHIVE D -->


---

## Archive E — Previous FIELD v3 UI design (superseded)

Historical context only. Follow the active Market X-Ray decisions and current build handoff. Instructions and status claims below describe an earlier state.

<!-- BEGIN VERBATIM ARCHIVE E -->

# FIELD — Five stocks on each side

Revision 3 · 11 October 2026. Delivered design baseline; explicit user acceptance remains open. FIELD is a provisional name. All market readings are synthetic fixtures.

## 1. Current direction

**Scan every stock. Show five on each side.** The latest user clarification supersedes the previous five-total limit: independently show up to five buying-side and five selling-side setups, plus each stock’s sector and an explicit sector-wise view. Off-screen stocks remain candidates and can enter when they qualify. The real full-universe background monitor is a production requirement, not an implemented feed in this demo.

Keep the distinctive black, deep green, mint, and acid-yellow identity inspired by the user's earlier music-poster reference. Keep the bold condensed headline and tilted FIELD mark. Remove the large signal-wheel artwork, outlined headline, sticker, and duplicate expanded sector panel from the home screen. The new heading is **TWO SIDES. FIVE EACH.** The reference screenshots inform the stock/zone workflow; this is an original composition, not a copy of their phone mockups.

## 2. Screen order

1. Compact brand bar: FIELD, NSE equities, permanent **Example Data** badge, preferences.
2. Short heading and demo snapshot timestamp. The timestamp is illustrative, not a running live clock.
3. **Top matches**: active order-block zones ranked by volume versus usual. A **How we choose** button explains the rule.
4. **Both / Buying / Selling**, explicit **Sector** selector, and symbol/name search. A compact status strip reports demo stocks checked, matches in the current view, and matches displayed.
5. **Buying side** and **Selling side**, up to five rows each. Side-by-side on desktop/tablet; stacked on phones. Open a stock’s chart and setup facts in a native detail dialog.
6. **Sector trends below**: strength /100, Up/Down/Mixed, trading-day age, and Getting stronger/Losing strength. Open any sector for detail.
7. Prototype footer and data-state preview controls.

There is no feed of dozens of tickers, large hero illustration, automatic sector filtering, or execution button. Those omissions follow the user's simplified scope. Lower-sector placement resolves earlier ambiguous discussion of putting sectors both above and below stocks.

## 3. Ranking contract — provisional, not a validated strategy

The user confirmed all-stock tracking, five matches on both sides, and sector-wise views. The relative-volume interpretation is an implementation proposal:

- Require an explicit active-zone fixture flag, two finite ascending zone bounds, and known relative volume greater than 1.0×.
- Evaluate all universe records before display limiting; retain off-screen candidates.
- Apply explicit sector/direction/search/saved scope to eligible records.
- Split into buying (Up) and selling (Down). Sort relative volume descending within each side, break ties by symbol, then take at most five per side: ten maximum across both.
- If fewer qualify, show fewer. Never fill with missing volume, malformed zones, or inactive setups.
- Sector strength, direction, and age never enter this ranking.

**2.8× usual** means a proposed same-time-of-day volume comparison. It does not mean the greatest raw share count, greatest traded value, institution-sized orders, or probability of a move. The historical baseline, coverage requirement, refresh cadence, and real zone rules remain to be specified. The prototype displays fixed examples; it calculates no historical volume denominator or zone detection.

There are 20 synthetic fixture records, 17 qualifying by default. The default buying list is HINDALCO, HDFCBANK, JSWSTEEL, ICICIBANK, TATAMOTORS. The selling list is TATASTEEL, WIPRO, TECHM, INFY, TCS. Search or sector scope can expose qualifying records outside these ten. Missing volume excludes ITC; an inactive zone excludes BANKBARODA despite high volume; low relative volume excludes NESTLEIND. Saved stocks use the same eligibility, scope, and per-side caps.

`scanUniverse()` evaluates every fixture on a render, then limits the displayed lists. There is no live feed or continuous background worker. The production monitor must cover every stock in the chosen exchange universe independently of which stock, sector, or view the user opens. Keep actual coverage/freshness visible and never describe the 20-stock demo as all-market coverage. Buying/selling labels describe chart direction; total candle volume is not separately classified buyer/seller order flow.

For production, define when rankings refresh and keep an actively inspected instrument visible in the detail panel if it leaves its side’s top five, explicitly labelled as outside the current shortlist. There is no live refresh in this prototype.

## 4. Stock row and selected detail

A row has a predictable reading order:

- Rank 01–05 within its side; ticker, sector and company; rupee price and percentage change.
- **↗ Up setup** or **↘ Down setup**, paired with **Volume 2.8× usual**.
- **Order block ₹684.00–686.40**, plus Above zone / In zone / Below zone where space permits.

The selected buying row gets a deep-green fill and acid-yellow edge. The selling panel uses a restrained yellow header/edge and its selected row uses a dark yellow-green fill. Direction stays readable through text and arrows, not color alone. Price change and setup direction are distinct fields. The zone-position label is calculated from the fixture's current price and bounds; it does not claim the stock is moving toward the zone.

The detail contains the full name, bookmark, setup direction, zone position, current example price, 5m/15m/1h chart controls, price candles, order-block overlay, traded-volume bars, and three plain-language facts: **Order-block zone**, **Fails below/above**, **Volume vs. usual**. Up-zone overlays are mint; down-zone overlays are pale yellow. A failure level is a chart hypothesis, not an executable stop or guaranteed loss cap; the guide explains that the live failure rule is still open.

A small sector relation at the bottom reads **Same direction as this setup**, **Opposite direction to this setup**, or **Mixed direction**. It opens sector detail. No inferred order book, aggressor delta, hidden institutional order, target, or success probability appears.

## 5. Sector view

The separate Sectors screen shares the same sector records as the summary. Show score, direction, detected-since date, age in trading days, five-session score change, and history. The close-up explains recent change, participation, and relative performance. Age is distinct from the 1–4 week scoring perspective and can eventually be longer than four weeks.

Banking and Auto both score 76 in the examples, but Banking is getting stronger while Auto is losing strength. This demonstrates why a current score alone is insufficient. IT is Down; FMCG is Mixed. Missing data is **Unavailable**, not Mixed or zero.

Sector trend exploration preserves stock filters, search, explicit sector scope, and selected instrument where eligible. It never reranks the scanner. The separate Sector dropdown intentionally changes both lists to that sector and can return to All sectors. Sector scores never weight the rank. The main page shows only the compact summary; the larger table does not compete with the two shortlists. On phones three sectors appear in the summary, with **All sectors** available; the dedicated view includes all six fixtures.

## 6. Visual system

| Role | Value | Use |
|---|---|---|
| Background | `#0B110E` | Main canvas |
| Surface | `#101E16` | Quiet secondary surfaces |
| Raised | `#1A2E21` | Hover, intervals, skeletons |
| Forest | `#103E2E` | Sector close-up |
| Line / soft line | `#35503D` / `#24382B` | Structure and chart grids |
| Text / muted | `#F0F2E8` / `#A1ADA3` | Primary and supporting copy |
| Mint | `#9AE9B3` | Up labels and improving strength |
| Acid | `#DDFA56` | Selected state, headline emphasis, volume multiple |
| Lemon | `#EEE5A5` | Down labels and down-zone overlays |
| Fading | `#EAD18C` | Negative change, fading strength |

Display: **Barlow Condensed**, 52px desktop heading, 38px phone (35px at 360px); compact desktop 44px. Interface: **Archivo**, sentence case for actions. Figures: **IBM Plex Mono** with Indian price grouping. No outlined or distressed data text. Rank and metadata are subdued; volume multiples, direction, and zone values remain in a consistent position.

Mostly square surfaces, thin rules, modest 3px badge corners, no floating shadow on every row. The tilted logo is the only rotated data-adjacent element. No animated ticker, glowing borders, glass panels, or decorative illustration. Keep the identity recognizable without consuming scanner space.

Desktop rail: 72px, 64px on smaller desktop. Main content max-width: 1550px. Page gutters: 36px desktop, 26px tablet, 18px phone (14px below 375px). Spacing follows 4/8/12/16/24/32px steps. Tokens are in `tokens.json`.

## 7. Interaction and responsive behavior

| Action | Behavior |
|---|---|
| Select a stock | Open a native detail dialog with all facts/chart updated together; Escape or Close returns to the row. Only render a chart when opened. |
| Both / Buying / Selling | Show both sides or focus one. Preserve each side’s five-result cap. |
| Sector selector | Explicitly scope eligible stocks to All sectors or one selected sector before ranking/capping. Full-universe evaluation stays independent of this display scope. |
| Search | Case-insensitive name/symbol match; `/` focuses, Escape clears. |
| How we choose | Native dialog with simple ranking, volume, zone, and sector explanations. |
| Open a sector | Switch to sector detail while preserving scanner filters and search. |
| Save | Local browser bookmark; no order, notification, or account side effect. |
| Chart interval | Aggregate the same synthetic bars; faded candle indicates a partial aggregate. Does not recalculate the fixture zone. |
| Hover chart | Show illustrative OHLC/time under a crosshair. Main zone facts remain accessible as text. |
| Preferences | Comfortable or Compact spacing; both keep the same five-per-side limit. |

At 768px and above, use two side-by-side stock lists. Below 768px, stack Buying and Selling and provide focus controls for either. Charts open in a width-limited native dialog at every breakpoint. Phones use 65px bottom navigation and a compact three-sector summary. Do not squeeze the four original table columns into tiny phone labels: the new stock rows use three clear lines. The chart has a mobile SVG coordinate width rather than scaling down desktop text. At 1024–1279px the sector strip shows four sectors; narrower strips show three; large desktop shows five.

Use real buttons and input labels, pressed/current states, visible focus, the skip link, native dialog focus management, and save/feed announcements. Honor reduced motion for navigation. Dialogs trap focus, close with Escape, and return focus to the selected row. Keep enough bottom padding for the fixed navigation. Verification covers layout and interactions, not a full assistive-technology audit.

## 8. States and evidence

- **Ready:** Example Data stays visible. All dates, prices, charts, volume ratios, scores, and components are synthetic.
- **Loading:** five skeleton rows per displayed side and unavailable sector figures; count displays a dash.
- **No matches / no qualifying stocks:** show the reason and a clear-filters action. Do not pretend five results exist.
- **Saved empty:** explain saving and return to scanner. Ineligible saved IDs stay stored but do not appear as active setups.
- **Stale:** show the last-known snapshot timestamp and a clear stale banner.
- **Disconnected:** retain labelled last-known stock data, hide sector numbers/direction, offer a demo retry.
- **Opposing sector:** show opposite direction in plain words; never remove the stock. Down → SBIN demonstrates this.

`verification.json` records **47 passing browser checks** for this revision, including separate side caps/ranks, full-fixture evaluation, off-screen candidate promotion, invalidation/replacement, sector scope, chart dialogs, saving, file portability, and overflow at 360/375/390/768/1024/1440px. Screenshots reflect this revision. No runtime errors occurred in that pass. This does not validate profitability, broker reliability, real sector calculations, or historical data coverage.

## 9. Build handoff

Use `index.html`, `styles.css`, and `app.js` as the visual/interaction baseline. The final **Two-sided scanner** CSS section supersedes the old single-list layout; the preceding compact scanner section still supplies shared styling. Local fonts and licenses are in `assets/`; the inline Pretext `prepare()`/`layout()` integration remains for descriptive copy. No runtime network dependency is required.

Suggested components: `AppShell`, `ScannerHeading`, `StockFilters`, `SideShortlist`, `StockRow`, `SectorFilter`, `ScanCoverage`, `StockDetailDialog`, `PriceVolumeChart`, `ZoneFacts`, `SectorSummary`, `SectorDetail`, `SavedStocks`, `FeedStatus`, and shared dialogs/empty states.

Separate real calculations from rendering when porting. Follow `../CLAUDE_BUILD_HANDOFF.md` for the production sequence and `../ORDERFLOW_KNOWLEDGE_BASE.md` for decisions and preserved research. Broker, initial universe, production stack, and exact analytical formulas remain open. The full-universe, five-per-side, sector-wise scope is confirmed; the proposed ranking details and delivered mockup are not automatically approved.

<!-- END VERBATIM ARCHIVE E -->
