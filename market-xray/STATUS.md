# Market X-Ray — status

Updated 2026-10-12. Contract version `1`.

## Milestone 1: open

The evidence contract and typed evidence core are built and tested on synthetic data. The milestone is not complete. The handoff requires one real instrument and one authentic reported institutional record, and no real source is connected. Missing evidence:

- a real disclosure row loaded as an `observed` `InstitutionalActivity`;
- a real depth snapshot loaded as an `observed` `LiquiditySnapshot`;
- a participant-classification source (none chosen, so the institutional label stays rare).

## Implemented in slice 1

- Exact decimal prices, typed quantities, strict IST timestamps and dated tick schedules.
- Nine record constructors with declared fields (`RECORD_FIELDS`), hindsight checks and deep freezing.
- Typed primary levels that keep book, zone and reported prices apart.
- Evidence states with correction chains, withdrawals and fixed precedence.
- Display wording from one module: labels, evidence lines, `Demo data` and `Live` rules.
- A source registry with honest statuses: `fixture` is synthetic, the other 12 sources are not connected.
- Synthetic fixtures for every DESIGN.md §9 state this slice owns, plus two setup candidates.
- SPEC.md, DATA_CONTRACT.md and drift, portability and demo tests.

## Proposed, not implemented

UI (slice 2), historical comparisons (slice 3), real adapters and background monitoring (slice 4), qualification gates, ranking and the full-universe scan (slice 5). Freshness ages in `PROPOSED_POLICY` are proposed and unvalidated. See SPEC.md §9.

## Source access

No source is connected and no provider is verified. Nothing was purchased, downloaded or deployed. The slice 1b probe (PROBE_1B.md) read every broker candidate's documentation. NSE and NSE Indices pages were blocked, so NSE findings come from search excerpts and need confirming in a browser:

- **NSE** blocks automated clients. Its terms reportedly bar automated collection and copying without permission, and no personal-use permission was found.
- **Broker APIs** (Kite ₹500 a month, DhanHQ ₹499 a month plus taxes, Upstox free) need your own account. Their terms bar public display and stored copies, history included, without the broker's permission.
- **Exact traded volume** needs a paid NSE licence, reportedly with use limits.

See the DATA_CONTRACT.md sources table.

## Checks

```bash
npm test
```

| Pass | Time zone | Tests | Result |
|---|---|---|---|
| 1 | UTC | 191 | pass |
| 2 | America/New_York | 191 | pass |
| 3 | America/St_Johns | 191 | pass |

The full run takes under 2 seconds. `npm test` does not type-check; `jsconfig.json` gives editor hints only. The FIELD v3 prototype's 47 checks test the old synthetic UI and say nothing about this code.

## Review

An adversarial review checked the code and documents through five lenses: honesty of wording, time and hindsight, plan conformance, input hardening, and document accuracy. Each finding then faced a skeptic trying to refute it. 41 findings survived, about 30 distinct issues once duplicates merged. The largest were volume freshness following the calendar date instead of age, setups accepting a superseded report held in their own evidence, and missing-data lines able to say "no match" for a disconnected source. A second round re-ran every reproduction against the fixed code and hunted regressions in the fixes; its 27 confirmed leftovers, all minor but one, are fixed too. A mutation check then reverted 12 key fixes one at a time, and a test failed for each. One design gap is deferred: crossed order books are accepted until slice 4 marks the session phase (TODOS.md).

## Next step

Data route chosen 2026-10-12: Kite Connect. The app is currently the free Personal type; market data needs the Connect type (500 credits per 30 days), which is your decision. Local redirect URL `http://127.0.0.1:8765/kite/callback`; no postback URL, because Market X-Ray places no orders. Keep the API key and secret out of the repository and out of chat.

Kite tooling is built (`adapters/kite/`): `npm run kite:login` prints the Kite login link and catches the redirect, `npm run kite:check` confirms the session and whether market data is allowed, and `npm run kite:instruments` saves the dated instrument list to the gitignored `data/` folder. The current app is the free Personal type, which has no quotes, depth, WebSockets or candles; market data needs the app switched to Connect.

Next, in order (details in ../HANDOFF.md): build the slice 2 UI on the synthetic fixtures, which is unblocked now; after you add the Kite secret, run the Kite login and teach the probe to use the Kite instrument list; after you download the NSE files, load real rows with `node probe/load.js` to close slice 1b.

## Contract change log

| Version | Change |
|---|---|
| `1` | First contract: nine record kinds, `RECORD_FIELDS`, `sourceVersion` and `supersedesSourceVersion` for corrections. Tightened during review before any release: unit and segment checks, `sourceConnection` on "source answered" Unavailable values, futures expiry. |
