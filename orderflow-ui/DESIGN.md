# Market X-Ray — target UI design

Revision 4.1 specification · 11 October 2026 · **Reviewed direction; slice 2 builds it on synthetic fixtures in `../market-xray/ui/` (12 October 2026).** This replaces the FIELD hierarchy as the next build target and adds price/volume history. The HTML/CSS/JS and screenshots in this folder still show FIELD v3. Previous design notes are preserved in Archive E of `../ORDERFLOW_KNOWLEDGE_BASE.md`.

## 1. The screen's job

**See the stock. See the level. Understand the evidence.** The user wants “Market X-Ray — using institutional data to trade smarter” and “See where big money sits.” Preserve this ambition while making each actual claim precise. An estimated chart zone is not an institution's order; anonymous visible orders are not institution-identified; a reported transaction is historical.

Use **Market X-Ray** as the working name and **Price levels. Strong setups.** as functional interface copy. The desired “big money” tagline may appear in product positioning only with a clear explanation of what the product actually observes; never use it to label an unverified chart fixture. Name clearance remains open.

Keep the green/black/yellow personality. Make price levels, stock identity and short explanations do the visual work. No large hero, decorative trading graphics, flashing tickers or crowded indicator grids.

Latest confirmed scope: **stocks primary, futures volume/open interest as context, options later**. Show where volume traded and what followed the last five/ten comparable same-stock episodes over **1, 3 and 5 trading days**. Follow `../MARKET_XRAY_FUNDAMENTALS.md` for the methods contract. This is descriptive historical evidence, not a prediction score or scanner-ranking input.

## 2. Current versus target

| Element | FIELD v3 reference today | Market X-Ray next build |
|---|---|---|
| Header | FIELD and “TWO SIDES. FIVE EACH.” | Small Market X-Ray wordmark and one status/time line |
| Main number | Volume/price competes with tiny zone text | Exact relevant level/range is the largest row value |
| Evidence | Synthetic chart-zone fixtures | Separately typed visible orders, chart zones and institutional reports |
| Qualification | Active fixture zone and volume >1.0× | Declared quality gates, exclusions and transparent rank |
| Coverage | 20 synthetic records | Truthful covered/expected counts for the selected universe and evidence type |
| Sectors | Descriptive context, explicit scope | Same product rule; quieter visual hierarchy |
| Details | Chart dialog, saves and settings | Reuse useful behavior, reduce primary-page controls |
| Volume by price / history | Neither implemented | Sourced executed-volume profile plus dated 5/10-event comparisons on demand |

None of the target-column features are established by the existing 47 prototype checks.

## 3. Primary layout

```text
MARKET X-RAY                    Demo data / Live / Stale · 10:42:03 IST
[All sectors ▾]                                              [Search]

BUYING · 5                                     SELLING · 5
──────────────────────────                     ──────────────────────────
HINDALCO · Metals          Now ₹689.80          STOCK · Sector        Now ₹…
BUY ORDERS                                     SELL ORDERS
₹686.40                                        ₹…
Visible · 24,000 shares · as of 10:42:03         Visible · size · as of time
Volume 2.8× usual · Near level                  One short qualification reason
──────────────────────────                     ──────────────────────────
…up to five                                    …up to five

SECTORS · 1–4 week view                 [All sectors →]
Metals 82/100 · Up · 9 sessions · Improving       Banking …
```

All numbers in this wireframe are invented layout examples, **not market observations or approved thresholds**. The primary level varies by evidence type. Single observed price → single price. Chart zone or valid grouping → range. No implied institution identity on the “Visible” example.

Content order:

1. Compact header with wordmark, mode, source freshness and an overflow/settings action.
2. Sector selector and search. Both/Buying/Selling focus controls are optional on desktop, useful on phones. Do not require a side selection to see both.
3. Two independently ranked lists, up to five per side. A small count by each heading; no large explanatory slogan.
4. Compact sector strip below. Full score history and definition open on demand.

A small coverage/status control can expand to expected/evaluated/eligible/missing counts and per-feed coverage. Partial coverage and stale/error states must remain visible without expansion. Methodology, saves, preferences and prototype-state previews must not compete with the lists. Remove development preview controls from the production home screen.

## 4. Row anatomy and plain words

| Position | Content | Design requirement |
|---|---|---|
| Top left | Ticker · sector | Strong ticker, readable secondary sector; full company name in detail |
| Top right | Now ₹689.80 | Current observed/example price clearly separate from the level |
| Main | Buy orders / Sell orders / Chart zone / Reported buy or sell | Precise evidence label; no generic “institutional block” |
| Largest number | ₹686.40 or ₹684.00–₹686.40 | Exact provided precision, Indian formatting; never truncate the important price |
| Evidence line | Visible · quantity · time; Estimated · rule/time; or Reported · participant/date | Source meaning and age are always recoverable; participant classification verified before institutional label |
| Reason line | Volume 2.8× usual · Near level | One short explanation derived from actual rules, not generic praise |

For chart fixtures, a valid row could read **Chart zone ₹684.00–₹686.40 · Estimated · Volume 2.8× usual · Above zone**. “Estimated” identifies evidence type; it is not a confidence percentage. For a historical report use **Reported buy · ₹… weighted average · participant · event date** when that is what the source states. Do not make an old report look like a live executable level.

Buy/sell column headings establish setup direction. Remove repeated Up/Down badges from every row. Direction remains explicit through column text and arrows, never color alone. Bearish setups use pale yellow, not an ambiguous green. Price change is optional secondary detail; it is not the setup's direction.

Each row has exactly one primary level in the shortlist, chosen by a versioned rule. Other observations appear in detail with their own labels. Do not draw a chart zone, a book price and an old report as one merged level. If selecting a primary level cannot be justified, exclude the setup with an inspectable reason rather than invent a meaningful block.

## 5. Detail without clutter

Clicking the row opens one focused stock view/dialog:

- Stock/current price and **the same primary level** used in the shortlist.
- Chart with that labelled level, price-distance and volume. Distinct styling for chart-derived ranges and actual observed prices.
- Small horizontal traded-volume profile with price-bin boundaries, quantities, fixed session/window, coverage and exact/estimated method label. Keep waiting orders in a separate view/layer; no blended totals or implied investor holdings.
- Plain qualification reasons and invalidation/expiry where the strategy uses them.
- “Visible orders” detail with quantities, observation time, coverage and freshness.
- “Reported institutional activity” with participant/source classification, event and publication dates, and source link; absence stated plainly.
- Small sector context and access to trend history.

Do not fill all sections with placeholder zeros. Hide irrelevant detail sections with a clear availability explanation; missing institutional evidence must not be implied by a populated chart. A snapshot is not a live guarantee. A report is not a current holding unless the report explicitly provides holdings for its stated date.

No trade button in this read-only milestone. Saves can remain an optional local action. A later execution flow is separate work.

### Past comparisons — stock detail only

Keep a compact **Past comparisons** entry under the chart. On opening, show **Last 5 / Last 10**, actual count/search dates, and three outcome columns: **+1 day / +3 days / +5 days**, clearly marked trading days. Show higher/lower/flat counts, median price change and the same stock's ordinary baseline with sample count. Expand to dated events, start/end prices, returns and matching rules. No win-rate badge, probability meter or automatic promotion based on historical returns.

The proposed first matcher uses completed daily observations. Display **Daily comparison · based on [date]**; distinguish it from Now price, intraday chart conditions, live orders and delayed reports. Never compare a partial day's volume to full-day history. If fewer than five/ten comparable matured episodes exist, show fewer; pending outcomes stay separate. Five is a subset of ten under the same rules.

Price up/down and high/low volume are observations; descriptions such as “quiet pullback” are hypotheses, not measured predictions. Low-volume history is available through stock lookup even when the stock does not qualify for either high-volume shortlist. Opening that history must not relax the scanner's rules.

Add a quiet **Futures context** line: named contract/expiry, volume with units, open interest and timestamp. Do not mix cash shares and contracts; do not sum them into one activity bar. Missing futures history is unavailable and does not create a bearish/neutral signal. Options remain outside this slice. Historical matching initially uses price/volume only unless equivalent historical context has been verified and the rule explicitly changed.

## 6. Qualification and background behavior

“Only strong” requires explicit gates before sorting: eligible instrument, sufficient fresh coverage, confirmed/unexpired structure when used, declared unusual-volume threshold, adequate tradability and relevant typed level. Thresholds, distance, persistence/grouping and timeframes are proposals for `SPEC.md`, not final trading rules.

Evaluate every instrument in the chosen universe independently of the displayed scope. Keep excluded/off-screen state. Apply explicit sector/search scope, split directions, rank qualifying results using the declared metric and cap five per side. Do not fill slots with weaker stocks. The current relative-volume metric remains provisional; do not silently substitute share count, turnover or a confidence score.

Never automatically weight/filter by sector score, direction or age. A user's explicit sector filter changes scope; opening a sector card does not. Disclose evidence coverage independently: a full-universe bars scan plus ten depth subscriptions is not full-universe depth analysis. Stable snapshots should preserve a user's open detail even if a stock leaves the top five, with “Outside current top five” status. Refresh cadence/selection stability must be defined and tested.

## 7. Sectors

Keep the 1–4 week perspective and descriptive score. Each compact item shows sector, score /100, Up/Down/Mixed, age in trading sessions, and Improving/Fading. A click reveals detected-since date, history, component explanation, membership/benchmark and freshness. Age is time since a rule detected a transition, not a prediction or score bonus.

Missing data → Unavailable. Stale data → dated/stale. Unknown start → “Observed for at least N sessions” or “Start unknown”. Do not label missing data Mixed or 0/100. Explicit “All sectors” navigation remains distinct from the sector filter.

## 8. Visual system and responsive rules

Retain the local palette/fonts from FIELD, revise hierarchy:

| Role | Token / target |
|---|---|
| Canvas | `#0B110E` |
| Surface / raised | `#101E16` / `#1A2E21` |
| Primary / secondary text | `#F0F2E8` / `#A1ADA3` |
| Up / visible buying accent | `#9AE9B3` mint + label |
| Down / visible selling accent | `#EEE5A5` lemon + label |
| Selected / keyboard focus | `#DDFA56` acid yellow |
| Rules / chart grid | `#35503D` / `#24382B` |
| Interface | Archivo, sentence case |
| Price values | IBM Plex Mono, tabular figures |
| Compact identity | Barlow Condensed; no oversized display headline |

Suggested target sizes: wordmark 24–28px; stock 16px; **primary level 24px desktop / 20px phone**, wrapping long ranges naturally; current price 14–16px; body/evidence 13–14px. Never squeeze key prices into 9–10px metadata. Confirm actual contrast and layout in the build; these are proposed tokens, not measured new UI.

Quiet surfaces, thin rules, consistent row structure, no shadows around every metric. Acid yellow marks interaction rather than every statistic. Do not reintroduce the dense poster imagery; the personality comes from the wordmark, palette and decisive typography.

Content width ~1440px with 24–32px desktop gutters; 16px phone gutters. Use two columns only when each row has sufficient room (proposed breakpoint 900px, verify at build time). Below that stack the lists. On small phones retain both-side access with explicit focus buttons; no horizontal stock-table scrolling. Exact levels can wrap to a second line without clipping. At 200% text zoom the layout must reflow.

Native buttons/labels, visible focus, keyboard row selection, accessible dialog name/close behavior, and minimum 44px primary tap targets. Keep non-color direction labels. Honor reduced motion. Preserve Escape/focus return from the existing dialog. If the final layout changes semantics, retest rather than relying on the old behavior.

## 9. Required states

| State | Visible behavior |
|---|---|
| Fixture/demo | Permanent “Demo data”; synthetic reports/orders unmistakably synthetic |
| Live | Actual feed timestamp and observed coverage, only after real data arrives |
| Loading | No fake prices or zero scores; skeletons preserve layout |
| Fewer than five | Show real qualifying count and short empty-space explanation |
| No matches | “No stocks meet these rules” plus scope/reset action where relevant |
| Partial coverage | Visible partial label and coverage counts; no full-market claim |
| Stale/disconnected | Last known values labelled with time; remove active qualification when contract requires fresh data |
| No institutional match | “No matching institutional report available”; no inferred owner |
| Chart-only | Explicit “Chart data only”; cannot pass as observed-liquidity mode |
| Outside shortlist | Keep opened stock details; label current shortlist status |
| Sparse / pending history | Show actual completed count and pending state; never manufacture five/ten cases |
| Estimated profile | Explicit estimation method/resolution beside price-bin volume; never labelled exact trades |
| No futures coverage | Unavailable with contract/history reason; no synthetic zero |

## 10. Acceptance for the next build

A new user must identify stock, current price, exact important level and evidence type without opening a chart. Only qualified setups appear, at most five per side. Test price formatting/range wrapping, all evidence types, missing and mixed freshness, partial universe coverage, late/corrected disclosures, explicit sector scope and off-screen promotion. Confirm no data-source type is silently relabelled as another.

Capture new desktop/tablet/phone screenshots and test at 360/390/768/1024/1440px plus text zoom, keyboard focus, and dialogs. Old `verification.json`, `final-verification.json` and PNGs remain FIELD v3 evidence; no new Market X-Ray verification exists yet.

Also verify 1/3/5-session endpoints, nested five/ten mature episodes, historical dates versus live status, profile window/bin totals, exact/estimated separation and contract units. The selected-stock history lookup must not change sector scope or high-volume eligibility. Historical outcomes and future prices must not influence the matcher.

Suggested small UI units: `MarketHeader`, `ScopeControls`, `SetupList`, `PriceLevelRow`, `StockDetail`, `EvidenceLabel`, `CoverageStatus`, and `SectorStrip/Detail`. Keep data adapters/calculation rules outside rendering. Reuse local fonts/assets and useful interactions; do not preserve obsolete headline/layout code just because it exists. Follow `../CLAUDE_BUILD_HANDOFF.md` for execution and `../MARKET_XRAY_REVIEW.md` for rationale.
