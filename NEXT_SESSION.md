# Next session — start here (updated 13 Oct 2026, 20:35 IST)

`main` holds the reviewed build of slices 3 and 4 plus storage: `npm test` passes 498 tests with 0 failures and 0 skipped in UTC, New York and St John's. Details: market-xray/STATUS.md (see "Real-data checks, 13 Oct 2026"), plan of record in market-xray/plans/slices-3-4/.

## Built and proven on real data
- Kite master and the 213-stock F&O universe; live feed parser and mapping (447/447 real packets); after-hours books read Market closed.
- Supabase storage, locked down (RLS 7/7, publishable key blocked); 1,55,786 daily bars for 213 stocks; past comparisons for 213 stocks.
- Live stock lookup (`npm run live -- --store supabase`, http://127.0.0.1:4175/ui/live.html) with real history.
- Morning job: weekdays 07:45 IST Terminal window, Kite login page, Mac notification and iMessage; after login it refreshes lists and the universe after 09:00 (`npm run kite:morning`; remove with `node adapters/kite/morning.js --uninstall`).

## Next steps, in order
0. **The user's new task: daily call ledger, after slice 5.** Decisions of 13 Oct (market-xray/plans/call-ledger/TASK.md): build slice 5 first (qualification gates, ranking, full-universe scan, five buying and five selling setups), then the ledger that seals those as daily calls; the ledger is a **tab on the main screen** with calls, correct/incorrect, per-call P&L and cumulative return; private forward-only paper record by default (confirm). Run `/autoplan` on slice 5 plus the ledger together, starting from the unreviewed draft market-xray/CALL_LEDGER_SPEC.md; update the teardown block (Archive A of ORDERFLOW_KNOWLEDGE_BASE.md in this repo).
1. **Check the first morning run (14 Oct 07:45)** and log in; then run `npm run bars:fetch -- --store supabase` and `npm run history -- --store supabase --universe`, and read the first real close check for 12/13 Oct (matches, differs or unchecked). Consider adding these two to the morning refresh.
2. **Market hours:** `npm run live -- --store supabase` through pre-open, the session and the closing auction; record the exchange-time lag, packets per second, crossed books in auctions, and phases (verification list in plans/slices-3-4/COMMON.md).
3. **Volume context and chart zones from real bars:** rows still read "Volume · Unavailable · not loaded" and "Chart zone · not loaded"; build VolumeContext (relative volume) and a declared zone rule from the stored bars.
4. **Slice 5:** qualification gates, ranking, the full-universe scan feeding five buying and five selling setups, sector context, background monitoring.
5. **Real bulk/block deals** once the NSE files are downloaded; price chart; options later.
6. Decide on Upstox's one-year Analytics Token (no daily login) versus Kite.

## Waiting on the user
- Log in to Kite when the 07:45 reminder appears (session ends 06:00 IST).
- NSE bulk/block deal CSVs and bhavcopies; optional written permission from Zerodha for stored data; renew Kite by 12 Nov 2026.
- Upstox decision.
