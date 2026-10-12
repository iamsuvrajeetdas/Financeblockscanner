# Market X-Ray — deferred work

Items deferred by the slice 1 review (PLAN_SLICE1.md). Ordered by when they are needed.

## Slice 1b — source feasibility probe (in progress)

- **Done 2026-10-12:** documentation research for every source, checked claim by claim (PROBE_1B.md, `probe/evidence/`). The contract docs and source registry carry the findings. `probe/load.js` maps real files into slice 1 records and names any column that differs.
- **Decided 2026-10-12:** data route is Kite Connect. The Kite instrument list (`npm run kite:instruments`) replaces the Upstox file as the probe's master once `probe/map.js` learns its columns.
- **Blocked on you:** add the Kite secret and redirect URL; decide the audience and storage; download the NSE bulk deals, block deals and CM/F&O bhavcopy files yourself in a browser (PROBE_1B.md, "Decisions needed").
- **Next for code:** teach `probe/map.js` to read the Kite instrument list (tradingsymbol, tick_size in rupees, lot_size, expiry, instrument_type, segment) as the master.
- **Then:** run `probe/load.js` on the files, fix the provisional column names it reports, and record the result in PROBE_1B.md and DATA_CONTRACT.md.
- **Confirm in a browser:** NSE's terms of use and copyright page, the bulk and block column headers, the closing-auction and F&O hours, and whether F&O bhavcopy volume and open interest count contracts or shares.
- **Done when:** one real disclosure row, one daily price row and one F&O row load through the slice 1 constructors as `observed` records, or the exact missing field or permission is recorded in DATA_CONTRACT.md.

## Slice 2 — price-first UI on typed fixtures (done 2026-10-12)

- **Done:** `ui/` renders `displayStatus` on every row, inserts every string with `textContent`, keeps `Demo data` visible, and answers the acceptance check in STATUS.md (not yet). Plan and review amendments: PLAN_SLICE2.md; browser checks: `ui/VERIFICATION.md`.
- **Deferred screen work, by owner:**
  - Sector selector and sector strip, once sector records exist (slice 5). The strip reads unavailable today.
  - "Outside current top five", fewer-than-five wording tied to real gates, and scan coverage counts (slice 5).
  - Price chart with the labelled level and distance to it, once bar records exist (slice 4; distance rules in slice 5).
  - Past comparisons with Last 5 / Last 10 (slice 3).
  - Header freshness and `Live` once an observed source is connected (slice 4). The model already handles a live registry.
- **Small follow-ups:** a browser check of the build-error path in `ui/main.js`; Safari and Firefox runs; a screen-reader pass.
- **For slice 5:** a setup whose reported primary was corrected or withdrawn after it was built makes `buildScreen` throw `invalid_primary` for the whole screen. The scan must rebuild setups at each screen time, or exclude such a setup with a visible reason.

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

## Probe review follow-ups (minor)

Twelve small items, merged from fourteen findings of the last probe review (2026-10-12). None changes a decision.

- **SPEC.md §11 and PROBE_1B.md:** attribute storage terms per broker: Kite's ban on databases and permanent copies is documented; Upstox's general terms forbid storing, and whether they cover API data is inferred; Dhan's forbid harvesting, commercial use and public display, and say nothing about storage.
- **SPEC.md §11 float rule:** cap the tolerance at the smaller of 1% of a tick and 0.5 paise, so whole-paise off-grid prices at ₹1 and ₹5 ticks are not snapped onto the grid; keep the raw float in the record's source reference.
- **src/sources.js:** mark two remaining NSE limitations as reported (sector lists "current only"; holidays "come as circulars"), then regenerate DATA_CONTRACT.md.
- **DATA_CONTRACT.md and PROBE_1B.md:** say the historical-order-data undertaking reportedly bars commercial and trading use and that which products it covers is unknown.
- **probe/map.js, CM rows:** gate the cash Instrument on LastPric only; report an off-grid computed close (ClsPric) as a note, not a blocker.
- **probe/map.js, masters:** warn or refuse a master fetched before the ~06:00 refresh on the 1st of a month.
- **probe/map.js, F&O units:** treat a zero count as no lot-size evidence, and print CONTRADICTS only for a non-multiple when the declared unit is shares.
- **probe/map.js, availability:** check each file's own time against its rows (bucket end, observedAt, publishedAt) before taking the later of it and the master time.
- **probe/map.js, deals:** warn when a row's deal date differs from `--published-on`, and say the publication lag is an upper bound.
- **probe/map.js, F&O fallback:** fall through only on master misses, stop on master-wide errors (tick_month), and attribute assumptions to the row that loaded.
- **probe/load.js:** name unexpected columns for every file (summarised for the wide bhavcopy files), or document that only deal files get this.
- **probe/load.js:** print "(the latest availability time loaded)" only when something loaded.

