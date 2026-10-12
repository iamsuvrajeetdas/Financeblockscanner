# Market X-Ray — price, volume and historical evidence

11 October 2026 · Product/method review and build specification, **not a completed historical analysis**. An independent methods review is complete; the contract has not been quantitatively validated. No real stock outcomes, prediction accuracy or trading edge have been measured. This addition extends the existing handoff; it does not replace institutional evidence, five-per-side scanning or sector context.

## 1. The product we are building

**Understand where activity is, what price is doing, and what happened after comparable past conditions in this stock.** The product should answer four plain questions:

1. What is happening now? Price direction, volume relative to usual, and fresh/dated status.
2. At what prices? Executed volume by price and visible resting orders, shown separately.
3. What supports the observation? Chart structure, sourced institutional reports and separately identified futures context.
4. What happened before? The last five or ten comparable episodes and the stock's subsequent moves.

Confirmed this turn: **stocks first; futures volume/open interest as context; options later. Historical outcomes after 1, 3 and 5 trading days.** The sector horizon remains 1–4 weeks, descriptive and context-only. The history module also starts as descriptive evidence, not a probability model or a new scanner-ranking factor.

The earlier review checked product architecture, source boundaries and the fixture prototype. It did not backtest signals. The missing fundamentals are real data, reproducible calculations, suitable historical coverage, and a point-in-time evaluation. This document makes those requirements explicit.

## 2. Price and volume: observation before interpretation

“High” means relative to a stated baseline, not simply more than the previous bar. Volume can be above usual while falling versus yesterday. Keep those statements distinct. Every executed trade has both a buyer and seller; total volume does not identify which side initiated it or who the participants were. [Zerodha's volume explanation](https://zerodha.com/varsity/chapter/volumes/).

| Observed state | A reasonable hypothesis to investigate | What the app should not assert |
|---|---|---|
| Price rising, volume high | An upward move with substantial participation | Institutions are buying; the rise must continue |
| Price falling, volume high | A downward move with substantial participation | Institutions are selling; another fall is certain |
| Price rising, volume low | An upward move with less participation; follow-through is uncertain | It must reverse |
| Price falling, volume low | A quieter decline; it may be a pullback if the prior trend was up | Sellers are finished; a rebound is guaranteed |

These are conventional interpretations to test, not estimated tendencies for a specific stock. Context matters: prior trend, level location, event timing and liquidity. Fidelity describes volume as confirmation/context for price movement; it does not establish this product's signal accuracy. [Fidelity on technical analysis](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/what-is-technical-analysis).

Also support flat price, ordinary volume and unavailable data; do not force every observation into four dramatic states. Low-volume scenarios belong in stock/history detail. **They do not bypass the high-volume shortlist requirement.** A low-volume exploration can be opened without claiming the stock qualifies for either top-five list.

## 3. Make price and quantity transparent

| Layer | Show | Necessary boundary |
|---|---|---|
| Executed activity over time | Shares traded in a declared bar/session; relative volume and baseline | Not pending orders or separately identified buying/selling volume |
| Executed volume at price | Price/bin boundaries, quantity, share of covered volume, session/window and source quality | Past transactions, not current resting liquidity or current investor holdings |
| Visible order book | Bid/ask price, quantity, timestamp and depth coverage | Resting interest can change; quantity is not traded volume or proof of an institution |
| Chart order block | Rule-derived zone, confirmation time and lifecycle | Estimated structure, not a verified order wall |
| Reported institutional activity | Participant/classification, dated trade/holding, publication time and source | Reported historical evidence, not a live owner map |

For exact executed volume, sum eligible trade quantities into declared tick-aligned bins over a fixed window. Show **“trades at price”** only with suitable trade-level coverage. Source adjustments/corrections, missing intervals and included venues must be recorded. “Exact” concerns the covered feed; it must not imply all venues or hidden liquidity are observed.

OHLCV alone cannot reconstruct the exact distribution of trades inside a candle. If using lower-timeframe bars to estimate a profile, label it **“Estimated from 1-minute bars”** (or actual resolution), publish the allocation rule, and retain the bin width/window. A quote stream with last price and cumulative volume is not automatically a complete tape. Do not allocate all volume to the last quote and call it measured volume at price.

TradingView documents profiles based on lower-timeframe bars and distinguishes up/down bar volume from actual buy/sell classification. This is a useful precedent for disclosing methodology, not evidence that our profile is exact. [TradingView volume-profile methodology](https://www.tradingview.com/support/solutions/43000502040-volume-profile-indicators-basic-concepts/).

Use a fixed default profile window, such as the last completed session, with the chosen window visible. Changing chart zoom must not silently change the profile or apparent strongest level. The primary shortlist still shows one important typed level; a small horizontal price/volume distribution belongs in stock detail. Live orders and historical traded-volume bars must not share an unlabeled total.

## 4. Different instruments, not one blended volume number

Stocks are the primary object: stock price, shares traded, book levels and same-stock historical comparisons. Futures add a clearly named contract, expiry, volume unit, open interest, timestamp and price/basis context. Open interest is outstanding contracts, not the day's traded volume; it is not a one-sided position count or proof of intention. [Zerodha on volume and open interest](https://zerodha.com/varsity/chapter/open-interest/).

Keep exchange, segment, instrument identifier, underlying, expiry, lot size and units. Do not add stock shares to futures contracts. Futures context is not an automatic gate/ranking input until a rule is separately specified and tested. Expiry/roll changes must not look like unexplained spikes. A continuous series requires declared roll/adjustment semantics; do not silently join contracts. No suitable futures contract/history means unavailable, not zero activity.

Options remain later. Any future version must distinguish strike, call/put, expiry, lot size and moneyness. A busy call does not itself prove bullish buying; opening versus closing and hedging are separate questions.

## 5. “Last five or ten times” — proposed comparison contract

The confirmed outcome horizon is swing-based. **Recommended first historical event definition: a completed daily stock bar.** This is a build proposal, not a user-approved formula. It provides a coherent first slice without matching a live half-session to full days. A live intraday scanner can coexist, but the history panel must say **“Daily comparison · based on [last completed session]”**. Do not label that cohort as matching a current five-minute signal. A later intraday matcher needs separate comparable-time rules.

A small, versioned initial specification:

- Price change: completed-session close versus prior session close, adjusted consistently for relevant corporate actions. Declare a small flat band.
- Relative volume: completed-session volume divided by the median of the preceding 20 valid completed sessions, excluding the event session. This lookback/statistic is proposed. Missing/zero baseline → unavailable.
- Similarity: same stock and data methodology; same price direction and volume regime; declared tolerances for relative volume and move size normalized by prior volatility; a coarse prior-trend category. Keep criteria few and visible. No sector score gate.
- Fix high/low/ordinary thresholds, tolerance bands, trend/volatility definitions and search span before evaluating outcomes. Do not tune until a desirable success rate appears.
- Search an initial two-year window as a proposal; show actual available dates and gaps. Choose the **most recent** eligible episodes, not whichever five performed best or the five globally closest matches.
- Define episodes in chronological order: trigger when the condition is entered, count a continuing run once, and keep forward outcome windows from overlapping. A deterministic five-session cooldown is a proposed minimum for five-session outcomes; strict window-boundary semantics must be specified. Do not count ten adjacent observations from one surge as ten independent events.
- Use one nested selection: latest five are a subset of latest ten. Report total qualifying episodes, how many have mature outcomes, exclusions and displayed count. If only three fit, show three; do not silently weaken the criteria.

Non-overlapping windows reduce duplicated observations; they do not prove statistical independence. Separate episodes can still share the same market regime.

All features at an event use only information available then. A chart block must already have been confirmed; a disclosure must already have been published. A historical date must never be annotated using today's full-session profile or later-known futures/institutional data. Corporate actions, symbol changes, trading calendars and data corrections need a recorded policy; no silent filling of missing price/volume.

Start with a **price/volume-only cohort**, labelled that way. Add order-book or profile similarity only if equivalent historical depth/trades actually exist. Missing historic depth cannot be backfilled with today's book. Futures context can be displayed alongside today's stock while being excluded from similarity; make that boundary visible.

## 6. Define “what happened” without invented trade wins

For each historical event, reference price is the completed event-session close. Outcome prices are the closes of the **1st, 3rd and 5th subsequent exchange trading sessions**. Return = outcome close / reference close − 1. This is a descriptive price change before trading costs, not an executable entry/fill or strategy return. Specify the corporate-action convention; don't call price returns total returns.

Use only episodes for which all three horizons are complete at the current as-of time for the main comparison panel. Show newer pending events separately rather than changing denominators silently. Show every selected event's date, initial price, volume ratio, matching features, horizon-end dates/prices and returns.

For each horizon, display:

- Number higher / lower / broadly unchanged, with the flat band defined.
- Median change and observed range; optionally maximum adverse/favourable movement, clearly defined, in detail.
- The same stock's comparable outcome distribution: preserve signal-day price direction, normalized move-size criteria, prior trend/volatility, prior-period/calendar and sampling policy, then remove only the unusual-volume condition. Show baseline sample count; if support is inadequate, show “Insufficient comparable history.” This proposed baseline asks whether volume added information beyond similar price moves; it is not causal proof.

Do not call rising examples “wins,” especially for bearish setups. Do not convert 7/10 into “70% chance now.” Five or ten selected episodes are a small descriptive sample. A larger point-in-time, chronological holdout study is required before any validated-predictive or profitability claim. Repeatedly changing filters/horizons to find a good result must not become an invisible optimisation step.

## 7. Keep the UI simple

The main list keeps stock, Now price, dominant typed level, evidence and one short reason. A compact link may read **“Past comparisons”**; don't place fifteen historical statistics on every row.

The stock detail follows this order:

```text
WHAT IS HAPPENING
Price rising · Volume above usual · [observation date/time]

WHERE ACTIVITY IS
₹[price range] · [quantity] traded · [window + exact/estimated]
₹[price]       · [quantity] visible buy/sell orders · [as of time]

WHAT HAPPENED BEFORE
Daily comparison · based on [session date]
Last [5 | 10] similar episodes · [search dates] · [actual count]
                 +1 trading day     +3 trading days     +5 trading days
Higher/lower/flat        …                  …                  …
Median price change     …                  …                  …
Ordinary-stock baseline …                  …                  …
[See dated examples and matching rules]

FUTURES CONTEXT · named contract / expiry · volume · OI · timestamp
SECTOR CONTEXT · 1–4 weeks · score · detected age · improving/fading
```

This wireframe contains no calculated stock results. Use unavailable/pending states rather than fabricated stats. Preserve the difference between live prices, last-completed-session comparisons and delayed institutional reports on the same screen.

## 8. Data feasibility and clean execution

Kite documents historical candles with OHLC/volume and optional OI, plus contract-specific history/continuous-futures constraints. **Inference:** such candles can support price/volume event studies, but they do not by themselves provide historical order-book reconstruction or exact volume-at-price. [Kite historical-data specification](https://www.kite.trade/docs/connect/v3/historical/).

NSE offers historical trade and order/trade datasets separately. These are candidate sources for the richer layers, subject to actual fields, coverage, rights, cost and access checks—not an already integrated feed. [NSE historical data products](https://www.nseindia.com/static/market-data/eod-historical-data-subscription). Official sources above were checked on 11 October 2026; no subscription, account entitlement or historical dataset was acquired.

Implementation sequence:

1. Define instrument identities, source/coverage contracts and point-in-time calendar/adjustment conventions.
2. Validate one stock's real daily history and named futures context; separately prove a depth snapshot, volume-profile source and institutional report.
3. Implement deterministic episode generation, matching and 1/3/5-session outcomes; compare one stock's first results manually against the source.
4. Add profile and historical detail to the simple UI with visible data modes. Cache per instrument/date/rule version; compute completed-day events once, not through an LLM.
5. Validate before scaling the background universe. The descriptive history module must not silently affect ranking or automatic execution.

Useful minimal records: `TradeObservation/VolumeProfile`, `InstrumentContext`, `PriceVolumeEvent`, `ComparisonDefinition`, `HistoricalMatchSet`, `EventOutcome` and existing chart/depth/institutional records. Preserve source IDs, actual availability times and rule versions. Keep outcomes in a separate stage so the matcher cannot inspect future returns.

Required tests: no future fields in matching; no duplicate/overlapping episodes; 5 is a subset of 10; missing/matured outcome handling; holidays and action adjustments; exact versus estimated profile labels; fixed profile window; futures expiry/unit boundaries; no low-volume or historical-stat override of shortlist rules. Inspect denominators and raw examples. Existing FIELD tests do not cover these requirements.

The next session must implement and validate this contract. This document records the vision and methodology, not proof that any particular setup tends to work.
