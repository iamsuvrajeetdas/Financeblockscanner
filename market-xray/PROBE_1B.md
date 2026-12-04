# Slice 1b — source feasibility probe

Run 2026-10-12. Contract version `1`. Evidence: `probe/evidence/` (five fact sheets, each checked claim by claim by a second agent). Facts read directly from a page are *documented*. Facts from search excerpts of blocked NSE pages, or from recall, are *reported* and need a person to confirm them in a browser.

## Result

The contract can be filled, but not from free automated NSE access, and not without decisions only you can make.

- **NSE blocks automated clients.** www.nseindia.com and nsearchives refused every request, and archives.nseindia.com returned errors for the data files we need; niftyindices.com refused too. NSE's terms, seen only in search excerpts, reportedly ban scraping and automated collection and require prior written permission to copy or reproduce. No personal-use permission was found, so whether files you download by hand may be stored or loaded into a tool is unknown.
- **Broker APIs need your own account and restrict storage.** Kite Connect costs ₹500 a month per API key, DhanHQ data APIs ₹499 a month plus taxes, and Upstox data APIs are free. All need a trading account and a token renewed daily, except Upstox's analytics token. Kite's terms bar databases and permanent copies of all API content, historical candles included, unless Zerodha permits it; Zerodha's docs do recommend storing the daily instrument list. Upstox's and Dhan's general terms forbid storing or commercial use without consent. A private tool that only displays live data on your own account fits; stored history (slice 3) needs written broker permission or a licence.
- **Licensed NSE data is expensive and restricted (reported).** Real-time feeds reportedly cost about ₹24–53 lakh a year; historical trade data about ₹1.1 lakh a year per site. The historical-data undertaking reportedly bars commercial use and trading platforms, and showing derived data to others needs a separate agreement. Historical Order & Trade data reportedly releases full trades 30 days after the trade date; the lag for the cheaper Historical Trade data product is unknown. Confirm with marketdata@nse.co.in before choosing this route.
- **No classification source was found for bulk or block deal clients.** NSE's FII/DII report reportedly gives category totals only. The institutional label will stay rare, as SPEC.md already says.

## What each source can supply

| Source id | Best route found | Contract fit | Status |
|---|---|---|---|
| `institutional-disclosures` | NSE bulk and block deal files, downloaded by a person | Recalled columns: client name, side, quantity, one combined trade-price or weighted-average column, date. No row id or ISIN known; no publication time. Rows may change after release. | recalled and reported |
| `participant-classification` | none found | No per-client classification found anywhere. | reported |
| `depth` | Kite (5 levels), Upstox (5; 30 with Plus), DhanHQ | Price, quantity, orders per level (Upstox dropped order counts in Oct 2024). No truncation flag. Kite exchange time is whole seconds. Upstox's tick time has an undocumented clock. | documented |
| `depth`, DhanHQ detail | DhanHQ 20 or 200 levels | No timestamp at all, and bid and ask arrive in separate packets, so it cannot build a `LiquiditySnapshot` without guessing. Its 5-level feed sends float32 prices, which most prices fail to convert exactly. Whether the ₹499 plan includes 20/200 levels is inferred. Quotas: 50 instruments per socket at 20 levels, 1 at 200 levels, 5 sockets. | documented |
| `quotes` | Same brokers | Last price and last-trade time. REST prices are JSON floats; Kite's WebSocket gives exact integer paise. | documented |
| `daily-bars` | NSE UDiFF common bhavcopy (CM), downloaded by a person; broker day candles | Open, high, low, close, last price, volume per day. No last-trade time. Column names unconfirmed. Kite day candles may be partial until an undocumented time after the close. | reported |
| `intraday-bars` | Broker candle APIs | Minute candles: Upstox from Jan 2022, Dhan 5 years, Kite per forum reports. Upstox candle timestamps mark the start. | documented |
| `futures-eod` | NSE UDiFF F&O bhavcopy; broker candles with OI | Volume and open interest per named contract. Units undocumented for every source: Kite's example values suggest shares; Upstox's live feed calls volume contracts. | inferred |
| `trade-level-volume` | NSE Data & Analytics, licensed | Trade-level files with jiffy timestamps (about 15 µs). Release lag and cost as above. | reported |
| `instrument-master` | Kite instrument list (adopted 2026-10-12) | Current tick size and lot size only, with no ISIN or series column, so `tickSchedule` comes from our own dated daily lists under the month rule (MASTER.md). Kite is the one source whose docs recommend storing its list. Upstox's JSON and Dhan's scrip master were the alternatives. | verified 2026-10-12 |
| `trading-calendar` | NSE holiday circular | Reportedly 15 weekday holidays in 2026, Muhurat on Sun 8 Nov and a Sunday live session on 1 Feb. No machine-readable feed found. | reported |
| `corporate-actions` | NSE corporate actions page | Reportedly symbol, free-text purpose, ex-date; no adjustment factor seen. | reported |
| `sector-membership` | niftyindices constituent lists | Current lists only; no point-in-time history found. | reported |

## Contract conflicts found

1. **Session hours (reported, high priority).** NSE reportedly started a Closing Auction Session on 3 Aug 2026 for stocks with derivatives: continuous trading would end at 15:15, the auction run to about 15:35, a post-close session 15:50–16:00, and equity derivatives trade until 15:40. SPEC.md's single 09:15–15:30 session, with every full-session bucket ending at 15:30, would then be wrong for exactly the F&O stocks the scanner cares about. Confirm before any live volume ratio.
2. **Depth truncation.** No provider sends a truncation flag; books come at a fixed level count with empty levels zero-filled. The contract still works: `truncated` is the source's flag against the promised level count, so an adapter sets `expected` to that count and `truncated` to false unless the source flags it, and drops zero-filled levels.
3. **Exchange time.** A book with no exchange time (Dhan 20/200 levels) cannot load: the contract requires one and forbids guessing. Whole-second times (Kite) can fall after a receive time stamped by our clock; adapters need a synchronised clock and must reject, not adjust, such a book.
4. **Prices as floats.** Broker REST and candle prices are float64; Dhan's feed prices are float32, which is not exact for most prices. SPEC.md §11 now proposes accepting a float only within 1% of a tick of a grid price, which covers both, and rejecting anything else. Kite's WebSocket integer paise map exactly.
5. **Times without an offset.** Kite REST times have no offset and Kite candles use `+0530`; adapters must normalise to `+05:30`.
6. **Bulk deal price.** One combined trade-price or weighted-average column means bulk rows map to `priceSemantics: 'ambiguous'`. Block rows are probably single trades, but that is unconfirmed, so they stay `ambiguous` too.
7. **Deal identity and corrections.** No row id is known, and NSE's disclaimer reportedly says rows can change at members' request after release. Derived ids by file line are not stable across re-downloads; `correctionsLinkable` must be false, and an adapter must re-fetch and compare.
8. **Daily bars and quotes.** A bhavcopy has no last-trade time, so it cannot honestly fill `Quote.exchangeTime`. The probe loads a daily row as an `Instrument` plus a full-session `VolumeContext` instead.
9. **Tick sizes (reported).** NSE reportedly set price-band ticks from 15 Apr 2025 (₹0.01 below ₹250, ₹0.05 to ₹1,000, ₹0.10 to ₹5,000, and higher bands above), reviewed monthly per security. The synthetic fixtures still use a ₹0.05 tick everywhere, which is fine for demo data but must not be copied into real adapters.

## Decisions needed from you

1. **Data route for live depth and quotes.** Decided 2026-10-12: Kite Connect. Upstox (free; 5 levels, 30 with paid Plus) or Kite (₹500 a month; 5 levels; the one source that documents storing its instrument list). DhanHQ's 20/200-level depth cannot be loaded as documented. Its 5-level feed carries only a last-trade time, and Upstox's book time has an undocumented clock, so only Kite documents a book exchange time (whole seconds, per its SDK). Each route needs your own account and API keys; I will not create accounts or buy anything.
2. **Audience and storage.** Is Market X-Ray a private tool for you alone? Broker terms allow live display on your own account; storing history or showing data to others needs written broker permission or a licensed vendor, with the costs and use limits above.
3. **Manual NSE files.** If you are comfortable with NSE's terms for your own use, download these yourself in a browser into an empty folder:
   - one day's bulk deals CSV and block deals CSV (NSE, Reports, Bulk and block deals);
   - the same day's CM and F&O UDiFF common bhavcopy zips (NSE, All Reports), unzipped.
4. **Broker instrument master.** Done 2026-10-12: the probe reads the Kite lists saved by `npm run kite:instruments` (see MASTER.md). The original question was: may I download Upstox's public instrument file, `NSE.json.gz` (1,927,076 bytes) from `https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz`, into an isolated folder? It supplies tick and lot sizes. It should be from the same month as the bhavcopy, because ticks are reportedly reviewed monthly.
5. **Confirm in a browser:** NSE's terms of use and copyright page; the bulk and block column headers; the closing-auction and F&O hours; and whether F&O bhavcopy volume and open interest count contracts or shares.

## How to run the probe once files exist

Save the Kite lists of the bhavcopy's month first (`npm run kite:instruments`, on a day of that month, after 09:00 IST). Then:

```bash
node probe/load.js --kite-dir data/kite --cm <cm.csv> --symbol <SYMBOL> --fo <fo.csv> --fo-volume-unit <shares|contracts> --fo-oi-unit <shares|contracts> --deals <bulk.csv> --block <block.csv> --published-on <YYYY-MM-DD> --retrieved-at <when you downloaded the NSE files>
```

The loader prints every file's header and names missing and unexpected columns. It then takes the symbol's EQ trade date from the CM file and loads the Kite lists of that month and the month before (MASTER.md), printing `Kite list <nse> + <nfo> valid for <date> (<basis>)` for each list day; it prints `MASTER CHECK FAILED: <problem>` and stops when a list is refused or no list covers the trade month. It maps rows into the slice 1 constructors as observed records, joining the CM row to the list by symbol (series and ISIN come from the bhavcopy), and prints each record's evidence line and state. It lists every rejected row by its file line and error code, and every assumption, including where each availability time came from. A record is available no earlier than the later of its file time and its list day. Nothing it builds is written into the repository.

## T0 — honest NSE probe from the laptop (4 Dec 2026, eng review D16/D17/D20)

Client: `curl` with user agent `market-xray-eod/1.0 (private research tool; end-of-day files only)`, one file at a time, 3 s apart, no browser headers or cookies. Run from the owner's laptop at about 22:35–22:50 IST.

**Access: served.** Every request returned HTTP 200 or a clean 404 for non-trading days (no 403, no reset, no 503 — unlike 12 Oct).
- `nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_<YYYYMMDD>_F_0000.csv.zip` — 27 files, 2 Nov–4 Dec 2026. 4 Dec's file was already available at ~22:37 IST the same evening (supports D14 evening sealing; exact publish time not measured).
- `nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_<YYYYMMDD>_F_0000.csv.zip` — 27 Nov, 30 Nov, 3 Dec.
- `nsearchives.nseindia.com/products/content/sec_bhavdata_full_<DDMMYYYY>.csv` (delivery) — 3 Dec, parses (3,560 rows; DELIV_QTY, DELIV_PER present; headers have leading spaces).
- `nsearchives.nseindia.com/content/indices/ind_close_all_<DDMMYYYY>.csv` (index close) — 3 Dec, parses (169 indices; Nifty 50 close 25,648.50).
- 404 on weekdays 10 Nov and 24 Nov (holidays); 200 on Sunday 8 Nov (Diwali Muhurat session); 404 on Saturday 7 Nov.

**Headers (real, replacing the provisional ones):** CM and F&O UDiFF files share one header: `TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4`. Stock futures are `FinInstrmTp = STF`.

**Checks:**
- TradDt equals the file's date on every row of 24 CM files (0 mismatches).
- Universe: 218 underlyings with stock futures listed on 3 Dec (651 STF contracts); 18 STF contracts had zero volume and are still listed (R2-24: membership by listing works).
- **PrvsClsgPric is NOT adjusted** for corporate actions, in either file. Across 63,319 consecutive-day EQ pairs, PrvsClsgPric(D) = ClsPric(D−1) every time, including nine stocks that opened 50–90% below their previous close (TECHM 30 Nov, KMEW 6 Nov, INTERARCH 30 Nov, CONCORDBIO 4 Nov, …). TECHM's futures also kept the unadjusted previous close (1,825.70). D17's shortcut fails.
- **Lot size is a clean corporate-action signal for F&O stocks.** On TECHM's ex-date (30 Nov, open ≈ 0.50× previous close) all three TECHM futures contracts changed lot size 600 → 1,200, the same contract and expiry overnight. No other of the 651 stock-futures contracts changed lot that day. Factor = old lot ÷ new lot (0.5). Not yet seen: how demergers or special dividends show (NSE may adjust price only), and whether periodic lot revisions ever touch an existing contract.

Scratch files (not kept): /private/tmp/claude-501/s/967395447349/scratchpad/nse-t0/.

**Decision (owner, 4 Dec 2026): D17 reopened.** Splits and bonuses are detected and adjusted from the same-contract lot change in the F&O file (factor = old lot ÷ new lot, accepted when the open matches it within ±15%). Any other open more than 20% from the previous close is excluded as "possible corporate action" and voids open calls. The sector test and the sector source are dropped. Full rule: design doc, R13 History.

## T1 — Kite-coupling dry run (4 Dec 2026, eng review D15)

Method: a throwaway script (not in the repo) built `universe-2026-12-03` from the 3 Dec F&O file in the existing Kite universe format, wrote 43 sessions of CM bars (1 Oct–3 Dec, 9,360 rows) for its 218 members into a temporary local store through the store's own API, and ran `jobs/scan.js` `main()` with `--store local --dry-run` against it. The real `data/store` and Supabase were not touched. Extra downloads, same honest client: 20 CM files for October, plus 30 Sep.

**Result: the scan core runs unchanged on NSE prices.** Coverage 218/218, no series refused. With Kite ticks: 0 calls — 15 buying and 10 selling stocks stop at `tick_unknown` (the saved Kite lists end in October). With NSE slab ticks fed in place of Kite's (each month's tick from the previous month-end close): **5 buying calls** (APLAPOLLO, ICICIGI, BLUESTARCO, INDUSINDBK, SRF) **and 2 selling** (KAYNES, SBICARD) for 3 Dec.

**D6 check:** the slab tick from the 30 Sep close equals the Kite October tick for **213/213** members.

Couplings hit, each with the task that removes it:

| # | Coupling | How it showed | Removed by |
|---|---|---|---|
| 1 | Ticks come only from Kite monthly lists (`ticksFor`, MASTER) | 25 stock-sides `tick_unknown`, 0 calls | T5 (slab rule, D6) |
| 2 | Universe document is the Kite format: `sources` must be the Kite NSE+NFO lists, members need Kite `instrumentToken`s, per-contract `tick`, rule `fno-stock-futures-1` | needed stand-ins to pass `parseUniverse` | T7 — an NSE universe format/rule (`nse-fo-listed-1`) read by `storedUniverse`; **new scope** |
| 3 | Bars written through the local store are silently labelled `source = 'kite-day'`, `kite-day-1` (`barToRow` default) | NSE rows stored as Kite rows, no error | T3 (source per schema) |
| 4 | Series are built as `priceBasis: 'source_adjusted'` with note "adjusted by Kite…" (`jobs/history.js` `ADJUSTMENT_NOTE`) | NSE raw prices carry Kite's adjustment label | T3 — use the existing `as_traded` basis for NSE; **new scope** |
| 5 | Bar finality is 08:00 IST next day for every source (`makeStoredBar`) | a 4 Dec bar retrieved at 22:52 IST 4 Dec is refused | T3 (per-source finality, D14) |
| 6 | Store schema hard-coded `market_xray` (schema.js:4, supabase/config.js:10) | not exercised (local store) | T2/T3 (D7) |
| 7 | `jobs/calls.js` enters at 09:30 from Kite one-minute candles | read, not run | already covered: the card uses `src/ledger.js` daily-open mode (S5/Q2) |
| 8 | Fetch log rows carry Kite fields (`kiteRequests`) | not exercised | T4 writes its own log or zero; no change needed to read |

Nothing else in `src/scan.js`, `src/calendar.js` or the seal path assumed Kite.

**Re-estimate:** Phase 1 stays about 1 week with Claude Code building. Couplings 1, 3, 5 and 6 were already in T2–T5. Couplings 2 and 4 are new and add about half a day, to T7 and T3. The scan core itself needs no change.

## T5 — NSE slab ticks against every saved Kite list (5 Dec 2026, eng review D6)

`slabTickSchedule` (`src/ticks.js`) with the slabs frozen in `NSE_RULE_SET` was run on the EQ closes of the 45 downloaded CM files (30 Sep – 4 Dec 2026). Each of the 213 members of `universe-2026-10-16` got its October tick from its last September close. That tick was compared with `tick_size` in every saved Kite NSE list. Only October 2026 overlaps: the lists are 12–16 Oct.

| Kite list | Equal (text and value) |
|---|---|
| instruments-NSE-2026-10-12.csv | 213/213 |
| instruments-NSE-2026-10-13.csv | 213/213 |
| instruments-NSE-2026-10-14.csv | 213/213 |
| instruments-NSE-2026-10-15.csv | 213/213 |
| instruments-NSE-2026-10-16.csv | 213/213 |

Every slab is covered: 34 members at ₹0.01, 67 at ₹0.05, 91 at ₹0.1, 9 at ₹0.5, 8 at ₹1 and 4 at ₹5. TICKS-1 keeps the lowest and highest close of each class as a golden test. Kite writes ticks as `0.01 0.05 0.1 0.5 1 5`, the same text as the slabs, so zones print at the same decimals on both chains. Not checked: a month with a tick change, because no list after October was saved. The review date (the last close of the previous month) matches October only.

## T6 — corporate-action detector on real files (5 Dec 2026, eng review D17)

`detectActions` (`src/corporate-actions.js`) with the `NSE_RULE_SET` thresholds (±15% lot match, 20% gap) was run on the real F&O and CM files of 27 → 30 Nov 2026, the only consecutive pair of F&O files downloaded. Result: 218 underlyings, 1 action, `TECHM split_or_bonus f = 1/2 (600 → 1,200)`. No false gap and no lot revision. The other large gaps T0 found that day (INTERARCH and others) are not F&O stocks, so they are outside the universe and not checked. CORP-1 keeps TECHM's real lines as a test.

One rule was added to D17's as written: a lot change counts as a split only when the open is also nearer f than 1. Without it, a routine revision such as 600 → 550 (f ≈ 1.09) on a quiet day sits inside ±15% of f and would shift history by 9%. A lot change on a day with a gap over 20% that does not match f is a possible corporate action, not a revision, so a demerger that also moves the lot is excluded, not adjusted or kept. Not yet seen in a file: a demerger, rights issue or special dividend.

## T7 — NSE universe from real F&O files (5 Dec 2026, eng review R2-24)

`buildNseUniverse` → seal → `parseNseUniverse` on the real F&O files of 27 Nov, 30 Nov and 3 Dec 2026:

| Day | F&O rows | Stock-futures contracts | No-trade contracts kept | Members |
|---|---|---|---|---|
| 27 Nov | 35,425 | 651 | 18 | 218 |
| 30 Nov | 37,007 | 651 | 12 | 218 |
| 3 Dec | 38,576 | 651 | 18 | 218 |

On none of these days did a stock have no futures trade at all; NSE-8 covers that case with PRESTIGE's real no-trade 27 Feb contract. Against the Kite universe of 16 Oct (213 members), the NSE universe adds 9 stocks (ACUTAAS, APARINDS, COROMANDEL, CUB, DATAPATTNS, ICICILIFE, KARURVYSYA, NAVINFLUOR, SYRMA) and drops 4 (BAJAJHLDNG, ICICIPRULI, IEX, IREDA). Most of this is NSE's F&O list changes since October. ICICIPRULI → ICICILIFE looks like a symbol change: stored series are keyed by symbol, so the backfill must check renames before it joins old and new bars.
