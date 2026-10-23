# Market X-Ray — evidence core

The Market X-Ray evidence core: typed, validated evidence records for Indian stocks, with honest wording for each, plus the slice 2 screen built on them, the slice 3 same-stock history engine, the slice 4 read-only live lookup, private storage for daily bars, the slice 1b probe loader and Kite Connect tooling. The demo screen runs on synthetic data; the real-data commands below are built and tested but have not yet run against Kite or Supabase (STATUS.md). For the project overview and the next steps, see the repository [README](../README.md) and [HANDOFF.md](../HANDOFF.md).

## Start

Needs Node 22 or later. No install step. Scripts are POSIX-only.

```bash
cd market-xray
npm test
npm run demo
npm run ui
TZ=UTC node --test test/price.test.js
```

`npm test` runs every test under UTC, New York and St John's time. `npm run demo` prints each synthetic fixture and the demo history as they would read on screen. `npm run ui` serves the slice 2 screen at `http://127.0.0.1:4174/ui/`. The last line runs one test file.

## Commands with real data

Each needs the Kite login of the day (`npm run kite:login`, valid until 06:00 IST) or the store settings described in STORAGE.md. None runs from tests.

| Command | What it does |
|---|---|
| `npm run kite:login`, `kite:check` | Log in to Kite yourself in the browser; check the session and market-data access. |
| `npm run kite:instruments` | Save today's NSE and NFO instrument lists by validity date, with a sidecar (MASTER.md). |
| `npm run kite:universe` | Seal the day's F&O-stock universe into `data/universe/` (MASTER.md). |
| `npm run kite:morning` | The morning job: opens the Kite login with a Mac notification and an iMessage, waits for your login until 11:00 IST, then runs bars:fetch and the scan from 08:02 IST, the lists, the universe and history from 09:00 IST, and `npm run calls` (the Calls tab, with the day's 09:30 entries) from 09:35 IST, with the store from `MX_STORE`. `node adapters/kite/morning.js --setup` saves the iMessage address; `--install` and `--uninstall` add or remove the 07:45 IST weekday launchd job. |
| `npm run storage:ack` | Acknowledge the Kite storage caveat once, in a terminal, and record the Supabase region (STORAGE.md). |
| `npm run storage:check -- --store local\|supabase` | Read-only health and security check of a store. |
| `npm run storage:purge -- --store local\|supabase\|both` | List row counts; with `--yes`, delete every stored row. |
| `npm run secret:set -- supabase` | Replace the saved Supabase secret key at a hidden prompt (rotation only). |
| `npm run bars:fetch -- --store local\|supabase` | Fetch final Kite day candles for the universe into the store; `--dry-run` prints the plan. |
| `npm run history -- --store local\|supabase --universe` | Build and cache same-stock comparisons from stored bars; `--show S` prints one panel. |
| `npm run scan -- --store local\|supabase [--dry-run]` | Scan the latest data day for at most five buying and five selling setups and seal it once (SPEC.md §17); `--dry-run` writes nothing. |
| `npm run calls -- --store local\|supabase` | Check the seals' hash chain and settle every paper call on read: each enters at 09:30 IST on the session after its data day (the open of its first one-minute candle from Kite, kept in `data/entries.json`), with ₹7,500, ₹10,000 or ₹12,500 by its volume. Prints the one Calls view (per call day, with day and overall totals) and writes `data/board.json` for `http://127.0.0.1:4174/ui/board.html` (after `npm run ui`). Reads Kite only for 09:30 prices it lacks. |
| `npm run replay -- --store local\|supabase` | Replay the rule set over every stored data day, entering at the next open and, as a variant, the close; writes `data/replay/<ruleSetId>.json`, the Kite renewal evidence, shown on the Overall sheet. Labelled: today's F&O list and the October 2026 ticks are applied to past dates. |
| `npm run live` | The read-only live lookup at `http://127.0.0.1:4175/ui/live.html`. Without a Kite session it opens logged out, and its Log in to Kite link starts prices with no restart; before 09:00 it shows the newest watched list. `--once --symbols A,B` prints one snapshot; `--store` adds cached history; `--tailnet-host NAME.ts.net` with `tailscale serve --bg 4175` opens it privately on your own phone (SPEC.md §16). |

## Daily routine

1. **By 08:45 IST:** log in to Kite on the page the 07:45 morning job opens. From 08:02 it fetches yesterday's final bars and seals the day's calls; from 09:00 it refreshes the lists, the universe and history; from 09:35 it refreshes `data/board.json` with the calls' 09:30 entries.
2. **After the morning job:** run `npm run ui` and open `http://127.0.0.1:4174/ui/board.html` (or the live page's Paper trading link). Setups is the latest seal; Calls lists each call day's calls with their 09:30 entry, latest close or exit, ▲ or ▼ after costs and P&L, the day totals, the overall total, and a folded Details block. A call shows "awaiting entry" until its 09:30 price is read.
3. **In market hours:** `npm run live -- --store supabase` lists the sealed calls with live prices at `http://127.0.0.1:4175/ui/live.html`.
4. **If the login was missed:** run `npm run kite:login`, then `MX_STORE=supabase npm run kite:morning`. The calls still enter at that morning's 09:30 price, labelled with the late seal time.
5. **For the Kite renewal decision (about 5 Nov):** `npm run replay -- --store supabase` (about 3 minutes), then `npm run calls -- --store supabase` to put it in the Calls tab's Details block.

## Honesty rules

- Executed volume, visible orders, chart estimates and reported activity are separate record kinds, and each has its own label.
- A chart zone never reads as orders, and a reported price never becomes a live level.
- Synthetic data always says `Demo data`; `Live` needs a current, observed quote, or an observed book in continuous trading.
- Missing data reads `Unavailable · <reason>`, never zero, and a "no match" must come from a connected source.
- Past comparisons are price changes before costs, with counts; they are never padded, and never wins, probabilities or forecasts.
- Nothing in `src/` reads the clock: every state is computed at an explicit `asOf`.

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
| `src/` | `index.js` (public API), records in `evidence.js`, wording in `text.js` and `display.js`, sources, fixtures; session phases in `session.js`; the slice 3 history modules (`bars.js`, `calendar.js`, `comparison-definition.js`, `features.js`, `matcher.js`, `outcomes.js`, `comparison.js`, `comparison-display.js`, `history-*.js`, `exact.js`); the slice 5 scan (`scan.js`, `rule-sets.js`, `costs.js`, `canonical.js`) and the paper call ledger (`ledger.js`) |
| `ui/` | The slice 2 screen: `model.js` (view model), `sections.js` (evidence sections shared with the lookup), `render.js` (DOM, `textContent` only), `history-render.js` (Past comparisons), `copy.js`, `main.js`, page, fonts, `VERIFICATION.md`, screenshots |
| `ui/live.html`, `ui/live-*.js`, `ui/live.css` | The slice 4 live lookup page |
| `ui/board.html`, `ui/board.js`, `ui/board.css` | The board: Setups and the one Calls view from `data/board.json` |
| `adapters/kite/` | Kite login, account check, dated instrument lists and the F&O-stock universe (`npm run kite:login`, `kite:check`, `kite:instruments`, `kite:universe`; MASTER.md); day candles (`bars:fetch`); the live adapter, stream, store and server (`npm run live`) |
| `adapters/storage/`, `adapters/supabase/`, `adapters/secrets/` | The local and Supabase stores, the PostgREST client, the storage commands, and the hidden-prompt secret and acknowledgement tools (STORAGE.md) |
| `adapters/csv.js`, `adapters/errors.js` | The CSV reader shared with the probe; adapter error codes |
| `jobs/` | `history.js`, `scan.js`, `replay.js` and `calls.js`: the history job, the scan, the replay and the Calls tab (`npm run history`, `scan`, `replay`, `calls`) |
| `storage/migrations/` | `001_init.sql` (schema `market_xray`), `002_scan_calls.sql` (`call_seals`), and their undo files `900_drop.sql` and `902_drop_scan_calls.sql` |
| `test/`, `examples/` | One test file per module plus drift, portability, demo and UI tests; the demo script |
| `STATUS.md`, `SPEC.md`, `DATA_CONTRACT.md` | What exists and what is next; rules and API; records, sources and claims |
| `MASTER.md`, `STORAGE.md` | The instrument master and universe rules; the storage user guide |
| `PROBE_1B.md`, `probe/` | Source feasibility findings and the loader that maps real files into records |
| `TODOS.md`, `PLAN_SLICE1.md` to `PLAN_SLICE4.md` | Deferred work by slice; the reviewed plans and decisions |
