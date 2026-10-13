# Market X-Ray — handover for the next session

Written 2026-10-12, updated 2026-10-13 after the slices 3–4 build. Repository: `git@github.com:iamsuvrajeetdas/Financeblockscanner.git` (private, branch `main`). Local path: `/Users/suvrajeet/Documents/New project/Market-X-Ray-Fresh-Session-Handoff/`.

## Paste this into the new session

```text
Continue the Market X-Ray build in /Users/suvrajeet/Documents/New project/Market-X-Ray-Fresh-Session-Handoff
(GitHub: iamsuvrajeetdas/Financeblockscanner, branch main).

Read in order:
1. HANDOFF.md
2. market-xray/STATUS.md (what exists, what is verified only by tests, and the user's next steps)
3. market-xray/SPEC.md (sections 1, 4, 5, 11 and 13-16)
4. market-xray/DATA_CONTRACT.md, market-xray/MASTER.md and market-xray/STORAGE.md
5. orderflow-ui/DESIGN.md before any UI work
Consult CLAUDE_BUILD_HANDOFF.md, market-xray/PLAN_SLICE1.md to PLAN_SLICE4.md, PROBE_1B.md and
market-xray/probe/evidence/ only for a specific question.

Preserve the confirmed scope:
- Stocks first; futures volume and open interest as context; options later.
- Monitor the chosen universe; show up to five qualifying buying and five selling setups.
- Make exact price levels and volume clear.
- Keep executed volume, visible orders, chart estimates and reported institutional activity separate.
- Show the last 5/10 comparable same-stock episodes and outcomes after 1, 3 and 5 trading days.
- Keep sectors as context, without automatic ranking effects.

Rules: do not purchase services, deploy or place trades. Never put API keys, secrets or tokens in the
repository or in chat. Never force-push. Keep missing data visibly unavailable. No LLM calls in scanning
or ranking. Do not restart broad discovery.

First run `cd market-xray && npm test` (expect 498 passing tests and 0 skipped in each of three time
zones). Then summarise the state in a few lines and continue with the first unblocked item in HANDOFF.md
"Next steps".
```

## Where things stand

- **Slice 1, evidence core: done.** Typed, validated, deep-frozen evidence records with honest wording, synthetic fixtures, and drift, portability and demo tests. Two adversarial review rounds and a mutation check were applied. Details: `market-xray/STATUS.md`.
- **Slice 1b, source probe: research done, real rows pending.** Every broker's documentation was read; NSE pages blocked automated access, so NSE facts are *reported* (from search excerpts) and need confirming in a browser. `probe/load.js` maps real files into slice 1 records and reports rejected rows by file line. Findings and contract conflicts: `market-xray/PROBE_1B.md`.
- **Data route: Kite Connect, connected 2026-10-12.** The Kite app (FINANCETX) is the **Connect** type with historical chart data, paid until **12 Nov 2026**. Login, `kite:check` (market data available) and `kite:instruments` all worked on 12 Oct: `market-xray/data/kite/` (gitignored) holds that day's NSE list (10,360 instruments) and NFO list (37,386; 653 futures). Real ticks vary by price band (₹0.01, ₹0.05, ₹0.10 and more). Log in each morning with `npm run kite:login`; the session ends at 06:00 IST.
- **Build of 12–13 Oct: slices 3 and 4, the instrument master and private storage, built and integrated; real runs pending.** Kite lists are saved by validity date and a daily 213-stock F&O universe is sealed (`kite:instruments`, `kite:universe`; MASTER.md). Daily bars go to a private store, local or Supabase (`storage:ack`, `storage:check`, `bars:fetch`; STORAGE.md). The same-stock history engine (rule `hist-daily-1`, frozen 2026-10-13 00:00 IST) caches comparisons (`npm run history`), and the read-only live lookup serves `ui/live.html` (`npm run live`). All of it passes its tests on synthetic inputs (498 tests, 0 skipped, in each of three time zones, after the cross-cutting review's fixes of 13 Oct; `market-xray/STATUS.md` › Review). None of the new npm commands has yet run against Kite or Supabase; the lead's read-only market-hours check on 13 Oct ran the WebSocket parser and record mappers on the live feed (447 of 447 packets mapped, 0 refused, 0 crossed; `NEXT_SESSION.md`). Details and what each first run must confirm: `market-xray/STATUS.md`.
- **Slice 2, price-first UI: built on synthetic fixtures.** `market-xray/ui/` renders the DESIGN.md screen from slice 1 records: two lists, the exact primary level, its evidence and status on every row, a notice that says the demo setups are not qualified, not ranked and from no scan, and a detail with every level and evidence section. Run `npm run ui` in `market-xray/` and open `http://127.0.0.1:4174/ui/`. Plan, review amendments and acceptance: `market-xray/PLAN_SLICE2.md`; browser checks and screenshots: `market-xray/ui/VERIFICATION.md`. `orderflow-ui/` stays as the FIELD v3 reference.

## Decisions waiting on the user

1. **Plan approval.** The slice 1 autoplan gate is still open: taste items d1–d9 took their defaults, and approval item `plan1` is pending. Reply grammar: `all`, tokens such as `d6b plan1a`, or `all except d6b`.
2. **Kite secret and redirect.** Done 2026-10-12: key, regenerated secret and redirect URL set; the secret was entered through a hidden prompt, never stored in the repository.
3. **Kite app type.** Done 2026-10-12: Connect with historical chart data, renewing 12 Nov 2026 (the user's subscription).
4. **Audience and storage.** Decided 2026-10-12: a private tool, with private Supabase storage (project `zvxgvakamywpuqpwxjij`) or local files, acknowledged by the user with `npm run storage:ack`. Written permission from Zerodha is still not held; asking for it is in `market-xray/TODOS.md`.
5. **Manual NSE files.** One day's bulk and block deal CSVs and the same day's CM and F&O UDiFF bhavcopies, downloaded by the user in a browser into an empty folder.
6. **Browser confirmations.** NSE's terms of use and copyright page; the bulk and block column headers; the closing-auction and F&O hours; whether F&O bhavcopy volume and open interest count contracts or shares.
7. **Supabase access.** The one-time dashboard steps (region, migration 001, exposed schema) and `npm run storage:ack` in your own terminal; listed in `market-xray/STATUS.md`, "Next step".

## Next steps, in order

1. **Slice 2: done 2026-10-12.** Acceptance answer: not yet (STATUS.md). Deferred screen work is listed in TODOS.md.
2. **Kite login: done 2026-10-12.** **The probe reads the Kite lists: done in the 12–13 Oct build** (MASTER.md).
3. **Slice 4, live adapter: built 2026-10-13; real runs pending.** See steps 5 and 6.
4. **Slice 3, history engine: built 2026-10-13; real runs pending.** Storage was decided (decision 4); see step 5.
5. **Supabase access (decision 7), then the first real runs.** Follow `market-xray/STATUS.md`, "Next step": the dashboard steps and `storage:ack`, then each trading day after 09:00 IST `kite:login`, `kite:instruments`, `kite:universe`, `bars:fetch` and `history`, and `npm run live` in market hours. The 13 Oct close check decides whether Kite's day candle carries the official close.
6. **Market-hours checklist.** Session phases, crossed books, exchange-time rounding, the 50 ms build budget and the closing auction (STATUS.md and PLAN_SLICE4.md). Then flip quotes, depth and daily bars to verified in `src/sources.js`.
7. **Load real rows (after decision 5).** Run `probe/load.js` on the NSE files, fix the provisional column names it reports, and record the outcome in `PROBE_1B.md` and `DATA_CONTRACT.md`. One real disclosure row, one daily price row and one F&O row closes slice 1b.
8. **Follow-ups.** The open low-severity findings from the build and the minor probe items are listed in `market-xray/TODOS.md`.

## Working notes

- **Tests:** `cd market-xray && npm test` runs UTC, New York and St John's passes; one file: `TZ=UTC node --test test/<file>.test.js`. Node 22, no dependencies.
- **Docs stay in step with code.** `DATA_CONTRACT.md`'s sources table is generated from `src/sources.js` and checked by `test/contract-drift.test.js`, which also checks SPEC.md's Public API table, error codes, glossary and rule ids. New test prefixes need a row in SPEC.md §1.
- **Secrets:** Kite key, secret and session live in `~/.config/market-xray/` (mode 600). `data/` (instrument downloads) is gitignored.
- **Git:** this folder is its own repository. The parent `New project` folder is a separate repository of unrelated work: never commit or push from it. GitHub CLI is signed in as `iamsuvrajeetdas` over SSH; commits use the account's no-reply address and end with a `Co-Authored-By` line.
- **Preview:** the slice 2 screen runs with `npm run ui` from `market-xray/` (Python's built-in server on 127.0.0.1:4174; open `/ui/`). It does not load from `file://`. The old prototype runs from a launch entry named `field-v3-prototype` in this Mac's `NEW Pro/.claude/launch.json` (machine-specific).
- **Not proven yet:** no daily bar has been fetched, nothing has been stored, no historical outcome has been calculated on real data, and `npm run live` has not run on real data. Real quotes and books were built only by the lead's read-only market-hours check of the parser and mappers on 13 Oct (`NEXT_SESSION.md`). Only the Kite instrument list is verified (12 Oct 2026). The slice 2 screen shows synthetic demo setups and demo history only. The prototype's old 47 checks say nothing about the new code.
- **Secrets, storage:** the Supabase URL and keys live in `~/.config/market-xray/supabase.env` (mode 600) and the storage acknowledgement in `storage.env`; `*.env` is gitignored at the repository root. Tests can never reach the real settings folder, Kite or Supabase.
