# FIELD v3 reference → Market X-Ray next build

**This folder currently runs the FIELD v3 demo.** The latest review specifies a simpler **Market X-Ray** product: prominent price levels, transparent executed volume/visible orders, institutional reports, estimated chart zones, and the last five/ten comparable same-stock episodes with +1/+3/+5 trading-day outcomes. That redesign, historical engine and real data are **not implemented yet**.

Start the fresh session with [CLAUDE_BUILD_HANDOFF.md](../CLAUDE_BUILD_HANDOFF.md), the active section of [ORDERFLOW_KNOWLEDGE_BASE.md](../ORDERFLOW_KNOWLEDGE_BASE.md), [MARKET_XRAY_FUNDAMENTALS.md](../MARKET_XRAY_FUNDAMENTALS.md), then [DESIGN.md](./DESIGN.md). Consult [MARKET_XRAY_REVIEW.md](../MARKET_XRAY_REVIEW.md) for earlier findings. The design file describes the new target; it no longer describes every detail of the existing HTML. The old design is preserved in knowledge-base Archive E.

## Open the current reference

Open `index.html` directly, or run from this directory:

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Visit `http://127.0.0.1:8765`. Fonts and assets are local; no API key or package installation is required. This is a reference preview, not a running Market X-Ray service.

## What currently works

20 synthetic stocks are evaluated; 17 qualify by the demo rule; five buying and five selling setups appear by default. Search, explicit sector scope, local saves, chart dialogs, preferences and data-state previews work. Try Banking (three buying, one selling), IT (four selling, no buying), or search DRREDDY to expose a candidate outside the initial ten. Sector detail exploration preserves scanner scope.

`scanUniverse()` evaluates every fixture before limiting the view. Demo eligibility is active valid chart-zone data plus relative volume >1.0×. Results split by direction and sort by relative volume, then symbol, with five per side. No live/timed updates, real zones, depth, institutional records, broker or persistent worker exist. Buying/selling are chart setup directions, not classified trade flow or order actions. Sector scores never weight ranks.

## What changes next

The Market X-Ray target prioritizes the **exact level price**, its evidence and one short qualification reason. Preserve full-universe monitoring and five-per-side caps as requirements, keep sectors secondary, and define real quality gates. Separate sources for bars, visible depth and reported institutional activity. Anonymous orders cannot identify institutions. Do not relabel existing chart fixtures as observed liquidity.

The fresh-session handoff sequences evidence feasibility, typed data, simpler UI, deterministic rules and verified coverage. Institutional evidence and basic observed liquidity are core; full heatmaps and trade execution remain later. Broker selection and access are unresolved.

Confirmed addition: stocks first, futures volume/open interest as separate context, options later. History shows swing outcomes after 1, 3 and 5 trading sessions. Completed daily observations are the proposed first comparison method, separately dated from live scanner values. Exact trade-level profiles and bar-estimated profiles must be labelled differently. History is descriptive and low-volume exploration does not relax top-five eligibility. No actual historical stock results have been computed.

## Verification and portability

`verification.json` records **47 passing checks for FIELD v3**, covering caps/ranks, fixture coverage, candidate promotion, invalidation/replacement, scope, dialogs, saving, data states and layout widths. `final-verification.json` and all PNGs also refer to that prior prototype. They do not validate the unbuilt Market X-Ray design, feeds or trading value. Runtime source and screenshots were not changed by this documentation review.

`tokens.json` retains implemented FIELD tokens with a separate proposed `targetDirection`. `finalized.json` records both statuses; its filename does not mean the new design has shipped.

Transfer [Market-X-Ray-Fresh-Session-Handoff.zip](../Market-X-Ray-Fresh-Session-Handoff.zip) for the complete portable package. `FIELD-Claude-Design-Handoff.zip` is an updated compatibility copy. The package includes both primary knowledge/build files, the new review and this folder. Read archives only for specific evidence to save context.

Local assets: Barlow Condensed, Archivo and IBM Plex Mono with SIL licences; vendored Pretext with its MIT licence. The user references informed the style/workflow; their artwork was not copied.
