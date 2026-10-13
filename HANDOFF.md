# Market X-Ray — handover for the next session

Written 2026-10-12. Repository: `git@github.com:iamsuvrajeetdas/Financeblockscanner.git` (private, branch `main`). Local path: `/Users/suvrajeet/Documents/New project/Market-X-Ray-Fresh-Session-Handoff/`.

## Paste this into the new session

```text
Continue the Market X-Ray build in /Users/suvrajeet/Documents/New project/Market-X-Ray-Fresh-Session-Handoff
(GitHub: iamsuvrajeetdas/Financeblockscanner, branch main).

Read in order:
1. HANDOFF.md
2. market-xray/STATUS.md
3. market-xray/SPEC.md (sections 1, 4, 5 and 11)
4. market-xray/DATA_CONTRACT.md and market-xray/PROBE_1B.md
5. orderflow-ui/DESIGN.md before any UI work
Consult CLAUDE_BUILD_HANDOFF.md, market-xray/PLAN_SLICE1.md and market-xray/probe/evidence/ only for a specific question.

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

First run `cd market-xray && npm test` (expect 230 passing tests in each of three time zones). Then
summarise the state in a few lines and continue with the first unblocked item in HANDOFF.md "Next steps".
```

## Where things stand

- **Slice 1, evidence core: done.** Typed, validated, deep-frozen evidence records with honest wording, synthetic fixtures, and drift, portability and demo tests. Two adversarial review rounds and a mutation check were applied. Details: `market-xray/STATUS.md`.
- **Slice 1b, source probe: research done, real rows pending.** Every broker's documentation was read; NSE pages blocked automated access, so NSE facts are *reported* (from search excerpts) and need confirming in a browser. `probe/load.js` maps real files into slice 1 records and reports rejected rows by file line. Findings and contract conflicts: `market-xray/PROBE_1B.md`.
- **Data route: Kite Connect, connected 2026-10-12.** The Kite app (FINANCETX) is the **Connect** type with historical chart data, paid until **12 Nov 2026**. Login, `kite:check` (market data available) and `kite:instruments` all worked on 12 Oct: `market-xray/data/kite/` (gitignored) holds that day's NSE list (10,360 instruments) and NFO list (37,386; 653 futures). Real ticks vary by price band (₹0.01, ₹0.05, ₹0.10 and more). Log in each morning with `npm run kite:login`; the session ends at 06:00 IST.
- **Slice 2, price-first UI: built on synthetic fixtures.** `market-xray/ui/` renders the DESIGN.md screen from slice 1 records: two lists, the exact primary level, its evidence and status on every row, a notice that says the demo setups are not qualified, not ranked and from no scan, and a detail with every level and evidence section. Run `npm run ui` in `market-xray/` and open `http://127.0.0.1:4174/ui/`. Plan, review amendments and acceptance: `market-xray/PLAN_SLICE2.md`; browser checks and screenshots: `market-xray/ui/VERIFICATION.md`. `orderflow-ui/` stays as the FIELD v3 reference.

## Decisions waiting on the user

1. **Plan approval.** The slice 1 autoplan gate is still open: taste items d1–d9 took their defaults, and approval item `plan1` is pending. Reply grammar: `all`, tokens such as `d6b plan1a`, or `all except d6b`.
2. **Kite secret and redirect.** Done 2026-10-12: key, regenerated secret and redirect URL set; the secret was entered through a hidden prompt, never stored in the repository.
3. **Kite app type.** Done 2026-10-12: Connect with historical chart data, renewing 12 Nov 2026 (the user's subscription).
4. **Audience and storage.** Kite's terms bar databases and permanent copies of API content, history included, unless Zerodha permits it. Is Market X-Ray a private tool for the user alone, and how will stored history (slice 3) be permitted?
5. **Manual NSE files.** One day's bulk and block deal CSVs and the same day's CM and F&O UDiFF bhavcopies, downloaded by the user in a browser into an empty folder.
6. **Browser confirmations.** NSE's terms of use and copyright page; the bulk and block column headers; the closing-auction and F&O hours; whether F&O bhavcopy volume and open interest count contracts or shares.

## Next steps, in order

1. **Slice 2: done 2026-10-12.** Acceptance answer: not yet. The screen reads clearly, but nothing on it is real, qualified or ranked (STATUS.md). Deferred screen work is listed in TODOS.md.
2. **Kite login: done 2026-10-12.** Next, teach `probe/map.js` to take the Kite instrument list in `data/kite/` as the master, in place of the Upstox file it reads today (Zerodha's docs recommend storing that list, which suits dated tick snapshots). Unblocked now.
3. **Load real rows (after decision 5).** Run `probe/load.js` on the NSE files, fix the provisional column names it reports, and record the outcome in `PROBE_1B.md` and `DATA_CONTRACT.md`. One real disclosure row, one daily price row and one F&O row closes slice 1b.
4. **Slice 4: first live adapter (unblocked: Connect is active).** Kite WebSocket full mode (exact integer paise) into `Quote` and `LiquiditySnapshot`, following SPEC.md §11. Confirm the closing-auction session model first: it may change bucket ends for F&O stocks.
5. **Slice 3: history engine (after decision 4).** Resolve storage permission before persisting any broker history.
6. **Minor review follow-ups.** Twelve small items from the last probe review are listed in `market-xray/TODOS.md`; they are unblocked, as is teaching `probe/map.js` the Kite instrument-list columns from Zerodha's documentation before the first real download.

## Working notes

- **Tests:** `cd market-xray && npm test` runs UTC, New York and St John's passes; one file: `TZ=UTC node --test test/<file>.test.js`. Node 22, no dependencies.
- **Docs stay in step with code.** `DATA_CONTRACT.md`'s sources table is generated from `src/sources.js` and checked by `test/contract-drift.test.js`, which also checks SPEC.md's Public API table, error codes, glossary and rule ids. New test prefixes need a row in SPEC.md §1.
- **Secrets:** Kite key, secret and session live in `~/.config/market-xray/` (mode 600). `data/` (instrument downloads) is gitignored.
- **Git:** this folder is its own repository. The parent `New project` folder is a separate repository of unrelated work: never commit or push from it. GitHub CLI is signed in as `iamsuvrajeetdas` over SSH; commits use the account's no-reply address and end with a `Co-Authored-By` line.
- **Preview:** the slice 2 screen runs with `npm run ui` from `market-xray/` (Python's built-in server on 127.0.0.1:4174; open `/ui/`). It does not load from `file://`. The old prototype runs from a launch entry named `field-v3-prototype` in this Mac's `NEW Pro/.claude/launch.json` (machine-specific).
- **Not proven yet:** no real market data has been loaded, no historical outcomes calculated, no provider verified. The slice 2 screen shows synthetic demo setups only. The prototype's old 47 checks say nothing about the new code.
