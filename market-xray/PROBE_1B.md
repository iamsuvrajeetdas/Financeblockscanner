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
