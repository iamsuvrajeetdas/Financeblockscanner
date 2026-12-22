# Market X-Ray

A read-only scanner for Indian stocks (NSE) that shows exact price levels and keeps four kinds of evidence apart: executed volume, visible orders, chart estimates and reported institutional activity. It is meant to show up to five buying and five selling setups across a chosen universe, with the last 5 or 10 comparable same-stock episodes and their outcomes after 1, 3 and 5 trading days. Sectors are context only. Futures volume and open interest are context; options come later.

**Next session: start with [HANDOFF.md](HANDOFF.md).**

## How it works

```mermaid
flowchart TD
  S[Synthetic test data today, Kite market data once loaded] --> C[Evidence contract and typed core]
  C --> V[Executed volume]
  C --> O[Visible orders]
  C --> E[Chart estimates]
  C --> I[Reported institutional activity]
  V --> U[Screen with exact price levels, four kinds kept apart]
  O --> U
  E --> U
  I --> U
```

No real market data has been loaded yet. The scanner is read-only.

## Status

| Part | State |
|---|---|
| Evidence contract and typed core (slice 1) | Built and tested on synthetic data |
| Source feasibility probe (slice 1b) | Documentation research done; loading real rows waits on downloads and decisions ([PROBE_1B.md](market-xray/PROBE_1B.md)) |
| Kite Connect tooling | Login, session, account check, instrument lists, the daily 213-stock F&O universe, a morning login job, daily-bar fetch and the live lookup built. The Kite app is the Connect type with historical data (paid until 12 Nov 2026). Login and the instrument-list download have run for real; the universe, daily-bar, history and live commands have run only against fakes in tests (a read-only market-hours check on 13 Oct ran the WebSocket parser on the live feed from a scratch script) |
| Price-first UI (slice 2) | Built on synthetic demo setups in `market-xray/ui/`. The old FIELD v3 prototype stays in `orderflow-ui/` as a reference |
| Instrument master, private storage, same-stock history and live lookup (slices 3 and 4) | Built on branch `wip/slices-3-4` and tested on synthetic inputs: 498 tests pass, 0 skipped, in each of three time zones. Not yet run on real data ([STATUS.md](market-xray/STATUS.md)) |
| Qualification gates, ranking and the full-universe scan (slice 5) | Specified, not built |

No real market data has been loaded, no historical outcomes have been calculated, and nothing has been purchased, deployed or traded.

## Quick start

Needs Node 22 or later. No dependencies, no install step. Scripts are POSIX-only.

```bash
cd market-xray
npm test
npm run demo
npm run ui
```

`npm test` runs every test under UTC, New York and St John's time. `npm run demo` prints each synthetic fixture as it would read on screen. `npm run ui` serves the slice 2 screen at `http://127.0.0.1:4174/ui/` (stop it with Ctrl-C); it does not load from `file://`. The commands that use real data (`kite:instruments`, `kite:universe`, `kite:morning`, `storage:*`, `bars:fetch`, `history`, `live`) are listed in [market-xray/README.md](market-xray/README.md).

To look at the old prototype, serve `orderflow-ui/` over HTTP (ES modules do not load from `file://`) and open the page, for example:

```bash
python3 -m http.server 4173 --bind 127.0.0.1 --directory orderflow-ui
```

## Kite Connect setup

1. In the Kite developer console, set the app's redirect URL to `http://127.0.0.1:8765/kite/callback` and leave the postback URL empty.
2. Put your keys in `~/.config/market-xray/kite.env`, outside the repository, as `KITE_API_KEY=` and `KITE_API_SECRET=` lines. Never commit them or paste them into chat.
3. From `market-xray/`, run `npm run kite:login`, open the printed link and log in to Kite yourself. Then `npm run kite:check` and `npm run kite:instruments`.

Kite tokens expire at 06:00 IST every day, so log in each morning. Quotes, depth, WebSockets and candles need the app's Connect type; the free Personal type allows login and account checks only.

## Honesty rules

- Executed volume, visible orders, chart estimates and reported activity are separate record kinds with separate labels.
- A chart zone never reads as orders, and a reported price never becomes a live level.
- Synthetic data always says `Demo data`; `Live` needs a current, observed book or quote.
- Missing data reads `Unavailable · <reason>`, never zero.
- No code reads the clock, and no LLM is called in scanning or ranking.

## Where things are

| Path | What it holds |
|---|---|
| [HANDOFF.md](HANDOFF.md) | Handover for the next session: state, decisions pending, next steps, rules |
| `market-xray/` | The product code: evidence core (`src/`), tests, probe loader (`probe/`), Kite tooling (`adapters/kite/`) |
| `market-xray/STATUS.md`, `SPEC.md`, `DATA_CONTRACT.md` | What exists; rules and public API; records, sources and claims |
| `market-xray/PROBE_1B.md`, `TODOS.md`, `PLAN_SLICE1.md` to `PLAN_SLICE4.md`, `MASTER.md`, `STORAGE.md` | Source findings; deferred work by slice; the reviewed plans |
| `market-xray/ui/` | The slice 2 screen: view model, renderer, page, fonts, `VERIFICATION.md` and screenshots |
| `orderflow-ui/` | The FIELD v3 prototype and `DESIGN.md`, the target UI spec |
| `CLAUDE_BUILD_HANDOFF.md`, `MARKET_XRAY_*.md`, `ORDERFLOW_KNOWLEDGE_BASE.md` | The original product handoff, fundamentals, review and knowledge base |
