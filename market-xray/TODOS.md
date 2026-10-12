# Market X-Ray — deferred work

Items deferred by the slice 1 review (PLAN_SLICE1.md). Ordered by when they are needed.

## Slice 1b — source feasibility probe (in progress)

- **Done 2026-10-12:** documentation research for every source, checked claim by claim (PROBE_1B.md, `probe/evidence/`). The contract docs and source registry carry the findings. `probe/load.js` maps real files into slice 1 records and names any column that differs.
- **Blocked on you:** choose a data route and an audience; download the NSE bulk deals, block deals and CM/F&O bhavcopy files yourself in a browser; approve the Upstox instrument file download (PROBE_1B.md, "Decisions needed").
- **Then:** run `probe/load.js` on the files, fix the provisional column names it reports, and record the result in PROBE_1B.md and DATA_CONTRACT.md.
- **Confirm in a browser:** NSE's terms of use and copyright page, the bulk and block column headers, the closing-auction and F&O hours, and whether F&O bhavcopy volume and open interest count contracts or shares.
- **Done when:** one real disclosure row, one daily price row and one F&O row load through the slice 1 constructors as `observed` records, or the exact missing field or permission is recorded in DATA_CONTRACT.md.

## Slice 2 — price-first UI on typed fixtures

- Render `displayStatus` on every row, so synthetic data is marked per row, not only in the header.
- Insert every display string with `textContent`, never as HTML.
- Acceptance check: "Would I use this over my broker app plus a free bulk-deal screen?"
- **Priority:** P1. **Depends on:** slice 1, slice 1b.

## Slice 4 — first real adapter

- Catch `ContractError` per record, log `{kind, field, code}`, and exclude the row with a visible reason instead of failing the whole load.
- Set a validation and deep-freeze budget per live depth tick before streaming real depth.
- Records do not survive `structuredClone` or `postMessage` with their validated status; a background worker must call `reviveRecord` on receipt.
- Follow SPEC.md §11 adapter rules (depth coverage, clock, float prices, offsets, units).
- Confirm the closing-auction session model and update bucket ends before any live volume ratio.
- Mark the session phase on depth snapshots. Slice 1 accepts crossed books because pre-open auction books can cross; continuous-session crossed books should then be rejected.
- **Priority:** P1. **Depends on:** a provider decision by the user.

## Slice 5 — qualification gates and scan

- `SetupCandidate` exclusion reasons, owned by `ScanSnapshot`.
- Expired-zone and stale-evidence exclusions as gate rules.
- `Price` distance calculations for "near level" reasons.
- The rule that picks a `LiquiditySnapshot` level (the selector is explicit in slice 1).
- Pre-index correction versions by `sourceEventId` before the full-universe scan, so `related` lookups stay linear.
- **Priority:** P2. **Depends on:** slices 2–4.
