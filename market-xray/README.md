# Market X-Ray — evidence core

The Market X-Ray evidence core: typed, validated evidence records for Indian stocks, with honest wording for each, plus the slice 2 screen built on them, the slice 1b probe loader and Kite Connect login tooling. Everything runs on synthetic data; no market data has been loaded. For the project overview and the next steps, see the repository [README](../README.md) and [HANDOFF.md](../HANDOFF.md).

## Start

Needs Node 22 or later. No install step. Scripts are POSIX-only.

```bash
cd market-xray
npm test
npm run demo
npm run ui
TZ=UTC node --test test/price.test.js
```

`npm test` runs every test under UTC, New York and St John's time. `npm run demo` prints each synthetic fixture as it would read on screen. `npm run ui` serves the slice 2 screen at `http://127.0.0.1:4174/ui/`. The last line runs one test file.

## Honesty rules

- Executed volume, visible orders, chart estimates and reported activity are separate record kinds, and each has its own label.
- A chart zone never reads as orders, and a reported price never becomes a live level.
- Synthetic data always says `Demo data`; `Live` needs a current, observed book or quote.
- Missing data reads `Unavailable · <reason>`, never zero, and a "no match" must come from a connected source.
- Nothing reads the clock: every state is computed at an explicit `asOf`.

## Use

```js
import { makeChartZone, primaryLevel, formatLevel, evidenceLine } from './src/index.js';
const zone = makeChartZone(input);                 // fields: DATA_CONTRACT.md
formatLevel(primaryLevel(zone));                   // "₹684.00–₹686.40"
evidenceLine(zone, { asOf });                      // "Estimated · zone-rule-0 · confirmed 09:45:00"
```

Bad input throws a `ContractError` that names the field, value, rule, fix and SPEC.md row. In a browser, serve the folder over HTTP: ES modules do not load from `file://`.

## Files

| Path | What it holds |
|---|---|
| `src/` | `index.js` (public API), records in `evidence.js`, wording in `text.js` and `display.js`, sources, fixtures |
| `ui/` | The slice 2 screen: `model.js` (view model), `render.js` (DOM, `textContent` only), `copy.js`, `main.js`, page, fonts, `VERIFICATION.md`, screenshots |
| `test/`, `examples/` | One test file per module plus drift, portability, demo and UI tests; the demo script |
| `STATUS.md`, `SPEC.md`, `DATA_CONTRACT.md` | What exists and what is next; rules and API; records, sources and claims |
| `PROBE_1B.md`, `probe/` | Source feasibility findings and the loader that maps real files into records |
| `adapters/kite/` | Kite login, account check and instrument-list download (`npm run kite:login`, `kite:check`, `kite:instruments`) |
| `TODOS.md`, `PLAN_SLICE1.md`, `PLAN_SLICE2.md` | Deferred work by slice; the reviewed plans and decisions |
